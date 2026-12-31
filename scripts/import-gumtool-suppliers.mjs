import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/** Bảng ánh xạ mã NCC từ GumTool sang adapter và nhóm chống mua trùng chuẩn của Tiệm Digital. */
const SUPPLIER_ADAPTER_MAP = {
  storebat: { adapterKey: 'storebat', capabilityGroup: 'key_and_lookup' },
  prodseller: { adapterKey: 'prodseller', capabilityGroup: 'key_no_lookup' },
  aitools: { adapterKey: 'aitoolify', capabilityGroup: 'key_and_lookup' },
  shotix1shop: { adapterKey: 'aitools', capabilityGroup: 'key_and_lookup' },
  shopmickey: { adapterKey: 'aitools', capabilityGroup: 'key_and_lookup' },
  tdsreseller: { adapterKey: 'tdsreseller', capabilityGroup: 'key_no_lookup' },
  daiphuc: { adapterKey: 'daiphuc', capabilityGroup: 'key_no_lookup' },
  bite: { adapterKey: 'bite', capabilityGroup: 'key_and_lookup' },
  aiverse: { adapterKey: 'aiverse', capabilityGroup: 'no_key_no_lookup' },
  primedigital: { adapterKey: 'primedigital', capabilityGroup: 'key_no_lookup' },
  fatcatstore: { adapterKey: 'fatcatstore', capabilityGroup: 'key_no_lookup' },
  fishymarket: { adapterKey: 'fishymarket', capabilityGroup: 'no_key_with_lookup' },
  taphoabanlo: { adapterKey: 'taphoabanlo', capabilityGroup: 'no_key_with_lookup' },
  hylehubstore: { adapterKey: 'hylehubstore', capabilityGroup: 'no_key_with_lookup' },
  chodaumoi: { adapterKey: 'chodaumoi', capabilityGroup: 'no_key_with_lookup' },
  shopnguyenanh: { adapterKey: 'shopnguyenanh', capabilityGroup: 'no_key_with_lookup' },
  kaigubai: { adapterKey: 'kaigubai', capabilityGroup: 'key_and_lookup' },
  digitalcore: { adapterKey: 'digitalcore', capabilityGroup: 'no_key_with_lookup' },
  pandoradigital: { adapterKey: 'pandoradigital', capabilityGroup: 'key_and_lookup' },
  prastyaneki: { adapterKey: 'prastyaneki', capabilityGroup: 'no_key_with_lookup' },
  apisieure68: { adapterKey: 'apisieure68', capabilityGroup: 'key_and_lookup' },
  phuongai: { adapterKey: 'phuongai', capabilityGroup: 'key_and_lookup' },
  chipitishop: { adapterKey: 'chipitishop', capabilityGroup: 'key_and_lookup' },
};

