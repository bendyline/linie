import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  type AiModel,
  type Finding,
  type InvestigationTurn,
  LinieError,
  type ModelProgress,
  type Program,
  REMARK_KINDS,
  REPORT_KINDS,
  SEVERITIES,
  type ScanProfile,
  ScanProfileSchema,
  type ScanProgress,
  type ScanResult,
  type ScannerId,
  ScannerIdSchema,
  type Severity,
  bytes,
  describeSource,
  locationOf,
  printable,
  severityRank,
} from '@bendyline/linie';
import { Engine, type RunProgram, type Sandbox, type Scanner } from '@bendyline/linie-engine';
import {
  type AiPort,
  type StrategyChanges,
  StrategySchema,
  strategyFor,
} from '@bendyline/linie-engine/ai';
import {
  REPORT_FORMATS,
  REPORT_TYPES,
  type ReportFormat,
  type ReportType,
  exportInvestigationReport,
  writeReport,
} from '@bendyline/linie-engine/report';
import { Command, InvalidArgumentError, Option } from 'commander';
import {
  answerLines,
  assessmentLines,
  changeLine,
  changeSummary,
  commandLineLines,
  count,
  coverageLines,
  dependencyLines,
  findingLines,
  findingSummary,
  modelLine,
  omissions,
  packageLines,
  scannerLines,
  scannerStateLines,
  time,
} from './format.ts';
import {
  attachmentLines,
  investigationLine,
  lineReader,
  reportFormat,
  streamer,
  turnEndLines,
} from './investigate.ts';
import { serveMcp } from './mcp.ts';
import {
  type WordingFlags,
  newRemarks,
  wordingCommand,
  wordingLines,
  wordingSummary,
} from './wording.ts';

const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  version: string;
};

export interface CliOptions {
  /** Linie's data directory. Defaults to `$LINIE_HOME`, then `~/.linie`. */
  home?: string;
  /** How to reach models. Defaults to a private Gezel host. Closed after each command. */
  ai?: AiPort;
  write?: (text: string) => void;
  /** Shows progress on one line that is replaced, or clears it with an empty text. */
  progress?: (text: string) => void;
  /** Stops a running scan. Finished work is kept. */
  signal?: AbortSignal;
  /** Reads a line the person types, or null when there is no more. Defaults to the terminal. */
  readLine?: (prompt: string) => Promise<string | null>;
  /** How to run `gh`. Tests give their own. */
  run?: RunProgram;
  /** Where to find `gh` and `git`. Tests give their own. */
  findProgram?: (program: Program) => string | null;
  /** How to reach the network, the scanners that exist, and what confines them. For tests. */
  fetch?: typeof fetch;
  scanners?: readonly Scanner[];
  sandbox?: Sandbox;
}

/** What a command prints: text for people, or the same facts for `--json`. */
interface Output {
  json: unknown;
  text: readonly string[];
  /** Set to 1 when findings reach the severity given with `--fail-on`. */
  exitCode?: number;
}

