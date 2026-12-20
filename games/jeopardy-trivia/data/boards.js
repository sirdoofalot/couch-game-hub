const crypto = require('crypto');
const christmasPack1 = require('./categories/christmas');
const christmasPack2 = require('./categories/christmas2');
const pack1 = require('./categories/pack1');
const pack2 = require('./categories/pack2');
const pack3 = require('./categories/pack3');
const pack4 = require('./categories/pack4');
const pack5 = require('./categories/pack5');

/**
 * Jingle Jeopardy Category Bank:
 * - 20 Christmas categories x 15 clues = 300 Christmas clues (default!)
 * - 48 General categories x 15 clues = 720 General clues
 * - Total: 68 categories, 1,020 unique clues (3 per $200-$1000 tier per topic!)
 */

const CHRISTMAS_CATEGORIES = [...christmasPack1, ...christmasPack2];
const GENERAL_CATEGORIES = [...pack1, ...pack2, ...pack3, ...pack4, ...pack5];
const CATEGORY_BANK = [...CHRISTMAS_CATEGORIES, ...GENERAL_CATEGORIES];
const TIER_VALUES = [200, 400, 600, 800, 1000];

function shuffleArray(items) {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function getCategoryByName(name) {
  return CATEGORY_BANK.find((c) => c.name === name);
}

function dealCategory(category, excludeClueTexts = [], deterministic = false) {
  const excluded = new Set(excludeClueTexts);
  const dealtClues = [];

  for (const val of TIER_VALUES) {
    const pool = category.clues.filter((c) => c.value === val);
    if (pool.length === 0) continue;
    const fresh = pool.filter((c) => !excluded.has(c.clue));
    const candidates = fresh.length > 0 ? fresh : pool;
    const pick = deterministic
      ? candidates[0]
      : candidates[crypto.randomInt(0, candidates.length)];
    dealtClues.push({
      value: pick.value,
      clue: pick.clue,
      answer: pick.answer
    });
  }

  return {
    name: category.name,
    clues: dealtClues
  };
}

function pickCategories(names, excludeClueTexts = [], deterministic = false) {
  return names
    .map((n) => getCategoryByName(n))
    .filter(Boolean)
    .map((cat) => dealCategory(cat, excludeClueTexts, deterministic));
}

function getTotalClueCount(pool = CATEGORY_BANK) {
  return pool.reduce((sum, c) => sum + c.clues.length, 0);
}

function createChristmasRandomBoard(excludeNames = [], excludeClueTexts = [], count = 6) {
  const excludedSet = new Set(excludeNames);
  const fresh = shuffleArray(CHRISTMAS_CATEGORIES.filter((c) => !excludedSet.has(c.name)));
  const fallback = shuffleArray(CHRISTMAS_CATEGORIES.filter((c) => excludedSet.has(c.name)));
  const selected = [...fresh, ...fallback].slice(0, count);

  return {
    id: 'christmas-shuffle',
    title: 'Christmas Shuffle',
    description: `6 freshly shuffled Christmas topics from ${CHRISTMAS_CATEGORIES.length} holiday categories (${getTotalClueCount(CHRISTMAS_CATEGORIES)} clues — 3 sets per topic!).`,
    categories: selected.map((cat) => dealCategory(cat, excludeClueTexts))
  };
}

function createRandomBoard(excludeNames = [], excludeClueTexts = [], count = 6) {
  const excludedSet = new Set(excludeNames);
  const fresh = shuffleArray(CATEGORY_BANK.filter((c) => !excludedSet.has(c.name)));
  const fallback = shuffleArray(CATEGORY_BANK.filter((c) => excludedSet.has(c.name)));
  const selected = [...fresh, ...fallback].slice(0, count);

  return {
    id: 'random-mix',
    title: 'All-Topics Mega Shuffle',
    description: `6 freshly shuffled topics drawn from all ${CATEGORY_BANK.length} categories (${getTotalClueCount().toLocaleString('en-US')} clues total!).`,
    categories: selected.map((cat) => dealCategory(cat, excludeClueTexts))
  };
}

const CHRISTMAS_PRESETS = [
  {
    id: 'christmas-family-classic',
    title: 'Christmas Family Classics',
    description: 'Christmas Movies, Carols, Santa & North Pole, Treats & Feasts, Traditions, and Stories & Specials.',
    categoryNames: [
      'CHRISTMAS MOVIES',
      'CAROLS & HOLIDAY SONGS',
      'SANTA & THE NORTH POLE',
      'CHRISTMAS TREATS & FEASTS',
      'HOLIDAY TRADITIONS',
      'CHRISTMAS STORIES & SPECIALS'
    ]
  },
  {
    id: 'christmas-movies-quotes',
    title: 'Christmas Movies, Lyrics & Quotes',
    description: 'Elf & Home Alone, Finish the Christmas Lyric, Famous Christmas Quotes, Carols, Toy Shop, and Reindeer Games.',
    categoryNames: [
      'ELF & HOME ALONE',
      'FINISH THE CHRISTMAS LYRIC',
      'FAMOUS CHRISTMAS QUOTES',
      'CAROLS & HOLIDAY SONGS',
      'NORTH POLE TOY SHOP',
      'REINDEER GAMES'
    ]
  },
  {
    id: 'christmas-cozy-winter',
    title: 'Cozy Baking, Decor & Snow',
    description: 'Holiday Baking & Candy, Christmas Decor & Trees, Snowmen & Winter Sports, Reindeer & Workshop, Cozy Winter Nature, and Winter Wonderland.',
    categoryNames: [
      'HOLIDAY BAKING & CANDY',
      'CHRISTMAS DECOR & TREES',
      'SNOWMEN & WINTER SPORTS',
      'SANTA\'S REINDEER & WORKSHOP',
      'COZY WINTER NATURE',
      'WINTER WONDERLAND'
    ]
  },
  {
    id: 'christmas-world-winter',
    title: 'Winter & Christmas Around the World',
    description: 'Christmas Around the World, Winter Wonderland, Toy Shop, Reindeer Games, New Year\'s, and Christmas History.',
    categoryNames: [
      'CHRISTMAS AROUND THE WORLD',
      'WINTER WONDERLAND',
      'NORTH POLE TOY SHOP',
      'REINDEER GAMES',
      'NEW YEAR\'S & WINTER HOLIDAYS',
      'BIBLE & CHRISTMAS HISTORY'
    ]
  }
];

const GENERAL_PRESETS = [
  {
    id: 'family-pets-tales',
    title: 'Pets, Desserts & Fairy Tales',
    description: 'Dogs, Cats & Pets, Candy & Desserts, Fairy Tales, TV & Movie Sidekicks, Magic & Circus, and National Parks.',
    categoryNames: [
      'DOGS, CATS & PETS',
      'CANDY & DESSERTS',
      'FAIRY TALES & FABLES',
      'TV & MOVIE SIDEKICKS',
      'MAGIC, ILLUSIONS & CIRCUS',
      'NATIONAL PARKS & NATURE'
    ]
  },
  {
    id: 'classic-night',
    title: 'Game Night Classics (Non-Holiday)',
    description: 'World Geography, Movies, Science, Food, History, and Music.',
    categoryNames: ['WORLD GEOGRAPHY', 'SILVER SCREEN', 'SCIENCE LAB', 'FOOD & DRINK', 'HISTORY MAKERS', 'HIT PARADE']
  },
  {
    id: 'pop-culture-party',
    title: 'Pop Culture & Nostalgia',
    description: 'TV hits, video games, cartoons, superheroes, 90s/2000s nostalgia, and brands.',
    categoryNames: ['BINGE-WORTHY TV', 'VIDEO GAMES', 'CARTOONS & ANIMATION', 'SUPERHEROES & COMICS', '90s & 2000s NOSTALGIA', 'BRANDS & LOGOS']
  },
  {
    id: 'family-fun-night',
    title: 'Family & Comedy Night',
    description: 'Disney & Pixar, Fast Food & Snacks, Comedy & Sitcoms, Board Games, Animals, and Quotes.',
    categoryNames: ['DISNEY & PIXAR', 'FAST FOOD & SNACKS', 'COMEDY & SITCOMS', 'BOARD GAMES & TOYS', 'ANIMAL KINGDOM', 'FAMOUS QUOTES & SAYINGS']
  },
  {
    id: 'science-earth',
    title: 'Science, Space & Dinos',
    description: 'Outer space, dinosaurs, human body, weather & earth, oceans, and tech inventions.',
    categoryNames: ['OUTER SPACE', 'DINOSAURS & ANCIENT EARTH', 'HUMAN BODY', 'WEATHER & EARTH', 'OCEAN & MARINE LIFE', 'TECH & INVENTIONS']
  },
  {
    id: 'history-adventure',
    title: 'History, Capitals & Adventure',
    description: 'American history, explorers, world capitals, world landmarks, famous firsts, and money.',
    categoryNames: ['AMERICAN HISTORY', 'EXPLORERS & ADVENTURE', 'WORLD CAPITALS', 'WORLD LANDMARKS', 'FAMOUS FIRSTS', 'MONEY & BUSINESS']
  },
  {
    id: 'arts-culture',
    title: 'Arts, Music & Stories',
    description: 'Mythology, classic books, masterpieces, music instruments, word play, and holidays.',
    categoryNames: ['MYTHOLOGY', 'CLASSIC BOOKS', 'MASTERPIECES', 'MUSIC INSTRUMENTS', 'WORD PLAY', 'HOLIDAYS & TRADITIONS']
  },
  {
    id: 'sports-grab-bag',
    title: 'Sports, Travel & Quirky',
    description: 'Sports legends, sports rules, Olympics, cars & travel, U.S. states, and quirky facts.',
    categoryNames: ['SPORTS LEGENDS', 'SPORTS RULES & BASICS', 'OLYMPIC GAMES', 'CARS & TRAVEL', 'U.S. STATES & CITIES', 'QUIRKY FACTS']
  }
];

const PRESET_BOARDS = [...CHRISTMAS_PRESETS, ...GENERAL_PRESETS];

function getPresetBoardTemplates(deterministic = false) {
  return PRESET_BOARDS.map((preset) => ({
    id: preset.id,
    title: preset.title,
    description: preset.description,
    categories: pickCategories(preset.categoryNames, [], deterministic)
  }));
}

const BOARDS = getPresetBoardTemplates(true);

function getBoardSummaries() {
  const christmasClues = getTotalClueCount(CHRISTMAS_CATEGORIES);
  const totalClues = getTotalClueCount(CATEGORY_BANK);
  return [
    {
      id: 'christmas-shuffle',
      title: `Christmas Shuffle (${CHRISTMAS_CATEGORIES.length} Holiday Topics / ${christmasClues} Clues)`,
      description: `Deals 6 unseen Christmas topics & fresh clues from ${CHRISTMAS_CATEGORIES.length} holiday categories (${christmasClues} clues) every game!`,
      categories: [`SHUFFLED FROM ${CHRISTMAS_CATEGORIES.length} CHRISTMAS TOPICS`],
      clueCount: 30,
      isRandom: true
    },
    ...CHRISTMAS_PRESETS.map((b) => ({
      id: b.id,
      title: b.title,
      description: b.description,
      categories: b.categoryNames,
      clueCount: 30,
      isRandom: false
    })),
    {
      id: 'random-mix',
      title: `All-Topics Mega Shuffle (${CATEGORY_BANK.length} Topics / ${totalClues.toLocaleString('en-US')} Clues)`,
      description: `Mixes Christmas AND general trivia from all ${CATEGORY_BANK.length} categories (${totalClues.toLocaleString('en-US')} total clues)!`,
      categories: [`SHUFFLED FROM ALL ${CATEGORY_BANK.length} TOPICS`],
      clueCount: 30,
      isRandom: true
    },
    ...GENERAL_PRESETS.map((b) => ({
      id: b.id,
      title: b.title,
      description: b.description,
      categories: b.categoryNames,
      clueCount: 30,
      isRandom: false
    }))
  ];
}

function getBoardById(id, excludeCategoryNames = [], excludeClueTexts = []) {
  if (!id || id === 'christmas-shuffle') {
    return createChristmasRandomBoard(excludeCategoryNames, excludeClueTexts, 6);
  }
  if (id === 'random-mix') {
    return createRandomBoard(excludeCategoryNames, excludeClueTexts, 6);
  }
  const preset = PRESET_BOARDS.find((b) => b.id === id) || PRESET_BOARDS[0];
  return {
    id: preset.id,
    title: preset.title,
    description: preset.description,
    categories: pickCategories(preset.categoryNames, excludeClueTexts)
  };
}

function validateCustomBoard(board) {
  if (!board || typeof board !== 'object') {
    return { valid: false, error: 'Board must be a JSON object.' };
  }
  if (!Array.isArray(board.categories) || board.categories.length < 1 || board.categories.length > 6) {
    return { valid: false, error: 'Board must have between 1 and 6 categories.' };
  }
  const normalizedCategories = [];
  for (let i = 0; i < board.categories.length; i++) {
    const cat = board.categories[i];
    if (!cat || typeof cat.name !== 'string' || !cat.name.trim()) {
      return { valid: false, error: `Category ${i + 1} needs a name.` };
    }
    if (!Array.isArray(cat.clues) || cat.clues.length < 1 || cat.clues.length > 5) {
      return { valid: false, error: `Category "${cat.name}" must have 1 to 5 clues.` };
    }
    const clues = [];
    for (let j = 0; j < cat.clues.length; j++) {
      const c = cat.clues[j];
      const value = Number(c?.value) || (j + 1) * 200;
      const clueText = typeof c?.clue === 'string' ? c.clue.trim() : '';
      const answerText = typeof c?.answer === 'string' ? c.answer.trim() : '';
      if (!clueText || !answerText) {
        return { valid: false, error: `Category "${cat.name}" clue #${j + 1} needs both clue and answer.` };
      }
      clues.push({
        value: Math.max(100, Math.round(value)),
        clue: clueText,
        answer: answerText
      });
    }
    normalizedCategories.push({
      name: cat.name.trim().toUpperCase(),
      clues
    });
  }
  return {
    valid: true,
    board: {
      id: typeof board.id === 'string' && board.id.trim() ? board.id.trim() : 'custom-board',
      title: typeof board.title === 'string' && board.title.trim() ? board.title.trim() : 'Custom Board',
      description: typeof board.description === 'string' ? board.description.trim() : 'Custom trivia board',
      categories: normalizedCategories
    }
  };
}

module.exports = {
  CHRISTMAS_CATEGORIES,
  GENERAL_CATEGORIES,
  CATEGORY_BANK,
  BOARDS,
  dealCategory,
  createChristmasRandomBoard,
  createRandomBoard,
  getBoardSummaries,
  getBoardById,
  getTotalClueCount,
  validateCustomBoard
};
