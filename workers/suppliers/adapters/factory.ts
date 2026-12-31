import type { SupplierCapabilityGroup } from '../../types.ts';
import type {
  SupplierAdapter,
  SupplierAdapterContext,
  SupplierBalanceResult,
  SupplierCatalogItem,
  SupplierOrderParams,
  SupplierOrderResult,
  SupplierQuoteResult,
} from '../registry.ts';
import {
  convertToVnd,
  fetchSupplierJson,
  fetchSupplierResponse,
  joinSupplierUrl,
  normalizeDeliveredPayloads,
} from './http.ts';

export type AuthPlacement = 'header' | 'bearer' | 'query';
export type PurchaseKeyPlacement =
  | { kind: 'header'; name: string }
  | { kind: 'body'; name: string }
  | { kind: 'none' };

export interface RestSupplierSpec {
  adapterKey: string;
  capabilityGroup: SupplierCapabilityGroup;
  hasHistoryApi?: boolean;
  defaultCurrency: 'VND' | 'USD' | 'USDT' | 'IDR';
  authPlacement: AuthPlacement;
  authKeyName: string;
  productsPath: string;
  balancePath: string;
  balanceMethod?: 'GET' | 'POST';
  orderPath: string;
  orderDetailPath?: (orderId: string) => string;
  ordersListPath?: string;
  purchaseKeyPlacement: PurchaseKeyPlacement;
  productIdField?: string;
  numericProductId?: boolean;
  quantityField?: string;
  emailField?: 'email' | 'customer_email' | 'inputs_emails' | 'none';
  extraHeaders?: (apiKey: string) => Record<string, string>;
  extraOrderFields?: Record<string, unknown>;
}

function asArray(data: Record<string, unknown>, keys: string[]): Array<Record<string, unknown>> {
  if (Array.isArray(data)) return data as Array<Record<string, unknown>>;
  for (const key of keys) {
    const val = data[key];
    if (Array.isArray(val)) return val as Array<Record<string, unknown>>;
    if (val && typeof val === 'object') {
      const nested = (val as Record<string, unknown>).items ?? (val as Record<string, unknown>).orders ?? (val as Record<string, unknown>).products ?? (val as Record<string, unknown>).data;
      if (Array.isArray(nested)) return nested as Array<Record<string, unknown>>;
    }
  }
  return [];
}

function buildAuth(spec: RestSupplierSpec, ctx: SupplierAdapterContext, withJson = false) {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (withJson) {
    headers['Content-Type'] = 'application/json';
  }
  if (spec.authPlacement === 'bearer' && ctx.apiKey) {
    headers.Authorization = ctx.apiKey.startsWith('Bearer ') ? ctx.apiKey : `Bearer ${ctx.apiKey}`;
  } else if (spec.authPlacement === 'header' && ctx.apiKey) {
    headers[spec.authKeyName] = ctx.apiKey;
  }
  if (spec.extraHeaders && ctx.apiKey) {
    Object.assign(headers, spec.extraHeaders(ctx.apiKey));
  }
  return headers;
}

