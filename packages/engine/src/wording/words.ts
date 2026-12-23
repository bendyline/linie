import { cuss } from 'cuss';

/**
 * Words that a list of others rates as certain, and that code and ordinary English use all the
 * time. The check passes them over. A model that reads the text can still tell how one is meant.
 */
const ORDINARY = new Set(
  `argie barelylegal beanbag beanbags beaney bogan bosch bosche boche bohunk bong booby booty bule bung
  chavs cheese chode chonky chug chugs chunky chunkies cocky commie cooly cummer dahmer diaper
  diddle dingleberry dink dinks dipstick dix dong dope ero evl flange floo fok forni gables geez geezer
  geni gora groid groids gubs gyp haji hajji hajis hapa hoe hoes hooters hori horis hork hosejob jebus jig
  jigger jiggers jiggs jigs jiggy juggalo khokhol kimchis koon kum kumquat kushi kwa lebo limey limy loser losers
  looser lugan lugans macaca magicwand mams masterblaster mickeyfinn milf mockey mockie muff
  muncher munt mzungu negro negros nip niggle niggling noonan nudger orga payo perv piker piky pocha
  pocho pohm pom poms pommy pooperscooper poon poorwhitetrash pric pud puss quashie quickie quim
  raper reefer rere rearend redleg redlegs rigger russki sadis sadom scallywag schlong sexed shat
  shav shylock sixsixsix sixtynine skum slapper slave slavedriver sleezeball sloper slopers slopy
  snowback sooty spik spit spitter splittail spreadeagle spunk spunky squarehead squinty stringer
  sucker swalow swallower taff tang teste thirdeye threeway tinker tinkers tortur tranny triplex
  tuckahoe turnon twinkie uck ukrop usama vibr vomit wab welcher welfare whacker whash whiz wigger
  wiggers willie wn wuss yank yanks`
    .split(/\s+/)
    .filter(Boolean),
);

/** Rude, and not a disaster. */
const MILD = new Set(
  `arse barf barface bollock bollocks bollick bugger buggered crap crappy crappier crapped
  crapping crappiest cretin cretins damn damned dammit damnit doodoo dork dumb dumbass dumber
  dumbest dumbo fart farty fatso fubar fugly godammit goddam goddamit goddammit goddamn
  goddamned goddamnit gotohell half-assed idiot idiotic idiots imbecile imbeciles jackass jeez
  jerkoff lowlife moron moronic morons peepee piss pissed pisses pissing poo poop
  pooper pooping puke pukes screwyou slimeball stupid stupidest stupidity stupidly sucks sucky
  tosser turd turds weenie wtf wuzzie prick pricks`
    .split(/\s+/)
    .filter(Boolean),
);

/** Swear words that the list is not sure of. No slurs: those are only in the list of others. */
const ALSO_STRONG = new Set(['bastard', 'bastards', 'bitch', 'bitches', 'shit', 'shite', 'shits']);

/** Two words that mean something else together. */
const ORDINARY_PHRASES = new Set(['eight ball']);

const CERTAIN = 2;
/** Shorter ones are abbreviations, such as the folder `ho` of an index. */
const MIN_LETTERS = 3;
const STRONG = new Set(
  [...ALSO_STRONG, ...Object.keys(cuss).filter((word) => cuss[word] === CERTAIN)].filter(
    (word) =>
      word.length >= MIN_LETTERS &&
      !ORDINARY.has(word) &&
      !ORDINARY_PHRASES.has(word) &&
      !MILD.has(word),
  ),
);

export type WordKind = 'strong' | 'mild';

/** Phrases of several words, by their first word. */
const PHRASES = new Map<string, string[][]>();
for (const phrase of STRONG) {
  const words = phrase.split(/[ -]/);
  if (words.length < 2) continue;
  const [first] = words as [string];
  PHRASES.set(first, [...(PHRASES.get(first) ?? []), words]);
}

/** What kind of word it is, in any case, or null for one that is fine. Knows a simple plural. */
export function wordKind(word: string): WordKind | null {
  const lower = word.toLowerCase();
  // `asses` has a plural s and `assess` does not.
  const forms = /^\w{3,}[^s\W]s$/.test(lower) ? [lower, lower.slice(0, -1)] : [lower];
  // Fine in one form is fine in both: `slaves` is as ordinary as `slave`.
  if (forms.some((form) => ORDINARY.has(form))) return null;
  if (forms.some((form) => MILD.has(form))) return 'mild';
  return forms.some((form) => STRONG.has(form)) ? 'strong' : null;
}

/** How many of these words, from `at` on, make up a phrase from the list. 0 when none do. */
export function phraseLength(words: readonly string[], at: number): number {
  const candidates = PHRASES.get((words[at] as string).toLowerCase());
  const found = candidates?.find((phrase) =>
    phrase.every((word, index) => words[at + index]?.toLowerCase() === word),
  );
  return found?.length ?? 0;
}

/** A word that can be meant badly and mostly is not, for a model to judge from the text around it. */
export function isAmbiguous(word: string): boolean {
  return ORDINARY.has(word.toLowerCase()) || cuss[word.toLowerCase()] === 1;
}
