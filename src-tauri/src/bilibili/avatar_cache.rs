//! 头像本地缓存（对齐 C# 版 BilibiliStreamerProfileProvider.CacheAvatarAsync）。
//!
//! 关注列表读本地文件（Data/Avatars/{key}.jpg），离线也显示得出来、系统 Toast 也能复用同一张图。
//! 取图链路：room/v1/Room/get_info(room_id) → data.uid → x/web-interface/card?mid=uid
//! → data.card.face → 下载图片字节写盘。
//! 文件按 SavedRoom.id 命名（sanitize 后），所以主播换房间号也能复用同一张缓存。

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use serde::Deserialize;
use tauri::{AppHandle, Manager};
use tokio::sync::Semaphore;
use tokio::task::JoinSet;
use tracing::{debug, warn};

use crate::app_config::SavedRoom;

use super::streamer_search::normalize_image_url;
use super::types::response_preview;

const ROOM_INFO_URL: &str = "https://api.live.bilibili.com/room/v1/Room/get_info";
const USER_CARD_URL: &str = "https://api.bilibili.com/x/web-interface/card";
const LIVE_REFERER: &str = "https://live.bilibili.com/";
const SPACE_REFERER: &str = "https://space.bilibili.com/";
const BROWSER_USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const REQUEST_TIMEOUT: Duration = Duration::from_secs(10);
pub(crate) const AVATAR_DIR_NAME: &str = "Avatars";
const AVATAR_EXTENSION: &str = "jpg";
/// 单张头像上限，防止异常响应把磁盘写满。
const MAX_AVATAR_BYTES: usize = 8 * 1024 * 1024;
/// 一次补齐最多并发下载几张，别把 B 站惹毛。
const MAX_CONCURRENCY: usize = 3;
/// 补名不是连接所必需的，单个房间不能长时间占着后台任务。
const NAME_REPAIR_TIMEOUT: Duration = Duration::from_secs(40);

#[derive(Default)]
pub struct SavedRoomNameRepairState(Arc<AtomicBool>);

struct SavedRoomNameRepairGuard(Arc<AtomicBool>);

impl Drop for SavedRoomNameRepairGuard {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

#[derive(Debug, Deserialize)]
struct RoomInfoResponse {
    code: i64,
    #[serde(default)]
    message: String,
    data: Option<RoomInfoData>,
}

#[derive(Debug, Deserialize)]
struct RoomInfoData {
    #[serde(default)]
    uid: u64,
}

#[derive(Debug, Deserialize)]
struct UserCardResponse {
    code: i64,
    #[serde(default)]
    message: String,
    data: Option<UserCardData>,
}

#[derive(Debug, Deserialize)]
struct UserCardData {
    #[serde(default)]
    card: Option<UserCard>,
}

#[derive(Debug, Deserialize)]
struct UserCard {
    #[serde(default)]
    face: String,
}

pub(crate) fn avatars_dir() -> Result<PathBuf, String> {
    Ok(crate::portable::data_root()?.join(AVATAR_DIR_NAME))
}

fn avatar_file_path(key: &str) -> Result<PathBuf, String> {
    Ok(avatars_dir()?.join(format!(
        "{}.{}",
        sanitize_key(key),
        AVATAR_EXTENSION
    )))
}

/// SavedRoom.id 可能含分隔符等文件名字符，统一换成下划线。
fn sanitize_key(key: &str) -> String {
    let sanitized: String = key
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' {
                ch
            } else {
                '_'
            }
        })
        .collect();
    if sanitized.is_empty() {
        "avatar".to_string()
    } else {
        sanitized
    }
}

/// 本地已有就直接用（对齐 C#：文件在就不重复下载）。
pub(crate) fn existing_avatar_path(key: &str) -> Option<String> {
    let path = avatar_file_path(key).ok()?;
    path.is_file().then(|| path.to_string_lossy().to_string())
}

