// Accesso ai dati dell'app. Tutto gira nel browser: i dati degli impianti sono file statici, uno per regione,
// scaricati solo per la regione scelta e per le confinanti vicine; le quote del terreno arrivano da servizi pubblici.
// Le funzioni e le forme di risposta sono quelle usate dall'interfaccia.
import { CONFIG } from './config.js';
import { createProvider, ElevationError } from './services/elevation.js';
import { NotFoundError, PointerService, SORT_MODES } from './services/pointerService.js';
import { RegionDataStore } from './services/regionData.js';

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

const DATA_URL = new URL('../data/', import.meta.url);

/** `?terrain=simulated` usa un terreno finto (demo offline); altrimenti quote reali da Open-Meteo. */
function terrainFromUrl() {
  const value = new URLSearchParams(globalThis.location?.search ?? '').get('terrain');
  return value === 'simulated' ? 'simulated' : 'open-meteo';
}

function safeStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null; // accesso negato (modalità privata, blocco dei dati del sito)
  }
}

export const regionStore = new RegionDataStore({ baseUrl: DATA_URL, overrides: CONFIG.regionFiles, storage: safeStorage() });
const service = new PointerService(regionStore, createProvider(terrainFromUrl(), { storage: safeStorage() }));

/** Scarica (se non già presenti) i file delle regioni indicate. { loaded: [id], missing: [{ id, error }] } */
export function ensureRegions(ids, { signal } = {}) {
  return regionStore.ensure(ids, { signal });
}

export const isRegionLoaded = (id) => regionStore.isLoaded(id);
export const hasRegionFailed = (id) => regionStore.hasFailed(id);

/** Puntamento verso il satellite (Hot Bird 13°E per Tivùsat) dalla posizione data. */
export function fetchSatellite(lat, lon, { signal } = {}) {
  return service.satellite(lat, lon, undefined, { signal });
}

export async function fetchMeta() {
  return service.meta();
}

/**
 * Impianti entro il raggio fra quelli caricati. `visibility: false` = risposta immediata, ordinata per distanza;
 * `visibility: true` aggiunge la verifica della visuale libera e, con sort 'signal', ordina per tacche di segnale,
 * poi per visuale migliore e poi per vicinanza. `maxKm`: distanza massima scelta dall'utente; `minBars`: tacche minime di segnale.
 */
export async function fetchNearby(lat, lon, { visibility = false, sort = 'signal', maxKm, minBars, signal } = {}) {
  if (!SORT_MODES.includes(sort)) throw new ApiError(400, `Ordinamento non valido: ${sort}`);
  return service.nearby(lat, lon, { visibility, sort, signal, ...(maxKm ? { maxKm } : {}), ...(minBars ? { minBars } : {}) });
}

export async function fetchLineOfSight(lat, lon, towerId, { signal } = {}) {
  try {
    return await service.lineOfSight(lat, lon, towerId, { signal });
  } catch (err) {
    if (err instanceof NotFoundError) throw new ApiError(404, err.message);
    if (err instanceof ElevationError) throw new ApiError(502, `Altimetria non disponibile: ${err.message}`);
    throw err;
  }
}
