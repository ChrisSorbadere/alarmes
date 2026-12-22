/* Alarmes — appli d'alarmes sur mesure (Chris) */
'use strict';

const VERSION = '2.0.0';
const HORIZON_DAYS = 400;     // programme complet envoyé au module Android, qui avance seul dedans
const MAX_OCC = 6000;         // garde-fou sur la taille du programme

/* ---------- Natif (Capacitor) ---------- */
const isNative = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
const Native = isNative ? window.Capacitor.registerPlugin('AlarmNative') : null;
const AppPlugin = isNative ? window.Capacitor.registerPlugin('App') : null;
const LiveUpdate = isNative ? window.Capacitor.registerPlugin('LiveUpdate') : null;
// l'appli démarre : sans ce signal, la version précédente serait rétablie
if (LiveUpdate) try { LiveUpdate.ready().catch(() => {}); } catch (e) { /* ignore */ }

/* ---------- Petits utilitaires ---------- */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(n).padStart(2, '0');
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const clone = o => JSON.parse(JSON.stringify(o));

const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseYmd = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const today0 = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
const atTime = (dateStr, hhmm) => { const d = parseYmd(dateStr); const [h, m] = (hhmm || '00:00').split(':').map(Number); d.setHours(h, m, 0, 0); return d; };
const lastDayOfMonth = d => new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();

const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const JOURS_COURTS = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];   // ordre lundi → dimanche
const WD_ORDER = [1, 2, 3, 4, 5, 6, 0];
const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const fmtDate = d => `${JOURS[d.getDay()]} ${d.getDate()} ${MOIS[d.getMonth()]}`;
const fmtShort = d => `${pad(d.getDate())}/${pad(d.getMonth() + 1)}${d.getFullYear() !== new Date().getFullYear() ? '/' + d.getFullYear() : ''}`;
const fmtTime = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const capital = s => s.charAt(0).toUpperCase() + s.slice(1);

function relDay(d) {
  const diff = Math.round((new Date(d).setHours(0, 0, 0, 0) - today0()) / 86400000);
  if (diff === 0) return "aujourd'hui";
  if (diff === 1) return 'demain';
  if (diff === -1) return 'hier';
  if (diff > 1 && diff < 7) return JOURS[d.getDay()];
  return fmtDate(d) + (d.getFullYear() !== new Date().getFullYear() ? ' ' + d.getFullYear() : '');
}

function toast(msg, ms = 2600) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false; t.onclick = null;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { t.hidden = true; }, ms);
}

/** Message avec un bouton (ex. « Annuler »). */
function toastAction(msg, label, fn, ms = 5000) {
  const t = $('#toast');
  t.innerHTML = `<span>${esc(msg)}</span><button class="toast-btn">${esc(label)}</button>`;
  t.hidden = false;
  clearTimeout(toast._t);
  t.onclick = e => { if (e.target.closest('.toast-btn')) { t.hidden = true; t.onclick = null; clearTimeout(toast._t); fn(); } };
  toast._t = setTimeout(() => { t.hidden = true; t.onclick = null; }, ms);
}

/* ---------- Niveaux d'urgence ---------- */
const LEVELS = [
  { id: 'info', label: 'Info', color: '#1f62a8' },
  { id: 'normal', label: 'Normal', color: '#1c7a46' },
  { id: 'important', label: 'Important', color: '#b35c00' },
  { id: 'urgent', label: 'Urgent', color: '#d6311c' },
];
const levelOf = a => LEVELS.find(l => l.id === a.level) || null;
const colorOf = a => a.color || (levelOf(a) || LEVELS[1]).color;
/* Couleurs à l'écran : variables pour les niveaux (clair/sombre), couleur perso ajustée jusqu'à être lisible. */
const isDark = () => matchMedia('(prefers-color-scheme: dark)').matches;
function lum(hex) { const c = [1, 3, 5].map(i => parseInt(hex.substr(i, 2), 16) / 255).map(x => x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; }
function readable(hex) {
  if (!/^#[0-9a-f]{6}$/i.test(hex || '')) return 'var(--c-normal)';
  const dark = isDark(), bg = dark ? 0.0145 : 0.92, to = dark ? 255 : 0;
  for (let i = 0; i < 24; i++) {
    const l = lum(hex), k = (Math.max(l, bg) + 0.05) / (Math.min(l, bg) + 0.05);
    if (k >= 4.6) break;
    hex = '#' + [1, 3, 5].map(j => { const v = parseInt(hex.substr(j, 2), 16); return Math.round(v + (to - v) * 0.1).toString(16).padStart(2, '0'); }).join('');
  }
  return hex;
}
const cssLevel = id => `var(--c-${LEVELS.some(l => l.id === id) ? id : 'normal'})`;
const cssColor = a => a.color && (a.customColor || !levelOf(a)) ? readable(a.color) : cssLevel(levelOf(a) ? a.level : 'normal');
const ic = n => `<svg class="i" aria-hidden="true"><use href="#i-${n}"/></svg>`;
const levelLabel = a => (levelOf(a) && !a.customColor) ? levelOf(a).label : (levelOf(a) ? levelOf(a).label : '');

/* ---------- Stockage (IndexedDB) ---------- */
const DB = {
  db: null,
  open() {
    if (this.db) return Promise.resolve(this.db);
    return new Promise((res, rej) => {
      const r = indexedDB.open('alarmes', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => { this.db = r.result; res(this.db); };
      r.onerror = () => rej(r.error);
    });
  },
  async get(k, def) {
    const db = await this.open();
    return new Promise(res => {
      const q = db.transaction('kv').objectStore('kv').get(k);
      q.onsuccess = () => res(q.result === undefined ? def : q.result);
      q.onerror = () => res(def);
    });
  },
  /** Comme get, mais une lecture ratée est une erreur : ne jamais la prendre pour « aucune alarme ». */
  async must(k, def) {
    const db = await this.open();
    return new Promise((res, rej) => {
      const q = db.transaction('kv').objectStore('kv').get(k);
      q.onsuccess = () => res(q.result === undefined ? def : q.result);
      q.onerror = () => rej(q.error || new Error('lecture impossible'));
    });
  },
  async set(k, v) {
    const db = await this.open();
    return new Promise((res, rej) => {
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(v, k);
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
  },
};

const S = {
  alarms: [],
  settings: { snoozeMin: 10, defaultTime: '07:30', veilleTime: '20:00', ringMin: 2, repeats: 2, sound: null, fadeSec: 0, maxVol: false },
  tab: 'list',
  search: '',
  selMode: false,
  openGroups: new Set(),
  sel: new Set(),
  visibleIds: [],
  listFilter: 'all',
  calMonth: null,
  calSel: null,
  imp: null,
  fired: {},
};

/* Nombre d'alarmes au dernier enregistrement, gardé à part : permet de voir que la base a été perdue. */
const COUNT_KEY = 'alarmes.nombre';
function countKept() { try { return Number(localStorage.getItem(COUNT_KEY)) || 0; } catch (e) { return 0; } }
function keepCount(n) { try { localStorage.setItem(COUNT_KEY, String(n)); } catch (e) { /* ignore */ } }

async function loadAll() {
  S.alarms = await DB.must('alarms', []);
  if (!Array.isArray(S.alarms) || (!S.alarms.length && countKept() > 0)) throw new Error(`${countKept()} alarme(s) attendue(s), aucune trouvée`);
  S.settings = Object.assign(S.settings, await DB.get('settings', {}));
  S.fired = await DB.get('fired', {});
  S.timers = await DB.get('timers', []);
  S.library = await DB.get('photoLib', []);
  S.skip = await DB.get('importSkip', {});
  S.trash = await DB.get('trash', []);
  S.trash = S.trash.filter(t => Date.now() - t.at < 30 * 86400000);
  S.cals = await DB.must('calendars', null);
  if (!Array.isArray(S.cals)) {
    const old = await DB.get('schoolCal', null);
    S.cals = old && old.days && old.days.length ? [Object.assign({ id: 'main' }, old, { name: 'Mon emploi du temps' })] : [];
    await DB.set('calendars', S.cals);
  }
  refreshCalSets();
}
async function saveTimers() {
  await DB.set('timers', S.timers);
  await syncNative();
}
async function saveLibrary() {
  await DB.set('photoLib', S.library);
}
async function saveAlarms() {
  await DB.set('alarms', S.alarms);
  keepCount(S.alarms.length);
  await syncNative();
}
async function saveSettings() {
  await DB.set('settings', S.settings);
  await syncNative();
}

/* ---------- Règles de répétition ---------- */
/*
  schedule = {
    type: 'dates' | 'weekly' | 'monthly' | 'daily',
    dates: ['YYYY-MM-DD'],          // type dates
    weekdays: [0..6],               // 0 = dimanche (getDay)
    monthDays: [1..31, -1],         // -1 = dernier jour du mois
    start: 'YYYY-MM-DD', end: 'YYYY-MM-DD' | '',
    except: ['YYYY-MM-DD'],         // jours retirés de la règle
    extra: ['YYYY-MM-DD'],          // jours ajoutés hors règle
  }
*/
function newSchedule(type = 'dates') {
  return { type, dates: [], weekdays: [], monthDays: [], start: ymd(today0()), end: '', except: [], extra: [] };
}

function ruleMatches(sc, d) {
  const s = ymd(d);
  if (sc.type === 'dates') return sc.dates.includes(s);
  if (sc.start && s < sc.start) return false;
  if (sc.end && s > sc.end) return false;
  if (sc.type === 'daily') return true;
  if (sc.type === 'weekly') {
    if (sc.schoolOnly) {
      const sd = addDays(d, -(sc.dayOffset || 0)); // jour de lycée concerné (le lendemain si « la veille »)
      if (!inCals(sc, ymd(sd))) return false;
      return !sc.weekdays.length || sc.weekdays.includes(sd.getDay());
    }
    return sc.weekdays.includes(d.getDay());
  }
  if (sc.type === 'monthly') {
    const dom = d.getDate();
    return sc.monthDays.includes(dom) || (sc.monthDays.includes(-1) && dom === lastDayOfMonth(d));
  }
  return false;
}

function dayRings(sc, d) {
  const s = ymd(d);
  if (sc.type !== 'dates') {
    if ((sc.except || []).includes(s)) return false;
    if ((sc.extra || []).includes(s)) return true;
  }
  return ruleMatches(sc, d);
}

/* ---------- Heure relative : « X min avant le 1er cours » ---------- */
const isRel = a => !!(a && a.schedule && a.schedule.type === 'weekly' && a.schedule.schoolOnly && a.schedule.rel);
const minusMin = (hm, n) => { const [h, m] = hm.split(':').map(Number); let t = h * 60 + m - n; t = Math.max(0, t); return `${pad(Math.floor(t / 60))}:${pad(t % 60)}`; };
/** Heures de début des cours d'un jour, d'après les calendriers cochés qui ont des horaires. */
function courseTimes(sc, ds) {
  const ts = [];
  for (const id of calIdsOf(sc)) { const c = calById(id); if (c && c.times && c.times[ds]) ts.push(...c.times[ds]); }
  return [...new Set(ts)].sort();
}
const calsWithTimes = sc => calIdsOf(sc).filter(id => { const c = calById(id); return c && c.times && Object.keys(c.times).length; });
/** Heures de sonnerie d'une alarme pour un jour donné (plusieurs possibles : matin + après-midi). */
function ringTimes(a, ds) {
  if (!isRel(a)) return [a.time];
  const rel = a.schedule.rel, ts = courseTimes(a.schedule, ds);
  const am = ts.find(t => t < '13:00'), pm = ts.find(t => t >= '13:00');
  const out = [];
  if (am && rel.which !== 'pm') out.push(minusMin(am, rel.before));
  if (pm && rel.which !== 'am') out.push(minusMin(pm, rel.before));
  return out;
}
function relLabel(rel) {
  return `${rel.before} min avant le 1er cours ${rel.which === 'am' ? 'du matin' : rel.which === 'pm' ? 'de l’après-midi' : 'du matin et de l’après-midi'}`;
}
/** Résumé par jour de la semaine sur les 4 prochaines semaines : « lun 09:20 · 13:20 ». */
function relPreview(a) {
  const by = {};
  const occ = occurrences(a, new Date(), addDays(new Date(), 35), 200);
  const days = {};
  for (const d of occ) (days[ymd(d)] = days[ymd(d)] || []).push(fmtTime(d));
  for (const [ds, ts] of Object.entries(days)) { const w = parseYmd(ds).getDay(); (by[w] = by[w] || new Set()).add(ts.join(' · ')); }
  return WD_ORDER.filter(w => by[w]).map(w => `${JOURS[w].slice(0, 3)} ${[...by[w]].join(' ou ')}`).join(' | ');
}

/* ---------- Pause (vacances, maladie) ---------- */
// S.settings.pause = { from:'YYYY-MM-DD', until:'YYYY-MM-DD', scopes:[{kind:'all'}|{kind:'cal',id}|{kind:'src',name}] }
function activePause() {
  const p = S.settings && S.settings.pause;
  return p && p.until && p.until >= ymd(today0()) ? p : null;
}
function inPauseScope(a, p) {
  return (p.scopes || [{ kind: 'all' }]).some(sc =>
    sc.kind === 'all'
    || (sc.kind === 'cal' && a.schedule.type === 'weekly' && a.schedule.schoolOnly && calIdsOf(a.schedule).includes(sc.id))
    || (sc.kind === 'src' && a.source && a.source.name === sc.name));
}
/** Arrête la pause en gardant sa trace (pour ne pas annoncer ensuite de fausses alarmes manquées). */
function stopPause() {
  if (S.settings.pause) S.settings.lastPause = { ...S.settings.pause, stoppedAt: Date.now() };
  delete S.settings.pause;
}
function pausedOn(a, ds) {
  const p = activePause();
  return !!p && ds >= p.from && ds <= p.until && inPauseScope(a, p);
}
function pauseLabel(p) {
  const sc = p.scopes || [{ kind: 'all' }];
  const what = sc.some(x => x.kind === 'all') ? 'toutes les alarmes'
    : sc.map(x => x.kind === 'cal' ? (calById(x.id) ? '« ' + calById(x.id).name + ' »' : 'calendrier') : '« ' + x.name + ' »').join(', ');
  return `${what} jusqu’au ${fmtShort(parseYmd(p.until))} inclus`;
}

const titleOf = a => a.title || 'Sans titre';

/** Occurrences (objets Date) entre from et to inclus. */
function occurrences(a, from, to, limit = 1000) {
  const out = [];
  const sc = a.schedule;
  if (sc.type === 'dates') {
    for (const s of [...sc.dates].sort()) {
      if (pausedOn(a, s)) continue;
      const d = atTime(s, a.time);
      if (d >= from && d <= to) out.push(d);
      if (out.length >= limit) break;
    }
    return out;
  }
  let d = new Date(from); d.setHours(0, 0, 0, 0);
  let end = new Date(to);
  // règle finie ou calendrier terminé : inutile de chercher plus loin
  let last = sc.end || '';
  if (sc.type === 'weekly' && sc.schoolOnly) {
    let c = '';
    for (const id of calIdsOf(sc)) { const days = calById(id).days || []; if (days.length && days[days.length - 1] > c) c = days[days.length - 1]; }
    if (!last || c < last) last = c || '1970-01-01';
  }
  if (last) {
    for (const x of sc.extra || []) if (x > last) last = x;
    const e = parseYmd(last); e.setHours(23, 59, 0, 0);
    if (e < end) end = e;
  }
  for (let i = 0; i < 3700 && d <= end && out.length < limit; i++) {
    if (dayRings(sc, d) && !pausedOn(a, ymd(d))) {
      for (const hm of ringTimes(a, ymd(d))) {
        const t = atTime(ymd(d), hm);
        if (t >= from && t <= to) out.push(t);
      }
    }
    d = addDays(d, 1);
  }
  return out;
}

function nextOcc(a, after = new Date()) {
  const r = occurrences(a, after, addDays(after, 3660), 1);
  return r[0] || null;
}

function lastOcc(a) {
  if (a.schedule.type === 'dates') {
    const s = [...a.schedule.dates].sort().pop();
    return s ? atTime(s, a.time) : null;
  }
  return null;
}

function scheduleSummary(a) {
  const sc = a.schedule;
  let s = '';
  if (sc.type === 'dates') {
    const n = sc.dates.length;
    s = n === 0 ? 'Aucune date' : n === 1 ? 'Une fois' : `${n} dates choisies`;
  } else if (sc.type === 'daily') s = 'Chaque jour';
  else if (sc.type === 'weekly') {
    const w = WD_ORDER.filter(x => sc.weekdays.includes(x)).map(x => JOURS[x].slice(0, 3));
    if (sc.schoolOnly) s = (sc.rel ? relLabel(sc.rel) + ' · ' : '') + (sc.dayOffset ? 'Veille des jours : ' : 'Jours : ') + calNames(sc) + (w.length && w.length < 7 ? ' (' + w.join(', ') + ')' : '');
    else s = w.length === 7 ? 'Chaque jour' : w.length ? 'Chaque ' + w.join(', ') : 'Aucun jour';
  } else if (sc.type === 'monthly') {
    const m = [...sc.monthDays].sort((x, y) => (x === -1) - (y === -1) || x - y).map(x => x === -1 ? 'dernier jour' : x);
    s = m.length ? 'Le ' + m.join(', ') + ' du mois' : 'Aucun jour';
  }
  if (sc.type !== 'dates') {
    if (sc.except && sc.except.length) s += ` · ${sc.except.length} exception${sc.except.length > 1 ? 's' : ''}`;
    if (sc.extra && sc.extra.length) s += ` · +${sc.extra.length}`;
    if (sc.end) s += ` · jusqu'au ${fmtShort(parseYmd(sc.end))}`;
  }
  return s;
}

/* ---------- Synchronisation avec Android ---------- */
function hashInt(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) % 99999989 + 1;
}

/* ---------- Sonnerie (son, durée, répétitions) ---------- */
const DUR_CHOICES = [1, 2, 3, 4, 5];
const REP_CHOICES = [0, 1, 2, 3, 4, 5];
const repLabel = n => n === 0 ? 'aucune' : `${n} fois`;
function effRing(a) {
  const r = (a && a.ring) || {};
  return {
    sound: r.sound || S.settings.sound || null,
    durationMin: r.durationMin || Number(S.settings.ringMin) || 2,
    repeats: (r.repeats === 0 || r.repeats) ? r.repeats : Number(S.settings.repeats ?? 2),
    fadeSec: (r.fadeSec === 0 || r.fadeSec) ? r.fadeSec : Number(S.settings.fadeSec || 0),
    maxVol: (r.maxVol === true || r.maxVol === false) ? r.maxVol : !!S.settings.maxVol,
  };
}
const FADE_CHOICES = [[0, 'Non'], [15, 'En 15 s'], [30, 'En 30 s'], [60, 'En 1 min'], [120, 'En 2 min']];
const fadeLabel = n => (FADE_CHOICES.find(x => x[0] === Number(n)) || FADE_CHOICES[0])[1];
/** Bloc « volume progressif » réutilisé dans l'éditeur, les réglages et la modification groupée. */
function fadeControlsHTML(idFade, idMax, curFade, curMax, mode) {
  const d = effRing({});
  const first = mode === 'edit' ? `<option value="">Par défaut (${fadeLabel(d.fadeSec).toLowerCase()})</option>`
    : mode === 'bulk' ? '<option value="">Ne pas changer</option><option value="def">Par défaut</option>' : '';
  const firstMax = mode === 'edit' ? `<option value="">Par défaut (${d.maxVol ? 'oui' : 'non'})</option>`
    : mode === 'bulk' ? '<option value="">Ne pas changer</option><option value="def">Par défaut</option>' : '';
  const selF = v => String(curFade) === String(v) ? 'selected' : '';
  const selM = v => String(curMax) === String(v) ? 'selected' : '';
  return `<div class="row">
      <div><label class="f">Volume progressif</label>
        <select id="${idFade}" aria-label="Volume progressif">${first}${FADE_CHOICES.map(([v, l]) => `<option value="${v}" ${selF(v)}>${l}</option>`).join('')}</select></div>
      <div><label class="f">Finir au volume max</label>
        <select id="${idMax}" aria-label="Finir au volume max">${firstMax}<option value="0" ${selM('0')}>Non</option><option value="1" ${selM('1')}>Oui</option></select></div>
    </div>`;
}
const soundName = snd => snd ? snd.name : 'Son d’alarme du téléphone';
function ringSummary(a) {
  const e = effRing(a);
  return `${soundName(e.sound)} · ${e.durationMin} min · répétitions : ${repLabel(e.repeats)}${e.fadeSec ? ' · progressif ' + e.fadeSec + ' s' : ''}${e.maxVol ? ' · volume max' : ''}`;
}
async function pickSound(kind, current) {
  if (!Native) { toast('Disponible dans l’appli Android'); return null; }
  try {
    const r = kind === 'file' ? await Native.pickFileSound() : await Native.pickSystemSound({ current: current ? current.uri : '' });
    if (!r || r.cancelled || !r.uri) return null;
    return { uri: r.uri, name: r.name || 'Son choisi', kind };
  } catch (e) { toast('Choix du son impossible : ' + (e.message || e)); return null; }
}
let previewing = false;
async function togglePreview(snd) {
  if (!Native) { toast('Disponible dans l’appli Android'); return; }
  try {
    if (previewing) { await Native.stopPreview(); previewing = false; return; }
    await Native.previewSound({ uri: snd ? snd.uri : '' });
    previewing = true;
    setTimeout(() => { previewing = false; }, 10000);
  } catch (e) { toast('Son illisible'); previewing = false; }
}

/** Itinéraire Google Maps vers le lieu joint. */
function placeNavUrl(place) {
  if (!place) return '';
  const u = place.url || '';
  const m = u.match(/[?&](?:query|q|destination)=([^&]+)/);
  if (m) return 'https://www.google.com/maps/dir/?api=1&destination=' + m[1];
  if (u) return u;
  return place.label ? 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(place.label) : '';
}
function extrasPayload(a) {
  return {
    photoCount: (a.photos || []).length,
    contactName: a.contact ? (a.contact.name || '') : '',
    contactPhone: a.contact ? (a.contact.phone || '') : '',
    placeLabel: a.place ? (a.place.label || '') : '',
    placeNavUrl: placeNavUrl(a.place),
  };
}
/** Copie les photos des alarmes là où l'écran de sonnerie Android peut les lire. */
async function syncPhotos(force) {
  if (!Native) return;
  S.photoKeys = S.photoKeys || await DB.get('photoKeys', {});
  const keep = [];
  let changed = false;
  for (const a of S.alarms) {
    const ph = a.photos || [];
    if (!ph.length) continue;
    keep.push(a.id);
    const key = ph.length + ':' + ph.map(p => p.length).join(',');
    if (!force && S.photoKeys[a.id] === key) continue;
    try { await Native.setPhotos({ id: a.id, photos: ph }); S.photoKeys[a.id] = key; changed = true; } catch (e) { /* ignore */ }
  }
  for (const id of Object.keys(S.photoKeys)) if (!keep.includes(id)) { delete S.photoKeys[id]; changed = true; }
  if (S.lastTestId) keep.push(S.lastTestId);
  try { await Native.prunePhotos({ keep }); } catch (e) { /* ignore */ }
  if (changed) await DB.set('photoKeys', S.photoKeys);
}

/** Programme des 400 prochains jours : { defs: {id: contenu}, occ: [[nid, id, instant, jour, heure]] }.
 *  Jour et heure servent au module Android à recaler l'alarme si le téléphone change de fuseau. */
const occNid = (id, ds, hm) => hashInt(id + '|' + ds + '|' + hm);
function nativePlan() {
  const now = new Date(), nowMs = now.getTime();
  const to = addDays(now, HORIZON_DAYS);
  const defs = {}, occ = [];
  const used = new Set([REMINDER]);
  const uniq = n => { while (used.has(n)) n = n % 99999989 + 1; used.add(n); return n; };
  payloadErrors = [];
  for (const a of S.alarms) {
    if (!a.enabled) continue;
    let list = [];
    // une alarme mal formée ne doit jamais empêcher de programmer les autres
    try { list = occurrences(a, now, to, 900); } catch (e) { payloadErrors.push(`« ${a.title || 'Alarme'} » : ${e.message || e}`); }
    if (!list.length) continue;
    const e = effRing(a);
    defs[a.id] = {
      title: a.title || 'Alarme', body: a.description || '', color: colorOf(a),
      levelLabel: levelOf(a) ? levelOf(a).label : '', mode: a.mode || 'alarm', alarmId: a.id,
      ...extrasPayload(a),
      soundUri: e.sound ? e.sound.uri : '', durationMin: e.durationMin, repeats: e.repeats, fadeSec: e.fadeSec, maxVol: e.maxVol,
      speak: !!S.settings.speak,
    };
    for (const d of list) { const ds = ymd(d), hm = fmtTime(d); occ.push([uniq(occNid(a.id, ds, hm)), a.id, d.getTime(), ds, hm]); }
  }
  const tr = effRing({});
  for (const t of S.timers || []) {
    if (!t.endAt || t.endAt <= nowMs) continue;
    const id = 'timer|' + t.id;
    defs[id] = {
      title: t.label || 'Compte à rebours terminé', body: `Compte à rebours de ${fmtDur(t.duration)} terminé.`,
      color: '#6b3fa0', levelLabel: 'Compte à rebours', mode: 'alarm', alarmId: '', timer: true,
      soundUri: tr.sound ? tr.sound.uri : '', durationMin: tr.durationMin, repeats: 0, fadeSec: 0, maxVol: tr.maxVol,
    };
    occ.push([uniq(hashInt(id + '|' + t.endAt)), id, t.endAt, '', '']); // durée écoulée : ne dépend pas du fuseau
  }
  occ.sort((x, y) => x[2] - y[2]);
  const count = occ.filter(o => !defs[o[1]].timer).length;
  const truncated = occ.length > MAX_OCC;
  if (truncated) occ.length = MAX_OCC;
  let until = null; // null : tout est programmé, sans limite
  if (truncated) until = new Date(occ[occ.length - 1][2]);
  else if (S.alarms.some(a => a.enabled && nextOcc(a, to))) until = to;
  if (until && count) {
    defs.rappel = { title: 'Alarmes : ouvre l’appli', body: `Tes sonneries sont programmées jusqu’au ${fmtShort(until)}. Ouvre l’appli Alarmes pour programmer la suite.`, color: '#1f62a8', levelLabel: '', mode: 'notif', alarmId: '' };
    occ.push([REMINDER, 'rappel', Math.max(until.getTime() - 7 * 86400000, nowMs + 3600000), '', '']);
  }
  return { defs, occ, until, count };
}

const REMINDER = 1888888888;
let lastSync = { count: 0, until: null };
let payloadErrors = [];
/* ---------- Santé des alarmes : alarmes perdues ou manquées ---------- */
/** À appeler AVANT syncNative : compare ce qu'Android a encore en mémoire avec ce qui devrait sonner. */
async function checkHealth(reason) {
  if (!Native || !Native.diag) return;
  let d;
  try { d = await Native.diag(); } catch (e) { return; }
  const now = Date.now();
  let fired = {};
  try { fired = JSON.parse(d.fired || '{}'); } catch (e) { /* ignore */ }
  // 1. Alarmes manquées : devaient sonner (36 h max) mais Android ne les a jamais déclenchées
  const since = Math.max(Number(d.since) || now, now - 36 * 3600000, Number(S.settings.restoredAt) || 0);
  const pauses = [S.settings.pause, S.settings.lastPause].filter(Boolean);
  const seen = new Set(S.settings.missedSeen || []);
  const missed = [];
  if (since < now - 90000) {
    for (const a of S.alarms) {
      if (!a.enabled) continue;
      const cal = a.schedule.type === 'weekly' && a.schedule.schoolOnly ? calIdsOf(a.schedule).map(id => calById(id).importedAt || 0) : [];
      const ref = Math.max(a.updatedAt || 0, a.createdAt || 0, ...cal);
      for (const t of occurrences(a, new Date(since), new Date(now - 90000), 50)) {
        if (t.getTime() <= ref) continue;
        const ds = ymd(t), nid = occNid(a.id, ds, fmtTime(t));
        if (fired[nid] || fired[hashInt(a.id + '|' + t.getTime())] || seen.has(nid)) continue; // 2e forme : versions 1.x
        // en pause à ce moment-là (même si la pause est finie depuis) : silence voulu
        if (pauses.some(p => ds >= p.from && ds <= p.until && (!p.stoppedAt || t.getTime() <= p.stoppedAt) && inPauseScope(a, p))) continue;
        missed.push({ nid, id: a.id, title: a.title || 'Alarme', at: t.getTime() });
      }
    }
  }
  if (missed.length) {
    S.missed = missed.sort((x, y) => x.at - y.at);
    S.missedLogged = S.missedLogged || new Set();
    for (const m of missed.filter(x => !S.missedLogged.has(x.nid) && S.missedLogged.add(x.nid))) try { await Native.addLog({ msg: `MANQUÉE : « ${m.title} » prévue ${fmtShort(new Date(m.at))} ${fmtTime(new Date(m.at))} n’a pas été déclenchée par Android` }); } catch (e) { /* ignore */ }
  }
  // 2. Alarmes perdues : Android n'a plus la prochaine sonnerie prévue
  const plan = nativePlan(), no = plan.occ.find(o => o[0] !== REMINDER && !plan.defs[o[1]].timer);
  const next = no && { at: no[2] };
  if (next && Number(d.stored) > 0) {
    const nextAt = Number(d.nextAt) || 0;
    const lost = d.nextOurs ? nextAt > next.at + 60000 : (!nextAt || nextAt > next.at + 60000);
    if (lost) {
      S.lost = true;
      try { await Native.addLog({ msg: `PERDUES : Android n’avait plus la prochaine alarme (${fmtShort(new Date(next.at))} ${fmtTime(new Date(next.at))}) → l’appli a sans doute été arrêtée par le système. Reprogrammation.` }); } catch (e) { /* ignore */ }
    }
  }
  if (reason) try { await Native.addLog({ msg: reason }); } catch (e) { /* ignore */ }
}
async function dismissMissed() {
  const seen = new Set(S.settings.missedSeen || []);
  for (const m of S.missed || []) seen.add(m.nid);
  S.settings.missedSeen = [...seen].slice(-200);
  S.missed = []; S.lost = false;
  await saveSettings();
}
async function openJournal() {
  let d = null;
  try { d = await Native.diag(); } catch (e) { toast('Journal indisponible'); return; }
  let log = [];
  try { log = JSON.parse(d.log || '[]'); } catch (e) { /* ignore */ }
  ED = null; BE = null; DP = null;
  const line = o => { const t = new Date(o.t); const bad = /ERREUR|MANQUÉE|PERDUES|ARRÊT FORCÉ|ATTENTION/.test(o.m); return `<div class="logl${bad ? ' bad' : ''}"><span>${fmtShort(t)} ${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}</span>${esc(o.m)}</div>`; };
  const nx = Number(d.nextAt) ? `${fmtShort(new Date(Number(d.nextAt)))} ${fmtTime(new Date(Number(d.nextAt)))}${d.nextOurs ? '' : ' (autre appli)'}` : 'aucune';
  $('#sheet').innerHTML = `
  <div class="sheet-head"><button data-jr="close" aria-label="Fermer"><svg class="i" aria-hidden="true"><use href="#i-close"/></svg></button><h3>Journal des alarmes</h3><span></span></div>
  <div class="sheet-body">
    <p class="note" style="margin-top:0">${d.stored} sonnerie(s) en mémoire · prochaine alarme connue d’Android : <b>${nx}</b>.</p>
    ${d.state ? `<p class="note" style="margin-top:0">${esc(d.state)}</p>` : ''}
    <div class="btns"><button class="btn small" data-jr="copy"><svg class="i" aria-hidden="true"><use href="#i-copy"/></svg>Copier</button><button class="btn small danger" data-jr="clear">Effacer</button></div>
    <div class="journal">${log.length ? log.slice().reverse().map(line).join('') : '<p class="note">Vide pour l’instant.</p>'}</div>
  </div>`;
  $('#sheet').onclick = async e => {
    const b = e.target.closest('[data-jr]'); if (!b) return;
    if (b.dataset.jr === 'close') { $('#sheet').onclick = null; closeSheet(); }
    if (b.dataset.jr === 'copy') {
      const txt = `Alarmes ${VERSION} · ${d.state || ''} · ${d.stored} en mémoire · prochaine ${nx}\n` + log.map(o => `${new Date(o.t).toLocaleString('fr-FR')} — ${o.m}`).join('\n');
      try { await navigator.clipboard.writeText(txt); toast('Journal copié'); } catch (e) { toast('Copie impossible'); }
    }
    if (b.dataset.jr === 'clear' && confirm('Effacer le journal ?')) { await Native.clearLog(); $('#sheet').onclick = null; closeSheet(); toast('Journal effacé'); }
  };
  showSheet();
}

/** Alarme de secours : copie la prochaine sonnerie (moins de 24 h) dans l'Horloge du téléphone. */
async function syncBackup() {
  if (!Native || !Native.clockBackup) return;
  const now = Date.now(), delay = Number(S.settings.backupDelay ?? 5);
  for (const a of S.alarms) {
    if (!a.backup || !a.enabled || a.mode === 'notif') continue;
    const n = nextOcc(a);
    if (!n) continue;
    const at = n.getTime() + delay * 60000;
    if (at - now > 23.5 * 3600000 || at - now < 3 * 60000) continue;
    try {
      const r = await Native.clockBackup({ at, label: 'Secours · ' + (a.title || 'Alarme') });
      if (r && r.created) toast(`Secours créé dans l’Horloge pour ${fmtTime(new Date(at))}`, 3500);
    } catch (e) { /* ignore */ }
  }
}

async function syncNative() {
  const plan = nativePlan();
  lastSync = { count: plan.count, until: plan.until };
  if (!Native || S.broken) return; // base illisible : ne surtout pas vider ce qu'Android a gardé
  try { await syncPhotos(); } catch (e) { /* les photos ne doivent jamais bloquer la programmation */ }
  try {
    const res = await Native.setPlan({ defs: plan.defs, occ: plan.occ, alive: S.alarms.filter(a => a.enabled).map(a => a.id), snoozeMin: Number(S.settings.snoozeMin) || 10 });
    if (res && res.failed > 0) toast(`${res.failed} alarme(s) refusée(s) par Android : voir le journal`, 6000);
  } catch (e) {
    toast('Programmation Android impossible : ' + (e.message || e), 6000);
    try { await Native.addLog({ msg: 'ERREUR : programmation impossible (' + (e.message || e) + ')' }); } catch (e2) { /* ignore */ }
  }
  for (const m of payloadErrors) try { await Native.addLog({ msg: 'ERREUR : alarme illisible, non programmée ' + m }); } catch (e) { /* ignore */ }
}

/* ---------- Sonnerie dans le navigateur (repli hors APK) ---------- */
let audioCtx = null, beepTimer = null;
let beepFade = 0, beepStart = 0;
function startBeep(fadeSec = 0) {
  beepFade = fadeSec; beepStart = Date.now();
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const beep = () => {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.frequency.value = 880; o.connect(g); g.connect(audioCtx.destination);
      const k = beepFade ? Math.min(1, Math.max(0.05, ((Date.now() - beepStart) / 1000 / beepFade) ** 2)) : 1;
      g.gain.setValueAtTime(0.25 * k, audioCtx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.5);
      o.start(); o.stop(audioCtx.currentTime + 0.5);
      if (navigator.vibrate) navigator.vibrate(400);
    };
    beep(); beepTimer = setInterval(beep, 900);
  } catch (e) { /* pas de son possible */ }
}
function stopBeep() { clearInterval(beepTimer); beepTimer = null; }

let ringTimer = null;
function showRing(a, when, ringIndex = 0) {
  const r = $('#ring');
  const eff = effRing(a);
  clearTimeout(ringTimer);
  r.style.setProperty('--c', cssColor(a));
  r.innerHTML = `
    <div class="t">${fmtTime(when || new Date())}</div>
    <div style="text-align:center;opacity:.9;text-transform:uppercase;letter-spacing:.1em;font-size:13px">${esc(levelOf(a) ? levelOf(a).label : '')}</div>
    <h3>${esc(a.title || 'Alarme')}</h3>
    ${(a.photos || []).length ? `<div class="ring-photos">${a.photos.map(p => `<img src="${p}" alt="">`).join('')}</div>` : ''}
    <div class="box">${esc(a.description || '(pas de description)')}</div>
    ${a.contact?.phone || a.place ? `<div class="btns">
      ${a.contact?.phone ? `<a class="btn" href="tel:${esc(a.contact.phone.replace(/[^\d+]/g, ''))}"><svg class="i" aria-hidden="true"><use href="#i-tel"/></svg>Appeler</a>` : ''}
      ${a.place ? `<a class="btn" href="${esc(placeNavUrl(a.place))}" target="_blank" rel="noopener"><svg class="i" aria-hidden="true"><use href="#i-pin"/></svg>Itinéraire</a>` : ''}
    </div>` : ''}
    <div class="btns">
      <button class="btn" data-r="snooze">Snooze ${S.settings.snoozeMin} min</button>
      <button class="btn" data-r="details">Détails</button>
    </div>
    <div class="btns"><button class="btn primary" data-r="stop">Arrêter</button></div>`;
  r.hidden = false;
  stopBeep(); startBeep(eff.fadeSec);
  ringTimer = setTimeout(() => {
    stopBeep(); r.hidden = true;
    if (ringIndex < eff.repeats) {
      toast(`Pas de réponse : nouvelle sonnerie dans ${S.settings.snoozeMin} min`, 4000);
      ringTimer = setTimeout(() => showRing(a, new Date(), ringIndex + 1), S.settings.snoozeMin * 60000);
    }
  }, eff.durationMin * 60000);
  r.onclick = e => {
    const act = e.target.dataset.r;
    if (!act) return;
    clearTimeout(ringTimer);
    stopBeep(); r.hidden = true;
    if (act === 'snooze') {
      const t = Date.now() + S.settings.snoozeMin * 60000;
      setTimeout(() => showRing(a, new Date()), t - Date.now());
    }
    if (act === 'details') openDetail(a.id);
  };
  if ('Notification' in window && Notification.permission === 'granted') {
    try { new Notification(a.title || 'Alarme', { body: a.description || '' }); } catch (e) { /* ignore */ }
  }
}

function webTick() {
  if (isNative) return;
  for (const t of S.timers || []) {
    if (t.endAt && t.endAt <= Date.now() && !t.rang) {
      t.rang = true; DB.set('timers', S.timers);
      showRing({ id: 'timer', title: (t.label || 'Compte à rebours terminé'), description: `Compte à rebours de ${fmtDur(t.duration)} terminé.`, color: '#6b3fa0', customColor: true, ring: { repeats: 0, fadeSec: 0 }, photos: [] }, new Date());
    }
  }
  const now = new Date();
  const from = new Date(now.getTime() - 60000);
  for (const a of S.alarms) {
    if (!a.enabled) continue;
    for (const d of occurrences(a, from, now, 5)) {
      const key = a.id + '|' + d.getTime();
      if (!S.fired[key]) {
        S.fired[key] = 1;
        DB.set('fired', S.fired);
        showRing(a, d);
      }
    }
  }
}

/* ---------- Navigation ---------- */
const TITLES = { list: 'Alarmes', calendar: 'Calendrier', timer: 'Compte à rebours', import: 'Importer', settings: 'Réglages' };
function go(tab) {
  if (tab !== S.tab) { S.selMode = false; S.sel.clear(); }
  S.tab = tab;
  $$('.tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  $('#viewTitle').textContent = TITLES[tab];
  render();
  updateSelBar();
  window.scrollTo(0, 0);
}
function render() {
  const v = $('#view');
  if (S.tab === 'list') renderList(v);
  else if (S.tab === 'calendar') renderCalendarTab(v);
  else if (S.tab === 'timer') renderTimers(v);
  else if (S.tab === 'import') renderImport(v);
  else renderSettings(v);
}

/* ---------- Vue liste ---------- */
function alarmCard(a, when) {
  const clips = [a.photos && a.photos.length && 'camera', a.contact && 'user', a.place && 'pin', a.source && 'import', a.event && (a.event.missing ? 'alert' : 'cal'), a.mode === 'notif' && 'belloff'].filter(Boolean).map(ic).join('');
  const sub = when ? `${capital(relDay(when))} · ${scheduleSummary(a)}` : scheduleSummary(a);
  const picking = S.selMode && (S.tab === 'list' || S.tab === 'calendar');
  const picked = picking && S.sel.has(a.id);
  return `<div class="card alarm ${a.enabled ? '' : 'off'} ${picked ? 'picked' : ''}" style="--c:${cssColor(a)}" ${picking ? `data-pick="${a.id}"` : `data-open="${a.id}"`}>
      <div class="time">${isRel(a) ? (when ? fmtTime(when) : ic('timer')) : esc(a.time)}</div>
      <div class="info">
        <div class="title">${esc(titleOf(a))}</div>
        <div class="sub">${a.schedule.type !== 'dates' ? ic('rep') : ''}${esc(sub)}</div>
        ${clips ? `<div class="clips">${clips}</div>` : ''}
      </div>
      ${picking ? `<span class="selbox">${picked ? '✓' : ''}</span>` : `<label class="switch" data-stop="1"><input type="checkbox" aria-label="Activer « ${esc(a.title || 'Alarme')} »" data-toggle="${a.id}" ${a.enabled ? 'checked' : ''}><span></span></label>`}
    </div>`;
}

function groupCard(g) {
  const first = g.items[0], a = first.a, open = S.openGroups.has(g.key);
  const last = g.items[g.items.length - 1];
  const span = first.n ? `${capital(relDay(first.n))}${g.items.length > 1 && last.n ? ' → ' + fmtShort(last.n) : ''}` : 'Terminées';
  return `<div class="card alarmgrp ${open ? 'open' : ''}" style="--c:${cssColor(a)}" data-grp="${esc(g.key)}">
      <div class="time">${esc(a.time)}</div>
      <div class="info"><div class="title">${esc(titleOf(a))}</div><div class="sub">${g.items.length} dates · ${esc(span)}</div></div>
      <span class="gcount">${g.items.length}<i>${open ? '▲' : '▼'}</i></span>
    </div>${open ? `<div class="grpbody"><div class="chips" style="margin:0 0 8px"><button class="chip" data-grpsel="${esc(g.items.map(x => x.a.id).join(','))}">≈ Sélectionner les ${g.items.length}</button></div>${g.items.map(x => alarmCard(x.a, x.n)).join('')}</div>` : ''}`;
}

function listMatches(a) {
  const w = norm(S.search).trim();
  return !w || norm(a.title + ' ' + a.description + ' ' + (a.source ? a.source.name : '')).includes(w);
}

/* ---------- Carte « Aujourd'hui » : prochaine sonnerie, frise du jour, voyant de santé ---------- */
function countdown(ms) {
  const m = Math.max(0, Math.round(ms / 60000));
  if (m < 1) return 'dans moins d’une minute';
  if (m < 60) return `dans ${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `dans ${h} h ${pad(m % 60)}`;
  const d = Math.floor(h / 24);
  return `dans ${d} jour${d > 1 ? 's' : ''}${h % 24 ? ' ' + (h % 24) + ' h' : ''}`;
}
function healthInfo() {
  const m = S.missed || [];
  if (m.length || S.lost) return { lvl: 'bad', txt: m.length ? `${m.length} alarme${m.length > 1 ? 's' : ''} manquée${m.length > 1 ? 's' : ''}` : 'Alarmes effacées par le système, reprogrammées' };
  if (!isNative) return { lvl: 'warn', txt: 'Mode navigateur : sonne seulement page ouverte' };
  const st = S.sys;
  if (st) {
    const ko = [[st.notifications, 'notifications'], [st.exact, 'heure exacte'], [st.overlay, 'affichage par-dessus'], [st.fullScreen, 'écran plein'], [st.batteryFree, 'économie de batterie'], [st.bgFree !== false, 'arrière-plan']].filter(x => !x[0]).map(x => x[1]);
    if (ko.length) return { lvl: 'warn', txt: 'À régler : ' + ko.join(', ') };
  }
  if (!lastSync.count) return { lvl: 'ok', txt: 'Aucune sonnerie à programmer' };
  return { lvl: 'ok', txt: lastSync.until ? `Tout est programmé jusqu’au ${fmtShort(lastSync.until)}` : 'Tout est programmé' };
}
/** Cadran de 24 h : les sonneries du jour, et l'aiguille à l'heure qu'il est. */
function dialHTML(day, now) {
  const pt = (h, r) => { const t = (h * 15 - 90) * Math.PI / 180; return [75 + r * Math.cos(t), 75 + r * Math.sin(t)].map(x => x.toFixed(1)); };
  let g = '';
  for (let k = 0; k < 48; k++) { const [a, b] = pt(k / 2, 68), [c, d] = pt(k / 2, k % 4 ? 62 : 57); g += `<path class="tk" d="M${a} ${b}L${c} ${d}"/>`; }
  for (const [t, x, y] of [[0, 75, 29], [6, 119, 79], [12, 75, 130], [18, 29, 79]]) g += `<text x="${x}" y="${y}">${t}</text>`;
  for (const x of day) { const [a, b] = pt(x.d.getHours() + x.d.getMinutes() / 60, 68); g += `<circle class="dt ${x.d < now ? 'past' : ''}" cx="${a}" cy="${b}" r="6" style="--c:${cssColor(x.a)}"/>`; }
  const [a, b] = pt(now.getHours() + now.getMinutes() / 60, 50);
  const lab = day.length ? 'Sonneries du jour : ' + day.map(x => `${fmtTime(x.d)} ${x.a.title || 'Alarme'}`).join(', ') : 'Aucune sonnerie aujourd’hui';
  return `<svg class="dial" viewBox="-4 -4 158 158" role="img" aria-label="${esc(lab)}">${g}<path class="hd" d="M75 75L${a} ${b}"/><circle class="hc" cx="75" cy="75" r="4"/></svg>`;
}
function todayCardHTML() {
  const now = new Date();
  const t0 = today0(), t1 = new Date(t0.getTime()); t1.setHours(23, 59, 59);
  const day = [];
  let next = null;
  for (const a of S.alarms) {
    if (!a.enabled) continue;
    for (const d of occurrences(a, t0, t1, 20)) day.push({ a, d });
    const n = nextOcc(a, now);
    if (n && (!next || n < next.d)) next = { a, d: n };
  }
  day.sort((x, y) => x.d - y.d);
  const h = healthInfo(), p = activePause();
  return `<div class="today" id="todayCard">
    <div class="hero">
      <div class="tnext" ${next ? `data-open="${next.a.id}" role="button" tabindex="0"` : ''}>
        <div class="tlabel">Prochaine</div>
        ${next ? `<div class="ttime">${fmtTime(next.d)}</div><div class="ttitle">${esc(titleOf(next.a))}</div>
        <div class="tsub">${ymd(next.d) === ymd(now) ? '' : esc(relDay(next.d)) + ' · '}${countdown(next.d - now)}</div>` : '<div class="ttitle">Aucune alarme à venir</div>'}
      </div>
      ${dialHTML(day, now)}
    </div>
    ${p ? `<div class="tpause">${ic('pause')}<span><b>En pause</b> : ${esc(pauseLabel(p))}</span><button class="btn small" data-pause="open">Modifier</button><button class="btn small" data-pause="stop">Reprendre</button></div>` : ''}
    <div class="tfoot">
      <button class="health ${h.lvl}" data-gohealth="1"><i></i><span>${esc(h.txt)}</span></button>
      ${p ? '' : `<button class="btn small line" data-pause="open">${ic('pause')}Pause</button>`}
    </div>
  </div>`;
}
function updateToday() {
  const el = $('#todayCard');
  if (!el || S.tab !== 'list' || document.hidden) return;
  el.outerHTML = todayCardHTML();
}

function openPause(draft) {
  ED = null; BE = null; DP = null; CF = null;
  const cur = activePause();
  const st = draft || (cur ? clone(cur) : { from: ymd(today0()), until: ymd(addDays(today0(), 6)), scopes: [{ kind: 'all' }] });
  const redraw = () => { const y = $('#sheet').scrollTop; openPause(st); $('#sheet').scrollTop = y; };
  const srcs = [...new Set(S.alarms.filter(a => a.source).map(a => a.source.name))];
  const has = sc => st.scopes.some(x => x.kind === sc.kind && x.id === sc.id && x.name === sc.name);
  const chip = (sc, label) => `<button class="chip ${has(sc) ? 'on' : ''}" data-psc='${esc(JSON.stringify(sc))}'>${esc(label)}</button>`;
  const n = S.alarms.filter(a => a.enabled && inPauseScope(a, st)).length;
  $('#sheet').innerHTML = `
  <div class="sheet-head"><button data-pz="close" aria-label="Fermer"><svg class="i" aria-hidden="true"><use href="#i-close"/></svg></button><h3>Mettre en pause</h3><button class="save" data-pz="save">Valider</button></div>
  <div class="sheet-body">
    <p class="note" style="margin-top:0">Vacances, maladie, grève : les alarmes choisies ne sonnent pas jusqu’à la date indiquée, puis reprennent toutes seules. Rien n’est supprimé.</p>
    <label class="f">Jusqu’au (inclus)</label>
    <input type="date" id="pzUntil" aria-label="Jusqu’au" value="${st.until}" min="${ymd(today0())}">
    <div class="chips" style="margin-top:8px">
      <button class="chip" data-pzd="0">Aujourd’hui seulement</button>
      <button class="chip" data-pzd="1">Jusqu’à demain</button>
      <button class="chip" data-pzd="6">1 semaine</button>
      <button class="chip" data-pzd="13">2 semaines</button>
    </div>
    <label class="f">Quelles alarmes ?</label>
    <div class="chips">
      ${chip({ kind: 'all' }, 'Toutes')}
      ${(S.cals || []).map(c => chip({ kind: 'cal', id: c.id }, 'Calendrier : ' + c.name)).join('')}
      ${srcs.map(nm => chip({ kind: 'src', name: nm }, 'Import : ' + nm)).join('')}
    </div>
    <p class="note"><b>${n}</b> alarme${n > 1 ? 's' : ''} concernée${n > 1 ? 's' : ''}. Tu peux cocher plusieurs groupes (ex. ton calendrier + l’import du lycée) et garder le reste actif.</p>
    ${cur ? '<div class="btns"><button class="btn danger" data-pz="stop">Arrêter la pause maintenant</button></div>' : ''}
  </div>`;
  $('#sheet').onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    const g = $('#pzUntil'); if (g && g.value) st.until = g.value;
    if (b.dataset.pzd !== undefined) { st.until = ymd(addDays(today0(), Number(b.dataset.pzd))); redraw(); return; }
    if (b.dataset.psc) {
      const sc = JSON.parse(b.dataset.psc);
      if (sc.kind === 'all') st.scopes = [{ kind: 'all' }];
      else {
        st.scopes = st.scopes.filter(x => x.kind !== 'all');
        const i = st.scopes.findIndex(x => x.kind === sc.kind && x.id === sc.id && x.name === sc.name);
        if (i >= 0) st.scopes.splice(i, 1); else st.scopes.push(sc);
        if (!st.scopes.length) st.scopes = [{ kind: 'all' }];
      }
      redraw(); return;
    }
    const done = async msg => { $('#sheet').onclick = null; closeSheet(); await saveSettings(); render(); toast(msg, 3500); };
    if (b.dataset.pz === 'close') { $('#sheet').onclick = null; closeSheet(); }
    if (b.dataset.pz === 'stop') { stopPause(); logAction('pause arrêtée'); await done('Pause arrêtée : les alarmes sonnent à nouveau'); }
    if (b.dataset.pz === 'save') { stopPause(); S.settings.pause = st; logAction('PAUSE : ' + pauseLabel(st)); await done('En pause : ' + pauseLabel(st)); }
  };
  showSheet();
}
function renderList(v) {
  if (!S.alarms.length) {
    S.selMode = false; S.sel.clear();
    v.innerHTML = `<div class="empty"><b>Aucune alarme</b>Touche + pour en créer une, ou importe un fichier de dates dans l'onglet Importer.</div>`;
    updateSelBar();
    return;
  }
  if (!$('#listSearch', v)) {
    v.innerHTML = `<div class="searchbar">
        <input type="search" id="listSearch" placeholder="Rechercher" aria-label="Rechercher une alarme" autocomplete="off">
        <button class="btn ib" data-cmdopen="1" aria-label="Commande en une phrase">${ic('pen')}</button>
        <button class="btn ib" data-sel="toggle" id="selToggle"></button>
      </div><div id="listBody"></div>`;
    $('#listSearch', v).value = S.search;
  }
  renderListBody();
}

function renderListBody() {
  const body = $('#listBody');
  if (!body) return;
  const st = $('#selToggle');
  st.innerHTML = S.selMode ? 'Terminer' : ic('sel'); st.setAttribute('aria-label', S.selMode ? 'Terminer la sélection' : 'Sélectionner plusieurs alarmes');
  const now = new Date();
  const withNext = S.alarms.map(a => ({ a, n: a.enabled ? nextOcc(a, now) : null }));
  let items = withNext;
  if (S.listFilter === 'week') items = items.filter(x => x.n && x.n - now < 7 * 86400000);
  if (S.listFilter === 'import') items = items.filter(x => x.a.source);
  if (S.listFilter === 'manual') items = items.filter(x => !x.a.source);
  items = items.filter(x => listMatches(x.a));
  S.visibleIds = items.map(x => x.a.id);

  const groups = { 'Récurrentes désactivées': [], "Aujourd'hui": [], 'Demain': [], 'Cette semaine': [], 'Plus tard': [], 'Désactivées ou terminées': [] };
  const t0 = today0();
  for (const x of items) {
    if (!x.a.enabled && x.a.schedule.type !== 'dates' && nextOcc({ ...x.a, enabled: true })) { groups['Récurrentes désactivées'].push(x); continue; }
    if (!x.n) { groups['Désactivées ou terminées'].push(x); continue; }
    const diff = Math.floor((new Date(x.n).setHours(0, 0, 0, 0) - t0) / 86400000);
    if (diff === 0) groups["Aujourd'hui"].push(x);
    else if (diff === 1) groups['Demain'].push(x);
    else if (diff < 7) groups['Cette semaine'].push(x);
    else groups['Plus tard'].push(x);
  }
  const hasImport = S.alarms.some(a => a.source);
  let html = `<div class="chips">
      <button class="chip ${S.listFilter === 'all' ? 'on' : ''}" data-filter="all">Toutes</button>
      <button class="chip ${S.listFilter === 'week' ? 'on' : ''}" data-filter="week">7 prochains jours</button>
      ${hasImport ? `<button class="chip ${S.listFilter === 'manual' ? 'on' : ''}" data-filter="manual">Manuelles</button>
      <button class="chip ${S.listFilter === 'import' ? 'on' : ''}" data-filter="import">Importées</button>` : ''}
    </div>`;
  const plain = !S.selMode && !S.search.trim();
  if (plain) html = todayCardHTML() + html;
  if (((S.missed && S.missed.length) || S.lost) && !S.selMode) {
    const m = S.missed || [];
    html += `<div class="card banner danger"><svg class="i" aria-hidden="true"><use href="#i-alert"/></svg><b>${m.length ? (m.length > 1 ? m.length + ' alarmes manquées' : 'Alarme manquée') : 'Alarmes effacées par le système'}</b>
      <div class="note">${m.slice(0, 3).map(x => `« ${esc(x.title)} » ${relDay(new Date(x.at))} à ${fmtTime(new Date(x.at))}`).join('<br>')}${m.length ? '<br>' : ''}${m.length > 1 ? 'Android ne les a pas déclenchées' : m.length ? 'Android ne l’a pas déclenchée' : 'Android n’avait plus tes prochaines alarmes'} : l’appli a sans doute été arrêtée par le système. Les prochaines sont reprogrammées. Vérifie le « Démarrage automatique » dans Réglages.</div>
      <div class="btns" style="margin:8px 0 0"><button class="btn small" data-health="settings">Réglages</button><button class="btn small" data-health="journal">Journal</button><button class="btn small" data-health="ok">OK</button></div></div>`;
  }
  if (schoolEnding() && !S.selMode) html += `<div class="card banner" data-goschool="1"><svg class="i" aria-hidden="true"><use href="#i-cal"/></svg><b>Calendriers</b><div class="note">${esc(schoolEnding())} Touche ici.</div></div>`;
  if (backupDue() && !S.selMode) html += `<div class="card banner" data-gobackup="1"><svg class="i" aria-hidden="true"><use href="#i-save"/></svg><b>Pense à sauvegarder tes alarmes</b><div class="note">${backupStatus()} Touche ici pour le faire.</div></div>`;
  if (S.search.trim()) html += `<p class="note" style="margin:0 4px 8px">${items.length} résultat${items.length > 1 ? 's' : ''} pour « ${esc(S.search.trim())} »</p>`;
  if (S.selMode) {
    const allIn = items.length && items.every(x => S.sel.has(x.a.id));
    html += `<div class="chips">
      <button class="chip ${allIn ? 'on' : ''}" data-sel="all">Tout sélectionner (${items.length})</button>
      ${S.sel.size ? `<button class="chip" data-sel="none">Tout désélectionner</button>` : ''}
    </div>`;
  }
  let any = false;
  for (const [name, arr] of Object.entries(groups)) {
    if (!arr.length) continue;
    any = true;
    arr.sort((x, y) => (x.n || lastOcc(x.a) || 0) - (y.n || lastOcc(y.a) || 0));
    // Alarmes semblables (même titre, même heure, dates isolées) : une seule carte à déplier
    let units = arr.map(x => ({ x }));
    if (plain) {
      const by = new Map();
      for (const x of arr) if (x.a.schedule.type === 'dates') { const k = simKey(x.a); by.set(k, (by.get(k) || 0) + 1); }
      const seen = new Map();
      units = [];
      for (const x of arr) {
        const k = x.a.schedule.type === 'dates' ? simKey(x.a) : null;
        if (!k || by.get(k) < 3) { units.push({ x }); continue; }
        if (seen.has(k)) { seen.get(k).items.push(x); continue; }
        const g = { key: name + '|' + k, items: [x] };
        seen.set(k, g); units.push({ g });
      }
    }
    const max = name === 'Plus tard' ? 60 : 9999;
    html += `<h2>${name} · ${arr.length}</h2>` + units.slice(0, max).map(u => u.g ? groupCard(u.g) : alarmCard(u.x.a, u.x.n)).join('');
    if (units.length > max) html += `<p class="note">… et ${units.length - max} autres (voir le calendrier).</p>`;
  }
  if (!any) html += `<div class="empty">${S.search.trim() ? 'Aucune alarme ne contient ce mot.' : 'Rien dans ce filtre.'}</div>`;
  body.innerHTML = html;
  updateSelBar();
}

/* ---------- Sélection multiple ---------- */
function updateSelBar() {
  let bar = $('#selBar');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'selBar'; bar.className = 'selbar'; bar.hidden = true;
    document.body.appendChild(bar);
    bar.addEventListener('click', e => { const b = e.target.closest('[data-sb]'); if (b && !b.disabled) selAction(b.dataset.sb); });
  }
  const on = S.selMode && (S.tab === 'list' || S.tab === 'calendar');
  document.body.classList.toggle('selmode', on);
  $('#fab').hidden = on || !(S.tab === 'list' || S.tab === 'calendar');
  bar.hidden = !on;
  if (!on) return;
  const n = S.sel.size, dis = n ? '' : 'disabled';
  const selA = S.alarms.filter(a => S.sel.has(a.id));
  const moreSim = selA.length && selA.length <= 400 ? new Set(selA.flatMap(a => similarOf(a).map(b => b.id)).filter(id => !S.sel.has(id))).size : 0;
  const nDates = selA.filter(a => a.schedule.type === 'dates').reduce((t, a) => t + a.schedule.dates.length, 0);
  bar.innerHTML = `<div class="selcount"><b>${n}</b> sélectionnée${n > 1 ? 's' : ''}</div>
    ${moreSim || nDates > 1 ? `<div class="selbtns two">
      ${moreSim ? `<button class="btn small" data-sb="similar">≈ Semblables (+${moreSim})</button>` : '<span></span>'}
      ${nDates > 1 ? `<button class="btn small" data-sb="dates"><svg class="i" aria-hidden="true"><use href="#i-cal"/></svg>Choisir les dates (${nDates})</button>` : '<span></span>'}
    </div>` : ''}
    <div class="selbtns">
      <button class="btn small primary" data-sb="edit" ${dis}>Modifier</button>
      <button class="btn small" data-sb="on" ${dis}>Activer</button>
      <button class="btn small" data-sb="off" ${dis}>Désactiver</button>
      <button class="btn small danger" data-sb="del" ${dis}>Supprimer</button>
    </div>`;
}

function refreshView() {
  if (S.tab === 'list') keepScroll(renderListBody);
  else keepScroll(render);
}

function startSelectionWith(id) {
  if (!id) return;
  S.selMode = true; S.sel.add(id);
  refreshView();
}

async function deleteWithUndo(id) {
  const idx = S.alarms.findIndex(a => a.id === id);
  if (idx < 0) return;
  const [a] = S.alarms.splice(idx, 1);
  S.sel.delete(id);
  const skipBefore = clone(S.skip);
  await rememberDeleted([a]);
  await toTrash([a], 'Supprimée (glissement)');
  await saveAlarms();
  refreshView();
  const several = a.schedule.type !== 'dates' || a.schedule.dates.length > 1;
  toastAction(`« ${(a.title || 'Alarme').slice(0, 40)} » supprimée${several ? ' (toutes ses dates)' : ''}`, 'Annuler', async () => {
    S.alarms.splice(Math.min(idx, S.alarms.length), 0, a);
    S.skip = skipBefore; await DB.set('importSkip', S.skip);
    S.trash = S.trash.filter(t => t.a.id !== a.id); await DB.set('trash', S.trash);
    logAction('annulation de la suppression ' + descA(a));
    await saveAlarms();
    refreshView();
    toast('Alarme restaurée');
  });
}

async function selAction(act) {
  const ids = new Set(S.sel);
  const n = ids.size;
  if (!n) return;
  if (act === 'edit') { openBulkEditor(); return; }
  if (act === 'similar') {
    const before = S.sel.size;
    for (const a of S.alarms) if (ids.has(a.id)) for (const b of similarOf(a)) S.sel.add(b.id);
    refreshView();
    toast(S.sel.size > before ? `${S.sel.size - before} alarme(s) semblable(s) ajoutée(s) · ${S.sel.size} au total` : 'Aucune autre alarme semblable');
    return;
  }
  if (act === 'dates') { openDatesPicker([...ids]); return; }
  if (act === 'on' || act === 'off') {
    S.alarms.forEach(a => { if (ids.has(a.id)) { a.enabled = act === 'on'; a.updatedAt = Date.now(); } });
    logAction(`${act === 'on' ? 'activation' : 'désactivation'} de ${n} alarme(s) : ${S.alarms.filter(a => ids.has(a.id)).slice(0, 3).map(descA).join(', ')}`);
    await saveAlarms(); refreshView();
    toast(`${n} alarme(s) ${act === 'on' ? 'activée(s)' : 'désactivée(s)'}`);
    return;
  }
  if (act === 'del') {
    if (!confirm(`Supprimer définitivement ${n} alarme(s) ?`)) return;
    await rememberDeleted(S.alarms.filter(a => ids.has(a.id)));
    await toTrash(S.alarms.filter(a => ids.has(a.id)), 'Supprimées (sélection)');
    S.alarms = S.alarms.filter(a => !ids.has(a.id));
    S.sel.clear(); S.selMode = false;
    await saveAlarms(); render();
    toast(`${n} alarme(s) supprimée(s)`);
  }
}

/* ---------- Journal des actions + corbeille ---------- */
function logAction(msg) {
  if (Native && Native.addLog) Native.addLog({ msg: 'Action : ' + msg }).catch(() => {});
}
const descA = a => `« ${(a.title || 'Alarme').slice(0, 50)} » ${isRel(a) ? '(avant les cours)' : a.time}`;
/** Garde les alarmes supprimées 30 jours pour pouvoir les restaurer. */
async function toTrash(list, why) {
  if (!list.length) return;
  const at = Date.now();
  for (const a of list) S.trash.unshift({ at, why, a: clone(a) });
  S.trash = S.trash.slice(0, 1500);
  await DB.set('trash', S.trash);
  logAction(`${why} : ${list.length > 3 ? list.length + ' alarmes dont ' : ''}${list.slice(0, 3).map(descA).join(', ')}`);
}
/** Éteindre une alarme récurrente : sauter un jour ou tout désactiver. */
function openToggleChoice(a) {
  ED = null; BE = null; DP = null; CF = null; CMD = null;
  const n = nextOcc(a);
  $('#sheet').innerHTML = `
  <div class="sheet-head"><button data-tc="close" aria-label="Fermer"><svg class="i" aria-hidden="true"><use href="#i-close"/></svg></button><h3>Éteindre l’alarme</h3><span></span></div>
  <div class="sheet-body">
    <div class="card"><b>${esc(titleOf(a))}</b><div class="note" style="margin:0"><svg class="i" aria-hidden="true"><use href="#i-rep"/></svg>${esc(isRel(a) ? relLabel(a.schedule.rel) : a.time)} · ${esc(scheduleSummary(a))}</div></div>
    <p class="note">C’est une alarme qui se répète. Que veux-tu faire ?</p>
    <div class="btns" style="flex-direction:column;align-items:stretch">
      <button class="btn primary" data-tc="skip"><svg class="i" aria-hidden="true"><use href="#i-skip"/></svg>Sauter seulement ${esc(relDay(n))} à ${fmtTime(n)}</button>
      <button class="btn" data-tc="off"><svg class="i" aria-hidden="true"><use href="#i-pause"/></svg>Désactiver tous les jours</button>
      <button class="btn" data-tc="close" aria-label="Fermer">Annuler</button>
    </div>
    <p class="note">« Sauter » : elle ne sonnera pas ce jour-là, puis reprendra normalement. « Désactiver » : elle ne sonnera plus du tout tant que tu ne la rallumes pas.</p>
  </div>`;
  $('#sheet').onclick = async e => {
    const b = e.target.closest('[data-tc]'); if (!b) return;
    const k = b.dataset.tc;
    $('#sheet').onclick = null; closeSheet();
    if (k === 'skip') {
      const day = ymd(n), sc = a.schedule;
      sc.except = [...new Set([...(sc.except || []), day])];
      sc.extra = (sc.extra || []).filter(x => x !== day);
      a.updatedAt = Date.now();
      await saveAlarms();
      logAction(`sautée le ${fmtShort(n)} ${descA(a)}`);
      const nn = nextOcc(a);
      toast(`Sautée ${relDay(n)} · prochaine ${nn ? relDay(nn) + ' ' + fmtTime(nn) : 'aucune'}`, 4000);
    } else if (k === 'off') {
      a.enabled = false; a.updatedAt = Date.now();
      await saveAlarms();
      logAction(`DÉSACTIVÉE (interrupteur, tous les jours) ${descA(a)}`);
      toast('Désactivée tous les jours · visible en haut de la liste', 4000);
    }
    refreshView();
  };
  showSheet();
}

function openTrash() {
  ED = null; BE = null; DP = null; CF = null;
  const groups = new Map();
  for (const t of S.trash) {
    const k = t.at + '|' + t.why;
    if (!groups.has(k)) groups.set(k, { at: t.at, why: t.why, items: [] });
    groups.get(k).items.push(t);
  }
  const gl = [...groups.values()];
  $('#sheet').innerHTML = `
  <div class="sheet-head"><button data-tr="close" aria-label="Fermer"><svg class="i" aria-hidden="true"><use href="#i-close"/></svg></button><h3>Corbeille</h3><span></span></div>
  <div class="sheet-body">
    <p class="note" style="margin-top:0">Les alarmes supprimées sont gardées 30 jours. Touche « Restaurer » pour les remettre telles quelles.</p>
    ${gl.length ? gl.map((g, i) => `<div class="card">
      <div class="note" style="margin:0">${fmtShort(new Date(g.at))} ${fmtTime(new Date(g.at))} · ${esc(g.why)}</div>
      <div style="margin:4px 0 8px"><b>${g.items.length > 1 ? g.items.length + ' alarmes' : esc(titleOf(g.items[0].a))}</b>${g.items.length > 1 ? `<div class="note" style="margin:0">${esc([...new Set(g.items.map(t => t.a.title || 'Alarme'))].slice(0, 4).join(', '))}</div>` : `<div class="note" style="margin:0">${esc(isRel(g.items[0].a) ? relLabel(g.items[0].a.schedule.rel) : g.items[0].a.time)} · ${esc(scheduleSummary(g.items[0].a))}</div>`}</div>
      <button class="btn small primary" data-trr="${i}"><svg class="i" aria-hidden="true"><use href="#i-undo"/></svg>Restaurer</button></div>`).join('') : '<p class="note">La corbeille est vide.</p>'}
  </div>`;
  $('#sheet').onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.tr === 'close') { $('#sheet').onclick = null; closeSheet(); return; }
    if (b.dataset.trr !== undefined) {
      const g = gl[Number(b.dataset.trr)];
      const ids = new Set(S.alarms.map(a => a.id));
      let n = 0;
      for (const t of g.items) {
        const a = clone(t.a);
        if (ids.has(a.id)) a.id = uid();
        S.alarms.push(a); n++;
        if (a.source && a.source.key && S.skip[a.source.name]) S.skip[a.source.name] = S.skip[a.source.name].filter(k => k !== a.source.key && k !== skipKey(a.source.key, a.source.day));
      }
      S.trash = S.trash.filter(t => !g.items.includes(t));
      await DB.set('trash', S.trash); await DB.set('importSkip', S.skip);
      await saveAlarms();
      logAction(`restauration depuis la corbeille : ${n} alarme(s)`);
      $('#sheet').onclick = null; closeSheet(); render();
      toast(`${n} alarme(s) restaurée(s)`, 3500);
    }
  };
  showSheet();
}

