const crypto = require('crypto');
const { getDeckPrompts } = require('../data/prompts');

const MAX_PLAYERS = 10;
const MIN_PLAYERS = 2;
const ROOM_TTL_MS = 4 * 60 * 60 * 1000;

const AVATAR_COLORS = [
  '#22d3ee', // cyan
  '#f472b6', // pink
  '#fbbf24', // amber
  '#34d399', // emerald
  '#a78bfa', // violet
  '#fb7185', // rose
  '#38bdf8', // sky
  '#fb923c', // orange
  '#4ade80', // green
  '#e879f9'  // fuchsia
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
  const cleaned = String(raw || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 18);
  return cleaned;
}

/**
 * Clean a player's submitted word for a Blank Slate prompt.
 * - Trims whitespace and edge punctuation.
 * - If the player accidentally included the prompt word in the right position
 *   (e.g. "snow ball" for "______ BALL"), strips the cue word automatically.
 * - Enforces a single word (no internal spaces).
 */
function cleanSubmission(raw, prompt) {
  let text = String(raw || '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!text) {
    return { error: 'Type a word before locking in.' };
  }

  // Strip surrounding punctuation like quotes, periods, underscores
  text = text.replace(/^[^a-zA-Z0-9]+|[^a-zA-Z0-9]+$/g, '').trim();
  if (!text) {
    return { error: 'Enter a valid word.' };
  }

  // Smartly strip cue word if player accidentally wrote the whole phrase ("snow ball")
  const parts = text.split(' ').filter(Boolean);
  if (parts.length === 2 && prompt && prompt.word) {
    const cueUpper = prompt.word.toUpperCase();
    const firstUpper = parts[0].replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
    const secondUpper = parts[1].replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
    if (prompt.blankPosition === 'before' && secondUpper === cueUpper) {
      text = parts[0].replace(/^[^a-zA-Z0-9]+|[^a-zA-Z0-9]+$/g, '');
    } else if (prompt.blankPosition === 'after' && firstUpper === cueUpper) {
      text = parts[1].replace(/^[^a-zA-Z0-9]+|[^a-zA-Z0-9]+$/g, '');
    }
  }

  if (/\s/.test(text)) {
    return { error: 'One word only! (No spaces — just fill the blank.)' };
  }

  if (text.length > 24) {
    return { error: 'Keep it to 24 characters or fewer.' };
  }

  // Normalized comparison key: uppercase alphanumeric only (so "T-Shirt" and "tshirt" match!)
  const normalized = text.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  if (!normalized) {
    return { error: 'Word must include letters or numbers.' };
  }

  return {
    display: text.toUpperCase(),
    normalized
  };
}

class GameManager {
  constructor({ onTimerExpired } = {}) {
    this.rooms = new Map();
    this.onTimerExpired = typeof onTimerExpired === 'function' ? onTimerExpired : null;
  }

