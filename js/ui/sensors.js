// Pannello "Posizione": alternativa al GPS (coordinate scritte a mano o punto scelto sulla mappa).
// Si apre e si chiude dal pulsante GPS in alto, così non occupa spazio quando non serve.

import { $ } from './dom.js';

const SOURCE_TEXT = {
  gps: 'Posizione dal GPS del dispositivo',
  manual: 'Posizione inserita a mano',
  url: 'Posizione simulata dall’indirizzo'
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

function setExpanded(open) {
  const toggle = $('position-toggle');
  toggle?.setAttribute('aria-expanded', String(open));
  toggle?.classList.toggle('is-open', open);
}

export function isPositionOpen() {
  return $('position-panel') ? !$('position-panel').hidden : false;
}

export function openPositionPanel({ focus = false } = {}) {
  const panel = $('position-panel');
  if (!panel) return;
  panel.hidden = false;
  setExpanded(true);
  if (focus) $('manual-coords').focus({ preventScroll: false });
}

export function closePositionPanel() {
  const panel = $('position-panel');
  if (!panel) return;
  panel.hidden = true;
  setExpanded(false);
}

export function renderPositionPanel(container, handlers) {
  container.innerHTML = `
    <section id="position-panel" class="position-panel" aria-labelledby="position-title" hidden>
      <div class="pp-head">
        <h2 id="position-title">Posizione</h2>
        <button type="button" id="position-close" class="pp-close" aria-label="Chiudi il pannello della posizione">
          <svg viewBox="0 0 12 12" aria-hidden="true" focusable="false"><path d="M2.5 2.5 9.5 9.5M9.5 2.5 2.5 9.5" /></svg>
        </button>
      </div>

      <p id="position-source" class="pp-source"></p>
      <p id="position-coords" class="pp-coords hidden"></p>
      <p id="position-hint" class="pp-hint hidden"></p>

      <h3>Posizione a mano</h3>
      <p class="pp-help">Se il GPS non c’è o è impreciso, scrivi le coordinate oppure scegli un punto sulla mappa.</p>
      <form id="coords-form" class="coords-form" novalidate>
        <label class="sr-only" for="manual-coords">Coordinate</label>
        <input id="manual-coords" type="text" inputmode="decimal" autocomplete="off" placeholder="40.667, 16.604" />
        <button type="submit" class="btn-small">Usa</button>
      </form>
      <p id="manual-error" class="field-error hidden" role="alert"></p>
      <div class="row-buttons">
        <button type="button" id="btn-pick-map" class="btn-small btn-ghost" aria-pressed="false">Scegli sulla mappa</button>
        <button type="button" id="btn-use-coarse" class="btn-small btn-ghost hidden">Usa la posizione attuale</button>
        <button type="button" id="btn-use-gps" class="btn-small btn-ghost hidden">Torna al GPS</button>
      </div>
    </section>
  `;

  $('position-toggle').addEventListener('click', () => (isPositionOpen() ? closePositionPanel() : openPositionPanel({ focus: false })));
  $('position-close').addEventListener('click', () => {
    closePositionPanel();
    $('position-toggle').focus({ preventScroll: true });
  });
  $('coords-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const error = handlers.onApplyCoords($('manual-coords').value);
    const box = $('manual-error');
    box.textContent = error ?? '';
    box.classList.toggle('hidden', !error);
    if (!error) closePositionPanel(); // posizione applicata: si torna subito alla bussola
  });
  $('btn-pick-map').addEventListener('click', () => handlers.onPickMap());
  $('btn-use-gps').addEventListener('click', () => handlers.onUseGps());
  $('btn-use-coarse').addEventListener('click', () => {
    handlers.onUseCoarse();
    closePositionPanel();
  });
}

/** Aggiorna testi e visibilità. Chiamata spesso: tocca il DOM solo con textContent e classi. */
export function updatePositionPanel(s) {
  const source = SOURCE_TEXT[s.positionSource] ?? SOURCE_TEXT.gps;
  const accuracy = s.positionSource === 'gps' && Number.isFinite(s.accuracy) ? ` (±${s.accuracy} m)` : '';
  $('position-source').textContent = s.positionSource === 'gps' && !s.userPos ? 'Aspetto il segnale GPS…' : `${source}${accuracy}`;

  const coords = $('position-coords');
  coords.textContent = s.userPos ? `${s.userPos.lat.toFixed(5)}, ${s.userPos.lon.toFixed(5)}` : '';
  coords.classList.toggle('hidden', !s.userPos);

  const hint = $('position-hint');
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
}
