use super::*;
use symphonia::core::audio::SampleBuffer;

fn legacy_measure(path: &Path) -> Result<(f64, f64), String> {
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
#[test]
fn reused_loudness_samples_match_alpha_six_for_the_audio_corpus() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/fixtures/audio-corpus");
    let manifest: Value =
        serde_json::from_slice(&fs::read(root.join("manifest.json")).unwrap()).unwrap();
    for entry in manifest["entries"].as_array().unwrap() {
        let file = entry["file"].as_str().unwrap();
        // Identical floating point operations should produce identical LUFS
        // and true peaks, including the same unsupported/corrupt-file errors.
        assert_eq!(
            measure(&root.join(file)),
            legacy_measure(&root.join(file)),
            "{file}"
        );
    }
}
