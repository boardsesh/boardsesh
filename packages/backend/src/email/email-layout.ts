// The look every Boardsesh email shares: colours, the page shell, the button,
// and the escaping for user text going into HTML or a header. No dependencies,
// so any email module can use it; `email-service` re-exports it for the
// modules that already import it from there.

// Muted rose primary + neutrals, matching the web transactional emails closely
// enough without pulling in the web theme package.
export const emailColors = {
  primary: '#b0757e',
  textPrimary: '#292524',
  textSecondary: '#78716c',
  textMuted: '#a8a29e',
  border: '#e7e5e4',
} as const;

const FONT_FAMILY = "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";

export function escapeHtml(text: string): string {
  const htmlEscapes: Record<string, string> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  };
  return text.replace(/[&<>"']/g, (char) => htmlEscapes[char]);
}

// Strip CR/LF (and collapse whitespace) before interpolating user text into a
// header like the subject. Nodemailer already encodes headers, but this is cheap
// defense-in-depth against header injection.
export function headerSafe(text: string): string {
  return text
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .slice(0, 200);
}

export function button(href: string, label: string): string {
  return `<a href="${href}" style="display: inline-block; background-color: ${emailColors.primary}; color: white; padding: 14px 28px; text-decoration: none; border-radius: 8px; margin: 24px 0; font-weight: 600; font-size: 16px;">${label}</a>`;
}

export function shell(heading: string, body: string): string {
  return `
    <div style="font-family: ${FONT_FAMILY}; max-width: 600px; margin: 0 auto; padding: 20px;">
      <h1 style="color: ${emailColors.primary}; margin-bottom: 24px;">${heading}</h1>
      ${body}
    </div>
  `;
}
