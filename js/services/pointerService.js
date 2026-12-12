// Casi d'uso dell'app, eseguiti nel browser: elenco impianti vicini, ordinamento per visuale libera,
// analisi della visuale. Nessun server: il dataset è un file statico e le quote arrivano da servizi pubblici.
import { CONFIG } from '../config.js';
import { analyzeLineOfSight, buildSamplePoints } from '../core/los.js';
import { rankTowers, rankedToApi } from '../core/towers.js';
import { signalBars } from '../core/radio.js';
import { DEFAULT_SATELLITE, analyzeHorizon, horizonSamples, satellitePointing } from '../core/satellite.js';
import { ElevationError, mapPool } from './elevation.js';

const C = CONFIG.calc;

export const SORT_MODES = ['signal', 'distance'];

// Ordine di preferenza della visuale: libera, al limite, non valutabile, ostacolata.
const VISIBILITY_ORDER = { clear: 0, marginal: 1, unknown: 2, obstructed: 3 };
const NOT_EVALUATED = Math.max(...Object.values(VISIBILITY_ORDER)) + 1; // oltre il limite di calcolo

export class NotFoundError extends Error {
  constructor(message) {
    super(message);
    this.name = 'NotFoundError';
  }
}

const visibilitySummary = (los) => ({
  ...(los.error ? { error: los.error } : {}),
  status: los.status,
  obstructionM: los.obstructionM,
  worstClearanceM: los.worstClearanceM,
  obstacleDistanceKm: los.obstacleDistanceKm
});

/**
 * Ordine dell'elenco: 1) più tacche di segnale (la potenza stimata), 2) visuale migliore, 3) distanza minore.
 * Finché la visuale non è calcolata conta solo il segnale e poi la distanza.
 */
export function signalSortKey(apiTower) {
  const v = apiTower.visibility;
  const group = v ? VISIBILITY_ORDER[v.status] ?? NOT_EVALUATED : NOT_EVALUATED;
  return [-signalBars(apiTower.score), group, apiTower.distanceKm];
}

export const compareBySignal = (a, b) => {
  const [ba, ga, da] = signalSortKey(a);
  const [bb, gb, db] = signalSortKey(b);
  return ba - bb || ga - gb || da - db;
};

export class PointerService {
  constructor(dataset, elevation) {
    this.dataset = dataset;
    this.elevation = elevation;
    this.byId = null; // solo per dataset statici; i dataset per regione hanno find()
    this.cache = new Map(); // LRU: l'ordine di inserimento è quello di uso
  }

  meta() {
    return {
      dataset: this.dataset.meta,
      towerCount: this.dataset.towers.length,
      droppedCount: this.dataset.dropped ?? 0,
      regions: this.dataset.meta?.regions ?? [],
      elevation: { provider: this.elevation.name, simulated: this.elevation.simulated }
    };
  }

  /**
   * Impianti entro il raggio. Senza `visibility` l'ordine è per distanza (risposta immediata).
   * Con `visibility` si calcola la visuale libera verso i più vicini (una sola richiesta altimetrica)
   * e, con sort 'signal', l'elenco è ordinato per tacche di segnale, poi visuale migliore, poi vicinanza.
   * Se l'altimetria non è raggiungibile l'ordine resta per distanza.
   */
  async nearby(lat, lon, { maxKm = C.maxTowerDistanceKm, minBars = 1, visibility = false, sort = 'signal', signal } = {}) {
    // Filtri in ordine: distanza massima, tacche minime di segnale (qui sotto), poi la visuale (calcolata dopo, sui rimasti).
    const inRadius = rankTowers(lat, lon, this.dataset.towers, maxKm);
    const ranked = minBars > 1 ? inRadius.filter((r) => signalBars(r.score) >= minBars) : inRadius;
    const belowMinBars = inRadius.length - ranked.length;
    const towers = ranked.map(rankedToApi);
    if (sort === 'signal') towers.sort(compareBySignal); // prima del calcolo della visuale: segnale, poi distanza

    const ranking = {
      mode: sort === 'signal' ? 'signal' : 'distance',
      visibilityComputed: false,
      simulated: this.elevation.simulated,
      evaluated: 0,
      failed: 0,
      failedReason: null,
      error: null
    };

    if (visibility && ranked.length) {
      // La visuale si calcola per i migliori candidati secondo l'ordine scelto (segnale, poi distanza).
      const order = new Map(towers.map((t, i) => [String(t.id), i]));
      const subset = [...ranked].sort((a, b) => order.get(String(a.tower.id)) - order.get(String(b.tower.id))).slice(0, C.maxVisibilityTowers).map((r) => r.tower);
      try {
        const results = await this.lineOfSightMany(subset, lat, lon, signal);
        for (const t of towers) {
          const los = results.get(String(t.id));
          t.visibility = los ? visibilitySummary(los) : null;
        }
        ranking.visibilityComputed = true;
        ranking.evaluated = results.size;
        const failed = [...results.values()].filter((r) => r.error);
        ranking.failed = failed.length; // impianti per cui il terreno non si è potuto leggere (ritentabili)
        ranking.failedReason = failed[0]?.error ?? null;
        if (sort === 'signal') towers.sort(compareBySignal);
      } catch (err) {
        if (err?.name === 'AbortError') throw err;
        if (!(err instanceof ElevationError)) throw err;
        ranking.error = err.message;
      }
    }

    towers.forEach((t, i) => {
      t.visibility ??= null;
      t.rank = i + 1;
    });

    return { radiusKm: maxKm, minBars, belowMinBars, ranking, towers };
  }

