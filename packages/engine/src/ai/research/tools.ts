import {
  CAPABILITIES,
  type Finding,
  type InvestigationCitation,
  PLACES,
  REMEDIATION_SECTIONS,
  REPORT_SECTIONS,
  SEVERITIES,
  isFromModel,
  severityRank,
} from '@bendyline/linie';
import { z } from 'zod';
import { fence, numberLines } from '../ask.ts';
import { CONCERN_CATEGORIES, type Concern, findQuote } from '../concerns.ts';
import type { TurnTool, TurnToolCall, TurnToolResult } from '../port.ts';
import type { OptionalTool } from '../strategy.ts';
import {
  type Matches,
  type Searchable,
  fitsPattern,
  matchPattern,
  matchText,
  patternError,
} from './grep.ts';
import { type AttachedFiles, type ResearchFile, type ResearchProject, linesOf } from './project.ts';

/*
 * Linie's tools for a model that looks into a project. They read what Linie's
 * store holds about one snapshot, or record something that Linie checks before
 * it counts. None takes a URL, a path on disk or a command, and none can change
 * or hide a finding (decisions 0003 and 0004).
 *
 * Written for small models, as Gezel's guide to app tools advises: a result
 * says what to do next, an error says how to do better, a near miss of a path
 * is taken for the file it names, and a result is a page, not all that fits.
 */

/** A problem a model logged. Linie checks it against the code before it counts. */
export interface LoggedIssue extends Concern {
  path: string;
  /** Where the data from outside enters. */
  entry: { path: string; line: number };
}

export interface Note {
  text: string;
  paths: string[];
}

export const OUTCOMES = ['found', 'not-found', 'unsure'] as const;
export type Outcome = (typeof OUTCOMES)[number];

/** What one turn did. A turn that is tried again starts with a fresh one. */
export class TurnState {
  readonly issues: LoggedIssue[] = [];
  readonly notes: Note[] = [];
  /** By section name. A cite is in an attached file only in a chat. */
  readonly sections = new Map<string, { text: string; cites: InvestigationCitation[] }>();
  /** Files the model read, in the order it first did. */
  readonly read: string[] = [];
  calls = 0;
  /** Calls that were refused: arguments that do not fit, a file that is not there, a quotation not found. */
  failed = 0;
  finished: { outcome: Outcome | null; summary: string } | null = null;
}

/** Looking into a threat, writing an assessment's report, or answering a person in a chat. */
export type TurnKind = 'investigate' | 'report' | 'chat';

export interface ToolOptions {
  kind: TurnKind;
  project: ResearchProject;
  state: TurnState;
  /** The tools the strategy offers. Those that need what is missing are left out. */
  offered: readonly OptionalTool[];
  maxCalls: number;
  /** Notes taken in earlier turns, which count towards the limit. */
  earlierNotes: number;
  /** Files a person attached, in a chat. */
  attached?: AttachedFiles | null | undefined;
}

/** Where a tool looks: the project, or the files a person attached. */
interface Shelf {
  name: 'project' | 'attached';
  files: readonly ResearchFile[];
  byPath: ReadonlyMap<string, ResearchFile>;
  read(path: string): string | null;
  open(paths: readonly string[]): Promise<void>;
}

/** Most of a page. A larger result leaves the model less room to look further. */
const MAX_RESULT_CHARS = 12_000;
/** For the line that says how many calls are left. */
const FOOTER_CHARS = 120;
const PAGE_LINES = 150;
const PAGE_FILES = 50;
const PAGE_MATCHES = 40;
const PAGE_FINDINGS = 40;
/** A line longer than this is shortened, by the tools and in a case file. */
export const MAX_LINE_CHARS = 400;
const MAX_SHOWN_LINE = 200;
const ARTICLE_PART_CHARS = 6_000;
const MAX_REFERENCE_HITS = 8;
const MAX_ISSUES = 5;
const MAX_NOTES = 40;
const MAX_NOTE_CHARS = 500;
const MAX_CITES = 8;
/** Counting goes on this far, to tell how many there are. */
const COUNT_CAP = 5_000;

type Place = (typeof PLACES)[number] | 'all';
const PlaceInput = z
  .enum([...PLACES, 'all'])
  .optional()
  .describe('Which files: "source", the project’s own code (the default), "test", or "all".');
const PathInput = z.string().min(1).max(500);
const Offset = z.int().min(0).optional().describe('Skip this many, to see the next page.');

interface Definition<Schema extends z.ZodType> {
  name: string;
  description: string;
  schema: Schema;
  core?: boolean;
  run(input: z.infer<Schema>, room: number): TurnToolResult | Promise<TurnToolResult>;
}

/**
 * The tools for one turn. Investigating, a model can log an issue; writing the
 * report, it can write a section. Both can finish.
 */
