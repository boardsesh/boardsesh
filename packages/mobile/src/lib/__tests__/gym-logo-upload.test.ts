import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest';
import { NativeFormData, type NativeUploadFormData } from '../../../test/native-upload-runtime';

vi.mock('../env', () => ({ BACKEND_URL: 'https://ws.example.com' }));

const mockAuthenticatedFetch = vi.fn();
vi.mock('../auth-interceptor', () => ({
  authenticatedFetch: (...args: unknown[]) => mockAuthenticatedFetch(...args),
}));

const mockCompressPickedImage = vi.fn();
vi.mock('../image-compression', () => ({
  compressPickedImage: (...args: unknown[]) => mockCompressPickedImage(...args),
}));

vi.mock('expo-file-system', () => ({
  File: class {
    exists = true;
    size = 3;
    uri: string;
    constructor(uri: string) {
      this.uri = uri;
    }
    bytes() {
      return Promise.resolve(new Uint8Array([1, 2, 3]));
    }
  },
}));

import {
  encodeGymLogo,
  GymLogoUploadError,
  GYM_LOGO_MAX_DIMENSION,
  resolveGymLogoEncoding,
  uploadGymLogo,
} from '../gym-logo-upload';

const GYM_UUID = '11111111-2222-3333-4444-555555555555';
const STORED = `/static/gym-logos/${GYM_UUID}.aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.png`;
const pngImage = { uri: 'file:///cache/logo.png', name: 'logo.png', type: 'image/png' };

function response(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => {
      if (body instanceof Error) {
        throw body;
      }
      return body;
    },
  } as unknown as Response;
}

beforeEach(() => {
  vi.stubGlobal('FormData', NativeFormData);
  vi.clearAllMocks();
});
afterEach(() => vi.unstubAllGlobals());

describe('resolveGymLogoEncoding', () => {
  it.each(['image/png', 'image/webp', 'image/gif', 'IMAGE/PNG'])('keeps transparency for %s with a PNG', (mimeType) => {
    expect(resolveGymLogoEncoding({ uri: 'file:///a', mimeType })).toEqual({
      format: 'png',
      mimeType: 'image/png',
      fileName: 'logo.png',
      quality: 1,
    });
  });

  it.each(['image/jpeg', 'image/heic', 'application/octet-stream'])('re-encodes %s as a JPEG', (mimeType) => {
    expect(resolveGymLogoEncoding({ uri: 'file:///a', mimeType })).toEqual({
      format: 'jpeg',
      mimeType: 'image/jpeg',
      fileName: 'logo.jpg',
      quality: 0.85,
    });
  });

  it('reads the file name when the picker leaves the mime type out', () => {
    expect(resolveGymLogoEncoding({ uri: 'content://media/42', mimeType: null, fileName: 'Brand.PNG' }).format).toBe(
      'png',
    );
  });

  it('falls back to the URI extension, ignoring a query string', () => {
    expect(resolveGymLogoEncoding({ uri: 'file:///cache/mark.webp?x=1' }).format).toBe('png');
    expect(resolveGymLogoEncoding({ uri: 'file:///cache/photo.jpeg' }).format).toBe('jpeg');
  });

  it('treats an unknown type as a JPEG', () => {
    expect(resolveGymLogoEncoding({ uri: 'content://media/42' }).format).toBe('jpeg');
  });
});

describe('encodeGymLogo', () => {
  it('downscales to the 512px cap as a PNG for a transparent input', async () => {
    mockCompressPickedImage.mockResolvedValue('file:///cache/out.png');
    const image = await encodeGymLogo({ uri: 'file:///in.png', width: 2048, height: 1024, mimeType: 'image/png' });
    expect(mockCompressPickedImage).toHaveBeenCalledWith('file:///in.png', 2048, 1024, {
      maxDimension: GYM_LOGO_MAX_DIMENSION,
      quality: 1,
      format: 'png',
    });
    expect(GYM_LOGO_MAX_DIMENSION).toBe(512);
    expect(image).toEqual({ uri: 'file:///cache/out.png', name: 'logo.png', type: 'image/png' });
  });

  it('encodes a photo as a JPEG at the web quality', async () => {
    mockCompressPickedImage.mockResolvedValue('file:///cache/out.jpg');
    const image = await encodeGymLogo({ uri: 'file:///in.heic', width: 400, height: 300, mimeType: 'image/heic' });
    expect(mockCompressPickedImage).toHaveBeenCalledWith('file:///in.heic', 400, 300, {
      maxDimension: 512,
      quality: 0.85,
      format: 'jpeg',
    });
    expect(image).toEqual({ uri: 'file:///cache/out.jpg', name: 'logo.jpg', type: 'image/jpeg' });
  });
});

describe('uploadGymLogo', () => {
  it('POSTs the logo and gym uuid as multipart to /api/gym-logos and answers with the stored path', async () => {
    mockAuthenticatedFetch.mockResolvedValue(
      response({ success: true, logoUrl: STORED, gym: { uuid: GYM_UUID, logoUrl: STORED, name: 'Crux' } }),
    );

    await expect(uploadGymLogo(pngImage, GYM_UUID)).resolves.toBe(STORED);

    const [calledUrl, options] = (mockAuthenticatedFetch as Mock).mock.calls[0] as [string, RequestInit];
    expect(calledUrl).toBe('https://ws.example.com/api/gym-logos');
    expect(options.method).toBe('POST');
    // No Content-Type: the fetch layer adds the multipart boundary.
    expect(options.headers).toBeUndefined();
    const body = options.body as unknown as NativeUploadFormData;
    expect(body.get('gymUuid')).toBe(GYM_UUID);
    const logoPart = body.get('logo') as { name: string; type: string };
    expect(body.getParts()[0].uri).toBe(pngImage.uri);
    expect(logoPart.name).toBe('logo.png');
    expect(logoPart.type).toBe('image/png');
  });

  it("throws the server's reason and status on a refusal", async () => {
    mockAuthenticatedFetch.mockResolvedValue(response({ error: 'You do not have permission to edit this gym' }, 403));
    const failure = await uploadGymLogo(pngImage, GYM_UUID).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(GymLogoUploadError);
    expect(failure).toMatchObject({ message: 'You do not have permission to edit this gym', status: 403 });
  });

  it('falls back to a generic message when the error body is not JSON', async () => {
    mockAuthenticatedFetch.mockResolvedValue(response(new SyntaxError('Unexpected token <'), 502));
    await expect(uploadGymLogo(pngImage, GYM_UUID)).rejects.toMatchObject({
      message: 'Gym logo upload failed',
      status: 502,
    });
  });

  it.each([
    ['no success flag', { logoUrl: STORED, gym: { uuid: GYM_UUID, logoUrl: STORED } }],
    ['no logo path', { success: true, gym: { uuid: GYM_UUID, logoUrl: STORED } }],
    ['another gym', { success: true, logoUrl: STORED, gym: { uuid: 'other', logoUrl: STORED } }],
    ['a gym that kept another logo', { success: true, logoUrl: STORED, gym: { uuid: GYM_UUID, logoUrl: null } }],
    ['no gym', { success: true, logoUrl: STORED }],
  ])('refuses a 200 with %s', async (_label, body) => {
    mockAuthenticatedFetch.mockResolvedValue(response(body));
    await expect(uploadGymLogo(pngImage, GYM_UUID)).rejects.toMatchObject({
      name: 'GymLogoUploadError',
      status: null,
    });
  });
});
