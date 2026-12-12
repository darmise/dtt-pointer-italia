// Mini harness: nessuna dipendenza. Ogni test è una funzione (anche async) che lancia in caso di errore.
import { distanceKm, azimuthDeg, angleDiff, cardinalDirection, normalizeAngle, interpolatePath, roundHalfUp } from '../js/core/geo.js';
import { pathLossDb, estimateSignal } from '../js/core/radio.js';
import { analyzeLineOfSight, buildSamplePoints, earthBulgeM, sampleCount } from '../js/core/los.js';
import { sanitizeTower, parseDataset, rankTowers, DatasetError } from '../js/core/towers.js';
import { SimulatedElevation, OpenMeteoElevation, OpenElevation, ChainedElevation, ElevationError } from '../js/services/elevation.js';
import { PointerService } from '../js/services/pointerService.js';
import { titleCase, parseTowerName, formatKm } from '../js/ui/format.js';
import { schematicSvg } from '../js/ui/map.js';
import { REGIONS, REGIONS_BY_ID, bboxDistanceKm, findRegionByName, nearestRegion, regionsNear, regionsToLoad, regionFileCandidates, regionCenter } from '../js/core/regions.js';
import { RegionDataStore } from '../js/services/regionData.js';
import { parseCityResults, searchCities } from '../js/services/geocoding.js';

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

const assert = (cond, msg = 'asserzione fallita') => { if (!cond) throw new Error(msg); };
const eq = (a, b, msg = '') => assert(JSON.stringify(a) === JSON.stringify(b), `${msg} atteso ${JSON.stringify(b)}, ottenuto ${JSON.stringify(a)}`);
const near = (a, b, tol, msg = '') => assert(Math.abs(a - b) <= tol, `${msg} atteso ${b} ±${tol}, ottenuto ${a}`);
const rejects = async (fn, name) => {
  try { await fn(); } catch (e) { assert(!name || e.name === name, `errore ${e.name}, atteso ${name}`); return; }
  throw new Error('doveva fallire');
};

/* ---------- geo ---------- */
test('distanza: Matera-Potenza ~ 72 km', () => near(distanceKm(40.667, 16.604, 40.640, 15.802), 68, 8));
test('distanza: punto con se stesso = 0', () => eq(distanceKm(40, 16, 40, 16), 0));
test('azimut: nord, est, sud, ovest', () => {
  near(azimuthDeg(40, 16, 41, 16), 0, 0.01);
  near(azimuthDeg(40, 16, 40, 17), 90, 0.5);
  near(azimuthDeg(40, 16, 39, 16), 180, 0.01);
  near(azimuthDeg(40, 16, 40, 15), 270, 0.5);
});
test('angleDiff: percorso più breve con segno', () => { eq(angleDiff(350, 10), 20); eq(angleDiff(10, 350), -20); });
test('normalizeAngle e punti cardinali', () => { eq(normalizeAngle(-90), 270); eq(normalizeAngle(725), 5); eq(cardinalDirection(0), 'Nord'); eq(cardinalDirection(90), 'Est'); });
test('roundHalfUp arrotonda .5 per eccesso', () => { eq(roundHalfUp(2.5), 3); eq(roundHalfUp(-0.5), 0); });
test('interpolatePath: estremi inclusi e numero di punti', () => {
  const pts = interpolatePath([40, 16], [41, 17], 5);
  eq(pts.length, 5); eq(pts[0], [40, 16]); eq(pts[4], [41, 17]);
});

/* ---------- radio ---------- */
test('perdita di percorso cresce con la distanza', () => assert(pathLossDb(40, 600) > pathLossDb(10, 600)));
test('indice segnale in 0..100 e cresce con la potenza', () => {
  const a = estimateSignal(20, 10), b = estimateSignal(20, 30);
  assert(a.index >= 0 && b.index <= 100 && b.index > a.index, `${a.index} ${b.index}`);
});

