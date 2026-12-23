use super::*;
use ebur128::{EbuR128, Mode};
use serde_json::{json, Value};

pub(super) const SCHEMA: &str = "
ALTER TABLE tracks ADD COLUMN change_note TEXT NOT NULL DEFAULT '';
CREATE TABLE comparison_settings (
 project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 a_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
 b_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
 settings TEXT NOT NULL, PRIMARY KEY(a_id,b_id)
);
CREATE TABLE loudness_cache (hash TEXT PRIMARY KEY, algorithm TEXT NOT NULL, lufs REAL NOT NULL, peak REAL NOT NULL);
CREATE TABLE bounce_items (
 id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 track_id TEXT NOT NULL UNIQUE, hash TEXT NOT NULL, state TEXT NOT NULL, updated_at INTEGER NOT NULL, change_note TEXT NOT NULL DEFAULT ''
);
CREATE TRIGGER bounce_note AFTER INSERT ON tracks BEGIN
 UPDATE tracks SET change_note=COALESCE((SELECT change_note FROM bounce_items WHERE track_id=NEW.id),'') WHERE id=NEW.id;
END;
CREATE TABLE moment_passages (
 moment_id TEXT PRIMARY KEY REFERENCES moments(id) ON DELETE CASCADE,
 end_ms INTEGER, timing TEXT NOT NULL
);
CREATE TRIGGER carry_passage AFTER INSERT ON moments WHEN NEW.parent_id IS NOT NULL BEGIN
 INSERT OR IGNORE INTO moment_passages(moment_id,end_ms,timing)
 SELECT NEW.id,end_ms,'needsCheck' FROM moment_passages WHERE moment_id=NEW.parent_id;
 INSERT OR IGNORE INTO moment_passages(moment_id,end_ms,timing) VALUES(NEW.id,NULL,'needsCheck');
END;
CREATE TABLE review_passes (
 id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 data TEXT NOT NULL, updated_at INTEGER NOT NULL
);
PRAGMA user_version=11;";
pub(super) const JOURNAL_MIGRATION: &str = "
ALTER TABLE bounce_items ADD COLUMN choice TEXT NOT NULL DEFAULT '';
PRAGMA user_version=12;";

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ImportPlan {
    pub(super) track_id: String,
    pub(super) hash: String,
    pub(super) song_title: String,
    pub(super) version_name: String,
    pub(super) source_track_id: Option<String>,
}

