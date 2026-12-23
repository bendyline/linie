# @bendyline/linie-engine

The scan engine of [Linie](https://github.com/bendyline/linie), a security scanner that runs on your own computer.

It reads folders, packages, release files and websites, runs the checks, asks models for reviews, and writes reports. It has no
user interface. It needs Node.js 24. [How a scan works](https://github.com/bendyline/linie/blob/main/docs/scan-pipeline.md), and the
[rules it keeps](https://github.com/bendyline/linie/blob/main/docs/security-model.md).

This package exists for Linie's own command line and app. You can build on it, but its API can change with each 0.x
version. To scan something, install [`@bendyline/linie-cli`](https://www.npmjs.com/package/@bendyline/linie-cli).

[MIT](https://github.com/bendyline/linie/blob/main/LICENSE), with [notices for the work of others](https://github.com/bendyline/linie/blob/main/NOTICE.md).
