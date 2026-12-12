import { cardinalDirection } from '../core/geo.js';
import { escapeHtml } from './dom.js';
import { formatKm, parseTowerName, signalMeterHtml } from './format.js';

const IDLE_TEXT =
  "Appena il GPS ha una posizione precisa trovo gli impianti entro 50 km e ti dico dove puntare l'antenna.";

/** Stato della visuale libera: classe di colore, titolo e dettaglio. */
function losBlock(los) {
  switch (los?.state) {
    case 'loading':
      return { tone: 'dim', title: 'Controllo della visuale…', detail: 'Sto leggendo il profilo del terreno.' };
    case 'error':
      return {
        tone: 'dim',
        title: 'Visuale non verificabile',
        detail: los.message
          ? `Non riesco a leggere l’altitudine del terreno: ${los.message}.`
          : 'I dati di altitudine non sono raggiungibili.',
        retry: true
      };
    case 'done':
      break;
    default:
      return null;
  }

  const note = los.simulated ? 'Terreno simulato: risultato dimostrativo, non reale.' : '';
  switch (los.status) {
    case 'clear':
      return { tone: 'good', title: 'Visuale libera', detail: 'Il terreno non interrompe il percorso verso l’impianto.', note };
    case 'marginal':
      return {
        tone: 'warn',
        title: 'Visuale al limite',
        detail: 'Il percorso sfiora il terreno. Un punto più alto migliora il segnale.',
        note
      };
    case 'obstructed': {
      const where = los.obstacleDistanceKm != null ? ` a circa ${formatKm(los.obstacleDistanceKm)} km` : '';
      return {
        tone: 'bad',
        title: 'Ostacolo sul percorso',
        detail:
          los.obstacleDistanceKm != null && los.obstacleDistanceKm < 0.5
            ? `Il terreno${where} supera la linea di vista di circa ${los.obstructionM} m: è un ostacolo vicino, spesso basta alzare l’antenna o spostarla di qualche metro.`
            : `Il terreno${where} supera la linea di vista di circa ${los.obstructionM} m. Prova un punto più alto o più aperto.`,
        note
      };
    }
    default:
      if (los.error) {
        return { tone: 'dim', title: 'Visuale non verificata', detail: `Non sono riuscito a leggere il terreno lungo il percorso: ${los.error}.`, note, retry: true };
      }
      return { tone: 'dim', title: 'Visuale non valutabile', detail: 'Il profilo del terreno non è sufficiente.', note };
  }
}

/** Ricostruisce sempre l'intero contenuto: niente accodamenti, niente risposte vecchie. */
export function renderAdvice(element, { tower, los, hasPosition = false, radiusKm = 50, onRetry = null }) {
  if (!tower) {
    element.innerHTML = `<p class="pick-empty">${escapeHtml(
      hasPosition ? `Nessun impianto trovato entro ${radiusKm} km dalla tua posizione.` : IDLE_TEXT
    )}</p>`;
    return;
  }

  const { title, subtitle } = parseTowerName(tower.name);
  const side = cardinalDirection(tower.azimuth);
  const block = losBlock(los);
  const polarization = tower.pol
    ? `, con polarizzazione <strong>${escapeHtml(tower.pol)}</strong>`
    : '';

  element.innerHTML = `
    <div class="pick-head">
      <div class="pick-id">
        <h2 class="pick-title">${escapeHtml(title)}</h2>
        ${subtitle ? `<p class="pick-sub">${escapeHtml(subtitle)}</p>` : ''}
      </div>
      <div class="pick-dist">
        <span class="pick-km">${formatKm(tower.distanceKm)}</span><span class="pick-unit">km</span>
        ${signalMeterHtml(tower.score)}
      </div>
    </div>
    <p class="pick-how">Monta l'antenna sul lato <strong>${escapeHtml(side)}</strong>${polarization}.</p>
    ${
      block
        ? `<div class="los los-${block.tone}">
             <span class="los-dot" aria-hidden="true"></span>
             <div>
               <p class="los-title">${escapeHtml(block.title)}</p>
               <p class="los-detail">${escapeHtml(block.detail)}</p>
               ${block.note ? `<p class="los-note">${escapeHtml(block.note)}</p>` : ''}
               ${block.retry && onRetry ? '<button type="button" class="btn-ghost los-retry" data-retry-los>Riprova</button>' : ''}
             </div>
           </div>`
        : ''
    }
  `;
  element.querySelector('[data-retry-los]')?.addEventListener('click', () => onRetry?.());
}
