const crypto = require('crypto');
const {
  getBoardById,
  createChristmasRandomBoard,
  createRandomBoard,
  validateCustomBoard
} = require('../data/boards');

const MAX_PLAYERS = 10;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateRoomCode(existingCodes) {
  for (let attempt = 0; attempt < 200; attempt++) {
    let code = '';
    for (let i = 0; i < 4; i++) {
      code += CODE_ALPHABET[crypto.randomInt(0, CODE_ALPHABET.length)];
    }
    if (!existingCodes.has(code)) return code;
  }
  return crypto.randomBytes(3).toString('hex').toUpperCase();
}

function generateId() {
  return crypto.randomBytes(8).toString('hex');
}

function hydrateBoard(boardTemplate, enableDailyDoubles = true) {
  const categories = boardTemplate.categories.map((cat, catIdx) => ({
    name: cat.name,
    clues: cat.clues.map((c, clueIdx) => ({
      id: `${catIdx}-${clueIdx}`,
      catIdx,
      clueIdx,
      categoryName: cat.name,
      value: c.value,
      clue: c.clue,
      answer: c.answer,
      answered: false,
      answeredBy: null,
      isDailyDouble: false
    }))
  }));

  if (enableDailyDoubles && categories.length > 0) {
    const candidates = [];
    categories.forEach((cat, catIdx) => {
      cat.clues.forEach((clue, clueIdx) => {
        if (clueIdx >= 1) candidates.push({ catIdx, clueIdx });
      });
    });
    const ddCount = candidates.length >= 18 ? 2 : candidates.length > 0 ? 1 : 0;
    for (let i = 0; i < ddCount && candidates.length > 0; i++) {
      const pick = crypto.randomInt(0, candidates.length);
      const { catIdx, clueIdx } = candidates.splice(pick, 1)[0];
      categories[catIdx].clues[clueIdx].isDailyDouble = true;
    }
  }

  return {
    id: boardTemplate.id,
    title: boardTemplate.title,
    description: boardTemplate.description || '',
    categories
  };
}

class GameManager {
  constructor() {
    this.rooms = new Map();
  }

  createRoom(hostSocketId, options = {}) {
    const code = generateRoomCode(this.rooms);
    const hostToken = generateId();
    const boardId = options.boardId || 'christmas-shuffle';
    const boardTemplate = getBoardById(boardId);
    const settings = {
      autoUnlock: options.autoUnlock !== undefined ? Boolean(options.autoUnlock) : true,
      dailyDoubles: options.dailyDoubles !== undefined ? Boolean(options.dailyDoubles) : true,
      boardId
    };

    const room = {
      code,
      hostSocketId,
      hostToken,
      displaySocketIds: new Set(),
      createdAt: Date.now(),
      phase: 'lobby', // 'lobby' | 'playing' | 'finished'
      settings,
      recentCategories: [],
      recentClues: [],
      isCustomBoard: false,
      boardTemplate,
      board: hydrateBoard(boardTemplate, settings.dailyDoubles),
      players: [], // { id, token, socketId, name, score, connected, joinedAt }
      activeClue: null,
      lastCorrectPlayerId: null
    };

    this.rooms.set(code, room);
    return room;
  }

  getRoom(code) {
    if (!code || typeof code !== 'string') return null;
    return this.rooms.get(code.trim().toUpperCase()) || null;
  }

  listActiveRooms() {
    const list = [];
    for (const room of this.rooms.values()) {
      if (room.phase !== 'finished') {
        list.push({
          code: room.code,
          phase: room.phase,
          playerCount: room.players.length,
          maxPlayers: MAX_PLAYERS,
          displayCount: room.displaySocketIds.size,
          boardTitle: room.board.title,
          createdAt: room.createdAt
        });
      }
    }
    return list.sort((a, b) => b.createdAt - a.createdAt);
  }

  reconnectHost(code, hostToken, newSocketId) {
    const room = this.getRoom(code);
    if (!room) return { error: 'Game room not found.' };
    if (room.hostToken !== hostToken) return { error: 'Invalid host session.' };
    room.hostSocketId = newSocketId;
    return { room };
  }

  joinDisplay(code, socketId) {
    const room = this.getRoom(code);
    if (!room) return { error: 'Room not found. Double-check the 4-letter code.' };
    room.displaySocketIds.add(socketId);
    return { room };
  }

