// Stima grezza del segnale ricevuto. Serve solo a confrontare impianti: non considera orografia
// né il diagramma d'antenna del trasmettitore.
import { roundHalfUp } from './geo.js';

/** n = 2 è lo spazio libero; n = 3 approssima un percorso reale con terreno e clutter. */
export function pathLossDb(distanceKm, freqMhz, exponent = 3) {
  const d = Math.max(distanceKm, 0.1);
  return 32.44 + 20 * Math.log10(freqMhz) + 10 * exponent * Math.log10(d);
}

/** Indice 0-100 -> 1..4 tacche (sono quelle mostrate nell'elenco e usate per ordinarlo). */
export function signalBars(score) {
  if (!Number.isFinite(score)) return 0;
  return Math.max(1, Math.min(4, Math.ceil(score / 25)));
}

/** Indice 0..100: un margine di 40 dB sulla sensibilità vale 100. */
export function estimateSignal(
  distanceKm,
  erpDbw,
  { freqMhz = 600, rxGainDbi = 10, sensitivityDbm = -80, exponent = 3 } = {}
) {
  const erp = Number.isFinite(erpDbw) ? erpDbw : 40; // valore tipico se ignoto
  const rxDbm = erp + 30 + rxGainDbi - pathLossDb(distanceKm, freqMhz, exponent);
  const marginDb = rxDbm - sensitivityDbm;
  const index = Math.max(0, Math.min(100, roundHalfUp((marginDb / 40) * 100)));
  return { rxDbm, marginDb, index };
}
