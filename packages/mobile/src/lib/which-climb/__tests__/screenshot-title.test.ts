import { beforeEach, expect, it, vi } from 'vitest';
import { pickWords } from '../screenshot-title';

const picker = vi.hoisted(() => ({
  open: vi.fn(),
  manipulate: vi.fn(),
  read: vi.fn(),
  remove: vi.fn(),
  releaseImage: vi.fn(),
  releaseContext: vi.fn(),
}));
vi.mock('expo-image-picker', () => ({ launchImageLibraryAsync: picker.open }));
vi.mock('expo-image-manipulator', () => ({ ImageManipulator: { manipulate: picker.manipulate } }));
vi.mock('expo-file-system', () => ({
  File: class {
    constructor(readonly uri: string) {}
    get name() {
      return this.uri.slice(this.uri.lastIndexOf('/') + 1);
    }
    get parentDirectory() {
      return { uri: this.uri.slice(0, this.uri.lastIndexOf('/')) };
    }
    delete() {
      picker.remove(this.uri);
    }
  },
  Paths: { cache: 'file:///app/cache' },
  Directory: class {
    uri: string;
    constructor(...parts: string[]) {
      this.uri = parts.join('/');
    }
  },
}));

const name = '39A24FB8-1210-4EAD-8652-DDCF68A86309.HEIC';
const file = 'file:///app/cache/ImagePicker/' + name;
const selected = (uri: string) => ({ canceled: false, assets: [{ uri }] });
const current = () => true;

beforeEach(() => {
  vi.resetAllMocks();
  picker.open.mockResolvedValue(selected(file));
  picker.manipulate.mockReturnValue({
    renderAsync: async () => ({ release: picker.releaseImage }),
    release: picker.releaseContext,
  });
  picker.read.mockResolvedValue(['Example']);
});

it('releases both references and only the picker export when a reader fails', async () => {
  picker.read.mockRejectedValue(new Error('reader failure'));
  await expect(pickWords(picker.read, current)).rejects.toThrow('reader failure');
  expect(picker.manipulate).toHaveBeenCalledWith(file, { maxWidth: 1280, maxHeight: 1280 });
  expect(picker.releaseImage).toHaveBeenCalledOnce();
  expect(picker.releaseContext).toHaveBeenCalledOnce();
  expect(picker.remove).toHaveBeenCalledExactlyOnceWith(file);
});

it('discards a raw picker export even if the decoder cannot open it', async () => {
  const raw = file.replace('.HEIC', '.DNG');
  picker.open.mockResolvedValue(selected(raw));
  picker.manipulate.mockImplementation(() => {
    throw new Error('unsupported format');
  });
  await expect(pickWords(picker.read, current)).rejects.toThrow('unsupported format');
  expect(picker.remove).toHaveBeenCalledExactlyOnceWith(raw);
});

it.each(['file:///photos/' + name, 'file:///app/cache/' + name, 'file:///app/cache/ImagePicker/holiday.png'])(
  'never deletes an original or an unrelated path',
  async (uri) => {
    picker.open.mockResolvedValue(selected(uri));
    expect(await pickWords(picker.read, current)).toEqual(['Example']);
    expect(picker.remove).not.toHaveBeenCalled();
  },
);

it('drops a stale selection before decoding and still cleans up its export', async () => {
  let active = true;
  picker.open.mockImplementation(async () => {
    active = false;
    return selected(file);
  });
  expect(await pickWords(picker.read, () => active)).toBeNull();
  expect(picker.manipulate).not.toHaveBeenCalled();
  expect(picker.remove).toHaveBeenCalledExactlyOnceWith(file);
});

it('does nothing on cancellation or a remote asset', async () => {
  picker.open
    .mockResolvedValueOnce({ canceled: true })
    .mockResolvedValueOnce(selected('https://example.org/picture.jpg'));
  expect(await pickWords(picker.read, current)).toBeNull();
  expect(await pickWords(picker.read, current)).toEqual([]);
  expect(picker.manipulate).not.toHaveBeenCalled();
  expect(picker.remove).not.toHaveBeenCalled();
});
