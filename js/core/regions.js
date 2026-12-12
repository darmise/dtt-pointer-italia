// Le 20 regioni italiane: riquadro geografico approssimato e regioni confinanti.
// Serve a decidere QUALI file regionali scaricare (la regione scelta e quelle confinanti abbastanza vicine),
// non a localizzare con precisione: i riquadri sono volutamente un po' larghi (gli impianti oltre il raggio
// vengono comunque scartati dal filtro di distanza), per non perdere impianti vicino ai confini.
import { distanceKm } from './geo.js';

/** Margine aggiunto al raggio quando si decide se una regione confinante è "vicina" (riquadri approssimati). */
export const REGION_MARGIN_KM = 10;

// bbox = [latMin, latMax, lonMin, lonMax]
export const REGIONS = [
  { id: 'valle-d-aosta', name: "Valle d'Aosta", aliases: ['aosta valley', 'vallee d aoste'], bbox: [45.4, 46.05, 6.75, 8.0], neighbors: ['piemonte'] },
  { id: 'piemonte', name: 'Piemonte', aliases: ['piedmont'], bbox: [44.0, 46.55, 6.55, 9.3], neighbors: ['valle-d-aosta', 'lombardia', 'liguria', 'emilia-romagna'] },
  { id: 'lombardia', name: 'Lombardia', aliases: ['lombardy'], bbox: [44.6, 46.7, 8.4, 11.5], neighbors: ['piemonte', 'emilia-romagna', 'veneto', 'trentino-alto-adige'] },
  { id: 'trentino-alto-adige', name: 'Trentino-Alto Adige', aliases: ['trentino south tyrol', 'trentino sudtirol', 'trentino alto adige sudtirol', 'sudtirol', 'south tyrol', 'trentino'], bbox: [45.6, 47.15, 10.3, 12.55], neighbors: ['lombardia', 'veneto'] },
  { id: 'veneto', name: 'Veneto', aliases: ['venetia'], bbox: [44.7, 46.75, 10.55, 13.15], neighbors: ['trentino-alto-adige', 'lombardia', 'emilia-romagna', 'friuli-venezia-giulia'] },
  { id: 'friuli-venezia-giulia', name: 'Friuli-Venezia Giulia', aliases: ['friuli', 'friuli venezia giulia'], bbox: [45.5, 46.7, 12.25, 14.0], neighbors: ['veneto'] },
  { id: 'liguria', name: 'Liguria', aliases: [], bbox: [43.7, 44.7, 7.4, 10.15], neighbors: ['piemonte', 'emilia-romagna', 'toscana'] },
  { id: 'emilia-romagna', name: 'Emilia-Romagna', aliases: ['emilia romagna'], bbox: [43.65, 45.2, 9.15, 12.85], neighbors: ['piemonte', 'lombardia', 'veneto', 'liguria', 'toscana', 'marche'] },
  { id: 'toscana', name: 'Toscana', aliases: ['tuscany'], bbox: [42.2, 44.55, 9.6, 12.45], neighbors: ['liguria', 'emilia-romagna', 'marche', 'umbria', 'lazio'] },
  { id: 'umbria', name: 'Umbria', aliases: [], bbox: [42.3, 43.7, 11.85, 13.3], neighbors: ['toscana', 'marche', 'lazio'] },
  { id: 'marche', name: 'Marche', aliases: ['the marches'], bbox: [42.6, 44.05, 12.1, 14.0], neighbors: ['emilia-romagna', 'toscana', 'umbria', 'lazio', 'abruzzo'] },
  { id: 'lazio', name: 'Lazio', aliases: ['latium'], bbox: [40.75, 42.9, 11.4, 13.95], neighbors: ['toscana', 'umbria', 'marche', 'abruzzo', 'molise', 'campania'] },
  { id: 'abruzzo', name: 'Abruzzo', aliases: ['abruzzi'], bbox: [41.6, 42.95, 13.0, 14.85], neighbors: ['marche', 'lazio', 'molise'] },
  { id: 'molise', name: 'Molise', aliases: [], bbox: [41.3, 42.1, 13.9, 15.2], neighbors: ['abruzzo', 'lazio', 'campania', 'puglia'] },
  { id: 'campania', name: 'Campania', aliases: [], bbox: [39.95, 41.55, 13.7, 15.85], neighbors: ['lazio', 'molise', 'puglia', 'basilicata'] },
  { id: 'puglia', name: 'Puglia', aliases: ['apulia'], bbox: [39.75, 42.25, 14.9, 18.6], boxes: [[41.0, 42.25, 14.9, 16.3], [39.75, 41.2, 16.05, 18.6]], neighbors: ['molise', 'campania', 'basilicata'] },
  { id: 'basilicata', name: 'Basilicata', aliases: ['lucania'], bbox: [39.85, 41.2, 15.3, 16.95], neighbors: ['campania', 'puglia', 'calabria'] },
  { id: 'calabria', name: 'Calabria', aliases: [], bbox: [37.85, 40.2, 15.6, 17.25], neighbors: ['basilicata', 'sicilia'] },
  { id: 'sicilia', name: 'Sicilia', aliases: ['sicily'], bbox: [35.4, 38.9, 11.85, 15.7], neighbors: ['calabria'] },
  { id: 'sardegna', name: 'Sardegna', aliases: ['sardinia'], bbox: [38.8, 41.35, 8.05, 9.9], neighbors: [] }
];

