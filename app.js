'use strict';

const APP_VERSION = '1.6';
const MAX_CUSTOMER_STOPS = 3; // stops A, B and C. The last stop (D) is always your nearest Walmart.
const PROVINCES = /\b(AB|BC|SK|MB|ON|QC|NB|NS|NL|PE|YT|NT|NU)\b/;
const TAIL = /(?:[A-Za-z0-9] ?){6}$/;
const TO_DIGIT = { O: '0', I: '1', L: '1', S: '5', B: '8', Z: '2' };
const TO_LETTER = { 5: 'S', 8: 'B', 2: 'Z' };

const $ = id => document.getElementById(id);
const screens = ['home', 'working', 'summary', 'error', 'settings', 'auth', 'routes'];
let currentPlan = null;
let routeRef = { id: null }; // the saved copy of the route on screen (id is set once it is saved)
let job = 0; // bumped whenever the user leaves a running job, so late results are ignored

const THEMES = [
  { id: 'default', label: 'Default - Dark (Black & White)', bg: '#000000', accent: '#FFFFFF' },
  { id: 'light', label: 'Light', bg: '#F3F5F8', accent: '#12355B' },
  { id: 'green', label: 'Green', bg: '#07140D', accent: '#2ECC71' },
  { id: 'blue', label: 'Blue', bg: '#07101F', accent: '#4A90F2' },
  { id: 'purple', label: 'Purple', bg: '#100A1F', accent: '#A78BFA' },
];
const UNITS = [
  { id: 'metric', label: 'Metric (km) - default' },
  { id: 'imperial', label: 'Imperial (mi)' },
];

function readSetting(key, options, fallback) {
  try {
    const v = localStorage.getItem('sr.' + key);
    return options.some(o => o.id === v) ? v : fallback;
  } catch (e) {
    return fallback;
  }
}

const settings = {
  theme: readSetting('theme', THEMES, 'default'),
  units: readSetting('units', UNITS, 'metric'),
};

function saveSetting(key, value) {
  settings[key] = value;
  try { localStorage.setItem('sr.' + key, value); } catch (e) { /* storage unavailable */ }
}

function applyTheme() {
  document.documentElement.dataset.theme = settings.theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = THEMES.find(t => t.id === settings.theme).bg;
}

function fmtDist(km) {
  return settings.units === 'imperial' ? `${(km * 0.621371).toFixed(1)} mi` : `${km.toFixed(1)} km`;
}

// ---- Navigation. The Android back button always lands on the front page (Settings closes first). ----
const nav = { depth: 0, screen: 'home', returnTo: 'home', forceHome: false };

function render(name) {
  screens.forEach(s => { $(s).hidden = s !== name; });
  nav.screen = name;
  $('gear').hidden = name === 'working' || name === 'settings';
  window.scrollTo(0, 0);
}

function go(name) {
  if (name === 'home') {
    job++;
    if (nav.depth > 0) {
      nav.forceHome = true;
      history.back();
    } else {
      render('home');
    }
    return;
  }
  if (name === 'settings' && nav.screen !== 'settings') nav.returnTo = nav.screen;
  if (nav.depth === 0) {
    history.pushState({ d: 1 }, '');
    nav.depth = 1;
  } else {
    history.replaceState({ d: 1 }, '');
  }
  render(name);
}

window.addEventListener('popstate', () => {
  if (nav.depth === 0) return;
  nav.depth = 0;
  const closingSettings = nav.screen === 'settings' && !nav.forceHome && nav.returnTo !== 'home';
  nav.forceHome = false;
  if (closingSettings) {
    history.pushState({ d: 1 }, '');
    nav.depth = 1;
    render(nav.returnTo);
  } else {
    job++;
    render('home');
  }
});

history.replaceState({ d: 0 }, '');

function fail(message) {
  $('error-msg').textContent = message;
  go('error');
}

const PROVINCE_CODES = new Set(['AB', 'BC', 'SK', 'MB', 'ON', 'QC', 'NB', 'NS', 'NL', 'PE', 'YT', 'NT', 'NU']);
const STREET_LIKE = /^[0-9OIl|]+[A-Za-z]?\s+[A-Za-z]/;
const trimJunk = t => t.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '').trim();

// Canadian postal code = letter digit letter digit letter digit; repairs OCR mix-ups (O/0, S/5...) and one stray character.
function fixPostal(raw) {
  const c = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (c.length < 6 || c.length > 7) return null;
  for (const cand of c.length === 6 ? [c] : [c.slice(0, 6), c.slice(1)]) {
    const f = [...cand].map((ch, i) => (i % 2 === 0 ? TO_LETTER[ch] || ch : TO_DIGIT[ch] || ch)).join('');
    if (/^[A-Z]\d[A-Z]\d[A-Z]\d$/.test(f)) return `${f.slice(0, 3)} ${f.slice(3)}`;
  }
  return null;
}

