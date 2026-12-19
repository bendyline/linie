import {
  type ChatAttachment,
  ChatComposer,
  type ChatLabels,
  ChatTranscript,
  type ChatTurn,
  GenerationStatus,
  useChatSession,
} from '@bendyline/gezel-app-kit/react';
import {
  type Attachment,
  INVESTIGATION_LIMITS,
  type Investigation,
  type InvestigationAbout,
  type InvestigationStart,
  type InvestigationSummary,
  type InvestigationTurn,
  type LinieHost,
  type ScanResult,
  modelLabel,
  printable,
} from '@bendyline/linie';
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Markdown } from '../markdown.tsx';
import { Split } from '../split.tsx';
import { AttachmentList } from './attachment-list.tsx';
import { createInvestigationRunner } from './investigation-runner.ts';
import { createInvestigationStore, idsOf, toChatAttachments } from './investigation-store.ts';
import { ReportPanel } from './report-panel.tsx';
import { TracePanel } from './trace-panel.tsx';
import { TurnFooter } from './turn-footer.tsx';

const LABELS: Partial<ChatLabels> = {
  transcript: 'Messages',
  assistant: 'Model',
  placeholder: 'Ask about this project, or about the files you attach',
  attach: 'Attach files…',
  dropFiles: 'Drop files to attach them. Linie asks before it reads them.',
};

type Panel = 'Report' | 'Attachments' | 'Notes' | 'Trace';
const PANELS: readonly Panel[] = ['Report', 'Attachments', 'Notes', 'Trace'];

/** A conversation to start about a finding or a file, with words to put in the composer. */
export interface InvestigateRequest {
  about: InvestigationStart;
  prompt: string;
}

export interface InvestigateTabProps {
  host: LinieHost;
  result: ScanResult;
  /** Start a new conversation about this. A new request starts another. */
  request: InvestigateRequest | null;
  /** The model the person chose, or null. */
  model: { id: string; name: string } | null;
  /** A check of this project runs. Its questions to the model wait while one answers here. */
  scanning: boolean;
  attempt(work: () => Promise<unknown>): Promise<void>;
  onChooseModel(): void;
  onShowFinding(fingerprint: string): void;
  /** An answer added findings, so the project's result is out of date. */
  onFindingsAdded(): void;
}

/**
 * A conversation with a model about the project. The model reads the project,
 * Linie's findings and the files the person attaches, only with Linie's tools,
 * which run in the engine. The page sends words and shows what comes back.
 */
