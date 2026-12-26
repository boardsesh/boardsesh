/** Files with words in them, for whatever writes its own. */
export function fakeFileSystem(files: Map<string, string>) {
  class File {
    uri: string;
    constructor(...parts: string[]) {
      this.uri = parts.join('/');
    }
    get name() {
      return this.uri.split('/').at(-1) ?? '';
    }
    get size() {
      return files.get(this.uri)?.length ?? 0;
    }
    get exists() {
      return files.has(this.uri);
    }
    get parentDirectory() {
      return { create: () => {} };
    }
    async text() {
      return files.get(this.uri) ?? '';
    }
    async write(words: string) {
      files.set(this.uri, words);
    }
    async move(destination: File) {
      this.moveSync(destination);
    }
    moveSync(destination: File, { overwrite = false } = {}) {
      if (destination.exists && !overwrite) {
        throw new Error('There is a file already');
      }
      files.set(destination.uri, files.get(this.uri) ?? '');
      files.delete(this.uri);
      this.uri = destination.uri;
    }
    delete() {
      files.delete(this.uri);
    }
  }
  class Directory {
    uri: string;
    constructor(...parts: string[]) {
      this.uri = parts.join('/');
    }
    get exists() {
      return this.list().length > 0;
    }
    list() {
      return [...files.keys()].filter((uri) => uri.startsWith(this.uri + '/')).map((uri) => new File(uri));
    }
  }
  return { File, Directory, Paths: { cache: { uri: 'cache/' }, document: 'documents', availableDiskSpace: 2e9 } };
}
