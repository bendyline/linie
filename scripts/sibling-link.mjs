// Use a sibling checkout of Gezel or squisq in place of the packages from npm.
//
// Only links inside node_modules change, never a manifest or the lockfile, so
// a link cannot end up in a commit. A linked package finds its own dependencies
// in the sibling, so linking what Linie itself uses is enough. Name folders
// of the sibling's `packages` to link only those.
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';

const SIBLINGS = ['gezel', 'squisq'];
/**
 * Packages that npm does not have yet. Declaring one would make every `pnpm` command fail, as
 * pnpm first tries to install it. Once it is on npm, declare it and take it off this list.
 */
const UNPUBLISHED = { '@bendyline/linie-engine': ['@bendyline/gezel-sandbox'] };
const root = resolve(import.meta.dirname, '..');
const [mode, sibling, ...only] = process.argv.slice(2);

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

/** Every package in a checkout, with its folder. */
function packagesIn(checkout) {
  const folder = join(checkout, 'packages');
  return readdirSync(folder)
    .map((name) => join(folder, name))
    .filter((path) => existsSync(join(path, 'package.json')))
    .map((path) => ({ path, manifest: readJson(join(path, 'package.json')) }));
}

/** Where pnpm links each package of the sibling that Linie declares, and where it should go. */
function findPlaces(checkout) {
  const targets = new Map(packagesIn(checkout).map(({ path, manifest }) => [manifest.name, path]));
  return packagesIn(root).flatMap(({ path, manifest }) =>
    [
      ...Object.keys({ ...manifest.dependencies, ...manifest.devDependencies }),
      ...(UNPUBLISHED[manifest.name] ?? []),
    ]
      .filter((name) => targets.has(name))
      .map((name) => ({ place: join(path, 'node_modules', name), target: targets.get(name) })),
  );
}

/** What a link holds, or null where there is nothing. Refuses a real folder, which pnpm never makes. */
function readLink(place) {
  const stat = lstatSync(place, { throwIfNoEntry: false });
  if (!stat) return null;
  if (!stat.isSymbolicLink()) throw new Error(`Not a link, so it was left alone: ${place}`);
  return readlinkSync(place);
}

function isInside(folder, path) {
  const way = relative(folder, path);
  return !way.startsWith('..') && !isAbsolute(way);
}

const isLinkedTo = (place, target) =>
  existsSync(place) && realpathSync(place) === realpathSync(target);

/**
 * Windows lets everyone make a junction, which needs a full path. A relative link is one of
 * pnpm's, so it can be made here. Other systems ignore the type.
 */
function replaceLink(place, target) {
  if (readLink(place) !== null) unlinkSync(place);
  mkdirSync(dirname(place), { recursive: true });
  symlinkSync(target, place, isAbsolute(target) ? 'junction' : 'dir');
}

/** Remembers pnpm's own links by place. Null for a package that npm does not have yet. */
const savedFile = (name) => join(root, 'node_modules', '.linie-links', `${name}.json`);
const readSaved = (name) => (existsSync(savedFile(name)) ? readJson(savedFile(name)) : {});

function link(name) {
  const places = findPlaces(resolve(root, '..', name)).filter(
    ({ target }) => only.length === 0 || only.includes(basename(target)),
  );
  if (places.length === 0) throw new Error(`Linie uses no such package: ${only.join(', ')}`);
  for (const { target } of places) {
    if (!existsSync(join(target, 'dist'))) {
      throw new Error(`Not built: ${target}\nBuild ${name} first, then run this again.`);
    }
  }
  const changes = places.filter(({ place, target }) => !isLinkedTo(place, target));
  const saved = readSaved(name);
  for (const { place } of changes) saved[relative(root, place)] = readLink(place);
  // Before the first change, so that unlinking works even if this stops halfway.
  mkdirSync(dirname(savedFile(name)), { recursive: true });
  writeFileSync(savedFile(name), `${JSON.stringify(saved, null, 2)}\n`);
  for (const { place, target } of changes) replaceLink(place, target);
  report(name);
}

function unlink(name) {
  const checkout = resolve(root, '..', name);
  const lost = [];
  for (const [path, original] of Object.entries(readSaved(name))) {
    const place = join(root, path);
    const current = readLink(place);
    if (current !== null) {
      // An install may have put pnpm's own link back already. Keep that one.
      if (!isInside(checkout, resolve(dirname(place), current))) continue;
      unlinkSync(place);
    }
    if (original && existsSync(resolve(dirname(place), original))) replaceLink(place, original);
    else lost.push(path);
  }
  rmSync(savedFile(name), { force: true });
  if (lost.length > 0) {
    console.log(
      `Nothing from npm to go back to. Run \`pnpm install\` for:\n  ${lost.join('\n  ')}`,
    );
  }
  report(name);
}

function report(name) {
  const checkout = resolve(root, '..', name);
  const places = existsSync(checkout) ? findPlaces(checkout) : [];
  const linked = places.filter(({ place, target }) => isLinkedTo(place, target));
  if (linked.length === 0) return console.log(`${name}: from npm`);
  console.log(`${name}: ${linked.length} of ${places.length} linked to ${checkout}`);
  for (const { place } of linked) console.log(`  ${relative(root, place)}`);
}

try {
  if (mode === 'status') SIBLINGS.forEach(report);
  else if (!SIBLINGS.includes(sibling) || (mode !== 'link' && mode !== 'unlink')) {
    throw new Error(
      `Usage: sibling-link.mjs status | (link | unlink) (${SIBLINGS.join(' | ')}) [folder...]`,
    );
  } else if (mode === 'link') link(sibling);
  else unlink(sibling);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
