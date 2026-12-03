importScripts('./rankings-engine.js', './ranking-event-order.js', './ranking-explorer-engine.js', './ranking-explorer-movement.js');

async function readJSON(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error('Ranking inputs unavailable');
  return response.json();
}

async function prepareComparison({ game, mode, start, end, gameData }) {
  const [data, index] = await Promise.all([
    gameData || readJSON('../data/rankings/data/' + encodeURIComponent(game) + '.json'),
    readJSON('../data/events-index.json')
  ]);
  if (data.metadata.gameSlug !== game) return null;
  const current = new self.ClientRankingEngine(data);
  const { periodSets, periodPlacements } = self.filterTournamentDataset(
    current.sets, current.placements, mode, start, end
  );
  const ordered = rankingEventOrder(game, periodSets, periodPlacements, index);
  if (!ordered || !hasRankingBaseline(ordered, 0)) return null;
  const [latest, previous] = ordered;

  // Preserve input order and pre-period history. Exclude only the latest event.
  const before = new self.ClientRankingEngine({
    ...data, sets: current.sets.filter(r => !latest.ids.has(r.eventId)),
    placements: current.placements.filter(r => !latest.ids.has(r.eventId))
  });
  return {
    current, before, gameData: data,
    beforeData: { ...data, sets: before.sets, placements: before.placements },
    baseline: { name: previous.name, date: previous.date },
    latestDate: latest.date
  };
}

function calculateExplorerMovement(pair, system, settings, expected) {
  if (!pair) return null;
  const current = self.RankingExplorerEngine.calculate(pair.gameData, settings).systems[system] || {};
  const expectedRows = expected || [];
  const matches = Object.keys(current).length === expectedRows.length && expectedRows.every(([id, score]) =>
    current[id] && current[id].rawScore === score
  );
  if (!matches) return null;
  const previous = self.RankingExplorerEngine.calculate(pair.beforeData, settings).systems[system] || {};
  const changes = self.RankingExplorerMovement.rankIntersectionDeltas(current, previous);
  self.RankingExplorerMovement.suppressUnavailableDeltas(changes,
    self.RankingExplorerMovement.olderThanTwelveMonths(pair.latestDate, pair.baseline?.date));
  return changes.size ? { baseline: pair.baseline, changes } : null;
}

let prepared;
self.onmessage = async ({ data }) => {
  const { system, mode, start, end, expected, explorer, settings } = data;
  let result = null;
  try {
    prepared ||= prepareComparison(data);
    const pair = await prepared;
    if (explorer) {
      result = calculateExplorerMovement(pair, system, settings, expected);
    } else if (pair) {
      const current = pair.current.calculate(system, mode, start, end).rankings;
      // An updater can publish the game input and leaderboard at different times.
      const matches = current.length === expected.length && current.every((row, i) => {
        const [id, rank, score] = expected[i];
        return row.playerId === id && row.rank === rank && row.score === score;
      });
      if (matches) {
        const previous = pair.before.calculate(system, mode, start, end).rankings;
        const ranked = new Map(previous.filter(p => p.rank > 0).map(p => [p.playerId, p]));
        if (ranked.size) {
          const changes = new Map();
          for (const p of current) {
            if (!(p.rank > 0)) continue;
            const old = ranked.get(p.playerId);
            changes.set(String(p.playerId), old ? {
              rank: old.rank - p.rank, score: Math.round((p.score - old.score) * 10) / 10
            } : { isNew: true });
          }
          result = { baseline: pair.baseline, changes };
        }
      }
    }
  } catch {
    prepared = null;
    self.postMessage({ system, failed: true });
    return;
  }
  self.postMessage({ system, result });
};