/// 下载并缓存一个房间的头像，返回本地绝对路径。
pub(crate) async fn cache_room_avatar(room_id: &str, key: &str) -> Result<String, String> {
    if let Some(existing) = existing_avatar_path(key) {
        return Ok(existing);
    }

    let room_id = room_id.trim();
    if room_id.is_empty() {
        return Err("房间号不能为空。".to_string());
    }

    let uid = fetch_room_uid(room_id).await?;
    let face = fetch_user_face(uid).await?;
    let bytes = download_image(&face).await?;

    let path = avatar_file_path(key)?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|error| format!("头像目录创建失败：{error}"))?;
    }
    std::fs::write(&path, &bytes).map_err(|error| format!("头像写入失败：{error}"))?;
    debug!(target: "livebell::bilibili.avatar", %room_id, uid, bytes = bytes.len(), "avatar cached");
    Ok(path.to_string_lossy().to_string())
}

/// 取一个房间的头像本地路径，供临时连接的卡片显示。
///
/// 关注列表里已经有同一个房间时复用它的缓存 key（一张头像不存两份）；
/// 纯临时连接的房间拿房间号当 key。失败只记日志——头像不是连接的必需品。
pub(crate) async fn ensure_room_avatar(app: &AppHandle, room_id: u64) -> Option<String> {
    let room_id_text = room_id.to_string();
    let key = crate::app_config::read_app_config(app)
        .ok()
        .and_then(|config| {
            config
                .saved_rooms
                .iter()
                .find(|room| room.room_id == room_id_text)
                .map(|room| room.id.clone())
        })
        .unwrap_or_else(|| room_id_text.clone());

    match cache_room_avatar(&room_id_text, &key).await {
        Ok(path) => Some(path),
        Err(error) => {
            warn!(
                target: "livebell::bilibili.avatar",
                room_id,
                %error,
                "temporary room avatar cache failed"
            );
            None
        }
    }
}

pub(crate) async fn fetch_room_uid(room_id: &str) -> Result<u64, String> {
    let query = vec![("room_id", room_id.to_string())];
    let parsed: RoomInfoResponse = get_json(ROOM_INFO_URL, LIVE_REFERER, &query, "直播间信息").await?;
    if parsed.code != 0 {
        return Err(format!(
            "直播间信息返回错误：code={} message={}",
            parsed.code, parsed.message
        ));
    }
    let data = parsed
        .data
        .ok_or_else(|| "直播间信息响应缺少 data 字段".to_string())?;
    if data.uid == 0 {
        return Err("直播间信息响应缺少主播 uid".to_string());
    }
    Ok(data.uid)
}

pub(crate) async fn fetch_user_face(uid: u64) -> Result<String, String> {
    let query = vec![("mid", uid.to_string())];
    let parsed: UserCardResponse = get_json(USER_CARD_URL, SPACE_REFERER, &query, "主播资料").await?;
    if parsed.code != 0 {
        return Err(format!(
            "主播资料返回错误：code={} message={}",
            parsed.code, parsed.message
        ));
    }
    let face = parsed
        .data
        .and_then(|data| data.card)
        .map(|card| card.face)
        .unwrap_or_default();
    if face.trim().is_empty() {
        return Err("主播资料里没有头像地址".to_string());
    }
    Ok(face)
}

/// 关注列表补齐头像：对齐 C# 老版进入列表时把缺失的头像补上。
/// 返回本次成功补齐的张数；失败只记日志，不影响其它房间。
#[tauri::command]
pub async fn sync_room_avatars(app: AppHandle) -> Result<u32, String> {
    let config = crate::app_config::read_app_config(&app)?;
    let pending: Vec<(String, String)> = config
        .saved_rooms
        .iter()
        .filter(|room| !room.room_id.trim().is_empty())
        // 判断「当前 Data/Avatars 里有没有这张图」，而不是配置里那个 avatar_path 指向的文件在不在：
        // 换目录后（例如把 exe 挪到别的文件夹）配置里存的还是旧绝对路径，文件仍存在，
        // 只按 avatar_path 判断就永远不会重新补齐。
        .filter(|room| {
            avatar_file_path(&room.id)
                .map(|path| !path.is_file())
                .unwrap_or(true)
        })
        .map(|room| (room.id.clone(), room.room_id.clone()))
        .collect();

    if pending.is_empty() {
        return Ok(0);
    }

    let semaphore = Arc::new(Semaphore::new(MAX_CONCURRENCY));
    let mut tasks: JoinSet<(String, Result<String, String>)> = JoinSet::new();
    for (id, room_id) in pending {
        let permit = semaphore
            .clone()
            .acquire_owned()
            .await
            .map_err(|error| format!("头像补齐并发控制失败：{error}"))?;
        tasks.spawn(async move {
            let _permit = permit;
            let key = id.clone();
            (id, cache_room_avatar(&room_id, &key).await)
        });
    }

    let mut updated: Vec<(String, String)> = Vec::new();
    while let Some(result) = tasks.join_next().await {
        match result {
            Ok((id, Ok(path))) => updated.push((id, path)),
            Ok((id, Err(error))) => {
                warn!(target: "livebell::bilibili.avatar", %id, %error, "avatar cache failed");
            }
            Err(error) => {
                warn!(target: "livebell::bilibili.avatar", %error, "avatar task failed");
            }
        }
    }

    if updated.is_empty() {
        return Ok(0);
    }

    let count = updated.len() as u32;
    crate::app_config::update_app_config_atomically(&app, move |config, _latest| {
        // 头像路径属于后端权威字段，这里直接按 id 写回。
        for room in &mut config.saved_rooms {
            if let Some((_, path)) = updated.iter().find(|(id, _)| id == &room.id) {
                room.avatar_path = Some(path.clone());
            }
        }
    })?;
    debug!(target: "livebell::bilibili.avatar", count, "saved room avatars synced");
    Ok(count)
}

