import { CONFIG } from './config.js';
import { ensureRegions, fetchLineOfSight, fetchMeta, fetchNearby, fetchSatellite, hasRegionFailed, isRegionLoaded } from './api.js';
import { DEFAULT_SATELLITE, satellitePointing } from './core/satellite.js';
import { REGIONS_BY_ID, nearestRegion, regionCenter, regionsNear, regionsToLoad } from './core/regions.js';
import { searchCities } from './services/geocoding.js';
import { smoothAngle } from './core/heading.js';
import { shouldAcceptFix } from './core/gpsFilter.js';
import { geolocationPermission, watchGeolocationPermission, watchHighAccuracyGPS } from './services/gps.js';
import { startCompass } from './services/compass.js';
import { createStore } from './state/store.js';
import { $ } from './ui/dom.js';
import { MapUI } from './ui/map.js';
import { renderAdvice } from './ui/advice.js';
import { renderCompass, setCompassButtonVisible, setCompassMode, setCompassNote, updateCompass } from './ui/compass.js';
import { renderSatelliteAdvice } from './ui/satelliteAdvice.js';
import { MODE_LABEL, hideModeGate, renderModeChip, showModeGate } from './ui/modeGate.js';
import { updateGpsBadge } from './ui/gpsBadge.js';
import { renderLocationGate } from './ui/locationGate.js';
import { fillBarsOptions, fillRadiusOptions, hideCityPicker, renderCityBar, setCityBusy, setCityResults, setCityStatus, setPickerMinBars, setPickerRadius, showCityPicker } from './ui/cityPicker.js';
import { renderTowerList } from './ui/towerList.js';
import { renderChannels } from './ui/channels.js';
import { openSensors, parseCoordinates, renderSensors, updateSensors } from './ui/sensors.js';

// Distanza massima scelta dall'utente (si ricorda): gli impianti oltre questa distanza non compaiono.
const RADIUS_KEY = 'dtt.maxKm';
function readSavedRadius() {
  try {
    const km = Number(localStorage.getItem(RADIUS_KEY));
    if (CONFIG.calc.distanceOptionsKm.includes(km)) return km;
  } catch {
    /* archiviazione non disponibile: si usa il valore predefinito */
  }
  return CONFIG.calc.maxTowerDistanceKm;
}
function saveRadius(km) {
  try {
    localStorage.setItem(RADIUS_KEY, String(km));
  } catch {
    /* modalità privata: la scelta vale solo per questa sessione */
  }
}

// Tacche minime di segnale per comparire nell'elenco (si ricorda).
const BARS_KEY = 'dtt.minBars';
function readSavedMinBars() {
  try {
    const n = Number(localStorage.getItem(BARS_KEY));
    if (CONFIG.calc.minBarsOptions.includes(n)) return n;
  } catch {
    /* archiviazione non disponibile */
  }
  return 1;
}
function saveMinBars(n) {
  try {
    localStorage.setItem(BARS_KEY, String(n));
  } catch {
    /* modalità privata */
  }
}

// Modalità scelta all'avvio: digitale terrestre ('dtt') o satellite Hot Bird ('sat'). Si ricorda.
const MODE_KEY = 'dtt.mode';
const isMode = (m) => m === 'dtt' || m === 'sat';
function readSavedMode() {
  try {
    const m = localStorage.getItem(MODE_KEY);
    if (isMode(m)) return m;
  } catch {
    /* archiviazione non disponibile: si chiede di nuovo */
  }
  return null;
}
function saveMode(mode) {
  try {
    localStorage.setItem(MODE_KEY, mode);
  } catch {
    /* modalità privata: la scelta vale solo per questa sessione */
  }
}

