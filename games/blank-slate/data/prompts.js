// Curated Blank Slate word cues across three themed packs.
// Each prompt renders either as "______ WORD" (blankPosition: 'before')
// or "WORD ______" (blankPosition: 'after').

function buildDeck(pack, prefixWords, suffixWords) {
  const list = [];
  let idx = 1;
  for (const word of prefixWords) {
    list.push({
      id: `${pack}-${String(idx++).padStart(3, '0')}`,
      word: word.toUpperCase(),
      blankPosition: 'before',
      pack
    });
  }
  for (const word of suffixWords) {
    list.push({
      id: `${pack}-${String(idx++).padStart(3, '0')}`,
      word: word.toUpperCase(),
      blankPosition: 'after',
      pack
    });
  }
  return list;
}

const CLASSIC_BEFORE = [
  'BALL', 'HOUSE', 'BOARD', 'CAKE', 'PARTY', 'TIME', 'GAME', 'BOX', 'ROOM', 'WORK',
  'DAY', 'NIGHT', 'LIGHT', 'BOOK', 'CARD', 'CLUB', 'CODE', 'DROP', 'FALL', 'FIRE',
  'FISH', 'GLASS', 'HAND', 'HEAD', 'HEART', 'KEY', 'LAND', 'LINE', 'LOCK', 'MAN',
  'MARK', 'MASTER', 'MILL', 'MIND', 'MOON', 'PACK', 'PAPER', 'PARK', 'PASS', 'PATH',
  'PHONE', 'PICTURE', 'PIT', 'PLACE', 'PLAY', 'POINT', 'POOL', 'POST', 'POT', 'POWER',
  'PRINT', 'RACE', 'RING', 'ROAD', 'ROCK', 'ROLL', 'RUN', 'SAND', 'SCHOOL', 'SCREEN',
  'SEAT', 'SHADE', 'SHELL', 'SHIP', 'SHOE', 'SHOP', 'SHOT', 'SHOW', 'SIDE', 'SIGN',
  'SKIN', 'SLIDE', 'SPACE', 'SPOT', 'SPRING', 'SQUARE', 'STAGE', 'STAMP', 'STAND', 'STAR',
  'STATION', 'STEP', 'STICK', 'STONE', 'STOP', 'STORE', 'STORM', 'STORY', 'STREAM', 'STREET',
  'STRIKE', 'STRING', 'STRIP', 'SUIT', 'TABLE', 'TALE', 'TANK', 'TAPE', 'TEST', 'TICKET',
  'TIDE', 'TOOTH', 'TOP', 'TOUCH', 'TOWER', 'TOWN', 'TRACK', 'TRAIN', 'TRAP', 'TREE',
  'TRIP', 'TRUCK', 'TUBE', 'TURN', 'WALL', 'WATCH', 'WATER', 'WAVE', 'WAY', 'WEAR',
  'WHEEL', 'WIND', 'WING', 'WIRE', 'WOOD', 'WORD', 'WORLD', 'YARD', 'ZONE', 'GUARD',
  'AGENT', 'ALARM', 'ANGEL', 'BAND', 'BANK', 'BAR', 'BASE', 'BATH', 'BEAR', 'BED',
  'BELL', 'BELT', 'BENCH', 'BIRD', 'BIT', 'BLADE', 'BLANKET', 'BLOCK', 'BOAT', 'BOMB'
];

