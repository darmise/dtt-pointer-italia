// Scheda "Consenti la posizione": compare finché non c'è una posizione, con un pulsante che chiede
// il permesso con un tocco (alcuni browser mobili non mostrano la richiesta senza un gesto dell'utente).
import { $ } from './dom.js';

const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

const DENIED_HELP = IOS
  ? 'Su iPhone: Impostazioni → Privacy e sicurezza → Servizi di localizzazione → Safari (o il tuo browser) → "Mentre usi l\'app". Poi ricarica la pagina.'
  : 'Tocca il lucchetto accanto all\'indirizzo → Autorizzazioni → Posizione → Consenti. Poi tocca "Riprova".';

const MODES = {
  ask: {
    title: 'Serve la tua posizione',
    text: 'Per trovare gli impianti entro 50 km e calcolare dove puntare l\'antenna, l\'app usa il GPS del dispositivo. Non viene salvata né inviata a noi: solo per la verifica della visuale libera le coordinate dei punti sul percorso vengono richieste al servizio di quote Open-Meteo.',
    button: 'Consenti la posizione'
  },
  requesting: {
    title: 'Aspetto la tua risposta…',
    text: 'Il browser dovrebbe mostrare la richiesta di accesso alla posizione: scegli "Consenti". Se non compare, tocca di nuovo il pulsante.',
    button: 'Richiedi di nuovo'
  },
  denied: {
    title: 'Posizione bloccata',
    text: DENIED_HELP,
    button: 'Riprova'
  },
  unavailable: {
    title: 'Posizione non disponibile',
    text: 'Il dispositivo non riesce a ottenere il GPS. Controlla che la localizzazione sia attiva e, se sei al chiuso, avvicinati a una finestra.',
    button: 'Riprova'
  },
  unsupported: {
    title: 'Geolocalizzazione non supportata',
    text: 'Questo browser non offre la posizione. Inseriscila a mano.',
    button: null
  },
  insecure: {
    title: 'Pagina non sicura',
    text: 'Il browser blocca il GPS fuori da HTTPS. Apri il sito da un indirizzo https:// (su GitHub Pages lo è sempre).',
    button: null
  }
};

let lastKey = '';

/** `mode` = una chiave di MODES oppure null per nascondere la scheda. */
export function renderLocationGate(mode, { onAllow, onManual }) {
  const el = $('location-gate');
  if (!el) return;
  if (mode === lastKey) return; // niente ricostruzione se non cambia nulla (il pulsante resta attivo)
  lastKey = mode ?? '';

  if (!mode || !MODES[mode]) {
    el.hidden = true;
    el.replaceChildren();
    return;
  }

  const m = MODES[mode];
  el.hidden = false;
  el.dataset.mode = mode;
  el.replaceChildren();

  const title = document.createElement('h2');
  title.className = 'gate-title';
  title.textContent = m.title;
  const text = document.createElement('p');
  text.className = 'gate-text';
  text.textContent = m.text;
  el.append(title, text);

  const actions = document.createElement('div');
  actions.className = 'gate-actions';
  if (m.button) {
    const allow = document.createElement('button');
    allow.type = 'button';
    allow.className = 'btn';
    allow.textContent = m.button;
    allow.addEventListener('click', onAllow);
    actions.append(allow);
  }
  const manual = document.createElement('button');
  manual.type = 'button';
  manual.className = 'btn-ghost gate-manual';
  manual.textContent = 'Inserisci la posizione a mano';
  manual.addEventListener('click', onManual);
  actions.append(manual);
  el.append(actions);
}
