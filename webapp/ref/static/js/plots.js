import * as utils from './utils.js';

const PREDEFINED_COLORS = [
  [180, 19, 45],  // #588b8b
  [10, 56, 52],   // #c8553d
  [193, 26, 66],  // #93b7be
  [111, 21, 59],  // #8ab17d
  [13, 77, 60],   // #e76f51
  [198, 15, 70],  // #a7b7bd
  [192, 43, 32],  // #306b76
];
const NUM_PREDEFINED_COLORS = PREDEFINED_COLORS.length;
var teamColors = {};
function getTeamHSL(team) {
  if (!teamColors[team]) {
    if (Object.keys(teamColors).length >= NUM_PREDEFINED_COLORS) {
      const index = Object.keys(teamColors).length;
      const hue = index * (360 / 1.712)
      teamColors[team] = [hue % 360, 70, 50];
    } else {
      const index = Object.keys(teamColors).length;
      teamColors[team] = PREDEFINED_COLORS[index];
    }
  }
  return teamColors[team];
}

function getTeamColor(team) {
  const c = getTeamHSL(team);
  return `hsl(${c[0]}, ${c[1]}%, ${c[2]}%)`;
}

export function renderScorePlot(scoresOverTime, waveAnnotations) {

  const ctx = document.getElementById('scoreChart').getContext('2d');
  if(Chart.getChart(ctx)) {
    Chart.getChart(ctx)?.destroy();
  }
  const datasets = Object.entries(scoresOverTime).map(([team, scores], index) => {
    // const nameOnly = team.replace(/\s*\([^)]*\)/g, '').trim(); 
    const match = team.match(/\(([^)]+)\)/); // Extracts text inside parentheses
    const acronym = match ? match[1] : team; // Fallback to original if no match
  
    return {
      label: acronym,
      data: scores.map(({ time, score }) => ({ x: new Date(time), y: score })),
      borderColor: getTeamColor(team),
      borderWidth: 1,
      fill: false,
      pointStyle: 'rect',
      pointRadius: 4,
      pointBorderColor: getTeamColor(team),
      pointBackgroundColor: getTeamColor(team),
      pointHoverRadius: 6,
    };
  });

  const annotations = Object.fromEntries(waveAnnotations.map((t, index) => [index, {
    type: 'line',
    borderColor: 'lightgray',
    borderDash: [6, 6],
    borderDashOffset: 0,
    borderWidth: 1,
    scaleID: 'x',
    label: {
      content: `Wave ${index + 2}`,
      display: true
    },
    value: t,
  }]));
  
  new Chart(ctx, {
    type: 'line',
    data: { datasets },
    options: {
      animation: false,
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        x: {
          type: 'time',
          time: {
            unit: 'day',
            displayFormats: {
              day: 'MMM D'
            },
          },
          ticks: {
            color: '#ACB1BE',
            //color: '#000000',
            maxTicksLimit: 8,
            padding: 15
          },
          grid: {
            color: '#343743'
          },
          border: {
            display: false
          }
        },
        y: {
          title: {
            display: true,
            text: 'Points',
            color: '#ACB1BE',
            //color: '#000000',
            padding: { bottom: 5 }
          },
          ticks: {
            color: '#ACB1BE',
            //color: '#000000',
            padding: 10 // optional: add space for y-axis labels too
          },
          grid: {
            color: '#343743'
          },
          border: {
            display: false
          }
        }
      },
      plugins: {
        annotation: {
          annotations
        },
        legend: {
          position: 'top',
          labels: {
            usePointStyle: true,
            padding: 20,
            color: '#ACB1BE', // <-- sets legend text color,
            //color: '#000000', // <-- sets legend text color,
            font: {
              size: 14
            }
          }
        }
      }
    },
    plugins: [ 
      {
        id: 'legendSpacer',
        beforeInit(chart) {
          const originalFit = chart.legend.fit;
          chart.legend.fit = function () {
            originalFit.call(this);
            this.height += 10; // adjust this value to increase space below legend
          };
        }
      }
    ]
  });
}

/////////////////////////
//// CHALLENGE PLOTS ////
/////////////////////////

