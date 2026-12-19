import type { Capability } from '@bendyline/linie';
import type { FileKind } from './file-kind.ts';
import type { Rule, SourceText } from './source-text.ts';

type CodeRule = Rule & {
  pattern: RegExp;
  /** Kinds the rule applies to. Defaults to everything that can run. */
  kinds?: readonly FileKind[];
};

const JS: readonly FileKind[] = ['javascript'];
const PY: readonly FileKind[] = ['python'];

/** Signs of code that hides what it does or sends data away. */
const SUSPICIOUS: readonly CodeRule[] = [
  {
    id: 'code/run-decoded-text',
    severity: 'high',
    confidence: 'high',
    title: 'Decodes text and runs it as code',
    detail: 'The code that runs is hidden from anyone reading the file. Decode it and read it.',
    cwe: 'CWE-506',
    pattern:
      /(?<![.\w$])(?:eval|exec|execScript|Function)\s{0,4}\(\s{0,4}(?:await\s+)?(?:atob|unescape|decodeURIComponent|Buffer\s*\.\s*from|String\s*\.\s*fromCharCode|(?:zlib|base64|codecs|marshal|bytes)\s*\.\s*\w+|__import__\s*\(\s*['"](?:zlib|base64|codecs|marshal))/g,
  },
  {
    id: 'code/hidden-by-spaces',
    severity: 'high',
    confidence: 'high',
    title: 'Code pushed out of view by a long run of spaces',
    detail: 'Editors show nothing unusual unless you scroll far to the right. Read the whole line.',
    cwe: 'CWE-506',
    pattern: /(?<=[;{})\]'"`])[ \t]{150,}(?=[\w$("'`[{!])/g,
    kinds: ['javascript', 'python', 'shell', 'code'],
  },
  {
    id: 'code/download-and-run',
    severity: 'medium',
    confidence: 'medium',
    title: 'Downloads a script and runs it at once',
    detail:
      'Whoever controls that address decides what runs. Download it, check its hash, then run it.',
    cwe: 'CWE-494',
    pattern:
      /\b(?:curl|wget)\b[^\n|;&]{1,300}\|\s{0,4}(?:sudo\s+(?:-\w+\s+)?)?(?:ba|z|da|k)?sh\b|\b(?:iex|Invoke-Expression)\b[^\n]{0,80}\b(?:DownloadString|iwr|irm|Invoke-WebRequest|Invoke-RestMethod)\b|\b(?:iwr|irm|Invoke-WebRequest|Invoke-RestMethod)\b[^\n|]{1,300}\|\s{0,4}(?:iex|Invoke-Expression)\b/gi,
  },
  {
    id: 'code/data-drop-address',
    severity: 'medium',
    confidence: 'medium',
    title: 'Contacts a service often used to collect stolen data',
    detail:
      'These services accept data from anyone without an account. Check what is sent there and why.',
    cwe: 'CWE-200',
    pattern:
      /\b(?:discord(?:app)?\.com\/api\/webhooks\/\d|api\.telegram\.org\/bot|webhook\.site\/[\w-]|[\w-]{1,63}\.pipedream\.net|requestbin\.(?:com|net)|[\w-]{1,63}\.ngrok(?:-free)?\.(?:io|app|dev)|[\w-]{1,63}\.burpcollaborator\.net|[\w-]{1,63}\.oast\.(?:fun|live|me|online|pro|site)|transfer\.sh\/|pastebin\.com\/raw\/)/gi,
  },
  {
    id: 'code/reads-credential-files',
    severity: 'medium',
    confidence: 'medium',
    title: 'Refers to files that hold credentials',
    detail: 'Few programs need to read another tool’s keys. Check why this one does.',
    cwe: 'CWE-522',
    pattern:
      /(?:\.aws[\\/]{1,2}credentials|\.ssh[\\/]{1,2}id_(?:rsa|ed25519|ecdsa)|\.git-credentials|\.docker[\\/]{1,2}config\.json|\.kube[\\/]{1,2}config|application_default_credentials\.json|[\\/]Login Data\b|\bwallet\.dat\b|\/\/(?:169\.254\.169\.254|metadata\.google\.internal)|169\.254\.169\.254\/(?:latest|metadata))/g,
  },
  {
    id: 'code/copies-whole-environment',
    severity: 'medium',
    confidence: 'medium',
    title: 'Turns every environment variable into text',
    detail:
      'Environment variables often hold keys. Collecting all of them is rarely needed, and is a common first step in stealing them.',
    cwe: 'CWE-526',
    pattern:
      /\bJSON\s*\.\s*stringify\s*\(\s*process\s*\.\s*env\s*[,)]|\bObject\s*\.\s*entries\s*\(\s*process\s*\.\s*env\s*\)|\bjson\s*\.\s*dumps\s*\(\s*(?:dict\s*\(\s*)?os\s*\.\s*environ\s*[,)]/g,
  },
];

/** Mistakes that often become vulnerabilities. */
const WEAKNESSES: readonly CodeRule[] = [
  {
    id: 'weakness/shell-command',
    severity: 'medium',
    confidence: 'medium',
    title: 'Builds a shell command from variable text',
    detail:
      'If any part can come from outside, it can add its own commands. Pass arguments as a list, without a shell.',
    cwe: 'CWE-78',
    pattern:
      /\b(?:child_process\s*\.\s*)?(?<![.\w$])exec(?:Sync)?\s*\(\s*(?:`[^`\n]{0,300}\$\{|['"][^'"\n]{0,300}['"]\s*\+)|\bos\s*\.\s*(?:system|popen)\s*\(\s*(?:f['"]|['"][^'"\n]{0,300}['"]\s*(?:%|\+|\.format))|\bsubprocess\s*\.\s*\w+\s*\(\s*f['"][^\n]{0,300}shell\s*=\s*True/g,
  },
  {
    id: 'weakness/dynamic-code',
    severity: 'medium',
    confidence: 'low',
    title: 'Runs text as code',
    detail:
      'If the text can come from outside, so can the code. There is nearly always another way.',
    cwe: 'CWE-95',
    // Decoded text has its own, more serious rule.
    pattern:
      /(?:(?<![.:\w$])eval|\bnew\s+Function)\s{0,4}\((?![^()\n]{0,80}\)\s*\{)\s{0,4}(?!['"`)\s]|(?:atob|unescape|decodeURIComponent|Buffer|String)\b)/g,
    kinds: ['javascript', 'python'],
  },
  {
    id: 'weakness/sql-text',
    severity: 'medium',
    confidence: 'low',
    title: 'Builds a database query from variable text',
    detail: 'Input can change the meaning of the query. Use query parameters.',
    cwe: 'CWE-89',
    // A constant in capitals, or question marks for parameters, cannot carry input.
    pattern:
      /\b(?:[Qq]uery|[Ee]xecute|[Rr]aw|[Pp]repare)\s*\(\s*(?:`|f['"]{1,3})\s*(?:SELECT|INSERT|UPDATE|DELETE|REPLACE|[Ss]elect|[Ii]nsert|[Uu]pdate|[Dd]elete|[Rr]eplace)\b[^`;]{0,400}?\{(?!\s{0,4}(?:[A-Z][A-Z0-9_]{1,60}|placeholders|[\w.]{1,80}\.map\(\(\) => ['"]\?['"]\)\.join\(['"], ?['"]\))\s{0,4}\})/g,
  },
  {
    id: 'weakness/request-in-path',
    severity: 'medium',
    confidence: 'medium',
    title: 'Opens a file or address taken from a request',
    detail:
      'A caller could reach files or internal systems they should not. Check the value against what is allowed.',
    cwe: 'CWE-22',
    pattern:
      /\b(?:readFile(?:Sync)?|createReadStream|sendFile|unlink(?:Sync)?|writeFile(?:Sync)?|fetch|axios(?:\.\w+)?|got)\s*\([^)\n]{0,120}\breq(?:uest)?\s*\.\s*(?:query|body|params|headers)\b/g,
    kinds: JS,
  },
  {
    id: 'weakness/unsafe-loading',
    severity: 'medium',
    confidence: 'medium',
    title: 'Loads data in a way that can run code',
    detail:
      'Data from outside could run commands when it is loaded. Use a format that holds only data.',
    cwe: 'CWE-502',
    pattern:
      /\b(?:pickle|cPickle|dill|joblib)\s*\.\s*loads?\s*\(|\byaml\s*\.\s*load\s*\((?![^)\n]{0,200}Safe)|\btorch\s*\.\s*load\s*\((?![^\n]{0,200}weights_only\s*=\s*True)|\bmarshal\s*\.\s*loads\s*\(/g,
    kinds: PY,
  },
  {
    id: 'weakness/unchecked-certificate',
    severity: 'medium',
    confidence: 'high',
    title: 'Turns off certificate checks',
    detail: 'Anyone on the network path can read and change what is sent.',
    cwe: 'CWE-295',
    pattern:
      /\brejectUnauthorized\s*:\s*false\b|NODE_TLS_REJECT_UNAUTHORIZED['"\]]*\s*[:=]\s*['"]?0|\bverify\s*=\s*False\b|\bInsecureSkipVerify\s*:\s*true\b|\bstrict-ssl\s*=\s*false\b/g,
  },
  {
    id: 'weakness/predictable-secret',
    severity: 'medium',
    confidence: 'medium',
    title: 'Makes a secret from a predictable random number',
    detail: 'Math.random can be predicted. Use crypto.randomUUID or crypto.randomBytes.',
    cwe: 'CWE-338',
    pattern:
      /\b\w{0,40}(?:token|secret|password|nonce|salt|otp|session_?id|api_?key)\w{0,40}\s{0,4}[:=][^\n;]{0,80}\bMath\s*\.\s*random\s*\(/gi,
    kinds: JS,
  },
  {
    id: 'weakness/electron-isolation',
    severity: 'high',
    confidence: 'high',
    title: 'Gives web content access to the computer',
    detail: 'With these Electron settings, any script on the page can run programs and read files.',
    cwe: 'CWE-1188',
    pattern:
      /\b(?:nodeIntegration\s*:\s*true|contextIsolation\s*:\s*false|webSecurity\s*:\s*false)\b/g,
    kinds: JS,
  },
];

const OBFUSCATED: Rule = {
  id: 'code/obfuscated-names',
  severity: 'high',
  confidence: 'medium',
  title: 'Names scrambled by an obfuscation tool',
  detail:
    'Minifying shortens names; this pattern comes from tools made to prevent reading. Some commercial code uses them, and so does malware.',
  cwe: 'CWE-506',
};
const SCRAMBLED_NAME = /\b_0x[0-9a-f]{4,6}\b/g;
const MIN_SCRAMBLED_NAMES = 20;

const STEALING: Rule = {
  id: 'code/credentials-and-network',
  severity: 'high',
  confidence: 'medium',
  title: 'Reads credentials and sends data over the network',
  detail:
    'Each is ordinary alone. Together in one file they are the pattern of code that steals keys. Check what is sent, and where.',
  cwe: 'CWE-506',
};

const CAPABILITY_PATTERNS: readonly [Capability, RegExp][] = [
  [
    'network',
    /\b(?:fetch|axios|XMLHttpRequest|WebSocket|urllib|requests\s*\.\s*(?:get|post|put|request)|httpx|aiohttp|curl|wget|Invoke-WebRequest|Invoke-RestMethod)\b|['"](?:node:)?(?:https?|http2|net|tls|dgram|dns|undici)['"]|\bnet\/http\b|\bsocket\s*\.\s*socket\b/,
  ],
  [
    'process',
    /\bchild_process\b|\bexecSync\b|\bspawnSync\b|\bsubprocess\b|\bos\s*\.\s*(?:system|popen|exec\w*)\b|\bRuntime\.getRuntime\b|\bos\/exec\b|\bProcess\.Start\b|\bshell_exec\b|\bproc_open\b/,
  ],
  [
    'filesystem',
    /['"](?:node:)?fs(?:\/promises|-extra)?['"]|\bopen\s*\([^)\n]{1,100}['"][rwab+]{1,3}['"]|\bshutil\b|\bos\s*\.\s*(?:remove|unlink|rename)\b|\bpathlib\b/,
  ],
  [
    'environment',
    /\bprocess\s*\.\s*env\b|\bos\s*\.\s*(?:environ|getenv)\b|\bos\.Getenv\b|\bSystem\.getenv\b/,
  ],
  [
    'dynamic-code',
    /(?<![.\w$])eval\s*\(|\bnew\s+Function\b|\bvm\s*\.\s*(?:runIn|Script)|['"](?:node:)?vm['"]|\b__import__\s*\(|\bcompile\s*\([^)\n]{1,200}['"]exec['"]/,
  ],
  [
    'cryptography',
    /['"](?:node:)?crypto['"]|\bcrypto\s*\.\s*subtle\b|\bhashlib\b|\bcryptography\b|\bcreateHash\b|\bcreateCipher|\bbcrypt\b|\bargon2\b/,
  ],
  [
    'deserialization',
    /\bpickle\b|\bmarshal\b|\bunserialize\s*\(|\bObjectInputStream\b|\byaml\s*\.\s*load\b/,
  ],
  [
    'authentication',
    /\b(?:authenticat\w+|authoriz\w+|jsonwebtoken|jwt|oauth2?|passport|login|csrf|session_?secret|hasPermission|requireAuth)\b/i,
  ],
  ['native-code', /\.node['"]|\bffi\b|\bctypes\b|\bdlopen\b|\bnapi\b|\bkoffi\b|\bWebAssembly\b/],
];

/**
 * Whether a match sits in a comment. A line that starts with `*` can also be code,
 * so that only counts when looking for mistakes, not for code that wants to hide.
 */
function isComment(text: string, offset: number, kind: FileKind, looking: boolean): boolean {
  const start = text.lastIndexOf('\n', offset - 1) + 1;
  // Long lines hold code, whatever they start with.
  const before = text.slice(start, Math.min(offset, start + 400));
  if (/^\s*\/\//.test(before)) return kind !== 'python' && kind !== 'shell';
  if (/^\s*#/.test(before)) return kind === 'python' || kind === 'shell';
  return looking && /^\s*(?:\*|\/\*\*?)\s/.test(before) && !before.includes('*/');
}

/** Look for suspicious and weak code, and note what the file is able to do. */
export function checkCode(source: SourceText, kind: FileKind): Capability[] {
  for (const rule of [...SUSPICIOUS, ...WEAKNESSES]) {
    if (rule.kinds && !rule.kinds.includes(kind)) continue;
    for (const match of source.text.matchAll(rule.pattern)) {
      if (rule.id === 'code/hidden-by-spaces') {
        // Show the code after the gap, not the gap.
        const after = match.index + match[0].length;
        source.report(rule, after, source.text.slice(after, after + 200));
        continue;
      }
      // A query spans lines, so point at where the variable goes in.
      const at = rule.id === 'weakness/sql-text' ? match.index + match[0].length - 1 : match.index;
      if (isComment(source.text, at, kind, rule.id.startsWith('weakness/'))) continue;
      if (!source.report(rule, at)) break;
    }
  }
  const scrambled = source.text.match(SCRAMBLED_NAME);
  if (scrambled && scrambled.length >= MIN_SCRAMBLED_NAMES) {
    source.report(OBFUSCATED, source.text.search(SCRAMBLED_NAME));
  }

  const capabilities = CAPABILITY_PATTERNS.filter(([, pattern]) => pattern.test(source.text)).map(
    ([capability]) => capability,
  );
  const keys = source.findings.find(
    ({ rule }) =>
      rule === 'code/reads-credential-files' || rule === 'code/copies-whole-environment',
  );
  if (keys) {
    capabilities.push('credentials');
    const sends =
      capabilities.includes('network') ||
      source.findings.some(({ rule }) => rule === 'code/data-drop-address');
    if (sends) source.reportLine(STEALING, keys.line, keys.evidence);
  }
  return capabilities;
}
