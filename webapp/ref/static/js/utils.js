// Utility functions for scoring and ranking in the course scoreboard.
//
// The endpoints `/api/waves` and `/api/submissions` provide the data needed to
// compute highscores, badges, overall ranking and instantaneous rates.  In the
// current data model each wave is an object whose properties are challenges.
// Each challenge holds its own `start` and `end` timestamps along with
// metadata such as `baseline_score`, `badge_score` and `badge_points`.  There
// are **no** wave‑level `start` or `end` values in this format.  Because of
// this we operate directly on the challenge windows when calculating ticks.

/*
 * Parse a timestamp in the format "DD/MM/YYYY HH:mm:ss".  All timestamps
 * returned by the API follow this exact format.  We construct a JavaScript
 * `Date` using local time.  If parsing fails the function returns null.
 */
function parseDDMMYYYY_HHMMSS(ts) {
  /*
   * Accept both strings in the expected format and Date objects.  When a
   * Date is provided we simply return a copy of it.  This makes it
   * convenient to pass Date boundaries into calcAllTicks without
   * pre‑converting them to strings.  If the input cannot be parsed the
   * function returns null.
   */
  if (!ts) return null;
  if (ts instanceof Date) {
    // return a new Date instance to avoid mutating the original
    return new Date(ts.getTime());
  }
  if (typeof ts !== 'string') return null;
  const parts = ts.trim().split(' ');
  if (parts.length !== 2) return null;
  const [datePart, timePart] = parts;
  const [ddStr, mmStr, yyyyStr] = datePart.split('/');
  const [HHStr, mStr, ssStr] = timePart.split(':');
  const dd = Number(ddStr);
  const mm = Number(mmStr);
  const yyyy = Number(yyyyStr);
  const HH = Number(HHStr);
  const MM = Number(mStr);
  const SS = Number(ssStr);
  const d = new Date(yyyy, mm - 1, dd, HH, MM, SS, 0);
  return isNaN(d.getTime()) ? null : d;
}

/*
 * Amount of points to award for each rank.
 */
const RANK_POINTS = Array.from({ length: 10 }, (_, i) => 1 / (i + 1));
//const RANK_TOTAL = RANK_WEIGHTS.reduce((a, b) => a + b, 0);

/*
 * Merge all submissions for a given challenge into a single timeline.  Each
 * element of the returned array has the shape `{ ts: Date, team: string,
 * tsStr: string, score: number }` and the array is sorted in ascending
 * timestamp order.  Invalid timestamps are skipped silently.
 */
function buildTimeline(challengeTeams) {
  const events = [];
  for (const team of Object.keys(challengeTeams || {})) {
    const subs = challengeTeams[team] || [];
    for (const [tsStr, score] of subs) {
      const ts = parseDDMMYYYY_HHMMSS(tsStr);
      if (!ts) continue;
      events.push({ ts, tsStr, team, score: Number(score) });
    }
  }
  events.sort((a, b) => a.ts - b.ts);
  return events;
}

/*
 * Compute the time‑weighted “ticks” for one challenge over the interval
 * [start, end].  Ticks accumulate continuously whenever the challenge window
 * overlaps the integration window.  Only the best submission per team up to
 * each event counts when constructing the ranking.  The amount accrued per
 * interval is proportional to the F1 weight for the current rank divided by
 * the total weight and multiplied by 4 (replicating the factor used in
 * scoreboard.js).  If no submissions exist for a team or the challenge, its
 * tick count will remain zero.
 */
function calcChallengeTicks(challengeTeams, start, end) {
  const teamTicks = {};
  // Initialise tick totals for every team seen in this challenge
  for (const team of Object.keys(challengeTeams || {})) {
    teamTicks[team] = 0;
  }
  // Build the event timeline and handle the trivial case
  const events = buildTimeline(challengeTeams);
  if (events.length === 0) return teamTicks;
  // bestSoFar maps each team to its best score attained so far.  We treat
  // events that occur before the start of the integration window as already
  // having occurred at start so they influence the initial ranking.
  const bestSoFar = {};
  for (const ev of events) {
    if (ev.ts <= start) {
      if (!(ev.team in bestSoFar) || ev.score > bestSoFar[ev.team]) {
        bestSoFar[ev.team] = ev.score;
      }
    } else {
      break;
    }
  }
  // Helper to rebuild the ranking array from bestSoFar.  It sorts by
  // descending score and truncates to the number of F1 weights available.
  function getRanking() {
    const arr = Object.entries(bestSoFar).map(([team, score]) => ({ team, score }));
    arr.sort((a, b) => b.score - a.score);
    return arr.slice(0, RANK_POINTS.length);
  }
  let ranking = getRanking();
  let lastTs = start;
  // Accrue ticks from lastTs up to the provided timestamp
  function accrue(toTs) {
    const seconds = Math.max(0, (toTs - lastTs) / 1000);
    if (seconds > 0) {
      for (let i = 0; i < ranking.length; i++) {
        const team = ranking[i].team;
        const weight = RANK_POINTS[i]; // / RANK_TOTAL;
        teamTicks[team] += seconds * weight; // * 4;
      }
    }
    lastTs = toTs;
  }
  // Iterate through each event that falls inside (start, end]
  for (const ev of events) {
    if (ev.ts < start) continue;
    if (ev.ts > end) break;
    // Accrue ticks up to the event timestamp
    accrue(ev.ts);
    // Update bestSoFar if this submission improves the team's best
    if (!(ev.team in bestSoFar) || ev.score > bestSoFar[ev.team]) {
      bestSoFar[ev.team] = ev.score;
      ranking = getRanking();
    }
  }
  // Final accrual from the last event processed (or start) to the end of the window
  accrue(end);
  return teamTicks;
}

