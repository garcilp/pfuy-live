// Phones: the Players and Events filter dropdowns fold behind one "Filters" button,
// so the list starts right under the search box. The button shows how many filters
// differ from their default value. Desktop keeps the dropdowns visible (CSS).
(function () {
  function init() {
    const row = document.querySelector('.directory-filter-row');
    if (!row || row.dataset.collapsible) return;
    row.dataset.collapsible = 'true';
    row.id = row.id || 'directory-filters';
    const selects = [...row.querySelectorAll('select')];
    const defaults = new Map(selects.map(s => [s, s.querySelector('option[selected]')?.value ?? s.options[0]?.value ?? '']));

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ui-btn ui-btn--ghost directory-filters-toggle';
    btn.setAttribute('aria-expanded', 'false');
    btn.setAttribute('aria-controls', row.id);
    row.before(btn);

    const label = () => window.i18n?.t?.('directory.filters') || 'Filters';
    const update = () => {
      const active = selects.filter(s => s.value !== defaults.get(s)).length;
      btn.innerHTML = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 6h16M7 12h10M10 18h4"/></svg><span>${label()}</span>${active ? `<span class="directory-filters-count">${active}</span>` : ''}`;
    };
    btn.addEventListener('click', () => {
      const open = row.classList.toggle('is-open');
      btn.setAttribute('aria-expanded', String(open));
    });
    selects.forEach(s => s.addEventListener('change', update));
    // Selects populated later (game list) or set from the URL are picked up shortly after load.
    setTimeout(update, 1500);
    window.i18n?.onChange?.(update);
    update();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
