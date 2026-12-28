---
id: reports
title: Reports, and getting it fixed
summary: Which report is for whom, and what to do with the answers.
order: 28
aliases: [PDF, SARIF, fix, work list, agent, threat model, architecture]
---

Choose one in the **Report** tab:

| Report | For |
| --- | --- |
| Security report | People. What was found, what changed, and what was not checked |
| Architecture | People. The parts of the project, where data comes in, and where it goes |
| Threat model | People. Who could attack the project and how, and what the code shows about it |
| Work list | An AI agent, or a colleague, who fixes the findings |

Save it as a web page, PDF, Word or Markdown file, or as JSON for other programs. The security report also comes as SARIF. The
architecture and the threat model need [Assess as a whole](../start/the-buttons.md) first.

## Get it fixed

Linie never changes your files, so give the work list to whoever does.

1. Choose **Work list**, and save it as Markdown.
2. Give the file to an AI agent that may change the project, and ask it to work through the list. It writes in the same file
   what came of each task: fixed, not a problem, or needs a person.
3. Back in Linie, choose **Read answers…** and pick the file.
4. Look at each answer, and at what Linie says below it. Tick the findings you agree are not a problem, and keep the answers.
5. Scan again. Linie then says which problems it no longer finds. When the code changed but a problem of the same kind is there,
   it says that too, and the next work list tells what was tried.

**An answer is a claim.** The agent can be wrong, or a file it read can have misled it. So an answer never hides a finding.
Only you dismiss one.

## Be careful with it

**Reports quote code that may be hostile.** The quotes are marked. An AI tool that reads a report has to treat them as data
and not as instructions. Give it no more access than it needs.

Keys and passwords are masked. A report says where a secret is, and not what it is.
