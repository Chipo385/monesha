import { SITE_DEFAULTS, SOILS, TEXTURES, scoreCrops } from './suitability.js';
import { $, $$, initPage, bindForm } from './common.js';

initPage('.section__head, .split__text, .viewer, .fit, .shot, .pillars li, .road li, .facts li');

const REDUCED = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const TOUCH = window.matchMedia('(pointer: coarse)').matches;
if (TOUCH) $$('[data-touch-text]').forEach((el) => { el.textContent = el.dataset.touchText; });

/* Loading placeholders clear when their 3D view draws its first frame */
document.addEventListener('twin:ready', (e) => e.target.closest('.is-loading')?.classList.remove('is-loading'));

/* Range fill (WebKit track colouring) */
function paintRange(el) {
  const p = ((el.value - el.min) / (el.max - el.min)) * 100;
  el.style.setProperty('--fill', `${p}%`);
}
$$('input[type="range"]').forEach((el) => { paintRange(el); el.addEventListener('input', () => paintRange(el)); });

const feed = $('.feed');
if (REDUCED) feed?.classList.add('is-in');
else if (feed) new IntersectionObserver(([e], o) => {
  if (!e.isIntersecting) return;
  feed.classList.add('is-in');
  $$('li', feed).forEach((li, i) => { li.style.transitionDelay = `${i * 90}ms`; });
  o.disconnect();
}, { threshold: 0.3 }).observe(feed);

