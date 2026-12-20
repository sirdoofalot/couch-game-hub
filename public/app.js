(function () {
  const $ = (id) => document.getElementById(id);

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  async function initHubQr() {
    let hubUrl = window.location.origin;
    try {
      const net = await fetch('/api/network-info').then((r) => r.json());
      if (
        (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') &&
        net &&
        net.primaryLanIp
      ) {
        hubUrl = `http://${net.primaryLanIp}:${net.port}`;
      }
    } catch (_) {}

    $('hub-url-text').textContent = hubUrl;
    try {
      const qr = await fetch(`/api/qr?text=${encodeURIComponent(hubUrl)}`).then((r) => r.json());
      if (qr && qr.dataUrl) {
        $('hub-qr-img').src = qr.dataUrl;
      }
    } catch (_) {}
  }

  function renderHub(games) {
    const grid = $('games-grid');
    grid.innerHTML = games
      .map((g) => {
        const activeCount = g.activeRooms ? g.activeRooms.length : 0;
        const activeText =
          activeCount > 0
            ? `<span class="active-count-badge">&#9679; ${activeCount} Live Room${activeCount === 1 ? '' : 's'}</span>`
            : `<span>Ready to launch</span>`;

        return `
          <article class="game-card accent-${escapeHtml(g.accent)}">
            <div class="game-card-top">
              <div class="game-icon">${g.icon}</div>
              <span class="game-vibe-tag">${escapeHtml(g.vibe)}</span>
            </div>
            <h2 class="game-title">${escapeHtml(g.title)}</h2>
            <div class="game-tagline">${escapeHtml(g.tagline)}</div>
            <p class="game-desc">${escapeHtml(g.description)}</p>
            <div class="game-meta-row">
              <span>${escapeHtml(g.players)}</span>
              ${activeText}
            </div>
            <a href="${escapeHtml(g.path)}" class="play-btn">
              Play ${escapeHtml(g.title)} &#8594;
            </a>
          </article>
        `;
      })
      .join('');

    // Render live rooms banner across all 3 games
    const allLive = [];
    for (const g of games) {
      for (const r of g.activeRooms || []) {
        allLive.push({ gameTitle: g.title, icon: g.icon, ...r });
      }
    }

    const liveBar = $('live-rooms-bar');
    const liveList = $('live-rooms-list');
    if (!allLive.length) {
      liveBar.classList.add('hidden');
      return;
    }

    liveBar.classList.remove('hidden');
    liveList.innerHTML = allLive
      .map(
        (r) => `
        <a href="${escapeHtml(r.joinUrl)}" class="live-room-pill">
          <span>${r.icon} ${escapeHtml(r.gameTitle)}</span>
          <span class="live-room-code">${escapeHtml(r.code)}</span>
          <span style="color:#94a3b8;font-size:0.85rem;">${r.playerCount}/${r.maxPlayers} players</span>
        </a>
      `
      )
      .join('');
  }

  async function refreshHubStatus() {
    try {
      const data = await fetch('/api/hub/status').then((r) => r.json());
      if (data && Array.isArray(data.games)) {
        renderHub(data.games);
      }
    } catch (_) {}
  }

  initHubQr();
  refreshHubStatus();
  setInterval(refreshHubStatus, 4000);
})();
