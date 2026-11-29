import {
  SCHEMA, WEEK_DAYS, HAB_SEED, BACKUP_KEYS, defaultJapaneseCards,
  safeSetItem, esc, safeRichText, safeParse, localDateKey, shiftDateKey, todayName,
  setQuotaWarningHandler, getProfile, saveProfile, getGoals, getLogs, saveLogs,
  getFavorites, getWeightLog, saveWeightLog, getRoutine,
  getGymHistory, saveGymHistory, calcE1RM,
  idbGetExImage, idbSetExImage, migrateLegacyExImages,
  normalizeSrsCard, loadJapaneseCards, saveJapaneseCards,
  loadUserJpTopics, saveUserJpTopics, getLastBackupTs, recordBackupTs
} from './storage.js';
import {
  getApiKey, getGeminiModel, setGeminiModel,
  isFreeOnlyMode, setFreeOnlyMode,
  profilePromptContext, geminiCall, parseAIJson
} from './ai.js';
import { drawHabiticaPixelAvatar } from './avatar.js';

const $ = (id) => document.getElementById(id);
function bindClick(id, fn) { const el = $(id); if (el) el.addEventListener('click', fn); }
function bindEvent(id, evt, fn) { const el = $(id); if (el) el.addEventListener(evt, fn); }

let currentDate = localDateKey();
let editingMealId = null;

function inferMealTypeByHour(ts = Date.now()) {
  const d = new Date(Number(ts) || Date.now());
  const h = d.getHours();
  if (h >= 5 && h < 12) return 'Desayuno';
  if (h >= 12 && h < 17) return 'Comida';
  if (h >= 17 && h < 20) return 'Snack';
  return 'Cena';
}

function formatMealTime(ts) {
  if (!ts) return '';
  const d = new Date(Number(ts));
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });
}
let selectedRoutineDay = todayName();
let selectedHabSubTab = 'dailys';
let uploadedImages = []; // [{ base64, mime, dataUrl }]
let trainerAttachmentBase64 = null;
let trainerAttachmentMime = null;
let trainerAttachmentName = null;
let trainerAttachmentText = null;
let showTrainerHistory = true;
let showHabInventoryState = false;
let habiticaCacheTasks = [];
let localHabiticaTasks = safeParse(localStorage.getItem('nutriai_hab_local'), HAB_SEED);
let restTimerInterval = null;
let restTimerSeconds = 0;
let jpDeckIndex = 0;
let jpCardFlipped = false;
let jpSelectedTopic = '__ALL__';
let jpEditingId = null;
let activeProgressChart = 'kcal';
let scanStream = null;
let scanTimer = null;
let html5QrInstance = null;
let toastTimer = null;
let pendingIngredients = [];
const openMealIds = new Set();

// === TOAST & VIBRACIÓN ===
function showToast(msg, actionLabel, onAction) {
  const box = $('toast'), txt = $('toastMsg'), btn = $('toastAction');
  if (!box || !txt || !btn) return;
  txt.textContent = msg;
  box.classList.remove('hidden');
  if (actionLabel && onAction) {
    btn.textContent = actionLabel;
    btn.classList.remove('hidden');
    btn.onclick = () => { try { onAction(); } finally { box.classList.add('hidden'); } };
  } else {
    btn.classList.add('hidden');
  }
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => box.classList.add('hidden'), 3800);
}
setQuotaWarningHandler((msg) => showToast(msg));

function getSettings() {
  return { autoHab: false, vibrate: true, ...safeParse(localStorage.getItem('nutriai_settings'), {}) };
}
function buzz(ms = 40) {
  if (getSettings().vibrate && navigator.vibrate) {
    try { navigator.vibrate(ms); } catch (e) {}
  }
}

// === PWA & NOTIFICACIONES PUSH ===
const PUSH_ICON = './icon-180.png';

window.requestPushPermission = async function() {
  if (!('Notification' in window)) {
    showToast('En iPhone, primero agrega la app a la pantalla de inicio para activar notificaciones.');
    return;
  }
  const perm = await Notification.requestPermission();
  if (perm === 'granted') {
    showToast('🔔 ¡Notificaciones Push activadas en tu dispositivo!');
    updatePushBtn();
  } else {
    showToast('Permiso de notificaciones denegado.');
  }
};

function showLocalNotification(title, body) {
  const opts = { body, icon: PUSH_ICON, vibrate: [200, 100, 200] };
  const fallback = () => { try { new Notification(title, { body, icon: PUSH_ICON }); } catch (e) {} };
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.getRegistration()
      .then((reg) => reg ? reg.showNotification(title, opts) : fallback())
      .catch(fallback);
  } else {
    fallback();
  }
}

window.sendMotivationalPush = function(customText) {
  if (!('Notification' in window)) {
    showToast('Agrega la app a inicio para usar notificaciones.');
    return;
  }
  if (Notification.permission === 'granted') {
    const phrase = String(customText || $('homePhrase')?.textContent || 'La disciplina vence al talento.').replace(/["“”]/g, '');
    showLocalNotification('🎯 NutriAI • Motivación en Ejecución', phrase);
    showToast('🔔 Notificación enviada a tu dispositivo');
  } else {
    window.requestPushPermission();
  }
};

function initPWA() {
  try {
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  } catch (e) {}
}

function refreshAiStatus() {
  const el = $('aiStatusText'); if (!el) return;
  const hasGemini = !!getApiKey();
  const model = getGeminiModel();
  el.className = hasGemini
    ? 'text-[11px] text-emerald-400 mt-1 flex items-center gap-1.5'
    : 'text-[11px] text-amber-400 mt-1 flex items-center gap-1.5';
  el.innerHTML = `<span class="w-1.5 h-1.5 rounded-full ${hasGemini ? 'bg-emerald-400 pulse-glow' : 'bg-amber-400'}"></span> ${hasGemini ? `${esc(model)} · OFF · Habitica` : 'Falta API key Gemini (toca ⚙️)'}`;
}

// === NAVEGACIÓN PRINCIPAL ===
function switchTab(tab) {
  document.documentElement.style.overflow = '';
  document.body.style.overflow = '';
  document.body.style.position = '';
  document.querySelectorAll('.app-section').forEach((el) => el.classList.add('hidden'));
  $(`tab-${tab}`)?.classList.remove('hidden');

  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.className = 'tab-trigger nav-btn flex flex-col items-center justify-center gap-1 text-zinc-500 hover:text-zinc-300 cursor-pointer py-1 min-w-0';
  });
  const activeNav = $(`nav-${tab}`);
  if (activeNav) {
    const color = tab === 'habitica' ? 'text-purple-400' : tab === 'study' ? 'text-sky-400' : 'text-emerald-400';
    activeNav.className = `tab-trigger nav-btn flex flex-col items-center justify-center gap-1 ${color} cursor-pointer py-1 min-w-0`;
  }

  if (tab === 'home') renderHomeSummary();
  else if (tab === 'today') { refreshTodayView(); }
  else if (tab === 'workout') renderRoutineView();
  else if (tab === 'habitica') initHabiticaTab();
  else if (tab === 'study') renderJapaneseDeck();
  else if (tab === 'goals') { loadProfileForm(); loadGoalsForm(); loadSettings(); renderBackupReminder(); }
  else if (tab === 'command') renderCommand();
  else if (tab === 'apis') loadApiForm();

  window.scrollTo(0, 0);
}

// === SECCIÓN 0: INICIO & PULSO DEL DÍA (5 HITOS) ===
const NORMAL_SOCIAL_PHRASES = [
  'Nadie te va a aplaudir al principio, hazlo por ti y sigue avanzando.',
  'Un buen día de gym y buena comida siempre te sube el ánimo.',
  'No tienes que hacerlo perfecto hoy, solo no te rajes.',
  'A veces el mejor plan es desconectarte un rato, comer bien y cumplir tu parte.',
  'Lo que haces callado todos los días se nota tarde o temprano.',
  'Hoy toca cumplir contigo mismo y no andar poniendo pretextos.',
  'Quédate con quien sume paz y con los hábitos que te hacen sentir bien.',
  'No se trata de tener ganas todos los días, se trata de cumplir.'
];

function pickNormalFallbackPhrase() {
  const cur = localStorage.getItem('nutriai_last_phrase') || '';
  const pool = NORMAL_SOCIAL_PHRASES.filter((p) => p !== cur);
  const list = pool.length ? pool : NORMAL_SOCIAL_PHRASES;
  return list[Math.floor(Math.random() * list.length)];
}

