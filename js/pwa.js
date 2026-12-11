/**
 * Platfighters.uy app layer: install support and push notifications.
 *
 * Unobtrusive by design:
 *  - The service worker registers quietly on every screen size. Nothing
 *    visible changes on desktop.
 *  - Chrome's own "Add to home screen" bar is suppressed. Instead the phone
 *    menu gets an "App" section with "Install app" and "Notifications" rows.
 *  - A small "Get the app" chip appears at most twice, only on phones, only
 *    from someone's third visit day onwards, and never again once closed.
 *  - Notification permission is only ever asked for after a tap on the
 *    Notifications row. The row stays hidden until push-config.json holds a
 *    push API URL and VAPID public key.
 */
(function () {
  'use strict';

  const STORE_KEY = 'pfuy-app';
  const HINT_MIN_VISIT_DAYS = 3;
  const HINT_MAX_SHOWS = 2;
  const HINT_AUTO_HIDE_MS = 12000;
  const PHONE_QUERY = '(max-width: 640px)';

  const state = {
    deferredPrompt: null,
    registration: null,
    config: null,
    subscribed: false,
    busy: false,
    helpOpen: false,
    error: '',
  };

  // ------------------------------------------------------------ helpers

  function t(key, fallback) {
    if (window.i18n && window.i18n.t) {
      const res = window.i18n.t(key);
      if (res && res !== key) return res;
    }
    return fallback;
  }

  function readStore() {
    try {
      return JSON.parse(localStorage.getItem(STORE_KEY)) || {};
    } catch (error) {
      return {};
    }
  }

  function writeStore(patch) {
    const next = Object.assign(readStore(), patch);
    try { localStorage.setItem(STORE_KEY, JSON.stringify(next)); } catch (error) { /* private mode */ }
    return next;
  }

  function isStandalone() {
    return (window.matchMedia && (
      window.matchMedia('(display-mode: standalone)').matches ||
      window.matchMedia('(display-mode: fullscreen)').matches
    )) || window.navigator.standalone === true;
  }

  function isIOS() {
    const ua = navigator.userAgent || '';
    return /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  }

  function isPhone() {
    return window.matchMedia ? window.matchMedia(PHONE_QUERY).matches : window.innerWidth <= 640;
  }

  // Always offer installing outside the installed app. Browsers without a
  // native prompt (Firefox, Samsung Internet, iPhone) get manual steps instead.
  function canInstall() {
    return !isStandalone();
  }

  function installHelp() {
    const ua = navigator.userAgent || '';
    if (isIOS()) return t('app.iosHelp', 'Tap the Share button, then “Add to Home Screen”.');
    if (/Firefox\//.test(ua)) return t('app.firefoxHelp', 'Open the browser menu (⋮) and tap “Add to Home screen” or “Install”.');
    if (/SamsungBrowser/.test(ua)) return t('app.samsungHelp', 'Open the browser menu (☰), tap “Add page to”, then “Home screen”.');
    return t('app.genericHelp', 'Open the browser menu (⋮) and tap “Install app” or “Add to Home screen”.');
  }

  function pushSupported() {
    return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  }

  function pushConfigured() {
    return Boolean(state.config && state.config.apiUrl && state.config.vapidPublicKey);
  }

  function apiUrl(path) {
    return state.config.apiUrl.replace(/\/$/, '') + path;
  }

  function urlBase64ToUint8Array(value) {
    const padding = '='.repeat((4 - (value.length % 4)) % 4);
    const base64 = (value + padding).replace(/-/g, '+').replace(/_/g, '/');
    const raw = atob(base64);
    return Uint8Array.from(raw, (c) => c.charCodeAt(0));
  }

  // Open the site once with ?alerts-test-device=1 to mark this device for the
  // admin page's "Send test to me" button (=0 clears it).
  const TEST_FLAG = 'pfuy-alerts-test-device';
  (function readTestFlag() {
    try {
      const value = new URLSearchParams(location.search).get('alerts-test-device');
      if (value === '1') localStorage.setItem(TEST_FLAG, '1');
      if (value === '0') localStorage.removeItem(TEST_FLAG);
    } catch (error) { /* ignore */ }
  })();

  function subscriberTopics() {
    try {
      return localStorage.getItem(TEST_FLAG) === '1' ? ['all', 'test'] : ['all'];
    } catch (error) {
      return ['all'];
    }
  }

  function currentLang() {
    return (window.i18n && window.i18n.getLang) ? window.i18n.getLang() : 'en';
  }

  // ------------------------------------------------------- visit tracking

  function recordVisitDay() {
    const today = new Date().toISOString().slice(0, 10);
    const store = readStore();
    if (store.lastDay === today) return store;
    return writeStore({ lastDay: today, visitDays: (store.visitDays || 0) + 1 });
  }

  // ------------------------------------------------------------ install

  async function promptInstall() {
    if (state.deferredPrompt) {
      const prompt = state.deferredPrompt;
      state.deferredPrompt = null;
      prompt.prompt();
      try {
        const choice = await prompt.userChoice;
        if (choice && choice.outcome === 'accepted') writeStore({ hintDismissed: true });
      } catch (error) { /* ignore */ }
      hideHint();
      render();
      return;
    }
    // No native prompt in this browser: show the manual steps.
    state.helpOpen = !state.helpOpen;
    render();
    if (!document.querySelector('#mobile-app-section .app-ios-help')) showHelpInHint();
  }

  // --------------------------------------------------------------- push

  async function loadConfig() {
    try {
      const res = await fetch('push-config.json', { cache: 'no-cache' });
      state.config = res.ok ? await res.json() : {};
    } catch (error) {
      state.config = {};
    }
  }

  async function refreshSubscription() {
    if (!state.registration || !pushSupported()) return;
    try {
      const sub = await state.registration.pushManager.getSubscription();
      state.subscribed = Boolean(sub) && Notification.permission === 'granted';
    } catch (error) {
      state.subscribed = false;
    }
  }

  // Each step that can fail explains itself under the switch instead of the
  // switch quietly falling back to Off.
  function failure(key, fallback, detail) {
    const error = new Error(detail || key);
    error.userMessage = t(key, fallback);
    return error;
  }

  async function isBrave() {
    try {
      return Boolean(navigator.brave && await navigator.brave.isBrave());
    } catch (error) {
      return false;
    }
  }

  async function subscribe() {
    const permission = await Notification.requestPermission();
    if (permission === 'denied') return; // the row shows the "blocked" help
    if (permission !== 'granted') {
      throw failure('app.errNotAllowed', 'Notifications weren’t allowed. Tap again and choose Allow. In Chrome, also check for a bell icon in the address bar.');
    }
    const registration = state.registration || await navigator.serviceWorker.ready;
    let sub = await registration.pushManager.getSubscription();
    if (!sub) {
      try {
        // Some privacy-focused browsers never answer, so give up after 15 seconds.
        sub = await Promise.race([
          registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(state.config.vapidPublicKey),
          }),
          new Promise((resolve, reject) => setTimeout(() => reject(new Error('push subscribe timed out')), 15000)),
        ]);
      } catch (error) {
        if (await isBrave()) {
          throw failure('app.errBrave', 'Brave blocks alerts by default. Go to Settings → Privacy and security, turn on “Use Google services for push messaging”, then try again.', error.message);
        }
        throw failure('app.errPushService', 'This browser couldn’t sign up for alerts. Some privacy-focused browsers block them. Try Chrome or Firefox.', error.message);
      }
    }
    let res;
    try {
      res = await fetch(apiUrl('/subscribe'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subscription: sub.toJSON(), lang: currentLang(), topics: subscriberTopics() }),
      });
    } catch (error) {
      throw failure('app.errServer', 'Couldn’t reach the alerts server. Check your connection and try again.', error.message);
    }
    if (!res.ok) {
      throw failure('app.errServer', 'Couldn’t reach the alerts server. Check your connection and try again.', 'subscribe answered ' + res.status);
    }
    state.subscribed = true;
  }

  async function unsubscribe() {
    const registration = state.registration || await navigator.serviceWorker.ready;
    const sub = await registration.pushManager.getSubscription();
    if (sub) {
      fetch(apiUrl('/unsubscribe'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpoint: sub.endpoint }),
      }).catch(() => {});
      await sub.unsubscribe();
    }
    state.subscribed = false;
  }

  async function toggleNotifications() {
    if (state.busy) return;
    state.busy = true;
    state.error = '';
    render();
    try {
      if (state.subscribed) await unsubscribe();
      else await subscribe();
    } catch (error) {
      console.warn('[pfuy-app] notifications:', error);
      state.error = error.userMessage || t('app.errServer', 'Couldn’t reach the alerts server. Check your connection and try again.');
    } finally {
      state.busy = false;
      render();
    }
  }

  // ------------------------------------------------------ menu section

  function notificationStatus() {
    if (state.busy) return t('app.working', '…');
    if (Notification.permission === 'denied') return t('app.blocked', 'Blocked');
    return state.subscribed ? t('app.on', 'On') : t('app.off', 'Off');
  }

  function render() {
    const section = document.getElementById('mobile-app-section');
    if (!section) return;

    const showInstall = canInstall();
    const showPush = pushConfigured() && pushSupported() && Boolean(state.registration) && !(isIOS() && !isStandalone());
    const showIosPushNote = pushConfigured() && isIOS() && !isStandalone();

    if (!showInstall && !showPush) {
      section.hidden = true;
      section.innerHTML = '';
      return;
    }
    section.hidden = false;

    let html = `<div class="mobile-menu-title">${t('app.title', 'App')}</div>`;
    if (showInstall) {
      html += `
        <button type="button" class="mobile-menu-row app-row" data-app-action="install">
          <span>${t('app.install', 'Install app')}</span>
          <span class="row-right"><span class="mobile-tag-pill">${t('app.free', 'Free')}</span></span>
        </button>`;
      if (state.helpOpen && !state.deferredPrompt) {
        html += `<p class="app-ios-help">${installHelp()}</p>`;
      }
      if (showIosPushNote) {
        html += `<p class="app-note">${t('app.iosPushNote', 'Alerts work once the app is on your home screen.')}</p>`;
      }
    }
    if (showPush) {
      const on = state.subscribed;
      const denied = Notification.permission === 'denied';
      html += `
        <button type="button" class="mobile-menu-row app-row" data-app-action="push" role="switch" aria-checked="${on}" ${denied ? 'aria-disabled="true"' : ''}>
          <span>${t('app.notifications', 'Event alerts')}</span>
          <span class="row-right"><span class="app-switch ${on ? 'is-on' : ''}" aria-hidden="true"></span><span class="mobile-tag-pill">${notificationStatus()}</span></span>
        </button>`;
      if (state.error && !denied) {
        html += `<p class="app-note app-error" role="alert">${state.error}</p>`;
      }
      if (denied) {
        html += `<p class="app-note">${t('app.blockedHelp', 'Notifications are blocked for this site. Allow them in your browser settings to turn alerts on.')}</p>`;
      }
    }
    section.innerHTML = html;

    const installBtn = section.querySelector('[data-app-action="install"]');
    if (installBtn) installBtn.addEventListener('click', promptInstall);
    const pushBtn = section.querySelector('[data-app-action="push"]');
    if (pushBtn && Notification.permission !== 'denied') pushBtn.addEventListener('click', toggleNotifications);
  }

  // ----------------------------------------------------- install hint chip

  let hintTimer = null;

  function hideHint() {
    clearTimeout(hintTimer);
    const chip = document.getElementById('app-install-hint');
    if (chip) chip.remove();
  }

  function showHelpInHint() {
    const chip = document.getElementById('app-install-hint');
    if (!chip) return;
    clearTimeout(hintTimer);
    const label = chip.querySelector('.app-hint-label');
    if (label) label.textContent = installHelp();
  }

  function maybeShowHint() {
    if (!isPhone() || !canInstall()) return;
    if (document.getElementById('app-install-hint')) return;
    const store = readStore();
    if (store.hintDismissed) return;
    if ((store.visitDays || 0) < HINT_MIN_VISIT_DAYS) return;
    if ((store.hintShows || 0) >= HINT_MAX_SHOWS) return;
    if (store.hintLastDay === store.lastDay) return;
    if (!document.getElementById('mobile-bottom-nav')) return;

    writeStore({ hintShows: (store.hintShows || 0) + 1, hintLastDay: store.lastDay });

    const chip = document.createElement('div');
    chip.id = 'app-install-hint';
    chip.className = 'app-install-hint';
    chip.setAttribute('role', 'status');
    chip.innerHTML = `
      <button type="button" class="app-hint-main">
        <img src="assets/app/icon-192.png" alt="" width="22" height="22">
        <span class="app-hint-label">${t('app.hint', 'Get the Platfighters app')}</span>
      </button>
      <button type="button" class="app-hint-close" aria-label="${t('app.dismiss', 'Dismiss')}">
        <svg viewBox="0 0 24 24" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
      </button>`;
    chip.querySelector('.app-hint-main').addEventListener('click', promptInstall);
    chip.querySelector('.app-hint-close').addEventListener('click', () => {
      writeStore({ hintDismissed: true });
      hideHint();
    });
    document.body.appendChild(chip);
    hintTimer = setTimeout(hideHint, HINT_AUTO_HIDE_MS);
  }

  // ----------------------------------------------------------------- boot

  window.addEventListener('beforeinstallprompt', (event) => {
    // Keep Chrome's own install bar away; the menu row and chip offer it instead.
    event.preventDefault();
    state.deferredPrompt = event;
    render();
    setTimeout(maybeShowHint, 4000);
  });

  window.addEventListener('appinstalled', () => {
    state.deferredPrompt = null;
    writeStore({ installed: true, hintDismissed: true });
    hideHint();
    render();
  });

  // ------------------------------------------------------ offline notice

  // A small pill while the device is offline, so people know they're looking
  // at saved pages. It says "Back online" for a moment when the connection returns.
  let offlineTimer = null;
  function showConnectionPill(online) {
    let pill = document.getElementById('app-offline-pill');
    if (!pill) {
      pill = document.createElement('div');
      pill.id = 'app-offline-pill';
      pill.className = 'app-offline-pill';
      pill.setAttribute('role', 'status');
      pill.setAttribute('aria-live', 'polite');
      document.body.appendChild(pill);
    }
    clearTimeout(offlineTimer);
    pill.classList.toggle('is-online', online);
    pill.textContent = online
      ? t('app.backOnline', 'Back online')
      : t('app.offline', "You're offline. Showing saved pages.");
    pill.hidden = false;
    if (online) offlineTimer = setTimeout(() => { pill.hidden = true; }, 2500);
  }

  function watchConnection() {
    if (navigator.onLine === false) showConnectionPill(false);
    window.addEventListener('offline', () => showConnectionPill(false));
    window.addEventListener('online', () => {
      if (document.getElementById('app-offline-pill')?.hidden === false) showConnectionPill(true);
    });
  }

  async function boot() {
    recordVisitDay();
    watchConnection();
    if (!('serviceWorker' in navigator)) return;
    try {
      state.registration = await navigator.serviceWorker.register('sw.js', { scope: './' });
    } catch (error) {
      console.warn('[pfuy-app] service worker:', error);
      return;
    }
    await loadConfig();
    if (pushConfigured()) {
      await refreshSubscription();
      if (new URLSearchParams(location.search).has('alerts-test-device')) syncLanguage();
    }
    render();
    // iOS never fires beforeinstallprompt, so offer the hint from here.
    // Browsers without beforeinstallprompt (iPhone, Firefox, Samsung) get the hint from here.
    setTimeout(maybeShowHint, 4000);
  }

  window.pfuyApp = {
    render,
    isStandalone,
    // Exposed for testing in the console.
    _state: state,
  };

  // Keep the subscriber's language in step with the site language, so alerts
  // arrive in whichever language they switched to.
  async function syncLanguage() {
    if (!state.subscribed || !pushConfigured() || !state.registration) return;
    try {
      const sub = await state.registration.pushManager.getSubscription();
      if (!sub) return;
      await fetch(apiUrl('/subscribe'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subscription: sub.toJSON(), lang: currentLang(), topics: subscriberTopics() }),
      });
    } catch (error) { /* offline: next change will retry */ }
  }

  if (window.i18n && window.i18n.onChange) {
    window.i18n.onChange(() => {
      render();
      syncLanguage();
    });
  }

  if (document.readyState === 'complete') boot();
  else window.addEventListener('load', boot);
})();
