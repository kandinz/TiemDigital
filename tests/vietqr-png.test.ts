import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  buildVietQrPayload,
  DEFAULT_VIETQR_BANK_CODE,
  renderVietQrPng,
} from '../workers/lib/vietqrPng.ts';

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function computeCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.byteLength; i += 1) {
    crc ^= bytes[i];
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 1) !== 0 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function parsePngChunks(bytes: Uint8Array): Array<{ type: string; data: Uint8Array; crcValid: boolean }> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const chunks: Array<{ type: string; data: Uint8Array; crcValid: boolean }> = [];
  let offset = 8;
  while (offset < bytes.byteLength) {
    const length = view.getUint32(offset, false);
    const type = String.fromCharCode(
      bytes[offset + 4],
      bytes[offset + 5],
      bytes[offset + 6],
      bytes[offset + 7],
    );
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    const storedCrc = view.getUint32(offset + 8 + length, false);
    const computedCrc = computeCrc32(bytes.subarray(offset + 4, offset + 8 + length));
    chunks.push({ type, data, crcValid: storedCrc === computedCrc });
    offset += 12 + length;
  }
  return chunks;
}

describe('VietQR EMVCo payload & PNG renderer', () => {
  it('matches official EMVCo VietQR test vectors byte-for-byte', () => {
    expect(
      buildVietQrPayload({
        bankCode: '970428',
        accountNumber: '0123452867',
        payableVnd: 198991,
      }),
    ).toBe(
      '00020101021238540010A00000072701240006970428011001234528670208QRIBFTTA530370454061989915802VN6304DEE2',
    );

    expect(
      buildVietQrPayload({
        bankCode: '970436',
        accountNumber: '0123456789',
        payableVnd: 50000,
      }),
    ).toBe(
      '00020101021238540010A00000072701240006970436011001234567890208QRIBFTTA53037045405500005802VN630458CE',
    );
  });

  it('defaults bank code to Nam A Bank, omits tag 62, and rejects invalid input', () => {
    const payload = buildVietQrPayload({
      accountNumber: '0123452867',
      payableVnd: 198991,
    });
    expect(payload).toContain(`0006${DEFAULT_VIETQR_BANK_CODE}`);
    expect(payload).toContain('5802VN6304');
    expect(payload).not.toContain('5802VN62');

    expect(() =>
      buildVietQrPayload({ bankCode: '970428', accountNumber: '   ', payableVnd: 50000 }),
    ).toThrow(/account number/i);
    expect(() =>
      buildVietQrPayload({ bankCode: '970428', accountNumber: '0123456789', payableVnd: 0 }),
    ).toThrow(/amount/i);
    expect(() =>
      buildVietQrPayload({ bankCode: '970428', accountNumber: '0123456789', payableVnd: 10.5 }),
    ).toThrow(/amount/i);
  });

  it('renders a valid RGB PNG with white quiet zone and black QR modules', () => {
    const buffer = renderVietQrPng({
      bankCode: '970428',
      accountNumber: '0123452867',
      payableVnd: 198991,
    });
    const bytes = new Uint8Array(buffer);

    expect(Array.from(bytes.subarray(0, 8))).toEqual(PNG_SIGNATURE);

    const chunks = parsePngChunks(bytes);
    expect(chunks.map((chunk) => chunk.type)).toEqual(['IHDR', 'IDAT', 'IEND']);
    expect(chunks.every((chunk) => chunk.crcValid)).toBe(true);

    const ihdrView = new DataView(
      chunks[0].data.buffer,
      chunks[0].data.byteOffset,
      chunks[0].data.byteLength,
    );
    const width = ihdrView.getUint32(0, false);
    const height = ihdrView.getUint32(4, false);
    expect(width).toBe(height);
    expect(width).toBeGreaterThanOrEqual(512);
    expect(chunks[0].data[8]).toBe(8);
    expect(chunks[0].data[9]).toBe(2);

    const inflated = new Uint8Array(inflateSync(chunks[1].data));
    const rowStride = 1 + width * 3;
    expect(inflated.byteLength).toBe(height * rowStride);

    // Kiểm tra viền trên/trái là màu trắng thuần (255, 255, 255).
    expect(inflated[0]).toBe(0);
    expect(Array.from(inflated.subarray(1, 4))).toEqual([255, 255, 255]);
    const bottomLeftOffset = (height - 1) * rowStride + 1;
    expect(Array.from(inflated.subarray(bottomLeftOffset, bottomLeftOffset + 3))).toEqual([
      255, 255, 255,
    ]);

    let foundBlackModule = false;
    for (let y = 0; y < height && !foundBlackModule; y += 1) {
      const rowOffset = y * rowStride;
      for (let x = 0; x < width; x += 1) {
        const px = rowOffset + 1 + x * 3;
        if (inflated[px] === 0 && inflated[px + 1] === 0 && inflated[px + 2] === 0) {
          foundBlackModule = true;
          break;
        }
      }
    }
    expect(foundBlackModule).toBe(true);
  });
});
