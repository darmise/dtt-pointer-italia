// Formattazione dei testi mostrati in interfaccia. Nessuna funzione qui produce HTML:
// chi usa i risultati in innerHTML deve passarli da escapeHtml().

const LOWER_WORDS = new Set([
  'di', 'del', 'dello', 'della', 'dei', 'degli', 'delle', 'da', 'dal', 'dalla', 'dai', 'dalle',
  'de', 'la', 'lo', 'le', 'il', 'in', 'e', 'al', 'alla', 'allo', 'ai', 'sul', 'sulla', 'su', 'a', 'con'
]);
const ACRONYMS = new Set(['RAI', 'TV', 'FM', 'ERP', 'DVB', 'SFN', 'MUX', 'TIM', 'SRL', 'SPA', 'SS', 'SP']);

/** "S.MAURO FORTE" -> "S. Mauro Forte"; "C.DA INFORCATA" -> "C. da Inforcata". */
export function titleCase(text) {
  const spaced = String(text ?? '')
    .replace(/\.(?=[A-Za-zÀ-ÿ])/g, '. ')
    .replace(/\s+/g, ' ')
    .trim();
  let first = true;
  return spaced
    .split(/(\s+|[-/'’]+)/)
    .map((token) => {
      if (!token || /^(\s+|[-/'’]+)$/.test(token)) return token;
      const upper = token.toUpperCase();
      const lower = token.toLowerCase();
      let out;
      if (LOWER_WORDS.has(lower)) {
        out = first ? lower.charAt(0).toUpperCase() + lower.slice(1) : lower;
      } else if (/\d/.test(token) || ACRONYMS.has(upper) || (/^[A-Za-z]{1,2}\.?$/.test(token) && token.length <= 2)) {
        out = upper; // sigle e codici con numeri (DL15, MR, S.)
      } else {
        out = lower.charAt(0).toUpperCase() + lower.slice(1);
      }
      first = false;
      return out;
    })
    .join('');
}

/**
 * I nomi AGCOM sono del tipo "MATERA CASA STAFFIERI - CASA STAFFIERI - MATERA (MT)".
 * Restituisce un titolo breve e una riga con comune e provincia.
 */
export function parseTowerName(raw) {
  let text = String(raw ?? '').trim();
  let province = '';
  const match = text.match(/\s*\(([A-Za-z]{2})\)\s*$/);
  if (match) {
    province = match[1].toUpperCase();
    text = text.slice(0, match.index);
  }
  const parts = text.split(/\s+-\s+/).map((p) => p.trim()).filter(Boolean);
  const title = titleCase(parts[0] || 'Impianto');
  const same = (a, b) => a.toLowerCase() === b.toLowerCase();

  let place = parts.length > 1 ? titleCase(parts[parts.length - 1]) : '';
  if (place && same(place, title)) {
    place = parts.length > 2 ? titleCase(parts[1]) : '';
    if (place && same(place, title)) place = '';
  }
  const subtitle = place ? (province ? `${place}, ${province}` : place) : province ? `Provincia di ${province}` : '';
  return { title, subtitle };
}

/** "RAI - RADIOTELEVISIONE ITALIANA S.P.A." -> "RAI"; "RAI WAY S.P.A." -> "RAI Way". */
export function shortOperator(raw) {
  const first = String(raw ?? '').split(/\s+-\s+/)[0];
  const cleaned = first.replace(/\b(S\.?\s?P\.?\s?A\.?|S\.?\s?R\.?\s?L\.?|S\.?\s?C\.?\s?P\.?\s?A\.?)\s*$/i, '').trim();
  const words = (cleaned || first).split(/\s+/);
  return words.map(titleCase).join(' ') || 'Operatore non indicato';
}

const KM = new Intl.NumberFormat('it-IT', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const KM_LONG = new Intl.NumberFormat('it-IT', { maximumFractionDigits: 0 });

export function formatKm(km) {
  return km >= 100 ? KM_LONG.format(km) : KM.format(km);
}

/** Indice 0-100 -> 1..4 tacche. */
export function signalBars(score) {
  if (!Number.isFinite(score)) return 0;
  return Math.max(1, Math.min(4, Math.ceil(score / 25)));
}

export function signalMeterHtml(score) {
  const bars = signalBars(score);
  const cells = [1, 2, 3, 4].map((n) => `<i${n <= bars ? ' class="on"' : ''}></i>`).join('');
  const label = Number.isFinite(score) ? `Segnale stimato ${score} su 100` : 'Segnale non stimabile';
  return `<span class="meter" role="img" aria-label="${label}" title="${label}">${cells}</span>`;
}
