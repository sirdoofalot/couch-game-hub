// Curated, super-drawable Pictionary words across 3 packs.
// Each word has { id, word, difficulty: 'easy' | 'medium' | 'wild', pack }.

function makeWords(pack, easy, medium, wild) {
  const list = [];
  let idx = 1;
  const push = (arr, difficulty) => {
    for (const w of arr) {
      list.push({
        id: `${pack}-${String(idx++).padStart(3, '0')}`,
        word: w.toUpperCase(),
        difficulty,
        pack
      });
    }
  };
  push(easy, 'easy');
  push(medium, 'medium');
  push(wild, 'wild');
  return list;
}

const CLASSIC_EASY = [
  'SUN', 'HOUSE', 'CAR', 'TREE', 'PIZZA', 'GUITAR', 'BICYCLE', 'UMBRELLA', 'ROCKET', 'CROWN',
  'BRIDGE', 'CASTLE', 'LIGHTHOUSE', 'ANCHOR', 'BALLOON', 'CAKE', 'CAMERA', 'CANDLE', 'CLOCK', 'CLOUD',
  'COMPASS', 'DIAMOND', 'DRUM', 'ENVELOPE', 'EYEBALL', 'FEATHER', 'FIRE', 'FLAG', 'FLOWER', 'GLASSES',
  'HAMMER', 'HAT', 'HEART', 'ISLAND', 'KEY', 'KITE', 'LADDER', 'LAMP', 'LEAF', 'LIGHTNING',
  'MAGNET', 'MOON', 'MOUNTAIN', 'MUSHROOM', 'PENCIL', 'RAINBOW', 'RING', 'ROBOT', 'SAILBOAT', 'SCISSORS',
  'SHOE', 'SKATEBOARD', 'SMILE', 'SNAIL', 'STAR', 'SUNGLASSES', 'SWORD', 'TENT', 'TOOTHBRUSH', 'TROPHY'
];

const CLASSIC_MEDIUM = [
  'ROLLER COASTER', 'ASTRONAUT', 'VOLCANO', 'SUBMARINE', 'HELICOPTER', 'SCARECROW', 'TREEHOUSE', 'WATERFALL',
  'CAMPFIRE', 'TREASURE CHEST', 'PIRATE SHIP', 'FERRIS WHEEL', 'HOT AIR BALLOON', 'WINDMILL', 'SKYSCRAPER', 'PARACHUTE',
  'TRAMPOLINE', 'BUNK BED', 'BOWLING ALLEY', 'SURFBOARD', 'MICROSCOPE', 'TELESCOPE', 'HOURGLASS', 'TYPEWRITER',
  'VENDING MACHINE', 'WASHING MACHINE', 'TRAFFIC LIGHT', 'FIRE HYDRANT', 'MAILBOX', 'BACKPACK', 'SUITCASE', 'BINOCULARS',
  'BOOMERANG', 'CATAPULT', 'FISHING ROD', 'HAMMOCK', 'IGLOO', 'JETPACK', 'LAWNMOWER', 'MAGIC WAND',
  'MERMAID', 'NINJA', 'PIRATE', 'VAMPIRE', 'WIZARD', 'ZOMBIE', 'GHOST', 'UFO', 'TORNADO', 'ECLIPSE'
];

const CLASSIC_WILD = [
  'BRAIN FREEZE', 'COUCH POTATO', 'TIME MACHINE', 'BLACK HOLE', 'TRAFFIC JAM', 'SLEEPWALKING', 'PHOTO BOMB', 'KARAOKE',
  'STAGE FRIGHT', 'PILLOW FIGHT', 'PAPER AIRPLANE', 'ESCAPE ROOM', 'GRAVITY', 'DAYDREAM', 'DEJA VU', 'CLIFFHANGER',
  'HIGH FIVE', 'THUMB WRESTLING', 'SECRET HANDSHAKE', 'HICCUP', 'SUNBURN', 'BAD HAIR DAY', 'MIDNIGHT SNACK', 'POWER NAP',
  'ROCK PAPER SCISSORS', 'TUG OF WAR', 'HIDE AND SEEK', 'MUSICAL CHAIRS', 'LIMBO', 'HANDSTAND'
];

const HOLIDAY_EASY = [
  'SNOWMAN', 'SANTA', 'CHRISTMAS TREE', 'CANDY CANE', 'STOCKING', 'WREATH', 'BELL', 'GIFT', 'SLEIGH', 'STAR',
  'ANGEL', 'ELF', 'MITTENS', 'SCARF', 'SNOWFLAKE', 'CANDLE', 'COOKIE', 'MILK', 'CHIMNEY', 'FIREPLACE',
  'ORNAMENT', 'RIBBON', 'BOW', 'ICICLE', 'SLED', 'SKATES', 'PENGUIN', 'POLAR BEAR', 'REINDEER', 'HOLLY'
];

