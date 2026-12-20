const crypto = require('crypto');
const { getDeckWords } = require('../data/words');

const MAX_PLAYERS = 10;
const MIN_PLAYERS = 2;
const ROOM_TTL_MS = 4 * 60 * 60 * 1000;
const CHOOSE_SECONDS = 15;
const TURN_END_SECONDS = 7;

const AVATAR_COLORS = [
  '#22d3ee',
  '#f472b6',
  '#fbbf24',
  '#34d399',
  '#a78bfa',
  '#fb7185',
  '#38bdf8',
  '#fb923c',
  '#4ade80',
  '#e879f9'
];

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function randomToken(bytes = 12) {
  return crypto.randomBytes(bytes).toString('hex');
}

function shuffle(arr) {
  const copy = arr.slice();
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function sanitizeName(raw) {
  return String(raw || '').replace(/\s+/g, ' ').trim().slice(0, 18);
}

function normalizeGuess(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const dp = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = 0; i <= a.length; i += 1) dp[i][0] = i;
  for (let j = 0; j <= b.length; j += 1) dp[0][j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[a.length][b.length];
}

function evaluateGuess(rawGuess, secretWord) {
  const cleanDisplay = String(rawGuess || '').replace(/\s+/g, ' ').trim().slice(0, 40);
  if (!cleanDisplay) return { empty: true };

  const g = normalizeGuess(cleanDisplay);
  const t = normalizeGuess(secretWord);
  if (!g) return { empty: true };

  if (g === t) {
    return { exact: true, close: false, cleanDisplay };
  }
  if (t.length >= 4 && (g + 's' === t || t + 's' === g || g + 'es' === t || t + 'es' === g)) {
    return { exact: true, close: false, cleanDisplay };
  }

  const dist = levenshtein(g, t);
  const close = (t.length >= 4 && dist === 1) || (t.length >= 7 && dist <= 2);
  return { exact: false, close, cleanDisplay };
}

function buildHintMask(word, revealedIndices) {
  const chars = word.split('');
  return chars
    .map((ch, idx) => {
      if (ch === ' ') return '   ';
      if (!/[A-Z0-9]/i.test(ch)) return ch;
      return revealedIndices.has(idx) ? ch : '_';
    })
    .join(' ');
}

class PictionaryGameManager {
  constructor({ onStateChanged } = {}) {
    this.rooms = new Map();
    this.onStateChanged = typeof onStateChanged === 'function' ? onStateChanged : null;
  }

  emitChange(room, cueEvent = null) {
    if (this.onStateChanged) {
      this.onStateChanged(room, cueEvent);
    }
  }

  generateRoomCode() {
    for (let i = 0; i < 200; i += 1) {
      let code = '';
      for (let j = 0; j < 4; j += 1) {
        code += ROOM_CODE_ALPHABET[Math.floor(Math.random() * ROOM_CODE_ALPHABET.length)];
      }
      if (!this.rooms.has(code)) return code;
    }
    throw new Error('Could not generate unique room code.');
  }

  clearTimers(room) {
    if (!room) return;
    if (room.timerHandle) {
      clearTimeout(room.timerHandle);
      room.timerHandle = null;
    }
    if (room.hintHandles && room.hintHandles.length) {
      room.hintHandles.forEach((h) => clearTimeout(h));
      room.hintHandles = [];
    }
  }

  cleanupStaleRooms() {
    const now = Date.now();
    for (const [code, room] of this.rooms.entries()) {
      if (now - room.lastActivityAt > ROOM_TTL_MS) {
        this.clearTimers(room);
        this.rooms.delete(code);
      }
    }
  }

  touch(room) {
    if (room) room.lastActivityAt = Date.now();
  }

  getRoom(code) {
    if (!code) return null;
    return this.rooms.get(String(code).trim().toUpperCase()) || null;
  }

  listActiveRooms() {
    this.cleanupStaleRooms();
    const list = [];
    for (const room of this.rooms.values()) {
      list.push({
        code: room.code,
        phase: room.phase,
        playerCount: room.players.length,
        maxPlayers: MAX_PLAYERS,
        deckId: room.settings.deckId,
        turnNumber: room.turnNumber,
        totalTurns: room.totalTurns
      });
    }
    return list;
  }

  createRoom(tvSocketId, options = {}) {
    this.cleanupStaleRooms();
    const code = this.generateRoomCode();
    const deckId = ['classic', 'holiday', 'animalsfood', 'all'].includes(options.deckId)
      ? options.deckId
      : 'classic';
    const drawSeconds = [45, 60, 75, 90].includes(Number(options.drawSeconds))
      ? Number(options.drawSeconds)
      : 75;
    const roundsPerPlayer = [1, 2, 3].includes(Number(options.roundsPerPlayer))
      ? Number(options.roundsPerPlayer)
      : 2;

    const room = {
      code,
      tvToken: randomToken(16),
      tvSocketIds: new Set(tvSocketId ? [tvSocketId] : []),
      phase: 'lobby', // 'lobby' | 'choosing' | 'drawing' | 'turn_end' | 'finished'
      settings: {
        deckId,
        drawSeconds,
        roundsPerPlayer
      },
      players: [],
      vipPlayerId: null,
      wordQueue: shuffle(getDeckWords(deckId)),
      turnQueue: [],
      turnNumber: 0,
      totalTurns: 0,
      turn: null,
      timerHandle: null,
      hintHandles: [],
      createdAt: Date.now(),
      lastActivityAt: Date.now()
    };

    this.rooms.set(code, room);
    return room;
  }

  joinTv(code, socketId) {
    const room = this.getRoom(code);
    if (!room) return { error: 'Room not found. Check the 4-letter code.' };
    room.tvSocketIds.add(socketId);
    this.touch(room);
    return { room };
  }

  reconnectTv(code, tvToken, socketId) {
    const room = this.getRoom(code);
    if (!room) return { error: 'Room no longer exists.' };
    if (tvToken && room.tvToken !== tvToken) return { error: 'TV session expired.' };
    room.tvSocketIds.add(socketId);
    this.touch(room);
    return { room };
  }

  leaveTv(code, socketId) {
    const room = this.getRoom(code);
    if (!room) return null;
    room.tvSocketIds.delete(socketId);
    return room;
  }

  ensureVip(room) {
    if (!room.players.length) {
      room.vipPlayerId = null;
      return;
    }
    const existing = room.players.find((p) => p.id === room.vipPlayerId);
    if (existing) return;
    const connected = room.players.find((p) => p.connected);
    room.vipPlayerId = (connected || room.players[0]).id;
  }

  joinPlayer(code, rawName, socketId) {
    const room = this.getRoom(code);
    if (!room) return { error: 'Room not found. Double-check the 4-letter code.' };
    if (room.players.length >= MAX_PLAYERS) {
      return { error: `Room is full (max ${MAX_PLAYERS} players).` };
    }
    const name = sanitizeName(rawName);
    if (!name) return { error: 'Please enter your name.' };

    const dup = room.players.find((p) => p.name.toLowerCase() === name.toLowerCase());
    if (dup) return { error: `"${name}" is already in this room.` };

    const usedColors = new Set(room.players.map((p) => p.color));
    const color =
      AVATAR_COLORS.find((c) => !usedColors.has(c)) ||
      AVATAR_COLORS[room.players.length % AVATAR_COLORS.length];

    const player = {
      id: randomToken(8),
      token: randomToken(16),
      name,
      color,
      score: 0,
      stats: {
        wordsGuessed: 0,
        drawingPoints: 0,
        fastestGuessMs: null
      },
      socketId,
      connected: true,
      joinedAt: Date.now()
    };

    room.players.push(player);
    this.ensureVip(room);
    this.touch(room);
    return { room, player };
  }

  reconnectPlayer(code, playerToken, socketId) {
    const room = this.getRoom(code);
    if (!room) return { error: 'Room no longer exists.' };
    const player = room.players.find((p) => p.token === playerToken);
    if (!player) return { error: 'Player session not found.' };
    player.socketId = socketId;
    player.connected = true;
    this.ensureVip(room);
    this.touch(room);
    return { room, player };
  }

  removePlayer(code, playerId) {
    const room = this.getRoom(code);
    if (!room) return { error: 'Room not found.' };
    const idx = room.players.findIndex((p) => p.id === playerId);
    if (idx === -1) return { error: 'Player not found.' };

    const [removed] = room.players.splice(idx, 1);
    room.turnQueue = room.turnQueue.filter((id) => id !== playerId);
    this.ensureVip(room);
    this.touch(room);

    // If the active drawer left mid-turn, end the turn gracefully
    if (
      room.turn &&
      room.turn.drawerId === playerId &&
      (room.phase === 'choosing' || room.phase === 'drawing')
    ) {
      this.endTurn(room, 'drawer_left');
    } else if (room.phase === 'drawing' && this.allGuessersSolved(room)) {
      this.endTurn(room, 'all_guessed');
    }

    return { room, removed };
  }

  handleDisconnect(socketId) {
    const affected = [];
    for (const room of this.rooms.values()) {
      let changed = false;
      if (room.tvSocketIds.has(socketId)) {
        room.tvSocketIds.delete(socketId);
        changed = true;
      }
      for (const p of room.players) {
        if (p.socketId === socketId) {
          p.socketId = null;
          p.connected = false;
          changed = true;
        }
      }
      if (changed) affected.push(room);
    }
    return affected;
  }

  updateSettings(code, updates = {}) {
    const room = this.getRoom(code);
    if (!room) return { error: 'Room not found.' };
    if (room.phase !== 'lobby') {
      return { error: 'Settings can only be changed in the lobby.' };
    }

    if (updates.deckId && ['classic', 'holiday', 'animalsfood', 'all'].includes(updates.deckId)) {
      if (room.settings.deckId !== updates.deckId) {
        room.settings.deckId = updates.deckId;
        room.wordQueue = shuffle(getDeckWords(updates.deckId));
      }
    }
    if (updates.drawSeconds !== undefined && [45, 60, 75, 90].includes(Number(updates.drawSeconds))) {
      room.settings.drawSeconds = Number(updates.drawSeconds);
    }
    if (updates.roundsPerPlayer !== undefined && [1, 2, 3].includes(Number(updates.roundsPerPlayer))) {
      room.settings.roundsPerPlayer = Number(updates.roundsPerPlayer);
    }
    this.touch(room);
    return { room };
  }

  drawChoices(room, count = 3) {
    if (room.wordQueue.length < count) {
      room.wordQueue = shuffle(getDeckWords(room.settings.deckId));
    }

    const picked = [];
    const tiers = ['easy', 'medium', 'wild'];
    for (const tier of tiers) {
      if (picked.length >= count) break;
      const idx = room.wordQueue.findIndex((w) => w.difficulty === tier);
      if (idx !== -1) {
        picked.push(room.wordQueue.splice(idx, 1)[0]);
      }
    }
    while (picked.length < count && room.wordQueue.length > 0) {
      picked.push(room.wordQueue.pop());
    }
    return picked;
  }

  startGame(code) {
    const room = this.getRoom(code);
    if (!room) return { error: 'Room not found.' };
    if (room.players.length < MIN_PLAYERS) {
      return { error: `Need at least ${MIN_PLAYERS} players to start.` };
    }

    this.clearTimers(room);
    room.turnNumber = 0;
    for (const p of room.players) {
      p.score = 0;
      p.stats = {
        wordsGuessed: 0,
        drawingPoints: 0,
        fastestGuessMs: null
      };
    }

    // Build turn queue: everyone draws `roundsPerPlayer` times
    const order = shuffle(room.players.map((p) => p.id));
    room.turnQueue = [];
    for (let r = 0; r < room.settings.roundsPerPlayer; r += 1) {
      room.turnQueue.push(...order);
    }
    room.totalTurns = room.turnQueue.length;

    this.beginNextTurn(room);
    return { room };
  }

  beginNextTurn(room) {
    this.clearTimers(room);

    // Find next valid player in queue
    let drawer = null;
    while (room.turnQueue.length > 0 && !drawer) {
      const nextId = room.turnQueue.shift();
      drawer = room.players.find((p) => p.id === nextId) || null;
    }

    if (!drawer || room.players.length < MIN_PLAYERS) {
      room.phase = 'finished';
      room.turn = null;
      this.touch(room);
      return { finished: true };
    }

    room.turnNumber += 1;
    const choices = this.drawChoices(room, 3);
    const now = Date.now();
    const endsAt = now + CHOOSE_SECONDS * 1000;

    room.phase = 'choosing';
    room.turn = {
      drawerId: drawer.id,
      drawerName: drawer.name,
      drawerColor: drawer.color,
      choices,
      wordObj: null,
      revealedIndices: new Set(),
      strokes: [],
      guesses: [], // feed items: { id, type: 'guess' | 'correct' | 'system', playerName, color, text, points }
      solvedBy: new Map(), // playerId -> { points, elapsedMs }
      drawerPointsEarned: 0,
      startedAt: now,
      endsAt,
      endReason: null
    };

    room.timerHandle = setTimeout(() => {
      room.timerHandle = null;
      if (room.phase === 'choosing' && room.turn && room.turn.choices.length > 0) {
        this.selectWord(room.code, room.turn.drawerId, room.turn.choices[0].id);
        this.emitChange(room, { type: 'drawing_started', drawerName: room.turn.drawerName });
      }
    }, CHOOSE_SECONDS * 1000);
    if (room.timerHandle.unref) room.timerHandle.unref();

    this.touch(room);
    return { finished: false };
  }

  selectWord(code, playerId, wordId) {
    const room = this.getRoom(code);
    if (!room) return { error: 'Room not found.' };
    if (room.phase !== 'choosing' || !room.turn) {
      return { error: 'Not currently choosing a word.' };
    }
    if (room.turn.drawerId !== playerId) {
      return { error: 'Only the current drawer can pick the word.' };
    }

    const chosen =
      room.turn.choices.find((c) => c.id === wordId) || room.turn.choices[0];
    if (!chosen) return { error: 'Invalid word choice.' };

    this.clearTimers(room);
    const now = Date.now();
    const durationMs = room.settings.drawSeconds * 1000;

    room.phase = 'drawing';
    room.turn.wordObj = chosen;
    room.turn.choices = [];
    room.turn.startedAt = now;
    room.turn.endsAt = now + durationMs;

    // Schedule progressive letter hints at 50% and 75% elapsed time
    const letterIndices = [];
    for (let i = 0; i < chosen.word.length; i += 1) {
      if (/[A-Z0-9]/i.test(chosen.word[i])) letterIndices.push(i);
    }
    const shuffledIndices = shuffle(letterIndices);
    const maxHints = Math.min(2, Math.floor(letterIndices.length / 3));

    if (maxHints >= 1) {
      const h1 = setTimeout(() => {
        if (room.phase === 'drawing' && room.turn && room.turn.wordObj === chosen) {
          room.turn.revealedIndices.add(shuffledIndices[0]);
          this.emitChange(room, { type: 'hint_revealed' });
        }
      }, Math.round(durationMs * 0.5));
      if (h1.unref) h1.unref();
      room.hintHandles.push(h1);
    }
    if (maxHints >= 2) {
      const h2 = setTimeout(() => {
        if (room.phase === 'drawing' && room.turn && room.turn.wordObj === chosen) {
          room.turn.revealedIndices.add(shuffledIndices[1]);
          this.emitChange(room, { type: 'hint_revealed' });
        }
      }, Math.round(durationMs * 0.75));
      if (h2.unref) h2.unref();
      room.hintHandles.push(h2);
    }

    room.timerHandle = setTimeout(() => {
      room.timerHandle = null;
      if (room.phase === 'drawing') {
        this.endTurn(room, 'timeout');
        this.emitChange(room, { type: 'turn_ended', reason: 'timeout' });
      }
    }, durationMs);
    if (room.timerHandle.unref) room.timerHandle.unref();

    this.touch(room);
    return { room };
  }

  addStrokeStart(code, playerId, stroke) {
    const room = this.getRoom(code);
    if (!room || room.phase !== 'drawing' || !room.turn) return null;
    if (room.turn.drawerId !== playerId) return null;
    if (room.turn.strokes.length >= 500) return null;

    const cleanStroke = {
      id: String(stroke.id || randomToken(4)),
      color: String(stroke.color || '#0f172a').slice(0, 20),
      width: Math.max(1, Math.min(36, Number(stroke.width) || 6)),
      points: Array.isArray(stroke.points) ? stroke.points.slice(0, 40) : []
    };
    room.turn.strokes.push(cleanStroke);
    this.touch(room);
    return { room, stroke: cleanStroke };
  }

  appendStrokePoints(code, playerId, strokeId, points) {
    const room = this.getRoom(code);
    if (!room || room.phase !== 'drawing' || !room.turn) return null;
    if (room.turn.drawerId !== playerId) return null;
    if (!Array.isArray(points) || !points.length) return null;

    const target = room.turn.strokes.find((s) => s.id === strokeId);
    if (!target) return null;
    const clamped = points.slice(0, 40).map((pt) => [
      Math.max(0, Math.min(1, Number(pt[0]) || 0)),
      Math.max(0, Math.min(1, Number(pt[1]) || 0))
    ]);
    target.points.push(...clamped);
    this.touch(room);
    return { room, strokeId, points: clamped };
  }

  undoStroke(code, playerId) {
    const room = this.getRoom(code);
    if (!room || room.phase !== 'drawing' || !room.turn) return null;
    if (room.turn.drawerId !== playerId) return null;
    if (!room.turn.strokes.length) return null;
    room.turn.strokes.pop();
    this.touch(room);
    return { room };
  }

  clearCanvas(code, playerId) {
    const room = this.getRoom(code);
    if (!room || room.phase !== 'drawing' || !room.turn) return null;
    if (room.turn.drawerId !== playerId) return null;
    room.turn.strokes = [];
    this.touch(room);
    return { room };
  }

  allGuessersSolved(room) {
    if (!room.turn) return false;
    const activeGuessers = room.players.filter(
      (p) => p.id !== room.turn.drawerId && p.connected
    );
    const list =
      activeGuessers.length > 0
        ? activeGuessers
        : room.players.filter((p) => p.id !== room.turn.drawerId);
    if (!list.length) return false;
    return list.every((p) => room.turn.solvedBy.has(p.id));
  }

  submitGuess(code, playerId, rawGuess) {
    const room = this.getRoom(code);
    if (!room) return { error: 'Room not found.' };
    if (room.phase !== 'drawing' || !room.turn || !room.turn.wordObj) {
      return { error: 'Not currently accepting guesses.' };
    }
    if (room.turn.drawerId === playerId) {
      return { error: "You're drawing — no spoilers!" };
    }
    const player = room.players.find((p) => p.id === playerId);
    if (!player) return { error: 'Player not found.' };
    if (room.turn.solvedBy.has(playerId)) {
      return { error: 'You already guessed it!' };
    }

    const evalRes = evaluateGuess(rawGuess, room.turn.wordObj.word);
    if (evalRes.empty) return { error: 'Type a guess first.' };

    this.touch(room);

    if (evalRes.exact) {
      const now = Date.now();
      const totalMs = Math.max(1000, room.settings.drawSeconds * 1000);
      const elapsedMs = Math.max(0, now - room.turn.startedAt);
      const remainingRatio = Math.max(0, Math.min(1, (room.turn.endsAt - now) / totalMs));
      const guesserPoints = Math.round(100 + remainingRatio * 100);

      room.turn.solvedBy.set(playerId, { points: guesserPoints, elapsedMs });
      player.score += guesserPoints;
      player.stats.wordsGuessed += 1;
      if (player.stats.fastestGuessMs === null || elapsedMs < player.stats.fastestGuessMs) {
        player.stats.fastestGuessMs = elapsedMs;
      }

      // Award points to the drawer for each correct guesser
      const drawer = room.players.find((p) => p.id === room.turn.drawerId);
      const drawerPerGuess = 50;
      if (drawer) {
        drawer.score += drawerPerGuess;
        drawer.stats.drawingPoints += drawerPerGuess;
        room.turn.drawerPointsEarned += drawerPerGuess;
      }

      room.turn.guesses.push({
        id: randomToken(4),
        type: 'correct',
        playerName: player.name,
        color: player.color,
        text: `Guessed it!`,
        points: guesserPoints
      });
      if (room.turn.guesses.length > 30) room.turn.guesses.shift();

      let turnEnded = false;
      if (this.allGuessersSolved(room)) {
        // Bonus +25 for drawer if everyone got it!
        if (drawer && room.players.length >= 3) {
          drawer.score += 25;
          drawer.stats.drawingPoints += 25;
          room.turn.drawerPointsEarned += 25;
        }
        this.endTurn(room, 'all_guessed');
        turnEnded = true;
      }

      return {
        room,
        correct: true,
        close: false,
        points: guesserPoints,
        playerName: player.name,
        turnEnded
      };
    }

    // Wrong guess — show in live guess feed (unless super close, still show the typed attempt so the room sees guesses!)
    room.turn.guesses.push({
      id: randomToken(4),
      type: 'guess',
      playerName: player.name,
      color: player.color,
      text: evalRes.cleanDisplay
    });
    if (room.turn.guesses.length > 30) room.turn.guesses.shift();

    return {
      room,
      correct: false,
      close: evalRes.close,
      playerName: player.name,
      turnEnded: false
    };
  }

  endTurn(room, reason = 'manual') {
    this.clearTimers(room);
    if (!room.turn) return;
    room.phase = 'turn_end';
    room.turn.endReason = reason;
    const now = Date.now();
    room.turn.endsAt = now + TURN_END_SECONDS * 1000;
    this.touch(room);

    room.timerHandle = setTimeout(() => {
      room.timerHandle = null;
      if (room.phase === 'turn_end') {
        const res = this.beginNextTurn(room);
        this.emitChange(
          room,
          res.finished ? { type: 'game_finished' } : { type: 'turn_started' }
        );
      }
    }, TURN_END_SECONDS * 1000);
    if (room.timerHandle.unref) room.timerHandle.unref();
  }

  skipTurn(code) {
    const room = this.getRoom(code);
    if (!room) return { error: 'Room not found.' };
    if (room.phase === 'choosing' || room.phase === 'drawing') {
      this.endTurn(room, 'skipped');
      return { room, endedTurn: true };
    }
    if (room.phase === 'turn_end') {
      const res = this.beginNextTurn(room);
      return { room, finished: res.finished, startedNext: !res.finished };
    }
    return { error: 'Cannot skip in current phase.' };
  }

  finishGameEarly(code) {
    const room = this.getRoom(code);
    if (!room) return { error: 'Room not found.' };
    this.clearTimers(room);
    room.phase = 'finished';
    room.turn = null;
    this.touch(room);
    return { room };
  }

  resetToLobby(code) {
    const room = this.getRoom(code);
    if (!room) return { error: 'Room not found.' };
    this.clearTimers(room);
    room.phase = 'lobby';
    room.turn = null;
    room.turnQueue = [];
    room.turnNumber = 0;
    room.totalTurns = 0;
    for (const p of room.players) {
      p.score = 0;
      p.stats = {
        wordsGuessed: 0,
        drawingPoints: 0,
        fastestGuessMs: null
      };
    }
    this.touch(room);
    return { room };
  }

  computeAwards(room) {
    const awards = [];
    if (!room.players.length) return awards;

    const topArtist = [...room.players].sort(
      (a, b) => b.stats.drawingPoints - a.stats.drawingPoints
    )[0];
    if (topArtist && topArtist.stats.drawingPoints > 0) {
      awards.push({
        icon: '🎨',
        title: 'Master Artist',
        winner: topArtist.name,
        detail: `${topArtist.stats.drawingPoints} pts earned while drawing`
      });
    }

    const topGuesser = [...room.players].sort(
      (a, b) => b.stats.wordsGuessed - a.stats.wordsGuessed
    )[0];
    if (topGuesser && topGuesser.stats.wordsGuessed > 0) {
      awards.push({
        icon: '🔍',
        title: 'Sharpest Eye',
        winner: topGuesser.name,
        detail: `Guessed ${topGuesser.stats.wordsGuessed} drawing${topGuesser.stats.wordsGuessed === 1 ? '' : 's'}`
      });
    }

    const fastest = room.players
      .filter((p) => p.stats.fastestGuessMs !== null)
      .sort((a, b) => a.stats.fastestGuessMs - b.stats.fastestGuessMs)[0];
    if (fastest) {
      awards.push({
        icon: '⚡',
        title: 'Lightning Guess',
        winner: fastest.name,
        detail: `Solved in ${(fastest.stats.fastestGuessMs / 1000).toFixed(1)}s`
      });
    }

    return awards;
  }

  buildBaseState(room, { includeSecretWord = false, includeChoices = false } = {}) {
    const players = room.players.map((p) => ({
      id: p.id,
      name: p.name,
      color: p.color,
      isVip: p.id === room.vipPlayerId,
      connected: p.connected,
      score: p.score,
      stats: p.stats,
      isDrawing: Boolean(room.turn && room.turn.drawerId === p.id),
      hasGuessed: Boolean(room.turn && room.turn.solvedBy.has(p.id)),
      turnPoints: room.turn
        ? room.turn.drawerId === p.id
          ? room.turn.drawerPointsEarned
          : room.turn.solvedBy.has(p.id)
            ? room.turn.solvedBy.get(p.id).points
            : 0
        : 0
    }));

    const leaderboard = [...players].sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.name.localeCompare(b.name);
    });

    const turn = room.turn
      ? {
          drawerId: room.turn.drawerId,
          drawerName: room.turn.drawerName,
          drawerColor: room.turn.drawerColor,
          endsAt: room.turn.endsAt,
          endReason: room.turn.endReason,
          hintMask: room.turn.wordObj
            ? buildHintMask(room.turn.wordObj.word, room.turn.revealedIndices)
            : null,
          wordLength: room.turn.wordObj
            ? room.turn.wordObj.word.replace(/\s+/g, '').length
            : 0,
          difficulty: room.turn.wordObj ? room.turn.wordObj.difficulty : null,
          secretWord:
            includeSecretWord || room.phase === 'turn_end'
              ? room.turn.wordObj
                ? room.turn.wordObj.word
                : null
              : null,
          choices: includeChoices ? room.turn.choices : null,
          strokes: room.turn.strokes,
          guesses: room.turn.guesses,
          solvedCount: room.turn.solvedBy.size,
          drawerPointsEarned: room.turn.drawerPointsEarned
        }
      : null;

    return {
      code: room.code,
      phase: room.phase,
      settings: room.settings,
      turnNumber: room.turnNumber,
      totalTurns: room.totalTurns,
      players,
      leaderboard,
      turn,
      awards: room.phase === 'finished' ? this.computeAwards(room) : []
    };
  }

  getTvState(room) {
    return {
      role: 'tv',
      ...this.buildBaseState(room, { includeSecretWord: false, includeChoices: false })
    };
  }

  getPlayerState(room, playerId) {
    const isDrawer = Boolean(room.turn && room.turn.drawerId === playerId);
    const base = this.buildBaseState(room, {
      includeSecretWord: isDrawer,
      includeChoices: isDrawer && room.phase === 'choosing'
    });
    const me = base.players.find((p) => p.id === playerId) || null;
    return {
      role: 'player',
      ...base,
      me
    };
  }
}

module.exports = {
  PictionaryGameManager,
  evaluateGuess,
  MAX_PLAYERS,
  MIN_PLAYERS
};
