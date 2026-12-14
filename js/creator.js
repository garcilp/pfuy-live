// Platfighters.uy — ranking creator. Plain JS, no build step.
// Supports Public mode and Admin mode with server-side authentication verification.

let draft, games = [], allProfiles = [], gameCharacters = {}, sel = 0, dragFrom = null, dragSubtype = null, dragSubFrom = null, dirty = false, savedAt = '';
let prSnapshot = null;
let isAdmin = false;
let adminCsrfToken = '';

// ---- Translated in-page notices and dialogs (instead of the browser's alert/confirm) ----
const isEsLang = () => Boolean(window.i18n && window.i18n.getLang && window.i18n.getLang() === 'es');
const tr = (en, es) => (isEsLang() ? es : en);

function notify(message, kind = 'info') {
  let box = document.getElementById('creatorToasts');
  if (!box) {
    box = document.createElement('div');
    box.id = 'creatorToasts';
    box.className = 'creator-toasts';
    box.setAttribute('role', 'status');
    box.setAttribute('aria-live', 'polite');
    document.body.appendChild(box);
  }
  const toast = document.createElement('div');
  toast.className = `creator-toast glass ${kind}`;
  toast.innerHTML = `<span class="msg"></span><button type="button" class="x glass pill" aria-label="${tr('Close', 'Cerrar')}">×</button>`;
  toast.querySelector('.msg').textContent = message;
  const close = () => toast.remove();
  toast.querySelector('button').addEventListener('click', close);
  box.appendChild(toast);
  setTimeout(close, kind === 'error' ? 10000 : 6000);
}

// Shows a dialog and resolves true when the main button is pressed.
// options: { title, html, okLabel, cancelLabel (null hides it), danger }
function askDialog({ title, html = '', okLabel, cancelLabel, danger = false }) {
  return new Promise(resolve => {
    let modal = document.getElementById('creatorAskModal');
    if (!modal) {
      modal = document.createElement('dialog');
      modal.id = 'creatorAskModal';
      modal.className = 'player-select-modal glass creator-ask';
      document.body.appendChild(modal);
    }
    const cancelText = cancelLabel === undefined ? tr('Cancel', 'Cancelar') : cancelLabel;
    modal.innerHTML = `<div class="modal-header"><div><h2></h2></div></div>
      <div class="ask-body">${html}</div>
      <div class="ask-actions">${cancelText ? `<button type="button" class="btn glass pill" data-ask="0">${esc(cancelText)}</button>` : ''}<button type="button" class="btn ${danger ? 'danger' : 'primary'} pill" data-ask="1">${esc(okLabel || tr('OK', 'Aceptar'))}</button></div>`;
    modal.querySelector('h2').textContent = title;
    let answer = false;
    modal.querySelectorAll('[data-ask]').forEach(btn => btn.addEventListener('click', () => {
      answer = btn.dataset.ask === '1';
      modal.close();
    }));
    modal.addEventListener('close', () => resolve(answer), { once: true });
    if (typeof modal.showModal === 'function') modal.showModal();
    else resolve(window.confirm(title));
    const focusBtn = modal.querySelector('[data-ask="1"]');
    if (focusBtn) focusBtn.focus();
  });
}

// ---- Draft autosave (kept in this browser until the ranking is published) ----
const DRAFT_KEY = `platfighters_pr_draft:${requestedModeKey()}:${new URLSearchParams(window.location.search).get('id') || 'new'}`;
function requestedModeKey() { return new URLSearchParams(window.location.search).get('mode') === 'admin' ? 'admin' : 'public'; }
let sessionUploads = []; // pictures uploaded while editing; replaced ones are removed on publish
let autosaveTimer = null, lastAutosaveJson = '', draftSavedAt = '';

function draftForStorage() {
  // Drop editor-only fields (blob previews, pending files, resolved portraits).
  return JSON.parse(JSON.stringify(draft, (key, value) => (key.startsWith('_') ? undefined : value)));
}
function saveDraftLocally() {
  if (!draft || !dirty) return;
  try {
    const json = JSON.stringify({ draft: draftForStorage(), uploads: sessionUploads });
    if (json === lastAutosaveJson) return;
    localStorage.setItem(DRAFT_KEY, JSON.stringify({ savedAt: Date.now(), draft: draftForStorage(), uploads: sessionUploads }));
    lastAutosaveJson = json;
    draftSavedAt = new Date().toLocaleTimeString(isEsLang() ? 'es-UY' : 'en-US', { hour: '2-digit', minute: '2-digit' });
    renderSub();
  } catch (err) {
    console.warn('Could not keep a draft copy in this browser:', err);
  }
}
function scheduleAutosave() {
  if (!dirty || !draft) return;
  clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(saveDraftLocally, 800);
}
function clearSavedDraft() {
  clearTimeout(autosaveTimer);
  lastAutosaveJson = '';
  draftSavedAt = '';
  try { localStorage.removeItem(DRAFT_KEY); } catch {}
}
function readSavedDraft() {
  try {
    const saved = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null');
    return saved && saved.draft && Array.isArray(saved.draft.players) ? saved : null;
  } catch {
    return null;
  }
}
async function offerDraftRestore(publishedUpdatedAt) {
  const saved = readSavedDraft();
  if (!saved) return;
  const when = new Date(saved.savedAt).toLocaleString(isEsLang() ? 'es-UY' : 'en-US', { dateStyle: 'medium', timeStyle: 'short' });
  const newer = publishedUpdatedAt && saved.savedAt < publishedUpdatedAt * 1000;
  const restore = await askDialog({
    title: tr('Restore your unsaved draft?', '¿Recuperar tu borrador sin guardar?'),
    html: `<p>${esc(tr(`This browser kept a draft of this ranking from ${when}.`, `Este navegador guardó un borrador de este ranking del ${when}.`))}</p>` +
      `<p class="muted">${esc(saved.draft.title || tr('(untitled)', '(sin título)'))} · ${saved.draft.players.length} ${esc(tr('players', 'jugadores'))}</p>` +
      (newer ? `<p class="ask-warn">${esc(tr('The published ranking was changed after this draft was saved.', 'El ranking publicado cambió después de guardar este borrador.'))}</p>` : ''),
    okLabel: tr('Restore draft', 'Recuperar borrador'),
    cancelLabel: tr('Discard it', 'Descartarlo'),
  });
  if (!restore) {
    clearSavedDraft();
    return;
  }
  draft = saved.draft;
  sessionUploads = Array.isArray(saved.uploads) ? saved.uploads : [];
  (draft.players || []).forEach(pl => { pl._resolvedPortrait = resolvePlayerPortrait(pl); });
  sel = 0;
  dirty = true;
  renderDetails();
  renderAll();
  notify(tr('Draft restored.', 'Borrador recuperado.'), 'success');
}

window.addEventListener('beforeunload', e => {
  if (!dirty) return;
  saveDraftLocally();
  e.preventDefault();
  e.returnValue = '';
});
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saveDraftLocally(); });

const urlParams = new URLSearchParams(window.location.search);
const requestedMode = urlParams.get('mode');
const rankingIdParam = urlParams.get('id');
let explorerConfig = null;
try { explorerConfig = JSON.parse(sessionStorage.getItem('platfighters_explorer_config') || 'null'); } catch {}
let explorerSofMigrated = false;
if (explorerConfig?.systems?.includes('sof')) {
  const active = explorerConfig.systems.filter(key => key !== 'sof');
  const weights = { ...(explorerConfig.weights || {}) };
  if (Number(weights.sof) > 0 && active.length) {
    const total = active.reduce((sum, key) => sum + Math.max(0, Number(weights[key]) || 0), 0);
    if (total > 0) active.forEach(key => { weights[key] = Math.max(0, Number(weights[key]) || 0) * 100 / total; });
    else active.forEach(key => { weights[key] = 100 / active.length; });
    explorerSofMigrated = true;
  }
  delete weights.sof;
  explorerConfig.systems = active;
  explorerConfig.weights = weights;
  try { sessionStorage.setItem('platfighters_explorer_config', JSON.stringify(explorerConfig)); } catch {}
}

// Read snapshot if coming from PR
try {
  const isPrSource = urlParams.get('source') === 'pr';
  const savedSnap = sessionStorage.getItem('platfighters_pr_snapshot');
  if (isPrSource && savedSnap) {
    prSnapshot = JSON.parse(savedSnap);
  }
} catch (e) {
  console.warn('Could not read PR snapshot:', e);
}

// Check admin session securely from backend
async function checkAdminSession() {
  try {
    const res = await fetch('/api/admin/session', { credentials: 'same-origin' });
    if (res.ok) {
      const data = await res.json();
      if (data.authenticated) {
        isAdmin = true;
        adminCsrfToken = data.csrfToken || '';
      }
    }
  } catch (e) {
    isAdmin = false;
  }
  updateAdminUI();
}

function updateAdminUI() {
  const adminGroup = $('#adminActionGroup');
  if (adminGroup) {
    adminGroup.hidden = !(isAdmin && requestedMode === 'admin');
  }
}

let eventsIndexList = [];

// Initial data load
const loadPromises = [
  fetch('data/games.json').then(r => r.json()),
  fetch('data/profiles/index.json').then(r => r.json()).catch(() => []),
  fetch('data/characters.json').then(r => r.json()).catch(() => ({})),
  fetch('data/events-index.json').then(r => r.json()).catch(() => []),
  checkAdminSession()
];

if (rankingIdParam) {
  loadPromises.push(
    fetch(`data/rankings/${encodeURIComponent(rankingIdParam)}.json`)
      .then(r => r.ok ? r.json() : null)
      .catch(() => null)
  );
}

Promise.all(loadPromises)
  .then(([g, profiles, chars, evList, _, existingRanking]) => {
    games = (g || []).sort((a, b) => a.name.localeCompare(b.name));
    allProfiles = profiles || [];
    gameCharacters = chars || {};
    eventsIndexList = evList || [];

    if (existingRanking) {
      draft = mergeHonorableMentions(existingRanking, existingRanking.honorableMentions);
      draft.createdBy = draft.createdBy || '';
      if (draft.status === 'current') draft.status = 'yearly';
      else if (draft.status === 'final') draft.status = 'seasonal';
      if (draft.players) {
        draft.players.forEach(p => {
          if (p.notableResults) sortNotableResults(p.notableResults);
          if (p.notableWins) sortNotableWins(p.notableWins, draft.players);
        });
      }
      dirty = false;
    } else if (prSnapshot) {
      const matchingGame = games.find(gm => gm.slug === prSnapshot.game?.slug || gm.id === prSnapshot.game?.id) || games[0];
      draft = {
        id: '',
        title: '',
        game: { id: matchingGame.id, name: matchingGame.name, slug: matchingGame.slug },
        period: { start: '', end: '' },
        status: 'yearly',
        publishedBy: '',
        createdBy: '',
        intro: '',
        imageBox: null,
        players: []
      };
      dirty = false;
    } else {
      const defaultGame = games[0] || { id: 'r2', name: 'Rivals 2', slug: 'rivals-2' };
      draft = {
        id: '',
        title: '',
        game: { id: defaultGame.id, name: defaultGame.name, slug: defaultGame.slug },
        period: { start: '', end: '' },
        status: 'yearly',
        publishedBy: '',
        createdBy: '',
        intro: '',
        imageBox: null,
        players: []
      };
      dirty = false;
    }

    if (urlParams.get('fromExplorer') === '1' && !existingRanking) {
      const selectedGame = games.find(item => item.slug === urlParams.get('game'));
      if (selectedGame) draft.game = { id:selectedGame.id, name:selectedGame.name, slug:selectedGame.slug };
      draft.status = 'seasonal';
      draft.period = { start:urlParams.get('start') || '', end:urlParams.get('end') || '' };
    }

    // Resolve character portraits for initial players
    if (draft.players && draft.players.length) {
      draft.players.forEach(p => {
        p._resolvedPortrait = resolvePlayerPortrait(p);
      });
      renderEditor();
      renderSide();
    }

    renderDetails();
    renderAll();
    offerDraftRestore(existingRanking && existingRanking.updatedAt);
  });

// Modal search and selection state
let playerModalQuery = '';
let playerModalTarget = 'ranking';

function openPlayerModal(target = 'ranking') {
  playerModalTarget = target;
  const modal = $('#player-select-modal');
  if (!modal) return;
  playerModalQuery = '';
  const isEs = (window.i18n && window.i18n.getLang && window.i18n.getLang() === 'es');
  const titleEl = $('#playerModalTitle');
  const subEl = $('#playerModalSub');
  if (titleEl) {
    titleEl.textContent = (target === 'ranking')
      ? (isEs ? 'Seleccionar Jugador' : 'Select Player')
      : (isEs ? 'Seleccionar Rival' : 'Select Opponent');
  }
  if (subEl) {
    subEl.textContent = (target === 'ranking')
      ? (isEs ? 'Busca y selecciona un jugador del directorio' : 'Search and select a player from the directory')
      : (isEs ? 'Selecciona un rival de la base de datos de jugadores' : 'Select an opponent from the player database');
  }
  const searchInput = $('#playerSearchInput');
  if (searchInput) searchInput.value = '';
  renderPlayerModalList();
  if (typeof modal.showModal === 'function') {
    modal.showModal();
  } else {
    modal.setAttribute('open', '');
  }
  if (searchInput) setTimeout(() => searchInput.focus(), 50);
}

