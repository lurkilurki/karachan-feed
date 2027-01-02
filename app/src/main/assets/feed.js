// Injected into karachan.org board pages: replaces the page with a full-screen vertical feed.
(() => {
  // Top frame only: a page can tamper with a frame of its own before this runs there.
  if (window.top !== window) return;
  // Snapshot built-ins and bridges before the page's scripts can replace them (MainActivity.kt runs this at document start).
  const _fetch = window.fetch.bind(window);
  const _URL = window.URL;
  const _decode = decodeURIComponent;
  const _btoa = window.btoa.bind(window);
  const _fromCharCode = String.fromCharCode;
  const _DOMParser = window.DOMParser;
  const _AbortController = window.AbortController;
  const bridge = window.KaraSaver;
  const _saver = bridge && {
    begin: bridge.begin.bind(bridge), append: bridge.append.bind(bridge), finish: bridge.finish.bind(bridge),
    exists: bridge.exists.bind(bridge),
  };
  const hostBridge = window.KaraHost;
  const _host = hostBridge && {
    toast: hostBridge.toast.bind(hostBridge),
    haptic: hostBridge.haptic.bind(hostBridge),
    openLinkSettings: hostBridge.openLinkSettings.bind(hostBridge),
    setTheme: hostBridge.setTheme.bind(hostBridge),
    checkUpdates: typeof hostBridge.checkUpdates === 'function' ? hostBridge.checkUpdates.bind(hostBridge) : null,
    isSystemDark: typeof hostBridge.isSystemDark === 'function' ? hostBridge.isSystemDark.bind(hostBridge) : null,
    setFeedActive: typeof hostBridge.setFeedActive === 'function' ? hostBridge.setFeedActive.bind(hostBridge) : null,
  };

  const SAVE_TOKEN = '@SAVE_TOKEN@';
  // Same rule as saving: the token is only real when MainActivity injected this script at document start.
  const hostReady = Boolean(_host && SAVE_TOKEN && SAVE_TOKEN.indexOf('@') === -1);
  const notifyFeedActive = active => {
    if (hostReady && _host.setFeedActive) {
      try { _host.setFeedActive(SAVE_TOKEN, Boolean(active)); } catch { /* older host */ }
    }
  };
  const EXPECTED_ORIGINS = '@ORIGINS@';
  // Enforce the expected origins when injected by MainActivity.kt (unreplaced in local tests).
  if (EXPECTED_ORIGINS !== '@' + 'ORIGINS' + '@' && !EXPECTED_ORIGINS.split(' ').includes(location.origin)) return;

  // Checked against saved /s/ pages from 2026-12-26; adjust here if the site changes its markup.
  const POST = '.post';
  const TEXT = '.postMessage';
  const TIME = '.dateTime';
  const THREAD = 'a[href*="/res/"]';
  const MEDIA = /\.(jpe?g|png|gif|webp|avif|bmp|webm|mp4|m4v|mov|ogv)$/i;
  const VIDEO = /\.(webm|mp4|m4v|mov|ogv)$/i;
  const ALLOWED_SAVE_TYPE = /^(?:image\/(?!svg)|video\/|application\/octet-stream\b)/i;

  // From the site's own menu, without its search and catalogue pages.
  const GROUPS = {
    'Ogólne': { '*': 'Overboard', z: 'Trudne sprawy', id: 'Inteligentne dyskusje', b: 'Random', noc: 'Nocny', fz: 'Friendzone' },
    'Tematyczne': {
      $: 'Biznes i pieniądze', c: 'Programowanie / kucowanie', co: 'Komiksy i animacja', a: 'Otaku', edu: 'Nauka i Edukacja',
      f: 'Film i TV', fa: 'Ubiór i styl', h: 'Hobby', ku: 'Kuchnia', l: 'Lektury', med: 'Zdrowie i uroda', mil: 'Militaria',
      mu: 'Muzyka', oc: 'Drawings', p: 'Polityka i konflikty międzynarodowe', sp: 'Fitness', tech: 'Technologia', thc: 'Używki',
      trv: 'Podróże', v8: 'Motoryzacja', vg: 'Gry', x: 'Paranormalne', og: 'Gry online', r: 'Prośby', wat: 'Elektryka i elektronika',
    },
    'Inne': { kara: 'Propozycje', rs: 'Linki' },
    'Pornografia': { g: 'Gay Bar', s: 'Piękne kobiety' },
  };
  const BOARDS = Object.values(GROUPS).flatMap(Object.keys);
  const NSFW_BOARDS = new Set(Object.keys(GROUPS['Pornografia']));
  const STRICT_NSFW_BOARDS = new Set([...NSFW_BOARDS, 'b', 'noc']);
  const NSFW_TEXT_RE = /(?:^|[^\p{L}\p{N}])(?:nsfw|nsfl|18\+(?!\s*(?:[°º]|stopni))|\+18(?!\s*(?:[°º]|stopni))|porn|porno|pornografi[aię]|hentai|rule\s?34|r34|ecchi|doujin(?:shi)?|lewd|ahegao|gore(?![\s-]?tex)|snuff|xxx|nudes?|nude|nudity|onlyfans|camwhore|sex\s?tape|sekstape|blowjob|handjob|creampie|bukkake|gangbang|bdsm|fetish|fetysz|erotyk[ai]|erotica|fap(?:ping)?|goon(?:ing|er)?|walenie\s+konia|zdj[eę]ci[ae]\s+nag(?:ie|ich)|nag(?:ie|ich)\s+(?:fot|zdj|kobiet|pa[nń]|dziewcz)\p{L}*)(?:$|[^\p{L}\p{N}])/iu;
  const RANDOM = 'losowe'; // not a board: random thread-starting posts from every board
  const canSave = Boolean(_saver && hostReady);
  let hideSeen = true;
  let feedFilter = 'all';
  let nsfwMode = 'show';
  let nsfwAsked = false;
  let blurMedia = false;
  const SYSTEM_DARK = '@SYSTEM_DARK@';
  const darkMql = window.matchMedia?.('(prefers-color-scheme: dark)');
  // Android's answer is current; SYSTEM_DARK is from the app's start, and the media query can follow the app's own theme.
  const askSystemDark = hostReady && _host.isSystemDark ? () => Boolean(_host.isSystemDark(SAVE_TOKEN)) : null;
  let systemDark = askSystemDark ? askSystemDark() : SYSTEM_DARK === 'true' ? true : SYSTEM_DARK === 'false' ? false : Boolean(darkMql?.matches);
  let themeMode = 'auto'; // follows system light/dark with Roach / Roach Dark; Stars is optional
  let gayBarChoice = '';
  let storageOk = true;
  try { hideSeen = localStorage.karaHideSeen !== '0'; } catch { storageOk = false; }
  try {
    if (['all', 'image', 'video', 'text'].includes(localStorage.karaFilter)) feedFilter = localStorage.karaFilter;
  } catch { storageOk = false; }
  try {
    if (['show', 'hide', 'strict'].includes(localStorage.karaNsfw)) {
      nsfwMode = localStorage.karaNsfw;
      nsfwAsked = true;
    }
    if (localStorage.karaNsfwAsked === '1') nsfwAsked = true;
  } catch { storageOk = false; }
  try {
    if (['auto', 'roach', 'roach-dark', 'stars'].includes(localStorage.karaTheme)) themeMode = localStorage.karaTheme;
  } catch { storageOk = false; }
  const resolveTheme = () => (themeMode === 'auto' ? (systemDark ? 'roach-dark' : 'roach') : themeMode);
  try { blurMedia = localStorage.karaBlurMedia === '1'; } catch { storageOk = false; }
  try {
    if (localStorage.karaGayBar === '1' || localStorage.karaGayBar === '0') gayBarChoice = localStorage.karaGayBar;
  } catch { storageOk = false; }
  if (storageOk && !nsfwAsked) nsfwMode = 'hide'; // until the first-run question is answered; without storage it is never asked
  const isBlockedBoard = board => {
    if (!board) return false;
    if (board === 'g' && gayBarChoice !== '1') return true;
    if (nsfwMode === 'show') return false;
    return nsfwMode === 'strict' ? STRICT_NSFW_BOARDS.has(board) : NSFW_BOARDS.has(board);
  };
  const boardOfThread = url => {
    const u = url ? safeUrl(url) : null;
    return u ? (safeDecode(u.pathname).split('/')[1] || '') : '';
  };
  const isNsfwPost = post => {
    if (!post) return false;
    const b = post.board || boardOfThread(post.thread);
    if (b === 'g' && gayBarChoice !== '1') return true;
    if (nsfwMode === 'show') return false;
    return Boolean(isBlockedBoard(b) || post.nsfw || (nsfwMode === 'strict' && post.spoiler));
  };

  const getSession = key => {
    try { return sessionStorage.getItem(key) || ''; } catch { return ''; }
  };
  const setSession = (key, value) => {
    try { sessionStorage.setItem(key, value); } catch { /* storage off */ }
  };
  const removeSession = key => {
    try { sessionStorage.removeItem(key); } catch { /* storage off */ }
  };

  // One-shot escape hatch when the user tapped "Pokaż zwykłą stronę" after the feed had cleared document.body.
  if (getSession('karaSkipFeed') === '1') {
    removeSession('karaSkipFeed');
    notifyFeedActive(false);
    globalThis[Symbol.for('karaFeedActive')] = true;
    return;
  }

  // 2.6 kept a list of saved files here, where the site's scripts could read it.
  try { localStorage.removeItem('karaSavedUrls'); } catch { /* storage off */ }

  const safeDecode = value => {
    try { return _decode(value); } catch { return value; }
  };
  const safeUrl = (value, base = location.href) => {
    try { return new _URL(value, base); } catch { return null; }
  };
  const isHttpUrl = u => Boolean(u && (u.protocol === 'https:' || u.protocol === 'http:'));
  const isSameOrigin = u => Boolean(u && u.origin === location.origin);
  const path = url => {
    const u = safeUrl(url);
    return u ? safeDecode(u.pathname) : '';
  };
  const isBoardName = name => name === RANDOM || BOARDS.includes(name);

  const GUARD = Symbol.for('karaFeedActive');
  const herePath = path(location.href);
  const boardFromPath = (herePath.match(/^\/([^/]+)(?:\/|$)/) || [])[1];
  const pathBoard = BOARDS.includes(boardFromPath) ? boardFromPath : '';
  const isIndexDoc = /^\/([^/]+)\/?(?:(?:index|0)\.html)?$/.test(herePath);
  const boardPage = Number((herePath.match(/^\/[^/]+\/(\d+)\.html$/) || [])[1] || 0); // 3 for /b/3.html
  const deepThreadMatch = herePath.match(/^\/([^/]+)\/res\/(\d+)\.html$/);
  const deepHash = (location.hash.match(/^#p(\d+)$/) || [])[1] || '';
  // Launcher always opens /s/, which is only the bootstrap page. Any other board URL is an explicit open.
  const openedBoard = deepThreadMatch || !isIndexDoc || (pathBoard && pathBoard !== 's') ? pathBoard : '';
  if (!pathBoard) { notifyFeedActive(false); return; }
  if (globalThis[GUARD] || window.__karaFeed) return;
  globalThis[GUARD] = true;
  notifyFeedActive(true);
  try {
    Object.defineProperty(window, '__karaFeed', { value: true, writable: false, configurable: false });
  } catch {
    window.__karaFeed = true;
  }

  const scriptErrors = [];
  const pushError = msg => {
    if (!msg || scriptErrors.length >= 10) return;
    scriptErrors.push(String(msg).replace(/https?:\/\/[^\s?#]+\?[^\s#]*/g, '[url]').slice(0, 140));
  };
  addEventListener('error', e => e.message && pushError(e.message));
  addEventListener('unhandledrejection', e => pushError(String(e.reason)));

  const replace = (el, ...nodes) => {
    el.textContent = '';
    el.append(...nodes);
  };
  const make = (tag, props = {}, ...children) => {
    const el = Object.assign(document.createElement(tag), props);
    el.append(...children);
    return el;
  };
  const svgIcon = (name, size = 22) => {
    const NS = 'http://www.w3.org/2000/svg';
    const el = (tag, attrs = {}) => {
      const node = document.createElementNS(NS, tag);
      for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
      return node;
    };
    const svg = el('svg', {
      viewBox: '0 0 24 24',
      width: size,
      height: size,
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 2,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    });
    const shapes = {
      download: [
        el('path', { d: 'M12 4v11' }),
        el('path', { d: 'M7.5 10.5 12 15l4.5-4.5' }),
        el('path', { d: 'M5 19h14' }),
      ],
      downloadAll: [
        el('path', { d: 'M12 3v9' }),
        el('path', { d: 'M8.5 8.5 12 12l3.5-3.5' }),
        el('path', { d: 'M5 15.5h14' }),
        el('path', { d: 'M7 19.5h10' }),
      ],
      thread: [
        el('path', { d: 'M20 12c0 4.1-3.6 7.5-8 7.5-1.3 0-2.6-.3-3.7-.8L4 20l1.2-3.5C4.4 15.2 4 13.7 4 12c0-4.1 3.6-7.5 8-7.5s8 3.4 8 7.5Z' }),
        el('path', { d: 'M8.5 12h.01M12 12h.01M15.5 12h.01', 'stroke-width': 2.4 }),
      ],
      refresh: [
        el('path', { d: 'M20 12a8 8 0 1 1-2.3-5.6L20 8.5' }),
        el('path', { d: 'M20 4v4.5h-4.5' }),
      ],
      check: [el('path', { d: 'm5 12.5 4.5 4.5L19 7.5' })],
      warn: [
        el('path', { d: 'M12 4 3 19.5h18L12 4Z' }),
        el('path', { d: 'M12 10v4.5M12 17h.01' }),
      ],
      loading: [
        el('circle', { cx: 12, cy: 12, r: 8, opacity: 0.3 }),
        el('path', { d: 'M20 12a8 8 0 0 0-8-8' }),
      ],
      heart: [
        el('path', { d: 'M12 20.4s-7.4-4.7-9.3-9C1.1 7.7 3.2 4.5 6.8 4.5c2 0 3.7 1 5.2 2.9 1.5-1.9 3.2-2.9 5.2-2.9 3.6 0 5.7 3.2 4.1 6.9-1.9 4.3-9.3 9-9.3 9Z' }),
      ],
      settings: [
        el('circle', { cx: 12, cy: 12, r: 3.1 }),
        el('path', { d: 'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 .99-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51.99H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z' }),
      ],
      close: [
        el('path', { d: 'M18 6 6 18M6 6l12 12' }),
      ],
      trash: [
        el('path', { d: 'M4 7h16' }),
        el('path', { d: 'M9 7V4.5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1V7' }),
        el('path', { d: 'M6.5 7l.8 12a1.5 1.5 0 0 0 1.5 1.4h6.4a1.5 1.5 0 0 0 1.5-1.4L17.5 7' }),
      ],
      shuffle: [
        el('path', { d: 'M16 4h4v4' }),
        el('path', { d: 'M4 18 20 4' }),
        el('path', { d: 'M20 16v4h-4' }),
        el('path', { d: 'M15 15l5 5' }),
        el('path', { d: 'M4 6l5 5' }),
      ],
    };
    const nodes = shapes[name] || [];
    svg.append(...nodes);
    return svg;
  };
  const button = (label, onclick, className = '') => make('button', { onclick, className }, label);
  const domParser = new _DOMParser();

  // Compatibility helper for older Android WebViews (Chrome < 116 lacks AbortSignal.timeout / AbortSignal.any).
  function makeTimeoutSignal(ms, parent) {
    const controller = new _AbortController();
    const timer = setTimeout(() => controller.abort(new Error('timeout')), ms);
    const onAbort = () => controller.abort(parent.reason);
    if (parent) {
      if (parent.aborted) controller.abort(parent.reason);
      else parent.addEventListener('abort', onAbort, { once: true });
    }
    return {
      signal: controller.signal,
      clear: () => {
        clearTimeout(timer);
        if (parent) parent.removeEventListener('abort', onAbort);
      },
    };
  }

  // ---------- Reading the site's HTML ----------

  function plainText(el) {
    const copy = el.cloneNode(true);
    copy.querySelectorAll('style, script').forEach(hidden => hidden.remove());
    copy.querySelectorAll('br').forEach(br => br.replaceWith('\n'));
    return copy.textContent.trim();
  }

  function shuffle(list) {
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  }

  function validMediaUrl(value, base) {
    const u = safeUrl(value, base);
    if (!isHttpUrl(u) || !isSameOrigin(u) || !MEDIA.test(u.pathname)) return '';
    return u.href;
  }

  function validThumbUrl(value, base) {
    if (!value) return '';
    const u = safeUrl(value, base);
    if (!isHttpUrl(u) || !isSameOrigin(u)) return '';
    return u.href;
  }

  function findThreadLink(el, pageUrl) {
    const pickFrom = root => {
      if (!root) return '';
      for (const a of root.querySelectorAll(THREAD)) {
        if (a.closest(TEXT)) continue; // quoted links inside post text may point to other threads
        const u = safeUrl(a.getAttribute('href'), pageUrl);
        if (isHttpUrl(u) && isSameOrigin(u) && u.pathname.includes('/res/')) {
          return u.href.split('#')[0];
        }
      }
      return '';
    };
    return pickFrom(el) || pickFrom(el.closest('.thread'));
  }

  function parsePosts(doc, pageUrl) {
    const posts = [];
    for (const el of doc.querySelectorAll(POST)) {
      const files = new Map();
      for (const a of el.querySelectorAll('a[href]')) {
        if (a.closest(TEXT)) continue;
        const url = validMediaUrl(a.getAttribute('href'), pageUrl);
        if (!url) continue;
        const thumb = validThumbUrl(a.querySelector('img')?.getAttribute('src'), pageUrl);
        files.set(url, files.get(url) || thumb);
      }
      const body = el.querySelector(TEXT);
      const text = body ? plainText(body) : '';
      // A YouTube film embedded instead of a file: shown as a link, which opens outside the app.
      const film = [...el.querySelectorAll('.fileText a[href]')].filter(a => {
        const u = safeUrl(a.getAttribute('href'), pageUrl);
        return isHttpUrl(u) && !isSameOrigin(u);
      }).map(a => `▶ ${a.outerHTML}<br>`).join('');
      if (!text && !files.size && !film) continue;
      const thread = findThreadLink(el, pageUrl);
      const threadUrl = thread ? safeUrl(thread, pageUrl) : null;
      const threadPath = threadUrl ? safeDecode(threadUrl.pathname) : '';
      const time = el.querySelector(TIME);
      const id = (el.id || '').replace(/^p/, '');
      const subject = el.querySelector('.subject')?.textContent.trim() || '';
      const fileNames = [...el.querySelectorAll('.fileText a[href]')].map(a => a.textContent.trim()).filter(Boolean);
      const fileUrls = [...files.keys()].map(safeDecode);
      const spoiler = Boolean(el.querySelector('.fileThumb img.spoiler, .fileThumb img[src*="spoiler"], .fileThumb[data-spoiler]'));
      const nsfw = NSFW_TEXT_RE.test(`${subject}\n${text}\n${fileNames.join(' ')}\n${fileUrls.join(' ')}`);
      posts.push({
        id,
        op: Boolean(id && threadPath && threadPath.endsWith(`/${id}.html`)),
        files,
        html: film + (text ? body.innerHTML : ''),
        thread,
        board: threadPath ? (threadPath.split('/')[1] || '') : '',
        time: time?.textContent.trim() || '',
        stamp: Number(time?.dataset.raw) || 0,
        nsfw,
        spoiler,
      });
    }
    return posts;
  }

  async function fetchDoc(url, signal, ms = 30000) {
    const t = makeTimeoutSignal(ms, signal);
    try {
      const response = await _fetch(url, { cache: 'no-cache', signal: t.signal });
      if (!response.ok) throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status });
      return domParser.parseFromString(await response.text(), 'text/html');
    } finally {
      t.clear();
    }
  }

  // ---------- Screen ----------

  const host = make('div');
  host.style.cssText = 'position:fixed;top:0;right:0;bottom:0;left:0;z-index:2147483647;background:var(--bg)';
  // The shadow root keeps the site's CSS out of the app.
  const root = host.attachShadow({ mode: 'open' });
  const css = new CSSStyleSheet();
  css.replaceSync(`
    * { box-sizing: border-box; margin: 0; -webkit-tap-highlight-color: transparent; }
    /* Nothing can be selected: Android's copy menu would stay on the screen while the feed scrolls. */
    :host { color: var(--fg); font: 16px/1.4 sans-serif; -webkit-user-select: none; user-select: none; }
    /* Colours and pictures of the site's own styles, /styles/themes/: Roach (light + dark following system) and Stars (2026-12-26). */
    :host { --bg: #fffeed; --fg: #835b36; --reply: #835b36; --dim: #6e5237; --solid: #fffdf5f0; --panel: #fffdf5; --line: #d9bfb7; --line-style: solid;
            --mark: #d28c0047; --mark-line: 1px dashed #000; --chip: #fffdf5e6; --green: #789922; --ref: #775533; --ref-line: underline; --accent: #edcf8e; --on-accent: #800000; --on-accent-dim: #6e5237;
            --spoiler-bg: #835b36; --spoiler-open-bg: #f2dca6; --card: #f2deabe6; --card-line: #d4a359;
            --fade: 255, 254, 237; --fade-mid: 0.86; --fade-shadow: 0 0 3px #fffeed;
            --meta: #6e5237; --text: #6b4726; --link: #775533; --off: #835b36;
            --pill-bg: #f2dca6; --pill-line: #d9bfb7; --pill-fg: #800000;
            --rail-bg: #fffdf5e0; --rail-line: #d4a359b3; --rail-fg: #835b36; --rail-shadow: #835b3640;
            --bar: #fffeedf0; --bar-line: #d9bfb7; --bar-fg: #835b36; --bar-on: #800000; --bar-mark: #d4a359;
            --btn-bg: #fffdf5; --btn-line: #d4a359; --btn-fg: #835b36;
            --item-bg: #d28c001f; --item-line: #d4a35980; --fav-bg: #fbf0d2; --fav-line: #d4a359; --fav-mark-bg: #ff4d6d22; --fav-mark-line: #c93b5580; --fav-mark-fg: #a61c38; --item-fg: #835b36; --item-on-bg: #d28c0047; --item-on-line: #d4a359; --item-on-fg: #800000;
            --confirm-bg: #ff4d6d1f; --shade: #86825d9e; --sheet-line: #d4a359; --head-line: #d9bfb7; --grip: #835b3647; --switch-off: #f3ead2;
            --art: url(/img/themes/stars_5_2588173d89.png) 0 0 repeat-x, url(/img/themes/mitsuba_1_a033d832ed.png) right bottom no-repeat;
            --art-filter: none; --art-opacity: 1; --art-blend: normal; }
    :host(.roach-dark) { --bg: #15120e; --fg: #e4d5be; --reply: #e4d5be; --dim: #b39f83; --solid: #1a1611f2; --panel: #1c1712; --line: #46392a; --line-style: solid;
            --mark: #d4a35933; --mark-line: 1px dashed #d4a359; --chip: #231d16e6; --green: #9cc43a; --ref: #e0b068; --ref-line: underline; --accent: #d4a359; --on-accent: #261708; --on-accent-dim: #4a351c;
            --spoiler-bg: #5a432b; --spoiler-open-bg: #33281b; --card: #241d15e8; --card-line: #8a6835;
            --fade: 21, 18, 14; --fade-mid: 0.78; --fade-shadow: 0 1px 3px #000;
            --meta: #c4b196; --text: #f2e8d8; --link: #e0b068; --off: #d9c5a8;
            --pill-bg: #3a2d1c; --pill-line: #8a6835; --pill-fg: #f2d69b;
            --rail-bg: #211b14d9; --rail-line: #d4a3595c; --rail-fg: #efe1cc; --rail-shadow: #00000066;
            --bar: #17130fe8; --bar-line: #3e3225; --bar-fg: #d6c3a8; --bar-on: #ffe5ad; --bar-mark: #d4a359;
            --btn-bg: #282118; --btn-line: #755930; --btn-fg: #e8d8c0;
            --item-bg: #d4a3591a; --item-line: #d4a35940; --fav-bg: #241d15; --fav-line: #755930; --fav-mark-bg: #ff4d6d2e; --fav-mark-line: #ff6b8680; --fav-mark-fg: #ff8fa3; --item-fg: #ebe0cf; --item-on-bg: #d4a35933; --item-on-line: #d4a359; --item-on-fg: #ffe5ad;
            --confirm-bg: #ff4d6d29; --shade: #000000a6; --sheet-line: #6d542e; --head-line: #3e3225; --grip: #d4a35959; --switch-off: #2f261b;
            --art: url(/img/themes/stars_5_2588173d89.png) 0 0 repeat-x, url(/img/themes/mitsuba_1_a033d832ed.png) right bottom no-repeat;
            --art-filter: invert(1) hue-rotate(180deg) sepia(0.35) brightness(0.92); --art-opacity: 0.65; --art-blend: lighten; }
    :host(.stars) { --bg: #000; --fg: #ccc; --reply: #ccc; --dim: #99aabb; --solid: #000d; --panel: #000c14; --line: #005e7e; --line-style: dotted;
            --mark: #03454ea6; --mark-line: none; --chip: #00151fe6; --green: #88cc44; --ref: #00e7ff; --ref-line: none; --accent: #005e7e; --on-accent: #fff; --on-accent-dim: #dff2f8;
            --spoiler-bg: #005e7e; --spoiler-open-bg: #00151f; --card: #0000008c; --card-line: #005e7e;
            --fade: 0, 8, 14; --fade-mid: 0.56; --fade-shadow: 0 1px 3px #000;
            --meta: #b7ccd8; --text: #f0f5f8; --link: #8deeff; --off: #d6e4ec;
            --pill-bg: rgba(0, 94, 126, 0.52); --pill-line: rgba(0, 200, 255, 0.34); --pill-fg: #e8f8ff;
            --rail-bg: rgba(0, 18, 28, 0.72); --rail-line: rgba(255, 255, 255, 0.14); --rail-fg: #f2f8fb; --rail-shadow: rgba(0, 0, 0, 0.35);
            --bar: rgba(0, 12, 20, 0.90); --bar-line: rgba(0, 94, 126, 0.45); --bar-fg: #d6e6ee; --bar-on: #fff; --bar-mark: #00c8ff;
            --btn-bg: rgba(0, 26, 38, 0.90); --btn-line: rgba(0, 120, 158, 0.55); --btn-fg: #cde6f2;
            --item-bg: rgba(0, 22, 34, 0.72); --item-line: rgba(0, 118, 154, 0.25); --fav-bg: rgba(0, 22, 34, 0.88); --fav-line: rgba(0, 118, 154, 0.36); --fav-mark-bg: rgba(255, 77, 109, 0.24); --fav-mark-line: rgba(255, 110, 138, 0.55); --fav-mark-fg: #ff8fa3; --item-fg: #eef6fa; --item-on-bg: rgba(0, 94, 126, 0.36); --item-on-line: rgba(0, 200, 255, 0.55); --item-on-fg: #fff;
            --confirm-bg: rgba(34, 10, 18, 0.65); --shade: rgba(0, 0, 0, 0.58); --sheet-line: rgba(0, 120, 158, 0.32); --head-line: rgba(0, 94, 126, 0.42); --grip: rgba(214, 230, 238, 0.28); --switch-off: #0b2430;
            --art: url(/img/themes/stars_1_79f357b3f7.png) 0 0;
            --art-filter: none; --art-opacity: 1; --art-blend: normal; }
    /* Text posts lie straight on the picture, so they get the site's own post box. */
    .big .caption { padding: 12px; border: 1px var(--line-style, solid) var(--card-line); border-radius: 4px; background: var(--card); }
    button { min-width: 48px; min-height: 48px; padding: 0 12px; border: 0; background: none; color: inherit; font: 600 16px sans-serif; }
    .feed, .layer { position: absolute; top: 0; right: 0; bottom: 0; left: 0; background: var(--bg); }
    .feed::before { content: ''; position: fixed; top: 0; right: 0; bottom: 0; left: 0; z-index: -1; pointer-events: none;
                    background: var(--art); filter: var(--art-filter); opacity: var(--art-opacity); mix-blend-mode: var(--art-blend); }
    .layer { z-index: 10; }
    .feed { overflow-y: scroll; overflow-anchor: none; scroll-snap-type: y mandatory; overscroll-behavior: contain; scrollbar-width: none; z-index: 0; }
    .feed::-webkit-scrollbar, .media::-webkit-scrollbar, nav::-webkit-scrollbar { display: none; }
    .card { position: relative; isolation: isolate; height: 100%; overflow: hidden; scroll-snap-align: start; scroll-snap-stop: always; touch-action: pan-x pan-y; }
    .media { position: absolute; top: 0; right: 0; bottom: 0; left: 0; display: flex; overflow: hidden; overflow: clip; }
    .media.many { overflow-x: auto; overflow-y: hidden; scroll-snap-type: x mandatory; }
    .slide { position: relative; flex: 0 0 100%; width: 100%; height: 100%; scroll-snap-align: start; overflow: hidden; }
    .slide > img, .slide > video { position: relative; z-index: 1; display: block; width: 100%; height: 100%; object-fit: contain; background: center / contain no-repeat; }
    .problem { position: absolute; top: 40%; right: 24px; left: 24px; z-index: 3; text-align: center; background: var(--solid); padding: 12px; border-radius: 12px; }
    .info { position: absolute; left: 0; right: 0; bottom: 0; z-index: 2; padding: 64px 86px 18px 16px; pointer-events: none;
            background: linear-gradient(to top, rgba(var(--fade), 0.92), rgba(var(--fade), var(--fade-mid)) 55%, transparent); text-shadow: var(--fade-shadow); }
    .info > * { pointer-events: auto; }
    .info.is-open { padding-top: 84px;
                    background: linear-gradient(to top, rgba(var(--fade), 0.97) 0%, rgba(var(--fade), 0.92) calc(100% - 84px), rgba(var(--fade), 0.78) calc(100% - 63px), rgba(var(--fade), 0.48) calc(100% - 42px), rgba(var(--fade), 0.17) calc(100% - 21px), rgba(var(--fade), 0) 100%); }
    .meta { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; color: var(--meta); font-size: 13px; font-weight: 500; margin-bottom: 5px; }
    .board-pill { display: inline-flex; align-items: center; padding: 2px 8px; border-radius: 999px;
                  background: var(--pill-bg); border: 1px solid var(--pill-line); color: var(--pill-fg);
                  font-size: 12px; font-weight: 700; line-height: 1.2; text-shadow: none; }
    .card[data-fav="1"] .meta::after { content: '♥'; display: inline-flex; align-items: center; justify-content: center;
                  padding: 1px 6px; border-radius: 999px;
                  background: var(--fav-mark-bg); border: 1px solid var(--fav-mark-line); color: var(--fav-mark-fg);
                  font-size: 11px; font-weight: 700; line-height: 1.2; text-shadow: none; }
    .text { overflow-wrap: anywhere; color: var(--text); }
    .info .caption .text { font-size: 15px; line-height: 1.42; }
    .message .text, .text pre, .text code { white-space: pre-wrap; }
    .text code, .text pre { background: #8883; font-family: monospace; }
    .spoiler { background: var(--spoiler-bg); color: transparent !important; text-shadow: none; text-decoration: none !important; border-radius: 3px; }
    /* Links and colours inside stay hidden too, and the first tap uncovers instead of opening one of them. */
    .spoiler:not(.shown) * { color: transparent !important; background: none !important; text-shadow: none !important; pointer-events: none; }
    .spoiler.shown { background: var(--spoiler-open-bg); color: var(--fg) !important; }
    .pulse { animation: pulse 5s infinite alternate; text-shadow: none; padding: 0 4px; border-radius: 3px; }
    @keyframes pulse {
      0% { background-color: #EA6045; color: #fff; }
      25% { background-color: #F8CA4D; color: #111; }
      50% { background-color: #F5E5C0; color: #111; }
      75% { background-color: #3F5666; color: #fff; }
      100% { background-color: #2F3440; color: #fff; }
    }
    .zoom > .media { z-index: 4; overflow: hidden; }
    .zoom > .info, .zoom > .rail { opacity: 0; }
    .caption .text { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; }
    .big .caption .text { -webkit-line-clamp: 12; }
    .caption.open .text { display: block; }
    .info .caption.open .text { max-height: 60vh; overflow-y: auto; }
    .more { min-height: 36px; padding: 0; align-self: flex-start; color: var(--link); font-size: 13px; font-weight: 600; }
    .big { position: absolute; top: 64px; right: 0; bottom: 90px; left: 0; padding: 0 84px 0 20px; display: flex; overflow: hidden; font-size: 22px; }
    .big.is-open { overflow-y: auto; }
    /* Folded text also shrinks to a low screen, so that its button stays visible. */
    .big .caption:not(.open) { display: flex; flex-direction: column; max-height: 100%; }
    .big .caption:not(.open) .text { min-height: 0; }
    .big > * { margin: auto 0; width: 100%; }
    .rail { position: absolute; right: 8px; bottom: 20px; z-index: 2; display: flex; flex-direction: column; gap: 10px; }
    .rail button { width: 66px; min-height: 60px; padding: 8px 4px; border-radius: 16px; display: flex; flex-direction: column;
                   align-items: center; justify-content: center; gap: 4px; background: var(--rail-bg);
                   border: 1px solid var(--rail-line); color: var(--rail-fg); font-size: 12px; font-weight: 600;
                   backdrop-filter: blur(10px); box-shadow: 0 2px 10px var(--rail-shadow); }
    .rail button svg { display: block; flex-shrink: 0; }
    .heart-burst { position: absolute; left: 50%; top: 50%; z-index: 3; pointer-events: none;
                   color: #ff4d6d; filter: drop-shadow(0 1px 6px rgba(0, 0, 0, 0.28));
                   transform: translate(-50%, -50%) scale(0.65); opacity: 0;
                   animation: heartPop 520ms cubic-bezier(.22, 1, .36, 1) forwards; }
    .heart-burst.off { color: var(--off); animation: heartFade 400ms ease forwards; }
    .heart-burst svg { display: block; fill: currentColor; }
    .heart-burst.off svg { fill: none; }
    @keyframes heartPop {
      0% { opacity: 0; transform: translate(-50%, -50%) scale(0.65); }
      25% { opacity: 0.9; transform: translate(-50%, -50%) scale(1.06); }
      55% { opacity: 0.9; transform: translate(-50%, -50%) scale(1); }
      100% { opacity: 0; transform: translate(-50%, -50%) scale(1.02); }
    }
    @keyframes heartFade {
      0% { opacity: 0; transform: translate(-50%, -50%) scale(0.92); }
      30% { opacity: 0.78; transform: translate(-50%, -50%) scale(1); }
      100% { opacity: 0; transform: translate(-50%, -50%) scale(0.86); }
    }
    .edge-glow { position: absolute; top: 0; right: 0; bottom: 0; left: 0; z-index: 2; pointer-events: none; opacity: 0;
                 box-shadow: inset 0 0 24px 2px rgba(255, 77, 109, 0.24); animation: edgeFlash 500ms ease-out forwards; }
    .edge-glow.off { box-shadow: inset 0 0 20px 1px rgba(200, 220, 232, 0.14); animation-duration: 380ms; }
    @keyframes edgeFlash {
      0% { opacity: 0; }
      20% { opacity: 1; }
      100% { opacity: 0; }
    }
    .green { color: var(--green); }
    .ref { min-width: 0; min-height: 32px; padding: 8px 2px; color: var(--ref); text-decoration: var(--ref-line); font: inherit; text-align: left; overflow-wrap: anywhere; display: inline-block; }
    nav { position: absolute; top: 0; left: 0; right: 0; z-index: 5; display: flex; justify-content: safe center; align-items: center;
          overflow-x: auto; scrollbar-width: none; color: var(--bar-fg); padding: 0 4px;
          background: var(--bar); backdrop-filter: blur(8px); border-bottom: 1px solid var(--bar-line); }
    nav button { flex-shrink: 0; min-width: 40px; min-height: 48px; display: inline-flex; align-items: center; justify-content: center;
                 font-size: clamp(13px, 3.6vw, 15px); font-weight: 600; padding: 0 clamp(6px, 2vw, 10px); white-space: nowrap; }
    nav button svg { display: block; }
    [aria-current] { color: var(--bar-on); text-decoration: underline 3px var(--bar-mark); text-underline-offset: 8px; }
    .shade { background: var(--shade); animation: shadeFade 180ms ease; }
    .sheet { position: absolute; top: 12%; right: 0; bottom: 0; left: 0; display: flex; flex-direction: column;
             border-radius: 20px 20px 0 0; background: var(--panel); color: var(--reply);
             border-top: 1px solid var(--sheet-line); animation: sheetUp 240ms cubic-bezier(.2, .8, .2, 1); }
    .sheet::before { content: ''; width: 36px; height: 4px; border-radius: 999px; background: var(--grip);
                     margin: 8px auto 0; flex-shrink: 0; }
    .sheet header { display: flex; justify-content: space-between; align-items: center; gap: 8px; min-height: 50px;
                    padding: 2px 6px 4px 16px; border-bottom: 1px solid var(--head-line); }
    .close-btn { min-width: 44px; min-height: 44px; padding: 0; display: inline-flex; align-items: center; justify-content: center;
                 color: var(--bar-fg); border-radius: 999px; }
    .sort-chip { min-width: 0; min-height: 34px; padding: 0 11px; border-radius: 999px; margin-left: auto;
                 white-space: nowrap; flex-shrink: 0;
                 background: var(--btn-bg); border: 1px solid var(--btn-line); color: var(--btn-fg);
                 font-size: 12px; font-weight: 600; }
    .sheet header strong { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    @keyframes sheetUp { from { transform: translateY(100%); } to { transform: translateY(0); } }
    @keyframes shadeFade { from { opacity: 0; } to { opacity: 1; } }
    .posts { flex: 1; overflow-y: auto; overscroll-behavior: contain; }
    .row { padding: 12px 16px; border-bottom: 1px var(--line-style, solid) var(--line); content-visibility: auto; contain-intrinsic-size: 150px; contain-intrinsic-size: auto 150px; }
    .row.target { background: var(--mark); outline: var(--mark-line); outline-offset: -3px; }
    .posts h3 { padding: 18px 16px 4px; color: var(--dim); font-size: 14px; }
    .board { display: flex; align-items: center; gap: 10px; width: calc(100% - 24px); min-height: 48px; margin: 0 12px 6px;
             padding: 8px 12px; border-radius: 12px; background: var(--item-bg); border: 1px solid var(--item-line);
             text-align: left; font-size: 14px; font-weight: 500; color: var(--item-fg); }
    .board[hidden] { display: none; }
    .board[aria-current] { background: var(--item-on-bg); border-color: var(--item-on-line); color: var(--item-on-fg); text-decoration: none; }
    .board .board-pill { min-width: 52px; justify-content: center; flex-shrink: 0; }
    .board::after { content: '›'; margin-left: auto; color: var(--dim); font-size: 18px; line-height: 1; }
    .fav-hint { padding: 10px 16px 6px; color: var(--dim); font-size: 12px; }
    .fav-list { display: flex; flex-direction: column; gap: 10px; padding: 6px 12px 24px; }
    .fav-card { border-radius: 14px; background: var(--fav-bg); border: 1px solid var(--fav-line);
                overflow: hidden; contain: content; transition: border-color 160ms ease, background 160ms ease; }
    .fav-card.confirm { border-color: rgba(255, 77, 109, 0.72); background: var(--confirm-bg); }
    .fav-main { display: flex; flex-direction: column; align-items: stretch; gap: 6px; width: 100%; min-height: 0;
                padding: 12px 14px; text-align: left; font-weight: 400; color: var(--item-fg); }
    .fav-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .fav-top .chev { color: var(--dim); font-size: 18px; line-height: 1; }
    .fav-title { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden;
                 font-size: 14px; line-height: 1.4; overflow-wrap: anywhere; color: var(--item-fg); }
    .fav-actions { display: flex; gap: 8px; padding: 0 12px 12px; }
    .fav-actions button { flex: 1; min-width: 0; min-height: 40px; padding: 0 12px; border-radius: 10px;
                          display: inline-flex; align-items: center; justify-content: center; gap: 6px; font-size: 14px; font-weight: 600; }
    .fav-del { background: #d42a4b; color: #fff; }
    .fav-cancel { background: var(--btn-bg); border: 1px solid var(--line); color: var(--fg); }
    .thumb { position: relative; width: 130px; height: 130px; margin: 8px 8px 0 0; padding: 0; border-radius: 10px; overflow: hidden; background: #8883; }
    .thumb img { width: 100%; height: 100%; object-fit: cover; }
    .thumb span { position: absolute; left: 6px; bottom: 6px; padding: 1px 6px; border-radius: 6px; background: #000a; color: #fff; font-size: 12px; }
    .dots { position: absolute; top: 58px; left: 50%; transform: translateX(-50%); z-index: 2; padding: 2px 10px; border-radius: 999px;
            background: var(--chip); color: var(--fg); font: 600 12px sans-serif; pointer-events: none; }
    .boost { top: 150px; padding: 6px 16px; background: var(--accent); color: var(--on-accent); font-size: 18px; font-weight: 700; }
    .tools { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
    .tools button { min-width: 0; min-height: 36px; padding: 0 12px; border-radius: 999px; display: inline-flex; align-items: center;
                    gap: 6px; background: var(--btn-bg); border: 1px solid var(--btn-line); color: var(--link);
                    font-size: 13px; font-weight: 600; }
    .tools button svg { display: block; flex-shrink: 0; }
    .find { display: block; width: calc(100% - 32px); margin: 12px 16px 4px; min-height: 44px; padding: 0 14px; border: 1px solid var(--line);
            border-radius: 12px; background: var(--chip); color: var(--fg); font: 16px sans-serif; }
    .find { -webkit-user-select: text; user-select: text; }
    .find::placeholder { color: var(--dim); }
    .message { position: absolute; top: 0; right: 0; bottom: 0; left: 0; padding: 64px 24px 24px; display: flex; flex-direction: column; gap: 12px; overflow-y: auto; }
    .message > :first-child { margin-top: auto; } .message > :last-child { margin-bottom: auto; }
    .message > button:not(.primary) { background: var(--btn-bg); border: 1px solid var(--btn-line); border-radius: 12px; color: var(--item-fg); }
    .primary { background: var(--accent); color: var(--on-accent); border-radius: 12px; }
    .scrub { position: absolute; top: 58px; left: 12px; right: 12px; z-index: 3; display: flex; align-items: center; gap: 8px;
             padding: 4px 8px; border-radius: 12px; background: var(--chip); }
    .scrub input { flex: 1; min-width: 0; min-height: 32px; accent-color: var(--ref); }
    .scrub span { color: var(--fg); font-size: 13px; font-weight: 600; font-variant-numeric: tabular-nums; }
    .scrub button { flex-shrink: 0; min-width: 54px; min-height: 36px; padding: 0 10px; border-radius: 999px;
                    background: var(--accent); color: var(--on-accent); font-size: 16px; font-weight: 700; }
    .pill { position: absolute; top: 64px; left: 50%; transform: translateX(-50%); z-index: 12; padding: 8px 14px; pointer-events: none;
            border-radius: 999px; background: var(--accent); color: var(--on-accent); text-align: center; max-width: 90%; }
    .pill[hidden] { display: none; }
    .note { padding: 8px 16px 14px; color: var(--dim); font-size: 13px; line-height: 1.35; }
    .sheet .prompt-head { min-height: 52px; padding: 12px 16px; }
    .prompt-step { color: var(--dim); font-size: 13px; font-weight: 600; }
    .prompt-body { padding: 16px; display: flex; flex-direction: column; gap: 12px; }
    .prompt-body .note { padding: 4px 0 0; }
    .prompt-desc { font-size: 15px; line-height: 1.45; }
    .choice { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; width: 100%; min-height: 56px;
              padding: 12px 16px; border: 1px solid var(--line); border-radius: 12px; background: var(--chip); color: var(--fg); text-align: left; }
    .choice strong { font-size: 16px; font-weight: 600; }
    .choice small { font-size: 13px; font-weight: 400; color: var(--dim); line-height: 1.3; }
    .choice.primary { background: var(--accent); border-color: var(--accent); color: var(--on-accent); }
    .choice.primary small { color: var(--on-accent-dim); }
    .view-body { padding: 4px 0 20px; display: flex; flex-direction: column; gap: 4px; }
    .view-body h3 { padding: 14px 16px 6px; color: var(--dim); font-size: 12px; font-weight: 700; letter-spacing: 0.05em; }
    .view-pad { padding: 0 16px; }
    .seg { position: relative; display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; padding: 3px;
           border: 1px solid var(--line); border-radius: 12px; background: var(--chip); }
    .seg-thumb { position: absolute; top: 3px; bottom: 3px; left: 3px; border-radius: 9px; background: var(--accent);
                 transition: transform 180ms cubic-bezier(.2, .8, .2, 1); pointer-events: none; }
    .seg button { position: relative; z-index: 1; min-width: 0; min-height: 40px; padding: 0 6px; background: none;
                  color: var(--dim); font-size: 14px; font-weight: 600; transition: color 180ms ease; }
    .seg button[aria-current], .seg button[aria-checked="true"] { color: var(--on-accent); text-decoration: none; }
    .seg-desc { padding: 6px 2px 2px; color: var(--dim); font-size: 13px; line-height: 1.35; }
    .opt-row { display: flex; align-items: center; justify-content: space-between; gap: 14px; width: 100%; min-height: 54px;
               padding: 10px 16px; text-align: left; font-weight: 400; }
    .opt-row[aria-disabled="true"] { opacity: 0.55; }
    .opt-label { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
    .opt-label strong { font-size: 15px; font-weight: 600; color: var(--fg); }
    .opt-label small { font-size: 12px; color: var(--dim); line-height: 1.3; }
    .switch { position: relative; width: 48px; height: 28px; flex-shrink: 0; border-radius: 999px;
              background: var(--switch-off); border: 1px solid var(--line); transition: background 180ms ease, border-color 180ms ease; }
    .switch::after { content: ''; position: absolute; top: 2px; left: 2px; width: 22px; height: 22px; border-radius: 50%;
                     background: var(--dim); transition: transform 180ms cubic-bezier(.2, .8, .2, 1), background 180ms ease; }
    [aria-checked="true"] .switch { background: var(--accent); border-color: var(--accent); }
    [aria-checked="true"] .switch::after { transform: translateX(20px); background: var(--on-accent); }
    .view-sep { height: 1px; margin: 10px 16px 4px; background: var(--line); opacity: 0.55; }
    .action-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; width: 100%; min-height: 50px;
                  padding: 10px 16px; text-align: left; font-size: 15px; font-weight: 500; color: var(--fg); }
    .action-row .chev { color: var(--dim); font-size: 20px; line-height: 1; }
    .clear-confirm { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 16px; }
    .clear-confirm span { font-size: 14px; color: var(--fg); }
    .clear-confirm-btns { display: flex; gap: 8px; }
    .clear-confirm-btns button { padding: 8px 14px; border-radius: 10px; border: 1px solid var(--line); background: var(--chip); color: var(--fg); font-size: 13px; font-weight: 600; }
    .clear-confirm-btns .danger { background: rgba(255, 77, 109, 0.16); border-color: rgba(255, 77, 109, 0.45); color: #ff5c7c; }
    :host(.blur-media) .slide:not(.unblur) > img, :host(.blur-media) .slide:not(.unblur) > video { filter: blur(28px) brightness(0.6); transform: scale(1.08); }
    :host(.blur-media) .slide:not(.unblur)::after { content: 'Ukryte media — dotknij, aby pokazać'; position: absolute; left: 50%; top: 50%; z-index: 2;
            transform: translate(-50%, -50%); padding: 8px 14px; border-radius: 999px; background: var(--chip); color: var(--fg);
            font: 600 13px sans-serif; pointer-events: none; text-align: center; max-width: 82%; }
    :host(.blur-media) .thumb:not(.unblur) > img { filter: blur(18px) brightness(0.6); transform: scale(1.12); }
    :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    .layer:focus { outline: none; }
    .sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
    @media (prefers-reduced-motion: reduce) {
      .shade, .sheet, .heart-burst, .heart-burst.off, .edge-glow, .edge-glow.off { animation-duration: 0.01ms !important; animation-iteration-count: 1 !important; }
      .fav-card, .seg-thumb, .seg button, .switch, .switch::after { transition-duration: 0.01ms !important; }
    }
  `);
  root.adoptedStyleSheets = [css];
  const syncBlur = () => {
    host.classList.toggle('blur-media', blurMedia);
    if (blurMedia) root.querySelectorAll('.slide.unblur').forEach(s => s.classList.remove('unblur'));
  };
  syncBlur();
  const syncTheme = () => {
    const active = resolveTheme();
    host.classList.toggle('stars', active === 'stars');
    host.classList.toggle('roach-dark', active === 'roach-dark');
    if (hostReady) _host.setTheme(SAVE_TOKEN, themeMode); // Android's bars and dialogs
  };
  syncTheme();
  const onSchemeChange = event => {
    systemDark = askSystemDark ? askSystemDark() : Boolean(event.matches);
    if (themeMode === 'auto') syncTheme();
  };
  if (darkMql?.addEventListener) darkMql.addEventListener('change', onSchemeChange);
  else if (darkMql?.addListener) darkMql.addListener(onSchemeChange);
  if (askSystemDark) addEventListener('karaSystemTheme', onSchemeChange); // sent by MainActivity.kt
  // A hold opens a thread under the finger, so the click of its release could land on the new panel. No click comes at all
  // when Android itself saw a long press, so the next touch ends the wait.
  let swallowClick = false;
  root.addEventListener('touchstart', () => { swallowClick = false; }, { capture: true, passive: true });
  root.addEventListener('click', event => {
    if (!swallowClick) return;
    swallowClick = false;
    event.preventDefault();
    event.stopPropagation();
  }, true);
  const liveRegion = make('div', { className: 'sr-only' });
  liveRegion.setAttribute('role', 'status');
  liveRegion.setAttribute('aria-live', 'polite');
  liveRegion.setAttribute('aria-atomic', 'true');
  let announceTimer = 0;
  function announce(text) {
    const msg = String(text || '').trim();
    if (!msg) return;
    if (!liveRegion.isConnected) root.append(liveRegion);
    clearTimeout(announceTimer);
    if (liveRegion.textContent === msg) {
      liveRegion.textContent = '';
      announceTimer = setTimeout(() => {
        if (!liveRegion.isConnected) root.append(liveRegion);
        liveRegion.textContent = msg;
      }, 16);
    } else {
      liveRegion.textContent = msg;
    }
  }
  let noticeTimer = 0;
  let noticeEl = null;
  function showNotice(text) {
    clearTimeout(noticeTimer);
    noticeEl?.remove();
    const el = noticeEl = make('div', { className: 'pill' }, text);
    el.style.zIndex = '20';
    root.append(el);
    announce(text);
    noticeTimer = setTimeout(() => {
      if (noticeEl === el) {
        el.remove();
        noticeEl = null;
        if (liveRegion.textContent === String(text || '').trim()) liveRegion.textContent = '';
      }
    }, 2400);
  }
  const mount = () => document.documentElement?.append(host);
  // At document start the page may not have its <html> yet.
  if (document.documentElement) mount();
  else {
    new MutationObserver((_, observer) => {
      if (!document.documentElement) return;
      observer.disconnect();
      mount();
    }).observe(document, { childList: true });
  }

  const message = (text, ...buttons) =>
    make('div', { className: 'message' }, make('div', { className: 'text' }, text), ...buttons);

  // ---------- Posts ----------

  const isVideoUrl = url => {
    const u = safeUrl(url);
    return Boolean(u && VIDEO.test(u.pathname));
  };

  // Plays what is on screen in the top layer; the thread panel has no videos of its own.
  function playVisible() {
    const layers = root.querySelectorAll('.layer');
    const top = layers[layers.length - 1];
    if (document.hidden || top?.classList.contains('shade') || top?.dataset.aligning === '1') return;
    (top || root).querySelector('.feed')?.querySelectorAll('video[data-visible="1"]:not([data-held="1"])').forEach(v => {
      if (blurMedia && !v.parentElement?.classList.contains('unblur')) return;
      if (!v.getAttribute('src') && v.dataset.src) v.src = v.dataset.src;
      v.play().catch(() => {});
    });
  }
  const pauseAll = () => root.querySelectorAll('video').forEach(v => v.pause());

  // Rebuilds a post's formatting from a fixed list of tags and styles, so nothing else in the post reaches the page.
  const KEEP_TAGS = /^(B|STRONG|I|EM|U|S|DEL|CODE|PRE|SPAN|FONT|SMALL|BIG|SUB|SUP|DIV|P)$/;
  const DROP_TAGS = /^(STYLE|SCRIPT|TEMPLATE|NOSCRIPT|IFRAME|OBJECT|SVG)$/i;
  const KEEP_STYLES = ['color', 'background-color', 'font-weight', 'font-style', 'text-decoration', 'text-shadow'];
  const isPulse = node => node?.nodeName === 'STYLE' && /@keyframes\s+pulse/.test(node.textContent);

  // http:// and www. addresses of the site lead to the same threads as its own links.
  const siteUrl = (href, base = location.href) => {
    const u = safeUrl(href, base);
    return isHttpUrl(u) && /^(www\.)?karachan\.org$/i.test(u.hostname) ? safeUrl(u.pathname + u.search + u.hash, location.origin) : u;
  };
  const threadOf = (href, base = location.href) => {
    const u = siteUrl(href, base);
    return u && isSameOrigin(u) && u.pathname.includes('/res/') ? u.href.split('#')[0] : '';
  };

  // threadUrl: where the link around a >>quote leads, which may be another thread.
  function copyFormatted(from, to, onRef, threadUrl = '', base = location.href) {
    for (const node of from.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) {
        for (const part of node.data.split(/(>>\d+)/)) {
          to.append(/^>>\d+$/.test(part) ? button(part, () => onRef(part.slice(2), threadUrl), 'ref') : part);
        }
      } else if (node.nodeName === 'BR') {
        to.append(make('br'));
      } else if (node.nodeName === 'A') {
        const rawHref = (node.getAttribute('href') || '').trim();
        const u = siteUrl(rawHref, base);
        if (isHttpUrl(u) && !isSameOrigin(u)) {
          // MainActivity opens other sites in the browser, so the feed stays where it is.
          to.append(button(node.textContent, () => { location.href = u.href; }, 'ref'));
        } else {
          const thread = threadOf(rawHref, base);
          const id = u && (u.hash.match(/^#[pq]?(\d+)$/) || u.pathname.match(/\/res\/(\d+)/))?.[1];
          // A pasted address of a thread; >>quotes are turned into buttons by their own text.
          if (thread && id && node.textContent.trim() && !/>>\d+/.test(node.textContent)) {
            to.append(button(node.textContent, () => onRef(id, thread), 'ref'));
          } else copyFormatted(node, to, onRef, thread, base);
        }
      } else if (node.nodeType === Node.ELEMENT_NODE && !DROP_TAGS.test(node.nodeName)) {
        let target = to;
        if (KEEP_TAGS.test(node.nodeName)) {
          target = make(node.nodeName);
          for (const name of KEEP_STYLES) {
            const val = node.style.getPropertyValue(name);
            if (val) target.style.setProperty(name, val);
          }
          if (node.nodeName === 'FONT' && node.color) target.color = node.color;
          if (node.classList.contains('quote')) target.classList.add('green');
          if (node.nodeName === 'S' || node.classList.contains('spoiler')) { // the site hides <s> until it is touched
            target.classList.add('spoiler');
            target.onclick = () => target.classList.toggle('shown');
          }
          // The site's animated banner carries its colours in a <style> next to or inside the element.
          if (/\bpulse\b/.test(node.style.animationName) || isPulse(node.previousElementSibling) || isPulse(node.firstElementChild)) {
            target.classList.add('pulse');
          }
          to.append(target);
        }
        copyFormatted(node, target, onRef, threadUrl, base);
      }
    }
  }

  function postText(post, onRef) {
    const out = make('div', { className: 'text' });
    copyFormatted(domParser.parseFromString(post.html, 'text/html').body, out, onRef, '', post.thread || location.href);
    return out;
  }

  // Two fingers zoom and move the picture; letting go puts it back, so one finger always scrolls.
  function pinchZoom(el, currentSlide) {
    let from = null;
    let target = null;
    let ids = null;
    const findPair = touches => {
      if (!ids) return touches.length === 2 ? [touches[0], touches[1]] : null;
      let a = null;
      let b = null;
      for (const t of touches) {
        if (t.identifier === ids[0]) a = t;
        else if (t.identifier === ids[1]) b = t;
      }
      return a && b ? [a, b] : null;
    };
    const read = ([a, b]) => ({
      x: (a.clientX + b.clientX) / 2,
      y: (a.clientY + b.clientY) / 2,
      gap: Math.max(20, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)),
    });
    const reset = () => {
      if (!from) return;
      from = null;
      ids = null;
      if (target) target.style.transform = '';
      target = null;
      el.classList.remove('zoom');
      if (el.parentElement) el.parentElement.style.overflowY = '';
    };
    const options = { passive: false };
    el.addEventListener('touchstart', event => {
      if (event.touches.length !== 2 || from) return;
      const slideEl = currentSlide();
      const mediaEl = slideEl?.querySelector('img, video');
      if (!mediaEl) return;
      if (event.cancelable) event.preventDefault();
      target = mediaEl;
      ids = [event.touches[0].identifier, event.touches[1].identifier];
      from = read([event.touches[0], event.touches[1]]);
      const box = target.getBoundingClientRect();
      target.style.transformOrigin = `${from.x - box.left}px ${from.y - box.top}px`;
      el.classList.add('zoom');
      if (el.parentElement) el.parentElement.style.overflowY = 'hidden'; // the feed stays put while zooming
    }, options);
    el.addEventListener('touchmove', event => {
      if (!from) return;
      const pair = findPair(event.touches);
      if (!pair) return;
      if (event.cancelable) event.preventDefault();
      const now = read(pair);
      const scale = Math.min(8, Math.max(1, now.gap / from.gap));
      target.style.transform = `translate(${now.x - from.x}px, ${now.y - from.y}px) scale(${scale})`;
    }, options);
    const end = event => {
      if (!from) return;
      if (!findPair(event.touches)) reset();
    };
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', end);
    return reset;
  }

  function encodeBase64Chunk(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i += 1024) {
      bin += _fromCharCode.apply(null, bytes.subarray(i, i + 1024));
    }
    return _btoa(bin);
  }

  // Downloads through the page, which already has access to the files, and hands the bytes to MediaSaver.kt.
  async function saveFile(url, el) {
    const label = (iconName, text) => {
      if (el.isConnected) replace(el, svgIcon(iconName, 22), text);
    };
    label('loading', '0%');
    let id = -1;
    const stop = new _AbortController();
    let stalled;
    const alive = () => {
      clearTimeout(stalled);
      stalled = setTimeout(() => stop.abort(), 30000);
    };
    try {
      const targetUrl = safeUrl(url);
      if (!_saver || !isHttpUrl(targetUrl) || !isSameOrigin(targetUrl)) throw new Error('niedozwolony URL');
      const filename = safeDecode(targetUrl.pathname).split('/').pop() || '';
      if (_saver.exists(SAVE_TOKEN, filename)) {
        label('check', 'Już jest');
        if (hostReady) {
          try { _host.toast(SAVE_TOKEN, 'Ten plik jest już w galerii'); } catch { /* bridge gone */ }
        }
        return true;
      }
      alive();
      const response = await _fetch(targetUrl.href, { signal: stop.signal });
      const contentType = (response.headers.get('content-type') || '').trim();
      if (!response.ok || (contentType && !ALLOWED_SAVE_TYPE.test(contentType)) || !response.body) {
        response.body?.cancel().catch(() => {});
        throw new Error(`HTTP ${response.status}`);
      }
      const total = Number(response.headers.get('content-length')) || 0;
      if (total > 150 * 1024 * 1024) {
        response.body.cancel().catch(() => {});
        throw new Error('plik jest zbyt duży');
      }
      id = _saver.begin(SAVE_TOKEN, filename);
      if (id < 0) throw new Error('nie można utworzyć pliku');
      const reader = response.body.getReader();
      let done = 0;
      let sliceStart = performance.now();
      for (let part = await reader.read(); !part.done; part = await reader.read()) {
        for (let i = 0; i < part.value.length; i += 65536) {
          const bytes = part.value.subarray(i, i + 65536);
          if (!_saver.append(SAVE_TOKEN, id, encodeBase64Chunk(bytes))) throw new Error('błąd zapisu');
          alive();
          if (performance.now() - sliceStart > 16) {
            await new Promise(r => setTimeout(r, 0));
            sliceStart = performance.now();
          }
        }
        done += part.value.length;
        alive();
        label('loading', total ? `${Math.min(99, Math.floor(done / total * 100))}%` : `${(done / 1048576).toFixed(1)} MB`);
      }
      const opened = id;
      id = -1;
      if (!_saver.finish(SAVE_TOKEN, opened, true)) throw new Error('błąd zapisu');
      label('check', 'Zapisano');
      buzz();
      if (hostReady) {
        try { _host.toast(SAVE_TOKEN, 'Zapisano w galerii'); } catch { /* bridge gone */ }
      }
      return true;
    } catch {
      stop.abort(); // the rest of the file is not needed
      if (id >= 0) {
        try { _saver.finish(SAVE_TOKEN, id, false); } catch { /* bridge gone */ }
      }
      label('warn', 'Nie zapisano');
      return false;
    } finally {
      clearTimeout(stalled);
    }
  }

  // "Zapisz" and "Wszystkie" can want the same file at once; the second waits for the first.
  const saving = new Map(); // url -> its running save
  function saveOnce(url, el) {
    if (!saving.has(url)) saving.set(url, saveFile(url, el).finally(() => saving.delete(url)));
    return saving.get(url);
  }

  // The button stays off until every file is done, so a second tap cannot save them twice.
  async function saveFiles(urls, el, name, iconName = 'download') {
    if (el.disabled) return;
    el.disabled = true;
    let failed = 0;
    try {
      for (const url of urls) if (!await saveOnce(url, el)) failed++;
      if (failed && urls.length > 1) replace(el, svgIcon('warn', 22), `Błędy: ${failed}`);
    } finally {
      setTimeout(() => {
        el.disabled = false;
        replace(el, svgIcon(iconName, 22), name);
      }, 2500);
    }
  }

  function buzz() {
    if (!hostReady) return;
    try { _host.haptic(SAVE_TOKEN); } catch { /* bridge gone */ }
  }

  function slide(url, thumb) {
    const isVideo = isVideoUrl(url);
    const el = isVideo
      ? make('video', { loop: true, playsInline: true, preload: 'metadata' })
      : make('img', { alt: 'Obraz z posta' });
    el.dataset.src = url;
    if (thumb) el.dataset.thumb = thumb;
    const box = make('div', { className: 'slide' });
    box.append(el);
    if (isVideo) {
      if ('disablePictureInPicture' in el) el.disablePictureInPicture = true;
      let tapTimer = 0;
      el._cancelTap = () => { clearTimeout(tapTimer); tapTimer = 0; };
      const togglePlay = () => {
        tapTimer = 0;
        if (!el.isConnected) return;
        el.dataset.held = el.paused ? '' : '1'; // paused by hand: playVisible leaves it alone until it is swiped away
        if (el.paused) el.play().catch(() => {});
        else el.pause();
      };
      el.onclick = event => {
        if (blurMedia && !box.classList.contains('unblur')) {
          box.classList.add('unblur');
          el.dataset.held = '';
          if (!el.getAttribute('src') && el.dataset.src) el.src = el.dataset.src;
          el.play().catch(() => {});
          return;
        }
        clearTimeout(tapTimer);
        tapTimer = 0;
        if (event.isTrusted) tapTimer = setTimeout(togglePlay, 260);
        else togglePlay();
      };
    } else {
      el.onclick = event => {
        if (!blurMedia || box.classList.contains('unblur')) return; // stays uncovered, so a double tap can add it to favourites
        event.stopPropagation();
        box.classList.add('unblur');
      };
    }
    if (isVideo) {
      const clock = seconds => {
        if (!Number.isFinite(seconds)) return '0:00';
        const whole = Math.max(0, Math.floor(seconds));
        return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
      };
      const range = make('input', { type: 'range', min: '0', max: '1000', value: '0' });
      const time = make('span', {}, '0:00');
      const rates = [1, 1.5, 2];
      const speed = make('button', { type: 'button', textContent: '1×' });
      speed.onclick = event => {
        if (!event.isTrusted) return;
        const next = rates[(rates.indexOf(el.playbackRate) + 1) % rates.length];
        el.defaultPlaybackRate = el.playbackRate = next; // unloading a film far from the screen resets it to the default
        speed.textContent = String(next).replace('.', ',') + '×';
      };
      const releaseScrub = () => { delete range.dataset.drag; };
      range.addEventListener('pointerdown', () => {
        range.dataset.drag = '1';
        window.addEventListener('pointerup', releaseScrub, { once: true });
      });
      range.addEventListener('pointerup', releaseScrub);
      range.addEventListener('pointercancel', releaseScrub);
      range.addEventListener('lostpointercapture', releaseScrub);
      range.addEventListener('change', releaseScrub);
      range.addEventListener('input', () => {
        if (Number.isFinite(el.duration) && el.duration > 0) {
          const to = el.duration * Number(range.value) / 1000;
          el.currentTime = to;
          time.textContent = `${clock(to)} / ${clock(el.duration)}`;
        }
      });
      el.addEventListener('timeupdate', () => {
        if (range.dataset.drag || !Number.isFinite(el.duration) || el.duration <= 0) return;
        range.value = String(Math.round(el.currentTime / el.duration * 1000));
        time.textContent = `${clock(el.currentTime)} / ${clock(el.duration)}`;
      });
      box.append(make('div', { className: 'scrub' }, range, time, speed));
    }
    let errGen = 0;
    let errAbort = null;
    const clearProblem = () => {
      errGen++;
      errAbort?.abort();
      errAbort = null;
      box.querySelector('.problem')?.remove();
    };
    el._clearProblem = clearProblem;
    if (!isVideo) {
      el.onload = () => {
        el.style.backgroundImage = '';
        clearProblem();
      };
    }
    el.onerror = async () => {
      const activeSrc = el.getAttribute('src');
      if (!activeSrc || box.querySelector('.problem')) return;
      const myGen = ++errGen;
      errAbort?.abort();
      const abort = errAbort = new _AbortController();
      const t = makeTimeoutSignal(10000, abort.signal);
      let reason = 'plik uszkodzony lub nieobsługiwany format';
      try {
        // Probe only the first byte so large broken images are never downloaded twice.
        const response = await _fetch(url, { cache: 'reload', headers: { Range: 'bytes=0-0' }, signal: t.signal });
        response.body?.cancel().catch(() => {});
        const type = (response.headers.get('content-type') || '').toLowerCase();
        if (!response.ok && response.status !== 206) reason = `HTTP ${response.status}`;
        else if (type.startsWith('text/')) reason = `HTTP ${response.status} (${type.split(';')[0]})`;
      } catch {
        if (abort.signal.aborted && myGen !== errGen) return;
        reason = t.signal.aborted ? 'przekroczono czas oczekiwania' : 'brak połączenia';
      } finally {
        t.clear();
        if (errAbort === abort) errAbort = null;
      }
      if (myGen !== errGen || !el.isConnected || el.getAttribute('src') !== activeSrc || box.querySelector('.problem')) return;
      const problem = make('div', { className: 'problem' }, `Nie udało się wczytać pliku (${reason}).`,
        button('Spróbuj ponownie', () => {
          clearProblem();
          el.removeAttribute('src');
          el.src = url;
          playVisible();
        }));
      box.append(problem);
    };
    return box;
  }

  // Long text starts folded and lets swipes through to the feed; a tap unfolds it, and only then does it scroll.
  function caption(text) {
    const more = button('Pokaż więcej ▾', () => toggle(), 'more');
    more.hidden = true; // makeFeed shows it once the text turns out to be cut off
    const el = make('div', { className: 'caption' }, text, more);
    const toggle = () => {
      text.scrollTop = 0;
      const open = el.classList.toggle('open');
      el.parentElement?.classList.toggle('is-open', open);
      more.textContent = open ? 'Zwiń ▴' : 'Pokaż więcej ▾';
    };
    text.onclick = event => { if (!more.hidden && !event.target.closest('.ref, .spoiler')) toggle(); };
    return el;
  }

  function loadBooks() {
    try {
      const list = JSON.parse(localStorage.getItem('karaBookmarks'));
      return Array.isArray(list) ? list.filter(b => b && typeof b.thread === 'string' && typeof b.id === 'string').slice(0, 100) : [];
    } catch { return []; }
  }
  function storeBooks(list) {
    const raw = JSON.stringify(list.slice(0, 100));
    try {
      localStorage.setItem('karaBookmarks', raw);
      return true;
    } catch {
      try {
        localStorage.removeItem('karaFeedCache');
        localStorage.setItem('karaBookmarks', raw);
        return true;
      } catch {
        return false;
      }
    }
  }

  function card(post, zoomResets) {
    const el = make('article', { className: 'card' });
    const media = post.files.size > 0;
    if (media) el.append(make('div', { className: 'media' }, ...[...post.files].map(([url, thumb]) => slide(url, thumb))));
    const text = post.html && postText(post, post.onRef || ((id, url) => openThread({ ...post, thread: url || post.thread }, id)));
    if (text && !media) el.append(make('div', { className: 'big' }, caption(text)));
    if (post.files.size > 1) el.querySelector('.media').classList.add('many');
    const count = post.files.size > 1 ? ` · pliki: ${post.files.size}, przesuń w bok` : '';
    const metaNodes = [];
    if (post.board) metaNodes.push(make('span', { className: 'board-pill' }, `/${post.board}/`));
    metaNodes.push(`${post.time}${count}`);
    el.append(make('div', { className: 'info' },
      make('div', { className: 'meta' }, ...metaNodes),
      ...(text && media ? [caption(text)] : [])));
    const rail = make('div', { className: 'rail' });
    if (media) {
      const strip = el.querySelector('.media');
      const index = () => strip.clientWidth ? Math.round(strip.scrollLeft / strip.clientWidth) : 0;
      zoomResets.push(pinchZoom(el, () => strip.children[index()]));
      const save = make('button', {}, svgIcon(canSave ? 'download' : 'warn', 22), canSave ? 'Zapisz' : 'Zapis wyłączony');
      if (!canSave) save.disabled = true;
      else save.addEventListener('click', event => { if (event.isTrusted) saveFiles([[...post.files.keys()][index()]], save, 'Zapisz', 'download'); });
      rail.append(save);
      if (canSave && post.files.size > 1) {
        const all = make('button', {}, svgIcon('downloadAll', 22), 'Wszystkie');
        all.addEventListener('click', event => { if (event.isTrusted) saveFiles([...post.files.keys()], all, 'Wszystkie', 'downloadAll'); });
        rail.append(all);
      }
      if (post.files.size > 1) {
        const badge = make('div', { className: 'dots' }, `1 / ${post.files.size}`);
        if ([...post.files.keys()].some(isVideoUrl)) badge.style.top = '106px'; // below the film's own bar
        el.append(badge);
        strip.addEventListener('scroll', () => {
          const at = Math.min(post.files.size, index() + 1);
          badge.textContent = `${at} / ${post.files.size}`;
        }, { passive: true });
      }
    }
    const threadUrl = post.thread ? safeUrl(post.thread) : null;
    if (isSameOrigin(threadUrl) && isHttpUrl(threadUrl)) {
      rail.append(make('button', { className: 'open', onclick: () => openThread(post) }, svgIcon('thread', 22), 'Wątek'));
    }
    const threadKey = post.markThread || post.thread;
    if (threadKey) {
      el.dataset.favKey = `${threadKey}|${post.id}`;
      const marked = () => loadBooks().some(b => b.thread === threadKey && b.id === post.id);
      if (marked()) el.dataset.fav = '1';
      const showHeart = (added, x, y) => {
        el.querySelectorAll('.heart-burst, .edge-glow').forEach(h => h.remove());
        const glow = make('div', { className: added ? 'edge-glow' : 'edge-glow off' });
        const burst = make('div', { className: added ? 'heart-burst' : 'heart-burst off' }, svgIcon('heart', 36));
        const box = el.getBoundingClientRect();
        if (Number.isFinite(x) && Number.isFinite(y) && box.width && box.height) {
          const px = Math.max(60, Math.min(box.width - 60, x - box.left));
          const py = Math.max(90, Math.min(box.height - 110, y - box.top));
          burst.style.left = `${px}px`;
          burst.style.top = `${py}px`;
        }
        el.append(glow, burst);
        setTimeout(() => { glow.remove(); burst.remove(); }, added ? 680 : 560);
      };
      const toggleFavorite = (x, y) => {
        el.querySelectorAll('video').forEach(v => v._cancelTap?.());
        const exists = marked();
        let books = loadBooks().filter(b => !(b.thread === threadKey && b.id === post.id));
        if (!exists) {
          const snippet = text ? plainText(el.querySelector('.text')).replace(/\s+/g, ' ').slice(0, 80) : (post.id || '');
          books.unshift({ thread: threadKey, id: post.id, board: post.board, title: snippet, nsfw: Boolean(post.nsfw), spoiler: Boolean(post.spoiler) });
        }
        const dropped = books.length > 100;
        if (!storeBooks(books)) {
          showNotice('Brak miejsca w pamięci — nie zapisano ulubionych');
          return;
        }
        if (exists) delete el.dataset.fav;
        else el.dataset.fav = '1';
        buzz();
        showHeart(!exists, x, y);
        showNotice(exists ? 'Usunięto z ulubionych' : dropped ? 'Dodano do ulubionych. Najstarszy wpis usunięto (limit 100).' : 'Dodano do ulubionych');
      };
      const hasThread = Boolean(isSameOrigin(threadUrl) && isHttpUrl(threadUrl));
      const ignored = target => Boolean(target?.closest?.('button, .rail, .scrub, .ref, .spoiler, .more'));
      let touchStart = null;
      let lastTap = null;
      let lastTouchToggle = 0;
      let lastTouchEnd = 0;
      let holdTimer = 0;
      let holdReady = false; // held long enough for the thread, which waits for the release because a longer hold speeds up the film
      let boosted = null; // the film sped up while the finger stays down
      const cancelHold = () => {
        clearTimeout(holdTimer);
        holdTimer = 0;
        holdReady = false;
        if (!boosted) return;
        boosted.playbackRate = boosted.defaultPlaybackRate; // the speed chosen with its button
        boosted = null;
        lastTouchEnd = Date.now();
        el.querySelector('.boost')?.remove();
      };
      const openHeld = () => {
        cancelHold();
        if (!touchStart || !el.isConnected) return;
        touchStart = null;
        lastTap = null;
        lastTouchEnd = Date.now();
        swallowClick = true;
        buzz();
        openThread(post);
      };
      const boost = film => {
        if (!touchStart || !el.isConnected || film.paused) return; // the release still opens the thread
        holdReady = false;
        lastTap = null;
        swallowClick = true; // the click of the release would pause the film
        boosted = film;
        film.playbackRate = Math.max(1.75, film.defaultPlaybackRate);
        buzz();
        el.append(make('div', { className: 'dots boost' }, `${String(film.playbackRate).replace('.', ',')}×`));
      };
      el.addEventListener('touchstart', event => {
        cancelHold();
        if (event.touches.length !== 1 || ignored(event.target)) { touchStart = null; return; }
        const t = event.touches[0];
        touchStart = { x: t.clientX, y: t.clientY, time: event.timeStamp };
        if (event.isTrusted && !(blurMedia && event.target.closest?.('.slide:not(.unblur)'))) {
          const film = t.clientX > window.innerWidth / 2 ? [...el.querySelectorAll('video')].find(v => !v.paused) : null;
          if (film) {
            holdTimer = setTimeout(() => {
              holdReady = hasThread;
              holdTimer = setTimeout(boost, 400, film);
            }, 480);
          } else if (hasThread) holdTimer = setTimeout(openHeld, 480);
        }
      }, { passive: true });
      el.addEventListener('touchmove', event => {
        if (!touchStart || event.touches.length !== 1) { cancelHold(); return; }
        if (boosted) { // a finger that drifts must not move the feed
          if (event.cancelable) event.preventDefault();
          event.stopPropagation();
          return;
        }
        const t = event.touches[0];
        if (Math.hypot(t.clientX - touchStart.x, t.clientY - touchStart.y) > 12) cancelHold();
      }, { passive: false });
      el.addEventListener('touchcancel', () => { cancelHold(); touchStart = null; }, { passive: true });
      el.addEventListener('touchend', event => {
        lastTouchEnd = Date.now();
        if (holdReady && event.touches.length === 0) { openHeld(); return; }
        if (boosted) touchStart = null;
        cancelHold();
        if (!event.isTrusted || !touchStart || event.touches.length !== 0 || event.changedTouches.length !== 1) return;
        const start = touchStart;
        touchStart = null;
        if (ignored(event.target)) return;
        if (blurMedia && event.target.closest?.('.slide:not(.unblur)')) return;
        const t = event.changedTouches[0];
        if (Math.hypot(t.clientX - start.x, t.clientY - start.y) > 24 || event.timeStamp - start.time > 350) return;
        const now = event.timeStamp;
        if (lastTap && now - lastTap.time < 320 && Math.hypot(t.clientX - lastTap.x, t.clientY - lastTap.y) < 48) {
          lastTap = null;
          lastTouchToggle = Date.now();
          swallowClick = true;
          toggleFavorite(t.clientX, t.clientY);
        } else {
          lastTap = { time: now, x: t.clientX, y: t.clientY };
        }
      }, { passive: true });
      el.addEventListener('dblclick', event => {
        // Touch double-taps are handled by touchend; ignore WebView's stray dblclick after touch (e.g. boost release + pause tap).
        if (!event.isTrusted || Date.now() - lastTouchEnd < 700 || Date.now() - lastTouchToggle < 450 || ignored(event.target)) return;
        if (blurMedia && event.target.closest?.('.slide:not(.unblur)')) return;
        toggleFavorite(event.clientX, event.clientY);
      });
    }
    el.append(rail);
    return el;
  }

  function makeFeed(hooks = {}) {
    const el = make('div', { className: 'feed' });
    const VIRTUAL_RADIUS = 12;
    const slots = [];
    const hydrated = new Set();
    const makePlaceholder = () => {
      const slot = make('article', { className: 'card card-slot' });
      slot.dataset.virtual = '1';
      return slot;
    };
    const loadMedia = target => {
      const { src, thumb } = target.dataset;
      if (thumb && target.tagName === 'VIDEO') target.poster = thumb;
      else if (thumb && !target.getAttribute('src')) target.style.backgroundImage = `url(${JSON.stringify(thumb)})`;
      if (!target.getAttribute('src') && src) {
        target._clearProblem?.();
        target.src = src;
      }
    };
    const unloadMedia = target => {
      target._clearProblem?.();
      target.style.backgroundImage = '';
      if (target.getAttribute('src')) {
        target.removeAttribute('src');
        if (target.tagName === 'VIDEO') target.load();
      }
    };
    // The browser's own snap animation is slow and its speed cannot be set, so vertical swipes are moved from here.
    const GLIDE_MS = 180;
    const cardHeight = () => el.firstElementChild?.getBoundingClientRect().height || el.clientHeight;
    let glideFrame = 0;
    let glideTo = 0;
    let swipe = null; // the finger on the screen: { x, y, time, top, start, own, moves }
    // Pulling the first post down reloads. A quick flick does not, so racing back to the top cannot lose the feed.
    const pulled = (move, y) => (hooks.onPull && move.own && move.start === 0 && move.top < 2 ? y - move.y : 0);
    const pullReady = (move, y, now) => pulled(move, y) > 100 && now - move.time > 300;
    const stopGlide = () => {
      cancelAnimationFrame(glideFrame);
      glideFrame = 0;
    };
    const prefersReducedMotion = () => Boolean(matchMedia?.('(prefers-reduced-motion: reduce)').matches);
    const glide = index => {
      stopGlide();
      glideTo = index;
      if (prefersReducedMotion()) {
        el.style.scrollSnapType = '';
        el.scrollTop = index * cardHeight();
        return;
      }
      const from = el.scrollTop;
      const started = performance.now();
      el.style.scrollSnapType = 'none';
      const step = now => {
        const part = Math.min(1, Math.max(0, now - started) / GLIDE_MS);
        el.scrollTop = from + (index * cardHeight() - from) * (1 - (1 - part) ** 3);
        if (part < 1) glideFrame = requestAnimationFrame(step);
        else {
          glideFrame = 0;
          el.style.scrollSnapType = '';
        }
      };
      glideFrame = requestAnimationFrame(step);
    };
    // A hold opens the thread under a finger that is still down; the rest of its movement must not move the feed behind it.
    const covered = () => {
      const layers = root.querySelectorAll('.layer');
      return layers.length > 0 && !layers[layers.length - 1].contains(el);
    };
    // Unfolded text scrolls by itself until it reaches its end.
    const innerScrolls = (node, dy) => {
      for (let n = node; n && n !== el; n = n.parentElement) {
        if (n.scrollHeight > n.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(n).overflowY)
          && (dy < 0 ? n.scrollTop + n.clientHeight < n.scrollHeight - 1 : n.scrollTop > 0)) return true;
      }
      return false;
    };
    el.addEventListener('touchstart', event => {
      if (event.target.closest?.('.scrub')) return;
      if (event.touches.length > 1) { // a second finger zooms, so the feed goes straight to a post
        if (swipe?.own || glideFrame) {
          stopGlide();
          el.scrollTop = Math.round(el.scrollTop / cardHeight()) * cardHeight();
          el.style.scrollSnapType = '';
        }
        swipe = null;
        hooks.onPullHint?.('');
        return;
      }
      const { clientX: x, clientY: y } = event.touches[0];
      swipe = { x, y, time: event.timeStamp, top: 0, start: 0, own: false, moves: [] };
    }, { passive: true, capture: true }); // before pinchZoom measures the picture
    el.addEventListener('touchmove', event => {
      if (covered()) {
        if (event.cancelable) event.preventDefault();
        if (swipe?.own) glide(swipe.start);
        swipe = null;
        return;
      }
      if (!swipe || event.touches.length !== 1) return;
      const { clientX: x, clientY: y } = event.touches[0];
      if (!swipe.own) {
        const dx = x - swipe.x;
        const dy = y - swipe.y;
        if (!dx && !dy) return;
        if (event.target.closest?.('.scrub') || !event.cancelable || Math.abs(dx) > Math.abs(dy) || innerScrolls(event.target, dy)) {
          swipe = null; // the browser handles this one
          return;
        }
        // A swipe during the animation counts from the post it was heading to.
        swipe.start = glideFrame ? glideTo : Math.round(el.scrollTop / cardHeight());
        stopGlide();
        Object.assign(swipe, { own: true, y, top: el.scrollTop });
        el.style.scrollSnapType = 'none';
      }
      if (event.cancelable) event.preventDefault();
      el.scrollTop = swipe.top + swipe.y - y;
      hooks.onPullHint?.(pullReady(swipe, y, event.timeStamp) ? 'Puść, aby odświeżyć' : pulled(swipe, y) > 20 ? 'Pociągnij, aby odświeżyć' : '');
      swipe.moves = [...swipe.moves.filter(move => event.timeStamp - move.time < 100), { time: event.timeStamp, y }];
    }, { passive: false });
    const release = event => {
      const done = swipe;
      swipe = null;
      if (!done?.own) return;
      hooks.onPullHint?.('');
      const [first, last] = [done.moves[0], done.moves[done.moves.length - 1]];
      const still = last === first || event.timeStamp - last.time > 100; // the finger stopped before it was lifted
      const speed = still ? 0 : (first.y - last.y) / Math.max(1, last.time - first.time); // px per ms, up to the next post
      const at = el.scrollTop / cardHeight();
      const flick = event.type === 'touchend' && Math.abs(speed) > 0.3;
      const forward = Math.sign(speed);
      // A flick back towards where the finger started only undoes the drag.
      const wanted = !flick ? Math.round(at) : done.start + (forward === Math.sign(done.y - last.y) ? forward : 0);
      if (event.type === 'touchend' && pullReady(done, last.y, event.timeStamp)) {
        el.style.scrollSnapType = '';
        hooks.onPull();
        return;
      }
      // One swipe moves by one post at most.
      glide(Math.max(0, done.start - 1, Math.min(wanted, done.start + 1, el.children.length - 1)));
    };
    el.addEventListener('touchend', release);
    el.addEventListener('touchcancel', release);
    // Posts added during a fast swipe can leave the feed resting between two cards; finish the move.
    const settleSnap = () => {
      if (!el.clientHeight || swipe?.own || glideFrame) return;
      const index = Math.round(el.scrollTop / cardHeight());
      if (Math.abs(el.scrollTop - index * cardHeight()) > 2) glide(index);
    };
    let snapTimer;
    if ('onscrollend' in el) el.onscrollend = settleSnap;
    else el.addEventListener('scroll', () => {
      clearTimeout(snapTimer);
      snapTimer = setTimeout(settleSnap, 140);
    }, { passive: true });
    const updateCaptions = () => {
      // Measure everything first, then change it, so the browser lays the page out once.
      const cut = [...el.querySelectorAll('.caption:not(.open) .text')].map(text => [text, text.scrollHeight > text.clientHeight + 2]);
      cut.forEach(([text, isCut]) => { text.nextElementSibling.hidden = !isCut; });
    };
    const onResize = () => updateCaptions();
    window.addEventListener('resize', onResize);
    const resetZoom = () => hydrated.forEach(i => slots[i]?.zoomReset?.());
    const onVisReset = () => { if (document.hidden) resetZoom(); };
    document.addEventListener('visibilitychange', onVisReset);

    // Files load only near the screen and unload again, so long sessions stay light.
    // Carousels only load the active slide and its immediate neighbors.
    const syncCarousel = cardEl => {
      const strip = cardEl.querySelector('.media');
      if (!strip) return;
      const slides = strip.querySelectorAll('.slide > img, .slide > video');
      if (cardEl.dataset.near !== '1') {
        slides.forEach(unloadMedia);
        return;
      }
      if (slides.length <= 1) {
        slides.forEach(loadMedia);
        return;
      }
      const at = strip.clientWidth ? Math.round(strip.scrollLeft / strip.clientWidth) : 0;
      slides.forEach((m, i) => {
        if (Math.abs(i - at) <= 1) loadMedia(m);
        else unloadMedia(m);
      });
    };
    const near = new IntersectionObserver(entries => entries.forEach(({ target, isIntersecting }) => {
      if (isIntersecting) target.dataset.near = '1';
      else delete target.dataset.near;
      syncCarousel(target);
    }), { root: el, rootMargin: '100% 0px' });
    const visible = new IntersectionObserver(entries => entries.forEach(({ target, intersectionRatio }) => {
      target.dataset.visible = intersectionRatio >= 0.6 ? '1' : '';
      if (!target.dataset.visible) {
        target.pause();
        target.dataset.held = '';
      }
      playVisible();
    }), { root: el, threshold: [0, 0.6] });

    const dehydrate = i => {
      const slot = slots[i];
      if (!slot || !slot.hydrated) return;
      slot.zoomReset?.();
      slot.zoomReset = null;
      near.unobserve(slot.el);
      delete slot.el.dataset.near;
      slot.el.querySelectorAll('.slide > img, .slide > video').forEach(unloadMedia);
      slot.el.querySelectorAll('.slide > video').forEach(v => {
        visible.unobserve(v);
        v.pause();
        v.dataset.visible = '';
        v.dataset.held = '';
      });
      const placeholder = makePlaceholder();
      slot.el.replaceWith(placeholder);
      slot.el = placeholder;
      slot.hydrated = false;
      hydrated.delete(i);
    };
    const hydrate = i => {
      const slot = slots[i];
      if (!slot || slot.hydrated) return null;
      const resets = [];
      const item = card(slot.post, resets);
      slot.el.replaceWith(item);
      slot.el = item;
      slot.hydrated = true;
      slot.zoomReset = resets[0] || null;
      hydrated.add(i);
      near.observe(item);
      const strip = item.querySelector('.media.many');
      if (strip) strip.addEventListener('scroll', () => syncCarousel(item), { passive: true });
      item.querySelectorAll('.slide > video').forEach(v => visible.observe(v));
      return item;
    };
    const sync = () => {
      if (!slots.length) return;
      const h = cardHeight();
      const center = h ? Math.max(0, Math.min(Math.round(el.scrollTop / h) || 0, slots.length - 1)) : 0;
      const lo = Math.max(0, center - VIRTUAL_RADIUS);
      const hi = Math.min(slots.length - 1, center + VIRTUAL_RADIUS);
      for (const i of [...hydrated]) {
        if (i < lo || i > hi) dehydrate(i);
      }
      const fresh = [];
      for (let i = lo; i <= hi; i++) {
        const item = hydrate(i);
        if (item) fresh.push(item);
      }
      if (fresh.length) {
        // Measure everything first, then change it, so the browser lays the page out once.
        const cut = fresh.map(item => item.querySelector('.caption .text')).filter(text => text && text.scrollHeight > text.clientHeight + 2);
        cut.forEach(text => { text.nextElementSibling.hidden = false; });
      }
    };
    el.addEventListener('scroll', sync, { passive: true });
    const add = posts => {
      for (const p of posts) {
        const placeholder = makePlaceholder();
        slots.push({ post: p, el: placeholder, hydrated: false, zoomReset: null });
        el.append(placeholder);
      }
      sync();
    };
    const destroy = () => {
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onVisReset);
      el.removeEventListener('scroll', sync);
      resetZoom();
      hydrated.clear();
      slots.length = 0;
      near.disconnect();
      visible.disconnect();
      clearTimeout(snapTimer);
      stopGlide();
      el.onscrollend = null;
      el.onscroll = null;
      el.querySelectorAll('video').forEach(v => v.pause());
      el.querySelectorAll('.slide > img, .slide > video').forEach(unloadMedia); // pictures would go on downloading too
    };
    return { el, add, sync, destroy };
  }

  // ---------- Thread panel and full-screen thread media ----------

  let pendingAfterPop = null;
  let backing = false;
  let backFallback = null;
  let skipLatePop = null;

  let dialogIdSeq = 0;
  const FOCUSABLE_SELECTOR = 'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
  function getFocusable(container) {
    return [...container.querySelectorAll(FOCUSABLE_SELECTOR)].filter(el =>
      !el.hidden && !el.closest('[hidden]') && el.getAttribute('aria-hidden') !== 'true' && el.getClientRects().length > 0
    );
  }
  function focusLayer(layer) {
    if (!layer?.isConnected) return;
    const focusables = getFocusable(layer);
    const target = focusables.find(el => el.tagName !== 'INPUT') || focusables[0] || layer;
    target.focus({ preventScroll: true });
  }
  function restoreFocus(closedLayers) {
    if (!closedLayers.length) return;
    const target = closedLayers[0]._returnFocus;
    const remaining = root.querySelectorAll('.layer');
    if (remaining.length) {
      const top = remaining[remaining.length - 1];
      if (target && target.isConnected && top.contains(target) && target.getClientRects().length > 0) {
        target.focus({ preventScroll: true });
      } else {
        focusLayer(top);
      }
      return;
    }
    if (target && target.isConnected && !target.closest('[data-virtual="1"]') && target.getClientRects().length > 0) {
      target.focus({ preventScroll: true });
      return;
    }
    const feedEl = root.querySelector('.feed');
    if (feedEl && feedEl.clientHeight && feedEl.children.length) {
      const idx = Math.max(0, Math.min(Math.round(feedEl.scrollTop / feedEl.clientHeight) || 0, feedEl.children.length - 1));
      const card = feedEl.children[idx];
      if (card) {
        if (card.tabIndex < 0) card.tabIndex = -1;
        card.focus({ preventScroll: true });
        return;
      }
    }
    root.querySelector('nav button')?.focus({ preventScroll: true });
  }
  root.addEventListener('keydown', event => {
    if (event.key !== 'Tab') return;
    const layers = root.querySelectorAll('.layer');
    if (!layers.length) return;
    const top = layers[layers.length - 1];
    const focusables = getFocusable(top);
    if (!focusables.length) {
      event.preventDefault();
      top.focus({ preventScroll: true });
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = root.activeElement;
    if (event.shiftKey) {
      if (!active || active === first || !top.contains(active)) {
        event.preventDefault();
        last.focus({ preventScroll: true });
      }
    } else if (!active || active === last || !top.contains(active)) {
      event.preventDefault();
      first.focus({ preventScroll: true });
    }
  });

  // Every layer is one history entry, so Android's back button closes the top one.
  function openLayer(layer) {
    pauseAll();
    if (!root.querySelector('.layer')) current?.rememberShown?.();
    const opener = root.activeElement || (document.activeElement !== host ? document.activeElement : null);
    layer._returnFocus = opener;
    layer.setAttribute('role', 'dialog');
    layer.setAttribute('aria-modal', 'true');
    if (layer.tabIndex < 0) layer.tabIndex = -1;
    if (!layer.hasAttribute('aria-label') && !layer.hasAttribute('aria-labelledby')) {
      const heading = layer.querySelector('header strong');
      if (heading) {
        if (!heading.id) heading.id = `kara-dlg-${++dialogIdSeq}`;
        layer.setAttribute('aria-labelledby', heading.id);
      } else {
        layer.setAttribute('aria-label', 'Panel');
      }
    }
    history.pushState({ layer: root.querySelectorAll('.layer').length + 1 }, '');
    root.append(layer);
    focusLayer(layer);
    current?.save();
  }
  addEventListener('popstate', event => {
    // Every entry made here has a state. One without is a link opened again to the thread already on this page,
    // which the browser does not load by itself.
    if (!event.state && deepThreadMatch) { location.reload(); return; }
    clearTimeout(backFallback);
    backFallback = null;
    backing = false;
    if (skipLatePop) {
      skipLatePop = null;
      pauseAll();
      playVisible();
      return;
    }
    // Two quick back presses can arrive as one event, so close down to the depth of the entry reached.
    let skipSave = false;
    const closedLayers = [...root.querySelectorAll('.layer')].slice(event.state?.layer || 0);
    closedLayers.forEach(layer => {
      if (layer.skipSave?.()) skipSave = true;
      layer.abort?.abort();
      layer.cleanup?.();
      layer.remove();
    });
    const layersBeforeNext = root.querySelectorAll('.layer').length;
    const next = pendingAfterPop;
    pendingAfterPop = null;
    if (next) next();
    else if (!skipSave) current?.save();
    if (closedLayers.length && root.querySelectorAll('.layer').length <= layersBeforeNext) {
      restoreFocus(closedLayers);
    }
    pauseAll();
    playVisible();
  });
  const goBack = then => {
    const depth = root.querySelectorAll('.layer').length;
    if (depth === 0) {
      then?.();
      return;
    }
    if (then) pendingAfterPop = then;
    if (backing) return;
    backing = true;
    history.back();
    const token = {};
    backFallback = setTimeout(() => {
      if (!backing) return;
      backing = false;
      const layers = root.querySelectorAll('.layer');
      const top = layers[layers.length - 1];
      const skipSave = Boolean(top?.skipSave?.());
      const closedLayers = top ? [top] : [];
      if (top) {
        top.abort?.abort();
        top.cleanup?.();
        top.remove();
      }
      // The real back event can arrive late and would close a second panel.
      skipLatePop = token;
      setTimeout(() => { if (skipLatePop === token) skipLatePop = null; }, 1500);
      const layersBeforeNext = root.querySelectorAll('.layer').length;
      const next = pendingAfterPop;
      pendingAfterPop = null;
      if (next) next();
      else if (!skipSave) current?.save();
      if (closedLayers.length && root.querySelectorAll('.layer').length <= layersBeforeNext) {
        restoreFocus(closedLayers);
      }
      pauseAll();
      playVisible();
    }, 300);
  };

  let newestFirst = false; // the order last chosen, for the next thread opened
  // quotedId: opened from a >>quote, so go straight to that post; otherwise start at the top.
  async function openThread(post, quotedId) {
    const targetUrl = safeUrl(post.thread);
    if (!isHttpUrl(targetUrl) || !isSameOrigin(targetUrl)) return;
    const threadBoard = boardOfThread(targetUrl.href) || post.board;
    const list = make('div', { className: 'posts' }, make('div', { className: 'row' }, 'Wczytywanie wątku…'));
    const title = make('strong', {}, 'Wątek');
    const closeBtn = onclick => make('button', { className: 'close-btn', ariaLabel: 'Zamknij', onclick }, svgIcon('close', 20));
    let newest = newestFirst;
    const sort = button('', () => { newest = newestFirst = !newest; render(); }, 'sort-chip');
    let posts = [];
    let hiddenCount = 0;
    const hiddenIds = new Set();
    let inFlight = false;
    let loaded = false;
    const rows = new Map();
    const byPostId = new Map();
    function render() {
      sort.textContent = newest ? 'Najnowsze ⇅' : 'Najstarsze ⇅';
      const ordered = [...rows.values()];
      if (newest) ordered.reverse();
      if (ordered.length) replace(list, ...ordered);
      else if (loaded) replace(list, make('div', { className: 'row' }, 'Ten wątek nie ma postów albo został usunięty.'));
      list.scrollTop = 0;
    }
    render();
    let nsfwChanged = false;
    let flushed = false;
    const flush = () => {
      if (flushed || !nsfwChanged) return;
      flushed = true;
      if (!root.querySelector('.layer') && current) showBoard(isBlockedBoard(current.board) ? RANDOM : current.board);
    };
    const layer = make('div', { className: 'layer shade' },
      make('section', { className: 'sheet' }, make('header', {}, title, sort, closeBtn(() => goBack(flush))), list));
    layer.onclick = event => { if (event.target === layer) goBack(flush); };
    layer.abort = new _AbortController();
    layer.thread = { thread: targetUrl.href, id: quotedId || '' };
    layer.skipSave = () => nsfwChanged;
    layer.cleanup = () => {
      if (flushed || !nsfwChanged) return;
      setTimeout(flush, 0);
    };
    openLayer(layer);
    const disableNsfwAndLoad = () => {
      if (threadBoard === 'g') {
        gayBarChoice = '1';
        try { localStorage.karaGayBar = '1'; } catch { /* storage off */ }
      }
      nsfwMode = 'show';
      nsfwAsked = true;
      try {
        localStorage.karaNsfw = 'show';
        localStorage.karaNsfwAsked = '1';
      } catch { /* storage off */ }
      nsfwChanged = true;
      sort.hidden = false;
      load();
    };
    const load = async () => {
      if (inFlight || layer.abort.signal.aborted || !layer.isConnected) return;
      if (isBlockedBoard(threadBoard)) {
        sort.hidden = true;
        title.textContent = 'Wątek ukryty';
        const onlyGayHidden = threadBoard === 'g' && nsfwMode === 'show' && gayBarChoice !== '1';
        replace(list, make('div', { className: 'row' },
          onlyGayHidden
            ? 'Ten wątek należy do działu /g/ (Gay Bar), który jest obecnie ukryty.'
            : `Ten wątek należy do działu /${threadBoard}/, który jest ukryty w trybie bez NSFW.`,
          make('div', { className: 'tools' }, button(onlyGayHidden ? 'Pokaż dział /g/' : threadBoard === 'g' && gayBarChoice !== '1' ? 'Wyłącz tryb bez NSFW i pokaż dział /g/' : 'Wyłącz tryb bez NSFW', disableNsfwAndLoad))));
        return;
      }
      inFlight = true;
      replace(list, make('div', { className: 'row' }, 'Wczytywanie wątku…'));
      announce('Wczytywanie wątku…');
      try {
        const fetched = parsePosts(await fetchDoc(targetUrl.href, layer.abort.signal), targetUrl.href);
        if (layer.abort.signal.aborted || !layer.isConnected) return;
        const opPost = fetched.find(p => p.op) || fetched[0];
        if (opPost && isNsfwPost(opPost)) {
          sort.hidden = true;
          title.textContent = 'Wątek ukryty';
          replace(list, make('div', { className: 'row' },
            'Ten wątek został ukryty przez filtr NSFW.',
            make('div', { className: 'tools' }, button('Wyłącz tryb bez NSFW', disableNsfwAndLoad))));
          return;
        }
        sort.hidden = false;
        hiddenIds.clear();
        posts = [];
        for (const p of fetched) {
          if (isNsfwPost(p)) {
            if (p.id) hiddenIds.add(p.id);
          } else {
            posts.push(p);
          }
        }
        hiddenCount = fetched.length - posts.length;
        loaded = true;
        rows.clear();
        byPostId.clear();
        const jump = (id, url) => {
          // Post numbers repeat between boards, so a link to another thread is never looked up here.
          if (url && url !== targetUrl.href) { openThread({ id, thread: url }, id); return; }
          const row = byPostId.get(id);
          if (!row) {
            if (hiddenIds.has(id)) showNotice(`Post >>${id} został ukryty przez filtr NSFW.`);
            return;
          }
          const apply = () => {
            list.querySelector('.target')?.classList.remove('target');
            row.classList.add('target');
            row.scrollIntoView({ block: 'center' });
            requestAnimationFrame(() => row.scrollIntoView({ block: 'center' }));
          };
          const layers = root.querySelectorAll('.layer');
          if (layers[layers.length - 1] !== layer) goBack(apply); // tapped in the full-screen viewer above
          else apply();
        };
        posts.forEach((p, idx) => {
          const row = make('div', { className: 'row' }, make('div', { className: 'meta' }, `${p.time} · ${p.id}`));
          if (p.html) row.append(postText(p, jump));
          for (const [url, thumb] of p.files) {
            const tile = make('button', { className: 'thumb', onclick: () => openViewer(newest ? [...posts].reverse() : posts, p, url, jump) },
              thumb ? make('img', { loading: 'lazy', src: thumb, alt: 'Miniatura' }) : 'Plik');
            if (isVideoUrl(url)) tile.append(make('span', {}, '▶ wideo'));
            row.append(tile);
          }
          const rowKey = p.id && !rows.has(p.id) ? p.id : `${p.id || 'row'}_${idx}`;
          rows.set(rowKey, row);
          if (p.id && !byPostId.has(p.id)) byPostId.set(p.id, row);
        });
        title.textContent = hiddenCount > 0 ? `Posty: ${rows.size} · ukryto NSFW: ${hiddenCount}` : `Posty: ${rows.size}`;
        render();
        byPostId.get(post.id)?.classList.add('target');
        if (quotedId) jump(quotedId);
      } catch (error) {
        if (layer.abort.signal.aborted || !layer.isConnected) return;
        announce(`Nie udało się wczytać wątku (${error.message}).`);
        replace(list, make('div', { className: 'row' }, `Nie udało się wczytać wątku (${error.message}).`,
          // After an expired browser check only a real page load helps; /s/ then returns to the same post and thread.
          button('Spróbuj ponownie', error.status === 403 ? () => { if (current?.save()) location.replace('/s/'); else location.reload(); } : load)));
      } finally {
        inFlight = false;
      }
    };
    await load();
  }

  function openViewer(posts, start, url, jump) {
    const withMedia = posts.filter(p => p.files.size && !isNsfwPost(p)).map(p => ({ ...p, markThread: p.thread, thread: '', onRef: jump }));
    const startIdx = withMedia.findIndex(p => p.id === start.id);
    if (startIdx < 0) return;
    const viewer = makeFeed();
    const fileIdx = Math.max(0, [...start.files.keys()].indexOf(url));
    const layer = make('div', { className: 'layer' }, viewer.el, make('nav', {}, button('← Wróć do wątku', () => goBack())));
    layer.setAttribute('aria-label', 'Przeglądarka mediów');
    layer.cleanup = () => viewer.destroy();
    if (fileIdx > 0) layer.dataset.aligning = '1';
    openLayer(layer);
    viewer.add(withMedia);
    viewer.el.children[startIdx].scrollIntoView();
    viewer.sync();
    const item = viewer.el.children[startIdx];
    const media = item.querySelector('.media');
    let alignTries = 0;
    const alignSlide = () => {
      if (!layer.isConnected) return;
      if (media && media.clientWidth) {
        media.scrollLeft = fileIdx * media.clientWidth;
      } else if (++alignTries < 5) {
        requestAnimationFrame(alignSlide);
        return;
      }
      if (layer.dataset.aligning) {
        delete layer.dataset.aligning;
        playVisible();
      }
    };
    if (media && media.clientWidth) alignSlide();
    else requestAnimationFrame(alignSlide);
  }

  // ---------- Main feed ----------

  const SAVED = 'karaFeedPlace3';
  const KEEP_MS = 12 * 60 * 60 * 1000;
  // A fresh start opens random posts. Coming back after Android stopped the app, or a reload, returns to the same post.
  const returning = '@RETURNING@' === 'true' || Boolean(getSession('karaBoard'));

  function sanitizeSavedPost(raw) {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.files)) return null;
    const files = new Map();
    for (const pair of raw.files) {
      if (!Array.isArray(pair) || typeof pair[0] !== 'string') continue;
      const m = validMediaUrl(pair[0], location.href);
      if (!m) continue;
      files.set(m, typeof pair[1] === 'string' ? validThumbUrl(pair[1], location.href) : '');
    }
    const thread = typeof raw.thread === 'string' ? safeUrl(raw.thread, location.href) : null;
    const cleanThread = isHttpUrl(thread) && isSameOrigin(thread) ? thread.href.split('#')[0] : '';
    const html = typeof raw.html === 'string' ? raw.html : '';
    if (!html && !files.size) return null;
    const board = typeof raw.board === 'string' && BOARDS.includes(raw.board) ? raw.board : '';
    const nsfw = typeof raw.nsfw === 'boolean' ? raw.nsfw : Boolean(
      (html && NSFW_TEXT_RE.test(html.replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>|<[^>]*>/gi, ' ')))
      || [...files.keys()].some(u => NSFW_TEXT_RE.test(safeDecode(u)))
    );
    return {
      id: typeof raw.id === 'string' ? raw.id : '',
      op: Boolean(raw.op),
      files,
      html,
      thread: cleanThread,
      board,
      time: typeof raw.time === 'string' ? raw.time : '',
      stamp: Number.isFinite(raw.stamp) ? raw.stamp : 0,
      nsfw,
      spoiler: Boolean(raw.spoiler),
    };
  }

  // Each history entry carries its own place, so Back from a link returns to what was read before it.
  function savedPlace() {
    // Only Back: opening the same link again keeps the entry's state, but must open the link.
    const own = performance.getEntriesByType('navigation')[0]?.type === 'back_forward' && history.state?.place;
    if (!own && openedBoard) return null;
    if (!own && !returning) {
      try { localStorage.removeItem(SAVED); } catch {}
      return null;
    }
    try {
      const saved = JSON.parse(own || localStorage.getItem(SAVED));
      if (!saved || typeof saved !== 'object') return null;
      if (!isBoardName(saved.board)) return null;
      if (!Number.isFinite(saved.at) || Math.abs(Date.now() - saved.at) > KEEP_MS) return null;
      if (!Array.isArray(saved.posts) || !saved.posts.length) return null;
      const posts = saved.posts.map(sanitizeSavedPost).filter(Boolean);
      if (!posts.length) return null;
      const pages = Array.isArray(saved.pages)
        ? saved.pages.filter(p => Array.isArray(p) && Number.isInteger(p[0]) && p[0] >= 0 && typeof p[1] === 'string' && (() => {
            const u = safeUrl(p[1], location.href);
            return isHttpUrl(u) && isSameOrigin(u);
          })())
        : [];
      const page = Number.isInteger(saved.page) && saved.page >= -1 ? saved.page : -1;
      const index = Number.isInteger(saved.index) ? Math.max(0, Math.min(saved.index, posts.length - 1)) : 0;
      const rawThread = saved.thread;
      const threadUrl = rawThread && typeof rawThread.thread === 'string' ? safeUrl(rawThread.thread, location.href) : null;
      const thread = threadUrl && isHttpUrl(threadUrl) && isSameOrigin(threadUrl) && typeof rawThread.id === 'string'
        ? { thread: threadUrl.href.split('#')[0], id: rawThread.id }
        : null;
      return { at: saved.at, board: saved.board, page, pages, posts, index, thread };
    } catch { return null; }
  }

  const SEEN_KEY = 'karaSeen';
  const SEEN_LIMIT = 5000;
  const RECENT_SEEN_KEY = 'karaRecentSeen';
  const RECENT_SEEN_LIMIT = 1200;
  const compactKey = p => (p?.board && p?.id ? `${p.board}:${p.id}` : '');
  const normalizeSeenEntry = entry => {
    if (typeof entry !== 'string' || !entry) return '';
    const sep = entry.indexOf('|');
    if (sep >= 0) {
      const id = entry.slice(sep + 1);
      const u = safeUrl(entry.slice(0, sep));
      const m = u && safeDecode(u.pathname).match(/^\/([^/]+)\//);
      return m && id ? `${m[1]}:${id}` : '';
    }
    return entry.includes(':') ? entry : '';
  };
  const dedupeTail = (list, limit) => {
    const out = [];
    const seen = new Set();
    for (let i = list.length - 1; i >= 0; i--) {
      const k = list[i];
      if (!k || seen.has(k)) continue;
      seen.add(k);
      out.push(k);
      if (out.length >= limit) break;
    }
    return out.reverse();
  };
  let seenRawCache = null;
  let seenListCache = null;
  function loadSeen() {
    try {
      const raw = localStorage.getItem(SEEN_KEY);
      if (seenListCache && raw === seenRawCache) return seenListCache.slice();
      const list = JSON.parse(raw);
      seenListCache = Array.isArray(list) ? dedupeTail(list.map(normalizeSeenEntry), SEEN_LIMIT) : [];
      seenRawCache = raw;
      return seenListCache.slice();
    } catch {
      seenRawCache = null;
      seenListCache = null;
      return [];
    }
  }
  function storeSeen(list) {
    const deduped = dedupeTail(list, SEEN_LIMIT);
    const raw = JSON.stringify(deduped);
    try {
      localStorage.setItem(SEEN_KEY, raw);
      seenRawCache = raw;
      seenListCache = deduped;
    } catch { /* storage off */ }
  }
  const mediaKey = url => {
    const u = safeUrl(url);
    return u ? safeDecode(u.pathname) : '';
  };
  function loadRecentSeen() {
    try {
      const list = JSON.parse(localStorage.getItem(RECENT_SEEN_KEY));
      return Array.isArray(list) ? dedupeTail(list.filter(x => typeof x === 'string'), RECENT_SEEN_LIMIT) : [];
    } catch { return []; }
  }
  function storeRecentSeen(list) {
    try { localStorage.setItem(RECENT_SEEN_KEY, JSON.stringify(dedupeTail(list, RECENT_SEEN_LIMIT))); } catch { /* storage off */ }
  }
  function clearRecentSeen() {
    try { localStorage.removeItem(RECENT_SEEN_KEY); } catch { /* storage off */ }
  }
  function clearAllSeen() {
    seenRawCache = null;
    seenListCache = null;
    try { localStorage.removeItem(SEEN_KEY); } catch { /* storage off */ }
    clearRecentSeen();
  }

  const FEED_CACHE_LIMIT = 20;
  function readFeedCache(board) {
    for (const storageKey of ['karaFeedCache', SAVED]) {
      try {
        const saved = JSON.parse(localStorage.getItem(storageKey));
        if (saved?.board !== board || !Array.isArray(saved.posts)) continue;
        if (!Number.isFinite(saved.at) || Math.abs(Date.now() - saved.at) > KEEP_MS) continue;
        const posts = saved.posts.map(sanitizeSavedPost).filter(Boolean).slice(0, FEED_CACHE_LIMIT);
        if (posts.length) return posts;
      } catch { /* ignore broken cache */ }
    }
    return [];
  }

  let current;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { current?.save(); pauseAll(); } else playVisible();
  });

  // Page numbers and links from the site's own pager.
  function pagerLinks(doc, pageUrl, board) {
    const links = [];
    for (const a of doc.querySelectorAll('a[href]')) {
      if (a.closest(POST)) continue; // a link someone posted is not the pager
      const link = safeUrl(a.getAttribute('href'), pageUrl);
      if (!link || !isSameOrigin(link) || !isHttpUrl(link)) continue;
      const parts = safeDecode(link.pathname).match(/^\/([^/]+)\/(\d+)(?:\.html|\/)?$/);
      if (parts && parts[1] === board) links.push([+parts[2], link.href]);
    }
    return links;
  }

  // Merges newly discovered pager links into a board's known page map without replacing page 0's canonical URL.
  function mergePagerLinks(known, doc, pageUrl, board) {
    for (const [num, link] of pagerLinks(doc, pageUrl, board)) {
      if (!known.has(num)) known.set(num, link);
    }
  }

  // Weighted sampling without replacement: big boards show up more often (sqrt of pages) without drowning small ones.
  function pickWeighted(items, weightOf, count) {
    const pool = items.slice();
    const picked = [];
    while (picked.length < count && pool.length) {
      let total = 0;
      const weights = pool.map(item => {
        const w = Math.max(0.01, weightOf(item));
        total += w;
        return w;
      });
      let roll = Math.random() * total;
      let idx = pool.length - 1;
      for (let i = 0; i < weights.length; i++) {
        roll -= weights[i];
        if (roll <= 0) { idx = i; break; }
      }
      picked.push(pool.splice(idx, 1)[0]);
    }
    return picked;
  }

  // Posts that start a thread, never replies: bag/deck sampling without replacement across boards and pages.
  // Filters BEFORE slicing, tracks visited pages, discovers deep pager links, and interleaves results by board.
  function createRandomDeck(ctx) {
    const {
      passes, isDuplicate, markShown, signal, filterActive,
      boardPages = new Map(), visitedPages = new Map(), emptyBoards = new Set(),
      drainedBoards = new Set(), boardBuffer = new Map(), bufferedKeys = new Set(),
      boardStats = new Map(), recentBoards = [],
    } = ctx;

    const getVisited = board => {
      if (!visitedPages.has(board)) visitedPages.set(board, new Set());
      return visitedPages.get(board);
    };
    const inFlight = new Map(); // board -> its running fetch; a slow one can outlive the call that started it
    const bufferedBoards = () => [...boardBuffer.entries()].filter(([, list]) => list.length > 0).map(([b]) => b);

    function boardWeight(board) {
      const known = boardPages.get(board);
      const base = known ? Math.max(1, Math.sqrt(known.size)) : 2;
      const stats = boardStats.get(board);
      const hitFactor = filterActive && stats && stats.fetches >= 1
        ? (stats.hits > 0 ? 1 + 0.6 * (stats.hits / stats.fetches) : (stats.fetches >= 2 ? 0.35 : 0.7))
        : 1;
      const cooldown = recentBoards.includes(board) ? 0.15 : 1;
      return base * hitFactor * cooldown;
    }

    function drain(maxCount = 6, singleBoardCap = 3) {
      const out = [];
      let lastBoard = recentBoards[recentBoards.length - 1] || '';
      const activeBoards = () => bufferedBoards();
      while (out.length < maxCount) {
        const available = activeBoards();
        if (!available.length) break;
        if (available.length === 1 && out.length >= singleBoardCap) break;
        const fresh = available.filter(b => b !== lastBoard && !recentBoards.includes(b));
        const notLast = available.filter(b => b !== lastBoard);
        const candidates = fresh.length ? fresh : (notLast.length ? notLast : available);
        const board = candidates[Math.floor(Math.random() * candidates.length)];
        const queue = boardBuffer.get(board);
        while (queue.length) {
          const post = queue.shift();
          if (isDuplicate(post)) continue;
          markShown(post);
          out.push(post);
          lastBoard = board;
          recentBoards.push(board);
          if (recentBoards.length > 3) recentBoards.shift();
          break;
        }
        if (!queue.length) boardBuffer.delete(board);
        if (available.length === 1 && out.length >= singleBoardCap) break;
      }
      return out;
    }

    async function next() {
      const eligiblePool = () => BOARDS.filter(b => b !== '*' && !isBlockedBoard(b) && !emptyBoards.has(b) && !drainedBoards.has(b) && !inFlight.has(b) && !(boardBuffer.get(b)?.length));
      const readyCount = bufferedBoards().length;
      if (readyCount >= 2) {
        const batch = drain(6, 3);
        if (batch.length) return batch;
      }
      if (readyCount === 1 && !eligiblePool().length) {
        const batch = drain(6, 2);
        if (batch.length) return batch;
      }
      let failure = null;
      const maxRounds = filterActive ? 10 : 5;
      for (let round = 0; round < maxRounds && !signal.aborted; round++) {
        const pool = eligiblePool();
        if (!pool.length) {
          const leftover = drain(6, 3);
          if (leftover.length) return leftover;
          if (!inFlight.size) break;
          await Promise.race([...inFlight.values()].map(job => job.catch(() => {})));
          round--;
          continue;
        }
        const boards = pickWeighted(pool, boardWeight, 3);
        const visit = async board => {
          const first = new _URL(`/${board}/`, location.href).href;
          let firstDoc;
          if (!boardPages.has(board)) {
            try {
              firstDoc = await fetchDoc(first, signal, 15000);
            } catch (err) {
              if (err.status === 404 || err.status === 410) emptyBoards.add(board); // closed: do not ask again
              throw err;
            }
            const known = new Map([[0, first]]);
            mergePagerLinks(known, firstDoc, first, board);
            boardPages.set(board, known);
          }
          const known = boardPages.get(board);
          const visited = getVisited(board);
          const unvisited = [...known.values()].filter(u => !visited.has(u));
          if (!unvisited.length) { drainedBoards.add(board); return; }
          let url = unvisited[Math.floor(Math.random() * unvisited.length)];
          let doc = url === first ? firstDoc : null;
          if (!doc) {
            try {
              doc = await fetchDoc(url, signal, 15000);
            } catch (err) {
              if (err.status === 404 || err.status === 410) {
                visited.add(url);
                for (const [num, href] of [...known.entries()]) {
                  if (href === url) known.delete(num);
                }
              }
              if (!firstDoc || err.status === 401 || err.status === 403) throw err;
              url = first; // the first page is already here
              doc = firstDoc;
            }
            mergePagerLinks(known, doc, url, board);
          }
          const take = (page, pageUrl) => {
            visited.add(pageUrl);
            const allOps = parsePosts(page, pageUrl).filter(p => p.op);
            if (!allOps.length && known.size <= 1) emptyBoards.add(board);
            const seenPageMedia = new Set();
            const matching = [];
            for (const op of shuffle(allOps)) {
              if (!passes(op) || isDuplicate(op)) continue;
              const opKey = `${op.thread}|${op.id}`;
              if (bufferedKeys.has(opKey)) continue;
              const mKeys = [...op.files.keys()].map(mediaKey).filter(Boolean);
              if (mKeys.length && mKeys.every(k => seenPageMedia.has(k))) continue;
              mKeys.forEach(k => seenPageMedia.add(k));
              bufferedKeys.add(opKey);
              matching.push(op);
            }
            return matching;
          };
          let matching = take(doc, url);
          // The first page was fetched for its page links; always using it would favour the newest posts.
          if (!matching.length && firstDoc && url !== first) matching = take(firstDoc, first);
          if (![...known.values()].some(u => !visited.has(u))) drainedBoards.add(board);
          const stats = boardStats.get(board) || { fetches: 0, hits: 0 };
          stats.fetches += 1;
          if (matching.length) {
            stats.hits += 1;
            const queue = boardBuffer.get(board) || [];
            queue.push(...matching);
            boardBuffer.set(board, queue);
          }
          boardStats.set(board, stats);
        };
        const jobs = boards.map(board => {
          const job = visit(board).finally(() => inFlight.delete(board));
          inFlight.set(board, job);
          return job;
        });
        const all = Promise.allSettled(jobs);
        // Once any posts are ready, the other boards get half a second more. Slower ones stay buffered for the next call.
        // Not Promise.any, which WebViews older than Chrome 85 lack.
        let quickTimer = 0;
        const quick = new Promise(done => {
          const arm = () => { if (!quickTimer && bufferedBoards().length) quickTimer = setTimeout(done, 500); };
          arm();
          inFlight.forEach(job => job.then(arm, () => {}));
        });
        await Promise.race([all, quick]);
        clearTimeout(quickTimer);
        if (bufferedBoards().length > 0) {
          const batch = drain(6, 3);
          if (batch.length) return batch;
        }
        const results = await all;
        const reasons = results.map(r => r.reason).filter(Boolean);
        const statusErr = reasons.find(e => e.status === 403 || e.status === 401);
        if (statusErr) throw statusErr; // stop hammering when terms/browser check expired
        const real = reasons.filter(e => e.status !== 404 && e.status !== 410); // a closed board or a page that is gone is no failure
        failure = real.find(e => e.status) || failure || real[0] || null;
        if (reasons.length === boards.length && !reasons.some(e => e.status)) break; // no answer at all: other boards are on the same server
      }
      if (failure) throw failure;
      const more = eligiblePool().length > 0 || inFlight.size > 0; // stopped by maxRounds, with pages still unread
      throw Object.assign(new Error('brak postów'), { code: 'no_posts', more });
    }

    return { next };
  }

  function openSheet(title, list) {
    const layer = make('div', { className: 'layer shade' }, make('section', { className: 'sheet' },
      make('header', {}, make('strong', {}, title), make('button', { className: 'close-btn', ariaLabel: 'Zamknij', onclick: () => goBack() }, svgIcon('close', 20))), list));
    layer.onclick = event => { if (event.target === layer) goBack(); };
    openLayer(layer);
  }

  function openBoardList(board) {
    const pick = name => goBack(() => showBoard(name));
    const row = (name, code, title, isRandom = false) => {
      const badge = make('span', { className: 'board-pill' }, isRandom ? svgIcon('shuffle', 14) : code);
      const el = make('button', { className: 'board', onclick: () => pick(name) },
        badge, make('span', {}, title));
      el.dataset.search = (isRandom ? 'losowe posty' : `${code} ${title}`).toLowerCase(); // not the note about hidden boards
      if (name === board) el.setAttribute('aria-current', 'page');
      return el;
    };
    const list = make('div', { className: 'posts' });
    const find = make('input', {
      className: 'find',
      type: 'search',
      placeholder: 'Szukaj działu',
      autocomplete: 'off',
      spellcheck: false,
    });
    find.setAttribute('enterkeyhint', 'search');
    const none = make('div', { className: 'row', hidden: true }, 'Brak pasujących działów.');
    find.addEventListener('input', () => {
      const q = find.value.trim().toLowerCase();
      for (const el of list.querySelectorAll('.board')) {
        el.hidden = Boolean(q) && !el.dataset.search.includes(q);
      }
      none.hidden = Boolean(list.querySelector('.board:not([hidden])'));
      for (const heading of list.querySelectorAll('h3')) {
        let any = false;
        for (let n = heading.nextElementSibling; n && n.tagName !== 'H3'; n = n.nextElementSibling) {
          if (n.classList.contains('board') && !n.hidden) any = true;
        }
        heading.hidden = Boolean(q) && !any;
      }
    });
    list.append(find, none, row(RANDOM, '', nsfwMode !== 'show' ? 'Losowe posty (bez ukrytych NSFW)' : (gayBarChoice !== '1' ? 'Losowe posty (bez /g/)' : 'Losowe posty ze wszystkich działów'), true));
    for (const [group, boards] of Object.entries(GROUPS)) {
      const visibleBoards = Object.entries(boards).filter(([name]) => !isBlockedBoard(name));
      if (!visibleBoards.length) continue;
      list.append(make('h3', {}, group), ...visibleBoards.map(([name, title]) => row(name, `/${name}/`, title)));
    }
    openSheet('Działy', list);
  }

  function openPreferencesPrompt(board) {
    const titleEl = make('strong', {}, '');
    const stepEl = make('span', { className: 'prompt-step' }, '');
    const bodyEl = make('div', { className: 'posts' });
    const header = make('header', { className: 'prompt-head' }, titleEl, stepEl);
    const layer = make('div', { className: 'layer shade' },
      make('section', { className: 'sheet' }, header, bodyEl));
    const choiceCard = (label, desc, onclick, primary = false) =>
      make('button', { className: primary ? 'choice primary' : 'choice', onclick },
        make('strong', {}, label), make('small', {}, desc));
    const totalSteps = !gayBarChoice && !nsfwAsked ? 2 : 1;
    let finished = false;
    let changedGayBar = false;
    const refreshAfter = () => {
      showBoard(isBlockedBoard(board) ? RANDOM : board);
    };
    const finish = () => {
      finished = true;
      goBack(refreshAfter);
    };
    layer.cleanup = () => {
      if (!finished && changedGayBar) {
        setTimeout(() => {
          if (!root.querySelector('.layer') && current) refreshAfter();
        }, 0);
      }
    };
    const renderNsfwStep = () => {
      titleEl.textContent = 'Ustawienia NSFW';
      stepEl.textContent = `${totalSteps}/${totalSteps}`;
      const pick = mode => {
        nsfwMode = mode;
        nsfwAsked = true;
        try {
          localStorage.karaNsfw = mode;
          localStorage.karaNsfwAsked = '1';
        } catch { /* storage off */ }
        finish();
      };
      const showDesc = gayBarChoice === '0'
        ? 'Oglądaj normalne treści NSFW, np. /s/. Dział /g/ pozostanie ukryty.'
        : 'Pokazuje wszystkie treści NSFW bez filtrowania.';
      replace(bodyEl,
        make('div', { className: 'prompt-body' },
          make('div', { className: 'prompt-desc' },
            gayBarChoice === '0'
              ? 'Jak filtrować pozostałe treści NSFW? Dział /g/ (Gay Bar) pozostanie ukryty zgodnie z Twoim wyborem.'
              : 'Jak filtrować treści NSFW w feedzie, Losowe, /*/ oraz w wątkach?'),
          choiceCard('NSFW: Pokazuj', showDesc, () => pick('show')),
          choiceCard('NSFW: Ukryj', 'Blokuje działy /s/ i /g/ oraz posty i odpowiedzi oznaczone jako NSFW / 18+.', () => pick('hide')),
          choiceCard('NSFW: Maksymalny', 'Wszystko jak wyżej + ukrywa całe działy /b/, /noc/ i obrazki spoiler.', () => pick('strict')),
          make('div', { className: 'note' }, 'Filtr blokuje wybrane działy i oznaczone treści tekstowe; nie skanuje pikseli nieoznaczonych plików. Możesz to później zmienić w menu Ustawienia.')));
    };
    const renderGayBarStep = () => {
      titleEl.textContent = 'Dział /g/ (Gay Bar)';
      stepEl.textContent = `1/${totalSteps}`;
      const answer = show => {
        if (gayBarChoice !== (show ? '1' : '0')) changedGayBar = true;
        gayBarChoice = show ? '1' : '0';
        try { localStorage.karaGayBar = gayBarChoice; } catch { /* storage off */ }
        if (!nsfwAsked) renderNsfwStep();
        else finish();
      };
      replace(bodyEl,
        make('div', { className: 'prompt-body' },
          make('div', { className: 'prompt-desc' },
            'Czy chcesz widzieć treści z działu /g/ (Gay Bar) w feedzie Losowe, /*/ oraz na liście działów?'),
          choiceCard('Nie, ukryj', 'Ukrywa treści z /g/ niezależnie od ustawienia innych działów NSFW.', () => answer(false), true),
          choiceCard('Tak, pokazuj', 'Pokazuje treści z /g/ (o ile tryb NSFW na to pozwala).', () => answer(true)),
          make('div', { className: 'note' }, 'Możesz to później w każdej chwili zmienić w menu Ustawienia.')));
    };
    if (!gayBarChoice) renderGayBarStep();
    else renderNsfwStep();
    openLayer(layer);
  }

  function openView(board) {
    // Compared with the state at opening, so a setting changed and put back does not reload the feed.
    const settings = () => [feedFilter, nsfwMode, hideSeen, gayBarChoice].join();
    const before = settings();
    let historyCleared = false;
    const dirty = () => historyCleared || settings() !== before;
    let flushed = false;
    const scopeText = () => {
      if (board !== RANDOM) return `Tryb: /${board}/ (od najnowszych)`;
      if (nsfwMode !== 'show') return 'Tryb: Losowe (filtr NSFW włączony)';
      if (gayBarChoice !== '1') return 'Tryb: Losowe (bez /g/)';
      return 'Tryb: Losowe (wszystkie działy)';
    };
    const scopeHeading = make('h3', {}, scopeText());

    const makeSeg = (items, currentValue, onPick, useAriaCurrent = false) => {
      const thumb = make('div', { className: 'seg-thumb' });
      const seg = make('div', { className: 'seg' }, thumb);
      seg.setAttribute('role', 'radiogroup');
      thumb.style.width = `calc((100% - 6px) / ${items.length})`;
      const btns = items.map(([value, label], idx) => {
        const btn = make('button', { type: 'button', onclick: () => { set(value); onPick(value); } }, label);
        btn.setAttribute('role', 'radio');
        seg.append(btn);
        return [value, btn, idx];
      });
      const set = value => {
        for (const [val, btn, idx] of btns) {
          const active = val === value;
          btn.setAttribute('aria-checked', active ? 'true' : 'false');
          if (useAriaCurrent) {
            if (active) btn.setAttribute('aria-current', 'page');
            else btn.removeAttribute('aria-current');
          }
          if (active) thumb.style.transform = `translateX(${idx * 100}%)`;
        }
      };
      set(currentValue);
      return seg;
    };

    const makeSwitchRow = (label, subText, checked, onToggle) => {
      const sub = make('small', {}, subText || '');
      if (!subText) sub.hidden = true;
      const row = make('button', { type: 'button', className: 'opt-row' },
        make('span', { className: 'opt-label' }, make('strong', {}, label), sub),
        make('span', { className: 'switch' }));
      row.setAttribute('role', 'switch');
      row.setAttribute('aria-checked', checked ? 'true' : 'false');
      row.onclick = () => onToggle(row, sub);
      return row;
    };

    const filterSeg = makeSeg(
      [['all', 'Wszystko'], ['image', 'Obrazki'], ['video', 'Wideo'], ['text', 'Tekst']],
      feedFilter,
      name => {
        feedFilter = name;
        try { localStorage.karaFilter = name; } catch { /* storage off */ }
      },
      true,
    );

    const nsfwDescriptions = {
      show: 'Pokazuje wszystkie treści NSFW, np. dział /s/.',
      hide: 'Ukrywa /s/, /g/ oraz posty i odpowiedzi oznaczone jako 18+ / NSFW.',
      strict: 'Jak wyżej + ukrywa całe działy /b/, /noc/ i obrazki spoiler.',
    };
    const nsfwDesc = make('div', { className: 'seg-desc' }, nsfwDescriptions[nsfwMode]);
    const syncGayRow = () => {
      const locked = nsfwMode !== 'show';
      gayRow.setAttribute('aria-checked', !locked && gayBarChoice === '1' ? 'true' : 'false');
      gayRow.setAttribute('aria-disabled', locked ? 'true' : 'false');
      gaySub.hidden = !locked;
      gaySub.textContent = locked ? 'Ukryty przez filtr NSFW (ustaw „Brak”, aby włączyć)' : '';
    };
    const nsfwSeg = makeSeg(
      [['show', 'Brak'], ['hide', 'Ukryj'], ['strict', 'Maks']],
      nsfwMode,
      mode => {
        nsfwMode = mode;
        nsfwAsked = true;
        try {
          localStorage.karaNsfw = mode;
          localStorage.karaNsfwAsked = '1';
        } catch { /* storage off */ }
        nsfwDesc.textContent = nsfwDescriptions[mode];
        scopeHeading.textContent = scopeText();
        syncGayRow();
      },
    );

    const seenRow = makeSwitchRow('Ukryj obejrzane', 'Pomija obejrzane wątki (także z nowymi odpowiedziami)', hideSeen, row => {
      hideSeen = !hideSeen;
      try { localStorage.karaHideSeen = hideSeen ? '1' : '0'; } catch { /* storage off */ }
      row.setAttribute('aria-checked', hideSeen ? 'true' : 'false');
    });

    const seenCount = () => new Set([...loadSeen(), ...loadRecentSeen()]).size;
    const clearSeenRow = make('button', { type: 'button', className: 'action-row' },
      make('span', { className: 'opt-label' },
        make('strong', {}, 'Wyczyść historię obejrzanych'),
        make('small', {}, `Zapamiętano: ${seenCount()}`)),
      make('span', { className: 'chev' }, '›'));
    const clearConfirmEl = make('div', { className: 'clear-confirm', hidden: true });
    const closeClearConfirm = () => {
      clearConfirmEl.hidden = true;
      clearSeenRow.hidden = false;
      clearSeenRow.focus({ preventScroll: true });
    };
    const clearConfirmYes = make('button', {
      type: 'button',
      className: 'danger',
      onclick: () => {
        clearAllSeen();
        current?.clearSeenMemory?.();
        historyCleared = true;
        clearSeenRow.querySelector('small').textContent = 'Zapamiętano: 0';
        closeClearConfirm();
        showNotice('Wyczyszczono historię obejrzanych');
      },
    }, 'Wyczyść');
    const clearConfirmNo = make('button', {
      type: 'button',
      onclick: closeClearConfirm,
    }, 'Anuluj');
    clearConfirmEl.append(
      make('span', {}, 'Wyczyścić całą historię obejrzanych?'),
      make('div', { className: 'clear-confirm-btns' }, clearConfirmYes, clearConfirmNo),
    );
    clearSeenRow.onclick = () => {
      clearSeenRow.hidden = true;
      clearConfirmEl.hidden = false;
      clearConfirmNo.focus({ preventScroll: true });
    };

    const gayRow = makeSwitchRow('Dział /g/ (Gay Bar)', '', gayBarChoice === '1', () => {
      if (nsfwMode !== 'show') {
        showNotice('Aby pokazać /g/, ustaw Filtr NSFW na „Brak”.');
        return;
      }
      gayBarChoice = gayBarChoice === '1' ? '0' : '1';
      try { localStorage.karaGayBar = gayBarChoice; } catch { /* storage off */ }
      scopeHeading.textContent = scopeText();
      syncGayRow();
    });
    const gaySub = gayRow.querySelector('small');
    syncGayRow();

    const blurRow = makeSwitchRow('Rozmywaj multimedia', 'Odsłania obrazek lub wideo dopiero po tapnięciu', blurMedia, row => {
      blurMedia = !blurMedia;
      try { localStorage.karaBlurMedia = blurMedia ? '1' : '0'; } catch { /* storage off */ }
      syncBlur();
      if (blurMedia) pauseAll();
      row.setAttribute('aria-checked', blurMedia ? 'true' : 'false');
    });

    const THEME_DESC = {
      auto: 'Roach jasny lub ciemny — zależnie od motywu telefonu',
      roach: 'Roach (jasny)',
      'roach-dark': 'Roach (ciemny z tym samym tłem)',
      stars: 'Dodatkowy motyw Stars',
    };
    const themeDesc = make('div', { className: 'seg-desc' }, THEME_DESC[themeMode]);
    const themeSeg = makeSeg([['auto', 'Auto'], ['roach', 'Jasny'], ['roach-dark', 'Ciemny'], ['stars', 'Stars']], themeMode, name => {
      themeMode = name;
      themeDesc.textContent = THEME_DESC[name];
      try { localStorage.karaTheme = name; } catch { /* storage off */ }
      syncTheme();
    });

    const makeAction = (label, onclick) =>
      make('button', { type: 'button', className: 'action-row', onclick },
        make('span', {}, label), make('span', { className: 'chev' }, '›'));

    const body = make('div', { className: 'posts' },
      make('div', { className: 'view-body' },
        scopeHeading,
        make('div', { className: 'view-pad' }, filterSeg),
        seenRow,
        clearSeenRow,
        clearConfirmEl,
        make('h3', {}, 'Ochrona NSFW'),
        make('div', { className: 'view-pad' }, nsfwSeg, nsfwDesc),
        gayRow,
        blurRow,
        make('div', { className: 'note' }, 'Filtr blokuje wybrane działy i oznaczone treści tekstowe; nie skanuje pikseli nieoznaczonych plików. Do pełnej osłony włącz rozmywanie.'),
        make('h3', {}, 'Motyw'),
        make('div', { className: 'view-pad' }, themeSeg, themeDesc),
        hostReady ? make('div', { className: 'view-sep' }) : '',
        hostReady ? makeAction('Otwieraj linki karachan.org w tej aplikacji', event => {
          if (event.isTrusted) _host.openLinkSettings(SAVE_TOKEN);
        }) : '',
        hostReady && _host.checkUpdates ? makeAction('Sprawdź aktualizacje', event => {
          if (event.isTrusted) _host.checkUpdates(SAVE_TOKEN);
        }) : ''));

    const flush = () => {
      if (flushed || !dirty()) return;
      flushed = true;
      if (!root.querySelector('.layer') && current) showBoard(isBlockedBoard(board) ? RANDOM : board);
    };
    const layer = make('div', { className: 'layer shade' }, make('section', { className: 'sheet' },
      make('header', {}, make('strong', {}, 'Ustawienia'), make('button', { className: 'close-btn', ariaLabel: 'Zamknij', onclick: () => goBack(flush) }, svgIcon('close', 20))), body));
    layer.onclick = event => { if (event.target === layer) goBack(flush); };
    layer.skipSave = dirty;
    layer.cleanup = () => {
      if (flushed || !dirty()) return;
      setTimeout(flush, 0);
    };
    openLayer(layer);
  }

  function openBooks() {
    const titleEl = make('strong', {}, 'Ulubione');
    const list = make('div', { className: 'posts' });
    let activeConfirm = null;
    const closeConfirm = () => {
      if (!activeConfirm) return;
      activeConfirm.card.classList.remove('confirm');
      activeConfirm.bar.remove();
      activeConfirm = null;
    };
    const render = () => {
      activeConfirm = null;
      const books = loadBooks();
      // Entries from before 2.34 have no nsfw flag, only the start of their text.
      const visibleBooks = books.filter(item => !isNsfwPost({ ...item, nsfw: item.nsfw || NSFW_TEXT_RE.test(item.title || '') }));
      const hiddenBooks = books.length - visibleBooks.length;
      const hiddenKind = nsfwMode === 'show' ? 'z /g/' : 'NSFW';
      titleEl.textContent = visibleBooks.length ? `Ulubione (${visibleBooks.length})` : 'Ulubione';
      const nodes = [];
      if (!visibleBooks.length) {
        nodes.push(make('div', { className: 'row' },
          hiddenBooks > 0 ? `Brak widocznych zakładek (ukryto ${hiddenKind}: ${hiddenBooks}).` : 'Brak ulubionych. Kliknij dwa razy na posta, aby go dodać.'));
      } else {
        if (hiddenBooks > 0) nodes.push(make('div', { className: 'note' }, `Ukryto zakładek ${hiddenKind}: ${hiddenBooks}`));
        nodes.push(make('div', { className: 'fav-hint' }, 'Przytrzymaj wpis, aby usunąć z ulubionych'));
        const wrap = make('div', { className: 'fav-list' });
        for (const item of visibleBooks) {
          const boardLabel = item.board ? `/${item.board}/` : '★';
          const textLabel = item.title || item.id || 'Wątek';
          const cardEl = make('div', { className: 'fav-card' });
          let pressTimer = 0;
          let pressStart = null;
          let longPressed = false;
          const openConfirm = () => {
            if (activeConfirm?.card === cardEl) return;
            closeConfirm();
            buzz();
            const delBtn = make('button', {
              type: 'button',
              className: 'fav-del',
              onclick: () => {
                const updated = loadBooks().filter(b => !(b.thread === item.thread && b.id === item.id));
                if (!storeBooks(updated)) {
                  showNotice('Brak miejsca w pamięci — nie usunięto wpisu');
                  return;
                }
                const key = `${item.thread}|${item.id}`;
                root.querySelectorAll('.card').forEach(c => { if (c.dataset.favKey === key) delete c.dataset.fav; });
                showNotice('Usunięto z ulubionych');
                render();
              },
            }, svgIcon('trash', 16), 'Usuń');
            const cancelBtn = make('button', {
              type: 'button',
              className: 'fav-cancel',
              onclick: () => closeConfirm(),
            }, 'Anuluj');
            const bar = make('div', { className: 'fav-actions' }, delBtn, cancelBtn);
            cardEl.classList.add('confirm');
            cardEl.append(bar);
            activeConfirm = { card: cardEl, bar };
          };
          const mainBtn = make('button', {
            type: 'button',
            className: 'fav-main',
            onclick: () => {
              if (longPressed) { longPressed = false; return; }
              if (activeConfirm?.card === cardEl) { closeConfirm(); return; }
              goBack(() => openThread({ id: item.id, thread: item.thread, board: item.board }, item.id));
            },
          },
          make('div', { className: 'fav-top' },
            make('span', { className: 'board-pill' }, boardLabel),
            make('span', { className: 'chev' }, '›')),
          make('div', { className: 'fav-title' }, textLabel));
          const cancelTimer = () => { clearTimeout(pressTimer); pressTimer = 0; pressStart = null; };
          mainBtn.addEventListener('touchstart', event => {
            if (event.touches.length !== 1) { cancelTimer(); return; }
            const t = event.touches[0];
            pressStart = { x: t.clientX, y: t.clientY };
            longPressed = false;
            clearTimeout(pressTimer);
            pressTimer = setTimeout(() => {
              pressTimer = 0;
              longPressed = true;
              openConfirm();
            }, 480);
          }, { passive: true });
          mainBtn.addEventListener('touchmove', event => {
            if (!pressStart || !event.touches.length) return;
            const t = event.touches[0];
            if (Math.hypot(t.clientX - pressStart.x, t.clientY - pressStart.y) > 10) cancelTimer();
          }, { passive: true });
          mainBtn.addEventListener('touchend', cancelTimer, { passive: true });
          mainBtn.addEventListener('touchcancel', cancelTimer, { passive: true });
          mainBtn.addEventListener('contextmenu', event => {
            event.preventDefault();
            openConfirm();
          });
          cardEl.append(mainBtn);
          wrap.append(cardEl);
        }
        nodes.push(wrap);
      }
      replace(list, ...nodes);
    };
    render();
    const layer = make('div', { className: 'layer shade' }, make('section', { className: 'sheet' },
      make('header', {}, titleEl, make('button', { className: 'close-btn', ariaLabel: 'Zamknij', onclick: () => goBack() }, svgIcon('close', 20))), list));
    layer.onclick = event => { if (event.target === layer) goBack(); };
    openLayer(layer);
  }

  // readyDoc is the already loaded page number startPage of the board.
  function showBoard(board, readyDoc, saved, startPage = 0, ignoreHistory = false) {
    if (!isBoardName(board)) board = RANDOM;
    // Random mode has no page of its own; /s/ is the page the app starts on.
    const base = new _URL(board === RANDOM ? '/s/' : `/${board}/`, location.href).href;
    current?.abort.abort();
    current?.destroy();
    const pullHint = make('div', { className: 'pill', hidden: true });
    const feed = makeFeed({
      onPull: () => showBoard(board),
      onPullHint: hint => { pullHint.hidden = !hint; pullHint.textContent = hint; },
    });
    const pages = new Map(saved && saved.pages.length ? saved.pages : [[startPage, startPage ? new _URL(`${startPage}.html`, base).href : base]]);
    const key = p => `${p.thread}|${p.id}`;
    const shown = [];
    const seen = new Set(saved?.posts.map(key));
    const seenMedia = new Set();
    for (const p of saved?.posts || []) {
      for (const u of p.files.keys()) {
        const mk = mediaKey(u);
        if (mk) seenMedia.add(mk);
      }
    }
    const recentSeenList = board === RANDOM ? loadRecentSeen() : [];
    const recentSeenSet = new Set(recentSeenList);
    const historyActive = hideSeen && !ignoreHistory;
    const historySet = new Set(historyActive ? loadSeen() : []);
    const rememberedKeys = new Set();
    let seenCleared = false;
    let hiddenBySeen = 0;
    const currentIndex = () => Math.max(0, Math.min(Math.round(feed.el.scrollTop / feed.el.clientHeight) || 0, shown.length - 1));
    const state = current = {
      board,
      page: saved ? saved.page : startPage - 1,
      save,
      rememberShown: () => {
        if (current === state && shown.length && feed.el.clientHeight) rememberShown(currentIndex());
      },
      destroy: feed.destroy,
      abort: new _AbortController(),
      clearSeenMemory: () => {
        seenCleared = true;
        recentSeenList.length = 0;
        recentSeenSet.clear();
        historySet.clear();
        rememberedKeys.clear();
      },
    };
    const isDuplicate = p => {
      if (seen.has(key(p))) return true;
      const ck = compactKey(p);
      if (historyActive && ck && historySet.has(ck)) {
        seen.add(key(p));
        hiddenBySeen++;
        return true;
      }
      if (board === RANDOM) {
        if (ck && recentSeenSet.has(ck)) return true;
        const mKeys = [...p.files.keys()].map(mediaKey).filter(Boolean);
        if (mKeys.length && mKeys.every(k => seenMedia.has(k))) return true;
      }
      return false;
    };
    const markShown = p => {
      seen.add(key(p));
      for (const u of p.files.keys()) {
        const mk = mediaKey(u);
        if (mk) seenMedia.add(mk);
      }
    };
    const rememberShown = index => {
      if (seenCleared || !shown.length || root.querySelector('.layer')) return;
      const fresh = [];
      for (let i = 0; i <= index && i < shown.length; i++) {
        const ck = compactKey(shown[i]);
        if (!ck || rememberedKeys.has(ck)) continue;
        rememberedKeys.add(ck);
        fresh.push(ck);
      }
      if (!fresh.length) return;
      const seenList = loadSeen();
      seenList.push(...fresh);
      storeSeen(seenList);
      if (board === RANDOM) {
        for (const ck of fresh) {
          if (recentSeenSet.has(ck)) {
            const pos = recentSeenList.indexOf(ck);
            if (pos >= 0) recentSeenList.splice(pos, 1);
          } else {
            recentSeenSet.add(ck);
          }
          recentSeenList.push(ck);
        }
        storeRecentSeen(recentSeenList);
      }
    };
    let status = make('div', { className: 'card' });
    const say = (text, label, action) => replace(status, message(text, button(label, action, 'primary')));
    let loading = false;
    let observerPaused = false;

    // Android can stop the app in the background, so the place is stored rather than only kept in memory.
    function save() {
      if (current !== state || !shown.length || !feed.el.clientHeight) return false;
      const index = currentIndex();
      // Record actually viewed cards outside write(), so a quota error on SAVED never drops history.
      rememberShown(index);
      // Cap both post count and serialized size, stepping down on quota errors instead of deleting SAVED.
      const SAVED_MAX_CHARS = 512 * 1024;
      const SAVED_LADDER = [
        [50, 80, 0],
        [10, 40, 0],
        [0, 10, 0],
        [0, 0, 0],
        [0, 0, 4000],
      ];
      const thread = [...root.querySelectorAll('.layer')].reverse().find(layer => layer.thread)?.thread;
      let cacheCleared = false;
      let wrote = '';
      let bestPlace = '';
      for (let step = 0; step < SAVED_LADDER.length; step++) {
        const [before, after, maxHtml] = SAVED_LADDER[step];
        const from = Math.max(0, index - before);
        const to = Math.min(shown.length, index + 1 + after);
        const posts = shown.slice(from, to).map(p => ({
          ...p,
          html: maxHtml && p.html.length > maxHtml ? p.html.slice(0, maxHtml) : p.html,
          files: [...p.files],
        }));
        const place = JSON.stringify({ at: Date.now(), board, page: state.page, pages: [...pages], posts, index: index - from, thread });
        if (place.length > SAVED_MAX_CHARS && step < SAVED_LADDER.length - 1) continue;
        if (!bestPlace) bestPlace = place;
        try {
          localStorage.setItem(SAVED, place);
          wrote = place;
          break;
        } catch {
          if (!cacheCleared) {
            cacheCleared = true;
            // Give SAVED priority over the offline cache before shrinking the saved window.
            try { localStorage.removeItem('karaFeedCache'); } catch { /* storage off */ }
            try {
              localStorage.setItem(SAVED, place);
              wrote = place;
              break;
            } catch { /* fall through to smaller window */ }
          }
        }
      }
      if (wrote || bestPlace) {
        try { history.replaceState({ ...history.state, place: wrote || bestPlace }, ''); } catch { /* too large or too often */ }
      }
      if (!wrote) return false;
      if (!cacheCleared) {
        try {
          const cachePosts = shown.slice(index, index + FEED_CACHE_LIMIT).map(p => ({ ...p, files: [...p.files] }));
          localStorage.setItem('karaFeedCache', JSON.stringify({ at: Date.now(), board, posts: cachePosts }));
        } catch { /* storage off */ }
      }
      return true;
    }

    function addPosts(posts) {
      setSession('karaBoard', board);
      const top = feed.el.scrollTop;
      const waiting = top > status.offsetTop - feed.el.clientHeight;
      // Scroll snapping sticks to the card on screen. Reusing the loading card would drag the reader to the new end,
      // which loads another page, and so on to the last one. A new card and a fixed position prevent that.
      more.unobserve(status);
      status.remove();
      status = make('div', { className: 'card' });
      feed.add(posts);
      feed.el.append(status);
      shown.push(...posts);
      if (waiting) { feed.el.scrollTop = top; feed.sync(); }
      if (!observerPaused) more.observe(status);
    }

    const passes = p => {
      if (isNsfwPost(p)) return false;
      if (feedFilter === 'image') return [...p.files.keys()].some(u => !isVideoUrl(u));
      if (feedFilter === 'video') return [...p.files.keys()].some(isVideoUrl);
      if (feedFilter === 'text') return p.files.size === 0;
      return true;
    };
    const unseen = posts => posts.filter(p => {
      if (!passes(p)) return false;
      const k = key(p);
      if (seen.has(k)) return false;
      if (historyActive) {
        const ck = compactKey(p);
        if (ck && historySet.has(ck)) {
          seen.add(k);
          hiddenBySeen++;
          return false;
        }
      }
      seen.add(k);
      return true;
    });
    const randomDeck = board === RANDOM ? createRandomDeck({
      passes, isDuplicate, markShown, signal: state.abort.signal, filterActive: feedFilter !== 'all' || nsfwMode !== 'show' || historyActive,
    }) : null;
    const resetRandom = () => { clearRecentSeen(); showBoard(RANDOM, undefined, undefined, 0, true); };

    async function loadMore() {
      if (loading || current !== state) return;
      if (observerPaused) {
        observerPaused = false;
        more.observe(status);
      }
      loading = true;
      replace(status, message('Wczytywanie…'));
      if (!shown.length) announce('Wczytywanie…');
      else if (liveRegion.textContent.includes('Brak połączenia')) liveRegion.textContent = '';
      try {
        let added = 0;
        let emptyPages = 0;
        while (!added) {
          if (board === RANDOM) {
            const posts = await randomDeck.next();
            if (current !== state) return;
            added = posts.length; // never 0: the deck throws 'no_posts' instead
            addPosts(posts);
            save();
            continue;
          }
          const next = Math.min(...[...pages.keys()].filter(n => n > state.page));
          if (next === Infinity) {
            observerPaused = true;
            more.disconnect();
            if (shown.length) say('To już ostatnia strona.', 'Od najnowszych', () => showBoard(board));
            else if (hiddenBySeen > 0) replace(status, message(`Wszystko tu już widziałeś (ukryto: ${hiddenBySeen}).`,
              button('Pokaż obejrzane', () => showBoard(board, undefined, undefined, 0, true), 'primary')));
            else say('Nie ma tu żadnych postów.', 'Losowe posty', () => showBoard(RANDOM));
            return;
          }
          const url = pages.get(next);
          let doc;
          try {
            doc = readyDoc || await fetchDoc(url, state.abort.signal);
          } catch (err) {
            if ((err.status === 404 || err.status === 410) && next > 0) {
              pages.delete(next);
              state.page = next;
              continue;
            }
            throw err;
          }
          readyDoc = null;
          if (current !== state) return;
          state.page = next;
          for (const [number, link] of pagerLinks(doc, url, board)) pages.set(number, link);
          // Feeds show only posts that start a thread; replies are read in the thread panel.
          const posts = unseen(parsePosts(doc, url).filter(p => p.op)).sort((a, b) => b.stamp - a.stamp);
          added = posts.length;
          if (added) {
            addPosts(posts);
            save();
          } else if (++emptyPages >= 5) {
            observerPaused = true;
            more.disconnect();
            if (hiddenBySeen > 0 && !shown.length) {
              replace(status, message(`Wszystko tu już widziałeś (ukryto: ${hiddenBySeen}).`,
                button('Pokaż obejrzane', () => showBoard(board, undefined, undefined, 0, true), 'primary'),
                button('Wczytaj dalej', loadMore)));
            } else {
              say('Nie znaleziono nowych postów na kolejnych stronach.', 'Wczytaj dalej', loadMore);
            }
            return;
          }
        }
      } catch (error) {
        if (current !== state) return;
        observerPaused = true;
        more.disconnect();
        if (error.code === 'no_posts' && error.more) {
          replace(status, message(`Nie znaleziono jeszcze nowych postów${hiddenBySeen > 0 ? ` (ukryto obejrzane: ${hiddenBySeen})` : ''}.`,
            button('Szukaj dalej', loadMore, 'primary'),
            button('Losuj od nowa', resetRandom)));
          return;
        }
        if (error.code === 'no_posts') {
          say(hiddenBySeen > 0 ? `Wszystko tu już widziałeś (ukryto: ${hiddenBySeen}).` : 'Nie znaleziono nowych postów.', 'Losuj od nowa', resetRandom);
          return;
        }
        if (!error.status && !shown.length) {
          const cached = readFeedCache(board).filter(p => {
            if (!passes(p)) return false;
            const k = key(p);
            if (seen.has(k)) return false;
            seen.add(k);
            return true;
          });
          if (cached.length) {
            addPosts(cached);
            announce('Brak połączenia. Pokazuję ostatnio zapisane posty.');
            say('Brak połączenia. Pokazuję ostatnio zapisane posty.', 'Spróbuj ponownie', loadMore);
            return;
          }
        }
        // A 403 here usually means the browser check expired; a real page load shows it again.
        // Without a connection a page load would only replace the app with the browser's error page.
        const reload = () => {
          setSession('karaBoard', board);
          if (save()) { location.replace('/s/'); return; } // any other address would open as a link, from its first post
          try { localStorage.removeItem(SAVED); } catch {}
          location.replace(base);
        };
        const showPlainSite = () => {
          notifyFeedActive(false);
          if (document.body?.childNodes.length) { host.remove(); return; }
          setSession('karaSkipFeed', '1');
          location.reload();
        };
        if (error.status >= 500 || error.status === 401 || error.status === 403) {
          replace(status, message(error.status >= 500 ? `Serwer karachan.org zwrócił błąd (${error.message}).` : `Nie udało się wczytać postów (${error.message}).`,
            button('Wczytaj ponownie', reload, 'primary'),
            button('Pokaż zwykłą stronę', showPlainSite)));
          return;
        }
        say(error.status ? `Nie udało się wczytać postów (${error.message}).` : 'Brak połączenia z serwerem.',
          'Wczytaj ponownie', error.status ? reload : loadMore);
      } finally {
        loading = false;
      }
    }
    const more = new IntersectionObserver(entries => entries[entries.length - 1].isIntersecting && loadMore(),
      { root: feed.el, rootMargin: '300% 0px' });

    const tabs = nsfwMode === 'show' ? [RANDOM, '*', 's'] : [RANDOM, '*'];
    const tab = (name, label, action = () => showBoard(name)) => {
      const el = button(label, action);
      if (name === board) el.setAttribute('aria-current', 'page');
      return el;
    };
    feed.el.append(status);
    replace(root, feed.el, make('nav', {},
      tab(RANDOM, 'Losowe'), tab('*', '/*/'),
      ...(nsfwMode === 'show' ? [tab('s', '/s/')] : []),
      tabs.includes(board) ? button('Działy ▾', () => openBoardList(board)) : tab(board, `/${board}/ ▾`, () => openBoardList(board)),
      make('button', { ariaLabel: 'Odśwież', onclick: () => showBoard(board) }, svgIcon('refresh', 18)),
      make('button', { ariaLabel: 'Ustawienia', onclick: () => openView(board) }, svgIcon('settings', 19)),
      make('button', { ariaLabel: 'Ulubione', onclick: openBooks }, svgIcon('heart', 19))), pullHint, liveRegion);
    let settle;
    feed.el.onscroll = () => { clearTimeout(settle); settle = setTimeout(save, 500); };
    state.destroy = () => {
      clearTimeout(settle);
      more.disconnect();
      feed.destroy();
    };
    if (isBlockedBoard(board)) {
      observerPaused = true;
      more.disconnect();
      const onlyGayHidden = board === 'g' && nsfwMode === 'show' && gayBarChoice !== '1';
      const extra = nsfwMode === 'strict' && !NSFW_BOARDS.has(board) ? ' (maksymalny)' : '';
      replace(status, message(
        onlyGayHidden
          ? 'Dział /g/ (Gay Bar) jest obecnie ukryty.'
          : `Dział /${board}/ jest ukryty, bo tryb bez NSFW${extra} jest włączony.`,
        button('Przejdź do Losowe', () => showBoard(RANDOM), 'primary'),
        button(onlyGayHidden ? 'Pokaż dział /g/' : board === 'g' && gayBarChoice !== '1' ? 'Wyłącz tryb bez NSFW i pokaż dział /g/' : 'Wyłącz tryb bez NSFW', () => {
          if (board === 'g') {
            gayBarChoice = '1';
            try { localStorage.karaGayBar = '1'; } catch { /* storage off */ }
          }
          nsfwMode = 'show';
          nsfwAsked = true;
          try {
            localStorage.karaNsfw = 'show';
            localStorage.karaNsfwAsked = '1';
          } catch { /* storage off */ }
          showBoard(board);
        })));
      return;
    }
    if (!saved) return loadMore();
    const safePosts = saved.posts.filter(p => !isNsfwPost(p));
    if (!safePosts.length) return loadMore();
    const safeIndex = Math.max(0, Math.min(saved.posts.slice(0, saved.index).filter(p => !isNsfwPost(p)).length, safePosts.length - 1));
    addPosts(safePosts);
    feed.el.scrollTop = safeIndex * feed.el.clientHeight;
    feed.sync();
  }

  // ---------- Start ----------

  async function readSnippet(response, limit = 4096) {
    if (!response.body) return '';
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let out = '';
    try {
      while (out.length < limit) {
        const { value, done } = await reader.read();
        if (done) break;
        out += decoder.decode(value, { stream: true });
      }
    } finally {
      reader.cancel().catch(() => {});
    }
    return out
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 200);
  }

  // The site refuses files until its own script has set its cookies, so wait for that script.
  // Returns '' once files load, otherwise what the server answered.
  async function fileProblem() {
    const thumbs = [...document.querySelectorAll('.fileThumb img')]
      .map(img => validThumbUrl(img.getAttribute('src'), location.href))
      .filter(Boolean);
    let answer = '';
    let badThumbCount = 0;
    const deadline = Date.now() + 20000;
    for (let i = 0; thumbs.length && i < 8 && Date.now() < deadline;) {
      const t = makeTimeoutSignal(8000);
      try {
        const response = await _fetch(thumbs[0], { cache: 'reload', signal: t.signal });
        const type = (response.headers.get('content-type') || 'brak typu').toLowerCase();
        if (response.ok && (type.startsWith('image/') || type === 'brak typu')) {
          response.body?.cancel().catch(() => {});
          return '';
        }
        if (response.status === 404) {
          response.body?.cancel().catch(() => {});
          thumbs.shift();
          badThumbCount = 0;
          continue; // deleted file does not count against retry budget
        }
        const body = type.startsWith('text/') ? await readSnippet(response) : '';
        if (!type.startsWith('text/')) response.body?.cancel().catch(() => {});
        answer = `HTTP ${response.status}, ${type}, Cloudflare: ${response.headers.get('cf-mitigated') || 'nie'}\n${body}`;
      } catch (error) {
        answer = `Błąd sieci: ${error.message}`;
        if (++badThumbCount >= 2 && thumbs.length > 1) {
          thumbs.shift();
          badThumbCount = 0;
          continue;
        }
      } finally {
        t.clear();
      }
      i++;
      await new Promise(done => setTimeout(done, 1000));
    }
    if (!thumbs.length) {
      // Nothing to check with, so just give the site's script the time it normally needs.
      await new Promise(done => setTimeout(done, 3000));
      return '';
    }
    // Names only (skip valueless fragments): cookie values identify the user.
    const cookies = document.cookie
      .split(';')
      .map(c => c.trim())
      .filter(c => c.includes('='))
      .map(c => c.split('=')[0].trim())
      .filter(Boolean)
      .join(', ');
    return `${answer}\nCiasteczka: ${cookies || 'brak'}\nBłędy skryptów: ${scriptErrors.slice(0, 3).join(' | ') || 'brak'}`;
  }

  const isChallenge = () => Boolean(window._cf_chl_opt || document.querySelector('#challenge-form, #cf-challenge-running'));

  async function start() {
    if (isChallenge()) { notifyFeedActive(false); host.remove(); return; } // Cloudflare's check must stay visible and usable
    const open = () => {
      const saved = savedPlace();
      history.replaceState({ layer: 0 }, ''); // a reload may have kept the state of a layer that no longer exists
      const storedBoard = getSession('karaBoard');
      const rawBoard = openedBoard || (isBoardName(storedBoard) ? storedBoard : RANDOM);
      const board = !openedBoard && isBlockedBoard(rawBoard) ? RANDOM : rawBoard;
      const safeSaved = saved && !isBlockedBoard(saved.board) ? saved : null;
      const usable = boardPage || isIndexDoc;
      const doc = !safeSaved && usable && board === pathBoard && !isBlockedBoard(board) && document.querySelector(POST) ? document.cloneNode(true) : null;
      const shown = safeSaved ? showBoard(safeSaved.board, null, safeSaved) : showBoard(board, doc, null, doc ? boardPage : 0); // a page that is gone has no posts: start from the first
      if (safeSaved?.thread && !isBlockedBoard(boardOfThread(safeSaved.thread.thread))) openThread(safeSaved.thread, safeSaved.thread.id);
      else if (!safeSaved && deepThreadMatch) {
        openThread({ id: deepHash || deepThreadMatch[2], thread: location.href.split('#')[0], board: deepThreadMatch[1] }, deepHash || deepThreadMatch[2]);
      } else if (storageOk && (!gayBarChoice || !nsfwAsked) && !root.querySelector('.layer')) {
        openPreferencesPrompt(safeSaved?.board || board);
      }
      return shown;
    };
    const begin = async () => {
      replace(root, message('Przygotowuję pliki…'));
      const problem = await fileProblem();
      if (problem) {
        // One automatic reload, because the site may need a fresh page after its cookies are set.
        if (!getSession('karaReloaded')) {
          setSession('karaReloaded', '1');
          location.reload();
          return;
        }
        replace(root, message(`Strona odmawia wydania plików.\n\n${problem}`,
          button('Spróbuj ponownie', () => location.reload(), 'primary'),
          button('Pokaż zwykłą stronę', () => { notifyFeedActive(false); host.remove(); }),
          button('Pokaż feed mimo to', open)));
        return;
      }
      removeSession('karaReloaded');
      await open();
      // Drops the site's own page so it stops loading files behind the feed.
      // Without any thumbnail nothing proved that its script has finished, so the page stays.
      if (root.querySelector('article') && document.querySelector('.fileThumb')) replace(document.body);
    };
    const terms = document.getElementById('regulamin');
    const showTerms = () => {
      const rules = terms?.querySelector('div');
      replace(root, message(`Regulamin karachan.org\n\n${rules ? plainText(rules).replace(/\n\s+/g, '\n') : ''}`,
        button('Akceptuję regulamin', () => {
          try { window.accept?.(); } catch { /* the site's own handler; the cookie below is what counts */ }
          document.cookie = `regulamin=accepted; max-age=31536000; path=/; samesite=lax${location.protocol === 'https:' ? '; secure' : ''}`;
          begin();
        }, 'primary'),
        button('Nie zgadzam się', () => replace(root, message(
          'Bez akceptacji regulaminu strona nie udostępnia plików. Możesz zamknąć aplikację lub wrócić do regulaminu.',
          button('Pokaż regulamin', showTerms, 'primary'),
        )))));
    };
    const accepted = /(?:^|;\s*)regulamin=accepted(?:;|$)/.test(document.cookie);
    if (!accepted && terms) return showTerms();
    // An error page has neither #regulamin nor posts; that is not consent.
    if (!accepted && !document.querySelector(POST)) {
      const code = performance.getEntriesByType('navigation')[0]?.responseStatus || 0;
      return replace(root, message(
        `Nie udało się wczytać regulaminu karachan.org${code >= 400 ? ` (HTTP ${code})` : ''}.`,
        button('Spróbuj ponownie', () => location.reload(), 'primary'),
        button('Pokaż zwykłą stronę', () => { notifyFeedActive(false); host.remove(); })));
    }
    return begin();
  }
  if (document.readyState === 'loading') {
    addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})();
