import { CONFIG } from './config.js';
import { fetchLineOfSight, fetchMeta, fetchNearby } from './api.js';
import { smoothAngle } from './core/heading.js';
import { shouldAcceptFix } from './core/gpsFilter.js';
import { geolocationPermission, watchGeolocationPermission, watchHighAccuracyGPS } from './services/gps.js';
import { startCompass } from './services/compass.js';
import { createStore } from './state/store.js';
import { $ } from './ui/dom.js';
import { MapUI } from './ui/map.js';
import { renderAdvice } from './ui/advice.js';
import { renderCompass, setCompassButtonVisible, setCompassNote, updateCompass } from './ui/compass.js';
import { updateGpsBadge } from './ui/gpsBadge.js';
import { renderLocationGate } from './ui/locationGate.js';
import { renderTowerList } from './ui/towerList.js';
import { renderChannels } from './ui/channels.js';
import { openSensors, parseCoordinates, renderSensors, updateSensors } from './ui/sensors.js';

const store = createStore({
  gps: { state: 'waiting', accuracy: null, message: null },
  userPos: null,
  radiusKm: null,
  towers: [],
  selectedId: null,
  heading: null,
  los: { state: 'idle' },
  // ordinamento: visibilità e poi vicinanza (predefinito) oppure solo vicinanza
  sortMode: 'visibility',
  ranking: null,
  rankingPending: false,
  userPicked: false,
  // sensori
  positionSource: 'gps', // 'gps' | 'manual' | 'url'
  headingSource: 'none', // 'none' | 'ios' | 'assoluto' | 'manual'
  lastFix: null,
  coarseFix: null,
  pickMode: false,
  permission: 'unknown',
  gpsErrorKind: null, // 'denied' | 'unavailable' | 'unsupported' | 'timeout'
  gpsRequested: false // l'utente ha toccato "Consenti la posizione" e si attende la risposta
});

let mapUI = null;

const selectedTower = (s) => s.towers.find((t) => t.id === s.selectedId) ?? null;

/* ---------- Avvisi (banner) ---------- */

const notices = { data: [], error: null };

let noticesKey = '';

/** Avvisi in un riquadro comprimibile: aperto solo per gli errori, così la bussola resta in primo piano. */
function renderNotices() {
  const el = $('data-banner');
  const items = [
    ...notices.data.map((text) => ({ text, level: 'info' })),
    ...(notices.error ? [{ text: notices.error, level: 'error' }] : [])
  ];

  // Non ricostruire (e non richiudere il riquadro) se il contenuto è identico.
  const key = JSON.stringify(items);
  if (key === noticesKey) return;
  noticesKey = key;

  if (items.length === 0) {
    el.replaceChildren();
    el.classList.add('hidden');
    return;
  }

  const level = items.some((i) => i.level === 'error') ? 'error' : items.some((i) => i.level === 'warn') ? 'warn' : 'info';
  const details = document.createElement('details');
  details.className = `notice notice-${level}`;
  details.open = level === 'error';

  const summary = document.createElement('summary');
  summary.textContent = items.length === 1 ? '1 avviso sui dati' : `${items.length} avvisi sui dati`;

  const list = document.createElement('ul');
  for (const { text } of items) {
    const li = document.createElement('li');
    li.textContent = text;
    list.append(li);
  }

  details.append(summary, list);
  el.replaceChildren(details);
  el.classList.remove('hidden');
}

/* ---------- Ripetitori vicini (calcolati nel browser) ---------- */

let nearbyAbort = null;

function applyNearby(data, pending) {
  notices.error = null;
  renderNotices();

  // Finché l'utente non sceglie a mano, resta selezionato il primo dell'elenco ordinato.
  const { selectedId, userPicked } = store.get();
  const keepPicked = userPicked && data.towers.some((t) => t.id === selectedId);
  const keep = keepPicked ? selectedId : data.towers[0]?.id ?? null;

  store.set({ towers: data.towers, radiusKm: data.radiusKm, ranking: data.ranking, rankingPending: pending, selectedId: keep });
}

/**
 * Fase 1 (subito): elenco per distanza, non dipende dall'altimetria.
 * Fase 2: verifica della visuale libera verso ogni impianto e ordinamento scelto.
 * `onlyRanking` salta la fase 1 (cambio di ordinamento: l'elenco c'è già).
 */
