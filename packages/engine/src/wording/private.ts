import type { Found } from './found.ts';

/** What tells the user of this computer apart from others. */
export interface Identity {
  userName: string | null;
  computerName: string | null;
  /** Names the user listed, such as those of customers. */
  names: readonly string[];
}

/** Something about a person, a company or the user, found in a text. */
export interface PrivateDetail extends Found {
  /** What a model on another computer reads in its place. */
  hidden: string;
  /** Put there for others to find, or made up. Not worth a remark. */
  isPublic: boolean;
}

const set = (words: string) => new Set(words.split(/\s+/).filter(Boolean));

// Each repeat has a limit, and a match can start only where a word does, so long runs stay fast.
const EMAIL =
  /(?<![\w.+%/${}-])\w[\w.+%-]{0,63}@[a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63}){1,5}(?![\w@-])/gi;
const NOT_A_DOMAIN = set(
  'png jpg jpeg gif svg webp avif ico css scss less js mjs cjs ts mts cts tsx jsx json html htm xml yaml yml map vue zip exe dll txt pdf csv tgz',
);
const MADE_UP_TLDS = set('example test invalid localhost');
const MADE_UP_DOMAINS = set(
  `example examples test testing foo bar baz qux acme email mail domain company yourcompany mycompany
  yourdomain mydomain site website host server contoso fabrikam northwind northwindtraders
  adventure-works doe somewhere nowhere fake dummy sample placeholder corp org evil attacker victim
  trusted untrusted`,
);
const MADE_UP_PEOPLE = set(
  'user users username you your name yourname someone somebody me foo bar baz test tester email attacker victim a b x y',
);
const ROLES = set(
  `abuse accounts billing careers community conduct contact dev feedback hello help hi info jobs legal
  license licensing maintainers media office opensource oss press privacy sales security service
  support team webmaster`,
);
const AUTOMATIC =
  /^(?:no-?reply|do-?not-?reply|notifications?|mailer-daemon|postmaster|bounces?)\b|\bbot$/;

/** Where people sign their work, for everyone to read. */
const SIGNATURE =
  /copyright|\(c\)|©|\b(?:authors?|maintainers?|contributors?|licen[sc]ed?)\b|-by:/i;

const INTERNAL_TLDS = set('internal corp intranet lan local');
const WELL_KNOWN_HOSTS = set(
  `host.docker.internal gateway.docker.internal kubernetes.docker.internal metadata.google.internal
  svc.cluster.local cluster.local`,
);
const HOST =
  /(?<=:\/\/|@)(?:[a-z0-9-]{1,63}\.){1,5}(?:internal|corp|intranet|lan|local)(?![\w-]|\.\w)/gi;
/** One name in a home network, such as `printer.local`, and a favorite in examples. */
const HOME_HOST = /^[a-z0-9-]+\.(?:local|lan)$/;
/** In an address, or with a port. On its own it is mostly an example of a range. */
const PRIVATE_IP =
  /(?:(?<=:\/\/|@)(?:10|172|192)(?:\.\d{1,3}){3}|(?<![\d.])(?:10|172|192)(?:\.\d{1,3}){3}(?=:\d{2,5}\b))(?![\d.])/g;
/** What routers, Docker, emulators and tutorials use. */
const USUAL_IP =
  /^(?:192\.168\.[01]\.|10\.0\.[0-2]\.|10\.1\.1\.|172\.17\.0\.|172\.(?!1[6-9]|2\d|3[01])|192\.(?!168))/;

const PHONE = /(?<![\w+.)\]])\+[1-9]\d{0,2}(?:[ .-]?\(?\d{2,4}\)?){2,5}(?![\w])/g;

const CARD =
  /(?<![\w.-])(?:\d{4}([ -]?)\d{4}\1\d{4}\1\d{4}|3[47]\d{2}([ -]?)\d{6}\2\d{5})(?![\w-]|\.\d)/g;