function fixProvince(tok) {
  const t = tok.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/8/g, 'B').replace(/0/g, 'O').replace(/5/g, 'S').replace(/4/g, 'A');
  return PROVINCE_CODES.has(t) ? t : null;
}

// Reads "Calgary, AB T2Z 0P2". The postal code may be missing or garbled; the province is enough.
function cityLine(line) {
  const t = trimJunk(line);
  if (/^\d/.test(t)) {
    const m = TAIL.exec(t);
    const postal = m && fixPostal(m[0]);
    if (!postal) return null;
    const city = t.slice(0, m.index).trim().replace(/,\s*$/, '').trim();
    return PROVINCES.test(city.toUpperCase()) ? { city, postal, oneLine: true } : null;
  }
  const toks = t.split(/\s+/);
  for (let i = 1; i < toks.length; i++) {
    const prov = fixProvince(toks[i]);
    if (!prov) continue;
    const city = toks.slice(0, i).join(' ').replace(/[,\s]+$/, '');
    if (!/^[A-Za-z][A-Za-z .'\-,]*$/.test(city)) continue;
    return { city: `${city}, ${prov}`, postal: fixPostal(toks.slice(i + 1).join(' ')), oneLine: false };
  }
  return null;
}

function linesOf(data) {
  const raw = data.lines || (data.blocks || []).flatMap(b => b.paragraphs.flatMap(p => p.lines));
  return raw
    .map(l => ({ text: (l.text || '').trim(), y: l.bbox ? l.bbox.y0 : 0 }))
    .filter(l => l.text)
    .sort((a, b) => a.y - b.y)
    .map(l => l.text);
}

function fixHouseNumber(street) {
  return street.replace(/^\S+/, tok => (/\d/.test(tok) ? tok.replace(/^[0-9OIl|]+/, run => run.replace(/O/g, '0').replace(/[Il|]/g, '1')) : tok));
}

function extractAddresses(data) {
  const lines = linesOf(data);
  const out = [];
  lines.forEach((line, i) => {
    const hit = cityLine(line);
    if (!hit) return;
    if (hit.oneLine) {
      out.push(`${hit.city} ${hit.postal}`);
      return;
    }
    const prev = i > 0 ? lines[i - 1] : '';
    const streetLike = STREET_LIKE.test(prev) && /\d/.test(prev.split(/\s+/)[0]);
    if (!prev || !(hit.postal || streetLike)) return;
    out.push(`${fixHouseNumber(trimJunk(prev))}, ${hit.city}${hit.postal ? ' ' + hit.postal : ''}`);
  });
  return out;
}

// How many stops the screenshot seems to contain (each drop-off has an order size badge and a tip line).
function expectedStops(data) {
  const lines = linesOf(data);
  const sizes = lines.filter(l => /\b(small|medium|large|extra\s*large)\s+order\b/i.test(l)).length;
  const tips = lines.filter(l => /\btip\s*\$/i.test(l)).length;
  return Math.max(sizes, tips);
}

async function readScreenshots(files, onProgress) {
  const worker = await Tesseract.createWorker('eng', 1, {
    logger: m => {
      if (m.status === 'recognizing text') onProgress(Math.round(m.progress * 100));
    },
  });
  try {
    const found = [];
    let missing = 0;
    for (const file of files) {
      const { data } = await worker.recognize(file);
      const list = extractAddresses(data);
      missing += Math.max(0, expectedStops(data) - list.length);
      found.push(...list);
    }
    const seen = new Set();
    const addresses = found.filter(a => {
      const k = a.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    return { addresses, missing };
  } finally {
    await worker.terminate();
  }
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

const PROVINCE_NAMES = {
  AB: 'Alberta', BC: 'British Columbia', SK: 'Saskatchewan', MB: 'Manitoba', ON: 'Ontario', QC: 'Quebec',
  NB: 'New Brunswick', NS: 'Nova Scotia', NL: 'Newfoundland and Labrador', PE: 'Prince Edward Island',
  YT: 'Yukon', NT: 'Northwest Territories', NU: 'Nunavut',
};
const DIRECTIONS = { n: 'North', s: 'South', e: 'East', w: 'West', ne: 'Northeast', nw: 'Northwest', se: 'Southeast', sw: 'Southwest' };
const SUFFIXES = {
  st: 'Street', str: 'Street', rd: 'Road', ave: 'Avenue', av: 'Avenue', blvd: 'Boulevard', dr: 'Drive',
  cres: 'Crescent', cr: 'Crescent', ct: 'Court', pl: 'Place', terr: 'Terrace', ter: 'Terrace', hts: 'Heights',
  pt: 'Point', pkwy: 'Parkway', cir: 'Circle', ln: 'Lane', trl: 'Trail', gr: 'Grove', grn: 'Green',
  cv: 'Cove', lndg: 'Landing', mnr: 'Manor', sq: 'Square', hwy: 'Highway',
};

// "173 Masters Terr SE" -> "173 Masters Terrace Southeast" (how the map data spells it)
function expandStreet(street) {
  const t = street.replace(/\./g, '').trim().split(/\s+/);
  const last = t.length - 1;
  if (last > 1 && DIRECTIONS[t[last].toLowerCase()]) {
    t[last] = DIRECTIONS[t[last].toLowerCase()];
    if (SUFFIXES[t[last - 1].toLowerCase()]) t[last - 1] = SUFFIXES[t[last - 1].toLowerCase()];
  } else if (last > 1 && SUFFIXES[t[last].toLowerCase()]) {
    t[last] = SUFFIXES[t[last].toLowerCase()];
  }
  return t.join(' ');
}

function parseAddress(address) {
  const m = address.match(/^(.+?),\s*(.+?),\s*([A-Za-z]{2})(?:\s+([A-Za-z]\d[A-Za-z] \d[A-Za-z]\d))?$/);
  if (!m) return null;
  const province = m[3].toUpperCase();
  return { rawStreet: m[1].trim(), street: expandStreet(m[1]), city: m[2].trim(), province, state: PROVINCE_NAMES[province] || province, postal: m[4] ? m[4].toUpperCase() : '' };
}

let lastNominatim = 0;
async function nominatim(params) {
  const wait = lastNominatim + 1100 - Date.now();
  if (wait > 0) await sleep(wait);
  lastNominatim = Date.now();
  try {
    const res = await fetch('https://nominatim.openstreetmap.org/search?' +
      new URLSearchParams({ format: 'jsonv2', limit: '1', countrycodes: 'ca', ...params }));
    if (!res.ok) return null;
    const arr = await res.json();
    return arr.length ? { lat: parseFloat(arr[0].lat), lng: parseFloat(arr[0].lon) } : null;
  } catch (e) {
    return null;
  }
}

async function photon(q) {
  try {
    const res = await fetch('https://photon.komoot.io/api/?' + new URLSearchParams({ q, limit: '5', lang: 'en' }));
    if (!res.ok) return null;
    const json = await res.json();
    const hit = (json.features || []).find(f => f.properties && f.properties.countrycode === 'CA');
    return hit ? { lat: hit.geometry.coordinates[1], lng: hit.geometry.coordinates[0] } : null;
  } catch (e) {
    return null;
  }
}

// Tries the exact address first, then looser matches. approx = true when it fell back to street or postal code.
const geoCache = new Map();
async function geocode(address) {
  if (geoCache.has(address)) return geoCache.get(address);
  const point = await geocodeLookup(address);
  if (point) geoCache.set(address, point);
  return point;
}

async function geocodeLookup(address) {
  const p = parseAddress(address);
  const steps = [];
  if (p) {
    const noNumber = p.street.replace(/^\d+[A-Za-z]?\s+/, '');
    steps.push(
      [false, () => nominatim({ street: p.street, city: p.city, state: p.state })],
      [false, () => nominatim({ q: `${p.street}, ${p.city}, ${p.province}` })],
      [false, () => nominatim({ q: `${p.rawStreet}, ${p.city}, ${p.province} ${p.postal}`.trim() })],
      [false, () => photon(`${p.street}, ${p.city}, ${p.province}`)],
      [true, () => nominatim({ q: `${noNumber}, ${p.city}, ${p.province}` })],
      ...(p.postal ? [[true, () => nominatim({ q: `${p.postal}, ${p.city}, ${p.province}` })]] : []),
      [true, () => photon(`${noNumber}, ${p.city}, ${p.province}`)],
    );
  } else {
    steps.push(
      [false, () => nominatim({ q: address })],
      [false, () => photon(address)],
    );
  }
  for (const [approx, run] of steps) {
    const point = await run();
    if (point) return { ...point, approx };
  }
  console.warn('Spark Route: no map match for', address);
  return null;
}

function currentLocation() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('Location is not available on this device.'));
    navigator.geolocation.getCurrentPosition(
      p => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      () => reject(new Error('Allow location access to see travel times from where you are.')),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 },
    );
  });
}