fn database(app: &tauri::AppHandle) -> Result<(StorageRoots, Connection), String> {
    let roots = prepare_storage(app)?;
    let connection = open_database(&roots.db_path)?;
    Ok((roots, connection))
}
fn local_pair(c: &Connection, project: &str, a: &str, b: &str) -> Result<(), String> {
    if a == b {
        return Err("Choose two different versions.".into());
    }
    let n:i64=c.query_row("SELECT COUNT(*) FROM tracks a JOIN tracks b ON a.group_id=b.group_id AND a.project_id=b.project_id WHERE a.id=?1 AND b.id=?2 AND a.project_id=?3 AND a.source_kind='local' AND b.source_kind='local'",params![a,b,project],|r|r.get(0)).map_err(|e|e.to_string())?;
    if n != 1 {
        return Err("Choose two local versions of the same song.".into());
    }
    Ok(())
}
#[tauri::command(rename_all = "camelCase")]
pub(super) fn get_comparison(
    app: tauri::AppHandle,
    project_id: String,
    a_id: String,
    b_id: String,
) -> Result<Value, String> {
    let (_, c) = database(&app)?;
    local_pair(&c, &project_id, &a_id, &b_id)?;
    let settings: Option<String> = c
        .query_row(
            "SELECT settings FROM comparison_settings WHERE a_id=?1 AND b_id=?2",
            params![a_id, b_id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    let mut notes = Vec::new();
    for id in [&a_id, &b_id] {
        let note: String = c
            .query_row("SELECT change_note FROM tracks WHERE id=?1", [id], |r| {
                r.get(0)
            })
            .map_err(|e| e.to_string())?;
        notes.push(note);
    }
    Ok(
        json!({"settings":settings.and_then(|s|serde_json::from_str::<Value>(&s).ok()),"notes":notes}),
    )
}
#[tauri::command(rename_all = "camelCase")]
pub(super) fn get_version_note(
    app: tauri::AppHandle,
    project_id: String,
    track_id: String,
) -> Result<String, String> {
    let (_, c) = database(&app)?;
    c.query_row(
        "SELECT change_note FROM tracks WHERE id=?1 AND project_id=?2 AND source_kind='local'",
        params![track_id, project_id],
        |r| r.get(0),
    )
    .map_err(|e| e.to_string())
}
#[tauri::command(rename_all = "camelCase")]
pub(super) fn save_version_note(
    app: tauri::AppHandle,
    project_id: String,
    track_id: String,
    note: String,
) -> Result<(), String> {
    if note.chars().count() > 2000 {
        return Err("Keep What changed within 2,000 characters.".into());
    }
    let _lock = lock_library_operation()?;
    let (_, mut c) = database(&app)?;
    let tx = c.transaction().map_err(|e| e.to_string())?;
    let n=tx.execute("UPDATE tracks SET change_note=?1 WHERE id=?2 AND project_id=?3 AND source_kind='local'",params![note.trim(),track_id,project_id]).map_err(|e|e.to_string())?;
    if n != 1 {
        return Err("Local version no longer exists.".into());
    }
    tx.execute(
        "UPDATE projects SET updated_at=?1 WHERE id=?2",
        params![now_ms(), project_id],
    )
    .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())
}
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct PairSettings {
    offset_ms: i64,
    loop_start: Option<i64>,
    loop_end: Option<i64>,
    match_loudness: bool,
}
#[tauri::command(rename_all = "camelCase")]
pub(super) fn save_comparison(
    app: tauri::AppHandle,
    project_id: String,
    a_id: String,
    b_id: String,
    settings: PairSettings,
) -> Result<(), String> {
    let _lock = lock_library_operation()?;
    let (_, c) = database(&app)?;
    local_pair(&c, &project_id, &a_id, &b_id)?;
    let (da, db): (i64, i64) = c
        .query_row(
            "SELECT a.duration_ms,b.duration_ms FROM tracks a,tracks b WHERE a.id=?1 AND b.id=?2",
            params![a_id, b_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .map_err(|e| e.to_string())?;
    let start = 0.max(-settings.offset_ms);
    let end = da.min(db.saturating_sub(settings.offset_ms));
    if start >= end
        || match (settings.loop_start, settings.loop_end) {
            (None, None) => false,
            (Some(s), Some(e)) => s < start || e > end || e - s < 250,
            _ => true,
        }
    {
        return Err("The timing or passage is outside the shared audio.".into());
    }
    c.execute("INSERT INTO comparison_settings(project_id,a_id,b_id,settings) VALUES(?1,?2,?3,?4) ON CONFLICT(a_id,b_id) DO UPDATE SET settings=excluded.settings",params![project_id,a_id,b_id,serde_json::to_string(&settings).map_err(|e|e.to_string())?]).map_err(|e|e.to_string())?;
    Ok(())
}
fn measure(path: &Path) -> Result<(f64, f64), String> {
    let f = File::open(path).map_err(|e| e.to_string())?;
    let mut hint = Hint::new();
    hint.with_extension(&extension(path));
    let mut reader = get_probe()
        .format(
            &hint,
            MediaSourceStream::new(Box::new(f), Default::default()),
            &FormatOptions::default(),
            &MetadataOptions::default(),
        )
        .map_err(|e| e.to_string())?;
    let track = reader.format.default_track().ok_or("No audio track.")?;
    let id = track.id;
    let cp = track.codec_params.clone();
    let rate = cp.sample_rate.ok_or("Unknown sample rate.")?;
    let channels = cp.channels.ok_or("Unknown channel layout.")?.count();
    if channels == 0 || channels > 2 {
        return Err("Loudness matching supports mono and stereo.".into());
    }
    let mut meter = EbuR128::new(channels as u32, rate, Mode::I | Mode::TRUE_PEAK)
        .map_err(|e| e.to_string())?;
    let mut decoder = get_codecs()
        .make(&cp, &DecoderOptions::default())
        .map_err(|e| e.to_string())?;
    loop {
        let packet = match reader.format.next_packet() {
            Ok(p) => p,
            Err(AudioDecodeError::IoError(e)) if e.kind() == std::io::ErrorKind::UnexpectedEof => {
                break
            }
            Err(e) => return Err(e.to_string()),
        };
        if packet.track_id() != id {
            continue;
        }
        let decoded = decoder.decode(&packet).map_err(|e| e.to_string())?;
        if decoded.spec().channels.count() != channels || decoded.spec().rate != rate {
            return Err("Audio format changes during playback.".into());
        }
        let mut samples = SampleBuffer::<f32>::new(decoded.capacity() as u64, *decoded.spec());
        samples.copy_interleaved_ref(decoded);
        meter
            .add_frames_f32(samples.samples())
            .map_err(|e| e.to_string())?;
    }
    let l = meter.loudness_global().map_err(|e| e.to_string())?;
    let mut peak = 0.0_f64;
    for channel in 0..channels {
        peak = peak.max(meter.true_peak(channel as u32).map_err(|e| e.to_string())?);
    }
    let db = 20.0 * peak.log10();
    if !l.is_finite() || !db.is_finite() {
        return Err("Audio is silent or too short to measure.".into());
    }
    Ok((l, db))
}
#[tauri::command(rename_all = "camelCase")]
pub async fn analyze_loudness(
    app: tauri::AppHandle,
    project_id: String,
    track_id: String,
) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move||{
  static ANALYSIS_WORKER: Mutex<()> = Mutex::new(());
  let _worker=ANALYSIS_WORKER.lock().map_err(|_|"Audio analysis is unavailable.")?;
  let (roots,c)=database(&app)?;
  let (file,hash):(String,String)=c.query_row("SELECT managed_file_ref,source_hash FROM tracks WHERE id=?1 AND project_id=?2 AND source_kind='local'",params![track_id,project_id],|r|Ok((r.get(0)?,r.get(1)?))).map_err(|e|e.to_string())?;
  let cached:Option<(f64,f64)>=c.query_row("SELECT lufs,peak FROM loudness_cache WHERE hash=?1 AND algorithm='r128-1'",[&hash],|r|Ok((r.get(0)?,r.get(1)?))).optional().map_err(|e|e.to_string())?;
  let (l,p)=if let Some(v)=cached {v} else {
   let path=safe_managed_path(&roots,&file)?;
   let v=measure(&path)?;
   let _lock=lock_library_operation()?;
   let exists:bool=c.query_row("SELECT EXISTS(SELECT 1 FROM tracks WHERE id=?1 AND source_hash=?2)",params![track_id,hash],|r|r.get(0)).map_err(|e|e.to_string())?;
   if !exists {return Err("Version was removed during analysis.".into());}
   c.execute("INSERT OR REPLACE INTO loudness_cache(hash,algorithm,lufs,peak) VALUES(?1,'r128-1',?2,?3)",params![hash,v.0,v.1]).map_err(|e|e.to_string())?;v
  };
  Ok(json!({"lufs":l,"peak":p}))
 }).await.map_err(|e|e.to_string())?
}

#[tauri::command(rename_all = "camelCase")]
pub async fn preview_bounces(
    app: tauri::AppHandle,
    project_id: String,
    paths: Vec<String>,
) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move||{
  let (_,c)=database(&app)?;
  let exists:bool=c.query_row("SELECT EXISTS(SELECT 1 FROM projects WHERE id=?1)",[&project_id],|r|r.get(0)).map_err(|e|e.to_string())?;
  if !exists {return Err("Project no longer exists.".into());}
  let mut rows=Vec::new();let mut seen=HashSet::new();
  for path in paths {
   let p=Path::new(&path);
   let name=display_file_name(p);
   let result=(||->Result<Value,String>{
    if !p.is_file()||!supported_audio(p){return Err("Choose a supported local audio file.".into());}
    let hash=hash_file(p)?;let metadata=extract_audio_metadata(p)?;
    let duplicate:bool=c.query_row("SELECT EXISTS(SELECT 1 FROM tracks WHERE project_id=?1 AND source_hash=?2)",params![project_id,hash],|r|r.get(0)).map_err(|e|e.to_string())?;
    let repeated=!seen.insert(hash.clone());
    Ok(json!({"path":path,"name":name,"hash":hash,"title":metadata.title,"durationMs":metadata.duration_ms,"duplicate":duplicate||repeated}))
   })();
   rows.push(result.unwrap_or_else(|error|json!({"path":path,"name":name,"error":error})));
  }
  Ok(json!(rows))
 }).await.map_err(|e|e.to_string())?
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BounceChoice {
    id: String,
    path: String,
    hash: String,
    group_id: Option<String>,
    song_title: String,
    version_name: String,
    change_note: String,
    allow_duplicate: bool,
    source_track_id: Option<String>,
    depends_on: Option<String>,
}
#[tauri::command(rename_all = "camelCase")]
pub(super) fn prepare_bounces(
    app: tauri::AppHandle,
    project_id: String,
    choices: Vec<BounceChoice>,
) -> Result<(), String> {
    let _lock = lock_library_operation()?;
    let (_, mut c) = database(&app)?;
    prepare_bounces_in(&mut c, &project_id, choices)
}
fn prepare_bounces_in(
    c: &mut Connection,
    project_id: &str,
    choices: Vec<BounceChoice>,
) -> Result<(), String> {
    let tx = c.transaction().map_err(|e| e.to_string())?;
    for choice in choices {
        if Uuid::parse_str(&choice.id).is_err()
            || choice.hash.is_empty()
            || choice.change_note.chars().count() > 2000
        {
            return Err("Invalid bounce details.".into());
        }
        let raw = serde_json::to_string(&choice).map_err(|e| e.to_string())?;
        tx.execute("INSERT INTO bounce_items(id,project_id,track_id,hash,state,updated_at,change_note,choice) VALUES(?1,?2,?3,?4,'preparing',?5,?6,?7) ON CONFLICT(id) DO NOTHING",
          params![choice.id,project_id,Uuid::new_v4().to_string(),choice.hash,now_ms(),choice.change_note,raw]).map_err(|e|e.to_string())?;
    }
    tx.commit().map_err(|e| e.to_string())
}
#[tauri::command(rename_all = "camelCase")]
pub(super) fn bounce_result(
    app: tauri::AppHandle,
    project_id: String,
    id: String,
) -> Result<Option<Value>, String> {
    let (_, c) = database(&app)?;
    let result:Option<(String,String)>=c.query_row("SELECT t.id,t.group_id FROM bounce_items b JOIN tracks t ON t.id=b.track_id WHERE b.id=?1 AND b.project_id=?2 AND t.project_id=?2",
      params![id,project_id],|r|Ok((r.get(0)?,r.get(1)?))).optional().map_err(|e|e.to_string())?;
    Ok(result.map(|(track, group)| json!({"trackId":track,"groupId":group})))
}
#[tauri::command(rename_all = "camelCase")]
pub async fn commit_bounce(
    app: tauri::AppHandle,
    project_id: String,
    choice: BounceChoice,
) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move||{
  let _lock=lock_library_operation()?;
  let (_,c)=database(&app)?;
  if Uuid::parse_str(&choice.id).is_err()||choice.song_title.trim().is_empty()||choice.version_name.len()>200||choice.change_note.chars().count()>2000 {return Err("Invalid bounce details.".into());}
  let existing:Option<(String,String,String)>=c.query_row("SELECT track_id,state,hash FROM bounce_items WHERE id=?1 AND project_id=?2",params![choice.id,project_id],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).optional().map_err(|e|e.to_string())?;
  if let Some((track,state,hash))=existing {
   let found:bool=c.query_row("SELECT EXISTS(SELECT 1 FROM tracks WHERE id=?1)",[&track],|r|r.get(0)).map_err(|e|e.to_string())?;
   if found {
    c.execute("UPDATE bounce_items SET state='imported',updated_at=?1 WHERE id=?2",params![now_ms(),choice.id]).map_err(|e|e.to_string())?;
    let group:String=c.query_row("SELECT group_id FROM tracks WHERE id=?1",[&track],|r|r.get(0)).map_err(|e|e.to_string())?;
    return Ok(json!({"trackId":track,"groupId":group,"status":"imported"}));
   }
   if state=="imported"||hash!=choice.hash {return Err("This import changed. Start a new preview.".into());}
   // A crash may have moved the staged file before the database commit.
   let roots=storage_roots(&app)?;
   let ext=extension(Path::new(&choice.path));
   if supported_audio(Path::new(&choice.path)) {
    let orphan=roots.root.join(format!("audio/{project_id}/{track}.{ext}"));
    if orphan.is_file(){fs::remove_file(orphan).map_err(|e|e.to_string())?;}
   }
   c.execute("UPDATE bounce_items SET choice=?1,change_note=?2,updated_at=?3 WHERE id=?4",params![serde_json::to_string(&choice).map_err(|e|e.to_string())?,choice.change_note,now_ms(),choice.id]).map_err(|e|e.to_string())?;
   return import_one(app,c,project_id,choice,track);
  }
  let track=Uuid::new_v4().to_string();
  c.execute("INSERT INTO bounce_items(id,project_id,track_id,hash,state,updated_at,change_note,choice) VALUES(?1,?2,?3,?4,'preparing',?5,?6,?7)",params![choice.id,project_id,track,choice.hash,now_ms(),choice.change_note,serde_json::to_string(&choice).map_err(|e|e.to_string())?]).map_err(|e|e.to_string())?;
  import_one(app,c,project_id,choice,track)
 }).await.map_err(|e|e.to_string())?
}
#[tauri::command(rename_all = "camelCase")]
pub(super) fn pending_bounces(app: tauri::AppHandle, project_id: String) -> Result<Value, String> {
    let (_, c) = database(&app)?;
    let mut stmt = c.prepare("SELECT choice FROM bounce_items b WHERE project_id=?1 AND state='preparing' AND NOT EXISTS(SELECT 1 FROM tracks t WHERE t.id=b.track_id) ORDER BY updated_at,id").map_err(|e|e.to_string())?;
    let rows = stmt
        .query_map([project_id], |r| r.get::<_, String>(0))
        .map_err(|e| e.to_string())?;
    let mut choices = Vec::new();
    for row in rows {
        let raw = row.map_err(|e| e.to_string())?;
        if let Ok(choice) = serde_json::from_str::<Value>(&raw) {
            choices.push(choice);
        }
    }
    Ok(json!(choices))
}
#[tauri::command(rename_all = "camelCase")]
pub(super) fn dismiss_bounce(
    app: tauri::AppHandle,
    project_id: String,
    id: String,
) -> Result<(), String> {
    let _lock = lock_library_operation()?;
    let (_, c) = database(&app)?;
    c.execute("UPDATE bounce_items SET state='dismissed',updated_at=?1 WHERE id=?2 AND project_id=?3 AND state='preparing' AND NOT EXISTS(SELECT 1 FROM tracks t WHERE t.id=bounce_items.track_id)",params![now_ms(),id,project_id]).map_err(|e|e.to_string())?;
    Ok(())
}
fn import_one(
    app: tauri::AppHandle,
    c: Connection,
    project: String,
    choice: BounceChoice,
    track: String,
) -> Result<Value, String> {
    let plan = ImportPlan {
        track_id: track.clone(),
        hash: choice.hash.clone(),
        song_title: choice.song_title.trim().into(),
        version_name: choice.version_name.trim().into(),
        source_track_id: choice.source_track_id.clone(),
    };
    let result = import_audio_files_inner(
        app,
        project,
        vec![choice.path],
        choice.allow_duplicate,
        choice.group_id,
        Some(plan),
    )?;
    if result.imported_count != 1 {
        return Err(result
            .results
            .first()
            .map(|r| r.message.clone())
            .unwrap_or_else(|| "Import failed.".into()));
    }
    c.execute(
        "UPDATE tracks SET change_note=?1 WHERE id=?2",
        params![choice.change_note, track],
    )
    .map_err(|e| e.to_string())?;
    c.execute(
        "UPDATE bounce_items SET state='imported',updated_at=?1 WHERE id=?2",
        params![now_ms(), choice.id],
    )
    .map_err(|e| e.to_string())?;
    let group: String = c
        .query_row("SELECT group_id FROM tracks WHERE id=?1", [&track], |r| {
            r.get(0)
        })
        .map_err(|e| e.to_string())?;
    Ok(json!({"trackId":track,"groupId":group,"status":"imported"}))
}

