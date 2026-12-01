// Hashes, MACs, password hashing, encryption, keys, certificates, tokens and passwords.
// Everything random comes from crypto.getRandomValues, without modulo bias.
// Options can come from a stranger's link, so every costly parameter has a hard ceiling.
import { t, msg } from '../core/i18n.js';
import { ToolError, makeFile, utf8, toText, formatBytes } from '../core/values.js';
import { base32Encode, base32Decode, hexToBytes } from './encode.js';

// Common English words for passphrases and the strength estimate.
export const WORDS = [
  'able acid acorn acre actor adapt adept admit adobe adult after again agent agile aglow agree ahead aim air aisle alarm album alert alike alive alley',
  'allow alloy almond aloft alone alpha amber ample amuse anchor angel angle ankle annex answer antler anvil apart apple apron arbor arch arena argue',
  'arise armor aroma arrow artist ash aside aspen asset atlas atom attic audio audit aunt autumn avenue avoid awake award aware awning axis baby bacon',
  'badge badger bagel baker balance bald ball ballad balm bamboo banana band banjo bank banner barber barge bark barley barn barrel basil basin basket',
  'bass batch bath baton beach beacon bead beak beam bean bear beard beast beat beaver become bed beech beef beet begin behind being bell belong below',
  'belt bench berry best better beyond bike bind birch bird bison bitter black blade blame blank blanket blast blaze bleak blend bless blimp blink bliss',
  'block bloom blossom blot blouse blow blue bluff blunt blur blush board boast boat bobcat body boil bold bolt bonus book boost booth border borrow boss',
  'botany both bottle bottom boulder bounce bound bounty bow bowl box boxer boy brace braid brain brake branch brand brass brave bread break breeze brew',
  'brick bride bridge brief bright brim bring brink brisk broad broil broker bronze brook broom brother brown brush bubble bucket buckle bud buddy budget',
  'buffalo bugle build bulb bulk bull bumpy bunch bundle bunny buoy burlap burrow burst bus bush busy butter button buyer buzz cabin cable cactus cadet',
  'cage cake calf call calm camel camera camp canal canary candle candy cane canoe canopy canvas canyon cape capital captain car carbon card care cargo',
  'carol carpet carrot carry cart carve case cash cask castle casual catch cattle cause cave cedar ceiling celery cell cellar cello cement census cereal',
  'chain chair chalk champ chance change chant chaos chapel chapter charge charm chart chase cheap check cheek cheer chef cherry chess chest chew chick',
  'chief child chili chill chime chin chip chisel choice choir choose chop chord chorus chrome chunk churn cider cinder cinema circle circus citrus city',
  'civic civil claim clam clamp clan clap clash clasp class claw clay clean clear clerk clever click client cliff climb clinic clip cloak clock close',
  'cloth cloud clove clover clown club clue clump coach coal coast coat cobalt cocoa coconut code coffee coil coin cold collar colony color colt column',
  'comb comet comfort comic comma common compass concert cone coral cord core cork corn corner cosmic cost cotton couch cougar count country couple course',
  'court cousin cove cover cow coyote cozy crab crack cradle craft crag crane crank crash crate crater crawl crayon cream create credit creek crest crew',
  'crib cricket crisp critic crop cross crouch crow crowd crown cruise crumb crunch crush crust crystal cub cube cuddle cuff culture cup cupboard curb',
  'cure curious curl current curry curtain curve cushion custom cute cycle cymbal cypress dad daily dairy daisy dale damp dance dandy dare dark dart dash',
  'data date dawn day deal dean dear debate debut decade decal decay deck decor decoy deed deem deep deer defend define degree delay delight deliver delta',
  'demand denim dense dent dentist depart depend deposit depth deputy derby desert design desk detail detect device devote dew dial diamond diary dice',
  'diesel diet differ digit dignity dill dime dinner dinosaur dip direct dirt disc dish display distant ditch dive divide dizzy dock doctor document dodge',
  'doe dog doll dolphin domain dome donate donkey donor door dose dot double dough dove down dozen draft dragon drain drama drape draw dream dress drift',
  'drill drink drip drive drizzle drone drop drum dry duck duet duke dune dusk dust duty dwarf dwell dynamo eager eagle early earn earth ease easel east',
  'easy eat ebony echo eclipse edge edit educate eel effort egg eight either elbow elder elect elegant element elephant elevator elite elk elm else ember',
  'emblem embrace emerge emotion employ empty enable enact end endless endorse energy enforce engage engine enhance enjoy enlist enough enrich enroll',
  'ensure enter entire entry envelope envoy epic episode equal equip era erase erode errand error erupt escape essay essence estate eternal ethics evening',
  'event ever every evidence evoke evolve exact example excess excite exclude excuse execute exercise exhale exhibit exile exist exit exotic expand expect',
  'expert explain expose express extend extra eye fable fabric face facet fact factor fade faint fair faith falcon fall false fame family famous fan fancy',
  'fantasy farm fashion fast father favorite feast feather feature fee feed feel fellow felt female fence fern ferry fetch fever few fiber fiction fiddle',
  'field fierce fifteen fig figure file fill film filter final finch find fine finger finish fir fire firm first fiscal fish fist fit five fix flag flake',
  'flame flank flap flare flash flask flat flavor flax flee fleet flesh flicker flight flint flip float flock flood floor flora floss flour flow flower',
  'fluid fluke flute flux fly foam focus fog foil fold foliage folk follow fond font food foot force forest forge forget fork fortune forum forward fossil',
  'foster found fountain four fox fraction fragile frame freckle free freeze freight fresh friend fringe frog front frost frown frozen fruit fudge fuel',
  'full fumble fun fund funny fur furnace fuse future gadget gain galaxy gale gallery gallon gallop game gamma gap garage garden garlic garment gas gasp',
  'gate gather gauge gaze gazelle gear gecko gem gender gene general genius genre gentle genuine geode gesture geyser ghost giant gift giggle ginger',
  'giraffe girl give glacier glad glade glance glare glass glaze gleam glide glimmer glimpse globe gloom glory gloss glove glow glue goat goblet gold golf',
  'gondola good goose gopher gorge gorilla gospel gossip govern gown grab grace grade grain grand granite grant grape graph grasp grass grateful gravel',
  'gravity gravy gray graze great green greet grid grill grin grind grip grit grocery groom groove group grove grow growth grub guard guava guess guest',
  'guide guild guitar gulf gull gum guru gust gutter guy gym habit habitat haiku hail hair half hall halo halt hammer hammock hamper hamster hand handle',
  'hangar happy harbor hard hare harness harp harsh harvest haste hat hatch haul haunt haven hawk hay hazard haze hazel head heal health heap hear heart',
  'hearth heat heavy hedge heel height heir heirloom helm helmet help hemlock hen herald herb herd here hermit hero heron hickory hidden hide high highway',
  'hike hill hinge hint hip hippo hire history hive hobby hockey hoist hold hole holiday hollow holly home honest honey honor hood hoof hook hoop hope',
  'horizon horn horse hose host hotel hound hour house hover hub hug huge hull human humble humor hundred hunger hunt hurdle hurry husk hut hybrid hydrant',
  'hymn ice iceberg icicle icon idea ideal identify igloo ignite ignore image imagine immense immune impact impulse inch incline include income index',
  'indigo indoor industry infant inflate inform inhale inherit initial inject ink inlet inner input inquiry insect inside inspire install instant instead',
  'intact intend interest into invent invest invite involve iris iron island isolate issue item ivory ivy jacket jade jaguar jam jar jargon jasmine jaw',
  'jay jazz jeans jeep jelly jersey jester jet jetty jewel jig jigsaw job jockey jog join joint joke jolly jolt journal journey joy judge jug juggle juice',
  'jumble jump jungle junior juniper junk jury just kale kangaroo kayak keel keen keep kennel kernel kettle key kick kid kind kindle king kingdom kiosk',
  'kiss kit kitchen kite kitten kiwi knee kneel knife knight knit knob knock knoll knot know koala label labor lace lack ladder lady lagoon lake lamb lamp',
  'lance land lane language lantern lap lapel larch large lark laser lasso last latch late later lather latin latter laugh laundry lava lavender law lawn',
  'lawyer layer lazy lead leaf league leak lean leap learn lease leash least leather leave lecture ledge ledger left leg legal legend leisure lemon lend',
  'length lens lentil leopard lesson letter lettuce level lever liberty library license lichen lid life lift light like lilac lily limb lime limit linen',
  'liner link lion lip liquid list listen litter little live lively lizard llama load loaf loan lobby lobster local lock locket lodge loft log logic lone',
  'long look loom loop loose lord lore lorry lose lot lotus loud lounge love loyal lucky luggage lull lumber lunar lunch lung lure lush lute luxury lynx',
  'lyric macaw machine mad magic magnet magpie mail main major make mammal man manage mandate mango mansion mantle manual map maple marble march mare',
  'margin marine market marmot maroon marsh mascot mask mason mass mast master match mate material math matrix matter mattress maze meadow meal mean',
  'measure meat mechanic medal media meet melody melon melt member memory men mend mentor menu mercy merge merit mesa mesh message metal meteor meter',
  'method middle midnight mild mile milk mill mimic mind mine mingle mini minor mint minute miracle mirror mirth mischief miss mist mitten mix mobile',
  'model modest modify mole molten mom moment monitor monk monkey month mood moon moose moral more morning mosaic moss most moth mother motion motor mound',
  'mount mouse mouth move movie much muffin mug mulberry mule mural muscle museum mushroom music must mustard mutual myself mystery myth nacho nail naive',
  'name napkin narrow nation native nature navy near neat nebula neck nectar need needle neglect neighbor neither nephew nerve nest net network neutral',
  'never new news next nice niche nickel niece night nimble nine noble nod noise nomad nominee noodle noon normal north nose notable note nothing notice',
  'nova novel november now nozzle nuclear nudge nugget number nurse nut nutmeg nylon oak oar oasis oat obey object oblige obscure observe obtain obvious',
  'occur ocean ocelot octave october octopus odd odor off offer office often oil okay old olive olympic omega omen omit once one onion online only onset',
  'onyx opal open opera opinion oppose option orange orbit orchard orchid order ordinary organ orient original oriole osprey ostrich other otter ounce',
  'outdoor outer outfit outline output outside oval oven over owl own owner oxide oxygen oyster ozone pace pack packet pact paddle paddock page pail paint',
  'pair palace pale palm pan panda panel panic pansy panther pantry papaya paper parade parcel pardon parent park parka parlor parrot parsley part party',
  'pass past pasta paste pastry pasture patch path patient patio patrol pattern pause pave paw payment pea peace peach peak peanut pear pearl pebble pecan',
  'pedal peel peer pelican pelt pen pencil pendant penguin penny pepper perch perfect perfume perk permit person pet petal phone photo phrase physical',
  'piano pick picnic picture piece pier pig pigeon pike pile pill pillar pillow pilot pin pinch pine pink pint pioneer pipe pirate pistachio pit pitch',
  'pivot pixel pizza place plaid plain plan plane planet plank plant plasma plaster plastic plate plateau play plaza plead please pledge plenty plot plow',
  'pluck plug plum plumber plume plunge plus plush pocket pod poem poet point polar pole policy polish polite poll pollen pond pony pool popcorn poplar',
  'poppy popular porch pore port portal portion pose position positive possible post potato pottery pouch pound pour powder power practice prairie praise',
  'prank prawn pray predict prefer prepare present press pretty prevent price pride primary prime print prior prism private prize problem process produce',
  'profit program project promise promote proof proper prosper protect proud provide prowl prune public pudding puddle pull pulp pulse puma pump pumpkin',
  'punch pupil puppet puppy purchase purity purple purpose purse push put puzzle pyramid quail quaint quake quality quantum quarry quart quarter quartz',
  'queen query quest question queue quick quiet quill quilt quince quirk quit quite quiver quiz quote rabbit raccoon race rack radar radio radish radius',
  'raft rafter rail rain raise rally ramble ramp ranch random range rank rapid rare rascal rash raspberry rate rather rattle raven raw ray razor reach',
  'react read ready real reason rebel rebuild recall receive recess recipe record recycle reduce reed reef reel reflect reform refuge refuse region regret',
  'regular reject relax relay release relic relief rely remain remark remedy remember remind remote remove render renew rent reopen repair repeat replace',
  'reply report require rescue resemble resin resist resource response result retire retreat return reunion reveal review reward rhino rhyme rhythm rib',
  'ribbon rice rich ride ridge rifle right rigid rim rind ring rink rinse ripe ripple rise risk ritual rival river road roam roar roast robin robot robust',
  'rock rocket rod rodeo role roll romance roof rook room rooster root rope rose rotate rough round route rover row royal rubber ruby rudder rude rug',
  'rugby ruin rule rumble run rune runway rural rush rust saddle safari safe saffron sage sail saint salad salmon salon salsa salt salute same sample sand',
  'sandal sap sapling sapphire sardine sash satchel satin satisfy sauce saucer sausage save saw say scale scallop scan scarce scare scarf scatter scene',
  'scent scheme scholar school schooner science scissors scoop scooter scope score scorpion scout scrap scratch screen screw script scroll scrub sculpt',
  'sea seal search season seat second secret section security seed seek segment select sell seminar senior sense sentence sequoia series serve service',
  'session settle setup seven shade shadow shaft shake shale shallow shamrock shape share shark sharp shawl shed sheep sheer sheet shelf shell shelter',
  'sheriff shield shift shine ship shiver shock shoe shoot shop shore short shoulder shove shovel show shower shred shrimp shrine shrub shrug shuffle',
  'shutter shy sibling side sierra sight sign signal silent silk sill silly silo silver similar simple since sing siren sister sit site situate six size',
  'skate skeleton sketch ski skill skin skirt sky slab slack slam slate sled sleek sleep sleet sleeve slender slice slide slight slim sling slogan slope',
  'slot sloth slow slush small smart smile smith smoke smooth smudge snack snail snake snap sneak snow soap soar soccer social sock soda sofa soft soil',
  'solar soldier sole solid solo solution solve someone sonar song soon sorbet sorry sort soul sound soup source south space spade span spare spark',
  'sparrow spatial spawn speak spear special speed spell spend sphere spice spider spike spill spin spinach spine spiral spirit splash spoil sponsor spool',
  'spoon sport spot spray spread spring sprint sprout spruce spur spy square squash squeeze squid squirrel stable stack stadium staff stage stairs stake',
  'stale stall stamp stance stand staple star start state static station statue stay steady steam steel steep steer stem step stereo stew stick still',
  'sting stir stitch stock stone stool stop store stork storm story stove straw stream street stride strike string strip strong struggle stucco student',
  'studio stuff stumble stump sturdy style subject submit subway success such sudden suede sugar suggest suit sulfur summer summit sun sunny sunset super',
  'supply support supreme sure surf surface surge surplus surprise surround survey suspect sustain swallow swamp swan swap swarm swatch sway swear sweater',
  'sweep sweet swell swift swim swing switch sword symbol syrup system table tablet tackle taco tact tadpole tag tail tailor take tale talent talk tall',
  'tame tan tandem tangle tango tank tap tape tapir target tarp tart task taste tattoo taught tavern tawny taxi teach teacup teak team teapot tear tease',
  'teddy teem tell temple tempo ten tenant tender tennis tent term terrace terrain terrier test text thank thatch theme then theory there thermos they',
  'thicket thimble thing think third thirst thistle thorn thought thread three thrive throne throw thrush thumb thunder thyme ticket tidal tide tidy tie',
  'tiger tile till timber time timid tin tinder tiny tip tiptoe tire tissue title toad toast today toddler toe toffee together toil token tomato tone',
  'tongue tonic tonight tool tooth topaz topic torch tornado tortoise toss total toucan touch tough tour toward towel tower town toy trace track trade',
  'traffic trail train trait tram trance trap travel trawl tray tread treat tree trellis tremble trend trial tribe trick trifle trigger trim trio trip',
  'trophy trouble trout trowel truce truck true truffle truly trumpet trunk trust truth try tuba tube tuft tug tuition tulip tumble tuna tundra tune tunic',
  'tunnel turbine turkey turn turnip turtle tutor tuxedo tweed twelve twenty twice twig twilight twin twine twirl twist two type typical ukulele umber',
  'umbrella unable unaware uncle uncover under undo unfair unfold unicorn uniform union unique unit universe unknown unlock until unusual unveil upbeat',
  'update upgrade uphold upland upon upper upright uproar upset upstream uptown urban urchin urge urn usage use used useful usher usual utensil utility',
  'utmost utter vacant vacuum vague valid valley valor value valve van vanilla vanish vapor variety vary vase vast vat vault vector veer vegan vehicle',
  'veil vein velvet vendor veneer vent venture venue verb verdant verge verify verse version vertex vessel vest vet veteran viable vial vibrant vicar vice',
  'victory video view vigil vigor villa village vine vinegar vintage vinyl viola violet violin viper virtual virtue visa visit visor vista visual vital',
  'vivid vocal vogue voice void volcano volley volt volume vote voucher vow vowel voyage wade waffle wage wagon waist wait wake walk wall walnut walrus',
  'waltz wand wander want ward wardrobe warm warn warp warrior wash wasp waste watch water wave wax way wealth wear weasel weather weave web wedding wedge',
  'weed week weigh welcome weld well west wet whale wharf what wheat wheel when where whim whip whirl whisk whisper whistle white whole why wick wicker',
  'wide widget width wield wife wild will willow win wind window wing wink winner winter wire wisdom wise wish wisp witness wizard wobble wolf woman',
  'wombat wonder wood wool word work world worry worth wrap wreath wren wrench wrestle wrist write wrong yacht yak yam yard yarn yawn year yearn yeast',
  'yellow yelp yes yesterday yeti yew yield yodel yoga yogurt yoke yolk young youth yoyo yucca zeal zealous zebra zenith zephyr zero zest zigzag zinc',
  'zinnia zipper zither zodiac zone zoo zoom zucchini',
].join(' ').split(' ');

