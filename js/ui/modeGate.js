// Scelta iniziale: digitale terrestre (antenna) o satellite (parabola verso Hot Bird 13°E, Tivùsat).
import { $ } from './dom.js';

export const MODE_LABEL = { dtt: 'Digitale terrestre', sat: 'Satellite (Tivùsat)' };

let built = false;
let chosen = null;

/** Mostra la scelta. `current` evidenzia la modalità attiva quando si riapre dal pulsante in alto. */
export function showModeGate({ onPick, current = null }) {
  const root = $('mode-gate');
  chosen = onPick;
  if (!built) {
    root.innerHTML = `
      <h2 class="gate-title">Come ricevi la TV?</h2>
      <p class="gate-text">La scelta decide come funziona l'app. Puoi cambiarla in qualsiasi momento.</p>
      <div class="mode-options">
        <button type="button" class="mode-option" data-mode="dtt">
          <strong>Digitale terrestre</strong>
          <span>Antenna sul tetto: ti mostro gli impianti vicini e dove puntarla.</span>
        </button>
        <button type="button" class="mode-option" data-mode="sat">
          <strong>Satellite</strong>
          <span>Parabola Tivùsat verso Hot Bird 13°E: azimut, elevazione e inclinazione dell'LNB.</span>
        </button>
      </div>`;
    root.addEventListener('click', (event) => {
      const button = event.target.closest('[data-mode]');
      if (button) chosen?.(button.dataset.mode);
    });
    built = true;
  }
  for (const button of root.querySelectorAll('[data-mode]')) button.classList.toggle('is-current', button.dataset.mode === current);
  root.hidden = false;
  root.querySelector('[data-mode]:not(.is-current)')?.focus?.({ preventScroll: true });
}

export function hideModeGate() {
  $('mode-gate').hidden = true;
}

const SWITCH_LABEL = { dtt: 'Digitale terrestre', sat: 'Satellite' };

/** Selettore sempre visibile in alto: due segmenti, un tocco per cambiare modalità. */
export function renderModeSwitch(mode, onPick) {
  const root = $('mode-switch');
  root.hidden = !mode;
  root.replaceChildren();
  if (!mode) return;
  for (const id of ['dtt', 'sat']) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.mode = id;
    button.textContent = SWITCH_LABEL[id];
    button.setAttribute('aria-pressed', String(id === mode));
    button.classList.toggle('is-on', id === mode);
    button.addEventListener('click', () => onPick(id));
    root.append(button);
  }
}
