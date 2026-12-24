const MB = 1024 * 1024;
export const GROUP = 'file:///group';

/** The files on the phone, by address, with their size. */
export const files = new Map<string, number>();
export const phone = {
  os: 'ios' as 'ios' | 'android',
  free: 10_000 * MB,
  isGroupBroken: false,
  /** Turns the size of a file into the size of its copy, or throws. A promise that never ends is a slow copy. */
  copies: (size: number, _to: string): number | Promise<number> => size,
  /** Every file that was asked for, to see that nobody else's is. */
  asked: [] as string[],
};

export function emptyPhone() {
  files.clear();
  Object.assign(phone, {
    os: 'ios',
    free: 10_000 * MB,
    isGroupBroken: false,
    copies: (size: number) => size,
    asked: [],
  });
}

type Place = string | { uri: string };
const join = (parts: Place[]) => parts.map((part) => (typeof part === 'string' ? part : part.uri)).join('/');

class FakeFile {
  uri: string;

  constructor(...parts: Place[]) {
    this.uri = join(parts);
    phone.asked.push(this.uri);
  }

  get name() {
    return this.uri.slice(this.uri.lastIndexOf('/') + 1);
  }

  get exists() {
    return files.has(this.uri);
  }

  get size() {
    return files.get(this.uri) ?? 0;
  }

  private read() {
    const size = files.get(this.uri);
    if (size === undefined) {
      throw new Error(`${this.uri} is not there`);
    }
    return size;
  }

  async copy(to: FakeFile) {
    files.set(to.uri, await phone.copies(this.read(), to.uri));
  }

  moveSync(to: FakeFile) {
    files.set(to.uri, this.read());
    files.delete(this.uri);
    this.uri = to.uri;
  }

  async move(to: FakeFile) {
    this.moveSync(to);
  }

  delete() {
    this.read();
    files.delete(this.uri);
  }
}

class FakeDirectory {
  uri: string;

  constructor(...parts: Place[]) {
    this.uri = join(parts);
  }

  get exists() {
    return this.list().length > 0;
  }

  create() {}

  list() {
    return [...files.keys()].filter((uri) => uri.startsWith(`${this.uri}/`)).map((uri) => new FakeFile(uri));
  }
}

/** Stands in for `expo-file-system`. */
export const fileSystem = {
  File: FakeFile,
  Directory: FakeDirectory,
  Paths: {
    cache: 'file:///cache',
    get appleSharedContainers() {
      if (phone.isGroupBroken) {
        throw new Error('No app group');
      }
      return { 'group.com.boardsesh.app': { uri: GROUP } };
    },
    get availableDiskSpace() {
      return phone.free;
    },
  },
};

/** Stands in for `react-native`. */
export const reactNative = {
  Platform: {
    get OS() {
      return phone.os;
    },
  },
};
