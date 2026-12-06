// Cache by Calendar: track geocache finds by calendar day, with every year counting toward the same day.

// geocaching.com records log dates in Pacific time; timestamped logs in GPX files are UTC.
const LOG_TIME_ZONE = 'America/Los_Angeles';
const FIND_LOG_TYPES = new Set(['found it', 'attended', 'webcam photo taken']);
const SETTINGS_KEY = 'cbc.settings';
const DB_NAME = 'cachebycalendar';
const STORE = 'finds';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const pad = n => String(n).padStart(2, '0');
const CALENDAR_DAYS = DAYS_IN_MONTH.flatMap((len, m) => Array.from({ length: len }, (_, d) => `${pad(m + 1)}-${pad(d + 1)}`));
const DT_VALUES = ['1', '1.5', '2', '2.5', '3', '3.5', '4', '4.5', '5'];

// `goal` marks the default blackout requirements; users can change them in Settings.
const TYPES = [
  { id: 'traditional', label: 'Traditional', names: ['Traditional Cache'], goal: true },
  { id: 'multi', label: 'Multi-Cache', names: ['Multi-cache'], goal: true },
  { id: 'mystery', label: 'Mystery', names: ['Unknown Cache', 'Mystery Cache'], goal: true },
  { id: 'letterbox', label: 'Letterbox', names: ['Letterbox Hybrid'], goal: true },
  { id: 'wherigo', label: 'Wherigo', names: ['Wherigo Cache'], goal: true },
  { id: 'earthcache', label: 'EarthCache', names: ['Earthcache'], goal: true },
  { id: 'virtual', label: 'Virtual', names: ['Virtual Cache'], goal: true },
  { id: 'event', label: 'Event', names: ['Event Cache'], goal: true },
  { id: 'cito', label: 'CITO', names: ['Cache In Trash Out Event'], goal: true },
  { id: 'mega', label: 'Mega-Event', names: ['Mega-Event Cache'], goal: false },
  { id: 'giga', label: 'Giga-Event', names: ['Giga-Event Cache'], goal: false },
  { id: 'community', label: 'Community Celebration', names: ['Community Celebration Event'], goal: false },
  { id: 'webcam', label: 'Webcam', names: ['Webcam Cache'], goal: false },
  { id: 'hq', label: 'Geocaching HQ', names: ['Groundspeak HQ', 'Geocaching HQ'], goal: false },
  { id: 'hq-celebration', label: 'HQ Celebration', names: ['Geocaching HQ Celebration', 'Groundspeak Lost and Found Celebration'], goal: false },
  { id: 'hq-block-party', label: 'HQ Block Party', names: ['Geocaching HQ Block Party', 'Groundspeak Block Party'], goal: false },
  { id: 'lost-found', label: 'Lost & Found Event', names: ['Lost and Found Event Cache'], goal: false },
  { id: 'ape', label: 'Project A.P.E.', names: ['Project APE Cache'], goal: false },
  { id: 'locationless', label: 'Locationless', names: ['Locationless (Reverse) Cache'], goal: false },
  { id: 'gps-adventures', label: 'GPS Adventures', names: ['GPS Adventures Exhibit'], goal: false },
];

const SIZES = [
  { id: 'micro', label: 'Micro', names: ['Micro', 'Nano'], goal: true },
  { id: 'small', label: 'Small', names: ['Small'], goal: true },
  { id: 'regular', label: 'Regular', names: ['Regular'], goal: true },
  { id: 'large', label: 'Large', names: ['Large'], goal: true },
  { id: 'other', label: 'Other', names: ['Other'], goal: true },
  { id: 'virtual', label: 'Virtual', names: ['Virtual'], goal: false },
  { id: 'not-chosen', label: 'Not chosen', names: ['Not chosen', 'Unknown'], goal: false },
];