/* ---------- Alarmes semblables et choix des dates ---------- */
const simKey = a => norm((a.title || '').trim()) + '|' + (isRel(a) ? 'rel' : a.time);
function similarOf(a) { const k = simKey(a); return S.alarms.filter(b => simKey(b) === k); }
/** Garde en mémoire les dates importées supprimées à la main, pour ne pas les recréer au prochain import. */
async function rememberDeleted(list) {
  let n = 0;
  for (const a of list) if (a.source && a.source.key && a.source.name) {
    const arr = S.skip[a.source.name] || (S.skip[a.source.name] = []), k = skipKey(a.source.key, a.source.day);
    if (!arr.includes(k)) { arr.push(k); n++; }
  }
  if (n) await DB.set('importSkip', S.skip);
}

let DP = null; // choix des dates en cours

/* ---------- Alarmes proches (à moins de 30 min) lors de l'enregistrement ---------- */
let CF = null;
/** Regroupe (par titre + heure) les autres alarmes qui sonnent le même jour à moins de tol minutes de l'alarme a. */
function findNear(a, tol = 30) {
  const from = new Date(), to = addDays(from, 400);
  const mine = {};
  for (const d of occurrences(a, from, to, 2000)) (mine[ymd(d)] = mine[ymd(d)] || []).push(d.getTime());
  if (!Object.keys(mine).length) return [];
  const ok = new Set(a.okWith || []);
  const groups = new Map();
  for (const b of S.alarms) {
    if (b.id === a.id || !b.enabled || ok.has(b.id) || (b.okWith || []).includes(a.id)) continue;
    for (const d of occurrences(b, from, to, 2000)) {
      const ts = mine[ymd(d)];
      if (!ts || !ts.some(t => Math.abs(t - d.getTime()) <= tol * 60000)) continue;
      const k = simKey(b);
      if (!groups.has(k)) groups.set(k, { key: k, title: b.title || 'Alarme', time: isRel(b) ? null : b.time, hits: [], del: false, pick: null });
      groups.get(k).hits.push({ id: b.id, ds: ymd(d), at: d.getTime() });
    }
  }
  return [...groups.values()].map(g => (g.hits.sort((x, y) => x.at - y.at), g));
}

function openConflicts(groups) {
  CF = { groups, open: null };
  renderConflicts();
  $('#sheet').scrollTop = 0;
}

function renderConflicts() {
  const n = CF.groups.reduce((t, g) => t + g.hits.length, 0);
  const myT = isRel(ED) ? relLabel(ED.schedule.rel) : ED.time;
  $('#sheet').innerHTML = `
  <div class="sheet-head"><button data-cf="back">‹</button><h3>Alarmes proches</h3><span></span></div>
  <div class="sheet-body">
    <div class="card note" style="margin-top:0">« <b>${esc(ED.title || 'Alarme')}</b> » (${esc(myT)}) sonnera <b>à moins de 30 min</b> d’autres alarmes, ${n} fois.
      Pour chacune, choisis de <b>garder les deux</b> ou de <b>supprimer l’ancienne</b> sur ces jours-là. Ton choix vaut pour toutes les dates (et l’appli ne reposera plus la question pour celles que tu gardes).</div>
    ${CF.groups.map((g, i) => {
      const nDel = g.pick ? g.pick.size : (g.del ? g.hits.length : 0);
      return `<div class="card cfg">
        <div class="row"><div><b>« ${esc(g.title)} »</b> ${g.time ? esc(g.time) : ''}<div class="note" style="margin:0">${g.hits.length} fois · ex. ${g.hits.slice(0, 3).map(h => `${fmtShort(new Date(h.at))} ${fmtTime(new Date(h.at))}`).join(', ')}${g.hits.length > 3 ? '…' : ''}</div></div></div>
        <div class="seg" style="margin-top:8px">
          <button data-cfk="${i}" class="${!nDel ? 'on' : ''}">Garder les deux</button>
          <button data-cfd="${i}" class="${nDel && nDel === g.hits.length ? 'on' : ''}">Supprimer l’ancienne</button>
        </div>
        <button class="linkbtn" data-cfo="${i}">${CF.open === i ? '▲ Masquer les dates' : '▼ Choisir date par date'}${nDel && nDel < g.hits.length ? ` (${nDel} à supprimer)` : ''}</button>
        ${CF.open === i ? `<div class="cfdates">${g.hits.map((h, j) => { const on = g.pick ? g.pick.has(j) : g.del; return `<button class="chip ${on ? 'del' : ''}" data-cfx="${i}:${j}">${on ? '× ' : ''}${fmtShort(new Date(h.at))} ${fmtTime(new Date(h.at))}</button>`; }).join('')}
          <p class="note">Touche une date pour la supprimer (×) ou la garder.</p></div>` : ''}
      </div>`;
    }).join('')}
    <div class="btns">
      <button class="btn primary" data-cf="apply">Enregistrer</button>
      <button class="btn" data-cf="back">Retour à l’alarme</button>
    </div>
  </div>`;
}

