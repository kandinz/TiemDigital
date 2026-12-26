import type { ParsedBankEmail } from './provider.ts';
import type { RawImapMessage } from './imap.ts';

function extractSenderEmail(fromHeader: string): string {
  const bracketMatch = fromHeader.match(/<([^>]+)>/);
  if (bracketMatch) {
    return bracketMatch[1].trim().toLowerCase();
  }
  const emailMatch = fromHeader.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
  return emailMatch ? emailMatch[0].trim().toLowerCase() : fromHeader.trim().toLowerCase();
}

function isAuthResultsVerified(authHeader: string): boolean {
  if (!authHeader) return false;
  const lower = authHeader.toLowerCase();
  return /\bspf=pass\b/.test(lower) && /\bdkim=pass\b/.test(lower);
}

function parseVndAmount(body: string): number | null {
  const normalized = body.replace(/\u00a0/g, ' ');
  const isOutgoingOnly =
    /(?:ghi\s*n[oợ]|r[uú]t\s*ti[eề]n|tr[uừ]\s*ti[eề]n|bi[eế]n\s*đ[oộ]ng\s*:\s*-)/i.test(normalized) &&
    !/\+\s*[\d.,]+\s*(?:VND|VNĐ|đ|d\b)/i.test(normalized);
  if (isOutgoingOnly) {
    return null;
  }

  const patterns = [
    /(?:s[oố]\s*ti[eề]n(?:\s*giao\s*d[iị]ch)?|bi[eế]n\s*đ[oộ]ng|ph[aá]t\s*sinh\s*c[oó]|ps\s*c[oó]|credit|amount)\s*[:\-]?\s*\+?\s*([\d.,]{3,18})\s*(?:VND|VNĐ|đ|d\b)?/i,
    /\+\s*([\d.,]{3,18})\s*(?:VND|VNĐ|đ)\b/i,
  ];

  for (const pattern of patterns) {
    const match = normalized.match(pattern);
    if (!match) continue;
    const digits = match[1].replace(/[.,]/g, '');
    const amount = Number.parseInt(digits, 10);
    if (Number.isInteger(amount) && amount > 0) {
      return amount;
    }
  }
  return null;
}

function parseVietnamTimestampMs(body: string, dateHeader: string): number {
  const patterns = [
    /(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?/,
    /(\d{1,2}):(\d{2})(?::(\d{2}))?\s+(\d{1,2})\/(\d{1,2})\/(\d{4})/,
  ];

  const first = body.match(patterns[0]);
  if (first) {
    const [, dd, mm, yyyy, hh, min, sec] = first;
    const iso = `${yyyy}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}T${hh.padStart(2, '0')}:${min}:${sec ?? '00'}+07:00`;
    const parsed = Date.parse(iso);
    if (Number.isFinite(parsed)) return parsed;
  }

  const second = body.match(patterns[1]);
  if (second) {
    const [, hh, min, sec, dd, mm, yyyy] = second;
    const iso = `${yyyy}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}T${hh.padStart(2, '0')}:${min}:${sec ?? '00'}+07:00`;
    const parsed = Date.parse(iso);
    if (Number.isFinite(parsed)) return parsed;
  }

  const headerTime = Date.parse(dateHeader);
  return Number.isFinite(headerTime) ? headerTime : Date.now();
}

function extractAccountMasked(body: string): string {
  const match = body.match(/(?:t[aà]i\s*kho[aả]n|stk|account(?:\s*no\.?)?)\s*[:\-]?\s*([*xX\d]{4,20})/i);
  return match ? match[1].trim() : '';
}

function extractAccountName(body: string): string {
  const match = body.match(/(?:ch[uủ]\s*t[aà]i\s*kho[aả]n|t[eê]n\s*(?:tk|kh[aá]ch\s*h[aà]ng)|account\s*name)\s*[:\-]\s*([^\r\n]{2,80})/i);
  return match ? match[1].trim().toUpperCase() : '';
}

/**
 * Phân tích email biến động số dư Nam A Bank (bỏ qua giao dịch tiền ra và mail không chứa biến động tiền vào).
 * Giữ lại email thiếu SPF/DKIM pass với authHeaderVerified=false để tầng payments ghi log cảnh báo giả mạo.
 */
export function parseNamABankEmail(message: RawImapMessage): ParsedBankEmail | null {
  const combined = `${message.subject}\n${message.textBody}`;
  const amountVnd = parseVndAmount(combined);
  if (!amountVnd) {
    return null;
  }

  const senderAddress = extractSenderEmail(message.headers.from ?? '');
  const authHeaderVerified = isAuthResultsVerified(message.headers['authentication-results'] ?? '');
  const externalMessageId =
    (message.headers['message-id'] ?? '').replace(/[<>]/g, '').trim() || `imap_uid_${message.uid}`;

  return {
    source: 'gmail_namabank',
    externalMessageId,
    senderAddress,
    authHeaderVerified,
    accountNumberMasked: extractAccountMasked(combined),
    accountName: extractAccountName(combined),
    amountVnd,
    bankTimestampMs: parseVietnamTimestampMs(combined, message.headers.date ?? ''),
    subject: message.subject,
    rawExcerpt: message.textBody.slice(0, 500),
  };
}