export function renderChallengePlots(waves, submissions) {
  const waveList = Object.values(waves);
  waveList.forEach((wave, waveIndex) => {
    const challengeKeys = Object.keys(wave);
    challengeKeys.forEach((challenge, challengeIndex) => {
      const challengeInfo = wave[challenge];
      const challengeSubmissions = submissions[challenge];
      if (!challengeSubmissions) return;
      const plotId = `PlotWave${waveIndex + 1}Challenge${challengeIndex + 1}`;
      // Update the name placeholder, if it exists
      const nameId = `PlotNameWave${waveIndex + 1}Challenge${challengeIndex + 1}`;
      const nameEl = document.getElementById(nameId);
      if (nameEl) {
      // Use the challenge slug as the visible title; capitalize here if desired
      nameEl.textContent = challenge;
      }
      renderChallengePlot(challenge, challengeSubmissions, plotId, challengeInfo);
    });
  });
}


function renderChallengePlot(challenge, data, plot_id, challengeInfo = {}) {
  const ctx = document.getElementById(`${plot_id}`).getContext('2d');
  // Tear down any existing chart on this canvas
  const existing = Chart.getChart(ctx);
  if (existing) existing.destroy();

  // Build a scatter dataset for each team, using only the acronym in the legend
  const datasets = Object.entries(data).map(([team, scores]) => {
    const match = team.match(/\(([^)]+)\)/);
    const acronym = match ? match[1] : team;
    return {
      type: 'scatter',
      label: acronym,
      data: scores.map(([time, score]) => ({ x: utils.fromApiDate(time), y: score })),
      borderColor: getTeamColor(team),
      backgroundColor: getTeamColor(team),
      fill: false,
      pointStyle: 'rect',
      pointRadius: 5,
      pointBorderColor: getTeamColor(team),
      pointBackgroundColor: getTeamColor(team),
      pointHoverRadius: 6,
    };
  });

  // Calculate the running high‑score series
  const bestScores = calcChallengeBestScores(data);
  if (bestScores.length > 1) {
    const [, currentBestScore, currentBestTeam] = bestScores[bestScores.length - 1];
    bestScores.push([new Date(), currentBestScore, currentBestTeam]);
    datasets.push({
      type: 'line',
      label: 'Highscore',
      data: bestScores.map(([time, score]) => ({ x: time, y: score })),
      fill: false,
      pointStyle: 'rect',
      pointBorderColor: 'hsl(0, 0%, 70%)',
      pointBackgroundColor: 'hsl(0, 0%, 70%)',
      pointRadius: 0,
      borderColor: 'hsl(0, 0%, 70%)',
      segment: {
        borderColor: 'hsl(0, 0%, 70%)',
        borderDash: [8, 8],
        borderWidth: 1,
      },
    });
  }

  // Draw a baseline if a baseline_score is provided in challengeInfo
  const baseline = typeof challengeInfo.baseline_score === 'number' ? challengeInfo.baseline_score : null;
  if (baseline !== null) {
    const firstTime = bestScores.length > 0
      ? bestScores[0][0]
      : (challengeInfo.start ? fromApiDate(challengeInfo.start) : new Date());
    datasets.push({
      type: 'line',
      label: 'Baseline',
      data: [
        { x: firstTime, y: baseline },
        { x: new Date(Math.min(new Date().getTime(), utils.fromApiDate(challengeInfo.end).getTime())), y: baseline },
      ],
      fill: false,
      pointStyle: 'rect',
      pointBorderColor: 'hsl(190, 50%, 50%)',
      pointBackgroundColor: 'hsl(190, 50%, 50%)',
      pointRadius: 0,
      borderColor: 'hsl(190, 50%, 50%)',
      segment: {
        borderColor: 'hsl(190, 50%, 50%)',
        borderDash: [8, 8],
        borderWidth: 1,
      },
    });
  }

  // Draw a badge line if a badge is provided in challengeInfo
  const badge_score = typeof challengeInfo.badge_score === 'number' ? challengeInfo.badge_score : null;
  if (badge_score !== null) {
    const firstTime = bestScores.length > 0
      ? bestScores[0][0]
      : (challengeInfo.start ? fromApiDate(challengeInfo.start) : new Date());
    datasets.push({
      type: 'line',
      label: 'Badge',
      data: [
        { x: firstTime, y: badge_score },
        { x: new Date(Math.min(new Date().getTime(), utils.fromApiDate(challengeInfo.end).getTime())), y: badge_score },
      ],
      fill: false,
      pointStyle: 'rect',
      pointBorderColor: 'hsl(0, 60%, 70%)',
      pointBackgroundColor: 'hsl(0, 60%, 70%)',
      pointRadius: 0,
      borderColor: 'hsl(0, 60%, 70%)',
      segment: {
        borderColor: 'hsl(0, 60%, 70%)',
        borderDash: [8, 8],
        borderWidth: 1
      },
    });
  }

  // Construct the chart with the combined datasets
  new Chart(ctx, {
    data: { datasets },
    options: {
      animation: false,
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        x: {
          type: 'time',
          time: { unit: 'day', displayFormats: { day: 'MMM D' } },
          ticks: { color: '#ACB1BE', maxTicksLimit: 8, padding: 15 },
          grid: { color: '#343743' },
          border: { display: false },
        },
        y: {
          title: { display: true, text: 'Score', padding: { bottom: 5 }, color: '#ACB1BE' },
          ticks: { color: '#ACB1BE', padding: 10 },
          grid: { color: '#343743' },
          border: { display: false },
        },
      },
      plugins: {
        legend: {
          position: 'top',
          labels: {
            usePointStyle: true,
            padding: 20,
            color: '#ACB1BE',
            font: { size: 14 },
            filter: (item) => item.text !== 'Highscore',
          },
        },
      },
    },
    plugins: [
      {
        id: 'legendSpacer',
        beforeInit(chart) {
          const originalFit = chart.legend.fit;
          chart.legend.fit = function () {
            originalFit.call(this);
            this.height += 10;
          };
        },
      },
    ],
  });
}


