// Casi d'uso dell'app, eseguiti nel browser: elenco impianti vicini, ordinamento per visuale libera,
// analisi della visuale. Nessun server: il dataset è un file statico e le quote arrivano da servizi pubblici.
import { CONFIG } from '../config.js';
import { analyzeLineOfSight, buildSamplePoints } from '../core/los.js';
import { rankTowers, rankedToApi } from '../core/towers.js';
import { ElevationError } from './elevation.js';

const C = CONFIG.calc;

export const SORT_MODES = ['visibility', 'distance'];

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
  status: los.status,
  obstructionM: los.obstructionM,
  worstClearanceM: los.worstClearanceM,
  obstacleDistanceKm: los.obstacleDistanceKm
});

/** Prima la visuale migliore, a parità la distanza minore. */
export function visibilitySortKey(apiTower) {
  const v = apiTower.visibility;
  const group = v ? VISIBILITY_ORDER[v.status] ?? NOT_EVALUATED : NOT_EVALUATED;
  return [group, apiTower.distanceKm];
}

export const compareByVisibility = (a, b) => {
  const [ga, da] = visibilitySortKey(a);
  const [gb, db] = visibilitySortKey(b);
  return ga - gb || da - db;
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
   * e, con sort 'visibility', l'elenco è ordinato per visuale migliore e poi per vicinanza.
   * Se l'altimetria non è raggiungibile l'ordine resta per distanza.
   */
  async nearby(lat, lon, { maxKm = C.maxTowerDistanceKm, visibility = false, sort = 'visibility', signal } = {}) {
    const ranked = rankTowers(lat, lon, this.dataset.towers, maxKm);
    const towers = ranked.map(rankedToApi);

    const ranking = {
      mode: 'distance',
      visibilityComputed: false,
      simulated: this.elevation.simulated,
      evaluated: 0,
      error: null
    };

    if (visibility && ranked.length) {
      const subset = ranked.slice(0, C.maxVisibilityTowers).map((r) => r.tower);
      try {
        const results = await this.lineOfSightMany(subset, lat, lon, signal);
        for (const t of towers) {
          const los = results.get(String(t.id));
          t.visibility = los ? visibilitySummary(los) : null;
        }
        ranking.visibilityComputed = true;
        ranking.evaluated = results.size;
        if (sort === 'visibility') {
          towers.sort(compareByVisibility);
          ranking.mode = 'visibility';
        }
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

    return { radiusKm: maxKm, ranking, towers };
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
      const flat = plans.flatMap((p) => p.samples);
      const elevations = await this.elevation.fetch(flat, { signal }); // può lanciare ElevationError

      let offset = 0;
      for (const { tower, samples } of plans) {
        const slice = elevations.slice(offset, offset + samples.length);
        offset += samples.length;
        const payload = this.analyze(tower, samples, slice);
        this.cache.set(cacheKey(tower, lat, lon), payload);
        results.set(String(tower.id), payload);
      }
      while (this.cache.size > C.losCacheSize) this.cache.delete(this.cache.keys().next().value);
    }

    return results;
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