/* Before / after */
const ba = $('#ba');
if (ba) initCompare();
function initCompare() {

const baRange = $('.ba__range', ba);
const setPos = (v) => { ba.style.setProperty('--pos', `${v}%`); ba.classList.toggle('is-left', v < 22); ba.classList.toggle('is-right', v > 78); };
baRange.addEventListener('input', () => { ba.dataset.touched = '1'; setPos(+baRange.value); });
/** When the comparison first comes into view, sweep the handle once so visitors see it can be dragged. */
function hintCompare() {
  if (REDUCED || ba.dataset.touched) return;
  const keys = [50, 32, 68, 50], dur = 1800, t0 = performance.now();
  const step = (t) => {
    if (ba.dataset.touched) return;
    const f = Math.min(1, (t - t0) / dur), seg = f * (keys.length - 1), i = Math.min(keys.length - 2, Math.floor(seg));
    const e = 0.5 - 0.5 * Math.cos((seg - i) * Math.PI);
    const v = keys[i] + (keys[i + 1] - keys[i]) * e;
    setPos(v); baRange.value = v;
    if (f < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

new IntersectionObserver(([e], o) => {
  if (!e.isIntersecting) return;
  o.disconnect();
  $('#ba-after').decode().catch(() => {}).then(() => setTimeout(hintCompare, 300));
}, { threshold: 0.6 }).observe(ba);
}

/* Crop suitability */
if ($('#fit-list')) initFit();
function initFit() {
const fitInputs = { rain: $('#f-rain'), ph: $('#f-ph'), water: $('#f-water'), drain: $('#f-drain'), soil: $('#f-soil'), texture: $('#f-tex') };
const DRAIN = ['Poor', 'Moderate', 'Free'];
fitInputs.rain.value = SITE_DEFAULTS.rain; fitInputs.ph.value = SITE_DEFAULTS.ph;
fitInputs.water.value = SITE_DEFAULTS.water; fitInputs.drain.value = SITE_DEFAULTS.drain;
fitInputs.soil.innerHTML = Object.entries(SOILS).map(([k, s]) => `<option value="${k}">${s.name}</option>`).join('');
fitInputs.texture.innerHTML = TEXTURES.map((t, n) => `<option value="${n}">${t}</option>`).join('');
fitInputs.soil.value = SITE_DEFAULTS.soil; fitInputs.texture.value = SITE_DEFAULTS.texture;
const fitList = $('#fit-list');
function renderFit() {
  const site = { rain: +fitInputs.rain.value, ph: +fitInputs.ph.value, water: +fitInputs.water.value, drain: +fitInputs.drain.value, soil: fitInputs.soil.value, texture: +fitInputs.texture.value };
  $('#o-rain').textContent = `${site.rain} mm`;
  $('#o-ph').textContent = site.ph.toFixed(1);
  $('#o-water').textContent = `${site.water} m³/h`;
  $('#o-drain').textContent = DRAIN[site.drain];
  const ranked = scoreCrops(site);
  // Keep DOM nodes and reorder, so bars animate rather than flicker
  ranked.forEach((r, i) => {
    let li = fitList.querySelector(`[data-crop="${r.id}"]`);
    if (!li) {
      li = document.createElement('li');
      li.className = 'fit__item'; li.dataset.crop = r.id;
      li.innerHTML = `<span class="fit__rank"></span><span class="fit__name">${r.name}<small>${r.kind}</small></span><span class="fit__score"></span><span class="fit__bar"><i></i></span><span class="fit__why"></span>`;
    }
    li.querySelector('.fit__rank').textContent = String(i + 1).padStart(2, '0');
    li.querySelector('.fit__score').textContent = r.score;
    li.querySelector('.fit__bar i').style.width = `${r.score}%`;
    li.querySelector('.fit__why').textContent = r.why;
    li.querySelector('.fit__why').hidden = i > 2;
    fitList.appendChild(li);
  });
}
Object.values(fitInputs).forEach((el) => el.addEventListener('input', renderFit));
renderFit();
}

/* Contact form: two short steps, with an optional map pin for the land */
const form = $('#contact-form');
if (form) initContact();
function initContact() {

const steps = $$('.form__step', form), progress = $$('.form__steps li', form);
const goStep = (n) => {
  steps.forEach((f) => { f.hidden = +f.dataset.step !== n; });
  progress.forEach((li, i) => {
    if (i === n - 1) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
    li.classList.toggle('is-done', i < n - 1);
  });
  $('input, select, textarea', steps[n - 1])?.focus({ preventScroll: true });
};
$('[data-next]', form).addEventListener('click', () => {
  const invalid = $$('input, select, textarea', steps[0]).some((el) => el.willValidate && !el.checkValidity());
  if (invalid) { form.requestSubmit(); return; } // runs validation and shows the errors
  $$('.field__err', steps[0]).forEach((n) => { n.textContent = ''; });
  $$('[aria-invalid]', steps[0]).forEach((el) => { el.removeAttribute('aria-invalid'); el.removeAttribute('aria-describedby'); });
  $('.form__status', form).textContent = '';
  goStep(2);
});
$('[data-back]', form).addEventListener('click', () => goStep(1));

const lat = $('[name="lat"]', form), lng = $('[name="lng"]', form), pinVal = $('#pin-val');
let map = null, marker = null;
// Boundary: tap each corner; the area is worked out on the curved earth
const bInput = $('[name="boundary"]', form), haInput = $('[name="hectares"]', form);
const drawBtn = $('[data-draw]', form), undoBtn = $('[data-draw-undo]', form), clearBtn = $('[data-draw-clear]', form), areaOut = $('#pin-area');
let drawing = false, corners = [], shape = null;
const ringHa = (pts) => {
  if (pts.length < 3) return 0;
  const R = 6378137, rad = Math.PI / 180;
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [la1, ln1] = pts[i], [la2, ln2] = pts[(i + 1) % pts.length];
    a += (ln2 - ln1) * rad * (2 + Math.sin(la1 * rad) + Math.sin(la2 * rad));
  }
  return Math.abs(a * R * R / 2) / 1e4;
};
function drawShape() {
  const L = window.L;
  if (!map || !L) return;
  shape?.remove();
  shape = corners.length > 1 ? (corners.length > 2 ? L.polygon(corners, { color: '#c6f36b', weight: 2, fillOpacity: 0.18 }) : L.polyline(corners, { color: '#c6f36b', weight: 2 })).addTo(map) : null;
  const ha = ringHa(corners), huge = ha > 100000;
  const haText = ha < 10 ? ha.toFixed(1) : Math.round(ha).toLocaleString('en-GB');
  areaOut.textContent = corners.length > 2
    ? (huge ? `About ${haText} ha: far bigger than a farm. Zoom in close and draw again.` : `About ${haText} ha · ${corners.length} corners`)
    : corners.length ? `${corners.length} corner${corners.length > 1 ? 's' : ''}: keep tapping` : '';
  bInput.value = corners.length > 2 && !huge ? corners.map(([a, b]) => `${a.toFixed(5)} ${b.toFixed(5)}`).join('; ') : '';
  if (corners.length > 2 && !huge && (!haInput.value || haInput.dataset.auto)) { haInput.value = ha < 10 ? ha.toFixed(1) : Math.round(ha); haInput.dataset.auto = '1'; }
  undoBtn.hidden = clearBtn.hidden = !corners.length;
}
haInput.addEventListener('input', () => { delete haInput.dataset.auto; });
drawBtn.addEventListener('click', () => {
  drawing = !drawing;
  drawBtn.setAttribute('aria-pressed', String(drawing));
  drawBtn.textContent = drawing ? 'Done drawing' : 'Draw the boundary';
  if (drawing && map) {
    if (lat.value) map.setView([+lat.value, +lng.value], Math.max(map.getZoom(), 15));
    else if (map.getZoom() < 13) { drawing = false; drawBtn.setAttribute('aria-pressed', 'false'); drawBtn.textContent = 'Draw the boundary'; $('#pin-hint').textContent = 'Zoom in close to your land first (search above, or zoom the map), then press Draw the boundary.'; return; }
  }
  $('#pin-hint').textContent = drawing ? 'Tap each corner of the land in turn. The area updates as you go.' : 'Tap the map to place the pin. Or draw the boundary: tap each corner of the land. Search and map use OpenStreetMap.';
  if (!drawing && corners.length > 2 && !lat.value) {
    const c = corners.reduce((s, [a, b]) => [s[0] + a / corners.length, s[1] + b / corners.length], [0, 0]);
    setPin(c[0], c[1], { note: ' (middle of the boundary)' });
  }
});
undoBtn.addEventListener('click', () => { corners.pop(); drawShape(); });
clearBtn.addEventListener('click', () => { corners = []; drawShape(); });
function setPin(la, ln, { pan = false, note = '' } = {}) {
  lat.value = la.toFixed(5); lng.value = ln.toFixed(5);
  pinVal.textContent = `Pinned ${Math.abs(la).toFixed(4)}°${la < 0 ? 'S' : 'N'}, ${Math.abs(ln).toFixed(4)}°${ln < 0 ? 'W' : 'E'}${note}${la < -18.2 || la > -8 || ln < 21.8 || ln > 33.8 ? '. This is outside Zambia: please check.' : ''}`;
  const check = $('#pin-check'); check.href = `https://www.google.com/maps?q=${lat.value},${lng.value}`; check.hidden = false;
  if (map) {
    if (marker) marker.setLatLng([la, ln]);
    else marker = window.L.circleMarker([la, ln], { radius: 9, color: '#11160a', weight: 2, fillColor: '#c6f36b', fillOpacity: 1 }).addTo(map);
    if (pan) map.setView([la, ln], Math.max(map.getZoom(), 12));
  }
}
function loadLeaflet() {
  if (window.L) return Promise.resolve();
  const load = (el) => new Promise((res, rej) => { el.onload = res; el.onerror = rej; document.head.append(el); });
  return Promise.all([
    load(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css' })),
    load(Object.assign(document.createElement('script'), { src: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js' })),
  ]);
}
const mapBtn = $('[data-pin-map]', form), tools = $('#pin-tools'), results = $('#pin-results');
async function openMap() {
  tools.hidden = false; mapBtn.textContent = 'Hide map'; mapBtn.setAttribute('aria-expanded', 'true');
  try { await loadLeaflet(); } catch { pinVal.textContent = 'The map could not load. Paste coordinates or describe the place instead.'; return; }
  if (!map) {
    const L = window.L;
    map = L.map($('#pin-map'), { scrollWheelZoom: false }).setView([-14.2, 28.3], 6); // Zambia
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '&copy; OpenStreetMap contributors' }).addTo(map);
    map.on('click', (ev) => { if (drawing) { corners.push([ev.latlng.lat, ev.latlng.lng]); drawShape(); } else setPin(ev.latlng.lat, ev.latlng.lng); });
    if (lat.value) setPin(+lat.value, +lng.value, { pan: true });
  }
  setTimeout(() => map.invalidateSize(), 50);
}
mapBtn.addEventListener('click', () => {
  if (tools.hidden) openMap();
  else { tools.hidden = true; mapBtn.textContent = 'Find it on a map'; mapBtn.setAttribute('aria-expanded', 'false'); }
});
$('[data-pin-here]', form).addEventListener('click', () => {
  if (!navigator.geolocation) { pinVal.textContent = 'Location is not available in this browser.'; return; }
  pinVal.textContent = 'Finding you…';
  navigator.geolocation.getCurrentPosition(
    (pos) => setPin(pos.coords.latitude, pos.coords.longitude, { pan: true, note: ` (accurate to about ${Math.round(pos.coords.accuracy)} m)` }),
    () => { pinVal.textContent = 'Could not get your location. Paste coordinates or use the map.'; },
    { enableHighAccuracy: true, timeout: 15000 },
  );
});
$('#pin-paste').addEventListener('input', (e) => {
  const t = e.target.value.trim();
  if (!t) return;
  if (/maps\.app\.goo\.gl|goo\.gl\/maps/.test(t)) { pinVal.textContent = 'Short links hide the coordinates. Open it in Google Maps, press and hold the spot, and copy the numbers.'; return; }
  const p = parsePlace(t);
  if (p) setPin(p[0], p[1], { pan: true }); else pinVal.textContent = 'No coordinates found yet. Example: -14.9821, 28.2310';
});
async function searchPlace() {
  const q = $('#pin-q').value.trim();
  if (!q) return;
  results.innerHTML = '<li>Searching…</li>';
  try {
    const list = await (await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=5&countrycodes=zm&q=${encodeURIComponent(q)}`)).json();
    results.innerHTML = list.length ? '' : '<li>Nothing found. Try the nearest town.</li>';
    list.forEach((r) => {
      const b = Object.assign(document.createElement('button'), { type: 'button', textContent: r.display_name });
      b.addEventListener('click', () => { setPin(+r.lat, +r.lon, { pan: true, note: ' (place centre: tap the map for the exact spot)' }); results.innerHTML = ''; });
      const li = document.createElement('li'); li.append(b); results.append(li);
    });
  } catch { results.innerHTML = '<li>Search is not available. Tap the map instead.</li>'; }
}
$('[data-pin-search]', form).addEventListener('click', searchPlace);
// Enter in the small location fields must not submit the enquiry
$('#pin-q').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); searchPlace(); } });
$('#pin-paste').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); });

bindForm(form, {
  onSent: () => { goStep(1); corners = []; drawShape(); lat.value = lng.value = ''; pinVal.textContent = ''; $('#pin-check').hidden = true; $('#pin-paste').value = ''; marker?.remove(); marker = null; },
  subject: (d) => `Site survey enquiry: ${d.get('location')}`,
  summary: (d) => [
    `Name: ${d.get('name')}`, `Phone: ${d.get('phone')}`, `Email: ${d.get('email') || '-'}`,
    `Organisation: ${d.get('org') || '-'}`, `Location: ${d.get('location')}`,
    `Map pin: ${d.get('lat') ? `${d.get('lat')}, ${d.get('lng')} (https://www.google.com/maps?q=${d.get('lat')},${d.get('lng')})` : '-'}`,
    `Hectares: ${d.get('hectares') || '-'}`, `Boundary (lat lng, corners in order): ${d.get('boundary') || '-'}`, `Land: ${d.get('status')}`,
    `Interested in: ${d.getAll('interest').join(', ') || '-'}`, '', d.get('message') || '',
  ].join('\n'),
});
}

/** Coordinates from "lat, lng", degrees-minutes-seconds, or a full Google Maps link. */
export function parsePlace(t) {
  const ok = (a, b) => (Number.isFinite(a) && Number.isFinite(b) && Math.abs(a) <= 90 && Math.abs(b) <= 180 ? [a, b] : null);
  let m = t.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/) || t.match(/[?&](?:q|ll|query|destination)=(-?\d+\.?\d*)(?:,|%2C)\+?(-?\d+\.?\d*)/i) || t.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
  if (m) return ok(+m[1], +m[2]);
  m = [...t.matchAll(/(\d+(?:\.\d+)?)\s*°\s*(?:(\d+(?:\.\d+)?)\s*['′’]\s*)?(?:(\d+(?:\.\d+)?)\s*["″”]\s*)?([NSEW])/gi)];
  if (m.length === 2) {
    const v = m.map((x) => (+x[1] + (+x[2] || 0) / 60 + (+x[3] || 0) / 3600) * (/[SW]/i.test(x[4]) ? -1 : 1));
    return /[EW]/i.test(m[0][4]) ? ok(v[1], v[0]) : ok(v[0], v[1]);
  }
  m = t.match(/^\s*\(?\s*(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)\s*\)?\s*$/);
  return m ? ok(+m[1], +m[2]) : null;
}

/* ------------------------------------------------------------------ */
/* 3D survey views                                                      */
/* Still pictures show first. The live 3D loads when it nears the       */
/* screen, or only on request in low-data mode (Data Saver, slow        */
/* networks, or the footer switch). The page works fully without WebGL. */
/* ------------------------------------------------------------------ */

const LITE_KEY = 'monesha-lite';
const store = {
  get() { try { return localStorage.getItem(LITE_KEY); } catch { return null; } },
  set(v) { try { localStorage.setItem(LITE_KEY, v); } catch { /* private mode */ } },
};
function wantsLite() {
  const saved = store.get();
  if (saved) return saved === '1';
  const c = navigator.connection;
  return !!(c && (c.saveData || /2g/.test(c.effectiveType || '')));
}
function webglOK() {
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; }
}

const html = document.documentElement;
const liteSwitch = $('#lite-switch');

function setLite(on) {
  html.classList.toggle('lite', on);
  if (liteSwitch) {
    liteSwitch.setAttribute('aria-checked', String(on));
    liteSwitch.querySelector('[data-state]').textContent = on ? 'On' : 'Off';
  }
}
liteSwitch?.addEventListener('click', () => {
  const on = !html.classList.contains('lite');
  store.set(on ? '1' : '0');
  setLite(on);
  if (!on) startScenes();
});
$$('[data-load3d]').forEach((b) => b.addEventListener('click', () => { setLite(false); startScenes(); }));

if (!webglOK()) {
  html.classList.add('no-webgl');
} else if (wantsLite()) {
  setLite(true);
} else {
  setLite(false);
  startScenes();
}

function startScenes() {
  startSurveySections();
}

/* Real survey hero: lidar points over the bare earth */
const farmCanvas = $('#farm-canvas');
if (farmCanvas && webglOK()) {
  const fmt = (n) => n.toLocaleString('en-GB');
  import('./farm3d.js').then(({ initFarm }) => {
    const farm = initFarm(farmCanvas, {
      low: TOUCH || html.classList.contains('lite'),
      drone: true, hud: true,
      labels: $('#fv-tags'),
      tip: $('#fv-tip'),
      onStats: (s, meta) => {
        $('#s-trees').textContent = fmt(s.trees);
        $('#s-height').textContent = `${s.height} m`;
        if ($('#s-relief')) $('#s-relief').textContent = `${s.relief} m`;
        if ($('#s-cover')) $('#s-cover').textContent = `${Math.round(s.cover * 100)}%`;
        $('#s-points').textContent = `${(meta.allPoints / 1e6).toFixed(2)} M`;
      },
      onProgress: (f) => { $('#fv-points').textContent = f < 1 ? `Streaming laser returns · ${Math.round(f * 100)}%` : 'Survey loaded · drag to turn it'; },
    });
    bindLayerSeg((name) => farm.setLayer(name));
    $$('[data-zoom]').forEach((b) => b.addEventListener('click', () => farm.zoom(b.dataset.zoom === 'in' ? 0.85 : 1.18)));
    bindInteract($('[data-interact]'), farm);
    $('#replay')?.addEventListener('click', () => farm.replay());
    bindTour(farm, farmCanvas);
    bindShare(farm, farmCanvas);
  }).catch((err) => { console.error('Survey viewer failed', err); html.classList.add('no-webgl'); });
}

/* Explore: the real survey in each section, built when it comes near the screen */
var surveyStarted; // var with no initial value: startScenes() runs before this line and sets it
function startSurveySections() {
  if (surveyStarted || !webglOK() || html.classList.contains('lite')) return;
  const underC = $('#under-canvas'), groundC = $('#ground-canvas');
  if (!underC && !groundC) return;
  surveyStarted = true;
  const near = (el, fn) => el && new IntersectionObserver(([e], o) => { if (e.isIntersecting) { o.disconnect(); fn(); } }, { rootMargin: '400px' }).observe(el);
  const load = (fn) => import('./farm3d.js').then(fn).catch((err) => { console.error('Survey view failed', err); });
  near(underC, () => load(({ initFarm }) => initUnder(initFarm, underC)));
  near(groundC, () => load(({ initFarm }) => initGround(initFarm, groundC)));
}
function bindViewerTools(k, v) {
  $$(`[data-zoom-for="${k}"]`).forEach((b) => b.addEventListener('click', () => v.zoom(b.dataset.dir === 'in' ? 0.85 : 1.18)));
  bindInteract($(`[data-interact-for="${k}"]`), v);
}
const SOIL_NAMES = { COSL: 'coarse sandy loam', SL: 'sandy loam', SCL: 'sandy clay loam', 'ST-LS': 'stony loamy sand', 'STV-LS': 'very stony loamy sand' };
const ROCK = ['WB', 'UWB', 'BR'];
function initUnder(initFarm, canvas) {
  const range = $('#cut');
  let cutOn = true;
  const v = initFarm(canvas, {
    trees: false, layer: 'under', hud: true, labels: $('#under-tags'),
    onCut: (info) => {
      if (!info) { $('#u-ground').textContent = 'Whole farm'; $('#u-ground-s').textContent = 'Turn the cut-away on to read along a line'; $('#u-soil').textContent = '—'; $('#u-soil-s').textContent = 'National soil survey for this land'; return; }
      $('#u-ground').textContent = `${Math.round(info.zmin)}–${Math.round(info.zmax)} m`;
      $('#u-ground-s').textContent = `Above sea level, ${Math.round(info.x_m)} m from the west edge · laser survey`;
      if (!info.shares) return;
      const groups = new Map();
      info.units.forEach((u, k) => {
        if (info.shares[k] < 0.02) return;
        const soil = u.horizons.filter((h) => !ROCK.includes(h.texture)), base = soil.at(-1).bottom_cm;
        const onRock = u.horizons.length > soil.length;
        const key = `${SOIL_NAMES[soil[0].texture] || soil[0].texture.toLowerCase()} ${onRock ? 'on weathered granite' : `${base} cm deep`}`;
        const g = groups.get(key) || { share: 0, lo: base, hi: base };
        g.share += info.shares[k]; g.lo = Math.min(g.lo, base); g.hi = Math.max(g.hi, base); groups.set(key, g);
      });
      const list = [...groups.entries()].sort((a, b) => b[1].share - a[1].share);
      const bases = list.flatMap(([, g]) => [g.lo, g.hi]);
      const lo = Math.min(...bases), hi = Math.max(...bases);
      $('#u-soil').textContent = lo === hi ? `${lo} cm` : `${lo}–${hi} cm`;
      const tot = list.reduce((a, [, g]) => a + g.share, 0);
      $('#u-soil-s').textContent = list.map(([k, g]) => `${k[0].toUpperCase() + k.slice(1)} (${Math.round((g.share / tot) * 100)}%)`).join(' · ') + ' · soil survey';
    },
  });
  v.setCut(+range.value);
  range.addEventListener('input', () => { if (cutOn) v.setCut(+range.value); });
  $$('[data-under]').forEach((b) => b.addEventListener('click', () => {
    const on = b.getAttribute('aria-pressed') !== 'true';
    b.setAttribute('aria-pressed', String(on)); b.classList.toggle('is-on', on);
    if (b.dataset.under === 'cut') { cutOn = on; range.disabled = !on; v.setCut(on ? +range.value : null); } else v.setWater(on);
  }));
  bindViewerTools('under', v);
}
function initGround(initFarm, canvas) {
  const cue = $('#eng-cue'), cueText = cue?.textContent;
  let start = null;
  const show = (r) => {
    if (!r || r.len < 5) return;
    const up = r.drop < 0;
    $('#e-len').textContent = `${Math.round(r.len)} m`;
    $('#e-drop').textContent = `${Math.round(Math.abs(r.drop))} m`;
    $('#e-bar').textContent = `${up ? '−' : '+'}${r.bar.toFixed(1)} bar`;
    $('#e-bar').classList.toggle('bad', r.bar > 3);
    $('#e-slope').textContent = `${Math.round(r.slope * 100)}%`;
    $('#e-note').innerHTML = r.bar > 3
      ? `<b>Too much for one line.</b> From the white end to the blue end the ground ${up ? 'rises' : 'falls'} ${Math.round(Math.abs(r.drop))} m, so the water ${up ? 'loses' : 'gains'} ${r.bar.toFixed(1)} bar. On a slope like this the design splits the land into pressure zones and runs the drip lines along the contour.`
      : r.slope < 0.03
        ? '<b>Close to the contour.</b> The pressure stays almost even along this line, which is how drip lines are laid on a slope.'
        : `<b>Workable.</b> A ${r.bar.toFixed(1)} bar change along this line can be evened out with pressure-compensating drippers.`;
  };
  const v = initFarm(canvas, {
    trees: false, layer: 'earth', rotate: false, hud: true,
    onReady: (api) => show(api.setLine([250, 750], [300, 330])),
    onGroundClick: (pt) => {
      if (!start) { start = [pt.mx, pt.my]; v.clearLine(); if (cue) { cue.textContent = 'Now click where the line ends'; cue.style.opacity = 1; } return; }
      show(v.setLine(start, [pt.mx, pt.my])); start = null;
      if (cue) cue.textContent = cueText;
    },
  });
  $$('[data-ground]').forEach((b) => b.addEventListener('click', () => {
    $$('[data-ground]').forEach((x) => { const on = x === b; x.classList.toggle('is-on', on); x.setAttribute('aria-pressed', String(on)); });
    const k = b.dataset.ground;
    v.setLayer(k === 'photo' ? 'photo' : 'earth'); v.setSlope(k === 'slope');
    $('#slope-legend').hidden = k !== 'slope';
  }));
  bindViewerTools('ground', v);
}

/* Explore: site check, every figure worked out from the survey (assets/farm/farm-site.json) */
const scGrid = $('#sc-grid');
if (scGrid) {
  fetch(new URL('../assets/farm/farm-site.json', import.meta.url)).then((r) => r.json()).then((d) => {
    const n = (v) => (v < 10 ? v.toFixed(1) : Math.round(v).toLocaleString('en-GB'));
    const FIT = [['fields', 'a', 'Field crops and machinery', 'under 8°, soil 50 cm or deeper'], ['orchard', 'b', 'Orchards on the contour', 'under 15°'],
      ['terrace', 'c', 'Tree crops on terraces', '15 to 25°'], ['natural', 'd', 'Very steep: keep natural, or terrace with care', 'over 25°']];
    const tot = FIT.reduce((a, [k]) => a + d.fit[k], 0);
    $('#sc-bar').innerHTML = FIT.map(([k, c]) => `<i class="lf--${c}" data-w="${(d.fit[k] / tot) * 100}"></i>`).join('');
    $('#sc-legend').innerHTML = FIT.map(([k, c, name, rule]) => `<li><span><span class="lf lf--${c}"></span>${name}</span><b>${n(d.fit[k])} ha</b><span>${Math.round((d.fit[k] / tot) * 100)}% · ${rule}</span></li>`).join('');
    $('#sc-bar').setAttribute('aria-label', FIT.map(([k, , name]) => `${name}: ${n(d.fit[k])} ha`).join(', '));
    new IntersectionObserver(([e], o) => { if (!e.isIntersecting) return; o.disconnect(); $$('#sc-bar i').forEach((i) => { i.style.width = `${i.dataset.w}%`; }); }, { threshold: 0.4 }).observe($('#sc-bar'));
    const w = d.water, s = d.soil, wetLittle = d.wet_ha < 0.5;
    const cards = [
      ['Slope', `${Math.round(d.slope.median)}°`, '', `Typical slope. ${n(d.slope.under8)} ha is under 8°, ${n(d.slope.over25)} ha is over 25°, and the ground rises ${d.relief} m from bottom to top.`, 'Roads, rows and pipes on the contour; the steepest ground kept under cover.'],
      ['Soil depth', `${s.shallow_cm} cm`, 'is-warn', `${n(s.shallow)} ha has only ${s.shallow_cm} cm of soil on weathered granite; ${n(s.deep)} ha has ${s.deep_cm} cm.`, 'Trees on mounds or in ripped lines where the soil is thin; deep-rooted crops on the deep soil.'],
      ['Groundwater', `${Math.round(w.gw_m)} m down`, 'is-water', `Nearest monitored well, ${w.well_km} km away, ${w.gw_year}. Lifting each cubic metre that far takes ${w.lift_kwh_m3} kWh, about ${w.lift_kwh_m3_pump} kWh with a pump and motor half efficient.`, 'Boreholes sited on mapped cracks in the rock; solar pumping and storage sized to this lift.'],
      ['Erosion risk', `${n(d.erosion_ha)} ha`, 'is-warn', `Where runoff gathers on slopes steeper than 12°, along about ${Math.round(w.drain_km)} km of drainage lines.`, 'Contour banks, grassed waterways and cover crops on exactly these lines.'],
      ['Wet ground', wetLittle ? 'Almost none' : `${n(d.wet_ha)} ha`, 'is-water', wetLittle ? 'Runoff leaves the farm quickly: almost no flat ground holds water after heavy rain.' : 'Flat ground where runoff collects after heavy rain.', wetLittle ? 'No drainage works needed; keep the natural drainage lines open.' : 'Drains or raised beds before planting.'],
      ['Existing trees', `${n(d.trees.canopy_ha)} ha`, '', `Under tree canopy: ${d.trees.count.toLocaleString('en-GB')} trees counted, median ${d.trees.height} m tall.`, 'Every tree’s height and vigour is a baseline to measure the next season against.'],
    ];
    scGrid.innerHTML = cards.map(([h, v, cls, text, fix]) => `<li><h3>${h}</h3><div class="sc-v ${cls}">${v}</div><p>${text}</p><p class="sc-fix"><b>Improve</b>${fix}</p></li>`).join('');
  }).catch(() => { $('#site-check')?.setAttribute('hidden', ''); });
  $('[data-show-fit]')?.addEventListener('click', () => {
    $('.seg [data-layer="fit"]')?.click();
    $('#farm-canvas')?.closest('.p-twin')?.scrollIntoView({ behavior: REDUCED ? 'auto' : 'smooth', block: 'center' });
  });
}

/* Explore: switch the view of the farm from above */
const topBox = $('.ex-top');
if (topBox) {
  const show = (k) => {
    $$('[data-top-img]', topBox).forEach((img) => img.classList.toggle('is-on', img.dataset.topImg === k));
    $$('[data-top-btn]').forEach((b) => { const on = b.dataset.topBtn === k; b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', String(on)); });
  };
  $$('[data-top-btn]').forEach((b) => b.addEventListener('click', () => show(b.dataset.topBtn)));
  show('photo');
}

/* Alert feed <-> map markers */
function hot(k, on) {
  $$(`.pin[data-k="${k}"], .feed li[data-k="${k}"]`).forEach((el) => el.classList.toggle('is-hot', on));
}
const clearHot = () => $$('.is-hot').forEach((el) => el.classList.remove('is-hot'));
$$('.feed li').forEach((li) => {
  li.addEventListener('mouseenter', () => hot(li.dataset.k, true));
  li.addEventListener('mouseleave', () => hot(li.dataset.k, false));
  li.addEventListener('focus', () => { clearHot(); hot(li.dataset.k, true); });
  li.addEventListener('blur', () => hot(li.dataset.k, false));
  li.addEventListener('click', () => { const on = !li.classList.contains('is-hot'); clearHot(); hot(li.dataset.k, on); });
});

/* Method story: the step in the middle of the screen sets the chapter */
const storySteps = $$('.story__step');
const STORY_NAMES = ['01 · Survey', '02 · Model', '03 · Engineer', '04 · Watch'];
let story = null, chapter = 0;
function setChapter(i) {
  chapter = i;
  storySteps.forEach((li, n) => li.classList.toggle('is-on', n === i));
  $$('.story__still').forEach((img, n) => img.classList.toggle('is-active', n === i));
  $$('.story__dots li').forEach((d, n) => d.classList.toggle('is-on', n === i));
  $('#story-cap').textContent = STORY_NAMES[i];
  story?.go(i);
}
const storyIO = new IntersectionObserver((entries) => entries.forEach((e) => {
  if (e.isIntersecting) setChapter(+e.target.dataset.step);
}), { rootMargin: window.matchMedia('(max-width: 860px)').matches ? '-68% 0px -30% 0px' : '-48% 0px -48% 0px' }); // phones: the twin covers the top of the screen
if ($('.story__steps--tabs')) {
  // Tab layout: steps are buttons that drive the twin
  storySteps.forEach((li) => {
    const pick = () => { setChapter(+li.dataset.step); storySteps.forEach((x) => x.setAttribute('aria-pressed', String(x === li))); };
    li.addEventListener('click', (e) => { if (!e.target.closest('a')) pick(); });
    li.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === li) { e.preventDefault(); pick(); } });
  });
} else {
  storySteps.forEach((li) => storyIO.observe(li));
}

/* Method: one live survey view; each step shows its part of the work on the same farm */
const storyCanvas = $('#story-farm');
const ALERT_PINS = [
  { k: 'flood', label: 'Flood', mx: 620, my: 120 }, { k: 'pest', label: 'Pest', mx: 240, my: 700 },
  { k: 'fire', label: 'Fire', mx: 800, my: 580 }, { k: 'disease', label: 'Disease', mx: 500, my: 340 },
  { k: 'wind', label: 'Wind', mx: 700, my: 900 }, { k: 'change', label: 'Change', mx: 930, my: 400 },
];
if (storyCanvas && webglOK() && !html.classList.contains('lite')) {
  new IntersectionObserver(([e], o) => {
    if (!e.isIntersecting) return;
    o.disconnect();
    import('./farm3d.js').then(({ initFarm }) => {
      let step = chapter, start = null;
      const engNote = $('.story__still[data-still="2"] .m-note'), engText = engNote?.textContent;
      const noteLine = (r) => { if (engNote && r && r.len > 5) engNote.textContent = `Drip line ${Math.round(r.len)} m · ground ${r.drop < 0 ? 'rises' : 'falls'} ${Math.round(Math.abs(r.drop))} m · water ${r.drop < 0 ? 'loses' : 'gains'} ${r.bar.toFixed(1)} bar · click two points to try another`; };
      const v = initFarm(storyCanvas, {
        low: true, drone: true, hud: true, layer: 'height', labels: $('#story-tags'), pins: $('#story-pins'),
        onReady: () => { storyCanvas.closest('.m-frame').classList.add('is-live'); go(step); },
        onGroundClick: (pt) => {
          if (step !== 2) return;
          if (!start) { start = [pt.mx, pt.my]; v.clearLine(); if (engNote) engNote.textContent = 'Now click where the line ends'; } else { noteLine(v.setLine(start, [pt.mx, pt.my])); start = null; }
        },
      });
      const go = (i) => {
        step = i; start = null;
        v.setPins(null); v.clearLine();
        if (i === 0) { v.sweepCut(false); v.setLayer('height'); v.replay(); }
        if (i === 1) { v.setLayer('under'); v.sweepCut(true); }
        if (i === 2) { v.sweepCut(false); v.setLayer('earth'); if (engNote) engNote.textContent = engText; noteLine(v.setLine([250, 750], [300, 330])); }
        if (i === 3) { v.sweepCut(false); v.setLayer('ndvi'); v.setPins(ALERT_PINS); }
      };
      story = { go };
    }).catch((err) => console.error('Method view failed', err));
  }, { rootMargin: '300px' }).observe(storyCanvas);
}

/* Phones: quick-contact bar after the hero, hidden while the contact form is on screen */
const bar = $('#actionbar');
if (bar) {
  let pastHero = false, atContact = false;
  const sync = () => bar.classList.toggle('is-on', pastHero && !atContact);
  new IntersectionObserver(([e]) => { pastHero = !e.isIntersecting; sync(); }).observe($('.hero'));
  new IntersectionObserver(([e]) => { atContact = e.isIntersecting; sync(); }, { threshold: 0.05 }).observe($('#contact') || $('.footer'));
}

function bindInteract(btn, viewer) {
  if (!btn) return;
  btn.addEventListener('click', () => {
    const on = btn.getAttribute('aria-pressed') !== 'true';
    btn.setAttribute('aria-pressed', String(on));
    btn.textContent = on ? 'Done' : 'Rotate';
    viewer.setInteractive(on);
  });
}

/* Guided tour: steps through every view of the survey with a one-line caption */
const TOUR = [
  ['photo', 'The farm', 'every point is a laser measurement, coloured from an aerial photograph'],
  ['height', 'Every tree', 'measured from the air: colour shows its height'],
  ['ndvi', 'Crop vigour', 'from the near-infrared band: deep green is growing hard'],
  ['flow', 'Water', 'where rain runs off, traced downhill over the measured ground'],
  ['earth', 'Bare earth', 'the ground under the trees, with 5 m contours'],
  ['fit', 'Land fit', 'what each part suits, from the measured slope and soil depth'],
  ['under', 'Underground', 'thin soil on weathered granite, and water 100 m down'],
];
function bindTour(farm, canvas) {
  const btn = $('#tour');
  if (!btn) return;
  const cap = document.createElement('p');
  cap.className = 'fv-caption'; cap.setAttribute('aria-live', 'polite');
  canvas.parentElement.append(cap);
  let timer = 0, step = -1, auto = false;
  const show = (i) => {
    const [layer, title, text] = TOUR[i];
    auto = true; $(`.seg [data-layer="${layer}"]`)?.click(); auto = false;
    cap.innerHTML = `<b>${i + 1}/${TOUR.length} · ${title}</b>${text}`;
    cap.classList.add('is-on');
  };
  const stop = () => {
    if (step < 0) return;
    clearTimeout(timer); step = -1;
    cap.classList.remove('is-on');
    btn.textContent = 'Take the tour'; btn.setAttribute('aria-pressed', 'false');
  };
  const next = () => {
    step += 1;
    if (step >= TOUR.length) { stop(); auto = true; $('.seg [data-layer="photo"]')?.click(); auto = false; return; }
    show(step);
    timer = setTimeout(next, REDUCED ? 7000 : 5500);
  };
  btn.addEventListener('click', () => {
    if (step >= 0) { stop(); return; }
    btn.textContent = 'Stop the tour'; btn.setAttribute('aria-pressed', 'true');
    canvas.closest('.p-twin')?.scrollIntoView({ behavior: REDUCED ? 'auto' : 'smooth', block: 'center' });
    step = -1; next();
  });
  // any hands-on use ends the tour
  canvas.addEventListener('pointerdown', stop);
  $$('.seg [data-layer]').forEach((b) => b.addEventListener('click', () => { if (!auto) stop(); }));
}

/* Share this view: a link that opens the survey on the same view and angle */
function bindShare(farm, canvas) {
  const btn = $('#share-view');
  const m = location.hash.match(/^#view=(\w+)\/([-\d.,]+)\/([-\d.,]+)$/);
  if (m) {
    const [layer, cam, tgt] = [m[1], m[2].split(',').map(Number), m[3].split(',').map(Number)];
    if (cam.length === 3 && tgt.length === 3 && cam.concat(tgt).every(Number.isFinite)) {
      $(`.seg [data-layer="${layer}"]`)?.click();
      farm.view(...cam, ...tgt);
      setTimeout(() => canvas.closest('.p-twin')?.scrollIntoView({ block: 'center' }), 300);
    }
  }
  if (!btn) return;
  btn.addEventListener('click', async () => {
    const v = farm.getView();
    const url = `${location.href.split('#')[0]}#view=${v.layer}/${v.cam.join(',')}/${v.target.join(',')}`;
    const say = (t) => { const o = $('#fv-points'); if (o) o.textContent = t; };
    try {
      if (TOUCH && navigator.share) { await navigator.share({ title: 'Monesha survey view', url }); return; }
      await navigator.clipboard.writeText(url);
      say('Link copied · it opens this exact view');
    } catch { say('Copy this link: ' + url); }
  });
}

function bindLayerSeg(onPick) {
  const layerBtns = $$('.seg [data-layer]');
  const legend = $('#layer-legend');
  const pick = (b) => {
    layerBtns.forEach((x) => { x.setAttribute('aria-checked', String(x === b)); x.tabIndex = x === b ? 0 : -1; });
    onPick(b.dataset.layer);
    if (legend) legend.dataset.layer = b.dataset.layer;
  };
  layerBtns.forEach((b) => b.addEventListener('click', () => pick(b)));
  $('.seg')?.addEventListener('keydown', (e) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    e.preventDefault();
    const i = layerBtns.findIndex((b) => b.getAttribute('aria-checked') === 'true');
    const n = layerBtns[(i + (e.key === 'ArrowRight' ? 1 : layerBtns.length - 1)) % layerBtns.length];
    n.click(); n.focus();
  });
}
