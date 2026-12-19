import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';

// For tests: an npm registry and an OSV database that exist only in memory.

export interface FakeVersion {
  files: Record<string, string> | TarEntry[];
  /** Days before now. */
  age?: number;
  publisher?: string;
  provenance?: boolean;
  deprecated?: string;
  scripts?: Record<string, string>;
}

export interface TarEntry {
  name: string;
  content?: string | Buffer;
  /** `0` is a file, `2` a symbolic link. */
  type?: '0' | '2';
  link?: string;
}

export interface FakeAdvisory {
  id: string;
  name: string;
  versions: string[];
  severity?: string;
  fixed?: string;
}

export const DAY = 86_400_000;

/** A tar archive, written by hand so that a test can break the rules. */
export function makeTar(entries: readonly TarEntry[]): Buffer {
  const blocks = entries.flatMap(({ name, content = '', type = '0', link = '' }) => {
    const header = Buffer.alloc(512);
    const body = Buffer.from(content);
    header.write(name, 0, 100);
    header.write('0000644\0', 100);
    header.write('0000000\0', 108);
    header.write('0000000\0', 116);
    header.write(`${body.length.toString(8).padStart(11, '0')}\0`, 124);
    header.write('00000000000\0', 136);
    header.write('        ', 148);
    header.write(type, 156);
    header.write(link, 157, 100);
    header.write('ustar\0', 257);
    header.write('00', 263);
    const sum = header.reduce((total, byte) => total + byte, 0);
    header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
    return [header, body, Buffer.alloc((512 - (body.length % 512)) % 512)];
  });
  return gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]));
}

export class FakeRegistry {
  readonly packages = new Map<string, Record<string, FakeVersion>>();
  advisories: FakeAdvisory[] = [];
  /** Every address that was asked for. */
  readonly requests: string[] = [];
  /** Addresses that fail, by a part of them. */
  broken: string | null = null;

  set(name: string, versions: Record<string, FakeVersion>): void {
    this.packages.set(name, versions);
  }

  tarball(name: string, version: string): Buffer {
    const { files, scripts = {} } = this.packages.get(name)?.[version] as FakeVersion;
    const entries = Array.isArray(files)
      ? files
      : Object.entries({
          'package.json': JSON.stringify({ name, version, scripts }),
          ...files,
        }).map(([path, content]) => ({ name: `package/${path}`, content }));
    return makeTar(entries);
  }

  integrity(name: string, version: string): string {
    return `sha512-${createHash('sha512').update(this.tarball(name, version)).digest('base64')}`;
  }

  /** A `package-lock.json` for these packages. */
  lockfile(...ids: string[]): string {
    const packages = ids.map((id) => {
      const at = id.lastIndexOf('@');
      const [name, version] = [id.slice(0, at), id.slice(at + 1)];
      const file = `${name.split('/').at(-1)}-${version}.tgz`;
      return [
        `node_modules/${name}`,
        {
          version,
          resolved: `https://registry.npmjs.org/${name}/-/${file}`,
          integrity: this.packages.get(name)?.[version]
            ? this.integrity(name, version)
            : 'sha512-x',
        },
      ];
    });
    return JSON.stringify({ lockfileVersion: 3, packages: Object.fromEntries(packages) });
  }

  readonly fetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    this.requests.push(url.href);
    if (this.broken && url.href.includes(this.broken)) return new Response('', { status: 404 });
    const path = decodeURIComponent(url.pathname).slice(1);
    if (url.host === 'api.osv.dev') return this.#osv(path, String(init?.body));
    const [name = '', file] = path.split('/-/');
    const versions = this.packages.get(name);
    if (!versions) return new Response('', { status: 404 });
    if (!file) return Response.json(this.#metadata(name, versions));
    const version = file.slice((name.split('/').at(-1) ?? '').length + 1, -'.tgz'.length);
    return versions[version]
      ? new Response(new Uint8Array(this.tarball(name, version)))
      : new Response('', { status: 404 });
  };

  #metadata(name: string, versions: Record<string, FakeVersion>): object {
    const now = Date.now();
    const published = Object.entries(versions).map(([version, { age = 400 }]) => ({
      version,
      time: new Date(now - age * DAY).toISOString(),
    }));
    return {
      name,
      'dist-tags': { latest: published.at(-1)?.version },
      time: {
        created: published.map(({ time }) => time).sort()[0],
        ...Object.fromEntries(published.map(({ version, time }) => [version, time])),
      },
      versions: Object.fromEntries(
        Object.entries(versions).map(([version, item]) => [
          version,
          {
            scripts: item.scripts,
            deprecated: item.deprecated,
            _npmUser: { name: item.publisher ?? 'author' },
            dist: {
              integrity: this.integrity(name, version),
              ...(item.provenance && { attestations: { url: 'x' } }),
            },
          },
        ]),
      ),
    };
  }

  /** Answers in pages of one, as OSV does when there is a lot to say. */
  #osv(path: string, body: string): Response {
    if (path === 'v1/querybatch') {
      const { queries } = JSON.parse(body);
      return Response.json({
        results: queries.map(
          (query: { package: { name: string }; version: string; page_token?: string }) => {
            const page = Number(query.page_token ?? 0);
            const matches = this.advisories.filter(
              ({ name, versions }) =>
                name === query.package.name && versions.includes(query.version),
            );
            return {
              ...(matches[page] && { vulns: [{ id: matches[page].id }] }),
              ...(matches[page + 1] && { next_page_token: String(page + 1) }),
            };
          },
        ),
      });
    }
    const found = this.advisories.find(({ id }) => path === `v1/vulns/${id}`);
    if (!found) return new Response('', { status: 404 });
    return Response.json({
      id: found.id,
      summary: `About ${found.id}`,
      database_specific: { severity: found.severity },
      affected: [
        {
          package: { ecosystem: 'npm', name: found.name },
          ranges: [
            { events: [{ introduced: '0' }, ...(found.fixed ? [{ fixed: found.fixed }] : [])] },
          ],
        },
      ],
    });
  }
}
