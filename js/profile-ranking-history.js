// Lazy per player/game ranking history, calculated with the shared rankings engine.
(function (global) {
  const cache = new Map();
  const eventCache = new Map();

  function getEventMetadata(game) {
    if (!eventCache.has(game)) {
      const request = fetch(`data/rankings/player-history/${encodeURIComponent(game)}/events.json`)
        .then(response => response.ok ? response.json() : null)
        .catch(() => null);
      eventCache.set(game, request);
    }
    return eventCache.get(game);
  }

  async function load(game, playerId, filters) {
    const key = [game, playerId, filters.system, filters.mode, filters.start, filters.end].join('|');
    if (cache.has(key)) return cache.get(key);
    const pending = (async () => {
      if ((filters.mode || 'historical') === 'historical') {
        const [playerResponse, metadata] = await Promise.all([
          fetch(`data/rankings/player-history/${encodeURIComponent(game)}/${encodeURIComponent(playerId)}.json`).catch(() => null),
          getEventMetadata(game)
        ]);
        if (playerResponse?.ok && metadata) {
          const playerData = await playerResponse.json();
          const series = playerData.systems?.[filters.system] || [];
          return series.map(([eventKey, points, rank]) => {
            const [eventId, eventName, date, isRebalance] = metadata.events[eventKey] || [];
            return { eventId, eventName, date, points, rank, isRebalance: Boolean(isRebalance) };
          }).filter(point => point.date && (!filters.start || point.date >= filters.start) && (!filters.end || point.date <= filters.end));
        }
      }
      const [dataResponse, indexResponse] = await Promise.all([
        fetch(`data/rankings/data/${encodeURIComponent(game)}.json`),
        fetch('data/events-index.json')
      ]);
      if (!dataResponse.ok || !indexResponse.ok) return [];
      const source = await dataResponse.json();
      const index = await indexResponse.json();
      const rows = [...(source.sets || []), ...(source.placements || [])].filter(row => row.date && row.eventId);
      const details = new Map(index.filter(item => item.gameSlug === game).map(item => [String(item.id), item]));
      const events = new Map();
      rows.forEach(row => {
        const detail = details.get(String(row.eventId));
        const groupKey = detail?.displaySeparately ? `${row.tournamentSlug}--${row.eventId}` : row.tournamentSlug;
        if (!groupKey) return;
        const event = events.get(groupKey) || { eventId: String(row.eventId), eventName: detail?.tournament || row.tournamentName || row.eventName || 'Event', date: row.date };
        if (row.date > event.date) event.date = row.date;
        events.set(groupKey, event);
      });
      let ordered = [...events.values()].sort((a, b) => a.date.localeCompare(b.date) || a.eventName.localeCompare(b.eventName));
      if (filters.system === 'braacket') {
        const months = [];
        if (ordered.length) {
          const cursor = new Date(`${ordered[0].date.slice(0, 7)}-01T00:00:00`);
          const lastMonth = ordered.at(-1).date.slice(0, 7);
          while (cursor.toISOString().slice(0, 7) <= lastMonth) {
            const month = cursor.toISOString().slice(0, 7);
            const lastDay = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0).getDate();
            months.push({ eventId: `rebalance-${month}`, eventName: 'Monthly rebalance', isRebalance: true, date: `${month}-${lastDay}` });
            cursor.setMonth(cursor.getMonth() + 1);
          }
        }
        ordered = [...ordered, ...months].sort((a, b) => a.date.localeCompare(b.date) || Number(a.isRebalance) - Number(b.isRebalance));
      }
      const system = filters.system;
      const settingsResponse = system === 'braacket' ? await fetch('data/rankings/braacket-settings.json') : null;
      const settings = settingsResponse?.ok ? await settingsResponse.json() : {};
      const snapshots = [];
      for (let eventIndex = 0; eventIndex < ordered.length; eventIndex++) {
        const event = ordered[eventIndex];
        if ((filters.start && event.date < filters.start) || (filters.end && event.date > filters.end)) continue;
        const cutoff = {
          ...source,
          sets: (source.sets || []).filter(row => row.date <= event.date),
          placements: (source.placements || []).filter(row => row.date <= event.date)
        };
        const engine = new global.ClientRankingEngine(cutoff, settings);
        let board;
        if (system === 'overall') {
          const components = {};
          for (const component of ['glicko2','quality_wins','sof','loss_quality']) {
            components[component] = engine.calculate(component, filters.mode || 'historical', filters.start || null, event.date, null);
          }
          board = { rankings: global.weightedLeaderboard(components).players };
        } else {
          board = engine.calculate(system, filters.mode || 'historical', filters.start || null, event.date, null);
        }
        const player = (board?.rankings || []).find(row => String(row.playerId) === String(playerId));
        if (player && Number(player.rank) > 0) snapshots.push({ ...event, points: Number(player.score), rank: Number(player.rank) });
        if (eventIndex % 4 === 3) await new Promise(resolve => setTimeout(resolve, 0));
      }
      return snapshots;
    })();
    cache.set(key, pending);
    try { return await pending; } catch (error) { cache.delete(key); throw error; }
  }

  global.ProfileRankingHistory = { load };
})(window);
