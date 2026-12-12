// Mappa con Leaflet (window.L, caricato da index.html) e tile di OpenStreetMap (nessuna chiave API).
// Se Leaflet o le tile non sono raggiungibili (CDN bloccata, offline, rete aziendale) si passa
// a uno schema vettoriale: posizione, impianto, direzione e distanza si vedono comunque.

import { escapeHtml } from './dom.js';
import { parseTowerName, formatKm } from './format.js';

const MAX_MAP_TOWERS = 80; // impianti disegnati sulla mappa (i più vicini dell'elenco)
const TILE_ERROR_LIMIT = 4; // errori di tile, senza nessuna caricata, prima di passare allo schema
const SCHEMATIC_VIEW = { w: 320, h: 200, cx: 160, cy: 100 };

/** Distanza "tonda" per i cerchi di riferimento: 1, 2, 5, 10, 20, 50 km. */
function niceStep(km) {
  return [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50].find((s) => s >= km) ?? 50;
}

/**
 * Disegno in scala (nord in alto) di posizione, impianto selezionato e altri impianti vicini.
 * `tower` può mancare: si vede solo la posizione. Restituisce SVG come stringa.
 */
export function schematicSvg(userPos, tower, others = []) {
  const kmPerLat = 110.57;
  const kmPerLon = 111.32 * Math.cos((userPos.lat * Math.PI) / 180);
  const rel = (t) => ({ dx: (t.lon - userPos.lon) * kmPerLon, dy: (t.lat - userPos.lat) * kmPerLat });

  const sel = tower ? rel(tower) : null;
  const distance = sel ? Math.hypot(sel.dx, sel.dy) : 0;

  // Riquadro: contiene te e l'impianto scelto; senza impianto, 5 km attorno a te.
  const halfW = sel ? Math.max(Math.abs(sel.dx) / 2, 0.15) : 5;
  const halfH = sel ? Math.max(Math.abs(sel.dy) / 2, 0.15) : 3.1;
  const scale = Math.min(104 / halfW, 64 / halfH); // px per km
  const { cx, cy, w, h } = SCHEMATIC_VIEW;
  const offX = sel ? sel.dx / 2 : 0;
  const offY = sel ? sel.dy / 2 : 0;
  const pos = (px, py) => [cx + (px - offX) * scale, cy - (py - offY) * scale];

  const [ux, uy] = pos(0, 0);
  const f = (n) => n.toFixed(1);

  const step = niceStep(sel ? distance / 2.5 : 2);
  const rings = [1, 2, 3, 4]
    .map((n) => n * step)
    .filter((r) => (sel ? r < distance * 1.6 : r <= 6))
    .map((r) => `<circle class="sm-ring" cx="${f(ux)}" cy="${f(uy)}" r="${f(r * scale)}"/>`)
    .join('');

  const dots = others
    .filter((o) => !tower || String(o.id) !== String(tower.id))
    .slice(0, MAX_MAP_TOWERS)
    .map((o) => {
      const { dx, dy } = rel(o);
      const [x, y] = pos(dx, dy);
      return x > 4 && x < w - 4 && y > 4 && y < h - 4 ? `<circle class="sm-other" cx="${f(x)}" cy="${f(y)}" r="3.2"/>` : '';
    })
    .join('');

  let towerSvg = '';
  let label = 'Nessun impianto selezionato: la tua posizione è al centro.';
  if (sel) {
    const [tx, ty] = pos(sel.dx, sel.dy);
    const midX = (ux + tx) / 2;
    const midY = (uy + ty) / 2;
    const { title } = parseTowerName(tower.name);
    const labelRight = tx < w - 110;
    const short = escapeHtml(title.length > 24 ? `${title.slice(0, 23)}…` : title);
    label = tower.satellite ? `Schema: direzione del satellite ${title}` : `Schema: l'impianto ${title} è a ${formatKm(distance)} km`;
    towerSvg = `
      <line class="sm-line" x1="${f(ux)}" y1="${f(uy)}" x2="${f(tx)}" y2="${f(ty)}"/>
      ${tower.satellite ? '' : `<text class="sm-dist" x="${f(midX + 8)}" y="${f(midY - 4)}">${formatKm(distance)} km</text>`}
      <circle class="sm-tower-halo" cx="${f(tx)}" cy="${f(ty)}" r="11"/>
      <circle class="sm-tower" cx="${f(tx)}" cy="${f(ty)}" r="5.5"/>
      <text class="sm-label" x="${f(labelRight ? tx + 10 : tx - 10)}" y="${f(ty + 4)}"
            text-anchor="${labelRight ? 'start' : 'end'}">${short}</text>`;
  }

  return `
    <svg viewBox="0 0 ${w} ${h}" role="img" aria-label="${escapeHtml(label)}">
      <g class="sm-rings">${rings}</g>
      ${dots}
      ${towerSvg}
      <circle class="sm-user-halo" cx="${f(ux)}" cy="${f(uy)}" r="11"/>
      <circle class="sm-user" cx="${f(ux)}" cy="${f(uy)}" r="5.5"/>
      <text class="sm-label" x="${f(ux + 9)}" y="${f(uy + 4)}">Tu</text>
      <g class="sm-north" transform="translate(296 24)">
        <path d="M0 -14 L5 0 L0 -3 L-5 0 Z"/><text y="14" text-anchor="middle">N</text>
      </g>
    </svg>`;
}

