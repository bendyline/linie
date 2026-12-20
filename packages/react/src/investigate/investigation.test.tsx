import type { ChatRunEvent, ChatRunOutcome } from '@bendyline/gezel-app-kit/react';
import type {
  Attachment,
  HostEvent,
  Investigation,
  InvestigationEvent,
  InvestigationTurn,
  LinieHost,
  Step,
} from '@bendyline/linie';
import { REVIEW_BUSY_PHASE } from '@bendyline/linie';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { AttachmentList } from './attachment-list.tsx';
import { createInvestigationRunner } from './investigation-runner.ts';
import {
  idsOf,
  toChatAttachments,
  toChatParts,
  toChatStep,
  toChatTurn,
} from './investigation-store.ts';
import { TracePanel } from './trace-panel.tsx';
import { TurnFooter } from './turn-footer.tsx';

const ID = 'investigation-1';

function turn(change: Partial<InvestigationTurn> = {}): InvestigationTurn {
  return {
    id: 'turn-1',
    question: 'What happened?',
    attachments: [],
    answer: '',
    status: 'answering',
    error: null,
    steps: [],
    parts: [],
    issues: [],
    notes: [],
    sections: [],
    finish: null,
    tokens: null,
    window: null,
    model: 'gezel:qwen3-8b',
    snapshotId: 1,
    startedAt: 1,
    endedAt: null,
    ...change,
  };
}

function step(change: Partial<Step> = {}): Step {
  return {
    callId: 'call-1',
    tool: 'grep',
    input: '{"pattern":"token"}',
    summary: 'Searched for token',
    state: 'done',
    durationMs: 200,
    resultChars: 340,
    cut: false,
    error: null,
    ...change,
  };
}

function attachment(change: Partial<Attachment> = {}): Attachment {
  return {
    id: 'a',
    name: 'access.log',
    archive: null,
    hash: 'a'.repeat(64),
    bytes: 2048,
    lines: 12,
    refused: null,
    warnings: [],
    attachedAt: 1,
    ...change,
  };
}