async function updateDynamicMotivationalPhrase(force) {
  const phraseEl = $('homePhrase'); if (!phraseEl) return;
  const stored = localStorage.getItem('nutriai_last_phrase');
  const ts = Number(localStorage.getItem('nutriai_last_phrase_ts')) || 0;
  if (!force && stored && Date.now() - ts < 30 * 60 * 1000) { phraseEl.textContent = `"${stored}"`; return; }
  if (!getApiKey()) {
    const fallback = force ? pickNormalFallbackPhrase() : (stored || pickNormalFallbackPhrase());
    phraseEl.textContent = `"${fallback}"`;
    if (force) {
      safeSetItem('nutriai_last_phrase', fallback);
      safeSetItem('nutriai_last_phrase_ts', String(Date.now()));
    }
    return;
  }
  if (force) phraseEl.textContent = 'Buscando una frase del día...';
  try {
    const prompt = 'Dame UNA frase corta y natural estilo TikTok o reel de Instagram de vida cotidiana, gym, actitud o constancia. Tono casual de la calle, nada nerd, nada técnico, sin palabras rebuscadas, sin hashtags ni comillas, máximo 16 palabras, en español.';
    const resText = await geminiCall([{ text: prompt }], { json: false, temperature: 0.95 });
    if (resText) {
      const clean = resText.replace(/^["'“”]|["'“”]$/g, '').trim();
      phraseEl.textContent = `"${clean}"`;
      safeSetItem('nutriai_last_phrase', clean);
      safeSetItem('nutriai_last_phrase_ts', String(Date.now()));
    }
  } catch (e) {
    const fb = pickNormalFallbackPhrase();
    phraseEl.textContent = `"${fb}"`;
  }
}

setInterval(() => {
  if (!$('tab-home')?.classList.contains('hidden')) updateDynamicMotivationalPhrase();
}, 5 * 60 * 1000);

function calcStreak() {
  const logs = getLogs();
  const has = (k) => Array.isArray(logs[k]?.meals) && logs[k].meals.length > 0;
  let d = localDateKey(), n = 0;
  if (!has(d)) d = shiftDateKey(d, -1);
  while (has(d) && n < 3650) { n++; d = shiftDateKey(d, -1); }
  return n;
}

function getHabProfile() { return safeParse(localStorage.getItem('nutriai_hab_profile'), {}); }
function saveHabProfile() {
  const pending = (habiticaCacheTasks || []).filter((t) => (t.type === 'daily' || t.type === 'todo') && !t.completed).length;
  safeSetItem('nutriai_hab_profile', JSON.stringify({ ...getHabProfile(), pending }));
}

function renderHomeHab() {
  const p = getHabProfile(), c = getHabCreds(), connected = !!(c.uid && c.token);
  const pending = connected
    ? (Number(p.pending) || 0)
    : localHabiticaTasks.filter((t) => (t.type === 'daily' || t.type === 'todo') && !t.completed).length;
  if (connected && p.name && $('homeHabName')) $('homeHabName').textContent = p.name;
  if (connected && p.lvl && $('homeHabLvl')) $('homeHabLvl').textContent = `Lv. ${p.lvl}`;
  if ($('homeHabPending')) $('homeHabPending').textContent = `${pending} tarea${pending === 1 ? '' : 's'} pendiente${pending === 1 ? '' : 's'}`;
}

function isRestDay(dayName) {
  const exs = getRoutine()[dayName] || [];
  return !exs.length || exs.every((e) => (Number(e.sets) || 0) === 0 || /descanso/i.test(e.name));
}

function renderDailyPulse() {
  const bar = $('dailyPulseBar'), score = $('dailyPulseScore'), list = $('dailyPulseChecklist');
  if (!bar || !score || !list) return;
  const todayKey = localDateKey();
  const g = getGoals(), t = dayTotals(todayKey);
  const rest = isRestDay(todayName());
  const gymDoneToday = rest || getGymHistory().some((h) => h.date === todayKey);

  const steps = [
    { label: 'Nutrición', ok: t.kcal >= g.calories * 0.75, tab: 'today' },
    { label: 'Agua', ok: t.water >= g.water * 0.8, tab: 'today' },
    { label: rest ? 'Descanso' : 'Gym', ok: gymDoneToday, tab: 'workout' },
    { label: 'Inglés', ok: getJapaneseDeck().filter((c) => (c.nextReview || 0) <= Date.now()).length === 0, tab: 'study' },
    { label: 'Comando', ok: cmdTasks().length === 0, tab: 'command' }
  ];
  const done = steps.filter((s) => s.ok).length;
  bar.style.width = `${Math.round((done / steps.length) * 100)}%`;
  score.textContent = `${done} / ${steps.length} hitos`;
  list.innerHTML = steps.map((s) =>
    `<button type="button" data-tab="${s.tab}" class="tab-trigger flex-1 min-w-[78px] px-2 py-1.5 rounded-xl border text-center truncate cursor-pointer transition ${s.ok ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300 font-bold' : 'bg-zinc-900/80 border-zinc-800 text-zinc-400'}">${s.ok ? '✓' : '○'} ${s.label}</button>`
  ).join('');
}

function renderHomeSummary() {
  updateDynamicMotivationalPhrase();
  const todayKey = localDateKey();
  const dObj = new Date(todayKey + 'T12:00:00');
  $('homeDateSubtitle').textContent = dObj.toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' });
  const streak = calcStreak();
  $('homeStreakPill').textContent = `🔥 ${streak} ${streak === 1 ? 'día' : 'días'}`;

  const goals = getGoals(), prof = getProfile();
  const t = dayTotals(todayKey);
  const pct = Math.min(100, Math.round((t.kcal / (goals.calories || 1)) * 100));
  $('homeHoyPct').textContent = `${pct}%`;
  $('homeHoyKcal').textContent = Math.round(t.kcal).toLocaleString();
  $('homeHoyGoal').textContent = goals.calories.toLocaleString();
  $('homeHoyBar').style.width = `${pct}%`;
  $('homeHoyPro').textContent = `${Math.round(t.protein)}/${goals.protein}g`;
  $('homeHoyWater').textContent = `${t.water.toFixed(1)}/${goals.water}L`;

  const dayMeals = (getLogs()[todayKey] || {}).meals || [];
  $('homeMealsCount').textContent = dayMeals.length;
  $('homeLastMeal').textContent = dayMeals.length
    ? `Última: ${dayMeals[dayMeals.length - 1].name}`
    : 'Toca para registrar con IA o código';

  const dayName = todayName();
  const exercises = getRoutine()[dayName] || [];
  $('homeGymDay').textContent = dayName;
  $('homeGymTitle').textContent = prof.split || 'Torso / Pierna + Abdomen';
  $('homeGymSub').textContent = `${exercises.length} ejercicios programados`;
  if ($('gymSplitLabel')) $('gymSplitLabel').textContent = prof.split || 'Torso - Pierna + Abdomen';

  const deck = getJapaneseDeck();
  const dueCount = deck.filter((c) => (c.nextReview || 0) <= Date.now()).length;
  $('homeStudySummary').textContent = `${deck.length} fichas Tango-Cho (${dueCount} pendientes hoy)`;

  const tasks = cmdTasks();
  $('homeCmdQueue').textContent = `${tasks.length} acciones en cola`;
  const strat = safeParse(localStorage.getItem('nutriai_cmd_strategy'), {});
  $('homeCmdDomino').textContent = strat.domino ? `Dominó: ${strat.domino}` : 'Sin acción dominó definida';

  $('homeGoalsSummary').textContent = `${goals.calories.toLocaleString()} kcal · ${goals.protein}g Prot · ${goals.water}L Agua`;
  const wLog = getWeightLog();
  const wKeys = Object.keys(wLog).filter((k) => Number(wLog[k]) > 0).sort();
  if (wKeys.length && $('homeWeightSummary')) {
    const lastW = Number(wLog[wKeys[wKeys.length - 1]]);
    const prevW = wKeys.length > 1 ? Number(wLog[wKeys[wKeys.length - 2]]) : null;
    const diff = prevW == null ? '' : ` (${lastW - prevW > 0 ? '+' : ''}${(lastW - prevW).toFixed(1)} kg)`;
    $('homeWeightSummary').textContent = `Último peso: ${lastW.toFixed(1)} kg${diff} · Respaldo JSON`;
  }
  renderHomeHab();
  renderDailyPulse();
}

// === SECCIÓN 1: HOY (AGRUPADO POR TIPO DE COMIDA + EDICIÓN) ===
function dayTotals(dateKey) {
  const d = getLogs()[dateKey];
  if (!d || !Array.isArray(d.meals)) {
    return { kcal: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, water: Number(d?.water) || 0, hasMeals: false };
  }
  let kcal = 0, protein = 0, carbs = 0, fat = 0, fiber = 0;
  d.meals.forEach((m) => {
    kcal += Number(m.calories) || 0;
    protein += Number(m.protein) || 0;
    carbs += Number(m.carbs) || 0;
    fat += Number(m.fat) || 0;
    fiber += Number(m.fiber) || 0;
  });
  return { kcal, protein, carbs, fat, fiber, water: Number(d.water) || 0, hasMeals: d.meals.length > 0 };
}

function refreshTodayView() {
  renderDashboard();
  renderProgressChart();
}

function renderDashboard() {
  $('currentDateLabel').textContent = currentDate;
  $('todayBadge').classList.toggle('hidden', currentDate !== localDateKey());
  const goals = getGoals(), t = dayTotals(currentDate);
  const remaining = Math.max(0, goals.calories - t.kcal);
  const pct = Math.min(100, Math.round((t.kcal / goals.calories) * 100));

  $('calGoalDisplay').textContent = `${goals.calories.toLocaleString()} kcal`;
  $('calConsumedDisplay').textContent = `${Math.round(t.kcal).toLocaleString()} kcal`;
  $('calPercentDisplay').textContent = `${pct}%`;
  $('calRemaining').textContent = Math.round(remaining).toLocaleString();

  const calRing = $('calRing');
  const calWrap = $('calRingWrap');
  const metCalGoal = t.kcal >= goals.calories && goals.calories > 0;
  if (calRing) {
    calRing.style.strokeDashoffset = 314.16 - (pct / 100) * 314.16;
    calRing.style.stroke = metCalGoal ? '#34d399' : '#10b981';
  }
  if (calWrap) {
    calWrap.classList.toggle('ring-2', metCalGoal);
    calWrap.classList.toggle('ring-emerald-400/70', metCalGoal);
  }

  $('proConsumed').textContent = Math.round(t.protein);
  $('proGoal').textContent = goals.protein;
  $('proBar').style.width = `${Math.min(100, (t.protein / goals.protein) * 100)}%`;
  $('proLeft').textContent = `Faltan ${Math.max(0, goals.protein - Math.round(t.protein))}g`;

  $('carbConsumed').textContent = Math.round(t.carbs);
  $('carbGoal').textContent = goals.carbs;
  $('carbBar').style.width = `${Math.min(100, (t.carbs / goals.carbs) * 100)}%`;
  $('carbLeft').textContent = `Faltan ${Math.max(0, goals.carbs - Math.round(t.carbs))}g`;

  $('fatConsumed').textContent = Math.round(t.fat);
  $('fatGoal').textContent = goals.fat;
  $('fatBar').style.width = `${Math.min(100, (t.fat / goals.fat) * 100)}%`;
  $('fatLeft').textContent = `Faltan ${Math.max(0, goals.fat - Math.round(t.fat))}g`;

  $('fiberConsumed').textContent = Math.round(t.fiber);
  $('fiberGoal').textContent = goals.fiber;
  $('fiberBar').style.width = `${Math.min(100, (t.fiber / goals.fiber) * 100)}%`;
  $('fiberLeft').textContent = `Faltan ${Math.max(0, goals.fiber - Math.round(t.fiber))}g`;

  $('waterConsumed').textContent = (t.water || 0).toFixed(2);
  $('waterGoal').textContent = goals.water.toFixed(1);
  renderWeeklyCard();
  renderWeightCard();

  const container = $('mealsContainer'); if (!container) return;
  const meals = (getLogs()[currentDate] || {}).meals || [];
  if (!meals.length) {
    container.innerHTML = `<div class="bg-[#121215] border border-dashed border-zinc-800 rounded-3xl p-6 text-center text-xs text-zinc-500">Sin registros de comida este día</div>`;
    return;
  }

  // Clasificar cada comida según la hora en la que se registró
  const groups = ['Desayuno', 'Comida', 'Snack', 'Cena'];
  const grouped = {};
  meals.forEach((m) => {
    const inferred = m.ts ? inferMealTypeByHour(m.ts) : (groups.includes(m.type) ? m.type : 'Comida');
    if (!grouped[inferred]) grouped[inferred] = [];
    grouped[inferred].push(m);
  });

  const icons = { Desayuno: '🌅', Comida: '☀️', Snack: '🍎', Cena: '🌙' };
  const timeRanges = {
    Desayuno: '05:00 – 11:59',
    Comida: '12:00 – 16:59',
    Snack: '17:00 – 19:59',
    Cena: '20:00 – 04:59'
  };
  container.innerHTML = groups.filter((g) => grouped[g]?.length).map((gName) => {
    const items = grouped[gName];
    const gKcal = Math.round(items.reduce((s, m) => s + (Number(m.calories) || 0), 0));
    const gPro = Math.round(items.reduce((s, m) => s + (Number(m.protein) || 0), 0));
    return `
      <div class="space-y-2">
        <div class="flex items-center justify-between px-1">
          <span class="text-[11px] font-bold uppercase tracking-wider text-zinc-400">${icons[gName] || '🍽️'} ${gName} <span class="text-[9px] font-normal text-zinc-500">(${timeRanges[gName]})</span></span>
          <span class="text-[10px] text-zinc-500 font-semibold">${gKcal} kcal · ${gPro}g P</span>
        </div>
        ${items.map((m) => {
          const open = openMealIds.has(m.id);
          const loggedTime = formatMealTime(m.ts);
          return `
          <div class="bg-[#121215] border ${open ? 'border-emerald-500/40' : 'border-zinc-800'} rounded-2xl text-xs overflow-hidden">
            <div class="p-3 flex items-center justify-between cursor-pointer active:bg-zinc-900/60" onclick="toggleMealDetail('${esc(m.id)}')">
              <div class="min-w-0 pr-2">
                <div class="font-bold text-white truncate break-words-custom flex items-center gap-1.5">
                  <span class="truncate">${esc(m.name)}</span>
                  ${loggedTime ? `<span class="text-[9px] font-mono font-semibold text-emerald-400 bg-emerald-500/10 px-1.5 py-0.5 rounded shrink-0">${esc(loggedTime)}</span>` : ''}
                </div>
                <div class="text-[10px] text-zinc-400 flex flex-wrap items-center gap-1.5 mt-0.5"><span>${esc(m.portion)}</span><span>·</span><span class="text-sky-400 font-semibold">${Math.round(Number(m.protein) || 0)}g P</span><span class="text-amber-400 font-semibold">${Math.round(Number(m.carbs) || 0)}g C</span><span class="text-pink-400 font-semibold">${Math.round(Number(m.fat) || 0)}g G</span></div>
              </div>
              <div class="flex items-center gap-1.5 shrink-0">
                <span class="font-bold text-white">${Math.round(Number(m.calories) || 0)} kcal</span>
                ${currentDate !== localDateKey() ? `<button onclick="event.stopPropagation(); copyMealToToday('${esc(m.id)}')" aria-label="Copiar a hoy" title="Copiar a hoy" class="text-zinc-400 hover:text-emerald-400 px-1 cursor-pointer">📥</button>` : ''}
                <button onclick="event.stopPropagation(); editMeal('${esc(m.id)}')" aria-label="Editar comida" title="Editar" class="text-zinc-400 hover:text-amber-300 px-1 cursor-pointer">✏️</button>
                <span id="mealChev_${esc(m.id)}" class="text-zinc-500 text-[10px]">${open ? '▲' : '▼'}</span>
                <button onclick="event.stopPropagation(); deleteMeal('${esc(m.id)}')" aria-label="Eliminar comida" class="text-zinc-500 hover:text-red-400 font-bold px-1 cursor-pointer">✕</button>
              </div>
            </div>
            <div id="mealDetail_${esc(m.id)}" class="${open ? '' : 'hidden'} border-t border-zinc-800 p-3 space-y-3 bg-zinc-950/40">${mealDetailHtml(m)}</div>
          </div>`;
        }).join('')}
      </div>`;
  }).join('');
}

window.copyMealToToday = function(id) {
  const srcMeals = (getLogs()[currentDate] || {}).meals || [];
  const found = srcMeals.find((x) => x.id === id);
  if (!found) return;
  const todayKey = localDateKey();
  const logs = getLogs();
  if (!logs[todayKey]) logs[todayKey] = { meals: [], water: 0 };
  if (!Array.isArray(logs[todayKey].meals)) logs[todayKey].meals = [];
  const nowTs = Date.now();
  logs[todayKey].meals.push({
    ...found,
    id: 'm_' + nowTs + '_' + Math.random().toString(36).slice(2, 6),
    type: inferMealTypeByHour(nowTs),
    ingredients: Array.isArray(found.ingredients) ? found.ingredients.map((x) => ({ ...x })) : [],
    ts: nowTs
  });
  saveLogs(logs);
  showToast(`📥 "${found.name}" copiada a Hoy (${formatMealTime(nowTs)})`);
};

window.editMeal = function(id) {
  const meals = (getLogs()[currentDate] || {}).meals || [];
  const m = meals.find((x) => x.id === id);
  if (!m) return;
  editingMealId = m.id;
  fillFoodForm(m);
  pendingIngredients = Array.isArray(m.ingredients) ? m.ingredients.slice() : [];
  $('editMealBanner')?.classList.remove('hidden');
  if ($('addFoodHeading')) $('addFoodHeading').textContent = 'Editar Alimento';
  if ($('saveFoodBtn')) $('saveFoodBtn').textContent = 'Actualizar Comida';
  switchTab('add');
};

function cancelMealEdit() {
  editingMealId = null;
  $('editMealBanner')?.classList.add('hidden');
  if ($('addFoodHeading')) $('addFoodHeading').textContent = 'Registrar Alimento';
  if ($('saveFoodBtn')) $('saveFoodBtn').textContent = 'Guardar Registro';
}
bindClick('cancelEditMealBtn', () => { cancelMealEdit(); resetFoodForm(); });

window.deleteMeal = function(id) {
  const logs = getLogs();
  if (!logs[currentDate]) return;
  logs[currentDate].meals = logs[currentDate].meals.filter((m) => m.id !== id);
  saveLogs(logs);
  renderDashboard();
  renderProgressChart();
  showToast('Comida eliminada');
};

function renderProgressChart() {
  const box = $('progressChartBox'); if (!box) return;
  const days = [];
  for (let i = 13; i >= 0; i--) days.push(shiftDateKey(localDateKey(), -i));
  const goals = getGoals(), wLog = getWeightLog();
  const values = days.map((d) => {
    if (activeProgressChart === 'weight') return Number(wLog[d]) || 0;
    const t = dayTotals(d);
    if (activeProgressChart === 'protein') return t.protein;
    if (activeProgressChart === 'water') return t.water;
    return t.kcal;
  });
  const targetGoal = activeProgressChart === 'protein'
    ? goals.protein
    : activeProgressChart === 'water'
      ? goals.water
      : activeProgressChart === 'weight'
        ? Math.max(...values, 100)
        : goals.calories;
  const maxVal = Math.max(...values, targetGoal, 1);
  const nonZero = values.filter((v) => v > 0);
  const avgVal = nonZero.length ? nonZero.reduce((a, b) => a + b, 0) / nonZero.length : 0;
  const unit = activeProgressChart === 'protein' ? 'g' : activeProgressChart === 'water' ? 'L' : activeProgressChart === 'weight' ? 'kg' : 'kcal';
  const fmt = (v) => (activeProgressChart === 'water' || activeProgressChart === 'weight') ? v.toFixed(1) : Math.round(v).toLocaleString();
  const color = activeProgressChart === 'protein'
    ? 'bg-sky-400'
    : activeProgressChart === 'water'
      ? 'bg-cyan-400'
      : activeProgressChart === 'weight'
        ? 'bg-purple-400'
        : 'bg-emerald-400';

  box.innerHTML = `
    <div class="flex items-center justify-between text-[10px] text-zinc-400 mb-1">
      <span>Prom. activo (14d): <strong class="text-white">${fmt(avgVal)} ${unit}</strong></span>
      <span>Meta: <strong class="text-zinc-200">${fmt(targetGoal)} ${unit}</strong></span>
    </div>
    <div class="h-28 flex items-end gap-1 pt-2">${values.map((v, i) => {
      const h = Math.max(4, Math.round((v / maxVal) * 100));
      const hitGoal = activeProgressChart !== 'weight' && v >= targetGoal && targetGoal > 0;
      const barCls = v > 0
        ? `${color} ${hitGoal ? 'ring-1 ring-white/80 brightness-110' : 'opacity-85'}`
        : 'bg-zinc-800/80';
      return `<div class="flex-1 flex flex-col items-center gap-1"><div title="${days[i]}: ${fmt(v)} ${unit}${hitGoal ? ' (Meta cumplida)' : ''}" class="w-full ${barCls} rounded-t-md transition-all" style="height:${h}%"></div><span class="text-[8px] ${hitGoal ? 'text-white font-bold' : 'text-zinc-500'}">${days[i].slice(-2)}</span></div>`;
    }).join('')}</div>`;
}

// === SECCIÓN 2: REGISTRAR ALIMENTO & ESCÁNER COMPATIBLE CON IPHONE ===
async function searchOpenFoodFacts(code) {
  const clean = String(code || '').trim();
  if (!clean) { showToast('Ingresa un código de barras'); return; }
  const hint = $('bcHint');
  if (hint) hint.textContent = 'Buscando producto en Open Food Facts...';
  try {
    const res = await fetch(`https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(clean)}.json`);
    const data = await res.json();
    if (data.status !== 1 || !data.product) {
      if (hint) hint.textContent = 'Producto no encontrado en Open Food Facts.';
      return;
    }
    const p = data.product, n = p.nutriments || {};
    const grams = Number($('bcGrams')?.value) || 100;
    const factor = grams / 100;
    $('foodName').value = p.product_name || 'Producto escaneado';
    $('foodPortion').value = `${grams} g`;
    $('foodCal').value = Math.round((n['energy-kcal_100g'] || 0) * factor);
    $('foodPro').value = Math.round((n.proteins_100g || 0) * factor);
    $('foodCarb').value = Math.round((n.carbohydrates_100g || 0) * factor);
    $('foodFat').value = Math.round((n.fat_100g || 0) * factor);
    $('foodFiber').value = Math.round((n.fiber_100g || 0) * factor);
    if (hint) hint.textContent = `✅ Encontrado: ${p.product_name || clean}`;
    pendingIngredients = [];
    showToast('Macros cargados desde Open Food Facts');
  } catch (e) {
    if (hint) hint.textContent = 'Error consultando Open Food Facts.';
  }
}

async function startBarcodeScanner() {
  const modal = $('scanModal'), video = $('scanVideo'), qrBox = $('html5QrReader'), status = $('scanStatusText');
  modal.classList.remove('hidden');

  if ('BarcodeDetector' in window) {
    video.classList.remove('hidden');
    qrBox.classList.add('hidden');
    try {
      scanStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      video.srcObject = scanStream;
      await video.play();
      const detector = new BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e'] });
      scanTimer = setInterval(async () => {
        try {
          const codes = await detector.detect(video);
          if (codes.length) {
            const code = codes[0].rawValue;
            await stopBarcodeScanner();
            $('barcodeInput').value = code;
            searchOpenFoodFacts(code);
          }
        } catch (e) {}
      }, 400);
      return;
    } catch (e) {
      await stopBarcodeScanner();
      showToast('No se pudo acceder a la cámara.');
      return;
    }
  }

  // Respaldo universal (iPhone Safari / Firefox) con html5-qrcode
  if (window.Html5Qrcode) {
    video.classList.add('hidden');
    qrBox.classList.remove('hidden');
    if (status) status.textContent = 'Iniciando escáner compatible con iOS...';
    try {
      html5QrInstance = new window.Html5Qrcode('html5QrReader');
      await html5QrInstance.start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 250, height: 140 } },
        async (decodedText) => {
          await stopBarcodeScanner();
          $('barcodeInput').value = decodedText;
          searchOpenFoodFacts(decodedText);
        },
        () => {}
      );
      if (status) status.textContent = 'Apunta la cámara al código de barras (Open Food Facts)';
    } catch (e) {
      await stopBarcodeScanner();
      showToast('No se pudo iniciar la cámara en este navegador.');
    }
  } else {
    modal.classList.add('hidden');
    showToast('Sin conexión para cargar el escáner iOS; escribe el código manualmente.');
  }
}

async function stopBarcodeScanner() {
  clearInterval(scanTimer);
  if (scanStream) { scanStream.getTracks().forEach((t) => t.stop()); scanStream = null; }
  if (html5QrInstance) {
    try { await html5QrInstance.stop(); html5QrInstance.clear(); } catch (e) {}
    html5QrInstance = null;
  }
  $('scanModal')?.classList.add('hidden');
}

let analysisSeq = 0;
async function analyzeFoodWithAI() {
  const promptText = $('aiPromptInput')?.value.trim();
  const imgs = uploadedImages.slice();
  if (!promptText && !imgs.length) { showToast('Describe tu comida o sube una o más fotos'); return; }
  const btn = $('analyzeBtn');
  if (btn?.dataset.busy === '1') return;
  const seq = ++analysisSeq;
  if (btn) { btn.dataset.busy = '1'; btn.classList.add('opacity-60'); }
  const fb = $('aiFeedback');
  fb.className = 'text-xs rounded-xl p-2.5 bg-zinc-900 text-emerald-300 border border-zinc-800/80';
  fb.textContent = imgs.length > 1
    ? `Analizando ${imgs.length} fotos en conjunto con Gemini...`
    : 'Analizando nutrientes con Gemini...';
  fb.classList.remove('hidden');
  try {
    const parts = [{ text: `Analiza este alimento/platillo (pueden venir varias fotos de distintos ángulos, porciones o etiquetas de la misma comida) y devuelve ÚNICAMENTE un JSON válido con las claves: {"name": string, "portion": string, "calories": number, "protein": number, "carbs": number, "fat": number, "fiber": number, "ingredients": [{"name": string, "amount": string, "calories": number, "protein": number, "carbs": number, "fat": number, "fiber": number}]}. En "ingredients" desglosa cada ingrediente con su cantidad estimada; los totales de arriba deben ser la suma de los ingredientes. Texto: ${promptText || 'Analiza las imágenes adjuntas como parte de la comida'}` }];
    imgs.forEach((im) => {
      if (im?.base64) parts.push({ inlineData: { mimeType: im.mime || 'image/jpeg', data: im.base64 } });
    });
    const raw = await geminiCall(parts, { json: true });
    if (seq !== analysisSeq) return;
    const parsed = parseAIJson(raw);
    if (!parsed) throw new Error('No se pudo interpretar la respuesta nutricional.');
    const n = (v) => Math.max(0, Math.round(Number(v) || 0));
    $('foodName').value = parsed.name || 'Platillo analizado';
    $('foodPortion').value = parsed.portion || '1 porción';
    $('foodCal').value = n(parsed.calories);
    $('foodPro').value = n(parsed.protein);
    $('foodCarb').value = n(parsed.carbs);
    $('foodFat').value = n(parsed.fat);
    $('foodFiber').value = n(parsed.fiber);
    pendingIngredients = normalizeIngredients(parsed.ingredients);
    fb.textContent = '✅ Macros autocompletados' + (pendingIngredients.length ? ` con ${pendingIngredients.length} ingredientes desglosados` : '') + '. Revisa y presiona Guardar.';
  } catch (e) {
    if (seq !== analysisSeq) return;
    fb.className = 'text-xs rounded-xl p-2.5 bg-red-950/50 text-red-300 border border-red-500/30';
    fb.textContent = e.message;
  } finally {
    if (seq === analysisSeq && btn) { btn.dataset.busy = ''; btn.classList.remove('opacity-60'); }
  }
}

// === SECCIÓN 3: GYM (HISTORIAL REAL, 1RM Y STAGNATION) ===
function checkStagnation(routine) {
  const now = Date.now();
  const maxAgeMs = 14 * 24 * 3600 * 1000;
  let stagnantCount = 0;
  Object.keys(routine).forEach((day) => {
    (routine[day] || []).forEach((ex) => {
      if (ex.weight > 0 && ex.lastUpdated && (now - ex.lastUpdated > maxAgeMs)) stagnantCount++;
    });
  });
  const banner = $('liftStagnationBanner'), text = $('liftStagnationText');
  if (banner && text) {
    if (stagnantCount > 0) {
      banner.classList.remove('hidden');
      text.textContent = `Llevas más de 2 semanas sin subir peso en ${stagnantCount} ejercicio(s). ¡Aplica sobrecarga progresiva o ajusta repeticiones!`;
    } else {
      banner.classList.add('hidden');
    }
  }
}

