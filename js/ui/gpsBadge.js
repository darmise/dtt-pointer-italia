import { $ } from './dom.js';

/** state: 'waiting' | 'good' | 'fair' | 'error' */
export function updateGpsBadge({ state, accuracy, message }) {
  $('gps-dot').className = `gps-dot is-${['waiting', 'good', 'fair', 'error'].includes(state) ? state : 'waiting'}`;
  $('gps-status').textContent =
    message ?? (Number.isFinite(accuracy) ? `GPS ±${accuracy}m` : 'GPS in attesa…');
}
