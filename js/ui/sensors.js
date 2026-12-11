// Pannello "Sensori e prove": stato di GPS e bussola, e strumenti per provare l'app anche da computer
// (posizione a mano, scelta sulla mappa, direzione simulata).

import { $, escapeHtml } from './dom.js';

const PERMISSION_TEXT = {
  granted: 'concesso',
  prompt: 'da chiedere',
  denied: 'negato: abilitalo dalle impostazioni del sito',
  unknown: 'non rilevabile'
};

const POSITION_SOURCE = { gps: 'GPS del dispositivo', manual: 'inserita a mano', url: 'dall’indirizzo (?lat&lon)' };
const COMPASS_SOURCE = {
  none: 'non attiva',
  ios: 'sensore (iOS)',
  assoluto: 'sensore assoluto',
  manual: 'simulata a mano'
};

/** Legge "40.667, 16.604" oppure "40,667 16,604". Restituisce { lat, lon } o { error }. */
export function parseCoordinates(text) {
  const match = String(text ?? '').match(/^\s*(-?\d+(?:[.,]\d+)?)\s*[;,\s]\s*(-?\d+(?:[.,]\d+)?)\s*$/);
  if (!match) return { error: 'Scrivi latitudine e longitudine, ad esempio 40.667, 16.604' };
  const lat = Number(match[1].replace(',', '.'));
  const lon = Number(match[2].replace(',', '.'));
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return { error: 'Coordinate fuori intervallo' };
  return { lat, lon };
}

function ageText(timestamp) {
  if (!timestamp) return '--';
  const s = Math.max(0, Math.round((Date.now() - timestamp) / 1000));
  return s < 2 ? 'adesso' : s < 90 ? `${s} s fa` : `${Math.round(s / 60)} min fa`;
}

export function renderSensors(container, handlers) {
  container.innerHTML = `
    <details id="sensors" class="sensors">
      <summary><span class="sensors-title">Sensori e prove</span><span id="sensors-brief" class="sensors-brief"></span></summary>

      <div class="sensors-body">
        <dl class="diag">
          <div><dt>Connessione sicura</dt><dd id="sd-secure">--</dd></div>
          <div><dt>Permesso posizione</dt><dd id="sd-permission">--</dd></div>
          <div><dt>Posizione</dt><dd id="sd-position">--</dd></div>
          <div><dt>Precisione GPS</dt><dd id="sd-accuracy">--</dd></div>
          <div><dt>Ultimo aggiornamento</dt><dd id="sd-age">--</dd></div>
          <div><dt>Bussola</dt><dd id="sd-compass">--</dd></div>
          <div><dt>Letture bussola</dt><dd id="sd-events">--</dd></div>
        </dl>

        <p id="sensors-hint" class="sensors-hint hidden"></p>

        <h3>Posizione a mano</h3>
        <p class="hint">Dal computer il GPS è approssimato (Wi-Fi o rete): scrivi le coordinate o scegli un punto sulla mappa.</p>
        <form id="coords-form" class="coords-form" novalidate>
          <label class="sr-only" for="manual-coords">Coordinate</label>
          <input id="manual-coords" type="text" inputmode="decimal" autocomplete="off" placeholder="40.667, 16.604" />
          <button type="submit" class="btn-small">Usa le coordinate</button>
        </form>
        <p id="manual-error" class="field-error hidden" role="alert"></p>
        <div class="row-buttons">
          <button type="button" id="btn-pick-map" class="btn-small btn-ghost" aria-pressed="false">Scegli sulla mappa</button>
          <button type="button" id="btn-use-coarse" class="btn-small btn-ghost hidden">Usa la posizione attuale</button>
          <button type="button" id="btn-use-gps" class="btn-small btn-ghost">Torna al GPS</button>
        </div>

        <div id="heading-sim" class="heading-sim">
          <h3>Direzione simulata</h3>
          <p class="hint">Senza sensore di orientamento (computer) muovi il cursore: è come ruotare il telefono.</p>
          <div class="slider-row">
            <input id="heading-slider" type="range" min="0" max="359" step="1" value="0" aria-label="Direzione simulata in gradi" />
            <output id="heading-value" for="heading-slider">0°</output>
          </div>
        </div>
      </div>
    </details>
  `;

  $('coords-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const error = handlers.onApplyCoords($('manual-coords').value);
    const box = $('manual-error');
    box.textContent = error ?? '';
    box.classList.toggle('hidden', !error);
  });
  $('btn-pick-map').addEventListener('click', () => handlers.onPickMap());
  $('btn-use-gps').addEventListener('click', () => handlers.onUseGps());
  $('btn-use-coarse').addEventListener('click', () => handlers.onUseCoarse());
  $('heading-slider').addEventListener('input', (event) => {
    const deg = Number(event.target.value);
    $('heading-value').textContent = `${deg}°`;
    handlers.onHeadingSlider(deg);
  });
}

