# Decision records

One file for each decision that would be costly to reverse. Copy the shape of an existing record: context,
decision, alternatives considered, consequences. To change a decision, add a new record and mark the old
one as superseded.

| Number | Decision |
| --- | --- |
| [0001](0001-toolchain-and-architecture.md) | Gezel's toolchain, DocBlocks' architecture |
| [0002](0002-content-store.md) | The content store is its own package on `node:sqlite` |
| [0003](0003-models-get-read-only-tools.md) | Models get only Linie's read-only tools |
| [0004](0004-ai-cannot-clear-findings.md) | AI cannot clear a deterministic finding |
| [0005](0005-no-executable-bit.md) | Tree hashes leave out the executable bit |
| [0006](0006-websites-get-only.md) | Websites: GET only, and hidden files only for the owner |
| [0007](0007-one-editor-through-squisq.md) | One editor, hosted by squisq, and inline styles for it |
| [0008](0008-help-and-security-reference-as-catalogs.md) | Help and security reference are catalogs, and the app can hold a newer one |
| [0009](0009-liniebench.md) | Liniebench: Linie owns the tasks, Gezel runs them |
| [0010](0010-research-turns-run-by-gezel.md) | Models look into a project in turns that Gezel runs, with Linie's tools. Proposed. |
| [0011](0011-investigations.md) | A person can investigate a project with a model, and attach files. Proposed. |
| [0012](0012-models-outside-this-computer.md) | Models outside this computer, chosen once and without keys in Linie |
| [0013](0013-dependencies-belong-to-a-project.md) | What a project depends on belongs to the project, and is read from npm |
| [0014](0014-liniebench-systems.md) | Liniebench: system cases, a funnel, and arms that are handed answers |
