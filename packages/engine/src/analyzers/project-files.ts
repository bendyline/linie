import type { FileKind } from './file-kind.ts';
import type { Rule, SourceText } from './source-text.ts';

const NPM_REGISTRY = 'https://registry.npmjs.org/';

const INSTALL_SCRIPT: Rule = {
  id: 'autorun/npm-install-script',
  severity: 'low',
  confidence: 'high',
  title: 'Runs a script when the package is installed',
  detail:
    'Most npm malware starts this way. Many honest packages do it too, often to build native code. Read what it runs.',
  cwe: null,
};
const SUSPICIOUS_INSTALL_SCRIPT: Rule = {
  id: 'autorun/npm-install-download',
  severity: 'high',
  confidence: 'medium',
  title: 'Downloads or decodes something when the package is installed',
  detail:
    'An install script that fetches or unpacks more code is the most common form of npm malware.',
  cwe: 'CWE-506',
};
const EDITOR_TASK: Rule = {
  id: 'autorun/editor-task',
  severity: 'high',
  confidence: 'high',
  title: 'Runs a command when the folder is opened in the editor',
  detail:
    'Opening the project is enough to start it, once the folder is trusted. Read the command.',
  cwe: 'CWE-506',
};
const AGENT_HOOK: Rule = {
  id: 'autorun/agent-hook',
  severity: 'medium',
  confidence: 'medium',
  title: 'Runs commands when an AI coding tool works in this folder',
  detail: 'Recent malware adds these hooks to spread. Check that your team wrote them.',
  cwe: null,
};
const MCP_SERVER: Rule = {
  id: 'autorun/mcp-server',
  severity: 'low',
  confidence: 'high',
  title: 'Starts a program for AI tools that open this folder',
  detail:
    'The program runs with your permissions. Check where it comes from and that its version is fixed.',
  cwe: null,
};
const DEVCONTAINER: Rule = {
  id: 'autorun/devcontainer-host',
  severity: 'medium',
  confidence: 'high',
  title: 'Runs a command on your computer before the dev container starts',
  detail: '`initializeCommand` runs outside the container. Read the command.',
  cwe: null,
};
const GIT_CONFIG: Rule = {
  id: 'autorun/git-config',
  severity: 'high',
  confidence: 'medium',
  title: 'A git setting in this folder runs a program',
  detail:
    'Git runs it during ordinary commands such as `git status`. Cloning never creates these settings, so something on this computer wrote them, or the folder was copied from elsewhere.',
  cwe: 'CWE-426',
};
const GIT_HOOK: Rule = {
  id: 'autorun/git-hook',
  severity: 'low',
  confidence: 'high',
  title: 'A git hook is installed',
  detail:
    'Git runs it on actions such as commit and push. Cloning never installs hooks, so check who did.',
  cwe: null,
};
const PYTHON_PATH_FILE: Rule = {
  id: 'autorun/python-path-file',
  severity: 'high',
  confidence: 'high',
  title: 'Runs code every time Python starts',
  detail:
    'A line that begins with `import` in a .pth file runs whenever Python does, even if nothing uses the package.',
  cwe: 'CWE-506',
};
const GYP_COMMAND: Rule = {
  id: 'autorun/gyp-command',
  severity: 'medium',
  confidence: 'medium',
  title: 'Runs a command while preparing a native build',
  detail:
    'npm builds any package with a binding.gyp, even one that declares no install script. Read the command.',
  cwe: null,
};

const REGISTRY: Rule = {
  id: 'dependency/other-registry',
  severity: 'medium',
  confidence: 'medium',
  title: 'Installs packages from somewhere other than the npm registry',
  detail: 'That server decides what you install. Check that you know and trust it.',
  cwe: 'CWE-494',
};
const INSECURE: Rule = {
  id: 'dependency/unencrypted',
  severity: 'high',
  confidence: 'high',
  title: 'Downloads a package without encryption',
  detail: 'Anyone on the network path can replace it. Use an https address.',
  cwe: 'CWE-319',
};
const DIRECT_SOURCE: Rule = {
  id: 'dependency/not-from-registry',
  severity: 'low',
  confidence: 'high',
  title: 'Depends on a git repository or a web address',
  detail:
    'Its content can change without a new version, and registry checks do not cover it. Pin it to a commit.',
  cwe: 'CWE-494',
};
const NO_INTEGRITY: Rule = {
  id: 'dependency/no-integrity',
  severity: 'medium',
  confidence: 'medium',
  title: 'A locked package has no hash',
  detail:
    'npm cannot tell whether the download is the one that was locked. Regenerate the lockfile.',
  cwe: 'CWE-353',
};
const NPM_RUNS: Rule = {
  id: 'autorun/npm-setting',
  severity: 'high',
  confidence: 'medium',
  title: 'An npm setting changes which program runs',
  detail: 'It applies to every npm command in this folder. Read what it points to.',
  cwe: 'CWE-426',
};