// function renderChallengePlot4(challenge, data) {
//   const ctx = document.getElementById(`Plot${challenge}`).getContext('2d');
//   if(Chart.getChart(ctx)) {
//     Chart.getChart(ctx)?.destroy();
//   }
//   const datasets = Object.entries(data).map(([team, scores], index) => {
//     const match = team.match(/\(([^)]+)\)/); // Extract acronym from parentheses
//     const acronym = match ? match[1] : team; // Fallback to team if no match
  
//     return {
//       type: 'scatter',
//       label: acronym,
//       data: scores.map(([time, score]) => ({ x: utils.fromApiDate(time), y: score })),
//       borderColor: getTeamColor(team),
//       backgroundColor: getTeamColor(team),
//       fill: false,
//       pointStyle: 'rect',
//       pointRadius: 5,
//       pointBorderColor: getTeamColor(team),
//       pointBackgroundColor: getTeamColor(team),
//       pointHoverRadius: 6,
//     };
//   });
//   const bestScores = calcChallengeBestScores(data);
//   const [currentBestTs, currentBestScore, currentBestTeam] = bestScores[bestScores.length - 1];
//   bestScores.push([new Date(), currentBestScore, currentBestTeam]);
//   datasets.push({
//     type: 'line',
//     label: "Highscore",
//     // data: bestScores.map(([time, score, team]) => ({x: utils.fromApiDate(time), y: score})),
//     data: bestScores.map(([time, score, team]) => ({x: new Date(time), y: score})),
//     fill: false,
//     // pointStyle: false,
//     pointStyle: 'rect',
//     pointBorderColor: `hsl(0, 0%, 70%)`,
//     pointBackgroundColor: `hsl(0, 0%, 70%)`,
//     pointRadius: 0,
//     borderColor: `hsl(0, 0%, 70%)`,
//     segment: {
//       borderColor: `hsl(0, 0%, 70%)`,
//       borderDash: [8,8],
//       borderWidth: 1
//     }
//   });
  
