---
id: choose-a-model
title: Choosing a model
summary: Choose a model in the settings, under AI. Most run on this computer.
order: 41
aliases: [download, Gezel, LLM, cloud, Claude Code, Codex]
---

Linie uses no model until you choose one. Open **Settings…** and then **AI**.

- The list has the models that you can use now. Choose **Use** for the one that should read your files.
- **Add model…** shows those you can download. Larger ones find more, and take longer. Models come through Gezel, which Linie
  brings along. A download can be many gigabytes, and goes on when you close the settings. The first model you add is used at
  once.
- Many models come in several versions. A smaller one, such as Q4, needs less memory than Q8 and answers a little less well.
  Some also run on another engine. Without a preference, take the version that is already selected.
- A model need not be in the list. Under **Hugging Face**, enter its link or name; under **File**, choose GGUF files that you
  have. Gezel checks first whether such a model can run here. Nobody has tried how well it reviews code.
- **Cancel** stops a download and keeps what is here, so **Resume** continues later. **Remove** frees the space. The model in
  use cannot be removed.
- Models that you already have in Gezel are ready to use. They say **Shared with Gezel**, and are removed there.
- **Connect to Gezel** adds the models that Gezel reaches with your keys, such as those of OpenAI and Anthropic.
  Read [what that means](connect-to-gezel.md).

The models that you download run here, so neither your files nor the questions about them leave this computer. Read
[how far to trust](../results/ai-findings.md) what they find.

## Use Claude Code or Codex

If you are signed in to one of these on this computer, its models can read your files too. Under **Add model…**, open
**Command lines**. Linie looks whether you have them, checks that their models get no tools, and asks a model one short question
before it adds it.

Such a model does not run here. When you choose **Use**, Linie asks you first, because from then on:

- The content of the files it reads is sent to the company: to Anthropic for Claude Code, to OpenAI for Codex. That holds for
  every project, so think of code that is not yours to share.
- It counts towards your plan there, or costs money.
- Linie hides the passwords and keys that its fixed checks know. It can miss others.
- The title bar says where files go. Select it to change the model.
- The model works only when you ask. You can change that under **When may it work?**

Linie never sees your sign-in. It works with the command line that you installed, and only while you are signed in there.