function closePlayerModal() {
  const modal = $('#player-select-modal');
  if (!modal) return;
  if (typeof modal.close === 'function') {
    modal.close();
  } else {
    modal.removeAttribute('open');
  }
}

function renderPlayerModalList() {
  const isEs = (window.i18n && window.i18n.getLang && window.i18n.getLang() === 'es');
  const listEl = $('#playerSelectList');
  if (!listEl) return;

  const isRankingMode = playerModalTarget === 'ranking';
  const currentIds = isRankingMode ? new Set((draft.players || []).map(p => String(p.playerId)).filter(Boolean)) : new Set();
  const q = playerModalQuery.trim().toLowerCase();

  const filtered = allProfiles.filter(p => {
    if (!q) return true;
    const tagMatch = p.tag && p.tag.toLowerCase().includes(q);
    const idMatch = p.playerId && String(p.playerId).includes(q);
    const aliasMatch = (p.aliases || []).some(a => a.toLowerCase().includes(q));
    const sponsorMatch = p.sponsor && p.sponsor.toLowerCase().includes(q);
    return tagMatch || idMatch || aliasMatch || sponsorMatch;
  });

  if (!filtered.length) {
    const emptyMsg = isEs
      ? `No se encontraron jugadores que coincidan con "${esc(playerModalQuery)}"`
      : `No players found matching "${esc(playerModalQuery)}"`;
    listEl.innerHTML = `<div class="player-empty-search">${emptyMsg}</div>`;
    return;
  }

  listEl.innerHTML = filtered.map(p => {
    const isAdded = currentIds.has(String(p.playerId));
    const photoSrc = p.photo || `assets/players/${p.playerId}.png`;
    const avatar = `<span class="player-select-avatar"><i>${esc(p.tag ? p.tag[0] : '?')}</i><img src="${esc(photoSrc)}" alt="" onerror="this.remove()"></span>`;
    const sponsorBadge = p.sponsor ? `<span class="player-select-sponsor">${esc(p.sponsor)}</span>` : '';
    const metaParts = [`ID: ${esc(p.playerId)}`];
    if (p.location) metaParts.push(esc(p.location));
    if (p.events) metaParts.push(window.i18n.countText(p.events, 'event', 'events', 'evento', 'eventos'));
    const metaStr = metaParts.join(' · ');

    const actionBadge = isAdded
      ? `<span class="player-select-badge added">${isEs ? 'Ya agregado' : 'Already added'}</span>`
      : `<span class="player-select-badge">${isEs ? 'Seleccionar' : 'Select'}</span>`;

    return `<button type="button" class="player-select-item" data-act="choose-player" data-player-id="${esc(p.playerId)}" ${isAdded ? 'disabled' : ''}>
      ${avatar}
      <div class="player-select-info">
        <div class="player-select-tag-row">
          <span class="player-select-tag">${esc(p.tag)}</span>
          ${sponsorBadge}
        </div>
        <div class="player-select-meta">${metaStr}</div>
      </div>
      ${actionBadge}
    </button>`;
  }).join('');
}

async function addPlayerFromDirectory(playerId) {
  const player = allProfiles.find(p => String(p.playerId) === String(playerId));
  if (!player) {
    notify(tr('Player profile could not be found.', 'No se encontró el perfil del jugador.'), 'error');
    return;
  }

  if (playerModalTarget && playerModalTarget.type === 'opponent') {
    closePlayerModal();
    updateNotableWinStats(playerModalTarget.index, player.tag, player.playerId);
    return;
  }

  const currentIds = new Set((draft.players || []).map(p => String(p.playerId)).filter(Boolean));
  if (currentIds.has(String(player.playerId))) {
    notify(tr('This player is already in the ranking.', 'Este jugador ya está en el ranking.'), 'error');
    return;
  }

  const newEntry = {
    tag: player.tag,
    playerId: String(player.playerId),
    sponsor: player.sponsor || '',
    points: null,
    photo: (isAdmin && requestedMode === 'admin') ? (player.photo || `assets/players/${player.playerId}.png`) : undefined
  };

  const insertAt = firstHMIndex();
  draft.players.splice(insertAt, 0, newEntry);
  sel = insertAt;
  dirty = true;
  closePlayerModal();

  // Load crew (sponsor) and up to 3 most-played characters automatically from profile
  const gslug = draft.game?.slug || 'ultimate';
  try {
    const prof = await getProfileData(player.playerId, player.tag);
    if (prof) {
      if (!newEntry.sponsor && prof.player && prof.player.sponsor) {
        newEntry.sponsor = prof.player.sponsor;
      }
      const topMains = getTopCharactersFromProfile(prof, gslug, 3);
      if (topMains.length > 0) {
        newEntry.mains = topMains;
      }
    }
  } catch (err) {
    console.warn('Could not enrich added player from profile:', player.tag, err);
  }

  newEntry._resolvedPortrait = resolvePlayerPortrait(newEntry);
  renderAll();
}

let playerEventResults = [];

function closeEventModal() {
  const modal = $('#event-select-modal');
  if (!modal) return;
  if (typeof modal.close === 'function') {
    modal.close();
  } else {
    modal.removeAttribute('open');
  }
}

// --- Notable Wins Modal ---
let playerWinOpponents = [];

function closeWinModal() {
  const modal = $('#win-select-modal');
  if (!modal) return;
  if (typeof modal.close === 'function') {
    modal.close();
  } else {
    modal.removeAttribute('open');
  }
}

async function openWinModalForCurrentPlayer() {
  const p = draft.players[sel];
  if (!p) return;
  savedScrollY = window.scrollY || document.documentElement.scrollTop;
  const isEs = (window.i18n && window.i18n.getLang && window.i18n.getLang() === 'es');
  const modal = $('#win-select-modal');
  const listEl = $('#winSelectList');
  if (!modal || !listEl) {
    p.notableWins = p.notableWins || [];
    p.notableWins.push({ opponent: '', tournament: '' });
    preserveScroll(() => renderEditor());
    return;
  }

  listEl.innerHTML = `<div class="player-empty-search">${isEs ? 'Calculando victorias del jugador...' : 'Loading player wins...'}</div>`;

  if (typeof modal.showModal === 'function') {
    modal.showModal();
    window.scrollTo({ top: savedScrollY, behavior: 'instant' });
  } else {
    modal.setAttribute('open', '');
  }

  playerWinOpponents = [];

  const prof = await getProfileData(p.playerId, p.tag);
  if (prof) {
    const gslug = draft.game?.slug || 'ultimate';
    const curGame = (prof.games || []).find(g => g.slug === gslug || g.id === gslug) || prof.games?.[0];
    if (curGame && Array.isArray(curGame.results)) {
      const startDate = draft.period?.start || '';
      const endDate = draft.period?.end || '';

      const byOpp = new Map();
      for (const res of curGame.results) {
        const resDate = res.date || '';
        if (startDate && resDate && resDate < startDate) continue;
        if (endDate && resDate && resDate > endDate) continue;
        for (const s of (res.sets || [])) {
          const outcome = (s.outcome || '').trim().toLowerCase();
          if (outcome !== 'win') continue;
          const oppDisplay = (s.opponent || '').trim();
          const oppKey = oppDisplay.toLowerCase();
          if (!oppKey) continue;
          if (!byOpp.has(oppKey)) byOpp.set(oppKey, { displayTag: oppDisplay, wins: [] });
          byOpp.get(oppKey).wins.push({
            event: res.event || s.event || '',
            eventKey: res.eventKey || s.eventKey || '',
            date: resDate
          });
        }
      }

      playerWinOpponents = [...byOpp.entries()]
        .sort((a, b) => b[1].wins.length - a[1].wins.length || a[1].displayTag.localeCompare(b[1].displayTag))
        .map(([, v]) => {
          const count = v.wins.length;
          if (count === 1) {
            const tourneyName = extractTournamentName(v.wins[0].event, v.wins[0].eventKey);
            return { opponent: v.displayTag, tournament: tourneyName };
          } else {
            return { opponent: v.displayTag, times: count };
          }
        });
    }
  }

  renderWinModalList();
}

function renderWinModalList() {
  const isEs = (window.i18n && window.i18n.getLang && window.i18n.getLang() === 'es');
  const listEl = $('#winSelectList');
  if (!listEl) return;

  if (!playerWinOpponents.length) {
    listEl.innerHTML = `<div class="player-empty-search">${isEs ? 'No se encontraron victorias en este periodo.' : 'No wins found in this period.'}</div>`;
    return;
  }

  listEl.innerHTML = playerWinOpponents.map((w, idx) => {
    const detail = w.times !== undefined
      ? `${w.times} ${isEs ? 'veces' : 'wins'}`
      : esc(w.tournament || '');
    return `<button type="button" class="player-select-item" data-act="choose-win" data-idx="${idx}">
      <span class="player-select-avatar"><span style="font-size:14px;font-weight:700;">✓</span></span>
      <div class="player-select-info">
        <div class="player-select-tag-row">
          <span class="player-select-tag">${esc(w.opponent)}</span>
        </div>
        <div class="player-select-meta">${detail}</div>
      </div>
      <span class="player-select-badge">${isEs ? 'Seleccionar' : 'Select'}</span>
    </button>`;
  }).join('');
}

function selectWinOpponent(idx) {
  const p = draft.players[sel];
  if (!p) return;
  const w = playerWinOpponents[idx];
  if (!w) return;
  p.notableWins = p.notableWins || [];
  if (w.times !== undefined) {
    p.notableWins.push({ opponent: w.opponent, times: w.times });
  } else {
    p.notableWins.push({ opponent: w.opponent, tournament: w.tournament || '' });
  }
  sortNotableWins(p.notableWins, draft.players);
  dirty = true;
  closeWinModal();
  preserveScroll(() => {
    refresh();
    renderEditor();
  });
}

let savedScrollY = 0;

function preserveScroll(callback) {
  savedScrollY = window.scrollY || document.documentElement.scrollTop;
  callback();
  window.scrollTo({ top: savedScrollY, behavior: 'instant' });
}

async function openEventModalForCurrentPlayer() {
  const p = draft.players[sel];
  if (!p) return;
  savedScrollY = window.scrollY || document.documentElement.scrollTop;
  const isEs = (window.i18n && window.i18n.getLang && window.i18n.getLang() === 'es');
  const modal = $('#event-select-modal');
  const listEl = $('#eventSelectList');
  if (!modal || !listEl) {
    p.notableResults = p.notableResults || [];
    p.notableResults.push({ placement: null, event: '', entrants: null });
    preserveScroll(() => renderEditor());
    return;
  }

  listEl.innerHTML = `<div class="player-empty-search">${isEs ? 'Cargando eventos del jugador...' : 'Loading player events...'}</div>`;

  if (typeof modal.showModal === 'function') {
    modal.showModal();
    window.scrollTo({ top: savedScrollY, behavior: 'instant' });
  } else {
    modal.setAttribute('open', '');
  }

  playerEventResults = [];
  if (p.playerId) {
    const matched = allProfiles.find(x => String(x.playerId) === String(p.playerId));
    const slugName = matched?.slug || (p.tag ? slug(p.tag) : '');
    const profilePaths = [
      slugName ? `data/profiles/${slugName}.json` : null,
      (slugName && p.playerId && !slugName.endsWith('-' + p.playerId)) ? `data/profiles/${slugName}-${p.playerId}.json` : null,
      (p.tag && p.playerId) ? `data/profiles/${slug(p.tag)}-${p.playerId}.json` : null,
      p.tag ? `data/profiles/${slug(p.tag)}.json` : null
    ].filter(Boolean);

    for (const path of profilePaths) {
      try {
        const res = await fetch(path);
        if (res.ok) {
          const profileData = await res.json();
          const curGameSlug = draft.game ? draft.game.slug : '';
          const gamesArr = profileData.games || [];
          const matchedGame = gamesArr.find(g => g.slug === curGameSlug) || gamesArr[0];
          if (matchedGame && matchedGame.results) {
            const startDate = draft.period?.start || '';
            const endDate = draft.period?.end || '';
            playerEventResults = matchedGame.results.filter(r => {
              const resDate = r.date || '';
              if (startDate && resDate && resDate < startDate) return false;
              if (endDate && resDate && resDate > endDate) return false;
              return true;
            });
            break;
          }
        }
      } catch (e) {}
    }
  }

  renderEventModalList();
}

function extractTournamentName(rawEventName, eventKey) {
  if (!rawEventName && !eventKey) return '';
  const str = String(rawEventName || '').trim();
  if (eventsIndexList && eventsIndexList.length) {
    if (eventKey) {
      const match = eventsIndexList.find(e => e.id === String(eventKey) || e.tournamentSlug === String(eventKey));
      if (match && match.tournament) return match.tournament;
    }
    const matchTourn = eventsIndexList.find(e => e.tournament && (str === e.tournament || str.startsWith(e.tournament + ' ·')));
    if (matchTourn) return matchTourn.tournament;
  }
  if (str.includes(' · ')) {
    return str.split(' · ')[0].trim();
  }
  return str;
}

