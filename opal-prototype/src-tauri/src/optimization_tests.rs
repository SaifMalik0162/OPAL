// Reference readers copied from Alpha 6 before optimization. These stay test-only
// so the new batching path can be checked against the complete previous DTO.
use symphonia::core::audio::SampleBuffer;

#[test]
fn batched_library_matches_alpha_six_dtos_including_legacy_and_provider_rows() {
    let directory = tempdir().unwrap();
    let roots = test_roots(directory.path());
    seed_full_library(&roots);
    let connection = open_database(&roots.db_path).unwrap();
    connection.execute_batch("\
        INSERT INTO projects(id,title,created_at,updated_at,artist) VALUES
            ('empty','Empty',1,2,'Empty artist'), ('other','Other',1,2,'Another artist');
        UPDATE projects SET artist='Project artist' WHERE id='p';
        UPDATE track_groups SET artist='Group artist' WHERE id='g1';
        UPDATE tracks SET source_kind='appleMusic', provider_track_id='catalog-id',
            provider_url='https://music.apple.com/us/song/test/catalog-id',
            provider_storefront='us', provider_artist_name='Provider artist',
            provider_artwork_url='https://example.com/cover.png' WHERE id='t2';
        INSERT INTO tracks(id,project_id,group_id,title,position,version_position,is_current,
            duration_ms,format,managed_file_ref,source_hash,created_at,source_kind,
            provider_track_id,provider_url) VALUES
            ('legacy','other',NULL,'Legacy',0,0,1,1234,'WAV','audio/other/missing.wav','hash1',2,'local',NULL,NULL),
            ('spotify','other',NULL,'Link',1,0,1,0,'SPOTIFY','','',3,'spotifyLink','spotify-id','https://open.spotify.com/track/spotify-id'),
            ('shared','other','g1','Cross-project group',2,5,0,1000,'WAV','','hash2',9,'local',NULL,NULL);
        INSERT INTO notes(id,track_id,text,updated_at) VALUES ('legacy-note','legacy','Legacy note',2);
        INSERT INTO notes(id,project_id,text,updated_at) VALUES ('empty-note','empty','Empty project note',2);
        INSERT INTO moments(id,track_id,lineage_id,time_ms,state,text,is_resolved,parent_id,created_at,updated_at) VALUES
            ('tied-z','t1','lineage-1',1250,'keep','Inserted first',0,'m1',1,1),
            ('tied-a','t1','lineage-1',1250,'idea','Inserted second',1,'m1',1,1),
            ('legacy-moment','legacy','legacy-lineage',900,'change','Legacy moment',0,NULL,1,1);
        INSERT INTO sequence_transitions(id,project_id,from_group_id,to_group_id,gap_ms,note,updated_at)
            VALUES ('reverse','p','g2','g1',50,'Another transition at the same timestamp',1);
    ").unwrap();
    fs::remove_file(roots.artwork_dir.join("p/cover.png")).unwrap();
    fs::remove_file(roots.audio_dir.join("p/t3.wav")).unwrap();
    let old = legacy_load_projects(&roots).unwrap();
    let new = load_projects(&roots).unwrap();
    assert_eq!(
        serde_json::to_value(&new).unwrap(),
        serde_json::to_value(&old).unwrap()
    );
    for project in old {
        assert_eq!(
            serde_json::to_value(load_project(&connection, &roots, &project.id).unwrap()).unwrap(),
            serde_json::to_value(project).unwrap()
        );
    }
    assert_eq!(
        load_project(&connection, &roots, "missing").unwrap_err(),
        "Project no longer exists."
    );
}

#[test]
fn batched_library_handles_empty_storage_and_refreshes_after_changes() {
    let directory = tempdir().unwrap();
    let roots = test_roots(directory.path());
    initialise_storage(&roots).unwrap();
    assert!(load_projects(&roots).unwrap().is_empty());
    seed_full_library(&roots);
    let connection = open_database(&roots.db_path).unwrap();
    let before = load_projects(&roots).unwrap();
    connection
        .execute("UPDATE tracks SET is_current=0 WHERE id='t1'", [])
        .unwrap();
    connection
        .execute("UPDATE tracks SET is_current=1 WHERE id='t2'", [])
        .unwrap();
    connection
        .execute("UPDATE notes SET text='Changed note' WHERE id='nt'", [])
        .unwrap();
    connection
        .execute("UPDATE moments SET is_resolved=1 WHERE id='m1'", [])
        .unwrap();
    let after = load_projects(&roots).unwrap();
    assert_ne!(
        serde_json::to_value(before).unwrap(),
        serde_json::to_value(&after).unwrap()
    );
    assert_eq!(
        serde_json::to_value(after).unwrap(),
        serde_json::to_value(legacy_load_projects(&roots).unwrap()).unwrap()
    );
}

#[test]
fn reused_waveform_samples_match_alpha_six_bytes_and_errors_for_the_audio_corpus() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/fixtures/audio-corpus");
    let manifest: serde_json::Value =
        serde_json::from_slice(&fs::read(root.join("manifest.json")).unwrap()).unwrap();
    for entry in manifest["entries"].as_array().unwrap() {
        let file = entry["file"].as_str().unwrap();
        for length in [0, 72, 192] {
            assert_eq!(
                decode_audio_waveform(&root.join(file), length),
                legacy_decode_audio_waveform(&root.join(file), length),
                "{file}: {length} bars"
            );
        }
    }
}