export function openSensors() {
  const el = $('sensors');
  if (el) el.open = true;
}

/** Aggiorna testi e visibilità. Chiamata spesso: tocca il DOM solo con textContent/classi. */
export function updateSensors(s) {
  $('sd-secure').textContent = s.secure ? 'sì' : 'no: il browser blocca GPS e sensori';
  $('sd-permission').textContent = PERMISSION_TEXT[s.permission] ?? PERMISSION_TEXT.unknown;
  $('sd-position').textContent = POSITION_SOURCE[s.positionSource] ?? '--';
  $('sd-accuracy').textContent = Number.isFinite(s.accuracy) ? `±${s.accuracy} m` : '--';
  $('sd-age').textContent = ageText(s.lastFixAt);

  let compass = COMPASS_SOURCE[s.headingSource] ?? '--';
  if (s.compassAccuracy != null) {
    compass += s.compassAccuracy < 0 ? ', da calibrare (muovi il telefono a 8)' : `, ±${Math.round(s.compassAccuracy)}°`;
  }
  $('sd-compass').textContent = compass;
  $('sd-events').textContent = String(s.compassEvents ?? 0);

  // Riga riassuntiva sempre visibile accanto al titolo.
  const gps = s.positionSource === 'gps' ? (Number.isFinite(s.accuracy) ? `GPS ±${s.accuracy} m` : 'GPS in attesa') : 'posizione manuale';
  const compassBrief = s.headingSource === 'none' ? 'bussola spenta' : s.headingSource === 'manual' ? 'direzione simulata' : 'bussola attiva';
  $('sensors-brief').textContent = `${gps}, ${compassBrief}`;

  const hint = $('sensors-hint');
  hint.textContent = s.hint ?? '';
  hint.classList.toggle('hidden', !s.hint);

  $('btn-use-coarse').classList.toggle('hidden', !s.coarseFix);
  if (s.coarseFix) $('btn-use-coarse').textContent = `Usa la posizione attuale (±${s.coarseFix.accuracy} m)`;

  const pick = $('btn-pick-map');
  pick.setAttribute('aria-pressed', String(Boolean(s.pickMode)));
  pick.classList.toggle('is-on', Boolean(s.pickMode));
  pick.textContent = s.pickMode ? 'Tocca la mappa…' : 'Scegli sulla mappa';
  pick.disabled = !s.mapAvailable;
  pick.title = s.mapAvailable ? '' : 'Serve la mappa: non è raggiungibile';

  $('btn-use-gps').classList.toggle('hidden', s.positionSource === 'gps');

  $('heading-sim').classList.toggle('hidden', s.headingSource === 'ios' || s.headingSource === 'assoluto');
  if (s.headingSource === 'manual' && Number.isFinite(s.heading) && document.activeElement !== $('heading-slider')) {
    $('heading-slider').value = String(Math.round(s.heading) % 360);
    $('heading-value').textContent = `${Math.round(s.heading) % 360}°`;
  }
}

/** Per i test e la diagnosi: escapeHtml resta esportato qui per chi mostra testi dinamici. */
export { escapeHtml };
