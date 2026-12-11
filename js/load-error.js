/*
 * Friendly "couldn't load" panels with a Retry button.
 *
 * Pages call window.pfuyLoadError.show(container, error) when their main data
 * fails to load. Network failures (offline, flaky mobile data) get a plain
 * "check your connection" message; other errors keep their own detail text.
 * While an error panel is on screen, the page reloads itself once the
 * connection comes back.
 */
(function (global) {
  'use strict';

  const COPY = {
    en: {
      offlineTitle: "You're offline",
      offlineText: "We couldn't load this page. Check your connection and try again.",
      errorTitle: "Couldn't load this page",
      errorText: 'Something went wrong while loading. Please try again in a moment.',
      retry: 'Try again',
      inline: "Couldn't load this. Check your connection and try again.",
    },
    es: {
      offlineTitle: 'Sin conexión',
      offlineText: 'No pudimos cargar esta página. Revisá tu conexión y volvé a intentar.',
      errorTitle: 'No se pudo cargar esta página',
      errorText: 'Algo salió mal al cargar. Volvé a intentar en un momento.',
      retry: 'Reintentar',
      inline: 'No se pudo cargar. Revisá tu conexión y volvé a intentar.',
    },
  };

  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const copy = () => COPY[global.i18n?.getLang?.() === 'es' ? 'es' : 'en'];

  // fetch() rejects with a TypeError when the request never reached the server.
  function isNetworkError(error) {
    if (global.navigator && global.navigator.onLine === false) return true;
    if (!error) return false;
    if (error.name === 'TypeError') return true;
    return /failed to fetch|networkerror|load failed|network request failed/i.test(String(error.message || ''));
  }

  let watchingForReconnect = false;
  function reloadWhenOnline() {
    if (watchingForReconnect || !global.addEventListener) return;
    watchingForReconnect = true;
    global.addEventListener('online', () => {
      if (global.document?.querySelector('[data-load-error]')) global.location.reload();
    }, { once: true });
  }

  function markup(error, options = {}) {
    const text = copy();
    const offline = isNetworkError(error);
    const title = offline ? text.offlineTitle : (options.title || text.errorTitle);
    const detail = offline ? text.offlineText : (options.detail || text.errorText);
    const extra = options.extraHtml || '';
    return `<div class="panel glass empty-state load-error" data-load-error role="alert">`
      + `<h2>${escape(title)}</h2><p class="muted">${escape(detail)}</p>`
      + `<p class="load-error-actions"><button type="button" class="action-button load-error-retry" data-load-error-retry>${escape(text.retry)}</button>${extra}</p>`
      + `</div>`;
  }

  function bind(container, options = {}) {
    const button = container?.querySelector('[data-load-error-retry]');
    if (button) {
      button.addEventListener('click', () => {
        if (typeof options.onRetry === 'function') options.onRetry();
        else global.location.reload();
      });
    }
    reloadWhenOnline();
  }

  /**
   * Replace `container`'s content with a friendly error panel.
   * options.title / options.detail are used for non-network errors.
   * options.extraHtml is appended next to the Retry button (e.g. a back link).
   * options.onRetry overrides the default page reload.
   */
  function show(container, error, options = {}) {
    if (!container) return;
    if (error) console.error(error);
    container.innerHTML = markup(error, options);
    bind(container, options);
  }

  /** Short one-line text for status lines that can't hold a panel. */
  function inlineText(error, fallback) {
    return isNetworkError(error) ? copy().inline : (fallback || copy().errorText);
  }

  global.pfuyLoadError = { show, markup, bind, isNetworkError, inlineText };
})(typeof window !== 'undefined' ? window : globalThis);
