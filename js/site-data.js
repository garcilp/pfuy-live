// Shared site data for Platfighters.uy: one place that loads the player and event
// directories and derives the counts shown on Home, Events and the mobile menu,
// so every page reports the same numbers.
(function () {
  const cache = new Map();

  function loadJson(url) {
    if (!cache.has(url)) {
      cache.set(url, fetch(url, { cache: 'no-store' }).then(response => {
        if (!response.ok) throw new Error(`Could not load ${url}`);
        return response.json();
      }).catch(error => {
        cache.delete(url);
        throw error;
      }));
    }
    return cache.get(url);
  }

  function todayIso() {
    return new Date().toISOString().slice(0, 10);
  }

  function hasTakenPlace(event, today = todayIso()) {
    if (event.hasTakenPlace !== undefined) return !!event.hasTakenPlace;
    return event.date ? event.date <= today : true;
  }

  // The key the Events page groups rows by: one row per tournament, except events
  // flagged displaySeparately, which get a row of their own.
  function tournamentKey(event) {
    if (event.displaySeparately) return `event:${event.id || event.url}`;
    return event.tournamentSlug || String(event.tournament || '').toLocaleLowerCase();
  }

  function gameSlugsOf(player) {
    return (player.games || []).map(game => game.slug || game.id).filter(Boolean);
  }

  function computeCounts(players, events) {
    const today = todayIso();
    const listed = events.filter(event => !event.isTemporary || !hasTakenPlace(event, today));
    const tournaments = new Set(listed.map(tournamentKey).filter(Boolean));
    const playersByGame = {};
    let crossover = 0;
    players.forEach(player => {
      const slugs = new Set(gameSlugsOf(player));
      slugs.forEach(slug => { playersByGame[slug] = (playersByGame[slug] || 0) + 1; });
      if (slugs.size >= 2) crossover += 1;
    });
    const latestResultDate = events
      .filter(event => event.date && hasTakenPlace(event, today) && !event.isTemporary)
      .reduce((latest, event) => (event.date > latest ? event.date : latest), '');
    return {
      players: players.length,
      tournaments: tournaments.size,
      playersByGame,
      crossover,
      latestResultDate
    };
  }

  let countsPromise = null;
  function loadCounts() {
    if (!countsPromise) {
      countsPromise = Promise.all([
        loadJson('data/profiles/index.json'),
        loadJson('data/events-index.json')
      ]).then(([players, events]) => computeCounts(players || [], events || []))
        .catch(error => { countsPromise = null; throw error; });
    }
    return countsPromise;
  }

  window.SiteData = {
    loadJson,
    loadPlayers: () => loadJson('data/profiles/index.json'),
    loadEvents: () => loadJson('data/events-index.json'),
    loadCounts,
    computeCounts,
    tournamentKey,
    hasTakenPlace
  };
})();
