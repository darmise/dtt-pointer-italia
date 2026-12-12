import { angleDiff } from '../core/geo.js';
import { $ } from './dom.js';

const NEAR_DEG = 15; // entro questa distanza angolare l'indicatore passa a "quasi"

/** Scala del quadrante: tacche ogni 5°, più lunghe ogni 10° e 30°. Il quadrante ruota con il telefono. */
function dialSvg() {
  const ticks = [];
  for (let deg = 0; deg < 360; deg += 5) {
    const major = deg % 30 === 0;
    const medium = deg % 10 === 0;
    const len = major ? 7 : medium ? 4.5 : 2.5;
    ticks.push(
      `<line class="tick${major ? ' tick-major' : ''}" x1="0" y1="-98" x2="0" y2="${-98 + len}" transform="rotate(${deg})"/>`
    );
  }
  const letters = [
    ['N', 0],
    ['E', 90],
    ['S', 180],
    ['O', 270]
  ]
    .map(
      ([label, deg]) =>
        `<text class="letter${label === 'N' ? ' letter-n' : ''}" x="0" y="0" text-anchor="middle" dominant-baseline="central"
               transform="rotate(${deg}) translate(0 -80) rotate(${-deg})">${label}</text>`
    )
    .join('');
  return `
    <svg viewBox="-110 -110 220 220" aria-hidden="true" focusable="false">
      <circle class="face" r="98"/>
      <circle class="ring" r="72"/>
      <circle class="ring" r="52"/>
      <line class="cross" x1="-72" y1="0" x2="72" y2="0"/>
      <line class="cross" x1="0" y1="-72" x2="0" y2="72"/>
      ${ticks.join('')}
      ${letters}
    </svg>`;
}

/** Indicatore dell'impianto: ruota con l'azimut, dentro il quadrante che ruota con la bussola. */
const TARGET_SVG = `
  <svg viewBox="-110 -110 220 220" aria-hidden="true" focusable="false">
    <line class="beam" x1="0" y1="-56" x2="0" y2="-88"/>
    <circle class="target-halo" cy="-88" r="13"/>
    <circle class="target-dot" cy="-88" r="8"/>
  </svg>`;

const NOTCH_SVG = `
  <svg viewBox="-110 -110 220 220" aria-hidden="true" focusable="false">
    <path class="notch" d="M-8 -108 L8 -108 L0 -94 Z"/>
  </svg>`;

const CHEVRON = `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M9 5l7 7-7 7"/></svg>`;

/** Testi che cambiano fra antenna (impianto) e parabola (satellite). */
const LABELS = {
  dtt: { target: "Verso l'impianto", pick: 'Scegli un impianto', aligned: 'Antenna allineata con l’impianto.' },
  sat: { target: 'Verso il satellite', pick: 'In attesa della posizione', aligned: 'Parabola allineata con il satellite.' }
};
let labels = LABELS.dtt;

export function setCompassMode(mode) {
  labels = LABELS[mode] ?? LABELS.dtt;
  const el = document.getElementById('target-label');
  if (el) el.textContent = labels.target;
}

export function renderCompass(container, { onEnable }) {
  container.innerHTML = `
    <section id="compass-card" class="compass" data-state="idle" data-turn="none" aria-label="Bussola di puntamento">
      <div class="compass-stage">
        <div id="compass-dial" class="dial rot">
          ${dialSvg()}
          <div id="target-arrow" class="target rot">${TARGET_SVG}</div>
        </div>
        <div class="dial-fixed">${NOTCH_SVG}</div>

        <div class="compass-center">
          <span class="chev chev-left">${CHEVRON}</span>
          <span class="center-main">
            <span id="delta-angle" class="delta">--°</span>
            <span id="turn-instruction" class="turn">In attesa del GPS</span>
          </span>
          <span class="chev chev-right">${CHEVRON}</span>
        </div>
      </div>

      <dl class="readouts">
        <div class="readout">
          <dt id="target-label">Verso l'impianto</dt>
          <dd id="target-azimuth">--°</dd>
        </div>
        <div class="readout">
          <dt>Il telefono punta a</dt>
          <dd id="device-heading">--°</dd>
        </div>
      </dl>

      <p id="compass-note" class="compass-note hidden" role="status"></p>
      <p id="compass-sr" class="sr-only" role="status" aria-live="polite"></p>

      <button id="btn-enable-compass" type="button" class="btn">Attiva la bussola</button>
    </section>
  `;

  $('btn-enable-compass').addEventListener('click', onEnable);
}

export function setCompassButtonVisible(visible) {
  $('btn-enable-compass').classList.toggle('hidden', !visible);
}

export function setCompassNote(text) {
  const el = $('compass-note');
  el.textContent = text ?? '';
  el.classList.toggle('hidden', !text);
}

// Angoli "continui" (non limitati a 0-360): evitano che la CSS transition giri
// all'indietro di 359° quando si attraversa il Nord.
let dialDeg = 0;
let arrowDeg = 0;
const unwrap = (current, target) => current + angleDiff(current, target);

let lastState = null;

function setState(state, turn, announcement) {
  const card = $('compass-card');
  card.dataset.state = state;
  card.dataset.turn = turn;
  if (state !== lastState) {
    lastState = state;
    // Il lettore di schermo sente solo i cambi di stato, non ogni grado.
    if (announcement) $('compass-sr').textContent = announcement;
  }
}

/** `azimuth` e `heading` possono essere null/undefined: ogni parte si aggiorna solo se disponibile. */
export function updateCompass({ azimuth, heading, tolerance = 4 }) {
  const hasAz = Number.isFinite(azimuth);
  const hasHd = Number.isFinite(heading);

  if (hasAz) {
    $('target-azimuth').textContent = `${Math.round(azimuth)}°`;
    arrowDeg = unwrap(arrowDeg, azimuth);
    $('target-arrow').style.transform = `rotate(${arrowDeg}deg)`;
  } else {
    $('target-azimuth').textContent = '--°';
  }
  if (hasHd) {
    $('device-heading').textContent = `${Math.round(heading)}°`;
    dialDeg = unwrap(dialDeg, -heading);
    $('compass-dial').style.transform = `rotate(${dialDeg}deg)`;
  } else {
    $('device-heading').textContent = '--°';
  }

  const deltaEl = $('delta-angle');
  const instrEl = $('turn-instruction');

  if (!hasAz) {
    deltaEl.textContent = '--°';
    instrEl.textContent = hasHd ? labels.pick : 'In attesa del GPS';
    setState('idle', 'none');
    return;
  }

  if (!hasHd) {
    // Senza bussola il numero utile è la direzione da raggiungere (con una bussola esterna).
    deltaEl.textContent = `${Math.round(azimuth)}°`;
    instrEl.textContent = 'Direzione da raggiungere';
    setState('no-compass', 'none');
    return;
  }

  const diff = Math.round(angleDiff(heading, azimuth));
  if (Math.abs(diff) <= tolerance) {
    deltaEl.textContent = '✓';
    instrEl.textContent = 'Allineato';
    setState('aligned', 'ok', labels.aligned);
    return;
  }

  const side = diff > 0 ? 'destra' : 'sinistra';
  deltaEl.textContent = `${Math.abs(diff)}°`;
  instrEl.textContent = `Ruota a ${side}`;
  setState(Math.abs(diff) <= NEAR_DEG ? 'near' : 'far', diff > 0 ? 'right' : 'left');
}