export class MapUI {
  constructor(elementId) {
    this.el = document.getElementById(elementId);
    this.L = window.L ?? null;
    this.userMarker = null;
    this.towerMarker = null;
    this.signalLine = null;
    this.accuracyCircle = null;
    this.towersLayer = null;
    this.towerMarkers = new Map();
    this.lastTowers = null;
    this.onSelect = null;
    this.pickCallback = null;
    this.clickBound = false;
    this.last = null; // ultimo { userPos, tower, towers }, per ridisegnare lo schema
    this.mode = 'leaflet';
    this.tilesLoaded = 0;
    this.tileErrors = 0;

    // Contenitore dello schema: fratello della mappa, mostrato solo quando serve.
    this.fallback = document.createElement('div');
    this.fallback.className = 'map map-fallback hidden';
    this.fallback.setAttribute('role', 'img');
    this.el.after(this.fallback);

    if (!this.L) {
      this.useSchematic('Leaflet non è stato caricato (rete assente o bloccata).');
      return;
    }

    try {
      this.map = this.L.map(elementId, { zoomControl: false }).setView([42.5, 12.5], 5);
      this.addTiles();
      // Il contenitore cambia dimensione (rotazione, layout largo, avvisi che si aprono):
      // senza invalidateSize Leaflet disegna solo una parte delle tile.
      if (typeof ResizeObserver !== 'undefined') {
        new ResizeObserver(() => this.map?.invalidateSize()).observe(this.el);
      }
    } catch (err) {
      console.error('Mappa non inizializzata:', err);
      this.useSchematic('La mappa non si è avviata.');
    }
  }

