export const SCHEMA = 5;
export const WEEK_DAYS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];

export const defaultProfile = {
  name: 'Ernesto',
  age: 18,
  height: 1.83,
  weight: 93,
  phase: 'Volumen limpio (hipertrofia)',
  split: 'Torso - Pierna + Abdomen',
  studyFocus: 'Inglés y programación'
};

export const defaultGoals = {
  calories: 3150,
  protein: 185,
  carbs: 420,
  fat: 80,
  fiber: 30,
  water: 3.0
};

export const defaultFavorites = [
  { id: 'fav1', name: '4 Huevos revueltos con salchicha', portion: '1 plato', calories: 460, protein: 30, carbs: 4, fat: 35, fiber: 1 },
  { id: 'fav2', name: 'Frijoles refritos Isadora (1/2 bolsa)', portion: '215 g', calories: 230, protein: 13, carbs: 36, fat: 4, fiber: 8 },
  { id: 'fav3', name: 'Proteína Whey + Leche', portion: '1 vaso', calories: 270, protein: 34, carbs: 18, fat: 6, fiber: 0 }
];

export const defaultWeeklyRoutine = {
  "Lunes": [
    { id: "m1", name: "Press plano con barra", weight: 40, reps: "10-12", sets: 4, notes: "", lastUpdated: Date.now() - 20 * 24 * 3600 * 1000 },
    { id: "m2", name: "Press militar con mancuernas", weight: 12.5, reps: "10-12", sets: 4, notes: "", lastUpdated: Date.now() - 18 * 24 * 3600 * 1000 }
  ],
  "Martes": [
    { id: "t1", name: "Sentadilla libre / Prensa (+ Abdomen)", weight: 60, reps: "10-12", sets: 4, notes: "", lastUpdated: Date.now() - 25 * 24 * 3600 * 1000 },
    { id: "t2", name: "Curl femoral tumbado", weight: 30, reps: "12", sets: 4, notes: "", lastUpdated: Date.now() - 5 * 24 * 3600 * 1000 }
  ],
  "Miércoles": [{ id: "w1", name: "Descanso / Recuperación", weight: 0, reps: "-", sets: 0, notes: "", lastUpdated: Date.now() }],
  "Jueves": [{ id: "j1", name: "Press inclinado", weight: 35, reps: "10-12", sets: 4, notes: "", lastUpdated: Date.now() - 4 * 24 * 3600 * 1000 }],
  "Viernes": [{ id: "v1", name: "Peso muerto rumano (+ Abdomen)", weight: 50, reps: "10-12", sets: 4, notes: "", lastUpdated: Date.now() - 2 * 24 * 3600 * 1000 }],
  "Sábado": [{ id: "s1", name: "Descanso / Activo", weight: 0, reps: "-", sets: 0, notes: "", lastUpdated: Date.now() }],
  "Domingo": [{ id: "d1", name: "Descanso total", weight: 0, reps: "-", sets: 0, notes: "", lastUpdated: Date.now() }]
};

export const defaultJapaneseCards = [
  { id: 'jp1', num: '01', front: 'Pronombres Personales', frontSub: 'Traduce: Yo, Tú, Él, Ella, Eso, Nosotros, Ellos.', back: '• Yo: <b>I</b> | Tú: <b>You</b><br>• Él: <b>He</b> | Ella: <b>She</b><br>• Eso: <b>It</b> | Nosotros: <b>We</b><br>• Ellos: <b>They</b>', tag: 'Pronombres', interval: 0, ease: 2.5, reps: 0, nextReview: 0 },
  { id: 'jp2', num: '02', front: 'Artículos: A vs. AN', frontSub: '¿Cuándo se usa "A" y cuándo "AN"?', back: '• <b>A</b>: Antes de sonido de consonante (a book).<br>• <b>AN</b>: Antes de sonido de vocal (an apple).', tag: 'Artículos', interval: 0, ease: 2.5, reps: 0, nextReview: 0 },
  { id: 'jp3', num: '03', front: 'Demostrativos', frontSub: '¿Qué significan This, That, These, Those?', back: '• <b>This</b>: Este/a (Cerca, 1)<br>• <b>That</b>: Ese/a (Lejos, 1)<br>• <b>These</b>: Estos/as (Cerca, 2+)<br>• <b>Those</b>: Esos/as (Lejos, 2+)', tag: 'Demostrativos', interval: 0, ease: 2.5, reps: 0, nextReview: 0 },
  { id: 'jp4', num: '04', front: 'Make vs Do', frontSub: '¿Cuándo se usa Make y cuándo Do?', back: '• <b>Make</b>: Para crear o producir algo.<br>• <b>Do</b>: Para tareas o acciones generales.', tag: 'Verbos', interval: 0, ease: 2.5, reps: 0, nextReview: 0 }
];