function readEnvValue(envPath, key) {
  const content = readFileSync(envPath, 'utf8');
  const match = content.match(new RegExp(`^${key}=(.*)$`, 'm'));
  return match ? match[1].trim().replace(/^["']|["']$/g, '') : '';
}

function bytesToBase64(bytes) {
  return Buffer.from(bytes).toString('base64');
}

/** Mã hóa API key theo đúng chuẩn AES-256-GCM (v1:<iv_b64>:<ct_b64>) của workers/lib/crypto.ts. */
async function encryptSecret(plaintext, deliveryKey) {
  const encodedKey = new TextEncoder().encode(deliveryKey);
  const digest = await crypto.subtle.digest('SHA-256', encodedKey);
  const key = await crypto.subtle.importKey('raw', digest, { name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
  ]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encodedText = new TextEncoder().encode(plaintext);
  const cipherBuffer = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encodedText);
  return `v1:${bytesToBase64(iv)}:${bytesToBase64(new Uint8Array(cipherBuffer))}`;
}

async function queryD1({ accountId, token, databaseId, sql, params = [] }) {
  const url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database/${databaseId}/query`;
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ sql, params }),
  });
  const data = await response.json();
  if (!data.success) {
    throw new Error(`D1 query failed: ${JSON.stringify(data.errors)}`);
  }
  return data.result?.[0]?.results ?? [];
}

/** Đồng bộ toàn bộ nhà cung cấp từ D1 của GumTool sang D1 production của Tiệm Digital (không ghi lộ key). */
async function main() {
  const deliveryKey = process.env.DELIVERY_KEY?.trim() ?? '';
  if (deliveryKey.length < 16) {
    throw new Error('DELIVERY_KEY environment variable (>= 16 chars) is required');
  }

  const gumToolRoot = resolve(process.env.GUMTOOL_ROOT || 'D:/Project/Gum/GumTool');
  const tiemDigitalRoot = process.cwd();

  // Bước 1: Đọc thông tin kết nối D1 từ .env và cấu hình dự án (không hardcode secrets).
  const gumToken = readEnvValue(resolve(gumToolRoot, '.env'), 'CLOUDFLARE_API_TOKEN');
  const gumAccountId = readEnvValue(resolve(gumToolRoot, '.env'), 'CLOUDFLARE_ACCOUNT_ID');
  const gumWrangler = readFileSync(resolve(gumToolRoot, 'wrangler.toml'), 'utf8');
  const gumDbId = gumWrangler.match(/database_id\s*=\s*["']([^"']+)["']/)?.[1]?.trim();

  const tdToken = readEnvValue(resolve(tiemDigitalRoot, '.env'), 'CLOUDFLARE_API_TOKEN');
  const tdAccountId = readEnvValue(resolve(tiemDigitalRoot, '.env'), 'CLOUDFLARE_ACCOUNT_ID');
  const tdWrangler = JSON.parse(readFileSync(resolve(tiemDigitalRoot, 'wrangler.worker.jsonc'), 'utf8'));
  const tdDbId = tdWrangler.env?.production?.d1_databases?.[0]?.database_id;

  if (!gumToken || !gumAccountId || !gumDbId) {
    throw new Error('Missing GumTool Cloudflare D1 credentials in .env / wrangler.toml');
  }
  if (!tdToken || !tdAccountId || !tdDbId) {
    throw new Error('Missing TiemDigital Cloudflare D1 credentials in .env / wrangler.worker.jsonc');
  }

  // Bước 2: Đọc danh sách nhà cung cấp MMO từ D1 của GumTool.
  const providers = await queryD1({
    accountId: gumAccountId,
    token: gumToken,
    databaseId: gumDbId,
    sql: `SELECT id, name, base_url, api_key, is_active, sort_order, bot_url, badge_color
          FROM mmo_providers
          ORDER BY sort_order ASC, id ASC`,
  });

  if (providers.length === 0) {
    throw new Error('No providers found in GumTool mmo_providers table');
  }

  // Bước 3: Mã hóa AES-256-GCM từng API key và upsert vào bảng suppliers của Tiệm Digital.
  const nowMs = Date.now();
  const summary = [];

  for (const provider of providers) {
    const code = String(provider.id).trim().toLowerCase();
    const mapping = SUPPLIER_ADAPTER_MAP[code];
    if (!mapping) {
      throw new Error(`No adapter mapping defined for GumTool provider code: ${code}`);
    }
    const rawKey = typeof provider.api_key === 'string' ? provider.api_key.trim() : '';
    const encryptedKey = rawKey ? await encryptSecret(rawKey, deliveryKey) : null;
    const id = `sup_${code.replace(/[^a-z0-9_]/g, '_')}`;
    const baseUrl = String(provider.base_url ?? '').trim().replace(/\/+$/, '');
    const isActive = provider.is_active ? 1 : 0;
    const sortOrder = Number(provider.sort_order ?? 0) || 0;

    await queryD1({
      accountId: tdAccountId,
      token: tdToken,
      databaseId: tdDbId,
      sql: `INSERT INTO suppliers (
              id, code, name, adapter_key, capability_group, base_url, api_key_encrypted,
              bot_url, badge_color, sort_order,
              balance_vnd, low_balance_threshold_vnd, retry_on_timeout, is_active, created_at, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 0, 200000, 0, ?11, ?12, ?12)
            ON CONFLICT(code) DO UPDATE SET
              name = excluded.name,
              adapter_key = excluded.adapter_key,
              capability_group = excluded.capability_group,
              base_url = excluded.base_url,
              api_key_encrypted = COALESCE(excluded.api_key_encrypted, suppliers.api_key_encrypted),
              bot_url = excluded.bot_url,
              badge_color = excluded.badge_color,
              sort_order = excluded.sort_order,
              is_active = excluded.is_active,
              updated_at = excluded.updated_at`,
      params: [
        id,
        code,
        String(provider.name ?? code).trim(),
        mapping.adapterKey,
        mapping.capabilityGroup,
        baseUrl,
        encryptedKey,
        provider.bot_url ? String(provider.bot_url).trim() : null,
        provider.badge_color ? String(provider.badge_color).trim() : null,
        sortOrder,
        isActive,
        nowMs,
      ],
    });

    summary.push({
      code,
      name: String(provider.name ?? code).trim(),
      adapter_key: mapping.adapterKey,
      has_key: Boolean(encryptedKey),
      is_active: Boolean(isActive),
    });
  }

  console.log(`Imported ${summary.length} suppliers into TiemDigital production D1:`);
  console.table(summary);
}

main().catch((err) => {
  console.error('Supplier import failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