#[tauri::command(rename_all = "camelCase")]
pub(super) fn save_passage(
    app: tauri::AppHandle,
    project_id: String,
    track_id: String,
    moment_id: Option<String>,
    start_ms: i64,
    end_ms: Option<i64>,
    state: String,
    text: String,
    confirmed: bool,
) -> Result<ProjectDto, String> {
    let _lock = lock_library_operation()?;
    let (roots, mut c) = database(&app)?;
    if !valid_moment_state(&state) || text.chars().count() > 10000 {
        return Err("Invalid moment.".into());
    }
    let duration: i64 = c
        .query_row(
            "SELECT duration_ms FROM tracks WHERE id=?1 AND project_id=?2 AND source_kind='local'",
            params![track_id, project_id],
            |r| r.get(0),
        )
        .map_err(|_| "Local version no longer exists.".to_string())?;
    if start_ms < 0 || start_ms > duration || end_ms.is_some_and(|e| e <= start_ms || e > duration)
    {
        return Err("Passage must fit inside this version.".into());
    }
    let editing = moment_id.is_some();
    let id = moment_id.unwrap_or_else(|| Uuid::new_v4().to_string());
    let before = moment_undo::capture(&c, &id)?;
    let tx = c.transaction().map_err(|e| e.to_string())?;
    let exists: bool = tx
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM moments WHERE id=?1)",
            [&id],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    if editing && !exists {
        return Err("This moment was removed. Your draft has been kept.".into());
    }
    if exists {
        let n=tx.execute("UPDATE moments SET time_ms=?1,state=?2,text=?3,updated_at=?4 WHERE id=?5 AND track_id=?6",params![start_ms,state,text,now_ms(),id,track_id]).map_err(|e|e.to_string())?;
        if n != 1 {
            return Err("Moment belongs to another version.".into());
        }
    } else {
        tx.execute("INSERT INTO moments(id,track_id,lineage_id,time_ms,state,text,created_at,updated_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?7)",params![id,track_id,Uuid::new_v4().to_string(),start_ms,state,text,now_ms()]).map_err(|e|e.to_string())?;
    }
    tx.execute(
        "INSERT OR REPLACE INTO moment_passages(moment_id,end_ms,timing) VALUES(?1,?2,?3)",
        params![
            id,
            end_ms,
            if confirmed && editing {
                "confirmed"
            } else {
                "original"
            }
        ],
    )
    .map_err(|e| e.to_string())?;
    tx.execute(
        "UPDATE projects SET updated_at=?1 WHERE id=?2",
        params![now_ms(), project_id],
    )
    .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    let after = moment_undo::capture(&c, &id)?;
    moment_undo::record(&roots.db_path, &project_id, &id, before, after);
    load_project(&c, &roots, &project_id)
}

