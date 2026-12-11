import { distanceKm } from './geo.js';

/**
 * Decide se un nuovo fix GPS merita di aggiornare l'app, per evitare richieste
 * al backend a ogni tick del GPS quando si è fermi.
 */
export function shouldAcceptFix(previous, next, { minMoveMeters = 25 } = {}) {
  if (!previous) return true;

  const movedM = distanceKm(previous.lat, previous.lon, next.lat, next.lon) * 1000;
  if (movedM >= Math.max(minMoveMeters, next.accuracy * 0.5)) return true;

  // Fix sensibilmente più preciso: vale la pena aggiornare anche da fermi.
  return next.accuracy < previous.accuracy * 0.7;
}
