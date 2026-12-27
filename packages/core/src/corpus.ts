import { z } from 'zod';
import { GitHubHostSchema, GitHubOwnerSchema, GitHubRepoSchema } from './git.ts';
import { ScanProfileSchema } from './scan.ts';

/** A SHA-256 in lowercase hex. */
export const HashSchema = z.string().regex(/^[0-9a-f]{64}$/);

const FolderSourceSchema = z.strictObject({
  kind: z.literal('folder'),
  path: z.string().min(1),
});

/** Every package that a lockfile installs. */
const NpmProjectSourceSchema = z.strictObject({
  kind: z.literal('npm-project'),
  /** The lockfile. */
  path: z.string().min(1),
});

const NpmPackageSourceSchema = z.strictObject({
  kind: z.literal('npm-package'),
  name: z.string().min(1),
  version: z.string().min(1),
});

/** Every package that the lockfiles of a folder install. It belongs to the corpus of that folder. */
const DependenciesSourceSchema = z.strictObject({
  kind: z.literal('dependencies'),
  /** The folder. */
  path: z.string().min(1),
});

/** The files that one branch changes compared with another. */
const GitRangeSourceSchema = z.strictObject({
  kind: z.literal('git-range'),
  /** A folder in the repository. */
  path: z.string().min(1),
  base: z.string().min(1),
  head: z.string().min(1),
});

/** Files that git tracks and that differ from the last commit: work that is not committed yet. */
const GitWorkSourceSchema = z.strictObject({
  kind: z.literal('git-work'),
  /** The folder of the project. */
  path: z.string().min(1),
  /** Only what is staged for the next commit. */
  staged: z.boolean(),
});

/** The files that a pull request on GitHub changes, as they were and as they are. */
const PullRequestSourceSchema = z.strictObject({
  kind: z.literal('pull-request'),
  /** The folder of the project whose remote names the repository. */
  path: z.string().min(1),
  host: GitHubHostSchema,
  owner: GitHubOwnerSchema,
  repo: GitHubRepoSchema,
  number: z.number().int().min(1),
});

/** Everything inside an archive, package or installer. */
const ReleaseSourceSchema = z.strictObject({
  kind: z.literal('release'),
  path: z.string().min(1),
  /** The release to compare it with. */
  previous: z.string().min(1).nullable(),
});

/** What a website sends to everyone who visits it. */
const WebsiteSourceSchema = z.strictObject({
  kind: z.literal('website'),
  /** The page to start from. */
  url: z.url({ protocol: /^https?$/ }).max(2000),
});

/** Where a corpus comes from. */
export const CorpusSourceSchema = z.discriminatedUnion('kind', [
  FolderSourceSchema,
  NpmProjectSourceSchema,
  NpmPackageSourceSchema,
  DependenciesSourceSchema,
  GitRangeSourceSchema,
  GitWorkSourceSchema,
  PullRequestSourceSchema,
  ReleaseSourceSchema,
  WebsiteSourceSchema,
]);
export type CorpusSource = z.infer<typeof CorpusSourceSchema>;

/** One line that tells people where a corpus comes from. */
export function describeSource(source: CorpusSource): string {
  switch (source.kind) {
    case 'npm-package':
      return `npm package ${source.name}@${source.version}`;
    case 'dependencies':
      return `What ${source.path} depends on`;
    case 'git-range':
      return `${source.path}, ${source.head} compared with ${source.base}`;
    case 'git-work':
      return `${source.path}, ${source.staged ? 'staged changes' : 'changes not committed'} compared with the last commit`;
    case 'pull-request':
      return `${source.path}, pull request ${source.number} of ${source.host}/${source.owner}/${source.repo}`;
    case 'release':
      return source.previous ? `${source.path}, compared with ${source.previous}` : source.path;
    case 'website':
      return source.url;
    default:
      return source.path;
  }
}

/** Whether a corpus has a folder for each package, instead of the files of one project. */
export function holdsPackages({ kind }: CorpusSource): boolean {
  return kind === 'npm-project' || kind === 'npm-package' || kind === 'dependencies';
}

/** Whether a corpus holds what the project in another one depends on. */
export function belongsTo({ source }: Corpus, project: Corpus): boolean {
  return (
    source.kind === 'dependencies' &&
    project.source.kind === 'folder' &&
    source.path === project.source.path
  );
}

