/**
 * Identifies the wording check, so that results from other versions of it are never reused.
 * `version.test.ts` fails with the new value when it changes. The security checks have a version
 * of their own, so a new word never makes them run again.
 */
export const WORDING_VERSION = '66c80e82bdbf';
