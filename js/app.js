// Platfighters.uy — player page. Plain JS, no build step.
// Use ?player=<start.gg player ID> for a generated profile; default to the sample profile.
const $ = s => document.querySelector(s);
const ord = n => {
  if (!Number.isFinite(Number(n)) || Number(n) < 1) return '—';
  n = Number(n);
  if (window.i18n?.getLang?.() === 'es') return `${n}.º`;
  return n + ((n % 100 >= 11 && n % 100 <= 13) ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th'));
};
const slug = x => String(x || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Translate with an English fallback (i18n.t returns the key itself when it is missing).
const tr = (key, fallback, params) => {
  const value = window.i18n?.t?.(key, params);
  if (value && value !== key) return value;
  return params ? String(fallback).replace(/\{(\w+)\}/g, (m, k) => (k in params ? params[k] : m)) : fallback;
};
const plural = (n, base, params = {}) => tr(`${base}.${window.i18n.pluralForm(n)}`, '', { n, ...params });
// Inline English/Spanish text for strings that have no i18n key.
const lx = (en, es) => (window.i18n?.getLang?.() === 'es' ? es : en);
// Count-aware word: pl(n, 'opponent', 'opponents', 'rival', 'rivales').
const pl = (n, enOne, enOther, esOne, esOther) => window.i18n.plural(n, enOne, enOther, esOne, esOther);
// Bracket round label in the current language.
const roundLabel = value => window.i18n?.roundName ? window.i18n.roundName(value) : String(value || '');
const locale = () => window.i18n?.getLang() === 'es' ? 'es-UY' : 'en-US';
const fmt = d => d ? new Date(`${d}T00:00:00`).toLocaleDateString(locale(), { month: 'short', day: 'numeric', year: 'numeric' }) : '—';
const fmtMonthYear = d => d ? new Date(d.includes('T') ? d : `${d}T00:00:00`).toLocaleDateString(locale(), { month: 'long', year: 'numeric' }) : '';
const profileId = new URLSearchParams(location.search).get('player');
let data;
let playerDirectory = [];
let playerTagToIdMap = new Map();
let playerGameExclusions = {};
let eventsIndexMap = new Map();
let resultPage = 1;
let selectedBestPlacement = null;
let selectedBestFinishKey = null;
let isOpponentListOpen = false;
let isUpsetListOpen = false;
let upsetSort = 'magnitude';
let upsetShowAll = false;

async function loadEventsIndex() {
  try {
    const res = await fetch('data/events-index.json', { cache: 'no-store' });
    if (res.ok) {
      const items = await res.json();
      items.forEach(item => {
        if (item.tournament && item.tournamentSlug) {
          const norm = String(item.tournament).trim().toLowerCase();
          if (!eventsIndexMap.has(norm)) {
            eventsIndexMap.set(norm, item.tournamentSlug);
          }
        }
      });
    }
  } catch (e) {
    console.error('Failed to load events index for tournament links', e);
  }
}

function getTournamentSlug(result) {
  if (result && result.eventKey && String(result.eventKey).startsWith('tournament/')) {
    return result.eventKey.split('/')[1];
  }
  const title = (result?.event || '').split(' · ')[0].trim();
  const normTitle = title.toLowerCase();
  return eventsIndexMap.get(normTitle) || slug(title);
}

async function loadPlayerDirectory() {
  try {
    const [res, exclusionsRes] = await Promise.all([
      fetch('data/profiles/index.json', { cache: 'no-store' }),
      fetch('data/profiles/exclusions.json', { cache: 'no-store' })
    ]);
    if (res.ok) {
      playerDirectory = await res.json();
      playerDirectory.forEach(item => {
        if (item.tag) {
          const normTag = String(item.tag).trim().replace(/\s+/g, ' ').toLowerCase();
          if (!playerTagToIdMap.has(normTag)) {
            playerTagToIdMap.set(normTag, item.playerId);
          }
        }
      });
    }
    if (exclusionsRes.ok) {
      const exclusions = await exclusionsRes.json();
      playerGameExclusions = exclusions.playerGames || {};
    }
  } catch (e) {
    console.error('Failed to load player directory index for opponent linking', e);
  }
}

function linkifyOpponent(nameStr, opponentPlayerId) {
  if (!nameStr || nameStr === '—' || nameStr === 'Unknown') return esc(nameStr || '—');
  const parts = String(nameStr).split(/\s*([,/])\s*/);
  const idParts = opponentPlayerId ? String(opponentPlayerId).split(/\s*,\s*/) : [];
  let nameIndex = 0;
  return parts.map((part, i) => {
    if (i % 2 === 1) return esc(part); // separator
    const trimmed = part.trim();
    if (!trimmed) return '';
    const norm = trimmed.replace(/\s+/g, ' ').toLowerCase();
    const pid = idParts[nameIndex] || (idParts.length === 1 && parts.filter((_, idx) => idx % 2 === 0).length === 1 ? idParts[0] : null) || playerTagToIdMap.get(norm);
    nameIndex++;
    if (pid) {
      return `<a class="opponent-link" href="player.html?player=${encodeURIComponent(pid)}">${esc(trimmed)}</a>`;
    }
    return esc(trimmed);
  }).join(' ');
}

function opponentExcludedInGame(game, opponentName) {
  const normalize = value => String(value || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase();
  const name = normalize(opponentName);
  const relevantSets = (game.results || []).flatMap(result => result.sets || [])
    .filter(set => String(set.opponent || '').split(/\s*[,/]\s*/).some(tag => normalize(tag) === name));
  const explicitIds = relevantSets.flatMap(set => String(set.opponentPlayerId || '').split(/\s*,\s*/).filter(Boolean));
  const directoryIds = playerDirectory
    .filter(entry => [entry.tag, ...(entry.aliases || [])].some(tag => normalize(tag) === name))
    .map(entry => String(entry.playerId));
  const candidateIds = directoryIds.length ? directoryIds : explicitIds;
  const gameKeys = [game.id, game.slug].filter(Boolean).map(String);
  if (candidateIds.some(id => (playerGameExclusions[id] || []).some(excludedGame => gameKeys.includes(String(excludedGame))))) return true;
  return !candidateIds.length && relevantSets.some(set => set.opponentExcluded === true);
}

async function loadProfile() {
  let profileUrl = 'data/mint.json';
  if (profileId) {
    const indexResponse = await fetch('data/profiles/index.json', { cache: 'no-store' });
    if (!indexResponse.ok) throw new Error('Could not load the player index.');
    const entries = await indexResponse.json();
    // Challonge-created profiles have stable `pfuy-…` IDs rather than start.gg IDs.
    // Admin links may also use the profile slug when a profile has no player ID.
    const slugEntry = entries.find(item => String(item.slug) === profileId);
    let canonicalId = String(slugEntry?.playerId || profileId);
    const mergeResponse = await fetch('data/profiles/merges.json', { cache: 'no-store' });
    if (mergeResponse.ok) {
      const merges = await mergeResponse.json();
      const seen = new Set();
      while (merges[canonicalId] && !seen.has(canonicalId)) {
        seen.add(canonicalId);
        canonicalId = String(merges[canonicalId]);
      }
    }
    const entry = entries.find(item => String(item.playerId) === canonicalId);
    if (canonicalId !== profileId) {
      const canonicalUrl = new URL(location.href);
      canonicalUrl.searchParams.set('player', canonicalId);
      history.replaceState(null, '', canonicalUrl);
    }
    if (entry) {
      profileUrl = `data/profiles/${encodeURIComponent(entry.slug)}.json`;
    } else {
      // Excluded players stay out of index.json, but remain directly addressable.
      try {
        const lookupRes = await fetch('data/profiles/lookup.json', { cache: 'no-store' });
        if (lookupRes.ok) {
          const lookup = await lookupRes.json();
          const profileSlug = lookup[canonicalId];
          if (!profileSlug) throw new Error('Profile not found');
          profileUrl = `data/profiles/${encodeURIComponent(profileSlug)}.json`;
        } else {
          throw new Error(`No profile is available for start.gg player ID ${profileId}.`);
        }
      } catch (e) {
        if (window.pfuyLoadError?.isNetworkError(e)) throw e;
        throw new Error(`No profile is available for start.gg player ID ${profileId}.`);
      }
    }
  }
  const response = await fetch(profileUrl, { cache: 'no-store' });
  if (!response.ok) throw new Error(`Could not load profile (${response.status})`);
  return response.json();
}

Promise.all([
  loadProfile(),
  window.ProfileCharacters.load(),
  loadPlayerDirectory(),
  loadEventsIndex(),
  window.PRBadges ? window.PRBadges.loadAllRankings() : Promise.resolve(null)
]).then(([d, characterData]) => {
  data = d;
  window.ProfileCharacters.setData(characterData);
  render();
  addEventListener('hashchange', () => { resultPage = 1; selectedBestPlacement = null; selectedBestFinishKey = null; isUpsetListOpen = false; upsetShowAll = false; render(); });
}).catch(error => {
  if (window.pfuyLoadError) {
    const isEs = window.i18n?.getLang() === 'es';
    // Hide the empty profile card so the message stands alone.
    const side = document.querySelector('aside.side');
    if (side) side.hidden = true;
    window.pfuyLoadError.show($('#main'), error, {
      title: isEs ? 'Perfil no disponible' : 'Profile unavailable',
      detail: isEs ? undefined : error.message,
      extraHtml: `<a class="link" href="players.html">${isEs ? 'Ver todos los jugadores' : 'Browse all players'}</a>`,
    });
    return;
  }
  $('#main').innerHTML = `<div class="panel glass"><h2>Profile unavailable</h2><p class="muted">${esc(error.message)}</p></div>`;
});

function render() {
  const { player, games } = data;
  const siteBadge = $('#site-badge');
  if (siteBadge) {
    siteBadge.textContent = profileId ? 'PLAYER PROFILE' : 'SAMPLE DATA';
  }
  const hashState = readProfileHash();
  const id = hashState.game || 'overview';
  const historyTab = hashState.tab;
  const sel = games.find(g => g.id === id);
  const G = sel ? [sel] : games;
  const recentSetsForDisplay = sets => (Array.isArray(sets) ? sets : []).filter(set => {
    const opponent = String(set.opponent || '').trim();
    return opponent && !/^unknown$/i.test(opponent) && ['win', 'loss'].includes(set.outcome);
  });
  const recentSetScore = set => {
    const rawScore = String(set.score || '').trim();
    const scores = rawScore.match(/^\s*(\d+)\s*[-–—:]\s*(\d+)\s*[-–—:]\s*(\d+)\s*[-–—:]\s*(\d+)\s*$/);
    if (String(set.setId || '').startsWith('challonge:') && scores) {
      const values = scores.slice(1).map(Number);
      const high = Math.max(...values);
      const low = Math.min(...values);
      return set.outcome === 'win' ? `${high}–${low}` : `${low}–${high}`;
    }
    return rawScore || '—';
  };
  const mostRecentlyPlayedFirst = [...games].sort((a, b) => {
    const latestDate = game => (game.results || []).reduce((latest, result) =>
      typeof result.date === 'string' && result.date > latest ? result.date : latest, '');
    return latestDate(b).localeCompare(latestDate(a));
  });
  const gamesBySetsPlayed = [...games].sort((a, b) => {
    const setCount = game => (game.results || []).reduce((total, result) =>
      total + (Array.isArray(result.sets) ? result.sets.length : 0), 0);
    return setCount(b) - setCount(a) || a.name.localeCompare(b.name);
  });
  const mg = sel || [...games].sort((a, b) => b.events - a.events)[0];
  const firstCharacter = mg?.characters?.[0]?.name;
  const playerPhoto = player.photo || '';
  const hasStructuredLocation = Object.hasOwn(player, 'city') || Object.hasOwn(player, 'country');
  const profileLocation = hasStructuredLocation
    ? [player.city, player.country || 'Uruguay'].filter(value => typeof value === 'string' && value.trim()).join(', ')
    : player.location || '';
  const isEs = (window.i18n && window.i18n.getLang && window.i18n.getLang() === 'es');
  const profileText = key => esc(window.i18n?.t(key) || key);
  const profileActions = (player.playerId || player.startggPlayerId || profileId)
    ? `<div class="profile-compare-links">
         <a class="profile-action profile-action-primary" href="head-to-head.html?p1=${encodeURIComponent(player.playerId || player.startggPlayerId || profileId)}">
           <svg aria-hidden="true" viewBox="0 0 16 16" focusable="false"><path d="M3 5h8m0 0L8.5 2.5M11 5 8.5 7.5M13 11H5m0 0 2.5-2.5M5 11l2.5 2.5"/></svg>
           <span>${profileText('player.compare')}</span>
         </a>
         ${player.startgg ? `<a class="profile-action profile-action-secondary" href="${esc(player.startgg)}" target="_blank" rel="noopener noreferrer" aria-label="${profileText('player.viewStartggNewTab')}" title="${profileText('player.viewStartggNewTab')}">
           <span>start.gg</span>
           <svg aria-hidden="true" viewBox="0 0 16 16" focusable="false"><path d="M9 3h4v4m0-4L7 9M12 9v4H3V4h4"/></svg>
         </a>` : ''}
       </div>`
    : (player.startgg ? `<div class="profile-compare-links"><a class="profile-action profile-action-secondary" href="${esc(player.startgg)}" target="_blank" rel="noopener noreferrer" aria-label="${profileText('player.viewStartggNewTab')}" title="${profileText('player.viewStartggNewTab')}"><span>start.gg</span><svg aria-hidden="true" viewBox="0 0 16 16" focusable="false"><path d="M9 3h4v4m0-4L7 9M12 9v4H3V4h4"/></svg></a></div>` : '');
  $('#profile').innerHTML =
    `<span class="ini${playerPhoto ? '' : ' show'}">${esc(player.tag?.[0] || '?')}</span>
     ${playerPhoto ? `<div class="art"><img src="${esc(playerPhoto)}" alt="${esc(player.tag)}" onerror="this.closest('.profile').querySelector('.ini').classList.add('show'); this.closest('.art').remove()"></div>` : ''}
     ${player.sponsor ? `<div class="profile-detail">${esc(player.sponsor)}</div>` : ''}
     <h1>${esc(player.tag)}</h1>
     ${profileLocation ? `<div class="profile-detail">${esc(profileLocation)}</div>` : ''}
     ${profileActions}`;
  fitPlayerName();

  if (player && player.tag) {
    document.title = `${player.tag} · Platfighters.uy`;
  }

  const overviewLabel = isEs ? 'Resumen' : 'Overview';
  const characterRows = window.ProfileCharacters.rowsFor(player.playerId || player.startggPlayerId || profileId || '');
  $('#tabs').innerHTML = [{ id: 'overview', label: overviewLabel, count: '' },
    ...(characterRows.length ? [{ id: 'characters', label: isEs ? 'Personajes' : 'Characters', count: '' }] : []),
    ...mostRecentlyPlayedFirst.map(g => ({ id: g.id, label: g.name, count: plural(g.events, 'profile.eventsCount') }))]
    .map(t => `<a class="tab${t.id === id ? ' on' : ''}" href="#${encodeURIComponent(t.id)}"><span class="lbl">${esc(t.label)}</span><span class="c">${esc(t.count)}</span></a>`).join('');

  if (id === 'characters' && characterRows.length) {
    window.ProfileCharacters.render($('#main'), player, characterRows);
    return;
  }
  const sum = f => G.reduce((a, g) => a + (Number(f(g)) || 0), 0);
  const ev = sum(g => g.events), w = sum(g => g.wins), l = sum(g => g.losses);
  const placedResults = G.flatMap(game => game.results || []).filter(result => Number.isFinite(Number(result.place)) && Number(result.place) > 0);
  const bestPlace = placedResults.length ? Math.min(...placedResults.map(result => Number(result.place))) : null;
  const bestResults = placedResults.filter(result => Number(result.place) === bestPlace);
  const bestEvent = bestResults.length > 1 ? tr('profile.timesCount', '{n} times', { n: bestResults.length }) : bestResults[0]?.event?.split(' · ')[0] || tr('profile.noPlacement', 'No placement recorded');
  const scoreGames = score => {
    const match = String(score || '').match(/^\s*(\d+)\s*[-–—:]\s*(\d+)\s*$/);
    return match ? { own: Number(match[1]), opp: Number(match[2]), total: Number(match[1]) + Number(match[2]) } : null;
  };
  const stats = [
    ...(!sel ? [['EVENTS ENTERED', ev, ev === 1 ? '' : plural(G.length, 'profile.acrossGames')]] : []),
    ['SET RECORD', `${w}–${l}`, tr('profile.setWinRate', '{n}% set win rate', { n: w + l ? Math.round(100 * w / (w + l)) : 0 })]
  ];
  let mostPlayedOpponent = null;
  if (sel) {
    const upsetCount = Number(sel.upsets) || 0;
    const seededLosses = (sel.results || []).flatMap(result => result.sets || [])
      .map(set => ({ ...set, opponentSeed: set.opponentEventSeed ?? set.opponentSeed }))
      .filter(set => set.outcome === 'loss' && Number(set.opponentSeed) > 0)
      .map(set => ({ ...set, parsedScore: scoreGames(set.score) }))
      .filter(set => set.parsedScore && set.parsedScore.own > 0)
      .sort((a, b) => Number(a.opponentSeed) - Number(b.opponentSeed)
        || (b.parsedScore?.own || 0) - (a.parsedScore?.own || 0)
        || (b.parsedScore?.total || 0) - (a.parsedScore?.total || 0));
    const closestLoss = seededLosses[0];
    const closestLossDetail = closestLoss
      ? `${tr('profile.seed', 'Seed')} ${closestLoss.opponentSeed}${closestLoss.score ? ` (${closestLoss.score})` : ''}`
      : tr('profile.noSeededLosses', 'No seeded losses recorded');
    const upsetStat = upsetCount > 0
      ? ['UPSET WINS', upsetCount, tr('profile.higherSeedsBeaten', 'Higher seeds beaten')]
      : ['CLOSEST UPSET', linkifyOpponent(closestLoss?.opponent, closestLoss?.opponentPlayerId), closestLossDetail];
    stats.push(['BEST PLACING', ord(bestPlace), bestEvent], upsetStat);
  } else {
    const tournamentDates = games.flatMap(game => (game.results || []).map(result => result.date))
      .filter(date => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date))
      .map(date => new Date(`${date}T00:00:00`)).filter(date => Number.isFinite(date.getTime()));
    const since = tournamentDates.length
      ? new Date(Math.min(...tournamentDates.map(date => date.getTime())))
      : (player.activeSince ? new Date(`${player.activeSince}T00:00:00`) : null);
    const latestTournament = tournamentDates.length
      ? new Date(Math.max(...tournamentDates.map(date => date.getTime()))) : null;
    const allResults = games.flatMap(game => game.results || []);
    const singleEventResult = ev === 1 ? allResults[0] : null;
    const today = new Date();
    const sixMonthsAgo = new Date(today);
    sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);
    const stillActive = Boolean(latestTournament && latestTournament >= sixMonthsAgo);
    const activityEnd = stillActive ? today : latestTournament;
    const activeDurationYears = since && activityEnd ? (activityEnd - since) / 31557600000 : null;
    const activeDurationMonths = activeDurationYears === null
      ? null : Math.max(1, Math.min(11, Math.round(activeDurationYears * 12)));
    const activeDuration = activeDurationYears === null
      ? '—'
      : activeDurationYears < 1
        ? plural(activeDurationMonths, 'profile.months')
        : plural(Number(activeDurationYears.toFixed(1)), 'profile.years', { n: activeDurationYears.toLocaleString(locale(), { maximumFractionDigits: 1 }) });
    const formatActivityDate = date => date.toLocaleDateString(locale(), { month: 'short', year: 'numeric' });
    const activityPeriod = singleEventResult
      ? (singleEventResult.event || '').split(' · ')[0]
      : since
        ? latestTournament
          ? stillActive ? tr('profile.since', 'Since {date}', { date: formatActivityDate(since) }) : `${formatActivityDate(since)} – ${formatActivityDate(latestTournament)}`
          : tr('profile.since', 'Since {date}', { date: formatActivityDate(since) })
        : '';
    const tot = {};
    games.forEach(g => (g.headToHead || []).forEach(h => {
      const normKey = String(h.opponent || '').trim().replace(/\s+/g, ' ').toLowerCase();
      if (!normKey || opponentExcludedInGame(g, h.opponent)) return;
      const t = tot[normKey] ||= { name: h.opponent, sets: 0, wins: 0, games: 0 };
      t.sets += h.sets; t.wins += h.wins; t.games++;
    }));
    const topOpponents = Object.values(tot)
      .sort((a, b) => b.sets - a.sets || b.wins - a.wins || a.name.localeCompare(b.name))
      .slice(0, 5);
    const opp = topOpponents[0] || null;
    const oppName = opp ? opp.name : null;
    mostPlayedOpponent = oppName;
    const gameCountLabel = opp ? (opp.games > 1 ? ` · ${plural(opp.games, 'profile.gamesCount')}` : '') : '';
    stats.push(['ACTIVE FOR', singleEventResult ? tr('profile.oneEvent', '1 Event') : activeDuration, activityPeriod],
      ['MOST-PLAYED OPPONENT', oppName || '—', opp ? `${plural(opp.sets, 'profile.sets')} · ${tr('profile.viewRivalries', 'View rivalries')}` : tr('profile.noSetData', 'No set data')]);
  }
  const notableWinsList = [];
  const seenOpponents = new Map();
  for (const win of sel?.notableWins || []) {
    const oppKey = String(win.opponent || '').trim().replace(/\s+/g, ' ').toLowerCase();
    if (!oppKey) continue;
    if (!seenOpponents.has(oppKey)) {
      const entry = { ...win, count: Number(win.count) || 1 };
      seenOpponents.set(oppKey, entry);
      notableWinsList.push(entry);
    } else {
      const existing = seenOpponents.get(oppKey);
      existing.count = (existing.count || 1) + 1;
      if (win.date && (!existing.date || win.date > existing.date)) {
        existing.event = win.event;
        existing.date = win.date;
        existing.score = win.score;
        existing.detail = win.detail;
      }
    }
  }
  const notableWins = notableWinsList.slice(0, 4);
  const mainCharacter = sel?.characters?.find(c => String(c.name || '').toLowerCase() !== 'other');
  const mainCharSlug = mainCharacter ? slug(mainCharacter.name) : 'other';
  const mainCharName = mainCharacter ? mainCharacter.name : 'other';
  const characterFeatureTile = sel
    ? `<div class="tile glass character-feature-tile"><img src="assets/renders/${esc(sel.slug)}/full/${mainCharSlug}.webp" alt="${esc(mainCharName)}" onerror="if(!this.dataset.fallback){this.dataset.fallback='1';this.src='assets/renders/${esc(sel.slug)}/full/other.webp'}else{this.remove()}"></div>`
    : '';
  const tiles = stats.map(([a, b, c]) => {
    const tileClass = `tile glass${a === 'MOST-PLAYED OPPONENT' ? ' tile-opponent' : a === 'BEST PLACING' ? ' tile-best-placement' : a === 'ACTIVE FOR' ? ' tile-active-for' : a === 'CLOSEST UPSET' ? ' tile-upset-fallback' : a === 'UPSET WINS' ? ' tile-upset-wins' : ''}`;
    const valHtml = a === 'CLOSEST UPSET' ? b : esc(b);
    const contents = `<span class="label">${esc(tr(`profile.stat.${slug(a)}`, a))}</span><span class="val">${valHtml}</span>${c ? `<span class="sub">${esc(c)}</span>` : ''}`;
    return a === 'MOST-PLAYED OPPONENT' && mostPlayedOpponent
      ? `<button class="${tileClass} opponent-tile-button" type="button" aria-expanded="${isOpponentListOpen}" aria-controls="opponent-history">${contents}<svg class="tile-chevron" viewBox="0 0 16 16" aria-hidden="true"><path d="m3 6 5 5 5-5" fill="none" stroke="currentColor" stroke-width="1.5"/></svg></button>`
      : a === 'BEST PLACING' && sel && bestPlace !== null
        ? `<button class="${tileClass} best-placement-tile-button" type="button" aria-expanded="${selectedBestPlacement === sel.id}" aria-controls="best-placement-history">${contents}</button>`
      : a === 'UPSET WINS' && sel
        ? `<button class="${tileClass} upset-tile-button" type="button" aria-expanded="${isUpsetListOpen}" aria-controls="upset-history">${contents}</button>`
      : `<div class="${tileClass}">${contents}</div>`;
  }).join('') + characterFeatureTile;

  // Power rankings history box for Game tab
  let prHistoryHtml = '';
  if (sel) {
    let rankingList = Array.isArray(sel.rankings) ? [...sel.rankings] : [];
    // Fallback: if sel.rankings is not explicitly in profile data, check PRBadges cache
    if (!rankingList.length && window.PRBadges && window.PRBadges.getPlayerRankingsForGame) {
      const cached = window.PRBadges.getPlayerRankingsForGame(player.tag, sel.id || sel.slug);
      if (cached && cached.length) {
        rankingList = cached.map(entry => {
          const r = entry.ranking;
          const p = entry.playerEntry;
          const periodStr = r._periodFormatted || (r.period?.start || r.start || '2025').slice(0, 4);
          const endStr = r.period?.end || r.end || r.period?.start || r.start || '';
          const res = {
            id: r.id,
            name: r.title || r.name || 'Power Rankings',
            period: periodStr,
            end: endStr,
            placement: entry.isHM ? null : p.placement,
            honorableMention: Boolean(entry.isHM)
          };
          if (p.points !== undefined && p.points !== null) {
            res.points = p.points;
          }
          return res;
        });
      }
    }

    if (rankingList.length > 0) {
      // Sort by end date, newest first
      rankingList.sort((a, b) => String(b.end || '').localeCompare(String(a.end || '')));

      const hasMoreThanThree = rankingList.length > 3;
      const rowsHtml = rankingList.map((item, idx) => {
        const isHM = Boolean(item.honorableMention);
        const placeNum = isHM ? NaN : Number(item.placement);
        const ordStr = isHM ? 'HM' : ord(placeNum);
        let prColorVar = 'var(--accent, #9FD6FF)';
        if (isHM) prColorVar = 'var(--muted, #AEB6C7)';
        else if (placeNum === 1) prColorVar = 'var(--gold, #F5C542)';
        else if (placeNum === 2) prColorVar = 'var(--silver, #C9D1DC)';
        else if (placeNum === 3) prColorVar = 'var(--bronze, #CD7F32)';

        let fontSize = '15px';
        if (ordStr.length >= 5) fontSize = '12px';
        else if (ordStr.length === 4) fontSize = '13px';

        const hexSvg = `
          <div class="pr-history-hex${isHM ? ' is-hm' : ''}" aria-hidden="true">
            <svg viewBox="0 0 48 48" focusable="false" style="--pr-color: ${prColorVar}">
              <polygon points="24,3 43,13.5 43,34.5 24,45 5,34.5 5,13.5"></polygon>
              <text x="24" y="24" font-size="${fontSize}">${esc(ordStr)}</text>
            </svg>
          </div>
        `;

        const nameHtml = `<span class="pr-history-name">${esc(item.name || 'Power Rankings')}</span>`;
        const metaHtml = `<span class="pr-history-meta">${esc(sel.name)} · ${esc(item.period || '')}${isHM ? ` · ${esc(lx('Honorable mention', 'Mención honorífica'))}` : ''}</span>`;
        const infoHtml = `<div class="pr-history-info">${nameHtml}${metaHtml}</div>`;

        let pointsHtml = '';
        if (item.points !== undefined && item.points !== null && !isNaN(Number(item.points))) {
          const formattedPoints = Number(item.points).toLocaleString('en-US');
          pointsHtml = `<span class="pr-history-points">${esc(formattedPoints)} ${lx('pts', 'pts')}</span>`;
        }

        const linkTitle = item.name || 'Power Rankings';
        const linkHtml = `<a class="pr-history-link" href="ranking.html?id=${encodeURIComponent(item.id)}" aria-label="${esc(lx('Read ranking', 'Ver ranking'))}: ${esc(linkTitle)}">${lx('Read ranking', 'Ver ranking')}</a>`;

        const isHidden = hasMoreThanThree && idx >= 3;
        const hiddenAttr = isHidden ? ' hidden' : '';
        const extraClass = isHidden ? ' pr-history-row-extra' : '';

        return `<div class="pr-history-row${extraClass}" style="--pr-color: ${prColorVar}"${hiddenAttr}>${hexSvg}${infoHtml}${pointsHtml}${linkHtml}</div>`;
      }).join('');

      let toggleButtonHtml = '';
      if (hasMoreThanThree) {
        toggleButtonHtml = `<button class="quiet-button load-more-results pr-history-toggle" type="button" aria-expanded="false" aria-controls="pr-history-extra-rows">${esc(tr('profile.showAllResults', 'Show all results'))}</button>`;
      }

      prHistoryHtml = `
        <div class="panel glass pr-history-box" id="pr-history-box">
          <h2>${lx('Power rankings', 'Power rankings')}</h2>
          <div class="pr-history-rows" id="pr-history-extra-rows">
            ${rowsHtml}
          </div>
          ${toggleButtonHtml}
        </div>
      `;
    }
  }

  let middle;
  if (!sel) {
    middle = `<h2 class="sec" style="margin:4px 4px 0">${esc(tr('profile.gamesPlayed', 'Games played'))}</h2><div class="cards">` +
      gamesBySetsPlayed.map(g => {
        const character = g.characters?.[0]?.name || 'other';
        const eventWins = (g.results || []).filter(result => Number(result.place) === 1).length;
        const bestLabel = eventWins
          ? plural(eventWins, 'profile.wonEvents')
          : tr('profile.bestPlace', 'Best: {place}', { place: ord(g.bestPlace) });

        // Check if player is ranked in the latest chronologically published PR for this game
        let badgeHtml = '';
        if (window.PRBadges && window.PRBadges.getPlayerEntryInLatestRanking) {
          const entry = window.PRBadges.getPlayerEntryInLatestRanking(player.tag, g.id || g.slug);
          if (entry) {
            badgeHtml = window.PRBadges.renderCompact(entry, {
              className: 'card-pr-badge pr-badge--compact',
              showGame: false,
              periodText: entry.badgeText,
              nested: true
            });
          }
        }

        return `<a class="card glass" href="#${encodeURIComponent(g.id)}"><span class="ini">${esc(character[0])}</span><img class="bg" src="assets/renders/${esc(g.slug)}/portraits/${slug(character)}.webp" alt="" onload="this.previousElementSibling.remove()" onerror="if(!this.dataset.fallback){this.dataset.fallback='1';this.src='assets/renders/${esc(g.slug)}/portraits/other.webp'}else{this.remove()}">
        <b>${esc(g.name)}</b><span class="muted">${esc(plural(g.events, 'profile.eventsCount'))}</span>
        <span class="rec">${g.wins}–${g.losses}</span><span class="muted">${bestLabel}</span>${badgeHtml}</a>`;
      }).join('') + `</div>`;
  } else {
    middle = prHistoryHtml + `<div class="row2">
      <div class="panel glass"><h2>${lx('Character usage', 'Uso de personajes')}</h2>${(sel.characters || []).map(c =>
        `<div class="usage"><div class="usage-row"><span class="stock-icon"><span>${esc(c.name[0])}</span><img src="assets/renders/${esc(sel.slug)}/stocks/${slug(c.name)}.webp" alt="" onload="this.previousElementSibling.remove()" onerror="if(!this.dataset.fallback){this.dataset.fallback='1';this.src='assets/renders/${esc(sel.slug)}/stocks/other.webp'}else{this.parentElement.remove()}"></span><span>${esc(c.name)}</span><span class="mono usage-percent">${Number(c.usage).toFixed(1)}%</span></div><div class="bar"><i style="width:${Number(c.usage) || 0}%"></i></div></div>`).join('') || `<p class="muted">${lx('No character selections recorded.', 'No hay personajes registrados.')}</p>`}</div>
      <div class="panel glass"><h2>${lx('Notable wins', 'Victorias destacadas')}</h2>${notableWins.map(x => {
        const tournamentName = ((x.event || x.detail?.split(' · ').slice(1).join(' · ') || '').split(' · ')[0]);
        let dateStr = x.date;
        if (!dateStr && sel?.results) {
          const matchResult = sel.results.find(r => (r.event || '').split(' · ')[0] === tournamentName);
          if (matchResult) dateStr = matchResult.date;
        }
        const dateFmt = fmtMonthYear(dateStr);
        const count = Number(x.count) || 1;
        const tourneyAndDate = `${esc(tournamentName)}${dateFmt ? ` <span aria-hidden="true">·</span> ${esc(dateFmt)}` : ''}`;
        const metaHtml = count > 1
          ? `${count} ${pl(count, 'time', 'times', 'vez', 'veces')} <span aria-hidden="true">·</span> ${lx('Latest', 'Última')}: ${tourneyAndDate}`
          : tourneyAndDate;
        return `<div class="win"><span class="win-main"><b class="win-opponent">${linkifyOpponent(x.opponent, x.opponentPlayerId)}</b><small class="win-meta">${metaHtml}</small></span><span class="mono muted win-detail">${esc(x.score || x.detail?.split(' · ')[0] || '—')}</span></div>`;
      }).join('') || `<p class="muted">${lx('No notable wins recorded.', 'No hay victorias destacadas registradas.')}</p>`}</div>
    </div>
    <div class="panel glass">
      <div class="chart-header">
        <div class="profile-history-tabs" role="tablist" aria-label="${lx('Ranking history chart', 'Gráfico del historial de ranking')}">
          ${[['placement',lx('Placement', 'Puestos')],['points',lx('Points', 'Puntos')],['rank',lx('Rank', 'Posición')]].map(([key,label]) => `<button type="button" role="tab" id="profile-history-tab-${key}" aria-selected="${historyTab===key}" tabindex="${historyTab===key?'0':'-1'}" class="profile-history-tab${historyTab===key?' active':''}" data-history-tab="${key}">${label}</button>`).join('')}
        </div>
        <div class="chart-controls">
          <button class="quiet-button chart-zoom-in" type="button" title="${lx('Zoom in', 'Acercar')}">+</button>
          <button class="quiet-button chart-zoom-out" type="button" title="${lx('Zoom out', 'Alejar')}">−</button>
          <button class="quiet-button chart-zoom-reset" type="button" title="${lx('Reset zoom', 'Restablecer zoom')}">${lx('Reset', 'Restablecer')}</button>
        </div>
      </div>
      <h2 class="profile-history-title" id="profile-history-title">${historyTab === 'points' ? lx('Points history', 'Historial de puntos') : historyTab === 'rank' ? lx('Rank position', 'Posición en el ranking') : lx('Placement history', 'Historial de puestos')}</h2>
      <div id="profile-history" data-tab="${historyTab}" data-game="${esc(sel.slug || sel.id)}" data-player="${esc(player.playerId || player.startggPlayerId || profileId || '')}" data-system="${esc(hashState.system)}" data-mode="${esc(hashState.mode)}" data-start="${esc(hashState.start)}" data-end="${esc(hashState.end)}">
        ${historyTab !== 'placement' ? profileHistoryFilters(hashState) : ''}
        <div class="profile-history-stats" hidden></div>
        <div class="profile-history-chart">${historyTab === 'placement' ? chart(sel) : `<p class="muted">${lx('Loading ranking history…', 'Cargando historial de ranking…')}</p>`}</div>
        <div class="profile-history-legend">${historyTab === 'placement' ? lx('Gold dot: 1st place', 'Punto dorado: 1.er puesto') : ''}</div>
      </div>
    </div>`;
  }

  const opponentHistory = isOpponentListOpen
    ? (() => {
      const rivalryGames = G;
      const allOpponentStats = Object.values(rivalryGames.reduce((tot, game) => {
        (game.headToHead || []).forEach(h => {
          const key = String(h.opponent || '').trim().replace(/\s+/g, ' ').toLowerCase();
          if (!key || opponentExcludedInGame(game, h.opponent)) return;
          const row = tot[key] ||= { name: h.opponent, sets: 0, wins: 0, games: [], opponentPlayerId: h.opponentPlayerId || '', gameSets: [] };
          row.sets += Number(h.sets) || 0;
          row.wins += Number(h.wins) || 0;
          row.games.push(game);
          row.gameSets.push({ game, sets: Number(h.sets) || 0, wins: Number(h.wins) || 0 });
          row.opponentPlayerId ||= h.opponentPlayerId || '';
        });
        return tot;
      }, {})).map(o => {
        const sets = rivalryGames.flatMap(game => (game.results || []).flatMap(result => (result.sets || [])
          .filter(set => String(set.opponent || '').split(/\s*[,/]\s*/).some(name => name.trim().toLowerCase() === o.name.toLowerCase()))
          .map(set => ({ ...set, gameId: game.id || game.slug, date: result.date }))));
        o.lastMet = sets.map(set => set.date || '').sort().at(-1) || '';
        o.lastMetByGame = Object.fromEntries(o.gameSets.map(({ game }) => [game.id || game.slug, sets.filter(set => set.gameId === (game.id || game.slug)).map(set => set.date || '').sort().at(-1) || '']));
        return o;
      }).sort((a, b) => b.sets - a.sets || a.name.localeCompare(b.name));
      const h2hSummary = allOpponentStats.reduce((counts, opponent) => {
        if (opponent.wins > opponent.sets - opponent.wins) counts.ahead++;
        else if (opponent.wins < opponent.sets - opponent.wins) counts.behind++;
        else counts.even++;
        return counts;
      }, { ahead: 0, even: 0, behind: 0 });
      const topOpponentRows = allOpponentStats.map(o => {
        const directoryEntry = playerDirectory.find(entry => String(entry.playerId) === String(o.opponentPlayerId) || [entry.tag, ...(entry.aliases || [])].some(tag => String(tag || '').trim().replace(/\s+/g, ' ').toLowerCase() === o.name.toLowerCase()));
        const opponentId = o.opponentPlayerId || directoryEntry?.playerId || '';
        const sharedGame = [...o.gameSets].sort((a, b) => b.sets - a.sets)[0]?.game;
        return `<div class="opponent-row-wrap">
          <div class="rivalry-row" data-name="${esc(o.name.toLowerCase())}" data-sets="${o.sets}" data-wins="${o.wins}" data-last-met="${esc(o.lastMet)}" data-game-stats="${esc(JSON.stringify(Object.fromEntries(o.gameSets.map(({ game, sets, wins }) => [game.id || game.slug, { sets, wins, lastMet: o.lastMetByGame[game.id || game.slug] || '' }]))))}" data-game-ids="${esc(o.games.map(game => game.id || game.slug).join(','))}" data-game-map="${esc(o.gameSets.map(({ game }) => `${game.id || game.slug}:${game.slug}`).join(','))}" data-player-id="${esc(opponentId)}" data-game-slug="${esc(sharedGame?.slug || '')}">
            <div class="opponent-row-button">
              <span class="rivalry-opponent"><img class="rivalry-character" alt="" hidden><span class="rivalry-identity"><span class="rivalry-sponsor">${esc(directoryEntry?.sponsor || '')}</span><span class="opponent-row-name">${esc(o.name)}</span></span></span>
              <span class="rivalry-record"><span class="opponent-row-record mono">${o.wins}–${o.sets - o.wins}</span><span class="rivalry-bar" aria-hidden="true"><i style="width:${o.sets ? 100 * o.wins / o.sets : 0}%"></i><b></b></span></span>
              <span class="rivalry-games">${[...o.gameSets].sort((a, b) => b.sets - a.sets).map(({ game: g }) => `<span>${esc(({ 'rivals-2':'R2', 'rivals-of-aether':'RoA', ultimate:'Ulti', 'project-plus':'P+' }[g.slug] || g.name))}</span>`).join('')}</span>
              <span class="rivalry-meta"><span class="mono rivalry-set-count">${o.sets}</span><span class="rivalry-last-met">${o.lastMet ? esc(fmt(o.lastMet)) : '—'}</span></span>
            </div>
            <a class="rivalry-compare" href="head-to-head.html?p1=${encodeURIComponent(player.playerId || player.startggPlayerId || profileId || '')}${opponentId ? `&p2=${encodeURIComponent(opponentId)}` : ''}">${lx('Compare', 'Comparar')} →</a>
            <a class="rivalry-mobile-link" href="head-to-head.html?p1=${encodeURIComponent(player.playerId || player.startggPlayerId || profileId || '')}${opponentId ? `&p2=${encodeURIComponent(opponentId)}` : ''}" aria-label="${esc(lx(`View ${o.name} rivalry`, `Ver rivalidad con ${o.name}`))}"></a>
          </div>
        </div>`;
      }).join('');

      return `<div class="panel glass opponent-history" id="opponent-history">
        <div class="opponent-history-heading"><div><h2>${sel ? `${lx('Opponents', 'Rivales')} · ${esc(sel.name)}` : lx('Rivalries', 'Rivalidades')}</h2><p class="rivalry-description">${esc(lx(`The opponents ${player.tag || player.name || 'this player'} has played the most, across all games.`, `Los rivales que más enfrentó ${player.tag || player.name || 'este jugador'}, en todos los juegos.`))}</p><div class="rivalry-summary"><span class="rivalry-summary-label">VS ${allOpponentStats.length} ${pl(allOpponentStats.length, 'OPPONENT', 'OPPONENTS', 'RIVAL', 'RIVALES')}</span><button class="rivalry-summary-count ahead" type="button" data-result-filter="ahead" aria-pressed="false"><i></i><b>${h2hSummary.ahead}</b> ${lx('ahead', 'a favor')}</button><button class="rivalry-summary-count even" type="button" data-result-filter="even" aria-pressed="false"><i></i><b>${h2hSummary.even}</b> ${lx('even', 'parejos')}</button><button class="rivalry-summary-count behind" type="button" data-result-filter="behind" aria-pressed="false"><i></i><b>${h2hSummary.behind}</b> ${lx('behind', 'en contra')}</button></div></div><button class="quiet-button rivalry-close close-opponent-history" type="button" aria-label="${lx('Close rivalries', 'Cerrar rivalidades')}" title="${lx('Close', 'Cerrar')}">×</button></div>
        <div class="rivalry-controls"><div class="rivalry-sort"><button class="rivalry-sort-chip active" data-sort="sets" type="button">${lx('Most played', 'Más jugados')}</button><button class="rivalry-sort-chip" data-sort="best" type="button">${lx('Best record', 'Mejor récord')}</button><button class="rivalry-sort-chip" data-sort="worst" type="button">${lx('Worst record', 'Peor récord')}</button></div><details class="rivalry-game-picker"><summary class="rivalry-game-trigger">${lx('All games', 'Todos los juegos')}</summary><div class="rivalry-game-menu" role="group" aria-label="${lx('Filter opponents by game', 'Filtrar rivales por juego')}"><button class="rivalry-game-option selected" type="button" data-game-value="all" aria-pressed="true">${lx('All games', 'Todos los juegos')}</button>${rivalryGames.map(game => `<button class="rivalry-game-option" type="button" data-game-value="${esc(game.id || game.slug)}" aria-pressed="false">${esc(game.name)}</button>`).join('')}</div></details><select class="rivalry-game-select" aria-label="${lx('Filter opponents by game', 'Filtrar rivales por juego')}" hidden><option value="all">${lx('All games', 'Todos los juegos')}</option>${rivalryGames.map(game => `<option value="${esc(game.id || game.slug)}">${esc(game.name)}</option>`).join('')}</select><a class="rivalry-primary" href="head-to-head.html?p1=${encodeURIComponent(player.playerId || player.startggPlayerId || profileId || '')}">${lx('See all', 'Ver todos')}</a></div>
        <div class="rivalry-table-head"><span>${lx('OPPONENT', 'RIVAL')}</span><span>${lx('RECORD', 'RÉCORD')}</span><span>${lx('GAMES', 'JUEGOS')}</span><span>SETS</span><span>${lx('LAST MET', 'ÚLTIMO CRUCE')}</span><span></span></div>
        <div class="most-played-list">${topOpponentRows || `<p class="muted">${lx('No set data available.', 'No hay datos de sets.')}</p>`}</div>
        <a class="rivalry-all" href="head-to-head.html?p1=${encodeURIComponent(player.playerId || player.startggPlayerId || profileId || '')}">${allOpponentStats.length === 1 ? lx('1 opponent', '1 rival') : lx(`All ${allOpponentStats.length} opponents`, `Los ${allOpponentStats.length} rivales`)} →</a>
      </div>`;
    })()
    : '';
  const bestPlacementHistory = sel && selectedBestPlacement === sel.id
    ? (() => {
      const validResults = (sel.results || [])
        .filter(result => Number.isFinite(Number(result.place)) && Number(result.place) > 0);
      const targetPlace = Number(sel.bestPlace ?? bestPlace);
      const bestResults = validResults.filter(result => Number(result.place) === targetPlace);
      const tournaments = bestResults.length >= 5
        ? bestResults.sort((a, b) => (b.date || '').localeCompare(a.date || ''))
        : validResults
          .sort((a, b) => Number(a.place) - Number(b.place) || (b.date || '').localeCompare(a.date || ''))
          .slice(0, 5);

      const itemsHtml = tournaments.map((result, idx) => {
        const eventTitle = (result.event || '').split(' · ')[0];
        const tSlug = getTournamentSlug(result);
        const eventUrl = result.displaySeparately && result.eventKey
          ? `event.html?tournament=${encodeURIComponent(tSlug)}&event=${encodeURIComponent(result.eventKey)}`
          : `event.html?tournament=${encodeURIComponent(tSlug)}`;
        const finishKey = result.eventKey || `${result.event}-${result.date}-${idx}`;
        const isExpanded = selectedBestFinishKey === finishKey;

        let expandedSetsHtml = '';
        if (isExpanded) {
          const sets = result.sets || [];
          const setRows = sets.length ? sets.map(set => {
            const outcome = ['win', 'loss'].includes(set.outcome) ? set.outcome : 'unknown';
            const isPools = set.phase && /\bpools\b/i.test(set.phase);
            const roundHtml = (!isPools && set.round) ? `<small>${esc(roundLabel(set.round))}</small>` : '';

            let vodHtml = '<span class="set-vod"></span>';
            const ytIconSvg = `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22.54 6.42a2.78 2.78 0 0 0-1.94-2C18.88 4 12 4 12 4s-6.88 0-8.6.46a2.78 2.78 0 0 0-1.94 2A29 29 0 0 0 1 11.75a29 29 0 0 0 .46 5.33A2.78 2.78 0 0 0 3.4 19.1c1.72.46 8.6.46 8.6.46s6.88 0 8.6-.46a2.78 2.78 0 0 0 1.94-2 29 29 0 0 0 .46-5.25 29 29 0 0 0-.46-5.43z"></path><polygon points="9.75 15.02 15.5 11.75 9.75 8.48 9.75 15.02"></polygon></svg>`;
            if (set.vods && set.vods.length > 0) {
              if (set.vods.length === 1) {
                const v = set.vods[0];
                vodHtml = `<span class="set-vod"><a href="${esc(v.url)}" target="_blank" rel="noopener noreferrer" class="set-vod-yt-link" title="${esc(v.title || tr('profile.watchVod', 'Watch VOD'))}" aria-label="${esc(v.title || tr('profile.watchVod', 'Watch VOD'))}">${ytIconSvg}</a></span>`;
              } else {
                const vodItems = set.vods.map((v, vIdx) => `<li><a href="${esc(v.url)}" target="_blank" rel="noopener noreferrer">${v.title ? esc(v.title) : `Video ${vIdx + 1}`} ↗</a></li>`).join('');
                vodHtml = `<span class="set-vod"><span class="set-vod-multi"><button type="button" class="set-vod-yt-link" title="${esc(tr('profile.vodsAvailable', '{n} VODs available', { n: set.vods.length }))}" aria-label="${esc(tr('profile.vodsAvailable', '{n} VODs available', { n: set.vods.length }))}" style="cursor:pointer; border:0;" onclick="const m=this.nextElementSibling; const isOpen=m.style.display==='block'; document.querySelectorAll('.vod-multi-menu').forEach(el=>el.style.display='none'); if(!isOpen) m.style.display='block'; event.stopPropagation();">${ytIconSvg}</button><ul class="vod-multi-menu">${vodItems}</ul></span></span>`;
              }
            }

            return `<div class="set-row">
              <span class="set-phase"><b>${esc(set.phase && set.phase !== 'Phase not recorded' ? roundLabel(set.phase) : tr('profile.setBracket', 'Bracket'))}</b>${roundHtml}</span>
              <span class="set-opponent">${linkifyOpponent(set.opponent || tr('profile.unknownOpponent', 'Unknown'), set.opponentPlayerId)}</span>
              <span class="set-score">${esc(set.score || '—')}</span>
              <span class="set-result ${outcome}">${outcome === 'unknown' ? lx('RESULT UNKNOWN', 'RESULTADO DESCONOCIDO') : outcome === 'win' ? lx('WIN', 'VICTORIA') : lx('LOSS', 'DERROTA')}</span>
              ${vodHtml}
            </div>`;
          }).join('') : `<p class="set-empty muted">${esc(tr('profile.noSetDetails', 'No set details were recorded for this event.'))}</p>`;

          expandedSetsHtml = `<div class="best-finish-sets-expanded set-details">
            <div class="set-head"><span>${lx('PHASE', 'FASE')}</span><span>${lx('OPPONENT', 'RIVAL')}</span><span>${lx('SCORE', 'MARCADOR')}</span><span>${lx('RESULT', 'RESULTADO')}</span><span>VODS</span></div>
            ${setRows}
          </div>`;
        }

        return `<div class="best-finish-item">
          <div class="opponent-set-row best-finish-row${isExpanded ? ' active' : ''}" tabindex="0" role="button" aria-expanded="${isExpanded}" data-finish-key="${esc(finishKey)}">
            <span class="opponent-set-context">
              <b><a class="event-link opponent-link" href="${esc(eventUrl)}">${esc(eventTitle)}</a></b>
              <small>${fmt(result.date)}${result.entrants ? ` · ${window.i18n.countText(result.entrants, 'entrant', 'entrants', 'participante', 'participantes')}` : ''}</small>
            </span>
            <span class="opponent-set-score ${result.place <= 3 ? `top3 p${result.place}` : ''}">${ord(result.place)}</span>
          </div>
          ${expandedSetsHtml}
        </div>`;
      }).join('');

      return `<div class="panel glass opponent-history" id="best-placement-history"><div class="opponent-history-heading"><h2>${lx('Best finishes', 'Mejores resultados')}</h2><button class="quiet-button close-best-placement-history" type="button">${lx('Close', 'Cerrar')}</button></div>${itemsHtml || `<p class="muted">${lx('No tournaments recorded for this placement.', 'No hay torneos registrados con este puesto.')}</p>`}</div>`;
    })()
    : '';

  // Upset wins list: every set won against a better seed, sortable by upset factor or by date.
  const upsetHistory = sel && isUpsetListOpen
    ? (() => {
      // Upset factor: how many double-elimination placement tiers (1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33...) separate the seeds.
      const tierBounds = [1, 2, 3, 4];
      tierBounds.push(5);
      for (let step = 2; tierBounds.at(-1) < 4096; step *= 2) { tierBounds.push(tierBounds.at(-1) + step); tierBounds.push(tierBounds.at(-1) + step); }
      const seedTier = seed => tierBounds.filter(bound => bound <= seed).length - 1;
      // Event seeds (the seed a player entered with), not a later phase's re-seed after pools.
      const seedsOf = set => ({ own: Number(set.ownEventSeed ?? set.ownSeed) || 0, opp: Number(set.opponentEventSeed ?? set.opponentSeed) || 0 });
      const isUpsetWin = set => { const { own, opp } = seedsOf(set); return set.outcome === 'win' && own > 0 && opp > 0 && own > opp; };
      const isUpsetLoss = set => { const { own, opp } = seedsOf(set); return set.outcome === 'loss' && own > 0 && opp > 0 && opp > own; };
      const collect = test => (sel.results || []).flatMap(result => (result.sets || []).filter(test).map(set => {
        const { own, opp } = seedsOf(set);
        const [low, high] = own > opp ? [own, opp] : [opp, own];
        return { set, result, own, opp, factor: seedTier(low) - seedTier(high), ratio: low / high };
      }));
      const upsetWins = collect(isUpsetWin), upsetLosses = collect(isUpsetLoss);
      const byRecency = (a, b) => (b.result.date || '').localeCompare(a.result.date || '') || (Number(b.set.startedAt) || 0) - (Number(a.set.startedAt) || 0);
      const sorter = upsetSort === 'recent' ? byRecency : (a, b) => b.factor - a.factor || b.ratio - a.ratio || byRecency(a, b);
      upsetWins.sort(sorter);
      upsetLosses.sort(sorter);
      const limit = 8;
      const ufLabel = tr('profile.upsetFactor', 'Upset factor');
      const rowHtml = (lost, { set, result, own, opp, factor }) => {
        const eventTitle = (result.event || '').split(' · ')[0];
        const tSlug = getTournamentSlug(result);
        const eventUrl = result.displaySeparately && result.eventKey
          ? `event.html?tournament=${encodeURIComponent(tSlug)}&event=${encodeURIComponent(result.eventKey)}`
          : `event.html?tournament=${encodeURIComponent(tSlug)}`;
        const isPools = set.phase && /\bpools\b/i.test(set.phase);
        const round = !isPools && set.round ? set.round : (set.phase && set.phase !== 'Phase not recorded' ? set.phase : '');
        const seeds = lost
          ? tr('profile.upsetLossSeeds', 'Seed {own} lost to {opp}', { own, opp })
          : tr('profile.upsetSeeds', 'Seed {own} beat {opp}', { own, opp });
        return `<div class="opponent-set-row upset-row">
          <span class="opponent-set-context">
            <b>${linkifyOpponent(set.opponent || tr('profile.unknownOpponent', 'Unknown'), set.opponentPlayerId)}</b>
            <small><a class="event-link" href="${esc(eventUrl)}">${esc(eventTitle)}</a>${round ? ` · ${esc(roundLabel(round))}` : ''}</small>
            <small class="upset-seed-line">${esc(fmt(result.date))} · ${esc(seeds)}</small>
          </span>
          <span class="upset-factor${lost ? ' loss' : ''}" title="${esc(`${ufLabel}: ${factor}`)}">${esc(tr('profile.upsetFactorShort', 'UF {n}', { n: factor }))}</span>
          <span class="opponent-set-score upset-score">${esc(set.score || '—')}</span>
        </div>`;
      };
      const column = (lost, list, title, empty) => `<section class="upset-column${lost ? ' upset-column-losses' : ''}">
          <h3 class="rivalry-summary-count ${lost ? 'behind' : 'ahead'}"><i></i><b>${list.length}</b> ${esc(title)}</h3>
          <div class="upset-list">${(upsetShowAll ? list : list.slice(0, limit)).map(item => rowHtml(lost, item)).join('') || `<p class="muted">${esc(empty)}</p>`}</div>
        </section>`;
      const chip = (value, label) => `<button class="rivalry-sort-chip upset-sort-chip${upsetSort === value ? ' active' : ''}" type="button" data-upset-sort="${value}" aria-pressed="${upsetSort === value}">${esc(label)}</button>`;
      const longest = Math.max(upsetWins.length, upsetLosses.length);
      const who = player.tag || player.name || '';
      return `<div class="panel glass opponent-history upset-history" id="upset-history">
        <div class="opponent-history-heading"><div><h2>${esc(tr('profile.upsetsTitle', 'Upsets · {game}', { game: sel.name }))}</h2><p class="rivalry-description">${esc(tr('profile.upsetsDescription', 'Sets {player} won against a better seed, and sets lost to a worse seed. UF (upset factor) counts the bracket placements between the two seeds.', { player: who }))}</p></div><button class="quiet-button close-upset-history" type="button">${esc(tr('profile.close', 'Close'))}</button></div>
        <div class="rivalry-controls upset-controls"><div class="rivalry-sort" role="group" aria-label="${esc(tr('profile.sortUpsets', 'Sort upsets'))}">${chip('magnitude', tr('profile.upsetSortMagnitude', 'Biggest upset'))}${chip('recent', tr('profile.upsetSortRecent', 'Most recent'))}</div></div>
        <div class="upset-columns">
          ${column(false, upsetWins, tr('profile.upsetWinsHeading', 'Upset wins'), tr('profile.noUpsets', 'No upset wins recorded.'))}
          ${column(true, upsetLosses, tr('profile.upsetLossesHeading', 'Times upset'), tr('profile.noUpsetLosses', 'No upset losses recorded.'))}
        </div>
        ${longest > limit ? `<button class="quiet-button upset-list-toggle" type="button" aria-expanded="${upsetShowAll}">${esc(upsetShowAll ? tr('profile.showFewer', 'Show fewer') : tr('profile.showAllUpsets', 'Show all'))}</button>` : ''}
      </div>`;
    })()
    : '';

  const allRows = G.flatMap(g => (g.results || []).map(r => ({ ...r, game: g.name })))
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const pageSize = sel ? 8 : 5;
  const rows = allRows.slice(0, pageSize * resultPage);
  const results = `<div class="panel glass"><h2>${sel ? esc(tr('profile.gameResults', '{game} results', { game: sel.name })) : esc(tr('profile.recentResults', 'Recent results'))}</h2><div class="table profile-results-table">
    <div class="tr head"><span>${esc(tr('profile.col.event', 'EVENT'))}</span><span>${esc(tr('profile.col.date', 'DATE'))}</span><span>${esc(tr('profile.col.seed', 'SEED'))}</span><span>${esc(tr('profile.col.place', 'PLACE'))}</span><span>${esc(tr('profile.col.entrants', 'ENTRANTS'))}</span></div>` +
    (rows.length ? rows.map((r, index) => {
      const detailsId = `set-details-${index}`;
      const sets = recentSetsForDisplay(r.sets);
      const hasVods = sets.some(set => Array.isArray(set.vods) && set.vods.length > 0);
      const setRows = sets.length ? sets.map(set => {
        const outcome = ['win', 'loss'].includes(set.outcome) ? set.outcome : 'unknown';
        const phase = set.phase && set.phase !== 'Phase not recorded' ? set.phase : window.i18n?.t?.('profile.setBracket') || 'Bracket';
        const isPools = set.phase && /\bpools\b/i.test(set.phase);
        const roundHtml = (!isPools && set.round) ? `<small>${esc(roundLabel(set.round))}</small>` : '';

        let vodHtml = hasVods ? '<span class="set-vod"></span>' : '';
        const ytIconSvg = `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22.54 6.42a2.78 2.78 0 0 0-1.94-2C18.88 4 12 4 12 4s-6.88 0-8.6.46a2.78 2.78 0 0 0-1.94 2A29 29 0 0 0 1 11.75a29 29 0 0 0 .46 5.33A2.78 2.78 0 0 0 3.4 19.1c1.72.46 8.6.46 8.6.46s6.88 0 8.6-.46a2.78 2.78 0 0 0 1.94-2 29 29 0 0 0 .46-5.25 29 29 0 0 0-.46-5.43z"></path><polygon points="9.75 15.02 15.5 11.75 9.75 8.48 9.75 15.02"></polygon></svg>`;
        if (set.vods && set.vods.length > 0) {
          if (set.vods.length === 1) {
            const v = set.vods[0];
            vodHtml = `<span class="set-vod"><a href="${esc(v.url)}" target="_blank" rel="noopener noreferrer" class="set-vod-yt-link" title="${esc(v.title || window.i18n?.t?.('profile.watchVod') || 'Watch VOD')}" aria-label="${esc(v.title || window.i18n?.t?.('profile.watchVod') || 'Watch VOD')}">${ytIconSvg}</a></span>`;
          } else {
            // Multiple VODs: dropdown/popover button
            const vodItems = set.vods.map((v, vIdx) => `<li><a href="${esc(v.url)}" target="_blank" rel="noopener noreferrer">${v.title ? esc(v.title) : esc(window.i18n?.t?.('profile.videoNumber',{n:vIdx+1}) || `Video ${vIdx + 1}`)} ↗</a></li>`).join('');
            const vodsAvailable = window.i18n?.t?.('profile.vodsAvailable',{n:set.vods.length}) || `${set.vods.length} VODs available`;
            vodHtml = `
              <span class="set-vod">
                <span class="set-vod-multi">
                  <button type="button" class="set-vod-yt-link" title="${esc(vodsAvailable)}" aria-label="${esc(vodsAvailable)}" style="cursor:pointer; border:0;" onclick="const m=this.nextElementSibling; const isOpen=m.style.display==='block'; document.querySelectorAll('.vod-multi-menu').forEach(el=>el.style.display='none'); if(!isOpen) m.style.display='block'; event.stopPropagation();">
                    ${ytIconSvg}
                  </button>
                  <ul class="vod-multi-menu">
                    ${vodItems}
                  </ul>
                </span>
              </span>
            `;
          }
        }

        return `<div class="set-row">
          <span class="set-phase"><b>${esc(roundLabel(phase))}</b>${roundHtml}</span>
          <span class="set-opponent">${linkifyOpponent(set.opponent || window.i18n?.t?.('profile.unknownOpponent') || 'Unknown', set.opponentPlayerId)}</span>
          <span class="set-score">${esc(recentSetScore(set))}</span>
          <span class="set-result ${outcome}">${window.i18n?.t?.(`profile.result.${outcome}`) || (outcome === 'unknown' ? 'RESULT UNKNOWN' : outcome.toUpperCase())}</span>
          ${vodHtml}
        </div>`;
      }).join('') : `<p class="set-empty muted">${esc(tr('profile.noSetDetails', 'No set details were recorded for this event.'))}</p>`;
      const setCount=plural(sets.length, 'profile.sets');
      const rowContent=`<span class="result-event">${esc((r.event || '').split(' · ')[0])}${sel ? '' : `<small>${esc(r.game)}</small>`}</span><span class="result-date">${fmt(r.date)}</span><span class="result-seed" data-label="${esc(tr('profile.seed', 'Seed'))}">${esc(r.seed ?? '—')}</span><span class="result-place ${r.place <= 3 ? `top3 p${r.place}` : ''}">${ord(r.place)}</span><span class="result-entrants" data-label="${esc(tr('profile.entrantsLabel', 'Entrants'))}">${esc(r.entrants ?? '—')}<small class="expand-hint">${setCount}</small></span>`;
      return `<div class="result-entry">
        ${sets.length ? `<button class="tr result-toggle" type="button" aria-expanded="false" aria-controls="${detailsId}">${rowContent}<svg class="result-chevron" viewBox="0 0 16 16" aria-hidden="true"><path d="m3 6 5 5 5-5" fill="none" stroke="currentColor" stroke-width="1.5"/></svg></button>` : `<div class="tr result-toggle">${rowContent}<span></span></div>`}
        ${sets.length ? `<div class="set-details result-set-details${hasVods?' has-vods':''}" id="${detailsId}" hidden>
          <div class="set-head"><span>${esc(window.i18n?.t?.('profile.setHeader.phase') || 'Phase')}</span><span>${esc(window.i18n?.t?.('profile.setHeader.opponent') || 'Opponent')}</span><span>${esc(window.i18n?.t?.('profile.setHeader.score') || 'Score')}</span><span>${esc(window.i18n?.t?.('profile.setHeader.result') || 'Result')}</span>${hasVods?`<span>${esc(window.i18n?.t?.('profile.setHeader.vods') || 'VODs')}</span>`:''}</div>
          ${setRows}
        </div>` : ''}
      </div>`;
    }).join('') : `<p class="muted">${esc(tr('profile.noResults', 'No event results recorded.'))}</p>`) +
    `</div>${rows.length < allRows.length ? `<button class="quiet-button load-more-results" type="button">${esc(tr('profile.showMoreEvents', 'Show more events'))}</button>` : ''}</div>`;
  $('#main').innerHTML = `<div class="tiles">${tiles}</div>${middle}${bestPlacementHistory}${upsetHistory}${opponentHistory}${results}`;
  fitStatValues();
  $('#main').querySelector('.load-more-results:not(.pr-history-toggle)')?.addEventListener('click', () => {
    resultPage += 1;
    render();
  });
  const prToggleBtn = $('#main .pr-history-toggle');
  if (prToggleBtn) {
    prToggleBtn.addEventListener('click', () => {
      const isExpanded = prToggleBtn.getAttribute('aria-expanded') === 'true';
      const newExpanded = !isExpanded;
      prToggleBtn.setAttribute('aria-expanded', String(newExpanded));
      prToggleBtn.textContent = newExpanded ? tr('profile.showFewer', 'Show fewer') : tr('profile.showAllResults', 'Show all results');
      const extraRows = $('#main').querySelectorAll('.pr-history-row-extra');
      extraRows.forEach(row => {
        row.hidden = !newExpanded;
      });
      prToggleBtn.focus();
    });
  }
  $('#main').querySelector('.opponent-tile-button')?.addEventListener('click', () => {
    isOpponentListOpen = !isOpponentListOpen;
    render();
    if (isOpponentListOpen) $('#opponent-history')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });
  $('#main').querySelector('.close-opponent-history')?.addEventListener('click', () => {
    isOpponentListOpen = false;
    render();
  });
  const rivalryList = $('#main .opponent-history .most-played-list');
  if (rivalryList) {
    const opponentProfileCache = new Map();
    const gameSelect = $('#main .rivalry-game-select');
    const gamePicker = $('#main .rivalry-game-picker');
    const gameTrigger = $('#main .rivalry-game-trigger');
    let resultFilter = '';
    const updateRivalries = () => {
      const rows = [...rivalryList.querySelectorAll('.rivalry-row')];
      const selectedGame = gameSelect.value;
      const statsFor = row => selectedGame === 'all'
        ? { sets: Number(row.dataset.sets), wins: Number(row.dataset.wins), lastMet: row.dataset.lastMet }
        : JSON.parse(row.dataset.gameStats)[selectedGame];
      rows.sort((a, b) => {
        const mode = $('#main .rivalry-sort-chip.active')?.dataset.sort || 'sets';
        const statsA = statsFor(a), statsB = statsFor(b);
        const setsA = statsA?.sets || 0, setsB = statsB?.sets || 0;
        const recA = setsA ? statsA.wins / setsA : 0, recB = setsB ? statsB.wins / setsB : 0;
        return mode === 'best' ? recB - recA || setsB - setsA : mode === 'worst' ? recA - recB || setsB - setsA : setsB - setsA;
      });
      let matchingCount = 0;
      let visibleCount = 0;
      const summaryCounts = { ahead: 0, even: 0, behind: 0 };
      rows.forEach(row => {
        const matchesGame = selectedGame === 'all' || row.dataset.gameIds.split(',').includes(selectedGame);
        let result = '';
        if (matchesGame) {
          matchingCount++;
          const stats = statsFor(row);
          const losses = stats.sets - stats.wins;
          result = stats.wins > losses ? 'ahead' : stats.wins < losses ? 'behind' : 'even';
          summaryCounts[result]++;
          row.querySelector('.opponent-row-record').textContent = `${stats.wins}–${losses}`;
          row.querySelector('.rivalry-set-count').textContent = stats.sets;
          row.querySelector('.rivalry-last-met').textContent = stats.lastMet ? fmt(stats.lastMet) : '—';
          row.querySelector('.rivalry-bar i').style.width = `${stats.sets ? 100 * stats.wins / stats.sets : 0}%`;
        }
        const passesResult = !resultFilter || result === resultFilter;
        const show = matchesGame && passesResult && visibleCount < 5;
        if (matchesGame && passesResult) visibleCount++;
        const wrapper = row.closest('.opponent-row-wrap');
        wrapper.hidden = !show;
        rivalryList.appendChild(wrapper);
      });
      const summary = $('#main .rivalry-summary');
      summary.querySelector('.rivalry-summary-label').textContent = `VS ${matchingCount} ${pl(matchingCount, 'OPPONENT', 'OPPONENTS', 'RIVAL', 'RIVALES')}`;
      summary.querySelector('.ahead b').textContent = summaryCounts.ahead;
      summary.querySelector('.even b').textContent = summaryCounts.even;
      summary.querySelector('.behind b').textContent = summaryCounts.behind;
      $('#main').querySelectorAll('.rivalry-summary-count').forEach(button => {
        button.setAttribute('aria-pressed', String(button.dataset.resultFilter === resultFilter));
      });
      const allButton = $('#main .rivalry-all');
      if (allButton) allButton.textContent = `${matchingCount === 1 ? lx('1 opponent', '1 rival') : lx(`All ${matchingCount} opponents`, `Los ${matchingCount} rivales`)} →`;
      rows.filter(row => !row.closest('.opponent-row-wrap')?.hidden).forEach(async row => {
        const opponentId = row.dataset.playerId;
        const selectedGameEntry = selectedGame === 'all' ? null : row.dataset.gameMap.split(',').map(pair => pair.split(':')).find(([id]) => id === selectedGame);
        const gameSlug = selectedGameEntry?.[1] || row.dataset.gameSlug;
        const image = row.querySelector('.rivalry-character');
        if (!opponentId || !gameSlug || !image || image.dataset.loadedGame === gameSlug || image.dataset.requestedGame === gameSlug) return;
        image.dataset.requestedGame = gameSlug;
        image.hidden = true;
        try {
          const entry = playerDirectory.find(item => String(item.playerId) === String(opponentId));
          if (!entry?.slug) return;
          if (!opponentProfileCache.has(opponentId)) opponentProfileCache.set(opponentId, fetch(`data/profiles/${encodeURIComponent(entry.slug)}.json`, { cache: 'no-store' }).then(response => response.ok ? response.json() : null));
          const opponentProfile = await opponentProfileCache.get(opponentId);
          if (!opponentProfile || image.dataset.requestedGame !== gameSlug) return;
          const opponentGame = (opponentProfile.games || []).find(game => String(game.id || game.slug) === String(selectedGame) || game.slug === gameSlug);
          const mainCharacter = [...(opponentGame?.characters || [])].sort((a, b) => Number(b.usage) - Number(a.usage))[0];
          if (!mainCharacter) return;
          image.src = `assets/renders/${gameSlug}/stocks/${slug(mainCharacter.name)}.webp`;
          image.alt = `${mainCharacter.name}`;
          image.dataset.loadedGame = gameSlug;
          image.hidden = false;
          image.onerror = () => { image.hidden = true; };
        } catch (error) { /* Character artwork is optional. */ }
      });
    };
    $('#main').querySelectorAll('.rivalry-sort-chip').forEach(button => button.addEventListener('click', () => {
      $('#main').querySelectorAll('.rivalry-sort-chip').forEach(chip => chip.classList.toggle('active', chip === button));
      updateRivalries();
    }));
    $('#main').querySelectorAll('.rivalry-summary-count').forEach(button => button.addEventListener('click', () => {
      resultFilter = resultFilter === button.dataset.resultFilter ? '' : button.dataset.resultFilter;
      updateRivalries();
    }));
    gameSelect.addEventListener('change', updateRivalries);
    gamePicker.addEventListener('click', event => {
      const option = event.target.closest('.rivalry-game-option');
      if (!option) return;
      event.preventDefault();
      gameSelect.value = option.dataset.gameValue;
      gameTrigger.textContent = option.textContent;
      $('#main').querySelectorAll('.rivalry-game-option').forEach(item => {
        const selected = item === option;
        item.classList.toggle('selected', selected);
        item.setAttribute('aria-pressed', String(selected));
      });
      gamePicker.open = false;
      updateRivalries();
    });
    updateRivalries();
  }
  $('#main').querySelector('.upset-tile-button')?.addEventListener('click', () => {
    isUpsetListOpen = !isUpsetListOpen;
    upsetShowAll = false;
    render();
    if (isUpsetListOpen) $('#upset-history')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });
  $('#main').querySelector('.close-upset-history')?.addEventListener('click', () => {
    isUpsetListOpen = false;
    render();
  });
  $('#main').querySelectorAll('.upset-sort-chip').forEach(button => button.addEventListener('click', () => {
    if (upsetSort === button.dataset.upsetSort) return;
    upsetSort = button.dataset.upsetSort;
    render();
    $(`#main .upset-sort-chip[data-upset-sort="${upsetSort}"]`)?.focus({ preventScroll: true });
  }));
  $('#main').querySelector('.upset-list-toggle')?.addEventListener('click', () => {
    upsetShowAll = !upsetShowAll;
    render();
    $('#main .upset-list-toggle')?.focus({ preventScroll: true });
  });
  $('#main').querySelector('.best-placement-tile-button')?.addEventListener('click', () => {
    selectedBestPlacement = selectedBestPlacement === sel.id ? null : sel.id;
    selectedBestFinishKey = null;
    render();
    if (selectedBestPlacement) $('#best-placement-history')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });
  $('#main').querySelector('.close-best-placement-history')?.addEventListener('click', () => {
    selectedBestPlacement = null;
    selectedBestFinishKey = null;
    render();
  });
  $('#main').querySelectorAll('.best-finish-row').forEach(row => {
    row.addEventListener('click', e => {
      if (e.target.closest('.event-link')) return;
      const key = row.dataset.finishKey;
      selectedBestFinishKey = selectedBestFinishKey === key ? null : key;
      render();
    });
    row.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') {
        if (e.target.closest('.event-link')) return;
        e.preventDefault();
        const key = row.dataset.finishKey;
        selectedBestFinishKey = selectedBestFinishKey === key ? null : key;
        render();
      }
    });
  });
  $('#main').querySelectorAll('.best-finish-row .event-link').forEach(link => {
    link.addEventListener('click', e => {
      e.stopPropagation();
    });
  });
  $('#main').querySelectorAll('.result-toggle').forEach(button => {
    button.addEventListener('click', () => {
      const details = document.getElementById(button.getAttribute('aria-controls'));
      const expanded = button.getAttribute('aria-expanded') === 'true';
      button.setAttribute('aria-expanded', String(!expanded));
      details.hidden = expanded;
    });
  });

  setupInteractiveChart();
  setupProfileHistory();
}

