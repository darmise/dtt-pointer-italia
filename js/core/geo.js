// Geometria sferica: distanze, azimut, angoli.
const EARTH_RADIUS_KM = 6371;

export const toRad = (deg) => (deg * Math.PI) / 180;
export const toDeg = (rad) => (rad * 180) / Math.PI;

export function distanceKm(lat1, lon1, lat2, lon2) {
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return EARTH_RADIUS_KM * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function normalizeAngle(deg) {
  return ((deg % 360) + 360) % 360;
}

/** Differenza con segno più breve da `from` a `to`, in (-180, 180]. */
export function angleDiff(from, to) {
  const d = normalizeAngle(to - from);
  return d > 180 ? d - 360 : d;
}

const CARDINALS = ['Nord', 'Nord-Est', 'Est', 'Sud-Est', 'Sud', 'Sud-Ovest', 'Ovest', 'Nord-Ovest'];

export function cardinalDirection(azimuth) {
  return CARDINALS[Math.round(normalizeAngle(azimuth) / 45) % 8];
}

/** Arrotondamento "scolastico" (come Python: floor(x + 0.5)). */
export const roundHalfUp = (value) => Math.floor(value + 0.5);

/** Azimut iniziale (0-360, 0 = Nord vero) dal punto 1 al punto 2. */
export function azimuthDeg(lat1, lon1, lat2, lon2) {
  const phi1 = toRad(lat1);
  const phi2 = toRad(lat2);
  const dLambda = toRad(lon2 - lon1);
  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);
  return normalizeAngle(toDeg(Math.atan2(y, x)));
}

/** `count` punti (estremi inclusi) equidistanti in lat/lon fra `start` e `end`: [[lat, lon], ...]. */
export function interpolatePath(start, end, count) {
  const n = Math.max(2, Math.trunc(count));
  return Array.from({ length: n }, (_, i) => [
    start[0] + ((end[0] - start[0]) * i) / (n - 1),
    start[1] + ((end[1] - start[1]) * i) / (n - 1)
  ]);
}