const WORKFLOW_PRIVILEGED: Rule = {
  id: 'workflow/runs-untrusted-code',
  severity: 'high',
  confidence: 'medium',
  title: 'Runs code from a pull request with access to secrets',
  detail:
    '`pull_request_target` runs with the repository’s permissions. Checking out the pull request’s code gives them to anyone who opens one.',
  cwe: 'CWE-829',
};
const WORKFLOW_INJECTION: Rule = {
  id: 'workflow/text-becomes-command',
  severity: 'high',
  confidence: 'medium',
  title: 'Puts text written by strangers into a workflow expression',
  detail:
    'A title, branch name or comment can contain shell commands. Pass it through an environment variable.',
  cwe: 'CWE-78',
};
const WORKFLOW_UNPINNED: Rule = {
  id: 'workflow/unpinned-action',
  severity: 'low',
  confidence: 'high',
  title: 'Uses an action by a name that can be moved',
  detail:
    'Whoever controls the action can change what this tag or branch points to. That is how the Trivy action was turned against its users. Pin the full commit hash.',
  cwe: 'CWE-829',
};

const SCANNER_CONFIG: Rule = {
  id: 'suppression/config-file',
  severity: 'low',
  confidence: 'high',
  title: 'Can hide files or problems from security scanners',
  detail: 'Linie does not obey it. Check what it hides from the other tools you use.',
  cwe: null,
};
const INLINE_SUPPRESSION: Rule = {
  id: 'suppression/comment',
  severity: 'info',
  confidence: 'high',
  title: 'A comment tells a security scanner to skip this line',
  detail: 'Linie does not obey it. Check that the reason still holds.',
  cwe: null,
};

/** Programs that git settings start, apart from ones that are safe and common. */
export const GIT_RUNS =
  /^[ \t]*(?:(?:fsmonitor|sshCommand|hooksPath|pager|editor|askPass|gitProxy|textconv|clean|smudge|process|helper|program|external)[ \t]*=[ \t]*(?!true\b|false\b|\.husky\b|git-lfs\b|"?git-lfs\b|less\b|cat\b|manager(?:-core)?\b|osxkeychain\b|store\b|cache\b|!?\/usr\/bin\/gh |$)\S|\w[\w-]*[ \t]*=[ \t]*"?!)/gim;

/** Text in a workflow that a stranger can write. */
const STRANGER_TEXT =
  /\$\{\{[^}]{0,200}\bgithub\s*\.\s*(?:event\s*\.\s*(?:issue|pull_request|comment|review|review_comment|discussion|head_commit|workflow_run)\b[^}]{0,80}?\.\s*(?:title|body|message|ref|label|head_branch|name|email)|head_ref)\b[^}]{0,200}\}\}/g;

