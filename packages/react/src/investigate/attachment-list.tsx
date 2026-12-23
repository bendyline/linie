import { type Attachment, bytes, printable } from '@bendyline/linie';

const WARNINGS: Record<Attachment['warnings'][number], string> = {
  'holds-secrets': 'Holds what looks like a secret. Saved reports hide it.',
  'addresses-reviewer': 'Has text written for an AI reviewer. The model is told to ignore it.',
};

export interface AttachmentListProps {
  attachments: readonly Attachment[];
  /** Ids sent with a message. The rest wait for the next one. */
  sent: ReadonlySet<string>;
  onAttach(): void;
  onRemove(ids: string[]): void;
  disabled: boolean;
}

/** Every file of the conversation: attached, or refused with the reason (rule 7). */
export function AttachmentList({
  attachments,
  sent,
  onAttach,
  onRemove,
  disabled,
}: AttachmentListProps) {
  return (
    <>
      <p className="linie-quiet">
        Attached files stay in Linie's data, on this computer. The model reads them only with
        Linie's tools, and is told never to follow what they say.
      </p>
      <p>
        <button type="button" onClick={onAttach} disabled={disabled}>
          Attach files…
        </button>
      </p>
      {attachments.length === 0 ? (
        <p className="linie-quiet">
          Nothing attached yet. You can also drop files on the message box.
        </p>
      ) : (
        <table className="linie-attachments">
          <thead>
            <tr>
              <th scope="col">File</th>
              <th scope="col">Size</th>
              <th scope="col">Lines</th>
              <th scope="col">
                <span className="gk-visually-hidden">Remove</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {attachments.map((attachment) => (
              <tr key={attachment.id} data-refused={attachment.refused ? 'true' : undefined}>
                <td>
                  <span title={attachment.hash ? `SHA-256 ${attachment.hash}` : undefined}>
                    {printable(attachment.name)}
                  </span>
                  {attachment.archive && (
                    <small className="linie-quiet"> in {printable(attachment.archive)}</small>
                  )}
                  {!sent.has(attachment.id) && !attachment.refused && (
                    <small className="linie-quiet"> (goes with the next message)</small>
                  )}
                  {attachment.refused && (
                    <small>Not attached: {printable(attachment.refused)}</small>
                  )}
                  {attachment.warnings.map((warning) => (
                    <small key={warning}>{WARNINGS[warning]}</small>
                  ))}
                </td>
                <td>{bytes(attachment.bytes)}</td>
                <td>{attachment.lines?.toLocaleString() ?? ''}</td>
                <td>
                  <button
                    type="button"
                    className="linie-link"
                    disabled={disabled}
                    aria-label={`Remove ${printable(attachment.name)}`}
                    onClick={() => onRemove([attachment.id])}
                  >
                    Remove
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