export function createProgram(options: CliOptions = {}): Command {
  const write = options.write ?? ((text) => process.stdout.write(text));
  const progress = options.progress ?? (() => {});

  /** Wrap a command's work with the engine, `--json` and cleaning up. */
  const run =
    <Args extends unknown[]>(work: (engine: Engine, ...args: Args) => Output | Promise<Output>) =>
    async (...args: [...Args, unknown]) => {
      const command = args.at(-1) as Command;
      const engine = new Engine({
        home: options.home,
        ai: options.ai,
        run: options.run,
        findProgram: options.findProgram,
        fetch: options.fetch,
        scanners: options.scanners,
        sandbox: options.sandbox,
      });
      try {
        const output = await work(engine, ...(args.slice(0, -1) as Args));
        progress('');
        write(
          command.opts().json
            ? `${JSON.stringify(output.json, null, 2)}\n`
            : output.text.map((line) => `${line}\n`).join(''),
        );
        if (output.exitCode) process.exitCode = output.exitCode;
      } finally {
        progress('');
        await engine.close();
      }
    };
  const command = (parent: Command, usage: string, description: string) =>
    parent.command(usage).description(description).option('--json', 'print the result as JSON');

  const program = new Command('linie')
    .description('Local-first security scanner.')
    .version(manifest.version)
    .configureOutput({ writeOut: write })
    // Subcommands inherit this, so it must come before them.
    .exitOverride();

  command(program, 'init', 'Get this computer ready to review files with a model.')
    .option('--model <id>', 'model to use instead of the one Gezel recommends here')
    .option('--no-check', 'leave out the test question')
    .addHelpText('after', INIT_HELP)
    .action(
      run(async (engine, flags: { model?: string; check: boolean }) => {
        const setUp = await engine.setUpModel({
          model: flags.model,
          check: flags.check,
          signal: options.signal,
          onProgress: modelProgress(progress),
          onCheck: ({ name }) => progress(`Asking ${printable(name)} a test question`),
        });
        const { model, downloaded, checkSeconds } = setUp;
        const name = printable(model.name);
        return {
          json: { model: model.id, name: model.name, downloaded, checkSeconds },
          text: [
            ...(downloaded
              ? [
                  `Downloaded ${name}${model.downloadBytes ? `, ${bytes(model.downloadBytes)}` : ''}`,
                ]
              : []),
            ...(checkSeconds === null
              ? []
              : [`It answered a test question in ${checkSeconds.toFixed(1)} s`]),
            `Linie will review files with ${name}`,
            'Scan with it: linie scan <folder> --profile core',
          ],
        };
      }),
    );

  command(program, 'scan <name-or-folder>', 'Check everything that is new or changed.')
    .addOption(severityOption('--fail-on <severity>', 'exit with 1 for findings this serious'))
    .option('--all', 'include findings in tests, third-party code and built files')
    .addOption(
      new Option('--profile <profile>', 'how deep to go; all but light use a model')
        .choices(ScanProfileSchema.options)
        .default('light'),
    )
    .option('--dependencies', 'also check the npm packages that its lockfiles install')
    .option('--model <id>', 'model to use instead of the chosen one')
    .option(
      '--minutes <minutes>',
      'stop reviewing after this long; scan again to continue',
      minutes,
    )
    .addOption(strategyOption())
    .addHelpText('after', SCAN_HELP)
    .addHelpText('after', STRATEGY_HELP)
    .action(
      run(async (engine, target: string, flags: ScanFlags) => {
        const started = performance.now();
        const corpus = engine.corpusOrFolder(target);
        await engine.scan(corpus.id, {
          profile: flags.profile,
          dependencies: flags.dependencies,
          model: flags.model,
          minutes: flags.minutes,
          strategy: strategyIn(engine, flags),
          signal: options.signal,
          onProgress: (state) => progress(progressText(state)),
        });
        const result = engine.result(corpus.id);
        const shown = openFindings(result, flags.all);
        const { dependencies } = result;
        const isWhole = flags.dependencies || flags.profile === 'full';
        const packages =
          isWhole && dependencies?.corpusId ? engine.result(dependencies.corpusId) : null;
        const inPackages = packages ? openFindings(packages, flags.all) : [];
        const seconds = ((performance.now() - started) / 1000).toFixed(1);
        return {
          json: { ...result, usage: engine.usage },
          text: [
            `Scanned ${printable(corpus.name)} in ${seconds} s (snapshot ${result.snapshot.id})`,
            ...coverageLines(result),
            ...omissions(result.snapshot),
            '',
            findingSummary(shown),
            ...(result.changes
              ? [
                  `Since snapshot ${result.changes.sinceSnapshot}: ${result.changes.added.length} new, ${result.changes.resolved.length} gone`,
                ]
              : []),
            ...elsewhere(result, flags.all),
            ...(shown.length > 0
              ? [`See them with: linie findings ${JSON.stringify(corpus.name)}`]
              : []),
            ...wordingSummary(engine.wording(corpus.id), JSON.stringify(corpus.name)),
            ...(dependencies
              ? ['', ...dependencyLines(dependencies, corpus.name, packages?.corpus.name ?? null)]
              : []),
          ],
          exitCode: reaches([...shown, ...inPackages], flags.failOn) ? 1 : 0,
        };
      }),
    );

  command(
    program,
    'assess <name>',
    'Have a model describe a project as a whole, list threats and look for proof.',
  )
    .option('--model <id>', 'model to use instead of the chosen one')
    .addHelpText(
      'after',
      '\nScan with --profile core or project first: the more files a model has read, the better this gets.',
    )
    .addOption(strategyOption())
    .addHelpText('after', STRATEGY_HELP)
    .action(
      run(async (engine, name: string, flags: StrategyFlags) => {
        const assessment = await engine.assess(name, {
          model: flags.model,
          strategy: strategyIn(engine, flags),
          signal: options.signal,
          onProgress: (state) => progress(progressText(state)),
        });
        return {
          json: { ...assessment, usage: engine.usage },
          text: assessmentLines(assessment, name),
        };
      }),
    );

  command(
    program,
    'investigate <name> [question]',
    'Ask a model about a project, with files such as logs. It reads both with Linie’s tools.',
  )
    .option('--attach <file...>', 'files or archives to look at with the project, such as logs')
    .option('--continue <id>', 'go on with an earlier conversation')
    .option('--finding <id>', 'start a conversation about a finding')
    .option('--file <path>', 'start a conversation about a file of the project')
    .option('--model <id>', 'model to use instead of the chosen one')
    .option(
      '--report <file>',
      'then write the remediation report: .md, .html, .pdf, .docx or .json',
    )
    .option('--list', 'list the conversations about the project')
    .addHelpText('after', INVESTIGATE_HELP)
    .action(
      run(async (engine, name: string, question: string | undefined, flags: InvestigateFlags) => {
        const corpus = engine.corpus(name);
        if (flags.list) {
          const list = engine.investigations(corpus.id);
          return {
            json: list,
            text: list.length
              ? list.map(investigationLine)
              : ['No conversations yet. Start one with: linie investigate <name> "<question>"'],
          };
        }
        const format = flags.report === undefined ? null : reportFormat(flags.report);
        const interactive = question === undefined && format === null;
        if (interactive && flags.json) throw new LinieError('Give the question with --json');
        let id: string;
        if (flags.continue) {
          const known = engine.investigation(flags.continue);
          if (known.corpusId !== corpus.id) {
            throw new LinieError(`That conversation is not about ${printable(corpus.name)}`);
          }
          id = known.id;
        } else {
          const about = flags.finding
            ? { finding: flags.finding }
            : flags.file
              ? { path: flags.file }
              : null;
          id = engine.startInvestigation(corpus.id, about).id;
        }
        const attached = flags.attach ? engine.attach(id, flags.attach) : [];
        const show = streamer(write);
        if (!flags.json) for (const line of attachmentLines(attached)) write(`${line}\n`);

        const turns: InvestigationTurn[] = [];
        let sendWith = attached.filter(({ refused }) => !refused).map((item) => item.id);
        const ask = async (text: string) => {
          const turn = await engine.investigate(id, text, {
            model: flags.model,
            attachments: sendWith,
            signal: options.signal,
            onEvent: flags.json ? undefined : show.show,
          });
          sendWith = [];
          turns.push(turn);
          if (flags.json) return;
          show.end();
          for (const line of turnEndLines(turn)) write(`${line}\n`);
        };
        if (question !== undefined) await ask(question);
        else if (interactive) {
          const reader = options.readLine ? null : lineReader(options.signal);
          const read =
            options.readLine ??
            ((prompt: string) => (reader as NonNullable<typeof reader>).read(prompt));
          write(`Ask about ${printable(corpus.name)}. An empty line ends the conversation.\n`);
          try {
            for (;;) {
              const line = await read('> ');
              if (line === null || !line.trim()) break;
              await ask(line);
              if (options.signal?.aborted) break;
            }
          } finally {
            reader?.close();
          }
        }

        let report: string | null = null;
        if (flags.report !== undefined && format) {
          const investigation = engine.investigation(id);
          if (!investigation.report) {
            throw new LinieError(
              'No report is written yet. Ask for one, such as: "Write a remediation report"',
            );
          }
          report = resolve(flags.report);
          writeFileSync(
            report,
            await exportInvestigationReport(investigation, corpus.name, format),
          );
        }
        return {
          json: { investigation: id, attached, turns, report, usage: engine.usage },
          text: [
            ...(report ? [`Wrote ${printable(report)}`] : []),
            `Go on with: linie investigate ${JSON.stringify(corpus.name)} --continue ${id}`,
          ],
        };
      }),
    );

  command(
    program,
    'npm <project-or-package>',
    'Check every package a project installs, or one package by name.',
  )
    .addOption(severityOption('--fail-on <severity>', 'exit with 1 for findings this serious'))
    .addHelpText(
      'after',
      `
Give a folder with a lockfile, a lockfile, or a name such as lodash@4.17.21.
Packages are downloaded and read, never installed or run. The names and versions
go to registry.npmjs.org and api.osv.dev. See what was sent with: linie network`,
    )
    .action(
      run(async (engine, target: string, flags: { failOn?: Severity }) => {
        const corpus = await engine.npmCorpus(target);
        await engine.scan(corpus.id, {
          signal: options.signal,
          onProgress: (state) => progress(progressText(state)),
        });
        const result = engine.result(corpus.id);
        const shown = openFindings(result);
        return {
          json: result,
          text: [
            ...packageLines(result.packages ?? []),
            '',
            `See the details with: linie findings ${JSON.stringify(corpus.name)}`,
          ],
          exitCode: reaches(shown, flags.failOn) ? 1 : 0,
        };
      }),
    );

  /** Scan a comparison and say what it brings and what it fixes. */
  const compareOutput = async (
    engine: Engine,
    corpusId: string,
    what: string,
    { failOn, failOnWording }: CompareFlags,
  ): Promise<Output> => {
    if (failOnWording && !engine.settings.checkWording) {
      throw new LinieError(
        'The wording check is off in the settings, so it cannot fail on wording',
      );
    }
    await engine.scan(corpusId, {
      signal: options.signal,
      onProgress: (state) => progress(progressText(state)),
    });
    const result = engine.result(corpusId);
    const added = openFindings(result, true).filter((finding) =>
      result.changes?.added.includes(finding.fingerprint),
    );
    const resolved = result.changes?.resolved ?? [];
    const { scanners } = result;
    const files = result.snapshot.parentId === null ? [] : engine.diff(corpusId).changes;
    const wording = newRemarks(engine.wording(corpusId));
    return {
      json: { added, resolved, files, scanners, wording },
      text: [
        `${count(files.length, 'changed file')} in ${what}`,
        ...scanners.flatMap(scannerLines),
        '',
        added.length > 0 ? 'New findings:' : 'No new findings',
        ...findingLines(added),
        ...(resolved.length > 0
          ? [
              'Findings that are gone:',
              ...resolved.map((finding) => `  ${finding.title}  ${printable(locationOf(finding))}`),
            ]
          : []),
        ...(wording.length > 0 ? ['', 'New wording to look at:', ...wordingLines(wording)] : []),
      ],
      exitCode: reaches(added, failOn) || (failOnWording && wording.length > 0) ? 1 : 0,
    };
  };

  command(
    program,
    'compare <folder> [base] [head]',
    'Check what a branch changes, compared with another one, or what is not committed yet.',
  )
    .option('--uncommitted', 'compare the files git tracks, as they are now, with the last commit')
    .option('--staged', 'compare only what is staged with the last commit')
    .addOption(severityOption('--fail-on <severity>', 'exit with 1 for new findings this serious'))
    .option('--fail-on-wording', 'exit with 1 for new wording to look at')
    .addHelpText(
      'after',
      '\nFor example: linie compare . main my-branch. Without a head, it uses the branch checked out.\nWithout a base, the branch its remote checks out, or main. Only committed work counts,\nunless you add --uncommitted or --staged. Files git does not track are left to: linie scan\n\nTo check before every push, put this in .git/hooks/pre-push yourself, and make it executable:\n  #!/bin/sh\n  exec linie compare . --fail-on high --fail-on-wording',
    )
    .action(
      run(
        async (
          engine,
          folder: string,
          base: string | undefined,
          head: string | undefined,
          flags: CompareFlags & { uncommitted?: true; staged?: true },
        ) => {
          if (flags.uncommitted || flags.staged) {
            if (base !== undefined) {
              throw new LinieError(
                'Work that is not committed is compared with the last commit. Leave out the branches.',
              );
            }
            const corpus = engine.gitWork(folder, flags.staged === true);
            const what = flags.staged ? 'what is staged' : 'work not committed';
            return compareOutput(
              engine,
              corpus.id,
              `${what}, compared with the last commit`,
              flags,
            );
          }
          const corpus = engine.gitRange(folder, base, head);
          if (corpus.source.kind !== 'git-range') throw new Error('Not a git range');
          const { head: to, base: from } = corpus.source;
          return compareOutput(
            engine,
            corpus.id,
            `${printable(to)}, compared with ${printable(from)}`,
            flags,
          );
        },
      ),
    );

  command(
    program,
    'pr <folder> [number]',
    'List the open pull requests of a project on GitHub, or check one.',
  )
    .addOption(severityOption('--fail-on <severity>', 'exit with 1 for new findings this serious'))
    .option('--fail-on-wording', 'exit with 1 for new wording to look at')
    .addHelpText(
      'after',
      "\nLinie asks GitHub through gh, once you allowed that with: linie github connect\nThe files of a pull request are fetched into Linie's data. Nothing is checked out.",
    )
    .action(
      run(async (engine, folder: string, number: string | undefined, flags: CompareFlags) => {
        if (number === undefined) {
          const list = await engine.pullRequests(folder);
          const { host, owner, repo } = list.repository;
          return {
            json: list,
            text: [
              `Open pull requests of ${host}/${owner}/${repo}, as ${printable(list.account)} sees them`,
              ...(list.pullRequests.length === 0 ? ['None'] : []),
              ...list.pullRequests.map(
                (pull) =>
                  `  ${pull.number}  ${printable(pull.title)}  (${printable(pull.head)} into ${printable(pull.base)}, by ${printable(pull.author)}${pull.draft ? ', draft' : ''})`,
              ),
              'Check one with: linie pr <folder> <number>',
            ],
          };
        }
        if (!/^\d{1,9}$/.test(number))
          throw new LinieError(`${number} is not the number of a pull request`);
        const corpus = engine.pullRequest(folder, Number(number));
        return compareOutput(
          engine,
          corpus.id,
          `pull request ${number}, compared with where it parted`,
          flags,
        );
      }),
    );

  const github = program
    .command('github')
    .description('Let Linie read pull requests from GitHub through gh.');
  command(github, 'connect', 'Let Linie run gh, for every project, until you disconnect it.')
    .addHelpText(
      'after',
      '\nLinie asks gh only to read, starts it in an empty folder, and records each request in its\nnetwork log. gh keeps the sign-in. Sign in first with: gh auth login',
    )
    .action(run(async (engine) => programConsent(engine, 'gh')));
  command(github, 'disconnect', 'Run gh no more.').action(
    run(async (engine) => {
      engine.forgetProgram('gh');
      return { json: { gh: null }, text: ['Linie runs gh no more'] };
    }),
  );
  command(github, 'status', 'Say whether Linie may run gh, and which one.').action(
    run(async (engine) => programStatus(engine, 'gh')),
  );

  const gitCommand = program
    .command('git')
    .description('Let git read repositories that Linie cannot read itself.');
  command(gitCommand, 'allow', 'Let Linie run git where its own reader cannot, for every project.')
    .addHelpText(
      'after',
      '\nGit gets a fixed list of commands that read, without your settings, hooks or the network.\nIt does not run in a repository whose own settings would start a program.',
    )
    .action(run(async (engine) => programConsent(engine, 'git')));
  command(gitCommand, 'refuse', 'Run git no more.').action(
    run(async (engine) => {
      engine.forgetProgram('git');
      return { json: { git: null }, text: ['Linie runs git no more'] };
    }),
  );
  command(gitCommand, 'status', 'Say whether Linie may run git, and which one.').action(
    run(async (engine) => programStatus(engine, 'git')),
  );

  const scanners = program
    .command('scanners')
    .description('Add scanners of others, which then check every project too.');
  command(scanners, 'list', 'List the scanners that Linie knows, and which ones you added.').action(
    run((engine) => {
      const list = engine.scanners();
      return { json: list, text: list.flatMap(scannerStateLines) };
    }),
  );
  command(scanners, 'add <id>', 'Download a scanner, and use it for every project.')
    .addHelpText(
      'after',
      `
Linie downloads the one version it knows from GitHub, and uses it only if it is exactly
that one. It runs in a sandbox of macOS, on copies of your files, and can reach neither
the network nor your other files. Scans never download a scanner themselves.`,
    )
    .action(
      run(async (engine, id: string) => {
        const scanner = await engine.addScanner(scannerId(id), options.signal);
        const { name, version } = scanner;
        return {
          json: scanner,
          text: [
            `Added ${name} ${version}. It checks every project from the next scan on`,
            `Remove it with: linie scanners remove ${scanner.id}`,
          ],
        };
      }),
    );
  command(scanners, 'remove <id>', 'Use a scanner no more, and delete it.').action(
    run(async (engine, id: string) => {
      const scanner = scannerId(id);
      await engine.removeScanner(scanner);
      return {
        json: { removed: scanner },
        text: [`Removed ${scanner}. Linie no longer shows what it found`],
      };
    }),
  );

  command(program, 'release <file>', 'Look inside a release file before you ship or install it.')
    .option('--previous <file>', 'an earlier release, to see what changed')
    .addOption(severityOption('--fail-on <severity>', 'exit with 1 for findings this serious'))
    .addHelpText(
      'after',
      `
Opens zip (also jar, apk, vsix, nupkg and whl), tar, tgz, gz, zst, deb and asar
files, and archives inside them. Nothing is written to disk or run. Files it cannot
open, such as Windows installers, are listed as such.`,
    )
    .action(
      run(async (engine, file: string, flags: { previous?: string; failOn?: Severity }) => {
        const corpus = engine.release(file, flags.previous ?? null);
        await engine.scan(corpus.id, {
          signal: options.signal,
          onProgress: (state) => progress(progressText(state)),
        });
        const result = engine.result(corpus.id);
        const shown = openFindings(result);
        return {
          json: result,
          text: [
            ...coverageLines(result),
            ...omissions(result.snapshot),
            '',
            findingSummary(shown),
            ...(result.changes
              ? [
                  `Since the previous release: ${changeSummary(engine.diff(corpus.id).changes)}`,
                  `${result.changes.added.length} new findings, ${result.changes.resolved.length} gone`,
                ]
              : []),
            ...elsewhere(result),
            `See them with: linie findings ${JSON.stringify(corpus.name)}`,
          ],
          exitCode: reaches(shown, flags.failOn) ? 1 : 0,
        };
      }),
    );

  command(program, 'site <address>', 'Check what a website sends to everyone who visits it.')
    .option('--prove', 'show how to prove that the site is yours, and ask it for nothing')
    .addOption(severityOption('--fail-on <severity>', 'exit with 1 for findings this serious'))
    .addHelpText(
      'after',
      `
Reads the pages that the site links to and the scripts and styles they load, also from
other servers such as a CDN. It only sends GET requests, one at a time, without signing
in. It follows robots.txt and leaves links alone that look like they change something.
Once you prove that the site is yours, it also looks for files there that should not be
public, such as /.env. It never does that on other servers.`,
    )
    .action(
      run(async (engine, address: string, flags: { prove?: true; failOn?: Severity }) => {
        if (flags.prove) {
          const proof = await engine.proofOfOwnership(address);
          return { json: proof, text: proof };
        }
        const corpus = engine.website(address);
        await engine.scan(corpus.id, {
          signal: options.signal,
          onProgress: (state) => progress(progressText(state)),
        });
        const result = engine.result(corpus.id);
        const shown = openFindings(result);
        return {
          json: result,
          text: [
            ...coverageLines(result),
            ...omissions(result.snapshot),
            result.askedForHidden
              ? 'Also looked for files that should not be public'
              : `Did not look for files that should not be public. If the site is yours: linie site ${printable(address)} --prove`,
            '',
            findingSummary(shown),
            ...(result.changes
              ? [
                  `Since the last change: ${changeSummary(engine.diff(corpus.id).changes)}`,
                  `${result.changes.added.length} new findings, ${result.changes.resolved.length} gone`,
                ]
              : []),
            `See them with: linie findings ${JSON.stringify(corpus.name)}`,
          ],
          exitCode: reaches(shown, flags.failOn) ? 1 : 0,
        };
      }),
    );

  command(program, 'network', 'List the network requests Linie made, newest last.')
    .option('--last <count>', 'how many to show', Number, 20)
    .action(
      run((engine, flags: { last: number }) => {
        const entries = engine.downloader.history(flags.last);
        return {
          json: entries,
          text: entries.length
            ? entries.map(
                ({ time, method, url, why, result, bytes: size }) =>
                  `${time}  ${printable(why)}  ${method} ${printable(url)}  (${printable(result)}, ${bytes(size)})`,
              )
            : ['Linie has made no network requests'],
        };
      }),
    );

  command(program, 'findings <name>', 'List what the latest scan found, worst first.')
    .addOption(severityOption('--min-severity <severity>', 'leave out anything less serious'))
    .option('--all', 'include findings in tests, third-party code and built files')
    .option('--dismissed', 'list only the findings you dismissed')
    .action(
      run(
        (engine, name: string, flags: { minSeverity?: Severity; all?: true; dismissed?: true }) => {
          const result = engine.result(name);
          const shown = (
            flags.dismissed
              ? result.findings.filter((finding) => finding.triage)
              : openFindings(result, flags.all)
          ).filter(
            (finding) =>
              severityRank(finding.severity) >= severityRank(flags.minSeverity ?? 'info'),
          );
          return {
            json: shown,
            text: [
              ...findingLines(shown),
              findingSummary(shown),
              ...(flags.dismissed ? [] : elsewhere(result, flags.all)),
            ],
          };
        },
      ),
    );

  command(program, 'dismiss <name> <finding>', 'Mark a finding as dealt with. It stays on record.')
    .option('--false-positive', 'it is not a real problem (default: the risk is accepted)')
    .option('--note <text>', 'why')
    .option('--undo', 'show the finding again')
    .action(
      run(
        (
          engine,
          name: string,
          id: string,
          flags: { falsePositive?: true; note?: string; undo?: true },
        ) => {
          const state = flags.falsePositive ? 'false-positive' : 'accepted';
          engine.triage(name, id, flags.undo ? null : { state, note: flags.note ?? '' });
          return {
            json: { finding: id, state: flags.undo ? null : state },
            text: [flags.undo ? `Finding ${id} is shown again` : `Dismissed finding ${id}`],
          };
        },
      ),
    );

  command(
    program,
    'wording <name>',
    'List text that others should perhaps not read: private details, notes and language.',
  )
    .addOption(new Option('--kind <kind>', 'only one kind').choices(REMARK_KINDS))
    .option('--all', 'show every place')
    .option('--allow <id-or-word>', 'say that a text is OK, by its id, or a word in this project')
    .option('--everywhere', 'with --allow: the word is OK in every project')
    .option('--allowed', 'list what you said is OK')
    .option('--undo <number>', 'show something again that you said is OK')
    .option('--fail', 'exit with code 1 when there is something to look at')
    .action(
      run((engine, name: string, flags: WordingFlags) => wordingCommand(engine, name, flags)),
    );

  command(program, 'report <name>', 'Write a report about the latest scan.')
    .addOption(
      new Option('--format <format>', 'kind of file').choices(REPORT_FORMATS).default('md'),
    )
    .addOption(
      new Option('--type <type>', 'what it is about').choices(REPORT_TYPES).default('summary'),
    )
    .option('--output <file>', 'where to write it (default: the terminal, for text formats)')
    .addHelpText('after', REPORT_HELP)
    .action(
      run(async (engine, name: string, flags: ReportFlags) => {
        const content = await writeReport(engine, name, {
          type: flags.type,
          format: flags.format,
          linieVersion: manifest.version,
        });
        if (flags.output === undefined) {
          if (typeof content !== 'string') {
            throw new LinieError(`Say where to write the ${flags.format} file with --output`);
          }
          return { json: { format: flags.format, content }, text: [content.trimEnd()] };
        }
        const path = resolve(flags.output);
        writeFileSync(path, content);
        return { json: { format: flags.format, path }, text: [`Wrote ${printable(path)}`] };
      }),
    );

  command(
    program,
    'answers <name> [file]',
    'Read what somebody wrote in a work list about its findings, or list what you kept.',
  )
    .option('--keep', 'keep the answers in the file, beside the findings they are about')
    .option('--forget <finding>', 'forget the answer about a finding')
    .addHelpText('after', ANSWERS_HELP)
    .action(
      run((engine, name: string, file: string | undefined, flags: AnswersFlags) => {
        if (flags.forget !== undefined) {
          engine.forgetAnswer(name, flags.forget);
          return {
            json: { finding: flags.forget, answer: null },
            text: [`Forgot the answer about ${printable(flags.forget)}`],
          };
        }
        if (file === undefined) {
          if (flags.keep) throw new LinieError('Name the work list whose answers to keep');
          const { answers } = engine.result(name);
          return {
            json: answers,
            text: answers.length > 0 ? answers.flatMap(answerLines) : ['No answers are kept'],
          };
        }
        const read = engine.readWorkList(name, file);
        if (flags.keep) engine.keepAnswers(name, read);
        const { answers, open, problems } = read;
        return {
          json: { ...read, kept: flags.keep === true },
          text: [
            ...answers.flatMap(answerLines),
            `${count(answers.length, 'answer')}, ${count(open, 'task')} without one`,
            ...problems.map(printable),
            ...(answers.length === 0
              ? []
              : [
                  flags.keep
                    ? 'Kept. No finding was dismissed: do that yourself with linie dismiss'
                    : 'Nothing is kept yet. Keep them with --keep',
                ]),
          ],
        };
      }),
    );

  const models = program.command('models').description('Choose the AI model that reviews files.');

  command(models, 'list', 'List the models that Linie can use.')
    .option('--all', 'include every model that could be downloaded, for each engine')
    .action(
      run(async (engine, flags: { all?: true }) => {
        const all = await engine.ai.listModels();
        const chosen = engine.settings.model;
        const isHere = (model: AiModel) => model.installed || model.id === chosen;
        const hasModel = all.some(isHere);
        // Without any, the recommended one is the place to start.
        const shown = all.filter(
          (model) => flags.all || isHere(model) || (!hasModel && model.recommended),
        );
        return {
          json: shown.map((model) => ({ ...model, chosen: model.id === chosen })),
          text: [
            ...shown.map((model) => modelLine(model, chosen)),
            ...(shown.length < all.length
              ? [`${count(all.length - shown.length, 'more model')} to download (--all)`]
              : []),
            'Get one with: linie models use <id>',
          ],
        };
      }),
    );

  command(models, 'use <id>', 'Choose a model, downloading it and its engine when needed.')
    .option(
      '--allow-elsewhere',
      'agree that files of every project are sent to this model, if it is not on this computer',
    )
    .action(
      run(async (engine, id: string, flags: { allowElsewhere?: true }) => {
        const { model } = await engine.setUpModel({
          model: id,
          mayLeave: flags.allowElsewhere,
          check: false,
          signal: options.signal,
          onProgress: modelProgress(progress),
        });
        return {
          json: { model: id, elsewhere: model.elsewhere ?? null },
          text: [
            `Linie will review files with ${model.name}`,
            ...(model.elsewhere
              ? [`It sends their content to ${printable(model.elsewhere.who)}, for every project`]
              : []),
          ],
        };
      }),
    );

  command(
    models,
    'add [id]',
    'Add a model of Claude Code or Codex, if you are signed in to it. Lists them without an id.',
  )
    .addHelpText(
      'after',
      '\nThese models are not on this computer. Adding one asks it a short question. Linie sends it\nfiles only once you choose it with: linie models use <id> --allow-elsewhere',
    )
    .action(
      run(async (engine, id?: string) => {
        if (id === undefined) {
          const found = await engine.lookForCommandLines();
          return { json: found, text: found.flatMap(commandLineLines) };
        }
        await engine.addFromCommandLine(id);
        return {
          json: { added: id },
          text: [
            `Added ${printable(id)}. Use it with: linie models use ${printable(id)} --allow-elsewhere`,
          ],
        };
      }),
    );

  command(models, 'remove <id>', "Delete a model's files from Linie's data directory.").action(
    run(async (engine, id: string) => {
      await engine.removeModel(id);
      return { json: { removed: id }, text: [`Removed ${printable(id)}`] };
    }),
  );

  program
    .command('mcp')
    .description('Let an AI agent read findings, over the Model Context Protocol. Read-only.')
    .action(async () => {
      const engine = new Engine({ home: options.home, ai: options.ai });
      try {
        await serveMcp(engine, process.stdin, process.stdout, manifest.version);
      } finally {
        await engine.close();
      }
    });

  const corpus = program.command('corpus').description('Choose what Linie keeps track of.');

  command(corpus, 'add <folder>', 'Keep track of a folder.')
    .option('--name <name>', "a name for it (default: the folder's name)")
    .option('--ignore <rule...>', 'names or paths to leave out (default: node_modules)')
    .option('--no-ignore', 'leave nothing out')
    .action(
      run((engine, folder: string, flags: { name?: string; ignore?: string[] | boolean }) => {
        const added = engine.addFolder(folder, {
          name: flags.name,
          ignore:
            flags.ignore === false ? [] : Array.isArray(flags.ignore) ? flags.ignore : undefined,
        });
        return {
          json: added,
          text: [`Added ${printable(added.name)}: ${printable(describeSource(added.source))}`],
        };
      }),
    );

  command(corpus, 'list', 'List everything Linie keeps track of.').action(
    run((engine) => {
      const corpora = engine.store.listCorpora().map((item) => ({
        ...item,
        latestSnapshot: engine.store.latestSnapshot(item.id),
      }));
      return {
        json: corpora,
        text: corpora.length
          ? corpora.map(({ name, source, latestSnapshot: latest }) => {
              const state = latest
                ? `${count(latest.files, 'file')}, checked ${time(latest.checkedAt)} UTC`
                : 'not scanned yet';
              return `${printable(name)}  ${printable(describeSource(source))}  (${state})`;
            })
          : ['Nothing yet. Scan a folder with: linie scan <folder>'],
      };
    }),
  );

  command(
    corpus,
    'remove <name>',
    'Forget a corpus and its history. Its files are not touched.',
  ).action(
    run((engine, name: string) => {
      const removed = engine.remove(name);
      return { json: removed, text: [`Removed ${printable(removed.name)} and its history`] };
    }),
  );

  command(
    program,
    'snapshot <name>',
    'Record the current state of a corpus without checking it.',
  ).action(
    run(async (engine, name: string) => {
      const started = performance.now();
      const { snapshot, changed } = await engine.snapshot(name, {
        signal: options.signal,
        onProgress: (done) => progress(progressText({ stage: 'reading', done, total: null })),
      });
      const seconds = ((performance.now() - started) / 1000).toFixed(1);
      const changes =
        changed && snapshot.parentId !== null ? engine.diff(name, undefined, snapshot.id) : null;
      const size = `${count(snapshot.files, 'file')}, ${bytes(snapshot.bytes)}, in ${seconds} s`;
      return {
        json: { snapshot, changed },
        text: [
          changed
            ? `Snapshot ${snapshot.id}: ${size}`
            : `Nothing changed since snapshot ${snapshot.id} (${size})`,
          ...(changes ? [changeSummary(changes.changes)] : []),
          ...omissions(snapshot),
        ],
      };
    }),
  );

  command(program, 'diff <name> [from] [to]', 'Show which files changed between two snapshots.')
    .addHelpText('after', '\nCompares the latest snapshot with the one before it by default.')
    .action(
      run((engine, name: string, from?: string, to?: string) => {
        const diff = engine.diff(name, snapshotId(from), snapshotId(to));
        return {
          json: diff,
          text: [
            `Snapshot ${diff.from.id} -> ${diff.to.id}: ${changeSummary(diff.changes)}`,
            ...diff.changes.map(changeLine),
          ],
        };
      }),
    );

  return program;
}

