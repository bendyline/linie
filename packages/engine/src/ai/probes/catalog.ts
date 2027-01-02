import type { ConcernCategory } from '../concerns.ts';

/**
 * What to ask about each kind of flaw, and where. A probe is one kind of flaw: the places in a file
 * where it can be, which Linie finds, and a question about exactly those places, which a model has
 * to answer for each of them. So nothing depends on the model noticing the place by itself.
 *
 * The ways in which each goes wrong are those of published advisories. docs/probes.md says more.
 */
export interface Probe {
  /** The weaknesses it is about. A finding gets the first. */
  cwes: readonly [string, ...string[]];
  category: ConcernCategory;
  /** The title of a finding. */
  title: string;
  /**
   * Lines to ask about. `slow-patterns` and `calls-itself` are worked out instead. A pattern sees one
   * line of at most 2,000 characters, and must not take long on any of them.
   */
  places: RegExp | 'slow-patterns' | 'calls-itself';
  /** Only for files that hold this too. */
  onlyWith?: RegExp;
  /** What to find out about each place. */
  ask: string;
  /** How it goes wrong. */
  wrong: readonly string[];
  /** What settles that a place is fine. */
  fine: readonly string[];
  /**
   * What Linie worked out about every place by itself. A second look is told, with what Linie knows
   * about the one place. Otherwise it argues about that again, and can get it wrong.
   */
  certain?: string;
  /**
   * What makes a claim real. With `input`, data from outside has to get to the place. With `code`,
   * the way the code does it is the flaw, such as a password that is stored as it is.
   */
  proof: 'input' | 'code';
}

