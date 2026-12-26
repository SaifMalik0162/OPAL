use std::{
    collections::{HashMap, HashSet, VecDeque},
    fs::{self, File},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard, OnceLock},
    time::{Instant, SystemTime, UNIX_EPOCH},
};

use image::ImageFormat;
use lofty::{
    file::{AudioFile, TaggedFileExt},
    probe::Probe,
    tag::Accessor,
};
use rusqlite::{backup::Backup, params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use symphonia::core::{
    codecs::DecoderOptions, errors::Error as AudioDecodeError,
    formats::FormatOptions, io::MediaSourceStream, meta::MetadataOptions, probe::Hint,
};
use symphonia::default::{get_codecs, get_probe};
use tauri::{Emitter, Manager};
use tauri_plugin_log::RotationStrategy;
use uuid::Uuid;

mod alpha_six;
mod audio_samples;
use audio_samples::InterleavedSamples;
mod library_read;
use library_read::{load_project, load_projects};
mod appearance;
mod moment_undo;
mod project_transfer;
#[cfg(debug_assertions)]
mod dev_fixtures;
#[cfg(debug_assertions)]
pub use dev_fixtures::generate_fixture_libraries;

const APP_VERSION: &str = env!("CARGO_PKG_VERSION");
const DATABASE_VERSION: i64 = 13;
const BUILD_COMMIT: &str = match option_env!("OPAL_BUILD_COMMIT") {
    Some(commit) => commit,
    None => "unknown",
};
const MAX_DIAGNOSTIC_ERRORS: usize = 12;
static DIAGNOSTIC_ERRORS: OnceLock<Mutex<VecDeque<String>>> = OnceLock::new();

#[cfg(target_os = "macos")]
use tauri::TitleBarStyle;

#[cfg(target_os = "macos")]
use window_vibrancy::{
    apply_liquid_glass, apply_vibrancy, LiquidGlassOptions, NSGlassEffectViewStyle,
    NSVisualEffectMaterial, NSVisualEffectState,
};

#[cfg(target_os = "windows")]
use window_vibrancy::apply_mica;

#[derive(Clone)]
struct StorageRoots {
    root: PathBuf,
    db_path: PathBuf,
    audio_dir: PathBuf,
    artwork_dir: PathBuf,
    staging_dir: PathBuf,
}

#[derive(Default)]
struct StartupState {
    storage_error: Mutex<Option<String>>,
}

#[derive(Default)]
struct ImportState {
    active_projects: Mutex<HashSet<String>>,
    latest: Mutex<HashMap<String, ImportProgress>>,
}

struct ImportGuard<'a> {
    state: &'a ImportState,
    project_id: String,
}

