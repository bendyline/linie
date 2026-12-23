---
id: when-models-work
title: When a model works
summary: Only when you ask, overnight, or always.
order: 42
aliases: [overnight, battery, schedule]
---

Reading files with a model keeps a computer busy. So you decide in **Settings…**, under **AI**:

- **Only when I ask:** after **Scan** or **Assess as a whole**.
- **Overnight:** between 22:00 and 6:00, on mains power.
- **Whenever Linie is open:** also by day, on mains power.

Linie has to be open for this. When it works by itself, it takes turns between projects, and continues where it stopped. The
[dependencies](../checks/npm-packages.md) that you had it check come last, when no project has files left.

## See what it does

**AI** at the top of the window shows how much memory the models hold. Select it to see which models are in memory, how
many questions each works on at once, and when an idle one leaves memory. It is there once you have
[chosen a model](choose-a-model.md) that runs on this computer. For one that does not, the title bar says where your files go.
A model that only [Gezel](connect-to-gezel.md) has works only while Gezel is open, also overnight.
