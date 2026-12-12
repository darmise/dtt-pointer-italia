// Ricerca del comune di riferimento con il servizio gratuito di Open-Meteo (dati GeoNames), senza chiave.
// Serve solo a sapere in quale regione ci si trova: i file da scaricare sono quelli di quella regione e delle confinanti.
import { findRegionByName, nearestRegion } from '../core/regions.js';
import { fetchJson } from './elevation.js';

export class GeocodingError extends Error {
  constructor(message) {
    super(message);
    this.name = 'GeocodingError';
  }
}

const SEARCH_URL = 'https://geocoding-api.open-meteo.com/v1/search';

/** Risultato -> { name, province, region, regionId, lat, lon } (solo luoghi in Italia). */
export function parseCityResults(body) {
  const list = Array.isArray(body?.results) ? body.results : [];
  const seen = new Set();
  const cities = [];
  for (const r of list) {
    if (r?.country_code && r.country_code !== 'IT') continue;
    const lat = Number(r.latitude);
    const lon = Number(r.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || !r.name) continue;

    // La regione è nel campo admin1; se non si riconosce si ricava dalla posizione.
    const byName = findRegionByName(r.admin1);
    const region = byName ?? nearestRegion(lat, lon);
    const province = String(r.admin2 ?? '').replace(/^(Provincia|Città metropolitana|Libero consorzio comunale) di /i, '') || null;

    const key = `${r.name}|${province}|${region.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    cities.push({ name: r.name, province, region: region.name, regionId: region.id, lat, lon, population: r.population ?? 0 });
  }
  return cities.sort((a, b) => b.population - a.population);
}

export async function searchCities(query, { signal, getJson = fetchJson } = {}) {
  const q = String(query ?? '').trim();
  if (q.length < 2) return [];
  const url = `${SEARCH_URL}?name=${encodeURIComponent(q)}&count=10&language=it&format=json&countryCode=IT`;
  let body;
  try {
    body = await getJson(url, { signal });
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    throw new GeocodingError(err?.message || 'servizio non raggiungibile');
  }
  return parseCityResults(body);
}
