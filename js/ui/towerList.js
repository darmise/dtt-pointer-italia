import { $, escapeHtml } from './dom.js';
import { formatKm, parseTowerName, signalMeterHtml } from './format.js';

const INITIAL_VISIBLE = 6;
const MAX_CHIPS = 6;

let bound = false;
let expanded = false;
let lastArgs = null;

function chipsHtml(t) {
  if (t.channels?.length) {
    const numbers = [...new Set(t.channels.map((c) => c.channel).filter(Boolean))];
    if (numbers.length) {
      const shown = numbers.slice(0, MAX_CHIPS).map((n) => `<span class="chip">${escapeHtml(n)}</span>`);
      const rest = numbers.length - MAX_CHIPS;
      return `<span class="chips" aria-label="Canali ${escapeHtml(numbers.join(', '))}">${shown.join('')}${
        rest > 0 ? `<span class="chip chip-more">+${rest}</span>` : ''
      }</span>`;
    }
    return `<span class="tower-sub">${t.channels.length} canali</span>`;
  }
  return t.mux.length ? `<span class="tower-sub">${escapeHtml(t.mux.join(', '))}</span>` : '';
}

const VIS_LABEL = {
  clear: ['good', 'Visuale libera'],
  marginal: ['warn', 'Visuale al limite'],
  obstructed: ['bad', 'Ostacolo sul percorso'],
  unknown: ['dim', 'Visuale non valutabile']
};

function flagsHtml(t, recommended) {
  const vis = t.visibility && (t.visibility.error ? ['dim', 'Visuale non verificata'] : VIS_LABEL[t.visibility.status]);
  if (!vis && !recommended) return '';
  const [tone, label] = vis ?? [];
  const obstruction =
    t.visibility?.status === 'obstructed' && t.visibility.obstructionM > 0 ? ` (${t.visibility.obstructionM} m)` : '';
  return `<span class="tower-flags">
    ${recommended ? '<span class="flag flag-rec">Consigliato</span>' : ''}
    ${vis ? `<span class="flag flag-${tone}"><i aria-hidden="true"></i>${escapeHtml(label + obstruction)}</span>` : ''}
  </span>`;
}

function itemHtml(t, selectedId, recommendedId) {
  const active = t.id === selectedId;
  const { title, subtitle } = parseTowerName(t.name);
  return `
    <button type="button" data-tower-id="${escapeHtml(t.id)}" aria-pressed="${active}"
            class="tower${active ? ' is-active' : ''}">
      <span class="tower-dist"><b>${formatKm(t.distanceKm)}</b><small>km</small></span>
      <span class="tower-main">
        <span class="tower-name">${escapeHtml(title)}</span>
        ${subtitle ? `<span class="tower-sub">${escapeHtml(subtitle)}</span>` : ''}
        ${flagsHtml(t, t.id === recommendedId)}
        ${chipsHtml(t)}
      </span>
      <span class="tower-side">
        <svg class="bearing" viewBox="-12 -12 24 24" aria-hidden="true" focusable="false"
             style="transform: rotate(${Math.round(t.azimuth)}deg)">
          <circle r="10.5"/><path d="M0 -7 L4 3 L0 1 L-4 3 Z"/>
        </svg>
        <span class="tower-az">${Math.round(t.azimuth)}°</span>
        ${signalMeterHtml(t.score)}
      </span>
    </button>`;
}