// ---- shared helpers ---------------------------------------------------------

export function randomBytes(n) {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i += 65536) crypto.getRandomValues(out.subarray(i, i + 65536));
  return out;
}

/** A uniform integer in [0, max), for max up to 2^32, by rejection sampling. */
export function randomInt(max) {
  if (!Number.isInteger(max) || max < 1 || max > 0x100000000) throw new RangeError('randomInt: bad bound');
  const limit = 0x100000000 - (0x100000000 % max);
  const word = new Uint32Array(1);
  do crypto.getRandomValues(word); while (word[0] >= limit);
  return word[0] % max;
}

export const randomItem = (list) => list[randomInt(list.length)];
export const randomChars = (alphabet, length) => {
  const chars = [...alphabet];
  let out = '';
  for (let i = 0; i < length; i++) out += chars[randomInt(chars.length)];
  return out;
};

export const toHex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

export function toBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

export const toBase64Url = (bytes) => toBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export function fromBase64(text) {
  const s = String(text).replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
  if (!/^[A-Za-z0-9+/]*$/.test(s) || s.length % 4 === 1) throw new ToolError(t('That is not valid Base64.'));
  return Uint8Array.from(atob(s + '='.repeat((4 - (s.length % 4)) % 4)), (c) => c.charCodeAt(0));
}

const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};

const equalBytes = (a, b) => {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
};

const L = {
  algorithm: msg('Algorithm'),
  output: msg('Output format'),
  bits: msg('Digest size (bits)'),
  key: msg('Key'),
  secret: msg('Secret'),
  passphrase: msg('Passphrase'),
  password: msg('Password'),
  expected: msg('Expected value (optional)'),
  iterations: msg('Iterations'),
  hashLength: msg('Hash length (bytes)'),
  saltEncoding: msg('Hash to check against'),
  keyFormat: msg('Key format'),
  count: msg('How many'),
  length: msg('Length'),
  upper: msg('Uppercase'),
};

const need = (s, message) => {
  if (s === '') throw new ToolError(message || t('Type some text first.'));
  return s;
};

function subtle() {
  if (!globalThis.crypto?.subtle) throw new ToolError(t('This needs a secure (HTTPS) page.'));
  return crypto.subtle;
}

// ---- hashing ----------------------------------------------------------------

const FORMATS = [['hex', msg('Hex')], ['HEX', msg('Hex, uppercase')], ['base64', 'Base64'], ['base64url', 'Base64url']];
const formatOpt = { id: 'format', type: 'select', label: L.output, default: 'hex', choices: FORMATS };

function formatDigest(hex, format) {
  if (format === 'HEX') return hex.toUpperCase();
  if (format === 'base64') return toBase64(hexToBytes(hex));
  if (format === 'base64url') return toBase64Url(hexToBytes(hex));
  return hex;
}

// name -> [factory name in hash-wasm, ...arguments]
const ALGORITHMS = {
  'MD5': ['createMD5'], 'SHA-1': ['createSHA1'], 'SHA-224': ['createSHA224'], 'SHA-256': ['createSHA256'],
  'SHA-384': ['createSHA384'], 'SHA-512': ['createSHA512'], 'SHA3-256': ['createSHA3', 256], 'SHA3-512': ['createSHA3', 512],
  'BLAKE2b-512': ['createBLAKE2b', 512], 'BLAKE2s-256': ['createBLAKE2s', 256], 'BLAKE3': ['createBLAKE3', 256],
  'RIPEMD-160': ['createRIPEMD160'], 'SM3': ['createSM3'], 'Whirlpool': ['createWhirlpool'],
  'CRC32': ['createCRC32'], 'CRC32C': ['createCRC32', 0x82f63b78], 'XXH64': ['createXXHash64'],
};
const ALGORITHM_NAMES = Object.keys(ALGORITHMS);

