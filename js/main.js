import { startApp } from './app.js';

// Il service worker richiede un contesto sicuro (HTTPS o localhost).
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch((err) => console.warn('Service worker non registrato:', err));
}

startApp();
