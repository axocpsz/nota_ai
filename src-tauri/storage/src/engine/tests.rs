use std::fs;

use serde_json::json;
use tempfile::{TempDir, tempdir};

use super::*;
use crate::{Roots, saves::MAX_CHUNK};

fn setup() -> (TempDir, Storage) {
    let dir = tempdir().unwrap();
    let roots = Roots {
        config: dir.path().join("config"),
        local_data: dir.path().join("app"),
        cache: dir.path().join("cache"),
    };
    (dir, Storage::open(roots).unwrap())
}

fn request(action: &str) -> Request {
    serde_json::from_value(json!({
        "action": action, "model": "htdemucs", "device": "cpu",
        "profile": "economy", "ramMb": 8192, "vramMb": 4096,
        "progress": "__CHANNEL__:1"
    }))
    .unwrap()
}

// An isolated sine for exercising the PCM16 path, unrelated to any recording.
fn stereo_wav(frames: usize) -> Vec<u8> {
    let mut wav = Vec::with_capacity(44 + 4 * frames);
    wav.extend(b"RIFF");
    wav.extend((36 + 4 * frames as u32).to_le_bytes());
    wav.extend(b"WAVEfmt ");
    wav.extend(16_u32.to_le_bytes());
    wav.extend([1, 0, 2, 0]);
    wav.extend(44_100_u32.to_le_bytes());
    wav.extend(176_400_u32.to_le_bytes());
    wav.extend([4, 0, 16, 0]);
    wav.extend(b"data");
    wav.extend((4 * frames as u32).to_le_bytes());
    for i in 0..frames {
        let signal = (std::f64::consts::TAU * 220.0 * i as f64 / 44_100.0).sin();
        let sample = (16_000.0 * signal) as i16;
        wav.extend(sample.to_le_bytes());
        wav.extend(sample.to_le_bytes());
    }
    wav
}

#[test]
fn requires_explicit_model_selection_and_guards_against_concurrent_moves() {
    let (dir, mut store) = setup();
    assert!(store.engine_models().is_err());
    store.choose(Kind::Models, dir.path().to_owned()).unwrap();
    let lease = store.engine_models().unwrap();
    assert!(store.engine_models().is_err());
    assert!(store.choose(Kind::Models, dir.path().to_owned()).is_err());
    fs::write(
        lease
            .folder
            .join(format!("nota-model-{}.part", "a".repeat(64))),
        b"partial",
    )
    .unwrap();
    assert_eq!(store.info().unwrap().models.used_bytes, 7);
    drop(lease);
    assert!(store.engine_models().is_ok());
}

#[test]
fn validates_arguments_before_launch() {
    let bad_model = json!({
        "action":"download", "model":"../other", "device":"cpu",
        "profile":"quality", "ramMb":8192, "vramMb":4096,
    });
    assert!(serde_json::from_value::<Request>(bad_model).is_err());
    let mut task = request("separate");
    let path = Path::new("x/nota-engine.exe");
    task.device = "--models-dir".to_owned();
    assert!(task.command(path, path).is_err());
    task.device = "auto".to_owned();
    task.ram_mb = 100;
    assert!(task.command(path, path).is_err());
    task.ram_mb = 4096;
    task.model = None;
    assert!(task.command(path, path).is_err());
}

#[test]
fn rejects_partial_input_and_cleans_only_own_workspace() {
    let (dir, mut store) = setup();
    store.choose(Kind::Cache, dir.path().to_owned()).unwrap();
    let cache = store.info().unwrap().cache.path.unwrap();
    let unrelated = cache.join("unrelated");
    fs::write(&unrelated, b"preserve").unwrap();
    let engine = Engine::default();
    assert!(engine.prepare(&store, 0).is_err());
    assert!(engine.prepare(&store, 1_u64 << 33).is_err());
    engine.prepare(&store, 48).unwrap();
    engine.append(b"RIFF").unwrap();
    assert!(
        engine
            .lock()
            .unwrap()
            .work()
            .unwrap()
            .prepare_paths()
            .is_err()
    );
    assert!(engine.append(&[0_u8; 45]).is_err());
    assert!(engine.append(b"x").is_err());
    engine.prepare(&store, 48).unwrap();
    engine.append(&[0; 48]).unwrap();
    assert!(
        engine
            .lock()
            .unwrap()
            .work()
            .unwrap()
            .prepare_paths()
            .is_err()
    );
    engine.clear().unwrap();
    assert_eq!(fs::read(unrelated).unwrap(), b"preserve");
    assert_eq!(fs::read_dir(cache).unwrap().count(), 1);
}