async function conflictClick(e) {
  const b = e.target.closest('button'); if (!b) return;
  const keep = () => { const y = $('#sheet').scrollTop; renderConflicts(); $('#sheet').scrollTop = y; };
  const G = i => CF.groups[Number(i)];
  if (b.dataset.cfk !== undefined) { const g = G(b.dataset.cfk); g.del = false; g.pick = null; keep(); return; }
  if (b.dataset.cfd !== undefined) { const g = G(b.dataset.cfd); g.del = true; g.pick = null; keep(); return; }
  if (b.dataset.cfo !== undefined) { const i = Number(b.dataset.cfo); CF.open = CF.open === i ? null : i; keep(); return; }
  if (b.dataset.cfx) {
    const [i, j] = b.dataset.cfx.split(':').map(Number); const g = G(i);
    if (!g.pick) g.pick = new Set(g.del ? g.hits.map((_, k) => k) : []);
    g.pick.has(j) ? g.pick.delete(j) : g.pick.add(j);
    g.del = g.pick.size === g.hits.length;
    keep(); return;
  }
  if (b.dataset.cf === 'back') { CF = null; renderEditor(); return; }
  if (b.dataset.cf === 'apply') {
    const removed = [];
    let nDel = 0;
    ED.okWith = ED.okWith || [];
    for (const g of CF.groups) {
      g.hits.forEach((h, j) => {
        const del = g.pick ? g.pick.has(j) : g.del;
        const x = S.alarms.find(y => y.id === h.id);
        if (!x) return;
        if (!del) { if (!ED.okWith.includes(x.id)) ED.okWith.push(x.id); return; }
        nDel++;
        if (x.schedule.type === 'dates') {
          x.schedule.dates = x.schedule.dates.filter(d => d !== h.ds);
          if (!x.schedule.dates.length) removed.push(x);
        } else {
          x.schedule.except = [...new Set([...(x.schedule.except || []), h.ds])];
          x.schedule.extra = (x.schedule.extra || []).filter(d => d !== h.ds);
        }
        x.updatedAt = Date.now();
      });
    }
    await rememberDeleted(removed);
    await toTrash(removed, 'Retirées (alarmes proches)');
    if (nDel) logAction(`alarmes proches : ${nDel} sonnerie(s) retirée(s) d’autres alarmes pour ${descA(ED)}`);
    const rm = new Set(removed.map(x => x.id));
    S.alarms = S.alarms.filter(x => !rm.has(x.id));
    ED.okWith = ED.okWith.filter(id => !rm.has(id));
    CF = null;
    renderEditor();
    await editorAction('save', { dataset: { ed: 'savenow' } });
    if (nDel) toast(`Enregistrée · ${nDel} sonnerie(s) en double supprimée(s)`, 4000);
  }
}

function openDatesPicker(ids) {
  ED = null; BE = null;
  const map = {};
  let recurring = 0;
  for (const a of S.alarms) {
    if (!ids.includes(a.id)) continue;
    if (a.schedule.type !== 'dates') { recurring++; continue; }
    for (const d of a.schedule.dates) (map[d] = map[d] || []).push(a.id);
  }
  const days = Object.keys(map).sort();
  if (!days.length) { toast('Ces alarmes n’ont pas de dates fixes : ouvre l’alarme pour retirer des jours dans son calendrier.', 4500); return; }
  const t = ymd(today0());
  const first = days.find(d => d >= t) || days[0];
  DP = { ids, map, days, del: new Set(), recurring, month: new Date(parseYmd(first).getFullYear(), parseYmd(first).getMonth(), 1) };
  renderDates();
  showSheet();
}

function renderDates() {
  const p = DP, t = ymd(today0());
  const nd = p.del.size, nAl = new Set([...p.del].flatMap(d => p.map[d])).size;
  const wds = [...new Set(p.days.map(d => parseYmd(d).getDay()))].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
  const past = p.days.filter(d => d < t).length;
  const cal = calendarHTML(p.month, (d, s) => {
    if (!p.map[s]) return {};
    const n = p.map[s].length;
    return p.del.has(s) ? { cls: 'except dpd', inner: n > 1 ? `<small class="dpn">×${n}</small>` : '' }
      : { cls: 'hit', style: '--c:var(--ok)', inner: n > 1 ? `<small class="dpn">×${n}</small>` : '' };
  });
  const s = $('#sheet');
  s.innerHTML = `
  <div class="sheet-head">
    <button data-dp="close" aria-label="Fermer"><svg class="i" aria-hidden="true"><use href="#i-close"/></svg></button>
    <h3>Choisir les dates</h3>
    <span></span>
  </div>
  <div class="sheet-body">
    <p class="note" style="margin-top:0"><b>${p.days.length}</b> dates. Touche les jours à <b>supprimer</b> : ils passent en barré. Fais défiler les mois avec ‹ ›.${p.recurring ? ` (${p.recurring} alarme(s) récurrente(s) non concernée(s) : retire leurs jours depuis l’alarme elle-même.)` : ''}</p>
    <div class="chips">
      <button class="chip" data-dpq="all">Tout</button>
      <button class="chip" data-dpq="none">Aucune</button>
      ${past ? `<button class="chip" data-dpq="past">Passées (${past})</button>` : ''}
      ${wds.length > 1 ? wds.map(w => `<button class="chip" data-dpq="wd${w}">${capital(JOURS[w])}s</button>`).join('') : ''}
    </div>
    ${cal}
    <p class="note">${nd ? `<b>${nd}</b> date(s) à supprimer${nAl !== nd ? ` (${nAl} alarmes)` : ''}.` : 'Aucune date choisie.'} Les dates importées supprimées ne seront pas recréées au prochain import du fichier.</p>
    <div class="btns">
      <button class="btn danger" data-dp="apply" ${nd ? '' : 'disabled'}><svg class="i" aria-hidden="true"><use href="#i-trash"/></svg>Supprimer ${nd || ''} date${nd > 1 ? 's' : ''}</button>
    </div>
  </div>`;
}

async function datesClick(e) {
  const p = DP, b = e.target.closest('button');
  if (!b) return;
  const t = ymd(today0());
  const keep = () => { const y = $('#sheet').scrollTop; renderDates(); $('#sheet').scrollTop = y; };
  if (b.dataset.dp === 'close') { closeSheet(); return; }
  if (b.dataset.cal) { p.month = new Date(p.month.getFullYear(), p.month.getMonth() + Number(b.dataset.cal), 1); keep(); return; }
  if (b.dataset.day) {
    const d = b.dataset.day;
    if (!p.map[d]) return;
    p.del.has(d) ? p.del.delete(d) : p.del.add(d);
    keep(); return;
  }
  if (b.dataset.dpq) {
    const q = b.dataset.dpq;
    if (q === 'all') p.days.forEach(d => p.del.add(d));
    else if (q === 'none') p.del.clear();
    else if (q === 'past') p.days.filter(d => d < t).forEach(d => p.del.add(d));
    else if (q.startsWith('wd')) {
      const w = Number(q.slice(2)), list = p.days.filter(d => parseYmd(d).getDay() === w);
      const allOn = list.every(d => p.del.has(d));
      list.forEach(d => allOn ? p.del.delete(d) : p.del.add(d));
    }
    keep(); return;
  }
  if (b.dataset.dp === 'apply') {
    const dels = new Set(p.del);
    if (!dels.size) return;
    if (!confirm(`Supprimer ${dels.size} date(s) ?`)) return;
    const snapAlarms = clone(S.alarms), snapSkip = clone(S.skip);
    const removed = [];
    for (const a of S.alarms) {
      if (!p.ids.includes(a.id) || a.schedule.type !== 'dates') continue;
      const left = a.schedule.dates.filter(d => !dels.has(d));
      if (left.length === a.schedule.dates.length) continue;
      if (!left.length) removed.push(a);
      else { a.schedule.dates = left; a.updatedAt = Date.now(); }
    }
    await rememberDeleted(removed);
    await toTrash(removed, 'Supprimées (choix des dates)');
    logAction(`choix des dates : ${dels.size} date(s) supprimée(s)`);
    const rm = new Set(removed.map(a => a.id));
    S.alarms = S.alarms.filter(a => !rm.has(a.id));
    for (const id of rm) S.sel.delete(id);
    if (!S.sel.size) S.selMode = false;
    closeSheet();
    await saveAlarms();
    refreshView();
    toastAction(`${dels.size} date(s) supprimée(s)`, 'Annuler', async () => {
      S.alarms = snapAlarms; S.skip = snapSkip;
      await DB.set('importSkip', S.skip);
      await saveAlarms(); refreshView(); toast('Dates restaurées');
    }, 8000);
  }
}

let BE = null; // modification groupée en cours

function openBulkEditor() {
  ED = null;
  BE = {
    ids: [...S.sel],
    timeMode: 'keep', timeValue: S.settings.defaultTime || '07:30', timeShift: '',
    dayShift: '', mode: '', level: '', color: '',
    soundMode: 'keep', sound: null, dur: '', rep: '', fade: '', max: '',
    placeMode: 'keep', placeLabel: '', placeUrl: '',
    contactMode: 'keep', ctName: '', ctPhone: '', ctEmail: '',
    addPhotos: [], clearPhotos: false, appendDesc: '', find: '', replace: '',
  };
  renderBulk();
  showSheet();
}

function readBulkFields() {
  if (!BE) return;
  const g = id => document.getElementById(id);
  const val = id => (g(id) ? g(id).value : undefined);
  if (g('beTime')) BE.timeValue = val('beTime') || BE.timeValue;
  if (g('beShift')) BE.timeShift = val('beShift');
  BE.dayShift = val('beDays') ?? BE.dayShift;
  BE.mode = val('beMode') ?? BE.mode;
  BE.dur = val('beDur') ?? BE.dur;
  BE.rep = val('beRep') ?? BE.rep;
  BE.fade = val('beFade') ?? BE.fade;
  BE.max = val('beMax') ?? BE.max;
  if (g('bePlLabel')) { BE.placeLabel = val('bePlLabel').trim(); BE.placeUrl = val('bePlUrl').trim(); }
  if (g('beCtName')) { BE.ctName = val('beCtName').trim(); BE.ctPhone = val('beCtPhone').trim(); BE.ctEmail = val('beCtEmail').trim(); }
  if (g('beClearPh')) BE.clearPhotos = g('beClearPh').checked;
  BE.appendDesc = val('beDesc') ?? BE.appendDesc;
  BE.find = val('beFind') ?? BE.find;
  BE.replace = val('beRepl') ?? BE.replace;
}

function renderBulk() {
  const b = BE, n = b.ids.length;
  const seg = (name, cur, opts) => `<div class="seg">${opts.map(([v, l]) => `<button data-be-${name}="${v}" class="${cur === v ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  const s = $('#sheet');
  s.innerHTML = `
  <div class="sheet-head">
    <button data-be="close" aria-label="Fermer"><svg class="i" aria-hidden="true"><use href="#i-close"/></svg></button>
    <h3>Modifier ${n} alarme${n > 1 ? 's' : ''}</h3>
    <button class="save" data-be="apply">Appliquer</button>
  </div>
  <div class="sheet-body">
    <p class="note">Seuls les réglages que tu changes sont appliqués. Le reste de chaque alarme ne bouge pas.</p>

    <label class="f">Heure</label>
    ${seg('time', b.timeMode, [['keep', 'Ne pas changer'], ['set', 'Fixer à'], ['shift', 'Décaler']])}
    ${b.timeMode === 'set' ? `<div style="margin-top:8px">${wheelTimeHTML('beTime', b.timeValue)}</div>` : ''}
    ${b.timeMode === 'shift' ? `<div class="row" style="margin-top:8px"><input type="number" id="beShift" value="${esc(b.timeShift)}" placeholder="ex. -30"><span style="flex:none">minutes</span></div><p class="note">Négatif = plus tôt. Passer minuit change aussi le jour.</p>` : ''}

    <label class="f">Décaler les dates</label>
    <div class="row"><input type="number" id="beDays" value="${esc(b.dayShift)}" placeholder="0"><span style="flex:none">jours</span></div>
    <p class="note">Négatif = plus tôt. Dates choisies, exceptions et périodes sont décalées ; les jours de la semaine aussi. Les répétitions « jours du mois » ne bougent pas.</p>

    <label class="f">Type</label>
    <select id="beMode" aria-label="Type">
      <option value="">Ne pas changer</option>
      <option value="alarm" ${b.mode === 'alarm' ? 'selected' : ''}>Sonnerie d'alarme</option>
      <option value="notif" ${b.mode === 'notif' ? 'selected' : ''}>Rappel discret</option>
    </select>

    <label class="f">Urgence (couleur)</label>
    <div class="chips" style="margin-bottom:6px"><button class="chip ${b.level === '' ? 'on' : ''}" data-be-level="">Ne pas changer</button></div>
    <div class="levels">${LEVELS.map(l => `<button data-be-level="${l.id}" class="${b.level === l.id ? 'on' : ''}" style="--c:${cssLevel(l.id)}">${l.label}</button>`).join('')}</div>
    <label class="custom-color"><input type="color" id="beColor" value="${b.color || '#6b3fa0'}"> Autre couleur${b.level === 'custom' ? ' (choisie)' : ''}</label>

    <div class="card" style="margin-top:14px">
      <b>Sonnerie</b>
      <label class="f">Son</label>
      ${seg('snd', b.soundMode, [['keep', 'Ne pas changer'], ['default', 'Par défaut'], ['set', 'Choisir']])}
      ${b.soundMode === 'set' ? `<div class="attach" style="margin-top:8px"><span><svg class="i" aria-hidden="true"><use href="#i-music"/></svg></span><div class="t"><b>${esc(b.sound ? b.sound.name : 'Aucun son choisi')}</b></div>${isNative && b.sound ? '<button class="btn small" data-be="preview" aria-label="Écouter le son"><svg class="i" aria-hidden="true"><use href="#i-play"/></svg></button>' : ''}</div>
        ${isNative ? `<div class="btns" style="margin-top:0"><button class="btn small" data-be="sysSound">Sons du téléphone</button><button class="btn small" data-be="fileSound">Fichier audio</button></div>` : '<p class="note">Choix du son : dans l’appli Android.</p>'}` : ''}
      <div class="row">
        <div><label class="f">Durée</label>
          <select id="beDur" aria-label="Durée de sonnerie"><option value="">Ne pas changer</option><option value="def" ${b.dur === 'def' ? 'selected' : ''}>Par défaut</option>${DUR_CHOICES.map(x => `<option value="${x}" ${b.dur === String(x) ? 'selected' : ''}>${x} min</option>`).join('')}</select></div>
        <div><label class="f">Répétitions</label>
          <select id="beRep" aria-label="Répétitions"><option value="">Ne pas changer</option><option value="def" ${b.rep === 'def' ? 'selected' : ''}>Par défaut</option>${REP_CHOICES.map(x => `<option value="${x}" ${b.rep === String(x) ? 'selected' : ''}>${x === 0 ? 'Aucune' : x + ' fois'}</option>`).join('')}</select></div>
      </div>
      ${fadeControlsHTML('beFade', 'beMax', b.fade, b.max, 'bulk')}
    </div>

    <label class="f">Lieu</label>
    ${seg('pl', b.placeMode, [['keep', 'Ne pas changer'], ['set', 'Définir'], ['remove', 'Retirer']])}
    ${b.placeMode === 'set' ? `<input type="text" id="bePlLabel" placeholder="Nom du lieu ou adresse" value="${esc(b.placeLabel)}" style="margin-top:8px">
      <input type="url" id="bePlUrl" placeholder="Lien Google Maps (facultatif)" value="${esc(b.placeUrl)}" style="margin-top:8px">` : ''}

    <label class="f">Contact</label>
    ${seg('ct', b.contactMode, [['keep', 'Ne pas changer'], ['set', 'Définir'], ['remove', 'Retirer']])}
    ${b.contactMode === 'set' ? `${isNative ? '<div class="btns"><button class="btn small" data-be="pickcontact">Choisir dans le répertoire</button></div>' : ''}
      <input type="text" id="beCtName" placeholder="Nom" value="${esc(b.ctName)}" style="margin-top:8px">
      <input type="tel" id="beCtPhone" placeholder="Téléphone" value="${esc(b.ctPhone)}" style="margin-top:8px">
      <input type="email" id="beCtEmail" placeholder="E-mail" value="${esc(b.ctEmail)}" style="margin-top:8px">` : ''}

    <label class="f">Photos à ajouter</label>
    <div class="photos">
      ${b.addPhotos.map((p, i) => `<div class="ph"><img src="${p}" alt=""><button class="x" data-be-delph="${i}"><svg class="i" aria-hidden="true"><use href="#i-close"/></svg></button></div>`).join('')}
      <button class="add" data-be="photo">+</button>
      <button class="add lib" data-be="library"><svg class="i" aria-hidden="true"><use href="#i-photos"/></svg><small>Mes photos</small></button>
    </div>
    <input type="file" id="bePhotoInput" accept="image/*" multiple hidden>
    <label class="custom-color"><input type="checkbox" id="beClearPh" ${b.clearPhotos ? 'checked' : ''} style="width:20px;height:20px"> Retirer d’abord les photos existantes</label>

    <label class="f">Ajouter à la fin de la description</label>
    <textarea id="beDesc" placeholder="Texte ajouté sur une nouvelle ligne" style="min-height:70px">${esc(b.appendDesc)}</textarea>

    <label class="f">Rechercher-remplacer dans les titres</label>
    <div class="row"><input type="text" id="beFind" placeholder="Rechercher" value="${esc(b.find)}"><input type="text" id="beRepl" placeholder="Remplacer par" value="${esc(b.replace)}"></div>
    <p class="note">Majuscules ignorées. Laisse « Remplacer par » vide pour effacer le mot.</p>

    <div class="btns" style="margin-top:22px"><button class="btn primary" data-be="apply">Appliquer à ${n} alarme${n > 1 ? 's' : ''}</button></div>
  </div>`;
}

function shiftSchedule(sc, n) {
  const f = d => ymd(addDays(parseYmd(d), n));
  sc.dates = (sc.dates || []).map(f).sort();
  sc.except = (sc.except || []).map(f);
  sc.extra = (sc.extra || []).map(f);
  if (sc.type !== 'dates') {
    if (sc.start) sc.start = f(sc.start);
    if (sc.end) sc.end = f(sc.end);
    if (sc.type === 'weekly') sc.weekdays = sc.weekdays.map(w => (((w + n) % 7) + 7) % 7);
  }
}