/** Lista impianti entro `radiusKm`. La delega eventi evita di rilegare i listener a ogni render. */
export function renderTowerList(
  towers,
  selectedId,
  onSelect,
  {
    radiusKm = null,
    hasPosition = false,
    ranking = null,
    sortMode = 'signal',
    pending = false,
    onSortChange = null,
    waitingFor = null, // 'city' | 'data' | null: cosa manca prima di poter mostrare gli impianti
    hiddenObstructed = 0, // impianti entro il raggio nascosti perché con visuale ostacolata
    showObstructed = false,
    allObstructed = false, // tutti ostacolati: si mostrano comunque
    onToggleObstructed = null,
    minBars = 1, // tacche minime scelte dall'utente
    belowMinBars = 0, // impianti entro il raggio nascosti perché con meno tacche
    onLowerMinBars = null,
    onRetryVisibility = null
  } = {}
) {
  lastArgs = {
    towers, selectedId, onSelect, radiusKm, hasPosition, ranking, sortMode, pending, onSortChange,
    waitingFor, hiddenObstructed, showObstructed, allObstructed, onToggleObstructed, minBars, belowMinBars, onLowerMinBars
  };
  const container = $('towers-list');
  $('towers-title').textContent = radiusKm ? `Impianti entro ${radiusKm} km` : 'Impianti vicini';
  $('tower-count').textContent = towers.length === 1 ? '1 impianto' : `${towers.length} impianti`;

  renderSortControls({ ranking, sortMode, pending, hasTowers: towers.length > 0, onSortChange, radiusKm, onRetryVisibility });

  if (!bound) {
    container.addEventListener('click', (event) => {
      if (event.target.closest('[data-lower-bars]')) {
        lastArgs.onLowerMinBars?.();
        return;
      }
      if (event.target.closest('[data-toggle-obstructed]')) {
        lastArgs.onToggleObstructed?.();
        return;
      }
      if (event.target.closest('[data-more]')) {
        expanded = !expanded;
        const a = lastArgs;
        renderTowerList(a.towers, a.selectedId, a.onSelect, a);
        return;
      }
      const item = event.target.closest('[data-tower-id]');
      if (item) lastArgs.onSelect(item.dataset.towerId);
    });
    bound = true;
  }

  const toggle = barsNoteHtml({ minBars, belowMinBars }) + obstructedNoteHtml({ hiddenObstructed, showObstructed, allObstructed });

  if (towers.length === 0) {
    const message =
      waitingFor === 'city'
        ? 'Scegli la città di riferimento: carico gli impianti della tua zona.'
        : waitingFor === 'data'
          ? 'Carico gli impianti della tua zona…'
          : hasPosition
            ? belowMinBars > 0
              ? `Nessun impianto entro ${radiusKm ?? 50} km con almeno ${minBars} tacche.`
              : `Nessun impianto entro ${radiusKm ?? 50} km dalla tua posizione.`
            : 'Gli impianti compariranno quando il GPS avrà una posizione precisa.';
    container.innerHTML = `<p class="empty">${message}</p>${toggle}`;
    return;
  }

  // Se l'impianto scelto è oltre i primi, la lista resta aperta: non deve sparire dalla vista.
  const selectedIndex = towers.findIndex((t) => t.id === selectedId);
  const showAll = expanded || selectedIndex >= INITIAL_VISIBLE || towers.length <= INITIAL_VISIBLE + 1;
  const visible = showAll ? towers : towers.slice(0, INITIAL_VISIBLE);
  const hidden = towers.length - visible.length;

  // "Consigliato": il primo dell'elenco ordinato per segnale e visuale, solo se la visuale non è ostacolata.
  const first = towers[0];
  const recommendedId =
    ranking?.mode === 'signal' && first && ['clear', 'marginal'].includes(first.visibility?.status) ? first.id : null;

  container.innerHTML =
    visible.map((t) => itemHtml(t, selectedId, recommendedId)).join('') +
    (hidden > 0
      ? `<button type="button" class="list-more" data-more>Mostra altri ${hidden}</button>`
      : expanded && towers.length > INITIAL_VISIBLE + 1
        ? `<button type="button" class="list-more" data-more>Mostra meno</button>`
        : '') +
    toggle;
}

