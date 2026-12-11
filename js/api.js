// Accesso ai dati dell'app. Prima era un client HTTP verso un backend: ora tutto gira nel browser
// (dataset statico + quote del terreno da servizi pubblici), con le stesse funzioni e le stesse forme di risposta.
import { parseDataset } from './core/towers.js';
import { createProvider, ElevationError } from './services/elevation.js';
import { NotFoundError, PointerService, SORT_MODES } from './services/pointerService.js';

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

const DATASET_URL = new URL('../data/ripetitori-italia.json', import.meta.url);

/** `?terrain=simulated` usa un terreno finto (demo offline); altrimenti quote reali da Open-Meteo. */
function terrainFromUrl() {
  const value = new URLSearchParams(globalThis.location?.search ?? '').get('terrain');
  return value === 'simulated' ? 'simulated' : 'open-meteo';
}

let servicePromise = null;

async function loadService() {
  let response;
  try {
    // 'no-cache': il browser riverifica sempre il file (GitHub Pages lo tiene in cache 10 minuti), ma non lo riscarica se è invariato.
    response = await fetch(DATASET_URL, { cache: 'no-cache' });
  } catch {
    throw new ApiError(0, 'Dati degli impianti non raggiungibili (connessione assente?)');
  }
  if (!response.ok) throw new ApiError(response.status, `Dati degli impianti non trovati (HTTP ${response.status})`);

  let dataset;
  try {
    dataset = parseDataset(await response.json());
  } catch (err) {
    throw new ApiError(500, `Dati degli impianti non validi: ${err.message}`);
  }
  return new PointerService(dataset, createProvider(terrainFromUrl()));
}

/** Il dataset (anche nazionale) si scarica una sola volta; un errore consente di riprovare. */
function getService() {
  servicePromise ??= loadService().catch((err) => {
    servicePromise = null;
    throw err;
  });
  return servicePromise;
}

export async function fetchMeta() {
  return (await getService()).meta();
}

/**
 * Impianti entro il raggio. `visibility: false` = risposta immediata, ordinata per distanza;
 * `visibility: true` aggiunge la verifica della visuale libera e, con sort 'visibility',
 * ordina per visuale migliore e poi per vicinanza.
 */
export async function fetchNearby(lat, lon, { visibility = false, sort = 'visibility', signal } = {}) {
  if (!SORT_MODES.includes(sort)) throw new ApiError(400, `Ordinamento non valido: ${sort}`);
  const service = await getService();
  return service.nearby(lat, lon, { visibility, sort, signal });
}

export async function fetchLineOfSight(lat, lon, towerId, { signal } = {}) {
  const service = await getService();
  try {
    return await service.lineOfSight(lat, lon, towerId, { signal });
  } catch (err) {
    if (err instanceof NotFoundError) throw new ApiError(404, err.message);
    if (err instanceof ElevationError) throw new ApiError(502, `Altimetria non disponibile: ${err.message}`);
    throw err;
  }
}