  leaveDisplay(code, socketId) {
    const room = this.getRoom(code);
    if (!room) return null;
    room.displaySocketIds.delete(socketId);
    return room;
  }

  joinPlayer(code, name, socketId) {
    const room = this.getRoom(code);
    if (!room) return { error: 'Room not found. Double-check the 4-letter code.' };
    if (room.phase === 'finished') return { error: 'This game has already ended.' };

    const cleanName = typeof name === 'string' ? name.trim().replace(/\s+/g, ' ') : '';
    if (!cleanName) return { error: 'Please enter your name.' };
    if (cleanName.length > 20) return { error: 'Name must be 20 characters or fewer.' };

    if (room.players.length >= MAX_PLAYERS) {
      return { error: `This game is full (${MAX_PLAYERS}/${MAX_PLAYERS} players).` };
    }

    const nameTaken = room.players.some(
      (p) => p.name.toLowerCase() === cleanName.toLowerCase()
    );
    if (nameTaken) {
      return { error: `"${cleanName}" is already taken. Try another name!` };
    }

    const player = {
      id: generateId(),
      token: generateId(),
      socketId,
      name: cleanName,
      score: 0,
      connected: true,
      joinedAt: Date.now()
    };

    room.players.push(player);
    return { room, player };
  }

  reconnectPlayer(code, playerToken, newSocketId) {
    const room = this.getRoom(code);
    if (!room) return { error: 'Game room not found.' };
    const player = room.players.find((p) => p.token === playerToken);
    if (!player) return { error: 'Player session not found in this room.' };
    player.socketId = newSocketId;
    player.connected = true;
    return { room, player };
  }

  renamePlayer(code, playerId, newName) {
    const room = this.getRoom(code);
    if (!room) return { error: 'Room not found.' };
    if (room.phase !== 'lobby') return { error: 'Names can only be changed before the game starts.' };

    const player = room.players.find((p) => p.id === playerId);
    if (!player) return { error: 'Player not found.' };

    const cleanName = typeof newName === 'string' ? newName.trim().replace(/\s+/g, ' ') : '';
    if (!cleanName) return { error: 'Name cannot be empty.' };
    if (cleanName.length > 20) return { error: 'Name must be 20 characters or fewer.' };

    const nameTaken = room.players.some(
      (p) => p.id !== playerId && p.name.toLowerCase() === cleanName.toLowerCase()
    );
    if (nameTaken) return { error: `"${cleanName}" is already taken.` };

    player.name = cleanName;
    return { room, player };
  }

  removePlayer(code, playerId) {
    const room = this.getRoom(code);
    if (!room) return { error: 'Room not found.' };
    const idx = room.players.findIndex((p) => p.id === playerId);
    if (idx === -1) return { error: 'Player not found.' };

    const [removed] = room.players.splice(idx, 1);

    if (room.activeClue && room.activeClue.buzzedPlayerId === removed.id) {
      room.activeClue.buzzedPlayerId = null;
      if (!room.activeClue.resolved) {
        room.activeClue.buzzState = room.settings.autoUnlock ? 'open' : 'locked';
      }
    }
    if (room.lastCorrectPlayerId === removed.id) {
      room.lastCorrectPlayerId = null;
    }

    return { room, removed };
  }

  handleDisconnect(socketId) {
    const affectedRooms = [];
    for (const room of this.rooms.values()) {
      let changed = false;
      if (room.displaySocketIds.delete(socketId)) {
        changed = true;
      }
      for (const player of room.players) {
        if (player.socketId === socketId) {
          player.connected = false;
          changed = true;
        }
      }
      if (changed) affectedRooms.push(room);
    }
    return affectedRooms;
  }

  updateSettings(code, updates = {}) {
    const room = this.getRoom(code);
    if (!room) return { error: 'Room not found.' };

    if (typeof updates.autoUnlock === 'boolean') {
      room.settings.autoUnlock = updates.autoUnlock;
    }
    if (typeof updates.dailyDoubles === 'boolean' && room.phase === 'lobby') {
      room.settings.dailyDoubles = updates.dailyDoubles;
      room.board = hydrateBoard(room.boardTemplate, room.settings.dailyDoubles);
    }
    if (typeof updates.boardId === 'string' && room.phase === 'lobby') {
      room.settings.boardId = updates.boardId;
      room.isCustomBoard = false;
      room.boardTemplate = getBoardById(updates.boardId, room.recentCategories, room.recentClues);
      room.board = hydrateBoard(room.boardTemplate, room.settings.dailyDoubles);
    }
    return { room };
  }