impl<'a> Drop for ImportGuard<'a> {
    fn drop(&mut self) {
        if let Ok(mut active) = self.state.active_projects.lock() {
            active.remove(&self.project_id);
        }
    }
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct TrackDto {
    artist: String,
    id: String,
    project_id: String,
    group_id: String,
    title: String,
    source_title: String,
    position: i64,
    version_name: String,
    version_position: i64,
    is_current: bool,
    version_count: usize,
    duration_ms: i64,
    duration: String,
    format: String,
    source: TrackSource,
    managed_file_ref: String,
    managed_file_path: Option<String>,
    group_created_at: i64,
    group_updated_at: i64,
    file_created_at: Option<i64>,
    file_modified_at: Option<i64>,
    original_file_name: Option<String>,
    note: Option<NoteDto>,
    moments: Vec<MomentDto>,
}

#[derive(Debug, Serialize, Clone)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
enum TrackSource {
    Local,
    AppleMusic {
        catalog_id: String,
        storefront: String,
        canonical_url: String,
        artist_name: String,
        artwork_url: Option<String>,
    },
    SpotifyLink {
        track_id: String,
        canonical_url: String,
    },
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AppleMusicTrackInput {
    project_id: String,
    catalog_id: String,
    storefront: String,
    canonical_url: String,
    title: String,
    artist_name: String,
    duration_ms: i64,
    artwork_url: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct AppleMusicBatchImportResult {
    project: ProjectDto,
    added_count: usize,
    duplicate_count: usize,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SpotifyTrackInput {
    project_id: String,
    track_id: String,
    canonical_url: String,
    title: String,
    artist: Option<String>,
}

#[cfg(target_os = "macos")]
unsafe extern "C" {
    fn opal_music_available() -> i32;
    fn opal_music_request_authorization();
    fn opal_music_resolve_song(catalog_id: *const std::ffi::c_char);
    fn opal_music_search_catalog(term: *const std::ffi::c_char, offset: i32, request_id: i64);
    fn opal_music_resolve_collection(
        kind: *const std::ffi::c_char,
        catalog_id: *const std::ffi::c_char,
        storefront: *const std::ffi::c_char,
        is_library: i32,
        request_id: i64,
    );
    fn opal_music_load_collection_next(request_id: i64);
    fn opal_music_prepare_song(catalog_id: *const std::ffi::c_char);
    fn opal_music_play_song(catalog_id: *const std::ffi::c_char);
    fn opal_music_pause();
    fn opal_music_resume();
    fn opal_music_seek(position_ms: i64);
    fn opal_music_stop();
    fn opal_music_status_json() -> *mut std::ffi::c_char;
    fn opal_music_free_string(value: *mut std::ffi::c_char);
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct NoteDto {
    id: String,
    project_id: Option<String>,
    track_id: Option<String>,
    text: String,
    updated_at: i64,
}

#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
struct MomentDto {
    id: String,
    track_id: String,
    lineage_id: String,
    time_ms: i64,
    state: String,
    text: String,
    is_resolved: bool,
    parent_id: Option<String>,
    created_at: i64,
    updated_at: i64,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct TransitionDto {
    id: String,
    project_id: String,
    from_group_id: String,
    to_group_id: String,
    gap_ms: i64,
    note: String,
    updated_at: i64,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct CapsuleResponseDto {
    id: String,
    capsule_id: String,
    track_id: String,
    moment_id: String,
    time_ms: i64,
    state: String,
    text: String,
    created_at: i64,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct CapsuleDto {
    id: String,
    project_id: String,
    project_title: String,
    project_description: String,
    title: String,
    message: String,
    artwork_path: Option<String>,
    include_notes: bool,
    has_password: bool,
    expires_at: Option<i64>,
    created_at: i64,
    updated_at: i64,
    share_reference: String,
    is_expired: bool,
    tracks: Vec<TrackDto>,
    project_note: Option<NoteDto>,
    transitions: Vec<TransitionDto>,
    responses: Vec<CapsuleResponseDto>,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct CapsuleSummaryDto {
    id: String,
    project_id: String,
    title: String,
    message: String,
    include_notes: bool,
    has_password: bool,
    expires_at: Option<i64>,
    created_at: i64,
    updated_at: i64,
    track_count: usize,
    missing_version_count: usize,
    is_expired: bool,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ProjectDto {
    artist: String,
    id: String,
    title: String,
    description: String,
    artwork_ref: Option<String>,
    artwork_path: Option<String>,
    created_at: i64,
    updated_at: i64,
    year: i64,
    updated: String,
    type_label: String,
    count: usize,
    duration_ms: i64,
    duration: String,
    tracks: Vec<TrackDto>,
    project_note: Option<NoteDto>,
    transitions: Vec<TransitionDto>,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ImportProgress {
    project_id: String,
    current: usize,
    total: usize,
    file_name: String,
    status: String,
    message: String,
    bytes_copied: u64,
    total_bytes: u64,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ImportStatus {
    progress: Option<ImportProgress>,
    active: bool,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct StorageInfo {
    folder_path: String,
    database_path: String,
    total_bytes: u64,
    database_bytes: u64,
    audio_bytes: u64,
    artwork_bytes: u64,
    project_count: usize,
    track_count: usize,
    backup_count: usize,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Diagnostics {
    app_version: String,
    build_commit: String,
    platform: String,
    architecture: String,
    database_version: Option<i64>,
    schema_version: i64,
    database_status: String,
    integrity: String,
    project_count: usize,
    track_count: usize,
    pending_cleanup_count: usize,
    active_import_count: usize,
    recent_errors: Vec<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct BackupManifest {
    format_version: u32,
    app_version: String,
    exported_at: i64,
    database: String,
    audio_directory: String,
    artwork_directory: String,
    project_count: usize,
    track_count: usize,
    #[serde(default)]
    assets: Vec<BackupAsset>,
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct BackupAsset {
    path: String,
    size_bytes: u64,
    sha256: String,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RestoreJournal {
    id: String,
    #[serde(default)]
    original_items: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum RestoreFailurePoint {
    DuringStagingCopy,
    AfterPreRestoreBackup,
    AfterDatabaseMoved,
    AfterAudioInstalled,
    BeforeCommitMarker,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum BackupFailurePoint {
    BeforeAudioCopy,
    AfterAudioCopy,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ImportFailurePoint {
    DuringStagingCopy,
    AfterGroupCreated,
    AfterTrackInserted,
}

#[derive(Debug, Serialize, Clone, Copy, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct DeletionImpact {
    affected_capsules: usize,
    affected_responses: usize,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ImportItemResult {
    path: String,
    file_name: String,
    status: String,
    message: String,
    track: Option<TrackDto>,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ImportSummary {
    results: Vec<ImportItemResult>,
    duplicate_paths: Vec<String>,
    imported_count: usize,
}

struct AudioMetadata {
    title: String,
    duration_ms: i64,
    warning: Option<String>,
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or_default()
}

fn file_timestamp_ms(time: SystemTime) -> i64 {
    match time.duration_since(UNIX_EPOCH) {
        Ok(duration) => duration.as_millis() as i64,
        Err(error) => -(error.duration().as_millis() as i64),
    }
}

fn record_diagnostic_error(context: &'static str) {
    let errors = DIAGNOSTIC_ERRORS.get_or_init(|| Mutex::new(VecDeque::new()));
    if let Ok(mut errors) = errors.lock() {
        errors.push_back(format!("{} · {context}", now_ms()));
        while errors.len() > MAX_DIAGNOSTIC_ERRORS {
            errors.pop_front();
        }
    }
}

fn recent_diagnostic_errors() -> Vec<String> {
    DIAGNOSTIC_ERRORS
        .get_or_init(|| Mutex::new(VecDeque::new()))
        .lock()
        .map(|errors| errors.iter().cloned().collect())
        .unwrap_or_default()
}

fn storage_roots(app: &tauri::AppHandle) -> Result<StorageRoots, String> {
    let mut root = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("Could not locate OPAL app storage: {error}"))?;
    #[cfg(debug_assertions)]
    if let Some(override_path) = std::env::var_os("OPAL_DEV_DATA_DIR") {
        let fixture_root = app
            .path()
            .app_data_dir()
            .map_err(|error| format!("Could not locate OPAL Development storage: {error}"))?
            .join("opal-fixtures")
            .canonicalize()
            .map_err(|error| format!("Could not locate generated OPAL fixtures: {error}"))?;
        let override_path = PathBuf::from(override_path)
            .canonicalize()
            .map_err(|error| format!("Could not locate the selected OPAL fixture: {error}"))?;
        if !override_path.starts_with(&fixture_root) {
            return Err(
                "OPAL development storage must stay inside the isolated Development fixture folder."
                    .to_string(),
            );
        }
        root = override_path;
    }
    Ok(StorageRoots {
        db_path: root.join("opal.sqlite"),
        audio_dir: root.join("audio"),
        artwork_dir: root.join("artwork"),
        staging_dir: root.join(".staging"),
        root,
    })
}

fn open_database(path: &Path) -> Result<Connection, String> {
    let connection =
        Connection::open(path).map_err(|error| format!("Could not open OPAL database: {error}"))?;
    connection
        .execute_batch("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;")
        .map_err(|error| format!("Could not enable database safeguards: {error}"))?;
    Ok(connection)
}

fn lock_library_operation() -> Result<MutexGuard<'static, ()>, String> {
    static LIBRARY_OPERATION_LOCK: Mutex<()> = Mutex::new(());
    LIBRARY_OPERATION_LOCK
        .lock()
        .map_err(|_| "OPAL could not safely serialize this library operation.".to_string())
}

// Both filesystem work and waiting for the library mutex belong on blocking
// workers, never on the webview thread or the async executor's worker threads.
async fn run_library_task<T, F>(label: &'static str, task: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, String> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(task)
        .await
        .map_err(|error| format!("{label} stopped unexpectedly: {error}"))?
}

fn database_integrity(connection: &Connection) -> Result<(), String> {
    let result: String = connection
        .query_row("PRAGMA integrity_check", [], |row| row.get(0))
        .map_err(|error| {
            format!("RECOVERY_REQUIRED: Could not check the OPAL database: {error}")
        })?;
    if result != "ok" {
        return Err(format!(
            "RECOVERY_REQUIRED: OPAL database integrity check failed: {result}"
        ));
    }
    Ok(())
}

fn backup_database_before_migration(
    connection: &Connection,
    path: &Path,
    source_version: i64,
) -> Result<Option<PathBuf>, String> {
    if !path.is_file() {
        return Ok(None);
    }
    let backup_dir = path
        .parent()
        .ok_or_else(|| "Could not locate OPAL backup folder.".to_string())?
        .join("backups");
    fs::create_dir_all(&backup_dir)
        .map_err(|error| format!("Could not create OPAL migration backup folder: {error}"))?;
    let backup_path = backup_dir.join(format!(
        "opal-pre-migration-{}-{}.sqlite",
        now_ms(),
        Uuid::new_v4()
    ));
    let result = (|| {
        let mut destination = Connection::open(&backup_path)
            .map_err(|error| format!("Could not create a recoverable migration backup: {error}"))?;
        Backup::new(connection, &mut destination)
            .and_then(|backup| {
                backup.run_to_completion(128, std::time::Duration::from_millis(10), None)
            })
            .map_err(|error| format!("Could not create a recoverable migration backup: {error}"))?;
        database_integrity(&destination)
            .map_err(|error| format!("Migration backup verification failed: {error}"))?;
        let backup_version: i64 = destination
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .map_err(|error| format!("Could not verify migration backup: {error}"))?;
        if backup_version != source_version {
            return Err(
                "Migration backup verification failed: database version did not match.".to_string(),
            );
        }
        if storage_counts(connection)? != storage_counts(&destination)? {
            return Err(
                "Migration backup verification failed: library counts did not match.".to_string(),
            );
        }
        Ok(())
    })();
    if let Err(error) = result {
        let _ = fs::remove_file(&backup_path);
        return Err(error);
    }
    Ok(Some(backup_path))
}

fn migrate_moments_schema(connection: &mut Connection) -> Result<(), String> {
    let transaction = connection
        .transaction()
        .map_err(|error| format!("Could not begin moments migration: {error}"))?;
    transaction
        .execute_batch(
            "
          CREATE TABLE moments (
            id TEXT PRIMARY KEY NOT NULL,
            track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
            lineage_id TEXT NOT NULL,
            time_ms INTEGER NOT NULL DEFAULT 0,
            state TEXT NOT NULL DEFAULT 'question' CHECK (state IN ('keep', 'change', 'question', 'idea')),
            text TEXT NOT NULL DEFAULT '',
            is_resolved INTEGER NOT NULL DEFAULT 0,
            parent_id TEXT REFERENCES moments(id) ON DELETE SET NULL,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
          );
          CREATE INDEX moments_track_time ON moments(track_id, time_ms);
          CREATE INDEX moments_lineage ON moments(lineage_id);
          PRAGMA user_version = 5;
        ",
        )
        .map_err(|error| format!("Could not migrate OPAL moments: {error}"))?;
    transaction
        .commit()
        .map_err(|error| format!("Could not commit OPAL moments migration: {error}"))?;
    Ok(())
}

fn migrate_sequence_schema(connection: &mut Connection) -> Result<(), String> {
    let transaction = connection
        .transaction()
        .map_err(|error| format!("Could not begin sequence migration: {error}"))?;
    transaction
        .execute_batch(
            "
          CREATE TABLE sequence_transitions (
            id TEXT PRIMARY KEY NOT NULL,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            from_group_id TEXT NOT NULL REFERENCES track_groups(id) ON DELETE CASCADE,
            to_group_id TEXT NOT NULL REFERENCES track_groups(id) ON DELETE CASCADE,
            gap_ms INTEGER NOT NULL DEFAULT 0 CHECK (gap_ms >= 0 AND gap_ms <= 600000),
            note TEXT NOT NULL DEFAULT '',
            updated_at INTEGER NOT NULL,
            UNIQUE(project_id, from_group_id, to_group_id),
            CHECK (from_group_id <> to_group_id)
          );
          CREATE INDEX sequence_transitions_project ON sequence_transitions(project_id);
          PRAGMA user_version = 6;
        ",
        )
        .map_err(|error| format!("Could not migrate OPAL sequence transitions: {error}"))?;
    transaction
        .commit()
        .map_err(|error| format!("Could not commit OPAL sequence migration: {error}"))?;
    Ok(())
}

fn migrate_capsules_schema(connection: &mut Connection) -> Result<(), String> {
    let transaction = connection
        .transaction()
        .map_err(|error| format!("Could not begin capsule migration: {error}"))?;
    transaction
        .execute_batch(
            "
          CREATE TABLE listening_capsules (
            id TEXT PRIMARY KEY NOT NULL,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            title TEXT NOT NULL,
            message TEXT NOT NULL DEFAULT '',
            include_notes INTEGER NOT NULL DEFAULT 0,
            password_hash TEXT,
            expires_at INTEGER,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
          );
          CREATE INDEX listening_capsules_project ON listening_capsules(project_id, updated_at);
          CREATE TABLE capsule_tracks (
            capsule_id TEXT NOT NULL REFERENCES listening_capsules(id) ON DELETE CASCADE,
            track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
            position INTEGER NOT NULL,
            created_at INTEGER NOT NULL,
            PRIMARY KEY(capsule_id, track_id),
            UNIQUE(capsule_id, position)
          );
          CREATE INDEX capsule_tracks_position ON capsule_tracks(capsule_id, position);
          CREATE TABLE capsule_responses (
            id TEXT PRIMARY KEY NOT NULL,
            capsule_id TEXT NOT NULL REFERENCES listening_capsules(id) ON DELETE CASCADE,
            track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
            moment_id TEXT NOT NULL REFERENCES moments(id) ON DELETE CASCADE,
            time_ms INTEGER NOT NULL DEFAULT 0,
            state TEXT NOT NULL CHECK (state IN ('keep', 'change', 'question', 'idea')),
            text TEXT NOT NULL,
            created_at INTEGER NOT NULL
          );
          CREATE INDEX capsule_responses_capsule ON capsule_responses(capsule_id, created_at);
          PRAGMA user_version = 7;
        ",
        )
        .map_err(|error| format!("Could not migrate OPAL capsules: {error}"))?;
    transaction
        .commit()
        .map_err(|error| format!("Could not commit OPAL capsule migration: {error}"))?;
    Ok(())
}

fn initialise_database(path: &Path) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|error| format!("Could not create database folder: {error}"))?;
    }
    let mut connection = open_database(path)?;
    if path.is_file() {
        database_integrity(&connection)?;
    }
    let version: i64 = connection
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .map_err(|error| format!("Could not read database version: {error}"))?;
    if version > DATABASE_VERSION {
        return Err(format!(
            "COMPATIBILITY_REQUIRED: This library was created by a newer OPAL version (database {version}). Install a newer OPAL build to open it. Your library has not been changed."
        ));
    }
    if version > 0 && version < DATABASE_VERSION {
        backup_database_before_migration(&connection, path, version)?;
    }
    if version == 0 {
        let transaction = connection
            .transaction()
            .map_err(|error| format!("Could not begin database migration: {error}"))?;
        transaction
            .execute_batch(
                "
          CREATE TABLE projects (
            id TEXT PRIMARY KEY NOT NULL,
            title TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            artwork_ref TEXT,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
          );
          CREATE TABLE track_groups (
            id TEXT PRIMARY KEY NOT NULL,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            title TEXT NOT NULL,
            position INTEGER NOT NULL,
            created_at INTEGER NOT NULL,
            UNIQUE(project_id, position)
          );
          CREATE INDEX track_groups_project_position ON track_groups(project_id, position);
          CREATE TABLE tracks (
            id TEXT PRIMARY KEY NOT NULL,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            group_id TEXT REFERENCES track_groups(id) ON DELETE CASCADE,
            title TEXT NOT NULL,
            position INTEGER NOT NULL,
            version_name TEXT NOT NULL DEFAULT 'Original',
            version_position INTEGER NOT NULL DEFAULT 0,
            is_current INTEGER NOT NULL DEFAULT 1,
            duration_ms INTEGER NOT NULL DEFAULT 0,
            format TEXT NOT NULL,
            managed_file_ref TEXT NOT NULL,
            source_hash TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            UNIQUE(project_id, position)
          );
          CREATE INDEX tracks_project_position ON tracks(project_id, position);
          CREATE INDEX tracks_group_version ON tracks(group_id, version_position);
          CREATE INDEX tracks_project_hash ON tracks(project_id, source_hash);
          CREATE TABLE notes (
            id TEXT PRIMARY KEY NOT NULL,
            project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
            track_id TEXT REFERENCES tracks(id) ON DELETE CASCADE,
            text TEXT NOT NULL DEFAULT '',
            updated_at INTEGER NOT NULL,
            CHECK ((project_id IS NOT NULL AND track_id IS NULL) OR (project_id IS NULL AND track_id IS NOT NULL)),
            UNIQUE(project_id),
            UNIQUE(track_id)
          );
          CREATE INDEX notes_project ON notes(project_id);
          CREATE INDEX notes_track ON notes(track_id);
          CREATE TABLE cleanup_queue (
            id TEXT PRIMARY KEY NOT NULL,
            managed_path TEXT NOT NULL UNIQUE,
            queued_at INTEGER NOT NULL
          );
          CREATE INDEX cleanup_queue_path ON cleanup_queue(managed_path);
          CREATE TABLE moments (
            id TEXT PRIMARY KEY NOT NULL,
            track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
            lineage_id TEXT NOT NULL,
            time_ms INTEGER NOT NULL DEFAULT 0,
            state TEXT NOT NULL DEFAULT 'question' CHECK (state IN ('keep', 'change', 'question', 'idea')),
            text TEXT NOT NULL DEFAULT '',
            is_resolved INTEGER NOT NULL DEFAULT 0,
            parent_id TEXT REFERENCES moments(id) ON DELETE SET NULL,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
          );
          CREATE INDEX moments_track_time ON moments(track_id, time_ms);
          CREATE INDEX moments_lineage ON moments(lineage_id);
          CREATE TABLE sequence_transitions (
            id TEXT PRIMARY KEY NOT NULL,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            from_group_id TEXT NOT NULL REFERENCES track_groups(id) ON DELETE CASCADE,
            to_group_id TEXT NOT NULL REFERENCES track_groups(id) ON DELETE CASCADE,
            gap_ms INTEGER NOT NULL DEFAULT 0 CHECK (gap_ms >= 0 AND gap_ms <= 600000),
            note TEXT NOT NULL DEFAULT '',
            updated_at INTEGER NOT NULL,
            UNIQUE(project_id, from_group_id, to_group_id),
            CHECK (from_group_id <> to_group_id)
          );
          CREATE INDEX sequence_transitions_project ON sequence_transitions(project_id);
          CREATE TABLE listening_capsules (
            id TEXT PRIMARY KEY NOT NULL,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            title TEXT NOT NULL,
            message TEXT NOT NULL DEFAULT '',
            include_notes INTEGER NOT NULL DEFAULT 0,
            password_hash TEXT,
            expires_at INTEGER,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
          );
          CREATE INDEX listening_capsules_project ON listening_capsules(project_id, updated_at);
          CREATE TABLE capsule_tracks (
            capsule_id TEXT NOT NULL REFERENCES listening_capsules(id) ON DELETE CASCADE,
            track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
            position INTEGER NOT NULL,
            created_at INTEGER NOT NULL,
            PRIMARY KEY(capsule_id, track_id),
            UNIQUE(capsule_id, position)
          );
          CREATE INDEX capsule_tracks_position ON capsule_tracks(capsule_id, position);
          CREATE TABLE capsule_responses (
            id TEXT PRIMARY KEY NOT NULL,
            capsule_id TEXT NOT NULL REFERENCES listening_capsules(id) ON DELETE CASCADE,
            track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
            moment_id TEXT NOT NULL REFERENCES moments(id) ON DELETE CASCADE,
            time_ms INTEGER NOT NULL DEFAULT 0,
            state TEXT NOT NULL CHECK (state IN ('keep', 'change', 'question', 'idea')),
            text TEXT NOT NULL,
            created_at INTEGER NOT NULL
          );
          CREATE INDEX capsule_responses_capsule ON capsule_responses(capsule_id, created_at);
          PRAGMA user_version = 7;
        ",
            )
            .map_err(|error| format!("Could not migrate OPAL database: {error}"))?;
        transaction
            .commit()
            .map_err(|error| format!("Could not commit OPAL database migration: {error}"))?;
    } else if version == 1 {
        let transaction = connection
            .transaction()
            .map_err(|error| format!("Could not begin database migration: {error}"))?;
        transaction
            .execute_batch(
                "
          CREATE TABLE notes (
            id TEXT PRIMARY KEY NOT NULL,
            project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
            track_id TEXT REFERENCES tracks(id) ON DELETE CASCADE,
            text TEXT NOT NULL DEFAULT '',
            updated_at INTEGER NOT NULL,
            CHECK ((project_id IS NOT NULL AND track_id IS NULL) OR (project_id IS NULL AND track_id IS NOT NULL)),
            UNIQUE(project_id),
            UNIQUE(track_id)
          );
          CREATE INDEX notes_project ON notes(project_id);
          CREATE INDEX notes_track ON notes(track_id);
          CREATE TABLE cleanup_queue (
            id TEXT PRIMARY KEY NOT NULL,
            managed_path TEXT NOT NULL UNIQUE,
            queued_at INTEGER NOT NULL
          );
          CREATE INDEX cleanup_queue_path ON cleanup_queue(managed_path);
          CREATE TABLE track_groups (
            id TEXT PRIMARY KEY NOT NULL,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            title TEXT NOT NULL,
            position INTEGER NOT NULL,
            created_at INTEGER NOT NULL,
            UNIQUE(project_id, position)
          );
          CREATE INDEX track_groups_project_position ON track_groups(project_id, position);
          ALTER TABLE tracks ADD COLUMN group_id TEXT REFERENCES track_groups(id) ON DELETE CASCADE;
          ALTER TABLE tracks ADD COLUMN version_name TEXT NOT NULL DEFAULT 'Original';
          ALTER TABLE tracks ADD COLUMN version_position INTEGER NOT NULL DEFAULT 0;
          ALTER TABLE tracks ADD COLUMN is_current INTEGER NOT NULL DEFAULT 1;
          CREATE INDEX tracks_group_version ON tracks(group_id, version_position);
          INSERT INTO track_groups (id, project_id, title, position, created_at)
            SELECT id, project_id, title, position, created_at FROM tracks;
          UPDATE tracks SET group_id = id, version_name = 'Original', version_position = 0, is_current = 1;
          PRAGMA user_version = 4;
        ",
            )
            .map_err(|error| format!("Could not migrate OPAL database: {error}"))?;
        transaction
            .commit()
            .map_err(|error| format!("Could not commit OPAL database migration: {error}"))?;
    } else if version == 2 {
        let transaction = connection
            .transaction()
            .map_err(|error| format!("Could not begin database migration: {error}"))?;
        transaction
            .execute_batch(
                "
          CREATE TABLE cleanup_queue (
            id TEXT PRIMARY KEY NOT NULL,
            managed_path TEXT NOT NULL UNIQUE,
            queued_at INTEGER NOT NULL
          );
          CREATE INDEX cleanup_queue_path ON cleanup_queue(managed_path);
          CREATE TABLE track_groups (
            id TEXT PRIMARY KEY NOT NULL,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            title TEXT NOT NULL,
            position INTEGER NOT NULL,
            created_at INTEGER NOT NULL,
            UNIQUE(project_id, position)
          );
          CREATE INDEX track_groups_project_position ON track_groups(project_id, position);
          ALTER TABLE tracks ADD COLUMN group_id TEXT REFERENCES track_groups(id) ON DELETE CASCADE;
          ALTER TABLE tracks ADD COLUMN version_name TEXT NOT NULL DEFAULT 'Original';
          ALTER TABLE tracks ADD COLUMN version_position INTEGER NOT NULL DEFAULT 0;
          ALTER TABLE tracks ADD COLUMN is_current INTEGER NOT NULL DEFAULT 1;
          CREATE INDEX tracks_group_version ON tracks(group_id, version_position);
          INSERT INTO track_groups (id, project_id, title, position, created_at)
            SELECT id, project_id, title, position, created_at FROM tracks;
          UPDATE tracks SET group_id = id, version_name = 'Original', version_position = 0, is_current = 1;
          PRAGMA user_version = 4;
        ",
            )
            .map_err(|error| format!("Could not migrate OPAL database: {error}"))?;
        transaction
            .commit()
            .map_err(|error| format!("Could not commit OPAL database migration: {error}"))?;
    } else if version == 3 {
        let transaction = connection
            .transaction()
            .map_err(|error| format!("Could not begin database migration: {error}"))?;
        transaction
            .execute_batch(
                "
          CREATE TABLE track_groups (
            id TEXT PRIMARY KEY NOT NULL,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            title TEXT NOT NULL,
            position INTEGER NOT NULL,
            created_at INTEGER NOT NULL,
            UNIQUE(project_id, position)
          );
          CREATE INDEX track_groups_project_position ON track_groups(project_id, position);
          ALTER TABLE tracks ADD COLUMN group_id TEXT REFERENCES track_groups(id) ON DELETE CASCADE;
          ALTER TABLE tracks ADD COLUMN version_name TEXT NOT NULL DEFAULT 'Original';
          ALTER TABLE tracks ADD COLUMN version_position INTEGER NOT NULL DEFAULT 0;
          ALTER TABLE tracks ADD COLUMN is_current INTEGER NOT NULL DEFAULT 1;
          CREATE INDEX tracks_group_version ON tracks(group_id, version_position);
          INSERT INTO track_groups (id, project_id, title, position, created_at)
            SELECT id, project_id, title, position, created_at FROM tracks;
          UPDATE tracks SET group_id = id, version_name = 'Original', version_position = 0, is_current = 1;
          PRAGMA user_version = 4;
        ",
            )
            .map_err(|error| format!("Could not migrate OPAL database: {error}"))?;
        transaction
            .commit()
            .map_err(|error| format!("Could not commit OPAL database migration: {error}"))?;
    }
    let current_version: i64 = connection
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .map_err(|error| format!("Could not read migrated database version: {error}"))?;
    if current_version == 4 {
        migrate_moments_schema(&mut connection)?;
    }
    let current_version: i64 = connection
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .map_err(|error| format!("Could not read moments database version: {error}"))?;
    if current_version == 5 {
        migrate_sequence_schema(&mut connection)?;
    }
    let current_version: i64 = connection
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .map_err(|error| format!("Could not read sequence database version: {error}"))?;
    if current_version == 6 {
        migrate_capsules_schema(&mut connection)?;
    } else if current_version > DATABASE_VERSION {
        return Err(format!(
            "COMPATIBILITY_REQUIRED: This library was created by a newer OPAL version (database {current_version}). Install a newer OPAL build to open it. Your library has not been changed."
        ));
    }
    if current_version == 6 || current_version == 7 {
        let transaction = connection
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|error| format!("Could not begin OPAL file date migration: {error}"))?;
        let version: i64 = transaction
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .map_err(|error| format!("Could not read OPAL file date schema version: {error}"))?;
        if version == 7 {
            transaction
                .execute_batch(
                    "ALTER TABLE tracks ADD COLUMN file_created_at INTEGER;
                     ALTER TABLE tracks ADD COLUMN file_modified_at INTEGER;
                     PRAGMA user_version = 8;",
                )
                .map_err(|error| format!("Could not migrate OPAL file dates: {error}"))?;
        }
        transaction
            .commit()
            .map_err(|error| format!("Could not commit OPAL file date migration: {error}"))?;
    }
    let transaction = connection
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|error| format!("Could not begin OPAL filename migration: {error}"))?;
    let version: i64 = transaction
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .map_err(|error| format!("Could not read OPAL filename schema version: {error}"))?;
    if version == 8 {
        transaction
            .execute_batch(
                "ALTER TABLE tracks ADD COLUMN original_file_name TEXT;
                 PRAGMA user_version = 9;",
            )
            .map_err(|error| format!("Could not migrate OPAL filenames: {error}"))?;
    }
    transaction
        .commit()
        .map_err(|error| format!("Could not commit OPAL filename migration: {error}"))?;
    let transaction = connection
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|error| format!("Could not begin OPAL track source migration: {error}"))?;
    let version: i64 = transaction
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .map_err(|error| format!("Could not read OPAL track source schema version: {error}"))?;
    if version == 9 {
        transaction
            .execute_batch(
                "ALTER TABLE tracks ADD COLUMN source_kind TEXT NOT NULL DEFAULT 'local' CHECK (source_kind IN ('local', 'appleMusic', 'spotifyLink'));
                 ALTER TABLE tracks ADD COLUMN provider_track_id TEXT;
                 ALTER TABLE tracks ADD COLUMN provider_url TEXT;
                 ALTER TABLE tracks ADD COLUMN provider_storefront TEXT;
                 ALTER TABLE tracks ADD COLUMN provider_artist_name TEXT;
                 ALTER TABLE tracks ADD COLUMN provider_artwork_url TEXT;
                 CREATE UNIQUE INDEX tracks_provider_identity ON tracks(project_id, source_kind, provider_track_id) WHERE source_kind <> 'local' AND provider_track_id IS NOT NULL;
                 PRAGMA user_version = 10;",
            )
            .map_err(|error| format!("Could not migrate OPAL track sources: {error}"))?;
    }
    transaction
        .commit()
        .map_err(|error| format!("Could not commit OPAL track source migration: {error}"))?;
    let transaction = connection.transaction().map_err(|e| e.to_string())?;
    let version: i64 = transaction.query_row("PRAGMA user_version", [], |r| r.get(0)).map_err(|e| e.to_string())?;
    if version == 10 {
        transaction.execute_batch(alpha_six::SCHEMA).map_err(|e| format!("Could not migrate Alpha 6 library: {e}"))?;
    }
    if version == 10 || version == 11 {
        transaction.execute_batch(alpha_six::JOURNAL_MIGRATION).map_err(|e| format!("Could not migrate Alpha 6 import journal: {e}"))?;
    }
    if version <= 12 {
        transaction.execute_batch("ALTER TABLE projects ADD COLUMN artist TEXT NOT NULL DEFAULT ''; ALTER TABLE track_groups ADD COLUMN artist TEXT NOT NULL DEFAULT ''; PRAGMA user_version=13;").map_err(|e| format!("Could not add artist details: {e}"))?;
    }
    transaction.commit().map_err(|e| e.to_string())?;
    database_integrity(&connection)?;
    Ok(())
}

fn recover_abandoned_staging(roots: &StorageRoots) -> Result<(), String> {
    if !roots.staging_dir.exists() {
        fs::create_dir_all(&roots.staging_dir)
            .map_err(|error| format!("Could not create import staging: {error}"))?;
        return Ok(());
    }
    for entry in fs::read_dir(&roots.staging_dir)
        .map_err(|error| format!("Could not inspect interrupted imports: {error}"))?
    {
        let path = entry
            .map_err(|error| format!("Could not inspect interrupted import entry: {error}"))?
            .path();
        if path.is_dir() {
            fs::remove_dir_all(&path).map_err(|error| {
                format!("Could not recover interrupted import staging: {error}")
            })?;
        } else if path.exists() {
            fs::remove_file(&path)
                .map_err(|error| format!("Could not recover interrupted import file: {error}"))?;
        }
    }
    Ok(())
}

fn initialise_storage(roots: &StorageRoots) -> Result<(), String> {
    fs::create_dir_all(&roots.root)
        .map_err(|error| format!("Could not create OPAL storage: {error}"))?;
    fs::create_dir_all(&roots.audio_dir)
        .map_err(|error| format!("Could not create audio storage: {error}"))?;
    fs::create_dir_all(&roots.artwork_dir)
        .map_err(|error| format!("Could not create artwork storage: {error}"))?;
    recover_interrupted_restore(roots)?;
    initialise_database(&roots.db_path)?;
    // This runs only after the database has passed integrity and migrations, so an interrupted
    // batch can be discarded without touching managed files already committed to audio/.
    recover_abandoned_staging(roots)?;
    retry_pending_cleanup(roots)?;
    Ok(())
}

fn prepare_storage(app: &tauri::AppHandle) -> Result<StorageRoots, String> {
    if let Some(state) = app.try_state::<StartupState>() {
        if let Some(error) = state
            .storage_error
            .lock()
            .map_err(|_| "OPAL startup state is unavailable.".to_string())?
            .clone()
        {
            return Err(error);
        }
    }
    let roots = storage_roots(app)?;
    fs::create_dir_all(&roots.root)
        .map_err(|error| format!("Could not create OPAL storage: {error}"))?;
    fs::create_dir_all(&roots.audio_dir)
        .map_err(|error| format!("Could not create audio storage: {error}"))?;
    fs::create_dir_all(&roots.artwork_dir)
        .map_err(|error| format!("Could not create artwork storage: {error}"))?;
    fs::create_dir_all(&roots.staging_dir)
        .map_err(|error| format!("Could not create import staging: {error}"))?;
    Ok(roots)
}

fn format_track_duration(duration_ms: i64) -> String {
    if duration_ms <= 0 {
        return "—".to_string();
    }
    let total_seconds = duration_ms / 1000;
    format!("{}:{:02}", total_seconds / 60, total_seconds % 60)
}

fn format_project_duration(duration_ms: i64) -> String {
    if duration_ms <= 0 {
        return "—".to_string();
    }
    let total_minutes = duration_ms / 60_000;
    if total_minutes < 1 {
        "Less than a minute".to_string()
    } else if total_minutes >= 60 {
        format!("{} hr {} min", total_minutes / 60, total_minutes % 60)
    } else {
        format!("{} min", total_minutes)
    }
}

fn project_type(count: usize) -> String {
    match count {
        0 => "New project".to_string(),
        1..=6 => "EP".to_string(),
        _ => "LP".to_string(),
    }
}

fn year_label(timestamp_ms: i64) -> i64 {
    1970 + timestamp_ms / 31_556_952_000
}

fn updated_label(timestamp_ms: i64) -> String {
    let days = ((now_ms() - timestamp_ms).max(0) / 86_400_000) as u64;
    match days {
        0 => "Updated today".to_string(),
        1 => "Updated yesterday".to_string(),
        value => format!("Updated {value} days ago"),
    }
}

fn extension(path: &Path) -> String {
    path.extension()
        .and_then(|value| value.to_str())
        .unwrap_or_default()
        .to_lowercase()
}

fn supported_audio(path: &Path) -> bool {
    matches!(
        extension(path).as_str(),
        "wav" | "mp3" | "flac" | "aiff" | "aif" | "m4a"
    )
}

fn supported_artwork(path: &Path) -> bool {
    matches!(extension(path).as_str(), "png" | "jpg" | "jpeg" | "webp")
}

fn display_file_name(path: &Path) -> String {
    path.file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("Unnamed file")
        .to_string()
}

fn fallback_title(path: &Path) -> String {
    path.file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or("Untitled track")
        .to_string()
}

fn hash_file(path: &Path) -> Result<String, String> {
    let mut file =
        File::open(path).map_err(|error| format!("Could not read source file: {error}"))?;
    let mut hasher = Sha256::new();
    let mut buffer = [0_u8; 64 * 1024];
    loop {
        let read = file
            .read(&mut buffer)
            .map_err(|error| format!("Could not read source file: {error}"))?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    Ok(hasher
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect())
}

fn extract_audio_metadata(path: &Path) -> Result<AudioMetadata, String> {
    let metadata =
        fs::metadata(path).map_err(|error| format!("Could not inspect audio file: {error}"))?;
    if metadata.len() == 0 {
        return Err("This audio file is empty.".to_string());
    }
    let fallback = fallback_title(path);
    let tagged_file = Probe::open(path)
        .and_then(|probe| probe.read())
        .map_err(|_| {
            "OPAL couldn’t read this audio file. It may be corrupt or incomplete.".to_string()
        })?;
    let duration = tagged_file.properties().duration();
    if duration.is_zero() {
        return Err("OPAL couldn’t find any playable audio frames in this file.".to_string());
    }
    let title = tagged_file
        .primary_tag()
        .or_else(|| tagged_file.first_tag())
        .and_then(|tag| tag.title())
        .map(|title| title.into_owned())
        .filter(|title| !title.trim().is_empty())
        .unwrap_or(fallback);
    Ok(AudioMetadata {
        title,
        duration_ms: (duration.as_millis() as i64).max(1),
        warning: None,
    })
}

#[cfg(test)]
fn decode_audio_waveform(path: &Path, length: usize) -> Result<Vec<u8>, String> {
    let source = File::open(path).map_err(|error| format!("Could not open audio file: {error}"))?;
    decode_audio_waveform_source(source, path, length)
}

fn decode_audio_waveform_source(source: File, path: &Path, length: usize) -> Result<Vec<u8>, String> {
    let extension = extension(path);
    let mut hint = Hint::new();
    hint.with_extension(&extension);
    let source = MediaSourceStream::new(Box::new(source), Default::default());
    let mut reader = get_probe()
        .format(
            &hint,
            source,
            &FormatOptions::default(),
            &MetadataOptions::default(),
        )
        .map_err(|error| format!("OPAL couldn’t decode this {extension} audio file: {error}"))?;
    let track = reader
        .format
        .default_track()
        .ok_or_else(|| "OPAL couldn’t find an audio track in this file.".to_string())?;
    let track_id = track.id;
    let codec_params = track.codec_params.clone();
    let sample_rate = codec_params
        .sample_rate
        .filter(|sample_rate| *sample_rate > 0)
        .ok_or_else(|| "OPAL couldn’t read the sample rate for this audio file.".to_string())?;
    let mut decoder = get_codecs()
        .make(&codec_params, &DecoderOptions::default())
        .map_err(|error| format!("This {extension} codec isn’t available in OPAL: {error}"))?;
    let mut peak_buckets = Vec::<f32>::new();
    let mut frames_decoded = 0_u64;
    let bucket_frames = u64::from((sample_rate / 20).max(1));
    let mut samples = InterleavedSamples::default();

    loop {
        let packet = match reader.format.next_packet() {
            Ok(packet) => packet,
            Err(AudioDecodeError::IoError(error))
                if error.kind() == std::io::ErrorKind::UnexpectedEof =>
            {
                break;
            }
            Err(error) => {
                return Err(format!(
                    "OPAL couldn’t read this {extension} audio file: {error}"
                ));
            }
        };
        if packet.track_id() != track_id {
            continue;
        }
        let decoded = decoder.decode(&packet).map_err(|error| match error {
            AudioDecodeError::DecodeError(message) => {
                format!("OPAL couldn’t decode this {extension} audio file: {message}")
            }
            other => format!("OPAL couldn’t decode this {extension} audio file: {other}"),
        })?;
        let channel_count = decoded.spec().channels.count();
        if channel_count == 0 {
            return Err("OPAL couldn’t read the channel layout for this audio file.".to_string());
        }
        let interleaved = samples.copy(decoded);
        for (frame_offset, frame) in interleaved.chunks(channel_count).enumerate() {
            let peak = frame
                .iter()
                .map(|sample| sample.abs())
                .fold(0.0_f32, f32::max);
            let bucket = ((frames_decoded + frame_offset as u64) / bucket_frames) as usize;
            if peak_buckets.len() <= bucket {
                peak_buckets.resize(bucket + 1, 0.0);
            }
            peak_buckets[bucket] = peak_buckets[bucket].max(peak);
        }
        frames_decoded += (interleaved.len() / channel_count) as u64;
    }

    if frames_decoded == 0 || peak_buckets.is_empty() {
        return Err("OPAL couldn’t find any decodable audio frames in this file.".to_string());
    }
    let count = length.max(1);
    let mut bars = Vec::with_capacity(count);
    for index in 0..count {
        let start = index * peak_buckets.len() / count;
        let end = ((index + 1) * peak_buckets.len() / count).max(start + 1);
        let peak = peak_buckets[start.min(peak_buckets.len() - 1)..end.min(peak_buckets.len())]
            .iter()
            .copied()
            .fold(0.0_f32, f32::max);
        bars.push((18.0 + (peak.sqrt() * 78.0)).round().clamp(18.0, 96.0) as u8);
    }
    Ok(bars)
}

fn track_from_row(row: &rusqlite::Row<'_>, roots: &StorageRoots) -> rusqlite::Result<TrackDto> {
    let duration_ms: i64 = row.get(10)?;
    let managed_file_ref: String = row.get(12)?;
    let managed_file_path = roots.root.join(&managed_file_ref);
    let source_kind: String = row.get(18)?;
    let source = match source_kind.as_str() {
        "appleMusic" => TrackSource::AppleMusic {
            catalog_id: row.get::<_, Option<String>>(19)?.unwrap_or_default(),
            storefront: row.get::<_, Option<String>>(21)?.unwrap_or_default(),
            canonical_url: row.get::<_, Option<String>>(20)?.unwrap_or_default(),
            artist_name: row.get::<_, Option<String>>(22)?.unwrap_or_default(),
            artwork_url: row.get(23)?,
        },
        "spotifyLink" => TrackSource::SpotifyLink {
            track_id: row.get::<_, Option<String>>(19)?.unwrap_or_default(),
            canonical_url: row.get::<_, Option<String>>(20)?.unwrap_or_default(),
        },
        _ => TrackSource::Local,
    };
    Ok(TrackDto {
        artist: row.get(24)?,
        id: row.get(0)?,
        project_id: row.get(1)?,
        title: row.get(3)?,
        group_id: row.get(2)?,
        source_title: row.get(4)?,
        position: row.get(5)?,
        version_name: row.get(6)?,
        version_position: row.get(7)?,
        is_current: row.get::<_, i64>(8)? != 0,
        version_count: row.get::<_, i64>(9)? as usize,
        duration_ms,
        duration: format_track_duration(duration_ms),
        format: row.get(11)?,
        source,
        managed_file_ref,
        managed_file_path: managed_file_path
            .is_file()
            .then(|| managed_file_path.to_string_lossy().into_owned()),
        group_created_at: row.get(13)?,
        group_updated_at: row.get(14)?,
        file_created_at: row.get(15)?,
        file_modified_at: row.get(16)?,
        original_file_name: row.get(17)?,
        note: None,
        moments: Vec::new(),
    })
}

fn note_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<NoteDto> {
    Ok(NoteDto {
        id: row.get(0)?,
        project_id: row.get(1)?,
        track_id: row.get(2)?,
        text: row.get(3)?,
        updated_at: row.get(4)?,
    })
}

fn load_project_note(connection: &Connection, project_id: &str) -> Result<Option<NoteDto>, String> {
    connection
        .query_row(
            "SELECT id, project_id, track_id, text, updated_at FROM notes WHERE project_id = ?1",
            params![project_id],
            note_from_row,
        )
        .optional()
        .map_err(|error| format!("Could not load project note: {error}"))
}

fn load_track_note(connection: &Connection, track_id: &str) -> Result<Option<NoteDto>, String> {
    connection
        .query_row(
            "SELECT id, project_id, track_id, text, updated_at FROM notes WHERE track_id = ?1",
            params![track_id],
            note_from_row,
        )
        .optional()
        .map_err(|error| format!("Could not load track note: {error}"))
}

fn moment_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<MomentDto> {
    Ok(MomentDto {
        id: row.get(0)?,
        track_id: row.get(1)?,
        lineage_id: row.get(2)?,
        time_ms: row.get(3)?,
        state: row.get(4)?,
        text: row.get(5)?,
        is_resolved: row.get::<_, i64>(6)? != 0,
        parent_id: row.get(7)?,
        created_at: row.get(8)?,
        updated_at: row.get(9)?,
    })
}

#[cfg(test)]
fn load_track_moments(connection: &Connection, track_id: &str) -> Result<Vec<MomentDto>, String> {
    let mut statement = connection
        .prepare(
            "SELECT id, track_id, lineage_id, time_ms, state, text, is_resolved, parent_id, created_at, updated_at
             FROM moments WHERE track_id = ?1 ORDER BY time_ms ASC, created_at ASC",
        )
        .map_err(|error| format!("Could not load track moments: {error}"))?;
    let moments = statement
        .query_map(params![track_id], moment_from_row)
        .map_err(|error| format!("Could not read track moments: {error}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| format!("Could not decode track moments: {error}"))?;
    Ok(moments)
}

fn transition_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<TransitionDto> {
    Ok(TransitionDto {
        id: row.get(0)?,
        project_id: row.get(1)?,
        from_group_id: row.get(2)?,
        to_group_id: row.get(3)?,
        gap_ms: row.get(4)?,
        note: row.get(5)?,
        updated_at: row.get(6)?,
    })
}

#[cfg(test)]
fn load_project_transitions(
    connection: &Connection,
    project_id: &str,
) -> Result<Vec<TransitionDto>, String> {
    let mut statement = connection
        .prepare(
            "SELECT id, project_id, from_group_id, to_group_id, gap_ms, note, updated_at
             FROM sequence_transitions WHERE project_id = ?1 ORDER BY updated_at ASC",
        )
        .map_err(|error| format!("Could not load sequence transitions: {error}"))?;
    let transitions = statement
        .query_map(params![project_id], transition_from_row)
        .map_err(|error| format!("Could not read sequence transitions: {error}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| format!("Could not decode sequence transitions: {error}"))?;
    Ok(transitions)
}


fn capsule_response_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<CapsuleResponseDto> {
    Ok(CapsuleResponseDto {
        id: row.get(0)?,
        capsule_id: row.get(1)?,
        track_id: row.get(2)?,
        moment_id: row.get(3)?,
        time_ms: row.get(4)?,
        state: row.get(5)?,
        text: row.get(6)?,
        created_at: row.get(7)?,
    })
}

fn load_capsule_responses(
    connection: &Connection,
    capsule_id: &str,
) -> Result<Vec<CapsuleResponseDto>, String> {
    let mut statement = connection
        .prepare(
            "SELECT id, capsule_id, track_id, moment_id, time_ms, state, text, created_at
             FROM capsule_responses WHERE capsule_id = ?1 ORDER BY created_at ASC",
        )
        .map_err(|error| format!("Could not load capsule responses: {error}"))?;
    let responses = statement
        .query_map(params![capsule_id], capsule_response_from_row)
        .map_err(|error| format!("Could not read capsule responses: {error}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| format!("Could not decode capsule responses: {error}"))?;
    Ok(responses)
}

fn capsule_password_hash(capsule_id: &str, password: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(capsule_id.as_bytes());
    hasher.update([0]);
    hasher.update(password.as_bytes());
    hasher
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

fn load_capsule_record(
    connection: &Connection,
    capsule_id: &str,
) -> Result<
    (
        String,
        String,
        String,
        bool,
        Option<String>,
        Option<i64>,
        i64,
        i64,
    ),
    String,
> {
    connection
        .query_row(
            "SELECT project_id, title, message, include_notes, password_hash, expires_at, created_at, updated_at
             FROM listening_capsules WHERE id = ?1",
            params![capsule_id],
            |row| {
                Ok((
                    row.get(0)?,
                    row.get(1)?,
                    row.get(2)?,
                    row.get::<_, i64>(3)? != 0,
                    row.get(4)?,
                    row.get(5)?,
                    row.get(6)?,
                    row.get(7)?,
                ))
            },
        )
        .optional()
        .map_err(|error| format!("Could not load capsule: {error}"))?
        .ok_or_else(|| "This capsule no longer exists.".to_string())
}

fn ensure_capsule_access(
    connection: &Connection,
    capsule_id: &str,
    password: Option<&str>,
) -> Result<
    (
        String,
        String,
        String,
        bool,
        Option<String>,
        Option<i64>,
        i64,
        i64,
    ),
    String,
> {
    let record = load_capsule_record(connection, capsule_id)?;
    if record.5.is_some_and(|expires_at| expires_at <= now_ms()) {
        return Err("This capsule has expired.".to_string());
    }
    if let Some(expected_hash) = record.4.as_deref() {
        let supplied = password.unwrap_or_default();
        if supplied.trim().is_empty()
            || capsule_password_hash(capsule_id, supplied) != expected_hash
        {
            return Err("This capsule needs its password before it can be opened.".to_string());
        }
    }
    Ok(record)
}

fn load_capsule(
    connection: &Connection,
    roots: &StorageRoots,
    capsule_id: &str,
) -> Result<CapsuleDto, String> {
    let record = load_capsule_record(connection, capsule_id)?;
    let project = load_project(connection, roots, &record.0)?;
    let selected_ids = {
        let mut statement = connection
            .prepare(
                "SELECT track_id FROM capsule_tracks WHERE capsule_id = ?1 ORDER BY position ASC",
            )
            .map_err(|error| format!("Could not load capsule sequence: {error}"))?;
        let selected_ids = statement
            .query_map(params![capsule_id], |row| row.get::<_, String>(0))
            .map_err(|error| format!("Could not read capsule sequence: {error}"))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| format!("Could not decode capsule sequence: {error}"))?;
        selected_ids
    };
    let mut track_map = project
        .tracks
        .into_iter()
        .map(|track| (track.id.clone(), track))
        .collect::<HashMap<_, _>>();
    let mut tracks = Vec::with_capacity(selected_ids.len());
    for track_id in selected_ids {
        let mut track = track_map
            .remove(&track_id)
            .ok_or_else(|| "A version in this capsule is no longer available.".to_string())?;
        if !record.3 {
            track.note = None;
            track.moments.clear();
        }
        tracks.push(track);
    }
    let selected_groups = tracks
        .iter()
        .map(|track| track.group_id.clone())
        .collect::<HashSet<_>>();
    let project_note = record.3.then_some(project.project_note).flatten();
    let transitions = if record.3 {
        project
            .transitions
            .into_iter()
            .filter(|transition| {
                selected_groups.contains(&transition.from_group_id)
                    && selected_groups.contains(&transition.to_group_id)
            })
            .collect()
    } else {
        Vec::new()
    };
    Ok(CapsuleDto {
        id: capsule_id.to_string(),
        project_id: record.0,
        project_title: project.title,
        project_description: project.description,
        title: record.1,
        message: record.2,
        artwork_path: project.artwork_path,
        include_notes: record.3,
        has_password: record.4.is_some(),
        expires_at: record.5,
        created_at: record.6,
        updated_at: record.7,
        share_reference: format!("opal://capsule/{capsule_id}"),
        is_expired: record.5.is_some_and(|expires_at| expires_at <= now_ms()),
        tracks,
        project_note,
        transitions,
        responses: load_capsule_responses(connection, capsule_id)?,
    })
}

fn list_capsule_summaries(
    connection: &Connection,
    project_id: &str,
) -> Result<Vec<CapsuleSummaryDto>, String> {
    let mut statement = connection
        .prepare(
            "SELECT c.id, c.project_id, c.title, c.message, c.include_notes, c.password_hash,
                    c.expires_at, c.created_at, c.updated_at, COUNT(ct.track_id),
                    COALESCE(SUM(CASE WHEN ct.track_id IS NOT NULL AND t.id IS NULL THEN 1 ELSE 0 END), 0)
             FROM listening_capsules c
             LEFT JOIN capsule_tracks ct ON ct.capsule_id = c.id
             LEFT JOIN tracks t ON t.id = ct.track_id
             WHERE c.project_id = ?1
             GROUP BY c.id
             ORDER BY c.updated_at DESC, c.created_at DESC",
        )
        .map_err(|error| format!("Could not list local capsules: {error}"))?;
    let summaries = statement
        .query_map(params![project_id], |row| {
            let expires_at: Option<i64> = row.get(6)?;
            Ok(CapsuleSummaryDto {
                id: row.get(0)?,
                project_id: row.get(1)?,
                title: row.get(2)?,
                message: row.get(3)?,
                include_notes: row.get::<_, i64>(4)? != 0,
                has_password: row.get::<_, Option<String>>(5)?.is_some(),
                expires_at,
                created_at: row.get(7)?,
                updated_at: row.get(8)?,
                track_count: row.get::<_, i64>(9)?.max(0) as usize,
                missing_version_count: row.get::<_, i64>(10)?.max(0) as usize,
                is_expired: expires_at.is_some_and(|value| value <= now_ms()),
            })
        })
        .map_err(|error| format!("Could not read local capsules: {error}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| format!("Could not decode local capsules: {error}"))?;
    Ok(summaries)
}

fn valid_moment_state(state: &str) -> bool {
    matches!(state, "keep" | "change" | "question" | "idea")
}

fn carry_unresolved_moments(
    connection: &Connection,
    source_track_id: &str,
    target_track_id: &str,
) -> Result<(), String> {
    let mut statement = connection
        .prepare(
            "SELECT id, lineage_id, time_ms, state, text
             FROM moments WHERE track_id = ?1 AND is_resolved = 0
             ORDER BY time_ms ASC, created_at ASC",
        )
        .map_err(|error| format!("Could not prepare moments to carry forward: {error}"))?;
    let moments = statement
        .query_map(params![source_track_id], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, i64>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, String>(4)?,
            ))
        })
        .map_err(|error| format!("Could not read moments to carry forward: {error}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| format!("Could not decode moments to carry forward: {error}"))?;
    drop(statement);
    let timestamp = now_ms();
    for (parent_id, lineage_id, time_ms, state, text) in moments {
        connection
            .execute(
                "INSERT INTO moments (id, track_id, lineage_id, time_ms, state, text, is_resolved, parent_id, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0, ?7, ?8, ?8)",
                params![
                    Uuid::new_v4().to_string(),
                    target_track_id,
                    lineage_id,
                    time_ms,
                    state,
                    text,
                    parent_id,
                    timestamp
                ],
            )
            .map_err(|error| format!("Could not carry a moment into the new version: {error}"))?;
    }
    Ok(())
}

#[cfg(test)]
fn copy_import_to_staging(
    source: &Path,
    staged_file: &Path,
    injected_failure: Option<ImportFailurePoint>,
) -> Result<(), String> {
    copy_import_with_progress(source, staged_file, injected_failure, |_, _| {})
}

fn copy_import_with_progress(
    source: &Path,
    staged_file: &Path,
    injected_failure: Option<ImportFailurePoint>,
    mut progress: impl FnMut(u64, u64),
) -> Result<(), String> {
    if injected_failure == Some(ImportFailurePoint::DuringStagingCopy) {
        return Err("Injected import copy failure while staging the source file.".to_string());
    }
    let result = (|| {
        let mut input = File::open(source).map_err(|error| format!("Could not open source audio: {error}"))?;
        let total = input.metadata().map_err(|error| format!("Could not inspect source audio: {error}"))?.len();
        let mut output = File::create(staged_file).map_err(|error| format!("Could not stage audio: {error}"))?;
        let mut buffer = vec![0u8; 256 * 1024];
        let mut copied = 0u64;
        let mut last_update = Instant::now();
        progress(0, total);
        loop {
            let count = input.read(&mut buffer).map_err(|error| format!("Could not read source audio: {error}"))?;
            if count == 0 { break; }
            output.write_all(&buffer[..count]).map_err(|error| format!("Could not copy into OPAL storage: {error}"))?;
            copied += count as u64;
            if last_update.elapsed().as_millis() >= 50 {
                progress(copied, total);
                last_update = Instant::now();
            }
        }
        if copied != total {
            return Err("The source file changed during import. Please try again.".to_string());
        }
        output.sync_all().map_err(|error| format!("Could not finish writing audio: {error}"))?;
        progress(copied, total);
        Ok(())
    })();
    if result.is_err() { let _ = fs::remove_file(staged_file); }
    result
}

fn maybe_fail_import(
    injected: Option<ImportFailurePoint>,
    phase: ImportFailurePoint,
) -> Result<(), String> {
    if injected == Some(phase) {
        Err(format!("Injected import failure at {phase:?}."))
    } else {
        Ok(())
    }
}

fn commit_imported_track(
    connection: &mut Connection,
    staged_file: &Path,
    managed_path: &Path,
    new_group: Option<(&str, &str, i64)>,
    track: &TrackDto,
    position: i64,
    source_hash: &str,
    source_track_id: Option<&str>,
    injected_failure: Option<ImportFailurePoint>,
) -> Result<(), String> {
    fs::rename(staged_file, managed_path)
        .map_err(|error| format!("Could not commit managed audio: {error}"))?;
    let result = (|| {
        let transaction = connection
            .transaction()
            .map_err(|error| format!("Could not begin imported track transaction: {error}"))?;
        if let Some((group_id, title, group_position)) = new_group {
            transaction
                .execute(
                    "INSERT INTO track_groups (id, project_id, title, position, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
                    params![group_id, track.project_id, title, group_position, now_ms()],
                )
                .map_err(|error| format!("Could not create track group: {error}"))?;
        }
        maybe_fail_import(injected_failure, ImportFailurePoint::AfterGroupCreated)?;
        transaction
            .execute(
                "INSERT INTO tracks (id, project_id, group_id, title, position, version_name, version_position, is_current, duration_ms, format, managed_file_ref, source_hash, created_at, file_created_at, file_modified_at, original_file_name) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)",
                params![
                    track.id,
                    track.project_id,
                    track.group_id,
                    track.source_title,
                    position,
                    track.version_name,
                    track.version_position,
                    track.is_current,
                    track.duration_ms,
                    track.format,
                    track.managed_file_ref,
                    source_hash,
                    now_ms(),
                    track.file_created_at,
                    track.file_modified_at,
                    track.original_file_name
                ],
            )
            .map_err(|error| format!("Could not save the imported track: {error}"))?;
        maybe_fail_import(injected_failure, ImportFailurePoint::AfterTrackInserted)?;
        if let Some(source_track_id) = source_track_id {
            carry_unresolved_moments(&transaction, source_track_id, &track.id)?;
        }
        transaction
            .execute(
                "UPDATE projects SET updated_at = ?1 WHERE id = ?2",
                params![now_ms(), track.project_id],
            )
            .map_err(|error| format!("Could not update project timestamp: {error}"))?;
        transaction
            .commit()
            .map_err(|error| format!("Could not commit imported track: {error}"))?;
        Ok::<(), String>(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(managed_path);
    }
    result
}

#[tauri::command(rename = "createMoment", rename_all = "camelCase")]
async fn create_moment(
    app: tauri::AppHandle,
    project_id: String,
    track_id: String,
    time_ms: i64,
    state: String,
    text: Option<String>,
) -> Result<ProjectDto, String> {
    run_library_task("create_moment", move || {
    let _operation = lock_library_operation()?;
    let roots = prepare_storage(&app)?;
    let state = state.trim().to_lowercase();
    if !valid_moment_state(&state) {
        return Err("Choose a valid moment decision.".to_string());
    }
    let connection = open_database(&roots.db_path)?;
    let duration_ms: i64 = connection
        .query_row(
            "SELECT duration_ms FROM tracks WHERE id = ?1 AND project_id = ?2",
            params![track_id, project_id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|error| format!("Could not verify moment track: {error}"))?
        .ok_or_else(|| "Track version no longer exists in this project.".to_string())?;
    let timestamp = now_ms();
    let moment_id = Uuid::new_v4().to_string();
    let before = moment_undo::capture(&connection, &moment_id)?;
    connection
        .execute(
            "INSERT INTO moments (id, track_id, lineage_id, time_ms, state, text, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)",
            params![
                moment_id,
                track_id,
                Uuid::new_v4().to_string(),
                time_ms.max(0).min(duration_ms.max(0)),
                state,
                text.unwrap_or_default(),
                timestamp
            ],
        )
        .map_err(|error| format!("Could not save moment: {error}"))?;
    connection
        .execute(
            "UPDATE projects SET updated_at = ?1 WHERE id = ?2",
            params![timestamp, project_id],
        )
        .map_err(|error| format!("Could not update project timestamp: {error}"))?;
    let after = moment_undo::capture(&connection, &moment_id)?;
    moment_undo::record(&roots.db_path, &project_id, &moment_id, before, after);
    load_project(&connection, &roots, &project_id)
    }).await
}

#[tauri::command(rename = "updateMoment", rename_all = "camelCase")]
async fn update_moment(
    app: tauri::AppHandle,
    project_id: String,
    moment_id: String,
    time_ms: i64,
    state: String,
    text: String,
    is_resolved: bool,
) -> Result<ProjectDto, String> {
    run_library_task("update_moment", move || {
    let _operation = lock_library_operation()?;
    let roots = prepare_storage(&app)?;
    let state = state.trim().to_lowercase();
    if !valid_moment_state(&state) {
        return Err("Choose a valid moment decision.".to_string());
    }
    let connection = open_database(&roots.db_path)?;
    let duration_ms: i64 = connection
        .query_row(
            "SELECT tracks.duration_ms FROM moments JOIN tracks ON tracks.id = moments.track_id
             WHERE moments.id = ?1 AND tracks.project_id = ?2",
            params![moment_id, project_id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|error| format!("Could not verify moment: {error}"))?
        .ok_or_else(|| "Moment no longer exists in this project.".to_string())?;
    let before = moment_undo::capture(&connection, &moment_id)?;
    let timestamp = now_ms();
    let changed = connection
        .execute(
            "UPDATE moments SET time_ms = ?1, state = ?2, text = ?3, is_resolved = ?4, updated_at = ?5
             WHERE id = ?6 AND track_id IN (SELECT id FROM tracks WHERE project_id = ?7)",
            params![
                time_ms.max(0).min(duration_ms.max(0)),
                state,
                text,
                is_resolved,
                timestamp,
                moment_id,
                project_id
            ],
        )
        .map_err(|error| format!("Could not update moment: {error}"))?;
    if changed == 0 {
        return Err("Moment no longer exists in this project.".to_string());
    }
    connection
        .execute(
            "UPDATE projects SET updated_at = ?1 WHERE id = ?2",
            params![timestamp, project_id],
        )
        .map_err(|error| format!("Could not update project timestamp: {error}"))?;
    let after = moment_undo::capture(&connection, &moment_id)?;
    moment_undo::record(&roots.db_path, &project_id, &moment_id, before, after);
    load_project(&connection, &roots, &project_id)
    }).await
}

#[tauri::command(rename = "deleteMoment", rename_all = "camelCase")]
async fn delete_moment(
    app: tauri::AppHandle,
    project_id: String,
    moment_id: String,
) -> Result<ProjectDto, String> {
    run_library_task("delete_moment", move || {
        let _operation = lock_library_operation()?;
        let roots = prepare_storage(&app)?;
        let mut connection = open_database(&roots.db_path)?;
        let before = moment_undo::capture(&connection, &moment_id)?;
        let transaction = connection
            .transaction()
            .map_err(|error| format!("Could not begin moment removal: {error}"))?;

        let exists: bool = transaction
            .query_row(
                "SELECT EXISTS(
                SELECT 1 FROM moments
                JOIN tracks ON tracks.id = moments.track_id
                WHERE moments.id = ?1 AND tracks.project_id = ?2
            )",
                params![moment_id, project_id],
                |row| row.get(0),
            )
            .map_err(|error| format!("Could not verify moment: {error}"))?;
        if !exists {
            return Err("Moment no longer exists in this project.".to_string());
        }

        let timestamp = now_ms();
        transaction
            .execute(
                "UPDATE listening_capsules SET updated_at = ?1
             WHERE id IN (SELECT capsule_id FROM capsule_responses WHERE moment_id = ?2)",
                params![timestamp, moment_id],
            )
            .map_err(|error| format!("Could not update affected Capsule: {error}"))?;
        transaction
            .execute(
                "DELETE FROM moments
             WHERE id = ?1 AND track_id IN (SELECT id FROM tracks WHERE project_id = ?2)",
                params![moment_id, project_id],
            )
            .map_err(|error| format!("Could not remove moment: {error}"))?;
        transaction
            .execute(
                "UPDATE projects SET updated_at = ?1 WHERE id = ?2",
                params![timestamp, project_id],
            )
            .map_err(|error| format!("Could not update project timestamp: {error}"))?;
        transaction
            .commit()
            .map_err(|error| format!("Could not commit moment removal: {error}"))?;

        let after = moment_undo::capture(&connection, &moment_id)?;
        moment_undo::record(&roots.db_path, &project_id, &moment_id, before, after);
        load_project(&connection, &roots, &project_id)
    })
    .await
}

#[tauri::command(rename = "updateTransition", rename_all = "camelCase")]
async fn update_transition(
    app: tauri::AppHandle,
    project_id: String,
    from_group_id: String,
    to_group_id: String,
    gap_ms: i64,
    note: String,
) -> Result<ProjectDto, String> {
    run_library_task("update_transition", move || {
    let _operation = lock_library_operation()?;
    let roots = prepare_storage(&app)?;
    if from_group_id == to_group_id {
        return Err("A transition needs two different tracks.".to_string());
    }
    let connection = open_database(&roots.db_path)?;
    let group_count: i64 = connection
        .query_row(
            "SELECT COUNT(*) FROM track_groups WHERE project_id = ?1 AND id IN (?2, ?3)",
            params![project_id, from_group_id, to_group_id],
            |row| row.get(0),
        )
        .map_err(|error| format!("Could not verify transition tracks: {error}"))?;
    if group_count != 2 {
        return Err("Those tracks no longer exist in this project.".to_string());
    }
    let timestamp = now_ms();
    connection
        .execute(
            "INSERT INTO sequence_transitions (id, project_id, from_group_id, to_group_id, gap_ms, note, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
             ON CONFLICT(project_id, from_group_id, to_group_id)
             DO UPDATE SET gap_ms = excluded.gap_ms, note = excluded.note, updated_at = excluded.updated_at",
            params![
                Uuid::new_v4().to_string(),
                project_id,
                from_group_id,
                to_group_id,
                gap_ms.max(0).min(600_000),
                note,
                timestamp
            ],
        )
        .map_err(|error| format!("Could not save sequence transition: {error}"))?;
    connection
        .execute(
            "UPDATE projects SET updated_at = ?1 WHERE id = ?2",
            params![timestamp, project_id],
        )
        .map_err(|error| format!("Could not update project timestamp: {error}"))?;
    load_project(&connection, &roots, &project_id)
    }).await
}

fn capsule_local_group_id(
    connection: &Connection,
    project_id: &str,
    track_id: &str,
) -> Result<String, String> {
    let track: Option<(String, String)> = connection
        .query_row(
            "SELECT COALESCE(group_id, id), source_kind FROM tracks WHERE id = ?1 AND project_id = ?2",
            params![track_id, project_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()
        .map_err(|error| format!("Could not verify capsule version: {error}"))?;
    let (group_id, source_kind) = track
        .ok_or_else(|| "A selected version no longer exists in this project.".to_string())?;
    if source_kind != "local" {
        return Err("Capsules only include locally stored audio. Provider-linked tracks are omitted.".to_string());
    }
    Ok(group_id)
}

#[tauri::command(rename = "createCapsule", rename_all = "camelCase")]
async fn create_capsule(
    app: tauri::AppHandle,
    project_id: String,
    track_ids: Vec<String>,
    include_notes: bool,
    password: Option<String>,
    expires_at: Option<i64>,
    title: Option<String>,
    message: Option<String>,
) -> Result<CapsuleDto, String> {
    run_library_task("create_capsule", move || {
    let _operation = lock_library_operation()?;
    let roots = prepare_storage(&app)?;
    if track_ids.is_empty() {
        return Err("Choose at least one version for the capsule.".to_string());
    }
    if expires_at.is_some_and(|value| value <= now_ms()) {
        return Err("Choose an expiry in the future.".to_string());
    }
    let mut connection = open_database(&roots.db_path)?;
    let project_title: String = connection
        .query_row(
            "SELECT title FROM projects WHERE id = ?1",
            params![project_id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|error| format!("Could not verify capsule project: {error}"))?
        .ok_or_else(|| "Project no longer exists.".to_string())?;
    let mut seen_groups = HashSet::new();
    for track_id in &track_ids {
        let group_id = capsule_local_group_id(&connection, &project_id, track_id)?;
        if !seen_groups.insert(group_id) {
            return Err("Choose only one version from each track for a capsule.".to_string());
        }
    }
    let capsule_id = Uuid::new_v4().to_string();
    let timestamp = now_ms();
    let title = title.unwrap_or_default().trim().to_string();
    let title = if title.is_empty() {
        project_title
    } else {
        title
    };
    let message = message.unwrap_or_default().trim().to_string();
    let password_hash = password
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(|value| capsule_password_hash(&capsule_id, value));
    let transaction = connection
        .transaction()
        .map_err(|error| format!("Could not begin capsule creation: {error}"))?;
    transaction
        .execute(
            "INSERT INTO listening_capsules (id, project_id, title, message, include_notes, password_hash, expires_at, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)",
            params![
                capsule_id,
                project_id,
                title,
                message,
                include_notes,
                password_hash,
                expires_at,
                timestamp
            ],
        )
        .map_err(|error| format!("Could not save capsule: {error}"))?;
    for (position, track_id) in track_ids.iter().enumerate() {
        transaction
            .execute(
                "INSERT INTO capsule_tracks (capsule_id, track_id, position, created_at) VALUES (?1, ?2, ?3, ?4)",
                params![capsule_id, track_id, position as i64, timestamp],
            )
            .map_err(|error| format!("Could not save capsule sequence: {error}"))?;
    }
    transaction
        .commit()
        .map_err(|error| format!("Could not commit capsule: {error}"))?;
    load_capsule(&connection, &roots, &capsule_id)
    }).await
}

#[tauri::command(rename = "getCapsule", rename_all = "camelCase")]
async fn get_capsule(
    app: tauri::AppHandle,
    capsule_id: String,
    password: Option<String>,
) -> Result<CapsuleDto, String> {
    run_library_task("get_capsule", move || {
        let _operation = lock_library_operation()?;
        let roots = prepare_storage(&app)?;
        let connection = open_database(&roots.db_path)?;
        ensure_capsule_access(&connection, &capsule_id, password.as_deref())?;
        load_capsule(&connection, &roots, &capsule_id)
    })
    .await
}

#[tauri::command(rename = "listCapsules", rename_all = "camelCase")]
async fn list_capsules(
    app: tauri::AppHandle,
    project_id: String,
) -> Result<Vec<CapsuleSummaryDto>, String> {
    run_library_task("list_capsules", move || {
        let _operation = lock_library_operation()?;
        let roots = prepare_storage(&app)?;
        let connection = open_database(&roots.db_path)?;
        let project_exists: bool = connection
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM projects WHERE id = ?1)",
                params![project_id],
                |row| row.get(0),
            )
            .map_err(|error| format!("Could not verify capsule project: {error}"))?;
        if !project_exists {
            return Err("Project no longer exists.".to_string());
        }
        list_capsule_summaries(&connection, &project_id)
    })
    .await
}

#[tauri::command(rename = "addCapsuleResponse", rename_all = "camelCase")]
async fn add_capsule_response(
    app: tauri::AppHandle,
    capsule_id: String,
    track_id: String,
    time_ms: i64,
    state: String,
    text: String,
    password: Option<String>,
) -> Result<CapsuleDto, String> {
    run_library_task("add_capsule_response", move || {
    let _operation = lock_library_operation()?;
    let roots = prepare_storage(&app)?;
    let state = state.trim().to_lowercase();
    if !valid_moment_state(&state) {
        return Err("Choose a valid response state.".to_string());
    }
    let text = text.trim().to_string();
    if text.is_empty() {
        return Err("Write a response before sending it back to OPAL.".to_string());
    }
    let mut connection = open_database(&roots.db_path)?;
    ensure_capsule_access(&connection, &capsule_id, password.as_deref())?;
    let duration_ms: i64 = connection
        .query_row(
            "SELECT tracks.duration_ms FROM capsule_tracks
             JOIN tracks ON tracks.id = capsule_tracks.track_id
             WHERE capsule_tracks.capsule_id = ?1 AND capsule_tracks.track_id = ?2",
            params![capsule_id, track_id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|error| format!("Could not verify capsule response track: {error}"))?
        .ok_or_else(|| "That version is not part of this capsule.".to_string())?;
    let timestamp = now_ms();
    let moment_id = Uuid::new_v4().to_string();
    let response_id = Uuid::new_v4().to_string();
    let time_ms = time_ms.max(0).min(duration_ms.max(0));
    let transaction = connection
        .transaction()
        .map_err(|error| format!("Could not begin capsule response: {error}"))?;
    transaction
        .execute(
            "INSERT INTO moments (id, track_id, lineage_id, time_ms, state, text, is_resolved, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0, ?7, ?7)",
            params![
                moment_id,
                track_id,
                format!("capsule-response:{response_id}"),
                time_ms,
                state,
                text,
                timestamp
            ],
        )
        .map_err(|error| format!("Could not add response moment: {error}"))?;
    transaction
        .execute(
            "INSERT INTO capsule_responses (id, capsule_id, track_id, moment_id, time_ms, state, text, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![response_id, capsule_id, track_id, moment_id, time_ms, state, text, timestamp],
        )
        .map_err(|error| format!("Could not save capsule response: {error}"))?;
    transaction
        .execute(
            "UPDATE listening_capsules SET updated_at = ?1 WHERE id = ?2",
            params![timestamp, capsule_id],
        )
        .map_err(|error| format!("Could not update capsule timestamp: {error}"))?;
    transaction
        .execute(
            "UPDATE projects SET updated_at = ?1 WHERE id = (SELECT project_id FROM listening_capsules WHERE id = ?2)",
            params![timestamp, capsule_id],
        )
        .map_err(|error| format!("Could not update project timestamp: {error}"))?;
    transaction
        .commit()
        .map_err(|error| format!("Could not commit capsule response: {error}"))?;
    load_capsule(&connection, &roots, &capsule_id)
    }).await
}

fn safe_managed_path(roots: &StorageRoots, managed_path: &str) -> Result<PathBuf, String> {
    let relative = Path::new(managed_path);
    if relative.is_absolute()
        || relative
            .components()
            .any(|component| matches!(component, std::path::Component::ParentDir))
    {
        return Err("That managed path is not inside OPAL storage.".to_string());
    }
    let path = roots.root.join(relative);
    if !path.starts_with(&roots.audio_dir) && !path.starts_with(&roots.artwork_dir) {
        return Err("That managed path is not inside OPAL storage.".to_string());
    }
    Ok(path)
}

fn validate_project_storage_id(project_id: &str) -> Result<(), String> {
    let is_safe = !project_id.is_empty()
        && project_id.len() <= 128
        && project_id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'));
    if !is_safe {
        return Err("That project ID cannot be used as a managed storage folder.".to_string());
    }
    Ok(())
}

fn project_storage_dir(root: &Path, project_id: &str) -> Result<PathBuf, String> {
    validate_project_storage_id(project_id)?;
    Ok(root.join(project_id))
}

fn queue_managed_cleanup(connection: &Connection, managed_path: &str) -> Result<(), String> {
    connection
        .execute(
            "INSERT OR IGNORE INTO cleanup_queue (id, managed_path, queued_at) VALUES (?1, ?2, ?3)",
            params![Uuid::new_v4().to_string(), managed_path, now_ms()],
        )
        .map_err(|error| format!("Could not queue managed cleanup: {error}"))?;
    Ok(())
}

fn retry_pending_cleanup(roots: &StorageRoots) -> Result<(), String> {
    let connection = open_database(&roots.db_path)?;
    let mut statement = connection
        .prepare("SELECT managed_path FROM cleanup_queue ORDER BY queued_at ASC")
        .map_err(|error| format!("Could not read pending cleanup: {error}"))?;
    let paths = statement
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(|error| format!("Could not decode pending cleanup: {error}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| format!("Could not collect pending cleanup: {error}"))?;
    drop(statement);

    for managed_path in paths {
        let path = match safe_managed_path(roots, &managed_path) {
            Ok(path) => path,
            Err(_) => {
                let _ = connection.execute(
                    "DELETE FROM cleanup_queue WHERE managed_path = ?1",
                    params![managed_path],
                );
                continue;
            }
        };
        let is_artwork = managed_path.starts_with("artwork/");
        let is_directory = path.is_dir();
        let references: i64 = if is_artwork {
            connection
                .query_row(
                    "SELECT COUNT(*) FROM projects WHERE artwork_ref = ?1 OR artwork_ref LIKE ?2",
                    params![managed_path, format!("{managed_path}/%")],
                    |row| row.get(0),
                )
                .map_err(|error| format!("Could not check artwork cleanup references: {error}"))?
        } else if is_directory {
            connection
                .query_row(
                    "SELECT COUNT(*) FROM tracks WHERE managed_file_ref = ?1 OR managed_file_ref LIKE ?2",
                    params![managed_path, format!("{managed_path}/%")],
                    |row| row.get(0),
                )
                .map_err(|error| format!("Could not check audio folder cleanup references: {error}"))?
        } else {
            connection
                .query_row(
                    "SELECT COUNT(*) FROM tracks WHERE managed_file_ref = ?1",
                    params![managed_path],
                    |row| row.get(0),
                )
                .map_err(|error| format!("Could not check audio cleanup references: {error}"))?
        };
        if references > 0 {
            let _ = connection.execute(
                "DELETE FROM cleanup_queue WHERE managed_path = ?1",
                params![managed_path],
            );
            continue;
        }
        let result = if is_artwork || is_directory {
            if path.is_dir() {
                fs::remove_dir_all(&path)
            } else {
                Ok(())
            }
        } else if path.is_file() {
            fs::remove_file(&path)
        } else {
            Ok(())
        };
        if result.is_ok() {
            let _ = connection.execute(
                "DELETE FROM cleanup_queue WHERE managed_path = ?1",
                params![managed_path],
            );
        }
    }
    Ok(())
}

fn remove_managed_file_if_unreferenced(
    connection: &Connection,
    roots: &StorageRoots,
    managed_file_ref: &str,
) -> Result<(), String> {
    if managed_file_ref.is_empty() {
        return Ok(());
    }
    let references: i64 = match connection.query_row(
        "SELECT COUNT(*) FROM tracks WHERE managed_file_ref = ?1",
        params![managed_file_ref],
        |row| row.get(0),
    ) {
        Ok(references) => references,
        Err(_) => {
            let _ = queue_managed_cleanup(connection, managed_file_ref);
            return Ok(());
        }
    };
    if references == 0 {
        let managed_path = match safe_managed_path(roots, managed_file_ref) {
            Ok(path) => path,
            Err(_) => return Ok(()),
        };
        if managed_path.is_file() {
            if fs::remove_file(&managed_path).is_err() {
                let _ = queue_managed_cleanup(connection, managed_file_ref);
            }
        }
    }
    Ok(())
}

fn project_artwork_ref(
    connection: &Connection,
    project_id: &str,
) -> Result<Option<Option<String>>, String> {
    connection
        .query_row(
            "SELECT artwork_ref FROM projects WHERE id = ?1",
            params![project_id],
            |row| row.get::<_, Option<String>>(0),
        )
        .optional()
        .map_err(|error| format!("Could not locate project: {error}"))
}

fn send_import_progress(app: &tauri::AppHandle, progress: ImportProgress) {
    if let Some(state) = app.try_state::<ImportState>() {
        if let Ok(mut latest) = state.latest.lock() {
            latest.insert(progress.project_id.clone(), progress.clone());
        }
    }
    let _ = app.emit("opal://import-progress", progress);
}

impl ImportState {
    fn begin(&self, project_id: &str) -> Result<ImportGuard<'_>, String> {
        let mut active = self
            .active_projects
            .lock()
            .map_err(|_| "OPAL import state is unavailable.".to_string())?;
        if !active.insert(project_id.to_string()) {
            return Err("An import is already running for this project.".to_string());
        }
        Ok(ImportGuard {
            state: self,
            project_id: project_id.to_string(),
        })
    }

    fn status(&self, project_id: &str) -> ImportStatus {
        let active = self
            .active_projects
            .lock()
            .map(|projects| projects.contains(project_id))
            .unwrap_or(false);
        let progress = self
            .latest
            .lock()
            .ok()
            .and_then(|latest| latest.get(project_id).cloned());
        ImportStatus { progress, active }
    }
}

#[tauri::command(rename = "listProjects", rename_all = "camelCase")]
async fn list_projects(app: tauri::AppHandle) -> Result<Vec<ProjectDto>, String> {
    run_library_task("list_projects", move || {
        let _operation = lock_library_operation()?;
        let roots = prepare_storage(&app)?;
        load_projects(&roots)
    })
    .await
}

#[tauri::command(rename = "getProject", rename_all = "camelCase")]
async fn get_project(app: tauri::AppHandle, project_id: String) -> Result<ProjectDto, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _operation = lock_library_operation()?;
        let roots = prepare_storage(&app)?;
        let connection = open_database(&roots.db_path)?;
        load_project(&connection, &roots, &project_id)
    })
    .await
    .map_err(|error| format!("Could not load project: {error}"))?
}

#[tauri::command(rename = "appleMusicStatus")]
fn apple_music_status() -> serde_json::Value {
    #[cfg(target_os = "macos")]
    {
        let available = unsafe { opal_music_available() != 0 };
        let pointer = unsafe { opal_music_status_json() };
        if pointer.is_null() {
            return serde_json::json!({ "available": available });
        }
        let snapshot = unsafe { std::ffi::CStr::from_ptr(pointer) }
            .to_string_lossy()
            .into_owned();
        unsafe { opal_music_free_string(pointer) };
        let mut value = serde_json::from_str::<serde_json::Value>(&snapshot)
            .unwrap_or_else(|_| serde_json::json!({}));
        if let Some(object) = value.as_object_mut() {
            object.insert("available".to_string(), serde_json::json!(available));
        }
        value
    }
    #[cfg(not(target_os = "macos"))]
    {
        serde_json::json!({ "available": false })
    }
}

#[tauri::command(rename = "appleMusicRequestAuthorization")]
fn apple_music_request_authorization() -> Result<(), String> {
    #[cfg(target_os = "macos")]
    unsafe {
        opal_music_request_authorization();
        return Ok(());
    }
    #[cfg(not(target_os = "macos"))]
    Err("Apple Music playback is available in the OPAL macOS app.".to_string())
}

fn apple_music_catalog_id(value: &str) -> Result<std::ffi::CString, String> {
    let catalog_id = value.trim();
    if catalog_id.is_empty()
        || catalog_id.len() > 32
        || !catalog_id.bytes().all(|byte| byte.is_ascii_digit())
    {
        return Err("This Apple Music link doesn’t contain a valid song ID.".to_string());
    }
    std::ffi::CString::new(catalog_id)
        .map_err(|_| "This Apple Music song ID is invalid.".to_string())
}

#[tauri::command(rename = "appleMusicResolveSong", rename_all = "camelCase")]
fn apple_music_resolve_song(catalog_id: String) -> Result<(), String> {
    let catalog_id = apple_music_catalog_id(&catalog_id)?;
    #[cfg(target_os = "macos")]
    unsafe {
        opal_music_resolve_song(catalog_id.as_ptr());
        return Ok(());
    }
    #[cfg(not(target_os = "macos"))]
    Err("Apple Music song lookup is available in the OPAL macOS app.".to_string())
}

#[tauri::command(rename = "appleMusicSearchCatalog", rename_all = "camelCase")]
fn apple_music_search_catalog(term: String, offset: i32, request_id: i64) -> Result<(), String> {
    let term = term.trim();
    if term.is_empty() || term.chars().count() > 120 {
        return Err("Enter a search term up to 120 characters.".to_string());
    }
    let term = std::ffi::CString::new(term)
        .map_err(|_| "The Apple Music search term is invalid.".to_string())?;
    #[cfg(target_os = "macos")]
    unsafe {
        opal_music_search_catalog(term.as_ptr(), offset.max(0), request_id.max(1));
        return Ok(());
    }
    #[cfg(not(target_os = "macos"))]
    Err("Apple Music catalog search is available in the OPAL macOS app.".to_string())
}

fn apple_music_resource_id(value: &str) -> Result<std::ffi::CString, String> {
    let id = value.trim();
    if id.is_empty()
        || id.len() > 128
        || !id.bytes().all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'-'))
    {
        return Err("This Apple Music collection ID is invalid.".to_string());
    }
    std::ffi::CString::new(id).map_err(|_| "This Apple Music collection ID is invalid.".to_string())
}

#[tauri::command(rename = "appleMusicResolveCollection", rename_all = "camelCase")]
fn apple_music_resolve_collection(
    kind: String,
    catalog_id: String,
    storefront: String,
    is_library: bool,
    request_id: i64,
) -> Result<(), String> {
    let kind = kind.trim();
    if !matches!(kind, "album" | "playlist") {
        return Err("Only Apple Music albums and playlists can be imported as collections.".to_string());
    }
    let storefront = storefront.trim().to_ascii_lowercase();
    if storefront.len() != 2 || !storefront.bytes().all(|byte| byte.is_ascii_alphabetic()) {
        return Err("This Apple Music link has an invalid storefront.".to_string());
    }
    if is_library && kind != "playlist" {
        return Err("Only personal Apple Music playlists can be imported from the library.".to_string());
    }
    let kind = std::ffi::CString::new(kind).expect("static collection kind");
    let catalog_id = apple_music_resource_id(&catalog_id)?;
    let storefront = std::ffi::CString::new(storefront).expect("storefront contains only ASCII letters");
    #[cfg(target_os = "macos")]
    unsafe {
        opal_music_resolve_collection(
            kind.as_ptr(),
            catalog_id.as_ptr(),
            storefront.as_ptr(),
            i32::from(is_library),
            request_id.max(1),
        );
        return Ok(());
    }
    #[cfg(not(target_os = "macos"))]
    Err("Apple Music collection import is available in the OPAL macOS app.".to_string())
}

#[tauri::command(rename = "appleMusicLoadCollectionNext", rename_all = "camelCase")]
fn apple_music_load_collection_next(request_id: i64) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    unsafe {
        opal_music_load_collection_next(request_id.max(1));
        return Ok(());
    }
    #[cfg(not(target_os = "macos"))]
    Err("Apple Music collection import is available in the OPAL macOS app.".to_string())
}

#[tauri::command(rename = "appleMusicPlaySong", rename_all = "camelCase")]
fn apple_music_play_song(catalog_id: String) -> Result<(), String> {
    let catalog_id = apple_music_catalog_id(&catalog_id)?;
    #[cfg(target_os = "macos")]
    unsafe {
        opal_music_play_song(catalog_id.as_ptr());
        return Ok(());
    }
    #[cfg(not(target_os = "macos"))]
    Err("Apple Music playback is available in the OPAL macOS app.".to_string())
}

#[tauri::command(rename = "appleMusicPrepareSong", rename_all = "camelCase")]
fn apple_music_prepare_song(catalog_id: String) -> Result<(), String> {
    let catalog_id = apple_music_catalog_id(&catalog_id)?;
    #[cfg(target_os = "macos")]
    unsafe {
        opal_music_prepare_song(catalog_id.as_ptr());
        return Ok(());
    }
    #[cfg(not(target_os = "macos"))]
    Err("Apple Music playback is available in the OPAL macOS app.".to_string())
}

#[tauri::command(rename = "appleMusicPause")]
fn apple_music_pause() -> Result<(), String> {
    #[cfg(target_os = "macos")]
    unsafe {
        opal_music_pause();
        return Ok(());
    }
    #[cfg(not(target_os = "macos"))]
    Err("Apple Music playback is available in the OPAL macOS app.".to_string())
}

#[tauri::command(rename = "appleMusicResume")]
fn apple_music_resume() -> Result<(), String> {
    #[cfg(target_os = "macos")]
    unsafe {
        opal_music_resume();
        return Ok(());
    }
    #[cfg(not(target_os = "macos"))]
    Err("Apple Music playback is available in the OPAL macOS app.".to_string())
}

#[tauri::command(rename = "appleMusicSeek", rename_all = "camelCase")]
fn apple_music_seek(position_ms: i64) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    unsafe {
        opal_music_seek(position_ms.max(0));
        return Ok(());
    }
    #[cfg(not(target_os = "macos"))]
    Err("Apple Music playback is available in the OPAL macOS app.".to_string())
}

#[tauri::command(rename = "appleMusicStop")]
fn apple_music_stop() -> Result<(), String> {
    #[cfg(target_os = "macos")]
    unsafe {
        opal_music_stop();
        return Ok(());
    }
    #[cfg(not(target_os = "macos"))]
    Err("Apple Music playback is available in the OPAL macOS app.".to_string())
}

fn validate_apple_music_track(input: &AppleMusicTrackInput) -> Result<(), String> {
    let storefront = input.storefront.trim();
    let canonical_url = input.canonical_url.trim();
    let url_host = canonical_url.strip_prefix("https://").and_then(|rest| rest.split('/').next()).unwrap_or_default();
    if !url_host.eq_ignore_ascii_case("music.apple.com") {
        return Err("Use a song link from music.apple.com.".to_string());
    }
    if storefront.len() != 2 || !storefront.bytes().all(|byte| byte.is_ascii_alphabetic()) {
        return Err("The Apple Music link has an invalid storefront.".to_string());
    }
    let catalog_id = input.catalog_id.trim();
    apple_music_catalog_id(catalog_id)?;
    let url_rest = canonical_url.strip_prefix("https://music.apple.com/").unwrap_or_default();
    let path_and_query = url_rest.split('#').next().unwrap_or_default();
    let mut parts = path_and_query.split('?');
    let path = parts.next().unwrap_or_default();
    let segments = path.split('/').filter(|part| !part.is_empty()).collect::<Vec<_>>();
    if !segments.first().is_some_and(|value| value.eq_ignore_ascii_case(storefront)) {
        return Err("The Apple Music link storefront does not match the resolved song.".to_string());
    }
    let query_id = parts.next().unwrap_or_default().split('&').find_map(|pair| {
        let (key, value) = pair.split_once('=')?;
        (key == "i").then_some(value)
    });
    let song_path_id = segments.iter().position(|part| *part == "song").and_then(|index| segments.get(index + 2).copied());
    if query_id != Some(catalog_id) && song_path_id != Some(catalog_id) {
        return Err("The Apple Music link does not reference the resolved song.".to_string());
    }
    if input.title.trim().is_empty()
        || input.artist_name.trim().is_empty()
        || input.duration_ms <= 0
        || input.duration_ms > 86_400_000
    {
        return Err("Apple Music didn’t return complete song details.".to_string());
    }
    if let Some(artwork_url) = input.artwork_url.as_deref() {
        let host = artwork_url
            .strip_prefix("https://")
            .and_then(|rest| rest.split('/').next())
            .unwrap_or_default();
        if !host.ends_with(".mzstatic.com") {
            return Err("Apple Music returned an unsupported artwork address.".to_string());
        }
    }
    Ok(())
}

#[tauri::command(rename = "addAppleMusicTrack", rename_all = "camelCase")]
async fn add_apple_music_track(
    app: tauri::AppHandle,
    input: AppleMusicTrackInput,
) -> Result<ProjectDto, String> {
    run_library_task("add_apple_music_track", move || {
    validate_apple_music_track(&input)?;
    let _operation = lock_library_operation()?;
    let roots = prepare_storage(&app)?;
    let mut connection = open_database(&roots.db_path)?;
    let project_exists: bool = connection
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM projects WHERE id = ?1)",
            params![input.project_id],
            |row| row.get(0),
        )
        .map_err(|error| format!("Could not verify project: {error}"))?;
    if !project_exists {
        return Err("Project no longer exists.".to_string());
    }
    let existing: bool = connection
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM tracks WHERE project_id = ?1 AND source_kind = 'appleMusic' AND provider_track_id = ?2)",
            params![input.project_id, input.catalog_id],
            |row| row.get(0),
        )
        .map_err(|error| format!("Could not check for an existing Apple Music track: {error}"))?;
    if existing {
        return load_project(&connection, &roots, &input.project_id);
    }

    let timestamp = now_ms();
    let group_id = Uuid::new_v4().to_string();
    let track_id = Uuid::new_v4().to_string();
    let group_position: i64 = connection
        .query_row(
            "SELECT COALESCE(MAX(position), -1) + 1 FROM track_groups WHERE project_id = ?1",
            params![input.project_id],
            |row| row.get(0),
        )
        .map_err(|error| format!("Could not choose an Apple Music track position: {error}"))?;
    let track_position: i64 = connection
        .query_row(
            "SELECT COALESCE(MAX(position), -1) + 1 FROM tracks WHERE project_id = ?1",
            params![input.project_id],
            |row| row.get(0),
        )
        .map_err(|error| format!("Could not choose an Apple Music track position: {error}"))?;
    let transaction = connection
        .transaction()
        .map_err(|error| format!("Could not begin Apple Music track import: {error}"))?;
    transaction
        .execute(
            "INSERT INTO track_groups (id, project_id, title, position, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![group_id, input.project_id, input.title.trim(), group_position, timestamp],
        )
        .map_err(|error| format!("Could not create the Apple Music track group: {error}"))?;
    transaction
        .execute(
            "INSERT INTO tracks (id, project_id, group_id, title, position, version_name, version_position, is_current, duration_ms, format, managed_file_ref, source_hash, created_at, source_kind, provider_track_id, provider_url, provider_storefront, provider_artist_name, provider_artwork_url)
             VALUES (?1, ?2, ?3, ?4, ?5, 'Original', 0, 1, ?6, 'APPLE MUSIC', '', '', ?7, 'appleMusic', ?8, ?9, ?10, ?11, ?12)",
            params![
                track_id,
                input.project_id,
                group_id,
                input.title.trim(),
                track_position,
                input.duration_ms,
                timestamp,
                input.catalog_id,
                input.canonical_url,
                input.storefront.to_lowercase(),
                input.artist_name.trim(),
                input.artwork_url
            ],
        )
        .map_err(|error| format!("Could not save the Apple Music track: {error}"))?;
    transaction
        .execute(
            "UPDATE projects SET updated_at = ?1 WHERE id = ?2",
            params![timestamp, input.project_id],
        )
        .map_err(|error| format!("Could not update the project: {error}"))?;
    transaction
        .commit()
        .map_err(|error| format!("Could not finish Apple Music track import: {error}"))?;
    load_project(&connection, &roots, &input.project_id)
    }).await
}

#[tauri::command(rename = "addAppleMusicTracks", rename_all = "camelCase")]
async fn add_apple_music_tracks(
    app: tauri::AppHandle,
    project_id: String,
    songs: Vec<AppleMusicTrackInput>,
) -> Result<AppleMusicBatchImportResult, String> {
    run_library_task("add_apple_music_tracks", move || {
    if songs.is_empty() || songs.len() > 2_000 {
        return Err("Select between 1 and 2,000 Apple Music songs.".to_string());
    }
    for song in &songs {
        if song.project_id != project_id {
            return Err("The collection selection changed projects. Reopen it and try again.".to_string());
        }
        validate_apple_music_track(song)?;
    }
    let _operation = lock_library_operation()?;
    let roots = prepare_storage(&app)?;
    let mut connection = open_database(&roots.db_path)?;
    let project_exists: bool = connection
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM projects WHERE id = ?1)",
            params![project_id],
            |row| row.get(0),
        )
        .map_err(|error| format!("Could not verify project: {error}"))?;
    if !project_exists {
        return Err("Project no longer exists.".to_string());
    }

    let transaction = connection
        .transaction()
        .map_err(|error| format!("Could not begin Apple Music collection import: {error}"))?;
    let timestamp = now_ms();
    let mut group_position: i64 = transaction
        .query_row(
            "SELECT COALESCE(MAX(position), -1) + 1 FROM track_groups WHERE project_id = ?1",
            params![project_id],
            |row| row.get(0),
        )
        .map_err(|error| format!("Could not choose an Apple Music group position: {error}"))?;
    let mut track_position: i64 = transaction
        .query_row(
            "SELECT COALESCE(MAX(position), -1) + 1 FROM tracks WHERE project_id = ?1",
            params![project_id],
            |row| row.get(0),
        )
        .map_err(|error| format!("Could not choose an Apple Music track position: {error}"))?;
    let mut seen = HashSet::new();
    let mut added_count = 0;
    let mut duplicate_count = 0;
    for song in songs {
        if !seen.insert(song.catalog_id.clone()) {
            duplicate_count += 1;
            continue;
        }
        let existing: bool = transaction
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM tracks WHERE project_id = ?1 AND source_kind = 'appleMusic' AND provider_track_id = ?2)",
                params![project_id, song.catalog_id],
                |row| row.get(0),
            )
            .map_err(|error| format!("Could not check for an existing Apple Music track: {error}"))?;
        if existing {
            duplicate_count += 1;
            continue;
        }

        let group_id = Uuid::new_v4().to_string();
        let track_id = Uuid::new_v4().to_string();
        transaction
            .execute(
                "INSERT INTO track_groups (id, project_id, title, position, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
                params![group_id, project_id, song.title.trim(), group_position, timestamp],
            )
            .map_err(|error| format!("Could not create an Apple Music track group: {error}"))?;
        transaction
            .execute(
                "INSERT INTO tracks (id, project_id, group_id, title, position, version_name, version_position, is_current, duration_ms, format, managed_file_ref, source_hash, created_at, source_kind, provider_track_id, provider_url, provider_storefront, provider_artist_name, provider_artwork_url)
                 VALUES (?1, ?2, ?3, ?4, ?5, 'Original', 0, 1, ?6, 'APPLE MUSIC', '', '', ?7, 'appleMusic', ?8, ?9, ?10, ?11, ?12)",
                params![
                    track_id,
                    project_id,
                    group_id,
                    song.title.trim(),
                    track_position,
                    song.duration_ms,
                    timestamp,
                    song.catalog_id,
                    song.canonical_url,
                    song.storefront.to_lowercase(),
                    song.artist_name.trim(),
                    song.artwork_url
                ],
            )
            .map_err(|error| format!("Could not save an Apple Music track: {error}"))?;
        group_position += 1;
        track_position += 1;
        added_count += 1;
    }
    if added_count > 0 {
        transaction
            .execute(
                "UPDATE projects SET updated_at = ?1 WHERE id = ?2",
                params![timestamp, project_id],
            )
            .map_err(|error| format!("Could not update the project: {error}"))?;
    }
    transaction
        .commit()
        .map_err(|error| format!("Could not finish Apple Music collection import: {error}"))?;
    let project = load_project(&connection, &roots, &project_id)?;
    Ok(AppleMusicBatchImportResult {
        project,
        added_count,
        duplicate_count,
    })
    }).await
}

fn validate_spotify_track(input: &SpotifyTrackInput) -> Result<(), String> {
    let url = input.canonical_url.trim();
    let authority_and_path = url.strip_prefix("https://").unwrap_or_default();
    let host = authority_and_path.split(['/', '?', '#']).next().unwrap_or_default();
    let path = authority_and_path
        .split_once('/')
        .map(|(_, path)| path.split(['?', '#']).next().unwrap_or_default())
        .unwrap_or_default();
    let path_parts = path.split('/').filter(|part| !part.is_empty()).collect::<Vec<_>>();
    let matches_track_identity = (host == "open.spotify.com" && path_parts.len() == 2 && path_parts[0] == "track" && path_parts[1] == input.track_id)
        || (host == "spotify.link" && path_parts.len() == 1 && input.track_id == format!("short:{}", path_parts[0]));
    if !matches_track_identity || !matches!(host, "open.spotify.com" | "spotify.link") {
        return Err("Use a Spotify song link from open.spotify.com or spotify.link.".to_string());
    }
    if input.track_id.trim().is_empty() || input.track_id.len() > 128 || input.track_id.bytes().any(|byte| byte.is_ascii_whitespace() || byte.is_ascii_control()) {
        return Err("This Spotify link has an invalid track reference.".to_string());
    }
    if input.title.trim().is_empty() || input.title.trim().len() > 160 {
        return Err("Enter a short title for this Spotify link.".to_string());
    }
    if input.artist.as_ref().is_some_and(|a| a.chars().count() > 200) { return Err("Keep the artist name within 200 characters.".into()); }
    Ok(())
}

#[tauri::command(rename = "addSpotifyLinkTrack", rename_all = "camelCase")]
async fn add_spotify_link_track(
    app: tauri::AppHandle,
    input: SpotifyTrackInput,
) -> Result<ProjectDto, String> {
    run_library_task("add_spotify_link_track", move || {
    validate_spotify_track(&input)?;
    let _operation = lock_library_operation()?;
    let roots = prepare_storage(&app)?;
    let mut connection = open_database(&roots.db_path)?;
    let project_exists: bool = connection.query_row(
        "SELECT EXISTS(SELECT 1 FROM projects WHERE id = ?1)", params![input.project_id], |row| row.get(0),
    ).map_err(|error| format!("Could not verify project: {error}"))?;
    if !project_exists { return Err("Project no longer exists.".to_string()); }
    let existing: bool = connection.query_row(
        "SELECT EXISTS(SELECT 1 FROM tracks WHERE project_id = ?1 AND source_kind = 'spotifyLink' AND provider_track_id = ?2)",
        params![input.project_id, input.track_id], |row| row.get(0),
    ).map_err(|error| format!("Could not check for an existing Spotify link: {error}"))?;
    if existing { return load_project(&connection, &roots, &input.project_id); }
    let timestamp = now_ms();
    let group_id = Uuid::new_v4().to_string();
    let track_id = Uuid::new_v4().to_string();
    let group_position: i64 = connection.query_row(
        "SELECT COALESCE(MAX(position), -1) + 1 FROM track_groups WHERE project_id = ?1", params![input.project_id], |row| row.get(0),
    ).map_err(|error| format!("Could not choose a Spotify track position: {error}"))?;
    let track_position: i64 = connection.query_row(
        "SELECT COALESCE(MAX(position), -1) + 1 FROM tracks WHERE project_id = ?1", params![input.project_id], |row| row.get(0),
    ).map_err(|error| format!("Could not choose a Spotify track position: {error}"))?;
    let transaction = connection.transaction().map_err(|error| format!("Could not begin Spotify track import: {error}"))?;
    transaction.execute(
        "INSERT INTO track_groups (id, project_id, title, position, created_at, artist) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![group_id, input.project_id, input.title.trim(), group_position, timestamp, input.artist.as_deref().unwrap_or_default().trim()],
    ).map_err(|error| format!("Could not create the Spotify track group: {error}"))?;
    transaction.execute(
        "INSERT INTO tracks (id, project_id, group_id, title, position, version_name, version_position, is_current, duration_ms, format, managed_file_ref, source_hash, created_at, source_kind, provider_track_id, provider_url)
         VALUES (?1, ?2, ?3, ?4, ?5, 'Original', 0, 1, 0, 'SPOTIFY LINK', '', '', ?6, 'spotifyLink', ?7, ?8)",
        params![track_id, input.project_id, group_id, input.title.trim(), track_position, timestamp, input.track_id, input.canonical_url],
    ).map_err(|error| format!("Could not save the Spotify track link: {error}"))?;
    transaction.execute("UPDATE projects SET updated_at = ?1 WHERE id = ?2", params![timestamp, input.project_id])
        .map_err(|error| format!("Could not update the project: {error}"))?;
    transaction.commit().map_err(|error| format!("Could not finish Spotify link import: {error}"))?;
    load_project(&connection, &roots, &input.project_id)
    }).await
}

#[tauri::command(rename = "previewProjectPackage", rename_all = "camelCase")]
async fn preview_project_package(
    app: tauri::AppHandle,
    project_id: String,
) -> Result<project_transfer::ProjectPackagePreview, String> {
    run_library_task("preview_project_package", move || {
        let _operation = lock_library_operation()?;
        let roots = prepare_storage(&app)?;
        project_transfer::preview_project_package(&roots, &project_id)
    })
    .await
}

#[tauri::command(rename = "exportProjectPackage", rename_all = "camelCase")]
async fn export_project_package(
    app: tauri::AppHandle,
    project_id: String,
    destination: String,
) -> Result<String, String> {
    run_library_task("export_project_package", move || {
        let _operation = lock_library_operation()?;
        let roots = prepare_storage(&app)?;
        project_transfer::export_project_package(&roots, &project_id, &destination)
    })
    .await
}

#[tauri::command(rename = "previewMobileReview", rename_all = "camelCase")]
async fn preview_mobile_review(
    app: tauri::AppHandle,
    source_path: String,
) -> Result<project_transfer::MobileReviewPreview, String> {
    run_library_task("preview_mobile_review", move || {
        let _operation = lock_library_operation()?;
        let roots = prepare_storage(&app)?;
        project_transfer::preview_mobile_review(&roots, &source_path)
    })
    .await
}

#[tauri::command(rename = "importMobileReview", rename_all = "camelCase")]
async fn import_mobile_review(
    app: tauri::AppHandle,
    source_path: String,
) -> Result<project_transfer::MobileReviewPreview, String> {
    run_library_task("import_mobile_review", move || {
        let _operation = lock_library_operation()?;
        let roots = prepare_storage(&app)?;
        project_transfer::import_mobile_review(&roots, &source_path)
    })
    .await
}

#[tauri::command(rename = "createProject", rename_all = "camelCase")]
async fn create_project(
    app: tauri::AppHandle,
    title: String,
    description: Option<String>,
    artist: Option<String>,
) -> Result<ProjectDto, String> {
    run_library_task("create_project", move || {
    if artist.as_ref().is_some_and(|a| a.chars().count() > 200) { return Err("Keep the artist name within 200 characters.".into()); }
    let _operation = lock_library_operation()?;
    let roots = prepare_storage(&app)?;
    let title = title.trim().to_string();
    if title.is_empty() {
        return Err("Give the project a title before creating it.".to_string());
    }
    let timestamp = now_ms();
    let id = Uuid::new_v4().to_string();
    let connection = open_database(&roots.db_path)?;
    connection
    .execute(
      "INSERT INTO projects (id, title, description, created_at, updated_at, artist) VALUES (?1, ?2, ?3, ?4, ?4, ?5)",
      params![id, title, description.unwrap_or_default(), timestamp, artist.unwrap_or_default().trim()],
    )
    .map_err(|error| format!("Could not create project: {error}"))?;
    load_project(&connection, &roots, &id)
    }).await
}

#[tauri::command(rename = "updateProject", rename_all = "camelCase")]
async fn update_project(
    app: tauri::AppHandle,
    project_id: String,
    title: String,
    description: String,
    artist: Option<String>,
) -> Result<ProjectDto, String> {
    run_library_task("update_project", move || {
    if artist.as_ref().is_some_and(|a| a.chars().count() > 200) {return Err("Keep the artist name within 200 characters.".into());}
    let _operation = lock_library_operation()?;
    let roots = prepare_storage(&app)?;
    let title = title.trim().to_string();
    if title.is_empty() {
        return Err("A project needs a title.".to_string());
    }
    let connection = open_database(&roots.db_path)?;
    let changed = connection
        .execute(
            "UPDATE projects SET title = ?1, description = ?2, updated_at = ?3, artist = COALESCE(?5, artist) WHERE id = ?4",
            params![title, description, now_ms(), project_id, artist.map(|a| a.trim().to_string())],
        )
        .map_err(|error| format!("Could not update project: {error}"))?;
    if changed == 0 {
        return Err("Project no longer exists.".to_string());
    }
    load_project(&connection, &roots, &project_id)
    }).await
}

#[tauri::command(rename = "updateTrackTitle", rename_all = "camelCase")]
async fn update_track_title(
    app: tauri::AppHandle,
    project_id: String,
    track_id: String,
    title: String,
    artist: Option<String>,
) -> Result<ProjectDto, String> {
    run_library_task("update_track_title", move || {
    if title.chars().count() > 300 || artist.as_ref().is_some_and(|a| a.chars().count() > 200) {return Err("Track details are too long.".into());}
    let _operation = lock_library_operation()?;
    let roots = prepare_storage(&app)?;
    let title = title.trim().to_string();
    if title.is_empty() {
        return Err("A track needs a title.".to_string());
    }
    let connection = open_database(&roots.db_path)?;
    let group_id: Option<String> = connection
        .query_row(
            "SELECT COALESCE(group_id, id) FROM tracks WHERE id = ?1 AND project_id = ?2",
            params![track_id, project_id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|error| format!("Could not locate track: {error}"))?;
    let group_id = group_id.ok_or_else(|| "Track no longer exists in this project.".to_string())?;
    let changed = connection
        .execute(
            "UPDATE track_groups SET title = ?1, artist = COALESCE(?4, artist) WHERE id = ?2 AND project_id = ?3",
            params![title, group_id, project_id, artist.map(|a| a.trim().to_string())],
        )
        .map_err(|error| format!("Could not rename track: {error}"))?;
    if changed == 0 {
        connection
            .execute(
                "UPDATE tracks SET title = ?1 WHERE id = ?2 AND project_id = ?3",
                params![title, track_id, project_id],
            )
            .map_err(|error| format!("Could not rename track: {error}"))?;
    }
    connection
        .execute(
            "UPDATE projects SET updated_at = ?1 WHERE id = ?2",
            params![now_ms(), project_id],
        )
        .map_err(|error| format!("Could not update project timestamp: {error}"))?;
    load_project(&connection, &roots, &project_id)
    }).await
}

#[tauri::command(rename = "reorderTracks", rename_all = "camelCase")]
async fn reorder_tracks(
    app: tauri::AppHandle,
    project_id: String,
    track_ids: Vec<String>,
) -> Result<ProjectDto, String> {
    run_library_task("reorder_tracks", move || {
        let _operation = lock_library_operation()?;
        let roots = prepare_storage(&app)?;
        let mut connection = open_database(&roots.db_path)?;
        let expected_count: i64 = connection
            .query_row(
                "SELECT COUNT(*) FROM tracks WHERE project_id = ?1",
                params![project_id],
                |row| row.get(0),
            )
            .map_err(|error| format!("Could not count project tracks: {error}"))?;
        if expected_count as usize != track_ids.len() {
            return Err(
                "The track order is out of date. Reload the project and try again.".to_string(),
            );
        }
        let unique_ids = track_ids.iter().collect::<HashSet<_>>();
        if unique_ids.len() != track_ids.len() {
            return Err("A track cannot appear twice in the order.".to_string());
        }
        let transaction = connection
            .transaction()
            .map_err(|error| format!("Could not begin track reorder: {error}"))?;
        for track_id in &track_ids {
            let belongs_to_project: bool = transaction
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM tracks WHERE id = ?1 AND project_id = ?2)",
                    params![track_id, project_id],
                    |row| row.get(0),
                )
                .map_err(|error| format!("Could not validate track order: {error}"))?;
            if !belongs_to_project {
                return Err("The track order contains an unknown track.".to_string());
            }
        }
        transaction
            .execute(
                "UPDATE tracks SET position = -(position + 1) WHERE project_id = ?1",
                params![project_id],
            )
            .map_err(|error| format!("Could not stage track order: {error}"))?;
        for (position, track_id) in track_ids.iter().enumerate() {
            transaction
                .execute(
                    "UPDATE tracks SET position = ?1 WHERE id = ?2 AND project_id = ?3",
                    params![position as i64, track_id, project_id],
                )
                .map_err(|error| format!("Could not save track order: {error}"))?;
        }
        transaction
            .execute(
                "UPDATE projects SET updated_at = ?1 WHERE id = ?2",
                params![now_ms(), project_id],
            )
            .map_err(|error| format!("Could not update project timestamp: {error}"))?;
        transaction
            .commit()
            .map_err(|error| format!("Could not commit track order: {error}"))?;
        load_project(&connection, &roots, &project_id)
    })
    .await
}

#[tauri::command(rename = "reorderTrackGroups", rename_all = "camelCase")]
async fn reorder_track_groups(
    app: tauri::AppHandle,
    project_id: String,
    group_ids: Vec<String>,
) -> Result<ProjectDto, String> {
    run_library_task("reorder_track_groups", move || {
        let _operation = lock_library_operation()?;
        let roots = prepare_storage(&app)?;
        let mut connection = open_database(&roots.db_path)?;
        let expected_count: i64 = connection
            .query_row(
                "SELECT COUNT(*) FROM track_groups WHERE project_id = ?1",
                params![project_id],
                |row| row.get(0),
            )
            .map_err(|error| format!("Could not count track groups: {error}"))?;
        if expected_count as usize != group_ids.len() {
            return Err(
                "The track order is out of date. Reload the project and try again.".to_string(),
            );
        }
        let unique_ids = group_ids.iter().collect::<HashSet<_>>();
        if unique_ids.len() != group_ids.len() {
            return Err("A track cannot appear twice in the order.".to_string());
        }
        let transaction = connection
            .transaction()
            .map_err(|error| format!("Could not begin track group reorder: {error}"))?;
        for group_id in &group_ids {
            let belongs_to_project: bool = transaction
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM track_groups WHERE id = ?1 AND project_id = ?2)",
                    params![group_id, project_id],
                    |row| row.get(0),
                )
                .map_err(|error| format!("Could not validate track group order: {error}"))?;
            if !belongs_to_project {
                return Err("The track order contains an unknown group.".to_string());
            }
        }
        transaction
            .execute(
                "UPDATE track_groups SET position = -(position + 1) WHERE project_id = ?1",
                params![project_id],
            )
            .map_err(|error| format!("Could not stage track group order: {error}"))?;
        for (position, group_id) in group_ids.iter().enumerate() {
            transaction
                .execute(
                    "UPDATE track_groups SET position = ?1 WHERE id = ?2 AND project_id = ?3",
                    params![position as i64, group_id, project_id],
                )
                .map_err(|error| format!("Could not save track group order: {error}"))?;
        }
        transaction
            .execute(
                "UPDATE projects SET updated_at = ?1 WHERE id = ?2",
                params![now_ms(), project_id],
            )
            .map_err(|error| format!("Could not update project timestamp: {error}"))?;
        transaction
            .commit()
            .map_err(|error| format!("Could not commit track group order: {error}"))?;
        load_project(&connection, &roots, &project_id)
    })
    .await
}

#[tauri::command(rename = "reorderTrackVersions", rename_all = "camelCase")]
async fn reorder_track_versions(
    app: tauri::AppHandle,
    project_id: String,
    track_ids: Vec<String>,
) -> Result<ProjectDto, String> {
    run_library_task("reorder_track_versions", move || {
    let _operation = lock_library_operation()?;
    let roots = prepare_storage(&app)?;
    let mut connection = open_database(&roots.db_path)?;
    let first_track_id = track_ids
        .first()
        .ok_or_else(|| "A version order needs at least one version.".to_string())?;
    let group_id: String = connection
        .query_row(
            "SELECT COALESCE(group_id, id) FROM tracks WHERE id = ?1 AND project_id = ?2",
            params![first_track_id, project_id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|error| format!("Could not locate track version: {error}"))?
        .ok_or_else(|| "Track version no longer exists in this project.".to_string())?;
    let expected_count: i64 = connection
        .query_row(
            "SELECT COUNT(*) FROM tracks WHERE project_id = ?1 AND COALESCE(group_id, id) = ?2",
            params![project_id, group_id],
            |row| row.get(0),
        )
        .map_err(|error| format!("Could not count track versions: {error}"))?;
    if expected_count as usize != track_ids.len() {
        return Err(
            "The version order is out of date. Reload the project and try again.".to_string(),
        );
    }
    let unique_ids = track_ids.iter().collect::<HashSet<_>>();
    if unique_ids.len() != track_ids.len() {
        return Err("A version cannot appear twice in the order.".to_string());
    }
    let transaction = connection
        .transaction()
        .map_err(|error| format!("Could not begin version reorder: {error}"))?;
    for track_id in &track_ids {
        let belongs_to_group: bool = transaction
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM tracks WHERE id = ?1 AND project_id = ?2 AND COALESCE(group_id, id) = ?3)",
                params![track_id, project_id, group_id],
                |row| row.get(0),
            )
            .map_err(|error| format!("Could not validate version order: {error}"))?;
        if !belongs_to_group {
            return Err("The version order contains an unknown version.".to_string());
        }
    }
    transaction
        .execute(
            "UPDATE tracks SET version_position = -(version_position + 1) WHERE project_id = ?1 AND COALESCE(group_id, id) = ?2",
            params![project_id, group_id],
        )
        .map_err(|error| format!("Could not stage version order: {error}"))?;
    for (position, track_id) in track_ids.iter().enumerate() {
        transaction
            .execute(
                "UPDATE tracks SET version_position = ?1 WHERE id = ?2 AND project_id = ?3",
                params![position as i64, track_id, project_id],
            )
            .map_err(|error| format!("Could not save version order: {error}"))?;
    }
    transaction
        .execute(
            "UPDATE projects SET updated_at = ?1 WHERE id = ?2",
            params![now_ms(), project_id],
        )
        .map_err(|error| format!("Could not update project timestamp: {error}"))?;
    transaction
        .commit()
        .map_err(|error| format!("Could not commit version order: {error}"))?;
    load_project(&connection, &roots, &project_id)
    }).await
}

#[tauri::command(rename = "renameTrackVersion", rename_all = "camelCase")]
async fn rename_track_version(
    app: tauri::AppHandle,
    project_id: String,
    track_id: String,
    version_name: String,
) -> Result<ProjectDto, String> {
    run_library_task("rename_track_version", move || {
        let _operation = lock_library_operation()?;
        let roots = prepare_storage(&app)?;
        let version_name = version_name.trim().to_string();
        if version_name.is_empty() {
            return Err("A version needs a name.".to_string());
        }
        let connection = open_database(&roots.db_path)?;
        let changed = connection
            .execute(
                "UPDATE tracks SET version_name = ?1 WHERE id = ?2 AND project_id = ?3",
                params![version_name, track_id, project_id],
            )
            .map_err(|error| format!("Could not rename track version: {error}"))?;
        if changed == 0 {
            return Err("Track version no longer exists in this project.".to_string());
        }
        connection
            .execute(
                "UPDATE projects SET updated_at = ?1 WHERE id = ?2",
                params![now_ms(), project_id],
            )
            .map_err(|error| format!("Could not update project timestamp: {error}"))?;
        load_project(&connection, &roots, &project_id)
    })
    .await
}

#[tauri::command(rename = "promoteTrackVersion", rename_all = "camelCase")]
async fn promote_track_version(
    app: tauri::AppHandle,
    project_id: String,
    track_id: String,
) -> Result<ProjectDto, String> {
    run_library_task("promote_track_version", move || {
        let _operation = lock_library_operation()?;
        let roots = prepare_storage(&app)?;
        let mut connection = open_database(&roots.db_path)?;
        promote_track_version_inner(&mut connection, &project_id, &track_id)?;
        load_project(&connection, &roots, &project_id)
    })
    .await
}

fn promote_track_version_inner(
    connection: &mut Connection,
    project_id: &str,
    track_id: &str,
) -> Result<(), String> {
    let group_id: String = connection
        .query_row(
            "SELECT COALESCE(group_id, id) FROM tracks WHERE id = ?1 AND project_id = ?2",
            params![track_id, project_id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|error| format!("Could not locate track version: {error}"))?
        .ok_or_else(|| "Track version no longer exists in this project.".to_string())?;
    let transaction = connection
        .transaction()
        .map_err(|error| format!("Could not begin version promotion: {error}"))?;
    transaction
        .execute(
            "UPDATE tracks SET is_current = 0 WHERE project_id = ?1 AND COALESCE(group_id, id) = ?2",
            params![project_id, group_id],
        )
        .map_err(|error| format!("Could not clear current version: {error}"))?;
    transaction
        .execute(
            "UPDATE tracks SET is_current = 1 WHERE id = ?1 AND project_id = ?2",
            params![track_id, project_id],
        )
        .map_err(|error| format!("Could not promote track version: {error}"))?;
    transaction
        .execute(
            "UPDATE projects SET updated_at = ?1 WHERE id = ?2",
            params![now_ms(), project_id],
        )
        .map_err(|error| format!("Could not update project timestamp: {error}"))?;
    transaction
        .commit()
        .map_err(|error| format!("Could not commit version promotion: {error}"))?;
    Ok(())
}

fn capsule_deletion_impact(
    connection: &Connection,
    project_id: &str,
    track_id: Option<&str>,
    whole_track: bool,
) -> Result<DeletionImpact, String> {
    let (capsules, responses): (i64, i64) = connection
        .query_row(
            "WITH affected_tracks AS (
                SELECT id FROM tracks
                WHERE project_id = ?1 AND (
                    id = ?2 OR (?3 AND COALESCE(group_id, id) = (
                        SELECT COALESCE(group_id, id) FROM tracks WHERE id = ?2 AND project_id = ?1
                    ))
                )
             ), affected_capsules AS (
                SELECT id FROM listening_capsules
                WHERE project_id = ?1 AND (?2 IS NULL OR id IN (
                    SELECT capsule_id FROM capsule_tracks WHERE track_id IN affected_tracks
                    UNION SELECT capsule_id FROM capsule_responses WHERE track_id IN affected_tracks
                ))
             )
             SELECT (SELECT COUNT(*) FROM affected_capsules),
                    (SELECT COUNT(*) FROM capsule_responses WHERE capsule_id IN affected_capsules)",
            params![project_id, track_id, whole_track],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .map_err(|error| format!("Could not count affected Capsules and responses: {error}"))?;
    Ok(DeletionImpact {
        affected_capsules: capsules as usize,
        affected_responses: responses as usize,
    })
}

fn delete_capsules_referencing_track(
    connection: &Connection,
    track_id: &str,
) -> Result<(), String> {
    connection
        .execute(
            "DELETE FROM listening_capsules WHERE id IN (
               SELECT capsule_id FROM capsule_tracks WHERE track_id = ?1
               UNION SELECT capsule_id FROM capsule_responses WHERE track_id = ?1
             )",
            params![track_id],
        )
        .map_err(|error| format!("Could not remove Capsules linked to this version: {error}"))?;
    Ok(())
}

#[tauri::command(rename = "getDeletionImpact", rename_all = "camelCase")]
async fn get_deletion_impact(
    app: tauri::AppHandle,
    project_id: String,
    track_id: Option<String>,
    whole_track: Option<bool>,
) -> Result<DeletionImpact, String> {
    run_library_task("get_deletion_impact", move || {
        let _operation = lock_library_operation()?;
        let roots = prepare_storage(&app)?;
        let connection = open_database(&roots.db_path)?;
        if let Some(track_id) = track_id.as_deref() {
            let belongs_to_project: bool = connection
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM tracks WHERE id = ?1 AND project_id = ?2)",
                    params![track_id, project_id],
                    |row| row.get(0),
                )
                .map_err(|error| format!("Could not verify version before deletion: {error}"))?;
            if !belongs_to_project {
                return Err("Track version no longer exists in this project.".to_string());
            }
        }
        capsule_deletion_impact(
            &connection,
            &project_id,
            track_id.as_deref(),
            whole_track.unwrap_or(false),
        )
    })
    .await
}

#[tauri::command(rename = "deleteTrackVersion", rename_all = "camelCase")]
async fn delete_track_version(
    app: tauri::AppHandle,
    project_id: String,
    track_id: String,
) -> Result<ProjectDto, String> {
    run_library_task("delete_track_version", move || {
        let _operation = lock_library_operation()?;
        let roots = prepare_storage(&app)?;
        let mut connection = open_database(&roots.db_path)?;
        delete_track_version_inner(&mut connection, &roots, &project_id, &track_id)
    })
    .await
}

fn delete_track_version_inner(
    connection: &mut Connection,
    roots: &StorageRoots,
    project_id: &str,
    track_id: &str,
) -> Result<ProjectDto, String> {
    let version = connection
        .query_row(
            "SELECT managed_file_ref, COALESCE(group_id, id), version_position, is_current,
                    (SELECT COUNT(*) FROM tracks sibling
                     WHERE sibling.project_id = tracks.project_id
                       AND COALESCE(sibling.group_id, sibling.id) = COALESCE(tracks.group_id, tracks.id))
             FROM tracks WHERE id = ?1 AND project_id = ?2",
            params![track_id, project_id],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, i64>(2)?,
                    row.get::<_, i64>(3)? != 0,
                    row.get::<_, i64>(4)?,
                ))
            },
        )
        .optional()
        .map_err(|error| format!("Could not locate track version: {error}"))?
        .ok_or_else(|| "Track version no longer exists in this project.".to_string())?;
    if version.4 <= 1 {
        return Err("A track must keep one version.".to_string());
    }
    let replacement_id = if version.3 {
        connection
            .query_row(
                "SELECT id FROM tracks
                 WHERE project_id = ?1 AND COALESCE(group_id, id) = ?2 AND id <> ?3
                 ORDER BY CASE WHEN version_position > ?4 THEN 0 ELSE 1 END,
                          version_position ASC, position ASC LIMIT 1",
                params![project_id, version.1, track_id, version.2],
                |row| row.get::<_, String>(0),
            )
            .optional()
            .map_err(|error| format!("Could not choose a replacement version: {error}"))?
    } else {
        None
    };
    let transaction = connection
        .transaction()
        .map_err(|error| format!("Could not begin version removal: {error}"))?;
    delete_capsules_referencing_track(&transaction, &track_id)?;
    if let Some(replacement_id) = replacement_id {
        transaction
            .execute(
                "UPDATE tracks SET is_current = 1 WHERE id = ?1 AND project_id = ?2",
                params![replacement_id, project_id],
            )
            .map_err(|error| format!("Could not select replacement version: {error}"))?;
    }
    transaction
        .execute(
            "DELETE FROM tracks WHERE id = ?1 AND project_id = ?2",
            params![track_id, project_id],
        )
        .map_err(|error| format!("Could not remove track version: {error}"))?;
    transaction
        .execute(
            "UPDATE tracks SET version_position = version_position - 1
             WHERE project_id = ?1 AND COALESCE(group_id, id) = ?2 AND version_position > ?3",
            params![project_id, version.1, version.2],
        )
        .map_err(|error| format!("Could not compact version order: {error}"))?;
    transaction
        .execute(
            "UPDATE projects SET updated_at = ?1 WHERE id = ?2",
            params![now_ms(), project_id],
        )
        .map_err(|error| format!("Could not update project timestamp: {error}"))?;
    transaction
        .commit()
        .map_err(|error| format!("Could not commit version removal: {error}"))?;
    let _ = remove_managed_file_if_unreferenced(connection, roots, &version.0);
    load_project(connection, roots, project_id)
}

#[tauri::command(rename = "saveNote", rename_all = "camelCase")]
async fn save_note(
    app: tauri::AppHandle,
    project_id: Option<String>,
    track_id: Option<String>,
    text: String,
) -> Result<NoteDto, String> {
    run_library_task("save_note", move || {
    let _operation = lock_library_operation()?;
    if project_id.is_some() == track_id.is_some() {
        return Err("A note must belong to one project or one track.".to_string());
    }
    let roots = prepare_storage(&app)?;
    let connection = open_database(&roots.db_path)?;
    let timestamp = now_ms();
    if let Some(project_id) = project_id {
        let exists: Option<String> = connection
            .query_row(
                "SELECT id FROM projects WHERE id = ?1",
                params![project_id],
                |row| row.get(0),
            )
            .optional()
            .map_err(|error| format!("Could not verify project note: {error}"))?;
        if exists.is_none() {
            return Err("Project no longer exists.".to_string());
        }
        connection
            .execute(
                "INSERT INTO notes (id, project_id, track_id, text, updated_at) VALUES (?1, ?2, NULL, ?3, ?4)
                 ON CONFLICT(project_id) DO UPDATE SET text = excluded.text, updated_at = excluded.updated_at",
                params![Uuid::new_v4().to_string(), project_id, text, timestamp],
            )
            .map_err(|error| format!("Could not save project note: {error}"))?;
        connection
            .execute(
                "UPDATE projects SET updated_at = ?1 WHERE id = ?2",
                params![timestamp, project_id],
            )
            .map_err(|error| format!("Could not update project timestamp: {error}"))?;
        load_project_note(&connection, &project_id)?
            .ok_or_else(|| "Could not load saved note.".to_string())
    } else if let Some(track_id) = track_id {
        let project_id: Option<String> = connection
            .query_row(
                "SELECT project_id FROM tracks WHERE id = ?1",
                params![track_id],
                |row| row.get(0),
            )
            .optional()
            .map_err(|error| format!("Could not verify track note: {error}"))?;
        let project_id = project_id.ok_or_else(|| "Track no longer exists.".to_string())?;
        connection
            .execute(
                "INSERT INTO notes (id, project_id, track_id, text, updated_at) VALUES (?1, NULL, ?2, ?3, ?4)
                 ON CONFLICT(track_id) DO UPDATE SET text = excluded.text, updated_at = excluded.updated_at",
                params![Uuid::new_v4().to_string(), track_id, text, timestamp],
            )
            .map_err(|error| format!("Could not save track note: {error}"))?;
        connection
            .execute(
                "UPDATE projects SET updated_at = ?1 WHERE id = ?2",
                params![timestamp, project_id],
            )
            .map_err(|error| format!("Could not update project timestamp: {error}"))?;
        load_track_note(&connection, &track_id)?
            .ok_or_else(|| "Could not load saved note.".to_string())
    } else {
        unreachable!();
    }
    }).await
}

#[tauri::command(rename = "deleteTrack", rename_all = "camelCase")]
async fn delete_track(
    app: tauri::AppHandle,
    project_id: String,
    track_id: String,
    whole_track: Option<bool>,
) -> Result<ProjectDto, String> {
    run_library_task("delete_track", move || {
        let _operation = lock_library_operation()?;
        let roots = prepare_storage(&app)?;
        let mut connection = open_database(&roots.db_path)?;
        let transaction = connection
            .transaction()
            .map_err(|error| format!("Could not begin track removal: {error}"))?;
        let managed_files = {
            let mut statement = transaction
                .prepare(
                    "SELECT id, managed_file_ref, group_id FROM tracks
                 WHERE project_id = ?1 AND (
                    id = ?2 OR (?3 AND COALESCE(group_id, id) = (
                        SELECT COALESCE(group_id, id) FROM tracks WHERE id = ?2 AND project_id = ?1
                    ))
                 )",
                )
                .map_err(|error| format!("Could not prepare track lookup: {error}"))?;
            let rows = statement
                .query_map(
                    params![project_id, track_id, whole_track.unwrap_or(false)],
                    |row| {
                        Ok((
                            row.get::<_, String>(0)?,
                            row.get::<_, String>(1)?,
                            row.get::<_, Option<String>>(2)?,
                        ))
                    },
                )
                .map_err(|error| format!("Could not locate track: {error}"))?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|error| format!("Could not read track versions: {error}"))?
        };
        if managed_files.is_empty() {
            return Err("Track no longer exists in this project.".to_string());
        }
        for (id, _, _) in &managed_files {
            delete_capsules_referencing_track(&transaction, id)?;
            transaction
                .execute(
                    "DELETE FROM tracks WHERE id = ?1 AND project_id = ?2",
                    params![id, project_id],
                )
                .map_err(|error| format!("Could not remove track: {error}"))?;
        }
        if let Some(group_id) = &managed_files[0].2 {
            transaction
                .execute(
                    "DELETE FROM track_groups WHERE id = ?1 AND project_id = ?2
                 AND NOT EXISTS (SELECT 1 FROM tracks WHERE group_id = ?1)",
                    params![group_id, project_id],
                )
                .map_err(|error| format!("Could not remove the empty track group: {error}"))?;
        }
        transaction
            .execute(
                "UPDATE projects SET updated_at = ?1 WHERE id = ?2",
                params![now_ms(), project_id],
            )
            .map_err(|error| format!("Could not update project timestamp: {error}"))?;
        transaction
            .commit()
            .map_err(|error| format!("Could not commit track removal: {error}"))?;
        // The record deletion is already committed. A cleanup failure must not report a false
        // deletion failure; the helper queues any recoverable filesystem work for startup retry.
        for (_, managed_file_ref, _) in managed_files {
            let _ = remove_managed_file_if_unreferenced(&connection, &roots, &managed_file_ref);
        }
        load_project(&connection, &roots, &project_id)
    })
    .await
}

// Move or delete complete song groups as one operation, including every version.
#[tauri::command(rename = "changeTrackGroups", rename_all = "camelCase")]
async fn change_track_groups(
    app: tauri::AppHandle,
    project_id: String,
    group_ids: Vec<String>,
    destination_id: Option<String>,
) -> Result<Vec<ProjectDto>, String> {
    run_library_task("change_track_groups", move || {
        let _operation = lock_library_operation()?;
        let roots = prepare_storage(&app)?;
        let mut connection = open_database(&roots.db_path)?;
        change_track_groups_inner(
            &mut connection,
            &roots,
            &project_id,
            &group_ids,
            destination_id.as_deref(),
        )
    })
    .await
}

fn change_track_groups_inner(
    connection: &mut Connection,
    roots: &StorageRoots,
    project_id: &str,
    group_ids: &[String],
    destination_id: Option<&str>,
) -> Result<Vec<ProjectDto>, String> {
    if group_ids.is_empty() || group_ids.iter().collect::<HashSet<_>>().len() != group_ids.len() {
        return Err("Choose a valid selection of tracks.".into());
    }
    let transaction = connection.transaction().map_err(|e| e.to_string())?;
    if let Some(destination) = destination_id {
        let exists: bool = transaction.query_row("SELECT EXISTS(SELECT 1 FROM projects WHERE id = ?1)", [destination], |r| r.get(0)).map_err(|e| e.to_string())?;
        if destination == project_id || !exists { return Err("Choose another existing project.".into()); }
    }
    // Resolve and validate the complete selection before changing any records.
    let mut tracks = Vec::new();
    for group in group_ids {
        let valid: bool = transaction.query_row("SELECT EXISTS(SELECT 1 FROM track_groups WHERE id = ?1 AND project_id = ?2)", params![group, project_id], |r| r.get(0)).map_err(|e| e.to_string())?;
        if !valid { return Err("The selection changed. Reload the project and try again.".into()); }
        let mut statement = transaction.prepare("SELECT id, managed_file_ref FROM tracks WHERE group_id = ?1 AND project_id = ?2 ORDER BY version_position, position").map_err(|e| e.to_string())?;
        let rows = statement.query_map(params![group, project_id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))).map_err(|e| e.to_string())?;
        for row in rows { tracks.push(row.map_err(|e| e.to_string())?); }
    }
    if destination_id.is_some() {
        for (id, _) in &tracks {
            let referenced: bool = transaction.query_row("SELECT EXISTS(SELECT 1 FROM capsule_tracks WHERE track_id = ?1)", [id], |r| r.get(0)).map_err(|e| e.to_string())?;
            if referenced { return Err("A selected track belongs to a Capsule. Remove that Capsule before moving the track.".into()); }
        }
    }
    for group in group_ids {
        transaction.execute("DELETE FROM sequence_transitions WHERE from_group_id = ?1 OR to_group_id = ?1", [group]).map_err(|e| e.to_string())?;
    }
    if let Some(destination) = destination_id {
        let group_start: i64 = transaction.query_row("SELECT COALESCE(MAX(position), -1) + 1 FROM track_groups WHERE project_id = ?1", [destination], |r| r.get(0)).map_err(|e| e.to_string())?;
        let track_start: i64 = transaction.query_row("SELECT COALESCE(MAX(position), -1) + 1 FROM tracks WHERE project_id = ?1", [destination], |r| r.get(0)).map_err(|e| e.to_string())?;
        for (offset, group) in group_ids.iter().enumerate() {
            transaction.execute("UPDATE track_groups SET project_id = ?1, position = ?2 WHERE id = ?3", params![destination, group_start + offset as i64, group]).map_err(|e| e.to_string())?;
        }
        for (offset, (id, _)) in tracks.iter().enumerate() {
            transaction.execute("UPDATE tracks SET project_id = ?1, position = ?2 WHERE id = ?3", params![destination, track_start + offset as i64, id]).map_err(|e| e.to_string())?;
        }
        transaction.execute("UPDATE projects SET updated_at = ?1 WHERE id = ?2", params![now_ms(), destination]).map_err(|e| e.to_string())?;
    } else {
        for (id, _) in &tracks { delete_capsules_referencing_track(&transaction, id)?; }
        for group in group_ids {
            transaction.execute("DELETE FROM track_groups WHERE id = ?1 AND project_id = ?2", params![group, project_id]).map_err(|e| e.to_string())?;
        }
    }
    transaction.execute("UPDATE projects SET updated_at = ?1 WHERE id = ?2", params![now_ms(), project_id]).map_err(|e| e.to_string())?;
    transaction.commit().map_err(|e| e.to_string())?;
    if destination_id.is_none() {
        for (_, file) in tracks { let _ = remove_managed_file_if_unreferenced(connection, roots, &file); }
    }
    let mut projects = vec![load_project(connection, roots, project_id)?];
    if let Some(destination) = destination_id { projects.push(load_project(connection, roots, destination)?); }
    Ok(projects)
}

#[tauri::command(rename = "deleteProject", rename_all = "camelCase")]
async fn delete_project(app: tauri::AppHandle, project_id: String) -> Result<(), String> {
    run_library_task("delete_project", move || {
    let _operation = lock_library_operation()?;
    let roots = prepare_storage(&app)?;
    let mut connection = open_database(&roots.db_path)?;
    let artwork_ref = project_artwork_ref(&connection, &project_id)?
        .ok_or_else(|| "Project no longer exists.".to_string())?;
    let mut statement = connection
        .prepare("SELECT managed_file_ref FROM tracks WHERE project_id = ?1 AND managed_file_ref <> ''")
        .map_err(|error| format!("Could not collect managed files: {error}"))?;
    let managed_refs = statement
        .query_map(params![project_id], |row| row.get::<_, String>(0))
        .map_err(|error| format!("Could not read managed files: {error}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| format!("Could not decode managed files: {error}"))?;
    drop(statement);
    let transaction = connection
        .transaction()
        .map_err(|error| format!("Could not begin project removal: {error}"))?;
    transaction
        .execute("DELETE FROM projects WHERE id = ?1", params![project_id])
        .map_err(|error| format!("Could not remove project: {error}"))?;
    transaction
        .commit()
        .map_err(|error| format!("Could not commit project removal: {error}"))?;
    for managed_file_ref in managed_refs {
        // The record deletion above is complete. File cleanup is best effort and is retried from
        // cleanup_queue on the next safe startup if the filesystem is temporarily unavailable.
        let _ = remove_managed_file_if_unreferenced(&connection, &roots, &managed_file_ref);
    }
    if let Some(artwork_ref) = artwork_ref {
        let references: i64 = match connection.query_row(
            "SELECT COUNT(*) FROM projects WHERE artwork_ref = ?1",
            params![artwork_ref],
            |row| row.get(0),
        ) {
            Ok(references) => references,
            Err(_) => {
                let _ = queue_managed_cleanup(&connection, &format!("artwork/{project_id}"));
                1
            }
        };
        if references == 0 {
            if let Ok(artwork_path) = safe_managed_path(&roots, &artwork_ref) {
                if let Some(artwork_dir) = artwork_path.parent().filter(|path| path.is_dir()) {
                    if fs::remove_dir_all(artwork_dir).is_err() {
                        let _ =
                            queue_managed_cleanup(&connection, &format!("artwork/{project_id}"));
                    }
                }
            }
        }
    }
    if let Ok(project_audio_dir) = safe_managed_path(&roots, &format!("audio/{project_id}")) {
        if project_audio_dir.is_dir() {
            if fs::remove_dir(&project_audio_dir).is_err() {
                let _ = queue_managed_cleanup(&connection, &format!("audio/{project_id}"));
            }
        }
    }
    Ok(())
    }).await
}

#[tauri::command(rename = "setProjectArtwork", rename_all = "camelCase")]
async fn set_project_artwork(
    app: tauri::AppHandle,
    project_id: String,
    source_path: String,
) -> Result<ProjectDto, String> {
    run_library_task("set_project_artwork", move || {
        let _operation = lock_library_operation()?;
        let roots = prepare_storage(&app)?;
        let final_dir = project_storage_dir(&roots.artwork_dir, &project_id)?;
        let source = PathBuf::from(&source_path);
        if !source.is_file() {
            return Err("That artwork file could not be found.".to_string());
        }
        if !supported_artwork(&source) {
            return Err("Artwork must be PNG, JPG, JPEG, or WEBP.".to_string());
        }
        let connection = open_database(&roots.db_path)?;
        let exists: Option<String> = connection
            .query_row(
                "SELECT id FROM projects WHERE id = ?1",
                params![project_id],
                |row| row.get(0),
            )
            .optional()
            .map_err(|error| format!("Could not verify project: {error}"))?;
        if exists.is_none() {
            return Err("Project no longer exists.".to_string());
        }

        let artwork_revision = Uuid::new_v4();
        let batch_dir = roots
            .staging_dir
            .join(format!("artwork-{artwork_revision}"));
        fs::create_dir_all(&batch_dir)
            .map_err(|error| format!("Could not stage artwork: {error}"))?;
        let staged_source = batch_dir.join(format!("source.{}", extension(&source)));
        fs::copy(&source, &staged_source)
            .map_err(|error| format!("Could not copy artwork into staging: {error}"))?;
        let thumbnail = image::open(&staged_source)
            .map_err(|_| "OPAL could not decode that artwork image.".to_string())?
            .thumbnail(1200, 1200);
        let thumbnail_name = format!("thumb-{artwork_revision}.jpg");
        let thumbnail_path = batch_dir.join(&thumbnail_name);
        thumbnail
            .save_with_format(&thumbnail_path, ImageFormat::Jpeg)
            .map_err(|error| format!("Could not create artwork thumbnail: {error}"))?;

        let backup_dir = roots.artwork_dir.join(format!(".backup-{project_id}"));
        if backup_dir.exists() {
            fs::remove_dir_all(&backup_dir)
                .map_err(|error| format!("Could not clear artwork backup: {error}"))?;
        }
        if final_dir.exists() {
            fs::rename(&final_dir, &backup_dir)
                .map_err(|error| format!("Could not stage the existing artwork: {error}"))?;
        }
        if let Err(error) = fs::rename(&batch_dir, &final_dir) {
            if backup_dir.exists() {
                let _ = fs::rename(&backup_dir, &final_dir);
            }
            return Err(format!("Could not commit artwork: {error}"));
        }
        let artwork_ref = format!("artwork/{project_id}/{thumbnail_name}");
        if let Err(error) = connection.execute(
            "UPDATE projects SET artwork_ref = ?1, updated_at = ?2 WHERE id = ?3",
            params![artwork_ref, now_ms(), project_id],
        ) {
            let _ = fs::remove_dir_all(&final_dir);
            if backup_dir.exists() {
                let _ = fs::rename(&backup_dir, &final_dir);
            }
            return Err(format!("Could not save artwork reference: {error}"));
        }
        if backup_dir.exists() {
            let _ = fs::remove_dir_all(&backup_dir);
        }
        load_project(&connection, &roots, &project_id)
    })
    .await
}

#[tauri::command(rename = "removeProjectArtwork", rename_all = "camelCase")]
async fn remove_project_artwork(
    app: tauri::AppHandle,
    project_id: String,
) -> Result<ProjectDto, String> {
    run_library_task("remove_project_artwork", move || {
        let _operation = lock_library_operation()?;
        let roots = prepare_storage(&app)?;
        let artwork_dir = project_storage_dir(&roots.artwork_dir, &project_id)?;
        let connection = open_database(&roots.db_path)?;
        let changed = connection
            .execute(
                "UPDATE projects SET artwork_ref = NULL, updated_at = ?1 WHERE id = ?2",
                params![now_ms(), project_id],
            )
            .map_err(|error| format!("Could not remove artwork reference: {error}"))?;
        if changed == 0 {
            return Err("Project no longer exists.".to_string());
        }
        if artwork_dir.exists() {
            if fs::remove_dir_all(&artwork_dir).is_err() {
                let _ = queue_managed_cleanup(&connection, &format!("artwork/{project_id}"));
            }
        }
        load_project(&connection, &roots, &project_id)
    })
    .await
}

#[tauri::command(rename = "importAudioFiles", rename_all = "camelCase")]
async fn import_audio_files(
    app: tauri::AppHandle,
    project_id: String,
    paths: Vec<String>,
    allow_duplicates: bool,
    track_group_id: Option<String>,
) -> Result<ImportSummary, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _operation = lock_library_operation()?;
        let state = app.state::<ImportState>();
        let _guard = state.begin(&project_id)?;
        import_audio_files_inner(app.clone(), project_id, paths, allow_duplicates, track_group_id)
    })
    .await
    .map_err(|error| format!("Audio import could not finish: {error}"))?
}