export const HAB_SEED = [
  { id: 'h1', type: 'daily', text: 'Levantarme temprano', completed: false },
  { id: 'h2', type: 'daily', text: 'Entrenar Gym (Torso/Pierna + Abdomen)', completed: false },
  { id: 'h3', type: 'daily', text: 'Estudiar inglés diario (Tango-Cho)', completed: false },
  { id: 'h4', type: 'habit', text: 'Tomar 3.0L de agua limpia', completed: false }
];

export const BACKUP_KEYS = [
  'nutriai_profile', 'nutriai_goals', 'nutriai_logs', 'nutriai_favorites',
  'nutriai_weekly_routine', 'nutriai_gym_history', 'nutriai_hab_local',
  'nutriai_hab_visuals', 'nutriai_weight', 'nutriai_settings', 'nutriai_jp_cards',
  'nutriai_cmd_tasks', 'nutriai_cmd_strategy', 'nutriai_cmd_brief',
  'nutriai_weekly_ai', 'nutriai_trainer_history'
];

let storageWarned = false;
let onQuotaWarning = null;

export function setQuotaWarningHandler(fn) {
  onQuotaWarning = fn;
}

export function safeSetItem(key, value) {
  try {
    localStorage.setItem(key, value);
    storageWarned = false;
    return true;
  } catch (err) {
    if (!storageWarned) {
      storageWarned = true;
      if (onQuotaWarning) onQuotaWarning('⚠️ Memoria llena en el navegador: descarga un respaldo y libera espacio.');
    }
    return false;
  }
}

export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

export function safeRichText(value) {
  return esc(value)
    .replace(/&lt;(\/?)(b|i|u|strong|em)&gt;/gi, '<$1$2>')
    .replace(/&lt;br\s*\/?&gt;/gi, '<br>');
}

export function safeParse(raw, fb) {
  if (!raw) return fb;
  try {
    const clean = typeof raw === 'string' ? raw.replace(/```json|```/gi, '').trim() : raw;
    const v = JSON.parse(clean);
    return (v === null || v === undefined) ? fb : v;
  } catch (e) {
    return fb;
  }
}

export function localDateKey(d = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function shiftDateKey(key, days) {
  const d = new Date(key + 'T12:00:00');
  d.setDate(d.getDate() + days);
  return localDateKey(d);
}

export function todayName() {
  return WEEK_DAYS[(new Date().getDay() + 6) % 7];
}

// === Perfil, Metas, Logs y Rutina ===
export function getProfile() {
  const p = { ...defaultProfile, ...safeParse(localStorage.getItem('nutriai_profile'), {}) };
  p.age = Math.max(10, Math.min(100, Number(p.age) || defaultProfile.age));
  p.height = Math.max(1.0, Math.min(2.5, Number(p.height) || defaultProfile.height));
  p.weight = Math.max(30, Math.min(300, Number(p.weight) || defaultProfile.weight));
  return p;
}

export function saveProfile(p) {
  safeSetItem('nutriai_profile', JSON.stringify(p));
}

export function getGoals() {
  const g = { ...defaultGoals, ...safeParse(localStorage.getItem('nutriai_goals'), {}) };
  Object.keys(defaultGoals).forEach((k) => {
    g[k] = Number(g[k]);
    if (!(g[k] > 0)) g[k] = defaultGoals[k];
  });
  return g;
}

export function getLogs() { return safeParse(localStorage.getItem('nutriai_logs'), {}); }
export function saveLogs(logs) { safeSetItem('nutriai_logs', JSON.stringify(logs)); }
export function getFavorites() { return safeParse(localStorage.getItem('nutriai_favorites'), defaultFavorites); }
export function getWeightLog() { return safeParse(localStorage.getItem('nutriai_weight'), {}); }
export function saveWeightLog(w) { safeSetItem('nutriai_weight', JSON.stringify(w)); }

export function getRoutine() {
  let r = safeParse(localStorage.getItem('nutriai_weekly_routine'), defaultWeeklyRoutine);
  if (!r || typeof r !== 'object' || Array.isArray(r)) r = defaultWeeklyRoutine;
  let fixed = false;
  WEEK_DAYS.forEach((d) => {
    if (!Array.isArray(r[d])) { r[d] = []; return; }
    const seen = new Set();
    r[d].forEach((e, i) => {
      if (!e.id || seen.has(e.id)) {
        e.id = 'ex_' + d.slice(0, 3).toLowerCase() + '_' + i + '_' + Math.random().toString(36).slice(2, 6);
        fixed = true;
      }
      seen.add(e.id);
    });
  });
  if (fixed) safeSetItem('nutriai_weekly_routine', JSON.stringify(r));
  return r;
}

// === Historial real de Gym + 1RM estimado ===
export function getGymHistory() {
  const h = safeParse(localStorage.getItem('nutriai_gym_history'), []);
  return Array.isArray(h) ? h : [];
}

export function saveGymHistory(list) {
  safeSetItem('nutriai_gym_history', JSON.stringify((list || []).slice(-400)));
}

export function calcE1RM(weight, repsStr) {
  const w = Number(weight) || 0;
  if (w <= 0) return 0;
  const nums = String(repsStr || '').match(/\d+/g);
  const r = nums ? Number(nums[nums.length - 1]) : 1;
  if (r <= 1) return Math.round(w * 10) / 10;
  return Math.round(w * (1 + r / 30) * 10) / 10;
}

// === IndexedDB para imágenes pesadas de ejercicios (evita llenar localStorage) ===
const IDB_NAME = 'nutriai_media_db';
const IDB_STORE = 'exercise_images';

function openMediaDB() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) { reject(new Error('IndexedDB no soportado')); return; }
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function exCacheKey(name) {
  return String(name || '').trim().toLowerCase().replace(/\s+/g, '_').slice(0, 60);
}

