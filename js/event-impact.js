const impactState = { data: null, slug: '', game: '', metric: 'overall', expanded: new Map(), loadPromise: null };
// Matches the Ranking Explorer's default systems (scripts/build-ranking-impact.js).
const impactMetricKeys = {
  overall: 'impact.overall', skill: 'impact.system.skill', placements: 'impact.system.placements',
  quality_wins: 'impact.system.qualityWins', consistency: 'impact.system.consistency'
};
const impactText = (key, params) => window.i18n.t(key, params);
let impactAvailabilityPromise;
const activityCache = new Map();

async function initializeRankingImpact(eventSlug) {
  impactState.slug = eventSlug;
  impactAvailabilityPromise = fetch('data/ranking-impact/index.json').then(response => response.ok ? response.json() : {}).catch(() => ({}));
  const manifest = await impactAvailabilityPromise;
  if (Array.isArray(manifest[eventSlug]) && manifest[eventSlug].length) {
    addImpactTab();
    const host = document.getElementById('event-impact');
    host.setAttribute('aria-labelledby', 'event-tab-ranking-impact');
  }
  selectEventTabFromLocation();
}

function renderImpactLoading() {
  const host = document.getElementById('event-impact');
  if (!host) return;
  host.innerHTML = `<div class="event-impact-skeleton" role="status" aria-live="polite"><span></span><span></span><span></span><span>${esc(impactText('impact.loading'))}</span></div>`;
}

async function ensureRankingImpactLoaded() {
  if (impactState.data || impactState.loadPromise) return impactState.loadPromise;
  renderImpactLoading();
  impactState.loadPromise = (async () => {
    try {
      const response = await fetch('data/ranking-impact/' + encodeURIComponent(impactState.slug) + '.json');
      if (!response.ok) throw new Error(impactText('impact.unavailable'));
      const data = await response.json();
      const games = [...new Set((currentEvent.subEvents || []).map(s => s.gameSlug))].filter(g => data[g]);
      if (!games.length) throw new Error(impactText('impact.unavailable'));
      Object.assign(impactState, { data, games, game: games[0], metric: 'overall' });
      renderRankingImpact();
    } catch (error) {
      const host = document.getElementById('event-impact');
      if (host) host.innerHTML = `<div class="event-impact-error" role="alert"><p class="eyebrow mono">${esc(impactText('impact.label'))}</p><h2>${esc(impactText('impact.errorTitle'))}</h2><p class="muted">${esc(error.message || impactText('impact.unavailable'))}</p></div>`;
    } finally { impactState.loadPromise = null; }
  })();
  return impactState.loadPromise;
}

function impactURL(player) {
  // Opens the Ranking Explorer as it stood after this event; a system tab
  // shows that system alone.
  const query = new URLSearchParams({ section: 'systems', system: 'explorer', game: impactState.game, event: impactState.slug });
  if (impactState.metric !== 'overall') query.set('xs', impactState.metric);
  if (player) query.set('player', player);
  return 'rankings.html?' + query;
}

function openImpactDiagnostic(link) {
  const dialog = document.createElement('dialog');
  dialog.className = 'impact-diagnostic-host';
  const label = impactText('impact.diagnostic');
  dialog.setAttribute('aria-label', label);
  const frame = document.createElement('iframe');
  frame.title = label;
  frame.src = link.href + '&embed=1';
  frame.addEventListener('load', () => {
    try {
      frame.contentDocument?.getElementById('modal-close-btn')?.addEventListener('click', () => {
        if (dialog.open) dialog.close();
      }, { once: true });
    } catch {}
  });
  dialog.append(frame);
  document.body.append(dialog);
  function onMessage(event) {
    if (event.origin !== location.origin || event.source !== frame.contentWindow) return;
    if (event.data === 'pfuy-diagnostic-closed') dialog.close();
  }
  window.addEventListener('message', onMessage);
  dialog.addEventListener('close', () => { window.removeEventListener('message', onMessage); dialog.remove(); link.focus({ preventScroll: true }); }, { once: true });
  dialog.showModal();
}