#[test]
fn reads_only_reported_stems_in_bounded_chunks_from_generated_paths() {
    let dir = tempdir().unwrap();
    let wave = stereo_wav(MAX_CHUNK / 4);
    let mut work = Workspace::create(dir.path(), wave.len() as u64).unwrap();
    work.append(&wave[..MAX_CHUNK]).unwrap();
    work.append(&wave[MAX_CHUNK..]).unwrap();
    let (_, output) = work.prepare_paths().unwrap();
    fs::create_dir(&output).unwrap();
    let mut rows = vec![];
    for name in Model::Four.sources() {
        fs::write(output.join(format!("{name}.wav")), &wave).unwrap();
        rows.push(json!({"name":name, "path":"../../foreign.wav"}));
    }
    let mut bad = json!({"stems":rows});
    bad["stems"][0]["name"] = json!("../escape");
    assert!(work.accept(Model::Four, &mut bad).is_err());
    bad["stems"][0]["name"] = json!("bass");
    assert!(work.accept(Model::Four, &mut bad).is_err());
    let mut valid = json!({"stems":rows});
    work.accept(Model::Four, &mut valid).unwrap();
    assert_ne!(valid["stems"][0]["path"], "../../foreign.wav");
    assert!(work.read("../input", 0).is_err());
    assert_eq!(work.read("drums", 0).unwrap(), wave[..MAX_CHUNK]);
    assert_eq!(
        work.read("drums", MAX_CHUNK as u64).unwrap(),
        wave[MAX_CHUNK..]
    );
    assert!(work.read("drums", wave.len() as u64).unwrap().is_empty());
}

#[test]
fn parses_bounded_json_lines_and_rejects_missing_or_invalid_events() {
    let event = br#"{"type":"progress","stage":"verify","fraction":0.5,"device":"cpu"}
{"type":"result","models":[]}
"#;
    let result = protocol::receive(&event[..], |v| {
        assert_eq!(v["fraction"], 0.5);
        Ok(())
    })
    .unwrap();
    assert_eq!(result["type"], "result");
    assert!(protocol::receive(&event[..], |_| Err(invalid("closed"))).is_err());
    for bad in [
        "",
        "not-json",
        "{\"type\":\"result\"}\n{\"type\":\"result\"}",
        r#"{"type":"progress","stage":"load","fraction":1.2,"device":"cpu"}"#,
        r#"{"type":"error","message":"Модель не найдена"}"#,
    ] {
        assert!(protocol::receive(bad.as_bytes(), |_| Ok(())).is_err());
    }
    assert!(protocol::receive(&vec![b' '; 65537][..], |_| Ok(())).is_err());
}

#[cfg(unix)]
mod process {
    use std::os::unix::fs::{PermissionsExt, symlink};
    use std::sync::{Arc, mpsc};

    use super::*;

    // Test-only launcher. The production resolver always uses current_exe().
    fn install(dir: &TempDir, script: &str) -> PathBuf {
        let folder = dir.path().join("nota-engine");
        fs::create_dir_all(&folder).unwrap();
        let exe = folder.join("nota-engine.exe");
        fs::write(&exe, format!("#!/bin/sh\n{script}\n")).unwrap();
        fs::set_permissions(exe, fs::Permissions::from_mode(0o700)).unwrap();
        dir.path().join("nota.exe")
    }

