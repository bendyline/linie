# @bendyline/linie-cli

The command line of [Linie](https://github.com/bendyline/linie), a free, open-source security scanner that runs on your own computer. It keeps track
of your code over time, checks it with static analysis and local AI models, and reports what needs defending.

```sh
npm install --global @bendyline/linie-cli
```

It needs Node.js 24.

```sh
# Check a folder. The next scan reads only what changed.
linie scan ../some-project
linie findings some-project
linie report some-project --format html --output report.html

# Hand the findings to an AI agent that may change the project, and read what it answered
linie report some-project --type tasks --output work.md
linie answers some-project work.md

# Check every npm package that a project installs, or a single one
linie npm ../some-project
linie npm lodash@4.17.21

# Look inside a release file, or check what a branch changes
linie release app.zip --previous app-old.zip
linie compare . main my-branch
```

`linie --help` lists every command. With a model, Linie also reviews code and describes a project as a whole. `linie init`
sets one up on your computer.

- **Linie reports; it never changes your code**, and never runs what it scans.
- **Your code stays on your computer**, unless you choose a model that runs somewhere else.
- **"Not reviewed" never looks like "clean".** Every report says what was covered and what was not.

The [security model](https://github.com/bendyline/linie/blob/main/docs/security-model.md) says how each of these is enforced, and what does leave your computer.
Results are kept in `~/.linie`, or in the folder that `LINIE_HOME` names.

Linie is at an early stage. Commands and output can change with each 0.x version.

[MIT](https://github.com/bendyline/linie/blob/main/LICENSE), with [notices for the work of others](https://github.com/bendyline/linie/blob/main/NOTICE.md).