function renderEventModalList() {
  const isEs = (window.i18n && window.i18n.getLang && window.i18n.getLang() === 'es');
  const listEl = $('#eventSelectList');
  if (!listEl) return;

  if (!playerEventResults.length) {
    listEl.innerHTML = `<div class="player-empty-search">${isEs ? 'No se encontraron resultados de torneos para este jugador.' : 'No tournament results found for this player.'}</div>`;
    return;
  }

  listEl.innerHTML = playerEventResults.map((r, idx) => {
    const place = r.place ?? r.placement ?? '?';
    const tournamentName = extractTournamentName(r.event || r.eventName || r.tournament, r.eventKey);
    const entrants = r.entrants ? window.i18n.countText(r.entrants, 'entrant', 'entrants', 'participante', 'participantes') : '';
    const date = r.date || '';
    const meta = [entrants, date].filter(Boolean).join(' · ');

    return `<button type="button" class="player-select-item" data-act="choose-event" data-idx="${idx}">
      <span class="player-select-avatar"><span style="font-size:16px;font-weight:700;">${place}</span></span>
      <div class="player-select-info">
        <div class="player-select-tag-row">
          <span class="player-select-tag">${esc(tournamentName)}</span>
        </div>
        <div class="player-select-meta">${meta}</div>
      </div>
      <span class="player-select-badge">${isEs ? 'Seleccionar' : 'Select'}</span>
    </button>`;
  }).join('');
}

function selectEventForNotableResult(idx) {
  const p = draft.players[sel];
  if (!p) return;
  const ev = playerEventResults[idx];
  if (!ev) return;
  p.notableResults = p.notableResults || [];
  const tournamentName = extractTournamentName(ev.event || ev.eventName || ev.tournament, ev.eventKey);
  p.notableResults.push({
    placement: ev.place ?? ev.placement ?? null,
    event: tournamentName,
    entrants: ev.entrants ?? null
  });
  sortNotableResults(p.notableResults);
  dirty = true;
  closeEventModal();
  preserveScroll(() => {
    refresh();
    renderEditor();
  });
}

async function updateNotableWinStats(winIndex, opponentTag, opponentId) {
  const p = draft.players[sel];
  if (!p || !p.notableWins || !p.notableWins[winIndex]) return;
  const w = p.notableWins[winIndex];
  w.opponent = opponentTag;

  try {
    const prof = await getProfileData(p.playerId, p.tag);
    if (prof) {
      const gslug = draft.game?.slug || 'ultimate';
      const curGame = (prof.games || []).find(g => g.slug === gslug || g.id === gslug) || prof.games?.[0];
      if (curGame && Array.isArray(curGame.results)) {
        const startDate = draft.period?.start || '';
        const endDate = draft.period?.end || '';

        const oppTagNorm = (opponentTag || '').trim().toLowerCase();
        const oppMatched = allProfiles.find(x =>
          (opponentId && String(x.playerId) === String(opponentId)) ||
          (x.tag && x.tag.trim().toLowerCase() === oppTagNorm)
        );
        const oppAliases = new Set([oppTagNorm]);
        if (oppMatched) {
          if (oppMatched.tag) oppAliases.add(oppMatched.tag.trim().toLowerCase());
          if (Array.isArray(oppMatched.aliases)) {
            oppMatched.aliases.forEach(a => oppAliases.add(String(a).trim().toLowerCase()));
          }
        }

        const winSets = [];
        for (const res of curGame.results) {
          const resDate = res.date || '';
          if (startDate && resDate && resDate < startDate) continue;
          if (endDate && resDate && resDate > endDate) continue;
          for (const s of (res.sets || [])) {
            const oppName = (s.opponent || '').trim().toLowerCase();
            const outcome = (s.outcome || '').trim().toLowerCase();
            if (oppAliases.has(oppName) && outcome === 'win') {
              winSets.push({
                date: resDate,
                event: res.event || s.event || '',
                eventKey: res.eventKey || s.eventKey || ''
              });
            }
          }
        }

        if (winSets.length === 1) {
          delete w.times;
          const tourneyName = extractTournamentName(winSets[0].event, winSets[0].eventKey);
          w.tournament = tourneyName || '';
        } else if (winSets.length > 1) {
          delete w.tournament;
          w.times = winSets.length;
        } else {
          if (w.times === undefined && w.tournament === undefined) {
            w.tournament = '';
          }
        }
      }
    }
  } catch (err) {
    console.warn('Could not compute notable win stats:', err);
  }

  sortNotableWins(p.notableWins, draft.players);
  dirty = true;
  refresh();
  renderEditor();
}

document.addEventListener('input', onInput);
document.addEventListener('click', onClick);
document.addEventListener('change', onChange);
document.addEventListener('click', e => {
  if (e.target.id === 'closePlayerModalBtn' || e.target.closest('#closePlayerModalBtn')) {
    e.preventDefault();
    closePlayerModal();
  }
  if (e.target === $('#player-select-modal')) closePlayerModal();
  if (e.target.id === 'closeEventModalBtn' || e.target.closest('#closeEventModalBtn')) {
    e.preventDefault();
    closeEventModal();
    window.scrollTo({ top: savedScrollY, behavior: 'instant' });
  }
  if (e.target === $('#event-select-modal')) {
    closeEventModal();
    window.scrollTo({ top: savedScrollY, behavior: 'instant' });
  }
  if (e.target.id === 'addBlankResultBtn') {
    e.preventDefault();
    const p = draft.players[sel];
    if (p) {
      p.notableResults = p.notableResults || [];
      p.notableResults.push({ placement: null, event: '', entrants: null });
      sortNotableResults(p.notableResults);
      dirty = true;
      closeEventModal();
      preserveScroll(() => {
        refresh();
        renderEditor();
      });
    }
  }
  if (e.target.id === 'closeWinModalBtn' || e.target.closest('#closeWinModalBtn')) {
    e.preventDefault();
    closeWinModal();
    window.scrollTo({ top: savedScrollY, behavior: 'instant' });
  }
  if (e.target === $('#win-select-modal')) {
    closeWinModal();
    window.scrollTo({ top: savedScrollY, behavior: 'instant' });
  }
  if (e.target.id === 'addBlankWinBtn') {
    e.preventDefault();
    const p = draft.players[sel];
    if (p) {
      p.notableWins = p.notableWins || [];
      p.notableWins.push({ opponent: '', tournament: '' });
      sortNotableWins(p.notableWins, draft.players);
      dirty = true;
      closeWinModal();
      preserveScroll(() => {
        refresh();
        renderEditor();
      });
    }
  }
});

let highlightedMainsIndex = -1;

function getMainsCandidates() {
  const inp = $('#newMain');
  const q = (inp ? inp.value : '').trim().toLowerCase();
  const chars = (draft.game && gameCharacters[draft.game.slug]) || [];
  if (!q) return chars;
  return chars.filter(c => c.toLowerCase().includes(q));
}

function renderMainsDropdown() {
  const dd = $('#mainsDropdown');
  if (!dd) return;
  const candidates = getMainsCandidates();
  if (!candidates.length) {
    dd.innerHTML = '<div class="mains-empty">No matching characters</div>';
  } else {
    dd.innerHTML = candidates.map((name, idx) => {
      const isHigh = idx === highlightedMainsIndex ? ' highlighted' : '';
      return `
        <div class="mains-item${isHigh}" data-name="${esc(name)}">
          <span class="stock">${stock(name)}</span>
          <span class="mains-item-title">${esc(name)}</span>
        </div>
      `;
    }).join('');
  }
  dd.hidden = false;
}

function closeMainsDropdown() {
  const dd = $('#mainsDropdown');
  if (dd) dd.hidden = true;
  highlightedMainsIndex = -1;
}

function selectMainsOption(name) {
  if (!name) return;
  const p = draft.players[sel];
  if (!p) return;
  p.mains = p.mains || [];
  p.mains.push(name);
  p._resolvedPortrait = resolvePlayerPortrait(p);
  renderEditor();
  closeMainsDropdown();
}

document.addEventListener('input', e => {
  if (e.target.id === 'newMain') {
    highlightedMainsIndex = -1;
    renderMainsDropdown();
  }
});

document.addEventListener('focusin', e => {
  if (e.target.id === 'newMain' && e.target.value.trim()) {
    highlightedMainsIndex = -1;
    renderMainsDropdown();
  }
});

document.addEventListener('keydown', e => {
  if (e.target.id === 'newMain') {
    const dd = $('#mainsDropdown');
    if (!dd || dd.hidden) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        renderMainsDropdown();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const v = e.target.value.trim();
        if (v) selectMainsOption(v);
      }
      return;
    }

    const items = dd.querySelectorAll('.mains-item');
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (items.length) {
        highlightedMainsIndex = (highlightedMainsIndex + 1) % items.length;
        items.forEach((it, i) => {
          if (i === highlightedMainsIndex) {
            it.classList.add('highlighted');
            it.scrollIntoView({ block: 'nearest' });
          } else {
            it.classList.remove('highlighted');
          }
        });
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (items.length) {
        highlightedMainsIndex = (highlightedMainsIndex - 1 + items.length) % items.length;
        items.forEach((it, i) => {
          if (i === highlightedMainsIndex) {
            it.classList.add('highlighted');
            it.scrollIntoView({ block: 'nearest' });
          } else {
            it.classList.remove('highlighted');
          }
        });
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (highlightedMainsIndex >= 0 && items[highlightedMainsIndex]) {
        selectMainsOption(items[highlightedMainsIndex].getAttribute('data-name'));
      } else {
        const v = e.target.value.trim();
        if (v) selectMainsOption(v);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeMainsDropdown();
    }
  }
});

document.addEventListener('mousedown', e => {
  const item = e.target.closest('.mains-item');
  if (item) {
    e.preventDefault();
    selectMainsOption(item.getAttribute('data-name'));
    return;
  }
  const inp = $('#newMain');
  const dd = $('#mainsDropdown');
  if (dd && !dd.hidden && inp && !inp.contains(e.target) && !dd.contains(e.target)) {
    closeMainsDropdown();
  }
});
document.addEventListener('dragstart', e => {
  const prow = e.target.closest && e.target.closest('.prow');
  if (prow) {
    dragSubtype = null;
    dragSubFrom = null;
    dragFrom = +prow.dataset.i;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', '');
    return;
  }
  const sortable = e.target.closest && e.target.closest('[data-sort-section]');
  if (sortable) {
    dragFrom = null;
    dragSubtype = sortable.dataset.sortSection;
    dragSubFrom = +sortable.dataset.i;
    sortable.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', '');
  }
});
document.addEventListener('dragover', e => {
  const prow = e.target.closest && e.target.closest('.prow');
  if (prow && dragFrom !== null) {
    e.preventDefault();
    document.querySelectorAll('.prow.over').forEach(x => x.classList.remove('over'));
    prow.classList.add('over');
    return;
  }
  const sortable = e.target.closest && e.target.closest('[data-sort-section]');
  if (sortable && dragSubtype && sortable.dataset.sortSection === dragSubtype && dragSubFrom !== null) {
    e.preventDefault();
    document.querySelectorAll('[data-sort-section].drag-over').forEach(x => x.classList.remove('drag-over'));
    sortable.classList.add('drag-over');
  }
});
document.addEventListener('dragend', () => {
  document.querySelectorAll('.prow.over').forEach(x => x.classList.remove('over'));
  document.querySelectorAll('[data-sort-section].dragging').forEach(x => x.classList.remove('dragging'));
  document.querySelectorAll('[data-sort-section].drag-over').forEach(x => x.classList.remove('drag-over'));
  dragFrom = null;
  dragSubtype = null;
  dragSubFrom = null;
});
document.addEventListener('drop', e => {
  const prow = e.target.closest && e.target.closest('.prow');
  if (prow && dragFrom !== null) {
    e.preventDefault();
    const cur = draft.players[sel], [m] = draft.players.splice(dragFrom, 1);
    draft.players.splice(+prow.dataset.i, 0, m);
    sel = draft.players.indexOf(cur); dragFrom = null; dirty = true;
    normalizePlayerOrder();
    renderAll();
    return;
  }
  const sortable = e.target.closest && e.target.closest('[data-sort-section]');
  if (sortable && dragSubtype && sortable.dataset.sortSection === dragSubtype && dragSubFrom !== null) {
    e.preventDefault();
    const toIndex = +sortable.dataset.i;
    const p = draft.players[sel];
    if (p && Array.isArray(p[dragSubtype]) && dragSubFrom !== toIndex) {
      const [item] = p[dragSubtype].splice(dragSubFrom, 1);
      p[dragSubtype].splice(toIndex, 0, item);
      if (dragSubtype === 'mains') p._resolvedPortrait = resolvePlayerPortrait(p);
      dirty = true;
      preserveScroll(() => renderEditor());
      refresh();
    }
    dragSubtype = null;
    dragSubFrom = null;
  }
});

const OPT = { realName: '', mains: [], text: '', notableWins: [], notableResults: [] };

// Honorable mentions (HM) are listed in the article but not ranked. In the editor they
// live in draft.players with hm: true and always sit after the ranked players.
const isHM = p => Boolean(p && p.hm);
function rankedCount() { return (draft.players || []).filter(p => !isHM(p)).length; }
function firstHMIndex() {
  const idx = (draft.players || []).findIndex(isHM);
  return idx === -1 ? (draft.players || []).length : idx;
}
// Placement shown for the player at list index i: 1..N for ranked players, 'HM' otherwise.
function placementLabel(i) {
  const p = draft.players[i];
  if (isHM(p)) return 'HM';
  return draft.players.slice(0, i + 1).filter(x => !isHM(x)).length;
}
const placementClass = i => isHM(draft.players[i]) ? 'phm' : pcls(placementLabel(i));
// Keep ranked players first and honorable mentions last, without changing either group's order.
function normalizePlayerOrder() {
  if (!draft.players) return;
  const cur = draft.players[sel];
  draft.players = [...draft.players.filter(p => !isHM(p)), ...draft.players.filter(isHM)];
  sel = Math.max(0, draft.players.indexOf(cur));
}
// Turn a saved ranking's honorableMentions into editor rows (flagged hm, no placement).
function mergeHonorableMentions(ranking, mentions) {
  const list = Array.isArray(mentions) ? mentions : [];
  ranking.players = [
    ...(ranking.players || []).filter(p => !isHM(p)),
    ...list.filter(p => p && typeof p === 'object').map(p => {
      const row = { ...p, hm: true };
      delete row.placement;
      return row;
    })
  ];
  delete ranking.honorableMentions;
  return ranking;
}
const nums = v => String(v).trim() === '' ? null : Number(String(v).replace(/[^\d]/g, ''));

