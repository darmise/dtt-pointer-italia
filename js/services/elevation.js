// Quote del terreno: provider simulato (offline, terreno FINTO) e provider di rete con ripiego.
// Open-Meteo e Open-Elevation sono servizi pubblici gratuiti, chiamati direttamente dal browser.
import { CONFIG } from '../config.js';

export class ElevationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ElevationError';
  }
}

const isValid = (values, expected) =>
  Array.isArray(values) && values.length === expected && values.every((v) => typeof v === 'number' && Number.isFinite(v));

function* chunks(items, size) {
  for (let i = 0; i < items.length; i += size) yield items.slice(i, i + size);
}

/** GET/POST JSON con timeout. Un `signal` annullato dal chiamante rilancia AbortError; il timeout diventa ElevationError. */
export async function fetchJson(url, { body, signal, timeoutMs = CONFIG.calc.elevationTimeoutMs } = {}) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort);

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: body ? { 'Content-Type': 'application/json', Accept: 'application/json' } : { Accept: 'application/json' },
      ...(body ? { method: 'POST', body: JSON.stringify(body) } : {})
    });
    if (!response.ok) throw new ElevationError(`HTTP ${response.status}`);
    return await response.json();
  } catch (err) {
    if (err?.name === 'AbortError') {
      if (timedOut) throw new ElevationError('tempo scaduto');
      throw err;
    }
    if (err instanceof ElevationError) throw err;
    throw new ElevationError(err?.message || 'rete non raggiungibile');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

/** Colline sinusoidali deterministiche (0-1200 m circa). Per la demo e i test: NON per decidere dove puntare. */
export class SimulatedElevation {
  name = 'simulated';
  simulated = true;

  static height(lat, lon) {
    const h = 600 + 350 * Math.sin(lat * 60) * Math.cos(lon * 55) + 150 * Math.sin(lat * 210 + lon * 170);
    return Math.max(0, Math.round(h * 10) / 10);
  }

  async fetch(points) {
    return points.map((p) => SimulatedElevation.height(p.lat, p.lon));
  }
}

export class OpenMeteoElevation {
  name = 'open-meteo';
  simulated = false;
  static MAX_POINTS = 100; // limite per richiesta dell'API

  constructor(getJson = fetchJson) {
    this.getJson = getJson;
  }

  async fetch(points, { signal } = {}) {
    const result = [];
    for (const chunk of chunks(points, OpenMeteoElevation.MAX_POINTS)) {
      const lat = chunk.map((p) => p.lat.toFixed(5)).join(',');
      const lon = chunk.map((p) => p.lon.toFixed(5)).join(',');
      const body = await this.getJson(`https://api.open-meteo.com/v1/elevation?latitude=${lat}&longitude=${lon}`, { signal });
      if (!isValid(body?.elevation, chunk.length)) throw new ElevationError('Risposta open-meteo non valida');
      result.push(...body.elevation);
    }
    return result;
  }
}

export class OpenElevation {
  name = 'open-elevation';
  simulated = false;
  static MAX_POINTS = 200;

  constructor(getJson = fetchJson) {
    this.getJson = getJson;
  }

  async fetch(points, { signal } = {}) {
    const result = [];
    for (const chunk of chunks(points, OpenElevation.MAX_POINTS)) {
      const body = await this.getJson('https://api.open-elevation.com/api/v1/lookup', {
        body: { locations: chunk.map((p) => ({ latitude: p.lat, longitude: p.lon })) },
        signal
      });
      const values = Array.isArray(body?.results) ? body.results.map((r) => r?.elevation) : null;
      if (!isValid(values, chunk.length)) throw new ElevationError('Risposta open-elevation non valida');
      result.push(...values);
    }
    return result;
  }
}

/** Prova i provider in ordine e restituisce il primo risultato valido. */
export class ChainedElevation {
  simulated = false;

  constructor(providers) {
    if (!providers.length) throw new Error('Serve almeno un provider');
    this.providers = providers;
    this.name = providers.map((p) => p.name).join('+');
  }

  async fetch(points, { signal } = {}) {
    let lastError = new ElevationError('Nessun provider altimetrico disponibile');
    for (const provider of this.providers) {
      try {
        return await provider.fetch(points, { signal });
      } catch (err) {
        if (signal?.aborted) throw err; // annullato dall'utente: non è un guasto del provider
        console.warn(`Provider altimetrico ${provider.name} non disponibile:`, err?.message ?? err);
        lastError = err instanceof ElevationError ? err : new ElevationError(err?.message ?? 'errore');
      }
    }
    throw lastError;
  }
}

export function createProvider(kind) {
  if (kind === 'simulated') return new SimulatedElevation();
  if (kind === 'open-meteo') return new ChainedElevation([new OpenMeteoElevation(), new OpenElevation()]);
  throw new Error(`Provider altimetrico sconosciuto: ${kind}`);
}
