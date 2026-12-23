---
id: wording
title: Wording
summary: Text that others should not read, such as private details, swear words and leftovers of AI agents.
order: 26
aliases: [embarrassing, swear words, slurs, profanity, private, personal data, PII, customer data, email address, it's OK, leftover, agent]
---

The **Wording** tab lists text that you may not want others to see. None of it counts as a security problem, and it is not in
a [report](reports.md). Linie reads only your own files for it. It leaves out packages, third-party code, files made by tools and
what git keeps in `.git`.

## What it looks for

- **Private details:** a file that lists many people, card and account numbers, email addresses and phone numbers, your user
  name and home folder, and the names of internal servers. Linie leaves out made-up addresses such as `example.com`, and
  contacts in files meant for them, such as a license.
- **Security notes:** text such as "known insecure" or "disable the login check for now". It tells an attacker where to look.
- **Language:** swear words and slurs, chat that an AI agent left in a comment, and text that was to be replaced.
- **Pictures:** where a photo was taken and who made it, if its file says so. What a picture shows takes a model, see below.

**Content visibility** tells you where a text can be seen: in the software user interface, in the documentation, in the code or in
the tests. Commit messages count as documentation.

## It's OK

Many words are fine where they are. Three buttons say so, and you can take each one back:

- **It's OK** is about this text, wherever it is in the project. It still counts when you rename the file.
- **OK in this project** is about every text here with this word or address.
- **OK everywhere** is about every project. Use it for your own email address, for example.

Check **Reviewed and excluded items** to see the list, and choose **Show again** to undo one.

## Names only you know

Linie cannot know what your customers or unannounced products are called. List them in **Settings…** under **General**, one on
each line, and the next scan looks for them. The list stays on this computer.

## With a model

Turn on **Have the model read it too** in **Settings…**, and a scan with a model also reads the wording. It can notice what no
list of words can, such as a customer in a comment or a password in the middle of a sentence. It can also be wrong, so judge
for yourself. A likely password is under [Findings](findings.md), because it has to be changed where it is used.

If your model is not on this computer, Linie first hides the secrets, addresses, numbers and names that it knows, and does not
send a file that lists people. This is only about the wording. For the security review, such a model gets whole files with
only the secrets hidden. See [What Linie can access](../trust/access.md).

## Pictures

A screenshot can give away a list of customers, a password or your home folder. Turn on **Have the model look at pictures too** in
**Settings…**, and a scan with a model also looks at the PNG and JPEG files in your own folders. It takes one question for each
picture, and only a model on this computer that can see does it. What it says is listed here under **Pictures**, also when it
read a password there: check the picture yourself. This tab also says how many pictures the model looked at, and why not at the
others.

## Before others see it

A [branch, a pull request or work not committed yet](../checks/git.md) shows only the wording that the change adds. Linie also
checks the commit messages. The command `linie compare` can stop a push when there is something new. `linie compare --help`
shows how.

## What it misses

Linie knows English words only. In translations it looks for private details and nothing else. No check finds everything that is
private: Linie sees that something looks like an email address, but not that a name belongs to a customer.
