use super::*;
use crate::bridge::follow::Target;
use api::{VideoInfo, VideoPage};
use serde_json::Value;
fn episode(body: &Value, route: &str, cid: u64, duration: u64) -> Option<VideoInfo> {
    let season = body.get("result")?;
    let key = route.get(2..)?.parse::<u64>().ok()?;
    if route.starts_with("ss") && season["season_id"].as_u64() != Some(key) {
        return None;
    }
    let sections = season["section"].as_array().into_iter().flatten();
    let ep = std::iter::once(season)
        .chain(sections)
        .flat_map(|s| s["episodes"].as_array().into_iter().flatten())
        .find(|ep| {
            ep["cid"].as_u64() == Some(cid)
                && (!route.starts_with("ep") || ep["id"].as_u64() == Some(key))
        })?;
    let aid = ep["aid"].as_u64().filter(|a| *a > 0)?;
    let ms = if duration > 0 {
        duration
    } else {
        ep["duration"].as_u64()?
    };
    if !(1..=604800000).contains(&ms) {
        return None;
    }
    let part = ep["long_title"]
        .as_str()
        .filter(|s| !s.is_empty())
        .or(ep["title"].as_str())
        .unwrap_or(route)
        .to_owned();
    Some(VideoInfo {
        aid,
        bvid: ep["bvid"].as_str().unwrap_or(route).to_owned(),
        title: format!("{} · {}", season["title"].as_str().unwrap_or("番剧"), part),
        duration_ms: ms,
        pages: vec![VideoPage {
            cid,
            page: 1,
            part,
            duration_ms: ms,
        }],
        requested_page: None,
    })
}

pub(crate) async fn open(
    app: AppHandle,
    target: Target,
    duration: u64,
) -> Result<VideoSnapshot, &'static str> {
    let state = app.state::<VideoDanmakuState>();
    let generation = state.generation.fetch_add(1, Ordering::SeqCst) + 1;
    let info = match target {
        Target::Video(bv, page) => {
            let info = resolve_video(&format!("https://www.bilibili.com/video/{bv}?p={page}"))
                .await
                .map_err(|_| "transport")?;
            if info.bvid != bv || page as usize > info.pages.len() {
                return Err("part-not-found");
            }
            info
        }
        Target::Series(route, cid) => {
            let key = if route.starts_with("ep") {
                "ep_id"
            } else {
                "season_id"
            };
            let res = crate::http_client::client()
                .map_err(|_| "transport")?
                .get("https://api.bilibili.com/pgc/view/web/season")
                .query(&[(key, &route[2..])])
                .header("User-Agent", crate::bilibili::types::BROWSER_USER_AGENT)
                .header("Referer", "https://www.bilibili.com/")
                .send()
                .await
                .map_err(|_| "transport")?
                .error_for_status()
                .map_err(|_| "transport")?
                .json::<Value>()
                .await
                .map_err(|_| "transport")?;
            episode(&res, &route, cid, duration).ok_or("part-not-found")?
        }
    };
    let snapshot = open_resolved(app.clone(), info, generation, true)
        .await
        .map_err(|_| "cancelled")?;
    if let Some(w) = app.get_webview_window("main") {
        crate::window_control::set_overlay_visibility_intent(&app, true);
        let _ = w.show();
        let _ = crate::window_control::sync_click_through(&app);
    }
    Ok(snapshot)
}
// 只纠正明显漂移或主动跳转，避免正常播放时循环回填。
pub(crate) fn align(app: &AppHandle, id: Option<&str>, ms: u64, rate: f64, playing: bool) -> bool {
    let state = app.state::<VideoDanmakuState>();
    let mut g = lock(&state.inner);
    let Some(s) = g.as_mut().filter(|s| Some(s.session_id.as_str()) == id) else {
        return false;
    };
    let jump = s.position_ms.abs_diff(ms) > if playing && s.playing { 700 } else { 120 };
    if !jump && s.playing == playing && (s.rate - rate).abs() < 0.001 {
        return true;
    }
    if jump {
        s.position_ms = ms.min(s.duration_ms);
        s.last_emit_ms = s.position_ms;
        s.pending.clear();
        s.pending_backfill = 0;
        s.backfill = Some((s.position_ms.saturating_sub(BACKFILL_MS), s.position_ms));
    }
    s.rate = rate;
    s.playing = playing;
    s.looping = false;
    s.finished = false;
    let snap = s.snapshot();
    drop(g);
    let _ = app.emit(EVENT_CHANGED, snap);
    true
}
pub(crate) fn pause(app: &AppHandle, id: Option<&str>) {
    let state = app.state::<VideoDanmakuState>();
    let mut g = lock(&state.inner);
    if let Some(s) = g
        .as_mut()
        .filter(|s| Some(s.session_id.as_str()) == id && s.playing)
    {
        s.playing = false;
        let snap = s.snapshot();
        drop(g);
        let _ = app.emit(EVENT_CHANGED, snap);
    }
}

pub(crate) fn close(app: &AppHandle, id: Option<&str>) {
    let state = app.state::<VideoDanmakuState>();
    let mut g = lock(&state.inner);
    if let Some(s) = g.as_mut().filter(|s| Some(s.session_id.as_str()) == id) {
        s.stop_recording(app);
        *g = None;
        drop(g);
        let _ = app.emit(EVENT_CHANGED, Value::Null);
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn validates_season_episode_and_cid() {
        let data = serde_json::json!({"result":{"season_id":54,"episodes":[{"id":23,"aid":432,"cid":51,"duration":50000}]}});
        assert_eq!(episode(&data, "ep23", 51, 0).unwrap().aid, 432);
        assert_eq!(
            episode(&data, "ss54", 51, 22000).unwrap().duration_ms,
            22000
        );
        assert!(episode(&data, "ss44", 51, 0).is_none());
        assert!(episode(&data, "ep33", 51, 0).is_none());
        assert!(episode(&data, "ep23", 52, 0).is_none());
    }
}
