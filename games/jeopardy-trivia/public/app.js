(function () {
  const BASE_PATH = window.location.pathname.startsWith('/jeopardy') ? '/jeopardy' : '';
  const SESSION_KEY = 'jeopardy_live_session_v2';
  const socket = io(BASE_PATH || '/');
  // Keep free cloud hosts (e.g. Render) awake while a game tab is actively connected
  setInterval(() => {
    if (socket.connected) fetch('/healthz', { cache: 'no-store' }).catch(() => {});
  }, 4 * 60 * 1000);

  let currentState = null;
  let availableBoards = [];
  let boardSummaries = [];
  let networkInfo = { port: window.location.port || 3000, primaryLanIp: null };
  let activeScoreModalPlayerId = null;
  let hostQrMode = 'player'; // 'player' | 'display'
  let lastHostQrKey = null;
  let lastDisplayQrCode = null;
  let buzzInFlight = false;
  let isMuted = false;

  const $ = (id) => document.getElementById(id);

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatMoney(amount) {
    const num = Number(amount) || 0;
    const abs = Math.abs(num).toLocaleString('en-US');
    return num < 0 ? `-$${abs}` : `$${abs}`;
  }

  function showToast(message, isError = false) {
    const container = $('toast-container');
    const el = document.createElement('div');
    el.className = `toast${isError ? ' toast-error' : ''}`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.25s ease';
      setTimeout(() => el.remove(), 260);
    }, 2800);
  }

  function saveSession(session) {
    try {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
    } catch (_) {}
  }

  function loadSession() {
    try {
      const raw = sessionStorage.getItem(SESSION_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  function clearSession() {
    try {
      sessionStorage.removeItem(SESSION_KEY);
    } catch (_) {}
  }

  function showView(viewId) {
    document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
    const target = $(viewId);
    if (target) target.classList.add('active');
  }

  function sortPlayersByScore(players) {
    return [...players].sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  }

  function getBaseOrigin() {
    const protocol = window.location.protocol;
    const isLocalhost =
      window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
    const host =
      isLocalhost && networkInfo.primaryLanIp
        ? `${networkInfo.primaryLanIp}:${networkInfo.port || window.location.port || 3000}`
        : window.location.host;
    return `${protocol}//${host}`;
  }

  function buildPlayerJoinUrl(roomCode) {
    return `${getBaseOrigin()}${BASE_PATH}/?room=${encodeURIComponent(roomCode)}`;
  }

  function buildDisplayUrl(roomCode) {
    return `${getBaseOrigin()}${BASE_PATH}/?display=${encodeURIComponent(roomCode)}`;
  }

  async function refreshHostLobbyQr(roomCode) {
    if (!roomCode) return;
    const key = `${roomCode}:${hostQrMode}`;
    if (lastHostQrKey === key) return;
    lastHostQrKey = key;

    const isDisplay = hostQrMode === 'display';
    const url = isDisplay ? buildDisplayUrl(roomCode) : buildPlayerJoinUrl(roomCode);
    $('lobby-qr-caption').textContent = isDisplay
      ? 'Open or scan this link on the shared Board Screen phone / TV:'
      : 'Players scan or open this link to join with a buzzer:';
    $('lobby-join-url').textContent = url;
    $('tab-qr-player').classList.toggle('active', !isDisplay);
    $('tab-qr-display').classList.toggle('active', isDisplay);

    try {
      const res = await fetch(`${BASE_PATH}/api/qr?text=${encodeURIComponent(url)}`);
      const data = await res.json();
      if (data.dataUrl) {
        const img = $('lobby-qr-img');
        img.src = data.dataUrl;
        img.classList.remove('hidden');
      }
    } catch (_) {}
  }

  async function refreshDisplayLobbyQr(roomCode) {
    if (!roomCode || lastDisplayQrCode === roomCode) return;
    lastDisplayQrCode = roomCode;
    const url = buildPlayerJoinUrl(roomCode);
    $('dlobby-join-url').textContent = url;
    try {
      const res = await fetch(`${BASE_PATH}/api/qr?text=${encodeURIComponent(url)}`);
      const data = await res.json();
      if (data.dataUrl) {
        const img = $('dlobby-qr-img');
        img.src = data.dataUrl;
        img.classList.remove('hidden');
      }
    } catch (_) {}
  }

  async function loadInitialMeta() {
    if (BASE_PATH) {
      const back = $('landing-hub-back');
      if (back) back.classList.remove('hidden');
    }
    try {
      const [boardsRes, netRes] = await Promise.all([
        fetch(`${BASE_PATH}/api/boards`),
        fetch(`${BASE_PATH}/api/network-info`)
      ]);
      const boardsData = await boardsRes.json();
      availableBoards = boardsData.boards || [];
      boardSummaries = boardsData.summaries || [];
      populateBoardSelector();

      const netData = await netRes.json();
      if (netData) networkInfo = netData;
    } catch (_) {}
    await loadActiveRooms();
  }

  async function loadActiveRooms() {
    try {
      const res = await fetch(`${BASE_PATH}/api/rooms/active`);
      const data = await res.json();
      const rooms = data.rooms || [];
      const wrap = $('active-rooms-wrap');
      const list = $('active-rooms-list');
      if (rooms.length === 0) {
        wrap.classList.add('hidden');
        return;
      }
      wrap.classList.remove('hidden');
      list.innerHTML = rooms
        .map(
          (r) =>
            `<button type="button" class="room-chip" data-room="${escapeHtml(r.code)}">
              ${escapeHtml(r.code)} &middot; ${r.playerCount}/${r.maxPlayers} players
            </button>`
        )
        .join('');
      list.querySelectorAll('.room-chip').forEach((btn) => {
        btn.addEventListener('click', () => {
          $('join-code').value = btn.dataset.room;
          $('display-code').value = btn.dataset.room;
          $('join-name').focus();
        });
      });
    } catch (_) {}
  }

  function populateBoardSelector() {
    const sel = $('lobby-board-select');
    if (!sel) return;
    sel.innerHTML = boardSummaries
      .map((b) => `<option value="${escapeHtml(b.id)}">${escapeHtml(b.title)}</option>`)
      .join('');
    updateBoardPreviewMeta();
  }

  function updateBoardPreviewMeta(stateBoard) {
    const sel = $('lobby-board-select');
    const selectedId = stateBoard?.id || sel?.value;
    const summary = boardSummaries.find((b) => b.id === selectedId);
    const descEl = $('lobby-board-desc');
    const catsEl = $('lobby-board-cats');

    if (summary && sel && sel.value !== summary.id) {
      sel.value = summary.id;
    }

    if (stateBoard && Array.isArray(stateBoard.categories) && stateBoard.categories.length > 0) {
      descEl.textContent = summary
        ? summary.description
        : `Custom board loaded: ${stateBoard.title}`;
      catsEl.innerHTML = stateBoard.categories
        .map((c) => `<span class="cat-chip">${escapeHtml(c.name)}</span>`)
        .join('');
      return;
    }

    if (summary) {
      descEl.textContent = summary.description;
      catsEl.innerHTML = summary.categories
        .map((c) => `<span class="cat-chip">${escapeHtml(c)}</span>`)
        .join('');
    }
  }

  function updateMuteButtons() {
    const label = isMuted ? 'Sound: OFF' : 'Sound: ON';
    ['btn-mute', 'btn-display-mute-lobby', 'btn-display-mute-game'].forEach((id) => {
      const el = $(id);
      if (el) el.textContent = label;
    });
  }

  function toggleMute() {
    isMuted = !isMuted;
    window.SoundFX.setMuted(isMuted);
    updateMuteButtons();
  }

  // ---------- Main Render Dispatcher ----------
  function renderState(state) {
    currentState = state;
    if (!state) {
      showView('view-landing');
      loadActiveRooms();
      return;
    }

    if (state.role === 'host') {
      if (state.phase === 'lobby') {
        renderHostLobby(state);
        showView('view-host-lobby');
      } else if (state.phase === 'playing') {
        renderHostGame(state);
        showView('view-host-game');
      } else {
        renderPodium(state, $('host-podium'), $('host-final-list'));
        showView('view-host-finished');
      }
    } else if (state.role === 'display') {
      if (state.phase === 'lobby') {
        renderDisplayLobby(state);
        showView('view-display-lobby');
      } else if (state.phase === 'playing') {
        renderDisplayGame(state);
        showView('view-display-game');
      } else {
        renderPodium(state, $('display-podium'), $('display-final-list'));
        showView('view-display-finished');
      }
    } else if (state.role === 'player') {
      if (state.phase === 'lobby') {
        renderPlayerLobby(state);
        showView('view-player-lobby');
      } else if (state.phase === 'playing') {
        renderPlayerGame(state);
        showView('view-player-game');
      } else {
        renderPlayerFinished(state);
        showView('view-player-finished');
      }
    }
  }

  // ---------- Shared Podium Renderer ----------
  function renderPodium(state, podiumEl, listEl) {
    const ranked = sortPlayersByScore(state.players);
    const top3 = ranked.slice(0, 3);
    const medals = ['1ST PLACE', '2ND PLACE', '3RD PLACE'];

    podiumEl.innerHTML = top3
      .map(
        (p, idx) => `
        <div class="podium-card place-${idx + 1}">
          <div class="podium-place">${medals[idx]}</div>
          <div class="podium-name">${escapeHtml(p.name)}</div>
          <div class="podium-score">${formatMoney(p.score)}</div>
        </div>`
      )
      .join('');

    listEl.innerHTML = ranked
      .map(
        (p, idx) => `
        <div class="score-row">
          <div class="score-row-left">
            <span class="score-rank">#${idx + 1}</span>
            <span class="score-name">${escapeHtml(p.name)}</span>
          </div>
          <span class="score-amount ${p.score < 0 ? 'negative' : ''}">${formatMoney(p.score)}</span>
        </div>`
      )
      .join('');
  }

  // ---------- HOST RENDERERS (PRIVATE ANSWERS + CONTROLS) ----------
  function renderHostLobby(state) {
    $('lobby-room-code').textContent = state.code;
    refreshHostLobbyQr(state.code);

    const dispStatus = $('lobby-display-status');
    const dc = state.displayCount || 0;
    dispStatus.textContent = dc > 0 ? `Board Screen: Connected (${dc})` : 'Board Screen: Not Connected';
    dispStatus.className = `pill ${dc > 0 ? 'pill-emerald' : 'pill-dark'}`;

    $('setting-auto-unlock').checked = Boolean(state.settings.autoUnlock);
    $('setting-daily-doubles').checked = Boolean(state.settings.dailyDoubles);
    updateBoardPreviewMeta(state.board);

    $('lobby-player-count').textContent = `${state.players.length} / ${state.maxPlayers}`;
    const listEl = $('lobby-players-list');

    if (state.players.length === 0) {
      listEl.innerHTML = '<div class="empty-state">Waiting for players to join on their phones...</div>';
    } else {
      listEl.innerHTML = state.players
        .map(
          (p) => `
          <div class="lobby-player-chip">
            <span class="p-name">
              <span class="status-dot ${p.connected ? '' : 'offline'}"></span>
              ${escapeHtml(p.name)}
            </span>
            <button type="button" class="kick-btn" data-kick="${escapeHtml(p.id)}" title="Remove player">&times;</button>
          </div>`
        )
        .join('');

      listEl.querySelectorAll('[data-kick]').forEach((btn) => {
        btn.addEventListener('click', () => {
          socket.emit('host:kickPlayer', { playerId: btn.dataset.kick }, (res) => {
            if (!res?.ok) showToast(res?.error || 'Could not remove player', true);
          });
        });
      });
    }

    const startBtn = $('btn-start-game');
    startBtn.disabled = state.players.length < 1;
    startBtn.textContent =
      state.players.length < 1
        ? 'Waiting for Players...'
        : `Start Game (${state.players.length} Player${state.players.length === 1 ? '' : 's'})`;
  }

  function renderHostGame(state) {
    $('game-board-title').textContent = state.board.title;
    $('game-room-code').textContent = state.code;
    $('game-clues-left').textContent = `${state.remainingClues} left`;
    $('game-auto-unlock').checked = Boolean(state.settings.autoUnlock);
    $('host-player-count-mini').textContent = `${state.players.length} / ${state.maxPlayers} players`;

    const dispPill = $('game-display-pill');
    const dc = state.displayCount || 0;
    dispPill.textContent = dc > 0 ? `Board Screen: ON (${dc})` : 'Board Screen: OFF';
    dispPill.className = `pill ${dc > 0 ? 'pill-emerald' : 'pill-dark'}`;

    const picker = state.players.find((p) => p.id === state.lastCorrectPlayerId);
    $('host-turn-hint').textContent = picker
      ? `Board control: ${picker.name} — Tap any clue to push it to the Board Screen (tap a player to edit score)`
      : 'Tap any tile to show that clue on the Board Screen. Tap a player to adjust score.';

    // Render Host Selectable Board
    const boardEl = $('jeopardy-board');
    const colCount = state.board.categories.length;
    boardEl.style.gridTemplateColumns = `repeat(${colCount}, 1fr)`;
    boardEl.innerHTML = state.board.categories
      .map((cat, catIdx) => {
        const clueButtons = cat.clues
          .map((clue, clueIdx) => {
            if (clue.answered) {
              return `<button type="button" class="board-cell answered" disabled aria-label="Answered">&mdash;</button>`;
            }
            return `<button type="button" class="board-cell" data-cat="${catIdx}" data-clue="${clueIdx}">$${clue.value}</button>`;
          })
          .join('');
        return `
          <div class="board-column">
            <div class="board-cat">${escapeHtml(cat.name)}</div>
            ${clueButtons}
          </div>`;
      })
      .join('');

    boardEl.querySelectorAll('.board-cell:not(.answered)').forEach((btn) => {
      btn.addEventListener('click', () => {
        const catIdx = Number(btn.dataset.cat);
        const clueIdx = Number(btn.dataset.clue);
        socket.emit('host:selectClue', { catIdx, clueIdx }, (res) => {
          if (!res?.ok) showToast(res?.error || 'Could not open clue', true);
        });
      });
    });

    // Render Host Bottom Scoreboard
    const sbEl = $('host-scoreboard');
    const buzzedId = state.activeClue?.buzzedPlayerId;
    sbEl.innerHTML = state.players
      .map((p) => {
        const classes = ['host-score-card'];
        if (p.id === state.lastCorrectPlayerId) classes.push('is-picker');
        if (p.id === buzzedId) classes.push('is-buzzed');
        return `
          <div class="${classes.join(' ')}" data-player-id="${escapeHtml(p.id)}" title="Tap to adjust ${escapeHtml(p.name)}'s score">
            <div class="host-score-name">
              <span class="status-dot ${p.connected ? '' : 'offline'}"></span>
              ${escapeHtml(p.name)}
            </div>
            <div class="host-score-val ${p.score < 0 ? 'negative' : ''}">${formatMoney(p.score)}</div>
          </div>`;
      })
      .join('');

    sbEl.querySelectorAll('.host-score-card').forEach((card) => {
      card.addEventListener('click', () => openScoreModal(card.dataset.playerId));
    });

    renderHostClueOverlay(state);
  }

  function renderHostClueOverlay(state) {
    const overlay = $('clue-overlay');
    const active = state.activeClue;
    if (!active) {
      overlay.classList.add('hidden');
      return;
    }

    overlay.classList.remove('hidden');
    $('clue-category-label').textContent = active.categoryName;
    const displayVal = active.isDailyDouble && active.wager ? active.wager : active.value;
    $('clue-value-label').textContent = formatMoney(displayVal);

    const ddPanel = $('dd-wager-panel');
    const mainPanel = $('clue-main-panel');

    if (active.isDailyDouble && active.dailyDoubleStage === 'wager') {
      ddPanel.classList.remove('hidden');
      mainPanel.classList.add('hidden');

      const ddSel = $('dd-player-select');
      const prevSelected = ddSel.value;
      ddSel.innerHTML = state.players
        .map(
          (p) =>
            `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)} (${formatMoney(p.score)})</option>`
        )
        .join('');
      if (prevSelected && state.players.some((p) => p.id === prevSelected)) {
        ddSel.value = prevSelected;
      } else if (active.buzzedPlayerId) {
        ddSel.value = active.buzzedPlayerId;
      }
      updateDailyDoubleMaxLabel();
      return;
    }

    ddPanel.classList.add('hidden');
    mainPanel.classList.remove('hidden');

    $('clue-dd-tag').classList.toggle('hidden', !active.isDailyDouble);
    $('clue-text').textContent = active.clue;

    // HOST ALWAYS SEES THE ANSWER PRIVATELY!
    $('clue-answer-text').textContent = active.answer;
    const revBadge = $('host-board-reveal-badge');
    if (active.answerRevealed) {
      revBadge.textContent = 'Shown on Board Screen';
      revBadge.className = 'reveal-badge shown-on-board';
    } else {
      revBadge.textContent = 'Hidden on Board Screen';
      revBadge.className = 'reveal-badge hidden-on-board';
    }

    const revealBtnLabel = active.answerRevealed
      ? 'Hide Answer on Board <kbd>R</kbd>'
      : 'Show Answer on Board <kbd>R</kbd>';
    $('btn-reveal-answer').innerHTML = revealBtnLabel;
    $('btn-reveal-answer-judge').innerHTML = revealBtnLabel;

    // Last Miss Note
    const missEl = $('clue-last-miss');
    if (active.lastMiss && !active.resolved) {
      missEl.textContent = `${active.lastMiss.playerName} missed (${formatMoney(active.lastMiss.delta)}) — Remaining players can buzz in!`;
      missEl.classList.remove('hidden');
    } else {
      missEl.classList.add('hidden');
    }

    const banner = $('clue-buzz-banner');
    const bannerText = $('clue-buzz-status-text');
    banner.className = 'buzz-banner';

    const preControls = $('clue-controls-pre');
    const judgeControls = $('clue-controls-judge');
    const doneControls = $('clue-controls-done');
    preControls.classList.add('hidden');
    judgeControls.classList.add('hidden');
    doneControls.classList.add('hidden');

    document.querySelectorAll('.judge-val').forEach((el) => {
      el.textContent = formatMoney(displayVal);
    });

    if (active.resolved) {
      doneControls.classList.remove('hidden');
      if (active.result?.type === 'correct') {
        banner.classList.add('buzz-correct');
        bannerText.textContent = `CORRECT! ${active.result.playerName} +${formatMoney(active.result.delta)}`;
      } else if (active.result?.type === 'incorrect_dd') {
        banner.classList.add('buzz-closed');
        bannerText.textContent = `INCORRECT — ${active.result.playerName} ${formatMoney(active.result.delta)}`;
      } else if (active.result?.type === 'all_missed') {
        banner.classList.add('buzz-closed');
        bannerText.textContent = 'ALL PLAYERS MISSED THIS CLUE';
      } else {
        banner.classList.add('buzz-closed');
        bannerText.textContent = 'CLUE COMPLETE';
      }
      return;
    }

    if (active.isDailyDouble) {
      banner.classList.add('buzz-winner');
      bannerText.textContent = `DAILY DOUBLE: ${active.buzzedPlayerName || 'PLAYER'} — WAGER ${formatMoney(active.wager)}`;
      judgeControls.classList.remove('hidden');
      $('btn-reset-buzz').classList.add('hidden');
      return;
    }

    $('btn-reset-buzz').classList.remove('hidden');

    if (active.buzzState === 'buzzed' && active.buzzedPlayerName) {
      banner.classList.add('buzz-winner');
      bannerText.textContent = `BUZZED IN FIRST: ${active.buzzedPlayerName}`;
      judgeControls.classList.remove('hidden');
    } else if (active.buzzState === 'open') {
      banner.classList.add('buzz-open');
      bannerText.textContent = 'BUZZERS OPEN — WAITING FOR FIRST BUZZ';
      preControls.classList.remove('hidden');
      $('btn-unlock-buzzers').classList.add('hidden');
      $('btn-lock-buzzers').classList.remove('hidden');
    } else {
      banner.classList.add('buzz-locked');
      bannerText.textContent = 'BUZZERS LOCKED — READ CLUE THEN UNLOCK';
      preControls.classList.remove('hidden');
      $('btn-unlock-buzzers').classList.remove('hidden');
      $('btn-lock-buzzers').classList.add('hidden');
    }
  }

  function updateDailyDoubleMaxLabel() {
    if (!currentState || currentState.role !== 'host') return;
    const pid = $('dd-player-select').value;
    const player = currentState.players.find((p) => p.id === pid);
    const maxWager = Math.max(1000, player ? player.score : 1000);
    $('dd-max-label').textContent = `Max ${formatMoney(maxWager)}`;
    const input = $('dd-wager-input');
    input.max = String(maxWager);
    if (Number(input.value) > maxWager) input.value = String(maxWager);
  }

  // ---------- PUBLIC BOARD DISPLAY RENDERERS (BOARD + QUESTIONS + SCORES ONLY) ----------
  function renderDisplayLobby(state) {
    $('dlobby-room-code').textContent = state.code;
    refreshDisplayLobbyQr(state.code);

    $('dlobby-cats').innerHTML = state.board.categories
      .map((c) => `<span class="cat-chip">${escapeHtml(c.name)}</span>`)
      .join('');

    $('dlobby-player-count').textContent = `${state.players.length} / ${state.maxPlayers}`;
    const listEl = $('dlobby-players-list');
    if (state.players.length === 0) {
      listEl.innerHTML = '<div class="empty-state">Waiting for players to scan QR or enter code...</div>';
    } else {
      listEl.innerHTML = state.players
        .map(
          (p) => `
          <div class="lobby-player-chip">
            <span class="p-name">
              <span class="status-dot ${p.connected ? '' : 'offline'}"></span>
              ${escapeHtml(p.name)}
            </span>
          </div>`
        )
        .join('');
    }
  }

  function renderDisplayGame(state) {
    $('dgame-board-title').textContent = state.board.title;
    $('dgame-room-code').textContent = state.code;
    $('dgame-clues-left').textContent = `${state.remainingClues} clue${state.remainingClues === 1 ? '' : 's'} left`;

    // Render Read-Only Public Board
    const boardEl = $('display-board');
    const colCount = state.board.categories.length;
    boardEl.style.gridTemplateColumns = `repeat(${colCount}, 1fr)`;
    boardEl.innerHTML = state.board.categories
      .map((cat) => {
        const clueTiles = cat.clues
          .map((clue) => {
            if (clue.answered) {
              return `<div class="board-cell answered" aria-label="Answered">&mdash;</div>`;
            }
            return `<div class="board-cell">$${clue.value}</div>`;
          })
          .join('');
        return `
          <div class="board-column">
            <div class="board-cat">${escapeHtml(cat.name)}</div>
            ${clueTiles}
          </div>`;
      })
      .join('');

    // Render Public Scoreboard
    const sbEl = $('display-scoreboard');
    const buzzedId = state.activeClue?.buzzedPlayerId;
    sbEl.innerHTML = state.players
      .map((p) => {
        const classes = ['host-score-card'];
        if (p.id === state.lastCorrectPlayerId) classes.push('is-picker');
        if (p.id === buzzedId) classes.push('is-buzzed');
        return `
          <div class="${classes.join(' ')}">
            <div class="host-score-name">
              <span class="status-dot ${p.connected ? '' : 'offline'}"></span>
              ${escapeHtml(p.name)}
            </div>
            <div class="host-score-val ${p.score < 0 ? 'negative' : ''}">${formatMoney(p.score)}</div>
          </div>`;
      })
      .join('');

    renderDisplayClueOverlay(state);
  }

  function renderDisplayClueOverlay(state) {
    const overlay = $('display-clue-overlay');
    const active = state.activeClue;
    if (!active) {
      overlay.classList.add('hidden');
      return;
    }

    overlay.classList.remove('hidden');
    $('dclue-category-label').textContent = active.categoryName;
    $('dclue-value-label').textContent = formatMoney(active.value);

    const ddWait = $('dclue-dd-wait');
    const main = $('dclue-main');

    if (active.isDailyDouble && active.dailyDoubleStage === 'wager') {
      ddWait.classList.remove('hidden');
      main.classList.add('hidden');
      $('dclue-dd-wait-text').textContent = `${active.buzzedPlayerName || 'Player'} is placing their wager...`;
      return;
    }

    ddWait.classList.add('hidden');
    main.classList.remove('hidden');
    $('dclue-dd-tag').classList.toggle('hidden', !active.isDailyDouble);
    $('dclue-text').textContent = active.clue || '';

    const missEl = $('dclue-last-miss');
    if (active.lastMiss && !active.resolved) {
      missEl.textContent = `${active.lastMiss.playerName} missed (${formatMoney(active.lastMiss.delta)}) — Buzzers reopened!`;
      missEl.classList.remove('hidden');
    } else {
      missEl.classList.add('hidden');
    }

    // Answer ONLY shown on Board Display when Host reveals it or resolves the clue!
    const ansBox = $('dclue-answer-box');
    if (active.answerRevealed && active.answer) {
      $('dclue-answer-text').textContent = active.answer;
      ansBox.classList.remove('hidden');
    } else {
      ansBox.classList.add('hidden');
    }

    const banner = $('dclue-buzz-banner');
    const bannerText = $('dclue-buzz-status-text');
    banner.className = 'buzz-banner';

    if (active.resolved) {
      if (active.result?.type === 'correct') {
        banner.classList.add('buzz-correct');
        bannerText.textContent = `CORRECT! ${active.result.playerName} +${formatMoney(active.result.delta)}`;
      } else if (active.result?.type === 'incorrect_dd') {
        banner.classList.add('buzz-closed');
        bannerText.textContent = `INCORRECT — ${active.result.playerName} ${formatMoney(active.result.delta)}`;
      } else if (active.result?.type === 'all_missed') {
        banner.classList.add('buzz-closed');
        bannerText.textContent = 'ALL PLAYERS MISSED';
      } else {
        banner.classList.add('buzz-closed');
        bannerText.textContent = 'CLUE COMPLETE';
      }
    } else if (active.isDailyDouble) {
      banner.classList.add('buzz-winner');
      bannerText.textContent = `DAILY DOUBLE: ${active.buzzedPlayerName || 'PLAYER'} — WAGER ${formatMoney(active.value)}`;
    } else if (active.buzzState === 'buzzed' && active.buzzedPlayerName) {
      banner.classList.add('buzz-winner');
      bannerText.textContent = `BUZZED IN FIRST: ${active.buzzedPlayerName}`;
    } else if (active.buzzState === 'open') {
      banner.classList.add('buzz-open');
      bannerText.textContent = 'BUZZERS OPEN — BUZZ IN NOW!';
    } else {
      banner.classList.add('buzz-locked');
      bannerText.textContent = 'LISTEN TO THE HOST...';
    }
  }

  // ---------- PLAYER RENDERERS (BUZZER + LIVE SCORES) ----------
  function renderPlayerScoreRows(container, players, myId, buzzedPlayerId) {
    const ranked = sortPlayersByScore(players);
    container.innerHTML = ranked
      .map((p, idx) => {
        const isMe = p.id === myId;
        const isBuzzed = buzzedPlayerId && p.id === buzzedPlayerId;
        const rowClasses = ['score-row'];
        if (isMe) rowClasses.push('is-me');
        if (isBuzzed) rowClasses.push('is-buzzed');
        return `
          <div class="${rowClasses.join(' ')}">
            <div class="score-row-left">
              <span class="score-rank">#${idx + 1}</span>
              <span class="status-dot ${p.connected ? '' : 'offline'}"></span>
              <span class="score-name">${escapeHtml(p.name)}${isMe ? ' (You)' : ''}</span>
              ${isBuzzed ? '<span class="buzz-tag">BUZZED</span>' : ''}
            </div>
            <span class="score-amount ${p.score < 0 ? 'negative' : ''}">${formatMoney(p.score)}</span>
          </div>`;
      })
      .join('');
  }

  function renderPlayerLobby(state) {
    $('plobby-room-code').textContent = state.code;
    $('plobby-my-name').textContent = state.me ? state.me.name : 'Player';
    $('plobby-count').textContent = `${state.players.length} / ${state.maxPlayers}`;
    renderPlayerScoreRows($('plobby-players'), state.players, state.me?.id, null);
  }

  function renderPlayerGame(state) {
    const me = state.me;
    const ranked = sortPlayersByScore(state.players);
    const myRank = ranked.findIndex((p) => p.id === me?.id) + 1;

    $('pgame-my-name').textContent = me ? me.name : 'Player';
    $('pgame-my-rank').textContent = myRank > 0 ? `#${myRank} of ${state.players.length}` : '';
    const scoreEl = $('pgame-my-score');
    scoreEl.textContent = formatMoney(me ? me.score : 0);
    scoreEl.classList.toggle('negative', (me?.score || 0) < 0);
    $('pgame-room-pill').textContent = `ROOM ${state.code}`;

    const active = state.activeClue;
    const catEl = $('pgame-clue-cat');
    const valEl = $('pgame-clue-val');
    const btn = $('btn-buzzer');
    const mainTxt = $('buzzer-main-text');
    const subTxt = $('buzzer-sub-text');

    btn.className = 'buzzer-btn';

    if (!active) {
      catEl.textContent = 'WATCH THE BOARD SCREEN';
      valEl.textContent = '';
      btn.classList.add('state-waiting');
      btn.disabled = true;
      mainTxt.textContent = 'WAIT FOR CLUE';
      subTxt.textContent = 'Host is choosing the next clue';
    } else {
      catEl.textContent = active.categoryName;
      valEl.textContent = formatMoney(active.value);

      if (active.isDailyDouble) {
        btn.classList.add('state-daily-double');
        btn.disabled = true;
        if (active.dailyDoubleStage === 'wager') {
          mainTxt.textContent = 'DAILY DOUBLE!';
          subTxt.textContent = 'Waiting for wager';
        } else if (active.buzzedPlayerId === me?.id) {
          mainTxt.textContent = "YOU'RE UP!";
          subTxt.textContent = `Daily Double for ${formatMoney(active.value)}`;
        } else {
          mainTxt.textContent = 'DAILY DOUBLE';
          subTxt.textContent = `${active.buzzedPlayerName || 'Player'} is answering`;
        }
      } else if (active.resolved) {
        btn.classList.add('state-waiting');
        btn.disabled = true;
        if (active.result?.type === 'correct') {
          mainTxt.textContent = active.result.playerId === me?.id ? 'NICE JOB!' : 'ANSWERED';
          subTxt.textContent = `${active.result.playerName} earned ${formatMoney(active.result.delta)}`;
        } else {
          mainTxt.textContent = 'CLUE OVER';
          subTxt.textContent = 'Watch board screen for next clue';
        }
      } else if (active.buzzState === 'buzzed') {
        btn.disabled = true;
        if (active.buzzedPlayerId === me?.id) {
          btn.classList.add('state-you-buzzed');
          mainTxt.textContent = 'YOU BUZZED FIRST!';
          subTxt.textContent = 'Say your answer out loud!';
        } else {
          btn.classList.add('state-locked-other');
          mainTxt.textContent = 'LOCKED OUT';
          subTxt.textContent = `${active.buzzedPlayerName || 'Another player'} buzzed in first!`;
        }
      } else if (active.isLockedOut) {
        btn.classList.add('state-missed');
        btn.disabled = true;
        mainTxt.textContent = 'LOCKED OUT';
        subTxt.textContent = 'You already tried this clue';
      } else if (active.buzzState === 'open') {
        btn.classList.add('state-open');
        btn.disabled = false;
        mainTxt.textContent = 'BUZZ IN!';
        subTxt.textContent = 'TAP FAST TO ANSWER';
      } else {
        btn.classList.add('state-waiting');
        btn.disabled = true;
        mainTxt.textContent = 'BUZZERS LOCKED';
        subTxt.textContent = 'Wait for host to unlock buzzers';
      }
    }

    renderPlayerScoreRows(
      $('pgame-scoreboard'),
      state.players,
      me?.id,
      active?.buzzedPlayerId || null
    );
  }

  function renderPlayerFinished(state) {
    const me = state.me;
    const ranked = sortPlayersByScore(state.players);
    const myRank = ranked.findIndex((p) => p.id === me?.id) + 1;

    $('pfin-rank-text').textContent =
      myRank === 1 ? 'You Won 1st Place!' : `You Finished #${myRank} of ${state.players.length}`;
    $('pfin-my-score').textContent = formatMoney(me ? me.score : 0);
    renderPlayerScoreRows($('pfin-scoreboard'), state.players, me?.id, null);
  }

  // ---------- Host Modals ----------
  function openScoreModal(playerId) {
    if (!currentState || currentState.role !== 'host') return;
    const player = currentState.players.find((p) => p.id === playerId);
    if (!player) return;
    activeScoreModalPlayerId = playerId;
    $('score-modal-name').textContent = player.name;
    $('score-modal-current').textContent = formatMoney(player.score);
    $('custom-score-delta').value = '';
    $('score-modal').classList.remove('hidden');
  }

  function closeScoreModal() {
    activeScoreModalPlayerId = null;
    $('score-modal').classList.add('hidden');
  }

  function openBoardEditor() {
    const selectedId = $('lobby-board-select').value;
    const tpl = availableBoards.find((b) => b.id === selectedId) || availableBoards[0];
    $('board-editor-json').value = JSON.stringify(tpl, null, 2);
    $('board-editor-error').classList.add('hidden');
    $('board-editor-modal').classList.remove('hidden');
  }

  function closeBoardEditor() {
    $('board-editor-modal').classList.add('hidden');
  }

  // ---------- Join Helpers ----------
  function joinDisplayRoom(code) {
    const clean = String(code || '').trim().toUpperCase();
    if (!clean) return;
    window.SoundFX.ensureContext();
    socket.emit('display:join', { code: clean }, (res) => {
      if (!res?.ok) return showToast(res?.error || 'Could not open board screen', true);
      lastDisplayQrCode = null;
      saveSession({ role: 'display', code: res.code });
      renderState(res.state);
    });
  }

  function leaveDisplayRoom() {
    socket.emit('display:leave', () => {
      clearSession();
      lastDisplayQrCode = null;
      renderState(null);
    });
  }

  // ---------- Zero-Delay Buzzer ----------
  function triggerBuzz(e) {
    if (e) e.preventDefault();
    if (buzzInFlight) return;
    if (!currentState || currentState.role !== 'player') return;
    const active = currentState.activeClue;
    if (!active || active.buzzState !== 'open' || active.isLockedOut || active.isDailyDouble) return;

    buzzInFlight = true;
    socket.emit('player:buzz', (res) => {
      buzzInFlight = false;
      if (res?.accepted) {
        if (navigator.vibrate) navigator.vibrate([80, 40, 120]);
        window.SoundFX.playBuzz();
      } else if (res?.reason) {
        if (navigator.vibrate) navigator.vibrate(40);
      }
    });
  }

  // ---------- Socket Events ----------
  socket.on('connect', () => {
    // Check if URL directly requests Board Display (?display=CODE)
    const params = new URLSearchParams(window.location.search);
    const urlDisplay = params.get('display');
    if (urlDisplay && !currentState) {
      joinDisplayRoom(urlDisplay);
      return;
    }

    const session = loadSession();
    if (!session) return;

    if (session.role === 'host' && session.code && session.hostToken) {
      socket.emit(
        'host:reconnect',
        { code: session.code, hostToken: session.hostToken },
        (res) => {
          if (res?.ok) renderState(res.state);
          else clearSession();
        }
      );
    } else if (session.role === 'display' && session.code) {
      socket.emit('display:join', { code: session.code }, (res) => {
        if (res?.ok) renderState(res.state);
        else clearSession();
      });
    } else if (session.role === 'player' && session.code && session.playerToken) {
      socket.emit(
        'player:reconnect',
        { code: session.code, playerToken: session.playerToken },
        (res) => {
          if (res?.ok) renderState(res.state);
          else clearSession();
        }
      );
    }
  });

  socket.on('state:update', (state) => {
    renderState(state);
    if (activeScoreModalPlayerId && state.role === 'host') {
      const p = state.players.find((x) => x.id === activeScoreModalPlayerId);
      if (p) $('score-modal-current').textContent = formatMoney(p.score);
    }
  });

  socket.on('game:event', (evt) => {
    if (!evt || !currentState) return;
    if (currentState.role === 'host' || currentState.role === 'display') {
      if (evt.type === 'buzz') window.SoundFX.playBuzz();
      else if (evt.type === 'buzz_open') window.SoundFX.playUnlock();
      else if (evt.type === 'correct') window.SoundFX.playCorrect();
      else if (evt.type === 'incorrect') window.SoundFX.playIncorrect();
      else if (evt.type === 'daily_double') window.SoundFX.playDailyDouble();
      else if (evt.type === 'game_finished') window.SoundFX.playVictory();
      else if (evt.type === 'player_joined' && currentState.role === 'host') {
        showToast(`${evt.playerName} joined the game!`);
      } else if (evt.type === 'display_joined' && currentState.role === 'host') {
        showToast('Board Screen connected!');
      }
    } else if (currentState.role === 'player') {
      if (evt.type === 'buzz_open' && navigator.vibrate) {
        navigator.vibrate(25);
      } else if (evt.type === 'correct' && evt.playerId === currentState.me?.id) {
        showToast(`Correct! +${formatMoney(evt.delta)}`);
      } else if (evt.type === 'incorrect' && evt.playerId === currentState.me?.id) {
        showToast(`Incorrect! ${formatMoney(evt.delta)}`, true);
      }
    }
  });

  socket.on('player:kicked', ({ reason } = {}) => {
    clearSession();
    renderState(null);
    showToast(reason || 'You were removed from the game.', true);
  });

  // ---------- Wire UI Events ----------
  $('btn-host-create').addEventListener('click', () => {
    window.SoundFX.ensureContext();
    socket.emit('host:create', { boardId: 'christmas-shuffle', autoUnlock: true, dailyDoubles: true }, (res) => {
      if (!res?.ok) return showToast(res?.error || 'Could not create game', true);
      lastHostQrKey = null;
      hostQrMode = 'player';
      saveSession({ role: 'host', code: res.code, hostToken: res.hostToken });
      renderState(res.state);
    });
  });

  $('join-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const code = $('join-code').value.trim().toUpperCase();
    const name = $('join-name').value.trim();
    if (!code || !name) return;

    window.SoundFX.ensureContext();
    socket.emit('player:join', { code, name }, (res) => {
      if (!res?.ok) return showToast(res?.error || 'Could not join game', true);
      saveSession({
        role: 'player',
        code: res.code,
        playerId: res.playerId,
        playerToken: res.playerToken
      });
      renderState(res.state);
    });
  });

  $('display-form').addEventListener('submit', (e) => {
    e.preventDefault();
    joinDisplayRoom($('display-code').value);
  });

  // Host Lobby QR tabs & copy
  $('tab-qr-player').addEventListener('click', () => {
    hostQrMode = 'player';
    if (currentState?.code) refreshHostLobbyQr(currentState.code);
  });
  $('tab-qr-display').addEventListener('click', () => {
    hostQrMode = 'display';
    if (currentState?.code) refreshHostLobbyQr(currentState.code);
  });
  $('btn-copy-url').addEventListener('click', async () => {
    const url = $('lobby-join-url').textContent;
    try {
      await navigator.clipboard.writeText(url);
      showToast('Link copied!');
    } catch (_) {
      showToast('Copy the URL shown on screen.');
    }
  });

  $('lobby-board-select').addEventListener('change', (e) => {
    socket.emit('host:updateSettings', { boardId: e.target.value }, (res) => {
      if (!res?.ok) showToast(res?.error || 'Could not switch board', true);
    });
  });

  $('setting-auto-unlock').addEventListener('change', (e) => {
    socket.emit('host:updateSettings', { autoUnlock: e.target.checked });
  });

  $('setting-daily-doubles').addEventListener('change', (e) => {
    socket.emit('host:updateSettings', { dailyDoubles: e.target.checked });
  });

  $('btn-shuffle-board').addEventListener('click', () => {
    socket.emit('host:shuffleBoard', (res) => {
      if (!res?.ok) return showToast(res?.error || 'Could not shuffle board', true);
      showToast('Shuffled 6 fresh topics!');
    });
  });

  $('btn-open-board-editor').addEventListener('click', openBoardEditor);
  $('btn-editor-close').addEventListener('click', closeBoardEditor);
  $('btn-editor-cancel').addEventListener('click', closeBoardEditor);
  $('btn-editor-save').addEventListener('click', () => {
    const errEl = $('board-editor-error');
    errEl.classList.add('hidden');
    let parsed;
    try {
      parsed = JSON.parse($('board-editor-json').value);
    } catch (err) {
      errEl.textContent = `Invalid JSON: ${err.message}`;
      errEl.classList.remove('hidden');
      return;
    }
    socket.emit('host:setCustomBoard', { board: parsed }, (res) => {
      if (!res?.ok) {
        errEl.textContent = res?.error || 'Invalid board format';
        errEl.classList.remove('hidden');
        return;
      }
      closeBoardEditor();
      showToast('Custom trivia board applied!');
    });
  });

  $('btn-start-game').addEventListener('click', () => {
    window.SoundFX.ensureContext();
    socket.emit('host:startGame', (res) => {
      if (!res?.ok) showToast(res?.error || 'Could not start game', true);
    });
  });

  $('btn-host-lobby-leave').addEventListener('click', () => {
    clearSession();
    lastHostQrKey = null;
    renderState(null);
  });

  // Host Game controls
  $('game-auto-unlock').addEventListener('change', (e) => {
    socket.emit('host:updateSettings', { autoUnlock: e.target.checked });
  });

  $('btn-mute').addEventListener('click', toggleMute);
  $('btn-display-mute-lobby').addEventListener('click', toggleMute);
  $('btn-display-mute-game').addEventListener('click', toggleMute);

  $('btn-display-leave-lobby').addEventListener('click', leaveDisplayRoom);
  $('btn-display-leave-game').addEventListener('click', leaveDisplayRoom);
  $('btn-display-leave-fin').addEventListener('click', leaveDisplayRoom);

  $('btn-finish-game').addEventListener('click', () => {
    if (!confirm('End the game now and show final standings?')) return;
    socket.emit('host:finishGame');
  });

  // Daily Double controls
  $('dd-player-select').addEventListener('change', updateDailyDoubleMaxLabel);
  $('btn-dd-submit').addEventListener('click', () => {
    const playerId = $('dd-player-select').value;
    const wager = Number($('dd-wager-input').value);
    socket.emit('host:submitDailyDoubleWager', { playerId, wager }, (res) => {
      if (!res?.ok) showToast(res?.error || 'Invalid wager', true);
    });
  });
  $('btn-dd-cancel').addEventListener('click', () => {
    socket.emit('host:closeClue');
  });

  // Clue overlay controls
  $('btn-unlock-buzzers').addEventListener('click', () => {
    socket.emit('host:setBuzzState', { state: 'open' });
  });
  $('btn-lock-buzzers').addEventListener('click', () => {
    socket.emit('host:setBuzzState', { state: 'locked' });
  });
  $('btn-reset-buzz').addEventListener('click', () => {
    socket.emit('host:setBuzzState', { state: 'open' });
  });
  $('btn-reveal-answer').addEventListener('click', () => {
    socket.emit('host:toggleRevealAnswer', {});
  });
  $('btn-reveal-answer-judge').addEventListener('click', () => {
    socket.emit('host:toggleRevealAnswer', {});
  });
  $('btn-judge-correct').addEventListener('click', () => {
    socket.emit('host:judgeAnswer', { isCorrect: true });
  });
  $('btn-judge-incorrect').addEventListener('click', () => {
    socket.emit('host:judgeAnswer', { isCorrect: false });
  });
  $('btn-skip-clue').addEventListener('click', () => {
    socket.emit('host:skipClue');
  });
  $('btn-cancel-clue').addEventListener('click', () => {
    socket.emit('host:closeClue');
  });
  $('btn-back-to-board').addEventListener('click', () => {
    socket.emit('host:closeClue');
  });

  // Host Finished controls
  $('btn-play-again').addEventListener('click', () => {
    socket.emit('host:resetToLobby');
  });
  $('btn-new-room').addEventListener('click', () => {
    clearSession();
    lastHostQrKey = null;
    renderState(null);
  });

  // Score Adjust Modal
  $('btn-score-modal-close').addEventListener('click', closeScoreModal);
  $('score-modal').addEventListener('click', (e) => {
    if (e.target === $('score-modal')) closeScoreModal();
  });
  document.querySelectorAll('.quick-deltas [data-delta]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!activeScoreModalPlayerId) return;
      socket.emit('host:adjustScore', {
        playerId: activeScoreModalPlayerId,
        delta: Number(btn.dataset.delta)
      });
    });
  });
  $('custom-score-form').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!activeScoreModalPlayerId) return;
    const delta = Number($('custom-score-delta').value);
    if (Number.isNaN(delta) || delta === 0) return;
    socket.emit('host:adjustScore', { playerId: activeScoreModalPlayerId, delta }, (res) => {
      if (res?.ok) $('custom-score-delta').value = '';
    });
  });
  $('btn-modal-kick').addEventListener('click', () => {
    if (!activeScoreModalPlayerId) return;
    if (!confirm('Remove this player from the game?')) return;
    socket.emit('host:kickPlayer', { playerId: activeScoreModalPlayerId }, () => {
      closeScoreModal();
    });
  });

  // Player Lobby & Game controls
  $('btn-edit-name').addEventListener('click', () => {
    $('rename-input').value = currentState?.me?.name || '';
    $('rename-form').classList.remove('hidden');
    $('rename-input').focus();
  });
  $('btn-cancel-rename').addEventListener('click', () => {
    $('rename-form').classList.add('hidden');
  });
  $('rename-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('rename-input').value.trim();
    if (!name) return;
    socket.emit('player:rename', { name }, (res) => {
      if (!res?.ok) return showToast(res?.error || 'Could not rename', true);
      $('rename-form').classList.add('hidden');
      showToast(`Name updated to ${res.name}`);
    });
  });

  function leaveAsPlayer() {
    socket.emit('player:leave', () => {
      clearSession();
      renderState(null);
    });
  }
  $('btn-player-leave').addEventListener('click', leaveAsPlayer);
  $('btn-pfin-home').addEventListener('click', leaveAsPlayer);

  // Instant pointerdown buzzer (zero mobile tap delay)
  $('btn-buzzer').addEventListener('pointerdown', triggerBuzz);

  // Keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    if (!currentState || currentState.phase !== 'playing') return;
    if (e.target.matches('input, textarea, select')) return;

    if (currentState.role === 'player' && e.code === 'Space') {
      triggerBuzz(e);
      return;
    }

    if (currentState.role !== 'host') return;
    const active = currentState.activeClue;
    if (!active) return;
    if (active.isDailyDouble && active.dailyDoubleStage === 'wager') return;

    if (e.code === 'Space' || e.code === 'Enter') {
      e.preventDefault();
      if (active.resolved) {
        socket.emit('host:closeClue');
      } else if (!active.isDailyDouble && active.buzzState === 'locked') {
        socket.emit('host:setBuzzState', { state: 'open' });
      }
    } else if (e.key.toLowerCase() === 'r') {
      socket.emit('host:toggleRevealAnswer', {});
    } else if (e.key.toLowerCase() === 'c' && !active.resolved && active.buzzedPlayerId) {
      socket.emit('host:judgeAnswer', { isCorrect: true });
    } else if (e.key.toLowerCase() === 'x' && !active.resolved && active.buzzedPlayerId) {
      socket.emit('host:judgeAnswer', { isCorrect: false });
    } else if (e.code === 'Escape' && !active.resolved && !active.buzzedPlayerId) {
      socket.emit('host:closeClue');
    }
  });

  // Auto-fill ?room=XXXX from URL
  const params = new URLSearchParams(window.location.search);
  const urlRoom = params.get('room');
  if (urlRoom) {
    $('join-code').value = urlRoom.toUpperCase().slice(0, 4);
    $('join-name').focus();
  }

  loadInitialMeta();
})();
