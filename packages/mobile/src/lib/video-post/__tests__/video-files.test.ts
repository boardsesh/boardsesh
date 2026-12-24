import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { VideoPart } from '../post-upload';
import type { VideoPost } from '../video-post';

type Upload = {
  uri: string;
  url: string;
  options: { sessionType?: string; signal?: AbortSignal; onProgress?: (progress: { bytesSent: number }) => void };
};
const phone = vi.hoisted(() => ({
  files: new Map<string, Uint8Array>(),
  written: [] as string[],
  open: 0,
  free: 1_000 * 1024 * 1024,
  uploads: [] as Upload[],
  answer: { status: 200 },
  openTrouble: null as Error | null,
}));

vi.mock('expo-file-system', () => {
  type Piece = string | { uri: string };
  const join = (parts: Piece[]) => parts.map((part) => (typeof part === 'string' ? part : part.uri)).join('/');
  class File {
    readonly uri: string;
    constructor(...parts: Piece[]) {
      this.uri = join(parts);
    }
    get name() {
      return this.uri.slice(this.uri.lastIndexOf('/') + 1);
    }
    get exists() {
      return phone.files.has(this.uri);
    }
    get size() {
      return phone.files.get(this.uri)?.byteLength ?? 0;
    }
    async copy(target: File) {
      phone.files.set(target.uri, phone.files.get(this.uri) ?? new Uint8Array());
    }
    async write(bytes: Uint8Array) {
      phone.written.push(this.name);
      phone.files.set(this.uri, bytes);
    }
    delete() {
      phone.files.delete(this.uri);
    }
    open() {
      if (phone.openTrouble) {
        throw phone.openTrouble;
      }
      phone.open += 1;
      const bytes = phone.files.get(this.uri) ?? new Uint8Array();
      return {
        offset: 0,
        async readBytes(length: number) {
          return bytes.slice(this.offset, this.offset + length);
        },
        close: () => void (phone.open -= 1),
      };
    }
  }
  class Directory {
    readonly uri: string;
    constructor(...parts: Piece[]) {
      this.uri = join(parts);
    }
    get name() {
      return this.uri.slice(this.uri.lastIndexOf('/') + 1);
    }
    private get inside() {
      return [...phone.files.keys()].filter((uri) => uri.startsWith(`${this.uri}/`));
    }
    get exists() {
      return this.inside.length > 0;
    }
    create() {}
    delete() {
      this.inside.forEach((uri) => phone.files.delete(uri));
    }
    list() {
      const folders = new Set<string>();
      return this.inside.flatMap((uri): (File | Directory)[] => {
        const [name, ...deeper] = uri.slice(this.uri.length + 1).split('/');
        if (deeper.length === 0) {
          return [new File(uri)];
        }
        const isNew = !folders.has(name);
        folders.add(name);
        return isNew ? [new Directory(this.uri, name)] : [];
      });
    }
  }
  class UploadTask {
    constructor(
      readonly file: File,
      readonly url: string,
      readonly options: Upload['options'],
    ) {}
    async uploadAsync() {
      phone.uploads.push({ uri: this.file.uri, url: this.url, options: this.options });
      this.options.onProgress?.({ bytesSent: 2 });
      return phone.answer;
    }
  }
  return {
    File,
    Directory,
    UploadTask,
    FileMode: { ReadOnly: 'r' },
    Paths: {
      cache: { uri: 'cache' },
      document: { uri: 'document' },
      get availableDiskSpace() {
        return phone.free;
      },
    },
  };
});

import { keptVideos } from '../kept-videos';
import { videoParts } from '../video-parts';

const post = { id: 'a-1', owner: 'alex', file: 'a-1.mp4' } as VideoPost;
const part: VideoPart = { number: 2, offset: 4, length: 3, url: 'https://parts/2' };
const send = (more = {}) =>
  videoParts.send(post, part, { signal: new AbortController().signal, alone: true, onSent: () => {}, ...more });

beforeEach(() => {
  phone.files.clear();
  phone.files.set('cache/picker/IMG_1.MOV', Uint8Array.from([0, 1, 2, 3, 4, 5, 6]));
  phone.written = [];
  phone.open = 0;
  phone.uploads = [];
  phone.answer = { status: 200 };
  phone.openTrouble = null;
});