async function recompute({ onlyRanking = false } = {}) {
  const { userPos } = store.get();
  if (!userPos) return;

  nearbyAbort?.abort();
  const controller = new AbortController();
  nearbyAbort = controller;
  const { signal } = controller;

  try {
    if (onlyRanking) {
      store.set({ rankingPending: true });
    } else {
      const first = await fetchNearby(userPos.lat, userPos.lon, { visibility: false, signal });
      losKey = null;
      store.set({ los: { state: 'loading' } });
      applyNearby(first, true);
    }

    const second = await fetchNearby(userPos.lat, userPos.lon, {
      visibility: true,
      sort: store.get().sortMode,
      signal
    });
    applyNearby(second, false);
    requestLineOfSight();
  } catch (err) {
    if (err?.name === 'AbortError') return;
    console.error(err);
    notices.error = `Impossibile ottenere i ripetitori: ${err.message}`;
    renderNotices();
    store.set({ rankingPending: false });
  }
}

function setSortMode(mode) {
  if (mode === store.get().sortMode) return;
  store.set({ sortMode: mode, userPicked: false });
  recompute({ onlyRanking: true });
}

function selectTower(idText) {
  const tower = store.get().towers.find((t) => String(t.id) === idText);
  if (!tower) return;
  store.set({ selectedId: tower.id, userPicked: true });
  requestLineOfSight();
}

/* ---------- Visuale libera (con cache, annullamento e anti-race) ---------- */

const losCache = new Map();
let losAbort = null;
let losKey = null;

async function requestLineOfSight() {
  const state = store.get();
  const tower = selectedTower(state);
  if (!tower || !state.userPos) return;

  const { userPos } = state;
  // ~110 m di risoluzione, come nel servizio di calcolo: spostamenti minori riusano il risultato.
  const key = `${tower.id}:${userPos.lat.toFixed(3)},${userPos.lon.toFixed(3)}`;
  if (key === losKey) return;
  losKey = key;

  losAbort?.abort();

  if (losCache.has(key)) {
    store.set({ los: losCache.get(key) });
    return;
  }

  const controller = new AbortController();
  losAbort = controller;
  store.set({ los: { state: 'loading' } });

  try {
    const result = await fetchLineOfSight(userPos.lat, userPos.lon, tower.id, { signal: controller.signal });
    const los = { state: 'done', ...result };
    losCache.set(key, los);
    if (key === losKey) store.set({ los });
  } catch (err) {
    if (err?.name === 'AbortError') return;
    console.error(err);
    if (key === losKey) {
      losKey = null; // consente un nuovo tentativo al prossimo fix utile
      store.set({ los: { state: 'error' } });
    }
  }
}

/* ---------- Render (solo ciò che è cambiato) ---------- */

function bindRendering() {
  let prev = {};

  store.subscribe((s) => {
    const tower = selectedTower(s);

    if (s.gps !== prev.gps) updateGpsBadge(s.gps);

    const sensorsKey = [s.positionSource, s.headingSource, s.coarseFix?.accuracy, s.pickMode, s.permission, s.gps.state, s.gpsErrorKind, s.gpsRequested, Boolean(s.lastFix)].map(String).join('|');
    if (sensorsKey !== prev.sensorsKey || s.heading !== prev.heading) refreshSensors();

    const hasPosition = Boolean(s.userPos);

    if (
      s.towers !== prev.towers ||
      s.selectedId !== prev.selectedId ||
      s.radiusKm !== prev.radiusKm ||
      s.rankingPending !== prev.rankingPending ||
      s.sortMode !== prev.sortMode
    ) {
      renderTowerList(s.towers, s.selectedId, selectTower, {
        radiusKm: s.radiusKm,
        hasPosition,
        ranking: s.ranking,
        sortMode: s.sortMode,
        pending: s.rankingPending,
        onSortChange: setSortMode
      });
    }

    if (tower !== prev.tower || s.los !== prev.los || s.towers !== prev.towers) {
      renderAdvice($('advice-text'), { tower, los: s.los, hasPosition, radiusKm: s.radiusKm ?? 50 });
    }

    if (tower !== prev.tower) renderChannels(tower);

    // La mappa mostra sempre la tua posizione e tutti gli impianti compatibili, anche prima di sceglierne uno.
    if (s.userPos && (tower !== prev.tower || s.userPos !== prev.userPos || s.towers !== prev.towers)) {
      const fit = !prev.userPos || Boolean(tower && prev.tower?.id !== tower.id);
      mapUI.update(s.userPos, tower, { fit, towers: s.towers, onSelect: selectTower });
    }

    if (tower?.azimuth !== prev.tower?.azimuth || s.heading !== prev.heading) {
      updateCompass({
        azimuth: tower?.azimuth,
        heading: s.heading,
        tolerance: CONFIG.compass.alignToleranceDeg
      });
    }

    prev = {
      gps: s.gps,
      towers: s.towers,
      radiusKm: s.radiusKm,
      selectedId: s.selectedId,
      tower,
      los: s.los,
      userPos: s.userPos,
      heading: s.heading,
      rankingPending: s.rankingPending,
      sortMode: s.sortMode,
      sensorsKey: sensorsKey
    };
  });
}