function readProfileHash() {
  const raw = decodeURIComponent(location.hash.slice(1) || 'overview');
  const [base, query = ''] = raw.split('?');
  const match = base.match(/^(.*)-(points|rank)$/);
  const params = new URLSearchParams(query);
  const requestedSystem = params.get('system') || 'skill';
  const legacySystems = { braacket:'skill', glicko2:'skill', overall:'skill', sof:'skill', loss_quality:'consistency' };
  const allowedSystems = ['skill','placements','quality_wins','overperformance','consistency'];
  const system = legacySystems[requestedSystem] || (allowedSystems.includes(requestedSystem) ? requestedSystem : 'skill');
  const requestedMode = params.get('mode') || 'historical';
  const mode = requestedMode === 'period_performance' ? 'period_only' : requestedMode;
  return { game: match ? match[1] : base, tab: match?.[2] || 'placement', system, mode, start: params.get('start') || '', end: params.get('end') || '' };
}

function writeProfileHash(tab, fields = {}) {
  const state = { ...readProfileHash(), ...fields, tab };
  const params = new URLSearchParams();
  if (state.system !== 'skill') params.set('system', state.system);
  if (state.mode !== 'historical') params.set('mode', state.mode);
  if (state.start) params.set('start', state.start);
  if (state.end) params.set('end', state.end);
  const base = `${state.game}${tab === 'placement' ? '' : `-${tab}`}`;
  location.hash = `${base}${params.size ? `?${params}` : ''}`;
}