  shuffleBoard(code) {
    const room = this.getRoom(code);
    if (!room) return { error: 'Room not found.' };
    if (room.phase !== 'lobby') return { error: 'Board can only be shuffled in the lobby.' };

    const currentNames = room.boardTemplate.categories.map((c) => c.name);
    const exclude = [...new Set([...room.recentCategories, ...currentNames])];
    const isHolidayMode =
      !room.settings.boardId || room.settings.boardId.startsWith('christmas');

    room.isCustomBoard = false;
    if (isHolidayMode) {
      room.settings.boardId = 'christmas-shuffle';
      room.boardTemplate = createChristmasRandomBoard(exclude, room.recentClues, 6);
    } else {
      room.settings.boardId = 'random-mix';
      room.boardTemplate = createRandomBoard(exclude, room.recentClues, 6);
    }
    room.board = hydrateBoard(room.boardTemplate, room.settings.dailyDoubles);
    return { room };
  }

  setCustomBoard(code, rawBoard) {
    const room = this.getRoom(code);
    if (!room) return { error: 'Room not found.' };
    if (room.phase !== 'lobby') return { error: 'Can only change the board in the lobby.' };

    const validation = validateCustomBoard(rawBoard);
    if (!validation.valid) return { error: validation.error };

    room.settings.boardId = validation.board.id;
    room.isCustomBoard = true;
    room.boardTemplate = validation.board;
    room.board = hydrateBoard(room.boardTemplate, room.settings.dailyDoubles);
    return { room };
  }

  startGame(code) {
    const room = this.getRoom(code);
    if (!room) return { error: 'Room not found.' };
    if (room.players.length < 1) {
      return { error: 'Wait for at least 1 player to join before starting.' };
    }
    room.phase = 'playing';
    room.activeClue = null;
    room.board = hydrateBoard(room.boardTemplate, room.settings.dailyDoubles);

    const usedNames = room.board.categories.map((c) => c.name);
    room.recentCategories = [...new Set([...room.recentCategories, ...usedNames])].slice(-34);

    const usedClues = room.board.categories.flatMap((cat) => cat.clues.map((c) => c.clue));
    room.recentClues = [...new Set([...room.recentClues, ...usedClues])].slice(-450);

    room.players.forEach((p) => {
      p.score = 0;
    });
    room.lastCorrectPlayerId = room.players[0]?.id || null;
    return { room };
  }

  selectClue(code, catIdx, clueIdx) {
    const room = this.getRoom(code);
    if (!room) return { error: 'Room not found.' };
    if (room.phase !== 'playing') return { error: 'Game is not in progress.' };
    if (room.activeClue) return { error: 'Finish the current clue first.' };

    const category = room.board.categories[catIdx];
    const clue = category?.clues?.[clueIdx];
    if (!clue) return { error: 'Clue not found.' };
    if (clue.answered) return { error: 'That clue has already been played.' };

    if (clue.isDailyDouble && room.players.length > 0) {
      const defaultPlayer =
        room.players.find((p) => p.id === room.lastCorrectPlayerId) || room.players[0];
      room.activeClue = {
        catIdx,
        clueIdx,
        id: clue.id,
        categoryName: clue.categoryName,
        value: clue.value,
        wager: null,
        clue: clue.clue,
        answer: clue.answer,
        isDailyDouble: true,
        dailyDoubleStage: 'wager', // 'wager' -> 'clue'
        buzzedPlayerId: defaultPlayer ? defaultPlayer.id : null,
        buzzState: 'closed',
        lockedOutPlayerIds: [],
        answerRevealed: false, // Controls whether the public Board Display shows the answer
        resolved: false,
        result: null,
        lastMiss: null,
        buzzedAt: null
      };
    } else {
      room.activeClue = {
        catIdx,
        clueIdx,
        id: clue.id,
        categoryName: clue.categoryName,
        value: clue.value,
        wager: null,
        clue: clue.clue,
        answer: clue.answer,
        isDailyDouble: false,
        dailyDoubleStage: null,
        buzzedPlayerId: null,
        buzzState: room.settings.autoUnlock ? 'open' : 'locked',
        lockedOutPlayerIds: [],
        answerRevealed: false, // Host ALWAYS sees answer; this controls Board Display reveal
        resolved: false,
        result: null,
        lastMiss: null,
        buzzedAt: null
      };
    }

    return { room };
  }

