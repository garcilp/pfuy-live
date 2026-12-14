// Player comparison: the Explorer-style sections of the Compare page (Overview, Wins & losses, Events).
// head-to-head.js owns the page, the filters and the Head-to-head section; it calls
// PlayerCompare.render() with both profiles, the selected game and the period after each change.
// Numbers follow the Ranking Explorer: the same data, the same counted events and the same Skill (TrueSkill) rank.
(function (root) {
  'use strict';

  const STOCK_ALIASES = { ultimate: { 'simon-belmont': 'simon', rob: 'r-o-b', 'sheik-zelda': 'sheik' }, melee: { 'sheik-zelda': 'sheik' }, 'project-plus': { 'sheik-zelda': 'sheik' }, 'rivals-2': { 'la-reina': 'reina' } };
  const HISTORY_SYSTEMS = ['skill', 'placements', 'quality_wins', 'consistency'];
  const STD_PLACES = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257];
  const SHOW = 5;
  const dataCache = new Map();
  let settingsPromise = null;
  let token = 0;
  let last = null;
  const ui = { system: 'skill', eventFilter: 'all', winsBy: 'rank' };

  const lang = () => root.i18n?.getLang?.() === 'es' ? 'es' : 'en';
  const tr = (en, es) => lang() === 'es' ? es : en;
  const locale = () => lang() === 'es' ? 'es-UY' : 'en-US';
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const template = (text, values) => Object.entries(values).reduce((out, [k, v]) => out.replaceAll(`{${k}}`, String(v ?? '')), text);
  const plural = (n, one, other) => (root.i18n?.pluralForm ? root.i18n.pluralForm(n) === 'one' : Number(n) === 1) ? one : other;
  // Count-aware tr: trn(n, ['set', 'sets'], ['set', 'sets']).
  const trn = (n, en, es) => tr(plural(n, en[0], en[1]), plural(n, es[0], es[1]));
  const helpers = () => root.RankingExplorerDiagnostic?.helpers || {};
  function ordinal(n) {
    n = Math.trunc(Number(n) || 0);
    if (lang() === 'es') return `${n}.º`;
    const m = n % 100;
    return `${n}${m >= 11 && m <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th')}`;
  }
  function monthYear(date) {
    if (!date) return '';
    const parsed = new Date(`${date}T00:00:00Z`);
    return Number.isFinite(parsed.getTime()) ? new Intl.DateTimeFormat(locale(), { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(parsed) : date;
  }
  function shortDate(date) {
    if (!date) return '';
    const parsed = new Date(`${date}T00:00:00Z`);
    return Number.isFinite(parsed.getTime()) ? new Intl.DateTimeFormat(locale(), { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(parsed) : date;
  }
  const eventName = row => (helpers().humanEventName || (v => v))(String(row?.tournamentName || row?.eventName || row?.t || ''));
  const roundName = row => (helpers().setRoundName ? helpers().setRoundName(row, tr) : String(row?.roundText || ''));
  const eventKeyOf = row => String(row?.eventId || row?.eventKey || `${row?.date}:${row?.tournamentName || row?.eventName || ''}`);
  const amateur = /(?:\bbracket\s*b\b|\bcategoria\s*b\b|\bcat\s*b\b|\bamateur\b|\bsingles\s*b\b|\bcategoria\s*bits\b|\bfalsa\s*b\b)/i;
  const isAmateur = row => amateur.test([row?.phaseName, row?.phase, row?.eventName, row?.tournamentName, row?.tournamentSlug, row?.eventKey].filter(Boolean).join(' '));
  const isDq = row => Number(row.placement) <= 0 || row.disqualified === true || row.dq === true;
  const slug = name => String(name || '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  // Same file-name rule as the Explorer's stock icons.
  const stockSlug = (game, name) => { const s = String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); return STOCK_ALIASES[game]?.[s] || s; };
  const stockSrc = (game, name) => name ? `assets/renders/${encodeURIComponent(game)}/stocks/${encodeURIComponent(stockSlug(game, name))}.webp` : '';
  const projectedPlace = seed => STD_PLACES.filter(p => p <= seed).at(-1) || 1;

  // ---- Data ---------------------------------------------------------------------------
  function loadGame(game) {
    if (!dataCache.has(game)) {
      const request = fetch(`data/rankings/data/${encodeURIComponent(game)}.json`).then(r => {
        if (!r.ok) throw new Error('Ranking data is not available for this game.');
        return r.json();
      });
      request.catch(() => dataCache.delete(game));
      dataCache.set(game, request);
    }
    return dataCache.get(game);
  }
  function loadSettings() {
    settingsPromise ||= fetch('data/rankings/explorer-settings.json').then(r => r.ok ? r.json() : {}).catch(() => ({}));
    return settingsPromise;
  }

  // Skill rank for the period, computed by the Explorer engine with its default settings.
  function explorerRanks(data, settings, start, end) {
    const engine = root.RankingExplorerEngine;
    const result = engine.calculate(data, { ...engine.DEFAULTS, startDate: start, endDate: end, consistencyThresholds: settings.consistencyThresholds || {} });
    // Ranks use the Skill (TrueSkill) system alone, not the weighted overall.
    const rows = engine.leaderboard(result, engine.DEFAULT_WEIGHTS, ['skill']);
    const rankOf = new Map(), skillOf = new Map();
    for (const row of rows) { rankOf.set(String(row.id), row.scores.skill.rank); skillOf.set(String(row.id), row.scores.skill.rawScore); }
    return { rankOf, skillOf, total: rows.length };
  }

  // Each player's icon is the character they played most in the period (same rule as the Explorer).
  function periodIcons(data, game, start, end, directory) {
    const totals = new Map(), icons = new Map();
    for (const row of data.placements || []) {
      if (!row.character || /^(other|random)/i.test(row.character) || (start && row.date < start) || (end && row.date > end)) continue;
      const pid = String(row.playerId);
      const byChar = totals.get(pid) || new Map();
      byChar.set(row.character, (byChar.get(row.character) || 0) + (Number(row.characterGames) || 1));
      totals.set(pid, byChar);
    }
    for (const [pid, byChar] of totals) {
      const [name] = [...byChar.entries()].sort((a, b) => b[1] - a[1])[0];
      icons.set(pid, { src: stockSrc(game, name), name });
    }
    const fallback = new Map();
    for (const entry of directory || []) {
      const icon = (entry.games || []).find(g => String(g.id || g.slug) === game)?.mostPlayedCharacterIcon;
      if (icon) fallback.set(String(entry.playerId), icon);
    }
    return pid => icons.get(String(pid)) || (fallback.get(String(pid)) ? { src: fallback.get(String(pid)), name: '' } : null);
  }

  // Seeds, character counts and set seeds from the player's profile, keyed by event and set.
  function profileExtras(profile, game) {
    const seeds = new Map(), chars = new Map(), setSeeds = new Map();
    const entry = (profile?.games || []).find(g => String(g.id || g.slug) === game);
    for (const result of entry?.results || []) {
      for (const source of result.sourceEvents?.length ? result.sourceEvents : [result]) {
        if (source.seed) seeds.set(source.eventKey, Number(source.seed));
        if (source.characterCounts && Object.keys(source.characterCounts).length) chars.set(source.eventKey, source.characterCounts);
      }
      if (result.characterCounts && !chars.has(result.eventKey)) chars.set(result.eventKey, result.characterCounts);
      for (const set of result.sets || []) if (set.setId) setSeeds.set(String(set.setId), { own: Number(set.ownEventSeed ?? set.ownSeed) || 0, opp: Number(set.opponentEventSeed ?? set.opponentSeed) || 0 });
    }
    return { seeds, chars, setSeeds };
  }

  // Everything the page shows for one player in the period.
  function playerResults(data, pid, opts) {
    const { start = '', end = '', minEntrants = 4, rankOf = new Map(), extras = { seeds: new Map(), chars: new Map(), setSeeds: new Map() } } = opts;
    const inRange = d => (!start || d >= start) && (!end || d <= end);
    // Events: the same counted events as the ranking (minimum entrants, no amateur brackets, no DQ).
    const groups = new Map();
    for (const row of data.placements || []) {
      if (isAmateur(row) || !inRange(row.date)) continue;
      const key = eventKeyOf(row), g = groups.get(key) || { entrants: 0, players: new Set() };
      g.entrants = Math.max(g.entrants, Number(row.entrants) || 0); g.players.add(String(row.playerId)); groups.set(key, g);
    }
    const placed = new Map();
    for (const row of data.placements || []) {
      if (String(row.playerId) !== pid || isAmateur(row) || isDq(row) || !inRange(row.date)) continue;
      const key = eventKeyOf(row), g = groups.get(key);
      if (!g || Math.max(g.entrants, g.players.size) < minEntrants) continue;
      const prev = placed.get(key);
      if (!prev || Number(row.placement) < Number(prev.placement)) placed.set(key, row);
    }
    const myRank = rankOf.get(pid) || 0;
    const sets = (data.sets || []).filter(s => (String(s.winnerId) === pid || String(s.loserId) === pid) && inRange(s.date)).map(s => {
      const won = String(s.winnerId) === pid, opp = String(won ? s.loserId : s.winnerId);
      const mine = Number(won ? s.winnerScore : s.loserScore), theirs = Number(won ? s.loserScore : s.winnerScore);
      return { ...s, won, opp, oppRank: rankOf.get(opp) || 0, mine, theirs, seed: extras.setSeeds.get(String(s.setId)) };
    }).sort((a, b) => String(b.date).localeCompare(String(a.date)) || (Number(b.timestamp) || 0) - (Number(a.timestamp) || 0));
    const scored = sets.filter(s => s.mine >= 0 && s.theirs >= 0);
    const events = [...placed.entries()].map(([key, row]) => ({
      key, row, date: row.date, place: Number(row.placement), entrants: Number(row.entrants) || 0,
      seed: extras.seeds.get(row.eventKey) || 0, chars: extras.chars.get(row.eventKey) || {}
    })).sort((a, b) => String(b.date).localeCompare(String(a.date)) || (Number(b.row.timestamp) || 0) - (Number(a.row.timestamp) || 0));
    const places = events.map(e => e.place).sort((a, b) => a - b);
    const group = (rows, sorter) => {
      const map = new Map();
      for (const r of rows) { const g = map.get(r.opp) || { opp: r.opp, oppRank: r.oppRank, count: 0, meetings: [] }; g.count++; g.meetings.push(r); map.set(r.opp, g); }
      return [...map.values()].sort(sorter);
    };
    const newest = (a, b) => String(b.meetings[0].date).localeCompare(String(a.meetings[0].date));
    // Wins: best-ranked opponents first, unranked last. Losses: upsets first (lower-ranked, worst
    // first), then players outside the ranking, then higher-ranked players (same order as Diagnostics).
    const lossTier = r => myRank && r.oppRank && r.oppRank < myRank ? 2 : r.oppRank ? 0 : 1;
    const wins = group(sets.filter(s => s.won), (a, b) => (a.oppRank ? 0 : 1) - (b.oppRank ? 0 : 1) || (a.oppRank || 0) - (b.oppRank || 0) || newest(a, b));
    const losses = group(sets.filter(s => !s.won), (a, b) => lossTier(a) - lossTier(b) || (b.oppRank || 0) - (a.oppRank || 0) || newest(a, b));
    // By seed: wins over the best seed they beat, losses by how far below their own seed the
    // winner was (the biggest seed upsets first). Sets without seeds go last.
    const oppSeed = m => m.seed?.opp || 0;
    // Each opponent + seed combination is its own row (J as seed 2 and J as seed 3 are two rows).
    const groupSeeded = (rows, keyOf) => {
      const map = new Map();
      for (const r of rows) { const k = `${r.opp}|${keyOf(r)}`; const g = map.get(k) || { opp: r.opp, oppRank: r.oppRank, count: 0, meetings: [], seedShown: oppSeed(r), ownSeedShown: r.seed?.own || 0 }; g.count++; g.meetings.push(r); map.set(k, g); }
      return [...map.values()];
    };
    const seedOrLast = g => g.seedShown || Infinity, gapOf = g => g.seedShown && g.ownSeedShown ? g.seedShown - g.ownSeedShown : -Infinity;
    const winsBySeed = groupSeeded(sets.filter(s => s.won), oppSeed).sort((a, b) => (seedOrLast(a) - seedOrLast(b)) || newest(a, b));
    const lossesBySeed = groupSeeded(sets.filter(s => !s.won), r => `${oppSeed(r)}/${r.seed?.own || 0}`).sort((a, b) => (gapOf(b) - gapOf(a)) || (b.seedShown - a.seedShown) || newest(a, b));
    const setW = sets.filter(s => s.won).length, setL = sets.length - setW;
    const gameW = scored.reduce((n, s) => n + s.mine, 0), gameL = scored.reduce((n, s) => n + s.theirs, 0);
    const top10 = sets.filter(s => s.oppRank && s.oppRank <= 10), top10W = top10.filter(s => s.won).length;
    const seeded = events.filter(e => e.seed > 0), beat = seeded.filter(e => e.place < projectedPlace(e.seed)).length;
    const upsets = sets.filter(s => s.won && s.seed?.own && s.seed?.opp && s.seed.opp < s.seed.own).length;
    const charTotals = new Map();
    for (const e of events) for (const [c, n] of Object.entries(e.chars)) if (!/^(other|random)/i.test(c)) charTotals.set(c, (charTotals.get(c) || 0) + Number(n));
    const charSum = [...charTotals.values()].reduce((a, b) => a + b, 0);
    const characters = [...charTotals.entries()].sort((a, b) => b[1] - a[1]).map(([name, n]) => ({ name, n, pct: charSum ? Math.round(100 * n / charSum) : 0 }));
    const byOpp = new Map();
    for (const s of sets) { const m = byOpp.get(s.opp) || { opp: s.opp, w: 0, l: 0 }; s.won ? m.w++ : m.l++; byOpp.set(s.opp, m); }
    const opps = [...byOpp.values()], rate = m => m.w / (m.w + m.l);
    const pick = (sorter, filter = () => true) => opps.filter(filter).sort(sorter)[0] || null;
    const matchups = {
      mostBeaten: pick((a, b) => b.w - a.w || a.l - b.l, m => m.w > 0),
      mostLost: pick((a, b) => b.l - a.l || a.w - b.w, m => m.l > 0),
      mostPlayed: pick((a, b) => (b.w + b.l) - (a.w + a.l) || b.w - a.w),
      bestRate: pick((a, b) => rate(b) - rate(a) || (b.w + b.l) - (a.w + a.l), m => m.w + m.l >= 3),
      worstRate: pick((a, b) => rate(a) - rate(b) || (b.w + b.l) - (a.w + a.l), m => m.w + m.l >= 3)
    };
    return {
      pid, myRank, events, sets, wins, losses, winsBySeed, lossesBySeed, setW, setL, rate: sets.length ? Math.round(100 * setW / sets.length) : null,
      gameW, gameL, gameRate: gameW + gameL ? Math.round(100 * gameW / (gameW + gameL)) : null,
      first: places.filter(p => p === 1).length, top3: places.filter(p => p <= 3).length, top8: places.filter(p => p <= 8).length,
      best: places[0] || null, median: places.length ? places[Math.floor((places.length - 1) / 2)] : null,
      tiers: [places.filter(p => p >= 17).length, places.filter(p => p >= 9 && p <= 16).length, places.filter(p => p >= 4 && p <= 8).length, places.filter(p => p >= 2 && p <= 3).length, places.filter(p => p === 1).length],
      top10W, top10L: top10.length - top10W, beat, seeded: seeded.length, upsets, characters, matchups, byOpp,
      form: events.slice(0, 5).reverse()
    };
  }

  // The tale of the tape: grouped rows, with rows where both players are at zero left out.
  function tapeGroups(A, B, ctx) {
    const pct = v => v == null ? '–' : `${v}%`;
    const ord = v => v ? ordinal(v) : '–';
    const ratio = (w, l) => w + l ? w / (w + l) : null;
    const fmtScore = v => v == null ? '–' : Number(v).toLocaleString(locale(), { maximumFractionDigits: 0 });
    const groups = [
      [tr('Ranking', 'Ranking'), [
        [tr('Skill rank', 'Puesto en Habilidad'), A.myRank ? `#${A.myRank}` : '–', B.myRank ? `#${B.myRank}` : '–', A.myRank || null, B.myRank || null, { lower: true, hint: template(trn(ctx.total, ['Skill (TrueSkill) rank for this period, out of {n} ranked player.', 'Skill (TrueSkill) rank for this period, out of {n} ranked players.'], ['Puesto en Habilidad (TrueSkill) en este período, entre {n} jugador rankeado.', 'Puesto en Habilidad (TrueSkill) en este período, entre {n} jugadores rankeados.']), { n: ctx.total }) }],
        [tr('Skill rating', 'Rating de habilidad'), fmtScore(ctx.skillOf.get(A.pid)), fmtScore(ctx.skillOf.get(B.pid)), ctx.skillOf.get(A.pid) ?? null, ctx.skillOf.get(B.pid) ?? null, { hint: tr('Skill (TrueSkill) rating for this period, as in the Ranking Explorer.', 'Rating de Habilidad (TrueSkill) en este período, como en el Explorador de rankings.') }]
      ]],
      [tr('Results', 'Resultados'), [
        [tr('Events', 'Eventos'), A.events.length, B.events.length, A.events.length, B.events.length, {}],
        [tr('Event wins', 'Torneos ganados'), A.first, B.first, A.first, B.first, {}],
        [tr('Top 3', 'Top 3'), A.top3, B.top3, A.top3, B.top3, {}],
        [tr('Top 8', 'Top 8'), A.top8, B.top8, A.top8, B.top8, {}],
        [tr('Best finish', 'Mejor puesto'), ord(A.best), ord(B.best), A.best, B.best, { lower: true }],
        [tr('Median finish', 'Puesto mediano'), ord(A.median), ord(B.median), A.median, B.median, { lower: true }]
      ]],
      [tr('Sets', 'Sets'), [
        [tr('Set win rate', 'Sets ganados'), `${pct(A.rate)} <small>${A.setW}–${A.setL}</small>`, `${pct(B.rate)} <small>${B.setW}–${B.setL}</small>`, A.rate, B.rate, {}],
        [tr('Game win rate', 'Games ganados'), `${pct(A.gameRate)} <small>${A.gameW}–${A.gameL}</small>`, `${pct(B.gameRate)} <small>${B.gameW}–${B.gameL}</small>`, A.gameRate, B.gameRate, {}],
        [tr('Vs top 10', 'Contra el top 10'), `${A.top10W}–${A.top10L}`, `${B.top10W}–${B.top10L}`, ratio(A.top10W, A.top10L), ratio(B.top10W, B.top10L), { zero: !(A.top10W + A.top10L + B.top10W + B.top10L), hint: tr('Sets against players in the Skill top 10 for this period.', 'Sets contra jugadores del top 10 de Habilidad de este período.') }],
        [tr('Seed performance', 'Rendimiento vs. seed'), `${A.beat}<small>/${A.seeded}</small>`, `${B.beat}<small>/${B.seeded}</small>`, A.seeded ? A.beat / A.seeded : null, B.seeded ? B.beat / B.seeded : null, { zero: !(A.seeded + B.seeded), sub: [A.upsets, B.upsets], hint: tr('Events where they finished above the placing their seed projects. Below: wins over a higher seed.', 'Eventos en los que terminaron por encima del puesto que proyecta su seed. Debajo: victorias contra un seed más alto.') }]
      ]]
    ];
    return groups.map(([title, rows]) => [title, rows.filter(r => !r[5].zero && !(Number(r[3]) === 0 && Number(r[4]) === 0) && !(r[3] == null && r[4] == null))]).filter(([, rows]) => rows.length);
  }
  const better = (va, vb, lower) => va == null || vb == null || va === vb ? 0 : (lower ? va < vb : va > vb) ? 1 : -1;

  // ---- Rendering ----------------------------------------------------------------------
  function render(input) {
    const host = input.host;
    if (!host) return;
    const my = ++token;
    last = input;
    host.querySelectorAll('[data-cmp-slot]').forEach(slot => { slot.innerHTML = `<div class="cmp-loading">${esc(tr('Calculating the comparison…', 'Calculando la comparación…'))}</div>`; });
    Promise.all([loadGame(input.game), loadSettings()]).then(([data, settings]) => new Promise(resolve => setTimeout(() => resolve([data, settings]), 0))).then(([data, settings]) => {
      if (my !== token) return;
      const { from, to } = input;
      const end = to || '';
      const ranks = explorerRanks(data, settings, from, end);
      const icons = periodIcons(data, input.game, from, end, input.directory);
      const tag = pid => data.latestTags?.[pid] || (input.directory || []).find(e => String(e.playerId) === String(pid))?.tag || `Player ${pid}`;
      const opts = pid => ({ start: from, end, minEntrants: settings.minEntrants || root.RankingExplorerEngine.DEFAULTS.minEntrants, rankOf: ranks.rankOf, extras: profileExtras(pid === input.a ? input.p1 : input.p2, input.game) });
      const A = playerResults(data, input.a, opts(input.a)), B = playerResults(data, input.b, opts(input.b));
      const ctx = { ...input, data, ranks, icons, tag, A, B, total: ranks.total, skillOf: ranks.skillOf };
      fill(host, 'overview', overviewHtml(ctx));
      fill(host, 'results', resultsHtml(ctx));
      fill(host, 'events', eventsHtml(ctx));
      heroRanks(host, ctx);
      bind(host, ctx);
      loadHistory(host, ctx, my);
    }).catch(error => {
      if (my !== token) return;
      host.querySelectorAll('[data-cmp-slot]').forEach(slot => { slot.innerHTML = `<p class="cmp-empty">${esc(tr('The comparison could not be loaded.', 'No se pudo cargar la comparación.'))} ${esc(lang() === 'es' ? '' : error?.message || '')}</p>`; });
    });
  }
  function fill(host, name, html) { const slot = host.querySelector(`[data-cmp-slot="${name}"]`); if (slot) slot.innerHTML = html; }

  const sideOf = (ctx, pid) => pid === ctx.a ? 'p1' : 'p2';
  function iconHtml(ctx, pid) {
    const icon = ctx.icons(pid);
    return icon?.src ? `<img class="cmp-stock" src="${esc(icon.src)}" alt="" loading="lazy"${icon.name ? ` title="${esc(icon.name)}"` : ''} onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'cmp-stock is-blank'}))">` : '<span class="cmp-stock is-blank" aria-hidden="true"></span>';
  }
  const playerLink = (ctx, pid) => `<a class="cmp-player-link" href="player.html?player=${encodeURIComponent(pid)}">${esc(ctx.tag(pid))}</a>`;
  const eventHref = row => row?.tournamentSlug ? `event.html?tournament=${encodeURIComponent(row.tournamentSlug)}${row.eventKey ? `&event=${encodeURIComponent(row.eventKey)}` : ''}` : '';
  const eventLink = row => { const href = eventHref(row), label = esc(eventName(row)); return href ? `<a href="${esc(href)}">${label}</a>` : label; };
  const rankChip = rank => rank ? `<span class="cmp-rank-chip ${rank <= 3 ? 'is-medal' : ''}">#${rank}</span>` : `<span class="cmp-rank-chip is-unranked" title="${esc(tr('Not eligible for this ranking in the selected period', 'No es elegible para este ranking en el período elegido'))}">${esc(tr('not ranked', 'fuera del ranking'))}</span>`;
  const sectionHead = (title, sub, extra = '') => `<div class="cmp-card-head"><div><h3>${esc(title)}</h3>${sub ? `<p class="cmp-sub">${esc(sub)}</p>` : ''}</div>${extra}</div>`;

  function tapeHtml(ctx) {
    const { A, B } = ctx;
    const groups = tapeGroups(A, B, ctx);
    let la = 0, lb = 0;
    const row = r => {
      const [label, a, b, va, vb, o] = r, w = better(va, vb, o.lower);
      if (w > 0) la++; else if (w < 0) lb++;
      let fa = 0, fb = 0;
      if (va != null && vb != null) {
        if (o.lower) { const ia = va ? 1 / va : 0, ib = vb ? 1 / vb : 0, m = Math.max(ia, ib) || 1; fa = ia / m; fb = ib / m; }
        else { const m = Math.max(va, vb) || 1; fa = va / m; fb = vb / m; }
      }
      const sub = o.sub ? [`<small class="cmp-tape-sub">${esc(template(trn(o.sub[0], ['{n} upset win', '{n} upset wins'], ['{n} victoria sorpresa', '{n} victorias sorpresa']), { n: o.sub[0] }))}</small>`, `<small class="cmp-tape-sub">${esc(template(trn(o.sub[1], ['{n} upset win', '{n} upset wins'], ['{n} victoria sorpresa', '{n} victorias sorpresa']), { n: o.sub[1] }))}</small>`] : ['', ''];
      return `<div class="cmp-tape-row ${w > 0 ? 'lead-a' : w < 0 ? 'lead-b' : 'is-even'}"><b class="cmp-tape-val a">${a}${sub[0]}</b><span class="cmp-tape-bar a"><i style="--f:${fa.toFixed(3)}"></i></span><span class="cmp-tape-label">${esc(label)}${o.hint ? `<span class="cmp-help" tabindex="0" role="img" aria-label="${esc(o.hint)}" data-tip="${esc(o.hint)}">?</span>` : ''}</span><span class="cmp-tape-bar b"><i style="--f:${fb.toFixed(3)}"></i></span><b class="cmp-tape-val b">${b}${sub[1]}</b></div>`;
    };
    const body = groups.map(([title, rows]) => `<div class="cmp-tape-group"><div class="cmp-tape-group-title">${esc(title)}</div>${rows.map(row).join('')}</div>`).join('');
    const rowCount = groups.reduce((n, [, rows]) => n + rows.length, 0), even = Math.max(0, rowCount - la - lb);
    const seg = (cls, n) => n ? `<i class="${cls}" style="flex:${n}"></i>` : '';
    const edgeCaption = template(trn(rowCount, ['Stats led · {n} row', 'Stats led · {n} rows'], ['Estadísticas que lidera · {n} fila', 'Estadísticas que lidera · {n} filas']), { n: rowCount }) + (even ? ` · ${template(trn(even, ['{n} even', '{n} even'], ['{n} empatada', '{n} empatadas']), { n: even })}` : '');
    const edge = `<div class="cmp-edge cmp-tape-edge" title="${esc(tr('How many rows of the tale of the tape each player has the better value in. This is not their set record.', 'En cuántas filas de la tabla cada jugador tiene el mejor valor. No es su historial de sets.'))}"><div class="cmp-edge-top"><span class="p1"><b>${la}</b> ${esc(ctx.tag(A.pid))}</span><span class="cmp-edge-caption">${esc(edgeCaption)}</span><span class="p2">${esc(ctx.tag(B.pid))} <b>${lb}</b></span></div><span class="cmp-edge-bar">${seg('p1', la)}${seg('even', even)}${seg('p2', lb)}</span></div>`;
    return `<section class="cmp-card cmp-tape" aria-label="${esc(tr('Tale of the tape', 'Cara a cara en números'))}">${sectionHead(tr('Tale of the tape', 'Cara a cara en números'), `${ctx.periodLabel} · ${tr('the better value in each row is lit', 'se resalta el mejor valor de cada fila')}`, `<button type="button" class="ui-btn ui-btn--sm cmp-export" data-cmp-export>${esc(tr('Export PNG', 'Exportar PNG'))}</button>`)}${edge}<div class="cmp-tape-head"><span class="p1">${iconHtml(ctx, A.pid)}${esc(ctx.tag(A.pid))}</span><span class="p2">${esc(ctx.tag(B.pid))}${iconHtml(ctx, B.pid)}</span></div>${body}</section>`;
  }

  function finishHtml(ctx) {
    const labels = ['17th+', '9th–16th', '4th–8th', '2nd–3rd', '1st'], labelsEs = ['17.º+', '9.º–16.º', '4.º–8.º', '2.º–3.º', '1.º'];
    const L = lang() === 'es' ? labelsEs : labels;
    const bar = R => `<div class="cmp-finish ${sideOf(ctx, R.pid)}"><div class="cmp-finish-head">${iconHtml(ctx, R.pid)}<strong>${esc(ctx.tag(R.pid))}</strong><span>${esc(template(trn(R.events.length, ['{n} event', '{n} events'], ['{n} evento', '{n} eventos']), { n: R.events.length }))}</span></div>
      ${R.events.length ? `<div class="cmp-finish-bar">${R.tiers.map((n, i) => n ? `<span class="t${5 - i}" style="flex:${n}" title="${esc(L[i])}: ${n}"><b>${n}</b></span>` : '').join('')}</div>` : `<p class="cmp-empty">${esc(tr('No counted events in this period.', 'Sin eventos contados en este período.'))}</p>`}
      ${R.form.length ? `<div class="cmp-form"><span class="cmp-form-label">${esc(tr('Recent form', 'Forma reciente'))}</span>${R.form.map(e => `<span class="cmp-place sm ${placeClass(e.place)}" title="${esc(eventName(e.row))} · ${esc(shortDate(e.date))}"><b>${esc(ordinal(e.place))}</b></span>`).join('')}<span class="cmp-form-arrow">${esc(tr('newest →', 'más reciente →'))}</span></div>` : ''}</div>`;
    return `<section class="cmp-card cmp-finish-card">${sectionHead(tr('Where they finish', 'Dónde terminan'), tr('Every counted event in the period, by placing', 'Cada evento contado del período, por puesto'))}${bar(ctx.A)}${bar(ctx.B)}<div class="cmp-finish-legend">${L.map((l, i) => `<span class="t${5 - i}">${esc(l)}</span>`).join('')}<span class="cmp-finish-better">${esc(tr('better →', 'mejor →'))}</span></div></section>`;
  }
  const placeClass = p => p === 1 ? 'is-gold' : p === 2 ? 'is-silver' : p === 3 ? 'is-bronze' : p <= 8 ? 'is-top8' : '';

  function charactersHtml(ctx) {
    const list = R => {
      const top = R.characters.slice(0, 3);
      return top.length ? `<ul class="cmp-chars ${sideOf(ctx, R.pid)}">${top.map(c => `<li><img src="${esc(stockSrc(ctx.game, c.name))}" alt="" loading="lazy" onerror="this.style.visibility='hidden'"><span>${esc(c.name)}</span><span class="cmp-char-bar"><i style="width:${c.pct}%"></i></span><b>${c.pct}%</b></li>`).join('')}</ul>` : `<p class="cmp-empty">${esc(tr('No character data in this period.', 'Sin datos de personajes en este período.'))}</p>`;
    };
    return `<section class="cmp-card">${sectionHead(tr('Characters', 'Personajes'), tr('Share of reported games in the period', 'Porcentaje de games reportados en el período'))}<div class="cmp-two">${list(ctx.A)}${list(ctx.B)}</div></section>`;
  }

  function historyCardHtml(ctx) {
    const names = { skill: tr('Skill', 'Habilidad'), placements: tr('Placements', 'Puestos'), quality_wins: tr('Quality wins', 'Victorias de calidad'), consistency: tr('Consistency', 'Consistencia') };
    return `<section class="cmp-card cmp-rank-card">${sectionHead(tr('Rank over time', 'Puesto en el tiempo'), tr('Rank after each event · hover a point for details', 'Puesto después de cada evento · pasa el cursor por un punto para ver detalles'), `<div class="cmp-legend"><span class="p1">${esc(ctx.tag(ctx.a))}</span><span class="p2">${esc(ctx.tag(ctx.b))}</span></div>`)}<div class="cmp-chips" role="group" aria-label="${esc(tr('Ranking system', 'Sistema de ranking'))}">${HISTORY_SYSTEMS.map(id => `<button type="button" class="ui-chip ui-chip--sm ${ui.system === id ? 'is-active' : ''}" data-cmp-system="${id}" aria-pressed="${ui.system === id}">${esc(names[id])}</button>`).join('')}</div><div class="cmp-rank-chart" data-cmp-history><div class="cmp-loading">${esc(tr('Loading ranking history…', 'Cargando historial de ranking…'))}</div></div></section>`;
  }

  function overviewHtml(ctx) {
    const note = ctx.allGames ? `<p class="cmp-note">${esc(template(tr('Stats below are for {game}, the game they have played most against each other.', 'Las estadísticas de abajo son de {game}, el juego en el que más se enfrentaron.'), { game: ctx.gameName }))}</p>` : '';
    return `${note}<div class="cmp-grid-overview"><div class="cmp-stack">${tapeHtml(ctx)}${charactersHtml(ctx)}</div><div class="cmp-stack">${historyCardHtml(ctx)}${finishHtml(ctx)}</div></div>`;
  }

  const seedChip = (seed, own) => seed ? `<span class="cmp-rank-chip is-seed" title="${esc(own ? template(tr('Winner seeded {s}, this player seeded {o}', 'Ganador con seed {s}, este jugador con seed {o}'), { s: seed, o: own }) : template(tr('Seeded {s} at that event', 'Seed {s} en ese evento'), { s: seed }))}">${esc(tr('seed', 'seed'))} ${seed}${own ? `<small>/${own}</small>` : ''}</span>` : `<span class="cmp-rank-chip is-unranked">${esc(tr('no seed', 'sin seed'))}</span>`;
  function resultRow(ctx, r, kind) {
    const bySeed = ui.winsBy === 'seed';
    const seedNote = m => bySeed && m.seed?.opp ? template(tr('seed {s}', 'seed {s}'), { s: m.seed.opp }) : '';
    const pop = r.meetings.map(m => `<li>${eventLink(m)}<span>${esc([roundName(m), monthYear(m.date), seedNote(m)].filter(Boolean).join(' · '))}</span><b class="${m.won ? 'is-win' : 'is-loss'}">${m.mine >= 0 && m.theirs >= 0 ? `${m.mine}–${m.theirs}` : (m.won ? tr('W', 'V') : tr('L', 'D'))}</b></li>`).join('');
    return `<li class="cmp-result ${kind}" tabindex="0">${iconHtml(ctx, r.opp)}<span class="cmp-result-name">${playerLink(ctx, r.opp)}</span>${bySeed ? seedChip(r.seedShown, kind === 'is-loss' ? r.ownSeedShown : 0) : rankChip(r.oppRank)}${r.count > 1 ? `<span class="cmp-times">×${r.count}</span>` : ''}<div class="cmp-pop" role="tooltip"><ul>${pop}</ul></div></li>`;
  }
  function listBlock(ctx, title, rows, kind, empty, word) {
    if (!rows.length) return `<div class="cmp-list"><h4>${esc(title)}</h4><p class="cmp-empty">${esc(empty)}</p></div>`;
    const total = rows.reduce((n, r) => n + r.count, 0);
    return `<div class="cmp-list"><h4>${esc(title)}</h4><ul class="cmp-results">${rows.slice(0, SHOW).map(r => resultRow(ctx, r, kind)).join('')}</ul>${rows.length > SHOW ? `<details class="cmp-more"><summary>${esc(template(tr('Show all {n} {word}', 'Ver las {n} {word}'), { n: total, word }))}</summary><ul class="cmp-results">${rows.slice(SHOW).map(r => resultRow(ctx, r, kind)).join('')}</ul></details>` : ''}</div>`;
  }
  function resultsHtml(ctx) {
    const { A, B } = ctx;
    const column = R => `<section class="cmp-card cmp-col ${sideOf(ctx, R.pid)}"><div class="cmp-col-head">${iconHtml(ctx, R.pid)}<strong>${esc(ctx.tag(R.pid))}</strong>${rankChip(R.myRank)}<span class="cmp-col-record">${R.setW}–${R.setL}</span></div><div class="cmp-col-lists">${listBlock(ctx, tr('Best wins', 'Mejores victorias'), ui.winsBy === 'seed' ? R.winsBySeed : R.wins, 'is-win', tr('No wins in this period.', 'Sin victorias en este período.'), lang() === 'es' ? plural(R.setW, 'victoria', 'victorias') : plural(R.setW, 'win', 'wins'))}${listBlock(ctx, tr('Costliest losses', 'Derrotas más costosas'), ui.winsBy === 'seed' ? R.lossesBySeed : R.losses, 'is-loss', tr('No losses in this period.', 'Sin derrotas en este período.'), lang() === 'es' ? plural(R.setL, 'derrota', 'derrotas') : plural(R.setL, 'loss', 'losses'))}</div></section>`;
    const cell = (m, kind) => {
      if (!m) return '<span class="cmp-muted">–</span>';
      // The set record alone says it all (4–1 already reads as "beat them 4 times").
      return `<span class="cmp-mu-cell">${iconHtml(ctx, m.opp)}${playerLink(ctx, m.opp)}<b>${m.w}–${m.l}</b></span>`;
    };
    const muRows = [[tr('Most beaten', 'Más veces vencido'), 'mostBeaten', 'w'], [tr('Most lost to', 'Más veces perdió contra'), 'mostLost', 'l'], [tr('Most played', 'Más enfrentado'), 'mostPlayed', 'p'], [tr('Best win rate', 'Mejor porcentaje'), 'bestRate', 'r', true], [tr('Worst win rate', 'Peor porcentaje'), 'worstRate', 'r', true]];
    const headRow = cls => `<div class="${cls}"><span></span><span class="p1">${esc(ctx.tag(A.pid))}</span><span class="p2">${esc(ctx.tag(B.pid))}</span></div>`;
    const mu = `<section class="cmp-card">${sectionHead(tr('Matchups', 'Rivales frecuentes'), tr('Who each player meets most, and how it goes', 'Contra quién juega más cada uno y cómo le va'))}<div class="cmp-mu-table">${headRow('cmp-mu-head')}${muRows.map(([label, key, kind, min]) => `<div class="cmp-mu-line"><span class="cmp-mu-label">${esc(label)}${min ? `<small>${esc(tr('min. 3 sets', 'mín. 3 sets'))}</small>` : ''}</span>${cell(A.matchups[key], kind)}${cell(B.matchups[key], kind)}</div>`).join('')}</div></section>`;
    const rankOf = pid => ctx.ranks.rankOf.get(pid) || 0;
    const common = [...A.byOpp.keys()].filter(pid => B.byOpp.has(pid) && pid !== A.pid && pid !== B.pid).sort((x, y) => (rankOf(x) || 1e9) - (rankOf(y) || 1e9) || ctx.tag(x).localeCompare(ctx.tag(y)));
    const rec = m => `<span class="cmp-rec ${m.w > m.l ? 'is-ahead' : m.w < m.l ? 'is-behind' : 'is-tied'}"><b>${m.w}–${m.l}</b><span class="cmp-rec-bar"><i style="width:${Math.round(100 * m.w / (m.w + m.l))}%"></i></span></span>`;
    const commonRows = common.map(pid => `<li class="cmp-common-row">${iconHtml(ctx, pid)}<span class="cmp-result-name">${playerLink(ctx, pid)}</span>${rankChip(rankOf(pid))}${rec(A.byOpp.get(pid))}${rec(B.byOpp.get(pid))}</li>`);
    const commonCard = `<section class="cmp-card">${sectionHead(tr('Common opponents', 'Rivales en común'), template(trn(common.length, ['{n} opponent both have played', '{n} opponents both have played, best-ranked first'], ['{n} rival que ambos enfrentaron', '{n} rivales que ambos enfrentaron, los mejor ubicados primero']), { n: common.length }))}${common.length ? `${headRow('cmp-common-head')}<ul class="cmp-common">${commonRows.slice(0, 8).join('')}</ul>${commonRows.length > 8 ? `<details class="cmp-more"><summary>${esc(template(tr('Show all {n} common opponents', 'Ver los {n} rivales en común'), { n: commonRows.length }))}</summary><ul class="cmp-common">${commonRows.slice(8).join('')}</ul></details>` : ''}` : `<p class="cmp-empty">${esc(tr('No opponents in common in this period.', 'No tienen rivales en común en este período.'))}</p>`}</section>`;
    const toggle = `<div class="cmp-winsby"><span>${esc(tr('Rank wins and losses by', 'Ordenar victorias y derrotas por'))}</span><div class="cmp-chips" role="group" aria-label="${esc(tr('Rank wins and losses by', 'Ordenar victorias y derrotas por'))}">${[['rank', tr('Skill rank', 'Puesto en Habilidad')], ['seed', tr('Seed at the event', 'Seed en el evento')]].map(([id, label]) => `<button type="button" class="ui-chip ui-chip--sm ${ui.winsBy === id ? 'is-active' : ''}" data-cmp-winsby="${id}" aria-pressed="${ui.winsBy === id}">${esc(label)}</button>`).join('')}</div><small>${esc(ui.winsBy === 'seed' ? tr('Wins: best seed beaten. Losses: biggest seed upsets first (winner’s seed / own seed).', 'Victorias: mejor seed vencido. Derrotas: mayores sorpresas de seed primero (seed del ganador / seed propio).') : tr('Opponents’ Skill rank for the selected period.', 'Puesto en Habilidad de los rivales en el período elegido.'))}</small></div>`;
    return `${toggle}<div class="cmp-two cmp-cols" data-cmp-cols>${column(A)}${column(B)}</div><div class="cmp-two">${mu}${commonCard}</div>`;
  }

  function eventsHtml(ctx) {
    const { A, B } = ctx;
    const byKey = new Map();
    for (const e of [...A.events, ...B.events]) if (!byKey.has(e.key)) byKey.set(e.key, e);
    const evs = [...byKey.values()].sort((x, y) => String(y.date).localeCompare(String(x.date)));
    // Sets they played against each other, by event, to mark the events where they met.
    const meetings = new Map();
    for (const s of A.sets) if (s.opp === B.pid) { const list = meetings.get(eventKeyOf(s)) || []; list.push(s); meetings.set(eventKeyOf(s), list); }
    let aAhead = 0, bAhead = 0, both = 0;
    const side = (e, other, pid) => {
      if (!e) return `<span class="cmp-ev-side is-absent">${esc(tr('did not attend', 'no asistió'))}</span>`;
      const chars = Object.entries(e.chars || {}).sort((x, y) => y[1] - x[1]).slice(0, 2).map(([c]) => `<img src="${esc(stockSrc(ctx.game, c))}" alt="${esc(c)}" title="${esc(c)}" loading="lazy" onerror="this.remove()">`).join('');
      return `<span class="cmp-ev-side ${other && e.place < other.place ? `is-ahead ${sideOf(ctx, pid)}` : ''}"><span class="cmp-place ${placeClass(e.place)}"><b>${esc(ordinal(e.place))}</b></span><span class="cmp-ev-chars">${chars}</span></span>`;
    };
    const rows = evs.map(e => {
      const a = A.events.find(x => x.key === e.key), b = B.events.find(x => x.key === e.key);
      if (a && b) { both++; if (a.place < b.place) aAhead++; else if (b.place < a.place) bAhead++; }
      const met = meetings.get(e.key) || [];
      const metChip = met.length ? `<a class="cmp-met" href="#cmp-h2h-history" data-cmp-jump="h2h" title="${esc(tr('They played each other here', 'Se enfrentaron en este evento'))}"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 2l5 5M14 2l-5 5M5 9l-3 3 2 2 3-3M11 9l3 3-2 2-3-3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>${met.map(s => `<b class="${s.won ? 'p1' : 'p2'}">${s.mine >= 0 && s.theirs >= 0 ? `${s.mine}–${s.theirs}` : (s.won ? tr('W', 'V') : tr('L', 'D'))}</b>`).join(' ')}</a>` : '';
      const filter = a && b ? 'both' : a ? 'a' : 'b';
      return `<li class="cmp-ev-row ${a && b ? 'is-both' : ''}" data-cmp-ev="${filter}">${side(a, b, A.pid)}<span class="cmp-ev-name"><strong>${eventLink(e.row)}</strong><small>${esc(shortDate(e.date))}${e.entrants ? ` · ${esc(template(trn(e.entrants, ['{n} entrant', '{n} entrants'], ['{n} participante', '{n} participantes']), { n: e.entrants }))}` : ''}</small>${metChip}</span>${side(b, a, B.pid)}</li>`;
    });
    const chips = [['all', tr('All events', 'Todos')], ['both', tr('Both attended', 'Ambos asistieron')], ['a', template(tr('Only {p}', 'Solo {p}'), { p: ctx.tag(A.pid) })], ['b', template(tr('Only {p}', 'Solo {p}'), { p: ctx.tag(B.pid) })]];
    const edge = both ? `<div class="cmp-edge"><span class="p1">${esc(ctx.tag(A.pid))} <b>${aAhead}</b></span><span class="cmp-edge-caption">${esc(tr('finished ahead at shared events', 'terminó adelante en eventos compartidos'))}</span><span class="p2"><b>${bAhead}</b> ${esc(ctx.tag(B.pid))}</span></div>` : '';
    return `<section class="cmp-card cmp-events-card">${sectionHead(tr('Placements side by side', 'Puestos lado a lado'), template(trn(B.events.length, ['{a} and {b} event · {both} together · newest first', '{a} and {b} events · {both} together · newest first'], ['{a} y {b} evento · {both} juntos · los más recientes primero', '{a} y {b} eventos · {both} juntos · los más recientes primero']), { a: A.events.length, b: B.events.length, both }), edge)}
      ${rows.length ? `<div class="cmp-chips" role="group" aria-label="${esc(tr('Filter events', 'Filtrar eventos'))}">${chips.map(([id, label]) => `<button type="button" class="ui-chip ui-chip--sm ${ui.eventFilter === id ? 'is-active' : ''}" data-cmp-evfilter="${id}" aria-pressed="${ui.eventFilter === id}">${esc(label)}</button>`).join('')}</div>
      <div class="cmp-ev-head"><span class="p1">${esc(ctx.tag(A.pid))}</span><span></span><span class="p2">${esc(ctx.tag(B.pid))}</span></div>
      <ol class="cmp-ev-list" data-filter="${ui.eventFilter}">${rows.join('')}</ol><button type="button" class="ui-btn ui-btn--sm cmp-ev-more" data-cmp-evmore hidden></button>` : `<p class="cmp-empty">${esc(tr('No counted events in this period.', 'No hay eventos contados en este período.'))}</p>`}
      <p class="cmp-rule">${esc(tr('Counts the same events as the ranking: a minimum number of entrants, no amateur brackets, and a DQ without a set played does not count as attending.', 'Cuenta los mismos eventos que el ranking: un mínimo de participantes, sin brackets amateur, y un DQ sin sets jugados no cuenta como asistencia.'))}</p></section>`;
  }

  // Shows the first rows of the events list that match the filter, with a "Show all" button for the rest.
  function applyEventFilter(host) {
    const list = host.querySelector('.cmp-ev-list'), more = host.querySelector('[data-cmp-evmore]');
    if (!list) return;
    const expanded = list.dataset.expanded === '1';
    let shown = 0, total = 0;
    list.querySelectorAll('.cmp-ev-row').forEach(row => {
      const match = ui.eventFilter === 'all' || row.dataset.cmpEv === ui.eventFilter;
      if (match) total++;
      const visible = match && (expanded || shown < 10);
      if (visible) shown++;
      row.hidden = !visible;
    });
    if (more) { more.hidden = expanded || total <= 10; more.textContent = template(tr('Show all {n} events', 'Ver los {n} eventos'), { n: total }); }
  }

  function heroRanks(host, ctx) {
    host.querySelectorAll('.cmp-hero-rank').forEach(el => el.remove());
    [['.h2h-player.p1 .h2h-identity', ctx.A], ['.h2h-player.p2 .h2h-identity', ctx.B]].forEach(([selector, R]) => {
      const target = host.querySelector(selector);
      if (target && R.myRank) target.insertAdjacentHTML('beforeend', `<span class="cmp-hero-rank" title="${esc(tr('Skill (TrueSkill) rank in this period', 'Puesto en Habilidad (TrueSkill) en este período'))}">#${R.myRank} <small>${esc(tr('skill', 'habilidad'))}</small></span>`);
    });
  }

  // ---- Ranking history chart -----------------------------------------------------------
  async function loadHistory(host, ctx, my) {
    const box = host.querySelector('[data-cmp-history]');
    if (!box || !root.ProfileRankingHistory) return;
    const filters = { system: ui.system, mode: 'historical', start: ctx.from, end: ctx.to };
    try {
      const [sa, sb] = await Promise.all([ctx.a, ctx.b].map(pid => root.ProfileRankingHistory.load(ctx.game, pid, filters).catch(() => [])));
      if (my !== token) return;
      box.innerHTML = chartSvg(ctx, [sa || [], sb || []]);
    } catch { if (my === token) box.innerHTML = `<p class="cmp-empty">${esc(tr('No ranking history in this period.', 'Sin historial de ranking en este período.'))}</p>`; }
  }
  function chartSvg(ctx, series) {
    const all = series.flat().filter(p => p.date && p.rank > 0);
    if (!all.length) return `<p class="cmp-empty">${esc(tr('No ranking history in this period.', 'Sin historial de ranking en este período.'))}</p>`;
    const W = 620, H = 250, L = 38, R = 12, T = 12, B = 26;
    const t = d => Date.parse(`${d}T00:00:00Z`);
    const dates = all.map(p => p.date).sort();
    const tmin = t(ctx.from || dates[0]), tmax = t(ctx.to && ctx.to < todayIso() ? ctx.to : todayIso());
    const maxRank = Math.min(100, Math.max(12, ...all.map(p => p.rank)));
    const y = r => T + (Math.sqrt(Math.min(r, maxRank)) - 1) / (Math.sqrt(maxRank) - 1) * (H - T - B);
    const x = d => L + (t(d) - tmin) / Math.max(1, tmax - tmin) * (W - L - R);
    const grid = [1, 5, 10, 20, 40, 80].filter(v => v <= maxRank).map(v => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end">#${v}</text>`).join('');
    const y0 = new Date(tmin).getUTCFullYear(), y1 = new Date(tmax).getUTCFullYear();
    const ticks = [];
    if (y1 - y0 >= 1) { const step = Math.ceil((y1 - y0) / 7); for (let yr = y0 + 1; yr <= y1; yr += step) ticks.push([`${yr}-01-01`, String(yr)]); }
    else for (let m = 0; m < 12; m += 2) { const d = `${y0}-${String(m + 1).padStart(2, '0')}-01`; if (t(d) >= tmin && t(d) <= tmax) ticks.push([d, new Intl.DateTimeFormat(locale(), { month: 'short', timeZone: 'UTC' }).format(new Date(t(d)))]); }
    const xt = ticks.map(([d, l]) => `<line class="v" x1="${x(d)}" x2="${x(d)}" y1="${T}" y2="${H - B}"/><text x="${x(d)}" y="${H - 8}" text-anchor="middle">${esc(l)}</text>`).join('');
    const band = `<rect class="cmp-chart-band" x="${L}" y="${y(1) - 4}" width="${W - L - R}" height="${y(10) - y(1) + 4}"/><text class="cmp-chart-band-label" x="${W - R - 6}" y="${y(10) - 6}" text-anchor="end">TOP 10</text>`;
    const lines = series.map((pts, i) => {
      const valid = pts.filter(p => p.date && p.rank > 0 && t(p.date) >= tmin);
      if (!valid.length) return '';
      const path = valid.map((p, j) => `${j ? 'L' : 'M'}${x(p.date).toFixed(1)},${y(p.rank).toFixed(1)}`).join('');
      const pid = i ? ctx.b : ctx.a;
      return `<g class="cmp-line ${i ? 'p2' : 'p1'}"><path d="${path}"/>${valid.map(p => `<circle cx="${x(p.date).toFixed(1)}" cy="${y(p.rank).toFixed(1)}" r="3.2"><title>${esc(ctx.tag(pid))} · #${p.rank} · ${esc(eventName({ tournamentName: p.eventName }))} · ${esc(shortDate(p.date))}</title></circle>`).join('')}</g>`;
    }).join('');
    const facts = series.map((pts, i) => {
      const valid = pts.filter(p => p.rank > 0), pid = i ? ctx.b : ctx.a;
      if (!valid.length) return `<div class="cmp-rank-fact ${i ? 'p2' : 'p1'}"><span>${esc(ctx.tag(pid))}</span><b>–</b></div>`;
      const peak = valid.reduce((best, p) => p.rank < best.rank ? p : best), lastPoint = valid.at(-1), firstPoint = valid[0], delta = firstPoint.rank - lastPoint.rank;
      return `<div class="cmp-rank-fact ${i ? 'p2' : 'p1'}"><span>${esc(ctx.tag(pid))}</span><b>${esc(template(tr('Peak #{r}', 'Mejor #{r}'), { r: peak.rank }))}</b><small>${esc(monthYear(peak.date))} · ${esc(template(tr('now #{r}', 'ahora #{r}'), { r: lastPoint.rank }))}${valid.length > 1 ? ` · ${delta === 0 ? esc(tr('no change', 'sin cambios')) : `${delta > 0 ? '▲' : '▼'}${Math.abs(delta)}`}` : ''}</small></div>`;
    }).join('');
    return `<svg class="cmp-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(tr('Rank over time', 'Puesto a lo largo del tiempo'))}">${band}<g class="cmp-chart-grid">${grid}${xt}</g>${lines}</svg><div class="cmp-rank-facts">${facts}</div>`;
  }
  function todayIso() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }

  // ---- Events ------------------------------------------------------------------------
  function bind(host, ctx) {
    host.querySelectorAll('[data-cmp-system]').forEach(button => button.addEventListener('click', () => {
      ui.system = button.dataset.cmpSystem;
      host.querySelectorAll('[data-cmp-system]').forEach(b => { b.classList.toggle('is-active', b === button); b.setAttribute('aria-pressed', String(b === button)); });
      loadHistory(host, ctx, token);
    }));
    host.querySelectorAll('[data-cmp-evfilter]').forEach(button => button.addEventListener('click', () => {
      ui.eventFilter = button.dataset.cmpEvfilter;
      host.querySelectorAll('[data-cmp-evfilter]').forEach(b => { b.classList.toggle('is-active', b === button); b.setAttribute('aria-pressed', String(b === button)); });
      applyEventFilter(host);
    }));
    host.querySelector('[data-cmp-evmore]')?.addEventListener('click', () => { host.querySelector('.cmp-ev-list').dataset.expanded = '1'; applyEventFilter(host); });
    host.querySelector('[data-cmp-export]')?.addEventListener('click', () => exportTape(ctx));
    bindWinsBy(host, ctx);
    applyEventFilter(host);
  }

  function bindWinsBy(host, ctx) {
    host.querySelectorAll('[data-cmp-winsby]').forEach(button => button.addEventListener('click', () => {
      if (ui.winsBy === button.dataset.cmpWinsby) return;
      ui.winsBy = button.dataset.cmpWinsby;
      fill(host, 'results', resultsHtml(ctx));
      bindWinsBy(host, ctx);
    }));
  }

  // ---- Tale of the tape as a PNG -------------------------------------------------------
  function exportTape(ctx) {
    const css = getComputedStyle(document.documentElement), v = name => css.getPropertyValue(name).trim();
    const C = { bg: v('--surface-1') || '#0F1830', bg2: v('--bg') || '#050B1F', text: v('--text') || '#F2F5FA', muted: v('--muted') || '#AEB6C7', line: v('--border-1') || '#2A3A63', p1: v('--player-a') || '#9FD6FF', p2: v('--player-b') || '#F5C542', faint: v('--surface-2') || '#172342' };
    const groups = tapeGroups(ctx.A, ctx.B, ctx);
    const rowCount = groups.reduce((n, [, rows]) => n + rows.length, 0);
    const W = 1080, rowH = 56, top = 250, H = top + rowCount * rowH + groups.length * 44 + 110, scale = 2;
    const canvas = document.createElement('canvas'); canvas.width = W * scale; canvas.height = H * scale;
    const g = canvas.getContext('2d'); g.scale(scale, scale);
    const font = (size, weight = 500, mono = false) => `${weight} ${size}px ${mono ? "'JetBrains Mono', ui-monospace, monospace" : "'Space Grotesk', system-ui, sans-serif"}`;
    const text = (s, x, y, size, color, weight, align = 'left', mono = false) => { g.font = font(size, weight, mono); g.fillStyle = color; g.textAlign = align; g.fillText(String(s), x, y); };
    const round = (x, y, w, h, r, color) => { g.fillStyle = color; g.beginPath(); g.roundRect(x, y, w, h, r); g.fill(); };
    const grad = g.createLinearGradient(0, 0, W, H); grad.addColorStop(0, C.bg2); grad.addColorStop(1, C.bg); g.fillStyle = grad; g.fillRect(0, 0, W, H);
    text('PLATFIGHTERS.UY · ' + tr('TALE OF THE TAPE', 'CARA A CARA EN NÚMEROS'), W / 2, 60, 14, C.muted, 500, 'center', true);
    text(ctx.tag(ctx.a), W / 2 - 40, 130, 52, C.p1, 700, 'right');
    text('vs', W / 2, 124, 24, C.muted, 500, 'center');
    text(ctx.tag(ctx.b), W / 2 + 40, 130, 52, C.p2, 700, 'left');
    text(`${ctx.gameName} · ${ctx.periodLabel}`, W / 2, 172, 16, C.muted, 500, 'center', true);
    let y = top, la = 0, lb = 0;
    const strip = s => String(s).replace(/<small>(.*?)<\/small>/g, ' $1').replace(/<[^>]+>/g, '');
    for (const [title, rows] of groups) {
      text(title.toUpperCase(), 60, y + 18, 13, C.muted, 500, 'left', true);
      y += 44;
      for (const [label, a, b, va, vb, o] of rows) {
        const w = better(va, vb, o.lower); if (w > 0) la++; else if (w < 0) lb++;
        g.strokeStyle = C.line; g.lineWidth = 1; g.beginPath(); g.moveTo(60, y - 18); g.lineTo(W - 60, y - 18); g.stroke();
        text(strip(a), 60, y + 14, 24, w > 0 ? C.p1 : C.text, 700, 'left', true);
        text(strip(b), W - 60, y + 14, 24, w < 0 ? C.p2 : C.text, 700, 'right', true);
        text(label, W / 2, y + 12, 16, C.muted, 500, 'center');
        let fa = 0, fb = 0;
        if (va != null && vb != null) { if (o.lower) { const ia = va ? 1 / va : 0, ib = vb ? 1 / vb : 0, m = Math.max(ia, ib) || 1; fa = ia / m; fb = ib / m; } else { const m = Math.max(va, vb) || 1; fa = va / m; fb = vb / m; } }
        round(300, y + 2, 150, 10, 5, C.faint); round(300 + 150 * (1 - fa), y + 2, 150 * fa, 10, 5, w > 0 ? C.p1 : C.muted);
        round(W - 450, y + 2, 150, 10, 5, C.faint); round(W - 450, y + 2, 150 * fb, 10, 5, w < 0 ? C.p2 : C.muted);
        y += rowH;
      }
    }
    text(template(trn(la, ['{a} leads {x} row · {b} leads {y}', '{a} leads {x} rows · {b} leads {y}'], ['{a} lidera {x} fila · {b} lidera {y}', '{a} lidera {x} filas · {b} lidera {y}']), { a: ctx.tag(ctx.a), x: la, b: ctx.tag(ctx.b), y: lb }), W / 2, H - 50, 16, C.text, 600, 'center');
    canvas.toBlob(blob => {
      if (!blob) return;
      const url = URL.createObjectURL(blob), link = document.createElement('a');
      link.href = url; link.download = `${slug(ctx.tag(ctx.a))}-vs-${slug(ctx.tag(ctx.b))}-${slug(ctx.periodLabel)}.png`;
      document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    }, 'image/png');
  }

  root.PlayerCompare = { render, rerender: () => last && render(last), playerResults, tapeGroups, explorerRanks, projectedPlace };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.PlayerCompare;
})(typeof window !== 'undefined' ? window : globalThis);
