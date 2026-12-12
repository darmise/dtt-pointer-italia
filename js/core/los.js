// Analisi della visuale libera (line of sight) con curvatura terrestre e zona di Fresnel.
import { CONFIG } from '../config.js';
import { distanceKm, interpolatePath, roundHalfUp } from './geo.js';

const C = CONFIG.calc;

/** Quanto la curvatura (raggio effettivo k·R) solleva il terreno a d1 km dal Rx. */
export const earthBulgeM = (d1Km, d2Km, k = C.kFactor) => (d1Km * d2Km) / (12.742 * k);

/** Raggio della 1a zona di Fresnel in metri (distanze in km, frequenza in MHz). */
export function fresnelRadiusM(d1Km, d2Km, freqMhz) {
  const total = d1Km + d2Km;
  if (total <= 0) return 0;
  return 17.31 * Math.sqrt((d1Km * d2Km) / ((freqMhz / 1000) * total));
}

/** Numero di punti per dividere `distKm` in settori lunghi al massimo `spacingM` metri (estremi inclusi). */
export function sampleCount(distKm, spacingM = C.losSampleSpacingM, minSamples = C.losMinSamples, maxSamples = C.losMaxSamples) {
  return Math.min(maxSamples, Math.max(minSamples, Math.ceil((distKm * 1000) / spacingM) + 1));
}

/** Punti da interrogare sul modello del terreno, con distanza progressiva dall'utente. */
export function buildSamplePoints(userLat, userLon, towerLat, towerLon) {
  const total = distanceKm(userLat, userLon, towerLat, towerLon);
  const coords = interpolatePath([userLat, userLon], [towerLat, towerLon], sampleCount(total));
  const last = coords.length - 1;
  return coords.map(([lat, lon], i) => ({
    lat,
    lon,
    distanceKm: i === last ? total : distanceKm(userLat, userLon, lat, lon)
  }));
}

/**
 * Visuale fra Rx (profile[0]) e Tx (ultimo punto). `profile`: [{ distanceKm, elevationM }] (quota del TERRENO).
 * Stati: 'clear'; 'marginal' (Fresnel invasa); 'obstructed'; 'unknown' (profilo inutilizzabile).
 */
export function analyzeLineOfSight(
  profile,
  { txHeightM, rxHeightM, txGroundM = null, freqMhz = C.freqMhz, k = C.kFactor, fresnelFactor = C.fresnelFactor }
) {
  const unknown = { status: 'unknown', worstClearanceM: null, obstacleDistanceKm: null, obstructionM: 0 };
  if (profile.length < 3) return unknown;

  const total = profile[profile.length - 1].distanceKm;
  if (!(total > 0)) return unknown;

  const hRx = profile[0].elevationM + rxHeightM;
  const hTx = (txGroundM ?? profile[profile.length - 1].elevationM) + txHeightM;

  let minClearance = Infinity;
  let minClearanceKm = null;
  let minMargin = Infinity;

  for (const point of profile.slice(1, -1)) {
    const d1 = point.distanceKm;
    const d2 = total - d1;
    const line = hRx + (hTx - hRx) * (d1 / total);
    const terrain = point.elevationM + earthBulgeM(d1, d2, k);
    const clearance = line - terrain;
    const margin = clearance - fresnelFactor * fresnelRadiusM(d1, d2, freqMhz);

    if (clearance < minClearance) {
      minClearance = clearance;
      minClearanceKm = d1;
    }
    minMargin = Math.min(minMargin, margin);
  }

  const status = minClearance < 0 ? 'obstructed' : minMargin < 0 ? 'marginal' : 'clear';
  return {
    status,
    worstClearanceM: roundHalfUp(minClearance),
    obstacleDistanceKm: minClearanceKm === null ? null : roundHalfUp(minClearanceKm * 10) / 10,
    obstructionM: Math.max(0, roundHalfUp(-minClearance))
  };
}