function renderRoutineView() {
  const routine = getRoutine();
  checkStagnation(routine);
  const daysContainer = $('daysContainer');
  if (daysContainer) {
    daysContainer.innerHTML = WEEK_DAYS.map((d) =>
      `<button type="button" onclick="selectRoutineDay('${esc(d)}')" class="px-3.5 py-2 rounded-xl text-xs font-bold shrink-0 transition cursor-pointer ${selectedRoutineDay === d ? 'bg-emerald-500 text-zinc-950' : 'bg-zinc-900 border border-zinc-800 text-zinc-400'}">${esc(d)}</button>`
    ).join('');
  }
  const content = $('dayWorkoutContent'); if (!content) return;
  const exercises = routine[selectedRoutineDay] || [];
  if (!exercises.length) {
    content.innerHTML = `<div class="bg-[#121215] border border-dashed border-zinc-800 rounded-3xl p-6 text-center text-xs text-zinc-500">No hay ejercicios programados para ${selectedRoutineDay}</div>`;
    return;
  }
  const now = Date.now();
  const todayKey = localDateKey();
  const history = getGymHistory();

  const rows = exercises.map((ex) => {
    const w = Number(ex.weight) || 0, sets = Number(ex.sets) || 0;
    const parts = [];
    if (w > 0) parts.push(`${w} kg`);
    if (sets > 0) parts.push(`${sets} × ${esc(ex.reps || '10-12')}`);
    else if (ex.reps && ex.reps !== '-') parts.push(`${esc(ex.reps)} reps`);
    const e1rm = calcE1RM(w, ex.reps);
    if (e1rm > 0) parts.push(`1RM ~${e1rm}kg`);
    const stale = w > 0 && ex.lastUpdated && (now - ex.lastUpdated > 14 * 24 * 3600 * 1000);
    const doneToday = history.some((h) => h.date === todayKey && (h.exerciseId === ex.id || h.name.toLowerCase() === ex.name.toLowerCase()));
    return `
    <button type="button" onclick="openExerciseSheet('${esc(selectedRoutineDay)}', '${esc(ex.id)}')" class="w-full text-left bg-[#121215] border ${doneToday ? 'border-emerald-500/50' : stale ? 'border-amber-500/40' : 'border-zinc-800'} rounded-2xl px-4 py-3 flex items-center justify-between gap-3 shadow-sm hover:border-emerald-500/40 active:scale-[0.99] transition cursor-pointer">
      <div class="min-w-0">
        <div class="font-bold text-sm text-white truncate flex items-center gap-1.5">
          <span>${esc(ex.name)}</span>
          ${doneToday ? '<span class="text-[9px] bg-emerald-500/20 text-emerald-300 px-1.5 py-0.5 rounded-full font-bold">✓ Hoy</span>' : ''}
        </div>
        <div class="text-[11px] text-zinc-400">${parts.length ? parts.join(' · ') : 'Toca para editar'}${stale ? ' · <span class="text-amber-300">⚠️ sin subir</span>' : ''}</div>
      </div>
      <span class="text-zinc-500 text-lg shrink-0">›</span>
    </button>`;
  }).join('');
  content.innerHTML = `<p class="text-[10px] text-zinc-500 px-1">Toca un ejercicio para ver técnica, registrar sesión y ver tu gráfica de progreso.</p>` + rows;
}

window.selectRoutineDay = (day) => { selectedRoutineDay = day; renderRoutineView(); };

window.addNewExerciseToCurrentDay = () => {
  const name = $('newExName')?.value.trim();
  const reps = $('newExReps')?.value.trim() || '10-12';
  const weight = Number($('newExWeight')?.value) || 0;
  const sets = Number($('newExSets')?.value) || 4;
  if (!name) { showToast('Ingresa el nombre del ejercicio'); return; }
  const routine = getRoutine();
  if (!routine[selectedRoutineDay]) routine[selectedRoutineDay] = [];
  routine[selectedRoutineDay].push({ id: 'ex_' + Date.now(), name, weight, reps, sets, notes: '', lastUpdated: Date.now() });
  safeSetItem('nutriai_weekly_routine', JSON.stringify(routine));
  $('newExName').value = '';
  renderRoutineView();
  showToast('Ejercicio añadido con éxito');
};

// === SECCIÓN 4: HABITICA RPG API + AVATAR DINÁMICO ===
function getHabVisuals() {
  return { cls: 'warrior', pet: 'Calabaza Base', mount: 'Grifo dorado', ...safeParse(localStorage.getItem('nutriai_hab_visuals'), {}) };
}
function loadHabVisualsUI() {
  const v = getHabVisuals();
  if ($('selectHabClass')) $('selectHabClass').value = v.cls;
  if ($('selectHabPet')) $('selectHabPet').value = v.pet;
  if ($('selectHabMount')) $('selectHabMount').value = v.mount;
  const clsNames = { warrior: 'Guerrero', mage: 'Mago', rogue: 'Pícaro', healer: 'Sanador' };
  if ($('activePetText')) $('activePetText').textContent = v.pet;
  if ($('activeMountText')) $('activeMountText').textContent = v.mount;
  if ($('habClassDetail')) $('habClassDetail').textContent = `Clase ${clsNames[v.cls] || 'Guerrero'}`;
  drawHabiticaPixelAvatar($('habAvatarCanvas'), v);
}

window.updateAvatarVisuals = () => {
  const v = {
    cls: $('selectHabClass')?.value || 'warrior',
    pet: $('selectHabPet')?.value || 'Calabaza Base',
    mount: $('selectHabMount')?.value || 'Grifo dorado'
  };
  safeSetItem('nutriai_hab_visuals', JSON.stringify(v));
  loadHabVisualsUI();
};

function getHabCreds() { return { uid: localStorage.getItem('nutriai_hab_uid') || '', token: localStorage.getItem('nutriai_hab_token') || '' }; }
function habHeaders() { const c = getHabCreds(); return { 'x-api-user': c.uid, 'x-api-key': c.token, 'Content-Type': 'application/json', 'x-client': c.uid + '-NutriAI' }; }

function updateHabBadge() {
  const b = $('habConnectionBadge'); if (!b) return;
  const c = getHabCreds(), on = !!(c.uid && c.token);
  b.textContent = on ? 'Conectado' : 'Modo local';
  b.className = `text-[10px] px-2.5 py-0.5 rounded-full font-semibold ${on ? 'bg-emerald-500/20 text-emerald-400' : 'bg-amber-500/20 text-amber-300'}`;
}

function resetLocalDailiesIfNewDay() {
  const k = 'nutriai_hab_local_date', today = localDateKey();
  if (localStorage.getItem(k) === today) return;
  localHabiticaTasks.forEach((t) => { if (t.type === 'daily' || t.type === 'habit') t.completed = false; });
  safeSetItem('nutriai_hab_local', JSON.stringify(localHabiticaTasks));
  safeSetItem(k, today);
}

async function syncHabitica() {
  const creds = getHabCreds();
  updateHabBadge();
  if (!creds.uid || !creds.token) {
    habiticaCacheTasks = localHabiticaTasks;
    renderHabiticaTasks();
    return;
  }
  try {
    const res = await fetch('https://habitica.com/api/v3/user', { headers: habHeaders() });
    const data = await res.json();
    if (res.ok) {
      const stats = data.data.stats || {};
      const pct = (a, b) => Math.max(0, Math.min(100, (Number(a) || 0) / (Number(b) || 1) * 100)) + '%';
      const name = data.data.profile?.name || 'ErnestoGom';
      $('habPlayerName').textContent = name;
      $('habLevelLabel').textContent = `Lv. ${stats.lvl || 1}`;
      $('habGold').textContent = Number(stats.gp || 0).toFixed(1);
      $('habHp').textContent = Math.round(stats.hp || 50);
      $('habMaxHp').textContent = Math.round(stats.maxHealth || 50);
      $('habExp').textContent = Math.round(stats.exp || 0);
      $('habToNextLevel').textContent = Math.round(stats.toNextLevel || 100);
      $('habMp').textContent = Math.round(stats.mp || 30);
      $('habMaxMp').textContent = Math.round(stats.maxMP || 30);
      if ($('habHpBar')) $('habHpBar').style.width = pct(stats.hp, stats.maxHealth || 50);
      if ($('habExpBar')) $('habExpBar').style.width = pct(stats.exp, stats.toNextLevel || 100);
      if ($('habMpBar')) $('habMpBar').style.width = pct(stats.mp, stats.maxMP || 30);
      safeSetItem('nutriai_hab_profile', JSON.stringify({ ...getHabProfile(), name, lvl: stats.lvl || 1 }));
    } else {
      showToast(data?.message || 'Habitica rechazó las credenciales');
    }
    const tasksRes = await fetch('https://habitica.com/api/v3/tasks/user', { headers: habHeaders() });
    const tasksData = await tasksRes.json();
    if (tasksRes.ok && Array.isArray(tasksData.data)) {
      habiticaCacheTasks = tasksData.data;
      saveHabProfile();
      renderHabiticaTasks();
    } else if (!habiticaCacheTasks.length) {
      habiticaCacheTasks = localHabiticaTasks;
      renderHabiticaTasks();
    }
  } catch (err) {
    if (!habiticaCacheTasks.length) habiticaCacheTasks = localHabiticaTasks;
    renderHabiticaTasks();
  }
}

function initHabiticaTab() {
  loadHabVisualsUI();
  resetLocalDailiesIfNewDay();
  updateHabBadge();
  syncHabitica();
}

function switchHabSubTab(sub) {
  selectedHabSubTab = sub;
  document.querySelectorAll('.hab-sub-btn').forEach((btn) => {
    const isSelected = btn.dataset.habsub === sub;
    btn.className = isSelected
      ? 'hab-sub-btn py-2 rounded-xl text-[10px] font-bold bg-purple-600 text-white transition cursor-pointer'
      : 'hab-sub-btn py-2 rounded-xl text-[10px] font-bold text-zinc-400 hover:text-white transition cursor-pointer';
  });
  renderHabiticaTasks();
}

function renderHabiticaTasks() {
  const container = $('habiticaTasksList'); if (!container) return;
  if (selectedHabSubTab === 'shop') {
    container.innerHTML = `<div class="bg-[#121215] border border-zinc-800/80 rounded-3xl p-4 text-xs text-zinc-300 space-y-2"><div class="font-bold text-amber-400">🛒 Tienda de Recompensas</div><p>Completa tus diarias de Gym, Nutrición y Estudio para acumular oro 🪙 y canjear premios personales.</p></div>`;
    return;
  }
  const typeMap = { dailys: 'daily', habits: 'habit', todos: 'todo', rewards: 'reward' };
  const targetType = typeMap[selectedHabSubTab];
  const filtered = habiticaCacheTasks.filter((t) => t.type === targetType && (t.type !== 'todo' || !t.completed));

  if (!filtered.length) {
    container.innerHTML = `<div class="bg-[#121215] border border-dashed border-zinc-800 rounded-3xl p-6 text-center text-xs text-zinc-500">No hay tareas en esta categoría.</div>`;
    return;
  }
  container.innerHTML = filtered.map((t) => `
    <div class="flex items-center justify-between gap-2 bg-[#121215] border border-zinc-800 rounded-2xl p-3 text-xs shadow-sm ${t.completed ? 'opacity-50' : ''}">
      <span class="font-semibold text-zinc-100 flex-1 break-words-custom ${t.completed ? 'line-through' : ''}">${esc(t.text)}</span>
      <button onclick="scoreHabiticaTask('${esc(t.id)}')" ${t.completed && t.type !== 'habit' ? 'disabled' : ''} class="px-3 py-1 rounded-xl ${t.completed && t.type !== 'habit' ? 'bg-zinc-700 text-zinc-300' : 'bg-purple-600 text-white'} font-bold cursor-pointer">${t.completed && t.type !== 'habit' ? '✔' : '✓'}</button>
    </div>
  `).join('');
}

window.scoreHabiticaTask = async function(taskId) {
  const creds = getHabCreds();
  if (!creds.uid || !creds.token) {
    const task = localHabiticaTasks.find((x) => x.id === taskId);
    if (task) task.completed = true;
    safeSetItem('nutriai_hab_local', JSON.stringify(localHabiticaTasks));
    renderHabiticaTasks();
    buzz();
    showToast('¡Tarea completada!');
    return;
  }
  try {
    const res = await fetch(`https://habitica.com/api/v3/tasks/${encodeURIComponent(taskId)}/score/up`, { method: 'POST', headers: habHeaders() });
    if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(d?.message || 'No se pudo completar la tarea'); }
    buzz();
    syncHabitica();
    showToast('¡Sincronizado con Habitica!');
  } catch (err) { showToast(err.message || 'Error al sincronizar con Habitica'); }
};

window.toggleHabInventory = () => {
  showHabInventoryState = !showHabInventoryState;
  $('habInventoryPanel')?.classList.toggle('hidden', !showHabInventoryState);
};

// === SECCIÓN 5: ESTUDIO (TANGO-CHO + AUDIO + EDITOR MANUAL + VALIDACIÓN REAL) ===
function speakText(text, lang = 'en-US') {
  if (!('speechSynthesis' in window)) {
    showToast('Tu navegador no soporta síntesis de voz.');
    return;
  }
  const clean = String(text || '').replace(/<[^>]+>/g, ' ').replace(/[•|]/g, ', ').replace(/\s+/g, ' ').trim();
  if (!clean) return;
  try {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(clean);
    u.lang = lang;
    u.rate = 0.95;
    window.speechSynthesis.speak(u);
  } catch (e) { showToast('No se pudo reproducir el audio.'); }
}

window.speakCurrentJapaneseCard = () => {
  const deck = getVisibleJapaneseCards();
  const card = deck[jpDeckIndex];
  if (!card) return;
  const txt = jpCardFlipped ? card.back : `${card.front}. ${card.frontSub || ''}`;
  speakText(txt, 'en-US');
};

window.speakFlashcard = () => {
  const front = $('flashcardFront')?.textContent || '';
  speakText(front, 'en-US');
};

function getJapaneseDeck() {
  return loadJapaneseCards();
}

function getUserJpTopics() {
  return loadUserJpTopics();
}

let jpExpressMode = false;

window.startExpressReview = function() {
  jpExpressMode = !jpExpressMode;
  jpDeckIndex = 0;
  const btn = $('jpExpressBtn');
  if (btn) {
    btn.className = jpExpressMode
      ? 'text-[10px] bg-amber-400 text-zinc-950 px-2.5 py-1 rounded-full font-extrabold cursor-pointer'
      : 'text-[10px] bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-amber-300 px-2.5 py-1 rounded-full font-bold cursor-pointer';
  }
  renderJapaneseDeck();
  showToast(jpExpressMode ? '⚡ Modo repaso exprés activado' : 'Mostrando todas las tarjetas del tema');
};

function syncJpTopicSelect() {
  const sel = $('jpTopicFilter');
  const topics = getUserJpTopics();
  if (jpSelectedTopic !== '__ALL__' && !topics.includes(jpSelectedTopic)) {
    jpSelectedTopic = '__ALL__';
  }
  if (sel) {
    sel.innerHTML = '<option value="__ALL__">Todos los temas</option>' +
      topics.map((t) => `<option value="${esc(t)}">${esc(t)}</option>`).join('');
    sel.value = jpSelectedTopic;
  }
}

window.setJpTopicFilter = (topic) => {
  jpSelectedTopic = topic || '__ALL__';
  jpDeckIndex = 0;
  renderJapaneseDeck();
};

function getVisibleJapaneseCards() {
  const all = getJapaneseDeck();
  let pool = jpSelectedTopic === '__ALL__'
    ? all
    : all.filter((c) => String(c.tag || 'General').trim() === jpSelectedTopic);
  if (!pool.length) pool = all;
  if (!jpExpressMode) return pool;
  const due = pool.filter((c) => (c.nextReview || 0) <= Date.now());
  return due.length ? due : pool;
}

function calcSrsPreview(card, quality) {
  let ease = card.ease || 2.5, reps = card.reps || 0, interval = card.interval || 0;
  if (quality === 1) { reps = 0; interval = 0; ease = Math.max(1.3, ease - 0.2); }
  else if (quality === 2) { reps = Math.max(1, reps); interval = 1; ease = Math.max(1.3, ease - 0.15); }
  else if (quality === 3) { interval = reps === 0 ? 1 : (reps === 1 ? 3 : Math.round(interval * ease)); reps += 1; }
  else { interval = reps === 0 ? 4 : Math.round((interval || 2) * ease * 1.3); reps += 1; ease += 0.15; }
  return { interval, ease, reps };
}

function renderJapaneseDeck() {
  syncJpTopicSelect();
  renderEnglishQuickNotes();
  const deck = getVisibleJapaneseCards();
  if (jpDeckIndex >= deck.length) jpDeckIndex = 0;
  const card = deck[jpDeckIndex];
  if (!card) {
    $('jpDeckCounter').textContent = '0 / 0';
    $('jpCardNum').textContent = '#--';
    $('jpCardFrontText').textContent = 'Tarjetero vacío';
    $('jpCardFrontSub').textContent = 'Crea una ficha manual abajo o usa "Restaurar".';
    $('jpCardTag').textContent = 'Sin tarjetas';
    setJpFlipState(false);
    return;
  }

  $('jpDeckCounter').textContent = `${jpDeckIndex + 1} / ${deck.length}`;
  $('jpCardNum').textContent = `#${card.num || '01'}`;
  $('jpCardFrontText').textContent = card.front;
  $('jpCardFrontSub').textContent = card.frontSub || '';
  $('jpCardBackText').innerHTML = safeRichText(card.back);
  $('jpCardTag').textContent = `${card.tag || 'Vocabulario'} · Int: ${card.interval || 0}d`;

  $('srsGoodHint').textContent = `${calcSrsPreview(card, 3).interval}d`;
  $('srsEasyHint').textContent = `${calcSrsPreview(card, 4).interval}d`;
  setJpFlipState(false);
}

window.flipJapaneseCard = () => {
  if (!getVisibleJapaneseCards().length) return;
  setJpFlipState(!jpCardFlipped);
};

function setJpFlipState(flipped) {
  jpCardFlipped = !!flipped;
  $('jpCardFrontContent')?.classList.toggle('hidden', flipped);
  $('jpCardBackContent')?.classList.toggle('hidden', !flipped);
  $('jpSrsControls')?.classList.toggle('hidden', !flipped);
}

window.rateJapaneseCard = (quality) => {
  const visible = getVisibleJapaneseCards();
  const current = visible[jpDeckIndex]; if (!current) return;
  const all = getJapaneseDeck();
  const idx = all.findIndex((c) => c.id === current.id);
  if (idx >= 0) {
    const next = calcSrsPreview(all[idx], quality);
    all[idx] = { ...all[idx], ...next, nextReview: Date.now() + next.interval * 24 * 60 * 60 * 1000 };
    saveJapaneseCards(all);
    showToast(next.interval === 0 ? 'Repasarás esta ficha hoy mismo' : `Próximo repaso en ${next.interval} día(s)`);
  }
  jpDeckIndex = (jpDeckIndex + 1) % Math.max(1, getVisibleJapaneseCards().length);
  renderJapaneseDeck();
};

window.nextJapaneseCard = () => { const d = getVisibleJapaneseCards(); jpDeckIndex = (jpDeckIndex + 1) % Math.max(1, d.length); renderJapaneseDeck(); };
window.prevJapaneseCard = () => { const d = getVisibleJapaneseCards(); jpDeckIndex = (jpDeckIndex - 1 + d.length) % Math.max(1, d.length); renderJapaneseDeck(); };

