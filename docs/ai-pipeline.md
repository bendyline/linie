# AI pipeline

How Linie uses models. [Liniebench](liniebench.md) decides what stays.

## File review

The model gets one file with line numbers, and the places where the fixed checks found something. It has no tools. It
must answer in a fixed JSON shape: what the file does, where outside data enters, whether any text tries to influence the
reviewer, and its concerns, each quoting the code.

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
- An answer that runs out of room is asked for once more, with a request to be short. Models sometimes repeat themselves until
  the room is gone.
- When the engine crashes, as it can when memory runs out, the question is asked once more. Gezel starts the engine again.
- Up to three questions are open at once, each with room for 32,000 tokens. On a computer with enough memory they are answered
  side by side. A mixture-of-experts model gains much from that, a dense one little.
- Long files are split into overlapping parts. Minified and very long files are skipped, and counted.
- An answer is stored by file content, question and model. Changing the question or the model asks again.
- Files are read in order of [priority](scan-pipeline.md#priority). A scan can stop at any file and continue later.

## Looking again with the files around

A model that sees one file reports what it cannot see another file prevent: a worker that fetches any address it is given,
where the page that stores the address has checked it. After a scan with a model, Linie can show each such finding again, now
with the files that this one imports, the files that import it, and others near it. The model then says whether something
there prevents the attack, and quotes the line. The finding gets a note with that line:

```
HIGH  Fetches any address
  shop/worker.py:14
  response = requests.get(address)
  Perhaps prevented by shop/web.py:19
    if parts.netloc not in HOSTS:
```

- **The finding stays**, below others that are as serious. The model is sometimes wrong, and a project can hold code that only
  looks like a check. So a person decides, with the one line to look at.
- Linie looks the line up. If it is not in the files shown, is the line of the claim itself or is a comment, there is no note.
- Only a model's own findings can have one, never those of the built-in checks
  ([0004](decisions/0004-ai-cannot-clear-findings.md)).
- The note goes when either of the two files changes, until a model has looked again.

In [Liniebench](liniebench.md#results), with Qwen 4 35B, 22 of 48 wrong claims got a note, and 1 of 44 real flaws. Reviews of
those projects took about a sixth longer. `{"recheck": "off"}` in a `--strategy` file leaves the step out.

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

Not at finding flaws. On 24 projects with a flaw that spans files, with Qwen 4 35B on 19 December 2026:

| | Score | Questions |
| --- | --- | --- |
| Review each file | 61 | 727 |
| Then climb the whole ladder | 52 | 1,239 |

The score counts finding the flaw and leaving the fixed version alone. The model already finds nearly every one of these flaws
when it reads the files one at a time, so the ladder can only add false claims. With such a small number of projects, chance
could explain the difference ([Liniebench](liniebench.md#results)).

So an assessment runs only when you ask for it and is not part of any scan. What it adds is a description of the project and
a list of threats to think about.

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
