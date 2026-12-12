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

/** Esegue `fn` su ogni elemento con al massimo `limit` chiamate in parallelo; l'ordine dei risultati è quello di input. */
export async function mapPool(items, limit, fn, signal) {
  const out = new Array(items.length);
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (next < items.length && !failed) {
      if (signal?.aborted) throw Object.assign(new Error('annullato'), { name: 'AbortError' });
      const i = next++;
      try {
        out[i] = await fn(items[i], i);
      } catch (err) {
        failed = true; // gli altri lavoratori non partono con nuove richieste
        throw err;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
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
    if (response.status === 429) throw new ElevationError('limite di richieste del servizio raggiunto, riprova fra qualche minuto');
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
    const parts = await mapPool([...chunks(points, OpenMeteoElevation.MAX_POINTS)], CONFIG.calc.elevationConcurrency, async (chunk) => {
      const lat = chunk.map((p) => p.lat.toFixed(5)).join(',');
      const lon = chunk.map((p) => p.lon.toFixed(5)).join(',');
      const body = await this.getJson(`https://api.open-meteo.com/v1/elevation?latitude=${lat}&longitude=${lon}`, { signal });
      if (!isValid(body?.elevation, chunk.length)) throw new ElevationError('Risposta open-meteo non valida');
      return body.elevation;
    }, signal);
    return parts.flat();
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
    // Servizio pubblico più fragile: poche richieste in parallelo.
    const parts = await mapPool([...chunks(points, OpenElevation.MAX_POINTS)], 2, async (chunk) => {
      const body = await this.getJson('https://api.open-elevation.com/api/v1/lookup', {
        body: { locations: chunk.map((p) => ({ latitude: p.lat, longitude: p.lon })) },
        signal
      });
      const values = Array.isArray(body?.results) ? body.results.map((r) => r?.elevation) : null;
      if (!isValid(values, chunk.length)) throw new ElevationError('Risposta open-elevation non valida');
      return values;
    }, signal);
    return parts.flat();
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

/**
 * Cache delle quote per cella del modello del terreno (1 secondo d'arco di cella = 1/1200° ≈ 90 m, quanto i dati reali).
 * Ogni punto si porta al centro della sua cella: punti di percorsi diversi che cadono nella stessa cella
 * (vicino a casa, o dopo un piccolo spostamento) chiedono la quota una volta sola. Errore massimo di posizione: ~45 m,
 * già dentro la risoluzione del modello.
 */
export class CachedElevation {
  /**
   * @param {object} [o.storage] localStorage-like: le quote del terreno non cambiano, quindi si conservano fra un
   *   avvio e l'altro (nessuna richiesta se si riapre l'app nello stesso posto). Se manca o è pieno, si usa la sola memoria.
   */
  constructor(inner, { cellDeg = 1 / 1200, maxCells = 60000, storage = null, storageKey = 'dtt.elev.v1', maxStored = 40000 } = {}) {
    this.inner = inner;
    this.cellDeg = cellDeg;
    this.maxCells = maxCells;
    this.cache = new Map();
    this.storage = storage;
    this.storageKey = storageKey;
    this.maxStored = maxStored;
    this._saveTimer = null;
    this._load();
    this.name = inner.name;
    this.simulated = inner.simulated;
    this.stats = { requested: 0, fetched: 0 }; // punti chiesti dall'app / punti davvero scaricati
  }

  key(p) {
    return `${Math.round(p.lat / this.cellDeg)}:${Math.round(p.lon / this.cellDeg)}`;
  }

  _load() {
    if (!this.storage) return;
    try {
      const data = JSON.parse(this.storage.getItem(this.storageKey) ?? 'null');
      if (data?.cell !== this.cellDeg || !Array.isArray(data.cells)) return;
      for (const entry of data.cells) {
        if (Array.isArray(entry) && typeof entry[0] === 'string' && Number.isFinite(entry[1])) this.cache.set(entry[0], entry[1]);
      }
    } catch {
      /* contenuto non valido o archiviazione bloccata: si riparte da vuoto */
    }
  }

  /** Salva le quote più recenti (con un breve ritardo, per non scrivere a ogni richiesta). */
  save() {
    if (!this.storage) return;
    try {
      const cells = [...this.cache.entries()].slice(-this.maxStored);
      this.storage.setItem(this.storageKey, JSON.stringify({ cell: this.cellDeg, cells }));
    } catch {
      /* spazio esaurito o modalità privata: resta la cache in memoria */
    }
  }

  _scheduleSave() {
    if (!this.storage || this._saveTimer) return;
    this._saveTimer = setTimeout(() => {
      this._saveTimer = null;
      this.save();
    }, 400);
  }

  async fetch(points, { signal } = {}) {
    const wanted = new Map();
    for (const p of points) {
      const k = this.key(p);
      if (!this.cache.has(k) && !wanted.has(k)) {
        wanted.set(k, { lat: Math.round(p.lat / this.cellDeg) * this.cellDeg, lon: Math.round(p.lon / this.cellDeg) * this.cellDeg });
      }
    }
    this.stats.requested += points.length;
    if (wanted.size) {
      const keys = [...wanted.keys()];
      const values = await this.inner.fetch([...wanted.values()], { signal }); // se fallisce, nulla viene memorizzato
      this.stats.fetched += keys.length;
      keys.forEach((k, i) => this.cache.set(k, values[i]));
      this._scheduleSave();
    }
    const out = points.map((p) => this.cache.get(this.key(p)));
    while (this.cache.size > this.maxCells) this.cache.delete(this.cache.keys().next().value);
    return out;
  }
}

export function createProvider(kind, { storage = null } = {}) {
  if (kind === 'simulated') return new SimulatedElevation();
  if (kind === 'open-meteo') return new CachedElevation(new ChainedElevation([new OpenMeteoElevation(), new OpenElevation()]), { storage });
  throw new Error(`Provider altimetrico sconosciuto: ${kind}`);
}