/*
 * Aggregate ticks across all challenges in all waves.  Since the waves data
 * provided by the API lacks wave‑level start and end timestamps, we iterate
 * each challenge directly and use its individual `start` and `end` fields to
 * clamp the integration window.  Optional `globalStart` and `globalEnd`
 * arguments allow callers to restrict the calculation to a narrower
 * interval.  If these arguments are omitted the entire challenge window is
 * used.
 */
function calcAllTicks(waves, submissions, globalStart = null, globalEnd = null) {
  const ticks = {};
  const startBound = globalStart ? parseDDMMYYYY_HHMMSS(globalStart) : null;
  const endBound = globalEnd ? parseDDMMYYYY_HHMMSS(globalEnd) : new Date();
  for (const waveName of Object.keys(waves || {})) {
    const wave = waves[waveName] || {};
    for (const challenge of Object.keys(wave)) {
      const cfg = wave[challenge];
      if (!cfg || typeof cfg !== 'object') continue;
      const cStart = parseDDMMYYYY_HHMMSS(cfg.start);
      const cEnd = parseDDMMYYYY_HHMMSS(cfg.end);
      if (!cStart || !cEnd) continue;
      // Intersect the challenge window with the global bounds if provided
      const s = startBound ? new Date(Math.max(cStart.getTime(), startBound.getTime())) : cStart;
      const e = endBound ? new Date(Math.min(cEnd.getTime(), endBound.getTime())) : cEnd;
      if (s >= e) continue;
      const challSubs = (submissions && submissions[challenge]) || {};
      const challTicks = calcChallengeTicks(challSubs, s, e);
      for (const [team, t] of Object.entries(challTicks)) {
        ticks[team] = (ticks[team] || 0) + t;
      }
    }
  }
  return ticks;
}

/*
 * Convert an object mapping teams to ticks (seconds × weight × 4) into an
 * ordered array of `[team, points]` pairs.  Points are obtained by dividing
 * ticks by 3600 so that one point corresponds to one hour of full rank
 * participation.  The result is sorted in descending order of points.
 */
function ticksToRanking(ticks) {
  const entries = Object.entries(ticks).map(([team, tickCount]) => [team, tickCount / 3600]);
  entries.sort((a, b) => b[1] - a[1]);
  return entries;
}

/*
 * Compute one‑time badge point bonuses for each team.  When a team
 * achieves a submission with score >= `badge_score` within the challenge
 * window it earns `badge_points` exactly once for that challenge.  The
 * resulting object maps each team to the sum of all badge_points across
 * challenges.  If a challenge lacks a badge_score or badge_points it is
 * ignored.  Submissions outside the challenge window do not count.
 */
function computeBadgeBonuses(waves, submissions) {
  const bonuses = {};
  for (const waveName of Object.keys(waves || {})) {
    const wave = waves[waveName] || {};
    for (const challenge of Object.keys(wave)) {
      const cfg = wave[challenge];
      if (!cfg || typeof cfg !== 'object') continue;
      const thresholdRaw = cfg.badge_score;
      const pointsRaw = cfg.badge_points;
      if (thresholdRaw === null || thresholdRaw === undefined) continue;
      if (pointsRaw === null || pointsRaw === undefined) continue;
      const threshold = Number(thresholdRaw);
      const badgePoints = Number(pointsRaw);
      if (!isFinite(threshold) || !isFinite(badgePoints)) continue;
      const cStart = parseDDMMYYYY_HHMMSS(cfg.start);
      const cEnd = parseDDMMYYYY_HHMMSS(cfg.end);
      if (!cStart || !cEnd) continue;
      const challSubs = (submissions && submissions[challenge]) || {};
      for (const team of Object.keys(challSubs)) {
        let awarded = false;
        for (const [tsStr, scoreRaw] of challSubs[team] || []) {
          const ts = parseDDMMYYYY_HHMMSS(tsStr);
          if (!ts) continue;
          if (ts >= cStart && ts <= cEnd && Number(scoreRaw) >= threshold) {
            awarded = true;
            break;
          }
        }
        if (awarded) {
          bonuses[team] = (bonuses[team] || 0) + badgePoints;
        }
      }
    }
  }
  return bonuses;
}

