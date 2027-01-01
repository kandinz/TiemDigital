import { deflateSync } from 'node:zlib';
import { encode } from 'uqr';

export const DEFAULT_VIETQR_BANK_CODE = '970428';
const DEFAULT_TARGET_SIZE_PX = 512;
const DEFAULT_BORDER_MODULES = 4;
const PNG_SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let bit = 0; bit < 8; bit += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

/** Tính mã kiểm tra CRC-32 chuẩn IEEE 802.3 cho chunk PNG. */
function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.byteLength; i += 1) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Đóng gói một trường dữ liệu theo định dạng TLV của chuẩn EMVCo. */
function formatTlv(id: string, value: string): string {
  return `${id}${String(value.length).padStart(2, '0')}${value}`;
}

/** Tính mã kiểm tra CRC-16/CCITT-FALSE cho chuỗi VietQR EMVCo. */
function crc16CcittFalse(input: string): string {
  let crc = 0xffff;
  for (let i = 0; i < input.length; i += 1) {
    crc ^= input.charCodeAt(i) << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

/** Đóng gói một chunk nhị phân hợp lệ của định dạng ảnh PNG. */
function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.byteLength);
  const view = new DataView(chunk.buffer, chunk.byteOffset, chunk.byteLength);
  view.setUint32(0, data.byteLength, false);
  for (let i = 0; i < 4; i += 1) {
    chunk[4 + i] = type.charCodeAt(i);
  }
  chunk.set(data, 8);
  view.setUint32(8 + data.byteLength, crc32(chunk.subarray(4, 8 + data.byteLength)), false);
  return chunk;
}

/** Tạo chuỗi VietQR EMVCo (NAPAS 247) điền sẵn số tiền và bỏ qua thẻ nội dung để giữ mặc định của app ngân hàng. */
export function buildVietQrPayload(params: {
  bankCode?: string;
  accountNumber: string;
  payableVnd: number;
}): string {
  const bankCode = (params.bankCode ?? DEFAULT_VIETQR_BANK_CODE).trim() || DEFAULT_VIETQR_BANK_CODE;
  const accountNumber = params.accountNumber.trim();
  if (!bankCode) {
    throw new Error('VietQR bank code must not be empty');
  }
  if (!accountNumber) {
    throw new Error('VietQR account number must not be empty');
  }
  if (!Number.isSafeInteger(params.payableVnd) || params.payableVnd <= 0) {
    throw new Error(`Invalid VietQR payable VND amount: ${params.payableVnd}`);
  }

  const beneficiary = formatTlv('00', bankCode) + formatTlv('01', accountNumber);
  const merchantAccount =
    formatTlv('00', 'A000000727') + formatTlv('01', beneficiary) + formatTlv('02', 'QRIBFTTA');
  const body =
    formatTlv('00', '01') +
    formatTlv('01', '12') +
    formatTlv('38', merchantAccount) +
    formatTlv('53', '704') +
    formatTlv('54', String(params.payableVnd)) +
    formatTlv('58', 'VN') +
    '6304';
  return body + crc16CcittFalse(body);
}

/** Kết xuất mã VietQR thành ảnh PNG RGB nền trắng có viền yên tĩnh ngay trong Worker để gửi trực tiếp qua Telegram. */
export function renderVietQrPng(params: {
  bankCode?: string;
  accountNumber: string;
  payableVnd: number;
  targetSizePx?: number;
  borderModules?: number;
}): ArrayBuffer {
  const payload = buildVietQrPayload(params);
  const borderModules = params.borderModules ?? DEFAULT_BORDER_MODULES;
  const targetSizePx = params.targetSizePx ?? DEFAULT_TARGET_SIZE_PX;
  const qr = encode(payload, { ecc: 'M', border: borderModules });

  const scale = Math.max(8, Math.ceil(targetSizePx / qr.size));
  const imageSize = qr.size * scale;
  const rowStride = 1 + imageSize * 3;
  const raw = new Uint8Array(imageSize * rowStride);
  const rowBuf = new Uint8Array(rowStride);

  for (let y = 0; y < qr.size; y += 1) {
    rowBuf[0] = 0;
    const qrRow = qr.data[y];
    for (let x = 0; x < qr.size; x += 1) {
      const color = qrRow?.[x] ? 0x00 : 0xff;
      const start = 1 + x * scale * 3;
      rowBuf.fill(color, start, start + scale * 3);
    }
    const baseRow = y * scale;
    for (let dy = 0; dy < scale; dy += 1) {
      raw.set(rowBuf, (baseRow + dy) * rowStride);
    }
  }

  const compressed = new Uint8Array(deflateSync(raw));
  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, imageSize, false);
  ihdrView.setUint32(4, imageSize, false);
  ihdr[8] = 8;
  ihdr[9] = 2;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const ihdrChunk = makePngChunk('IHDR', ihdr);
  const idatChunk = makePngChunk('IDAT', compressed);
  const iendChunk = makePngChunk('IEND', new Uint8Array(0));

  const totalLength =
    PNG_SIGNATURE.byteLength + ihdrChunk.byteLength + idatChunk.byteLength + iendChunk.byteLength;
  const output = new Uint8Array(totalLength);
  let offset = 0;
  output.set(PNG_SIGNATURE, offset);
  offset += PNG_SIGNATURE.byteLength;
  output.set(ihdrChunk, offset);
  offset += ihdrChunk.byteLength;
  output.set(idatChunk, offset);
  offset += idatChunk.byteLength;
  output.set(iendChunk, offset);

  return output.buffer.slice(output.byteOffset, output.byteOffset + output.byteLength);
}