function withQueryAuth(spec: RestSupplierSpec, ctx: SupplierAdapterContext, path: string): string {
  const url = joinSupplierUrl(ctx.baseUrl, path);
  if (spec.authPlacement !== 'query' || !ctx.apiKey) {
    return url;
  }
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}${encodeURIComponent(spec.authKeyName)}=${encodeURIComponent(ctx.apiKey)}`;
}

/** Phân tích giá trị số an toàn từ JSON NCC (bỏ ký tự $ và khoảng trắng đầu/cuối). */
function parseNumeric(value: unknown): number {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : Number.NaN;
  }
  if (typeof value === 'string') {
    const cleaned = value.trim().replace(/^\$\s*/, '').replace(/,/g, '');
    if (!cleaned) return Number.NaN;
    const num = Number(cleaned);
    return Number.isFinite(num) ? num : Number.NaN;
  }
  return Number.NaN;
}

function extractUnitPriceAndCurrency(
  item: Record<string, unknown>,
  defaultCurrency: string,
  rootCurrency?: string,
): { originalPrice: number; currency: string; originalPriceUsd: number | null; explicitVndPrice: number } {
  const priceObj = item.price && typeof item.price === 'object' ? (item.price as Record<string, unknown>) : null;
  const rawPrice = parseNumeric(
    priceObj?.amount ??
      item.your_cost ??
      item.price_vnd ??
      item.price_usdt ??
      item.price_usd ??
      item.unit_price ??
      item.pricing ??
      item.walletPricing ??
      item.cost ??
      item.list_price ??
      item.base_price ??
      item.price ??
      item.priceFrom,
  );
  const currency = String(
    priceObj?.currency ??
      item.walletCurrency ??
      item.currency ??
      rootCurrency ??
      (item.price_vnd !== undefined
        ? 'VND'
        : item.price_usdt !== undefined
          ? 'USDT'
          : item.price_usd !== undefined
            ? 'USD'
            : defaultCurrency),
  )
    .trim()
    .toUpperCase();
  const originalPrice = Number.isFinite(rawPrice) ? rawPrice : 0;

  const explicitUsd = parseNumeric(item.price_usd ?? item.priceUsd ?? item.usd_price ?? item.usdPrice);
  const originalPriceUsd =
    currency === 'USD' || currency === 'USDT'
      ? originalPrice > 0
        ? originalPrice
        : null
      : Number.isFinite(explicitUsd) && explicitUsd > 0
        ? explicitUsd
        : null;

  const explicitVnd =
    currency === 'VND' || currency === 'VNĐ'
      ? originalPrice
      : parseNumeric(item.price_vnd ?? item.priceVnd);
  const explicitVndPrice = Number.isFinite(explicitVnd) && explicitVnd > 0 ? explicitVnd : 0;

  return { originalPrice, currency, originalPriceUsd, explicitVndPrice };
}

function extractStockAndAvailability(item: Record<string, unknown>): {
  stockCount: number | null;
  available: boolean;
} {
  const availability =
    item.availability && typeof item.availability === 'object'
      ? (item.availability as Record<string, unknown>)
      : undefined;
  const stats =
    item.stats && typeof item.stats === 'object' ? (item.stats as Record<string, unknown>) : undefined;

  const statusLower = String(item.status ?? '').trim().toLowerCase();
  const explicitlyOutOfStock =
    item.in_stock === false ||
    item.inStock === false ||
    item.out_of_stock === true ||
    item.outOfStock === true ||
    item.is_available === false ||
    statusLower === 'out_of_stock';

  if (!explicitlyOutOfStock && (item.is_unlimited === true || item.isUnlimited === true)) {
    return { stockCount: null, available: true };
  }

  const candidates = [
    availability?.count,
    availability?.stock,
    availability?.available,
    stats?.available,
    stats?.stock,
    item.stock_count,
    item.stockCount,
    item.stock_quantity,
    item.stockQuantity,
    item.stock,
    item.available_stock,
    item.availableStock,
    item.quantity,
    item.qty,
    item.remaining,
  ];

  let stockCount: number | null = null;
  let availableFromFlag: boolean | null = null;

  for (const candidate of candidates) {
    if (candidate === undefined || candidate === null || candidate === '') continue;
    if (typeof candidate === 'boolean') {
      if (availableFromFlag === null) {
        availableFromFlag = candidate;
      }
      continue;
    }
    const num = parseNumeric(candidate);
    if (Number.isFinite(num)) {
      stockCount = Math.max(0, Math.floor(num));
      break;
    }
  }

  let available: boolean;
  if (explicitlyOutOfStock) {
    available = false;
  } else if (stockCount !== null) {
    available = stockCount > 0;
  } else if (availableFromFlag !== null) {
    available = availableFromFlag;
  } else {
    available = true;
  }

  if (!available) {
    return { stockCount: 0, available: false };
  }
  return { stockCount, available: true };
}

function pickNonEmptyString(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === 'string' && value.trim().length > 0) {
      return value.trim();
    }
  }
  return undefined;
}

/** Phân tích chuỗi/số số dư NCC kèm phát hiện ký hiệu tiền tệ và dấu phân cách hàng nghìn. */
function parseBalanceNumeric(
  value: unknown,
  fallbackCurrency?: string,
): { amount: number; currencyHint: string | null } | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? { amount: value, currencyHint: null } : null;
  }
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.replace(/\u00a0/g, ' ').trim();
  if (!trimmed) return null;

  let currencyHint: string | null = null;
  if (/\bUSDT\b/i.test(trimmed)) {
    currencyHint = 'USDT';
  } else if (/\bUSD\b/i.test(trimmed) || trimmed.includes('$')) {
    currencyHint = 'USD';
  } else if (/\bVN[DĐ]\b/i.test(trimmed) || trimmed.includes('₫') || /\d\s*đ$/i.test(trimmed)) {
    currencyHint = 'VND';
  } else if (/\bIDR\b/i.test(trimmed) || /^rp\.?\s*/i.test(trimmed)) {
    currencyHint = 'IDR';
  }

  let cleaned = trimmed
    .replace(/\b(USDT|USD|VND|VNĐ|IDR)\b/gi, '')
    .replace(/^rp\.?\s*/i, '')
    .replace(/[$₫]/g, '')
    .replace(/đ$/i, '')
    .replace(/\s+/g, '');
  if (!cleaned || !/^[+-]?[\d.,]+$/.test(cleaned)) {
    return null;
  }

  const effectiveCurrency = (currencyHint ?? fallbackCurrency ?? '').toUpperCase();
  const dotCount = (cleaned.match(/\./g) ?? []).length;
  const commaCount = (cleaned.match(/,/g) ?? []).length;

  if (dotCount > 1 && commaCount === 0) {
    cleaned = cleaned.replace(/\./g, '');
  } else if (dotCount === 1 && commaCount === 0) {
    const [, frac = ''] = cleaned.split('.');
    if (frac.length === 3 && (effectiveCurrency === 'VND' || effectiveCurrency === 'IDR')) {
      cleaned = cleaned.replace('.', '');
    }
  } else if (commaCount > 0 && dotCount > 0) {
    const lastComma = cleaned.lastIndexOf(',');
    const lastDot = cleaned.lastIndexOf('.');
    if (lastComma > lastDot) {
      cleaned = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      cleaned = cleaned.replace(/,/g, '');
    }
  } else if (commaCount > 0 && dotCount === 0) {
    const parts = cleaned.split(',');
    const lastPart = parts[parts.length - 1] ?? '';
    if (parts.length === 2 && lastPart.length > 0 && lastPart.length <= 2) {
      cleaned = cleaned.replace(',', '.');
    } else {
      cleaned = cleaned.replace(/,/g, '');
    }
  }

  const num = Number(cleaned);
  return Number.isFinite(num) ? { amount: num, currencyHint } : null;
}

const EXPLICIT_VND_BALANCE_KEYS = [
  'balanceVnd',
  'balance_vnd',
  'vnd_balance',
  'vndBalance',
  'wallet_balance_vnd',
  'walletBalanceVnd',
];

const EXPLICIT_FOREIGN_BALANCE_KEYS: ReadonlyArray<{ key: string; currency: 'USD' | 'USDT' | 'IDR' }> = [
  { key: 'balanceUsd', currency: 'USD' },
  { key: 'balance_usd', currency: 'USD' },
  { key: 'usd_balance', currency: 'USD' },
  { key: 'usdBalance', currency: 'USD' },
  { key: 'wallet_balance_usd', currency: 'USD' },
  { key: 'walletBalanceUsd', currency: 'USD' },
  { key: 'balanceUsdt', currency: 'USDT' },
  { key: 'balance_usdt', currency: 'USDT' },
  { key: 'usdt_balance', currency: 'USDT' },
  { key: 'usdtBalance', currency: 'USDT' },
  { key: 'balanceIdr', currency: 'IDR' },
  { key: 'balance_idr', currency: 'IDR' },
  { key: 'idr_balance', currency: 'IDR' },
  { key: 'idrBalance', currency: 'IDR' },
];

const GENERIC_BALANCE_KEYS = [
  'available_balance',
  'availableBalance',
  'wallet_balance',
  'walletBalance',
  'current_balance',
  'currentBalance',
  'total_balance',
  'totalBalance',
  'balance',
  'credit',
  'credits',
  'funds',
  'money',
  'sodu',
  'so_du',
];

const SUB_OBJECT_AMOUNT_KEYS = ['available', 'amount', 'value', 'total'];

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function readCurrencyField(obj: Record<string, unknown>): string | null {
  const raw = pickNonEmptyString(
    obj.walletCurrency,
    obj.wallet_currency,
    obj.currency,
    obj.currencyCode,
    obj.currency_code,
    obj.unit,
  );
  return raw ? raw.toUpperCase() : null;
}

/** Trích xuất số dư và đơn vị tiền tệ gốc từ nhiều cấu trúc JSON trả về khác nhau của nhà cung cấp. */
function extractBalanceFromPayload(
  data: Record<string, unknown>,
  defaultCurrency: string,
  ctx: SupplierAdapterContext,
): SupplierBalanceResult {
  const statusStr = String(data.status ?? '').trim().toLowerCase();
  if (
    data.success === false ||
    data.ok === false ||
    statusStr === 'error' ||
    statusStr === 'fail' ||
    statusStr === 'failed'
  ) {
    return {
      ok: false,
      balanceVnd: 0,
      error: pickNonEmptyString(data.error, data.message, data.msg) ?? 'Supplier rejected balance request',
    };
  }

  const wrappers: Record<string, unknown>[] = [];
  const pushWrapper = (obj: unknown) => {
    if (isPlainObject(obj) && !wrappers.includes(obj)) wrappers.push(obj);
  };
  pushWrapper(data);
  pushWrapper(data.data);
  pushWrapper(data.result);

  let rootCurrency: string | null = null;
  for (const w of wrappers) {
    const found = readCurrencyField(w);
    if (found) {
      rootCurrency = found;
      break;
    }
  }

  const seen = new Set<Record<string, unknown>>();
  const containers: Array<{ obj: Record<string, unknown>; allowAmountKeys: boolean }> = [];
  const addContainer = (obj: unknown, allowAmountKeys: boolean) => {
    if (!isPlainObject(obj) || seen.has(obj)) return;
    seen.add(obj);
    containers.push({ obj, allowAmountKeys });
  };

  for (const w of wrappers) {
    addContainer(w, false);
    addContainer(w.balance, true);
    addContainer(w.wallet, true);
    if (Array.isArray(w.balances)) {
      for (const entry of w.balances) addContainer(entry, true);
    } else {
      addContainer(w.balances, true);
    }
    for (const key of ['account', 'user', 'reseller', 'partner', 'profile', 'me']) {
      const sub = w[key];
      if (isPlainObject(sub)) {
        addContainer(sub, false);
        addContainer(sub.wallet, true);
        addContainer(sub.balance, true);
      }
    }
  }

  let explicitVnd: number | null = null;
  let explicitForeign: { amount: number; currency: 'USD' | 'USDT' | 'IDR' } | null = null;
  let genericMatch: { amount: number; currency: string } | null = null;

  for (const { obj, allowAmountKeys } of containers) {
    const containerCurrency = readCurrencyField(obj);
    const fallbackCurrency = containerCurrency ?? rootCurrency ?? defaultCurrency;

    if (explicitVnd === null) {
      for (const key of EXPLICIT_VND_BALANCE_KEYS) {
        if (!(key in obj)) continue;
        const parsed = parseBalanceNumeric(obj[key], 'VND');
        if (parsed) {
          explicitVnd = parsed.amount;
          break;
        }
      }
    }

    if (!explicitForeign) {
      for (const entry of EXPLICIT_FOREIGN_BALANCE_KEYS) {
        if (!(entry.key in obj)) continue;
        const parsed = parseBalanceNumeric(obj[entry.key], entry.currency);
        if (parsed) {
          explicitForeign = { amount: parsed.amount, currency: entry.currency };
          break;
        }
      }
    }

    if (!genericMatch) {
      for (const key of GENERIC_BALANCE_KEYS) {
        if (!(key in obj) || isPlainObject(obj[key])) continue;
        const parsed = parseBalanceNumeric(obj[key], fallbackCurrency);
        if (parsed) {
          genericMatch = {
            amount: parsed.amount,
            currency: (containerCurrency ?? parsed.currencyHint ?? rootCurrency ?? defaultCurrency).toUpperCase(),
          };
          break;
        }
      }
    }

    if (!genericMatch && (allowAmountKeys || containerCurrency !== null)) {
      for (const key of SUB_OBJECT_AMOUNT_KEYS) {
        if (!(key in obj) || isPlainObject(obj[key])) continue;
        const parsed = parseBalanceNumeric(obj[key], fallbackCurrency);
        if (parsed) {
          genericMatch = {
            amount: parsed.amount,
            currency: (containerCurrency ?? parsed.currencyHint ?? rootCurrency ?? defaultCurrency).toUpperCase(),
          };
          break;
        }
      }
    }
  }

  if (explicitVnd !== null && explicitForeign) {
    return {
      ok: true,
      balanceVnd: Math.max(0, Math.round(explicitVnd)),
      originalBalance: Math.max(0, explicitForeign.amount),
      currency: explicitForeign.currency,
    };
  }
  if (explicitVnd !== null) {
    const amount = Math.max(0, Math.round(explicitVnd));
    return { ok: true, balanceVnd: amount, originalBalance: amount, currency: 'VND' };
  }
  if (explicitForeign) {
    const amount = Math.max(0, explicitForeign.amount);
    return {
      ok: true,
      balanceVnd: convertToVnd(amount, explicitForeign.currency, ctx.usdVndRate, ctx.idrVndRate),
      originalBalance: amount,
      currency: explicitForeign.currency,
    };
  }
  if (genericMatch) {
    const amount = Math.max(0, genericMatch.amount);
    const isVnd = genericMatch.currency === 'VND' || genericMatch.currency === 'VNĐ';
    const normalizedCurrency = isVnd ? 'VND' : genericMatch.currency;
    return {
      ok: true,
      balanceVnd: convertToVnd(amount, normalizedCurrency, ctx.usdVndRate, ctx.idrVndRate),
      originalBalance: isVnd ? Math.round(amount) : amount,
      currency: normalizedCurrency,
    };
  }

  return {
    ok: false,
    balanceVnd: 0,
    error: pickNonEmptyString(data.error, data.message, data.msg) ?? 'Balance field not found in supplier response',
  };
}

function parseOrderPayload(
  data: Record<string, unknown>,
  requestedQty: number,
  defaultCurrency: string,
  ctx: SupplierAdapterContext,
): SupplierOrderResult {
  const orderObj = (data.order && typeof data.order === 'object'
    ? data.order
    : data.data && typeof data.data === 'object'
      ? data.data
      : data) as Record<string, unknown>;

  const supplierOrderId = String(
    orderObj.order_ref ??
      orderObj.orderRef ??
      orderObj.order_code ??
      orderObj.orderCode ??
      orderObj.order_id ??
      orderObj.orderId ??
      orderObj.id ??
      '',
  ) || undefined;
  const statusStr = String(orderObj.status ?? data.status ?? '').toLowerCase();

  const rawDelivered =
    orderObj.accounts ??
    orderObj.delivered ??
    orderObj.delivered_data ??
    orderObj.items ??
    orderObj.keys ??
    orderObj.credentials ??
    orderObj.result ??
    data.accounts ??
    data.delivered ??
    data.items ??
    data.keys ??
    null;

  const payloads = normalizeDeliveredPayloads(rawDelivered);
  const rawTotal = Number(
    orderObj.amount_charged ??
      orderObj.amountCharged ??
      orderObj.total_price ??
      orderObj.total ??
      orderObj.amount ??
      0,
  );
  const currency = String(orderObj.currency ?? defaultCurrency).toUpperCase();
  const totalCostVnd = rawTotal > 0 ? convertToVnd(rawTotal, currency, ctx.usdVndRate, ctx.idrVndRate) : undefined;
  const unitCostVnd =
    totalCostVnd !== undefined && payloads.length > 0
      ? Math.round(totalCostVnd / payloads.length)
      : undefined;

  if (payloads.length >= requestedQty) {
    return {
      outcome: 'succeeded',
      supplierOrderId,
      deliveredPayloads: payloads,
      unitCostVnd,
      totalCostVnd,
      rawSummary: JSON.stringify(orderObj).slice(0, 400),
    };
  }
  if (payloads.length > 0) {
    return {
      outcome: 'partial',
      supplierOrderId,
      deliveredPayloads: payloads,
      unitCostVnd,
      totalCostVnd,
      rawSummary: JSON.stringify(orderObj).slice(0, 400),
    };
  }
  if (['pending', 'processing', 'queued', 'waiting', 'in_progress'].some((k) => statusStr.includes(k))) {
    return {
      outcome: 'processing',
      supplierOrderId,
      rawSummary: JSON.stringify(orderObj).slice(0, 400),
    };
  }
  if (['failed', 'error', 'cancelled', 'refunded', 'rejected'].some((k) => statusStr.includes(k))) {
    return {
      outcome: 'failed',
      supplierOrderId,
      error: String(orderObj.error ?? orderObj.message ?? data.message ?? `Order status: ${statusStr}`),
      rawSummary: JSON.stringify(orderObj).slice(0, 400),
    };
  }
  return {
    outcome: 'processing',
    supplierOrderId,
    rawSummary: JSON.stringify(orderObj).slice(0, 400),
  };
}

/**
 * Tạo adapter chuẩn hóa từ cấu hình REST API của từng NCC; luôn truyền purchaseKey tất định (không sinh UUID ngẫu nhiên).
 */
export function createRestSupplierAdapter(spec: RestSupplierSpec): SupplierAdapter {
  const listCatalog = async (ctx: SupplierAdapterContext): Promise<SupplierCatalogItem[]> => {
    const url = withQueryAuth(spec, ctx, spec.productsPath);
    const headers = buildAuth(spec, ctx);
    const data = await fetchSupplierJson(url, { headers }, ctx.timeoutMs ?? 15_000);
    const items = asArray(data, ['products', 'services', 'items', 'data']);
    const rootCurrency = typeof data.walletCurrency === 'string' && data.walletCurrency.trim()
      ? data.walletCurrency.trim()
      : undefined;

    const catalog: SupplierCatalogItem[] = [];
    for (const item of items) {
      const id = item.id ?? item.productId ?? item.service_id ?? item._id;
      if (id === undefined || id === null) continue;
      const { originalPrice, currency, originalPriceUsd, explicitVndPrice } = extractUnitPriceAndCurrency(
        item,
        spec.defaultCurrency,
        rootCurrency,
      );
      if (originalPrice <= 0 && explicitVndPrice <= 0 && !originalPriceUsd) continue;
      const { stockCount, available } = extractStockAndAvailability(item);
      const costVnd =
        explicitVndPrice > 0
          ? Math.round(explicitVndPrice)
          : convertToVnd(
              originalPrice > 0 ? originalPrice : (originalPriceUsd ?? 0),
              originalPrice > 0 ? currency : 'USD',
              ctx.usdVndRate,
              ctx.idrVndRate,
            );
      const storedOriginalPrice = originalPriceUsd ?? originalPrice;
      const storedCurrency = originalPriceUsd ? (currency === 'USDT' ? 'USDT' : 'USD') : currency;
      catalog.push({
        externalProductId: String(id),
        name: String(item.name ?? item.product_name ?? item.title ?? id),
        shortDescription: pickNonEmptyString(item.short_description, item.shortDescription, item.summary),
        description: pickNonEmptyString(item.description, item.desc, item.details, item.note),
        costVnd,
        originalPrice: storedOriginalPrice,
        currency: storedCurrency,
        originalPriceUsd,
        stockCount,
        available,
        deliveryType: typeof item.delivery_type === 'string' ? item.delivery_type : undefined,
      });
    }
    return catalog;
  };

  const adapter: SupplierAdapter = {
    adapterKey: spec.adapterKey,
    capabilityGroup: spec.capabilityGroup,
    hasHistoryApi: spec.hasHistoryApi ?? Boolean(spec.ordersListPath),
    supportsBalance: Boolean(spec.balancePath),
    defaultCurrency: spec.defaultCurrency,
    listCatalog,
    async quoteProduct(ctx: SupplierAdapterContext, externalProductId: string): Promise<SupplierQuoteResult> {
      try {
        const items = await listCatalog(ctx);
        const found = items.find((item) => item.externalProductId === String(externalProductId));
        if (!found) {
          return {
            available: false,
            costVnd: 0,
            stockCount: 0,
            currency: spec.defaultCurrency,
            error: `Product ${externalProductId} not found in supplier catalog`,
          };
        }
        return {
          available: found.available,
          costVnd: found.costVnd,
          originalPrice: found.originalPrice,
          currency: found.currency,
          stockCount: found.available ? found.stockCount : 0,
          externalProductName: found.name,
        };
      } catch (error) {
        return {
          available: false,
          costVnd: 0,
          stockCount: null,
          currency: spec.defaultCurrency,
          transientError: true,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    },
    async getBalance(ctx: SupplierAdapterContext): Promise<SupplierBalanceResult> {
      if (!spec.balancePath) {
        return {
          ok: true,
          balanceVnd: Number.MAX_SAFE_INTEGER,
          originalBalance: null,
          currency: null,
          unsupported: true,
        };
      }
      try {
        const url = withQueryAuth(spec, ctx, spec.balancePath);
        const method = spec.balanceMethod ?? 'GET';
        const headers = buildAuth(spec, ctx, method === 'POST');
        const init: RequestInit =
          method === 'POST' ? { method, headers, body: '{}' } : { method, headers };
        const data = await fetchSupplierJson(url, init, ctx.timeoutMs ?? 10_000);
        return extractBalanceFromPayload(data, spec.defaultCurrency, ctx);
      } catch (error) {
        return {
          ok: false,
          balanceVnd: 0,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    },
    async createOrder(ctx: SupplierAdapterContext, params: SupplierOrderParams): Promise<SupplierOrderResult> {
      const headers = buildAuth(spec, ctx, true);
      const trimmedProductId = params.externalProductId.trim();
      const productIdValue =
        spec.numericProductId && /^\d+$/.test(trimmedProductId)
          ? Number(trimmedProductId)
          : params.externalProductId;
      const body: Record<string, unknown> = {
        ...(spec.extraOrderFields ?? {}),
        [spec.productIdField ?? 'product_id']: productIdValue,
        [spec.quantityField ?? 'quantity']: params.quantity,
      };
      if (spec.authPlacement === 'query' && ctx.apiKey) {
        body[spec.authKeyName] = ctx.apiKey;
      }
      if (spec.purchaseKeyPlacement.kind === 'header') {
        headers[spec.purchaseKeyPlacement.name] = params.purchaseKey;
      } else if (spec.purchaseKeyPlacement.kind === 'body') {
        body[spec.purchaseKeyPlacement.name] = params.purchaseKey;
      }
      if (params.customerInput) {
        if (spec.emailField === 'inputs_emails') {
          body.inputs = { emails: [params.customerInput] };
        } else if (spec.emailField === 'customer_email') {
          body.customer_email = params.customerInput;
        } else if (spec.emailField !== 'none') {
          body.email = params.customerInput;
        }
      }

      const url = withQueryAuth(spec, ctx, spec.orderPath);
      const response = await fetchSupplierResponse(
        url,
        { method: 'POST', headers, body: JSON.stringify(body) },
        15_000,
      );
      const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;

      if (response.status >= 500 || response.status === 408) {
        return {
          outcome: 'uncertain',
          error: `Supplier HTTP ${response.status} ambiguous response`,
          rawSummary: JSON.stringify(data).slice(0, 400),
        };
      }
      if (!response.ok || data.success === false) {
        return {
          outcome: 'failed',
          error: String(data.error ?? data.message ?? data.msg ?? `Supplier rejected order (HTTP ${response.status})`),
          rawSummary: JSON.stringify(data).slice(0, 400),
        };
      }
      return parseOrderPayload(data, params.quantity, spec.defaultCurrency, ctx);
    },
  };

  if (spec.orderDetailPath) {
    adapter.getOrderStatus = async (ctx: SupplierAdapterContext, supplierOrderId: string) => {
      const url = withQueryAuth(spec, ctx, spec.orderDetailPath!(supplierOrderId));
      const headers = buildAuth(spec, ctx);
      const data = await fetchSupplierJson(url, { headers }, 10_000);
      return parseOrderPayload(data, 1, spec.defaultCurrency, ctx);
    };
  }

  if (spec.ordersListPath && spec.hasHistoryApi !== false) {
    adapter.listRecentOrders = async (ctx: SupplierAdapterContext, purchaseKey: string) => {
      const url = withQueryAuth(spec, ctx, spec.ordersListPath!);
      const headers = buildAuth(spec, ctx);
      const data = await fetchSupplierJson(url, { headers }, 10_000);
      const list = asArray(data, ['orders', 'data', 'items']);
      const matched = list.filter((entry) => JSON.stringify(entry).includes(purchaseKey));
      return matched.map((entry) => parseOrderPayload(entry, 1, spec.defaultCurrency, ctx));
    };
  }

  return adapter;
}
