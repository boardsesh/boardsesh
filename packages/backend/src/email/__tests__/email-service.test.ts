import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';

const sendMail = vi.hoisted(() => vi.fn());
vi.mock('nodemailer', () => ({ default: { createTransport: vi.fn(() => ({ sendMail })) } }));
import { sendGymClaimApprovedEmail, sendGymClaimVerificationEmail } from '../email-service';

describe('backend retired-address delivery guard', () => {
  it('rejects .invalid recipients before connecting to SMTP', async () => {
    await expect(
      sendGymClaimVerificationEmail(
        'synthetic@retired.boardsesh.invalid',
        'synthetic-token',
        'Synthetic gym',
        'Synthetic climber',
      ),
    ).rejects.toThrow();
    await expect(
      sendGymClaimVerificationEmail(
        'synthetic@RETIRED.BOARDSESH.INVALID',
        'synthetic-token',
        'Synthetic gym',
        'Synthetic climber',
      ),
    ).rejects.toThrow();
    expect(sendMail).not.toHaveBeenCalled();
  });
});

describe('the claim-approved email', () => {
  beforeEach(() => {
    sendMail.mockReset();
    sendMail.mockResolvedValue(undefined);
    vi.stubEnv('SMTP_USER', 'mail@boardsesh.test');
    vi.stubEnv('SMTP_PASSWORD', 'synthetic');
    vi.stubEnv('WEB_PUBLIC_URL', 'https://www.boardsesh.com');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('links the gym page, the QR poster and the owner guide', async () => {
    await sendGymClaimApprovedEmail('owner@crux.test', 'Crux & Co', 'crux');
    const mail = sendMail.mock.calls[0][0] as { html: string; text: string };
    for (const url of [
      'https://www.boardsesh.com/gym/crux',
      'https://www.boardsesh.com/gym/crux/poster',
      'https://docs.boardsesh.com/en/help/share-your-gym',
    ]) {
      expect(mail.html).toContain(`href="${url}"`);
      expect(mail.text).toContain(url);
    }
    expect(mail.html).toContain('Crux &amp; Co');
  });

  it('sends a gym with no slug the guide alone: it has no page or poster yet', async () => {
    await sendGymClaimApprovedEmail('owner@crux.test', 'Crux', null);
    const mail = sendMail.mock.calls[0][0] as { html: string; text: string };
    expect(mail.html).not.toContain('/poster');
    expect(mail.text).not.toContain('/gym/');
    expect(mail.text).toContain('https://docs.boardsesh.com/en/help/share-your-gym');
  });
});
