//! 设置窗口只指定操作，不接受外部文件、网址或注册表路径。
use super::{HOST, ORIGIN, TEST_HOST};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    fs,
    io::{self, Write},
    os::windows::fs::MetadataExt,
    path::Path,
};
use tauri_plugin_opener::OpenerExt;
use winreg::{
    enums::{HKEY_CURRENT_USER, KEY_QUERY_VALUE, KEY_SET_VALUE},
    RegKey,
};

const MANIFEST: &str = include_str!("../../../extensions/chrome/manifest.json");
const WORKER: &str = include_str!("../../../extensions/chrome/worker.js");
static TEST_WORKER: std::sync::LazyLock<String> =
    std::sync::LazyLock::new(|| WORKER.replacen(HOST, TEST_HOST, 1));

// 测试版沿用旧助手名，已加载的扩展无需重新注册。
fn host_for(exe: &Path) -> &'static str {
    if crate::instance_id::instance_suffix_from_exe_path(exe).is_empty() {
        HOST
    } else {
        TEST_HOST
    }
}

fn files(host: &str) -> [(&'static str, &'static [u8]); 4] {
    let worker = if host == TEST_HOST {
        TEST_WORKER.as_str()
    } else {
        WORKER
    };
    [
        ("worker.js", worker.as_bytes()),
        (
            "capture.js",
            include_bytes!("../../../extensions/chrome/capture.js"),
        ),
        (
            "icon.png",
            include_bytes!("../../../extensions/chrome/icon.png"),
        ),
        ("manifest.json", MANIFEST.as_bytes()),
    ]
}

#[derive(Deserialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Action {
    Status,
    Register,
    Unregister,
    UpdateFiles,
    OpenFolder,
}
#[derive(Serialize)]
pub(crate) struct Snapshot {
    registration: &'static str,
    files: &'static str,
    folder: String,
    version: String,
    backup: Option<String>,
}

