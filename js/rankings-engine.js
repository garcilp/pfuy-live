/**
 * rankings-engine.js
 * Client-side rankings calculation engine matching scripts/rankings_calculator.py (v2.8.0)
 * Allows computing Glicko-2, Braacket TrueSkill, SoF, Quality Wins, Consistency, and Power Rankings
 * purely from static JSON files (data/rankings/data/<game>.json).
 */

(function (global) {
  'use strict';

  const ALGORITHM_VERSION = '2.8.0';
  const BRAACKET_STRENGTH = 20.0;
  const BRAACKET_POINT_SCALE = 200.0;
  const TRUESKILL_MU = 25.0;
  const TRUESKILL_SIGMA = 25.0 / 3.0;
  const TRUESKILL_BETA = 25.0 / 6.0;
  const TRUESKILL_TAU = 25.0 / 300.0;
  const TRUESKILL_DRAW_PROBABILITY = 0.1;
  const TRUESKILL_DRAW_MARGIN_Z = 0.12566134685507413; // NormalDist.inv_cdf((1 + 0.1) / 2)

  function parseIsoDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const [year, month, day] = value.split('-').map(Number);
    return new Date(Date.UTC(year, month - 1, day));
  }

  function isoDate(date) {
    return date.toISOString().slice(0, 10);
  }

  function monthEndDate(year, month) {
    return new Date(Date.UTC(year, month, 0));
  }

  function braacketMonthIndex(date, startDate) {
    return (date.getUTCFullYear() - startDate.getUTCFullYear()) * 12 + date.getUTCMonth() - startDate.getUTCMonth();
  }

  function getMontevideoToday() {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Montevideo', year: 'numeric', month: '2-digit', day: '2-digit'
    }).formatToParts(new Date());
    const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
    return parseIsoDate(`${values.year}-${values.month}-${values.day}`);
  }

  function braacketRebalanceFactor(monthIndex, horizonMonths, strength = BRAACKET_STRENGTH) {
    const horizon = Math.max(1, Number(horizonMonths) || 1);
    const factor = 1 - (Number(strength) / 100) * (1 - Number(monthIndex) / horizon);
    return Math.min(1, Math.max(0, factor));
  }

  function eventHasTakenPlace(item, nowTimestamp = Math.floor(Date.now() / 1000)) {
    const eventDate = item && item.date;
    if (!eventDate) return true;
    if (typeof eventDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(eventDate)) return false;
    const today = new Date(nowTimestamp * 1000).toISOString().slice(0, 10);
    if (eventDate < today) return true;
    if (eventDate > today) return false;
    const timestamp = Number(item.timestamp);
    return Number.isFinite(timestamp) && timestamp > 0 && timestamp <= nowTimestamp;
  }

  function decomposeFloat(val) {
    const buf = new ArrayBuffer(8);
    const f64 = new Float64Array(buf);
    const u32 = new Uint32Array(buf);
    f64[0] = val;
    const hi = u32[1];
    const lo = u32[0];
    const sign = (hi >>> 31) === 1 ? -1n : 1n;
    const expBits = (hi >>> 20) & 0x7ff;
    let mantissa = (BigInt(hi & 0xfffff) << 32n) | BigInt(lo);
    if (expBits === 0) {
      if (mantissa === 0n) return { sign, mantissa: 0n, exp: 0 };
      return { sign, mantissa, exp: -1074 };
    } else {
      mantissa |= 1n << 52n;
      return { sign, mantissa, exp: expBits - 1023 - 52 };
    }
  }

  // Exact Python 3 float round(val, ndigits) implementation
  function pyRound(val, ndigits = 0) {
    if (val === null || val === undefined || isNaN(val)) return val;
    if (val === 0) return 0;
    const { sign, mantissa, exp } = decomposeFloat(val);
    if (!mantissa) return 0;

    const nBig = BigInt(ndigits);
    const fivePow = 5n ** nBig;
    const totalExp = BigInt(exp) + nBig;

    let num, den;
    if (totalExp >= 0n) {
      num = mantissa * (2n ** totalExp) * fivePow;
      den = 1n;
    } else {
      num = mantissa * fivePow;
      den = 2n ** (-totalExp);
    }

    let q = num / den;
    let r = num % den;

    const doubledR = 2n * r;
    if (doubledR > den) {
      q += 1n;
    } else if (doubledR === den) {
      if (q % 2n !== 0n) {
        q += 1n;
      }
    }

    const qNum = Number(q);
    const divisor = Math.pow(10, ndigits);
    return Number(sign) * (qNum / divisor);
  }

  // Python 3.12 Neumaier summation matching builtin sum() on floats
  function pySum(iterable) {
    let sum = 0.0;
    let c = 0.0;
    for (const x of iterable) {
      const t = sum + x;
      if (Math.abs(sum) >= Math.abs(x)) {
        c += (sum - t) + x;
      } else {
        c += (x - t) + sum;
      }
      sum = t;
    }
    return sum + c;
  }

  class Glicko2Calculator {
    constructor(r0 = 1500.0, rd0 = 350.0, vol0 = 0.06, tau = 0.5) {
      this.r0 = r0;
      this.rd0 = rd0;
      this.vol0 = vol0;
      this.tau = tau;
      this.scale = 173.7178;
    }

    initialRating() {
      return { r: this.r0, rd: this.rd0, vol: this.vol0 };
    }

    conservativeScore(r, rd) {
      return r - 2.0 * rd;
    }

    toGlicko2Scale(r, rd) {
      return [(r - this.r0) / this.scale, rd / this.scale];
    }

    toOriginalScale(mu, phi) {
      return [mu * this.scale + this.r0, phi * this.scale];
    }

    g(phi) {
      return 1.0 / Math.sqrt(1.0 + 3.0 * (phi ** 2) / (Math.PI ** 2));
    }

    E(mu, muJ, phiJ) {
      return 1.0 / (1.0 + Math.exp(-this.g(phiJ) * (mu - muJ)));
    }

    expectedScoreOriginal(r1, rd1, r2, rd2) {
      const [mu1, phi1] = this.toGlicko2Scale(r1, rd1);
      const [mu2, phi2] = this.toGlicko2Scale(r2, rd2);
      return this.E(mu1, mu2, phi2);
    }

    updatePeriod(r, rd, vol, matches) {
      const [mu, phi] = this.toGlicko2Scale(r, rd);

      if (!matches || matches.length === 0) {
        const phiPrime = Math.sqrt(phi ** 2 + vol ** 2);
        const [rPrime, rdPrime] = this.toOriginalScale(mu, phiPrime);
        return { r: rPrime, rd: Math.min(rdPrime, this.rd0), vol: vol };
      }

      let vInv = 0.0;
      let deltaSum = 0.0;

      for (const [oppR, oppRd, outcomeS] of matches) {
        const [oppMu, oppPhi] = this.toGlicko2Scale(oppR, oppRd);
        const gOpp = this.g(oppPhi);
        const eOpp = this.E(mu, oppMu, oppPhi);

        vInv += (gOpp ** 2) * eOpp * (1.0 - eOpp);
        deltaSum += gOpp * (outcomeS - eOpp);
      }

      const v = 1.0 / vInv;
      const delta = v * deltaSum;

      const a = Math.log(vol ** 2);

      const f = (x) => {
        const ex = Math.exp(x);
        const d2 = delta ** 2;
        const p2 = phi ** 2;
        const num = ex * (d2 - p2 - v - ex);
        const den = 2.0 * ((p2 + v + ex) ** 2);
        return (num / den) - ((x - a) / (this.tau ** 2));
      };

      let A = a;
      let B;
      if ((delta ** 2) > (phi ** 2) + v) {
        B = Math.log((delta ** 2) - (phi ** 2) - v);
      } else {
        let k = 1;
        while (f(a - k * this.tau) < 0) {
          k += 1;
        }
        B = a - k * this.tau;
      }

      let fA = f(A);
      let fB = f(B);

      while (Math.abs(B - A) > 1e-6) {
        const C = A + (A - B) * fA / (fB - fA);
        const fC = f(C);
        if (fC * fB <= 0) {
          A = B;
          fA = fB;
        } else {
          fA = fA / 2.0;
        }
        B = C;
        fB = fC;
      }

      const newVol = Math.exp(A / 2.0);

      const phiStar = Math.sqrt(phi ** 2 + newVol ** 2);
      const phiPrime = 1.0 / Math.sqrt((1.0 / (phiStar ** 2)) + (1.0 / v));
      const muPrime = mu + (phiPrime ** 2) * deltaSum;

      const [rPrime, rdPrime] = this.toOriginalScale(muPrime, phiPrime);

      return { r: rPrime, rd: Math.min(rdPrime, this.rd0), vol: newVol };
    }
  }

  class TrueSkill1v1Calculator {
    constructor(mu = TRUESKILL_MU, sigma = TRUESKILL_SIGMA, beta = TRUESKILL_BETA, tau = TRUESKILL_TAU) {
      this.mu = mu;
      this.sigma = sigma;
      this.beta = beta;
      this.tau = tau;
    }

    initialRating() {
      return { mu: this.mu, sigma: this.sigma };
    }

    conservativeScore(rating) {
      return rating.mu - 3 * rating.sigma;
    }

    vW(value) {
      let v;
      if (value < -8) {
        const tail = -value;
        v = tail + 1 / tail - 2 / (tail ** 3);
      } else {
        const cdf = 0.5 * (1 + erf(value / Math.SQRT2));
        v = Math.exp(-0.5 * value * value) / Math.sqrt(2 * Math.PI) / Math.max(cdf, 1e-300);
      }
      const w = v * (v + value);
      return [v, Math.min(1, Math.max(0, w))];
    }

    updateMatch(winner, loser) {
      const winnerSigma = Math.sqrt(winner.sigma ** 2 + this.tau ** 2);
      const loserSigma = Math.sqrt(loser.sigma ** 2 + this.tau ** 2);
      const c = Math.sqrt(2 * this.beta ** 2 + winnerSigma ** 2 + loserSigma ** 2);
      // Match the Python TrueSkill package default: draw_probability=0.1.
      // Decisive wins still use the draw margin in the truncation calculation.
      const drawMargin = TRUESKILL_DRAW_MARGIN_Z * Math.SQRT2 * this.beta;
      const [v, w] = this.vW((winner.mu - loser.mu - drawMargin) / c);
      const winnerVar = winnerSigma ** 2;
      const loserVar = loserSigma ** 2;
      return [
        {
          mu: winner.mu + winnerVar / c * v,
          sigma: Math.sqrt(Math.max(1e-12, winnerVar * (1 - winnerVar / (c ** 2) * w)))
        },
        {
          mu: loser.mu - loserVar / c * v,
          sigma: Math.sqrt(Math.max(1e-12, loserVar * (1 - loserVar / (c ** 2) * w)))
        }
      ];
    }
  }

  // Standard normal error function (Abramowitz-Stegun approximation).
  function erf(value) {
    const sign = value < 0 ? -1 : 1;
    const x = Math.abs(value);
    const t = 1 / (1 + 0.3275911 * x);
    const polynomial = (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t;
    return sign * (1 - polynomial * Math.exp(-x * x));
  }

  function textId(val) {
    if (val === null || val === undefined) return '';
    return String(val).trim();
  }

  function buildTournamentDateMaps(sets, placements) {
    const eventDates = {};
    const tourneyDates = {};

    for (const p of placements) {
      const eid = textId(p.eventId);
      const tslug = p.tournamentSlug;
      const pDate = p.date;
      if (eid && pDate) {
        eventDates[eid] = pDate;
      }
      if (tslug && pDate) {
        if (!tourneyDates[tslug] || pDate < tourneyDates[tslug]) {
          tourneyDates[tslug] = pDate;
        }
      }
    }

    for (const s of sets) {
      const eid = textId(s.eventId);
      const tslug = s.tournamentSlug;
      const sDate = s.date;
      if (eid && sDate && !eventDates[eid]) {
        eventDates[eid] = sDate;
      }
      if (tslug && sDate && !tourneyDates[tslug]) {
        tourneyDates[tslug] = sDate;
      }
    }

    return { eventDates, tourneyDates };
  }

  function getTournamentDate(item, eventDates, tourneyDates) {
    const eid = textId(item.eventId);
    if (eid && eventDates[eid]) {
      return eventDates[eid];
    }
    const tslug = item.tournamentSlug;
    if (tslug && tourneyDates[tslug]) {
      return tourneyDates[tslug];
    }
    return item.date;
  }

  function filterTournamentDataset(sets, placements, mode, startDate, endDate) {
    if (mode === 'historical') {
      return { prePeriodSets: [], periodSets: [...sets], periodPlacements: [...placements] };
    }

    const { eventDates, tourneyDates } = buildTournamentDateMaps(sets, placements);

    if (mode === 'period_only') {
      if (!startDate && !endDate) {
        throw new Error('Period-only mode requires a start date, end date, or date range.');
      }
      if (startDate && endDate && startDate > endDate) {
        throw new Error('Start date must be before or on end date.');
      }

      const periodSets = [];
      for (const s of sets) {
        const d = getTournamentDate(s, eventDates, tourneyDates);
        if (startDate && d && d < startDate) continue;
        if (endDate && d && d > endDate) continue;
        periodSets.push(s);
      }

      const periodPlacements = [];
      for (const p of placements) {
        const d = getTournamentDate(p, eventDates, tourneyDates);
        if (startDate && d && d < startDate) continue;
        if (endDate && d && d > endDate) continue;
        periodPlacements.push(p);
      }

      return { prePeriodSets: [], periodSets, periodPlacements };
    } else if (mode === 'period_performance') {
      if (!startDate) {
        throw new Error('Period performance mode requires a start date.');
      }
      if (startDate && endDate && startDate > endDate) {
        throw new Error('Start date must be before or on end date.');
      }

      const prePeriodSets = [];
      const periodSets = [];
      for (const s of sets) {
        const d = getTournamentDate(s, eventDates, tourneyDates);
        if (d && d < startDate) {
          prePeriodSets.push(s);
        } else if (!endDate || (d && d <= endDate)) {
          periodSets.push(s);
        }
      }

      const periodPlacements = [];
      for (const p of placements) {
        const d = getTournamentDate(p, eventDates, tourneyDates);
        if (d && d >= startDate && (!endDate || d <= endDate)) {
          periodPlacements.push(p);
        }
      }

      return { prePeriodSets, periodSets, periodPlacements };
    } else {
      throw new Error(`Unknown calculation mode: ${mode}`);
    }
  }

  class ClientRankingEngine {
    constructor(gameData, braacketSettings = {}) {
      this.gameData = gameData || { sets: [], placements: [], latestTags: {}, metadata: {} };
      this.braacketSettings = braacketSettings && typeof braacketSettings === 'object' ? braacketSettings : {};
      this.sets = (this.gameData.sets || []).filter(item => eventHasTakenPlace(item));
      this.placements = (this.gameData.placements || []).filter(item => eventHasTakenPlace(item));
      this.latestTags = this.gameData.latestTags || {};
      this.gameSlug = (this.gameData.metadata && this.gameData.metadata.gameSlug) || '';
      this.glickoCalc = new Glicko2Calculator();
    }

    _computePreMatchGlickoRatings(evalSets) {
      const calc = this.glickoCalc;
      const ratings = new Map();

      const getRating = (pid) => {
        if (!ratings.has(pid)) {
          ratings.set(pid, calc.initialRating());
        }
        return ratings.get(pid);
      };

      const eventSetsMap = new Map();
      for (const s of evalSets) {
        const eid = s.eventId;
        if (!eventSetsMap.has(eid)) {
          eventSetsMap.set(eid, []);
        }
        eventSetsMap.get(eid).push(s);
      }

      const preMatchRatings = new Map();
      const eventFieldStrengths = {};

      for (const [eId, eSets] of eventSetsMap.entries()) {
        const eventPlayers = new Set();
        for (const s of eSets) {
          eventPlayers.add(s.winnerId);
          eventPlayers.add(s.loserId);
        }

        const playerMatches = new Map();
        const setPreSnapshots = new Map();

        for (const s of eSets) {
          const wId = s.winnerId;
          const lId = s.loserId;
          const wRat = getRating(wId);
          const lRat = getRating(lId);

          setPreSnapshots.set(`${s.setId}_${wId}`, { ...wRat });
          setPreSnapshots.set(`${s.setId}_${lId}`, { ...lRat });

          if (!playerMatches.has(wId)) playerMatches.set(wId, []);
          playerMatches.get(wId).push([lRat.r, lRat.rd, 1.0]);

          if (!playerMatches.has(lId)) playerMatches.set(lId, []);
          playerMatches.get(lId).push([wRat.r, wRat.rd, 0.0]);
        }

        for (const [k, v] of setPreSnapshots.entries()) {
          preMatchRatings.set(k, v);
        }

        if (eventPlayers.size > 0) {
          let sumR = 0;
          for (const pid of eventPlayers) {
            sumR += getRating(pid).r;
          }
          eventFieldStrengths[eId] = sumR / eventPlayers.size;
        }

        for (const [pid, pM] of playerMatches.entries()) {
          const cur = ratings.get(pid);
          ratings.set(pid, calc.updatePeriod(cur.r, cur.rd, cur.vol, pM));
        }
      }

      return { preMatchRatings, eventFieldStrengths };
    }

    calculateGlicko2(prePeriodSets, periodSets, mode = 'historical', startDate = null, endDate = null, targetPlayerId = null) {
      if (!periodSets) {
        periodSets = prePeriodSets;
        prePeriodSets = [];
      }
      const calc = this.glickoCalc;

      const prePeriodEvents = new Map();
      for (const s of prePeriodSets) {
        if (!prePeriodEvents.has(s.eventId)) prePeriodEvents.set(s.eventId, []);
        prePeriodEvents.get(s.eventId).push(s);
      }

      const periodEvents = new Map();
      for (const s of periodSets) {
        if (!periodEvents.has(s.eventId)) periodEvents.set(s.eventId, []);
        periodEvents.get(s.eventId).push(s);
      }

      const ratings = new Map();
      const stats = new Map();
      const baselineRatings = new Map();
      const diagnosticHistory = new Map();

      const getRating = (pid) => {
        if (!ratings.has(pid)) {
          ratings.set(pid, calc.initialRating());
          stats.set(pid, { wins: 0, losses: 0, matches: 0, events: new Set() });
        }
        return ratings.get(pid);
      };

      const processEventMap = (eventMap, isPeriod) => {
        for (const [eId, eSets] of eventMap.entries()) {
          const playerMatches = new Map();
          const setPreScores = {};

          for (const s of eSets) {
            const wId = s.winnerId;
            const lId = s.loserId;

            const wRat = getRating(wId);
            const lRat = getRating(lId);

            setPreScores[s.setId] = {
              [wId]: [wRat, calc.conservativeScore(wRat.r, wRat.rd)],
              [lId]: [lRat, calc.conservativeScore(lRat.r, lRat.rd)]
            };

            if (!playerMatches.has(wId)) playerMatches.set(wId, []);
            playerMatches.get(wId).push([lRat.r, lRat.rd, 1.0]);

            if (!playerMatches.has(lId)) playerMatches.set(lId, []);
            playerMatches.get(lId).push([wRat.r, wRat.rd, 0.0]);

            if (isPeriod) {
              const wStat = stats.get(wId);
              const lStat = stats.get(lId);
              wStat.wins += 1;
              wStat.matches += 1;
              lStat.losses += 1;
              lStat.matches += 1;
              wStat.events.add(eId);
              lStat.events.add(eId);
            }
          }

          const newRatings = new Map();
          for (const [pid, pM] of playerMatches.entries()) {
            const pRat = ratings.get(pid);
            newRatings.set(pid, calc.updatePeriod(pRat.r, pRat.rd, pRat.vol, pM));
          }

          for (const [pid, newRat] of newRatings.entries()) {
            ratings.set(pid, newRat);
          }

          if (isPeriod || targetPlayerId) {
            for (const s of eSets) {
              const wId = s.winnerId;
              const lId = s.loserId;
              const wPreScore = setPreScores[s.setId][wId][1];
              const lPreScore = setPreScores[s.setId][lId][1];

              const wPost = calc.conservativeScore(ratings.get(wId).r, ratings.get(wId).rd);
              const lPost = calc.conservativeScore(ratings.get(lId).r, ratings.get(lId).rd);

              const items = [
                [wId, true, wPreScore, wPost, lId, lPreScore],
                [lId, false, lPreScore, lPost, wId, wPreScore]
              ];

              for (const [pid, isWin, pre, post, oppId, oppPre] of items) {
                if (targetPlayerId === null || pid === targetPlayerId) {
                  const trace = {
                    setId: s.setId,
                    event: `${s.tournamentName} · ${s.eventName}`,
                    eventKey: s.eventKey,
                    tournamentSlug: s.tournamentSlug,
                    date: s.date,
                    phase: s.phaseName,
                    round: s.roundText,
                    opponentId: oppId,
                    opponentTag: this.latestTags[oppId] || `Player ${oppId}`,
                    opponentPreRating: pyRound(oppPre, 1),
                    outcome: isWin ? 'win' : 'loss',
                    preScore: pyRound(pre, 1),
                    postScore: pyRound(post, 1),
                    change: pyRound(post - pre, 1),
                    eventPreScore: pyRound(setPreScores[s.setId][pid][1], 1),
                    eventPostScore: pyRound(post, 1),
                    eventChange: pyRound(post - setPreScores[s.setId][pid][1], 1)
                  };
                  if (!diagnosticHistory.has(pid)) diagnosticHistory.set(pid, []);
                  diagnosticHistory.get(pid).push(trace);
                }
              }
            }
          }
        }
      };

      if (mode === 'period_performance') {
        processEventMap(prePeriodEvents, false);
        for (const [pid, r] of ratings.entries()) {
          baselineRatings.set(pid, calc.conservativeScore(r.r, r.rd));
        }
      }

      processEventMap(periodEvents, true);

      const rankings = [];
      for (const [pid, r] of ratings.entries()) {
        const pStat = stats.get(pid);
        if (pStat.matches === 0 && mode !== 'historical') {
          continue;
        }

        const score = pyRound(calc.conservativeScore(r.r, r.rd), 1);
        const rawBase = baselineRatings.has(pid)
          ? baselineRatings.get(pid)
          : (mode === 'period_only' ? 0.0 : calc.conservativeScore(calc.r0, calc.rd0));
        const baseScore = pyRound(rawBase, 1);
        const change = mode === 'period_performance'
          ? pyRound(score - baseScore, 1)
          : (mode === 'period_only' ? 0.0 : pyRound(score - baseScore, 1));

        rankings.push({
          playerId: pid,
          playerTag: this.latestTags[pid] || `Player ${pid}`,
          score: score,
          rating: pyRound(r.r, 1),
          rd: pyRound(r.rd, 1),
          volatility: pyRound(r.vol, 4),
          baselineScore: baseScore,
          change: change,
          matches: pStat.matches,
          wins: pStat.wins,
          losses: pStat.losses,
          winRate: pyRound(100.0 * pStat.wins / Math.max(1, pStat.matches), 1),
          events: pStat.events.size
        });
      }

      // Python stable sort on score descending
      rankings.sort((a, b) => b.score - a.score);
      rankings.forEach((item, idx) => {
        item.rank = idx + 1;
      });

      const totalSetsConsidered = periodSets.length;

      const result = {
        gameSlug: this.gameSlug,
        system: 'glicko2',
        mode: mode,
        startDate: startDate,
        endDate: endDate,
        totalPlayers: rankings.length,
        totalResultsConsidered: totalSetsConsidered,
        rankings: rankings,
        algorithm: {
          version: ALGORITHM_VERSION,
          name: 'Glicko-2',
          description: 'Measures player skill ratings (r, RD, volatility). Conservative rating = r - 2*RD.',
          limitations: 'Measures skill rating rather than cumulative event achievements or individual match closeness.',
          parameters: {
            initialRating: calc.r0,
            initialRD: calc.rd0,
            initialVolatility: calc.vol0,
            tau: calc.tau,
            formula: 'r - 2 * RD'
          }
        }
      };

      if (targetPlayerId) {
        const pRank = rankings.find(it => it.playerId === targetPlayerId) || null;
        const pHist = diagnosticHistory.get(targetPlayerId) || [];
        const pR = ratings.get(targetPlayerId) || calc.initialRating();
        const pStat = stats.get(targetPlayerId) || { wins: 0, losses: 0, matches: 0 };
        const finalSc = pRank ? pyRound(pRank.score, 1) : null;

        const algParams = {
          tau: calc.tau,
          initialRating: calc.r0,
          initialRD: calc.rd0,
          formula: 'Conservative Rating = Rating (r) - 2 * Rating Deviation (RD)'
        };
        const breakdownDict = {
          rating: pyRound(pR.r, 1),
          rd: pyRound(pR.rd, 1),
          volatility: pyRound(pR.vol, 4),
          conservativeScore: finalSc,
          baselineScore: pRank ? pRank.baselineScore : (mode === 'period_performance' ? pyRound(rawBase, 1) : null),
          change: pRank ? pRank.change : (mode === 'period_performance' ? pyRound(change, 1) : null),
          matches: pStat.matches,
          wins: pStat.wins,
          losses: pStat.losses
        };

        result.diagnostic = {
          context: {
            playerId: targetPlayerId,
            canonicalPlayerId: targetPlayerId,
            playerTag: this.latestTags[targetPlayerId] || `Player ${targetPlayerId}`,
            gameSlug: this.gameSlug,
            system: 'glicko2',
            mode: mode,
            startDate: startDate,
            endDate: endDate,
            finalScore: finalSc,
            rank: pRank ? pRank.rank : null,
            totalResultsConsidered: totalSetsConsidered,
            totalResultsIncluded: pStat.matches
          },
          playerId: targetPlayerId,
          playerTag: this.latestTags[targetPlayerId] || `Player ${targetPlayerId}`,
          playerRank: pRank ? pRank.rank : null,
          finalScore: finalSc,
          totalMatches: pStat.matches,
          wins: pStat.wins,
          losses: pStat.losses,
          algorithmParameters: algParams,
          breakdown: breakdownDict,
          evidence: {
            tournaments: [],
            matches: pHist
          },
          history: pHist,
          events: [],
          summary: {
            system: 'glicko2',
            mode: mode,
            startDate: startDate,
            endDate: endDate,
            formula: 'Conservative Rating = Rating (r) - 2 * Rating Deviation (RD)',
            parameters: algParams,
            breakdown: breakdownDict
          }
        };
      }

      return result;
    }

    calculateBraacket(prePeriodSets, periodSets, mode = 'historical', startDate = null, endDate = null, targetPlayerId = null) {
      if (!periodSets) {
        periodSets = prePeriodSets;
        prePeriodSets = [];
      }
      const calc = new TrueSkill1v1Calculator();
      const configuredStrength = Number(this.braacketSettings.perGame?.[this.gameSlug] ?? this.braacketSettings.defaultStrength ?? BRAACKET_STRENGTH);
      const rebalanceStrength = Number.isFinite(configuredStrength) && configuredStrength >= 0 && configuredStrength <= 100
        ? configuredStrength : BRAACKET_STRENGTH;
      const ratings = new Map();
      const stats = new Map();
      const baselineScores = new Map();
      const matchHistory = new Map();
      const rebalanceHistory = [];
      const today = getMontevideoToday();
      const { eventDates, tourneyDates } = buildTournamentDateMaps(prePeriodSets.concat(periodSets), []);
      const normalizedDate = item => parseIsoDate(getTournamentDate(item, eventDates, tourneyDates));
      const observedDates = prePeriodSets.concat(periodSets).map(normalizedDate).filter(Boolean).map(isoDate).sort();
      const configuredPeriod = this.braacketSettings.perGamePeriods?.[this.gameSlug] || {};
      let periodStart = parseIsoDate(configuredPeriod.startDate) || parseIsoDate(observedDates[0]) || parseIsoDate('2019-01-01');
      let periodEnd = parseIsoDate(configuredPeriod.endDate) || parseIsoDate(observedDates[observedDates.length - 1]) || periodStart;
      if (mode !== 'period_performance' && startDate) periodStart = parseIsoDate(startDate) || periodStart;
      if (endDate) periodEnd = parseIsoDate(endDate) || periodEnd;
      if (periodEnd < periodStart) periodEnd = periodStart;
      const horizonMonths = Math.max(1, braacketMonthIndex(periodEnd, periodStart));
      const periodMonthEnd = monthEndDate(periodEnd.getUTCFullYear(), periodEnd.getUTCMonth() + 1);
      const replayEnd = periodMonthEnd < today ? periodMonthEnd : today;

      let cursorYear = periodStart.getUTCFullYear();
      let cursorMonth = periodStart.getUTCMonth() + 1;
      const nextMonthEnd = () => monthEndDate(cursorYear, cursorMonth);
      const advanceMonth = () => {
        cursorMonth += 1;
        if (cursorMonth > 12) {
          cursorYear += 1;
          cursorMonth = 1;
        }
      };

      const scoreForRating = rating => Math.max(0, BRAACKET_POINT_SCALE * calc.conservativeScore(rating));

      const getRating = (pid) => {
        if (!ratings.has(pid)) {
          ratings.set(pid, calc.initialRating());
          stats.set(pid, { wins: 0, losses: 0, matches: 0, events: new Set() });
        }
        return ratings.get(pid);
      };

      const applyMonthlyRebalancesBefore = (cutoff, inclusive = false) => {
        while (true) {
          const monthEnd = nextMonthEnd();
          if (monthEnd > replayEnd || (inclusive ? monthEnd > cutoff : monthEnd >= cutoff)) break;
          const monthIndex = (cursorYear - periodStart.getUTCFullYear()) * 12 + cursorMonth - 1 - periodStart.getUTCMonth();
          const factor = braacketRebalanceFactor(monthIndex, horizonMonths, rebalanceStrength);
          for (const [pid, rating] of ratings.entries()) {
            const oldScore = scoreForRating(rating);
            const rebalancedRating = {
              mu: TRUESKILL_MU + factor * (rating.mu - TRUESKILL_MU),
              sigma: TRUESKILL_SIGMA + factor * (rating.sigma - TRUESKILL_SIGMA)
            };
            ratings.set(pid, rebalancedRating);
            const newScore = scoreForRating(rebalancedRating);
            if (pid === targetPlayerId) {
              rebalanceHistory.push({
                date: isoDate(monthEnd),
                monthIndex,
                factor: pyRound(factor, 8),
                preScore: pyRound(oldScore, 2),
                postScore: pyRound(newScore, 2),
                change: pyRound(newScore - oldScore, 2)
              });
            }
          }
          advanceMonth();
        }
      };

      const orderedDateGroups = (sets) => {
        const valid = [];
        sets.forEach((item, index) => {
          const date = getTournamentDate(item, eventDates, tourneyDates);
          const parsedDate = parseIsoDate(date);
          if (!parsedDate || parsedDate < periodStart || parsedDate > replayEnd) return;
          const roundMatch = String(item.roundText || '').match(/\d+/);
          valid.push({
            item,
            date,
            // Players drop into an amateur bracket after losing in the main one: rate those sets last that day.
            amateur: /\b(?:bracket\s*b|categoria\s*b|cat\s*b|amateur|singles\s*b|categoria\s*bits|falsa\s*b)\b/i
              .test([item.eventName, item.phaseName, item.tournamentSlug, item.eventKey].filter(Boolean).join(' ').replace(/[_-]+/g, ' ')) ? 1 : 0,
            timestamp: Number(item.timestamp) || 0,
            phase: String(item.phaseName || ''),
            round: roundMatch ? Number(roundMatch[0]) : 0,
            setId: String(item.setId || ''),
            index
          });
        });
        valid.sort((a, b) => a.date.localeCompare(b.date) || a.amateur - b.amateur || a.timestamp - b.timestamp ||
          a.phase.localeCompare(b.phase) || a.round - b.round || a.setId.localeCompare(b.setId) || a.index - b.index);
        const groups = new Map();
        valid.forEach(row => {
          if (!groups.has(row.date)) groups.set(row.date, []);
          groups.get(row.date).push(row.item);
        });
        return groups;
      };

      const processSets = (sets, isPeriod) => {
        for (const [date, daySets] of orderedDateGroups(sets).entries()) {
          const eventDate = parseIsoDate(date);
          applyMonthlyRebalancesBefore(eventDate, false);
          for (const item of daySets) {
            const winnerId = textId(item.winnerId);
            const loserId = textId(item.loserId);
            if (!winnerId || !loserId || winnerId === loserId) continue;

            const winnerBefore = { ...getRating(winnerId) };
            const loserBefore = { ...getRating(loserId) };
            const winnerPreScore = calc.conservativeScore(winnerBefore);
            const loserPreScore = calc.conservativeScore(loserBefore);
            const [winnerAfter, loserAfter] = calc.updateMatch(winnerBefore, loserBefore);
            ratings.set(winnerId, winnerAfter);
            ratings.set(loserId, loserAfter);

            const winnerScoreBefore = scoreForRating(winnerBefore);
            const loserScoreBefore = scoreForRating(loserBefore);
            const winnerScoreAfter = scoreForRating(winnerAfter);
            const loserScoreAfter = scoreForRating(loserAfter);
            const winnerDelta = winnerScoreAfter - winnerScoreBefore;
            const loserDelta = loserScoreAfter - loserScoreBefore;

            const eventId = textId(item.eventId) || '';
            if (isPeriod) {
              const winStats = stats.get(winnerId);
              const lossStats = stats.get(loserId);
              winStats.wins += 1;
              winStats.matches += 1;
              winStats.events.add(eventId);
              lossStats.losses += 1;
              lossStats.matches += 1;
              lossStats.events.add(eventId);
            }

            const traces = [
              [winnerId, true, winnerBefore, winnerAfter, loserId, loserPreScore, winnerScoreBefore, winnerScoreAfter, winnerDelta],
              [loserId, false, loserBefore, loserAfter, winnerId, winnerPreScore, loserScoreBefore, loserScoreAfter, loserDelta]
            ];
            traces.forEach(([pid, isWin, preRating, postRating, opponentId, opponentPre, scoreBefore, scoreAfter, delta]) => {
              if (targetPlayerId === null || pid === targetPlayerId) {
                if (!matchHistory.has(pid)) matchHistory.set(pid, []);
                matchHistory.get(pid).push({
                  setId: item.setId,
                  event: `${item.tournamentName || ''} · ${item.eventName || ''}`.trim().replace(/^·|·$/g, '').trim(),
                  eventKey: item.eventKey,
                  tournamentSlug: item.tournamentSlug,
                  date,
                  phase: item.phaseName,
                  round: item.roundText,
                  opponentId,
                  opponentTag: this.latestTags[opponentId] || `Player ${opponentId}`,
                  outcome: isWin ? 'win' : 'loss',
                  preRating: pyRound(preRating.mu, 3),
                  postRating: pyRound(postRating.mu, 3),
                  preSigma: pyRound(preRating.sigma, 4),
                  postSigma: pyRound(postRating.sigma, 4),
                  preScore: pyRound(scoreBefore, 1),
                  postScore: pyRound(scoreAfter, 1),
                  ratingDeltaPoints: pyRound(delta, 1),
                  change: pyRound(scoreAfter - scoreBefore, 1)
                });
              }
            });
          }

          if (isoDate(nextMonthEnd()) === date) applyMonthlyRebalancesBefore(eventDate, true);
        }
      };

      if (mode === 'period_performance') {
        processSets(prePeriodSets, false);
        const parsedStart = parseIsoDate(startDate);
        if (parsedStart) applyMonthlyRebalancesBefore(parsedStart, false);
        ratings.forEach((rating, pid) => baselineScores.set(pid, scoreForRating(rating)));
        processSets(periodSets, true);
      } else {
        processSets(periodSets, true);
        if (mode === 'period_only') ratings.forEach((rating, pid) => baselineScores.set(pid, 0));
      }
      applyMonthlyRebalancesBefore(replayEnd, true);

      const rankings = [];
      ratings.forEach((rating, pid) => {
        const stat = stats.get(pid);
        if (stat.matches === 0 && mode !== 'historical') return;
        const score = scoreForRating(rating);
        const roundedScore = pyRound(score, 0);
        const baseline = pyRound(baselineScores.get(pid) || 0, 0);
        const change = mode === 'period_only' ? 0 : roundedScore - baseline;
        const conservative = calc.conservativeScore(rating);
        rankings.push({
          playerId: pid,
          playerTag: this.latestTags[pid] || `Player ${pid}`,
          score: roundedScore,
          rating: pyRound(rating.mu, 3),
          sigma: pyRound(rating.sigma, 4),
          conservativeRating: pyRound(conservative, 3),
          ratingScore: pyRound(Math.max(0, conservative * BRAACKET_POINT_SCALE), 1),
          baselineScore: baseline,
          change,
          matches: stat.matches,
          wins: stat.wins,
          losses: stat.losses,
          winRate: pyRound(100 * stat.wins / Math.max(1, stat.matches), 1),
          events: stat.events.size
        });
      });
      rankings.sort((a, b) => b.score - a.score);
      rankings.forEach((item, index) => { item.rank = index + 1; });

      const parameters = {
        initialMu: TRUESKILL_MU,
        initialSigma: pyRound(TRUESKILL_SIGMA, 6),
        beta: pyRound(TRUESKILL_BETA, 6),
        tau: pyRound(TRUESKILL_TAU, 6),
        drawProbability: TRUESKILL_DRAW_PROBABILITY,
        conservativeFormula: 'mu - 3 * sigma',
        scoreScaleK: BRAACKET_POINT_SCALE,
        rebalanceStrength,
        rebalanceStart: isoDate(periodStart),
        rebalanceEnd: isoDate(periodEnd),
        rebalanceHorizonMonths: horizonMonths,
        rebalanceFormula: 'factor = min(1, 1 - strength/100 * (1 - monthIndex/horizonMonths)); monthIndex is zero-based from the ranking start month and the horizon ends in the ranking end month'
      };
      const result = {
        gameSlug: this.gameSlug,
        system: 'braacket',
        mode,
        startDate,
        endDate,
        totalPlayers: rankings.length,
        totalResultsConsidered: periodSets.length,
        rankings,
        algorithm: {
          version: ALGORITHM_VERSION,
          name: 'Trueskill (Braacket)',
        description: `Binary TrueSkill updates per set (beta=${TRUESKILL_BETA}, tau=${TRUESKILL_TAU}); displayed points are max(0, k * (mu - 3*sigma)) with k=${BRAACKET_POINT_SCALE}. At month end, mu and sigma move toward their priors using this game's strength-${rebalanceStrength} schedule over its configured ranking period.`,
          limitations: 'The TrueSkill defaults and zero-floor display closely match the available Rivals of Aether Braacket history. Match ordering, event inclusion, and per-game period settings can still differ from Braacket.',
          parameters
        }
      };

      if (targetPlayerId !== null && targetPlayerId !== undefined) {
        const pRank = rankings.find(item => item.playerId === targetPlayerId) || null;
        const rating = ratings.get(targetPlayerId) || calc.initialRating();
        const stat = stats.get(targetPlayerId) || { wins: 0, losses: 0, matches: 0, events: new Set() };
        const finalScore = pRank ? pRank.score : null;
        const baseline = pRank ? pRank.baselineScore : pyRound(baselineScores.get(targetPlayerId) || 0, 0);
        const change = pRank ? pRank.change : (finalScore === null ? null : finalScore - baseline);
        const conservative = calc.conservativeScore(rating);
        const breakdown = {
          rating: pyRound(rating.mu, 3),
          sigma: pyRound(rating.sigma, 4),
          conservativeRating: pyRound(conservative, 3),
          ratingScore: pyRound(Math.max(0, conservative * BRAACKET_POINT_SCALE), 1),
          score: finalScore,
          baselineScore: baseline,
          change,
          matches: stat.matches,
          wins: stat.wins,
          losses: stat.losses,
          rebalanceMonths: rebalanceHistory.length
        };
        const history = matchHistory.get(targetPlayerId) || [];
        result.diagnostic = {
          context: {
            playerId: targetPlayerId,
            canonicalPlayerId: targetPlayerId,
            playerTag: this.latestTags[targetPlayerId] || `Player ${targetPlayerId}`,
            gameSlug: this.gameSlug,
            system: 'braacket',
            mode,
            startDate,
            endDate,
            finalScore,
            rank: pRank ? pRank.rank : null,
            totalResultsConsidered: periodSets.length,
            totalResultsIncluded: stat.matches
          },
          playerId: targetPlayerId,
          playerTag: this.latestTags[targetPlayerId] || `Player ${targetPlayerId}`,
          playerRank: pRank ? pRank.rank : null,
          finalScore,
          totalMatches: stat.matches,
          wins: stat.wins,
          losses: stat.losses,
          algorithmParameters: parameters,
          breakdown,
          evidence: { tournaments: [], matches: history, rebalances: rebalanceHistory },
          history,
          events: rebalanceHistory,
          summary: {
            system: 'braacket',
            mode,
            startDate,
            endDate,
            formula: 'Displayed points = max(0, k * (mu - 3*sigma)); at month end, mu and sigma are each pulled toward their TrueSkill priors by the configured per-game factor.',
            parameters,
            breakdown
          }
        };
      }
      return result;
    }

    calculateSof(prePeriodSets, periodSets, periodPlacements, mode = 'historical', startDate = null, endDate = null, targetPlayerId = null) {
      if (!periodSets && !periodPlacements) {
        periodSets = prePeriodSets;
        prePeriodSets = [];
        periodPlacements = this.placements;
      }
      const evalSets = [...prePeriodSets, ...periodSets];
      const { preMatchRatings, eventFieldStrengths } = this._computePreMatchGlickoRatings(evalSets);

      const playerEvents = new Map();
      for (const p of periodPlacements) {
        const pid = p.playerId;
        const eId = p.eventId;
        const fStrength = eventFieldStrengths[eId] !== undefined ? eventFieldStrengths[eId] : 1500.0;

        const pWeight = 1.0 / Math.sqrt(p.placement);
        const eWeight = Math.log2(p.entrants + 1) / 3.0;
        const rawPts = fStrength * pWeight * eWeight;

        if (!playerEvents.has(pid)) playerEvents.set(pid, []);
        playerEvents.get(pid).push({
          eventId: eId,
          eventName: p.eventName,
          tournamentName: p.tournamentName,
          eventKey: p.eventKey,
          tournamentSlug: p.tournamentSlug,
          placement: p.placement,
          entrants: p.entrants,
          fieldStrength: pyRound(fStrength, 1),
          placementWeight: pyRound(pWeight, 3),
          entrantWeight: pyRound(eWeight, 3),
          eventPoints: pyRound(rawPts, 1),
          date: p.date
        });
      }

      const playerMatches = new Map();
      const diagnosticHistory = new Map();

      for (const s of periodSets) {
        const wId = s.winnerId;
        const lId = s.loserId;
        if (!playerMatches.has(wId)) playerMatches.set(wId, []);
        playerMatches.get(wId).push([s, true]);

        if (!playerMatches.has(lId)) playerMatches.set(lId, []);
        playerMatches.get(lId).push([s, false]);

        for (const pid of [wId, lId]) {
          if (targetPlayerId === null || pid === targetPlayerId) {
            const oppId = pid === wId ? lId : wId;
            const key = `${s.setId}_${oppId}`;
            const oppSnap = preMatchRatings.get(key) || this.glickoCalc.initialRating();
            const oppPre = oppSnap.r;
            const trace = {
              setId: s.setId,
              event: `${s.tournamentName} · ${s.eventName}`,
              eventKey: s.eventKey,
              tournamentSlug: s.tournamentSlug,
              date: s.date,
              phase: s.phaseName,
              round: s.roundText,
              opponentId: oppId,
              opponentTag: this.latestTags[oppId] || `Player ${oppId}`,
              opponentPreRating: pyRound(oppPre, 1),
              outcome: pid === wId ? 'win' : 'loss'
            };
            if (!diagnosticHistory.has(pid)) diagnosticHistory.set(pid, []);
            diagnosticHistory.get(pid).push(trace);
          }
        }
      }

      const rankings = [];
      for (const [pid, evs] of playerEvents.entries()) {
        const matchesInfo = playerMatches.get(pid) || [];
        const mCount = matchesInfo.length;
        if (mCount === 0) continue;

        let wins = 0;
        for (const m of matchesInfo) {
          if (m[1]) wins += 1;
        }
        const losses = mCount - wins;

        const eventPts = pySum(evs.map(e => e.eventPoints));

        const sampleDampener = Math.min(1.0, mCount / 15.0);
        const avgEventScore = (eventPts / evs.length) * sampleDampener;
        const sumField = pySum(evs.map(e => e.fieldStrength));
        const avgField = evs.length > 0 ? sumField / evs.length : 1500.0;

        rankings.push({
          playerId: pid,
          playerTag: this.latestTags[pid] || `Player ${pid}`,
          score: pyRound(avgEventScore, 1),
          totalEventPoints: pyRound(eventPts, 1),
          avgFieldStrength: pyRound(avgField, 1),
          sampleDampener: pyRound(sampleDampener, 3),
          winRate: pyRound(100.0 * wins / Math.max(1, mCount), 1),
          matches: mCount,
          wins: wins,
          losses: losses,
          events: evs.length
        });
      }

      // Python sort: (x["score"], x["matches"]) reverse
      rankings.sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        return b.matches - a.matches;
      });
      rankings.forEach((item, idx) => {
        item.rank = idx + 1;
      });

      const result = {
        gameSlug: this.gameSlug,
        system: 'sof',
        mode: mode,
        startDate: startDate,
        endDate: endDate,
        totalPlayers: rankings.length,
        rankings: rankings,
        algorithm: {
          version: ALGORITHM_VERSION,
          name: 'Strength of Field (SoF)',
          description: 'Evaluates competitive accomplishment relative to tournament field strengths, placements, and entrant scaling. Higher placements in strong fields earn top scores.',
          limitations: 'Measures tournament progression in strong fields rather than raw match win-rates.',
          parameters: {
            eventAccomplishment: 'FieldStrength * (1 / sqrt(placement)) * log2(entrants + 1) / 3.0',
            sampleDampening: 'min(1.0, matches / 15.0)'
          }
        }
      };

      if (targetPlayerId) {
        const pRank = rankings.find(it => it.playerId === targetPlayerId) || null;
        const pEvents = playerEvents.get(targetPlayerId) || [];
        const pMatches = playerMatches.get(targetPlayerId) || [];
        const pHist = diagnosticHistory.get(targetPlayerId) || [];

        const wins = pMatches.filter(m => m[1]).length;
        const losses = pMatches.length - wins;

        const algParams = {
          eventAccomplishmentFormula: 'FieldStrength * (1 / sqrt(placement)) * log2(entrants + 1) / 3.0',
          sampleDampeningFormula: 'min(1.0, matches / 15.0)',
          scoreFormula: '(Sum(EventPoints) / EventsCount) * SampleDampener'
        };

        const breakdownDict = {
          finalScore: pRank ? pRank.score : null,
          totalEventPoints: pRank ? pRank.totalEventPoints : 0.0,
          eventsCount: pEvents.length,
          avgFieldStrength: pRank ? pRank.avgFieldStrength : 1500.0,
          sampleDampener: pRank ? pRank.sampleDampener : 0.0,
          matches: pMatches.length,
          wins: wins,
          losses: losses
        };

        result.diagnostic = {
          context: {
            playerId: targetPlayerId,
            canonicalPlayerId: targetPlayerId,
            playerTag: this.latestTags[targetPlayerId] || `Player ${targetPlayerId}`,
            gameSlug: this.gameSlug,
            system: 'sof',
            mode: mode,
            startDate: startDate,
            endDate: endDate,
            finalScore: pRank ? pRank.score : null,
            rank: pRank ? pRank.rank : null,
            totalResultsConsidered: pEvents.length,
            totalResultsIncluded: pEvents.length
          },
          playerId: targetPlayerId,
          playerTag: this.latestTags[targetPlayerId] || `Player ${targetPlayerId}`,
          playerRank: pRank ? pRank.rank : null,
          finalScore: pRank ? pRank.score : null,
          totalMatches: pMatches.length,
          wins: wins,
          losses: losses,
          algorithmParameters: algParams,
          breakdown: breakdownDict,
          events: pEvents,
          history: pHist,
          evidence: {
            tournaments: pEvents,
            matches: pHist
          },
          summary: {
            system: 'sof',
            mode: mode,
            startDate: startDate,
            endDate: endDate,
            formula: 'Score = (Sum(EventPoints) / EventsCount) * min(1.0, matches / 15.0)',
            parameters: algParams,
            breakdown: breakdownDict
          }
        };
      }

      return result;
    }

    calculateQualityWins(prePeriodSets, periodSets, mode = 'historical', startDate = null, endDate = null, targetPlayerId = null) {
      if (!periodSets) {
        periodSets = prePeriodSets;
        prePeriodSets = [];
      }
      const evalSets = [...prePeriodSets, ...periodSets];
      const { preMatchRatings } = this._computePreMatchGlickoRatings(evalSets);
      const calc = this.glickoCalc;
      const provisionalThreshold = 3;
      const confidenceM = 5.0;
      const scaleFactor = 20.0;

      const playerQw = new Map();
      const diagnosticHistory = new Map();

      const safeSnapshot = (snap) => {
        const def = calc.initialRating();
        if (!snap || typeof snap !== 'object') return def;
        let r = parseFloat(snap.r);
        let rd = parseFloat(snap.rd);
        if (isNaN(r) || !isFinite(r)) r = 1500.0;
        if (isNaN(rd) || !isFinite(rd)) rd = 350.0;
        return { r, rd, vol: snap.vol !== undefined ? snap.vol : 0.06 };
      };

      for (const s of periodSets) {
        const wId = s.winnerId;
        const lId = s.loserId;
        const wPre = safeSnapshot(preMatchRatings.get(`${s.setId}_${wId}`));
        const lPre = safeSnapshot(preMatchRatings.get(`${s.setId}_${lId}`));

        const effRatingL = lPre.r - 0.25 * Math.max(0.0, lPre.rd - 50.0);
        const qPointsW = Math.pow(Math.max(0.0, (effRatingL - 1400.0) / 100.0), 1.8);

        if (!playerQw.has(wId)) {
          playerQw.set(wId, { totalQuality: 0.0, wins: 0, losses: 0, points: [], winOpponentRatingsSum: 0.0, events: new Set() });
        }
        const wData = playerQw.get(wId);
        wData.totalQuality += qPointsW;
        wData.wins += 1;
        wData.points.push(qPointsW);
        wData.winOpponentRatingsSum += lPre.r;
        wData.events.add(s.eventId);

        if (!playerQw.has(lId)) {
          playerQw.set(lId, { totalQuality: 0.0, wins: 0, losses: 0, points: [], winOpponentRatingsSum: 0.0, events: new Set() });
        }
        const lData = playerQw.get(lId);
        lData.losses += 1;
        lData.events.add(s.eventId);

        if (targetPlayerId === null || wId === targetPlayerId) {
          const trace = {
            setId: s.setId,
            event: `${s.tournamentName} · ${s.eventName}`,
            eventKey: s.eventKey,
            tournamentSlug: s.tournamentSlug,
            date: s.date,
            phase: s.phaseName,
            round: s.roundText,
            opponentId: lId,
            opponentTag: this.latestTags[lId] || `Player ${lId}`,
            playerPreRating: pyRound(wPre.r, 1),
            opponentPreRating: pyRound(lPre.r, 1),
            opponentPreRD: pyRound(lPre.rd, 1),
            opponentEffectiveRating: pyRound(effRatingL, 1),
            qualityPoints: pyRound(qPointsW, 4),
            outcome: 'win',
            isEligibleWin: true,
            exclusionReason: null
          };
          if (!diagnosticHistory.has(wId)) diagnosticHistory.set(wId, []);
          diagnosticHistory.get(wId).push(trace);
        }

        if (targetPlayerId === null || lId === targetPlayerId) {
          const effRatingW = wPre.r - 0.25 * Math.max(0.0, wPre.rd - 50.0);
          const traceL = {
            setId: s.setId,
            event: `${s.tournamentName} · ${s.eventName}`,
            eventKey: s.eventKey,
            tournamentSlug: s.tournamentSlug,
            date: s.date,
            phase: s.phaseName,
            round: s.roundText,
            opponentId: wId,
            opponentTag: this.latestTags[wId] || `Player ${wId}`,
            playerPreRating: pyRound(lPre.r, 1),
            opponentPreRating: pyRound(wPre.r, 1),
            opponentPreRD: pyRound(wPre.rd, 1),
            opponentEffectiveRating: pyRound(effRatingW, 1),
            qualityPoints: 0.0,
            outcome: 'loss',
            isEligibleWin: false,
            exclusionReason: 'Loss (only victories earn Quality Wins points)'
          };
          if (!diagnosticHistory.has(lId)) diagnosticHistory.set(lId, []);
          diagnosticHistory.get(lId).push(traceL);
        }
      }

      const rankings = [];
      for (const [pid, data] of playerQw.entries()) {
        const wins = data.wins;
        const losses = data.losses;
        const matches = wins + losses;
        if (wins === 0) continue;

        const unadjustedTotQ = data.totalQuality;
        const avgQuality = unadjustedTotQ / wins;
        const confidenceFactor = wins / (wins + confidenceM);
        const adjustedScore = avgQuality * confidenceFactor * scaleFactor;

        const avgOppRating = data.winOpponentRatingsSum / wins;
        const isProvisional = (wins < provisionalThreshold);

        rankings.push({
          playerId: pid,
          playerTag: this.latestTags[pid] || `Player ${pid}`,
          score: pyRound(adjustedScore, 1),
          rawScore: pyRound(adjustedScore, 4),
          avgOpponentQuality: pyRound(avgQuality, 4),
          confidenceFactor: pyRound(confidenceFactor, 4),
          totalQualityWins: pyRound(unadjustedTotQ, 4),
          avgOpponentWinRating: pyRound(avgOppRating, 1),
          wins: wins,
          losses: losses,
          matches: matches,
          winRate: pyRound(100.0 * wins / Math.max(1, matches), 1),
          isProvisional: isProvisional,
          events: data.events.size
        });
      }

      // Python sort: (x["score"], x["wins"], x["matches"]) reverse
      rankings.sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        if (b.wins !== a.wins) return b.wins - a.wins;
        return b.matches - a.matches;
      });
      rankings.forEach((item, idx) => {
        item.rank = idx + 1;
      });

      const result = {
        gameSlug: this.gameSlug,
        system: 'quality_wins',
        mode: mode,
        startDate: startDate,
        endDate: endDate,
        totalPlayers: rankings.length,
        rankings: rankings,
        algorithm: {
          version: ALGORITHM_VERSION,
          name: 'Quality Wins',
          description: 'Ranks players by average victory quality adjusted for sample confidence. Rewards beating strong opponents without volume inflation.',
          limitations: 'Evaluates defeated opponent quality density relative to a 1400 effective rating baseline.',
          parameters: {
            victoryQualityFormula: 'q_i = max(0, (r_eff,opp - 1400) / 100) ^ 1.8',
            effectiveRatingFormula: 'r_opp - 0.25 * max(0, RD_opp - 50)',
            averageQualityFormula: 'Sum(q_i) / eligible_wins',
            confidenceFactorFormula: 'eligible_wins / (eligible_wins + 5.0)',
            scoreFormula: 'Average Quality * Confidence Factor * 20.0',
            baseline: 1400,
            confidenceParam: confidenceM,
            scale: scaleFactor
          }
        }
      };

      if (targetPlayerId) {
        const pRank = rankings.find(it => it.playerId === targetPlayerId) || null;
        const hist = diagnosticHistory.get(targetPlayerId) || [];
        const pData = playerQw.get(targetPlayerId) || { totalQuality: 0.0, wins: 0, losses: 0, winOpponentRatingsSum: 0.0 };
        const wins = pData.wins;
        const losses = pData.losses;
        const matches = wins + losses;

        const unadjQ = pData.totalQuality;
        const avgQ = wins > 0 ? unadjQ / wins : 0.0;
        const confF = wins > 0 ? wins / (wins + confidenceM) : 0.0;
        const adjSc = wins > 0 ? avgQ * confF * scaleFactor : 0.0;

        const algParams = {
          victoryQualityFormula: 'q_i = max(0, (r_eff,opp - 1400) / 100) ^ 1.8',
          effectiveRatingFormula: 'r_opp - 0.25 * max(0, RD_opp - 50)',
          confidenceFactorFormula: 'eligible_wins / (eligible_wins + 5.0)',
          scoreFormula: 'Average Quality * Confidence Factor * 20.0',
          baseline: 1400,
          confidenceParam: confidenceM,
          scale: scaleFactor
        };

        const breakdownDict = {
          totalQualityWins: pyRound(unadjQ, 4),
          unadjustedTotalQuality: pyRound(unadjQ, 4),
          wins: wins,
          eligibleWins: wins,
          losses: losses,
          matches: matches,
          avgOpponentQuality: pyRound(avgQ, 4),
          confidenceFactor: pyRound(confF, 4),
          adjustedQualityWins: pyRound(adjSc, 4),
          avgOpponentWinRating: wins > 0 ? pyRound(pData.winOpponentRatingsSum / wins, 1) : null,
          adjustedScore: pyRound(adjSc, 1),
          rawScore: pyRound(adjSc, 4),
          isProvisional: wins < provisionalThreshold,
          isUnranked: wins === 0
        };

        result.diagnostic = {
          context: {
            playerId: targetPlayerId,
            canonicalPlayerId: targetPlayerId,
            playerTag: this.latestTags[targetPlayerId] || `Player ${targetPlayerId}`,
            gameSlug: this.gameSlug,
            system: 'quality_wins',
            mode: mode,
            startDate: startDate,
            endDate: endDate,
            finalScore: pRank ? pRank.score : null,
            rank: pRank ? pRank.rank : null,
            totalResultsConsidered: matches,
            totalResultsIncluded: wins
          },
          playerId: targetPlayerId,
          playerTag: this.latestTags[targetPlayerId] || `Player ${targetPlayerId}`,
          playerRank: pRank ? pRank.rank : null,
          finalScore: pRank ? pRank.score : null,
          totalMatches: matches,
          wins: wins,
          losses: losses,
          algorithmParameters: algParams,
          breakdown: breakdownDict,
          evidence: {
            tournaments: [],
            matches: hist
          },
          history: hist,
          events: [],
          summary: {
            system: 'quality_wins',
            mode: mode,
            startDate: startDate,
            endDate: endDate,
            formula: 'Score = (Sum(q_i) / wins) * (wins / (wins + 5)) * 20',
            parameters: algParams,
            breakdown: breakdownDict
          }
        };
      }

      return result;
    }

    calculateLossQuality(prePeriodSets, periodSets, mode = 'historical', startDate = null, endDate = null, targetPlayerId = null) {
      if (!periodSets) {
        periodSets = prePeriodSets;
        prePeriodSets = [];
      }
      const evalSets = [...prePeriodSets, ...periodSets];
      const { preMatchRatings } = this._computePreMatchGlickoRatings(evalSets);
      const calc = this.glickoCalc;

      const gamma = 0.30;
      const beta = 0.75;
      const betaMin = 0.20;
      const dampenerM = 15.0;

      const playerData = new Map();
      const diagnosticHistory = new Map();

      for (const s of periodSets) {
        const wId = s.winnerId;
        const lId = s.loserId;
        const wPre = preMatchRatings.get(`${s.setId}_${wId}`) || calc.initialRating();
        const lPre = preMatchRatings.get(`${s.setId}_${lId}`) || calc.initialRating();

        const eWin = calc.expectedScoreOriginal(wPre.r, wPre.rd, lPre.r, lPre.rd);
        const eLoss = calc.expectedScoreOriginal(lPre.r, lPre.rd, wPre.r, wPre.rd);

        const winCredit = 1.0 + gamma * Math.max(0.0, (lPre.r - 1500.0) / 400.0);
        const protectionL = Math.max(betaMin, 1.0 - beta * Math.max(0.0, (wPre.r - 1400.0) / 400.0));
        const lossPenalty = eLoss * protectionL;

        const winContrib = winCredit;
        const lossContrib = -lossPenalty;

        if (!playerData.has(wId)) {
          playerData.set(wId, { wins: 0, losses: 0, matches: 0, totalPoints: 0.0, winCredits: 0.0, lossPenalties: 0.0, events: new Set() });
        }
        const wData = playerData.get(wId);
        wData.wins += 1;
        wData.matches += 1;
        wData.totalPoints += winContrib;
        wData.winCredits += winContrib;
        wData.events.add(s.eventId);

        if (!playerData.has(lId)) {
          playerData.set(lId, { wins: 0, losses: 0, matches: 0, totalPoints: 0.0, winCredits: 0.0, lossPenalties: 0.0, events: new Set() });
        }
        const lData = playerData.get(lId);
        lData.losses += 1;
        lData.matches += 1;
        lData.totalPoints += lossContrib;
        lData.lossPenalties += lossPenalty;
        lData.events.add(s.eventId);

        if (targetPlayerId === null || wId === targetPlayerId) {
          const traceW = {
            setId: s.setId,
            event: `${s.tournamentName} · ${s.eventName}`,
            eventKey: s.eventKey,
            tournamentSlug: s.tournamentSlug,
            date: s.date,
            phase: s.phaseName,
            round: s.roundText,
            opponentId: lId,
            opponentTag: this.latestTags[lId] || `Player ${lId}`,
            opponentPreRating: pyRound(lPre.r, 1),
            expectedScore: pyRound(eWin, 3),
            credit: pyRound(winCredit, 3),
            contribution: pyRound(winContrib, 3),
            outcome: 'win'
          };
          if (!diagnosticHistory.has(wId)) diagnosticHistory.set(wId, []);
          diagnosticHistory.get(wId).push(traceW);
        }

        if (targetPlayerId === null || lId === targetPlayerId) {
          const traceL = {
            setId: s.setId,
            event: `${s.tournamentName} · ${s.eventName}`,
            eventKey: s.eventKey,
            tournamentSlug: s.tournamentSlug,
            date: s.date,
            phase: s.phaseName,
            round: s.roundText,
            opponentId: wId,
            opponentTag: this.latestTags[wId] || `Player ${wId}`,
            opponentPreRating: pyRound(wPre.r, 1),
            expectedScore: pyRound(eLoss, 3),
            protection: pyRound(protectionL, 3),
            penalty: pyRound(lossPenalty, 3),
            contribution: pyRound(lossContrib, 3),
            outcome: 'loss'
          };
          if (!diagnosticHistory.has(lId)) diagnosticHistory.set(lId, []);
          diagnosticHistory.get(lId).push(traceL);
        }
      }

      const rankings = [];
      for (const [pid, data] of playerData.entries()) {
        const matches = data.matches;
        if (matches === 0) continue;

        const totPts = data.totalPoints;
        const rawConsistency = 50.0 + (50.0 * totPts / (matches + dampenerM));
        const clampedScore = Math.max(0.0, Math.min(100.0, rawConsistency));
        const consistencyScore = pyRound(clampedScore, 1);

        rankings.push({
          playerId: pid,
          playerTag: this.latestTags[pid] || `Player ${pid}`,
          score: consistencyScore,
          rawScore: pyRound(rawConsistency, 4),
          totalPoints: pyRound(totPts, 3),
          winCredits: pyRound(data.winCredits, 3),
          lossPenalties: pyRound(data.lossPenalties, 3),
          wins: data.wins,
          losses: data.losses,
          matches: matches,
          winRate: pyRound(100.0 * data.wins / Math.max(1, matches), 1),
          events: data.events.size
        });
      }

      // Python sort: (x["score"], x["rawScore"], x["wins"], x["matches"]) reverse
      rankings.sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        if (b.rawScore !== a.rawScore) return b.rawScore - a.rawScore;
        if (b.wins !== a.wins) return b.wins - a.wins;
        return b.matches - a.matches;
      });
      rankings.forEach((item, idx) => {
        item.rank = idx + 1;
      });

      const result = {
        gameSlug: this.gameSlug,
        system: 'loss_quality',
        mode: mode,
        startDate: startDate,
        endDate: endDate,
        totalPlayers: rankings.length,
        rankings: rankings,
        algorithm: {
          version: ALGORITHM_VERSION,
          name: 'Consistency',
          description: 'Evaluates competitive consistency relative to pre-match expectations and opponent quality. Rewards victories against strong rivals with bonus credit and applies opponent-sensitive loss protection when losing to elite peers.',
          limitations: 'Evaluates opponent-adjusted win performance relative to pre-match Glicko-2 ratings and sample size.',
          parameters: {
            gamma: gamma,
            beta: beta,
            betaMin: betaMin,
            sampleDampener: dampenerM,
            winCreditFormula: '1.0 + gamma * max(0.0, (r_opp - 1500.0) / 400.0)',
            lossProtectionFormula: 'max(beta_min, 1.0 - beta * max(0.0, (r_opp - 1400.0) / 400.0))',
            lossPenaltyFormula: 'E_win * Protection',
            scoreFormula: `max(0.0, min(100.0, 50.0 + 50.0 * NetPoints / (Matches + ${dampenerM})))`
          }
        }
      };

      if (targetPlayerId) {
        const pRank = rankings.find(it => it.playerId === targetPlayerId) || null;
        const hist = diagnosticHistory.get(targetPlayerId) || [];

        const algParams = {
          gamma: gamma,
          beta: beta,
          betaMin: betaMin,
          sampleDampener: dampenerM,
          winCreditFormula: '1.0 + gamma * max(0.0, (r_opp - 1500.0) / 400.0)',
          lossProtectionFormula: 'max(beta_min, 1.0 - beta * max(0.0, (r_opp - 1400.0) / 400.0))',
          lossPenaltyFormula: 'E_win * Protection',
          scoreFormula: `max(0.0, min(100.0, 50.0 + 50.0 * NetPoints / (Matches + ${dampenerM})))`
        };

        const pData = playerData.get(targetPlayerId) || { wins: 0, losses: 0, matches: 0, totalPoints: 0.0, winCredits: 0.0, lossPenalties: 0.0 };

        const breakdownDict = {
          finalScore: pRank ? pRank.score : null,
          rawScore: pRank ? pRank.rawScore : null,
          rawConsistencyScore: pRank ? pRank.rawScore : null,
          totalPoints: pyRound(pData.totalPoints, 3),
          winCreditsTotal: pyRound(pData.winCredits, 3),
          lossPenaltiesTotal: pyRound(pData.lossPenalties, 3),
          wins: pData.wins,
          losses: pData.losses,
          matches: pData.matches
        };

        result.diagnostic = {
          context: {
            playerId: targetPlayerId,
            canonicalPlayerId: targetPlayerId,
            playerTag: this.latestTags[targetPlayerId] || `Player ${targetPlayerId}`,
            gameSlug: this.gameSlug,
            system: 'loss_quality',
            mode: mode,
            startDate: startDate,
            endDate: endDate,
            finalScore: pRank ? pRank.score : null,
            rank: pRank ? pRank.rank : null,
            totalResultsConsidered: pData.matches,
            totalResultsIncluded: pData.matches
          },
          playerId: targetPlayerId,
          playerTag: this.latestTags[targetPlayerId] || `Player ${targetPlayerId}`,
          playerRank: pRank ? pRank.rank : null,
          finalScore: pRank ? pRank.score : null,
          totalMatches: pData.matches,
          wins: pData.wins,
          losses: pData.losses,
          algorithmParameters: algParams,
          breakdown: breakdownDict,
          evidence: {
            tournaments: [],
            matches: hist
          },
          history: hist,
          events: [],
          summary: {
            system: 'loss_quality',
            mode: mode,
            startDate: startDate,
            endDate: endDate,
            formula: 'Score = 50.0 + 50.0 * NetPoints / (Matches + 15)',
            parameters: algParams,
            breakdown: breakdownDict
          }
        };
      }

      return result;
    }

    calculateCustom(prePeriodSets, periodSets, periodPlacements, mode, startDate, endDate, targetPlayerId, weights = null, fixedNormalizationRanges = null) {
      if (weights === null || weights === undefined) {
        weights = { glicko2: 60, quality_wins: 15, sof: 15, loss_quality: 10 };
      } else if (typeof weights === 'string') {
        try {
          weights = JSON.parse(weights);
        } catch (e) {
          weights = { glicko2: 60, quality_wins: 15, sof: 15, loss_quality: 10 };
        }
      }

      const knownSystems = ['glicko2', 'quality_wins', 'sof', 'loss_quality'];
      let cleanWeights = {};
      for (const sys of knownSystems) {
        const val = parseFloat(weights[sys]);
        cleanWeights[sys] = (!isNaN(val) && isFinite(val) && val > 0) ? val : 0.0;
      }

      let totalW = 0;
      for (const k of knownSystems) totalW += cleanWeights[k];

      if (totalW > 0) {
        for (const k of knownSystems) {
          cleanWeights[k] = (cleanWeights[k] / totalW) * 100.0;
        }
      } else {
        cleanWeights = { glicko2: 25.0, quality_wins: 25.0, sof: 25.0, loss_quality: 25.0 };
      }

      // Keep all players in each ranking, but only build match-level trace data
      // for the player being inspected. Custom counterfactuals call this many
      // times and do not need diagnostic histories for the rest of the field.
      const resG2 = this.calculateGlicko2(prePeriodSets, periodSets, mode, startDate, endDate, targetPlayerId);
      const resSof = this.calculateSof(prePeriodSets, periodSets, periodPlacements, mode, startDate, endDate, targetPlayerId);
      const resQw = this.calculateQualityWins(prePeriodSets, periodSets, mode, startDate, endDate, targetPlayerId);
      const resLq = this.calculateLossQuality(prePeriodSets, periodSets, mode, startDate, endDate, targetPlayerId);

      const sysResults = {
        glicko2: resG2,
        sof: resSof,
        quality_wins: resQw,
        loss_quality: resLq
      };

      const playersMap = new Map();
      for (const [sysKey, sysRes] of Object.entries(sysResults)) {
        for (const p of sysRes.rankings || []) {
          const pid = p.playerId;
          if (!playersMap.has(pid)) {
            playersMap.set(pid, {
              playerId: pid,
              playerTag: p.playerTag,
              rawScores: {},
              matches: 0,
              events: 0
            });
          }
          const pObj = playersMap.get(pid);
          pObj.rawScores[sysKey] = p.score;
          pObj.matches = Math.max(pObj.matches, p.matches || 0);
          pObj.events = Math.max(pObj.events, p.events || 0);
        }
      }

      const statsMinMax = {};
      for (const sysKey of knownSystems) {
        const fixedRange = fixedNormalizationRanges && fixedNormalizationRanges[sysKey];
        if (fixedRange && Number.isFinite(Number(fixedRange.min)) && Number.isFinite(Number(fixedRange.max))) {
          statsMinMax[sysKey] = { min: Number(fixedRange.min), max: Number(fixedRange.max) };
        } else {
          const scores = Array.from(playersMap.values()).map(pInfo => pInfo.rawScores[sysKey] !== undefined ? pInfo.rawScores[sysKey] : 0.0);
          if (scores.length > 0) {
            statsMinMax[sysKey] = { min: Math.min(...scores), max: Math.max(...scores) };
          } else {
            statsMinMax[sysKey] = { min: 0.0, max: 100.0 };
          }
        }
      }

      const rankings = [];
      for (const [pid, pInfo] of playersMap.entries()) {
        const normScores = {};
        const weightedContribs = {};
        let finalScore = 0.0;

        for (const sysKey of knownSystems) {
          const rawVal = pInfo.rawScores[sysKey] !== undefined ? pInfo.rawScores[sysKey] : 0.0;
          const mn = statsMinMax[sysKey].min;
          const mx = statsMinMax[sysKey].max;
          let normVal = 100.0;
          if (mx > mn) {
            normVal = ((rawVal - mn) / (mx - mn)) * 100.0;
          }
          normScores[sysKey] = pyRound(normVal, 1);

          const w = cleanWeights[sysKey];
          const contrib = normVal * (w / 100.0);
          weightedContribs[sysKey] = pyRound(contrib, 2);
          finalScore += contrib;
        }

        const cleanWeightsRounded = {};
        for (const [k, v] of Object.entries(cleanWeights)) {
          cleanWeightsRounded[k] = pyRound(v, 1);
        }

        const pEntry = {
          playerId: pid,
          playerTag: pInfo.playerTag,
          score: pyRound(finalScore, 1),
          scoreExact: finalScore,
          normalizedScores: normScores,
          weightedContributions: weightedContribs,
          weights: cleanWeightsRounded,
          matches: pInfo.matches,
          events: pInfo.events
        };

        if (mode === 'period_performance' && resG2) {
          const g2P = (resG2.rankings || []).find(x => x.playerId === pid);
          if (g2P) {
            pEntry.baselineScore = g2P.baselineScore;
            pEntry.change = g2P.change;
          }
        }
        rankings.push(pEntry);
      }

      // Python sort: x["score"] reverse
      rankings.sort((a, b) => b.score - a.score);
      rankings.forEach((item, idx) => {
        item.rank = idx + 1;
      });

      const cleanWeightsParams = {};
      const cleanWeightsSummary = {};
      for (const [k, v] of Object.entries(cleanWeights)) {
        cleanWeightsParams[k] = `${pyRound(v, 1)}%`;
        cleanWeightsSummary[k] = pyRound(v, 1);
      }

      const result = {
        gameSlug: this.gameSlug,
        system: 'custom',
        mode: mode,
        startDate: startDate,
        endDate: endDate,
        totalPlayers: rankings.length,
        weights: cleanWeightsSummary,
        normalizationRanges: statsMinMax,
        rankings: rankings,
        algorithm: {
          version: ALGORITHM_VERSION,
          name: 'Power Rankings',
          description: 'Combines normalized component scores across Glicko-2, Strength of Field, Quality Wins, and Consistency into a custom weighted score.',
          limitations: 'Dependent on configured weighting budget and component normalization across eligible players.',
          parameters: {
            weights: cleanWeightsParams,
            formula: 'Final Score = Sum(NormalizedScore_k * Weight_k / 100)'
          }
        }
      };

      if (targetPlayerId) {
        const pRank = rankings.find(it => it.playerId === targetPlayerId) || null;
        const algParams = cleanWeightsParams;
        const breakdownDict = {
          finalScore: pRank ? pRank.score : null,
          normalizedScores: pRank ? pRank.normalizedScores : {},
          weightedContributions: pRank ? pRank.weightedContributions : {},
          weights: pRank ? pRank.weights : {}
        };

        result.diagnostic = {
          context: {
            playerId: targetPlayerId,
            canonicalPlayerId: targetPlayerId,
            playerTag: this.latestTags[targetPlayerId] || `Player ${targetPlayerId}`,
            gameSlug: this.gameSlug,
            system: 'custom',
            mode: mode,
            startDate: startDate,
            endDate: endDate,
            finalScore: pRank ? pRank.score : null,
            rank: pRank ? pRank.rank : null,
            totalResultsConsidered: periodSets.length,
            totalResultsIncluded: pRank ? pRank.matches : 0
          },
          playerId: targetPlayerId,
          playerTag: this.latestTags[targetPlayerId] || `Player ${targetPlayerId}`,
          playerRank: pRank ? pRank.rank : null,
          finalScore: pRank ? pRank.score : null,
          algorithmParameters: algParams,
          breakdown: breakdownDict,
          evidence: {
            tournaments: [],
            matches: []
          },
          events: [],
          history: [],
          summary: {
            system: 'custom',
            mode: mode,
            startDate: startDate,
            endDate: endDate,
            formula: 'Custom Score = Sum(NormalizedScore_k * Weight_k / 100)',
            parameters: algParams,
            breakdown: breakdownDict
          }
        };
      }

      return result;
    }

    calculate(system = 'glicko2', mode = 'historical', startDate = null, endDate = null, targetPlayerId = null, weights = null, fixedNormalizationRanges = null) {
      if (startDate && endDate && startDate > endDate) {
        throw new Error('Start date must be before or on end date.');
      }
      if (mode === 'historical' && system !== 'braacket') {
        startDate = null;
        endDate = null;
      }

      const { prePeriodSets, periodSets, periodPlacements } = filterTournamentDataset(
        this.sets,
        this.placements,
        mode,
        startDate,
        endDate
      );

      switch (system) {
        case 'glicko2':
          return this.calculateGlicko2(prePeriodSets, periodSets, mode, startDate, endDate, targetPlayerId);
        case 'braacket':
          return this.calculateBraacket(prePeriodSets, periodSets, mode, startDate, endDate, targetPlayerId);
        case 'sof':
          return this.calculateSof(prePeriodSets, periodSets, periodPlacements, mode, startDate, endDate, targetPlayerId);
        case 'quality_wins':
          return this.calculateQualityWins(prePeriodSets, periodSets, mode, startDate, endDate, targetPlayerId);
        case 'loss_quality':
          return this.calculateLossQuality(prePeriodSets, periodSets, mode, startDate, endDate, targetPlayerId);
        case 'custom':
        case 'power_rankings':
          return this.calculateCustom(prePeriodSets, periodSets, periodPlacements, mode, startDate, endDate, targetPlayerId, weights, fixedNormalizationRanges);
        default:
          throw new Error(`Unknown ranking system: ${system}`);
      }
    }
  }

  // Export to environment
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      ClientRankingEngine,
      Glicko2Calculator,
      filterTournamentDataset,
      pyRound
    };
  } else {
    global.ClientRankingEngine = ClientRankingEngine;
    global.Glicko2Calculator = Glicko2Calculator;
    global.filterTournamentDataset = filterTournamentDataset;
  }
})(typeof window !== 'undefined' ? window : globalThis);
