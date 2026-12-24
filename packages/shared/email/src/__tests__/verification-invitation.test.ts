import { describe, expect, it } from 'vite-plus/test';
import { escapeHtml } from '../transport';
import { verificationInvitation } from '../verification-invitation';

describe('verification invitation', () => {
  it.each(['en-US', 'es', 'fr', 'de', 'it', 'zh-CN'])('opens the same browser page without proof in %s', (locale) => {
    const url = 'https://www.boardsesh.com/api/links/auth/verify-email';
    const { html, text, to, subject } = verificationInvitation('climber@example.test', locale);
    expect(text.match(/https?:\/\/\S+/g)).toEqual([url]);
    expect(html.match(/href="[^"]*"/g)).toEqual([`href="${url}"`]);
    expect(text).toContain('\nMarco\n\n');
    expect(html).toContain('<br>Marco</p>');
    const visibleText = html
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    expect(visibleText).toBe(escapeHtml(text.replace(url, '').replace(/\s+/g, ' ').trim()));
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

  it('explains the optional period and the second email in the founder’s note', () => {
    const { subject, text } = verificationInvitation('climber@example.test', 'en-US');
    expect(subject).toBe('Could you verify your email for Boardsesh?');
    expect(text).toContain('No rush');
    expect(text).toContain('the next time you sign in with your password');
    expect(text).toContain('switch accounts');
    expect(text).toContain('already verified');
    expect(text).toContain('tap “Send verification link”, follow the link in the second email and tap “Verify email”');
    expect(text).toContain('Cheers,\nMarco');
  });

  it('uses English for unknown languages', () => {
    const recipient = 'climber@example.test';
    expect(verificationInvitation(recipient, 'unknown')).toEqual(verificationInvitation(recipient, 'en-US'));
  });
});