async function driveLegs(points) {
  const coords = points.map(p => `${p.lng},${p.lat}`).join(';');
  const res = await fetch(`https://router.project-osrm.org/route/v1/driving/${coords}?overview=false`);
  if (!res.ok) throw new Error('Routing service unavailable.');
  const json = await res.json();
  if (json.code !== 'Ok') throw new Error('No driving route found.');
  return json.routes[0].legs.map(l => ({ seconds: l.duration, meters: l.distance }));
}

const letter = i => String.fromCharCode(65 + i);

// ---- Nearest Walmart (OpenStreetMap data through the public Overpass service) ----
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
const NOT_A_STORE = /pharmacy|fuel|gas|auto|tire|photo|optical|vision|portrait|bank|money/i;
let walmartCache = null;

function haversineKm(a, b) {
  const rad = d => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

async function overpass(query) {
  for (const url of OVERPASS) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 20000);
    try {
      const res = await fetch(url, {
        method: 'POST',
        body: 'data=' + encodeURIComponent(query),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        signal: ctl.signal,
      });
      if (res.ok) return await res.json();
    } catch (e) {
      /* try the next server */
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

function toStore(el) {
  const tags = el.tags || {};
  const lat = el.lat !== undefined ? el.lat : el.center && el.center.lat;
  const lng = el.lon !== undefined ? el.lon : el.center && el.center.lon;
  if (typeof lat !== 'number' || typeof lng !== 'number') return null;
  const name = tags.name || tags.brand || 'Walmart';
  if (NOT_A_STORE.test(name)) return null;
  const street = [tags['addr:housenumber'], tags['addr:street']].filter(Boolean).join(' ');
  const address = [street, tags['addr:city']].filter(Boolean).join(', ');
  return { name, address, lat, lng };
}

// Closest Walmart to where you are, by straight-line distance.
async function findNearestWalmart(here) {
  if (walmartCache && Date.now() - walmartCache.time < 30 * 60000 && haversineKm(here, walmartCache.here) < 1) {
    return walmartCache.store;
  }
  for (const radius of [15000, 50000, 150000]) {
    const around = `(around:${radius},${here.lat},${here.lng})`;
    const json = await overpass(
      `[out:json][timeout:20];(nwr["shop"]["brand"="Walmart"]${around};nwr["shop"]["name"~"^Walmart",i]${around};);out center tags 80;`,
    );
    if (!json) return null;
    const stores = (json.elements || []).map(toStore).filter(Boolean)
      .map(s => ({ ...s, km: haversineKm(here, s) }))
      .sort((a, b) => a.km - b.km);
    if (stores.length) {
      walmartCache = { time: Date.now(), here, store: stores[0] };
      return stores[0];
    }
  }
  return null;
}

async function buildPlan(addresses, setMsg) {
  const blank = { minutes: null, km: null, arrival: null };
  const legs = addresses.map(address => ({ kind: 'stop', address, query: address, ...blank }));
  const notes = [];
  let here = null;
  let store = null;
  try {
    setMsg('Getting your location…');
    here = await currentLocation();
  } catch (e) {
    notes.push((e.message || 'Your location is unavailable.') + ' You can still open the route in Google Maps.');
  }
  if (here) {
    setMsg('Finding your nearest Walmart…');
    store = await findNearestWalmart(here);
  }
  legs.push(store
    ? { kind: 'walmart', name: store.name, address: store.address, query: `${store.lat.toFixed(6)},${store.lng.toFixed(6)}`, ...blank }
    : { kind: 'walmart', name: 'Walmart', address: '', fallback: true, query: 'Walmart', ...blank });
  if (here && !store) notes.push('Couldn\'t find your nearest Walmart, so Google Maps will pick one for the last stop.');

  if (here) {
    try {
      setMsg('Finding locations…');
      const points = [here];
      const approx = [];
      for (let i = 0; i < addresses.length; i++) {
        const p = await geocode(addresses[i]);
        if (!p) throw new Error(`Couldn't find stop ${letter(i)} on the map, so travel times are unavailable.`);
        if (p.approx) approx.push(letter(i));
        points.push(p);
      }
      if (store) points.push({ lat: store.lat, lng: store.lng });
      setMsg('Calculating arrival times…');
      const times = await driveLegs(points);
      let clock = Date.now();
      times.forEach((t, i) => {
        clock += t.seconds * 1000;
        legs[i].minutes = Math.round(t.seconds / 60);
        legs[i].km = t.meters / 1000;
        legs[i].arrival = new Date(clock);
      });
      if (approx.length) {
        notes.push(`Times for stop${approx.length > 1 ? 's' : ''} ${approx.join(', ')} are approximate because the exact address wasn't found on the map.`);
      }
    } catch (e) {
      notes.push((e.message || 'Travel times are unavailable.') + ' You can still open the route in Google Maps.');
    }
  }
  return { legs, note: notes.join(' ') || null };
}

function esc(s) {
  return String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function setSaveStatus(text) {
  $('save-status').textContent = text || '';
  $('save-status').hidden = !text;
}

function renderSummary(plan, reveal = true) {
  if (plan.legs.every(l => l.minutes !== null)) {
    const min = plan.legs.reduce((a, l) => a + l.minutes, 0);
    const km = plan.legs.reduce((a, l) => a + l.km, 0);
    $('totals').textContent = `${min} min, ${fmtDist(km)} in total`;
  } else {
    $('totals').textContent = `${plan.legs.length} stops, in screenshot order, then Walmart`;
  }
  const noteText = [plan.warn, plan.note].filter(Boolean).join(' ');
  $('note').hidden = !noteText;
  $('note').textContent = noteText;
  $('legs').innerHTML = plan.legs.map((l, i) => {
    const store = l.kind === 'walmart';
    const meta = l.minutes === null
      ? ''
      : `<div class="meta">${i === 0 ? 'From your location: ' : ''}${l.minutes} min, ${fmtDist(l.km)}</div>
         <div class="eta">Arrive around ${l.arrival.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</div>`;
    const sub = !store ? '' : l.fallback
      ? '<div class="meta">Google Maps will pick the nearest one</div>'
      : `<div class="meta">Nearest Walmart${l.address ? ', ' + esc(l.address) : ''}</div>`;
    return `<div class="leg"><div class="badge${store ? ' store' : ''}">${letter(i)}</div>
      <div><div class="addr">${esc(store ? l.name : l.address)}</div>${sub}${meta}</div></div>`;
  }).join('');
  if (reveal) {
    renderAddStop(plan);
    setSaveStatus('');
    go('summary');
  }
}

const customerLegs = plan => plan.legs.filter(l => l.kind === 'stop');

function renderAddStop(plan) {
  const stops = customerLegs(plan);
  $('new-pos').innerHTML = '<option value="0">First stop</option>' +
    stops.map((l, i) => `<option value="${i + 1}">After stop ${letter(i)}</option>`).join('');
  $('new-pos').value = String(stops.length);
  $('add-error').hidden = true;
}

function mapsUrl(queries) {
  const enc = encodeURIComponent;
  let query = 'api=1&travelmode=driving&destination=' + enc(queries[queries.length - 1]);
  if (queries.length > 1) query += '&waypoints=' + queries.slice(0, -1).map(enc).join('%7C');
  return { web: 'https://www.google.com/maps/dir/?' + query, query };
}

function openMaps(queries) {
  const { web, query } = mapsUrl(queries);
  if (/Android/i.test(navigator.userAgent)) {
    const fallback = encodeURIComponent(web);
    window.location.href =
      `intent://www.google.com/maps/dir/?${query}#Intent;scheme=https;package=com.google.android.apps.maps;S.browser_fallback_url=${fallback};end`;
  } else {
    window.open(web, '_blank', 'noopener');
  }
}

function renderSettings() {
  $('version').textContent = 'Spark Route version ' + APP_VERSION;
  const build = (items, group, current, swatch) => items.map(o => `
    <button class="option" role="radio" aria-checked="${o.id === current}" data-group="${group}" data-id="${o.id}">
      ${swatch ? `<span class="swatch" style="background:${o.bg};border-color:${o.accent}"></span>` : ''}
      <span>${o.label}</span>
    </button>`).join('');
  $('theme-options').innerHTML = build(THEMES, 'theme', settings.theme, true);
  $('unit-options').innerHTML = build(UNITS, 'units', settings.units, false);
  updateAccountUI();
}

$('settings').addEventListener('click', e => {
  const btn = e.target.closest('.option');
  if (!btn || !btn.dataset.group) return;
  saveSetting(btn.dataset.group, btn.dataset.id);
  if (btn.dataset.group === 'theme') applyTheme();
  if (btn.dataset.group === 'units' && currentPlan) renderSummary(currentPlan, false);
  renderSettings();
});

$('gear').addEventListener('click', () => { renderSettings(); go('settings'); });
$('settings-done').addEventListener('click', () => go(nav.returnTo || 'home'));

// ---- Accounts (Firebase: email and password, Google, and saved routes) ----
const acct = { status: 'off', fb: null, user: null, resolved: false, busy: false };
let authMode = 'signin';

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error('Could not load ' + src));
    document.head.appendChild(s);
  });
}