function sortNotableResults(results) {
  if (!Array.isArray(results) || results.length <= 1) return results;
  return results.sort((a, b) => {
    const placeA = (a.placement !== null && a.placement !== undefined && !Number.isNaN(Number(a.placement))) ? Number(a.placement) : Infinity;
    const placeB = (b.placement !== null && b.placement !== undefined && !Number.isNaN(Number(b.placement))) ? Number(b.placement) : Infinity;
    if (placeA !== placeB) {
      return placeA - placeB;
    }
    const entA = (a.entrants !== null && a.entrants !== undefined && !Number.isNaN(Number(a.entrants))) ? Number(a.entrants) : -Infinity;
    const entB = (b.entrants !== null && b.entrants !== undefined && !Number.isNaN(Number(b.entrants))) ? Number(b.entrants) : -Infinity;
    if (entA !== entB) {
      return entB - entA;
    }
    return (a.event || '').localeCompare(b.event || '');
  });
}

function getOpponentRankingPoints(opponentName, players) {
  if (!opponentName || !Array.isArray(players)) return -Infinity;
  const target = String(opponentName).trim().toLowerCase();
  const matched = players.find(p => {
    if (p.tag && String(p.tag).trim().toLowerCase() === target) return true;
    if (p.playerId && String(p.playerId).trim() === target) return true;
    return false;
  });
  if (matched && matched.points !== null && matched.points !== undefined && !Number.isNaN(Number(matched.points))) {
    return Number(matched.points);
  }
  return -Infinity;
}

function sortNotableWins(wins, players = draft?.players) {
  if (!Array.isArray(wins) || wins.length <= 1) return wins;
  return wins.sort((a, b) => {
    const ptsA = getOpponentRankingPoints(a.opponent, players);
    const ptsB = getOpponentRankingPoints(b.opponent, players);
    if (ptsA !== ptsB) {
      return ptsB - ptsA;
    }
    return (a.opponent || '').localeCompare(b.opponent || '');
  });
}
const parseDecimal = v => {
  const s = String(v ?? '').trim().replace(/,/g, '');
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};
const has = a => a && a.length;
const kind = p => ((p.text && p.text.trim()) || has(p.notableWins) || has(p.notableResults)) ? 'FULL'
  : (has(p.mains) || (p.realName && p.realName.trim())) ? 'MEDIUM' : 'MINIMUM';
const getWhy = () => {
  const isEs = (window.i18n && window.i18n.getLang && window.i18n.getLang() === 'es');
  return isEs ? {
    FULL: 'Se muestra como entrada completa porque tiene descripción del jugador o victorias/resultados destacados.',
    MEDIUM: 'Se muestra como entrada mediana porque tiene personajes principales o nombre real.',
    MINIMUM: 'Se muestra como fila mínima: solo puesto, imagen, tag y puntos.'
  } : {
    FULL: 'Shown as a full entry because it has a player description or notable wins or results.',
    MEDIUM: 'Shown as a medium entry because it has mains or a real name.',
    MINIMUM: 'Shown as a minimum row: placement, picture, tag and points only.'
  };
};
const lab = t => `<div class="lab"><span>${t}</span></div>`;
const lab2 = t => `<div class="lab"><span>${t}</span></div>`;
const stock = name => {
  const gslug = draft.game?.slug || 'ultimate';
  const cslug = charStockSlug(name);
  return `<span class="stock"><i>${esc(name ? name[0] : '?')}</i><img src="assets/renders/${esc(gslug)}/stocks/${esc(cslug)}.webp" alt="" onerror="if(!this.dataset.fallback){this.dataset.fallback='1';this.src='assets/renders/${esc(gslug)}/stocks/other.webp';}else{this.remove();}"></span>`;
};

// Profile cache for resolving top played character portraits
const profileCache = new Map();

async function getProfileData(playerId, tag) {
  if (!playerId && !tag) return null;
  const key = String(playerId || tag);
  if (profileCache.has(key)) return profileCache.get(key);

  const matched = allProfiles.find(x => String(x.playerId) === String(playerId) || (tag && slug(x.tag) === slug(tag)));
  const slugName = matched?.slug || (tag ? slug(tag) : '');
  const candidatePaths = [
    slugName ? `data/profiles/${slugName}.json` : null,
    (slugName && playerId && !slugName.endsWith('-' + playerId)) ? `data/profiles/${slugName}-${playerId}.json` : null,
    (tag && playerId) ? `data/profiles/${slug(tag)}-${playerId}.json` : null,
    tag ? `data/profiles/${slug(tag)}.json` : null
  ].filter(Boolean);

  for (const path of candidatePaths) {
    try {
      const res = await fetch(path);
      if (res.ok) {
        const data = await res.json();
        profileCache.set(key, data);
        return data;
      }
    } catch (e) {}
  }
  return null;
}

function getTopCharactersFromProfile(prof, gslug, limit = 3) {
  if (!prof || !Array.isArray(prof.games)) return [];
  const curGame = prof.games.find(g => g.slug === gslug || g.id === gslug) || prof.games[0];
  if (!curGame || !Array.isArray(curGame.characters)) return [];
  return curGame.characters
    .filter(c => c && c.name && String(c.name).trim().toLowerCase() !== 'other')
    .slice(0, limit)
    .map(c => c.name);
}

function resolvePlayerPortrait(p) {
  const gslug = draft?.game?.slug || 'ultimate';
  if (p && Array.isArray(p.mains) && p.mains.length) {
    return charPortraitPath(gslug, p.mains[0]);
  }
  const defaultChar = (gameCharacters[gslug] && gameCharacters[gslug][0]) ? gameCharacters[gslug][0] : 'other';
  return charPortraitPath(gslug, defaultChar);
}

function getPlayerPictureSrc(p) {
  const gslug = draft?.game?.slug || 'ultimate';
  const isAdminCreation = isAdmin && requestedMode === 'admin';
  if (isAdminCreation) {
    return p._preview || p.photo || (p.playerId ? `assets/players/${p.playerId}.png` : (p._resolvedPortrait || (p.mains && p.mains.length ? charPortraitPath(gslug, p.mains[0]) : '')));
  }
  return p._resolvedPortrait || (p.mains && p.mains.length ? charPortraitPath(gslug, p.mains[0]) : `assets/renders/${gslug}/portraits/other.webp`);
}

const rowId = () => draft.id || `${draft.game.id}-${slug(draft.title || 'ranking')}`;

function renderAll() { renderSide(); renderEditor(); renderSub(); }
function refresh() {
  renderSide();
  renderSub();
  if (draft.players && draft.players[sel]) {
    const p = draft.players[sel], k = kind(p);
    const isEs = (window.i18n && window.i18n.getLang && window.i18n.getLang() === 'es');
    $('#kindPill').textContent = isEs ? (k === 'FULL' ? 'ENTRADA COMPLETA' : k === 'MEDIUM' ? 'ENTRADA MEDIANA' : 'ENTRADA MÍNIMA') : k + ' ENTRY';
    $('#why').textContent = getWhy()[k];
  }
}

function renderSub() {
  const isEs = (window.i18n && window.i18n.getLang && window.i18n.getLang() === 'es');
  $('#crumbGame').textContent = draft.game.name;
  const statusStr = dirty
    ? (isEs ? 'Cambios sin publicar' : 'Unpublished changes') + (draftSavedAt ? (isEs ? ` · borrador guardado en este navegador a las ${draftSavedAt}` : ` · draft kept in this browser at ${draftSavedAt}`) : '')
    : savedAt
      ? (isEs ? 'Guardado a las ' + savedAt : 'Saved at ' + savedAt)
      : (isEs ? 'Sin cambios aún' : 'No changes yet');
  $('#sub').textContent = `${isEs ? 'Comunidad de ' + draft.game.name : draft.game.name + ' community'} · ${statusStr}`;
  scheduleAutosave();
}

async function populateFromSnapshot(count) {
  if (!prSnapshot || !prSnapshot.players || !prSnapshot.players.length) return;
  const countNum = parseInt(count, 10);
  const playersToTake = prSnapshot.players.slice(0, countNum);

  draft.players = playersToTake.map((p, idx) => {
    const matchedProfile = allProfiles.find(x =>
      (p.playerId && String(x.playerId) === String(p.playerId)) ||
      (p.tag && x.tag && x.tag.trim().toLowerCase() === String(p.tag).trim().toLowerCase())
    );
    const sponsor = (p.sponsor !== undefined && p.sponsor !== null && p.sponsor !== '')
      ? p.sponsor
      : (matchedProfile?.sponsor || '');

    const playerObj = {
      placement: idx + 1,
      tag: p.tag || '',
      sponsor: sponsor,
      points: p.points !== null && p.points !== undefined ? p.points : null,
      photo: p.photo || '',
      playerId: p.playerId || ''
    };

    if (Array.isArray(p.mains) && p.mains.length) {
      playerObj.mains = [...p.mains];
    }

    return playerObj;
  });

  // Automatically populate most-used characters for each player from profile data
  const gslug = draft.game?.slug || prSnapshot.game?.slug || 'ultimate';

  const enrichPromises = draft.players.map(async (p) => {
    try {
      const prof = await getProfileData(p.playerId, p.tag);
      if (prof) {
        if (!p.sponsor && prof.player && prof.player.sponsor) {
          p.sponsor = prof.player.sponsor;
        }
        if (!p.mains || !p.mains.length) {
          const topMains = getTopCharactersFromProfile(prof, gslug, 3);
          if (topMains.length > 0) {
            p.mains = topMains;
          }
        }
      }
    } catch (err) {
      console.warn('Could not enrich player from profile:', p.tag, err);
    }
    p._resolvedPortrait = resolvePlayerPortrait(p);
  });

  sel = 0;
  dirty = true;
  renderAll();

  await Promise.all(enrichPromises);
  renderAll();
}

