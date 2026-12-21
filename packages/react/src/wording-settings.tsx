import type { Settings } from '@bendyline/linie';
import { useEffect, useId, useRef, useState } from 'react';

export interface WordingSettingsProps {
  settings: Settings;
  onChange(changes: Partial<Settings>): Promise<void>;
}

/** Whether Linie checks wording, and the names that only the user can know. */
export function WordingSettings({ settings, onChange }: WordingSettingsProps) {
  const id = useId();
  const [text, setText] = useState(settings.privateNames.join('\n'));
  const save = () => {
    const privateNames = namesIn(text);
    setText(privateNames.join('\n'));
    if (privateNames.join('\n') !== settings.privateNames.join('\n')) {
      void onChange({ privateNames });
    }
  };
  // Escape closes the dialog while the text box still has the focus.
  const latest = useRef(save);
  latest.current = save;
  useEffect(() => () => latest.current(), []);
  return (
    <>
      <h3>Wording</h3>
      <label className="linie-setting">
        <input
          type="checkbox"
          checked={settings.checkWording}
          onChange={(event) => onChange({ checkWording: event.target.checked })}
        />
        <span>
          Look for wording that others should not read
          <small>
            Private details, notes that something is not secure, swear words, and what AI agents
            leave behind. Only in your own files, and never counted as a security problem.
          </small>
        </span>
      </label>
      <label className="linie-setting">
        <input
          type="checkbox"
          checked={settings.reviewWording}
          disabled={!settings.checkWording}
          onChange={(event) => onChange({ reviewWording: event.target.checked })}
        />
        <span>
          Have the model read it too
          <small>
            Finds what no list of words can, such as a customer in a comment or a password in a
            sentence. Scans with AI take longer. A model on another computer gets the text without
            the secrets, addresses and names that Linie knows.
          </small>
        </span>
      </label>
      <label className="linie-setting">
        <input
          type="checkbox"
          checked={settings.reviewPictures}
          disabled={!settings.checkWording}
          onChange={(event) => onChange({ reviewPictures: event.target.checked })}
        />
        <span>
          Have the model look at pictures too
          <small>
            Finds what a screenshot gives away, such as a list of customers or a password. Only
            pictures in your own folders, and only with a model on this computer that can see.
            {settings.elsewhere &&
              ' The one you use now is not on this computer, so it gets no pictures.'}
          </small>
        </span>
      </label>
      <div className="linie-names">
        <label htmlFor={id}>Names to look for, one on each line</label>
        <textarea
          id={id}
          rows={4}
          value={text}
          disabled={!settings.checkWording}
          placeholder="Customers, code names, people"
          spellCheck={false}
          onChange={(event) => setText(event.target.value)}
          onBlur={save}
        />
        <small>
          The list stays on this computer, and no model or report gets it. The next scan looks for
          these names.
        </small>
      </div>
    </>
  );
}

/** The names as the settings accept them. */
export function namesIn(text: string): string[] {
  const names = text
    .split('\n')
    .map((line) => line.trim().slice(0, 200))
    .filter((line) => line.length > 1);
  return [...new Set(names)].slice(0, 200);
}
