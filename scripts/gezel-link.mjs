import { runSiblingLink } from './lib/sibling-link.mjs';

runSiblingLink('gezel', {
  '@bendyline/gezel': 'core',
  '@bendyline/gezel-app-kit': 'app-kit',
  '@bendyline/gezel-app-sdk': 'app-sdk',
  '@bendyline/gezel-catalog': 'catalog',
  '@bendyline/gezel-client': 'client',
  '@bendyline/gezel-inference': 'inference',
  '@bendyline/gezel-knowledge': 'knowledge',
  '@bendyline/gezel-retrieval': 'retrieval',
});