#[test]
#[ignore = "manual before/after timing on isolated synthetic library"]
fn benchmark_batched_library_against_alpha_six() {
    let directory = tempdir().unwrap();
    let roots = test_roots(directory.path());
    initialise_storage(&roots).unwrap();
    let connection = open_database(&roots.db_path).unwrap();
    connection.execute_batch("\
        WITH RECURSIVE n(i) AS (VALUES(0) UNION ALL SELECT i+1 FROM n WHERE i<29)
        INSERT INTO projects(id,title,created_at,updated_at) SELECT 'p'||i,'Project '||i,1,i FROM n;
        WITH RECURSIVE n(i) AS (VALUES(0) UNION ALL SELECT i+1 FROM n WHERE i<599)
        INSERT INTO track_groups(id,project_id,title,position,created_at) SELECT 'g'||i,'p'||(i/20),'Group '||i,i%20,1 FROM n;
        WITH RECURSIVE n(i) AS (VALUES(0) UNION ALL SELECT i+1 FROM n WHERE i<2999)
        INSERT INTO tracks(id,project_id,group_id,title,position,version_position,is_current,duration_ms,format,managed_file_ref,source_hash,created_at)
        SELECT 't'||i,'p'||(i/100),'g'||(i/5),'Track '||i,i%100,i%5,i%5=0,1234,'WAV','audio/missing-'||i,'hash-'||i,i FROM n;
        INSERT INTO notes(id,track_id,text,updated_at) SELECT 'n'||id,id,'Note '||id,1 FROM tracks;
        INSERT INTO moments(id,track_id,lineage_id,time_ms,state,text,created_at,updated_at)
        SELECT 'm'||id,id,'lineage-'||id,500,'idea','Moment '||id,1,1 FROM tracks;
    ").unwrap();
    let mut old_times = Vec::new();
    let mut new_times = Vec::new();
    for _ in 0..3 {
        let start = Instant::now();
        let old = legacy_load_projects(&roots).unwrap();
        old_times.push(start.elapsed().as_secs_f64() * 1000.0);
        let start = Instant::now();
        let new = load_projects(&roots).unwrap();
        new_times.push(start.elapsed().as_secs_f64() * 1000.0);
        assert_eq!(
            serde_json::to_value(old).unwrap(),
            serde_json::to_value(new).unwrap()
        );
    }
    old_times.sort_by(f64::total_cmp);
    new_times.sort_by(f64::total_cmp);
    println!(
        "30 projects / 3000 tracks / notes + moments: old median {:.2} ms; batched median {:.2} ms",
        old_times[1], new_times[1]
    );
}

fn legacy_load_project(
    connection: &Connection,
    roots: &StorageRoots,
    project_id: &str,
) -> Result<ProjectDto, String> {
    let project = connection
    .query_row(
      "SELECT id, title, description, artwork_ref, created_at, updated_at FROM projects WHERE id = ?1",
      params![project_id],
      |row| {
        Ok((
          row.get::<_, String>(0)?,
          row.get::<_, String>(1)?,
          row.get::<_, String>(2)?,
          row.get::<_, Option<String>>(3)?,
          row.get::<_, i64>(4)?,
          row.get::<_, i64>(5)?,
        ))
      },
    )
    .optional()
    .map_err(|error| format!("Could not load project: {error}"))?
    .ok_or_else(|| "Project no longer exists.".to_string())?;

    let mut statement = connection
        .prepare(
            "SELECT
                t.id,
                t.project_id,
                COALESCE(t.group_id, t.id) AS group_id,
                COALESCE(g.title, t.title) AS group_title,
                t.title AS source_title,
                COALESCE(g.position, t.position) AS group_position,
                COALESCE(t.version_name, 'Original') AS version_name,
                COALESCE(t.version_position, 0) AS version_position,
                COALESCE(t.is_current, 1) AS is_current,
                (
                    SELECT COUNT(*)
                    FROM tracks sibling
                    WHERE COALESCE(sibling.group_id, sibling.id) = COALESCE(t.group_id, t.id)
                ) AS version_count,
                t.duration_ms,
                t.format,
                t.managed_file_ref,
                COALESCE(g.created_at, t.created_at) AS group_created_at,
                (SELECT MAX(sibling.created_at)
                 FROM tracks sibling
                 WHERE COALESCE(sibling.group_id, sibling.id) = COALESCE(t.group_id, t.id)) AS group_updated_at,
                t.file_created_at,
                t.file_modified_at,
                t.original_file_name,
                t.source_kind,
                t.provider_track_id,
                t.provider_url,
                t.provider_storefront,
                t.provider_artist_name,
                t.provider_artwork_url,
                COALESCE(g.artist, '')
             FROM tracks t
             LEFT JOIN track_groups g ON g.id = t.group_id
             WHERE t.project_id = ?1
             ORDER BY COALESCE(g.position, t.position) ASC,
                      COALESCE(t.version_position, 0) ASC,
                      t.position ASC",
        )
        .map_err(|error| format!("Could not load project tracks: {error}"))?;
    let tracks = statement
        .query_map(params![project_id], |row| track_from_row(row, roots))
        .map_err(|error| format!("Could not read project tracks: {error}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| format!("Could not decode project tracks: {error}"))?;
    let mut tracks = tracks;
    for track in &mut tracks {
        track.note = load_track_note(connection, &track.id)?;
        track.moments = load_track_moments(connection, &track.id)?;
    }
    let project_note = load_project_note(connection, project_id)?;
    let transitions = load_project_transitions(connection, project_id)?;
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
        artist: connection
            .query_row(
                "SELECT artist FROM projects WHERE id=?1",
                [project_id],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?,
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
        project_note,
        transitions,
    })
}

fn legacy_load_projects(roots: &StorageRoots) -> Result<Vec<ProjectDto>, String> {
    let connection = open_database(&roots.db_path)?;
    let mut statement = connection
        .prepare("SELECT id FROM projects ORDER BY updated_at DESC, created_at DESC")
        .map_err(|error| format!("Could not load OPAL projects: {error}"))?;
    let ids = statement
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(|error| format!("Could not read OPAL projects: {error}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| format!("Could not decode OPAL projects: {error}"))?;
    ids.iter()
        .map(|id| legacy_load_project(&connection, roots, id))
        .collect()
}

fn legacy_decode_audio_waveform(path: &Path, length: usize) -> Result<Vec<u8>, String> {
    let source = File::open(path).map_err(|error| format!("Could not open audio file: {error}"))?;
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
        let mut samples = SampleBuffer::<f32>::new(decoded.capacity() as u64, *decoded.spec());
        samples.copy_interleaved_ref(decoded);
        let interleaved = samples.samples();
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
