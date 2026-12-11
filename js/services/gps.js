export const GPS_ERRORS = {
  unsupported: 'Geolocalizzazione non supportata',
  denied: 'Permesso posizione negato',
  unavailable: 'Posizione non disponibile',
  timeout: 'GPS in attesa di un segnale…'
};

function classifyError(err) {
  // 1 = PERMISSION_DENIED, 2 = POSITION_UNAVAILABLE, 3 = TIMEOUT
  if (err?.code === 1) return { kind: 'denied', fatal: true };
  if (err?.code === 3) return { kind: 'timeout', fatal: false };
  return { kind: 'unavailable', fatal: false };
}

/**
 * Avvia il tracciamento ad alta precisione. Restituisce una funzione `stop`.
 * `onError({ kind, message, fatal })`: i timeout non sono fatali (il watch prosegue).
 */
export function watchHighAccuracyGPS({ onFix, onError }) {
  if (!('geolocation' in navigator)) {
    onError?.({ kind: 'unsupported', message: GPS_ERRORS.unsupported, fatal: true });
    return () => {};
  }

  const id = navigator.geolocation.watchPosition(
    ({ coords }) => {
      onFix({
        lat: coords.latitude,
        lon: coords.longitude,
        accuracy: Math.round(coords.accuracy),
        altitude: Number.isFinite(coords.altitude) ? coords.altitude : null,
        timestamp: Date.now()
      });
    },
    (err) => {
      const { kind, fatal } = classifyError(err);
      onError?.({ kind, message: GPS_ERRORS[kind], fatal });
    },
    { enableHighAccuracy: true, timeout: 20000, maximumAge: 2000 }
  );

  return () => navigator.geolocation.clearWatch(id);
}

/** Segue i cambi di permesso (es. l'utente lo concede dalle impostazioni): `onChange(state)`. */
export async function watchGeolocationPermission(onChange) {
  try {
    if (!navigator.permissions?.query) return;
    const status = await navigator.permissions.query({ name: 'geolocation' });
    status.addEventListener('change', () => onChange(status.state));
  } catch {
    /* Permissions API non disponibile: si resta sulle risposte del GPS */
  }
}

/** 'granted' | 'prompt' | 'denied' | 'unknown' (Permissions API non disponibile, es. Safari più vecchi). */
export async function geolocationPermission() {
  try {
    if (!navigator.permissions?.query) return 'unknown';
    return (await navigator.permissions.query({ name: 'geolocation' })).state;
  } catch {
    return 'unknown';
  }
}