/** Kinds of corpus that compare two states of a project's repository. */
export const COMPARISON_KINDS = ['git-range', 'git-work', 'pull-request'] as const;

/** Whether a corpus compares two states of the repository that a project is in. */
export function isComparison(source: CorpusSource): boolean {
  return (COMPARISON_KINDS as readonly string[]).includes(source.kind);
}

/** Whether a corpus is a part of a project: what it depends on, or one of its comparisons. */
export function isPartOf(corpus: Corpus, project: Corpus): boolean {
  const { source } = corpus;
  return (
    (source.kind === 'dependencies' || isComparison(source)) &&
    project.source.kind === 'folder' &&
    'path' in source &&
    source.path === project.source.path
  );
}

/**
 * Whether a file belongs to git and not to the project: anything in `.git`, or the file of that name
 * that a worktree or submodule has. It is never shared and can hold the user's credentials, so no
 * model sees it. That goes for folders only. In what others deliver, such as a package, `.git` is a
 * place to hide code like any other.
 */
export function isGitsOwn({ kind }: CorpusSource, path: string): boolean {
  return kind === 'folder' && /(?:^|\/)\.git(?:\/|$)/i.test(path);
}

/** Installed packages are third-party code with its own kind of scan. */
export const DEFAULT_IGNORE: readonly string[] = ['node_modules'];

export const CorpusSettingsSchema = z.strictObject({
  /**
   * Files and folders to leave out. A rule without a slash matches that name
   * anywhere; a rule with one matches that path from the root. No wildcards.
   */
  ignore: z.array(z.string().min(1)),
  /** The kind of scan that the user chose last in the app. Missing until they choose one. */
  scan: ScanProfileSchema.optional(),
});
export type CorpusSettings = z.infer<typeof CorpusSettingsSchema>;

export const CorpusSchema = z.strictObject({
  id: z.string().min(1),
  name: z.string().min(1).max(200),
  source: CorpusSourceSchema,
  settings: CorpusSettingsSchema,
  createdAt: z.number().int(),
});
export type Corpus = z.infer<typeof CorpusSchema>;

/** Something that exists in the corpus but is not in its snapshot, and why. */
export const OmissionSchema = z.strictObject({
  path: z.string(),
  reason: z.enum([
    /** An ignore rule in the corpus settings. */
    'ignored',
    /** Git's own storage. Settings and hooks that can run something are still included. */
    'git-internals',
    /** Linie's own data directory. */
    'linie-data',
    /** Not a file, folder or link: a device, pipe or socket. */
    'special',
    /** The system refused to read it. */
    'unreadable',
    /** A package or page that Linie could not get or unpack. */
    'not-downloaded',
    /** A file in a release that Linie cannot look inside. */
    'not-opened',
    /** An address on a website that Linie chose not to ask for. */
    'not-requested',
    /** A file that git could not merge, so it has no one version to check. */
    'conflict',
  ]),
  detail: z.string().optional(),
});
export type Omission = z.infer<typeof OmissionSchema>;

export const SnapshotSchema = z.strictObject({
  id: z.number().int(),
  corpusId: z.string(),
  /** Hash of the root tree. Equal roots mean equal content. */
  root: HashSchema,
  parentId: z.number().int().nullable(),
  createdAt: z.number().int(),
  /** When a scan last found the corpus in this state. */
  checkedAt: z.number().int(),
  files: z.number().int(),
  bytes: z.number().int(),
  omissions: z.array(OmissionSchema),
});
export type Snapshot = z.infer<typeof SnapshotSchema>;

export const FileChangeSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('added'), path: z.string(), hash: HashSchema }),
  z.strictObject({ type: z.literal('removed'), path: z.string(), hash: HashSchema }),
  z.strictObject({
    type: z.literal('modified'),
    path: z.string(),
    hash: HashSchema,
    previousHash: HashSchema,
  }),
  z.strictObject({
    type: z.literal('renamed'),
    path: z.string(),
    previousPath: z.string(),
    hash: HashSchema,
  }),
]);
export type FileChange = z.infer<typeof FileChangeSchema>;