fn import_audio_files_inner(
    app: tauri::AppHandle,
    project_id: String,
    paths: Vec<String>,
    allow_duplicates: bool,
    track_group_id: Option<String>,
) -> Result<ImportSummary, String> {
    let roots = prepare_storage(&app)?;
    let project_audio_dir = project_storage_dir(&roots.audio_dir, &project_id)?;
    if paths.is_empty() {
        return Ok(ImportSummary {
            results: Vec::new(),
            duplicate_paths: Vec::new(),
            imported_count: 0,
        });
    }
    let mut connection = open_database(&roots.db_path)?;
    let project_exists: Option<String> = connection
        .query_row(
            "SELECT id FROM projects WHERE id = ?1",
            params![project_id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|error| format!("Could not verify project: {error}"))?;
    if project_exists.is_none() {
        return Err("Project no longer exists.".to_string());
    }
    let target_group_id = if let Some(group_id) = track_group_id {
        let exists: Option<String> = connection
            .query_row(
                "SELECT id FROM track_groups WHERE id = ?1 AND project_id = ?2",
                params![group_id, project_id],
                |row| row.get(0),
            )
            .optional()
            .map_err(|error| format!("Could not verify track group: {error}"))?;
        Some(exists.ok_or_else(|| "Track group no longer exists in this project.".to_string())?)
    } else {
        None
    };
    let mut position: i64 = connection
        .query_row(
            "SELECT COALESCE(MAX(position), -1) + 1 FROM tracks WHERE project_id = ?1",
            params![project_id],
            |row| row.get(0),
        )
        .map_err(|error| format!("Could not determine track order: {error}"))?;
    let batch_dir = roots.staging_dir.join(format!("audio-{}", Uuid::new_v4()));
    fs::create_dir_all(&batch_dir)
        .map_err(|error| format!("Could not create import staging: {error}"))?;
    let total = paths.len();
    let mut results = Vec::with_capacity(total);
    let mut duplicate_paths = Vec::new();
    let mut imported_count = 0;
    let mut seen_hashes = HashSet::new();

    for (index, source_string) in paths.iter().enumerate() {
        let source = PathBuf::from(source_string);
        let file_name = display_file_name(&source);
        send_import_progress(
            &app,
            ImportProgress {
                bytes_copied: 0,
                total_bytes: 0,
                project_id: project_id.clone(),
                current: index,
                total,
                file_name: file_name.clone(),
                status: "processing".to_string(),
                message: "Checking file…".to_string(),
            },
        );
        if !source.is_file() {
            results.push(ImportItemResult {
                path: source_string.clone(),
                file_name: file_name.clone(),
                status: "failed".to_string(),
                message: "The source file could not be found.".to_string(),
                track: None,
            });
            send_import_progress(
                &app,
                ImportProgress {
                    bytes_copied: 0,
                    total_bytes: 0,
                    project_id: project_id.clone(),
                    current: index + 1,
                    total,
                    file_name,
                    status: "failed".to_string(),
                    message: "Source file not found.".to_string(),
                },
            );
            continue;
        }
        if !supported_audio(&source) {
            results.push(ImportItemResult {
                path: source_string.clone(),
                file_name: file_name.clone(),
                status: "unsupported".to_string(),
                message: "Choose WAV, MP3, FLAC, AIFF, or M4A.".to_string(),
                track: None,
            });
            send_import_progress(
                &app,
                ImportProgress {
                    bytes_copied: 0,
                    total_bytes: 0,
                    project_id: project_id.clone(),
                    current: index + 1,
                    total,
                    file_name,
                    status: "unsupported".to_string(),
                    message: "Format is not supported for import.".to_string(),
                },
            );
            continue;
        }
        let source_hash = match hash_file(&source) {
            Ok(hash) => hash,
            Err(message) => {
                results.push(ImportItemResult {
                    path: source_string.clone(),
                    file_name: file_name.clone(),
                    status: "failed".to_string(),
                    message: message.clone(),
                    track: None,
                });
                send_import_progress(
                    &app,
                    ImportProgress {
                        bytes_copied: 0,
                        total_bytes: 0,
                        project_id: project_id.clone(),
                        current: index + 1,
                        total,
                        file_name,
                        status: "failed".to_string(),
                        message,
                    },
                );
                continue;
            }
        };
        let duplicate: Option<String> = connection
            .query_row(
                "SELECT id FROM tracks WHERE project_id = ?1 AND source_hash = ?2 LIMIT 1",
                params![project_id, source_hash],
                |row| row.get(0),
            )
            .optional()
            .map_err(|error| format!("Could not check duplicate tracks: {error}"))?;
        let duplicate_in_batch = !seen_hashes.insert(source_hash.clone());
        if (duplicate.is_some() || duplicate_in_batch) && !allow_duplicates {
            duplicate_paths.push(source_string.clone());
            results.push(ImportItemResult {
                path: source_string.clone(),
                file_name: file_name.clone(),
                status: "duplicate".to_string(),
                message: if duplicate_in_batch {
                    "This file appears more than once in the import."
                } else {
                    "Already in this project. Import again if you want a second copy."
                }
                .to_string(),
                track: None,
            });
            send_import_progress(
                &app,
                ImportProgress {
                    bytes_copied: 0,
                    total_bytes: 0,
                    project_id: project_id.clone(),
                    current: index + 1,
                    total,
                    file_name,
                    status: "duplicate".to_string(),
                    message: "Duplicate found; waiting for your choice.".to_string(),
                },
            );
            continue;
        }

        let metadata = match extract_audio_metadata(&source) {
            Ok(metadata) => metadata,
            Err(message) => {
                record_diagnostic_error("Audio import rejected a file");
                results.push(ImportItemResult {
                    path: source_string.clone(),
                    file_name: file_name.clone(),
                    status: "failed".to_string(),
                    message: message.clone(),
                    track: None,
                });
                send_import_progress(
                    &app,
                    ImportProgress {
                        bytes_copied: 0,
                        total_bytes: 0,
                        project_id: project_id.clone(),
                        current: index + 1,
                        total,
                        file_name,
                        status: "failed".to_string(),
                        message,
                    },
                );
                continue;
            }
        };
        let (
            group_id,
            group_title,
            group_position,
            version_position,
            is_current,
            is_new_group,
            source_track_id,
        ) = if let Some(group_id) = target_group_id.as_ref() {
            let group = connection
                .query_row(
                    "SELECT title, position FROM track_groups WHERE id = ?1 AND project_id = ?2",
                    params![group_id, project_id],
                    |row| Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?)),
                )
                .map_err(|error| format!("Could not load track group: {error}"))?;
            let version_position: i64 = connection
                    .query_row(
                        "SELECT COALESCE(MAX(version_position), -1) + 1 FROM tracks WHERE project_id = ?1 AND COALESCE(group_id, id) = ?2",
                        params![project_id, group_id],
                        |row| row.get(0),
                    )
                    .map_err(|error| format!("Could not determine version order: {error}"))?;
            let source_track_id: Option<String> = connection
                    .query_row(
                        "SELECT id FROM tracks WHERE project_id = ?1 AND group_id = ?2 AND is_current = 1 LIMIT 1",
                        params![project_id, group_id],
                        |row| row.get(0),
                    )
                    .optional()
                    .map_err(|error| format!("Could not locate current track version: {error}"))?;
            (
                group_id.clone(),
                group.0,
                group.1,
                version_position,
                false,
                false,
                source_track_id,
            )
        } else {
            (
                    Uuid::new_v4().to_string(),
                    metadata.title.clone(),
                    connection
                        .query_row(
                            "SELECT COALESCE(MAX(position), -1) + 1 FROM track_groups WHERE project_id = ?1",
                            params![project_id],
                            |row| row.get(0),
                        )
                        .map_err(|error| format!("Could not determine track group order: {error}"))?,
                    0,
                    true,
                    true,
                    None,
                )
        };
        let track_id = Uuid::new_v4().to_string();
        let source_file_metadata = fs::metadata(&source).ok();
        let staged_file = batch_dir.join(format!("{track_id}.{}", extension(&source)));
        if let Err(error) = copy_import_with_progress(&source, &staged_file, None, |bytes_copied, total_bytes| {
            send_import_progress(&app, ImportProgress {
                project_id: project_id.clone(),
                current: index,
                total,
                file_name: file_name.clone(),
                status: "processing".to_string(),
                message: if bytes_copied == total_bytes { "Preparing version…".to_string() } else { "Copying audio…".to_string() },
                bytes_copied,
                total_bytes,
            });
        }) {
            let message = error;
            results.push(ImportItemResult {
                path: source_string.clone(),
                file_name: file_name.clone(),
                status: "failed".to_string(),
                message: message.clone(),
                track: None,
            });
            send_import_progress(
                &app,
                ImportProgress {
                    bytes_copied: 0,
                    total_bytes: 0,
                    project_id: project_id.clone(),
                    current: index + 1,
                    total,
                    file_name,
                    status: "failed".to_string(),
                    message,
                },
            );
            continue;
        }
        if let Err(error) = fs::create_dir_all(&project_audio_dir) {
            let _ = fs::remove_file(&staged_file);
            let message = format!("Could not create managed audio storage: {error}");
            results.push(ImportItemResult {
                path: source_string.clone(),
                file_name: file_name.clone(),
                status: "failed".to_string(),
                message: message.clone(),
                track: None,
            });
            send_import_progress(
                &app,
                ImportProgress {
                    bytes_copied: 0,
                    total_bytes: 0,
                    project_id: project_id.clone(),
                    current: index + 1,
                    total,
                    file_name,
                    status: "failed".to_string(),
                    message,
                },
            );
            continue;
        }
        let managed_file_ref = format!("audio/{project_id}/{track_id}.{}", extension(&source));
        let managed_path = roots.root.join(&managed_file_ref);
        let version_name = if version_position == 0 {
            "Original".to_string()
        } else {
            format!("Bounce {}", version_position + 1)
        };
        let track = TrackDto {
            artist: String::new(),
            id: track_id.clone(),
            project_id: project_id.clone(),
            group_id: group_id.clone(),
            title: group_title.clone(),
            source_title: metadata.title,
            position: group_position,
            version_name: version_name.clone(),
            version_position,
            is_current,
            version_count: version_position as usize + 1,
            duration_ms: metadata.duration_ms,
            duration: format_track_duration(metadata.duration_ms),
            format: extension(&source).to_uppercase(),
            source: TrackSource::Local,
            managed_file_ref: managed_file_ref.clone(),
            managed_file_path: Some(managed_path.to_string_lossy().into_owned()),
            group_created_at: now_ms(),
            group_updated_at: now_ms(),
            file_created_at: source_file_metadata
                .as_ref()
                .and_then(|metadata| metadata.created().ok())
                .map(file_timestamp_ms),
            original_file_name: source.file_name().map(|name| name.to_string_lossy().into_owned()),
            file_modified_at: source_file_metadata
                .as_ref()
                .and_then(|metadata| metadata.modified().ok())
                .map(file_timestamp_ms),
            note: None,
            moments: Vec::new(),
        };
        let new_group =
            is_new_group.then_some((group_id.as_str(), group_title.as_str(), group_position));
        if let Err(error) = commit_imported_track(
            &mut connection,
            &staged_file,
            &managed_path,
            new_group,
            &track,
            position,
            &source_hash,
            source_track_id.as_deref(),
            None,
        ) {
            let _ = fs::remove_file(&staged_file);
            let message = error;
            results.push(ImportItemResult {
                path: source_string.clone(),
                file_name: file_name.clone(),
                status: "failed".to_string(),
                message: message.clone(),
                track: None,
            });
            send_import_progress(
                &app,
                ImportProgress {
                    bytes_copied: 0,
                    total_bytes: 0,
                    project_id: project_id.clone(),
                    current: index + 1,
                    total,
                    file_name,
                    status: "failed".to_string(),
                    message,
                },
            );
            continue;
        }
        let message = metadata
            .warning
            .unwrap_or_else(|| "Stored safely in OPAL managed storage.".to_string());
        results.push(ImportItemResult {
            path: source_string.clone(),
            file_name: file_name.clone(),
            status: "imported".to_string(),
            message: message.clone(),
            track: Some(track),
        });
        imported_count += 1;
        position += 1;
        send_import_progress(
            &app,
            ImportProgress {
                bytes_copied: source_file_metadata.as_ref().map(|metadata| metadata.len()).unwrap_or(0),
                total_bytes: source_file_metadata.as_ref().map(|metadata| metadata.len()).unwrap_or(0),
                project_id: project_id.clone(),
                current: index + 1,
                total,
                file_name,
                status: "imported".to_string(),
                message,
            },
        );
    }
    let _ = fs::remove_dir_all(&batch_dir);
    Ok(ImportSummary {
        results,
        duplicate_paths,
        imported_count,
    })
}

