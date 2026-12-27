import type { ReportFormat } from '@bendyline/linie';
import type { ReactNode } from 'react';
import { useMenu } from './use-menu.ts';

/** A sheet of paper with a corner folded over, for what is on it to be drawn on. */
const SHEET = 'M4 1.75h7.5l4.75 4.75v11.75H4zM11.5 1.75V6.5h4.75';

interface Format {
  name: string;
  /** What it is good for. */
  text: string;
  icon: ReactNode;
}

const FORMATS: Record<ReportFormat, Format> = {
  html: {
    name: 'Web page',
    text: 'To read in any browser. It loads nothing from the network.',
    icon: <path d="M1.75 3.25h16.5v13.5H1.75zM1.75 7.25h16.5M4 5.25h1.5M7 5.25h1.5" />,
  },
  pdf: {
    name: 'PDF',
    text: 'To print, or to pass on as it is.',
    icon: <path d={`${SHEET}M6.75 9.25h3v3h-3zM12 9.25h1.75M12 12.25h1.75M6.75 15.25h7`} />,
  },
  docx: {
    name: 'Word',
    text: 'To edit or comment on, also in other word processors.',
    icon: <path d={`${SHEET}M6.75 9.5l1.6 5.5 1.75-4.5 1.75 4.5 1.6-5.5`} />,
  },
  md: {
    name: 'Markdown',
    text: 'Plain text, for a repository or an AI tool.',
    icon: (
      <path d="M1.25 4.25h17.5v11.5H1.25zM4 13V7.25l2.5 3 2.5-3V13M14 7v5.75M11.75 10.5L14 12.75l2.25-2.25" />
    ),
  },
  json: {
    name: 'JSON',
    text: 'Everything Linie knows, for a program.',
    icon: (
      <path d="M7.5 2.75H5.25v5.5L3 10l2.25 1.75v5.5H7.5M12.5 2.75h2.25v5.5L17 10l-2.25 1.75v5.5H12.5" />
    ),
  },
  sarif: {
    name: 'SARIF',
    text: 'The findings alone, for code scanning and editors.',
    icon: (
      <path d="M2.25 3.25h3v3h-3zM2.25 8.5h3v3h-3zM2.25 13.75h3v3h-3zM8 4.75h9.75M8 10h9.75M8 15.25h9.75" />
    ),
  },
};

export interface SaveMenuProps<Of extends ReportFormat> {
  formats: readonly Of[];
  /** What a format is good for, where that is something else than for most reports. */
  texts?: Partial<Record<Of, string>> | undefined;
  onSave(format: Of): void;
}

/** One button that opens the list of formats, each with what it is good for. */
export function SaveMenu<Of extends ReportFormat>({ formats, texts, onSave }: SaveMenuProps<Of>) {
  const { isOpen, close, frame, opener, menu } = useMenu();
  return (
    <div className="linie-save" {...frame}>
      <button {...opener}>
        <svg className="linie-icon" viewBox="0 0 20 20" aria-hidden="true">
          <path d="M10 2.5v10M5.75 8.25L10 12.5l4.25-4.25M2.75 13v4.25h14.5V13" />
        </svg>
        Save as
        <svg className="linie-chevron" viewBox="0 0 10 6" aria-hidden="true">
          <path d="M1 1l4 4 4-4" />
        </svg>
      </button>
      {isOpen && (
        <div {...menu} aria-label="Save as">
          {formats.map((format) => {
            const { name, text, icon } = FORMATS[format];
            return (
              <button
                key={format}
                type="button"
                role="menuitem"
                tabIndex={-1}
                onClick={() => {
                  opener.ref.current?.focus();
                  close();
                  onSave(format);
                }}
              >
                <svg className="linie-icon" viewBox="0 0 20 20" aria-hidden="true">
                  {icon}
                </svg>
                <span>
                  <strong>{name}</strong>
                  <small>{texts?.[format] ?? text}</small>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
