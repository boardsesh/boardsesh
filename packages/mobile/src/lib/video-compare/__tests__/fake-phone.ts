// A phone's folders and AsyncStorage, for tests that run the real storage code. Both start empty:
// call `emptyPhone` before each test.

type Piece = string | { uri: string };
const join = (parts: Piece[]) => parts.map((part) => (typeof part === 'string' ? part : part.uri)).join('/');

/** Every file on the phone, by its whole path. */
export const files = new Set<string>();
export const preferences = new Map<string, string>();
export const phone = {
  full: false,
  /** What a read and a write wait for. */
  beforeRead: async () => {},
  beforeWrite: async () => {},
};

export function emptyPhone() {
  files.clear();
  preferences.clear();
  phone.full = false;
  phone.beforeRead = async () => {};
  phone.beforeWrite = async () => {};
}

class Entry {
  readonly uri: string;
  constructor(...parts: Piece[]) {
    this.uri = join(parts);
  }
  get name() {
    return this.uri.slice(this.uri.lastIndexOf('/') + 1);
  }
}

class File extends Entry {
  get exists() {
    return files.has(this.uri);
  }
  get size() {
    return 1000;
  }
  delete() {
    files.delete(this.uri);
  }
  moveSync(target: File) {
    files.delete(this.uri);
    files.add(target.uri);
  }
  async copy(target: File) {
    files.add(target.uri);
  }
}

class Directory extends Entry {
  private get inside() {
    return [...files].filter((uri) => uri.startsWith(`${this.uri}/`));
  }
  get exists() {
    return this.inside.length > 0;
  }
  create() {}
  delete() {
    this.inside.forEach((uri) => files.delete(uri));
  }
  list(): (File | Directory)[] {
    const paths = this.inside.map((uri) => uri.slice(this.uri.length + 1).split('/'));
    const folders = new Set(paths.flatMap(([name, ...deeper]) => (deeper.length > 0 ? [name] : [])));
    return [
      ...paths.flatMap(([name, ...deeper]) => (deeper.length > 0 ? [] : [new File(this, name)])),
      ...[...folders].map((name) => new Directory(this, name)),
    ];
  }
}

export const fileSystem = { File, Directory, Paths: { cache: { uri: 'cache' }, document: { uri: 'document' } } };

export const asyncStorage = {
  getItem: async (key: string) => {
    const saved = preferences.get(key) ?? null;
    await phone.beforeRead();
    return saved;
  },
  setItem: async (key: string, text: string) => {
    await phone.beforeWrite();
    if (phone.full) {
      throw new Error('no space');
    }
    preferences.set(key, text);
  },
  removeItem: async (key: string) => void preferences.delete(key),
  getAllKeys: async () => [...preferences.keys()],
  removeMany: async (keys: string[]) => keys.forEach((key) => preferences.delete(key)),
};
