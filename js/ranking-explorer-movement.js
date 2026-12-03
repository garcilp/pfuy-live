(function (root) {
  'use strict';

  function competitionRanks(scores, cohort) {
    const rows = [...cohort].map(id => ({ id, value: Number(scores[id]?.rawScore) || 0 }))
      .sort((a, b) => b.value - a.value);
    const ranks = new Map();
    let prior, rank = 0;
    rows.forEach((row, index) => {
      if (index === 0 || row.value !== prior) rank = index + 1;
      ranks.set(row.id, rank);
      prior = row.value;
    });
    return ranks;
  }

  function rankIntersectionDeltas(currentScores, previousScores) {
    const cohort = Object.keys(currentScores || {}).filter(id => Object.prototype.hasOwnProperty.call(previousScores || {}, id));
    const currentRanks = competitionRanks(currentScores || {}, cohort);
    const previousRanks = competitionRanks(previousScores || {}, cohort);
    return new Map(cohort.map(id => [String(id), { rank: previousRanks.get(id) - currentRanks.get(id) }]));
  }

  function olderThanTwelveMonths(currentDate, previousDate) {
    if (!currentDate || !previousDate) return false;
    const current = new Date(`${currentDate}T00:00:00Z`);
    const previous = new Date(`${previousDate}T00:00:00Z`);
    if (!Number.isFinite(current.getTime()) || !Number.isFinite(previous.getTime())) return false;
    const cutoff = new Date(current);
    cutoff.setUTCFullYear(cutoff.getUTCFullYear() - 1);
    return previous < cutoff;
  }

  function suppressUnavailableDeltas(changes, stale) {
    for (const [id, change] of changes) {
      if (stale || Math.abs(change.rank) > 50) changes.set(id, { rank:0, suppressed:true });
    }
    return changes;
  }

  const api = { rankIntersectionDeltas, olderThanTwelveMonths, suppressUnavailableDeltas };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.RankingExplorerMovement = api;
})(typeof self !== 'undefined' ? self : globalThis);