async function applyBulk() {
  readBulkFields();
  const b = BE;
  const ids = new Set(b.ids);
  const shiftMin = b.timeMode === 'shift' ? Math.round(Number(b.timeShift) || 0) : 0;
  const days = Math.round(Number(b.dayShift) || 0);
  const findRe = b.find.trim() ? new RegExp(b.find.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi') : null;
  const hasChange = (b.timeMode === 'set') || shiftMin || days || b.mode || b.level || b.soundMode !== 'keep' || b.dur || b.rep || b.fade || b.max
    || b.placeMode !== 'keep' || b.contactMode !== 'keep' || b.addPhotos.length || b.clearPhotos || b.appendDesc.trim() || findRe;
  if (!hasChange) { toast('Aucun changement choisi'); return; }
  if (b.soundMode === 'set' && !b.sound) { toast('Choisis un son, ou mets « Ne pas changer »'); return; }
  if (b.placeMode === 'set' && !b.placeLabel && !b.placeUrl) { toast('Indique le lieu, ou mets « Ne pas changer »'); return; }
  if (b.contactMode === 'set' && !b.ctName && !b.ctPhone && !b.ctEmail) { toast('Indique le contact, ou mets « Ne pas changer »'); return; }
  if (!confirm(`Appliquer ces changements à ${ids.size} alarme(s) ?`)) return;

  for (const a of S.alarms) {
    if (!ids.has(a.id)) continue;
    let dayShift = days;
    if (b.timeMode === 'set' && b.timeValue) a.time = b.timeValue;
    if (shiftMin) {
      const [h, m] = (a.time || '00:00').split(':').map(Number);
      let t = h * 60 + m + shiftMin;
      dayShift += Math.floor(t / 1440);
      t = ((t % 1440) + 1440) % 1440;
      a.time = `${pad(Math.floor(t / 60))}:${pad(t % 60)}`;
    }
    if (dayShift) shiftSchedule(a.schedule, dayShift);
    if (b.mode) a.mode = b.mode;
    if (b.level === 'custom') { a.color = b.color; a.customColor = true; }
    else if (b.level) { a.level = b.level; a.customColor = false; a.color = ''; }
    if (b.soundMode !== 'keep' || b.dur || b.rep || b.fade || b.max) a.ring = a.ring || {};
    if (b.fade) a.ring.fadeSec = b.fade === 'def' ? null : Number(b.fade);
    if (b.max) a.ring.maxVol = b.max === 'def' ? null : b.max === '1';
    if (b.soundMode === 'default') a.ring.sound = null;
    if (b.soundMode === 'set') a.ring.sound = b.sound;
    if (b.dur) a.ring.durationMin = b.dur === 'def' ? null : Number(b.dur);
    if (b.rep) a.ring.repeats = b.rep === 'def' ? null : Number(b.rep);
    if (b.placeMode === 'remove') a.place = null;
    if (b.placeMode === 'set') a.place = { label: b.placeLabel, url: b.placeUrl };
    if (b.contactMode === 'remove') a.contact = null;
    if (b.contactMode === 'set') a.contact = { name: b.ctName, phone: b.ctPhone, email: b.ctEmail };
    if (b.clearPhotos) a.photos = [];
    if (b.addPhotos.length) a.photos = [...(a.photos || []), ...b.addPhotos];
    if (b.appendDesc.trim()) a.description = (a.description ? a.description.replace(/\s+$/, '') + '\n\n' : '') + b.appendDesc.trim();
    if (findRe) a.title = a.title.replace(findRe, b.replace).replace(/\s{2,}/g, ' ').trim() || a.title;
    a.updatedAt = Date.now();
  }
  const n = ids.size;
  closeSheet();
  S.sel.clear(); S.selMode = false;
  await saveAlarms();
  render();
  toast(`${n} alarme(s) modifiée(s)`);
}

async function bulkClick(e) {
  const btn = e.target.closest('button');
  if (!btn) return;
  const d = btn.dataset;
  if (d.be === 'close') { closeSheet(); return; }
  readBulkFields();
  const y = $('#sheet').scrollTop;
  const rerender = () => { renderBulk(); $('#sheet').scrollTop = y; };
  if (d.beTime) { BE.timeMode = d.beTime; return rerender(); }
  if (d.beSnd) { BE.soundMode = d.beSnd; return rerender(); }
  if (d.bePl) { BE.placeMode = d.bePl; return rerender(); }
  if (d.beCt) { BE.contactMode = d.beCt; return rerender(); }
  if (d.beLevel !== undefined) { BE.level = d.beLevel; return rerender(); }
  if (d.beDelph !== undefined) { BE.addPhotos.splice(Number(d.beDelph), 1); return rerender(); }
  switch (d.be) {
    case 'apply': return applyBulk();
    case 'photo': $('#bePhotoInput').click(); return;
    case 'library': openPhotoPicker(list => { if (!BE) return; BE.addPhotos.push(...list); rerender(); }); return;
    case 'preview': return togglePreview(BE.sound);
    case 'sysSound': case 'fileSound': {
      const snd = await pickSound(d.be === 'fileSound' ? 'file' : 'system', BE.sound);
      if (snd) { BE.sound = snd; rerender(); }
      return;
    }
    case 'pickcontact':
      try {
        const r = await Native.pickContact();
        if (r && !r.cancelled) { BE.ctName = r.name || ''; BE.ctPhone = r.phone || ''; rerender(); }
      } catch (err) { toast('Contact non récupéré'); }
      return;
  }
}

/* ---------- Rouleaux de sélection (heures, minutes, secondes) ---------- */
const W_ITEM = 44, W_COPIES = 5;
function wheelCol(part, n, sel, target) {
  let items = '';
  for (let c = 0; c < W_COPIES; c++) for (let i = 0; i < n; i++) items += `<div class="witem" data-i="${c * n + i}">${pad(i)}</div>`;
  return `<div class="wcol" data-part="${part}" data-n="${n}" data-sel="${sel}" ${target ? `data-target="${target}"` : ''}><div class="wpad"></div>${items}<div class="wpad"></div></div>`;
}
/** Heure « HH:MM » : un rouleau pour les heures, un pour les minutes. */
function wheelTimeHTML(id, val, disabled) {
  const [h, m] = String(val || '07:30').split(':').map(Number);
  return `<div class="wheel ${disabled ? 'off' : ''}" data-kind="time" data-for="${id}">
      <div class="wband"></div>${wheelCol('h', 24, h || 0)}<div class="wsep">:</div>${wheelCol('m', 60, m || 0)}
    </div><input type="hidden" id="${id}" value="${pad(h || 0)}:${pad(m || 0)}">`;
}
/** Durée : rouleaux heures, minutes, secondes (chacun écrit dans son champ caché). */
function wheelHMSHTML(ids, vals) {
  return `<div class="wheel" data-kind="multi">
      <div class="wband"></div>
      ${wheelCol('h', 24, vals[0], ids[0])}<div class="wunit">h</div>
      ${wheelCol('m', 60, vals[1], ids[1])}<div class="wunit">min</div>
      ${wheelCol('s', 60, vals[2], ids[2])}<div class="wunit">s</div>
    </div>${ids.map((id, i) => `<input type="hidden" id="${id}" value="${vals[i]}">`).join('')}`;
}
function wheelColValue(col) { return Number(col.dataset.sel) || 0; }
function wheelPlace(col, v, smooth) {
  const n = Number(col.dataset.n);
  const top = (2 * n + v) * W_ITEM;
  if (smooth) col.scrollTo({ top, behavior: 'smooth' }); else col.scrollTop = top;
  col.dataset.sel = v;
  $$('.witem.sel', col).forEach(x => x.classList.remove('sel'));
  $$(`.witem[data-i="${2 * n + v}"]`, col).forEach(x => x.classList.add('sel'));
}
function wheelCommit(wheel) {
  const fire = inp => { inp.dispatchEvent(new Event('input', { bubbles: true })); inp.dispatchEvent(new Event('change', { bubbles: true })); };
  if (wheel.dataset.kind === 'time') {
    const inp = document.getElementById(wheel.dataset.for);
    const cols = $$('.wcol', wheel);
    const v = `${pad(wheelColValue(cols[0]))}:${pad(wheelColValue(cols[1]))}`;
    if (inp && inp.value !== v) { inp.value = v; fire(inp); }
  } else {
    for (const col of $$('.wcol', wheel)) {
      const inp = document.getElementById(col.dataset.target);
      const v = String(wheelColValue(col));
      if (inp && inp.value !== v) { inp.value = v; fire(inp); }
    }
  }
}
/** Valeur affichée au centre du rouleau en ce moment, même s'il tourne encore. */
function wheelNow(col) { const n = Number(col.dataset.n); return ((Math.round(col.scrollTop / W_ITEM) % n) + n) % n; }
/** Fixe tout de suite les rouleaux en mouvement (avant de traiter un appui sur un bouton). */
function wheelFlush() {
  for (const wheel of $$('.wheel')) {
    let moved = false;
    for (const col of $$('.wcol[data-moving]', wheel)) {
      delete col.dataset.moving;
      if (!col.clientHeight) continue;
      col.dataset.sel = col.dataset.goal !== undefined ? col.dataset.goal : wheelNow(col); moved = true;
    }
    if (moved) wheelCommit(wheel);
  }
}
document.addEventListener('click', e => { if (!e.target.closest('.wheel')) wheelFlush(); }, true);
function wheelInit(wheel) {
  wheel.dataset.init = '1';
  for (const col of $$('.wcol', wheel)) {
    const n = Number(col.dataset.n);
    wheelPlace(col, Number(col.dataset.sel) || 0, false);
    let t = null;
    const touched = () => { delete col.dataset.goal; };
    col.addEventListener('touchstart', touched, { passive: true });
    col.addEventListener('wheel', touched, { passive: true });
    col.addEventListener('scroll', () => {
      col.dataset.moving = '1';
      clearTimeout(t);
      t = setTimeout(() => {
        // rouleau remplacé ou masqué entre-temps : sa position ne veut plus rien dire (il vaudrait 00)
        if (!col.isConnected || !col.clientHeight) return;
        delete col.dataset.moving; delete col.dataset.goal;
        const idx = Math.round(col.scrollTop / W_ITEM);
        const v = ((idx % n) + n) % n;
        if (idx < n || idx >= (W_COPIES - 1) * n || Math.abs(col.scrollTop - idx * W_ITEM) > 2) wheelPlace(col, v, false);
        else {
          col.dataset.sel = v;
          $$('.witem.sel', col).forEach(x => x.classList.remove('sel'));
          const it = $(`.witem[data-i="${idx}"]`, col); if (it) it.classList.add('sel');
        }
        wheelCommit(wheel);
      }, 110);
    }, { passive: true });
    col.addEventListener('click', e => {
      const it = e.target.closest('.witem');
      if (it) { col.dataset.goal = Number(it.dataset.i) % n; col.dataset.moving = '1'; col.scrollTo({ top: Number(it.dataset.i) * W_ITEM, behavior: 'smooth' }); }
    });
  }
}
/** Met à jour un rouleau d'heure depuis le code (ex. raccourcis « dans 30 min »). */
function wheelSet(id, val) {
  const inp = document.getElementById(id); if (inp) inp.value = val;
  const w = document.querySelector(`.wheel[data-for="${id}"]`); if (!w) return;
  const [h, m] = val.split(':').map(Number);
  const cols = $$('.wcol', w);
  cols[0].dataset.goal = h; cols[1].dataset.goal = m;
  wheelPlace(cols[0], h, true); wheelPlace(cols[1], m, true);
}
new MutationObserver(() => { $$('.wheel:not([data-init])').forEach(wheelInit); })
  .observe(document.documentElement, { childList: true, subtree: true });

/* ---------- Mise à jour intégrée ---------- */
/* L'interface se met à jour sans réinstaller l'APK (paquet web publié sur GitHub). Un nouvel APK n'est demandé
   que si docs/version.json l'exige : « natif » = numéro de build Android minimal. */
const RELEASES_API = 'https://api.github.com/repos/ChrisSorbadere/alarmes/releases/latest';
const VERSION_URL = 'https://raw.githubusercontent.com/ChrisSorbadere/alarmes/main/docs/version.json';
const newer = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
async function getJson(url) {
  const c = new AbortController(), t = setTimeout(() => c.abort(), 20000);
  try {
    const r = await fetch(url, { cache: 'no-store', signal: c.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally { clearTimeout(t); }
}
let checking = false, lastAuto = 0;
async function checkUpdate(force) {
  if (!Native || checking) return S.update || null;
  if (!force && (!navigator.onLine || Date.now() - lastAuto < 3600000)) return S.update || null;
  checking = true; lastAuto = Date.now();
  try {
    if (!S.build) { const info = await Native.appInfo(); S.build = Number(info.versionCode) || 0; }
    const pub = await getJson(VERSION_URL);
    let u = null;
    if (S.build < (Number(pub.natif) || 0)) {
      const rel = await getJson(RELEASES_API), m = String(rel.tag_name || '').match(/^v?([\d.]+)-b(\d+)$/);
      const asset = (rel.assets || []).find(a => /\.apk$/i.test(a.name));
      if (m && asset && Number(m[2]) > S.build) u = { type: 'apk', version: m[1], url: asset.browser_download_url, name: asset.name };
    } else if (newer(pub.version, VERSION)) {
      u = { type: 'web', version: String(pub.version), url: `https://github.com/ChrisSorbadere/alarmes/releases/download/web-v${pub.version}/alarmes-web-${pub.version}.zip` };
    }
    S.update = u; S.lastUpdateCheck = Date.now(); S.settings.lastUpdateCheck = S.lastUpdateCheck;
    await DB.set('settings', S.settings);
  } catch (e) {
    if (force) toast(navigator.onLine ? 'Vérification impossible : ' + (e.message || e) : 'Pas de connexion : réessaie quand tu seras en ligne', 4000);
    S.checkFailed = true;
    checking = false; return S.update || null;
  }
  S.checkFailed = false; checking = false;
  return S.update;
}
/** Télécharge le paquet web et le prépare pour le prochain démarrage. */
async function prepareWeb(u) {
  if (u.ready) return;
  try { await LiveUpdate.downloadBundle({ url: u.url, bundleId: u.version }); }
  catch (e) { if (!/exist/i.test(String(e && e.message))) throw e; }
  await LiveUpdate.setNextBundle({ bundleId: u.version });
  u.ready = true;
}
/* Au démarrage et à chaque retour (une fois par heure) : appliquée aussitôt si rien n'a été touché, sinon bandeau. */
let touched = false;
['pointerdown', 'keydown', 'wheel'].forEach(t => addEventListener(t, () => { touched = true; }, { capture: true, passive: true }));
function updateBanner() {
  let b = $('#majBar');
  if (!S.update) { if (b) b.remove(); return; }
  if (!b) { b = document.createElement('button'); b.id = 'majBar'; b.className = 'majbar'; b.onclick = installUpdate; document.body.appendChild(b); }
  const web = S.update.type === 'web';
  b.innerHTML = `<span>Version ${esc(S.update.version)} ${web ? 'prête' : 'à installer'}</span><b>${web ? 'Redémarrer' : 'Installer'}</b>`;
}
async function autoUpdate(force) {
  if (force) lastAuto = 0;
  const u = await checkUpdate(false);
  if (!u) { updateBanner(); return; }
  if (u.type === 'web') {
    try { await prepareWeb(u); } catch (e) { return; }
    if (!touched && $('#sheet').hidden) { toast(`Mise à jour vers la version ${u.version}…`); setTimeout(() => LiveUpdate.reload(), 900); return; }
  }
  updateBanner();
}
let updating = false;
async function installUpdate() {
  if (!Native || updating) return;
  const u = S.update || await checkUpdate(true);
  if (!u) { if (!S.checkFailed) toast('Tu as la dernière version'); return; }
  if (ED && !leaveEditor()) return;
  updating = true;
  let h = null;
  try {
    if (u.type === 'web') {
      toast(`Téléchargement de la version ${u.version}…`, 60000);
      await prepareWeb(u); LiveUpdate.reload(); return;
    }
    if (!confirm(`La version ${u.version} change la partie Android : il faut installer un nouvel APK.\n\nUne sauvegarde va être enregistrée dans Téléchargements › Alarmes. Ne désinstalle pas l’appli : cela effacerait tes alarmes.`)) return;
    await autoBackup(true);
    toast(`Téléchargement de la version ${u.version}…`, 60000);
    h = await Native.addListener('updateProgress', p => { if (p.percent >= 0) toast(`Téléchargement : ${p.percent} %`, 60000); });
    await Native.downloadAndInstall({ url: u.url, name: u.name });
    toast('Touche « Mettre à jour » dans la fenêtre d’Android', 5000);
  } catch (e) {
    toast(e.code === 'NEED_PERMISSION' ? 'Autorise « Installer des applis inconnues » pour Alarmes, reviens et touche à nouveau Installer' : 'Mise à jour impossible : ' + (e.message || String(e)), 7000);
  } finally {
    updating = false;
    try { if (h) h.remove(); } catch (e) { /* ignore */ }
  }
}

/* ---------- Calendriers (jours de travail) ---------- */
// S.cals = [{ id, name, days: ['YYYY-MM-DD'], importedAt }] ; une alarme « selon calendrier » sonne si le jour
// figure dans AU MOINS UN des calendriers cochés (sc.calIds ; vide = le premier calendrier).
function refreshCalSets() {
  S.calSets = {};
  for (const c of S.cals || []) S.calSets[c.id] = new Set(c.days || []);
}
const calById = id => (S.cals || []).find(c => c.id === id);
function calIdsOf(sc) {
  const ids = (sc.calIds || []).filter(id => calById(id));
  return ids.length ? ids : (S.cals && S.cals[0] ? [S.cals[0].id] : []);
}
function inCals(sc, s) { return calIdsOf(sc).some(id => S.calSets[id] && S.calSets[id].has(s)); }
function calNames(sc) { const n = calIdsOf(sc).map(id => calById(id).name); return n.length ? n.join(' + ') : 'aucun calendrier'; }
async function saveCals() {
  refreshCalSets();
  await DB.set('calendars', S.cals);
  await syncNative();
}
/** Messages si un calendrier utilisé par une alarme est fini ou bientôt fini. */
function schoolEnding() {
  const used = S.alarms.filter(a => a.enabled && a.schedule.type === 'weekly' && a.schedule.schoolOnly);
  if (!used.length) return '';
  if (!S.cals.length) return 'Aucun calendrier enregistré : tes alarmes « selon calendrier » ne sonnent pas.';
  const ids = new Set(used.flatMap(a => calIdsOf(a.schedule)));
  const msgs = [];
  for (const id of ids) {
    const c = calById(id); if (!c || !c.days.length) continue;
    const last = parseYmd(c.days[c.days.length - 1]);
    const left = Math.round((last - today0()) / 86400000);
    if (left < 0) msgs.push(`« ${c.name} » est terminé : enregistre celui de la nouvelle année.`);
    else if (left <= 21) msgs.push(`« ${c.name} » se termine le ${fmtShort(last)} : pense à enregistrer celui de l’année suivante.`);
  }
  return msgs.join(' ');
}
function calSummary(c) {
  if (!c || !c.days.length) return '';
  const d = c.days;
  const a = parseYmd(d[0]), b = parseYmd(d[d.length - 1]);
  const m = x => { const n = MOIS[x.getMonth()]; return n.length <= 4 ? n : n.slice(0, n.startsWith('juil') ? 5 : 4) + '.'; };
  return `${d.length} jours · ${m(a)} ${a.getFullYear()} → ${m(b)} ${b.getFullYear()}${c.times && Object.keys(c.times).length ? ' · avec horaires des cours' : ''}`;
}
/** Lit un fichier (Excel, CSV, ICS) et garde ses dates. replaceId = calendrier à remplacer, sinon nouveau. */
async function importCalFile(file, replaceId) {
  try {
    const parsed = await readImportFile(file);
    const rows = parsed.rowsBySheet[parsed.sheet] || [];
    const hr = guessHeaderRow(rows);
    const map = autoMap(rows[hr] || []);
    const col = map.date !== undefined ? map.date : 0;
    const sy = defaultSchoolYear();
    const days = [], times = {}, bad = [];
    for (const r of rows.slice(hr + 1)) {
      const dt = parseDateCell(r[col], mo => (mo >= 8 ? sy : sy + 1));
      if (!dt) { if (cellText(r[col])) bad.push(cellText(r[col])); continue; }
      const ds = `${dt.y}-${pad(dt.m)}-${pad(dt.d)}`;
      days.push(ds);
      const t = map.time !== undefined ? parseTimeCell(r[map.time]) : null;
      if (t) (times[ds] = times[ds] || []).push(t);
    }
    if (!days.length) { toast('Aucune date trouvée dans ce fichier', 4000); return false; }
    for (const k of Object.keys(times)) times[k] = [...new Set(times[k])].sort();
    const hasTimes = Object.keys(times).length > 0;
    const sorted = [...new Set(days)].sort();
    let c = replaceId && calById(replaceId);
    if (c) { Object.assign(c, { days: sorted, importedAt: Date.now() }); if (hasTimes) c.times = times; else delete c.times; }
    else {
      const name = (prompt('Nom de ce calendrier (ex. « Mon emploi du temps », « Calendrier de mon épouse ») :', parsed.name) || '').trim() || parsed.name;
      c = { id: uid(), name, days: sorted, importedAt: Date.now() };
      if (hasTimes) c.times = times;
      S.cals.push(c);
    }
    await saveCals();
    toast(`« ${c.name} » : ${c.days.length} jours${hasTimes ? ' avec les horaires des cours' : ''}${bad.length ? ` · ${bad.length} date(s) illisible(s), ex. « ${bad[0].slice(0, 20)} »` : ''}`, bad.length ? 7000 : 3500);
    return true;
  } catch (e) { toast('Fichier illisible : ' + (e.message || e), 4000); return false; }
}
function relPanelHTML(sc) {
  const withT = calsWithTimes(sc);
  if (!withT.length) {
    return sc.rel ? '' : `<p class="note" style="margin-top:10px"><svg class="i" aria-hidden="true"><use href="#i-bulb"/></svg>Pour sonner <b>avant tes cours</b> (heure qui change selon le jour), enregistre ton calendrier <b>avec les horaires</b> (fichier des séances : colonnes Date + Créneau) dans Réglages › Calendriers.</p>`;
  }
  const rel = sc.rel;
  return `
    <label class="f">Heure de sonnerie</label>
    <div class="seg">
      <button data-rel="off" class="${!rel ? 'on' : ''}">Heure fixe</button>
      <button data-rel="on" class="${rel ? 'on' : ''}">Avant le 1er cours</button>
    </div>
    ${rel ? `
      <div class="seg" style="margin-top:8px">
        <button data-relw="am" class="${rel.which === 'am' ? 'on' : ''}">Matin</button>
        <button data-relw="pm" class="${rel.which === 'pm' ? 'on' : ''}">Après-midi</button>
        <button data-relw="both" class="${rel.which === 'both' ? 'on' : ''}">Les deux</button>
      </div>
      <div class="relrow"><span>Sonner</span><input type="number" id="edRelBefore" min="0" max="240" step="5" value="${rel.before}"><span>min avant</span></div>
      <div class="chips">${[20, 30, 40, 45, 60].map(n => `<button class="chip ${rel.before === n ? 'on' : ''}" data-relb="${n}">${n} min</button>`).join('')}</div>
      <p class="note relprev" id="edRelPrev">${esc(relPreview(ED) || 'Aucun cours trouvé dans les 5 prochaines semaines.')}</p>
      <p class="note" style="margin-top:0">L’heure est calculée chaque jour d’après tes horaires (semaines A et B comprises). « Matin » = 1er cours avant 13 h.</p>` : ''}`;
}

function weeklyPanelHTML(sc) {
  const has = S.cals && S.cals.length;
  const ids = calIdsOf(sc);
  const wds = WD_ORDER.map((w, i) => `<button data-wd="${w}" class="${sc.weekdays.includes(w) ? 'on' : ''}">${JOURS_COURTS[i]}</button>`).join('');
  return `
    <label class="f">Jours de la semaine</label>
    <div class="wd">${wds}</div>
    <div class="chips" style="margin-top:8px">
      <button class="chip" data-wdp="week">Lun → Ven</button>
      <button class="chip" data-wdp="all">Tous</button>
      <button class="chip" data-wdp="none">Aucun</button>
    </div>
    <div class="schoolbox ${sc.schoolOnly ? 'on' : ''}">
      <button class="schoolhead" data-school="${has ? 'toggle' : 'none'}">
        <span class="sico"><svg class="i" aria-hidden="true"><use href="#i-cal"/></svg></span>
        <span class="stxt"><b>Seulement les jours du calendrier</b><small>${has ? esc(calNames(sc)) : 'Aucun calendrier enregistré'}</small></span>
        ${has ? `<span class="switch"><input type="checkbox" ${sc.schoolOnly ? 'checked' : ''} tabindex="-1"><span></span></span>` : ''}
      </button>
      ${sc.schoolOnly && has ? `
        ${S.cals.length > 1 ? `<div class="chips calpick" style="margin-top:10px">${S.cals.map(c => `<button class="chip ${ids.includes(c.id) ? 'on' : ''}" data-calpick="${c.id}">${ids.includes(c.id) ? '✓ ' : ''}${esc(c.name)}</button>`).join('')}</div>
          <p class="note" style="margin-top:4px">${ids.length > 1 ? 'Sonne si le jour est dans <b>l’un ou l’autre</b> calendrier (sans double sonnerie).' : 'Coche plusieurs calendriers pour sonner les jours de l’un <b>ou</b> de l’autre.'}</p>` : ''}
        ${relPanelHTML(sc)}
        ${sc.rel ? '' : `<div class="seg" style="margin-top:10px">
          <button data-school="0" class="${!sc.dayOffset ? 'on' : ''}">Le jour même</button>
          <button data-school="-1" class="${sc.dayOffset === -1 ? 'on' : ''}">La veille</button>
        </div>`}
        <p class="note">${sc.weekdays.length ? `Ne sonne que les <b>${WD_ORDER.filter(x => sc.weekdays.includes(x)).map(x => JOURS[x]).join(', ')}</b> du calendrier. Touche « Aucun » pour sonner <b>tous</b> les jours du calendrier` : '<b>Tous les jours du calendrier.</b> Coche des jours pour n’en garder que certains'}${sc.dayOffset === -1 ? ' · sonne la veille (ex. lundi coché → dimanche)' : ''}.</p>` : ''}
      ${!has ? '<p class="note" style="margin:6px 0 0">À enregistrer une fois par an dans <b>Réglages › Calendriers</b>.</p>' : ''}
    </div>`;
}

/* ---------- Mes photos (bibliothèque) ---------- */
function inLibrary(data) { return (S.library || []).some(x => x.data === data); }

function openPhotoPicker(onPick) {
  let pk = $('#photoPicker');
  if (!pk) { pk = document.createElement('div'); pk.id = 'photoPicker'; pk.className = 'sheet picker'; document.body.appendChild(pk); }
  const chosen = new Set();
  const draw = () => {
    const lib = S.library || [];
    pk.innerHTML = `<div class="sheet-head"><button data-pp="close" aria-label="Fermer"><svg class="i" aria-hidden="true"><use href="#i-close"/></svg></button><h3>Mes photos</h3>
        <button class="save" data-pp="ok" ${chosen.size ? '' : 'disabled'}>Ajouter${chosen.size ? ' (' + chosen.size + ')' : ''}</button></div>
      <div class="sheet-body">
        ${lib.length ? `<p class="note">Touche les photos à joindre à l’alarme.</p>
          <div class="libgrid">${lib.map(ph => `<button class="libph ${chosen.has(ph.id) ? 'on' : ''}" data-pp-id="${ph.id}"><img src="${ph.data}" alt="">${chosen.has(ph.id) ? '<span>✓</span>' : ''}</button>`).join('')}</div>`
        : '<p class="note">Aucune photo enregistrée pour l’instant. Ajoute ici celles que tu utilises souvent.</p>'}
        <div class="btns"><button class="btn" data-pp="add">+ Ajouter des photos depuis le téléphone</button></div>
        <input type="file" id="ppFile" accept="image/*" multiple hidden>
      </div>`;
  };
  draw();
  pk.hidden = false;
  pk.onclick = async e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.pp === 'close') { pk.hidden = true; return; }
    if (b.dataset.pp === 'add') { const i = $('#ppFile'); i.value = ''; i.click(); return; }
    if (b.dataset.pp === 'ok') {
      const list = S.library.filter(x => chosen.has(x.id)).map(x => x.data);
      pk.hidden = true; onPick(list); return;
    }
    if (b.dataset.ppId) { const id = b.dataset.ppId; chosen.has(id) ? chosen.delete(id) : chosen.add(id); const y = pk.scrollTop; draw(); pk.scrollTop = y; }
  };
  pk.onchange = async e => {
    if (e.target.id !== 'ppFile') return;
    for (const f of e.target.files) {
      try { const ph = { id: uid(), data: await compressImage(f), addedAt: Date.now() }; S.library.push(ph); chosen.add(ph.id); } catch (err) { toast('Photo illisible'); }
    }
    await saveLibrary(); draw();
  };
}

/* ---------- Alarme rapide ---------- */
const QUICK_IN = [5, 10, 15, 30, 60, 120];
function quickDate(hhmm) {
  const t = atTime(ymd(today0()), hhmm);
  return t <= new Date() ? addDays(t, 1) : t;
}
function openQuick() {
  let q = $('#quick');
  if (!q) {
    q = document.createElement('div'); q.id = 'quick'; q.className = 'qwrap'; document.body.appendChild(q);
    q.addEventListener('click', quickClick);
    q.addEventListener('input', e => { if (e.target.id === 'qTime') { S.quick.time = e.target.value; quickWhen(); } });
  }
  const n = new Date(Date.now() + 15 * 60000);
  const m = Math.ceil(n.getMinutes() / 5) * 5;
  n.setMinutes(m, 0, 0);
  S.quick = { time: fmtTime(n), level: 'normal' };
  q.innerHTML = `<div class="qsheet">
      <div class="qhead"><b><svg class="i" aria-hidden="true"><use href="#i-bolt"/></svg>Alarme rapide</b><button class="btn small" data-q="close" aria-label="Fermer"><svg class="i" aria-hidden="true"><use href="#i-close"/></svg></button></div>
      ${wheelTimeHTML('qTime', S.quick.time)}
      <div class="note qwhen" id="qWhen"></div>
      <div class="chips qin">${QUICK_IN.map(mn => `<button class="chip" data-qin="${mn}">${mn < 60 ? 'dans ' + mn + ' min' : 'dans ' + mn / 60 + ' h'}</button>`).join('')}</div>
      <input type="text" id="qTitle" placeholder="Raison (facultatif)" autocomplete="off">
      <div class="levels" style="margin-top:10px">${LEVELS.map(l => `<button data-qlevel="${l.id}" class="${l.id === 'normal' ? 'on' : ''}" style="--c:${cssLevel(l.id)}">${l.label}</button>`).join('')}</div>
      <div class="btns">
        <button class="btn" data-q="more">Plus d’options…</button>
        <button class="btn primary" data-q="ok">Créer</button>
      </div>
    </div>`;
  q.hidden = false;
  quickWhen();
}
function quickWhen() {
  const d = quickDate(S.quick.time || '07:30');
  const el = $('#qWhen'); if (!el) return;
  const mins = Math.round((d - Date.now()) / 60000);
  el.textContent = `Sonnera ${relDay(d)} à ${fmtTime(d)} (dans ${mins >= 60 ? Math.floor(mins / 60) + ' h ' + pad(mins % 60) : mins + ' min'})`;
}
function quickAlarm() {
  const d = quickDate(S.quick.time || '07:30');
  const a = blankAlarm(ymd(d));
  a.time = fmtTime(d);
  a.title = ($('#qTitle').value || '').trim() || 'Alarme rapide';
  a.level = S.quick.level;
  return a;
}
async function quickClick(e) {
  const q = $('#quick');
  if (e.target === q) { q.hidden = true; return; }
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.q === 'close') { q.hidden = true; return; }
  if (b.dataset.qin) {
    const d = new Date(Date.now() + Number(b.dataset.qin) * 60000);
    S.quick.time = fmtTime(d); wheelSet('qTime', S.quick.time); quickWhen();
    $$('[data-qin]', q).forEach(x => x.classList.toggle('on', x === b));
    return;
  }
  if (b.dataset.qlevel) { S.quick.level = b.dataset.qlevel; $$('[data-qlevel]', q).forEach(x => x.classList.toggle('on', x === b)); return; }
  if (b.dataset.q === 'ok') {
    const a = quickAlarm();
    S.alarms.push(a); q.hidden = true;
    await saveAlarms(); render();
    const n = nextOcc(a);
    toastAction(`Alarme ${n ? relDay(n) + ' à ' + fmtTime(n) : 'créée'}`, 'Annuler', async () => { S.alarms = S.alarms.filter(x => x.id !== a.id); await saveAlarms(); render(); });
    return;
  }
  if (b.dataset.q === 'more') {
    const a = quickAlarm(); q.hidden = true;
    if (a.title === 'Alarme rapide') a.title = '';
    openEditor(null);
    Object.assign(ED, { time: a.time, title: a.title, level: a.level, schedule: a.schedule });
    ED._calMonth = new Date(parseYmd(a.schedule.dates[0]).getFullYear(), parseYmd(a.schedule.dates[0]).getMonth(), 1);
    ED._autoDay = false;
    renderEditor();
  }
}

/* ---------- Compte à rebours ---------- */
function fmtDur(ms) {
  const t = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60;
  const parts = [];
  if (h) parts.push(h + ' h');
  if (m) parts.push(m + ' min');
  if (sec || !parts.length) parts.push(sec + ' s');
  return parts.join(' ');
}
function fmtClock(ms) {
  const t = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60;
  return h ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}
const TIMER_PRESETS = [1, 3, 5, 10, 15, 20, 30, 45, 60, 90];
const timerLeft = t => t.endAt ? t.endAt - Date.now() : t.remaining;

function timerCardHTML(t) {
  const left = timerLeft(t);
  const done = t.endAt && left <= 0;
  const pct = Math.max(0, Math.min(100, 100 * (1 - Math.max(0, left) / t.duration)));
  return `<div class="card tcard ${done ? 'done' : ''} ${!t.endAt ? 'paused' : ''}" data-tid="${t.id}">
      <div class="trow"><div class="tlabel">${esc(t.label || 'Compte à rebours')} · ${fmtDur(t.duration)}</div></div>
      <div class="tclock" data-tclock="${t.id}">${done ? 'Terminé' : fmtClock(left)}</div>
      <div class="tbar"><i data-tbar="${t.id}" style="width:${pct}%"></i></div>
      <div class="tend note" data-tend="${t.id}">${done ? 'Terminé à ' + fmtTime(new Date(t.endAt)) : t.endAt ? 'Fin à ' + fmtTime(new Date(t.endAt)) : 'En pause'}</div>
      <div class="btns">
        ${done ? `<button class="btn" data-t="restart"><svg class="i" aria-hidden="true"><use href="#i-rep"/></svg>Relancer</button><button class="btn primary" data-t="dismiss">OK</button>` : `
        <button class="btn" data-t="plus">+1 min</button>
        <button class="btn" data-t="${t.endAt ? 'pause' : 'resume'}">${t.endAt ? '<svg class="i" aria-hidden="true"><use href="#i-pause"/></svg>Pause' : '<svg class="i" aria-hidden="true"><use href="#i-play"/></svg>Reprendre'}</button>
        <button class="btn danger" data-t="cancel">Annuler</button>`}
      </div>
    </div>`;
}

function renderTimers(v) {
  const tm = S.timerForm || (S.timerForm = { h: 0, m: 10, s: 0, label: '' });
  const running = S.timers || [];
  v.innerHTML = `
    ${running.length ? `<h2>En cours</h2>${running.map(timerCardHTML).join('')}` : ''}
    <h2>Nouveau compte à rebours</h2>
    <div class="card">
      <div class="chips">${TIMER_PRESETS.map(mn => `<button class="chip" data-tp="${mn}">${mn < 60 ? mn + ' min' : Math.floor(mn / 60) + ' h' + (mn % 60 ? ' ' + (mn % 60) : '')}</button>`).join('')}</div>
      ${wheelHMSHTML(['tH', 'tM', 'tS'], [tm.h, tm.m, tm.s])}
      <input type="text" id="tLabel" placeholder="Nom (facultatif) : pâtes, lessive, pause…" value="${esc(tm.label)}" style="margin-top:10px" autocomplete="off">
      <div class="btns"><button class="btn primary" data-t="start"><svg class="i" aria-hidden="true"><use href="#i-play"/></svg>Démarrer</button></div>
      <p class="note">Le compte à rebours sonne comme une alarme, même téléphone verrouillé ou appli fermée (son et durée de sonnerie par défaut).</p>
    </div>`;
}

function readTimerForm() {
  const g = id => Math.max(0, Math.floor(Number(($('#' + id) || {}).value) || 0));
  S.timerForm = { h: Math.min(23, g('tH')), m: Math.min(59, g('tM')), s: Math.min(59, g('tS')), label: (($('#tLabel') || {}).value || '').trim() };
}

async function startTimer(ms, label) {
  if (ms < 1000) { toast('Indique une durée'); return; }
  const t = { id: uid(), label, duration: ms, endAt: Date.now() + ms, remaining: ms, createdAt: Date.now() };
  S.timers.unshift(t);
  await saveTimers();
  if (S.tab === 'timer') render();
  toast(`Compte à rebours lancé : fin à ${fmtTime(new Date(t.endAt))}`);
}

async function timerAction(act, t) {
  if (act === 'pause') { t.remaining = Math.max(0, t.endAt - Date.now()); t.endAt = null; }
  else if (act === 'resume') { t.endAt = Date.now() + t.remaining; t.rang = false; }
  else if (act === 'plus') { if (t.endAt) t.endAt += 60000; else t.remaining += 60000; t.duration += 60000; }
  else if (act === 'cancel' || act === 'dismiss') { S.timers = S.timers.filter(x => x.id !== t.id); }
  else if (act === 'restart') { t.endAt = Date.now() + t.duration; t.remaining = t.duration; t.rang = false; }
  await saveTimers();
  keepScroll(render);
}

function bindTimers() {
  const v = $('#view');
  v.addEventListener('click', async e => {
    if (S.tab !== 'timer') return;
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.tp) {
      const mn = Number(b.dataset.tp);
      readTimerForm();
      await startTimer(mn * 60000, S.timerForm.label);
      return;
    }
    if (b.dataset.t === 'start') {
      readTimerForm();
      const f = S.timerForm;
      await startTimer(((f.h * 60 + f.m) * 60 + f.s) * 1000, f.label);
      return;
    }
    const card = b.closest('[data-tid]');
    if (card && b.dataset.t) {
      const t = S.timers.find(x => x.id === card.dataset.tid);
      if (t) await timerAction(b.dataset.t, t);
    }
  });
  v.addEventListener('change', e => { if (S.tab === 'timer' && /^t(H|M|S|Label)$/.test(e.target.id)) readTimerForm(); });
  // Mise à jour de l'affichage chaque seconde
  setInterval(() => {
    if (!(S.timers || []).length) return;
    if (!isNative) webTick();
    if (S.tab !== 'timer' || document.hidden) return;
    let needFull = false;
    for (const t of S.timers) {
      const left = timerLeft(t);
      const c = $(`[data-tclock="${t.id}"]`);
      if (!c) { needFull = true; continue; }
      if (t.endAt && left <= 0) { if (c.textContent !== 'Terminé') needFull = true; continue; }
      c.textContent = fmtClock(left);
      const bar = $(`[data-tbar="${t.id}"]`);
      if (bar) bar.style.width = Math.max(0, Math.min(100, 100 * (1 - Math.max(0, left) / t.duration))) + '%';
    }
    if (needFull) keepScroll(render);
  }, 1000);
}

/* ---------- Composant calendrier ---------- */
function calendarHTML(month, dayAttrs) {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const startOffset = (first.getDay() + 6) % 7;
  let d = addDays(first, -startOffset);
  const t = ymd(today0());
  let cells = JOURS_COURTS.map(j => `<div class="dow">${j}</div>`).join('');
  for (let i = 0; i < 42; i++) {
    const s = ymd(d);
    const at = dayAttrs(d, s) || {};
    const cls = ['cal-day', d.getMonth() !== month.getMonth() ? 'other' : '', s === t ? 'today' : '', at.cls || ''].join(' ');
    cells += `<button class="${cls}" data-day="${s}" style="${at.style || ''}">${d.getDate()}${at.inner || ''}</button>`;
    d = addDays(d, 1);
    if (i === 34 && d.getMonth() !== month.getMonth()) break;
  }
  return `<div class="cal">
    <div class="cal-head"><button data-cal="-1" aria-label="Mois précédent">‹</button><b>${MOIS[month.getMonth()]} ${month.getFullYear()}</b><button data-cal="1" aria-label="Mois suivant">›</button></div>
    <div class="cal-grid">${cells}</div></div>`;
}

/* ---------- Onglet calendrier ---------- */
function renderCalendarTab(v) {
  if (!S.calMonth) S.calMonth = new Date(today0().setDate(1));
  if (!S.calSel) S.calSel = ymd(today0());
  const m = S.calMonth;
  const from = addDays(new Date(m.getFullYear(), m.getMonth(), 1), -7);
  const to = addDays(new Date(m.getFullYear(), m.getMonth() + 1, 0), 8);
  const byDay = {};
  for (const a of S.alarms) {
    if (!a.enabled) continue;
    for (const d of occurrences(a, from, to, 400)) (byDay[ymd(d)] = byDay[ymd(d)] || []).push({ a, d });
  }
  const cal = calendarHTML(m, (d, s) => {
    const list = byDay[s] || [];
    if (!list.length) return { cls: s === S.calSel ? 'sel' : '' };
    const dots = list.slice(0, 4).map(x => `<i style="--c:${cssColor(x.a)}"></i>`).join('');
    return { cls: s === S.calSel ? 'sel' : '', inner: `<span class="dots">${dots}</span>` };
  });
  const sel = (byDay[S.calSel] || []).sort((x, y) => x.d - y.d);
  S.visibleIds = [...new Set(sel.map(x => x.a.id))];
  const allIn = S.visibleIds.length && S.visibleIds.every(id => S.sel.has(id));
  v.innerHTML = cal + `<div class="dayhead"><h2>${capital(fmtDate(parseYmd(S.calSel)))}</h2>
      ${sel.length || S.selMode ? `<button class="btn small" data-sel="toggle">${S.selMode ? 'Terminer' : 'Sélectionner'}</button>` : ''}</div>` +
    (S.selMode ? `<div class="chips">
        ${sel.length ? `<button class="chip ${allIn ? 'on' : ''}" data-sel="all">Tout le jour (${S.visibleIds.length})</button>` : ''}
        ${S.sel.size ? `<button class="chip" data-sel="none">Tout désélectionner</button>` : ''}
      </div><p class="note" style="margin:0 4px 8px">Tu peux changer de jour : ce qui est coché le reste.</p>` : '') +
    (sel.length ? sel.map(x => alarmCard(x.a, x.d)).join('') : `<p class="note" style="padding:0 4px">Aucune alarme ce jour-là.${S.selMode ? '' : ' Touche + pour en créer une à cette date.'}</p>`);
  updateSelBar();
}

/* ---------- Commandes en une phrase : supprimer, désactiver, sauter, pause, décaler… ---------- */
const CMD_VERBS = [
  [/^(supprime[rz]?|efface[rz]?|annule[rz]?|retire[rz]?|enl[eè]ve[rz]?)\b/, 'del'],
  [/^(d[ée]sactive[rz]?|coupe[rz]?|[ée]teins?)\b/, 'off'],
  [/^(r[ée]active[rz]?|active[rz]?|rallume[rz]?)\b/, 'on'],
  [/^(saute[rz]?|zappe[rz]?|passe[rz]?)\b/, 'skip'],
  [/^(reprends?|reprendre|fin de (la )?pause|arr[eê]te (la )?pause)\b/, 'resume'],
  [/^(mets? en pause|met en pause|pause|suspend[sr]?e?)\b/, 'pause'],
  [/^(d[ée]cale[rz]?|d[ée]place[rz]?|retarde[rz]?|repousse[rz]?)\b/, 'later'],
  [/^(avance[rz]?)\b/, 'earlier'],
];
const CMD_LABEL = { del: 'Supprimer', off: 'Désactiver', on: 'Réactiver', skip: 'Sauter', pause: 'Mettre en pause', resume: 'Reprendre', later: 'Décaler', earlier: 'Avancer' };

