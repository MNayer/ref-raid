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
 * Internal weight vector used to distribute the “points budget” among the top
 * performers in each challenge at any instant.  This matches the Formula 1
 * scoring system used in the original scoreboard.js: the top ten positions
 * receive 25, 18, 15, 12, 10, 8, 6, 4, 2 and 1 parts respectively.
 */
const F1_WEIGHTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];
const F1_TOTAL = F1_WEIGHTS.reduce((a, b) => a + b, 0);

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
    return arr.slice(0, F1_WEIGHTS.length);
  }
  let ranking = getRanking();
  let lastTs = start;
  // Accrue ticks from lastTs up to the provided timestamp
  function accrue(toTs) {
    const seconds = Math.max(0, (toTs - lastTs) / 1000);
    if (seconds > 0) {
      for (let i = 0; i < ranking.length; i++) {
        const team = ranking[i].team;
        const weight = F1_WEIGHTS[i] / F1_TOTAL;
        teamTicks[team] += seconds * weight * 4;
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
  const ticks = calcAllTicks(waves, submissions, null, null);
  return ticksToRanking(ticks);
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
  const now = new Date();
  const oneSecondAgo = new Date(now.getTime() - 1000);
  // Convert global boundaries to strings in the expected format for
  // calcAllTicks; since parseDDMMYYYY_HHMMSS accepts Date objects directly
  // we can pass the Date objects themselves.
  const ticks = calcAllTicks(waves, submissions, oneSecondAgo, now);
  const rates = {};
  for (const [team, tickCount] of Object.entries(ticks)) {
    // Points per hour for one second of accrual: tickCount already
    // incorporates seconds and the 4× weighting factor; dividing by 3600
    // yields points.  If there was no accrual in the last second this will
    // naturally be zero.
    rates[team] = { overallRate: tickCount / 3600 };
  }
  // Ensure every team appearing in submissions is represented with a rate
  for (const teams of Object.values(submissions || {})) {
    for (const team of Object.keys(teams || {})) {
      if (!rates[team]) rates[team] = { overallRate: 0 };
    }
  }
  return rates;
}

//export function getHighscores(waves, submissions) {
//  let highscores = {
//    "cheetah": ["Debug Dingos (DED)", 0.1876, "14/05/2025 13:40:43"],
//    "locusta": ["Backprop Bandits (BAB)", 0.1041, "07/05/2025 01:56:21"],
//    "thomas": ["Debug Dingos (DED)", 0.7215, "08/05/2025 12:25:12"]
//  };
//  return highscores;
//}
//
//export function getBadges(waves, submissions) {
//  let badges = {
//    "Debug Dingos (DED)": ["cheetah", "thomas"],
//    "Backprop Bandits (BAB)": ["locusta"]
//  };
//  return badges;
//}
//
//export function getRanking(waves, submissions) {
//  let ranking = [
//    ["Sigmoid Sniffers (SIS)", 3563.96],
//    ["Backprop Bandits (BAB)", 3051.62],
//    ["Debug Dingos (DED)", 3005.39],
//    ["Botnet Busters (BOB)", 2947.38],
//    ["Neural Ninjas (NEN)", 2276.51],
//    ["Hackintosh Heros (HAH)", 1659.03]
//  ];
//  return ranking;
//}
//
//export function getRates(waves, submissions) {
//  const rates = {
//    "Sigmoid Sniffers (SIS)": { overallRate: 3.96 },
//    "Backprop Bandits (BAB)": { overallRate: 1.62 },
//    "Debug Dingos (DED)": { overallRate: 5.39 },
//    "Botnet Busters (BOB)": { overallRate: 7.38 },
//    "Neural Ninjas (NEN)": { overallRate: 6.51 },
//    "Hackintosh Heros (HAH)": { overallRate: 9.03 }
//  };
//  return rates;
//}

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