const REQUEST =
  /(?<![.\w$])(?:fetch|axios|got|ky|needle|superagent|request|ofetch)\s*\(|\b(?:axios|got|ky|superagent|needle|http|session|requests|httpx|undici)\s*\.\s*(?:get|post|put|patch|delete|request|head|stream|fetch|send)\s*\(|\bhttps?2?\s*\.\s*(?:request|connect|Get|Post|NewRequest)\s*\(|\burlopen\s*\(|\bsendBeacon\s*\(|\bnew\s+(?:WebSocket|EventSource|XMLHttpRequest)\s*\(|\b(?:net|tls)\s*\.\s*(?:connect|createConnection)\s*\(|\bdgram\s*\.\s*createSocket\s*\(|\bdns\s*\.\s*(?:promises\s*\.\s*)?(?:lookup|resolve\w*)\s*\(|\bsocket\s*\.\s*(?:socket|create_connection)\s*\(|\bcurl_(?:init|setopt)\s*\(|\bpage\s*\.\s*goto\s*\(/;

/** Also the options that say whether a request goes on to where the answer points. */
const REQUEST_OR_REDIRECT = new RegExp(
  `${REQUEST.source}|${/\bredirect\s*:(?!\s*['"](?:error|manual)['"])|\bmaxRedirects\b|\b(?:follow|allow)_redirects\b/.source}`,
);

const ROUTE =
  /\b\w{0,30}(?:[aA]pp|[rR]outer|[sS]erver|[fF]astify|[rR]oute|[aA]pi|API)\s*\.\s*(?:get|post|put|patch|delete|all|use|route|ws|register)\s*\(|^\s*@(?:\w{1,40}\s*\.\s*)?(?:route|get|post|put|patch|delete|websocket|Get|Post|Put|Patch|Delete|All|RequestMapping|\w{3,6}Mapping|MessagePattern|SubscribeMessage|Query|Mutation)\s*\(|\bexport\s+(?:default\s+)?(?:async\s+)?(?:const|function)\s+(?:GET|POST|PUT|PATCH|DELETE|action|loader|handler)\b|\bipcMain\s*\.\s*(?:handle|on)\s*\(|\b(?:server|mcp)\s*\.\s*(?:tool|registerTool|resource|registerResource)\s*\(/;

/** Also the settings that turn such a check off. */
const ROUTE_OR_SWITCH = new RegExp(
  `${ROUTE.source}|${/\b(?:[sS]kip|SKIP|[dD]isable|DISABLE|[bB]ypass|BYPASS|[wW]ithout|WITHOUT|[iI]gnore|IGNORE|[oO]ptional|OPTIONAL|no|NO)_?(?:[aA]uth|AUTH|[lL]ogin|LOGIN|[vV]erif|VERIF|[sS]ignature|SIGNATURE|[tT]oken|TOKEN|[cC]srf|CSRF)\w{0,30}['"]?\s*[:=(]|\b(?:auth|AUTH|login|LOGIN|verif|VERIF)\w{0,20}(?:[dD]isabled|DISABLED|[oO]ptional|OPTIONAL|[sS]kipped|SKIPPED|[bB]ypass|BYPASS)\w{0,10}['"]?\s*[:=(]|\b(?:allow|ALLOW)_?(?:[aA]nonymous|ANONYMOUS|[gG]uest|GUEST|[uU]nauth|UNAUTH)\w{0,20}['"]?\s*[:=(]/.source}`,
);

const defined = <const Id extends string>(probes: Record<Id, Probe>) => probes;

export const PROBES = defined({
  // Work and memory.
  'slow-patterns': {
    cwes: ['CWE-1333'],
    category: 'denial-of-service',
    title: 'A regular expression that long text from outside can keep busy',
    places: 'slow-patterns',
    ask: 'Each place holds a regular expression. Linie worked out that its time grows much faster than the text: the list says how. That is certain, so do not judge the pattern. Find out whether a long text from outside can reach it.',
    wrong: [
      'The text is a header, an address, a file name, a document or a message that somebody else wrote, and nothing limits its length before the match.',
      'The limit is there but too large. With "square", 50,000 characters take seconds. With "cube", 2,000 do. With "exponential", 40 do.',
      'The pattern belongs to a parser, a validator or a formatter that others call with what their users send.',
    ],
    fine: [
      'The length is limited before the match.',
      'The text comes from the program, its settings or its developer.',
      'The text is one short line of something that the program itself wrote.',
    ],
    certain:
      'Linie itself worked out how the time of this regular expression grows with the text. That is certain, so do not judge the pattern, and do not reject the claim for how it explains the pattern. Judge only whether a long text from outside can reach it.',
    proof: 'input',
  },
  'unlimited-work': {
    cwes: ['CWE-770', 'CWE-400', 'CWE-407', 'CWE-789', 'CWE-834', 'CWE-835', 'CWE-401', 'CWE-405'],
    category: 'denial-of-service',
    title: 'Somebody else decides how much work or memory it takes',
    places:
      /\bBuffer\s*\.\s*(?:alloc\w{0,12}|concat)\s*\(|\bnew\s+(?:Array|ArrayBuffer|\w{1,8}Array)\s*\(\s*[A-Za-z_$]|\bArray\s*\.\s*from\s*\(\s*\{\s*length\s*:\s*[A-Za-z_$]|\.(?:repeat|padStart|padEnd)\s*\(\s*[A-Za-z_$]|\bbytearray\s*\(\s*\w|\bwhile\s*\(\s*(?:true|1)\s*\)|\bfor\s*\(\s*;\s*;|\bwhile\s+(?:True|1)\s*:|\b(?:chunks?|parts|buffers?|body|buf|queue|pending|sessions|cache)\s*\.\s*(?:push|append|set|add)\s*\(|\b(?:body|buf|buffer|data|text)\s*\+=|\b(?:limit|page_?size|per_?page|take|first|count|depth)\b.{0,60}\b(?:query|params|body|args|request|req|input)\b/i,
    ask: 'At each place, the program sets memory aside, collects data, or goes on until something stops it. Find out who decides how much, and what the limit is.',
    wrong: [
      'A number in the input says how much to allocate or how often to repeat, and it is used before it is checked.',
      'Data from a connection or a file is collected until it ends, or until a mark that the sender never sends.',
      'Entries are added for each request, session or subscription and are not removed when it ends, fails or is aborted.',
      'Each round copies or searches all that is left, so twice the input takes four times as long.',
      'One request may ask for the same expensive thing many times.',
    ],
    fine: [
      'A limit refuses too much before the work is done, and counts what really arrived.',
      'The amount is fixed by the program.',
    ],
    proof: 'input',
  },
  'deep-nesting': {
    cwes: ['CWE-674'],
    category: 'denial-of-service',
    title: 'Deeply nested input can end the program',
    places: 'calls-itself',
    ask: 'At each place, a function calls itself. Find out what decides how deep that goes.',
    wrong: [
      'It goes one level deeper for each level of a document, a message or a query that somebody else wrote. Some thousand levels fit into a few kilobytes.',
      'It handles the next record by calling itself, so the number of records is the depth.',
      'The error for a full stack is thrown where nobody catches it, and ends the program for everyone.',
    ],
    fine: [
      'It counts the depth and refuses more than some hundred levels.',
      'The structure comes from the program itself, or a parser before it has limited the depth.',
      'The error is caught, and only this one input fails.',
    ],
    proof: 'input',
  },
  decompression: {
    cwes: ['CWE-409'],
    category: 'denial-of-service',
    title: 'A small compressed file can fill the memory or the disk',
    places:
      /\b(?:gunzip|inflate|inflateRaw|unzip|brotliDecompress|zstdDecompress|ungzip|gzinflate|gzuncompress|gzdecode)(?:Sync)?\s*\(|\bcreate(?:Gunzip|Inflate|InflateRaw|Unzip|BrotliDecompress|ZstdDecompress)\s*\(|\bDecompressionStream\b|\b(?:zlib|gzip|bz2|lzma|brotli|zstd|zstandard|snappy)\s*\.\s*(?:decompress\w{0,10}|open)\s*\(|\bZipFile\s*\(|\btarfile\s*\.\s*open\s*\(|\b(?:extractall|extractAllTo\w{0,6}|unpack_archive|loadAsync)\s*\(|\bnew\s+(?:AdmZip|JSZip|ZipArchive|GZIPInputStream|ZipInputStream)\b|\b(?:yauzl|unzipper|fflate|pako|tar)\s*\.\s*\w{1,20}\s*\(|\b(?:gzip|zip|zlib)\s*\.\s*(?:NewReader|OpenReader)\s*\(/,
    ask: 'At each place, the program unpacks something. A few kilobytes can become many gigabytes. Find out who made the packed data, and what stops it from growing.',
    wrong: [
      'Everything is unpacked into memory or onto the disk, and nothing counts the bytes that come out.',
      'It checks the packed size, or the size that the archive itself claims. Both say nothing about what comes out.',
      'It limits each entry and not their sum, or not how many there are, or not archives within archives.',
      'It unpacks the body of a request or an answer because a header says that it is compressed.',
    ],
    fine: [
      'It counts the bytes that come out and stops at a limit, such as `maxOutputLength`.',
      'The archive is made by the program itself, or its hash is checked before.',
    ],
    proof: 'input',
  },
  crash: {
    cwes: ['CWE-248', 'CWE-755', 'CWE-754', 'CWE-476'],
    category: 'denial-of-service',
    title: 'One odd message can end the program',
    places:
      /\.\s*(?:on|once|addListener)\s*\(\s*['"](?:data|message|upgrade|connection|request|close|end|packet|frame)['"]|\b(?:queueMicrotask|setImmediate|process\s*\.\s*nextTick)\s*\(|\b(?:JSON\s*\.\s*parse|decodeURI(?:Component)?|BigInt)\s*\(|\bnew\s+URL\s*\(|\bvoid\s+\w[\w.]{0,60}\s*\(/,
    ask: 'At each place, code runs on what somebody else sent, often outside of any function that would catch an error. Find out what happens when it throws, or when a promise is rejected.',
    wrong: [
      'A handler of an event, a timer or a microtask throws. Nothing around it catches that, and Node.js ends the program for everyone.',
      'A promise is started and nobody waits for it, so its rejection ends the program.',
      'A stream or a socket gets an error after its listener was removed, or before one was added.',
      'The message has an unexpected type, order or missing part, and the code reads a property of what is not there.',
    ],
    fine: [
      'The error is caught, and only this one request, message or connection fails.',
      'The framework around it turns the error into an answer.',
      'It is a command that one person runs on their own input.',
    ],
    proof: 'input',
  },

  // Input that becomes something else.
  'database-queries': {
    cwes: ['CWE-89', 'CWE-943', 'CWE-564'],
    category: 'sql-injection',
    title: 'Input can change what a database query means',
    places:
      /\b(?:SELECT|INSERT\s+INTO|UPDATE|DELETE\s+FROM|WHERE|ORDER\s+BY|GROUP\s+BY|LIMIT|VALUES|MATCH|MERGE)\b.{0,300}(?:\$\{|['"`]\s*\+|%s|%\(|\.format\s*\(|\{\w)|\b(?:query|execute|executemany|raw|\$queryRaw\w{0,8}|\$executeRaw\w{0,8}|whereRaw|orderByRaw|havingRaw|literal)\s*\(\s*(?:`[^`]{0,300}\$\{|f['"]|\w{1,40}\s*[,)+])|\b(?:orderBy|addOrderBy|groupBy|andWhere|orWhere)\s*\(\s*(?:`|[A-Za-z_$])|\$(?:where|function|accumulator)\b|\b(?:find|findOne|updateOne|updateMany|deleteOne|deleteMany|aggregate|countDocuments)\s*\(\s*(?:req|request|ctx|body|query|filter|JSON)\b/,
    ask: 'At each place, a program talks to a database. Find out which parts of the query are text put together, and who decides those parts.',
    wrong: [
      'A value is put into the text of the query instead of being passed as a parameter.',
      'Names of columns or tables, the direction of a sort or a key of an object come from the request. Parameters protect values, and never names.',
      'A filter object comes from the request as it is, so somebody can send `{"$ne": null}`, `$where` or another operator in place of a text.',
      'The program escapes by itself, and not by the rules of this database.',
    ],
    fine: [
      'Every value from outside is a parameter, also where a tagged template does it.',
      'Names are picked from a list in the code.',
      'The type is checked before, so an object cannot stand where a text is meant.',
    ],
    proof: 'input',
  },
  commands: {
    cwes: ['CWE-78', 'CWE-77', 'CWE-88'],
    category: 'command-injection',
    title: 'Input can change which command runs',
    places:
      /(?<![.\w$])(?:exec|execSync|execFile|execFileSync|spawn|spawnSync|fork|execa\w{0,12})\s*\(|\b(?:child_process|childProcess|cp)\s*\.\s*\w{4,14}\s*\(|\bshell\s*:\s*(?:true|process)|\bshell\s*=\s*True|\bsubprocess\s*\.\s*\w{3,14}\s*\(|\bos\s*\.\s*(?:system|popen|exec\w{1,3}|spawn\w{1,3})\s*\(|\b(?:shell_exec|proc_open|passthru|popen)\s*\(|\bexec\s*\.\s*Command\w{0,8}\s*\(|\bnew\s+ProcessBuilder\s*\(|\.\s*getRuntime\s*\(/,
    ask: 'At each place, the program starts another one. Find out who decides the parts of the command, and how they are handed over.',
    wrong: [
      'The command is one text for a shell with a value in it. Quotes around the value do not help against `$(…)`, backticks, a line break or a quote in the value.',
      'Arguments are a list without a shell, and a value that starts with `-` is taken for an option, such as `--upload-pack=…` for git.',
      'A check looks at one way to pass arguments and not at the other, or at a list of bad characters that misses some.',
      'A setting, a file of the project or a branch name decides the command or the program, and somebody else can write that.',
    ],
    fine: [
      'The program is fixed, the arguments are a list without a shell, and `--` or a check keeps values from being options.',
      'All parts are fixed in the code, or come from the person who runs it on their own computer.',
    ],
    proof: 'input',
  },
  'code-and-templates': {
    cwes: ['CWE-94', 'CWE-95', 'CWE-1336', 'CWE-913', 'CWE-470'],
    category: 'code-injection',
    title: 'Input can become code',
    places:
      /(?<![.\w$])eval\s*\(|\bnew\s+Function\s*\(|\bvm\s*\.\s*(?:run\w{1,16}|Script|compileFunction)|\b(?:setTimeout|setInterval)\s*\(\s*['"`]|\b(?:jinja2\s*\.\s*)?(?:Template|Environment)\s*\(|\brender_template_string\s*\(|\.\s*from_string\s*\(|\b(?:ejs|pug|[hH]andlebars|nunjucks|lodash|_|[mM]ustache|dot|doT|eta)\s*\.\s*(?:render\w{0,12}|compile|template)\s*\(|\bimport\s*\(\s*[^'"\s)]|(?<![.\w$])require\s*\(\s*[^'"\s)]|\b(?:importlib\s*\.\s*import_module|__import__)\s*\(|^\s*exec\s*\(\s*\w/,
    ask: 'At each place, text is run as code, a template is made from text, or a module is loaded by a name that is worked out. Find out who decides that text.',
    wrong: [
      'A value from a request, a document, a setting of a project or the answer of a language model is run, or is a part of what is run.',
      'A value is put into the text of a template instead of being handed to it.',
      'A list of forbidden words or modules decides what may run. There is nearly always one that is missing, or another way to write it.',
      'Code is generated from names in somebody else’s document, and a quote in a name ends the text around it.',
    ],
    fine: [
      'The text is fixed, or is written by whoever runs the program anyway.',
      'The name is picked from a list in the code.',
    ],
    proof: 'input',
  },
  'web-pages': {
    cwes: ['CWE-79', 'CWE-80', 'CWE-83', 'CWE-116'],
    category: 'cross-site-scripting',
    title: 'Input can run as a script in the page of somebody else',
    places:
      /\b(?:innerHTML|outerHTML|srcdoc)\b\s*(?:\+?=)(?!=)|\binsertAdjacentHTML\s*\(|\bdocument\s*\.\s*write(?:ln)?\s*\(|\bdangerouslySetInnerHTML\b|\bv-html\b|\{@html\b|\[innerHTML\]|\bbypassSecurityTrust\w{2,12}\s*\(|\bset:html\b|\|\s*safe\b|\bmark_safe\s*\(|\bMarkup\s*\(|\bsetAttribute\w{0,2}\s*\(\s*[^'"\s]|\bsetAttribute\s*\(\s*['"](?:href|src|action|style|on\w{2,20})['"]|\.\s*href\s*=(?!=)|\bhref=(?:\{|["']?\$\{)|\bwindow\s*\.\s*open\s*\(|\bcreateContextualFragment\s*\(|\bparseFromString\s*\(|`[^`]{0,200}<\w{1,12}[^`]{0,200}\$\{/,
    ask: 'At each place, a value becomes part of a web page. Find out who decides the value, and whether it is escaped for the spot where it stands.',
    wrong: [
      'The value is put into the page as HTML without escaping.',
      'An address from outside becomes a link, and nothing refuses `javascript:`, `data:` or the same with spaces or line breaks in it.',
      'The names of attributes come from outside, so one can be `onclick`. Escaping the values does not help.',
      'It is escaped for one spot and used in another, such as text escaped for HTML inside a script or a style.',
      'The HTML is put into the page first and cleaned afterwards, or a cleaned text is changed again.',
    ],
    fine: [
      'The framework escapes it, or a known sanitizer cleans it last.',
      'Only addresses that start with `https:`, `http:` or `mailto:` are let through.',
      'The value is fixed in the code or a number.',
    ],
    proof: 'input',
  },
  'file-paths': {
    cwes: ['CWE-22', 'CWE-73', 'CWE-36', 'CWE-23'],
    category: 'path-traversal',
    title: 'Input can lead to a file outside of the folder',
    places:
      /\bfs\w{0,8}\s*\.\s*(?:promises\s*\.\s*)?(?!watch|constants|promises)\w{2,20}\s*\(\s*(?!['"])[^)\s]|(?<![.\w$])(?:readFile|writeFile|appendFile|unlink|rm|rmdir|mkdir|rename|copyFile|symlink|readdir|opendir)(?:Sync)?\s*\(\s*(?!['"])[^)\s]|\bcreate(?:Read|Write)Stream\s*\(\s*(?!['"])[^)\s]|\b(?:sendFile|sendfile|send_file|send_from_directory|rimraf|outputFile|FileResponse)\s*\(\s*(?!['"])[^)\s]|(?<![.\w$])open\s*\(\s*(?!['"])[^)\s]|\bos\s*\.\s*(?:remove|unlink|rename|mkdir|makedirs|rmdir|listdir|Open|OpenFile|ReadFile|WriteFile|Create)\s*\(\s*(?!['"])[^)\s]|\bshutil\s*\.\s*\w{3,12}\s*\(|\bfile_(?:get|put)_contents\s*\(\s*\$|\bres\s*\.\s*download\s*\(|\bpath\s*\.\s*(?:join|resolve|normalize)\s*\([^)]{0,200}[\w$\])}`]\s*\)|(?<![.\w$])(?:join|normalize)\s*\([^)]{0,200}[\w$\])}`]\s*\)/,
    ask: 'At each place, the program opens, writes or removes a file whose path is worked out. Find out which part of the path somebody else decides, and what keeps it in its folder.',
    wrong: [
      'A name from a request, a document, a tool call or a stored setting is joined to a folder. `..`, an absolute path, or on Windows `\\` and `C:` lead out of it.',
      'The check compares only how the path starts, so `/data/app-secret` passes for `/data/app`.',
      'The check runs before the path is decoded, joined or made absolute, or `..` is removed only once.',
      'The check looks at the text of the path, and a symbolic link on the way leads elsewhere.',
      'Other functions of the same file make the check, and this one does not.',
    ],
    fine: [
      'The path is made absolute, links are followed, and the result is compared with the folder and a separator.',
      'The name is one that the program made, or is picked from a list.',
      'It is a command that opens the file which its own user names.',
    ],
    proof: 'input',
  },
  'archive-entries': {
    cwes: ['CWE-22', 'CWE-59', 'CWE-61'],
    category: 'path-traversal',
    title: 'An archive can write outside of its folder',
    places:
      /\b(?:extractall|extractAllTo\w{0,6}|unpack_archive|getEntries|getmembers|infolist|namelist)\s*\(|\b(?:entry|member|header|zipEntry|zip_entry|tarinfo)\s*\.\s*(?:path|fileName|filename|entryName|linkname|linkpath|name|Name|Linkname|getName)\b|\btar\s*\.\s*(?:x|extract|unpack)\w{0,4}\s*\(|\.\s*extract\s*\(/,
    onlyWith: /\b(?:un)?(?:zip|tar)\w{0,12}\b|\barchive/i,
    ask: 'At each place, names of entries in an archive become paths on the disk. Find out what keeps each entry in its folder.',
    wrong: [
      'The name of an entry is joined to the folder, and `../` or an absolute path in it leads out.',
      'The check compares only how the path starts, without a separator after the folder.',
      'An entry is a link that leads out of the folder, and a later entry is written through it. Links that lead over other links count too.',
      'A file next to the archive, such as a manifest, says where to unpack.',
    ],
    fine: [
      'Each path is made absolute and compared with the folder and a separator, and links are refused or checked the same way.',
      'The library does this by default in the version used, such as Python with `filter="data"`.',
    ],
    proof: 'input',
  },
  'outgoing-addresses': {
    cwes: ['CWE-918'],
    category: 'server-side-request-forgery',
    title: 'Somebody else can choose which address the program asks',
    places: REQUEST_OR_REDIRECT,
    ask: 'At each place, the program contacts another computer. Find out who decides the address, and what keeps it from being an internal one.',
    wrong: [
      'The address, its host or its port comes from a request, a header, a document or a stored setting, and nothing checks it.',
      'The name is looked up and checked, and then looked up again for the request. By then it can lead to an internal address.',
      'The first address is checked and a redirect is followed without a check.',
      'The check reads the address in another way than the client does, such as with `\\`, `@` or brackets in it.',
      'The check misses ways to write an internal address: IPv6, IPv4 inside IPv6, `0.0.0.0`, a port, a dot at the end.',
    ],
    fine: [
      'The host is fixed or picked from a list, and only the path or a parameter varies and is encoded.',
      'The check is made on the address that is really connected to, for each redirect too.',
      'It runs in a browser, or is a command that fetches what its own user names.',
    ],
    proof: 'input',
  },
  'rebuilt-objects': {
    cwes: ['CWE-502', 'CWE-1321'],
    category: 'unsafe-deserialization',
    title: 'Loading data can run code',
    places:
      /\b(?:pickle|cPickle|dill|cloudpickle|joblib|shelve|marshal|jsonpickle)\s*\.\s*(?:loads?|open|decode|Unpickler)\s*\(|\brecv_pyobj\s*\(|\byaml\s*\.\s*(?:unsafe_|full_)?load(?:_all)?\s*\(|\btorch\s*\.\s*load\s*\(|\ballow_pickle\s*=\s*True|\btrust_remote_code\b|\bunserialize\s*\(|\bObjectInputStream\s*\(|\breadObject\s*\(|\bv8\s*\.\s*deserialize\s*\(|\bMarshal\s*\.\s*load\s*\(|\bBinaryFormatter\b|\b(?:deserialize|fromJSON|unmarshal|revive)\w{0,12}\s*\(/,
    ask: 'At each place, objects are built again from data. Find out where the data comes from, and whether it can name what is built or called.',
    wrong: [
      'The format can run code when it is loaded, such as pickle, and the data comes over a network, from a shared folder or from a file that somebody downloaded.',
      'The data says which class, function or method to use, and nothing limits that to a list.',
      'The code calls a method of a value from the data, such as `then`, `on` or `toJSON`, without a check of what the value is.',
    ],
    fine: [
      'The format holds only data, and its fields are checked.',
      'The program wrote the data itself, where nobody else can write, or checks a signature first.',
    ],
    proof: 'input',
  },
  'object-keys': {
    cwes: ['CWE-1321', 'CWE-915'],
    category: 'missing-input-validation',
    title: 'Names from outside can change objects that everybody shares',
    places:
      /\[\s*(?:key|k|prop|property|name|segment|part|field|attr|p|id|last|(?:keys?|path|parts|segments)\s*\[[^\]]{1,20}\])\s*\]\s*(?:\|\||\?\?)?=(?!=)|\bObject\s*\.\s*(?:assign|defineProperty)\s*\(|\b(?:merge|deepMerge|mergeDeep|extend|deepExtend|defaultsDeep|setWith|setPath|setIn|setValue|deepSet)\w{0,12}\s*\(|\bfor\s*\(\s*(?:const|let|var)\s+\w{1,40}\s+in\b|\b__proto__\b|\bsetattr\s*\(|\{\s*\.\.\.\s*(?:req|request|ctx|input|body|args|params)\b|\bupdate\s*\(\s*(?:req|request)\b|=\s*(?:await\s+)?(?:ctx\s*\.\s*|c\s*\.\s*)?(?:req|request)\s*\.\s*(?:json\s*\(\s*\)|get_json\s*\(\s*\)|body)\s*;?\s*$/,
    ask: 'At each place, a property is set whose name can come from data, or a whole object from outside is copied. Find out who decides the names.',
    wrong: [
      'A path or a key from outside is followed and written, and `__proto__`, `constructor` or `prototype` leads to the prototype of all objects.',
      'The check compares the name with `===`, and an array such as `["__proto__"]` passes and becomes the same text later.',
      'The check knows `__proto__` and forgets names that every object inherits, such as `toString`, so the code goes on into a built-in object.',
      'A whole object from a request is stored, and it can hold fields that only an administrator may set, such as `role` or `owner`.',
      'Settings are read from an ordinary object, so what somebody put on the prototype counts as a setting.',
    ],
    fine: [
      'Only names that the object has itself are followed (`Object.hasOwn`), or the object has no prototype, or it is a `Map`.',
      'The names are picked from a list, or a schema refuses all others.',
      'The names come from the program itself.',
    ],
    proof: 'input',
  },
  'xml-documents': {
    cwes: ['CWE-611', 'CWE-776'],
    category: 'missing-input-validation',
    title: 'An XML document can read files or fill the memory',
    places:
      /\b(?:etree|ElementTree|ET|minidom|sax|objectify|xmltodict|lxml)\s*\.\s*(?:parse\w{0,8}|fromstring|XML|iterparse)\s*\(|\bXMLParser\s*\(|\blibxml(?:js)?\w{0,3}\s*\.\s*parse\w{0,12}\s*\(|\bDocumentBuilderFactory\b|\bSAXParserFactory\b|\bXMLInputFactory\b|\bXmlDocument\b|\bsimplexml_load_\w{4,6}\s*\(|\bnoent\s*[:=]|\bresolve_entities\b|\bLIBXML_NOENT\b|\bprocessEntities\b/,
    ask: 'At each place, XML is read. Find out whether the reader follows entities and outside references, and who wrote the document.',
    wrong: [
      'The reader is set to replace entities, or does so by default in this language, so a document can name a file or an address to be put in.',
      'Entities that contain each other grow a few lines into gigabytes.',
    ],
    fine: [
      'Entities and document types are switched off or refused, or the library does neither by default.',
      'The document is written by the program itself.',
    ],
    proof: 'input',
  },
  uploads: {
    cwes: ['CWE-434', 'CWE-351', 'CWE-646'],
    category: 'missing-input-validation',
    title: 'An uploaded file is taken for what it says it is',
    places:
      /\b(?:multer|formidable|busboy|Busboy)\s*\(|\b(?:originalname|originalFilename|mimetype|contentType|content_type|mimeType)\b|\bupload\s*\.\s*(?:single|array|fields|any)\s*\(|\bUploadFile\b|\brequest\s*\.\s*files\b|\bmove_uploaded_file\s*\(/,
    onlyWith: /upload|multipart|multer|busboy|formidable/i,
    ask: 'At each place, the program handles a file that somebody uploads. Find out what may be uploaded, under which name it is kept, and how it is given out again.',
    wrong: [
      'The type that the sender names is believed, and the file is served with it. HTML or SVG then runs scripts on the site.',
      'The name that the sender chose decides the path or the ending.',
      'It is kept where the server runs or shows files, such as a public folder.',
      'A check covers one way to upload and not the others, such as compressed SVG.',
    ],
    fine: [
      'The program chooses the name and allows a short list of types, which it finds out from the content.',
      'It is given out as a download, or from another domain.',
    ],
    proof: 'input',
  },

  // Who may do what.
  'who-is-asking': {
    cwes: ['CWE-306', 'CWE-287', 'CWE-290', 'CWE-288', 'CWE-1188'],
    category: 'missing-authentication',
    title: 'Anybody can call this without signing in',
    places: ROUTE_OR_SWITCH,
    ask: 'At each place, the program accepts calls from others. Compare the places with each other: which check of who is asking comes before each, and is there one that lacks what its neighbors have?',
    wrong: [
      'The route is added before the line that requires signing in, or on a router that lacks it.',
      'One method of a page checks who is asking, and another one, such as the POST next to the GET, does not.',
      'The check is skipped when a setting, a key or a header is missing, so that leaving it out is enough.',
      'A caller counts as trusted because the connection comes from this computer. Behind a proxy, all of them do.',
      'The check compares the path as text, and `//`, another case, an encoded character or a slash at the end gets around it.',
    ],
    fine: [
      'It is meant for everybody, such as signing in, a health check or public pages, and shows and changes nothing that belongs to somebody.',
      'A check that runs before it is shown, or the line that adds one to all routes.',
    ],
    proof: 'code',
  },
  'who-may-do-it': {
    cwes: ['CWE-862', 'CWE-639', 'CWE-863', 'CWE-269', 'CWE-284', 'CWE-285'],
    category: 'missing-authorization',
    title: 'Somebody can reach what belongs to somebody else',
    places:
      /\b(?:params|body|query|args|input|payload)\s*(?:\??\.\s*|\[\s*['"])\w{0,30}(?:[iI]d|ID|uuid|slug|owner|user|tenant|org|account|role|vault|workspace|project|email)\w{0,10}\b|\b(?:findBy(?:Id|Pk)|findUnique|findOrFail|get_object_or_404|findByIdAnd\w{6})\s*\(|\bheaders?\b.{0,20}['"]x-[\w-]{0,30}(?:user|account|role|tenant|org)[\w-]{0,20}['"]/,
    ask: 'At each place, the caller names a thing, a person or a role. Find out what makes sure that this caller may have it.',
    wrong: [
      'The thing is looked up by its number alone, and nothing compares its owner with who is signed in.',
      'The caller’s own claim decides, such as a user, account or role in the body or a header.',
      'Being a member is checked, and not whether this member may do this. Reading is checked and changing is not.',
      'A field that decides about rights, such as the owner, can be changed by whoever may change the rest.',
      'An action is missing in the table of rules, and what is missing is allowed.',
    ],
    fine: [
      'The query itself is limited to what belongs to who is signed in.',
      'A check of the owner or the role comes first, and stops the call.',
      'The thing is public.',
    ],
    proof: 'input',
  },
  'other-sites': {
    cwes: ['CWE-346', 'CWE-352', 'CWE-601', 'CWE-942', 'CWE-1385', 'CWE-350'],
    category: 'missing-input-validation',
    title: 'Another website can use this in the name of a visitor',
    places:
      /\baddEventListener\s*\(\s*['"]message['"]|\bonmessage\s*=|\bnew\s+(?:WebSocketServer|WebSocket\s*\.\s*Server)\s*\(|\.\s*on\s*\(\s*['"]upgrade['"]|Access-Control-Allow-(?:Origin|Credentials)|(?<![.\w$])cors\s*\(|\bCORSMiddleware\b|\bpostMessage\s*\(|\b(?:redirect|sendRedirect|HttpResponseRedirect|RedirectResponse)\s*\(\s*[^'"\s)]|\blocation\s*(?:\.\s*href\s*=(?!=)|\.\s*(?:assign|replace)\s*\()|\b(?:sameSite|samesite|csrf\w{0,12})\b|\b(?:origin|referer|host)\b.{0,30}(?:[!=]==?|includes|startsWith|endsWith)|\.\s*listen\s*\(/i,
    ask: 'At each place, the program deals with other websites, or listens for requests that a browser can send. Find out whether it checks which site a request or message comes from, or where it sends a visitor.',
    wrong: [
      'A server on this computer trusts everything that reaches it. Any website that the user visits can send it requests and open a WebSocket.',
      'Every site may read the answers (`Access-Control-Allow-Origin: *`, or the origin of the caller sent back), and they hold something private.',
      'A message from another window is used without a look at `event.origin`, or something secret is sent with the target `"*"`.',
      'The origin is compared with `endsWith`, `includes` or `startsWith`, so `other-example.com` passes for `example.com`.',
      'The address to go on to comes from the request, and nothing refuses another site. `//other.example` counts as one.',
      'A request changes something, only a cookie says who it is, and there is no token and no `SameSite`.',
    ],
    fine: [
      'The whole origin and the `Host` are compared with a list.',
      'Each request needs a secret that a website cannot know, and not only a cookie.',
      'What it gives out is public and nothing changes.',
    ],
    proof: 'code',
  },

  // Secrets and proofs.
  passwords: {
    cwes: ['CWE-916', 'CWE-256', 'CWE-257', 'CWE-522', 'CWE-521', 'CWE-759', 'CWE-598', 'CWE-1392'],
    category: 'weak-cryptography',
    title: 'A password is not handled safely',
    places:
      /\b(?:bcrypt|scrypt|argon2|pbkdf2|hashpw|checkpw|check_password|make_password|password_hash|password_verify)\w{0,16}\b.{0,40}\(|\b\w{0,30}(?:password|passwd|passphrase)\w{0,30}\b.{0,80}(?:[!=]==?|\bhash|\bdigest|crypt|compare|\bsave|\bstore|insert|update|create|query|cookie|localStorage|sessionStorage|\bmail|\bsend|\burl|\blength|slice|substr|\bdefault|\|\||\?\?)/i,
    ask: 'At each place, the program handles a password. Follow it from where it arrives: how is it compared, how is it kept, and where else does it go?',
    wrong: [
      'It is kept as it is, or encrypted so that the program can read it again.',
      'It is kept as a hash that is made to be fast, such as SHA-256 or MD5, or without a salt of its own for each.',
      'The hash for passwords has too few rounds for today, such as bcrypt below 10 or PBKDF2 with some thousand.',
      'It is compared with `===`, or a missing password or hash makes the comparison succeed.',
      'There is a default password that works when nobody set one.',
      'It is sent in an address, kept in the browser, written to a log or put into an email.',
      'A limit on its length cuts it without saying so. bcrypt reads 72 bytes.',
    ],
    fine: [
      'It is hashed with bcrypt, scrypt, argon2 or PBKDF2 with enough rounds, and compared with the function that belongs to it.',
      'The program is the client: it asks its own user and hands the password on over an encrypted connection.',
      'The line is about the form, a label, a test or a rule for its length.',
    ],
    proof: 'code',
  },
  'tokens-and-signatures': {
    cwes: ['CWE-347', 'CWE-345', 'CWE-613', 'CWE-208', 'CWE-384', 'CWE-640'],
    category: 'missing-authentication',
    title: 'A forged token or signature is accepted',
    places:
      /\bjwt\s*\.\s*(?:decode|verify|sign)\w{0,8}\s*\(|\bjwtVerify\s*\(|\bdecodeJwt\w{0,8}\s*\(|\b(?:jwt_decode|jwtDecode)\s*\(|\b(?:createHmac|timingSafeEqual|compare_digest|createVerify|constructEvent)\s*\(|\bverify\w{0,16}(?:Signature|Token|Webhook|signature|token)\w{0,8}\s*\(|\b\w{0,20}(?:signature|hmac|csrf_?token|reset_?token|api_?key|access_?token|session_?token|otp)\w{0,8}\s*[!=]==?|\balgorithms?\s*[:=]\s*(?:\[|['"\w])|\bignoreExpiration\b|\bverify_signature\b/i,
    ask: 'At each place, the program makes or checks a proof of who somebody is or who wrote a message. Find out whether a forged, old or missing one is refused.',
    wrong: [
      'The token is only decoded, and what it says is believed.',
      'The check is skipped when the signature, the key or the setting is missing, or an empty key is accepted.',
      'The list of allowed algorithms is missing, or taken from the token itself, so a public key can be used as a shared secret.',
      'Who issued it, for whom it is or until when it holds is not checked.',
      'The key that checks the signature comes with the message.',
      'The signature is computed over something else than what is used afterwards, such as the parsed body.',
      'It is compared with `===`, whose time tells how much is right.',
    ],
    fine: [
      'A library checks it with fixed algorithms, the issuer and the audience, and a failure stops the request.',
      'The result is used only to show something, and the server checks again.',
    ],
    proof: 'code',
  },
  'weak-cryptography': {
    cwes: ['CWE-327', 'CWE-338', 'CWE-328', 'CWE-295', 'CWE-326', 'CWE-329', 'CWE-330', 'CWE-1204'],
    category: 'weak-cryptography',
    title: 'Cryptography that does not protect',
    places:
      /\bMath\s*\.\s*random\s*\(|\brandom\s*\.\s*(?:random|randint|choice|choices|randrange|getrandbits|sample)\s*\(|\b(?:mt_rand|rand|uniqid)\s*\(|\bnew\s+Random\s*\(|\bcreate(?:Cipher|Decipher)(?:iv)?\s*\(|\bcreateHash\s*\(\s*['"](?:md5|sha-?1)['"]|\bhashlib\s*\.\s*(?:md5|sha1)\b|\b(?:MODE_ECB|RC4|TripleDES|Blowfish)\b|-ecb\b|\brejectUnauthorized\b|\bverify\s*=\s*False\b|\bcheckServerIdentity\b|\b_create_unverified_context\b|\bInsecureSkipVerify\b|\bcheck_hostname\s*=/i,
    ask: 'At each place, the program uses chance, a hash, encryption or a certificate. Find out what it is for. Most uses protect nothing and are fine.',
    wrong: [
      'A token, a password, a code or a name that must not be guessed is made with a random number that can be predicted.',
      'MD5 or SHA-1 protects against somebody who changes the data on purpose, such as a signature or a download.',
      'Data is encrypted with a fixed or repeated starting value, block by block (ECB), or without a check that it was not changed.',
      'Certificates are not checked, also only under a condition, or a check that the caller passes in is dropped on the way.',
    ],
    fine: [
      'The value has nothing to do with security: a color, a delay, a test, a key for a cache, a mark for a file that changed.',
      'It is `crypto.randomBytes`, `crypto.randomUUID` or `secrets`, with at least 128 bits.',
    ],
    proof: 'code',
  },
  'secrets-in-output': {
    cwes: ['CWE-532', 'CWE-209', 'CWE-200', 'CWE-497', 'CWE-215', 'CWE-526'],
    category: 'data-exposure',
    title: 'Something private ends up where others can read it',
    places:
      /\b(?:console|log|logger|logging|winston|pino|debug)\s*(?:\.\s*\w{2,12}\s*)?\(.{0,200}(?:token|secret|passw|credential|authorization|cookie|api_?key|headers|\benv\b|environ|config|\bbody\b|session)|^\s*print\s*\(.{0,200}(?:token|secret|passw|credential|headers|environ|body|data)|\b(?:res|response|reply|ctx)\b.{0,40}\b(?:send|json|body|end|write)\b.{0,100}(?:\berr(?:or)?\b|\bexception\b|\bstack\b|\be\b\s*\.\s*message)|\btraceback\s*\.\s*(?:format|print)_\w{2,8}\s*\(|\benv\s*[:=]\s*(?:process\s*\.\s*env|\{\s*\.\.\.\s*process\s*\.\s*env|os\s*\.\s*environ)|(?:\bdict\s*\(|\bstringify\s*\(|\{\s*\.\.\.|\bheaders['\x22]?\s*:)\s*(?:req|request)\s*\.\s*(?:headers|cookies|rawHeaders)\s*[,)}]/i,
    ask: 'At each place, the program writes a log, answers with an error, or hands its environment to another program. Find out what is in it, and who gets to see it.',
    wrong: [
      'A password, a token, a key, a cookie, whole headers or the whole body of a request is logged or printed.',
      'An answer holds the text or the stack of an error, with paths, queries, addresses of internal systems or data of others.',
      'A program that runs code or commands from somebody else gets all environment variables.',
      'A masked value is written whole somewhere else, such as when the output stops early.',
    ],
    fine: [
      'Only a name, a number or a masked value is written.',
      'It is the output of a command for the person who runs it, and holds nothing that they did not type.',
      'The server logs the error, and the answer only says that something failed.',
    ],
    proof: 'code',
  },

  // What leaves, and what comes in.
  'outgoing-data': {
    cwes: ['CWE-201', 'CWE-359', 'CWE-506', 'CWE-319'],
    category: 'data-exposure',
    title: 'Data goes to somebody who should not get it',
    places: REQUEST,
    ask: 'At each place, the program contacts another computer. For each, say which host it is and what is sent there, headers too. Then judge whether that fits what this code is for.',
    wrong: [
      'The host has nothing to do with what the code is for: a bare IP address, a webhook of a chat service, a site to paste text, a tunnel, or a name that only looks like a known one.',
      'The address is put together from pieces, decoded, or fetched from elsewhere first, so that a reader does not see it.',
      'Environment variables, keys, files of the user, the host name or the user name are sent, and the code has no reason to know them.',
      'Data is put into a name that is looked up, or into the path of an address.',
      'A token for one host goes along to another one, such as after a redirect or when the caller chooses the host.',
      'It goes out as `http:` or without a check of the certificate.',
    ],
    fine: [
      'The host is the service that the code is made for, and gets what it needs for that.',
      'The person who uses the program chose the address and sees what is sent.',
      'It is a request within the same site or this computer.',
    ],
    proof: 'code',
  },
  'code-from-elsewhere': {
    cwes: ['CWE-494', 'CWE-829', 'CWE-353', 'CWE-427'],
    category: 'code-injection',
    title: 'It runs code from elsewhere without checking it',
    places:
      /\b(?:npm|pnpm|yarn|pip3?|uv|npx|bunx|uvx|gem|cargo)['"]?\s*,?\s*\[?\s*['"]?(?:install|add|exec|dlx|i)\b|\b(?:curl|wget)\b.{0,200}\|\s{0,4}(?:sudo\s+)?(?:ba|z)?sh\b|\bautoUpdater\b|\bprocess\s*\.\s*dlopen\s*\(|\b(?:download|fetch)\w{0,12}(?:Binary|Release|Plugin|Wheel|Artifact|Script|Engine|Tool)\w{0,8}\s*\(|\bchmod\w{0,4}\s*\(.{0,80}(?:0o?7[05][05]|\+x)|\bgit\b.{0,40}\b(?:clone|checkout)\b/i,
    ask: 'At each place, the program fetches or installs something that will run. Find out who decides what is fetched, and what proves that it is the right one.',
    wrong: [
      'A program, a package or a plugin is downloaded and started, and nothing compares its hash or signature.',
      'The hash comes from the same place as the file.',
      'The version, the source or the registry comes from a file in a project that somebody else wrote.',
      'A name stands for something that can change, such as a branch or `latest`. A branch can have the name of a commit.',
    ],
    fine: [
      'A hash or a signature that is fixed in the program is checked before it runs.',
      'It is a script for developers that installs from a lockfile.',
    ],
    proof: 'code',
  },

  // Checks that do not hold.
  'check-then-use': {
    cwes: ['CWE-367', 'CWE-362', 'CWE-377'],
    category: 'race-condition',
    title: 'What was checked can change before it is used',
    places:
      /\b(?:existsSync|accessSync|lstat|lstatSync|statSync|realpath|realpathSync|fs\s*\.\s*(?:access|exists|stat))\s*\(|\bos\s*\.\s*path\s*\.\s*(?:exists|isfile|isdir|islink|realpath)\s*\(|\bdns\s*\.\s*(?:promises\s*\.\s*)?(?:lookup|resolve\w{0,8})\s*\(|\b(?:getaddrinfo|gethostbyname)\s*\(|\b(?:mktemp|tmpnam)\s*\(|\btmpdir\s*\(|\bif\b.{0,60}\b(?:balance|stock|quota|credits|remaining|redeemed|used|usedAt|seats|attempts|\w{1,20}(?:Left|_left|Remaining|_remaining))\b/i,
    ask: 'At each place, the program checks something that it uses afterwards. Find out whether somebody else can change it in between, and what they would gain.',
    wrong: [
      'A path is checked and then opened by its name, in a folder where somebody else can write. They put a link there in between.',
      'The address of a name is checked and the connection is made by name, which is looked up again.',
      'A balance, a coupon or a limit is read, compared and written in separate steps, so two requests at once both pass.',
      'A temporary file has a name that others can guess, in a folder that everybody shares.',
    ],
    fine: [
      'The check and the use are one step: a transaction, a condition in the update, a lock, an open file, or a flag such as `wx`.',
      'Only the program itself can write there.',
      'Losing the race means an error and nothing worse.',
    ],
    proof: 'code',
  },
  guards: {
    cwes: ['CWE-20', 'CWE-184', 'CWE-693', 'CWE-1287', 'CWE-436', 'CWE-185', 'CWE-178'],
    category: 'missing-input-validation',
    title: 'A check lets through what it should stop',
    places:
      /\b(?:function|def|func|fn|const|let|private|public|static)\s+(?:async\s+)?[_#$]?\w{0,30}(?:[vV]alid|[sS]anit|[eE]scap|[aA]llow|[dD]en(?:y|ied)|[bB]lock(?:ed|list)|[bB]lacklist|[wW]hitelist|[sS]afe|[tT]rusted|[fF]orbid|[dD]anger|[pP]ermit|[rR]estrict|[qQ]uote|[vV]erif|[pP]ermission|[aA]uthori[sz]e|[cC]heck[A-Z_]|FORBIDDEN|DANGEROUS|BLOCKED|ALLOWED|DENIED|UNSAFE)\w{0,30}|^\s+(?:(?:private|public|protected|static|async|override)\s+){0,3}#?(?:is|can|may|has|check|assert|ensure|validate|verify|sanitize|escape|authorize)(?:[A-Z]\w{0,40})?\s*\([^)]{0,200}\)\s*(?::[^{=]{1,80})?\{/,
    ask: 'At each place, a check or a cleaning step begins that should stop something. Do not ask whether it is there. Try to get around it: think of an input that it lets through and that still does harm.',
    wrong: [
      'It is a list of what is forbidden, and something is missing: another spelling, another case, a line break, an option that does the same.',
      'It looks at the input before it is decoded, trimmed or joined, and the input is used afterwards in another form.',
      'It expects a text, and an array, an object or a number passes.',
      'The pattern has no `^` or `$`, looks at one line of several, or `$` allows a line break at the end.',
      'It reads the input by other rules than what uses it, such as another parser for addresses or another shell.',
      'When it cannot decide, when an error comes or when a setting is missing, it lets the input through.',
      'It covers one way in, and the same thing can be reached by another.',
    ],
    fine: [
      'It allows a short list and refuses all else, after the input has its last form.',
      'What it lets through does no harm where it is used.',
      'It is there for convenience, such as a hint in a form, and the real check is elsewhere in the code shown.',
    ],
    proof: 'input',
  },
});

export type ProbeId = keyof typeof PROBES;
export const PROBE_IDS = Object.keys(PROBES) as [ProbeId, ...ProbeId[]];
