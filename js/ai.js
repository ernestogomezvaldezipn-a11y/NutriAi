import { getProfile, safeSetItem } from './storage.js';

export const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';
export const GEMINI_FALLBACKS = ['gemini-2.5-flash-lite', 'gemini-2.5-pro', 'gemini-3.5-flash'];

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

export function profilePromptContext() {
  const p = getProfile();
  return `${p.name}, ${p.age} años, ${p.height}m, ${p.weight}kg, fase: ${p.phase}, rutina: ${p.split}, enfoque de estudio: ${p.studyFocus}`;
}

export async function geminiCall(parts, opts = {}) {
  const { temperature = 0.3, json = true, timeoutMs = 40000 } = opts;
  const key = getApiKey();
  if (!key) throw new Error('Falta tu API key de Gemini. Configúrala arriba (⚙️).');

  const body = JSON.stringify({
    contents: [{ role: 'user', parts }],
    generationConfig: {
      temperature,
      ...(json ? { responseMimeType: 'application/json' } : {})
    }
  });

  const preferred = getGeminiModel();
  const models = [...new Set([preferred, ...GEMINI_FALLBACKS])];
  let lastErr = new Error('La IA no respondió.');

  for (const model of models) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': key
        },
        body,
        signal: ctrl.signal
      });
      const data = await res.json();
      if (!res.ok) {
        lastErr = new Error(data?.error?.message || `Error ${res.status} (${model})`);
        continue;
      }
      const text = (data?.candidates?.[0]?.content?.parts || []).map((p) => p.text).join('').trim();
      if (text) return text;
    } catch (e) {
      lastErr = e.name === 'AbortError'
        ? new Error('La consulta a Gemini tardó demasiado y se canceló.')
        : e;
    } finally {
      clearTimeout(timer);
    }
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