window.openJpCardEditor = (isEdit) => {
  const panel = $('jpEditorPanel'); if (!panel) return;
  panel.classList.remove('hidden');
  if (isEdit) {
    const cur = getVisibleJapaneseCards()[jpDeckIndex];
    if (!cur) return;
    jpEditingId = cur.id;
    $('jpEditorTitle').textContent = `Editando ficha #${cur.num}`;
    $('jpEditFront').value = cur.front;
    $('jpEditFrontSub').value = cur.frontSub || '';
    $('jpEditBack').value = cur.back.replace(/<br\s*\/?>/gi, '\n');
    $('jpEditTag').value = cur.tag || 'Vocabulario';
  } else {
    jpEditingId = null;
    $('jpEditorTitle').textContent = 'Nueva ficha Tango-Cho';
    $('jpEditFront').value = '';
    $('jpEditFrontSub').value = '';
    $('jpEditBack').value = '';
    $('jpEditTag').value = 'Vocabulario';
  }
  $('jpEditFront').focus();
};

window.closeJpCardEditor = () => {
  jpEditingId = null;
  $('jpEditorPanel')?.classList.add('hidden');
};

window.saveJpCardEditor = () => {
  const front = $('jpEditFront').value.trim();
  const frontSub = $('jpEditFrontSub').value.trim();
  const backRaw = $('jpEditBack').value.trim();
  const rawTag = $('jpEditTag').value.trim();
  const matchedTopic = getUserJpTopics().find((t) => t.toLowerCase() === rawTag.toLowerCase());
  const tag = matchedTopic || 'General';
  if (!front || !backRaw) { showToast('Escribe al menos el frente y la respuesta'); return; }
  const back = backRaw.replace(/\n/g, '<br>');
  const deck = getJapaneseDeck();

  if (jpEditingId) {
    const idx = deck.findIndex((c) => c.id === jpEditingId);
    if (idx >= 0) {
      deck[idx] = { ...deck[idx], front, frontSub, back, tag };
      saveJapaneseCards(deck);
      showToast('Ficha actualizada');
    }
  } else {
    deck.push({
      id: 'jp_' + Date.now(),
      num: String(deck.length + 1).padStart(2, '0'),
      front, frontSub, back, tag
    });
    saveJapaneseCards(deck);
    jpDeckIndex = deck.length - 1;
    showToast('Ficha agregada al tarjetero');
  }
  window.closeJpCardEditor();
  renderJapaneseDeck();
};

window.deleteCurrentJapaneseCard = () => {
  const visible = getVisibleJapaneseCards();
  const current = visible[jpDeckIndex];
  const deck = getJapaneseDeck();
  if (!current) return;
  saveJapaneseCards(deck.filter((c) => c.id !== current.id));
  renderJapaneseDeck();
  showToast('Ficha eliminada');
};

window.deleteAllJapaneseCards = () => {
  const deck = getJapaneseDeck();
  if (!deck.length) { showToast('No hay tarjetas que borrar'); return; }
  if (!confirm(`¿Borrar las ${deck.length} tarjetas del tarjetero?`)) return;
  const backup = JSON.stringify(deck);
  saveJapaneseCards([]); jpDeckIndex = 0; renderJapaneseDeck();
  showToast('Tarjetero vaciado', 'Deshacer', () => { safeSetItem('nutriai_jp_cards', backup); renderJapaneseDeck(); });
};

window.restoreDefaultJapaneseCards = () => {
  const deck = getJapaneseDeck(), ids = new Set(deck.map((c) => c.id));
  const missing = defaultJapaneseCards.filter((c) => !ids.has(c.id));
  if (!missing.length) { showToast('Las tarjetas iniciales ya están en el tarjetero'); return; }
  saveJapaneseCards([...deck, ...missing]); jpDeckIndex = 0; renderJapaneseDeck();
  showToast(`Se restauraron ${missing.length} tarjetas iniciales`);
};

function renderJpTopicsMenuList() {
  const box = $('jpMenuTopicsList'); if (!box) return;
  const topics = getUserJpTopics();
  const deck = getJapaneseDeck();
  if (!topics.length) {
    box.innerHTML = '<div class="text-[11px] text-zinc-500 italic py-1">No has agregado temas aún. Los tarjeteros se muestran en Todos los temas.</div>';
    return;
  }
  box.innerHTML = topics.map((t) => {
    const cnt = deck.filter((c) => String(c.tag || '').trim() === t).length;
    return `
      <div class="flex items-center justify-between gap-2 bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-2 text-xs">
        <span class="font-semibold text-white truncate">${esc(t)} <span class="text-[10px] text-zinc-400 font-normal">(${cnt})</span></span>
        <button type="button" onclick="removeUserJpTopicByName('${esc(t)}')" class="text-rose-400 hover:text-rose-300 font-bold text-[11px] cursor-pointer shrink-0">Quitar</button>
      </div>`;
  }).join('');
}

window.toggleJpTopicsMenu = (forceOpen) => {
  const panel = $('jpTopicsMenuPanel'); if (!panel) return;
  const nextOpen = typeof forceOpen === 'boolean' ? forceOpen : panel.classList.contains('hidden');
  panel.classList.toggle('hidden', !nextOpen);
  if (nextOpen) {
    renderJpTopicsMenuList();
    $('jpMenuNewTopicInput')?.focus();
  }
};

window.addTopicFromMenu = () => {
  const inp = $('jpMenuNewTopicInput');
  const clean = String(inp?.value || '').trim();
  if (!clean) { showToast('Escribe el nombre del tema'); return; }
  if (/^(todos|general|sin tema|varios|all|none)$/i.test(clean)) {
    showToast('"Todos" es la vista general para tarjetas sin tema asignado');
    return;
  }
  saveUserJpTopics([...getUserJpTopics(), clean]);
  if (inp) inp.value = '';
  renderJapaneseDeck();
  renderJpTopicsMenuList();
  showToast(`Tema "${clean}" agregado`);
};

window.removeUserJpTopicByName = (target) => {
  const curTopics = getUserJpTopics();
  if (!curTopics.includes(target)) return;
  saveUserJpTopics(curTopics.filter((t) => t !== target));
  const deck = getJapaneseDeck();
  let changed = 0;
  deck.forEach((c) => {
    if (String(c.tag || '').trim() === target) {
      c.tag = 'General';
      changed++;
    }
  });
  if (changed) saveJapaneseCards(deck);
  if (jpSelectedTopic === target) {
    jpSelectedTopic = '__ALL__';
    jpDeckIndex = 0;
  }
  renderJapaneseDeck();
  renderJpTopicsMenuList();
  showToast(`Tema "${target}" quitado`);
};

function applyTopicAssignmentsToDeck(assignments, userTopics) {
  const fullDeck = getJapaneseDeck();
  const allowedMap = new Map(userTopics.map((t) => [t.toLowerCase(), t]));
  const assignMap = new Map();
  (Array.isArray(assignments) ? assignments : []).forEach((a) => {
    if (!a || a.id === undefined) return;
    const rawTopic = String(a.topic || '').trim().toLowerCase();
    const matched = allowedMap.get(rawTopic) || 'General';
    assignMap.set(String(a.id), matched);
  });
  let matchedCount = 0;
  fullDeck.forEach((c) => {
    const chosen = assignMap.get(String(c.id)) ?? assignMap.get(String(c.num)) ?? 'General';
    c.tag = chosen;
    if (chosen !== 'General') matchedCount++;
  });
  saveJapaneseCards(fullDeck);
  jpDeckIndex = 0;
  renderJapaneseDeck();
  renderJpTopicsMenuList();
  return { total: fullDeck.length, matchedCount };
}

window.sortJapaneseCardsWithTopicsAI = async () => {
  const userTopics = getUserJpTopics();
  const fullDeck = getJapaneseDeck();
  const statusEl = $('jpTopicSortStatus');
  const btn = $('jpSortWithAiBtn');
  if (!fullDeck.length) { showToast('No hay tarjeteros para ordenar'); return; }
  if (!userTopics.length) {
    fullDeck.forEach((c) => { c.tag = 'General'; });
    saveJapaneseCards(fullDeck);
    jpSelectedTopic = '__ALL__';
    jpDeckIndex = 0;
    renderJapaneseDeck();
    renderJpTopicsMenuList();
    showToast('Sin temas agregados: todos los tarjeteros están en Todos los temas');
    return;
  }
  if (btn?.dataset.busy === '1') return;
  if (btn) { btn.dataset.busy = '1'; btn.classList.add('opacity-60'); }
  if (statusEl) {
    statusEl.classList.remove('hidden');
    statusEl.textContent = 'Analizando y ordenando tarjeteros según tus temas...';
  }
  try {
    const compact = fullDeck.map((c) => ({
      id: c.id,
      front: c.front,
      frontSub: c.frontSub,
      back: String(c.back || '').replace(/<[^>]+>/g, ' ').slice(0, 120)
    }));
    const prompt = `Clasifica cada tarjetero únicamente entre estos temas del usuario: ${JSON.stringify(userTopics)}. Si un tarjetero no coincide claramente con ninguno de esos temas, asígnale "General". No inventes temas nuevos. Tarjeteros: ${JSON.stringify(compact)}. Devuelve ÚNICAMENTE JSON: {"assignments": [{"id": string, "topic": string}]}`;
    const parsed = parseAIJson(await geminiCall([{ text: prompt }], { json: true, temperature: 0.2 }));
    const res = applyTopicAssignmentsToDeck(parsed?.assignments, userTopics);
    if (statusEl) {
      statusEl.textContent = `✅ Listo: ${res.matchedCount} asignados a tus temas; el resto quedó en Todos los temas.`;
    }
    showToast('Tarjeteros ordenados según tus temas');
  } catch (e) {
    if (statusEl) statusEl.textContent = e.message;
    showToast(e.message);
  } finally {
    if (btn) { btn.dataset.busy = ''; btn.classList.remove('opacity-60'); }
  }
};

function addJapaneseCards(list, forcedTopic) {
  const deck = getJapaneseDeck();
  const userTopics = getUserJpTopics();
  let added = 0;
  (Array.isArray(list) ? list : []).slice(0, 40).forEach((c, i) => {
    if (!c || !String(c.front || '').trim() || !String(c.back || '').trim()) return;
    const rawTag = forcedTopic ? forcedTopic : String(c.tag || '').trim();
    const matched = userTopics.find((t) => t.toLowerCase() === rawTag.toLowerCase());
    const finalTag = matched || 'General';
    deck.push({
      id: 'jp_' + Date.now() + '_' + i,
      num: String(deck.length + 1).padStart(2, '0'),
      front: c.front, frontSub: c.frontSub || '', back: c.back, tag: finalTag
    });
    added++;
  });
  if (added) { saveJapaneseCards(deck); renderJapaneseDeck(); }
  return added;
}

const DEFAULT_ENGLISH_NOTES = [
  '🇬🇧 <b>Make vs Do:</b> Usa <em>Make</em> cuando creas o produces algo (make a decision, make dinner). Usa <em>Do</em> para tareas, trabajos o acciones generales (do homework, do exercise).',
  '🇬🇧 <b>In / On / At (Tiempo):</b> <em>In</em> para meses/años (in November), <em>On</em> para días específicos (on Monday), <em>At</em> para horas exactas (at 2:30 PM).'
];

function getEnglishQuickNotes() {
  const raw = localStorage.getItem('nutriai_en_quick_notes');
  if (!raw) {
    safeSetItem('nutriai_en_quick_notes', JSON.stringify(DEFAULT_ENGLISH_NOTES));
    return DEFAULT_ENGLISH_NOTES.slice();
  }
  const parsed = safeParse(raw, DEFAULT_ENGLISH_NOTES);
  return Array.isArray(parsed) ? parsed : DEFAULT_ENGLISH_NOTES.slice();
}

function renderEnglishQuickNotes() {
  const box = $('quickNotesList'); if (!box) return;
  const notes = getEnglishQuickNotes();
  if (!notes.length) {
    box.innerHTML = '<div class="text-[11px] text-zinc-500 italic py-1">Sin notas rápidas aún. Agrega una arriba.</div>';
    return;
  }
  box.innerHTML = notes.map((n, idx) => `
    <div class="p-3 bg-zinc-900 rounded-2xl border border-zinc-800 leading-relaxed flex items-start justify-between gap-2">
      <div class="min-w-0 flex-1">${safeRichText(n)}</div>
      <button type="button" onclick="deleteEnglishQuickNote(${idx})" aria-label="Borrar nota" class="text-zinc-500 hover:text-rose-400 text-xs font-bold shrink-0 cursor-pointer">✕</button>
    </div>
  `).join('');
}

window.addEnglishQuickNote = function() {
  const inp = $('newEnglishNoteInput');
  const txt = String(inp?.value || '').trim();
  if (!txt) { showToast('Escribe una nota de inglés'); return; }
  const notes = getEnglishQuickNotes();
  notes.unshift(`🇬🇧 ${esc(txt)}`);
  safeSetItem('nutriai_en_quick_notes', JSON.stringify(notes));
  if (inp) inp.value = '';
  renderEnglishQuickNotes();
  showToast('Nota rápida guardada');
};

window.deleteEnglishQuickNote = function(idx) {
  const notes = getEnglishQuickNotes();
  notes.splice(idx, 1);
  safeSetItem('nutriai_en_quick_notes', JSON.stringify(notes));
  renderEnglishQuickNotes();
  showToast('Nota eliminada');
};

window.toggleFlashcard = () => {
  $('flashcardFront')?.classList.toggle('hidden');
  $('flashcardBack')?.classList.toggle('hidden');
};

window.nextFlashcard = async () => {
  const customTopic = $('customFlashcardTopicInput')?.value.trim();
  if (customTopic && getApiKey()) {
    try {
      const prompt = `Crea una pregunta de micro-repaso de inglés sobre el tema: "${customTopic}". Devuelve ÚNICAMENTE un JSON válido: {"category": string, "front": string, "back": string}.`;
      const res = await geminiCall([{ text: prompt }], { json: true });
      const parsed = parseAIJson(res);
      if (parsed && parsed.front && parsed.back) {
        $('flashcardCategory').textContent = parsed.category || ('Inglés · ' + customTopic);
        $('flashcardFront').textContent = parsed.front;
        $('flashcardBack').textContent = parsed.back;
        $('flashcardFront').classList.remove('hidden');
        $('flashcardBack').classList.add('hidden');
        $('flashcardAnswerInput').value = '';
        $('flashcardResultFeedback').classList.add('hidden');
        showToast('✨ Micro-repaso generado sobre tu tema');
        return;
      }
    } catch (e) {}
  }
  const samples = [
    { front: '¿Qué significa el phrasal verb "give up"?', back: 'Significa rendirse o dejar de intentar algo.', category: 'Inglés · Phrasal Verbs' },
    { front: '¿Cuál es la diferencia entre "borrow" y "lend"?', back: 'Borrow = pedir prestado. Lend = prestar algo a alguien.', category: 'Inglés · Vocabulario' },
    { front: '¿Cuándo usas "much" vs "many"?', back: 'Much para sustantivos incontables (water, time). Many para contables en plural (books, apples).', category: 'Inglés · Gramática' }
  ];
  const random = samples[Math.floor(Math.random() * samples.length)];
  $('flashcardCategory').textContent = random.category;
  $('flashcardFront').textContent = random.front;
  $('flashcardBack').textContent = random.back;
  $('flashcardFront').classList.remove('hidden');
  $('flashcardBack').classList.add('hidden');
  $('flashcardAnswerInput').value = '';
  $('flashcardResultFeedback').classList.add('hidden');
};

function tokenizeWords(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3);
}

window.checkFlashcardAnswer = async () => {
  const ans = $('flashcardAnswerInput')?.value.trim();
  const fb = $('flashcardResultFeedback');
  const question = $('flashcardFront')?.textContent.trim() || '';
  const expected = $('flashcardBack')?.textContent.trim() || '';
  if (!ans || !fb) { showToast('Escribe tu respuesta primero'); return; }

  // Mostrar respuesta correcta en la tarjeta
  $('flashcardBack')?.classList.remove('hidden');

  // Si hay Gemini API key, evaluar semánticamente; si no, evaluación local por palabras clave
  if (getApiKey()) {
    const btn = $('checkFlashcardBtn');
    if (btn) { btn.disabled = true; btn.classList.add('opacity-60'); }
    fb.className = 'text-xs rounded-xl p-2.5 font-medium bg-zinc-900 text-sky-300 border border-zinc-800';
    fb.textContent = 'Evaluando tu respuesta con Gemini...';
    fb.classList.remove('hidden');
    try {
      const prompt = `Evalúa la respuesta de un estudiante de inglés. Pregunta: "${question}". Respuesta esperada: "${expected}". Respuesta del estudiante: "${ans}". Devuelve ÚNICAMENTE JSON: {"verdict": "correct"|"partial"|"wrong", "feedback": string (máx 25 palabras, español, directo)}.`;
      const parsed = parseAIJson(await geminiCall([{ text: prompt }], { json: true, temperature: 0.2 }));
      if (parsed?.verdict) {
        const styles = {
          correct: 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40',
          partial: 'bg-amber-500/20 text-amber-200 border border-amber-500/40',
          wrong: 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
        };
        const icons = { correct: '✅ Correcto:', partial: '🟡 Parcial:', wrong: '❌ Repasar:' };
        fb.className = `text-xs rounded-xl p-2.5 font-medium leading-relaxed ${styles[parsed.verdict] || styles.partial}`;
        fb.textContent = `${icons[parsed.verdict] || '💡'} ${parsed.feedback}`;
        return;
      }
    } catch (e) {
      // Cae a evaluación local si falla red
    } finally {
      if (btn) { btn.disabled = false; btn.classList.remove('opacity-60'); }
    }
  }

  // Evaluación local por coincidencia de palabras clave
  const expTokens = [...new Set(tokenizeWords(expected))];
  const ansTokens = new Set(tokenizeWords(ans));
  const matches = expTokens.filter((w) => ansTokens.has(w)).length;
  const ratio = expTokens.length ? matches / expTokens.length : 0;

  fb.classList.remove('hidden');
  if (ratio >= 0.45) {
    fb.className = 'text-xs rounded-xl p-2.5 font-medium bg-emerald-500/20 text-emerald-300 border border-emerald-500/40';
    fb.textContent = `✅ ¡Buen acierto! Coincidiste con los conceptos clave. Revisa la tarjeta arriba para pulir detalles.`;
  } else if (ratio >= 0.2) {
    fb.className = 'text-xs rounded-xl p-2.5 font-medium bg-amber-500/20 text-amber-200 border border-amber-500/40';
    fb.textContent = `🟡 Respuesta parcial. Compara tu respuesta con la explicación completa que aparece arriba.`;
  } else {
    fb.className = 'text-xs rounded-xl p-2.5 font-medium bg-rose-500/20 text-rose-300 border border-rose-500/40';
    fb.textContent = `❌ Casi, pero conviene repasarlo. Lee la respuesta correcta arriba e inténtalo de nuevo.`;
  }
};

