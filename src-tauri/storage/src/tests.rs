use super::*;
use sha2::{Digest, Sha256};
use tempfile::{TempDir, tempdir};

const KEY: &str = "efa1cf447a50e27e0e9ce3206f2f43870c23c1750f1f95db3b69a48ba11e377d";

fn setup() -> (TempDir, Storage) {
    let dir = tempdir().unwrap();
    let roots = Roots {
        config: dir.path().join("cfg"),
        local_data: dir.path().join("app"),
        cache: dir.path().join("cache"),
    };
    (dir, Storage::open(roots).unwrap())
}

fn directory(store: &Storage, kind: Kind) -> PathBuf {
    store.directory(kind).unwrap().path
}

fn new_volume(temp: &TempDir, name: &str) -> PathBuf {
    let path = temp.path().join(name);
    fs::create_dir(&path).unwrap();
    path
}

fn model_name(bytes: &[u8]) -> String {
    format!("nota-model-{}.onnx", hex::encode(Sha256::digest(bytes)))
}

#[test]
fn no_model_location_until_opt_in() {
    let (_temp, store) = setup();
    let info = store.info().unwrap();
    assert!(info.models.path.is_none());
    assert!(info.models.free_bytes.is_none());
    assert!(info.projects.path.unwrap().is_dir());
    assert!(info.cache.path.as_ref().unwrap().is_dir());
    assert!(info.cache.free_bytes.unwrap() > 0);
    let json = serde_json::to_value(info.cache).unwrap();
    assert_eq!(json["usedBytes"], 0);
    assert!(json["freeBytes"].is_number());
}

#[test]
fn selection_survives_restart_and_counts_projects_only() {
    let (temp, mut store) = setup();
    let selected = new_volume(&temp, "Мои проекты");
    store.choose(Kind::Projects, selected.clone()).unwrap();
    let projects = directory(&store, Kind::Projects);
    assert_eq!(projects, selected.join("Nota").join("Projects"));
    fs::write(projects.join("one.nota"), b"12").unwrap();
    fs::write(projects.join("two.NOTA"), b"345").unwrap();
    fs::write(projects.join("readme.txt"), b"other").unwrap();
    let roots = store.roots.clone();
    drop(store);
    let reopened = Storage::open(roots).unwrap();
    let info = reopened.info().unwrap();
    assert_eq!(info.projects.path, Some(projects));
    assert_eq!(info.projects.used_bytes, 5);
}

