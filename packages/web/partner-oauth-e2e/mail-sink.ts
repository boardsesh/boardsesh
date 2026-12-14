import { once } from 'node:events';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo, type Socket } from 'node:net';
import { join } from 'node:path';

/**
 * A local SMTP server that keeps every message the backend sends, so a spec can
 * read the developer email proof link the way a developer reads it in their
 * inbox. Production code is untouched: the backend's own transport
 * (`sendBoundedCncNotification`) connects here because `SMTP_HOST` names it.
 *
 * It answers only on 127.0.0.1 and advertises neither STARTTLS nor AUTH, so
 * nodemailer sends in the clear without logging in. Each message lands in
 * `directory` as one JSON file: `{ recipients, raw }`.
 */

export interface CapturedMail {
  recipients: string[];
  raw: string;
}

export interface MailSink {
  port: number;
  close(): Promise<void>;
}

const GREETING = '220 partner-e2e.test ESMTP\r\n';

export async function startMailSink(directory: string): Promise<MailSink> {
  mkdirSync(directory, { recursive: true });
  let delivered = 0;
  const sockets = new Set<Socket>();

  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => socket.destroy());
    let buffered = '';
    let recipients: string[] = [];
    let dataLines: string[] | null = null;

    const reply = (line: string) => socket.write(`${line}\r\n`);
    const handleCommand = (line: string) => {
      const verb = line.slice(0, 4).toUpperCase();
      if (verb === 'EHLO') {
        socket.write('250-partner-e2e.test\r\n250 8BITMIME\r\n');
      } else if (verb === 'HELO' || verb === 'NOOP') {
        reply('250 OK');
      } else if (verb === 'MAIL') {
        recipients = [];
        reply('250 OK');
      } else if (verb === 'RCPT') {
        const address = /<([^>]*)>/.exec(line)?.[1];
        if (address) {
          recipients.push(address.toLowerCase());
        }
        reply('250 OK');
      } else if (verb === 'DATA') {
        dataLines = [];
        reply('354 End data with <CR><LF>.<CR><LF>');
      } else if (verb === 'RSET') {
        recipients = [];
        reply('250 OK');
      } else if (verb === 'QUIT') {
        reply('221 Bye');
        socket.end();
      } else {
        reply('502 Command not implemented');
      }
    };

    socket.write(GREETING);
    // Decodes across chunk boundaries, so a multi-byte character split between two reads survives.
    socket.setEncoding('utf8');
    socket.on('data', (chunk: string) => {
      buffered += chunk;
      let newline = buffered.indexOf('\r\n');
      while (newline !== -1) {
        const line = buffered.slice(0, newline);
        buffered = buffered.slice(newline + 2);
        if (dataLines === null) {
          handleCommand(line);
        } else if (line === '.') {
          delivered += 1;
          const mail: CapturedMail = { recipients, raw: dataLines.join('\r\n') };
          writeFileSync(join(directory, `${String(delivered).padStart(4, '0')}.json`), JSON.stringify(mail));
          dataLines = null;
          recipients = [];
          reply('250 OK: queued');
        } else {
          // Dot-stuffing (RFC 5321 section 4.5.2).
          dataLines.push(line.startsWith('..') ? line.slice(1) : line);
        }
        newline = buffered.indexOf('\r\n');
      }
    });
  });

  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    port: (server.address() as AddressInfo).port,
    async close() {
      for (const socket of sockets) {
        socket.destroy();
      }
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

/** Every message the sink kept for this recipient, oldest first. */
export function readMailFor(directory: string, recipient: string): CapturedMail[] {
  if (!existsSync(directory)) {
    return [];
  }
  return readdirSync(directory)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((name) => JSON.parse(readFileSync(join(directory, name), 'utf8')) as CapturedMail)
    .filter((mail) => mail.recipients.includes(recipient.toLowerCase()));
}

function splitHeaders(entity: string): { headers: Map<string, string>; body: string } {
  const separator = entity.indexOf('\r\n\r\n');
  const head = separator === -1 ? entity : entity.slice(0, separator);
  const body = separator === -1 ? '' : entity.slice(separator + 4);
  const headers = new Map<string, string>();
  // Folded header lines continue with whitespace.
  for (const line of head.replace(/\r\n[ \t]+/g, ' ').split('\r\n')) {
    const colon = line.indexOf(':');
    if (colon > 0) {
      headers.set(line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim());
    }
  }
  return { headers, body };
}

function decodeBody(body: string, transferEncoding: string | undefined): string {
  const encoding = transferEncoding?.toLowerCase();
  if (encoding === 'base64') {
    return Buffer.from(body.replace(/\s+/g, ''), 'base64').toString('utf8');
  }
  if (encoding === 'quoted-printable') {
    const bytes = body
      .replace(/=\r\n/g, '')
      .replace(/=([0-9A-Fa-f]{2})/g, (_match, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)));
    return Buffer.from(bytes, 'latin1').toString('utf8');
  }
  return body;
}

function findPlainText(entity: string): string | null {
  const { headers, body } = splitHeaders(entity);
  const contentType = headers.get('content-type') ?? 'text/plain';
  if (/^text\/plain/i.test(contentType)) {
    return decodeBody(body, headers.get('content-transfer-encoding'));
  }
  const boundary = /boundary="?([^";]+)"?/i.exec(contentType)?.[1];
  if (!/^multipart\//i.test(contentType) || !boundary) {
    return null;
  }
  for (const part of body.split(`--${boundary}`).slice(1)) {
    // `--boundary--` closes the multipart.
    if (part.startsWith('--')) {
      break;
    }
    const found = findPlainText(part.replace(/^\r\n/, ''));
    if (found !== null) {
      return found;
    }
  }
  return null;
}

/** The decoded `text/plain` part of a message, as the developer's mail client would show it. */
export function plainTextOf(raw: string): string {
  const text = findPlainText(raw);
  if (text === null) {
    throw new Error('The message has no text/plain part.');
  }
  return text;
}