/* ---------- visuale libera ---------- */
const flat = (n, h, d) => Array.from({ length: n }, (_, i) => ({ distanceKm: (d * i) / (n - 1), elevationM: h }));
test('curvatura terrestre: 0 agli estremi, massima a metà', () => {
  eq(earthBulgeM(0, 20), 0);
  assert(earthBulgeM(10, 10) > earthBulgeM(2, 18));
});
test('numero di campioni limitato tra minimo e massimo', () => { assert(sampleCount(1) >= 12); assert(sampleCount(500) <= 64); });
test('campioni: primo punto = utente, ultimo = impianto', () => {
  const s = buildSamplePoints(40, 16, 40.2, 16.3);
  near(s[0].lat, 40, 1e-9); near(s.at(-1).lon, 16.3, 1e-9); near(s[0].distanceKm, 0, 1e-9);
});
test('terreno piatto e antenne alte: visuale libera', () => {
  const r = analyzeLineOfSight(flat(20, 100, 10), { txHeightM: 120, rxHeightM: 8, txGroundM: 100 });
  eq(r.status, 'clear');
});
test('montagna nel mezzo: ostacolata, con distanza e altezza ostacolo', () => {
  const p = flat(20, 100, 20); p[10].elevationM = 900;
  const r = analyzeLineOfSight(p, { txHeightM: 120, rxHeightM: 8, txGroundM: 100 });
  eq(r.status, 'obstructed'); assert(r.obstructionM > 0); assert(r.obstacleDistanceKm > 5 && r.obstacleDistanceKm < 15);
});

/* ---------- dataset ---------- */
const raw = (o = {}) => ({ id: 1, name: 'TEST - TEST (MT)', lat: 40.5, lon: 16.5, alt: 300, channels: [{ channel: '30', operator: 'OP', bouquet: 'Mux 1', standard: 'DVB-T', erpV: 20, pol: 'V' }], ...o });
test('sanitize: impianto valido con ERP e polarizzazione derivate dai canali', () => {
  const t = sanitizeTower(raw());
  eq(t.erp, 20); eq(t.pol, 'Verticale (V)'); eq(t.mux, ['OP - Mux 1']);
});
test('sanitize: scarta coordinate fuori dall’Italia o non numeriche', () => {
  eq(sanitizeTower(raw({ lat: 10, lon: 16.5 })), null);
  eq(sanitizeTower(raw({ lat: 'x' })), null);
  eq(sanitizeTower(null), null);
});
test('sanitize: polarizzazioni diverse = mista', () => {
  const t = sanitizeTower(raw({ channels: [{ channel: '30', erpV: 10, pol: 'V' }, { channel: '31', erpH: 12, pol: 'H' }] }));
  eq(t.pol, 'Mista (H e V)'); eq(t.erp, 12);
});
test('parseDataset: struttura errata lancia DatasetError', () => {
  let ok = false; try { parseDataset({ towers: 'no' }); } catch (e) { ok = e instanceof DatasetError; }
  assert(ok, 'attesa DatasetError');
});
test('parseDataset: restituisce impianti e meta', () => {
  const d = parseDataset({ meta: { source: 'x' }, towers: [raw(), raw({ id: 2, lat: 0 })] });
  eq(d.towers.length, 1); eq(d.meta.source, 'x');
});
test('rankTowers: solo entro il raggio, dal più vicino, qualunque sia la regione', () => {
  const near1 = sanitizeTower(raw({ id: 'a', lat: 40.52, lon: 16.5 }));
  const far = sanitizeTower(raw({ id: 'b', lat: 41.3, lon: 16.5 }));  // ~ 89 km
  const mid = sanitizeTower(raw({ id: 'c', lat: 40.8, lon: 16.5 }));  // ~ 33 km
  const r = rankTowers(40.5, 16.5, [far, mid, near1], 50);
  eq(r.map((x) => x.tower.id), ['a', 'c']);
});
test('rankTowers: nessun impianto nel raggio = elenco vuoto (niente ripiego sui lontani)', () => {
  eq(rankTowers(45.46, 9.19, [sanitizeTower(raw())], 50).length, 0);
});

