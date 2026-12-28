use super::*;
use crate::bilibili::video::{self, browser};
#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Identity {
    ready: bool,
    cid: Option<u64>,
}
#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Message {
    session: String,
    sequence: u64,
    kind: String,
    generation: Option<u64>,
    bvid: Option<String>,
    media_id: Option<String>,
    page: Option<u32>,
    position_ms: Option<u64>,
    duration_ms: Option<u64>,
    playback_rate: Option<f64>,
    state: Option<String>,
    seeking: Option<bool>,
    identity: Option<Identity>,
}
#[derive(PartialEq, Debug, Clone)]
pub(crate) enum Target {
    Video(String, u32),
    Series(String, u64),
}
impl Message {
    fn target(&self) -> Option<Target> {
        match (&self.bvid, &self.media_id) {
            (Some(bv), None)
                if bv.len() == 12
                    && bv.starts_with("BV")
                    && bv.bytes().all(|c| c.is_ascii_alphanumeric())
                    && self.page? > 0 =>
            {
                Some(Target::Video(bv.clone(), self.page?))
            }
            (None, Some(ep))
                if (ep.starts_with("ep") || ep.starts_with("ss"))
                    && ep.len() <= 18
                    && !ep[2..].starts_with('0')
                    && ep[2..].bytes().all(|c| c.is_ascii_digit())
                    && (1..=MAX_ID).contains(&ep[2..].parse::<u64>().ok()?) =>
            {
                let cid = self.identity.as_ref()?.cid?;
                (1..=MAX_ID)
                    .contains(&cid)
                    .then(|| Target::Series(ep.clone(), cid))
            }
            _ => None,
        }
    }
}
#[derive(Default)]
struct Follow {
    target: Option<Target>,
    owned: Option<String>,
    generation: u64,
    retry: Option<std::time::Instant>,
}
impl Follow {
    fn sample(&mut self, app: &AppHandle, msg: &Message) -> Value {
        let waiting = json!({"kind":"buffering"});
        if msg.generation != Some(self.generation) || self.generation == 0 {
            return waiting;
        }
        if let Some(ref id) = self.owned {
            if video::get_video_danmaku_state(app.clone()).is_none_or(|s| &s.session_id != id) {
                return json!({"kind":"manual"});
            }
        }
        let Some(target) = msg.target() else {
            browser::pause(app, self.owned.as_deref());
            return waiting;
        };
        let rate = msg.playback_rate.unwrap_or_default();
        let ms = msg.position_ms.unwrap_or_default();
        if !(0.25..=4.0).contains(&rate)
            || ms > 604_800_000
            || msg.identity.as_ref().is_none_or(|i| !i.ready)
        {
            browser::pause(app, self.owned.as_deref());
            return waiting;
        }
        if self.target.as_ref() != Some(&target) {
            if self.retry.is_some_and(|t| t > std::time::Instant::now()) {
                return waiting;
            }
            browser::pause(app, self.owned.as_deref());
            let opened = tauri::async_runtime::block_on(browser::open(
                app.clone(),
                target.clone(),
                msg.duration_ms.unwrap_or_default(),
            ));
            match opened {
                Ok(snapshot) => {
                    self.target = Some(target);
                    self.owned = Some(snapshot.session_id);
                    self.retry = None;
                }
                Err(reason) => {
                    self.retry = Some(std::time::Instant::now() + Duration::from_secs(5));
                    return json!({"kind":"buffering","danmaku":{"failure":reason}});
                }
            }
        }
        let playing = msg.state.as_deref() == Some("playing") && msg.seeking == Some(false);
        let aligned = browser::align(app, self.owned.as_deref(), ms, rate, playing);
        if !aligned {
            return json!({"kind":"manual"});
        }
        json!({"kind":if playing{"sampled"}else{"paused"},"danmaku":{"confirmed":true,"segmentsLoaded":true}})
    }
}

pub(super) fn serve(app: &AppHandle, stream: &mut pipe::Stream, session: &str) -> io::Result<()> {
    let mut current = Follow::default();
    let mut seq = 0;
    reply(stream, json!({"kind":"started"}))?;
    let result = (|| loop {
        let msg: Message =
            serde_json::from_value(read_frame(stream)?).map_err(|_| io::ErrorKind::InvalidData)?;
        if msg.session != session || msg.sequence != seq + 1 {
            return Err(io::ErrorKind::InvalidData.into());
        }
        seq = msg.sequence;
        let response = match msg.kind.as_str() {
            "heartbeat" => json!({"kind":"alive"}),
            "stop" => break Ok(()),
            "invalidate" if msg.generation == Some(current.generation + 1) => {
                current.generation += 1;
                current.retry = None;
                browser::pause(app, current.owned.as_deref());
                json!({"kind":"invalidated"})
            }
            "sample" => current.sample(app, &msg),
            _ => return Err(io::ErrorKind::InvalidData.into()),
        };
        let manual = response["kind"] == "manual";
        reply(stream, response)?;
        if manual {
            break Ok(());
        }
    })();
    browser::close(app, current.owned.as_deref());
    result
}
