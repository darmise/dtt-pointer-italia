# DTT Pointer Italia

Web app (PWA) per puntare l'antenna del digitale terrestre **o la parabola satellitare Tivùsat** (Hot Bird 13°E).
All'avvio si sceglie la modalità; per il digitale terrestre chiede il comune di riferimento, usa GPS e bussola
del telefono, elenca gli impianti entro la distanza massima scelta (50 km all'inizio, anche di regioni diverse) e li
ordina per **segnale** (le tacche), poi per **visuale libera** e infine per **distanza**. Per ogni impianto mostra canali, mux, frequenze, potenza e polarizzazione.

Il sito è **statico**: nessun server, nessun backend. Gira su GitHub Pages. Tutto il calcolo
(distanze, azimut, stima del segnale, verifica degli ostacoli) avviene nel browser. La posizione non viene salvata; per la verifica della visuale le coordinate dei punti lungo il percorso vengono richieste a Open-Meteo.

## Struttura

```
index.html            pagina unica
manifest.json, sw.js  app installabile e funzionamento offline
css/, icons/, js/     interfaccia e logica (moduli JavaScript, nessuna compilazione)
data/<Regione>.json   un dataset per regione, 20 in totale (vedi sotto)
tests/index.html      test della logica, da aprire nel browser
.nojekyll             dice a GitHub Pages di pubblicare i file così come sono
```

## Pubblicare su GitHub Pages

1. Crea un repository su GitHub e carica **il contenuto di questa cartella** nella radice (`index.html` deve stare in cima).
2. Metti nella cartella `data/` i 20 file regionali (vedi *File regionali*). Il progetto include solo `Basilicata.json`, con i soli impianti della provincia di Matera, come esempio.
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

## Modalità satellite (Hot Bird 13°E, Tivùsat)

La prima schermata chiede se usare il **digitale terrestre** o il **satellite**. La scelta si ricorda (`localStorage`, chiave
`dtt.mode`) e si cambia in qualsiasi momento dal selettore in alto ("Digitale terrestre | Satellite"). Con `?mode=sat` o `?mode=dtt` nell'indirizzo la schermata iniziale si salta.

In modalità satellite non servono città, file regionali né elenco impianti: l'app usa solo la posizione e calcola
- **azimut** e **elevazione** verso Hot Bird 13°E (la bussola punta all'azimut, la mappa mostra la linea di puntamento);
- **inclinazione dell'LNB** (skew). Il segno è positivo in senso orario guardando la parabola da dietro, verso il satellite. Il valore segue la formula geometrica e va usato come punto di partenza: sul posto si rifinisce guardando il segnale;
- **orizzonte**: il terreno nella direzione del satellite, ogni 100 m fino a 4 km, con le quote di Open-Meteo. Se un rilievo sta più in alto del satellite lo segnala, con 3° di margine per il "al limite".

Limiti: le quote hanno celle di circa 90 m, quindi vedono colline e montagne ma non gli alberi e i palazzi a pochi metri, che a 30-50° di elevazione sono i veri ostacoli. Il controllo non li sostituisce: guarda sempre a vista. Il calcolo usa una Terra sferica, con errori di qualche decimo di grado.

## Posizione a mano

Il pulsante GPS in alto a destra (ad esempio "GPS ±10 m") apre e chiude il pannello **Posizione**. Serve quando il GPS non c'è o è impreciso (tipico da computer):
si scrivono le coordinate (`40.667, 16.604`, anche con la virgola decimale) oppure si sceglie un punto sulla mappa. Il pannello mostra da dove arriva la posizione
attuale e le sue coordinate, e "Torna al GPS" riporta al rilevamento automatico. Si apre da solo (una volta) se il permesso è negato, la pagina non è in HTTPS
o il GPS resta impreciso. Per provare la bussola da computer si può simulare la direzione con `?heading=120` nell'indirizzo.

## Permesso della posizione

All'apertura l'app chiede subito il GPS, senza aspettare il download dei dati. Se il browser non mostra la richiesta (accade su alcuni telefoni senza un tocco dell'utente), compare la scheda **Consenti la posizione** con un pulsante; se il permesso è negato, la scheda spiega come riattivarlo.

## File regionali

L'app non scarica un unico dataset: ogni regione ha il suo file, **denominato come la regione**, nella cartella `data/`.

- **Nomi accettati:** `Basilicata.json`, `basilicata.json`, `Emilia-Romagna.json`, `emilia-romagna.json`, `Friuli-Venezia-Giulia.json`, `Valle d'Aosta.json`, `Valle-d-Aosta.json`, `Trentino-Alto-Adige.json`... L'app prova più varianti (maiuscole, trattini, underscore, spazi, apostrofo) e ricorda quella che funziona. **GitHub Pages distingue maiuscole e minuscole.** Se i tuoi file hanno un altro nome, indicalo in `js/config.js`, per esempio `regionFiles: { 'trentino-alto-adige': 'TrentinoAltoAdige' }`.
- **Identificativi:** `valle-d-aosta, piemonte, lombardia, trentino-alto-adige, veneto, friuli-venezia-giulia, liguria, emilia-romagna, toscana, umbria, marche, lazio, abruzzo, molise, campania, puglia, basilicata, calabria, sicilia, sardegna`.
- **Formato:** lo stesso del dataset precedente: `{ meta, towers: [{ id, name, lat, lon, alt, antennaHeight?, channels: [...] }] }`. Gli id possono ripartire da 1 in ogni file: l'app li rende unici.

## Distanza massima, segnale minimo e ordine dell'elenco

- **Distanza massima:** la scheda "Dove sei?" la chiede (10, 20, 30, 40, 50, 60, 80 o 100 km; all'inizio 50) e si può cambiare in ogni momento sopra l'elenco. La scelta viene ricordata. Con una distanza maggiore l'app scarica anche le regioni che servono. Le opzioni stanno in `js/config.js` (`distanceOptionsKm`).
- **Segnale minimo:** anche questo si sceglie nella scheda "Dove sei?" e sopra l'elenco: "Qualsiasi" (predefinito), 2, 3 o 4 tacche. Gli impianti con meno tacche non compaiono, e una nota dice quanti sono nascosti, con il pulsante "Mostra tutti". Il filtro si applica prima del calcolo della visuale. Le opzioni sono in `js/config.js` (`minBarsOptions`). Se sei in una zona con poco segnale, il minimo alto può lasciare l'elenco vuoto: l'app lo dice.
- **Ordine:** 1) le **tacche di segnale** (da 4 a 1, sono le stesse mostrate in ogni riga: stima dalla potenza ERP e dalla distanza); 2) a parità di tacche, la **visuale** (libera, al limite, non valutabile, ostacolata); 3) a parità, la **distanza minore**. Il pulsante "Solo distanza" lo sostituisce con il solo ordine per distanza.
- **Valutazione della visuale:** si calcola per i 30 migliori candidati secondo questo ordine, non per i 30 più vicini.
- Le tacche sono una stima grezza (non considerano rilievi né il diagramma d'antenna): servono a confrontare gli impianti, non a misurare il segnale.

## Come si scelgono i file da scaricare

1. **Al primo avvio** l'app chiede il comune di riferimento (o, in alternativa, la regione da un elenco) e lo ricorda. "Cambia" nella barra *Zona* lo modifica.
2. Dal comune ricava la **regione** e le **regioni confinanti** che arrivano entro la distanza massima più un margine di 10 km. Scarica solo quei file. La Sardegna non ha confinanti. Le regioni sono approssimate con riquadri, quindi vicino a un confine può essere scaricato un file in più, mai uno in meno.
3. Sugli impianti scaricati si applica il **filtro sulla distanza**: la distanza massima in linea d'aria dalla posizione GPS, scelta dall'utente. Poi il **filtro sul segnale** (tacche minime scelte).
4. Per quelli che rientrano in entrambi si calcola la **visibilità**, che è l'ultimo filtro: gli impianti con un ostacolo sul percorso sono nascosti, con un pulsante *Mostra*. Se tutti sono ostacolati l'app li mostra comunque e lo dice.
5. Se il GPS indica che sei vicino a una regione non ancora scaricata (ti sei spostato lontano dalla città scelta), l'app scarica anche quella.

Se un file manca, l'app lo segnala ("Dati non disponibili per: ...") e usa le altre regioni. Se manca quello della regione scelta, resta nella schermata della scelta con un messaggio.

La ricerca del comune usa il servizio gratuito di geocodifica di [Open-Meteo](https://open-meteo.com/en/docs/geocoding-api) (dati GeoNames), senza chiave: il testo cercato va a quel servizio. Se non risponde, si sceglie la regione dall'elenco.

## Aggiornare i dati

1. Sostituisci i file in `data/` (stesso nome e stessa cartella) e fai il commit. Dal sito web di GitHub si possono caricare file fino a 25 MB ciascuno; per file più grandi usa `git push` da terminale (limite 100 MB).
2. Aspetta che la pubblicazione finisca (scheda *Actions*, di solito 1-2 minuti).
3. Ricarica la pagina. Nel piè di pagina compaiono le regioni caricate con il numero di impianti e la data dei file. Per verificare un file apri direttamente `https://<utente>.github.io/<repository>/data/Basilicata.json`.
4. Se il piè di pagina indica righe scartate, nei file ci sono impianti con coordinate mancanti o fuori dall'Italia.

L'app riverifica i file a ogni apertura (non li riscarica se invariati), quindi un ricarico basta.

## Come funziona

- **Impianti:** i file delle regioni scelte vengono scaricati una volta e tenuti in cache. Ogni impianto riunisce tutti i suoi canali.
- **Raggio:** tutti gli impianti entro la distanza massima scelta, senza limiti di regione. Se non ce ne sono lo dice, senza mostrare impianti più lontani.
- **Visuale libera:** il percorso fra te e ogni impianto della lista si divide in **settori di al massimo 400 m** (le distanze selezionabili arrivano a 100 km). A ogni estremo si legge la quota del terreno da [Open-Meteo](https://open-meteo.com/en/docs/elevation-api) (con [Open-Elevation](https://open-elevation.com/) come ripiego). Poi si controlla se un rilievo interrompe il percorso, tenendo conto di curvatura terrestre (k = 4/3) e prima zona di Fresnel. Il passo è in `js/config.js` (`losSampleSpacingM`). Un percorso di 30 km ha circa 76 punti. Con 400 m una collina più stretta di circa 400 m può non essere vista: per più precisione abbassa il valore, a costo di più richieste. Si valutano i 30 migliori candidati (per segnale, poi distanza). Se il servizio non risponde, l'elenco resta ordinato per segnale e distanza e l'app lo dice.
- **Richieste al servizio delle quote:** Open-Meteo accetta 100 punti per richiesta e, per l'uso gratuito non commerciale, indica 600 chiamate al minuto, 5.000 all'ora e 10.000 al giorno ([condizioni](https://open-meteo.com/en/terms)). Un calcolo completo con 12 impianti vicini fa circa 14 richieste (4 in parallelo). Per contenerle: le quote si raggruppano per **cella di 90 m** (la risoluzione del modello), così punti di percorsi diversi nella stessa cella si chiedono una volta; le quote si **ricordano nel browser** (non cambiano) e riaprendo l'app nello stesso posto non servono nuove richieste; cambiare filtri o ordine non ne fa. Se il limite viene superato l'app mostra "limite di richieste del servizio raggiunto" e usa il ripiego.
- **"Visuale non verificata / non verificabile":** vuol dire che non si è riusciti a leggere il terreno, non che la visuale sia cattiva. L'app mostra il motivo (per esempio "limite di richieste del servizio raggiunto", "tempo scaduto", "rete non raggiungibile") e ha un pulsante **Riprova**, sia nell'elenco sia nella scheda dell'impianto. Le richieste fallite si ritentano da sole una volta; le celle del modello senza dato (mare, zone non coperte) valgono 0 m; se il servizio fallisce solo per alcuni impianti, gli altri restano valutati. I risultati falliti non si memorizzano, quindi al tentativo successivo si riprova davvero. Cause tipiche: limite di richieste del servizio gratuito (vedi sopra), rete assente o lenta, blocco da parte di un'estensione del browser (antitracciamento) o di una rete aziendale verso `api.open-meteo.com`.
- **Limiti:** le quote sono di un modello della **superficie** (Copernicus GLO-90, celle di circa 90 m): comprendono in parte edifici e alberi, ma attenuati sulla scala della cella, quindi un ostacolo piccolo o isolato può non comparire e uno vicino può essere sovrastimato. Un ostacolo entro i primi 500 m viene segnalato come "vicino" (spesso basta alzare l'antenna). L'altezza dell'antenna sul traliccio non è nei dati AGCOM e si assume 40 m; la qualità del segnale è una stima, non una misura. Verifica sempre sul posto.

## Il dataset non si genera qui

Gli strumenti che producono i file regionali (importazione degli export AGCOM `.xls` o CSV) non fanno parte di questo progetto
e si trovano nell'archivio `dtt-pointer-strumenti` (Python). Questo repository contiene solo il risultato.
I dati provengono dal Catasto nazionale delle frequenze AGCOM: controlla le condizioni d'uso prima di ripubblicarli.

## Servizi esterni

| Servizio | Per cosa | Quando manca |
|---|---|---|
| Leaflet (unpkg) e tile di [OpenStreetMap](https://operations.osmfoundation.org/policies/tiles/) (nessuna chiave) | mappa | compare uno schema in scala con te e gli impianti |
| Open-Meteo / Open-Elevation | quote del terreno | ordine per vicinanza, visuale "non verificabile" |
| Open-Meteo (geocodifica) | trovare la regione dal comune | si sceglie la regione dall'elenco |

**Mappa e chiavi API:** l'app non usa nessuna chiave. Le tile sono quelle standard di OpenStreetMap, gratuite per un uso normale ma con regole: attribuzione sempre visibile (c'è), nessun precaricamento di aree né uso offline (non lo facciamo: le tile non vengono messe in cache dall'app). Se il sito avesse molto traffico, OpenStreetMap può bloccare l'accesso: in quel caso conviene un fornitore di tile dedicato (cambia solo l'indirizzo in `js/ui/map.js` e la CSP in `index.html`).

La Content-Security-Policy in `index.html` limita le connessioni a questi soli domini: se ne aggiungi uno, aggiornala.