export function researchTools(options: ToolOptions): TurnTool[] {
  const { kind, project, state, offered, maxCalls, attached } = options;
  const projectShelf: Shelf = {
    name: 'project',
    files: project.files,
    byPath: new Map(project.files.map((file) => [file.path, file])),
    read: (path) => project.read(path),
    open: async (paths) => project.open?.(paths),
  };
  const attachedShelf: Shelf | null =
    kind === 'chat' && attached && attached.files.length > 0
      ? {
          name: 'attached',
          files: attached.files,
          byPath: new Map(attached.files.map((file) => [file.path, file])),
          read: (path) => attached.read(path),
          open: async () => {},
        }
      : null;
  const shelfOf = (where: 'project' | 'attached' | undefined): Shelf =>
    (where === 'attached' && attachedShelf) || projectShelf;
  /** With a choice of where to look, when a person attached files. */
  const withIn = <Shape extends z.ZodRawShape>(schema: z.ZodObject<Shape>) =>
    (attachedShelf ? schema.extend({ in: InInput }) : schema) as unknown as z.ZodObject<
      Shape & { in: typeof InInput }
    >;
  const wrap = (introduction: string, text: string) => fence({ seed: 0 }, introduction, text);
  const find = (wanted: string, shelf: Shelf = projectShelf) =>
    resolvePath(shelf.files, shelf.byPath, wanted);
  const textOf = async (
    file: ResearchFile,
    shelf: Shelf = projectShelf,
  ): Promise<string[] | null> => {
    if (file.unreadable) return null;
    await shelf.open([file.path]);
    const text = shelf.read(file.path);
    return text === null ? null : linesOf(text);
  };
  const markRead = (path: string, shelf: Shelf) => {
    if (shelf.name === 'project' && !state.read.includes(path)) state.read.push(path);
  };
  const isChat = kind === 'chat';
  /** What a model does once it is done, in a chat or otherwise. */
  const thenFinish = isChat ? 'Then answer.' : 'Call finish.';
  const reference = project.reference;
  const canSearchReference = reference?.canSearch ?? false;

  const ListFilesWhere = withIn(ListFilesInput);
  const listFiles: Definition<typeof ListFilesWhere> = {
    name: 'list_files',
    core: true,
    description:
      'List the files of the project, the most important first, with what is known about each: its size, what it can do, its open findings and what an earlier reviewer said it is for. Filter by folder, by a pattern such as "*.py", or by what the code can do. It finds files by their path; to find text inside files, use grep.',
    schema: ListFilesWhere,
    run({ folder, pattern, capability, place, offset = 0, in: where }, room) {
      const shelf = shelfOf(where);
      const under = folder?.replace(/^\.?\//, '').replace(/\/+$/, '');
      const fits = shelf.files.filter(
        (file) =>
          inPlace(file, place) &&
          (!under || file.path.startsWith(`${under}/`)) &&
          (!pattern || fitsPattern(pattern, file.path)) &&
          (!capability || file.capabilities.includes(capability)),
      );
      if (fits.length === 0) {
        return {
          text: `No file fits. list_files looks at paths${place === 'all' ? '' : ` of ${place ?? 'source'} files (place "all" shows every file)`}; to find text inside files, use grep.`,
        };
      }
      const open = shelf.name === 'project' ? openFindingsByPath(project.findings) : new Map();
      const lines = page(
        fits.slice(offset).map((file) => describeBriefly(file, open.get(file.path) ?? 0)),
        PAGE_FILES,
        room - 400,
      );
      return {
        text: [
          `${fits.length} ${shelf.name === 'attached' ? 'attached ' : ''}files fit. These are ${offset + 1} to ${offset + lines.length}${shelf.name === 'attached' ? '' : ', the most important first'}.`,
          wrap('This is the list.', lines.join('\n')),
          more(fits.length, offset + lines.length, 'list_files'),
        ].join('\n'),
      };
    },
  };

  const GrepWhere = withIn(GrepInput);
  const grep: Definition<typeof GrepWhere> = {
    name: 'grep',
    core: true,
    description:
      'Find the lines of the project that contain a text, such as the name of a function or a setting. It ignores case unless asked not to. With regex true, the text is a JavaScript regular expression. Shows each line with its file and number; read the code around one with read_lines.',
    schema: GrepWhere,
    async run(
      { pattern, regex, caseSensitive, files: filter, place, context = 0, offset = 0, in: where },
      room,
    ) {
      const shelf = shelfOf(where);
      if (regex) {
        const problem = patternError(pattern);
        if (problem) {
          return failed(
            `That is not a regular expression: ${problem}. Leave regex out to look for the text as it is.`,
          );
        }
      }
      const chosen = shelf.files.filter(
        (file) => inPlace(file, place) && (!filter || fitsPattern(filter, file.path)),
      );
      const searchable: Searchable[] = [];
      let unreadable = 0;
      // All at once, as several documents can be read at the same time.
      await shelf.open(chosen.map(({ path }) => path));
      for (const file of chosen) {
        const lines = await textOf(file, shelf);
        if (lines) searchable.push({ path: file.path, lines });
        else unreadable += 1;
      }
      const cap = offset + PAGE_MATCHES;
      const result: Matches | 'too slow' = regex
        ? await matchPattern(searchable, pattern, caseSensitive ?? false, cap)
        : matchText(searchable, pattern, caseSensitive ?? false, cap);
      if (result === 'too slow') {
        return failed(
          'That pattern takes too long on this project. Use a simpler one, or leave regex out.',
        );
      }
      const skipped =
        unreadable > 0 ? ` ${unreadable} files could not be searched, as they are not text.` : '';
      if (result.total === 0) {
        return {
          text: `No line ${regex ? 'matches' : 'contains'} it, in ${searchable.length} files.${skipped} grep looks within single lines${place === 'all' ? '' : ` of ${place ?? 'source'} files`}: try a shorter part of a name${place === 'all' ? '' : ', place "all"'}, or list_files to find files by name.`,
        };
      }
      const shown = result.found.slice(offset);
      const blocks: string[] = [];
      let size = 0;
      let count = 0;
      for (const [index, line] of shown) {
        const { path, lines } = searchable[index] as Searchable;
        const from = Math.max(1, line - context);
        const to = Math.min(lines.length, line + context);
        const block = [];
        for (let at = from; at <= to; at++) {
          const mark = at === line ? ':' : '-';
          block.push(`${path}${mark}${at}${mark} ${cutLine(lines[at - 1] ?? '', MAX_SHOWN_LINE)}`);
        }
        const text = block.join('\n');
        if (count > 0 && size + text.length > room - 500) break;
        blocks.push(text);
        size += text.length + 3;
        count += 1;
      }
      const total = result.total >= COUNT_CAP ? `More than ${COUNT_CAP}` : `${result.total}`;
      return {
        text: [
          `${total} lines fit, in ${searchable.length} files searched.${skipped} These are ${offset + 1} to ${offset + count}.`,
          wrap(
            'These are the lines, as "path:line: text".',
            blocks.join(context > 0 ? '\n--\n' : '\n'),
          ),
          more(result.total, offset + count, 'grep'),
        ].join('\n'),
      };
    },
  };

  const ReadLinesWhere = withIn(ReadLinesInput);
  const readLines: Definition<typeof ReadLinesWhere> = {
    name: 'read_lines',
    core: true,
    description: `Read lines of a file of the project, with their numbers: ${PAGE_LINES} at a time from the start, or the lines you name. Find files with list_files or grep first.`,
    schema: ReadLinesWhere,
    async run({ path, start = 1, end, in: where }, room) {
      const shelf = shelfOf(where);
      const found = find(path, shelf);
      if ('error' in found) return failed(found.error);
      const { file, note } = found;
      const lines = await textOf(file, shelf);
      if (!lines) {
        return failed(
          `${file.path} cannot be read as text (${file.unreadable ?? 'its content is missing'}). file_info tells what is known about it.`,
        );
      }
      if (start > lines.length) {
        return failed(
          `${file.path} has only ${lines.length} lines. Ask for lines from 1 to ${lines.length}.`,
        );
      }
      const last = Math.min(
        lines.length,
        end ?? start + PAGE_LINES - 1,
        start + PAGE_LINES * 2 - 1,
      );
      const part: string[] = [];
      let size = 0;
      for (let at = start; at <= Math.max(start, last); at++) {
        const line = cutLine(lines[at - 1] ?? '', MAX_LINE_CHARS);
        size += line.length + 8;
        if (part.length > 0 && size > room - 600) break;
        part.push(line);
      }
      markRead(file.path, shelf);
      const to = start + part.length - 1;
      return {
        text: [
          `${note}${file.path} has ${lines.length} lines. These are lines ${start} to ${to}.${file.document ? ` ${file.document}` : ''}`,
          wrap(
            `This is part of the ${shelf.name === 'attached' ? 'attached ' : ''}file ${JSON.stringify(file.path)}.`,
            numberLines(part, start - 1),
          ),
          to < lines.length
            ? `To read on, call read_lines with start ${to + 1}.`
            : 'That is the end of the file.',
        ].join('\n'),
      };
    },
  };

  const FileInfoWhere = withIn(FileInfoInput);
  const fileInfo: Definition<typeof FileInfoWhere> = {
    name: 'file_info',
    description:
      'What Linie knows about one file without reading it: its place in the project, its size, what its code can do, what an earlier reviewer said it does and relies on, the files it imports and that import it, and its open findings. To see the code, use read_lines.',
    schema: FileInfoWhere,
    run({ path, in: where }) {
      const shelf = shelfOf(where);
      const found = find(path, shelf);
      if ('error' in found) return failed(found.error);
      const { file, note } = found;
      if (shelf.name === 'attached') {
        const facts = attached?.describe(file.path) ?? [];
        return {
          text: `${note}${wrap('This is what Linie knows about the attached file.', [`Name: ${file.path}`, `Lines: ${file.lines ?? 'not counted'}`, ...facts].join('\n'))}`,
        };
      }
      const findings = project.findings
        .filter((finding) => finding.path === file.path)
        .sort(bySeverity);
      const { imports, importedBy } = file.unreadable
        ? { imports: [], importedBy: [] }
        : project.links(file.path);
      const notes = file.notes;
      const facts = [
        `Path: ${file.path}`,
        `Place: ${file.place}`,
        file.unreadable
          ? `Not readable as text: ${file.unreadable}`
          : `Lines: ${file.lines ?? 'not counted yet'}`,
        ...(file.document ? [file.document] : []),
        `Can: ${file.capabilities.length > 0 ? file.capabilities.join(', ') : 'nothing that Linie looks for'}`,
        ...(notes
          ? [
              'An earlier reviewer, who read only this file, said:',
              ...(notes.purpose ? [`- What it does: ${notes.purpose}`] : []),
              ...(notes.untrustedInput ? [`- Data from outside: ${notes.untrustedInput}`] : []),
              ...(notes.assumes ? [`- Relies on others to check: ${notes.assumes}`] : []),
              ...(notes.passesOn ? [`- Passes on unchecked: ${notes.passesOn}`] : []),
            ]
          : ['No model has reviewed it alone yet.']),
        `Imports: ${list(imports)}`,
        `Imported by: ${list(importedBy)}`,
        findings.length > 0 ? `Open findings (${findings.length}):` : 'Open findings: none.',
        ...findings.slice(0, PAGE_FINDINGS).map(describeFinding),
      ];
      return {
        text: `${note}${wrap('This is what Linie knows about the file.', facts.join('\n'))}`,
      };
    },
  };

  const listFindings: Definition<typeof ListFindingsInput> = {
    name: 'list_findings',
    description:
      'List the open findings of the project, the most serious first: those of Linie’s fixed checks, and those of models, which are not confirmed. Filter by folder or file, by the least severity, or by a part of the rule name such as "injection". To look at the code of one, use read_lines.',
    schema: ListFindingsInput,
    run({ path, minimumSeverity, rule, by = 'any', offset = 0 }, room) {
      const under = path?.replace(/^\.?\//, '').replace(/\/+$/, '');
      const least = severityRank(minimumSeverity ?? 'info');
      const fits = project.findings
        .filter(
          (finding) =>
            (!under || finding.path === under || finding.path.startsWith(`${under}/`)) &&
            severityRank(finding.severity) >= least &&
            (!rule || finding.rule.toLowerCase().includes(rule.toLowerCase())) &&
            (by === 'any' || (by === 'model') === isFromModel(finding)),
        )
        .sort(bySeverity);
      if (fits.length === 0) {
        return {
          text: 'No open finding fits. Findings come from Linie’s fixed checks and earlier reviews of single files; grep and read_lines look at the code itself.',
        };
      }
      const lines = page(fits.slice(offset).map(describeFinding), PAGE_FINDINGS, room - 400);
      return {
        text: [
          `${fits.length} open findings fit. These are ${offset + 1} to ${offset + lines.length}.`,
          wrap('This is the list.', lines.join('\n')),
          more(fits.length, offset + lines.length, 'list_findings'),
        ].join('\n'),
      };
    },
  };

  const searchReference: Definition<typeof SearchReferenceInput> = {
    name: 'search_reference',
    description:
      'Search Linie’s security reference: articles from MITRE CWE, the OWASP cheat sheets and CodeQL’s help on weaknesses and how code prevents them. Search for the name of a weakness, a CWE number or a function. It knows nothing about this project.',
    schema: SearchReferenceInput,
    run({ query }) {
      const hits = reference?.search(query).slice(0, MAX_REFERENCE_HITS) ?? [];
      if (hits.length === 0) {
        return {
          text: 'Nothing in the security reference fits. Try fewer or more general words, such as "path traversal" or "CWE-22".',
        };
      }
      const lines = hits.map(
        ({ id, title, snippet }) => `- ${id}: ${title}${snippet ? `. ${snippet}` : ''}`,
      );
      return {
        text: `${wrap('These are articles of the security reference, as "id: title".', lines.join('\n'))}\nRead one with read_reference and its id.`,
      };
    },
  };

  const readReference: Definition<typeof ReadReferenceInput> = {
    name: 'read_reference',
    description:
      'Read an article of the security reference by the id that search_reference gave, a part at a time.',
    schema: ReadReferenceInput,
    run({ id, part = 1 }, room) {
      const article = reference?.read(id);
      if (!article) return failed(`There is no article "${id}". Find one with search_reference.`);
      const size = Math.max(1_000, Math.min(ARTICLE_PART_CHARS, room - 600));
      const text = withoutLinks(article.markdown);
      const parts = Math.max(1, Math.ceil(text.length / size));
      if (part > parts)
        return failed(`The article has ${parts} parts. Ask for part 1 to ${parts}.`);
      return {
        text: [
          `${article.title}, part ${part} of ${parts}.`,
          wrap('This is from the security reference.', text.slice((part - 1) * size, part * size)),
          part < parts ? `To read on, call read_reference with part ${part + 1}.` : '',
        ].join('\n'),
      };
    },
  };

  const note: Definition<typeof NoteInput> = {
    name: 'note',
    description: isChat
      ? 'Write down something you found out, such as where a check happens or what a log line shows, with the files it is about. Notes are kept for the rest of the conversation, which sees notes but not what the tools returned.'
      : 'Write down something you found out, such as where a check happens or what a function relies on, with the files it is about. Notes are kept for the next threats and for the report, which see only notes and not what the tools returned.',
    schema: NoteInput,
    run({ text, paths = [] }) {
      if (options.earlierNotes + state.notes.length >= MAX_NOTES) {
        return failed(
          `There are ${MAX_NOTES} notes already, as many as can be kept. Go on without.`,
        );
      }
      const known = paths.flatMap((path) => {
        const found = find(path);
        return 'file' in found ? [found.file.path] : [];
      });
      state.notes.push({ text: text.trim(), paths: [...new Set(known)] });
      return { text: 'Noted.' };
    },
  };

  const logIssue: Definition<typeof LogIssueInput> = {
    name: 'log_issue',
    core: true,
    description: `Report a security problem that the code you read shows. Quote the line where it goes wrong and the line where data from outside enters, each copied exactly. Linie checks both quotations, and another reviewer checks the problem before it is reported. Log each problem once.${isChat ? ' Both lines must be in the project, not in an attached file.' : ''}`,
    schema: LogIssueInput,
    async run(input) {
      if (state.issues.length >= MAX_ISSUES) {
        return failed(
          `That is ${MAX_ISSUES} issues, the most one ${isChat ? 'answer' : 'threat'} may have. ${thenFinish}`,
        );
      }
      const found = find(input.path);
      if ('error' in found) return failed(found.error);
      const lines = await textOf(found.file);
      const line = lines && findQuote(lines, input.quote, input.line);
      if (!lines || line === null) {
        return failed(
          `That line is not in ${found.file.path}. Copy one line exactly as read_lines shows it, without its number. If you have not read the file, read it first.`,
        );
      }
      const entryFound = find(input.entryPath ?? found.file.path);
      if ('error' in entryFound) return failed(`entryPath: ${entryFound.error}`);
      const entryLines = await textOf(entryFound.file);
      const near = entryFound.file === found.file ? line : 1;
      const entryLine = entryLines && findQuote(entryLines, input.entryQuote, near);
      if (!entryLines || entryLine === null) {
        return failed(
          `The line where data from outside enters is not in ${entryFound.file.path}. Copy it exactly from read_lines. If you cannot point at it, the code does not show the attack: do not log it.`,
        );
      }
      const known = state.issues.some(
        (issue) =>
          issue.path === found.file.path &&
          issue.line === line &&
          issue.category === input.category,
      );
      if (known) return { text: 'That issue is logged already.' };
      state.issues.push({
        path: found.file.path,
        line,
        quote: input.quote,
        category: input.category,
        severity: input.severity,
        title: input.title,
        attack: input.attack,
        entry: { path: entryFound.file.path, line: entryLine },
      });
      return {
        text: `Logged, at ${found.file.path}:${line}. Another reviewer checks it against the code before it is reported. Log another problem if there is one, or ${isChat ? 'answer' : 'call finish'}.`,
      };
    },
  };

  const writeReport: Definition<typeof WriteReportInput> = {
    name: 'write_report',
    core: true,
    description: `Write one section of the report: ${REPORT_SECTIONS.join(', ')}. Cite the lines of code that show what it says, each copied exactly. Writing a section again replaces it.`,
    schema: WriteReportInput,
    async run({ section, text, cites = [] }) {
      const { kept, missing } = await checkCites(cites);
      state.sections.set(section, { text: text.trim(), cites: kept });
      const left = REPORT_SECTIONS.filter((name) => !state.sections.has(name));
      return {
        text: [
          `The section ${section} is written, with ${kept.length} cited lines.`,
          missing.length > 0
            ? `These cites were left out, as their line is not in the file: ${missing.join(', ')}. Write the section again to fix them, or go on.`
            : '',
          left.length > 0
            ? `Sections still to write: ${left.join(', ')}.`
            : 'Every section is written. Call finish.',
        ]
          .filter(Boolean)
          .join(' '),
      };
    },
  };

  /** The cites whose line Linie finds, and the paths of those it does not. */
  async function checkCites(
    cites: readonly { path: string; quote: string; in?: 'project' | 'attached' | undefined }[],
  ) {
    const kept: InvestigationCitation[] = [];
    const missing: string[] = [];
    for (const cite of cites.slice(0, MAX_CITES)) {
      const shelf = shelfOf(cite.in);
      const found = find(cite.path, shelf);
      const lines = 'file' in found ? await textOf(found.file, shelf) : null;
      const line = lines && findQuote(lines, cite.quote, 1);
      if ('error' in found || !lines || line === null) {
        missing.push(cite.path);
        continue;
      }
      const code = (lines[line - 1] ?? '').trim().slice(0, MAX_SHOWN_LINE);
      const attachedLine = shelf.name === 'attached';
      const isKnown = kept.some(
        (other) =>
          other.path === found.file.path && other.line === line && other.attached === attachedLine,
      );
      if (!isKnown) kept.push({ path: found.file.path, line, code, attached: attachedLine });
    }
    return { kept, missing };
  }

  const RemediationInput = z.object({
    section: z.enum(REMEDIATION_SECTIONS).describe(REMEDIATION_EXPLAINED),
    text: z
      .string()
      .min(1)
      .max(4_000)
      .describe('Plain sentences, without headings. Name files by their path.'),
    cites: z
      .array(
        z.object({
          path: PathInput,
          quote: z.string().min(1).max(500).describe('One line of that file, copied exactly.'),
          ...(attachedShelf ? { in: InInput } : {}),
        }),
      )
      .max(MAX_CITES)
      .optional()
      .describe('Lines of code, or of attached files, that show what the section says.'),
  });
  const writeRemediation: Definition<typeof RemediationInput> = {
    name: 'write_report',
    description: `Write one section of a remediation report, when the person asks for a report: ${REMEDIATION_SECTIONS.join(', ')}. Cite the lines that show what it says, each copied exactly. Writing a section again replaces it.`,
    schema: RemediationInput,
    async run({ section, text, cites = [] }) {
      const { kept, missing } = await checkCites(
        cites as { path: string; quote: string; in?: 'project' | 'attached' }[],
      );
      state.sections.set(section, { text: text.trim(), cites: kept });
      return {
        text: [
          `The section ${section} is written, with ${kept.length} cited lines.`,
          missing.length > 0
            ? `These cites were left out, as their line is not in the file: ${missing.join(', ')}. Write the section again to fix them, or go on.`
            : '',
          'Write the next section, or answer once the report is done.',
        ]
          .filter(Boolean)
          .join(' '),
      };
    },
  };

  const finishInvestigation: Definition<typeof FinishInvestigationInput> = {
    name: 'finish',
    core: true,
    description:
      'End the work on this threat, and say what came of it: "found" if you logged an issue, "not-found" if the code prevents the attack or does not have what it needs, "unsure" if you could not settle it.',
    schema: FinishInvestigationInput,
    run({ outcome, summary }) {
      if (outcome === 'found' && state.issues.length === 0) {
        return failed(
          'You have logged no issue. Log it with log_issue first, quoting the lines. If you cannot quote them, finish with "unsure".',
        );
      }
      state.finished = { outcome, summary: summary.trim() };
      return { text: 'Done.', endTurn: true };
    },
  };

  const finishReport: Definition<typeof FinishReportInput> = {
    name: 'finish',
    core: true,
    description: 'End the report once its sections are written.',
    schema: FinishReportInput,
    run({ summary = '' }) {
      if (state.sections.size === 0) {
        return failed('No section is written yet. Write them with write_report first.');
      }
      state.finished = { outcome: null, summary: summary.trim() };
      return { text: 'Done.', endTurn: true };
    },
  };

  const reading: Partial<Record<OptionalTool, Definition<z.ZodType>>> = {
    list_files: listFiles,
    grep,
    read_lines: readLines,
    file_info: fileInfo,
    list_findings: listFindings,
    ...(canSearchReference
      ? { search_reference: searchReference, read_reference: readReference }
      : {}),
  };
  const ending =
    kind === 'investigate'
      ? [...(offered.includes('note') ? [note] : []), logIssue, finishInvestigation]
      : kind === 'report'
        ? [writeReport, finishReport]
        : [note, logIssue, writeRemediation];
  const chosen: Definition<z.ZodType>[] = [
    ...Object.entries(reading).flatMap(([name, tool]) =>
      offered.includes(name as OptionalTool) && tool ? [tool] : [],
    ),
    ...ending,
  ] as Definition<z.ZodType>[];
  const hurry = isChat ? ' Answer now.' : ' Call finish now.';
  return chosen.map((definition) => asTool(definition, state, maxCalls, hurry));
}

/** Checks what the model sent, counts the call and says how many are left. */
function asTool<Schema extends z.ZodType>(
  definition: Definition<Schema>,
  state: TurnState,
  maxCalls: number,
  /** What to do when few calls are left. */
  hurryText: string,
): TurnTool {
  const { name, description, schema, core } = definition;
  return {
    name,
    description,
    inputSchema: jsonSchemaOf(schema),
    ...(core ? { core } : {}),
    async run(input: unknown, call: TurnToolCall) {
      state.calls += 1;
      const left = Math.max(0, maxCalls - state.calls);
      const room = Math.max(1_000, Math.min(call.budgetChars, MAX_RESULT_CHARS) - FOOTER_CHARS);
      const parsed = schema.safeParse(input);
      let result: TurnToolResult;
      if (parsed.success) result = await definition.run(parsed.data, room);
      else {
        const problem = `The arguments do not fit: ${describeIssues(parsed.error, input)}.`;
        result = { ...failed(`${problem} ${firstSentence(description)}`), problem };
      }
      if (result.isError) state.failed += 1;
      if (result.endTurn) return result;
      const hurry = left <= 2 ? hurryText : '';
      return {
        ...result,
        // A person reads why it failed without the count of calls left.
        ...(result.isError ? { problem: result.problem ?? result.text } : {}),
        text: `${result.text}\n\n(${left} tool calls left.${hurry})`,
      };
    },
  };
}

const InInput = z
  .enum(['project', 'attached'])
  .optional()
  .describe('Look in the project (the default), or in the files the person attached.');
const ListFilesInput = z.object({
  folder: z.string().max(500).optional().describe('Only files in this folder, such as "src/api".'),
  pattern: z
    .string()
    .max(200)
    .optional()
    .describe('Only paths that fit, such as "*.py" or "src/*auth*". * stands for any characters.'),
  capability: z.enum(CAPABILITIES).optional().describe('Only files whose code can do this.'),
  place: PlaceInput,
  offset: Offset,
});
const GrepInput = z.object({
  pattern: z.string().min(1).max(200).describe('The text to look for, such as a function name.'),
  regex: z.boolean().optional().describe('Read the pattern as a regular expression.'),
  caseSensitive: z.boolean().optional(),
  files: z
    .string()
    .max(200)
    .optional()
    .describe('Only files whose path fits, such as "*.js". * stands for any characters.'),
  place: PlaceInput,
  context: z.int().min(0).max(3).optional().describe('Lines to show before and after each.'),
  offset: Offset,
});
const ReadLinesInput = z.object({
  path: PathInput,
  start: z.int().min(1).optional().describe('The first line to read. Default: 1.'),
  end: z.int().min(1).optional().describe('The last line to read.'),
});
const FileInfoInput = z.object({ path: PathInput });
const ListFindingsInput = z.object({
  path: z.string().max(500).optional().describe('Only findings in this file or folder.'),
  minimumSeverity: z.enum(SEVERITIES).optional(),
  rule: z.string().max(100).optional().describe('Only rules whose name contains this.'),
  by: z
    .enum(['rule', 'model', 'any'])
    .optional()
    .describe('Only those of Linie’s fixed checks, or of models. Default: any.'),
  offset: Offset,
});
const SearchReferenceInput = z.object({ query: z.string().min(2).max(200) });
const ReadReferenceInput = z.object({
  id: z.string().min(1).max(200),
  part: z.int().min(1).optional(),
});
const NoteInput = z.object({
  text: z
    .string()
    .min(1)
    .max(MAX_NOTE_CHARS)
    .describe(
      `What you found out, in a sentence or two: at most ${MAX_NOTE_CHARS} characters. Take another note for more.`,
    ),
  paths: z.array(z.string().max(500)).max(5).optional().describe('The files it is about.'),
});
const LogIssueInput = z.object({
  path: PathInput.describe('The file with the problem.'),
  line: z.int().min(1).describe('The number of the line where it goes wrong.'),
  quote: z.string().min(1).max(500).describe('That line, copied exactly, without its number.'),
  entryPath: PathInput.optional().describe(
    'The file where the data from outside enters. Default: the same file.',
  ),
  entryQuote: z
    .string()
    .min(1)
    .max(500)
    .describe('The line where the data from outside enters, copied exactly.'),
  category: z.enum(CONCERN_CATEGORIES),
  severity: z.enum(['low', 'medium', 'high', 'critical']),
  title: z.string().min(1).max(200).describe('The problem in a few words.'),
  attack: z
    .string()
    .min(1)
    .max(1_000)
    .describe(
      'How an attacker uses it: what they control, the way the data takes through the files, and what they gain.',
    ),
});
const SECTIONS_EXPLAINED =
  'summary: what a reader must know, in a few sentences. architecture: the parts and how they connect. trust-boundaries: where data from outside enters, where it goes and what checks it. findings: what was confirmed, and how the problems connect across files. next-steps: what a person should look at, and what could not be settled.';
const REMEDIATION_EXPLAINED =
  'summary: what happened and what to do, in a few sentences. what-happened: what the attached files and the code show, in order. root-cause: the code that allowed it, and why. impact: what an attacker could reach. remediation: the changes to make, file by file. verification: how to check that the fix works. open-questions: what could not be settled.';
const WriteReportInput = z.object({
  section: z.enum(REPORT_SECTIONS).describe(SECTIONS_EXPLAINED),
  text: z
    .string()
    .min(1)
    .max(4_000)
    .describe('Plain sentences, without headings. Name files by their path.'),
  cites: z
    .array(
      z.object({
        path: PathInput,
        quote: z.string().min(1).max(500).describe('One line of that file, copied exactly.'),
      }),
    )
    .max(MAX_CITES)
    .optional()
    .describe('Lines of code that show what the section says.'),
});
const FinishInvestigationInput = z.object({
  outcome: z.enum(OUTCOMES),
  summary: z.string().max(800).describe('What you found out, in a few sentences.'),
});
const FinishReportInput = z.object({ summary: z.string().max(800).optional() });

/** The file a model means. A near miss is taken when only one file fits it. */
function resolvePath(
  files: readonly ResearchFile[],
  byPath: ReadonlyMap<string, ResearchFile>,
  wanted: string,
): { file: ResearchFile; note: string } | { error: string } {
  const clean = wanted
    .trim()
    .replaceAll('\\', '/')
    .replace(/^\.?\//, '');
  const exact = byPath.get(clean);
  if (exact) return { file: exact, note: '' };
  const lower = clean.toLowerCase();
  const name = lower.slice(lower.lastIndexOf('/') + 1);
  const ends = files.filter((file) => file.path.toLowerCase().endsWith(`/${lower}`));
  const fits =
    ends.length > 0
      ? ends
      : files.filter((file) => file.path.toLowerCase().split('/').pop() === name);
  const shown = JSON.stringify(clean.slice(0, 200));
  if (fits.length === 1 && fits[0]) {
    return { file: fits[0], note: `There is no file ${shown}; this is ${fits[0].path}.\n` };
  }
  if (fits.length > 1) {
    const some = fits.slice(0, 10).map((file) => file.path);
    return { error: `${shown} fits ${fits.length} files: ${some.join(', ')}. Name one exactly.` };
  }
  return { error: `There is no file ${shown}. Find the path with list_files or grep.` };
}

function inPlace(file: ResearchFile, place: Place | undefined): boolean {
  return place === 'all' || file.place === (place ?? 'source');
}

function openFindingsByPath(findings: readonly Finding[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const { path } of findings) counts.set(path, (counts.get(path) ?? 0) + 1);
  return counts;
}

function describeBriefly(file: ResearchFile, findings: number): string {
  const facts = [
    file.unreadable ? `not text: ${file.unreadable}` : `${file.lines ?? '?'} lines`,
    ...(file.place === 'source' ? [] : [file.place]),
    ...(file.capabilities.length > 0 ? [file.capabilities.join(', ')] : []),
    ...(findings > 0 ? [`${findings} open findings`] : []),
    ...(file.notes?.purpose ? [`"${file.notes.purpose.slice(0, 120)}"`] : []),
  ];
  return `${file.path} - ${facts.join('; ')}`;
}

/** A finding in a line, as the tools list it. */
export function describeFinding(finding: Finding): string {
  const by = isFromModel(finding) ? 'a model, not confirmed' : 'a fixed check';
  const prevented = finding.perhapsPreventedBy
    ? `; perhaps prevented by ${finding.perhapsPreventedBy.path}:${finding.perhapsPreventedBy.line}`
    : '';
  return `- ${finding.path}:${finding.line} ${finding.severity} ${finding.rule}: ${finding.title} (by ${by}${prevented})`;
}

/** The most serious first, then by place. */
export function bySeverity(a: Finding, b: Finding): number {
  return (
    severityRank(b.severity) - severityRank(a.severity) ||
    (a.path < b.path ? -1 : a.path > b.path ? 1 : a.line - b.line)
  );
}

/** As many lines as the page and the room take, at least one. */
function page(lines: readonly string[], most: number, room: number): string[] {
  const kept: string[] = [];
  let size = 0;
  for (const line of lines.slice(0, most)) {
    size += line.length + 1;
    if (kept.length > 0 && size > room) break;
    kept.push(line);
  }
  return kept;
}

function more(total: number, shown: number, tool: string): string {
  return shown < total ? `For more, call ${tool} again with offset ${shown}.` : '';
}

function list(paths: readonly string[]): string {
  if (paths.length === 0) return 'none';
  const shown = paths.slice(0, 15).join(', ');
  return paths.length > 15 ? `${shown} and ${paths.length - 15} more` : shown;
}

/** A line shortened to `most` characters, saying how many more it has. */
export function cutLine(line: string, most: number): string {
  return line.length > most
    ? `${line.slice(0, most)}… [${line.length - most} more characters]`
    : line;
}

function withoutLinks(markdown: string): string {
  return markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** It only says which standard the schema follows, and some hosts refuse it. */
function jsonSchemaOf(schema: z.ZodType): object {
  const { $schema: _, ...rest } = z.toJSONSchema(schema) as { $schema?: string };
  return rest;
}

function failed(text: string): TurnToolResult {
  return { text, isError: true };
}

/** What does not fit, in words a model and a person both follow: "text has 812 characters, and at most 500 fit". */
function describeIssues(error: z.ZodError, input: unknown): string {
  return error.issues
    .slice(0, 3)
    .map((issue) => {
      const where = issue.path.join('.') || 'the call';
      if (issue.code === 'too_big' && (issue.origin === 'string' || issue.origin === 'array')) {
        const value = valueAt(input, issue.path);
        const unit = issue.origin === 'string' ? 'characters' : 'items';
        const size =
          typeof value === 'string' || Array.isArray(value)
            ? `has ${value.length.toLocaleString('en-US')} ${unit}`
            : 'is too long';
        return `${where} ${size}, and at most ${issue.maximum.toLocaleString('en-US')} fit`;
      }
      return `${where}: ${issue.message}`;
    })
    .join('; ');
}

function valueAt(input: unknown, path: readonly PropertyKey[]): unknown {
  let value = input;
  for (const key of path) {
    if (!value || typeof value !== 'object') return undefined;
    value = (value as Record<PropertyKey, unknown>)[key];
  }
  return value;
}

function firstSentence(text: string): string {
  const end = text.indexOf('. ');
  return end === -1 ? text : text.slice(0, end + 1);
}