function parseCommand(text, now = new Date()) {
  const raw = (text || '').trim();
  let s = ' ' + norm(raw).replace(/[’']/g, ' ').replace(/[,;!?.]+/g, ' ').replace(/\s+/g, ' ').trim() + ' ';
  let verb = null;
  for (const [re, v] of CMD_VERBS) { const m = s.trim().match(re); if (m) { verb = v; s = ' ' + s.trim().slice(m[0].length) + ' '; break; } }
  if (!verb) return { verb: 'create' };
  const cut = re => { const m = s.match(re); if (m) s = s.replace(m[0], ' '); return m; };
  const WD = { dimanche: 0, lundi: 1, mardi: 2, mercredi: 3, jeudi: 4, vendredi: 5, samedi: 6 };
  const MO = ['janv', 'fevr', 'mars', 'avr', 'mai', 'juin', 'juil', 'aout', 'sept', 'oct', 'nov', 'dec'];
  const t0 = today0();
  const q = { verb, from: null, to: null, wds: [], time: null, words: '', imported: false, all: false, shift: 0, dated: false };
  let m;
  // décalage « de 15 min », « d 1 h », « de 1h30 »
  if (verb === 'later' || verb === 'earlier') {
    if ((m = cut(/\b(?:de |d )([+-]?\d+)\s*(?:h|heures?)\s*(\d{1,2})?\b/))) q.shift = Number(m[1]) * 60 + (m[2] ? Number(m[2]) : 0);
    else if ((m = cut(/\b(?:de |d )?([+-]?\d+)\s*(?:min|minutes?|mn)\b/))) q.shift = Number(m[1]);
    if (verb === 'earlier') q.shift = -Math.abs(q.shift);
  }
  // date seule (jj/mm[/aa]) ou « 3 décembre »
  const dateAt = (str) => {
    let mm;
    if ((mm = str.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/))) {
      let y = mm[3] ? Number(mm[3]) : now.getFullYear(); if (y < 100) y += 2000;
      let d = new Date(y, Number(mm[2]) - 1, Number(mm[1]));
      if (!mm[3] && d < addDays(t0, -60)) d = new Date(y + 1, Number(mm[2]) - 1, Number(mm[1]));
      return d;
    }
    if ((mm = str.match(/^(\d{1,2})(?:er)?\s+([a-z]+)$/))) {
      const mo = MO.findIndex(x => mm[2].startsWith(x)); if (mo < 0) return null;
      let d = new Date(now.getFullYear(), mo, Number(mm[1]));
      if (d < addDays(t0, -60)) d = new Date(now.getFullYear() + 1, mo, Number(mm[1]));
      return d;
    }
    if ((mm = str.match(/^(\d{1,2})(?:er)?$/))) {
      let d = new Date(now.getFullYear(), now.getMonth(), Number(mm[1]));
      if (d < t0) d = new Date(now.getFullYear(), now.getMonth() + 1, Number(mm[1]));
      return d;
    }
    return null;
  };
  const DATE = '(\\d{1,2}\\/\\d{1,2}(?:\\/\\d{2,4})?|\\d{1,2}(?:er)? (?:janv\\w*|fevr\\w*|mars|avr\\w*|mai|juin|juil\\w*|aout|sept\\w*|oct\\w*|nov\\w*|dec\\w*)|\\d{1,2}(?:er)?)';
  if ((m = cut(new RegExp('\\b(?:du|de) (?:le )?' + DATE + ' (?:au|a|jusqu au) (?:le )?' + DATE + '\\b')))) { q.from = dateAt(m[1]); q.to = dateAt(m[2]); }
  if ((m = cut(new RegExp('\\b(?:a partir du|a partir de|des le|depuis le|apres le|a compter du) ' + DATE + '\\b')))) { q.from = dateAt(m[1]); if (/apres/.test(m[0]) && q.from) q.from = addDays(q.from, 1); }
  if ((m = cut(new RegExp('\\b(?:jusqu au|jusqu a|avant le) ' + DATE + '\\b')))) { q.to = dateAt(m[1]); if (/avant/.test(m[0]) && q.to) q.to = addDays(q.to, -1); }
  if (!q.from && !q.to) {
    if (cut(/\bapres demain\b/)) q.from = q.to = addDays(t0, 2);
    else if (cut(/\bdemain\b/)) q.from = q.to = addDays(t0, 1);
    else if (cut(/\b(aujourd hui|ce soir|ce matin|cet apres midi)\b/)) q.from = q.to = t0;
    else if (cut(/\bla semaine prochaine\b/)) { const mon = addDays(t0, ((8 - t0.getDay()) % 7) || 7); q.from = mon; q.to = addDays(mon, 6); }
    else if (cut(/\bcette semaine\b/)) { q.from = t0; q.to = addDays(t0, (7 - t0.getDay()) % 7); }
    else if ((m = cut(/\b(?:en|de|d|pour|du mois de|au mois de) (janv\w*|fevr\w*|mars|avr\w*|mai|juin|juil\w*|aout|sept\w*|oct\w*|nov\w*|dec\w*)\b/))) {
      const mo = MO.findIndex(x => m[1].startsWith(x));
      let y = now.getFullYear(); if (mo < now.getMonth() - 1) y++;
      q.from = new Date(y, mo, 1); q.to = new Date(y, mo + 1, 0);
    } else if ((m = cut(new RegExp('\\b(?:le |du |pour le )(' + DATE.slice(1, -1) + ')\\b(?! ?h)'))) || (m = cut(/\b(\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)\b/))) { const d = dateAt(m[1]); if (d) q.from = q.to = d; }
  }
  // jours de la semaine : pluriel/« les »/« chaque » = filtre ; singulier = prochain jour
  if ((m = cut(/\b(?:tous les |toutes les |chaque |les |du |le |des )?((?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s?(?: (?:et|ou) (?:le |les )?(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s?)*)( prochain)?\b/))) {
    const days = (m[1].match(/lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche/g) || []).map(x => WD[x]);
    const plural = /s\b/.test(m[1]) || /tous|toutes|chaque|les |des |du /.test(m[0]) || days.length > 1;
    if (plural || q.from || q.to) q.wds = days;
    else { const add = ((days[0] - now.getDay() + 7) % 7) || 7; q.from = q.to = addDays(t0, add); }
  }
  // heure
  if ((m = cut(/\b(?:a |de |vers |pour )?(\d{1,2})\s*(?:h|:)\s*(\d{2})?\b/))) {
    const h = Number(m[1]), mi = m[2] ? Number(m[2]) : 0;
    if (h < 24 && mi < 60) q.time = `${pad(h)}:${pad(mi)}`;
  }
  if (cut(/\b(importees?|du fichier|des imports?)\b/)) q.imported = true;
  if (cut(/\b(toutes? (les )?alarmes?|tout|toutes|tous)\b/)) q.all = true;
  // reste = mots du titre
  let w = s.replace(/\b(l|la|le|les|un|une|des|de|du|d|alarmes?|rappels?|sonneries?|mes|mon|ma|pour|a|au|aux|et|qui|sonne|sonnent|en|jusqu)\b/g, ' ').replace(/\s+/g, ' ').trim();
  q.words = w;
  q.dated = !!(q.from || q.to || q.wds.length || q.time);
  if (verb === 'pause' && !q.to && q.from) { q.to = q.from; q.from = t0; }
  return q;
}

function cmdSummary(q) {
  const p = [CMD_LABEL[q.verb]];
  p.push(q.words ? `« ${q.words} »` : (q.imported ? 'les alarmes importées' : 'toutes les alarmes'));
  if (q.wds.length) p.push('les ' + q.wds.map(x => JOURS[x] + 's').join(' et '));
  if (q.from && q.to && ymd(q.from) === ymd(q.to)) p.push('le ' + fmtShort(q.from));
  else { if (q.from) p.push('à partir du ' + fmtShort(q.from)); if (q.to) p.push('jusqu’au ' + fmtShort(q.to)); }
  if (q.time) p.push('à ' + q.time);
  if (q.shift) p.push(`de ${q.shift > 0 ? '+' : ''}${q.shift} min`);
  return p.join(' · ');
}

/** Alarmes correspondant aux mots / à l'import. */
/** Alarmes visées, en ignorant celles que l'action ne changerait pas (réactiver une alarme déjà active…). */
function cmdAlarmsFor(q) {
  const l = cmdAlarms(q);
  if (q.dated) return l;
  if (q.verb === 'on') return l.filter(a => !a.enabled);
  if (q.verb === 'off') return l.filter(a => a.enabled && (a.schedule.type !== 'dates' || nextOcc(a)));
  return l;
}
/** Pré-cochage : titre exact (« Lycée ») s'il y en a, sinon tout. */
function cmdPrecheck(q, list) {
  const words = (q.words || '').split(' ').filter(x => x.length > 1).join(' ');
  const clean = a => norm(a.title || '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (q.verb !== 'del' || !words) return list;
  const exact = list.filter(a => clean(a) === words);
  return exact.length ? exact : list;
}

function cmdAlarms(q) {
  const words = q.words ? q.words.split(' ').filter(x => x.length > 1) : [];
  const pool = S.alarms.filter(a => !q.imported || a.source);
  if (!words.length) return pool;
  const clean = a => norm(a.title || '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  // 1. titre exactement égal (« Lycée » ≠ « Partir au lycée »), 2. titre contenant tous les mots, 3. description
  const inTitle = pool.filter(a => words.every(x => clean(a).includes(x)));
  if (inTitle.length) return inTitle;
  return pool.filter(a => { const t = norm(a.description || ''); return words.every(x => t.includes(x)); });
}

/** Sonneries visées (alarme + date) dans la période et les filtres. */
function cmdHits(q, list) {
  const from = q.from && q.from > today0() ? q.from : new Date();
  const to = q.to ? new Date(q.to.getFullYear(), q.to.getMonth(), q.to.getDate(), 23, 59) : addDays(new Date(), 400);
  const hits = [];
  for (const a of list) {
    for (const d of occurrences({ ...a, enabled: true }, from, to, 800)) {
      if (q.wds.length && !q.wds.includes(d.getDay())) continue;
      if (q.time && fmtTime(d) !== q.time) continue;
      hits.push({ a, d, ds: ymd(d) });
    }
  }
  return hits.sort((x, y) => x.d - y.d);
}

let CMD = null;

function openCommand(prefill) {
  ED = null; BE = null; DP = null; CF = null;
  CMD = { text: prefill || '', q: null };
  renderCommand();
  showSheet();
  setTimeout(() => { const i = $('#cmdText'); if (i && !prefill) i.focus(); }, 80);
}

function renderCommand() {
  const c = CMD, q = c.q;
  let body = '';
  if (q && q.verb === 'resume') {
    const p = activePause();
    body = `<div class="card note">${p ? `Arrêter la pause en cours (${esc(pauseLabel(p))}) ?` : 'Aucune pause en cours.'}</div>
      ${p ? '<div class="btns"><button class="btn primary" data-cmd="apply">Reprendre maintenant</button></div>' : ''}`;
  } else if (q && q.verb === 'pause' && !q.words && !q.imported) {
    const until = q.to || addDays(today0(), 6);
    c.pauseUntil = until;
    body = `<div class="card note">Mettre <b>toutes les alarmes</b> en pause jusqu’au <b>${fmtShort(until)}</b> inclus. Elles reprendront ensuite toutes seules.</div>
      <div class="btns"><button class="btn primary" data-cmd="apply"><svg class="i" aria-hidden="true"><use href="#i-pause"/></svg>Mettre en pause</button></div>`;
  } else if (q) {
    const list = cmdAlarmsFor(q);
    const whole = (q.verb === 'off' || q.verb === 'on' || q.verb === 'del' || q.verb === 'later' || q.verb === 'earlier') && !q.dated;
    c.whole = whole;
    if (!list.length) body = `<div class="card note">${q.verb === 'on' ? 'Aucune alarme désactivée' : q.verb === 'off' ? 'Aucune alarme active' : 'Aucune alarme'} ne correspond à « ${esc(q.words || '…')} ». Essaie un autre mot du titre.</div>`;
    else if (whole) {
      c.list = list; c.pick = c.pick || new Set(cmdPrecheck(q, list).map(a => a.id));
      list.sort((x, y) => (y.schedule.type !== 'dates') - (x.schedule.type !== 'dates') || (c.pick.has(y.id) - c.pick.has(x.id)));
      body = `<p class="note" style="margin-top:0"><b>${list.length}</b> alarme${list.length > 1 ? 's' : ''} trouvée${list.length > 1 ? 's' : ''} (${q.verb === 'del' ? 'toutes leurs dates' : 'en entier'}). <b>Vérifie les cases</b> avant de valider :</p>
        <div class="cmdlist">${list.slice(0, 300).map(a => `<button class="cmditem ${c.pick.has(a.id) ? 'on' : ''}" data-cmda="${a.id}"><i>${c.pick.has(a.id) ? '✓' : ''}</i><span><b>${a.schedule.type !== 'dates' ? '<svg class="i" aria-hidden="true"><use href="#i-rep"/></svg>' : ''}${esc(titleOf(a))}</b><small>${esc(isRel(a) ? relLabel(a.schedule.rel) : a.time)} · ${esc(scheduleSummary(a))}${a.enabled ? '' : ' · désactivée'}${a.schedule.type === 'dates' && !nextOcc({ ...a, enabled: true }) ? ' · passée' : ''}</small></span></button>`).join('')}</div>`;
      if (q.verb === 'later' || q.verb === 'earlier') body += q.shift ? '' : '<p class="note">Précise la durée, ex. « décale Dossiers casier de 15 min ».</p>';
      body += `<div class="btns"><button class="btn ${q.verb === 'del' ? 'danger' : 'primary'}" data-cmd="apply" ${c.pick.size && (q.shift || !/later|earlier/.test(q.verb)) ? '' : 'disabled'}>${CMD_LABEL[q.verb]} ${c.pick.size} alarme${c.pick.size > 1 ? 's' : ''}</button></div>`;
    } else {
      const hits = cmdHits(q, list);
      const pre = new Set(cmdPrecheck(q, list).map(a => a.id));
      c.hits = hits; c.pick = c.pick || new Set(hits.map((h, i) => pre.has(h.a.id) ? i : -1).filter(i => i >= 0));
      if (!hits.length) body = `<div class="card note">${list.length} alarme(s) « ${esc(q.words || 'toutes')} » trouvée(s), mais aucune sonnerie dans cette période.</div>`;
      else {
        const nA = new Set(hits.map(h => h.a.id)).size;
        body = `<p class="note" style="margin-top:0"><b>${hits.length}</b> sonnerie${hits.length > 1 ? 's' : ''} trouvée${hits.length > 1 ? 's' : ''} (${nA} alarme${nA > 1 ? 's' : ''}). Touche une date pour la garder ou la reprendre :</p>
          <div class="cmddates">${hits.slice(0, 400).map((h, i) => `<button class="chip ${c.pick.has(i) ? (q.verb === 'del' || q.verb === 'skip' || q.verb === 'off' || q.verb === 'pause' ? 'del' : 'on') : ''}" data-cmdh="${i}">${esc((h.a.title || 'Alarme').slice(0, 22))} · ${fmtShort(h.d)} ${fmtTime(h.d)}${q.shift && c.pick.has(i) ? ' → ' + fmtTime(new Date(h.d.getTime() + q.shift * 60000)) : ''}</button>`).join('')}</div>
          ${hits.length > 400 ? `<p class="note">… et ${hits.length - 400} autres.</p>` : ''}
          ${(q.verb === 'later' || q.verb === 'earlier') && !q.shift ? '<p class="note">Précise la durée, ex. « décale Dossiers casier demain de 15 min ».</p>' : ''}
          <div class="chips" style="margin-top:8px"><button class="chip" data-cmd="all">Tout cocher</button><button class="chip" data-cmd="none">Tout décocher</button></div>
          <div class="btns"><button class="btn ${q.verb === 'del' ? 'danger' : 'primary'}" data-cmd="apply" ${c.pick.size && (q.shift || !/later|earlier/.test(q.verb)) ? '' : 'disabled'}>${CMD_LABEL[q.verb === 'pause' ? 'skip' : q.verb]} ${c.pick.size} sonnerie${c.pick.size > 1 ? 's' : ''}</button></div>`;
      }
    }
  }
  $('#sheet').innerHTML = `
  <div class="sheet-head"><button data-cmd="close" aria-label="Fermer"><svg class="i" aria-hidden="true"><use href="#i-close"/></svg></button><h3><svg class="i" aria-hidden="true"><use href="#i-pen"/></svg>Commande</h3><span></span></div>
  <div class="sheet-body">
    <div class="nlbox" style="margin-top:0"><input type="text" id="cmdText" value="${esc(c.text)}" placeholder="Ex. « supprime les Dossiers casier du mercredi »" autocomplete="off" enterkeyhint="go"><button class="btn small primary" data-cmd="go">OK</button></div>
    ${q ? `<div class="cmdsum">${esc(cmdSummary(q))}</div>` : `<p class="note">Écris ou dicte (micro du clavier) une phrase. L’appli te montre toujours ce qu’elle a compris <b>avant</b> d’agir, et tout ce qui est supprimé va dans la corbeille.</p>
      <div class="chips">${['supprime les alarmes de demain', 'supprime Dossiers casier du mercredi', 'désactive Sandwich', 'réactive Sandwich', 'saute Debout demain', 'pause jusqu’au 25/11', 'reprends', 'décale Partir au lycée de 10 min', 'avance Dossiers casier vendredi de 15 min', 'supprime Lycée à partir du 1/12', 'mardi 8h rendre les copies 5B'].map(x => `<button class="chip" data-cmdex="${esc(x)}">${esc(x)}</button>`).join('')}</div>`}
    ${body}
  </div>`;
}

async function cmdClick(e) {
  const b = e.target.closest('button'); if (!b) return;
  const c = CMD;
  const keep = () => { const y = $('#sheet').scrollTop; renderCommand(); $('#sheet').scrollTop = y; };
  if (b.dataset.cmd === 'close') { closeSheet(); return; }
  if (b.dataset.cmdex) { c.text = b.dataset.cmdex; return cmdGo(); }
  if (b.dataset.cmd === 'go') { c.text = ($('#cmdText') || {}).value || ''; return cmdGo(); }
  if (b.dataset.cmda) { c.pick.has(b.dataset.cmda) ? c.pick.delete(b.dataset.cmda) : c.pick.add(b.dataset.cmda); keep(); return; }
  if (b.dataset.cmdh !== undefined) { const i = Number(b.dataset.cmdh); c.pick.has(i) ? c.pick.delete(i) : c.pick.add(i); keep(); return; }
  if (b.dataset.cmd === 'all') { c.pick = new Set(c.hits.map((_, i) => i)); keep(); return; }
  if (b.dataset.cmd === 'none') { c.pick = new Set(); keep(); return; }
  if (b.dataset.cmd === 'apply') return cmdApply();
}

function cmdGo() {
  const c = CMD;
  const q = parseCommand(c.text);
  if (q.verb === 'create') {
    const r = parseNatural(c.text);
    if (!r) { c.q = null; renderCommand(); toast('Je n’ai pas compris. Commence par un verbe (supprime, désactive, saute, décale…) ou indique une heure pour créer une alarme.', 5000); return; }
    closeSheet();
    // après la fin du toucher en cours (sinon il refermerait la nouvelle feuille)
    setTimeout(() => {
      openEditor(null, r.schedule && r.schedule.dates && r.schedule.dates[0]);
      if (r.title) ED.title = r.title;
      if (r.time) ED.time = r.time;
      if (r.schedule) ED.schedule = r.schedule;
      ED._autoDay = false;
      renderEditor();
      toast('Nouvelle alarme préremplie : vérifie puis Enregistrer', 4000);
    }, 50);
    return;
  }
  c.q = q; c.pick = null; c.hits = null; c.list = null;
  renderCommand();
}

/** Applique l'action sur une sonnerie (alarme a, jour ds). Renvoie l'alarme à mettre à la corbeille si elle disparaît. */
function cmdDropDay(a, ds) {
  const sc = a.schedule;
  if (sc.type === 'dates') {
    sc.dates = sc.dates.filter(x => x !== ds);
    a.updatedAt = Date.now();
    return sc.dates.length ? null : a;
  }
  sc.except = [...new Set([...(sc.except || []), ds])];
  sc.extra = (sc.extra || []).filter(x => x !== ds);
  a.updatedAt = Date.now();
  return null;
}

async function cmdApply() {
  const c = CMD, q = c.q;
  const done = async (msg) => { closeSheet(); await saveAlarms(); render(); toast(msg, 4500); };
  if (q.verb === 'resume') { stopPause(); await saveSettings(); logAction('commande : pause arrêtée'); closeSheet(); render(); toast('Pause arrêtée : les alarmes sonnent à nouveau'); return; }
  if (q.verb === 'pause' && !q.words && !q.imported) {
    stopPause();
    S.settings.pause = { from: ymd(today0()), until: ymd(c.pauseUntil), scopes: [{ kind: 'all' }] };
    await saveSettings(); logAction('commande : PAUSE ' + pauseLabel(S.settings.pause)); closeSheet(); render();
    toast('En pause : ' + pauseLabel(S.settings.pause), 4000); return;
  }
  const snapA = clone(S.alarms), snapSkip = clone(S.skip);
  if (c.whole) {
    const sel = S.alarms.filter(a => c.pick.has(a.id));
    if (!sel.length) return;
    if (q.verb === 'del') {
      if (!confirm(`Supprimer ${sel.length} alarme(s) en entier ?`)) return;
      await rememberDeleted(sel); await toTrash(sel, 'Supprimées (commande)');
      S.alarms = S.alarms.filter(a => !c.pick.has(a.id));
    } else if (q.verb === 'off' || q.verb === 'on') {
      sel.forEach(a => { a.enabled = q.verb === 'on'; a.updatedAt = Date.now(); });
    } else if (q.shift) {
      sel.forEach(a => {
        if (isRel(a)) a.schedule.rel.before = Math.max(0, a.schedule.rel.before - q.shift);
        else a.time = fmtTime(new Date(atTime(ymd(today0()), a.time).getTime() + q.shift * 60000));
        a.updatedAt = Date.now();
      });
    }
    logAction(`commande « ${c.text} » : ${sel.length} alarme(s)`);
    await done(`${CMD_LABEL[q.verb]} : ${sel.length} alarme(s)`);
  } else {
    const hits = c.hits.filter((_, i) => c.pick.has(i));
    if (!hits.length) return;
    if (q.verb === 'del' && hits.length > 20 && !confirm(`Supprimer ${hits.length} sonneries ?`)) return;
    const removed = [];
    if (q.verb === 'on') {
      for (const h of hits) { h.a.enabled = true; h.a.updatedAt = Date.now(); const sc = h.a.schedule; if (sc.except) sc.except = sc.except.filter(x => x !== h.ds); }
    } else if (q.verb === 'later' || q.verb === 'earlier') {
      // chaque sonnerie déplacée devient une alarme « date choisie » à la nouvelle heure
      const byA = new Map();
      for (const h of hits) { if (!byA.has(h.a.id)) byA.set(h.a.id, { a: h.a, list: [] }); byA.get(h.a.id).list.push(h); }
      for (const { a, list } of byA.values()) {
        const groups = new Map();
        for (const h of list) {
          const nd = new Date(h.d.getTime() + q.shift * 60000);
          const k = fmtTime(nd);
          if (!groups.has(k)) groups.set(k, []);
          groups.get(k).push(ymd(nd));
          const r = cmdDropDay(a, h.ds); if (r) removed.push(r);
        }
        for (const [time, dates] of groups) {
          const n = clone(a); n.id = uid(); n.time = time; n.source = null;
          n.schedule = Object.assign(newSchedule('dates'), { dates: [...new Set(dates)].sort() });
          n.createdAt = n.updatedAt = Date.now(); delete n.okWith;
          S.alarms.push(n);
        }
      }
    } else {
      for (const h of hits) { const r = cmdDropDay(h.a, h.ds); if (r) removed.push(r); }
      if (q.verb === 'del' || q.verb === 'skip' || q.verb === 'off' || q.verb === 'pause') await rememberDeleted(removed);
    }
    const rm = new Set(removed.map(a => a.id));
    if (rm.size) { await toTrash(removed, 'Retirées (commande)'); S.alarms = S.alarms.filter(a => !rm.has(a.id)); }
    logAction(`commande « ${c.text} » : ${hits.length} sonnerie(s)`);
    closeSheet(); await saveAlarms(); render();
    toastAction(`${CMD_LABEL[q.verb === 'pause' ? 'skip' : q.verb]} : ${hits.length} sonnerie(s)`, 'Annuler', async () => {
      S.alarms = snapA; S.skip = snapSkip; await DB.set('importSkip', S.skip); await saveAlarms(); render();
      logAction(`annulation de la commande « ${c.text} »`); toast('Commande annulée');
    }, 8000);
  }
}

/* ---------- Saisie en une phrase ---------- */
function parseNatural(text, now = new Date()) {
  let s = ' ' + (text || '').replace(/\s+/g, ' ').trim() + ' ';
  if (s.trim().length < 2) return null;
  const A = 'a-zA-ZÀ-ÿ';
  const cut = re => { const m = s.match(re); if (m) s = s.replace(m[0], ' '); return m; };
  const WD = { dimanche: 0, lundi: 1, mardi: 2, mercredi: 3, jeudi: 4, vendredi: 5, samedi: 6 };
  const wdRe = '(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s?';
  const MO = ['janv', 'fevr', 'mars', 'avr', 'mai', 'juin', 'juil', 'aout', 'sept', 'oct', 'nov', 'dec'];
  let time = null, date = null, sched = null, found = false, m;

  // dans 20 min / dans 2 heures
  if ((m = cut(/\bdans\s+(\d+)\s*(min(?:utes?)?|mn|h(?:eures?)?)\b/i))) {
    const d = new Date(now.getTime() + Number(m[1]) * (/^h/i.test(m[2]) ? 3600000 : 60000));
    time = fmtTime(d); date = ymd(d); found = true;
  }
  // heure
  if (!time && (m = cut(/(?:(?<=\s)(?:à|a|vers|pour)\s+)?\b(\d{1,2})\s*(?:h|:|heures?)\s*(\d{2})?\b(?:\s*(?:du\s+)?(matin|soir|apr[eè]s-midi))?/i))) {
    let h = Number(m[1]); const mi = m[2] ? Number(m[2]) : 0;
    if (m[3] && /soir|apr/i.test(m[3]) && h < 12) h += 12;
    if (h < 24 && mi < 60) { time = `${pad(h)}:${pad(mi)}`; found = true; }
  }
  if (!time && cut(/(?:(?<=\s)à\s+)?\bmidi\b/i)) { time = '12:00'; found = true; }
  if (!time && cut(/(?:(?<=\s)à\s+)?\bminuit\b/i)) { time = '00:00'; found = true; }
  // récurrences
  if (cut(/\b(tous les jours|chaque jour|quotidien\w*)\b/i)) { sched = newSchedule('daily'); found = true; }
  else if (cut(/\b(du lundi au vendredi|en semaine)\b/i)) { sched = newSchedule('weekly'); sched.weekdays = [1, 2, 3, 4, 5]; found = true; }
  else if ((m = cut(new RegExp('\\b(?:tous les|toutes les|chaque|les)\\s+(' + wdRe + '(?:\\s*(?:,|et)\\s*' + wdRe + ')*)', 'i')))) {
    sched = newSchedule('weekly');
    sched.weekdays = [...new Set((norm(m[1]).match(/lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche/g) || []).map(x => WD[x]))];
    found = true;
  }
  // dates
  if (!sched && !date) {
    if (cut(/\bapr[eè]s[- ]demain\b/i)) date = ymd(addDays(today0(), 2));
    else if (cut(/\bdemain\b/i)) date = ymd(addDays(today0(), 1));
    else if (cut(/\b(aujourd['’]?hui|ce soir|ce matin|cet apr[eè]s-midi)\b/i)) date = ymd(today0());
    else if ((m = cut(/\b(?:le\s+)?(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/))) {
      let y = m[3] ? Number(m[3]) : now.getFullYear(); if (y < 100) y += 2000;
      let d = new Date(y, Number(m[2]) - 1, Number(m[1]));
      if (d.getDate() !== Number(m[1])) return null; // 31/02
      if (!m[3] && d < today0()) d = new Date(y + 1, Number(m[2]) - 1, Number(m[1]));
      date = ymd(d);
    } else if ((m = cut(new RegExp('\\b(?:le\\s+)?(\\d{1,2})(?:er)?\\s+(janv\\w*|f[ée]vr\\w*|mars|avr\\w*|mai|juin|juil\\w*|ao[uû]t|sept\\w*|oct\\w*|nov\\w*|d[ée]c\\w*)\\b', 'i')))) {
      const mo = MO.findIndex(x => norm(m[2]).startsWith(x));
      let d = new Date(now.getFullYear(), mo, Number(m[1]));
      if (d < today0()) d = new Date(now.getFullYear() + 1, mo, Number(m[1]));
      date = ymd(d);
    } else if ((m = cut(new RegExp('\\b' + wdRe + '(\\s+prochain)?\\b', 'i')))) {
      const w = WD[norm(m[1])];
      let add = (w - now.getDay() + 7) % 7;
      if (add === 0 && (m[2] || !time || atTime(ymd(today0()), time) <= now)) add = 7;
      date = ymd(addDays(today0(), add));
    } else if ((m = cut(/\ble\s+(\d{1,2})(?:er)?\b/i))) {
      let d = new Date(now.getFullYear(), now.getMonth(), Number(m[1]));
      if (d < today0()) d = new Date(now.getFullYear(), now.getMonth() + 1, Number(m[1]));
      date = ymd(d);
    }
    if (date) found = true;
  }
  if (!found) return null;
  if (!sched) {
    sched = newSchedule('dates');
    if (!date) date = ymd(time && atTime(ymd(today0()), time) <= now ? addDays(today0(), 1) : today0());
    sched.dates = [date];
  }
  let title = s.replace(/\s+/g, ' ').trim().replace(/^(?:[,;:.\-–]\s*|(?:à|a|le|la|de|pour|et)\s+)+/i, '').replace(/[\s,;:\-–]+$/, '').trim();
  title = title.replace(/^(?:de |d['’])/i, '');
  if (title) title = title[0].toUpperCase() + title.slice(1);
  return { title, time, schedule: sched };
}

/* ---------- Éditeur ---------- */
let ED = null; // alarme en cours d'édition

function blankAlarm(dateStr) {
  const sc = newSchedule('dates');
  sc.dates = [dateStr || ymd(quickDate(S.settings.defaultTime || '07:30'))]; // heure déjà passée aujourd'hui : demain
  return {
    id: uid(), title: '', description: '', time: S.settings.defaultTime || '07:30',
    level: 'normal', color: '', customColor: false, mode: 'alarm', enabled: true,
    schedule: sc, photos: [], contact: null, place: null, source: null, createdAt: Date.now(),
  };
}

function openEditor(id, dateStr) {
  const existing = S.alarms.find(a => a.id === id);
  ED = existing ? clone(existing) : blankAlarm(dateStr);
  ED._isNew = !existing;
  ED._autoDay = !existing && !dateStr; // jour non choisi : il suit l'heure (aujourd'hui ou demain)
  ED._calMonth = (() => {
    const n = nextOcc(ED) || (ED.schedule.dates[0] ? parseYmd(ED.schedule.dates[0]) : today0());
    return new Date(n.getFullYear(), n.getMonth(), 1);
  })();
  renderEditor();
  showSheet();
  readEditorFields(); ED._ref = edSnapshot();
}
/** Contenu de l'alarme en cours d'édition, pour savoir si quelque chose a changé. */
function edSnapshot() { const { _isNew, _calMonth, _autoDay, _ref, ...a } = ED; return JSON.stringify(a); }
function edDirty() {
  if (!ED) return false;
  if ($('#edTitle')) readEditorFields();
  return !!ED._ref && edSnapshot() !== ED._ref;
}
const leaveEditor = () => !edDirty() || confirm('Abandonner cette alarme ? Ce que tu as saisi ou changé sera perdu.');

function showSheet() {
  const s = $('#sheet');
  if (s.hidden) { try { history.pushState({ sheet: 1 }, ''); } catch (e) { /* ignore */ } }
  s.hidden = false; s.scrollTop = 0;
  document.body.classList.add('lock');
}
function closeSheet(fromPop) {
  const s = $('#sheet');
  const wasOpen = !s.hidden;
  s.hidden = true; s.innerHTML = ''; ED = null; BE = null; DP = null; CF = null; CMD = null;
  document.body.classList.remove('lock');
  if (wasOpen && !fromPop && history.state && history.state.sheet) history.back();
}

function editorCalendar() {
  const sc = ED.schedule;
  const c = cssColor(ED);
  return calendarHTML(ED._calMonth, (d, s) => {
    let cls = '';
    if (sc.type === 'dates') { if (sc.dates.includes(s)) cls = 'hit'; }
    else {
      const rule = ruleMatches(sc, d);
      if ((sc.except || []).includes(s) && rule) cls = 'except';
      else if ((sc.extra || []).includes(s)) cls = 'hit extra';
      else if (rule) cls = 'hit';
    }
    return { cls, style: `--c:${c}` };
  });
}

function renderEditor() {
  const a = ED, sc = a.schedule;
  const lvl = a.customColor ? null : a.level;
  const legend = sc.type === 'dates'
    ? 'Touche les jours où l’alarme doit sonner (autant que tu veux, sur plusieurs mois).'
    : 'Les jours colorés sonnent. Touche un jour coloré pour l’exclure (barré), ou un jour vide pour l’ajouter en plus.';
  const s = $('#sheet');
  s.innerHTML = `
  <div class="sheet-head">
    <button data-ed="close" aria-label="Fermer"><svg class="i" aria-hidden="true"><use href="#i-close"/></svg></button>
    <h3>${a._isNew ? 'Nouvelle alarme' : 'Modifier'}</h3>
    <button class="save" data-ed="save">Enregistrer</button>
  </div>
  <div class="sheet-body">
    ${a._isNew ? `<button class="quickswitch" data-ed="quick"><svg class="i" aria-hidden="true"><use href="#i-bolt"/></svg><b>Alarme rapide</b><span>aujourd’hui, en deux touchers</span></button>
    <div class="nlbox"><input type="text" id="edNl" placeholder="En une phrase : « mardi 8h rendre les copies 5B »" autocomplete="off" enterkeyhint="done"><button class="btn small primary" data-ed="nl">Remplir</button></div>
    <div class="tpls"><div class="note" style="margin:0 0 6px">Modèles (l’appli remplit tout, tu n’as plus qu’à vérifier) :</div>
      <button class="chip" data-tpl="lever"><svg class="i" aria-hidden="true"><use href="#i-sun"/></svg>Se lever les jours de travail</button>
      <button class="chip" data-tpl="cours"><svg class="i" aria-hidden="true"><use href="#i-school"/></svg>Avant mes cours</button></div>` : ''}
    <label class="f">Titre</label>
    <input type="text" id="edTitle" value="${esc(a.title)}" placeholder="Ex. : rendre les copies de 5B">

    <label class="f">Raison / description (affichée en entier quand ça sonne)</label>
    <textarea id="edDesc" placeholder="Tout ce que tu veux te rappeler…">${esc(a.description)}</textarea>

    <label class="f">Heure${a.event ? ' (suit l’événement lié)' : ''}</label>
    ${isRel(a) ? `<div class="card note relbadge"><svg class="i" aria-hidden="true"><use href="#i-timer"/></svg><b>${esc(relLabel(a.schedule.rel))}</b> — réglé plus bas, dans « Seulement les jours du calendrier ».</div>` : wheelTimeHTML('edTime', a.time, !!a.event)}
    <label class="f">Type</label>
    <select id="edMode" aria-label="Type">
      <option value="alarm" ${a.mode !== 'notif' ? 'selected' : ''}>Sonnerie d'alarme</option>
      <option value="notif" ${a.mode === 'notif' ? 'selected' : ''}>Rappel discret</option>
    </select>

    ${a.mode !== 'notif' ? editorRingHTML(a) : ''}

    <label class="f">Urgence (couleur)</label>
    <div class="levels">${LEVELS.map(l => `<button data-level="${l.id}" class="${lvl === l.id ? 'on' : ''}" style="--c:${cssLevel(l.id)}">${l.label}</button>`).join('')}</div>
    <label class="custom-color"><input type="color" id="edColor" value="${colorOf(a)}"> Autre couleur${a.customColor ? ' (choisie)' : ''}</label>

    ${editorEventHTML(a)}

    <div ${a.event ? 'hidden' : ''}>
    <label class="f">Quand</label>
    <div class="seg" id="edType">
      <button data-type="dates" class="${sc.type === 'dates' ? 'on' : ''}">Dates choisies</button>
      <button data-type="weekly" class="${sc.type === 'weekly' ? 'on' : ''}">Semaine / calendrier</button>
      <button data-type="monthly" class="${sc.type === 'monthly' ? 'on' : ''}">Mois</button>
      <button data-type="daily" class="${sc.type === 'daily' ? 'on' : ''}">Chaque jour</button>
    </div>
    ${sc.type === 'weekly' ? weeklyPanelHTML(sc) : ''}
    ${sc.type === 'monthly' ? `<label class="f">Jours du mois</label><div class="md">${Array.from({ length: 31 }, (_, i) => i + 1).map(n => `<button data-md="${n}" class="${sc.monthDays.includes(n) ? 'on' : ''}">${n}</button>`).join('')}<button data-md="-1" class="last ${sc.monthDays.includes(-1) ? 'on' : ''}">Dernier jour</button></div>` : ''}
    ${sc.type !== 'dates' ? `<div class="row"><div><label class="f">À partir du</label><input type="date" id="edStart" value="${esc(sc.start)}"></div><div><label class="f">Jusqu'au (facultatif)</label><input type="date" id="edEnd" value="${esc(sc.end)}"></div></div>` : ''}

    <div style="margin-top:12px" id="edCal">${editorCalendar()}</div>
    <div class="cal-legend">${legend}</div>
    <div class="note" id="edNext" style="margin-top:6px"></div>
    </div>

    <label class="f">Photos</label>
    <div class="photos">
      ${a.photos.map((p, i) => `<div class="ph"><img src="${p}" alt=""><button class="x" data-delphoto="${i}"><svg class="i" aria-hidden="true"><use href="#i-close"/></svg></button>${inLibrary(p) ? '<span class="star on" title="Dans Mes photos">★</span>' : `<button class="star" data-ed="savelib" data-i="${i}" title="Enregistrer dans Mes photos">☆</button>`}</div>`).join('')}
      <button class="add" data-ed="photo" title="Depuis le téléphone">+</button>
      <button class="add lib" data-ed="library"><svg class="i" aria-hidden="true"><use href="#i-photos"/></svg><small>Mes photos</small></button>
    </div>
    <input type="file" id="edPhotoInput" accept="image/*" multiple hidden>
    <p class="note">☆ = garder la photo dans « Mes photos » pour la réutiliser.</p>

    <label class="f">Contact</label>
    ${a.contact ? `<div class="attach"><span><svg class="i" aria-hidden="true"><use href="#i-user"/></svg></span><div class="t"><b>${esc(a.contact.name || 'Contact')}</b><small>${esc([a.contact.phone, a.contact.email].filter(Boolean).join(' · '))}</small></div><button class="btn small" data-ed="delcontact">Retirer</button></div>` : ''}
    <div class="btns" style="margin-top:0">
      ${isNative ? `<button class="btn small" data-ed="pickcontact">Choisir dans le répertoire</button>` : ''}
      <button class="btn small" data-ed="manualcontact">${a.contact ? 'Modifier' : 'Saisir'} à la main</button>
    </div>
    <div id="contactForm" hidden>
      <input type="text" id="ctName" placeholder="Nom" style="margin-top:8px" value="${esc(a.contact?.name || '')}">
      <input type="tel" id="ctPhone" placeholder="Téléphone" style="margin-top:8px" value="${esc(a.contact?.phone || '')}">
      <input type="email" id="ctEmail" placeholder="E-mail" style="margin-top:8px" value="${esc(a.contact?.email || '')}">
      <div class="btns"><button class="btn small primary" data-ed="savecontact">Valider le contact</button></div>
    </div>

    <label class="f">Lieu</label>
    <input type="text" id="plLabel" placeholder="Nom du lieu ou adresse (ex. : salle 216, 12 calle Alfonso I)" value="${esc(a.place?.label || '')}">
    <input type="url" id="plUrl" placeholder="Lien Google Maps (facultatif, à coller)" style="margin-top:8px" value="${esc(a.place?.url || '')}">
    <div class="btns">
      <button class="btn small" data-ed="here"><svg class="i" aria-hidden="true"><use href="#i-pin"/></svg>Ma position actuelle</button>
      <button class="btn small" data-ed="searchmap">Chercher sur Maps</button>
    </div>

    <div class="btns" style="margin-top:28px">
      ${isNative ? `<button class="btn" data-ed="test"><svg class="i" aria-hidden="true"><use href="#i-bell"/></svg>Tester (5 s)</button>` : ''}
      ${!a._isNew ? `<button class="btn" data-ed="dup">Dupliquer</button>` : ''}
    </div>
    ${!a._isNew ? `<div class="btns"><button class="btn danger" data-ed="delete">Supprimer l'alarme</button></div>` : ''}
    ${a.source ? `<p class="note">Créée par import (« ${esc(a.source.name)} »). Un nouvel import du même fichier mettra à jour cette alarme.</p>` : ''}
  </div>`;
  updateEdNext();
}

function editorRingHTML(a) {
  const r = a.ring || {};
  const d = effRing({});
  const own = !!r.sound;
  return `<div class="card" style="margin-top:14px">
      <b>Sonnerie</b>
      <div class="attach" style="margin-top:8px"><span><svg class="i" aria-hidden="true"><use href="#i-music"/></svg></span><div class="t"><b>${esc(soundName(r.sound || d.sound))}</b><small>${own ? 'son propre à cette alarme' : 'son par défaut (Réglages)'}</small></div>
        ${isNative ? `<button class="btn small" data-ed="preview" aria-label="Écouter le son"><svg class="i" aria-hidden="true"><use href="#i-play"/></svg></button>` : ''}</div>
      ${isNative ? `<div class="btns" style="margin-top:0">
        <button class="btn small" data-ed="sysSound">Sons du téléphone</button>
        <button class="btn small" data-ed="fileSound">Fichier audio</button>
        ${own ? '<button class="btn small" data-ed="defSound">Par défaut</button>' : ''}
      </div>` : '<p class="note">Choix du son : dans l’appli Android.</p>'}
      <div class="row">
        <div><label class="f">Durée de sonnerie</label>
          <select id="edDur" aria-label="Durée de sonnerie"><option value="">Par défaut (${d.durationMin} min)</option>${DUR_CHOICES.map(n => `<option value="${n}" ${r.durationMin === n ? 'selected' : ''}>${n} min</option>`).join('')}</select></div>
        <div><label class="f">Répétitions</label>
          <select id="edRep" aria-label="Répétitions"><option value="">Par défaut (${repLabel(d.repeats)})</option>${REP_CHOICES.map(n => `<option value="${n}" ${r.repeats === n ? 'selected' : ''}>${n === 0 ? 'Aucune' : n + ' fois'}</option>`).join('')}</select></div>
      </div>
      ${fadeControlsHTML('edFade', 'edMax', (r.fadeSec === 0 || r.fadeSec) ? r.fadeSec : '', (r.maxVol === true || r.maxVol === false) ? (r.maxVol ? '1' : '0') : '', 'edit')}
      <p class="note">Sans réponse, l’alarme s’arrête après la durée choisie, puis resonne ${S.settings.snoozeMin} min plus tard, autant de fois que prévu.</p>
    </div>`;
}

/* ---------- Lien avec un événement de l'agenda ---------- */
const EVENT_OFFSETS = [[0, 'À l’heure de l’événement'], [5, '5 min avant'], [10, '10 min avant'], [15, '15 min avant'], [30, '30 min avant'], [60, '1 h avant'], [120, '2 h avant'], [1440, 'La veille (24 h avant)']];

function eventStart(ev) {
  if (!ev.allDay) return new Date(ev.begin);
  const u = new Date(ev.begin);
  return new Date(u.getUTCFullYear(), u.getUTCMonth(), u.getUTCDate(), 9, 0, 0, 0);
}
function eventLabel(ev) {
  const d = eventStart(ev);
  return `${capital(fmtDate(d))}${ev.allDay ? ' (toute la journée)' : ' à ' + fmtTime(d)}`;
}
function applyEventSchedule(a) {
  if (!a.event) return;
  const d = new Date(eventStart(a.event).getTime() - (Number(a.eventOffset) || 0) * 60000);
  a.schedule = newSchedule('dates');
  a.schedule.dates = [ymd(d)];
  a.time = fmtTime(d);
}

function editorEventHTML(a) {
  if (!a.event) {
    return isNative ? `<div class="btns"><button class="btn" data-ed="linkEvent"><svg class="i" aria-hidden="true"><use href="#i-cal"/></svg>Lier à un événement de l’agenda</button></div>` : '';
  }
  const ev = a.event;
  const ring = new Date(eventStart(ev).getTime() - (Number(a.eventOffset) || 0) * 60000);
  return `<div class="card" style="margin-top:14px;border-left:6px solid ${esc(ev.color || '#64748b')}">
      <b><svg class="i" aria-hidden="true"><use href="#i-cal"/></svg>${esc(ev.title || 'Événement')}</b>
      <div class="note">${esc(eventLabel(ev))}${ev.calendar ? ' · ' + esc(ev.calendar) : ''}</div>
      ${ev.missing ? '<div class="note" style="color:var(--danger)"><svg class="i" aria-hidden="true"><use href="#i-alert"/></svg>Événement introuvable dans l’agenda (supprimé ?).</div>' : ''}
      <label class="f">Quand sonner</label>
      <select id="edEvOffset" aria-label="Quand sonner">${EVENT_OFFSETS.map(([m, l]) => `<option value="${m}" ${Number(a.eventOffset) === m ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <p class="note">Sonnera ${esc(relDay(ring))} à ${fmtTime(ring)}. Si tu déplaces l’événement dans ton agenda, l’alarme suit (à l’ouverture de l’appli).</p>
      <div class="btns" style="margin-top:0">
        <button class="btn small" data-ed="linkEvent">Changer</button>
        <button class="btn small" data-ed="openEvent">Ouvrir dans l’agenda</button>
        <button class="btn small" data-ed="unlinkEvent">Délier</button>
      </div>
    </div>`;
}

async function openEventPicker(onPick) {
  let pk = $('#picker');
  if (!pk) { pk = document.createElement('div'); pk.id = 'picker'; pk.className = 'sheet picker'; document.body.appendChild(pk); }
  pk.innerHTML = `<div class="sheet-head"><button data-pk="close" aria-label="Fermer"><svg class="i" aria-hidden="true"><use href="#i-close"/></svg></button><h3>Choisir un événement</h3></div>
    <div class="sheet-body"><input type="search" id="pkSearch" placeholder="Rechercher…" autocomplete="off"><div id="pkList" class="note" style="margin-top:12px">Lecture de l’agenda…</div></div>`;
  pk.hidden = false;
  let events = [];
  const draw = () => {
    const w = norm($('#pkSearch').value).trim();
    const list = events.filter(e => !w || norm(e.title + ' ' + e.location + ' ' + e.calendar).includes(w));
    if (!list.length) { $('#pkList').innerHTML = events.length ? 'Aucun événement ne correspond.' : 'Aucun événement dans les 4 prochains mois.'; return; }
    let html = '', day = '';
    list.slice(0, 300).forEach((e, i) => {
      const d = eventStart(e), k = ymd(d);
      if (k !== day) { day = k; html += `<h2>${capital(relDay(d))}</h2>`; }
      html += `<div class="card evrow" data-pk-i="${events.indexOf(e)}" style="border-left:6px solid ${esc(e.color)}">
        <b>${esc(e.title || '(sans titre)')}</b>
        <div class="note">${e.allDay ? 'Toute la journée' : fmtTime(d) + ' – ' + fmtTime(new Date(e.end))}${e.location ? ' · ' + esc(e.location) : ''}</div>
        <div class="note">${esc(e.calendar)}</div></div>`;
    });
    $('#pkList').innerHTML = html;
    $('#pkList').classList.remove('note');
  };
  pk.oninput = e => { if (e.target.id === 'pkSearch') draw(); };
  pk.onclick = e => {
    if (e.target.closest('[data-pk="close"]')) { pk.hidden = true; return; }
    const row = e.target.closest('[data-pk-i]');
    if (row) { pk.hidden = true; onPick(events[Number(row.dataset.pkI)]); }
  };
  try {
    const r = await Native.listEvents({ days: 120 });
    events = (r.events || []).filter(e => !e.allDay || eventStart(e) >= today0());
    draw();
  } catch (err) {
    $('#pkList').textContent = 'Agenda inaccessible : ' + (err.message || err) + '. Autorise l’accès à l’agenda dans les réglages Android de l’appli.';
  }
}

/** Suit les événements liés : si l'un a été déplacé dans l'agenda, l'alarme suit. */
async function syncEvents() {
  if (!Native) return false;
  const linked = S.alarms.filter(a => a.event && a.event.id);
  if (!linked.length) return false;
  let r;
  try { r = await Native.findEvents({ ids: [...new Set(linked.map(a => a.event.id))] }); } catch (e) { return false; }
  if (!r || !r.allowed) return false;
  const byId = {};
  (r.events || []).forEach(e => { (byId[e.id] = byId[e.id] || []).push(e); });
  const now = Date.now();
  let moved = 0, changed = false;
  for (const a of linked) {
    if (a.event.begin < now - 2 * 86400000) continue;
    const insts = byId[a.event.id] || [];
    if (!insts.length) {
      if (!a.event.missing) { a.event.missing = true; changed = true; }
      continue;
    }
    const best = insts.reduce((x, y) => Math.abs(y.begin - a.event.begin) < Math.abs(x.begin - a.event.begin) ? y : x);
    const wasMissing = a.event.missing;
    if (best.begin !== a.event.begin || best.end !== a.event.end || best.allDay !== a.event.allDay || best.title !== a.event.title || wasMissing) {
      if (best.begin !== a.event.begin || best.allDay !== a.event.allDay) moved++;
      Object.assign(a.event, { begin: best.begin, end: best.end, allDay: best.allDay, title: best.title, location: best.location, calendar: best.calendar, color: best.color, missing: false });
      applyEventSchedule(a);
      changed = true;
    }
  }
  if (changed) await DB.set('alarms', S.alarms);
  if (moved) toast(`${moved} alarme(s) déplacée(s) avec leur événement`, 3500);
  return changed;
}

function readEditorFields() {
  if (!ED) return;
  const g = id => document.getElementById(id);
  ED.title = g('edTitle').value.trim();
  ED.description = g('edDesc').value;
  if (g('edTime')) ED.time = g('edTime').value || '07:30';
  if (g('edRelBefore') && ED.schedule.rel) ED.schedule.rel.before = Math.max(0, Math.min(240, Number(g('edRelBefore').value) || 0));
  if (g('edEvOffset')) { ED.eventOffset = Number(g('edEvOffset').value) || 0; applyEventSchedule(ED); }
  ED.mode = g('edMode').value;
  if (g('edDur')) {
    ED.ring = ED.ring || {};
    ED.ring.durationMin = g('edDur').value ? Number(g('edDur').value) : null;
    ED.ring.repeats = g('edRep').value === '' ? null : Number(g('edRep').value);
    ED.ring.fadeSec = g('edFade').value === '' ? null : Number(g('edFade').value);
    ED.ring.maxVol = g('edMax').value === '' ? null : g('edMax').value === '1';
  }
  if (g('edStart')) ED.schedule.start = g('edStart').value || ymd(today0());
  if (g('edEnd')) ED.schedule.end = g('edEnd').value || '';
  const label = g('plLabel').value.trim(), url = g('plUrl').value.trim();
  ED.place = (label || url) ? { label, url } : null;
}

/** Tant qu'aucun jour n'a été touché, la nouvelle alarme va à la prochaine fois que cette heure se présente. */
function autoDay() {
  if (!ED || !ED._autoDay || ED.schedule.type !== 'dates') return;
  const d = quickDate(ED.time || '07:30');
  ED.schedule.dates = [ymd(d)];
}
function updateEdNext() {
  const el = $('#edNext');
  if (!el || !ED) return;
  const nx = occurrences(ED, new Date(), addDays(new Date(), 3660), 3);
  el.textContent = nx.length
    ? 'Prochaines : ' + nx.map(d => `${relDay(d)} ${fmtTime(d)}`).join(' · ')
    : 'Aucune sonnerie à venir avec ces réglages.';
}

function refreshEditorCalendar() {
  $('#edCal').innerHTML = editorCalendar();
  updateEdNext();
}

async function compressImage(file, max = 1280) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const r = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * r); c.height = Math.round(img.height * r);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.8);
  } finally { URL.revokeObjectURL(url); }
}

function mapsUrl(place) {
  if (!place) return '';
  if (place.url) return place.url;
  return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(place.label);
}


/* ---------- Doublons : import de fichier + alarme « selon calendrier » ---------- */
const isSchoolAlarm = a => a.enabled !== false && a.schedule && a.schedule.type === 'weekly' && a.schedule.schoolOnly;
const isImported = a => a.enabled !== false && !!a.source;
/** Sonneries communes (même jour, même heure) entre deux groupes d'alarmes, sur un an. */
function findClashes(groupA, groupB) {
  const from = new Date(), to = addDays(from, 400);
  const mapB = new Map();
  for (const b of groupB) for (const d of occurrences(b, from, to)) {
    const k = ymd(d) + '|' + fmtTime(d);
    if (!mapB.has(k)) mapB.set(k, { b, d });
  }
  const hits = [];
  for (const a of groupA) for (const d of occurrences(a, from, to)) {
    const m = mapB.get(ymd(d) + '|' + fmtTime(d));
    if (m) hits.push({ a, b: m.b, d });
  }
  return hits.sort((x, y) => x.d - y.d);
}
function clashMessage(hits, intro, question) {
  const pairs = [...new Set(hits.map(h => `« ${h.a.title || 'Alarme'} » / « ${h.b.title || 'Alarme'} » à ${fmtTime(h.d)}`))].slice(0, 3);
  const srcs = [...new Set(hits.map(h => (h.a.source || h.b.source || {}).name).filter(Boolean))];
  return `Alarmes en double\n\n${intro}\n${hits.length} sonnerie${hits.length > 1 ? 's' : ''} en double, la première ${relDay(hits[0].d)} à ${fmtTime(hits[0].d)}.\n\n${pairs.join('\n')}${srcs.length ? `\n\nImport concerné : ${srcs.join(', ')}` : ''}\n\n${question}`;
}

async function editorAction(act, el) {
  const sc = ED.schedule;
  if (act === 'close') { if (leaveEditor()) closeSheet(); return; }
  readEditorFields();
  if (act === 'save') autoDay();
  switch (act) {
    case 'save': {
      if (sc.type === 'dates' && !sc.dates.length) { toast('Choisis au moins une date dans le calendrier.'); return; }
      if (sc.type === 'weekly' && sc.schoolOnly && !S.cals.length) { toast('Enregistre d’abord un calendrier dans Réglages › Calendriers.'); return; }
      if (sc.type === 'weekly' && sc.schoolOnly) sc.calIds = calIdsOf(sc);
      if (sc.type === 'weekly' && !sc.weekdays.length && !sc.schoolOnly) { toast('Choisis au moins un jour de la semaine.'); return; }
      if (sc.type === 'monthly' && !sc.monthDays.length) { toast('Choisis au moins un jour du mois.'); return; }
      if (!ED.title) ED.title = ED.description.split('\n')[0].slice(0, 60) || 'Alarme';
      if (isRel(ED) && !occurrences(ED, new Date(), addDays(new Date(), 400), 1).length) { toast('Aucun cours trouvé : vérifie le calendrier coché (il doit avoir les horaires).', 4500); return; }
      if (!el || el.dataset.ed !== 'savenow') {
        const same = S.alarms.find(x => x.id === ED.id);
        const moved = !same || same.time !== ED.time || JSON.stringify(same.schedule) !== JSON.stringify(ED.schedule);
        if (moved && !nextOcc({ ...ED, enabled: true })) {
          if (sc.type === 'dates') {
            const d = quickDate(ED.time);
            if (!confirm(`${sc.dates.length > 1 ? 'Toutes ces dates sont passées' : 'Cette date est déjà passée'} : l’alarme ne sonnerait jamais.\n\nLa mettre ${relDay(d)} à ${fmtTime(d)} ?`)) { toast('Choisis une date à venir dans le calendrier'); return; }
            sc.dates = [ymd(d)];
          } else if (!confirm('Avec ces réglages, l’alarme ne sonnera jamais. L’enregistrer quand même ?')) return;
        }
        const groups = findNear(ED);
        if (groups.length) { openConflicts(groups); return; }
      }
      const isNew = ED._isNew;
      delete ED._isNew; delete ED._calMonth; delete ED._autoDay; delete ED._ref;
      ED.updatedAt = Date.now();
      if (ED.source) ED.source.edited = true;
      const i = S.alarms.findIndex(x => x.id === ED.id);
      if (i >= 0) {
        const old = S.alarms[i];
        if (old.title !== ED.title || old.time !== ED.time || JSON.stringify(old.schedule) !== JSON.stringify(ED.schedule) || old.enabled !== ED.enabled) logAction(`modification ${descA(old)} → ${descA(ED)} · ${scheduleSummary(ED)}`);
        S.alarms[i] = ED;
      } else { S.alarms.push(ED); logAction(`création ${descA(ED)} · ${scheduleSummary(ED)}`); }
      const n = nextOcc(ED);
      closeSheet();
      await saveAlarms();
      render();
      toast(n ? `${isNew ? 'Créée' : 'Enregistrée'} · sonnera ${relDay(n)} à ${fmtTime(n)}` : 'Enregistrée (aucune sonnerie à venir)');
      return;
    }
    case 'delete':
      if (!confirm('Supprimer cette alarme ?')) return;
      { const old = S.alarms.find(x => x.id === ED.id); if (old) { await rememberDeleted([old]); await toTrash([old], 'Supprimée (fiche)'); } }
      S.alarms = S.alarms.filter(x => x.id !== ED.id);
      closeSheet(); await saveAlarms(); render(); toast('Alarme supprimée');
      return;
    case 'dup': {
      const copy = clone(ED); copy.id = uid(); copy.title = (copy.title || 'Alarme') + ' (copie)'; copy.source = null;
      copy._isNew = true; copy._calMonth = ED._calMonth; copy._ref = '-';
      ED = copy; renderEditor(); toast('Copie créée, pense à enregistrer');
      return;
    }
    case 'test':
      try {
        const er = effRing(ED);
        const tid = 'test_' + ED.id;
        S.lastTestId = tid;
        if ((ED.photos || []).length) await Native.setPhotos({ id: tid, photos: ED.photos });
        await Native.test(Object.assign({ seconds: 5, title: ED.title || 'Test', body: ED.description || 'Test d’alarme', color: colorOf(ED), levelLabel: levelOf(ED) ? levelOf(ED).label : '', mode: ED.mode, soundUri: er.sound ? er.sound.uri : '', durationMin: er.durationMin, repeats: 0, fadeSec: er.fadeSec, maxVol: er.maxVol }, extrasPayload(ED), { alarmId: tid }));
        toast('Sonnerie dans 5 secondes… tu peux verrouiller le téléphone.');
      } catch (e) { toast('Test impossible : ' + (e.message || e)); }
      return;
    case 'sysSound': case 'fileSound': {
      const snd = await pickSound(act === 'fileSound' ? 'file' : 'system', effRing(ED).sound);
      if (snd) { ED.ring = Object.assign(ED.ring || {}, { sound: snd }); renderEditor(); toast('Son : ' + snd.name); }
      return;
    }
    case 'defSound': ED.ring = Object.assign(ED.ring || {}, { sound: null }); renderEditor(); return;
    case 'linkEvent':
      openEventPicker(ev => {
        if (!ED) return;
        const first = !ED.event;
        ED.event = { id: ev.id, begin: ev.begin, end: ev.end, allDay: ev.allDay, title: ev.title, location: ev.location, calendar: ev.calendar, color: ev.color };
        if (ED.eventOffset === undefined || ED.eventOffset === null) ED.eventOffset = ev.allDay ? 0 : 30;
        if (first || !ED.title) ED.title = ED.title || ev.title;
        if (!ED.description && ev.description) ED.description = ev.description;
        if (!ED.place && ev.location) ED.place = { label: ev.location, url: '' };
        applyEventSchedule(ED);
        const y = $('#sheet').scrollTop; renderEditor(); $('#sheet').scrollTop = y;
        toast('Lié à « ' + (ev.title || 'événement') + ' »');
      });
      return;
    case 'unlinkEvent': ED.event = null; renderEditor(); return;
    case 'openEvent':
      try { await Native.openEvent({ id: ED.event.id, begin: ED.event.begin, end: ED.event.end }); } catch (e) { toast('Impossible d’ouvrir l’agenda'); }
      return;
    case 'preview': togglePreview(effRing(ED).sound); return;
    case 'quick': if (leaveEditor()) { closeSheet(); openQuick(); } return;
    case 'nl': {
      const txt = ($('#edNl') || {}).value || '';
      const r = parseNatural(txt);
      if (!r) { toast('Je n’ai pas compris. Exemple : « demain 7h30 sortir la poubelle »', 4000); return; }
      if (r.title) ED.title = r.title;
      if (r.time) ED.time = r.time;
      if (r.schedule) { ED.schedule = r.schedule; ED._autoDay = false; }
      { const d0 = r.schedule && r.schedule.dates && r.schedule.dates[0] ? parseYmd(r.schedule.dates[0]) : new Date(); ED._calMonth = new Date(d0.getFullYear(), d0.getMonth(), 1); }
      renderEditor();
      const n = nextOcc(ED);
      toast(`Compris : « ${ED.title || 'Alarme'} » · ${scheduleSummary(ED)}${n ? ' · ' + relDay(n) + ' à ' + fmtTime(n) : ''}. Vérifie puis Enregistrer.`, 5000);
      return;
    }
    case 'photo': $('#edPhotoInput').click(); return;
    case 'library':
      openPhotoPicker(list => {
        if (!ED) return;
        ED.photos.push(...list);
        const y = $('#sheet').scrollTop; renderEditor(); $('#sheet').scrollTop = y;
      });
      return;
    case 'savelib': {
      const ph = ED.photos[Number(el.dataset.i)];
      if (ph && !inLibrary(ph)) { S.library.push({ id: uid(), data: ph, addedAt: Date.now() }); await saveLibrary(); toast('Ajoutée à Mes photos'); }
      const y = $('#sheet').scrollTop; renderEditor(); $('#sheet').scrollTop = y;
      return;
    }
    case 'pickcontact':
      try {
        const r = await Native.pickContact();
        if (r && !r.cancelled) { ED.contact = { name: r.name || '', phone: r.phone || '', email: '' }; renderEditor(); }
      } catch (e) { toast('Contact non récupéré : ' + (e.message || e)); }
      return;
    case 'manualcontact': $('#contactForm').hidden = false; $('#ctName').focus(); return;
    case 'savecontact': {
      const name = $('#ctName').value.trim(), phone = $('#ctPhone').value.trim(), email = $('#ctEmail').value.trim();
      ED.contact = (name || phone || email) ? { name, phone, email } : null;
      renderEditor(); return;
    }
    case 'delcontact': ED.contact = null; renderEditor(); return;
    case 'here':
      if (!navigator.geolocation) { toast('Localisation indisponible'); return; }
      toast('Recherche de ta position…');
      navigator.geolocation.getCurrentPosition(p => {
        const { latitude: la, longitude: lo } = p.coords;
        $('#plUrl').value = `https://www.google.com/maps/search/?api=1&query=${la.toFixed(6)},${lo.toFixed(6)}`;
        if (!$('#plLabel').value) $('#plLabel').value = 'Position enregistrée';
        readEditorFields(); toast('Position ajoutée');
      }, err => toast('Position refusée ou introuvable (' + err.message + ')'), { enableHighAccuracy: true, timeout: 15000 });
      return;
    case 'searchmap': {
      const q = $('#plLabel').value.trim();
      if (!q) { toast('Écris d’abord une adresse ou un nom de lieu.'); return; }
      const u = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(q);
      if (isNative) location.href = u; else window.open(u, '_blank');
      return;
    }
  }
}

function bindSheet() {
  const s = $('#sheet');
  s.addEventListener('click', async e => {
    if (BE) return bulkClick(e);
    if (DP) return datesClick(e);
    if (CF) return conflictClick(e);
    if (CMD) return cmdClick(e);
    if (!ED) {
      const d = e.target.closest('[data-dt]');
      if (d) {
        const act = d.dataset.dt;
        if (act === 'close') closeSheet();
        if (act === 'edit') openEditor(d.dataset.id);
        if (act === 'similar') {
          const a = S.alarms.find(x => x.id === d.dataset.id);
          closeSheet();
          S.selMode = true; S.sel.clear(); for (const b of similarOf(a)) S.sel.add(b.id);
          if (S.tab !== 'list' && S.tab !== 'calendar') go('list'); else refreshView();
          toast(`${S.sel.size} alarmes sélectionnées`);
        }
        if (act === 'skip' || act === 'unskip') {
          const a = S.alarms.find(x => x.id === d.dataset.id);
          if (!a) return;
          const sc = a.schedule;
          let day;
          if (act === 'skip') {
            const n = nextOcc(a); if (!n) return;
            day = ymd(n);
            sc.except = [...new Set([...(sc.except || []), day])];
            sc.extra = (sc.extra || []).filter(x => x !== day);
          } else { day = d.dataset.day; sc.except = (sc.except || []).filter(x => x !== day); }
          a.updatedAt = Date.now();
          await saveAlarms();
          const y = $('#sheet').scrollTop; openDetail(a.id); $('#sheet').scrollTop = y;
          refreshView();
          toast(act === 'skip' ? `Sautée : ${fmtShort(parseYmd(day))}. Les suivantes sonnent normalement.` : `Rétablie : ${fmtShort(parseYmd(day))}`, 3500);
          return;
        }
        if (act === 'openevent') {
          const a = S.alarms.find(x => x.id === d.dataset.id);
          if (a && a.event) Native.openEvent({ id: a.event.id, begin: a.event.begin, end: a.event.end }).catch(() => toast('Impossible d’ouvrir l’agenda'));
        }
      }
      return;
    }
    const btn = e.target.closest('button');
    if (!btn) return;
    const sc = ED.schedule;
    if (btn.dataset.ed) { e.preventDefault(); return editorAction(btn.dataset.ed, btn); }
    if (btn.dataset.level) {
      readEditorFields();
      ED.level = btn.dataset.level; ED.customColor = false; ED.color = '';
      renderEditor(); return;
    }
    if (btn.dataset.type) {
      readEditorFields();
      const t = btn.dataset.type;
      if (t !== sc.type) {
        const keep = { start: sc.start, end: sc.end };
        if (t === 'dates' && sc.type !== 'dates') {
          ED.schedule = newSchedule('dates');
          ED.schedule.dates = occurrences(ED, today0(), addDays(today0(), 60), 60).map(ymd);
          if (!ED.schedule.dates.length) ED.schedule.dates = [ymd(today0())];
        } else {
          const first = sc.type === 'dates' && sc.dates.length ? parseYmd([...sc.dates].sort()[0]) : today0();
          ED.schedule = Object.assign(newSchedule(t), keep);
          if (t === 'weekly') ED.schedule.weekdays = [first.getDay()];
          if (t === 'monthly') ED.schedule.monthDays = [first.getDate()];
          ED.schedule.start = ymd(first < today0() ? today0() : first);
        }
        renderEditor();
      }
      return;
    }
    if (btn.dataset.wdp) {
      readEditorFields();
      const preset = { week: [1, 2, 3, 4, 5], all: [0, 1, 2, 3, 4, 5, 6], none: [] }[btn.dataset.wdp];
      sc.weekdays = [...preset];
      const y = $('#sheet').scrollTop; renderEditor(); $('#sheet').scrollTop = y; return;
    }
    if (btn.dataset.school !== undefined) {
      readEditorFields();
      if (btn.dataset.school === 'none') { toast('Enregistre d’abord un calendrier dans Réglages › Calendriers', 3500); return; }
      if (btn.dataset.school === 'toggle') {
        sc.schoolOnly = !sc.schoolOnly;
        // activé : par défaut, tous les jours du calendrier (le jour coché d'office ne doit pas filtrer)
        if (sc.schoolOnly) sc.weekdays = [];
        else if (!sc.weekdays.length) sc.weekdays = [1, 2, 3, 4, 5];
      }
      else sc.dayOffset = Number(btn.dataset.school);
      const y = $('#sheet').scrollTop; renderEditor(); $('#sheet').scrollTop = y; return;
    }
    if (btn.dataset.rel || btn.dataset.relw || btn.dataset.relb) {
      readEditorFields();
      if (btn.dataset.rel === 'on') { sc.rel = sc.rel || { which: 'both', before: 40 }; sc.dayOffset = 0; sc.weekdays = []; sc.calIds = calsWithTimes(sc); }
      if (btn.dataset.rel === 'off') delete sc.rel;
      if (btn.dataset.relw && sc.rel) sc.rel.which = btn.dataset.relw;
      if (btn.dataset.relb && sc.rel) sc.rel.before = Number(btn.dataset.relb);
      const y = $('#sheet').scrollTop; renderEditor(); $('#sheet').scrollTop = y; return;
    }
    if (btn.dataset.tpl) {
      readEditorFields();
      if (!S.cals.length) { toast('Enregistre d’abord tes calendriers dans Réglages › Calendriers', 4000); return; }
      const ns = newSchedule('weekly');
      ns.weekdays = []; ns.schoolOnly = true; ns.start = ymd(today0());
      if (btn.dataset.tpl === 'lever') {
        ns.calIds = S.cals.map(c => c.id);
        Object.assign(ED, { title: ED.title || 'Debout', time: '06:45', schedule: ns });
        toast('Modèle appliqué : vérifie l’heure et les calendriers, puis Enregistrer', 4000);
      } else {
        const wt = S.cals.filter(c => c.times && Object.keys(c.times).length);
        if (!wt.length) { toast('Il faut un calendrier avec les horaires des cours (Réglages › Calendriers)', 4500); return; }
        ns.calIds = [wt[0].id]; ns.rel = { which: 'both', before: 40 };
        Object.assign(ED, { title: ED.title || 'Partir au lycée', schedule: ns });
        toast('Modèle appliqué : choisis matin/après-midi et le délai, puis Enregistrer', 4000);
      }
      renderEditor();
      setTimeout(() => { const el = $('.schoolbox'); if (el) el.scrollIntoView({ block: 'start', behavior: 'smooth' }); }, 50);
      return;
    }
    if (btn.dataset.calpick) {
      readEditorFields();
      const cur = calIdsOf(sc), id = btn.dataset.calpick;
      const next = cur.includes(id) ? cur.filter(x => x !== id) : [...cur, id];
      if (!next.length) { toast('Garde au moins un calendrier'); return; }
      sc.calIds = S.cals.map(c => c.id).filter(x => next.includes(x));
      const y = $('#sheet').scrollTop; renderEditor(); $('#sheet').scrollTop = y; return;
    }
    if (btn.dataset.wd !== undefined) {
      readEditorFields();
      const w = Number(btn.dataset.wd);
      sc.weekdays = sc.weekdays.includes(w) ? sc.weekdays.filter(x => x !== w) : [...sc.weekdays, w];
      btn.classList.toggle('on'); refreshEditorCalendar(); return;
    }
    if (btn.dataset.md !== undefined) {
      readEditorFields();
      const m = Number(btn.dataset.md);
      sc.monthDays = sc.monthDays.includes(m) ? sc.monthDays.filter(x => x !== m) : [...sc.monthDays, m];
      btn.classList.toggle('on'); refreshEditorCalendar(); return;
    }
    if (btn.dataset.cal) {
      ED._calMonth = new Date(ED._calMonth.getFullYear(), ED._calMonth.getMonth() + Number(btn.dataset.cal), 1);
      refreshEditorCalendar(); return;
    }
    if (btn.dataset.day) {
      readEditorFields();
      const s2 = btn.dataset.day, d = parseYmd(s2);
      const toggle = (arr, v) => arr.includes(v) ? arr.filter(x => x !== v) : [...arr, v];
      if (sc.type === 'dates') { sc.dates = ED._autoDay && !sc.dates.includes(s2) ? [s2] : toggle(sc.dates, s2).sort(); ED._autoDay = false; }
      else if (ruleMatches(sc, d)) { sc.except = toggle(sc.except || [], s2); sc.extra = (sc.extra || []).filter(x => x !== s2); }
      else { sc.extra = toggle(sc.extra || [], s2); sc.except = (sc.except || []).filter(x => x !== s2); }
      refreshEditorCalendar(); return;
    }
    if (btn.dataset.delphoto !== undefined) {
      readEditorFields();
      ED.photos.splice(Number(btn.dataset.delphoto), 1); renderEditor(); return;
    }
  });
  s.addEventListener('input', e => {
    if (BE && e.target.id === 'beColor') {
      readBulkFields(); BE.color = e.target.value; BE.level = 'custom';
      $$('[data-be-level]', s).forEach(x => x.classList.remove('on'));
      return;
    }
    if (!ED) return;
    if (e.target.id === 'edColor') {
      ED.color = e.target.value; ED.customColor = true;
      $$('.levels button', s).forEach(b => b.classList.remove('on'));
      refreshEditorCalendar();
    }
    if (e.target.id === 'edTime' || e.target.id === 'edStart' || e.target.id === 'edEnd') { readEditorFields(); autoDay(); refreshEditorCalendar(); }
    if (e.target.id === 'edRelBefore') { readEditorFields(); const pv = $('#edRelPrev'); if (pv) pv.textContent = relPreview(ED) || '—'; refreshEditorCalendar(); }
    if (e.target.id === 'edEvOffset') { const y = $('#sheet').scrollTop; readEditorFields(); renderEditor(); $('#sheet').scrollTop = y; }
    if (e.target.id === 'edMode') { const y = $('#sheet').scrollTop; readEditorFields(); renderEditor(); $('#sheet').scrollTop = y; }
  });
  s.addEventListener('keydown', e => {
    if (e.key !== 'Enter') return;
    if (e.target.id === 'cmdText') { e.preventDefault(); CMD.text = e.target.value; cmdGo(); }
    if (e.target.id === 'edNl') { e.preventDefault(); editorAction('nl', { dataset: { ed: 'nl' } }); }
  });
  s.addEventListener('change', async e => {
    if (e.target.dataset && e.target.dataset.dtbackup) {
      const a = S.alarms.find(x => x.id === e.target.dataset.dtbackup);
      if (a) { a.backup = e.target.checked; a.updatedAt = Date.now(); await saveAlarms(); toast(a.backup ? 'Secours activé : créé à l’ouverture de l’appli, dans les 24 h avant la sonnerie' : 'Secours désactivé', 4500); if (a.backup) syncBackup(); }
      return;
    }
    if (ED && e.target.id === 'edSchoolFile' && e.target.files[0]) {
      readEditorFields();
      await importCalFile(e.target.files[0]);
      if (S.cals.length) ED.schedule.schoolOnly = true;
      const y = $('#sheet').scrollTop; renderEditor(); $('#sheet').scrollTop = y;
      return;
    }
    if (BE && e.target.id === 'bePhotoInput') {
      readBulkFields();
      for (const f of e.target.files) { try { BE.addPhotos.push(await compressImage(f)); } catch (err) { toast('Photo illisible'); } }
      const y = $('#sheet').scrollTop; renderBulk(); $('#sheet').scrollTop = y;
      return;
    }
    if (!ED || e.target.id !== 'edPhotoInput') return;
    readEditorFields();
    for (const f of e.target.files) {
      try { ED.photos.push(await compressImage(f)); } catch (err) { toast('Photo illisible'); }
    }
    renderEditor();
  });
}

/* ---------- Fiche détail (lecture complète) ---------- */
function openDetail(id) {
  const a = S.alarms.find(x => x.id === id);
  if (!a) { toast('Cette alarme n’existe plus.'); return; }
  ED = null;
  const now = new Date();
  const nx = a.enabled ? occurrences(a, now, addDays(now, 3660), 12) : [];
  const c = a.contact;
  const s = $('#sheet');
  s.innerHTML = `
  <div class="sheet-head">
    <button data-dt="close" aria-label="Fermer"><svg class="i" aria-hidden="true"><use href="#i-close"/></svg></button>
    <h3>Détails</h3>
    <button class="save" data-dt="edit" data-id="${a.id}">Modifier</button>
  </div>
  <div class="sheet-body">
    <div class="detail-hero" style="--c:${cssColor(a)}">
      <div class="lvl">${esc(levelOf(a) && !a.customColor ? levelOf(a).label : 'Alarme')}${a.mode === 'notif' ? ' · rappel discret' : ''}</div>
      <h3>${esc(a.title || 'Alarme')}</h3>
      <div class="when">${isRel(a) ? esc(relLabel(a.schedule.rel)) : a.time} · ${esc(scheduleSummary(a))}</div>
      ${a.mode !== 'notif' ? `<div class="when" style="font-size:13.5px;margin-top:4px"><svg class="i" aria-hidden="true"><use href="#i-music"/></svg>${esc(ringSummary(a))}</div>` : ''}
    </div>
    <label class="f">Description</label>
    <div class="card desc">${esc(a.description || '(pas de description)')}</div>
    ${a.photos && a.photos.length ? `<label class="f">Photos</label>${a.photos.map(p => `<img class="big-photo" src="${p}" alt="">`).join('')}` : ''}
    ${c ? `<label class="f">Contact</label>
      <div class="attach"><span><svg class="i" aria-hidden="true"><use href="#i-user"/></svg></span><div class="t"><b>${esc(c.name || 'Contact')}</b><small>${esc([c.phone, c.email].filter(Boolean).join(' · '))}</small></div></div>
      <div class="btns" style="margin-top:0">
        ${c.phone ? `<a class="linkbtn" href="tel:${esc(c.phone.replace(/\s/g, ''))}"><svg class="i" aria-hidden="true"><use href="#i-tel"/></svg>Appeler</a><a class="linkbtn" href="sms:${esc(c.phone.replace(/\s/g, ''))}"><svg class="i" aria-hidden="true"><use href="#i-msg"/></svg>SMS</a><a class="linkbtn" href="https://wa.me/${esc(c.phone.replace(/[^\d]/g, ''))}">WhatsApp</a>` : ''}
        ${c.email ? `<a class="linkbtn" href="mailto:${esc(c.email)}"><svg class="i" aria-hidden="true"><use href="#i-mail"/></svg>E-mail</a>` : ''}
      </div>` : ''}
    ${a.place ? `<label class="f">Lieu</label>
      <div class="attach"><span><svg class="i" aria-hidden="true"><use href="#i-pin"/></svg></span><div class="t"><b>${esc(a.place.label || 'Lieu')}</b>${a.place.url ? `<small>${esc(a.place.url)}</small>` : ''}</div>${(a.place.url || !/^salle\b/i.test(a.place.label || '')) ? `<a href="${esc(mapsUrl(a.place))}">Ouvrir Maps</a>` : ''}</div>` : ''}
    ${a.event ? `<label class="f">Événement de l’agenda</label>
      <div class="attach"><span><svg class="i" aria-hidden="true"><use href="#i-cal"/></svg></span><div class="t"><b>${esc(a.event.title || 'Événement')}</b><small>${esc(eventLabel(a.event))}${a.event.missing ? ' · introuvable' : ''}</small></div>
      ${isNative ? `<button class="btn small" data-dt="openevent" data-id="${a.id}">Ouvrir</button>` : ''}</div>` : ''}
    ${similarOf(a).length > 1 ? `<div class="btns"><button class="btn" data-dt="similar" data-id="${a.id}">≈ Sélectionner les ${similarOf(a).length} semblables</button></div><p class="note" style="margin-top:4px">Même titre et même heure : pour les modifier ou supprimer toutes, ou en choisir certaines dans un calendrier.</p>` : ''}
    ${a.enabled && a.schedule.type !== 'dates' && nx.length ? `<div class="btns"><button class="btn" data-dt="skip" data-id="${a.id}"><svg class="i" aria-hidden="true"><use href="#i-skip"/></svg>Sauter la prochaine (${esc(relDay(nx[0]))})</button></div>` : ''}
    ${a.schedule.type !== 'dates' && (a.schedule.except || []).some(d => d >= ymd(today0())) ? `<p class="note" style="margin:8px 0 4px">Jours sautés (touche pour rétablir) :</p><div class="chips">${a.schedule.except.filter(d => d >= ymd(today0())).sort().map(d => `<button class="chip del" data-dt="unskip" data-id="${a.id}" data-day="${d}">${fmtShort(parseYmd(d))} ×</button>`).join('')}</div>` : ''}
    ${isNative && a.mode !== 'notif' ? `<div class="card backupbox"><div class="row"><div><b><svg class="i" aria-hidden="true"><use href="#i-buoy"/></svg>Alarme de secours</b><div class="note" style="margin:0">Copie dans l’Horloge du téléphone, ${Number(S.settings.backupDelay ?? 5)} min après, au cas où le système arrêterait l’appli. Expérimental.</div></div>
      <label class="switch"><input type="checkbox" aria-label="Alarme de secours" data-dtbackup="${a.id}" ${a.backup ? 'checked' : ''}><span></span></label></div></div>` : ''}
    <label class="f">Prochaines sonneries</label>
    ${nx.length ? `<div class="card occ">${nx.map(d => `<div>${capital(relDay(d))} ${fmtTime(d)}</div>`).join('')}</div>` : `<p class="note">${a.enabled ? 'Aucune sonnerie à venir.' : 'Alarme désactivée.'}</p>`}
  </div>`;
  showSheet();
}

/* ---------- Import de fichiers ---------- */
const COLS = [
  { k: 'date', label: 'Date', re: /^(date|jour\s*\/?\s*date|fecha|day)$/i, req: true },
  { k: 'time', label: 'Heure / créneau', re: /cr[ée]neau|heure|horaire|hora|time|d[ée]but/i },
  { k: 'title', label: 'Titre / séance', re: /^(s[ée]ance|titre|title|objet|summary|[ée]v[ée]nement|intitul[ée])$/i },
  { k: 'group', label: 'Classe / groupe', re: /^(classe|groupe|group|clase)$/i },
  { k: 'room', label: 'Salle / lieu', re: /^(salle|lieu|location|aula|room)$/i },
  { k: 'type', label: 'Type / éval.', re: /^([ée]val\.?|[ée]valuation|type|note)$/i },
  { k: 'desc', label: 'Description', re: /contenu|description|d[ée]tail|remarque|notes?$/i },
];

function cellText(v) {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return ymd(v);
  return String(v).trim();
}

/** Renvoie {y,m,d} ou null. yearFor(m) donne l'année quand elle manque. */
function parseDateCell(v, yearFor) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number' && v > 20000 && v < 80000 && window.XLSX) {
    const p = XLSX.SSF.parse_date_code(v);
    return p ? { y: p.y, m: p.m, d: p.d } : null;
  }
  if (v instanceof Date) return { y: v.getFullYear(), m: v.getMonth() + 1, d: v.getDate() };
  const ok = (y, m, d) => { const t = new Date(y, m - 1, d); return m >= 1 && m <= 12 && t.getMonth() === m - 1 && t.getDate() === d ? { y, m, d } : null; };
  const yr = (x, mo) => { if (!x) return yearFor(mo); const y = +x; return y < 100 ? y + 2000 : y; };
  const s = String(v).trim();
  let m = s.match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})/);
  if (m) return ok(+m[1], +m[2], +m[3]);
  m = s.match(/(\d{1,2})[\/.\-](\d{1,2})(?:[\/.\-](\d{2,4}))?/);
  if (m) return ok(yr(m[3], +m[2]), +m[2], +m[1]);
  // « mardi 5 janvier », « lun. 11 janv. 2027 », « 1er mars »
  m = norm(s).match(/(\d{1,2})(?:er)?\s+(janv|fevr|mars|avr|mai|juin|juil|aout|sept|oct|nov|dec)[a-z]*\.?(?:\s+(\d{4}))?/);
  if (m) { const mo = ['janv', 'fevr', 'mars', 'avr', 'mai', 'juin', 'juil', 'aout', 'sept', 'oct', 'nov', 'dec'].indexOf(m[2]) + 1; return ok(yr(m[3], mo), mo, +m[1]); }
  return null;
}

function parseTimeCell(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number' && v >= 0 && v < 1) {
    const mins = Math.round(v * 1440);
    return `${pad(Math.floor(mins / 60))}:${pad(mins % 60)}`;
  }
  const m = String(v).match(/(\d{1,2})\s*[h:H]\s*(\d{2})?/);
  if (!m) return null;
  const h = +m[1], mi = m[2] ? +m[2] : 0;
  if (h > 23 || mi > 59) return null;
  return `${pad(h)}:${pad(mi)}`;
}

function parseICS(text) {
  const lines = text.replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '').split(/\r?\n/);
  const rows = [['Date', 'Heure', 'Titre', 'Lieu', 'Description']];
  let ev = null;
  const unesc = s => s.replace(/\\n/gi, '\n').replace(/\\,/g, ',').replace(/\\;/g, ';').replace(/\\\\/g, '\\');
  for (const l of lines) {
    if (l === 'BEGIN:VEVENT') ev = {};
    else if (l === 'END:VEVENT' && ev) {
      if (ev.date) rows.push([ev.date, ev.time || '', ev.title || '', ev.loc || '', ev.desc || '']);
      ev = null;
    } else if (ev) {
      const i = l.indexOf(':'); if (i < 0) continue;
      const key = l.slice(0, i).split(';')[0].toUpperCase(), val = l.slice(i + 1);
      if (key === 'DTSTART') {
        const m = val.match(/(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2}))?(Z)?/);
        if (m) {
          let d = new Date(+m[1], +m[2] - 1, +m[3], m[4] ? +m[4] : 0, m[5] ? +m[5] : 0);
          if (m[6]) d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]));
          ev.date = ymd(d); if (m[4]) ev.time = fmtTime(d);
        }
      } else if (key === 'SUMMARY') ev.title = unesc(val);
      else if (key === 'LOCATION') ev.loc = unesc(val);
      else if (key === 'DESCRIPTION') ev.desc = unesc(val);
    }
  }
  return rows;
}