function catalog(defs) {
  const byName = new Map(defs.flatMap(def => def.names.map(name => [name.toLowerCase(), def.id])));
  return {
    defs,
    id: name => byName.get((name || '').trim().toLowerCase()) ?? `x-${(name || 'unknown').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
  };
}
const typeCatalog = catalog(TYPES);
const sizeCatalog = catalog(SIZES);

const $ = selector => document.querySelector(selector);
const app = $('#app');
const fileInput = $('#file');
const settingsDialog = $('#settings');

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const plural = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;
const dtValue = v => { const n = Math.round(parseFloat(v) * 2) / 2; return Number.isFinite(n) ? String(n) : '?'; };
const dayName = md => `${MONTHS[+md.slice(0, 2) - 1]} ${+md.slice(3)}`;
const todayMd = () => { const now = new Date(); return `${pad(now.getMonth() + 1)}-${pad(now.getDate())}`; };

const state = {
  finds: [],
  days: new Map(),      // md -> { finds, keys: Map(requirement key -> finds) }
  groups: [],
  goalKeys: [],
  labels: new Map(),
  keysInData: new Set(),
  settings: loadSettings(),
  view: 'day',
  md: todayMd(),
  filter: null,
  highlight: '',
};

// ---------- Storage ----------

function loadSettings() {
  try { return JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {}; } catch { return {}; }
}
function saveSettings() {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings)); } catch { /* private mode */ }
}

let dbPromise;
function openDb() {
  dbPromise ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'code' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return dbPromise;
}
async function withStore(mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const request = fn(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(request instanceof IDBRequest ? request.result : undefined);
    tx.onerror = () => reject(tx.error);
  });
}
const dbAll = () => withStore('readonly', store => store.getAll());
const dbPut = rows => withStore('readwrite', store => rows.forEach(row => store.put(row)));
const dbClear = () => withStore('readwrite', store => store.clear());

// ---------- GPX import ----------

function pacificDate(date) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: LOG_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date).map(p => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function logDate(raw) {
  const match = /^(\d{4}-\d{2}-\d{2})(?:T[\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/i.exec(raw.trim());
  if (match && !match[2]) return match[1];
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? null : pacificDate(date);
}

function parseGpx(xml) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('That file isn’t valid GPX.');

  const children = (el, name) => (el ? [...el.children].filter(c => c.localName === name) : []);
  const child = (el, name) => children(el, name)[0] ?? null;
  const text = (el, name) => child(el, name)?.textContent.trim() ?? '';
  const finderOf = log => child(log, 'finder')?.getAttribute('id') || text(log, 'finder');

  const caches = [];
  for (const wpt of doc.getElementsByTagNameNS('*', 'wpt')) {
    const cache = child(wpt, 'cache');
    if (!cache) continue;
    const logs = children(child(cache, 'logs'), 'log').filter(log => FIND_LOG_TYPES.has(text(log, 'type').toLowerCase()));
    caches.push({ wpt, cache, logs });
  }

  // A "My Finds" query only holds your own logs. For other queries, assume the finder who logged the most caches is you.
  const tally = new Map();
  for (const { logs } of caches) {
    for (const id of new Set(logs.map(finderOf))) tally.set(id, (tally.get(id) ?? 0) + 1);
  }
  const me = [...tally].sort((a, b) => b[1] - a[1])[0]?.[0];

  const finds = [];
  let skipped = 0;
  for (const { wpt, cache, logs } of caches) {
    const date = logs.filter(log => finderOf(log) === me).map(log => logDate(text(log, 'date'))).filter(Boolean).sort()[0];
    const code = text(wpt, 'name');
    if (!date || !code) { skipped++; continue; }
    finds.push({
      code,
      name: text(cache, 'name') || text(wpt, 'urlname'),
      type: text(cache, 'type'),
      size: text(cache, 'container'),
      d: parseFloat(text(cache, 'difficulty')),
      t: parseFloat(text(cache, 'terrain')),
      date,
      md: date.slice(5),
    });
  }
  return { caches: caches.length, finds, skipped };
}

// Minimal zip reader so pocket query downloads can be imported without unzipping.
async function unzipGpx(buffer) {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) throw new Error('That zip file looks damaged.');

  const docs = [];
  let p = view.getUint32(end + 16, true);
  for (let n = view.getUint16(end + 10, true); n > 0 && view.getUint32(p, true) === 0x02014b50; n--) {
    const method = view.getUint16(p + 10, true);
    const size = view.getUint32(p + 20, true);
    const nameLength = view.getUint16(p + 28, true);
    const localHeader = view.getUint32(p + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLength));
    p += 46 + nameLength + view.getUint16(p + 30, true) + view.getUint16(p + 32, true);
    if (!/\.gpx$/i.test(name) || /-wpts\.gpx$/i.test(name)) continue;

    const start = localHeader + 30 + view.getUint16(localHeader + 26, true) + view.getUint16(localHeader + 28, true);
    const data = bytes.subarray(start, start + size);
    let raw;
    if (method === 0) raw = data;
    else if (method === 8) raw = await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer();
    else throw new Error(`Can’t read ${name} (unsupported compression).`);
    docs.push(new TextDecoder().decode(raw));
  }
  return docs;
}

async function importFiles(files) {
  const incoming = new Map();
  let skipped = 0;
  for (const file of files) {
    const buffer = await file.arrayBuffer();
    const head = new Uint8Array(buffer, 0, Math.min(2, buffer.byteLength));
    const docs = head[0] === 0x50 && head[1] === 0x4b ? await unzipGpx(buffer) : [new TextDecoder().decode(buffer)];
    for (const doc of docs) {
      const result = parseGpx(doc);
      skipped += result.skipped;
      for (const find of result.finds) {
        const prev = incoming.get(find.code);
        if (!prev || find.date < prev.date) incoming.set(find.code, find);
      }
    }
  }
  if (!incoming.size) throw new Error('No finds in that file. Import your “My Finds” pocket query.');

  const merged = new Map(state.finds.map(f => [f.code, f]));
  let added = 0;
  let updated = 0;
  for (const find of incoming.values()) {
    const old = merged.get(find.code);
    if (!old) added++;
    else if (JSON.stringify(old) !== JSON.stringify(find)) updated++;
    merged.set(find.code, find);
  }
  await dbPut([...incoming.values()]);
  navigator.storage?.persist?.();

  state.finds = [...merged.values()];
  state.settings.lastImport = Date.now();
  saveSettings();
  rebuild();
  return { total: incoming.size, added, updated, skipped };
}

// ---------- Derived data ----------

function requirementKeys(find) {
  return [
    `type:${typeCatalog.id(find.type)}`,
    `size:${sizeCatalog.id(find.size)}`,
    `d:${dtValue(find.d)}`,
    `t:${dtValue(find.t)}`,
  ];
}

// Known entries plus any unrecognized names that show up in the data.
function entriesWithExtras(cat, field) {
  const list = [...cat.defs];
  const ids = new Set(list.map(def => def.id));
  for (const find of state.finds) {
    const id = cat.id(find[field]);
    if (!ids.has(id)) { ids.add(id); list.push({ id, label: find[field] || 'Unknown', goal: false }); }
  }
  return list;
}

function rebuild() {
  const { goalTypes, goalSizes } = state.settings;
  const typeGoal = new Set(goalTypes ?? TYPES.filter(t => t.goal).map(t => t.id));
  const sizeGoal = new Set(goalSizes ?? SIZES.filter(s => s.goal).map(s => s.id));

  state.groups = [
    { id: 'type', title: 'Type', items: entriesWithExtras(typeCatalog, 'type').map(t => ({ key: `type:${t.id}`, label: t.label, goal: typeGoal.has(t.id) })) },
    { id: 'size', title: 'Size', items: entriesWithExtras(sizeCatalog, 'size').map(s => ({ key: `size:${s.id}`, label: s.label, goal: sizeGoal.has(s.id) })) },
    { id: 'd', title: 'Difficulty', compact: true, items: DT_VALUES.map(v => ({ key: `d:${v}`, label: v, goal: true })) },
    { id: 't', title: 'Terrain', compact: true, items: DT_VALUES.map(v => ({ key: `t:${v}`, label: v, goal: true })) },
  ];
  state.goalKeys = state.groups.flatMap(g => g.items.filter(i => i.goal).map(i => i.key));
  state.labels = new Map(state.groups.flatMap(g => g.items.map(i => [i.key, g.compact ? `${g.title} ${i.label}` : i.label])));

  state.days = new Map();
  state.keysInData = new Set();
  for (const find of state.finds) {
    let day = state.days.get(find.md);
    if (!day) state.days.set(find.md, day = { finds: [], keys: new Map() });
    day.finds.push(find);
    for (const key of requirementKeys(find)) {
      if (!day.keys.has(key)) day.keys.set(key, []);
      day.keys.get(key).push(find);
      state.keysInData.add(key);
    }
  }
  for (const day of state.days.values()) {
    day.finds.sort((a, b) => b.date.localeCompare(a.date));
    for (const list of day.keys.values()) list.sort((a, b) => b.date.localeCompare(a.date));
  }
}

function progress(md) {
  const keys = state.days.get(md)?.keys;
  const done = keys ? state.goalKeys.filter(k => keys.has(k)).length : 0;
  const total = state.goalKeys.length;
  return { done, total, blackout: total > 0 && done === total };
}

// ---------- Routing ----------

function readHash() {
  const [view, md] = location.hash.replace(/^#\/?/, '').split('/');
  if (view === 'calendar') {
    state.view = 'calendar';
  } else {
    state.view = 'day';
    const next = CALENDAR_DAYS.includes(md) ? md : todayMd();
    if (next !== state.md) state.filter = null;
    state.md = next;
  }
}

function go(view, md = state.md, { replace = false } = {}) {
  const hash = view === 'calendar' ? '#calendar' : `#day/${md}`;
  const changedView = view !== state.view;
  if (location.hash !== hash) history[replace ? 'replaceState' : 'pushState'](null, '', hash);
  readHash();
  render();
  if (changedView) window.scrollTo(0, 0);
}

function stepDay(delta) {
  const i = CALENDAR_DAYS.indexOf(state.md);
  go('day', CALENDAR_DAYS[(i + delta + CALENDAR_DAYS.length) % CALENDAR_DAYS.length], { replace: true });
}

// ---------- Rendering ----------

function render() {
  document.querySelectorAll('[data-view]').forEach(btn => {
    btn.setAttribute('aria-current', btn.dataset.view === state.view ? 'page' : 'false');
  });
  app.innerHTML = state.view === 'calendar' ? renderCalendar() : renderDay();
}

function chip(item, day) {
  const count = day?.keys.get(item.key)?.length ?? 0;
  const selected = state.filter === item.key;
  const classes = ['chip', count && 'on', !item.goal && 'bonus', selected && 'sel'].filter(Boolean).join(' ');
  const title = `${count ? plural(count, 'find') : 'Not found yet'}${item.goal ? '' : ' (not part of the goal)'}`;
  return `<button type="button" class="${classes}" data-action="filter" data-key="${item.key}" aria-pressed="${selected}" title="${title}">
    <span>${esc(item.label)}</span>${count ? `<span class="chip-n">${count}</span>` : ''}
  </button>`;
}

function findRow(find) {
  const type = state.labels.get(`type:${typeCatalog.id(find.type)}`) ?? find.type;
  const size = state.labels.get(`size:${sizeCatalog.id(find.size)}`) ?? find.size;
  return `<li><a class="find" href="https://coord.info/${encodeURIComponent(find.code)}" target="_blank" rel="noopener">
    <span class="find-year">${find.date.slice(0, 4)}</span>
    <span class="find-main">
      <span class="find-name">${esc(find.name)}</span>
      <span class="find-meta">${esc(find.code)} · ${esc(type)} · ${esc(size)} · D${dtValue(find.d)}/T${dtValue(find.t)}</span>
    </span>
  </a></li>`;
}

function renderDay() {
  const { md } = state;
  const day = state.days.get(md);
  const { done, total, blackout } = progress(md);
  const years = day ? [...new Set(day.finds.map(f => f.date.slice(0, 4)))].sort() : [];
  const span = years.length > 1 ? `${years[0]}–${years.at(-1)}` : years[0];
  const sub = day ? `${plural(day.finds.length, 'find')} · ${span}` : 'No finds yet';
  const pct = total ? Math.round((done / total) * 100) : 0;

  const summary = blackout
    ? `<strong>Blackout!</strong><p>Every requirement found on ${dayName(md)}.</p>`
    : `<strong>${pct}% complete</strong><p>${total - done} to go for a blackout</p>`;

  const groups = state.groups.map(group => {
    const items = group.items.filter(i => i.goal || day?.keys.has(i.key));
    const goalItems = items.filter(i => i.goal);
    const found = goalItems.filter(i => day?.keys.has(i.key)).length;
    return `<section class="group">
      <div class="group-head"><h3>${group.title}</h3><span class="count${found === goalItems.length ? ' full' : ''}">${found}/${goalItems.length}</span></div>
      <div class="chips${group.compact ? ' compact' : ''}">${items.map(i => chip(i, day)).join('')}</div>
    </section>`;
  }).join('');

  let finds = '';
  if (state.filter || day) {
    const label = state.labels.get(state.filter) ?? '';
    const list = state.filter ? day?.keys.get(state.filter) ?? [] : day.finds;
    finds = `<section class="finds">
      <div class="group-head">
        <h3>${state.filter ? `${esc(label)} finds` : 'Finds'} on ${dayName(md)}</h3>
        ${state.filter ? '<button type="button" class="link" data-action="clear-filter">Show all</button>' : ''}
      </div>
      ${list.length ? `<ul class="find-list">${list.map(findRow).join('')}</ul>` : `<p class="empty">No ${esc(label)} find on ${dayName(md)} yet.</p>`}
    </section>`;
  }

  return `
    ${renderGuide()}
    <div class="daynav">
      <button type="button" class="icon-btn" data-action="prev" aria-label="Previous day">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>
      </button>
      <button type="button" class="daytitle" data-action="view" data-view="calendar" title="Open calendar">
        <span class="dname">${dayName(md)}</span>
        <span class="dsub">${md === todayMd() ? '<span class="pill">Today</span>' : ''}${sub}</span>
      </button>
      <button type="button" class="icon-btn" data-action="next" aria-label="Next day">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18l6-6-6-6"/></svg>
      </button>
    </div>
    <div class="card progress${blackout ? ' blackout' : ''}">
      <div class="ring" style="--p:${total ? done / total : 0}"><span>${done}/${total}</span></div>
      <div>${summary}</div>
    </div>
    ${groups}
    ${finds}`;
}

// Shown until the first import, so new visitors know how to get their finds file.
function renderGuide() {
  if (state.finds.length) return '';
  return `<section class="card guide" aria-labelledby="guide-title">
    <h2 id="guide-title">Get started</h2>
    <p class="guide-lede">Import your finds to see which cache types, sizes, difficulties and terrains you still need on each of the 366 calendar days. Every year counts toward the same date.</p>
    <ol class="steps">
      <li>
        <b>Open Pocket Queries on geocaching.com</b>
        <p>Go to <a href="https://www.geocaching.com/pocket/" target="_blank" rel="noopener">geocaching.com/pocket</a>. Pocket Queries require a Premium membership.</p>
      </li>
      <li>
        <b>Click “Add to Queue” under My Finds</b>
        <p>This creates a file of every cache you’ve found. It can run once every 3 days.</p>
        <figure class="pq-mock" aria-hidden="true">
          <div class="pq-tabs"><span class="pq-tab on">Active Pocket Queries</span><span class="pq-tab">Pocket Queries Ready for Download</span></div>
          <div class="pq-body">
            <div class="pq-head"><span>My Finds</span><span class="pq-muted">Last Generated (PST)</span></div>
            <div class="pq-row">
              <p>You can receive a Pocket Query containing a list of all the caches you have found, along with your log entries.</p>
              <p>* The Pocket Query can only run once every 3 days.</p>
              <span class="pq-btn">Add to Queue</span><span class="pq-callout">Click this</span>
            </div>
          </div>
        </figure>
      </li>
      <li>
        <b>Check your email</b>
        <p>Geocaching.com emails your finds as a .zip file. You can also download it from the “Pocket Queries Ready for Download” tab.</p>
      </li>
      <li>
        <b>Import the file here</b>
        <p>Choose the .zip file, or the .gpx file inside it.</p>
        <div class="import-row">
          <button type="button" class="btn btn-primary" data-action="import">Import GPX or ZIP</button>
          <span class="drop-hint">or drop the file anywhere on this page</span>
        </div>
      </li>
    </ol>
    <p class="privacy">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>
      <span>Your finds are saved only in this browser. Nothing is uploaded, and nobody else can see them.</span>
    </p>
  </section>`;
}

function renderCalendar() {
  const hl = state.highlight;
  const today = todayMd();
  const perDay = new Map(CALENDAR_DAYS.map(md => [md, progress(md)]));
  const daysWithFinds = CALENDAR_DAYS.filter(md => state.days.has(md)).length;
  const blackouts = [...perDay.values()].filter(p => p.blackout).length;
  const checked = [...perDay.values()].reduce((sum, p) => sum + p.done, 0);
  const boxes = CALENDAR_DAYS.length * state.goalKeys.length;
  let missing = 0;

  const months = MONTHS.map((name, m) => {
    const cells = CALENDAR_DAYS.filter(md => +md.slice(0, 2) === m + 1).map(md => {
      const p = perDay.get(md);
      const dayNum = +md.slice(3);
      let cls;
      let style = '';
      let label;
      if (hl) {
        const has = state.days.get(md)?.keys.has(hl);
        if (!has) missing++;
        cls = has ? 'has' : 'miss';
        label = `${dayName(md)}: ${has ? 'found' : 'missing'}`;
      } else {
        const pct = p.total ? p.done / p.total : 0;
        cls = p.blackout ? 'blackout' : state.days.has(md) ? `part${pct >= 0.55 ? ' hi' : ''}` : 'none';
        style = ` style="--pct:${Math.round(18 + pct * 82)}%"`;
        label = `${dayName(md)}: ${p.done} of ${p.total}`;
      }
      return `<button type="button" class="cell ${cls}${md === today ? ' today' : ''}"${style} data-action="open-day" data-md="${md}" title="${label}" aria-label="${label}">${dayNum}</button>`;
    }).join('');
    return `<div class="month"><h4>${name}</h4><div class="mgrid">${cells}</div></div>`;
  }).join('');

  const options = state.groups.map(group => `<optgroup label="${group.title}">${group.items
    .filter(i => i.goal || state.keysInData.has(i.key))
    .map(i => `<option value="${i.key}"${i.key === hl ? ' selected' : ''}>${esc(group.compact ? `${group.title} ${i.label}` : i.label)}</option>`)
    .join('')}</optgroup>`).join('');

  const legend = hl
    ? `<span><i class="sw" style="background:var(--accent)"></i>Found</span>
       <span><i class="sw" style="box-shadow:inset 0 0 0 1.5px var(--danger)"></i>Missing on ${plural(missing, 'day')}</span>
       <button type="button" class="link" data-action="highlight" data-key="">Clear</button>`
    : `<span><i class="sw" style="background:var(--surface-2)"></i>No finds</span>
       <span><i class="sw" style="background:color-mix(in srgb,var(--accent) 35%,var(--surface-2))"></i>Some</span>
       <span><i class="sw" style="background:var(--accent)"></i>Almost</span>
       <span><i class="sw" style="background:var(--gold)"></i>Blackout</span>`;

  const coverage = state.groups.map(group => `<div class="cov-group"><h4>${group.title}</h4>${group.items.filter(i => i.goal).map(item => {
    const n = CALENDAR_DAYS.filter(md => state.days.get(md)?.keys.has(item.key)).length;
    const pct = (n / CALENDAR_DAYS.length) * 100;
    return `<button type="button" class="cov-row${hl === item.key ? ' sel' : ''}" data-action="highlight" data-key="${item.key}" title="${esc(state.labels.get(item.key))}: ${n} of 366 days">
      <span class="cov-label">${esc(item.label)}</span>
      <span class="bar"><i class="${n === CALENDAR_DAYS.length ? 'full' : ''}" style="width:${pct.toFixed(1)}%"></i></span>
      <span class="cov-n">${n}</span>
    </button>`;
  }).join('')}</div>`).join('');

  return `
    ${renderGuide()}
    <div class="stats">
      <div class="stat"><b>${daysWithFinds}</b><span>of 366 days with a find</span></div>
      <div class="stat"><b>${blackouts}</b><span>blackout days</span></div>
      <div class="stat"><b>${boxes ? ((checked / boxes) * 100).toFixed(1) : 0}%</b><span>of all requirements found</span></div>
    </div>
    <div class="hl-bar">
      <label>Show
        <select data-action="highlight-select" aria-label="Color the calendar by">
          <option value="">Day completion</option>${options}
        </select>
      </label>
      <div class="legend">${legend}</div>
    </div>
    <div class="months">${months}</div>
    <section class="coverage">
      <h3>Coverage by requirement</h3>
      <p>How many calendar days have each one. Tap a row to see which days are missing it.</p>
      <div class="cov-groups">${coverage}</div>
    </section>`;
}

function renderSettings() {
  const toggles = (group, setting) => group.items.map(item => `<label class="toggle">
      <input type="checkbox" data-setting="${setting}" value="${item.key.split(':')[1]}"${item.goal ? ' checked' : ''}>
      <span>${esc(item.label)}</span>
    </label>`).join('');
  const [types, sizes] = state.groups;
  const last = state.settings.lastImport;

  $('#settings-body').innerHTML = `
    <section>
      <h3>Cache types in the goal</h3>
      <p class="hint">A blackout needs every selected type. Unselected types still show up as bonus finds.</p>
      <div class="toggles">${toggles(types, 'goalTypes')}</div>
    </section>
    <section>
      <h3>Sizes in the goal</h3>
      <div class="toggles">${toggles(sizes, 'goalSizes')}</div>
    </section>
    <section>
      <h3>Data</h3>
      <p class="hint">${plural(state.finds.length, 'find')} stored on this device${last ? `, last imported ${new Date(last).toLocaleString()}` : ''}. To refresh, click “Add to Queue” under My Finds on geocaching.com’s Pocket Queries page, then import the new file. New finds are added and existing ones updated.</p>
      <div class="row">
        <button type="button" class="btn btn-primary" data-action="import">Import GPX or ZIP</button>
        <button type="button" class="btn btn-danger" data-action="delete-all"${state.finds.length ? '' : ' disabled'}>Delete all data</button>
      </div>
    </section>
    <section>
      <h3>How finds are dated</h3>
      <p class="hint">Each cache goes on the date of your Found it, Attended or Webcam Photo Taken log. Log times are converted to Pacific time, the way geocaching.com records log dates.</p>
    </section>`;
}

// ---------- Events ----------

let toastTimer;
function toast(message, { ms = 4500, error = false } = {}) {
  const el = $('#toast');
  el.textContent = message;
  el.classList.toggle('error', error);
  el.hidden = false;
  clearTimeout(toastTimer);
  if (ms) toastTimer = setTimeout(() => { el.hidden = true; }, ms);
}

document.addEventListener('click', async event => {
  const el = event.target.closest('[data-action]');
  if (!el || el.disabled) return;
  switch (el.dataset.action) {
    case 'view': return go(el.dataset.view);
    case 'today': return go('day', todayMd());
    case 'prev': return stepDay(-1);
    case 'next': return stepDay(1);
    case 'open-day': return go('day', el.dataset.md);
    case 'filter':
      state.filter = state.filter === el.dataset.key ? null : el.dataset.key;
      return render();
    case 'clear-filter':
      state.filter = null;
      return render();
    case 'highlight':
      state.highlight = state.highlight === el.dataset.key ? '' : el.dataset.key;
      render();
      if (state.highlight) document.querySelector('.hl-bar')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    case 'import':
      settingsDialog.close();
      return fileInput.click();
    case 'settings':
      renderSettings();
      return settingsDialog.showModal();
    case 'delete-all':
      if (!confirm(`Delete all ${state.finds.length.toLocaleString()} finds from this device?`)) return;
      await dbClear();
      state.finds = [];
      rebuild();
      render();
      renderSettings();
      return toast('All data deleted.');
  }
});

document.addEventListener('change', event => {
  const el = event.target;
  if (el.matches('[data-action="highlight-select"]')) {
    state.highlight = el.value;
    render();
  } else if (el.matches('[data-setting]')) {
    const name = el.dataset.setting;
    state.settings[name] = [...document.querySelectorAll(`[data-setting="${name}"]:checked`)].map(input => input.value);
    saveSettings();
    rebuild();
    render();
  }
});

fileInput.addEventListener('change', () => {
  const files = [...fileInput.files];
  fileInput.value = '';
  runImport(files);
});

async function runImport(files) {
  if (!files.length) return;
  toast('Importing…', { ms: 0 });
  try {
    const { total, added, updated, skipped } = await importFiles(files);
    render();
    const details = [`${added.toLocaleString()} new`, updated && `${updated.toLocaleString()} updated`, skipped && `${skipped} skipped with no find log`];
    toast(`Imported ${plural(total, 'find')} (${details.filter(Boolean).join(', ')})`);
  } catch (err) {
    console.error(err);
    toast(err.message || 'Import failed.', { ms: 7000, error: true });
  }
}

// Drop a GPX or ZIP file anywhere on the page to import it.
const draggingFiles = event => [...(event.dataTransfer?.types ?? [])].includes('Files');
let dragDepth = 0;
document.addEventListener('dragenter', event => {
  if (!draggingFiles(event)) return;
  event.preventDefault();
  dragDepth++;
  document.body.classList.add('dragging');
});
document.addEventListener('dragover', event => {
  if (draggingFiles(event)) event.preventDefault();
});
document.addEventListener('dragleave', event => {
  if (!draggingFiles(event)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) document.body.classList.remove('dragging');
});
document.addEventListener('drop', event => {
  if (!draggingFiles(event)) return;
  event.preventDefault();
  dragDepth = 0;
  document.body.classList.remove('dragging');
  runImport([...event.dataTransfer.files]);
});

settingsDialog.addEventListener('click', event => {
  if (event.target === settingsDialog) settingsDialog.close();
});

let touchStart = null;
app.addEventListener('touchstart', event => {
  touchStart = event.touches.length === 1 ? { x: event.touches[0].clientX, y: event.touches[0].clientY } : null;
}, { passive: true });
app.addEventListener('touchend', event => {
  if (!touchStart || state.view !== 'day') return;
  const { clientX, clientY } = event.changedTouches[0];
  const dx = clientX - touchStart.x;
  const dy = clientY - touchStart.y;
  touchStart = null;
  if (Math.abs(dx) > 70 && Math.abs(dy) < 50) stepDay(dx < 0 ? 1 : -1);
}, { passive: true });

document.addEventListener('keydown', event => {
  if (settingsDialog.open || event.metaKey || event.ctrlKey || event.altKey || event.target.closest('input, select, textarea')) return;
  if (state.view === 'day' && event.key === 'ArrowLeft') stepDay(-1);
  else if (state.view === 'day' && event.key === 'ArrowRight') stepDay(1);
  else if (event.key === 't') go('day', todayMd());
});

window.addEventListener('popstate', () => { readHash(); render(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) render(); });

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(console.error));
  // When a new version takes over, reload once so the page runs the new code.
  if (navigator.serviceWorker.controller) {
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!reloaded) { reloaded = true; location.reload(); }
    });
  }
}

// ---------- Start ----------

readHash();
try {
  state.finds = await dbAll();
} catch (err) {
  console.error(err);
  toast('This browser blocked local storage, so finds can’t be saved.', { ms: 0, error: true });
}
rebuild();
render();