window.generateFlashcardAI = () => { window.nextFlashcard(); };

// === SECCIÓN 7: COMANDO ===
function cmdTasks() { return safeParse(localStorage.getItem('nutriai_cmd_tasks'), []); }
function renderCmdTasks() {
  const list = $('cmdTaskList'); if (!list) return;
  const tasks = cmdTasks();
  $('cmdDoneCount').textContent = `${tasks.length} activas`;
  if (!tasks.length) { list.innerHTML = '<div class="text-xs text-zinc-600 italic text-center py-2">Sin tareas pendientes.</div>'; return; }
  list.innerHTML = tasks.map((t) => `
    <div class="bg-zinc-900/90 border border-zinc-800 p-3 rounded-xl flex flex-col gap-1.5">
      <div class="flex justify-between items-start gap-2">
        <span class="font-medium text-zinc-100 text-sm break-words-custom">${esc(t.text)}</span>
        <button onclick="delCmdTask('${esc(t.id)}')" class="px-2 py-1 rounded-lg bg-zinc-800 text-zinc-400 text-[10px] font-bold cursor-pointer">✕</button>
      </div>
      <span class="text-xs text-indigo-400 font-mono break-words-custom">↳ Primer paso: ${esc(t.atomic)}</span>
    </div>`).join('');
}

window.delCmdTask = (id) => {
  safeSetItem('nutriai_cmd_tasks', JSON.stringify(cmdTasks().filter((x) => x.id !== id)));
  renderCmdTasks();
};

function addCmdTask(text, atomic) {
  text = String(text || '').trim(); atomic = String(atomic || '').trim();
  if (!text || !atomic) { showToast('Completa la meta y su acción atómica'); return false; }
  const tasks = cmdTasks();
  tasks.push({ id: 'cmd_' + Date.now(), text, atomic });
  safeSetItem('nutriai_cmd_tasks', JSON.stringify(tasks));
  renderCmdTasks();
  showToast('Acción blindada en la cola');
  return true;
}

function renderCommand() {
  renderCmdTasks();
  const strat = safeParse(localStorage.getItem('nutriai_cmd_strategy'), {});
  if (strat.domino && $('cmdDomino')) $('cmdDomino').value = strat.domino;
  if (strat.noise && $('cmdNoise')) $('cmdNoise').value = strat.noise;
}

// === CRONÓMETRO ===
window.startRestTimer = (seconds) => {
  clearInterval(restTimerInterval);
  restTimerSeconds = seconds;
  updateRestTimerDisplay();
  restTimerInterval = setInterval(() => {
    restTimerSeconds--;
    updateRestTimerDisplay();
    if (restTimerSeconds <= 0) { clearInterval(restTimerInterval); buzz(120); showToast('⏱️ ¡Tiempo de descanso terminado!'); }
  }, 1000);
};
window.stopRestTimer = () => { clearInterval(restTimerInterval); restTimerSeconds = 0; updateRestTimerDisplay(); };
function updateRestTimerDisplay() {
  const el = $('restTimerDisplay'); if (!el) return;
  el.textContent = `${String(Math.floor(restTimerSeconds / 60)).padStart(2, '0')}:${String(restTimerSeconds % 60).padStart(2, '0')}`;
}

// === FAVORITOS, PERFIL, METAS Y RESPALDO ===
function renderFavorites() {
  const list = $('favoritesList'); if (!list) return;
  const favs = getFavorites();
  if (!favs.length) {
    list.innerHTML = '<div class="text-[11px] text-zinc-600 italic text-center py-2">Aún no tienes frecuentes. Marca "Guardar en Frecuentes" al registrar una comida.</div>';
    return;
  }
  list.innerHTML = favs.map((f) => `<div class="flex items-center justify-between gap-2 bg-zinc-900/85 border border-zinc-800 rounded-2xl p-2.5 text-xs"><div class="min-w-0"><div class="font-bold text-white truncate break-words-custom">${esc(f.name)}</div><div class="text-zinc-400 text-[10px]">${esc(f.calories)} kcal · ${esc(f.protein)}g P</div></div><div class="flex items-center gap-1.5 shrink-0"><button onclick="quickAddFav('${esc(f.id)}')" class="px-3 py-1 rounded-xl bg-emerald-500/20 text-emerald-400 font-bold cursor-pointer">+ Añadir</button><button onclick="deleteFav('${esc(f.id)}')" aria-label="Quitar de frecuentes" class="px-2 py-1 text-zinc-500 hover:text-red-400 font-bold cursor-pointer">✕</button></div></div>`).join('');
}
window.deleteFav = (id) => {
  safeSetItem('nutriai_favorites', JSON.stringify(getFavorites().filter((f) => f.id !== id)));
  renderFavorites();
};
window.quickAddFav = (id) => {
  const f = getFavorites().find((x) => x.id === id); if (!f) return;
  cancelMealEdit();
  fillFoodForm(f);
  pendingIngredients = Array.isArray(f.ingredients) ? f.ingredients.slice() : [];
  switchTab('add');
};

function loadProfileForm() {
  const p = getProfile();
  if ($('profName')) $('profName').value = p.name;
  if ($('profAge')) $('profAge').value = p.age;
  if ($('profHeight')) $('profHeight').value = p.height;
  if ($('profWeight')) $('profWeight').value = p.weight;
  if ($('profPhase')) $('profPhase').value = p.phase;
  if ($('profSplit')) $('profSplit').value = p.split;
  if ($('profStudy')) $('profStudy').value = p.studyFocus;
}

bindClick('saveProfileBtn', () => {
  const cur = getProfile();
  const next = {
    name: ($('profName')?.value || '').trim() || cur.name,
    age: Number($('profAge')?.value) || cur.age,
    height: Number($('profHeight')?.value) || cur.height,
    weight: Number($('profWeight')?.value) || cur.weight,
    phase: ($('profPhase')?.value || '').trim() || cur.phase,
    split: ($('profSplit')?.value || '').trim() || cur.split,
    studyFocus: ($('profStudy')?.value || '').trim() || cur.studyFocus
  };
  saveProfile(next);
  loadProfileForm();
  renderHomeSummary();
  showToast('Perfil actualizado para todos los prompts de IA');
});

function loadGoalsForm() {
  const g = getGoals();
  $('goalCalInput').value = g.calories;
  $('goalProInput').value = g.protein;
  $('goalCarbInput').value = g.carbs;
  $('goalFatInput').value = g.fat;
  $('goalFiberInput').value = g.fiber;
  $('goalWaterInput').value = g.water;
}

function renderBackupReminder() {
  const el = $('backupReminderText'); if (!el) return;
  const ts = getLastBackupTs();
  if (!ts) {
    el.textContent = 'Aún no has descargado un respaldo local (.json)';
    el.className = 'text-[10px] text-amber-300';
    return;
  }
  const days = Math.floor((Date.now() - ts) / (24 * 3600 * 1000));
  if (days <= 0) {
    el.textContent = 'Último respaldo descargado hoy';
    el.className = 'text-[10px] text-emerald-400';
  } else {
    el.textContent = `Último respaldo hace ${days} día${days === 1 ? '' : 's'}`;
    el.className = days >= 7 ? 'text-[10px] text-amber-300' : 'text-[10px] text-zinc-400';
  }
}

function exportBackup() {
  const data = { schema: SCHEMA, exportedAt: new Date().toISOString() };
  BACKUP_KEYS.forEach((k) => { data[k] = localStorage.getItem(k); });
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = `nutriai_respaldo_${localDateKey()}.json`; a.click();
  URL.revokeObjectURL(url);
  recordBackupTs(Date.now());
  renderBackupReminder();
  showToast('Respaldo descargado');
}

function importBackup(event) {
  const file = event.target.files[0]; if (!file) return;
  const reader = new FileReader();
  reader.onload = (e) => {
    try {
      const data = JSON.parse(e.target.result);
      BACKUP_KEYS.forEach((k) => { if (typeof data[k] === 'string' && data[k]) safeSetItem(k, data[k]); });
      localHabiticaTasks = safeParse(localStorage.getItem('nutriai_hab_local'), HAB_SEED);
      renderFavorites(); renderTrainerHistory(); loadProfileForm();
      showToast('¡Respaldo cargado con éxito!');
      switchTab('home');
    } catch (err) { showToast('Archivo no válido'); }
  };
  reader.readAsText(file);
}

// === DELEGACIÓN DE EVENTOS ===
document.addEventListener('click', (e) => {
  const tabTrigger = e.target.closest('[data-tab]');
  if (tabTrigger) { switchTab(tabTrigger.getAttribute('data-tab')); return; }

  const habSubBtn = e.target.closest('[data-habsub]');
  if (habSubBtn) { switchHabSubTab(habSubBtn.getAttribute('data-habsub')); return; }

  const gymSubBtn = e.target.closest('[data-gymsub]');
  if (gymSubBtn) {
    const sub = gymSubBtn.getAttribute('data-gymsub');
    document.querySelectorAll('.gym-sub').forEach((el) => el.classList.add('hidden'));
    $(`gymSub-${sub}`)?.classList.remove('hidden');
    document.querySelectorAll('.gym-sub-btn').forEach((b) => b.className = 'gym-sub-btn py-2 rounded-xl text-xs font-bold text-zinc-400 hover:text-white transition cursor-pointer');
    gymSubBtn.className = 'gym-sub-btn py-2 rounded-xl text-xs font-bold bg-emerald-500 text-zinc-950 transition cursor-pointer';
    return;
  }

  const cmdSubBtn = e.target.closest('[data-cmdsub]');
  if (cmdSubBtn) {
    const sub = cmdSubBtn.getAttribute('data-cmdsub');
    ['exec', 'strat', 'sec'].forEach((s) => {
      $('cmd-' + s)?.classList.toggle('hidden', s !== sub);
      const b = document.querySelector(`[data-cmdsub="${s}"]`);
      if (b) b.className = 'py-2 text-xs font-semibold rounded-xl transition cursor-pointer ' + (s === sub ? 'bg-indigo-600 text-white' : 'text-zinc-400 hover:text-zinc-200');
    });
    return;
  }

  const chartBtn = e.target.closest('[data-chart]');
  if (chartBtn) {
    activeProgressChart = chartBtn.getAttribute('data-chart');
    document.querySelectorAll('.chart-tab-btn').forEach((b) => b.className = 'chart-tab-btn px-2 py-1 rounded-lg text-[10px] font-bold text-zinc-400 cursor-pointer');
    chartBtn.className = 'chart-tab-btn px-2 py-1 rounded-lg text-[10px] font-bold bg-emerald-500 text-zinc-950 cursor-pointer';
    renderProgressChart();
    return;
  }

});

// === DESGLOSE DE INGREDIENTES ===
function normalizeIngredients(list) {
  if (!Array.isArray(list)) return [];
  const n = (v) => Math.max(0, Number(v) || 0);
  return list.filter((i) => i && String(i.name || '').trim()).slice(0, 30).map((i) => ({
    name: String(i.name).trim().slice(0, 80), amount: String(i.amount ?? '').trim().slice(0, 40),
    calories: n(i.calories), protein: n(i.protein), carbs: n(i.carbs), fat: n(i.fat), fiber: n(i.fiber)
  }));
}

function mealDetailHtml(m) {
  const n = (v) => Number(v) || 0;
  const kcal = n(m.calories), p = n(m.protein), c = n(m.carbs), f = n(m.fat), fi = n(m.fiber);
  const tot = (p * 4 + c * 4 + f * 9) || 1;
  const pc = (kc) => Math.round(kc / tot * 100);
  const bar = (label, g, kc, color, txt) => `<div class="space-y-1"><div class="flex justify-between text-[11px]"><span class="${txt} font-semibold">${label}</span><span class="text-zinc-300">${Math.round(g)} g · ${Math.round(kc)} kcal · ${pc(kc)}%</span></div><div class="w-full h-1.5 bg-zinc-800 rounded-full overflow-hidden"><div class="h-full ${color} rounded-full" style="width:${pc(kc)}%"></div></div></div>`;
  const ings = Array.isArray(m.ingredients) ? m.ingredients : [];
  const rows = ings.map((i) => `<div class="flex items-start justify-between gap-2 py-1.5 border-b border-zinc-800/70 last:border-0"><div class="min-w-0"><div class="text-zinc-100 font-semibold break-words-custom">${esc(i.name)}</div><div class="text-[10px] text-zinc-500">${esc(i.amount)}</div></div><div class="text-right shrink-0"><div class="text-white font-bold">${Math.round(n(i.calories))} kcal</div><div class="text-[10px] text-zinc-400">${Math.round(n(i.protein))}P · ${Math.round(n(i.carbs))}C · ${Math.round(n(i.fat))}G${n(i.fiber) ? ` · ${Math.round(n(i.fiber))}F` : ''}</div></div></div>`).join('');
  const idq = esc(m.id);
  return `
    <div class="grid grid-cols-5 gap-1.5 text-center">
      <div class="bg-zinc-900 rounded-xl py-1.5"><div class="text-[9px] text-emerald-400 font-semibold">Kcal</div><div class="font-bold text-white">${Math.round(kcal)}</div></div>
      <div class="bg-zinc-900 rounded-xl py-1.5"><div class="text-[9px] text-sky-400 font-semibold">Prot</div><div class="font-bold text-white">${Math.round(p)}g</div></div>
      <div class="bg-zinc-900 rounded-xl py-1.5"><div class="text-[9px] text-amber-400 font-semibold">Carb</div><div class="font-bold text-white">${Math.round(c)}g</div></div>
      <div class="bg-zinc-900 rounded-xl py-1.5"><div class="text-[9px] text-pink-400 font-semibold">Grasa</div><div class="font-bold text-white">${Math.round(f)}g</div></div>
      <div class="bg-zinc-900 rounded-xl py-1.5"><div class="text-[9px] text-emerald-300 font-semibold">Fibra</div><div class="font-bold text-white">${Math.round(fi)}g</div></div>
    </div>
    <div class="space-y-2">
      ${bar('Proteína', p, p * 4, 'bg-sky-400', 'text-sky-400')}
      ${bar('Carbohidratos', c, c * 4, 'bg-amber-400', 'text-amber-400')}
      ${bar('Grasas', f, f * 9, 'bg-pink-400', 'text-pink-400')}
    </div>
    <div>
      <div class="flex items-center justify-between mb-1">
        <span class="text-[11px] font-bold text-white">Ingredientes${ings.length ? ` (${ings.length})` : ''}</span>
        <button type="button" onclick="event.stopPropagation(); breakdownMeal('${idq}')" class="text-[10px] bg-emerald-500/15 border border-zinc-800/80 text-emerald-300 px-2.5 py-1 rounded-lg font-bold cursor-pointer active:scale-95">${ings.length ? '🔄 Volver a desglosar' : '✨ Desglosar con IA'}</button>
      </div>
      ${rows || '<div class="text-[11px] text-zinc-500 italic">Aún sin desglose de ingredientes. Toca "Desglosar con IA" para estimarlos.</div>'}
    </div>`;
}

window.toggleMealDetail = (id) => {
  const el = $('mealDetail_' + id); if (!el) return;
  const open = el.classList.toggle('hidden') === false;
  if (open) openMealIds.add(id); else openMealIds.delete(id);
  const chev = $('mealChev_' + id); if (chev) chev.textContent = open ? '▲' : '▼';
};

window.breakdownMeal = async (id) => {
  const logs = getLogs();
  const m = ((logs[currentDate] || {}).meals || []).find((x) => x.id === id); if (!m) return;
  const box = $('mealDetail_' + id);
  if (box) box.innerHTML = '<div class="text-[11px] text-emerald-300 p-2">Desglosando ingredientes con Gemini...</div>';
  try {
    const prompt = `Desglosa este platillo en sus ingredientes y devuelve ÚNICAMENTE un JSON válido: {"ingredients": [{"name": string, "amount": string, "calories": number, "protein": number, "carbs": number, "fat": number, "fiber": number}]}. Platillo: ${m.name}. Porción: ${m.portion || '1 porción'}. Totales: ${Math.round(m.calories)} kcal, ${Math.round(m.protein)} g proteína.`;
    const parsed = parseAIJson(await geminiCall([{ text: prompt }], { json: true }));
    const ings = normalizeIngredients(parsed?.ingredients);
    if (!ings.length) throw new Error('La IA no devolvió ingredientes.');
    const fresh = getLogs(), mm = ((fresh[currentDate] || {}).meals || []).find((x) => x.id === id);
    if (mm) { mm.ingredients = ings; saveLogs(fresh); }
    showToast('Ingredientes desglosados');
  } catch (e) { showToast(e.message); }
  renderDashboard();
};

// === ENTRENADOR IA ===
const TRAINER_HIST_KEY = 'nutriai_trainer_history';
function trainerHistory() { const v = safeParse(localStorage.getItem(TRAINER_HIST_KEY), []); return Array.isArray(v) ? v : []; }

function renderTrainerHistory() {
  const box = $('trainerHistoryContainer'); if (!box) return;
  const btn = $('toggleTrainerHistoryBtn');
  if (btn) btn.textContent = showTrainerHistory ? '👁️ Ocultar chats' : '👁️ Mostrar chats';
  if (!showTrainerHistory) { box.innerHTML = ''; return; }
  const h = trainerHistory().slice().reverse();
  box.innerHTML = h.length ? h.map((e) => `
    <div class="bg-[#121215] border border-zinc-800 rounded-2xl p-3 space-y-1.5 text-xs">
      <div class="text-[10px] text-zinc-500">${esc(new Date(e.ts).toLocaleString('es-MX', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))}${e.file ? ' · 📎 ' + esc(e.file) : ''}</div>
      <div class="text-zinc-300"><span class="text-sky-400 font-semibold">Tú:</span> ${esc(e.prompt || '(solo archivo)')}</div>
      <div class="text-zinc-200 whitespace-pre-line leading-relaxed"><span class="text-emerald-400 font-semibold">IA:</span> ${esc(e.reply)}</div>
    </div>`).join('') : '<div class="text-[11px] text-zinc-600 italic text-center py-2">Aún no hay conversaciones.</div>';
}

function sanitizeRoutine(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  const cur = getRoutine(), out = {}; let changed = 0;
  WEEK_DAYS.forEach((d) => {
    const arr = obj[d];
    if (Array.isArray(arr) && arr.length) {
      const usedIds = new Set();
      out[d] = arr.slice(0, 12).map((e, i) => {
        const name = String((e && e.name) || 'Ejercicio').slice(0, 80);
        const weight = Math.max(0, Number(e && e.weight) || 0);
        const prev = (cur[d] || []).find((x) => String(x.name).trim().toLowerCase() === name.trim().toLowerCase());
        let id = String((e && e.id) || (prev && prev.id) || ('ex_' + Date.now() + '_' + i));
        if (usedIds.has(id)) id = 'ex_' + Date.now() + '_' + i + '_' + Math.random().toString(36).slice(2, 5);
        usedIds.add(id);
        return {
          id, name, weight,
          reps: String((e && e.reps) ?? '-').slice(0, 12),
          sets: Math.max(0, Math.round(Number(e && e.sets) || 0)),
          notes: String((e && e.notes) || '').slice(0, 120),
          lastUpdated: (prev && Number(prev.weight) === weight && prev.lastUpdated) ? prev.lastUpdated : Date.now()
        };
      });
      changed++;
    } else out[d] = cur[d] || [];
  });
  return changed ? out : null;
}