fn valid_anchor_name(name: Option<&str>) -> Option<&str> {
    name.map(str::trim)
        .filter(|name| !name.is_empty() && *name != "未知")
}

/// 只识别旧版自动写下的精确占位，保留用户填写的其它显示名称。
fn has_placeholder_name(room: &SavedRoom) -> bool {
    !room.room_id.trim().is_empty() && room.display_name == format!("房间 {}", room.room_id)
}

fn apply_saved_room_name_repairs(
    rooms: &mut [SavedRoom],
    repairs: &[(String, String, String)],
    updated_at: &str,
) -> u32 {
    let mut count = 0;
    for (id, room_id, resolved_name) in repairs {
        let Some(room) = rooms
            .iter_mut()
            .find(|room| &room.id == id && &room.room_id == room_id)
        else {
            continue;
        };
        // 网络请求期间用户可能改过名字或房间号，落盘前必须重新检查。
        if !has_placeholder_name(room) {
            continue;
        }
        let name = valid_anchor_name(room.anchor_name.as_deref())
            .or_else(|| valid_anchor_name(Some(resolved_name)))
            .map(str::to_owned);
        let Some(name) = name else {
            continue;
        };
        if name == room.display_name {
            continue;
        }
        room.display_name = name.clone();
        room.anchor_name = Some(name);
        room.updated_at = updated_at.to_owned();
        count += 1;
    }
    count
}

async fn resolve_saved_room_name(room_id: &str, cookie: &str) -> Result<String, String> {
    let numeric_room_id = room_id
        .trim()
        .parse::<u64>()
        .ok()
        .filter(|room_id| *room_id > 0)
        .ok_or_else(|| "关注记录中的房间号无效".to_string())?;
    let uid = fetch_room_uid(room_id).await?;
    let resolved = super::http::resolve_anchor_name(numeric_room_id, uid, cookie).await;
    valid_anchor_name(resolved.as_deref())
        .map(str::to_owned)
        .ok_or_else(|| "暂时无法获取主播名称，保留原关注记录".to_string())
}