#[test]
fn cache_misses_overwrites_and_validates_keys() {
    let (_temp, store) = setup();
    assert_eq!(store.read_cache(KEY).unwrap(), None);
    assert!(store.write_cache("../f", "{}").is_err());
    assert!(store.read_cache(&"g".repeat(64)).is_err());
    assert!(store.write_cache(KEY, "not json").is_err());
    store.write_cache(KEY, "[]").unwrap();
    store.write_cache(KEY, r#"{"notes":[]}"#).unwrap();
    assert_eq!(
        store
            .read_cache(&KEY.to_ascii_uppercase())
            .unwrap()
            .as_deref(),
        Some(r#"{"notes":[]}"#)
    );
    assert!(store.info().unwrap().cache.used_bytes > 0);
    store.clear_cache().unwrap();
    assert_eq!(store.info().unwrap().cache.used_bytes, 0);
}

#[test]
fn cache_clear_preserves_foreign_files_and_subdirectories() {
    let (temp, mut store) = setup();
    store
        .choose(Kind::Cache, new_volume(&temp, "other"))
        .unwrap();
    store.write_cache(KEY, "{}").unwrap();
    let root = directory(&store, Kind::Cache);
    let name = format!("nota-cache-{}.bin", "a".repeat(64));
    let foreign = root.join(name);
    fs::write(&foreign, b"private").unwrap();
    let nested = root.join("child");
    fs::create_dir(&nested).unwrap();
    let nested_entry = nested.join(format!("nota-cache-{KEY}.bin"));
    fs::write(&nested_entry, b"NOTA-CACHE/1\n{}").unwrap();
    assert!(store.write_cache(&"a".repeat(64), "{}").is_err());
    store.clear_cache().unwrap();
    assert_eq!(fs::read(foreign).unwrap(), b"private");
    assert!(nested_entry.exists());
    assert_eq!(store.read_cache(KEY).unwrap(), None);
}

#[test]
fn corrupt_json_is_a_cache_miss() {
    let (_temp, store) = setup();
    store.write_cache(KEY, "{}").unwrap();
    let path = directory(&store, Kind::Cache).join(format!("nota-cache-{KEY}.bin"));
    fs::write(&path, b"NOTA-CACHE/1\n{").unwrap();
    assert_eq!(store.read_cache(KEY).unwrap(), None);
    store.write_cache(KEY, "[]").unwrap();
    assert_eq!(store.read_cache(KEY).unwrap().as_deref(), Some("[]"));
}

#[test]
fn refuses_non_absolute_and_nonexistent_selected_directories() {
    let (temp, mut store) = setup();
    let before = directory(&store, Kind::Projects);
    assert!(store.choose(Kind::Projects, PathBuf::from("..")).is_err());
    assert!(
        store
            .choose(Kind::Projects, temp.path().join("absent"))
            .is_err()
    );
    assert_eq!(before, directory(&store, Kind::Projects));
}

#[test]
fn migrates_verified_models_and_skips_user_files() {
    let (temp, mut store) = setup();
    let old = new_volume(&temp, "old");
    store.choose(Kind::Models, old.clone()).unwrap();
    let name = model_name(b"model");
    let source = directory(&store, Kind::Models);
    fs::write(source.join(&name), b"model").unwrap();
    fs::write(source.join("other.onnx"), b"unrelated").unwrap();
    store.choose(Kind::Models, old).unwrap();
    assert!(source.join(&name).exists());
    store
        .choose(Kind::Models, new_volume(&temp, "new"))
        .unwrap();
    let target = directory(&store, Kind::Models);
    assert_eq!(fs::read(target.join(&name)).unwrap(), b"model");
    assert_eq!(store.info().unwrap().models.used_bytes, 5);
    assert!(source.join("other.onnx").exists());
    assert!(!source.join(name).exists());
}

#[test]
fn transfer_error_preserves_current_choice_and_originals() {
    let (temp, mut store) = setup();
    store
        .choose(Kind::Models, new_volume(&temp, "old"))
        .unwrap();
    let name = model_name(b"model");
    let source = directory(&store, Kind::Models);
    fs::write(source.join(&name), b"broken").unwrap();
    let next = new_volume(&temp, "new");
    assert!(store.choose(Kind::Models, next.clone()).is_err());
    assert_eq!(directory(&store, Kind::Models), source);
    assert_eq!(fs::read(source.join(&name)).unwrap(), b"broken");
    let target = next.join("Nota").join("Models").join(&name);
    assert!(!target.exists());
    fs::write(source.join(&name), b"model").unwrap();
    fs::write(&target, b"foreign").unwrap();
    assert!(store.choose(Kind::Models, next.clone()).is_err());
    assert_eq!(fs::read(&target).unwrap(), b"foreign");
    fs::write(&target, b"model").unwrap();
    store.choose(Kind::Models, next).unwrap();
    assert!(!source.join(name).exists());
    assert!(target.exists());
}

#[cfg(unix)]
#[test]
fn never_follows_symbolic_links_during_cleanup_or_writes() {
    use std::os::unix::fs::symlink;
    let (temp, mut store) = setup();
    let target = temp.path().join("data");
    fs::write(&target, b"NOTA-CACHE/1\n[]").unwrap();
    let root = store.info().unwrap().cache.path.unwrap();
    let link = root.join(format!("nota-cache-{KEY}.bin"));
    symlink(&target, &link).unwrap();
    assert!(store.write_cache(KEY, "{}").is_err());
    assert!(store.read_cache(KEY).is_err());
    store.clear_cache().unwrap();
    assert!(link.is_symlink());
    assert_eq!(fs::read(&target).unwrap(), b"NOTA-CACHE/1\n[]");
    let selected = new_volume(&temp, "linked");
    symlink(temp.path(), selected.join("Nota")).unwrap();
    assert!(store.choose(Kind::Cache, selected).is_err());
}

#[test]
fn piano_checks_only_the_selected_folder_and_preserves_invalid_files() {
    let (temp, mut store) = setup();
    assert!(!store.piano_available().unwrap());
    assert!(store.read_piano().is_err());
    let selected = new_volume(&temp, "инструменты");
    fs::write(selected.join(piano::NAME), b"outside").unwrap();
    store.choose(Kind::Models, selected.clone()).unwrap();
    assert!(!store.piano_available().unwrap());
    let models = directory(&store, Kind::Models);
    assert_eq!(models, selected.join("Nota").join("Models"));
    let file = models.join(piano::NAME);
    fs::write(&file, b"incomplete").unwrap();
    fs::write(models.join("ignored.onnx"), b"foreign").unwrap();
    assert!(!store.piano_available().unwrap());
    assert!(store.read_piano().is_err());
    assert_eq!(store.info().unwrap().models.used_bytes, 10);
    assert!(
        store
            .choose(Kind::Models, new_volume(&temp, "new"))
            .is_err()
    );
    assert_eq!(fs::read(file).unwrap(), b"incomplete");
    assert_eq!(directory(&store, Kind::Models), models);
}

#[test]
fn piano_rejects_correctly_sized_but_unverified_data() {
    let (temp, mut store) = setup();
    store
        .choose(Kind::Models, new_volume(&temp, "local"))
        .unwrap();
    let path = directory(&store, Kind::Models).join(piano::NAME);
    File::create(path).unwrap().set_len(piano::SIZE).unwrap();
    assert!(store.piano_available().unwrap());
    assert!(
        store
            .read_piano()
            .unwrap_err()
            .to_string()
            .contains("SHA-256")
    );
}

#[cfg(unix)]
#[test]
fn piano_does_not_follow_links() {
    use std::os::unix::fs::symlink;
    let (temp, mut store) = setup();
    store
        .choose(Kind::Models, new_volume(&temp, "local"))
        .unwrap();
    let target = temp.path().join("other.onnx");
    File::create(&target).unwrap().set_len(piano::SIZE).unwrap();
    symlink(target, directory(&store, Kind::Models).join(piano::NAME)).unwrap();
    assert!(store.piano_available().is_err());
    assert!(store.read_piano().is_err());
}

#[test]
#[ignore = "Requires the optional ONNX file at NOTA_TEST_PIANO"]
fn verified_piano_survives_model_move_and_restart() {
    let (temp, mut store) = setup();
    store
        .choose(Kind::Models, new_volume(&temp, "old"))
        .unwrap();
    let original = directory(&store, Kind::Models).join(piano::NAME);
    let source = std::env::var_os("NOTA_TEST_PIANO").expect("NOTA_TEST_PIANO");
    fs::copy(source, &original).unwrap();
    assert!(store.piano_available().unwrap());
    assert_eq!(store.read_piano().unwrap().len() as u64, piano::SIZE);
    store
        .choose(Kind::Models, new_volume(&temp, "new"))
        .unwrap();
    assert!(!original.exists());
    let roots = store.roots.clone();
    drop(store);
    let reopened = Storage::open(roots).unwrap();
    assert_eq!(reopened.info().unwrap().models.used_bytes, piano::SIZE);
    assert_eq!(reopened.read_piano().unwrap().len() as u64, piano::SIZE);
}