  generateRoomCode() {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      let code = '';
      for (let i = 0; i < 4; i += 1) {
        code += ROOM_CODE_ALPHABET[Math.floor(Math.random() * ROOM_CODE_ALPHABET.length)];
      }
      if (!this.rooms.has(code)) return code;
    }
    throw new Error('Could not generate unique room code.');
  }

  cleanupStaleRooms() {
    const now = Date.now();
    for (const [code, room] of this.rooms.entries()) {
      if (now - room.lastActivityAt > ROOM_TTL_MS) {
        this.clearRoundTimer(room);
        this.rooms.delete(code);
      }
    }
  }

  clearRoundTimer(room) {
    if (room && room.timerHandle) {
      clearTimeout(room.timerHandle);
      room.timerHandle = null;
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
        targetScore: room.settings.targetScore,
        deckId: room.settings.deckId,
        roundNumber: room.roundNumber
      });
    }
    return list;
  }

  createRoom(tvSocketId, options = {}) {
    this.cleanupStaleRooms();
    const code = this.generateRoomCode();
    const deckId = ['classic', 'holiday', 'foodpop', 'all'].includes(options.deckId)
      ? options.deckId
      : 'classic';
    const targetScore = [15, 25, 40].includes(Number(options.targetScore))
      ? Number(options.targetScore)
      : 25;
    const timerSeconds = [0, 30, 45, 60].includes(Number(options.timerSeconds))
      ? Number(options.timerSeconds)
      : 45;

    const room = {
      code,
      tvToken: randomToken(16),
      tvSocketIds: new Set(tvSocketId ? [tvSocketId] : []),
      phase: 'lobby', // 'lobby' | 'writing' | 'reveal' | 'finished'
      settings: {
        deckId,
        targetScore,
        timerSeconds
      },
      players: [],
      vipPlayerId: null,
      deckQueue: shuffle(getDeckPrompts(deckId)),
      usedPromptIds: new Set(),
      roundNumber: 0,
      isSuddenDeath: false,
      round: null, // { prompt, submissions: Map<playerId, {display, normalized, submittedAt}>, mergeAliases: {}, startedAt, endsAt }
      history: [],
      pairMatches: {}, // "idA|idB" -> count of rounds they matched
      timerHandle: null,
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
    if (tvToken && room.tvToken !== tvToken) {
      return { error: 'TV session expired.' };
    }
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

    const dup = room.players.find(
      (p) => p.name.toLowerCase() === name.toLowerCase()
    );
    if (dup) {
      return { error: `"${name}" is already taken in this room.` };
    }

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
        mindMelds: 0,
        crowdMatches: 0,
        uniques: 0,
        roundsPlayed: 0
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
    if (room.round && room.round.submissions) {
      room.round.submissions.delete(playerId);
    }
    this.ensureVip(room);
    this.touch(room);

    // If writing and everyone remaining has now submitted, auto-reveal
    let autoRevealed = false;
    if (room.phase === 'writing' && room.players.length >= MIN_PLAYERS) {
      if (this.allConnectedSubmitted(room)) {
        this.revealRound(room.code);
        autoRevealed = true;
      }
    }

    return { room, removed, autoRevealed };
  }

  handleDisconnect(socketId) {
    const affected = [];
    for (const room of this.rooms.values()) {
      let changed = false;
      if (room.tvSocketIds.has(socketId)) {
        room.tvSocketIds.delete(socketId);
        changed = true;
      }
      for (const player of room.players) {
        if (player.socketId === socketId) {
          player.socketId = null;
          player.connected = false;
          changed = true;
        }
      }
      if (changed) {
        affected.push(room);
      }
    }
    return affected;
  }

  updateSettings(code, updates = {}) {
    const room = this.getRoom(code);
    if (!room) return { error: 'Room not found.' };
    if (room.phase !== 'lobby') {
      return { error: 'Settings can only be changed in the lobby.' };
    }

    if (updates.deckId && ['classic', 'holiday', 'foodpop', 'all'].includes(updates.deckId)) {
      if (room.settings.deckId !== updates.deckId) {
        room.settings.deckId = updates.deckId;
        room.deckQueue = shuffle(getDeckPrompts(updates.deckId));
        room.usedPromptIds.clear();
      }
    }
    if (updates.targetScore !== undefined && [15, 25, 40].includes(Number(updates.targetScore))) {
      room.settings.targetScore = Number(updates.targetScore);
    }
    if (updates.timerSeconds !== undefined && [0, 30, 45, 60].includes(Number(updates.timerSeconds))) {
      room.settings.timerSeconds = Number(updates.timerSeconds);
    }

    this.touch(room);
    return { room };
  }

  drawNextPrompt(room) {
    if (!room.deckQueue.length) {
      const fresh = getDeckPrompts(room.settings.deckId);
      room.deckQueue = shuffle(fresh);
      room.usedPromptIds.clear();
    }
    const prompt = room.deckQueue.pop();
    room.usedPromptIds.add(prompt.id);
    return prompt;
  }

  startGame(code) {
    const room = this.getRoom(code);
    if (!room) return { error: 'Room not found.' };
    if (room.players.length < MIN_PLAYERS) {
      return { error: `Need at least ${MIN_PLAYERS} players to start.` };
    }

    // Reset scores & stats for a fresh game
    room.roundNumber = 0;
    room.isSuddenDeath = false;
    room.history = [];
    room.pairMatches = {};
    for (const p of room.players) {
      p.score = 0;
      p.stats = {
        mindMelds: 0,
        crowdMatches: 0,
        uniques: 0,
        roundsPlayed: 0
      };
    }

    this.beginRound(room);
    return { room };
  }

  beginRound(room) {
    this.clearRoundTimer(room);
    room.roundNumber += 1;
    const prompt = this.drawNextPrompt(room);
    const now = Date.now();
    const timerSec = room.settings.timerSeconds;
    const endsAt = timerSec > 0 ? now + timerSec * 1000 : null;

    room.phase = 'writing';
    room.round = {
      prompt,
      submissions: new Map(),
      mergeAliases: {},
      startedAt: now,
      endsAt
    };

    if (timerSec > 0) {
      room.timerHandle = setTimeout(() => {
        room.timerHandle = null;
        if (room.phase === 'writing') {
          this.revealRound(room.code);
          if (this.onTimerExpired) {
            this.onTimerExpired(room);
          }
        }
      }, timerSec * 1000);
    }

    this.touch(room);
  }

  skipPrompt(code) {
    const room = this.getRoom(code);
    if (!room) return { error: 'Room not found.' };
    if (room.phase !== 'writing') {
      return { error: 'Can only swap the cue card while writing.' };
    }

    this.clearRoundTimer(room);
    const prompt = this.drawNextPrompt(room);
    const now = Date.now();
    const timerSec = room.settings.timerSeconds;
    const endsAt = timerSec > 0 ? now + timerSec * 1000 : null;

    room.round = {
      prompt,
      submissions: new Map(),
      mergeAliases: {},
      startedAt: now,
      endsAt
    };

    if (timerSec > 0) {
      room.timerHandle = setTimeout(() => {
        room.timerHandle = null;
        if (room.phase === 'writing') {
          this.revealRound(room.code);
          if (this.onTimerExpired) {
            this.onTimerExpired(room);
          }
        }
      }, timerSec * 1000);
    }

    this.touch(room);
    return { room };
  }

  allConnectedSubmitted(room) {
    if (!room.round) return false;
    const activePlayers = room.players.filter((p) => p.connected);
    const targetList = activePlayers.length > 0 ? activePlayers : room.players;
    return targetList.every((p) => room.round.submissions.has(p.id));
  }

  submitWord(code, playerId, rawWord) {
    const room = this.getRoom(code);
    if (!room) return { error: 'Room not found.' };
    if (room.phase !== 'writing' || !room.round) {
      return { error: 'Not currently accepting words.' };
    }
    const player = room.players.find((p) => p.id === playerId);
    if (!player) return { error: 'Player not found.' };

    const cleaned = cleanSubmission(rawWord, room.round.prompt);
    if (cleaned.error) return { error: cleaned.error };

    room.round.submissions.set(playerId, {
      display: cleaned.display,
      normalized: cleaned.normalized,
      submittedAt: Date.now()
    });
    this.touch(room);

    let allLockedIn = false;
    if (this.allConnectedSubmitted(room)) {
      this.revealRound(room.code);
      allLockedIn = true;
    }

    return {
      room,
      player,
      submission: room.round.submissions.get(playerId),
      allLockedIn
    };
  }

  unlockWord(code, playerId) {
    const room = this.getRoom(code);
    if (!room) return { error: 'Room not found.' };
    if (room.phase !== 'writing' || !room.round) {
      return { error: 'Slate is already locked.' };
    }
    room.round.submissions.delete(playerId);
    this.touch(room);
    return { room };
  }

  revealRound(code) {
    const room = this.getRoom(code);
    if (!room) return { error: 'Room not found.' };
    if (room.phase !== 'writing' || !room.round) {
      return { error: 'No active writing round to reveal.' };
    }

    this.clearRoundTimer(room);
    room.phase = 'reveal';
    room.round.endsAt = null;
    this.touch(room);
    return { room };
  }

  resolveCanonicalKey(mergeAliases, key) {
    let curr = key;
    const visited = new Set();
    while (mergeAliases[curr] && !visited.has(curr)) {
      visited.add(curr);
      curr = mergeAliases[curr];
    }
    return curr;
  }

  mergeGroups(code, keyA, keyB) {
    const room = this.getRoom(code);
    if (!room) return { error: 'Room not found.' };
    if (room.phase !== 'reveal' || !room.round) {
      return { error: 'Can only merge answers during reveal.' };
    }

    const rootA = this.resolveCanonicalKey(room.round.mergeAliases, String(keyA || '').toUpperCase());
    const rootB = this.resolveCanonicalKey(room.round.mergeAliases, String(keyB || '').toUpperCase());

    if (!rootA || !rootB || rootA === rootB) {
      return { error: 'Select two different word groups to merge.' };
    }

    room.round.mergeAliases[rootB] = rootA;
    this.touch(room);
    return { room };
  }

  unmergeGroup(code, groupKey) {
    const room = this.getRoom(code);
    if (!room) return { error: 'Room not found.' };
    if (room.phase !== 'reveal' || !room.round) {
      return { error: 'Can only unmerge during reveal.' };
    }

    const targetRoot = this.resolveCanonicalKey(
      room.round.mergeAliases,
      String(groupKey || '').toUpperCase()
    );

    const nextAliases = {};
    for (const [src, dst] of Object.entries(room.round.mergeAliases)) {
      const resolvedSrc = this.resolveCanonicalKey(room.round.mergeAliases, src);
      if (resolvedSrc !== targetRoot) {
        nextAliases[src] = dst;
      }
    }
    room.round.mergeAliases = nextAliases;
    this.touch(room);
    return { room };
  }

  computeRoundResults(room) {
    if (!room.round) {
      return { groups: [], missedPlayers: [], playerDeltas: {} };
    }

    const groupMap = new Map();
    const missedPlayers = [];
    const playerDeltas = {};

    for (const p of room.players) {
      playerDeltas[p.id] = { points: 0, tier: 'missed', word: null, groupKey: null };
    }

    for (const p of room.players) {
      const sub = room.round.submissions.get(p.id);
      if (!sub) {
        missedPlayers.push({ id: p.id, name: p.name, color: p.color });
        continue;
      }

      const canonical = this.resolveCanonicalKey(room.round.mergeAliases, sub.normalized);
      if (!groupMap.has(canonical)) {
        groupMap.set(canonical, {
          key: canonical,
          words: new Set(),
          originalKeys: new Set(),
          players: []
        });
      }
      const g = groupMap.get(canonical);
      g.words.add(sub.display);
      g.originalKeys.add(sub.normalized);
      g.players.push({
        id: p.id,
        name: p.name,
        color: p.color,
        word: sub.display
      });
    }

    const groups = [];
    for (const g of groupMap.values()) {
      const count = g.players.length;
      let points = 0;
      let tier = 'unique';
      let label = 'NO MATCH';

      if (count === 2) {
        points = 3;
        tier = 'meld';
        label = 'MIND MELD!';
      } else if (count >= 3) {
        points = 1;
        tier = 'crowd';
        label = 'CROWD MATCH';
      }

      const displayWords = Array.from(g.words);
      const isMerged = g.originalKeys.size > 1;

      for (const pl of g.players) {
        playerDeltas[pl.id] = {
          points,
          tier,
          word: pl.word,
          groupKey: g.key
        };
      }

      groups.push({
        key: g.key,
        label: displayWords.join(' / '),
        words: displayWords,
        isMerged,
        count,
        points,
        tier,
        tierLabel: label,
        players: g.players
      });
    }

    // Sort: Mind Melds (+3) first, then Crowd Matches (+1), then Uniques (0)
    const tierOrder = { meld: 0, crowd: 1, unique: 2 };
    groups.sort((a, b) => {
      if (tierOrder[a.tier] !== tierOrder[b.tier]) {
        return tierOrder[a.tier] - tierOrder[b.tier];
      }
      if (b.count !== a.count) return b.count - a.count;
      return a.label.localeCompare(b.label);
    });

    return { groups, missedPlayers, playerDeltas };
  }

  commitRoundAndAdvance(code) {
    const room = this.getRoom(code);
    if (!room) return { error: 'Room not found.' };
    if (room.phase !== 'reveal' || !room.round) {
      return { error: 'Not currently in reveal phase.' };
    }

    const results = this.computeRoundResults(room);

    // Commit scores and update per-player stats
    for (const p of room.players) {
      const delta = results.playerDeltas[p.id] || { points: 0, tier: 'missed' };
      p.score += delta.points;
      if (delta.tier !== 'missed') {
        p.stats.roundsPlayed += 1;
        if (delta.tier === 'meld') p.stats.mindMelds += 1;
        else if (delta.tier === 'crowd') p.stats.crowdMatches += 1;
        else if (delta.tier === 'unique') p.stats.uniques += 1;
      }
    }

    // Track telepathic pairs (whenever two players land in the same matching group)
    for (const group of results.groups) {
      if (group.count >= 2) {
        const weight = group.count === 2 ? 2 : 1; // Mind Melds count extra for Best Duo
        for (let i = 0; i < group.players.length; i += 1) {
          for (let j = i + 1; j < group.players.length; j += 1) {
            const ids = [group.players[i].id, group.players[j].id].sort();
            const pairKey = `${ids[0]}|${ids[1]}`;
            room.pairMatches[pairKey] = (room.pairMatches[pairKey] || 0) + weight;
          }
        }
      }
    }

    room.history.push({
      roundNumber: room.roundNumber,
      prompt: room.round.prompt,
      groups: results.groups.map((g) => ({
        label: g.label,
        tier: g.tier,
        points: g.points,
        players: g.players.map((pl) => pl.name)
      }))
    });

    // Check win condition
    const maxScore = Math.max(...room.players.map((p) => p.score), 0);
    if (maxScore >= room.settings.targetScore) {
      const leaders = room.players.filter((p) => p.score === maxScore);
      if (leaders.length === 1) {
        room.phase = 'finished';
        room.round = null;
        this.touch(room);
        return { room, finished: true, suddenDeath: false };
      }
      // Tie at the top -> Sudden Death!
      room.isSuddenDeath = true;
      this.beginRound(room);
      return { room, finished: false, suddenDeath: true };
    }

    this.beginRound(room);
    return { room, finished: false, suddenDeath: false };
  }

  finishGameEarly(code) {
    const room = this.getRoom(code);
    if (!room) return { error: 'Room not found.' };
    this.clearRoundTimer(room);

    // If currently on reveal, commit the revealed round first so points aren't lost
    if (room.phase === 'reveal' && room.round) {
      const results = this.computeRoundResults(room);
      for (const p of room.players) {
        const delta = results.playerDeltas[p.id] || { points: 0, tier: 'missed' };
        p.score += delta.points;
        if (delta.tier === 'meld') p.stats.mindMelds += 1;
        else if (delta.tier === 'crowd') p.stats.crowdMatches += 1;
        else if (delta.tier === 'unique') p.stats.uniques += 1;
      }
    }

    room.phase = 'finished';
    room.round = null;
    this.touch(room);
    return { room };
  }

  resetToLobby(code) {
    const room = this.getRoom(code);
    if (!room) return { error: 'Room not found.' };
    this.clearRoundTimer(room);
    room.phase = 'lobby';
    room.round = null;
    room.roundNumber = 0;
    room.isSuddenDeath = false;
    room.history = [];
    room.pairMatches = {};
    for (const p of room.players) {
      p.score = 0;
      p.stats = {
        mindMelds: 0,
        crowdMatches: 0,
        uniques: 0,
        roundsPlayed: 0
      };
    }
    this.touch(room);
    return { room };
  }

  computeAwards(room) {
    if (!room.players.length) return [];
    const awards = [];

    // 1. Telepathy Award (Most +3 Mind Melds)
    const topMeld = [...room.players].sort((a, b) => b.stats.mindMelds - a.stats.mindMelds)[0];
    if (topMeld && topMeld.stats.mindMelds > 0) {
      awards.push({
        icon: '⚡',
        title: 'Mind Reader',
        winner: topMeld.name,
        detail: `${topMeld.stats.mindMelds} exact Mind Meld${topMeld.stats.mindMelds === 1 ? '' : 's'}`
      });
    }

    // 2. Best Duo (Highest pairMatches score)
    let bestPair = null;
    let bestPairScore = 0;
    for (const [pairKey, val] of Object.entries(room.pairMatches)) {
      if (val > bestPairScore) {
        bestPairScore = val;
        bestPair = pairKey;
      }
    }
    if (bestPair && bestPairScore >= 2) {
      const [idA, idB] = bestPair.split('|');
      const pA = room.players.find((p) => p.id === idA);
      const pB = room.players.find((p) => p.id === idB);
      if (pA && pB) {
        awards.push({
          icon: '🤝',
          title: 'Same Wavelength',
          winner: `${pA.name} & ${pB.name}`,
          detail: 'Matched each other the most'
        });
      }
    }

    // 3. Lone Wolf (Most unique answers)
    const topUnique = [...room.players].sort((a, b) => b.stats.uniques - a.stats.uniques)[0];
    if (topUnique && topUnique.stats.uniques > 0) {
      awards.push({
        icon: '🦄',
        title: 'Original Thinker',
        winner: topUnique.name,
        detail: `${topUnique.stats.uniques} totally unique answer${topUnique.stats.uniques === 1 ? '' : 's'}`
      });
    }

    return awards;
  }

  buildBaseState(room) {
    const revealData = room.phase === 'reveal' ? this.computeRoundResults(room) : null;

    const players = room.players.map((p) => {
      const roundDelta = revealData ? revealData.playerDeltas[p.id] : null;
      const submitted = Boolean(room.round && room.round.submissions.has(p.id));
      return {
        id: p.id,
        name: p.name,
        color: p.color,
        isVip: p.id === room.vipPlayerId,
        connected: p.connected,
        baseScore: p.score,
        roundPoints: roundDelta ? roundDelta.points : 0,
        roundTier: roundDelta ? roundDelta.tier : null,
        score: p.score + (roundDelta ? roundDelta.points : 0),
        submitted,
        stats: p.stats
      };
    });

    const leaderboard = [...players].sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (b.stats.mindMelds !== a.stats.mindMelds) return b.stats.mindMelds - a.stats.mindMelds;
      return a.name.localeCompare(b.name);
    });

    return {
      code: room.code,
      phase: room.phase,
      settings: room.settings,
      roundNumber: room.roundNumber,
      isSuddenDeath: room.isSuddenDeath,
      tvConnectedCount: room.tvSocketIds.size,
      players,
      leaderboard,
      prompt: room.round ? room.round.prompt : null,
      endsAt: room.round ? room.round.endsAt : null,
      submittedCount: room.round ? room.round.submissions.size : 0,
      reveal: revealData
        ? {
            groups: revealData.groups,
            missedPlayers: revealData.missedPlayers
          }
        : null,
      awards: room.phase === 'finished' ? this.computeAwards(room) : [],
      recentHistory: room.history.slice(-5).reverse()
    };
  }

  getTvState(room) {
    return {
      role: 'tv',
      ...this.buildBaseState(room)
    };
  }

  getPlayerState(room, playerId) {
    const base = this.buildBaseState(room);
    const me = base.players.find((p) => p.id === playerId) || null;
    const mySubmission =
      room.round && room.round.submissions.has(playerId)
        ? room.round.submissions.get(playerId)
        : null;

    return {
      role: 'player',
      ...base,
      me,
      mySubmission: mySubmission
        ? { display: mySubmission.display, normalized: mySubmission.normalized }
        : null
    };
  }
}

module.exports = {
  GameManager,
  cleanSubmission,
  MAX_PLAYERS,
  MIN_PLAYERS
};