/*
 * Highscores: For each challenge return the team with the highest score,
 * the score itself, and the earliest timestamp when that score was
 * achieved.  The returned object is keyed by challenge name.  The values
 * match the shape used in the dummy functions: `[team, score, tsStr]`.
 */
export function getHighscores(waves, submissions) {
  const highscores = {};
  // Iterate over all challenges found in the submissions object.  We ignore
  // `waves` here because high scores depend solely on submission data.
  for (const challenge of Object.keys(submissions || {})) {
    let bestTeam = null;
    let bestScore = -Infinity;
    let bestTs = null;
    let bestTsStr = null;
    const teams = submissions[challenge] || {};
    for (const team of Object.keys(teams)) {
      const subs = teams[team] || [];
      for (const [tsStr, scoreRaw] of subs) {
        const score = Number(scoreRaw);
        const ts = parseDDMMYYYY_HHMMSS(tsStr);
        if (!ts) continue;
        if (
          score > bestScore ||
          (score === bestScore && bestTs && ts < bestTs)
        ) {
          bestTeam = team;
          bestScore = score;
          bestTs = ts;
          bestTsStr = tsStr;
        }
      }
    }
    if (bestTeam !== null) {
      highscores[challenge] = [bestTeam, bestScore, bestTsStr];
    }
  }
  return highscores;
}

/*
 * Badges: Determine which teams earn a badge for each challenge.  A team
 * earns the badge for a challenge if it submits a score greater than or
 * equal to the `badge_score` within the challenge window.  Badge IDs
 * default to the challenge name itself; modify this logic if your badge
 * identifiers differ.  The returned object maps each team to an array of
 * badge IDs.
 */
export function getBadges(waves, submissions) {
  const badges = {};
  for (const waveName of Object.keys(waves || {})) {
    const wave = waves[waveName] || {};
    for (const challenge of Object.keys(wave)) {
      const cfg = wave[challenge];
      if (!cfg || typeof cfg !== 'object') continue;
      const thresholdRaw = cfg.badge_score;
      if (thresholdRaw === null || thresholdRaw === undefined) continue;
      const threshold = Number(thresholdRaw);
      if (!isFinite(threshold)) continue;
      const cStart = parseDDMMYYYY_HHMMSS(cfg.start);
      const cEnd = parseDDMMYYYY_HHMMSS(cfg.end);
      if (!cStart || !cEnd) continue;
      const challSubs = (submissions && submissions[challenge]) || {};
      for (const team of Object.keys(challSubs)) {
        let earned = false;
        for (const [tsStr, scoreRaw] of challSubs[team] || []) {
          const ts = parseDDMMYYYY_HHMMSS(tsStr);
          if (!ts) continue;
          if (ts >= cStart && ts <= cEnd && Number(scoreRaw) >= threshold) {
            earned = true;
            break;
          }
        }
        if (earned) {
          const badgeId = challenge;
          if (!badges[team]) badges[team] = [];
          if (!badges[team].includes(badgeId)) badges[team].push(badgeId);
        }
      }
    }
  }
  // Ensure every team appearing in the submissions is represented in the result
  for (const teams of Object.values(submissions || {})) {
    for (const team of Object.keys(teams || {})) {
      if (!badges[team]) badges[team] = [];
    }
  }
  return badges;
}

/*
 * Overall ranking: Summarise the accumulated points for each team across all
 * challenges and waves.  Points correspond to the time‑weighted ticks divided
 * by 3600 (one point per hour of “leading” time).  The function returns an
 * array of `[team, points]` pairs sorted in descending order of points.
 */
export function getRanking(waves, submissions) {
  // First compute the time‑weighted ticks across all challenges and waves
  const ticks = calcAllTicks(waves, submissions, null, null);
  // Convert ticks to base points (points per hour)
  const basePoints = {};
  for (const [team, tickCount] of Object.entries(ticks)) {
    basePoints[team] = tickCount / 3600;
  }
  // Compute badge bonuses and add to base points
  const bonuses = computeBadgeBonuses(waves, submissions);
  const allTeams = new Set([...Object.keys(basePoints), ...Object.keys(bonuses)]);
  const ranking = [];
  for (const team of allTeams) {
    const pts = (basePoints[team] || 0) + (bonuses[team] || 0);
    ranking.push([team, pts]);
  }
  ranking.sort((a, b) => b[1] - a[1]);
  return ranking;
}

/*
 * Instantaneous rates: Compute the point accumulation rate over the last
 * second for each team.  Rates are derived by integrating ticks over the
 * interval [now − 1s, now] and converting to points per hour.  The return
 * value is an object whose keys are team names and values have the shape
 * `{ overallRate: number }`.  Teams with no active contributions in the
 * window will have a zero rate.
 */
