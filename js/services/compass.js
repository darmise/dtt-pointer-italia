import { CONFIG } from '../config.js';
import { normalizeAngle } from '../core/geo.js';
import { headingFromOrientation } from '../core/heading.js';

/**
 * Avvia la bussola. Usa SOLO eventi di orientamento assoluti (rispetto al Nord):
 * su Android un `deviceorientation` relativo darebbe una direzione sbagliata.
 * Restituisce una funzione `stop`. `onHeading(gradi dal Nord vero, { source, accuracy })`:
 * `source` è 'ios' o 'assoluto'; `accuracy` (gradi) è disponibile solo su iOS.
 */
export async function startCompass({ onHeading, onUnavailable }) {
  if (
    typeof DeviceOrientationEvent !== 'undefined' &&
    typeof DeviceOrientationEvent.requestPermission === 'function'
  ) {
    const state = await DeviceOrientationEvent.requestPermission();
    if (state !== 'granted') throw new Error('Permesso bussola negato');
  }

  let gotHeading = false;

  const handle = (event) => {
    let magnetic = null;
    let source = 'assoluto';
    let accuracy = null;

    if (Number.isFinite(event.webkitCompassHeading)) {
      magnetic = event.webkitCompassHeading; // iOS
      source = 'ios';
      // webkitCompassAccuracy: errore stimato in gradi (negativo = non calibrata)
      accuracy = Number.isFinite(event.webkitCompassAccuracy) ? event.webkitCompassAccuracy : null;
    } else if (event.type === 'deviceorientationabsolute' || event.absolute === true) {
      magnetic = headingFromOrientation(event);
    }

    if (magnetic === null) return;
    gotHeading = true;
    onHeading(normalizeAngle(magnetic + CONFIG.compass.magneticDeclinationDeg), { source, accuracy });
  };

  // Chrome Android: evento assoluto dedicato. Altrove: `deviceorientation`
  // (assoluto su iOS e Firefox, e filtrato da `handle` negli altri casi).
  const eventName = 'ondeviceorientationabsolute' in window
    ? 'deviceorientationabsolute'
    : 'deviceorientation';

  window.addEventListener(eventName, handle, true);

  const timer = setTimeout(() => {
    if (!gotHeading) onUnavailable?.();
  }, CONFIG.compass.noDataTimeoutMs);

  return () => {
    clearTimeout(timer);
    window.removeEventListener(eventName, handle, true);
  };
}
