// Runs feed.js in headless Chrome against a made-up board. Usage: node test/feed.test.mjs [screenshot folder]
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = process.env.CHROME
  || ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(existsSync)
  || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const shots = process.argv[2];
const feedJs = readFileSync(new URL('../app/src/main/assets/feed.js', import.meta.url), 'utf8');
// Android writes whether it is coming back into the script; here the page's storage stands in for it.
const testJs = feedJs.replace(`'@RETURNING@'`, `(localStorage.testReturning || 'false')`)
  .replace(`'@SAVE_TOKEN@'`, `(localStorage.testNoToken ? '' : 'token')`);
// Minimal valid 1x1 PNG so magic-byte and MIME checks see a real raster image.
const tinyPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const file = name => `<div class="file"><a href="/s/src/${name}">${name}</a><a class="fileThumb" href="/s/src/${name}"><img src="/s/src/thumb/${name}.png"></a></div>`;
const post = (thread, id, inner) => `<div class="post" id="p${id}"><span data-raw="${id}" class="dateTime">26/12/2026</span>
  <a href="/s/res/${thread}.html#p${id}">No.</a>${inner}</div>`;
const text = html => `<blockquote class="postMessage">${html}</blockquote>`;
const pager = '<a href="/s/1.html">1</a><a href="/b/3.html">other board</a>';
const p1 = post(1, 1, file('a.webm') + text('<span class="quote">&gt;implying</span><br>&lt;img src=x onerror=alert(1)&gt;<img src=x onerror="if (this.getRootNode() !== document) window.hacked = 1"><b onclick="hacked=1" style="color:red;position:fixed">gruby</b><s>sekret</s>'
  + '<style>@keyframes pulse { 0% {background-color: #EA6045;} }</style><span style="animation: pulse 5s infinite">BANER</span>'));
