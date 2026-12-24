import { emailTheme, escapeHtml, type EmailMessage } from './transport';

// The invitation is deliberately identical for everyone in a language.
// Only the second message, requested after sign-in, contains a proof.
const invitationUrl = 'https://www.boardsesh.com/api/links/auth/verify-email';
const copy = {
  en: {
    subject: 'Could you verify your email for Boardsesh?',
    paragraphs: [
      'Hey,',
      'We’ve had email verification on our to-do list for ages. Honestly, shipping new features was way more fun, so we kind of forgot about it.',
      'With all the hacks and data leaks in the news lately, I want to do what I can to keep your data safe. If you’ve got a minute to verify your email, I’d really appreciate it.',
      'No rush, though. If you haven’t verified by the time we make it a requirement, you’ll just need to do it the next time you sign in with your password.',
    ],
    action: 'Open Boardsesh on the web',
    closing: 'Cheers,',
    steps:
      'Sign in if needed. If the address shown doesn’t match this inbox, switch accounts. If it’s already verified, you’re done. Otherwise, tap “Send verification link”, follow the link in the second email and tap “Verify email”.',
    footer: 'Already verified or don’t use Boardsesh? You can ignore this email.',
  },
  es: {
    subject: '¿Podrías verificar tu correo de Boardsesh?',
    paragraphs: [
      '¡Hola!',
      'Llevábamos un montón de tiempo con la verificación del correo en la lista de pendientes. La verdad es que sacar funciones nuevas era mucho más divertido y se nos pasó.',
      'Con tantas noticias de hackeos y filtraciones últimamente, he estado pensando en qué más podemos hacer para proteger tus datos. Si tienes un minuto para verificar tu correo, te lo agradecería mucho.',
      'Pero no hay prisa. Si aún no lo has verificado cuando pase a ser obligatorio, solo tendrás que hacerlo la próxima vez que inicies sesión con tu contraseña.',
    ],
    action: 'Abrir Boardsesh en la web',
    closing: '¡Gracias!',
    steps:
      'Inicia sesión si hace falta. Si la dirección que aparece no es la que recibió este correo, cambia de cuenta. Si ya está verificada, ¡listo! Si no, pulsa «Enviar enlace de verificación», abre el enlace del segundo correo y pulsa «Verificar correo».',
    footer: 'Si ya verificaste tu correo o no usas Boardsesh, puedes ignorar este mensaje.',
  },
  fr: {
    subject: 'Tu pourrais vérifier ton adresse e-mail sur Boardsesh ?',
    paragraphs: [
      'Salut,',
      'Ça faisait un bail qu’on avait prévu d’ajouter la vérification des adresses e-mail. Honnêtement, c’était bien plus sympa de sortir de nouvelles fonctionnalités, alors on a un peu oublié.',
      'Avec tout ce qu’on entend sur les piratages et les fuites de données en ce moment, je me suis demandé ce qu’on pouvait faire de plus pour protéger tes données. Si tu as une minute pour vérifier ton adresse e-mail, ça m’aiderait beaucoup.',
      'Rien ne presse. Si tu ne l’as pas encore fait quand la vérification deviendra obligatoire, il te suffira de le faire la prochaine fois que tu te connecteras avec ton mot de passe.',
    ],
    action: 'Ouvrir le site de Boardsesh',
    closing: 'Merci !',
    steps:
      'Connecte-toi si besoin. Si l’adresse affichée n’est pas celle où tu as reçu cet e-mail, change de compte. Si elle est déjà vérifiée, c’est bon ! Sinon, appuie sur « Envoyer le lien de vérification », suis le lien du deuxième e-mail et appuie sur « Vérifier l’adresse e-mail ».',
    footer: 'Si ton adresse est déjà vérifiée ou si tu n’utilises pas Boardsesh, ignore cet e-mail.',
  },
  de: {
    subject: 'Könntest du deine E-Mail-Adresse bei Boardsesh bestätigen?',
    paragraphs: [
      'Hey,',
      'Die Bestätigung der E-Mail-Adresse stand schon ewig auf unserer Liste. Ganz ehrlich, neue Funktionen zu veröffentlichen hat viel mehr Spaß gemacht. Da haben wir das ein bisschen vergessen.',
      'Bei den ganzen Nachrichten über Hackerangriffe und Datenlecks in letzter Zeit hab ich mir überlegt, wie wir deine Daten noch besser schützen können. Ich würd mich echt freuen, wenn du dir kurz Zeit nimmst, deine E-Mail-Adresse zu bestätigen.',
      'Das hat aber keine Eile. Falls du deine Adresse noch nicht bestätigt hast, wenn die Bestätigung Pflicht wird, holst du das einfach bei der nächsten Anmeldung mit deinem Passwort nach.',
    ],
    action: 'Boardsesh im Browser öffnen',
    closing: 'Danke dir!',
    steps:
      'Melde dich bei Bedarf an. Falls du diese E-Mail an eine andere Adresse bekommen hast als die angezeigte, wechsle das Konto. Ist die Adresse schon bestätigt, bist du fertig. Sonst tippe auf „Bestätigungslink senden“, öffne den Link in der zweiten E-Mail und tippe auf „E-Mail-Adresse bestätigen“.',
    footer: 'Du hast deine Adresse schon bestätigt oder nutzt Boardsesh nicht? Dann kannst du diese E-Mail ignorieren.',
  },
  it: {
    subject: 'Ti va di verificare la tua email su Boardsesh?',
    paragraphs: [
      'Ciao,',
      'La verifica dell’email era nella nostra lista di cose da fare da un bel po’. A dirla tutta, era molto più divertente aggiungere nuove funzioni, così ce ne siamo un po’ dimenticati.',
      'Con tutte le notizie di attacchi informatici e fughe di dati che si sentono ultimamente, mi sono chiesto cos’altro possiamo fare per proteggere i tuoi dati. Se hai un minuto per verificare la tua email, mi faresti davvero un favore.',
      'Comunque, non c’è fretta. Se non l’avrai ancora fatto quando la verifica diventerà obbligatoria, ti basterà farlo la prossima volta che accedi con la password.',
    ],
    action: 'Apri Boardsesh sul web',
    closing: 'Grazie!',
    steps:
      'Accedi se serve. Se l’indirizzo mostrato non è quello a cui hai ricevuto questa email, cambia account. Se è già verificato, sei a posto. Altrimenti tocca «Invia link di verifica», apri il link nella seconda email e tocca «Verifica email».',
    footer: 'Se hai già verificato la tua email o non usi Boardsesh, puoi ignorare questa email.',
  },
  zh: {
    subject: '能请你验证一下在 Boardsesh 注册的邮箱吗？',
    paragraphs: [
      '你好！',
      '我们早就打算给 Boardsesh 加上邮箱验证了。说实话，做新功能有意思多了，做着做着就把这事给忘了。',
      '最近常看到黑客入侵和数据泄露的新闻，我一直在想，我们还能做些什么来保护你的数据。如果你能抽一分钟验证一下邮箱，我会很感激。',
      '不过不用着急。以后我们会要求验证邮箱。到时候如果你还没验证，下次用密码登录时再验证就行。',
    ],
    action: '打开 Boardsesh 网站',
    closing: '谢谢你！',
    steps:
      '如果还没登录，请先登录。如果页面上显示的不是收到这封邮件的邮箱，请切换账号。邮箱已验证的话就不用再操作了。否则，点一下“发送验证链接”，打开第二封邮件里的链接，再点“验证邮箱”。',
    footer: '如果你已验证邮箱或没有使用 Boardsesh，请忽略此邮件。',
  },
} as const;

export function verificationInvitation(to: string, locale: string): EmailMessage {
  const language = locale.toLowerCase().split(/[-_]/)[0];
  const { subject, paragraphs, action, closing, steps, footer } = Object.hasOwn(copy, language)
    ? copy[language as keyof typeof copy]
    : copy.en;
  return {
    to,
    subject,
    text: [...paragraphs, action, invitationUrl, `${closing}\nMarco`, steps, footer].join('\n\n'),
    html: `<div style="font-family:${escapeHtml(emailTheme.fontFamily)};max-width:560px;margin:auto;padding:24px">
      ${paragraphs.map((paragraph) => `<p>${escapeHtml(paragraph)}</p>`).join('\n')}
      <a href="${invitationUrl}" style="color:${emailTheme.primary}">${escapeHtml(action)}</a>
      <p>${escapeHtml(closing)}<br>Marco</p>
      <p style="color:${emailTheme.textSecondary}">${escapeHtml(steps)}</p>
      <p style="color:${emailTheme.textMuted}">${escapeHtml(footer)}</p>
    </div>`,
  };
}
