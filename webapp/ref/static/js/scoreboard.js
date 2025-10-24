import * as utils from './utils.js';
import * as plots from './plots.js';

///////////////////
//// WAVES API ////
///////////////////

const wavesCache = {
  data: null,
  time: 0
};

async function fetchWaves() {
  const cacheLifetime = 1 * 60 * 1000; // 1 minute
  const now = Date.now();

  if (wavesCache.data && (now - wavesCache.time < cacheLifetime)) {
    return wavesCache.data;
  }

  const res = await fetch('/api/waves');
  const data = await res.json();

  wavesCache.data = data;
  wavesCache.time = now;

  return data;
}

/////////////////////////
//// SUBMISSIONS API ////
/////////////////////////

const submissionsCache = {
  data: null,
  time: 0
};

async function fetchSubmissions() {
  const cacheLifetime = 1 * 60 * 1000; // 1 minute
  const now = Date.now();

  if (submissionsCache.data && (now - submissionsCache.time < cacheLifetime)) {
    return submissionsCache.data;
  }

  const res = await fetch('/api/submissions');
  const data = await res.json();

  submissionsCache.data = data;
  submissionsCache.time = now;

  return data;
}

////////////////////
//// HIGHSCORES ////
////////////////////

async function renderHighscores(waves, highscores, init) {

  // Get the current wave number
  const currentWave = utils.getCurrentWave(waves);

  // On first run only: set labels, set current wave, en-/disable wave panels
  if (init) {
    // clear states
    document.querySelectorAll('[id^="highscore-wave-panel-"]').forEach((panel) => {
      panel.classList.remove("is-active");
    });
    document.querySelectorAll('[id^="highscore-wave-panel-link-"]').forEach((link) => {
      link.classList.remove("is-current", "is-disabled");
      const num = parseInt(link.id.match(/(\d+)$/)?.[1] || "0", 10);
      link.textContent = num;
    });
    // set active panel and label
    const activePanel = document.getElementById(`highscore-wave-panel-${currentWave}`);
    if (activePanel) activePanel.classList.add("is-active");

    document.querySelectorAll('[id^="highscore-wave-panel-link-"]').forEach((link) => {
      const num = parseInt(link.id.match(/(\d+)$/)?.[1] || "0", 10);
      if (num === currentWave) {
        link.classList.add("is-current");
        link.textContent = `Wave ${num}`;
      } else if (num > currentWave) {
        link.classList.add("is-disabled");
      }
    });
  }

  // Render all waves up to and including current
  Object.entries(waves).forEach(([waveName, challenges], waveIdx) => {
    
    const waveNum = parseInt(waveName.match(/\d+/)?.[0] || "0", 10);
    if (waveNum > currentWave) return; // Skip future waves
    
    Object.entries(challenges).forEach(([challengeName, challengeData], challengeIdx) => {

      const panelId = `highscore-challenge-panel-${waveIdx + 1}-${challengeIdx + 1}`;
      const panel = document.getElementById(panelId);

      const hs = highscores[challengeName];
      const team = hs ? utils.extractTeamAcronym(hs[0]) : "None";
      const highscore = hs ? parseFloat(hs[1]) || "0.00" : "0.00";
      const ts = hs ? utils.hoursSince(hs[2]) : "0h";

      panel.innerHTML = `
        <div class="block is-size-6" style="text-transform: uppercase; margin-bottom: 0;">
          <strong>${challengeName}</strong>
        </div>
        <div class="mt-0 py-2 content is-size-4"
             style="margin-bottom: 0; color: var(--fontcolor);">
          <strong class="mt-0 py-2 content is-size-5">Highscore</strong><br>
          <strong class="mt-0 py-2 content is-size-3">${Number(highscore).toFixed(4)}</strong>
        </div>
        <div>
          <em>${team} ~ ${ts}</em>
        </div>
      `;

    });
  });
}

/////////////////
//// RANKING ////
/////////////////