function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] || '');
    r.onerror = () => reject(r.error || new Error('No se pudo leer el archivo.'));
    r.readAsDataURL(file);
  });
}

function clearTrainerAttachment() {
  trainerAttachmentBase64 = trainerAttachmentMime = trainerAttachmentName = trainerAttachmentText = null;
  $('trainerAttachmentPreview')?.classList.add('hidden');
  if ($('trainerFileInput')) $('trainerFileInput').value = '';
}

$('trainerFileInput')?.addEventListener('change', async (e) => {
  const file = e.target.files[0]; if (!file) return;
  trainerAttachmentBase64 = trainerAttachmentMime = trainerAttachmentName = trainerAttachmentText = null;
  if (file.size > 15 * 1024 * 1024) { showToast('El archivo pesa más de 15 MB'); e.target.value = ''; return; }
  try {
    const isText = /\.(txt|csv|json)$/i.test(file.name) || String(file.type).startsWith('text/');
    const isImage = String(file.type).startsWith('image/');
    if (isText) trainerAttachmentText = (await file.text()).slice(0, 20000);
    else if (isImage) { const d = await fileToResizedDataUrl(file, 1600, 0.85); trainerAttachmentBase64 = d.split(',')[1]; trainerAttachmentMime = 'image/jpeg'; }
    else { trainerAttachmentBase64 = await readFileAsBase64(file); trainerAttachmentMime = file.type || 'application/pdf'; }
    trainerAttachmentName = file.name;
    $('trainerAttachmentName').textContent = file.name;
    if ($('trainerAttachmentIcon')) $('trainerAttachmentIcon').textContent = isImage ? '🖼️' : '📄';
    $('trainerAttachmentPreview')?.classList.remove('hidden');
  } catch (err) { showToast(err.message || 'No se pudo cargar el archivo'); clearTrainerAttachment(); }
});

bindClick('clearTrainerAttachmentBtn', clearTrainerAttachment);

bindClick('trainerSendBtn', async () => {
  const input = $('trainerPromptInput');
  const text = (input?.value || '').trim();
  if (!text && !trainerAttachmentBase64 && !trainerAttachmentText) { showToast('Escribe una instrucción'); return; }
  const btn = $('trainerSendBtn');
  if (btn?.dataset.busy === '1') return;
  if (btn) { btn.dataset.busy = '1'; btn.classList.add('opacity-60'); }
  const box = $('trainerResponseBox'), out = $('trainerResponseText');
  if (box) box.classList.remove('hidden'); if (out) out.textContent = 'Consultando a Gemini...';
  const fileName = trainerAttachmentName || '';
  try {
    const recentHist = getGymHistory().slice(-15);
    const userTopics = getUserJpTopics();
    const compactDeck = getJapaneseDeck().map((c) => ({
      id: c.id,
      num: c.num,
      front: c.front,
      frontSub: c.frontSub,
      tag: c.tag
    }));
    const prompt = `Entrenador y tutor de estudio para: ${profilePromptContext()}. Responde siempre en español claro.
REGLAS ESTRICTAS DE TEMAS:
- Tú NUNCA agregas ni quitas temas del selector de temas. Los únicos temas disponibles son los que el usuario configuró en "userTopics": ${JSON.stringify(userTopics)}.
- Si el usuario pide analizar y asignar los tarjeteros existentes ("assignments"), revisa TODAS las fichas en "existingCards" y devuelve "assignments": [{"id": string, "topic": string}] usando ÚNICAMENTE un nombre exacto de "userTopics" (o "General" si no corresponde a ninguno).
- Si el usuario pide crear fichas nuevas ("cards"), pon "tag" solo si coincide con alguno de "userTopics"; de lo contrario usa "General".

Rutina actual: ${JSON.stringify(getRoutine())}.
Últimas sesiones: ${JSON.stringify(recentHist)}.
Temas configurados por el usuario: ${JSON.stringify(userTopics)}.
Fichas actuales en tarjetero (${compactDeck.length} fichas): ${JSON.stringify(compactDeck)}.

Devuelve ÚNICAMENTE JSON válido:
{"reply": string, "routine": objeto|null, "cards": array|null, "assignments": array|null}
Donde "assignments" es [{"id": string, "topic": string}] y "cards" es [{"front": string, "frontSub": string, "back": string, "tag": string}].
Usuario: ${text || '(revisa el archivo adjunto)'}`;
    const parts = [{ text: prompt + (trainerAttachmentText ? `\n\nArchivo adjunto (${fileName}):\n${trainerAttachmentText}` : '') }];
    if (trainerAttachmentBase64) parts.push({ inlineData: { mimeType: trainerAttachmentMime, data: trainerAttachmentBase64 } });
    const raw = await geminiCall(parts, { json: true });
    const parsed = parseAIJson(raw);
    const reply = String(parsed?.reply || raw).trim();
    let extra = '';
    if (parsed?.routine) {
      const newR = sanitizeRoutine(parsed.routine);
      if (newR) { safeSetItem('nutriai_weekly_routine', JSON.stringify(newR)); renderRoutineView(); extra += '\n\n✅ Rutina actualizada.'; }
    }
    if (Array.isArray(parsed?.assignments) && parsed.assignments.length) {
      const res = applyTopicAssignmentsToDeck(parsed.assignments, userTopics);
      extra += `\n\n✅ Tarjeteros analizados: ${res.matchedCount} asignados a tus temas y el resto en Todos los temas.`;
    }
    if (parsed?.cards) {
      const added = addJapaneseCards(parsed.cards);
      if (added) extra += `\n\n✅ ${added} ficha(s) agregadas a Tango-Cho.`;
    }
    if (out) out.innerHTML = `<div class="whitespace-pre-line">${esc(reply + extra)}</div>`;
    const hist = trainerHistory(); hist.push({ ts: Date.now(), prompt: text, file: fileName, reply });
    safeSetItem(TRAINER_HIST_KEY, JSON.stringify(hist.slice(-30)));
    if (input) input.value = '';
    clearTrainerAttachment();
    renderTrainerHistory();
  } catch (e) {
    if (out) out.innerHTML = `<div class="text-red-400">${esc(e.message)}</div>`;
  } finally {
    if (btn) { btn.dataset.busy = ''; btn.classList.remove('opacity-60'); }
  }
});

bindClick('toggleTrainerHistoryBtn', () => { showTrainerHistory = !showTrainerHistory; renderTrainerHistory(); });
bindClick('clearTrainerHistoryBtn', () => { localStorage.removeItem(TRAINER_HIST_KEY); renderTrainerHistory(); showToast('Historial borrado'); });

bindClick('updateTipsBtn', async () => {
  const box = $('aiTipsContainer');
  if (box) box.innerHTML = '<div class="p-3 bg-zinc-900 rounded-2xl border border-zinc-800 text-emerald-300">Analizando estancamiento de pesos y progresión con Gemini...</div>';
  try {
    const prompt = `Perfil: ${profilePromptContext()}. Rutina: ${JSON.stringify(getRoutine())}. Historial reciente: ${JSON.stringify(getGymHistory().slice(-20))}. Da 4 consejos concretos sobre sobrecarga progresiva y estancamiento. Devuelve ÚNICAMENTE JSON: {"tips": [string]}.`;
    const parsed = parseAIJson(await geminiCall([{ text: prompt }], { json: true }));
    const tips = parsed?.tips || ['Sube 2.5 kg en tus ejercicios principales cuando completes todas las repeticiones.', `Asegura ${getGoals().protein}g de proteína diaria para recuperar tus fibras musculares.`];
    box.innerHTML = tips.map((t) => `<div class="p-3 bg-zinc-900 rounded-2xl border border-zinc-800 leading-relaxed">💡 ${esc(t)}</div>`).join('');
    showToast('Tips actualizados');
  } catch (e) {
    if (box) box.innerHTML = `<div class="p-3 bg-zinc-900 rounded-2xl text-red-400">${esc(e.message)}</div>`;
  }
});

// === AJUSTES, MODAL CREDENCIALES + SELECTOR MODELO ===
function loadSettings() {
  const st = getSettings();
  if ($('setAutoHab')) $('setAutoHab').checked = !!st.autoHab;
  if ($('setVibrate')) $('setVibrate').checked = !!st.vibrate;
}
function saveSettingsFromUI() {
  safeSetItem('nutriai_settings', JSON.stringify({ autoHab: !!$('setAutoHab')?.checked, vibrate: !!$('setVibrate')?.checked }));
  showToast('Ajustes guardados');
}
bindEvent('setAutoHab', 'change', saveSettingsFromUI);
bindEvent('setVibrate', 'change', saveSettingsFromUI);

function updatePushBtn() {
  const btn = $('pushPermBtn');
  if (btn && 'Notification' in window && Notification.permission === 'granted') {
    btn.textContent = 'Activadas ✅';
    btn.className = 'px-3 py-1.5 rounded-xl bg-emerald-600 text-white font-bold text-xs';
  }
}

bindClick('homePhraseBtn', () => {
  updateDynamicMotivationalPhrase(true);
});

function loadApiForm() {
  if ($('apiKeyInput')) $('apiKeyInput').value = localStorage.getItem('nutriai_gemini_key') || '';
  if ($('geminiModelSelect')) $('geminiModelSelect').value = getGeminiModel();
  if ($('geminiFreeOnlyCheck')) $('geminiFreeOnlyCheck').checked = isFreeOnlyMode();
  const c = getHabCreds();
  if ($('modalHabUidInput')) $('modalHabUidInput').value = c.uid;
  if ($('modalHabTokenInput')) $('modalHabTokenInput').value = c.token;
}

window.openApiModal = () => switchTab('apis');
window.closeApiModal = () => switchTab('home');

bindClick('saveApiKeyBtn', () => {
  const k = $('apiKeyInput').value.trim();
  if (k) safeSetItem('nutriai_gemini_key', k); else localStorage.removeItem('nutriai_gemini_key');
  if ($('geminiModelSelect')) setGeminiModel($('geminiModelSelect').value);
  if ($('geminiFreeOnlyCheck')) setFreeOnlyMode(!!$('geminiFreeOnlyCheck').checked);
  const uid = $('modalHabUidInput').value.trim(), tok = $('modalHabTokenInput').value.trim();
  if (uid) safeSetItem('nutriai_hab_uid', uid); else localStorage.removeItem('nutriai_hab_uid');
  if (tok) safeSetItem('nutriai_hab_token', tok); else localStorage.removeItem('nutriai_hab_token');
  refreshAiStatus(); updateHabBadge();
  switchTab('home');
  showToast('Credenciales y modelo guardados');
  if (uid && tok) syncHabitica();
});

// --- Código de barras ---
bindClick('bcSearchBtn', () => searchOpenFoodFacts($('barcodeInput').value));
bindClick('bcScanBtn', startBarcodeScanner);
bindClick('scanCloseBtn', stopBarcodeScanner);
$('barcodeInput')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); searchOpenFoodFacts(e.target.value); } });

// --- Foto + análisis inteligente ---
function fileToResizedDataUrl(file, maxSide = 1280, quality = 0.85) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file); const img = new Image();
    img.onload = () => {
      const sc = Math.min(1, maxSide / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.width * sc)); c.height = Math.max(1, Math.round(img.height * sc));
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('No se pudo leer la imagen.')); };
    img.src = url;
  });
}

function renderFoodImagePreviews() {
  const container = $('imagePreviewContainer');
  const grid = $('imagePreviewGrid');
  const lbl = $('imageCountLabel');
  if (!container || !grid) return;
  if (!uploadedImages.length) {
    container.classList.add('hidden');
    grid.innerHTML = '';
    if ($('photoBtnLabel')) $('photoBtnLabel').textContent = 'Subir Foto';
    return;
  }
  container.classList.remove('hidden');
  if (lbl) {
    lbl.textContent = uploadedImages.length === 1
      ? '1 foto lista'
      : `${uploadedImages.length} fotos listas`;
  }
  if ($('photoBtnLabel')) {
    $('photoBtnLabel').textContent = uploadedImages.length === 1
      ? '1 foto (añadir más)'
      : `${uploadedImages.length} fotos listas`;
  }
  grid.innerHTML = uploadedImages.map((im, idx) => `
    <div class="relative rounded-xl overflow-hidden border border-zinc-800 bg-zinc-950 aspect-[4/3]">
      <img src="${im.dataUrl}" alt="Foto ${idx + 1}" class="w-full h-full object-cover" />
      <button type="button" onclick="removeFoodImageAt(${idx})" aria-label="Quitar foto ${idx + 1}" class="absolute top-1.5 right-1.5 bg-black/80 text-white rounded-full w-6 h-6 flex items-center justify-center text-[11px] font-bold cursor-pointer">✕</button>
    </div>
  `).join('');
}

window.removeFoodImageAt = (idx) => {
  uploadedImages.splice(idx, 1);
  renderFoodImagePreviews();
};

function clearFoodImage() {
  uploadedImages = [];
  if ($('foodImageInput')) $('foodImageInput').value = '';
  renderFoodImagePreviews();
}

function clearAnalysisInputs() {
  analysisSeq++;
  if ($('aiPromptInput')) $('aiPromptInput').value = '';
  clearFoodImage();
  if ($('barcodeInput')) $('barcodeInput').value = '';
  if ($('bcHint')) $('bcHint').textContent = 'Escanea o ingresa el código UPC/EAN para consultar Open Food Facts al instante.';
  const fb = $('aiFeedback'); if (fb) { fb.classList.add('hidden'); fb.textContent = ''; }
  const btn = $('analyzeBtn'); if (btn) { btn.dataset.busy = ''; btn.classList.remove('opacity-60'); }
  pendingIngredients = [];
}

window.applyPortionMultiplier = function() {
  const mult = Number($('portionScaleInput')?.value);
  if (!(mult > 0 && mult <= 20)) { showToast('Ingresa un multiplicador válido'); return; }
  const scaleNum = (id) => {
    const el = $(id); if (!el) return;
    const cur = Number(el.value) || 0;
    el.value = String(Math.max(0, Math.round(cur * mult)));
  };
  scaleNum('foodCal');
  scaleNum('foodPro');
  scaleNum('foodCarb');
  scaleNum('foodFat');
  scaleNum('foodFiber');
  const pEl = $('foodPortion');
  if (pEl && mult !== 1) {
    const baseP = (pEl.value || '1 porción').trim();
    pEl.value = `${baseP} (×${mult})`;
  }
  if ($('portionScaleInput')) $('portionScaleInput').value = '1';
  showToast(`Valores escalados ×${mult}`);
};

function resetFoodForm() {
  ['foodName', 'foodCal', 'foodPro', 'foodCarb', 'foodFat', 'foodFiber'].forEach((id) => { if ($(id)) $(id).value = ''; });
  if ($('foodPortion')) $('foodPortion').value = '1 porción';
  if ($('saveAsFavorite')) $('saveAsFavorite').checked = false;
}

function fillFoodForm(o) {
  const n = (v) => Math.max(0, Math.round(Number(v) || 0));
  $('foodName').value = o.name || ''; $('foodPortion').value = o.portion || '1 porción';
  $('foodCal').value = n(o.calories); $('foodPro').value = n(o.protein); $('foodCarb').value = n(o.carbs);
  $('foodFat').value = n(o.fat); $('foodFiber').value = n(o.fiber);
  pendingIngredients = [];
}

$('foodImageInput')?.addEventListener('change', async (e) => {
  const files = Array.from(e.target.files || []);
  if (!files.length) return;
  const room = Math.max(0, 6 - uploadedImages.length);
  if (!room) { showToast('Máximo 6 fotos por análisis'); e.target.value = ''; return; }
  try {
    for (const file of files.slice(0, room)) {
      const dataUrl = await fileToResizedDataUrl(file, 1280, 0.85);
      uploadedImages.push({
        base64: dataUrl.split(',')[1],
        mime: 'image/jpeg',
        dataUrl
      });
    }
    if (files.length > room) showToast(`Se agregaron ${room} fotos (límite 6 por análisis)`);
    renderFoodImagePreviews();
  } catch (err) { showToast(err.message || 'No se pudo cargar una de las fotos'); }
  finally { e.target.value = ''; }
});
bindClick('clearImageBtn', clearFoodImage);
bindClick('analyzeBtn', analyzeFoodWithAI);

bindClick('saveFoodBtn', () => {
  const num = (id) => Math.max(0, Number($(id)?.value) || 0);
  const name = ($('foodName')?.value || '').trim();
  if (!name) { showToast('Ponle nombre al platillo'); return; }
  const protein = num('foodPro'), carbs = num('foodCarb'), fat = num('foodFat'), fiber = num('foodFiber');
  let calories = num('foodCal');
  if (!calories) calories = Math.round(protein * 4 + carbs * 4 + fat * 9);
  if (!calories && !protein && !carbs && !fat) { showToast('Agrega las kcal o los macros'); return; }
  const portion = ($('foodPortion')?.value || '').trim() || '1 porción';

  const logs = getLogs();
  if (!logs[currentDate]) logs[currentDate] = { meals: [], water: 0 };
  if (!Array.isArray(logs[currentDate].meals)) logs[currentDate].meals = [];

  let savedMsg = '';
  if (editingMealId) {
    const idx = logs[currentDate].meals.findIndex((m) => m.id === editingMealId);
    if (idx >= 0) {
      const origTs = logs[currentDate].meals[idx].ts || Date.now();
      const autoType = inferMealTypeByHour(origTs);
      logs[currentDate].meals[idx] = {
        ...logs[currentDate].meals[idx],
        type: autoType, name, portion, calories, protein, carbs, fat, fiber,
        ingredients: pendingIngredients.slice()
      };
      savedMsg = `✏️ ${name} actualizada (${autoType})`;
    }
    cancelMealEdit();
  } else {
    const nowTs = Date.now();
    const autoType = inferMealTypeByHour(nowTs);
    const meal = {
      id: 'm_' + nowTs + '_' + Math.random().toString(36).slice(2, 6),
      type: autoType, name, portion, calories, protein, carbs, fat, fiber,
      ingredients: pendingIngredients.slice(), ts: nowTs
    };
    logs[currentDate].meals.push(meal);
    savedMsg = `✅ ${name} guardada en ${autoType} (${formatMealTime(nowTs)})` + (currentDate !== localDateKey() ? ` · ${currentDate}` : '');
  }
  saveLogs(logs);

  if ($('saveAsFavorite')?.checked) {
    const favs = getFavorites().slice();
    const i = favs.findIndex((f) => String(f.name).toLowerCase() === name.toLowerCase());
    const fav = { id: i >= 0 ? favs[i].id : 'fav_' + Date.now(), name, portion, calories, protein, carbs, fat, fiber, ingredients: pendingIngredients.slice() };
    if (i >= 0) favs[i] = fav; else favs.push(fav);
    safeSetItem('nutriai_favorites', JSON.stringify(favs));
    renderFavorites();
  }

  resetFoodForm();
  clearAnalysisInputs();
  refreshTodayView(); buzz();
  showToast(savedMsg);
});

