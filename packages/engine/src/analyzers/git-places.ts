import type { FileFinding } from '@bendyline/linie';
import type { SnapshotFile } from '@bendyline/linie-store';
import { fileKind } from './file-kind.ts';
import { gitSettings, isInclude } from './git-config.ts';
import { checkGitConfig, checkGitHook } from './project-files.ts';
import { type Rule, SourceText } from './source-text.ts';

/**
 * Git does not only read `.git/config` and `.git/hooks`. Settings can include other files, a `.git`
 * file can name another folder, and any folder that looks like a repository is one, also when it
 * came with a clone. What a single file is depends on others here, so this looks at a snapshot as a
 * whole, after the checks of single files.
 */

/** A snapshot as this check needs it. It looks at nothing else on the computer. */
export interface PlacesInput {
  files: readonly SnapshotFile[];
  /** Where the folder is, as settings can name it in full. Null when it is not on this computer. */
  folder: string | null;
  /** What the snapshot leaves out, each with all that is below it. */
  omitted: readonly string[];
  /** The text of a file, or null when it is too large or cannot be read. */
  read(file: SnapshotFile): Promise<string | null>;
  /** What a link names. */
  targetOf(link: SnapshotFile): string;
}

export interface FoundInPlace {
  path: string;
  /** The hash of the file at that path. */
  file: string;
  finding: FileFinding;
}

const EMBEDDED_CONFIG: Rule = {
  id: 'autorun/git-config',
  severity: 'high',
  confidence: 'medium',
  title: 'A git setting in this folder runs a program',
  detail:
    'This folder is a git repository of its own, without a `.git` folder. Git runs the program during ordinary commands in here, such as `git status`. Unlike `.git`, such a folder can come with a clone.',
  cwe: 'CWE-426',
};
const EMBEDDED_HOOK: Rule = {
  id: 'autorun/git-hook',
  severity: 'medium',
  confidence: 'medium',
  title: 'A git hook is installed',
  detail:
    'This folder is a git repository of its own, without a `.git` folder. Git runs the hook on actions such as commit and push in here. Unlike `.git`, such a folder can come with a clone.',
  cwe: null,
};
const NAMED_CONFIG: Rule = {
  ...EMBEDDED_CONFIG,
  detail:
    'Git reads this file because its other settings lead here. It runs the program during ordinary commands such as `git status`. Check who set that up.',
};
const NAMED_HOOK: Rule = {
  ...EMBEDDED_HOOK,
  severity: 'low',
  detail:
    'Git runs it on actions such as commit and push, because `.git` leads here. Cloning never sets that up, so check who did.',
};
const UNCHECKED: Rule = {
  id: 'autorun/git-elsewhere',
  severity: 'medium',
  confidence: 'medium',
  title: 'Git reads settings that Linie did not check',
  detail:
    'This names a place that Linie left out. Git settings and hooks there can run programs. Look at them before you use git in this folder.',
  cwe: 'CWE-426',
};
const OUTSIDE: Rule = {
  ...UNCHECKED,
  severity: 'low',
  detail:
    'This names a place outside the folder that Linie checked. Git settings and hooks there can run programs. Check that you know it.',
};
const ON_NETWORK: Rule = {
  ...UNCHECKED,
  detail:
    'This names a place on another computer. Whoever controls it decides which programs git runs here.',
};

/** Files that make a folder in `.git` matter to git. The store leaves out HEAD there. */
const SPEAKS = new Set(['config', 'config.worktree', 'commondir', 'hooks']);
const IN_GIT = /(?:^|\/)\.git\//i;

/** No path on a computer is longer, or deeper than anyone would make it. */
const MAX_PATH = 4096;
const MAX_DEPTH = 200;
/** Links followed for one path. They can go around in circles. */
const MAX_LINKS = 100;
/** Files that one file of settings may include. */
const MAX_INCLUDES = 1000;
/** Characters read for one snapshot. Real settings take a few hundred for each repository. */
const MAX_READ = 32 * 1024 * 1024;

/** Where something is: in the snapshot, or why it is not. */
type Place =
  /** `isShort` for a name such as `NODE_M~1`, which Windows takes for a longer one. */
  | { where: 'here'; path: string; isShort?: boolean }
  | { where: 'outside' | 'network' | 'unclear'; path?: undefined };

/** The line that names a place. */
interface Mention {
  source: SourceText;
  offset: number;
}