  /**
   * Puntamento verso un satellite geostazionario: azimut, elevazione e inclinazione LNB si calcolano sempre (nessuna rete);
   * l'orizzonte nella direzione del satellite si controlla con le quote del terreno. Se le quote non si leggono,
   * `horizon` è 'unknown' con il motivo: il puntamento resta valido.
   */
  async satellite(lat, lon, satellite = DEFAULT_SATELLITE, { signal } = {}) {
    const pointing = satellitePointing(lat, lon, satellite.longitudeDeg);
    if (pointing.elevationDeg < 3) {
      return { satellite, pointing, horizon: { status: 'unknown', error: 'il satellite è troppo basso sull’orizzonte da qui' } };
    }
    const samples = horizonSamples(lat, lon, pointing.azimuthDeg);
    try {
      const elevations = await this.elevation.fetch(samples, { signal });
      const profile = samples.map((s, i) => ({ distanceKm: s.distanceKm, elevationM: elevations[i] }));
      const horizon = analyzeHorizon(profile, { satElevationDeg: pointing.elevationDeg });
      return { satellite, pointing, horizon: { ...horizon, simulated: this.elevation.simulated, provider: this.elevation.name } };
    } catch (err) {
      if (err?.name === 'AbortError' || !(err instanceof ElevationError)) throw err;
      return { satellite, pointing, horizon: { status: 'unknown', error: err.message } };
    }
  }

  findTower(id) {
    if (typeof this.dataset.find === 'function') return this.dataset.find(id);
    this.byId ??= new Map(this.dataset.towers.map((t) => [String(t.id), t]));
    return this.byId.get(String(id));
  }

  async lineOfSight(lat, lon, towerId, { signal } = {}) {
    const tower = this.findTower(towerId);
    if (!tower) throw new NotFoundError(`Ripetitore ${JSON.stringify(towerId)} non trovato`);
    const results = await this.lineOfSightMany([tower], lat, lon, signal);
    return results.get(String(tower.id));
  }

  /**
   * Visuale per più impianti con UNA richiesta altimetrica (a blocchi, dentro il provider).
   * Usa la cache: ~110 m di risoluzione, spostamenti minori riusano il risultato. Può lanciare ElevationError.
   */
  async lineOfSightMany(towers, lat, lon, signal) {
    const results = new Map();
    const missing = [];

    for (const tower of towers) {
      const key = cacheKey(tower, lat, lon);
      const cached = this.cache.get(key);
      if (cached) {
        this.cache.delete(key);
        this.cache.set(key, cached); // segna come usato di recente
        results.set(String(tower.id), cached);
      } else {
        missing.push(tower);
      }
    }

    if (missing.length) {
      const plans = missing.map((tower) => ({ tower, samples: buildSamplePoints(lat, lon, tower.lat, tower.lon) }));
      // Gruppi di pochi impianti: se il servizio delle quote fallisce su un gruppo, gli altri restano validi.
      const groups = [];
      for (let i = 0; i < plans.length; i += C.losGroupSize) groups.push(plans.slice(i, i + C.losGroupSize));
      let succeeded = 0;
      let lastError = null;
      await mapPool(groups, 2, async (group) => {
        try {
          const elevations = await this.elevation.fetch(group.flatMap((p) => p.samples), { signal });
          let offset = 0;
          for (const { tower, samples } of group) {
            const slice = elevations.slice(offset, offset + samples.length);
            offset += samples.length;
            const payload = this.analyze(tower, samples, slice);
            this.cache.set(cacheKey(tower, lat, lon), payload);
            results.set(String(tower.id), payload);
          }
          succeeded++;
        } catch (err) {
          if (err?.name === 'AbortError' || !(err instanceof ElevationError)) throw err;
          lastError = err;
          // Non si memorizza: al prossimo calcolo si riprova.
          for (const { tower } of group) results.set(String(tower.id), this.failed(tower, err.message));
        }
      }, signal);
      // Nulla è riuscito e non c'era nulla in cache: errore complessivo (l'elenco resta senza visuale).
      if (succeeded === 0 && lastError && results.size === missing.length) throw lastError;
      while (this.cache.size > C.losCacheSize) this.cache.delete(this.cache.keys().next().value);
    }

    return results;
  }

  /** Esito per un impianto di cui non si è riusciti a leggere il terreno: 'unknown' con il motivo. */
  failed(tower, message) {
    return {
      towerId: tower.id,
      simulated: this.elevation.simulated,
      provider: this.elevation.name,
      status: 'unknown',
      worstClearanceM: null,
      obstacleDistanceKm: null,
      obstructionM: 0,
      error: message
    };
  }

  analyze(tower, samples, elevations) {
    const profile = samples.map((s, i) => ({ distanceKm: s.distanceKm, elevationM: elevations[i] }));
    const result = analyzeLineOfSight(profile, {
      txHeightM: tower.antennaHeight ?? C.defaultTxAntennaHeightM,
      rxHeightM: C.rxAntennaHeightM,
      txGroundM: tower.alt
    });
    return {
      towerId: tower.id,
      simulated: this.elevation.simulated,
      provider: this.elevation.name,
      ...result
    };
  }
}

const cacheKey = (tower, lat, lon) => `${tower.id}:${lat.toFixed(3)}:${lon.toFixed(3)}`;