function renderDetails() {
  const isEs = (window.i18n && window.i18n.getLang && window.i18n.getLang() === 'es');

  let snapshotControlsHtml = '';
  if (prSnapshot && prSnapshot.players && prSnapshot.players.length) {
    snapshotControlsHtml = `
      <div class="pr-snapshot-box glass" style="padding:14px 18px; border-radius:18px; margin-bottom:16px; border:1px solid rgba(56,189,248,.3); background:rgba(56,189,248,.08);">
        <div style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:12px;">
          <div>
            <span class="eyebrow mono" style="color:var(--sky); font-weight:700;">${isEs ? 'POBLACIÓN RÁPIDA DESDE POWER RANKINGS' : 'QUICK POPULATE FROM POWER RANKINGS'}</span>
            <div style="font-size:13px; color:var(--muted); margin-top:2px;">${isEs ? `Snapshot capturado con ${prSnapshot.players.length} jugadores en orden calculado.` : `Captured snapshot with ${prSnapshot.players.length} ranked players in calculated order.`}</div>
          </div>
          <div class="seg glass pill" style="display:inline-flex; gap:6px;">
            <button type="button" class="btn glass pill" data-act="pop-snapshot" data-n="10" style="padding:4px 12px; font-size:13px; cursor:pointer;">${isEs ? 'Agregar 10' : 'Add 10'}</button>
            <button type="button" class="btn glass pill" data-act="pop-snapshot" data-n="20" style="padding:4px 12px; font-size:13px; cursor:pointer;">${isEs ? 'Agregar 20' : 'Add 20'}</button>
            <button type="button" class="btn glass pill" data-act="pop-snapshot" data-n="50" style="padding:4px 12px; font-size:13px; cursor:pointer;">${isEs ? 'Agregar 50' : 'Add 50'}</button>
            <button type="button" class="btn glass pill" data-act="pop-snapshot" data-n="100" style="padding:4px 12px; font-size:13px; cursor:pointer;">${isEs ? 'Agregar 100' : 'Add 100'}</button>
          </div>
        </div>
      </div>
    `;
  }

  if (explorerConfig?.systems?.length && urlParams.get('fromExplorer') === '1') {
    const labels = {skill:'Skill',placements:'Placements',quality_wins:'Quality Wins',overperformance:'Overperformance',consistency:'Consistency'};
    const weighted = explorerConfig.systems.map(key => `${labels[key] || key} ${Math.round(explorerConfig.weights?.[key] || 0)}%`).join(' · ');
    snapshotControlsHtml += `<div class="pr-snapshot-box glass" style="padding:12px 16px;border-radius:16px;margin-bottom:14px"><div class="eyebrow mono">${window.i18n?.getLang?.()==='es'?'CONFIGURACIÓN DEL EXPLORADOR':'EXPLORER CONFIGURATION'}</div><div style="margin-top:5px">${esc(weighted)}</div>${explorerSofMigrated?`<div class="muted" style="margin-top:4px;font-size:12px">${window.i18n?.getLang?.()==='es'?'Strength of Field fue retirado. Su peso se redistribuyó.':'Strength of Field was retired. Its weight was redistributed.'}</div>`:''}<div class="muted" style="margin-top:4px;font-size:12px">${esc([explorerConfig.filters?.start,explorerConfig.filters?.end].filter(Boolean).join(' – ') || (window.i18n?.getLang?.()==='es'?'Todo el período':'All time'))} · ${window.i18n?.getLang?.()==='es'?'Mín. eventos':'Min. events'} ${Number(explorerConfig.settings?.minEvents)||3}</div></div>`;
  }

  const isYearly = draft.status === 'yearly';
  let curYear = '';
  if (isYearly) {
    curYear = (draft.period.start || '').slice(0, 4) || (draft.period.end || '').slice(0, 4) || new Date().getFullYear().toString();
    draft.period.start = `${curYear}-01-01`;
    draft.period.end = `${curYear}-12-31`;
  }

  const periodInputsHtml = isYearly
    ? `<div class="fld" style="flex:1 1 160px">${lab(isEs ? 'AÑO' : 'YEAR')}<input type="number" class="inp inp-req mono" data-bind="year" min="2000" max="2100" value="${esc(curYear)}" placeholder="2026"></div>`
    : `<div class="fld" style="flex:1 1 160px">${lab(isEs ? 'INICIO DEL PERIODO' : 'PERIOD START')}<input type="date" class="inp inp-req" data-bind="start" value="${draft.period.start}"></div>
       <div class="fld" style="flex:1 1 160px">${lab(isEs ? 'FIN DEL PERIODO' : 'PERIOD END')}<input type="date" class="inp inp-req" data-bind="end" value="${draft.period.end}"></div>`;

  $('#details').innerHTML = `${snapshotControlsHtml}<div><h2>${isEs ? 'Detalles del ranking' : 'Ranking details'}</h2><div class="sub">${isEs ? 'Se muestra en el archivo y al inicio del artículo.' : 'Shown in the archive and at the top of the article.'}</div></div>
    <div class="frow"><div class="fld" style="flex:2 1 320px">${lab(isEs ? 'NOMBRE' : 'NAME')}<input class="inp inp-req" data-bind="title" value="${esc(draft.title)}" placeholder="${isEs ? 'p. ej. PR Montevideo Temporada 1' : 'e.g. Montevideo Season 1 PR'}"></div>
      <div class="fld" style="flex:1 1 200px">${lab(isEs ? 'JUEGO' : 'GAME')}<select class="inp inp-req" data-bind="game">${games.map(g => `<option value="${g.id}"${g.id === draft.game.id ? ' selected' : ''}>${esc(g.name)}</option>`).join('')}</select></div></div>
    <div class="frow">${periodInputsHtml}
      <div class="fld">${lab(isEs ? 'CLASIFICACIÓN' : 'CLASSIFICATION')}<div class="seg seg-req glass pill" id="status">${['yearly', 'seasonal'].map(s => `<button type="button" class="${draft.status === s ? 'on' : ''}" data-act="status" data-v="${s}">${s === 'yearly' ? (isEs ? 'Anual' : 'Yearly') : (isEs ? 'De temporada' : 'Seasonal')}</button>`).join('')}</div></div></div>
    ${(isAdmin && requestedMode === 'admin') ? `<div class="fld">${lab(isEs ? 'PUBLICADO POR' : 'PUBLISHED BY')}<input class="inp" data-bind="publishedBy" value="${esc(draft.publishedBy || '')}"></div>` : ''}
    <div class="fld">${lab(isEs ? 'CREADO POR' : 'CREATED BY')}<input class="inp" data-bind="createdBy" maxlength="80" value="${esc(draft.createdBy || '')}" placeholder="${isEs ? 'Alias o nombre para mostrar' : 'Display name, alias, or handle'}"></div>
    <div class="fld">${lab(isEs ? 'INTRODUCCIÓN' : 'INTRO')}<textarea class="inp" data-bind="intro" placeholder="${isEs ? 'Notas introductorias...' : 'Introductory notes...'}">${esc(draft.intro || '')}</textarea><div class="cnt" id="introCount">${(draft.intro || '').length} ${isEs ? 'caracteres' : 'characters'}</div></div>
    ${renderImageBoxDetails()}`;
}

function renderImageBoxDetails() {
  const isAdminCreation = isAdmin && requestedMode === 'admin';
  if (!isAdminCreation) return '';
  const isEs = (window.i18n && window.i18n.getLang && window.i18n.getLang() === 'es');
  const imgBox = draft.imageBox || { url: '', placement: 'after_intro', caption: '' };
  const hasImg = Boolean(imgBox.url);

  const placementOptions = [
    ['beginning', isEs ? '1. Inicio (antes de la introducción)' : '1. Beginning (before introduction)'],
    ['after_intro', isEs ? '2. Después de la introducción' : '2. After the introduction'],
    ['end', isEs ? '3. Final (después del último jugador)' : '3. End (after final player)']
  ];

  return `
    <div class="sec glass" data-sec="imageBox" style="margin-top:8px;">
      <div class="sh">
        <b>${isEs ? 'Imagen del Power Ranking' : 'Power Ranking Picture'}</b>
        <span class="sp"></span>
        <button type="button" class="btn glass pill image-box-clear-btn" data-act="clear-image-box" style="padding:4px 12px;font-size:12px;${hasImg ? '' : 'display:none;'}">${isEs ? 'Quitar imagen' : 'Remove image'}</button>
      </div>
      <div class="frow" style="gap:16px;">
        <div class="fld" style="flex:2 1 280px;">
          ${lab(isEs ? 'URL DE LA IMAGEN' : 'IMAGE URL')}
          <div style="display:flex;gap:8px;">
            <input class="inp" data-img-bind="url" value="${esc(imgBox.url || '')}" placeholder="https://... or upload local file">
            <button type="button" class="btn glass pill" data-act="pick-box-image" style="white-space:nowrap;min-height:46px;padding:0 14px;">📁 ${isEs ? 'Subir' : 'Upload'}</button>
            <input type="file" id="imageBoxFileInput" accept="image/png,image/jpeg,image/webp" hidden>
          </div>
          <div class="note0" style="margin-top:4px;">${isEs ? 'PNG, JPEG o WebP · Máx. 5 MB' : 'PNG, JPEG or WebP · Max 5 MB'}</div>
        </div>
        <div class="fld" style="flex:1 1 240px;">
          ${lab(isEs ? 'UBICACIÓN EN EL ARTÍCULO' : 'PLACEMENT IN ARTICLE')}
          <select class="inp" data-img-bind="placement">
            ${placementOptions.map(([val, label]) => `<option value="${val}"${imgBox.placement === val ? ' selected' : ''}>${label}</option>`).join('')}
          </select>
        </div>
      </div>
      <div class="fld" style="margin-top:8px;">
        ${lab(isEs ? 'EPÍGRAFE / TEXTO DE LA IMAGEN' : 'IMAGE CAPTION')}
        <input class="inp" data-img-bind="caption" value="${esc(imgBox.caption || '')}" placeholder="${isEs ? 'Leyenda opcional bajo la imagen' : 'Optional caption below the image'}">
      </div>
      <div id="imageBoxPreviewContainer">
        ${hasImg ? `
          <div class="image-box-preview">
            <img src="${esc(imgBox.url)}" alt="" onerror="this.src='';">
            <button type="button" class="x glass pill remove-img-box-btn" data-act="clear-image-box" aria-label="Remove image">×</button>
          </div>
        ` : ''}
      </div>
    </div>
  `;
}

function updateImageBoxPreview() {
  const container = $('#imageBoxPreviewContainer');
  const clearBtn = $('.image-box-clear-btn');
  const url = (draft.imageBox?.url || '').trim();
  if (clearBtn) {
    clearBtn.style.display = url ? '' : 'none';
  }
  if (!container) return;
  if (url) {
    container.innerHTML = `
      <div class="image-box-preview">
        <img src="${esc(url)}" alt="" onerror="this.src='';">
        <button type="button" class="x glass pill remove-img-box-btn" data-act="clear-image-box" aria-label="Remove image">×</button>
      </div>
    `;
  } else {
    container.innerHTML = '';
  }
}

// Small picture next to each player in the list, or a mark when it has none / its file is missing.
function picMark(p) {
  const src = p._preview || p.photo;
  const none = tr('No picture', 'Sin imagen');
  if (!src) return `<span class="pic none" title="${none}" aria-label="${none}">–</span>`;
  const missing = tr('Picture file missing', 'Falta el archivo de imagen');
  return `<span class="pic"><img src="${esc(src)}" alt="" loading="lazy" onerror="this.parentNode.classList.add('missing');this.parentNode.title='${missing}';this.parentNode.setAttribute('aria-label','${missing}');this.parentNode.textContent='!'"></span>`;
}

function renderSide() {
  const ps = draft.players;
  const item = (ok, t, s) => `<div class="ci${ok ? ' done' : ''}"><i></i><span>${t}</span><small>${s}</small></div>`;
  const isEs = (window.i18n && window.i18n.getLang && window.i18n.getLang() === 'es');
  const okD = draft.title.trim() && draft.period.start && draft.period.end;
  const okP = ps.length > 0 && ps.every(p => p.tag && p.tag.trim());
  const pics = ps.filter(p => p.photo || p._preview).length;
  const mainsCount = ps.filter(p => Array.isArray(p.mains) && p.mains.length > 0).length;
  const isAdminCreation = isAdmin && requestedMode === 'admin';
  const checkPlayersText = isEs
    ? (ps.length === 1 ? 'Puesto y tag para 1 jugador' : `Puesto y tag para los ${ps.length} jugadores`)
    : (ps.length === 1 ? 'Placement and tag for 1 player' : `Placement and tag for all ${ps.length} players`);
  const checkDetailsText = isEs ? 'Nombre, juego y periodo' : 'Name, game and period';
  const checkPicsText = isAdminCreation
    ? (isEs ? 'Imágenes (opcional)' : 'Pictures (optional)')
    : (isEs ? 'Personajes principales' : 'Mains');
  const doneText = isEs ? 'LISTO' : 'DONE';
  const missingText = isEs ? 'FALTANTE' : 'MISSING';
  const picsSub = isAdminCreation
    ? `${pics} ${isEs ? 'DE' : 'OF'} ${ps.length}`
    : `${mainsCount} ${isEs ? 'DE' : 'OF'} ${ps.length}`;

  $('#side').innerHTML = `<div class="plist glass"><div class="hd"><b>${isEs ? 'Jugadores' : 'Players'}</b><span class="mono muted sm0">${ps.length}</span></div>` +
    ps.map((p, i) => `${isHM(p) && i === firstHMIndex() ? `<div class="hm-divider mono">${isEs ? 'Menciones honoríficas' : 'Honorable mentions'}</div>` : ''}<button type="button" class="prow${i === sel ? ' on' : ''}${isHM(p) ? ' is-hm' : ''}" draggable="true" data-act="sel" data-i="${i}"><span class="h">⋮⋮</span>${isAdminCreation ? picMark(p) : ''}<span class="n ${placementClass(i)}"${isHM(p) ? ` title="${isEs ? 'Mención honorífica' : 'Honorable mention'}"` : ''}>${placementLabel(i)}</span><span class="t">${esc(p.tag || (isEs ? 'Nuevo jugador' : 'New player'))}</span><span class="k">${kind(p)}</span></button>`).join('') +
    `<button type="button" class="btn glass pill addp" data-act="add-player">${isEs ? '+ Agregar jugador' : '+ Add player'}</button>
     <div class="note">${isEs ? 'Arrastra para reordenar. Los puestos siguen el orden; las menciones honoríficas van al final.' : 'Drag to reorder. Placements follow the order; honorable mentions stay at the end.'} <button type="button" class="add" style="padding:0" data-act="sort">${isEs ? 'Ordenar por puntos' : 'Sort by points'}</button></div></div>
    <div class="check glass"><b>${isEs ? 'Antes de publicar' : 'Checklist'}</b>${item(okD, checkDetailsText, okD ? doneText : missingText)}${item(okP, checkPlayersText, okP ? doneText : missingText)}${item(true, checkPicsText, picsSub)}</div>`;
}

