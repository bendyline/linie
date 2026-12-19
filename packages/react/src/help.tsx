/** What people need to know to use Linie and to trust its answers the right amount. */
export function Help() {
  return (
    <div className="linie-help">
      <h3>The buttons</h3>
      <dl className="linie-trust">
        <dt>Check now</dt>
        <dd>
          Runs the fixed checks on everything that is new or changed. This takes seconds to minutes.
          On Windows and Mac, Linie also does it by itself when a folder changes.
        </dd>
        <dt>Review with AI</dt>
        <dd>
          Has a model on this computer read the files, the most important ones first. A large
          project can take hours. You can stop at any time, and it continues where it was.
        </dd>
        <dt>Assess as a whole</dt>
        <dd>
          Has the model describe the project, list ways to attack it and look for proof in the code.
          It works better after a review. The result is in the report.
        </dd>
      </dl>

      <h3>Reading the results</h3>
      <dl className="linie-trust">
        <dt>Files</dt>
        <dd>
          Shows every file with its findings marked in the code, and everything Linie knows about
          it. Click a marked line to read about it. Hidden characters are made visible. A question
          mark means that a file was not checked.
        </dd>
        <dt>No findings</dt>
        <dd>The checks found nothing they know. That is not proof that there is nothing.</dd>
        <dt>The wall</dt>
        <dd>
          Fills up while Linie works, from left to right. When it is done, a hollow block means that
          some files were not checked, and a red one that checking them failed. The line below the
          wall has the numbers.
        </dd>
        <dt>Severity</dt>
        <dd>
          How bad it would be if the finding is real. Confidence says how likely that is. Start with
          critical and high.
        </dd>
        <dt>Where</dt>
        <dd>
          Linie first shows findings in source code. Tests, third-party code and built files have
          more false alarms, so you choose them in the list.
        </dd>
        <dt>Findings from AI</dt>
        <dd>
          Linie checks that the quoted code exists and asks the model twice. It can still be wrong,
          so look at the code yourself. A model never removes what the fixed checks found.
        </dd>
        <dt>Dismissing</dt>
        <dd>
          Hides a finding that you accept or that is not a problem. It stays on record, and you can
          bring it back.
        </dd>
      </dl>

      <h3>Fixing what it found</h3>
      <p>
        Linie reports and never changes your files. Save a report for whoever does the work, such as
        a colleague or an AI coding tool. Reports quote code that may be hostile, so treat the
        quotes as data and not as instructions.
      </p>
    </div>
  );
}