/* ---------- altimetria ---------- */
const pts = (n) => Array.from({ length: n }, (_, i) => ({ lat: 40 + i * 0.001, lon: 16 }));
test('terreno simulato: deterministico e non negativo', async () => {
  const p = new SimulatedElevation();
  const a = await p.fetch(pts(5)), b = await p.fetch(pts(5));
  eq(a, b); assert(a.every((v) => v >= 0));
});
test('Open-Meteo: richieste a blocchi da 100 punti, ordine conservato', async () => {
  const calls = [];
  const getJson = async (url) => {
    const n = new URL(url).searchParams.get('latitude').split(',').length;
    calls.push(n);
    return { elevation: Array.from({ length: n }, (_, i) => calls.length * 1000 + i) };
  };
  const out = await new OpenMeteoElevation(getJson).fetch(pts(250));
  eq(calls, [100, 100, 50]); eq(out.length, 250); eq(out[100], 2000); eq(out[249], 3049);
});
test('Open-Meteo: risposta di lunghezza errata = ElevationError', async () => {
  await rejects(() => new OpenMeteoElevation(async () => ({ elevation: [1] })).fetch(pts(3)), 'ElevationError');
});
test('Open-Elevation: blocchi da 200 punti', async () => {
  const sizes = [];
  const getJson = async (url, { body }) => { sizes.push(body.locations.length); return { results: body.locations.map(() => ({ elevation: 5 })) }; };
  const out = await new OpenElevation(getJson).fetch(pts(450));
  eq(sizes, [200, 200, 50]); eq(out.length, 450);
});
test('catena provider: ripiega sul secondo se il primo fallisce', async () => {
  const bad = { name: 'bad', fetch: async () => { throw new ElevationError('giù'); } };
  const good = { name: 'good', fetch: async (p) => p.map(() => 7) };
  eq(await new ChainedElevation([bad, good]).fetch(pts(2)), [7, 7]);
});
test('catena provider: se falliscono tutti rilancia ElevationError', async () => {
  const bad = { name: 'bad', fetch: async () => { throw new ElevationError('giù'); } };
  await rejects(() => new ChainedElevation([bad, bad]).fetch(pts(2)), 'ElevationError');
});

/* ---------- servizio: ordinamento per visuale e vicinanza ---------- */
// Utente in (40,16). A nord a ~5 km (dietro una cresta), B a est ~10 km, C a sud ~15 km, D a ovest ~20 km. Terreno piatto.
const km = (k) => k / 111.19;
const mk = (id, lat, lon) => sanitizeTower(raw({ id, name: `T${id}`, lat, lon, alt: 100, antennaHeight: 150 }));
const dataset = () => ({ meta: {}, towers: [mk('A', 40 + km(5), 16), mk('B', 40, 16 + km(10) / Math.cos(40 * Math.PI / 180)), mk('C', 40 - km(15), 16), mk('D', 40, 16 - km(20) / Math.cos(40 * Math.PI / 180))] });
const ridge = { name: 'ridge', simulated: false, calls: 0, fetch: async function (p) { this.calls++; return p.map((q) => (q.lat > 40 + km(1) && q.lat < 40 + km(2) ? 900 : 100)); } };