export async function idbGetExImage(name) {
  const key = exCacheKey(name);
  if (!key) return null;
  try {
    const db = await openMediaDB();
    return await new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
  } catch (e) {
    return null;
  }
}

export async function idbSetExImage(name, obj) {
  const key = exCacheKey(name);
  if (!key) return false;
  try {
    const db = await openMediaDB();
    return await new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put({ ...obj, key, ts: Date.now() });
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    });
  } catch (e) {
    return false;
  }
}

// Limpia imágenes viejas que pudieran haber quedado en localStorage de v3.3
export function migrateLegacyExImages() {
  try {
    const legacyKeys = Object.keys(localStorage).filter((k) => k.startsWith('nutriai_eximg_'));
    legacyKeys.forEach((k) => {
      const data = safeParse(localStorage.getItem(k), null);
      if (data) {
        const cleanName = k.replace('nutriai_eximg_', '').replace(/_/g, ' ');
        idbSetExImage(cleanName, data).finally(() => localStorage.removeItem(k));
      } else {
        localStorage.removeItem(k);
      }
    });
  } catch (e) {}
}

// === Almacenamiento centralizado de Tarjeteros (Tango-Cho) y Temas ===
export const JP_CARDS_KEY = 'nutriai_jp_cards';
export const JP_TOPICS_KEY = 'nutriai_jp_user_topics';
export const JP_BACKUP_META_KEY = 'nutriai_last_backup_ts';

export function normalizeSrsCard(c, idx = 0) {
  return {
    id: c.id || ('jp_' + idx),
    num: c.num || String(idx + 1).padStart(2, '0'),
    front: String(c.front || ''),
    frontSub: String(c.frontSub || ''),
    back: String(c.back || ''),
    tag: String(c.tag || 'Vocabulario'),
    interval: Number(c.interval) || 0,
    ease: Number(c.ease) || 2.5,
    reps: Number(c.reps) || 0,
    nextReview: Number(c.nextReview) || 0
  };
}

export function loadJapaneseCards() {
  const raw = localStorage.getItem(JP_CARDS_KEY);
  if (!raw) {
    safeSetItem(JP_CARDS_KEY, JSON.stringify(defaultJapaneseCards));
    return defaultJapaneseCards.map((c, i) => normalizeSrsCard(c, i));
  }
  const parsed = safeParse(raw, defaultJapaneseCards);
  return (Array.isArray(parsed) ? parsed : defaultJapaneseCards).map((c, i) => normalizeSrsCard(c, i));
}

export function saveJapaneseCards(list) {
  const clean = (Array.isArray(list) ? list : []).map((c, i) => normalizeSrsCard(c, i));
  safeSetItem(JP_CARDS_KEY, JSON.stringify(clean));
  return clean;
}

export function loadUserJpTopics() {
  const raw = safeParse(localStorage.getItem(JP_TOPICS_KEY), []);
  return Array.isArray(raw) ? [...new Set(raw.map((t) => String(t || '').trim()).filter(Boolean))] : [];
}

export function saveUserJpTopics(list) {
  const clean = [...new Set((Array.isArray(list) ? list : []).map((t) => String(t || '').trim()).filter(Boolean))];
  safeSetItem(JP_TOPICS_KEY, JSON.stringify(clean));
  return clean;
}

export function getLastBackupTs() {
  return Number(localStorage.getItem(JP_BACKUP_META_KEY)) || 0;
}

export function recordBackupTs(ts = Date.now()) {
  safeSetItem(JP_BACKUP_META_KEY, String(ts));
}
