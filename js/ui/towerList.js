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
  const vis = t.visibility && VIS_LABEL[t.visibility.status];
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
  { radiusKm = null, hasPosition = false, ranking = null, sortMode = 'visibility', pending = false, onSortChange = null } = {}
) {
  lastArgs = { towers, selectedId, onSelect, radiusKm, hasPosition, ranking, sortMode, pending, onSortChange };
  const container = $('towers-list');
  $('towers-title').textContent = radiusKm ? `Impianti entro ${radiusKm} km` : 'Impianti vicini';
  $('tower-count').textContent = towers.length === 1 ? '1 impianto' : `${towers.length} impianti`;

  renderSortControls({ ranking, sortMode, pending, hasTowers: towers.length > 0, onSortChange });

  if (!bound) {
    container.addEventListener('click', (event) => {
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

  if (towers.length === 0) {
    container.innerHTML = `<p class="empty">${
      hasPosition
        ? `Nessun impianto entro ${radiusKm ?? 50} km dalla tua posizione.`
        : 'Gli impianti compariranno quando il GPS avrà una posizione precisa.'
    }</p>`;
    return;
  }

  // Se l'impianto scelto è oltre i primi, la lista resta aperta: non deve sparire dalla vista.
  const selectedIndex = towers.findIndex((t) => t.id === selectedId);
  const showAll = expanded || selectedIndex >= INITIAL_VISIBLE || towers.length <= INITIAL_VISIBLE + 1;
  const visible = showAll ? towers : towers.slice(0, INITIAL_VISIBLE);
  const hidden = towers.length - visible.length;

  // "Consigliato": il primo dell'elenco ordinato per visuale, solo se la visuale non è ostacolata.
  const first = towers[0];
  const recommendedId =
    ranking?.mode === 'visibility' && first && ['clear', 'marginal'].includes(first.visibility?.status) ? first.id : null;

  container.innerHTML =
    visible.map((t) => itemHtml(t, selectedId, recommendedId)).join('') +
    (hidden > 0
      ? `<button type="button" class="list-more" data-more>Mostra altri ${hidden}</button>`
      : expanded && towers.length > INITIAL_VISIBLE + 1
        ? `<button type="button" class="list-more" data-more>Mostra meno</button>`
        : '');
}

/* ---------- Scelta dell'ordinamento e nota sullo stato del calcolo ---------- */

let sortBound = false;

function rankingNote({ ranking, sortMode, pending }) {
  if (pending) return 'Controllo la visuale libera verso ogni impianto…';
  if (ranking?.error) return `Visuale non verificabile (${ranking.error}): ordino solo per vicinanza.`;
  if (!ranking?.visibilityComputed) return '';
  const base =
    sortMode === 'visibility'
      ? 'Prima la visuale migliore, a parità il più vicino.'
      : 'Ordinati per distanza; la visuale è indicata su ogni impianto.';
  return ranking.simulated ? `${base} Terreno simulato: valori dimostrativi.` : base;
}

function renderSortControls({ ranking, sortMode, pending, hasTowers, onSortChange }) {
  const box = $('sort-control');
  const note = $('ranking-note');
  box.classList.toggle('hidden', !hasTowers);
  note.classList.toggle('hidden', !hasTowers);
  note.textContent = rankingNote({ ranking, sortMode, pending });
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
    sortBound = true;
  }
}