//   const BASELINES = {
//     miami: 0.6337,
//     cheetah: 0.1576,
//     animagus: 0.1522,
//     falcon: 0.1162,
//     locusta: 0.0176,
//     thomas: 0.2333,
//     snicket: 0.7130,
//     vader: 0.0387,
//     hades: 0.5960,
//     chimera: 0.005,
//     skyfall: 0.250,
//     tsunami: 1,
//   };
//   datasets.push({
//     type: 'line',
//     label: "Baseline",
//     // data: [{x: utils.fromApiDate(bestScores[0][0]), y: BASELINES[challenge]}, {x: new Date(), y: BASELINES[challenge]}],
//     data: [{x: new Date(bestScores[0][0]), y: BASELINES[challenge]}, {x: new Date(), y: BASELINES[challenge]}],
//     fill: false,
//     // pointStyle: false,
//     pointStyle: 'rect',
//     pointBorderColor: `hsl(0, 60%, 70%)`,
//     pointBackgroundColor: `hsl(0, 60%, 70%)`,
//     pointRadius: 0,
//     borderColor: `hsl(0, 60%, 70%)`,
//     segment: {
//       borderColor: `hsl(0, 60%, 70%)`,
//       borderDash: [8,8],
//       borderWidth: 1
//     }
//   });

  
//   new Chart(ctx, {
//     data: { datasets },
//     options: {
//       animation: false,
//       responsive: true,
//       maintainAspectRatio: false,
//       scales: {
//         x: {
//           type: 'time',
//           time: {
//             unit: 'day',
//             displayFormats: {
//               day: 'MMM D'
//             },
//           },
//           ticks: {
//             color: '#ACB1BE',
//             //color: '#000000',
//             maxTicksLimit: 8,
//             padding: 15
//           },
//           grid: {
//             color: '#343743'
//           },
//           border: {
//             display: false
//           }
//         },
//         y: {
//           title: {
//             display: true,
//             text: 'Score',
//             padding: { bottom: 5 },
//             color: '#ACB1BE',
//             //color: '#000000',
//           },
//           ticks: {
//             color: '#ACB1BE',
//             //color: '#000000',
//             padding: 10 // optional: add space for y-axis labels too
//           },
//           grid: {
//             color: '#343743'
//           },
//           border: {
//             display: false
//           }
//         }
//       },
//       plugins: {
//         legend: {
//           position: 'top',
//           labels: {
//             usePointStyle: true,
//             padding: 20,
//             //color: '#000000',
//             color: '#ACB1BE', // <-- sets legend text color,
//             font: {
//               size: 14
//             }
//           }
//         }
//       }
//     },
//     plugins: [ 
//       {
//         id: 'legendSpacer',
//         beforeInit(chart) {
//           const originalFit = chart.legend.fit;
//           chart.legend.fit = function () {
//             originalFit.call(this);
//             this.height += 10; // adjust this value to increase space below legend
//           };
//         }
//       }
//     ]
//   });
// }

function calcChallengeBestScores(teams) {
  const scores = [];
  
  // Get all scores for the challenge
  for (const team in teams) {
    const teamScores = teams[team];
    for (const [ts, score] of teamScores) {
      scores.push([utils.fromApiDate(ts), score, team]);
    }
  }
  
  if (scores.length == 0) {
    return teamTicks;
  }
  
  // Sort the scores by timestamps
  scores.sort(function(a,b){return a[0] - b[0];});
  
  const bestScores = [];
  let bestScore = null;
  let bestTeam = null;
  for (const [ts, score, team] of scores) {
    if (!bestScore || score > bestScore) {
      bestScore = score;
      bestTeam = team;
      bestScores.push([ts, score, team]);
    }
  }
  
  return bestScores;
}



// function getTeamFill(team) {
//   const c = getTeamHSL(team);
//   return `hsl(${c[0]}, ${c[1]*0.7}%, ${c[2] + 5}%)`;
// }

// export function renderFractionalScorePlot(scoresOverTime, events, waveAnnotations) {
//   const ctx = document.getElementById('fractionalScoreChart').getContext('2d');
//   if(Chart.getChart(ctx)) {
//     Chart.getChart(ctx)?.destroy();
//   }
//   let firstValidTime = NaN;
//   for (const values of Object.values(scoresOverTime)) {
//     for (const {time, score} of values) {
//       if (score > 0) {
//         if (isNaN(firstValidTime) || time < firstValidTime) {
//           firstValidTime = time;
//         }
//       }
//     }
//   }
//   const datasets = Object.entries(scoresOverTime)
//   .sort(([teamA, scoresA], [teamB, scoresB]) => {
//     return scoresB[scoresB.length - 1].score - scoresA[scoresA.length - 1].score;
//   })
//   .map(([team, scores], index) => {
//     const match = team.match(/\(([^)]+)\)/); // Extract acronym
//     const acronym = match ? match[1] : team;

//     return {
//       label: acronym,
//       data: scores
//         .filter(({ time, score }) => time >= firstValidTime)
//         .map(({ time, score }) => ({ x: new Date(time), y: score })),
//       borderColor: getTeamColor(team),
//       backgroundColor: getTeamFill(team),
//       pointStyle: 'rect',
//       pointRadius: 0,
//       pointBorderColor: getTeamColor(team),
//       pointBackgroundColor: getTeamColor(team),
//       pointHoverRadius: 0,
//       fill: true,
//     };
//   });
  