    fn python_worker(dir: &TempDir) -> PathBuf {
        let target = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../engine/python/worker.py");
        let program = install(dir, r#"exec python3 -B ./worker.py "$@""#);
        symlink(target, dir.path().join("nota-engine/worker.py")).unwrap();
        program
    }

    #[test]
    fn runs_catalog_without_weights_and_captures_error_from_actual_python_cli() {
        let (dir, mut store) = setup();
        let app = python_worker(&dir);
        store.choose(Kind::Models, dir.path().to_owned()).unwrap();
        let engine = Engine::default();
        let result = engine
            .run_at(
                &app,
                request("list"),
                store.engine_models().unwrap(),
                |_| Ok(()),
            )
            .unwrap();
        assert_eq!(result["models"][0]["id"], "htdemucs");
        assert_eq!(result["models"][1]["id"], "htdemucs_6s");
        let error = engine
            .run_at(
                &app,
                request("verify"),
                store.engine_models().unwrap(),
                |_| Ok(()),
            )
            .unwrap_err();
        assert!(error.to_string().contains("SHA-256"));
    }

    #[test]
    fn ignores_result_if_process_fails_and_refuses_linked_executables() {
        let (dir, mut store) = setup();
        let app = install(
            &dir,
            r#"echo '{"type":"result","models":[]}'
exit 1"#,
        );
        store.choose(Kind::Models, dir.path().to_owned()).unwrap();
        let engine = Engine::default();
        assert!(
            engine
                .run_at(
                    &app,
                    request("list"),
                    store.engine_models().unwrap(),
                    |_| Ok(())
                )
                .is_err()
        );
        let exe = sibling(&app).unwrap();
        fs::remove_file(&exe).unwrap();
        symlink("/bin/true", &exe).unwrap();
        assert!(sibling(&app).is_err());
    }

    #[test]
    fn lease_ends_even_if_a_concurrent_fork_still_holds_the_descriptor() {
        let (dir, mut store) = setup();
        store.choose(Kind::Models, dir.path().to_owned()).unwrap();
        let lease = store.engine_models().unwrap();
        // Like a fork before exec, a dup keeps the same open file description.
        let inherited = lease._lock.0.try_clone().unwrap();
        assert!(store.engine_models().is_err());
        drop(lease);
        let next = store.engine_models().unwrap();
        drop(inherited);
        assert!(store.engine_models().is_err());
        drop(next);
    }

    #[test]
    fn cancellation_interrupts_a_blocked_read_and_releases_model_lock() {
        let (dir, mut store) = setup();
        let app = install(
            &dir,
            r#"echo '{"type":"progress","stage":"load","fraction":0,"device":"cpu"}'
exec sleep 30"#,
        );
        store.choose(Kind::Models, dir.path().to_owned()).unwrap();
        let lease = store.engine_models().unwrap();
        let engine = Arc::new(Engine::default());
        let worker = engine.clone();
        let (sender, receiver) = mpsc::channel();
        let handle = std::thread::spawn(move || {
            worker.run_at(&app, request("list"), lease, |_| {
                sender.send(()).unwrap();
                Ok(())
            })
        });
        receiver.recv_timeout(Duration::from_secs(3)).unwrap();
        assert!(store.engine_models().is_err());
        engine.clear().unwrap();
        assert!(store.engine_models().is_ok());
        assert!(
            handle
                .join()
                .unwrap()
                .unwrap_err()
                .to_string()
                .contains("отменена")
        );
        assert!(store.engine_models().is_ok());
    }

    #[test]
    #[ignore = "Requires CPU Demucs and verified research weights in NOTA_TEST_MODELS"]
    fn real_cpu_worker_round_trip() {
        let (dir, mut store) = setup();
        let app = python_worker(&dir);
        let source = PathBuf::from(std::env::var_os("NOTA_TEST_MODELS").expect("NOTA_TEST_MODELS"));
        store.choose(Kind::Models, dir.path().to_owned()).unwrap();
        let folder = store.engine_models().unwrap().folder;
        for entry in fs::read_dir(source).unwrap() {
            let item = entry.unwrap();
            if item.path().extension().is_some_and(|ext| ext == "th") {
                fs::copy(item.path(), folder.join(item.file_name())).unwrap();
            }
        }
        let engine = Engine::default();
        let data = stereo_wav(105_840);
        for model in [Model::Four, Model::Six] {
            engine.prepare(&store, data.len() as u64).unwrap();
            for chunk in data.chunks(65536) {
                engine.append(chunk).unwrap();
            }
            let mut action = request("separate");
            action.model = Some(model);
            let result = engine
                .run_at(&app, action, store.engine_models().unwrap(), |event| {
                    eprintln!("{event}");
                    Ok(())
                })
                .unwrap();
            assert_eq!(result["device"], "cpu");
            let mut nonzero = false;
            for name in model.sources() {
                let wave = engine.read(name, 0).unwrap();
                assert_eq!(wave.len(), data.len());
                nonzero |= wave[44..].iter().any(|b| *b != 0);
                assert!(engine.read(name, wave.len() as u64).unwrap().is_empty());
            }
            assert!(nonzero);
            engine.clear().unwrap();
            assert!(engine.read("drums", 0).is_err());
        }
    }
}
