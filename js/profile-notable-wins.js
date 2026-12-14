// Player profile "Notable wins" box.
// Wins are ranked by how strong the opponent was going into that event: their Skill
// (TrueSkill) rank before the event started, from data/rankings/player-history/<game>/match-ranks.json.
// A win is notable when that rank is inside the game's cut-off. Upset factors and top 8
// rounds become pills.
(function (global) {
  'use strict';

  // Same cut-offs as the Explorer diagnostics: Ultimate 12, Melee 8, every other game 6.
  // A win is notable up to a top 20 Skill rank at the time; the full box filters to 10, 15 or 20.
  const CUTOFFS = [10, 15, 20];
  const MAX_CUTOFF = 20;
  const AMATEUR = /\b(?:bracket\s*b|categoria\s*b|cat\s*b|amateur|singles\s*b|categoria\s*bits|falsa\s*b)\b/i;

  const rankFiles = new Map();
  // Remembered per player + game so re-renders (language, theme, other panels) keep the choice.
  const periodChoice = new Map();
  const cutoffChoice = new Map();
  const openChoice = new Map();

  function loadMatchRanks(game) {
    if (!rankFiles.has(game)) {
      rankFiles.set(game, fetch(`data/rankings/player-history/${encodeURIComponent(game)}/match-ranks.json`)
        .then(response => (response.ok ? response.json() : null))
        .then(json => ({ events: json?.events || {}, leaders: json?.leaders || {} }))
        .catch(() => ({ events: {}, leaders: {} })));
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

  // Top 8 rounds get a pill. Pools have their own semis and finals, so they don't count.
  function stageOf(round, phase) {
    const text = String(round || '').toLowerCase();
    if (/pool/.test(String(phase || '').toLowerCase())) return '';
    if (/grand final/.test(text)) return 'Grand Final';
    if (/winners final/.test(text)) return 'Winners Final';
    if (/losers final/.test(text)) return 'Losers Final';
    if (/winners semi/.test(text)) return 'Winners Semi-Final';
    if (/losers semi/.test(text)) return 'Losers Semi-Final';
    if (/losers quarter/.test(text)) return 'Losers Quarter-Final';
    return '';
  }

  function collectWins(game, matchRanks) {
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
        // Entries are [rank, score] (older files: a bare rank).
        const entry = opponentId ? matchRanks.events[eventKey]?.[opponentId] : null;
        const rank = Number(Array.isArray(entry) ? entry[0] : entry) || 0;
        const score = Array.isArray(entry) ? Number(entry[1]) || 0 : 0;
        const leader = Number(matchRanks.leaders[eventKey]) || 0;
        // How close the opponent was to the #1's Skill then; raw scores grow over the years.
        const strength = rank > 0 && score > 0 && leader > 0 ? Math.min(1, score / leader) : 0;
        const characters = {};
        for (const played of set.games || []) {
          if (played.opponentCharacter) characters[played.opponentCharacter] = (characters[played.opponentCharacter] || 0) + 1;
        }
        const own = Number(set.ownEventSeed ?? set.ownSeed) || 0;
        const opp = Number(set.opponentEventSeed ?? set.opponentSeed) || 0;
        const upsetFactor = own > 0 && opp > 0 && own > opp ? seedTier(own) - seedTier(opp) : 0;
        wins.push({
          opponent, opponentId, rank, strength, characters, date, eventKey,
          event: String(result.event || set.event || '').split(' · ')[0],
          round: set.round || '', phase: set.phase || '', score: set.score || '',
          ownSeed: own, opponentSeed: opp, upsetFactor,
          stage: stageOf(set.round, set.phase),
          stageWeight: stageWeight(set.round, set.phase),
          entrants: Number(result.entrants) || 0,
          place: Number(result.place) || 0,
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
  // Same rank: the opponent who was closer to the #1 at the time first.
  const byStrength = (a, b) => b.strength - a.strength;

  function groupWins(wins, cutoff) {
    const groups = new Map();
    for (const win of wins) {
      // One row per opponent per year: beaten twice in 2024 and six times in 2025 is two rows.
      const year = win.date.slice(0, 4);
      const key = `${year}|${win.opponentId || win.opponent.toLowerCase().replace(/\s+/g, ' ')}`;
      const group = groups.get(key) || { key, year, opponent: win.opponent, opponentId: win.opponentId, meetings: [] };
      group.meetings.push(win);
      groups.set(key, group);
    }
    for (const group of groups.values()) {
      const notable = win => win.rank > 0 && win.rank <= cutoff;
      // The shown win is a notable one when there is any, then the best-ranked opponent.
      group.meetings.sort((a, b) => Number(notable(b)) - Number(notable(a)) || rankValue(a.rank) - rankValue(b.rank) || byStrength(a, b) || significance(a, b) || newestFirst(a, b));
      group.best = group.meetings[0];
      group.rank = group.best.rank;
      group.count = group.meetings.length;
      // Tags and the sub-line describe the best meeting, the one the rank chip refers to.
      group.upset = group.best.upsetFactor >= 1;
      group.stage = group.best.stage;
      // Beaten more than once at the same event (e.g. Winners Final and Grand Final).
      group.sameEvent = group.meetings.filter(win => win.eventKey && win.eventKey === group.best.eventKey).length;
      group.qualifies = notable(group.best);
      group.latest = [...group.meetings].sort(newestFirst)[0];
      // The character they played most in these losses, for the stock icon.
      const played = {};
      for (const win of group.meetings) for (const [name, n] of Object.entries(win.characters)) played[name] = (played[name] || 0) + n;
      group.character = Object.entries(played).sort((a, b) => b[1] - a[1])[0]?.[0] || '';
      group.meetings.sort(newestFirst);
    }
    return [...groups.values()].sort((a, b) => b.year.localeCompare(a.year) || rankValue(a.rank) - rankValue(b.rank)
      || byStrength(a.best, b.best) || significance(a.best, b.best) || b.count - a.count || newestFirst(a.latest, b.latest));
  }

  function periodLabel(period) {
    if (period === 'all') return lx('All time', 'Histórico');
    if (period === '12m') return lx('Last 12 months', 'Últimos 12 meses');
    return period;
  }

  const stageText = stage => ({
    'Grand Final': lx('Grand Final', 'Gran Final'),
    'Winners Final': lx('Winners Final', 'Final de ganadores'),
    'Losers Final': lx('Losers Final', 'Final de perdedores'),
    'Winners Semi-Final': lx('Winners Semi-Final', 'Semifinal de ganadores'),
    'Losers Semi-Final': lx('Losers Semi-Final', 'Semifinal de perdedores'),
    'Losers Quarter-Final': lx('Losers Quarter-Final', 'Cuartos de perdedores')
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

  // The small box shows the short label (GF, WF, ×2) so a row stays on one line.
  const both = (long, short) => `<span class="nw-long">${esc(long)}</span><span class="nw-short">${esc(short)}</span>`;
  const stageShort = stage => ({
    'Grand Final': lx('GF', 'GF'), 'Winners Final': lx('WF', 'FG'), 'Losers Final': lx('LF', 'FP'),
    'Winners Semi-Final': lx('WSF', 'SFG'), 'Losers Semi-Final': lx('LSF', 'SFP'), 'Losers Quarter-Final': lx('LQF', 'CFP')
  }[stage] || '');

  // Upset factor: how many placement tiers separated the two seeds (UF1 and up).
  const upsetTag = group => (group.upset ? `<span class="nw-tag nw-tag-upset" title="${esc(lx(`Upset factor ${group.best.upsetFactor}: seed ${group.best.ownSeed} beat seed ${group.best.opponentSeed}`, `Factor de sorpresa ${group.best.upsetFactor}: seed ${group.best.ownSeed} venció a seed ${group.best.opponentSeed}`))}">UF${group.best.upsetFactor}</span>` : '');
  const stageTag = group => (group.stage ? `<span class="nw-tag nw-tag-stage" title="${esc(stageText(group.stage))}">${both(stageText(group.stage), stageShort(group.stage))}</span>` : '');
  const twiceTag = group => (group.sameEvent > 1 ? `<span class="nw-tag nw-tag-twice" title="${esc(lx(`Beaten ${group.sameEvent} times at this event`, `Vencido ${group.sameEvent} veces en este evento`))}">${both(lx(`×${group.sameEvent} in event`, `×${group.sameEvent} en el evento`), `×${group.sameEvent}`)}</span>` : '');
  const tagsHtml = group => upsetTag(group) + stageTag(group) + twiceTag(group);


  function rowHtml(group, helpers) {
    const name = helpers.nameFor(group.opponentId, group.opponent);
    const link = group.opponentId
      ? `<a class="opponent-link nw-name" href="player.html?player=${encodeURIComponent(group.opponentId)}">${esc(name)}</a>`
      : `<span class="nw-name">${esc(name)}</span>`;
    const tags = tagsHtml(group);
    const best = group.best;
    const sub = `${esc(best.event)}${best.date ? ` <span aria-hidden="true">·</span> ${esc(monthYear(best.date))}` : ''}${best.score ? ` <span aria-hidden="true">·</span> <span class="mono">${esc(best.score)}</span>` : ''}`;
    return `<li class="nw-row" tabindex="0">
      <span class="nw-who">${medal(group.rank)}${stockIcon(helpers.game, group.character, name)}${link}${group.count > 1 ? `<span class="nw-times" title="${esc(lx(`Beaten ${group.count} times in ${group.year}`, `Vencido ${group.count} veces en ${group.year}`))}">×${group.count}</span>` : ''}</span>
      <span class="nw-tags">${tags}</span>
      <small class="nw-sub">${sub}</small>
      <div class="nw-pop" role="tooltip"><ul>${group.meetings.map(meetingLine).join('')}</ul></div>
    </li>`;
  }

  // The rows for a period and cut-off: notable wins grouped by year and player, or the best
  // wins when there are none.
  function rowsFor(wins, period, cutoff) {
    const scoped = wins.filter(win => inPeriod(win, period));
    const notable = scoped.filter(win => win.rank > 0 && win.rank <= cutoff);
    return notable.length
      ? { rows: groupWins(notable, cutoff), fallback: false }
      : { rows: groupWins(scoped, cutoff).slice(0, 10), fallback: scoped.length > 0 };
  }

  const chevron = '<svg class="nw-chevron" viewBox="0 0 16 16" aria-hidden="true"><path d="m3 6 5 5 5-5" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>';

  const fileSlug = value => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  function stockIcon(game, character, name) {
    const initial = esc((character || name || '?')[0]);
    if (!character) return `<span class="nw-stock"><span>${initial}</span></span>`;
    const base = `assets/renders/${esc(game.slug || game.id)}/stocks/`;
    return `<span class="nw-stock" title="${esc(character)}"><span>${initial}</span><img src="${base}${fileSlug(character)}.webp" alt="" loading="lazy" onload="this.previousElementSibling.remove()" onerror="if(!this.dataset.fallback){this.dataset.fallback='1';this.src='${base}other.webp'}else{this.remove()}"></span>`;
  }

  // Rank going into the event as a medal: gold, silver and bronze for the top 3.
  function medal(rank) {
    if (!(rank > 0)) return `<span class="nw-medal is-unranked" title="${esc(lx('No Skill rank yet when they played', 'Sin rango de Skill cuando jugaron'))}">–</span>`;
    return `<span class="nw-medal${rank <= 3 ? ` is-p${rank}` : ''}" title="${esc(lx(`Skill rank #${rank} going into the event`, `Puesto #${rank} de Skill al empezar el evento`))}"><small>#</small>${rank}</span>`;
  }

  const ordinal = n => {
    if (lang() === 'es') return `${n}.º`;
    const tail = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th');
    return `${n}${tail}`;
  };
  const earliestFirst = (a, b) => a.date.localeCompare(b.date) || a.startedAt - b.startedAt;

  // The three highlights of the small box. Ties go to the earliest.
  function picksFor(wins) {
    const ranked = wins.filter(win => win.rank > 0);
    // Best win: the opponent with the highest Skill standing going into the event.
    const best = [...ranked].sort((a, b) => rankValue(a.rank) - rankValue(b.rank) || byStrength(a, b) || earliestFirst(a, b))[0] || null;
    // Biggest upset: the highest upset factor, then the better-ranked opponent.
    const upset = wins.filter(win => win.upsetFactor > 0)
      .sort((a, b) => b.upsetFactor - a.upsetFactor || rankValue(a.rank) - rankValue(b.rank) || earliestFirst(a, b))[0] || null;
    // Deepest win: at the event with the player's best placing (the first time they reached it),
    // the win furthest into the bracket.
    const placed = wins.filter(win => win.place > 0);
    const bestPlace = Math.min(...placed.map(win => win.place));
    const firstDeep = placed.filter(win => win.place === bestPlace).sort(earliestFirst)[0];
    const deep = firstDeep
      ? placed.filter(win => win.eventKey === firstDeep.eventKey)
        .sort((a, b) => b.stageWeight - a.stageWeight || b.startedAt - a.startedAt || rankValue(a.rank) - rankValue(b.rank))[0]
      : null;
    return { best, upset, deep };
  }

  function characterOf(win) {
    return Object.entries(win.characters || {}).sort((a, b) => b[1] - a[1])[0]?.[0] || '';
  }

  function pickHtml(label, win, game, helpers, extra = '') {
    if (!win) return '';
    const name = helpers.nameFor(win.opponentId, win.opponent);
    const pseudo = { upset: win.upsetFactor >= 1, best: win, stage: win.stage, sameEvent: 1 };
    const sub = [extra, esc(win.event), win.round ? esc(roundName(win.round)) : '', win.score ? `<span class="mono">${esc(win.score)}</span>` : '']
      .filter(Boolean).join(' <span aria-hidden="true">·</span> ');
    return `<li class="nw-pick">
      <span class="nw-pick-label">${esc(label)}</span>
      <span class="nw-pick-main">${medal(win.rank)}${stockIcon(game, characterOf(win), name)}<span class="nw-name">${esc(name)}</span>
        <span class="nw-pick-tags">${upsetTag(pseudo)}${stageTag(pseudo)}<span class="nw-year">${esc(win.date.slice(0, 4))}</span></span></span>
      <small class="nw-pick-sub">${sub}</small>
    </li>`;
  }

  // The small box: three highlights; the whole box is a button that opens the full box.
  function renderCompact(root, state) {
    const { game, wins, helpers, full } = state;
    const open = openChoice.get(state.choiceKey) === true;
    const title = `<h2>${esc(lx('Notable wins', 'Victorias destacadas'))}</h2>`;
    if (!wins.length) {
      root.innerHTML = `${title}<p class="muted">${esc(lx('No wins recorded.', 'No hay victorias registradas.'))}</p>`;
      if (full) full.hidden = true;
      return;
    }
    const { best, upset, deep } = picksFor(wins);
    const total = wins.filter(win => win.rank > 0 && win.rank <= MAX_CUTOFF).length;
    root.innerHTML = `<button class="nw-open" type="button" aria-expanded="${open}" aria-controls="notable-wins-full">
      <span class="nw-open-head">${title}${chevron}</span>
      <ul class="nw-picks">
        ${pickHtml(lx('Best win', 'Mejor victoria'), best, game, helpers)}
        ${pickHtml(lx('Biggest upset', 'Mayor sorpresa'), upset, game, helpers)}
        ${pickHtml(lx('Deepest run', 'Mejor resultado'), deep, game, helpers, deep ? `<b>${esc(ordinal(deep.place))}</b>` : '')}
      </ul>
      <span class="nw-open-foot">${esc(open ? lx('Hide details', 'Ocultar detalles')
        : total ? lx(`See all ${total} ${plural(total, 'win', 'wins', 'victoria', 'victorias')} over top 20 players`, `Ver ${plural(total, 'la', 'las', 'la', 'las')} ${total} ${plural(total, 'victoria', 'victorias', 'victoria', 'victorias')} ante jugadores top 20`)
        : lx('See all wins', 'Ver todas las victorias'))}</span>
    </button>`;
    root.querySelector('.nw-open').addEventListener('click', () => {
      const next = openChoice.get(state.choiceKey) !== true;
      openChoice.set(state.choiceKey, next);
      renderCompact(root, state);
      renderFull(state);
      if (next) full?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  }

  // The full box below: period chips and every notable win with its details.
  function renderFull(state) {
    const { game, wins, helpers, full, root } = state;
    if (!full) return;
    if (openChoice.get(state.choiceKey) !== true || !wins.length) {
      full.hidden = true;
      full.innerHTML = '';
      return;
    }
    full.hidden = false;
    const cutoff = cutoffChoice.get(state.choiceKey) || MAX_CUTOFF;
    const periods = periodsFor(wins);
    let period = periodChoice.get(state.choiceKey) || 'all';
    if (!periods.includes(period)) period = 'all';
    const { rows, fallback } = rowsFor(wins, period, cutoff);
    const chips = `<div class="nw-periods" role="group" aria-label="${esc(lx('Period', 'Período'))}">${periods.map(value => `<button class="rivalry-sort-chip nw-period${value === period ? ' active' : ''}" type="button" data-nw-period="${esc(value)}" aria-pressed="${value === period}">${esc(periodLabel(value))}</button>`).join('')}</div>`;
    const cutoffs = `<div class="nw-periods nw-cutoffs" role="group" aria-label="${esc(lx('Opponent rank', 'Puesto del rival'))}">${CUTOFFS.map(value => `<button class="rivalry-sort-chip nw-period${value === cutoff ? ' active' : ''}" type="button" data-nw-cutoff="${value}" aria-pressed="${value === cutoff}">${esc(lx(`Top ${value}`, `Top ${value}`))}</button>`).join('')}</div>`;
    const years = [...new Set(rows.map(group => group.year))];
    const list = rows.length
      ? `${fallback ? `<p class="nw-note muted">${esc(lx(`No wins over top-${cutoff} players${period === 'all' ? '' : ' in this period'}. Best wins:`, `Sin victorias ante jugadores top ${cutoff}${period === 'all' ? '' : ' en este período'}. Mejores victorias:`))}</p>` : ''}
         ${years.map(year => `<h3 class="nw-year-head">${esc(year)}</h3><ul class="nw-list nw-list-full">${rows.filter(group => group.year === year).map(group => rowHtml(group, helpers)).join('')}</ul>`).join('')}`
      : `<p class="muted">${esc(lx('No wins in this period.', 'Sin victorias en este período.'))}</p>`;
    full.innerHTML = `<div class="opponent-history-heading"><div><h2>${esc(lx(`Notable wins · ${game.name || ''}`, `Victorias destacadas · ${game.name || ''}`))}</h2>
      <p class="rivalry-description">${esc(lx(`Wins over players ranked top ${cutoff} in Skill going into the event, by year, best-ranked first.`, `Victorias ante jugadores top ${cutoff} de Skill al empezar el evento, por año, primero los de mejor ranking.`))}</p></div>
      <button class="quiet-button nw-close" type="button">${esc(lx('Close', 'Cerrar'))}</button></div>
      ${chips}${cutoffs}${list}`;
    full.querySelectorAll('[data-nw-period]').forEach(button => button.addEventListener('click', () => {
      periodChoice.set(state.choiceKey, button.dataset.nwPeriod);
      renderFull(state);
      full.querySelector(`[data-nw-period="${CSS.escape(button.dataset.nwPeriod)}"]`)?.focus({ preventScroll: true });
    }));
    full.querySelectorAll('[data-nw-cutoff]').forEach(button => button.addEventListener('click', () => {
      cutoffChoice.set(state.choiceKey, Number(button.dataset.nwCutoff));
      renderFull(state);
      full.querySelector(`[data-nw-cutoff="${button.dataset.nwCutoff}"]`)?.focus({ preventScroll: true });
    }));
    full.querySelector('.nw-close').addEventListener('click', () => {
      openChoice.set(state.choiceKey, false);
      renderFull(state);
      renderCompact(root, state);
      root.querySelector('.nw-open')?.focus({ preventScroll: true });
    });
  }

  async function mount(root, game, helpers) {
    if (!root || !game) return;
    root.innerHTML = `<h2>${esc(lx('Notable wins', 'Victorias destacadas'))}</h2><p class="muted">${esc(lx('Loading…', 'Cargando…'))}</p>`;
    const matchRanks = await loadMatchRanks(game.slug || game.id);
    if (!root.isConnected) return;
    const wins = collectWins(game, matchRanks);
    const full = document.getElementById('notable-wins-full');
    const state = { root, full, game, wins, helpers: { ...helpers, game }, choiceKey: `${helpers.playerId}|${game.id}` };
    renderCompact(root, state);
    renderFull(state);
  }

  global.ProfileNotableWins = { mount, CUTOFFS, _collectWins: collectWins, _groupWins: groupWins, _rowsFor: rowsFor, _picksFor: picksFor };
})(typeof window !== 'undefined' ? window : globalThis);