fn directory_size(path: &Path) -> u64 {
    if path.is_file() {
        return fs::metadata(path)
            .map(|metadata| metadata.len())
            .unwrap_or(0);
    }
    fs::read_dir(path)
        .ok()
        .into_iter()
        .flatten()
        .filter_map(Result::ok)
        .map(|entry| directory_size(&entry.path()))
        .sum()
}

fn copy_directory(source: &Path, destination: &Path) -> Result<(), String> {
    if !source.is_dir() {
        return Err(format!(
            "Managed backup folder is missing: {}",
            source.display()
        ));
    }
    fs::create_dir_all(destination)
        .map_err(|error| format!("Could not create backup folder: {error}"))?;
    for entry in
        fs::read_dir(source).map_err(|error| format!("Could not read managed storage: {error}"))?
    {
        let entry =
            entry.map_err(|error| format!("Could not read managed storage entry: {error}"))?;
        let source_path = entry.path();
        let file_type = entry
            .file_type()
            .map_err(|error| format!("Could not inspect managed storage entry: {error}"))?;
        if file_type.is_symlink() {
            return Err("Managed backup storage cannot contain symbolic links.".to_string());
        }
        let destination_path = destination.join(entry.file_name());
        if file_type.is_dir() {
            copy_directory(&source_path, &destination_path)?;
        } else if file_type.is_file() {
            fs::copy(&source_path, &destination_path)
                .map_err(|error| format!("Could not copy backup file: {error}"))?;
        } else {
            return Err("Managed backup storage contains a non-file asset.".to_string());
        }
    }
    Ok(())
}

