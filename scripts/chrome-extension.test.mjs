import test from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const file = s => readFileSync(new URL(s,import.meta.url),'utf8');
const manifest = JSON.parse(file('../extensions/chrome/manifest.json'));
const id = createHash('sha256').update(Buffer.from(manifest.key,'base64')).digest('hex').slice(0,32).replace(/[a-f0-9]/g,c=>String.fromCharCode(97+parseInt(c,16)));
const worker = file('../extensions/chrome/worker.js');
function fake(tabs){
 const messages=[], calls=[], events={addListener(){}}, port={postMessage:m=>messages.push(m),disconnect(){messages.push(null)},onDisconnect:events};
 let click;
 const chrome={tabs:{query:async()=>tabs,onActivated:events,onRemoved:events,onUpdated:events},windows:{getLastFocused:async()=>({id:5}),onFocusChanged:events},
 action:{onClicked:{addListener(fn){click=fn}},setBadgeText:async()=>{},setTitle:async()=>{}},alarms:{onAlarm:events},
 runtime:{onInstalled:events,onStartup:events,connectNative:()=>port,sendNativeMessage:async(_,m)=>{calls.push(m);return {kind:'live-requested'}}}};
 const context={chrome,setTimeout(){},clearTimeout(){},setInterval(){},clearInterval(){}};
 runInNewContext(worker,context);
 return {messages,calls,click,sync:()=>runInNewContext('syncRooms(rev)',context)};
}
test('助手限定扩展 ID 和直播站点',()=>{
 assert.ok(file('../src-tauri/src/bridge/mod.rs').includes('chrome-extension://'+id+'/'));
 assert.equal(manifest.incognito, 'not_allowed');
 assert.deepEqual(manifest.host_permissions,['https://live.bilibili.com/*']);
 assert.ok(!manifest.permissions.includes('tabs'));
});
test('候选按当前窗口置前、排除隐身/非直播页并去重，最后一个网页退出清空',async()=>{
 const tabs=[{url:'https://live.bilibili.com/123?a=1'}, {active:true,windowId:5,url:'https://live.bilibili.com/blanc/76/'},
 {url:'https://live.bilibili.com/76'}, {url:'https://live.bilibili.com/789',incognito:true}, {url:'https://live.bilibili.com/blackboard/99'}, {url:'https://live.bilibili.com/0'}];
 const t=fake(tabs); await t.sync();
 assert.deepEqual([...t.messages[0].rooms],[76,123]);assert.equal(t.calls.length,0);
 tabs.length=0;await t.sync();assert.equal(t.messages.at(-1),null);
});
test('直播动作只发送房间号，连续点击只提交一次',async()=>{
 const t=fake([]); const tab={id:1,url:'https://live.bilibili.com/123?arg=5'};
 await Promise.all([t.click(tab),t.click(tab)]);
 for(const url of ['https://example.org/?https://live.bilibili.com/12','https://live.bilibili.com/88/a','https://live.bilibili.com/9007199254740992'])await t.click({id:2,url});
 assert.deepEqual(JSON.parse(JSON.stringify(t.calls)),[{kind:'connect-live',protocol:2,roomId:123}]);
});

test('视频采样跟随分 P、暂停和倍速，离开视频后停止', () => {
  const messages = [];
  const page = { origin: 'https://www.bilibili.com', pathname: '/video/BV1234567890', search: '?p=2&source=abc' };
  const player = Object.assign(new EventTarget(), {
    getClientRects: () => [1], currentTime: 12.5, duration: 360, playbackRate: 1.5,
    paused: false, seeking: false, ended: false, readyState: 4,
  });
  let connect, inspect, disconnect;
  const window = {};
  window.top = window;
  const document = Object.assign(new EventTarget(), { querySelectorAll: () => [player] });
  runInNewContext(file('../extensions/chrome/capture.js'), {
    chrome: { runtime: { onConnect: { addListener(fn) { connect = fn; } } } },
    window, document, location: page, performance, URLSearchParams, Event,
    setInterval(fn) { inspect = fn; }, clearInterval() {},
  });
  assert.equal(messages.length, 0);
  connect({ name: 'livebell-video-preview', postMessage: m => messages.push(m),
    onDisconnect: { addListener(fn) { disconnect = fn; } } });
  assert.equal(messages[0].kind, 'invalidate');
  assert.equal(messages[1].sample.page, 2);
  assert.equal(messages[1].sample.positionMs, 12500);
  assert.equal(messages[1].sample.playbackRate, 1.5);
  assert.equal(messages[1].sample.state, 'playing');
  assert.ok(!JSON.stringify(messages).includes('source=abc'));
  player.paused = true;
  player.dispatchEvent(new Event('pause'));
  assert.equal(messages.at(-1).sample.state, 'paused');
  page.search = '?p=3';
  inspect();
  assert.equal(messages.at(-2).kind, 'invalidate');
  assert.equal(messages.at(-1).sample.page, 3);
  page.pathname = '/';
  inspect();
  assert.equal(messages.at(-1).kind, 'leave');
  disconnect();
});
