// Scheda del puntamento satellitare: azimut, elevazione, inclinazione dell'LNB e controllo dell'orizzonte.
import { cardinalDirection } from '../core/geo.js';
import { escapeHtml } from './dom.js';

const fmt = (n, digits = 0) => Number(n).toLocaleString('it-IT', { minimumFractionDigits: digits, maximumFractionDigits: digits });

/** Come ruotare l'LNB: positivo = senso orario guardando la parabola da dietro, verso il satellite. */
export function skewText(skewDeg) {
  const abs = Math.abs(skewDeg);
  if (abs < 1) return { value: '0°', hint: 'Lascia l’LNB nella posizione normale.' };
  const sense = skewDeg > 0 ? 'orario' : 'antiorario';
  return {
    value: `${fmt(abs)}° ${sense}`,
    hint: `Ruota l’LNB di circa ${fmt(abs)}° in senso ${sense}, guardando la parabola da dietro (verso il satellite). Poi rifinisci a segnale.`
  };
}

function horizonBlock(horizon, note) {
  switch (horizon?.state) {
    case 'loading':
      return { tone: 'dim', title: 'Controllo dell’orizzonte…', detail: 'Sto leggendo il terreno nella direzione del satellite.' };
    case 'done':
      break;
    default:
      return null;
  }
  if (horizon.error || horizon.status === 'unknown') {
    return {
      tone: 'dim',
      title: 'Orizzonte non verificato',
      detail: horizon.error ? `Non sono riuscito a leggere il terreno: ${horizon.error}.` : 'Il profilo del terreno non è sufficiente.',
      retry: Boolean(horizon.error)
    };
  }
  const where = `a circa ${fmt(horizon.horizonDistanceKm * 1000)} m`;
  const caveat = 'Il rilievo vede colline e montagne, non alberi e palazzi vicini: controlla a vista.';
  switch (horizon.status) {
    case 'clear':
      return { tone: 'good', title: 'Orizzonte libero', detail: `Verso il satellite non ci sono rilievi: il punto più alto sta a ${fmt(Math.max(0, horizon.horizonDeg), 1)}° sull’orizzonte, ${fmt(horizon.clearanceDeg, 1)}° sotto il satellite. ${caveat}`, note };
    case 'marginal':
      return { tone: 'warn', title: 'Orizzonte al limite', detail: `Il rilievo ${where} arriva a ${fmt(horizon.horizonDeg, 1)}° e il satellite è solo ${fmt(horizon.clearanceDeg, 1)}° sopra. Un punto più alto o più spostato è più sicuro. ${caveat}`, note };
    default:
      return { tone: 'bad', title: 'Rilievo davanti al satellite', detail: `Il terreno ${where} arriva a ${fmt(horizon.horizonDeg, 1)}° sull’orizzonte, sopra il satellite (di circa ${fmt(horizon.obstructionM)} m). Prova un punto più alto o più aperto.`, note };
  }
}

export function renderSatelliteAdvice(element, { sat, hasPosition = false, onRetry = null }) {
  if (!sat) {
    element.innerHTML = `<p class="pick-empty">${escapeHtml(
      hasPosition ? 'Calcolo il puntamento…' : 'Appena il GPS ha una posizione precisa ti dico dove puntare la parabola verso Hot Bird 13°E (Tivùsat).'
    )}</p>`;
    return;
  }

  const { pointing: p, satellite, horizon } = sat;
  const skew = skewText(p.skewDeg);
  const note = horizon?.simulated ? 'Terreno simulato: risultato dimostrativo, non reale.' : '';
  const block = horizonBlock(horizon, note);
  const low = p.elevationDeg < 10;

  element.innerHTML = `
    <div class="pick-head">
      <div class="pick-id">
        <h2 class="pick-title">${escapeHtml(satellite.name)}</h2>
        <p class="pick-sub">${escapeHtml(satellite.operator)}, satellite geostazionario a ${fmt(satellite.longitudeDeg)}° est</p>
      </div>
    </div>
    <dl class="sat-grid">
      <div><dt>Azimut</dt><dd>${fmt(p.azimuthDeg, 1)}°</dd><span class="sat-sub">${escapeHtml(cardinalDirection(p.azimuthDeg))}</span></div>
      <div><dt>Elevazione</dt><dd>${fmt(p.elevationDeg, 1)}°</dd><span class="sat-sub">sull’orizzonte</span></div>
      <div><dt>Inclinazione LNB</dt><dd>${escapeHtml(skew.value)}</dd><span class="sat-sub">skew</span></div>
    </dl>
    <p class="pick-how">${escapeHtml(skew.hint)} Regola l’elevazione sulla scala della staffa della parabola${low ? '. Il satellite è basso: serve un orizzonte molto libero' : ''}.</p>
    ${
      block
        ? `<div class="los los-${block.tone}">
             <span class="los-dot" aria-hidden="true"></span>
             <div>
               <p class="los-title">${escapeHtml(block.title)}</p>
               <p class="los-detail">${escapeHtml(block.detail)}</p>
               ${block.note ? `<p class="los-note">${escapeHtml(block.note)}</p>` : ''}
               ${block.retry && onRetry ? '<button type="button" class="btn-ghost los-retry" data-retry-sat>Riprova</button>' : ''}
             </div>
           </div>`
        : ''
    }
  `;
  element.querySelector('[data-retry-sat]')?.addEventListener('click', () => onRetry?.());
}