async function initAccounts() {
  const cfg = window.SPARK_ROUTE_FIREBASE;
  if (!cfg || !cfg.apiKey) {
    acct.status = 'off';
    updateAccountUI();
    return;
  }
  acct.status = 'loading';
  updateAccountUI();
  try {
    const base = 'https://www.gstatic.com/firebasejs/10.14.1/';
    await loadScript(base + 'firebase-app-compat.js');
    await Promise.all([loadScript(base + 'firebase-auth-compat.js'), loadScript(base + 'firebase-firestore-compat.js')]);
    firebase.initializeApp(cfg);
    acct.fb = { auth: firebase.auth(), db: firebase.firestore() };
    acct.status = 'ready';
    acct.fb.auth.onAuthStateChanged(u => {
      acct.user = u;
      acct.resolved = true;
      updateAccountUI();
    });
  } catch (e) {
    console.warn('Spark Route: accounts unavailable', e);
    acct.status = 'error';
  }
  updateAccountUI();
}

function updateAccountUI() {
  const home = $('home-account');
  const box = $('account-options');
  if (acct.status === 'loading' || (acct.status === 'ready' && !acct.resolved)) {
    home.innerHTML = '';
    box.innerHTML = '<p class="acct-email">Checking your account…</p>';
    return;
  }
  if (acct.user) {
    const email = esc(acct.user.email || 'your account');
    home.innerHTML = `<div class="acct-email">Signed in as ${email}</div><button class="link" data-act="open-routes">Saved routes</button>`;
    box.innerHTML = `<p class="acct-email">Signed in as ${email}</p>
      <button class="option" data-act="open-routes"><span>Saved routes</span></button>
      <button class="option" data-act="sign-out"><span>Sign out</span></button>`;
  } else {
    home.innerHTML = '<button class="link" data-act="open-auth">Sign in to save your routes</button>';
    box.innerHTML = '<button class="option" data-act="open-auth"><span>Sign in or create an account</span></button>';
  }
}