export const REGIONS_BY_ID = new Map(REGIONS.map((r) => [r.id, r]));

/** Minuscolo, senza accenti né punteggiatura: "Valle d'Aosta" -> "valle d aosta". */
export function normalizeText(text) {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const NAME_INDEX = new Map();
for (const region of REGIONS) {
  for (const name of [region.name, region.id, ...region.aliases]) NAME_INDEX.set(normalizeText(name), region);
}

/** Regione dal nome (anche con varianti, accenti o in inglese). `null` se non riconosciuta. */
export function findRegionByName(text) {
  const key = normalizeText(text);
  if (!key) return null;
  if (NAME_INDEX.has(key)) return NAME_INDEX.get(key);
  // "Regione Puglia", "Provincia autonoma di Trento": si cerca un nome noto contenuto nel testo
  for (const [name, region] of NAME_INDEX) if (name.length >= 5 && key.includes(name)) return region;
  return null;
}

/** Distanza (km) fra un punto e il riquadro di una regione; 0 se il punto è dentro. */
export function bboxDistanceKm(bbox, lat, lon) {
  const [latMin, latMax, lonMin, lonMax] = bbox;
  const nearLat = Math.min(Math.max(lat, latMin), latMax);
  const nearLon = Math.min(Math.max(lon, lonMin), lonMax);
  return distanceKm(lat, lon, nearLat, nearLon);
}

/** Distanza dalla regione: minima fra i suoi riquadri (di solito uno; Puglia ne ha due perché è molto allungata). */
export function regionDistanceKm(region, lat, lon) {
  return Math.min(...(region.boxes ?? [region.bbox]).map((box) => bboxDistanceKm(box, lat, lon)));
}

const center = (r) => [(r.bbox[0] + r.bbox[1]) / 2, (r.bbox[2] + r.bbox[3]) / 2];

export function regionCenter(region) {
  const [lat, lon] = center(region);
  return { lat, lon };
}

/** Regione più probabile per un punto (quando il nome non è riconosciuto): riquadro più vicino, poi centro più vicino. */
export function nearestRegion(lat, lon) {
  return [...REGIONS].sort((a, b) => {
    const da = regionDistanceKm(a, lat, lon);
    const db = regionDistanceKm(b, lat, lon);
    if (Math.abs(da - db) > 0.01) return da - db;
    return distanceKm(lat, lon, ...center(a)) - distanceKm(lat, lon, ...center(b));
  })[0];
}

/**
 * File da scaricare per la città scelta: la sua regione e le regioni CONFINANTI che arrivano entro `radiusKm`
 * (più un margine) dal punto. Una regione senza confinanti vicini (o la Sardegna) carica solo se stessa.
 * Ordinate dalla più vicina.
 */
export function regionsToLoad(homeId, point, radiusKm, margin = REGION_MARGIN_KM) {
  const home = REGIONS_BY_ID.get(homeId);
  if (!home) return [];
  const near = home.neighbors
    .map((id) => REGIONS_BY_ID.get(id))
    .map((region) => ({ region, km: regionDistanceKm(region, point.lat, point.lon) }))
    .filter(({ km }) => km <= radiusKm + margin)
    .sort((a, b) => a.km - b.km)
    .map(({ region }) => region.id);
  return [home.id, ...near];
}

/** Tutte le regioni (non solo le confinanti) che arrivano entro `radiusKm` dalla posizione: serve se si è lontani dalla città scelta. */
export function regionsNear(lat, lon, radiusKm, margin = REGION_MARGIN_KM) {
  return REGIONS.map((region) => ({ region, km: regionDistanceKm(region, lat, lon), mid: distanceKm(lat, lon, ...center(region)) }))
    .filter(({ km }) => km <= radiusKm + margin)
    .sort((a, b) => (Math.abs(a.km - b.km) > 0.01 ? a.km - b.km : a.mid - b.mid)) // riquadri sovrapposti: prima quella col centro più vicino
    .map(({ region }) => region.id);
}

/**
 * Nomi di file plausibili per una regione (GitHub Pages distingue maiuscole e minuscole, e non so come
 * sono stati nominati i file): "Basilicata", "basilicata", "friuli-venezia-giulia", "Valle d'Aosta"...
 * Il primo che esiste viene usato. Si può forzare un nome in CONFIG.regionFiles.
 */
export function regionFileCandidates(region, override = null) {
  const out = [];
  const add = (name) => {
    const file = `${name}.json`;
    if (name && !out.includes(file)) out.push(file);
  };
  if (override) add(String(override).replace(/\.json$/i, ''));

  const raw = region.name; // "Valle d'Aosta", "Emilia-Romagna"
  add(raw);
  add(raw.toLowerCase());
  add(region.id);

  const words = raw.split(/[\s'’-]+/).filter(Boolean); // ["Valle","d","Aosta"]
  const merged = raw.replace(/['’]/g, '').split(/[\s-]+/).filter(Boolean); // ["Valle","dAosta"]
  for (const parts of [words, merged]) {
    for (const sep of ['-', '_', ' ', '']) {
      add(parts.join(sep));
      add(parts.join(sep).toLowerCase());
    }
  }
  return out;
}
