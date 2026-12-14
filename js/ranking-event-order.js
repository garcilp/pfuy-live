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
      name: detail?.tournament || row.tournamentName, date: '', time: 0, ids: new Set(), amateur: true, placedDate: ''
    });
    const event = events.get(key);
    event.ids.add(row.eventId);
    if (!AMATEUR.test([row.eventName, row.phaseName, row.tournamentSlug, row.eventKey].filter(Boolean).join(' ').replace(/[_-]+/g, ' '))) event.amateur = false;
    // A tournament's placements carry its date; a single late-reported set must not move it.
    if ('placement' in row && row.date > event.placedDate) event.placedDate = row.date;
    if (row.date > event.date) {
      event.date = row.date;
      event.time = 0;
    }
    if (row.date === event.date) event.time = Math.max(event.time, row.timestamp || 0);
  }
  for (const event of events.values()) {
    if (event.placedDate && event.placedDate < event.date) { event.date = event.placedDate; event.time = 0; }
  }
  // Newest first. On the same day, amateur-only events (players who already lost in the
  // main bracket) come after the regular ones in chronological order.
  return [...events.values()].sort((a, b) => b.date.localeCompare(a.date)
    || Number(b.amateur) - Number(a.amateur) || b.time - a.time);
}

const AMATEUR = /\b(?:bracket\s*b|categoria\s*b|cat\s*b|amateur|singles\s*b|categoria\s*bits|falsa\s*b)\b/i;

function hasRankingBaseline(ordered, i) {
  const [latest, previous, third] = ordered.slice(i, i + 3);
  const tied = (a, b) => b && a.date === b.date && a.time === b.time;
  return Boolean(previous?.name && !tied(latest, ordered[i - 1]) &&
    !tied(latest, previous) && !tied(previous, third));
}

if (typeof module !== 'undefined') module.exports = { rankingEventOrder, hasRankingBaseline };