function unavailableMessage() {
  if (acct.status === 'off') return 'Accounts aren\'t connected yet. Add your Firebase settings to firebase-config.js (steps are in the README).';
  if (acct.status === 'loading') return 'Sign-in is still loading. Try again in a moment.';
  return 'Couldn\'t load the sign-in service. Check your connection and try again.';
}

function authMessage(err) {
  const map = {
    'auth/invalid-email': 'Enter a valid email address.',
    'auth/user-not-found': 'Email or password is wrong.',
    'auth/wrong-password': 'Email or password is wrong.',
    'auth/invalid-credential': 'Email or password is wrong.',
    'auth/email-already-in-use': 'An account with that email already exists. Sign in instead.',
    'auth/weak-password': 'Use at least 6 characters for your password.',
    'auth/too-many-requests': 'Too many attempts. Wait a few minutes and try again.',
    'auth/network-request-failed': 'Couldn\'t reach the sign-in service. Check your connection.',
    'auth/popup-blocked': 'Your browser blocked the Google window. Allow pop-ups for this site and try again.',
    'auth/unauthorized-domain': 'This site isn\'t approved for sign-in yet. Add it under Authorized domains in Firebase Authentication.',
    'auth/operation-not-allowed': 'This sign-in method isn\'t turned on in Firebase yet.',
    'auth/account-exists-with-different-credential': 'That email already has an account with a different sign-in method.',
  };
  return map[err && err.code] || 'Something went wrong. Try again.';
}