const HOLIDAY_MEDIUM = [
  'GINGERBREAD HOUSE', 'NORTH POLE', 'NUTCRACKER', 'SNOW GLOBE', 'HOT COCOA', 'UGLY SWEATER', 'MISTLETOE', 'CAROLERS',
  'SNOWBALL FIGHT', 'ICE SKATING', 'CHESTNUTS', 'EGGNOG', 'TINSEL', 'STRING LIGHTS', 'WRAPPING PAPER', 'WISH LIST',
  'SLEIGH BELLS', 'YULE LOG', 'SNOW ANGEL', 'SKI LIFT', 'CABIN', 'PINECONE', 'ROAST TURKEY', 'PUMPKIN PIE',
  'BLIZZARD', 'FIREWOOD', 'WOOL SOCKS', 'PEPPERMINT', 'SNOW PLOW', 'FROSTED WINDOW'
];

const HOLIDAY_WILD = [
  'SECRET SANTA', 'ELF ON A SHELF', 'NAUGHTY LIST', 'SANTA STUCK IN CHIMNEY', 'REINDEER GAMES', 'SILENT NIGHT',
  'WHITE ELEPHANT', 'HOLIDAY TRAFFIC', 'FRUITCAKE', 'FROZEN TONGUE', 'NEW YEARS EVE', 'COUNTDOWN',
  'MIDNIGHT KISS', 'SNOW DAY', 'WINTER WONDERLAND'
];

const ANIMALS_FOOD_EASY = [
  'CAT', 'DOG', 'ELEPHANT', 'GIRAFFE', 'PENGUIN', 'SHARK', 'OCTOPUS', 'BUTTERFLY', 'TURTLE', 'FROG',
  'BANANA', 'APPLE', 'BURGER', 'TACO', 'DONUT', 'ICE CREAM', 'POPCORN', 'WATERMELON', 'CUPCAKE', 'HOT DOG',
  'PANDA', 'LION', 'MONKEY', 'DUCK', 'OWL', 'WHALE', 'CRAB', 'SPIDER', 'BEE', 'RABBIT'
];

const ANIMALS_FOOD_MEDIUM = [
  'FLAMINGO', 'KANGAROO', 'CHAMELEON', 'PORCUPINE', 'PLATYPUS', 'SEAHORSE', 'JELLYFISH', 'PEACOCK', 'HEDGEHOG', 'RACCOON',
  'PANCAKES', 'SPAGHETTI', 'SUSHI', 'PRETZEL', 'WAFFLE', 'NACHOS', 'PINEAPPLE', 'AVOCADO', 'CHICKEN WINGS', 'MILKSHAKE',
  'SLOTH', 'LLAMA', 'NARWHAL', 'LOBSTER', 'SCORPION', 'PELICAN', 'OTTER', 'WALRUS', 'BAT', 'FOX'
];

const ANIMALS_FOOD_WILD = [
  'BRAIN FREEZE', 'FOOD FIGHT', 'SPICY TACO', 'FLYING PIG', 'PARTY ANIMAL', 'CAT LADY', 'DOG WALKER', 'BEAR HUG',
  'CHICKEN DANCE', 'COOKING SHOW', 'DRIVE THRU', 'PIZZA DELIVERY', 'PICNIC BASKET', 'BIRTHDAY CAKE', 'SUGAR RUSH'
];

function dedupe(words) {
  const seen = new Set();
  return words.filter((item) => {
    if (seen.has(item.word)) return false;
    seen.add(item.word);
    return true;
  });
}

const DECKS = {
  classic: {
    id: 'classic',
    name: 'Classic Draw',
    description: 'Iconic objects, scenes, and hilarious wildcards',
    words: dedupe(makeWords('classic', CLASSIC_EASY, CLASSIC_MEDIUM, CLASSIC_WILD))
  },
  holiday: {
    id: 'holiday',
    name: 'Holiday & Winter',
    description: 'Festive Christmas and winter doodles for family night',
    words: dedupe(makeWords('holiday', HOLIDAY_EASY, HOLIDAY_MEDIUM, HOLIDAY_WILD))
  },
  animalsfood: {
    id: 'animalsfood',
    name: 'Animals & Food',
    description: 'Critters, snacks, and goofy food prompts',
    words: dedupe(makeWords('animalsfood', ANIMALS_FOOD_EASY, ANIMALS_FOOD_MEDIUM, ANIMALS_FOOD_WILD))
  }
};

const ALL_WORDS = dedupe([
  ...DECKS.classic.words,
  ...DECKS.holiday.words,
  ...DECKS.animalsfood.words
]);

function getDeckWords(deckId) {
  if (deckId === 'all' || !DECKS[deckId]) {
    return ALL_WORDS.slice();
  }
  return DECKS[deckId].words.slice();
}

function getDeckSummaries() {
  return [
    {
      id: 'classic',
      name: DECKS.classic.name,
      description: DECKS.classic.description,
      count: DECKS.classic.words.length
    },
    {
      id: 'holiday',
      name: DECKS.holiday.name,
      description: DECKS.holiday.description,
      count: DECKS.holiday.words.length
    },
    {
      id: 'animalsfood',
      name: DECKS.animalsfood.name,
      description: DECKS.animalsfood.description,
      count: DECKS.animalsfood.words.length
    },
    {
      id: 'all',
      name: 'All Packs Mixed',
      description: 'Every classic, holiday, and animals/food word shuffled together',
      count: ALL_WORDS.length
    }
  ];
}

module.exports = {
  DECKS,
  ALL_WORDS,
  getDeckWords,
  getDeckSummaries
};
