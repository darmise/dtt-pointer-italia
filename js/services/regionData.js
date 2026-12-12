// Dati degli impianti divisi per regione: un file JSON per regione, scaricato solo quando serve.
import { REGIONS_BY_ID, regionFileCandidates } from '../core/regions.js';
import { parseDataset } from '../core/towers.js';

const NOT_FOUND = Symbol('non trovato');

/** Registro dei file regionali caricati. Espone `towers`, `meta`, `dropped` e `find(id)` come un dataset unico. */
export class RegionDataStore {
  /**
   * @param {object} o
   * @param {URL|string} o.baseUrl cartella dei file (es. .../data/)
   * @param {Function} [o.fetchImpl] fetch (iniettabile nei test)
   * @param {Record<string,string>} [o.overrides] nome file forzato per regione: { basilicata: 'Basilicata_2026' }
   * @param {object} [o.storage] localStorage-like: ricorda il nome del file che ha funzionato
   */
  constructor({ baseUrl, fetchImpl = (...a) => fetch(...a), overrides = {}, storage = null } = {}) {
    this.baseUrl = baseUrl;
    this.fetchImpl = fetchImpl;
    this.overrides = overrides;
    this.storage = storage;
    this.regions = new Map(); // id -> { id, file, towers, meta, received, dropped }
    this.failures = new Map(); // id -> messaggio
    this.pending = new Map(); // id -> Promise
    this.version = 0; // cresce a ogni caricamento: invalida le cache
    this._towers = null;
    this._byId = null;
  }

  isLoaded(id) {
    return this.regions.has(id);
  }

  hasFailed(id) {
    return this.failures.has(id);
  }

  get towers() {
    if (!this._towers) {
      // Stesso impianto presente in due file (export sovrapposti): una volta sola.
      const seen = new Set();
      this._towers = [];
      for (const region of this.regions.values()) {
        for (const t of region.towers) {
          const key = `${t.name}|${t.lat.toFixed(5)}|${t.lon.toFixed(5)}`;
          if (seen.has(key)) continue;
          seen.add(key);
          this._towers.push(t);
        }
      }
    }
    return this._towers;
  }

  get dropped() {
    let n = 0;
    for (const r of this.regions.values()) n += r.dropped;
    return n;
  }

  get meta() {
    const regions = [...this.regions.values()].map((r) => ({
      id: r.id,
      name: REGIONS_BY_ID.get(r.id)?.name ?? r.id,
      file: r.file,
      count: r.towers.length,
      generatedAt: r.meta.generatedAt ?? null,
      source: r.meta.source ?? null
    }));
    return { source: regions.find((r) => r.source)?.source ?? null, regions };
  }

  find(id) {
    if (!this._byId) this._byId = new Map(this.towers.map((t) => [String(t.id), t]));
    return this._byId.get(String(id));
  }

  /** Carica le regioni indicate (in parallelo). Restituisce { loaded: [...id], missing: [{ id, error }] }. */
  async ensure(ids, { signal } = {}) {
    const unique = [...new Set(ids)].filter((id) => REGIONS_BY_ID.has(id));
    const results = await Promise.all(unique.map((id) => this.load(id, signal)));
    return {
      loaded: unique.filter((id) => this.regions.has(id)),
      missing: unique.filter((id) => !this.regions.has(id)).map((id) => ({ id, error: this.failures.get(id) ?? results[unique.indexOf(id)] }))
    };
  }

  async load(id, signal) {
    if (this.regions.has(id)) return 'ok';
    if (this.pending.has(id)) return this.pending.get(id);
    const promise = this._load(id, signal).finally(() => this.pending.delete(id));
    this.pending.set(id, promise);
    return promise;
  }

  async _load(id, signal) {
    const region = REGIONS_BY_ID.get(id);
    this.failures.delete(id);

    const remembered = this._remembered(id);
    const candidates = regionFileCandidates(region, this.overrides[id]);
    if (remembered && candidates.includes(remembered)) candidates.splice(candidates.indexOf(remembered), 1), candidates.unshift(remembered);

    const tried = [];
    for (const file of candidates) {
      const outcome = await this._fetchFile(file, signal);
      if (outcome === NOT_FOUND) {
        tried.push(file);
        continue;
      }
      if (typeof outcome === 'string') {
        // Errore diverso da "non trovato" (rete assente, file non valido): inutile provare altri nomi.
        this.failures.set(id, outcome);
        return outcome;
      }
      const { payload } = outcome;
      let parsed;
      try {
        parsed = parseDataset(payload);
      } catch (err) {
        const message = `${file}: ${err.message}`;
        this.failures.set(id, message);
        return message;
      }
      // Gli id dei file partono tutti da 1: si prefissano con la regione per renderli unici.
      const towers = parsed.towers.map((t) => ({ ...t, id: `${id}:${t.id}`, region: id }));
      this.regions.set(id, { id, file, towers, meta: parsed.meta, received: parsed.received, dropped: parsed.dropped });
      this._remember(id, file);
      this._towers = null;
      this._byId = null;
      this.version += 1;
      return 'ok';
    }

    const message = `file non trovato nella cartella data (cercati: ${tried.slice(0, 3).join(', ')}…)`;
    this.failures.set(id, message);
    return message;
  }

  async _fetchFile(file, signal) {
    let response;
    try {
      // 'no-cache': riverifica sempre col server (GitHub Pages tiene i file in cache 10 minuti), senza riscaricarli se invariati.
      response = await this.fetchImpl(new URL(encodeURIComponent(file), this.baseUrl), { cache: 'no-cache', signal });
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      return 'connessione assente o dati non raggiungibili';
    }
    if (response.status === 404) return NOT_FOUND;
    if (!response.ok) return `${file}: errore del server (HTTP ${response.status})`;
    try {
      return { payload: await response.json() };
    } catch {
      return `${file}: il file non è un JSON valido`;
    }
  }

  _remembered(id) {
    try {
      return this.storage?.getItem(`dtt.regionFile.${id}`) ?? null;
    } catch {
      return null;
    }
  }

  _remember(id, file) {
    try {
      this.storage?.setItem(`dtt.regionFile.${id}`, file);
    } catch {
      /* archiviazione non disponibile: si riprova la ricerca del nome la volta dopo */
    }
  }
}
