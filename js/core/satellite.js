// Puntamento di un satellite geostazionario (Hot Bird 13°E, Tivùsat): azimut, elevazione, inclinazione dell'LNB
// e controllo dell'orizzonte nella direzione del satellite. Terra sferica (errore < 0,3°, trascurabile per una parabola).
import { CONFIG } from '../config.js';
import { normalizeAngle } from './geo.js';

const C = CONFIG.calc;
const EARTH_RADIUS_KM = 6378.137;
const GEO_RADIUS_KM = 42164.17; // distanza dal centro della Terra dell'orbita geostazionaria
const rad = (d) => (d * Math.PI) / 180;
const deg = (r) => (r * 180) / Math.PI;

/** Satelliti selezionabili. Tivùsat trasmette da Hot Bird 13°E (Eutelsat). */
export const SATELLITES = {
  hotbird: { id: 'hotbird', name: 'Hot Bird 13°E', operator: 'Tivùsat', longitudeDeg: 13.0 }
};
export const DEFAULT_SATELLITE = SATELLITES.hotbird;

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => a.map((x) => x / norm(a));

/**
 * Da (lat, lon) in gradi verso un satellite sull'equatore alla longitudine `satLonDeg`.
 * - azimuthDeg: 0-360 da nord in senso orario; elevationDeg: sopra l'orizzonte; rangeKm: distanza dal satellite;
 * - skewDeg: inclinazione dell'LNB rispetto alla posizione "verticale", positiva = senso ORARIO guardando verso il satellite
 *   (cioè da dietro la parabola). Convenzione come nei documenti Eutelsat ("clockwise when looking at the satellite").
 */
export function satellitePointing(latDeg, lonDeg, satLonDeg = DEFAULT_SATELLITE.longitudeDeg) {
  const phi = rad(latDeg);
  const lam = rad(lonDeg);
  const user = [EARTH_RADIUS_KM * Math.cos(phi) * Math.cos(lam), EARTH_RADIUS_KM * Math.cos(phi) * Math.sin(lam), EARTH_RADIUS_KM * Math.sin(phi)];
  const sat = [GEO_RADIUS_KM * Math.cos(rad(satLonDeg)), GEO_RADIUS_KM * Math.sin(rad(satLonDeg)), 0];

  const east = [-Math.sin(lam), Math.cos(lam), 0];
  const north = [-Math.sin(phi) * Math.cos(lam), -Math.sin(phi) * Math.sin(lam), Math.cos(phi)];
  const up = [Math.cos(phi) * Math.cos(lam), Math.cos(phi) * Math.sin(lam), Math.sin(phi)];

  const d = sub(sat, user);
  const rangeKm = norm(d);
  const e = dot(d, east);
  const n = dot(d, north);
  const u = dot(d, up);

  const azimuthDeg = normalizeAngle(deg(Math.atan2(e, n)));
  const elevationDeg = deg(Math.atan2(u, Math.hypot(e, n)));

  // Polarizzazione verticale del satellite = parallela all'asse terrestre (nord); riferimento locale = verticale del luogo.
  // Si proiettano entrambe sul piano perpendicolare alla linea di vista e si misura l'angolo con la regola della mano destra
  // attorno alla linea di vista (verso il satellite): positivo = orario visto da chi guarda il satellite.
  const los = unit(d);
  const project = (v) => {
    const k = dot(v, los);
    return [v[0] - k * los[0], v[1] - k * los[1], v[2] - k * los[2]];
  };
  const satPol = project([0, 0, 1]);
  const localVertical = project(up);
  const skewDeg = deg(Math.atan2(dot(los, cross(localVertical, satPol)), dot(localVertical, satPol)));

  return { azimuthDeg, elevationDeg, rangeKm, skewDeg };
}

/** Punti lungo la direzione del satellite (`azimuthDeg`), dal punto d'osservazione fino a `maxKm`, ogni `stepM` metri. */
export function horizonSamples(lat, lon, azimuthDeg, { maxKm = C.satHorizonKm, stepM = C.satHorizonStepM } = {}) {
  const kmPerLat = 111.19;
  const kmPerLon = 111.19 * Math.cos(rad(lat));
  const sin = Math.sin(rad(azimuthDeg));
  const cos = Math.cos(rad(azimuthDeg));
  const count = Math.max(2, Math.round((maxKm * 1000) / stepM));
  return Array.from({ length: count + 1 }, (_, i) => {
    const distanceKm = (i * stepM) / 1000;
    return { lat: lat + (distanceKm * cos) / kmPerLat, lon: lon + (distanceKm * sin) / kmPerLon, distanceKm };
  });
}

/**
 * Orizzonte nella direzione del satellite. `profile`: [{ distanceKm, elevationM }] con il punto 0 = dove metti la parabola.
 * L'ostacolo che conta è quello con l'angolo sull'orizzonte più alto: se supera l'elevazione del satellite lo copre.
 * Stati: 'clear' (margine >= marginDeg), 'marginal' (margine fra 0 e marginDeg), 'obstructed', 'unknown'.
 */
export function analyzeHorizon(profile, { satElevationDeg, dishHeightM = C.satDishHeightM, marginDeg = C.satMarginDeg, k = C.kFactor }) {
  const unknown = { status: 'unknown', horizonDeg: null, horizonDistanceKm: null, clearanceDeg: null, obstructionM: 0 };
  if (!Array.isArray(profile) || profile.length < 3) return unknown;

  const hDish = profile[0].elevationM + dishHeightM;
  let maxAngle = -90;
  let maxAtKm = null;
  let maxDistM = null;
  for (const p of profile.slice(1)) {
    const dM = p.distanceKm * 1000;
    if (!(dM > 0)) continue;
    const drop = (dM * dM) / (2 * 6371000 * k); // la curvatura abbassa il terreno lontano
    const angle = deg(Math.atan2(p.elevationM - drop - hDish, dM));
    if (angle > maxAngle) {
      maxAngle = angle;
      maxAtKm = p.distanceKm;
      maxDistM = dM;
    }
  }
  if (maxAtKm === null) return unknown;

  const clearanceDeg = satElevationDeg - maxAngle;
  const status = clearanceDeg < 0 ? 'obstructed' : clearanceDeg < marginDeg ? 'marginal' : 'clear';
  // Di quanto l'ostacolo sporge sopra la linea verso il satellite, a quella distanza.
  const obstructionM = Math.max(0, Math.round(maxDistM * (Math.tan(rad(maxAngle)) - Math.tan(rad(satElevationDeg)))));
  return {
    status,
    horizonDeg: Math.round(maxAngle * 10) / 10,
    horizonDistanceKm: Math.round(maxAtKm * 100) / 100,
    clearanceDeg: Math.round(clearanceDeg * 10) / 10,
    obstructionM
  };
}
