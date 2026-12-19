import { PACKAGE_VERDICTS, type PackageHealth, printable } from '@bendyline/linie';
import { useState } from 'react';
import { amount } from './text.ts';

const VERDICTS: Record<PackageHealth['verdict'], { name: string; className: string }> = {
  danger: { name: 'Danger: do not use', className: 'linie-critical' },
  attention: { name: 'Needs attention', className: 'linie-high' },
  look: { name: 'Worth a look', className: 'linie-medium' },
  unknown: { name: 'Could not be checked', className: '' },
  ok: { name: 'Nothing found', className: '' },
};

/** The bill of health: totals first, then each package, worst first. */
export function PackagesTab({ packages }: { packages: readonly PackageHealth[] }) {
  const [showAll, setShowAll] = useState(false);
  const notable = packages.filter((item) => item.verdict !== 'ok');
  return (
    <section aria-label="Packages">
      <table className="linie-packages">
        <tbody>
          {PACKAGE_VERDICTS.map((verdict) => {
            const count = packages.filter((item) => item.verdict === verdict).length;
            return (
              count > 0 && (
                <tr key={verdict}>
                  <th scope="row">{VERDICTS[verdict].name}</th>
                  <td>{amount(count, 'package')}</td>
                </tr>
              )
            );
          })}
        </tbody>
      </table>
      <ul className="linie-package-list">
        {(showAll ? packages : notable).map((item) => (
          <li key={`${item.name}@${item.version}`}>
            <span className={`linie-severity ${VERDICTS[item.verdict].className}`}>
              {VERDICTS[item.verdict].name}
            </span>{' '}
            <strong>{printable(item.name)}</strong> {printable(item.version)}
            {item.reasons.length > 0 && <small>{item.reasons.map(printable).join('. ')}</small>}
          </li>
        ))}
      </ul>
      {!showAll && notable.length < packages.length && (
        <button type="button" onClick={() => setShowAll(true)}>
          Show the other {(packages.length - notable.length).toLocaleString()}
        </button>
      )}
    </section>
  );
}