fn review_queue(c: &Connection, project: &str, all: bool) -> Result<Value, String> {
    let mut stmt=c.prepare("SELECT m.id,m.track_id,g.title,t.version_name,m.time_ms,m.state,m.text,m.is_resolved,p.end_ms,COALESCE(p.timing,CASE WHEN m.parent_id IS NULL THEN 'original' ELSE 'needsCheck' END),t.duration_ms,m.lineage_id,m.updated_at FROM moments m JOIN tracks t ON t.id=m.track_id JOIN track_groups g ON g.id=t.group_id LEFT JOIN moment_passages p ON p.moment_id=m.id WHERE t.project_id=?1 AND t.source_kind='local' AND t.is_current=1 AND m.is_resolved=0 AND (?2 OR m.state IN ('change','question')) ORDER BY g.position,m.time_ms,m.id").map_err(|e|e.to_string())?;
    let rows=stmt.query_map(params![project,all],|r|{
  let start:i64=r.get(4)?;let end:Option<i64>=r.get(8)?;let duration:i64=r.get(10)?;let timing:String=r.get(9)?;
  Ok(json!({"momentId":r.get::<_,String>(0)?,"trackId":r.get::<_,String>(1)?,"song":r.get::<_,String>(2)?,"version":r.get::<_,String>(3)?,"startMs":start,"endMs":end,"state":r.get::<_,String>(5)?,"text":r.get::<_,String>(6)?,"resolved":r.get::<_,bool>(7)?,"timing":if start>duration||end.is_some_and(|e|e>duration) {"outOfRange".to_string()}else{timing},"durationMs":duration,"lineageId":r.get::<_,String>(11)?,"revision":r.get::<_,i64>(12)?}))
 }).map_err(|e|e.to_string())?;
    let result = rows
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    Ok(json!(result))
}
fn read_pass(c: &Connection, project: &str) -> Result<Option<Value>, String> {
    let raw: Option<String> = c
        .query_row(
            "SELECT data FROM review_passes WHERE project_id=?1 ORDER BY updated_at DESC LIMIT 1",
            [project],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    raw.map(|s| serde_json::from_str(&s).map_err(|e| e.to_string()))
        .transpose()
}
fn write_pass(c: &Connection, project: &str, pass: &Value) -> Result<(), String> {
    let id = pass["id"].as_str().ok_or("Invalid review.")?;
    c.execute("INSERT INTO review_passes(id,project_id,data,updated_at) VALUES(?1,?2,?3,?4) ON CONFLICT(id) DO UPDATE SET data=excluded.data,updated_at=excluded.updated_at",params![id,project,pass.to_string(),now_ms()]).map_err(|e|e.to_string())?;
    Ok(())
}
fn review_revision(c: &Connection, project: &str, item: &Value) -> Result<Option<i64>, String> {
    c.query_row("SELECT m.updated_at FROM moments m JOIN tracks t ON t.id=m.track_id WHERE m.id=?1 AND t.id=?2 AND t.project_id=?3",
        params![item["momentId"].as_str().unwrap_or(""),item["trackId"].as_str().unwrap_or(""),project], |r| r.get(0))
        .optional().map_err(|e|e.to_string())
}
fn refresh_item(c: &Connection, project: &str, item: &mut Value) -> Result<(), String> {
    let data: Option<(i64, Option<i64>, String, String, bool, String, i64, i64)> = c.query_row(
        "SELECT m.time_ms,p.end_ms,m.state,m.text,m.is_resolved,COALESCE(p.timing,CASE WHEN m.parent_id IS NULL THEN 'original' ELSE 'needsCheck' END),t.duration_ms,m.updated_at FROM moments m JOIN tracks t ON t.id=m.track_id LEFT JOIN moment_passages p ON p.moment_id=m.id WHERE m.id=?1 AND t.id=?2 AND t.project_id=?3",
        params![item["momentId"].as_str().unwrap_or(""),item["trackId"].as_str().unwrap_or(""),project],
        |r| Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?,r.get(4)?,r.get(5)?,r.get(6)?,r.get(7)?)))
        .optional().map_err(|e|e.to_string())?;
    if let Some((start, end, state, text, resolved, timing, duration, revision)) = data {
        item["startMs"] = json!(start);
        item["endMs"] = json!(end);
        item["state"] = json!(state);
        item["text"] = json!(text);
        item["resolved"] = json!(resolved);
        item["durationMs"] = json!(duration);
        item["timing"] = json!(if start > duration || end.is_some_and(|e| e > duration) {
            "outOfRange".to_string()
        } else {
            timing
        });
        item["revision"] = json!(revision);
    }
    Ok(())
}
#[tauri::command(rename_all = "camelCase")]
pub(super) fn get_review(app: tauri::AppHandle, project_id: String) -> Result<Value, String> {
    let (_, c) = database(&app)?;
    let mut pass = read_pass(&c, &project_id)?;
    if let Some(p) = pass.as_mut() {
        if p["status"] == "active" {
            if let Some(items) = p["queue"].as_array_mut() {
                for item in items {
                    let rev = review_revision(&c, &project_id, item)?;
                    item["unavailable"] = json!(rev.is_none());
                    item["stale"] = json!(rev.is_some() && rev != item["revision"].as_i64());
                }
            }
        }
    }
    let queue = review_queue(&c, &project_id, false)?;
    let changed = pass.as_ref().is_some_and(|p| {
        p["status"] == "active"
            && queue.as_array().is_some_and(|q| {
                q.iter().any(|i| {
                    !p["queue"]
                        .as_array()
                        .is_some_and(|old| old.iter().any(|o| o["momentId"] == i["momentId"]))
                })
            })
    });
    Ok(json!({"pass":pass,"queue":queue,"projectChanged":changed}))
}
#[tauri::command(rename_all = "camelCase")]
pub(super) fn start_review(
    app: tauri::AppHandle,
    project_id: String,
    include_annotations: bool,
) -> Result<Value, String> {
    let _lock = lock_library_operation()?;
    let (_, c) = database(&app)?;
    let queue = review_queue(&c, &project_id, include_annotations)?;
    let pass = json!({"id":Uuid::new_v4().to_string(),"queue":queue,"cursor":0,"outcomes":{},"events":[],"visited":if queue.as_array().is_some_and(|q| !q.is_empty()) {vec![0]} else {vec![]},"played":[],"filter":if include_annotations {"all"}else{"decisions"},"status":"active","startedAt":now_ms()});
    write_pass(&c, &project_id, &pass)?;
    Ok(pass)
}
#[tauri::command(rename_all = "camelCase")]
pub(super) fn update_review_queue(
    app: tauri::AppHandle,
    project_id: String,
    pass_id: String,
    filter: String,
    refresh: bool,
) -> Result<Value, String> {
    if !matches!(filter.as_str(), "decisions" | "annotations" | "all") {
        return Err("Invalid review filter.".into());
    }
    let _lock = lock_library_operation()?;
    let (_, c) = database(&app)?;
    let mut pass = read_pass(&c, &project_id)?.ok_or("Review no longer exists.")?;
    if pass["id"] != pass_id || pass["status"] != "active" {
        return Err("Review changed.".into());
    }
    if refresh || filter != "decisions" {
        let fresh = review_queue(&c, &project_id, filter != "decisions")?;
        let items = pass["queue"].as_array_mut().ok_or("Invalid review.")?;
        for item in fresh.as_array().ok_or("Invalid queue.")? {
            if !items.iter().any(|i| i["momentId"] == item["momentId"]) {
                items.push(item.clone());
            }
        }
    }
    pass["filter"] = json!(filter);
    write_pass(&c, &project_id, &pass)?;
    Ok(pass)
}
#[tauri::command(rename_all = "camelCase")]
pub(super) fn review_action(
    app: tauri::AppHandle,
    project_id: String,
    pass_id: String,
    index: usize,
    action: String,
    text: Option<String>,
) -> Result<Value, String> {
    let _lock = lock_library_operation()?;
    let (roots, mut c) = database(&app)?;
    let mut pass = read_pass(&c, &project_id)?.ok_or("Review no longer exists.")?;
    if pass["id"] != pass_id || pass["status"] != "active" {
        return Err("This review is no longer active.".into());
    }
    let item = pass["queue"]
        .get(index)
        .ok_or("Review item no longer exists.")?
        .clone();
    let id = item["momentId"].as_str().ok_or("Invalid review item.")?;
    let track = item["trackId"].as_str().ok_or("Invalid review item.")?;
    let valid:bool=c.query_row("SELECT EXISTS(SELECT 1 FROM moments m JOIN tracks t ON t.id=m.track_id WHERE m.id=?1 AND t.id=?2 AND t.project_id=?3)",params![id,track,project_id],|r|r.get(0)).map_err(|e|e.to_string())?;
    if !valid && action != "skip" {
        return Err("This moment was removed. Skip the item to continue.".into());
    }
    let revision = review_revision(&c, &project_id, &item)?;
    if valid
        && !matches!(action.as_str(), "visit" | "played" | "refresh" | "skip")
        && revision != item["revision"].as_i64()
    {
        return Err("This moment changed. Refresh the item before deciding.".into());
    }
    let follow_id = if action == "followup" {
        Some(Uuid::new_v4().to_string())
    } else {
        None
    };
    let undo_id = follow_id.as_deref().unwrap_or(id);
    let before = moment_undo::capture(&c, undo_id)?;
    let tx = c.transaction().map_err(|e| e.to_string())?;
    match action.as_str() {
        "visit" => {
            pass["cursor"] = json!(index);
            if !pass["visited"].is_array() {
                pass["visited"] = json!([]);
            }
            let visited = pass["visited"].as_array_mut().unwrap();
            if !visited.contains(&json!(index)) {
                visited.push(json!(index));
            }
        }
        "refresh" => {
            refresh_item(&tx, &project_id, &mut pass["queue"][index])?;
            pass["queue"][index]["stale"] = json!(false);
            pass["queue"][index]["unavailable"] = json!(false);
        }
        "played" => {
            let list = pass["played"].as_array_mut().ok_or("Invalid review.")?;
            if !list.contains(&json!(track)) {
                list.push(json!(track));
            }
        }
        "resolve" | "open" | "skip" | "followup" => {
            if action == "resolve" || (action == "open" && item["resolved"] == true) {
                tx.execute(
                    "UPDATE moments SET is_resolved=?1,updated_at=?2 WHERE id=?3",
                    params![action == "resolve", now_ms(), id],
                )
                .map_err(|e| e.to_string())?;
            }
            if action == "followup" {
                let message = text.unwrap_or_default();
                if message.trim().is_empty() || message.chars().count() > 10000 {
                    return Err("Enter a follow-up note.".into());
                }
                tx.execute("INSERT INTO moments(id,track_id,lineage_id,time_ms,state,text,is_resolved,parent_id,created_at,updated_at) SELECT ?1,track_id,lineage_id,time_ms,'question',?2,0,id,?3,?3 FROM moments WHERE id=?4",params![follow_id.as_ref().unwrap(),message,now_ms(),id]).map_err(|e|e.to_string())?;
                tx.execute("UPDATE moment_passages SET timing=COALESCE((SELECT timing FROM moment_passages WHERE moment_id=?1),'original') WHERE moment_id=?2",params![id,follow_id.as_ref().unwrap()]).map_err(|e|e.to_string())?;
            }
            pass["outcomes"][index.to_string()] = json!(action);
            if !pass["events"].is_array() {
                pass["events"] = json!([]);
            }
            pass["events"]
                .as_array_mut()
                .unwrap()
                .push(json!({"action":action,"index":index,"momentId":id,"followupId":follow_id}));
            if valid {
                refresh_item(&tx, &project_id, &mut pass["queue"][index])?;
            }
        }
        _ => return Err("Unknown review action.".into()),
    }
    write_pass(&tx, &project_id, &pass)?;
    tx.commit().map_err(|e| e.to_string())?;
    let after = moment_undo::capture(&c, undo_id)?;
    moment_undo::record(&roots.db_path, &project_id, undo_id, before, after);
    Ok(pass)
}
#[tauri::command(rename_all = "camelCase")]
pub(super) fn finish_review(
    app: tauri::AppHandle,
    project_id: String,
    pass_id: String,
) -> Result<Value, String> {
    let _lock = lock_library_operation()?;
    let (_, c) = database(&app)?;
    let mut pass = read_pass(&c, &project_id)?.ok_or("Review no longer exists.")?;
    if pass["id"] != pass_id {
        return Err("Review changed.".into());
    }
    pass["status"] = json!("finished");
    write_pass(&c, &project_id, &pass)?;
    Ok(pass)
}