const CARD_STARTS = /^(?:4|5[1-5]|2(?:2[2-9]|[3-6]|7[01]|720)|6(?:011|5)|35|3[47])/;
const CARD_CONTEXT =
  /\b(?:cards?|visa|master ?card|amex|american express|credit|debit|pan)\b|card/i;
/** Published by payment services for tests. */
const TEST_CARDS = set(
  `4012888888881881 4242424242424242 5555555555554444 5105105105105100 2223003122003222
  5200828282828210 378282246310005 371449635398431 378734493671000 6011111111111117
  6011000990139424 6011981111111113 3530111333300000 3566002020360505 4917610000000000
  4539578763621486 4716059871862431 2720990000000007 4532015112830366`,
);

const IBAN_LENGTHS: Readonly<Record<string, number>> = Object.fromEntries(
  `AD24 AE23 AL28 AT20 AZ28 BA20 BE16 BG22 BH22 BR29 BY28 CH21 CR22 CY28 CZ24 DE22 DK18 DO28 EE20 EG29
  ES24 FI18 FO18 FR27 GB22 GE22 GI23 GL18 GR27 GT28 HR21 HU28 IE22 IL23 IS26 IT27 JO30 KW30 KZ20 LB28
  LI21 LT20 LU20 LV21 MC27 MD24 ME22 MK19 MT31 MU30 NL18 NO15 PK24 PL28 PS29 PT25 QA29 RO24 RS22 SA24
  SE24 SI19 SK24 SM27 TN24 TR26 UA29 VA22 XK20`
    .split(/\s+/)
    .map((entry) => [entry.slice(0, 2), Number(entry.slice(2))]),
);
const IBAN = /(?<![A-Za-z0-9])[A-Z]{2}\d{2}(?= ?[A-Z0-9]{4})/g;
/** From the registry, banks' help pages and Wikipedia. */
const EXAMPLE_IBANS = set(
  `GB82WEST12345698765432 GB29NWBK60161331926819 GB33BUKB20201555555555 GB94BARC10201530093459
  DE89370400440532013000 DE75512108001245126199 DE02120300000000202051 DE91100000000123456789
  FR1420041010050500013M02606 FR7630006000011234567890189 FR7630001007941234567890185
  NL91ABNA0417164300 NL02ABNA0123456789 CH9300762011623852957 CH5604835012345678009
  ES9121000418450200051332 ES7921000813610123456789 BE68539007547034 BE71096123456769
  AT611904300234573201 AT483200000012345864 IT60X0542811101000000123456 IE29AIBK93115212345678
  IE64IRCE92050112345678 SE4550000000058398257466 SE7280000810340009783242 NO9386011117947
  NO8330001234567 DK5000400440116243 DK9520000123456789 FI2112345600000785 FI1410093000123458
  PL61109010140000071219812874 PL10105000997603123456789123 PT50000201231234567890154
  PT50002700000001234567833 LU280019400644750000 LU120010001234567891 CZ6508000000192000145399
  CZ5508000000001234567899`,
);

const SSN = /(?<![\d-])(?!000|666|9)\d{3}-(?!00)\d{2}-(?!0000)\d{4}(?![\d-])/g;
const SSN_CONTEXT = /\bssn|\bsocial security/i;
const EXAMPLE_SSNS = set('078-05-1120 219-09-9999 123-45-6789 123-45-6780 111-11-1111');

const HOME =
  /(?<![\w.:~-])(?:\/Users\/|\/home\/(?=[\w.-]{1,40}\/))([a-z][\w.-]{1,39})|\b[A-Z]:(?:\\{1,2}|\/)Users(?:\\{1,2}|\/)([a-z][\w.-]{1,39})/gi;