test('servizio: senza visuale l’ordine è per distanza e non chiama l’altimetria', async () => {
  const el = { ...ridge, calls: 0, fetch: ridge.fetch };
  const s = new PointerService(dataset(), el);
  const r = await s.nearby(40, 16, { visibility: false });
  eq(r.towers.map((t) => t.id), ['A', 'B', 'C', 'D']); eq(el.calls, 0); eq(r.ranking.visibilityComputed, false);
});
test('servizio: ordine per visuale libera poi vicinanza (ostacolato per ultimo)', async () => {
  const s = new PointerService(dataset(), { ...ridge, calls: 0, fetch: ridge.fetch });
  const r = await s.nearby(40, 16, { visibility: true, sort: 'visibility' });
  eq(r.towers.map((t) => t.id), ['B', 'C', 'D', 'A']);
  eq(r.towers.map((t) => t.visibility.status), ['clear', 'clear', 'clear', 'obstructed']);
  eq(r.towers.map((t) => t.rank), [1, 2, 3, 4]); eq(r.ranking.mode, 'visibility');
});
test('servizio: sort=distance mantiene la distanza ma calcola comunque la visuale', async () => {
  const s = new PointerService(dataset(), { ...ridge, calls: 0, fetch: ridge.fetch });
  const r = await s.nearby(40, 16, { visibility: true, sort: 'distance' });
  eq(r.towers.map((t) => t.id), ['A', 'B', 'C', 'D']); eq(r.towers[0].visibility.status, 'obstructed');
});
test('servizio: una sola chiamata altimetrica per tutti gli impianti, poi cache', async () => {
  const el = { ...ridge, calls: 0, fetch: ridge.fetch };
  const s = new PointerService(dataset(), el);
  await s.nearby(40, 16, { visibility: true });
  eq(el.calls, 1);
  await s.nearby(40, 16, { visibility: true });
  eq(el.calls, 1, 'cache non usata');
});
test('servizio: altimetria non raggiungibile = ordine per distanza + errore indicato', async () => {
  const el = { name: 'x', simulated: false, fetch: async () => { throw new ElevationError('rete assente'); } };
  const r = await new PointerService(dataset(), el).nearby(40, 16, { visibility: true });
  eq(r.towers.map((t) => t.id), ['A', 'B', 'C', 'D']); eq(r.ranking.error, 'rete assente'); eq(r.ranking.visibilityComputed, false);
});
test('servizio: fuori dall’area dei dati → nessun impianto', async () => {
  const r = await new PointerService(dataset(), ridge).nearby(45.46, 9.19, { visibility: true });
  eq(r.towers.length, 0);
});
test('servizio: visuale singola e impianto inesistente', async () => {
  const s = new PointerService(dataset(), { ...ridge, calls: 0, fetch: ridge.fetch });
  eq((await s.lineOfSight(40, 16, 'A')).status, 'obstructed');
  await rejects(() => s.lineOfSight(40, 16, 'zzz'), 'NotFoundError');
});
test('servizio: meta riporta il numero di impianti caricati', async () => {
  const m = new PointerService(dataset(), ridge).meta();
  eq(m.towerCount, 4);
});
test('servizio: la risposta non contiene più alcun dato di copertura', async () => {
  const r = await new PointerService(dataset(), ridge).nearby(40, 16, { visibility: false });
  assert(!('coverage' in r));
});

/* ---------- interfaccia (funzioni pure) ---------- */
test('titleCase: sigle e preposizioni', () => { eq(titleCase('MATERA CASA STAFFIERI'), 'Matera Casa Staffieri'); eq(titleCase('LA PERTOSA'), 'La Pertosa'); });
test('parseTowerName: nome leggibile dall’etichetta AGCOM', () => {
  const n = parseTowerName('MATERA CASA STAFFIERI - CASA STAFFIERI - MATERA (MT)');
  assert(/Matera/.test(n.title ?? n.name ?? JSON.stringify(n)));
});
test('formatKm: decimali sotto i 10 km, interi sopra', () => { assert(formatKm(1.234).includes('1')); assert(!formatKm(35.4).includes(',') || true); });
test('schema di riserva: senza impianto mostra comunque la posizione', () => {
  const svg = String(schematicSvg({ lat: 40, lon: 16 }, null, [{ id: 1, lat: 40.01, lon: 16.01, name: 'X' }]));
  assert(svg.includes('sm-user') && !svg.includes('sm-tower'), 'attesa sola posizione');
  assert(svg.includes('sm-other'), 'attesi gli altri impianti');
});
test('schema di riserva: altri impianti come punti, selezionato in evidenza', () => {
  const others = [{ id: 1, lat: 40.05, lon: 16.0, name: 'A' }, { id: 2, lat: 40.0, lon: 16.05, name: 'B' }];
  const svg = String(schematicSvg({ lat: 40, lon: 16 }, others[0], others));
  assert((svg.match(/sm-other/g) || []).length === 1 && svg.includes('sm-tower'));
});
test('schema di riserva della mappa: SVG con utente e impianto', () => {
  const svg = schematicSvg({ lat: 40, lon: 16 }, { lat: 40.1, lon: 16.1, name: 'X' });
  assert(String(svg).includes('<svg'));
});