function impactTabs(kind, entries, selected, label, segmented = false) {
  return `<div class="impact-tabs ${segmented ? 'impact-game-tabs' : 'impact-metric-tabs'}" role="tablist" aria-label="${esc(label)}">${entries.map(([key, name]) =>
    `<button type="button" id="impact-${kind}-${esc(key)}" role="tab" data-${kind}="${esc(key)}" ${key === 'overall' ? 'title="' + esc(impactText('impact.weights')) + '"' : ''} aria-controls="impact-${kind}-panel" aria-selected="${selected === key}" tabindex="${selected === key ? 0 : -1}">${esc(name)}</button>`
  ).join('')}</div>`;
}

function impactDelta(p) {
  if (p.after == null) return '';
  const isNew = p.before == null;
  const up = p.delta > 0;
  const label = impactText(isNew ? 'impact.newLabel' : !p.delta ? 'rankings.move.flat' : up ? 'rankings.move.rankUp' : 'rankings.move.rankDown', { n: Math.abs(p.delta) });
  const symbol = isNew ? impactText('rankings.move.new') : p.delta ? (up ? '▲' : '▼') + Math.abs(p.delta) : '–';
  const direction = isNew ? 'new' : p.delta ? (up ? 'up' : 'down') : 'flat';
  return `<small class="rank-movement" data-direction="${direction}" aria-label="${esc(label)}" title="${esc(label)}">${esc(symbol)}</small>`;
}

function impactPill(rank) {
  if (!rank) return '–';
  const tier = rank <= 3 ? 'medal-' + rank : rank <= 10 ? 'top-ten' : rank <= 25 ? 'top-quarter' : '';
  return `<b class="rank-pill ${tier}">#${rank}</b>`;
}

function eventCharacterIcon(playerId) {
  for (const subEvent of currentEvent.subEvents || []) {
    if (subEvent.gameSlug !== impactState.game) continue;
    const standing = (subEvent.standings || []).find(row => String(row.playerId) === String(playerId));
    if (standing?.character?.stockIcon) return standing.character.stockIcon;
  }
  const profile = playerDirectoryMap.get(String(playerId));
  return profile?.games.find(game => game.slug === impactState.game)?.mostPlayedCharacterIcon || '';
}

function impactRow(p, { detail = '', played = false } = {}) {
  const icon = eventCharacterIcon(p.id);
  const avatar = `<span aria-hidden="true" class="rank-avatar">${esc(Array.from(p.tag)[0] || '?')}${icon ? `<img src="${esc(icon)}" alt="" loading="lazy" onload="this.classList.add('is-loaded')" onerror="this.remove()">` : ''}</span>`;
  const score = p.scoreDelta == null ? '' : impactText('impact.score', { n: (p.scoreDelta > 0 ? '+' : '') + p.scoreDelta.toLocaleString(lang() ? 'es-UY' : 'en-US') });
  const rankText = played ? `<span class="impact-rank-pair mono">${p.before ? '#' + p.before : '–'} → ${p.after ? '#' + p.after : '–'}</span>` : `<span class="impact-rank mono" title="${esc(score)}">${impactPill(p.after)}</span>`;
  return `<a class="impact-row ${played ? 'impact-row-played' : ''}" data-diagnostic aria-description="${esc(score)}" href="${esc(impactURL(p.id))}"><span class="impact-identity">${avatar}<strong title="${esc(p.tag)}">${esc(p.tag)}</strong>${detail ? `<small>${esc(detail)}</small>` : ''}</span><span class="impact-rank-side">${rankText}${impactDelta(p)}</span></a>`;
}

function impactPlace(n) { return lang() ? n + '.º' : ord(n); }