// --- Día, agua, peso, metas ---
bindClick('prevDateBtn', () => { currentDate = shiftDateKey(currentDate, -1); refreshTodayView(); });
bindClick('nextDateBtn', () => {
  if (currentDate >= localDateKey()) { showToast('Ya estás en hoy'); return; }
  currentDate = shiftDateKey(currentDate, 1); refreshTodayView();
});

async function autoCompleteWaterHabit() {
  const flag = 'nutriai_autohab_water_' + localDateKey();
  if (localStorage.getItem(flag)) return;
  const creds = getHabCreds();
  try {
    if (creds.uid && creds.token) {
      const res = await fetch('https://habitica.com/api/v3/tasks/user', { headers: habHeaders() });
      const data = await res.json();
      const t = (data.data || []).find((x) => /agua/i.test(x.text) && (x.type === 'habit' || (x.type === 'daily' && !x.completed)));
      if (t) {
        await fetch(`https://habitica.com/api/v3/tasks/${encodeURIComponent(t.id)}/score/up`, { method: 'POST', headers: habHeaders() });
        safeSetItem(flag, '1'); showToast('✅ Tarea de agua completada en Habitica');
      }
    } else {
      const t = localHabiticaTasks.find((x) => /agua/i.test(x.text) && !x.completed);
      if (t) {
        t.completed = true; safeSetItem('nutriai_hab_local', JSON.stringify(localHabiticaTasks));
        safeSetItem(flag, '1'); showToast('✅ Tarea de agua completada');
      }
    }
  } catch (e) {}
}

function changeWater(delta) {
  const logs = getLogs();
  const day = logs[currentDate] || (logs[currentDate] = { meals: [], water: 0 });
  if (!Array.isArray(day.meals)) day.meals = [];
  const before = Number(day.water) || 0;
  const after = Math.max(0, Math.round((before + delta) * 100) / 100);
  day.water = after; saveLogs(logs); refreshTodayView();
  const goal = getGoals().water;
  if (delta > 0 && before < goal && after >= goal) {
    showToast('💧 ¡Meta de agua cumplida!'); buzz(80);
    if (getSettings().autoHab) autoCompleteWaterHabit();
  }
}
bindClick('waterMinusBtn', () => changeWater(-0.25));
bindClick('waterPlus250Btn', () => changeWater(0.25));
bindClick('waterPlus500Btn', () => changeWater(0.5));

function renderWeightCard() {
  const deltaEl = $('weightDelta'), spark = $('weightSpark'); if (!deltaEl || !spark) return;
  const log = getWeightLog(), keys = Object.keys(log).filter((k) => Number(log[k]) > 0).sort();
  if (!keys.length) { deltaEl.textContent = 'Sin registros'; spark.innerHTML = ''; return; }
  const last = Number(log[keys[keys.length - 1]]), prev = keys.length > 1 ? Number(log[keys[keys.length - 2]]) : null;
  const d = prev == null ? null : last - prev;
  deltaEl.textContent = d == null ? `${last.toFixed(1)} kg` : `${last.toFixed(1)} kg (${d > 0 ? '+' : ''}${d.toFixed(1)} vs anterior)`;
  const vals = keys.slice(-14).map((k) => Number(log[k]));
  if (vals.length < 2) { spark.innerHTML = ''; return; }
  const min = Math.min(...vals), max = Math.max(...vals), range = (max - min) || 1;
  const pts = vals.map((v, i) => `${((i / (vals.length - 1)) * 200).toFixed(1)},${(34 - ((v - min) / range) * 30).toFixed(1)}`);
  spark.innerHTML = `<svg viewBox="0 0 200 36" preserveAspectRatio="none" class="w-full h-10"><polyline fill="none" stroke="#a78bfa" stroke-width="2" vector-effect="non-scaling-stroke" points="${pts.join(' ')}"/></svg><div class="flex justify-between text-[9px] text-zinc-500"><span>mín ${min.toFixed(1)} kg</span><span>máx ${max.toFixed(1)} kg</span></div>`;
}

bindClick('saveWeightBtn', () => {
  const v = Number($('weightInput').value);
  if (!(v >= 20 && v <= 400)) { showToast('Ingresa un peso válido en kg'); return; }
  const w = getWeightLog();
  const rounded = Math.round(v * 10) / 10;
  w[localDateKey()] = rounded; saveWeightLog(w);
  // También actualiza el peso en el perfil IA
  const p = getProfile(); p.weight = rounded; saveProfile(p);
  $('weightInput').value = ''; renderWeightCard(); renderProgressChart(); showToast('Peso guardado y sincronizado con tu perfil IA');
});

function renderWeeklyCard() {
  const box = $('weeklyCard'); if (!box) return;
  const goals = getGoals(), today = localDateKey();
  let days = 0, k = 0, p = 0, w = 0;
  for (let i = 0; i < 7; i++) {
    const t = dayTotals(shiftDateKey(today, -i));
    if (t.hasMeals) { days++; k += t.kcal; p += t.protein; }
    w += t.water;
  }
  const head = `<div class="flex items-center justify-between"><h3 class="text-sm font-bold text-white">Promedio de 7 días</h3><span class="text-[11px] text-zinc-400">${days}/7 días con comidas</span></div>`;
  if (!days) { box.innerHTML = head + '<div class="text-[11px] text-zinc-500">Aún no hay comidas registradas esta semana.</div>'; return; }
  const cell = (label, val, goal, color) => `<div class="bg-zinc-900 rounded-xl py-2"><div class="text-[9px] ${color} font-semibold">${label}</div><div class="font-bold text-white text-sm">${val}</div><div class="text-[9px] text-zinc-500">meta ${goal}</div></div>`;
  box.innerHTML = head + `<div class="grid grid-cols-3 gap-2 text-center">${cell('Kcal/día', Math.round(k / days).toLocaleString(), goals.calories.toLocaleString(), 'text-emerald-400')}${cell('Prot/día', Math.round(p / days) + 'g', goals.protein + 'g', 'text-sky-400')}${cell('Agua/día', (w / 7).toFixed(1) + 'L', goals.water + 'L', 'text-cyan-400')}</div>`;
}

bindClick('saveGoalsBtn', () => {
  const g = getGoals();
  const n = (id, fb) => { const v = Number($(id)?.value); return v > 0 ? v : fb; };
  const goals = {
    calories: n('goalCalInput', g.calories), protein: n('goalProInput', g.protein), carbs: n('goalCarbInput', g.carbs),
    fat: n('goalFatInput', g.fat), fiber: n('goalFiberInput', g.fiber), water: n('goalWaterInput', g.water)
  };
  safeSetItem('nutriai_goals', JSON.stringify(goals));
  loadGoalsForm(); renderHomeSummary(); showToast('Metas guardadas');
});

// --- Ideas según macros restantes ---
let lastSuggestions = [];
bindClick('suggestBtn', async () => {
  const box = $('suggestResult'), btn = $('suggestBtn');
  if (btn.dataset.busy === '1') return;
  const goals = getGoals(), t = dayTotals(currentDate);
  const rem = { kcal: Math.round(goals.calories - t.kcal), p: Math.round(goals.protein - t.protein), c: Math.round(goals.carbs - t.carbs), f: Math.round(goals.fat - t.fat) };
  btn.dataset.busy = '1';
  box.innerHTML = '<div class="text-[11px] text-emerald-300 p-2">Pensando opciones con Gemini...</div>';
  try {
    const prompt = `Perfil: ${profilePromptContext()}. Hoy me quedan por consumir aproximadamente: ${rem.kcal} kcal, ${rem.p} g de proteína, ${rem.c} g de carbohidratos y ${rem.f} g de grasa (si algún valor es cero o negativo, esa meta ya está cumplida). Propón 3 opciones de comida realistas y fáciles de conseguir en México que encajen con eso. Devuelve ÚNICAMENTE JSON: {"options": [{"name": string, "portion": string, "calories": number, "protein": number, "carbs": number, "fat": number, "fiber": number, "why": string}]}.`;
    const parsed = parseAIJson(await geminiCall([{ text: prompt }], { json: true }));
    const opts = (Array.isArray(parsed?.options) ? parsed.options : []).filter((o) => o && o.name).slice(0, 3);
    if (!opts.length) throw new Error('La IA no devolvió ideas, intenta de nuevo.');
    lastSuggestions = opts;
    box.innerHTML = opts.map((o, i) => `
      <div class="bg-zinc-900/85 border border-zinc-800 rounded-2xl p-3 text-xs space-y-1.5">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0"><div class="font-bold text-white break-words-custom">${esc(o.name)}</div><div class="text-[10px] text-zinc-400">${esc(o.portion || '1 porción')} · ${Math.round(Number(o.calories) || 0)} kcal · ${Math.round(Number(o.protein) || 0)}P · ${Math.round(Number(o.carbs) || 0)}C · ${Math.round(Number(o.fat) || 0)}G</div></div>
          <button onclick="useSuggestion(${i})" class="shrink-0 px-3 py-1 rounded-xl bg-emerald-500/20 text-emerald-400 font-bold cursor-pointer">+ Usar</button>
        </div>
        ${o.why ? `<div class="text-[11px] text-zinc-400 leading-snug">${esc(o.why)}</div>` : ''}
      </div>`).join('');
  } catch (e) {
    box.innerHTML = `<div class="text-xs text-red-400 p-2">${esc(e.message)}</div>`;
  } finally { btn.dataset.busy = ''; }
});

window.useSuggestion = (i) => {
  const o = lastSuggestions[i]; if (!o) return;
  cancelMealEdit(); fillFoodForm(o); switchTab('add'); showToast('Revisa y presiona Guardar Registro');
};

bindClick('repeatYesterdayBtn', () => {
  const dateKey = currentDate;
  const logs = getLogs();
  const prev = Array.isArray(logs[shiftDateKey(dateKey, -1)]?.meals) ? logs[shiftDateKey(dateKey, -1)].meals : [];
  if (!prev.length) { showToast('No hay comidas el día anterior'); return; }
  const day = logs[dateKey] || (logs[dateKey] = { meals: [], water: 0 });
  if (!Array.isArray(day.meals)) day.meals = [];
  const snapshot = JSON.stringify(day.meals);
  prev.forEach((m, i) => day.meals.push({
    ...m, ingredients: Array.isArray(m.ingredients) ? m.ingredients.map((x) => ({ ...x })) : [],
    id: 'm_' + Date.now() + '_' + i + Math.random().toString(36).slice(2, 5), ts: Date.now()
  }));
  saveLogs(logs); refreshTodayView();
  showToast(`Se copiaron ${prev.length} comida(s)`, 'Deshacer', () => {
    const l = getLogs(); if (!l[dateKey]) return;
    l[dateKey].meals = JSON.parse(snapshot); saveLogs(l); refreshTodayView();
  });
});

function renderWeeklyAi(rec) {
  const box = $('weeklyAiContent'), dt = $('weeklyAiDate'); if (!box || !rec || !rec.data) return;
  const d = rec.data;
  const list = (arr, icon) => (Array.isArray(arr) ? arr : []).map((x) => `<div>${icon} ${esc(x)}</div>`).join('');
  box.innerHTML = `<div class="space-y-2"><div>${esc(d.summary || '')}</div>${list(d.wins, '✅')}${list(d.fixes, '🔧')}</div>`;
  if (dt) dt.textContent = 'Actualizado ' + new Date(rec.ts).toLocaleString('es-MX', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

bindClick('genWeeklyAiBtn', async () => {
  const btn = $('genWeeklyAiBtn'); if (btn.dataset.busy === '1') return;
  btn.dataset.busy = '1';
  $('weeklyAiContent').textContent = 'Analizando tu semana con Gemini...';
  try {
    const today = localDateKey(), days = [];
    for (let i = 6; i >= 0; i--) {
      const key = shiftDateKey(today, -i), t = dayTotals(key);
      days.push({ fecha: key, kcal: Math.round(t.kcal), proteina: Math.round(t.protein), carbs: Math.round(t.carbs), grasa: Math.round(t.fat), agua_L: t.water, registro: t.hasMeals });
    }
    const wl = getWeightLog(), wKeys = Object.keys(wl).sort().slice(-10), weights = {};
    wKeys.forEach((k) => { weights[k] = wl[k]; });
    const prompt = `Analiza mi semana de nutrición. Perfil: ${profilePromptContext()}. Metas: ${JSON.stringify(getGoals())}. Datos por día: ${JSON.stringify(days)}. Pesos recientes: ${JSON.stringify(weights)}. Devuelve ÚNICAMENTE JSON: {"summary": string (máx 80 palabras, español), "wins": [string], "fixes": [string]} con máximo 3 elementos en cada lista.`;
    const parsed = parseAIJson(await geminiCall([{ text: prompt }], { json: true }));
    if (!parsed || !parsed.summary) throw new Error('No se pudo generar el resumen.');
    const rec = { ts: Date.now(), data: parsed };
    safeSetItem('nutriai_weekly_ai', JSON.stringify(rec));
    renderWeeklyAi(rec);
  } catch (e) { $('weeklyAiContent').textContent = e.message; }
  finally { btn.dataset.busy = ''; }
});

bindClick('exportBackupBtn', exportBackup);
bindEvent('importBackupInput', 'change', (e) => { importBackup(e); e.target.value = ''; });

// --- Habitica: configuración y tareas ---
bindClick('toggleHabConfigBtn', () => {
  const p = $('habiticaConfigPanel'), opening = p.classList.contains('hidden');
  p.classList.toggle('hidden');
  if (opening) { const c = getHabCreds(); $('habUserIdInput').value = c.uid; $('habApiTokenInput').value = c.token; }
});
bindClick('cancelHabConfigBtn', () => $('habiticaConfigPanel').classList.add('hidden'));
bindClick('saveHabCredsBtn', () => {
  const uid = $('habUserIdInput').value.trim(), tok = $('habApiTokenInput').value.trim();
  if (!uid || !tok) { showToast('Escribe tu User ID y tu API Token'); return; }
  safeSetItem('nutriai_hab_uid', uid); safeSetItem('nutriai_hab_token', tok);
  $('habiticaConfigPanel').classList.add('hidden');
  updateHabBadge(); syncHabitica(); showToast('Credenciales guardadas, sincronizando...');
});
bindClick('syncHabBtn', () => { syncHabitica(); showToast('Sincronizando con Habitica...'); });

async function createHabTask() {
  const input = $('newHabTaskInput'), text = input.value.trim();
  if (!text) { showToast('Escribe la tarea'); return; }
  const type = $('newHabTaskType').value || 'todo';
  const creds = getHabCreds();
  if (creds.uid && creds.token) {
    try {
      const res = await fetch('https://habitica.com/api/v3/tasks/user', { method: 'POST', headers: habHeaders(), body: JSON.stringify({ text, type }) });
      const d = await res.json();
      if (!res.ok) throw new Error(d?.message || 'Habitica no aceptó la tarea');
      input.value = ''; showToast('Tarea creada en Habitica'); syncHabitica();
    } catch (e) { showToast(e.message); }
  } else {
    localHabiticaTasks.push({ id: 'loc_' + Date.now(), type, text, completed: false });
    safeSetItem('nutriai_hab_local', JSON.stringify(localHabiticaTasks));
    input.value = ''; habiticaCacheTasks = localHabiticaTasks; renderHabiticaTasks(); showToast('Tarea creada');
  }
}
bindClick('createHabTaskBtn', createHabTask);
$('newHabTaskInput')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); createHabTask(); } });
$('jpMenuNewTopicInput')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); window.addTopicFromMenu(); } });

// --- Comando ---
function saveStrategy() {
  safeSetItem('nutriai_cmd_strategy', JSON.stringify({ domino: ($('cmdDomino')?.value || '').trim(), noise: ($('cmdNoise')?.value || '').trim() }));
}
bindEvent('cmdDomino', 'change', saveStrategy);
bindEvent('cmdNoise', 'change', saveStrategy);

bindClick('cmdAddTaskBtn', () => {
  if (addCmdTask($('cmdRawInput').value, $('cmdAtomicInput').value)) { $('cmdRawInput').value = ''; $('cmdAtomicInput').value = ''; }
});
bindClick('cmdAtomicAIBtn', async () => {
  const raw = $('cmdRawInput').value.trim();
  if (!raw) { showToast('Escribe primero la meta'); return; }
  const btn = $('cmdAtomicAIBtn'); btn.disabled = true; btn.classList.add('opacity-60');
  try {
    const parsed = parseAIJson(await geminiCall([{ text: `Convierte esta meta en UNA acción atómica concreta que pueda empezar en menos de 5 minutos: verbo en infinitivo, máximo 15 palabras, en español. Meta: ${raw}. Devuelve ÚNICAMENTE JSON: {"atomic": string}` }], { json: true }));
    if (!parsed?.atomic) throw new Error('La IA no devolvió una acción.');
    $('cmdAtomicInput').value = String(parsed.atomic).slice(0, 160);
  } catch (e) { showToast(e.message); }
  finally { btn.disabled = false; btn.classList.remove('opacity-60'); }
});

bindClick('cmdDominoAIBtn', async () => {
  const tasks = cmdTasks(), fb = $('cmdStratFeedback');
  if (!tasks.length) { showToast('Agrega tareas a la cola primero'); return; }
  fb.classList.remove('hidden'); fb.textContent = 'Eligiendo tu ficha dominó...';
  try {
    const parsed = parseAIJson(await geminiCall([{ text: `Estas son mis tareas en cola: ${JSON.stringify(tasks.map((t) => ({ meta: t.text, primer_paso: t.atomic })))}. Aplica el principio 80/20: elige la UNA acción dominó que despeja más del resto y una cosa que NO debo hacer hoy. Devuelve ÚNICAMENTE JSON: {"domino": string, "noise": string, "reason": string}. Máximo 20 palabras cada campo, en español.` }], { json: true }));
    if (!parsed?.domino) throw new Error('La IA no devolvió una acción dominó.');
    $('cmdDomino').value = String(parsed.domino).slice(0, 240);
    if (parsed.noise) $('cmdNoise').value = String(parsed.noise).slice(0, 240);
    saveStrategy();
    fb.textContent = parsed.reason ? `💡 ${parsed.reason}` : '✅ Dominó elegido y guardado';
  } catch (e) { fb.textContent = e.message; }
});