/** In examples, and on machines that belong to nobody. */
const NOBODY = set(
  `user users username you your yourname yourusername your-name your-username me my myuser name someone
  somebody runner runneradmin ubuntu debian node app root vscode shared public default admin
  administrator test tester testuser dev developer foo bar baz alice bob carol dave eve jane john ada ana anna tom sam joe max kim alex
  jdoe janedoe johndoe example pi ec2-user vagrant circleci travis build builder jenkins git linuxbrew
  coder gitpod codespace container sandbox work workspace project demo guest home owner opam nobody
  person anyone mock fake sample main local system super service all everyone`,
);
const GENERIC_COMPUTERS = set(
  'localhost macbook macbook-pro macbook-air desktop laptop computer server',
);

/** Letters that end or go on with a name, so that `mike` is not found in `mikey` or `bendymike`. */
const EDGE = String.raw`[\p{L}\p{N}_]`;

function wholeWord(word: string, flags: string): RegExp {
  const exact = word.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
  return new RegExp(`(?<!${EDGE})${exact}(?!${EDGE})`, flags);
}

function* findEmails(text: string): Generator<PrivateDetail> {
  for (const { 0: address, index } of text.matchAll(EMAIL)) {
    const lower = address.toLowerCase();
    const at = lower.lastIndexOf('@');
    const [person, domain] = [lower.slice(0, at), lower.slice(at + 1)];
    const labels = domain.split('.');
    const tld = labels.at(-1) as string;
    // A file such as `logo@2x.png`, a version such as `zod@4.6.7`, or a login rather than a person.
    if (!/^[a-z]{2,24}$/.test(tld) || NOT_A_DOMAIN.has(tld) || INTERNAL_TLDS.has(tld)) continue;
    if (person === 'git' || /:\/\/[^\s@/]{0,64}:$/.test(text.slice(Math.max(0, index - 80), index)))
      continue;
    const name = labels.at(-2) as string;
    const lineStart = Math.max(text.lastIndexOf('\n', index - 1) + 1, index - 120);
    yield {
      kind: 'contact',
      start: index,
      end: index + address.length,
      term: lower,
      why: 'An email address',
      hidden: '(email address hidden)',
      isPublic:
        MADE_UP_TLDS.has(tld) ||
        MADE_UP_DOMAINS.has(name) ||
        labels.includes('example') ||
        name.length === 1 ||
        MADE_UP_PEOPLE.has(person) ||
        ROLES.has(person) ||
        AUTOMATIC.test(person) ||
        SIGNATURE.test(text.slice(lineStart, index)) ||
        /(?:^|\.)(?:noreply|no-reply)\./.test(`.${domain}`),
    };
  }
}

function* findPhones(text: string): Generator<PrivateDetail> {
  for (const { 0: match, index } of text.matchAll(PHONE)) {
    const digits = match.replace(/\D/g, '');
    if (digits.length < 9 || digits.length > 15 || /^\+\d+\.\d+$/.test(match)) continue;
    yield {
      kind: 'contact',
      start: index,
      end: index + match.length,
      term: `+${digits}`,
      why: 'A phone number',
      hidden: '(phone number hidden)',
      isPublic: isMadeUpPhone(digits),
    };
  }
}

function isMadeUpPhone(digits: string): boolean {
  return (
    new Set(digits.slice(-8)).size < 3 ||
    '01234567890123456789'.includes(digits.slice(-6)) ||
    '98765432109876543210'.includes(digits.slice(-6)) ||
    // Set aside for films and examples in North America and in the United Kingdom.
    /^1\d{3}555|^1555|55501\d\d$/.test(digits) ||
    /^44(?:7700900|1632960|2079460)/.test(digits)
  );
}

function accountNumber(start: number, end: number, number: string, why: string): PrivateDetail {
  const term = `…${number.slice(-4)}`;
  const hidden = `${term} (${number.length} characters hidden)`;
  return { kind: 'number', start, end, term, why, hidden, isPublic: false };
}

