import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Link2,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  SUPPLIER_BADGE_DOT_CLASSES,
  formatOriginalBalance,
  formatOriginalPrice,
  formatRelativeTime,
  formatVnd,
} from '../../lib/format.ts';
import { compareCatalogItems, isCatalogItemInStock } from '../../lib/supplierCatalog.ts';
import { ROW_BUTTON_CLASS } from './adminParts.tsx';

export interface SupplierLiteOption {
  id: string;
  code: string;
  name: string;
  hasApiKey: boolean;
  badgeColor?: string | null;
  balanceVnd?: number;
  balanceOriginal?: number | null;
  balanceCurrency?: string | null;
  supportsBalance?: boolean;
  lastSyncedAt?: number | null;
}

/** Định dạng nhãn nhà cung cấp kèm số dư trong danh sách chọn. */
function formatSupplierOptionLabel(s: SupplierLiteOption): string {
  if (!s.hasApiKey) return `${s.name} (Chưa key)`;
  if (s.supportsBalance === false) return `${s.name} (Không hỗ trợ số dư)`;
  if (s.lastSyncedAt === null || s.lastSyncedAt === undefined) return `${s.name} (Chưa đồng bộ)`;
  const orig = formatOriginalBalance(s.balanceOriginal, s.balanceCurrency);
  return `${s.name} — ${formatVnd(s.balanceVnd ?? 0)}${orig ? ` (${orig})` : ''}`;
}

/** Định dạng nhãn ngắn số dư ví của nhà cung cấp. */
function formatSupplierBalanceTag(
  s: SupplierLiteOption | undefined,
): { text: string; positive: boolean } | null {
  if (!s) return null;
  if (s.supportsBalance === false) {
    return { text: 'Không hỗ trợ số dư', positive: false };
  }
  if (s.lastSyncedAt === null || s.lastSyncedAt === undefined) {
    return { text: 'Chưa đồng bộ', positive: false };
  }
  const vnd = s.balanceVnd ?? 0;
  const orig = formatOriginalBalance(s.balanceOriginal, s.balanceCurrency);
  return {
    text: `Ví: ${formatVnd(vnd)}${orig ? ` (${orig})` : ''}`,
    positive: vnd > 0,
  };
}

export interface LinkedOfferDraft {
  id?: string;
  supplierId: string;
  supplierName: string;
  supplierCode: string;
  supplierBadgeColor?: string | null;
  externalProductId: string;
  externalProductName: string;
  priority: number;
  costVnd: number;
  originalPrice: number | null;
  originalCurrency: string | null;
  stockCount: number | null;
  isActive: boolean;
  lastCheckedAt?: number | null;
  lastError?: string | null;
}

export interface AggregatedCatalogItem {
  supplierId: string;
  supplierCode: string;
  supplierName: string;
  supplierBadgeColor?: string | null;
  hasApiKey?: boolean;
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
  deliveryType?: string | null;
}

export interface CatalogSupplierFailure {
  supplierId: string;
  supplierCode: string;
  supplierName: string;
  hasApiKey: boolean;
  error: string;
}

export interface AggregatedCatalogState {
  loading: boolean;
  loaded: boolean;
  error: string | null;
  fetchedAt: number | null;
  usdVndRate: number;
  totalSuppliers: number;
  succeededSuppliers: number;
  items: AggregatedCatalogItem[];
  failedSuppliers: CatalogSupplierFailure[];
}

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase();
}

function renumberOffers(list: LinkedOfferDraft[]): LinkedOfferDraft[] {
  return list.map((item, idx) => ({ ...item, priority: idx + 1 }));
}

function catalogItemToDraft(item: AggregatedCatalogItem, priority: number): LinkedOfferDraft {
  const hasForeign = item.currency && item.currency.toUpperCase() !== 'VND' && item.currency.toUpperCase() !== 'VNĐ';
  const originalPrice = hasForeign
    ? item.originalPrice
    : item.originalPriceUsd && item.originalPriceUsd > 0
      ? item.originalPriceUsd
      : null;
  const originalCurrency = hasForeign
    ? item.currency.toUpperCase()
    : item.originalPriceUsd && item.originalPriceUsd > 0
      ? 'USD'
      : null;
  return {
    supplierId: item.supplierId,
    supplierName: item.supplierName,
    supplierCode: item.supplierCode,
    supplierBadgeColor: item.supplierBadgeColor ?? null,
    externalProductId: item.externalProductId,
    externalProductName: item.name,
    priority,
    costVnd: Math.max(0, Math.round(item.costVnd)),
    originalPrice,
    originalCurrency,
    stockCount: item.available ? item.stockCount : 0,
    isActive: true,
    lastCheckedAt: Date.now(),
    lastError: null,
  };
}