function renderEditor() {
  const isEs = (window.i18n && window.i18n.getLang && window.i18n.getLang() === 'es');
  if (!draft.players || !draft.players.length) {
    $('#editor').innerHTML = `<div class="panel glass empty-state" style="padding:36px; text-align:center;">
      <h3>${isEs ? 'No hay jugadores en este ranking' : 'No players in this ranking'}</h3>
      <p class="muted" style="margin:12px 0 20px;">${isEs ? 'Haz clic en "+ Agregar jugador" para seleccionar jugadores del directorio.' : 'Click "+ Add player" to select players from the directory.'}</p>
      <button type="button" class="btn glass pill" data-act="add-player">${isEs ? '+ Agregar jugador' : '+ Add player'}</button>
    </div>`;
    return;
  }
  const p = draft.players[sel] || draft.players[0];
  const hm = isHM(p);
  const n = placementLabel(sel), nCls = placementClass(sel), k = kind(p);
  const isAdminCreation = isAdmin && requestedMode === 'admin';
  const gslug = draft?.game?.slug || 'ultimate';
  const picSrc = getPlayerPictureSrc(p);
  const genericFallback = `assets/renders/${gslug}/portraits/other.webp`;
  const portraitFallback = p._resolvedPortrait || (p.mains && p.mains.length ? charPortraitPath(gslug, p.mains[0]) : genericFallback);
  const pic = picSrc ? `<img src="${esc(picSrc)}" data-portrait="${esc(portraitFallback)}" data-generic="${esc(genericFallback)}" alt="" onerror="if(!this.dataset.triedPortrait && this.dataset.portrait && this.src !== this.dataset.portrait){this.dataset.triedPortrait='1';this.src=this.dataset.portrait;}else if(!this.dataset.triedGeneric && this.src !== this.dataset.generic){this.dataset.triedGeneric='1';this.src=this.dataset.generic;}else{this.remove();}">` : '';
  const sec = (key, title, body) => { const on = p[key] !== undefined;
    return `<div class="sec glass" data-sec="${key}"><div class="sh"><b>${title}</b><span class="sp"></span><button type="button" class="tog${on ? ' on' : ''}" role="switch" aria-checked="${on}" aria-label="${title}" data-act="toggle" data-k="${key}"></button></div>${on ? body : ''}</div>`; };
  const seg = (i, cur) => `<span class="seg glass pill">${[['tournament', 'Tournament'], ['times', 'Times']].map(([v, l]) => `<button type="button" class="${cur === v ? 'on' : ''}" data-act="fmt" data-i="${i}" data-v="${v}">${l}</button>`).join('')}</span>`;
  const rm = (act, i, what) => `<button type="button" class="x glass pill" data-act="${act}" data-i="${i}" aria-label="Remove ${what}">×</button>`;
  const cell = (cls, label, row, i, f, val, extra = '') => `<div class="${cls}">${lab2(label)}<input class="inp" data-row="${row}" data-i="${i}" data-f="${f}" value="${esc(val ?? '')}" ${extra}></div>`;

  const oppCell = (i, val) => `<div class="g">${lab2(isEs ? 'RIVAL' : 'OPPONENT')}<div style="display:flex;gap:6px;"><input class="inp" data-row="notableWins" data-i="${i}" data-f="opponent" value="${esc(val ?? '')}"><button type="button" class="btn glass pill" data-act="pick-opponent" data-i="${i}" style="min-height:46px;padding:0 14px;white-space:nowrap;font-size:13px;" title="${isEs ? 'Seleccionar rival del directorio' : 'Select opponent from directory'}">🔍</button></div></div>`;
  const wins = (p.notableWins || []).map((w, i) => { const t = w.times !== undefined;
    return `<div class="rowf rowf-sortable" draggable="true" data-sort-section="notableWins" data-i="${i}"><span class="drag-handle" title="${isEs ? 'Arrastrar para reordenar' : 'Drag to reorder'}">⋮⋮</span>${oppCell(i, w.opponent)}<div>${lab2(isEs ? 'FORMATO' : 'FORMAT')}${seg(i, t ? 'times' : 'tournament')}</div>${t ? cell('g', isEs ? 'VECES' : 'TIMES', 'notableWins', i, 'times', w.times) : cell('g', isEs ? 'TORNEO' : 'TOURNAMENT', 'notableWins', i, 'tournament', w.tournament)}${rm('rm-win', i, 'win')}</div>`; }).join('');
  const results = (p.notableResults || []).map((r, i) =>
    `<div class="rowf rowf-sortable" draggable="true" data-sort-section="notableResults" data-i="${i}"><span class="drag-handle" title="${isEs ? 'Arrastrar para reordenar' : 'Drag to reorder'}">⋮⋮</span><div style="flex:0 0 100px">${lab2('PLACEMENT')}<input class="inp" data-row="notableResults" data-i="${i}" data-f="placement" value="${r.placement ?? ''}"></div>${cell('g', isEs ? 'TORNEO' : 'TOURNAMENT', 'notableResults', i, 'event', r.event)}<div style="flex:0 0 120px">${lab2('ENTRANTS')}<input class="inp" data-row="notableResults" data-i="${i}" data-f="entrants" value="${r.entrants ?? ''}"></div>${rm('rm-res', i, 'result')}</div>`).join('');
  const mains = `<div class="chips">${(p.mains || []).map((m, i) => `<span class="glass pill mchip mchip-sortable" draggable="true" data-sort-section="mains" data-i="${i}" title="${isEs ? 'Arrastrar para reordenar' : 'Drag to reorder'}">${stock(m)}${esc(m)}<button type="button" class="x glass pill" data-act="rm-main" data-i="${i}" aria-label="Remove ${esc(m)}">×</button></span>`).join('')}</div>
    <div class="rowf"><div class="g mains-input-wrap" style="width:100%"><input class="inp" id="newMain" autocomplete="off" placeholder="${isEs ? 'Buscar personaje para agregar...' : 'Search character to add...'}"><div id="mainsDropdown" class="mains-dropdown" hidden></div></div></div><div class="note0">${isEs ? 'Selecciona un personaje de la lista para agregarlo como principal. Arrastra los personajes para cambiar el orden; el primero es el principal.' : 'Select a character from the list to add as main. Drag characters to change the order; the first one is the main.'}</div>`;

  $('#editor').innerHTML = `<div class="ed-head"><div class="l"><span class="big ${nCls}">${n}</span><span class="nm">${esc(p.tag || 'New player')}</span></div>
      <div class="l" style="align-items:center"><span class="kind" id="kindPill">${k} ENTRY</span><button type="button" class="add" data-act="remove-player">${isEs ? 'Eliminar jugador' : 'Remove player'}</button></div></div>
    <div class="why" id="why">${getWhy()[k]}</div>
    <div class="req"><div class="dzw"><div class="dz">${pic}</div>
        ${isAdminCreation ? `<button type="button" class="btn glass pill" data-act="pick-photo">${isEs ? 'Cambiar imagen' : 'Replace picture'}</button><input type="file" id="photoFile" accept="image/png,image/jpeg,image/webp" hidden><div class="note0" style="text-align:center">JPG, PNG or WebP</div>` : `<div class="note0" style="text-align:center">${isEs ? 'Retrato del personaje más jugado' : 'Most played character portrait'}</div>`}</div>
      <div class="reqf"><div class="fld" style="flex:0 0 100px">${lab(isEs ? 'PUESTO' : 'PLACEMENT')}<input class="inp inp-req ro ${nCls}" value="${n}" readonly aria-readonly="true"${hm ? ` aria-label="${isEs ? 'Mención honorífica' : 'Honorable mention'}"` : ''}></div>
        <div class="fld" style="flex:2 1 240px">${lab(isEs ? 'TAG' : 'TAG')}<input class="inp inp-req" data-pbind="tag" value="${esc(p.tag)}" placeholder="Gamertag"></div>
        <div class="frow" style="flex:1 1 100%; gap:16px;">
          <div class="fld" style="flex:1 1 180px">${lab(isEs ? 'SPONSOR' : 'SPONSOR')}<input class="inp" data-pbind="sponsor" value="${esc(p.sponsor ?? '')}" placeholder="e.g. CLG"></div>
          <div class="fld" style="flex:1 1 180px">${lab(isEs ? 'NOMBRE REAL' : 'REAL NAME')}<input class="inp" data-pbind="realName" value="${esc(p.realName ?? '')}" placeholder="${isEs ? '[Nombre real]' : '[Real name]'}"></div>
          <div class="fld" style="flex:1 1 180px">${lab(isEs ? 'PUNTOS' : 'POINTS')}<input class="inp mono" data-pbind="points" inputmode="decimal" value="${p.points == null ? '' : p.points}" placeholder="e.g. 1,420"></div>
        </div>
        <div class="hm-field"><span class="hm-field-copy"><b>${isEs ? 'Mención honorífica (HM)' : 'Honorable mention (HM)'}</b><small class="muted">${isEs ? 'Aparece en el artículo sin puesto y recibe una insignia HM en su perfil.' : 'Listed in the article without a placement, and gets an HM badge on their profile.'}</small></span><button type="button" class="tog${hm ? ' on' : ''}" role="switch" aria-checked="${hm}" aria-label="${isEs ? 'Mención honorífica' : 'Honorable mention'}" data-act="toggle-hm"></button></div>
        <div class="hint">${hm
          ? (isEs ? 'Las menciones honoríficas se muestran después de los jugadores rankeados.' : 'Honorable mentions are shown after the ranked players.')
          : (isEs ? 'El puesto está determinado por la posición en la lista.' : 'Placement is set by the player’s position in the list.')}</div></div></div>
    ${sec('mains', isEs ? 'Personajes principales' : 'Mains', mains)}
    ${sec('notableWins', 'Notable wins', wins + '<button type="button" class="add" data-act="add-win">+ Add notable win</button>')}
    ${sec('notableResults', 'Notable results', results + '<button type="button" class="add" data-act="add-res">+ Add notable result</button>')}
    ${sec('text', isEs ? 'Descripción del jugador' : 'Player Description', `<textarea class="inp" data-pbind="text" style="min-height:128px">${esc(p.text ?? '')}</textarea><div class="cnt" id="textCount">${(p.text || '').length} ${isEs ? 'caracteres' : 'characters'}</div>`)}`;
}

function onInput(e) {
  const t = e.target, d = t.dataset || {};
  if (t.id === 'playerSearchInput') {
    playerModalQuery = t.value;
    renderPlayerModalList();
    return;
  }
  if (t.id === 'cropZoomSlider') return; // handled by js/photo-crop.js
  if (d.bind) {
    const k = d.bind, v = t.value;
    if (k === 'game') {
      const g = games.find(x => x.id === v);
      if (g) draft.game = { id: g.id, name: g.name, slug: g.slug };
      if (draft.players) {
        draft.players.forEach(p => {
          p._resolvedPortrait = resolvePlayerPortrait(p);
        });
      }
      renderEditor();
    } else if (k === 'year') {
      const yr = v.trim();
      if (/^\d{4}$/.test(yr)) {
        draft.period.start = `${yr}-01-01`;
        draft.period.end = `${yr}-12-31`;
      }
    } else if (k === 'start' || k === 'end') {
      draft.period[k] = v;
    } else {
      draft[k] = v;
    }
    if (k === 'intro') $('#introCount').textContent = `${v.length} ${window.i18n.plural(v.length, 'character', 'characters')}`;
  } else if (d.imgBind) {
    draft.imageBox = draft.imageBox || { url: '', placement: 'after_intro', caption: '' };
    draft.imageBox[d.imgBind] = t.value;
    dirty = true;
    renderSub();
    if (d.imgBind === 'url') {
      updateImageBoxPreview();
    }
    return;
  } else if (d.pbind) {
    const p = draft.players[sel];
    p[d.pbind] = d.pbind === 'points' ? parseDecimal(t.value) : t.value;
    if (d.pbind === 'points') {
      if (draft.players) {
        draft.players.forEach(pl => {
          if (pl.notableWins) sortNotableWins(pl.notableWins, draft.players);
        });
      }
    }
    if (d.pbind === 'text') $('#textCount').textContent = `${t.value.length} ${window.i18n.plural(t.value.length, 'character', 'characters')}`;
    if (d.pbind === 'tag') {
      $('.nm').textContent = t.value || 'New player';
      if (draft.players) {
        draft.players.forEach(pl => {
          if (pl.notableWins) sortNotableWins(pl.notableWins, draft.players);
        });
      }
    }
  } else if (d.row) {
    const r = draft.players[sel][d.row][+d.i];
    r[d.f] = ['times', 'placement', 'entrants'].includes(d.f) ? nums(t.value) : t.value;
    if (d.row === 'notableResults') {
      sortNotableResults(draft.players[sel].notableResults);
    } else if (d.row === 'notableWins') {
      sortNotableWins(draft.players[sel].notableWins, draft.players);
    }
  } else return;
  dirty = true; refresh();
}

