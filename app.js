'use strict';

const APP_VERSION = '1.5';
const MAX_STOPS = 4;
const PROVINCES = /\b(AB|BC|SK|MB|ON|QC|NB|NS|NL|PE|YT|NT|NU)\b/;
const TAIL = /(?:[A-Za-z0-9] ?){6}$/;
const TO_DIGIT = { O: '0', I: '1', L: '1', S: '5', B: '8', Z: '2' };
const TO_LETTER = { 5: 'S', 8: 'B', 2: 'Z' };

const $ = id => document.getElementById(id);
const screens = ['home', 'working', 'summary', 'error', 'settings'];
let currentPlan = null;
let lastScreen = 'home';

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

function show(name) {
  screens.forEach(s => { $(s).hidden = s !== name; });
  if (name !== 'settings') lastScreen = name;
  $('gear').hidden = name === 'working' || name === 'settings';
  window.scrollTo(0, 0);
}

function fail(message) {
  $('error-msg').textContent = message;
  show('error');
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

async function buildPlan(addresses, setMsg) {
  const legs = addresses.map(address => ({ address, minutes: null, km: null, arrival: null }));
  let note = null;
  try {
    setMsg('Getting your location…');
    const here = await currentLocation();
    setMsg('Finding locations…');
    const points = [here];
    const approxStops = [];
    for (let i = 0; i < addresses.length; i++) {
      const p = await geocode(addresses[i]);
      if (!p) throw new Error(`Couldn't find stop ${String.fromCharCode(65 + i)} on the map, so travel times are unavailable.`);
      if (p.approx) approxStops.push(String.fromCharCode(65 + i));
      points.push(p);
    }
    setMsg('Calculating arrival times…');
    const times = await driveLegs(points);
    let clock = Date.now();
    times.forEach((t, i) => {
      clock += t.seconds * 1000;
      legs[i].minutes = Math.round(t.seconds / 60);
      legs[i].km = t.meters / 1000;
      legs[i].arrival = new Date(clock);
    });
    if (approxStops.length) {
      note = `Times for stop${approxStops.length > 1 ? 's' : ''} ${approxStops.join(', ')} are approximate because the exact address wasn't found on the map.`;
    }
  } catch (e) {
    note = (e.message || 'Travel times are unavailable.') + ' You can still open the route in Google Maps.';
  }
  return { legs, note };
}

function esc(s) {
  return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function renderSummary(plan, reveal = true) {
  const timed = plan.legs.every(l => l.minutes !== null);
  if (timed) {
    const min = plan.legs.reduce((a, l) => a + l.minutes, 0);
    const km = plan.legs.reduce((a, l) => a + l.km, 0);
    $('totals').textContent = `${min} min, ${fmtDist(km)} in total`;
  } else {
    $('totals').textContent = `${plan.legs.length} stop${plan.legs.length === 1 ? '' : 's'}, in screenshot order`;
  }
  const noteText = [plan.warn, plan.note].filter(Boolean).join(' ');
  $('note').hidden = !noteText;
  $('note').textContent = noteText;
  $('legs').innerHTML = plan.legs.map((l, i) => {
    const meta = l.minutes === null
      ? ''
      : `<div class="meta">${i === 0 ? 'From your location: ' : ''}${l.minutes} min, ${fmtDist(l.km)}</div>
         <div class="eta">Arrive around ${l.arrival.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</div>`;
    return `<div class="leg"><div class="badge">${String.fromCharCode(65 + i)}</div>
      <div><div class="addr">${esc(l.address)}</div>${meta}</div></div>`;
  }).join('');
  if (reveal) {
    renderAddStop(plan);
    show('summary');
  }
}

function renderAddStop(plan) {
  const letter = i => String.fromCharCode(65 + i);
  $('new-pos').innerHTML = '<option value="0">First stop</option>' +
    plan.legs.map((l, i) => `<option value="${i + 1}">After stop ${letter(i)}</option>`).join('');
  $('new-pos').value = String(plan.legs.length);
  $('add-error').hidden = true;
}

function mapsUrl(addresses) {
  const enc = encodeURIComponent;
  let query = 'api=1&travelmode=driving&destination=' + enc(addresses[addresses.length - 1]);
  if (addresses.length > 1) query += '&waypoints=' + addresses.slice(0, -1).map(enc).join('%7C');
  return { web: 'https://www.google.com/maps/dir/?' + query, query };
}

function openMaps(addresses) {
  const { web, query } = mapsUrl(addresses);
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
}

$('settings').addEventListener('click', e => {
  const btn = e.target.closest('.option');
  if (!btn) return;
  saveSetting(btn.dataset.group, btn.dataset.id);
  if (btn.dataset.group === 'theme') applyTheme();
  if (btn.dataset.group === 'units' && currentPlan) renderSummary(currentPlan, false);
  renderSettings();
});

$('gear').addEventListener('click', () => { renderSettings(); show('settings'); });
$('settings-done').addEventListener('click', () => show(lastScreen));

applyTheme();

$('add').addEventListener('click', () => $('file').click());

$('file').addEventListener('change', async e => {
  const files = [...e.target.files];
  e.target.value = '';
  if (!files.length) return;
  show('working');
  const setMsg = t => { $('working-msg').textContent = t; };
  try {
    setMsg('Reading screenshot…');
    const { addresses, missing } = await readScreenshots(files, p => setMsg(`Reading screenshot… ${p}%`));
    if (!addresses.length) return fail('No addresses found. Use a clear screenshot of the drop-off list.');
    if (addresses.length > MAX_STOPS) return fail(`Found ${addresses.length} addresses. The limit is ${MAX_STOPS}.`);
    currentPlan = await buildPlan(addresses, setMsg);
    if (missing > 0) {
      currentPlan.warn = `Only ${addresses.length} of ${addresses.length + missing} addresses could be read. Add the missing stop below.`;
    }
    renderSummary(currentPlan);
  } catch (err) {
    fail('Couldn\'t read that screenshot. Check your connection and try again.');
  }
});

$('new-stop').addEventListener('input', () => { $('add-error').hidden = true; });

$('add-stop-form').addEventListener('submit', async e => {
  e.preventDefault();
  const err = $('add-error');
  const text = $('new-stop').value.trim().replace(/\s+/g, ' ');
  const showError = msg => { err.textContent = msg; err.hidden = false; };
  if (!currentPlan) return;
  if (!text) return showError('Enter an address, like 141 Marquis Common SE, Calgary, AB');
  if (currentPlan.legs.length >= MAX_STOPS) return showError(`The limit is ${MAX_STOPS} stops.`);
  const addresses = currentPlan.legs.map(l => l.address);
  addresses.splice(Number($('new-pos').value), 0, text);
  $('new-stop').value = '';
  show('working');
  const setMsg = t => { $('working-msg').textContent = t; };
  try {
    currentPlan = await buildPlan(addresses, setMsg);
    renderSummary(currentPlan);
  } catch (error) {
    fail('Couldn\'t update the route. Check your connection and try again.');
  }
});

$('open').addEventListener('click', () => {
  if (!currentPlan) return;
  openMaps(currentPlan.legs.map(l => l.address));
  currentPlan = null;
  setTimeout(() => show('home'), 400);
});

$('back').addEventListener('click', () => show('home'));

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