/** Nota sul filtro del segnale: quanti impianti entro il raggio hanno meno tacche del minimo scelto. */
function barsNoteHtml({ minBars, belowMinBars }) {
  if (!(belowMinBars > 0) || minBars <= 1) return '';
  const count = belowMinBars === 1 ? '1 impianto nascosto' : `${belowMinBars} impianti nascosti`;
  return `<p class="list-hidden-note">${count} perché con meno di ${minBars} tacche di segnale.
    <button type="button" class="btn-ghost" data-lower-bars>Mostra tutti</button></p>`;
}

/** Nota sul filtro di visibilità: quanti impianti sono nascosti e il pulsante per vederli. */
function obstructedNoteHtml({ hiddenObstructed, showObstructed, allObstructed }) {
  if (allObstructed) {
    return `<p class="list-hidden-note">Nessun impianto ha la visuale libera: li mostro tutti, con l'ostacolo indicato.</p>`;
  }
  if (showObstructed) {
    return `<p class="list-hidden-note">Sono inclusi anche gli impianti con visuale ostacolata.
      <button type="button" class="btn-ghost" data-toggle-obstructed>Nascondili</button></p>`;
  }
  if (hiddenObstructed > 0) {
    return `<p class="list-hidden-note">${hiddenObstructed === 1 ? '1 impianto nascosto' : `${hiddenObstructed} impianti nascosti`}
      perché con un ostacolo sul percorso.
      <button type="button" class="btn-ghost" data-toggle-obstructed>Mostra</button></p>`;
  }
  return '';
}

/* ---------- Scelta dell'ordinamento e nota sullo stato del calcolo ---------- */

let sortBound = false;
let retryVisibility = null;

function rankingNote({ ranking, sortMode, pending, radiusKm }) {
  const r = radiusKm ?? 50;
  if (pending) return 'Controllo la visuale libera verso ogni impianto…';
  if (ranking?.error) {
    return `Visuale non verificabile (${ranking.error}): ordino ${sortMode === 'signal' ? 'per segnale e distanza' : 'per distanza'}.`;
  }
  if (!ranking?.visibilityComputed) return '';
  if (ranking.failed > 0) {
    const n = ranking.failed === 1 ? '1 impianto' : `${ranking.failed} impianti`;
    return `Visuale non verificata per ${n}: ${ranking.failedReason}.`;
  }
  const base =
    sortMode === 'signal'
      ? `Entro ${r} km, senza ostacoli sul percorso: prima il segnale più forte (le tacche), poi la visuale, a parità il più vicino.`
      : `Entro ${r} km, senza ostacoli sul percorso, ordinati per distanza.`;
  return ranking.simulated ? `${base} Terreno simulato: valori dimostrativi.` : base;
}

function renderSortControls({ ranking, sortMode, pending, hasTowers, onSortChange, radiusKm, onRetryVisibility }) {
  const box = $('sort-control');
  const note = $('ranking-note');
  box.classList.toggle('hidden', !hasTowers);
  note.classList.toggle('hidden', !hasTowers);
  note.textContent = rankingNote({ ranking, sortMode, pending, radiusKm });
  retryVisibility = onRetryVisibility;
  if ((ranking?.failed > 0 || ranking?.error) && !pending && onRetryVisibility) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn-ghost los-retry';
    button.dataset.retryVisibility = '';
    button.textContent = 'Riprova';
    note.append(' ', button);
  }
  note.classList.toggle('is-pending', Boolean(pending));

  for (const button of box.querySelectorAll('[data-sort]')) {
    const on = button.dataset.sort === sortMode;
    button.setAttribute('aria-pressed', String(on));
    button.classList.toggle('is-on', on);
  }
  if (!sortBound) {
    box.addEventListener('click', (event) => {
      const button = event.target.closest('[data-sort]');
      if (button) lastArgs.onSortChange?.(button.dataset.sort);
    });
    note.addEventListener('click', (event) => {
      if (event.target.closest('[data-retry-visibility]')) retryVisibility?.();
    });
    sortBound = true;
  }
}
