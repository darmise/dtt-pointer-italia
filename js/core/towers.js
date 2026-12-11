// Modello dei ripetitori: validazione del dataset e selezione degli impianti vicini.
import { CONFIG } from '../config.js';
import { azimuthDeg, distanceKm } from './geo.js';
import { estimateSignal } from './radio.js';

const C = CONFIG.calc;
const POL_LABELS = { H: 'Orizzontale (H)', V: 'Verticale (V)', 'H+V': 'Mista (H+V)' };

export class DatasetError extends Error {
  constructor(message) {
    super(message);
    this.name = 'DatasetError';
  }
}

/* ---------- conversioni sicure ---------- */

function num(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

const whole = (value) => {
  const n = num(value);
  return n === null ? null : Math.round(n);
};

function text(value) {
  if (value === null || value === undefined || typeof value === 'boolean') return null;
  const t = String(value).trim();
  return t || null;
}

/** 27, 27.0 e "27" diventano tutti "27". */
function channelLabel(value) {
  const n = num(value);
  return n !== null && Number.isInteger(n) ? String(n) : text(value);
}

/** Polarizzazione prevalente di un canale: 'H', 'V', 'H+V' (potenze uguali) o null. */
function polCode(erpH, erpV) {
  if (erpH === null && erpV === null) return null;
  if (erpV === null) return 'H';
  if (erpH === null) return 'V';
  if (erpH === erpV) return 'H+V';
  return erpH > erpV ? 'H' : 'V';
}

export function sanitizeChannel(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const erpH = num(raw.erpH);
  const erpV = num(raw.erpV);
  const channel = {
    channel: channelLabel(raw.channel),
    operator: text(raw.operator),
    bouquet: text(raw.bouquet),
    standard: text(raw.standard),
    erpH,
    erpV,
    freqMhz: num(raw.freqMhz),
    plantId: text(raw.plantId),
    pol: polCode(erpH, erpV)
  };
  const hasData = ['channel', 'operator', 'bouquet', 'standard', 'erpH', 'erpV', 'freqMhz', 'plantId'].some(
    (key) => channel[key] !== null
  );
  return hasData ? channel : null;
}

const channelErp = (c) => {
  const values = [c.erpH, c.erpV].filter((v) => v !== null);
  return values.length ? Math.max(...values) : null;
};

/** Normalizza un ripetitore grezzo; null se non utilizzabile. */
export function sanitizeTower(raw, index = 0) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;

  const lat = num(raw.lat);
  const lon = num(raw.lon);
  if (lat === null || lon === null) return null;
  const b = C.italyBounds;
  if (lat < b.minLat || lat > b.maxLat || lon < b.minLon || lon > b.maxLon) return null;

  const channels = Array.isArray(raw.channels) ? raw.channels.map(sanitizeChannel).filter(Boolean) : [];

  let mux;
  if (Array.isArray(raw.mux)) mux = raw.mux.map(String);
  else if (typeof raw.mux === 'string' && raw.mux.trim()) {
    mux = raw.mux.split(',').map((p) => p.trim()).filter(Boolean);
  } else {
    const labels = channels.map((c) => [c.operator, c.bouquet].filter(Boolean).join(' - ')).filter(Boolean);
    mux = [...new Set(labels)];
  }

  // ERP del sito: se non indicata, quella del canale più potente. Polarizzazione: quella comune a tutti i canali, o "mista".
  let erp = num(raw.erp);
  let pol = text(raw.pol);
  if (erp === null) {
    const powers = channels.map(channelErp).filter((v) => v !== null);
    if (powers.length) erp = Math.max(...powers);
  }
  if (pol === null) {
    const codes = new Set(channels.map((c) => c.pol).filter(Boolean));
    if (codes.size === 1) pol = POL_LABELS[[...codes][0]];
    else if (codes.size > 1) pol = 'Mista (H e V)';
  }

  const id = raw.id === null || raw.id === undefined || typeof raw.id === 'boolean' ? index + 1 : raw.id;

  return {
    id,
    name: text(raw.name) ?? `Impianto ${index + 1}`,
    lat,
    lon,
    alt: whole(raw.alt),
    antennaHeight: num(raw.antennaHeight),
    pol,
    erp,
    mux,
    channels
  };
}

export const sanitizeTowers = (rawList) => rawList.map((raw, i) => sanitizeTower(raw, i)).filter(Boolean);

/** Accetta `{ meta, towers: [...] }` oppure un array semplice. */
export function parseDataset(payload) {
  const rawList = Array.isArray(payload) ? payload : Array.isArray(payload?.towers) ? payload.towers : null;
  if (!rawList) throw new DatasetError('Formato dataset non riconosciuto');

  const towers = sanitizeTowers(rawList);
  if (towers.length === 0) throw new DatasetError('Il dataset non contiene ripetitori validi');

  const meta = Array.isArray(payload) ? { source: 'unknown' } : { ...(payload.meta ?? {}) };
  meta.count = towers.length;
  // Righe presenti nel file ma scartate perché non valide (coordinate mancanti o fuori dall'Italia).
  return { towers, meta, received: rawList.length, dropped: rawList.length - towers.length };
}

/**
 * Impianti entro `maxDistanceKm` (qualunque regione), ordinati per distanza, con azimut e indice di segnale.
 * Il punteggio si calcola solo per quelli nel raggio: con un dataset nazionale sono pochi su migliaia.
 */
export function rankTowers(userLat, userLon, towers, maxDistanceKm = C.maxTowerDistanceKm, freqMhz = C.freqMhz) {
  const ranked = [];
  for (const tower of towers) {
    const dist = distanceKm(userLat, userLon, tower.lat, tower.lon);
    if (dist > maxDistanceKm) continue;
    ranked.push({
      tower,
      distanceKm: dist,
      azimuth: azimuthDeg(userLat, userLon, tower.lat, tower.lon),
      score: estimateSignal(dist, tower.erp, { freqMhz }).index
    });
  }
  return ranked.sort((a, b) => a.distanceKm - b.distanceKm);
}

const round = (value, decimals) => {
  const f = 10 ** decimals;
  return Math.round(value * f) / f;
};

/** Forma usata dall'interfaccia (camelCase, valori arrotondati). */
export function rankedToApi({ tower, distanceKm: dist, azimuth, score }) {
  return {
    id: tower.id,
    name: tower.name,
    lat: tower.lat,
    lon: tower.lon,
    alt: tower.alt,
    antennaHeight: tower.antennaHeight,
    pol: tower.pol,
    erp: tower.erp,
    mux: [...tower.mux],
    channels: tower.channels.map((c) => ({ ...c })),
    distanceKm: round(dist, 2),
    azimuth: round(azimuth, 1),
    score
  };
}