async function hashBytes(name, bytes, ctx) {
  const wasm = await import('hash-wasm');
  const [factory, ...args] = ALGORITHMS[name];
  const hasher = await wasm[factory](...args);
  hasher.init();
  const step = 4 * 1024 * 1024;
  for (let i = 0; i < bytes.length; i += step) {
    if (ctx?.signal?.aborted) throw new ToolError(t('Cancelled.'));
    hasher.update(bytes.subarray(i, i + step));
    if (bytes.length > step) {
      ctx?.progress(i / bytes.length);
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  return hasher.digest('hex');
}

function hashTool(id, label, desc, tags, compute, sample, expected, opts = []) {
  return {
    id, name: label, desc, cat: 'security', tags: ['hash', 'checksum', 'digest', ...tags], opts: [...opts, formatOpt],
    async run(input, o) {
      const wasm = await import('hash-wasm');
      return formatDigest(await compute(wasm, input, o), o.format);
    },
    example: { in: sample, out: expected },
  };
}

const bitsOpt = (choices, def) => ({ id: 'bits', type: 'select', label: L.bits, default: def, choices });

const hashTools = [
  hashTool('md5-hash', msg('MD5 Hash'), msg('MD5 checksum of text. Fine for checksums, broken for security.'), ['md5sum'],
    (w, s) => w.md5(s), 'abc', '900150983cd24fb0d6963f7d28e17f72'),
  hashTool('sha1-hash', msg('SHA-1 Hash'), msg('SHA-1 digest of text. No longer safe for signatures.'), ['sha1sum', 'git'],
    (w, s) => w.sha1(s), 'abc', 'a9993e364706816aba3e25717850c26c9cd0d89d'),
  hashTool('sha224-hash', msg('SHA-224 Hash'), msg('SHA-224 digest of text.'), ['sha2'],
    (w, s) => w.sha224(s), 'abc', '23097d22 3405d822 8642a477 bda255b3 2aadbce4 bda0b3f7 e36c9da7'.replace(/ /g, '')),
  hashTool('sha256-hash', msg('SHA-256 Hash'), msg('SHA-256 digest of text.'), ['sha2', 'sha256sum'],
    (w, s) => w.sha256(s), 'abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'),
  hashTool('sha384-hash', msg('SHA-384 Hash'), msg('SHA-384 digest of text.'), ['sha2'],
    (w, s) => w.sha384(s), 'abc', 'cb00753f45a35e8bb5a03d699ac65007272c32ab0eded1631a8b605a43ff5bed8086072ba1e7cc2358baeca134c825a7'),
  hashTool('sha512-hash', msg('SHA-512 Hash'), msg('SHA-512 digest of text.'), ['sha2', 'sha512sum'],
    (w, s) => w.sha512(s), 'abc', 'ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f'),
  hashTool('sha3-hash', msg('SHA-3 Hash'), msg('SHA-3 (FIPS 202) digest of text in 224, 256, 384 or 512 bits.'), ['sha3', 'fips 202'],
    (w, s, o) => w.sha3(s, Number(o.bits)), 'abc', '3a985da74fe225b2045c172d6bd390bd855f086e3e9d525b46bfe24511431532', [bitsOpt(['224', '256', '384', '512'], '256')]),
  hashTool('keccak-hash', msg('Keccak Hash'), msg('Original Keccak digest, including the Keccak-256 used by Ethereum.'), ['ethereum', 'keccak256'],
    (w, s, o) => w.keccak(s, Number(o.bits)), '', 'c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470', [bitsOpt(['224', '256', '384', '512'], '256')]),
  hashTool('blake2b-hash', msg('BLAKE2b Hash'), msg('BLAKE2b digest of text.'), ['blake'],
    (w, s, o) => w.blake2b(s, Number(o.bits)), 'abc', 'bddd813c634239723171ef3fee98579b94964e3bb1cb3e427262c8c068d52319', [bitsOpt(['160', '256', '384', '512'], '256')]),
  hashTool('blake2s-hash', msg('BLAKE2s Hash'), msg('BLAKE2s digest of text.'), ['blake'],
    (w, s, o) => w.blake2s(s, Number(o.bits)), 'abc', '508c5e8c327c14e2e1a72ba34eeb452f37458b209ed63a294d999b4c86675982', [bitsOpt(['128', '160', '224', '256'], '256')]),
  hashTool('blake3-hash', msg('BLAKE3 Hash'), msg('BLAKE3 digest of text, a very fast modern hash.'), ['blake', 'b3sum'],
    (w, s, o) => w.blake3(s, Number(o.bits)), 'abc', '6437b3ac38465133ffb63b75273a8db548c558465d79db03fd359c6cd5bd9d85', [bitsOpt(['128', '256', '384', '512'], '256')]),
  hashTool('ripemd160-hash', msg('RIPEMD-160 Hash'), msg('RIPEMD-160 digest of text.'), ['ripemd'],
    (w, s) => w.ripemd160(s), 'abc', '8eb208f7e05d987a9b044a8e98c6b087f15a0bfc'),
  hashTool('sm3-hash', msg('SM3 Hash'), msg('SM3 digest of text (the Chinese national standard).'), ['gm/t'],
    (w, s) => w.sm3(s), 'abc', '66c7f0f462eeedd9d1f2d46bdc10e4e24167c4875cf2f7a2297da02b8f4ba8e0'),
  hashTool('whirlpool-hash', msg('Whirlpool Hash'), msg('Whirlpool 512-bit digest of text.'), [],
    (w, s) => w.whirlpool(s), '', '19fa61d75522a4669b44e39c1d2e1726c530232130d407f89afee0964997f7a73e83be698b288febcf88e3e03c4f0757ea8964e59b63d93708b138cc42a66eb3'),
  hashTool('md4-hash', msg('MD4 Hash'), msg('MD4 digest of text, for old protocols only. Completely broken.'), [],
    (w, s) => w.md4(s), 'abc', 'a448017aaf21d8525fc10ae87aa6729d'),
  hashTool('ntlm-hash', msg('NTLM Hash'), msg('NT hash of a password, for testing Windows authentication. Very weak.'), ['windows', 'nt hash'],
    (w, s) => {
      const bytes = new Uint8Array(s.length * 2);
      for (let i = 0; i < s.length; i++) { bytes[2 * i] = s.charCodeAt(i) & 255; bytes[2 * i + 1] = s.charCodeAt(i) >> 8; }
      return w.md4(bytes);
    }, 'password', '8846f7eaee8fb117ad06bdd830b7586c'),
  hashTool('crc32-checksum', msg('CRC32 Checksum'), msg('CRC32 (zip, PNG) or CRC32C (Castagnoli) checksum of text.'), ['crc', 'crc32c'],
    (w, s, o) => w.crc32(s, o.variant === 'crc32c' ? 0x82f63b78 : 0xedb88320), 'The quick brown fox jumps over the lazy dog', '414fa339',
    [{ id: 'variant', type: 'select', label: msg('Variant'), default: 'crc32', choices: [['crc32', 'CRC32 (IEEE)'], ['crc32c', 'CRC32C']] }]),
  hashTool('crc64-checksum', msg('CRC64 Checksum'), msg('CRC64 checksum of text (ECMA polynomial, as used by xz).'), ['crc'],
    (w, s) => w.crc64(s), '123456789', '995dc9bbdf1939fa'),
  hashTool('adler32-checksum', msg('Adler-32 Checksum'), msg('Adler-32 checksum of text, as used by zlib.'), ['zlib'],
    (w, s) => w.adler32(s), 'Wikipedia', '11e60398'),
  hashTool('xxhash', msg('xxHash'), msg('Very fast non-cryptographic hashes: XXH32, XXH64, XXH3 and XXH128.'), ['xxh32', 'xxh64', 'xxh3'],
    (w, s, o) => w[o.variant](s), '', 'ef46db3751d8e999',
    [{ id: 'variant', type: 'select', label: msg('Variant'), default: 'xxhash64', choices: [['xxhash32', 'XXH32'], ['xxhash64', 'XXH64'], ['xxhash3', 'XXH3-64'], ['xxhash128', 'XXH128']] }]),
];

// ---- file checksums ---------------------------------------------------------

/** Accepts "abc…", "sha256:abc…", "SHA256 (file) = abc…", "abc…  file" and SRI strings. */
function parseExpected(text) {
  const s = text.trim();
  const sri = /^sha(256|384|512)-([A-Za-z0-9+/=]+)$/.exec(s);
  if (sri) return { hex: toHex(fromBase64(sri[2])), algorithm: `SHA-${sri[1]}` };
  const hex = /(?:^|[\s:=])([0-9a-fA-F]{8,128})(?=$|\s)/.exec(s)?.[1];
  if (hex) return { hex: hex.toLowerCase() };
  if (/^[A-Za-z0-9+/_-]{22,}={0,2}$/.test(s)) return { hex: toHex(fromBase64(s)) };
  throw new ToolError(t('The expected value does not look like a checksum.'));
}

const BY_LENGTH = { 8: ['CRC32', 'CRC32C'], 16: ['XXH64'], 32: ['MD5'], 40: ['SHA-1', 'RIPEMD-160'], 56: ['SHA-224'], 64: ['SHA-256', 'SHA3-256', 'BLAKE3', 'BLAKE2s-256', 'SM3'], 96: ['SHA-384'], 128: ['SHA-512', 'SHA3-512', 'BLAKE2b-512', 'Whirlpool'] };

const fileTools = [
  {
    id: 'file-hash', name: msg('File Hash & Checksum Verify'), cat: 'security', in: 'file',
    desc: msg('Hash any file on your device and check it against a published checksum.'),
    tags: ['sha256sum', 'md5sum', 'verify download', 'integrity', 'checksum'],
    opts: [
      { id: 'algorithm', type: 'select', label: L.algorithm, default: 'SHA-256', choices: [...ALGORITHM_NAMES, ['all', msg('All algorithms')]] },
      { id: 'expected', type: 'text', label: L.expected, default: '' },
      formatOpt,
    ],
    async run(file, o, ctx) {
      if (o.expected.trim()) {
        const expected = parseExpected(o.expected);
        const candidates = expected.algorithm ? [expected.algorithm]
          : [...new Set([...(o.algorithm !== 'all' ? [o.algorithm] : []), ...(BY_LENGTH[expected.hex.length] || [])])];
        let first;
        for (const name of candidates) {
          const hex = await hashBytes(name, file.bytes, ctx);
          if (hex === expected.hex) return `✓ ${t('Checksum matches ({algorithm}).', { algorithm: name })}\n${name}: ${formatDigest(hex, o.format)}`;
          first ||= `${name}: ${formatDigest(hex, o.format)}`;
        }
        return `✗ ${t('Checksum does NOT match.')}\n${t('Expected')}: ${o.expected.trim()}${first ? `\n${first}` : ''}`;
      }
      if (o.algorithm !== 'all') return formatDigest(await hashBytes(o.algorithm, file.bytes, ctx), o.format);
      const lines = [`${file.name} (${formatBytes(file.bytes.length)})`];
      for (const name of ALGORITHM_NAMES) lines.push(`${name.padEnd(12)} ${formatDigest(await hashBytes(name, file.bytes, ctx), o.format)}`);
      return lines.join('\n');
    },
    view(el, output, o, { h }) {
      if (/^[✓✗]/.test(output)) el.append(h(`div.status.${output[0] === '✓' ? 'ok' : 'error'}`, output.split('\n')[0]));
    },
    example: { in: 'abc', out: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad' },
  },
  {
    id: 'checksum-list', name: msg('Checksum List Maker'), cat: 'security', in: 'files',
    desc: msg('Make a SHA256SUMS-style list for many files at once.'),
    tags: ['sha256sums', 'md5sums', 'manifest'],
    opts: [{ id: 'algorithm', type: 'select', label: L.algorithm, default: 'SHA-256', choices: ALGORITHM_NAMES }],
    async run(files, o, ctx) {
      const lines = [];
      for (const file of files) lines.push(`${await hashBytes(o.algorithm, file.bytes, ctx)}  ${file.name.replace(/[\r\n]/g, '_')}`);
      return `${lines.join('\n')}\n`;
    },
    example: { in: 'abc', out: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad  input.txt\n' },
  },
  {
    id: 'checksum-verify', name: msg('Checksum List Verify'), cat: 'security', in: 'files',
    desc: msg('Check many files against a checksum list such as SHA256SUMS.'),
    tags: ['sha256sums', 'verify downloads', 'integrity'],
    opts: [{ id: 'list', type: 'textarea', label: msg('Checksum list (or include the list file with your files)'), default: '' }],
    async run(files, o, ctx) {
      let list = o.list;
      let targets = files;
      if (!list.trim()) {
        const sums = files.find((f) => /sums?(\.txt)?$|\.(sha\d+|md5|checksums?)$/i.test(f.name));
        if (!sums) throw new ToolError(t('Paste a checksum list, or add the list file.'));
        list = toText(sums);
        targets = files.filter((f) => f !== sums);
      }
      const entries = new Map();
      for (const line of list.split(/\r?\n/)) {
        const gnu = /^\s*([0-9a-f]{8,128})\s+\*?(.+?)\s*$/i.exec(line);
        const bsd = /^\s*[\w-]+\s*\((.+)\)\s*=\s*([0-9a-f]{8,128})\s*$/i.exec(line);
        if (gnu) entries.set(gnu[2].replace(/^.*[/\\]/, ''), gnu[1].toLowerCase());
        else if (bsd) entries.set(bsd[1].replace(/^.*[/\\]/, ''), bsd[2].toLowerCase());
      }
      if (!entries.size) throw new ToolError(t('No checksums found in the list.'));
      const out = [];
      for (const file of targets) {
        const expected = entries.get(file.name);
        if (!expected) { out.push(`?  ${file.name}: ${t('not in the list')}`); continue; }
        let ok = false;
        for (const name of BY_LENGTH[expected.length] || []) {
          if ((await hashBytes(name, file.bytes, ctx)) === expected) { ok = true; break; }
        }
        out.push(`${ok ? '✓' : '✗'}  ${file.name}: ${ok ? t('matches') : t('does NOT match')}`);
      }
      for (const name of entries.keys()) if (!targets.some((f) => f.name === name)) out.push(`-  ${name}: ${t('file not provided')}`);
      return out.join('\n');
    },
    example: { in: 'abc', opts: { list: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad  input.txt' }, match: /^✓ {2}input\.txt/ },
  },
  {
    id: 'all-hashes', name: msg('All Hashes'), cat: 'security', desc: msg('Compute every common hash of your text at once.'),
    tags: ['hash generator', 'md5', 'sha256', 'sha512', 'crc32'], eachLine: false,
    opts: [formatOpt],
    async run(input, o) {
      const lines = [];
      for (const name of ALGORITHM_NAMES) lines.push(`${name.padEnd(12)} ${formatDigest(await hashBytes(name, utf8(input)), o.format)}`);
      return lines.join('\n');
    },
    example: { in: 'abc', match: /MD5 +900150983cd24fb0d6963f7d28e17f72/ },
  },
  {
    id: 'sri-hash', name: msg('Subresource Integrity (SRI) Hash'), cat: 'security', in: 'file',
    desc: msg('Make the integrity attribute for a script or stylesheet.'),
    tags: ['integrity', 'cdn', 'script tag', 'csp'],
    opts: [
      { id: 'algorithm', type: 'select', label: L.algorithm, default: 'SHA-384', choices: ['SHA-256', 'SHA-384', 'SHA-512'] },
      { id: 'tag', type: 'bool', label: msg('Output a complete HTML tag'), default: false },
    ],
    async run(file, o) {
      const digest = new Uint8Array(await subtle().digest(o.algorithm, file.bytes));
      const value = `${o.algorithm.replace('-', '').toLowerCase()}-${toBase64(digest)}`;
      if (!o.tag) return value;
      const name = file.name.replace(/["<>&]/g, '');
      return /\.css$/i.test(name)
        ? `<link rel="stylesheet" href="${name}" integrity="${value}" crossorigin="anonymous">`
        : `<script src="${name}" integrity="${value}" crossorigin="anonymous"></script>`;
    },
    example: { in: "alert('Hello, world.');", opts: { algorithm: 'SHA-256' }, out: 'sha256-qznLcsROx4GACP2dm0UCKCzCG+HiZ1guq6ZZDob/Tng=' },
  },
];

// ---- HMAC -------------------------------------------------------------------

const HMAC_ALGORITHMS = ['SHA-256', 'SHA-1', 'SHA-384', 'SHA-512', 'SHA-224', 'MD5', 'SHA3-256', 'SHA3-512', 'RIPEMD-160', 'SM3'];

function keyBytes(text, encoding) {
  if (encoding === 'hex') return hexToBytes(text);
  if (encoding === 'base64') return fromBase64(text);
  return utf8(text);
}

const keyEncodingOpt = { id: 'keyEncoding', type: 'select', label: L.keyFormat, default: 'text', choices: [['text', msg('Plain text')], ['hex', msg('Hex')], ['base64', 'Base64']] };

async function hmacHex(algorithm, key, data) {
  const wasm = await import('hash-wasm');
  const [factory, ...args] = ALGORITHMS[algorithm];
  const mac = await wasm.createHMAC(wasm[factory](...args), key);
  mac.init();
  mac.update(data);
  return mac.digest('hex');
}

const hmacTool = {
  id: 'hmac-generate', name: msg('HMAC Generator'), cat: 'security',
  desc: msg('Sign text with a secret key (HMAC) and verify webhook signatures.'),
  tags: ['mac', 'webhook signature', 'sha256 hmac', 'verify'],
  opts: [
    { id: 'key', type: 'text', label: L.secret, default: '', secret: true },
    keyEncodingOpt,
    { id: 'algorithm', type: 'select', label: L.algorithm, default: 'SHA-256', choices: HMAC_ALGORITHMS },
    formatOpt,
    { id: 'expected', type: 'text', label: L.expected, default: '' },
  ],
  async run(input, o) {
    const key = keyBytes(o.key, o.keyEncoding);
    if (!key.length) throw new ToolError(t('Enter a secret key.'));
    const hex = await hmacHex(o.algorithm, key, utf8(input));
    const out = formatDigest(hex, o.format);
    if (!o.expected.trim()) return out;
    const given = o.expected.trim().replace(/^(sha\d+|v\d)=/i, '');
    const digest = hexToBytes(hex);
    const ok = given.toLowerCase() === hex || given === toBase64(digest) || given === toBase64Url(digest);
    return `${ok ? `✓ ${t('Signature matches.')}` : `✗ ${t('Signature does NOT match.')}`}\n${out}`;
  },
  example: { in: 'The quick brown fox jumps over the lazy dog', opts: { key: 'key' }, out: 'f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8' },
};

// ---- password hashing -------------------------------------------------------

const LIMITS = { bcryptCost: 14, argonMemoryKiB: 131072, argonIterations: 10, argonLanes: 4, argonWork: 640 * 1024, scryptBytes: 128 * 1024 * 1024, scryptWork: 2 ** 22, pbkdf2: 2_000_000 };

const slow = { cat: 'security', live: false, eachLine: false };
const tooCostly = () => new ToolError(t('Those settings are too costly to run in a browser.'));
const verdict = (ok) => (ok ? `✓ ${t('The password matches the hash.')}` : `✗ ${t('The password does NOT match the hash.')}`);
const passwordInput = () => t('Type the password to hash.');
const hashOpt = { id: 'hash', type: 'text', label: L.saltEncoding, default: '' };

function bcryptCheckLength(password) {
  if (utf8(password).length > 72) throw new ToolError(t('bcrypt only reads the first 72 bytes. Use a shorter password.'));
}

async function bcryptHash(password, cost) {
  need(password, passwordInput());
  bcryptCheckLength(password);
  const { bcrypt } = await import('hash-wasm');
  return bcrypt({ password, salt: randomBytes(16), costFactor: cost, outputType: 'encoded' });
}

function checkScrypt(logN, r, p) {
  const n = 2 ** logN;
  if (!(logN >= 1 && logN <= 20 && r >= 1 && r <= 32 && p >= 1 && p <= 8) || 128 * r * n > LIMITS.scryptBytes || n * r * p > LIMITS.scryptWork) throw tooCostly();
  return n;
}

async function pbkdf2Bits(password, salt, iterations, hash, length) {
  const key = await subtle().importKey('raw', utf8(password), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await subtle().deriveBits({ name: 'PBKDF2', salt, iterations, hash }, key, length * 8));
}

const noPad = (bytes) => toBase64(bytes).replace(/=+$/, '');

const passwordHashTools = [
  {
    ...slow, id: 'bcrypt-hash', name: msg('Bcrypt Hash'), desc: msg('Hash a password with bcrypt and a random salt.'),
    tags: ['password hash', 'bcrypt generator'],
    opts: [{ id: 'cost', type: 'int', label: msg('Cost factor'), default: 12, min: 4, max: LIMITS.bcryptCost }],
    run: (input, o) => bcryptHash(input, o.cost),
    example: { in: 'correct horse', opts: { cost: 4 }, match: /^\$2[aby]\$04\$[./A-Za-z0-9]{53}$/ },
  },
  {
    ...slow, id: 'bcrypt-verify', name: msg('Bcrypt Verify'), desc: msg('Check whether a password matches a bcrypt hash.'),
    tags: ['password check'],
    opts: [hashOpt],
    async run(input, o) {
      need(input, t('Type the password to check.'));
      const hash = o.hash.trim().replace(/^[^$]*:/, '');
      const m = /^\$2[abxy]\$(\d\d)\$[./A-Za-z0-9]{53}$/.exec(hash);
      if (!m) throw new ToolError(t('That is not a bcrypt hash.'));
      if (Number(m[1]) > LIMITS.bcryptCost || Number(m[1]) < 4) throw tooCostly();
      bcryptCheckLength(input);
      const { bcryptVerify } = await import('hash-wasm');
      return verdict(await bcryptVerify({ password: input, hash: hash.replace(/^\$2[xy]/, '$2b') }));
    },
    example: { in: 'correct horse', opts: { hash: '$2y$05$hnQW94rXKg/tPC6pb8pjJegiQIBdSOoZhMzAeHsQANjhK5VyjArQ.' }, match: /^✓/ },
  },
  {
    ...slow, id: 'htpasswd-generate', name: msg('htpasswd Generator'), desc: msg('Make a bcrypt line for an .htpasswd file.'),
    tags: ['apache', 'nginx', 'basic auth'],
    opts: [
      { id: 'user', type: 'text', label: msg('User name'), default: 'admin' },
      { id: 'cost', type: 'int', label: msg('Cost factor'), default: 10, min: 4, max: LIMITS.bcryptCost },
    ],
    async run(input, o) {
      if (!o.user || /[:\r\n]/.test(o.user)) throw new ToolError(t('The user name cannot be empty or contain a colon.'));
      return `${o.user}:${(await bcryptHash(input, o.cost)).replace(/^\$2[ab]/, '$2y')}`;
    },
    example: { in: 'correct horse', opts: { cost: 4 }, match: /^admin:\$2y\$04\$/ },
  },
  {
    ...slow, id: 'argon2-hash', name: msg('Argon2 Hash'), desc: msg('Hash a password with Argon2id, Argon2i or Argon2d.'),
    tags: ['argon2id', 'password hash'],
    opts: [
      { id: 'variant', type: 'select', label: msg('Variant'), default: 'argon2id', choices: [['argon2id', 'Argon2id'], ['argon2i', 'Argon2i'], ['argon2d', 'Argon2d']] },
      { id: 'memory', type: 'int', label: msg('Memory (MiB)'), default: 19, min: 1, max: LIMITS.argonMemoryKiB / 1024 },
      { id: 'iterations', type: 'int', label: L.iterations, default: 2, min: 1, max: LIMITS.argonIterations },
      { id: 'parallelism', type: 'int', label: msg('Parallelism'), default: 1, min: 1, max: LIMITS.argonLanes },
      { id: 'length', type: 'int', label: L.hashLength, default: 32, min: 16, max: 64 },
    ],
    async run(input, o) {
      need(input, passwordInput());
      if (o.memory * 1024 * o.iterations > LIMITS.argonWork) throw tooCostly();
      const wasm = await import('hash-wasm');
      return wasm[o.variant]({ password: input, salt: randomBytes(16), parallelism: o.parallelism, iterations: o.iterations, memorySize: o.memory * 1024, hashLength: o.length, outputType: 'encoded' });
    },
    example: { in: 'correct horse', opts: { memory: 1, iterations: 1 }, match: /^\$argon2id\$v=19\$m=1024,t=1,p=1\$/ },
  },
  {
    ...slow, id: 'argon2-verify', name: msg('Argon2 Verify'), desc: msg('Check whether a password matches an Argon2 hash.'),
    tags: ['password check'],
    opts: [hashOpt],
    async run(input, o) {
      need(input, t('Type the password to check.'));
      const hash = o.hash.trim();
      const m = /^\$argon2(?:id|i|d)\$v=19\$m=(\d{1,7}),t=(\d{1,3}),p=(\d{1,2})\$[A-Za-z0-9+/]{11,128}\$[A-Za-z0-9+/]{6,172}$/.exec(hash);
      if (!m) throw new ToolError(t('That is not an Argon2 hash.'));
      const [memory, iterations, lanes] = m.slice(1).map(Number);
      if (memory > LIMITS.argonMemoryKiB || iterations > LIMITS.argonIterations || lanes > LIMITS.argonLanes || memory * iterations > LIMITS.argonWork) throw tooCostly();
      const { argon2Verify } = await import('hash-wasm');
      try { return verdict(await argon2Verify({ password: input, hash })); } catch { throw new ToolError(t('That is not an Argon2 hash.')); }
    },
    example: { in: 'password', opts: { hash: '$argon2id$v=19$m=256,t=2,p=1$c29tZXNhbHQ$nf65EOgLrQMR/uIPnA4rEsF5h7TKyQwu9U1bMCHGi/4' }, match: /^✓/ },
  },
  {
    ...slow, id: 'scrypt-hash', name: msg('Scrypt Hash'), desc: msg('Hash a password with scrypt and a random salt.'),
    tags: ['password hash', 'kdf'],
    opts: [
      { id: 'logN', type: 'int', label: msg('Cost (log2 N)'), default: 15, min: 10, max: 17 },
      { id: 'r', type: 'int', label: msg('Block size (r)'), default: 8, min: 1, max: 16 },
      { id: 'p', type: 'int', label: msg('Parallelism'), default: 1, min: 1, max: 4 },
      { id: 'length', type: 'int', label: L.hashLength, default: 32, min: 16, max: 64 },
    ],
    async run(input, o) {
      need(input, passwordInput());
      const costFactor = checkScrypt(o.logN, o.r, o.p);
      const { scrypt } = await import('hash-wasm');
      const salt = randomBytes(16);
      const key = await scrypt({ password: input, salt, costFactor, blockSize: o.r, parallelism: o.p, hashLength: o.length, outputType: 'binary' });
      return `$scrypt$ln=${o.logN},r=${o.r},p=${o.p}$${noPad(salt)}$${noPad(key)}`;
    },
    example: { in: 'correct horse', opts: { logN: 10 }, match: /^\$scrypt\$ln=10,r=8,p=1\$/ },
  },
  {
    ...slow, id: 'scrypt-verify', name: msg('Scrypt Verify'), desc: msg('Check a password against a $scrypt$ hash.'),
    tags: ['password check'],
    opts: [hashOpt],
    async run(input, o) {
      need(input, t('Type the password to check.'));
      const m = /^\$scrypt\$ln=(\d{1,2}),r=(\d{1,2}),p=(\d{1,2})\$([A-Za-z0-9+/.]{1,172})\$([A-Za-z0-9+/.]{16,172})$/.exec(o.hash.trim());
      if (!m) throw new ToolError(t('That is not a scrypt hash.'));
      const [logN, r, p] = m.slice(1, 4).map(Number);
      const costFactor = checkScrypt(logN, r, p);
      const salt = fromBase64(m[4].replace(/\./g, '+'));
      const expected = fromBase64(m[5].replace(/\./g, '+'));
      const { scrypt } = await import('hash-wasm');
      const key = await scrypt({ password: input, salt, costFactor, blockSize: r, parallelism: p, hashLength: expected.length, outputType: 'binary' });
      return verdict(equalBytes(key, expected));
    },
    // A deliberately wrong hash, so the example shows a mismatch.
    example: { in: 'x', opts: { hash: '$scrypt$ln=10,r=8,p=1$c2FsdHNhbHQ$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' }, match: /^✗/ },
  },
  {
    ...slow, id: 'pbkdf2-hash', name: msg('PBKDF2 Hash'), desc: msg('Derive a PBKDF2 password hash or key with a random or chosen salt.'),
    tags: ['kdf', 'key derivation'],
    opts: [
      { id: 'hash', type: 'select', label: L.algorithm, default: 'SHA-256', choices: ['SHA-256', 'SHA-512', 'SHA-384', 'SHA-1'] },
      { id: 'iterations', type: 'int', label: L.iterations, default: 600000, min: 1, max: LIMITS.pbkdf2 },
      { id: 'length', type: 'int', label: L.hashLength, default: 32, min: 1, max: 128 },
      { id: 'salt', type: 'text', label: msg('Salt (blank = random)'), default: '' },
      { id: 'output', type: 'select', label: L.output, default: 'phc', choices: [['phc', '$pbkdf2$…'], ['hex', msg('Derived key, hex')], ['base64', msg('Derived key, Base64')]] },
    ],
    async run(input, o) {
      need(input, passwordInput());
      const salt = o.salt ? utf8(o.salt) : randomBytes(16);
      const key = await pbkdf2Bits(input, salt, o.iterations, o.hash, o.length);
      if (o.output === 'hex') return toHex(key);
      if (o.output === 'base64') return toBase64(key);
      return `$pbkdf2-${o.hash.replace('-', '').toLowerCase()}$i=${o.iterations}$${noPad(salt)}$${noPad(key)}`;
    },
    // RFC 7914 section 11.
    example: { in: 'passwd', opts: { salt: 'salt', iterations: 1, length: 32, output: 'hex' }, out: '55ac046e56e3089fec1691c22544b605f94185216dde0465e68b9d57c20dacbc' },
  },
  {
    ...slow, id: 'pbkdf2-verify', name: msg('PBKDF2 Verify'), desc: msg('Check a password against a $pbkdf2$ or Django-style hash.'),
    tags: ['password check', 'django'],
    opts: [hashOpt],
    async run(input, o) {
      need(input, t('Type the password to check.'));
      const phc = /^\$pbkdf2-(sha1|sha256|sha384|sha512)\$(?:i=)?(\d{1,9})(?:,l=\d+)?\$([A-Za-z0-9+/.]{0,344})\$([A-Za-z0-9+/.]{16,344})=*$/.exec(o.hash.trim());
      const django = /^pbkdf2_(sha1|sha256|sha512)\$(\d{1,9})\$([^$]{1,200})\$([A-Za-z0-9+/]{16,344}=*)$/.exec(o.hash.trim());
      const m = phc || django;
      if (!m) throw new ToolError(t('That is not a PBKDF2 hash.'));
      if (Number(m[2]) < 1 || Number(m[2]) > LIMITS.pbkdf2) throw tooCostly();
      const salt = phc ? fromBase64(m[3].replace(/\./g, '+')) : utf8(m[3]);
      const expected = fromBase64(m[4].replace(/\./g, '+'));
      if (expected.length > 128) throw tooCostly();
      const key = await pbkdf2Bits(input, salt, Number(m[2]), m[1].replace('sha', 'SHA-'), expected.length);
      return verdict(equalBytes(key, expected));
    },
    example: { in: 'passwd', opts: { hash: '$pbkdf2-sha256$i=1$c2FsdA$VawEblbjCJ/sFpHCJUS2BflBhSFt3gRl5oudV8INrLw' }, match: /^✓/ },
  },
];

// ---- AES-GCM with a passphrase ----------------------------------------------
// Layout: "BLD1" | PBKDF2-SHA256 iterations (uint32) | salt (16) | IV (12) | AES-256-GCM ciphertext and tag.
// The 36-byte header is authenticated as additional data.

const MAGIC = utf8('BLD1');
const HEADER = 36;
const MAX_KDF = 5_000_000;

async function aesKey(passphrase, salt, iterations, usage) {
  const material = await subtle().importKey('raw', utf8(passphrase.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
  return subtle().deriveKey({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, material, { name: 'AES-GCM', length: 256 }, false, [usage]);
}

export async function sealBytes(plain, passphrase, iterations = 600000) {
  if (!passphrase) throw new ToolError(t('Enter a passphrase.'));
  const count = new Uint8Array(4);
  new DataView(count.buffer).setUint32(0, iterations);
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const header = concat(MAGIC, count, salt, iv);
  const key = await aesKey(passphrase, salt, iterations, 'encrypt');
  const body = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: header }, key, plain));
  return concat(header, body);
}

export async function openBytes(data, passphrase) {
  if (!passphrase) throw new ToolError(t('Enter a passphrase.'));
  if (data.length < HEADER + 16 || !equalBytes(data.subarray(0, 4), MAGIC)) throw new ToolError(t('This was not encrypted with Blade, or it is damaged.'));
  const iterations = new DataView(data.buffer, data.byteOffset).getUint32(4);
  if (iterations < 1 || iterations > MAX_KDF) throw tooCostly();
  const key = await aesKey(passphrase, data.slice(8, 24), iterations, 'decrypt');
  try {
    return new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: data.slice(24, 36), additionalData: data.slice(0, HEADER) }, key, data.slice(HEADER)));
  } catch {
    throw new ToolError(t('Wrong passphrase, or the data was changed.'));
  }
}

const passOpt = { id: 'passphrase', type: 'text', label: L.passphrase, default: '', secret: true };
const kdfOpt = { id: 'iterations', type: 'int', label: msg('Key derivation iterations'), default: 600000, min: 100000, max: LIMITS.pbkdf2 };

const aesTools = [
  {
    ...slow, id: 'aes-encrypt', name: msg('AES Encrypt Text'), desc: msg('Encrypt text with a passphrase using AES-256-GCM. The passphrase never leaves your device.'),
    tags: ['encrypt', 'aes-gcm', 'password protect'],
    opts: [passOpt, kdfOpt],
    async run(input, o) {
      return toBase64(await sealBytes(utf8(need(input)), o.passphrase, o.iterations));
    },
    example: { in: 'secret message', opts: { passphrase: 'correct horse', iterations: 100000 }, match: /^QkxEMQ[A-Za-z0-9+/]+=*$/ },
  },
  {
    ...slow, id: 'aes-decrypt', name: msg('AES Decrypt Text'), desc: msg('Decrypt text made by AES Encrypt Text.'),
    tags: ['decrypt', 'aes-gcm'],
    opts: [passOpt],
    async run(input, o) {
      const bytes = await openBytes(fromBase64(need(input.trim())), o.passphrase);
      try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return makeFile('decrypted.bin', bytes); }
    },
    example: { in: 'QkxEMQABhqDelvtMdBxAbQN6JoCleZB9jCJlU3PvZVEWflA+KD6UKMNAbyE3JJwuCYL92k7KOqpiGoTx1G05MFk/', opts: { passphrase: 'correct horse' }, out: 'secret message' },
  },
  {
    cat: 'security', live: false, id: 'file-encrypt', name: msg('Encrypt File'), in: 'file',
    desc: msg('Encrypt any file with a passphrase using AES-256-GCM, entirely on your device.'),
    tags: ['aes', 'password protect file'],
    opts: [passOpt, kdfOpt],
    async run(file, o) {
      return makeFile(`${file.name}.blade`, await sealBytes(file.bytes, o.passphrase, o.iterations), 'application/octet-stream');
    },
    example: { in: 'hi', opts: { passphrase: 'correct horse', iterations: 100000 }, node: false },
  },
  {
    cat: 'security', live: false, id: 'file-decrypt', name: msg('Decrypt File'), in: 'file',
    desc: msg('Decrypt a .blade file made by Encrypt File.'),
    tags: ['aes'],
    opts: [passOpt],
    async run(file, o) {
      return makeFile(/\.blade$/i.test(file.name) ? file.name.slice(0, -6) : `decrypted-${file.name}`, await openBytes(file.bytes, o.passphrase));
    },
    example: { node: false },
  },
];

// ---- PEM, DER and keys ------------------------------------------------------

export const pemEncode = (label, der) => `-----BEGIN ${label}-----\n${toBase64(der).match(/.{1,64}/g).join('\n')}\n-----END ${label}-----\n`;

export function pemBlocks(text) {
  const blocks = [];
  const re = /-----BEGIN ([A-Z0-9 ]+)-----([\s\S]*?)-----END \1-----/g;
  for (const m of text.matchAll(re)) {
    const body = m[2].replace(/\\n/g, '\n').split(/\r?\n/).filter((l) => !/^[\w-]+:/.test(l)).join('');
    blocks.push({ label: m[1], der: fromBase64(body) });
  }
  return blocks;
}

// ---- DER and X.509 reading --------------------------------------------------

function derRead(bytes, offset, end, depth) {
  const bad = () => new ToolError(t('The DER data is damaged or not supported.'));
  if (depth > 40 || offset + 2 > end) throw bad();
  const tag = bytes[offset];
  if ((tag & 31) === 31) throw bad();
  let at = offset + 1;
  let length = bytes[at++];
  if (length & 0x80) {
    const n = length & 0x7f;
    if (!n || n > 4 || at + n > end) throw bad();
    length = 0;
    for (let i = 0; i < n; i++) length = length * 256 + bytes[at++];
  }
  if (at + length > end) throw bad();
  const node = { tag, cls: tag >> 6, number: tag & 31, raw: bytes.subarray(offset, at + length), value: bytes.subarray(at, at + length), next: at + length, children: [] };
  if (tag & 0x20) {
    let child = at;
    while (child < at + length) {
      const c = derRead(bytes, child, at + length, depth + 1);
      node.children.push(c);
      if (node.children.length > 5000) throw bad();
      child = c.next;
    }
  }
  return node;
}

const derParse = (bytes) => derRead(bytes, 0, bytes.length, 0);

function oidText(node) {
  const parts = [];
  let value = 0n;
  for (const b of node?.value.subarray(0, 64) || []) {
    value = (value << 7n) | BigInt(b & 127);
    if (!(b & 128)) {
      if (!parts.length) {
        const first = value < 80n ? value / 40n : 2n;
        parts.push(first, value - first * 40n);
      } else parts.push(value);
      value = 0n;
    }
  }
  return parts.join('.');
}

const OIDS = {
  '2.5.4.3': 'CN', '2.5.4.4': 'SN', '2.5.4.5': 'serialNumber', '2.5.4.6': 'C', '2.5.4.7': 'L', '2.5.4.8': 'ST', '2.5.4.9': 'street', '2.5.4.10': 'O', '2.5.4.11': 'OU',
  '2.5.4.15': 'businessCategory', '2.5.4.17': 'postalCode', '2.5.4.42': 'GN', '2.5.4.97': 'organizationIdentifier', '1.2.840.113549.1.9.1': 'emailAddress', '0.9.2342.19200300.100.1.25': 'DC',
  '1.2.840.113549.1.1.1': 'RSA', '1.2.840.113549.1.1.4': 'md5WithRSA', '1.2.840.113549.1.1.5': 'sha1WithRSA', '1.2.840.113549.1.1.10': 'RSA-PSS',
  '1.2.840.113549.1.1.11': 'sha256WithRSA', '1.2.840.113549.1.1.12': 'sha384WithRSA', '1.2.840.113549.1.1.13': 'sha512WithRSA',
  '1.2.840.10045.2.1': 'EC', '1.2.840.10045.4.1': 'ecdsa-with-SHA1', '1.2.840.10045.4.3.2': 'ecdsa-with-SHA256', '1.2.840.10045.4.3.3': 'ecdsa-with-SHA384', '1.2.840.10045.4.3.4': 'ecdsa-with-SHA512',
  '1.2.840.10045.3.1.7': 'P-256', '1.3.132.0.34': 'P-384', '1.3.132.0.35': 'P-521', '1.3.132.0.10': 'secp256k1',
  '1.3.101.110': 'X25519', '1.3.101.111': 'X448', '1.3.101.112': 'Ed25519', '1.3.101.113': 'Ed448',
  '1.3.6.1.5.5.7.3.1': 'serverAuth', '1.3.6.1.5.5.7.3.2': 'clientAuth', '1.3.6.1.5.5.7.3.3': 'codeSigning', '1.3.6.1.5.5.7.3.4': 'emailProtection', '1.3.6.1.5.5.7.3.8': 'timeStamping', '1.3.6.1.5.5.7.3.9': 'OCSPSigning',
};
const oidName = (node) => { const id = oidText(node); return OIDS[id] || id; };

function derString(node) {
  if (node.number === 30) {
    let out = '';
    for (let i = 0; i + 1 < node.value.length; i += 2) out += String.fromCharCode((node.value[i] << 8) | node.value[i + 1]);
    return out;
  }
  return new TextDecoder().decode(node.value);
}

function derName(node) {
  return node.children.flatMap((set) => set.children.map((pair) => `${oidName(pair.children[0])}=${derString(pair.children[1]).replace(/([,\\])/g, '\\$1')}`)).join(', ');
}

function derTime(node) {
  const s = derString(node);
  const m = /^(\d{2}|\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?Z$/.exec(s);
  if (!m) return s;
  const year = m[1].length === 4 ? m[1] : Number(m[1]) < 50 ? `20${m[1]}` : `19${m[1]}`;
  return `${year}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6] || '00'}Z`;
}

const colonHex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0').toUpperCase()).join(':');

function publicKeyInfo(spki) {
  const [algorithm, bitString] = spki.children;
  const type = oidName(algorithm.children[0]);
  const info = { algorithm: type };
  if (type === 'RSA' || type === 'RSA-PSS') {
    const key = derParse(bitString.value.subarray(1));
    let modulus = key.children[0].value;
    while (modulus.length && modulus[0] === 0) modulus = modulus.subarray(1);
    info.bits = modulus.length ? (modulus.length - 1) * 8 + modulus[0].toString(2).length : 0;
    info.exponent = parseInt(toHex(key.children[1].value.subarray(0, 6)), 16);
  } else if (type === 'EC') info.curve = oidName(algorithm.children[1]);
  return info;
}

function ipText(bytes) {
  if (bytes.length === 4) return bytes.join('.');
  return Array.from({ length: bytes.length / 2 }, (_, i) => ((bytes[2 * i] << 8) | bytes[2 * i + 1]).toString(16)).join(':');
}

function generalName(n) {
  const text = () => new TextDecoder().decode(n.value);
  if (n.number === 1) return `email:${text()}`;
  if (n.number === 2) return `DNS:${text()}`;
  if (n.number === 6) return `URI:${text()}`;
  if (n.number === 7) return `IP:${ipText(n.value)}`;
  return `[${n.number}]`;
}

const KEY_USAGE = ['digitalSignature', 'nonRepudiation', 'keyEncipherment', 'dataEncipherment', 'keyAgreement', 'keyCertSign', 'cRLSign', 'encipherOnly', 'decipherOnly'];

function extensions(list, out) {
  for (const ext of list.children) {
    const id = oidText(ext.children[0]);
    const critical = ext.children.length === 3 && ext.children[1].value[0] !== 0;
    let body;
    try { body = derParse(ext.children.at(-1).value); } catch { continue; }
    if (id === '2.5.29.17') out.subjectAltNames = body.children.map(generalName);
    else if (id === '2.5.29.15') {
      out.keyUsage = KEY_USAGE.filter((_, i) => body.value[1 + (i >> 3)] & (0x80 >> (i % 8)));
    } else if (id === '2.5.29.37') out.extendedKeyUsage = body.children.map(oidName);
    else if (id === '2.5.29.19') {
      const ca = body.children.some((c) => c.number === 1 && c.value[0] !== 0);
      const pathLength = body.children.find((c) => c.number === 2);
      out.basicConstraints = { ca, ...(pathLength ? { pathLength: pathLength.value[0] } : {}), critical };
    } else if (id === '2.5.29.14') out.subjectKeyId = colonHex(body.value);
    else if (id === '2.5.29.35') {
      const keyId = body.children.find((c) => c.cls === 2 && c.number === 0);
      if (keyId) out.authorityKeyId = colonHex(keyId.value);
    }
  }
  return out;
}

async function fingerprints(der) {
  const digest = async (name) => colonHex(new Uint8Array(await subtle().digest(name, der)));
  return { 'SHA-256': await digest('SHA-256'), 'SHA-1': await digest('SHA-1') };
}

export async function inspectDer(label, der) {
  if (/ENCRYPTED/.test(label)) return { type: label, encrypted: true };
  if (label === 'OPENSSH PRIVATE KEY') return { type: label, bytes: der.length };
  try {
    const root = derParse(der);
    if (/CERTIFICATE REQUEST$/.test(label)) {
      const [, subject, spki, attributes] = root.children[0].children;
      const out = { type: label, subject: derName(subject), publicKey: publicKeyInfo(spki), signatureAlgorithm: oidName(root.children[1].children[0]) };
      for (const attribute of attributes?.children || []) {
        if (oidText(attribute.children[0]) === '1.2.840.113549.1.9.14') extensions(attribute.children[1].children[0], out);
      }
      return out;
    }
    if (/CERTIFICATE$/.test(label)) {
      const fields = [...root.children[0].children];
      const version = fields[0].cls === 2 ? fields.shift().children[0].value[0] + 1 : 1;
      const [serial, , issuer, validity, subject, spki, ...rest] = fields;
      const notAfter = derTime(validity.children[1]);
      const out = {
        type: label, version, serialNumber: colonHex(serial.value),
        subject: derName(subject), issuer: derName(issuer),
        notBefore: derTime(validity.children[0]), notAfter,
        expired: Date.parse(notAfter) < Date.now(),
        selfIssued: derName(subject) === derName(issuer),
        publicKey: publicKeyInfo(spki), signatureAlgorithm: oidName(root.children[1].children[0]),
      };
      const wrapper = rest.find((r) => r.cls === 2 && r.number === 3);
      if (wrapper) extensions(wrapper.children[0], out);
      out.fingerprints = await fingerprints(der);
      return out;
    }
    if (label === 'PUBLIC KEY') return { type: label, publicKey: publicKeyInfo(root), fingerprints: await fingerprints(der) };
    if (label === 'PRIVATE KEY') {
      const algorithm = root.children[1];
      const type = oidName(algorithm.children[0]);
      return { type: label, algorithm: type, ...(type === 'EC' ? { curve: oidName(algorithm.children[1]) } : {}) };
    }
    return { type: label, bytes: der.length };
  } catch (error) {
    if (error instanceof ToolError) throw error;
    throw new ToolError(t('The DER data is damaged or not supported.'));
  }
}

/** The WebCrypto import parameters for a PKCS#8 or SPKI key. */
function keyAlgorithm(label, der) {
  const root = derParse(der);
  const algorithm = (label === 'PUBLIC KEY' ? root.children[0] : root.children[1]);
  const type = algorithm && oidName(algorithm.children[0]);
  const signing = { publicUsages: ['verify'], privateUsages: ['sign'] };
  if (type === 'RSA') return { params: { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, ...signing };
  if (type === 'EC') return { params: { name: 'ECDSA', namedCurve: oidName(algorithm.children[1]) }, ...signing };
  if (type === 'Ed25519') return { params: { name: type }, ...signing };
  if (type === 'X25519') return { params: { name: type }, publicUsages: [], privateUsages: ['deriveBits'] };
  throw new ToolError(t('That key could not be read.'));
}

function sshString(bytes) {
  const length = new Uint8Array(4);
  new DataView(length.buffer).setUint32(0, bytes.length);
  return concat(length, bytes);
}

const sshInt = (bytes) => sshString(bytes[0] & 0x80 ? concat(new Uint8Array(1), bytes) : bytes);

function sshPublicKey(jwk, comment) {
  let type;
  let blob;
  if (jwk.kty === 'RSA') {
    type = 'ssh-rsa';
    blob = concat(sshString(utf8(type)), sshInt(fromBase64(jwk.e)), sshInt(fromBase64(jwk.n)));
  } else if (jwk.crv === 'Ed25519') {
    type = 'ssh-ed25519';
    blob = concat(sshString(utf8(type)), sshString(fromBase64(jwk.x)));
  } else if (jwk.kty === 'EC' && /^P-(256|384|521)$/.test(jwk.crv)) {
    const curve = `nistp${jwk.crv.slice(2)}`;
    type = `ecdsa-sha2-${curve}`;
    blob = concat(sshString(utf8(type)), sshString(utf8(curve)), sshString(concat(Uint8Array.of(4), fromBase64(jwk.x), fromBase64(jwk.y))));
  } else return null;
  return `${type} ${toBase64(blob)}${comment ? ` ${comment.replace(/[\r\n]/g, ' ')}` : ''}`;
}

const keyOutputOpt = { id: 'output', type: 'select', label: L.output, default: 'pem', choices: [['pem', 'PEM (PKCS#8 + SPKI)'], ['jwk', 'JWK (JSON)'], ['ssh', msg('PEM private key + OpenSSH public key')], ['files', msg('Download as files')]] };
const commentOpt = { id: 'comment', type: 'text', label: msg('OpenSSH key comment'), default: 'user@example.com' };

async function generateKeys(algorithm, usages, o, prefix) {
  let pair;
  try {
    pair = await subtle().generateKey(algorithm, true, usages);
  } catch {
    throw new ToolError(t('This browser cannot generate that kind of key.'));
  }
  const jwkPublic = await subtle().exportKey('jwk', pair.publicKey);
  if (o.output === 'jwk') return JSON.stringify({ publicKey: jwkPublic, privateKey: await subtle().exportKey('jwk', pair.privateKey) }, null, 2);
  const privatePem = pemEncode('PRIVATE KEY', new Uint8Array(await subtle().exportKey('pkcs8', pair.privateKey)));
  const publicPem = pemEncode('PUBLIC KEY', new Uint8Array(await subtle().exportKey('spki', pair.publicKey)));
  const ssh = sshPublicKey(jwkPublic, o.comment || '');
  if (o.output === 'ssh') {
    if (!ssh) throw new ToolError(t('This key type has no OpenSSH form.'));
    return `${privatePem}\n${ssh}\n`;
  }
  if (o.output === 'files') {
    return [makeFile(`${prefix}-private.pem`, privatePem, 'application/x-pem-file'), makeFile(`${prefix}-public.pem`, publicPem, 'application/x-pem-file'),
      ...(ssh ? [makeFile(`${prefix}.pub`, `${ssh}\n`, 'text/plain')] : [])];
  }
  return `${privatePem}\n${publicPem}`;
}

const keyBase = { cat: 'security', in: 'none', live: false };

const keyTools = [
  {
    ...keyBase, id: 'rsa-key-generate', name: msg('RSA Key Pair Generator'), desc: msg('Generate an RSA key pair on your device as PEM, JWK or OpenSSH.'),
    tags: ['public key', 'private key', 'pem', 'rs256', 'ssh-keygen'],
    opts: [
      { id: 'size', type: 'select', label: msg('Key size (bits)'), default: '2048', choices: ['2048', '3072', '4096'] },
      { id: 'use', type: 'select', label: msg('Used for'), default: 'sign', choices: [['sign', msg('Signing')], ['pss', msg('Signing (PSS)')], ['encrypt', msg('Encryption (OAEP)')]] },
      keyOutputOpt, commentOpt,
    ],
    run(_, o) {
      const name = { sign: 'RSASSA-PKCS1-v1_5', pss: 'RSA-PSS', encrypt: 'RSA-OAEP' }[o.use];
      return generateKeys({ name, modulusLength: Number(o.size), publicExponent: Uint8Array.of(1, 0, 1), hash: 'SHA-256' },
        o.use === 'encrypt' ? ['encrypt', 'decrypt'] : ['sign', 'verify'], o, 'rsa');
    },
    example: { match: /BEGIN PRIVATE KEY[\s\S]*BEGIN PUBLIC KEY/ },
  },
  {
    ...keyBase, id: 'ecdsa-key-generate', name: msg('ECDSA Key Pair Generator'), desc: msg('Generate an elliptic-curve key pair (P-256, P-384 or P-521).'),
    tags: ['elliptic curve', 'es256', 'ecdh', 'pem'],
    opts: [
      { id: 'curve', type: 'select', label: msg('Curve'), default: 'P-256', choices: ['P-256', 'P-384', 'P-521'] },
      { id: 'use', type: 'select', label: msg('Used for'), default: 'sign', choices: [['sign', msg('Signing')], ['derive', msg('Key agreement (ECDH)')]] },
      keyOutputOpt, commentOpt,
    ],
    run: (_, o) => generateKeys({ name: o.use === 'sign' ? 'ECDSA' : 'ECDH', namedCurve: o.curve }, o.use === 'sign' ? ['sign', 'verify'] : ['deriveBits'], o, 'ec'),
    example: { match: /BEGIN PRIVATE KEY[\s\S]*BEGIN PUBLIC KEY/ },
  },
  {
    ...keyBase, id: 'ed25519-key-generate', name: msg('Ed25519 Key Pair Generator'), desc: msg('Generate an Ed25519 signing or X25519 key-agreement pair.'),
    tags: ['x25519', 'eddsa', 'ssh-ed25519', 'ssh key'],
    opts: [
      { id: 'type', type: 'select', label: msg('Key type'), default: 'Ed25519', choices: ['Ed25519', 'X25519'] },
      keyOutputOpt, commentOpt,
    ],
    run: (_, o) => generateKeys({ name: o.type }, o.type === 'Ed25519' ? ['sign', 'verify'] : ['deriveBits'], o, o.type.toLowerCase()),
    example: { opts: { output: 'ssh' }, match: /ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI/ },
  },
  {
    cat: 'security', id: 'secret-key-generate', name: msg('Secret Key Generator'), in: 'none', live: false,
    desc: msg('Random keys for API secrets, session cookies, JWT signing and AES.'),
    tags: ['api key', 'random token', 'session secret', 'hex key', 'app key'],
    opts: [
      { id: 'bytes', type: 'int', label: msg('Key length (bytes)'), default: 32, min: 1, max: 1024 },
      { id: 'format', type: 'select', label: L.output, default: 'base64url', choices: [['hex', msg('Hex')], ['base64', 'Base64'], ['base64url', 'Base64url'], ['base32', 'Base32']] },
      { id: 'prefix', type: 'text', label: msg('Prefix'), default: '' },
      { id: 'count', type: 'int', label: L.count, default: 1, min: 1, max: 100 },
    ],
    run: (_, o) => Array.from({ length: o.count }, () => {
      const b = randomBytes(o.bytes);
      return o.prefix + (o.format === 'hex' ? toHex(b) : o.format === 'base64' ? toBase64(b) : o.format === 'base32' ? base32Encode(b, 'rfc4648', false) : toBase64Url(b));
    }).join('\n'),
    example: { match: /^[A-Za-z0-9_-]{43}$/ },
  },
  {
    cat: 'security', id: 'pem-inspect', name: msg('Certificate & PEM Inspector'), eachLine: false,
    desc: msg('Read X.509 certificates, signing requests and keys in PEM form.'),
    tags: ['x509', 'ssl certificate', 'tls', 'csr', 'decode certificate', 'openssl'],
    async run(input) {
      const blocks = pemBlocks(need(input.trim(), t('Paste a PEM block that starts with -----BEGIN.')));
      if (!blocks.length) throw new ToolError(t('Paste a PEM block that starts with -----BEGIN.'));
      const out = [];
      for (const block of blocks.slice(0, 20)) out.push(await inspectDer(block.label, block.der));
      return JSON.stringify(out.length === 1 ? out[0] : out, null, 2);
    },
    example: { in: '-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAGb9ECWmEzf6FQbrBZ9w7lshQhqowtrbLDFw4rXAxZuE=\n-----END PUBLIC KEY-----', match: /"Ed25519"/ },
  },
  {
    cat: 'security', id: 'pem-to-der', name: msg('PEM to DER'), eachLine: false,
    desc: msg('Convert a PEM certificate or key to a binary DER file.'), tags: ['certificate convert', 'crt', 'cer'],
    run(input) {
      const blocks = pemBlocks(input);
      if (!blocks.length) throw new ToolError(t('Paste a PEM block that starts with -----BEGIN.'));
      const files = blocks.slice(0, 20).map((b, i) => makeFile(`${b.label.toLowerCase().replace(/ /g, '-')}${i ? `-${i + 1}` : ''}.der`, b.der));
      return files.length === 1 ? files[0] : files;
    },
    example: { in: '-----BEGIN DATA-----\naGk=\n-----END DATA-----', out: 'hi' },
  },
  {
    cat: 'security', id: 'der-to-pem', name: msg('DER to PEM'), in: 'file',
    desc: msg('Convert a binary DER certificate or key file to PEM.'), tags: ['certificate convert', 'crt', 'cer'],
    opts: [{ id: 'label', type: 'select', label: msg('PEM label'), default: 'CERTIFICATE', choices: ['CERTIFICATE', 'PUBLIC KEY', 'PRIVATE KEY', 'RSA PRIVATE KEY', 'RSA PUBLIC KEY', 'EC PRIVATE KEY', 'CERTIFICATE REQUEST', 'X509 CRL'] }],
    run(file, o) {
      if (file.bytes[0] !== 0x30) throw new ToolError(t('That does not look like a DER file.'));
      return pemEncode(o.label, file.bytes);
    },
    example: { in: '0\u0003abc', match: /BEGIN CERTIFICATE-----\nMANhYmM=\n/ },
  },
  {
    cat: 'security', id: 'pem-to-jwk', name: msg('PEM to JWK'), eachLine: false,
    desc: msg('Convert a PKCS#8 private key or SPKI public key to a JSON Web Key.'), tags: ['jwks', 'json web key'],
    async run(input) {
      const [block] = pemBlocks(input);
      if (!block || !['PUBLIC KEY', 'PRIVATE KEY'].includes(block.label)) throw new ToolError(t('Paste a "PUBLIC KEY" or "PRIVATE KEY" PEM block.'));
      const info = keyAlgorithm(block.label, block.der);
      const isPublic = block.label === 'PUBLIC KEY';
      try {
        const key = await subtle().importKey(isPublic ? 'spki' : 'pkcs8', block.der, info.params, true, isPublic ? info.publicUsages : info.privateUsages);
        // The algorithm and usage fields are left out so the key is not tied to one use.
        const { key_ops: _ops, ext: _ext, alg: _alg, ...jwk } = await subtle().exportKey('jwk', key);
        return JSON.stringify(jwk, null, 2);
      } catch {
        throw new ToolError(t('That key could not be read.'));
      }
    },
    example: { in: '-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAGb9ECWmEzf6FQbrBZ9w7lshQhqowtrbLDFw4rXAxZuE=\n-----END PUBLIC KEY-----', match: /"crv": "Ed25519"/ },
  },
  {
    cat: 'security', id: 'jwk-to-pem', name: msg('JWK to PEM'), eachLine: false,
    desc: msg('Convert a JSON Web Key (RSA, EC or Ed25519) to PEM.'), tags: ['jwks', 'json web key'],
    async run(input) {
      let jwk;
      try { jwk = JSON.parse(input); } catch { throw new ToolError(t('That is not valid JSON.')); }
      if (Array.isArray(jwk?.keys)) [jwk] = jwk.keys;
      const params = jwk?.kty === 'RSA' ? { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }
        : jwk?.kty === 'EC' ? { name: 'ECDSA', namedCurve: jwk.crv }
          : jwk?.kty === 'OKP' && ['Ed25519', 'X25519'].includes(jwk.crv) ? { name: jwk.crv } : null;
      if (!params) throw new ToolError(t('That JWK key type is not supported.'));
      const isPrivate = !!jwk.d;
      const { alg: _alg, key_ops: _ops, use: _use, ext: _ext, ...clean } = jwk;
      const usages = params.name === 'X25519' ? (isPrivate ? ['deriveBits'] : []) : [isPrivate ? 'sign' : 'verify'];
      try {
        const key = await subtle().importKey('jwk', clean, params, true, usages);
        return pemEncode(isPrivate ? 'PRIVATE KEY' : 'PUBLIC KEY', new Uint8Array(await subtle().exportKey(isPrivate ? 'pkcs8' : 'spki', key)));
      } catch {
        throw new ToolError(t('That key could not be read.'));
      }
    },
    example: { in: '{"kty":"OKP","crv":"Ed25519","x":"Gb9ECWmEzf6FQbrBZ9w7lshQhqowtrbLDFw4rXAxZuE"}', match: /MCowBQYDK2VwAyEAGb9ECWmEzf6FQbrBZ9w7lshQhqowtrbLDFw4rXAxZuE=/ },
  },
  {
    cat: 'security', id: 'ssh-fingerprint', name: msg('SSH Key Fingerprint'),
    desc: msg('Show the SHA-256 and MD5 fingerprints of an OpenSSH public key.'), tags: ['authorized_keys', 'known_hosts'],
    async run(input) {
      const m = /(?:^|\s)((?:ssh-|ecdsa-|sk-)[\w@.-]+)\s+(AAAA[A-Za-z0-9+/]+=*)(?:[ \t]+(.*))?/.exec(input.trim());
      if (!m) throw new ToolError(t('Paste an OpenSSH public key, such as "ssh-ed25519 AAAA…".'));
      const blob = fromBase64(m[2]);
      const sha = new Uint8Array(await subtle().digest('SHA-256', blob));
      const { md5 } = await import('hash-wasm');
      return `SHA256:${noPad(sha)}\nMD5:${(await md5(blob)).match(/../g).join(':')}\n${m[1]}${m[3] ? ` ${m[3].trim()}` : ''}`;
    },
    example: { in: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIBm/RAlphM3+hUG6wWfcO5bIUIaqMLa2ywxcOK1wMWbh me@example.com', match: /^SHA256:[A-Za-z0-9+/]{43}\nMD5:/ },
  },
];

// ---- JSON Web Tokens --------------------------------------------------------

function jwtParts(token) {
  const clean = token.trim().replace(/^(authorization:\s*)?bearer\s+/i, '').replace(/\s+/g, '');
  const parts = clean.split('.');
  if (parts.length === 5) throw new ToolError(t('This is an encrypted token (JWE). Only signed tokens can be read.'));
  if (parts.length !== 3) throw new ToolError(t('A JWT has three parts separated by dots.'));
  const read = (s) => {
    try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(fromBase64(s))); } catch { throw new ToolError(t('The token contains invalid Base64 or JSON.')); }
  };
  const header = read(parts[0]);
  if (!header || typeof header !== 'object') throw new ToolError(t('The token contains invalid Base64 or JSON.'));
  return { header, payload: read(parts[1]), signature: parts[2], signed: `${parts[0]}.${parts[1]}` };
}

const isoTime = (seconds) => {
  const d = new Date(seconds * 1000);
  return Number.isNaN(d.getTime()) ? String(seconds) : d.toISOString().replace('.000Z', 'Z');
};

function timeProblem(payload) {
  const now = Date.now() / 1000;
  if (typeof payload?.exp === 'number' && payload.exp < now) return t('The token expired at {time}.', { time: isoTime(payload.exp) });
  if (typeof payload?.nbf === 'number' && payload.nbf > now) return t('The token is not valid before {time}.', { time: isoTime(payload.nbf) });
  return '';
}

const JWT_ALGS = ['HS256', 'HS384', 'HS512', 'RS256', 'RS384', 'RS512', 'PS256', 'PS384', 'PS512', 'ES256', 'ES384', 'ES512', 'EdDSA'];

function jwtAlgorithm(alg) {
  const hash = `SHA-${alg.slice(2)}`;
  if (alg.startsWith('HS')) return { importAs: { name: 'HMAC', hash }, use: { name: 'HMAC' } };
  if (alg.startsWith('RS')) return { importAs: { name: 'RSASSA-PKCS1-v1_5', hash }, use: { name: 'RSASSA-PKCS1-v1_5' } };
  if (alg.startsWith('PS')) return { importAs: { name: 'RSA-PSS', hash }, use: { name: 'RSA-PSS', saltLength: Number(alg.slice(2)) / 8 } };
  if (alg.startsWith('ES')) {
    const namedCurve = { ES256: 'P-256', ES384: 'P-384', ES512: 'P-521' }[alg];
    return { importAs: { name: 'ECDSA', namedCurve }, use: { name: 'ECDSA', hash: alg === 'ES512' ? 'SHA-512' : hash } };
  }
  return { importAs: { name: 'Ed25519' }, use: { name: 'Ed25519' } };
}

async function jwtKey(alg, text, usage, secretEncoding) {
  const { importAs } = jwtAlgorithm(alg);
  const trimmed = text.trim();
  if (!trimmed) throw new ToolError(usage === 'sign' ? t('Enter a secret or private key.') : t('Enter a secret or public key.'));
  const looksAsymmetric = trimmed.includes('-----BEGIN') || /^\{[\s\S]*"kty"\s*:\s*"(RSA|EC|OKP)"/.test(trimmed);
  try {
    if (alg.startsWith('HS')) {
      // Accepting a public key as an HMAC secret is the classic algorithm-confusion forgery.
      if (looksAsymmetric) throw new ToolError(t('A public or private key cannot be used as an HMAC secret.'));
      let raw;
      if (trimmed.startsWith('{') && /"kty"\s*:\s*"oct"/.test(trimmed)) raw = fromBase64(JSON.parse(trimmed).k);
      else raw = keyBytes(secretEncoding === 'text' ? text : trimmed, secretEncoding);
      return await subtle().importKey('raw', raw, importAs, false, [usage]);
    }
    if (trimmed.startsWith('{')) {
      let jwk = JSON.parse(trimmed);
      if (Array.isArray(jwk.keys)) [jwk] = jwk.keys;
      const { alg: _alg, key_ops: _ops, use: _use, ext: _ext, ...clean } = jwk;
      return await subtle().importKey('jwk', clean, importAs, false, [usage]);
    }
    const [block] = pemBlocks(trimmed);
    const wanted = usage === 'sign' ? 'PRIVATE KEY' : 'PUBLIC KEY';
    if (block?.label !== wanted) throw new ToolError(t('This algorithm needs a PEM block labelled "{label}", or a JWK.', { label: wanted }));
    return await subtle().importKey(usage === 'sign' ? 'pkcs8' : 'spki', block.der, importAs, false, [usage]);
  } catch (error) {
    if (error instanceof ToolError) throw error;
    throw new ToolError(t('That key does not work with {algorithm}.', { algorithm: alg }));
  }
}

const jwtKeyOpt = { id: 'key', type: 'textarea', label: msg('Secret, PEM key or JWK'), default: '', secret: true };
const secretEncodingOpt = { ...keyEncodingOpt, label: msg('Secret format') };
const SAMPLE_JWT = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4gRG9lIiwiaWF0IjoxNTE2MjM5MDIyfQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c';

const jwtTools = [
  {
    cat: 'security', id: 'jwt-decode', name: msg('JWT Decoder'),
    desc: msg('Read the header and claims of a JSON Web Token. Decoding does not verify it.'),
    tags: ['json web token', 'bearer token', 'claims', 'jwt parser'],
    opts: [{ id: 'part', type: 'select', label: msg('Show'), default: 'all', choices: [['all', msg('Everything')], ['header', msg('Header')], ['payload', msg('Payload')]] }],
    run(input, o) {
      const { header, payload, signature } = jwtParts(input);
      return JSON.stringify(o.part === 'all' ? { header, payload, signature } : o.part === 'header' ? header : payload, null, 2);
    },
    view(el, output, o, { h, input }) {
      if (typeof input !== 'string') return;
      let parts;
      try { parts = jwtParts(input.split('\n')[0]); } catch { return; }
      const names = { iat: t('Issued at'), nbf: t('Not before'), exp: t('Expires'), auth_time: t('Signed in at') };
      const rows = Object.keys(names).filter((k) => typeof parts.payload?.[k] === 'number')
        .map((k) => h('tr', h('th', `${names[k]} (${k})`), h('td', isoTime(parts.payload[k]))));
      if (rows.length) el.append(h('div.table-wrap', h('table', h('tbody', rows))));
      const problem = timeProblem(parts.payload);
      if (problem) el.append(h('div.status.error', problem));
      if (String(parts.header.alg).toLowerCase() === 'none') el.append(h('div.status.error', t('This token is unsigned (alg "none"). Never trust it.')));
    },
    example: { in: SAMPLE_JWT, match: /"name": "John Doe"/ },
  },
  {
    cat: 'security', id: 'jwt-sign', name: msg('JWT Sign'), eachLine: false,
    desc: msg('Create a signed JSON Web Token from a JSON payload.'),
    tags: ['json web token', 'create jwt', 'hs256', 'rs256', 'es256'],
    opts: [
      { id: 'algorithm', type: 'select', label: L.algorithm, default: 'HS256', choices: JWT_ALGS },
      jwtKeyOpt, secretEncodingOpt,
      { id: 'expires', type: 'int', label: msg('Expires in (seconds, 0 = leave as is)'), default: 0, min: 0, max: 315360000 },
      { id: 'iat', type: 'bool', label: msg('Add the issued-at time'), default: false },
      { id: 'kid', type: 'text', label: msg('Key ID (optional)'), default: '' },
    ],
    async run(input, o) {
      let payload;
      try { payload = JSON.parse(input); } catch { throw new ToolError(t('That is not valid JSON.')); }
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new ToolError(t('The payload must be a JSON object.'));
      const now = Math.floor(Date.now() / 1000);
      if (o.iat) payload.iat = now;
      if (o.expires) payload.exp = now + o.expires;
      const header = { alg: o.algorithm, typ: 'JWT', ...(o.kid ? { kid: o.kid } : {}) };
      const key = await jwtKey(o.algorithm, o.key, 'sign', o.keyEncoding);
      const body = `${toBase64Url(utf8(JSON.stringify(header)))}.${toBase64Url(utf8(JSON.stringify(payload)))}`;
      const signature = await subtle().sign(jwtAlgorithm(o.algorithm).use, key, utf8(body));
      return `${body}.${toBase64Url(new Uint8Array(signature))}`;
    },
    example: { in: '{"sub":"1234567890","name":"John Doe","iat":1516239022}', opts: { key: 'your-256-bit-secret' }, out: SAMPLE_JWT },
  },
  {
    cat: 'security', id: 'jwt-verify', name: msg('JWT Verify'),
    desc: msg('Check a JWT signature with a secret or public key, and check its expiry.'),
    tags: ['json web token', 'validate jwt', 'signature'],
    opts: [
      jwtKeyOpt,
      { id: 'algorithm', type: 'select', label: L.algorithm, default: 'HS256', choices: JWT_ALGS },
      secretEncodingOpt,
    ],
    async run(input, o) {
      const { header, payload, signature, signed } = jwtParts(input);
      // The algorithm comes from you, never from the token.
      if (header.alg !== o.algorithm) throw new ToolError(t('The token says its algorithm is "{actual}", not {expected}.', { actual: String(header.alg).slice(0, 20), expected: o.algorithm }));
      const key = await jwtKey(o.algorithm, o.key, 'verify', o.keyEncoding);
      let ok = false;
      try { ok = await subtle().verify(jwtAlgorithm(o.algorithm).use, key, fromBase64(signature), utf8(signed)); } catch { ok = false; }
      if (!ok) throw new ToolError(t('Invalid signature.'));
      const problem = timeProblem(payload);
      return `✓ ${t('The signature is valid.')}${problem ? `\n⚠ ${problem}` : ''}\n${JSON.stringify(payload, null, 2)}`;
    },
    example: { in: SAMPLE_JWT, opts: { key: 'your-256-bit-secret' }, match: /^✓[\s\S]*John Doe/ },
  },
];

// ---- one-time passwords -----------------------------------------------------

export async function hotp(secretBytes, counter, digits = 6, hash = 'SHA-1') {
  const message = new Uint8Array(8);
  new DataView(message.buffer).setBigUint64(0, BigInt(counter));
  const key = await subtle().importKey('raw', secretBytes, { name: 'HMAC', hash }, false, ['sign']);
  const mac = new Uint8Array(await subtle().sign('HMAC', key, message));
  const offset = mac.at(-1) & 15;
  const value = (((mac[offset] & 127) << 24) | (mac[offset + 1] << 16) | (mac[offset + 2] << 8) | mac[offset + 3]) >>> 0;
  return String(value % 10 ** digits).padStart(digits, '0');
}

function parseOtp(input, o) {
  const text = need(input.trim(), t('Paste a Base32 secret or an otpauth:// link.'));
  const config = { secret: text, digits: Number(o.digits), period: o.period, hash: o.algorithm, counter: null };
  if (/^otpauth:\/\//i.test(text)) {
    let u;
    try { u = new URL(text); } catch { throw new ToolError(t('That otpauth:// link is not valid.')); }
    const q = u.searchParams;
    config.secret = q.get('secret') || '';
    if (['6', '7', '8'].includes(q.get('digits'))) config.digits = Number(q.get('digits'));
    const period = Number(q.get('period'));
    if (Number.isInteger(period) && period > 0 && period <= 3600) config.period = period;
    const algorithm = String(q.get('algorithm') || '').toUpperCase().replace(/^SHA-?/, 'SHA-');
    if (['SHA-1', 'SHA-256', 'SHA-512'].includes(algorithm)) config.hash = algorithm;
    if (u.host.toLowerCase() === 'hotp') config.counter = Math.max(0, Math.trunc(Number(q.get('counter')) || 0));
  }
  const bytes = base32Decode(config.secret.replace(/[\s-]/g, ''));
  if (!bytes.length) throw new ToolError(t('Paste a Base32 secret or an otpauth:// link.'));
  return { ...config, bytes };
}

const otpOpts = [
  { id: 'digits', type: 'select', label: msg('Digits'), default: '6', choices: ['6', '7', '8'] },
  { id: 'period', type: 'int', label: msg('Period (seconds)'), default: 30, min: 1, max: 3600 },
  { id: 'algorithm', type: 'select', label: L.algorithm, default: 'SHA-1', choices: ['SHA-1', 'SHA-256', 'SHA-512'] },
];

const otpTools = [
  {
    cat: 'security', id: 'totp-generate', name: msg('TOTP Code Generator'),
    desc: msg('Show the current two-factor code for a Base32 secret or otpauth:// link.'),
    tags: ['2fa', 'otp', 'mfa', 'authenticator', 'hotp', 'rfc 6238'],
    opts: [...otpOpts, { id: 'time', type: 'int', label: msg('Unix time (0 = now)'), default: 0, min: 0, max: 99999999999 }, { id: 'detail', type: 'bool', label: msg('Show previous, next and time left'), default: false }],
    async run(input, o) {
      const c = parseOtp(input, o);
      if (c.counter !== null) return hotp(c.bytes, c.counter, c.digits, c.hash);
      const now = o.time || Math.floor(Date.now() / 1000);
      const step = Math.floor(now / c.period);
      const code = await hotp(c.bytes, step, c.digits, c.hash);
      if (!o.detail) return code;
      return `${t('Current code')}: ${code}\n${t('Previous')}: ${await hotp(c.bytes, Math.max(0, step - 1), c.digits, c.hash)}\n${t('Next')}: ${await hotp(c.bytes, step + 1, c.digits, c.hash)}\n${t('Seconds left')}: ${c.period - (now % c.period)}`;
    },
    // RFC 6238 appendix B.
    example: { in: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', opts: { digits: '8', time: 59 }, out: '94287082' },
  },
  {
    cat: 'security', id: 'totp-secret-generate', name: msg('2FA Secret Generator'), in: 'none', live: false,
    desc: msg('Make a new TOTP secret and the otpauth:// link for an authenticator app.'),
    tags: ['2fa setup', 'otpauth', 'qr', 'authenticator'],
    opts: [
      { id: 'issuer', type: 'text', label: msg('Service name'), default: 'Example' },
      { id: 'account', type: 'text', label: msg('Account name'), default: 'user@example.com' },
      ...otpOpts,
      { id: 'bytes', type: 'int', label: msg('Key length (bytes)'), default: 20, min: 10, max: 64 },
      { id: 'uriOnly', type: 'bool', label: msg('Output only the link'), default: false },
    ],
    run(_, o) {
      const secret = base32Encode(randomBytes(o.bytes), 'rfc4648', false);
      const issuer = encodeURIComponent(o.issuer.toWellFormed());
      const uri = `otpauth://totp/${issuer}${issuer ? ':' : ''}${encodeURIComponent(o.account.toWellFormed())}?secret=${secret}${issuer ? `&issuer=${issuer}` : ''}&algorithm=${o.algorithm.replace('-', '')}&digits=${o.digits}&period=${o.period}`;
      return o.uriOnly ? uri : `${t('Secret')}: ${secret}\n${uri}`;
    },
    example: { opts: { uriOnly: true }, match: /^otpauth:\/\/totp\/Example:user%40example\.com\?secret=[A-Z2-7]{32}&/ },
  },
];

// ---- passwords --------------------------------------------------------------

const SETS = { lower: 'abcdefghijklmnopqrstuvwxyz', upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', digits: '0123456789' };
const AMBIGUOUS = /[0O1lI|`'"]/g;

const COMMON = new Set(('123456 123456789 12345678 password qwerty 12345 qwerty123 1q2w3e 111111 123123 1234567890 1234567 abc123 password1 iloveyou admin welcome monkey login princess dragon letmein sunshine master football baseball shadow superman michael trustno1 000000 654321 123321 666666 121212 qwertyuiop passw0rd starwars whatever freedom computer secret summer winter spring autumn hello charlie donald batman access flower hottie loveme zaq12wsx 1qaz2wsx qazwsx asdfgh asdfghjkl zxcvbnm zxcvbn changeme default root toor test guest user pass love ninja mustang jordan hunter buster soccer harley ranger pepper ginger cookie cheese killer george summer1 andrew thomas jessica jennifer joshua matthew daniel qwer1234 q1w2e3r4 aa123456 google lovely nicole ashley babygirl chocolate').split(' '));

const KEYBOARD = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm', '1234567890', 'abcdefghijklmnopqrstuvwxyz', 'qazwsxedcrfvtgbyhnujmikolp', '1qaz2wsx3edc4rfv5tgb6yhn'];

/** A conservative guess count in bits: common words and runs are worth far less than random characters. */
export function estimateStrength(input) {
  // Capped so the pattern checks stay fast on very long input.
  const password = input.slice(0, 512);
  const chars = [...password];
  const lower = password.toLowerCase();
  const plain = lower.replace(/[@4]/g, 'a').replace(/3/g, 'e').replace(/[1!]/g, 'i').replace(/0/g, 'o').replace(/[$5]/g, 's').replace(/7/g, 't');
  let pool = 0;
  if (/[a-z]/.test(password)) pool += 26;
  if (/[A-Z]/.test(password)) pool += 26;
  if (/\d/.test(password)) pool += 10;
  if (/[ -/:-@[-`{-~]/.test(password)) pool += 33;
  if (/[^\x20-\x7e]/.test(password)) pool += 100;
  const perChar = Math.log2(pool || 1);
  const warnings = new Set();
  const stem = lower.replace(/[\d!@#$%^&*.?_-]+$/, '');
  if (COMMON.has(lower) || COMMON.has(plain)) return { bits: Math.min(10, chars.length * perChar), warnings: ['common'] };
  const words = new Set([...WORDS, ...[...COMMON].filter((w) => /^[a-z]{4,}$/.test(w))]);
  let bits = 0;
  const limited = chars.slice(0, 256);
  for (let i = 0; i < limited.length;) {
    // The longest known word starting here.
    let used = 0;
    for (let n = Math.min(12, plain.length - i); n >= 4; n--) {
      const piece = plain.slice(i, i + n);
      if (words.has(piece) || (words.has(lower.slice(i, i + n)))) { used = n; break; }
    }
    if (used) {
      bits += 11 + (/[A-Z]/.test(password.slice(i, i + used)) ? 1 : 0);
      warnings.add('word');
      i += used;
      continue;
    }
    let repeat = 1;
    while (i + repeat < limited.length && limited[i + repeat] === limited[i]) repeat++;
    if (repeat >= 3) { bits += perChar + Math.log2(repeat); warnings.add('repeat'); i += repeat; continue; }
    let run = 0;
    for (const row of KEYBOARD) {
      for (const line of [row, [...row].reverse().join('')]) {
        let n = 0;
        while (n < lower.length - i && line.includes(lower.slice(i, i + n + 1))) n++;
        run = Math.max(run, n);
      }
    }
    if (run >= 4) { bits += perChar + Math.log2(run) + 2; warnings.add('sequence'); i += run; continue; }
    bits += perChar;
    i++;
  }
  bits += Math.max(0, chars.length - limited.length) * perChar;
  if (/(19|20)\d\d/.test(password)) { bits -= Math.min(bits, Math.max(0, 4 * perChar - 8)); warnings.add('year'); }
  if (COMMON.has(stem)) { bits = Math.min(bits, 12 + (password.length - stem.length) * 3.3); warnings.add('common'); }
  const block = /^(.+?)\1+$/.exec(password);
  if (block) { bits = Math.min(bits, [...block[1]].length * perChar + Math.log2(password.length / block[1].length)); warnings.add('repeat'); }
  if (chars.length < 12) warnings.add('short');
  return { bits: Math.max(0, bits), warnings: [...warnings] };
}

function duration(seconds) {
  if (seconds < 1) return t('less than a second');
  if (seconds < 60) return t('{count} seconds', { count: Math.round(seconds) });
  if (seconds < 3600) return t('{count} minutes', { count: Math.round(seconds / 60) });
  if (seconds < 86400) return t('{count} hours', { count: Math.round(seconds / 3600) });
  if (seconds < 31557600) return t('{count} days', { count: Math.round(seconds / 86400) });
  const years = seconds / 31557600;
  return years > 1e9 ? t('over a billion years') : t('{count} years', { count: Math.round(years).toLocaleString() });
}

const strengthLabel = (bits) => (bits < 28 ? t('Very weak') : bits < 45 ? t('Weak') : bits < 65 ? t('Fair') : bits < 90 ? t('Strong') : t('Very strong'));

const passwordTools = [
  {
    cat: 'security', id: 'password-generator', name: msg('Password Generator'), in: 'none', live: false,
    desc: msg('Strong random passwords, made on your device.'),
    tags: ['random password', 'secure password'],
    opts: [
      { id: 'length', type: 'int', label: L.length, default: 20, min: 4, max: 256 },
      { id: 'count', type: 'int', label: L.count, default: 5, min: 1, max: 200 },
      { id: 'lower', type: 'bool', label: msg('Lowercase letters'), default: true },
      { id: 'upper', type: 'bool', label: msg('Uppercase letters'), default: true },
      { id: 'digits', type: 'bool', label: msg('Digits'), default: true },
      { id: 'symbols', type: 'bool', label: msg('Symbols'), default: true },
      { id: 'symbolSet', type: 'text', label: msg('Symbols to use'), default: '!@#$%^&*()-_=+[]{};:,.?' },
      { id: 'avoid', type: 'bool', label: msg('Skip look-alike characters'), default: false },
    ],
    run(_, o) {
      let sets = ['lower', 'upper', 'digits'].filter((k) => o[k]).map((k) => SETS[k]);
      if (o.symbols) sets.push([...new Set(o.symbolSet.replace(/\s/g, ''))].join('').slice(0, 200));
      if (o.avoid) sets = sets.map((s) => s.replace(AMBIGUOUS, ''));
      sets = sets.filter(Boolean);
      if (!sets.length) throw new ToolError(t('Choose at least one kind of character.'));
      const alphabet = [...new Set(sets.join(''))];
      return Array.from({ length: o.count }, () => {
        // Redraw the whole password until every chosen kind appears, which keeps the choice uniform.
        for (let attempt = 0; ; attempt++) {
          const candidate = randomChars(alphabet.join(''), o.length);
          if (attempt > 500 || sets.length > o.length || sets.every((s) => [...candidate].some((c) => s.includes(c)))) return candidate;
        }
      }).join('\n');
    },
    example: { opts: { length: 16, count: 1 }, match: /^\S{16}$/ },
  },
  {
    cat: 'security', id: 'passphrase-generator', name: msg('Passphrase Generator'), in: 'none', live: false,
    desc: msg('Memorable passphrases made of random words, with their strength in bits.'),
    tags: ['diceware', 'random words', 'xkcd'],
    opts: [
      { id: 'words', type: 'int', label: msg('Words'), default: 6, min: 3, max: 20 },
      { id: 'separator', type: 'text', label: msg('Separator'), default: '-' },
      { id: 'capitalize', type: 'bool', label: msg('Capitalize words'), default: false },
      { id: 'number', type: 'bool', label: msg('Add a random number'), default: false },
      { id: 'count', type: 'int', label: L.count, default: 5, min: 1, max: 100 },
      { id: 'showBits', type: 'bool', label: msg('Show strength'), default: true },
    ],
    run(_, o) {
      const lines = Array.from({ length: o.count }, () => {
        const words = Array.from({ length: o.words }, () => {
          const w = randomItem(WORDS);
          return o.capitalize ? w[0].toUpperCase() + w.slice(1) : w;
        });
        if (o.number) words[randomInt(words.length)] += randomInt(100);
        return words.join(o.separator.slice(0, 5));
      });
      const bits = o.words * Math.log2(WORDS.length) + (o.number ? Math.log2(100 * o.words) : 0);
      return lines.join('\n') + (o.showBits ? `\n\n${t('About {bits} bits each, from a list of {count} words.', { bits: Math.floor(bits), count: WORDS.length })}` : '');
    },
    example: { opts: { count: 1, showBits: false }, match: /^[a-z]+(-[a-z]+){5}$/ },
  },
  {
    cat: 'security', id: 'pin-generator', name: msg('PIN Generator'), in: 'none', live: false,
    desc: msg('Random numeric PINs that skip obvious patterns.'), tags: ['numeric code'],
    opts: [
      { id: 'length', type: 'int', label: L.length, default: 6, min: 4, max: 20 },
      { id: 'count', type: 'int', label: L.count, default: 5, min: 1, max: 100 },
      { id: 'safe', type: 'bool', label: msg('Skip obvious patterns'), default: true },
    ],
    run(_, o) {
      const weak = (p) => /^(\d)\1+$/.test(p) || '01234567890123456789'.includes(p) || '98765432109876543210'.includes(p) || /^(\d\d)\1+$/.test(p) || /^(19|20)\d\d$/.test(p);
      return Array.from({ length: o.count }, () => {
        let pin;
        do pin = randomChars('0123456789', o.length); while (o.safe && weak(pin));
        return pin;
      }).join('\n');
    },
    example: { opts: { count: 2 }, match: /^\d{6}\n\d{6}$/ },
  },
  {
    cat: 'security', id: 'password-strength', name: msg('Password Strength Meter'),
    desc: msg('Estimate how hard a password is to guess, without sending it anywhere.'),
    tags: ['password checker', 'entropy', 'crack time'], eachLine: false,
    run(input) {
      const { bits, warnings } = estimateStrength(need(input.replace(/\r?\n$/, '')));
      const guesses = 2 ** Math.max(0, bits - 1);
      const advice = {
        common: t('It is one of the most common passwords.'),
        word: t('It contains dictionary words.'),
        repeat: t('It repeats characters or blocks.'),
        sequence: t('It contains a keyboard or alphabet sequence.'),
        year: t('It contains something that looks like a year.'),
        short: t('It is shorter than 12 characters.'),
      };
      return [
        `${t('Strength')}: ${strengthLabel(bits)}`,
        `${t('Estimated entropy')}: ${t('{bits} bits', { bits: Math.round(bits) })}`,
        `${t('Length')}: ${[...input.replace(/\r?\n$/, '')].length}`,
        '',
        t('Average time to guess:'),
        `  ${t('Online, rate limited (10/s)')}: ${duration(guesses / 10)}`,
        `  ${t('Offline, slow hash (10,000/s)')}: ${duration(guesses / 1e4)}`,
        `  ${t('Offline, fast hash (100 billion/s)')}: ${duration(guesses / 1e11)}`,
        ...(warnings.length ? ['', ...warnings.map((w) => `⚠ ${advice[w]}`)] : []),
        '',
        t('This is an estimate. A password you have reused or that has leaked is weak whatever its score.'),
      ].join('\n');
    },
    example: { in: 'password123', match: /⚠/ },
  },
];

export default [
  ...hashTools, ...fileTools, hmacTool, ...passwordHashTools, ...aesTools,
  ...jwtTools, ...otpTools, ...keyTools, ...passwordTools,
];
