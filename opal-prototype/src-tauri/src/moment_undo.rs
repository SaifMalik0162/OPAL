use super::*;

// Session-only history, scoped to the active library. The library operation lock
// serializes recording and undo with all other library mutations.
static HISTORY: OnceLock<Mutex<Vec<Change>>> = OnceLock::new();
const LIMIT: usize = 100;

#[derive(Clone, Debug, PartialEq)]
pub(super) struct Snapshot {
    moment: Option<MomentDto>,
    responses: Vec<Response>,
    children: Vec<String>,
    passage: Option<(Option<i64>, String)>,
}

#[derive(Clone, Debug, PartialEq)]
struct Response {
    id: String,
    capsule_id: String,
    track_id: String,
    time_ms: i64,
    state: String,
    text: String,
    created_at: i64,
}

struct Change {
    database: PathBuf,
    project_id: String,
    moment_id: String,
    before: Snapshot,
    after: Snapshot,
}

pub(super) fn capture(connection: &Connection, moment_id: &str) -> Result<Snapshot, String> {
    let read = || -> rusqlite::Result<Snapshot> {
        let moment = connection.query_row(
            "SELECT id, track_id, lineage_id, time_ms, state, text, is_resolved, parent_id, created_at, updated_at FROM moments WHERE id = ?1",
            [moment_id],
            |row| Ok(MomentDto { id: row.get(0)?, track_id: row.get(1)?, lineage_id: row.get(2)?, time_ms: row.get(3)?, state: row.get(4)?, text: row.get(5)?, is_resolved: row.get(6)?, parent_id: row.get(7)?, created_at: row.get(8)?, updated_at: row.get(9)? }),
        ).optional()?;
        let mut responses = connection.prepare(
            "SELECT id, capsule_id, track_id, time_ms, state, text, created_at FROM capsule_responses WHERE moment_id = ?1 ORDER BY id"
        )?;
        let responses = responses
            .query_map([moment_id], |row| {
                Ok(Response {
                    id: row.get(0)?,
                    capsule_id: row.get(1)?,
                    track_id: row.get(2)?,
                    time_ms: row.get(3)?,
                    state: row.get(4)?,
                    text: row.get(5)?,
                    created_at: row.get(6)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let mut children =
            connection.prepare("SELECT id FROM moments WHERE parent_id = ?1 ORDER BY id")?;
        let children = children
            .query_map([moment_id], |row| row.get(0))?
            .collect::<rusqlite::Result<Vec<String>>>()?;
        let passage = connection
            .query_row(
                "SELECT end_ms,timing FROM moment_passages WHERE moment_id=?1",
                [moment_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        Ok(Snapshot {
            moment,
            responses,
            children,
            passage,
        })
    };
    read().map_err(|error| format!("Could not read moment undo history: {error}"))
}

pub(super) fn record(
    database: &Path,
    project_id: &str,
    moment_id: &str,
    before: Snapshot,
    after: Snapshot,
) {
    if before == after {
        return;
    }
    let mut history = HISTORY
        .get_or_init(|| Mutex::new(Vec::new()))
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    history.retain(|change| change.database == database);
    history.push(Change {
        database: database.to_path_buf(),
        project_id: project_id.into(),
        moment_id: moment_id.into(),
        before,
        after,
    });
    if history.len() > LIMIT {
        history.remove(0);
    }
}

fn restore(connection: &mut Connection, change: &Change) -> Result<(), String> {
    let transaction = connection
        .transaction()
        .map_err(|error| error.to_string())?;
    if capture(&transaction, &change.moment_id)? != change.after {
        return Err("This moment changed since the action. It cannot be undone safely.".into());
    }
    let write = || -> rusqlite::Result<()> {
        if let Some(moment) = &change.before.moment {
            // Updates preserve the row, avoiding cascading deletion of responses.
            transaction.execute(
                "INSERT INTO moments (id, track_id, lineage_id, time_ms, state, text, is_resolved, parent_id, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
                 ON CONFLICT(id) DO UPDATE SET time_ms=excluded.time_ms, state=excluded.state, text=excluded.text, is_resolved=excluded.is_resolved, updated_at=excluded.updated_at",
                params![moment.id, moment.track_id, moment.lineage_id, moment.time_ms, moment.state, moment.text, moment.is_resolved, moment.parent_id, moment.created_at, moment.updated_at],
            )?;
            transaction.execute(
                "DELETE FROM moment_passages WHERE moment_id=?1",
                [&moment.id],
            )?;
            if let Some((end, timing)) = &change.before.passage {
                transaction.execute(
                    "INSERT INTO moment_passages(moment_id,end_ms,timing) VALUES(?1,?2,?3)",
                    params![moment.id, end, timing],
                )?;
            }
            if change.after.moment.is_none() {
                for response in &change.before.responses {
                    transaction.execute(
                        "INSERT INTO capsule_responses (id, capsule_id, track_id, moment_id, time_ms, state, text, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                        params![response.id, response.capsule_id, response.track_id, moment.id, response.time_ms, response.state, response.text, response.created_at],
                    )?;
                }
                for child in &change.before.children {
                    transaction.execute(
                        "UPDATE moments SET parent_id = ?1 WHERE id = ?2 AND parent_id IS NULL",
                        params![moment.id, child],
                    )?;
                }
            }
        } else {
            transaction.execute("DELETE FROM moments WHERE id = ?1", [&change.moment_id])?;
        }
        let timestamp = now_ms();
        transaction.execute(
            "UPDATE projects SET updated_at = ?1 WHERE id = ?2",
            params![timestamp, change.project_id],
        )?;
        transaction.execute("UPDATE listening_capsules SET updated_at = ?1 WHERE id IN (SELECT capsule_id FROM capsule_responses WHERE moment_id = ?2)", params![timestamp, change.moment_id])?;
        Ok(())
    };
    write().map_err(|error| format!("Could not undo moment: {error}"))?;
    transaction
        .commit()
        .map_err(|error| format!("Could not save moment undo: {error}"))
}

#[tauri::command(rename = "undoMoment")]
pub(super) async fn undo_moment(app: tauri::AppHandle) -> Result<Option<ProjectDto>, String> {
    run_library_task("undo_moment", move || {
        let _operation = lock_library_operation()?;
        let roots = prepare_storage(&app)?;
        let mut history = HISTORY
            .get_or_init(|| Mutex::new(Vec::new()))
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        history.retain(|change| change.database == roots.db_path);
        let Some(change) = history.last() else {
            return Ok(None);
        };
        let mut connection = open_database(&roots.db_path)?;
        restore(&mut connection, change)?;
        let project_id = change.project_id.clone();
        history.pop();
        load_project(&connection, &roots, &project_id).map(Some)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> (tempfile::TempDir, Connection) {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("opal.sqlite");
        initialise_database(&path).unwrap();
        let connection = open_database(&path).unwrap();
        connection.execute_batch(
            "INSERT INTO projects (id, title, created_at, updated_at) VALUES ('p', 'Project', 1, 1);
             INSERT INTO tracks (id, project_id, title, position, version_name, version_position, is_current, format, managed_file_ref, source_hash, created_at) VALUES ('t', 'p', 'Track', 0, 'Original', 0, 1, 'WAV', 'audio/p/t.wav', 'hash', 1);"
        ).unwrap();
        (directory, connection)
    }

    fn insert_moment(connection: &Connection) {
        connection.execute_batch("INSERT INTO moments (id, track_id, lineage_id, time_ms, state, text, created_at, updated_at) VALUES ('m', 't', 'lineage', 42, 'idea', 'Original note', 2, 2);").unwrap();
    }

    fn change(before: Snapshot, after: Snapshot) -> Change {
        Change {
            database: PathBuf::new(),
            project_id: "p".into(),
            moment_id: "m".into(),
            before,
            after,
        }
    }

    #[test]
    fn undo_creation_and_multiple_edits_in_reverse_order() {
        let (_directory, mut connection) = fixture();
        let empty = capture(&connection, "m").unwrap();
        insert_moment(&connection);
        let original = capture(&connection, "m").unwrap();
        connection.execute_batch("UPDATE moments SET text = 'Changed', state = 'change', time_ms = 99, is_resolved = 1, updated_at = 3 WHERE id = 'm';").unwrap();
        let edited = capture(&connection, "m").unwrap();
        connection
            .execute_batch("UPDATE moments SET text = 'Again', updated_at = 4 WHERE id = 'm';")
            .unwrap();
        let latest = capture(&connection, "m").unwrap();
        restore(&mut connection, &change(edited.clone(), latest)).unwrap();
        assert_eq!(capture(&connection, "m").unwrap(), edited);
        restore(&mut connection, &change(original.clone(), edited)).unwrap();
        assert_eq!(capture(&connection, "m").unwrap(), original);
        restore(&mut connection, &change(empty.clone(), original)).unwrap();
        assert_eq!(capture(&connection, "m").unwrap(), empty);
    }

    #[test]
    fn undo_delete_restores_capsule_response_and_carried_lineage() {
        let (_directory, mut connection) = fixture();
        insert_moment(&connection);
        connection.execute_batch(
            "INSERT INTO listening_capsules (id, project_id, title, created_at, updated_at) VALUES ('c', 'p', 'Capsule', 1, 1);
             INSERT INTO capsule_responses (id, capsule_id, track_id, moment_id, time_ms, state, text, created_at) VALUES ('r', 'c', 't', 'm', 42, 'idea', 'It''s a response', 2);
             INSERT INTO moments (id, track_id, lineage_id, parent_id, created_at, updated_at) VALUES ('child', 't', 'lineage', 'm', 3, 3);"
        ).unwrap();
        let before = capture(&connection, "m").unwrap();
        connection
            .execute("DELETE FROM moments WHERE id = 'm'", [])
            .unwrap();
        let after = capture(&connection, "m").unwrap();
        assert!(after.responses.is_empty());
        restore(&mut connection, &change(before.clone(), after)).unwrap();
        assert_eq!(capture(&connection, "m").unwrap(), before);
    }

    #[test]
    fn undo_rejects_external_changes_without_overwriting_them() {
        let (_directory, mut connection) = fixture();
        let empty = capture(&connection, "m").unwrap();
        insert_moment(&connection);
        let original = capture(&connection, "m").unwrap();
        connection
            .execute(
                "UPDATE moments SET text = 'External edit' WHERE id = 'm'",
                [],
            )
            .unwrap();
        let external = capture(&connection, "m").unwrap();
        assert!(restore(&mut connection, &change(empty, original)).is_err());
        assert_eq!(capture(&connection, "m").unwrap(), external);
    }

    #[test]
    fn undo_delete_rolls_back_if_capsule_was_removed() {
        let (_directory, mut connection) = fixture();
        insert_moment(&connection);
        connection.execute_batch(
            "INSERT INTO listening_capsules (id, project_id, title, created_at, updated_at) VALUES ('c', 'p', 'Capsule', 1, 1);
             INSERT INTO capsule_responses (id, capsule_id, track_id, moment_id, time_ms, state, text, created_at) VALUES ('r', 'c', 't', 'm', 42, 'idea', 'Response', 2);"
        ).unwrap();
        let before = capture(&connection, "m").unwrap();
        connection.execute_batch("DELETE FROM moments WHERE id = 'm'; DELETE FROM listening_capsules WHERE id = 'c';").unwrap();
        let after = capture(&connection, "m").unwrap();
        assert!(restore(&mut connection, &change(before, after.clone())).is_err());
        assert_eq!(capture(&connection, "m").unwrap(), after);
    }
}
