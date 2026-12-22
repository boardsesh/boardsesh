import { describe, expect, it } from 'vite-plus/test';
import { verificationInvitation } from '../verification-invitation';

describe('verification invitation', () => {
  it.each(['en-US', 'es', 'fr', 'de', 'it', 'zh-CN'])('opens the same browser page without proof in %s', (locale) => {
    const url = 'https://www.boardsesh.com/api/links/auth/verify-email';
    const { html, text, to, subject } = verificationInvitation('climber@example.test', locale);
    expect(text.match(/https?:\/\/\S+/g)).toEqual([url]);
    expect(html.match(/href="[^"]*"/g)).toEqual([`href="${url}"`]);
    expect(html).toMatch(
      /^<div style="font-family:[^"]*&quot;Segoe UI&quot;[^"]*;max-width:560px;margin:auto;padding:24px">/,
    );
    expect(verificationInvitation('another@example.test', locale)).toEqual({
      to: 'another@example.test',
      subject,
      html,
      text,
    });
    expect(to).toBe('climber@example.test');
    expect(subject === verificationInvitation(to, 'en').subject).toBe(locale === 'en-US');
  });

  it('uses English for unknown languages', () => {
    const recipient = 'climber@example.test';
    expect(verificationInvitation(recipient, 'unknown')).toEqual(verificationInvitation(recipient, 'en-US'));
  });
});
