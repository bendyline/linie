import { hash } from 'node:crypto';
import type { Corpus, Remark, Snapshot } from '@bendyline/linie';
import type { ContentStore, ResultKey } from '@bendyline/linie-store';
import { hideSecrets } from '../analyzers/secrets.ts';
import { type FileRemark, checkText } from './analyze.ts';
import { identityId } from './collect.ts';
import { type Identity, hideNumbers } from './private.ts';
import { WORDING_VERSION } from './version.ts';

export const COMMIT_WORDING = 'wording-commits';
/** A comparison with more commits is no longer about their messages. */
export const MAX_MESSAGES = 1_000;

/** What someone wrote about a commit. No model ever gets it. */
export interface CommitMessage {
  id: string;
  subject: string;
  message: string;
}

interface CommitWording {
  commits: number;
  remarks: (FileRemark & { commit: string; subject: string })[];
}

/** Kept with the state that the commits led to. A new check replaces it, as messages can change. */
function keyOf(corpus: Corpus, root: string, identity: Identity): ResultKey {
  return {
    subject: root,
    analyzer: COMMIT_WORDING,
    version: WORDING_VERSION,
    settings: `${corpus.id} ${identityId(identity)}`,
  };
}

/** Check the messages of the commits that a comparison is about. */
export function checkMessages(
  store: ContentStore,
  corpus: Corpus,
  snapshot: Snapshot,
  identity: Identity,
  messages: readonly CommitMessage[],
): void {
  const remarks = messages.flatMap(({ id, subject, message }) =>
    checkText(message, 'prose', identity).remarks.map((remark) => ({
      ...remark,
      commit: id,
      subject: hideNumbers(hideSecrets(subject)),
    })),
  );
  const value: CommitWording = { commits: messages.length, remarks };
  store.putResults([{ key: keyOf(corpus, snapshot.root, identity), value }]);
}

/** What was found in those messages, or null for a corpus without any. */
export function messageRemarks(
  store: ContentStore,
  corpus: Corpus,
  root: string,
  identity: Identity,
): { commits: number; remarks: Remark[] } | null {
  const result = store.getResult(keyOf(corpus, root, identity)) as CommitWording | undefined;
  if (!result) return null;
  const seen = new Map<string, number>();
  const remarks = result.remarks.map((remark): Remark => {
    const { commit, subject, kind, term, quote, why, line } = remark;
    const content = `${commit}\0${kind}\0${term ?? ''}\0${quote}`;
    const occurrence = seen.get(content) ?? 0;
    seen.set(content, occurrence + 1);
    return {
      id: hash('sha256', `commit\0${content}\0${occurrence}`).slice(0, 16),
      kind,
      by: 'check',
      term,
      quote,
      why,
      line,
      audience: 'readers',
      where: { commit, subject },
      allowed: null,
    };
  });
  return { commits: result.commits, remarks };
}