export function getRates(waves, submissions) {
  /*
   * Compute per‑challenge instantaneous rates and rankings.  The top team
   * (first place) in a challenge is awarded 1 point per hour, the second
   * receives 1/2, the third 1/3, and so on.  Teams with no valid score in
   * a challenge receive a rate of 0 for that challenge.  This function
   * deliberately omits any overall rate calculation.
   *
   * Returns an object mapping each team to an object of the form:
   * {
   *   challengeRanks: { challengeName: rank, ... },
   *   challengeRates: { challengeName: rate, ... }
   * }
   */
  const now = new Date();
  // Collect all unique challenge names from waves and submissions
  const allChallenges = new Set();
  for (const waveName of Object.keys(waves || {})) {
    const wave = waves[waveName] || {};
    for (const ch of Object.keys(wave)) {
      allChallenges.add(ch);
    }
  }
  for (const ch of Object.keys(submissions || {})) {
    allChallenges.add(ch);
  }
  // Collect all team names from submissions
  const teamSet = new Set();
  for (const ch of Object.keys(submissions || {})) {
    const teams = submissions[ch] || {};
    for (const team of Object.keys(teams)) {
      teamSet.add(team);
    }
  }
  // Prepare result structure
  const result = {};
  for (const team of teamSet) {
    result[team] = { challengeRanks: {}, challengeRates: {} };
  }
  // For each challenge compute ranking and assign harmonic weights
  for (const challengeName of allChallenges) {
    // Gather all wave configurations for this challenge
    const cfgs = [];
    for (const waveName of Object.keys(waves || {})) {
      const wave = waves[waveName] || {};
      if (wave[challengeName]) {
        cfgs.push(wave[challengeName]);
      }
    }
    // Compute best score per team within valid windows up to now
    const bestScores = {};
    for (const cfg of cfgs) {
      const cStart = parseDDMMYYYY_HHMMSS(cfg.start);
      const cEnd = parseDDMMYYYY_HHMMSS(cfg.end);
      if (!cStart || !cEnd) continue;
      // Skip if the challenge hasn't started yet
      if (now < cStart) continue;
      const challSubs = (submissions && submissions[challengeName]) || {};
      for (const team of Object.keys(challSubs)) {
        const subs = challSubs[team] || [];
        for (const [tsStr, scoreRaw] of subs) {
          const ts = parseDDMMYYYY_HHMMSS(tsStr);
          if (!ts) continue;
          // Only consider submissions up to now and not after cEnd
          if (ts > now || ts > cEnd) continue;
          const score = Number(scoreRaw);
          if (!isFinite(score)) continue;
          if (!(team in bestScores) || score > bestScores[team]) {
            bestScores[team] = score;
          }
        }
      }
    }
    // Sort teams by descending score; ties broken by team name for determinism
    const rankingArr = Object.entries(bestScores)
      .sort((a, b) => {
        const diff = b[1] - a[1];
        if (diff !== 0) return diff;
        return a[0] < b[0] ? -1 : 1;
      })
      .map(([team]) => team);
    // Build rank map (1-based index)
    const rankMap = {};
    for (let i = 0; i < rankingArr.length; i++) {
      rankMap[rankingArr[i]] = i + 1;
    }
    // Assign rank and rate for each team
    for (const team of teamSet) {
      const rank = rankMap[team] || 0;
      result[team].challengeRanks[challengeName] = rank;
      result[team].challengeRates[challengeName] = rank > 0 ? RANK_POINTS[rank-1] : 0;
    }
  }
  return result;
}


export function getCurrentWave(waves) {
  // parse "dd/mm/yyyy hh:mm:ss" → Date
  const parseDate = (str) => {
    if (!str || typeof str !== "string") return null;
    const [d, m, rest] = str.split("/");
    if (!d || !m || !rest) return null;
    const [y, t] = rest.split(" ");
    if (!y || !t) return null;
    const iso = `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}T${t}`;
    const dt = new Date(iso);
    return Number.isNaN(dt.getTime()) ? null : dt;
  };

  // find the earliest start time among challenges in a wave
  const getWaveStart = (challenges) => {
    let earliest = null;
    for (const challenge of Object.values(challenges)) {
      const s = parseDate(challenge.start);
      if (s && (!earliest || s < earliest)) earliest = s;
    }
    return earliest;
  };

  const now = new Date();
  let currentWaveNum = 0;
  let latestStart = null;

  // loop over all waves and pick the one that started most recently but before now
  for (const [waveName, challenges] of Object.entries(waves)) {
    const start = getWaveStart(challenges);
    const match = waveName.match(/\d+/);
    const waveNum = match ? parseInt(match[0], 10) : 0;

    if (start && start <= now && (!latestStart || start > latestStart)) {
      latestStart = start;
      currentWaveNum = waveNum;
    }
  }

  return currentWaveNum; // returns 0 if none started yet
}

