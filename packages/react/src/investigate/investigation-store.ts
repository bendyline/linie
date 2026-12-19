import type {
  ChatAttachment,
  ChatConversation,
  ChatPart,
  ChatStep,
  ChatStore,
  ChatTurn,
} from '@bendyline/gezel-app-kit/react';
import type {
  Attachment,
  Investigation,
  InvestigationTurn,
  LinieHost,
  Step,
  TurnPart,
} from '@bendyline/linie';
import { printable, toolName } from '@bendyline/linie';
import { amount } from '../text.ts';
import { printableLines, stepFields } from './step-fields.ts';

/**
 * The conversations of one project, as Gezel's chat shows them. The engine
 * keeps them; the page only lists, loads and removes. A turn's own record
 * rides along as its `data`, for Linie's parts of the chat.
 */
export function createInvestigationStore(host: LinieHost, corpusId: string): ChatStore {
  return {
    async list() {
      const all = await host.listInvestigations(corpusId);
      return all.map(({ id, title, updatedAt }) => ({ id, title: printable(title), updatedAt }));
    },
    async load(id) {
      try {
        return toConversation(await host.getInvestigation(id));
      } catch {
        return null;
      }
    },
    // The engine keeps each turn as it ends.
    async save() {},
    async remove(id) {
      await host.removeInvestigation(id);
    },
  };
}

export function toConversation(investigation: Investigation): ChatConversation {
  return {
    id: investigation.id,
    title: printable(investigation.title),
    turns: investigation.turns.map((turn) => toChatTurn(turn, investigation.attachments)),
    // The engine sends the history; the page never holds it.
    transcript: [],
    updatedAt: investigation.updatedAt,
  };
}

export function toChatTurn(turn: InvestigationTurn, attachments: readonly Attachment[]): ChatTurn {
  const sent = attachments.filter(({ id }) => turn.attachments.includes(id));
  const chips = toChatAttachments(sent);
  return {
    id: turn.id,
    askedAt: turn.startedAt,
    question: turn.question,
    answer: turn.answer,
    status: turn.status,
    error: turn.error === null ? null : printable(turn.error),
    knowledge: null,
    steps: turn.steps.map(toChatStep),
    ...(turn.parts.length > 0 ? { parts: toChatParts(turn.parts) } : {}),
    truncated: turn.finish === 'length',
    ...(chips.length > 0 ? { attachments: chips } : {}),
    data: turn,
  };
}

/**
 * The pieces of a turn in the order they came; steps are named by call id, as
 * `toChatStep` names them. The answer is drawn as inert Markdown, so only what
 * the model thought is made printable here.
 */
export function toChatParts(parts: readonly TurnPart[]): ChatPart[] {
  return parts.map((part): ChatPart => {
    if (part.kind === 'steps') return { kind: 'steps', stepIds: [...part.callIds] };
    if (part.kind === 'reasoning') return { kind: 'reasoning', text: printableLines(part.text) };
    return { kind: 'text', text: part.text };
  });
}

/**
 * A tool call as the chat lists it: what it did, why it failed when it did,
 * and its arguments by name. Its words may quote the model, so they are made
 * printable.
 */
export function toChatStep(step: Step): ChatStep {
  const name = toolName(step.tool);
  const failed = step.state === 'failed';
  const fields = stepFields(step.tool, step.input);
  // Turns kept before a step had its own reason said so in its line.
  const summary = failed ? step.summary.replace(/: failed$/, '') : step.summary;
  return {
    id: step.callId,
    tool: printable(step.tool),
    ...(name ? { label: name } : {}),
    isError: failed,
    durationMs: step.durationMs ?? 0,
    state: step.state === 'failed' ? 'error' : step.state,
    summary: `${printable(summary)}${step.cut ? ' (cut to fit)' : ''}`,
    ...(fields ? { fields } : { detail: printable(step.input) }),
    ...(failed && step.error ? { error: printableLines(step.error) } : {}),
    ...(step.resultChars === null ? {} : { resultCharacters: step.resultChars }),
  };
}

/**
 * Attachments as chips. The files of one archive share a chip, whose id lists
 * theirs, separated by spaces: an archive of logs may hold a thousand files.
 */
export function toChatAttachments(attachments: readonly Attachment[]): ChatAttachment[] {
  const groups = new Map<string, Attachment[]>();
  for (const attachment of attachments) {
    const key =
      attachment.archive === null ? `file ${attachment.id}` : `archive ${attachment.archive}`;
    groups.set(key, [...(groups.get(key) ?? []), attachment]);
  }
  return [...groups.values()].map((group) => {
    const [first] = group as [Attachment];
    if (first.archive === null) return toChatAttachment(first);
    const kept = group.filter(({ refused }) => !refused);
    const lines = kept.reduce((sum, { lines }) => sum + (lines ?? 0), 0);
    const warning = warningOf(group);
    return {
      id: group.map(({ id }) => id).join(' '),
      name: printable(first.archive),
      detail: `${kept.length.toLocaleString()} of ${amount(group.length, 'file')}, ${amount(lines, 'line')}`,
      ...(warning ? { warning } : {}),
    };
  });
}

/** The ids of what a chip stands for. */
export function idsOf(attachment: ChatAttachment): string[] {
  return attachment.id.split(' ').filter(Boolean);
}

function toChatAttachment(attachment: Attachment): ChatAttachment {
  const warning = warningOf([attachment]);
  return {
    id: attachment.id,
    name: printable(attachment.name),
    ...(attachment.lines === null ? {} : { detail: amount(attachment.lines, 'line') }),
    ...(warning ? { warning } : {}),
  };
}

function warningOf(group: readonly Attachment[]): string | null {
  const refused = group.filter(({ refused }) => refused);
  if (refused.length === group.length) {
    return group.length === 1
      ? `Not attached: ${printable(refused[0]?.refused ?? '')}`
      : 'None of its files could be attached.';
  }
  if (group.some(({ warnings }) => warnings.includes('holds-secrets'))) {
    return 'It holds what looks like a secret.';
  }
  if (group.some(({ warnings }) => warnings.includes('addresses-reviewer'))) {
    return 'It has text written for an AI reviewer. The model is told to ignore it.';
  }
  if (refused.length === 0) return null;
  return refused.length === 1
    ? 'One of its files was not attached.'
    : `${refused.length.toLocaleString()} of its files were not attached.`;
}

/** The turn behind a chat turn, when the chat came from Linie. */
export function recordOf(turn: ChatTurn): InvestigationTurn | null {
  const data = turn.data as InvestigationTurn | undefined;
  return data && typeof data === 'object' && 'snapshotId' in data ? data : null;
}
