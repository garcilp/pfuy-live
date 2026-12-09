// The one Platfighters.uy footer: data sources, the date of the latest recorded
// results, and the main links. Every public page has <footer class="site-footer" data-site-footer>.
(function () {
  const t = (key, fallback) => {
    const value = window.i18n?.t?.(key);
    return value && value !== key ? value : fallback;
  };

  let latestResultDate = '';

  function render() {
    const footer = document.querySelector('footer[data-site-footer]');
    if (!footer) return;
    const date = latestResultDate && window.i18n?.formatDate
      ? window.i18n.formatDate(latestResultDate)
      : latestResultDate;
    const links = [
      ['players.html', 'nav.players', 'Players'],
      ['characters.html', 'nav.characters', 'Characters'],
      ['events.html', 'nav.events', 'Events'],
      ['rankings.html', 'nav.rankings', 'Rankings']
    ];
    footer.innerHTML = `
      <p class="site-footer__data">${t('footer.source', 'Data from start.gg, parry.gg & challonge')}${date ? ` · ${t('footer.through', 'Results through')} <time datetime="${latestResultDate}">${date}</time>` : ''}</p>
      <ul class="site-footer__links">${links.map(([href, key, label]) => `<li><a href="${href}">${t(key, label)}</a></li>`).join('')}</ul>`;
  }

  function init() {
    render();
    window.i18n?.onChange?.(render);
    window.SiteData?.loadCounts?.().then(counts => {
      latestResultDate = counts.latestResultDate || '';
      render();
    }).catch(() => {});
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