/// 修复旧版临时关注留下的「房间 XXXX」，失败时保留原记录，后续调用可重试。
#[tauri::command]
pub async fn repair_saved_room_names(app: AppHandle) -> Result<u32, String> {
    let checking = app.state::<SavedRoomNameRepairState>().0.clone();
    if checking.swap(true, Ordering::AcqRel) {
        return Ok(0);
    }
    let _guard = SavedRoomNameRepairGuard(checking);
    let config = crate::app_config::read_app_config(&app)?;
    let pending: Vec<_> = config
        .saved_rooms
        .iter()
        .filter(|room| has_placeholder_name(room))
        .map(|room| {
            (
                room.id.clone(),
                room.room_id.clone(),
                valid_anchor_name(room.anchor_name.as_deref()).map(str::to_owned),
            )
        })
        .collect();
    if pending.is_empty() {
        return Ok(0);
    }

    let cookie = super::auth::load_auth_request_context()
        .ok()
        .flatten()
        .map(|context| context.cookie_header)
        .unwrap_or_default();
    let semaphore = Arc::new(Semaphore::new(MAX_CONCURRENCY));
    let mut tasks = JoinSet::new();
    let mut repaired = Vec::new();
    for (id, room_id, name) in pending {
        if let Some(name) = name {
            repaired.push((id, room_id, name));
            continue;
        }
        let permit = semaphore
            .clone()
            .acquire_owned()
            .await
            .map_err(|error| format!("主播名称补齐并发控制失败：{error}"))?;
        let cookie = cookie.clone();
        tasks.spawn(async move {
            let _permit = permit;
            let result = tokio::time::timeout(
                NAME_REPAIR_TIMEOUT,
                resolve_saved_room_name(&room_id, &cookie),
            )
            .await
            .unwrap_or_else(|_| Err("主播名称补齐超时".to_string()));
            (id, room_id, result)
        });
    }
    while let Some(result) = tasks.join_next().await {
        match result {
            Ok((id, room_id, Ok(name))) => repaired.push((id, room_id, name)),
            Ok((id, room_id, Err(error))) => {
                warn!(target: "livebell::bilibili.avatar", %id, %room_id, %error, "saved room name repair failed");
            }
            Err(error) => {
                warn!(target: "livebell::bilibili.avatar", %error, "saved room name repair task failed");
            }
        }
    }
    if repaired.is_empty() {
        return Ok(0);
    }

    let updated_at = chrono::Local::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    let mut count = 0;
    crate::app_config::update_app_config_atomically(&app, |config, _latest| {
        count = apply_saved_room_name_repairs(&mut config.saved_rooms, &repaired, &updated_at);
    })?;
    debug!(target: "livebell::bilibili.avatar", count, "saved room names repaired");
    Ok(count)
}

/// 清空本地头像缓存并全部重新获取（对齐 C# 老版设置里的「头像缓存 → 清理缓存」按钮）。
#[tauri::command]
pub async fn refresh_room_avatars(app: AppHandle) -> Result<u32, String> {
    let dir = avatars_dir()?;
    if dir.is_dir() {
        std::fs::remove_dir_all(&dir).map_err(|error| format!("头像缓存清理失败：{error}"))?;
    }
    debug!(target: "livebell::bilibili.avatar", "avatar cache cleared, refetching");
    sync_room_avatars(app).await
}

async fn download_image(url: &str) -> Result<Vec<u8>, String> {
    let normalized = normalize_image_url(url).ok_or_else(|| "主播头像地址为空。".to_string())?;
    let response = reqwest::Client::builder()
        .timeout(REQUEST_TIMEOUT)
        .build()
        .map_err(|error| format!("主播头像客户端创建失败：{error}"))?
        .get(&normalized)
        .header(reqwest::header::ACCEPT, "image/avif,image/webp,image/*,*/*;q=0.8")
        .header(reqwest::header::USER_AGENT, BROWSER_USER_AGENT)
        .header(reqwest::header::REFERER, SPACE_REFERER)
        .send()
        .await
        .map_err(|error| format!("主播头像下载失败：{error}"))?;

    let status = response.status();
    let bytes = response
        .bytes()
        .await
        .map_err(|error| format!("主播头像响应读取失败：{error}"))?;

    if !status.is_success() {
        return Err(format!(
            "主播头像下载返回 HTTP {status}：{}",
            response_preview(&bytes)
        ));
    }
    if bytes.is_empty() {
        return Err("主播头像内容为空。".to_string());
    }
    if bytes.len() > MAX_AVATAR_BYTES {
        return Err(format!("主播头像过大（{} 字节）。", bytes.len()));
    }

    Ok(bytes.to_vec())
}

