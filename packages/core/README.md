# @bendyline/linie

The schemas and types that every part of [Linie](https://github.com/bendyline/linie) shares. Linie is a security scanner that runs on your own computer.

It has the shape of findings, scans, reports and settings as [zod](https://zod.dev) schemas, and the contract between the
app's window and the process behind it. It runs in Node.js and in browsers, and depends only on zod.

A schema checks data before you trust it:

```ts
import { type Finding, FindingSchema } from '@bendyline/linie';

// Throws when a field is missing, wrong or unknown.
const finding: Finding = FindingSchema.parse(JSON.parse(text));
```

This package exists for Linie's own command line and app. You can build on it, but its API can change with each 0.x
version. To scan something, install [`@bendyline/linie-cli`](https://www.npmjs.com/package/@bendyline/linie-cli).

[MIT](https://github.com/bendyline/linie/blob/main/LICENSE), with [notices for the work of others](https://github.com/bendyline/linie/blob/main/NOTICE.md).
