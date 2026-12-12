// Scheda "Dove sei?": si sceglie il comune di riferimento (o direttamente la regione). Da questo si ricavano
// la regione e le confinanti i cui file vengono scaricati. Il DOM si costruisce una volta sola e poi si aggiorna sul posto.
import { $ } from './dom.js';
import { REGIONS } from '../core/regions.js';

let built = false;
const refs = {};

function build(handlers) {
  const root = $('city-picker');
  root.innerHTML = `
    <h2 class="gate-title">Dove sei?</h2>
    <p class="gate-text">Scrivi il comune di riferimento: scarico solo gli impianti della sua regione e delle regioni confinanti vicine.</p>
    <form class="city-form" role="search" autocomplete="off">
      <label class="visually-hidden" for="city-input">Comune</label>
      <input id="city-input" class="city-input" type="search" inputmode="search" enterkeyhint="search"
             placeholder="Es. Matera" autocapitalize="words" spellcheck="false" maxlength="60" />
      <button type="submit" class="btn city-submit">Cerca</button>
    </form>
    <p id="city-status" class="city-status" role="status" aria-live="polite"></p>
    <ul id="city-results" class="city-results" hidden></ul>
    <div class="city-region">
      <label for="city-region-select">Oppure scegli direttamente la regione</label>
      <div class="city-region-row">
        <select id="city-region-select" class="city-select">
          <option value="">Scegli…</option>
          ${REGIONS.map((r) => `<option value="${r.id}">${r.name}</option>`).join('')}
        </select>
        <button type="button" id="city-region-go" class="btn-ghost city-region-go">Usa la regione</button>
      </div>
    </div>`;

  refs.root = root;
  refs.form = root.querySelector('form');
  refs.input = root.querySelector('#city-input');
  refs.status = root.querySelector('#city-status');
  refs.results = root.querySelector('#city-results');
  refs.select = root.querySelector('#city-region-select');
  refs.submit = root.querySelector('.city-submit');
  refs.go = root.querySelector('#city-region-go');

  refs.form.addEventListener('submit', (event) => {
    event.preventDefault();
    handlers.onSearch(refs.input.value);
  });
  refs.results.addEventListener('click', (event) => {
    const item = event.target.closest('[data-index]');
    if (item) handlers.onPick(Number(item.dataset.index));
  });
  refs.go.addEventListener('click', () => {
    if (refs.select.value) handlers.onPickRegion(refs.select.value);
    else setStatus('Scegli una regione dall\'elenco.', 'error');
  });
  built = true;
}

function setStatus(text, kind = '') {
  if (!built) return;
  refs.status.textContent = text;
  refs.status.dataset.kind = kind;
}

/** Mostra la scheda. `handlers`: { onSearch(text), onPick(index), onPickRegion(id) }. */
export function showCityPicker(handlers, { focus = true } = {}) {
  if (!built) build(handlers);
  refs.root.hidden = false;
  if (focus) refs.input.focus({ preventScroll: false });
}

export function hideCityPicker() {
  if (built) refs.root.hidden = true;
}

export const setCityStatus = setStatus;

/** Blocca/sblocca i pulsanti mentre si cerca o si scaricano i dati. */
export function setCityBusy(busy) {
  if (!built) return;
  for (const el of [refs.submit, refs.go, refs.input, refs.select]) el.disabled = busy;
  refs.root.setAttribute('aria-busy', String(busy));
}

/** Elenco dei comuni trovati (il tocco su uno lo sceglie). */
export function setCityResults(cities) {
  if (!built) return;
  refs.results.replaceChildren();
  refs.results.hidden = cities.length === 0;
  cities.forEach((city, index) => {
    const li = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'city-result';
    button.dataset.index = String(index);
    const name = document.createElement('b');
    name.textContent = city.name;
    const where = document.createElement('span');
    where.textContent = [city.province, city.region].filter(Boolean).join(' · ');
    button.append(name, where);
    li.append(button);
    refs.results.append(li);
  });
}

/** Barra con la città scelta e il pulsante per cambiarla. */
export function renderCityBar(city, onChange) {
  const bar = $('city-bar');
  if (!city) {
    bar.hidden = true;
    return;
  }
  bar.hidden = false;
  $('city-label').textContent = city.fromRegion ? city.region : `${city.name} · ${city.region}`;
  const button = $('city-change');
  button.onclick = onChange;
}
