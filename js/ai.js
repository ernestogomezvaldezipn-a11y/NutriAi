import { getProfile, safeSetItem } from './storage.js';

export const DEFAULT_GEMINI_MODEL = 'gemini-3.8-flash';

// Modelos con nivel gratuito estándar en la API de Gemini (priorizados en orden de velocidad/cuota gratis)
export const FREE_TIER_MODELS = [
  'gemini-3.8-flash',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-4-hydrogen',
  'gemma-4'
];

// Respaldos adicionales si el usuario NO está restringido solo a gratis
export const PAID_OR_LEGACY_FALLBACKS = [
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-2.5-pro'
];

export function getApiKey() {
  return localStorage.getItem('nutriai_gemini_key') || '';
}

export function getGeminiModel() {
  return localStorage.getItem('nutriai_gemini_model') || DEFAULT_GEMINI_MODEL;
}

export function setGeminiModel(model) {
  const clean = String(model || '').trim();
  if (clean) safeSetItem('nutriai_gemini_model', clean);
  else localStorage.removeItem('nutriai_gemini_model');
}

export function isFreeOnlyMode() {
  const raw = localStorage.getItem('nutriai_gemini_free_only');
  // Por defecto activado para priorizar siempre modelos gratuitos sin gastar créditos
  return raw === null ? true : raw === 'true';
}

export function setFreeOnlyMode(enabled) {
  safeSetItem('nutriai_gemini_free_only', enabled ? 'true' : 'false');
}

export function profilePromptContext() {
  const p = getProfile();
  return `${p.name}, ${p.age} años, ${p.height}m, ${p.weight}kg, fase: ${p.phase}, rutina: ${p.split}, enfoque de estudio: ${p.studyFocus}`;
}

function isQuotaOrBillingError(status, msg = '') {
  const m = String(msg).toLowerCase();
  return (
    status === 429 ||
    m.includes('quota') ||
    m.includes('resource_exhausted') ||
    m.includes('billing') ||
    m.includes('credit') ||
    m.includes('limit: 0') ||
    m.includes('rate limit') ||
    m.includes('exceeded')
  );
}

export async function geminiCall(parts, opts = {}) {
  const { temperature = 0.3, json = true, timeoutMs = 40000 } = opts;
  const key = getApiKey();
  if (!key) throw new Error('Falta tu API key de Gemini. Configúrala arriba (⚙️).');

  const preferred = getGeminiModel();
  const freeOnly = isFreeOnlyMode();

  // Si el usuario activa "Solo gratis / Automático gratuito", usamos exclusivamente modelos free-tier
  // y si uno se queda sin cuota (429 / quota), saltamos de inmediato al siguiente modelo gratuito.
  const models = freeOnly
    ? [...new Set([preferred, ...FREE_TIER_MODELS])]
    : [...new Set([preferred, ...FREE_TIER_MODELS, ...PAID_OR_LEGACY_FALLBACKS])];

  let lastErr = new Error('La IA no respondió.');
  let hitQuota = false;

  for (const model of models) {
    // Gemma-4 en la API puede no soportar responseMimeType: "application/json" en todos los endpoints
    const supportsJsonMime = !/^gemma/i.test(model);
    const body = JSON.stringify({
      contents: [{ role: 'user', parts }],
      generationConfig: {
        temperature,
        ...(json && supportsJsonMime ? { responseMimeType: 'application/json' } : {})
      }
    });

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': key
          },
          body,
          signal: ctrl.signal
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const apiMsg = data?.error?.message || `Error ${res.status} (${model})`;
        if (isQuotaOrBillingError(res.status, apiMsg)) {
          hitQuota = true;
        }
        lastErr = new Error(apiMsg);
        continue;
      }
      const text = (data?.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim();
      if (text) return text;
    } catch (e) {
      if (e.name === 'AbortError') {
        lastErr = new Error('La consulta a Gemini tardó demasiado y se canceló.');
      } else {
        if (isQuotaOrBillingError(0, e.message)) hitQuota = true;
        lastErr = e;
      }
    } finally {
      clearTimeout(timer);
    }
  }

  if (hitQuota) {
    throw new Error(
      'Se agotó la cuota o los créditos de los modelos probados en tu proyecto de Google AI Studio. Revisa en aistudio.google.com/rate-limit si tu cuota diaria ya se reinició o cambia el modelo preferido en ⚙️.'
    );
  }
  throw lastErr;
}

export function parseAIJson(text) {
  if (!text) return null;
  const t = String(text).replace(/```json|```/gi, '').trim();
  try { return JSON.parse(t); } catch (e) {}
  const s = t.indexOf('{');
  const e2 = t.lastIndexOf('}');
  if (s !== -1 && e2 > s) {
    try { return JSON.parse(t.slice(s, e2 + 1)); } catch (e) {}
  }
  return null;
}