function onClick(e) {
  const b = e.target.closest && e.target.closest('[data-act]');
  if (!b) return;
  const p = draft.players[sel], a = b.dataset.act, i = +b.dataset.i;
  switch (a) {
    case 'sel': sel = i; renderAll(); return;
    case 'pick-photo': $('#photoFile').click(); return;
    case 'preview': doPreview(); return;
    case 'import': triggerImport(); return;
    case 'export': doExport(); return;
    case 'share': doShare(); return;
    case 'export-image': doExportImage(); return;
    case 'publish': doPublish(); return;
    case 'pick-box-image': {
      const fi = $('#imageBoxFileInput');
      if (fi) fi.click();
      return;
    }
    case 'clear-image-box': {
      draft.imageBox = null;
      dirty = true;
      renderDetails();
      refresh();
      return;
    }
    case 'pop-snapshot': populateFromSnapshot(b.dataset.n); return;
    case 'add-player': openPlayerModal('ranking'); return;
    case 'pick-opponent': openPlayerModal({ type: 'opponent', index: i }); return;
    case 'choose-player': addPlayerFromDirectory(b.dataset.playerId); return;
    case 'choose-event': selectEventForNotableResult(+b.dataset.idx); return;
    case 'choose-win': selectWinOpponent(+b.dataset.idx); return;
    case 'remove-player':
      if (draft.players.length > 0) {
        draft.players.splice(sel, 1);
        sel = Math.max(0, sel - 1);
        renderAll();
      }
      break;
    case 'sort': {
      const cur = p;
      draft.players.sort((x, y) => {
        const py = (y.points !== null && y.points !== undefined && !Number.isNaN(Number(y.points))) ? Number(y.points) : -Infinity;
        const px = (x.points !== null && x.points !== undefined && !Number.isNaN(Number(x.points))) ? Number(x.points) : -Infinity;
        return py - px;
      });
      sel = cur ? draft.players.indexOf(cur) : 0;
      if (sel < 0) sel = 0;
      normalizePlayerOrder();
      renderAll();
      break;
    }
    case 'status':
      draft.status = b.dataset.v;
      if (draft.status === 'yearly') {
        const yr = (draft.period.start || '').slice(0, 4) || new Date().getFullYear().toString();
        draft.period.start = `${yr}-01-01`;
        draft.period.end = `${yr}-12-31`;
      }
      renderDetails();
      break;
    case 'toggle-hm': {
      if (!p) return;
      if (isHM(p)) {
        delete p.hm;
        // Back into the ranking, as the last ranked player.
        draft.players.splice(sel, 1);
        const at = firstHMIndex();
        draft.players.splice(at, 0, p);
        sel = at;
      } else {
        p.hm = true;
        normalizePlayerOrder();
      }
      dirty = true;
      renderAll();
      return;
    }
    case 'toggle': { const k = b.dataset.k; if (p[k] === undefined) p[k] = structuredClone(OPT[k]); else delete p[k]; renderEditor(); break; }
    case 'add-main': { const v = $('#newMain').value.trim(); if (v) { p.mains.push(v); renderEditor(); $('#newMain').focus(); } break; }
    case 'rm-main':
      p.mains.splice(i, 1);
      p._resolvedPortrait = resolvePlayerPortrait(p);
      renderEditor();
      break;
    case 'fmt': { const w = p.notableWins[i]; if (b.dataset.v === 'times') { w.times = w.times ?? 2; delete w.tournament; } else { w.tournament = w.tournament ?? ''; delete w.times; } renderEditor(); break; }
    case 'add-win': e.preventDefault(); openWinModalForCurrentPlayer(); return;
    case 'rm-win': p.notableWins.splice(i, 1); renderEditor(); break;
    case 'add-res': e.preventDefault(); openEventModalForCurrentPlayer(); return;
    case 'rm-res':
      e.preventDefault();
      p.notableResults.splice(i, 1);
      preserveScroll(() => renderEditor());
      break;
  }
  dirty = true; refresh();
}

async function handleImageBoxUpload(file) {
  if (!file) return;
  const isEs = (window.i18n && window.i18n.getLang && window.i18n.getLang() === 'es');

  const MAX_FILE_SIZE = 5 * 1024 * 1024;
  if (file.size > MAX_FILE_SIZE) {
    notify(isEs ? 'El archivo es demasiado grande. El límite de tamaño es de 5 MB.' : 'File is too large. Maximum file size is 5 MB.', 'error');
    return;
  }

  // Convert to dataUrl or upload if admin
  try {
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error('Failed to read image file.'));
      reader.readAsDataURL(file);
    });

    draft.imageBox = draft.imageBox || { url: '', placement: 'after_intro', caption: '' };

    if (isAdmin && requestedMode === 'admin') {
      try {
        const res = await fetch('/api/admin/ranking-photo', {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            'X-Admin-Request': '1',
            'X-CSRF-Token': adminCsrfToken
          },
          body: JSON.stringify({
            playerId: 'box_image',
            data: dataUrl
          })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Upload failed');
        draft.imageBox.url = data.path;
        sessionUploads.push(data.path);
      } catch (e) {
        draft.imageBox.url = dataUrl;
      }
    } else {
      draft.imageBox.url = dataUrl;
    }

    dirty = true;
    renderDetails();
    refresh();
  } catch (err) {
    notify(isEs ? `Error al cargar la imagen: ${err.message}` : `Could not upload image: ${err.message}`, 'error');
  }
}

async function handlePhotoUpload(file) {
  if (!file) return;
  const p = draft.players[sel];
  if (!p) return;

  // Local object URL for instant preview feedback
  p._preview = URL.createObjectURL(file);
  p._selectedPhotoFile = file;
  dirty = true;
  renderEditor();
  refresh();

  // If in admin mode, upload to backend ranking-photo endpoint immediately
  if (isAdmin && requestedMode === 'admin') {
    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error('Failed to read photo file.'));
        reader.readAsDataURL(file);
      });

      const res = await fetch('/api/admin/ranking-photo', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'X-Admin-Request': '1',
          'X-CSRF-Token': adminCsrfToken
        },
        body: JSON.stringify({
          playerId: p.playerId || '',
          data: dataUrl
        })
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Photo upload failed');
      p.photo = data.path;
      sessionUploads.push(data.path);
      delete p._selectedPhotoFile;
      dirty = true;
      renderEditor();
      refresh();
    } catch (err) {
      delete p._selectedPhotoFile;
      notify(tr(`Could not upload the picture: ${err.message}`, `No se pudo subir la imagen: ${err.message}`), 'error');
      renderEditor();
      refresh();
    }
  }
}

function onChange(e) {
  if (e.target.id === 'photoFile' && e.target.files[0]) {
    window.PhotoCrop.open(e.target.files[0], handlePhotoUpload);
    e.target.value = '';
  }
  if (e.target.id === 'imageBoxFileInput' && e.target.files[0]) {
    handleImageBoxUpload(e.target.files[0]);
    e.target.value = '';
  }
  if (e.target.id === 'importFileInput' && e.target.files[0]) {
    handleImportFile(e.target.files[0]);
    e.target.value = '';
  }
  if (e.target.dataset && e.target.dataset.row === 'notableWins' && e.target.dataset.f === 'opponent') {
    updateNotableWinStats(+e.target.dataset.i, e.target.value.trim());
  }
  if (e.target.dataset && e.target.dataset.imgBind) {
    draft.imageBox = draft.imageBox || { url: '', placement: 'after_intro', caption: '' };
    draft.imageBox[e.target.dataset.imgBind] = e.target.value;
    dirty = true;
    renderSub();
    if (e.target.dataset.imgBind === 'url') {
      updateImageBoxPreview();
    }
  }
}

function constructRankingJson() {
  const list = (a, ok) => (a || []).filter(ok);
  const out = {
    schemaVersion: 1,
    id: rowId(),
    title: draft.title.trim() || 'Custom Ranking',
    game: { ...draft.game },
    period: { ...draft.period },
    status: draft.status || 'yearly'
  };
  if (draft.publishedBy && draft.publishedBy.trim()) out.publishedBy = draft.publishedBy.trim();
  if (draft.createdBy && draft.createdBy.trim()) out.createdBy = draft.createdBy.trim().slice(0, 80);
  if (draft.intro && draft.intro.trim()) out.intro = draft.intro.trim();
  if (draft.imageBox && draft.imageBox.url && draft.imageBox.url.trim()) {
    out.imageBox = {
      url: draft.imageBox.url.trim(),
      placement: ['beginning', 'after_intro', 'end'].includes(draft.imageBox.placement) ? draft.imageBox.placement : 'after_intro',
      caption: (draft.imageBox.caption || '').trim().slice(0, 300)
    };
  }

  const buildEntry = (p, placement) => {
    const o = placement ? { placement, tag: (p.tag || '').trim() } : { tag: (p.tag || '').trim() };
    if (p.playerId) o.playerId = String(p.playerId).trim();
    if (p.sponsor && p.sponsor.trim()) o.sponsor = p.sponsor.trim();
    if (p.points !== null && p.points !== undefined && !Number.isNaN(Number(p.points))) {
      o.points = Number(p.points);
    }
    if (p.photo && !p.photo.startsWith('blob:')) o.photo = p.photo;
    if (p.realName && p.realName.trim()) o.realName = p.realName.trim();
    if (has(p.mains)) o.mains = [...p.mains];
    if (p.text && p.text.trim()) o.text = p.text.trim();
    const w = list(p.notableWins, x => x.opponent && x.opponent.trim());
    if (w.length) {
      o.notableWins = w.map(x => x.times !== undefined && x.times !== null
        ? { opponent: x.opponent.trim(), times: Number(x.times) }
        : { opponent: x.opponent.trim(), tournament: (x.tournament || '').trim() });
    }
    const r = list(p.notableResults, x => x.event && x.event.trim());
    if (r.length) {
      o.notableResults = r.map(x => ({
        placement: x.placement !== null && x.placement !== undefined ? Number(x.placement) : null,
        event: x.event.trim(),
        entrants: x.entrants !== null && x.entrants !== undefined ? Number(x.entrants) : null
      }));
    }
    return o;
  };
  const all = draft.players || [];
  out.players = all.filter(p => !isHM(p)).map((p, i) => buildEntry(p, i + 1));
  const mentions = all.filter(isHM).map(p => buildEntry(p, null));
  if (mentions.length) out.honorableMentions = mentions;
  return out;
}

function getDescriptiveFilename() {
  const titlePart = slug(draft.title || 'power-ranking');
  const gamePart = draft.game?.slug || 'ranking';
  let yearPart = '';
  if (draft.period?.start) {
    yearPart = '-' + draft.period.start.split('-')[0];
  }
  return `${titlePart || gamePart}${yearPart}.json`;
}

function doExport() {
  const out = constructRankingJson();
  const blob = new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = getDescriptiveFilename();
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function triggerImport() {
  if (dirty) {
    const ok = await askDialog({
      title: tr('Replace your current ranking?', '¿Reemplazar tu ranking actual?'),
      html: `<p>${esc(tr('You have unpublished changes. Importing a file replaces everything in the creator.', 'Tienes cambios sin publicar. Importar un archivo reemplaza todo lo que hay en el creador.'))}</p>`,
      okLabel: tr('Import anyway', 'Importar igual'),
      danger: true,
    });
    if (!ok) return;
  }
  $('#importFileInput').click();
}

function validateAndSanitizeImport(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('Invalid file format: ranking file must contain a JSON object.');
  }

  if (Object.prototype.hasOwnProperty.call(data, '__proto__') || Object.prototype.hasOwnProperty.call(data, 'constructor')) {
    throw new Error('Security violation: malformed object properties detected.');
  }

  if (data.schemaVersion !== undefined && data.schemaVersion !== 1) {
    throw new Error(`Unsupported schema version (${data.schemaVersion}). Only version 1 is supported.`);
  }

  const sanitized = {
    id: typeof data.id === 'string' ? data.id.slice(0, 100) : '',
    title: typeof data.title === 'string' ? data.title.slice(0, 150) : '',
    game: { id: 'r2', name: 'Rivals 2', slug: 'rivals-2' },
    period: { start: '', end: '' },
    status: (data.status === 'seasonal' || data.status === 'final') ? 'seasonal' : 'yearly',
    publishedBy: (isAdmin && requestedMode === 'admin' && typeof data.publishedBy === 'string') ? data.publishedBy.slice(0, 100).trim() : '',
    createdBy: typeof data.createdBy === 'string' ? data.createdBy.slice(0, 80).trim() : '',
    intro: typeof data.intro === 'string' ? data.intro.slice(0, 2000) : '',
    imageBox: null,
    players: []
  };

  if (data.imageBox && typeof data.imageBox === 'object' && typeof data.imageBox.url === 'string' && data.imageBox.url.trim()) {
    sanitized.imageBox = {
      url: data.imageBox.url.trim(),
      placement: ['beginning', 'after_intro', 'end'].includes(data.imageBox.placement) ? data.imageBox.placement : 'after_intro',
      caption: typeof data.imageBox.caption === 'string' ? data.imageBox.caption.slice(0, 300) : ''
    };
  }

  if (data.game && typeof data.game === 'object') {
    const matched = games.find(g => g.id === data.game.id || g.slug === data.game.slug || g.name === data.game.name);
    if (matched) {
      sanitized.game = { id: matched.id, name: matched.name, slug: matched.slug };
    }
  }

  if (data.period && typeof data.period === 'object') {
    if (typeof data.period.start === 'string') sanitized.period.start = data.period.start.slice(0, 20);
    if (typeof data.period.end === 'string') sanitized.period.end = data.period.end.slice(0, 20);
  }

  if (!Array.isArray(data.players)) {
    throw new Error('Missing or invalid "players" array in ranking data.');
  }
  if (data.players.length > 200) {
    throw new Error('Ranking contains too many players (maximum 200).');
  }

  const missingProfiles = [];
  const knownProfileIds = new Set(allProfiles.map(p => String(p.playerId)));

  const importedMentions = Array.isArray(data.honorableMentions) ? data.honorableMentions.slice(0, 200) : [];
  const importRows = [
    ...data.players.map(p => ({ p, hm: false })),
    ...importedMentions.map(p => ({ p, hm: true }))
  ];
  importRows.forEach(({ p, hm }, idx) => {
    if (!p || typeof p !== 'object' || Array.isArray(p)) return;
    const tag = typeof p.tag === 'string' ? p.tag.slice(0, 80) : `Player ${idx + 1}`;
    const pid = (p.playerId !== undefined && p.playerId !== null) ? String(p.playerId).trim() : '';

    if (pid && !knownProfileIds.has(pid)) {
      missingProfiles.push(`${tag} (ID: ${pid})`);
    }

    const playerObj = {
      placement: hm ? undefined : idx + 1,
      hm: hm || undefined,
      tag,
      playerId: pid || undefined,
      sponsor: typeof p.sponsor === 'string' ? p.sponsor.slice(0, 50).trim() : undefined,
      points: (p.points !== null && p.points !== undefined && !Number.isNaN(Number(p.points))) ? Number(p.points) : null,
      photo: (typeof p.photo === 'string' && (p.photo.startsWith('assets/players/') || p.photo.startsWith('https://'))) ? p.photo.slice(0, 240) : undefined,
      realName: typeof p.realName === 'string' ? p.realName.slice(0, 100) : undefined,
      text: typeof p.text === 'string' ? p.text.slice(0, 2000) : undefined,
      mains: Array.isArray(p.mains) ? p.mains.filter(m => typeof m === 'string').map(m => m.slice(0, 50)) : undefined
    };

    if (Array.isArray(p.notableWins)) {
      playerObj.notableWins = p.notableWins.filter(w => w && typeof w === 'object' && typeof w.opponent === 'string').map(w => ({
        opponent: w.opponent.slice(0, 80),
        times: (w.times !== undefined && w.times !== null && !Number.isNaN(Number(w.times))) ? Number(w.times) : undefined,
        tournament: typeof w.tournament === 'string' ? w.tournament.slice(0, 100) : undefined
      }));
      sortNotableWins(playerObj.notableWins, data.players);
    }

    if (Array.isArray(p.notableResults)) {
      playerObj.notableResults = p.notableResults.filter(r => r && typeof r === 'object' && typeof r.event === 'string').map(r => ({
        placement: (r.placement !== null && r.placement !== undefined) ? Number(r.placement) : null,
        event: r.event.slice(0, 120),
        entrants: (r.entrants !== null && r.entrants !== undefined) ? Number(r.entrants) : null
      }));
      sortNotableResults(playerObj.notableResults);
    }

    sanitized.players.push(playerObj);
  });

  return { sanitized, missingProfiles };
}