function updateRanking(ranking, badges, rates) {
  const tbody = document.getElementById('ranking-table-body');
  if (!tbody) return;

  const existing = new Map(
    Array.from(tbody.querySelectorAll('tr')).map(tr => [tr.dataset.acronym, tr])
  );

  const seen = new Set();

  ranking.forEach(([team, score], index) => {
    const acronym = utils.extractTeamAcronym(team);
    let row = existing.get(acronym);

    // create row if missing
    if (!row) {
      row = document.createElement('tr');
      row.dataset.acronym = acronym;
      row.innerHTML = `
        <th class="rank"></th>
        <td class="team has-text-left"></td>
        <td class="badges" align="left"></td>
        <td class="score" align="right" id="ranking-score-${acronym}"></td>
      `;
    }

    const rankCell = row.querySelector('.rank');
    const teamCell = row.querySelector('.team');
    const badgesCell = row.querySelector('.badges');
    const scoreCell = row.querySelector('.score');

    // rank and team
    const newRank = String(index + 1);
    if (rankCell.textContent !== newRank) rankCell.textContent = newRank;
    if (teamCell.textContent !== team) teamCell.textContent = team;

    // badges
    const teamBadges = badges[team] || [];
    const badgeKey = teamBadges.join(',');
    if (badgesCell.dataset.key !== badgeKey) {
      badgesCell.dataset.key = badgeKey;
      badgesCell.innerHTML = teamBadges
        .map(b => {
          const displayName = b.charAt(0).toUpperCase() + b.slice(1);
          return `
            <span class="custom-tooltip-container">
              <img 
                src="/static/badges/${b}.svg"
                onerror="this.onerror=null; this.src='/static/badges/default.svg';"
                title="${displayName} Hero"
                style="height:1em; vertical-align: middle; horizontale-align: middle; width: 1.5em; margin-bottom:-0em;" >
              <span class="custom-tooltip">
                <img 
                  src="/static/trophys/${b}.png"
                  style="width: 16rem;"
                  onerror="this.onerror=null; this.src='/static/trophys/default.png';" 
                  class="tooltip-image" >
                <br>
                <span class="tooltip-text">${displayName}<br>Hero</span>
              </span>
            </span>
          `;
        })
        .join(' ');
    }

    // score (with overall rate in tooltip)
    const newScore = Number(score).toFixed(2);
    const overall = rates && rates[team] && typeof rates[team].overAllRate === 'number'
      ? Number(rates[team].overAllRate).toFixed(2)
      : 'n/a';
    let tooltip = "";
    if (rates && rates[team]) {
        let overAllRate = 0;
    	for (let challenge in rates[team].challengeRanks) {
	    const challengeUpper = challenge.charAt(0).toUpperCase() + challenge.slice(1);
	    const rank = rates[team].challengeRanks[challenge];
	    const rate = rates[team].challengeRates[challenge];
            if (rank > 0) {
                tooltip += `${challengeUpper}: ${rank} (${Number(rate).toFixed(2)}/h)<br>`;
		overAllRate += rate;
	    }
	}
        tooltip += `Total: ${Number(overAllRate).toFixed(2)}/h`;
    }

    if (scoreCell.dataset.score !== newScore || scoreCell.dataset.overall !== String(overall)) {
      scoreCell.dataset.score = newScore;
      scoreCell.dataset.overall = String(overall);
      scoreCell.innerHTML = `
        <span class="custom-tooltip-container">
          <span class="score-value">${newScore}</span>
          <span class="custom-tooltip">
            ${tooltip}
          </span>
        </span>
      `;
    }

    // place row in correct position
    const anchor = tbody.children[index] || null;
    if (row !== anchor) tbody.insertBefore(row, anchor);

    seen.add(acronym);
  });

  // remove old rows
  Array.from(tbody.querySelectorAll('tr')).forEach(tr => {
    if (!seen.has(tr.dataset.acronym)) tr.remove();
  });

}
  
  // const ratesPerTeam = Object.fromEntries(rates.map(entry => [entry.team, entry.score]));

  // scores.forEach((score, index) => {
  //   const badges_team = badges[score.team] || [];
  //   const badges_html = badges_team.map(badge => createBadgeElement(badge)).join(' ');
  //   const row = document.createElement('tr');
  //   row.innerHTML = `
  //     <th>${index + 1}</th>
  //     <td class="has-text-left">${score.team}</td>
  //     <td align="left">${badges_html}</td>
  //     <td align="right" data-tooltip="${(ratesPerTeam[score.team]*3600).toFixed(2)}/h">${score.score.toFixed(2)}</td>
  //   `;
  //   tbody.appendChild(row);
  // });


///////////////////
//// COUNTDOWN ////
///////////////////

