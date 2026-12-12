// Parametri del solo client (sensori e interfaccia).
// Parametri di calcolo (distanze, antenne, propagazione) stanno nel backend: backend/config.py.
export const CONFIG = {
  gps: {
    minMoveMeters: 25, // sotto questa soglia il fix viene ignorato
    goodAccuracyM: 15,
    // La lista impianti si calcola solo con un fix preciso. Se dopo `fallbackAfterMs`
    // la precisione non è raggiunta (es. al chiuso), si usa il fix migliore disponibile.
    requiredAccuracyM: 25,
    fallbackAfterMs: 30000
  },

  compass: {
    // Declinazione magnetica media indicativa per l'Italia (~ +3.5° Est).
    // Varia di qualche grado fra regioni e nel tempo.
    magneticDeclinationDeg: 3.5,
    smoothing: 0.25, // 0..1, più alto = più reattivo
    alignToleranceDeg: 4,
    noDataTimeoutMs: 2500
  },
  // Nomi dei file regionali in data/ quando NON coincidono con il nome della regione
  // (di solito non serve: l'app prova da sola "Basilicata", "basilicata", "friuli-venezia-giulia"...).
  // Esempio: { 'valle-d-aosta': 'VdA', 'trentino-alto-adige': 'TAA' }  ->  data/VdA.json, data/TAA.json
  regionFiles: {},
  // Parametri di calcolo (erano nel backend Python)
  calc: {
    freqMhz: 600, // centro banda UHF DTT (470-694 MHz)
    maxTowerDistanceKm: 50, // distanza massima predefinita: l'utente la sceglie (vedi distanceOptionsKm)
    distanceOptionsKm: [10, 20, 30, 40, 50, 60, 80, 100],
    minBarsOptions: [1, 2, 3, 4], // tacche minime per comparire nell'elenco (1 = tutti)
    // Satellite: l'orizzonte nella direzione della parabola si legge ogni satHorizonStepM metri fino a satHorizonKm.
    satHorizonKm: 4,
    satHorizonStepM: 100,
    satDishHeightM: 5, // altezza della parabola sul terreno (tetto/balcone)
    satMarginDeg: 3, // sotto questo margine sopra l'orizzonte la visuale è "al limite" (apertura di una parabola ~3°)
    losGroupSize: 6, // impianti per richiesta altimetrica: un guasto del servizio colpisce solo il gruppo
    maxVisibilityTowers: 30, // impianti più vicini di cui si calcola la visuale per ordinare l'elenco
    rxAntennaHeightM: 8,
    defaultTxAntennaHeightM: 40,
    kFactor: 4 / 3, // raggio terrestre effettivo
    fresnelFactor: 0.6, // frazione della 1a zona di Fresnel da tenere libera
    // Il percorso utente-impianto si divide in settori di al massimo losSampleSpacingM metri: si legge la quota a ogni
    // estremo di settore. Il modello del terreno ha celle di ~90 m, quindi scendere molto sotto non aggiunge precisione.
    // 400 m = circa 4 celle del modello: una richiesta di quote più leggera, ma colline più strette di ~400 m possono sfuggire.
    // 800 campioni a 400 m coprono fino a ~320 km, più di ogni distanza selezionabile (max 100 km).
    losMinSamples: 12,
    losMaxSamples: 800,
    losSampleSpacingM: 400,
    elevationConcurrency: 4, // richieste altimetriche in parallelo (il servizio gratuito ne accetta 600 al minuto)
    losCacheSize: 512,
    italyBounds: { minLat: 35.4, maxLat: 47.2, minLon: 6.5, maxLon: 18.7 },
    elevationTimeoutMs: 10000
  }
};