const authError = msg => { $('auth-error').textContent = msg; $('auth-error').hidden = false; };
const authInfo = msg => { $('auth-info').textContent = msg; $('auth-info').hidden = false; };
function clearAuthMessages() { $('auth-error').hidden = true; $('auth-info').hidden = true; }

function setAuthMode(mode) {
  authMode = mode;
  const signup = mode === 'signup';
  const reset = mode === 'reset';
  $('auth-title').textContent = signup ? 'Create account' : reset ? 'Reset password' : 'Sign in';
  $('pw-block').hidden = reset;
  $('pw2-block').hidden = !signup;
  $('forgot').hidden = mode !== 'signin';
  $('auth-social').hidden = reset;
  $('auth-submit').textContent = signup ? 'Create account' : reset ? 'Send reset email' : 'Sign in';
  $('auth-switch').textContent = signup ? 'Already have an account? Sign in' : reset ? 'Back to sign in' : 'New here? Create an account';
  $('auth-pw').autocomplete = signup ? 'new-password' : 'current-password';
  clearAuthMessages();
}

function openAuth() {
  setAuthMode('signin');
  ['auth-pw', 'auth-pw2'].forEach(id => { $(id).value = ''; $(id).type = 'password'; });
  document.querySelectorAll('.show').forEach(b => { b.textContent = 'Show'; b.setAttribute('aria-pressed', 'false'); });
  if (acct.status === 'off' || acct.status === 'error') authError(unavailableMessage());
  go('auth');
}

document.querySelectorAll('.show').forEach(btn => btn.addEventListener('click', () => {
  const input = $(btn.dataset.target);
  const showing = input.type === 'password';
  input.type = showing ? 'text' : 'password';
  btn.textContent = showing ? 'Hide' : 'Show';
  btn.setAttribute('aria-pressed', String(showing));
}));

['auth-email', 'auth-pw', 'auth-pw2'].forEach(id => $(id).addEventListener('input', clearAuthMessages));
$('auth-switch').addEventListener('click', () => setAuthMode(authMode === 'signin' ? 'signup' : 'signin'));
$('forgot').addEventListener('click', () => setAuthMode('reset'));