function defaultSchoolYear() {
  const d = new Date();
  return d.getMonth() >= 7 ? d.getFullYear() : d.getFullYear() - 1;
}

function guessHeaderRow(rows) {
  for (let i = 0; i < Math.min(rows.length, 25); i++) {
    const r = rows[i] || [];
    const texts = r.map(cellText);
    if (texts.some(t => COLS[0].re.test(t)) && texts.filter(Boolean).length >= 2) return i;
  }
  return 0;
}

function autoMap(header) {
  const map = {};
  header.forEach((h, i) => {
    const t = cellText(h);
    for (const c of COLS) if (map[c.k] === undefined && c.re.test(t)) { map[c.k] = i; break; }
  });
  return map;
}

function pickSheet(wb) {
  const names = wb.SheetNames;
  const pref = names.find(n => /^s[ée]ances$/i.test(n.trim()));
  if (pref) return pref;
  let best = names[0], bestScore = -1;
  for (const n of names) {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: '' });
    const hi = guessHeaderRow(rows);
    const score = Object.keys(autoMap(rows[hi] || [])).length * 1000 + rows.length;
    if (score > bestScore) { best = n; bestScore = score; }
  }
  return best;
}

async function readImportFile(file) {
  const name = file.name.replace(/\.[^.]+$/, '').replace(/^[^\p{L}\p{N}]+/u, '').trim() || 'Import';
  if (/\.ics$/i.test(file.name) || file.type === 'text/calendar') {
    const rows = parseICS(await file.text());
    return { fileName: file.name, name, sheets: ['Agenda'], sheet: 'Agenda', rowsBySheet: { Agenda: rows } };
  }
  const isText = /\.(csv|tsv|txt)$/i.test(file.name) || /^text\//.test(file.type);
  const wb = isText
    ? XLSX.read((await file.text()).replace(/^\uFEFF/, ''), { type: 'string', raw: true })
    : XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: false, raw: true });
  const rowsBySheet = {};
  for (const n of wb.SheetNames) rowsBySheet[n] = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: '' });
  return { fileName: file.name, name, sheets: wb.SheetNames, sheet: pickSheet(wb), rowsBySheet };
}