type Found = Place & {
  /** The folder that a relative path in this file starts from. */
  base: string;
  /** The last link on the way. */
  via: Mention | null;
};

/** Everything git would read as settings or run as a hook, beyond what single files show. */
export async function checkGitPlaces(input: PlacesInput): Promise<FoundInPlace[]> {
  const places = new GitPlaces(input);
  for (const file of input.files) await places.start(file);
  return places.findings();
}

class GitPlaces {
  readonly #input: PlacesInput;
  /** The folders down to the scanned one. */
  readonly #root: readonly string[];
  readonly #omitted: ReadonlySet<string>;
  readonly #folders = new Map<string, SnapshotFile[]>();
  /** The folders that were asked for, by the names in them. */
  readonly #opened = new Map<string, Map<string, SnapshotFile[]>>();
  readonly #sources = new Map<SnapshotFile, SourceText | null>();
  readonly #done = new Set<string>();
  #left = MAX_READ;

  constructor(input: PlacesInput) {
    this.#input = input;
    // Nothing can name a folder that is not on this computer.
    this.#root = input.folder === null ? ['\0'] : partsOf(input.folder.replaceAll('\\', '/'));
    this.#omitted = new Set(input.omitted.map((path) => (path === '.' ? '' : path.toLowerCase())));
  }