  submitDailyDoubleWager(code, playerId, wagerAmount) {
    const room = this.getRoom(code);
    if (!room || !room.activeClue || !room.activeClue.isDailyDouble) {
      return { error: 'No active Daily Double.' };
    }
    const player = room.players.find((p) => p.id === playerId);
    if (!player) return { error: 'Select a valid player for the Daily Double.' };

    const maxWager = Math.max(1000, player.score);
    const parsed = Math.round(Number(wagerAmount));
    if (Number.isNaN(parsed) || parsed < 5 || parsed > maxWager) {
      return { error: `Wager must be between $5 and $${maxWager}.` };
    }

    room.activeClue.buzzedPlayerId = player.id;
    room.activeClue.wager = parsed;
    room.activeClue.dailyDoubleStage = 'clue';
    return { room };
  }

  setBuzzState(code, state) {
    const room = this.getRoom(code);
    if (!room || !room.activeClue) return { error: 'No active clue.' };
    if (room.activeClue.resolved || room.activeClue.isDailyDouble) {
      return { error: 'Buzzers cannot be toggled on this clue.' };
    }
    if (state === 'open') {
      room.activeClue.buzzedPlayerId = null;
      room.activeClue.buzzedAt = null;
      room.activeClue.buzzState = 'open';
    } else if (state === 'locked') {
      room.activeClue.buzzedPlayerId = null;
      room.activeClue.buzzedAt = null;
      room.activeClue.buzzState = 'locked';
    } else {
      return { error: 'Invalid buzz state.' };
    }
    return { room };
  }

  buzzIn(code, playerId) {
    const room = this.getRoom(code);
    if (!room) return { accepted: false, reason: 'Room not found.' };
    if (room.phase !== 'playing' || !room.activeClue) {
      return { accepted: false, reason: 'No active clue.' };
    }

    const clue = room.activeClue;
    if (clue.isDailyDouble || clue.resolved) {
      return { accepted: false, reason: 'Buzzing is disabled for this clue.' };
    }
    if (clue.buzzState !== 'open') {
      return { accepted: false, reason: clue.buzzState === 'buzzed' ? 'Another player buzzed in first.' : 'Buzzers are locked.' };
    }

    const player = room.players.find((p) => p.id === playerId);
    if (!player) return { accepted: false, reason: 'Player not found.' };

    if (clue.lockedOutPlayerIds.includes(player.id)) {
      return { accepted: false, reason: 'You already missed this clue.' };
    }

    clue.buzzState = 'buzzed';
    clue.buzzedPlayerId = player.id;
    clue.buzzedAt = Date.now();
    clue.lastMiss = null;

    return { accepted: true, room, player };
  }

  toggleRevealAnswer(code, reveal) {
    const room = this.getRoom(code);
    if (!room || !room.activeClue) return { error: 'No active clue.' };
    room.activeClue.answerRevealed =
      typeof reveal === 'boolean' ? reveal : !room.activeClue.answerRevealed;
    return { room };
  }