//   //symbols = {
//   //  miami: '🌊',
//   //  cheetah: '🐆',
//   //  animagus: '🐺',
//   //  falcon: '🦅',
//   //  locusta: '🧪',
//   //  thomas: '🚄',
//   //  hades: '👹',
//   //  snicket: '🪡',
//   //  vader: '💻',
//   //};
//   const symbols = {
//     miami: '🌊',
//     cheetah: '🐆',
//     animagus: '🐺',
//     falcon: '🦅',
//     locusta: '🧪',
//     thomas: '🚄',
//     hades: '👹',
//     snicket: '🔍',
//     vader: '💻',
//     chimera: '⚖️',
//     skyfall: '🚁',
//     tsunami: '🌊',
//   };
//   const sortedScoresOverTime = Object.entries(scoresOverTime)
//     .sort(([teamA, scoresA], [teamB, scoresB]) => {
//       return scoresB[scoresB.length - 1].score - scoresA[scoresA.length - 1].score;
//     });
  
//   // symbols for high scores
//   const annotations = Object.fromEntries(events.map(([ts, winningTeam, challenge], index) => {
//     // find closest timestamp
//     let closestTs = null;
//     for (const [team, teamScores] of sortedScoresOverTime) {
//       for (const {time, score} of teamScores) {
//         if (!closestTs) {
//           closestTs = time;
//           continue;
//         }
//         if (Math.abs(closestTs - ts.getTime()) > Math.abs(time - ts.getTime()))
//           closestTs = time;
//       }
//     }
//     // calculate y value as sum of all previous teams scores
//     let yValue = 0.;
//     for (const [team, teamScores] of sortedScoresOverTime) {
//       yValue += teamScores.filter(({time, score}) => {
//         return time === closestTs;
//       })[0].score;
//       if (team === winningTeam) break;
//     }
//     yValue += (Math.random() - 0.5) / 20;
//     yValue = Math.max(Math.min(0.95, yValue), 0.05);
//     return [index, {
//       type: 'label',
//       content: [symbols[challenge]],
//       xValue: ts,
//       yValue: yValue,
//       font: {
//         size: 24,
//       },
//     }];
//   }));

//   // lines for wave starts
//   for (let i = 0; i < waveAnnotations.length; i+=1) {
//     annotations[`wave${i}`] = {
//       type: 'line',
//       borderColor: 'lightgray',
//       borderDash: [6, 6],
//       borderDashOffset: 0,
//       borderWidth: 1,
//       scaleID: 'x',
//       label: {
//         content: `Wave ${i + 2}`,
//         display: true
//       },
//       value: waveAnnotations[i],
//     }
//   }
  
//   new Chart(ctx, {
//     type: 'line',
//     data: { datasets },
//     options: {
//       animation: false,
//       responsive: true,
//       maintainAspectRatio: false,
//       scales: {
//         x: {
//           type: 'time',
//           time: {
//             unit: 'day',
//             displayFormats: {
//               day: 'MMM D'
//             },
//           },
//           ticks: {
//             color: '#ACB1BE',
//             //color: '#000000',
//             maxTicksLimit: 8,
//             padding: 15
//           },
//           grid: {
//             display:false,
//           }
//         },
//         y: {
//           stacked: true,
//           title: {
//             color: '#ACB1BE',
//             //color: '#000000',
//             display: true,
//             text: 'Share',
//             padding: { bottom: 5 }
//           },
//           ticks: {
//             display: false,
//             padding: 10 // optional: add space for y-axis labels too
//           },
//           grid: {
//             display:false
//           },
//           min: 0.0,
//           max: 1.0,
//         }
//       },
//       plugins: {
//         annotation: {
//           annotations
//         },
//         legend: {
//           position: 'top',
//           labels: {
//             usePointStyle: true,
//             padding: 20,
//             color: '#ACB1BE', // <-- sets legend text color,
//             //color: '#000000', // <-- sets legend text color,
//             font: {
//               size: 14
//             }
//           }
//       }
//      }
//     },
//     plugins: [ 
//       {
//         id: 'legendSpacer',
//         beforeInit(chart) {
//           const originalFit = chart.legend.fit;
//           chart.legend.fit = function () {
//             originalFit.call(this);
//             this.height += 10; // adjust this value to increase space below legend
//           };
//         }
//       }
//     ]
//   });
// }





