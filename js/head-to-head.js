(() => {
  const $ = (selector, root = document) => root.querySelector(selector);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const normalize = value => String(value ?? '').trim().replace(/\s+/g, ' ').toLocaleLowerCase();
  const two = $('#player-two');
  const one = $('#player-one');
  const oneWrap = $('#player-one-wrap');
  const gameSelect = $('#h2h-game');
  const periodBar = $('#cmp-periodbar');
  const phaseSelect = $('#h2h-phase');
  const phaseWrap = phaseSelect.closest('label');
  const status = $('#h2h-status');
  const content = $('#h2h-content');
  const heading = $('#h2h-title');
  const exportButton = $('#h2h-export');
  const params = new URLSearchParams(location.search);
  let directory = [];
  let profiles = new Map();
  let merges = {};
  let current = null;
  let originId = '';
  const selectableOrigin = new URLSearchParams(location.search).get('source') === 'players';
  // One period for the whole page: a preset (all time, a year, the last 6 months) or a custom range.
  const period = { preset: 'all', from: '', to: '' };
  const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const monthsAgo = months => { const d = new Date(); d.setMonth(d.getMonth() - months); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  function setPreset(preset) {
    period.preset = preset;
    if (/^\d{4}$/.test(preset)) { period.from = `${preset}-01-01`; period.to = `${preset}-12-31`; }
    else if (preset === '6m') { period.from = monthsAgo(6); period.to = ''; }
    else { period.from = ''; period.to = ''; }
  }
  (() => {
    const from = params.get('from') || '', to = params.get('to') || '', legacy = params.get('period') || '';
    if (from || to) Object.assign(period, { preset: 'custom', from, to });
    else if (/^\d{4}$/.test(legacy) || legacy === '6m') setPreset(legacy);
  })();
  function periodLabelText() {
    if (period.preset === 'all') return text('All time', 'Todo el historial');
    if (period.preset === '6m') return text('Last 6 months', 'Últimos 6 meses');
    if (/^\d{4}$/.test(period.preset)) return period.preset;
    const fmt = date => date ? new Date(`${date}T00:00:00`).toLocaleDateString(isEs() ? 'es-UY' : 'en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
    if (period.from && period.to) return `${fmt(period.from)} – ${fmt(period.to)}`;
    return period.from ? `${text('From', 'Desde')} ${fmt(period.from)}` : `${text('Through', 'Hasta')} ${fmt(period.to)}`;
  }
  const isEs = () => window.i18n?.getLang?.() === 'es';
  const text = (en, es) => isEs() ? es : en;
  const setWord = count => window.i18n.plural(count, 'set', 'sets');
  const canonical = id => {
    let currentId = String(id || '');
    const seen = new Set();
    while (merges[currentId] && !seen.has(currentId)) { seen.add(currentId); currentId = String(merges[currentId]); }
    return currentId;
  };
  const profilePath = id => {
    const entry = directory.find(item => String(item.playerId) === canonical(id));
    return entry ? `data/profiles/${encodeURIComponent(entry.slug)}.json` : null;
  };
  const compareUrl = () => {
    const next = new URLSearchParams();
    if (originId) next.set('p1', originId);
    if (selectableOrigin) next.set('source', 'players');
    if (two.value) next.set('p2', two.value);
    if (gameSelect.value) next.set('game', gameSelect.value);
    if (period.preset === 'custom') { if (period.from) next.set('from', period.from); if (period.to) next.set('to', period.to); }
    else if (period.preset !== 'all') next.set('period', period.preset);
    if (phaseSelect.value && phaseSelect.value !== 'all') next.set('phase', phaseSelect.value);
    history.replaceState(null, '', `${location.pathname}${next.size ? `?${next}` : ''}`);
  };
  const setStatus = message => { status.textContent = message; };
  const ord = n => (window.i18n?.ordinal ? window.i18n.ordinal(n) : `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th')}`);
  const scorePair = (score, outcome = 'win') => {
    const match = String(score || '').match(/^\s*(\d+)\s*[-–—:]\s*(\d+)\s*$/);
    if (match) return [Number(match[1]), Number(match[2])];
    const legacy = String(score || '').match(/^\s*(\d+)\s*-\s*(\d+)\s*[–—]\s*(\d+)\s*-\s*(\d+)\s*$/);
    if (legacy) {
      const values = legacy.slice(1).map(Number);
      const high = Math.max(...values), low = Math.min(...values);
      return outcome === 'loss' ? [low, high] : [high, low];
    }
    return null;
  };
  const gameAssetSlug = name => String(name || '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const characterAssetAliases = {
    'Mr. Game & Watch': 'mr-game-watch',
    'Pokémon Trainer': 'pokemon-trainer',
    'Pokemon Trainer': 'pokemon-trainer',
    'Pyra & Mythra': 'pyra-mythra',
    'R.O.B.': 'rob'
  };
  const characterAssetSlug = name => characterAssetAliases[name] || gameAssetSlug(name);

  async function load() {
    try {
      const [indexResponse, mergesResponse, opponentsResponse] = await Promise.all([
        fetch('data/profiles/index.json', { cache: 'no-store' }),
        fetch('data/profiles/merges.json', { cache: 'no-store' }),
        fetch('data/profiles/head-to-head-index.json', { cache: 'no-store' })
      ]);
      if (!indexResponse.ok) throw new Error('Player profiles are not available.');
      if (!opponentsResponse.ok) throw new Error('The opponent list is not available. Please republish the site data.');
      directory = await indexResponse.json();
      if (mergesResponse.ok) merges = await mergesResponse.json();
      const opponentIndex = await opponentsResponse.json();
      originId = canonical(params.get('p1') || '');
      if (selectableOrigin) {
        oneWrap.hidden = false;
        one.insertAdjacentHTML('beforeend', directory.slice().sort((a, b) => a.tag.localeCompare(b.tag)).map(entry => `<option value="${esc(entry.playerId)}">${esc(entry.tag)}</option>`).join(''));
        one.value = directory.some(entry => canonical(entry.playerId) === originId) ? originId : '';
        one.addEventListener('change', () => {
          originId = canonical(one.value);
          const verified = new Set((opponentIndex[originId] || []).map(canonical));
          const choices = directory.filter(entry => canonical(entry.playerId) !== originId && verified.has(canonical(entry.playerId))).sort((a, b) => a.tag.localeCompare(b.tag));
          two.innerHTML = `<option value="">${text('Choose opponent', 'Elige oponente')}</option>${choices.map(entry => `<option value="${esc(entry.playerId)}">${esc(entry.tag)}</option>`).join('')}`;
          two.disabled = !originId;
          two.value = '';
          gameSelect.value = '';
          update();
        });
      }
      const verifiedOpponentIds = new Set((opponentIndex[originId] || []).map(canonical));
      const opponents = selectableOrigin
        ? directory.filter(entry => canonical(entry.playerId) !== originId && verifiedOpponentIds.has(canonical(entry.playerId))).sort((a, b) => a.tag.localeCompare(b.tag))
        : directory.filter(entry => canonical(entry.playerId) !== originId && verifiedOpponentIds.has(canonical(entry.playerId))).sort((a, b) => a.tag.localeCompare(b.tag));
      const options = opponents
        .map(entry => `<option value="${esc(entry.playerId)}">${esc(entry.tag)}</option>`).join('');
      two.insertAdjacentHTML('beforeend', options);
      if (selectableOrigin && !originId) two.disabled = true;
      const requestedOpponent = canonical(params.get('p2') || '');
      two.value = opponents.some(entry => canonical(entry.playerId) === requestedOpponent) ? requestedOpponent : '';
      if (params.get('phase')) phaseSelect.value = params.get('phase');
      await update();
    } catch (error) {
      if (window.pfuyLoadError && content) {
        setStatus('');
        content.hidden = false;
        window.pfuyLoadError.show(content, error, { detail: isEs() ? undefined : error.message });
      } else {
        setStatus(error.message || 'Could not load player data.');
      }
    }
  }

  async function fetchProfile(id) {
    const canonicalId = canonical(id);
    if (!canonicalId) return null;
    if (profiles.has(canonicalId)) return profiles.get(canonicalId);
    const path = profilePath(canonicalId);
    if (!path) return null;
    const response = await fetch(path, { cache: 'no-store' });
    if (!response.ok) return null;
    const profile = await response.json();
    profiles.set(canonicalId, profile);
    return profile;
  }

  function populateGames(p1, p2) {
    const second = new Map((p2.games || []).map(game => [String(game.id || game.slug), game]));
    const shared = (p1.games || []).filter(game => second.has(String(game.id || game.slug)));
    const common = shared.map(game => {
      const id = String(game.id || game.slug);
      const sets = intersectSets(p1, p2, id,
        canonical(p1.player.playerId || p1.player.startggPlayerId),
        canonical(p2.player.playerId || p2.player.startggPlayerId));
      return { game, id, sets };
    }).filter(item => item.sets.length > 0);
    const previous = gameSelect.value || params.get('game');
    gameSelect.innerHTML = common.length
      ? `<option value="all">${text('All games', 'Todos los juegos')}</option>${common.map(item => `<option value="${esc(item.id)}">${esc(item.game.name)}</option>`).join('')}`
      : `<option value="">${text('No shared sets', 'No tienen sets en común')}</option>`;
    gameSelect.disabled = common.length === 0;
    if (!common.length) return null;
    const bestMatch = [...common].sort((a, b) => b.sets.length - a.sets.length || a.game.name.localeCompare(b.game.name))[0];
    const validPrevious = previous === 'all' || common.some(item => item.id === previous);
    const defaultGame = common.length === 1 ? common[0].id : 'all';
    gameSelect.value = validPrevious ? previous : defaultGame;
    if (gameSelect.value === 'all') return { id: 'all', name: text('All games', 'Todos los juegos'), primaryGameId: bestMatch.id, games: common };
    const selected = common.find(item => item.id === gameSelect.value);
    return { ...selected.game, id: selected.id, primaryGameId: selected.id, sharedSets: selected.sets };
  }

  // Years either player competed in the selected game(s), newest first, for the period presets.
  function activeYears(p1, p2, gameIds) {
    const years = new Set();
    for (const profile of [p1, p2]) for (const game of profile?.games || []) {
      if (!gameIds.has(String(game.id || game.slug))) continue;
      for (const result of game.results || []) { const year = String(result.date || '').slice(0, 4); if (/^\d{4}$/.test(year)) years.add(year); }
    }
    return [...years].sort().reverse();
  }

  function renderPeriodBar(years) {
    if (!periodBar) return;
    const presets = [['all', text('All time', 'Todo el historial')], ...years.slice(0, 3).map(year => [year, year]), ['6m', text('Last 6 months', 'Últimos 6 meses')]];
    if (/^\d{4}$/.test(period.preset) && !presets.some(([id]) => id === period.preset)) presets.splice(1, 0, [period.preset, period.preset]);
    periodBar.hidden = false;
    periodBar.innerHTML = `<span class="cmp-period-label">${text('Period', 'Período')}</span><div class="cmp-presets" role="group" aria-label="${text('Period', 'Período')}">${presets.map(([id, label]) => `<button type="button" class="ui-chip ${period.preset === id ? 'is-active' : ''}" aria-pressed="${period.preset === id}" data-period="${esc(id)}">${esc(label)}</button>`).join('')}</div><div class="cmp-dates"><label><span>${text('From', 'Desde')}</span><input type="date" data-period-from value="${esc(period.from)}" max="${esc(todayIso())}"></label><span class="cmp-dates-dash" aria-hidden="true">–</span><label><span>${text('To', 'Hasta')}</span><input type="date" data-period-to value="${esc(period.to)}"></label></div>`;
  }

  periodBar?.addEventListener('click', event => {
    const button = event.target.closest('[data-period]');
    if (!button) return;
    setPreset(button.dataset.period);
    update();
  });
  periodBar?.addEventListener('change', event => {
    if (!event.target.matches('[data-period-from], [data-period-to]')) return;
    period.preset = 'custom';
    period.from = periodBar.querySelector('[data-period-from]').value;
    period.to = periodBar.querySelector('[data-period-to]').value;
    if (!period.from && !period.to) period.preset = 'all';
    update();
  });

  function updatePhases(sets) {
    const order = [
      ['pools', text('Pools', 'Pools')],
      ['bracket', text('Bracket', 'Llaves')],
      ['top8', text('Top 8', 'Top 8')],
      ['top3', text('Top 3', 'Top 3')]
    ];
    const available = new Set(sets.map(phaseClass));
    const wanted = phaseSelect.value || params.get('phase') || 'all';
    phaseSelect.innerHTML = `<option value="all">${text('All phases', 'Todas las fases')}</option>`
      + order.filter(([value]) => available.has(value)).map(([value, label]) => `<option value="${value}">${label}</option>`).join('');
    phaseSelect.value = available.has(wanted) ? wanted : 'all';
    phaseSelect.disabled = available.size === 0;
  }

  function allGameSets(profile, gameId) {
    const game = (profile.games || []).find(item => String(item.id || item.slug) === String(gameId));
    return (game?.results || []).flatMap(result => (result.sets || []).map(set => ({ ...set, date: result.date, place: result.place, seed: result.seed, event: result.event, eventKey: result.eventKey })));
  }

  function setGameName(set, profile) {
    const gameId = String(set.gameId || current?.gameId || '');
    return (profile.games || []).find(game => String(game.id || game.slug) === gameId)?.name || gameId || '—';
  }

  function intersectSets(p1, p2, gameId, id1, id2) {
    const p2Sets = allGameSets(p2, gameId);
    const p2ById = new Map(p2Sets.filter(set => set.setId).map(set => [String(set.setId), set]));
    return allGameSets(p1, gameId).filter(set => set.setId && p2ById.has(String(set.setId)))
      .map(set => ({ ...set, mirror: p2ById.get(String(set.setId)) }));
  }

  function phaseClass(set) {
    const phase = normalize(set.phase);
    const round = normalize(set.round);
    if (phase.includes('pool')) return 'pools';
    if (/(grand final|losers final|winners final|third place|3rd place|bronze match|top 3)/.test(round) || phase.includes('top 3')) return 'top3';
    if (/(quarter|semi|top 8|top 16|top 8)/.test(round) || phase.includes('top 8')) return 'top8';
    return 'bracket';
  }

  function applyFilters(sets) {
    const phase = phaseSelect.value;
    const date = set => String(set.date || '');
    return sets.filter(set => (!period.from || date(set) >= period.from) && (!period.to || date(set) <= period.to) && (phase === 'all' || phaseClass(set) === phase));
  }

  function gameResults(set) {
    if (Array.isArray(set.games) && set.games.length) return set.games.map(game => ({
      ...game,
      p1Character: game.character,
      p2Character: game.opponentCharacter,
      p1Won: game.outcome === 'win' ? true : game.outcome === 'loss' ? false : null
    }));
    const score = scorePair(set.score, set.outcome);
    if (!score) return [];
    return Array.from({ length: score[0] + score[1] }, (_, index) => ({ p1Character: null, p2Character: null, p1Won: null, guessed: true, index }));
  }

  function recordStats(sets) {
    let p1Sets = 0, p2Sets = 0, p1Games = 0, p2Games = 0, longest = [0, 0], currentStreak = 0, currentSide = 0;
    let elimination = [0, 0], comebacks = [0, 0], epic = [0, 0], deciders = [0, 0], sweeps = [0, 0];
    let hasGameResults = false;
    let previousGameId = null;
    const chronological = [...sets].sort((a, b) => (Number(a.startedAt) || 0) - (Number(b.startedAt) || 0));
    chronological.forEach(set => {
      const setGameId = String(set.gameId || '');
      if (previousGameId !== null && setGameId && setGameId !== previousGameId) {
        currentStreak = 0;
        currentSide = -1;
      }
      if (setGameId) previousGameId = setGameId;
      const scores = scorePair(set.score, set.outcome);
      if (set.outcome === 'win') p1Sets++; else if (set.outcome === 'loss') p2Sets++;
      if (scores) { p1Games += scores[0]; p2Games += scores[1]; }
      const games = gameResults(set);
      if (games.some(game => game.p1Won !== null)) hasGameResults = true;
      const hasIndividualGameData = Array.isArray(set.games) && set.games.length > 0;
      const isDecisiveNoGameDataSet = !hasIndividualGameData && scores
        && (scores[0] === 0 || scores[1] === 0)
        && (set.outcome === 'win' || set.outcome === 'loss');
      if (games.length && !isDecisiveNoGameDataSet) {
        games.forEach(game => {
          if (game.p1Won === null) {
            currentStreak = 0;
            currentSide = -1;
            return;
          }
          const side = game.p1Won ? 0 : 1;
          currentStreak = side === currentSide ? currentStreak + 1 : 1;
          currentSide = side;
          longest[side] = Math.max(longest[side], currentStreak);
        });
      } else if (isDecisiveNoGameDataSet) {
        const side = set.outcome === 'win' ? 0 : 1;
        const consecutiveWins = Math.max(...scores);
        currentStreak = side === currentSide ? currentStreak + consecutiveWins : consecutiveWins;
        currentSide = side;
        longest[side] = Math.max(longest[side], currentStreak);
      } else {
        currentStreak = 0;
        currentSide = -1;
      }
      const parsed = scores || [0, 0];
      const winner = set.outcome === 'win' ? 0 : set.outcome === 'loss' ? 1 : -1;
      if (winner >= 0) {
        const round = normalize(set.round);
        const hasGrandFinalReset = chronological.some(candidate => candidate.eventKey === set.eventKey && normalize(candidate.round).includes('grand final reset'));
        const isElimination = String(set.bracketType || '').toUpperCase().includes('SINGLE_ELIMINATION')
          || round.includes('losers') || round.includes('grand final reset') || round.includes('elimination')
          || (round === 'grand final' && !hasGrandFinalReset);
        if (winner === 0 && isElimination) elimination[0]++;
        if (winner === 1 && isElimination) elimination[1]++;
        const bestOf = scores && Math.max(...scores) >= 3 ? 5 : 3;
        const target = bestOf === 5 ? 3 : 2;
        const winScore = winner === 0 ? parsed[0] : parsed[1];
        const lossScore = winner === 0 ? parsed[1] : parsed[0];
        if (winScore === target && lossScore === target - 1) deciders[winner]++;
        if (winScore === target && lossScore === 0) sweeps[winner]++;
        const sequence = games.map(game => game.p1Won === null ? null : game.p1Won ? 0 : 1);
        for (const side of [0, 1]) {
          if (winner !== side) continue;
          const ownResult = side === 0 ? 0 : 1;
          const completeSequence = games.length === parsed[0] + parsed[1] && sequence.every(value => value !== null);
          const prefix = sequence.slice(0, -2);
          const ownBeforeComeback = prefix.filter(value => value === ownResult).length;
          const opponentBeforeComeback = prefix.length - ownBeforeComeback;
          const opponentAtOneAway = opponentBeforeComeback === target - 1 && ownBeforeComeback < target - 1;
          const finalTwoWon = sequence.slice(-2).length === 2 && sequence.slice(-2).every(value => value === ownResult);
          if (completeSequence && opponentAtOneAway && finalTwoWon) {
            comebacks[side]++;
            const reverseSweep = winScore === 3 && lossScore === 2
              && sequence.slice(0, 2).every(value => value !== ownResult)
              && sequence.slice(2).every(value => value === ownResult);
            if (reverseSweep) epic[side]++;
          }
        }
      }
    });
    return { p1Sets, p2Sets, p1Games, p2Games, longest, elimination, comebacks, epic, deciders, sweeps, hasGameResults };
  }

  function formatDate(date) {
    if (!date) return '—';
    return new Date(`${date}T00:00:00`).toLocaleDateString(isEs() ? 'es-UY' : 'en-US', { month: 'short', day: '2-digit', year: 'numeric' });
  }

  function stockPath(gameId, character) {
    if (!character) return '';
    return `assets/renders/${encodeURIComponent(gameId)}/stocks/${encodeURIComponent(characterAssetSlug(character))}.webp`;
  }

  function matchupRows(sets) {
    const rows = new Map();
    sets.forEach(set => gameResults(set).forEach(game => {
      if (!game.p1Character || !game.p2Character || game.p1Won === null) return;
      const gameId = String(set.gameId || '');
      const key = `${gameId}\u0000${game.p1Character}\u0000${game.p2Character}`;
      const row = rows.get(key) || { gameId, p1: game.p1Character, p2: game.p2Character, p1Wins: 0, p2Wins: 0, games: 0 };
      row.games++;
      if (game.p1Won) row.p1Wins++; else row.p2Wins++;
      rows.set(key, row);
    }));
    const ranked = [...rows.values()].sort((a, b) => b.games - a.games || a.gameId.localeCompare(b.gameId) || a.p1.localeCompare(b.p1));
    // In All games mode, reserve one slot for the strongest matchup from each game
    // before filling any remaining slots by overall frequency.
    const selected = [];
    const seenGames = new Set();
    for (const row of ranked) {
      if (seenGames.has(row.gameId)) continue;
      seenGames.add(row.gameId);
      selected.push(row);
      if (selected.length === 3) break;
    }
    if (selected.length < 3) {
      for (const row of ranked) {
        if (selected.includes(row)) continue;
        selected.push(row);
        if (selected.length === 3) break;
      }
    }
    return selected;
  }

  function matchupHtml(rows, gameId) {
    if (!rows.length) return `<div class="h2h-empty-chart">${text('No game-by-game character data for these meetings.', 'No hay datos de personajes game a game para estos enfrentamientos.')}</div>`;
    return `<div class="h2h-matchups">${rows.map(row => {
      const p1Pct = Math.round(100 * row.p1Wins / row.games);
      const p2Pct = 100 - p1Pct;
      return `<div class="h2h-matchup-row"><div class="h2h-matchup-icons"><img src="${esc(stockPath(row.gameId || gameId, row.p1))}" alt="${esc(row.p1)}" loading="lazy"><span class="h2h-matchup-count">${row.games} ${text('GAMES', 'JUEGOS')}</span><img src="${esc(stockPath(row.gameId || gameId, row.p2))}" alt="${esc(row.p2)}" loading="lazy"></div><div class="h2h-matchup-bar"><span class="p1" style="width:${p1Pct}%">${p1Pct}%</span><span class="p2" style="width:${p2Pct}%">${p2Pct}%</span></div></div>`;
    }).join('')}</div>`;
  }

  function help(label, tip) { return `${label}<sup class="h2h-help" tabindex="0" role="img" aria-label="${esc(tip)}" data-tip="${esc(tip)}">?</sup>`; }

  function statTable(stats, p1, p2) {
    const rows = [
      [text('Longest game win streak', 'Racha más larga de victorias en games'), stats.longest[0], stats.longest[1], text('Longest known run of consecutive individual game wins. Missing game results break the streak, except a decisive set score confirms a sweep.', 'Mayor racha conocida de victorias consecutivas en games individuales. Los resultados faltantes interrumpen la racha, salvo que un marcador decisivo confirme una barrida.')],
      [text('Elimination matches won', 'Series de eliminación ganadas'), stats.elimination[0], stats.elimination[1], text('Sets won that eliminated the opponent from the tournament.', 'Series ganadas que eliminaron al rival del torneo.')],
      [text('Comebacks (sweeps)', 'Remontadas (épicas)'), `${stats.comebacks[0]} (${stats.epic[0]})`, `${stats.comebacks[1]} (${stats.epic[1]})`, text('Verified from complete game-by-game results; sets without a full sequence are excluded. Epic comebacks are wins after going 0–2 down in a best-of-five.', 'Verificadas con resultados completos game a game; se excluyen los sets sin secuencia completa. Las remontadas épicas son victorias tras quedar 0–2 abajo en un set al mejor de cinco.')],
      [text('Decider sets won', 'Series decisivas ganadas'), stats.deciders[0], stats.deciders[1], text('Sets won in the final possible game (game 3 in a best-of-three or game 5 in a best-of-five).', 'Series ganadas en el último game posible (game 3 al mejor de tres o game 5 al mejor de cinco).')],
      [text('Clean sweeps', 'Victorias perfectas'), stats.sweeps[0], stats.sweeps[1], text('Sets won without dropping a game.', 'Series ganadas sin perder ningún game.')]
    ];
    return `<table class="h2h-stats"><thead><tr><th>${text('STAT', 'DATO')}</th><th>${esc(p1.player.tag)}</th><th>${esc(p2.player.tag)}</th></tr></thead><tbody>${rows.map(row => `<tr><td>${help(row[0], row[3])}</td><td>${row[1]}</td><td>${row[2]}</td></tr>`).join('')}</tbody></table>`;
  }

  function rankingHistoryHtml(rankings, p1, p2, firstRow = false) {
    const id1 = canonical(p1.player.playerId || p1.player.startggPlayerId);
    const id2 = canonical(p2.player.playerId || p2.player.startggPlayerId);
    const history = (rankings || []).map(ranking => {
      const players = ranking.players || [];
      const entryFor = id => players.find(entry => canonical(entry.playerId || entry.id) === id && Number(entry.placement) > 0) || null;
      const player1 = entryFor(id1), player2 = entryFor(id2);
      return player1 || player2 ? { ranking, player1, player2 } : null;
    }).filter(Boolean).sort((a, b) => {
      const dateA = a.ranking.period?.end || a.ranking.end || a.ranking.period?.start || a.ranking.start || '';
      const dateB = b.ranking.period?.end || b.ranking.end || b.ranking.period?.start || b.ranking.start || '';
      return dateB.localeCompare(dateA) || String(a.ranking.game?.name || '').localeCompare(String(b.ranking.game?.name || ''));
    });
    if (!history.length) return '';
    const medal = (entry, player, ranking, side) => {
      if (!entry) return `<span class="h2h-rank-state" title="${esc(text('Not ranked', 'Sin ranking'))}" aria-label="${esc(text('Not ranked', 'Sin ranking'))}"><svg class="h2h-rank-hex blank" viewBox="0 0 48 48" aria-hidden="true"><polygon class="pr-hex-ring" points="24,2 44,13 44,35 24,46 4,35 4,13"/></svg></span>`;
      const place = Number(entry.placement);
      const tier = window.PRBadges?.getPlacementTier(place) || { key: 'sky', hex: '#9fd6ff' };
      const ordinal = window.PRBadges?.getOrdinal(place) || String(place);
      const aria = `${player.player.tag}: ${ordinal} ${text('place', 'puesto')} · ${ranking.game?.name || ''} ${ranking._periodFormatted || ''}`;
      return `<a class="h2h-rank-medal tier-${esc(tier.key)} ${side}" href="ranking.html?id=${encodeURIComponent(ranking.id)}" title="${esc(aria)}" aria-label="${esc(aria)}"><span class="h2h-rank-hex-wrap"><svg class="h2h-rank-hex" viewBox="0 0 48 48" aria-hidden="true"><polygon class="pr-hex-bg" points="24,2 44,13 44,35 24,46 4,35 4,13"/><polygon class="pr-hex-ring" points="24,2 44,13 44,35 24,46 4,35 4,13" stroke="${esc(tier.hex)}" stroke-width="2.8"/></svg><span class="h2h-rank-ordinal">${esc(ordinal)}</span></span></a>`;
    };
    return `<section class="h2h-panel h2h-ranking-panel glass${firstRow ? ' ranking-first' : ''}"><h3>${text('Ranking history', 'Historial de rankings')}</h3><div class="h2h-sub">${text('Rankings where either player placed, with both placements shown.', 'Rankings donde quedó al menos uno de los jugadores, con ambas posiciones.')}</div><div class="h2h-ranking-list">${history.map(({ ranking, player1, player2 }) => {
      const game = ranking.game?.name || ranking.game?.slug || text('Ranking', 'Ranking');
      const period = ranking._periodFormatted || (ranking.period?.start || ranking.start || '').slice(0, 4);
      return `<div class="h2h-ranking-row">${medal(player1, p1, ranking, 'p1')}<span class="h2h-ranking-player">${esc(p1.player.tag)}</span><a class="h2h-ranking-title" href="ranking.html?id=${encodeURIComponent(ranking.id)}">${esc(game)} · ${esc(period)}</a><span class="h2h-ranking-player right">${esc(p2.player.tag)}</span>${medal(player2, p2, ranking, 'p2')}</div>`;
    }).join('')}</div></section>`;
  }

  function placements(p1, p2, gameId, sets) {
    const keys = new Set(sets.map(set => set.eventKey).filter(Boolean));
    const gameIds = new Set(gameId === 'all' ? sets.map(set => String(set.gameId || '')) : [String(gameId)]);
    const resultsFor = profile => (profile.games || [])
      .filter(game => gameIds.has(String(game.id || game.slug)))
      .flatMap(game => game.results || [])
      .filter(result => keys.has(result.eventKey) && Number(result.place) > 0);
    const r1 = new Map(resultsFor(p1).map(result => [result.eventKey, result]));
    const r2 = new Map(resultsFor(p2).map(result => [result.eventKey, result]));
    return [...keys].map(key => ({ p1: r1.get(key), p2: r2.get(key), key })).filter(event => event.p1 || event.p2).sort((a, b) => (a.p1?.date || a.p2?.date || '').localeCompare(b.p1?.date || b.p2?.date || ''));
  }

  function placementsHtml(events, p1, p2) {
    if (!events.length) return `<div class="h2h-empty-chart">${text('No shared tournament placements in this selection.', 'No hay posiciones compartidas en torneos para esta selección.')}</div>`;
    const width = 940, height = 245, left = 42, right = 18, top = 20, bottom = 36;
    const maxPlace = Math.max(4, ...events.flatMap(event => [Number(event.p1?.place), Number(event.p2?.place)]).filter(Number.isFinite));
    const x = index => events.length === 1 ? (left + width - right) / 2 : left + index * (width - left - right) / (events.length - 1);
    const y = place => top + (Number(place) - 1) * (height - top - bottom) / Math.max(1, maxPlace - 1);
    const polyline = side => events.map((event, index) => event[side] ? `${x(index)},${y(event[side].place)}` : null).filter(Boolean).join(' ');
    const points = events.map((event, index) => {
      const label = (event.p1?.event || event.p2?.event || '').split(' · ')[0];
      const date = event.p1?.date || event.p2?.date || '';
      return `<g class="event-dot" tabindex="0" data-name="${esc(label)}" data-date="${esc(date)}" data-p1-place="${event.p1?.place || ''}" data-p2-place="${event.p2?.place || ''}" data-p1-seed="${event.p1?.seed || ''}" data-p2-seed="${event.p2?.seed || ''}">${event.p1 ? `<circle class="p1point" cx="${x(index)}" cy="${y(event.p1.place)}" r="4.5"/>` : ''}${event.p2 ? `<circle class="p2point" cx="${x(index)}" cy="${y(event.p2.place)}" r="4.5"/>` : ''}<circle cx="${x(index)}" cy="${top}" r="12" fill="transparent"/></g>`;
    }).join('');
    const lines = Array.from({ length: Math.min(maxPlace, 5) }, (_, index) => {
      const place = index === 0 ? 1 : Math.ceil(1 + index * (maxPlace - 1) / (Math.min(maxPlace, 5) - 1));
      return `<line class="grid" x1="${left}" x2="${width - right}" y1="${y(place)}" y2="${y(place)}"/><text x="0" y="${y(place) + 3}">${ord(place)}</text>`;
    }).join('');
    return `<div class="h2h-section-title"><span></span><div class="h2h-legend"><span>${esc(p1.player.tag)}</span><span class="p2">${esc(p2.player.tag)}</span></div></div><svg class="h2h-placement-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(text('Shared tournament placements', 'Posiciones en torneos compartidos'))}">${lines}<polyline class="p1line" points="${polyline('p1')}"/><polyline class="p2line" points="${polyline('p2')}"/>${points}<text x="${left}" y="${height - 7}">${esc(events[0].p1?.date || events[0].p2?.date || '')}</text><text x="${width - right - 40}" y="${height - 7}">${esc(events[events.length - 1].p1?.date || events[events.length - 1].p2?.date || '')}</text></svg><div class="h2h-chart-tooltip" hidden></div>`;
  }

  function meetingsHtml(sets, p1) {
    if (!sets.length) return `<div class="h2h-empty">${text('No sets match these filters.', 'No hay sets que coincidan con estos filtros.')}</div>`;
    const rows = [...sets].sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || (Number(b.startedAt) || 0) - (Number(a.startedAt) || 0));
    const grandFinalVods = new Map(sets.filter(set => normalize(set.round) === 'grand final')
      .map(set => [set.eventKey, set.vods?.find(item => item.url)?.url || set.mirror?.vods?.find(item => item.url)?.url])
      .filter(([, url]) => url));
    return `<div class="h2h-table-wrap"><table class="h2h-meeting-table"><thead><tr><th>${text('EVENT', 'TORNEO')}</th><th>${text('GAME', 'JUEGO')}</th><th>${text('ROUND', 'RONDA')}</th><th>${text('GAMES · P1 ABOVE / P2 BELOW', 'JUEGOS · P1 ARRIBA / P2 ABAJO')}</th><th>VOD</th></tr></thead><tbody>${rows.map(set => {
      const p1Won = set.outcome === 'win';
      const gameRows = gameResults(set);
      const gameHtml = gameRows.length ? gameRows.map(game => {
        const setGameId = set.gameId || current.gameId;
        const p1Icon = stockPath(setGameId, game.p1Character);
        const p2Icon = stockPath(setGameId, game.p2Character);
        return `<span class="h2h-game-pick">${p1Icon ? `<img class="${game.p1Won === false ? 'lost' : ''}" src="${esc(p1Icon)}" alt="${esc(game.p1Character)}" loading="lazy">` : '<i></i>'}${p2Icon ? `<img class="${game.p1Won === true ? 'lost' : ''}" src="${esc(p2Icon)}" alt="${esc(game.p2Character)}" loading="lazy">` : '<i></i>'}</span>`;
      }).join('') : `<span class="h2h-muted-row">${esc(set.score || '—')}</span>`;
      const vod = set.vods?.find(item => item.url)?.url || set.mirror?.vods?.find(item => item.url)?.url
        || (normalize(set.round) === 'grand final reset' ? grandFinalVods.get(set.eventKey) : null);
      const round = normalize(set.round);
      const phase = normalize(set.phase);
      const roundLabel = phase.includes('pool') || round.includes('pool') ? 'Pools' : (set.round ? window.i18n.roundName(set.round) : '—');
      const isAmateurBracket = /\b(amateur bracket|categoria b|cat b|bracket b|singles b)\b/.test(phase);
      const bracketLabel = text('Amateur Bracket', 'Categoria B');
      return `<tr class="${p1Won ? 'winner1' : 'winner2'}"><td><div class="mono muted">${esc(formatDate(set.date))}</div><strong>${esc((set.event || '').split(' · ')[0])}</strong></td><td class="h2h-game-name">${esc(setGameName(set, p1))}</td><td class="h2h-round">${isAmateurBracket ? `<span class="h2h-bracket-label">${bracketLabel}</span>` : ''}${esc(roundLabel)}</td><td><div class="h2h-game-picks">${gameHtml}</div></td><td class="h2h-vod">${vod ? `<a href="${esc(vod)}" target="_blank" rel="noopener" aria-label="${text('Watch set VOD', 'Ver VOD de la serie')}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22.54 6.42a2.78 2.78 0 0 0-1.94-2C18.88 4 12 4 12 4s-6.88 0-8.6.46a2.78 2.78 0 0 0-1.94 2A29 29 0 0 0 1 11.75a29 29 0 0 0 .46 5.33A2.78 2.78 0 0 0 3.4 19.1c1.72.46 8.6.46 8.6.46s6.88 0 8.6-.46a2.78 2.78 0 0 0 1.94-2 29 29 0 0 0 .46-5.25 29 29 0 0 0-.46-5.43z"></path><polygon points="9.75 15.02 15.5 11.75 9.75 8.48 9.75 15.02"></polygon></svg></a>` : '—'}</td></tr>`;
    }).join('')}</tbody></table></div>`;
  }

  function portrait(profile, gameId) {
    const game = (profile.games || []).find(item => String(item.id || item.slug) === String(gameId));
    const topCharacter = [...(game?.characters || [])]
      .filter(character => normalize(character.name) !== 'other')
      .sort((a, b) => Number(b.usage) - Number(a.usage))[0]?.name;
    if (topCharacter) return `assets/renders/${encodeURIComponent(gameId)}/portraits/${encodeURIComponent(characterAssetSlug(topCharacter))}.webp`;
    return game?.mostPlayedCharacterIcon || '';
  }

  function leadLabel(p1, p2, stats) {
    const p1Lead = stats.p1Sets / Math.max(1, stats.p1Sets + stats.p2Sets);
    let lead = stats.p1Sets === stats.p2Sets
      ? text('Even record', 'Historial empatado')
      : stats.p1Sets > stats.p2Sets
        ? text(`${p1.player.tag} leads ${p2.player.tag} by ${stats.p1Sets - stats.p2Sets} ${setWord(stats.p1Sets - stats.p2Sets)}`, `${p1.player.tag} tiene ${stats.p1Sets - stats.p2Sets} ${setWord(stats.p1Sets - stats.p2Sets)} de ventaja sobre ${p2.player.tag}`)
        : text(`${p1.player.tag} is behind ${p2.player.tag} by ${stats.p2Sets - stats.p1Sets} ${setWord(stats.p2Sets - stats.p1Sets)}`, `${p2.player.tag} tiene ${stats.p2Sets - stats.p1Sets} ${setWord(stats.p2Sets - stats.p1Sets)} de ventaja sobre ${p1.player.tag}`);
    if (stats.p1Sets + stats.p2Sets >= 5) {
      if (p1Lead < .10) lead = text(`${p1.player.tag} is ${p2.player.tag}'s grandchild`, `${p1.player.tag} es nieto de ${p2.player.tag}`);
      else if (p1Lead < .25) lead = text(`${p1.player.tag} is ${p2.player.tag}'s child`, `${p1.player.tag} es hijo de ${p2.player.tag}`);
      else if (p1Lead >= .90) lead = text(`${p1.player.tag} is ${p2.player.tag}'s grandparent`, `${p1.player.tag} es abuelo de ${p2.player.tag}`);
      else if (p1Lead >= .75) lead = text(`${p1.player.tag} is ${p2.player.tag}'s parent`, `${p1.player.tag} es padre de ${p2.player.tag}`);
    }
    return lead;
  }

  function exportLabel(stats) {
    const total = stats.p1Sets + stats.p2Sets;
    const p1Rate = stats.p1Sets / Math.max(1, total);
    const paternityShown = total >= 5 && (p1Rate < .25 || p1Rate >= .75);
    return paternityShown
      ? text('Print birth certificate', 'Imprimir certificado de nacimiento')
      : text('Export as PNG', 'Exportar como PNG');
  }

  function heroHtml(p1, p2, stats, gameId, sets = []) {
    const lead = leadLabel(p1, p2, stats);
    const recent = [...sets].sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || (Number(b.startedAt) || 0) - (Number(a.startedAt) || 0)).slice(0, 8).reverse();
    const pips = recent.length ? `<div class="cmp-pips" aria-label="${esc(text('Last meetings, oldest to newest', 'Últimos enfrentamientos, del más antiguo al más reciente'))}">${recent.map(set => { const p1Won = set.outcome === 'win'; return `<span class="cmp-pip ${p1Won ? 'p1' : 'p2'}" title="${esc(`${p1Won ? p1.player.tag : p2.player.tag} · ${set.score || ''} · ${(set.event || '').split(' · ')[0]} · ${formatDate(set.date)}`)}"></span>`; }).join('')}<small>${text('LAST', 'ÚLTIMOS')} ${recent.length}</small></div>` : '';
    return `<section class="h2h-hero glass" style="--p1-color:var(--player-a);--p2-color:var(--player-b)"><div class="h2h-player p1">${portrait(p1, gameId) ? `<img class="h2h-player-art" src="${esc(portrait(p1, gameId))}" alt="" onerror="this.remove()">` : ''}<div class="h2h-identity">${p1.player.sponsor ? `<span class="h2h-sponsor">${esc(p1.player.sponsor)}</span>` : ''}<h2 class="h2h-tag">${esc(p1.player.tag)}</h2></div></div><div class="h2h-record"><div class="h2h-record-kicker">${text('Set record', 'Historial de sets')}</div><div class="h2h-score"><span class="p1">${stats.p1Sets}</span><span class="dash">–</span><span class="p2">${stats.p2Sets}</span></div><div class="h2h-game-score">(<span class="p1">${stats.p1Games}</span> - <span class="p2">${stats.p2Games}</span>)</div><div class="h2h-record-caption">${text('Played', 'Jugaron')} ${stats.p1Games + stats.p2Games} ${text('games across', 'games en')} ${stats.p1Sets + stats.p2Sets} ${setWord(stats.p1Sets + stats.p2Sets)}</div><div class="h2h-recordbar"><i style="width:${stats.p1Sets + stats.p2Sets ? 100 * stats.p1Sets / (stats.p1Sets + stats.p2Sets) : 50}%"></i><b></b></div>${pips}<div class="h2h-lead">${esc(lead)}</div></div><div class="h2h-player p2">${portrait(p2, gameId) ? `<img class="h2h-player-art" src="${esc(portrait(p2, gameId))}" alt="" onerror="this.remove()">` : ''}<div class="h2h-identity">${p2.player.sponsor ? `<span class="h2h-sponsor">${esc(p2.player.sponsor)}</span>` : ''}<h2 class="h2h-tag">${esc(p2.player.tag)}</h2></div></div></section>`;
  }

  function attachChartEvents() {
    const chart = $('.h2h-placement-chart');
    const tip = $('.h2h-chart-tooltip');
    if (!chart || !tip) return;
    chart.querySelectorAll('.event-dot').forEach(point => {
      const show = event => {
        const p1 = point.dataset.p1Place ? `${esc(current.p1.player.tag)}: ${ord(Number(point.dataset.p1Place))} (${text('seed', 'seed')} ${esc(point.dataset.p1Seed || '—')})` : '';
        const p2 = point.dataset.p2Place ? `${esc(current.p2.player.tag)}: ${ord(Number(point.dataset.p2Place))} (${text('seed', 'seed')} ${esc(point.dataset.p2Seed || '—')})` : '';
        tip.innerHTML = `<strong>${esc(point.dataset.name)}</strong><span class="h2h-tooltip-date">${esc(formatDate(point.dataset.date))}</span>${p1 ? `<span class="p1">${p1}</span>` : ''}${p2 ? `<span class="p2">${p2}</span>` : ''}`;
        tip.hidden = false;
        const rect = tip.getBoundingClientRect();
        tip.style.left = `${Math.min(innerWidth - rect.width - 8, Math.max(8, event.clientX + 12))}px`;
        tip.style.top = `${Math.min(innerHeight - rect.height - 8, Math.max(8, event.clientY + 12))}px`;
      };
      point.addEventListener('mouseenter', show);
      point.addEventListener('mousemove', show);
      point.addEventListener('mouseleave', () => { tip.hidden = true; });
      point.addEventListener('focus', event => show({ clientX: Math.min(innerWidth - 260, event.target.getBoundingClientRect().left), clientY: event.target.getBoundingClientRect().top }));
      point.addEventListener('blur', () => { tip.hidden = true; });
    });
  }

  const sectionTitle = (title, sub, extra = '') => `<div class="cmp-section-title"><h2>${title}</h2>${sub ? `<span>${sub}</span>` : ''}${extra}</div>`;
  function sectionNav() {
    const tabs = [['overview', text('Overview', 'Resumen'), ''], ['h2h', text('Head-to-head', 'Cara a cara'), 'H2H'], ['results', text('Wins & losses', 'Victorias y derrotas'), text('Results', 'Resultados')], ['events', text('Events', 'Eventos'), '']];
    return `<nav class="cmp-tabs" aria-label="${text('Page sections', 'Secciones de la página')}">${tabs.map(([id, label, short], index) => `<a href="#cmp-${id}" data-cmp-tab="${id}" class="${index ? '' : 'is-active'}"${index ? '' : ' aria-current="true"'}>${short ? `<span class="long">${label}</span><span class="short">${short}</span>` : label}</a>`).join('')}</nav>`;
  }

  // Highlights the tab of the section being read and scrolls to a section when its tab is used.
  let spyLock = 0;
  function bindSectionNav() {
    content.querySelectorAll('[data-cmp-tab]').forEach(link => link.addEventListener('click', event => {
      event.preventDefault();
      spyLock = Date.now();
      markTab(link.dataset.cmpTab);
      content.querySelector(`#cmp-${link.dataset.cmpTab}`)?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    }));
  }
  function markTab(id) {
    content.querySelectorAll('[data-cmp-tab]').forEach(link => {
      const on = link.dataset.cmpTab === id;
      link.classList.toggle('is-active', on);
      if (on) link.setAttribute('aria-current', 'true'); else link.removeAttribute('aria-current');
    });
  }
  window.addEventListener('scroll', () => {
    const nav = content.querySelector('.cmp-tabs');
    if (!nav || Date.now() - spyLock < 800) return;
    const line = nav.getBoundingClientRect().bottom + 24;
    let id = 'overview';
    content.querySelectorAll('.cmp-section[data-section]').forEach(section => { if (section.getBoundingClientRect().top <= line) id = section.dataset.section; });
    markTab(id);
  }, { passive: true });
  content.addEventListener('click', event => {
    const jump = event.target.closest('[data-cmp-jump]');
    if (!jump) return;
    event.preventDefault();
    spyLock = Date.now();
    markTab(jump.dataset.cmpJump);
    content.querySelector('#cmp-h2h-history')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  function render(p1, p2, gameId, allSets, rankings, primaryGameId = gameId) {
    const gameIds = new Set(gameId === 'all' ? allSets.map(set => String(set.gameId || '')) : [String(gameId)]);
    renderPeriodBar(activeYears(p1, p2, gameIds));
    updatePhases(allSets);
    const sets = applyFilters(allSets);
    const stats = recordStats(sets);
    const pairs = matchupRows(sets);
    const selectedGame = gameSelect.selectedOptions[0]?.textContent || text('All games', 'Todos los juegos');
    const periodLabel = periodLabelText();
    const phaseLabel = phaseSelect.selectedOptions[0]?.textContent || text('All phases', 'Todas las fases');
    current = {
      gameId, p1, p2, sets, stats, pairs, primaryGameId,
      lead: leadLabel(p1, p2, stats), gameLabel: selectedGame,
      periodLabel, phaseLabel, lang: isEs() ? 'es' : 'en'
    };
    if (exportButton) {
      exportButton.textContent = exportLabel(stats);
      exportButton.disabled = !sets.length;
    }
    content.hidden = false;
    let h2hBody;
    if (sets.length) {
      const events = placements(p1, p2, gameId, sets);
      const rankingPanel = rankingHistoryHtml(rankings, p1, p2, false);
      h2hBody = `<div class="h2h-section-title"><h2>${text('Rivalry at a glance', 'La rivalidad en resumen')}</h2><small>${sets.length} ${window.i18n.plural(sets.length, 'tracked tournament set', 'tracked tournament sets', 'set registrado', 'sets registrados')} · ${text('merged player profiles', 'perfiles combinados')}</small></div><div class="h2h-panels"><section class="h2h-panel h2h-stats-panel glass${pairs.length ? '' : ' h2h-stats-wide'}"><h3>${text('Matchup stats', 'Estadísticas del enfrentamiento')}</h3><div class="h2h-sub">${text('Only sets played against each other', 'Solo sets disputados entre ambos')} · ${sets.length} ${setWord(sets.length)}</div>${statTable(stats, p1, p2)}</section>${pairs.length ? `<section class="h2h-panel h2h-character-panel glass"><h3>${text('Character matchups', 'Enfrentamientos de personajes')}</h3><div class="h2h-sub">${text('Win rates by individual game', 'Porcentaje de victorias por juego')}</div>${matchupHtml(pairs, primaryGameId)}</section>` : ''}<section class="h2h-panel h2h-chart-panel glass${rankingPanel ? '' : ' h2h-chart-wide'}"><div class="h2h-section-title" style="margin:0"><h3>${text('Shared tournament placements', 'Posiciones en torneos compartidos')}</h3></div><div class="h2h-sub">${text('Compare their final placements at tournaments they both entered.', 'Compara sus posiciones finales en los torneos a los que ambos asistieron.')}</div>${placementsHtml(events, p1, p2)}</section>${rankingPanel}</div><div class="h2h-section-title h2h-history-heading" id="cmp-h2h-history"><h2>${text('Set history', 'Historial de sets')}</h2><small>${window.i18n.countText(sets.length, 'meeting', 'meetings', 'enfrentamiento', 'enfrentamientos')}</small></div><section class="h2h-panel h2h-history-panel glass">${meetingsHtml(sets, p1)}</section>`;
    } else {
      h2hBody = `<div class="h2h-empty glass" id="cmp-h2h-history">${text('They have not played each other with these filters.', 'No se enfrentaron con estos filtros.')}</div>`;
    }
    const compareGameId = gameId === 'all' ? primaryGameId : gameId;
    const compareGameName = gameSelect.querySelector(`option[value="${CSS.escape(String(compareGameId))}"]`)?.textContent || compareGameId;
    content.innerHTML = `<div class="cmp-page" style="--p1-color:var(--player-a);--p2-color:var(--player-b)">${heroHtml(p1, p2, stats, primaryGameId, sets)}${sectionNav()}
      <section class="cmp-section" data-section="overview" id="cmp-overview">${sectionTitle(text('Overview', 'Resumen'), text('Stats at a glance for the selected period', 'Estadísticas de un vistazo para el período elegido'))}<div data-cmp-slot="overview"></div></section>
      <section class="cmp-section" data-section="h2h" id="cmp-h2h">${sectionTitle(text('Head-to-head', 'Cara a cara'), text('Only the sets they played against each other', 'Solo los sets que jugaron entre ellos'), '<span class="cmp-phase-slot"></span>')}${h2hBody}</section>
      <section class="cmp-section" data-section="results" id="cmp-results">${sectionTitle(text('Wins & losses', 'Victorias y derrotas'), text('Who each player beat and lost to in the period', 'A quién le ganó y contra quién perdió cada uno en el período'))}<div data-cmp-slot="results"></div></section>
      <section class="cmp-section" data-section="events" id="cmp-events">${sectionTitle(text('Events', 'Eventos'), text('Every event either player attended', 'Cada evento al que asistió alguno de los dos'))}<div data-cmp-slot="events"></div></section></div>`;
    const phaseSlot = content.querySelector('.cmp-phase-slot');
    if (phaseSlot) phaseSlot.append(phaseWrap);
    bindSectionNav();
    setStatus('');
    attachChartEvents();
    compareUrl();
    window.PlayerCompare?.render({
      host: content, game: compareGameId, gameName: compareGameName, allGames: gameId === 'all',
      a: canonical(originId), b: canonical(two.value), p1, p2, directory,
      from: period.from, to: period.to, periodLabel
    });
  }

  async function update() {
    if (exportButton) exportButton.disabled = true;
    const id1 = canonical(originId), id2 = canonical(two.value);
    const origin = directory.find(entry => canonical(entry.playerId) === id1);
    heading.textContent = origin?.tag
      ? text(`Compare players to ${origin.tag}`, `Comparar jugadores con ${origin.tag}`)
      : text('Compare players', 'Comparar jugadores');
    if (!id1 || !id2) {
      content.hidden = true;
      setStatus(!id1 ? (selectableOrigin ? text('Choose Player 1.', 'Elige el Jugador 1.') : text('Open Compare from a player profile to choose the origin player.', 'Abre Comparar desde el perfil de un jugador para elegir el jugador de origen.')) : text('Choose an opponent.', 'Elige un oponente.'));
      return;
    }
    if (id1 === id2) {
      content.hidden = true;
      setStatus(text('Choose two different players.', 'Elige dos jugadores diferentes.'));
      return;
    }
    setStatus(text('Loading player data…', 'Cargando datos de jugadores…'));
    const [p1, p2, rankingData] = await Promise.all([
      fetchProfile(id1),
      fetchProfile(id2),
      window.PRBadges?.loadAllRankings?.() || Promise.resolve({ rankings: [] })
    ]);
    if (!p1 || !p2) { content.hidden = true; setStatus(text('One or both player profiles could not be loaded.', 'No se pudo cargar uno o ambos perfiles.')); return; }
    heading.textContent = text(`Compare players to ${p1.player.tag}`, `Comparar jugadores con ${p1.player.tag}`);
    const selectedGame = populateGames(p1, p2);
    if (!selectedGame) { content.hidden = false; content.innerHTML = `<div class="h2h-empty glass">${text('These players have no tracked sets in common.', 'Estos jugadores no tienen sets registrados en común.')}</div>`; renderPeriodBar([]); updatePhases([]); compareUrl(); setStatus(''); return; }
    const gameId = selectedGame.id || selectedGame.slug;
    const sets = gameId === 'all'
      ? selectedGame.games.flatMap(item => item.sets.map(set => ({ ...set, gameId: item.id })))
      : selectedGame.sharedSets.map(set => ({ ...set, gameId }));
    current = { gameId, p1, p2 };
    if (!sets.length) {
      content.hidden = false;
      content.innerHTML = `<div class="h2h-empty glass">${text('No tracked sets between these players in this selection.', 'No hay sets registrados entre estos jugadores en esta selección.')}</div>`;
      renderPeriodBar([]);
      updatePhases([]);
      compareUrl();
      setStatus('');
      return;
    }
    render(p1, p2, gameId, sets, rankingData?.rankings || [], selectedGame.primaryGameId || gameId);
  }

  [two, gameSelect, phaseSelect].forEach(element => element.addEventListener('change', () => {
    if (element === two) { gameSelect.value = ''; params.delete('game'); }
    update();
  }));
  if (exportButton) exportButton.addEventListener('click', async () => {
    if (!current?.sets?.length || !window.H2HExport) return;
    exportButton.disabled = true;
    exportButton.classList.add('is-loading');
    exportButton.textContent = text('Generating PNG…', 'Generando PNG…');
    setStatus(text('Preparing your head-to-head image…', 'Preparando la imagen del enfrentamiento…'));
    try {
      await window.H2HExport.download(current);
      setStatus('');
    } catch (error) {
      setStatus(error?.message || text('Could not export this matchup.', 'No se pudo exportar este enfrentamiento.'));
    } finally {
      exportButton.classList.remove('is-loading');
      exportButton.textContent = current?.stats ? exportLabel(current.stats) : text('Export as PNG', 'Exportar como PNG');
      exportButton.disabled = !current?.sets?.length;
    }
  });
  window.i18n?.onChange?.(() => update());
  load();
})();