const CLASSIC_AFTER = [
  'SPACE', 'HOT', 'COLD', 'SUPER', 'BLACK', 'WHITE', 'RED', 'BLUE', 'GREEN', 'GOLD',
  'SILVER', 'HIGH', 'LOW', 'BIG', 'LITTLE', 'FAST', 'SLOW', 'HARD', 'SOFT', 'SWEET',
  'SOUR', 'WILD', 'FREE', 'OPEN', 'DOUBLE', 'TRIPLE', 'HALF', 'FULL', 'FIRST', 'LAST',
  'DEAD', 'LIVE', 'MAGIC', 'SECRET', 'LUCKY', 'HAPPY', 'CRAZY', 'BLIND', 'CLEAN', 'DIRTY',
  'DRY', 'WET', 'DEEP', 'FLAT', 'ROUND', 'SHARP', 'SHORT', 'LONG', 'OLD', 'NEW',
  'BAD', 'GOOD', 'DARK', 'BRIGHT', 'HEAVY', 'QUICK', 'QUIET', 'LOUD', 'ROUGH', 'SMOOTH',
  'SUN', 'RAIN', 'AIR', 'SEA', 'SKY', 'EARTH', 'IRON', 'STEEL', 'GOLD', 'STONE',
  'BACK', 'FRONT', 'UP', 'DOWN', 'OUT', 'OVER', 'UNDER', 'CROSS', 'COUNTER', 'SIDE',
  'HEAD', 'HAND', 'FOOT', 'FINGER', 'EYE', 'FACE', 'BRAIN', 'BODY', 'BLOOD', 'BONE',
  'HOME', 'SCHOOL', 'WORK', 'PLAY', 'TIME', 'LIFE', 'LOVE', 'WAR', 'PEACE', 'DREAM',
  'NIGHT', 'DAY', 'SUMMER', 'WINTER', 'SPRING', 'FALL', 'MORNING', 'MIDNIGHT', 'SUNDAY', 'FRIDAY',
  'MASTER', 'POWER', 'MEGA', 'MINI', 'MICRO', 'ULTRA', 'HYPER', 'CYBER', 'TURBO', 'AUTO',
  'KING', 'QUEEN', 'ROYAL', 'CROWN', 'DRAGON', 'SHADOW', 'GHOST', 'SILVER', 'CRYSTAL', 'DIAMOND',
  'STREET', 'ROAD', 'CITY', 'CAMP', 'BEACH', 'ISLAND', 'FOREST', 'MOUNTAIN', 'RIVER', 'OCEAN',
  'FIRE', 'WATER', 'ICE', 'WIND', 'STORM', 'THUNDER', 'LIGHTNING', 'FLASH', 'LASER', 'ROCKET'
];

const HOLIDAY_BEFORE = [
  'TREE', 'BELLS', 'STOCKING', 'CAROL', 'WREATH', 'COOKIE', 'LIGHTS', 'PARTY', 'GIFT', 'WRAP',
  'SWEATER', 'DINNER', 'FEAST', 'SPIRIT', 'MAGIC', 'MIRACLE', 'EVE', 'MORNING', 'CARD', 'LIST',
  'WISH', 'ELF', 'DEER', 'SLEIGH', 'CHIMNEY', 'FIREPLACE', 'ORNAMENT', 'TINSEL', 'STAR', 'ANGEL',
  'SNOW', 'FROST', 'ICE', 'WINTER', 'COCOA', 'CIDER', 'PUNCH', 'PIE', 'FUDGE', 'CANE',
  'NUTCRACKER', 'GARLAND', 'RIBBON', 'BOW', 'VILLAGE', 'MARKET', 'PARADE', 'MOVIE', 'SONG', 'CHEER'
];

const HOLIDAY_AFTER = [
  'SANTA', 'SNOW', 'JINGLE', 'GINGERBREAD', 'CANDY', 'NORTH', 'HOLIDAY', 'CHRISTMAS', 'WINTER', 'FROSTY',
  'MISTLETOE', 'REINDEER', 'SILENT', 'MERRY', 'FESTIVE', 'COZY', 'HOT', 'SUGAR', 'PEPPERMINT', 'CINNAMON',
  'EGGNOG', 'NUTMEG', 'PINE', 'HOLLY', 'IVY', 'SLEIGH', 'POLAR', 'ARCTIC', 'ICICLE', 'BLIZZARD',
  'FIRE', 'CHIMNEY', 'STOCKING', 'GIFT', 'SECRET', 'UGLY', 'WHITE', 'GOLDEN', 'STARLIGHT', 'TWINKLE',
  'YULE', 'CAROL', 'WONDER', 'JOY', 'PEACE', 'NOEL', 'TINSEL', 'FROST', 'CHILLY', 'SLEDDING'
];