fn metadata(path: &Path) -> io::Result<Option<fs::Metadata>> {
    match path.symlink_metadata() {
        Ok(m) => Ok(Some(m)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}
fn regular(m: &fs::Metadata, directory: bool) -> bool {
    m.file_attributes() & 0x400 == 0 && m.is_dir() == directory // FILE_ATTRIBUTE_REPARSE_POINT
}
fn write_atomic(path: &Path, data: &[u8]) -> io::Result<()> {
    let mut temp = tempfile::NamedTempFile::new_in(path.parent().unwrap())?;
    temp.write_all(data)?;
    temp.persist(path).map_err(|e| e.error)?;
    Ok(())
}
fn file_state(dir: &Path, host: &str) -> io::Result<&'static str> {
    let Some(root) = metadata(dir)? else {
        return Ok("absent");
    };
    if !regular(&root, true) {
        return Ok("conflict");
    }
    let mut state = "ready";
    for (name, bytes) in files(host) {
        let path = dir.join(name);
        match metadata(&path)? {
            Some(m) if !regular(&m, false) => return Ok("conflict"),
            None => state = "missing",
            Some(m) if m.len() != bytes.len() as u64 || fs::read(&path)? != bytes => {
                if state == "ready" {
                    state = "changed";
                }
            }
            _ => {}
        }
    }
    Ok(state)
}
fn restore(dir: &Path, host: &str) -> io::Result<Option<String>> {
    match file_state(dir, host)? {
        "ready" => return Ok(None),
        "conflict" => return Err(io::Error::other("扩展目录存在同名目录或链接，请手动检查。")),
        _ => {}
    }
    fs::create_dir_all(dir)?;
    // Back up every replacement before the first write. Leave unrelated files alone.
    let mut backup = None;
    let mut changes = vec![];
    for (name, bytes) in files(host) {
        let path = dir.join(name);
        let existed = path.try_exists()?;
        if existed {
            if fs::read(&path)? == bytes {
                continue;
            }
            if backup.is_none() {
                backup = Some(
                    tempfile::Builder::new()
                        .prefix("Extension-backup-")
                        .tempdir_in(dir.parent().unwrap())?,
                );
            }
            fs::copy(&path, backup.as_ref().unwrap().path().join(name))?;
        }
        changes.push((name, bytes, existed));
    }
    let backup = backup.map(|t| t.keep());
    for (i, &(name, bytes, _)) in changes.iter().enumerate() {
        if let Err(e) = write_atomic(&dir.join(name), bytes) {
            for &(prev, _, existed) in &changes[..i] {
                if existed {
                    let _ = fs::copy(backup.as_ref().unwrap().join(prev), dir.join(prev));
                } else {
                    let _ = fs::remove_file(dir.join(prev));
                }
            }
            return Err(io::Error::other(format!(
                "写入 {name} 失败：{e}。请检查扩展目录后重试。"
            )));
        }
    }
    Ok(backup.map(|p| p.display().to_string()))
}

fn registered(root: &RegKey, key: &str) -> io::Result<Option<String>> {
    match root
        .open_subkey(key)
        .and_then(|k| k.get_value::<String, _>(""))
    {
        Ok(path) => Ok(Some(path)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}
fn registration(root: &RegKey, key: &str, exe: &Path, action: Action) -> io::Result<&'static str> {
    let host = host_for(exe);
    let file = exe.with_file_name(if host == TEST_HOST {
        "livebell-chrome-host.json"
    } else {
        "livebell-chrome.json"
    });
    let target = file.to_string_lossy();
    let current = registered(root, key)?;
    let foreign = current
        .as_ref()
        .is_some_and(|p| !p.eq_ignore_ascii_case(&target));
    if foreign || metadata(&file)?.is_some_and(|m| !regular(&m, false)) {
        return if matches!(action, Action::Register | Action::Unregister) {
            Err(io::Error::other("同名助手指向其他位置或文件异常，未修改。"))
        } else {
            Ok("conflict")
        };
    }
    let expected = json!({"name":host,"description":"LiveBell Chrome","path":exe,"type":"stdio","allowed_origins":[ORIGIN]});
    if action == Action::Register {
        write_atomic(&file, &serde_json::to_vec_pretty(&expected)?)?;
        root.create_subkey(key)?.0.set_value("", &target.as_ref())?;
    } else if action == Action::Unregister && current.is_some() {
        root.open_subkey_with_flags(key, KEY_SET_VALUE | KEY_QUERY_VALUE)?
            .delete_value("")?;
    }
    if registered(root, key)?.is_none() {
        return Ok("missing");
    }
    let Some(m) = metadata(&file)? else {
        return Ok("repair");
    };
    if m.len() > 65536 {
        return Ok("repair");
    }
    let actual: Value = serde_json::from_slice(&fs::read(file)?).unwrap_or_default();
    Ok(
        if ["name", "path", "type", "allowed_origins"]
            .iter()
            .all(|k| actual[*k] == expected[*k])
            && actual["description"].is_string()
        {
            "ready"
        } else {
            "repair"
        },
    )
}

#[tauri::command]
pub(crate) fn chrome_management(
    window: tauri::WebviewWindow,
    action: Action,
) -> Result<Snapshot, String> {
    if window.label() != "control" {
        return Err("仅能从设置窗口操作".into());
    }
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let host = host_for(&exe);
    let dir = crate::portable::data_root()?.join(if host == TEST_HOST {
        "ChromeExtension-Test"
    } else {
        "ChromeExtension"
    });
    let folder = dir.display().to_string();
    let key = format!(r"Software\Google\Chrome\NativeMessagingHosts\{host}");
    let root = RegKey::predef(HKEY_CURRENT_USER);
    let registration =
        registration(&root, &key, &exe, action).map_err(|e| format!("本机助手：{e}"))?;
    let backup = if action == Action::UpdateFiles {
        restore(&dir, host).map_err(|e| e.to_string())?
    } else {
        None
    };
    let files = file_state(&dir, host).map_err(|e| format!("扩展文件：{e}"))?;
    if action == Action::OpenFolder {
        if files == "conflict" || !dir.is_dir() {
            return Err("请先检查或修复扩展目录。".into());
        }
        window
            .opener()
            .open_path(folder.clone(), None::<&str>)
            .map_err(|e| e.to_string())?;
    }
    let manifest: Value = serde_json::from_str(MANIFEST).map_err(|e| e.to_string())?;
    Ok(Snapshot {
        registration,
        files,
        folder,
        version: manifest["version"].as_str().unwrap_or_default().into(),
        backup,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn restores_only_owned_files_and_backs_up_changes() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("扩展");
        assert_eq!(file_state(&dir, HOST).unwrap(), "absent");
        assert!(restore(&dir, HOST).unwrap().is_none());
        assert_eq!(file_state(&dir, HOST).unwrap(), "ready");
        fs::write(dir.join("worker.js"), b"custom").unwrap();
        fs::write(dir.join("notes.txt"), b"notes").unwrap();
        assert_eq!(file_state(&dir, HOST).unwrap(), "changed");
        fs::remove_file(dir.join("manifest.json")).unwrap();
        let backup = restore(&dir, HOST).unwrap().unwrap();
        assert_eq!(
            fs::read(Path::new(&backup).join("worker.js")).unwrap(),
            b"custom"
        );
        assert_eq!(fs::read(dir.join("notes.txt")).unwrap(), b"notes");
        assert_eq!(file_state(&dir, HOST).unwrap(), "ready");
        fs::remove_file(dir.join("capture.js")).unwrap();
        fs::create_dir(dir.join("capture.js")).unwrap();
        assert!(restore(&dir, HOST).is_err());
    }

    #[test]
    fn extracted_worker_uses_matching_host_for_release_and_test() {
        for (name, host) in [("livebell.exe", HOST), ("LiveBell-Test.exe", TEST_HOST)] {
            let tmp = tempfile::tempdir().unwrap();
            assert_eq!(host_for(Path::new(name)), host);
            restore(tmp.path(), host).unwrap();
            let worker = fs::read_to_string(tmp.path().join("worker.js")).unwrap();
            assert!(worker.contains(&format!("const HOST = '{host}';")));
            assert_eq!(file_state(tmp.path(), host).unwrap(), "ready");
        }
    }

    #[test]
    #[ignore = "writes a temporary HKCU test key; run separately from a writable Windows directory"]
    fn registration_checks_host_manifest_and_preserves_foreign_entries() {
        let tmp = tempfile::tempdir().unwrap();
        let exe = tmp.path().join("LiveBell-Test.exe");
        let file = tmp.path().join("livebell-chrome-host.json");
        let root = RegKey::predef(HKEY_CURRENT_USER);
        let key = format!(
            r"Software\LiveBell-Tests-{}",
            tmp.path().file_name().unwrap().to_string_lossy()
        );
        let run = |action| registration(&root, &key, &exe, action);
        assert_eq!(run(Action::Status).unwrap(), "missing");
        assert!(!file.exists());
        assert_eq!(run(Action::Register).unwrap(), "ready");
        fs::write(&file, b"{}").unwrap();
        assert_eq!(run(Action::Status).unwrap(), "repair");
        assert_eq!(run(Action::Register).unwrap(), "ready");
        assert_eq!(run(Action::Unregister).unwrap(), "missing");
        root.create_subkey(&key)
            .unwrap()
            .0
            .set_value("", &"another.json")
            .unwrap();
        assert_eq!(run(Action::Status).unwrap(), "conflict");
        assert!(run(Action::Unregister).is_err());
        assert!(run(Action::Register).is_err());
        assert_eq!(registered(&root, &key).unwrap().unwrap(), "another.json");
        root.delete_subkey(&key).unwrap();
    }
}
