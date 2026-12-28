//! Chrome 通过本机助手发送 B 站房间号或主动选择的视频进度。
pub(crate) mod follow;
pub(crate) mod management;
mod pipe;
use crate::bilibili::{
    room_manager::{is_network_session_active, RoomConnectionManager, MAX_ACTIVE_ROOM_SESSIONS},
    ws,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    io::{self, Read, Write},
    sync::{
        atomic::{AtomicU64, AtomicUsize, Ordering},
        Mutex,
    },
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager};
const HOST: &str = "com.kyaru.livebell";
const TEST_HOST: &str = "com.kyaru.livebell.local_test";
const ORIGIN: &str = "chrome-extension://kobmjepmngjljkimcobhkiepmommabdk/";
const IO_TIMEOUT: Duration = Duration::from_secs(5);
const MAX_FRAME: usize = 8192;
const MAX_ID: u64 = 9_007_199_254_740_991;
static NEXT: AtomicU64 = AtomicU64::new(1);
static OPEN: AtomicUsize = AtomicUsize::new(0);
static FOLLOW: AtomicU64 = AtomicU64::new(0);
static CONNECT: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
#[derive(Default)]
pub(crate) struct Discovery(Mutex<BTreeMap<u64, Vec<u64>>>);
#[derive(Serialize, Clone)]
pub(crate) struct Status {
    rooms: Vec<u64>,
    following: bool,
}
#[tauri::command]
pub(crate) fn chrome_rooms(app: AppHandle) -> Status {
    let sources = app.state::<Discovery>();
    let map = sources.0.lock().unwrap_or_else(|e| e.into_inner());
    let mut rooms = Vec::new();
    for id in map.values().rev().flatten() {
        if !rooms.contains(id) {
            rooms.push(*id);
        }
    }
    Status {
        rooms,
        following: FOLLOW.load(Ordering::Acquire) != 0,
    }
}
fn notify(app: &AppHandle) {
    let status = chrome_rooms(app.clone());
    let _ = app.emit_to("home", "chrome-rooms", &status);
    let _ = app.emit_to("control", "chrome-rooms", &status);
}
fn update(app: &AppHandle, id: u64, rooms: Option<Vec<u64>>) {
    let state = app.state::<Discovery>();
    let mut map = state.0.lock().unwrap_or_else(|e| e.into_inner());
    if map.get(&id) == rooms.as_ref() {
        return;
    }
    if let Some(ids) = rooms {
        map.insert(id, ids);
    } else {
        map.remove(&id);
    }
    drop(map);
    notify(app);
}
#[tauri::command]
pub(crate) async fn chrome_connect(app: AppHandle, room_id: u64) -> Result<&'static str, String> {
    if !(1..=MAX_ID).contains(&room_id) {
        return Err("房间号无效".to_owned());
    }
    let _lock = CONNECT.lock().await;
    let sessions = app.state::<RoomConnectionManager>().snapshot()?;
    if sessions
        .iter()
        .any(|s| s.room_id == Some(room_id) || s.requested_room_id == room_id)
    {
        return Ok(
            if sessions.iter().any(|s| {
                (s.room_id == Some(room_id) || s.requested_room_id == room_id)
                    && is_network_session_active(s.status)
            }) {
                "live-active"
            } else {
                "live-retry"
            },
        );
    }
    if sessions
        .iter()
        .filter(|s| is_network_session_active(s.status))
        .count()
        >= MAX_ACTIVE_ROOM_SESSIONS
    {
        return Ok("live-limit");
    }
    ws::connect_bilibili_room(app, room_id).await?;
    Ok("live-requested")
}
fn send_frame(out: &mut impl Write, bytes: &[u8]) -> io::Result<()> {
    out.write_all(&(bytes.len() as u32).to_ne_bytes())?;
    out.write_all(bytes)?;
    out.flush()
}
fn read_frame(input: &mut impl Read) -> io::Result<Value> {
    let mut header = [0; 4];
    input.read_exact(&mut header)?;
    let size = u32::from_ne_bytes(header) as usize;
    if !(1..=MAX_FRAME).contains(&size) {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let mut data = vec![0; size];
    input.read_exact(&mut data)?;
    serde_json::from_slice(&data).map_err(|_| io::ErrorKind::InvalidData.into())
}
#[derive(Deserialize, Debug)]
#[serde(tag = "kind", rename_all = "kebab-case", deny_unknown_fields)]
enum Hello {
    Rooms {
        rooms: Vec<u64>,
    },
    ConnectLive {
        protocol: u32,
        #[serde(rename = "roomId")]
        room_id: u64,
    },
    Start {
        protocol: u32,
        session: String,
        sequence: u64,
    },
}
fn parse(value: Value) -> io::Result<Hello> {
    let msg: Hello = serde_json::from_value(value).map_err(|_| io::ErrorKind::InvalidData)?;
    match &msg {
        Hello::Rooms { rooms }
            if rooms.len() <= 128 && rooms.iter().all(|n| (1..=MAX_ID).contains(n)) =>
        {
            Ok(msg)
        }
        Hello::ConnectLive {
            protocol: 2,
            room_id,
        } if (1..=MAX_ID).contains(room_id) => Ok(msg),
        Hello::Start {
            protocol: 2,
            sequence: 0,
            session,
        } if session.len() == 36 => Ok(msg),
        _ => Err(io::ErrorKind::InvalidData.into()),
    }
}
fn reply(stream: &mut impl Write, msg: Value) -> io::Result<()> {
    send_frame(stream, msg.to_string().as_bytes())
}

fn serve(app: &AppHandle, mut stream: pipe::Stream) -> io::Result<()> {
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    match parse(read_frame(&mut stream)?)? {
        Hello::Rooms { mut rooms } => {
            let result = (|| loop {
                update(app, id, Some(rooms));
                reply(&mut stream, json!({"kind":"received"}))?;
                let Hello::Rooms { rooms: next } = parse(read_frame(&mut stream)?)? else {
                    return Err(io::ErrorKind::InvalidData.into());
                };
                rooms = next;
            })();
            update(app, id, None);
            result
        }
        Hello::ConnectLive { room_id, .. } => {
            let kind = tauri::async_runtime::block_on(chrome_connect(app.clone(), room_id))
                .unwrap_or("live-failed");
            reply(&mut stream, json!({"kind":kind}))
        }
        Hello::Start { session, .. } => {
            if FOLLOW
                .compare_exchange(0, id, Ordering::AcqRel, Ordering::Acquire)
                .is_err()
            {
                return reply(&mut stream, json!({"kind":"busy"}));
            }
            notify(app);
            let result = follow::serve(app, &mut stream, &session);
            FOLLOW.store(0, Ordering::Release);
            notify(app);
            result?;
            reply(&mut stream, json!({"kind":"stopped"}))
        }
    }
}
pub(crate) fn start(app: AppHandle) {
    app.manage(Discovery::default());
    std::thread::spawn(move || {
        let listener = match pipe::Listener::bind() {
            Ok(l) => l,
            Err(err) => {
                tracing::warn!(%err,"本机助手无法启动");
                return;
            }
        };
        for stream in listener.incoming() {
            let Ok(stream) = stream else {
                std::thread::sleep(Duration::from_millis(250));
                continue;
            };
            if OPEN.load(Ordering::Relaxed) >= 12 {
                continue;
            }
            OPEN.fetch_add(1, Ordering::Relaxed);
            let app = app.clone();
            std::thread::spawn(move || {
                let _ = serve(&app, stream);
                OPEN.fetch_sub(1, Ordering::Relaxed);
            });
        }
    });
}
pub(crate) fn dispatch() -> bool {
    let Some(origin) = std::env::args_os().nth(1) else {
        return false;
    };
    if origin == ORIGIN {
        let _ = pipe::run_host();
        return true;
    }
    origin.to_string_lossy().starts_with("chrome-extension://")
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn accepts_only_bounded_ids_and_known_live_fields() {
        assert!(parse(json!({"kind":"connect-live","protocol":2,"roomId":76})).is_ok());
        for invalid in [
            json!({"kind":"rooms","rooms":[0]}),
            json!({"kind":"rooms","rooms":[MAX_ID+1]}),
            json!({"kind":"connect-live","protocol":2,"roomId":76,"url":"extra"}),
            json!({"kind":"rooms","rooms":vec![1;129]}),
        ] {
            assert!(parse(invalid).is_err());
        }
    }
}