/* ---------- Sensori ---------- */

let gpsStartedAt = Date.now();
let compassEvents = 0;
let compassAccuracy = null;
let stopCompass = null;
let compassUnavailable = false;
let sensorsAutoOpened = false;

function handleFix(coords) {
  const { userPos, positionSource } = store.get();
  const { requiredAccuracyM, fallbackAfterMs, goodAccuracyM } = CONFIG.gps;
  const precise = coords.accuracy <= requiredAccuracyM;
  const waitedLong = Date.now() - gpsStartedAt > fallbackAfterMs;

  store.set({ lastFix: coords, coarseFix: precise ? null : coords, gpsErrorKind: null, gpsRequested: false, permission: 'granted' });

  // Con la posizione inserita a mano il GPS resta in ascolto ma non la sovrascrive.
  if (positionSource !== 'gps') return;

  // Fix troppo impreciso: non si calcola nulla finché non migliora (o scade l'attesa).
  if (!precise && !waitedLong) {
    store.set({
      gps: { state: 'waiting', accuracy: coords.accuracy, message: `GPS ±${coords.accuracy}m • attendo ≤${requiredAccuracyM}m…` }
    });
    return;
  }

  // Il badge segue ogni fix utile; il ricalcolo solo quelli significativi.
  store.set({
    gps: {
      state: coords.accuracy <= goodAccuracyM ? 'good' : 'fair',
      accuracy: coords.accuracy,
      message: precise ? null : `GPS ±${coords.accuracy}m (precisione ridotta)`
    }
  });
  if (!shouldAcceptFix(userPos, coords, CONFIG.gps)) return;

  store.set({ userPos: coords });
  recompute();
}

function handleGpsError({ kind, message, fatal }) {
  console.warn('GPS:', kind);
  geolocationPermission().then((permission) => store.set({ permission }));
  store.set({ gpsErrorKind: kind, gpsRequested: false });
  if (store.get().positionSource !== 'gps') return; // posizione a mano: l'errore del GPS non la riguarda
  store.set({ gps: { state: fatal || kind === 'unavailable' ? 'error' : 'waiting', accuracy: null, message } });
}

async function enableCompass() {
  setCompassNote('');
  stopCompass?.();
  compassUnavailable = false;
  try {
    stopCompass = await startCompass({
      onHeading: (heading, meta) => {
        const { heading: previous, headingSource } = store.get();
        // Il primo valore reale non va mescolato con una direzione simulata.
        const base = headingSource === 'manual' ? null : previous;
        compassEvents += 1;
        compassAccuracy = meta.accuracy;
        store.set({ heading: smoothAngle(base, heading, CONFIG.compass.smoothing), headingSource: meta.source });
      },
      onUnavailable: () => {
        compassUnavailable = true;
        setCompassNote('Nessun sensore di orientamento su questo dispositivo o browser. Puoi simulare la direzione dal pannello Sensori.');
        setCompassButtonVisible(true);
        refreshSensors();
        openSensorsOnce();
      }
    });
    setCompassButtonVisible(false);
  } catch (err) {
    console.error(err);
    setCompassNote(err.message || 'Impossibile attivare la bussola.');
    setCompassButtonVisible(true);
  }
}

/* ---------- Posizione a mano, mappa e direzione simulata ---------- */

function setManualPosition(lat, lon, source = 'manual') {
  mapUI?.setPickMode(null);
  store.set({
    positionSource: source,
    pickMode: false,
    coarseFix: null,
    userPicked: false,
    userPos: { lat, lon, accuracy: 5, altitude: null, timestamp: Date.now() },
    gps: { state: 'good', accuracy: null, message: source === 'url' ? 'Posizione simulata' : 'Posizione manuale' }
  });
  recompute();
}

/** Restituisce un messaggio d'errore oppure null. */
function applyCoordinates(text) {
  const parsed = parseCoordinates(text);
  if (parsed.error) return parsed.error;
  setManualPosition(parsed.lat, parsed.lon);
  return null;
}

function togglePickOnMap() {
  const on = !store.get().pickMode;
  const ok = mapUI?.setPickMode(on ? ({ lat, lon }) => setManualPosition(lat, lon) : null) ?? false;
  store.set({ pickMode: on && ok });
}

