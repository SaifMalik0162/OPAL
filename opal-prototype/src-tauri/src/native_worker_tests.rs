#[test]
fn native_worker_runs_off_caller_and_preserves_domain_errors() {
    let caller = std::thread::current().id();
    let worker =
        tauri::async_runtime::block_on(run_library_task(
            "Test",
            || Ok(std::thread::current().id()),
        ))
        .unwrap();
    assert_ne!(caller, worker);
    let error = tauri::async_runtime::block_on(run_library_task("Test", || {
        Err::<(), _>("Existing domain error".to_string())
    }))
    .unwrap_err();
    assert_eq!(error, "Existing domain error");
}

#[test]
fn a_queued_library_worker_does_not_block_its_caller() {
    use std::sync::mpsc;
    use std::time::Duration;
    let operation = lock_library_operation().unwrap();
    let (queued_tx, queued_rx) = mpsc::channel();
    let (done_tx, done_rx) = mpsc::channel();
    let pending = tauri::async_runtime::spawn(async move {
        run_library_task("Queued test", move || {
            queued_tx.send(()).unwrap();
            let _operation = lock_library_operation()?;
            done_tx.send(()).unwrap();
            Ok(())
        })
        .await
    });
    let queued = queued_rx.recv_timeout(Duration::from_secs(5));
    let waiting = done_rx.try_recv();
    drop(operation);
    assert!(queued.is_ok());
    assert!(matches!(waiting, Err(mpsc::TryRecvError::Empty)));
    done_rx.recv_timeout(Duration::from_secs(5)).unwrap();
    tauri::async_runtime::block_on(pending).unwrap().unwrap();
}

fn assert_waveform_pins_open_asset(restore_directory: bool) {
    use std::sync::mpsc;
    use std::time::Duration;
    let directory = tempdir().unwrap();
    let roots = test_roots(directory.path());
    let relative = "audio/project/source.wav";
    let path = roots.root.join(relative);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    let corpus = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../tests/fixtures/audio-corpus/pcm-16bit-44k1.wav");
    fs::copy(corpus, &path).unwrap();
    let expected = decode_audio_waveform(&path, 192).unwrap();
    let (opened_tx, opened_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let analysis_roots = roots.clone();
    let analysis = std::thread::spawn(move || {
        with_managed_audio_source(
            || Ok(analysis_roots),
            relative,
            |source, path| {
                opened_tx.send(()).unwrap();
                release_rx.recv().unwrap();
                decode_audio_waveform_source(source, path, 192)
            },
        )
    });
    opened_rx.recv_timeout(Duration::from_secs(5)).unwrap();
    let (changed_tx, changed_rx) = mpsc::channel();
    let mutation = std::thread::spawn(move || {
        let _operation = lock_library_operation().unwrap();
        if restore_directory {
            fs::rename(&roots.audio_dir, roots.root.join("old-audio")).unwrap();
            fs::create_dir_all(path.parent().unwrap()).unwrap();
        } else {
            fs::remove_file(&path).unwrap();
        }
        fs::write(path, b"a different, corrupt replacement file").unwrap();
        changed_tx.send(()).unwrap();
    });
    let changed_during_analysis = changed_rx.recv_timeout(Duration::from_secs(5));
    // Always release the decoder, including on a lock-scope regression.
    release_tx.send(()).unwrap();
    let actual = analysis.join().unwrap().unwrap();
    mutation.join().unwrap();
    assert!(
        changed_during_analysis.is_ok(),
        "library mutation waited for waveform decoding"
    );
    assert_eq!(actual, expected, "analysis followed a replaced pathname");
}

#[test]
fn waveform_releases_library_lock_and_survives_delete_and_replacement() {
    assert_waveform_pins_open_asset(false);
}

#[test]
fn waveform_releases_library_lock_and_survives_restore_directory_swap() {
    assert_waveform_pins_open_asset(true);
}

#[test]
fn managed_waveform_keeps_missing_unsupported_and_unsafe_path_errors() {
    let directory = tempdir().unwrap();
    let roots = test_roots(directory.path());
    fs::create_dir_all(&roots.audio_dir).unwrap();
    fs::write(roots.audio_dir.join("unsupported.txt"), b"not audio").unwrap();
    for (path, expected) in [
        ("audio/missing.wav", "This managed audio file is missing."),
        (
            "audio/unsupported.txt",
            "This file type isn’t supported for audio analysis.",
        ),
        (
            "../outside.wav",
            "That managed path is not inside OPAL storage.",
        ),
    ] {
        let result = with_managed_audio_source(
            || Ok(roots.clone()),
            path,
            |_, _| -> Result<(), String> { panic!("invalid source reached the decoder") },
        );
        assert_eq!(result.unwrap_err(), expected);
    }
}
