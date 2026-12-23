# @bendyline/linie-react

The screens of [Linie](https://github.com/bendyline/linie), a security scanner that runs on your own computer, as React components.

```tsx
import { LinieApp } from '@bendyline/linie-react';
import '@bendyline/linie-react/styles.css';
```

`LinieApp` is the whole window. It holds no data of its own: everything comes from the `host` you give it, which implements
`LinieHost` from `@bendyline/linie`. It needs React 18 and a bundler.

This package exists for Linie's own command line and app. You can build on it, but its API can change with each 0.x
version. To scan something, install [`@bendyline/linie-cli`](https://www.npmjs.com/package/@bendyline/linie-cli).

[MIT](https://github.com/bendyline/linie/blob/main/LICENSE), with [notices for the work of others](https://github.com/bendyline/linie/blob/main/NOTICE.md).