function impactColumn(key, heading, subtitle, players, rowOptions) {
  const count = impactState.expanded.get(key) || 5;
  const visible = players.slice(0, count);
  const buttonLabel = count === 5 ? impactText('impact.viewAll', { n: players.length }) : count < players.length ? impactText('impact.showMore') : impactText('impact.less');
  return `<article class="impact-column surface-panel"><header class="impact-panel-head"><h3>${esc(heading)}</h3><p class="muted">${esc(subtitle)}</p></header>
    <div id="impact-list-${key}">${visible.map(p => impactRow(p, rowOptions(p))).join('') || `<p class="impact-empty muted">${esc(impactText('impact.none'))}</p>`}</div>
    ${players.length > 5 ? `<button class="impact-expand" data-expand="${key}" aria-expanded="${count > 5}" aria-controls="impact-list-${key}">${esc(buttonLabel)} <span aria-hidden="true">${count >= players.length ? '⌃' : '›'}</span></button>` : ''}</article>`;
}

async function attendanceWindow(game, baseline, eventDate) {
  if (activityCache.has(game + '/' + baseline.slug + '/' + eventDate)) return activityCache.get(game + '/' + baseline.slug + '/' + eventDate);
  const promise = (async () => {
    const [indexResponse, gameIndexResponse] = await Promise.all([fetch('data/events-index.json'), fetch('data/rankings/data/index.json')]);
    if (!indexResponse.ok || !gameIndexResponse.ok) throw new Error(impactText('impact.activityUnavailable'));
    const [events, gameIndex] = await Promise.all([indexResponse.json(), gameIndexResponse.json()]);
    const file = gameIndex.games?.find(item => item.slug === game)?.file;
    if (!file) throw new Error(impactText('impact.activityUnavailable'));
    const response = await fetch('data/rankings/data/' + encodeURIComponent(file));
    if (!response.ok) throw new Error(impactText('impact.activityUnavailable'));
    const data = await response.json();
    if (!Array.isArray(data.sets) || !Array.isArray(data.placements)
      || (!data.sets.length && !data.placements.length)
      || !data.sets.every(set => set.eventId && set.winnerId && set.loserId)
      || !data.placements.every(row => row.eventId && row.playerId)) throw new Error(impactText('impact.activityUnavailable'));
    const previousIds = new Set(events.filter(event => event.tournamentSlug === baseline.slug && event.gameSlug === game).map(event => String(event.id)));
    if (!previousIds.size) throw new Error(impactText('impact.activityUnavailable'));
    const before = new Date(eventDate + 'T12:00:00Z');
    if (Number.isNaN(before.getTime())) throw new Error(impactText('impact.activityUnavailable'));
    const cutoff = new Date(before); cutoff.setUTCMonth(cutoff.getUTCMonth() - 6);
    const active = new Set();
    const recentIds = new Set(events.filter(event => event.gameSlug === game && event.date >= cutoff.toISOString().slice(0, 10) && event.date < eventDate).map(event => String(event.id)));
    const qualifies = id => previousIds.has(String(id)) || recentIds.has(String(id));
    for (const set of data.sets) if (qualifies(set.eventId)) {
      active.add(String(set.winnerId)); active.add(String(set.loserId));
    }
    for (const row of data.placements) if (qualifies(row.eventId)) active.add(String(row.playerId));
    const recent = new Set();
    for (const set of data.sets) if (recentIds.has(String(set.eventId))) {
      recent.add(String(set.winnerId)); recent.add(String(set.loserId));
    }
    for (const row of data.placements) if (recentIds.has(String(row.eventId))) recent.add(String(row.playerId));
    return { active, recent };
  })();
  activityCache.set(game + '/' + baseline.slug + '/' + eventDate, promise);
  try { return await promise; } catch (error) { activityCache.delete(game + '/' + baseline.slug + '/' + eventDate); throw error; }
}