async function updateCountdown() {
  const waves = await fetchWaves();
  Object.entries(waves).forEach(([waveName, challenges]) => {

      // extract wave idx ("Wave 3" -> 3)
      const match = waveName.match(/\d+/);
      const waveIdx = match ? parseInt(match[0], 10) : 0;

      // assume all challenges share same times -> take the first
      const firstChallenge = Object.values(challenges)[0];
      const waveStartTime = utils.fromApiDate(firstChallenge.start);
      const waveEndTime   = utils.fromApiDate(firstChallenge.end);

      const ticks = document.getElementById("highscore-ticks-wave-" + waveIdx);
      const tickspb = document.getElementById("highscore-ticks-pb-wave-" + waveIdx);

      const now = new Date();
      const diff = waveEndTime - now;
    
      if (diff <= 0) {
        ticks.innerHTML = "Remaining: 00h 00m 00s";
        return;
      }
    
      // Remaining time
      const hours = Math.floor(diff / 1000 / 60 / 60);
      const minutes = Math.floor((diff / 1000 / 60) % 60);
      const seconds = Math.floor((diff / 1000) % 60);
    
      ticks.innerHTML = `Remaining: ${String(hours).padStart(2, '0')}h ${String(minutes).padStart(2, '0')}m ${String(seconds).padStart(2, '0')}s`;
    
      // Progress bar (second resolution)
      const totalDuration = (waveEndTime - waveStartTime) / 1000; // in seconds
      const elapsed = (now - waveStartTime) / 1000; // in seconds
    
      let progress = (elapsed / totalDuration) * 100;
      progress = Math.max(0, Math.min(progress, 100));  
      tickspb.value = progress;

    });
}

////////////////////
//// CHALLENGES ////
////////////////////

function initChallenges({ init = true, currentWave = 1 } = {}) {
  console.log("initChallenges", { init, currentWave });
  if (!init) return;

  const root = document.getElementById('challenges');
  if (!root) return;

  // clear states
  root.querySelectorAll('[id^="challenges-wave-panel-"]').forEach(panel => {
    panel.classList.remove('is-active');
  });

  root.querySelectorAll('[id^="challenges-wave-link-"]').forEach(link => {
    link.classList.remove('is-current', 'is-disabled');
    // prefer data attribute; fall back to id suffix
    const num = parseInt(link.dataset.waveidx || (link.id.match(/(\d+)$/)?.[1] || '0'), 10);
    link.textContent = String(num);
  });

  // set active panel
  const activePanel = root.querySelector(`#challenges-wave-panel-${currentWave}`);
  if (activePanel) activePanel.classList.add('is-active');

  // set link labels/states
  root.querySelectorAll('[id^="challenges-wave-link-"]').forEach(link => {
    const num = parseInt(link.dataset.waveidx || (link.id.match(/(\d+)$/)?.[1] || '0'), 10);
    if (num === currentWave) {
      link.classList.add('is-current');
      link.textContent = `Wave ${num}`;
    } else if (num > currentWave) {
      link.classList.add('is-disabled');
    } else {
      // earlier waves stay enabled with plain numeric label
      link.classList.remove('is-disabled');
      link.textContent = String(num);
    }
  });
}

async function updateAll(init=false) {
  // fetch in parallel
  const [waves, submissions] = await Promise.all([
    fetchWaves(),
    fetchSubmissions()
  ]);

  // Highscores
  const highscores = utils.getHighscores(waves, submissions);
  renderHighscores(waves, highscores, init);

  // Ranking
  const ranking = utils.getRanking(waves, submissions);
  const badges = utils.getBadges(waves, submissions);
  const rates = utils.getRates(waves, submissions);
  updateRanking(ranking, badges, rates);

  // Charts
  const scoresOverTime = utils.computeChartScoresOverTime(waves, submissions);
  const waveStartTimes = utils.computeWaveStartTimes(waves);
  plots.renderScorePlot(scoresOverTime, waveStartTimes);

  // const events = utils.computeChallengeLeads(waves, submissions);
  // plots.renderFractionalScorePlot(scoresOverTime, events, waveStartTimes);
  // plots.updateChallengePlots(waves, submissions);

  initChallenges({ init: init, currentWave: utils.getCurrentWave(waves) });
  plots.renderChallengePlots(waves, submissions);
  
}

window.updateAll = (init = false) => updateAll(init).catch(console.error);
window.updateCountdown = () => updateCountdown().catch(console.error);
window.updateScores = () => updateScores().catch(console.error);