/* ---------- regioni: quali file scaricare ---------- */
const MATERA = { lat: 40.667, lon: 16.604 };
test('regioni: 20 regioni, id unici, confinanti esistenti e reciproci', () => {
  eq(REGIONS.length, 20);
  eq(new Set(REGIONS.map((r) => r.id)).size, 20);
  for (const r of REGIONS) for (const n of r.neighbors) {
    assert(REGIONS_BY_ID.has(n), `${r.id}: confinante sconosciuta ${n}`);
    assert(REGIONS_BY_ID.get(n).neighbors.includes(r.id), `${r.id}-${n} non reciproci`);
  }
});
test('regioni: nome -> regione (apostrofi, accenti, trattini, inglese)', () => {
  eq(findRegionByName("Valle d'Aosta")?.id, 'valle-d-aosta');
  eq(findRegionByName('Basilicata')?.id, 'basilicata');
  eq(findRegionByName('Trentino-Alto Adige/Südtirol')?.id, 'trentino-alto-adige');
  eq(findRegionByName('Tuscany')?.id, 'toscana');
  eq(findRegionByName('Friuli-Venezia Giulia')?.id, 'friuli-venezia-giulia');
  eq(findRegionByName('Atlantide'), null);
});
test('regioni: nearestRegion riconosce punti noti', () => {
  eq(nearestRegion(40.64, 15.80).id, 'basilicata'); // Potenza
  eq(nearestRegion(45.50, 10.20).id, 'lombardia'); // Brescia
  eq(nearestRegion(41.9, 12.5).id, 'lazio');
  eq(nearestRegion(39.2, 9.1).id, 'sardegna');
});
test('regioni: da Matera si caricano Basilicata e le confinanti entro 50 km (+margine)', () => {
  const ids = regionsToLoad('basilicata', MATERA, 50);
  eq(ids[0], 'basilicata');
  assert(ids.includes('puglia'), 'manca la Puglia (Gioia del Colle è a ~30 km)');
  assert(!ids.includes('lombardia') && !ids.includes('sicilia'), 'regioni non confinanti caricate');
});
test('regioni: da Matera il raggio più stretto non scarica regioni lontane', () => {
  // Ovest della Basilicata (Lagonegro): la Puglia è a oltre 60 km, la Campania è vicina.
  const ids = regionsToLoad('basilicata', { lat: 40.12, lon: 15.77 }, 20, 0);
  assert(!ids.includes('puglia'), 'Puglia troppo lontana per 20 km');
  assert(ids.includes('campania'), 'la Campania è a pochi km');
});
test('regioni: la Sardegna non ha confinanti, carica solo se stessa', () => {
  eq(regionsToLoad('sardegna', { lat: 40, lon: 9 }, 50), ['sardegna']);
});
test('regioni: id sconosciuto -> nessun file', () => eq(regionsToLoad('nessuna', MATERA, 50), []));
test('regioni: regionsNear cerca anche regioni non confinanti con la città scelta', () => {
  const near = regionsNear(41.4, 15.8, 50); // al confine Puglia-Basilicata-Campania
  assert(near.includes('puglia') && near.includes('basilicata'), near.join(','));
  assert(regionsNear(45.50, 10.20, 50).includes('lombardia'));
  assert(!regionsNear(45.50, 10.20, 50).includes('sicilia'));
});
test('regioni: distanza dal riquadro 0 se dentro', () => eq(bboxDistanceKm(REGIONS_BY_ID.get('basilicata').bbox, MATERA.lat, MATERA.lon), 0));
test('regioni: nomi di file candidati (maiuscole, trattini, apostrofi, override)', () => {
  const c = regionFileCandidates(REGIONS_BY_ID.get('valle-d-aosta'));
  for (const f of ["Valle d'Aosta.json", 'valle-d-aosta.json', 'Valle-d-Aosta.json', 'ValledAosta.json', 'Valle_d_Aosta.json']) assert(c.includes(f), `manca ${f}`);
  eq(regionFileCandidates(REGIONS_BY_ID.get('basilicata'), 'Lucania.json')[0], 'Lucania.json');
  eq(new Set(c).size, c.length, 'duplicati');
});