export function InvestigateTab({
  host,
  result,
  request,
  model,
  scanning,
  attempt,
  onChooseModel,
  onShowFinding,
  onFindingsAdded,
}: InvestigateTabProps) {
  const corpusId = result.corpus.id;
  const runner = useMemo(() => createInvestigationRunner(host), [host]);
  const store = useMemo(() => createInvestigationStore(host, corpusId), [host, corpusId]);
  const session = useChatSession({ runner, store });
  const { conversation, running, generation } = session;
  const [list, setList] = useState<InvestigationSummary[]>([]);
  /** The engine's id for the open conversation. Null until something is attached or asked. */
  const [openId, setOpenId] = useState<string | null>(null);
  /** The open conversation as the engine keeps it. */
  const [record, setRecord] = useState<Investigation | null>(null);
  /** What a conversation that is not started yet will be about. */
  const [about, setAbout] = useState<InvestigationStart | null>(null);
  const [draft, setDraft] = useState('');
  /** Attachments just sent, until the engine's record says so. */
  const [sending, setSending] = useState<ReadonlySet<string>>(new Set());
  const [renaming, setRenaming] = useState<string | null>(null);
  const [panel, setPanel] = useState<Panel>('Report');
  const [toolless, setToolless] = useState(false);
  /** Names of the models Gezel lists, by id. */
  const [modelNames, setModelNames] = useState<ReadonlyMap<string, string>>(new Map());
  const input = useRef<HTMLTextAreaElement>(null);

  const refreshList = useCallback(
    () => attempt(async () => setList(await host.listInvestigations(corpusId))),
    [host, corpusId, attempt],
  );
  const { open, newChat } = session;
  const openConversation = useCallback(
    async (id: string) => {
      setOpenId(id);
      setAbout(null);
      setSending(new Set());
      setRenaming(null);
      await open(id);
    },
    [open],
  );
  const startNew = useCallback(
    (start: InvestigationStart | null, prompt = '') => {
      newChat();
      setOpenId(null);
      setRecord(null);
      setAbout(start);
      setSending(new Set());
      setRenaming(null);
      setDraft(prompt);
      input.current?.focus();
    },
    [newChat],
  );

  // The first time, show the latest conversation. A request starts a new one, each time.
  const handled = useRef<InvestigateRequest | null | undefined>(undefined);
  useEffect(() => {
    if (handled.current === request) return;
    const first = handled.current === undefined;
    handled.current = request;
    if (request) startNew(request.about, request.prompt);
    void attempt(async () => {
      const all = await host.listInvestigations(corpusId);
      setList(all);
      if (first && !request && all[0]) await openConversation(all[0].id);
    });
  }, [host, corpusId, request, attempt, startNew, openConversation]);

  // The engine's record of the open conversation, kept up to date.
  useEffect(() => {
    if (!openId) return;
    let current = true;
    const load = () =>
      host.getInvestigation(openId).then(
        (loaded) => {
          if (!current) return;
          setRecord(loaded);
          setSending(new Set());
        },
        () => undefined,
      );
    void load();
    const stopListening = host.onEvent((event) => {
      if (event.type !== 'investigation' || event.investigationId !== openId) return;
      const { event: happened } = event;
      if (happened.type === 'turn' || happened.type === 'changed') void refreshList();
      if (happened.type === 'turn' || happened.type === 'changed' || happened.type === 'window') {
        void load();
      }
      if (
        happened.type === 'turn' &&
        happened.turn.issues.some(({ outcome }) => outcome === 'added')
      ) {
        onFindingsAdded();
      }
    });
    return () => {
      current = false;
      stopListening();
    };
  }, [host, openId, refreshList, onFindingsAdded]);

  const modelId = model?.id ?? null;
  useEffect(() => {
    setToolless(false);
    if (!modelId) return;
    let current = true;
    host.listModels().then(
      (models) => {
        const chosen = models.find(({ id }) => id === modelId);
        if (!current) return;
        setToolless(chosen?.toolTurns === false);
        setModelNames(new Map(models.map(({ id, name }) => [id, name])));
      },
      // Without the list, the engine still refuses such a model when asked.
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [host, modelId]);

  const isOpen = openId !== null && openId === conversation.id;
  const shown = isOpen ? record : null;
  const sent = useMemo(
    () => new Set([...(shown?.turns.flatMap((turn) => turn.attachments) ?? []), ...sending]),
    [shown, sending],
  );
  const pending = (shown?.attachments ?? []).filter(({ id }) => !sent.has(id));
  const chips = toChatAttachments(pending);
  const findings = useMemo(
    () => new Set(result.findings.map(({ fingerprint }) => fingerprint)),
    [result.findings],
  );
  /** The model that answered a turn, by the name the person knows it by. */
  const answeredBy = (turn: ChatTurn) => {
    const id = (turn.data as InvestigationTurn | undefined)?.model ?? model?.id;
    if (!id) return null;
    return printable(id === model?.id ? model.name : (modelNames.get(id) ?? modelLabel(id)));
  };
  const last = conversation.turns.at(-1);
  const lastRecord = shown?.turns.at(-1);

  /** The engine's id for the open conversation, made now if there is none yet. */
  const ensure = async (): Promise<{ id: string; made: boolean }> => {
    if (isOpen) return { id: openId, made: false };
    const made = await host.startInvestigation(corpusId, about);
    await openConversation(made.id);
    setRecord(made);
    void refreshList();
    return { id: made.id, made: true };
  };
  /** Attach what `pick` returns. A conversation made for files that never came goes again. */
  const attachWith = (pick: (id: string) => Promise<Attachment[]>) =>
    attempt(async () => {
      const { id, made } = await ensure();
      const added = await pick(id);
      if (added.length === 0 && made) {
        await host.removeInvestigation(id);
        startNew(about, draft);
        return refreshList();
      }
      setRecord((current) =>
        current && current.id === id
          ? { ...current, attachments: [...current.attachments, ...added] }
          : current,
      );
      if (added.some(({ refused }) => refused)) setPanel('Attachments');
    });
  const attach = () => void attachWith((id) => host.attachFiles(id));
  const drop = (files: readonly File[]) =>
    void attachWith((id) =>
      host.attachDroppedFiles(id, files.slice(0, INVESTIGATION_LIMITS.attachments)),
    );
  const detach = (ids: string[]) =>
    void attempt(async () => {
      if (!openId) return;
      await host.detachFiles(openId, ids);
      setRecord((current) =>
        current && current.id === openId
          ? {
              ...current,
              attachments: current.attachments.filter(({ id }) => !ids.includes(id)),
            }
          : current,
      );
    });
  const send = (text: string, attachments: readonly ChatAttachment[]) =>
    void attempt(async () => {
      try {
        await ensure();
      } catch (error) {
        setDraft(text);
        throw error;
      }
      setSending(new Set(attachments.flatMap(idsOf)));
      session.send(text, attachments);
    });
  const remove = () =>
    void attempt(async () => {
      if (!openId) return startNew(null);
      const title = printable(shown?.title || 'this conversation');
      if (!window.confirm(`Delete “${title}”? The findings it added stay.`)) return;
      await session.remove(openId);
      startNew(null);
      await refreshList();
    });
  const rename = (event: FormEvent) => {
    event.preventDefault();
    const title = renaming?.trim();
    setRenaming(null);
    if (!openId || !title) return;
    void attempt(async () => {
      await host.renameInvestigation(openId, title);
      await refreshList();
    });
  };
  const suggest = (prompt: string) => {
    setDraft(prompt);
    input.current?.focus();
  };

  const blocked = !model
    ? 'Choose a model in the AI settings first.'
    : toolless
      ? 'This model cannot use tools, so it cannot look into a project. Choose another in the AI settings.'
      : null;
  const subject = describe(shown?.about ?? null, about, result);
  const changedSince =
    lastRecord && lastRecord.status !== 'answering' && lastRecord.snapshotId !== result.snapshot.id;
  const secrets = pending.some(({ warnings }) => warnings.includes('holds-secrets'));

  return (
    <section className="linie-fill linie-investigate" aria-label="Investigate">
      <div className="linie-filters">
        {renaming === null ? (
          <label>
            Conversation{' '}
            <select
              value={isOpen ? openId : ''}
              onChange={(event) => {
                const id = event.target.value;
                if (!id) return startNew(null);
                // Words written for one conversation do not go to another.
                setDraft('');
                void attempt(() => openConversation(id));
              }}
            >
              <option value="">Not started yet</option>
              {list.map(({ id, title, turns }) => (
                <option key={id} value={id}>
                  {printable(title) || 'Untitled'}
                  {turns > 0 ? ` (${turns})` : ''}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <form className="linie-rename" onSubmit={rename}>
            <input
              aria-label="Title"
              value={renaming}
              maxLength={INVESTIGATION_LIMITS.titleChars}
              onChange={(event) => setRenaming(event.target.value)}
            />
            <button type="submit">Save</button>
            <button type="button" onClick={() => setRenaming(null)}>
              Cancel
            </button>
          </form>
        )}
        <button type="button" onClick={() => startNew(null)}>
          New
        </button>
        {isOpen && renaming === null && (
          <>
            <button type="button" onClick={() => setRenaming(shown?.title ?? '')}>
              Rename
            </button>
            <button type="button" onClick={remove}>
              Delete
            </button>
          </>
        )}
      </div>

      <Split name="investigate" initial={62}>
        <div className="linie-pane linie-chat">
          <div className="linie-chat-scroll">
            {subject && <p className="linie-quiet">{subject}</p>}
            {conversation.turns.length === 0 ? (
              <Starters hasAssessment={result.assessment !== null} onPick={suggest} />
            ) : (
              <ChatTranscript
                turns={conversation.turns}
                labels={LABELS}
                renderAnswer={(turn) => <Markdown text={turn.answer} />}
                renderText={(text) => <Markdown text={text} />}
                assistantName={answeredBy}
                renderTurnFooter={(turn) => (
                  <TurnFooter turn={turn} findings={findings} onShowFinding={onShowFinding} />
                )}
              />
            )}
          </div>
          <div className="linie-chat-notes">
            {!model && (
              <p>
                Investigating needs a model.{' '}
                <button type="button" className="linie-link" onClick={onChooseModel}>
                  Choose one
                </button>
              </p>
            )}
            {model && toolless && (
              <p>
                {printable(model.name)} cannot use tools.{' '}
                <button type="button" className="linie-link" onClick={onChooseModel}>
                  Choose another model
                </button>
              </p>
            )}
            {running && scanning && (
              <p className="linie-quiet">
                The review of this project waits while the model answers.
              </p>
            )}
            {changedSince && (
              <p className="linie-quiet">
                The project changed since the last answer. The model sees it as it is now.
              </p>
            )}
            {secrets && (
              <p className="linie-quiet">
                An attached file holds what looks like a secret. It stays on this computer, and
                saved reports hide it.
              </p>
            )}
          </div>
          {generation && (
            <GenerationStatus
              state={generation}
              characters={last?.answer.length ?? 0}
              model={model ? printable(model.name) : null}
            />
          )}
          <ChatComposer
            labels={LABELS}
            running={running}
            onSend={send}
            onStop={session.stop}
            attachments={chips}
            onAttach={attach}
            onRemoveAttachment={(id) => detach(idsOf({ id, name: '' }))}
            onDropFiles={drop}
            value={draft}
            onValueChange={setDraft}
            inputRef={input}
            disabled={blocked !== null}
            {...(blocked ? { disabledReason: blocked } : {})}
          />
        </div>

        <aside className="linie-pane linie-investigate-side" aria-label="About this conversation">
          <nav className="linie-tabs" aria-label="Parts of the conversation">
            {PANELS.map((name) => (
              <button
                key={name}
                type="button"
                aria-current={name === panel ? 'page' : undefined}
                onClick={() => setPanel(name)}
              >
                {name}
                {name === 'Attachments' && shown && shown.attachments.length > 0
                  ? ` (${shown.attachments.length})`
                  : ''}
              </button>
            ))}
          </nav>
          <div className="linie-investigate-panel">
            {panel === 'Report' && (
              <ReportPanel host={host} investigation={shown} attempt={attempt} onAsk={suggest} />
            )}
            {panel === 'Attachments' && (
              <AttachmentList
                attachments={shown?.attachments ?? []}
                sent={sent}
                onAttach={attach}
                onRemove={detach}
                disabled={blocked !== null}
              />
            )}
            {panel === 'Notes' && <Notes investigation={shown} />}
            {panel === 'Trace' && (
              <TracePanel host={host} investigation={shown} attempt={attempt} />
            )}
          </div>
        </aside>
      </Split>
    </section>
  );
}

const STARTERS: readonly { label: string; prompt: string; assessment?: true }[] = [
  {
    label: 'What do these logs show?',
    prompt:
      'What do the attached logs show? Connect what they record to the code in this project that handled it.',
  },
  {
    label: 'Write a remediation report',
    prompt: 'Write a remediation report of what we found, with the lines it rests on.',
  },
  {
    label: 'Look into the threats of the last assessment',
    prompt:
      'Look into the threats of the last assessment. Which are real in this code, and how would each be fixed?',
    assessment: true,
  },
];

function Starters({
  hasAssessment,
  onPick,
}: { hasAssessment: boolean; onPick(prompt: string): void }) {
  return (
    <div className="linie-starters">
      <p>
        Ask a model about this project. It can search and read the files, Linie's findings, the
        security reference, and files you attach, such as logs of something suspicious. It cannot
        run anything or reach the network.
      </p>
      <ul>
        {STARTERS.filter(({ assessment }) => !assessment || hasAssessment).map(
          ({ label, prompt }) => (
            <li key={label}>
              <button type="button" onClick={() => onPick(prompt)}>
                {label}
              </button>
            </li>
          ),
        )}
      </ul>
    </div>
  );
}

function Notes({ investigation }: { investigation: Investigation | null }) {
  const notes = investigation?.notes ?? [];
  if (notes.length === 0) {
    return (
      <p className="linie-quiet">
        What the model notes to remember shows here. Its notes go with every question, so they last
        when a long conversation no longer fits.
      </p>
    );
  }
  return (
    <ol className="linie-notes">
      {notes.map((note, index) => (
        // Notes are only ever added, so their place is their identity.
        // biome-ignore lint/suspicious/noArrayIndexKey: see above
        <li key={index}>
          {printable(note.text)}
          {note.paths.length > 0 && (
            <small className="linie-quiet">{note.paths.map(printable).join(', ')}</small>
          )}
        </li>
      ))}
    </ol>
  );
}

/** What a conversation is about, in a line. */
function describe(
  recorded: InvestigationAbout | null,
  planned: InvestigationStart | null,
  result: ScanResult,
): string | null {
  if (recorded?.kind === 'finding') {
    return `About the finding “${printable(recorded.title)}” at ${printable(recorded.path)}:${recorded.line}`;
  }
  if (recorded?.kind === 'file') return `About ${printable(recorded.path)}`;
  if (planned && 'finding' in planned) {
    const finding = result.findings.find(({ fingerprint }) => fingerprint === planned.finding);
    return finding
      ? `About the finding “${printable(finding.title)}” at ${printable(finding.path)}:${finding.line}`
      : null;
  }
  if (planned && 'path' in planned) return `About ${printable(planned.path)}`;
  return null;
}
