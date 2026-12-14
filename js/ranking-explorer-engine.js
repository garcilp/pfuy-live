(function (root) {
  'use strict';

  const SYSTEMS = ['skill', 'placements', 'quality_wins', 'overperformance', 'consistency'];
  const DEFAULTS = { minEvents: 3, bestN: 8, minEntrants: 4, qualityWinsK: 10, rebalance: true };
  const MU = 25, SIGMA = 25 / 3, BETA = 25 / 6, TAU = 25 / 300, DRAW_MARGIN_Z = 0.12566134685507413;

  function tierIndex(place) {
    const p = Math.max(1, Math.floor(Number(place) || 1));
    if (p <= 4) return p - 1;
    if (p <= 6) return 4;
    if (p <= 8) return 5;
    const band = Math.floor((p - 1) / 4);
    if (p <= 16) return p <= 12 ? 6 : 7;
    if (p <= 32) return p <= 24 ? 8 : 9;
    return 10 + Math.floor((p - 33) / 16);
  }
  const placementPoints = place => 1000 * Math.pow(0.7, tierIndex(place));
  function consistencyOnPar(expectedPlacement, actualPlacement) {
    const expected = Math.max(1, Math.floor(Number(expectedPlacement) || 1));
    const actual = Math.max(1, Math.floor(Number(actualPlacement) || 1));
    return actual <= Math.max(expected + 2, 2 * expected);
  }
  function consistencyScore(onParEvents, eventCount) {
    return 100 * (Number(onParEvents || 0) + 1.5) / (Number(eventCount || 0) + 3);
  }

  function normalCdf(x) {
    const sign = x < 0 ? -1 : 1;
    x = Math.abs(x) / Math.sqrt(2);
    const t = 1 / (1 + 0.3275911 * x);
    const erf = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
    return 0.5 * (1 + sign * erf);
  }
  function conservative(rating) { return rating.mu - 3 * rating.sigma; }
  function updateMatch(winner, loser) {
    const winnerSigma = Math.sqrt(winner.sigma ** 2 + TAU ** 2), loserSigma = Math.sqrt(loser.sigma ** 2 + TAU ** 2);
    const c = Math.sqrt(2 * BETA * BETA + winnerSigma ** 2 + loserSigma ** 2);
    const t = (winner.mu - loser.mu - DRAW_MARGIN_Z * Math.SQRT2 * BETA) / c;
    const v = Math.exp(-t * t / 2) / Math.sqrt(2 * Math.PI) / Math.max(1e-12, normalCdf(t));
    const w = Math.min(1, Math.max(0, v * (v + t)));
    const win = { mu: winner.mu + winnerSigma ** 2 / c * v, sigma: Math.sqrt(Math.max(1e-12, winnerSigma ** 2 * (1 - winnerSigma ** 2 / (c * c) * w))) };
    const loss = { mu: loser.mu - loserSigma ** 2 / c * v, sigma: Math.sqrt(Math.max(1e-12, loserSigma ** 2 * (1 - loserSigma ** 2 / (c * c) * w))) };
    return [win, loss];
  }
  function averageRanks(values, descending = true) {
    const sorted = [...values].sort((a, b) => descending ? b.value - a.value : a.value - b.value);
    const out = new Map();
    for (let i = 0; i < sorted.length;) {
      let j = i + 1;
      while (j < sorted.length && sorted[j].value === sorted[i].value) j++;
      const rank = (i + 1 + j) / 2;
      for (let k = i; k < j; k++) out.set(sorted[k].id, rank);
      i = j;
    }
    return out;
  }
  function percentiles(rows) {
    const ranks = averageRanks(rows);
    const n = rows.length;
    return new Map(rows.map(row => [row.id, n <= 1 ? 100 : 100 * (n - ranks.get(row.id)) / (n - 1)]));
  }
  function percentileAgainst(value, cohort) {
    const n = cohort.length;
    if (n <= 1) return 100;
    let greater = 0, equal = 0;
    for (const peer of cohort) {
      if (peer.value > value) greater++;
      else if (peer.value === value) equal++;
    }
    const rank = Math.max(1, Math.min(n, greater + (equal ? (equal + 1) / 2 : 1)));
    return 100 * (n - rank) / (n - 1);
  }
  function qualityWinScore(opponentPercentiles, k = 10) {
    return 10 * opponentPercentiles.map(p => Math.pow(Math.max(0, (Number(p) / 100 - 0.5) / 0.5), 1.8))
      .sort((a, b) => b - a).slice(0, Math.max(1, Number(k) || 10)).reduce((a, b) => a + b, 0);
  }
  function normalizeWeights(enabled, weights) {
    const ids = [...enabled], clean = Object.fromEntries(ids.map(id => [id, Math.max(0, Number(weights[id]) || 0)]));
    const total = Object.values(clean).reduce((a, b) => a + b, 0);
    return Object.fromEntries(ids.map(id => [id, total ? clean[id] * 100 / total : 100 / Math.max(1, ids.length)]));
  }

  function migrateRetiredSof(enabledSystems, weights) {
    const systems = [...new Set((enabledSystems || []).filter(name => SYSTEMS.includes(name)))];
    const retiredWeight = Math.max(0, Number(weights?.sof) || 0);
    const migrated = retiredWeight > 0;
    const remaining = systems.filter(name => name !== 'sof');
    if (migrated && remaining.length) {
      const sum = remaining.reduce((total, name) => total + Math.max(0, Number(weights?.[name]) || 0), 0);
      if (sum > 0) remaining.forEach(name => { weights[name] = 100 * Math.max(0, Number(weights?.[name]) || 0) / sum; });
      else remaining.forEach(name => { weights[name] = 100 / remaining.length; });
    }
    const cleanWeights = Object.fromEntries(SYSTEMS.map(name => [name, Math.max(0, Number(weights?.[name]) || 0)]));
    delete cleanWeights.sof;
    return { systems: remaining.length ? remaining : ['skill'], weights: cleanWeights, migrated };
  }
  function weightedPercentile(percentileBySystem, weights) {
    const normalized = normalizeWeights(Object.keys(weights), weights);
    return Object.keys(normalized).reduce((sum, id) => sum + normalized[id] * (Number(percentileBySystem[id]) || 0), 0) / 100;
  }
  function eventKey(row) { return String(row.eventId || row.eventKey || ''); }
  function isAmateurPlacement(row) {
    const text = [row.eventName, row.phaseName, row.phase, row.tournamentSlug, row.eventKey]
      .filter(Boolean).join(' ').replace(/[_-]+/g, ' ');
    return /\b(?:bracket\s*b|categoria\s*b|cat\s*b|amateur|singles\s*b|categoria\s*bits|falsa\s*b)\b/i.test(text);
  }
  function isDisqualified(row) {
    const status = [row.status, row.result, row.placementText, row.placementStatus].filter(Boolean).join(' ').toLowerCase();
    return Number(row.placement) <= 0 || row.disqualified === true || row.dq === true || /(^|\W)(dq|disqualif\w*)(\W|$)/.test(status);
  }
  function monthIndex(date, start) { return (date.getUTCFullYear() - start.getUTCFullYear()) * 12 + date.getUTCMonth() - start.getUTCMonth(); }
  function rebalanceFactor(index, horizon, strength) { return Math.max(0, Math.min(1, 1 - strength / 100 * (1 - index / Math.max(1, horizon)))); }

  function calculate(gameData, options = {}) {
    const settings = { ...DEFAULTS, ...options };
    settings.minEvents = Math.max(1, Number(settings.minEvents) || 3);
    settings.bestN = Math.max(1, Math.min(20, Number(settings.bestN) || 8));
    settings.minEntrants = Math.max(1, Number(settings.minEntrants) || 4);
    settings.qualityWinsK = Math.max(1, Number(settings.qualityWinsK) || 10);
    settings.startDate = String(settings.startDate || '');
    settings.endDate = String(settings.endDate || '');
    // Amateur brackets can share a tournament with the main event, but their
    // finishes should not count as competitive placements. Entrants DQ'd out
    // of every set keep a start.gg standing but never played, so they count
    // neither as attending the event nor as placing in it.
    const placements = (gameData.placements || []).filter(p => p.playerId && p.eventId && p.placement > 0 && !isAmateurPlacement(p) && !isDisqualified(p));
    const sets = (gameData.sets || []).filter(s => s.winnerId && s.loserId && s.eventId);
    const events = new Map();
    for (const p of placements) {
      const key = eventKey(p);
      if (!events.has(key)) events.set(key, { id: key, date: p.date || '', entrants: Number(p.entrants) || 0, placements: new Map(), name: p.tournamentName || p.eventName || '' });
      const event = events.get(key);
      event.entrants = Math.max(event.entrants, Number(p.entrants) || 0);
      event.date = event.date || p.date || '';
      event.placements.set(String(p.playerId), Number(p.placement));
    }
    for (const s of sets) {
      const key = eventKey(s);
      if (!events.has(key)) events.set(key, { id: key, date: s.date || '', entrants: 0, placements: new Map(), name: s.tournamentName || s.eventName || '' });
    }
    const eventPlayers = new Map();
    for (const [key, event] of events) eventPlayers.set(key, new Set([...event.placements.keys()]));
    for (const s of sets) {
      const players = eventPlayers.get(eventKey(s));
      players.add(String(s.winnerId)); players.add(String(s.loserId));
    }
    for (const [key, event] of events) event.entrants = Math.max(event.entrants, eventPlayers.get(key).size);

    // Players drop into an amateur bracket after losing in the main one, so on the same day
    // amateur events, and amateur sets within an event, are rated after the regular ones.
    const amateurEvents = new Set();
    for (const s of sets) if (isAmateurPlacement(s)) amateurEvents.add(eventKey(s));
    for (const s of sets) if (!isAmateurPlacement(s)) amateurEvents.delete(eventKey(s));
    const orderedEvents = [...events.values()].sort((a, b) => a.date.localeCompare(b.date)
      || Number(amateurEvents.has(a.id)) - Number(amateurEvents.has(b.id)) || a.id.localeCompare(b.id));
    const setsByEvent = new Map();
    for (const s of sets) {
      const key = eventKey(s);
      if (!setsByEvent.has(key)) setsByEvent.set(key, []);
      setsByEvent.get(key).push(s);
    }
    // Braacket parity: match timestamp first where available, then round within that event.
    for (const rows of setsByEvent.values()) rows.sort((a, b) => Number(isAmateurPlacement(a)) - Number(isAmateurPlacement(b)) || (Number(a.timestamp) || 0) - (Number(b.timestamp) || 0) || (Number(String(a.roundText || '').match(/\d+/)?.[0]) || 0) - (Number(String(b.roundText || '').match(/\d+/)?.[0]) || 0) || String(a.setId).localeCompare(String(b.setId)));

    const strength = Number(settings.rebalanceStrength) || (['rivals-of-aether', 'rivals-2'].includes(gameData.metadata?.gameSlug) ? 15 : 20);
    const dated = orderedEvents.map(e => e.date).filter(Boolean).sort();
    const firstEventDate = dated[0] || '2019-01-01';
    const lastEventDate = dated.at(-1) || firstEventDate;
    const startDate = new Date(`${firstEventDate}T00:00:00Z`);
    const eventEndDate = new Date(`${lastEventDate}T00:00:00Z`);
    // Braacket continues its monthly schedule through the end of the last
    // event year, even when that year's final event was earlier in December.
    const rebalanceEndDate = settings.endDate
      ? new Date(`${settings.endDate}T00:00:00Z`)
      : new Date(`${lastEventDate.slice(0, 4)}-12-31T00:00:00Z`);
    const endDate = rebalanceEndDate;
    const horizon = Math.max(1, monthIndex(endDate, startDate));
    const snapshotHorizon = Math.max(1, monthIndex(eventEndDate, startDate));
    let braacketSkillScores = null;
    if (settings.rebalance) {
      const RankingEngine = root.ClientRankingEngine || (typeof require === 'function' ? require('./rankings-engine.js').ClientRankingEngine : null);
      if (RankingEngine) {
        const slug = gameData.metadata?.gameSlug || '';
        const braacketSettings = { defaultStrength: strength, perGame: { [slug]: strength }, perGamePeriods: {} };
        const ranking = new RankingEngine(gameData, braacketSettings).calculate('braacket', 'historical', null, endDate.toISOString().slice(0, 10));
        braacketSkillScores = new Map((ranking.rankings || []).map(row => [String(row.playerId), Number(row.ratingScore)]));
      }
    }
    const allActive = new Set([...eventPlayers.values()].flatMap(ids => [...ids]));
    const periodEvents = orderedEvents.filter(event => (!settings.startDate || event.date >= settings.startDate) && (!settings.endDate || event.date <= settings.endDate));
    const periodIds = new Set(periodEvents.map(event => event.id));
    const active = new Set([...periodIds].flatMap(key => [...(eventPlayers.get(key) || [])]));
    const skillRebalanced = new Map(), skillFrozen = new Map(), preSkill = new Map(), skillTrace = [];
    const initial = () => ({ mu: MU, sigma: SIGMA });
    const processTrack = (ratings, rebalance, saveSnapshots = false) => {
      let previousMonth = null;
      for (const event of orderedEvents) {
        if (!event.date) continue;
        if (settings.endDate && event.date > settings.endDate) break;
        const date = new Date(`${event.date}T00:00:00Z`);
        const month = `${date.getUTCFullYear()}-${date.getUTCMonth()}`;
        if (rebalance && previousMonth !== null && month !== previousMonth) {
          const index = monthIndex(date, startDate);
          const factor = rebalanceFactor(index, snapshotHorizon, strength);
      for (const [id, rating] of ratings) {
            const next={ mu: MU + factor * (rating.mu - MU), sigma: SIGMA + factor * (rating.sigma - SIGMA) };
            if(rebalance===!!settings.rebalance&&(settings.explainPlayerIds||[settings.explainPlayerId]).some(x=>String(x||'')===id)&&(!settings.startDate||date.toISOString().slice(0,10)>=settings.startDate))skillTrace.push({playerId:id,setId:'',eventId:'',name:event.name,date:date.toISOString().slice(0,10),opponentId:'',won:null,ratingBefore:conservative(rating),ratingAfter:conservative(next),delta:conservative(next)-conservative(rating),rebalance:true});
            ratings.set(id,next);
          }
        }
        for (const id of eventPlayers.get(event.id) || []) if (!ratings.has(id)) ratings.set(id, initial());
        if (saveSnapshots) preSkill.set(event.id, new Map([...allActive].map(id => [id, conservative(ratings.get(id) || initial())])));
        for (const s of setsByEvent.get(event.id) || []) {
          const wid = String(s.winnerId), lid = String(s.loserId);
          if (!ratings.has(wid)) ratings.set(wid, initial());
          if (!ratings.has(lid)) ratings.set(lid, initial());
          const explainIds=new Set((settings.explainPlayerIds||[settings.explainPlayerId]).filter(Boolean).map(String));
          const traced=[...(explainIds.has(wid)?[{id:wid,before:ratings.get(wid),opponent:lid}]:[]),...(explainIds.has(lid)?[{id:lid,before:ratings.get(lid),opponent:wid}]:[])];
          const [w, l] = updateMatch({ ...ratings.get(wid) }, { ...ratings.get(lid) });
          ratings.set(wid, w); ratings.set(lid, l);
          if(traced.length&&rebalance===!!settings.rebalance&&(!settings.startDate||event.date>=settings.startDate))for(const row of traced){const after=row.id===wid?w:l;skillTrace.push({playerId:row.id,setId:String(s.setId||''),eventId:event.id,name:event.name,date:event.date,opponentId:row.opponent,won:wid===row.id,ratingBefore:conservative(row.before),ratingAfter:conservative(after),delta:conservative(after)-conservative(row.before)});}
        }
        previousMonth = month;
      }
    };
    processTrack(skillRebalanced, true, true);
    processTrack(skillFrozen, false);
    const eventsPlayed = new Map();
    for (const key of periodIds) for (const id of eventPlayers.get(key) || []) {
      active.add(id);
      if (!eventsPlayed.has(id)) eventsPlayed.set(id, new Set());
      eventsPlayed.get(id).add(key);
    }
    const eligible = new Set([...active].filter(id => (eventsPlayed.get(id)?.size || 0) >= settings.minEvents));
    const sysScores = Object.fromEntries(SYSTEMS.map(name => [name, new Map()]));
    const placementEventPoints = new Map();
    for (const id of active) {
      const r = (settings.rebalance ? skillRebalanced : skillFrozen).get(id) || initial();
      const braacketScore = braacketSkillScores?.get(id);
      sysScores.skill.set(id, Number.isFinite(braacketScore) ? braacketScore : Math.max(0, 200 * conservative(r)));
      sysScores.placements.set(id, 0);
      sysScores.quality_wins.set(id, 0);
      sysScores.overperformance.set(id, 0);
      sysScores.consistency.set(id, 50);
    }
    const expectationEvents = new Map(), consistencyEvents = new Map(), placementRows = new Map();
    for (const event of periodEvents) {
      const ps = [...event.placements.entries()];
      const pre = preSkill.get(event.id) || new Map();
      const entrantsBySkill = [...(eventPlayers.get(event.id) || [])].map(id => ({ id, value: pre.get(id) ?? conservative(initial()) })).sort((a, b) => b.value - a.value);
      const expectedTier = new Map(entrantsBySkill.map((x, i) => [x.id, tierIndex(i + 1)]));
      const disqualified = new Set((gameData.placements || []).filter(p => eventKey(p) === event.id && isDisqualified(p)).map(p => String(p.playerId)));
      const setEntrants = new Set((setsByEvent.get(event.id) || []).flatMap(s => [String(s.winnerId), String(s.loserId)]));
      const consistencyEntrantsBySkill = [...setEntrants].filter(id => !disqualified.has(id)).map(id => ({ id, value: pre.get(id) ?? conservative(initial()) })).sort((a,b) => b.value-a.value);
      const consistencyExpectedPlacement = new Map(consistencyEntrantsBySkill.map((x,i) => [x.id,i+1]));
      for (const [id, place] of ps) {
        if (!eligible.has(id)) continue;
        if (event.entrants >= settings.minEntrants) {
          if (!placementEventPoints.has(id)) placementEventPoints.set(id, []);
          placementEventPoints.get(id).push(placementPoints(place));
          if (!placementRows.has(id)) placementRows.set(id, []);
          placementRows.get(id).push({ eventId:event.id, name:event.name, date:event.date, placement:place, entrants:event.entrants, points:placementPoints(place) });
        }
        const d = (expectedTier.get(id) ?? tierIndex(entrantsBySkill.findIndex(x => x.id === id) + 1 || 1)) - tierIndex(place);
        if (!expectationEvents.has(id)) expectationEvents.set(id, []);
        expectationEvents.get(id).push({ d,eventId:event.id,name:event.name,date:event.date,expectedTier:expectedTier.get(id)??tierIndex(1),actualTier:tierIndex(place),expectedPlacement:entrantsBySkill.findIndex(x=>x.id===id)+1||1,actualPlacement:place });
        if (event.entrants >= settings.minEntrants && consistencyExpectedPlacement.has(id)) {
          if (!consistencyEvents.has(id)) consistencyEvents.set(id, []);
          const expectedPlacement = consistencyExpectedPlacement.get(id);
          const table = settings.consistencyThresholds?.[gameData.metadata?.gameSlug]?.table;
          const threshold=Number(table?.[String(expectedPlacement)] ?? Math.max(expectedPlacement + 2, 2 * expectedPlacement));
          consistencyEvents.get(id).push({ eventId:event.id, name:event.name, date:event.date, expectedPlacement, actualPlacement:place, threshold, onPar:place<=threshold });
        }
      }
    }
    for (const [id, points] of placementEventPoints) sysScores.placements.set(id, points.sort((a, b) => b - a).slice(0, settings.bestN).reduce((a, b) => a + b, 0));
    for (const [id, values] of expectationEvents) {
      if (!eligible.has(id)) continue;
      const n = values.length;
      if (n < Math.max(3, settings.minEvents)) { sysScores.consistency.delete(id); continue; }
      sysScores.overperformance.set(id, values.reduce((sum, x) => sum + x.d, 0) / (n + 3));
      const consistencyRows = consistencyEvents.get(id) || [];
      if (consistencyRows.length < Math.max(3, settings.minEvents)) { sysScores.consistency.delete(id); continue; }
      sysScores.consistency.set(id, consistencyScore(consistencyRows.filter(x => x.onPar).length, consistencyRows.length));
    }

    // Match-time conservative skill is captured from the internal rebalanced track's PRE-EVENT state.
    const matchOpponents = new Map();
    for (const event of periodEvents) for (const s of setsByEvent.get(event.id) || []) {
      const pre = preSkill.get(event.id) || new Map();
      const winner = String(s.winnerId), loser = String(s.loserId);
      if (!eligible.has(winner)) continue;
      const list = matchOpponents.get(winner) || [];
      list.push({ opponent: loser, setId:String(s.setId||''), rating: pre.get(loser) ?? conservative(initial()), event: event.id });
      matchOpponents.set(winner, list);
    }
    const eventSkillCohorts = new Map();
    for (const event of periodEvents) {
      const peers = [...eligible].map(pid => ({ id: pid, value: preSkill.get(event.id)?.get(pid) ?? conservative(initial()) }));
      eventSkillCohorts.set(event.id, peers);
    }
    for(const row of skillTrace){if(row.rebalance||!row.eventId)continue;const peers=eventSkillCohorts.get(row.eventId)||[],opponentValue=preSkill.get(row.eventId)?.get(row.opponentId)??conservative(initial()),playerValue=preSkill.get(row.eventId)?.get(row.playerId)??conservative(initial());row.opponentPercentileAtMatch=percentileAgainst(opponentValue,peers);row.opponentRankAtMatch=peers.length<=1?1:peers.length-row.opponentPercentileAtMatch/100*(peers.length-1);const playerPercentile=percentileAgainst(playerValue,peers);row.playerRankAtMatch=peers.length<=1?1:peers.length-playerPercentile/100*(peers.length-1);}
    for (const [id, wins] of matchOpponents) {
      const counts = new Map(), q = [];
      for (const win of wins) {
        const count = counts.get(win.opponent) || 0;
        counts.set(win.opponent, count + 1);
        const opponentSkill = preSkill.get(win.event)?.get(win.opponent) ?? conservative(initial());
        const p = percentileAgainst(opponentSkill, eventSkillCohorts.get(win.event) || []);
        q.push({ ...win, percentile:p, value:10*Math.pow(Math.max(0,(p/100-.5)/.5),1.8), skipped:count>=2 });
      }
      const candidates=q.filter(row=>!row.skipped).sort((a,b)=>b.value-a.value);
      const counted=new Set(candidates.slice(0,settings.qualityWinsK));
      for(const row of q)row.counted=counted.has(row);
      sysScores.quality_wins.set(id, q.filter(row=>row.counted).reduce((sum,row)=>sum+row.value,0));
    }
    const cohort = [...eligible];
    const systems = {};
    for (const name of SYSTEMS) {
      const rows = cohort.map(id => ({ id, value: sysScores[name].get(id) ?? 0 }));
      const ranks = averageRanks(rows), pct = percentiles(rows);
      const rankGroups=new Map();
      for(const row of rows){const rank=ranks.get(row.id);if(!rankGroups.has(rank))rankGroups.set(rank,[]);rankGroups.get(rank).push(row.id);}
      systems[name] = Object.fromEntries(rows.map(row => {const rank=ranks.get(row.id),ties=rankGroups.get(rank);return [row.id, { rawScore: row.value, rank, rankMin:rank-(ties.length-1)/2, tieCount:ties.length, percentile: name === 'quality_wins' && row.value === 0 ? 0 : (sysScores[name].has(row.id) ? pct.get(row.id) : 0) }];}));
    }
    const explainIds=[...new Set((settings.explainPlayerIds||[settings.explainPlayerId]).filter(x=>x!=null&&String(x)!=='').map(String))];
    const explains={};
    for(const explainId of explainIds){
      const placementExplain=(placementRows.get(explainId)||[]).sort((a,b)=>b.points-a.points||a.date.localeCompare(b.date));
      placementExplain.forEach((row,index)=>{row.counted=index<settings.bestN;});
      const consistency=consistencyEvents.get(explainId)||[];
      const onParCount=consistency.filter(row=>row.onPar).length;
      const scoreWith=consistencyScore(onParCount,consistency.length);
      const firstPeriod=periodEvents[0],skillStart=conservative(preSkill.get(firstPeriod?.id)?.get(explainId)??initial());
      explains[explainId]={
        placements:placementExplain,
        quality_wins:(matchOpponents.get(explainId)||[]).map(win=>{
          const opponentSkill=preSkill.get(win.event)?.get(win.opponent)??conservative(initial());
          const peers=eventSkillCohorts.get(win.event)||[],p=percentileAgainst(opponentSkill,peers);
          return {...win,eventId:win.event,name:events.get(win.event)?.name||'',date:events.get(win.event)?.date||'',opponentId:win.opponent,opponentPercentileAtMatch:p,opponentRankAtMatch:peers.length<=1?1:peers.length-p/100*(peers.length-1),value:10*Math.pow(Math.max(0,(p/100-.5)/.5),1.8)};
        }).reduce((list,row)=>{const n=list.filter(x=>x.opponentId===row.opponentId).length;row.skipped=n>=2;list.push(row);return list;},[]),
        consistency:consistency.map(row=>({...row,scoreDelta:scoreWith-consistencyScore(onParCount-(row.onPar?1:0),Math.max(0,consistency.length-1))})),
        onParCount,eventCount:consistency.length,
        overperformance:expectationEvents.get(explainId)||[],
        skill:{start:Math.max(0,200*skillStart),peak:Math.max(0,200*skillStart,...skillTrace.filter(row=>row.playerId===explainId).map(row=>200*row.ratingAfter)),current:Math.max(0,200*conservative((settings.rebalance?skillRebalanced:skillFrozen).get(explainId)||initial())),movementLabel:'Rating movement',sets:skillTrace.filter(row=>row.playerId===explainId)}
      };
      explains[explainId].placements.forEach(row=>{row.counted=row.counted&&row.entrants>=settings.minEntrants;});
      const qualityCandidates=explains[explainId].quality_wins.filter(row=>!row.skipped).sort((a,b)=>b.value-a.value);
      const countedQuality=new Set(qualityCandidates.slice(0,settings.qualityWinsK));
      explains[explainId].quality_wins.forEach(row=>{row.counted=countedQuality.has(row);});
    }
    return { systems, eligible: cohort.length, players: active.size, minEvents: settings.minEvents, eventCount: periodEvents.length, ...(explainIds.length?{explain:explains[explainIds[0]],explains}:{}) };
  }

  // The Explorer's default Overall configuration. Overperformance is available
  // but disabled by default (weight 0).
  const DEFAULT_WEIGHTS = { skill: 45, placements: 20, quality_wins: 25, overperformance: 0, consistency: 10 };

  // Builds the Explorer leaderboard from a calculate() result: per-system
  // competition ranks by raw score, the weighted-percentile Overall score and
  // its competition rank. Shared by the Explorer UI and the impact exporter.
  function leaderboard(result, weights = DEFAULT_WEIGHTS, enabled = SYSTEMS.filter(id => Number(weights[id]) > 0)) {
    const active = SYSTEMS.filter(id => enabled.includes(id));
    const ids = Object.keys(result?.systems?.skill || {});
    const totalWeight = active.reduce((sum, id) => sum + (Number(weights[id]) || 0), 0);
    const rankMaps = Object.fromEntries(SYSTEMS.map(sys => {
      const scores = ids.map(id => ({ id, value: result.systems[sys]?.[id]?.rawScore ?? 0 })).sort((a, b) => b.value - a.value);
      const map = new Map();
      let previous = null, rank = 0;
      scores.forEach((row, index) => { if (index === 0 || row.value !== previous) rank = index + 1; map.set(row.id, rank); previous = row.value; });
      return [sys, map];
    }));
    const rows = ids.map(id => {
      const scores = Object.fromEntries(SYSTEMS.map(sys => {
        const score = result.systems[sys]?.[id] || { rawScore: 0, percentile: 0 };
        return [sys, { ...score, rank: rankMaps[sys].get(id) ?? null }];
      }));
      const overall = active.reduce((sum, sys) => sum + scores[sys].percentile * (Number(weights[sys]) || 0), 0) / Math.max(1, totalWeight);
      return { id, overall, scores };
    });
    rows.sort((a, b) => b.overall - a.overall || b.scores.skill.rawScore - a.scores.skill.rawScore || a.id.localeCompare(b.id));
    let priorOverall = null, overallRank = 0;
    rows.forEach((row, index) => {
      if (index === 0 || row.overall !== priorOverall) overallRank = index + 1;
      row.overallRank = active.length === 1 ? row.scores[active[0]].rank : overallRank;
      priorOverall = row.overall;
    });
    return rows;
  }

  const api = { SYSTEMS, DEFAULTS, DEFAULT_WEIGHTS, leaderboard, tierIndex, consistencyOnPar, consistencyScore, percentileAgainst, placementPoints, qualityWinScore, normalizeWeights, migrateRetiredSof, weightedPercentile, calculate };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.RankingExplorerEngine = api;
})(typeof window !== 'undefined' ? window : globalThis);
