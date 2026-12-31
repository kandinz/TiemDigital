import type { SupplierCapabilityGroup } from '../types.ts';

export interface SupplierQuoteResult {
  available: boolean;
  costVnd: number;
  stockCount: number | null;
  currency: string;
  originalPrice?: number;
  externalProductName?: string;
  transientError?: boolean;
  error?: string;
}

export interface SupplierBalanceResult {
  ok: boolean;
  balanceVnd: number;
  originalBalance?: number | null;
  currency?: string | null;
  unsupported?: boolean;
  error?: string;
}

export interface SupplierOrderParams {
  /**
   * Mã chống mua trùng tất định được lưu vào D1 TRƯỚC KHI gọi HTTP tới NCC.
   */
  purchaseKey: string;
  externalProductId: string;
  quantity: number;
  customerInput?: string | null;
  maxUnitCostVnd: number;
}

export interface SupplierOrderResult {
  outcome: 'succeeded' | 'partial' | 'processing' | 'failed' | 'uncertain';
  supplierOrderId?: string;
  deliveredPayloads?: string[];
  unitCostVnd?: number;
  totalCostVnd?: number;
  error?: string;
  rawSummary?: string;
}

export interface SupplierCatalogItem {
  externalProductId: string;
  name: string;
  shortDescription?: string;
  description?: string;
  costVnd: number;
  originalPrice: number;
  currency: string;
  originalPriceUsd?: number | null;
  stockCount: number | null;
  available: boolean;
  deliveryType?: string;
}

export interface SupplierAdapterContext {
  baseUrl: string;
  apiKey: string;
  usdVndRate?: number;
  idrVndRate?: number;
  timeoutMs?: number;
}

/**
 * Giao diện chuẩn cho mọi adapter nhà cung cấp với purchaseKey tất định và capability group.
 */
export interface SupplierAdapter {
  readonly adapterKey: string;
  readonly capabilityGroup: SupplierCapabilityGroup;
  readonly hasHistoryApi?: boolean;
  readonly supportsBalance?: boolean;
  readonly defaultCurrency?: string;
  listCatalog?(ctx: SupplierAdapterContext): Promise<SupplierCatalogItem[]>;
  quoteProduct(
    ctx: SupplierAdapterContext,
    externalProductId: string,
  ): Promise<SupplierQuoteResult>;
  getBalance(ctx: SupplierAdapterContext): Promise<SupplierBalanceResult>;
  createOrder(
    ctx: SupplierAdapterContext,
    params: SupplierOrderParams,
  ): Promise<SupplierOrderResult>;
  getOrderStatus?(
    ctx: SupplierAdapterContext,
    supplierOrderId: string,
    purchaseKey: string,
  ): Promise<SupplierOrderResult>;
  listRecentOrders?(
    ctx: SupplierAdapterContext,
    purchaseKey: string,
  ): Promise<SupplierOrderResult[]>;
}

const adapters = new Map<string, SupplierAdapter>();

/**
 * Đăng ký adapter nhà cung cấp theo khóa định danh.
 */
export function registerSupplierAdapter(adapter: SupplierAdapter): void {
  adapters.set(adapter.adapterKey, adapter);
}

/**
 * Lấy adapter theo khóa; trả về null nếu chưa được đăng ký.
 */
export function getSupplierAdapter(adapterKey: string): SupplierAdapter | null {
  return adapters.get(adapterKey) ?? null;
}

/**
 * Xóa danh sách adapter (chỉ dùng trong kiểm thử cô lập).
 */
export function clearSupplierAdapters(): void {
  adapters.clear();
}

/**
 * Liệt kê metadata các adapter đã nạp vào hệ thống.
 */
export function listRegisteredAdapters(): Array<{
  adapterKey: string;
  capabilityGroup: SupplierCapabilityGroup;
  supportsBalance: boolean;
  defaultCurrency: string;
}> {
  return Array.from(adapters.values()).map((adapter) => ({
    adapterKey: adapter.adapterKey,
    capabilityGroup: adapter.capabilityGroup,
    supportsBalance: adapter.supportsBalance !== false,
    defaultCurrency: adapter.defaultCurrency ?? 'VND',
  }));
}