fn reveal_in_file_manager(path: &Path) -> Result<(), String> {
    let target = if path.exists() {
        path.to_path_buf()
    } else {
        path.parent().unwrap_or(path).to_path_buf()
    };
    #[cfg(target_os = "macos")]
    let result = if path.is_file() {
        std::process::Command::new("open")
            .args(["-R"])
            .arg(&target)
            .status()
    } else {
        std::process::Command::new("open").arg(&target).status()
    };
    #[cfg(target_os = "windows")]
    let result = if path.is_file() {
        std::process::Command::new("explorer")
            .arg(format!("/select,{}", target.display()))
            .status()
    } else {
        std::process::Command::new("explorer").arg(&target).status()
    };
    #[cfg(target_os = "linux")]
    let result = std::process::Command::new("xdg-open").arg(&target).status();
    result
        .map_err(|error| format!("Could not reveal the OPAL location: {error}"))
        .and_then(|status| {
            if status.success() {
                Ok(())
            } else {
                Err("The file manager could not open this location.".to_string())
            }
        })
}

fn storage_counts(connection: &Connection) -> Result<(usize, usize), String> {
    let projects: i64 = connection
        .query_row("SELECT COUNT(*) FROM projects", [], |row| row.get(0))
        .map_err(|error| format!("Could not count projects: {error}"))?;
    let tracks: i64 = connection
        .query_row("SELECT COUNT(*) FROM tracks", [], |row| row.get(0))
        .map_err(|error| format!("Could not count tracks: {error}"))?;
    Ok((projects as usize, tracks as usize))
}