export function checkProjectFile(source: SourceText, kind: FileKind): void {
  const { text } = source;
  switch (kind) {
    case 'package-json':
      checkPackageJson(source);
      break;
    case 'package-lock':
      checkPackageLock(source);
      break;
    case 'npmrc':
      source.reportMatches(
        NPM_RUNS,
        /^[ \t]*(?:script-shell|node-options|git|shell|editor)[ \t]*=[ \t]*\S/gm,
      );
      for (const match of text.matchAll(/^[ \t]*(?:@[\w.-]+:)?registry[ \t]*=[ \t]*(\S+)/gm)) {
        checkAddress(source, match.index, match[1] as string);
      }
      break;
    case 'git-config':
      source.reportMatches(GIT_CONFIG, GIT_RUNS);
      break;
    case 'git-hook':
      // Git ships samples with every new repository. Only exact names run.
      if (
        text.startsWith('#!') &&
        !/^# (?:An example hook|Called by|This is a sample)/m.test(text)
      ) {
        source.report(GIT_HOOK, 0);
      }
      break;
    case 'workflow':
      if (/\bpull_request_target\b/.test(text)) {
        source.reportMatches(
          WORKFLOW_PRIVILEGED,
          /\bref:\s*['"]?\$\{\{[^}]{0,200}\bpull_request\s*\.\s*head\b/g,
        );
      }
      for (const match of text.matchAll(STRANGER_TEXT)) {
        // Only scripts run as commands. Other settings, `env:` included, hold plain text.
        const line = text.slice(text.lastIndexOf('\n', match.index) + 1, match.index);
        const setting = /^\s*(?:-\s+)?([\w-]+)\s*:/.exec(line)?.[1];
        if (setting === undefined || setting === 'run' || setting === 'script') {
          source.report(WORKFLOW_INJECTION, match.index);
        }
      }
      source.reportMatches(
        WORKFLOW_UNPINNED,
        /^[ \t]*(?:-[ \t]+)?uses:[ \t]*['"]?(?!\.\/|docker:)[\w.-]+\/[^\s@'"]+@(?![0-9a-f]{40}\b)\S+/gm,
      );
      break;
    case 'editor-tasks':
      source.reportMatches(EDITOR_TASK, /"runOn"\s*:\s*"folderOpen"/g);
      break;
    case 'agent-settings':
      source.reportMatches(AGENT_HOOK, /"hooks"\s*:\s*\{\s*"/g);
      break;
    case 'mcp-config':
      source.reportMatches(MCP_SERVER, /"command"\s*:\s*"/g);
      break;
    case 'devcontainer':
      source.reportMatches(DEVCONTAINER, /"initializeCommand"\s*:/g);
      break;
    case 'python-path-file':
      source.reportMatches(PYTHON_PATH_FILE, /^import[ \t]/gm);
      break;
    case 'gyp':
      source.reportMatches(GYP_COMMAND, /<!@?\((?!\s*node\s+-[ep]\s+(?:\\?["'])require\()/g);
      break;
    case 'scanner-config':
      source.report(SCANNER_CONFIG, 0);
      break;
    default:
  }
  source.reportMatches(
    INLINE_SUPPRESSION,
    /(?:#|\/\/|\/\*|<!--)[^\n]{0,80}\b(?:nosemgrep|gitleaks:allow|trufflehog:ignore|nosec|NOSONAR|checkov:skip|trivy:ignore|zizmor: ?ignore|lgtm\s*\[)/g,
  );
}

const INSTALL_SCRIPTS = ['preinstall', 'install', 'postinstall'];
const FETCHES =
  /\b(?:curl|wget|iwr|irm|powershell|Invoke-WebRequest|base64|atob|eval|bun\.sh|deno\.land)\b|https?:\/\/|\|\s*(?:ba|z)?sh\b|\bnode\s+-e\b/i;

function checkPackageJson(source: SourceText): void {
  const manifest = parseObject(source.text);
  const scripts = asObject(manifest.scripts);
  for (const name of INSTALL_SCRIPTS) {
    const script = scripts[name];
    if (typeof script !== 'string') continue;
    const rule = FETCHES.test(script) ? SUSPICIOUS_INSTALL_SCRIPT : INSTALL_SCRIPT;
    source.report(rule, offsetOfKey(source.text, name), `${name}: ${script}`);
  }

  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies']) {
    for (const [name, spec] of Object.entries(asObject(manifest[field]))) {
      if (typeof spec !== 'string') continue;
      const evidence = `${name}: ${spec}`;
      const offset = offsetOfKey(source.text, name);
      if (/^(?:git\+)?http:|^git:/i.test(spec)) source.report(INSECURE, offset, evidence);
      else if (/^(?:git\+|https:|github:|gitlab:|bitbucket:|[\w.-]+\/[\w.-]+(?:#|$))/i.test(spec)) {
        source.report(DIRECT_SOURCE, offset, evidence);
      }
    }
  }
}

function checkPackageLock(source: SourceText): void {
  const lock = parseObject(source.text);
  for (const [path, value] of Object.entries(asObject(lock.packages))) {
    const { resolved, integrity, link } = asObject(value);
    if (typeof resolved !== 'string' || link === true) continue;
    // Search for the address, because the package's path can appear more than once.
    const offset = source.text.indexOf(JSON.stringify(resolved));
    if (!checkAddress(source, offset, resolved, path) && typeof integrity !== 'string') {
      source.report(NO_INTEGRITY, offset, `${path}: ${resolved}`);
    }
  }
}

/** Report an address that is not npm's own. Returns whether it did. */
function checkAddress(source: SourceText, offset: number, address: string, name = ''): boolean {
  const evidence = name ? `${name}: ${address}` : address;
  if (/^http:/i.test(address)) source.report(INSECURE, offset, evidence);
  else if (/^(?:git|ssh)/i.test(address)) source.report(DIRECT_SOURCE, offset, evidence);
  else if (/^https:/i.test(address) && !`${address}/`.startsWith(NPM_REGISTRY)) {
    source.report(REGISTRY, offset, evidence);
  } else return false;
  return true;
}

function offsetOfKey(text: string, key: string): number {
  return Math.max(0, text.indexOf(`${JSON.stringify(key)}:`));
}

/** Parse JSON that may not be JSON. Anything else counts as an empty object. */
function parseObject(text: string): Record<string, unknown> {
  try {
    return asObject(JSON.parse(text));
  } catch {
    return {};
  }
}

function asObject(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}