  judgeAnswer(code, isCorrect) {
    const room = this.getRoom(code);
    if (!room || !room.activeClue) return { error: 'No active clue.' };

    const active = room.activeClue;
    if (active.resolved) return { error: 'Clue is already resolved.' };
    if (!active.buzzedPlayerId) return { error: 'No player has buzzed in.' };

    const player = room.players.find((p) => p.id === active.buzzedPlayerId);
    if (!player) return { error: 'Buzzed player not found.' };

    const delta = active.isDailyDouble ? active.wager : active.value;
    const boardClue = room.board.categories[active.catIdx].clues[active.clueIdx];

    if (isCorrect) {
      player.score += delta;
      room.lastCorrectPlayerId = player.id;
      boardClue.answered = true;
      boardClue.answeredBy = player.name;
      active.resolved = true;
      active.result = {
        type: 'correct',
        playerId: player.id,
        playerName: player.name,
        delta
      };
      active.answerRevealed = true;
      active.buzzState = 'closed';
      return { room, outcome: 'correct', player, delta };
    }

    player.score -= delta;

    if (active.isDailyDouble) {
      boardClue.answered = true;
      boardClue.answeredBy = null;
      active.resolved = true;
      active.result = {
        type: 'incorrect_dd',
        playerId: player.id,
        playerName: player.name,
        delta: -delta
      };
      active.answerRevealed = true;
      active.buzzState = 'closed';
      return { room, outcome: 'incorrect_closed', player, delta: -delta };
    }

    if (!active.lockedOutPlayerIds.includes(player.id)) {
      active.lockedOutPlayerIds.push(player.id);
    }
    active.buzzedPlayerId = null;
    active.buzzedAt = null;
    active.lastMiss = {
      playerId: player.id,
      playerName: player.name,
      delta: -delta
    };

    const remainingEligible = room.players.filter(
      (p) => !active.lockedOutPlayerIds.includes(p.id)
    );

    if (remainingEligible.length === 0) {
      boardClue.answered = true;
      boardClue.answeredBy = null;
      active.resolved = true;
      active.result = {
        type: 'all_missed',
        playerId: player.id,
        playerName: player.name,
        delta: -delta
      };
      active.answerRevealed = true;
      active.buzzState = 'closed';
      return { room, outcome: 'incorrect_closed', player, delta: -delta };
    }

    active.buzzState = room.settings.autoUnlock ? 'open' : 'locked';
    return { room, outcome: 'incorrect_reopen', player, delta: -delta };
  }

  skipClue(code) {
    const room = this.getRoom(code);
    if (!room || !room.activeClue) return { error: 'No active clue.' };

    const active = room.activeClue;
    const boardClue = room.board.categories[active.catIdx].clues[active.clueIdx];
    boardClue.answered = true;
    boardClue.answeredBy = null;
    active.resolved = true;
    active.buzzedPlayerId = null;
    active.buzzState = 'closed';
    active.answerRevealed = true;
    active.result = { type: 'skipped' };
    return { room };
  }

  closeClue(code) {
    const room = this.getRoom(code);
    if (!room) return { error: 'Room not found.' };

    if (room.activeClue) {
      room.activeClue = null;
    }

    const allAnswered = room.board.categories.every((cat) =>
      cat.clues.every((c) => c.answered)
    );
    if (allAnswered) {
      room.phase = 'finished';
    }
    return { room, finished: room.phase === 'finished' };
  }

  adjustScore(code, playerId, delta) {
    const room = this.getRoom(code);
    if (!room) return { error: 'Room not found.' };
    const player = room.players.find((p) => p.id === playerId);
    if (!player) return { error: 'Player not found.' };
    const numericDelta = Math.round(Number(delta));
    if (Number.isNaN(numericDelta)) return { error: 'Invalid score adjustment.' };
    player.score += numericDelta;
    return { room, player };
  }

  finishGame(code) {
    const room = this.getRoom(code);
    if (!room) return { error: 'Room not found.' };
    room.activeClue = null;
    room.phase = 'finished';
    return { room };
  }

  resetToLobby(code) {
    const room = this.getRoom(code);
    if (!room) return { error: 'Room not found.' };
    room.phase = 'lobby';
    room.activeClue = null;

    if (!room.isCustomBoard) {
      room.boardTemplate = getBoardById(
        room.settings.boardId,
        room.recentCategories,
        room.recentClues
      );
    }
    room.board = hydrateBoard(room.boardTemplate, room.settings.dailyDoubles);
    room.players.forEach((p) => {
      p.score = 0;
    });
    room.lastCorrectPlayerId = null;
    return { room };
  }

  getPublicPlayers(room) {
    return room.players.map((p) => ({
      id: p.id,
      name: p.name,
      score: p.score,
      connected: p.connected
    }));
  }

  getPublicBoard(room) {
    return {
      id: room.board.id,
      title: room.board.title,
      description: room.board.description,
      categories: room.board.categories.map((cat) => ({
        name: cat.name,
        clues: cat.clues.map((c) => ({
          id: c.id,
          catIdx: c.catIdx,
          clueIdx: c.clueIdx,
          value: c.value,
          answered: c.answered,
          answeredBy: c.answeredBy
        }))
      }))
    };
  }