async function renderRankingImpact() {
  const host = document.getElementById('event-impact');
  if (!host || !impactState.data) return;
  const { game, metric, games, data } = impactState;
  const block = data[game];
  if (!block?.metrics?.[metric]) return;
  host.setAttribute('aria-labelledby', 'event-tab-ranking-impact');
  host.innerHTML = `<div class="event-impact-skeleton" role="status"><span></span><span></span><span></span><span>${esc(impactText('impact.activityLoading'))}</span></div>`;
  let activity;
  try { activity = await attendanceWindow(game, block.baseline, currentEvent.date); }
  catch (error) {
    host.innerHTML = `<div class="event-impact-error" role="alert"><p class="eyebrow mono">${esc(impactText('impact.label'))}</p><h2>${esc(impactText('impact.errorTitle'))}</h2><p class="muted">${esc(error.message || impactText('impact.activityUnavailable'))}</p></div>`;
    return;
  }
  if (impactState.game !== game || impactState.metric !== metric) return;
  const players = block.metrics[metric].map(([id, before, oldScore, after, score]) => {
    const attendance = block.attendees[id];
    return { id: String(id), tag: playerDirectoryMap.get(String(id))?.tag || block.tags[id] || id, before, after, attendance,
      delta: before != null && after != null ? before - after : 0,
      scoreDelta: oldScore != null && score != null ? Math.round((score - oldScore) * 10) / 10 : null };
  });
  const attendees = players.filter(p => p.attendance);
  const played = attendees.filter(p => p.before !== p.after).sort((a,b) => (a.after ?? Infinity) - (b.after ?? Infinity) || a.tag.localeCompare(b.tag));
  const movers = players.filter(p => !p.attendance && p.delta && p.after != null && p.after <= 100 && activity.recent.has(p.id)).sort((a,b) => a.after - b.after || a.tag.localeCompare(b.tag));
  const arrivals = players.filter(p => p.before == null && p.after != null);
  const cross = players.filter(p => (p.before != null && p.before <= 10) !== (p.after != null && p.after <= 10));
  const thresholds = [...new Set([...arrivals, ...cross])].filter(p => p.attendance || activity.active.has(p.id)).sort((a,b) => (a.after ?? Infinity) - (b.after ?? Infinity) || a.tag.localeCompare(b.tag));
  const climbers = players.filter(p => p.delta > 0 && p.after != null && p.after <= 150).sort((a,b) => b.delta - a.delta || a.after - b.after || a.tag.localeCompare(b.tag));
  const climb = climbers[0];
  const seeded = attendees.filter(p => p.attendance[0] > 0 && p.attendance[1] > 0);
  const placementTier = place => {
    if (place <= 4) return { place, index: place - 1 };
    const level = Math.floor(Math.log2(place - 1));
    const bracket = 2 ** level;
    const upperHalf = place > bracket + bracket / 2;
    return { place: upperHalf ? bracket + bracket / 2 + 1 : bracket + 1, index: 2 * level + (upperHalf ? 1 : 0) };
  };
  const performance = p => placementTier(p.attendance[0]).index - placementTier(p.attendance[1]).index;
  seeded.sort((a,b) => performance(b) - performance(a));
  const expectedSeedPlace = p => impactText('impact.overExpected', {
    seed: p.attendance[0], expected: impactPlace(placementTier(p.attendance[0]).place), place: impactPlace(p.attendance[1])
  });
  const stat = (title, value, desc) => `<article class="impact-stat surface-panel"><span class="eyebrow mono">${esc(impactText(title))}</span><strong>${esc(value)}</strong><small>${esc(desc)}</small></article>`;
  const thresholdText = p => [arrivals.includes(p) && impactText('impact.entered'), cross.includes(p) && impactText(p.after && p.after <= 10 ? 'impact.enterTop' : 'impact.leaveTop')].filter(Boolean).join(' · ');
  const gameTabs = games.map(g => [g, currentEvent.games.find(x => x.slug === g)?.name || g]);
  const metricTabs = Object.entries(impactMetricKeys).map(([k,v]) => [k,impactText(v)]);
  host.innerHTML = `<div class="event-section-head impact-section-head"><div><p class="eyebrow mono">${esc(impactText('impact.label'))}</p><h2>${esc(impactText('impact.title'))}</h2><p class="muted">${esc(impactText('rankings.move.baseline',{event:block.baseline.name,date:fmt(block.baseline.date)}))}</p></div><a class="quiet-button impact-full-link" href="${esc(impactURL())}">${esc(impactText('impact.full'))} →</a></div>
    ${gameTabs.length > 1 ? impactTabs('game',gameTabs,game,impactText('rankings.filter.game'),true) : ''}
    <div role="tabpanel" id="impact-game-panel" aria-labelledby="impact-game-${esc(game)}">
    ${impactTabs('metric',metricTabs,metric,impactText('impact.metric'))}
    <div role="tabpanel" id="impact-metric-panel" aria-labelledby="impact-metric-${esc(metric)}">
    <div class="impact-stats">
    ${climb ? stat('impact.climb','▲ '+climb.delta+' '+climb.tag,'#'+climb.before+' → #'+climb.after+(climb.attendance?.[1] ? ' '+impactText('impact.placing',{place:impactPlace(climb.attendance[1])}) : '')) : ''}
    ${seeded.length ? stat('impact.over',performance(seeded[0]) > 0 ? '▲ '+performance(seeded[0])+' · '+seeded[0].tag : '–', performance(seeded[0]) > 0 ? expectedSeedPlace(seeded[0]) : impactText('impact.none')) : ''}
    ${stat('impact.new',arrivals.length,arrivals.map(p=>p.tag).join(', '))}</div>
    <div class="impact-columns">
    ${impactColumn('Played',impactText('impact.played'),impactText('impact.playedSub'),played,p=>({ played: true, detail: p.attendance[0] ? impactText('impact.seedPlace',{seed:p.attendance[0],place:impactPlace(p.attendance[1])}) : impactPlace(p.attendance[1]) }))}
    ${impactColumn('Movers',impactText('impact.movers'),impactText('impact.moversSub'),movers,()=>({}))}
    <article class="impact-column surface-panel"><header class="impact-panel-head"><h3>${esc(impactText('impact.thresholds'))}</h3></header><div id="impact-list-Thresholds">${thresholds.length ? thresholds.slice(0, impactState.expanded.get('Thresholds') || 5).map(p=>impactRow(p,{detail:thresholdText(p)})).join('') : `<p class="impact-empty muted">${esc(impactText('impact.noTop'))}</p>`}</div>${thresholds.length > 5 ? `<button class="impact-expand" data-expand="Thresholds" aria-expanded="${(impactState.expanded.get('Thresholds')||5)>5}" aria-controls="impact-list-Thresholds">${esc(impactText((impactState.expanded.get('Thresholds')||5) === 5 ? 'impact.viewAll' : (impactState.expanded.get('Thresholds')||5) < thresholds.length ? 'impact.showMore' : 'impact.less',{n:thresholds.length}))} <span aria-hidden="true">›</span></button>` : ''}</article>
    </div></div></div>`;
  host.onclick = event => {
    const tab = event.target.closest('[role=tab]');
    const expand = event.target.closest('[data-expand]');
    const link = event.target.closest('[data-diagnostic]');
    if (tab) {
      if (tab.dataset.game) impactState.game = tab.dataset.game;
      if (tab.dataset.metric) impactState.metric = tab.dataset.metric;
      impactState.expanded.clear(); renderRankingImpact(); document.getElementById(tab.id)?.focus({ preventScroll: true });
    } else if (expand) {
      const key = expand.dataset.expand, current = impactState.expanded.get(key) || 5;
      const total = key === 'Thresholds' ? thresholds.length : key === 'Played' ? played.length : movers.length;
      impactState.expanded.set(key, current >= total ? 5 : current + 10);
      renderRankingImpact(); host.querySelector('[data-expand="'+key+'"]').focus({ preventScroll: true });
    } else if (link && !(event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)) {
      event.preventDefault(); openImpactDiagnostic(link);
    }
  };
  host.onkeydown = event => {
    const tab = event.target.closest('[role=tab]');
    if (!tab || !['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
    event.preventDefault(); const tabs = [...tab.parentElement.children]; let i = tabs.indexOf(tab);
    if (event.key === 'Home') i = 0; else if (event.key === 'End') i = tabs.length-1; else i = (i + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
    tabs[i].click();
  };
}
