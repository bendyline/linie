import { describe, expect, it } from 'vitest';
import { cpuMsOf } from '../../test-cpu.ts';
import { PROBES, PROBE_IDS, type ProbeId } from './catalog.ts';
import { findPlaces } from './places.ts';

const linesOf = (probe: ProbeId, text: string, path = 'a.ts') =>
  findPlaces([probe], path, text.split('\n')).map(({ line }) => line);

/** Code to ask about, and code that looks a little like it. */
const EXAMPLES: Record<ProbeId, { asks: string[]; leaves: string[] }> = {
  'slow-patterns': {
    asks: ['x.replace(/\\s+$/, "")', 'const a = /^(a+)+$/;'],
    leaves: ['x.replace(/^\\s+/, "")', 'const a = b / c / d;'],
  },
  'unlimited-work': {
    asks: [
      'const b = Buffer.alloc(size);',
      'chunks.push(chunk);',
      'while (true) {',
      'body += part;',
    ],
    leaves: ['const b = Buffer.from(text);', 'names.push(name);', 'while (left > 0) {'],
  },
  'deep-nesting': {
    asks: [
      'function walk(node) {\n  node.children.forEach(walk);\n}',
      'const walk = (node) => {\n  for (const n of node) walk(n);\n};',
      'def walk(node):\n    for n in node:\n        walk(n)',
      'class A {\n  read(x) {\n    return this.read(x.next);\n  }\n}',
      'const all = (n) => [n, ...all(n.next)];',
    ],
    leaves: [
      'function walk(node) {\n  return node;\n}\nwalk(1);',
      'class A {\n  close() {\n    this.socket.close();\n  }\n}',
      'function walk(node) {\n  // walk(node) would do it again\n  return node;\n}',
    ],
  },
  decompression: {
    asks: [
      'const text = gunzipSync(body);',
      'with zipfile.ZipFile(f) as z:',
      'zlib.decompress(data)',
    ],
    leaves: ['const text = gzipSync(body);'],
  },
  crash: {
    asks: ["socket.on('message', (m) => {", 'const m = JSON.parse(text);', 'void send(message);'],
    leaves: ["button.on('click', (e) => {", 'JSON.stringify(text);'],
  },
  'database-queries': {
    asks: [
      'db.query(`SELECT * FROM t WHERE id = ${id}`)',
      "const q = 'SELECT * FROM t ORDER BY ' + name;",
      'cursor.execute(f"DELETE FROM t WHERE id = {id}")',
      'users.findOne(req.body)',
      '.orderBy(column)',
    ],
    leaves: ["db.query('SELECT * FROM t WHERE id = ?', [id])", 'names.find((n) => n === name)'],
  },
  commands: {
    asks: ['execSync(`git log ${ref}`)', 'subprocess.run(cmd, shell=True)', "spawn('git', args)"],
    leaves: ['const m = pattern.exec(text);'],
  },
  'code-and-templates': {
    asks: [
      'eval(text)',
      'new Function(body)',
      'await import(name)',
      'render_template_string(page)',
    ],
    leaves: ["await import('./a.ts')", 'evaluate(text)', "require('fs')"],
  },
  'web-pages': {
    asks: [
      'el.innerHTML = text;',
      '<div dangerouslySetInnerHTML={{ __html: x }} />',
      '<a href={url}>',
      'return `<b>${name}</b>`;',
    ],
    leaves: ['el.textContent = text;', 'if (el.innerHTML === text) {'],
  },
  'file-paths': {
    asks: [
      'path.join(root, name)',
      'await fs.readFile(path)',
      'res.sendFile(name)',
      'open(name)',
      'createReadStream(file)',
    ],
    leaves: [
      "path.join(root, 'a')",
      'parts.join(comma)',
      "readFileSync('package.json')",
      'dialog.open(name)',
    ],
  },
  'archive-entries': {
    asks: ['zip.extractall(target)', 'const to = join(dir, entry.name); // of the archive'],
    leaves: ['const to = join(dir, entry.name);'],
  },
  'outgoing-addresses': {
    asks: [
      "redirect: 'follow',",
      'await fetch(url)',
      'axios.get(url)',
      'requests.post(url, json=x)',
      'https.request(o)',
    ],
    leaves: ["redirect: 'error',", 'prefetch(url)', 'map.get(url)'],
  },
  'rebuilt-objects': {
    asks: ['pickle.loads(data)', 'yaml.load(text)', 'torch.load(path)'],
    leaves: ['json.loads(data)', 'yaml.safe_load(text)'],
  },
  'object-keys': {
    asks: [
      'const changes = await request.json();',
      'target[key] = value;',
      'Object.assign(user, body);',
      'node[path[i]] = value;',
    ],
    leaves: ['if (target[key] === value) {', 'const v = target[key];'],
  },
  'xml-documents': {
    asks: ['etree.parse(f)', 'DocumentBuilderFactory.newInstance()', '{ processEntities: true }'],
    leaves: ['JSON.parse(f)', 'parser.parse(text)'],
  },
  uploads: {
    asks: ["app.post('/', upload.single('f'), (q) => q);", 'save(file.originalname); // upload'],
    leaves: ['res.type(mimeType);', 'upload(file);'],
  },
  'who-is-asking': {
    asks: [
      "app.get('/a', show);",
      '@app.route("/a")',
      'export async function POST(request) {',
      'ordersRouter.post(',
      'skip_auth: bool = False',
    ],
    leaves: ["map.get('a');", 'export function get() {', 'const author = 1;'],
  },
  'who-may-do-it': {
    asks: ['load(req.params.id)', 'const { x } = body.userId;', "req.headers['x-user-id']"],
    leaves: ['load(req.params.page)', 'const id = next();'],
  },
  'other-sites': {
    asks: [
      "window.addEventListener('message', (e) => {",
      'server.listen(port);',
      'res.redirect(to);',
      "res.setHeader('Access-Control-Allow-Origin', '*');",
      "if (origin.endsWith('.example.com')) {",
    ],
    leaves: ["window.addEventListener('click', (e) => {", "res.redirect('/home');"],
  },
  passwords: {
    asks: ['if (password === user.password) {', 'bcrypt.hash(p, 4)', 'db.save({ password: hash })'],
    leaves: ['<label>Password</label>', 'const user = find(name);'],
  },
  'tokens-and-signatures': {
    asks: ['jwt.decode(token)', "createHmac('sha256', key)", 'if (signature === expected) {'],
    leaves: ['const token = next();', 'verify(shape);'],
  },
  'weak-cryptography': {
    asks: ['Math.random()', "createHash('md5')", 'rejectUnauthorized: false', 'verify=False'],
    leaves: ["createHash('sha256')", 'crypto.randomUUID()'],
  },
  'secrets-in-output': {
    asks: [
      'log.push({ headers: req.headers })',
      'console.log(token)',
      'res.send(err.stack)',
      'spawn(x, { env: process.env })',
    ],
    leaves: ["console.log('done')", 'res.send(page)'],
  },
  'outgoing-data': { asks: ['fetch(url)', 'dns.lookup(name)'], leaves: ['prefetch(url)'] },
  'code-from-elsewhere': {
    asks: ["run('npm install left-pad')", 'curl https://a.example/x | sh', 'downloadPlugin(name)'],
    leaves: ['install(shape);', 'fetchUser(id);'],
  },
  'check-then-use': {
    asks: [
      'if (existsSync(path)) {',
      'if (user.balance >= amount) {',
      'if (coupon.usesLeft <= 0) {',
      'join(tmpdir(), name)',
    ],
    leaves: ['if (exists) {', 'stat.size'],
  },
  guards: {
    asks: [
      '  isAllowed(path) {',
      'def check_permission(client):',
      'function isValidHost(host) {',
      'const BLOCKED = [',
      'def sanitize_name(name):',
    ],
    leaves: ['function show(host) {', 'isValidHost(host);', '  issue(host) {'],
  },
};