function updateCmdSim() {
  const m = Math.max(1, Math.min(600, Number($('cmdSimMin')?.value) || 15));
  const h = Math.round(m * 365 / 60);
  if ($('cmdSimHours')) $('cmdSimHours').textContent = h.toLocaleString();
  if ($('cmdSimDays')) $('cmdSimDays').textContent = `≈ ${(h / 24).toFixed(1)} días completos de enfoque extra al año.`;
}
bindEvent('cmdSimMin', 'input', updateCmdSim);

function renderBrief(rec) {
  const box = $('cmdBriefResult'); if (!box || !rec || !rec.data) return;
  const d = rec.data, items = Array.isArray(d.items) ? d.items : [];
  const prioStyle = (p) => /alta/i.test(p) ? 'bg-rose-500/20 text-rose-300' : (/media/i.test(p) ? 'bg-amber-500/20 text-amber-300' : 'bg-zinc-800 text-zinc-300');
  const cards = items.map((it) => `<div class="bg-[#121215] border border-zinc-800 rounded-2xl p-3.5 text-xs space-y-1.5"><div class="flex items-start justify-between gap-2"><span class="font-bold text-white break-words-custom">${esc(it.title || '')}</span><span class="shrink-0 px-2 py-0.5 rounded-full text-[10px] font-bold ${prioStyle(it.priority)}">${esc(it.priority || 'Normal')}</span></div>${it.due ? `<div class="text-[11px] text-amber-300 font-semibold">📅 ${esc(it.due)}</div>` : ''}${it.next_step ? `<div class="text-indigo-300 font-mono text-[11px] break-words-custom">↳ ${esc(it.next_step)}</div>` : ''}</div>`).join('');
  const stamp = `<div class="text-[10px] text-zinc-500 text-right">Generado ${new Date(rec.ts).toLocaleString('es-MX', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</div>`;
  box.innerHTML = (d.overview ? `<div class="bg-[#121215] border border-zinc-800 rounded-2xl p-3.5 text-xs text-zinc-200 leading-relaxed">${esc(d.overview)}</div>` : '') + cards + stamp;
}

bindClick('cmdBriefBtn', async () => {
  const txt = ($('cmdInboxText')?.value || '').trim(), fb = $('cmdBriefFeedback');
  if (!txt) { showToast('Pega primero el texto de tus correos o avisos'); return; }
  const btn = $('cmdBriefBtn'); btn.disabled = true; btn.classList.add('opacity-60');
  fb.classList.remove('hidden'); fb.textContent = 'Analizando pendientes con tu agente secretario...';
  try {
    const parsed = parseAIJson(await geminiCall([{ text: `Actúa como mi secretario personal. Resume estos correos/avisos y extrae pendientes, fechas límite y próximos pasos concretos, ordenados por urgencia, en español. Devuelve ÚNICAMENTE JSON: {"overview": string (máx 45 palabras), "items": [{"title": string, "priority": "Alta"|"Media"|"Baja", "due": string, "next_step": string}]}. Texto:\n${txt}` }], { json: true }));
    if (!parsed || !Array.isArray(parsed.items)) throw new Error('No se pudo estructurar el briefing.');
    const rec = { ts: Date.now(), data: parsed };
    safeSetItem('nutriai_cmd_brief', JSON.stringify(rec));
    renderBrief(rec); fb.textContent = ''; fb.classList.add('hidden');
  } catch (e) { fb.textContent = e.message; }
  finally { btn.disabled = false; btn.classList.remove('opacity-60'); }
});

bindClick('cmdBriefClearBtn', () => {
  if ($('cmdInboxText')) $('cmdInboxText').value = '';
  localStorage.removeItem('nutriai_cmd_brief');
  if ($('cmdBriefResult')) $('cmdBriefResult').innerHTML = '';
  if ($('cmdBriefFeedback')) { $('cmdBriefFeedback').textContent = ''; $('cmdBriefFeedback').classList.add('hidden'); }
});

// --- Recomendación global del día ---
function renderGlobalCoach(rec) {
  const box = $('globalCoachResult'); if (!box || !rec || !Array.isArray(rec.actions)) return;
  box.innerHTML = rec.actions.slice(0, 3).map((a) => `<div class="p-3 bg-zinc-900/90 rounded-2xl border border-zinc-800 space-y-1"><div class="flex items-center justify-between gap-2"><span class="text-[10px] font-bold uppercase tracking-wider text-emerald-400">${esc(a.area || 'Enfoque')}</span><span class="text-[11px] font-bold text-white">${esc(a.title || '')}</span></div><p class="text-[11px] text-zinc-300 leading-snug break-words-custom">${esc(a.detail || '')}</p></div>`).join('') + `<div class="text-[10px] text-zinc-500 text-right">${new Date(rec.ts).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}</div>`;
}

bindClick('globalCoachBtn', async () => {
  const btn = $('globalCoachBtn'), box = $('globalCoachResult');
  if (btn.dataset.busy === '1') return;
  btn.dataset.busy = '1';
  box.innerHTML = '<div class="p-3 bg-zinc-900 rounded-2xl text-[11px] text-emerald-300">Revisando tu día, rutina, inglés y pendientes...</div>';
  try {
    const g = getGoals(), t = dayTotals(localDateKey()), r = getRoutine(), deck = getJapaneseDeck(), tasks = cmdTasks();
    const dueCards = deck.filter((c) => (c.nextReview || 0) <= Date.now()).length;
    const ctx = {
      nutricion_hoy: { kcal: Math.round(t.kcal), meta_kcal: g.calories, proteina: Math.round(t.protein), meta_proteina: g.protein, agua_L: t.water, meta_agua: g.water },
      gym_hoy: r[todayName()] || [],
      estudio_ingles: { fichas_pendientes: dueCards, total_fichas: deck.length },
      comando_tareas: tasks.slice(0, 6)
    };
    const parsed = parseAIJson(await geminiCall([{ text: `Eres el coach integral de: ${profilePromptContext()}. Con este estado real: ${JSON.stringify(ctx)}, dame exactamente 3 acciones prioritarias y concretas para hoy (ej. qué comer/macro que falta, carga/técnica en gym, repaso de inglés o tarea). Español, directo y sin relleno. Devuelve ÚNICAMENTE JSON: {"actions": [{"area": string (1-2 palabras), "title": string (máx 7 palabras), "detail": string (máx 22 palabras)}]}` }], { json: true }));
    if (!parsed || !Array.isArray(parsed.actions) || !parsed.actions.length) throw new Error('No se pudo generar la recomendación.');
    const rec = { ts: Date.now(), actions: parsed.actions };
    safeSetItem('nutriai_global_coach', JSON.stringify(rec));
    renderGlobalCoach(rec);
  } catch (e) { box.innerHTML = `<div class="p-3 bg-zinc-900 rounded-2xl text-[11px] text-red-400">${esc(e.message)}</div>`; }
  finally { btn.dataset.busy = ''; }
});

// === HOJA DE EJERCICIO (INDEXEDDB + HISTORIAL 1RM) ===
let sheetCtx = null;

function updateSheet1RM() {
  const w = Number($('exSheetWeight')?.value) || 0;
  const r = $('exSheetReps')?.value || '';
  const e1rm = calcE1RM(w, r);
  if ($('exSheet1RM')) $('exSheet1RM').textContent = e1rm > 0 ? `1RM est: ${e1rm} kg` : '1RM est: —';
}
bindEvent('exSheetWeight', 'input', updateSheet1RM);
bindEvent('exSheetReps', 'input', updateSheet1RM);

function renderExerciseHistory(exId, exName) {
  const box = $('exHistoryBox'); if (!box) return;
  const all = getGymHistory().filter((h) => h.exerciseId === exId || String(h.name).toLowerCase() === String(exName).toLowerCase());
  if (!all.length) {
    box.innerHTML = '<div class="text-[10px] font-bold uppercase tracking-wider text-zinc-400">Historial de cargas</div><div class="text-[11px] text-zinc-500 italic">Aún sin sesiones registradas. Toca "Registrar sesión de hoy" al terminar tu ejercicio.</div>';
    return;
  }
  const recent = all.slice(-10);
  let sparkHtml = '';
  if (recent.length >= 2) {
    const vals = recent.map((h) => Number(h.e1rm || h.weight) || 0);
    const min = Math.min(...vals), max = Math.max(...vals), range = (max - min) || 1;
    const pts = vals.map((v, i) => `${((i / (vals.length - 1)) * 200).toFixed(1)},${(34 - ((v - min) / range) * 30).toFixed(1)}`);
    sparkHtml = `<svg viewBox="0 0 200 36" preserveAspectRatio="none" class="w-full h-9"><polyline fill="none" stroke="#10b981" stroke-width="2" vector-effect="non-scaling-stroke" points="${pts.join(' ')}"/></svg>`;
  }
  const rows = recent.slice().reverse().slice(0, 5).map((h) =>
    `<div class="flex items-center justify-between text-[11px] py-1 border-b border-zinc-800/70 last:border-0"><span class="text-zinc-400">${esc(h.date)}</span><span class="font-bold text-white">${h.weight} kg · ${h.sets}×${esc(h.reps)}</span><span class="text-emerald-400 font-mono text-[10px]">1RM ${h.e1rm}</span></div>`
  ).join('');
  box.innerHTML = `<div class="flex items-center justify-between"><span class="text-[10px] font-bold uppercase tracking-wider text-zinc-400">Historial (${all.length} sesiones)</span><span class="text-[10px] text-emerald-400 font-semibold">Progreso 1RM</span></div>${sparkHtml}<div class="pt-1">${rows}</div>`;
}

window.logExerciseSession = () => {
  if (!sheetCtx) return;
  const name = ($('exSheetName').value || '').trim() || sheetCtx.name;
  const weight = Math.max(0, Number($('exSheetWeight').value) || 0);
  const reps = ($('exSheetReps').value || '').trim() || '10';
  const sets = Math.max(0, Math.round(Number($('exSheetSets').value) || 0));
  const e1rm = calcE1RM(weight, reps);
  const hist = getGymHistory();
  hist.push({
    id: 'gh_' + Date.now(),
    date: localDateKey(),
    day: sheetCtx.day,
    exerciseId: sheetCtx.id,
    name, weight, reps, sets, e1rm, ts: Date.now()
  });
  saveGymHistory(hist);
  renderExerciseHistory(sheetCtx.id, name);
  renderRoutineView();
  buzz(60);
  showToast(`✅ Sesión guardada (${weight} kg · 1RM ~${e1rm} kg)`);
};

function renderExInfo(d) {
  const box = $('exInfoBox'); if (!box) return;
  if (!d || (!d.muscles && !d.form && !d.mistake)) { box.innerHTML = ''; return; }
  const item = (lbl, txt, cls) => txt ? `<div class="bg-zinc-900/80 border border-zinc-800/80 rounded-xl p-2.5 text-xs"><span class="font-bold ${cls}">${lbl}: </span><span class="text-zinc-200 leading-snug">${esc(txt)}</span></div>` : '';
  box.innerHTML = item('Músculos', d.muscles, 'text-emerald-400') + item('Técnica', d.form, 'text-sky-400') + item('Evita', d.mistake, 'text-amber-400');
}

function renderExImageBox(name, cached) {
  const box = $('exImageBox'); if (!box) return;
  if (cached && cached.b64) {
    box.innerHTML = `<img src="data:${esc(cached.mime || 'image/png')};base64,${cached.b64}" alt="${esc(name)}" class="w-full h-full object-cover" />`;
    return;
  }
  box.innerHTML = '<div class="text-xs text-zinc-400 flex items-center gap-2 p-4"><span class="w-4 h-4 border-2 border-emerald-400 border-t-transparent rounded-full animate-spin"></span>Generando ilustración con IA...</div>';
}

async function fetchExerciseVisual(name, force) {
  const clean = String(name || '').trim(); if (!clean) return;
  const cached = await idbGetExImage(clean);
  if (!force && cached && cached.b64) { renderExImageBox(clean, cached); renderExInfo(cached); return; }
  renderExImageBox(clean, null);
  if (!force && cached) renderExInfo(cached); else renderExInfo(null);
  if (!getApiKey()) {
    $('exImageBox').innerHTML = '<div class="text-xs text-zinc-400 text-center p-4">Configura tu API key de Gemini (⚙️) para generar imágenes de ejercicios.</div>';
    return;
  }
  const infoPromise = geminiCall([{ text: `Explica brevemente el ejercicio de gimnasio "${clean}" en español. Devuelve ÚNICAMENTE JSON: {"muscles": string (músculos principales y secundarios, máx 12 palabras), "form": string (cómo ejecutarlo bien y seguro, máx 24 palabras), "mistake": string (error común a evitar, máx 16 palabras)}` }], { json: true })
    .then((t) => parseAIJson(t) || {}).catch(() => ({}));
  const imgPromise = (async () => {
    const models = ['imagen-3.0-generate-002', 'imagen-4.0-fast-generate-001', 'imagen-4.0-generate-001'];
    const prompt = `Clean flat vector gym workout illustration showing proper form for "${clean}", athletic person on dark charcoal #121215 background, emerald green #10b981 highlights on working muscles, crisp anatomical diagram style, no text, no watermarks`;
    for (const m of models) {
      try {
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:predict`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': getApiKey() },
          body: JSON.stringify({ instances: [{ prompt }], parameters: { sampleCount: 1, aspectRatio: '4:3' } })
        });
        const data = await res.json();
        const b64 = data?.predictions?.[0]?.bytesBase64Encoded;
        if (res.ok && b64) return { b64, mime: data.predictions[0].mimeType || 'image/png' };
      } catch (e) {}
    }
    return null;
  })();
  const [info, img] = await Promise.all([infoPromise, imgPromise]);
  if (!sheetCtx || sheetCtx.name !== clean) return;
  const merged = {
    b64: (img && img.b64) || (!force && cached && cached.b64) || '',
    mime: (img && img.mime) || 'image/png',
    muscles: info.muscles || (cached && cached.muscles) || '',
    form: info.form || (cached && cached.form) || '',
    mistake: info.mistake || (cached && cached.mistake) || ''
  };
  if (merged.b64 || merged.form) await idbSetExImage(clean, merged);
  if (merged.b64) renderExImageBox(clean, merged);
  else $('exImageBox').innerHTML = '<div class="text-xs text-zinc-400 text-center p-4">No se pudo generar la imagen ahora. Toca "Generar otra imagen" para reintentar.</div>';
  renderExInfo(merged);
}

window.openExerciseSheet = (day, id) => {
  const ex = (getRoutine()[day] || []).find((x) => x.id === id); if (!ex) return;
  sheetCtx = { day, id, name: ex.name };
  $('exSheetName').value = ex.name;
  $('exSheetWeight').value = Number(ex.weight) || 0;
  $('exSheetReps').value = ex.reps ?? '';
  $('exSheetSets').value = Number(ex.sets) || 0;
  $('exSheetNotes').value = ex.notes || '';
  updateSheet1RM();
  renderExerciseHistory(ex.id, ex.name);
  $('exSheet').classList.remove('hidden');
  fetchExerciseVisual(ex.name, false);
};

window.closeExerciseSheet = () => { sheetCtx = null; $('exSheet')?.classList.add('hidden'); };

window.stepExSheet = (field, delta) => {
  if (field === 'weight') {
    const el = $('exSheetWeight');
    el.value = Math.max(0, Math.round(((Number(el.value) || 0) + delta) * 10) / 10);
  } else if (field === 'sets') {
    const el = $('exSheetSets');
    el.value = Math.max(0, Math.round((Number(el.value) || 0) + delta));
  }
  updateSheet1RM();
};

window.regenExerciseImage = () => {
  if (!sheetCtx) return;
  const name = ($('exSheetName').value || '').trim() || sheetCtx.name;
  sheetCtx.name = name;
  fetchExerciseVisual(name, true);
};

window.saveExerciseSheet = () => {
  if (!sheetCtx) return;
  const r = getRoutine(), arr = r[sheetCtx.day] || [];
  const idx = arr.findIndex((x) => x.id === sheetCtx.id); if (idx < 0) return;
  const cur = arr[idx];
  const name = ($('exSheetName').value || '').trim() || cur.name;
  const weight = Math.max(0, Number($('exSheetWeight').value) || 0);
  const reps = ($('exSheetReps').value || '').trim();
  const sets = Math.max(0, Math.round(Number($('exSheetSets').value) || 0));
  const notes = ($('exSheetNotes').value || '').trim().slice(0, 120);
  const changedWeight = weight !== (Number(cur.weight) || 0);
  arr[idx] = { ...cur, name, weight, reps, sets, notes, lastUpdated: changedWeight ? Date.now() : (cur.lastUpdated || Date.now()) };
  safeSetItem('nutriai_weekly_routine', JSON.stringify(r));
  window.closeExerciseSheet(); renderRoutineView(); checkStagnation(r);
  showToast('Ejercicio guardado');
};

window.deleteExerciseFromSheet = () => {
  if (!sheetCtx) return;
  const { day, id } = sheetCtx;
  const r = getRoutine(), arr = r[day] || [];
  const idx = arr.findIndex((x) => x.id === id); if (idx < 0) return;
  const removed = arr[idx], snap = JSON.stringify(r);
  arr.splice(idx, 1); safeSetItem('nutriai_weekly_routine', JSON.stringify(r));
  window.closeExerciseSheet(); renderRoutineView();
  showToast(`"${removed.name}" eliminado`, 'Deshacer', () => {
    safeSetItem('nutriai_weekly_routine', snap); renderRoutineView();
  });
};

// --- Tema visual y conexión ---
function applyTheme(vibe) {
  const v = ['emerald', 'cyber', 'amber'].includes(vibe) ? vibe : 'emerald';
  document.body.dataset.theme = v;
  safeSetItem('nutriai_theme_vibe', v);
  document.querySelectorAll('.vibe-btn').forEach((b) => {
    const active = b.dataset.vibe === v;
    b.classList.toggle('ring-2', active); b.classList.toggle('ring-white', active);
    b.classList.toggle('opacity-70', !active);
  });
}
document.querySelectorAll('.vibe-btn').forEach((b) => b.addEventListener('click', () => applyTheme(b.dataset.vibe)));

function syncOnlineBadge() { $('offlineBadge')?.classList.toggle('hidden', navigator.onLine !== false); }
window.addEventListener('online', syncOnlineBadge);
window.addEventListener('offline', syncOnlineBadge);

// === INICIALIZACIÓN ===
document.addEventListener('DOMContentLoaded', () => {
  initPWA();
  migrateLegacyExImages();
  refreshAiStatus();
  applyTheme(localStorage.getItem('nutriai_theme_vibe') || 'emerald');
  syncOnlineBadge();
  updatePushBtn();
  loadProfileForm();
  renderFavorites();
  loadGoalsForm();
  loadSettings();
  renderBackupReminder();
  renderJapaneseDeck();
  renderTrainerHistory();
  updateCmdSim();
  renderWeeklyAi(safeParse(localStorage.getItem('nutriai_weekly_ai'), null));
  renderBrief(safeParse(localStorage.getItem('nutriai_cmd_brief'), null));
  renderGlobalCoach(safeParse(localStorage.getItem('nutriai_global_coach'), null));
  switchTab('home');
});
