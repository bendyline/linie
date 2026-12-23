import { join } from 'node:path';
import {
  type CatalogId,
  type HostEvent,
  LinieError,
  type ReferenceState,
  type ReferenceUpdate,
} from '@bendyline/linie';
import type { Engine } from '@bendyline/linie-engine';
import { type Reference, openReference } from '@bendyline/linie-engine/ai';
import {
  CATALOG_KEYS,
  Catalog,
  type CatalogCopy,
  findUpdate,
  installUpdate,
  newestCopy,
} from '@bendyline/linie-engine/catalog';

/** Next to the bundled program. The build unpacks the catalogs there. */
const PACKED = join(import.meta.dirname, '..', 'catalogs');

/**
 * The help and the security reference. What came with the app is never changed:
 * an update of the reference is a second copy, in Linie's data folder.
 */
export class Catalogs {
  readonly #downloads: string;
  readonly #downloader: Engine['downloader'];
  #help: Catalog | null = null;
  /** Undefined until someone asks for it. */
  #reference: CatalogCopy | null | undefined;
  /** What models read of it, for the copy above. */
  #forModels: { copy: CatalogCopy; reference: Reference } | null = null;
  #found: ReferenceUpdate | null = null;
  #isUpdating = false;

  constructor(home: string, downloader: Engine['downloader']) {
    this.#downloads = join(home, 'catalogs', 'security');
    this.#downloader = downloader;
  }

  open(id: CatalogId): Catalog {
    if (id === 'security') {
      const copy = this.#copy();
      if (!copy) throw new LinieError('This copy of Linie came without its security reference.');
      return copy.catalog;
    }
    try {
      this.#help ??= new Catalog(join(PACKED, 'help'));
      return this.#help;
    } catch (error) {
      console.error(error);
      throw new LinieError('The help is missing or damaged. Install Linie again.');
    }
  }

  /** The security reference as models look things up in it, or null when this copy of Linie has none. */
  security(): Reference | null {
    const copy = this.#copy();
    if (!copy) return null;
    if (this.#forModels?.copy !== copy) {
      this.#forModels = { copy, reference: openReference(copy.catalog, copy.version) };
    }
    return this.#forModels.reference;
  }

  reference(): ReferenceState {
    const copy = this.#copy();
    return {
      copy: copy && { version: copy.version, documents: copy.documents },
      canUpdate: CATALOG_KEYS.length > 0,
    };
  }

  async findUpdate(): Promise<ReferenceUpdate | null> {
    // Without a key, nothing that is found could be used.
    if (CATALOG_KEYS.length === 0) return null;
    this.#found = await findUpdate(this.#downloader, this.#copy()?.version ?? null);
    return this.#found;
  }

  /** The window may be closed meanwhile, so events tell how far it is and how it ended. */
  async update(emit: (event: HostEvent) => void): Promise<void> {
    const found = this.#found;
    if (!found) throw new LinieError('Look for an update first.');
    if (this.#isUpdating) throw new LinieError('Linie is already downloading it.');
    this.#isUpdating = true;
    let error: string | null = null;
    let lastProgress = 0;
    try {
      await installUpdate(this.#downloader, found, this.#downloads, {
        keys: CATALOG_KEYS,
        onProgress: (done, total) => {
          if (Date.now() - lastProgress < 100 && done < total) return;
          lastProgress = Date.now();
          const percent = total > 0 ? Math.min(100, (done * 100) / total) : null;
          const progress = { message: 'Downloading', percent, bytes: { done, total } };
          emit({ type: 'reference', progress });
        },
      });
      this.#found = null;
      this.#reference?.catalog.close();
      this.#reference = undefined;
    } catch (problem) {
      error = (problem as Error).message;
      throw problem;
    } finally {
      this.#isUpdating = false;
      emit({ type: 'reference-done', error });
    }
  }

  #copy(): CatalogCopy | null {
    if (this.#reference === undefined) {
      this.#reference = newestCopy(join(PACKED, 'security'), this.#downloads);
    }
    return this.#reference;
  }
}