function profileHistoryFilters(state) {
  const systems = [['skill',lx('Skill', 'Habilidad')],['placements',lx('Placements', 'Puestos')],['quality_wins','Quality Wins'],['overperformance',lx('Overperformance', 'Sobre rendimiento')],['consistency',lx('Consistency', 'Consistencia')]];
  return `<div class="profile-history-filters">
    <label>${lx('Ranking system', 'Sistema de ranking')}<select data-history-filter="system">${systems.map(([v,n]) => `<option value="${v}"${state.system===v?' selected':''}>${n}</option>`).join('')}</select></label>
    <label>${lx('Calculation period', 'Período de cálculo')}<select data-history-filter="mode"><option value="historical"${state.mode==='historical'?' selected':''}>${lx('All-time progression', 'Progresión histórica')}</option><option value="period_only"${state.mode==='period_only'?' selected':''}>${lx('Selected-period results', 'Resultados del período elegido')}</option></select></label>
    <label>${lx('Start date', 'Fecha de inicio')}<input type="date" data-history-filter="start" value="${esc(state.start)}"></label><label>${lx('End date', 'Fecha final')}<input type="date" data-history-filter="end" value="${esc(state.end)}"></label>
  </div><div class="profile-history-presets" role="group" aria-label="${lx('Ranking date presets', 'Períodos predefinidos')}"><button type="button" data-history-preset="all">${lx('All time', 'Histórico')}</button><button type="button" data-history-preset="2023">2023</button><button type="button" data-history-preset="2024">2024</button><button type="button" data-history-preset="2025">2025</button><button type="button" data-history-preset="2026">2026</button><button type="button" data-history-preset="2026.1">2026.1</button><button type="button" data-history-preset="2026.2">2026.2</button></div>`;
}

