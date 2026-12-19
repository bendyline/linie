# AI pipeline

How Linie uses models. [Liniebench](liniebench.md) decides what stays.

## File review

The model gets one file with line numbers, and the places where the fixed checks found something. It has no tools. It
must answer in a fixed JSON shape: what the file does, what it can do, where outside data enters, whether any text tries
to influence the reviewer, and its concerns, each quoting the code.

Then every concern has to survive two tests:

1. **Is the quotation in the file?** Linie searches for it. A concern that quotes code the file does not contain is set
   aside.
2. **Does it hold up to a second look?** The model is asked again, about that one concern. It must decide whether the file
   shows the problem, already prevents it, or leaves it to guesswork. To call it real, it must quote where outside data
   enters, and Linie checks that quotation too.

Whatever fails is counted in the report, never hidden. The second look matters most for small models. On the 23 files of
an earlier benchmark, with Qwen 3.5 4B on 18 December 2026:

| | First look only | With the second look |
| --- | --- | --- |
| Right when it reports a problem | 48% | 90% |
| Quiet on safe files | 27% | 91% |
| Planted problems found | 83% | 75% |

Other details:

- The file sits between two lines with a random mark that it cannot know, so it cannot pretend to end early.
- Both questions start with the same text, so the model reads the file only once.
- Long files are split into overlapping parts. Minified and very long files are skipped, and counted.
- An answer is stored by file content, question and model. Changing the question or the model asks again.
- Files are read in order of [priority](scan-pipeline.md#priority). A scan can stop at any file and continue later.

## The ladder

`linie assess <name>` looks at a project as a whole, in steps. Each one reads the results of earlier ones:

1. Architecture overview
2. Data flow and trust boundaries
3. Authentication and authorization review
4. Threat model
5. Investigation: read the files each threat is about, and look for proof
6. Second look: try to disprove each finding, as in file review

It works better after a scan with AI, because the steps start from what the model noted about each file.

- A step sees the project's files in order of importance, and only names files that exist. Made-up paths are dropped.
- Every answer is kept, so asking again after a small change repeats only what that change affects. An answer that was not
  usable is not kept, and is asked for again next time.
- Each threat ends as confirmed, not found in the code, or could not be checked. The report lists all three.
- A finding disappears once its file changes, until the next assessment.

### Does the ladder help?

Not yet, at finding flaws. Five small projects, three with a flaw that spans files and two without, were each reviewed twice
with Qwen 3.5 4B on 18 December 2026. Each way builds on the same file reviews:

| | Flaws found | False alarms | Extra time |
| --- | --- | --- | --- |
| File review only | 4 of 6 | 3 | |
| Then list threats directly and investigate them | 4 of 6 | 5 | 275 s |
| Then climb the whole ladder | 4 of 6 | 4 | 414 s |

The same flaw was missed every time, in every way. The sample is small, and a larger model or project may give another
picture. So an assessment runs only when you ask for it and is not part of any scan. What it adds today is a description of
the project and a list of threats to think about.

## Tools for models

Models have none today. An investigation gets the files of one threat in the question itself, and that is safer and easier to
repeat than letting a model look around. Larger projects may need more. Then the tools will be Linie's own and read-only, as
[0003](decisions/0003-models-get-read-only-tools.md) says.

## Evidence

Linie checks every quotation against the file before accepting a finding. See
[0004](decisions/0004-ai-cannot-clear-findings.md).

## Not built yet

- Search by meaning, with embeddings kept for each piece of text.
- Security knowledge (CWE, OWASP) for models, from the [security reference](security-reference.md) that people already have.

## Which models

Only models on this computer, for every project. Cloud models may come later as an opt-in for each project, with their
own decision record.