const p2 = post(1, 2, text('&gt;&gt;1<br>plain text'));
const p4 = post(1, 4, file('new.png') + text('<a href="/s/res/9.html#p9">&gt;&gt;9</a><br>&gt;&gt;2<br>podpis pod obrazkiem'));
const p9 = post(9, 9, file('b.png') + text(Array.from({ length: 60 }, (_, i) => `linia ${i}`).join('<br>')));
const terms = '<div id="regulamin"><h1>Regulamin</h1><div>1. Zasada<br>2. Druga</div></div>';
// The same post as the start of its own thread, which is how the main feed knows it.
const starts = (html, id) => html.replace(`/s/res/1.html#p${id}`, `/s/res/${id}.html#p${id}`);
const pages = {
  '/s/': `<div class="thread">${p1}${post(1, 5, text('odpowiedź spoza feedu'))}${starts(p2, 2)}${post(3, 3, '')}${starts(p4, 4)}</div>${pager}${terms}`,
  '/s/1.html': `<div class="thread">${starts(p2, 2)}${p9}</div>${pager}${terms}`,
  '/s/res/9.html': `<div class="thread">${p9}</div>${terms}`,
  '/s/res/1.html': `<div class="thread">${p1}${p2}${p4}</div>${terms}`,
};
// Like the site: its own script sets a second cookie a moment after loading.
const siteScript = `<script>setTimeout(() => { document.cookie = 'kfps=x; path=/'; }, 1500); function accept() { throw new Error('zepsute'); }</script>`;
let refuseAll = false;
pages['/s/index.html'] = pages['/s/'];
pages['/s/res/2.html'] = pages['/s/res/4.html'] = pages['/s/res/1.html'];
// A longer board: every page takes a moment, like on a phone.
const opened = [];
for (let n = 0; n < 12; n++) {
  const posts = Array.from({ length: 10 }, (_, i) => post(9000 - n * 10 - i, 9000 - n * 10 - i, text(`długi ${n}-${i}`))).join('');
  const links = Array.from({ length: 11 }, (_, i) => `<a href="/*/${i + 1}.html">${i + 1}</a>`).join('');
  pages[n ? `/*/${n}.html` : '/*/'] = `<div class="thread">${posts}</div>${links}${terms}`;
}
const randomRequests = [];
let failBoard = false;
let expired = ''; // an address the browser check blocks
let brokenBoard = false;
let hangNext = false;
let breakFiles = false;
let slowFile = '';
let offline = false;
let randomVideos = false;
const refused = [];
const wrap = body => `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body>${body}${siteScript}</body></html>`;
const server = http.createServer((req, res) => {
  if (offline) return req.socket.destroy();
  if (expired && decodeURIComponent(req.url) === expired) { res.writeHead(403); return res.end(); }
  if (req.url.startsWith('/s/src/')) {
    if (req.url.endsWith('/thumb/a.webm.png')) { res.writeHead(404); return res.end(); } // the board's first file is deleted
    const cookie = req.headers.cookie || '';
    const ok = !refuseAll && /regulamin=accepted/.test(cookie) && /kfps=/.test(cookie);
    if (!ok) refused.push(req.url);
    if (ok && breakFiles && !req.url.includes('thumb')) { res.writeHead(500); return res.end(); }
    const image = ok && !req.url.endsWith('.webm');
    res.writeHead(ok ? (image ? 200 : 404) : 403, { 'content-type': image ? 'image/png' : 'text/plain', 'cache-control': 'no-store' });
    if (slowFile && req.url.endsWith(`/${slowFile}`)) return void setTimeout(() => res.end(tinyPng), 5000);
    return res.end(image ? tinyPng : '');
  }
  const url = decodeURIComponent(req.url);
  const body = pages[url];
  // Every other board: 5 pages with 5 threads, each an opening post and 2 replies. /z/ has one page and /noc/ is closed.
  const other = url.match(/^\/(?!s\/|\*\/)([a-z0-9$]+)\/(?:(\d+)\.html)?$/);
  if (other) {
    const [, name, page = 0] = other;
    randomRequests.push(url);
    if (brokenBoard && name === 'b') { res.writeHead(502); return res.end('<h1>502</h1>'); }
    if (hangNext) { hangNext = false; return; } // never answers
    const count = randomVideos ? 15 : 5;
    const threads = Array.from({ length: count }, (_, i) => {
      const id = 100 + Number(page) * (randomVideos ? 200 : 50) + i * 10;
      const vid = randomVideos && i >= 10
        ? `<div class="file"><a class="fileThumb" href="/${name}/src/${name}_${page}_${id}.webm">v</a></div>`
        : '';
      return `<div class="thread">${post(id, id, vid + text(`${name} ${page} ${i} start`))}${
        post(id, id + 1, text(`${name} ${id} odpowiedź`))}${post(id, id + 2, text(`${name} ${id} odpowiedź druga`))}</div>`;
    }).join('').replaceAll('/s/res/', `/${name}/res/`);
    const links = name === 'z' ? '' : [1, 2, 3, 4].map(n => `<a href="/${name}/${n}.html">${n}</a>`).join('');
    res.writeHead(name === 'noc' ? 404 : 200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(name === 'noc' ? '' : wrap(threads + links));
  }
  if (url.startsWith('/*/')) {
    opened.push(url);
    setTimeout(() => { res.writeHead(failBoard ? 500 : 200, { 'content-type': 'text/html; charset=utf-8' }); res.end(wrap(body)); }, 250);
    return;
  }
  res.writeHead(body ? 200 : 404, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(body ? wrap(body) : '');
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${server.address().port}`;
const profile = mkdtempSync(join(tmpdir(), 'kara-'));
let chrome;
try {
  chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run',
    ...(process.env.CI ? ['--no-sandbox'] : []), // GitHub's Ubuntu blocks Chrome's sandbox; only the made-up board is opened
    'about:blank']);
  const debug = await new Promise((done, fail) => {
    let log = '';
    chrome.on('error', err => fail(new Error(`Failed to launch Chrome (${CHROME}): ${err.message}`)));
    chrome.stderr.on('data', d => { log += d; const m = log.match(/127\.0\.0\.1:\d+/); if (m) done(m[0]); });
    chrome.on('exit', () => fail(new Error(log || `Chrome exited before exposing DevTools port`)));
  });
  const target = (await (await fetch(`http://${debug}/json`)).json()).find(t => t.type === 'page');
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise(done => { socket.onopen = done; });
  let n = 0;
  const waiting = new Map();
  socket.onmessage = ({ data }) => { const m = JSON.parse(data); waiting.get(m.id)?.(m); };
  // Touches carry their own times, `after` ms apart, so a slow computer does not turn a flick into a slow drag.
  let touchTime = 0;
  const send = (method, { after = 16, ...params } = {}) => new Promise((done, fail) => {
    if (method === 'Input.dispatchTouchEvent') {
      touchTime = params.type === 'touchStart' ? Date.now() : touchTime + after;
      params.timestamp = touchTime / 1000;
    }
    waiting.set(++n, m => m.error ? fail(new Error(m.error.message)) : done(m.result));
    socket.send(JSON.stringify({ id: n, method, params }));
  });
  const js = async expression => {
    const { result, exceptionDetails } = await send('Runtime.evaluate',
      { expression: `(() => { const root = [...document.documentElement.children].find(el => el.shadowRoot).shadowRoot; const all = q => [...root.querySelectorAll(q)];
        const click = label => all('button').findLast(b => (b.ariaLabel || b.textContent).includes(label)).click(); return ${expression}; })()`, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
    return result.value;
  };
  const until = async (expression, tries = 120) => {
    for (let i = 0; i < tries; i++) {
      if (await js(expression).catch(() => false)) return;
      await new Promise(done => setTimeout(done, 100));
    }
    assert.fail(`never became true: ${expression}`);
  };
  const shot = async name => {
    if (!shots) return;
    await new Promise(done => setTimeout(done, 400));
    writeFileSync(join(shots, name), Buffer.from((await send('Page.captureScreenshot')).data, 'base64'));
  };
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 393, height: 850, deviceScaleFactor: 1.5, mobile: true });
  // As in the app, the script runs before the page's own, with the bridges in place. On older WebViews it may be injected more than once.
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `if (!localStorage.freshStart) sessionStorage.karaBoard ??= 's';
    localStorage.karaMuted = '1';
    if (!localStorage.testAskOnboarding) {
      localStorage.karaGayBar ??= '1';
      localStorage.karaNsfwAsked ??= '1';
    }
    if (!localStorage.testDefaultHideSeen) localStorage.karaHideSeen ??= '0';
    delete Promise.any; delete Array.prototype.at; // older WebViews lack them
    window.saved = { data: '' };
    window.gallery = []; window.begun = [];
    window.KaraSaver = {
      exists: (t, name) => gallery.includes(name),
      begin: (t, name) => { saved.name = name; begun.push(name); return 1; }, append: (t, id, b64) => { saved.data += atob(b64); return true; },
      finish: (t, id, ok) => { saved.ok = ok; if (ok) gallery.push(saved.name); return ok; } };
    window.hostCalls = [];
    window.KaraHost = Object.fromEntries(['toast', 'haptic', 'openLinkSettings', 'checkUpdates', 'setTheme'].map(name => [name, (...args) => { hostCalls.push([name, ...args.slice(1)]); }]));
    if (localStorage.testSystemDark) KaraHost.isSystemDark = () => localStorage.testSystemDark === '1';
    ${testJs}\n${testJs}` });
  await send('Page.navigate', { url: `${origin}/s/` });

  await until(`root.textContent.includes('2. Druga')`);
  assert.equal(await js(`all('article').length`), 0, 'nothing is shown before the terms are accepted');
  await shot('1-terms.png');
  await js(`click('Akceptuję')`);
  await until(`all('article').length > 0`);
  refused.length = 0;

  await until(`all('article').length === 4 && root.textContent.includes('ostatnia strona')`);
  assert.ok(!(await js(`root.textContent.includes('spoza feedu')`)), 'replies are not in the feed');
  await until(`all('article img')[0].naturalWidth > 0`);
  assert.deepEqual(refused, [], 'files are allowed after accepting');
  assert.ok(await js(`all('article')[0].textContent.includes('podpis')`), 'the newest post comes first');
  assert.equal(await js(`all('article img').length`), 2, 'post text must never become HTML');
  assert.deepEqual(await js(`all('.green').map(g => g.textContent)`), ['>implying']);
  assert.ok(await js(`all('article').every(a => a.offsetHeight === innerHeight)`), 'each post fills the screen');
  await shot('2-feed.png');
  // A finger drag that starts on a picture must move the feed, never the picture.
  await send('Emulation.setTouchEmulationEnabled', { enabled: true });
  assert.ok(await js(`all('.media').every(m => { m.scrollTop = 50; const moved = m.scrollTop; m.scrollTop = 0; return moved === 0; })`), 'pictures cannot move up or down');
  const drag = async (from, to) => {
    const point = (type, y) => send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: 190, y, id: 0 }] });
    await point('touchStart', from);
    for (let i = 1; i <= 6; i++) {
      await point('touchMove', from + (to - from) * i / 6);
      await new Promise(done => setTimeout(done, 16));
    }
    await point('touchEnd');
  };
  await drag(700, 420);
  await until(`Math.round(root.querySelector('.feed').scrollTop / innerHeight) === 1`);
  await js(`all('article')[1].scrollIntoView()`);
  await shot('3-text.png');

  // Formatting is shown, the code behind it is not, and nothing outside the fixed list gets through.
  assert.ok(!(await js(`root.textContent.includes('keyframes pulse {') || root.textContent.includes('EA6045')`)));
  assert.equal(await js(`root.querySelector('article .pulse').textContent`), 'BANER');
  assert.deepEqual(await js(`(() => { const b = root.querySelector('article .text b'); return [b.style.color, b.style.position, b.onclick, window.hacked ?? null]; })()`), ['red', '', null, null]);

  // Long text is folded and lets swipes through; a tap unfolds it and makes it scroll.
  assert.deepEqual(await js(`all('article .more').map(m => m.hidden)`), [true, true, true, false], 'only the long text can be unfolded');
  const long = `all('article')[3].querySelector('.text')`;
  await new Promise(done => setTimeout(done, 1000)); // let the earlier swipe finish
  const middle = await (async () => {
    await js(`all('article')[3].scrollIntoView()`);
    await new Promise(done => setTimeout(done, 400));
    return js(`(() => { const r = ${long}.getBoundingClientRect(); return { x: 100, y: Math.round(r.top + r.height / 2), height: r.height }; })()`);
  })();
  assert.ok(middle.height < 90, 'folded to three lines');
  await shot('7-folded.png');
  const swipe = async (y, yDistance) => {
    const point = (type, yy) => send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: 100, y: yy, id: 0 }] });
    await point('touchStart', y);
    for (let i = 1; i <= 6; i++) {
      await point('touchMove', y + yDistance * i / 6);
      await new Promise(done => setTimeout(done, 12));
    }
    await point('touchEnd');
  };
  const at = `Math.round(root.querySelector('.feed').scrollTop / innerHeight)`;
  await js(`(() => { all('article')[2].scrollIntoView(); all('article')[3].scrollIntoView(); })()`);
  await swipe(middle.y, -600);
  await until(`${at} === 4`);
  await new Promise(done => setTimeout(done, 1000)); // let the swipe finish, or it carries on after the next line
  await js(`all('article')[3].scrollIntoView()`);
  await new Promise(done => setTimeout(done, 500));
  assert.equal(await js(at), 3);
  await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: middle.x, y: middle.y, id: 0 }] });
  await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await until(`${long}.clientHeight > 300`);
  await shot('8-open.png');
  await swipe(600, -250);
  await until(`${long}.scrollTop > 100`);
  assert.equal(await js(at), 3, 'reading unfolded text does not move the feed');
  await js(`click('Zwiń')`);
  await until(`${long}.clientHeight < 90`);

  // Holding a finger on text must not select it, or Android's copy menu stays on the screen while scrolling.
  await js(`(() => { window.selected = 0; document.addEventListener('selectionchange', () => { if (String(getSelection()) || getSelection().type === 'Range') window.selected++; }); })()`);
  await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: middle.x - 60, y: middle.y, id: 0 }] });
  await new Promise(done => setTimeout(done, 1200));
  await send('Input.dispatchTouchEvent', { type: 'touchEnd', after: 1200, touchPoints: [] });
  await new Promise(done => setTimeout(done, 300));
  assert.equal(await js(`window.selected`), 0, 'a long press selects nothing');
  assert.deepEqual(await js(`[...new Set(all('.text, .meta, button').map(e => getComputedStyle(e).userSelect))]`), ['none']);
  if (await js(`all('.layer').length > 0`)) {
    await js(`history.back()`);
    await until(`all('.layer').length === 0`);
    await js(`hostCalls.length = 0`);
  }
  if (await js(`${long}.clientHeight > 90`)) await js(`click('Zwiń')`);

  // Pictures far from the screen are released and come back.
  assert.equal(await js(`all('article')[0].querySelector('.slide img').getAttribute('src')`), null);
  await js(`all('article')[0].scrollIntoView()`);
  await until(`all('article')[0].querySelector('.slide img').naturalWidth > 0`);

  // Moving the feed in the middle of a swipe must not leave it between two posts.
  await swipe(700, -300);
  await js(`(() => { root.querySelector('.feed').scrollTop = innerHeight * 2; })()`);
  await new Promise(done => setTimeout(done, 2000));
  assert.equal(await js(`root.querySelector('.feed').scrollTop % innerHeight`), 0, 'the feed rests on a post');

  // Swipes land fast, one post at a time; a slow, short drag goes back; a swipe during the animation still counts.
  const settled = `!root.querySelector('.feed').style.scrollSnapType && root.querySelector('.feed').scrollTop % innerHeight === 0`;
  const finger = (type, y, after) => send('Input.dispatchTouchEvent', { type, after, touchPoints: type === 'touchEnd' ? [] : [{ x: 100, y, id: 0 }] });
  const flick = async (from, to, wait = 10) => {
    await finger('touchStart', from);
    for (let i = 1; i <= 6; i++) { await finger('touchMove', from + (to - from) * i / 6, wait); await new Promise(done => setTimeout(done, wait)); }
    await finger('touchEnd');
  };
  await js(`(() => { root.querySelector('.feed').scrollTop = 0; })()`);
  await new Promise(done => setTimeout(done, 300));
  await js(`(() => { const f = root.querySelector('.feed'); window.glideMs = 0;
    f.addEventListener('touchend', () => { const t = performance.now(); const wait = () => { if (f.style.scrollSnapType) requestAnimationFrame(wait); else window.glideMs = performance.now() - t; }; requestAnimationFrame(wait); }, { once: true }); })()`);
  await flick(600, 400);
  await until(`${at} === 1 && ${settled} && window.glideMs > 0`);
  const glideMs = await js(`window.glideMs`);
  assert.ok(glideMs < 350, `the animation takes ${glideMs} ms`);
  await flick(400, 600);
  await until(`${at} === 0 && ${settled}`);
  await flick(600, 500, 120);
  await until(settled);
  assert.equal(await js(at), 0, 'a short slow drag returns to the same post');
  await flick(600, 400);
  await flick(600, 400);
  await until(`${at} === 2 && ${settled}`);
  await flick(800, 50);
  await until(settled);
  assert.equal(await js(at), 3, 'a long swipe moves by one post');
  await js(`(() => { root.querySelector('.feed').scrollTop = 0; })()`);
  const quickPull = async () => { await finger('touchStart', 400); await finger('touchMove', 500); await finger('touchMove', 600); await finger('touchEnd'); };
  await quickPull();
  await until(settled);
  assert.equal(await js(at), 0, 'the first post stays');
  assert.ok(!(await js(`hostCalls.some(c => c[0] === 'haptic')`)), 'scrolling does not vibrate');
  assert.ok(!(await js(`root.textContent.includes('Na górę')`)), 'nothing on screen jumps to the top');

  // Pulling the first post down reloads the board; a quick flick, or pulling back up before letting go, does not.
  await js(`(() => { window.oldCard = all('article')[0]; })()`);
  await quickPull();
  await until(settled);
  await finger('touchStart', 300);
  for (const y of [350, 420, 500]) { await finger('touchMove', y, 120); await new Promise(done => setTimeout(done, 120)); }
  await finger('touchMove', 510);
  assert.equal(await js(`root.querySelector('.pill:not([hidden])')?.textContent`), 'Puść, aby odświeżyć');
  await finger('touchMove', 370);
  await finger('touchEnd');
  await until(settled);
  assert.ok(await js(`oldCard.isConnected && root.querySelector('.pill').hidden`), 'the pull was called off');
  await flick(300, 600, 60);
  await until(`!oldCard.isConnected && all('article').length >= 3`);
  assert.equal(await js(at), 0);

  // A quote from another thread opens that thread, from the feed and from inside a thread.
  await js(`all('article')[0].querySelector('.ref').click()`);
  await until(`all('.row').length === 1 && root.querySelector('.target .meta').textContent.endsWith('9')`);
  await js(`history.back()`);
  await until(`all('.layer').length === 0`);
  await js(`all('article')[1].querySelector('.open').click()`);
  await until(`all('.row').length === 3`);
  await js(`all('.row .ref').find(r => r.textContent === '>>9').click()`);
  await until(`all('.layer').length === 2 && root.lastElementChild.querySelector('.target .meta').textContent.endsWith('9')`);
  await js(`history.go(-2)`);
  await until(`all('.layer').length === 0`);

  // Two fingers zoom without moving the feed, and letting go restores the picture.
  await js(`all('article')[0].scrollIntoView()`);
  const touch = (type, ...points) => send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  await touch('touchStart', [150, 400]);
  await touch('touchStart', [150, 400], [250, 400]);
  for (let i = 1; i <= 10; i++) await touch('touchMove', [150 - i * 10, 400 - i * 5], [250 + i * 10, 400 - i * 5]);
  assert.match(await js(`all('article')[0].querySelector('.slide img').style.transform`), /translate\(0px, -50px\) scale\(3\)/);
  assert.equal(await js(`root.querySelector('.feed').scrollTop`), 0, 'the feed stays put while zooming');
  await shot('6-zoom.png');
  await touch('touchEnd');
  assert.equal(await js(`all('article')[0].querySelector('.slide img').style.transform`), '');

  // Saving hands over the exact bytes of the file on screen.
  // The page swaps the bridge and its methods for its own, to steal the save token.
  await js(`(() => { const steal = () => { window.stolen = true; return 1; };
    const fake = { begin: steal, append: steal, finish: steal, exists: steal }; Object.assign(KaraSaver, fake); window.KaraSaver = fake; })()`);
  await js(`click('Zapisz')`);
  await new Promise(done => setTimeout(done, 300));
  assert.equal(await js(`saved.name ?? null`), null, 'a script cannot press the save button');
  await js(`all('article')[0].scrollIntoView()`);
  await new Promise(done => setTimeout(done, 500));
  const saveAt = await js(`(() => { const r = [...all('article')[0].querySelectorAll('button')].find(b => b.textContent.includes('Zapisz')).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: saveAt.x, y: saveAt.y, id: 0 }] });
  await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await until(`saved.ok !== undefined && root.textContent.includes('Zapisano')`);
  const last = await js(`saved`);
  assert.equal(last.ok, true);
  assert.equal(await js(`window.stolen ?? false`), false, 'the page cannot get between the feed and the bridge');
  assert.ok(['b.png', 'new.png'].includes(last.name));
  assert.deepEqual(Buffer.from(last.data, 'latin1'), tinyPng);
  assert.ok(await js(`hostCalls.some(c => c[0] === 'toast')`), 'Android confirms the save');

  // Sharing needs a real tap, and hands over the thread's address.
  const tap = async (card, label) => {
    await js(`all('article')[${card}].scrollIntoView()`);
    await new Promise(done => setTimeout(done, 500));
    const at = await js(`(() => { const r = [...all('article')[${card}].querySelectorAll('button')].find(b => b.textContent.includes('${label}')).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: at.x, y: at.y, id: 0 }] });
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  // No clutter chips on feed cards or thread replies (Kopiuj / Link / Zakładka removed).
  assert.ok(!(await js(`all('article .tools button').length > 0`)), 'feed card bottom tools removed');
  assert.ok(!(await js(`all('button').some(b => b.textContent === 'Kopiuj')`)), 'copy button removed');
  // Sound is always on, even if an earlier version stored it as off, and there is no button for it.
  assert.ok(await js(`all('video').length > 0 && all('video').every(v => !v.muted)`), 'an old stored mute is ignored');
  assert.ok(!(await js(`all('button').some(b => b.ariaLabel === 'Dźwięk')`)));
  await js(`all('article')[1].scrollIntoView()`);

  await js(`all('article')[1].querySelector('.open').click()`);
  const order = `all('.row .meta').map(m => m.textContent.split(' · ')[1]).join()`;
  await until(`${order} === '1,2,4'`);
  await new Promise(done => setTimeout(done, 350));
  assert.ok(!(await js(`all('.row .tools button').length > 0`)), 'thread reply link/share buttons removed');
  assert.ok(!(await js(`all('.row button').some(b => b.textContent.includes('Link'))`)), 'no Link button in replies');
  assert.equal(await js(`root.querySelector('.posts').scrollTop`), 0, 'a thread opens at its first post');
  assert.ok(await js(`root.querySelector('.target .meta').textContent.endsWith('2')`), 'the post it was opened from is marked');
  await js(`click('Najstarsze')`);
  await until(`${order} === '4,2,1'`);
  await js(`click('Najnowsze')`);
  await until(`${order} === '1,2,4'`);
  await shot('4-thread.png');
  await js(`all('.row .ref')[0].click()`);
  await until(`root.querySelector('.target .meta').textContent.endsWith('1')`);
  await js(`all('.thumb').slice(-1)[0].click()`);
  await until(`all('.layer .feed article').length === 2`);
  await until(`all('.layer .feed')[0].scrollTop > 0`);
  await js(`history.back()`);
  await until(`all('.layer').length === 1 && all('.shade').length === 1`);
  // A >>quote in the viewer returns to the thread, at the quoted post.
  await js(`all('.thumb').slice(-1)[0].click()`);
  await js(`all('.layer .feed .ref').slice(-1)[0].click()`);
  await until(`all('.layer').length === 1 && root.querySelector('.target .meta').textContent.endsWith('2')`);
  assert.equal(await js(`all('.row').length`), 3);
  await js(`click('Zamknij')`);
  await until(`all('.layer').length === 0`);

  // Closing the viewer must not start the main feed's video under the thread panel.
  await js(`(() => { window.played = []; HTMLMediaElement.prototype.play = function () { played.push(this.dataset.src); return Promise.resolve(); };
    all('article')[2].scrollIntoView(); })()`);
  await until(`played.length > 0`);
  assert.ok(await js(`all('video').every(v => !v.muted)`), 'films play with sound');
  await js(`all('article')[2].querySelector('.open').click()`);
  await until(`all('.row').length === 3`);
  await js(`all('.thumb').slice(-1)[0].click()`);
  await new Promise(done => setTimeout(done, 400));
  await js(`(() => { played.length = 0; history.back(); })()`);
  await until(`all('.layer').length === 1`);
  await new Promise(done => setTimeout(done, 400));
  assert.deepEqual(await js(`played`), [], 'nothing plays under the thread panel');
  await js(`all('.thumb').slice(-1)[0].click()`);
  await js(`history.go(-2)`);
  await until(`all('.layer').length === 0 && played.length > 0`);

  const pause = ms => new Promise(done => setTimeout(done, ms));
  const position = `(() => { const f = root.querySelector('.feed'); return f.querySelectorAll('.card')[Math.round(f.scrollTop / f.clientHeight)].querySelector('.text').textContent; })()`;
  // A picture that failed loads again after a tap on the retry button.
  breakFiles = true;
  await js(`click('Odśwież')`);
  await until(`root.querySelector('.problem')?.textContent.includes('HTTP 500')`);
  breakFiles = false;
  await js(`root.querySelector('.problem button').click()`);
  await until(`all('article img')[0].naturalWidth > 0 && !all('article')[0].querySelector('.problem')`);
  // The test video never loads, so a retry that really asks the server again must fail again.
  await js(`all('article')[2].scrollIntoView()`);
  await until(`all('article')[2].querySelector('.problem')`);
  await js(`(() => { window.oldProblem = all('article')[2].querySelector('.problem'); oldProblem.querySelector('button').click(); })()`);
  await until(`!oldProblem.isConnected && all('article')[2].querySelector('.problem')`);
  await js(`click('/*/')`);
  await until(`root.textContent.includes('długi 0-0')`);
  await pause(2500);
  assert.equal(await js(position), 'długi 0-0', 'a board opens at its newest post');
  assert.deepEqual(opened, ['/*/'], 'only the first page is loaded');
  assert.equal(await js(`location.pathname`), '/s/', 'switching boards does not reload the page');
  assert.ok(!(await js(`root.textContent.includes('Druga')`)), 'the terms do not come back');

  await js(`click('Odśwież')`);
  await until(`root.textContent.includes('długi 0-0')`);
  await pause(2500);
  assert.equal(await js(position), 'długi 0-0', 'refresh shows the newest post');
  assert.deepEqual(opened, ['/*/', '/*/'], 'refresh loads one page, not the whole board');

  const tapped = Date.now();
  for (let i = 0; i < 6; i++) await js(`click('Odśwież')`);
  await until(`root.textContent.includes('długi 0-0')`);
  assert.ok(Date.now() - tapped < 1200, 'repeated refreshes do not queue up');
  await pause(500);

  // Jumping to the loading card must continue with the next post, not skip a page.
  await js(`(() => { const f = root.querySelector('.feed'); f.scrollTop = f.scrollHeight; })()`);
  await until(`root.textContent.includes('długi 1-0')`);
  await pause(1500);
  assert.equal(await js(position), 'długi 1-0');

  // Android may kill the app in the background; starting again must return to the same post.
  await js(`(() => { const f = root.querySelector('.feed'); f.scrollTop = 13 * f.clientHeight; })()`);
  await pause(800);
  assert.equal(await js(position), 'długi 1-3');
  await send('Page.navigate', { url: `${origin}/s/` });
  await until(`root.textContent.includes('długi 1-3')`);
  await pause(500);
  assert.equal(await js(position), 'długi 1-3', 'the place is kept after a restart');
  await js(`click('Odśwież')`);
  await until(`${position} === 'długi 0-0'`);
  // Retrying after a failed switch shows the chosen board, not the old place.
  await js(`click('/s/')`);
  await until(`all('article').length === 4`);
  await pause(300);
  await js(`(() => { const f = root.querySelector('.feed'); f.scrollTop = 2 * f.clientHeight; })()`);
  await pause(600);
  failBoard = true;
  await js(`click('/*/')`);
  await until(`root.textContent.includes('HTTP 500')`);
  failBoard = false;
  await js(`click('Wczytaj ponownie')`);
  await until(`${position} === 'długi 0-0'`);
  await send('Page.navigate', { url: `${origin}/s/index.html` });
  await until(`all('article').length > 0`);
  // A page without thumbnails still gives the site's script time to set its cookie.
  await js(`(() => { document.cookie = 'kfps=; max-age=0; path=/'; window.oldPage = true; })()`);
  await send('Page.navigate', { url: `${origin}/*/` });
  await until(`!window.oldPage && all('article').length > 0`);
  assert.ok(await js(`document.cookie.includes('kfps')`), 'the feed waits for the cookie');
  // The category list shows every board and opens the chosen one.
  await js(`click('Działy')`);
  await until(`all('.board').length === 36`);
  await shot('10-boards.png');
  await js(`(() => { const find = root.querySelector('.find'); find.focus(); document.execCommand('insertText', false, 'techno'); if (find.value !== 'techno') throw new Error('typing does not work'); find.dispatchEvent(new Event('input')); })()`);
  assert.equal(await js(`all('.board').filter(b => b.offsetHeight).map(b => b.textContent).join()`), '/tech/Technologia', 'search leaves only the matching board');
  assert.equal(await js(`all('h3').filter(h => h.offsetHeight).length`), 1);
  await js(`click('Technologia')`);
  await until(`all('.layer').length === 0 && root.textContent.includes('tech 0 0 start')`);
  await until(`root.querySelector('nav [aria-current]').textContent === '/tech/ ▾'`);
  await pause(500);
  assert.ok(await js(`root.textContent.includes('tech 0 0 start')`));

  // Roach (light + dark following system) is the default look; Stars is the third option. Choice survives a restart.
  const look = `(() => { const f = getComputedStyle(root.querySelector('.feed')); const b = getComputedStyle(root.querySelector('.feed'), '::before'); return [f.backgroundColor, b.backgroundImage, b.backgroundPosition, b.filter, b.mixBlendMode]; })()`;
  const pickTheme = async name => {
    await js(`click('Ustawienia')`);
    await until(`all('.layer').length === 1`);
    await js(`all('.seg button').find(b => b.textContent === '${name}').click()`);
    await js(`all('.seg button').find(b => b.textContent === '${name}').scrollIntoView()`);
    await pause(300);
    await shot(`14-settings-${name}.png`);
    await js(`click('Zamknij')`);
    await until(`all('.layer').length === 0`);
  };
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await pause(100);
  const roach = await js(look);
  assert.equal(roach[0], 'rgb(255, 254, 237)');
  assert.ok(roach[1].includes('/img/themes/stars_5') && roach[1].includes('/img/themes/mitsuba_1'));
  assert.equal(roach[3], 'none');
  // Expanded text overlay must fade out to full transparency at its top edge (no hard horizontal seam).
  const openFade = await js(`(() => { const info = root.querySelector('.info'); const had = info.classList.contains('is-open'); info.classList.add('is-open'); const bg = getComputedStyle(info).backgroundImage; if (!had) info.classList.remove('is-open'); return bg; })()`);
  assert.match(openFade, /rgba\(255,\s*254,\s*237,\s*0\)\s*100%\)/, 'Roach expanded overlay fades to transparent');
  await shot('11-roach-feed.png');
  // In Auto mode, switching system color scheme to dark activates Roach Dark with the exact same art in the same position.
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await until(`getComputedStyle(root.querySelector('.feed')).backgroundColor === 'rgb(21, 18, 14)'`);
  const roachDark = await js(look);
  assert.equal(roachDark[1], roach[1], 'Roach Dark reuses the exact same roach art URLs');
  assert.equal(roachDark[2], roach[2], 'Roach Dark keeps the exact same art positions');
  assert.ok(roachDark[3].includes('invert(') && roachDark[3].includes('hue-rotate('), 'Roach Dark darkens the art via filter');
  assert.equal(roachDark[4], 'lighten', 'Roach Dark blends art without a rectangle seam');
  const openFadeDark = await js(`(() => { const info = root.querySelector('.info'); const had = info.classList.contains('is-open'); info.classList.add('is-open'); const bg = getComputedStyle(info).backgroundImage; if (!had) info.classList.remove('is-open'); return bg; })()`);
  assert.match(openFadeDark, /rgba\(21,\s*18,\s*14,\s*0\)\s*100%\)/, 'Roach Dark expanded overlay fades to transparent');
  await shot('11-roach-dark-feed.png');
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await until(`getComputedStyle(root.querySelector('.feed')).backgroundColor === 'rgb(255, 254, 237)'`);
  // Manual override to Roach Dark persists regardless of light system mode.
  await pickTheme('Ciemny');
  assert.ok(await js(`hostCalls.some(c => c[0] === 'setTheme' && c[1] === 'roach-dark')`), 'Android is told roach-dark');
  assert.equal((await js(look))[0], 'rgb(21, 18, 14)');
  await pickTheme('Stars');
  assert.ok(await js(`hostCalls.some(c => c[0] === 'setTheme' && c[1] === 'stars')`), 'Android is told stars');
  await js(`window.oldPage = true`);
  await send('Page.navigate', { url: `${origin}/tech/` });
  await until(`!window.oldPage && all('article').length > 0`);
  assert.equal(await js(`getComputedStyle(root.querySelector('.feed')).backgroundColor`), 'rgb(0, 0, 0)');
  assert.ok(await js(`getComputedStyle(root.querySelector('.feed'), '::before').backgroundImage.includes('${origin}/img/themes/stars_1')`));
  await js(`click('/s/')`);
  await until(`all('article img')[0]?.naturalWidth > 0`);
  await shot('11-stars-feed.png');
  await js(`all('article')[0].querySelector('.open').click()`);
  await until(`all('.row').length === 3`);
  await shot('12-stars-thread.png');
  const secret = `all('.spoiler').find(s => s.textContent === 'sekret')`;
  assert.equal(await js(`getComputedStyle(${secret}).color`), 'rgba(0, 0, 0, 0)', 'a spoiler is hidden');
  assert.notEqual(await js(`(${secret}.click(), getComputedStyle(${secret}).color)`), 'rgba(0, 0, 0, 0)', 'and a tap shows it');
  await js(`history.back()`);
  await until(`all('.layer').length === 0`);
  await js(`click('Działy')`);
  await until(`all('.board').length === 36`);
  await shot('13-stars-boards.png');
  await js(`history.back()`);
  await until(`all('.layer').length === 0`);
  await pickTheme('Jasny');
  assert.deepEqual(await js(look), roach);
  await pickTheme('Auto');
  assert.ok(await js(`hostCalls.some(c => c[0] === 'setTheme' && c[1] === 'auto')`), 'Android is told auto');
  await js(`click('Działy')`);
  await until(`all('.board').length === 36`);
  await shot('13-roach-boards.png');
  await js(`history.back()`);
  await until(`all('.layer').length === 0`);

  // Bookmarks: added with a tap, kept after a restart, open the thread at the post, and can be removed.
  const restart = async (path, prepare = '') => {
    await js(`(() => { ${prepare}; window.oldPage = true; })()`);
    await send('Page.navigate', { url: origin + path });
    await until(`!window.oldPage && all('article').length > 0`);
  };
  const dblTap = async cardIdx => {
    await js(`all('article')[${cardIdx}].scrollIntoView()`);
    await new Promise(done => setTimeout(done, 500));
    const pt = await js(`(() => { const r = all('article')[${cardIdx}].getBoundingClientRect(); return { x: r.x + r.width * 0.35, y: r.y + r.height * 0.3 }; })()`);
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: pt.x, y: pt.y, id: 0 }] });
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [], after: 20 });
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: pt.x, y: pt.y, id: 0 }], after: 100 });
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [], after: 20 });
  };
  await restart('/s/', `sessionStorage.karaBoard = 's'`);
  await until(`all('article').length === 4`);
  await dblTap(1);
  await until(`all('article')[1].dataset.fav === '1' && root.textContent.includes('Dodano do ulubionych')`);
  await restart('/s/', `sessionStorage.karaBoard = 's'`);
  assert.deepEqual(await js(`all('article').slice(0, 3).map(a => a.dataset.fav === '1')`), [false, true, false]);
  await js(`click('Ulubione')`);
  await until(`all('.layer .fav-card').length === 1`);
  await new Promise(done => setTimeout(done, 350));
  await shot('26-ulubione-v222.png');
  await js(`all('.layer .fav-main')[0].click()`);
  await until(`all('.row').length === 3 && root.querySelector('.target .meta').textContent.endsWith('2')`);
  await js(`history.back()`);
  await until(`all('.layer').length === 0`);
  // Long-press inside Ulubione reveals inline delete confirmation without opening the thread.
  await js(`click('Ulubione')`);
  await until(`all('.layer .fav-card').length === 1`);
  await new Promise(done => setTimeout(done, 350));
  await js(`all('.layer .fav-main')[0].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))`);
  await until(`root.querySelector('.fav-del')`);
  await shot('27-ulubione-delete.png');
  await js(`click('Usuń')`);
  await until(`localStorage.karaBookmarks === '[]' && all('.layer .fav-card').length === 0`);
  assert.ok(!(await js(`all('article')[1].dataset.fav`)), 'deleting from Ulubione clears card favorite marker');
  await js(`history.back()`);
  await until(`all('.layer').length === 0`);
  // Long-pressing a feed card (480ms hold) opens its thread.
  const holdPt = await js(`(() => { const r = all('article')[1].getBoundingClientRect(); return { x: r.x + r.width * 0.35, y: r.y + 80 }; })()`); // later the empty space above the panel, where a click closes it
  await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: holdPt.x, y: holdPt.y, id: 0 }] });
  await new Promise(done => setTimeout(done, 580));
  await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [], after: 580 });
  await until(`all('.layer').length === 1 && all('.row').length === 3`);
  await pause(400);
  assert.equal(await js(`all('.layer').length`), 1, 'the click of the release does not close the panel it opened');
  await js(`history.back()`);
  await until(`all('.layer').length === 0`);
  // The first tap on a button of that card works; the hold must not swallow it.
  const openPt = await js(`(() => { const r = all('article')[1].querySelector('.rail .open').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...openPt, id: 0 }] });
  await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await until(`all('.layer').length === 1`, 20);
  await js(`history.back()`);
  await until(`all('.layer').length === 0`);

  // Every filter shows only its own kind of post.
  const kinds = `all('article').map(a => a.querySelector('.slide video') ? 'video' : a.querySelector('.slide img') ? 'image' : 'text').join()`;
  for (const [label, expected] of [['Obrazki', 'image,image'], ['Wideo', 'video'], ['Tekst', 'text'], ['Wszystko', 'image,text,video,image']]) {
    await js(`click('Ustawienia')`);
    await until(`all('.layer').length === 1`);
    await js(`click('${label}')`);
    await js(`click('Zamknij')`);
    await until(`all('.layer').length === 0 && ${kinds} === '${expected}'`);
  }

  // Ukryj obejrzane is ON by default (when karaHideSeen is unset); history also records while OFF so turning it back ON works retroactively.
  // Clear history resets both lists without resurrecting them, and empty state offers Pokaż obejrzane.
  const toggleSeen = async () => { await js(`click('Ustawienia')`); await until(`all('.layer').length === 1`); await js(`click('Ukryj obejrzane')`); await js(`click('Zamknij')`); await until(`all('.layer').length === 0`); };
  await js(`(() => { localStorage.testDefaultHideSeen = '1'; localStorage.removeItem('karaHideSeen'); localStorage.removeItem('karaSeen'); window.oldPage = true; })()`);
  await send('Page.navigate', { url: `${origin}/s/` });
  await until(`!window.oldPage && all('article').length === 4`);
  await js(`click('Ustawienia')`);
  await until(`all('.layer').length === 1`);
  assert.equal(await js(`[...root.querySelectorAll('.opt-row')].find(r => r.textContent.includes('Ukryj obejrzane')).getAttribute('aria-checked')`), 'true', 'Ukryj obejrzane defaults to ON');
  await js(`click('Zamknij')`);
  await until(`all('.layer').length === 0`);
  await js(`localStorage.removeItem('testDefaultHideSeen')`);
  await toggleSeen(); // turn OFF
  await js(`localStorage.removeItem('karaSeen')`);
  await js(`click('Odśwież')`);
  await until(`${kinds} === 'image,text,video,image'`);
  await js(`all('article')[1].scrollIntoView()`);
  await until(`JSON.parse(localStorage.karaSeen || '[]').length === 2`);
  assert.deepEqual(await js(`JSON.parse(localStorage.karaSeen)`), ['s:4', 's:2'], 'compact board:id keys recorded while off');
  await toggleSeen(); // turn ON
  await until(`${kinds} === 'video,image'`);
  await js(`all('article')[1].scrollIntoView()`);
  await until(`JSON.parse(localStorage.karaSeen || '[]').length === 4`);
  await js(`click('Odśwież')`);
  await until(`root.textContent.includes('Wszystko tu już widziałeś') && root.textContent.includes('ukryto: 4')`);
  await js(`click('Pokaż obejrzane')`);
  await until(`${kinds} === 'image,text,video,image'`);
  await toggleSeen(); // turn OFF
  await until(`${kinds} === 'image,text,video,image'`);
  await js(`click('Ustawienia')`);
  await until(`all('.layer').length === 1`);
  assert.ok(await js(`root.textContent.includes('Zapamiętano: 4')`), 'clear row shows seen count');
  await js(`click('Wyczyść historię obejrzanych')`);
  await until(`all('button').some(b => b.textContent === 'Wyczyść')`);
  await js(`click('Wyczyść')`);
  await until(`JSON.parse(localStorage.karaSeen || '[]').length === 0 && JSON.parse(localStorage.karaRecentSeen || '[]').length === 0`);
  await js(`click('Zamknij')`);
  await until(`all('.layer').length === 0 && ${kinds} === 'image,text,video,image'`);
  // Legacy thread|id entries are converted on read when hiding is enabled.
  await js(`localStorage.karaSeen = JSON.stringify(['${origin}/s/res/1.html|1'])`);
  await toggleSeen(); // turn ON
  await until(`${kinds} === 'image,text,image'`);
  await toggleSeen(); // turn OFF (stays OFF for subsequent board/refresh assertions)
  await js(`localStorage.removeItem('karaSeen')`);
  await until(`${kinds} === 'image,text,video,image'`);

  // A film keeps its speed after it was unloaded far from the screen.
  const usual = pages['/s/'];
  pages['/s/'] = `<div class="thread">${post(600, 600, file('a.webm'))}${Array.from({ length: 6 }, (_, i) => post(500 - i, 500 - i, text(`wpis ${i}`))).join('')}</div>`;
  await js(`click('Odśwież')`);
  await until(`all('article').length === 7`);
  await tap(0, '1×');
  await until(`all('video')[0].playbackRate === 1.5`);
  await shot('15-video-speed.png');
  // Holding the right half of a playing film speeds it up until the release; a shorter hold there, or any on the left, opens the thread.
  await js(`(() => { const v = all('video')[0]; v.defaultPlaybackRate = v.playbackRate = 1; Object.defineProperty(v, 'paused', { configurable: true, value: false }); })()`);
  const press = (type, x, y = 420) => send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 0 }] });
  await press('touchStart', 300);
  await until(`all('video')[0].playbackRate === 1.75 && all('.boost').length === 1`, 30);
  await shot('16-boost.png');
  await press('touchMove', 300, 300);
  await press('touchMove', 300, 200);
  assert.deepEqual(await js(`[all('video')[0].playbackRate, root.querySelector('.feed').scrollTop]`), [1.75, 0], 'a drifting finger keeps the speed and the post');
  await press('touchEnd');
  await until(`all('video')[0].playbackRate === 1 && all('.boost').length === 0`, 20);
  // A tap right after releasing boost (even with a trusted WebView dblclick) must pause, not favorite the post.
  await js(`localStorage.removeItem('karaBookmarks')`);
  await press('touchStart', 300);
  await press('touchEnd');
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 300, y: 420, button: 'left', clickCount: 2 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 300, y: 420, button: 'left', clickCount: 2 });
  await pause(400);
  assert.equal(await js(`all('.layer').length`), 0, 'a long hold on the right opens no thread');
  assert.equal(await js(`JSON.parse(localStorage.karaBookmarks || '[]').length`), 0, 'pause tap after boost never favorites');
  for (const [x, ms] of [[300, 620], [90, 1100]]) {
    await press('touchStart', x);
    await pause(ms);
    assert.equal(await js(`all('video')[0].playbackRate`), 1);
    await press('touchEnd');
    await until(`all('.layer').length === 1`, 20);
    await pause(400);
    assert.equal(await js(`all('.layer').length`), 1, 'the thread stays open');
    await js(`history.back()`);
    await until(`all('.layer').length === 0`);
  }
  await js(`(() => { const v = all('video')[0]; delete v.paused; v.defaultPlaybackRate = v.playbackRate = 1.5; })()`);
  await js(`all('article')[6].scrollIntoView()`);
  await until(`!all('video')[0].getAttribute('src')`);
  await js(`all('article')[0].scrollIntoView()`);
  await until(`all('video')[0].getAttribute('src')`);
  assert.equal(await js(`all('video')[0].playbackRate`), 1.5, 'the speed matches its button');
  pages['/s/'] = usual;

  // A link to a post opens its thread there. So does a second link to the same thread, or the same link again.
  await restart('/s/res/1.html#p2', `sessionStorage.clear()`);
  const showsPost = id => `all('.layer').length === 1 && all('.row').length === 3 && root.querySelector('.target .meta')?.textContent.endsWith(' ${id}')`;
  await until(showsPost(2));
  for (const id of [4, 4, 2]) {
    await send('Page.navigate', { url: `${origin}/s/res/1.html#p${id}` });
    await pause(1000);
    await until(showsPost(id));
  }
  await js(`history.back()`);
  await until(`all('.layer').length === 0 && all('article').length > 0`);

  // A link to a numbered page opens that page; one that no longer exists opens the board from its start, skipping nothing.
  pages['/s/7.html'] = '<p>404</p>';
  for (const [link, first] of [['/s/1.html', 'linia 0'], ['/s/7.html', 'podpis']]) {
    await js(`(() => { sessionStorage.clear(); window.oldPage = true; })()`);
    await send('Page.navigate', { url: origin + link });
    await until(`!window.oldPage && all('article').length > 0`);
    assert.ok(await js(`all('article .text')[0].textContent.includes('${first}')`), `${link} starts at the right post`);
    await js(`(() => { const f = root.querySelector('.feed'); f.scrollTop = f.scrollHeight; })()`);
    await until(`root.textContent.includes('linia 59') && root.textContent.includes('To już ostatnia strona')`);
  }

  // The place survives an expired browser check on any board, with the open thread.
  const longBoard = async post => {
    await js(`click('/*/')`);
    await until(`root.textContent.includes('długi 0-0')`);
    await js(`(() => { const f = root.querySelector('.feed'); f.scrollTop = 9 * f.clientHeight; })()`);
    await until(`root.textContent.includes('długi 1-9')`);
    await js(`(() => { const f = root.querySelector('.feed'); f.scrollTop = ${post} * f.clientHeight; })()`);
    await pause(800);
  };
  const reloaded = async action => {
    await js(`(() => { window.oldPage = true; ${action}; })()`);
    await until(`!window.oldPage && all('article').length > 0`);
    await pause(500);
  };
  await restart('/s/', `sessionStorage.clear()`);
  expired = '/*/2.html';
  await longBoard(19);
  await until(`root.textContent.includes('HTTP 403')`);
  expired = '';
  await reloaded(`click('Wczytaj ponownie')`);
  assert.equal(await js(position), 'długi 1-9', 'an expired check does not lose the place');
  expired = '/s/res/2.html';
  await js(`click('/s/')`);
  await until(`all('article').length === 4`);
  await js(`all('article')[1].querySelector('.ref').click()`);
  await until(`root.querySelector('.layer')?.textContent.includes('HTTP 403')`);
  expired = '';
  await reloaded(`click('Spróbuj ponownie')`);
  await until(`all('.layer').length === 1 && all('.row').length === 3`);

  // Back from a link returns to the post read before it, also when that session began with a link.
  for (const start of ['/s/', '/s/res/9.html']) {
    await restart(start, `sessionStorage.clear()`);
    if (start !== '/s/') { await until(`all('.row').length === 1`); await js(`history.back()`); await until(`all('.layer').length === 0`); }
    await longBoard(13);
    await restart('/s/res/1.html#p2', '');
    await until(showsPost(2));
    await js(`history.back()`);
    await until(`all('.layer').length === 0`);
    await pause(300);
    await reloaded(`history.back()`);
    assert.equal(await js(position), 'długi 1-3', `Back returns to the place, started from ${start}`);
    assert.equal(await js(`all('.layer').length`), 0);
  }
  // The same link again, after reading something else, opens its thread again.
  await restart('/s/res/9.html', '');
  await until(`all('.layer').length === 1`);

  // After Android stopped the app, the thread that was open opens again.
  await js(`localStorage.testReturning = 'true'`);
  await restart('/s/', `sessionStorage.clear()`);
  await until(`all('.layer').length === 1 && all('.row').length === 1`);
  await js(`delete localStorage.testReturning`);

  // A fresh start ignores the old place and shows random posts from different boards, without end.
  await js(`(() => { sessionStorage.clear(); localStorage.freshStart = '1'; window.oldPage = true; })()`);
  await send('Page.navigate', { url: `${origin}/s/` });
  await until(`!window.oldPage && all('article').length > 0`);
  assert.equal(await js(`root.querySelector('nav [aria-current]').textContent`), 'Losowe');
  const randomBySlot = new Map();
  const collectRandom = async () => {
    const rows = await js(`all('article').map((a, i) => [i, a.querySelector('.text')?.textContent || '']).filter(([, t]) => t)`);
    for (const [idx, t] of rows) randomBySlot.set(idx, t);
  };
  await collectRandom();
  for (let i = 0; i < 4; i++) {
    const count = await js(`all('article').length`);
    await js(`(() => { const f = root.querySelector('.feed'); f.scrollTop = f.scrollHeight; })()`);
    await until(`all('article').length > ${count}`);
    await pause(300);
    await collectRandom();
  }
  const random = [...randomBySlot.values()];
  assert.equal(new Set(random).size, random.length, 'no post twice');
  assert.ok(new Set(random.map(t => t.split(' ')[0])).size >= 6, 'posts come from many boards');
  assert.deepEqual(random.filter(t => t.includes('odpowiedź')), [], 'only posts that start a thread, never replies');
  assert.ok(new Set(random.map(t => t.split(' ')[1])).size >= 3, 'not only from the first page');
  assert.ok(await js(`all('article:not([data-virtual="1"])').every(a => a.querySelector('.open'))`), 'every hydrated post leads to its thread');
  assert.ok(randomRequests.length < 80, `gentle on the server: ${randomRequests.length} requests`);
  // The same start after Android stopped the app returns to the same random post.
  await pause(600);
  const place = await js(position);
  await js(`(() => { localStorage.testReturning = 'true'; sessionStorage.clear(); window.oldPage = true; })()`);
  await send('Page.navigate', { url: `${origin}/s/` });
  await until(`!window.oldPage && all('article').length > 0`);
  await pause(300);
  assert.equal(await js(position), place);
  await js(`(() => { delete localStorage.freshStart; delete localStorage.testReturning; localStorage.removeItem('karaFeedPlace3'); sessionStorage.clear(); })()`);
  refuseAll = true;
  await send('Page.navigate', { url: `${origin}/s/` });
  await new Promise(done => setTimeout(done, 14000)); // first round, then the one automatic reload
  await until(`root.textContent.includes('HTTP 403') && root.textContent.includes('regulamin, kfps')`);
  await shot('5-refused.png');

  // --- Regression checks for v1.9 fixes ---
  // 1. Terms rejection has a recovery button instead of a dead end.
  refuseAll = false;
  await js(`(() => { document.cookie = 'regulamin=; max-age=0; path=/'; localStorage.clear(); sessionStorage.clear(); window.oldPage = true; })()`);
  await send('Page.navigate', { url: `${origin}/s/` });
  await until(`!window.oldPage && root.textContent.includes('Akceptuję regulamin')`);
  await js(`click('Nie zgadzam się')`);
  await until(`root.textContent.includes('Pokaż regulamin')`);
  await js(`click('Pokaż regulamin')`);
  await until(`root.textContent.includes('Akceptuję regulamin')`);
  await js(`click('Akceptuję regulamin')`);
  await until(`all('article').length > 0`);

  // 2. A poisoned saved place loads nothing from other sites. Written after the feed's own save on leaving the page.
  await js(`(() => {
    const evil = 'https://evil.invalid/';
    const poison = JSON.stringify({ at: Date.now(), board: 's', page: 0, pages: [[1, evil + 's/1.html']], index: 0,
      thread: { thread: evil + 's/res/1.html', id: '1' },
      posts: [{ id: '1', op: true, files: [[evil + 'x.png', evil + 't.png']], html: 'zatrute', thread: evil + 's/res/1.html', board: 's', time: '', stamp: 1 }] });
    document.addEventListener('visibilitychange', () => localStorage.setItem('karaFeedPlace3', poison));
    window.oldPage = true;
  })()`);
  await send('Page.navigate', { url: `${origin}/s/` });
  await until(`!window.oldPage && all('article').length > 0`);
  assert.deepEqual(await js(`[root.textContent.includes('zatrute'), root.innerHTML.includes('evil.invalid'), all('article')[0].querySelectorAll('.open').length, all('.layer').length]`),
    [true, false, 0, 0], 'the saved post is read, but nothing in it leads to another site');

  // --- Regression checks for v2.34 ---
  {
    const usual = pages['/s/'];
    const layers = count => until(`all('.layer').length === ${count}`);
    const toFeed = async () => { await js(`history.go(-all('.layer').length)`); await layers(0); };
    // The old page saves its feed once more while it closes, so the new one is reloaded from the board.
    const fresh = async () => {
      await restart('/s/', `localStorage.clear(); sessionStorage.karaBoard = 's'`);
      await js(`(() => { window.oldCard = all('article')[0]; click('/s/'); })()`);
      await until(`!oldCard.isConnected && all('article').length >= 4`);
    };
    // Android says whether the phone is dark, both at the start and after a change, whatever the media query claims.
    const background = `getComputedStyle(root.querySelector('.feed')).backgroundColor`;
    await restart('/s/', `localStorage.clear(); sessionStorage.karaBoard = 's'; localStorage.testSystemDark = '1'`);
    assert.equal(await js(background), 'rgb(21, 18, 14)', 'Auto starts dark');
    await js(`(() => { localStorage.testSystemDark = '0'; dispatchEvent(new Event('karaSystemTheme')); })()`);
    assert.equal(await js(background), 'rgb(255, 254, 237)', 'Auto follows the phone');

    // http and www addresses of the site open the thread here; other subdomains leave the app.
    pages['/s/'] = usual.replace('</div><a href="/s/1.html">', `${post(78, 78, file('c.png') + text('<a href="http://www.karachan.org/s/res/9.html">stary adres</a> <a href="https://blog.karachan.org/x">blog</a>'))}</div><a href="/s/1.html">`);
    await fresh();
    assert.ok(await js(`all('article .ref').some(r => r.textContent === 'blog')`));
    await js(`all('article .ref').find(r => r.textContent === 'stary adres').click()`);
    await until(`all('.layer').length === 1 && all('.row').length === 1`);
    await toFeed();
    pages['/s/'] = usual;

    // A quote that links to another board opens that board's thread, even when this thread has a post with the same number.
    const thread4 = pages['/s/res/4.html'];
    pages['/s/res/4.html'] = thread4.replace(`</div>${terms}`, `${post(1, 6, text('<a href="/z/res/2.html#p2">&gt;&gt;2</a>'))}</div>${terms}`);
    pages['/z/res/2.html'] = `<div class="thread">${post(2, 2, text('z innego działu')).replaceAll('/s/res/', '/z/res/')}</div>`;
    await fresh();
    await js(`all('article')[0].querySelector('.open').click()`);
    await until(`all('.row').length >= 3`);
    await js(`all('.row .ref').findLast(r => r.textContent === '>>2').click()`);
    await until(`all('.layer').length === 2 && root.lastElementChild.textContent.includes('z innego działu')`);
    pages['/s/res/4.html'] = thread4;
    await toFeed();

    // Each open thread keeps its own order, also in the viewer opened from it.
    await js(`all('article')[0].querySelector('.open').click()`);
    await until(`all('.row').length === 3`);
    await js(`click('Najstarsze')`);
    await js(`all('.row .ref').find(r => r.textContent === '>>9').click()`);
    await layers(2);
    await until(`root.lastElementChild.querySelectorAll('.row').length === 1 && root.lastElementChild.querySelector('.target')`);
    await js(`click('Najnowsze')`);
    await js(`history.back()`);
    await layers(1);
    assert.ok(await js(`root.querySelector('.sort-chip').textContent.includes('Najnowsze')`));
    await js(`all('.row .thumb')[0].click()`);
    await until(`all('.layer .feed article').length === 2`);
    assert.ok(await js(`root.querySelector('.layer .feed article').textContent.includes('podpis')`), 'the viewer follows the order on screen');

    // Holding the right half speeds up a film in the viewer as well, where there is no thread to open.
    await until(`all('.layer .feed video').length === 1`);
    await js(`(() => { const v = root.querySelector('.layer .feed video'); Object.defineProperty(v, 'paused', { configurable: true, value: false }); v.closest('article').scrollIntoView(); })()`);
    await pause(500);
    await touch('touchStart', [300, 420]);
    await until(`root.querySelector('.layer .feed video').playbackRate === 1.75`, 30);
    await touch('touchEnd');
    await until(`root.querySelector('.layer .feed video').playbackRate === 1`, 20);
    assert.equal(await js(`all('.layer').length`), 2);
    await toFeed();

    // A setting changed and put back leaves the feed as it was.
    await js(`(() => { window.kept = all('article')[1]; kept.scrollIntoView(); })()`);
    await pause(700);
    await js(`click('Ustawienia')`);
    await layers(1);
    await js(`click('Obrazki')`);
    await js(`click('Wszystko')`);
    await js(`click('Zamknij')`);
    await layers(0);
    await pause(300);
    assert.deepEqual(await js(`[kept.isConnected, ${at}]`), [true, 1]);

    // The finger that opened a thread by holding no longer moves the feed behind it.
    await touch('touchStart', [100, 300]);
    await layers(1);
    for (const y of [290, 260, 220, 150]) await touch('touchMove', [100, y]);
    await touch('touchEnd');
    await pause(500);
    assert.equal(await js(at), 1, 'the feed stays on the post');
    await toFeed();

    // A second finger during a swipe zooms around the fingers, not around where the picture was.
    await js(`all('article')[0].scrollIntoView()`);
    await pause(500);
    await touch('touchStart', [150, 500]);
    for (const y of [480, 440, 400, 360]) await touch('touchMove', [150, y]);
    await touch('touchStart', [150, 360], [250, 360]);
    assert.equal(await js(`all('article')[0].querySelector('.slide img').style.transformOrigin.split(' ')[1]`), '360px');
    await touch('touchEnd');
    await pause(500);

    // Searching boards looks at their names only and says when nothing fits.
    await js(`click('Działy')`);
    await layers(1);
    const search = q => js(`(() => { const f = root.querySelector('.find'); f.value = '${q}'; f.dispatchEvent(new Event('input')); return [all('.layer .board').filter(b => !b.hidden).length, all('.layer .row').some(r => !r.hidden && r.textContent.includes('Brak pasujących'))]; })()`);
    assert.deepEqual(await search('qqqq'), [0, true]);
    assert.deepEqual(await search('wszystkich'), [0, true]);
    assert.deepEqual(await search('losowe'), [1, false]);
    await toFeed();

    // The 101st favourite says that it pushed out the oldest one.
    await js(`localStorage.karaBookmarks = JSON.stringify(Array.from({ length: 100 }, (_, i) => ({ thread: '${origin}/s/res/' + (700 + i) + '.html', id: String(700 + i), board: 's', title: 'wpis ' + i })))`);
    await dblTap(0);
    await until(`root.textContent.includes('limit 100')`);
    assert.deepEqual(await js(`(() => { const b = JSON.parse(localStorage.karaBookmarks); return [b.length, b[0].nsfw, b[0].spoiler]; })()`), [100, false, false]);
    // A favourite marked NSFW is hidden even when the start of its text is not.
    await restart('/tech/', `localStorage.karaNsfw = 'hide'; localStorage.karaBookmarks = JSON.stringify([{ thread: '${origin}/tech/res/1.html', id: '1', board: 'tech', title: 'zwykły tytuł', nsfw: true }])`);
    await js(`click('Ulubione')`);
    await until(`root.textContent.includes('ukryto NSFW: 1')`);
    await toFeed();

    // The offline cache keeps 20 posts of a longer feed. Pictures of a feed that was left stop loading.
    await fresh();
    await until(`all('article .slide img')[0].getAttribute('src')`);
    await js(`(() => { window.oldImage = all('article .slide img')[0]; click('/*/'); })()`);
    assert.equal(await js(`oldImage.getAttribute('src')`), null);
    for (let i = 0; i < 5; i++) { await js(`all('article').length && all('article').slice(-1)[0].scrollIntoView()`); await pause(700); }
    assert.ok(await js(`all('article').length > 25`));
    await js(`all('article')[0].scrollIntoView()`);
    await until(`JSON.parse(localStorage.karaFeedCache).posts.length === 20`);

    // An expired browser check offers the site itself, where it can be passed.
    expired = '/s/';
    await js(`click('/s/')`);
    await until(`root.textContent.includes('HTTP 403') && all('button').some(b => b.textContent === 'Pokaż zwykłą stronę')`);
    expired = '';

    // Losowe that found nothing yet, with pages left, can go on. The closed /noc/ is no error.
    await js(`(() => { localStorage.clear(); localStorage.karaNsfw = 'hide'; localStorage.karaFilter = 'image'; sessionStorage.karaBoard = 'z'; window.oldPage = true; })()`);
    await send('Page.navigate', { url: `${origin}/s/` });
    await until(`!window.oldPage && Boolean(root.querySelector('nav'))`);
    const loadsBefore = randomRequests.length;
    await js(`click('Losowe')`);
    await until(`all('button').some(b => b.textContent === 'Szukaj dalej')`, 200);
    assert.equal(await js(`all('article').length`), 0, 'empty random filter shows Szukaj dalej with 0 articles');
    const loads = randomRequests.length;
    assert.ok(loads > loadsBefore, 'initial random search fetched boards');
    await js(`click('Szukaj dalej')`);
    await until(`all('button').some(b => b.textContent === 'Szukaj dalej')`, 200);
    await pause(300);
    assert.ok(randomRequests.length > loads, 'Szukaj dalej triggers additional random requests');
    await fresh();
  }

  // 3. copyFormatted handles malformed hrefs, whitespace/uppercase external links, and whitespace-separated pulse banners.
  const origS = pages['/s/'];
  pages['/s/'] = origS.replace('</div><a href="/s/1.html">',
    `${post(77, 77, file('multi1.png') + file('multi2.png') + text('<a href="//[invalid">badlink</a> <a href="  HTTPS://evil.example/a">extlink</a> <style>@keyframes pulse { 0% { background: #000; } }</style>\n<span>SPACED</span>'))}</div><a href="/s/1.html">`);
  assert.ok(pages['/s/'].includes('SPACED'), 'fixture includes SPACED');
  await js(`(() => { localStorage.clear(); sessionStorage.karaBoard = 's'; window.oldPage = true; })()`);
  await send('Page.navigate', { url: `${origin}/s/` });
  await until(`!window.oldPage && all('article').length > 0`);
  await js(`click('Odśwież')`);
  await until(`all('article').length >= 4 && root.textContent.includes('SPACED')`);
  assert.equal(await js(`all('.pulse').some(el => el.textContent === 'SPACED')`), true, 'whitespace-separated pulse banner styled');
  assert.equal(await js(`all('.ref').some(el => el.textContent === 'extlink')`), true, 'whitespace+uppercase external link converted');
  assert.ok(await js(`root.textContent.includes('badlink') && !all('.ref').some(el => el.textContent === 'badlink')`), 'a malformed link stays plain text');

  // 4. Pinch-zooming slide 2 of a multi-file carousel keeps scrollLeft on slide 2 (does not reset to 0).
  await js(`(() => { const art = all('article').find(a => a.querySelector('.media.many')); art.scrollIntoView(); const m = art.querySelector('.media.many'); m.scrollLeft = m.clientWidth; })()`);
  await pause(300);
  const beforeScroll = await js(`all('article').find(a => a.querySelector('.media.many')).querySelector('.media.many').scrollLeft`);
  assert.ok(beforeScroll > 0, 'carousel scrolled to slide 2');
  await touch('touchStart', [150, 400]);
  await touch('touchStart', [150, 400], [250, 400]);
  await touch('touchMove', [120, 390], [280, 390]);
  const duringScroll = await js(`all('article').find(a => a.querySelector('.media.many')).querySelector('.media.many').scrollLeft`);
  assert.equal(duringScroll, beforeScroll, 'pinch zoom on slide 2 must not reset scrollLeft');
  await touch('touchEnd');

  // Saving all files keeps the button off until the last one is done. A file still in the gallery is skipped; a deleted one saves again.
  const many = await js(`all('article').findIndex(a => a.querySelector('.media.many'))`);
  const allButton = `[...all('article')[${many}].querySelectorAll('.rail button')][1]`;
  await js(`(() => { gallery.length = begun.length = 0; })()`);
  slowFile = 'multi2.png';
  await tap(many, 'Wszystkie');
  await until(`gallery.join() === 'multi1.png'`);
  await pause(3000);
  assert.ok(await js(`${allButton}.disabled`), 'the button stays off while the second file downloads');
  await until(`gallery.length === 2 && ${allButton}.textContent.includes('Wszystkie') && !${allButton}.disabled`);
  slowFile = '';
  await js(`gallery.shift()`);
  await tap(many, 'Wszystkie');
  await until(`gallery.length === 2 && !${allButton}.disabled`);
  assert.deepEqual(await js(`begun`), ['multi1.png', 'multi2.png', 'multi1.png']);
  // Both buttons at once save the file on screen once.
  await js(`(() => { gallery.length = begun.length = 0; })()`);
  slowFile = 'multi2.png';
  await tap(many, 'Wszystkie');
  await tap(many, 'Zapisz');
  await until(`gallery.length === 2 && !${allButton}.disabled`);
  slowFile = '';
  assert.deepEqual(await js(`begun`), ['multi1.png', 'multi2.png']);

  // Without a connection a board shows only its own cached posts, through the current filter, and a retry repeats none.
  await js(`(() => { window.oldCard = all('article')[0]; click('Odśwież'); })()`);
  await until(`!oldCard.isConnected && all('article').length >= 4`);
  await pause(800);
  const ids = `all('article .text').map(t => t.textContent)`;
  offline = true;
  await js(`click('Odśwież')`);
  await until(`root.textContent.includes('Pokazuję ostatnio zapisane') && all('article').length > 0`);
  offline = false;
  await js(`click('Spróbuj ponownie')`);
  await until(`!root.textContent.includes('Pokazuję ostatnio zapisane')`);
  await pause(800);
  const back = await js(ids);
  assert.equal(new Set(back).size, back.length, 'no post twice after the connection returns');
  offline = true;
  await js(`click('Ustawienia')`);
  await until(`all('.layer').length === 1`);
  await js(`click('Tekst')`);
  await js(`click('Zamknij')`);
  await until(`all('.layer').length === 0 && root.textContent.includes('Pokazuję ostatnio zapisane')`);
  assert.equal(await js(`all('article .media').length`), 0, 'the filter holds for cached posts');
  await js(`click('/*/')`);
  await until(`root.textContent.includes('Brak połączenia z serwerem')`);
  assert.equal(await js(`all('article').length`), 0, 'posts of another board are not shown');
  offline = false;
  await js(`(() => { sessionStorage.karaBoard = 's'; localStorage.removeItem('karaFilter'); window.oldPage = true; })()`);
  await send('Page.navigate', { url: `${origin}/s/` });
  await until(`!window.oldPage && all('article').length > 0`);

  // 5. A long board of posts with two files each: only pictures near the screen load, each with its thumbnail behind it.
  const pair = id => post(id, id, file(`${id}a.png`) + file(`${id}b.png`) + text(`para ${id}`));
  pages['/s/'] = `<div class="thread">${Array.from({ length: 40 }, (_, i) => pair(700 - i)).join('')}</div>`;
  await js(`(() => { const seen = window.seen = []; new MutationObserver(m => m.forEach(({ target }) => target.style.backgroundImage && seen.push(target.dataset.src)))
    .observe(root, { subtree: true, attributes: true, attributeFilter: ['style'] }); click('Odśwież'); })()`);
  await until(`all('article').length === 40 && all('article img')[0].naturalWidth > 0`);
  await pause(500);
  const loaded = await js(`all('article img').filter(i => i.getAttribute('src')).map(i => i.dataset.src.split('/').pop())`);
  assert.ok(loaded.length <= 6 && loaded.every(name => parseInt(name) >= 698), `too many files loaded: ${loaded}`);
  assert.ok(await js(`seen.some(src => src.endsWith('700a.png'))`), 'the thumbnail shows while the picture loads');

  // 6. Coming back keeps every post below the reader, because the feed continues from the next page.
  await js(`window.oldPage = true`);
  await pause(800);
  await send('Page.navigate', { url: `${origin}/s/` });
  await until(`!window.oldPage && all('article').length > 0`);
  assert.equal(await js(`all('article').length`), 40, 'no post is lost on return');

  // 7. A deleted or empty thread says so.
  pages['/s/res/700.html'] = '<p>pusto</p>';
  await js(`all('article')[0].querySelector('.open').click()`);
  await until(`root.querySelector('.posts')?.textContent.includes('nie ma postów')`);
  await js(`history.back()`);
  pages['/s/'] = origS;

  // 8. Findings of the review of 2.1.
  await js(`(() => { localStorage.removeItem('karaFeedPlace3'); window.oldPage = true; root.querySelector('.feed').remove(); })()`);
  const lines = count => Array.from({ length: count }, (_, i) => `wers ${i}`).join('<br>');
  pages['/s/'] = `<div class="thread">${post(99, 99, text(lines(15)))}${post(98, 98, file('film.webm'))}${
    post(97, 97, text('<s>tajne <a href="https://x.example/">link</a> &gt;&gt;50</s> <a href="/s/res/9.html">adres wątku</a>'))}${
    post(96, 96, '<div class="file"><span class="fileText">Embed: <a href="https://youtu.be/x">sam film</a></span></div>' + text(''))}${
    post(95, 95, text(lines(10)))}</div>`;
  await send('Page.navigate', { url: `${origin}/s/` });
  await until(`!window.oldPage && all('article').length > 0`);
  await js(`click('Odśwież')`);
  await until(`all('article').length === 5 && root.textContent.includes('wers 14')`);
  await pause(500);
  // Unfolded text that fits on the screen must not swallow swipes.
  await js(`all('article')[0].querySelector('.more').click()`);
  await swipe(600, -600);
  await until(`${at} === 1`);
  await pause(1000);
  // A film paused by hand stays paused after a visit to the thread.
  await js(`(() => { HTMLMediaElement.prototype.play = function () { this.played2 = (this.played2 || 0) + 1; return Promise.resolve(); };
    Object.defineProperty(all('video')[0], 'paused', { value: false }); all('video')[0].click(); })()`);
  await js(`all('article')[1].querySelector('.open').click()`);
  await until(`all('.layer').length === 1`);
  await js(`history.back()`);
  await until(`all('.layer').length === 0`);
  await pause(300);
  assert.equal(await js(`all('video')[0].played2 || 0`), 0, 'a paused film does not start by itself');
  const hidden = `[...all('.spoiler')[0].querySelectorAll('*')].map(e => getComputedStyle(e).color)`;
  assert.deepEqual(await js(hidden), ['rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0)'], 'links and quotes in a spoiler are hidden');
  await js(`all('.spoiler')[0].click()`);
  assert.ok(!(await js(hidden)).includes('rgba(0, 0, 0, 0)'));
  assert.ok(await js(`all('.ref').some(b => b.textContent === 'sam film')`), 'a post with only an embedded film is shown');
  await js(`all('.ref').find(b => b.textContent === 'adres wątku').click()`);
  await until(`root.querySelector('.posts')?.textContent.includes('linia 59')`);
  await js(`history.back()`);
  await until(`all('.layer').length === 0`);
  // Landscape: text cut off by the low screen offers its button, inside the visible box.
  await send('Emulation.setDeviceMetricsOverride', { width: 850, height: 393, deviceScaleFactor: 1.5, mobile: true });
  await until(`!all('article')[4].querySelector('.more').hidden`);
  assert.ok(await js(`all('article')[4].querySelector('.more').getBoundingClientRect().bottom <= all('article')[4].querySelector('.big').getBoundingClientRect().bottom + 1`));
  await send('Emulation.setDeviceMetricsOverride', { width: 393, height: 850, deviceScaleFactor: 1.5, mobile: true });
  await until(`all('article')[4].querySelector('.more').hidden`);
  // A server error stays a server error after the retry.
  brokenBoard = true;
  await js(`click('Działy')`);
  await until(`all('.board').length === 36`);
  await js(`all('.board').find(b => b.textContent.startsWith('/b/')).click()`);
  await until(`root.textContent.includes('HTTP 502') && root.textContent.includes('Pokaż zwykłą stronę')`);
  await js(`(() => { window.oldPage = true; click('Wczytaj ponownie'); })()`);
  await until(`!window.oldPage && root.textContent.includes('HTTP 502')`);
  // "Pokaż zwykłą stronę" after document.body was cleared reloads the plain site without mounting the feed once.
  const rawEval = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result?.value;
  await js(`(() => { document.body.textContent = ''; window.oldPage = true; click('Pokaż zwykłą stronę'); })()`);
  for (let i = 0; i < 120; i++) {
    if (await rawEval(`!window.oldPage && document.body?.textContent.length > 0`).catch(() => false)) break;
    await pause(100);
  }
  assert.equal(await rawEval(`[...document.documentElement.children].some(el => el.shadowRoot)`), false, 'plain site shown without feed overlay');
  // Navigating again mounts the feed normally (one-shot escape hatch cleared).
  brokenBoard = false;
  await send('Page.navigate', { url: `${origin}/s/` });
  await until(`all('article').length > 0`);
  // Random mode shows the boards that answered and does not wait for one that never does.
  for (let i = 0; i < 3; i++) {
    hangNext = true;
    await js(`click('Losowe')`);
    await until(`all('article').length > 0`, 50);
    assert.ok(!hangNext, 'one board was left waiting');
  }
  // The deck by itself: posts already waiting are not held back by a slow board, and no page is asked for twice at once.
  {
    const deckCode = feedJs.slice(feedJs.indexOf('function pagerLinks('), feedJs.indexOf('function openSheet('));
    const asked = [];
    let release;
    const slow = new Promise(done => { release = done; });
    const op = (board, id) => ({ board, id, op: true, thread: `https://k/${board}/res/${id}.html`, files: new Map() });
    const makeDeck = (boards, fetchDoc, boardBuffer) => new Function('BOARDS', 'isBlockedBoard', 'fetchDoc', 'parsePosts', 'shuffle', 'mediaKey', '_URL', 'location', 'safeUrl', 'POST',
      `${deckCode}; return createRandomDeck;`)(boards, () => false, fetchDoc, doc => doc.posts, list => list, url => url, URL, { href: 'https://k/s/' }, () => null, '.post')(
      { passes: () => true, isDuplicate: () => false, markShown() {}, signal: { aborted: false }, filterActive: false, boardBuffer });
    const fetchDoc = async url => {
      asked.push(url);
      if (url.includes('/slow/')) await slow;
      return { posts: url.includes('/slow/') ? [op('slow', '9')] : [], querySelectorAll: () => [] };
    };
    const deck = makeDeck(['full', 'empty', 'slow'], fetchDoc, new Map([['full', [op('full', '1'), op('full', '2')]]]));
    const first = await Promise.race([deck.next(), pause(2000)]);
    assert.equal(first?.length, 2, 'waiting posts are handed out without waiting for the slow board');
    const second = deck.next();
    setTimeout(release, 300);
    assert.deepEqual((await second).map(p => p.id), ['9'], 'the slow board is used once it answers');
    assert.equal(asked.filter(url => url.includes('/slow/')).length, 1, 'and is asked only once');
    // A closed board is not an error, and running out of rounds is not running out of pages.
    const fails = status => { throw Object.assign(new Error(`HTTP ${status}`), { status }); };
    const page = (posts, links = []) => ({ posts, querySelectorAll: () => links.map(href => ({ closest: () => null, getAttribute: () => href })) });
    const ends = deck => deck.next().then(() => 'posts', error => [error.code, error.more, error.status]);
    assert.deepEqual(await ends(makeDeck(['closed', 'empty'], async url => (url.includes('/closed/') ? fails(404) : page([])), new Map())), ['no_posts', false, undefined]);
    assert.deepEqual(await ends(makeDeck(Array.from({ length: 33 }, (_, i) => `b${i}`), async () => page([]), new Map())), ['no_posts', true, undefined]);
    assert.deepEqual(await ends(makeDeck(['b'], async () => fails(403), new Map())), [undefined, undefined, 403]);
  }

  // --- Regression checks for v2.12 (deck shuffle, interleaving, filter-before-slice, repeat protection, Widok UI, viewer align) ---
  // 1. Widok marks the active filter and shows its scope clearly.
  await js(`click('Ustawienia')`);
  await until(`all('.layer').length === 1`);
  assert.ok(await js(`root.querySelector('.layer [aria-current="page"]').textContent.includes('Wszystko')`), 'active filter is marked');
  assert.ok(await js(`root.querySelector('.layer h3').textContent.includes('Losowe')`), 'scope is shown');
  await shot('22-widok-v218.png');

  // 2. Losowe + Wideo finds videos past the first 3 OPs and never repeats across refresh.
  randomVideos = true;
  await js(`(localStorage.removeItem('karaRecentSeen'), click('Wideo'))`);
  await js(`click('Zamknij')`);
  await until(`all('.layer').length === 0 && all('article').length > 0`);
  assert.ok(await js(`all('article').every(a => a.querySelector('.slide video'))`), 'only video posts are shown');
  const firstBatch = await js(`all('article .text').map(t => t.textContent)`);
  const firstBoards = firstBatch.map(t => t.split(' ')[0]);
  for (let i = 1; i < firstBoards.length; i++) {
    assert.notEqual(firstBoards[i], firstBoards[i - 1], `adjacent cards should not clump on /${firstBoards[i]}/`);
  }
  // Only cards actually viewed are written to karaRecentSeen (not the whole unviewed batch).
  await until(`JSON.parse(localStorage.karaRecentSeen || '[]').length === 1`);
  await js(`all('article')[${firstBatch.length - 1}].scrollIntoView()`);
  await until(`JSON.parse(localStorage.karaRecentSeen || '[]').length >= ${firstBatch.length}`);
  await js(`click('Odśwież')`);
  await until(`all('article').length > 0 && !all('article .text').some(t => ${JSON.stringify(firstBatch)}.includes(t.textContent))`);
  // Clearing history while on Losowe does not resurrect old karaRecentSeen entries on refresh.
  await js(`click('Ustawienia')`);
  await until(`all('.layer').length === 1`);
  await js(`click('Wyczyść historię obejrzanych')`);
  await until(`all('button').some(b => b.textContent === 'Wyczyść')`);
  await js(`click('Wyczyść')`);
  await until(`JSON.parse(localStorage.karaRecentSeen || '[]').length === 0`);
  await js(`click('Zamknij')`);
  await until(`all('.layer').length === 0 && all('article').length > 0 && JSON.parse(localStorage.karaRecentSeen || '[]').length === 1`);
  assert.equal(await js(`JSON.parse(localStorage.karaRecentSeen || '[]').length`), 1, 'only the newly viewed card is in recent seen');
  // Switch back to Wszystko for clean teardown.
  randomVideos = false;
  await js(`click('Ustawienia')`);
  await until(`all('.layer').length === 1`);
  assert.ok(await js(`root.querySelector('.layer [aria-current="page"]').textContent.includes('Wideo')`));
  await js(`click('Wszystko')`);
  await js(`click('Zamknij')`);
  await until(`all('.layer').length === 0 && all('article').length > 0`);

  // 3. Opening slide 2 of a multi-file post does not trigger play() on slide 1's video before alignment.
  const multiVid = `<div class="thread">${post(701, 701, file('first.webm') + file('second.png') + text('multi-vid'))}</div>`;
  pages['/s/'] = multiVid;
  pages['/s/res/701.html'] = multiVid;
  await js(`click('/s/')`);
  await until(`all('article').length === 1 && root.textContent.includes('multi-vid')`);
  await js(`(() => { window.playedSlides = []; HTMLMediaElement.prototype.play = function () { playedSlides.push(this.dataset.src); return Promise.resolve(); }; all('article')[0].querySelector('.open').click(); })()`);
  await until(`all('.thumb').length === 2`);
  await js(`(() => { playedSlides.length = 0; all('.thumb')[1].click(); })()`);
  await until(`all('.layer .feed article').length === 1`);
  await pause(400);
  assert.deepEqual(await js(`window.playedSlides`), [], 'slide 1 video does not autoplay when opening slide 2');
  assert.equal(await js(`root.lastElementChild.dataset.aligning || ''`), '', 'aligning flag cleared');
  await js(`history.go(-2)`);
  await until(`all('.layer').length === 0`);
  pages['/s/'] = origS;

  // 4. An HTTP 500 /s/ page without cookies shows a clear error instead of skipping #regulamin.
  const prevServer = server.listeners('request')[0];
  let down500 = true;
  server.removeAllListeners('request');
  server.on('request', (req, res) => {
    if (down500 && decodeURIComponent(req.url) === '/s/') {
      res.writeHead(500, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      return res.end('<!doctype html><html><body><h1>500</h1></body></html>');
    }
    return prevServer(req, res);
  });
  await js(`(() => { document.cookie = 'regulamin=; max-age=0; path=/'; localStorage.clear(); sessionStorage.clear(); window.oldPage = true; })()`);
  await send('Page.navigate', { url: `${origin}/s/` });
  await until(`!window.oldPage && root.textContent.includes('Nie udało się wczytać regulaminu')`);
  assert.ok(await js(`root.textContent.includes('HTTP 500')`), 'shows HTTP 500 from navigation entry');
  assert.equal(await js(`all('nav').length`), 0, 'does not render feed nav on 500 terms failure');
  assert.ok(!(await js(`document.cookie.includes('regulamin=accepted')`)), 'never auto-accepts terms');
  down500 = false;
  await js(`(() => { window.oldPage = true; click('Spróbuj ponownie'); })()`);
  await until(`!window.oldPage && root.textContent.includes('Akceptuję regulamin')`);

  // --- Regression checks for v2.17 (NSFW modes & blur media) ---
  await js(`click('Akceptuję regulamin')`);
  await until(`all('article').length > 0`);

  // Setup mock boards/threads covering NSFW boards, overboard mix, tagged posts/replies, false positives, and spoiler images.
  const prevHandler217 = server.listeners('request')[0];
  const postOn = (b, thread, id, inner) => `<div class="post" id="p${id}"><span data-raw="${id}" class="dateTime">26/12/2026</span>
    <a href="/${b}/res/${thread}.html#p${id}">No.</a>${inner}</div>`;
  const fileOn = (b, name) => `<div class="file"><span class="fileText"><a href="/${b}/src/${name}">${name}</a></span><a class="fileThumb" href="/${b}/src/${name}"><img src="/${b}/src/thumb/${name}.png"></a></div>`;
  const nsfwPages = {
    '/*/': `<div class="thread">${postOn('tech', 901, 901, fileOn('tech', 'a.png') + text('normalny post z tech'))}${
      postOn('s', 902, 902, fileOn('s', 'b.png') + text('z dzialu s'))}${
      postOn('g', 903, 903, fileOn('g', 'c.png') + text('z dzialu g'))}${
      postOn('tech', 904, 904, fileOn('tech', 'd.png') + text('NSFW obrazek z tech'))}${
      postOn('tech', 908, 908, fileOn('tech', 'n.png') + text('nagie zdjęcia z internetu'))}${
      postOn('tech', 905, 905, fileOn('tech', 'e.png') + text('mem ze slowem chuj i kutas bez tagu, na dworze +18 stopni, jutro 18+ stopni, kurtka Gore-Tex'))}${
      postOn('b', 906, 906, fileOn('b', 'f.png') + text('z dzialu b'))}${
      postOn('tech', 907, 907, '<div class="file"><span class="fileText"><a href="/tech/src/sp.png">sp.png</a></span><a class="fileThumb" href="/tech/src/sp.png"><img class="spoiler" src="/tech/src/thumb/sp.png"></a></div>' + text('spoiler post'))}</div>`,
    '/tech/': `<div class="thread">${postOn('tech', 910, 910, fileOn('tech', 'ok.png') + text('czysty watek'))}${
      postOn('tech', 911, 911, '<span class="subject">Watek 18+</span>' + fileOn('tech', 'ok2.png') + text('opis'))}${
      postOn('tech', 912, 912, '<div class="file"><span class="fileText"><a href="/tech/src/pic.png">hentai_cover.png</a></span><a class="fileThumb" href="/tech/src/pic.png"><img src="/tech/src/thumb/pic.png"></a></div>' + text('sprawdzcie'))}</div>`,
    '/tech/res/910.html': `<div class="thread">${postOn('tech', 910, 910, fileOn('tech', 'ok.png') + text('czysty op'))}${
      postOn('tech', 910, 920, fileOn('tech', 'bad.png') + text('NSFW odpowiedz'))}${
      postOn('tech', 910, 921, text('cytuje &gt;&gt;920 oraz &gt;&gt;910 normalna odpowiedz <a href="/g/res/777.html#p777">&gt;&gt;777</a>'))}</div>`,
    '/tech/res/911.html': `<div class="thread">${postOn('tech', 911, 911, '<span class="subject">Watek 18+</span>' + fileOn('tech', 'ok2.png') + text('opis'))}${
      postOn('tech', 911, 922, text('odpowiedz w watku 18+'))}</div>`,
  };
  server.removeAllListeners('request');
  server.on('request', (req, res) => {
    const reqPath = decodeURIComponent(req.url.split('?')[0]);
    if (reqPath.startsWith('/tech/src/') || reqPath.startsWith('/b/src/') || reqPath.startsWith('/g/src/')) {
      res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' });
      return res.end(tinyPng);
    }
    if (nsfwPages[reqPath]) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(wrap(nsfwPages[reqPath]));
    }
    return prevHandler217(req, res);
  });

  // 1. Enable NSFW: Ukryj via Widok 3-way slider.
  const pickSeg = label => js(`all('.seg button').find(b => b.textContent.trim() === '${label}').click()`);
  await js(`click('Ustawienia')`);
  await until(`all('.layer').length === 1 && root.textContent.includes('Ochrona NSFW')`);
  await pickSeg('Ukryj');
  await until(`localStorage.karaNsfw === 'hide'`);
  await shot('23-widok-nsfw-hide.png');
  await js(`click('Zamknij')`);
  await until(`all('.layer').length === 0`);
  assert.ok(!(await js(`all('nav button').some(b => b.textContent.trim() === '/s/')`)), '/s/ tab hidden in NSFW hide mode');

  // 2. Działy hides /s/, /g/ and Pornografia heading.
  await js(`click('Działy')`);
  await until(`all('.layer .board').length > 0`);
  assert.equal(await js(`all('.layer .board').length`), 34, 'two porn boards hidden');
  assert.ok(!(await js(`root.querySelector('.layer').textContent.includes('Pornografia')`)), 'Pornografia group hidden');
  await js(`history.back()`);
  await until(`all('.layer').length === 0`);

  // 3. Overboard /*/ filters /s/, /g/, and NSFW-tagged posts while keeping casual profanity.
  await js(`click('/*/')`);
  await until(`all('article').length > 0 && root.textContent.includes('normalny post z tech')`);
  await shot('24-feed-v219.png');
  const overText = await js(`all('article .text').map(t => t.textContent).join(' | ')`);
  assert.ok(overText.includes('normalny post z tech'), 'SFW post kept');
  assert.ok(overText.includes('chuj i kutas'), 'casual profanity without NSFW marker not falsely hidden');
  assert.ok(overText.includes('z dzialu b'), '/b/ still allowed in hide mode');
  assert.ok(!overText.includes('z dzialu s'), '/s/ post hidden on overboard');
  assert.ok(!overText.includes('z dzialu g'), '/g/ post hidden on overboard');
  assert.ok(!overText.includes('NSFW obrazek'), 'NSFW-tagged post hidden on overboard');
  assert.ok(!overText.includes('nagie zdjęcia'), 'Polish NSFW phrase caught');

  // 4. Board /tech/ hides subject 18+ and filename hentai_cover.png; thread filters replies and blocks NSFW OP.
  await js(`click('Działy')`);
  await until(`all('.layer .board').length === 34`);
  await js(`all('.layer .board').find(b => b.textContent.startsWith('/tech/')).click()`);
  await until(`all('article').length === 1 && root.textContent.includes('czysty watek')`);
  assert.ok(!(await js(`root.textContent.includes('opis') || root.textContent.includes('sprawdzcie')`)), 'subject/filename NSFW posts hidden');
  await js(`all('article')[0].querySelector('.open').click()`);
  await until(`root.querySelector('.sheet header')?.textContent.includes('ukryto NSFW: 1')`);
  await shot('25-thread-v221.png');
  assert.ok(!(await js(`root.querySelector('.posts').textContent.includes('NSFW odpowiedz')`)), 'NSFW reply hidden inside thread');
  await js(`all('.ref').find(b => b.textContent === '>>920').click()`);
  await until(`root.textContent.includes('został ukryty przez filtr NSFW')`);
  // Immediately tapping a visible quote while the notice pill is still shown must scroll, not close the thread.
  await js(`all('.ref').find(b => b.textContent === '>>910').click()`);
  await until(`all('.layer').length === 1 && root.querySelector('.row.target')?.textContent.includes('czysty op')`);
  // Cross-board quote to /g/ from a /tech/ thread must identify /g/ as the target board.
  await js(`all('.ref').find(b => b.textContent === '>>777').click()`);
  await until(`all('.layer').length === 2 && root.querySelectorAll('.layer')[1].textContent.includes('działu /g/')`);
  await js(`history.go(-2)`);
  await until(`all('.layer').length === 0`);

  // 5. Bookmarks from blocked boards are hidden in Zakładki.
  await js(`localStorage.setItem('karaBookmarks', JSON.stringify([
    { thread: '${origin}/s/res/1.html', id: '1', board: 's', title: 'ukryty s' },
    { thread: '${origin}/tech/res/911.html', id: '911', board: 'tech', title: 'watek safe nazwa' }
  ]))`);
  await js(`click('Ulubione')`);
  await until(`root.textContent.includes('Ukryto zakładek NSFW: 1')`);
  assert.ok(!(await js(`root.querySelector('.layer').textContent.includes('ukryty s')`)), 'bookmark from /s/ hidden');
  // Opening a thread whose OP is NSFW (subject 18+) blocks the entire thread.
  await js(`all('.layer .fav-main')[0].click()`);
  await until(`root.querySelector('.posts')?.textContent.includes('został ukryty przez filtr NSFW')`);
  assert.ok(!(await js(`root.querySelector('.posts').textContent.includes('odpowiedz w watku 18+')`)), 'NSFW OP thread replies not shown');
  await js(`history.back()`);
  await until(`all('.layer').length === 0`);

  // 6. Startup on /s/ with karaNsfw='hide' redirects smoothly to Losowe without rendering /s/ posts.
  await js(`click('Losowe')`);
  await until(`root.querySelector('nav [aria-current="page"]')?.textContent === 'Losowe' && all('article').length > 0`);
  await js(`(() => { localStorage.removeItem('karaFeedPlace3'); sessionStorage.clear(); window.oldPage = true; })()`);
  await send('Page.navigate', { url: `${origin}/s/` });
  await until(`!window.oldPage && all('article').length > 0`);
  assert.equal(await js(`root.querySelector('nav [aria-current="page"]')?.textContent`), 'Losowe', 'starts in Losowe instead of /s/');
  assert.ok(!(await js(`all('article .meta').some(m => m.textContent.includes('/s/') || m.textContent.includes('/g/'))`)), 'Losowe never yields /s/ or /g/');

  // 7. Strict (Maks) mode hides /b/, /noc/, and spoiler images too.
  await js(`click('Ustawienia')`);
  await until(`all('.layer').length === 1`);
  await pickSeg('Maks');
  await until(`localStorage.karaNsfw === 'strict'`);
  await js(`click('Zamknij')`);
  await until(`all('.layer').length === 0`);
  await js(`click('Działy')`);
  await until(`all('.layer .board').length > 0`);
  assert.equal(await js(`all('.layer .board').length`), 32, 'strict mode hides /s/, /g/, /b/, /noc/');
  await js(`history.back()`);
  await until(`all('.layer').length === 0`);
  await js(`click('/*/')`);
  await until(`all('article').length > 0 && root.textContent.includes('normalny post z tech')`);
  const strictOver = await js(`all('article .text').map(t => t.textContent).join(' | ')`);
  assert.ok(!strictOver.includes('z dzialu b'), '/b/ hidden in strict mode');
  assert.ok(!strictOver.includes('spoiler post'), 'spoiler image post hidden in strict mode');

  // Disabled /g/ switch in Widok explains why it cannot be toggled while NSFW mode hides it.
  await js(`click('Ustawienia')`);
  await until(`all('.layer').length === 1`);
  await js(`click('Dział /g/ (Gay Bar)')`);
  await until(`root.textContent.includes('ustaw Filtr NSFW na „Brak”')`);
  await js(`history.back()`);
  await until(`all('.layer').length === 0`);
  // 8. Blur media hides images/videos and clears .unblur when re-enabled.
  await js(`click('Ustawienia')`);
  await until(`all('.layer').length === 1`);
  await js(`click('Rozmywaj multimedia')`);
  await until(`localStorage.karaBlurMedia === '1'`);
  await js(`history.back()`);
  await until(`all('.layer').length === 0`);
  assert.equal(await js(`root.host.classList.contains('blur-media')`), true, 'blur-media class active');
  await js(`all('.slide img')[0].click()`);
  assert.equal(await js(`all('.slide')[0].classList.contains('unblur')`), true, 'tap reveals blurred media');
  // An uncovered picture stays uncovered, so a double tap adds it to favourites.
  const tapAt = async selector => {
    const at = await js(`(() => { const r = (${selector}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...at, id: 0 }] });
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  await js(`root.querySelector('.feed').scrollTop = 0`);
  await pause(300);
  assert.ok(!(await js(`all('article')[0].dataset.fav`)), 'not a favourite yet');
  await tapAt(`all('.slide')[0]`);
  await tapAt(`all('.slide')[0]`);
  await until(`all('article')[0].dataset.fav === '1'`, 20);
  await js(`all('.slide img')[0].click()`);
  assert.equal(await js(`all('.slide')[0].classList.contains('unblur')`), true, 'another tap does not cover it again');
  // The settings rows that call Android.
  await js(`click('Ustawienia')`);
  await until(`all('.layer').length === 1`);
  for (const [label, call] of [['Sprawdź aktualizacje', 'checkUpdates'], ['Otwieraj linki', 'openLinkSettings']]) {
    await js(`(() => { hostCalls.length = 0; all('.action-row').find(b => b.textContent.includes('${label}')).scrollIntoView(); })()`);
    await pause(300);
    await tapAt(`all('.action-row').find(b => b.textContent.includes('${label}'))`);
    await until(`hostCalls.some(c => c[0] === '${call}')`, 20);
  }
  await js(`history.back()`);
  await until(`all('.layer').length === 0`);
  await js(`click('Ustawienia')`);
  await until(`all('.layer').length === 1`);
  await js(`click('Rozmywaj multimedia')`);
  await until(`localStorage.karaBlurMedia === '0'`);
  await js(`click('Rozmywaj multimedia')`);
  await until(`localStorage.karaBlurMedia === '1'`);
  assert.equal(await js(`all('.slide.unblur').length`), 0, 're-enabling blur clears previous .unblur');
  await js(`history.back()`);
  await until(`all('.layer').length === 0`);

  // Restore defaults cleanly (flipping multiple switches in one visit).
  await js(`click('Ustawienia')`);
  await until(`all('.layer').length === 1`);
  await js(`click('Rozmywaj multimedia')`);
  await pickSeg('Brak');
  await js(`click('Zamknij')`);
  await until(`all('.layer').length === 0 && localStorage.karaNsfw === 'show' && localStorage.karaBlurMedia === '0'`);

  // 9. One-time onboarding after update: first /g/ (Gay Bar), then NSFW preference (allowing /s/ without /g/).
  await js(`(() => { localStorage.testAskOnboarding = '1'; localStorage.removeItem('karaGayBar'); localStorage.removeItem('karaNsfw'); localStorage.removeItem('karaNsfwAsked'); localStorage.removeItem('karaFeedPlace3'); sessionStorage.clear(); window.oldPage = true; })()`);
  await send('Page.navigate', { url: `${origin}/s/` });
  await until(`!window.oldPage && root.querySelector('.sheet header')?.textContent.includes('Gay Bar')`);
  assert.ok(!(await js(`root.querySelector('.sheet header').textContent.includes('NSFW')`)), '/g/ question comes before NSFW question');
  assert.ok(!(await js(`all('nav button').some(b => b.textContent === '/s/')`)), 'NSFW stays out until the question is answered');
  await shot('20-prompt-gay.png');
  await js(`click('Nie, ukryj')`);
  await until(`root.querySelector('.sheet header')?.textContent.includes('Ustawienia NSFW') && localStorage.karaGayBar === '0'`);
  assert.ok(await js(`root.querySelector('.sheet').textContent.includes('pozostanie ukryty')`), 'notes /g/ remains hidden');
  await shot('21-prompt-nsfw.png');
  await js(`click('NSFW: Pokazuj')`);
  await until(`all('.layer').length === 0 && localStorage.karaNsfw === 'show' && localStorage.karaNsfwAsked === '1' && localStorage.karaGayBar === '0'`);
  await until(`all('nav button').some(b => b.textContent === '/s/')`);
  await js(`click('Działy')`);
  await until(`all('.layer .board').length > 0`);
  assert.equal(await js(`all('.layer .board').length`), 35, '/s/ stays visible while /g/ is hidden');
  await js(`history.back()`);
  await until(`all('.layer').length === 0`);
  await js(`click('/*/')`);
  await until(`all('article').length > 0 && root.textContent.includes('normalny post z tech')`);
  assert.ok(await js(`root.textContent.includes('z dzialu s')`), '/s/ post allowed with NSFW: Pokazuj');
  assert.ok(!(await js(`root.textContent.includes('z dzialu g')`)), '/g/ post hidden while karaGayBar=0');
  await js(`click('Ustawienia')`);
  await until(`all('.layer').length === 1`);
  await js(`click('Dział /g/ (Gay Bar)')`);
  await until(`localStorage.karaGayBar === '1'`);
  await js(`click('Zamknij')`);
  await until(`all('.layer').length === 0`);
  await js(`click('/*/')`);
  await until(`all('article').length > 0 && root.textContent.includes('z dzialu g')`);
  // 10. Onboarding on a deep link to /tech/ refreshes immediately after choosing NSFW: Ukryj.
  await js(`(() => { localStorage.removeItem('karaNsfw'); localStorage.removeItem('karaNsfwAsked'); localStorage.removeItem('karaFeedPlace3'); sessionStorage.clear(); window.oldPage = true; })()`);
  await send('Page.navigate', { url: `${origin}/tech/` });
  await until(`!window.oldPage && root.querySelector('.sheet header')?.textContent.includes('Ustawienia NSFW')`);
  await js(`click('NSFW: Ukryj')`);
  await until(`all('.layer').length === 0 && all('article').length === 1 && root.textContent.includes('czysty watek')`);
  assert.ok(!(await js(`root.textContent.includes('opis') || root.textContent.includes('sprawdzcie')`)), '/tech/ refreshes immediately after onboarding NSFW: Ukryj');
  await js(`localStorage.removeItem('testAskOnboarding')`);
  // An older WebView gets no token: the feed works, saving is off, and nothing offers what Android would refuse.
  await js(`(() => { localStorage.testNoToken = '1'; window.oldPage = true; })()`);
  await send('Page.navigate', { url: `${origin}/tech/?stary` });
  await until(`!window.oldPage && all('article').length === 1`);
  assert.ok(await js(`all('.rail button').find(b => b.textContent === 'Zapis wyłączony').disabled`), 'saving is off without a token');
  await js(`click('Ustawienia')`);
  await until(`all('.layer').length === 1`);
  assert.equal(await js(`all('.action-row').filter(r => /Otwieraj linki|Sprawdź aktualizacje/.test(r.textContent)).length`), 0, 'no rows that need the bridge');
  await js(`localStorage.removeItem('testNoToken')`);
  server.removeAllListeners('request');
  server.on('request', prevHandler217);

  // Regression tests for v2.34 ultrareview fixes:
  // R1. .problem and blur-media ::after z-index stay above .slide > img/video (z-index: 1).
  await js(`(() => { root.querySelector('.feed')?.remove(); localStorage.clear(); localStorage.karaNsfw = 'show'; localStorage.karaBlurMedia = '1'; sessionStorage.karaBoard = 's'; window.oldPage = true; })()`);
  await send('Page.navigate', { url: `${origin}/s/` });
  await until(`!window.oldPage && all('article').length >= 3`);
  const blurCheck = await js(`(() => {
    const mediaZ = Number(getComputedStyle(root.querySelector('.slide > img, .slide > video')).zIndex) || 0;
    const blurAfterZ = Number(getComputedStyle(root.querySelector('.slide:not(.unblur)'), '::after').zIndex) || 0;
    return { mediaZ, blurAfterZ };
  })()`);
  assert.ok(blurCheck.blurAfterZ > blurCheck.mediaZ, `blur-media ::after z-index (${blurCheck.blurAfterZ}) must exceed media z-index (${blurCheck.mediaZ})`);
  await js(`(() => { const v = root.querySelector('.slide video'); v.closest('article').scrollIntoView(); v.click(); })()`);
  await until(`all('.problem').length >= 1`);
  const problemZ = await js(`Number(getComputedStyle(root.querySelector('.problem')).zIndex) || 0`);
  assert.ok(problemZ > blurCheck.mediaZ, `.problem z-index (${problemZ}) must exceed media z-index (${blurCheck.mediaZ})`);

  // R2. Scrubber releases dataset.drag on change / lostpointercapture.
  const dragReleased = await js(`(() => {
    const input = root.querySelector('.scrub input');
    if (!input) return false;
    input.dispatchEvent(new Event('pointerdown'));
    const set = input.dataset.drag === '1';
    input.dispatchEvent(new Event('change'));
    const clearedOnChange = !input.dataset.drag;
    input.dispatchEvent(new Event('pointerdown'));
    input.dispatchEvent(new Event('lostpointercapture'));
    const clearedOnLost = !input.dataset.drag;
    return set && clearedOnChange && clearedOnLost;
  })()`);
  assert.equal(dragReleased, true, 'scrubber clears dataset.drag on change and lostpointercapture');

  // R3. Relative #p123 anchor in a thread resolves against post.thread, not location.href.
  const origRes9 = pages['/s/res/9.html'];
  pages['/s/res/9.html'] = `<div class="thread">${post(9, 9, file('b.png') + text('OP 9'))}${post(9, 99, text('<a href="#p9">&gt;&gt;9</a>'))}</div>${terms}`;
  await js(`(() => { root.querySelector('.feed')?.remove(); localStorage.clear(); localStorage.karaNsfw = 'show'; sessionStorage.karaBoard = 's'; window.oldPage = true; })()`);
  await send('Page.navigate', { url: `${origin}/s/res/1.html` });
  await until(`!window.oldPage && all('.layer').length === 1`);
  await js(`all('.layer .ref').find(b => b.textContent === '>>9').click()`);
  await until(`all('.layer').length === 2 && all('.layer')[1].textContent.includes('OP 9')`);
  await js(`all('.layer')[1].querySelector('.ref').click()`);
  await pause(250);
  assert.equal(await js(`all('.layer').length`), 2, 'relative #p9 anchor jumps inside thread 9 instead of opening location.href thread 1');
  pages['/s/res/9.html'] = origRes9;

  // --- Regression checks for v2.36 stage A ---
  // A1. Watched history is recorded immediately when opening a layer (even before the 500ms scroll-settle timer).
  pages['/s/'] = `<div class="thread">${Array.from({ length: 5 }, (_, i) => post(810 - i, 810 - i, text(`a1 post ${810 - i}`))).join('')}</div>`;
  pages['/s/res/808.html'] = `<div class="thread">${post(808, 808, text('a1 thread 808'))}</div>${terms}`;
  await js(`(() => { root.querySelector('.feed')?.remove(); localStorage.removeItem('karaSeen'); localStorage.removeItem('karaFeedPlace3'); localStorage.karaNsfw = 'show'; localStorage.karaNsfwAsked = '1'; localStorage.karaGayBar = '1'; sessionStorage.karaBoard = 's'; window.oldPage = true; })()`);
  await send('Page.navigate', { url: `${origin}/s/` });
  await until(`!window.oldPage && all('article').length === 5`);
  await js(`(() => {
    const feed = root.querySelector('.feed');
    feed.scrollTop = 2 * feed.clientHeight;
    all('article')[2].querySelector('.open').click();
  })()`);
  await until(`all('.layer').length === 1`);
  const seenWhileOpen = await js(`JSON.parse(localStorage.karaSeen || '[]')`);
  assert.ok(seenWhileOpen.includes('s:808'), `expected s:808 in karaSeen while thread layer is open, got: ${seenWhileOpen}`);
  await js(`history.back()`);
  await until(`all('.layer').length === 0`);

  // A2. Long session virtualizes off-screen cards into placeholders while keeping scrolling back & restore intact.
  pages['/s/'] = `<div class="thread">${Array.from({ length: 60 }, (_, i) => post(860 - i, 860 - i, text(`post ${860 - i}`))).join('')}</div>`;
  await js(`click('Odśwież')`);
  await until(`all('article').length === 60 && all('article:not([data-virtual="1"])').length > 0`);
  const hydratedAtStart = await js(`all('article:not([data-virtual="1"])').length`);
  assert.ok(hydratedAtStart <= 25, `expected <= 25 hydrated cards at start, got ${hydratedAtStart}`);
  assert.equal(await js(`all('article[data-virtual="1"]').length`), 60 - hydratedAtStart, 'off-screen cards are placeholders');
  await js(`all('article')[45].scrollIntoView()`);
  await until(`!all('article')[45].dataset.virtual && all('article')[45].textContent.includes('post 815')`);
  assert.equal(await js(`all('article')[0].dataset.virtual`), '1', 'far-above card 0 is dehydrated');
  assert.ok(await js(`all('article:not([data-virtual="1"])').length <= 25`), 'hydrated count stays capped at index 45');
  await js(`all('article')[0].scrollIntoView()`);
  await until(`!all('article')[0].dataset.virtual && all('article')[0].textContent.includes('post 860')`);
  assert.equal(await js(`all('article')[45].dataset.virtual`), '1', 'far-below card 45 is dehydrated after scrolling back');

  // A3. Position save caps tail length and falls back to smaller saves without deleting SAVED on quota errors.
  pages['/s/'] = `<div class="thread">${Array.from({ length: 150 }, (_, i) => post(1150 - i, 1150 - i, text(`tail ${1150 - i} ${'x'.repeat(200)}`))).join('')}</div>`;
  await js(`click('Odśwież')`);
  await until(`all('article').length === 150 && Boolean(localStorage.karaFeedPlace3)`);
  const cappedSave = await js(`JSON.parse(localStorage.karaFeedPlace3)`);
  assert.ok(cappedSave.posts.length <= 81, `expected saved tail capped at <= 81 posts from index 0, got ${cappedSave.posts.length}`);
  // Simulate tight quota: reject SAVED payloads > 4000 chars so save() must step down instead of deleting SAVED.
  await js(`(() => {
    window._origSetItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function(k, v) {
      if (k === 'karaFeedPlace3' && String(v).length > 4000) throw new DOMException('QuotaExceeded', 'QuotaExceededError');
      return window._origSetItem.call(this, k, v);
    };
    const feed = root.querySelector('.feed');
    feed.scrollTop = 5 * feed.clientHeight;
  })()`);
  await until(`(() => { try { const s = JSON.parse(localStorage.karaFeedPlace3 || 'null'); return s && s.posts[s.index]?.id === '1145'; } catch { return false; } })()`);
  const shrunkSave = await js(`JSON.parse(localStorage.karaFeedPlace3)`);
  assert.ok(shrunkSave.posts.length < cappedSave.posts.length, `expected fallback save to shrink post count (${shrunkSave.posts.length} < ${cappedSave.posts.length})`);
  // Simulate total quota exhaustion: existing SAVED must be preserved, never deleted.
  await js(`(() => {
    Storage.prototype.setItem = function(k, v) {
      if (k === 'karaFeedPlace3') throw new DOMException('QuotaExceeded', 'QuotaExceededError');
      return window._origSetItem.call(this, k, v);
    };
    const feed = root.querySelector('.feed');
    feed.scrollTop = 6 * feed.clientHeight;
  })()`);
  await pause(700);
  const preservedAfterFail = await js(`(() => {
    Storage.prototype.setItem = window._origSetItem;
    const s = JSON.parse(localStorage.karaFeedPlace3 || 'null');
    return s && s.posts[s.index]?.id;
  })()`);
  assert.equal(preservedAfterFail, '1145', 'SAVED is preserved instead of deleted when every fallback write fails');

  // A4. Subtle favorite marker for data-fav cards renders across Roach light, Roach dark, and Stars themes.
  pages['/s/'] = `<div class="thread">${post(888, 888, text('fav test post'))}</div>`;
  await js(`(() => { localStorage.removeItem('karaBookmarks'); click('Odśwież'); })()`);
  await until(`all('article').length === 1 && all('article')[0].textContent.includes('fav test post')`);
  assert.equal(await js(`getComputedStyle(all('article')[0].querySelector('.meta'), '::after').content`), 'none', 'unfavorited card has no fav marker');
  await dblTap(0);
  await until(`all('article')[0].dataset.fav === '1'`);
  for (const [cls, label] of [['', 'roach-light'], ['roach-dark', 'roach-dark'], ['stars', 'stars']]) {
    const style = await js(`(() => {
      root.host.className = ${JSON.stringify(cls)};
      const cs = getComputedStyle(all('article')[0].querySelector('.meta'), '::after');
      return { content: cs.content, color: cs.color, bg: cs.backgroundColor };
    })()`);
    assert.ok(style.content.includes('♥'), `fav marker missing in ${label}: ${style.content}`);
    assert.notEqual(style.bg, 'rgba(0, 0, 0, 0)', `fav marker background transparent in ${label}`);
  }
  await dblTap(0);
  await until(`!all('article')[0].dataset.fav`);
  assert.equal(await js(`getComputedStyle(all('article')[0].querySelector('.meta'), '::after').content`), 'none', 'fav marker disappears after unfavoriting');

  // A5. Multi-slide carousels load only the visible slide and its immediate neighbors.
  pages['/s/'] = `<div class="thread">${post(899, 899, Array.from({ length: 6 }, (_, i) => file(`c${i}.png`)).join('') + text('carousel 6'))}</div>`;
  await js(`click('Odśwież')`);
  await until(`all('article img').length === 6 && all('article img')[0].naturalWidth > 0`);
  await pause(300);
  const slidesAt0 = await js(`all('article img').map(i => Boolean(i.getAttribute('src')))`);
  assert.deepEqual(slidesAt0, [true, true, false, false, false, false], `at slide 0 only slides 0..1 should load, got ${JSON.stringify(slidesAt0)}`);
  await js(`(() => {
    const strip = all('article')[0].querySelector('.media');
    strip.scrollLeft = 3 * strip.clientWidth;
  })()`);
  await until(`Boolean(all('article img')[3].getAttribute('src')) && !all('article img')[0].getAttribute('src')`);
  const slidesAt3 = await js(`all('article img').map(i => Boolean(i.getAttribute('src')))`);
  assert.deepEqual(slidesAt3, [false, false, true, true, true, false], `at slide 3 only slides 2..4 should load, got ${JSON.stringify(slidesAt3)}`);
  pages['/s/'] = origS;

  // --- Stage D (2.36) accessibility, reduced motion, clear-history confirm, offline cache limits ---

  // D1. Layers have role=dialog, aria-modal, labels, focus moved on open, Tab trap, and focus restored on close.
  pages['/s/'] = origS;
  await js(`click('Odśwież')`);
  await until(`all('article').length >= 3 && Boolean(root.querySelector('nav'))`);
  await js(`(() => {
    const btn = all('nav button').find(b => b.getAttribute('aria-label') === 'Ustawienia');
    btn.focus();
    btn.click();
  })()`);
  await until(`all('.layer').length === 1`);
  const settingsDialog = await js(`(() => {
    const layer = root.querySelector('.layer');
    const lblId = layer.getAttribute('aria-labelledby');
    return {
      role: layer.getAttribute('role'),
      modal: layer.getAttribute('aria-modal'),
      heading: lblId ? root.getElementById(lblId)?.textContent : null,
      focusedInside: layer.contains(root.activeElement),
    };
  })()`);
  assert.deepEqual(settingsDialog, { role: 'dialog', modal: 'true', heading: 'Ustawienia', focusedInside: true }, 'settings layer is an accessible dialog');
  const tabWrap = await js(`(() => {
    const layer = root.querySelector('.layer');
    const sel = 'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    const focusables = [...layer.querySelectorAll(sel)].filter(el => !el.hidden && !el.closest('[hidden]') && el.getClientRects().length > 0);
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    last.focus();
    last.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    const wrappedForward = root.activeElement === first;
    first.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
    const wrappedBackward = root.activeElement === last;
    return { wrappedForward, wrappedBackward };
  })()`);
  assert.deepEqual(tabWrap, { wrappedForward: true, wrappedBackward: true }, 'Tab and Shift+Tab trap focus inside topmost layer');
  await js(`click('Zamknij')`);
  await until(`all('.layer').length === 0`);
  assert.equal(await js(`root.activeElement?.getAttribute('aria-label')`), 'Ustawienia', 'focus returns to opening button on close');

  // Stacked layers: thread -> media viewer -> close viewer returns focus into thread -> close thread returns to feed.
  await js(`(() => { const b = all('article')[0].querySelector('.open'); b.focus(); b.click(); })()`);
  await until(`all('.layer').length === 1 && all('.thumb').length > 0`);
  const threadDialog = await js(`(() => {
    const layer = root.querySelector('.layer');
    const lblId = layer.getAttribute('aria-labelledby');
    return { role: layer.getAttribute('role'), modal: layer.getAttribute('aria-modal'), label: lblId ? root.getElementById(lblId)?.textContent : '' };
  })()`);
  assert.equal(threadDialog.role, 'dialog');
  assert.equal(threadDialog.modal, 'true');
  assert.ok(threadDialog.label.includes('Posty:'), `expected thread heading label, got ${threadDialog.label}`);
  await js(`(() => { const t = root.querySelector('.thumb'); t.focus(); t.click(); })()`);
  await until(`all('.layer').length === 2`);
  const viewerDialog = await js(`(() => {
    const layer = all('.layer')[1];
    return { role: layer.getAttribute('role'), modal: layer.getAttribute('aria-modal'), label: layer.getAttribute('aria-label'), focusedInside: layer.contains(root.activeElement) };
  })()`);
  assert.deepEqual(viewerDialog, { role: 'dialog', modal: 'true', label: 'Przeglądarka mediów', focusedInside: true }, 'media viewer is an accessible dialog');
  await js(`history.back()`);
  await until(`all('.layer').length === 1`);
  assert.equal(await js(`root.querySelector('.layer').contains(root.activeElement)`), true, 'closing viewer returns focus to thread layer');
  await js(`history.back()`);
  await until(`all('.layer').length === 0`);

  // Virtualized opener fallback: if opening card was virtualized while layer was open, focus falls back to current card.
  pages['/s/'] = `<div class="thread">${Array.from({ length: 60 }, (_, i) => post(960 - i, 960 - i, text(`virt ${960 - i}`))).join('')}</div>`;
  await js(`click('Odśwież')`);
  await until(`all('article').length === 60 && Boolean(all('article')[0].querySelector('.open'))`);
  await js(`(() => { const b = all('article')[0].querySelector('.open'); b.focus(); b.click(); })()`);
  await until(`all('.layer').length === 1`);
  await js(`(() => { const f = root.querySelector('.feed'); f.scrollTop = 45 * f.clientHeight; })()`);
  await until(`all('article')[0].dataset.virtual === '1' && !all('article')[45].dataset.virtual`);
  await js(`history.back()`);
  await until(`all('.layer').length === 0`);
  assert.equal(await js(`root.activeElement === all('article')[45]`), true, 'focus falls back to current visible card when opener was virtualized');

  // D2. Single aria-live="polite" region receives showNotice text without duplicate live regions.
  pages['/s/'] = origS;
  await js(`(() => { localStorage.removeItem('karaBookmarks'); click('Odśwież'); })()`);
  await until(`all('article').length >= 3`);
  assert.equal(await js(`root.querySelectorAll('[aria-live]').length`), 1, 'exactly one aria-live region exists');
  assert.equal(await js(`root.querySelector('[aria-live]').getAttribute('aria-live')`), 'polite');
  assert.equal(await js(`root.querySelectorAll('[role="status"], [role="alert"]').length`), 1, 'no duplicate status/alert live regions');
  await dblTap(0);
  await until(`all('article')[0].dataset.fav === '1'`);
  assert.ok(await js(`root.querySelector('[aria-live]').textContent.includes('Dodano do ulubionych')`), 'live region receives favorite notice');
  await dblTap(0);
  await until(`!all('article')[0].dataset.fav`);

  // D3. prefers-reduced-motion shortens UI animations/transitions without touching post content .pulse animation.
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  assert.equal(await js(`matchMedia('(prefers-reduced-motion: reduce)').matches`), true);
  await js(`click('Ustawienia')`);
  await until(`all('.layer').length === 1`);
  const reducedStyles = await js(`({
    sheetAnim: parseFloat(getComputedStyle(root.querySelector('.sheet')).animationDuration),
    switchTrans: parseFloat(getComputedStyle(root.querySelector('.switch')).transitionDuration),
  })`);
  assert.ok(reducedStyles.sheetAnim <= 0.001, `expected sheet animation reduced, got ${reducedStyles.sheetAnim}s`);
  assert.ok(reducedStyles.switchTrans <= 0.001, `expected switch transition reduced, got ${reducedStyles.switchTrans}s`);
  await js(`click('Zamknij')`);
  await until(`all('.layer').length === 0`);
  const pulseDur = await js(`(() => { const p = root.querySelector('.pulse'); return p ? getComputedStyle(p).animationDuration : null; })()`);
  assert.equal(pulseDur, '5s', 'post content .pulse animation is untouched by reduced-motion UI rules');
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });

  // D4. Clearing watched history requires confirmation; Cancel preserves history, Confirm clears it.
  await js(`localStorage.karaSeen = JSON.stringify(['s:1', 's:2'])`);
  await js(`click('Ustawienia')`);
  await until(`all('.layer').length === 1`);
  await js(`click('Wyczyść historię obejrzanych')`);
  await until(`all('button').some(b => b.textContent === 'Wyczyść') && all('button').some(b => b.textContent === 'Anuluj')`);
  assert.equal(await js(`JSON.parse(localStorage.karaSeen || '[]').length`), 2, 'clicking clear row alone does not erase history');
  await js(`click('Anuluj')`);
  await until(`!all('button').some(b => b.textContent === 'Wyczyść' && !b.closest('[hidden]'))`);
  assert.equal(await js(`JSON.parse(localStorage.karaSeen || '[]').length`), 2, 'canceling confirmation preserves history');
  await js(`click('Wyczyść historię obejrzanych')`);
  await until(`all('button').some(b => b.textContent === 'Wyczyść')`);
  await js(`click('Wyczyść')`);
  await until(`JSON.parse(localStorage.karaSeen || '[]').length === 0`);
  assert.ok(await js(`root.querySelector('[aria-live]').textContent.includes('Wyczyszczono historię obejrzanych')`), 'clear confirmation announces notice');
  await js(`click('Zamknij')`);
  await until(`all('.layer').length === 0`);

  // D5. Offline cache rejects entries older than 12 h and caps fallback posts to 20.
  offline = true;
  await js(`(() => {
    const oldAt = Date.now() - 13 * 60 * 60 * 1000;
    const sample = [{ id: '1', op: true, files: [], html: 'stary cache', thread: location.origin + '/s/res/1.html', board: 's', time: '26/12/2026', stamp: 1, nsfw: false, spoiler: false }];
    localStorage.setItem('karaFeedCache', JSON.stringify({ at: oldAt, board: 's', posts: sample }));
    localStorage.removeItem('karaFeedPlace3');
    click('Odśwież');
  })()`);
  await until(`root.textContent.includes('Brak połączenia z serwerem')`);
  assert.equal(await js(`all('article').length`), 0, 'expired offline cache (>12h) is ignored');
  await js(`(() => {
    localStorage.removeItem('karaFeedCache');
    const many = Array.from({ length: 30 }, (_, i) => ({
      id: String(2000 + i), op: true, files: [], html: 'offline ' + i, thread: location.origin + '/s/res/' + (2000 + i) + '.html', board: 's', time: '26/12/2026', stamp: 2000 + i, nsfw: false, spoiler: false,
    }));
    localStorage.setItem('karaFeedPlace3', JSON.stringify({ at: Date.now(), board: 's', page: 0, pages: [], posts: many, index: 0, thread: null }));
    click('Odśwież');
  })()`);
  await until(`root.textContent.includes('Pokazuję ostatnio zapisane') && all('article').length > 0`);
  assert.equal(await js(`all('article').length`), 20, 'offline fallback from SAVED is capped at 20 posts');
  offline = false;

  console.log('feed test passed');
} finally {
  if (chrome) {
    chrome.removeAllListeners('exit');
    if (chrome.exitCode === null && chrome.signalCode === null) { // a Chrome that never started sends no second exit event
      const gone = new Promise(done => chrome.on('exit', done));
      chrome.kill();
      await gone;
    }
  }
  server.close();
  try { rmSync(profile, { recursive: true, force: true, maxRetries: 5 }); } catch { /* a Chrome helper still writes there; it is only a temporary folder */ }
}
process.exit(0); // a Chrome helper can keep the error pipe open