if (window.i18n && window.i18n.onChange) {
  window.i18n.onChange(() => {
    if (data) render();
  });
}

let chartZoom = 1;
let chartPanX = 0;

function setupInteractiveChart() {
  const container = $('#main .chart-container');
  if (!container) return;
  const svg = container.querySelector('svg');
  const tooltip = $('#chart-tooltip');
  if (!svg || !tooltip) return;

  const baseWidth = 640;
  chartZoom = 1;
  chartPanX = 0;

  const chartSpan = 560;

  function updateTransform() {
    chartZoom = Math.max(1, Math.min(5, chartZoom));
    const maxPanX = (chartZoom - 1) * chartSpan;
    chartPanX = Math.max(0, Math.min(maxPanX, chartPanX));

    svg.setAttribute('viewBox', '0 0 640 230');

    const points = container.querySelectorAll('.chart-point');
    const polyline = container.querySelector('polyline');

    const pointCoords = [];
    points.forEach(point => {
      const baseX = parseFloat(point.dataset.baseX);
      const relX = baseX - 64;
      const xTrans = Math.round((64 + relX * chartZoom - chartPanX) * 100) / 100;
      const circles = point.querySelectorAll('circle');
      circles.forEach(circle => {
        circle.setAttribute('cx', xTrans);
      });
      const dot = point.querySelector('circle.dot');
      if (dot) {
        const cy = dot.getAttribute('cy');
        pointCoords.push(`${xTrans},${cy}`);
      }
    });

    if (polyline) {
      polyline.setAttribute('points', pointCoords.join(' '));
    }

    const gridLines = container.querySelectorAll('.chart-grid-line');
    gridLines.forEach(line => {
      const baseX = parseFloat(line.dataset.baseX);
      const relX = baseX - 64;
      const xTrans = Math.round((64 + relX * chartZoom - chartPanX) * 100) / 100;
      line.setAttribute('x1', xTrans);
      line.setAttribute('x2', xTrans);
    });

    if (!tooltip.hidden) {
      tooltip.hidden = true;
    }
  }

  function zoomAt(targetSvgX, zoomFactor) {
    const mouseRelX = targetSvgX - 64;
    const relXTarget = (mouseRelX + chartPanX) / chartZoom;
    const newZoom = Math.max(1, Math.min(5, chartZoom * zoomFactor));
    chartPanX = relXTarget * newZoom - mouseRelX;
    chartZoom = newZoom;
    updateTransform();
  }

  $('#main .chart-zoom-in')?.addEventListener('click', () => {
    zoomAt(330, 1.4);
  });

  $('#main .chart-zoom-out')?.addEventListener('click', () => {
    if (chartZoom <= 1.05) {
      chartZoom = 1;
      chartPanX = 0;
      updateTransform();
    } else {
      zoomAt(330, 1 / 1.4);
    }
  });

  $('#main .chart-zoom-reset')?.addEventListener('click', () => {
    chartZoom = 1;
    chartPanX = 0;
    updateTransform();
  });

  // Wheel zoom
  const wrap = container.querySelector('.chart-svg-wrap');
  wrap?.addEventListener('wheel', e => {
    e.preventDefault();
    const zoomFactor = e.deltaY < 0 ? 1.2 : 1 / 1.2;
    const wrapRect = wrap.getBoundingClientRect();
    const mouseXInWrap = e.clientX - wrapRect.left;
    const targetSvgX = (mouseXInWrap / wrapRect.width) * 640;
    zoomAt(targetSvgX, zoomFactor);
  }, { passive: false });

  // Pan dragging
  let isDragging = false;
  let startX = 0;

  wrap?.addEventListener('pointerdown', e => {
    if (e.target.closest('.chart-point')) return;
    isDragging = true;
    startX = e.clientX;
    wrap.setPointerCapture(e.pointerId);
  });

  wrap?.addEventListener('pointermove', e => {
    if (!isDragging) return;
    const dx = e.clientX - startX;
    startX = e.clientX;
    const wrapRect = wrap.getBoundingClientRect();
    const svgDx = (dx / wrapRect.width) * 640;
    chartPanX -= svgDx;
    updateTransform();
  });

  const stopDrag = e => {
    if (isDragging) {
      isDragging = false;
      try { wrap?.releasePointerCapture(e.pointerId); } catch (_) {}
    }
  };
  wrap?.addEventListener('pointerup', stopDrag);
  wrap?.addEventListener('pointercancel', stopDrag);

  // Hover Tooltip for points
  container.querySelectorAll('.chart-point').forEach(point => {
    const showTooltip = () => {
      const circle = point.querySelector('circle');
      if (!circle) return;
      const cx = parseFloat(circle.getAttribute('cx'));
      if (cx < 35 || cx > 625) {
        tooltip.hidden = true;
        return;
      }
      const tourney = point.dataset.tourney;
      const date = point.dataset.date;
      const place = point.dataset.place;
      const entrants = point.dataset.entrants;
      tooltip.innerHTML = `<b>${esc(tourney)}</b><small>${fmt(date)}</small><div class="chart-place ${place <= 3 ? `top3 p${place}` : ''}">${ord(place)}${entrants ? ` ${lx('of', 'de')} ${esc(entrants)}` : ''}</div>`;
      tooltip.hidden = false;

      const rect = point.getBoundingClientRect();
      const wrapRect = wrap.getBoundingClientRect();
      const x = rect.left + rect.width / 2 - wrapRect.left;
      const y = rect.top - wrapRect.top;

      tooltip.style.left = `${x}px`;
      tooltip.style.top = `${y}px`;
    };

    const hideTooltip = () => {
      tooltip.hidden = true;
    };

    point.addEventListener('mouseenter', showTooltip);
    point.addEventListener('focus', showTooltip);
    point.addEventListener('mouseleave', hideTooltip);
    point.addEventListener('blur', hideTooltip);
  });

  updateTransform();
}

