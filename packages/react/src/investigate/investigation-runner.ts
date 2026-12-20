import type {
  ChatRun,
  ChatRunEvent,
  ChatRunOutcome,
  ChatRunner,
} from '@bendyline/gezel-app-kit/react';
import type { InvestigationTurn, LinieHost } from '@bendyline/linie';
import { REVIEW_BUSY_PHASE, printable } from '@bendyline/linie';
import { idsOf, toChatParts, toChatStep } from './investigation-store.ts';
import { printableLines } from './step-fields.ts';

type Progress = Extract<ChatRunEvent, { kind: 'progress' }>['progress'];
const PHASES = new Set([
  'starting',
  'queued',
  'loading_model',
  'prefill',
  'reasoning',
  'generating',
]);

/**
 * Runs a conversation's turns in Linie's engine, through the host. The page
 * sends the person's words and the ids of what they attached; the engine has
 * the history, runs the tools and reports what happens as events.
 */
export function createInvestigationRunner(
  host: LinieHost,
  /** Told whether the turn waits for the model to answer what a review asked first. */
  onReviewBusy: (busy: boolean) => void = () => undefined,
): ChatRunner {
  return {
    start(request, onEvent) {
      const run = follow(host, request.conversationId, onEvent, onReviewBusy);
      host
        .askInvestigation(request.conversationId, request.text, request.attachments.flatMap(idsOf))
        .then(run.expect, (error: Error) => run.end({ status: 'error', error: error.message }));
      return run.handle;
    },
    join(conversationId, onEvent) {
      const run = follow(host, conversationId, onEvent, onReviewBusy);
      host.getInvestigation(conversationId).then(
        (investigation) => {
          const last = investigation.turns.at(-1);
          if (!last) return run.end({ status: 'error', error: null });
          if (last.status !== 'answering') return run.end(outcomeOf(last));
          run.expect(last.id);
          onEvent({ kind: 'answer', text: last.answer, parts: toChatParts(last.parts) });
          onEvent({ kind: 'data', data: last });
          for (const step of last.steps) onEvent({ kind: 'step', step: toChatStep(step) });
        },
        (error: Error) => run.end({ status: 'error', error: error.message }),
      );
      return run.handle;
    },
  };
}

/** Listens to one conversation's events until its turn ends. */
function follow(
  host: LinieHost,
  investigationId: string,
  onEvent: (event: ChatRunEvent) => void,
  onReviewBusy: (busy: boolean) => void,
) {
  let turnId: string | null = null;
  let ended = false;
  let busy = false;
  const setBusy = (now: boolean) => {
    if (now === busy) return;
    busy = now;
    onReviewBusy(now);
  };
  let resolve: (outcome: ChatRunOutcome) => void = () => undefined;
  const done = new Promise<ChatRunOutcome>((settle) => {
    resolve = settle;
  });
  const end = (outcome: ChatRunOutcome) => {
    if (ended) return;
    ended = true;
    stopListening();
    setBusy(false);
    resolve(outcome);
  };
  const stopListening = host.onEvent((event) => {
    if (event.type !== 'investigation' || event.investigationId !== investigationId) return;
    const happened = event.event;
    if (happened.type === 'turn') {
      turnId ??= happened.turn.id;
      if (happened.turn.id !== turnId) return;
      // The record says from the start which model answers.
      if (happened.turn.status === 'answering') onEvent({ kind: 'data', data: happened.turn });
      else end(outcomeOf(happened.turn));
      return;
    }
    if (!('turnId' in happened) || happened.turnId !== turnId) return;
    if (happened.type !== 'window')
      setBusy(happened.type === 'progress' && happened.phase === REVIEW_BUSY_PHASE);
    switch (happened.type) {
      case 'text':
        return onEvent({ kind: 'delta', text: happened.text });
      case 'reasoning':
        return onEvent({ kind: 'reasoning', text: printableLines(happened.text) });
      case 'step':
        return onEvent({ kind: 'step', step: toChatStep(happened.step) });
      case 'progress':
        return onEvent({
          kind: 'progress',
          progress: progressOf(happened.phase, happened.outputTokens),
        });
    }
  });
  const handle: ChatRun = {
    done,
    cancel: () => {
      void host.stopInvestigation(investigationId).catch(() => undefined);
    },
    // The turn goes on in the engine. Its end no longer concerns this run, so `done` never settles.
    detach: () => {
      ended = true;
      stopListening();
      setBusy(false);
    },
  };
  return {
    handle,
    end,
    /** The turn this run is about, once the engine has said. */
    expect: (id: string) => {
      turnId ??= id;
    },
  };
}

function outcomeOf(turn: InvestigationTurn): ChatRunOutcome {
  return {
    status: turn.status === 'answering' ? 'error' : turn.status,
    error: turn.error === null ? null : printable(turn.error),
    truncated: turn.finish === 'length',
    answer: turn.answer,
    steps: turn.steps.map(toChatStep),
    ...(turn.parts.length > 0 ? { parts: toChatParts(turn.parts) } : {}),
    data: turn,
  };
}

function progressOf(phase: string, outputTokens: number | null): Progress {
  // Gezel's word for it: the model is not free yet. The page says why.
  const known = phase === REVIEW_BUSY_PHASE ? 'queued' : phase;
  return {
    phase: (PHASES.has(known) ? known : 'generating') as NonNullable<Progress>['phase'],
    percent: null,
    outputTokens,
    tokensPerSecond: null,
  };
}