function backToGps() {
  mapUI?.setPickMode(null);
  gpsStartedAt = Date.now();
  store.set({
    positionSource: 'gps',
    pickMode: false,
    gps: { state: 'waiting', accuracy: null, message: 'GPS in attesa…' }
  });
  const { lastFix } = store.get();
  if (lastFix) handleFix(lastFix);
}

/** Usa il fix attuale anche se meno preciso del richiesto (tipico del computer). */
function useCoarseFix() {
  const { coarseFix } = store.get();
  if (!coarseFix) return;
  store.set({
    positionSource: 'gps',
    coarseFix: null,
    userPicked: false,
    userPos: coarseFix,
    gps: { state: 'fair', accuracy: coarseFix.accuracy, message: `GPS ±${coarseFix.accuracy}m (approssimata)` }
  });
  recompute();
}

function setSimulatedHeading(deg) {
  const { headingSource } = store.get();
  if (headingSource === 'ios' || headingSource === 'assoluto') return; // il sensore reale ha la precedenza
  store.set({ heading: deg, headingSource: 'manual' });
}

/* ---------- Pannello sensori: stato, suggerimenti, apertura automatica ---------- */

function sensorsHint(s) {
  if (!window.isSecureContext) {
    return 'La pagina non è in HTTPS: il browser blocca GPS e bussola. Apri il sito da un indirizzo HTTPS (GitHub Pages lo è sempre) oppure, in locale, da localhost.';
  }
  if (s.gps.state === 'error') {
    return s.permission === 'denied'
      ? 'Permesso posizione negato: abilitalo dalle impostazioni del sito, oppure inserisci la posizione a mano.'
      : `${s.gps.message}. Puoi inserire la posizione a mano.`;
  }
  if (s.coarseFix && s.positionSource === 'gps') {
    return `Posizione approssimativa (±${s.coarseFix.accuracy} m): su un computer è normale. Usa la posizione attuale o inseriscila a mano.`;
  }
  if (compassUnavailable && s.headingSource === 'none') return 'Nessun sensore di orientamento: simula la direzione con il cursore.';
  return null;
}

function openSensorsOnce() {
  if (sensorsAutoOpened) return;
  sensorsAutoOpened = true;
  openSensors();
}

/** Quale scheda mostrare per ottenere la posizione (null = nessuna: c'è già una posizione o è stata scelta a mano). */
function locationGateMode(s) {
  if (s.positionSource !== 'gps' || s.userPos) return null;
  // C'è già un fix ma troppo impreciso: si spiega l'attesa e si lascia usare la posizione subito.
  if (s.lastFix) return s.coarseFix ? 'fixing' : null;
  if (!window.isSecureContext) return 'insecure';
  if (s.gpsErrorKind === 'unsupported') return 'unsupported';
  if (s.gpsErrorKind === 'denied' || s.permission === 'denied') return 'denied';
  if (s.gpsErrorKind === 'unavailable') return 'unavailable';
  if (s.gpsRequested) return 'requesting';
  if (s.permission === 'granted') return 'searching'; // permesso già dato: si attende il primo segnale
  return 'ask';
}

function refreshSensors() {
  const s = store.get();
  const mode = locationGateMode(s);
  const info = mode === 'fixing'
    ? {
        accuracy: s.coarseFix.accuracy,
        secondsLeft: Math.max(0, Math.ceil((CONFIG.gps.fallbackAfterMs - (Date.now() - gpsStartedAt)) / 1000))
      }
    : null;
  renderLocationGate(mode, { onAllow: mode === 'fixing' ? useCoarseFix : requestLocation, onManual: openSensors, info });
  const hint = sensorsHint(s);
  updateSensors({
    secure: window.isSecureContext,
    permission: s.permission,
    positionSource: s.positionSource,
    accuracy: s.lastFix?.accuracy ?? null,
    lastFixAt: s.lastFix?.timestamp ?? null,
    coarseFix: s.positionSource === 'gps' ? s.coarseFix : null,
    headingSource: compassUnavailable && s.headingSource === 'none' ? 'none' : s.headingSource,
    compassEvents,
    compassAccuracy,
    heading: s.heading,
    pickMode: s.pickMode,
    mapAvailable: Boolean(mapUI?.available),
    hint
  });
  // Si apre da solo (una volta) quando serve aiuto: sicurezza, permesso negato, fix approssimato da un po'.
  const coarseForLong = s.coarseFix && s.positionSource === 'gps' && Date.now() - gpsStartedAt > 8000;
  if (hint && (!window.isSecureContext || s.gps.state === 'error' || coarseForLong)) openSensorsOnce();
}

