// 视频采样与动作来自 proudzhao/Drift v1.3.5，按 LiveBell 的同屏播放方式调整。
const HOST = 'com.kyaru.livebell';
const VIDEO_URL = /^https:\/\/www\.bilibili\.com\/(?:video\/(BV[\dA-Za-z]{10})|bangumi\/play\/(?:ep|ss)[1-9]\d{0,15})\/?(?:[?#]|$)/;
const CAPTURE_PORT = 'livebell-video-preview';
const DEFAULT_TITLE = '连接直播间或跟随视频';
const LIVE_URL = /^https:\/\/live\.bilibili\.com\/(?:blanc\/)?([1-9]\d{0,15})\/?(?:[?#]|$)/;
const pendingLive = new Set();
let active;

function setAction(tabId, title, text = '') {
  void chrome.action.setTitle({ tabId, title: `LiveBell · ${title}` }).catch(() => {});
  void chrome.action.setBadgeText({ tabId, text }).catch(() => {});
}

function finish(session, title = DEFAULT_TITLE, badge = '') {
  if (active !== session) return;
  active = undefined;
  clearTimeout(session.timeout);
  clearInterval(session.heartbeat);
  session.capture?.disconnect();
  session.native?.disconnect();
  setAction(session.tabId, title, badge);
  if (session.nextTab) void start(session.nextTab);
}

function send(session, payload) {
  try {
    session.native.postMessage({ ...payload, session: session.id, sequence: session.sequence++ });
  } catch {
    finish(session, '连接已断开，请点击重试', '!');
  }
}

function stop(session) {
  if (session.stopping) return;
  session.stopping = true;
  if (!session.started) {
    finish(session);
    return;
  }
  setAction(session.tabId, '正在停止');
  session.timeout = setTimeout(() => finish(session), 3000);
  send(session, { kind: 'stop' });
}

function receiveSample(session, message) {
  if (active !== session || session.stopping) return;
  if (message.kind === 'leave' || (message.kind === 'sample' && message.sample.bvid !== session.bvid)) {
    stop(session);
    return;
  }
  if (message.kind === 'invalidate') {
    session.latest = undefined;
    send(session, { kind: 'invalidate', generation: ++session.generation });
  } else if (message.kind === 'sample' && session.generation > 0) {
    const sample = { ...message.sample, kind: 'sample', generation: session.generation };
    if (session.pending) session.latest = sample;
    else { session.pending = true; send(session, sample); }
  }
}

function readPageCid() {
  if (globalThis.livebellVideoCidReader) return;
  globalThis.livebellVideoCidReader = true;
  document.addEventListener('livebell-video-read-cid', () => {
    let cid = window.__INITIAL_STATE__?.cid;
    const route = /^\/bangumi\/play\/(ep|ss)(\d+)\/?$/.exec(location.pathname);
    if (route) {
      let manifest;
      try { manifest = window.player?.getManifest?.(); } catch {}
      const info = window.__playinfo__?.result?.play_view_business_info;
      const episode = info?.episode_info ?? window.__INITIAL_STATE__?.epInfo;
      const current = manifest?.cid ? manifest : {
        cid: episode?.cid,
        episodeId: episode?.ep_id ?? episode?.id,
        seasonId: info?.season_info?.season_id ?? window.__INITIAL_STATE__?.mediaInfo?.season_id,
      };
      const id = route[1] === 'ep' ? current.episodeId : current.seasonId;
      cid = id && Number(id) !== Number(route[2]) ? null : Number(current.cid);
    }
    document.dispatchEvent(new CustomEvent('livebell-video-cid', {
      detail: Number.isSafeInteger(cid) && cid > 0 ? cid : null,
    }));
  });
}

async function start(tab) {
  const route = VIDEO_URL.exec(tab.url ?? '');
  if (!route || tab.id === undefined) return;
  const session = active = {
    id: crypto.randomUUID(), tabId: tab.id, bvid: route[1], sequence: 0, generation: 0,
  };
  setAction(tab.id, '正在连接 LiveBell', '…');
  try {
    const target = { tabId: tab.id, frameIds: [0] };
    const [cidReader] = await chrome.scripting.executeScript({ target, world: 'MAIN', func: readPageCid });
    if (active !== session) return;
    const [capture] = await chrome.scripting.executeScript({ target, files: ['capture.js'] });
    if (active !== session) return;
    if (capture.frameId !== 0 || !capture.documentId || capture.documentId !== cidReader.documentId) {
      finish(session, '页面已切换，请点击重试', '!');
      return;
    }
    const native = session.native = chrome.runtime.connectNative(HOST);
    native.onDisconnect.addListener(() => {
      const error = chrome.runtime.lastError?.message;
      if (session.stopping) finish(session);
      else if (session.started) finish(session, 'LiveBell 已断开，请打开 LiveBell 后重试', '!');
      else finish(session, error ? '原生助手未注册或无法启动' : '连接已断开，请点击重试', '!');
    });
    native.onMessage.addListener(reply => {
      if (active !== session) return;
      switch (reply.kind) {
        case 'alive': break;
        case 'manual': finish(session, '已在 LiveBell 结束跟随'); break;
        case 'started': {
          clearTimeout(session.timeout);
          session.started = true;
          session.heartbeat = setInterval(() => send(session, {kind:'heartbeat'}), 20000);
          const port = session.capture = chrome.tabs.connect(tab.id, {
            name: CAPTURE_PORT, documentId: capture.documentId,
          });
          port.onMessage.addListener(message => receiveSample(session, message));
          port.onDisconnect.addListener(() => {
            void chrome.runtime.lastError;
            if (active === session) stop(session);
          });
          setAction(tab.id, '等待播放器 · 点击停止', '…');
          break;
        }
        case 'receiver-unavailable':
          finish(session, '请先启动 LiveBell', '!');
          break;
        case 'busy':
          finish(session, 'LiveBell 已在跟随另一个会话', '!');
          break;
        case 'stopped':
          finish(session);
          break;
        case 'sampled':
        case 'paused':
        case 'buffering':
        case 'seeking':
        case 'ended':
        case 'invalidated': {
          if (session.stopping) break;
          if (reply.kind !== 'invalidated') {
            session.pending = false;
            if (session.latest) {
              session.pending = true;
              send(session, session.latest);
              session.latest = undefined;
            }
          }
          if (reply.kind === 'invalidated' || reply.danmaku?.segmentsLoaded) session.failure = undefined;
          if (reply.danmaku?.failure) session.failure = reply.danmaku.failure;
          const state = session.failure === 'part-not-found' ? '剧集或分 P 不匹配，请刷新页面后重试'
            : session.failure ? '弹幕加载失败，请检查网络和播放权限后重试'
            : reply.danmaku?.confirmed && reply.kind === 'sampled' ? '正在跟随'
            : reply.danmaku?.confirmed && reply.kind === 'paused' ? '等待播放' : '等待同步';
          if (session.status !== state) {
            session.status = state;
            setAction(tab.id, `${state} · 点击停止`, session.failure ? '!' : 'ON');
          }
          break;
        }
        default:
          finish(session, '点播协议错误，请更新扩展和 LiveBell 后重试', '!');
      }
    });
    session.timeout = setTimeout(() => finish(session, '连接超时，请点击重试', '!'), 5000);
    send(session, { kind: 'start', protocol: 2 });
  } catch {
    finish(session, '无法读取播放器，请刷新视频页后重试', '!');
  }
}

async function connectLive(tabId, roomId) {
  if (pendingLive.has(tabId)) return;
  pendingLive.add(tabId);
  let timeout;
  setAction(tabId, '正在请求连接直播间', '…');
  try {
    const reply = await Promise.race([
      chrome.runtime.sendNativeMessage(HOST, { kind: 'connect-live', protocol: 2, roomId }),
      new Promise(resolve => { timeout = setTimeout(() => resolve({ kind: 'live-failed' }), 5000); }),
    ]);
    switch (reply?.kind) {
      case 'live-requested':
      case 'live-active':
        setAction(tabId, reply.kind === 'live-active' ? '直播间已在连接列表中' : '已请求连接，请在 LiveBell 查看状态', '✓');
        break;
      case 'live-limit':
        setAction(tabId, '已达 5 个直播间上限，请先在 LiveBell 断开一个', '!');
        break;
      case 'live-retry':
        setAction(tabId, '请在 LiveBell 的直播间列表查看状态并重试', '!');
        break;
      case 'receiver-unavailable':
        setAction(tabId, '请先启动 LiveBell', '!');
        break;
      case 'busy':
      case 'live-failed':
        setAction(tabId, '无法发起连接，请在 LiveBell 查看状态', '!');
        break;
      default:
        setAction(tabId, '暂不支持直播连接，请更新 LiveBell 和扩展', '!');
    }
  } catch {
    setAction(tabId, '请检查 LiveBell 和本机助手是否已启用', '!');
  } finally {
    clearTimeout(timeout);
    pendingLive.delete(tabId);
  }
}

chrome.action.onClicked.addListener(tab => {
  if (tab.id === undefined) return;
  const roomId = Number(LIVE_URL.exec(tab.url ?? '')?.[1]);
  if (Number.isSafeInteger(roomId)) {
    return connectLive(tab.id, roomId);
  } else if (!VIDEO_URL.test(tab.url ?? '')) {
    setAction(tab.id, '请打开 B 站直播间、普通视频、番剧或影视播放页', '!');
  } else if (!active) {
    return start(tab);
  } else {
    active.nextTab = active.tabId === tab.id ? undefined : tab;
    stop(active);
  }
});


// 只把直播域名内的房间号送给本机。按用户最后所在的 Chrome 窗口、活动页排序。
let discovery, refreshTimer, keepAlive, rev = 0;
function schedule() {
  ++rev;
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => syncRooms(rev).catch(() => {}), 240);
}
async function syncRooms(version) {
  const [tabs, recent] = await Promise.all([
    chrome.tabs.query({url:'https://live.bilibili.com/*'}),
    chrome.windows.getLastFocused().catch(() => null),
  ]);
  if (rev !== version) return;
  const priority = tab => tab.active ? (tab.windowId === recent?.id ? 2 : 1) : 0;
  const ids = tabs.sort((a,b) => priority(b)-priority(a))
    .filter(t=> !t.incognito).map(t=>Number(LIVE_URL.exec(t.url ?? '')?.[1])).filter(Number.isSafeInteger);
  const rooms = [...new Set(ids)].slice(0,128);
  if (!rooms.length) {
    if (discovery) discovery.disconnect();
    clearInterval(keepAlive);
    discovery = undefined;
    return;
  }
  if (!discovery) {
    const port = discovery = chrome.runtime.connectNative(HOST);
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      if (discovery !== port) return;
      clearInterval(keepAlive);
      discovery = undefined;
    });
    keepAlive = setInterval(schedule, 20000);
  }
  discovery.postMessage({kind:'rooms', rooms});
}
chrome.tabs.onActivated.addListener(schedule);
chrome.tabs.onRemoved.addListener(schedule);
chrome.tabs.onUpdated.addListener((_id, changes) => {
  if (changes.url || changes.status === 'complete') schedule();
});
chrome.windows.onFocusChanged.addListener(schedule);
function startDiscovery() {
  chrome.alarms.create('reconnect', {periodInMinutes: 1});
  schedule();
}
chrome.alarms.onAlarm.addListener(alarm => { if (alarm.name === 'reconnect' && !discovery) schedule(); });
chrome.runtime.onInstalled.addListener(startDiscovery);
chrome.runtime.onStartup.addListener(startDiscovery);
schedule();
