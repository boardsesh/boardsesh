import { emailTheme, escapeHtml, type EmailMessage } from './transport';

// The invitation is deliberately identical for everyone in a language.
// Only the second message, requested after sign-in, contains a proof.
const invitationUrl = 'https://www.boardsesh.com/api/links/auth/verify-email';
const copy = {
  en: [
    'Verify your email to protect your Boardsesh logbook',
    'Sign in on the Boardsesh website and check that the email shown is yours. Request a confirmation link, then open the second email to finish.',
    'Open Boardsesh on the web',
    'Already verified or don’t use Boardsesh? You can ignore this email.',
  ],
  es: [
    'Verifica tu correo para proteger tu registro de Boardsesh',
    'Inicia sesión en la web de Boardsesh y comprueba que el correo que aparece es el tuyo. Pide el enlace de confirmación y abre el segundo correo para terminar.',
    'Abrir Boardsesh en la web',
    'Si ya verificaste tu correo o no usas Boardsesh, puedes ignorar este mensaje.',
  ],
  fr: [
    'Vérifie ton adresse e-mail pour protéger ton carnet Boardsesh',
    'Connecte-toi sur le site de Boardsesh et vérifie que l’adresse affichée est la tienne. Demande un lien de confirmation, puis ouvre le deuxième e-mail pour terminer.',
    'Ouvrir le site de Boardsesh',
    'Si ton adresse est déjà vérifiée ou si tu n’utilises pas Boardsesh, ignore cet e-mail.',
  ],
  de: [
    'Bestätige deine E-Mail-Adresse, um dein Boardsesh-Logbuch zu schützen',
    'Melde dich auf der Boardsesh-Website an und prüfe, ob die angezeigte E-Mail-Adresse dir gehört. Fordere einen Bestätigungslink an und öffne dann die zweite E-Mail.',
    'Boardsesh im Browser öffnen',
    'Du hast deine Adresse schon bestätigt oder nutzt Boardsesh nicht? Dann kannst du diese E-Mail ignorieren.',
  ],
  it: [
    'Verifica la tua email per proteggere il diario di Boardsesh',
    'Accedi al sito di Boardsesh e controlla che l’indirizzo mostrato sia il tuo. Richiedi il link di conferma, poi apri la seconda email per completare la verifica.',
    'Apri Boardsesh sul web',
    'Se hai già verificato il tuo indirizzo o non usi Boardsesh, puoi ignorare questa email.',
  ],
  zh: [
    '验证邮箱，保护你的 Boardsesh 攀爬记录',
    '登录 Boardsesh 网站，检查页面上的邮箱是否是你的。请求发送确认链接，然后打开第二封邮件完成验证。',
    '打开 Boardsesh 网站',
    '如果你已验证邮箱或没有使用 Boardsesh，请忽略此邮件。',
  ],
} as const;

export function verificationInvitation(to: string, locale: string): EmailMessage {
  const language = locale.toLowerCase().split(/[-_]/)[0];
  const [subject, instructions, action, footer] = Object.hasOwn(copy, language)
    ? copy[language as keyof typeof copy]
    : copy.en;
  return {
    to,
    subject,
    text: [subject, instructions, action, invitationUrl, footer].join('\n\n'),
    html: `<div style="font-family:${escapeHtml(emailTheme.fontFamily)};max-width:560px;margin:auto;padding:24px">
      <h1>${escapeHtml(subject)}</h1>
      <p>${escapeHtml(instructions)}</p>
      <a href="${invitationUrl}" style="color:${emailTheme.primary}">${escapeHtml(action)}</a>
      <p>${escapeHtml(footer)}</p>
    </div>`,
  };
}