fn backup_asset_inventory(
    roots: &StorageRoots,
    connection: &Connection,
) -> Result<Vec<BackupAsset>, String> {
    for directory in [&roots.audio_dir, &roots.artwork_dir] {
        let metadata = fs::symlink_metadata(directory)
            .map_err(|error| format!("Could not inspect managed asset folder: {error}"))?;
        if metadata.file_type().is_symlink() || !metadata.is_dir() {
            return Err(
                "Managed audio and artwork folders must be regular directories.".to_string(),
            );
        }
    }
    fn add_tree(
        root: &Path,
        directory: &Path,
        assets: &mut Vec<BackupAsset>,
    ) -> Result<(), String> {
        let mut entries = fs::read_dir(directory)
            .map_err(|error| format!("Could not inspect managed backup assets: {error}"))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| format!("Could not inspect managed backup assets: {error}"))?;
        entries.sort_by_key(|entry| entry.file_name());
        for entry in entries {
            let path = entry.path();
            let kind = entry
                .file_type()
                .map_err(|error| format!("Could not inspect managed backup asset: {error}"))?;
            if kind.is_symlink() {
                return Err(
                    "A managed backup asset is a symbolic link and cannot be verified.".to_string(),
                );
            }
            if kind.is_dir() {
                add_tree(root, &path, assets)?;
                continue;
            }
            if !kind.is_file() {
                return Err("A managed backup asset is not a regular file.".to_string());
            }
            let relative = path
                .strip_prefix(root)
                .map_err(|_| "A managed backup asset escaped its library folder.".to_string())?;
            let relative = relative
                .components()
                .map(|component| match component {
                    std::path::Component::Normal(value) => value
                        .to_str()
                        .ok_or_else(|| "A managed backup path is not valid Unicode.".to_string()),
                    _ => Err("A managed backup path is not normalized.".to_string()),
                })
                .collect::<Result<Vec<_>, _>>()?
                .join("/");
            let metadata = fs::metadata(&path)
                .map_err(|error| format!("Could not inspect managed backup asset: {error}"))?;
            let mut file = File::open(&path)
                .map_err(|error| format!("Could not read managed backup asset: {error}"))?;
            let mut hasher = Sha256::new();
            let mut buffer = [0_u8; 64 * 1024];
            loop {
                let bytes = file
                    .read(&mut buffer)
                    .map_err(|error| format!("Could not verify managed backup asset: {error}"))?;
                if bytes == 0 {
                    break;
                }
                hasher.update(&buffer[..bytes]);
            }
            let sha256 = hasher
                .finalize()
                .iter()
                .map(|byte| format!("{byte:02x}"))
                .collect();
            assets.push(BackupAsset {
                path: relative,
                size_bytes: metadata.len(),
                sha256,
            });
        }
        Ok(())
    }

    for directory in [&roots.audio_dir, &roots.artwork_dir] {
        if !directory.is_dir() {
            return Err(format!(
                "Managed asset folder is missing: {}",
                directory.display()
            ));
        }
    }

    let mut referenced = HashSet::new();
    let mut statement = connection
        .prepare("SELECT managed_file_ref FROM tracks WHERE managed_file_ref <> ''")
        .map_err(|error| format!("Could not validate managed audio references: {error}"))?;
    let references = statement
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(|error| format!("Could not read managed audio references: {error}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| format!("Could not read managed audio references: {error}"))?;
    drop(statement);
    for reference in references {
        if !reference.starts_with("audio/") {
            return Err(format!(
                "A track references an invalid managed audio path: {reference}"
            ));
        }
        let path = safe_managed_path(roots, &reference)?;
        if !path.is_file() {
            return Err(format!(
                "A referenced managed audio file is missing: {reference}"
            ));
        }
        referenced.insert(reference);
    }
    let mut statement = connection
        .prepare("SELECT artwork_ref FROM projects WHERE artwork_ref IS NOT NULL")
        .map_err(|error| format!("Could not validate artwork references: {error}"))?;
    let references = statement
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(|error| format!("Could not read artwork references: {error}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| format!("Could not read artwork references: {error}"))?;
    drop(statement);
    for reference in references {
        if !reference.starts_with("artwork/") {
            return Err(format!(
                "A project references an invalid artwork path: {reference}"
            ));
        }
        let path = safe_managed_path(roots, &reference)?;
        if !path.is_file() {
            return Err(format!("A referenced artwork file is missing: {reference}"));
        }
        referenced.insert(reference);
    }

    let mut assets = Vec::new();
    add_tree(&roots.root, &roots.audio_dir, &mut assets)?;
    add_tree(&roots.root, &roots.artwork_dir, &mut assets)?;
    let inventoried = assets
        .iter()
        .map(|asset| asset.path.clone())
        .collect::<HashSet<_>>();
    if let Some(missing) = referenced.iter().find(|path| !inventoried.contains(*path)) {
        return Err(format!(
            "A referenced managed asset is missing from the backup: {missing}"
        ));
    }
    Ok(assets)
}

fn backup_manifest_for(
    connection: &Connection,
    roots: &StorageRoots,
    exported_at: i64,
) -> Result<BackupManifest, String> {
    let (project_count, track_count) = storage_counts(connection)?;
    Ok(BackupManifest {
        format_version: 1,
        app_version: APP_VERSION.to_string(),
        exported_at,
        database: "opal.sqlite".to_string(),
        audio_directory: "audio".to_string(),
        artwork_directory: "artwork".to_string(),
        project_count,
        track_count,
        assets: backup_asset_inventory(roots, connection)?,
    })
}

fn validate_backup(source: &Path) -> Result<BackupManifest, String> {
    let manifest_path = source.join("manifest.json");
    let database_path = source.join("opal.sqlite");
    if !manifest_path.is_file()
        || !database_path.is_file()
        || !source.join("audio").is_dir()
        || !source.join("artwork").is_dir()
    {
        return Err("This folder is not a complete OPAL backup.".to_string());
    }
    for (path, should_be_directory) in [
        (manifest_path.clone(), false),
        (database_path.clone(), false),
        (source.join("audio"), true),
        (source.join("artwork"), true),
    ] {
        let metadata = fs::symlink_metadata(&path)
            .map_err(|error| format!("Could not inspect OPAL backup entry: {error}"))?;
        if metadata.file_type().is_symlink()
            || (should_be_directory && !metadata.is_dir())
            || (!should_be_directory && !metadata.is_file())
        {
            return Err("OPAL backup entries must be regular files and directories.".to_string());
        }
    }
    let manifest: BackupManifest = serde_json::from_slice(
        &fs::read(&manifest_path)
            .map_err(|error| format!("Could not read backup manifest: {error}"))?,
    )
    .map_err(|error| format!("The OPAL backup manifest is invalid: {error}"))?;
    if manifest.format_version != 1
        || manifest.database != "opal.sqlite"
        || manifest.audio_directory != "audio"
        || manifest.artwork_directory != "artwork"
        || manifest.app_version.trim().is_empty()
        || manifest.exported_at <= 0
    {
        return Err("This OPAL backup was created by an incompatible version.".to_string());
    }
    let connection = open_database(&database_path)?;
    database_integrity(&connection)?;
    let version: i64 = connection
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .map_err(|error| format!("The OPAL backup database is unreadable: {error}"))?;
    if version > DATABASE_VERSION {
        return Err("COMPATIBILITY_REQUIRED: This backup was created by a newer OPAL version. Install a newer OPAL build to restore it. The current library has not been changed.".to_string());
    }
    let mut statement = connection
        .prepare("SELECT id FROM projects")
        .map_err(|error| format!("Could not validate backup project IDs: {error}"))?;
    let project_ids = statement
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(|error| format!("Could not read backup project IDs: {error}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| format!("Could not read backup project IDs: {error}"))?;
    drop(statement);
    for project_id in project_ids {
        validate_project_storage_id(&project_id)?;
    }
    let (project_count, track_count) = storage_counts(&connection)?;
    if project_count != manifest.project_count || track_count != manifest.track_count {
        return Err("The OPAL backup manifest does not match its database.".to_string());
    }
    let backup_roots = StorageRoots {
        root: source.to_path_buf(),
        db_path: database_path,
        audio_dir: source.join("audio"),
        artwork_dir: source.join("artwork"),
        staging_dir: source.join(".staging"),
    };
    let actual_assets = backup_asset_inventory(&backup_roots, &connection)?;
    if !manifest.assets.is_empty() && manifest.assets != actual_assets {
        return Err("The OPAL backup manifest does not match its managed assets.".to_string());
    }
    Ok(manifest)
}

fn storage_info_for(roots: &StorageRoots) -> Result<StorageInfo, String> {
    let connection = open_database(&roots.db_path)?;
    database_integrity(&connection)?;
    let (project_count, track_count) = storage_counts(&connection)?;
    let database_bytes = fs::metadata(&roots.db_path)
        .map(|metadata| metadata.len())
        .unwrap_or(0);
    let audio_bytes = directory_size(&roots.audio_dir);
    let artwork_bytes = directory_size(&roots.artwork_dir);
    let backup_count = fs::read_dir(roots.root.join("backups"))
        .ok()
        .map(|entries| entries.flatten().count())
        .unwrap_or(0);
    Ok(StorageInfo {
        folder_path: roots.root.to_string_lossy().into_owned(),
        database_path: roots.db_path.to_string_lossy().into_owned(),
        total_bytes: database_bytes + audio_bytes + artwork_bytes,
        database_bytes,
        audio_bytes,
        artwork_bytes,
        project_count,
        track_count,
        backup_count,
    })
}

#[tauri::command(rename = "getStorageInfo", rename_all = "camelCase")]
async fn get_storage_info(app: tauri::AppHandle) -> Result<StorageInfo, String> {
    run_library_task("get_storage_info", move || {
        let _operation = lock_library_operation()?;
        let roots = storage_roots(&app)?;
        storage_info_for(&roots)
    })
    .await
}

#[tauri::command(rename = "revealStorageFolder", rename_all = "camelCase")]
fn reveal_storage_folder(app: tauri::AppHandle) -> Result<(), String> {
    let roots = storage_roots(&app)?;
    reveal_in_file_manager(&roots.root)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct TrackFileInfo {
    file_size: u64,
    sample_rate: Option<u32>,
    bit_depth: Option<u8>,
}

#[tauri::command(rename = "getTrackFileInfo", rename_all = "camelCase")]
async fn get_track_file_info(
    app: tauri::AppHandle,
    managed_file_ref: String,
) -> Result<TrackFileInfo, String> {
    let roots = prepare_storage(&app)?;
    let path = safe_managed_path(&roots, &managed_file_ref)?;
    tauri::async_runtime::spawn_blocking(move || {
        let metadata = fs::metadata(&path)
            .map_err(|error| format!("Could not inspect the audio file: {error}"))?;
        if !metadata.is_file() {
            return Err("This managed audio file is missing.".to_string());
        }
        let properties = Probe::open(&path)
            .and_then(|probe| probe.read())
            .ok()
            .map(|audio| audio.properties().clone());
        Ok(TrackFileInfo {
            file_size: metadata.len(),
            sample_rate: properties.as_ref().and_then(|properties| properties.sample_rate()),
            bit_depth: properties.as_ref().and_then(|properties| properties.bit_depth()),
        })
    })
    .await
    .map_err(|error| format!("Could not load audio file information: {error}"))?
}

#[tauri::command(rename = "revealManagedFile", rename_all = "camelCase")]
async fn reveal_managed_file(
    app: tauri::AppHandle,
    managed_file_ref: String,
) -> Result<(), String> {
    run_library_task("reveal_managed_file", move || {
        let _operation = lock_library_operation()?;
        let roots = prepare_storage(&app)?;
        let path = safe_managed_path(&roots, &managed_file_ref)?;
        if !path.is_file() {
            return Err("This managed audio file is missing.".to_string());
        }
        reveal_in_file_manager(&path)
    })
    .await
}

#[tauri::command(rename = "openProviderUrl", rename_all = "camelCase")]
fn open_provider_url(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    let host = trimmed
        .strip_prefix("https://")
        .and_then(|rest| rest.split(['/', '?', '#']).next())
        .unwrap_or_default()
        .to_ascii_lowercase();
    if trimmed.len() > 2048
        || trimmed.bytes().any(|byte| byte.is_ascii_whitespace() || byte.is_ascii_control())
        || !matches!(host.as_str(), "music.apple.com" | "open.spotify.com" | "spotify.link")
    {
        return Err("OPAL only opens Apple Music and Spotify links over HTTPS.".to_string());
    }
    #[cfg(target_os = "macos")]
    let result = std::process::Command::new("open").arg(trimmed).spawn();
    #[cfg(target_os = "windows")]
    let result = std::process::Command::new("explorer.exe").arg(trimmed).spawn();
    #[cfg(target_os = "linux")]
    let result = std::process::Command::new("xdg-open").arg(trimmed).spawn();
    result
        .map(|_| ())
        .map_err(|error| format!("Could not open the provider link: {error}"))
}

#[tauri::command(rename = "getAudioWaveform", rename_all = "camelCase")]
async fn get_audio_waveform(
    app: tauri::AppHandle,
    managed_file_ref: String,
) -> Result<Vec<u8>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        // Preserve the existing one-at-a-time waveform workload without holding
        // up unrelated library edits for the entire decode.
        static WAVEFORM_WORKER: Mutex<()> = Mutex::new(());
        let _worker = WAVEFORM_WORKER.lock()
            .map_err(|_| "Audio analysis is unavailable.".to_string())?;
        with_managed_audio_source(
            || prepare_storage(&app),
            &managed_file_ref,
            |source, path| {
                let result = decode_audio_waveform_source(source, path, 192);
                if result.is_err() {
                    record_diagnostic_error("Audio waveform analysis failed");
                }
                result
            },
        )
    })
    .await
    .map_err(|error| format!("Audio analysis stopped unexpectedly: {error}"))?
}

fn with_managed_audio_source<T>(
    prepare: impl FnOnce() -> Result<StorageRoots, String>,
    managed_file_ref: &str,
    analyze: impl FnOnce(File, &Path) -> Result<T, String>,
) -> Result<T, String> {
    let (source, path) = {
        let _operation = lock_library_operation()?;
        let roots = prepare()?;
        let path = safe_managed_path(&roots, managed_file_ref)?;
        if !path.is_file() {
            return Err("This managed audio file is missing.".to_string());
        }
        if !supported_audio(&path) {
            return Err("This file type isn’t supported for audio analysis.".to_string());
        }
        let source = File::open(&path)
            .map_err(|error| format!("Could not open audio file: {error}"))?;
        (source, path)
    };
    // Decode the opened asset, never reopen its pathname after unlocking. A
    // delete/restore may replace the path, but cannot redirect this file handle.
    analyze(source, &path)
}

fn create_verified_backup(
    roots: &StorageRoots,
    destination_root: &Path,
) -> Result<PathBuf, String> {
    create_verified_backup_with_failure(roots, destination_root, None)
}

fn create_verified_backup_with_failure(
    roots: &StorageRoots,
    destination_root: &Path,
    injected_failure: Option<BackupFailurePoint>,
) -> Result<PathBuf, String> {
    fs::create_dir_all(destination_root)
        .map_err(|error| format!("Could not create the OPAL backup folder: {error}"))?;
    let connection = open_database(&roots.db_path)?;
    database_integrity(&connection)?;
    let source_assets = backup_asset_inventory(roots, &connection)?;
    let backup_dir = destination_root.join(format!("OPAL Backup {} {}", now_ms(), Uuid::new_v4()));
    let staging_dir = destination_root.join(format!(".opal-backup-{}.partial", Uuid::new_v4()));
    fs::create_dir(&staging_dir)
        .map_err(|error| format!("Could not create the OPAL backup: {error}"))?;
    let result = (|| {
        let database_path = staging_dir.join("opal.sqlite");
        let mut snapshot = Connection::open(&database_path)
            .map_err(|error| format!("Could not stage the OPAL database: {error}"))?;
        Backup::new(&connection, &mut snapshot)
            .and_then(|backup| {
                backup.run_to_completion(128, std::time::Duration::from_millis(10), None)
            })
            .map_err(|error| {
                format!("Could not create a consistent OPAL database snapshot: {error}")
            })?;
        database_integrity(&snapshot)?;
        drop(snapshot);
        if injected_failure == Some(BackupFailurePoint::BeforeAudioCopy) {
            return Err("Injected backup copy failure before audio assets.".to_string());
        }
        copy_directory(&roots.audio_dir, &staging_dir.join("audio"))?;
        if injected_failure == Some(BackupFailurePoint::AfterAudioCopy) {
            return Err("Injected backup copy failure after audio assets.".to_string());
        }
        copy_directory(&roots.artwork_dir, &staging_dir.join("artwork"))?;
        let staged_roots = StorageRoots {
            root: staging_dir.clone(),
            db_path: database_path,
            audio_dir: staging_dir.join("audio"),
            artwork_dir: staging_dir.join("artwork"),
            staging_dir: staging_dir.join(".staging"),
        };
        let staged_connection = open_database(&staged_roots.db_path)?;
        database_integrity(&staged_connection)?;
        let manifest = backup_manifest_for(&staged_connection, &staged_roots, now_ms())?;
        if manifest.assets != source_assets {
            return Err(
                "Managed assets changed during backup creation. Retry the export.".to_string(),
            );
        }
        let manifest_json = serde_json::to_vec_pretty(&manifest)
            .map_err(|error| format!("Could not create the OPAL backup manifest: {error}"))?;
        let mut manifest_file = File::create(staging_dir.join("manifest.json"))
            .map_err(|error| format!("Could not write the OPAL backup manifest: {error}"))?;
        manifest_file
            .write_all(&manifest_json)
            .and_then(|_| manifest_file.sync_all())
            .map_err(|error| format!("Could not write the OPAL backup manifest: {error}"))?;
        drop(manifest_file);
        drop(staged_connection);
        validate_backup(&staging_dir)?;
        fs::rename(&staging_dir, &backup_dir)
            .map_err(|error| format!("Could not finalize the verified OPAL backup: {error}"))?;
        Ok(backup_dir.clone())
    })();
    if result.is_err() {
        let _ = fs::remove_dir_all(&staging_dir);
    }
    result
}

#[tauri::command(rename = "exportBackup", rename_all = "camelCase")]
async fn export_backup(app: tauri::AppHandle, destination: String) -> Result<String, String> {
    run_library_task("export_backup", move || {
        let _operation = lock_library_operation()?;
        let roots = prepare_storage(&app)?;
        let destination = PathBuf::from(destination);
        let destination_root = canonical_backup_destination(&roots, &destination)?;
        create_verified_backup(&roots, &destination_root)
            .map(|backup| backup.to_string_lossy().into_owned())
    })
    .await
}

fn canonical_backup_destination(
    roots: &StorageRoots,
    destination: &Path,
) -> Result<PathBuf, String> {
    if !destination.is_dir() {
        return Err("Choose a folder for the OPAL backup.".to_string());
    }
    let managed_root = roots
        .root
        .canonicalize()
        .map_err(|error| format!("Could not locate OPAL managed storage: {error}"))?;
    let destination_root = destination
        .canonicalize()
        .map_err(|error| format!("Could not access the backup destination: {error}"))?;
    if destination_root.starts_with(&managed_root) {
        return Err("Choose a backup destination outside OPAL managed storage.".to_string());
    }
    Ok(destination_root)
}

fn restore_paths(roots: &StorageRoots, id: &str) -> Result<(PathBuf, PathBuf, PathBuf), String> {
    let parsed =
        Uuid::parse_str(id).map_err(|_| "The OPAL restore journal is invalid.".to_string())?;
    if parsed.to_string() != id {
        return Err("The OPAL restore journal is invalid.".to_string());
    }
    Ok((
        roots.root.join(format!(".restore-{id}")),
        roots.root.join(format!(".rollback-{id}")),
        roots.root.join(format!(".restore-{id}.committed")),
    ))
}

fn remove_path(path: &Path) -> Result<(), String> {
    if path.is_dir() {
        fs::remove_dir_all(path)
            .map_err(|error| format!("Could not remove interrupted restore data: {error}"))
    } else if path.exists() {
        fs::remove_file(path)
            .map_err(|error| format!("Could not remove interrupted restore data: {error}"))
    } else {
        Ok(())
    }
}

fn rollback_restore(
    roots: &StorageRoots,
    rollback_dir: &Path,
    original_items: &[String],
) -> Result<(), String> {
    for name in ["opal.sqlite", "audio", "artwork"] {
        let previous = rollback_dir.join(name);
        if previous.exists() {
            let current = roots.root.join(name);
            remove_path(&current)?;
            fs::rename(&previous, &current)
                .map_err(|error| format!("Could not restore the previous {name}: {error}"))?;
        } else if !original_items.iter().any(|item| item == name) {
            remove_path(&roots.root.join(name))?;
        }
    }
    Ok(())
}

fn recover_interrupted_restore(roots: &StorageRoots) -> Result<(), String> {
    let journal_path = roots.root.join(".restore-journal.json");
    if !journal_path.is_file() {
        for entry in fs::read_dir(&roots.root)
            .map_err(|error| format!("Could not inspect abandoned restore staging: {error}"))?
        {
            let path = entry
                .map_err(|error| format!("Could not inspect abandoned restore staging: {error}"))?
                .path();
            let Some(name) = path.file_name().and_then(|name| name.to_str()) else {
                continue;
            };
            let possible_id = name
                .strip_prefix(".restore-")
                .or_else(|| name.strip_prefix(".rollback-"))
                .and_then(|value| value.strip_suffix(".committed").or(Some(value)));
            if possible_id.is_some_and(|value| Uuid::parse_str(value).is_ok()) {
                remove_path(&path)?;
            }
            if let Some(id) = name
                .strip_prefix(".restore-journal-")
                .and_then(|value| value.strip_suffix(".tmp"))
            {
                if Uuid::parse_str(id).is_ok() {
                    remove_path(&path)?;
                }
            }
        }
        return Ok(());
    }
    let journal: RestoreJournal =
        serde_json::from_slice(&fs::read(&journal_path).map_err(|error| {
            format!("RECOVERY_REQUIRED: Could not read restore recovery data: {error}")
        })?)
        .map_err(|error| format!("RECOVERY_REQUIRED: Restore recovery data is invalid: {error}"))?;
    let (staging_dir, rollback_dir, committed_marker) =
        restore_paths(roots, &journal.id).map_err(|error| format!("RECOVERY_REQUIRED: {error}"))?;
    if committed_marker.is_file() {
        remove_path(&rollback_dir)?;
        remove_path(&staging_dir)?;
        remove_path(&committed_marker)?;
        remove_path(&journal_path)?;
        return Ok(());
    }
    rollback_restore(roots, &rollback_dir, &journal.original_items).map_err(|error| {
        format!("RECOVERY_REQUIRED: OPAL could not finish restoring the previous library. {error}")
    })?;
    remove_path(&staging_dir)?;
    remove_path(&rollback_dir)?;
    remove_path(&journal_path)?;
    Ok(())
}

fn write_restore_journal(roots: &StorageRoots, journal: &RestoreJournal) -> Result<(), String> {
    let path = roots.root.join(".restore-journal.json");
    let temporary = roots
        .root
        .join(format!(".restore-journal-{}.tmp", journal.id));
    let bytes = serde_json::to_vec(journal)
        .map_err(|error| format!("Could not prepare restore recovery data: {error}"))?;
    let mut file = File::create(&temporary)
        .map_err(|error| format!("Could not prepare restore recovery data: {error}"))?;
    file.write_all(&bytes)
        .and_then(|_| file.sync_all())
        .map_err(|error| format!("Could not persist restore recovery data: {error}"))?;
    drop(file);
    fs::rename(&temporary, &path)
        .map_err(|error| format!("Could not activate restore recovery data: {error}"))
}

fn validate_restored_library(
    roots: &StorageRoots,
    expected: &BackupManifest,
) -> Result<(), String> {
    let connection = open_database(&roots.db_path)?;
    database_integrity(&connection)?;
    let version: i64 = connection
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .map_err(|error| format!("Could not verify restored database version: {error}"))?;
    if version > DATABASE_VERSION {
        return Err("COMPATIBILITY_REQUIRED: This backup needs a newer OPAL build.".to_string());
    }
    let (projects, tracks) = storage_counts(&connection)?;
    if projects != expected.project_count || tracks != expected.track_count {
        return Err("The restored database did not match the verified backup.".to_string());
    }
    let assets = backup_asset_inventory(roots, &connection)?;
    if !expected.assets.is_empty() && assets != expected.assets {
        return Err("Restored managed assets did not match the verified backup.".to_string());
    }
    Ok(())
}

fn maybe_fail_restore(
    injected: Option<RestoreFailurePoint>,
    phase: RestoreFailurePoint,
) -> Result<(), String> {
    if injected == Some(phase) {
        Err(format!("Injected restore failure at {phase:?}."))
    } else {
        Ok(())
    }
}

fn restore_verified_backup(
    roots: &StorageRoots,
    source: &Path,
    injected_failure: Option<RestoreFailurePoint>,
) -> Result<(), String> {
    restore_verified_backup_with_faults(roots, source, injected_failure, false)
}

fn restore_verified_backup_with_faults(
    roots: &StorageRoots,
    source: &Path,
    injected_failure: Option<RestoreFailurePoint>,
    inject_rollback_failure: bool,
) -> Result<(), String> {
    recover_interrupted_restore(roots)?;
    let manifest = validate_backup(source)?;
    let id = Uuid::new_v4().to_string();
    let (staging_dir, rollback_dir, committed_marker) = restore_paths(roots, &id)?;
    fs::create_dir(&staging_dir)
        .map_err(|error| format!("Could not stage the OPAL restore: {error}"))?;
    let stage_result = (|| {
        fs::copy(source.join("opal.sqlite"), staging_dir.join("opal.sqlite"))
            .map_err(|error| format!("Could not stage the OPAL database: {error}"))?;
        maybe_fail_restore(injected_failure, RestoreFailurePoint::DuringStagingCopy)?;
        copy_directory(&source.join("audio"), &staging_dir.join("audio"))?;
        copy_directory(&source.join("artwork"), &staging_dir.join("artwork"))?;
        fs::copy(
            source.join("manifest.json"),
            staging_dir.join("manifest.json"),
        )
        .map_err(|error| format!("Could not stage the OPAL manifest: {error}"))?;
        validate_backup(&staging_dir)?;
        create_verified_backup(roots, &roots.root.join("backups"))?;
        maybe_fail_restore(injected_failure, RestoreFailurePoint::AfterPreRestoreBackup)?;
        fs::create_dir(&rollback_dir)
            .map_err(|error| format!("Could not prepare pre-restore recovery: {error}"))?;
        let original_items = ["opal.sqlite", "audio", "artwork"]
            .iter()
            .filter(|name| roots.root.join(name).exists())
            .map(|name| (*name).to_string())
            .collect();
        write_restore_journal(
            roots,
            &RestoreJournal {
                id: id.clone(),
                original_items,
            },
        )?;
        Ok::<(), String>(())
    })();
    if let Err(error) = stage_result {
        let _ = remove_path(&staging_dir);
        let _ = remove_path(&rollback_dir);
        return Err(error);
    }

    let replacement = (|| {
        for name in ["opal.sqlite", "audio", "artwork"] {
            let current = roots.root.join(name);
            if current.exists() {
                fs::rename(&current, rollback_dir.join(name))
                    .map_err(|error| format!("Could not protect the current {name}: {error}"))?;
            }
            if name == "opal.sqlite" {
                maybe_fail_restore(injected_failure, RestoreFailurePoint::AfterDatabaseMoved)?;
            }
        }
        for name in ["opal.sqlite", "audio", "artwork"] {
            fs::rename(staging_dir.join(name), roots.root.join(name))
                .map_err(|error| format!("Could not install restored {name}: {error}"))?;
            if name == "audio" {
                maybe_fail_restore(injected_failure, RestoreFailurePoint::AfterAudioInstalled)?;
            }
        }
        validate_restored_library(roots, &manifest)?;
        maybe_fail_restore(injected_failure, RestoreFailurePoint::BeforeCommitMarker)?;
        let mut marker = File::create(&committed_marker)
            .map_err(|error| format!("Could not finalize the OPAL restore: {error}"))?;
        marker
            .write_all(b"OPAL restore committed\n")
            .and_then(|_| marker.sync_all())
            .map_err(|error| format!("Could not finalize the OPAL restore: {error}"))?;
        Ok::<(), String>(())
    })();

    if let Err(error) = replacement {
        let journal_bytes = fs::read(roots.root.join(".restore-journal.json")).map_err(|read_error| {
            format!(
                "RECOVERY_REQUIRED: Restore failed ({error}) and OPAL could not read its rollback journal: {read_error}. Keep the library folder unchanged for recovery."
            )
        })?;
        let journal: RestoreJournal = serde_json::from_slice(&journal_bytes).map_err(|journal_error| {
            format!(
                "RECOVERY_REQUIRED: Restore failed ({error}) and OPAL could not decode its rollback journal: {journal_error}. Keep the library folder unchanged for recovery."
            )
        })?;
        let rollback_result = if inject_rollback_failure {
            Err("Injected rollback failure.".to_string())
        } else {
            rollback_restore(roots, &rollback_dir, &journal.original_items)
        };
        if let Err(rollback_error) = rollback_result {
            return Err(format!(
                "RECOVERY_REQUIRED: OPAL could not finish rolling back the restore. Original error: {error}. Recovery error: {rollback_error}. Keep the library folder unchanged for recovery."
            ));
        }
        remove_path(&staging_dir)?;
        remove_path(&rollback_dir)?;
        remove_path(&committed_marker)?;
        remove_path(&roots.root.join(".restore-journal.json"))?;
        return Err(format!("Could not complete the OPAL restore: {error}"));
    }

    if let Err(error) = recover_interrupted_restore(roots) {
        log::warn!("Restored library is active; cleanup will be retried at startup: {error}");
    }
    Ok(())
}

#[tauri::command(rename = "restoreBackup", rename_all = "camelCase")]
async fn restore_backup(app: tauri::AppHandle, source_path: String) -> Result<StorageInfo, String> {
    run_library_task("restore_backup", move || {
        let _operation = lock_library_operation()?;
        let roots = storage_roots(&app)?;
        let source = PathBuf::from(source_path);
        if let Err(error) = restore_verified_backup(&roots, &source, None) {
            record_diagnostic_error("Library restore failed");
            log::error!("OPAL library restore failed: {error}");
            return Err(error);
        }
        initialise_storage(&roots)?;
        let state = app.state::<StartupState>();
        if let Ok(mut storage_error) = state.storage_error.lock() {
            *storage_error = None;
        }
        storage_info_for(&roots)
    })
    .await
}

#[tauri::command(rename = "retryStorage", rename_all = "camelCase")]
async fn retry_storage(app: tauri::AppHandle) -> Result<StorageInfo, String> {
    run_library_task("retry_storage", move || {
        let _operation = lock_library_operation()?;
        let roots = storage_roots(&app)?;
        initialise_storage(&roots)?;
        if let Some(state) = app.try_state::<StartupState>() {
            if let Ok(mut storage_error) = state.storage_error.lock() {
                *storage_error = None;
            }
        }
        storage_info_for(&roots)
    })
    .await
}

#[tauri::command(rename = "getImportStatus", rename_all = "camelCase")]
fn get_import_status(state: tauri::State<'_, ImportState>, project_id: String) -> ImportStatus {
    state.status(&project_id)
}

#[tauri::command(rename = "getDiagnostics", rename_all = "camelCase")]
async fn get_diagnostics(app: tauri::AppHandle) -> Result<Diagnostics, String> {
    run_library_task("Diagnostics", move || Ok(collect_diagnostics(app))).await
}

fn collect_diagnostics(app: tauri::AppHandle) -> Diagnostics {
    let mut diagnostics = Diagnostics {
        app_version: APP_VERSION.to_string(),
        build_commit: BUILD_COMMIT.to_string(),
        platform: std::env::consts::OS.to_string(),
        architecture: std::env::consts::ARCH.to_string(),
        database_version: None,
        schema_version: DATABASE_VERSION,
        database_status: "unavailable".to_string(),
        integrity: "unavailable".to_string(),
        project_count: 0,
        track_count: 0,
        pending_cleanup_count: 0,
        active_import_count: app
            .try_state::<ImportState>()
            .and_then(|state| state.active_projects.lock().ok().map(|set| set.len()))
            .unwrap_or(0),
        recent_errors: recent_diagnostic_errors(),
    };
    let Ok(_operation) = lock_library_operation() else {
        diagnostics.database_status = "busy".to_string();
        return diagnostics;
    };
    let roots = match storage_roots(&app) {
        Ok(roots) => roots,
        Err(_) => {
            record_diagnostic_error("Library storage is unavailable");
            diagnostics.recent_errors = recent_diagnostic_errors();
            return diagnostics;
        }
    };
    match open_database(&roots.db_path) {
        Ok(connection) => {
            diagnostics.database_version = connection
                .query_row("PRAGMA user_version", [], |row| row.get::<_, i64>(0))
                .ok();
            diagnostics.database_status = "open".to_string();
            diagnostics.integrity = if database_integrity(&connection).is_ok() {
                "ok".to_string()
            } else {
                record_diagnostic_error("Library integrity check failed");
                "failed".to_string()
            };
            (diagnostics.project_count, diagnostics.track_count) =
                storage_counts(&connection).unwrap_or((0, 0));
            diagnostics.pending_cleanup_count = connection
                .query_row("SELECT COUNT(*) FROM cleanup_queue", [], |row| {
                    row.get::<_, i64>(0)
                })
                .unwrap_or(0)
                .max(0) as usize;
        }
        Err(_) => {
            record_diagnostic_error("Library database could not be opened");
            diagnostics.recent_errors = recent_diagnostic_errors();
        }
    }
    diagnostics.recent_errors = recent_diagnostic_errors();
    diagnostics
}

#[tauri::command(rename = "exportDiagnostics", rename_all = "camelCase")]
async fn export_diagnostics(app: tauri::AppHandle, destination: String) -> Result<String, String> {
    run_library_task("export_diagnostics", move || {
        let destination = PathBuf::from(destination);
        if !destination.is_absolute() {
            return Err("Choose an absolute destination for the diagnostics file.".to_string());
        }
        let contents = serde_json::to_vec_pretty(&collect_diagnostics(app))
            .map_err(|_| "OPAL could not prepare the diagnostics file.".to_string())?;
        fs::write(&destination, contents).map_err(|_| {
            "OPAL could not save the diagnostics file at that location.".to_string()
        })?;
        Ok(destination
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("OPAL-Diagnostics.json")
            .to_string())
    })
    .await
}

fn configure_window(window: &tauri::WebviewWindow) {
    #[cfg(target_os = "macos")]
    {
        let _ = window.set_title_bar_style(TitleBarStyle::Overlay);
        let liquid_glass = LiquidGlassOptions::new(NSGlassEffectViewStyle::Clear)
            .radius(26.0)
            .tint_color((62, 42, 103, 42))
            .opaque(false);

        if let Err(error) = apply_liquid_glass(window, liquid_glass) {
            log::info!("Liquid Glass unavailable; using AppKit vibrancy fallback: {error}");
            let _ = apply_vibrancy(
                window,
                NSVisualEffectMaterial::HudWindow,
                Some(NSVisualEffectState::FollowsWindowActiveState),
                Some(26.0),
            );
        } else {
            log::info!("OPAL native Liquid Glass applied");
        }
    }

    #[cfg(target_os = "windows")]
    {
        // Acrylic and Blur have documented move/resize stalls on affected Windows
        // versions. Keep Mica where supported and use an opaque fallback elsewhere.
        match apply_mica(window, Some(true)) {
            Ok(()) => log::info!("OPAL Windows Mica applied"),
            Err(error) => {
                log::info!("Windows Mica unavailable; using solid background: {error}");
                if let Err(error) = window.set_background_color(Some(tauri::window::Color(23, 18, 47, 255))) {
                    log::warn!("Could not set Windows fallback background: {error}");
                }
            }
        }
    }

    #[cfg(target_os = "linux")]
    {
        let _ = window;
        log::info!("OPAL Linux compositor fallback active");
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .manage(StartupState::default())
        .manage(ImportState::default())
        .plugin(
            tauri::plugin::Builder::<tauri::Wry>::new("opal-security")
                .on_navigation(|_, url| {
                    let packaged_origin = (url.scheme() == "tauri"
                        && url.host_str() == Some("localhost"))
                        || (matches!(url.scheme(), "http" | "https")
                            && url.host_str() == Some("tauri.localhost"));
                    let development_origin = cfg!(debug_assertions)
                        && matches!(url.scheme(), "http" | "https")
                        && url.host_str() == Some("localhost");
                    packaged_origin || development_origin
                })
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_log::Builder::default()
                .level(log::LevelFilter::Info)
                .rotation_strategy(RotationStrategy::KeepSome(5))
                .max_file_size(256 * 1024)
                .build(),
        )
        .setup(|app| {
            let roots = storage_roots(app.handle()).expect("OPAL storage path should be available");
            if let Err(error) = initialise_storage(&roots) {
                record_diagnostic_error("Startup recovery is required");
                log::error!("OPAL startup recovery required: {error}");
                if let Ok(mut storage_error) = app.state::<StartupState>().storage_error.lock() {
                    *storage_error = Some(error);
                }
            }
            let window = app
                .get_webview_window("main")
                .expect("main OPAL window should exist from tauri.conf.json");
            configure_window(&window);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            alpha_six::get_comparison,
            alpha_six::get_version_note,
            alpha_six::save_version_note,
            alpha_six::save_comparison,
            alpha_six::analyze_loudness,
            alpha_six::save_passage,
            alpha_six::get_review,
            alpha_six::start_review,
            alpha_six::review_action,
            alpha_six::update_review_queue,
            alpha_six::finish_review,
            alpha_six::export_review_summary,
            appearance::import_appearance_background,
            appearance::resolve_appearance_background,
            appearance::remove_appearance_background,
            appearance::reconcile_appearance_backgrounds,
            list_projects,
            get_project,
            apple_music_status,
            apple_music_request_authorization,
            apple_music_resolve_song,
            apple_music_search_catalog,
            apple_music_resolve_collection,
            apple_music_load_collection_next,
            apple_music_prepare_song,
            apple_music_play_song,
            apple_music_pause,
            apple_music_resume,
            apple_music_seek,
            apple_music_stop,
            add_apple_music_track,
            add_apple_music_tracks,
            add_spotify_link_track,
            preview_project_package,
            export_project_package,
            preview_mobile_review,
            import_mobile_review,
            create_project,
            update_project,
            update_track_title,
            reorder_tracks,
            reorder_track_groups,
            reorder_track_versions,
            rename_track_version,
            promote_track_version,
            get_deletion_impact,
            delete_track_version,
            create_moment,
            update_moment,
            delete_moment,
            moment_undo::undo_moment,
            update_transition,
            create_capsule,
            get_capsule,
            list_capsules,
            add_capsule_response,
            save_note,
            delete_track,
            change_track_groups,
            delete_project,
            set_project_artwork,
            remove_project_artwork,
            import_audio_files,
            get_storage_info,
            reveal_storage_folder,
            reveal_managed_file,
            open_provider_url,
            get_track_file_info,
            get_audio_waveform,
            export_backup,
            restore_backup,
            retry_storage,
            get_import_status,
            get_diagnostics,
            export_diagnostics
        ])
        .run(tauri::generate_context!())
        .expect("error while running OPAL");
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    include!("optimization_tests.rs");
    include!("native_worker_tests.rs");

    fn test_roots(root: &Path) -> StorageRoots {
        StorageRoots {
            root: root.to_path_buf(),
            db_path: root.join("opal.sqlite"),
            audio_dir: root.join("audio"),
            artwork_dir: root.join("artwork"),
            staging_dir: root.join(".staging"),
        }
    }

    #[test]
    fn bulk_groups_move_versions_and_notes_atomically_and_validate_selection() {
        let directory = tempdir().unwrap();
        let roots = test_roots(directory.path());
        seed_full_library(&roots);
        let mut connection = open_database(&roots.db_path).unwrap();
        connection.execute("INSERT INTO projects(id, title, description, created_at, updated_at) VALUES('dest', 'Destination', '', 1, 1)", []).unwrap();
        let before = load_project(&connection, &roots, "p").unwrap();
        let group = before.tracks[0].group_id.clone();
        let selection = vec![group.clone(), "missing".into()];
        assert!(change_track_groups_inner(&mut connection, &roots, "p", &selection, Some("dest")).is_err());
        assert_eq!(load_project(&connection, &roots, "p").unwrap().tracks.len(), before.tracks.len());
        assert!(load_project(&connection, &roots, "dest").unwrap().tracks.is_empty());
        // Capsule references must prevent a move without deleting anything.
        assert!(change_track_groups_inner(&mut connection, &roots, "p", &[group.clone()], Some("dest")).is_err());
        connection.execute("DELETE FROM listening_capsules", []).unwrap();
        let ids: Vec<String> = before.tracks.iter().map(|track| track.group_id.clone()).collect::<HashSet<_>>().into_iter().collect();
        let changed = change_track_groups_inner(&mut connection, &roots, "p", &ids, Some("dest")).unwrap();
        assert!(changed[0].tracks.is_empty());
        assert_eq!(changed[1].tracks.len(), before.tracks.len());
        for track in &before.tracks {
            let moved = changed[1].tracks.iter().find(|item| item.id == track.id).unwrap();
            assert_eq!(moved.group_id, track.group_id);
            assert_eq!(moved.managed_file_ref, track.managed_file_ref);
            assert_eq!(moved.is_current, track.is_current);
            assert_eq!(moved.note.as_ref().map(|note| &note.text), track.note.as_ref().map(|note| &note.text));
            assert_eq!(moved.moments.len(), track.moments.len());
        }
        let removed = change_track_groups_inner(&mut connection, &roots, "dest", &ids, None).unwrap();
        assert!(removed[0].tracks.is_empty());
        let remaining: i64 = connection.query_row("SELECT COUNT(*) FROM track_groups WHERE project_id = 'dest'", [], |r| r.get(0)).unwrap();
        assert_eq!(remaining, 0);
    }

    #[test]
    fn project_storage_paths_accept_ids_and_reject_path_syntax() {
        let directory = tempdir().expect("temporary project storage root");
        let root = directory.path().join("artwork");
        fs::create_dir_all(&root).expect("artwork root");

        for project_id in ["p", "project_1", "746a57b0-3f50-4a3d-b6e8-48e8dc302d72"] {
            assert_eq!(
                project_storage_dir(&root, project_id).expect("safe project ID"),
                root.join(project_id)
            );
        }

        let too_long = "x".repeat(129);
        for project_id in [
            "",
            ".",
            "..",
            "../outside",
            "/tmp/outside",
            r"..\outside",
            r"C:\Windows\Temp",
            r"\\server\share",
            "name:stream",
            too_long.as_str(),
        ] {
            assert!(
                project_storage_dir(&root, project_id).is_err(),
                "unsafe project ID should be rejected: {project_id:?}"
            );
        }
    }

    #[test]
    fn traversal_project_id_cannot_resolve_to_an_outside_artwork_directory() {
        let directory = tempdir().expect("temporary project storage root");
        let artwork_root = directory.path().join("library/artwork");
        let outside = directory.path().join("outside");
        fs::create_dir_all(&artwork_root).expect("artwork root");
        fs::create_dir_all(&outside).expect("outside directory");
        let marker = outside.join("keep.txt");
        fs::write(&marker, b"keep this file").expect("outside marker");

        assert!(project_storage_dir(&artwork_root, "../outside").is_err());
        assert_eq!(
            fs::read(&marker).expect("outside marker remains"),
            b"keep this file"
        );
    }

    fn seed_full_library(roots: &StorageRoots) {
        fs::create_dir_all(&roots.audio_dir).expect("audio directory");
        fs::create_dir_all(&roots.artwork_dir).expect("artwork directory");
        initialise_database(&roots.db_path).expect("current schema");
        let connection = open_database(&roots.db_path).expect("database");
        connection
            .execute(
                "INSERT INTO projects (id, title, description, artwork_ref, created_at, updated_at) VALUES ('p', 'Fixture Project', 'fixture', 'artwork/p/cover.png', 1, 2)",
                [],
            )
            .expect("project");
        fs::create_dir_all(roots.artwork_dir.join("p")).expect("project artwork directory");
        fs::write(roots.artwork_dir.join("p/cover.png"), b"fixture artwork").expect("artwork");
        for (group_id, title, group_position) in [("g1", "Main", 0), ("g2", "Outro", 1)] {
            connection
                .execute(
                    "INSERT INTO track_groups (id, project_id, title, position, created_at) VALUES (?1, 'p', ?2, ?3, 1)",
                    params![group_id, title, group_position],
                )
                .expect("track group");
        }
        let tracks = [
            ("t1", "g1", "Original", 0, 1),
            ("t2", "g1", "Warm Mix", 1, 0),
            ("t3", "g2", "Original", 0, 1),
        ];
        for (position, (id, group, version, version_position, current)) in tracks.iter().enumerate()
        {
            let relative = format!("audio/p/{id}.wav");
            let path = roots.root.join(&relative);
            fs::create_dir_all(path.parent().expect("audio parent")).expect("audio directory");
            fs::write(&path, format!("fixture audio {id}")).expect("audio file");
            connection
                .execute(
                    "INSERT INTO tracks (id, project_id, group_id, title, position, version_name, version_position, is_current, duration_ms, format, managed_file_ref, source_hash, created_at) VALUES (?1, 'p', ?2, 'Main theme', ?3, ?4, ?5, ?6, 8000, 'WAV', ?7, 'fixture-hash', 1)",
                    params![id, group, position as i64, version, version_position, current, relative],
                )
                .expect("track");
        }
        connection
            .execute(
                "INSERT INTO notes (id, project_id, text, updated_at) VALUES ('np', 'p', 'Project note survives', 1)",
                [],
            )
            .expect("project note");
        connection
            .execute(
                "INSERT INTO notes (id, track_id, text, updated_at) VALUES ('nt', 't1', 'Track note survives', 1)",
                [],
            )
            .expect("track note");
        connection
            .execute(
                "INSERT INTO moments (id, track_id, lineage_id, time_ms, state, text, created_at, updated_at) VALUES ('m1', 't1', 'lineage-1', 1250, 'question', 'Moment survives', 1, 1)",
                [],
            )
            .expect("moment");
        connection
            .execute(
                "INSERT INTO sequence_transitions (id, project_id, from_group_id, to_group_id, gap_ms, note, updated_at) VALUES ('s1', 'p', 'g1', 'g2', 900, 'Transition survives', 1)",
                [],
            )
            .expect("sequence transition");
        connection
            .execute(
                "INSERT INTO listening_capsules (id, project_id, title, message, include_notes, created_at, updated_at) VALUES ('c1', 'p', 'Capsule survives', '', 1, 1, 1)",
                [],
            )
            .expect("capsule");
        for (position, track_id) in ["t1", "t3"].iter().enumerate() {
            connection
                .execute(
                    "INSERT INTO capsule_tracks (capsule_id, track_id, position, created_at) VALUES ('c1', ?1, ?2, 1)",
                    params![track_id, position as i64],
                )
                .expect("capsule track");
        }
        connection
            .execute(
                "INSERT INTO capsule_responses (id, capsule_id, track_id, moment_id, time_ms, state, text, created_at) VALUES ('cr1', 'c1', 't1', 'm1', 1250, 'keep', 'Response survives', 1)",
                [],
            )
            .expect("capsule response");
    }

    fn seed_v3_library(root: &Path) -> PathBuf {
        fs::create_dir_all(root.join("audio/p")).expect("audio directory");
        fs::create_dir_all(root.join("artwork/p")).expect("artwork directory");
        fs::write(root.join("audio/p/t1.wav"), b"legacy audio").expect("audio");
        fs::write(root.join("artwork/p/cover.png"), b"legacy artwork").expect("artwork");
        let database = root.join("opal.sqlite");
        let connection = open_database(&database).expect("database");
        connection
            .execute_batch(
                "
                CREATE TABLE projects (id TEXT PRIMARY KEY NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', artwork_ref TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
                CREATE TABLE tracks (id TEXT PRIMARY KEY NOT NULL, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, title TEXT NOT NULL, position INTEGER NOT NULL, duration_ms INTEGER NOT NULL DEFAULT 0, format TEXT NOT NULL, managed_file_ref TEXT NOT NULL, source_hash TEXT NOT NULL, created_at INTEGER NOT NULL, UNIQUE(project_id, position));
                CREATE TABLE notes (id TEXT PRIMARY KEY NOT NULL, project_id TEXT REFERENCES projects(id) ON DELETE CASCADE, track_id TEXT REFERENCES tracks(id) ON DELETE CASCADE, text TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL);
                CREATE TABLE cleanup_queue (id TEXT PRIMARY KEY NOT NULL, managed_path TEXT NOT NULL UNIQUE, queued_at INTEGER NOT NULL);
                INSERT INTO projects VALUES ('p', 'Legacy project', '', 'artwork/p/cover.png', 1, 2);
                INSERT INTO tracks VALUES ('t1', 'p', 'Legacy track', 0, 8000, 'WAV', 'audio/p/t1.wav', 'legacy-hash', 1);
                INSERT INTO notes VALUES ('n1', 'p', NULL, 'Legacy note', 1);
                PRAGMA user_version = 3;
                ",
            )
            .expect("v3 schema and fixture rows");
        database
    }

    #[test]
    fn database_migration_is_idempotent() {
        let directory = tempdir().expect("temporary database directory");
        let database = directory.path().join("opal.sqlite");
        initialise_database(&database).expect("first migration");
        initialise_database(&database).expect("second migration");
        assert_eq!(
            fs::read_dir(directory.path().join("backups"))
                .map(|entries| entries.count())
                .unwrap_or(0),
            0,
            "current schema startup must not create migration backups"
        );
        let connection = open_database(&database).expect("open migrated database");
        let version: i64 = connection
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .expect("version");
        assert_eq!(version, DATABASE_VERSION);
        connection.execute("INSERT INTO projects (id, title, created_at, updated_at) VALUES ('p', 'Project', 1, 1)", []).expect("project insert");
        connection.execute("INSERT INTO tracks (id, project_id, title, position, format, managed_file_ref, source_hash, created_at) VALUES ('t', 'p', 'Track', 0, 'WAV', 'audio/p/t.wav', 'hash', 1)", []).expect("track insert");
        let title: String = connection
            .query_row("SELECT title FROM tracks WHERE id = 't'", [], |row| {
                row.get(0)
            })
            .expect("track title");
        assert_eq!(title, "Track");
        let version: (Option<String>, String, i64) = connection
            .query_row(
                "SELECT group_id, version_name, is_current FROM tracks WHERE id = 't'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .expect("track version metadata");
        assert_eq!(version, (None, "Original".to_string(), 1));
        let group_count: i64 = connection
            .query_row(
                "SELECT COUNT(*) FROM track_groups WHERE project_id = 'p'",
                [],
                |row| row.get(0),
            )
            .expect("track group count");
        assert_eq!(group_count, 0);
        connection
            .execute(
                "INSERT INTO moments (id, track_id, lineage_id, time_ms, state, text, created_at, updated_at) VALUES ('m', 't', 'lineage', 1250, 'question', 'Check the vocal entrance', 3, 3)",
                [],
            )
            .expect("moment insert");
        let moment: (i64, String, String) = connection
            .query_row(
                "SELECT time_ms, state, text FROM moments WHERE id = 'm'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .expect("moment read");
        assert_eq!(
            moment,
            (
                1250,
                "question".to_string(),
                "Check the vocal entrance".to_string()
            )
        );
        let transition_table: String = connection
            .query_row(
                "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'sequence_transitions'",
                [],
                |row| row.get(0),
            )
            .expect("sequence transition table");
        assert_eq!(transition_table, "sequence_transitions");
        connection
            .execute(
                "INSERT INTO notes (id, project_id, text, updated_at) VALUES ('n', 'p', 'A note', 2)",
                [],
            )
            .expect("note insert");
        let note: String = connection
            .query_row("SELECT text FROM notes WHERE project_id = 'p'", [], |row| {
                row.get(0)
            })
            .expect("note text");
        assert_eq!(note, "A note");
    }

    #[test]
    fn newer_database_requires_compatible_opal_without_mutating_library() {
        let directory = tempdir().expect("temporary database directory");
        let database = directory.path().join("opal.sqlite");
        initialise_database(&database).expect("current schema");
        let connection = open_database(&database).expect("database");
        connection
            .execute(
                "INSERT INTO projects (id, title, created_at, updated_at) VALUES ('p', 'Keep me', 1, 1)",
                [],
            )
            .expect("project fixture");
        connection
            .pragma_update(None, "user_version", DATABASE_VERSION + 1)
            .expect("newer schema version");
        drop(connection);

        let error = initialise_database(&database).expect_err("newer schema is rejected");
        assert!(error.starts_with("COMPATIBILITY_REQUIRED:"));
        let unchanged = open_database(&database).expect("database remains readable");
        let version: i64 = unchanged
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .expect("future schema version remains");
        let title: String = unchanged
            .query_row("SELECT title FROM projects WHERE id = 'p'", [], |row| {
                row.get(0)
            })
            .expect("project remains");
        assert_eq!(version, DATABASE_VERSION + 1);
        assert_eq!(title, "Keep me");
        assert_eq!(
            fs::read_dir(directory.path().join("backups"))
                .map(|entries| entries.count())
                .unwrap_or(0),
            0
        );
    }

    #[test]
    fn provider_track_inputs_accept_only_supported_song_references() {
        let apple = AppleMusicTrackInput {
            project_id: "p".into(),
            catalog_id: "1234567890".into(),
            storefront: "us".into(),
            canonical_url: "https://music.apple.com/us/album/example/123?i=1234567890".into(),
            title: "Example song".into(),
            artist_name: "Example artist".into(),
            duration_ms: 180_000,
            artwork_url: Some("https://is1-ssl.mzstatic.com/image.jpg".into()),
        };
        assert!(validate_apple_music_track(&apple).is_ok());

        let mut invalid_apple = AppleMusicTrackInput {
            canonical_url: "https://music.apple.com.attacker.example/us/album/example/123?i=1234567890".into(),
            ..apple
        };
        assert!(validate_apple_music_track(&invalid_apple).is_err());
        invalid_apple.canonical_url = "http://music.apple.com/us/song/example/1234567890".into();
        assert!(validate_apple_music_track(&invalid_apple).is_err());

        let spotify = SpotifyTrackInput {
            project_id: "p".into(),
            track_id: "1234567890abcdefghijklm".into(),
            canonical_url: "https://open.spotify.com/track/1234567890abcdefghijklm".into(),
            title: "Example song".into(),
            artist: None,
        };
        assert!(validate_spotify_track(&spotify).is_ok());
        let invalid_spotify = SpotifyTrackInput {
            canonical_url: "https://open.spotify.com/album/1234567890abcdefghijklm".into(),
            ..spotify
        };
        assert!(validate_spotify_track(&invalid_spotify).is_err());
    }

    #[test]
    fn provider_identity_is_unique_per_project_and_reusable_across_projects() {
        let directory = tempdir().expect("temporary provider library");
        let database = directory.path().join("opal.sqlite");
        initialise_database(&database).expect("current schema");
        let connection = open_database(&database).expect("database");
        connection.execute("INSERT INTO projects (id, title, created_at, updated_at) VALUES ('p', 'Project', 1, 1), ('q', 'Other project', 1, 1)", []).expect("projects");
        connection.execute("INSERT INTO track_groups (id, project_id, title, position, created_at) VALUES ('pg1', 'p', 'Song', 0, 1), ('pg2', 'p', 'Retry', 1, 1), ('qg1', 'q', 'Song', 0, 1)", []).expect("track groups");
        let insert_provider_track = |track_id: &str, project_id: &str, group_id: &str, position: i64| {
            connection.execute(
                "INSERT INTO tracks (id, project_id, group_id, title, position, version_name, version_position, is_current, duration_ms, format, managed_file_ref, source_hash, created_at, source_kind, provider_track_id, provider_url)
                 VALUES (?1, ?2, ?3, 'Song', ?4, 'Original', 0, 1, 180000, 'SPOTIFY LINK', '', '', 1, 'spotifyLink', 'spotify-id', 'https://open.spotify.com/track/spotify-id')",
                params![track_id, project_id, group_id, position],
            )
        };
        insert_provider_track("p-track", "p", "pg1", 0).expect("first project link");
        assert!(insert_provider_track("p-retry", "p", "pg2", 1).is_err(), "provider identity cannot be duplicated within one project");
        insert_provider_track("q-track", "q", "qg1", 0).expect("same provider identity is allowed in another project");
        let count: i64 = connection.query_row("SELECT COUNT(*) FROM tracks WHERE source_kind = 'spotifyLink' AND provider_track_id = 'spotify-id'", [], |row| row.get(0)).expect("provider row count");
        assert_eq!(count, 2);
    }

    #[test]
    fn capsules_reject_provider_tracks_and_accept_local_audio() {
        let directory = tempdir().expect("temporary provider library");
        let roots = test_roots(directory.path());
        seed_full_library(&roots);
        let connection = open_database(&roots.db_path).expect("database");
        connection.execute(
            "INSERT INTO track_groups (id, project_id, title, position, created_at) VALUES ('provider-group', 'p', 'Streamed song', 9, 1)",
            [],
        ).expect("provider group");
        connection.execute(
            "INSERT INTO tracks (id, project_id, group_id, title, position, version_name, version_position, is_current, duration_ms, format, managed_file_ref, source_hash, created_at, source_kind, provider_track_id, provider_url)
             VALUES ('provider-track', 'p', 'provider-group', 'Streamed song', 9, 'Original', 0, 1, 180000, 'APPLE MUSIC', '', '', 1, 'appleMusic', '1234567890', 'https://music.apple.com/us/song/example/1234567890')",
            [],
        ).expect("provider track");
        let local_track_id: String = connection.query_row(
            "SELECT id FROM tracks WHERE project_id = 'p' AND source_kind = 'local' ORDER BY position LIMIT 1",
            [],
            |row| row.get(0),
        ).expect("local track id");

        assert!(capsule_local_group_id(&connection, "p", &local_track_id).is_ok());
        let error = capsule_local_group_id(&connection, "p", "provider-track").expect_err("providers are omitted from capsules");
        assert!(error.contains("locally stored audio"));
    }

    #[test]
    fn mixed_package_preview_counts_and_omits_provider_tracks() {
        let directory = tempdir().expect("temporary provider library");
        let roots = test_roots(directory.path());
        seed_full_library(&roots);
        let connection = open_database(&roots.db_path).expect("database");
        connection.execute(
            "INSERT INTO track_groups (id, project_id, title, position, created_at) VALUES ('g4', 'p', 'Reference', 2, 1)",
            [],
        ).expect("provider group");
        connection.execute(
            "INSERT INTO tracks (id, project_id, group_id, title, position, version_name, version_position, is_current, duration_ms, format, managed_file_ref, source_hash, created_at, source_kind, provider_track_id, provider_url)
             VALUES ('spotify-track', 'p', 'g4', 'Reference', 3, 'Original', 0, 1, 0, 'SPOTIFY LINK', '', '', 1, 'spotifyLink', 'spotify-id', 'https://open.spotify.com/track/spotify-id')",
            [],
        ).expect("provider track");
        drop(connection);

        let preview = serde_json::to_value(project_transfer::preview_project_package(&roots, "p").expect("mixed preview")).expect("preview JSON");
        assert_eq!(preview["songCount"].as_u64(), Some(2));
        assert_eq!(preview["mixCount"].as_u64(), Some(3));
        assert_eq!(preview["omittedTrackCount"].as_u64(), Some(1));
        assert_eq!(preview["omittedTrackTitles"], serde_json::json!(["Reference"]));

        let connection = open_database(&roots.db_path).expect("database");
        connection.execute("UPDATE tracks SET source_kind = 'appleMusic', provider_track_id = id WHERE project_id = 'p'", []).expect("provider-only fixture");
        drop(connection);
        let error = project_transfer::preview_project_package(&roots, "p").expect_err("provider-only package is blocked");
        assert!(error.contains("no local audio tracks"));
    }

    #[test]
    fn supported_migration_chains_keep_one_verified_pre_migration_backup() {
        for source_version in 3..=9 {
            let directory = tempdir().expect("temporary migration library");
            let database = if source_version == 3 {
                seed_v3_library(directory.path())
            } else {
                let roots = test_roots(directory.path());
                seed_full_library(&roots);
                let connection = open_database(&roots.db_path).expect("fixture database");
                connection.execute_batch("DROP TRIGGER bounce_note; DROP TRIGGER carry_passage;
                    DROP TABLE moment_passages; DROP TABLE comparison_settings;
                    DROP TABLE loudness_cache; DROP TABLE bounce_items; DROP TABLE review_passes;
                    ALTER TABLE tracks DROP COLUMN change_note; ALTER TABLE projects DROP COLUMN artist; ALTER TABLE track_groups DROP COLUMN artist;").expect("remove Alpha 6 additions from older fixture");
                if source_version < 9 {
                    connection
                        .execute_batch("ALTER TABLE tracks DROP COLUMN original_file_name;")
                        .expect("remove filename from pre-v9 fixture");
                }
                if source_version < 8 {
                    connection
                        .execute_batch("ALTER TABLE tracks DROP COLUMN file_created_at; ALTER TABLE tracks DROP COLUMN file_modified_at;")
                        .expect("remove file dates from pre-v8 fixture");
                }
                if source_version < 10 {
                    connection
                        .execute_batch(
                            "DROP INDEX tracks_provider_identity;
                             ALTER TABLE tracks DROP COLUMN provider_artwork_url;
                             ALTER TABLE tracks DROP COLUMN provider_artist_name;
                             ALTER TABLE tracks DROP COLUMN provider_storefront;
                             ALTER TABLE tracks DROP COLUMN provider_url;
                             ALTER TABLE tracks DROP COLUMN provider_track_id;
                             ALTER TABLE tracks DROP COLUMN source_kind;",
                        )
                        .expect("remove track source columns from pre-v10 fixture");
                }
                match source_version {
                    4 => connection
                        .execute_batch(
                            "DROP TABLE capsule_responses; DROP TABLE capsule_tracks; DROP TABLE listening_capsules; DROP TABLE sequence_transitions; DROP TABLE moments;",
                        )
                        .expect("downgrade fixture to v4"),
                    5 => connection
                        .execute_batch(
                            "DROP TABLE capsule_responses; DROP TABLE capsule_tracks; DROP TABLE listening_capsules; DROP TABLE sequence_transitions;",
                        )
                        .expect("downgrade fixture to v5"),
                    6 => connection
                        .execute_batch(
                            "DROP TABLE capsule_responses; DROP TABLE capsule_tracks; DROP TABLE listening_capsules;",
                        )
                        .expect("downgrade fixture to v6"),
                    7 | 8 | 9 => (),
                    _ => unreachable!(),
                }
                connection
                    .pragma_update(None, "user_version", source_version)
                    .expect("source schema version");
                drop(connection);
                roots.db_path
            };

            initialise_database(&database).expect("supported migration chain");
            let migrated = open_database(&database).expect("migrated database");
            let version: i64 = migrated
                .query_row("PRAGMA user_version", [], |row| row.get(0))
                .expect("migrated version");
            assert_eq!(version, DATABASE_VERSION);
            database_integrity(&migrated).expect("migrated integrity");
            let project_note: String = migrated
                .query_row("SELECT text FROM notes WHERE project_id = 'p'", [], |row| {
                    row.get(0)
                })
                .expect("project note preserved");
            assert_eq!(
                project_note,
                if source_version == 3 {
                    "Legacy note"
                } else {
                    "Project note survives"
                }
            );
            let track_count: i64 = migrated
                .query_row(
                    "SELECT COUNT(*) FROM tracks WHERE project_id = 'p'",
                    [],
                    |row| row.get(0),
                )
                .expect("track count");
            assert_eq!(track_count, if source_version == 3 { 1 } else { 3 });
            let local_source_count: i64 = migrated
                .query_row("SELECT COUNT(*) FROM tracks WHERE source_kind = 'local'", [], |row| row.get(0))
                .expect("legacy tracks default to local source");
            assert_eq!(local_source_count, track_count);
            if source_version >= 4 {
                let versions: i64 = migrated
                    .query_row(
                        "SELECT COUNT(*) FROM tracks WHERE version_name = 'Warm Mix'",
                        [],
                        |row| row.get(0),
                    )
                    .expect("version count");
                assert_eq!(
                    versions, 1,
                    "version rows survive v{source_version} migration"
                );
            }
            let moments: i64 = migrated
                .query_row("SELECT COUNT(*) FROM moments", [], |row| row.get(0))
                .expect("moment count");
            assert_eq!(moments, if source_version >= 5 { 1 } else { 0 });
            let transitions: i64 = migrated
                .query_row("SELECT COUNT(*) FROM sequence_transitions", [], |row| {
                    row.get(0)
                })
                .expect("transition count");
            assert_eq!(transitions, if source_version >= 6 { 1 } else { 0 });
            let capsules: i64 = migrated
                .query_row("SELECT COUNT(*) FROM listening_capsules", [], |row| {
                    row.get(0)
                })
                .expect("capsule count");
            assert_eq!(
                capsules,
                if source_version >= 7 { 1 } else { 0 },
                "capsule count after v{source_version} migration"
            );
            drop(migrated);

            let backup_entries = fs::read_dir(directory.path().join("backups"))
                .expect("migration backup folder")
                .collect::<Result<Vec<_>, _>>()
                .expect("backup entries");
            assert_eq!(
                backup_entries.len(),
                1,
                "one backup for the v{source_version} chain"
            );
            let backup = open_database(&backup_entries[0].path()).expect("pre-migration backup");
            database_integrity(&backup).expect("backup integrity");
            let backup_version: i64 = backup
                .query_row("PRAGMA user_version", [], |row| row.get(0))
                .expect("backup version");
            assert_eq!(backup_version, source_version);
        }
    }

    #[test]
    fn file_hash_is_stable_and_duration_is_readable() {
        let directory = tempdir().expect("temporary file directory");
        let first = directory.path().join("space name — one.wav");
        let second = directory.path().join("unicode-é.wav");
        fs::write(&first, b"OPAL audio bytes").expect("first file");
        fs::write(&second, b"OPAL audio bytes").expect("second file");
        assert_eq!(
            hash_file(&first).expect("first hash"),
            hash_file(&second).expect("second hash")
        );
        assert_eq!(format_track_duration(185_000), "3:05");
        assert_eq!(fallback_title(&first), "space name — one");
    }

    #[test]
    fn notes_persist_for_project_and_track_contexts() {
        let directory = tempdir().expect("temporary database directory");
        let database = directory.path().join("opal.sqlite");
        initialise_database(&database).expect("migration");
        let roots = StorageRoots {
            root: directory.path().to_path_buf(),
            db_path: database.clone(),
            audio_dir: directory.path().join("audio"),
            artwork_dir: directory.path().join("artwork"),
            staging_dir: directory.path().join(".staging"),
        };
        let connection = open_database(&database).expect("database");
        connection
            .execute(
                "INSERT INTO projects (id, title, created_at, updated_at) VALUES ('p', 'Project', 1, 1)",
                [],
            )
            .expect("project insert");
        connection
            .execute(
                "INSERT INTO tracks (id, project_id, title, position, format, managed_file_ref, source_hash, created_at) VALUES ('t', 'p', 'Track', 0, 'WAV', 'audio/p/t.wav', 'hash', 1)",
                [],
            )
            .expect("track insert");
        connection
            .execute(
                "INSERT INTO notes (id, project_id, text, updated_at) VALUES ('pn', 'p', 'Project thought', 2)",
                [],
            )
            .expect("project note insert");
        connection
            .execute(
                "INSERT INTO notes (id, track_id, text, updated_at) VALUES ('tn', 't', 'Track thought', 3)",
                [],
            )
            .expect("track note insert");
        let project = load_project(&connection, &roots, "p").expect("load project");
        assert_eq!(
            project.project_note.expect("project note").text,
            "Project thought"
        );
        assert_eq!(
            project.tracks[0].note.as_ref().expect("track note").text,
            "Track thought"
        );
    }

    #[test]
    fn managed_audio_stays_until_the_last_reference_is_removed() {
        let directory = tempdir().expect("temporary database directory");
        let database = directory.path().join("opal.sqlite");
        initialise_database(&database).expect("migration");
        let roots = StorageRoots {
            root: directory.path().to_path_buf(),
            db_path: database.clone(),
            audio_dir: directory.path().join("audio"),
            artwork_dir: directory.path().join("artwork"),
            staging_dir: directory.path().join(".staging"),
        };
        let managed_file_ref = "audio/p/shared.wav";
        let managed_path = roots.root.join(managed_file_ref);
        fs::create_dir_all(managed_path.parent().expect("managed folder")).expect("audio folder");
        fs::write(&managed_path, b"managed audio").expect("managed file");
        let connection = open_database(&database).expect("database");
        connection
            .execute(
                "INSERT INTO projects (id, title, created_at, updated_at) VALUES ('p', 'Project', 1, 1)",
                [],
            )
            .expect("project insert");
        for (id, position) in [("one", 0), ("two", 1)] {
            connection
                .execute(
                    "INSERT INTO tracks (id, project_id, title, position, format, managed_file_ref, source_hash, created_at) VALUES (?1, 'p', ?1, ?2, 'WAV', ?3, ?1, 1)",
                    params![id, position, managed_file_ref],
                )
                .expect("track insert");
        }
        connection
            .execute("DELETE FROM tracks WHERE id = 'one'", [])
            .expect("first delete");
        remove_managed_file_if_unreferenced(&connection, &roots, managed_file_ref)
            .expect("first cleanup");
        assert!(managed_path.is_file());
        connection
            .execute("DELETE FROM tracks WHERE id = 'two'", [])
            .expect("second delete");
        remove_managed_file_if_unreferenced(&connection, &roots, managed_file_ref)
            .expect("second cleanup");
        assert!(!managed_path.exists());
    }

    #[test]
    fn v2_migration_creates_a_recoverable_backup_and_cleanup_queue() {
        let directory = tempdir().expect("temporary migration directory");
        let database = directory.path().join("opal.sqlite");
        let connection = open_database(&database).expect("database");
        connection
            .execute_batch(
                "
                CREATE TABLE projects (id TEXT PRIMARY KEY NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', artwork_ref TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
                CREATE TABLE tracks (id TEXT PRIMARY KEY NOT NULL, project_id TEXT NOT NULL, title TEXT NOT NULL, position INTEGER NOT NULL, duration_ms INTEGER NOT NULL DEFAULT 0, format TEXT NOT NULL, managed_file_ref TEXT NOT NULL, source_hash TEXT NOT NULL, created_at INTEGER NOT NULL);
                CREATE TABLE notes (id TEXT PRIMARY KEY NOT NULL, project_id TEXT, track_id TEXT, text TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL);
                PRAGMA user_version = 2;
                ",
            )
            .expect("v2 schema");
        drop(connection);

        initialise_database(&database).expect("v2 migration");
        let migrated = open_database(&database).expect("migrated database");
        let version: i64 = migrated
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .expect("version");
        assert_eq!(version, DATABASE_VERSION);
        let cleanup_table: String = migrated
            .query_row(
                "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'cleanup_queue'",
                [],
                |row| row.get(0),
            )
            .expect("cleanup queue");
        assert_eq!(cleanup_table, "cleanup_queue");
        assert_eq!(
            fs::read_dir(directory.path().join("backups"))
                .expect("backups")
                .count(),
            1
        );
    }

    #[test]
    fn sequence_transitions_load_with_their_project() {
        let directory = tempdir().expect("temporary sequence directory");
        let database = directory.path().join("opal.sqlite");
        initialise_database(&database).expect("migration");
        let roots = StorageRoots {
            root: directory.path().to_path_buf(),
            db_path: database.clone(),
            audio_dir: directory.path().join("audio"),
            artwork_dir: directory.path().join("artwork"),
            staging_dir: directory.path().join(".staging"),
        };
        let connection = open_database(&database).expect("database");
        connection
            .execute(
                "INSERT INTO projects (id, title, created_at, updated_at) VALUES ('p', 'Sequence', 1, 1)",
                [],
            )
            .expect("project insert");
        for (id, title, position) in [("g1", "Intro", 0), ("g2", "Resolve", 1)] {
            connection
                .execute(
                    "INSERT INTO track_groups (id, project_id, title, position, created_at) VALUES (?1, 'p', ?2, ?3, 1)",
                    params![id, title, position],
                )
                .expect("track group insert");
        }
        for (id, group_id, title, position) in
            [("t1", "g1", "Intro", 0), ("t2", "g2", "Resolve", 1)]
        {
            connection
                .execute(
                    "INSERT INTO tracks (id, project_id, group_id, title, position, version_name, version_position, is_current, format, managed_file_ref, source_hash, created_at) VALUES (?1, 'p', ?2, ?3, ?4, 'Original', 0, 1, 'WAV', ?5, ?1, 1)",
                    params![id, group_id, title, position, format!("audio/p/{id}.wav")],
                )
                .expect("track insert");
        }
        connection
            .execute(
                "INSERT INTO sequence_transitions (id, project_id, from_group_id, to_group_id, gap_ms, note, updated_at) VALUES ('transition', 'p', 'g1', 'g2', 1800, 'Let the reverb breathe', 2)",
                [],
            )
            .expect("transition insert");

        let project = load_project(&connection, &roots, "p").expect("load project");
        assert_eq!(project.transitions.len(), 1);
        assert_eq!(project.transitions[0].from_group_id, "g1");
        assert_eq!(project.transitions[0].to_group_id, "g2");
        assert_eq!(project.transitions[0].gap_ms, 1800);
        assert_eq!(project.transitions[0].note, "Let the reverb breathe");
    }

    #[test]
    fn unresolved_moments_are_carried_to_the_next_version_with_lineage() {
        let directory = tempdir().expect("temporary moments directory");
        let database = directory.path().join("opal.sqlite");
        initialise_database(&database).expect("migration");
        let connection = open_database(&database).expect("database");
        connection
            .execute(
                "INSERT INTO projects (id, title, created_at, updated_at) VALUES ('p', 'Project', 1, 1)",
                [],
            )
            .expect("project insert");
        connection
            .execute(
                "INSERT INTO tracks (id, project_id, title, position, version_name, version_position, is_current, format, managed_file_ref, source_hash, created_at) VALUES ('source', 'p', 'Track', 0, 'Original', 0, 0, 'WAV', 'audio/p/source.wav', 'source-hash', 1)",
                [],
            )
            .expect("source track insert");
        connection
            .execute(
                "INSERT INTO tracks (id, project_id, title, position, version_name, version_position, is_current, format, managed_file_ref, source_hash, created_at) VALUES ('target', 'p', 'Track', 1, 'Bounce 2', 1, 1, 'WAV', 'audio/p/target.wav', 'target-hash', 1)",
                [],
            )
            .expect("target track insert");
        connection
            .execute(
                "INSERT INTO moments (id, track_id, lineage_id, time_ms, state, text, is_resolved, created_at, updated_at) VALUES ('open', 'source', 'lineage-open', 1850, 'change', 'Tighten the snare', 0, 2, 2)",
                [],
            )
            .expect("open moment insert");
        connection
            .execute(
                "INSERT INTO moments (id, track_id, lineage_id, time_ms, state, text, is_resolved, created_at, updated_at) VALUES ('resolved', 'source', 'lineage-resolved', 4200, 'keep', 'Approved texture', 1, 2, 2)",
                [],
            )
            .expect("resolved moment insert");

        carry_unresolved_moments(&connection, "source", "target").expect("carry moments");

        let carried: (String, i64, String, String, i64, Option<String>) = connection
            .query_row(
                "SELECT lineage_id, time_ms, state, text, is_resolved, parent_id FROM moments WHERE track_id = 'target'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?, row.get(5)?)),
            )
            .expect("carried moment");
        assert_eq!(
            carried,
            (
                "lineage-open".to_string(),
                1850,
                "change".to_string(),
                "Tighten the snare".to_string(),
                0,
                Some("open".to_string())
            )
        );
        let carried_count: i64 = connection
            .query_row(
                "SELECT COUNT(*) FROM moments WHERE track_id = 'target'",
                [],
                |row| row.get(0),
            )
            .expect("carried moment count");
        assert_eq!(carried_count, 1);
    }

    #[test]
    fn project_without_artwork_is_deletable_and_returns_an_empty_artwork_ref() {
        let directory = tempdir().expect("temporary no-artwork directory");
        let database = directory.path().join("opal.sqlite");
        initialise_database(&database).expect("migration");
        let connection = open_database(&database).expect("database");
        connection
            .execute(
                "INSERT INTO projects (id, title, created_at, updated_at) VALUES ('p', 'No artwork', 1, 1)",
                [],
            )
            .expect("project insert");

        assert_eq!(
            project_artwork_ref(&connection, "p").expect("artwork lookup"),
            Some(None)
        );
        assert_eq!(
            project_artwork_ref(&connection, "missing").expect("missing lookup"),
            None
        );
    }

    #[test]
    fn startup_recovery_removes_abandoned_staging_and_keeps_completed_audio() {
        let directory = tempdir().expect("temporary staging directory");
        let roots = StorageRoots {
            root: directory.path().to_path_buf(),
            db_path: directory.path().join("opal.sqlite"),
            audio_dir: directory.path().join("audio"),
            artwork_dir: directory.path().join("artwork"),
            staging_dir: directory.path().join(".staging"),
        };
        let completed = roots.audio_dir.join("project/completed.wav");
        let abandoned = roots.staging_dir.join("audio-interrupted/partial.wav");
        fs::create_dir_all(completed.parent().expect("audio parent")).expect("audio folder");
        fs::create_dir_all(abandoned.parent().expect("staging parent")).expect("staging folder");
        fs::write(&completed, b"committed audio").expect("completed file");
        fs::write(&abandoned, b"partial audio").expect("partial file");

        initialise_storage(&roots).expect("startup recovery");

        assert!(completed.is_file());
        assert!(!abandoned.exists());
        assert!(roots.staging_dir.is_dir());
    }

    #[test]
    fn pending_cleanup_removes_only_unreferenced_managed_files() {
        let directory = tempdir().expect("temporary cleanup directory");
        let database = directory.path().join("opal.sqlite");
        initialise_database(&database).expect("migration");
        let roots = StorageRoots {
            root: directory.path().to_path_buf(),
            db_path: database.clone(),
            audio_dir: directory.path().join("audio"),
            artwork_dir: directory.path().join("artwork"),
            staging_dir: directory.path().join(".staging"),
        };
        let managed_file = roots.audio_dir.join("p/orphan.wav");
        fs::create_dir_all(managed_file.parent().expect("audio folder")).expect("audio folder");
        fs::write(&managed_file, b"orphan").expect("managed file");
        let connection = open_database(&database).expect("database");
        queue_managed_cleanup(&connection, "audio/p/orphan.wav").expect("queue cleanup");
        drop(connection);
        retry_pending_cleanup(&roots).expect("retry cleanup");
        assert!(!managed_file.exists());
    }

    #[test]
    fn imports_are_serialized_per_project() {
        let state = ImportState::default();
        let guard = state.begin("project").expect("first import");
        assert!(state.begin("project").is_err());
        drop(guard);
        assert!(state.begin("project").is_ok());
    }

    #[test]
    fn backup_manifest_must_match_the_database() {
        let directory = tempdir().expect("temporary backup directory");
        let database = directory.path().join("opal.sqlite");
        initialise_database(&database).expect("migration");
        let backup = directory.path().join("backup");
        fs::create_dir_all(backup.join("audio")).expect("audio folder");
        fs::create_dir_all(backup.join("artwork")).expect("artwork folder");
        fs::copy(&database, backup.join("opal.sqlite")).expect("database copy");
        let manifest = BackupManifest {
            format_version: 1,
            app_version: APP_VERSION.to_string(),
            exported_at: 1,
            database: "opal.sqlite".to_string(),
            audio_directory: "audio".to_string(),
            artwork_directory: "artwork".to_string(),
            project_count: 0,
            track_count: 0,
            assets: Vec::new(),
        };
        fs::write(
            backup.join("manifest.json"),
            serde_json::to_vec(&manifest).expect("manifest json"),
        )
        .expect("manifest");
        validate_backup(&backup).expect("valid backup");
        let invalid_manifest = BackupManifest {
            project_count: 1,
            ..manifest
        };
        fs::write(
            backup.join("manifest.json"),
            serde_json::to_vec(&invalid_manifest).expect("manifest json"),
        )
        .expect("manifest");
        assert!(validate_backup(&backup).is_err());
    }

    #[test]
    fn backup_rejects_project_ids_that_cannot_name_managed_storage() {
        let directory = tempdir().expect("temporary backup directory");
        let backup = directory.path().join("backup");
        fs::create_dir_all(backup.join("audio")).expect("audio folder");
        fs::create_dir_all(backup.join("artwork")).expect("artwork folder");
        let database = backup.join("opal.sqlite");
        initialise_database(&database).expect("migration");
        let connection = open_database(&database).expect("database");
        connection
            .execute(
                "INSERT INTO projects (id, title, created_at, updated_at) VALUES (?1, 'Traversal', 1, 1)",
                params!["../outside"],
            )
            .expect("malicious project fixture");
        drop(connection);
        let manifest = BackupManifest {
            format_version: 1,
            app_version: APP_VERSION.to_string(),
            exported_at: 1,
            database: "opal.sqlite".to_string(),
            audio_directory: "audio".to_string(),
            artwork_directory: "artwork".to_string(),
            project_count: 1,
            track_count: 0,
            assets: Vec::new(),
        };
        fs::write(
            backup.join("manifest.json"),
            serde_json::to_vec(&manifest).expect("manifest json"),
        )
        .expect("manifest");

        assert!(validate_backup(&backup).is_err());
    }

    #[test]
    fn verified_backup_hashes_assets_and_rejects_missing_or_changed_files() {
        let library = tempdir().expect("temporary source library");
        let roots = test_roots(library.path());
        seed_full_library(&roots);
        let destination = tempdir().expect("backup destination");
        let backup_path =
            create_verified_backup(&roots, destination.path()).expect("verified backup");
        let manifest = validate_backup(&backup_path).expect("backup validates");
        assert_eq!(manifest.assets.len(), 4);
        let audio_path = backup_path.join("audio/p/t1.wav");
        fs::write(&audio_path, b"changed backup audio").expect("alter backup audio");
        assert!(validate_backup(&backup_path).is_err());
        fs::write(&audio_path, b"fixture audio t1").expect("restore audio bytes");
        fs::remove_file(backup_path.join("artwork/p/cover.png"))
            .expect("remove referenced artwork");
        assert!(validate_backup(&backup_path).is_err());
    }

    #[test]
    fn backup_destinations_cannot_be_nested_in_managed_storage() {
        let live = tempdir().expect("temporary live library");
        let roots = test_roots(live.path());
        fs::create_dir_all(&roots.root.join("backups/export-here"))
            .expect("nested destination folder");
        let error = canonical_backup_destination(&roots, &roots.root.join("backups/export-here"))
            .expect_err("nested backup destinations are rejected");
        assert!(error.contains("outside OPAL managed storage"));

        let external = tempdir().expect("external destination");
        assert_eq!(
            canonical_backup_destination(&roots, external.path()).expect("external path accepted"),
            external
                .path()
                .canonicalize()
                .expect("canonical destination")
        );
    }

    #[test]
    fn invalid_backup_and_missing_assets_never_change_the_live_library() {
        let live = tempdir().expect("temporary live library");
        let roots = test_roots(live.path());
        seed_full_library(&roots);
        let backup_root = tempdir().expect("temporary backup folder");
        let valid_backup = create_verified_backup(&roots, backup_root.path()).expect("backup");
        let missing_asset = tempdir().expect("corrupt backup folder");
        copy_directory(
            &valid_backup.join("audio"),
            &missing_asset.path().join("audio"),
        )
        .expect("copy audio");
        copy_directory(
            &valid_backup.join("artwork"),
            &missing_asset.path().join("artwork"),
        )
        .expect("copy artwork");
        fs::copy(
            valid_backup.join("opal.sqlite"),
            missing_asset.path().join("opal.sqlite"),
        )
        .expect("copy database");
        fs::copy(
            valid_backup.join("manifest.json"),
            missing_asset.path().join("manifest.json"),
        )
        .expect("copy manifest");
        fs::remove_file(missing_asset.path().join("audio/p/t1.wav"))
            .expect("remove referenced audio");

        assert!(restore_verified_backup(&roots, missing_asset.path(), None).is_err());
        let connection = open_database(&roots.db_path).expect("unchanged live database");
        let title: String = connection
            .query_row("SELECT title FROM projects WHERE id = 'p'", [], |row| {
                row.get(0)
            })
            .expect("live project remains");
        assert_eq!(title, "Fixture Project");
        assert_eq!(
            fs::read(roots.audio_dir.join("p/t1.wav")).expect("live audio"),
            b"fixture audio t1"
        );
        assert_eq!(
            fs::read_dir(roots.root.join("backups"))
                .map(|entries| entries.count())
                .unwrap_or(0),
            0
        );
    }

    #[test]
    fn injected_backup_copy_failures_never_finalize_a_partial_export() {
        let live = tempdir().expect("temporary live library");
        let roots = test_roots(live.path());
        seed_full_library(&roots);
        let destination = tempdir().expect("temporary export destination");

        for failure in [
            BackupFailurePoint::BeforeAudioCopy,
            BackupFailurePoint::AfterAudioCopy,
        ] {
            assert!(
                create_verified_backup_with_failure(&roots, destination.path(), Some(failure),)
                    .is_err()
            );
            assert_eq!(
                fs::read_dir(destination.path())
                    .expect("export folder")
                    .count(),
                0,
                "failed export must remove its incomplete staging directory"
            );
        }

        let connection = open_database(&roots.db_path).expect("live database remains");
        database_integrity(&connection).expect("live database integrity");
        let title: String = connection
            .query_row("SELECT title FROM projects WHERE id = 'p'", [], |row| {
                row.get(0)
            })
            .expect("live project remains");
        assert_eq!(title, "Fixture Project");
        assert_eq!(
            fs::read(roots.audio_dir.join("p/t1.wav")).expect("live audio remains"),
            b"fixture audio t1"
        );
    }

    #[test]
    fn restore_copy_failures_before_and_after_prebackup_leave_live_library_recoverable() {
        let source = tempdir().expect("source library");
        let source_roots = test_roots(source.path());
        seed_full_library(&source_roots);
        let destination = tempdir().expect("source backup destination");
        let backup =
            create_verified_backup(&source_roots, destination.path()).expect("source backup");

        let live = tempdir().expect("live library");
        let live_roots = test_roots(live.path());
        seed_full_library(&live_roots);
        for (failure, expected_prebackups) in [
            (RestoreFailurePoint::DuringStagingCopy, 0),
            (RestoreFailurePoint::AfterPreRestoreBackup, 1),
        ] {
            assert!(restore_verified_backup(&live_roots, &backup, Some(failure)).is_err());
            let connection = open_database(&live_roots.db_path).expect("live database remains");
            database_integrity(&connection).expect("live database integrity");
            let title: String = connection
                .query_row("SELECT title FROM projects WHERE id = 'p'", [], |row| {
                    row.get(0)
                })
                .expect("live project remains");
            assert_eq!(title, "Fixture Project");
            assert_eq!(
                fs::read(live_roots.audio_dir.join("p/t1.wav")).expect("live audio remains"),
                b"fixture audio t1"
            );
            assert!(!live_roots.root.join(".restore-journal.json").exists());
            assert_eq!(
                fs::read_dir(live_roots.root.join("backups"))
                    .map(|entries| entries.count())
                    .unwrap_or(0),
                expected_prebackups
            );
        }
    }

    #[test]
    fn failed_import_copy_and_database_commit_leave_library_unchanged() {
        let live = tempdir().expect("temporary live library");
        let roots = test_roots(live.path());
        seed_full_library(&roots);
        let source_directory = tempdir().expect("source audio folder");
        let source = source_directory.path().join("new-version.wav");
        fs::write(&source, b"new imported audio").expect("source audio");
        fs::create_dir_all(&roots.staging_dir).expect("staging folder");
        let mut connection = open_database(&roots.db_path).expect("database");
        let before_tracks: i64 = connection
            .query_row("SELECT COUNT(*) FROM tracks", [], |row| row.get(0))
            .expect("track count");
        let before_groups: i64 = connection
            .query_row("SELECT COUNT(*) FROM track_groups", [], |row| row.get(0))
            .expect("group count");

        let rejected_stage = roots.staging_dir.join("rejected.wav");
        assert!(copy_import_to_staging(
            &source,
            &rejected_stage,
            Some(ImportFailurePoint::DuringStagingCopy),
        )
        .is_err());
        assert!(!rejected_stage.exists());

        for failure in [
            ImportFailurePoint::AfterGroupCreated,
            ImportFailurePoint::AfterTrackInserted,
        ] {
            let track_id = Uuid::new_v4().to_string();
            let staged = roots.staging_dir.join(format!("{track_id}.wav"));
            copy_import_to_staging(&source, &staged, None).expect("stage import source");
            let managed_ref = format!("audio/p/{track_id}.wav");
            let managed_path = roots.root.join(&managed_ref);
            let track = TrackDto {
            artist: String::new(),
                id: track_id.clone(),
                project_id: "p".to_string(),
                group_id: track_id.clone(),
                title: "New version".to_string(),
                source_title: "New version".to_string(),
                position: 3,
                version_name: "Original".to_string(),
                version_position: 0,
                is_current: true,
                version_count: 1,
                duration_ms: 1000,
                duration: "0:01".to_string(),
                format: "WAV".to_string(),
                source: TrackSource::Local,
                managed_file_ref: managed_ref,
                managed_file_path: Some(managed_path.to_string_lossy().into_owned()),
                group_created_at: 1,
                group_updated_at: 1,
                file_created_at: None,
                file_modified_at: None,
                original_file_name: Some("Original bounce.wav".to_string()),
                note: None,
                moments: Vec::new(),
            };
            assert!(commit_imported_track(
                &mut connection,
                &staged,
                &managed_path,
                Some((track_id.as_str(), "New version", 2)),
                &track,
                3,
                "new-audio-hash",
                None,
                Some(failure),
            )
            .is_err());
            assert!(!managed_path.exists());
            assert!(!staged.exists());
            let track_count: i64 = connection
                .query_row("SELECT COUNT(*) FROM tracks", [], |row| row.get(0))
                .expect("track count after failed import");
            let group_count: i64 = connection
                .query_row("SELECT COUNT(*) FROM track_groups", [], |row| row.get(0))
                .expect("group count after failed import");
            assert_eq!(track_count, before_tracks);
            assert_eq!(group_count, before_groups);
        }
        assert_eq!(
            fs::read(&source).expect("original source preserved"),
            b"new imported audio"
        );
        assert_eq!(
            fs::read(roots.audio_dir.join("p/t1.wav")).expect("existing managed audio"),
            b"fixture audio t1"
        );
    }

    #[test]
    fn capsule_summaries_expose_password_expiry_and_missing_selected_versions() {
        let live = tempdir().expect("temporary library");
        let roots = test_roots(live.path());
        seed_full_library(&roots);
        let connection = open_database(&roots.db_path).expect("database");
        connection
            .execute(
                "UPDATE listening_capsules SET password_hash = ?1, expires_at = ?2 WHERE id = 'c1'",
                params![capsule_password_hash("c1", "local-only"), now_ms() - 1],
            )
            .expect("protect and expire capsule");
        connection
            .execute_batch("PRAGMA foreign_keys = OFF;")
            .expect("disable fixture constraints");
        connection
            .execute(
                "INSERT INTO capsule_tracks (capsule_id, track_id, position, created_at) VALUES ('c1', 'missing-track', 2, 1)",
                [],
            )
            .expect("simulate a capsule with a missing selected version");

        let summaries = list_capsule_summaries(&connection, "p").expect("capsule summaries");

        assert_eq!(summaries.len(), 1);
        assert_eq!(summaries[0].id, "c1");
        assert_eq!(summaries[0].track_count, 3);
        assert_eq!(summaries[0].missing_version_count, 1);
        assert!(summaries[0].has_password);
        assert!(summaries[0].is_expired);
    }

    #[test]
    fn deleting_active_versions_selects_next_then_wraps_and_keeps_last_version() {
        let live = tempdir().expect("temporary library");
        let roots = test_roots(live.path());
        seed_full_library(&roots);
        let mut connection = open_database(&roots.db_path).expect("database");
        let project = load_project(&connection, &roots, "p").expect("project");
        let group_id = project.tracks[0].group_id.clone();
        let mut versions: Vec<_> = project.tracks.iter().filter(|track| track.group_id == group_id).collect();
        versions.sort_by_key(|track| track.version_position);
        assert_eq!(versions.len(), 2);
        let first_id = versions[0].id.clone();
        let middle_id = versions[1].id.clone();
        connection.execute(
            "INSERT INTO tracks (id, project_id, group_id, title, position, version_name, version_position, is_current, duration_ms, format, managed_file_ref, source_hash, created_at)
             SELECT 'next-version', project_id, group_id, title, 99, 'Next', 2, 0, duration_ms, format, 'audio/p/next.wav', 'next-hash', created_at FROM tracks WHERE id = ?1",
            params![first_id],
        ).expect("third version");
        promote_track_version_inner(&mut connection, "p", &middle_id).expect("activate middle");
        let updated = delete_track_version_inner(&mut connection, &roots, "p", &middle_id).expect("delete active middle");
        let active: Vec<_> = updated.tracks.iter().filter(|track| track.group_id == group_id && track.is_current).collect();
        assert_eq!(active.len(), 1);
        assert_eq!(active[0].id, "next-version");
        let updated = delete_track_version_inner(&mut connection, &roots, "p", "next-version").expect("delete active last in order");
        let active: Vec<_> = updated.tracks.iter().filter(|track| track.group_id == group_id && track.is_current).collect();
        assert_eq!(active.len(), 1);
        assert_eq!(active[0].id, first_id);
        assert!(delete_track_version_inner(&mut connection, &roots, "p", &first_id).is_err());
        let reloaded = load_project(&connection, &roots, "p").expect("reload");
        assert!(reloaded.tracks.iter().any(|track| track.id == first_id && track.is_current));
    }

    #[test]
    fn deleting_a_version_removes_its_capsule_and_responses_and_reports_the_impact() {
        let live = tempdir().expect("temporary live library");
        let roots = test_roots(live.path());
        seed_full_library(&roots);
        let mut connection = open_database(&roots.db_path).expect("database");
        assert_eq!(
            capsule_deletion_impact(&connection, "p", Some("t1"), false).expect("version impact"),
            DeletionImpact {
                affected_capsules: 1,
                affected_responses: 1,
            }
        );
        let transaction = connection.transaction().expect("deletion transaction");
        delete_capsules_referencing_track(&transaction, "t1").expect("delete affected Capsule");
        transaction
            .execute("DELETE FROM tracks WHERE id = 't1'", [])
            .expect("delete version");
        transaction.commit().expect("commit version deletion");
        let capsule_count: i64 = connection
            .query_row("SELECT COUNT(*) FROM listening_capsules", [], |row| {
                row.get(0)
            })
            .expect("capsule count");
        let response_count: i64 = connection
            .query_row("SELECT COUNT(*) FROM capsule_responses", [], |row| {
                row.get(0)
            })
            .expect("response count");
        let remaining_versions: i64 = connection
            .query_row(
                "SELECT COUNT(*) FROM tracks WHERE id IN ('t2', 't3')",
                [],
                |row| row.get(0),
            )
            .expect("unrelated tracks remain");
        assert_eq!(capsule_count, 0);
        assert_eq!(response_count, 0);
        assert_eq!(remaining_versions, 2);
    }

    #[test]
    fn deleting_a_project_reports_and_cascades_all_capsules_and_responses() {
        let live = tempdir().expect("temporary live library");
        let roots = test_roots(live.path());
        seed_full_library(&roots);
        let connection = open_database(&roots.db_path).expect("database");
        assert_eq!(
            capsule_deletion_impact(&connection, "p", None, false).expect("project impact"),
            DeletionImpact {
                affected_capsules: 1,
                affected_responses: 1,
            }
        );
        connection
            .execute("DELETE FROM projects WHERE id = 'p'", [])
            .expect("delete project and cascade Capsule data");
        let capsule_count: i64 = connection
            .query_row("SELECT COUNT(*) FROM listening_capsules", [], |row| {
                row.get(0)
            })
            .expect("capsule count");
        let response_count: i64 = connection
            .query_row("SELECT COUNT(*) FROM capsule_responses", [], |row| {
                row.get(0)
            })
            .expect("response count");
        assert_eq!(capsule_count, 0);
        assert_eq!(response_count, 0);
    }

    #[test]
    fn restore_failure_after_prebackup_restores_database_and_managed_assets() {
        let source = tempdir().expect("source library");
        let source_roots = test_roots(source.path());
        seed_full_library(&source_roots);
        let source_connection = open_database(&source_roots.db_path).expect("source database");
        source_connection
            .execute(
                "UPDATE projects SET title = 'Restored project' WHERE id = 'p'",
                [],
            )
            .expect("change restore source");
        drop(source_connection);
        let backup_destination = tempdir().expect("backup destination");
        let backup = create_verified_backup(&source_roots, backup_destination.path())
            .expect("source backup");

        let live = tempdir().expect("live library");
        let live_roots = test_roots(live.path());
        seed_full_library(&live_roots);
        let result = restore_verified_backup(
            &live_roots,
            &backup,
            Some(RestoreFailurePoint::AfterAudioInstalled),
        );
        assert!(result.is_err());
        let connection = open_database(&live_roots.db_path).expect("rolled back database");
        let title: String = connection
            .query_row("SELECT title FROM projects WHERE id = 'p'", [], |row| {
                row.get(0)
            })
            .expect("live project remains");
        assert_eq!(title, "Fixture Project");
        assert_eq!(
            fs::read(live_roots.audio_dir.join("p/t1.wav")).expect("restored old audio"),
            b"fixture audio t1"
        );
        assert!(live_roots.artwork_dir.join("p/cover.png").is_file());
        assert_eq!(
            fs::read_dir(live_roots.root.join("backups"))
                .expect("pre-restore backup")
                .count(),
            1
        );
        assert!(!live_roots.root.join(".restore-journal.json").exists());
    }

    #[test]
    fn artist_migration_preserves_old_library_and_loads_group_credits() {
        let directory = tempdir().unwrap();
        let roots = test_roots(directory.path());
        seed_full_library(&roots);
        let c = open_database(&roots.db_path).unwrap();
        c.execute_batch("ALTER TABLE projects DROP COLUMN artist; ALTER TABLE track_groups DROP COLUMN artist; PRAGMA user_version=12;").unwrap();
        drop(c);
        initialise_database(&roots.db_path).unwrap();
        initialise_database(&roots.db_path).unwrap();
        let c = open_database(&roots.db_path).unwrap();
        let project = load_project(&c, &roots, "p").unwrap();
        assert_eq!(project.artist, "");
        assert!(project.tracks.iter().all(|t| t.artist.is_empty()));
        c.execute_batch("UPDATE projects SET artist='Project artist' WHERE id='p'; UPDATE track_groups SET artist='Track artist' WHERE id='g1';").unwrap();
        let project = load_project(&c, &roots, "p").unwrap();
        assert_eq!(project.artist, "Project artist");
        assert!(project.tracks.iter().filter(|t| t.group_id == "g1").all(|t| t.artist == "Track artist"));
        assert!(project.tracks.iter().filter(|t| t.group_id == "g2").all(|t| t.artist.is_empty()));
    }

    #[test]
    fn alpha_six_backup_restores_workspace_state() {
        let source = tempdir().unwrap();
        let roots = test_roots(source.path());
        seed_full_library(&roots);
        let connection = open_database(&roots.db_path).unwrap();
        connection.execute_batch(
            "UPDATE projects SET artist='Project artist' WHERE id='p';
             UPDATE track_groups SET artist='Track artist' WHERE id='g1';
             UPDATE tracks SET change_note='Lower vocal' WHERE id='t2';
             INSERT INTO comparison_settings(project_id,a_id,b_id,settings)
             VALUES('p','t1','t2','{\"offsetMs\":250}');
             INSERT INTO moment_passages(moment_id,end_ms,timing) VALUES('m1',3000,'original');
             INSERT INTO review_passes(id,project_id,data,updated_at)
             VALUES('pass','p','{\"status\":\"paused\"}',2);
             INSERT INTO bounce_items(id,project_id,track_id,hash,state,updated_at,change_note,choice)
             VALUES('draft','p','pending','hash','preparing',2,'Note','{\"path\":\"fixture.wav\"}');
             INSERT INTO loudness_cache(hash,algorithm,lufs,peak) VALUES('hash','r128-1',-18,-2);"
        ).unwrap();
        drop(connection);
        let destination = tempdir().unwrap();
        let backup = create_verified_backup(&roots, destination.path()).unwrap();
        let live = tempdir().unwrap();
        let live_roots = test_roots(live.path());
        seed_full_library(&live_roots);
        restore_verified_backup(&live_roots, &backup, None).unwrap();
        let restored = open_database(&live_roots.db_path).unwrap();
        database_integrity(&restored).unwrap();
        for (sql, expected) in [
            ("SELECT artist FROM projects WHERE id='p'", "Project artist"),
            ("SELECT artist FROM track_groups WHERE id='g1'", "Track artist"),
            ("SELECT change_note FROM tracks WHERE id='t2'", "Lower vocal"),
            ("SELECT settings FROM comparison_settings WHERE a_id='t1'", "{\"offsetMs\":250}"),
            ("SELECT CAST(end_ms AS TEXT) FROM moment_passages WHERE moment_id='m1'", "3000"),
            ("SELECT data FROM review_passes WHERE id='pass'", "{\"status\":\"paused\"}"),
            ("SELECT choice FROM bounce_items WHERE id='draft'", "{\"path\":\"fixture.wav\"}"),
            ("SELECT algorithm FROM loudness_cache WHERE hash='hash'", "r128-1"),
        ] {
            let value: String = restored.query_row(sql, [], |row| row.get(0)).unwrap();
            assert_eq!(value, expected);
        }
    }

    #[test]
    fn successful_restore_preserves_notes_versions_moments_sequence_and_capsules() {
        let source = tempdir().expect("source library");
        let source_roots = test_roots(source.path());
        seed_full_library(&source_roots);
        let destination = tempdir().expect("backup destination");
        let backup = create_verified_backup(&source_roots, destination.path()).expect("backup");

        let live = tempdir().expect("live library");
        let live_roots = test_roots(live.path());
        seed_full_library(&live_roots);
        open_database(&live_roots.db_path)
            .expect("live database")
            .execute(
                "UPDATE projects SET title = 'Replace this library' WHERE id = 'p'",
                [],
            )
            .expect("change live fixture");

        restore_verified_backup(&live_roots, &backup, None).expect("successful restore");
        let connection = open_database(&live_roots.db_path).expect("restored database");
        database_integrity(&connection).expect("restored database integrity");
        let title: String = connection
            .query_row("SELECT title FROM projects WHERE id = 'p'", [], |row| {
                row.get(0)
            })
            .expect("restored project title");
        let project_note: String = connection
            .query_row("SELECT text FROM notes WHERE project_id = 'p'", [], |row| {
                row.get(0)
            })
            .expect("restored project note");
        let track_note: String = connection
            .query_row("SELECT text FROM notes WHERE track_id = 't1'", [], |row| {
                row.get(0)
            })
            .expect("restored track note");
        let version_count: i64 = connection
            .query_row(
                "SELECT COUNT(*) FROM tracks WHERE group_id = 'g1'",
                [],
                |row| row.get(0),
            )
            .expect("restored versions");
        let moment_count: i64 = connection
            .query_row(
                "SELECT COUNT(*) FROM moments WHERE track_id = 't1'",
                [],
                |row| row.get(0),
            )
            .expect("restored moments");
        let transition_note: String = connection
            .query_row(
                "SELECT note FROM sequence_transitions WHERE id = 's1'",
                [],
                |row| row.get(0),
            )
            .expect("restored sequence data");
        let capsule_track_count: i64 = connection
            .query_row(
                "SELECT COUNT(*) FROM capsule_tracks WHERE capsule_id = 'c1'",
                [],
                |row| row.get(0),
            )
            .expect("restored Capsule sequence");
        let response_count: i64 = connection
            .query_row(
                "SELECT COUNT(*) FROM capsule_responses WHERE capsule_id = 'c1'",
                [],
                |row| row.get(0),
            )
            .expect("restored Capsule responses");

        assert_eq!(title, "Fixture Project");
        assert_eq!(project_note, "Project note survives");
        assert_eq!(track_note, "Track note survives");
        assert_eq!(version_count, 2);
        assert_eq!(moment_count, 1);
        assert_eq!(transition_note, "Transition survives");
        assert_eq!(capsule_track_count, 2);
        assert_eq!(response_count, 1);
        assert_eq!(
            fs::read(live_roots.audio_dir.join("p/t1.wav")).expect("restored managed audio"),
            b"fixture audio t1"
        );
        assert!(!live_roots.root.join(".restore-journal.json").exists());
        assert_eq!(
            fs::read_dir(live_roots.root.join("backups"))
                .expect("verified pre-restore backup")
                .count(),
            1
        );
    }

    #[test]
    fn failed_rollback_is_reported_and_can_be_recovered_on_restart() {
        let source = tempdir().expect("source library");
        let source_roots = test_roots(source.path());
        seed_full_library(&source_roots);
        let destination = tempdir().expect("backup destination");
        let backup = create_verified_backup(&source_roots, destination.path()).expect("backup");

        let live = tempdir().expect("live library");
        let roots = test_roots(live.path());
        seed_full_library(&roots);
        let error = restore_verified_backup_with_faults(
            &roots,
            &backup,
            Some(RestoreFailurePoint::AfterAudioInstalled),
            true,
        )
        .expect_err("injected rollback failure must be surfaced");
        assert!(error.starts_with("RECOVERY_REQUIRED:"));
        assert!(roots.root.join(".restore-journal.json").is_file());

        recover_interrupted_restore(&roots).expect("startup recovery retries rollback");
        let connection = open_database(&roots.db_path).expect("original database restored");
        let title: String = connection
            .query_row("SELECT title FROM projects WHERE id = 'p'", [], |row| {
                row.get(0)
            })
            .expect("original project remains");
        assert_eq!(title, "Fixture Project");
        assert_eq!(
            fs::read(roots.audio_dir.join("p/t1.wav")).expect("original audio restored"),
            b"fixture audio t1"
        );
        assert!(!roots.root.join(".restore-journal.json").exists());
    }

    #[test]
    fn interrupted_restore_journal_rolls_back_after_process_restart() {
        let live = tempdir().expect("live library");
        let roots = test_roots(live.path());
        seed_full_library(&roots);
        let id = Uuid::new_v4().to_string();
        let (_, rollback_dir, _) = restore_paths(&roots, &id).expect("restore paths");
        fs::create_dir(&rollback_dir).expect("rollback directory");
        for name in ["opal.sqlite", "audio", "artwork"] {
            fs::rename(roots.root.join(name), rollback_dir.join(name))
                .expect("move original to rollback");
        }
        fs::write(roots.root.join("audio"), b"interrupted replacement")
            .expect("partial new audio path");
        write_restore_journal(
            &roots,
            &RestoreJournal {
                id,
                original_items: vec![
                    "opal.sqlite".to_string(),
                    "audio".to_string(),
                    "artwork".to_string(),
                ],
            },
        )
        .expect("journal");

        recover_interrupted_restore(&roots).expect("startup rollback");
        let connection = open_database(&roots.db_path).expect("original database restored");
        let title: String = connection
            .query_row("SELECT title FROM projects WHERE id = 'p'", [], |row| {
                row.get(0)
            })
            .expect("original project");
        assert_eq!(title, "Fixture Project");
        assert_eq!(
            fs::read(roots.audio_dir.join("p/t1.wav")).expect("original audio"),
            b"fixture audio t1"
        );
        assert!(roots.artwork_dir.join("p/cover.png").is_file());
        assert!(!roots.root.join(".restore-journal.json").exists());
    }

    #[test]
    fn generated_audio_corpus_records_codecs_and_decodes_every_advertised_format() {
        let corpus_root =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/fixtures/audio-corpus");
        let manifest: serde_json::Value = serde_json::from_slice(
            &fs::read(corpus_root.join("manifest.json")).expect("audio corpus manifest"),
        )
        .expect("valid audio corpus manifest");
        let entries = manifest["entries"].as_array().expect("manifest entries");
        assert!(entries.iter().any(|entry| entry["codec"] == "mp3"));
        assert!(entries.iter().any(|entry| entry["codec"] == "flac"));
        assert!(entries.iter().any(|entry| entry["codec"] == "aac"));

        for entry in entries {
            let filename = entry["file"].as_str().expect("audio file name");
            let expected = entry["expected"].as_str().expect("expected outcome");
            let path = corpus_root.join(filename);
            if expected.starts_with("decode") {
                let metadata = extract_audio_metadata(&path)
                    .unwrap_or_else(|error| panic!("{filename} metadata failed: {error}"));
                assert!(metadata.duration_ms > 0, "{filename} duration");
                let waveform = decode_audio_waveform(&path, 72)
                    .unwrap_or_else(|error| panic!("{filename} decode failed: {error}"));
                assert_eq!(waveform.len(), 72, "{filename} waveform length");
                assert!(waveform.iter().all(|peak| (18..=96).contains(peak)));
            } else {
                assert!(
                    extract_audio_metadata(&path).is_err(),
                    "{filename} must not import"
                );
                assert!(
                    decode_audio_waveform(&path, 72).is_err(),
                    "{filename} must not decode"
                );
            }
        }
    }

    #[test]
    fn import_copy_reports_real_bytes_and_preserves_audio() {
        let directory = tempdir().expect("temporary import");
        let source = directory.path().join("source.wav");
        let staged = directory.path().join("staged.wav");
        let bytes = vec![37u8; 1024 * 1024 + 17];
        fs::write(&source, &bytes).expect("source audio");
        let mut events = Vec::new();
        copy_import_with_progress(&source, &staged, None, |copied, total| events.push((copied, total))).expect("copy");
        assert_eq!(events.first(), Some(&(0, bytes.len() as u64)));
        assert_eq!(events.last(), Some(&(bytes.len() as u64, bytes.len() as u64)));
        assert!(events.windows(2).all(|pair| pair[0].0 <= pair[1].0));
        assert!(events.iter().all(|(copied, total)| copied <= total));
        assert_eq!(fs::read(&staged).expect("staged audio"), bytes);
        assert_eq!(fs::read(&source).expect("source preserved"), bytes);
    }

    #[test]
    fn promoting_a_version_keeps_exactly_one_active_and_rejects_invalid_targets() {
        let directory = tempdir().expect("temporary library");
        let roots = test_roots(directory.path());
        seed_full_library(&roots);
        let mut connection = open_database(&roots.db_path).expect("database");
        let tracks = load_project(&connection, &roots, "p").expect("project").tracks;
        let group_id = tracks[0].group_id.clone();
        let versions: Vec<_> = tracks.iter().filter(|track| track.group_id == group_id).collect();
        assert!(versions.len() >= 2);
        for target in versions.iter().rev() {
            promote_track_version_inner(&mut connection, "p", &target.id).expect("promote version");
            let updated = load_project(&connection, &roots, "p").expect("updated project");
            let active: Vec<_> = updated.tracks.iter().filter(|track| track.group_id == group_id && track.is_current).collect();
            assert_eq!(active.len(), 1);
            assert_eq!(active[0].id, target.id);
        }
        assert!(promote_track_version_inner(&mut connection, "wrong-project", &versions[0].id).is_err());
        assert!(promote_track_version_inner(&mut connection, "p", "missing-track").is_err());
        let updated = load_project(&connection, &roots, "p").expect("unchanged project");
        assert_eq!(updated.tracks.iter().filter(|track| track.group_id == group_id && track.is_current).count(), 1);
    }

    #[test]
    fn diagnostics_report_contains_build_identity_without_private_paths() {
        record_diagnostic_error("Library database could not be opened");
        let diagnostics = Diagnostics {
            app_version: APP_VERSION.to_string(),
            build_commit: BUILD_COMMIT.to_string(),
            platform: std::env::consts::OS.to_string(),
            architecture: std::env::consts::ARCH.to_string(),
            database_version: Some(DATABASE_VERSION),
            schema_version: DATABASE_VERSION,
            database_status: "open".to_string(),
            integrity: "ok".to_string(),
            project_count: 1,
            track_count: 2,
            pending_cleanup_count: 0,
            active_import_count: 0,
            recent_errors: recent_diagnostic_errors(),
        };
        let report = serde_json::to_value(diagnostics).expect("serializable diagnostics");
        assert_eq!(report["appVersion"], APP_VERSION);
        assert_eq!(report["schemaVersion"], DATABASE_VERSION);
        assert!(report.get("databasePath").is_none());
        assert!(report["recentErrors"]
            .as_array()
            .unwrap()
            .iter()
            .any(|entry| {
                entry.as_str().is_some_and(|message| {
                    message.ends_with("Library database could not be opened")
                })
            }));
    }
}
