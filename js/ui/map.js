// Mappa con Leaflet (window.L, caricato da index.html) e tile CARTO.
// Se Leaflet o le tile non sono raggiungibili (CDN bloccata, offline, rete aziendale) si passa
// a uno schema vettoriale: posizione, impianto, direzione e distanza si vedono comunque.

import { escapeHtml } from './dom.js';
import { parseTowerName, formatKm } from './format.js';

const TILE_ERROR_LIMIT = 4; // errori di tile, senza nessuna caricata, prima di passare allo schema
const SCHEMATIC_VIEW = { w: 320, h: 200, cx: 160, cy: 100 };

/** Distanza "tonda" per i cerchi di riferimento: 1, 2, 5, 10, 20, 50 km. */
function niceStep(km) {
  return [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50].find((s) => s >= km) ?? 50;
}

/** Disegno in scala (nord in alto) di posizione e impianto. Restituisce SVG come stringa. */
export function schematicSvg(userPos, tower) {
  const latMid = ((userPos.lat + tower.lat) / 2) * (Math.PI / 180);
  const dx = (tower.lon - userPos.lon) * 111.32 * Math.cos(latMid); // km verso Est
  const dy = (tower.lat - userPos.lat) * 110.57; // km verso Nord

  const halfW = Math.max(Math.abs(dx) / 2, 0.15);
  const halfH = Math.max(Math.abs(dy) / 2, 0.15);
  const scale = Math.min(104 / halfW, 64 / halfH); // px per km
  const { cx, cy } = SCHEMATIC_VIEW;
  const pos = (px, py) => [cx + (px - dx / 2) * scale, cy - (py - dy / 2) * scale];

  const [ux, uy] = pos(0, 0);
  const [tx, ty] = pos(dx, dy);
  const distance = Math.hypot(dx, dy);

  const step = niceStep(distance / 2.5);
  const rings = [1, 2, 3, 4]
    .map((n) => n * step)
    .filter((r) => r < distance * 1.6)
    .map((r) => `<circle class="sm-ring" cx="${ux.toFixed(1)}" cy="${uy.toFixed(1)}" r="${(r * scale).toFixed(1)}"/>`)
    .join('');
  const midX = (ux + tx) / 2;
  const midY = (uy + ty) / 2;

  const { title } = parseTowerName(tower.name);
  const labelRight = tx < SCHEMATIC_VIEW.w - 110;
  const label = escapeHtml(title.length > 24 ? `${title.slice(0, 23)}…` : title);

  return `
    <svg viewBox="0 0 ${SCHEMATIC_VIEW.w} ${SCHEMATIC_VIEW.h}" role="img"
         aria-label="Schema: l'impianto ${escapeHtml(title)} è a ${formatKm(distance)} km">
      <g class="sm-rings">${rings}</g>
      <line class="sm-line" x1="${ux.toFixed(1)}" y1="${uy.toFixed(1)}" x2="${tx.toFixed(1)}" y2="${ty.toFixed(1)}"/>
      <text class="sm-dist" x="${(midX + 8).toFixed(1)}" y="${(midY - 4).toFixed(1)}">${formatKm(distance)} km</text>
      <circle class="sm-user-halo" cx="${ux.toFixed(1)}" cy="${uy.toFixed(1)}" r="11"/>
      <circle class="sm-user" cx="${ux.toFixed(1)}" cy="${uy.toFixed(1)}" r="5.5"/>
      <text class="sm-label" x="${(ux + 9).toFixed(1)}" y="${(uy + 4).toFixed(1)}">Tu</text>
      <circle class="sm-tower-halo" cx="${tx.toFixed(1)}" cy="${ty.toFixed(1)}" r="11"/>
      <circle class="sm-tower" cx="${tx.toFixed(1)}" cy="${ty.toFixed(1)}" r="5.5"/>
      <text class="sm-label" x="${(labelRight ? tx + 10 : tx - 10).toFixed(1)}" y="${(ty + 4).toFixed(1)}"
            text-anchor="${labelRight ? 'start' : 'end'}">${label}</text>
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
    this.pickCallback = null;
    this.clickBound = false;
    this.last = null; // ultimo { userPos, tower }, per ridisegnare lo schema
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
    this.colors = dark ? { user: '#7ba8ff', tower: '#ff8c4d' } : { user: '#0b57d0', tower: '#d9480f' };

    const layer = L.tileLayer(
      `https://{s}.basemaps.cartocdn.com/${dark ? 'dark_all' : 'rastertiles/voyager'}/{z}/{x}/{y}{r}.png`,
      {
        attribution:
          '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
        subdomains: 'abcd',
        maxZoom: 19
      }
    );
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
    const { userPos, tower } = this.last;
    this.fallback.innerHTML = `${schematicSvg(userPos, tower)}
      <p class="map-caption">Schema in scala, nord in alto. La mappa non è raggiungibile: serve una connessione internet.</p>`;
  }

  /**
   * Aggiorna marker e linea. La mappa viene riquadrata solo con `fit: true`
   * (cambio ripetitore o primo fix), così l'utente può muoverla liberamente.
   */
  update(userPos, tower, { fit = false } = {}) {
    if (!userPos || !tower) return;
    this.last = { userPos, tower };

    if (this.mode === 'schematic') {
      this.renderSchematic();
      return;
    }

    const L = this.L;
    const u = [userPos.lat, userPos.lon];
    const t = [tower.lat, tower.lon];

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

    if (this.towerMarker) this.towerMarker.setLatLng(t);
    else {
      this.towerMarker = L.circleMarker(t, {
        radius: 8, color: '#ffffff', weight: 3, fillColor: this.colors.tower, fillOpacity: 1
      }).addTo(this.map);
    }

    if (this.signalLine) this.signalLine.setLatLngs([u, t]);
    else this.signalLine = L.polyline([u, t], { color: this.colors.tower, weight: 3, dashArray: '6, 8' }).addTo(this.map);

    if (fit) {
      this.map.invalidateSize();
      this.map.fitBounds(L.latLngBounds([u, t]), { padding: [28, 28] });
    }
  }
}
