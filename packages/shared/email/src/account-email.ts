import { escapeHtml, sendEmail, emailTheme } from './transport';

const messages = {
  en: [
    'Confirm your Boardsesh email',
    'Confirm email',
    'This link expires in one hour. Ignore it if you didn’t request it.',
    'Your Boardsesh email changed',
    'If you didn’t change your email, contact support@boardsesh.com right away.',
  ],
  es: [
    'Confirma tu correo de Boardsesh',
    'Confirmar correo',
    'El enlace caduca en una hora. Si no lo pediste, ignóralo.',
    'Tu correo de Boardsesh ha cambiado',
    'Si no hiciste este cambio, escribe cuanto antes a support@boardsesh.com.',
  ],
  fr: [
    'Confirme ton adresse e-mail Boardsesh',
    'Confirmer mon adresse',
    'Ce lien expire dans une heure. Si tu ne l’as pas demandé, ignore ce message.',
    'Ton adresse e-mail Boardsesh a changé',
    'Si tu n’as pas fait ce changement, contacte vite support@boardsesh.com.',
  ],
  de: [
    'Bestätige deine E-Mail-Adresse für Boardsesh',
    'E-Mail-Adresse bestätigen',
    'Der Link läuft in einer Stunde ab. Ignoriere ihn, falls du ihn nicht angefordert hast.',
    'Deine E-Mail-Adresse für Boardsesh wurde geändert',
    'Falls du deine Adresse nicht geändert hast, melde dich sofort bei support@boardsesh.com.',
  ],
  it: [
    'Conferma il tuo indirizzo email per Boardsesh',
    'Conferma email',
    'Il link scade tra un’ora. Se non lo hai richiesto, ignoralo.',
    'Il tuo indirizzo email per Boardsesh è cambiato',
    'Se non hai fatto tu la modifica, scrivi subito a support@boardsesh.com.',
  ],
  zh: [
    '请确认你的 Boardsesh 邮箱',
    '确认邮箱',
    '链接将在一小时后过期。如果你没有发起此请求，请忽略这封邮件。',
    '你的 Boardsesh 邮箱已更改',
    '如果不是你本人操作，请立即联系 support@boardsesh.com。',
  ],
} as const;

export type AccountEmailNotice = { recipient: string; locale: string } & (
  | { purpose: 'alert' }
  | { purpose: 'verify' | 'change'; token: string }
);

export function accountEmailMessage(notice: AccountEmailNotice, baseUrl: string) {
  const language = notice.locale.split(/[-_,;]/)[0].toLowerCase();
  const copy = Object.hasOwn(messages, language) ? messages[language as keyof typeof messages] : messages.en;
  const [confirmation, action, explanation, alert, contact] = copy;
  const change = notice.purpose === 'alert';
  const subject = change ? alert : confirmation;
  const body = change ? contact : explanation;
  // Installed iPhones may still claim /auth/* until their association file refreshes.
  const url = new URL('/api/links/auth/confirm-email', baseUrl);
  if (
    !['https:', 'http:'].includes(url.protocol) ||
    (url.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
  ) {
    throw new Error('Invalid account email origin');
  }
  if (!change) {
    url.hash = new URLSearchParams({ token: notice.token }).toString();
  }
  const href = change ? 'mailto:support@boardsesh.com' : url.href;
  return {
    to: notice.recipient,
    subject,
    text: [subject, body, ...(change ? [] : [href])].join('\n\n'),
    html: `<div style="font-family:${escapeHtml(emailTheme.fontFamily)};max-width:560px;margin:auto;padding:24px"><h1>${escapeHtml(subject)}</h1><p>${escapeHtml(body)}</p><a href="${escapeHtml(href)}" style="color:${emailTheme.primary}">${change ? 'support@boardsesh.com' : escapeHtml(action)}</a></div>`,
  };
}

export function sendAccountEmail(notice: AccountEmailNotice, baseUrl: string) {
  return sendEmail(accountEmailMessage(notice, baseUrl));
}