describe('the places a probe asks about', () => {
  it.each(PROBE_IDS)('are found for %s, and others are left alone', (probe) => {
    const { asks, leaves } = EXAMPLES[probe];
    for (const text of asks) {
      const found = linesOf(probe, text, /^\s*(?:def|with|cursor)\b/.test(text) ? 'a.py' : 'a.ts');
      expect(found, text).not.toEqual([]);
    }
    for (const text of leaves) expect(linesOf(probe, text), text).toEqual([]);
  });

  it('are not in comments and imports', () => {
    const text = [
      '// eval(text)',
      '/* eval(text) */',
      '/**',
      ' * eval(text)',
      ' */',
      "import eval from 'eval(x)';",
      '# eval(text)',
      '<!-- eval(text) -->',
    ].join('\n');
    expect(linesOf('code-and-templates', text)).toEqual([]);
  });

  it.each([
    "import x from 'x'; eval(text);",
    '/* a */ eval(text);',
    '<!-- a --> <script>eval(text)</script>',
    'const x = 2\n  * eval(text);',
    '/*\n * a\n */ eval(text);',
    '/* a */\n * eval(text);',
  ])('cannot be hidden behind either: %s', (text) => {
    expect(linesOf('code-and-templates', text)).toHaveLength(1);
  });

  it('say how fast the time of a pattern grows, and nothing of the file', () => {
    const known = (text: string) => findPlaces(['slow-patterns'], 'a.ts', [text])[0]?.known;
    expect(known('x.replace(/\\s+$/, "")')).toMatch(/^square: /);
    expect(known('x = /^(a+)+$/')).toMatch(/^exponential: /);
  });

  it('come in the order of the catalog and the file, and only for what was asked', () => {
    const text = ['eval(a);', 'fetch(b);', 'eval(c);'];
    expect(findPlaces([], 'a.ts', text)).toEqual([]);
    expect(findPlaces(['outgoing-data', 'code-and-templates'], 'a.ts', text)).toEqual([
      { probe: 'code-and-templates', line: 1 },
      { probe: 'code-and-templates', line: 3 },
      { probe: 'outgoing-data', line: 2 },
    ]);
  });

  it('are found quickly, also in text made to be slow', () => {
    // Each piece starts what one of the patterns looks for, and never ends it.
    const pieces = [
      ...[' ', 'a', '(', '`', '`<a ', '${', "'", '"', '*/ ', '--> ', 'WHERE ', 'limit ', 'body '],
      ...[
        'import ',
        'export {',
        "import '",
        'from a ',
        'const a ',
        'function a',
        'password ',
        'app',
      ],
      ...[
        'log(',
        'console.log(',
        'print(',
        'res ',
        'curl ',
        'git ',
        'npm ',
        'fs.',
        'chmod(',
        'if ',
      ],
      ...['host ', 'header ', 'download', 'private ', 'params.id', '_valid', 'a(b) ', '\t(a'],
    ];
    for (const piece of pieces) {
      const line = piece.repeat(2000).slice(0, 1999);
      const lines = Array.from({ length: 50 }, () => ` ${line}`);
      const rest = PROBE_IDS.filter((id) => PROBES[id].places !== 'slow-patterns');
      // 100,000 characters for 26 probes.
      expect(
        cpuMsOf(() => findPlaces(rest, 'a.ts', lines)),
        piece,
      ).toBeLessThan(1500);
    }
    const nested = Array.from(
      { length: 5000 },
      (_, at) => `${' '.repeat(at % 90)}function f${at}() {`,
    );
    expect(cpuMsOf(() => findPlaces(['deep-nesting'], 'a.ts', nested))).toBeLessThan(1500);
  }, 60_000);
});

describe('the catalog', () => {
  it('has no weakness without a number, and every text that a question needs', () => {
    for (const id of PROBE_IDS) {
      const { cwes, title, ask, wrong, fine } = PROBES[id];
      expect(cwes.every((cwe) => /^CWE-\d+$/.test(cwe)) && new Set(cwes).size === cwes.length).toBe(
        true,
      );
      expect(title.length).toBeLessThanOrEqual(200);
      expect(ask.length > 0 && wrong.length > 0 && fine.length > 0).toBe(true);
    }
  });
});