export function extractTeamAcronym(teamStr) {
  if (!teamStr || typeof teamStr !== "string") return "None";
      const match = teamStr.match(/\(([^()]+)\)\s*$/); // last (...) at end
      return match ? match[1].trim() : "None";
}

export function hoursSince(ddmmyyyyHHMMSS) {
 if (!ddmmyyyyHHMMSS || typeof ddmmyyyyHHMMSS !== "string") return "–";
    // expect "23/05/2025 14:00:00"
    const [d, m, rest] = ddmmyyyyHHMMSS.split("/");
    if (!d || !m || !rest) return "–";
    const [y, t] = rest.split(" ");
    if (!y || !t) return "–";
    // build ISO-ish local string: yyyy-mm-ddThh:mm:ss (no timezone => local)
    const isoLike = `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}T${t}`;
    const when = new Date(isoLike);
    if (Number.isNaN(when.getTime())) return "–";
    const now = new Date();
    const ms = now - when;
    if (ms < 0) return "0h"; // future protection
    const hrs = Math.floor(ms / (1000 * 60 * 60));
    return `${hrs}h`;
};

export function fromApiDate(dateStr) {
  if (!dateStr || typeof dateStr !== "string") return null;

  // Expect format "DD/MM/YYYY HH:MM:SS"
  const [datePart, timePart] = dateStr.split(" ");
  if (!datePart || !timePart) return null;

  const [day, month, year] = datePart.split("/").map(Number);
  const [hours, minutes, seconds] = timePart.split(":").map(Number);

  // Construct local Date object (not UTC)
  return new Date(year, month - 1, day, hours, minutes, seconds);
}

//////////////
/// Charts ///
//////////////

/*
 * Compute dummy scores-over-time data for chart testing.  This helper returns
 * a static time series for two example teams.  Each team’s entry is an
 * array of objects with `time` (milliseconds since epoch) and `score`
 * fields.  Initially this returns hard-coded values so the chart can
 * render without relying on live data.  If waves and submissions data
 * are provided, callers can replace this logic with a real calculation.
 */
