import { describe, expect, it } from 'vite-plus/test';
import { redactPasswordRecoveryUrls, scrubPasswordRecoveryEvent } from '../password-recovery';

const signature = 'a1'.repeat(32);
const upload = `/part/3f0c1b52-9b1e-4a57-8a5e-0c1d2e3f4a5b/1/1766620800000/${signature}`;

describe('signed video links', () => {
  it('hides the signature in the breadcrumbs of an error, and keeps the rest of the path', () => {
    const event = {
      message: 'Part 3 was turned down with 500',
      breadcrumbs: [
        {
          type: 'http',
          category: 'http',
          data: { url: `https://video.example.com${upload}/3`, method: 'PUT', status_code: 500 },
        },
      ],
    };
    const result = scrubPasswordRecoveryEvent(event);
    expect(JSON.stringify(result)).not.toContain(signature);
    expect(result.breadcrumbs[0].data).toEqual({
      url: 'https://video.example.com/part/3f0c1b52-9b1e-4a57-8a5e-0c1d2e3f4a5b/1/1766620800000/[redacted]/3',
      method: 'PUT',
      status_code: 500,
    });
  });

  it.each(['play', 'source', 'output', 'part'])('knows the %s links', (role) => {
    expect(redactPasswordRecoveryUrls(`/${role}/video/2/1766620800000/${signature}/master.m3u8`)).toBe(
      `/${role}/video/2/1766620800000/[redacted]/master.m3u8`,
    );
  });

  it('leaves the pages for playing alone', () => {
    const page = 'https://www.boardsesh.com/play/kilter/original/12x12/40';
    expect(redactPasswordRecoveryUrls(page)).toBe(page);
  });
});