interface AnswersFlags {
  keep?: true;
  forget?: string;
}

interface ReportFlags {
  format: ReportFormat;
  type: ReportType;
  output?: string;
}

interface CompareFlags {
  failOn?: Severity;
  failOnWording?: true;
}

interface ScanFlags {
  failOn?: Severity;
  all?: true;
  profile: ScanProfile;
  dependencies?: true;
  model?: string;
  minutes?: number;
  strategy?: StrategyChanges;
}

interface StrategyFlags {
  model?: string;
  strategy?: StrategyChanges;
}

interface InvestigateFlags {
  attach?: string[];
  continue?: string;
  finding?: string;
  file?: string;
  model?: string;
  report?: string;
  list?: true;
  json?: true;
}

const REPORT_HELP = `
Types:
${REPORT_TYPES.map((type) => `  ${type.padEnd(13)} ${REPORT_KINDS[type].what}`).join('\n')}

Give a work list to an AI agent that may change the project. It writes its answers in the same file.
Then read them with: linie answers <name> <file>`;

const ANSWERS_HELP = `
An answer is a claim: it is shown beside the finding and dismisses nothing. Scan again to see
whether Linie still finds what is said to be fixed. To dismiss a finding: linie dismiss`;

const INVESTIGATE_HELP = `
The model reads the project as the latest scan recorded it, what Linie found, and the
files you attach, only with Linie's own read-only tools. It cannot run anything or
reach the network. Attached files are copied into Linie's data directory. Zip, tar,
tgz, gz and zst archives are opened; up to 20 files or archives, 200 MB together.

A problem it logs is added to the findings only if a second look at the code sees it.
Without a question, it asks you for one after another. Ask it to write a remediation
report, then save it with --continue <id> --report <file>.`;