function setupProfileHistory() {
  const root = $('#profile-history');
  if (!root) return;
  const tab = root.dataset.tab;
  const controls = $('#main .chart-controls');
  const currentState = () => ({ system: root.dataset.system, mode: root.dataset.mode, start: root.dataset.start, end: root.dataset.end });
  const onTab = (key, focus = false) => {
    writeProfileHash(key);
    if (focus) requestAnimationFrame(() => $(`#profile-history-tab-${key}`)?.focus());
  };
  document.querySelectorAll('#main [data-history-tab]').forEach(button => button.addEventListener('click', () => onTab(button.dataset.historyTab)));
  $('#main .profile-history-tabs')?.addEventListener('keydown', event => {
    if (!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
    event.preventDefault();
    const keys = ['placement','points','rank'];
    const index = keys.indexOf(tab);
    const next = event.key === 'Home' ? keys[0] : event.key === 'End' ? keys[2] : keys[(index + (event.key === 'ArrowRight' ? 1 : 2)) % 3];
    onTab(next, true);
  });
  root.querySelectorAll('[data-history-filter]').forEach(input => input.addEventListener('change', () => {
    root.dataset[input.dataset.historyFilter] = input.value;
    writeProfileHash(tab, currentState());
  }));
  root.querySelectorAll('[data-history-preset]').forEach(button => button.addEventListener('click', () => {
    const preset = button.dataset.historyPreset;
    if (preset === 'all') { root.dataset.mode = 'historical'; root.dataset.start = ''; root.dataset.end = ''; }
    else if (preset === '2026.1') { root.dataset.mode = 'period_only'; root.dataset.start = '2026-01-01'; root.dataset.end = '2026-06-30'; }
    else if (preset === '2026.2') { root.dataset.mode = 'period_only'; root.dataset.start = '2026-07-01'; root.dataset.end = '2026-12-31'; }
    else { root.dataset.mode = 'period_only'; root.dataset.start = `${preset}-01-01`; root.dataset.end = `${preset}-12-31`; }
    writeProfileHash(tab, currentState());
  }));
  if (tab === 'placement') return;

  let snapshots = [];
  const refresh = async () => {
    const chartHost = root.querySelector('.profile-history-chart');
    chartHost.innerHTML = `<p class="muted">${lx('Loading ranking history…', 'Cargando historial de ranking…')}</p>`;
    try {
      snapshots = await window.ProfileRankingHistory.load(root.dataset.game, root.dataset.player, currentState());
      drawProfileRankingChart(root, snapshots, tab, currentState());
    } catch (error) {
      chartHost.innerHTML = `<p class="muted">Could not load ranking history: ${esc(error.message)}</p>`;
    }
  };
  let zoom = 1, pan = 0;
  let dragging = false, lastX = 0;
  const show = () => drawProfileRankingChart(root, snapshots, tab, currentState(), zoom, pan, updateZoom);
  function updateZoom(anchor, factor, absolutePan = null) {
    if (snapshots.length < 2) return;
    if (absolutePan !== null) {
      pan = Math.max(0, Math.min(1, absolutePan));
      show();
      return;
    }
    const oldCount = Math.max(2, Math.ceil(snapshots.length / zoom));
    const oldStart = Math.round(pan * (snapshots.length - oldCount));
    const anchorIndex = oldStart + anchor * oldCount;
    zoom = Math.max(1, Math.min(5, zoom * factor));
    const newCount = Math.max(2, Math.ceil(snapshots.length / zoom));
    const newStart = Math.max(0, Math.min(snapshots.length - newCount, Math.round(anchorIndex - anchor * newCount)));
    pan = snapshots.length === newCount ? 0 : newStart / (snapshots.length - newCount);
    show();
  }
  controls?.querySelector('.chart-zoom-in')?.addEventListener('click', () => updateZoom(.5, 1.4));
  controls?.querySelector('.chart-zoom-out')?.addEventListener('click', () => updateZoom(.5, 1 / 1.4));
  controls?.querySelector('.chart-zoom-reset')?.addEventListener('click', () => { zoom = 1; pan = 0; show(); });
  root.addEventListener('wheel', event => {
    if (!event.target.closest?.('.profile-ranking-svg')) return;
    event.preventDefault();
    const rect = event.target.closest('.profile-ranking-svg').getBoundingClientRect();
    const anchor = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
    updateZoom(anchor, delta < 0 ? 1.2 : 1 / 1.2);
  }, { passive: false, capture: true });
  root.addEventListener('pointerdown', event => {
    const svg = event.target.closest?.('.profile-ranking-svg');
    if (zoom <= 1 || !svg) return;
    const rect = svg.getBoundingClientRect();
    const plotX = (event.clientX - rect.left) * 640 / rect.width;
    const plotY = (event.clientY - rect.top) * 230 / rect.height;
    if (plotX < 64 || plotX > 624 || plotY < 24 || plotY > 188) return;
    event.preventDefault();
    dragging = true;
    lastX = event.clientX;
    root.classList.add('is-dragging');
    try { root.setPointerCapture(event.pointerId); } catch (_) {}
  });
  root.addEventListener('pointermove', event => {
    if (!dragging || zoom <= 1 || snapshots.length < 2) return;
    const wrap = root.querySelector('.profile-history-chart .chart-svg-wrap');
    if (!wrap?.clientWidth) return;
    const take = Math.max(2, Math.ceil(snapshots.length / zoom));
    const maxStart = Math.max(1, snapshots.length - take);
    const dx = event.clientX - lastX;
    lastX = event.clientX;
    const nextPan = Math.max(0, Math.min(1, pan - dx / wrap.clientWidth * take / maxStart));
    if (Math.abs(nextPan - pan) > 0.0001) updateZoom(0, 1, nextPan);
  });
  const stopProfilePan = event => {
    if (!dragging) return;
    dragging = false;
    root.classList.remove('is-dragging');
    try { root.releasePointerCapture(event.pointerId); } catch (_) {}
  };
  root.addEventListener('pointerup', stopProfilePan);
  root.addEventListener('pointercancel', stopProfilePan);
  refresh();
}

function drawProfileRankingChart(root, points, tab, filters, zoom = 1, pan = 0, updateZoom = null) {
  const chartHost = root.querySelector('.profile-history-chart');
  const stats = root.querySelector('.profile-history-stats');
  const isPoints = tab === 'points';
  const all = [...points];
  if (all.length < 2) {
    stats.hidden = true;
    chartHost.innerHTML = `<div class="profile-history-empty">${lx('No ranked events in this range', 'No hay eventos rankeados en este rango')}</div>`;
    return;
  }
  const take = Math.max(2, Math.ceil(all.length / zoom));
  const maxStart = Math.max(0, all.length - take);
  const startIndex = Math.max(0, Math.min(maxStart, Math.round(pan * maxStart)));
  const data = all.slice(startIndex, startIndex + take);
  const values = all.map(point => isPoints ? point.points : point.rank);
  const min = Math.min(...values), max = Math.max(...values);
  const pad = isPoints ? Math.max(1, (max - min || max || 1) * .12) : 2;
  const lo = isPoints ? Math.max(0, min - pad) : Math.max(1, min - pad);
  const hi = max + pad || lo + 1;
  const W = 640, H = 230, L = 64, R = 16, T = 24, B = 42, CW = W - L - R, CH = H - T - B;
  const x = index => L + (data.length === 1 ? CW / 2 : index * CW / (data.length - 1));
  const y = value => T + (isPoints ? (hi - value) / (hi - lo) : (value - lo) / (hi - lo)) * CH;
  const coords = data.map((point, i) => ({ point, index: startIndex + i, x: x(i), y: y(isPoints ? point.points : point.rank), value: isPoints ? point.points : point.rank }));
  const line = coords.map(c => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
  const fill = isPoints ? `<path d="M ${coords[0].x},${T + CH} L ${coords.map(c => `${c.x},${c.y}`).join(' L ')} L ${coords.at(-1).x},${T + CH} Z" fill="#9FD6FF" opacity=".1"/>` : '';
  const yearLines = [];
  const firstDate = new Date(`${data[0].date}T00:00:00`).getTime();
  const lastDate = new Date(`${data.at(-1).date}T00:00:00`).getTime();
  for (let year = new Date(firstDate).getFullYear() + 1; year <= new Date(lastDate).getFullYear(); year++) {
    const jan1 = new Date(year, 0, 1).getTime();
    if (jan1 <= firstDate || jan1 >= lastDate) continue;
    let i = 1;
    while (i < data.length && new Date(`${data[i].date}T00:00:00`).getTime() < jan1) i++;
    if (i < data.length) {
      const before = new Date(`${data[i-1].date}T00:00:00`).getTime();
      const after = new Date(`${data[i].date}T00:00:00`).getTime();
      const ratio = after === before ? 0 : (jan1 - before) / (after - before);
      const xx = coords[i-1].x + (coords[i].x - coords[i-1].x) * ratio;
      yearLines.push(`<line x1="${xx}" x2="${xx}" y1="${T}" y2="${T+CH}" class="profile-history-yearline"/>`);
    }
  }
  const ticks = Array.from({ length: 4 }, (_, i) => lo + (hi - lo) * i / 3);
  const yLabels = ticks.map(value => { const yy = y(value); const label = isPoints ? Math.round(value).toLocaleString('en-US') : `#${Math.round(value)}`; return `<line x1="${L}" x2="${W-R}" y1="${yy}" y2="${yy}" class="profile-history-grid"/><text x="${L-8}" y="${yy+4}" text-anchor="end">${label}</text>`; }).join('');
  const peakValue = isPoints ? Math.max(...all.map(p => p.points)) : Math.min(...all.map(p => p.rank));
  const peak = coords.find(c => c.value === peakValue);
  const dateLabel = date => new Date(`${date}T00:00:00`).toLocaleDateString(locale(), { month: 'short', year: 'numeric' });
  const marks = coords.map(c => `<g class="profile-history-point" data-point-index="${c.index}" aria-label="${esc(c.point.eventName)} · ${fmt(c.point.date)}"><circle class="profile-history-dot" cx="${c.x}" cy="${c.y}" r="2.25"/></g>`).join('');
  const peakMark = peak ? `<circle class="profile-history-peak" cx="${peak.x}" cy="${peak.y}" r="7"/><text class="profile-history-peak-label" x="${peak.x}" y="${Math.max(13,peak.y-12)}" text-anchor="middle">${lx('Peak', 'Pico')}</text>` : '';
  const current = all.at(-1), first = all[0];
  const improvement = isPoints ? current.points - first.points : first.rank - current.rank;
  const changeLabel = improvement > 0 ? lx('Improved', 'Mejoró') : improvement < 0 ? lx('Dropped', 'Bajó') : lx('No change', 'Sin cambios');
  const bestDate = all.find(p => (isPoints ? p.points : p.rank) === peakValue)?.date;
  const deltaText = isPoints ? `${improvement >= 0 ? '+' : '−'}${Math.abs(improvement).toLocaleString('en-US')} pts` : `${improvement >= 0 ? '+' : '−'}${Math.abs(improvement)} ${pl(Math.abs(improvement), 'place', 'places', 'puesto', 'puestos')}`;
  stats.hidden = false;
  stats.innerHTML = `<span>${lx('Current', 'Actual')} <b>${isPoints ? current.points.toLocaleString('en-US') : `#${current.rank}`}</b><small>${fmt(current.date)}</small></span><span>${isPoints?lx('Peak points', 'Puntaje máximo'):lx('Best rank', 'Mejor posición')} <b class="gold">${isPoints?peakValue.toLocaleString('en-US'):`#${peakValue}`}</b><small>${fmt(bestDate)}</small></span><span class="${improvement>0?'improved':improvement<0?'dropped':''}">${lx('Change in range', 'Cambio en el rango')} <b>${deltaText}</b><small>${changeLabel}${improvement ? ` ${lx('since', 'desde')} ` + fmt(first.date) : ''}</small></span>`;
  const tooltip = `<div class="profile-history-tooltip" hidden></div>`;
  chartHost.innerHTML = `<div class="chart-svg-wrap"><svg class="profile-ranking-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${isPoints?lx('Player ranking points history', 'Historial de puntos del jugador'):lx('Player rank position history', 'Historial de posición del jugador')}"><g>${yLabels}</g>${fill}${yearLines.join('')}<polyline points="${line}" class="profile-history-line"/>${peakMark}${marks}<line class="profile-history-crosshair" x1="0" x2="0" y1="${T}" y2="${T+CH}" hidden/><text x="${L}" y="${H-10}">${esc(dateLabel(all[0].date))}</text><text x="${W-R}" y="${H-10}" text-anchor="end">${esc(dateLabel(all.at(-1).date))}</text></svg>${tooltip}</div>`;
  const legend = root.querySelector('.profile-history-legend');
  legend.innerHTML = `${lx('Each point is one ranking event', 'Cada punto es un evento del ranking')} <span>${lx('Gold ring: peak', 'Anillo dorado: pico')}</span>${filters.system==='skill'?`<span>${lx('Skill includes monthly rebalancing', 'Habilidad incluye el reajuste mensual')}</span>`:''}`;
  const svg = chartHost.querySelector('svg');
  const crosshair = svg.querySelector('.profile-history-crosshair');
  const tip = chartHost.querySelector('.profile-history-tooltip');
  const showPointTooltip = (c, event) => {
    const rect = svg.getBoundingClientRect();
    const prev = all[c.index - 1];
    crosshair.setAttribute('x1', c.x); crosshair.setAttribute('x2', c.x); crosshair.hidden = false;
    let change = '';
    if (prev) { const d = isPoints ? c.point.points-prev.points : prev.rank-c.point.rank; change = isPoints ? ` (${d>=0?'+':'−'}${Math.abs(d).toLocaleString('en-US')})` : d ? ` (${d>0?'▲':'▼'} ${Math.abs(d)})` : ''; }
    tip.innerHTML = `<b>${esc(c.point.eventName)}</b><small>${fmt(c.point.date)}</small><strong>${isPoints?`${c.point.points.toLocaleString('en-US')} pts${change}`:`#${c.point.rank}${change}`}</strong>`;
    tip.hidden = false;
    const wrap = tip.parentElement;
    const wrapRect = wrap.getBoundingClientRect();
    const halfTip = tip.offsetWidth / 2;
    const localX = rect.left - wrapRect.left + c.x / W * rect.width;
    const localY = rect.top - wrapRect.top + c.y / H * rect.height;
    tip.style.left = `${Math.max(halfTip + 5, Math.min(wrap.clientWidth - halfTip - 5, localX))}px`;
    tip.style.top = `${localY}px`;
    tip.classList.toggle('is-below', localY < tip.offsetHeight + 14);
  };
  svg.querySelectorAll('.profile-history-point').forEach(point => {
    const c = coords[Number(point.dataset.pointIndex) - startIndex];
    point.addEventListener('pointerenter', event => showPointTooltip(c, event));
    point.addEventListener('focus', event => showPointTooltip(c, event));
    point.addEventListener('pointerleave', () => { crosshair.hidden = true; tip.hidden = true; });
    point.addEventListener('blur', () => { crosshair.hidden = true; tip.hidden = true; });
  });
  const wrap = svg.parentElement;
}

function fitPlayerName() {
  const heading = $('#profile h1');
  if (!heading) return;
  heading.style.fontSize = '';
  let size = parseFloat(getComputedStyle(heading).fontSize);
  while (heading.scrollWidth > heading.clientWidth && size > 12) {
    size -= 1;
    heading.style.fontSize = `${size}px`;
  }
}

function fitStatValues() {
  document.querySelectorAll('#main .tiles .tile .val').forEach(value => {
    value.style.fontSize = '';
    let size = parseFloat(getComputedStyle(value).fontSize);
    while (value.scrollWidth > value.clientWidth && size > 12) {
      size -= 1;
      value.style.fontSize = `${size}px`;
    }
  });
}

addEventListener('resize', () => { fitPlayerName(); fitStatValues(); });

function chart(g) {
  const rs = [...(g.results || [])].filter(r => r.place != null && Number.isFinite(Number(r.place)) && Number(r.place) > 0 && r.date).sort((a, b) => a.date.localeCompare(b.date));
  if (!rs.length) return `<p class="muted">${lx('No placement history recorded.', 'No hay historial de puestos.')}</p>`;
  const maxP = Math.max(4, ...rs.map(r => Number(r.place)));
  const W = 640, H = 230, L = 64, R = 16, T = 24, B = 42, CW = W - L - R, CH = H - T - B;
  const pts = rs.map((r, i) => {
    const x = L + (rs.length === 1 ? CW / 2 : i * CW / (rs.length - 1));
    const y = T + (Number(r.place) - 1) / (maxP - 1) * CH;
    return { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, result: r };
  });

  const gridLines = [];
  if (rs.length >= 2) {
    const dates = rs.map(r => new Date(`${r.date}T00:00:00`).getTime());
    const minTime = dates[0];
    const maxTime = dates[dates.length - 1];

    if (maxTime > minTime) {
      const startDate = new Date(`${rs[0].date}T00:00:00`);
      const endDate = new Date(`${rs[rs.length - 1].date}T00:00:00`);

      let cur = new Date(startDate.getFullYear(), startDate.getMonth() + 1, 1);
      while (cur.getTime() <= endDate.getTime()) {
        const curTime = cur.getTime();
        let i = 0;
        while (i < dates.length - 1 && dates[i + 1] < curTime) {
          i++;
        }
        if (i < dates.length - 1) {
          const t1 = dates[i];
          const t2 = dates[i + 1];
          const x1 = pts[i].x;
          const x2 = pts[i + 1].x;
          const ratio = t2 === t1 ? 0 : (curTime - t1) / (t2 - t1);
          const baseX = Math.round((x1 + ratio * (x2 - x1)) * 100) / 100;

          const isYear = cur.getMonth() === 0;
          gridLines.push({ baseX, isYear });
        }
        cur.setMonth(cur.getMonth() + 1);
      }
    }
  }

  const gridLinesHtml = gridLines.map(g => `<line class="chart-grid-line${g.isYear ? ' profile-history-yearline' : ''}" data-base-x="${g.baseX}" x1="${g.baseX}" y1="${T}" x2="${g.baseX}" y2="${T + CH}" />`).join('');

  const polylinePoints = pts.map(p => `${p.x},${p.y}`).join(' ');
  const yLabels = Array.from({ length: 4 }, (_, i) => {
    const place = Math.round(1 + (maxP - 1) * i / 3);
    const y = T + CH * i / 3;
    return `<line x1="${L}" x2="${W - R}" y1="${y}" y2="${y}" class="profile-history-grid"/><text x="${L - 8}" y="${y + 4}" text-anchor="end">#${place}</text>`;
  }).join('');
  const pointsHtml = pts.map(p => {
    const tourneyName = (p.result.event || '').split(' · ')[0];
    const tSlug = getTournamentSlug(p.result);
    const eventUrl = `event.html?tournament=${encodeURIComponent(tSlug)}`;
    const placeCls = p.result.place <= 3 ? ` p${p.result.place}` : '';
    return `<a class="chart-point${placeCls}" href="${esc(eventUrl)}" aria-label="${esc(tourneyName)}: ${ord(p.result.place)} ${lx('of', 'de')} ${esc(p.result.entrants || lx('unknown', 'desconocido'))} (${fmt(p.result.date)})" data-base-x="${p.x}" data-tourney="${esc(tourneyName)}" data-date="${esc(p.result.date)}" data-place="${esc(p.result.place)}" data-entrants="${esc(p.result.entrants || '')}">
      <circle class="hit-area" cx="${p.x}" cy="${p.y}" r="14" fill="transparent" pointer-events="all" />
      <circle class="dot" cx="${p.x}" cy="${p.y}" r="2.25" />
    </a>`;
  }).join('');

  const dateLabel = date => new Date(`${date}T00:00:00`).toLocaleDateString(locale(), { month: 'short', year: 'numeric' });
  return `<div class="chart-container">
    <div class="chart-svg-wrap">
      <svg class="profile-ranking-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${lx('Player placement history', 'Historial de puestos del jugador')}">
        <defs>
          <clipPath id="chart-clip">
            <rect x="${L}" y="${T}" width="${CW}" height="${CH}" />
          </clipPath>
        </defs>
        ${yLabels}
        <g clip-path="url(#chart-clip)">
          ${gridLinesHtml}
          <polyline points="${polylinePoints}" class="profile-history-line"/>
          ${pointsHtml}
        </g>
        <text x="${L}" y="${H - 10}">${esc(dateLabel(rs[0].date))}</text>
        <text x="${W - R}" y="${H - 10}" text-anchor="end">${esc(dateLabel(rs.at(-1).date))}</text>
      </svg>
    </div>
    <div class="chart-tooltip" id="chart-tooltip" hidden></div>
  </div>`;
}
