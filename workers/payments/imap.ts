import type { NamABankSecretConfig } from '../types.ts';

export interface ImapSocketLike {
  readable: ReadableStream<Uint8Array>;
  writable: WritableStream<Uint8Array>;
  close(): Promise<void>;
}

export type ImapSocketFactory = (
  hostname: string,
  port: number,
) => Promise<ImapSocketLike>;

export interface RawImapMessage {
  uid: string;
  rawHeaders: string;
  headers: Record<string, string>;
  subject: string;
  textBody: string;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

async function defaultSocketFactory(hostname: string, port: number): Promise<ImapSocketLike> {
  const mod = await import('cloudflare:sockets');
  return mod.connect({ hostname, port }, { secureTransport: 'on' });
}

function formatImapDate(epochMs: number): string {
  const date = new Date(epochMs);
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${day}-${MONTHS[date.getUTCMonth()]}-${date.getUTCFullYear()}`;
}

function quoteImapString(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function decodeQuotedPrintable(input: string): string {
  const unfolded = input.replace(/=\r?\n/g, '');
  const bytes: number[] = [];
  for (let i = 0; i < unfolded.length; i += 1) {
    if (unfolded[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(unfolded.slice(i + 1, i + 3))) {
      bytes.push(Number.parseInt(unfolded.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(unfolded.charCodeAt(i));
    }
  }
  return new TextDecoder('utf-8', { fatal: false, ignoreBOM: false }).decode(new Uint8Array(bytes));
}

function decodeBase64Utf8(input: string): string {
  const clean = input.replace(/\s+/g, '');
  if (!clean) return '';
  try {
    const binary = atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder('utf-8', { fatal: false, ignoreBOM: false }).decode(bytes);
  } catch {
    return input;
  }
}

function decodeRfc2047(value: string): string {
  return value.replace(/=\?([^?]+)\?([BbQq])\?([^?]+)\?=/g, (_match, _charset, encoding, text) => {
    if (String(encoding).toUpperCase() === 'B') {
      return decodeBase64Utf8(String(text));
    }
    return decodeQuotedPrintable(String(text).replace(/_/g, ' '));
  });
}

function parseHeaders(rawHeaderBlock: string): Record<string, string> {
  const unfolded = rawHeaderBlock.replace(/\r?\n[ \t]+/g, ' ');
  const headers: Record<string, string> = {};
  for (const line of unfolded.split(/\r?\n/)) {
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const val = line.slice(colon + 1).trim();
    headers[key] = headers[key] ? `${headers[key]}; ${val}` : val;
  }
  return headers;
}

function decodeMimeBody(headers: Record<string, string>, rawBody: string): string {
  const transferEncoding = (headers['content-transfer-encoding'] ?? '').toLowerCase();
  if (transferEncoding.includes('base64')) {
    return decodeBase64Utf8(rawBody);
  }
  if (transferEncoding.includes('quoted-printable')) {
    return decodeQuotedPrintable(rawBody);
  }
  return rawBody;
}

function stripHtml(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractBodyText(headers: Record<string, string>, body: string): string {
  const contentType = headers['content-type'] ?? 'text/plain';
  const boundaryMatch = contentType.match(/boundary="?([^";]+)"?/i);
  if (boundaryMatch) {
    const boundary = `--${boundaryMatch[1]}`;
    const parts = body.split(boundary).slice(1);
    let plainText = '';
    let htmlText = '';
    for (const part of parts) {
      if (part.startsWith('--')) break;
      const trimmed = part.replace(/^\r?\n/, '');
      const sepMatch = trimmed.match(/\r?\n\r?\n/);
      if (!sepMatch || sepMatch.index === undefined) continue;
      const partHeaders = parseHeaders(trimmed.slice(0, sepMatch.index));
      const partRawBody = trimmed.slice(sepMatch.index + sepMatch[0].length).replace(/\r?\n$/, '');
      const partType = (partHeaders['content-type'] ?? 'text/plain').toLowerCase();
      if (partType.includes('multipart/')) {
        const nested = extractBodyText(partHeaders, partRawBody);
        if (nested && !plainText) plainText = nested;
      } else if (partType.includes('text/plain') && !plainText) {
        plainText = decodeMimeBody(partHeaders, partRawBody).trim();
      } else if (partType.includes('text/html') && !htmlText) {
        htmlText = stripHtml(decodeMimeBody(partHeaders, partRawBody));
      }
    }
    return plainText || htmlText;
  }

  const decoded = decodeMimeBody(headers, body);
  return contentType.toLowerCase().includes('text/html') ? stripHtml(decoded) : decoded.trim();
}

/**
 * Phân tích thông điệp RFC822 thô thành cấu trúc header và văn bản thuần UTF-8.
 */
export function parseRawEmailMessage(uid: string, rawEmail: string): RawImapMessage {
  const sepMatch = rawEmail.match(/\r?\n\r?\n/);
  const rawHeaders = sepMatch && sepMatch.index !== undefined ? rawEmail.slice(0, sepMatch.index) : rawEmail;
  const rawBody = sepMatch && sepMatch.index !== undefined ? rawEmail.slice(sepMatch.index + sepMatch[0].length) : '';
  const headers = parseHeaders(rawHeaders);
  return {
    uid,
    rawHeaders,
    headers,
    subject: decodeRfc2047(headers.subject ?? ''),
    textBody: extractBodyText(headers, rawBody),
  };
}

class ImapSession {
  private readonly reader: ReadableStreamDefaultReader<Uint8Array>;
  private readonly writer: WritableStreamDefaultWriter<Uint8Array>;
  private readonly decoder = new TextDecoder('utf-8', { fatal: false, ignoreBOM: false });
  private readonly encoder = new TextEncoder();
  private buffer = '';
  private seq = 0;

  constructor(socket: ImapSocketLike) {
    this.reader = socket.readable.getReader();
    this.writer = socket.writable.getWriter();
  }

  async readGreeting(): Promise<void> {
    await this.waitFor((buf) => buf.includes('\r\n') || buf.includes('\n'));
    const idx = this.buffer.indexOf('\n');
    const line = this.buffer.slice(0, idx).trim();
    this.buffer = this.buffer.slice(idx + 1);
    if (!line.startsWith('* OK')) {
      throw new Error(`Unexpected IMAP greeting: ${line}`);
    }
  }

  async command(cmd: string, timeoutMs = 15_000): Promise<string> {
    this.seq += 1;
    const tag = `A${this.seq}`;
    await this.writer.write(this.encoder.encode(`${tag} ${cmd}\r\n`));
    const taggedPattern = new RegExp(`(?:^|\\r?\\n)${tag} (OK|NO|BAD)[^\\r\\n]*\\r?\\n`);
    await this.waitFor((buf) => taggedPattern.test(buf), timeoutMs);
    const match = this.buffer.match(taggedPattern);
    if (!match || match.index === undefined) {
      throw new Error(`IMAP command timed out: ${tag}`);
    }
    const endIdx = match.index + match[0].length;
    const response = this.buffer.slice(0, endIdx);
    this.buffer = this.buffer.slice(endIdx);
    if (match[1] !== 'OK') {
      const safeCmd = cmd.startsWith('LOGIN ') ? 'LOGIN [redacted]' : cmd;
      throw new Error(`IMAP command failed (${safeCmd}): ${match[0].trim()}`);
    }
    return response;
  }

  private async waitFor(predicate: (buf: string) => boolean, timeoutMs = 15_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!predicate(this.buffer)) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        throw new Error('IMAP socket read timed out');
      }
      const chunk = await Promise.race([
        this.reader.read(),
        new Promise<ReadableStreamReadResult<Uint8Array>>((_, reject) =>
          setTimeout(() => reject(new Error('IMAP socket read timed out')), remaining),
        ),
      ]);
      if (chunk.done) {
        break;
      }
      this.buffer += this.decoder.decode(chunk.value, { stream: true });
    }
  }

  async close(socket: ImapSocketLike): Promise<void> {
    try {
      await this.writer.write(this.encoder.encode('AZ LOGOUT\r\n'));
    } catch {
      // Ignore logout write errors on closing sockets.
    }
    try {
      this.reader.releaseLock();
      this.writer.releaseLock();
    } catch {
      // Ignore lock release errors.
    }
    await socket.close().catch(() => {});
  }
}

function extractLiteralMessages(fetchResponse: string): RawImapMessage[] {
  const messages: RawImapMessage[] = [];
  const headerRegex = /\*\s+\d+\s+FETCH\s+\(([^\{]*)\{(\d+)\}\r?\n/g;
  let match: RegExpExecArray | null;
  while ((match = headerRegex.exec(fetchResponse)) !== null) {
    const meta = match[1];
    const byteLen = Number.parseInt(match[2], 10);
    const start = match.index + match[0].length;
    const rawEmail = fetchResponse.slice(start, start + byteLen);
    const uidMatch = meta.match(/UID\s+(\d+)/i);
    const uid = uidMatch ? uidMatch[1] : String(messages.length + 1);
    messages.push(parseRawEmailMessage(uid, rawEmail));
    headerRegex.lastIndex = start + byteLen;
  }
  return messages;
}

/**
 * Kiểm tra đăng nhập Gmail IMAP ở chế độ chỉ đọc (EXAMINE INBOX) trước khi lưu cấu hình.
 */
export async function testImapConnection(
  secretConfig: NamABankSecretConfig,
  socketFactory: ImapSocketFactory = defaultSocketFactory,
): Promise<{ ok: boolean; detail: string }> {
  let socket: ImapSocketLike | null = null;
  let session: ImapSession | null = null;
  try {
    socket = await socketFactory(secretConfig.imapHost || 'imap.gmail.com', secretConfig.imapPort || 993);
    session = new ImapSession(socket);
    await session.readGreeting();
    await session.command(
      `LOGIN ${quoteImapString(secretConfig.gmailAddress)} ${quoteImapString(secretConfig.appPassword)}`,
    );
    await session.command('EXAMINE INBOX');
    return { ok: true, detail: 'Connected and verified read-only access to Gmail INBOX' };
  } catch (error) {
    return {
      ok: false,
      detail: error instanceof Error ? error.message : String(error),
    };
  } finally {
    if (session && socket) {
      await session.close(socket);
    }
  }
}

/**
 * Đọc email gần đây từ hộp thư Gmail bằng chế độ chỉ đọc tuyệt đối (EXAMINE INBOX + BODY.PEEK[]).
 */
export async function fetchImapMessages(
  secretConfig: NamABankSecretConfig,
  options: {
    sinceMs?: number;
    maxMessages?: number;
    socketFactory?: ImapSocketFactory;
  } = {},
): Promise<RawImapMessage[]> {
  const socketFactory = options.socketFactory ?? defaultSocketFactory;
  const sinceMs = options.sinceMs ?? Date.now() - 2 * 24 * 60 * 60 * 1000;
  const maxMessages = Math.min(Math.max(options.maxMessages ?? 30, 1), 100);

  let socket: ImapSocketLike | null = null;
  let session: ImapSession | null = null;
  try {
    socket = await socketFactory(secretConfig.imapHost || 'imap.gmail.com', secretConfig.imapPort || 993);
    session = new ImapSession(socket);
    await session.readGreeting();
    await session.command(
      `LOGIN ${quoteImapString(secretConfig.gmailAddress)} ${quoteImapString(secretConfig.appPassword)}`,
    );
    await session.command('EXAMINE INBOX');

    const searchResp = await session.command(`SEARCH SINCE ${formatImapDate(sinceMs)}`);
    const searchLine = searchResp
      .split(/\r?\n/)
      .find((line) => line.startsWith('* SEARCH'));
    if (!searchLine) {
      return [];
    }
    const ids = searchLine
      .replace('* SEARCH', '')
      .trim()
      .split(/\s+/)
      .filter((id) => /^\d+$/.test(id))
      .slice(-maxMessages);
    if (ids.length === 0) {
      return [];
    }

    const fetchResp = await session.command(`FETCH ${ids.join(',')} (UID BODY.PEEK[])`, 20_000);
    return extractLiteralMessages(fetchResp);
  } finally {
    if (session && socket) {
      await session.close(socket);
    }
  }
}
