import { angleDiff, normalizeAngle, toDeg, toRad } from './geo.js';

/**
 * Direzione (gradi dal Nord magnetico) a partire da un evento di orientamento
 * ASSOLUTO. Con telefono quasi in piano è la direzione del bordo superiore;
 * con telefono in verticale è la direzione in cui punta il retro.
 */
export function headingFromOrientation({ alpha, beta, gamma }) {
  if (![alpha, beta, gamma].every(Number.isFinite)) return null;

  const flat = Math.abs(beta) < 45 && Math.abs(gamma) < 45;
  if (flat) return normalizeAngle(360 - alpha);

  const a = toRad(alpha);
  const b = toRad(beta);
  const g = toRad(gamma);
  const rA = -Math.cos(a) * Math.sin(g) - Math.sin(a) * Math.sin(b) * Math.cos(g);
  const rB = -Math.sin(a) * Math.sin(g) + Math.cos(a) * Math.sin(b) * Math.cos(g);
  return normalizeAngle(toDeg(Math.atan2(rA, rB)));
}

/** Media esponenziale circolare: gestisce correttamente il salto 359° -> 0°. */
export function smoothAngle(previous, next, factor) {
  if (!Number.isFinite(previous)) return normalizeAngle(next);
  return normalizeAngle(previous + factor * angleDiff(previous, next));
}
