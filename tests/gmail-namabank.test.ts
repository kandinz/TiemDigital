import { describe, expect, it } from 'vitest';
import { createTestContext } from './helpers/testEnv.ts';
import { fetchImapMessages, parseRawEmailMessage, type ImapSocketLike } from '../workers/payments/imap.ts';
import { parseNamABankEmail } from '../workers/payments/namABank.ts';
import { createPaymentIntent, processIncomingBankEmail } from '../workers/services/payments.ts';
import { getWalletBalance } from '../workers/services/wallet.ts';

function createFakeImapSocket(literalEmail: string) {
  const sentCommands: string[] = [];
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  let controllerRef: ReadableStreamDefaultController<Uint8Array> | null = null;

  const push = (text: string) => {
    controllerRef?.enqueue(encoder.encode(text));
  };

  const readable = new ReadableStream<Uint8Array>({
    start(controller) {
      controllerRef = controller;
      controller.enqueue(encoder.encode('* OK Gmail IMAP4rev1 ready\r\n'));
    },
  });

  const writable = new WritableStream<Uint8Array>({
    write(chunk) {
      const text = decoder.decode(chunk);
      for (const rawLine of text.split('\r\n')) {
        if (!rawLine.trim()) continue;
        sentCommands.push(rawLine);
        const [tag, cmd] = rawLine.split(' ');
        if (cmd === 'LOGIN') {
          push(`${tag} OK LOGIN completed\r\n`);
        } else if (cmd === 'EXAMINE') {
          push(`* 1 EXISTS\r\n${tag} OK [READ-ONLY] EXAMINE completed\r\n`);
        } else if (cmd === 'SEARCH') {
          push(`* SEARCH 1\r\n${tag} OK SEARCH completed\r\n`);
        } else if (cmd === 'FETCH') {
          const byteLen = encoder.encode(literalEmail).byteLength;
          push(`* 1 FETCH (UID 42 BODY[] {${byteLen}}\r\n${literalEmail})\r\n${tag} OK FETCH completed\r\n`);
        } else if (cmd === 'LOGOUT') {
          push(`* BYE Logout\r\n${tag} OK LOGOUT completed\r\n`);
        } else {
          push(`${tag} BAD Unknown command\r\n`);
        }
      }
    },
  });

  const socket: ImapSocketLike = {
    readable,
    writable,
    async close() {
      controllerRef?.close();
    },
  };

  return { socket, sentCommands };
}

describe('Gmail IMAP TLS Client & Nam A Bank Parser', () => {
  it('uses strict read-only IMAP commands (EXAMINE + BODY.PEEK[]) and never sends SELECT or STORE', async () => {
    const rawEmail = [
      'From: Nam A Bank <ebanking@namabank.com.vn>',
      'Subject: Thong bao bien dong so du',
      'Message-ID: <namabank-msg-101@namabank.com.vn>',
      'Authentication-Results: mx.google.com; dkim=pass header.d=namabank.com.vn; spf=pass',
      'Date: Sat, 26 Dec 2026 03:00:00 +0000',
      'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: quoted-printable',
      '',
      'Tai khoan: ****0000',
      'Chu tai khoan: CHU TAI KHOAN SHOP',
      'So tien giao dich: +99,964 VND',
      'Thoi gian: 26/12/2026 10:00',
    ].join('\r\n');

    const fake = createFakeImapSocket(rawEmail);
    const messages = await fetchImapMessages(
      {
        gmailAddress: 'shop@gmail.com',
        appPassword: 'abcd efgh ijkl mnop',
        imapHost: 'imap.gmail.com',
        imapPort: 993,
      },
      {
        sinceMs: Date.parse('2026-12-25T00:00:00Z'),
        socketFactory: async () => fake.socket,
      },
    );

    expect(fake.sentCommands.some((c) => c.includes('EXAMINE INBOX'))).toBe(true);
    expect(fake.sentCommands.some((c) => c.includes('BODY.PEEK[]'))).toBe(true);
    expect(fake.sentCommands.some((c) => /\bSELECT\b/i.test(c))).toBe(false);
    expect(fake.sentCommands.some((c) => /\bSTORE\b/i.test(c))).toBe(false);
    expect(messages).toHaveLength(1);

    const parsed = parseNamABankEmail(messages[0]);
    expect(parsed).not.toBeNull();
    expect(parsed?.amountVnd).toBe(99_964);
    expect(parsed?.authHeaderVerified).toBe(true);
    expect(parsed?.senderAddress).toBe('ebanking@namabank.com.vn');
    expect(parsed?.bankTimestampMs).toBe(Date.parse('2026-12-26T10:00:00+07:00'));
  });

  it('ignores outgoing debit notifications and rejects spoofed DKIM-failed credit alerts', async () => {
    const debitRaw = parseRawEmailMessage(
      '1',
      [
        'From: ebanking@namabank.com.vn',
        'Subject: Bien dong so du',
        'Authentication-Results: spf=pass; dkim=pass',
        'Content-Type: text/plain; charset=UTF-8',
        '',
        'Ghi no tai khoan ****0000: -150,000 VND',
      ].join('\r\n'),
    );
    expect(parseNamABankEmail(debitRaw)).toBeNull();

    const spoofRaw = parseRawEmailMessage(
      '2',
      [
        'From: ebanking@namabank.com.vn',
        'Subject: Bien dong so du',
        'Message-ID: <spoof-02@fake>',
        'Authentication-Results: mx.google.com; spf=pass; dkim=fail',
        'Content-Type: text/plain; charset=UTF-8',
        '',
        'Tai khoan: ****0000',
        'Chu tai khoan: CHU TAI KHOAN SHOP',
        'So tien giao dich: +100,000 VND',
      ].join('\r\n'),
    );
    const parsedSpoof = parseNamABankEmail(spoofRaw);
    expect(parsedSpoof?.authHeaderVerified).toBe(false);

    const ctx = createTestContext();
    await ctx.seedUser({ id: 'u1', email: 'u1@test.com', username: 'u1' });
    await createPaymentIntent(ctx.env.DB, {
      kind: 'wallet_topup',
      userId: 'u1',
      originalVnd: 100_000,
    });
    const res = await processIncomingBankEmail(ctx.env, parsedSpoof!);
    expect(res.status).toBe('spoof_rejected');
    expect(await getWalletBalance(ctx.env.DB, 'u1')).toBe(0);
  });
});