  addTiles() {
    const L = this.L;
    const dark = window.matchMedia?.('(prefers-color-scheme: dark)').matches;
    this.colors = dark
      ? { user: '#7ba8ff', tower: '#ff8c4d', other: '#c9d6dd' }
      : { user: '#0b57d0', tower: '#d9480f', other: '#33495a' };

    // Tile standard di OpenStreetMap: nessuna chiave. Rispettare le condizioni d'uso: attribuzione sempre visibile,
    // nessun precaricamento di aree (vedi README).
    const layer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      maxZoom: 19
    });
    layer.on('tileload', () => {
      this.tilesLoaded += 1;
    });
    layer.on('tileerror', () => {
      this.tileErrors += 1;
      if (this.tilesLoaded === 0 && this.tileErrors >= TILE_ERROR_LIMIT) {
        this.useSchematic('Le tile della mappa non sono raggiungibili.');
      }
    });
    layer.addTo(this.map);
  }

  /** True se la mappa interattiva è utilizzabile (non lo schema di riserva). */
  get available() {
    return this.mode === 'leaflet' && Boolean(this.map);
  }

  /**
   * Con una funzione, il prossimo tocco sulla mappa chiama `callback({ lat, lon })`; con null
   * smette di ascoltare. Restituisce false se la mappa non è disponibile.
   */
  setPickMode(callback) {
    if (!this.available) return false;
    this.pickCallback = callback;
    this.el.classList.toggle('is-picking', Boolean(callback));
    if (!this.clickBound) {
      this.map.on('click', (event) => {
        this.pickCallback?.({ lat: event.latlng.lat, lon: event.latlng.lng });
      });
      this.clickBound = true;
    }
    return true;
  }

  /** Passa allo schema vettoriale. `reason` resta in console per la diagnosi. */
  useSchematic(reason) {
    if (this.mode === 'schematic') return;
    console.warn('Mappa: uso lo schema.', reason);
    this.mode = 'schematic';
    this.el.classList.add('hidden');
    this.fallback.classList.remove('hidden');
    this.renderSchematic();
  }

  renderSchematic() {
    if (!this.last) {
      this.fallback.innerHTML =
        '<p class="map-empty">La mappa comparirà quando il GPS avrà una posizione.</p>';
      return;
    }
    const { userPos, tower, towers } = this.last;
    this.fallback.innerHTML = `${schematicSvg(userPos, tower, towers)}
      <p class="map-caption">Schema in scala, nord in alto. La mappa non è raggiungibile: serve una connessione internet.</p>`;
  }

  /**
   * Disegna la tua posizione, tutti gli impianti compatibili (tocca un punto per sceglierlo) e la linea verso
   * l'impianto selezionato. `tower` può mancare: si vede comunque la posizione. La mappa viene riquadrata solo con
   * `fit: true` (primo fix, cambio impianto), così l'utente può muoverla liberamente.
   */
  update(userPos, tower, { fit = false, towers = [], onSelect = null } = {}) {
    if (!userPos) return;
    this.last = { userPos, tower, towers };
    this.onSelect = onSelect;

    if (this.mode === 'schematic') {
      this.renderSchematic();
      return;
    }

    const L = this.L;
    const u = [userPos.lat, userPos.lon];

    if (this.userMarker) this.userMarker.setLatLng(u);
    else {
      this.userMarker = L.circleMarker(u, {
        radius: 8, color: '#ffffff', weight: 3, fillColor: this.colors.user, fillOpacity: 1
      }).addTo(this.map);
    }

    // Cerchio di precisione del GPS: utile per capire quanto fidarsi della posizione.
    const radius = userPos.accuracy;
    if (Number.isFinite(radius) && radius >= 10) {
      if (this.accuracyCircle) this.accuracyCircle.setLatLng(u).setRadius(radius);
      else {
        this.accuracyCircle = L.circle(u, {
          radius, color: this.colors.user, weight: 1, fillColor: this.colors.user, fillOpacity: 0.12, interactive: false
        }).addTo(this.map);
      }
    } else if (this.accuracyCircle) {
      this.accuracyCircle.remove();
      this.accuracyCircle = null;
    }

    this.syncTowers(towers, tower);

    if (tower) {
      const t = [tower.lat, tower.lon];
      if (this.signalLine) this.signalLine.setLatLngs([u, t]);
      else this.signalLine = L.polyline([u, t], { color: this.colors.tower, weight: 3, dashArray: '6, 8', interactive: false }).addTo(this.map);
    } else if (this.signalLine) {
      this.signalLine.remove();
      this.signalLine = null;
    }

    if (fit) {
      this.map.invalidateSize();
      if (tower) this.map.fitBounds(L.latLngBounds([u, [tower.lat, tower.lon]]), { padding: [28, 28] });
      else this.map.setView(u, 12);
    }
  }

  /** Punti degli impianti: ricostruiti solo se l'elenco cambia, evidenziato quello selezionato. */
  syncTowers(towers, selected) {
    const L = this.L;
    if (!this.towersLayer) this.towersLayer = L.layerGroup().addTo(this.map);

    if (towers !== this.lastTowers) {
      this.lastTowers = towers;
      this.towersLayer.clearLayers();
      this.towerMarkers.clear();
      for (const t of towers.slice(0, MAX_MAP_TOWERS)) {
        const marker = L.circleMarker([t.lat, t.lon], { radius: 6, weight: 2, color: '#ffffff', fillOpacity: 0.95 });
        marker.bindTooltip(escapeHtml(parseTowerName(t.name).title), { direction: 'top', offset: [0, -6] });
        marker.on('click', (event) => {
          L.DomEvent.stopPropagation(event); // non deve contare come tocco per "scegli sulla mappa"
          this.onSelect?.(String(t.id));
        });
        marker.addTo(this.towersLayer);
        this.towerMarkers.set(String(t.id), marker);
      }
    }

    for (const [id, marker] of this.towerMarkers) {
      const isSelected = selected && id === String(selected.id);
      marker.setStyle({
        radius: isSelected ? 9 : 6,
        fillColor: isSelected ? this.colors.tower : this.colors.other,
        weight: isSelected ? 3 : 2
      });
      if (isSelected) marker.bringToFront();
    }
    this.userMarker?.bringToFront();
  }
}