async fn get_json<T: for<'de> Deserialize<'de>>(
    url: &str,
    referer: &str,
    query: &[(&str, String)],
    label: &str,
) -> Result<T, String> {
    let response = reqwest::Client::builder()
        .timeout(REQUEST_TIMEOUT)
        .build()
        .map_err(|error| format!("{label}客户端创建失败：{error}"))?
        .get(url)
        .header(reqwest::header::ACCEPT, "application/json, text/plain, */*")
        .header(reqwest::header::USER_AGENT, BROWSER_USER_AGENT)
        .header(reqwest::header::REFERER, referer)
        .query(query)
        .send()
        .await
        .map_err(|error| format!("{label}请求失败：{error}"))?;

    let status = response.status();
    let bytes = response
        .bytes()
        .await
        .map_err(|error| format!("{label}响应读取失败：{error}"))?;

    if !status.is_success() {
        return Err(format!(
            "{label}请求返回 HTTP {status}：{}",
            response_preview(&bytes)
        ));
    }

    serde_json::from_slice(&bytes)
        .map_err(|error| format!("{label}响应解析失败：{error}：{}", response_preview(&bytes)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitize_key_keeps_safe_characters_only() {
        assert_eq!(sanitize_key("room-1a2b_3"), "room-1a2b_3");
        assert_eq!(sanitize_key("room/1 a2"), "room_1_a2");
        assert_eq!(sanitize_key(""), "avatar");
    }

    fn saved_room(id: &str, room_id: &str, name: &str, anchor: Option<&str>) -> SavedRoom {
        SavedRoom {
            id: id.to_owned(),
            room_id: room_id.to_owned(),
            display_name: name.to_owned(),
            anchor_name: anchor.map(str::to_owned),
            ..Default::default()
        }
    }

    #[test]
    fn name_repair_keeps_custom_names_and_only_updates_exact_placeholders() {
        let mut rooms = vec![
            saved_room("old", "4612373", "房间 4612373", None),
            saved_room("custom", "7", "我的电台", None),
            saved_room("similar", "8", "房间 8 特别节目", None),
        ];
        let repairs = vec![
            ("old".into(), "4612373".into(), "  主播名  ".into()),
            ("custom".into(), "7".into(), "另一个名字".into()),
            ("similar".into(), "8".into(), "主播八".into()),
        ];

        assert_eq!(
            apply_saved_room_name_repairs(&mut rooms, &repairs, "now"),
            1
        );
        assert_eq!(rooms[0].display_name, "主播名");
        assert_eq!(rooms[0].anchor_name.as_deref(), Some("主播名"));
        assert_eq!(rooms[0].updated_at, "now");
        assert_eq!(rooms[1].display_name, "我的电台");
        assert_eq!(rooms[1].anchor_name, None);
        assert_eq!(rooms[2].display_name, "房间 8 特别节目");
        // 修复成功后不再命中占位规则，重复调用不会再写名字。
        assert_eq!(
            apply_saved_room_name_repairs(&mut rooms, &repairs, "later"),
            0
        );
        assert_eq!(rooms[0].updated_at, "now");
    }

    #[test]
    fn late_name_repair_results_do_not_overwrite_edits_or_room_changes() {
        let mut rooms = vec![
            saved_room("renamed", "1", "刚改的昵称", None),
            saved_room("moved", "20", "房间 20", None),
            saved_room("fresh", "3", "房间 3", Some("新补入的主播名")),
        ];
        let repairs = vec![
            ("renamed".into(), "1".into(), "旧查询结果".into()),
            ("moved".into(), "2".into(), "旧房间主播".into()),
            ("fresh".into(), "3".into(), "较早的主播名".into()),
            ("deleted".into(), "4".into(), "已删除主播".into()),
        ];

        assert_eq!(
            apply_saved_room_name_repairs(&mut rooms, &repairs, "now"),
            1
        );
        assert_eq!(rooms[0].display_name, "刚改的昵称");
        assert_eq!(rooms[1].room_id, "20");
        assert_eq!(rooms[1].display_name, "房间 20");
        assert_eq!(rooms[2].display_name, "新补入的主播名");
        assert_eq!(rooms[2].anchor_name.as_deref(), Some("新补入的主播名"));
    }

    #[test]
    fn name_repair_rejects_missing_and_unknown_names() {
        assert_eq!(valid_anchor_name(None), None);
        assert_eq!(valid_anchor_name(Some(" \t")), None);
        assert_eq!(valid_anchor_name(Some(" 未知 ")), None);
        let mut rooms = vec![saved_room("old", "1", "房间 1", Some("未知"))];
        let repairs = vec![("old".into(), "1".into(), "未知".into())];
        assert_eq!(
            apply_saved_room_name_repairs(&mut rooms, &repairs, "now"),
            0
        );
        assert_eq!(rooms[0].display_name, "房间 1");
    }
}