/* ---------- Avvio ---------- */

/** `?lat=40.64&lon=15.80` simula la posizione, `?heading=120` la direzione (utile da desktop). */
function simulatedFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const num = (name) => (params.has(name) && params.get(name) !== '' ? Number(params.get(name)) : NaN);
  const lat = num('lat');
  const lon = num('lon');
  const heading = num('heading');
  const validPos = Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
  return {
    position: validPos ? { lat, lon } : null,
    heading: Number.isFinite(heading) ? ((heading % 360) + 360) % 360 : null
  };
}

async function loadMeta() {
  try {
    const meta = await fetchMeta();
    const source = meta.dataset?.source;
    const label = !source || source === 'demo' ? 'dimostrativi, non verificati' : source;
    const parts = [];
    if (Number.isFinite(meta.towerCount)) parts.push(`${meta.towerCount.toLocaleString('it-IT')} impianti`);
    const generated = meta.dataset?.generatedAt ? new Date(meta.dataset.generatedAt) : null;
    if (generated && !Number.isNaN(generated.getTime())) parts.push(`file del ${generated.toLocaleDateString('it-IT')}`);
    if (meta.droppedCount > 0) parts.push(`${meta.droppedCount.toLocaleString('it-IT')} righe scartate perché non valide`);
    $('data-source').textContent = parts.length ? `${label} (${parts.join(', ')})` : label;
    if (meta.dataset?.source === 'demo') {
      notices.data.push(
        'Dataset dimostrativo (pochi impianti, valori non verificati): sostituisci data/ripetitori-italia.json con il dataset reale.'
      );
    }
    if (meta.elevation?.simulated) {
      notices.data.push(
        'Altimetria simulata: la verifica della visuale libera usa un terreno finto. Rimuovi ?terrain=simulated dall\'indirizzo per usare le quote reali.'
      );
    }
  } catch (err) {
    console.error(err);
    notices.error = `Impossibile caricare i dati: ${err.message}`;
  }
  renderNotices();
}

let stopGps = null;

/** (Ri)avvia il GPS. Chiamata da un tocco dell'utente, fa comparire la richiesta anche sui browser che la vogliono da un gesto. */
function startLocation() {
  stopGps?.();
  gpsStartedAt = Date.now();
  stopGps = watchHighAccuracyGPS({ onFix: handleFix, onError: handleGpsError });
}

function requestLocation() {
  store.set({ gpsRequested: true, gpsErrorKind: null });
  if (store.get().positionSource !== 'gps') backToGps();
  startLocation();
  // Se il browser non risponde (richiesta ignorata o nascosta), si torna alla scheda iniziale.
  setTimeout(() => {
    const s = store.get();
    if (s.gpsRequested && !s.lastFix) store.set({ gpsRequested: false });
  }, 15000);
}

export async function startApp() {
  mapUI = new MapUI('map');
  renderCompass($('compass-container'), { onEnable: enableCompass });
  renderSensors($('sensors-container'), {
    onApplyCoords: applyCoordinates,
    onPickMap: togglePickOnMap,
    onUseGps: backToGps,
    onUseCoarse: useCoarseFix,
    onHeadingSlider: setSimulatedHeading
  });
  bindRendering();
  updateGpsBadge(store.get().gps);
  renderAdvice($('advice-text'), { tower: null, los: store.get().los });
  renderTowerList([], null, selectTower, { onSortChange: setSortMode });
  refreshSensors();
  setInterval(() => {
    // Scaduta l'attesa di un fix preciso, si usa il migliore trovato anche se il GPS non manda altri aggiornamenti.
    const s = store.get();
    if (s.positionSource === 'gps' && !s.userPos && s.coarseFix && Date.now() - gpsStartedAt > CONFIG.gps.fallbackAfterMs) useCoarseFix();
    refreshSensors();
  }, 1000);
  geolocationPermission().then((permission) => store.set({ permission }));
  watchGeolocationPermission((permission) => {
    store.set({ permission });
    if (permission === 'granted') startLocation(); // concesso dalle impostazioni: riparte da solo
  });

  // La richiesta del GPS parte subito, senza aspettare il download dei dati degli impianti.
  startLocation();
  const metaLoaded = loadMeta();

  const simulated = simulatedFromUrl();
  if (simulated.heading !== null) setSimulatedHeading(simulated.heading);
  if (simulated.position) {
    setManualPosition(simulated.position.lat, simulated.position.lon, 'url');
  }

  await metaLoaded;
}
