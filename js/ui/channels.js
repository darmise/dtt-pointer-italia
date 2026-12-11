import { $, escapeHtml } from './dom.js';
import { shortOperator } from './format.js';

const POL = { H: 'H', V: 'V', 'H+V': 'H+V' };
const POL_TITLE = { H: 'Polarizzazione orizzontale', V: 'Polarizzazione verticale', 'H+V': 'Polarizzazione mista' };
const channelNumber = (c) => (Number.isFinite(Number(c.channel)) && c.channel !== '' ? Number(c.channel) : Infinity);

const erpText = (c) => {
  const parts = [];
  if (Number.isFinite(c.erpH)) parts.push(`H ${c.erpH}`);
  if (Number.isFinite(c.erpV)) parts.push(`V ${c.erpV}`);
  return parts.length ? `${parts.join(' / ')} dBW` : '';
};

/** Raggruppa per operatore, con i canali in ordine crescente. */
function groupByOperator(channels) {
  const groups = new Map();
  for (const c of channels) {
    const name = shortOperator(c.operator);
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(c);
  }
  for (const list of groups.values()) list.sort((a, b) => channelNumber(a) - channelNumber(b));
  return [...groups.entries()].sort((a, b) => channelNumber(a[1][0]) - channelNumber(b[1][0]));
}

function rowHtml(c) {
  const freq = Number.isFinite(c.freqMhz) ? `${c.freqMhz} MHz` : '';
  const facts = [c.standard, freq, erpText(c)].filter(Boolean);
  const pol = c.pol && POL[c.pol] ? `<span class="ch-pol" title="${POL_TITLE[c.pol]}">${POL[c.pol]}</span>` : '';
  return `
    <li class="ch-row">
      <span class="ch-num">${c.channel ? escapeHtml(c.channel) : '?'}</span>
      <span class="ch-main">
        <span class="ch-name">${escapeHtml(c.bouquet || 'Multiplex non indicato')}</span>
        ${facts.length ? `<span class="ch-facts">${facts.map((f) => `<span>${escapeHtml(f)}</span>`).join('')}</span>` : ''}
      </span>
      ${pol}
    </li>`;
}

/** Canali trasmessi dal sito selezionato (se il dataset li contiene). */
export function renderChannels(tower) {
  const section = $('channels-section');
  const channels = tower?.channels ?? [];
  section.classList.toggle('hidden', channels.length === 0);
  if (channels.length === 0) return;

  $('channels-count').textContent = channels.length === 1 ? '1 canale' : `${channels.length} canali`;

  $('channels-list').innerHTML = groupByOperator(channels)
    .map(
      ([operator, list]) => `
      <li class="ch-group">
        <p class="ch-operator">${escapeHtml(operator)}</p>
        <ul class="ch-rows">${list.map(rowHtml).join('')}</ul>
      </li>`
    )
    .join('');
}