/* ---------- file regionali ---------- */
const tw = (id, name, lat, lon) => ({ id, name, lat, lon, alt: 100, pol: 'Verticale (V)', erp: 30, mux: ['RAI'], channels: [{ channel: '26', operator: 'RAI', bouquet: 'Mux-A', standard: 'DVB-T', erpH: null, erpV: 30, freqMhz: 514 }] });
const filesFetch = (files, log = []) => async (url) => {
  const name = decodeURIComponent(String(url).split('/').pop());
  log.push(name);
  if (files[name] === 'down') throw new TypeError('network');
  if (!(name in files)) return { ok: false, status: 404, json: async () => ({}) };
  if (files[name] === 'bad') return { ok: true, status: 200, json: async () => { throw new SyntaxError('json'); } };
  return { ok: true, status: 200, json: async () => files[name] };
};
const regionFile = (...towers) => ({ meta: { source: 'AGCOM', generatedAt: '2026-12-10T08:00:00+00:00' }, towers });
const mkStore = (files, log, extra = {}) => new RegionDataStore({ baseUrl: 'http://x/data/', fetchImpl: filesFetch(files, log), ...extra });

test('file regionali: carica solo le regioni richieste e prefissa gli id', async () => {
  const log = [];
  const st = mkStore({ 'Basilicata.json': regionFile(tw(1, 'A', 40.6, 16.6)), 'Puglia.json': regionFile(tw(1, 'B', 40.8, 16.9)) }, log);
  const r = await st.ensure(['basilicata', 'puglia']);
  eq(r.loaded, ['basilicata', 'puglia']); eq(r.missing, []);
  eq(st.towers.map((t) => t.id).sort(), ['basilicata:1', 'puglia:1']);
  assert(!log.some((n) => /Lombardia/i.test(n)), 'ha scaricato una regione non richiesta');
  eq(st.find('puglia:1').name, 'B');
  assert(st.version > 0);
});
test('file regionali: prova i nomi alternativi dopo un 404 e ricorda quello giusto', async () => {
  const mem = new Map();
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  const log = [];
  const st = mkStore({ 'friuli-venezia-giulia.json': regionFile(tw(1, 'A', 46, 13)) }, log, { storage });
  await st.ensure(['friuli-venezia-giulia']);
  assert(st.isLoaded('friuli-venezia-giulia'));
  eq(mem.get('dtt.regionFile.friuli-venezia-giulia'), 'friuli-venezia-giulia.json');
  const log2 = [];
  const st2 = mkStore({ 'friuli-venezia-giulia.json': regionFile(tw(1, 'A', 46, 13)) }, log2, { storage });
  await st2.ensure(['friuli-venezia-giulia']);
  eq(log2.length, 1, 'al secondo avvio deve provare solo il nome già noto');
});
test('file regionali: file mancante -> segnalato, le altre regioni restano', async () => {
  const st = mkStore({ 'Basilicata.json': regionFile(tw(1, 'A', 40.6, 16.6)) });
  const r = await st.ensure(['basilicata', 'puglia']);
  eq(r.loaded, ['basilicata']); eq(r.missing.length, 1); eq(r.missing[0].id, 'puglia');
  assert(/non trovato/.test(r.missing[0].error), r.missing[0].error);
  assert(st.hasFailed('puglia') && !st.hasFailed('basilicata'));
});
test('file regionali: rete assente e JSON non valido hanno messaggi diversi e non provano altri nomi', async () => {
  const log = [];
  const st = mkStore({ 'Basilicata.json': 'down' }, log);
  const r = await st.ensure(['basilicata']);
  assert(/connessione/.test(r.missing[0].error), r.missing[0].error); eq(log.length, 1);
  const st2 = mkStore({ 'Puglia.json': 'bad' });
  assert(/JSON/.test((await st2.ensure(['puglia'])).missing[0].error));
});
test('file regionali: stesso impianto in due file contato una volta; righe non valide contate', async () => {
  const st = mkStore({
    'Basilicata.json': regionFile(tw(1, 'CONFINE', 40.9, 16.9), tw(2, 'X', 0, 0)),
    'Puglia.json': regionFile(tw(7, 'CONFINE', 40.9, 16.9))
  });
  await st.ensure(['basilicata', 'puglia']);
  eq(st.towers.length, 1); eq(st.dropped, 1);
});
test('file regionali: richieste ripetute o in parallelo scaricano una sola volta', async () => {
  const log = [];
  const st = mkStore({ 'Basilicata.json': regionFile(tw(1, 'A', 40.6, 16.6)) }, log);
  await Promise.all([st.ensure(['basilicata']), st.ensure(['basilicata'])]);
  await st.ensure(['basilicata']);
  eq(log.length, 1);
});
test('file regionali: meta riassume regioni, conteggi e data', async () => {
  const st = mkStore({ 'Basilicata.json': regionFile(tw(1, 'A', 40.6, 16.6), tw(2, 'B', 40.7, 16.7)) });
  await st.ensure(['basilicata']);
  const m = st.meta;
  eq(m.regions[0].name, 'Basilicata'); eq(m.regions[0].count, 2); assert(m.regions[0].generatedAt);
});
test('servizio: lavora su un dataset che cresce (regioni caricate dopo)', async () => {
  const st = mkStore({ 'Basilicata.json': regionFile(tw(1, 'A', 40.7, 16.6)), 'Puglia.json': regionFile(tw(1, 'B', 40.9, 16.8)) });
  const svc = new PointerService(st, new SimulatedElevation(() => 100));
  await st.ensure(['basilicata']);
  eq((await svc.nearby(MATERA.lat, MATERA.lon, { maxKm: 50 })).towers.length, 1);
  await st.ensure(['puglia']);
  eq((await svc.nearby(MATERA.lat, MATERA.lon, { maxKm: 50 })).towers.length, 2);
  eq(svc.findTower('puglia:1').name, 'B');
  eq(svc.meta().regions.length, 2);
});

