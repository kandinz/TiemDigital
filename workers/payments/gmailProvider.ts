import type { NamABankPublicConfig, NamABankSecretConfig } from '../types.ts';
import type { ParsedBankEmail, PaymentMailProvider } from './provider.ts';
import { fetchImapMessages, testImapConnection, type ImapSocketFactory } from './imap.ts';
import { parseNamABankEmail } from './namABank.ts';

/**
 * Khởi tạo PaymentMailProvider đọc hộp thư Gmail qua IMAP TLS chỉ đọc cho biến động số dư Nam A Bank.
 */
export function createGmailNamABankProvider(socketFactory?: ImapSocketFactory): PaymentMailProvider {
  return {
    id: 'gmail-namabank-imap',
    async fetchRecentMessages(
      _publicConfig: NamABankPublicConfig,
      secretConfig: NamABankSecretConfig,
    ): Promise<ParsedBankEmail[]> {
      const rawMessages = await fetchImapMessages(secretConfig, { socketFactory });
      const parsed: ParsedBankEmail[] = [];
      for (const message of rawMessages) {
        const entry = parseNamABankEmail(message);
        if (entry) {
          parsed.push(entry);
        }
      }
      return parsed;
    },
    async testConnection(secretConfig: NamABankSecretConfig) {
      return testImapConnection(secretConfig, socketFactory);
    },
  };
}
