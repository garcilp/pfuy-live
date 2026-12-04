// Lazy per player/game ranking history, calculated with Ranking Explorer.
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
          if (playerData.version >= 2 && Array.isArray(playerData.systems?.[filters.system])) {
            const series = playerData.systems[filters.system];
            return series.map(([eventKey, points, rank]) => {
              const [eventId, eventName, date, isRebalance] = metadata.events[eventKey] || [];
              return { eventId, eventName, date, points, rank, isRebalance: Boolean(isRebalance) };
            }).filter(point => point.date && (!filters.start || point.date >= filters.start) && (!filters.end || point.date <= filters.end));
          }
        }
      }
      const [dataResponse, indexResponse, settingsResponse] = await Promise.all([
        fetch(`data/rankings/data/${encodeURIComponent(game)}.json`),
        fetch('data/events-index.json'),
        fetch('data/rankings/explorer-settings.json')
      ]);
      if (!dataResponse.ok || !indexResponse.ok || !global.RankingExplorerEngine) return [];
      const source = await dataResponse.json();
      const index = await indexResponse.json();
      const explorerSettings = settingsResponse?.ok ? await settingsResponse.json() : {};
      const rows = [...(source.sets || []), ...(source.placements || [])].filter(row => row.date && row.eventId);
      const details = new Map(index.filter(item => item.gameSlug === game).map(item => [String(item.id), item]));
      const events = new Map();
      rows.forEach(row => {
        const detail = details.get(String(row.eventId));
        const groupKey = detail?.displaySeparately ? `${row.tournamentSlug}--${row.eventId}` : row.tournamentSlug;
        if (!groupKey) return;
        const event = events.get(groupKey) || { eventId: String(row.eventId), eventName: detail?.tournament || row.tournamentName || row.eventName || 'Event', date: row.date, ids: new Set() };
        event.ids.add(String(row.eventId));
        if (row.date > event.date) event.date = row.date;
        events.set(groupKey, event);
      });
      let ordered = [...events.values()].sort((a, b) => a.date.localeCompare(b.date) || a.eventName.localeCompare(b.eventName));
      const snapshots = [];
      const includedIds = new Set();
      for (let eventIndex = 0; eventIndex < ordered.length; eventIndex++) {
        const event = ordered[eventIndex];
        for (const id of event.ids) includedIds.add(id);
        if ((filters.start && event.date < filters.start) || (filters.end && event.date > filters.end)) continue;
        const cutoff = {
          ...source,
          sets: (source.sets || []).filter(row => includedIds.has(String(row.eventId))),
          placements: (source.placements || []).filter(row => includedIds.has(String(row.eventId)))
        };
        const options = {
          // Profile charts include players from their first event.
          minEvents: 1,
          ...(filters.mode === 'period_only' ? { startDate: filters.start || '', endDate: event.date } : {}),
          consistencyThresholds: explorerSettings.consistencyThresholds || {}
        };
        const result = global.RankingExplorerEngine.calculate(cutoff, options);
        const player = result.systems?.[filters.system]?.[String(playerId)];
        if (player && Number(player.rank) > 0) snapshots.push({ ...event, points: Number(player.rawScore), rank: Number(player.rank) });
        if (eventIndex % 4 === 3) await new Promise(resolve => setTimeout(resolve, 0));
      }
      return snapshots;
    })();
    cache.set(key, pending);
    try { return await pending; } catch (error) { cache.delete(key); throw error; }
  }

  global.ProfileRankingHistory = { load };
})(window);