/** A host that records what the page asks, and sends the events a test gives it. */
function fakeHost(investigation?: Investigation) {
  const listeners = new Set<(event: HostEvent) => void>();
  const host = {
    askInvestigation: vi.fn(async () => 'turn-1'),
    stopInvestigation: vi.fn(async () => undefined),
    getInvestigation: vi.fn(async () => investigation as Investigation),
    onEvent(listener: (event: HostEvent) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const emit = (event: InvestigationEvent, investigationId = ID) => {
    for (const listener of listeners) listener({ type: 'investigation', investigationId, event });
  };
  return { host, linie: host as unknown as LinieHost, emit, listeners };
}

describe('the runner', () => {
  it('sends words and attachment ids, and passes on only its own turn', async () => {
    const { host, linie, emit } = fakeHost();
    const events: ChatRunEvent[] = [];
    const run = createInvestigationRunner(linie).start(
      {
        conversationId: ID,
        text: 'What happened?',
        attachments: [
          { id: 'a b', name: 'logs.zip' },
          { id: 'c', name: 'error.log' },
        ],
      },
      (event) => events.push(event),
    );
    await Promise.resolve();
    expect(host.askInvestigation).toHaveBeenCalledWith(ID, 'What happened?', ['a', 'b', 'c']);

    emit({ type: 'turn', turn: turn() });
    emit({ type: 'text', turnId: 'turn-1', text: 'The log ' });
    emit({ type: 'text', turnId: 'another-turn', text: 'not this' });
    emit({ type: 'text', turnId: 'turn-1', text: 'shows' }, 'another-investigation');
    emit({ type: 'step', turnId: 'turn-1', step: step({ state: 'running', durationMs: null }) });
    emit({ type: 'progress', turnId: 'turn-1', phase: 'nonsense', outputTokens: 12 });
    emit({ type: 'turn', turn: turn({ status: 'done', answer: 'The log shows', finish: 'stop' }) });

    // The record comes first, so the page knows which model answers.
    expect(events.map((event) => event.kind)).toEqual(['data', 'delta', 'step', 'progress']);
    expect(events[0]).toEqual({ kind: 'data', data: turn() });
    expect(events[3]).toMatchObject({ progress: { phase: 'generating', outputTokens: 12 } });
    const outcome: ChatRunOutcome = await run.done;
    expect(outcome).toMatchObject({ status: 'done', answer: 'The log shows', truncated: false });
  });

  it('ends with the reason when the engine refuses to ask', async () => {
    const { host, linie, listeners } = fakeHost();
    host.askInvestigation.mockRejectedValueOnce(new Error('A model is answering already'));
    const run = createInvestigationRunner(linie).start(
      { conversationId: ID, text: 'Again?', attachments: [] },
      () => undefined,
    );
    expect(await run.done).toEqual({ status: 'error', error: 'A model is answering already' });
    expect(listeners.size).toBe(0);
  });

  it('says while the turn waits for what a review asked first', async () => {
    const { linie, emit } = fakeHost();
    const events: ChatRunEvent[] = [];
    const busy: boolean[] = [];
    const run = createInvestigationRunner(linie, (now) => busy.push(now)).start(
      { conversationId: ID, text: 'What happened?', attachments: [] },
      (event) => events.push(event),
    );
    await Promise.resolve();
    emit({ type: 'turn', turn: turn() });
    emit({ type: 'progress', turnId: 'turn-1', phase: REVIEW_BUSY_PHASE, outputTokens: null });
    emit({ type: 'progress', turnId: 'turn-1', phase: REVIEW_BUSY_PHASE, outputTokens: null });
    expect(busy).toEqual([true]);
    // In Gezel's words, the model is not free yet.
    expect(events.at(-1)).toMatchObject({ progress: { phase: 'queued' } });
    emit({ type: 'progress', turnId: 'turn-1', phase: 'prefill', outputTokens: null });
    expect(busy).toEqual([true, false]);
    emit({ type: 'progress', turnId: 'turn-1', phase: REVIEW_BUSY_PHASE, outputTokens: null });
    emit({ type: 'turn', turn: turn({ status: 'done', answer: 'Done', finish: 'stop' }) });
    await run.done;
    expect(busy).toEqual([true, false, true, false]);
  });

  it('stops through the host, and leaves a turn running when the page goes', async () => {
    const { host, linie, emit, listeners } = fakeHost();
    const events: ChatRunEvent[] = [];
    const run = createInvestigationRunner(linie).start(
      { conversationId: ID, text: 'What happened?', attachments: [] },
      (event) => events.push(event),
    );
    run.cancel();
    expect(host.stopInvestigation).toHaveBeenCalledWith(ID);
    run.detach?.();
    expect(listeners.size).toBe(0);
    emit({ type: 'text', turnId: 'turn-1', text: 'late' });
    expect(events).toEqual([]);
  });

  it('passes on what the model thinks apart from its answer, made printable', async () => {
    const { linie, emit } = fakeHost();
    const events: ChatRunEvent[] = [];
    const run = createInvestigationRunner(linie).start(
      { conversationId: ID, text: 'What happened?', attachments: [] },
      (event) => events.push(event),
    );
    await Promise.resolve();
    emit({ type: 'turn', turn: turn() });
    emit({ type: 'reasoning', turnId: 'turn-1', text: 'Check the\nlog \u202Efirst' });
    emit({ type: 'text', turnId: 'turn-1', text: 'The log shows' });
    const parts = [
      { kind: 'reasoning' as const, text: 'Check the\nlog first' },
      { kind: 'text' as const, text: 'The log shows' },
    ];
    emit({ type: 'turn', turn: turn({ status: 'done', answer: 'The log shows', parts }) });

    expect(events.map((event) => event.kind)).toEqual(['data', 'reasoning', 'delta']);
    expect(events[1]).toEqual({ kind: 'reasoning', text: 'Check the\nlog \\u{202e}first' });
    expect((await run.done).parts).toEqual(parts);
  });

  it('joins a turn that runs, from what was said so far', async () => {
    const running = turn({ answer: 'So far', steps: [step()] });
    const { linie, emit } = fakeHost({ turns: [running] } as unknown as Investigation);
    const events: ChatRunEvent[] = [];
    const run = createInvestigationRunner(linie).join?.(ID, (event) => events.push(event));
    await new Promise((resolve) => setTimeout(resolve));
    expect(events.map((event) => event.kind)).toEqual(['answer', 'data', 'step']);
    expect(events[0]).toEqual({ kind: 'answer', text: 'So far', parts: [] });
    emit({ type: 'text', turnId: 'turn-1', text: ', and more' });
    emit({ type: 'turn', turn: turn({ status: 'stopped', answer: 'So far, and more' }) });
    expect(await run?.done).toMatchObject({ status: 'stopped', answer: 'So far, and more' });
    expect(events.at(-1)).toEqual({ kind: 'delta', text: ', and more' });
  });
});

describe('the store', () => {
  it('gives the files of one archive one chip, which stands for all of them', () => {
    const chips = toChatAttachments([
      attachment({ id: 'a' }),
      attachment({ id: 'b', name: 'logs.zip/one.log', archive: 'logs.zip', lines: 5 }),
      attachment({ id: 'c', name: 'logs.zip/two.log', archive: 'logs.zip', lines: 7 }),
      attachment({
        id: 'd',
        name: 'logs.zip/image.png',
        archive: 'logs.zip',
        hash: null,
        lines: null,
        refused: 'It is not text.',
      }),
    ]);
    expect(chips).toEqual([
      { id: 'a', name: 'access.log', detail: '12 lines' },
      {
        id: 'b c d',
        name: 'logs.zip',
        detail: '2 of 3 files, 12 lines',
        warning: 'One of its files was not attached.',
      },
    ]);
    expect(idsOf(chips[1] as (typeof chips)[number])).toEqual(['b', 'c', 'd']);
  });

  it('warns about secrets, and about what was refused', () => {
    const [secret, refused] = toChatAttachments([
      attachment({ id: 'a', warnings: ['holds-secrets'] }),
      attachment({ id: 'b', name: 'big.log', hash: null, refused: 'It is larger than 50 MB.' }),
    ]);
    expect(secret?.warning).toBe('It holds what looks like a secret.');
    expect(refused?.warning).toBe('Not attached: It is larger than 50 MB.');
  });

  it('shows what hides in a step, and says when its result was cut', () => {
    const shown = toChatStep(step({ summary: 'Searched for \u202Eevil', cut: true }));
    expect(shown.summary).not.toContain('\u202E');
    expect(shown.summary).toMatch(/\(cut to fit\)$/);
    // Each kind of call has a name without its arguments, for the list of what a turn used.
    expect(shown.label).toBe('Searched');
    expect(toChatStep(step({ tool: 'list_findings' })).label).toBe('Listed findings');
    expect(toChatStep(step({ tool: 'made_up\u202E' }))).toMatchObject({ tool: 'made_up\\u{202e}' });
    expect(toChatStep(step({ tool: 'made_up' })).label).toBeUndefined();
    expect(toChatStep(step({ state: 'failed' }))).toMatchObject({ state: 'error', isError: true });
  });

  it('says why a call failed, and only when it did', () => {
    const failed = toChatStep(
      step({
        tool: 'note',
        summary: 'Took a note: failed',
        state: 'failed',
        error: 'The arguments do not fit: text has 812 characters, and at most 500 fit.\u202E',
      }),
    );
    expect(failed.error).toBe(
      'The arguments do not fit: text has 812 characters, and at most 500 fit.\\u{202e}',
    );
    // A turn kept before steps had a reason of their own said so in its line.
    expect(failed.summary).toBe('Took a note');
    expect(toChatStep(step({ error: 'Not shown.' })).error).toBeUndefined();
  });

  it('shows the arguments of a call by name, not as the JSON the model wrote', () => {
    const note = toChatStep(
      step({
        tool: 'note',
        input: JSON.stringify({
          text: 'The export route\nchecks no \u202Esession.',
          paths: ['src/routes.js', 'src/app.js'],
        }),
      }),
    );
    expect(note.fields).toEqual([
      { label: 'Note', value: 'The export route\nchecks no \\u{202e}session.' },
      { label: 'Files', value: ['src/routes.js', 'src/app.js'], code: true },
    ]);
    expect(note.detail).toBeUndefined();
    expect(
      toChatStep(
        step({
          tool: 'read_lines',
          input: '{"path":"src/a.js","start":10,"in":"attached","madeUp":true,"skip":null}',
        }),
      ).fields,
    ).toEqual([
      { label: 'File', value: 'src/a.js', code: true },
      { label: 'From line', value: '10' },
      { label: 'Where', value: 'The attached files' },
      { label: 'Made up', value: 'Yes' },
    ]);
    expect(
      toChatStep(
        step({
          tool: 'write_report',
          input: '{"section":"root-cause","cites":[{"path":"src/a.js","quote":"run(x)"}]}',
        }),
      ).fields,
    ).toEqual([
      { label: 'Section', value: 'Why it could happen' },
      { label: 'Cited lines', value: ['src/a.js: run(x)'], code: true },
    ]);
    // Arguments that were cut are no longer JSON: they show as written.
    const cut = toChatStep(step({ input: '{"pattern":"tok…' }));
    expect(cut.fields).toBeUndefined();
    expect(cut.detail).toBe('{"pattern":"tok…');
  });

  it('keeps the order of thoughts, words and calls, and names calls as steps are named', () => {
    const record = turn({
      status: 'done',
      steps: [step({ callId: 'c1' }), step({ callId: 'c2' })],
      parts: [
        { kind: 'reasoning', text: 'First \u202Ethe log.\nThen the code.' },
        { kind: 'steps', callIds: ['c1', 'c2'] },
        { kind: 'text', text: 'It **is** open.' },
      ],
    });
    const chat = toChatTurn(record, []);
    expect(chat.parts).toEqual([
      { kind: 'reasoning', text: 'First \\u{202e}the log.\nThen the code.' },
      { kind: 'steps', stepIds: ['c1', 'c2'] },
      { kind: 'text', text: 'It **is** open.' },
    ]);
    expect(chat.steps.map(({ id }) => id)).toEqual(['c1', 'c2']);
    // A turn stored before Linie kept its parts shows its answer.
    expect(toChatTurn(turn({ answer: 'Older' }), []).parts).toBeUndefined();
    expect(toChatParts([])).toEqual([]);
  });

  it('keeps the turn behind a chat turn, with the files sent with it', () => {
    const record = turn({ status: 'done', attachments: ['a'], finish: 'length' });
    const chat = toChatTurn(record, [attachment({ id: 'a' }), attachment({ id: 'b' })]);
    expect(chat.data).toBe(record);
    expect(chat.askedAt).toBe(record.startedAt);
    expect(chat.truncated).toBe(true);
    expect(chat.attachments?.map(({ id }) => id)).toEqual(['a']);
  });
});

describe('the parts of the tab', () => {
  it('says what came of each problem the model logged', () => {
    const record = turn({
      status: 'done',
      issues: [
        {
          path: 'src/app.js',
          line: 4,
          title: 'Token in a log',
          severity: 'high',
          category: 'secrets',
          attack: 'Read the log',
          outcome: 'added',
          fingerprint: 'f1',
        },
        {
          path: 'src/b.js',
          line: 1,
          title: 'A guess',
          severity: 'low',
          category: 'other',
          attack: 'None',
          outcome: 'not-shown',
          fingerprint: null,
        },
      ],
      sections: ['summary'],
      finish: 'tool_limit',
    });
    const html = renderToStaticMarkup(
      <TurnFooter
        turn={toChatTurn(record, [])}
        findings={new Set(['f1'])}
        onShowFinding={() => undefined}
      />,
    );
    expect(html).toContain('Added to the findings after a second look');
    expect(html).toContain('Not shown by the code to a second look');
    expect(html.match(/Show the finding/g)).toHaveLength(1);
    expect(html).toContain('“In short”');
    expect(html).toContain('as many tools as one answer may');
  });

  it('shows nothing under an answer that is still coming', () => {
    const html = renderToStaticMarkup(
      <TurnFooter turn={toChatTurn(turn(), [])} findings={new Set()} onShowFinding={() => 0} />,
    );
    expect(html).toBe('');
  });

  it('lists every attached file, and why one was refused', () => {
    const html = renderToStaticMarkup(
      <AttachmentList
        attachments={[
          attachment({ id: 'a', warnings: ['addresses-reviewer'] }),
          attachment({ id: 'b', name: 'disk.img', hash: null, refused: 'It is not text.' }),
        ]}
        sent={new Set()}
        onAttach={() => undefined}
        onRemove={() => undefined}
        disabled={false}
      />,
    );
    expect(html).toContain('Not attached: It is not text.');
    expect(html).toContain('written for an AI reviewer');
    expect(html).toContain('goes with the next message');
  });

  it('traces each call and how the answer was fitted in the window', () => {
    const record = turn({
      status: 'done',
      finish: 'stop',
      steps: [step({ cut: true }), step({ callId: 'call-2', state: 'failed' })],
      window: {
        contextWindow: 32768,
        maxOutputTokens: null,
        toolListing: 'compact',
        history: { kept: 4, trimmed: 2, condensed: 0 },
        usedTokens: 9000,
      },
    });
    const html = renderToStaticMarkup(
      <TracePanel
        host={{} as LinieHost}
        investigation={{ id: ID, turns: [record] } as unknown as Investigation}
        attempt={async () => undefined}
      />,
    );
    expect(html).toContain('by qwen3-8b');
    expect(html).toContain('340 characters, cut to fit');
    expect(html).toContain('failed');
    expect(html).toContain('Tools described shortened');
    expect(html).toContain('History: 4 kept, 2 trimmed, 0 condensed');
  });
});
