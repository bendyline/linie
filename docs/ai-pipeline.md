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
- A model may be asked a little differently where [Liniebench](liniebench.md#results) showed that it does better. Qwen 3.8 27B
  is told that the arguments of a library's functions can come from an attacker. It then found 12 of 55 real flaws instead of
  3, and left the safe files alone.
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
- Of a file that is too long for one question, the model gets the lines around the finding, in half of the room. The other half
  goes to the files around it.
- A file that imports another by the name of its package counts too, when that package is in the same project. Linie reads the
  names from each `package.json`, and looks for the source in `src`.

The last two came on 30 December 2026, after somebody had worked through 53 findings about squisq, of which 43 were wrong. Of the
51 that a model had made, 11 had never been looked at again, because their files were too long, and nobody was told. Linie had
also missed all of the 1,185 imports from one package to another. Now it asks about all 51, and finds 1,152 of the imports. That
did not add notes: Qwen 3.8 27B puts one on 2 of the 40 wrong findings about code, before and after. Most of the others depend on
a limit in a distant file, or on who writes the data, and the files around do not show it.

In [Liniebench](liniebench.md#results), with Qwen 4 35B, 22 of 48 wrong claims got a note, and 1 of 42 real flaws. Reviews of
those projects took about a sixth longer. `{"recheck": "off"}` in a `--strategy` file leaves the step out.

## Options that are off

All but the last came from the same 53 findings. Each is a setting for a `--strategy` file and an arm of Liniebench, and changes nothing until
it is set. [The results](liniebench.md#results) are not strong enough to turn one on for everybody. `answers` comes closest. `probes` found more
of the published flaws it was tuned on, and [hardly any more of the others](probes.md#what-a-model-makes-of-it).

| Setting | What it does |
| --- | --- |
| `{"severity": "by-reach"}` | Severity goes by who can cause the problem and what they gain |
| `{"overload": "by-size"}` | The second look at a claim about time, memory or a crash asks how large the input has to be, what refuses it, and who catches the error |
| `{"review": {"steering": "quoted"}}` | A model that says a file tries to influence its reviewer has to quote the text. The finding is at that line, and there is none if the text is not in the file |
| `{"longCallers": "where-used"}` | When every file that uses the one with a finding is too long to show, the look with the files around gets the lines around the use, from up to three of them |
| `{"answers": "similar"}` | The same look also gets what the user kept about similar findings, and the code that it points at |
| `{"review": {"probes": ["passwords"]}}` | After reading a file, the model is asked about one weakness at a time, and has to answer for each place where Linie sees that it can be ([probes](probes.md)) |

### Answers about similar findings

Often one fact settles many findings: a parser refuses input beyond a limit, or one place catches the errors of all plugins. Linie
asks about each finding by itself, and the file with that fact may be far away. Somebody who works through a
[work list](architecture.md#reports) finds it, and names it with file and line. With `{"answers": "similar"}`, the look with the
files around uses that:

- **Only answers that the user kept count**, and of those only *not a problem*, about another finding of the same kind.
- **An answer is a hint at where to look.** Linie finds the lines that it names, as `path:line`, and shows the code around up to four
  of them, in a quarter of the room. Lines that several answers name come first, and answers about files nearby weigh more. An
  answer that names no line of a file that is there is left out.
- **The answer itself is shown as data**, like the code, with at most three of them in one question. The model is told that it is
  about another claim and can be wrong.
- **What can come of it is a note, and nothing else.** The model still has to quote a line of code that is there. A wrong or hostile
  answer can at worst lead to a note that points at a line that prevents nothing.
- A new answer has the model look again at the findings it could help with, in the next scan with a model.

On squisq, 11 of 40 wrong findings got a note this way, where 2 had one before, and none of the 10 real ones did. On three small
projects made for this, one of three real flaws got a note too. So read the line that a note names before you set a finding aside.

## Reading the wording

With `reviewWording` on, a model also reads what people wrote, for [remarks](scan-pipeline.md#wording) that no list of words can
find: a customer in a comment, a flaw that someone described and left, an agent talking about its orders. It is off by default.

- **Another question, another role.** The model is told what to look for and that most files have none of it. The security
  questions are the same with and without it.
- **Of code, it gets only the lines with comments and texts.** Documents, web pages and data it gets whole. Short files share a
  question, up to ten of them. Of a long file it gets the start, the middle and the end, and the file counts as read in part.
- **A remark needs a quotation that is in the file**, like a concern. Others are counted as set aside.
- **A password or key needs a second question**: is it real, or an example? Then it is a finding, `ai/exposed-secret`, with the
  value masked.
- **The fixed checks give hints**: which lines they listed, and which have a word that is ordinary in most texts and hurtful in
  some. A hint names the line and never the word.
- **It answers without thinking first**, as there is little to work out.
- **For a model elsewhere**, Linie hides more than secrets. See the
  [security model](security-model.md#wording-and-private-details).

[Liniebench](liniebench.md#cases) has cases for it, which count for no score. On 21 December 2026, Qwen 3.8 27B answered all 24 cases
of `dev` well, after the questions had been tuned on them, and all 12 of `test`.

## Looking at pictures

With `reviewPictures` on, a model on this computer that can see looks at the pictures in the user's folders
([0020](decisions/0020-pictures-for-a-model.md)). It is off by default. Linie asks Gezel which models can see, and today Gezel's
list says that none can ([G-29](gezel-workstream.md)), so no picture is looked at until that is fixed.

- **One picture for each question**, redrawn by Linie as a PNG of at most 2 megapixels. PNG and JPEG files up to 8 MB and 20
  megapixels are redrawn, and icons are left out. The coverage says how many pictures were left out, and why.
- **The model says what it sees and copies the text that matters**, such as names, addresses and keys. Linie runs its fixed
  checks on that text, as a model that copies a line often does not notice what is in it.
- **All of it is a remark**, shown under Pictures. Nothing here can be compared with the file, so none of it is a finding.

On 21 December 2026, Qwen 3.8 27B on MLX looked at 14 pictures, asked by a test script that did not go by Gezel's list. It read all
six screenshots of Linie, and called folders of temporary files private, so the question now says that they are fine. Then it
got eight pictures with invented content. It found the list of customers, the password and the private chat in three of them, and
said nothing about the other five. That shows that it works, and is too little to say how well.

## The ladder

`linie assess <name>` looks at a project as a whole, in steps. Each one reads the results of earlier ones:

1. Architecture overview
2. Data flow and trust boundaries
3. Authentication and authorization review
4. Threat model
5. Investigation: read the files each threat is about, and look for proof. With [tools](#tools-for-models), the model looks
   around the project itself.
6. Second look: try to disprove each finding, as in file review
7. With tools only: a report in sections, whose cited lines Linie checks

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
| Then climb the whole ladder | 55 | 1,239 |

The score counts finding the flaw and leaving the fixed version alone. The model already finds nearly every one of these flaws
when it reads the files one at a time, so the ladder can only add false claims. With such a small number of projects, chance
could explain the difference ([Liniebench](liniebench.md#results)).

So an assessment runs only when you ask for it and is not part of any scan. What it adds is a description of the project and
a list of threats to think about.

Those projects were too small to say more. [Systemic analysis](systemic-analysis.md) has the plan to find out on larger ones,
and where flaws are lost on the way.

An assessment keeps the claims that a second look set aside, with why, as the review of a file does, and counts the tool calls
that Linie refused. It can also start from an overview, data flows, access or threats that it is handed, instead of asking a
model for them. So far only the benchmark hands any.

## Tools for models

Models have none by default. An investigation gets the files of one threat in the question itself, and that is safer and
easier to repeat than letting a model look around.

A strategy with `{"project": {"investigate": "tools"}}` lets the model look into each threat itself, in a turn that Gezel
runs ([0010](decisions/0010-research-turns-run-by-gezel.md)). Gezel runs the model's loop and calls back Linie's tools,
which read only Linie's store:

| Tool | Does |
| --- | --- |
| `list_files` | Lists files with their size, open findings and what a review noted. Filters by folder, a pattern such as `*.py`, tests or not, and what the code can do. |
| `grep` | Finds lines, as plain text or a regular expression, with lines around them. Forty at a time. |
| `read_lines` | Reads 150 numbered lines at a time |
| `file_info` | What is known of a file without reading it: its review, what it can do, what it imports and what imports it, its findings |
| `list_findings` | Open findings of the fixed checks and of reviews of single files, the most serious first |
| `search_reference`, `read_reference` | The [security reference](security-reference.md), when Linie has one |
| `note` | Keeps a note for the turns that follow |
| `log_issue` | Logs a problem, quoting the line where it goes wrong and the line where data from outside enters |
| `write_report` | Writes a section of the report, citing lines |
| `finish` | Ends the turn |

- **What a model logs counts only after a second look.** Linie finds both quotations in the files, takes at most five problems
  a turn, and asks about each in a fresh question that shows the code around its lines and nothing of the turn.
- **Each result fits the room Gezel leaves**, says how to get more, and counts the calls that are left. An error says what to
  call instead. A path such as `routes.js` that fits one file is taken; one that fits several is not.
- **Notes reach later turns**, and the report. The report turn sees the overview, each threat and what came of it, the
  confirmed findings and the serious findings of the fixed checks. It writes a summary, the architecture, the trust
  boundaries, the findings and next steps.
- **A turn is kept**, with each call it made. It is repeated without the model when every tool returns what it did before,
  so a change asks again only in the turns that read what changed.
- `toolCalls` sets the calls a turn may make, 32 by default. `tools` lists the optional tools to offer; `log_issue` and `finish`
  are always there. Without `write_report` there is no report.
- A turn needs an engine that runs Gezel's tool loop, as llama.cpp, MLX and Apple's model do.
- The app and Liniebench give the engine the security reference. The CLI does not yet, so there the model cannot search it.

Liniebench has not yet shown whether tools help ([arms](liniebench.md#strategies-and-arms)).

## Investigations

A person can ask a model about a project, in the Investigate tab or with `linie investigate`, and attach files such as logs
([0011](decisions/0011-investigations.md)). Each message is one turn with the [tools above](#tools-for-models), which
Gezel runs; the engine keeps the conversation and sends its history with the next turn.

- **Attached files are a second set of files.** `list_files`, `grep`, `read_lines` and `file_info` take `in: "attached"`.
  Text files are attached as they are; zip, gzip, tar and zstd archives are opened in memory, with the guards of the
  [scan pipeline](scan-pipeline.md). At most 20 picks, 50 MB a file and 200 MB together; whatever is refused is listed
  with the reason.
- **There is no `finish`.** The model's text is the answer. It may make 30 tool calls a turn. Gezel leaves out a tool
  call a model writes as text, and sends what the model thinks apart. Linie keeps each turn's thoughts, words and calls
  in the order they came, with at most 100,000 characters of thoughts a turn, and the tab shows them in that order.
- **Each turn's question carries facts, fenced as data:** the project, the latest assessment's overview, the attached
  files and what Linie noticed in them, the notes so far, the files that changed since the last answer, and the finding
  or file the conversation started from.
- **`list_findings` shows every open finding**, also what assessments found, since a person asks about those.
- **Issues pass the second look** of an assessment. One that holds is added to the findings under `ai-investigation`,
  kept by the content of its file. One already among the findings is shown as known.
- **`write_report` writes a remediation report** in seven sections: in short, what happened, why it could happen, what it
  affects, what to change, how to check the fix, and what is still open. A section written again replaces the earlier one.
  Cited lines may be in the project or in an attached file, and Linie drops those it cannot find. The report saves as
  Markdown, HTML, PDF, Word or JSON.
- **The trace** shows each call with its arguments, the size of its result and whether Gezel cut it, how Gezel listed the
  tools, how much history it kept, trimmed or condensed, and the tokens used. It saves as JSON.
- While a turn runs, reviews in the background ask the model nothing new. A model that cannot run tool turns is refused, and so is
  one that is not on this computer.

## Evidence

Linie checks every quotation against the file before accepting a finding. See
[0004](decisions/0004-ai-cannot-clear-findings.md).

## Not built yet

- Search by meaning, with embeddings kept for each piece of text.
- Security knowledge (CWE, OWASP) for models in the CLI, from the [security reference](security-reference.md) that people
  already have. The app and Liniebench give it to models.

## Which models

Models on this computer, unless the user chooses one elsewhere for every project
([0012](decisions/0012-models-outside-this-computer.md)). So far that can be a model of Claude Code or Codex, if the user is signed
in to it. Such a model answers questions, and gets no turns with tools. Known secrets are hidden from it, and it never
replaces a local model that failed, nor the other way round.

Every model may think before it answers, as much as Gezel's catalog has it do, or as the command line does by itself. That takes
several times as long. Asked to answer at once, Qwen 3.8 27B said of half of some plainly flawed files that nothing was wrong
([Liniebench](liniebench.md#results)). The limit for the length of an answer does not reach a command line.

`linie init` gets a computer ready: Gezel's inference engine for it, the model Gezel recommends there or the one given
with `--model`, and a test question. Gezel's private host downloads both into the `gezel` folder of Linie's data
directory and checks the engine before it runs, so Gezel itself need not be installed. Linie notes the download in its
network log. A model becomes the chosen one only once it has answered.