const store = createStore({
  mode: null, // 'dtt' | 'sat' | null (ancora da scegliere)
  sat: null, // { satellite, pointing, horizon:{ state:'loading'|'done', ... } }
  gps: { state: 'waiting', accuracy: null, message: null },
  userPos: null,
  radiusKm: null,
  maxKm: readSavedRadius(),
  minBars: readSavedMinBars(),
  belowMinBars: 0,
  towers: [],
  selectedId: null,
  heading: null,
  los: { state: 'idle' },
  // ordinamento: segnale (tacche), poi visuale, poi distanza (predefinito) oppure solo distanza
  sortMode: 'signal',
  ranking: null,
  rankingPending: false,
  userPicked: false,
  // dati per regione: la città scelta decide quali file si scaricano
  city: null, // { name, province, region, regionId, lat, lon, fromRegion? }
  regionsStatus: 'idle', // 'idle' | 'loading' | 'ready' | 'error'
  showObstructed: false, // ultimo filtro: di default gli impianti con visuale ostacolata sono nascosti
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

/**
 * Ultimo filtro: dagli impianti già entro il raggio si tolgono quelli con un ostacolo sul percorso (calcolo di visibilità).
 * Se la visuale non è stata calcolata (altimetria non raggiungibile) non si filtra nulla; se tutti sono ostacolati si mostrano
 * comunque, perché un elenco vuoto non aiuta. `hidden` = quanti ne restano fuori.
 */
function filterByVisibility(towers, ranking, showObstructed) {
  if (showObstructed || !ranking?.visibilityComputed) return { list: towers, hidden: 0, allObstructed: false };
  const open = towers.filter((t) => t.visibility?.status !== 'obstructed');
  if (open.length === 0 && towers.length > 0) return { list: towers, hidden: 0, allObstructed: true };
  return { list: open, hidden: towers.length - open.length, allObstructed: false };
}

let viewCache = { towers: null, ranking: null, show: null, view: null };
/** Elenco da mostrare (stessa identità finché non cambiano i dati: serve al confronto dei render). */
function listFor(s) {
  if (viewCache.towers === s.towers && viewCache.ranking === s.ranking && viewCache.show === s.showObstructed) return viewCache.view;
  const view = filterByVisibility(s.towers, s.ranking, s.showObstructed);
  viewCache = { towers: s.towers, ranking: s.ranking, show: s.showObstructed, view };
  return view;
}

/* ---------- Avvisi (banner) ---------- */

const notices = { data: [], regions: [], error: null };

let noticesKey = '';

/** Avvisi in un riquadro comprimibile: aperto solo per gli errori, così la bussola resta in primo piano. */
function renderNotices() {
  const el = $('data-banner');
  const items = [
    ...notices.data.map((text) => ({ text, level: 'info' })),
    ...notices.regions.map((text) => ({ text, level: 'warn' })),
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
  const visible = filterByVisibility(data.towers, data.ranking, store.get().showObstructed).list;
  const keepPicked = userPicked && data.towers.some((t) => t.id === selectedId);
  const keep = keepPicked ? selectedId : visible[0]?.id ?? null;

  store.set({ towers: data.towers, radiusKm: data.radiusKm, belowMinBars: data.belowMinBars ?? 0, ranking: data.ranking, rankingPending: pending, selectedId: keep });
}

/**
 * Fase 1 (subito): elenco per distanza, non dipende dall'altimetria.
 * Fase 2: verifica della visuale libera verso ogni impianto e ordinamento scelto.
 * `onlyRanking` salta la fase 1 (cambio di ordinamento: l'elenco c'è già).
 */
async function recompute({ onlyRanking = false } = {}) {
  const { userPos, regionsStatus, mode } = store.get();
  if (mode !== 'dtt') return; // in modalità satellite gli impianti non servono
  if (!userPos) return;
  if (regionsStatus !== 'ready') return; // gli impianti non sono ancora caricati: si riparte a caricamento finito

  nearbyAbort?.abort();
  const controller = new AbortController();
  nearbyAbort = controller;
  const { signal } = controller;

  try {
    await ensureRegionsForPosition(userPos, signal);
    if (onlyRanking) {
      store.set({ rankingPending: true });
    } else {
      const first = await fetchNearby(userPos.lat, userPos.lon, { visibility: false, sort: store.get().sortMode, maxKm: store.get().maxKm, minBars: store.get().minBars, signal });
      losKey = null;
      store.set({ los: { state: 'loading' } });
      applyNearby(first, true);
    }

    const second = await fetchNearby(userPos.lat, userPos.lon, {
      visibility: true,
      sort: store.get().sortMode,
      maxKm: store.get().maxKm,
      minBars: store.get().minBars,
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

function toggleObstructed() {
  const s = store.get();
  const show = !s.showObstructed;
  const patch = { showObstructed: show };
  if (!show) {
    // Se l'impianto scelto sta per sparire dall'elenco, si torna al primo con visuale non ostacolata.
    const selected = selectedTower(s);
    if (selected?.visibility?.status === 'obstructed') {
      patch.userPicked = false;
      patch.selectedId = filterByVisibility(s.towers, s.ranking, false).list[0]?.id ?? s.selectedId;
    }
  }
  store.set(patch);
  requestLineOfSight();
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

/** Ritenta la visuale dell'impianto scelto (dopo un errore di rete o del servizio delle quote). */
function retryLineOfSight() {
  losKey = null;
  requestLineOfSight();
}

async function requestLineOfSight() {
  const state = store.get();
  if (state.mode !== 'dtt') return;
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
    if (result.error) losKey = null; // lettura del terreno fallita: non si memorizza, si può ritentare
    else losCache.set(key, los);
    if (key === losKey || result.error) store.set({ los });
  } catch (err) {
    if (err?.name === 'AbortError') return;
    console.error(err);
    if (key === losKey) {
      losKey = null; // consente un nuovo tentativo al prossimo fix utile
      store.set({ los: { state: 'error', message: err?.message ?? null } });
    }
  }
}

/* ---------- Satellite (Hot Bird 13°E) ---------- */

let satAbort = null;
let satKey = null;
const satCache = new Map();

/** Calcola dove puntare la parabola: la direzione è immediata, l'orizzonte richiede le quote del terreno. */
function updateSatellite({ retry = false } = {}) {
  const { mode, userPos } = store.get();
  if (mode !== 'sat' || !userPos) return;

  const key = `${userPos.lat.toFixed(3)},${userPos.lon.toFixed(3)}`;
  if (key === satKey && !retry) return;
  satKey = key;
  satAbort?.abort();

  if (satCache.has(key)) {
    store.set({ sat: satCache.get(key) });
    return;
  }

  const pointing = satellitePointing(userPos.lat, userPos.lon);
  store.set({ sat: { satellite: DEFAULT_SATELLITE, pointing, horizon: { state: 'loading' } } });

  const controller = new AbortController();
  satAbort = controller;
  fetchSatellite(userPos.lat, userPos.lon, { signal: controller.signal })
    .then((result) => {
      if (key !== satKey) return;
      const sat = { ...result, horizon: { state: 'done', ...result.horizon } };
      if (result.horizon?.error) satKey = null; // quote non raggiungibili: non si memorizza, si può ritentare
      else satCache.set(key, sat);
      store.set({ sat });
    })
    .catch((err) => {
      if (err?.name === 'AbortError' || key !== satKey) return;
      console.error(err);
      satKey = null;
      store.set({ sat: { satellite: DEFAULT_SATELLITE, pointing, horizon: { state: 'done', status: 'unknown', error: err?.message ?? 'errore imprevisto' } } });
    });
}

function retrySatellite() {
  satKey = null;
  updateSatellite({ retry: true });
}

/** Punto fittizio a pochi km nella direzione del satellite: serve solo a disegnare la linea di puntamento sulla mappa. */
const SAT_LINE_KM = 2.5;
let satTargetCache = null;
function satelliteMapTarget(userPos, azimuthDeg) {
  if (!userPos || !Number.isFinite(azimuthDeg)) return null;
  if (satTargetCache && satTargetCache.userPos === userPos && satTargetCache.az === azimuthDeg) return satTargetCache.target;
  const a = (azimuthDeg * Math.PI) / 180;
  const lat = userPos.lat + (SAT_LINE_KM * Math.cos(a)) / 111.32;
  const lon = userPos.lon + (SAT_LINE_KM * Math.sin(a)) / (111.32 * Math.max(0.05, Math.cos((userPos.lat * Math.PI) / 180)));
  const target = { id: 'sat', name: DEFAULT_SATELLITE.name, lat, lon, satellite: true, azimuth: azimuthDeg };
  satTargetCache = { userPos, az: azimuthDeg, target };
  return target;
}

/** La posizione è cambiata: ricalcola ciò che serve alla modalità attiva. */
function onPositionChange() {
  recompute();
  updateSatellite();
}

/** Cambia modalità (scelta iniziale o dal pulsante in alto). */
function setMode(mode, { simulatedPosition = null } = {}) {
  if (!isMode(mode)) return;
  const previous = store.get().mode;
  saveMode(mode);
  hideModeGate();
  if (previous === mode) return;

  document.body.dataset.mode = mode;
  renderModeChip(mode, () => showModeGate({ onPick: setMode, current: store.get().mode }));
  setCompassMode(mode);
  nearbyAbort?.abort();
  losAbort?.abort();
  store.set({ mode });

  if (mode === 'sat') {
    hideCityPicker();
    renderCityBar(null);
    $('data-source').textContent = 'non usati in modalità satellite';
    satKey = null;
    updateSatellite();
  } else {
    satAbort?.abort();
    enterTerrestrial(simulatedPosition);
  }
}

/** Digitale terrestre: città di riferimento (salvata, ricavata dalla posizione simulata, oppure da chiedere). */
async function enterTerrestrial(simulatedPosition) {
  const saved = store.get().city ?? readSavedCity();
  if (saved) {
    await loadCity(saved, { silent: true });
  } else if (simulatedPosition) {
    const region = nearestRegion(simulatedPosition.lat, simulatedPosition.lon);
    await loadCity({ name: region.name, province: null, region: region.name, regionId: region.id, lat: simulatedPosition.lat, lon: simulatedPosition.lon, fromRegion: true }, { silent: true });
  } else {
    openCityPicker();
  }
}

/* ---------- Render (solo ciò che è cambiato) ---------- */

function bindRendering() {
  let prev = {};

  store.subscribe((s) => {
    const sat = s.mode === 'sat';
    const tower = sat ? null : selectedTower(s);
    const modeChanged = s.mode !== prev.mode;

    if (s.gps !== prev.gps) updateGpsBadge(s.gps);
    if (s.maxKm !== prev.maxKm) $('radius-select').value = String(s.maxKm);
    if (s.minBars !== prev.minBars) $('bars-select').value = String(s.minBars);

    const sensorsKey = [s.positionSource, s.headingSource, s.coarseFix?.accuracy, s.pickMode, s.permission, s.gps.state, s.gpsErrorKind, s.gpsRequested, Boolean(s.lastFix)].map(String).join('|');
    if (sensorsKey !== prev.sensorsKey || s.heading !== prev.heading) refreshSensors();

    const hasPosition = Boolean(s.userPos);
    const view = listFor(s);
    const waitingFor = !s.city ? 'city' : s.regionsStatus === 'loading' ? 'data' : s.regionsStatus === 'error' ? 'city' : null;

    if (
      !sat &&
      (modeChanged ||
      view !== prev.view ||
      s.selectedId !== prev.selectedId ||
      s.radiusKm !== prev.radiusKm ||
      s.rankingPending !== prev.rankingPending ||
      s.sortMode !== prev.sortMode ||
      s.minBars !== prev.minBars ||
      s.belowMinBars !== prev.belowMinBars ||
      waitingFor !== prev.waitingFor ||
      hasPosition !== prev.hasPosition)
    ) {
      renderTowerList(view.list, s.selectedId, selectTower, {
        radiusKm: s.radiusKm,
        hasPosition,
        ranking: s.ranking,
        sortMode: s.sortMode,
        pending: s.rankingPending,
        onSortChange: setSortMode,
        waitingFor,
        hiddenObstructed: view.hidden,
        showObstructed: s.showObstructed,
        allObstructed: view.allObstructed,
        onToggleObstructed: toggleObstructed,
        minBars: s.minBars,
        belowMinBars: s.belowMinBars,
        onLowerMinBars: () => setMinBars(1),
        onRetryVisibility: () => recompute()
      });
    }

    if (sat) {
      if (modeChanged || s.sat !== prev.sat || hasPosition !== prev.hasPosition) {
        renderSatelliteAdvice($('advice-text'), { sat: s.sat, hasPosition, onRetry: retrySatellite });
      }
    } else if (modeChanged || tower !== prev.tower || s.los !== prev.los || s.towers !== prev.towers) {
      renderAdvice($('advice-text'), { tower, los: s.los, hasPosition, radiusKm: s.radiusKm ?? 50, onRetry: retryLineOfSight });
    }

    if (tower !== prev.tower || modeChanged) renderChannels(tower);

    // La mappa mostra sempre la tua posizione e tutti gli impianti compatibili, anche prima di sceglierne uno.
    // In modalità satellite la mappa mostra la tua posizione e la linea verso il satellite, senza impianti.
    const mapTarget = sat ? satelliteMapTarget(s.userPos, s.sat?.pointing?.azimuthDeg) : tower;
    if (s.userPos && (mapTarget !== prev.mapTarget || s.userPos !== prev.userPos || view !== prev.view || modeChanged)) {
      const fit = !prev.userPos || modeChanged || Boolean(mapTarget && prev.mapTarget?.id !== mapTarget.id);
      mapUI.update(s.userPos, mapTarget, { fit, towers: sat ? [] : view.list, onSelect: selectTower });
    }

    const targetAzimuth = sat ? s.sat?.pointing?.azimuthDeg : tower?.azimuth;
    if (targetAzimuth !== prev.targetAzimuth || s.heading !== prev.heading) {
      updateCompass({
        azimuth: targetAzimuth,
        heading: s.heading,
        tolerance: CONFIG.compass.alignToleranceDeg
      });
    }

    prev = {
      gps: s.gps,
      towers: s.towers,
      view,
      waitingFor,
      hasPosition,
      radiusKm: s.radiusKm,
      maxKm: s.maxKm,
      minBars: s.minBars,
      belowMinBars: s.belowMinBars,
      selectedId: s.selectedId,
      tower,
      mode: s.mode,
      sat: s.sat,
      mapTarget,
      targetAzimuth,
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
  onPositionChange();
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
  onPositionChange();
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
  onPositionChange();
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

/** `?mode=sat` o `?mode=dtt` sceglie la modalità senza passare dalla schermata iniziale. */
function modeFromUrl() {
  const m = new URLSearchParams(window.location.search).get('mode');
  return isMode(m) ? m : null;
}

let elevationNoticeShown = false;

/** Piè di pagina con le regioni caricate e gli avvisi sullo stato dei dati. */
async function renderDataInfo() {
  try {
    const meta = await fetchMeta();
    const regions = meta.regions ?? [];
    const source = meta.dataset?.source ?? 'AGCOM - Catasto nazionale delle frequenze';
    if (regions.length === 0) {
      $('data-source').textContent = 'nessuna regione ancora caricata';
    } else {
      const parts = regions.map((r) => `${r.name} ${r.count.toLocaleString('it-IT')}`);
      const dates = regions.map((r) => (r.generatedAt ? new Date(r.generatedAt) : null)).filter((d) => d && !Number.isNaN(d.getTime()));
      const newest = dates.length ? new Date(Math.max(...dates)) : null;
      const extra = [];
      if (newest) extra.push(`dati del ${newest.toLocaleDateString('it-IT')}`);
      if (meta.droppedCount > 0) extra.push(`${meta.droppedCount.toLocaleString('it-IT')} righe scartate perché non valide`);
      $('data-source').textContent = `${source} (${parts.join(', ')} impianti${extra.length ? `; ${extra.join('; ')}` : ''})`;
    }
    if (meta.elevation?.simulated && !elevationNoticeShown) {
      elevationNoticeShown = true;
      notices.data.push(
        'Altimetria simulata: la verifica della visuale libera usa un terreno finto. Rimuovi ?terrain=simulated dall\'indirizzo per usare le quote reali.'
      );
    }
  } catch (err) {
    console.error(err);
    notices.error = `Impossibile leggere i dati: ${err.message}`;
  }
  renderNotices();
}

/** Regioni non caricate (file mancante o illeggibile) fra quelle richieste: avviso, perché mancherebbero impianti. */
function updateRegionNotices(requestedIds) {
  const problems = requestedIds
    .filter((id) => !isRegionLoaded(id))
    .map((id) => `${REGIONS_BY_ID.get(id)?.name ?? id}`);
  notices.regions = problems.length
    ? [`Dati non disponibili per: ${problems.join(', ')}. Gli impianti di ${problems.length === 1 ? 'quella regione' : 'quelle regioni'} non sono inclusi.`]
    : [];
}

/** Se la posizione è vicina a regioni non ancora caricate (es. ci si è spostati lontano dalla città scelta), le scarica. */
async function ensureRegionsForPosition(pos, signal) {
  const maxKm = store.get().maxKm;
  const wanted = regionsNear(pos.lat, pos.lon, maxKm);
  const toLoad = wanted.filter((id) => !isRegionLoaded(id) && !hasRegionFailed(id));
  if (toLoad.length === 0) return;
  await ensureRegions(toLoad, { signal });
  updateRegionNotices([...new Set([...(store.get().city ? regionsToLoad(store.get().city.regionId, store.get().city, maxKm) : []), ...wanted])]);
  await renderDataInfo();
}

/* ---------- Città di riferimento: decide quali file regionali si scaricano ---------- */

const CITY_KEY = 'dtt.city';
let citySearchAbort = null;
let cityResults = [];

function readSavedCity() {
  try {
    const city = JSON.parse(localStorage.getItem(CITY_KEY) ?? 'null');
    if (city && REGIONS_BY_ID.has(city.regionId) && Number.isFinite(city.lat) && Number.isFinite(city.lon)) return city;
  } catch {
    /* archiviazione non disponibile o contenuto non valido: si chiede di nuovo la città */
  }
  return null;
}

function saveCity(city) {
  try {
    localStorage.setItem(CITY_KEY, JSON.stringify(city));
  } catch {
    /* modalità privata: la città va reinserita al prossimo avvio */
  }
}

const cityHandlers = {
  onSearch: searchCity,
  onPick: pickCity,
  onPickRegion: pickRegion,
  onRadius: (km) => setMaxKm(km),
  onMinBars: (n) => setMinBars(n),
  barsOptions: CONFIG.calc.minBarsOptions,
  get minBars() {
    return store.get().minBars;
  },
  radiusOptions: CONFIG.calc.distanceOptionsKm,
  get radius() {
    return store.get().maxKm;
  }
};

/** Cambia le tacche minime: nessun file da scaricare, si ricalcola solo l'elenco. */
function setMinBars(n) {
  if (!CONFIG.calc.minBarsOptions.includes(n) || n === store.get().minBars) return;
  saveMinBars(n);
  store.set({ minBars: n, userPicked: false });
  setPickerMinBars(n);
  recompute();
}

/** Cambia la distanza massima: scarica le regioni che servono col nuovo raggio e ricalcola l'elenco. */
async function setMaxKm(km) {
  if (!CONFIG.calc.distanceOptionsKm.includes(km) || km === store.get().maxKm) return;
  saveRadius(km);
  store.set({ maxKm: km, userPicked: false });
  setPickerRadius(km);
  const { city, regionsStatus, userPos } = store.get();
  if (!city || regionsStatus !== 'ready') return; // vale dal prossimo caricamento
  const ids = [...new Set([...regionsToLoad(city.regionId, city, km), ...(userPos ? regionsNear(userPos.lat, userPos.lon, km) : [])])];
  const toLoad = ids.filter((id) => !isRegionLoaded(id) && !hasRegionFailed(id));
  if (toLoad.length) {
    await ensureRegions(toLoad);
    await renderDataInfo();
  }
  updateRegionNotices(ids);
  renderNotices();
  recompute();
}

function openCityPicker() {
  setPickerRadius(store.get().maxKm);
  setPickerMinBars(store.get().minBars);
  renderCityBar(null);
  setCityResults([]);
  setCityStatus('');
  showCityPicker(cityHandlers);
}

async function searchCity(text) {
  const query = String(text ?? '').trim();
  if (query.length < 2) {
    setCityStatus('Scrivi almeno due lettere del comune.', 'error');
    return;
  }
  citySearchAbort?.abort();
  const controller = new AbortController();
  citySearchAbort = controller;
  setCityBusy(true);
  setCityResults([]);
  setCityStatus('Cerco il comune…', 'busy');
  try {
    cityResults = await searchCities(query, { signal: controller.signal });
    setCityBusy(false);
    if (cityResults.length === 0) {
      setCityStatus(`Nessun comune trovato per "${query}". Controlla il nome oppure scegli la regione qui sotto.`, 'error');
    } else if (cityResults.length === 1) {
      pickCity(0);
    } else {
      setCityStatus('Tocca il tuo comune.');
      setCityResults(cityResults);
    }
  } catch (err) {
    if (err?.name === 'AbortError') return;
    setCityBusy(false);
    setCityStatus(`Ricerca non riuscita (${err.message}). Puoi scegliere la regione dall'elenco qui sotto.`, 'error');
  }
}

function pickCity(index) {
  const found = cityResults[index];
  if (!found) return;
  loadCity({ name: found.name, province: found.province, region: found.region, regionId: found.regionId, lat: found.lat, lon: found.lon });
}

function pickRegion(regionId) {
  const region = REGIONS_BY_ID.get(regionId);
  if (!region) return;
  const { lat, lon } = regionCenter(region);
  loadCity({ name: region.name, province: null, region: region.name, regionId, lat, lon, fromRegion: true });
}

/** Scarica la regione della città e le confinanti abbastanza vicine, poi calcola gli impianti. */
async function loadCity(city, { silent = false } = {}) {
  const ids = regionsToLoad(city.regionId, city, store.get().maxKm);
  const names = ids.map((id) => REGIONS_BY_ID.get(id).name);

  store.set({ city, regionsStatus: 'loading' });
  if (!silent) {
    setCityBusy(true);
    setCityResults([]);
    setCityStatus(`Carico gli impianti: ${names.join(', ')}…`, 'busy');
  }

  await ensureRegions(ids);

  if (!isRegionLoaded(city.regionId)) {
    store.set({ regionsStatus: 'error' });
    showCityPicker(cityHandlers, { focus: false });
    setCityBusy(false);
    setCityStatus(
      `Non riesco a caricare i dati di ${REGIONS_BY_ID.get(city.regionId).name}. Controlla la connessione o che il file sia nella cartella data del sito.`,
      'error'
    );
    updateRegionNotices(ids);
    renderNotices();
    return;
  }

  saveCity(city);
  updateRegionNotices(ids);
  store.set({ regionsStatus: 'ready', userPicked: false });
  setCityBusy(false);
  setCityStatus('');
  hideCityPicker();
  renderCityBar(city, openCityPicker);
  await renderDataInfo();
  recompute();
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
  const radiusSelect = $('radius-select');
  fillRadiusOptions(radiusSelect, CONFIG.calc.distanceOptionsKm, store.get().maxKm);
  radiusSelect.addEventListener('change', () => setMaxKm(Number(radiusSelect.value)));
  const barsSelect = $('bars-select');
  fillBarsOptions(barsSelect, CONFIG.calc.minBarsOptions, store.get().minBars);
  barsSelect.addEventListener('change', () => setMinBars(Number(barsSelect.value)));

  startLocation();

  const simulated = simulatedFromUrl();
  if (simulated.heading !== null) setSimulatedHeading(simulated.heading);
  if (simulated.position) {
    setManualPosition(simulated.position.lat, simulated.position.lon, 'url');
  }

  // La modalità (terrestre o satellite) si sceglie per prima e si ricorda; `?mode=` la imposta direttamente.
  const mode = modeFromUrl() ?? readSavedMode();
  if (mode) {
    setMode(mode, { simulatedPosition: simulated.position });
  } else {
    showModeGate({ onPick: (m) => setMode(m, { simulatedPosition: simulated.position }), current: null });
  }
}