export function computeChartScoresOverTime(waves, submissions, noIntervals = 20) {
  /*
   * Generate a time series of accumulated points for each team.  We sample
   * the scoring function evenly across the entire contest duration from
   * the earliest challenge start to the latest challenge end.  Points
   * include both the continuous Formula‑1 weighted contribution and any
   * one‑time badge bonuses earned by surpassing `badge_score`.  Badge
   * points are credited from the moment they are earned onward.
   */
  // Collect all team names from submissions
  const teamSet = new Set();
  for (const challenge of Object.keys(submissions || {})) {
    const teams = submissions[challenge] || {};
    for (const team of Object.keys(teams)) {
      teamSet.add(team);
    }
  }
  // If there are no teams, return an empty result
  if (teamSet.size === 0) {
    return {};
  }
  // Determine overall start and end times across all challenges.
  // minStart tracks the earliest challenge start; maxEnd tracks the latest challenge end.
  let minStart = null;
  let maxEnd = null;
  for (const waveName of Object.keys(waves || {})) {
    const wave = waves[waveName] || {};
    for (const challenge of Object.keys(wave)) {
      const cfg = wave[challenge];
      if (!cfg || typeof cfg !== 'object') continue;
      const cStart = parseDDMMYYYY_HHMMSS(cfg.start);
      const cEnd = parseDDMMYYYY_HHMMSS(cfg.end);
      if (!cStart || !cEnd) continue;
      if (!minStart || cStart < minStart) {
        minStart = new Date(cStart.getTime());
      }
      if (!maxEnd || cEnd > maxEnd) {
        maxEnd = new Date(cEnd.getTime());
      }
    }
  }
  // If no valid window exists, return zeros at current time
  if (!minStart || !maxEnd || minStart >= maxEnd) {
    const nowMs = Date.now();
    const result = {};
    for (const team of teamSet) {
      result[team] = [{ time: nowMs, score: 0 }];
    }
    return result;
  }
  // Clamp the chart end time to the current time.  This ensures that if the
  // contest is still ongoing (now is before the last challenge end) the
  // points reflect progress up to now rather than projecting through the
  // entire challenge window.  Conversely, if now is after all challenges
  // have ended, using the challenge end time has no effect because
  // calcAllTicks clamps integration windows to each challenge’s end.
  const nowMs = Date.now();
  const effectiveEnd = new Date(Math.min(maxEnd.getTime(), nowMs));
  // Precompute earliest badge achievement per team per challenge
  const badgeEvents = {};
  for (const waveName of Object.keys(waves || {})) {
    const wave = waves[waveName] || {};
    for (const challenge of Object.keys(wave)) {
      const cfg = wave[challenge];
      if (!cfg || typeof cfg !== 'object') continue;
      const threshRaw = cfg.badge_score;
      const pointsRaw = cfg.badge_points;
      if (threshRaw === null || threshRaw === undefined) continue;
      if (pointsRaw === null || pointsRaw === undefined) continue;
      const threshold = Number(threshRaw);
      const badgePts = Number(pointsRaw);
      if (!isFinite(threshold) || !isFinite(badgePts)) continue;
      const cStart = parseDDMMYYYY_HHMMSS(cfg.start);
      const cEnd = parseDDMMYYYY_HHMMSS(cfg.end);
      if (!cStart || !cEnd) continue;
      const challSubs = (submissions && submissions[challenge]) || {};
      for (const team of Object.keys(challSubs)) {
        const subs = challSubs[team] || [];
        let earliest = null;
        for (const [tsStr, scoreRaw] of subs) {
          const ts = parseDDMMYYYY_HHMMSS(tsStr);
          if (!ts) continue;
          const score = Number(scoreRaw);
          if (ts >= cStart && ts <= cEnd && score >= threshold) {
            if (!earliest || ts < earliest) {
              earliest = new Date(ts.getTime());
            }
          }
        }
        if (earliest) {
          if (!badgeEvents[team]) badgeEvents[team] = {};
          if (!badgeEvents[team][challenge] || earliest < badgeEvents[team][challenge].ts) {
            badgeEvents[team][challenge] = { ts: earliest, points: badgePts };
          }
        }
      }
    }
  }
  // Build result structure
  const result = {};
  for (const team of teamSet) {
    result[team] = [];
  }
  const intervals = Math.max(1, Math.floor(noIntervals));
  const startMs = minStart.getTime();
  // Use the clamped end time computed above
  const effectiveEndMs = effectiveEnd.getTime();
  // If there is only one interval we ignore the denominator to avoid division by zero.
  const step = (effectiveEndMs - startMs) / ((intervals - 1) || 1);
  // Accumulated badge bonus per team
  const cumBonus = {};
  for (const team of teamSet) {
    cumBonus[team] = 0;
  }
  // For efficient awarding, prepare a sorted queue per team
  const badgeQueue = {};
  for (const team of teamSet) {
    const arr = [];
    if (badgeEvents[team]) {
      for (const ch of Object.keys(badgeEvents[team])) {
        const ev = badgeEvents[team][ch];
        arr.push({ ts: ev.ts.getTime(), points: ev.points });
      }
      arr.sort((a, b) => a.ts - b.ts);
    }
    badgeQueue[team] = arr;
  }
  // Iterate through sample times
  for (let i = 0; i < intervals; i++) {
    // For the last sample use the effective end time exactly; otherwise compute evenly spaced times.
    const tMs = i === intervals - 1 ? effectiveEndMs : Math.round(startMs + step * i);
    const tDate = new Date(tMs);
    // Calculate base ticks and convert to points
    const ticks = calcAllTicks(waves, submissions, null, tDate);
    const basePoints = {};
    for (const [team, tickCount] of Object.entries(ticks)) {
      basePoints[team] = tickCount / 3600;
    }
    // Award badges whose timestamp is <= current sample time
    for (const team of teamSet) {
      const q = badgeQueue[team];
      while (q && q.length && q[0].ts <= tMs) {
        const ev = q.shift();
        cumBonus[team] += ev.points;
      }
    }
    // Write combined score to result
    for (const team of teamSet) {
      const pts = (basePoints[team] || 0) + cumBonus[team];
      result[team].push({ time: tMs, score: pts });
    }
  }
  return result;

}

/*
 * Compute annotation timestamps for charting wave boundaries.  This helper
 * examines each wave, determines the earliest start among its challenges,
 * sorts these start times, and returns all but the earliest one.  The
 * returned values are millisecond timestamps suitable for drawing
 * vertical lines on a timeline.  Omitting the earliest start prevents a
 * redundant line at the chart origin.
 */
export function computeWaveStartTimes(waves) {
  /*
   * Derive annotation timestamps from the waves metadata.  For each wave,
   * determine the earliest challenge start time and collect these times.
   * Sort them ascending and drop the first (earliest) to avoid drawing
   * a line at the very start of the chart.  Return the remaining times
   * as milliseconds since epoch.
   */
  const starts = [];
  for (const waveName of Object.keys(waves || {})) {
    const wave = waves[waveName] || {};
    let earliest = null;
    for (const challenge of Object.keys(wave)) {
      const cfg = wave[challenge];
      if (!cfg || typeof cfg !== 'object') continue;
      const s = parseDDMMYYYY_HHMMSS(cfg.start);
      if (!s) continue;
      if (!earliest || s < earliest) {
        earliest = new Date(s.getTime());
      }
    }
    if (earliest) {
      starts.push(earliest.getTime());
    }
  }
  starts.sort((a, b) => a - b);
  if (starts.length > 0) {
    starts.shift();
  }
  return starts;
}

