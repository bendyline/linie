# @bendyline/linie-store

The content store of [Linie](https://github.com/bendyline/linie), a security scanner that runs on your own computer.

It remembers folders as snapshots of files and trees, so that a scan reads only what changed, and keeps the results of each
check. It uses the SQLite that comes with Node.js 24. [How it works](https://github.com/bendyline/linie/blob/main/docs/content-store.md).

This package exists for Linie's own command line and app. You can build on it, but its API can change with each 0.x
version. To scan something, install [`@bendyline/linie-cli`](https://www.npmjs.com/package/@bendyline/linie-cli).

[MIT](https://github.com/bendyline/linie/blob/main/LICENSE), with [notices for the work of others](https://github.com/bendyline/linie/blob/main/NOTICE.md).