#[tauri::command(rename_all = "camelCase")]
pub(super) fn export_review_summary(path: String, body: String) -> Result<(), String> {
    let p = Path::new(&path);
    if extension(p) != "md" || body.len() > 2_000_000 {
        return Err("Choose a Markdown file for the summary.".into());
    }
    fs::write(p, body).map_err(|e| format!("Could not export review: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn fixture() -> (tempfile::TempDir, Connection) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("opal.sqlite");
        initialise_database(&path).unwrap();
        let c = open_database(&path).unwrap();
        c.execute_batch("INSERT INTO projects(id,title,created_at,updated_at) VALUES('p','Project',1,1);
   INSERT INTO track_groups(id,project_id,title,position,created_at) VALUES('g','p','Song',0,1);
   INSERT INTO tracks(id,project_id,group_id,title,position,version_name,version_position,is_current,duration_ms,format,managed_file_ref,source_hash,created_at)
   VALUES('a','p','g','Song',0,'A',0,1,10000,'WAV','audio/p/a.wav','hash-a',1),('b','p','g','Song',1,'B',1,0,8000,'WAV','audio/p/b.wav','hash-b',1);
   INSERT INTO moments(id,track_id,lineage_id,time_ms,state,text,created_at,updated_at) VALUES('m','a','line',5000,'change','Vocal',1,1);
   INSERT INTO moment_passages(moment_id,end_ms,timing) VALUES('m',9000,'original');").unwrap();
        (dir, c)
    }
    #[test]
    fn journal_preparation_is_atomic_and_idempotent() {
        let (_d, mut c) = fixture();
        let make = |id: &str| BounceChoice {
            id: id.into(),
            path: "/fixture.wav".into(),
            hash: "hash".into(),
            group_id: None,
            song_title: "Song".into(),
            version_name: "Mix".into(),
            change_note: "Note".into(),
            allow_duplicate: false,
            source_track_id: None,
            depends_on: None,
        };
        let a = "11111111-1111-4111-8111-111111111111";
        let b = "22222222-2222-4222-8222-222222222222";
        assert!(prepare_bounces_in(&mut c, "p", vec![make(a), make("bad")]).is_err());
        let n: i64 = c
            .query_row("SELECT COUNT(*) FROM bounce_items", [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, 0);
        prepare_bounces_in(&mut c, "p", vec![make(a), make(b)]).unwrap();
        prepare_bounces_in(&mut c, "p", vec![make(a)]).unwrap();
        let n: i64 = c
            .query_row(
                "SELECT COUNT(*) FROM bounce_items WHERE state='preparing' AND choice<>''",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(n, 2);
    }
    #[test]
    fn journal_migrates_an_earlier_alpha_schema() {
        let (dir, c) = fixture();
        c.execute_batch("ALTER TABLE bounce_items DROP COLUMN choice; PRAGMA user_version=11;")
            .unwrap();
        drop(c);
        initialise_database(&dir.path().join("opal.sqlite")).unwrap();
        let c = open_database(&dir.path().join("opal.sqlite")).unwrap();
        let v: i64 = c
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(v, DATABASE_VERSION);
        c.prepare("SELECT choice FROM bounce_items").unwrap();
    }
    #[test]
    fn pinned_review_detects_edits_and_refreshes_exact_instance() {
        let (_d, c) = fixture();
        let mut item = review_queue(&c, "p", false).unwrap()[0].clone();
        assert_eq!(review_revision(&c, "p", &item).unwrap(), Some(1));
        c.execute(
            "UPDATE moments SET text='Updated',updated_at=2 WHERE id='m'",
            [],
        )
        .unwrap();
        assert_eq!(review_revision(&c, "p", &item).unwrap(), Some(2));
        refresh_item(&c, "p", &mut item).unwrap();
        assert_eq!(item["text"], "Updated");
        assert_eq!(item["revision"], 2);
        c.execute("DELETE FROM moments WHERE id='m'", []).unwrap();
        assert_eq!(review_revision(&c, "p", &item).unwrap(), None);
    }
    #[test]
    fn pairs_are_local_and_scoped() {
        let (_d, c) = fixture();
        assert!(local_pair(&c, "p", "a", "b").is_ok());
        assert!(local_pair(&c, "other", "a", "b").is_err());
        assert!(local_pair(&c, "p", "a", "a").is_err());
    }
    #[test]
    fn carried_passages_keep_source_coordinates_and_require_check() {
        let (_d, c) = fixture();
        carry_unresolved_moments(&c, "a", "b").unwrap();
        let (end,timing):(i64,String)=c.query_row("SELECT p.end_ms,p.timing FROM moment_passages p JOIN moments m ON m.id=p.moment_id WHERE m.track_id='b'",[],|r|Ok((r.get(0)?,r.get(1)?))).unwrap();
        assert_eq!(end, 9000);
        assert_eq!(timing, "needsCheck");
        c.execute(
            "UPDATE tracks SET is_current=CASE WHEN id='b' THEN 1 ELSE 0 END",
            [],
        )
        .unwrap();
        let q = review_queue(&c, "p", false).unwrap();
        assert_eq!(q[0]["timing"], "outOfRange");
        assert_eq!(q[0]["trackId"], "b");
    }
    #[test]
    fn review_queue_excludes_annotations_and_resolved_items() {
        let (_d, c) = fixture();
        c.execute_batch("INSERT INTO moments(id,track_id,lineage_id,time_ms,state,text,is_resolved,created_at,updated_at)
   VALUES('k','a','k',100,'keep','Keep',0,1,1),('r','a','r',200,'question','Done',1,1,1);").unwrap();
        assert_eq!(
            review_queue(&c, "p", false)
                .unwrap()
                .as_array()
                .unwrap()
                .len(),
            1
        );
        assert_eq!(
            review_queue(&c, "p", true)
                .unwrap()
                .as_array()
                .unwrap()
                .len(),
            2
        );
    }
    #[test]
    fn analysis_measures_real_pcm_and_rejects_invalid_audio() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/fixtures/audio-corpus");
        let (l, p) = measure(&root.join("pcm-16bit-44k1.wav")).unwrap();
        assert!(l.is_finite() && p.is_finite());
        // FFmpeg ebur128=peak=true reports -11.7 LUFS and -8.4 dBTP for this fixture.
        assert!((l - -11.7).abs() <= 0.2, "Integrated loudness was {l}");
        assert!((p - -8.4).abs() <= 0.2, "True peak was {p}");
        assert!(measure(&root.join("invalid-corrupt.wav")).is_err());
    }
}
