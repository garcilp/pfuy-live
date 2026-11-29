// The display boundary may combine multiple brackets; the engine still sees each original set.
function rankingEventOrder(game, sets, placements, index) {
  const details = new Map(index.filter(e => e.gameSlug === game).map(e => [String(e.id), e]));
  // A tournament page combines its game's brackets unless a bracket has its own page.
  const events = new Map();
  for (const row of [...sets, ...placements]) {
    const detail = details.get(String(row.eventId));
    const key = detail?.displaySeparately ? row.eventKey : row.tournamentSlug;
    if (!key || !row.date || !row.eventId) return null;
    if (!events.has(key)) events.set(key, {
      slug: detail?.displaySeparately ? row.tournamentSlug + '--' + row.eventId : row.tournamentSlug,
      name: detail?.tournament || row.tournamentName, date: '', time: 0, ids: new Set()
    });
    const event = events.get(key);
    event.ids.add(row.eventId);
    if (row.date > event.date) {
      event.date = row.date;
      event.time = 0;
    }
    if (row.date === event.date) event.time = Math.max(event.time, row.timestamp || 0);
  }
  return [...events.values()].sort((a, b) => b.date.localeCompare(a.date) || b.time - a.time);
}

function hasRankingBaseline(ordered, i) {
  const [latest, previous, third] = ordered.slice(i, i + 3);
  const tied = (a, b) => b && a.date === b.date && a.time === b.time;
  return Boolean(previous?.name && !tied(latest, ordered[i - 1]) &&
    !tied(latest, previous) && !tied(previous, third));
}

if (typeof module !== 'undefined') module.exports = { rankingEventOrder, hasRankingBaseline };
