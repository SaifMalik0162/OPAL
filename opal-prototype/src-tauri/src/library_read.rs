use super::*;

pub(super) fn load_project(
    connection: &Connection,
    roots: &StorageRoots,
    project_id: &str,
) -> Result<ProjectDto, String> {
    read_projects(connection, roots, Some(project_id))?
        .pop()
        .ok_or_else(|| "Project no longer exists.".to_string())
}

pub(super) fn load_projects(roots: &StorageRoots) -> Result<Vec<ProjectDto>, String> {
    let connection = open_database(&roots.db_path)?;
    read_projects(&connection, roots, None)
}

// Keep the DTO and ordering shared between single-project mutation responses and
// full-library reads. A nonempty library needs five queries, with no per-track
// note/moment queries or correlated version aggregates.
fn read_projects(
    connection: &Connection,
    roots: &StorageRoots,
    project_id: Option<&str>,
) -> Result<Vec<ProjectDto>, String> {
    let project_filter = if project_id.is_some() {
        "WHERE id = ?1"
    } else {
        ""
    };
    let mut statement = connection
        .prepare(&format!(
            "SELECT id, title, description, artwork_ref, created_at, updated_at, artist
             FROM projects {project_filter} ORDER BY updated_at DESC, created_at DESC"
        ))
        .map_err(|error| format!("Could not load OPAL projects: {error}"))?;
    let rows = statement
        .query_map(rusqlite::params_from_iter(project_id), |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, Option<String>>(3)?,
                row.get::<_, i64>(4)?,
                row.get::<_, i64>(5)?,
                row.get::<_, String>(6)?,
            ))
        })
        .map_err(|error| format!("Could not read OPAL projects: {error}"))?;
    let projects = rows
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| format!("Could not decode OPAL projects: {error}"))?;
    if projects.is_empty() {
        return Ok(Vec::new());
    }

    let track_filter = if project_id.is_some() {
        "WHERE t.project_id = ?1"
    } else {
        ""
    };
    let mut statement = connection
        .prepare(&format!(
            "WITH version_stats AS (
                SELECT COALESCE(group_id, id) AS group_id,
                       COUNT(*) AS version_count, MAX(created_at) AS updated_at
                FROM tracks GROUP BY COALESCE(group_id, id)
             )
             SELECT t.id, t.project_id, COALESCE(t.group_id, t.id),
                    COALESCE(g.title, t.title), t.title,
                    COALESCE(g.position, t.position),
                    COALESCE(t.version_name, 'Original'),
                    COALESCE(t.version_position, 0), COALESCE(t.is_current, 1),
                    v.version_count, t.duration_ms, t.format, t.managed_file_ref,
                    COALESCE(g.created_at, t.created_at), v.updated_at,
                    t.file_created_at, t.file_modified_at, t.original_file_name,
                    t.source_kind, t.provider_track_id, t.provider_url,
                    t.provider_storefront, t.provider_artist_name, t.provider_artwork_url,
                    COALESCE(g.artist, '')
             FROM tracks t
             LEFT JOIN track_groups g ON g.id = t.group_id
             JOIN version_stats v ON v.group_id = COALESCE(t.group_id, t.id)
             {track_filter}
             ORDER BY t.project_id, COALESCE(g.position, t.position),
                      COALESCE(t.version_position, 0), t.position"
        ))
        .map_err(|error| format!("Could not load project tracks: {error}"))?;
    let rows = statement
        .query_map(rusqlite::params_from_iter(project_id), |row| {
            track_from_row(row, roots)
        })
        .map_err(|error| format!("Could not read project tracks: {error}"))?;
    let mut tracks_by_project: HashMap<String, Vec<TrackDto>> = HashMap::new();
    for row in rows {
        let track = row.map_err(|error| format!("Could not decode project tracks: {error}"))?;
        tracks_by_project
            .entry(track.project_id.clone())
            .or_default()
            .push(track);
    }

    let note_filter = if project_id.is_some() {
        "WHERE project_id = ?1 OR track_id IN (SELECT id FROM tracks WHERE project_id = ?1)"
    } else {
        ""
    };
    let mut statement = connection
        .prepare(&format!(
            "SELECT id, project_id, track_id, text, updated_at FROM notes {note_filter}"
        ))
        .map_err(|error| format!("Could not load project notes: {error}"))?;
    let rows = statement
        .query_map(rusqlite::params_from_iter(project_id), note_from_row)
        .map_err(|error| format!("Could not read project notes: {error}"))?;
    let mut project_notes = HashMap::new();
    let mut track_notes = HashMap::new();
    for row in rows {
        let note = row.map_err(|error| format!("Could not decode project notes: {error}"))?;
        if let Some(id) = &note.project_id {
            project_notes.insert(id.clone(), note);
        } else if let Some(id) = &note.track_id {
            track_notes.insert(id.clone(), note);
        }
    }

    let moment_filter = if project_id.is_some() {
        "WHERE track_id IN (SELECT id FROM tracks WHERE project_id = ?1)"
    } else {
        ""
    };
    let mut statement = connection
        .prepare(&format!(
            "SELECT id, track_id, lineage_id, time_ms, state, text, is_resolved,
                    parent_id, created_at, updated_at FROM moments {moment_filter}
             ORDER BY track_id, time_ms ASC, created_at ASC"
        ))
        .map_err(|error| format!("Could not load track moments: {error}"))?;
    let rows = statement
        .query_map(rusqlite::params_from_iter(project_id), moment_from_row)
        .map_err(|error| format!("Could not read track moments: {error}"))?;
    let mut moments_by_track: HashMap<String, Vec<MomentDto>> = HashMap::new();
    for row in rows {
        let moment = row.map_err(|error| format!("Could not decode track moments: {error}"))?;
        moments_by_track
            .entry(moment.track_id.clone())
            .or_default()
            .push(moment);
    }

    let transition_filter = if project_id.is_some() {
        "WHERE project_id = ?1"
    } else {
        ""
    };
    let mut statement = connection
        .prepare(&format!(
            "SELECT id, project_id, from_group_id, to_group_id, gap_ms, note, updated_at
             FROM sequence_transitions {transition_filter} ORDER BY project_id, updated_at ASC"
        ))
        .map_err(|error| format!("Could not load sequence transitions: {error}"))?;
    let rows = statement
        .query_map(rusqlite::params_from_iter(project_id), transition_from_row)
        .map_err(|error| format!("Could not read sequence transitions: {error}"))?;
    let mut transitions_by_project: HashMap<String, Vec<TransitionDto>> = HashMap::new();
    for row in rows {
        let transition =
            row.map_err(|error| format!("Could not decode sequence transitions: {error}"))?;
        transitions_by_project
            .entry(transition.project_id.clone())
            .or_default()
            .push(transition);
    }

    projects
        .into_iter()
        .map(|project| {
            let mut tracks = tracks_by_project.remove(&project.0).unwrap_or_default();
            for track in &mut tracks {
                track.note = track_notes.remove(&track.id);
                track.moments = moments_by_track.remove(&track.id).unwrap_or_default();
            }
            let group_count = tracks
                .iter()
                .map(|track| track.group_id.as_str())
                .collect::<HashSet<_>>()
                .len();
            let duration_ms = tracks
                .iter()
                .filter(|track| track.is_current)
                .map(|track| track.duration_ms)
                .sum();
            let artwork_path = project
                .3
                .as_ref()
                .map(|reference| roots.root.join(reference))
                .filter(|path| path.is_file());
            Ok(ProjectDto {
                project_note: project_notes.remove(&project.0),
                transitions: transitions_by_project
                    .remove(&project.0)
                    .unwrap_or_default(),
                artist: project.6,
                id: project.0,
                title: project.1,
                description: project.2,
                artwork_ref: project.3,
                artwork_path: artwork_path.map(|path| path.to_string_lossy().into_owned()),
                created_at: project.4,
                updated_at: project.5,
                year: year_label(project.4),
                updated: updated_label(project.5),
                type_label: project_type(group_count),
                count: group_count,
                duration_ms,
                duration: format_project_duration(duration_ms),
                tracks,
            })
        })
        .collect()
}