// function getTeamFill(team) {
//   const c = getTeamHSL(team);
//   return `hsl(${c[0]}, ${c[1]*0.7}%, ${c[2] + 5}%)`;
// }



// function calcChallengeTicks(teams, startTs, currentTs) {
//   // how many ticks has each team held the flag in one challenge?
//   const teamTicks = {};
//   const scores = [];
//   const teamScores = {};
//   const weights = [
//     25,
//     18,
//     15,
//     12,
//     10,
//     8,
//     6,
//     4,
//     2,
//     1,
//   ];
//   const totalWeight = weights.reduce((a, b) => a + b, 0);
  
//   // Get all scores for the challenge
//   for (const team in teams) {
//     //const teamScores = teams[team];
//     teamTicks[team] = 0.;
//     for (const [ts, score] of teams[team]) {
//       scores.push([utils.fromApiDate(ts), score, team]);
//     }
//   }
  
//   if (scores.length == 0) {
//     return teamTicks;
//   }
  
//   // Sort the scores by timestamps
//   scores.sort(function(a,b){return a[0] - b[0];});
//   if (startTs > scores[scores.length - 1][0])
//     scores.push([startTs, -1, null])
//   scores.push([currentTs, -1, null]);
  

//   // Aggregate the scores
//   // let [lastTs, lastScore, lastTeam] = scores.shift();
//   let ranking = [];
  
//   for (const [ts, score, team] of scores) {
//     // Calculate points based on rank
//     for (let i = 0; i < ranking.length; i++) {
//       // Calculate points
//       const [rankingScore, rankingTeam, rankingTs] = ranking[i];
//       const seconds = ts <= startTs ? 0 : Math.round((ts - rankingTs) / 1000);

//       // Update aggregated scores
//       if (rankingTeam != null) {
//         teamScores[rankingTeam][1] = ts;
//         teamTicks[rankingTeam] += seconds * (weights[i] / totalWeight) * 4;
//       }
//     }

//     if (team != null && (!(team in teamScores) || score > teamScores[team][0])) {
//       teamScores[team] = [score, ts];
//     }

//     // Create ranking
//     ranking = [];
//     for (rankingTeam in teamScores) {
//       const [rankingScore, rankingTs] = teamScores[rankingTeam];
//       ranking.push([rankingScore, rankingTeam, rankingTs]);
//     }
//     ranking.sort(function(a,b){return - a[0] + b[0];});
//   }
  
//   return teamTicks;
// }

// function calcTicks(waves, startTs, currentTs) {
//   // how many ticks has each team held the flag
//   // between startTs and currentTs
  
//   const allScores = [];
//   for (const wave in waves) {
//     const challenges = waves[wave]["challenges"];
//     let waveStartTs = utils.fromApiDate(waves[wave]["start"]);
//     let waveEndTs = utils.fromApiDate(waves[wave]["end"]);
//     if (startTs >= waveEndTs) continue;
//     if (startTs != null && startTs >= waveStartTs && startTs <= waveEndTs) {
//       waveStartTs = startTs;
//     }
//     if (currentTs != null && waveStartTs <= currentTs && currentTs <= waveEndTs)
//       waveEndTs = currentTs;
//     for (const challenge of Object.values(challenges))
//       allScores.push(calcChallengeTicks(challenge, waveStartTs, waveEndTs));
//   }

//   return allScores.reduce((res, cur) => {
//     for (const [key, value] of Object.entries(cur)) {
//       res[key] = (res[key] || 0) + value;
//     }
//     return res;
//   }, {});
// }

// function calculateScores(data, startTs, currentTs) {
//   const teamTicks = calcTicks(data, startTs, currentTs);
//   const pointsPerTick = 1 / 3600;

//   return Object.entries(teamTicks)
//     .sort(([, tickA], [, tickB]) => tickB - tickA) // Sort by ticks (descending)
//     .map(([team, tick]) => ({ team, score: tick * pointsPerTick }));
// }

// function calculateRates(data, currentTs) {
//   const previousTs = new Date(currentTs - 1000)
//   return calculateScores(data, previousTs, currentTs)
// }

// function calculateScoresOverTime(data, no_intervals) {
//   const scoresOverTime = {};
//   const waves = Object.values(data);
//   let startTime = null;
//   let endTime = null;

