
// HIGHSCORE
document.addEventListener('DOMContentLoaded', () => {
    // collect all link elements by id pattern
    const links = Array.from(document.querySelectorAll('[id^="highscore-wave-panel-link-"]'));
    // collect all wave panels by id pattern
    const panels = Array.from(document.querySelectorAll('[id^="highscore-wave-panel-"]'));
    
    // build quick lookup by wave index
    const contents = {};
    panels.forEach(panel => {
      const idx = panel.dataset.waveidx;
      if (idx) contents[idx] = panel;
    });

    function activateWave(idx) {
      // reset all links
      links.forEach(link => {
        const num = link.dataset.waveidx;
        link.classList.remove('is-current');
        link.textContent = num; // reset label to plain index
      });

      // reset all panels
      panels.forEach(panel => panel.classList.remove('is-active'));

      // activate the selected ones
      const currentLink = document.getElementById(`highscore-wave-panel-link-${idx}`);
      const currentPanel = document.getElementById(`highscore-wave-panel-${idx}`);

      if (currentLink) {
        currentLink.classList.add('is-current');
        currentLink.textContent = `Wave ${idx}`;
      }
      if (currentPanel) {
        currentPanel.classList.add('is-active');
      }
    }

    // attach listeners
    links.forEach(link => {
      link.addEventListener('click', e => {
        e.preventDefault();
        if (link.classList.contains('is-disabled')) return; // ignore disabled
        activateWave(link.dataset.waveidx);
      });
    });
});

// CHALLENGES
document.addEventListener('DOMContentLoaded', () => {
  const root = document.getElementById('challenges');
  if (!root) return;

  // wave nav (scoped)
  const links = Array.from(root.querySelectorAll('[id^="challenges-wave-link-"]'));
  const panels = Array.from(root.querySelectorAll('[id^="challenges-wave-panel-"]'));

  function activateWave(idx) {
    // reset links
    links.forEach(link => {
      const num = link.dataset.waveidx;
      link.classList.remove('is-current');
      link.textContent = num;
    });

    // reset panels
    panels.forEach(panel => panel.classList.remove('is-active'));

    // activate selected
    const currentLink = root.querySelector(`#challenges-wave-link-${idx}`);
    const currentPanel = root.querySelector(`#challenges-wave-panel-${idx}`);

    if (currentLink) {
      currentLink.classList.add('is-current');
      currentLink.textContent = `Wave ${idx}`;
    }
    if (currentPanel) {
      currentPanel.classList.add('is-active');
    }
  }

  // listeners for wave links
  links.forEach(link => {
    link.addEventListener('click', e => {
      e.preventDefault();
      if (link.classList.contains('is-disabled')) return;
      activateWave(link.dataset.waveidx);
    });
  });

  // per-wave tabs (scoped within each panel)
  panels.forEach(panel => {
    const tabs = Array.from(panel.querySelectorAll('.challenges-tabs ul li'));
    const challengePanels = Array.from(panel.querySelectorAll('.challenge-content'));

    function activateTab(challengeIdx) {
      tabs.forEach(t => t.classList.toggle('is-active', t.dataset.challengeidx === challengeIdx));
      challengePanels.forEach(p => p.classList.toggle('is-active', p.dataset.challengeidx === challengeIdx));
    }

    tabs.forEach(tab => {
      tab.addEventListener('click', e => {
        e.preventDefault();
        activateTab(tab.dataset.challengeidx);
      });
    });
  });
});