/** Numbers of payment cards, bank accounts and people that pass their checks. */
export function* findNumbers(text: string): Generator<PrivateDetail> {
  for (const match of text.matchAll(CARD)) {
    const number = match[0].replace(/\D/g, '');
    const isGrouped = Boolean(match[1] || match[2]);
    const before = text.slice(Math.max(0, match.index - 60), match.index);
    if (!CARD_STARTS.test(number) || !passesLuhn(number)) continue;
    if (!isGrouped && !CARD_CONTEXT.test(before)) continue;
    // Payment services give out numbers from 4000 00 for tests.
    if (TEST_CARDS.has(number) || number.startsWith('400000') || new Set(number).size < 4) continue;
    yield accountNumber(match.index, match.index + match[0].length, number, 'A payment card');
  }
  for (const { 0: start, index } of text.matchAll(IBAN)) {
    const length = IBAN_LENGTHS[start.slice(0, 2)];
    const end = length && endOfGroups(text, index, length);
    if (!end) continue;
    const number = text.slice(index, end).replaceAll(' ', '');
    if (EXAMPLE_IBANS.has(number) || !passesMod97(number)) continue;
    yield accountNumber(index, end, number, 'A bank account');
  }
  for (const { 0: number, index } of text.matchAll(SSN)) {
    const around = text.slice(Math.max(0, index - 80), index + 60);
    if (EXAMPLE_SSNS.has(number) || !SSN_CONTEXT.test(around)) continue;
    yield accountNumber(index, index + number.length, number, 'A social security number');
  }
}

/** Where `length` letters and digits end that may stand in groups, or null when there are fewer. */
function endOfGroups(text: string, start: number, length: number): number | null {
  let at = start;
  for (let left = length; left > 0; left -= 1) {
    if (text[at] === ' ' && left < length) at += 1;
    if (!/[A-Z0-9]/.test(text[at] ?? '')) return null;
    at += 1;
  }
  return /[A-Za-z0-9]/.test(text[at] ?? '') ? null : at;
}

function passesLuhn(number: string): boolean {
  let sum = 0;
  for (let index = 0; index < number.length; index += 1) {
    const digit = Number(number[number.length - 1 - index]);
    const doubled = index % 2 === 1 ? digit * 2 : digit;
    sum += doubled > 9 ? doubled - 9 : doubled;
  }
  return sum % 10 === 0;
}

function passesMod97(iban: string): boolean {
  let rest = 0;
  for (const char of iban.slice(4) + iban.slice(0, 4)) {
    const value = Number.parseInt(char, 36);
    rest = (rest * (value > 9 ? 100 : 10) + value) % 97;
  }
  return rest === 1;
}

function* findIdentity(
  text: string,
  { userName, computerName }: Identity,
): Generator<PrivateDetail> {
  /** Where names stand in home folders, which are listed as a whole. */
  const inHomes = new Set<number>();
  for (const match of text.matchAll(HOME)) {
    const name = (match[1] ?? match[2]) as string;
    const [start, end] = [match.index, match.index + match[0].length];
    inHomes.add(end - name.length);
    if (NOBODY.has(name.toLowerCase())) continue;
    yield {
      kind: 'identity',
      start,
      end,
      term: match[0],
      why:
        name.toLowerCase() === userName?.toLowerCase()
          ? 'Your home folder'
          : 'The home folder of a person',
      hidden: `${match[0].slice(0, -name.length)}(name hidden)`,
      isPublic: false,
    };
  }
  const own: [string | null, number, ReadonlySet<string>, string][] = [
    [userName, 4, NOBODY, 'Your user name'],
    [computerName, 6, GENERIC_COMPUTERS, 'The name of your computer'],
  ];
  for (const [name, shortest, ordinary, why] of own) {
    if (!name || name.length < shortest || ordinary.has(name.toLowerCase())) continue;
    for (const { index } of text.matchAll(wholeWord(name, 'gu'))) {
      if (inHomes.has(index)) continue;
      yield {
        kind: 'identity',
        start: index,
        end: index + name.length,
        term: name,
        why,
        hidden: '(name hidden)',
        isPublic: false,
      };
    }
  }
}

