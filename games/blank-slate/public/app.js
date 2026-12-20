(function () {
  const BASE_PATH = window.location.pathname.startsWith('/blank-slate') ? '/blank-slate' : '';
  const socket = io(BASE_PATH || '/');
  // Keep free cloud hosts (e.g. Render) awake while a game tab is actively connected
  setInterval(() => {
    if (socket.connected) fetch('/healthz', { cache: 'no-store' }).catch(() => {});
  }, 4 * 60 * 1000);
  const SESSION_KEY = 'blankSlateLiveSession_v1';

  const appState = {
    role: null, // 'tv' | 'player'
    roomCode: null,
    tvToken: null,
    playerToken: null,
    playerId: null,
    state: null,
    decks: [],
    networkInfo: null,
    qrLoadedForCode: null,
    muted: false,
    hideLockedWord: false,
    selectedMergeKey: null,
    lastRoundKey: null,
    lastTickSecond: null
  };

  // ---------- DOM HELPERS ----------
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
    el.className = `toast ${variant === 'error' ? 'toast-error' : variant === 'gold' ? 'toast-gold' : ''}`;
    el.textContent = msg;
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateY(-6px)';
      el.style.transition = 'opacity 0.2s ease, transform 0.2s ease';
      setTimeout(() => el.remove(), 220);
    }, 3200);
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
    appState.selectedMergeKey = null;
    appState.lastRoundKey = null;
    try {
      sessionStorage.removeItem(SESSION_KEY);
    } catch (_) {}
  }

  function formatFullPhrase(prompt, fillWord) {
    if (!prompt) return '';
    if (prompt.blankPosition === 'before') {
      return `${fillWord} ${prompt.word}`;
    }
    return `${prompt.word} ${fillWord}`;
  }

  function renderCueMarkup(prompt, previewText = '') {
    if (!prompt) return '';
    const filled = previewText.trim().toUpperCase();
    const blankHtml = `<span class="player-blank-slot">${escapeHtml(filled || '______')}</span>`;
    const wordHtml = `<span>${escapeHtml(prompt.word)}</span>`;
    return prompt.blankPosition === 'before'
      ? `${blankHtml} ${wordHtml}`
      : `${wordHtml} ${blankHtml}`;
  }

  function renderTvCueMarkup(prompt) {
    if (!prompt) return '';
    const blankHtml = `<span class="cue-blank-line">BLANK</span>`;
    const wordHtml = `<span>${escapeHtml(prompt.word)}</span>`;
    return prompt.blankPosition === 'before'
      ? `${blankHtml} ${wordHtml}`
      : `${wordHtml} ${blankHtml}`;
  }

  // ---------- API FETCHERS ----------
  if (BASE_PATH) {
    ['landing-hub-back', 'tv-hub-back', 'btn-tv-hub-finish'].forEach((id) => {
      const el = $(id);
      if (el) el.classList.remove('hidden');
    });
  }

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
          const code = btn.dataset.code;
          $('join-code').value = code;
          $('tv-join-code').value = code;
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
          socket.emit('control:updateSettings', { deckId: btn.dataset.deck }, (res) => {
            if (res && !res.ok) showToast(res.error, 'error');
          });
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

  // ---------- RENDERING: TV VIEW ----------
  function renderTv(state) {
    showView('view-tv');
    $('tv-room-code').textContent = state.code;
    $('tv-round-num').textContent = state.roundNumber;
    $('tv-target-score').textContent = `${state.settings.targetScore} PTS`;
    $('tv-sudden-death-badge').classList.toggle('hidden', !state.isSuddenDeath);
    $('btn-tv-end').classList.toggle('hidden', state.phase === 'lobby' || state.phase === 'finished');

    ['tv-lobby', 'tv-writing', 'tv-reveal', 'tv-finished'].forEach((id) => {
      $(id).classList.add('hidden');
    });

    if (state.phase === 'lobby') {
      $('tv-lobby').classList.remove('hidden');
      renderTvLobby(state);
    } else if (state.phase === 'writing') {
      $('tv-writing').classList.remove('hidden');
      renderTvWriting(state);
    } else if (state.phase === 'reveal') {
      $('tv-reveal').classList.remove('hidden');
      renderTvReveal(state);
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
        ? 'Scan the QR code to join — need at least 2 players (3–10 is ideal!)'
        : count === 2
          ? 'Ready to play! (Add more players anytime up to 10)'
          : `${count} players ready — tap Start Game on TV or VIP phone!`;

    const grid = $('tv-lobby-players');
    if (!count) {
      grid.innerHTML = `<div class="empty-lobby-msg">Waiting for players to scan the QR code...</div>`;
    } else {
      grid.innerHTML = state.players
        .map(
          (p) => `
          <div class="lobby-player-tile" style="--player-color: ${escapeHtml(p.color)}">
            <div class="lobby-player-left">
              <span class="avatar-dot" style="background: ${escapeHtml(p.color)}"></span>
              <span class="lobby-player-name">${escapeHtml(p.name)}</span>
              ${p.isVip ? '<span class="vip-pill">&#9733; VIP</span>' : ''}
            </div>
            <button type="button" class="kick-btn" data-kick="${escapeHtml(p.id)}" title="Remove player">&times;</button>
          </div>
        `
        )
        .join('');
      grid.querySelectorAll('.kick-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          socket.emit('control:kickPlayer', { playerId: btn.dataset.kick });
        });
      });
    }

    // Highlight active setting chips
    $('tv-deck-options')
      .querySelectorAll('.chip-btn')
      .forEach((btn) => btn.classList.toggle('active', btn.dataset.deck === state.settings.deckId));
    $('tv-target-options')
      .querySelectorAll('.chip-btn')
      .forEach((btn) =>
        btn.classList.toggle('active', Number(btn.dataset.target) === state.settings.targetScore)
      );
    $('tv-timer-options')
      .querySelectorAll('.chip-btn')
      .forEach((btn) =>
        btn.classList.toggle('active', Number(btn.dataset.timer) === state.settings.timerSeconds)
      );

    const startBtn = $('btn-tv-start');
    startBtn.disabled = count < 2;
    startBtn.textContent =
      count < 2 ? 'Start Game (Need 2+ Players)' : `Start Game (${count} Players)`;
  }

  function renderTvWriting(state) {
    $('tv-cue-card').innerHTML = renderTvCueMarkup(state.prompt);
    $('tv-timer-wrap').classList.toggle('hidden', !state.endsAt);

    const total = state.players.length;
    $('tv-submitted-status').textContent = `${state.submittedCount} of ${total} slates locked in`;

    const slatesGrid = $('tv-writing-slates');
    slatesGrid.innerHTML = state.players
      .map(
        (p) => `
        <div class="player-slate-status ${p.submitted ? 'locked' : ''}" style="--player-color: ${escapeHtml(p.color)}">
          <div class="slate-status-name">
            <span class="avatar-dot" style="background: ${escapeHtml(p.color)}"></span>
            <span>${escapeHtml(p.name)}</span>
          </div>
          <div class="slate-status-state">
            ${p.submitted ? '&#10003; LOCKED IN' : p.connected ? 'Thinking...' : 'Reconnecting...'}
          </div>
        </div>
      `
      )
      .join('');
  }

  function handleMergeClick(groupKey) {
    if (!appState.selectedMergeKey) {
      appState.selectedMergeKey = groupKey;
      renderCurrentState();
      return;
    }
    if (appState.selectedMergeKey === groupKey) {
      appState.selectedMergeKey = null;
      renderCurrentState();
      return;
    }
    const keyA = appState.selectedMergeKey;
    const keyB = groupKey;
    appState.selectedMergeKey = null;
    socket.emit('control:mergeGroups', { keyA, keyB }, (res) => {
      if (res && !res.ok) showToast(res.error, 'error');
    });
  }

  function renderTvReveal(state) {
    const cue = state.prompt;
    $('tv-reveal-cue').textContent =
      cue && cue.blankPosition === 'before' ? `______ ${cue.word}` : `${cue ? cue.word : ''} ______`;

    const mergeHint = $('tv-merge-hint');
    if (appState.selectedMergeKey) {
      mergeHint.textContent = 'Now click a second card to merge them (or click again to cancel)';
      mergeHint.classList.add('active-merge');
    } else {
      mergeHint.textContent = 'Tip: Click two answer cards to merge typos or plurals';
      mergeHint.classList.remove('active-merge');
    }

    const groups = (state.reveal && state.reveal.groups) || [];
    const groupsEl = $('tv-reveal-groups');
    if (!groups.length) {
      groupsEl.innerHTML = `<div class="card center muted">No answers were locked in this round!</div>`;
    } else {
      groupsEl.innerHTML = groups
        .map((g) => {
          const isSelected = appState.selectedMergeKey === g.key;
          const phrasePreview = formatFullPhrase(cue, g.words[0]);
          return `
            <div class="reveal-group-card tier-${g.tier} ${isSelected ? 'merge-selected' : ''}" data-group-key="${escapeHtml(g.key)}">
              <div class="group-top-row">
                <span class="tier-badge">${escapeHtml(g.tierLabel)} &bull; +${g.points}</span>
                ${
                  g.isMerged
                    ? `<button type="button" class="unmerge-btn" data-unmerge="${escapeHtml(g.key)}">Unmerge</button>`
                    : `<span class="muted small">${g.count} ${g.count === 1 ? 'player' : 'players'}</span>`
                }
              </div>
              <div class="group-word-slate">
                <div>${escapeHtml(g.label)}</div>
                <div class="group-phrase-sub">"${escapeHtml(phrasePreview)}"</div>
              </div>
              <div class="group-players-wrap">
                ${g.players
                  .map(
                    (pl) => `
                    <span class="player-chip" style="--player-color: ${escapeHtml(pl.color)}">
                      <span class="avatar-dot" style="background: ${escapeHtml(pl.color)}"></span>
                      ${escapeHtml(pl.name)}
                    </span>
                  `
                  )
                  .join('')}
              </div>
            </div>
          `;
        })
        .join('');

      groupsEl.querySelectorAll('.reveal-group-card').forEach((card) => {
        card.addEventListener('click', () => handleMergeClick(card.dataset.groupKey));
      });
      groupsEl.querySelectorAll('.unmerge-btn').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          appState.selectedMergeKey = null;
          socket.emit('control:unmergeGroup', { groupKey: btn.dataset.unmerge });
        });
      });
    }

    const missed = (state.reveal && state.reveal.missedPlayers) || [];
    const missedEl = $('tv-reveal-missed');
    if (missed.length) {
      missedEl.classList.remove('hidden');
      missedEl.textContent = `No slate submitted (+0): ${missed.map((m) => m.name).join(', ')}`;
    } else {
      missedEl.classList.add('hidden');
    }

    // Live Race-to-Target Sidebar
    const target = state.settings.targetScore;
    $('tv-side-target').textContent = target;
    const lbEl = $('tv-reveal-leaderboard');
    lbEl.innerHTML = state.leaderboard
      .map((p, idx) => {
        const pct = Math.min(100, Math.round((p.score / target) * 100));
        const deltaHtml =
          p.roundPoints > 0
            ? `<span class="delta-pill ${p.roundPoints === 3 ? 'delta-meld' : 'delta-crowd'}">+${p.roundPoints}</span>`
            : '';
        return `
          <div class="race-row">
            <div class="race-row-top">
              <div class="race-player-info">
                <span class="muted small">#${idx + 1}</span>
                <span class="avatar-dot" style="background: ${escapeHtml(p.color)}"></span>
                <span>${escapeHtml(p.name)}</span>
              </div>
              <div class="race-score-wrap">
                ${deltaHtml}
                <span>${p.score}</span>
              </div>
            </div>
            <div class="race-bar-track">
              <div class="race-bar-fill" style="width: ${pct}%; background: ${escapeHtml(p.color)}"></div>
            </div>
          </div>
        `;
      })
      .join('');

    // Dynamic button label if someone is about to clinch!
    const topScore = state.leaderboard.length ? state.leaderboard[0].score : 0;
    const topTied = state.leaderboard.filter((p) => p.score === topScore).length > 1;
    const nextBtn = $('btn-tv-next-round');
    if (topScore >= target && !topTied) {
      nextBtn.textContent = 'Crown the Winner! \u{1F3C6}';
    } else if (topScore >= target && topTied) {
      nextBtn.textContent = 'Start Sudden Death! \u26A1';
    } else {
      nextBtn.textContent = 'Next Round \u2192';
    }
  }

  function renderTvFinished(state) {
    const lb = state.leaderboard;
    const winner = lb[0];
    $('tv-winner-headline').textContent = winner
      ? `${winner.name} Wins with ${winner.score} Points!`
      : 'Game Complete!';

    // Podium order: 2nd | 1st | 3rd
    const podiumOrder = [
      { rank: 2, player: lb[1] },
      { rank: 1, player: lb[0] },
      { rank: 3, player: lb[2] }
    ].filter((slot) => slot.player);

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

    const awardsEl = $('tv-awards-row');
    awardsEl.innerHTML = (state.awards || [])
      .map(
        (a) => `
        <div class="award-card">
          <div class="award-icon">${a.icon}</div>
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
          <span>#${idx + 1} &nbsp;<span class="avatar-dot" style="display:inline-block;vertical-align:middle;background:${escapeHtml(p.color)}"></span>&nbsp; ${escapeHtml(p.name)}</span>
          <span>${p.score} pts <span class="muted small">(${p.stats.mindMelds} melds)</span></span>
        </div>
      `
      )
      .join('');
  }

  // ---------- RENDERING: PLAYER PHONE VIEW ----------
  function renderPlayer(state) {
    showView('view-player');
    const me = state.me;
    if (!me) return;

    $('player-color-dot').style.background = me.color;
    $('player-name-label').textContent = me.name;
    $('player-vip-badge').classList.toggle('hidden', !me.isVip);
    $('player-score-pill').textContent = `${me.score} / ${state.settings.targetScore}`;

    ['player-lobby', 'player-writing', 'player-reveal', 'player-finished'].forEach((id) => {
      $(id).classList.add('hidden');
    });

    if (state.phase === 'lobby') {
      $('player-lobby').classList.remove('hidden');
      renderPlayerLobby(state, me);
    } else if (state.phase === 'writing') {
      $('player-writing').classList.remove('hidden');
      renderPlayerWriting(state, me);
    } else if (state.phase === 'reveal') {
      $('player-reveal').classList.remove('hidden');
      renderPlayerReveal(state, me);
    } else if (state.phase === 'finished') {
      $('player-finished').classList.remove('hidden');
      renderPlayerFinished(state, me);
    }
  }

  function renderPlayerLobby(state, me) {
    $('player-lobby-code').textContent = state.code;
    $('player-lobby-count').textContent = state.players.length;

    const vipBox = $('player-vip-lobby-controls');
    const waitNote = $('player-waiting-note');
    vipBox.classList.toggle('hidden', !me.isVip);
    waitNote.classList.toggle('hidden', me.isVip);

    if (me.isVip) {
      $('player-deck-select').value = state.settings.deckId;
      $('player-target-select').value = String(state.settings.targetScore);
      $('player-timer-select').value = String(state.settings.timerSeconds);
      const startBtn = $('btn-player-start');
      startBtn.disabled = state.players.length < 2;
      startBtn.textContent =
        state.players.length < 2
          ? 'Start Game (Need 2+ Players)'
          : `Start Game (${state.players.length} Players)`;
    }
  }

  function renderPlayerWriting(state, me) {
    $('player-round-num').textContent = state.roundNumber;
    $('player-sudden-badge').classList.toggle('hidden', !state.isSuddenDeath);
    $('player-timer-pill').classList.toggle('hidden', !state.endsAt);
    $('player-vip-writing-controls').classList.toggle('hidden', !me.isVip);

    const roundKey = `${state.roundNumber}:${state.prompt ? state.prompt.id : ''}`;
    const isNewPrompt = appState.lastRoundKey !== roundKey;
    if (isNewPrompt) {
      appState.lastRoundKey = roundKey;
      appState.hideLockedWord = false;
      $('word-input').value = '';
      $('word-error').classList.add('hidden');
    }

    const submitted = Boolean(state.mySubmission);
    $('player-slate-editor').classList.toggle('hidden', submitted);
    $('player-slate-locked').classList.toggle('hidden', !submitted);

    if (!submitted) {
      const currentVal = $('word-input').value;
      $('player-cue-display').innerHTML = renderCueMarkup(state.prompt, currentVal);
      if (isNewPrompt) {
        setTimeout(() => $('word-input').focus(), 60);
      }
    } else {
      const wordEl = $('player-locked-word');
      wordEl.textContent = appState.hideLockedWord ? '••••••' : state.mySubmission.display;
      wordEl.classList.toggle('masked', appState.hideLockedWord);
      $('btn-toggle-peek').textContent = appState.hideLockedWord ? 'Show' : 'Hide';
      $('player-locked-progress').textContent = `${state.submittedCount} of ${state.players.length} players locked in...`;
    }
  }

  function renderPlayerReveal(state, me) {
    const banner = $('player-result-banner');
    banner.className = `result-banner tier-${me.roundTier || 'unique'}`;

    const groups = (state.reveal && state.reveal.groups) || [];
    const myGroup = groups.find((g) => g.players.some((pl) => pl.id === me.id));
    const matchedWith = myGroup
      ? myGroup.players.filter((pl) => pl.id !== me.id).map((pl) => pl.name)
      : [];

    if (me.roundTier === 'meld') {
      banner.innerHTML = `
        <div class="result-banner-pts text-gold">+3 MIND MELD!</div>
        <div>You matched <strong>${escapeHtml(matchedWith.join(', '))}</strong> with <strong>${escapeHtml(myGroup.label)}</strong>!</div>
      `;
    } else if (me.roundTier === 'crowd') {
      banner.innerHTML = `
        <div class="result-banner-pts text-cyan">+1 CROWD MATCH</div>
        <div>Matched ${matchedWith.length} others (${escapeHtml(matchedWith.join(', '))})</div>
      `;
    } else if (me.roundTier === 'missed') {
      banner.innerHTML = `
        <div class="result-banner-pts muted">+0 NO SLATE</div>
        <div class="muted small">You didn't lock in a word before time ran out.</div>
      `;
    } else {
      banner.innerHTML = `
        <div class="result-banner-pts muted">+0 NO MATCH</div>
        <div class="muted small">Nobody else wrote <strong>${escapeHtml(myGroup ? myGroup.label : '')}</strong>.</div>
      `;
    }

    // VIP reveal controls
    const vipBar = $('player-vip-reveal-controls');
    vipBar.classList.toggle('hidden', !me.isVip);
    if (me.isVip) {
      $('player-merge-hint').textContent = appState.selectedMergeKey
        ? 'Tap a second word below to merge them (or tap again to cancel)'
        : 'VIP: Tap two words below to merge typos/plurals';

      const target = state.settings.targetScore;
      const topScore = state.leaderboard.length ? state.leaderboard[0].score : 0;
      const topTied = state.leaderboard.filter((p) => p.score === topScore).length > 1;
      const btn = $('btn-player-next-round');
      if (topScore >= target && !topTied) {
        btn.textContent = 'Show Final Podium \u{1F3C6}';
      } else if (topScore >= target && topTied) {
        btn.textContent = 'Start Sudden Death \u26A1';
      } else {
        btn.textContent = 'Next Round \u2192';
      }
    }

    // All round groups
    const listEl = $('player-reveal-groups');
    listEl.innerHTML = groups
      .map((g) => {
        const selected = me.isVip && appState.selectedMergeKey === g.key;
        return `
          <div class="player-group-row tier-${g.tier} ${selected ? 'merge-selected' : ''}" data-group-key="${escapeHtml(g.key)}">
            <div class="player-group-head">
              <span class="player-group-word">${escapeHtml(g.label)}</span>
              <span>
                <span class="tier-badge">+${g.points}</span>
                ${
                  me.isVip && g.isMerged
                    ? `<button type="button" class="unmerge-btn" data-unmerge="${escapeHtml(g.key)}">Unmerge</button>`
                    : ''
                }
              </span>
            </div>
            <div class="muted small">${g.players.map((pl) => escapeHtml(pl.name)).join(', ')}</div>
          </div>
        `;
      })
      .join('');

    if (me.isVip) {
      listEl.querySelectorAll('.player-group-row').forEach((row) => {
        row.style.cursor = 'pointer';
        row.addEventListener('click', () => handleMergeClick(row.dataset.groupKey));
      });
      listEl.querySelectorAll('.unmerge-btn').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          appState.selectedMergeKey = null;
          socket.emit('control:unmergeGroup', { groupKey: btn.dataset.unmerge });
        });
      });
    }

    $('player-standings-goal').textContent = state.settings.targetScore;
    $('player-reveal-standings').innerHTML = state.leaderboard
      .map(
        (p, idx) => `
        <div class="compact-standing-row ${p.id === me.id ? 'is-me' : ''}">
          <span>#${idx + 1} ${escapeHtml(p.name)}</span>
          <span>${p.score} pts ${p.roundPoints > 0 ? `<small class="${p.roundPoints === 3 ? 'text-gold' : 'text-cyan'}">(+${p.roundPoints})</small>` : ''}</span>
        </div>
      `
      )
      .join('');
  }

  function renderPlayerFinished(state, me) {
    const lb = state.leaderboard;
    const winner = lb[0];
    const myRank = lb.findIndex((p) => p.id === me.id) + 1;

    $('player-winner-title').textContent =
      winner && winner.id === me.id
        ? 'You Won Blank Slate!'
        : winner
          ? `${winner.name} Wins!`
          : 'Game Over!';

    $('player-final-rank').textContent = `You finished #${myRank} with ${me.score} points`;

    $('player-my-stats').innerHTML = `
      <div class="stat-box">
        <div class="stat-val text-gold">${me.stats.mindMelds}</div>
        <div class="stat-lbl">Mind Melds</div>
      </div>
      <div class="stat-box">
        <div class="stat-val text-cyan">${me.stats.crowdMatches}</div>
        <div class="stat-lbl">Crowd</div>
      </div>
      <div class="stat-box">
        <div class="stat-val">${me.stats.uniques}</div>
        <div class="stat-lbl">Unique</div>
      </div>
    `;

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
    if (appState.role === 'tv') {
      renderTv(appState.state);
    } else if (appState.role === 'player') {
      renderPlayer(appState.state);
    }
  }

  // ---------- COUNTDOWN TICK LOOP ----------
  setInterval(() => {
    const state = appState.state;
    if (!state || state.phase !== 'writing' || !state.endsAt) {
      appState.lastTickSecond = null;
      return;
    }
    const remainingMs = Math.max(0, state.endsAt - Date.now());
    const remainingSec = Math.ceil(remainingMs / 1000);
    const totalMs = Math.max(1000, (state.settings.timerSeconds || 45) * 1000);
    const pct = Math.max(0, Math.min(100, (remainingMs / totalMs) * 100));
    const urgent = remainingSec <= 10;

    if (appState.role === 'tv') {
      const fill = $('tv-timer-fill');
      const txt = $('tv-timer-text');
      if (fill) {
        fill.style.width = `${pct}%`;
        fill.classList.toggle('urgent', urgent);
      }
      if (txt) {
        txt.textContent = `${remainingSec}s`;
        txt.classList.toggle('urgent', urgent);
      }
      if (remainingSec > 0 && remainingSec <= 5 && appState.lastTickSecond !== remainingSec) {
        appState.lastTickSecond = remainingSec;
        window.SoundFX.playTick(true);
      }
    } else if (appState.role === 'player') {
      const pill = $('player-timer-pill');
      if (pill) {
        pill.textContent = `${remainingSec}s`;
        pill.classList.toggle('urgent', urgent);
      }
    }
  }, 150);

  // ---------- SOCKET LISTENERS ----------
  socket.on('state:update', (newState) => {
    const prevPhase = appState.state ? appState.state.phase : null;
    appState.state = newState;
    if (prevPhase !== newState.phase) {
      appState.selectedMergeKey = null;
    }
    renderCurrentState();
  });

  socket.on('game:event', (ev) => {
    if (!ev) return;
    const isTv = appState.role === 'tv';
    if (ev.type === 'player_joined') {
      if (isTv) window.SoundFX.playJoin();
      showToast(`${ev.playerName} joined the game!`);
    } else if (ev.type === 'player_locked') {
      if (isTv) window.SoundFX.playLockIn();
    } else if (ev.type === 'round_started') {
      if (isTv) window.SoundFX.playRoundStart();
    } else if (ev.type === 'sudden_death') {
      if (isTv) window.SoundFX.playSuddenDeath();
      showToast('TIED AT THE TOP — SUDDEN DEATH ROUND!', 'gold');
    } else if (ev.type === 'round_revealed') {
      if (isTv) {
        if (ev.hasMeld) window.SoundFX.playRevealMeld();
        else window.SoundFX.playRevealNormal();
      }
    } else if (ev.type === 'game_finished') {
      if (isTv) window.SoundFX.playVictory();
    } else if (ev.type === 'prompt_swapped') {
      showToast('Cue card swapped!');
    }
  });

  socket.on('player:kicked', ({ reason } = {}) => {
    clearSession();
    showView('view-landing');
    showToast(reason || 'Removed from the room.', 'error');
    loadActiveRooms();
  });

  socket.on('connect', () => {
    // Reconnect existing session if present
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
          } else {
            clearSession();
          }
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
            } else {
              clearSession();
            }
          }
        );
      }
    } catch (_) {}
  });

  // ---------- USER EVENT BINDINGS ----------

  // Landing: Join as Player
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

  // Landing: Start New TV Room
  $('btn-tv-create').addEventListener('click', () => {
    window.SoundFX.ensureContext();
    socket.emit('tv:create', {}, (res) => {
      if (!res || !res.ok) {
        showToast('Could not create TV room.', 'error');
        return;
      }
      appState.role = 'tv';
      appState.roomCode = res.code;
      appState.tvToken = res.tvToken;
      appState.state = res.state;
      saveSession();
      renderCurrentState();
    });
  });

  // Landing: Attach TV to Existing Room
  $('tv-join-form').addEventListener('submit', (e) => {
    e.preventDefault();
    window.SoundFX.ensureContext();
    const code = $('tv-join-code').value.trim().toUpperCase();
    if (!code) return;

    socket.emit('tv:join', { code }, (res) => {
      if (!res || !res.ok) {
        showToast((res && res.error) || 'Could not attach TV.', 'error');
        return;
      }
      appState.role = 'tv';
      appState.roomCode = res.code;
      appState.tvToken = res.tvToken;
      appState.state = res.state;
      saveSession();
      renderCurrentState();
    });
  });

  // TV Controls
  $('tv-target-options').querySelectorAll('.chip-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      socket.emit('control:updateSettings', { targetScore: Number(btn.dataset.target) });
    });
  });

  $('tv-timer-options').querySelectorAll('.chip-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      socket.emit('control:updateSettings', { timerSeconds: Number(btn.dataset.timer) });
    });
  });

  $('btn-tv-start').addEventListener('click', () => {
    window.SoundFX.ensureContext();
    socket.emit('control:startGame', (res) => {
      if (res && !res.ok) showToast(res.error, 'error');
    });
  });

  $('btn-tv-swap').addEventListener('click', () => {
    socket.emit('control:skipPrompt', (res) => {
      if (res && !res.ok) showToast(res.error, 'error');
    });
  });

  $('btn-tv-reveal').addEventListener('click', () => {
    socket.emit('control:revealNow', (res) => {
      if (res && !res.ok) showToast(res.error, 'error');
    });
  });

  $('btn-tv-next-round').addEventListener('click', () => {
    socket.emit('control:nextRound', (res) => {
      if (res && !res.ok) showToast(res.error, 'error');
    });
  });

  $('btn-tv-end').addEventListener('click', () => {
    socket.emit('control:finishGame');
  });

  $('btn-tv-play-again').addEventListener('click', () => {
    socket.emit('control:startGame', (res) => {
      if (res && !res.ok) showToast(res.error, 'error');
    });
  });

  $('btn-tv-back-lobby').addEventListener('click', () => {
    socket.emit('control:resetToLobby');
  });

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

  // Player Controls
  $('btn-player-leave').addEventListener('click', () => {
    socket.emit('player:leave', () => {
      clearSession();
      showView('view-landing');
      loadActiveRooms();
    });
  });

  $('player-deck-select').addEventListener('change', (e) => {
    socket.emit('control:updateSettings', { deckId: e.target.value });
  });
  $('player-target-select').addEventListener('change', (e) => {
    socket.emit('control:updateSettings', { targetScore: Number(e.target.value) });
  });
  $('player-timer-select').addEventListener('change', (e) => {
    socket.emit('control:updateSettings', { timerSeconds: Number(e.target.value) });
  });

  $('btn-player-start').addEventListener('click', () => {
    socket.emit('control:startGame', (res) => {
      if (res && !res.ok) showToast(res.error, 'error');
    });
  });

  // Live cue phrase preview as player types
  $('word-input').addEventListener('input', () => {
    $('word-error').classList.add('hidden');
    if (appState.state && appState.state.prompt) {
      $('player-cue-display').innerHTML = renderCueMarkup(
        appState.state.prompt,
        $('word-input').value
      );
    }
  });

  $('word-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const word = $('word-input').value;
    socket.emit('player:submitWord', { word }, (res) => {
      if (!res || !res.ok) {
        const errEl = $('word-error');
        errEl.textContent = (res && res.error) || 'Could not lock in word.';
        errEl.classList.remove('hidden');
        return;
      }
      $('word-error').classList.add('hidden');
      $('word-input').blur();
    });
  });

  $('btn-toggle-peek').addEventListener('click', () => {
    appState.hideLockedWord = !appState.hideLockedWord;
    renderCurrentState();
  });

  $('btn-unlock-word').addEventListener('click', () => {
    const prevWord =
      appState.state && appState.state.mySubmission ? appState.state.mySubmission.display : '';
    socket.emit('player:unlockWord', (res) => {
      if (res && res.ok) {
        $('word-input').value = prevWord;
        setTimeout(() => $('word-input').focus(), 40);
      }
    });
  });

  $('btn-player-swap').addEventListener('click', () => {
    socket.emit('control:skipPrompt');
  });

  $('btn-player-reveal').addEventListener('click', () => {
    socket.emit('control:revealNow');
  });

  $('btn-player-next-round').addEventListener('click', () => {
    socket.emit('control:nextRound', (res) => {
      if (res && !res.ok) showToast(res.error, 'error');
    });
  });

  $('btn-player-play-again').addEventListener('click', () => {
    socket.emit('control:startGame', (res) => {
      if (res && !res.ok) showToast(res.error, 'error');
    });
  });

  $('btn-player-back-lobby').addEventListener('click', () => {
    socket.emit('control:resetToLobby');
  });

  // ---------- INIT ----------
  loadDecks();
  loadNetworkInfo();
  loadActiveRooms();

  // Check for QR code auto-fill (?code=ABCD)
  const params = new URLSearchParams(window.location.search);
  const codeParam = params.get('code');
  if (codeParam) {
    const cleanCode = codeParam.trim().toUpperCase().slice(0, 4);
    $('join-code').value = cleanCode;
    $('tv-join-code').value = cleanCode;
    setTimeout(() => $('join-name').focus(), 100);
  }
})();