function handleImportFile(file) {
  if (file.size > 2 * 1024 * 1024) {
    notify(tr('That file is too large (maximum 2 MB).', 'Ese archivo es demasiado grande (máximo 2 MB).'), 'error');
    return;
  }
  const reader = new FileReader();
  reader.onload = e => {
    try {
      const parsed = JSON.parse(e.target.result);
      const { sanitized, missingProfiles } = validateAndSanitizeImport(parsed);
      draft = sanitized;
      sel = 0;
      dirty = false;
      renderDetails();
      renderAll();

      if (missingProfiles.length > 0) {
        askDialog({
          title: tr('Some players were not found', 'Algunos jugadores no se encontraron'),
          html: `<p>${esc(tr(`${missingProfiles.length} player(s) could not be matched to a profile in the directory. Their data was imported, but their profile links may be outdated or missing.`, `${missingProfiles.length} jugador(es) no coinciden con un perfil del directorio. Sus datos se importaron, pero los enlaces a sus perfiles pueden faltar o estar desactualizados.`))}</p><ul class="ask-list">${missingProfiles.slice(0, 8).map(name => `<li>${esc(name)}</li>`).join('')}${missingProfiles.length > 8 ? `<li>${esc(tr(`…and ${missingProfiles.length - 8} more`, `…y ${missingProfiles.length - 8} más`))}</li>` : ''}</ul>`,
          cancelLabel: null,
        });
      }
    } catch (err) {
      notify(tr(`Could not import that file: ${err.message}`, `No se pudo importar ese archivo: ${err.message}`), 'error');
    }
  };
  reader.onerror = () => notify(tr('Could not read the selected file.', 'No se pudo leer el archivo seleccionado.'), 'error');
  reader.readAsText(file);
}

function doPreview() {
  const rankingData = constructRankingJson();
  if (isAdmin && requestedMode === 'admin') {
    rankingData.isOfficial = true;
  }
  sessionStorage.setItem('platfighters_community_preview', JSON.stringify(rankingData));
  window.open('ranking.html?preview=community', '_blank');
}

function encodeCommunityRanking(data) {
  const jsonStr = JSON.stringify(data);
  const base64 = btoa(encodeURIComponent(jsonStr).replace(/%([0-9A-F]{2})/g, (match, p1) => String.fromCharCode('0x' + p1)));
  return base64;
}

function doShare() {
  const rankingData = constructRankingJson();
  const encoded = encodeCommunityRanking(rankingData);

  if (encoded.length > 6000) {
    notify(tr('This ranking has too much information for a link. Use Export to download a file you can share instead.', 'Este ranking tiene demasiada información para un enlace. Usa Exportar para descargar un archivo y compartirlo.'), 'error');
    return;
  }

  const shareUrl = `${window.location.origin}${window.location.pathname.replace('ranking-creator.html', 'ranking.html')}#community=${encoded}`;

  navigator.clipboard.writeText(shareUrl).then(() => {
    notify(tr('Link copied. Anyone who opens it can see your ranking.', 'Enlace copiado. Cualquiera que lo abra puede ver tu ranking.'), 'success');
  }).catch(() => {
    askDialog({
      title: tr('Copy your ranking link', 'Copia el enlace de tu ranking'),
      html: `<input class="inp ask-copy" readonly value="${esc(shareUrl)}" onfocus="this.select()">`,
      cancelLabel: null,
    });
  });
}

async function doExportImage() {
  const rankingData = constructRankingJson();
  if (!rankingData.players || !rankingData.players.length) {
    notify(tr('Add players to your ranking before exporting an image.', 'Agrega jugadores a tu ranking antes de exportar una imagen.'), 'error');
    return;
  }

  // Preserve live previews/custom photos in draft players for export
  if (Array.isArray(draft.players)) {
    rankingData.players.forEach((p, idx) => {
      const draftPlayer = draft.players[idx];
      if (draftPlayer) {
        if (draftPlayer._preview) p._preview = draftPlayer._preview;
        if (draftPlayer._resolvedPortrait) p._resolvedPortrait = draftPlayer._resolvedPortrait;
        if (draftPlayer.photo) p.photo = draftPlayer.photo;
        if (draftPlayer.playerId) p.playerId = draftPlayer.playerId;
      }
    });
  }

  try {
    await exportRankingImage(rankingData, {
      isAdmin: isAdmin && requestedMode === 'admin'
    });
  } catch (err) {
    console.error('Failed to export ranking image:', err);
    notify(tr('Something went wrong while making the ranking image.', 'Algo salió mal al generar la imagen del ranking.'), 'error');
  }
}

const pictureChecks = new Map(); // path -> Promise<boolean>
function pictureExists(path) {
  if (!path || /^(blob:|data:|https?:)/.test(path)) return Promise.resolve(true);
  if (!pictureChecks.has(path)) {
    pictureChecks.set(path, fetch(path, { method: 'HEAD', cache: 'no-store' })
      .then(res => (res.ok || res.status === 405 || res.status === 501) ? (res.ok ? true : fetch(path, { cache: 'no-store' }).then(r => r.ok)) : false)
      .catch(() => true)); // offline or blocked: don't raise a false alarm
  }
  return pictureChecks.get(path);
}

// Problems worth a second look before publishing. `blocking` ones stop the publish.
async function collectPublishChecks() {
  const all = draft.players || [];
  const blocking = [], warnings = [], notes = [];
  const label = p => p.tag && p.tag.trim() ? p.tag.trim() : tr('(no tag)', '(sin tag)');

  if (all.some(p => p._selectedPhotoFile)) {
    blocking.push(tr('A picture is still uploading. Wait a moment and try again.', 'Todavía se está subiendo una imagen. Espera un momento y vuelve a intentar.'));
  }
  const byId = new Map(), byTag = new Map();
  all.forEach(p => {
    if (p.playerId) byId.set(String(p.playerId), [...(byId.get(String(p.playerId)) || []), label(p)]);
    const key = (p.tag || '').trim().toLowerCase();
    if (key) byTag.set(key, [...(byTag.get(key) || []), label(p)]);
  });
  byId.forEach(tags => { if (tags.length > 1) blocking.push(tr(`Same player added twice: ${tags.join(', ')}`, `Mismo jugador agregado dos veces: ${tags.join(', ')}`)); });
  byTag.forEach((tags, key) => {
    const ids = all.filter(p => (p.tag || '').trim().toLowerCase() === key).map(p => p.playerId || '');
    if (tags.length > 1 && new Set(ids).size === ids.length) warnings.push(tr(`Two players share the tag "${tags[0]}"`, `Dos jugadores comparten el tag "${tags[0]}"`));
  });

  const withPicture = all.filter(p => p.photo || p._preview);
  const without = all.filter(p => !(p.photo || p._preview)).map(label);
  const missingFiles = [];
  await Promise.all(withPicture.map(async p => {
    if (!p._preview && !(await pictureExists(p.photo))) missingFiles.push(label(p));
  }));
  const okCount = withPicture.length - missingFiles.length;
  notes.push(tr(`${okCount} of ${all.length} players have a picture.`, `${okCount} de ${all.length} jugadores tienen imagen.`));
  if (without.length) warnings.push(tr(`No picture (the character portrait is shown instead): ${without.join(', ')}`, `Sin imagen (se muestra el retrato del personaje): ${without.join(', ')}`));
  if (missingFiles.length) warnings.push(tr(`Picture file is missing (the character portrait is shown instead): ${missingFiles.join(', ')}`, `Falta el archivo de imagen (se muestra el retrato del personaje): ${missingFiles.join(', ')}`));
  if (draft.imageBox && draft.imageBox.url && !(await pictureExists(draft.imageBox.url))) {
    warnings.push(tr('The image box picture file is missing.', 'Falta el archivo de la imagen destacada.'));
  }
  if (!all.some(isHM)) notes.push(tr('No honorable mentions in this ranking.', 'Este ranking no tiene menciones honoríficas.'));
  return { blocking, warnings, notes };
}

async function doPublish() {
  if (!isAdmin) {
    notify(tr('Publishing needs an administrator session.', 'Publicar requiere una sesión de administrador.'), 'error');
    return;
  }

  const okD = draft.title.trim() && draft.period.start && draft.period.end;
  const okP = draft.players && draft.players.length > 0 && draft.players.every(p => p.tag && p.tag.trim());
  if (!okD || !okP) {
    notify(tr('Fill in the ranking title, the period and a tag for every player before publishing.', 'Completa el título, el periodo y el tag de cada jugador antes de publicar.'), 'error');
    return;
  }

  const btn = $('#publishBtn');
  if (btn) btn.disabled = true;
  let checks;
  try {
    checks = await collectPublishChecks();
  } finally {
    if (btn) btn.disabled = false;
  }
  const list = (items, cls) => items.length ? `<ul class="ask-list ${cls}">${items.map(t => `<li>${esc(t)}</li>`).join('')}</ul>` : '';
  if (checks.blocking.length) {
    await askDialog({
      title: tr('Fix these before publishing', 'Corrige esto antes de publicar'),
      html: list(checks.blocking, 'ask-block'),
      cancelLabel: null,
    });
    return;
  }

  const rankingPayload = constructRankingJson();
  const isEditingExisting = rankingIdParam && draft.id === rankingIdParam;
  const ok = await askDialog({
    title: isEditingExisting
      ? tr(`Publish changes to "${draft.title}"?`, `¿Publicar los cambios de "${draft.title}"?`)
      : tr(`Publish "${draft.title}"?`, `¿Publicar "${draft.title}"?`),
    html: `<p>${esc(isEditingExisting
      ? tr('This updates the official ranking and the public site files.', 'Esto actualiza el ranking oficial y los archivos del sitio público.')
      : tr('This saves it as an official ranking and publishes it on Platfighters.uy.', 'Esto lo guarda como ranking oficial y lo publica en Platfighters.uy.'))}</p>` +
      list(checks.notes, 'ask-notes') + list(checks.warnings, 'ask-warnings'),
    okLabel: checks.warnings.length ? tr('Publish anyway', 'Publicar igual') : tr('Publish', 'Publicar'),
  });
  if (!ok) return;

  if (btn) btn.disabled = true;
  try {
    const url = isEditingExisting
      ? `/api/admin/rankings/${encodeURIComponent(draft.id)}`
      : '/api/admin/rankings';
    const method = isEditingExisting ? 'PUT' : 'POST';
    const payloadText = JSON.stringify(rankingPayload);
    const discardedUploads = [...new Set(sessionUploads)].filter(path => !payloadText.includes(path));

    const res = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        'X-Admin-Request': '1',
        'X-CSRF-Token': adminCsrfToken
      },
      body: JSON.stringify({ ranking: rankingPayload, discardedUploads })
    });

    const result = await res.json();
    if (!res.ok) throw new Error(result.error || 'Publishing failed');

    dirty = false;
    sessionUploads = [];
    clearSavedDraft();
    const removed = Array.isArray(result.removedPictures) ? result.removedPictures.length : 0;
    await askDialog({
      title: tr('Published', 'Publicado'),
      html: `<p>${esc(tr(`"${draft.title}" is published.`, `"${draft.title}" está publicado.`))}</p>` +
        (removed ? `<p class="muted">${esc(tr(`${removed} replaced picture(s) no longer used by any ranking were deleted.`, `Se borraron ${removed} imagen(es) reemplazada(s) que ningún ranking usa.`))}</p>` : ''),
      okLabel: tr('Back to admin', 'Volver al admin'),
      cancelLabel: null,
    });
    window.location.href = 'admin.html';
  } catch (err) {
    notify(tr(`Could not publish the ranking: ${err.message}`, `No se pudo publicar el ranking: ${err.message}`), 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
}

if (window.i18n && window.i18n.onChange) {
  window.i18n.onChange(() => {
    if (draft) {
      renderDetails();
      renderAll();
    }
  });
}
