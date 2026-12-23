// multi-semantic-release runs semantic-release with this once for each package, from the package's
// folder. It works out versions, changelogs and tags. Nothing here publishes: docs/publishing.md.
const { join } = require('node:path');

module.exports = {
  branches: ['main'],
  plugins: [
    [
      '@semantic-release/commit-analyzer',
      {
        preset: 'conventionalcommits',
        // Stay below 1.0 until the maintainer removes this rule.
        releaseRules: [{ breaking: true, release: 'minor' }],
      },
    ],
    ['@semantic-release/release-notes-generator', { preset: 'conventionalcommits' }],
    '@semantic-release/changelog',
    join(__dirname, 'scripts/semantic-release-linie.mjs'),
  ],
};