const SCAN_HELP = `
Profiles:
  light    the fixed checks on every file
  core     also has a model read the 40 most important files
  project  has a model read every file worth reading
  full     the same for the project and every package it depends on

With --dependencies or --profile full, Linie downloads the packages and reads them. It
never installs or runs them. Their names and versions go to registry.npmjs.org and
api.osv.dev. Packages it knows from another project are not downloaded or read again.`;

const INIT_HELP = `
Downloads what a review needs, and nothing more: Gezel's inference engine for this
computer, which is checked before it is used, and the model. Both go into the gezel
folder in Linie's data directory. Gezel itself need not be installed. Run it again at
any time: what is already here is kept.

Without --model, it uses the chosen model, or else the one Gezel recommends for this
computer. On a build server, give --model so that every run uses the same one, and
keep the gezel folder between runs so that it downloads only once.

Scans with --profile light, and npm, release, site and compare, use no model.`;

const MAX_STRATEGY_BYTES = 64 * 1024;
const STRATEGY_HELP = `
A strategy changes how the model is questioned, to try something out. The file is JSON,
such as {"review": {"secondLook": "off"}}, and changes only what it names in the way Linie
asks that model. Reports show the newest answers, whatever the strategy. Set LINIE_HOME to
another folder to keep an experiment apart.`;