export function computeChallengeLeads(waves, submissions) {
  // Dummy notable events.  Each entry marks a time at which a team
  // temporarily takes the lead in a challenge.  The challenge ID strings
  // correspond to keys in the symbols map (e.g. 'cheetah', 'miami').
  const events = [
    [ new Date('2025-04-02T00:00:00Z'), 'Alpha Team (ALP)', 'cheetah' ],
    [ new Date('2025-04-03T00:00:00Z'), 'Bravo Team (BRV)', 'miami' ],
  ];

  return [];
}

export function getChallengeScoresOverTime(waves, submissions) {
  return {
    wave_1: {
      challenges: {
        Wave1Challenge1: {
          "Atlas (ATL)": [
            ["2025-10-10T08:00:00Z", 0.95],
            ["2025-10-12T09:00:00Z", 0.82],
            ["2025-10-14T10:30:00Z", 0.75],
            ["2025-10-16T12:00:00Z", 0.68],
            ["2025-10-18T15:00:00Z", 0.63]
          ],
          "Blizzard (BLZ)": [
            ["2025-10-11T09:00:00Z", 0.93],
            ["2025-10-13T11:15:00Z", 0.79],
            ["2025-10-15T13:45:00Z", 0.70],
            ["2025-10-17T14:10:00Z", 0.65],
            ["2025-10-19T10:30:00Z", 0.61]
          ],
          "Comet (CMT)": [
            ["2025-10-09T08:30:00Z", 1.01],
            ["2025-10-11T10:30:00Z", 0.88],
            ["2025-10-13T12:00:00Z", 0.80],
            ["2025-10-15T09:30:00Z", 0.73],
            ["2025-10-17T11:45:00Z", 0.67]
          ]
        },
        Wave1Challenge2: {
          "Orion (ORN)": [
            ["2025-10-10T07:00:00Z", 0.40],
            ["2025-10-12T08:30:00Z", 0.30],
            ["2025-10-14T09:45:00Z", 0.25],
            ["2025-10-16T11:00:00Z", 0.20],
            ["2025-10-18T13:15:00Z", 0.18]
          ],
          "Nebula (NBL)": [
            ["2025-10-09T09:00:00Z", 0.38],
            ["2025-10-11T10:00:00Z", 0.29],
            ["2025-10-13T11:30:00Z", 0.22],
            ["2025-10-15T13:00:00Z", 0.19],
            ["2025-10-17T14:30:00Z", 0.16]
          ],
          "Phoenix (PHX)": [
            ["2025-10-10T08:00:00Z", 0.45],
            ["2025-10-12T09:30:00Z", 0.33],
            ["2025-10-14T11:00:00Z", 0.27],
            ["2025-10-16T12:30:00Z", 0.22],
            ["2025-10-18T14:00:00Z", 0.20]
          ]
        },
        Wave1Challenge3: {
          "Hydra (HYD)": [
            ["2025-10-10T09:00:00Z", 0.83],
            ["2025-10-12T10:30:00Z", 0.76],
            ["2025-10-14T11:45:00Z", 0.71],
            ["2025-10-16T14:00:00Z", 0.68]
          ],
          "Zephyr (ZPH)": [
            ["2025-10-11T07:15:00Z", 0.80],
            ["2025-10-13T08:30:00Z", 0.74],
            ["2025-10-15T10:45:00Z", 0.70],
            ["2025-10-17T12:00:00Z", 0.67]
          ],
          "Titan (TTN)": [
            ["2025-10-11T08:30:00Z", 0.22],
            ["2025-10-13T09:30:00Z", 0.19],
            ["2025-10-15T11:00:00Z", 0.17],
            ["2025-10-17T13:30:00Z", 0.15]
          ]
        }
      }
    },
    wave_2: {
      challenges: {
        Wave2Challenge1: {
          "Aurora (AUR)": [
            ["2025-10-12T07:00:00Z", 0.25],
            ["2025-10-14T10:00:00Z", 0.21],
            ["2025-10-16T12:00:00Z", 0.18],
            ["2025-10-18T15:00:00Z", 0.16]
          ],
          "Pegasus (PGS)": [
            ["2025-10-10T07:30:00Z", 0.33],
            ["2025-10-12T09:00:00Z", 0.26],
            ["2025-10-14T10:30:00Z", 0.22],
            ["2025-10-16T12:00:00Z", 0.18]
          ],
          "Hydra (HYD)": [
            ["2025-10-10T09:00:00Z", 0.83],
            ["2025-10-12T10:30:00Z", 0.76],
            ["2025-10-14T11:45:00Z", 0.71],
            ["2025-10-16T14:00:00Z", 0.68]
          ]
        },
        Wave2Challenge2: {
          "Zephyr (ZPH)": [
            ["2025-10-11T07:15:00Z", 0.80],
            ["2025-10-13T08:30:00Z", 0.74],
            ["2025-10-15T10:45:00Z", 0.70],
            ["2025-10-17T12:00:00Z", 0.67]
          ],
          "Cyclone (CYC)": [
            ["2025-10-10T09:00:00Z", 0.50],
            ["2025-10-12T11:00:00Z", 0.43],
            ["2025-10-14T12:30:00Z", 0.37],
            ["2025-10-16T15:00:00Z", 0.33]
          ],
          "Kraken (KRK)": [
            ["2025-10-09T08:00:00Z", 0.60],
            ["2025-10-11T09:30:00Z", 0.52],
            ["2025-10-13T11:00:00Z", 0.46],
            ["2025-10-15T13:00:00Z", 0.40]
          ]
        },
        Wave2Challenge3: {
          "Phoenix (PHX)": [
            ["2025-10-10T08:00:00Z", 0.45],
            ["2025-10-12T09:30:00Z", 0.33],
            ["2025-10-14T11:00:00Z", 0.27],
            ["2025-10-16T12:30:00Z", 0.22],
            ["2025-10-18T14:00:00Z", 0.20]
          ],
          "Nebula (NBL)": [
            ["2025-10-09T09:00:00Z", 0.38],
            ["2025-10-11T10:00:00Z", 0.29],
            ["2025-10-13T11:30:00Z", 0.22],
            ["2025-10-15T13:00:00Z", 0.19],
            ["2025-10-17T14:30:00Z", 0.16]
          ],
          "Atlas (ATL)": [
            ["2025-10-10T08:00:00Z", 0.95],
            ["2025-10-12T09:00:00Z", 0.82],
            ["2025-10-14T10:30:00Z", 0.75],
            ["2025-10-16T12:00:00Z", 0.68],
            ["2025-10-18T15:00:00Z", 0.63]
          ]
        }
      }
    },
    wave_3: {
      challenges: {
        Wave3Challenge1: {
          "Comet (CMT)": [
            ["2025-10-09T08:30:00Z", 1.01],
            ["2025-10-11T10:30:00Z", 0.88],
            ["2025-10-13T12:00:00Z", 0.80],
            ["2025-10-15T09:30:00Z", 0.73],
            ["2025-10-17T11:45:00Z", 0.67]
          ],
          "Titan (TTN)": [
            ["2025-10-11T08:30:00Z", 0.22],
            ["2025-10-13T09:30:00Z", 0.19],
            ["2025-10-15T11:00:00Z", 0.17],
            ["2025-10-17T13:30:00Z", 0.15]
          ],
          "Zephyr (ZPH)": [
            ["2025-10-11T07:15:00Z", 0.80],
            ["2025-10-13T08:30:00Z", 0.74],
            ["2025-10-15T10:45:00Z", 0.70],
            ["2025-10-17T12:00:00Z", 0.67]
          ]
        },
        Wave3Challenge2: {
          "Hydra (HYD)": [
            ["2025-10-10T09:00:00Z", 0.83],
            ["2025-10-12T10:30:00Z", 0.76],
            ["2025-10-14T11:45:00Z", 0.71],
            ["2025-10-16T14:00:00Z", 0.68]
          ],
          "Aurora (AUR)": [
            ["2025-10-12T07:00:00Z", 0.25],
            ["2025-10-14T10:00:00Z", 0.21],
            ["2025-10-16T12:00:00Z", 0.18],
            ["2025-10-18T15:00:00Z", 0.16]
          ],
          "Nebula (NBL)": [
            ["2025-10-09T09:00:00Z", 0.38],
            ["2025-10-11T10:00:00Z", 0.29],
            ["2025-10-13T11:30:00Z", 0.22],
            ["2025-10-15T13:00:00Z", 0.19]
          ]
        },
        Wave3Challenge3: {
          "Blizzard (BLZ)": [
            ["2025-10-11T09:00:00Z", 0.93],
            ["2025-10-13T11:15:00Z", 0.79],
            ["2025-10-15T13:45:00Z", 0.70],
            ["2025-10-17T14:10:00Z", 0.65]
          ],
          "Orion (ORN)": [
            ["2025-10-10T07:00:00Z", 0.40],
            ["2025-10-12T08:30:00Z", 0.30],
            ["2025-10-14T09:45:00Z", 0.25],
            ["2025-10-16T11:00:00Z", 0.20]
          ],
          "Phoenix (PHX)": [
            ["2025-10-10T08:00:00Z", 0.45],
            ["2025-10-12T09:30:00Z", 0.33],
            ["2025-10-14T11:00:00Z", 0.27],
            ["2025-10-16T12:30:00Z", 0.22]
          ]
        }
      }
    }
  };
}