function* findInternal(text: string, { names }: Identity): Generator<PrivateDetail> {
  const internal = (start: number, match: string, term: string, why: string): PrivateDetail => ({
    kind: 'internal',
    start,
    end: start + match.length,
    term,
    why,
    hidden: '(internal name hidden)',
    isPublic: false,
  });
  for (const { 0: host, index } of text.matchAll(HOST)) {
    const lower = host.toLowerCase();
    if (WELL_KNOWN_HOSTS.has(lower) || lower.endsWith('.cluster.local')) continue;
    if (HOME_HOST.test(lower)) continue;
    if (/^(?:example|test|foo|bar|my-?\w+|your-?\w+)\./.test(lower)) continue;
    yield internal(index, host, lower, 'A computer on a private network');
  }
  for (const { 0: address, index } of text.matchAll(PRIVATE_IP)) {
    if (USUAL_IP.test(address)) continue;
    yield internal(index, address, address, 'An address on a private network');
  }
  for (const name of names) {
    for (const { 0: match, index } of text.matchAll(wholeWord(name, 'giu'))) {
      yield internal(index, match, name, 'A name from your list');
    }
  }
}

/** Every detail in a text that says something about a person, a company or the user. */
export function* findPrivate(text: string, identity: Identity): Generator<PrivateDetail> {
  yield* findNumbers(text);
  yield* findEmails(text);
  yield* findPhones(text);
  yield* findIdentity(text, identity);
  yield* findInternal(text, identity);
}

function hide(text: string, details: Iterable<PrivateDetail>): string {
  let hidden = '';
  let at = 0;
  for (const detail of [...details].sort((a, b) => a.start - b.start || b.end - a.end)) {
    // Inside the one before, such as a name in an email address.
    if (detail.start < at) continue;
    hidden += text.slice(at, detail.start) + detail.hidden;
    at = detail.end;
  }
  return hidden + text.slice(at);
}

/** Mask account numbers, for text that Linie keeps or shows. */
export function hideNumbers(text: string): string {
  return hide(text, findNumbers(text));
}

/**
 * Hide every private detail that the checks above know, for text that leaves this computer. Lines
 * stay where they are, so that an answer can still point at one.
 */
export function hidePrivate(text: string, identity: Identity): string {
  return hide(text, findPrivate(text, identity));
}

/** From this many people on, a file is a list of them. */
export const MANY_PEOPLE = 8;
const MIN_ROWS = 5;
const PERSON_COLUMNS: readonly RegExp[] = [
  /^(?:full|first|last|given|family|customer|contact|patient|employee)?[ _-]?names?$|^surname$/i,
  /e-?mail/i,
  /phone|mobile|^tel/i,
  /address|street|^city$|zip|postal|postcode/i,
  /birth|^dob$/i,
  /ssn|social security|passport|tax[ _-]?id/i,
  /salary|iban|card[ _-]?(?:no|num)/i,
];

/** How many people a table is about, by the names of its columns. 0 for any other text. */
export function peopleInTable(text: string): number {
  const end = text.indexOf('\n');
  if (end < 1 || end > 4000) return 0;
  const header = text.slice(0, end);
  const separator = ['\t', ';', '|', ','].find((char) => header.split(char).length > 2);
  if (!separator) return 0;
  const columns = header.split(separator).map((name) => name.trim().replace(/^["']|["']$/g, ''));
  const kinds = PERSON_COLUMNS.filter((kind) => columns.some((name) => kind.test(name)));
  if (kinds.length < 2) return 0;
  const rows = text
    .slice(end)
    .split('\n')
    .filter((line) => line.includes(separator)).length;
  return rows >= MIN_ROWS ? rows : 0;
}