/** Hiển thị nhãn tồn kho của một nguồn nhà cung cấp. */
export function SupplierStockBadge({
  stockCount,
  available,
}: {
  stockCount: number | null;
  available?: boolean;
}) {
  const isOut = available === false || stockCount === 0;
  if (isOut) {
    return (
      <span className="inline-flex items-center rounded-full border border-red-500/25 bg-red-500/10 px-2 py-0.5 font-mono-num text-[11px] font-semibold text-red-700 dark:border-red-400/25 dark:bg-red-400/15 dark:text-red-300">
        Hết hàng (0)
      </span>
    );
  }
  if (stockCount === null) {
    return (
      <span className="inline-flex items-center rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-400/25 dark:bg-emerald-400/15 dark:text-emerald-300">
        Còn hàng
      </span>
    );
  }
  const low = stockCount <= 3;
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-0.5 font-mono-num text-[11px] font-semibold ${
        low
          ? 'border-amber-500/25 bg-amber-500/10 text-amber-700 dark:border-amber-400/25 dark:bg-amber-400/15 dark:text-amber-300'
          : 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/25 dark:bg-emerald-400/15 dark:text-emerald-300'
      }`}
    >
      Tồn: {stockCount}
    </span>
  );
}

interface SupplierOfferLinkerProps {
  suppliers: SupplierLiteOption[];
  offers: LinkedOfferDraft[];
  onChangeOffers: (next: LinkedOfferDraft[]) => void;
  catalog: AggregatedCatalogState;
  onLoadCatalog: (supplierId?: string) => void;
  onApplyToForm?: (offer: LinkedOfferDraft, sourceItem?: AggregatedCatalogItem) => void;
  applyButtonLabel?: string;
}

/** Bộ chọn và sắp xếp nguồn NCC chính/dự phòng, hỗ trợ gộp danh mục từ tất cả NCC kèm tồn kho và giá USD gốc. */
export function SupplierOfferLinker({
  suppliers,
  offers,
  onChangeOffers,
  catalog,
  onLoadCatalog,
  onApplyToForm,
  applyButtonLabel = 'Điền vào form',
}: SupplierOfferLinkerProps) {
  const [supplierFilter, setSupplierFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [inStockOnly, setInStockOnly] = useState(false);
  const [showFailures, setShowFailures] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [manual, setManual] = useState({
    supplierId: suppliers[0]?.id ?? '',
    externalProductId: '',
    externalProductName: '',
    costVnd: '0',
    originalPrice: '',
    originalCurrency: 'USD',
  });

  const supplierMap = useMemo(
    () => new Map(suppliers.map((s) => [s.id, s])),
    [suppliers],
  );

  const linkedIndexMap = useMemo(() => {
    const map = new Map<string, number>();
    offers.forEach((offer, idx) => {
      map.set(`${offer.supplierId}::${offer.externalProductId}`, idx);
    });
    return map;
  }, [offers]);

  const filteredItems = useMemo(() => {
    const q = normalizeText(search.trim());
    const matched = catalog.items.filter((item) => {
      if (supplierFilter !== 'ALL' && item.supplierId !== supplierFilter) return false;
      if (inStockOnly && !isCatalogItemInStock(item)) return false;
      if (q) {
        const hay = normalizeText(
          `${item.name} ${item.externalProductId} ${item.supplierName} ${item.supplierCode}`,
        );
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    return matched.sort(compareCatalogItems);
  }, [catalog.items, supplierFilter, inStockOnly, search]);

  const handleLinkPrimary = (item: AggregatedCatalogItem) => {
    const draft = catalogItemToDraft(item, 1);
    const key = `${item.supplierId}::${item.externalProductId}`;
    const others = offers.filter((o) => `${o.supplierId}::${o.externalProductId}` !== key);
    const next = renumberOffers([draft, ...others]);
    onChangeOffers(next);
    if (onApplyToForm) {
      onApplyToForm(draft, item);
    }
  };

  const handleLinkBackup = (item: AggregatedCatalogItem) => {
    const key = `${item.supplierId}::${item.externalProductId}`;
    if (linkedIndexMap.has(key)) return;
    const draft = catalogItemToDraft(item, offers.length + 1);
    const next = renumberOffers([...offers, draft]);
    onChangeOffers(next);
  };

  const handleMove = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= offers.length) return;
    const copy = [...offers];
    const [moved] = copy.splice(index, 1);
    copy.splice(target, 0, moved);
    onChangeOffers(renumberOffers(copy));
  };

  const handleRemove = (index: number) => {
    onChangeOffers(renumberOffers(offers.filter((_, idx) => idx !== index)));
  };

  const handleAddManual = () => {
    const supplierId = manual.supplierId || suppliers[0]?.id || '';
    const extId = manual.externalProductId.trim();
    if (!supplierId || !extId) return;
    const sup = suppliers.find((s) => s.id === supplierId);
    const origNum = Number(manual.originalPrice);
    const hasOrig = Number.isFinite(origNum) && origNum > 0;
    const draft: LinkedOfferDraft = {
      supplierId,
      supplierName: sup?.name ?? supplierId,
      supplierCode: sup?.code ?? supplierId,
      supplierBadgeColor: sup?.badgeColor ?? null,
      externalProductId: extId,
      externalProductName: manual.externalProductName.trim(),
      priority: offers.length + 1,
      costVnd: Math.max(0, Math.round(Number(manual.costVnd) || 0)),
      originalPrice: hasOrig ? origNum : null,
      originalCurrency: hasOrig ? manual.originalCurrency : null,
      stockCount: null,
      isActive: true,
    };
    const key = `${supplierId}::${extId}`;
    const next = offers.some((o) => `${o.supplierId}::${o.externalProductId}` === key)
      ? renumberOffers(
          offers.map((o) =>
            `${o.supplierId}::${o.externalProductId}` === key ? { ...draft, id: o.id, priority: o.priority } : o,
          ),
        )
      : renumberOffers([...offers, draft]);
    onChangeOffers(next);
    setManual((prev) => ({ ...prev, externalProductId: '', externalProductName: '', originalPrice: '' }));
  };

  return (
    <div className="space-y-3.5">
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
            Nguồn đã liên kết ({offers.length})
          </div>
        </div>

        {offers.length === 0 ? (
          <div className="rounded-xl border border-dashed border-zinc-300 bg-white/70 px-3.5 py-3 text-center text-xs text-zinc-500 dark:border-zinc-700 dark:bg-zinc-900/50 dark:text-zinc-400">
            Chưa gắn nguồn NCC nào.
          </div>
        ) : (
          <div className="divide-y divide-zinc-200 overflow-hidden rounded-xl border border-zinc-200 bg-white dark:divide-zinc-800 dark:border-zinc-800 dark:bg-zinc-900">
            {offers.map((offer, idx) => {
              const dotClass =
                SUPPLIER_BADGE_DOT_CLASSES[offer.supplierBadgeColor ?? ''] ?? 'bg-cyan-500';
              const origLabel = formatOriginalPrice(offer.originalPrice, offer.originalCurrency);
              const isPrimary = idx === 0;
              const balanceTag = formatSupplierBalanceTag(supplierMap.get(offer.supplierId));
              return (
                <div
                  key={`${offer.supplierId}::${offer.externalProductId}`}
                  className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      <span
                        className={`rounded-md px-1.5 py-0.5 font-mono-num text-[11px] font-semibold ${
                          isPrimary
                            ? 'bg-cyan-500/15 text-cyan-700 dark:bg-cyan-400/15 dark:text-cyan-300'
                            : 'bg-amber-500/15 text-amber-700 dark:bg-amber-400/15 dark:text-amber-300'
                        }`}
                      >
                        #{idx + 1} {isPrimary ? 'Chính' : 'Dự phòng'}
                      </span>
                      <span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${dotClass}`} />
                      <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                        {offer.supplierName}
                      </span>
                      <SupplierStockBadge stockCount={offer.stockCount} />
                      {balanceTag && (
                        <span
                          className={`font-mono-num text-[11px] font-medium ${
                            balanceTag.positive
                              ? 'text-emerald-700 dark:text-emerald-300'
                              : 'text-zinc-500 dark:text-zinc-400'
                          }`}
                        >
                          {balanceTag.text}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs">
                      <span className="font-medium text-zinc-700 dark:text-zinc-300">
                        {offer.externalProductName || offer.externalProductId}
                      </span>
                      <span className="font-mono-num text-[11px] text-zinc-400">
                        ID: {offer.externalProductId}
                      </span>
                      {offer.lastCheckedAt && (
                        <span className="text-[11px] text-zinc-400">
                          · {formatRelativeTime(offer.lastCheckedAt)}
                        </span>
                      )}
                    </div>
                    {offer.lastError && (
                      <div className="text-[11px] text-amber-600 dark:text-amber-400">
                        Lỗi kiểm tra gần nhất: {offer.lastError}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 sm:justify-end">
                    <div className="text-left sm:text-right">
                      <div className="font-mono-num text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                        {formatVnd(offer.costVnd)}
                      </div>
                      {origLabel && (
                        <div className="font-mono-num text-[11px] font-medium text-sky-700 dark:text-sky-300">
                          {origLabel}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-1">
                      {onApplyToForm && (
                        <button
                          type="button"
                          onClick={() => onApplyToForm(offer)}
                          title="Áp dụng lại thông tin từ nguồn NCC này vào form"
                          className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-2 text-[11px] font-semibold text-cyan-700 hover:bg-cyan-500/20 dark:border-cyan-400/30 dark:text-cyan-300"
                        >
                          <Sparkles className="h-3 w-3" /> {applyButtonLabel}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => handleMove(idx, -1)}
                        title="Tăng ưu tiên"
                        aria-label="Tăng ưu tiên"
                        className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-35 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === offers.length - 1}
                        onClick={() => handleMove(idx, 1)}
                        title="Giảm ưu tiên"
                        aria-label="Giảm ưu tiên"
                        className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-35 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRemove(idx)}
                        title="Gỡ liên kết"
                        aria-label="Gỡ liên kết"
                        className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-red-200 bg-white text-red-600 hover:bg-red-50 dark:border-red-900/60 dark:bg-zinc-900 dark:text-red-400 dark:hover:bg-red-500/10"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="space-y-2.5 border-t border-zinc-200/80 pt-3 dark:border-zinc-800">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-[260px_1fr_auto_auto]">
          <select
            value={supplierFilter}
            onChange={(e) => setSupplierFilter(e.target.value)}
            className="input-field h-9 text-xs"
          >
            <option value="ALL">Tất cả nhà cung cấp ({suppliers.length})</option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {formatSupplierOptionLabel(s)}
              </option>
            ))}
          </select>

          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm tên SP, mã ID, tên NCC..."
              className="input-field h-9 pl-8 text-xs"
            />
          </div>

          <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-xl border border-zinc-200 bg-white px-2.5 text-xs text-zinc-700 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300">
            <input
              type="checkbox"
              checked={inStockOnly}
              onChange={(e) => setInStockOnly(e.target.checked)}
            />
            Chỉ còn hàng
          </label>

          <button
            type="button"
            disabled={catalog.loading}
            onClick={() => onLoadCatalog(supplierFilter !== 'ALL' ? supplierFilter : undefined)}
            className={`${ROW_BUTTON_CLASS} h-9 whitespace-nowrap`}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${catalog.loading ? 'motion-safe:animate-spin' : ''}`} />
            {catalog.loading ? 'Đang tải...' : catalog.loaded ? 'Tải lại' : 'Tải tất cả NCC'}
          </button>
        </div>

        {catalog.loaded && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-500 dark:text-zinc-400">
            <span>
              <strong className="font-mono-num text-zinc-800 dark:text-zinc-200">{filteredItems.length}</strong> /{' '}
              <strong className="font-mono-num">{catalog.items.length}</strong> SP ·{' '}
              <strong className="font-mono-num">
                {catalog.succeededSuppliers}/{catalog.totalSuppliers}
              </strong>{' '}
              NCC
              {catalog.usdVndRate > 0 && ` · 1 USD ≈ ${formatVnd(catalog.usdVndRate)}`}
            </span>
            {catalog.failedSuppliers.length > 0 && (
              <button
                type="button"
                onClick={() => setShowFailures((v) => !v)}
                className="inline-flex cursor-pointer items-center gap-1 font-medium text-amber-700 hover:underline dark:text-amber-300"
              >
                <AlertTriangle className="h-3.5 w-3.5" />
                {catalog.failedSuppliers.length} NCC lỗi/chưa phản hồi
                {showFailures ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
              </button>
            )}
          </div>
        )}

        {showFailures && catalog.failedSuppliers.length > 0 && (
          <div className="max-h-28 space-y-1 overflow-y-auto rounded-xl border border-amber-500/25 bg-amber-500/10 p-2.5 text-[11px] text-amber-800 dark:border-amber-400/25 dark:bg-amber-400/10 dark:text-amber-200">
            {catalog.failedSuppliers.map((f) => (
              <div key={f.supplierId || f.supplierName}>
                <strong>{f.supplierName}</strong>
                {!f.hasApiKey ? ' (chưa gắn API key)' : ''}: {f.error}
              </div>
            ))}
          </div>
        )}

        {catalog.error && (
          <div className="rounded-xl border border-red-500/25 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300">
            {catalog.error}
          </div>
        )}

        {catalog.loading && !catalog.loaded ? (
          <div className="rounded-xl border border-zinc-200 bg-white px-4 py-8 text-center text-xs text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
            Đang tải danh mục từ tất cả nhà cung cấp đang hoạt động...
          </div>
        ) : catalog.loaded && filteredItems.length === 0 ? (
          <div className="rounded-xl border border-zinc-200 bg-white px-4 py-6 text-center text-xs text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
            Không tìm thấy sản phẩm NCC nào phù hợp bộ lọc.
          </div>
        ) : catalog.loaded ? (
          <div className="scrollbar-thin max-h-72 overflow-auto rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900">
            <table className="w-full min-w-[660px] text-left text-xs">
              <thead className="sticky top-0 z-10 border-b border-zinc-200 bg-zinc-50 text-[11px] font-semibold uppercase tracking-wide text-zinc-500 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-400">
                <tr>
                  <th className="px-3 py-2">Nhà cung cấp</th>
                  <th className="px-3 py-2">Sản phẩm NCC</th>
                  <th className="px-3 py-2 text-right">Giá vốn (VNĐ / USD)</th>
                  <th className="px-3 py-2 text-right">Tồn kho NCC</th>
                  <th className="px-3 py-2 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200/70 dark:divide-zinc-800">
                {filteredItems.slice(0, 120).map((item) => {
                  const key = `${item.supplierId}::${item.externalProductId}`;
                  const linkedIdx = linkedIndexMap.get(key);
                  const dotClass =
                    SUPPLIER_BADGE_DOT_CLASSES[item.supplierBadgeColor ?? ''] ?? 'bg-cyan-500';
                  const usdLabel = formatOriginalPrice(
                    item.currency !== 'VND' && item.currency !== 'VNĐ'
                      ? item.originalPrice
                      : item.originalPriceUsd,
                    item.currency !== 'VND' && item.currency !== 'VNĐ'
                      ? item.currency
                      : item.originalPriceUsd
                        ? 'USD'
                        : null,
                  );

                  const balanceTag = formatSupplierBalanceTag(supplierMap.get(item.supplierId));

                  return (
                    <tr
                      key={key}
                      className={`hover:bg-zinc-50 dark:hover:bg-white/[0.03] ${
                        isCatalogItemInStock(item) ? '' : 'opacity-65'
                      }`}
                    >
                      <td className="whitespace-nowrap px-3 py-2">
                        <div className="flex items-center gap-1.5">
                          <span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${dotClass}`} />
                          <span className="font-medium text-zinc-800 dark:text-zinc-200">
                            {item.supplierName}
                          </span>
                        </div>
                        {balanceTag && (
                          <div
                            className={`mt-0.5 pl-3.5 font-mono-num text-[11px] ${
                              balanceTag.positive
                                ? 'font-medium text-emerald-700 dark:text-emerald-300'
                                : 'text-zinc-500 dark:text-zinc-400'
                            }`}
                          >
                            {balanceTag.text}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <div className="font-medium text-zinc-950 dark:text-zinc-100">{item.name}</div>
                        <div className="font-mono-num text-[11px] text-zinc-400">
                          ID: {item.externalProductId}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-mono-num">
                        <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                          {formatVnd(item.costVnd)}
                        </div>
                        {usdLabel && (
                          <div className="text-[11px] font-medium text-sky-700 dark:text-sky-300">
                            {usdLabel}
                          </div>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right">
                        <SupplierStockBadge stockCount={item.stockCount} available={item.available} />
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right">
                        {linkedIdx !== undefined ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-400/15 dark:text-emerald-300">
                            <CheckCircle2 className="h-3 w-3" /> Đã gắn #{linkedIdx + 1}
                          </span>
                        ) : offers.length === 0 ? (
                          <button
                            type="button"
                            onClick={() => handleLinkPrimary(item)}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-cyan-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-cyan-700 dark:bg-cyan-500 dark:text-zinc-950 dark:hover:bg-cyan-400"
                          >
                            <Link2 className="h-3 w-3" /> Chọn (Chính)
                          </button>
                        ) : (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleLinkBackup(item)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2 py-1 text-[11px] font-semibold text-amber-700 hover:bg-amber-500/20 dark:border-amber-400/35 dark:text-amber-300"
                            >
                              <Plus className="h-3 w-3" /> Dự phòng
                            </button>
                            <button
                              type="button"
                              onClick={() => handleLinkPrimary(item)}
                              title="Đặt làm nguồn chính (#1)"
                              className="inline-flex cursor-pointer items-center rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-2 py-1 text-[11px] font-semibold text-cyan-700 hover:bg-cyan-500/20 dark:border-cyan-400/30 dark:text-cyan-300"
                            >
                              Đặt chính
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {filteredItems.length > 120 && (
              <div className="border-t border-zinc-200 px-3 py-2 text-center text-[11px] text-zinc-500 dark:border-zinc-800">
                Đang hiển thị 120 / {filteredItems.length} kết quả đầu — nhập từ khóa tìm kiếm để thu hẹp.
              </div>
            )}
          </div>
        ) : (
          <div className="rounded-xl border border-dashed border-zinc-300 bg-white/70 px-4 py-4 text-center text-xs text-zinc-500 dark:border-zinc-700 dark:bg-zinc-900/50 dark:text-zinc-400">
            Bấm <strong>Tải tất cả NCC</strong> để xem danh sách.
          </div>
        )}

        <div className="pt-1">
          <button
            type="button"
            onClick={() => setManualOpen((v) => !v)}
            className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
          >
            {manualOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            Nhập thủ công ID NCC
          </button>
          {manualOpen && (
            <div className="mt-2 grid grid-cols-1 gap-2 rounded-xl border border-zinc-200 bg-white p-2.5 sm:grid-cols-[1.2fr_1fr_1.2fr_90px_90px_70px_auto] dark:border-zinc-800 dark:bg-zinc-900">
              <select
                value={manual.supplierId || suppliers[0]?.id || ''}
                onChange={(e) => setManual((p) => ({ ...p, supplierId: e.target.value }))}
                className="input-field h-8 text-xs"
              >
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {formatSupplierOptionLabel(s)}
                  </option>
                ))}
              </select>
              <input
                value={manual.externalProductId}
                onChange={(e) => setManual((p) => ({ ...p, externalProductId: e.target.value }))}
                placeholder="ID SP NCC *"
                className="input-field h-8 font-mono-num text-xs"
              />
              <input
                value={manual.externalProductName}
                onChange={(e) => setManual((p) => ({ ...p, externalProductName: e.target.value }))}
                placeholder="Tên gợi nhớ"
                className="input-field h-8 text-xs"
              />
              <input
                type="number"
                min={0}
                value={manual.costVnd}
                onChange={(e) => setManual((p) => ({ ...p, costVnd: e.target.value }))}
                placeholder="Giá VNĐ"
                className="input-field h-8 font-mono-num text-xs"
              />
              <input
                type="number"
                min={0}
                step="0.01"
                value={manual.originalPrice}
                onChange={(e) => setManual((p) => ({ ...p, originalPrice: e.target.value }))}
                placeholder="Giá gốc"
                className="input-field h-8 font-mono-num text-xs"
              />
              <select
                value={manual.originalCurrency}
                onChange={(e) => setManual((p) => ({ ...p, originalCurrency: e.target.value }))}
                className="input-field h-8 text-xs"
              >
                <option value="USD">USD</option>
                <option value="USDT">USDT</option>
                <option value="IDR">IDR</option>
              </select>
              <button
                type="button"
                onClick={handleAddManual}
                className="inline-flex h-8 cursor-pointer items-center justify-center gap-1 rounded-lg bg-zinc-900 px-3 text-xs font-semibold text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950"
              >
                Thêm
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