async function runAuth(task, busyButton, busyLabel) {
  if (acct.busy) return;
  acct.busy = true;
  const label = busyButton.textContent;
  busyButton.textContent = busyLabel;
  try {
    await task();
    return true;
  } catch (err) {
    if (!err || err.code !== 'auth/popup-closed-by-user' && err.code !== 'auth/cancelled-popup-request') authError(authMessage(err));
    return false;
  } finally {
    acct.busy = false;
    busyButton.textContent = label;
  }
}

$('auth-form').addEventListener('submit', async e => {
  e.preventDefault();
  if (acct.busy) return;
  clearAuthMessages();
  const email = $('auth-email').value.trim();
  const pw = $('auth-pw').value;
  const pw2 = $('auth-pw2').value;
  if (!/^\S+@\S+\.\S+$/.test(email)) return authError('Enter a valid email address.');
  if (authMode !== 'reset') {
    if (!pw) return authError('Enter your password.');
    if (authMode === 'signup') {
      if (pw.length < 6) return authError('Use at least 6 characters for your password.');
      if (pw !== pw2) return authError('The passwords don\'t match.');
    }
  }
  if (!acct.fb) return authError(unavailableMessage());
  const auth = acct.fb.auth;
  const ok = await runAuth(async () => {
    if (authMode === 'signin') await auth.signInWithEmailAndPassword(email, pw);
    else if (authMode === 'signup') await auth.createUserWithEmailAndPassword(email, pw);
    else await auth.sendPasswordResetEmail(email);
  }, $('auth-submit'), 'Please wait…');
  if (!ok) return;
  if (authMode === 'reset') return authInfo('Check your email for a link to reset your password.');
  $('auth-pw').value = '';
  $('auth-pw2').value = '';
  go('home');
});

$('google').addEventListener('click', async () => {
  clearAuthMessages();
  if (!acct.fb) return authError(unavailableMessage());
  const ok = await runAuth(
    () => acct.fb.auth.signInWithPopup(new firebase.auth.GoogleAuthProvider()),
    $('google'), 'Opening Google…',
  );
  if (ok) go('home');
});

async function signOut() {
  if (!acct.fb) return;
  try { await acct.fb.auth.signOut(); } catch (e) { /* ignore */ }
  routeRef = { id: null };
  setSaveStatus('');
}

const routesCol = () => acct.fb.db.collection('users').doc(acct.user.uid).collection('routes');

function dbMessage(e) {
  if (e && e.code === 'permission-denied') return 'Couldn\'t save. Publish the Firestore rules from the README.';
  if (e && (e.code === 'unavailable' || e.code === 'deadline-exceeded')) return 'Couldn\'t save. Check your connection.';
  return 'Couldn\'t save this route.';
}

// Saves the customer addresses (the Walmart stop is worked out fresh each time). One document per route.
function saveRoute(addresses) {
  if (!acct.user || !acct.fb) return;
  const ref = routeRef;
  ref.queue = (ref.queue || Promise.resolve()).then(async () => {
    const stamp = firebase.firestore.FieldValue.serverTimestamp();
    try {
      if (ref.id) await routesCol().doc(ref.id).set({ addresses, updatedAt: stamp }, { merge: true });
      else ref.id = (await routesCol().add({ addresses, createdAt: stamp, updatedAt: stamp })).id;
      if (ref === routeRef) setSaveStatus('Saved to your account');
    } catch (e) {
      if (ref === routeRef) setSaveStatus(dbMessage(e));
    }
  });
}

const savedRoutes = new Map();

async function showRoutes() {
  if (!acct.user || !acct.fb) return openAuth();
  $('routes-list').innerHTML = '';
  $('routes-empty').hidden = true;
  $('routes-error').hidden = true;
  go('routes');
  const my = job;
  try {
    const snap = await routesCol().orderBy('updatedAt', 'desc').limit(50).get();
    if (my !== job || nav.screen !== 'routes') return;
    savedRoutes.clear();
    snap.docs.forEach(d => savedRoutes.set(d.id, d.data()));
    $('routes-empty').hidden = snap.docs.length > 0;
    $('routes-list').innerHTML = snap.docs.map(d => {
      const data = d.data();
      const list = data.addresses || [];
      const when = data.updatedAt && data.updatedAt.toDate
        ? data.updatedAt.toDate().toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
        : '';
      return `<div class="route-card">
        <button class="route-open" data-id="${esc(d.id)}">
          <div class="addr">${esc(list[0] || 'Saved route')}</div>
          <div class="meta">${list.length} stop${list.length === 1 ? '' : 's'} plus Walmart</div>
          <div class="meta">${esc(when)}</div>
        </button>
        <button class="route-del" data-id="${esc(d.id)}">Delete</button>
      </div>`;
    }).join('');
  } catch (e) {
    $('routes-error').textContent = e && e.code === 'permission-denied'
      ? 'Saved routes aren\'t set up yet. Publish the Firestore rules from the README.'
      : 'Couldn\'t load your saved routes. Check your connection and try again.';
    $('routes-error').hidden = false;
  }
}