function setupImportSheet() {
  const I = S.imp;
  const rows = I.rowsBySheet[I.sheet] || [];
  I.headerRow = guessHeaderRow(rows);
  I.header = (rows[I.headerRow] || []).map(cellText);
  I.map = autoMap(rows[I.headerRow] || []);
  I.dataRows = rows.slice(I.headerRow + 1).filter(r => r.some(c => cellText(c) !== ''));
  const gi = I.map.group;
  I.groups = gi !== undefined ? [...new Set(I.dataRows.map(r => cellText(r[gi])).filter(Boolean))].sort() : [];
  I.selGroups = new Set(I.groups);
  const ti = I.map.title;
  I.subjects = ti !== undefined ? [...new Set(I.dataRows.map(r => (cellText(r[ti]).match(/^[A-Za-zÀ-ÿ]+/) || [''])[0].toUpperCase()).filter(Boolean))].sort() : [];
  if (I.subjects.length > 8) I.subjects = [];
  I.selSubjects = new Set(I.subjects);
  const ty = I.map.type;
  I.types = ty !== undefined ? [...new Set(I.dataRows.map(r => cellText(r[ty])).filter(Boolean))] : [];
  I.filter = I.types.length ? 'marked' : 'all';
}

function newImportState(parsed) {
  S.imp = Object.assign(parsed, {
    schoolYear: defaultSchoolYear(),
    remind: 'veille', veilleTime: S.settings.veilleTime || '20:00', dayTime: '07:00', beforeMin: 30,
    skipPast: true, removeMissing: true,
    colors: { star: 'urgent', int: 'important', other: 'normal' },
    sourceName: parsed.name,
  });
  // « Séances (1).xlsx » ou « Copie de Séances » : même fichier téléchargé une seconde fois
  const clean = parsed.name.replace(/^copie de\s+/i, '').replace(/\s*(\(\d+\)|[-–]\s*copie( \(\d+\))?)\s*$/i, '').trim() || parsed.name;
  const srcs = [...new Set(S.alarms.filter(a => a.source).map(a => a.source.name))];
  S.imp.sourceName = srcs.find(n => norm(n) === norm(parsed.name)) || srcs.find(n => norm(n) === norm(clean)) || clean;
  setupImportSheet();
  const M = S.imp.map;
  if (M.time !== undefined && M.group === undefined && M.type === undefined) S.imp.remind = 'exact';
}

function rowKind(t) {
  const s = (t || '').trim();
  if (!s) return 'other';
  if (/int/i.test(s)) return 'int';
  return 'star';
}