//   // Find the earliest start and the latest end date of the waves
//   for (const wave of waves) {
//     const waveStartTime = utils.fromApiDate(wave["start"]);
//     const waveEndTime = utils.fromApiDate(wave["end"]);
//     if (startTime == null || waveStartTime < startTime) {
//       startTime = waveStartTime;
//     }
//     if (endTime == null || waveEndTime > endTime) {
//       endTime = waveEndTime;
//     }
//   }
//   const interval = Math.floor((endTime - startTime) / no_intervals);
  
//   for (let time = startTime.getTime(); time <= endTime.getTime(); time += interval) {
//     const currentData = JSON.parse(JSON.stringify(data)); // Deep copy
    
//     // only data up to `time`
//     Object.keys(currentData).forEach(waveNumber => {
//       const wave = currentData[waveNumber];
//       Object.keys(wave["challenges"]).forEach(challengeName => {
//         const challenge = wave["challenges"][challengeName];
//         Object.keys(challenge).forEach(team => {
//           challenge[team] = challenge[team].filter(([ts]) => utils.fromApiDate(ts).getTime() <= time);
//         });
//       });
//     });
  
//     const scores = calculateScores(currentData, startTime, new Date(time));
//     scores.forEach(({ team, score }) => {
//       if (!scoresOverTime[team])
//         scoresOverTime[team] = [];
//       scoresOverTime[team].push({ time, score });
//     });
//   }
  
//   return scoresOverTime;
// }



// function calculateFractionalScoresOverTime(data) {
//   let startTime = null;
//   let endTime = null;
//   for (const wave of Object.values(data)) {
//     const waveStartTime = utils.fromApiDate(wave["start"]);
//     const waveEndTime = utils.fromApiDate(wave["end"]);
//     if (startTime == null || waveStartTime < startTime) {
//       startTime = waveStartTime;
//     }
//     if (endTime == null || waveEndTime > endTime) {
//       endTime = waveEndTime;
//     }
//   }

//   const scoresOverTime = calculateScoresOverTime(data, 100);
//   const sumScores = {};
//   for (const teamScores of Object.values(scoresOverTime)) {
//     for (const score of teamScores) {
//       sumScores[score.time] = (sumScores[score.time] || 0.) + score.score;
//     }
//   }

//   const fractionalScoresOverTime = {};
//   for (const [team, values] of Object.entries(scoresOverTime)) {
//     fractionalScoresOverTime[team] = values.map(({time, score}) => {
//       return {time, score: score / sumScores[time]};
//     });
//   }
//   return fractionalScoresOverTime;
// }

// function calcNotableEvents(data) {
//   const challenges = [];
//   for (const wave of Object.values(data)) {
//     for (const challenge of Object.entries(wave["challenges"])) {
//       challenges.push(challenge)
//     }
//   }
  
//   const events = [];
//   for (const [challengeName, challenge] of challenges) {
//     const scores = [];
  
//     // Get all scores for the challenge
//     for (const [team, teamScores] of Object.entries(challenge)) {
//       for (const [ts, score] of teamScores) {
//         scores.push([utils.fromApiDate(ts), score, team]);
//       }
//     }
//     if (scores.length == 0) {
//       continue;
//     }
    
//     // Sort the scores by timestamps
//     scores.sort((a,b) => {return a[0] - b[0];});
    
//     // Aggregate the scores
//     let [bestTs, bestScore, bestTeam] = scores.shift();
//     events.push([bestTs, bestTeam, challengeName]);
//     for (const [ts, score, team] of scores) {
//       if (score > bestScore) {
//         if (team != bestTeam) events.push([ts, team, challengeName]);
//         bestScore = score;
//         bestTeam = team
//       }
//     }
//   }
  
//   return events;
// }

// function calcWaveAnnotations(data) {
//   const waveStarts = Object.values(data).map(wave => utils.fromApiDate(wave["start"])).sort((a, b) => a - b);
//   waveStarts.shift(); // first does not get annotation
//   return waveStarts;
// }





// Main function to fetch data and update scoreboard and plot
// async function updateAll() {

//     const scoresOverTime = calculateScoresOverTime(data.scores, 20);
//     const fractionalScoresOverTime = calculateFractionalScoresOverTime(data.scores);
//     const events = calcNotableEvents(data.scores);
//     const waveAnnotations = calcWaveAnnotations(data.scores);
//     updateScorePlot(scoresOverTime, waveAnnotations);
//     updateFractionalScorePlot(fractionalScoresOverTime, events, waveAnnotations);
//     updateChallengePlots(data.scores);
  
// }