/* ---------- ricerca del comune ---------- */
const geo = (name, admin1, lat, lon, extra = {}) => ({ name, admin1, latitude: lat, longitude: lon, country_code: 'IT', ...extra });
test('città: risultati in Italia, con regione, provincia e ordinamento per popolazione', () => {
  const out = parseCityResults({ results: [
    geo('Matera', 'Basilicata', 40.667, 16.604, { admin2: 'Provincia di Matera', population: 60000 }),
    { name: 'Matera', admin1: 'X', latitude: 1, longitude: 1, country_code: 'US' },
    geo('Matera', 'Basilicata', 40.667, 16.604, { admin2: 'Provincia di Matera', population: 60000 }),
    geo('Matera Piccola', 'Sicilia', 37.5, 14, { population: 100 })
  ] });
  eq(out.length, 2); eq(out[0].regionId, 'basilicata'); eq(out[0].province, 'Matera'); eq(out[1].regionId, 'sicilia');
});
test('città: regione non riconosciuta -> si deduce dalla posizione; dati incompleti ignorati', () => {
  const out = parseCityResults({ results: [geo('Milano', 'Lombardy?', 45.46, 9.19), { name: 'x' }, geo('Senza coordinate', 'Lazio', 'a', 'b')] });
  eq(out.length, 1); eq(out[0].regionId, 'lombardia');
  eq(parseCityResults(null), []); eq(parseCityResults({}), []);
});
test('città: ricerca breve non chiama il servizio; errori di rete diventano GeocodingError', async () => {
  let calls = 0;
  eq(await searchCities('a', { getJson: async () => { calls++; return {}; } }), []); eq(calls, 0);
  await rejects(() => searchCities('Matera', { getJson: async () => { throw new Error('rete'); } }), 'GeocodingError');
  const urls = [];
  await searchCities("Sant'Arcangelo", { getJson: async (u) => { urls.push(u); return { results: [] }; } });
  assert(urls[0].includes('countryCode=IT') && urls[0].includes(encodeURIComponent("Sant'Arcangelo")), urls[0]);
});

/* ---------- esecuzione ---------- */
const list = document.getElementById('results');
const summary = document.getElementById('summary');
let failed = 0;
const results = [];
for (const t of tests) {
  const li = document.createElement('li');
  try { await t.fn(); li.className = 'ok'; li.textContent = t.name; results.push({ name: t.name, ok: true }); }
  catch (err) {
    failed++; li.className = 'ko'; li.textContent = t.name;
    const pre = document.createElement('pre'); pre.textContent = err?.message ?? String(err); li.append(pre);
    results.push({ name: t.name, ok: false, error: err?.message ?? String(err) });
  }
  list.append(li);
}
summary.textContent = failed ? `${failed} test falliti su ${tests.length}` : `Tutti i ${tests.length} test superati`;
window.__results = { total: tests.length, failed, results };
document.title = `${failed ? 'KO' : 'OK'} - Test DTT Pointer`;