function strategyOption(): Option {
  return new Option(
    '--strategy <file>',
    'experimental: question the model in another way',
  ).argParser(readStrategy);
}

/** What a strategy file changes, on top of the way Linie asks the model that will answer. */
function strategyIn(engine: Engine, { model, strategy }: StrategyFlags) {
  return strategy && strategyFor(model ?? engine.settings.model ?? '', strategy);
}

function readStrategy(file: string): StrategyChanges {
  const path = resolve(file);
  let json: unknown;
  try {
    if (statSync(path).size > MAX_STRATEGY_BYTES) throw new Error('It is too large');
    json = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new InvalidArgumentError(`Cannot read ${path}. ${(error as Error).message}`);
  }
  const strategy = StrategySchema.safeParse(json);
  // Only what it names, so that the rest is what suits the model.
  if (strategy.success) return json as StrategyChanges;
  const [issue] = strategy.error.issues;
  throw new InvalidArgumentError(
    `${path} is not a strategy. ${issue?.path.join('.') ?? ''} ${issue?.message ?? ''}`,
  );
}

function minutes(value: string): number {
  const amount = Number(value);
  if (!(amount > 0)) throw new InvalidArgumentError('Use a number above 0.');
  return amount;
}

function severityOption(flags: string, description: string): Option {
  return new Option(flags, description).choices(SEVERITIES);
}