  /**
   * Host controller state — ALWAYS includes the active clue's answer privately
   * so the host can read & judge without leaking answers on the public Board Display.
   */
  getHostState(room) {
    const players = this.getPublicPlayers(room);
    const buzzedPlayer = room.activeClue?.buzzedPlayerId
      ? players.find((p) => p.id === room.activeClue.buzzedPlayerId) || null
      : null;

    const remainingClues = room.board.categories.reduce(
      (sum, cat) => sum + cat.clues.filter((c) => !c.answered).length,
      0
    );

    return {
      role: 'host',
      code: room.code,
      phase: room.phase,
      maxPlayers: MAX_PLAYERS,
      displayCount: room.displaySocketIds.size,
      settings: room.settings,
      players,
      lastCorrectPlayerId: room.lastCorrectPlayerId,
      remainingClues,
      board: this.getPublicBoard(room),
      activeClue: room.activeClue
        ? {
            ...room.activeClue,
            buzzedPlayerName: buzzedPlayer ? buzzedPlayer.name : null
          }
        : null
    };
  }

  /**
   * Public Board Display state (for the shared phone/tablet/TV).
   * Shows ONLY the board, active question, who buzzed in first, and all players' scores.
   * Never includes the answer until the Host explicitly reveals it or resolves the clue.
   */
  getDisplayState(room) {
    const players = this.getPublicPlayers(room);
    const active = room.activeClue;
    const buzzedPlayer = active?.buzzedPlayerId
      ? players.find((p) => p.id === active.buzzedPlayerId) || null
      : null;

    const remainingClues = room.board.categories.reduce(
      (sum, cat) => sum + cat.clues.filter((c) => !c.answered).length,
      0
    );

    let displayActiveClue = null;
    if (active) {
      const hideClueForWager = active.isDailyDouble && active.dailyDoubleStage === 'wager';
      displayActiveClue = {
        categoryName: active.categoryName,
        value: active.isDailyDouble && active.wager ? active.wager : active.value,
        isDailyDouble: active.isDailyDouble,
        dailyDoubleStage: active.dailyDoubleStage,
        clue: hideClueForWager ? null : active.clue,
        answerRevealed: active.answerRevealed,
        answer: active.answerRevealed ? active.answer : null,
        buzzState: active.buzzState,
        buzzedPlayerId: active.buzzedPlayerId,
        buzzedPlayerName: buzzedPlayer ? buzzedPlayer.name : null,
        resolved: active.resolved,
        result: active.result,
        lastMiss: active.lastMiss
      };
    }

    return {
      role: 'display',
      code: room.code,
      phase: room.phase,
      maxPlayers: MAX_PLAYERS,
      players,
      lastCorrectPlayerId: room.lastCorrectPlayerId,
      remainingClues,
      board: this.getPublicBoard(room),
      activeClue: displayActiveClue
    };
  }

  /**
   * Player state — just the buzzer status and live scores of all players.
   */
  getPlayerState(room, playerId) {
    const players = this.getPublicPlayers(room);
    const me = players.find((p) => p.id === playerId) || null;
    const active = room.activeClue;
    const buzzedPlayer = active?.buzzedPlayerId
      ? players.find((p) => p.id === active.buzzedPlayerId) || null
      : null;

    let playerActiveClue = null;
    if (active) {
      playerActiveClue = {
        categoryName: active.categoryName,
        value: active.isDailyDouble && active.wager ? active.wager : active.value,
        isDailyDouble: active.isDailyDouble,
        dailyDoubleStage: active.dailyDoubleStage,
        buzzState: active.buzzState,
        buzzedPlayerId: active.buzzedPlayerId,
        buzzedPlayerName: buzzedPlayer ? buzzedPlayer.name : null,
        isLockedOut: active.lockedOutPlayerIds.includes(playerId),
        resolved: active.resolved,
        result: active.result,
        lastMiss: active.lastMiss
      };
    }

    return {
      role: 'player',
      code: room.code,
      phase: room.phase,
      maxPlayers: MAX_PLAYERS,
      boardTitle: room.board.title,
      me,
      players,
      lastCorrectPlayerId: room.lastCorrectPlayerId,
      activeClue: playerActiveClue
    };
  }
}

module.exports = {
  GameManager,
  MAX_PLAYERS
};