  findings(): FoundInPlace[] {
    return [...this.#sources].flatMap(([{ path, hash }, source]) => {
      // Several paths can lead over the same link.
      const byPlace = new Map(
        source?.findings.map((finding) => [`${finding.rule} ${finding.line}`, finding]),
      );
      return [...byPlace.values()].map((finding) => ({ path, file: hash, finding }));
    });
  }

  /** Follow a file, when it is one that git starts from. */
  async start(file: SnapshotFile): Promise<void> {
    const [folder, name] = split(file.path);
    const lower = name.toLowerCase();
    if (IN_GIT.test(file.path)) {
      if (fileKind(file.path) === 'git-hook') await this.#repository(split(folder)[0]);
      else if (SPEAKS.has(lower)) await this.#repository(folder);
    } else if (lower === '.git') {
      await this.#redirect(file);
    } else if (lower === 'head' && (await this.#isHead(file))) {
      await this.#repository(folder, file);
    }
  }

  /** Whether git takes the folder with this file for a repository. */
  async #isHead(file: SnapshotFile): Promise<boolean> {
    if (file.kind === 'link') return this.#input.targetOf(file).startsWith('refs/');
    const source = await this.#open(file);
    return !source || /^(?:ref:\s*refs\/|[0-9a-f]{40})/i.test(source.text);
  }

  /** A `.git` that is not a folder but names one. */
  async #redirect(file: SnapshotFile): Promise<void> {
    const source = await this.#open(file);
    if (!source) return;
    const text = withoutNewlines(source.text);
    const named = file.kind === 'link' ? text : text.startsWith('gitdir: ') ? text.slice(8) : null;
    if (!named) return;
    const by = { source, offset: 0 };
    for (const found of this.#follow(this.#locate(split(file.path)[0], named))) {
      if (found.where !== 'here') {
        // The project itself is a worktree or a submodule, with a repository elsewhere.
        if (found.where !== 'outside' || !isUsual(named)) report(found, by);
      } else if (this.#isRepository(found.path)) {
        await this.#repository(found.path, file);
      } else if (this.#isOmitted(found)) {
        source.report(UNCHECKED, 0);
      }
    }
  }

  /** Check what git reads in a repository. `named` is the file that shows that it is one. */
  async #repository(folder: string, named?: SnapshotFile): Promise<void> {
    if (!this.#isFirst('repository', folder)) return;
    const isOwn = IN_GIT.test(`${folder}/`);
    // What a `.git` folder has not is no news. The snapshot says what it leaves out there.
    const by = named && !isOwn ? { source: await this.#openAnyway(named), offset: 0 } : null;
    const folders = [folder];
    for await (const { source } of this.#read(inFolder(folder, 'commondir'), by)) {
      const common = this.#locate(folder, withoutNewlines(source.text));
      for (const found of this.#follow(common)) {
        if (found.where !== 'here') report(found, { source, offset: 0 });
        else if (this.#isRepository(found.path)) folders.push(found.path);
        else if (this.#isOmitted(found)) source.report(UNCHECKED, 0);
      }
    }
    for (const each of folders) {
      const config = isOwn ? NAMED_CONFIG : EMBEDDED_CONFIG;
      await this.#settings(inFolder(each, 'config'), by, config);
      await this.#settings(inFolder(each, 'config.worktree'), by, config);
      await this.#hooks(inFolder(each, 'hooks'), isOwn ? NAMED_HOOK : EMBEDDED_HOOK);
    }
  }

  async #settings(place: Place, by: Mention | null, rule: Rule): Promise<void> {
    for await (const { file, source, base } of this.#read(place, by)) {
      if (!this.#isFirst('settings', file.path)) continue;
      // The checks of single files know these.
      if (fileKind(file.path) !== 'git-config') checkGitConfig(source, rule);
      let left = MAX_INCLUDES;
      for (const setting of gitSettings(source.text)) {
        if (!isInclude(setting) || !setting.value) continue;
        const { offset } = setting;
        if (left-- === 0) {
          source.report(UNCHECKED, offset);
          break;
        }
        const included = this.#locate(base, setting.value);
        await this.#settings(included, { source, offset }, NAMED_CONFIG);
      }
    }
  }

  async #hooks(place: Place, rule: Rule): Promise<void> {
    for (const found of this.#follow(place)) {
      if (found.where !== 'here') {
        report(found, found.via);
        continue;
      }
      const hooks = this.#filesIn(found.path);
      if (hooks.length === 0 && this.#isOmitted(found)) found.via?.source.report(UNCHECKED, 0);
      for (const hook of hooks) {
        // Git never runs these.
        if (/\.sample$/i.test(hook.path)) continue;
        for await (const { file, source } of this.#read({ where: 'here', path: hook.path }, null)) {
          if (fileKind(file.path) === 'git-hook' || !this.#isFirst('hook', file.path)) continue;
          checkGitHook(source, rule);
        }
      }
    }
  }

  /**
   * The files that git opens at a place. What Linie did not check is reported, where a line or a
   * link leads there. Git takes no notice of files that are missing.
   */
  async *#read(
    place: Place,
    by: Mention | null,
  ): AsyncGenerator<{ file: SnapshotFile; source: SourceText; base: string }> {
    for (const found of this.#follow(place)) {
      const mention = found.via ?? by;
      if (found.where !== 'here') {
        report(found, mention);
        continue;
      }
      const files = this.#at(found.path).filter(({ kind }) => kind === 'file');
      if (files.length === 0 && this.#isOmitted(found)) {
        mention?.source.report(UNCHECKED, mention.offset);
      }
      for (const file of files) {
        const source = await this.#open(file);
        if (source) yield { file, source, base: found.base };
        else mention?.source.report(UNCHECKED, mention.offset);
      }
    }
  }

  /** The text of a file or what a link names, with what was found there. */
  async #open(file: SnapshotFile): Promise<SourceText | null> {
    const known = this.#sources.get(file);
    if (known !== undefined) return known;
    const text = file.kind === 'link' ? this.#input.targetOf(file) : await this.#input.read(file);
    this.#left -= text?.length ?? 0;
    const source = text === null || this.#left < 0 ? null : new SourceText(text);
    this.#sources.set(file, source);
    return source;
  }

  /** The same, with the path in place of a text that cannot be read, so it can be reported. */
  async #openAnyway(file: SnapshotFile): Promise<SourceText> {
    const source = (await this.#open(file)) ?? new SourceText(file.path);
    this.#sources.set(file, source);
    return source;
  }

  /** Find the place that a path names, from the folder that it starts in. */
  #locate(from: string, named: string): Place {
    if (named.length > MAX_PATH) return { where: 'unclear' };
    // Windows takes both.
    const path = named.replaceAll('\\', '/');
    const isFull = /^(?:\/|~|%\(|[a-z]:)/i.test(path);
    const parts = isFull ? [] : [...this.#root, ...partsOf(from)];
    for (const part of partsOf(path)) {
      if (part === '..') parts.pop();
      else if (part !== '.') parts.push(part);
    }
    if (parts.length > MAX_DEPTH) return { where: 'unclear' };
    if (this.#root.every((part, at) => part.toLowerCase() === parts[at]?.toLowerCase())) {
      const inside = parts.slice(this.#root.length).join('/');
      return { where: 'here', path: inside, isShort: /~\d/.test(inside) };
    }
    // Windows reaches the Linux on the same computer this way too.
    const isRemote = /^\/\/(?!wsl(?:\$|\.localhost)\/)/i.test(path);
    return { where: isRemote ? 'network' : 'outside' };
  }

  /** Follow the links on the way to a place. Names can differ in case alone, so there can be several. */
  *#follow(
    place: Place,
    left = { links: MAX_LINKS },
    base?: string,
    via: Mention | null = null,
  ): Generator<Found> {
    if (place.where !== 'here') {
      yield { ...place, base: '', via };
      return;
    }
    const parts = place.path.split('/');
    for (let at = 1; at <= parts.length; at++) {
      const start = parts.slice(0, at).join('/');
      for (const link of this.#at(start)) {
        if (link.kind !== 'link') continue;
        if (left.links-- <= 0) {
          yield { where: 'unclear', base: '', via };
          return;
        }
        const target = this.#input.targetOf(link);
        let source = this.#sources.get(link);
        if (!source) {
          source = new SourceText(target);
          this.#sources.set(link, source);
        }
        const [folder] = split(link.path);
        const named = this.#locate(folder, target);
        const rest = parts.slice(at);
        const next: Place =
          named.where === 'here'
            ? { ...named, path: [named.path, ...rest].filter(Boolean).join('/') }
            : named;
        // A path in a file starts where the link to the file is, not where that leads.
        const from = rest.length === 0 ? (base ?? folder) : base;
        yield* this.#follow(next, left, from, { source, offset: 0 });
      }
    }
    yield { ...place, base: base ?? split(place.path)[0], via };
  }

  /** The files and links at a path. Most computers take names that differ in case for the same. */
  #at(path: string): readonly SnapshotFile[] {
    const [folder, name] = split(path);
    return this.#namesIn(folder).get(name.toLowerCase()) ?? [];
  }

  #filesIn(folder: string): readonly SnapshotFile[] {
    return [...this.#namesIn(folder).values()].flat();
  }

  #isRepository(folder: string): boolean {
    const names = this.#namesIn(folder);
    return names.has('head') || [...SPEAKS].some((name) => names.has(name));
  }

  #namesIn(folder: string): Map<string, SnapshotFile[]> {
    const key = folder.toLowerCase();
    let names = this.#opened.get(key);
    if (!names) {
      if (this.#folders.size === 0) this.#sortByFolder();
      names = Map.groupBy(this.#folders.get(key) ?? [], ({ path }) => split(path)[1].toLowerCase());
      this.#opened.set(key, names);
    }
    return names;
  }

  #sortByFolder(): void {
    for (const file of this.#input.files) {
      const key = split(file.path)[0].toLowerCase();
      const others = this.#folders.get(key);
      if (others) others.push(file);
      else this.#folders.set(key, [file]);
    }
  }

  /** Whether the snapshot leaves a place out, so that something may be there. */
  #isOmitted({ path, isShort }: Extract<Place, { where: 'here' }>): boolean {
    if (isShort || this.#omitted.has('')) return true;
    const parts = path.toLowerCase().split('/');
    return parts.some((_, at) => this.#omitted.has(parts.slice(0, at + 1).join('/')));
  }

  #isFirst(what: string, path: string): boolean {
    const key = `${what} ${path}`;
    if (this.#done.has(key)) return false;
    this.#done.add(key);
    return true;
  }
}

/** Report a place that is not in the snapshot, at the line that names it. */
function report({ where }: Place, by: Mention | null): void {
  const rule = where === 'outside' ? OUTSIDE : where === 'network' ? ON_NETWORK : UNCHECKED;
  by?.source.report(rule, by.offset);
}

/** Whether a path is where git keeps the repository of a worktree or a submodule. */
function isUsual(path: string): boolean {
  return /(?:\/\.git\/modules\/.+|\/worktrees\/[^/]+)$/i.test(path.replaceAll('\\', '/'));
}

function inFolder(folder: string, name: string): Place {
  return { where: 'here', path: folder ? `${folder}/${name}` : name };
}

function split(path: string): [folder: string, name: string] {
  const at = path.lastIndexOf('/');
  return at === -1 ? ['', path] : [path.slice(0, at), path.slice(at + 1)];
}

function partsOf(path: string): string[] {
  return path.split('/').filter(Boolean);
}

/** A pattern for this takes very long on a file with many of them. */
function withoutNewlines(text: string): string {
  let end = text.length;
  while (end > 0 && (text[end - 1] === '\n' || text[end - 1] === '\r')) end--;
  return text.slice(0, end);
}