function reaches(findings: readonly Finding[], limit: Severity | undefined): boolean {
  if (!limit) return false;
  return findings.some(({ severity }) => severityRank(severity) >= severityRank(limit));
}

/** Findings that still need a decision, in source code unless asked for everywhere. */
function openFindings(result: ScanResult, everywhere = false): Finding[] {
  return result.findings.filter(
    (finding) => !finding.triage && (everywhere || finding.place === 'source'),
  );
}

/** Say how many findings a command left out because of where they are. */
function elsewhere(result: ScanResult, everywhere = false): string[] {
  const hidden = everywhere ? 0 : openFindings(result, true).length - openFindings(result).length;
  return hidden > 0
    ? [`${count(hidden, 'more finding')} in tests, third-party code or built files (--all)`]
    : [];
}

function modelProgress(progress: (text: string) => void) {
  return ({ message, percent, bytes: size }: ModelProgress) => {
    const share = percent === null ? '' : ` (${Math.round(percent)}%)`;
    const amount = size ? `: ${bytes(size.done)} of ${bytes(size.total)}` : '';
    progress(`${printable(message)}${amount}${share}`);
  };
}

function progressText({ part, ...progress }: ScanProgress): string {
  const text = stepText(progress);
  return part ? `Checking dependencies. ${text}` : text;
}

