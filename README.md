# DTT Pointer Italia

Web app (PWA) per puntare l'antenna del digitale terrestre. Usa GPS e bussola del telefono, elenca gli
impianti entro 50 km in linea d'aria (di qualunque regione) e li ordina per **visuale libera** e poi per
**vicinanza**. Per ogni impianto mostra canali, mux, frequenze, potenza e polarizzazione.

Il sito è **statico**: nessun server, nessun backend. Gira su GitHub Pages. Tutto il calcolo
(distanze, azimut, stima del segnale, verifica degli ostacoli) avviene nel browser. La posizione non viene salvata; per la verifica della visuale le coordinate dei punti lungo il percorso vengono richieste a Open-Meteo.

## Struttura

```
index.html            pagina unica
manifest.json, sw.js  app installabile e funzionamento offline
css/, icons/, js/     interfaccia e logica (moduli JavaScript, nessuna compilazione)
data/ripetitori-italia.json   dataset degli impianti (vedi sotto)
tests/index.html      test della logica, da aprire nel browser
.nojekyll             dice a GitHub Pages di pubblicare i file così come sono
```

## Pubblicare su GitHub Pages

1. Crea un repository su GitHub e carica **il contenuto di questa cartella** nella radice (`index.html` deve stare in cima).
2. Sostituisci `data/ripetitori-italia.json` con il dataset nazionale.
3. Su GitHub: *Settings → Pages → Build and deploy → Deploy from a branch*, scegli `main` e la cartella `/ (root)`.
4. Dopo un minuto il sito è su `https://<utente>.github.io/<repository>/`. Pages usa sempre HTTPS, quindi GPS e bussola funzionano.

Tutti i percorsi sono relativi, quindi il sito funziona anche in una sottocartella come `/<repository>/`.
Dopo ogni aggiornamento incrementa `VERSION` in `sw.js`, altrimenti i telefoni possono tenere in cache la versione vecchia.

## Provarlo in locale

Serve solo Python (per un server di file statici), non Node:

```
python3 -m http.server 8000
```

Poi apri `http://localhost:8000`. Da computer il GPS è approssimato: per simulare la posizione usa
`/?lat=40.667&lon=16.604&heading=100`. Con `&terrain=simulated` si usa un terreno finto (demo offline).
I test: apri `http://localhost:8000/tests/`.

Il telefono può aprire il sito solo da HTTPS (o `localhost`), quindi per provare i sensori il modo più semplice è pubblicarlo su Pages.

## Permesso della posizione

All'apertura l'app chiede subito il GPS, senza aspettare il download dei dati. Se il browser non mostra la richiesta (accade su alcuni telefoni senza un tocco dell'utente), compare la scheda **Consenti la posizione** con un pulsante; se il permesso è negato, la scheda spiega come riattivarlo.

## Aggiornare il dataset

1. Sostituisci `data/ripetitori-italia.json` (stesso nome e stessa cartella) e fai il commit. Dal sito web di GitHub si possono caricare file fino a 25 MB: per file più grandi usa `git push` da terminale (il limite di GitHub è 100 MB).
2. Aspetta che la pubblicazione finisca (scheda *Actions* del repository, di solito 1-2 minuti).
3. Ricarica la pagina. Nel piè di pagina deve comparire il numero di impianti e la data del file: se sono quelli vecchi, il file sul sito non è cambiato. Controlla aprendo direttamente `https://<utente>.github.io/<repository>/data/ripetitori-italia.json`.
4. Se il piè di pagina indica righe scartate, nel file ci sono impianti con coordinate mancanti o fuori dall'Italia.

L'app riverifica il file a ogni apertura (non lo riscarica se è invariato), quindi un ricarico basta.

## Come funziona

- **Impianti:** `data/ripetitori-italia.json` viene scaricato una volta e tenuto in cache. Il formato è
  `{ meta, towers: [{ id, name, lat, lon, alt, antennaHeight?, channels: [...] }] }`. Ogni impianto riunisce tutti i suoi canali.
- **Raggio:** tutti gli impianti entro 50 km, senza limiti di regione. Se non ce ne sono lo dice, senza mostrare impianti più lontani.
- **Visuale libera:** si scaricano le quote del terreno lungo la linea fra te e l'impianto da
  [Open-Meteo](https://open-meteo.com/en/docs/elevation-api) (con [Open-Elevation](https://open-elevation.com/) come ripiego) e si controlla
  se un rilievo, tenuto conto di curvatura terrestre e zona di Fresnel, interrompe il percorso. Si valutano i 30 impianti più vicini
  con una sola richiesta. Se il servizio non risponde l'elenco resta ordinato per distanza e l'app lo dice.
- **Limiti:** le quote hanno una risoluzione di circa 90 m e non includono edifici e alberi; l'altezza dell'antenna sul traliccio
  non è nei dati AGCOM e si assume 40 m; la qualità del segnale è una stima, non una misura. Verifica sempre sul posto.

## Il dataset non si genera qui

Gli strumenti che producono `ripetitori-italia.json` (importazione degli export AGCOM `.xls` o CSV) non fanno parte di questo progetto
e si trovano nell'archivio `dtt-pointer-strumenti` (Python). Questo repository contiene solo il risultato.
I dati provengono dal Catasto nazionale delle frequenze AGCOM: controlla le condizioni d'uso prima di ripubblicarli.

## Servizi esterni

| Servizio | Per cosa | Quando manca |
|---|---|---|
| Leaflet (unpkg) e tile di [OpenStreetMap](https://operations.osmfoundation.org/policies/tiles/) (nessuna chiave) | mappa | compare uno schema in scala con te e gli impianti |
| Open-Meteo / Open-Elevation | quote del terreno | ordine per vicinanza, visuale "non verificabile" |

**Mappa e chiavi API:** l'app non usa nessuna chiave. Le tile sono quelle standard di OpenStreetMap, gratuite per un uso normale ma con regole: attribuzione sempre visibile (c'è), nessun precaricamento di aree né uso offline (non lo facciamo: le tile non vengono messe in cache dall'app). Se il sito avesse molto traffico, OpenStreetMap può bloccare l'accesso: in quel caso conviene un fornitore di tile dedicato (cambia solo l'indirizzo in `js/ui/map.js` e la CSP in `index.html`). CARTO, usato in precedenza, ora richiede una chiave.

La Content-Security-Policy in `index.html` limita le connessioni a questi soli domini: se ne aggiungi uno, aggiornala.
