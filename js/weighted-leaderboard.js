const HISTORY_WEIGHTS = {
  glicko2: 60.0,
  quality_wins: 15.0,
  sof: 15.0,
  loss_quality: 10.0
};

const DEFAULT_PR_ACTIVE = {
  glicko2: true,
  quality_wins: true,
  sof: true,
  loss_quality: true
};

function weightedLeaderboard(comparisonData, prWeights = HISTORY_WEIGHTS, prActiveComponents = DEFAULT_PR_ACTIVE) {
  if (!comparisonData || !Object.keys(comparisonData).length) {
    return { players: [], minMax: {} };
  }

  const sysKeys = Object.keys(HISTORY_WEIGHTS);
  const playersMap = new Map();

  sysKeys.forEach(sys => {
    const sysData = comparisonData[sys];
    if (sysData && sysData.rankings) {
      sysData.rankings.forEach(p => {
        if (!playersMap.has(p.playerId)) {
          playersMap.set(p.playerId, {
            playerId: p.playerId,
            playerTag: p.playerTag,
            rawScores: {},
            matches: 0,
            events: 0
          });
        }
        const pObj = playersMap.get(p.playerId);
        pObj.rawScores[sys] = p.score;
        pObj.matches = Math.max(pObj.matches, p.matches || 0);
        pObj.events = Math.max(pObj.events, p.events || 0);
        if (p.baselineScore !== undefined && p.baselineScore !== null) pObj.baselineScore = p.baselineScore;
        if (p.change !== undefined && p.change !== null) pObj.change = p.change;
      });
    }
  });

  const allPlayers = Array.from(playersMap.values());
  if (!allPlayers.length) return { players: [], minMax: {} };

  const minMax = {};
  sysKeys.forEach(sys => {
    const scores = allPlayers.map(p => p.rawScores[sys] !== undefined ? p.rawScores[sys] : 0);
    const minVal = Math.min(...scores);
    const maxVal = Math.max(...scores);
    minMax[sys] = { min: minVal, max: maxVal };
  });

  const computedPlayers = allPlayers.map(p => {
    const normalized = {};
    const contributions = {};
    let totalScore = 0;

    sysKeys.forEach(sys => {
      const raw = p.rawScores[sys] !== undefined ? p.rawScores[sys] : 0;
      const { min, max } = minMax[sys];
      let norm = 0;
      if (max > min) {
        norm = ((raw - min) / (max - min)) * 100.0;
      } else {
        norm = 100.0;
      }
      normalized[sys] = norm;

      const w = prActiveComponents[sys] ? (prWeights[sys] || 0) : 0;
      const contrib = (norm * w) / 100.0;
      contributions[sys] = contrib;
      totalScore += contrib;
    });

    return {
      playerId: p.playerId,
      playerTag: p.playerTag,
      score: Math.round(totalScore * 10) / 10,
      exactTotalScore: totalScore,
      rawScores: p.rawScores,
      normalizedScores: normalized,
      weightedContributions: contributions,
      matches: p.matches,
      events: p.events,
      baselineScore: p.baselineScore,
      change: p.change
    };
  });

  computedPlayers.sort((a, b) => b.exactTotalScore - a.exactTotalScore);
  computedPlayers.forEach((p, idx) => { p.rank = idx + 1; });

  return { players: computedPlayers, minMax };
}

if (typeof module !== 'undefined') module.exports = { weightedLeaderboard, HISTORY_WEIGHTS };
if (typeof window !== 'undefined') window.weightedLeaderboard = weightedLeaderboard;