function stepText({ stage, done, total }: ScanProgress): string {
  const amount = done.toLocaleString('en-US');
  if (stage === 'reading') return `Reading files: ${amount}`;
  if (stage === 'downloading' && total === null) return `Reading the site: ${count(done, 'file')}`;
  const verb = {
    downloading: 'Getting packages',
    checking: 'Checking files',
    wording: 'Checking the wording',
    scanning: 'Checking files with other scanners',
    reviewing: 'Reviewing files with a model',
    rechecking: 'Looking again with the files around',
    'reviewing-wording': 'Reading the wording with a model',
    'reviewing-pictures': 'Looking at pictures with a model',
    assessing: 'Assessing the project',
  }[stage];
  return `${verb}: ${amount} of ${(total ?? 0).toLocaleString('en-US')}`;
}

function scannerId(value: string): ScannerId {
  const id = ScannerIdSchema.safeParse(value);
  if (!id.success) {
    throw new LinieError(`Linie knows no scanner "${value}". See them with: linie scanners list`);
  }
  return id.data;
}

function snapshotId(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  if (!/^\d+$/.test(value)) throw new LinieError(`"${value}" is not a snapshot number`);
  return Number(value);
}

/** Record that the person running the command lets Linie run a program. */
async function programConsent(engine: Engine, program: Program): Promise<Output> {
  const path = engine.findProgram(program);
  if (!path) {
    throw new LinieError(
      program === 'gh'
        ? 'Linie cannot find gh. Install it from https://cli.github.com'
        : 'Linie cannot find git. Install it from https://git-scm.com',
    );
  }
  const account = await engine.allowProgram(program, path);
  return {
    json: { program, path, account },
    text: [
      `Linie may run ${printable(path)} from now on, for every project`,
      ...(account ? [`gh is signed in to github.com as ${printable(account)}`] : []),
    ],
  };
}

function programStatus(engine: Engine, program: Program): Output {
  const consent = program === 'gh' ? engine.settings.github : engine.settings.git;
  return {
    json: { program, allowed: consent },
    text: [
      consent
        ? `Linie may run ${printable(consent.path)}, since ${time(consent.since)}`
        : `Linie does not run ${program}`,
    ],
  };
}
