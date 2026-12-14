// Player profile "Notable wins" box.
// Wins are ranked by how strong the opponent was going into that event: their Skill
// (TrueSkill) rank before the event started, from data/rankings/player-history/<game>/match-ranks.json.
// A win is notable when that rank is inside the game's cut-off, or when the opponent is on
// the yearly Power Ranking for that year. Seed upsets and late bracket rounds become tags.
(function (global) {
  'use strict';

  // Same cut-offs as the Explorer diagnostics: Ultimate 12, Melee 8, every other game 6.
  const TOP_CUTOFFS = { ultimate: 12, melee: 8 };
  const cutoffFor = game => TOP_CUTOFFS[game] || 6;
  const SHOW = 5;
  const AMATEUR = /\b(?:bracket\s*b|categoria\s*b|amateur|singles\s*b|categoria\s*bits|falsa\s*b)\b/i;

  const rankFiles = new Map();
  // Remembered per player + game so re-renders (language, theme, other panels) keep the choice.
  const periodChoice = new Map();

  function loadMatchRanks(game) {
    if (!rankFiles.has(game)) {
      rankFiles.set(game, fetch(`data/rankings/player-history/${encodeURIComponent(game)}/match-ranks.json`)
        .then(response => (response.ok ? response.json() : null))
        .then(json => json?.events || {})
        .catch(() => ({})));
    }
    return rankFiles.get(game);
  }

  const lang = () => (global.i18n?.getLang?.() === 'es' ? 'es' : 'en');
  const lx = (en, es) => (lang() === 'es' ? es : en);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const plural = (n, enOne, enOther, esOne, esOther) => (global.i18n?.plural
    ? global.i18n.plural(n, enOne, enOther, esOne, esOther)
    : (lang() === 'es' ? (n === 1 ? esOne : esOther) : (n === 1 ? enOne : enOther)));
  const monthYear = date => {
    if (!date) return '';
    const value = new Date(`${String(date).slice(0, 10)}T00:00:00`);
    return Number.isNaN(value.getTime()) ? '' : value.toLocaleDateString(lang() === 'es' ? 'es-UY' : 'en-US', { month: 'short', year: 'numeric' });
  };
  const roundName = value => (global.i18n?.roundName ? global.i18n.roundName(value) : String(value || ''));

  // Yearly Power Rankings only (seasonal ones are ignored), for one game.
  const yearlyCache = new Map();
  function yearlyRankings(game) {
    const key = [game.id, game.slug].join('|');
    if (yearlyCache.has(key)) return yearlyCache.get(key);
    const all = global.PRBadges?.getAllRankings?.() || [];
    const list = all.filter(ranking => {
      const ids = [ranking.gameId, ranking.game?.id, ranking.game?.slug].filter(Boolean).map(String);
      return ranking.status === 'yearly' && (ids.includes(String(game.id)) || ids.includes(String(game.slug)));
    }).map(ranking => {
      const placements = new Map();
      for (const player of ranking.players || []) {
        const id = String(player.playerId || player.id || '').trim();
        if (id && Number(player.placement) > 0) placements.set(id, Number(player.placement));
      }
      const mentions = new Set((ranking.honorableMentions || [])
        .map(player => String(player?.playerId || player?.id || '').trim()).filter(Boolean));
      const start = ranking.period?.start || ranking.start || '';
      const end = ranking.period?.end || ranking.end || '';
      return { id: ranking.id, title: ranking.title || ranking.name || 'Power Ranking', start, end, year: (start || end).slice(0, 4), placements, mentions };
    }).filter(ranking => ranking.start && ranking.end)
      .sort((a, b) => a.end.localeCompare(b.end));
    if (all.length) yearlyCache.set(key, list);
    return list;
  }

  // The yearly PR for the year the win happened in; after the newest PR, the newest one before the win.
  function rankingFor(list, date) {
    if (!date || !list.length) return null;
    const covering = list.find(ranking => ranking.start <= date && date <= ranking.end);
    if (covering) return covering;
    const earlier = list.filter(ranking => ranking.end < date);
    return earlier.at(-1) || null;
  }

  function prStanding(list, playerId, date) {
    const ranking = rankingFor(list, date);
    if (!ranking || !playerId) return null;
    if (ranking.placements.has(playerId)) return { ranking, placement: ranking.placements.get(playerId) };
    if (ranking.mentions.has(playerId)) return { ranking, placement: 0 };
    return null;
  }

  // Upset factor, as in the profile's Upset wins list: placement tiers between the two event seeds.
  const tierBounds = (() => {
    const bounds = [1, 2, 3, 4, 5];
    for (let step = 2; bounds.at(-1) < 4096; step *= 2) { bounds.push(bounds.at(-1) + step); bounds.push(bounds.at(-1) + step); }
    return bounds;
  })();
  const seedTier = seed => tierBounds.filter(bound => bound <= seed).length - 1;

  // How deep in the bracket a set was played, for tie-breaks: Grand Final first, pools last.
  function stageWeight(round, phase) {
    const text = String(round || '').toLowerCase();
    if (/grand final/.test(text)) return 5;
    if (/(winners|losers) final/.test(text)) return 4;
    if (/semi/.test(text)) return 3;
    if (/quarter/.test(text)) return 2;
    if (/pool/.test(String(phase || '').toLowerCase())) return 0;
    return 1;
  }

  function stageOf(round) {
    const text = String(round || '').toLowerCase();
    if (/grand final/.test(text)) return 'Grand Final';
    if (/winners final/.test(text)) return 'Winners Final';
    if (/losers final/.test(text)) return 'Losers Final';
    return '';
  }

  function collectWins(game, matchRanks, prList) {
    const wins = [];
    for (const result of game.results || []) {
      const date = String(result.date || '').slice(0, 10);
      for (const set of result.sets || []) {
        if (set.outcome !== 'win' || set.opponentExcluded === true) continue;
        const opponent = String(set.opponent || '').trim();
        if (!opponent || /^unknown$/i.test(opponent)) continue;
        const eventKey = set.eventKey || result.eventKey || '';
        if (AMATEUR.test([set.phase, set.event, result.event, String(eventKey).replace(/[_/-]+/g, ' ')].filter(Boolean).join(' '))) continue;
        const opponentId = String(set.opponentPlayerId || '').trim();
        const rank = opponentId ? Number(matchRanks[eventKey]?.[opponentId]) || 0 : 0;
        const own = Number(set.ownEventSeed ?? set.ownSeed) || 0;
        const opp = Number(set.opponentEventSeed ?? set.opponentSeed) || 0;
        const upsetFactor = own > 0 && opp > 0 && own > opp ? seedTier(own) - seedTier(opp) : 0;
        wins.push({
          opponent, opponentId, rank, date, eventKey,
          event: String(result.event || set.event || '').split(' · ')[0],
          round: set.round || '', phase: set.phase || '', score: set.score || '',
          ownSeed: own, opponentSeed: opp, upsetFactor,
          stage: stageOf(set.round),
          stageWeight: stageWeight(set.round, set.phase),
          entrants: Number(result.entrants) || 0,
          pr: prStanding(prList, opponentId, date),
          startedAt: Number(set.startedAt) || 0
        });
      }
    }
    return wins;
  }

  function periodsFor(wins) {
    const years = [...new Set(wins.map(win => win.date.slice(0, 4)).filter(Boolean))].sort().reverse();
    return ['all', '12m', ...years];
  }

  function inPeriod(win, period) {
    if (period === 'all') return true;
    if (period === '12m') {
      const since = new Date();
      since.setFullYear(since.getFullYear() - 1);
      return win.date >= since.toISOString().slice(0, 10);
    }
    return win.date.startsWith(period);
  }

  const newestFirst = (a, b) => b.date.localeCompare(a.date) || b.startedAt - a.startedAt;
  const rankValue = rank => (rank > 0 ? rank : Infinity);
  // Among wins over equally ranked opponents, the most historically significant first:
  // deeper in the bracket, then the bigger event, then the bigger upset.
  const significance = (a, b) => b.stageWeight - a.stageWeight || b.entrants - a.entrants || b.upsetFactor - a.upsetFactor;
  const prValue = pr => (!pr ? Infinity : pr.placement > 0 ? pr.placement : 1000);

  function groupWins(wins, cutoff) {
    const groups = new Map();
    for (const win of wins) {
      const key = win.opponentId || win.opponent.toLowerCase().replace(/\s+/g, ' ');
      const group = groups.get(key) || { key, opponent: win.opponent, opponentId: win.opponentId, meetings: [] };
      group.meetings.push(win);
      groups.set(key, group);
    }
    for (const group of groups.values()) {
      group.meetings.sort((a, b) => rankValue(a.rank) - rankValue(b.rank) || significance(a, b) || newestFirst(a, b));
      group.best = group.meetings[0];
      group.rank = group.best.rank;
      group.pr = group.meetings.map(win => win.pr).filter(Boolean).sort((a, b) => prValue(a) - prValue(b) || b.ranking.end.localeCompare(a.ranking.end))[0] || null;
      group.count = group.meetings.length;
      // Tags and the sub-line describe the best meeting, the one the rank chip refers to.
      group.upset = group.best.upsetFactor >= 1;
      group.stage = group.best.stage;
      group.qualifies = group.meetings.some(win => (win.rank > 0 && win.rank <= cutoff) || win.pr);
      group.latest = [...group.meetings].sort(newestFirst)[0];
      group.meetings.sort(newestFirst);
    }
    return [...groups.values()].sort((a, b) => rankValue(a.rank) - rankValue(b.rank)
      || prValue(a.pr) - prValue(b.pr) || significance(a.best, b.best) || b.count - a.count || newestFirst(a.latest, b.latest));
  }

  function periodLabel(period) {
    if (period === 'all') return lx('All time', 'Histórico');
    if (period === '12m') return lx('Last 12 months', 'Últimos 12 meses');
    return period;
  }

  function prChip(pr) {
    if (!pr) return '';
    const label = pr.placement > 0 ? `PR #${pr.placement}` : 'HM';
    const title = pr.placement > 0
      ? lx(`#${pr.placement} on ${pr.ranking.title} (${pr.ranking.year})`, `#${pr.placement} en ${pr.ranking.title} (${pr.ranking.year})`)
      : lx(`Honorable mention on ${pr.ranking.title} (${pr.ranking.year})`, `Mención honorífica en ${pr.ranking.title} (${pr.ranking.year})`);
    return `<span class="nw-chip nw-chip-pr${pr.placement > 0 ? '' : ' is-hm'}" title="${esc(title)}">${esc(label)}</span>`;
  }

  function rankChip(rank) {
    if (!(rank > 0)) {
      return `<span class="nw-chip nw-chip-rank is-unranked" title="${esc(lx('No Skill rank yet when they played', 'Sin rango de Skill cuando jugaron'))}">${esc(lx('unranked', 'sin rango'))}</span>`;
    }
    return `<span class="nw-chip nw-chip-rank${rank <= 3 ? ' is-top3' : ''}" title="${esc(lx(`Skill rank #${rank} going into the event`, `Puesto #${rank} de Skill al empezar el evento`))}">#${rank}</span>`;
  }

  const stageText = stage => ({
    'Grand Final': lx('Grand Final', 'Gran Final'),
    'Winners Final': lx('Winners Final', 'Final de ganadores'),
    'Losers Final': lx('Losers Final', 'Final de perdedores')
  }[stage] || '');

  function meetingLine(win) {
    const bits = [
      `<b>${esc(win.event || lx('Unknown event', 'Evento sin nombre'))}</b>`,
      esc(monthYear(win.date)),
      win.round ? esc(roundName(win.round)) : '',
      win.score ? `<span class="mono">${esc(win.score)}</span>` : '',
      win.rank > 0 ? esc(lx(`#${win.rank} then`, `#${win.rank} entonces`)) : '',
      win.ownSeed && win.opponentSeed ? esc(lx(`seed ${win.ownSeed} vs ${win.opponentSeed}`, `seed ${win.ownSeed} vs ${win.opponentSeed}`)) : ''
    ].filter(Boolean);
    return `<li>${bits.join(' <span aria-hidden="true">·</span> ')}</li>`;
  }

  function rowHtml(group, helpers) {
    const name = helpers.nameFor(group.opponentId, group.opponent);
    const link = group.opponentId
      ? `<a class="opponent-link nw-name" href="player.html?player=${encodeURIComponent(group.opponentId)}">${esc(name)}</a>`
      : `<span class="nw-name">${esc(name)}</span>`;
    const tags = [
      group.upset ? `<span class="nw-tag nw-tag-upset">${esc(lx('Upset', 'Sorpresa'))}</span>` : '',
      group.stage ? `<span class="nw-tag nw-tag-stage">${esc(stageText(group.stage))}</span>` : ''
    ].join('');
    const best = group.best;
    const sub = `${esc(best.event)}${best.date ? ` <span aria-hidden="true">·</span> ${esc(monthYear(best.date))}` : ''}${best.score ? ` <span aria-hidden="true">·</span> <span class="mono">${esc(best.score)}</span>` : ''}`;
    return `<li class="nw-row" tabindex="0">
      <span class="nw-who">${link}${rankChip(group.rank)}${prChip(group.pr)}${group.count > 1 ? `<span class="nw-times">×${group.count}</span>` : ''}</span>
      <span class="nw-tags">${tags}</span>
      <small class="nw-sub">${group.count > 1 ? `${esc(lx('Best', 'Mejor'))}: ` : ''}${sub}</small>
      <div class="nw-pop" role="tooltip"><ul>${group.meetings.map(meetingLine).join('')}</ul></div>
    </li>`;
  }

  function render(root, state) {
    const { game, wins, helpers, hasYearlyPr } = state;
    const cutoff = cutoffFor(game.slug || game.id);
    const periods = periodsFor(wins);
    const choiceKey = `${helpers.playerId}|${game.id}`;
    let period = periodChoice.get(choiceKey) || 'all';
    if (!periods.includes(period)) period = 'all';
    const scoped = wins.filter(win => inPeriod(win, period));
    const groups = groupWins(scoped, cutoff);
    const notable = groups.filter(group => group.qualifies);
    const fallback = !notable.length && groups.length > 0;
    const rows = fallback ? groups : notable;
    const top3 = scoped.filter(win => win.rank > 0 && win.rank <= 3).length;
    const topN = scoped.filter(win => win.rank > 0 && win.rank <= cutoff).length;
    const prWins = scoped.filter(win => win.pr).length;
    const stat = (value, label, title) => `<div class="nw-stat" title="${esc(title)}"><b>${value}</b><small>${esc(label)}</small></div>`;
    const stats = `<div class="nw-stats">${stat(top3, lx('vs top 3', 'vs top 3'), lx('Sets won against players ranked top 3 in Skill going into the event', 'Sets ganados a jugadores top 3 de Skill al empezar el evento'))}${stat(topN, lx(`vs top ${cutoff}`, `vs top ${cutoff}`), lx(`Sets won against players ranked top ${cutoff} in Skill going into the event`, `Sets ganados a jugadores top ${cutoff} de Skill al empezar el evento`))}${hasYearlyPr ? stat(prWins, lx('vs PR players', 'vs jugadores del PR'), lx('Sets won against players on that year’s Power Ranking, honorable mentions included', 'Sets ganados a jugadores del Power Ranking de ese año, menciones honoríficas incluidas')) : ''}</div>`;
    const chips = periods.length > 2 || wins.length
      ? `<div class="nw-periods" role="group" aria-label="${esc(lx('Period', 'Período'))}">${periods.map(value => `<button class="rivalry-sort-chip nw-period${value === period ? ' active' : ''}" type="button" data-nw-period="${esc(value)}" aria-pressed="${value === period}">${esc(periodLabel(value))}</button>`).join('')}</div>`
      : '';
    const top = rows.slice(0, SHOW), rest = rows.slice(SHOW);
    const restSets = rest.reduce((sum, group) => sum + group.count, 0);
    const list = rows.length
      ? `${fallback ? `<p class="nw-note muted">${esc(lx(`No wins over top-${cutoff} players${period === 'all' ? '' : ' in this period'}. Best wins:`, `Sin victorias ante jugadores top ${cutoff}${period === 'all' ? '' : ' en este período'}. Mejores victorias:`))}</p>` : ''}
         <ul class="nw-list">${top.map(group => rowHtml(group, helpers)).join('')}</ul>
         ${rest.length ? `<details class="nw-more"><summary>${esc(lx(`Show ${rest.length} more ${plural(rest.length, 'opponent', 'opponents', 'rival', 'rivales')} (${restSets} ${plural(restSets, 'win', 'wins', 'victoria', 'victorias')})`, `Ver ${rest.length} ${plural(rest.length, 'rival', 'rivales', 'rival', 'rivales')} más (${restSets} ${plural(restSets, 'victoria', 'victorias', 'victoria', 'victorias')})`))}</summary><ul class="nw-list">${rest.map(group => rowHtml(group, helpers)).join('')}</ul></details>` : ''}`
      : `<p class="muted">${esc(period === 'all' ? lx('No wins recorded.', 'No hay victorias registradas.') : lx('No wins in this period.', 'Sin victorias en este período.'))}</p>`;
    root.innerHTML = `<h2>${esc(lx('Notable wins', 'Victorias destacadas'))}</h2>
      <p class="nw-caption muted">${esc(lx(`Wins over players ranked top ${cutoff} in Skill going into the event${hasYearlyPr ? ', or on that year’s Power Ranking' : ''}. Best-ranked first.`, `Victorias ante jugadores top ${cutoff} de Skill al empezar el evento${hasYearlyPr ? ', o del Power Ranking de ese año' : ''}. Primero los de mejor ranking.`))}</p>
      ${chips}${stats}${list}`;
    root.querySelectorAll('[data-nw-period]').forEach(button => button.addEventListener('click', () => {
      periodChoice.set(choiceKey, button.dataset.nwPeriod);
      render(root, state);
      root.querySelector(`[data-nw-period="${CSS.escape(button.dataset.nwPeriod)}"]`)?.focus({ preventScroll: true });
    }));
  }

  async function mount(root, game, helpers) {
    if (!root || !game) return;
    root.innerHTML = `<h2>${esc(lx('Notable wins', 'Victorias destacadas'))}</h2><p class="muted">${esc(lx('Loading…', 'Cargando…'))}</p>`;
    const matchRanks = await loadMatchRanks(game.slug || game.id);
    if (!root.isConnected) return;
    const prList = yearlyRankings(game);
    const wins = collectWins(game, matchRanks, prList);
    render(root, { game, wins, helpers, hasYearlyPr: prList.length > 0 });
  }

  global.ProfileNotableWins = { mount, cutoffFor, _collectWins: collectWins, _groupWins: groupWins, _rankingFor: rankingFor };
})(typeof window !== 'undefined' ? window : globalThis);