describe('the kept copy', () => {
  it('is a copy, in a folder for that account only', async () => {
    const file = keptVideos.nameFor('a-1', 'cache/picker/IMG_1.MOV');
    expect(file).toBe('a-1.mov');
    expect(keptVideos.nameFor('a-1', 'content://media/12')).toBe('a-1.mp4');
    await keptVideos.keep('cache/picker/IMG_1.MOV', 'al/../ex', file);
    expect(phone.files.has('cache/picker/IMG_1.MOV')).toBe(true);
    expect(phone.files.has('document/video-posts/al____ex/a-1.mov')).toBe(true);
    expect(keptVideos.keptSize('al/../ex', file)).toBe(7);
    expect(keptVideos.keptSize('kim', file)).toBeNull();
  });

  it('is swept up when nothing names it, for that account only', async () => {
    await keptVideos.keep('cache/picker/IMG_1.MOV', 'alex', 'keep.mov');
    await keptVideos.keep('cache/picker/IMG_1.MOV', 'alex', 'drop.mov');
    await keptVideos.keep('cache/picker/IMG_1.MOV', 'kim', 'theirs.mov');
    keptVideos.sweep('alex', new Set(['keep.mov']));
    const kept = () => [...phone.files.keys()].filter((uri) => uri.startsWith('document/'));
    expect(kept()).toEqual(['document/video-posts/alex/keep.mov', 'document/video-posts/kim/theirs.mov']);
    keptVideos.clear('kim');
    expect(kept()).toEqual(['document/video-posts/kim/theirs.mov']);
    keptVideos.clear(null);
    expect(kept()).toEqual([]);
  });

  it('is spared for an account whose name can not be a folder', async () => {
    await keptVideos.keep('cache/picker/IMG_1.MOV', 'al/ex', 'keep.mov');
    keptVideos.clear('al/ex');
    expect(keptVideos.keptSize('al/ex', 'keep.mov')).toBe(7);
  });
});

describe('a part', () => {
  beforeEach(() => keptVideos.keep('cache/picker/IMG_1.MOV', 'alex', 'a-1.mp4'));

  it('is cut out of the video into a file of its own', async () => {
    await videoParts.write(post, part);
    expect(phone.files.get('cache/video-post-parts/a-1-2')).toEqual(Uint8Array.from([4, 5, 6]));
    expect(phone.open).toBe(0);
  });

  it('is written once, unless what is there is not whole', async () => {
    await videoParts.write(post, part);
    await videoParts.write(post, part);
    expect(phone.written).toEqual(['a-1-2']);
    phone.files.set('cache/video-post-parts/a-1-2', Uint8Array.from([4]));
    await videoParts.write(post, part);
    expect(phone.written).toEqual(['a-1-2', 'a-1-2']);
  });

  it('is not made from a video that is too short', async () => {
    await expect(videoParts.write(post, { ...part, length: 9 })).rejects.toThrow('ended before');
    expect(phone.open).toBe(0);
    expect(phone.written).toEqual([]);
  });

  it('never names the account when it can not be written', async () => {
    phone.openTrouble = Object.assign(new Error('Can not open file:///document/video-posts/alex/a-1.mp4'), {
      code: 'ERR_NO_ENTRY',
    });
    const trouble = await videoParts.write(post, part).catch((error: unknown) => error);
    expect(String(trouble)).toBe('Error: Part 2 could not be written (ERR_NO_ENTRY)');
  });

  it('goes to its own link, and to the system only when it may finish alone', async () => {
    const onSent = vi.fn();
    await send({ onSent });
    await send({ alone: false });
    expect(phone.uploads).toMatchObject([
      {
        uri: 'cache/video-post-parts/a-1-2',
        url: 'https://parts/2',
        options: { httpMethod: 'PUT', sessionType: 'background' },
      },
      { options: { sessionType: 'foreground' } },
    ]);
    expect(onSent).toHaveBeenCalledWith(2);
  });

  it('has not landed when the server turns it down', async () => {
    phone.answer = { status: 404 };
    await expect(send()).rejects.toThrow('404');
  });

  it('is swept up by video and number', () => {
    ['a-1-1', 'a-1-12', 'b-2-1', 'stray'].forEach((name) =>
      phone.files.set(`cache/video-post-parts/${name}`, new Uint8Array()),
    );
    videoParts.sweep((postId, number) => postId === 'a-1' && number === 12);
    expect([...phone.files.keys()].filter((uri) => uri.includes('parts'))).toEqual(['cache/video-post-parts/a-1-12']);
  });

  it('leaves 100 MB of the phone alone', () => {
    phone.free = 108 * 1024 * 1024;
    expect(videoParts.hasRoom(post, { ...part, length: 8 * 1024 * 1024 })).toBe(false);
    expect(videoParts.hasRoom(post, { ...part, length: 8 * 1024 * 1024 - 1 })).toBe(true);
  });

  it('needs no more room once it is written', async () => {
    await videoParts.write(post, part);
    phone.free = 0;
    expect(videoParts.hasRoom(post, part)).toBe(true);
    expect(videoParts.hasRoom(post, { ...part, number: 1 })).toBe(false);
  });
});
