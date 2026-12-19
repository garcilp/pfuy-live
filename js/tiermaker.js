// Tiermaker for Platfighters.uy
// One board for all games: each game's players are separate entries, so a list can mix games.
// Cards are numbered top to bottom, each tier shows the rank range it covers, and the player
// pool floats at the bottom of the screen while its own spot is scrolled out of view.
(function() {
  'use strict';

  const STORAGE_PREFIX = 'pfuy_tiermaker_';
  const BOARD_KEY = STORAGE_PREFIX + 'all-games';
  const PREFS_KEY = STORAGE_PREFIX + 'prefs';
  const GAMES = ['ultimate', 'melee', 'project-plus', 'rivals-2', 'rivals-of-aether'];
  const GAME_NAMES = {
    'ultimate': 'Super Smash Bros. Ultimate',
    'melee': 'Super Smash Bros. Melee',
    'project-plus': 'Project+',
    'rivals-2': 'Rivals 2',
    'rivals-of-aether': 'Rivals of Aether'
  };
  const SWATCHES = ['#ff4d4d', '#ff9f43', '#feca57', '#1dd1a1', '#54a0ff', '#5f27cd', '#e056fd', '#aeb6c7'];
  const LETTERS = ['S', 'A', 'B', 'C', 'D', 'E', 'F', 'G'];
  const DEFAULT_TIERS = [
    { id: 'tier-s', name: 'S', color: '#ff4d4d', playerIds: [] },
    { id: 'tier-a', name: 'A', color: '#ff9f43', playerIds: [] },
    { id: 'tier-b', name: 'B', color: '#feca57', playerIds: [] },
    { id: 'tier-c', name: 'C', color: '#1dd1a1', playerIds: [] },
    { id: 'tier-d', name: 'D', color: '#54a0ff', playerIds: [] },
    { id: 'tier-f', name: 'F', color: '#5f27cd', playerIds: [] },
  ];
  const PHONE = window.matchMedia('(max-width: 640px)');

  const $ = id => document.getElementById(id);
  const openBtn = $('open-tiermaker-btn');
  const view = $('tiermaker-view');
  const board = $('tm-board');
  const tray = $('tm-unranked-pool');
  const pool = $('tm-pool');
  const poolHome = $('tm-pool-home');
  const gameSelect = $('tm-game-select');
  const phoneGame = $('tm-phone-game');
  const titleInput = $('tm-title-input');
  const searchInput = $('tm-pool-search');
  const sortSelect = $('tm-pool-sort');

  let activeGame = 'ultimate';
  let catalogs = {};          // game -> { players: [...], international: [...] }
  let playersById = new Map(); // "game|id" -> player
  let tiers = [];
  let history = [];
  let tierStateLoaded = false;
  let preservedDirState = null;
  let selected = null;
  let dragged = null;
  let editingTier = null;
  let swatch = null;
  let prefs = { ranks: true, controls: false, intl: false, sort: 'tag', title: '' };

  const t = (key, fallback, params) => {
    const value = window.i18n ? window.i18n.t(key, params) : key;
    if (value && value !== key) return value;
    let text = fallback || key;
    if (params) Object.keys(params).forEach(k => { text = text.replace(new RegExp(`\\{${k}\\}`, 'g'), params[k]); });
    return text;
  };
  const copy = value => JSON.parse(JSON.stringify(value));
  const playerKey = (game, id) => `${game}|${String(id)}`;
  const gameOf = key => String(key).split('|')[0];
  const getPlayer = key => playersById.get(String(key));
  const isOpen = () => view && !view.hidden;

  /* ---------- storage ---------- */

  function loadPrefs() {
    try {
      const saved = JSON.parse(localStorage.getItem(PREFS_KEY) || 'null');
      if (saved && typeof saved === 'object') prefs = { ...prefs, ...saved };
    } catch (e) { /* keep defaults */ }
  }

  function savePrefs() {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch (e) { /* storage off */ }
  }

  function loadState() {
    try {
      const saved = localStorage.getItem(BOARD_KEY) || localStorage.getItem(STORAGE_PREFIX + activeGame);
      const parsed = saved ? JSON.parse(saved) : null;
      if (Array.isArray(parsed) && parsed.length) {
        const seen = new Set();
        tiers = parsed.map((tier, index) => ({
          id: String(tier.id || `tier-${index}`),
          name: String(tier.name || 'TIER').slice(0, 16),
          color: /^#[0-9a-f]{6}$/i.test(tier.color) ? tier.color : SWATCHES[index % SWATCHES.length],
          playerIds: (tier.playerIds || []).map(pid => {
            const key = String(pid).includes('|') ? String(pid) : playerKey(activeGame, pid);
            if (!playersById.has(key) || seen.has(key)) return null;
            seen.add(key);
            return key;
          }).filter(Boolean)
        }));
        return;
      }
    } catch (e) {
      console.warn('Failed to load tiermaker state:', e);
    }
    tiers = copy(DEFAULT_TIERS);
  }

  function saveState() {
    try { localStorage.setItem(BOARD_KEY, JSON.stringify(tiers)); } catch (e) { console.warn('Failed to save tiermaker state:', e); }
  }

  function change(action) {
    const before = JSON.stringify(tiers);
    action();
    if (JSON.stringify(tiers) === before) { render(); return false; }
    history.push(JSON.parse(before));
    if (history.length > 60) history.shift();
    saveState();
    render();
    return true;
  }

  /* ---------- opening and closing ---------- */

  function enterTiermakerMode() {
    preservedDirState = {
      search: $('player-search')?.value || '',
      game: $('game-filter')?.value || '',
      scroll: window.scrollY || 0
    };
    document.body.classList.add('tm-open');
    view.hidden = false;
    window.scrollTo(0, 0);
    if (preservedDirState.game && GAMES.includes(preservedDirState.game)) activeGame = preservedDirState.game;
    gameSelect.value = activeGame;
    phoneGame.value = activeGame;
    loadGameData(activeGame);
  }

  function exitTiermakerMode() {
    clearSelection(false);
    closePop();
    view.hidden = true;
    document.body.classList.remove('tm-open', 'tm-tray-floating');
    document.documentElement.style.setProperty('--tm-tray-h', '0px');
    if (preservedDirState) {
      const searchInputEl = $('player-search');
      const gameFilter = $('game-filter');
      if (searchInputEl) searchInputEl.value = preservedDirState.search;
      if (gameFilter) gameFilter.value = preservedDirState.game;
      if (typeof window.render === 'function') window.render();
      else searchInputEl?.dispatchEvent(new Event('input'));
      window.scrollTo(0, preservedDirState.scroll);
    }
  }

  async function fetchCatalog(game) {
    if (catalogs[game]) return catalogs[game];
    try {
      const res = await fetch(`data/tiermaker/${game}.json`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`Could not load tiermaker data for ${game}`);
      catalogs[game] = await res.json();
    } catch (err) {
      console.error(err);
      catalogs[game] = { game_id: game, players: [], international: [] };
    }
    (catalogs[game].players || []).forEach(p => playersById.set(playerKey(game, p.id), { ...p, _game: game, is_international: false }));
    (catalogs[game].international || []).forEach(p => playersById.set(playerKey(game, p.id), { ...p, _game: game, is_international: true }));
    return catalogs[game];
  }

  async function loadGameData(game) {
    await fetchCatalog(game);
    if (!tierStateLoaded) {
      // Saved boards can hold players from every game, so read all catalogues before restoring.
      await Promise.all(GAMES.filter(g => g !== game).map(fetchCatalog));
      loadState();
      tierStateLoaded = true;
    }
    render();
  }

  /* ---------- rendering ---------- */

  function placedSet() {
    const placed = new Set();
    tiers.forEach(tier => tier.playerIds.forEach(id => placed.add(id)));
    return placed;
  }

  function locate(key) {
    return tiers.find(tier => tier.playerIds.includes(key))?.id || 'pool';
  }

  function inkFor(hex) {
    const n = parseInt(hex.slice(1), 16);
    return ((n >> 16) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114) > 145 ? '#14171f' : '#ffffff';
  }

  function eventsText(count) {
    return window.i18n?.countText ? window.i18n.countText(count || 0, 'event', 'events', 'torneo', 'torneos') : `${count || 0} events`;
  }

  function createCard(key, rank) {
    const player = getPlayer(key);
    const game = gameOf(key);
    const card = document.createElement('div');
    card.className = 'tm-card' + (player.is_international ? ' is-intl' : '') + (selected === key ? ' is-selected' : '');
    card.draggable = true;
    card.tabIndex = 0;
    card.setAttribute('role', 'button');
    card.setAttribute('aria-pressed', String(selected === key));
    card.dataset.playerId = key;
    const details = [player.tag, GAME_NAMES[game] || game, eventsText(player.event_count)];
    if (player.is_international) details.push(t('tiermaker.intlShort', 'International'));
    card.title = details.join(' · ');
    card.setAttribute('aria-label', rank ? `${rank}. ${details.join(', ')}` : details.join(', '));

    const img = document.createElement('img');
    img.src = `assets/players/tiermaker/${game}/${player.id}.webp`;
    img.alt = '';
    img.loading = 'lazy';
    img.draggable = false;
    card.appendChild(img);

    if (rank) {
      const badge = document.createElement('span');
      badge.className = 'tm-rank';
      badge.textContent = String(rank).padStart(2, '0');
      card.appendChild(badge);
    }

    const tag = document.createElement('span');
    tag.className = 'tm-tag';
    tag.textContent = player.tag;
    card.appendChild(tag);
    return card;
  }

  function render() {
    if (!view) return;
    renderBoard();
    renderPool();
    renderControls();
    renderSelection();
    scheduleTray();
  }

  function renderBoard() {
    board.replaceChildren();
    board.classList.toggle('tm-hide-ranks', !prefs.ranks);
    board.classList.toggle('tm-show-controls', prefs.controls);
    let rank = 0;
    tiers.forEach((tier, index) => {
      const row = document.createElement('div');
      row.className = 'tm-row';
      row.dataset.tierId = tier.id;

      const label = document.createElement('button');
      label.type = 'button';
      label.className = 'tm-label' + (tier.name.length > 3 ? ' is-long' : '');
      label.dataset.edit = tier.id;
      label.style.background = tier.color;
      label.style.color = inkFor(tier.color);
      label.title = t('tiermaker.editTierHint', 'Edit tier {name}. Drop a player here to rank it first.', { name: tier.name });
      const name = document.createElement('strong');
      name.textContent = tier.name;
      const range = document.createElement('small');
      const start = rank + 1;
      const count = tier.playerIds.length;
      range.textContent = count ? (count > 1 ? `${start}–${rank + count}` : String(start)) : t('tiermaker.empty', 'Empty');
      label.append(name, range);

      const zone = document.createElement('div');
      zone.className = 'tm-zone';
      zone.dataset.zone = tier.id;
      zone.setAttribute('role', 'group');
      zone.setAttribute('aria-label', t('tiermaker.tierGroup', 'Tier {name}', { name: tier.name }));
      tier.playerIds.forEach(key => zone.appendChild(createCard(key, ++rank)));
      if (selected) {
        const place = document.createElement('button');
        place.type = 'button';
        place.className = 'tm-place';
        place.dataset.place = tier.id;
        place.textContent = t('tiermaker.placeHere', 'Place here +');
        zone.appendChild(place);
      } else if (!count) {
        const hint = document.createElement('span');
        hint.className = 'tm-empty';
        hint.textContent = t('tiermaker.dropHere', 'Drop players here');
        zone.appendChild(hint);
      }

      const controls = document.createElement('div');
      controls.className = 'tm-row-controls';
      [['edit', '⚙', 'tiermaker.editTier', 'Edit tier'], ['up', '↑', 'tiermaker.moveUp', 'Move up'], ['down', '↓', 'tiermaker.moveDown', 'Move down']].forEach(([action, symbol, key, fallback]) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = symbol;
        button.setAttribute('aria-label', `${t(key, fallback)}: ${tier.name}`);
        button.title = t(key, fallback);
        if (action === 'edit') button.dataset.edit = tier.id;
        else button.dataset.move = `${action}:${index}`;
        button.disabled = (action === 'up' && index === 0) || (action === 'down' && index === tiers.length - 1);
        controls.appendChild(button);
      });

      row.append(label, zone, controls);
      board.appendChild(row);
    });
  }

  function sortPlayers(list) {
    const sortBy = prefs.sort;
    return [...list].sort((a, b) => {
      if (sortBy === 'events') {
        const diff = (b.event_count || 0) - (a.event_count || 0);
        if (diff) return diff;
      } else if (sortBy === 'recent') {
        const da = a.last_participation || '';
        const db = b.last_participation || '';
        if (da !== db) {
          if (!da) return 1;
          if (!db) return -1;
          return db.localeCompare(da);
        }
      }
      return (a.tag || '').localeCompare(b.tag || '', undefined, { sensitivity: 'base', numeric: true });
    });
  }

  function poolPlayers() {
    const catalog = catalogs[activeGame] || { players: [], international: [] };
    const placed = placedSet();
    const local = (catalog.players || []).map(p => getPlayer(playerKey(activeGame, p.id))).filter(p => p && !placed.has(playerKey(activeGame, p.id)));
    const intl = prefs.intl ? (catalog.international || []).map(p => getPlayer(playerKey(activeGame, p.id))).filter(p => p && !placed.has(playerKey(activeGame, p.id))) : [];
    return { local: sortPlayers(local), intl: sortPlayers(intl) };
  }

  function renderPool() {
    const { local, intl } = poolPlayers();
    const query = searchInput.value.trim().toLowerCase();
    const match = p => !query || (p.tag || '').toLowerCase().includes(query);
    const shownLocal = local.filter(match);
    const shownIntl = intl.filter(match);
    tray.replaceChildren();
    shownLocal.forEach(p => tray.appendChild(createCard(playerKey(activeGame, p.id))));
    if (shownIntl.length) {
      const heading = document.createElement('p');
      heading.className = 'tm-tray-sub';
      heading.textContent = t('tiermaker.intlTitle', 'International Players');
      tray.appendChild(heading);
      shownIntl.forEach(p => tray.appendChild(createCard(playerKey(activeGame, p.id))));
    }
    if (!shownLocal.length && !shownIntl.length) {
      const note = document.createElement('p');
      note.className = 'tm-tray-note';
      note.textContent = (local.length + intl.length) ? t('tiermaker.noMatches', 'No players match') : t('tiermaker.emptyPool', 'All players placed in tiers.');
      tray.appendChild(note);
    }
    $('tm-unranked-count').textContent = String(local.length + intl.length);
  }

  function renderControls() {
    const undoDisabled = !history.length;
    $('tm-undo-btn').disabled = undoDisabled;
    $('tm-phone-undo').disabled = undoDisabled;
    const state = on => on ? t('tiermaker.on', 'On') : t('tiermaker.off', 'Off');
    $('tm-ranks-btn').setAttribute('aria-pressed', String(prefs.ranks));
    $('tm-ranks-btn').textContent = `${t('tiermaker.rankNumbers', 'Rank numbers')}: ${state(prefs.ranks)}`;
    $('tm-controls-btn').setAttribute('aria-pressed', String(prefs.controls));
    $('tm-controls-btn').textContent = `${t('tiermaker.tierControls', 'Tier controls')}: ${state(prefs.controls)}`;
    $('tm-menu-ranks').textContent = prefs.ranks ? t('tiermaker.on', 'On') : t('tiermaker.off', 'Off');
    $('tm-menu-controls').textContent = prefs.controls ? t('tiermaker.on', 'On') : t('tiermaker.off', 'Off');
    $('tm-show-intl').setAttribute('aria-pressed', String(prefs.intl));
    sortSelect.value = prefs.sort;
    if (document.activeElement !== titleInput) titleInput.value = prefs.title || '';
  }

  function renderSelection() {
    const bar = $('tm-selbar');
    if (selected && !getPlayer(selected)) selected = null;
    bar.hidden = !selected;
    document.body.classList.toggle('tm-selecting', !!selected);
    if (!selected) return;
    const player = getPlayer(selected);
    const here = locate(selected);
    $('tm-sel-img').src = `assets/players/tiermaker/${gameOf(selected)}/${player.id}.webp`;
    $('tm-sel-name').textContent = player.tag;
    const dest = $('tm-sel-dest');
    dest.replaceChildren(...tiers.map(tier => new Option(t('tiermaker.tierGroup', 'Tier {name}', { name: tier.name }), tier.id)),
      new Option(t('tiermaker.poolTitle', 'Player pool'), 'pool'));
    dest.value = here === 'pool' ? (tiers[0]?.id || 'pool') : here;
    const ids = here === 'pool' ? [] : tiers.find(tier => tier.id === here).playerIds;
    $('tm-sel-left').disabled = here === 'pool' || ids.indexOf(selected) === 0;
    $('tm-sel-right').disabled = here === 'pool' || ids.indexOf(selected) === ids.length - 1;
    $('tm-sel-unrank').disabled = here === 'pool';
  }

  /* ---------- moving players ---------- */

  function movePlayer(key, destination, beforeKey = null) {
    change(() => {
      tiers.forEach(tier => { tier.playerIds = tier.playerIds.filter(id => id !== key); });
      if (destination === 'pool') return;
      const target = tiers.find(tier => tier.id === destination);
      if (!target) return;
      const index = beforeKey && target.playerIds.includes(beforeKey) ? target.playerIds.indexOf(beforeKey) : target.playerIds.length;
      target.playerIds.splice(index, 0, key);
    });
  }

  function clearSelection(rerender = true) {
    selected = null;
    if (rerender) render();
  }

  function focusCard(key) {
    if (!key) return;
    document.querySelector(`.tm-card[data-player-id="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
  }

  function onCardActivate(key) {
    if (selected && selected !== key) {
      const moving = selected;
      const destination = locate(key);
      selected = null;
      if (destination === 'pool') movePlayer(moving, 'pool');
      else movePlayer(moving, destination, key);
      focusCard(moving);
      return;
    }
    selected = selected === key ? null : key;
    render();
    focusCard(key);
  }

  function handleClick(event) {
    if (!isOpen()) return;
    const card = event.target.closest('.tm-card');
    if (card && view.contains(card)) { onCardActivate(card.dataset.playerId); return; }
    const place = event.target.closest('[data-place]');
    if (place && selected) { const moving = selected; selected = null; movePlayer(moving, place.dataset.place); return; }
    const edit = event.target.closest('[data-edit]');
    if (edit && view.contains(edit)) { openTierSettings(edit.dataset.edit, edit.closest('.tm-row')?.querySelector('.tm-label') || edit); return; }
    const move = event.target.closest('[data-move]');
    if (move) {
      const [direction, raw] = move.dataset.move.split(':');
      const index = Number(raw);
      const target = index + (direction === 'up' ? -1 : 1);
      if (target < 0 || target >= tiers.length) return;
      change(() => { const [tier] = tiers.splice(index, 1); tiers.splice(target, 0, tier); });
      return;
    }
    const zone = event.target.closest('.tm-zone, .tm-tray');
    if (zone && selected) { const moving = selected; selected = null; movePlayer(moving, zone.dataset.zone); return; }
    if (!event.target.closest('#tm-menu, #tm-more-btn')) $('tm-menu').hidden = true;
  }

  /* ---------- drag and drop ---------- */

  function clearDropMarks() {
    document.querySelectorAll('.tm-drop, .tm-drop-before').forEach(el => el.classList.remove('tm-drop', 'tm-drop-before'));
  }

  function dropTarget(event) {
    const label = event.target.closest('.tm-label');
    if (label && view.contains(label)) {
      const row = label.closest('.tm-row');
      const tier = tiers.find(item => item.id === row.dataset.tierId);
      return { zone: row.querySelector('.tm-zone'), label, id: tier.id, before: tier.playerIds[0] || null };
    }
    if (event.target.closest('#tm-pool')) return { zone: tray, id: 'pool', before: null };
    const zone = event.target.closest('.tm-zone');
    if (!zone) return null;
    const tier = tiers.find(item => item.id === zone.dataset.zone);
    const card = event.target.closest('.tm-card');
    let before = null;
    if (card) {
      before = card.dataset.playerId;
      const rect = card.getBoundingClientRect();
      if (event.clientX > rect.left + rect.width / 2) before = tier.playerIds[tier.playerIds.indexOf(before) + 1] || null;
    }
    return { zone, id: tier.id, before };
  }

  let dragY = null;
  let dragFrame = null;
  function dragScroll() {
    if (dragY === null) return;
    const bottom = pool.classList.contains('is-floating') ? pool.getBoundingClientRect().top : window.innerHeight;
    if (dragY < 70) window.scrollBy(0, -12);
    else if (dragY < bottom && dragY > bottom - 60) window.scrollBy(0, 12);
    dragFrame = requestAnimationFrame(dragScroll);
  }
  function endDrag() {
    dragged = null;
    dragY = null;
    if (dragFrame !== null) cancelAnimationFrame(dragFrame);
    dragFrame = null;
    clearDropMarks();
    document.querySelectorAll('.tm-card.is-dragging').forEach(el => el.classList.remove('is-dragging', 'is-removing'));
  }

  function setupDragAndDrop() {
    document.addEventListener('dragstart', event => {
      const card = event.target.closest?.('.tm-card');
      if (!card || !view.contains(card)) return;
      dragged = card.dataset.playerId;
      selected = null;
      card.classList.add('is-dragging');
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', dragged);
    });
    document.addEventListener('dragover', event => {
      if (!dragged) return;
      dragY = event.clientY;
      if (dragFrame === null) dragFrame = requestAnimationFrame(dragScroll);
      const target = dropTarget(event);
      clearDropMarks();
      // Dragging a ranked player off the list (anywhere that isn't a tier or the pool) removes it.
      const removing = !target && locate(dragged) !== 'pool';
      document.querySelector('.tm-card.is-dragging')?.classList.toggle('is-removing', removing);
      if (removing) {
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        return;
      }
      if (!target) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      target.zone.classList.add('tm-drop');
      target.label?.classList.add('tm-drop');
      if (target.before && !target.label) target.zone.querySelector(`.tm-card[data-player-id="${CSS.escape(target.before)}"]`)?.classList.add('tm-drop-before');
    });
    document.addEventListener('drop', event => {
      if (!dragged) return;
      const target = dropTarget(event);
      const key = dragged;
      event.preventDefault();
      endDrag();
      if (target) movePlayer(key, target.id, target.before);
      else if (locate(key) !== 'pool') movePlayer(key, 'pool');
      else render();
    });
    document.addEventListener('dragend', endDrag);
    window.addEventListener('blur', endDrag);
  }

  /* ---------- floating pool tray ---------- */

  let trayQueued = false;
  function scheduleTray() {
    if (trayQueued) return;
    trayQueued = true;
    requestAnimationFrame(updateTray);
  }

  function updateTray() {
    trayQueued = false;
    if (!isOpen()) return;
    pool.classList.remove('is-floating', 'is-compact');
    poolHome.style.height = '';
    const bottomBar = PHONE.matches ? 84 : 0;
    const height = pool.getBoundingClientRect().height;
    const top = poolHome.getBoundingClientRect().top;
    const available = window.innerHeight - bottomBar;
    const atHome = top >= 0 && top <= available - Math.min(height, available * 0.6) - 12;
    const remaining = Number($('tm-unranked-count').textContent) || 0;
    const floating = remaining > 0 && !atHome;
    if (floating) {
      poolHome.style.height = `${height}px`;
      pool.classList.add('is-floating');
      if (!PHONE.matches && pool.scrollHeight > pool.clientHeight) pool.classList.add('is-compact');
    }
    document.body.classList.toggle('tm-tray-floating', floating);
    document.documentElement.style.setProperty('--tm-tray-h', floating ? `${Math.round(pool.getBoundingClientRect().height + 12)}px` : '0px');
  }

  /* ---------- tier settings popover / sheet ---------- */

  function setSwatch(color) {
    swatch = color;
    $('tm-tier-color').value = color;
    $('tm-swatches').querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.color.toLowerCase() === color.toLowerCase())));
    const label = board.querySelector(`.tm-label[data-edit="${CSS.escape(editingTier || '')}"]`);
    if (label) { label.style.background = color; label.style.color = inkFor(color); }
  }

  function showPop(anchor) {
    const pop = $('tm-pop');
    $('tm-scrim').hidden = false;
    pop.hidden = false;
    pop.style.left = '';
    pop.style.top = '';
    if (!PHONE.matches) {
      const width = pop.offsetWidth;
      const height = pop.offsetHeight;
      if (anchor) {
        const rect = anchor.getBoundingClientRect();
        pop.style.left = `${Math.max(12, Math.min(rect.right + 10, window.innerWidth - width - 12))}px`;
        pop.style.top = `${Math.max(12, Math.min(rect.top, window.innerHeight - height - 12))}px`;
      } else {
        pop.style.left = `${Math.max(12, (window.innerWidth - width) / 2)}px`;
        pop.style.top = `${Math.max(12, window.innerHeight * 0.25)}px`;
      }
    }
  }

  function openTierSettings(tierId, anchor) {
    const tier = tiers.find(item => item.id === tierId);
    if (!tier) return;
    editingTier = tierId;
    $('tm-pop-title').textContent = t('tiermaker.editTierNamed', 'Edit tier {name}', { name: tier.name });
    $('tm-pop-edit').hidden = false;
    $('tm-pop-reset').hidden = true;
    $('tm-tier-name').value = tier.name;
    $('tm-tier-error').hidden = true;
    $('tm-tier-delete').disabled = tiers.length <= 1;
    setSwatch(tier.color);
    showPop(anchor);
    $('tm-tier-name').focus({ preventScroll: true });
    $('tm-tier-name').select();
  }

  function openResetConfirm() {
    editingTier = null;
    $('tm-pop-title').textContent = t('tiermaker.resetTitle', 'Reset the board?');
    $('tm-pop-edit').hidden = true;
    $('tm-pop-reset').hidden = false;
    showPop(null);
    $('tm-reset-cancel').focus({ preventScroll: true });
  }

  function closePop() {
    const wasEditing = editingTier;
    $('tm-pop').hidden = true;
    $('tm-scrim').hidden = true;
    editingTier = null;
    if (wasEditing) {
      render();
      board.querySelector(`.tm-label[data-edit="${CSS.escape(wasEditing)}"]`)?.focus({ preventScroll: true });
    }
  }

  function saveTierSettings() {
    const name = $('tm-tier-name').value.trim();
    const duplicate = tiers.some(tier => tier.id !== editingTier && tier.name.toLowerCase() === name.toLowerCase());
    if (!name || duplicate) {
      $('tm-tier-error').textContent = duplicate ? t('tiermaker.errDuplicate', 'Each tier needs its own name.') : t('tiermaker.errEmpty', 'Give the tier a name.');
      $('tm-tier-error').hidden = false;
      $('tm-tier-name').focus();
      return;
    }
    const id = editingTier;
    const color = swatch;
    $('tm-pop').hidden = true;
    $('tm-scrim').hidden = true;
    editingTier = null;
    change(() => {
      const tier = tiers.find(item => item.id === id);
      if (tier) { tier.name = name; tier.color = color; }
    });
  }

  function deleteTier() {
    if (tiers.length <= 1) return;
    const id = editingTier;
    $('tm-pop').hidden = true;
    $('tm-scrim').hidden = true;
    editingTier = null;
    change(() => { tiers = tiers.filter(tier => tier.id !== id); });
    toast(t('tiermaker.tierDeleted', 'Tier deleted. Its players went back to the pool. Undo brings it back.'));
  }

  function addTier() {
    const used = new Set(tiers.map(tier => tier.name.toLowerCase()));
    let name = LETTERS.find(letter => !used.has(letter.toLowerCase()));
    let n = 1;
    while (!name) {
      const candidate = `Tier ${n++}`;
      if (!used.has(candidate.toLowerCase())) name = candidate;
    }
    const id = `tier-${Date.now()}`;
    change(() => tiers.push({ id, name, color: SWATCHES[tiers.length % SWATCHES.length], playerIds: [] }));
    const label = board.querySelector(`.tm-label[data-edit="${CSS.escape(id)}"]`);
    label?.scrollIntoView({ block: 'nearest' });
    openTierSettings(id, label);
  }

  function resetBoard() {
    $('tm-pop').hidden = true;
    $('tm-scrim').hidden = true;
    selected = null;
    change(() => { tiers = copy(DEFAULT_TIERS); });
  }

  function undo() {
    if (!history.length) return;
    tiers = history.pop();
    selected = null;
    saveState();
    render();
  }

  let toastTimer = null;
  function toast(message) {
    const el = $('tm-toast');
    el.textContent = message;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 3500);
  }

  /* ---------- PNG export ---------- */

  function loadImage(src) {
    return new Promise(resolve => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = src;
    });
  }

  function fitText(ctx, text, width) {
    if (ctx.measureText(text).width <= width) return text;
    let out = text;
    while (out.length > 1 && ctx.measureText(out + '…').width > width) out = out.slice(0, -1);
    return out + '…';
  }

  async function exportTierlistPNG() {
    const buttons = [$('tm-export-btn'), $('tm-phone-export')];
    const labels = buttons.map(b => b.textContent);
    buttons.forEach(b => { b.disabled = true; b.textContent = t('tiermaker.exporting', 'Generating…'); });
    try {
      if (document.fonts?.ready) await document.fonts.ready;
      const width = 1400;
      const pad = 32;
      const labelWidth = 140;
      const cardW = 96;
      const cardH = 118;
      const gap = 8;
      const areaW = width - pad * 2 - labelWidth - 24;
      const perRow = Math.max(1, Math.floor((areaW + gap) / (cardW + gap)));
      const headerH = 110;
      const layouts = tiers.map(tier => {
        const rows = Math.max(1, Math.ceil(tier.playerIds.length / perRow));
        return { tier, height: Math.max(cardH + 20, rows * (cardH + gap) - gap + 20) };
      });
      const height = pad + headerH + layouts.reduce((sum, l) => sum + l.height + 10, 0) + pad;
      if (height > 16000) throw new Error('This list is too tall for one image. Remove some empty tiers or players.');

      const keys = tiers.flatMap(tier => tier.playerIds);
      const images = new Map(await Promise.all(keys.map(async key => [key, await loadImage(`assets/players/tiermaker/${gameOf(key)}/${getPlayer(key).id}.webp`)])));

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#050B1F';
      ctx.fillRect(0, 0, width, height);
      const glow = ctx.createRadialGradient(width / 2, 0, 100, width / 2, height / 2, height);
      glow.addColorStop(0, 'rgba(26, 43, 90, 0.4)');
      glow.addColorStop(1, 'rgba(5, 11, 31, 0.95)');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, width, height);

      const games = [...new Set(keys.map(gameOf))];
      const gameLine = (games.length ? games : [activeGame]).map(g => GAME_NAMES[g] || g).join(' · ');
      ctx.fillStyle = '#9FD6FF';
      ctx.font = '700 13px "JetBrains Mono", monospace';
      ctx.fillText('PLATFIGHTERS.UY', pad, pad + 16);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '700 34px "Space Grotesk", sans-serif';
      ctx.fillText(fitText(ctx, (prefs.title || '').trim() || t('tiermaker.defaultExportTitle', 'Tier list'), width - pad * 2), pad, pad + 58);
      ctx.fillStyle = '#AEB6C7';
      ctx.font = '500 14px "JetBrains Mono", monospace';
      ctx.fillText(fitText(ctx, gameLine.toUpperCase(), width - pad * 2), pad, pad + 86);

      let y = pad + headerH;
      let rank = 0;
      layouts.forEach(({ tier, height: rowH }) => {
        ctx.fillStyle = 'rgba(15, 24, 48, 0.9)';
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(pad, y, width - pad * 2, rowH, 12);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = tier.color;
        ctx.beginPath();
        ctx.roundRect(pad, y, labelWidth, rowH, [12, 0, 0, 12]);
        ctx.fill();

        const count = tier.playerIds.length;
        const ink = inkFor(tier.color);
        ctx.fillStyle = ink;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = `700 ${tier.name.length > 3 ? 20 : 34}px "Space Grotesk", sans-serif`;
        ctx.fillText(fitText(ctx, tier.name, labelWidth - 16), pad + labelWidth / 2, y + rowH / 2 - (count ? 10 : 0));
        if (count) {
          ctx.globalAlpha = 0.75;
          ctx.font = '700 14px "JetBrains Mono", monospace';
          ctx.fillText(count > 1 ? `${rank + 1}–${rank + count}` : String(rank + 1), pad + labelWidth / 2, y + rowH / 2 + 20);
          ctx.globalAlpha = 1;
        }

        const rows = Math.max(1, Math.ceil(count / perRow));
        const startY = y + (rowH - (rows * (cardH + gap) - gap)) / 2;
        tier.playerIds.forEach((key, i) => {
          rank++;
          const x = pad + labelWidth + 12 + (i % perRow) * (cardW + gap);
          const cy = startY + Math.floor(i / perRow) * (cardH + gap);
          ctx.save();
          ctx.beginPath();
          ctx.roundRect(x, cy, cardW, cardH, 8);
          ctx.clip();
          ctx.fillStyle = '#172342';
          ctx.fillRect(x, cy, cardW, cardH);
          const img = images.get(key);
          if (img) ctx.drawImage(img, x, cy, cardW, cardW);
          ctx.fillStyle = 'rgba(10, 16, 36, 0.92)';
          ctx.fillRect(x, cy + cardH - 28, cardW, 28);
          ctx.fillStyle = '#F2F5FA';
          ctx.font = '600 13px "Space Grotesk", sans-serif';
          ctx.fillText(fitText(ctx, getPlayer(key).tag || '', cardW - 8), x + cardW / 2, cy + cardH - 14);
          ctx.restore();
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
          ctx.beginPath();
          ctx.roundRect(x, cy, cardW, cardH, 8);
          ctx.stroke();
          if (prefs.ranks) {
            const label = String(rank).padStart(2, '0');
            ctx.font = '700 12px "JetBrains Mono", monospace';
            const w = ctx.measureText(label).width + 8;
            ctx.fillStyle = 'rgba(5, 11, 31, 0.88)';
            ctx.beginPath();
            ctx.roundRect(x + 4, cy + 4, w, 18, 4);
            ctx.fill();
            ctx.fillStyle = '#9FD6FF';
            ctx.fillText(label, x + 4 + w / 2, cy + 13);
          }
        });
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        y += rowH + 10;
      });

      const link = document.createElement('a');
      link.download = 'platfighters-tierlist.png';
      link.href = canvas.toDataURL('image/png');
      link.click();
    } catch (err) {
      console.error('PNG export failed:', err);
      toast(t('tiermaker.exportFailed', 'Could not export the image.') + ' ' + err.message);
    } finally {
      buttons.forEach((b, i) => { b.disabled = false; b.textContent = labels[i]; });
    }
  }

  /* ---------- wiring ---------- */

  function syncPhoneGameOptions() {
    phoneGame.replaceChildren(...[...gameSelect.options].map(o => new Option(o.textContent, o.value)));
    phoneGame.value = activeGame;
  }

  function switchGame(game) {
    activeGame = game;
    gameSelect.value = game;
    phoneGame.value = game;
    searchInput.value = '';
    loadGameData(game);
  }

  function init() {
    if (!openBtn || !view) return;
    loadPrefs();
    syncPhoneGameOptions();
    $('tm-swatches').replaceChildren(...SWATCHES.map(color => {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.color = color;
      b.style.background = color;
      b.setAttribute('aria-label', color);
      b.setAttribute('aria-pressed', 'false');
      return b;
    }));

    openBtn.addEventListener('click', enterTiermakerMode);
    $('close-tiermaker-btn').addEventListener('click', exitTiermakerMode);
    $('tm-phone-back').addEventListener('click', exitTiermakerMode);
    gameSelect.addEventListener('change', () => switchGame(gameSelect.value));
    phoneGame.addEventListener('change', () => switchGame(phoneGame.value));
    sortSelect.addEventListener('change', () => { prefs.sort = sortSelect.value; savePrefs(); renderPool(); scheduleTray(); });
    searchInput.addEventListener('input', () => { renderPool(); scheduleTray(); });
    titleInput.addEventListener('input', () => { prefs.title = titleInput.value; savePrefs(); });
    $('tm-show-intl').addEventListener('click', () => { prefs.intl = !prefs.intl; savePrefs(); render(); });
    $('tm-ranks-btn').addEventListener('click', () => { prefs.ranks = !prefs.ranks; savePrefs(); render(); });
    $('tm-controls-btn').addEventListener('click', () => { prefs.controls = !prefs.controls; savePrefs(); render(); });
    $('tm-add-tier-btn').addEventListener('click', addTier);
    $('tm-undo-btn').addEventListener('click', undo);
    $('tm-phone-undo').addEventListener('click', undo);
    $('tm-reset-btn').addEventListener('click', openResetConfirm);
    $('tm-reset-cancel').addEventListener('click', closePop);
    $('tm-reset-confirm').addEventListener('click', resetBoard);
    $('tm-export-btn').addEventListener('click', exportTierlistPNG);
    $('tm-phone-export').addEventListener('click', exportTierlistPNG);
    $('tm-tray-jump').addEventListener('click', () => {
      window.scrollTo({ top: poolHome.getBoundingClientRect().top + window.scrollY - 80 });
      scheduleTray();
    });

    $('tm-more-btn').addEventListener('click', () => {
      const menu = $('tm-menu');
      menu.hidden = !menu.hidden;
      $('tm-more-btn').setAttribute('aria-expanded', String(!menu.hidden));
    });
    $('tm-menu').addEventListener('click', event => {
      const item = event.target.closest('[data-menu]');
      if (!item) return;
      const action = item.dataset.menu;
      if (action === 'ranks') { prefs.ranks = !prefs.ranks; savePrefs(); render(); return; }
      if (action === 'controls') { prefs.controls = !prefs.controls; savePrefs(); render(); return; }
      $('tm-menu').hidden = true;
      $('tm-more-btn').setAttribute('aria-expanded', 'false');
      if (action === 'add') addTier();
      if (action === 'reset') openResetConfirm();
    });

    $('tm-sel-cancel').addEventListener('click', () => { const was = selected; clearSelection(); focusCard(was); });
    $('tm-sel-move').addEventListener('click', () => { const moving = selected; selected = null; movePlayer(moving, $('tm-sel-dest').value); });
    $('tm-sel-unrank').addEventListener('click', () => { const moving = selected; selected = null; movePlayer(moving, 'pool'); });
    [['tm-sel-left', -1], ['tm-sel-right', 1]].forEach(([id, direction]) => $(id).addEventListener('click', () => {
      if (!selected) return;
      const here = locate(selected);
      if (here === 'pool') return;
      const ids = tiers.find(tier => tier.id === here).playerIds;
      const index = ids.indexOf(selected);
      if (index + direction < 0 || index + direction >= ids.length) return;
      movePlayer(selected, here, direction < 0 ? ids[index - 1] : (ids[index + 2] || null));
    }));

    $('tm-swatches').addEventListener('click', event => { const b = event.target.closest('[data-color]'); if (b) setSwatch(b.dataset.color); });
    $('tm-tier-color').addEventListener('input', () => setSwatch($('tm-tier-color').value));
    $('tm-tier-name').addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); saveTierSettings(); } });
    $('tm-tier-save').addEventListener('click', saveTierSettings);
    $('tm-tier-delete').addEventListener('click', deleteTier);
    $('tm-scrim').addEventListener('click', closePop);

    document.addEventListener('click', handleClick);
    document.addEventListener('keydown', event => {
      if (!isOpen()) return;
      if (event.key === 'Escape') {
        if (!$('tm-pop').hidden) closePop();
        else if (!$('tm-menu').hidden) $('tm-menu').hidden = true;
        else if (selected) { const was = selected; clearSelection(); focusCard(was); }
        return;
      }
      const card = event.target.closest?.('.tm-card');
      if (card && (event.key === 'Enter' || event.key === ' ')) {
        event.preventDefault();
        onCardActivate(card.dataset.playerId);
      }
    });

    setupDragAndDrop();
    window.addEventListener('scroll', scheduleTray, { passive: true });
    window.addEventListener('resize', scheduleTray);
    window.visualViewport?.addEventListener('resize', scheduleTray);
    new MutationObserver(scheduleTray).observe(tray, { childList: true });
    if (window.i18n?.onChange) window.i18n.onChange(() => { syncPhoneGameOptions(); if (isOpen()) render(); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