/** Construit les alarmes candidates à partir du fichier et des choix. */
function buildCandidates() {
  const I = S.imp, M = I.map;
  const yearFor = mo => (mo >= 8 ? I.schoolYear : I.schoolYear + 1);
  const g = (r, k) => (M[k] !== undefined ? r[M[k]] : '');
  const out = [], skipped = { nodate: 0, past: 0, bad: [] };
  const now = new Date();
  for (const r of I.dataRows) {
    const kind = rowKind(cellText(g(r, 'type')));
    if (M.type !== undefined) {
      if (I.filter === 'marked' && kind === 'other') continue;
      if (I.filter === 'star' && kind !== 'star') continue;
      if (I.filter === 'int' && kind !== 'int') continue;
    }
    const grp = cellText(g(r, 'group'));
    if (I.groups.length && !I.selGroups.has(grp)) continue;
    const title = cellText(g(r, 'title'));
    if (I.subjects.length) {
      const subj = (title.match(/^[A-Za-zÀ-ÿ]+/) || [''])[0].toUpperCase();
      if (!I.selSubjects.has(subj)) continue;
    }
    const dt = parseDateCell(g(r, 'date'), yearFor);
    if (!dt) { skipped.nodate++; skipped.bad.push(cellText(g(r, 'date')) || '(vide)'); continue; }
    const eventDay = new Date(dt.y, dt.m - 1, dt.d);
    const slot = cellText(g(r, 'time'));
    const startTime = parseTimeCell(g(r, 'time'));
    const eventAt = startTime ? atTime(ymd(eventDay), startTime) : null;

    let ringDay = eventDay, ringTime, prefix;
    if (I.remind === 'exact') { ringTime = startTime || I.dayTime; prefix = ''; }
    else if (I.remind === 'veille') { ringDay = addDays(eventDay, -1); ringTime = I.veilleTime; prefix = 'Demain'; }
    else if (I.remind === 'day') { ringTime = I.dayTime; prefix = "Aujourd'hui"; }
    else {
      const base = eventAt || atTime(ymd(eventDay), I.dayTime);
      const t = new Date(base.getTime() - I.beforeMin * 60000);
      ringDay = new Date(t); ringDay.setHours(0, 0, 0, 0); ringTime = fmtTime(t); prefix = `Dans ${I.beforeMin} min`;
    }
    const ringAt = atTime(ymd(ringDay), ringTime);
    // les lignes passées comptent encore pour numéroter les séances identiques : sinon les clés changeraient avec le temps
    const past = I.skipPast && ringAt < now;
    if (past) skipped.past++;

    const room = cellText(g(r, 'room'));
    const desc = cellText(g(r, 'desc'));
    const what = kind === 'star' && M.type !== undefined ? 'évaluation' : kind === 'int' ? 'interrogation' : '';
    const label = [title, grp].filter(Boolean).join(' · ') || desc.slice(0, 50) || 'Rappel';
    const fullTitle = prefix ? `${prefix} : ${what ? what + ' ' : ''}${label}` : `${what ? capital(what) + ' ' : ''}${label}`;
    const when = `${capital(fmtDate(eventDay))} ${eventDay.getFullYear()}${slot ? ' · ' + slot : ''}${room ? ' · salle ' + room.replace(/^salle\s*/i, '') : ''}`;
    const description = when + (desc ? '\n\n' + desc : '');
    const key = I.remind === 'exact' ? [ymd(eventDay), ringTime, label].join('|')
      : (title || grp) ? [grp, title, M.type !== undefined ? kind : ''].join('|') : ymd(eventDay) + '|' + label;
    const level = I.colors[kind] || 'normal';
    out.push({ key, base: key, past, title: fullTitle, description, date: ymd(ringDay), time: ringTime, level, place: room ? { label: /^\d/.test(room) ? 'Salle ' + room : room, url: '' } : null, eventDay: ymd(eventDay) });
  }
  // clés en double (même séance listée deux fois) : on rend la clé unique avec la date
  const seen = {};
  for (const c of out) {
    if (seen[c.key]) c.key += '|' + c.eventDay;
    let k = c.key, n = 2;
    while (seen[k]) k = c.key + '#' + n++;
    c.key = k; seen[k] = 1;
  }
  const ex = new Set(S.imp.recreate ? [] : (S.skip || {})[S.imp.sourceName] || []);
  const live = out.filter(c => !c.past);
  // date supprimée à la main : reconnue par la séance ET son jour (les anciennes suppressions n'ont que la séance)
  const kept = live.filter(c => !ex.has(skipKey(c.key, c.eventDay)) && !ex.has(c.key));
  skipped.excluded = live.length - kept.length;
  return { list: kept, skipped };
}
const skipKey = (key, day) => day ? key + '\u0001' + day : key;
const baseOf = a => a.source.base || String(a.source.key || '').replace(/(\|\d{4}-\d\d-\d\d)?(#\d+)?$/, '');
const importFields = c => ({ title: c.title, description: c.description, time: c.time, level: c.level, date: c.date });

/** Contenu final d'une alarme déjà importée : le fichier gagne, sauf sur ce que Chris a retouché lui-même. */
function mergeImport(a, c) {
  const cur = { title: a.title, description: a.description, time: a.time, level: a.customColor ? '*' : a.level, date: a.schedule.type === 'dates' ? a.schedule.dates[0] : '*' };
  const orig = a.source.orig || (a.source.edited ? { title: '', description: '', time: '', level: '', date: cur.date } : cur);
  const out = {}; let mine = false;
  for (const k of Object.keys(cur)) {
    const touched = cur[k] !== orig[k];
    // date déplacée à la main : gardée tant que la date du fichier n'a pas changé
    if (touched && !(k === 'date' && c.date !== orig.date && cur.date !== '*') && cur[k] !== c[k]) { out[k] = cur[k]; mine = true; } else out[k] = c[k];
  }
  return { out, mine, changed: Object.keys(cur).some(k => out[k] !== cur[k]) };
}

function diffImport(cands) {
  const src = S.imp.sourceName;
  const existing = S.alarms.filter(a => a.source && a.source.name === src);
  const res = { add: [], upd: [], same: [], del: [], mine: 0 };
  const left = new Set(existing), found = new Map();
  const pick = f => { for (const c of cands) { if (found.has(c)) continue; for (const a of left) if (f(a, c)) { found.set(c, a); left.delete(a); break; } } };
  pick((a, c) => baseOf(a) === c.base && a.source.day === c.eventDay); // même séance, même jour
  pick((a, c) => a.source.key === c.key);
  pick((a, c) => baseOf(a) === c.base && !!nextOcc({ ...a, enabled: true })); // même séance, date déplacée
  for (const c of cands) {
    const a = found.get(c);
    if (!a) { res.add.push(c); continue; }
    const m = mergeImport(a, c);
    if (m.mine) res.mine++;
    (m.changed ? res.upd : res.same).push({ c, a, m });
  }
  res.del = [...left];
  return res;
}

/** Un import existant qui contient en bonne partie les mêmes séances (fichier renommé). */
function similarSource(cands) {
  const names = [...new Set(S.alarms.filter(a => a.source).map(a => a.source.name))];
  if (!cands.length || names.includes(S.imp.sourceName)) return null;
  const mine = new Set(cands.map(c => c.base));
  let best = null, score = 0;
  for (const n of names) {
    const b = new Set(S.alarms.filter(a => a.source && a.source.name === n).map(baseOf));
    const k = [...mine].filter(x => b.has(x)).length / mine.size;
    if (k >= 0.5 && k > score) { best = n; score = k; }
  }
  return best;
}

async function applyImport() {
  const { list } = buildCandidates();
  const d = diffImport(list);
  const src = S.imp.sourceName;
  const school = S.alarms.filter(isSchoolAlarm);
  if (school.length) {
    const pseudo = d.add.map(c => ({ title: c.title, time: c.time, source: { name: src }, schedule: { type: 'dates', dates: [c.date] } }));
    const hits = findClashes(school, pseudo);
    if (hits.length && !confirm(clashMessage(hits, 'Ce fichier crée des alarmes qui sonnent au même moment que tes alarmes « selon calendrier ».', 'Importer quand même ?'))) return false;
  }
  const mk = c => {
    const a = blankAlarm(c.date);
    Object.assign(a, { title: c.title, description: c.description, time: c.time, level: c.level, place: c.place, source: { name: src, key: c.key, base: c.base, day: c.eventDay, file: S.imp.fileName, orig: importFields(c) } });
    return a;
  };
  for (const c of d.add) S.alarms.push(mk(c));
  for (const { c, a, m } of [...d.upd, ...d.same]) {
    if (m.changed) {
      a.title = m.out.title; a.description = m.out.description; a.time = m.out.time;
      if (m.out.level !== '*') a.level = m.out.level;
      if (m.out.date !== '*') { a.schedule = newSchedule('dates'); a.schedule.dates = [m.out.date]; }
      if (c.place && !a.place) a.place = c.place;
      a.updatedAt = Date.now();
    }
    Object.assign(a.source, { key: c.key, base: c.base, day: c.eventDay, orig: importFields(c) });
  }
  let removed = 0;
  if (S.imp.removeMissing) {
    const now = new Date();
    const ids = new Set(d.del.filter(a => { const n = nextOcc(a, now); return n || !a.enabled; }).map(a => a.id));
    removed = ids.size;
    await toTrash(S.alarms.filter(a => ids.has(a.id)), `Retirées par l’import « ${src} »`);
    S.alarms = S.alarms.filter(a => !ids.has(a.id));
  }
  if (S.imp && S.imp.recreate) { delete S.skip[src]; await DB.set('importSkip', S.skip); }
  logAction(`import « ${src} » : ${d.add.length} créées, ${d.upd.length} mises à jour, ${removed} retirées`);
  S.settings.veilleTime = S.imp.veilleTime;
  await DB.set('settings', S.settings);
  await saveAlarms();
  S.imp = null;
  S.listFilter = 'import';
  go('list');
  toast(`Import terminé : ${d.add.length} créées, ${d.upd.length} mises à jour${removed ? `, ${removed} supprimées` : ''}.`, 4000);
}

function renderImport(v) {
  const I = S.imp;
  const sources = {};
  for (const a of S.alarms) if (a.source) sources[a.source.name] = (sources[a.source.name] || 0) + 1;
  const srcList = Object.entries(sources);

  if (!I) {
    v.innerHTML = `
      <div class="card">
        <p style="margin-top:0">Importe un fichier contenant une colonne de dates : Excel (.xlsx, .xls, .ods), CSV ou agenda (.ics). L'appli crée une alarme par ligne retenue, avec la description complète.</p>
        <p class="note">Pour le calendrier des classes : choisis le fichier depuis Drive, l'onglet « Séances » est repéré tout seul. Tu pourras réimporter le fichier après chaque modification : les alarmes seront mises à jour sans doublon.</p>
        <div class="btns"><button class="btn primary" data-imp="pick">Choisir un fichier</button></div>
        <input type="file" id="impFile" accept=".xlsx,.xls,.ods,.csv,.ics,.xlsm,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv,text/calendar" hidden>
      </div>
      ${srcList.length ? `<h2>Imports existants</h2>${srcList.map(([n, c]) => { const ex = ((S.skip || {})[n] || []).length; return `<div class="card"><div class="row"><div><b>${esc(n)}</b><div class="note">${c} alarme${c > 1 ? 's' : ''}${ex ? ` · ${ex} date${ex > 1 ? 's' : ''} supprimée${ex > 1 ? 's' : ''} à la main (non recréée${ex > 1 ? 's' : ''} à l’import)` : ''}</div></div><button class="btn small danger" style="flex:none" data-delsrc="${esc(n)}">Tout supprimer</button></div>${ex ? `<div class="btns" style="margin:6px 0 0"><button class="btn small" data-unskip="${esc(n)}"><svg class="i" aria-hidden="true"><use href="#i-undo"/></svg>Les recréer au prochain import</button></div>` : ''}</div>`; }).join('')}` : ''}`;
    return;
  }

  const M = I.map;
  const colSel = c => `<select data-map="${c.k}" aria-label="Colonne ${esc(c.label)}"><option value="">— aucune —</option>${I.header.map((h, i) => `<option value="${i}" ${M[c.k] === i ? 'selected' : ''}>${esc(h || 'Colonne ' + (i + 1))}</option>`).join('')}</select>`;
  const { list, skipped } = buildCandidates();
  const diff = diffImport(list);
  const twin = similarSource(list);
  const tag = c => diff.add.includes(c) ? '<span class="tag new">nouvelle</span>' : diff.upd.some(x => x.c === c) ? '<span class="tag upd">modifiée</span>' : '<span class="tag">inchangée</span>';
  const lvlSel = k => `<select data-color="${k}" aria-label="Couleur">${LEVELS.map(l => `<option value="${l.id}" ${I.colors[k] === l.id ? 'selected' : ''}>${l.label}</option>`).join('')}</select>`;
  const sy = I.schoolYear;

  v.innerHTML = `
  <div class="card row"><div><b>${esc(I.fileName)}</b><div class="note">${I.dataRows.length} lignes lues</div></div><button class="btn small" style="flex:none" data-imp="cancel">Annuler</button></div>
  <div class="steps">
    <div class="step card">
      <h4>Feuille et colonnes</h4>
      ${I.sheets.length > 1 ? `<label class="f">Feuille</label><select id="impSheet" aria-label="Feuille">${I.sheets.map(n => `<option ${n === I.sheet ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>` : ''}
      <label class="f">Colonnes reconnues (modifiables)</label>
      <div class="map">${COLS.map(c => `<span>${c.label}${c.req ? ' *' : ''}</span>${colSel(c)}`).join('')}</div>
      <label class="f">Année scolaire (pour les dates sans année)</label>
      <select id="impYear" aria-label="Année scolaire">${[sy - 1, sy, sy + 1].map(y => `<option value="${y}" ${y === sy ? 'selected' : ''}>${y}-${y + 1} (sept.-déc. ${y}, janv.-août ${y + 1})</option>`).join('')}</select>
    </div>

    <div class="step card">
      <h4>Lignes à garder</h4>
      ${M.type !== undefined ? `<div class="seg" id="impFilter">
        <button data-f="marked" class="${I.filter === 'marked' ? 'on' : ''}">★ + INT</button>
        <button data-f="star" class="${I.filter === 'star' ? 'on' : ''}">★ seules</button>
        <button data-f="int" class="${I.filter === 'int' ? 'on' : ''}">INT seules</button>
        <button data-f="all" class="${I.filter === 'all' ? 'on' : ''}">Toutes</button>
      </div>` : '<p class="note">Pas de colonne « type » : toutes les lignes datées sont prises.</p>'}
      ${I.groups.length ? `<label class="f">Classes</label><div class="checks">${I.groups.map(gr => `<button class="chip ${I.selGroups.has(gr) ? 'on' : ''}" data-grp="${esc(gr)}">${esc(gr)}</button>`).join('')}</div>` : ''}
      ${I.subjects.length > 1 ? `<label class="f">Matières</label><div class="checks">${I.subjects.map(su => `<button class="chip ${I.selSubjects.has(su) ? 'on' : ''}" data-subj="${esc(su)}">${esc(su)}</button>`).join('')}</div>` : ''}
      <label class="custom-color" style="margin-top:12px"><input type="checkbox" id="impPast" ${I.skipPast ? 'checked' : ''} style="width:20px;height:20px"> Ignorer les dates déjà passées</label>
    </div>

    <div class="step card">
      <h4>Quand sonner</h4>
      <div class="seg" id="impRemind">
        ${I.map.time !== undefined ? `<button data-rm="exact" class="${I.remind === 'exact' ? 'on' : ''}">À l’heure du fichier</button>` : ''}
        <button data-rm="veille" class="${I.remind === 'veille' ? 'on' : ''}">La veille</button>
        <button data-rm="day" class="${I.remind === 'day' ? 'on' : ''}">Le jour même</button>
        <button data-rm="before" class="${I.remind === 'before' ? 'on' : ''}">Avant le cours</button>
      </div>
      <div style="margin-top:10px">
        ${I.remind === 'exact' ? '<p class="note">Chaque alarme sonne le jour et à l’heure indiqués dans le fichier (colonne Heure).</p>' : ''}
        ${I.remind === 'veille' ? `<label class="f">Heure, la veille</label>${wheelTimeHTML('impVeille', I.veilleTime)}` : ''}
        ${I.remind === 'day' ? `<label class="f">Heure, le jour même</label>${wheelTimeHTML('impDay', I.dayTime)}` : ''}
        ${I.remind === 'before' ? `<label class="f">Minutes avant le début du créneau</label><input type="number" id="impBefore" min="1" max="600" value="${I.beforeMin}">` : ''}
      </div>
    </div>

    <div class="step card">
      <h4>Couleurs</h4>
      ${M.type !== undefined ? `<div class="map"><span>★ évaluation</span>${lvlSel('star')}<span>INT</span>${lvlSel('int')}<span>Autres lignes</span>${lvlSel('other')}</div>` : `<div class="map"><span>Toutes</span>${lvlSel('other')}</div>`}
    </div>

    <div class="step card">
      <h4>Vérifier et créer</h4>
      <label class="f">Nom de l'import (sert à reconnaître le fichier au prochain import)</label>
      <input type="text" id="impName" value="${esc(I.sourceName)}">
      ${twin ? `<div class="card banner"><b>Même fichier que « ${esc(twin)} » ?</b><div class="note">Il contient les mêmes séances. Sans mise à jour de cet import, tu aurais toutes les alarmes en double.</div><div class="btns" style="margin:8px 0 0"><button class="btn small primary" data-twin="${esc(twin)}">Mettre à jour « ${esc(twin)} »</button></div></div>` : ''}
      <div class="summary"><b>${list.length}</b> alarmes : ${diff.add.length} nouvelles, ${diff.upd.length} modifiées, ${diff.same.length} inchangées.${diff.mine ? `<br>${diff.mine} gardent tes retouches (titre, heure, couleur ou date).` : ''}
        ${skipped.past ? `<br>${skipped.past} lignes ignorées (dates passées).` : ''}${skipped.nodate ? `<br>${skipped.nodate} ligne(s) sans date lisible : ${esc([...new Set(skipped.bad)].slice(0, 5).map(x => `« ${x.slice(0, 24)} »`).join(', '))}${new Set(skipped.bad).size > 5 ? '…' : ''}` : ''}${skipped.excluded ? `<br>${skipped.excluded} date(s) que tu as supprimée(s) ne seront pas recréées.` : ''}</div>
      ${skipped.excluded || I.recreate ? `<label class="custom-color"><input type="checkbox" id="impRecreate" ${I.recreate ? 'checked' : ''} style="width:20px;height:20px"> Recréer aussi les dates supprimées à la main</label>` : ''}
      ${diff.del.length ? `<label class="custom-color"><input type="checkbox" id="impDel" ${I.removeMissing ? 'checked' : ''} style="width:20px;height:20px"> Supprimer ${diff.del.length} alarme(s) de cet import absente(s) du fichier ou des filtres</label>` : ''}
      <div class="preview" style="margin-top:8px">
        ${list.slice(0, 150).map(c => `<div style="--c:${cssLevel(c.level)}"><span class="dot"></span><span style="flex:1"><b>${fmtShort(parseYmd(c.date))} ${c.time}</b> — ${esc(c.title)}</span>${tag(c)}</div>`).join('')}
        ${diff.del.map(a => `<div style="--c:#999"><span class="dot"></span><span style="flex:1;text-decoration:line-through">${esc(a.title)}</span><span class="tag del">retirée</span></div>`).join('')}
        ${list.length > 150 ? `<div class="note">… et ${list.length - 150} autres</div>` : ''}
        ${!list.length && !diff.del.length ? '<div class="note">Aucune ligne ne correspond aux choix.</div>' : ''}
      </div>
      <div class="btns"><button class="btn primary" data-imp="apply" ${(list.length || (diff.del.length && I.removeMissing)) && M.date !== undefined ? '' : 'disabled'}>Créer / mettre à jour les alarmes</button></div>
      ${M.date === undefined ? '<p class="note" style="color:var(--danger)">Indique quelle colonne contient les dates.</p>' : ''}
    </div>
  </div>`;
}

function bindImport() {
  const v = $('#view');
  v.addEventListener('click', async e => {
    if (S.tab !== 'import') return;
    const b = e.target.closest('button');
    if (!b) return;
    const I = S.imp;
    if (b.dataset.imp === 'pick') { $('#impFile').click(); return; }
    if (b.dataset.imp === 'cancel') { S.imp = null; render(); return; }
    if (b.dataset.imp === 'apply') { b.disabled = true; if (await applyImport() === false) b.disabled = false; return; }
    if (b.dataset.unskip) {
      delete S.skip[b.dataset.unskip]; await DB.set('importSkip', S.skip); render(); toast('Ces dates seront recréées au prochain import'); return;
    }
    if (b.dataset.delsrc) {
      const n = b.dataset.delsrc;
      if (!confirm(`Supprimer toutes les alarmes de « ${n} » ?`)) return;
      await toTrash(S.alarms.filter(a => a.source && a.source.name === n), `Import « ${n} » supprimé`);
      S.alarms = S.alarms.filter(a => !(a.source && a.source.name === n));
      delete S.skip[n]; await DB.set('importSkip', S.skip);
      await saveAlarms(); render(); toast('Alarmes supprimées'); return;
    }
    if (!I) return;
    if (b.dataset.twin) I.sourceName = b.dataset.twin;
    else if (b.dataset.f) I.filter = b.dataset.f;
    else if (b.dataset.rm) I.remind = b.dataset.rm;
    else if (b.dataset.grp !== undefined) { const x = b.dataset.grp; I.selGroups.has(x) ? I.selGroups.delete(x) : I.selGroups.add(x); }
    else if (b.dataset.subj !== undefined) { const x = b.dataset.subj; I.selSubjects.has(x) ? I.selSubjects.delete(x) : I.selSubjects.add(x); }
    else return;
    keepScroll(render);
  });
  v.addEventListener('change', async e => {
    if (S.tab !== 'import') return;
    const t = e.target;
    if (t.id === 'impFile') {
      const f = t.files[0];
      if (!f) return;
      try {
        toast('Lecture du fichier…');
        newImportState(await readImportFile(f));
        render();
      } catch (err) { toast('Fichier illisible : ' + (err.message || err), 4000); }
      return;
    }
    const I = S.imp;
    if (!I) return;
    if (t.id === 'impSheet') { I.sheet = t.value; setupImportSheet(); }
    else if (t.dataset.map) { if (t.value === '') delete I.map[t.dataset.map]; else I.map[t.dataset.map] = Number(t.value); if (t.dataset.map === 'type' || t.dataset.map === 'group' || t.dataset.map === 'title') refreshDerived(); }
    else if (t.dataset.color) I.colors[t.dataset.color] = t.value;
    else if (t.id === 'impYear') I.schoolYear = Number(t.value);
    else if (t.id === 'impPast') I.skipPast = t.checked;
    else if (t.id === 'impDel') I.removeMissing = t.checked;
    else if (t.id === 'impRecreate') I.recreate = t.checked;
    else if (t.id === 'impVeille') I.veilleTime = t.value || '20:00';
    else if (t.id === 'impDay') I.dayTime = t.value || '07:00';
    else if (t.id === 'impBefore') I.beforeMin = Math.max(1, Number(t.value) || 30);
    else if (t.id === 'impName') I.sourceName = t.value.trim() || I.name;
    else return;
    keepScroll(render);
  });
}

function refreshDerived() {
  const I = S.imp;
  const gi = I.map.group, ti = I.map.title, ty = I.map.type;
  I.groups = gi !== undefined ? [...new Set(I.dataRows.map(r => cellText(r[gi])).filter(Boolean))].sort() : [];
  I.selGroups = new Set(I.groups);
  I.subjects = ti !== undefined ? [...new Set(I.dataRows.map(r => (cellText(r[ti]).match(/^[A-Za-zÀ-ÿ]+/) || [''])[0].toUpperCase()).filter(Boolean))].sort() : [];
  if (I.subjects.length > 8) I.subjects = [];
  I.selSubjects = new Set(I.subjects);
  I.types = ty !== undefined ? [...new Set(I.dataRows.map(r => cellText(r[ty])).filter(Boolean))] : [];
  if (ty === undefined) I.filter = 'all';
}

function keepScroll(fn) { const y = window.scrollY; fn(); window.scrollTo(0, y); }

/* ---------- Réglages ---------- */
const norm = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function bulkMatches() {
  const w = norm(S.bulkWord).trim();
  if (w.length < 2) return [];
  return S.alarms.filter(a => norm(a.title + ' ' + a.description + ' ' + (a.source ? a.source.name : '')).includes(w));
}
function bulkResultHTML() {
  const w = (S.bulkWord || '').trim();
  if (w.length < 2) return 'Tape au moins 2 lettres. Les majuscules et les accents ne comptent pas.';
  const m = bulkMatches();
  if (!m.length) return `Aucune alarme ne contient « ${esc(w)} ».`;
  const list = m.slice(0, 8).map(a => `<div>• ${esc(a.title)}</div>`).join('');
  return `<b>${m.length}</b> alarme${m.length > 1 ? 's' : ''} contien${m.length > 1 ? 'nent' : 't'} « ${esc(w)} » :
    <div style="margin:6px 0">${list}${m.length > 8 ? `<div>… et ${m.length - 8} autres</div>` : ''}</div>
    <div class="btns"><button class="btn danger" data-set="bulkdel">Supprimer ${m.length > 1 ? 'les ' + m.length + ' alarmes' : 'cette alarme'}</button></div>`;
}

function backupStatus() {
  const t = S.settings.lastBackup;
  if (!t) return S.alarms.length ? 'Aucune sauvegarde pour l’instant.' : 'Aucune sauvegarde pour l’instant.';
  const days = Math.floor((Date.now() - t) / 86400000);
  return `Dernière sauvegarde : ${days === 0 ? 'aujourd’hui' : days === 1 ? 'hier' : 'il y a ' + days + ' jours'}${S.settings.lastBackupName ? ' (' + esc(S.settings.lastBackupName) + ')' : ''}.`;
}
function backupDue() {
  return S.alarms.length >= 5 && (!S.settings.lastBackup || Date.now() - S.settings.lastBackup > 30 * 86400000);
}

/** Contenu complet d'une sauvegarde. */
function backupContent() {
  const settings = Object.assign({}, S.settings);
  delete settings.restoredAt; delete settings.lastAutoBackup;
  delete settings.lastBackup; delete settings.lastBackupName; delete settings.lastBackupUri;
  const data = { app: 'alarmes', version: VERSION, exportedAt: new Date().toISOString(), alarms: S.alarms, settings, library: S.library || [], calendars: S.cals || [], importSkip: S.skip || {} };
  return JSON.stringify(data);
}
/** Sauvegarde silencieuse chaque semaine dans Téléchargements/Alarmes (les 8 dernières sont gardées). */
async function autoBackup(force) {
  if (!Native || S.broken || !S.alarms.length) return false;
  if (!force && Date.now() - (S.settings.lastAutoBackup || 0) < 7 * 86400000) return false;
  try {
    const r = await Native.saveToDownloads({ name: `alarmes-auto-${ymd(new Date())}.json`, content: backupContent(), prune: 'alarmes-auto-' });
    S.settings.lastAutoBackup = S.settings.lastBackup = Date.now();
    S.settings.lastBackupName = 'Téléchargements/Alarmes/' + (r.name || ''); S.settings.lastBackupUri = r.uri || '';
    await DB.set('settings', S.settings);
    logAction('sauvegarde automatique ' + (r.name || ''));
    return true;
  } catch (e) { logAction('sauvegarde automatique impossible (' + (e.message || e) + ')'); return false; }
}
async function doBackup() {
  const content = backupContent();
  const name = `alarmes-sauvegarde-${ymd(new Date())}.json`;
  let savedName = name, savedUri = '';
  if (Native) {
    try {
      const r = await Native.saveToDownloads({ name, content });
      savedName = 'Téléchargements/Alarmes/' + (r.name || name);
      savedUri = r.uri || '';
    } catch (e) {
      // Android ancien : repli sur le choix de l'emplacement
      try {
        const r = await Native.saveFile({ name, content, mime: 'application/json' });
        if (!r || r.cancelled) return;
        savedName = r.name || name;
      } catch (e2) { toast('Sauvegarde impossible : ' + (e2.message || e2), 4000); return; }
    }
  } else {
    const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
    const link = document.createElement('a'); link.href = url; link.download = name; document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  S.settings.lastBackup = Date.now();
  S.settings.lastBackupName = savedName;
  S.settings.lastBackupUri = savedUri;
  await DB.set('settings', S.settings);
  keepScroll(render);
  if (savedUri) toastAction(`Sauvegardé (${S.alarms.length} alarmes) dans ${savedName}`, 'Envoyer vers Drive', shareBackup, 8000);
  else toast(`Sauvegarde enregistrée : ${S.alarms.length} alarme(s)`);
}

async function shareBackup() {
  if (!Native || !S.settings.lastBackupUri) { toast('Fais d’abord une sauvegarde'); return; }
  try { await Native.shareFile({ uri: S.settings.lastBackupUri, mime: 'application/json', title: 'Envoyer la sauvegarde' }); }
  catch (e) { toast('Envoi impossible : ' + (e.message || e)); }
}

async function doRestore(file, mode) {
  let data;
  try { data = JSON.parse(await file.text()); } catch (e) { toast('Fichier illisible'); return; }
  if (!data || data.app !== 'alarmes' || !Array.isArray(data.alarms)) { toast('Ce fichier n’est pas une sauvegarde d’Alarmes'); return; }
  const incoming = data.alarms.filter(a => a && a.id && a.schedule);
  const inCalsData = Array.isArray(data.calendars) ? data.calendars
    : data.school && Array.isArray(data.school.days) ? [Object.assign({ id: 'main' }, data.school, { name: 'Mon emploi du temps' })] : [];
  if (mode === 'replace' && !confirm(`Remplacer tes ${S.alarms.length} alarme(s) par les ${incoming.length} de la sauvegarde du ${data.exportedAt ? fmtShort(new Date(data.exportedAt)) : '?'} ?\n\nLes alarmes actuelles iront dans la corbeille.`)) return;
  S.settings.restoredAt = Date.now();
  if (mode === 'replace' && !S.broken) await toTrash(S.alarms, 'Remplacées par une restauration');
  S.broken = false;
  if (mode === 'replace') S.alarms = incoming; // avant les calendriers, qui relancent la programmation
  if (inCalsData.length) {
    if (mode === 'replace') S.cals = inCalsData;
    else for (const c of inCalsData) if (c && c.id && Array.isArray(c.days) && !calById(c.id)) S.cals.push(c);
    await saveCals();
  }
  if (data.importSkip && typeof data.importSkip === 'object') {
    for (const [k, v] of Object.entries(data.importSkip)) if (Array.isArray(v)) S.skip[k] = [...new Set([...(mode === 'replace' ? [] : S.skip[k] || []), ...v])];
    await DB.set('importSkip', S.skip);
  }
  if (Array.isArray(data.library)) {
    const have = new Set((S.library || []).map(x => x.id));
    let n = 0;
    for (const ph of data.library) if (ph && ph.id && ph.data && !have.has(ph.id)) { S.library.push(ph); n++; }
    if (n) await saveLibrary();
  }
  if (mode === 'replace') {
    S.alarms = incoming;
    if (data.settings) Object.assign(S.settings, data.settings, { restoredAt: Date.now() });
    await DB.set('settings', S.settings);
    await saveAlarms();
    toast(`${incoming.length} alarme(s) restaurée(s)`);
  } else {
    const ids = new Set(S.alarms.map(a => a.id));
    let added = 0, skipped = 0;
    for (const a of incoming) {
      if (ids.has(a.id)) { skipped++; continue; }
      S.alarms.push(a); added++;
    }
    await DB.set('settings', S.settings);
    await saveAlarms();
    toast(`${added} alarme(s) ajoutée(s)${skipped ? `, ${skipped} déjà présente(s)` : ''}`);
  }
  keepScroll(render);
}

async function renderSettings(v) {
  let st = null;
  if (Native) { try { st = await Native.status(); } catch (e) { st = null; } }
  if (S.tab !== 'settings') return;
  const row = (ok, title, sub, btn) => `<div class="perm"><span class="${ok ? 'ok' : 'ko'}">${ok ? '✓' : '!'}</span><div class="t">${title}<small>${sub}</small></div>${ok ? '' : btn}</div>`;
  v.innerHTML = `
    ${isNative ? `<h2>Fonctionnement des alarmes</h2>
    <div class="card">
      ${st ? row(st.notifications, 'Notifications', 'Indispensable pour que l’alarme s’affiche', `<button class="btn small" data-set="notif">Autoriser</button>`) +
        row(st.exact, 'Alarmes à l’heure exacte', 'Sinon Android peut retarder la sonnerie', `<button class="btn small" data-open="exact">Régler</button>`) +
        row(st.fullScreen, 'Écran plein sur téléphone verrouillé', 'Affiche la raison en grand quand ça sonne', `<button class="btn small" data-open="fullScreen">Régler</button>`) +
        row(st.overlay, 'Afficher par-dessus les autres applis', 'Ouvre l’écran d’alarme même quand tu utilises le téléphone', `<button class="btn small" data-open="overlay">Régler</button>`) +
        row(st.batteryFree, 'Pas d’économie de batterie', 'Sur realme/ColorOS, évite que l’appli soit endormie', `<button class="btn small" data-open="battery">Régler</button>`) +
        row(st.bgFree !== false, 'Activité en arrière-plan autorisée', 'Si elle est restreinte, la sonnerie peut être bloquée', `<button class="btn small" data-open="app">Régler</button>`)
        : '<p class="note">État indisponible.</p>'}
      <div class="btns"><button class="btn primary" data-set="test"><svg class="i" aria-hidden="true"><use href="#i-bell"/></svg>Tester une alarme dans 5 s</button></div>
      <p class="note">${lastSync.count} sonnerie(s) programmée(s)${lastSync.until ? `, jusqu’au ${fmtShort(lastSync.until)}` : ''}. Android avance tout seul dans ce programme, même si tu n’ouvres pas l’appli.</p>
    </div>
    <h2>Réglages realme / ColorOS à vérifier</h2>
    <div class="card">
      <div class="row"><div><b><svg class="i" aria-hidden="true"><use href="#i-shield"/></svg>Garde des alarmes</b><div class="note" style="margin:0">Petite notification permanente « Prochaine : … ». Elle empêche realme d’arrêter l’appli de force (ce qui efface toutes les alarmes). Recommandé.</div></div>
        <label class="switch"><input type="checkbox" id="setKeep" aria-label="Garde des alarmes" ${S.settings.keepAlive !== false ? 'checked' : ''}><span></span></label></div>
    </div>
    <div class="card note">
      <div><b>Indispensable pour que les alarmes ne soient pas effacées</b> quand tu balaies l’appli ou la nuit :</div>
      <div style="margin-top:6px">• <b>Démarrage automatique</b> : active-le pour Alarmes.</div>
      <div class="btns" style="margin:6px 0"><button class="btn small primary" data-open="autostart">Ouvrir la fiche de l’appli</button></div>
      <div class="note" style="margin:0 0 6px">Puis : Utilisation de la batterie › « Démarrage automatique ».</div>
      <div>• <b>Batterie</b> : Alarmes › Utilisation de la batterie › « Autoriser l’activité en arrière-plan ».</div>
      <div style="margin-top:6px">• <b>Paramètres › Batterie › Plus de paramètres</b> : désactive « Optimisation de la veille » et l’économie d’énergie intelligente.</div>
      <div style="margin-top:6px">• <b>Applis récentes</b> : touche ⋮ (ou appui long) sur la carte Alarmes › <b>Verrouiller</b> (cadenas).</div>
      <div style="margin-top:6px">• <b>Fiche de l’appli</b> : désactive « Suspendre l’activité de l’appli si inutilisée ».</div>
      <div style="margin-top:6px">• <b>Paramètres › Batterie</b> : Alarmes ne doit pas figurer dans « Gel rapide des applis », et désactive « Optimisation de la veille » si des alarmes du matin manquent.</div>
      <div style="margin-top:6px">• <b>Notifications</b> : catégorie « Alarmes » avec Bannière et Écran de verrouillage cochés.</div>
      <div style="margin-top:6px">• <b>Accès spécial</b> (Paramètres › Applis) : « Afficher par-dessus d’autres applis » et, s’il existe, « Notifications plein écran » ou « Afficher sur l’écran de verrouillage ».</div>
      <div class="btns"><button class="btn small" data-open="app">Ouvrir la fiche de l’appli</button></div>
    </div>
    <h2>Corbeille</h2>
    <div class="card"><p class="note" style="margin-top:0">Les alarmes supprimées sont gardées 30 jours (${S.trash.length} en ce moment).</p>
      <div class="btns"><button class="btn small" data-set="trash"><svg class="i" aria-hidden="true"><use href="#i-trash"/></svg>Ouvrir la corbeille</button></div></div>
    <h2>Journal des alarmes</h2>
    <div class="card"><p class="note" style="margin-top:0">Chaque étape (programmation, alarme reçue, son lancé, écran affiché, erreurs). Utile si une alarme n’a pas sonné.</p>
      <div class="btns"><button class="btn small" data-set="journal"><svg class="i" aria-hidden="true"><use href="#i-list"/></svg>Voir le journal</button></div></div>` : `<div class="card"><b>Mode navigateur</b><p class="note">Ici, les alarmes ne sonnent que si la page est ouverte. Installe l'APK Android pour de vraies alarmes, même téléphone verrouillé.</p>
      ${'Notification' in window && Notification.permission !== 'granted' ? '<div class="btns"><button class="btn small" data-set="webnotif">Autoriser les notifications</button></div>' : ''}</div>`}

    <h2>Sonnerie par défaut</h2>
    <div class="card">
      <div class="attach"><span><svg class="i" aria-hidden="true"><use href="#i-music"/></svg></span><div class="t"><b>${esc(soundName(S.settings.sound))}</b><small>utilisé par toutes les alarmes sans son propre</small></div>
        ${isNative ? '<button class="btn small" data-set="preview" aria-label="Écouter le son"><svg class="i" aria-hidden="true"><use href="#i-play"/></svg></button>' : ''}</div>
      ${isNative ? `<div class="btns" style="margin-top:0">
        <button class="btn small" data-set="sysSound">Sons du téléphone</button>
        <button class="btn small" data-set="fileSound">Fichier audio</button>
        ${S.settings.sound ? '<button class="btn small" data-set="defSound">Son d’alarme standard</button>' : ''}
      </div>` : '<p class="note">Choix du son : dans l’appli Android.</p>'}
      <div class="row">
        <div><label class="f">Durée de sonnerie</label>
          <select id="setDur" aria-label="Durée de sonnerie">${DUR_CHOICES.map(n => `<option value="${n}" ${Number(S.settings.ringMin) === n ? 'selected' : ''}>${n} min</option>`).join('')}</select></div>
        <div><label class="f">Répétitions</label>
          <select id="setRep" aria-label="Répétitions">${REP_CHOICES.map(n => `<option value="${n}" ${Number(S.settings.repeats) === n ? 'selected' : ''}>${n === 0 ? 'Aucune' : n + ' fois'}</option>`).join('')}</select></div>
      </div>
      ${fadeControlsHTML('setFade', 'setMax', Number(S.settings.fadeSec || 0), S.settings.maxVol ? '1' : '0', 'settings')}
      <p class="note">« Volume progressif » : le son démarre très bas et monte jusqu’au volume d’alarme du téléphone. « Finir au volume max » pousse ce volume au maximum le temps de la sonnerie, puis le remet comme avant.</p>
      <div class="row" style="margin-top:10px"><div><b><svg class="i" aria-hidden="true"><use href="#i-voice"/></svg>Annonce vocale</b><div class="note" style="margin:0">Le téléphone dit le titre de l’alarme pendant la sonnerie.</div></div>
        <label class="switch"><input type="checkbox" id="setSpeak" aria-label="Annonce vocale" ${S.settings.speak ? 'checked' : ''}><span></span></label></div>
      <label class="f">Intervalle (snooze et répétitions)</label>
      <select id="setSnooze" aria-label="Intervalle">${[5, 10, 15, 20, 30, 60].map(n => `<option value="${n}" ${Number(S.settings.snoozeMin) === n ? 'selected' : ''}>${n} minutes</option>`).join('')}</select>
      <p class="note">Sans réponse, l’alarme sonne pendant la durée choisie, s’arrête, puis resonne après l’intervalle, autant de fois que prévu. Chaque alarme peut avoir ses propres réglages.</p>
    </div>

    <h2>Modifier ou supprimer en groupe</h2>
    <div class="card note">Onglet Alarmes : cherche un mot, touche « Sélectionner », puis « Tout sélectionner ». Tu peux ensuite modifier, activer, désactiver ou supprimer toutes ces alarmes d’un coup.</div>

    <h2>Calendriers</h2>
    <div class="card">
      <p class="note" style="margin-top:0">Jours de travail (ton emploi du temps, celui de ton épouse…). À enregistrer <b>une fois par an</b> : ils servent aux alarmes « Seulement les jours du calendrier ».${schoolEnding() ? ' <b style="color:var(--danger)">' + esc(schoolEnding()) + '</b>' : ''}</p>
      ${S.cals.length ? S.cals.map(c => `<div class="calrow"><div><b>${esc(c.name)}</b><div class="note" style="margin:0">${esc(calSummary(c))}</div></div>
        <div class="btns" style="margin:6px 0 0">
          <button class="btn small" data-calrep="${c.id}"><svg class="i" aria-hidden="true"><use href="#i-import"/></svg>Remplacer</button>
          <button class="btn small" data-calren="${c.id}"><svg class="i" aria-hidden="true"><use href="#i-pen"/></svg>Renommer</button>
          <button class="btn small danger" data-caldel="${c.id}">Retirer</button>
        </div></div>`).join('') : '<p class="note">Aucun calendrier enregistré.</p>'}
      <div class="btns" style="margin-top:10px">
        <button class="btn small primary" data-set="schooladd"><svg class="i" aria-hidden="true"><use href="#i-plus"/></svg>Ajouter un calendrier</button>
      </div>
      <input type="file" id="schoolFile" accept=".xlsx,.xls,.ods,.csv,.ics,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" hidden>
      <p class="note">Toute date présente dans le fichier compte comme jour du calendrier (ex. l’onglet « Séances » du calendrier des classes).</p>
    </div>

    <h2>Mes photos</h2>
    <div class="card">
      <p class="note" style="margin-top:0">Photos souvent utilisées, proposées dans chaque alarme (bouton <svg class="i" aria-hidden="true"><use href="#i-photos"/></svg>). Comprises dans la sauvegarde.</p>
      <div class="photos">
        ${(S.library || []).map(ph => `<div class="ph"><img src="${ph.data}" alt=""><button class="x" data-libdel="${ph.id}"><svg class="i" aria-hidden="true"><use href="#i-close"/></svg></button></div>`).join('')}
        <button class="add" data-set="libadd">+</button>
      </div>
      <input type="file" id="libFile" accept="image/*" multiple hidden>
    </div>

    <h2>Préférences</h2>
    <div class="card">
      <label class="f">Heure par défaut d'une nouvelle alarme</label>
      ${wheelTimeHTML('setDefTime', S.settings.defaultTime)}
    </div>

    <h2>Sauvegarde</h2>
    <div class="card">
      <p class="note" style="margin-top:0">${backupStatus()}</p>
      <div class="btns" style="margin-top:0"><button class="btn primary" data-set="backup"><svg class="i" aria-hidden="true"><use href="#i-save"/></svg>Sauvegarder maintenant</button></div>
      ${isNative && S.settings.lastBackupUri ? '<div class="btns"><button class="btn small" data-set="sharebackup"><svg class="i" aria-hidden="true"><use href="#i-cloud"/></svg>Envoyer la dernière sauvegarde vers Drive</button></div>' : ''}
      <div class="btns">
        <button class="btn small" data-set="restore">Restaurer (remplace tout)</button>
        <button class="btn small" data-set="merge">Ajouter depuis une sauvegarde</button>
      </div>
      <input type="file" id="restoreFile" accept=".json,application/json,text/plain" hidden>
      <p class="note">Une sauvegarde se fait aussi toute seule chaque semaine (les 8 dernières sont gardées). Les fichiers sont dans Téléchargements › Alarmes. Envoie-le vers Drive (choisis « Drive » dans le menu de partage) pour le retrouver après un changement de téléphone. Photos et réglages compris.</p>
    </div>

    <h2>À venir</h2>
    <div class="card note">Lecture directe d’un fichier sur Drive, sans passer par le sélecteur de fichiers.</div>
    ${isNative ? `<h2>Mise à jour</h2>
    <div class="card">
      <p class="note" style="margin-top:0">Version installée : ${VERSION}${S.build ? ' (build ' + S.build + ')' : ''}.
        ${S.update ? `<b>Version ${esc(S.update.version)} disponible.</b>` : S.lastUpdateCheck ? 'À jour (vérifié ' + relDay(new Date(S.lastUpdateCheck)) + ' à ' + fmtTime(new Date(S.lastUpdateCheck)) + ').' : ''}</p>
      <div class="btns" style="margin-top:0">
        ${S.update ? '<button class="btn primary" data-set="doupdate"><svg class="i" aria-hidden="true"><use href="#i-up"/></svg>Mettre à jour</button>' : ''}
        <button class="btn${S.update ? '' : ' primary'}" data-set="checkupdate">Rechercher une mise à jour</button>
      </div>
      <p class="note">La recherche se fait toute seule à l’ouverture et au retour dans l’appli. La mise à jour s’applique sans rien réinstaller et garde tes alarmes.</p>
    </div>` : ''}
    <p class="note" style="text-align:center;margin-top:20px">Alarmes v${VERSION} · ${S.alarms.length} alarme(s)</p>`;
}

function bindSettings() {
  const v = $('#view');
  v.addEventListener('click', async e => {
    if (S.tab !== 'settings') return;
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.open && Native) { await Native.openSettings({ which: b.dataset.open }); return; }
    if (b.dataset.set === 'notif' && Native) { await Native.requestNotifications(); render(); return; }
    if (b.dataset.set === 'bulkdel') {
      const m = bulkMatches();
      if (!m.length) return;
      if (!confirm(`Supprimer définitivement ${m.length} alarme(s) contenant « ${S.bulkWord.trim()} » ?`)) return;
      const ids = new Set(m.map(a => a.id));
      S.alarms = S.alarms.filter(a => !ids.has(a.id));
      await saveAlarms();
      S.bulkWord = '';
      render();
      toast(`${ids.size} alarme(s) supprimée(s)`);
      return;
    }
    if (b.dataset.set === 'sysSound' || b.dataset.set === 'fileSound') {
      const snd = await pickSound(b.dataset.set === 'fileSound' ? 'file' : 'system', S.settings.sound);
      if (snd) { S.settings.sound = snd; await saveSettings(); keepScroll(render); toast('Son par défaut : ' + snd.name); }
      return;
    }
    if (b.dataset.set === 'defSound') { S.settings.sound = null; await saveSettings(); keepScroll(render); return; }
    if (b.dataset.set === 'preview') { togglePreview(S.settings.sound); return; }
    if (b.dataset.set === 'test' && Native) {
      const er = effRing({});
      await Native.test({ seconds: 5, soundUri: er.sound ? er.sound.uri : '', durationMin: er.durationMin, repeats: 0, fadeSec: er.fadeSec, maxVol: er.maxVol });
      toast('Sonnerie dans 5 secondes… verrouille le téléphone pour voir l’écran plein.');
      return;
    }
    if (b.dataset.set === 'webnotif') { await Notification.requestPermission(); render(); }
    if (b.dataset.set === 'backup') { await doBackup(); return; }
    if (b.dataset.set === 'sharebackup') { await shareBackup(); return; }
    if (b.dataset.set === 'checkupdate') { toast('Recherche d’une mise à jour…'); const u = await checkUpdate(true); updateBanner(); keepScroll(render); if (!S.checkFailed) toast(u ? `Version ${u.version} disponible` : `Tu as la dernière version (${VERSION})`); return; }
    if (b.dataset.set === 'doupdate') { installUpdate(); return; }
    if (b.dataset.set === 'journal') { openJournal(); return; }
    if (b.dataset.set === 'trash') { openTrash(); return; }
    if (b.dataset.set === 'schooladd' || b.dataset.calrep) { S.calReplace = b.dataset.calrep || null; const i = $('#schoolFile'); i.value = ''; i.click(); return; }
    if (b.dataset.calren) {
      const c = calById(b.dataset.calren); const n = (prompt('Nouveau nom :', c.name) || '').trim();
      if (n) { c.name = n; await saveCals(); keepScroll(render); }
      return;
    }
    if (b.dataset.caldel) {
      const c = calById(b.dataset.caldel);
      const users = S.alarms.filter(a => a.schedule.type === 'weekly' && a.schedule.schoolOnly && calIdsOf(a.schedule).includes(c.id)).length;
      if (!confirm(`Retirer « ${c.name} » ?${users ? ` ${users} alarme(s) l’utilisent.` : ''}`)) return;
      S.cals = S.cals.filter(x => x.id !== c.id);
      for (const a of S.alarms) if (a.schedule.calIds) a.schedule.calIds = a.schedule.calIds.filter(x => x !== c.id);
      await DB.set('alarms', S.alarms); await saveCals(); keepScroll(render); return;
    }
    if (b.dataset.set === 'libadd') { const i = $('#libFile'); i.value = ''; i.click(); return; }
    if (b.dataset.libdel) {
      if (!confirm('Retirer cette photo de « Mes photos » ? (Les alarmes qui l’utilisent la gardent.)')) return;
      S.library = S.library.filter(x => x.id !== b.dataset.libdel); await saveLibrary(); keepScroll(render); return;
    }
    if (b.dataset.set === 'restore' || b.dataset.set === 'merge') {
      S.restoreMode = b.dataset.set === 'restore' ? 'replace' : 'merge';
      const inp = $('#restoreFile'); inp.value = ''; inp.click();
      return;
    }
  });
  v.addEventListener('change', async e => {
    if (S.tab !== 'settings') return;
    if (e.target.id === 'setSnooze') { S.settings.snoozeMin = Number(e.target.value); await saveSettings(); toast('Snooze : ' + e.target.value + ' min'); }
    if (e.target.id === 'setDefTime') { S.settings.defaultTime = e.target.value || '07:30'; await saveSettings(); }
    if (e.target.id === 'schoolFile' && e.target.files[0]) { await importCalFile(e.target.files[0], S.calReplace); S.calReplace = null; keepScroll(render); return; }
    if (e.target.id === 'libFile') {
      let n = 0;
      for (const f of e.target.files) { try { S.library.push({ id: uid(), data: await compressImage(f), addedAt: Date.now() }); n++; } catch (err) { toast('Photo illisible'); } }
      await saveLibrary(); keepScroll(render); if (n) toast(`${n} photo(s) ajoutée(s) à Mes photos`);
      return;
    }
    if (e.target.id === 'restoreFile' && e.target.files[0]) { await doRestore(e.target.files[0], S.restoreMode || 'merge'); return; }
    if (e.target.id === 'setDur') { S.settings.ringMin = Number(e.target.value); await saveSettings(); toast('Durée : ' + e.target.value + ' min'); }
    if (e.target.id === 'setKeep') {
      S.settings.keepAlive = e.target.checked; await saveSettings();
      try { await Native.keepAlive({ on: S.settings.keepAlive }); } catch (err) { /* ignore */ }
      toast(S.settings.keepAlive ? 'Garde activée : notification « Prochaine… » affichée' : 'Garde désactivée', 3500);
    }
    if (e.target.id === 'setSpeak') { S.settings.speak = e.target.checked; await saveSettings(); toast('Annonce vocale : ' + (S.settings.speak ? 'activée' : 'désactivée')); }
    if (e.target.id === 'setFade') { S.settings.fadeSec = Number(e.target.value); await saveSettings(); toast('Volume progressif : ' + fadeLabel(e.target.value).toLowerCase()); }
    if (e.target.id === 'setMax') { S.settings.maxVol = e.target.value === '1'; await saveSettings(); toast('Finir au volume max : ' + (S.settings.maxVol ? 'oui' : 'non')); }
    if (e.target.id === 'setRep') { S.settings.repeats = Number(e.target.value); await saveSettings(); toast('Répétitions : ' + repLabel(Number(e.target.value))); }
  });
  v.addEventListener('input', e => {
    if (S.tab !== 'settings' || e.target.id !== 'bulkWord') return;
    S.bulkWord = e.target.value;
    $('#bulkRes').innerHTML = bulkResultHTML();
  });
}

/* ---------- Liaisons générales ---------- */
function bindMain() {
  $$('.tabs button').forEach(b => b.addEventListener('click', () => go(b.dataset.tab)));
  $('#fab').addEventListener('click', () => openEditor(null, S.tab === 'calendar' ? S.calSel : null));
  const v = $('#view');
  // Appui long = sélection ; glisser vers la gauche = suppression
  let press = null, suppressClick = false;
  const inCards = () => S.tab === 'list' || S.tab === 'calendar';
  const noClick = () => { suppressClick = true; setTimeout(() => { suppressClick = false; }, 450); };
  const resetCard = c => { c.style.transition = 'transform .18s ease'; c.style.transform = ''; setTimeout(() => { c.style.transition = ''; c.classList.remove('swiping'); }, 200); };
  v.addEventListener('touchstart', e => {
    if (!inCards() || e.touches.length !== 1) { press = null; return; }
    const card = e.target.closest('.alarm');
    if (!card || e.target.closest('[data-stop]')) { press = null; return; }
    const t = e.touches[0];
    const id = card.dataset.open || card.dataset.pick;
    press = { card, id, x: t.clientX, y: t.clientY, dx: 0, swiping: false, long: false };
    press.timer = setTimeout(() => {
      if (!press || press.swiping) return;
      press.long = true;
      if (navigator.vibrate) navigator.vibrate(30);
      startSelectionWith(id);
    }, 550);
  }, { passive: true });
  v.addEventListener('touchmove', e => {
    if (!press) return;
    const t = e.touches[0];
    const dx = t.clientX - press.x, dy = t.clientY - press.y;
    if (!press.swiping) {
      if (Math.abs(dx) > 10 || Math.abs(dy) > 10) clearTimeout(press.timer);
      if (S.selMode || press.long) return;
      if (Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) { press = null; return; }
      if (dx > -14) return;
      press.swiping = true;
      press.card.classList.add('swiping');
    }
    press.dx = Math.min(0, dx);
    press.card.style.transform = `translateX(${press.dx}px)`;
  }, { passive: true });
  const endPress = () => {
    if (!press) return;
    clearTimeout(press.timer);
    const p = press; press = null;
    if (p.long) { noClick(); return; }
    if (!p.swiping) return;
    noClick();
    const w = p.card.offsetWidth;
    if (p.dx < -Math.min(130, w * 0.35)) {
      p.card.style.transition = 'transform .18s ease, opacity .18s ease';
      p.card.style.transform = `translateX(${-w}px)`;
      p.card.style.opacity = '0';
      setTimeout(() => deleteWithUndo(p.id), 180);
    } else resetCard(p.card);
  };
  v.addEventListener('touchend', endPress);
  v.addEventListener('touchcancel', () => { if (press) { clearTimeout(press.timer); if (press.swiping) resetCard(press.card); press = null; } });
  v.addEventListener('contextmenu', e => {
    const card = e.target.closest('.alarm');
    if (!card || !inCards()) return;
    e.preventDefault();
    if (!S.selMode || !S.sel.has(card.dataset.open || card.dataset.pick)) startSelectionWith(card.dataset.open || card.dataset.pick);
    noClick();
  });

  v.addEventListener('input', e => {
    if (e.target.id !== 'listSearch') return;
    S.search = e.target.value;
    renderListBody();
  });
  v.addEventListener('click', async e => {
    if (suppressClick) { e.preventDefault(); e.stopPropagation(); return; }
    const hb = e.target.closest('[data-health]');
    if (hb) {
      const k = hb.dataset.health;
      if (k === 'journal') { openJournal(); return; }
      await dismissMissed();
      if (k === 'settings') { go('settings'); setTimeout(() => { const el = $('[data-open="autostart"]'); if (el) el.scrollIntoView({ block: 'center' }); }, 400); }
      else refreshView();
      return;
    }
    if (e.target.closest('[data-goschool]')) { go('settings'); setTimeout(() => { const el = $('[data-set="schooladd"]'); if (el) el.scrollIntoView({ block: 'center' }); }, 300); return; }
    if (e.target.closest('[data-gobackup]')) { go('settings'); setTimeout(() => { const el = $('[data-set="backup"]'); if (el) el.scrollIntoView({ block: 'center' }); }, 300); return; }
    const sb = e.target.closest('[data-sel]');
    if (sb && (S.tab === 'list' || S.tab === 'calendar')) {
      const act = sb.dataset.sel;
      if (act === 'toggle') { S.selMode = !S.selMode; if (!S.selMode) S.sel.clear(); }
      if (act === 'all') S.visibleIds.forEach(id => S.sel.add(id));
      if (act === 'none') S.sel.clear();
      refreshView();
      return;
    }
    const pk = e.target.closest('[data-pick]');
    if (pk && S.selMode) {
      const id = pk.dataset.pick;
      S.sel.has(id) ? S.sel.delete(id) : S.sel.add(id);
      pk.classList.toggle('picked', S.sel.has(id));
      $('.selbox', pk).textContent = S.sel.has(id) ? '✓' : '';
      updateSelBar();
      return;
    }
    const tg = e.target.closest('[data-toggle]');
    if (tg) {
      e.stopPropagation();
      const a = S.alarms.find(x => x.id === tg.dataset.toggle);
      if (a && !tg.checked && a.schedule.type !== 'dates' && nextOcc(a)) {
        // alarme récurrente : demander s'il faut sauter un seul jour ou tout couper
        tg.checked = true;
        openToggleChoice(a);
        return;
      }
      if (a) {
        a.enabled = tg.checked; a.updatedAt = Date.now(); await saveAlarms();
        logAction(`${a.enabled ? 'activée' : 'DÉSACTIVÉE'} (interrupteur) ${descA(a)}`);
        const n = a.enabled ? nextOcc(a) : null;
        toast(a.enabled ? (n ? `Activée · ${relDay(n)} ${fmtTime(n)}` : 'Activée (aucune date à venir)') : 'Désactivée');
        refreshView();
      }
      return;
    }
    if (e.target.closest('[data-stop]')) return;
    if (e.target.closest('[data-cmdopen]')) { openCommand(); return; }
    const pz = e.target.closest('[data-pause]');
    if (pz) {
      if (pz.dataset.pause === 'stop') { stopPause(); logAction('pause arrêtée'); await saveSettings(); render(); toast('Pause arrêtée : les alarmes sonnent à nouveau'); }
      else openPause();
      return;
    }
    if (e.target.closest('[data-gohealth]')) { go('settings'); return; }
    const gs = e.target.closest('[data-grpsel]');
    if (gs) { S.selMode = true; S.sel.clear(); gs.dataset.grpsel.split(',').forEach(id => S.sel.add(id)); refreshView(); return; }
    const gr = e.target.closest('[data-grp]');
    if (gr) { const k = gr.dataset.grp; S.openGroups.has(k) ? S.openGroups.delete(k) : S.openGroups.add(k); refreshView(); return; }
    const f = e.target.closest('[data-filter]');
    if (f) { S.listFilter = f.dataset.filter; renderListBody(); return; }
    if (S.tab === 'calendar') {
      const c = e.target.closest('[data-cal]');
      if (c) { S.calMonth = new Date(S.calMonth.getFullYear(), S.calMonth.getMonth() + Number(c.dataset.cal), 1); render(); return; }
      const d = e.target.closest('[data-day]');
      if (d) { S.calSel = d.dataset.day; const dd = parseYmd(S.calSel); if (dd.getMonth() !== S.calMonth.getMonth()) S.calMonth = new Date(dd.getFullYear(), dd.getMonth(), 1); keepScroll(render); return; }
    }
    const o = e.target.closest('[data-open]');
    if (o && (S.tab === 'list' || S.tab === 'calendar')) openDetail(o.dataset.open);
  });
}

async function handleOpenAlarm(id) {
  if (!id) return;
  openDetail(id);
}

/* Marges système : si Android a déjà réservé la place des barres (WebView plus petite que l'écran),
   on n'ajoute pas une seconde marge en haut et en bas. */
function fitInsets() {
  if (!isNative) return;
  const ae = document.activeElement;
  if (ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName)) return; // clavier ouvert : on ne touche à rien
  const padded = (screen.height - window.innerHeight) > 30;
  document.documentElement.classList.toggle('noinset', padded);
}

/** La base de l'appli est illisible ou vide alors qu'il y avait des alarmes : on n'efface rien côté Android. */
function showBroken(err) {
  S.broken = true; S.alarms = [];
  if (Native) Native.addLog({ msg: 'ERREUR : base des alarmes illisible (' + (err && err.message || err) + ') · les sonneries déjà confiées à Android sont gardées' }).catch(() => {});
  $('#fab').hidden = true; $('.tabs').hidden = true;
  $('#view').innerHTML = `<div class="card banner danger"><b>Tes alarmes n’ont pas pu être lues</b>
      <div class="note">Rien n’a été effacé : les sonneries déjà programmées dans Android continuent. Réessaie d’abord. Si rien ne change, restaure ta dernière sauvegarde (Téléchargements › Alarmes).</div>
      <div class="btns"><button class="btn primary" id="brRetry">Réessayer</button><button class="btn" id="brRestore">Restaurer une sauvegarde</button></div>
      <input type="file" id="brFile" accept=".json,application/json,text/plain" hidden>
      <p class="note">Détail : ${esc(err && err.message || err)}</p></div>`;
  $('#brRetry').onclick = () => location.reload();
  $('#brRestore').onclick = () => $('#brFile').click();
  $('#brFile').onchange = async e => {
    if (!e.target.files[0]) return;
    S.timers = S.timers || []; S.library = S.library || []; S.skip = S.skip || {}; S.trash = S.trash || []; S.cals = Array.isArray(S.cals) ? S.cals : [];
    try { await doRestore(e.target.files[0], 'replace'); if (!S.broken) location.reload(); } catch (x) { toast('Restauration impossible : ' + (x.message || x), 5000); }
  };
}

async function start() {
  fitInsets();
  window.addEventListener('resize', fitInsets);
  window.addEventListener('orientationchange', () => setTimeout(fitInsets, 300));
  try { await loadAll(); } catch (e) { showBroken(e); return; }
  keepCount(S.alarms.length);
  bindMain(); bindSheet(); bindImport(); bindSettings(); bindTimers();
  if (!isNative) {
    const b = $('#modeBadge'); b.hidden = false; b.textContent = 'navigateur';
  }
  go('list');
  // d'abord la vérification (avant toute modification des alarmes), puis la reprogrammation, le reste ensuite
  try { await checkHealth('Appli ouverte'); } catch (e) { /* ignore */ }
  await syncNative();
  if ((S.missed && S.missed.length) || S.lost) render();
  try { if (await syncEvents()) { render(); await syncNative(); } } catch (e) { /* ignore */ }
  S.lastUpdateCheck = Number(S.settings.lastUpdateCheck || 0) || null;
  if (Native) { setTimeout(() => autoUpdate(true), 4000); setTimeout(() => autoBackup(false), 6000); addEventListener('online', () => autoUpdate(false)); }
  if (Native) {
    try {
      const st = await Native.status();
      S.sys = st;
      if (!st.notifications) await Native.requestNotifications();
    } catch (e) { /* ignore */ }
    try { await Native.keepAlive({ on: S.settings.keepAlive !== false }); } catch (e) { /* ancienne version native */ }
    updateToday();
    syncBackup();
    try { const r = await Native.getLaunchAlarm(); if (r && r.alarmId) handleOpenAlarm(r.alarmId); } catch (e) { /* ignore */ }
    Native.addListener('openAlarm', r => handleOpenAlarm(r.alarmId));
    document.addEventListener('visibilitychange', async () => {
      if (document.hidden) return;
      touched = false; setTimeout(() => autoUpdate(false), 1500);
      try { await checkHealth(); } catch (e) { /* ignore */ }
      try { await syncEvents(); } catch (e) { /* ignore */ }
      await syncNative();
      try { S.sys = await Native.status(); } catch (e) { /* ignore */ }
      syncBackup();
      if (S.tab !== 'import' && $('#sheet').hidden) refreshView();
    });
  } else {
    setInterval(webTick, 15000);
    webTick();
  }
  setInterval(updateToday, 30000);
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if ($('#sheet').hidden) render(); });
  // Retour Android : ferme la feuille ouverte au lieu de quitter
  const reopen = () => { try { history.pushState({ sheet: 1 }, ''); } catch (e) { /* ignore */ } };
  window.addEventListener('popstate', () => {
    if ($('#sheet').hidden) return;
    const pk = ['#photoPicker', '#picker'].map(x => $(x)).find(x => x && !x.hidden);
    if (pk) { pk.hidden = true; reopen(); return; }
    if (CF) { CF = null; renderEditor(); reopen(); return; }
    if (ED && !leaveEditor()) { reopen(); return; }
    $('#sheet').onclick = null;
    closeSheet(true);
  });
  if (Native) try {
    AppPlugin.addListener('backButton', () => {
      const q = $('#quick');
      if (q && !q.hidden) q.hidden = true;
      else if (!$('#sheet').hidden) history.back();
      else if (S.selMode) { S.selMode = false; S.sel.clear(); refreshView(); }
      else if (S.tab !== 'list') go('list');
      else AppPlugin.minimizeApp();
    });
  } catch (e) { /* ancien APK */ }
}

start();