const FOODPOP_BEFORE = [
  'BUTTER', 'CHEESE', 'SAUCE', 'CREAM', 'CHIP', 'CHIPS', 'FRIES', 'PIE', 'ROLL', 'BREAD',
  'TOAST', 'SOUP', 'SALAD', 'SANDWICH', 'BURGER', 'TACO', 'PIZZA', 'PASTA', 'NOODLE', 'RICE',
  'BEANS', 'STEAK', 'CHICKEN', 'WINGS', 'CAKE', 'COOKIE', 'DONUT', 'MUFFIN', 'WAFFLE', 'PANCAKE',
  'SYRUP', 'JAM', 'JELLY', 'HONEY', 'JUICE', 'SODA', 'TEA', 'COFFEE', 'SHAKE', 'SMOOTHIE',
  'MOVIE', 'SHOW', 'SONG', 'BAND', 'STAR', 'HERO', 'VILLAIN', 'GAME', 'CHANNEL', 'MEME'
];

const FOODPOP_AFTER = [
  'PIZZA', 'CHOCOLATE', 'COFFEE', 'PEANUT', 'APPLE', 'BANANA', 'CHERRY', 'LEMON', 'LIME', 'ORANGE',
  'STRAWBERRY', 'BLUEBERRY', 'PEACH', 'MANGO', 'COCONUT', 'VANILLA', 'CARAMEL', 'CINNAMON', 'GARLIC', 'ONION',
  'BACON', 'CHEESE', 'BUTTER', 'HONEY', 'MAPLE', 'SPICY', 'CRISPY', 'CRUNCHY', 'CREAMY', 'CHEESY',
  'POP', 'ROCK', 'JAZZ', 'DISCO', 'RETRO', 'CLASSIC', 'ACTION', 'COMEDY', 'HORROR', 'FANTASY',
  'VIDEO', 'BOARD', 'ARCADE', 'PARTY', 'TRIVIA', 'QUIZ', 'PODCAST', 'STREAM', 'VIRAL', 'BLOCKBUSTER'
];

// Deduplicate within each deck by (word + blankPosition)
function dedupe(prompts) {
  const seen = new Set();
  return prompts.filter((p) => {
    const key = `${p.blankPosition}:${p.word}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const DECKS = {
  classic: {
    id: 'classic',
    name: 'Classic Slate',
    description: 'Iconic everyday words with tons of clever double-matches',
    prompts: dedupe(buildDeck('classic', CLASSIC_BEFORE, CLASSIC_AFTER))
  },
  holiday: {
    id: 'holiday',
    name: 'Holiday & Winter',
    description: 'Festive Christmas & cozy winter word cues for family night',
    prompts: dedupe(buildDeck('holiday', HOLIDAY_BEFORE, HOLIDAY_AFTER))
  },
  foodpop: {
    id: 'foodpop',
    name: 'Food & Pop Culture',
    description: 'Tasty snacks, movies, music, and everyday favorites',
    prompts: dedupe(buildDeck('foodpop', FOODPOP_BEFORE, FOODPOP_AFTER))
  }
};

const ALL_PROMPTS = dedupe([
  ...DECKS.classic.prompts,
  ...DECKS.holiday.prompts,
  ...DECKS.foodpop.prompts
]);

function getDeckPrompts(deckId) {
  if (deckId === 'all' || !DECKS[deckId]) {
    return ALL_PROMPTS.slice();
  }
  return DECKS[deckId].prompts.slice();
}

function getDeckSummaries() {
  return [
    {
      id: 'classic',
      name: DECKS.classic.name,
      description: DECKS.classic.description,
      count: DECKS.classic.prompts.length
    },
    {
      id: 'holiday',
      name: DECKS.holiday.name,
      description: DECKS.holiday.description,
      count: DECKS.holiday.prompts.length
    },
    {
      id: 'foodpop',
      name: DECKS.foodpop.name,
      description: DECKS.foodpop.description,
      count: DECKS.foodpop.prompts.length
    },
    {
      id: 'all',
      name: 'All Packs Mixed',
      description: 'Every classic, holiday, and food/pop-culture cue shuffled together',
      count: ALL_PROMPTS.length
    }
  ];
}

module.exports = {
  DECKS,
  ALL_PROMPTS,
  getDeckPrompts,
  getDeckSummaries
};
