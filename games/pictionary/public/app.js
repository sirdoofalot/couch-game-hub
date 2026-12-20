(function () {
  const BASE_PATH = window.location.pathname.startsWith('/pictionary') ? '/pictionary' : '';
  const socket = io(BASE_PATH || '/');
  // Keep free cloud hosts (e.g. Render) awake while a game tab is actively connected
  setInterval(() => {
    if (socket.connected) fetch('/healthz', { cache: 'no-store' }).catch(() => {});
  }, 4 * 60 * 1000);
  const SESSION_KEY = 'pictionaryLiveSession_v1';

  const INK_COLORS = [
    '#0f172a', // black
    '#ef4444', // red
    '#f97316', // orange
    '#eab308', // yellow
    '#22c55e', // green
    '#2563eb', // blue
    '#9333ea', // purple
    '#92400e'  // brown
  ];

  const appState = {
    role: null,
    roomCode: null,
    tvToken: null,
    playerToken: null,
    playerId: null,
    state: null,
    decks: [],
    networkInfo: null,
    qrLoadedForCode: null,
    muted: false,
    lastTickSecond: null,
    lastTurnKey: null,
    localStrokes: [],
    // Drawing tool state
    brushColor: '#0f172a',
    brushSize: 9,
    isEraser: false,
    isPointerDown: false,
    activeStroke: null,
    pendingPoints: [],
    flushTimer: null
  };

  const $ = (id) => document.getElementById(id);

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(msg, variant = 'info') {
    const container = $('toast-container');
    if (!container) return;
    const el = document.createElement('div');
    el.className = `toast ${variant === 'error' ? 'toast-error' : variant === 'success' ? 'toast-success' : ''}`;
    el.textContent = msg;
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.2s ease';
      setTimeout(() => el.remove(), 220);
    }, 3000);
  }

  function showView(viewId) {
    ['view-landing', 'view-tv', 'view-player'].forEach((id) => {
      const el = $(id);
      if (el) el.classList.toggle('active', id === viewId);
    });
  }

  function saveSession() {
    try {
      if (!appState.role || !appState.roomCode) {
        sessionStorage.removeItem(SESSION_KEY);
        return;
      }
      sessionStorage.setItem(
        SESSION_KEY,
        JSON.stringify({
          role: appState.role,
          roomCode: appState.roomCode,
          tvToken: appState.tvToken,
          playerToken: appState.playerToken,
          playerId: appState.playerId
        })
      );
    } catch (_) {}
  }

  function clearSession() {
    appState.role = null;
    appState.roomCode = null;
    appState.tvToken = null;
    appState.playerToken = null;
    appState.playerId = null;
    appState.state = null;
    appState.qrLoadedForCode = null;
    appState.localStrokes = [];
    appState.lastTurnKey = null;
    try {
      sessionStorage.removeItem(SESSION_KEY);
    } catch (_) {}
  }

  // Show "Back to Game Hub" buttons whenever mounted inside the Hub
  if (BASE_PATH) {
    ['landing-hub-back', 'tv-hub-back', 'btn-tv-hub-finish', 'btn-player-hub-finish'].forEach(
      (id) => {
        const el = $(id);
        if (el) el.classList.remove('hidden');
      }
    );
  }

  // ---------- CANVAS RENDERER ----------
  function drawStrokeSegment(ctx, canvas, stroke, fromIdx) {
    const pts = stroke.points;
    if (!pts || !pts.length) return;
    const w = canvas.width;
    const h = canvas.height;
    const scaleWidth = (stroke.width / 800) * w;

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = stroke.color;
    ctx.fillStyle = stroke.color;
    ctx.lineWidth = Math.max(2, scaleWidth);

    if (pts.length === 1) {
      ctx.beginPath();
      ctx.arc(pts[0][0] * w, pts[0][1] * h, Math.max(1.5, scaleWidth / 2), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      return;
    }

    const start = Math.max(1, fromIdx);
    ctx.beginPath();
    ctx.moveTo(pts[start - 1][0] * w, pts[start - 1][1] * h);
    for (let i = start; i < pts.length; i += 1) {
      ctx.lineTo(pts[i][0] * w, pts[i][1] * h);
    }
    ctx.stroke();
    ctx.restore();
  }

  function redrawCanvas(canvas, strokes) {
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    for (const s of strokes) {
      drawStrokeSegment(ctx, canvas, s, 1);
    }
  }

  function getActiveViewCanvases() {
    const list = [];
    if (appState.role === 'tv') {
      const c = $('tv-canvas');
      if (c) list.push(c);
    } else if (appState.role === 'player') {
      const isDrawer = appState.state && appState.state.me && appState.state.me.isDrawing;
      const c = isDrawer ? $('draw-canvas') : $('guesser-canvas');
      if (c) list.push(c);
    }
    return list;
  }

  function syncCanvases(strokes) {
    appState.localStrokes = (strokes || []).map((s) => ({
      ...s,
      points: (s.points || []).map((pt) => [pt[0], pt[1]])
    }));
    getActiveViewCanvases().forEach((c) => redrawCanvas(c, appState.localStrokes));
  }

  // ---------- API FETCHERS ----------
  async function loadDecks() {
    try {
      const res = await fetch(`${BASE_PATH}/api/decks`);
      const data = await res.json();
      appState.decks = data.decks || [];
      populateDeckControls();
    } catch (_) {}
  }

  async function loadNetworkInfo() {
    try {
      const res = await fetch(`${BASE_PATH}/api/network-info`);
      appState.networkInfo = await res.json();
    } catch (_) {}
  }

  async function loadActiveRooms() {
    try {
      const res = await fetch(`${BASE_PATH}/api/rooms/active`);
      const data = await res.json();
      const rooms = data.rooms || [];
      const wrap = $('active-rooms-wrap');
      const list = $('active-rooms-list');
      if (!rooms.length) {
        wrap.classList.add('hidden');
        return;
      }
      wrap.classList.remove('hidden');
      list.innerHTML = rooms
        .map(
          (r) =>
            `<button type="button" class="room-chip" data-code="${escapeHtml(r.code)}">
              ${escapeHtml(r.code)} &bull; ${r.playerCount}/${r.maxPlayers} players
            </button>`
        )
        .join('');
      list.querySelectorAll('.room-chip').forEach((btn) => {
        btn.addEventListener('click', () => {
          $('join-code').value = btn.dataset.code;
          $('tv-join-code').value = btn.dataset.code;
          $('join-name').focus();
        });
      });
    } catch (_) {}
  }

  function buildJoinUrl(code) {
    const loc = window.location;
    let origin = loc.origin;
    if (
      (loc.hostname === 'localhost' || loc.hostname === '127.0.0.1') &&
      appState.networkInfo &&
      appState.networkInfo.primaryLanIp
    ) {
      origin = `http://${appState.networkInfo.primaryLanIp}:${appState.networkInfo.port}`;
    }
    return `${origin}${BASE_PATH}/?code=${encodeURIComponent(code)}`;
  }

  async function refreshTvQr(code) {
    if (!code || appState.qrLoadedForCode === code) return;
    if (!appState.networkInfo) await loadNetworkInfo();
    const joinUrl = buildJoinUrl(code);
    $('tv-join-url').textContent = joinUrl;
    try {
      const res = await fetch(`${BASE_PATH}/api/qr?text=${encodeURIComponent(joinUrl)}`);
      const data = await res.json();
      if (data.dataUrl) {
        $('tv-qr-img').src = data.dataUrl;
        appState.qrLoadedForCode = code;
      }
    } catch (_) {}
  }

  function populateDeckControls() {
    const tvDecks = $('tv-deck-options');
    const playerSelect = $('player-deck-select');
    if (tvDecks) {
      tvDecks.innerHTML = appState.decks
        .map(
          (d) =>
            `<button type="button" class="chip-btn" data-deck="${escapeHtml(d.id)}" title="${escapeHtml(d.description)}">
              ${escapeHtml(d.name)} (${d.count})
            </button>`
        )
        .join('');
      tvDecks.querySelectorAll('.chip-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          socket.emit('control:updateSettings', { deckId: btn.dataset.deck });
        });
      });
    }
    if (playerSelect) {
      playerSelect.innerHTML = appState.decks
        .map(
          (d) =>
            `<option value="${escapeHtml(d.id)}">${escapeHtml(d.name)} (${d.count})</option>`
        )
        .join('');
    }
  }

  function buildColorSwatches() {
    const wrap = $('color-swatches');
    if (!wrap) return;
    wrap.innerHTML = INK_COLORS.map(
      (c, idx) =>
        `<button type="button" class="swatch-btn ${idx === 0 ? 'active' : ''}" data-color="${c}" style="background:${c}" aria-label="Color ${c}"></button>`
    ).join('');
    wrap.querySelectorAll('.swatch-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        appState.isEraser = false;
        appState.brushColor = btn.dataset.color;
        $('btn-eraser').classList.remove('btn-eraser-active');
        wrap.querySelectorAll('.swatch-btn').forEach((b) => b.classList.toggle('active', b === btn));
      });
    });
  }

  // ---------- RENDERING: TV ----------
  function renderTv(state) {
    showView('view-tv');
    $('tv-room-code').textContent = state.code;
    $('tv-turn-num').textContent = `${state.turnNumber} / ${state.totalTurns}`;
    $('btn-tv-end').classList.toggle('hidden', state.phase === 'lobby' || state.phase === 'finished');

    ['tv-lobby', 'tv-choosing', 'tv-canvas-stage', 'tv-finished'].forEach((id) =>
      $(id).classList.add('hidden')
    );

    if (state.phase === 'lobby') {
      $('tv-lobby').classList.remove('hidden');
      renderTvLobby(state);
    } else if (state.phase === 'choosing') {
      $('tv-choosing').classList.remove('hidden');
      $('tv-choosing-title').textContent = `${state.turn.drawerName} is picking a word...`;
    } else if (state.phase === 'drawing' || state.phase === 'turn_end') {
      $('tv-canvas-stage').classList.remove('hidden');
      renderTvCanvasStage(state);
    } else if (state.phase === 'finished') {
      $('tv-finished').classList.remove('hidden');
      renderTvFinished(state);
    }
  }

  function renderTvLobby(state) {
    $('tv-big-code').textContent = state.code;
    refreshTvQr(state.code);

    const count = state.players.length;
    $('tv-player-count').textContent = count;
    $('tv-player-count-hint').textContent =
      count < 2
        ? 'Scan QR code to join — need at least 2 players'
        : `${count} players ready — hit Start on TV or VIP phone!`;

    const grid = $('tv-lobby-players');
    if (!count) {
      grid.innerHTML = `<div class="empty-lobby-msg">Waiting for artists to scan the QR code...</div>`;
    } else {
      grid.innerHTML = state.players
        .map(
          (p) => `
          <div class="lobby-player-tile" style="--player-color:${escapeHtml(p.color)}">
            <div class="lobby-player-left">
              <span class="avatar-dot" style="background:${escapeHtml(p.color)}"></span>
              <span class="lobby-player-name">${escapeHtml(p.name)}</span>
              ${p.isVip ? '<span class="vip-pill">&#9733; VIP</span>' : ''}
            </div>
            <button type="button" class="kick-btn" data-kick="${escapeHtml(p.id)}">&times;</button>
          </div>
        `
        )
        .join('');
      grid.querySelectorAll('.kick-btn').forEach((btn) => {
        btn.addEventListener('click', () =>
          socket.emit('control:kickPlayer', { playerId: btn.dataset.kick })
        );
      });
    }

    $('tv-deck-options')
      .querySelectorAll('.chip-btn')
      .forEach((b) => b.classList.toggle('active', b.dataset.deck === state.settings.deckId));
    $('tv-time-options')
      .querySelectorAll('.chip-btn')
      .forEach((b) => b.classList.toggle('active', Number(b.dataset.time) === state.settings.drawSeconds));
    $('tv-rounds-options')
      .querySelectorAll('.chip-btn')
      .forEach((b) =>
        b.classList.toggle('active', Number(b.dataset.rounds) === state.settings.roundsPerPlayer)
      );

    const startBtn = $('btn-tv-start');
    startBtn.disabled = count < 2;
    startBtn.textContent =
      count < 2 ? 'Start Drawing Game (Need 2+ Players)' : `Start Game (${count} Players)`;
  }

  function renderTvCanvasStage(state) {
    const turn = state.turn;
    if (!turn) return;

    $('tv-drawer-dot').style.background = turn.drawerColor;
    $('tv-drawer-name').textContent = turn.drawerName;

    if (state.phase === 'turn_end') {
      $('tv-word-hint').textContent = turn.secretWord || '';
      $('tv-turn-overlay').classList.remove('hidden');
      const reasonLabels = {
        all_guessed: 'EVERYONE GOT IT!',
        timeout: "TIME'S UP!",
        skipped: 'TURN SKIPPED',
        drawer_left: 'DRAWER LEFT'
      };
      $('tv-overlay-reason').textContent = reasonLabels[turn.endReason] || 'TURN COMPLETE';
      $('tv-overlay-word').textContent = turn.secretWord || '';
      $('tv-overlay-sub').textContent =
        turn.drawerPointsEarned > 0
          ? `${turn.drawerName} earned +${turn.drawerPointsEarned} artist pts!`
          : 'Nobody guessed it in time!';
    } else {
      $('tv-word-hint').textContent = turn.hintMask || '';
      $('tv-turn-overlay').classList.add('hidden');
    }

    // Always keep TV canvas synced with turn.strokes if turn changed or stroke count diverged
    const turnKey = `${state.turnNumber}:${state.phase}`;
    if (appState.lastTurnKey !== turnKey || appState.localStrokes.length !== turn.strokes.length) {
      appState.lastTurnKey = turnKey;
      syncCanvases(turn.strokes);
    }

    // Guess Feed
    const feed = $('tv-guess-feed');
    if (!turn.guesses.length) {
      feed.innerHTML = `<div class="muted small">Guesses will appear here...</div>`;
    } else {
      feed.innerHTML = turn.guesses
        .slice(-14)
        .map((g) => {
          if (g.type === 'correct') {
            return `<div class="feed-item correct">&#10003; ${escapeHtml(g.playerName)} guessed it! (+${g.points})</div>`;
          }
          return `<div class="feed-item"><strong style="color:${escapeHtml(g.color)}">${escapeHtml(g.playerName)}:</strong> ${escapeHtml(g.text)}</div>`;
        })
        .join('');
      feed.scrollTop = feed.scrollHeight;
    }

    // Live Scoreboard
    $('tv-live-scores').innerHTML = state.leaderboard
      .map(
        (p) => `
        <div class="live-score-row ${p.hasGuessed ? 'solved' : ''} ${p.isDrawing ? 'drawing' : ''}">
          <span>
            <span class="avatar-dot" style="display:inline-block;vertical-align:middle;background:${escapeHtml(p.color)}"></span>
            ${escapeHtml(p.name)}
            ${p.isDrawing ? '<small class="muted"> &#9999;&#65039;</small>' : p.hasGuessed ? '<small style="color:#34d399"> &#10003;</small>' : ''}
          </span>
          <span>${p.score}</span>
        </div>
      `
      )
      .join('');
  }

  function renderTvFinished(state) {
    const lb = state.leaderboard;
    const winner = lb[0];
    $('tv-winner-headline').textContent = winner
      ? `${winner.name} Wins with ${winner.score} Points!`
      : 'Game Complete!';

    const podiumOrder = [
      { rank: 2, player: lb[1] },
      { rank: 1, player: lb[0] },
      { rank: 3, player: lb[2] }
    ].filter((s) => s.player);

    $('tv-podium-stage').innerHTML = podiumOrder
      .map(
        ({ rank, player }) => `
        <div class="podium-col podium-${rank}">
          <div class="podium-name">${escapeHtml(player.name)}</div>
          <div class="podium-pts">${player.score} pts</div>
          <div class="podium-block">#${rank}</div>
        </div>
      `
      )
      .join('');

    $('tv-awards-row').innerHTML = (state.awards || [])
      .map(
        (a) => `
        <div class="award-card">
          <div style="font-size:1.6rem">${a.icon}</div>
          <div class="award-title">${escapeHtml(a.title)}</div>
          <div class="award-winner">${escapeHtml(a.winner)}</div>
          <div class="muted small">${escapeHtml(a.detail)}</div>
        </div>
      `
      )
      .join('');

    $('tv-full-standings').innerHTML = lb
      .map(
        (p, idx) => `
        <div class="compact-standing-row">
          <span>#${idx + 1} ${escapeHtml(p.name)}</span>
          <span>${p.score} pts</span>
        </div>
      `
      )
      .join('');
  }

  // ---------- RENDERING: PLAYER PHONE ----------
  function renderPlayer(state) {
    showView('view-player');
    const me = state.me;
    if (!me) return;

    $('player-color-dot').style.background = me.color;
    $('player-name-label').textContent = me.name;
    $('player-vip-badge').classList.toggle('hidden', !me.isVip);
    $('player-score-pill').textContent = `${me.score} pts`;

    [
      'player-lobby',
      'player-choose-word',
      'player-wait-choose',
      'player-draw-mode',
      'player-guess-mode',
      'player-turn-end',
      'player-finished'
    ].forEach((id) => $(id).classList.add('hidden'));

    if (state.phase === 'lobby') {
      $('player-lobby').classList.remove('hidden');
      renderPlayerLobby(state, me);
    } else if (state.phase === 'choosing') {
      if (me.isDrawing && state.turn && state.turn.choices) {
        $('player-choose-word').classList.remove('hidden');
        renderWordChoices(state.turn.choices);
      } else {
        $('player-wait-choose').classList.remove('hidden');
        $('player-wait-drawer-name').textContent = `${state.turn.drawerName} is choosing a word...`;
      }
    } else if (state.phase === 'drawing') {
      if (me.isDrawing) {
        $('player-draw-mode').classList.remove('hidden');
        renderPlayerDrawer(state);
      } else {
        $('player-guess-mode').classList.remove('hidden');
        renderPlayerGuesser(state, me);
      }
    } else if (state.phase === 'turn_end') {
      $('player-turn-end').classList.remove('hidden');
      renderPlayerTurnEnd(state, me);
    } else if (state.phase === 'finished') {
      $('player-finished').classList.remove('hidden');
      renderPlayerFinished(state, me);
    }
  }

  function renderPlayerLobby(state, me) {
    $('player-lobby-code').textContent = state.code;
    $('player-lobby-count').textContent = state.players.length;
    $('player-vip-lobby-controls').classList.toggle('hidden', !me.isVip);
    $('player-waiting-note').classList.toggle('hidden', me.isVip);

    if (me.isVip) {
      $('player-deck-select').value = state.settings.deckId;
      $('player-time-select').value = String(state.settings.drawSeconds);
      $('player-rounds-select').value = String(state.settings.roundsPerPlayer);
      const btn = $('btn-player-start');
      btn.disabled = state.players.length < 2;
      btn.textContent =
        state.players.length < 2
          ? 'Start Game (Need 2+ Players)'
          : `Start Game (${state.players.length} Players)`;
    }
  }

  function renderWordChoices(choices) {
    const wrap = $('player-word-choices');
    wrap.innerHTML = choices
      .map(
        (c) => `
        <button type="button" class="word-choice-btn" data-word-id="${escapeHtml(c.id)}">
          <span>${escapeHtml(c.word)}</span>
          <span class="diff-tag diff-${escapeHtml(c.difficulty)}">${escapeHtml(c.difficulty)}</span>
        </button>
      `
      )
      .join('');
    wrap.querySelectorAll('.word-choice-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        socket.emit('player:selectWord', { wordId: btn.dataset.wordId }, (res) => {
          if (res && !res.ok) showToast(res.error, 'error');
        });
      });
    });
  }

  function renderPlayerDrawer(state) {
    const turn = state.turn;
    $('player-secret-word').textContent = turn.secretWord || '';
    const guesserTotal = Math.max(0, state.players.length - 1);
    $('drawer-solved-status').textContent = `${turn.solvedCount} of ${guesserTotal} players guessed it (+${turn.drawerPointsEarned} artist pts)`;

    const turnKey = `draw:${state.turnNumber}`;
    if (appState.lastTurnKey !== turnKey) {
      appState.lastTurnKey = turnKey;
      syncCanvases(turn.strokes);
    }
  }

  function renderPlayerGuesser(state, me) {
    const turn = state.turn;
    $('player-guesser-drawer').textContent = turn.drawerName;
    $('player-hint-mask').textContent = turn.hintMask || '';

    const turnKey = `guess:${state.turnNumber}`;
    if (appState.lastTurnKey !== turnKey) {
      appState.lastTurnKey = turnKey;
      $('guess-input').value = '';
      $('guess-feedback').classList.add('hidden');
      syncCanvases(turn.strokes);
      setTimeout(() => $('guess-input').focus(), 80);
    } else if (appState.localStrokes.length !== turn.strokes.length) {
      syncCanvases(turn.strokes);
    }

    $('player-guess-form-wrap').classList.toggle('hidden', me.hasGuessed);
    $('player-solved-card').classList.toggle('hidden', !me.hasGuessed);
    if (me.hasGuessed) {
      $('player-solved-pts').textContent = `+${me.turnPoints} PTS!`;
    }

    const feed = $('player-guess-feed');
    feed.innerHTML = turn.guesses
      .slice(-6)
      .reverse()
      .map((g) => {
        if (g.type === 'correct') {
          return `<div class="feed-item correct">&#10003; ${escapeHtml(g.playerName)} got it! (+${g.points})</div>`;
        }
        return `<div class="feed-item"><strong>${escapeHtml(g.playerName)}:</strong> ${escapeHtml(g.text)}</div>`;
      })
      .join('');
  }

  function renderPlayerTurnEnd(state, me) {
    const turn = state.turn;
    const labels = {
      all_guessed: 'EVERYONE GUESSED IT!',
      timeout: "TIME'S UP!",
      skipped: 'TURN SKIPPED'
    };
    $('player-turn-end-reason').textContent = labels[turn.endReason] || 'TURN COMPLETE';
    $('player-turn-end-word').textContent = turn.secretWord || '';
    $('player-turn-end-standings').innerHTML = state.leaderboard
      .map(
        (p, idx) => `
        <div class="compact-standing-row ${p.id === me.id ? 'is-me' : ''}">
          <span>#${idx + 1} ${escapeHtml(p.name)}</span>
          <span>${p.score} pts ${p.turnPoints > 0 ? `<small style="color:#34d399">(+${p.turnPoints})</small>` : ''}</span>
        </div>
      `
      )
      .join('');
    $('btn-player-next-turn').classList.toggle('hidden', !me.isVip);
  }

  function renderPlayerFinished(state, me) {
    const lb = state.leaderboard;
    const winner = lb[0];
    const myRank = lb.findIndex((p) => p.id === me.id) + 1;
    $('player-winner-title').textContent =
      winner && winner.id === me.id ? 'You Won Quick Draw!' : `${winner ? winner.name : 'Someone'} Wins!`;
    $('player-final-rank').textContent = `You finished #${myRank} with ${me.score} points`;

    $('player-awards-list').innerHTML = (state.awards || [])
      .map(
        (a) => `
        <div class="compact-standing-row">
          <span>${a.icon} <strong>${escapeHtml(a.title)}</strong></span>
          <span>${escapeHtml(a.winner)}</span>
        </div>
      `
      )
      .join('');

    $('player-final-standings').innerHTML = lb
      .map(
        (p, idx) => `
        <div class="compact-standing-row ${p.id === me.id ? 'is-me' : ''}">
          <span>#${idx + 1} ${escapeHtml(p.name)}</span>
          <span>${p.score} pts</span>
        </div>
      `
      )
      .join('');

    $('player-vip-finished-controls').classList.toggle('hidden', !me.isVip);
  }

  function renderCurrentState() {
    if (!appState.state) return;
    if (appState.role === 'tv') renderTv(appState.state);
    else if (appState.role === 'player') renderPlayer(appState.state);
  }

  // ---------- TOUCH / POINTER DRAWING ENGINE ----------
  function getNormPos(canvas, e) {
    const rect = canvas.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    return [Number(x.toFixed(4)), Number(y.toFixed(4))];
  }

  function flushPendingPoints() {
    if (appState.flushTimer) {
      clearTimeout(appState.flushTimer);
      appState.flushTimer = null;
    }
    if (!appState.activeStroke || !appState.pendingPoints.length) return;
    socket.emit('draw:points', {
      strokeId: appState.activeStroke.id,
      points: appState.pendingPoints
    });
    appState.pendingPoints = [];
  }

  function initDrawCanvas() {
    const canvas = $('draw-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');

    canvas.addEventListener('pointerdown', (e) => {
      if (!appState.state || appState.state.phase !== 'drawing' || !appState.state.me?.isDrawing) {
        return;
      }
      e.preventDefault();
      canvas.setPointerCapture(e.pointerId);
      appState.isPointerDown = true;

      const pt = getNormPos(canvas, e);
      const stroke = {
        id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        color: appState.isEraser ? '#ffffff' : appState.brushColor,
        width: appState.isEraser ? Math.max(20, appState.brushSize * 2) : appState.brushSize,
        points: [pt]
      };
      appState.activeStroke = stroke;
      appState.localStrokes.push(stroke);
      drawStrokeSegment(ctx, canvas, stroke, 1);
      socket.emit('draw:start', stroke);
    });

    canvas.addEventListener('pointermove', (e) => {
      if (!appState.isPointerDown || !appState.activeStroke) return;
      e.preventDefault();
      const pt = getNormPos(canvas, e);
      const pts = appState.activeStroke.points;
      const last = pts[pts.length - 1];
      const dx = pt[0] - last[0];
      const dy = pt[1] - last[1];
      if (dx * dx + dy * dy < 0.000004) return;

      const prevLen = pts.length;
      pts.push(pt);
      drawStrokeSegment(ctx, canvas, appState.activeStroke, prevLen);

      appState.pendingPoints.push(pt);
      if (appState.pendingPoints.length >= 4) {
        flushPendingPoints();
      } else if (!appState.flushTimer) {
        appState.flushTimer = setTimeout(flushPendingPoints, 24);
      }
    });

    const endPointer = (e) => {
      if (!appState.isPointerDown) return;
      e.preventDefault();
      flushPendingPoints();
      appState.isPointerDown = false;
      appState.activeStroke = null;
    };

    canvas.addEventListener('pointerup', endPointer);
    canvas.addEventListener('pointercancel', endPointer);
  }

  // ---------- COUNTDOWN TICK LOOP ----------
  setInterval(() => {
    const state = appState.state;
    if (!state || !state.turn || !state.turn.endsAt) {
      appState.lastTickSecond = null;
      return;
    }
    const remSec = Math.max(0, Math.ceil((state.turn.endsAt - Date.now()) / 1000));
    const urgent = state.phase === 'drawing' && remSec <= 10;

    if (appState.role === 'tv') {
      if (state.phase === 'choosing') {
        $('tv-choosing-timer').textContent = `${remSec}s`;
      } else if (state.phase === 'drawing') {
        const el = $('tv-draw-timer');
        el.textContent = `${remSec}s`;
        el.classList.toggle('urgent', urgent);
        if (remSec > 0 && remSec <= 5 && appState.lastTickSecond !== remSec) {
          appState.lastTickSecond = remSec;
          window.SoundFX.playTick();
        }
      }
    } else if (appState.role === 'player') {
      if (state.phase === 'choosing') {
        const cEl = $('player-choose-timer');
        if (cEl) cEl.textContent = `${remSec}s`;
      } else if (state.phase === 'drawing') {
        const pEl = state.me?.isDrawing ? $('player-draw-timer') : $('player-guess-timer');
        if (pEl) {
          pEl.textContent = `${remSec}s`;
          pEl.classList.toggle('urgent', urgent);
        }
      }
    }
  }, 150);

  // ---------- SOCKET EVENTS ----------
  socket.on('state:update', (newState) => {
    appState.state = newState;
    renderCurrentState();
  });

  socket.on('draw:start', (stroke) => {
    appState.localStrokes.push(stroke);
    getActiveViewCanvases().forEach((c) => {
      drawStrokeSegment(c.getContext('2d'), c, stroke, 1);
    });
  });

  socket.on('draw:points', ({ strokeId, points } = {}) => {
    const target = appState.localStrokes.find((s) => s.id === strokeId);
    if (!target || !points || !points.length) return;
    const prevLen = target.points.length;
    target.points.push(...points);
    getActiveViewCanvases().forEach((c) => {
      drawStrokeSegment(c.getContext('2d'), c, target, prevLen);
    });
  });

  socket.on('draw:sync', ({ strokes } = {}) => {
    syncCanvases(strokes || []);
  });

  socket.on('game:event', (ev) => {
    if (!ev) return;
    const isTv = appState.role === 'tv';
    if (ev.type === 'player_joined') {
      if (isTv) window.SoundFX.playJoin();
      showToast(`${ev.playerName} joined!`);
    } else if (ev.type === 'drawing_started') {
      if (isTv) window.SoundFX.playDrawStart();
    } else if (ev.type === 'guess_correct') {
      if (isTv) window.SoundFX.playCorrect();
      showToast(`${ev.playerName} guessed it! (+${ev.points})`, 'success');
    } else if (ev.type === 'hint_revealed') {
      if (isTv) window.SoundFX.playHint();
    } else if (ev.type === 'turn_ended') {
      if (isTv) window.SoundFX.playTurnEnd();
    } else if (ev.type === 'game_finished') {
      if (isTv) window.SoundFX.playVictory();
    }
  });

  socket.on('player:kicked', ({ reason } = {}) => {
    clearSession();
    showView('view-landing');
    showToast(reason || 'Removed from the room.', 'error');
    loadActiveRooms();
  });

  socket.on('connect', () => {
    try {
      const raw = sessionStorage.getItem(SESSION_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (saved.role === 'tv' && saved.roomCode) {
        socket.emit('tv:reconnect', { code: saved.roomCode, tvToken: saved.tvToken }, (res) => {
          if (res && res.ok) {
            appState.role = 'tv';
            appState.roomCode = res.code;
            appState.tvToken = saved.tvToken;
            appState.state = res.state;
            renderCurrentState();
          } else clearSession();
        });
      } else if (saved.role === 'player' && saved.roomCode && saved.playerToken) {
        socket.emit(
          'player:reconnect',
          { code: saved.roomCode, playerToken: saved.playerToken },
          (res) => {
            if (res && res.ok) {
              appState.role = 'player';
              appState.roomCode = res.code;
              appState.playerId = res.playerId;
              appState.playerToken = saved.playerToken;
              appState.state = res.state;
              renderCurrentState();
            } else clearSession();
          }
        );
      }
    } catch (_) {}
  });

  // ---------- USER BINDINGS ----------
  $('join-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const code = $('join-code').value.trim().toUpperCase();
    const name = $('join-name').value.trim();
    if (!code || !name) return;

    socket.emit('player:join', { code, name }, (res) => {
      if (!res || !res.ok) {
        showToast((res && res.error) || 'Could not join room.', 'error');
        return;
      }
      appState.role = 'player';
      appState.roomCode = res.code;
      appState.playerId = res.playerId;
      appState.playerToken = res.playerToken;
      appState.state = res.state;
      saveSession();
      renderCurrentState();
    });
  });

  $('btn-tv-create').addEventListener('click', () => {
    window.SoundFX.ensureContext();
    socket.emit('tv:create', {}, (res) => {
      if (!res || !res.ok) return showToast('Could not create TV room.', 'error');
      appState.role = 'tv';
      appState.roomCode = res.code;
      appState.tvToken = res.tvToken;
      appState.state = res.state;
      saveSession();
      renderCurrentState();
    });
  });

  $('tv-join-form').addEventListener('submit', (e) => {
    e.preventDefault();
    window.SoundFX.ensureContext();
    const code = $('tv-join-code').value.trim().toUpperCase();
    if (!code) return;
    socket.emit('tv:join', { code }, (res) => {
      if (!res || !res.ok) return showToast((res && res.error) || 'Could not attach TV.', 'error');
      appState.role = 'tv';
      appState.roomCode = res.code;
      appState.tvToken = res.tvToken;
      appState.state = res.state;
      saveSession();
      renderCurrentState();
    });
  });

  // TV settings & controls
  $('tv-time-options').querySelectorAll('.chip-btn').forEach((b) => {
    b.addEventListener('click', () =>
      socket.emit('control:updateSettings', { drawSeconds: Number(b.dataset.time) })
    );
  });
  $('tv-rounds-options').querySelectorAll('.chip-btn').forEach((b) => {
    b.addEventListener('click', () =>
      socket.emit('control:updateSettings', { roundsPerPlayer: Number(b.dataset.rounds) })
    );
  });

  $('btn-tv-start').addEventListener('click', () => {
    window.SoundFX.ensureContext();
    socket.emit('control:startGame', (res) => {
      if (res && !res.ok) showToast(res.error, 'error');
    });
  });
  $('btn-tv-skip').addEventListener('click', () => socket.emit('control:skipTurn'));
  $('btn-tv-next-turn').addEventListener('click', () => socket.emit('control:skipTurn'));
  $('btn-tv-end').addEventListener('click', () => socket.emit('control:finishGame'));
  $('btn-tv-play-again').addEventListener('click', () => socket.emit('control:startGame'));
  $('btn-tv-back-lobby').addEventListener('click', () => socket.emit('control:resetToLobby'));
  $('btn-tv-mute').addEventListener('click', () => {
    appState.muted = !appState.muted;
    window.SoundFX.setMuted(appState.muted);
    $('btn-tv-mute').textContent = appState.muted ? '\u{1F507} Muted' : '\u{1F50A} Sound On';
  });
  $('btn-tv-leave').addEventListener('click', () => {
    socket.emit('tv:leave', () => {
      clearSession();
      showView('view-landing');
      loadActiveRooms();
    });
  });

  // Player controls
  $('btn-player-leave').addEventListener('click', () => {
    socket.emit('player:leave', () => {
      clearSession();
      showView('view-landing');
      loadActiveRooms();
    });
  });
  $('player-deck-select').addEventListener('change', (e) =>
    socket.emit('control:updateSettings', { deckId: e.target.value })
  );
  $('player-time-select').addEventListener('change', (e) =>
    socket.emit('control:updateSettings', { drawSeconds: Number(e.target.value) })
  );
  $('player-rounds-select').addEventListener('change', (e) =>
    socket.emit('control:updateSettings', { roundsPerPlayer: Number(e.target.value) })
  );
  $('btn-player-start').addEventListener('click', () => socket.emit('control:startGame'));
  $('btn-player-next-turn').addEventListener('click', () => socket.emit('control:skipTurn'));
  $('btn-player-play-again').addEventListener('click', () => socket.emit('control:startGame'));
  $('btn-player-back-lobby').addEventListener('click', () => socket.emit('control:resetToLobby'));

  // Brush tools
  document.querySelectorAll('.size-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.brushSize = Number(btn.dataset.size);
      document.querySelectorAll('.size-btn').forEach((b) => b.classList.toggle('active', b === btn));
    });
  });
  $('btn-eraser').addEventListener('click', () => {
    appState.isEraser = !appState.isEraser;
    $('btn-eraser').classList.toggle('btn-eraser-active', appState.isEraser);
  });
  $('btn-undo').addEventListener('click', () => socket.emit('draw:undo'));
  $('btn-clear').addEventListener('click', () => socket.emit('draw:clear'));

  // Guessing form
  $('guess-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = $('guess-input');
    const guess = input.value.trim();
    if (!guess) return;

    socket.emit('player:guess', { guess }, (res) => {
      const fb = $('guess-feedback');
      if (!res || !res.ok) {
        showToast((res && res.error) || 'Could not submit guess.', 'error');
        return;
      }
      input.value = '';
      if (res.correct) {
        fb.classList.add('hidden');
        input.blur();
      } else if (res.close) {
        fb.textContent = '\u{1F525} SO CLOSE! Check your spelling!';
        fb.className = 'guess-feedback close';
        fb.classList.remove('hidden');
      } else {
        fb.textContent = 'Not quite — keep guessing!';
        fb.className = 'guess-feedback wrong';
        fb.classList.remove('hidden');
      }
    });
  });

  // ---------- INIT ----------
  buildColorSwatches();
  initDrawCanvas();
  loadDecks();
  loadNetworkInfo();
  loadActiveRooms();

  const params = new URLSearchParams(window.location.search);
  const codeParam = params.get('code');
  if (codeParam) {
    const cleanCode = codeParam.trim().toUpperCase().slice(0, 4);
    $('join-code').value = cleanCode;
    $('tv-join-code').value = cleanCode;
    setTimeout(() => $('join-name').focus(), 100);
  }
})();