async function openSavedRoute(id) {
  const data = savedRoutes.get(id);
  const addresses = data && data.addresses;
  if (!addresses || !addresses.length) return;
  const my = ++job;
  go('working');
  const setMsg = t => { if (my === job) $('working-msg').textContent = t; };
  try {
    const plan = await buildPlan(addresses, setMsg);
    if (my !== job) return;
    routeRef = { id };
    currentPlan = plan;
    renderSummary(plan);
    setSaveStatus('Saved to your account');
  } catch (e) {
    if (my === job) fail('Couldn\'t open that route. Check your connection and try again.');
  }
}

$('routes-list').addEventListener('click', async e => {
  const open = e.target.closest('.route-open');
  if (open) return openSavedRoute(open.dataset.id);
  const del = e.target.closest('.route-del');
  if (!del) return;
  if (!del.dataset.armed) {
    del.dataset.armed = '1';
    del.textContent = 'Tap again to delete';
    setTimeout(() => { delete del.dataset.armed; del.textContent = 'Delete'; }, 3000);
    return;
  }
  try {
    await routesCol().doc(del.dataset.id).delete();
    savedRoutes.delete(del.dataset.id);
    if (routeRef.id === del.dataset.id) routeRef = { id: null };
    del.closest('.route-card').remove();
    $('routes-empty').hidden = savedRoutes.size > 0;
  } catch (err) {
    $('routes-error').textContent = 'Couldn\'t delete that route. Try again.';
    $('routes-error').hidden = false;
  }
});

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const act = el.dataset.act;
  if (act === 'open-auth') openAuth();
  else if (act === 'open-routes') showRoutes();
  else if (act === 'sign-out') signOut();
  else if (act === 'home') go('home');
});

// ---- Main flow ----
applyTheme();
updateAccountUI();
initAccounts();

$('add').addEventListener('click', () => $('file').click());

$('file').addEventListener('change', async e => {
  const files = [...e.target.files];
  e.target.value = '';
  if (!files.length) return;
  const my = ++job;
  go('working');
  const setMsg = t => { if (my === job) $('working-msg').textContent = t; };
  try {
    setMsg('Reading screenshot…');
    const { addresses, missing } = await readScreenshots(files, p => setMsg(`Reading screenshot… ${p}%`));
    if (my !== job) return;
    if (!addresses.length) return fail('No addresses found. Use a clear screenshot of the drop-off list.');
    if (addresses.length > MAX_CUSTOMER_STOPS) {
      return fail(`Found ${addresses.length} addresses. The limit is ${MAX_CUSTOMER_STOPS}, because stop D is always your nearest Walmart.`);
    }
    const plan = await buildPlan(addresses, setMsg);
    if (my !== job) return;
    if (missing > 0) plan.warn = `Only ${addresses.length} of ${addresses.length + missing} addresses could be read. Add the missing stop below.`;
    routeRef = { id: null };
    currentPlan = plan;
    renderSummary(plan);
    saveRoute(addresses);
  } catch (err) {
    if (my === job) fail('Couldn\'t read that screenshot. Check your connection and try again.');
  }
});

$('new-stop').addEventListener('input', () => { $('add-error').hidden = true; });

$('add-stop-form').addEventListener('submit', async e => {
  e.preventDefault();
  const err = $('add-error');
  const text = $('new-stop').value.trim().replace(/\s+/g, ' ');
  const showError = msg => { err.textContent = msg; err.hidden = false; };
  if (!currentPlan) return;
  const addresses = customerLegs(currentPlan).map(l => l.address);
  if (!text) return showError('Enter an address, like 141 Marquis Common SE, Calgary, AB');
  if (addresses.length >= MAX_CUSTOMER_STOPS) return showError(`The limit is ${MAX_CUSTOMER_STOPS} stops. Stop D is always your nearest Walmart.`);
  addresses.splice(Number($('new-pos').value), 0, text);
  $('new-stop').value = '';
  const my = ++job;
  go('working');
  const setMsg = t => { if (my === job) $('working-msg').textContent = t; };
  try {
    const plan = await buildPlan(addresses, setMsg);
    if (my !== job) return;
    currentPlan = plan;
    renderSummary(plan);
    saveRoute(addresses);
  } catch (error) {
    if (my === job) fail('Couldn\'t update the route. Check your connection and try again.');
  }
});

$('open').addEventListener('click', () => {
  if (!currentPlan) return;
  openMaps(currentPlan.legs.map(l => l.query));
  currentPlan = null;
  routeRef = { id: null };
  setTimeout(() => go('home'), 400);
});

$('back').addEventListener('click', () => go('home'));

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
