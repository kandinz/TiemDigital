import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Box,
  CheckCircle2,
  FolderPlus,
  Link2,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { LogoUploader } from '../../components/LogoUploader.tsx';
import { Modal } from '../../components/Modal.tsx';
import { apiRequest } from '../../lib/api.ts';
import {
  FULFILLMENT_LABELS,
  SALE_STATUS_LABELS,
  SALE_STATUS_STYLES,
  formatOriginalPrice,
  formatVnd,
  slugifyVietnamese,
} from '../../lib/format.ts';
import { Link } from '../../lib/router.tsx';
import { showError, showToast } from '../../lib/toast.ts';
import { useAdminContext } from './AdminLayout.tsx';
import {
  SupplierOfferLinker,
  type AggregatedCatalogItem,
  type AggregatedCatalogState,
  type LinkedOfferDraft,
  type SupplierLiteOption,
} from './SupplierOfferLinker.tsx';
import {
  DataTable,
  EmptyState,
  ListSearchInput,
  LoadError,
  Loading,
  PageHeader,
  ROW_BUTTON_CLASS,
  StatCard,
  Switch,
  useTableSort,
} from './adminParts.tsx';

interface AdminCategory {
  id: string;
  name: string;
  slug: string;
  description?: string;
  defaultMarginPct: number | null;
  sortOrder?: number;
  isActive?: boolean;
}

interface AdminOffer {
  id: string;
  supplierId: string;
  supplierName: string;
  supplierCode: string;
  supplierBadgeColor?: string | null;
  supplierIsActive?: boolean;
  externalProductId: string;
  externalProductName: string;
  priority: number;
  costVnd: number;
  originalPrice: number | null;
  originalCurrency: string | null;
  stockCount: number | null;
  isActive: boolean;
  lastCheckedAt: number | null;
  lastError: string | null;
}

interface AdminProductVariant {
  id: string;
  name: string;
  priceVnd: number;
  costVnd: number | null;
  warrantyType: string;
  warrantyDuration: number;
  warrantyTerms: string;
  isDefault: boolean;
  sortOrder: number;
  isActive: boolean;
}

interface VariantFormRow {
  localKey: string;
  id?: string;
  name: string;
  priceVnd: string;
  costVnd: string;
  warrantyType: string;
  warrantyDuration: string;
  warrantyTerms: string;
  isDefault: boolean;
  isActive: boolean;
}

interface AdminProduct {
  id: string;
  categoryId: string;
  categoryName: string;
  slug: string;
  name: string;
  shortDescription: string;
  description: string;
  logoUrl: string;
  fulfillmentMode: string;
  pricingMode: string;
  marginPct: number | null;
  costVnd: number;
  priceVnd: number;
  pendingCostVnd: number | null;
  saleStatus: string;
  pauseReason: string | null;
  warrantyType: string;
  warrantyDuration: number;
  warrantyTerms: string;
  customerInputRequired: boolean;
  customerInputLabel: string;
  customerInputPlaceholder: string;
  lowStockThreshold: number;
  stockAvailable: number;
  orderCount: number;
  offers: AdminOffer[];
  variants: AdminProductVariant[];
}

interface PricingConfig {
  defaultMarginPct: number;
  usdVndRate: number;
}

const EMPTY_CATALOG_STATE: AggregatedCatalogState = {
  loaded: false,
  loading: false,
  fetchedAt: null,
  usdVndRate: 25_500,
  totalSuppliers: 0,
  succeededSuppliers: 0,
  items: [],
  failedSuppliers: [],
  error: null,
};

function roundUpTo1000(amountVnd: number): number {
  if (!Number.isFinite(amountVnd) || amountVnd <= 0) return 0;
  return Math.ceil(amountVnd / 1000) * 1000;
}

function toLinkedOfferDrafts(offers: AdminOffer[]): LinkedOfferDraft[] {
  return [...offers]
    .sort((a, b) => a.priority - b.priority)
    .map((o, idx) => ({
      id: o.id,
      supplierId: o.supplierId,
      supplierName: o.supplierName,
      supplierCode: o.supplierCode,
      supplierBadgeColor: o.supplierBadgeColor ?? null,
      externalProductId: o.externalProductId,
      externalProductName: o.externalProductName ?? '',
      priority: idx + 1,
      costVnd: o.costVnd,
      originalPrice: o.originalPrice ?? null,
      originalCurrency: o.originalCurrency ?? null,
      stockCount: o.stockCount ?? null,
      isActive: o.isActive !== false,
      lastCheckedAt: o.lastCheckedAt ?? null,
      lastError: o.lastError ?? null,
    }));
}

function serializeOffersForApi(offers: LinkedOfferDraft[]) {
  return offers.map((o, idx) => ({
    ...(o.id ? { id: o.id } : {}),
    supplierId: o.supplierId,
    externalProductId: o.externalProductId.trim(),
    externalProductName: o.externalProductName.trim(),
    priority: idx + 1,
    costVnd: Math.max(0, Math.round(Number(o.costVnd) || 0)),
    originalPrice: o.originalPrice && o.originalPrice > 0 ? o.originalPrice : null,
    originalCurrency: o.originalCurrency?.trim().toUpperCase() || null,
    stockCount: o.stockCount === undefined ? null : o.stockCount,
    isActive: o.isActive !== false,
  }));
}

function getSupplierStockSortValue(product: AdminProduct): number {
  if (product.fulfillmentMode === 'stock' || product.offers.length === 0) {
    return product.stockAvailable;
  }
  const activeOffers = product.offers.filter((o) => o.isActive && o.supplierIsActive !== false);
  if (activeOffers.length === 0) return -1;
  if (activeOffers.some((o) => o.stockCount === null)) return 999_999;
  const sum = activeOffers.reduce((acc, o) => acc + Math.max(0, o.stockCount ?? 0), 0);
  return product.fulfillmentMode === 'stock_then_supplier' ? product.stockAvailable + sum : sum;
}

function getPrimaryOfferPriceHint(product: AdminProduct): string | null {
  if (product.offers.length === 0) return null;
  const sorted = [...product.offers].sort((a, b) => a.priority - b.priority);
  const firstInStock = sorted.find(
    (o) => o.isActive && o.supplierIsActive !== false && (o.stockCount === null || o.stockCount > 0),
  );
  const target = firstInStock ?? sorted[0];
  return formatOriginalPrice(target.originalPrice, target.originalCurrency);
}

const EMPTY_FORM = {
  categoryId: '',
  slug: '',
  name: '',
  shortDescription: '',
  description: '',
  logoUrl: '',
  fulfillmentMode: 'stock',
  pricingMode: 'fixed',
  marginPct: '15',
  costVnd: '50000',
  priceVnd: '79000',
  saleStatus: 'active',
  warrantyType: 'days',
  warrantyDuration: '30',
  warrantyTerms: '',
  customerInputRequired: false,
  customerInputLabel: '',
  customerInputPlaceholder: '',
  lowStockThreshold: '5',
  variants: [] as VariantFormRow[],
};

/** Trang quản lý sản phẩm, danh mục và gắn nhiều nguồn NCC với chọn trực tiếp từ catalog tất cả NCC. */
export function AdminProducts() {
  const { refreshBadges } = useAdminContext();
  const [categories, setCategories] = useState<AdminCategory[]>([]);
  const [products, setProducts] = useState<AdminProduct[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierLiteOption[]>([]);
  const [pricingConfig, setPricingConfig] = useState<PricingConfig>({
    defaultMarginPct: 15,
    usdVndRate: 25_500,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [syncingAll, setSyncingAll] = useState(false);

  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [linkSupplierEnabled, setLinkSupplierEnabled] = useState(false);
  const [formOffers, setFormOffers] = useState<LinkedOfferDraft[]>([]);
  const [autoFilledFrom, setAutoFilledFrom] = useState<string | null>(null);
  const [updatingStatusId, setUpdatingStatusId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AdminProduct | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [offerProduct, setOfferProduct] = useState<AdminProduct | null>(null);
  const [modalOffers, setModalOffers] = useState<LinkedOfferDraft[]>([]);
  const [savingOffers, setSavingOffers] = useState(false);
  const [syncingOffersId, setSyncingOffersId] = useState<string | null>(null);

  const [catalogState, setCatalogState] = useState<AggregatedCatalogState>(EMPTY_CATALOG_STATE);

  const loadAllSupplierCatalog = useCallback(
    async (supplierId?: string, force = false) => {
      const targetSupplierId = supplierId && supplierId !== 'ALL' ? supplierId : undefined;
      if (!force && !targetSupplierId && (catalogState.loaded || catalogState.loading)) return;
      setCatalogState((prev) => ({ ...prev, loading: true, error: null }));
      try {
        const qs = targetSupplierId ? `?supplierId=${encodeURIComponent(targetSupplierId)}` : '';
        const res = await apiRequest<{
          usdVndRate: number;
          idrVndRate: number;
          fetchedAt: number;
          totalSuppliers: number;
          succeededSuppliers: number;
          failedSuppliers: AggregatedCatalogState['failedSuppliers'];
          items: AggregatedCatalogItem[];
        }>(`/api/admin/suppliers/catalog${qs}`);
        setCatalogState((prev) => ({
          loaded: true,
          loading: false,
          fetchedAt: res.fetchedAt,
          usdVndRate: res.usdVndRate || prev.usdVndRate,
          totalSuppliers: targetSupplierId ? prev.totalSuppliers : res.totalSuppliers,
          succeededSuppliers: targetSupplierId ? prev.succeededSuppliers : res.succeededSuppliers,
          items: targetSupplierId
            ? [
                ...prev.items.filter((item) => item.supplierId !== targetSupplierId),
                ...res.items,
              ]
            : res.items,
          failedSuppliers: targetSupplierId ? prev.failedSuppliers : res.failedSuppliers,
          error: null,
        }));
        if (force || targetSupplierId) {
          showToast(
            `Đã tải ${res.items.length} SP từ ${res.succeededSuppliers}/${res.totalSuppliers} nhà cung cấp.`,
            'info',
          );
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Không tải được danh mục nhà cung cấp';
        setCatalogState((prev) => ({ ...prev, loading: false, error: message }));
        showError(err);
      }
    },
    [catalogState.loaded, catalogState.loading],
  );

  const load = useCallback(async () => {
    setError(null);
    try {
      const [pRes, sRes] = await Promise.all([
        apiRequest<{
          pricingConfig?: PricingConfig;
          categories: AdminCategory[];
          products: AdminProduct[];
        }>('/api/admin/products'),
        apiRequest<{ suppliers: SupplierLiteOption[] }>('/api/admin/suppliers'),
      ]);
      if (pRes.pricingConfig) {
        setPricingConfig(pRes.pricingConfig);
      }
      setCategories(pRes.categories);
      setProducts(pRes.products);
      setSuppliers(sRes.suppliers);
      setOfferProduct((prev) => {
        if (!prev) return null;
        const fresh = pRes.products.find((item) => item.id === prev.id) ?? null;
        if (fresh) {
          setModalOffers(toLinkedOfferDrafts(fresh.offers));
        }
        return fresh;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được sản phẩm');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (catFilter && p.categoryId !== catFilter) return false;
      if (statusFilter && p.saleStatus !== statusFilter) return false;
      if (q && !`${p.name} ${p.slug} ${p.categoryName}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [products, search, catFilter, statusFilter]);

  const sorted = useTableSort(filtered, [
    (p) => p.name,
    (p) => p.costVnd,
    (p) => p.priceVnd,
    (p) => p.priceVnd - p.costVnd,
    (p) => getSupplierStockSortValue(p),
    (p) => p.saleStatus,
    (p) => p.saleStatus !== 'archived',
    (p) => p.saleStatus === 'out_of_stock',
    null,
  ]);

  const summary = useMemo(() => {
    const active = products.filter((p) => p.saleStatus === 'active').length;
    const paused = products.filter(
      (p) => p.saleStatus === 'paused_price_anomaly' || p.saleStatus === 'paused_loss_risk',
    ).length;
    const withOffers = products.filter((p) => p.offers.length > 0).length;
    return { total: products.length, active, paused, withOffers };
  }, [products]);

  const openCreate = () => {
    setEditingId(null);
    setForm({
      ...EMPTY_FORM,
      categoryId: categories[0]?.id ?? '',
      marginPct: String(pricingConfig.defaultMarginPct ?? 15),
    });
    setLinkSupplierEnabled(false);
    setFormOffers([]);
    setAutoFilledFrom(null);
    setFormOpen(true);
  };

  const openEdit = (p: AdminProduct) => {
    setEditingId(p.id);
    setForm({
      categoryId: p.categoryId,
      slug: p.slug,
      name: p.name,
      shortDescription: p.shortDescription,
      description: p.description,
      logoUrl: p.logoUrl ?? '',
      fulfillmentMode: p.fulfillmentMode,
      pricingMode: p.pricingMode,
      marginPct: p.marginPct !== null ? String(p.marginPct) : String(pricingConfig.defaultMarginPct ?? 15),
      costVnd: String(p.costVnd),
      priceVnd: String(p.priceVnd),
      saleStatus: p.saleStatus,
      warrantyType: p.warrantyType,
      warrantyDuration: String(p.warrantyDuration),
      warrantyTerms: p.warrantyTerms,
      customerInputRequired: p.customerInputRequired,
      customerInputLabel: p.customerInputLabel,
      customerInputPlaceholder: p.customerInputPlaceholder,
      lowStockThreshold: String(p.lowStockThreshold),
      variants: (p.variants ?? []).map((v) => ({
        localKey: v.id,
        id: v.id,
        name: v.name,
        priceVnd: String(v.priceVnd),
        costVnd: v.costVnd === null || v.costVnd === undefined ? '' : String(v.costVnd),
        warrantyType: v.warrantyType,
        warrantyDuration: String(v.warrantyDuration),
        warrantyTerms: v.warrantyTerms ?? '',
        isDefault: v.isDefault,
        isActive: v.isActive,
      })),
    });
    setLinkSupplierEnabled(p.offers.length > 0);
    setFormOffers(toLinkedOfferDrafts(p.offers));
    setAutoFilledFrom(null);
    setFormOpen(true);
  };

  const applySupplierInfoToForm = (source: {
    supplierName: string;
    name: string;
    shortDescription?: string;
    description?: string;
    costVnd: number;
    available: boolean;
  }) => {
    setForm((prev) => {
      const selectedCat = categories.find((c) => c.id === prev.categoryId);
      const effectiveMargin =
        prev.pricingMode === 'auto_margin'
          ? Number(prev.marginPct) || pricingConfig.defaultMarginPct
          : selectedCat?.defaultMarginPct ?? pricingConfig.defaultMarginPct;
      const suggestedPrice =
        source.costVnd > 0
          ? roundUpTo1000(source.costVnd * (1 + Math.max(0, effectiveMargin) / 100))
          : Number(prev.priceVnd) || 0;
      const cleanName = source.name.trim();
      const shortDesc =
        source.shortDescription?.trim() ||
        (source.description ? source.description.trim().slice(0, 200) : prev.shortDescription);
      const hasBackupInStock = formOffers.some(
        (o) => o.isActive && (o.stockCount === null || o.stockCount > 0),
      );
      return {
        ...prev,
        name: cleanName || prev.name,
        slug: !editingId && cleanName ? slugifyVietnamese(cleanName) : prev.slug,
        shortDescription: shortDesc,
        description: source.description?.trim() || prev.description,
        fulfillmentMode:
          prev.fulfillmentMode === 'stock_then_supplier' ? 'stock_then_supplier' : 'supplier',
        costVnd: String(Math.max(0, Math.round(source.costVnd))),
        priceVnd: String(suggestedPrice),
        saleStatus: !source.available && !hasBackupInStock ? 'out_of_stock' : 'active',
      };
    });
    setAutoFilledFrom(`${source.supplierName} — ${source.name}`);
    showToast('Đã điền thông tin từ NCC. Bạn có thể sửa lại tên, mô tả hoặc giá hiển thị.');
  };

  const handleApplyDraftOfferToForm = (
    offer: LinkedOfferDraft,
    sourceItem?: AggregatedCatalogItem,
  ) => {
    const matchedCatalog =
      sourceItem ??
      catalogState.items.find(
        (i) =>
          i.supplierId === offer.supplierId && i.externalProductId === offer.externalProductId,
      );
    applySupplierInfoToForm({
      supplierName: offer.supplierName,
      name: matchedCatalog?.name || offer.externalProductName || offer.externalProductId,
      shortDescription: matchedCatalog?.shortDescription,
      description: matchedCatalog?.description,
      costVnd: offer.costVnd,
      available:
        matchedCatalog !== undefined
          ? matchedCatalog.available
          : offer.stockCount === null || offer.stockCount > 0,
    });
  };

  const handleToggleLinkSupplier = () => {
    const next = !linkSupplierEnabled;
    setLinkSupplierEnabled(next);
    if (next) {
      setForm((prev) => ({
        ...prev,
        fulfillmentMode:
          prev.fulfillmentMode === 'stock_then_supplier' ? 'stock_then_supplier' : 'supplier',
      }));
      void loadAllSupplierCatalog(undefined, false);
    }
  };

  const addVariantRow = () => {
    setForm((prev) => ({
      ...prev,
      variants: [
        ...prev.variants,
        {
          localKey: `tmp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          name: '',
          priceVnd: prev.priceVnd || '0',
          costVnd: '',
          warrantyType: prev.warrantyType || 'days',
          warrantyDuration: prev.warrantyDuration || '7',
          warrantyTerms: '',
          isDefault: prev.variants.length === 0,
          isActive: true,
        },
      ],
    }));
  };

  const updateVariantRow = (localKey: string, patch: Partial<VariantFormRow>) => {
    setForm((prev) => ({
      ...prev,
      variants: prev.variants.map((row) => {
        if (patch.isDefault) {
          return row.localKey === localKey ? { ...row, ...patch, isDefault: true } : { ...row, isDefault: false };
        }
        return row.localKey === localKey ? { ...row, ...patch } : row;
      }),
    }));
  };

  const removeVariantRow = (localKey: string) => {
    setForm((prev) => {
      const next = prev.variants.filter((row) => row.localKey !== localKey);
      if (next.length > 0 && !next.some((row) => row.isDefault && row.isActive)) {
        const firstActiveIdx = next.findIndex((row) => row.isActive);
        if (firstActiveIdx >= 0) {
          next[firstActiveIdx] = { ...next[firstActiveIdx], isDefault: true };
        }
      }
      return { ...prev, variants: next };
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedVariants = form.variants.map((v) => ({
      ...(v.id ? { id: v.id } : {}),
      name: v.name.trim(),
      priceVnd: Number(v.priceVnd) || 0,
      costVnd: v.costVnd.trim() === '' ? null : Number(v.costVnd) || 0,
      warrantyType: v.warrantyType,
      warrantyDuration:
        v.warrantyType === 'days' || v.warrantyType === 'months' ? Number(v.warrantyDuration) || 0 : 0,
      warrantyTerms: v.warrantyTerms.trim(),
      isDefault: v.isDefault,
      isActive: v.isActive,
    }));
    if (cleanedVariants.some((v) => !v.name)) {
      showError(new Error('Vui lòng nhập tên cho tất cả biến thể hoặc xóa dòng trống.'));
      return;
    }

    const body = {
      ...form,
      marginPct: form.pricingMode === 'auto_margin' ? Number(form.marginPct) : null,
      costVnd: Number(form.costVnd),
      priceVnd: Number(form.priceVnd),
      warrantyDuration: Number(form.warrantyDuration),
      lowStockThreshold: Number(form.lowStockThreshold),
      variants: cleanedVariants,
      ...(linkSupplierEnabled || (editingId && formOffers.length === 0)
        ? { offers: linkSupplierEnabled ? serializeOffersForApi(formOffers) : [] }
        : {}),
    };
    try {
      if (editingId) {
        await apiRequest(`/api/admin/products/${editingId}`, {
          method: 'PUT',
          body: JSON.stringify(body),
        });
        showToast('Đã cập nhật sản phẩm.');
      } else {
        await apiRequest('/api/admin/products', { method: 'POST', body: JSON.stringify(body) });
        showToast('Đã tạo sản phẩm mới.');
      }
      setFormOpen(false);
      await load();
      await refreshBadges();
    } catch (err) {
      showError(err);
    }
  };

  const handleApprovePrice = async (p: AdminProduct) => {
    try {
      await apiRequest(`/api/admin/products/${p.id}/approve-price`, {
        method: 'POST',
        body: JSON.stringify({ costVnd: p.pendingCostVnd ?? p.costVnd, priceVnd: p.priceVnd }),
      });
      showToast(`Đã duyệt lại giá và mở bán ${p.name}.`);
      await load();
      await refreshBadges();
    } catch (err) {
      showError(err);
    }
  };

  const handleUpdateStatus = async (
    p: AdminProduct,
    nextStatus: 'active' | 'out_of_stock' | 'archived',
    toastMessage: string,
  ) => {
    const previous = products;
    setUpdatingStatusId(p.id);
    setProducts((prev) =>
      prev.map((item) =>
        item.id === p.id
          ? {
              ...item,
              saleStatus: nextStatus,
              pauseReason: nextStatus === 'active' ? null : item.pauseReason,
              pendingCostVnd: nextStatus === 'active' ? null : item.pendingCostVnd,
            }
          : item,
      ),
    );
    try {
      await apiRequest(`/api/admin/products/${p.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ saleStatus: nextStatus }),
      });
      showToast(toastMessage);
      await refreshBadges();
    } catch (err) {
      setProducts(previous);
      showError(err);
    } finally {
      setUpdatingStatusId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await apiRequest(`/api/admin/products/${deleteTarget.id}`, { method: 'DELETE' });
      showToast(`Đã xóa sản phẩm "${deleteTarget.name}".`);
      setDeleteTarget(null);
      await load();
      await refreshBadges();
    } catch (err) {
      showError(err);
    } finally {
      setDeleting(false);
    }
  };

  const handleSyncAllSuppliers = async () => {
    setSyncingAll(true);
    try {
      const res = await apiRequest<{
        syncedBalances: number;
        checkedProducts: number;
        updatedProducts: number;
        pausedProducts: number;
      }>('/api/admin/suppliers/sync-now', { method: 'POST' });
      showToast(
        `Đã đồng bộ ${res.checkedProducts} SP (${res.updatedProducts} cập nhật, ${res.pausedProducts} tạm dừng/hết hàng).`,
      );
      await load();
      await refreshBadges();
    } catch (err) {
      showError(err);
    } finally {
      setSyncingAll(false);
    }
  };

  const openOfferModal = (p: AdminProduct) => {
    setOfferProduct(p);
    setModalOffers(toLinkedOfferDrafts(p.offers));
    void loadAllSupplierCatalog(undefined, false);
  };

  const handleSaveModalOffers = async () => {
    if (!offerProduct) return;
    setSavingOffers(true);
    try {
      await apiRequest(`/api/admin/products/${offerProduct.id}/offers`, {
        method: 'PUT',
        body: JSON.stringify({ offers: serializeOffersForApi(modalOffers) }),
      });
      showToast(`Đã lưu ${modalOffers.length} nguồn NCC cho "${offerProduct.name}".`);
      await load();
      await refreshBadges();
    } catch (err) {
      showError(err);
    } finally {
      setSavingOffers(false);
    }
  };

  const handleSyncProductOffers = async (productId: string) => {
    setSyncingOffersId(productId);
    try {
      const res = await apiRequest<{
        updated: boolean;
        paused: boolean;
        restocked: boolean;
        checkedOffers: number;
        availableOffers: number;
        saleStatus: string;
      }>(`/api/admin/products/${productId}/sync-offers`, { method: 'POST' });
      const msg = res.restocked
        ? `Đã kiểm tra ${res.checkedOffers} nguồn NCC: sản phẩm đã có hàng lại (${res.availableOffers} nguồn sẵn sàng) và mở bán lại.`
        : res.paused || res.saleStatus === 'out_of_stock'
          ? `Đã kiểm tra ${res.checkedOffers} nguồn NCC: sản phẩm hiện đang tạm dừng / hết hàng (${res.availableOffers}/${res.checkedOffers} nguồn còn hàng).`
          : `Đã cập nhật tồn kho & giá vốn từ ${res.checkedOffers} nguồn NCC (${res.availableOffers} nguồn còn hàng).`;
      showToast(msg);
      await load();
      await refreshBadges();
    } catch (err) {
      showError(err);
    } finally {
      setSyncingOffersId(null);
    }
  };

  const primaryFormOffer = linkSupplierEnabled ? (formOffers[0] ?? null) : null;
  const primaryFormOriginalLabel = primaryFormOffer
    ? formatOriginalPrice(primaryFormOffer.originalPrice, primaryFormOffer.originalCurrency)
    : null;
  const previewCost = Number(form.costVnd) || 0;
  const previewPrice = Number(form.priceVnd) || 0;
  const previewProfit = previewPrice - previewCost;
  const previewMargin = previewCost > 0 ? Math.round((previewProfit / previewCost) * 100) : 0;

  return (
    <>
      <PageHeader
        title="Sản phẩm & nguồn NCC"
        description="Quản lý danh mục, giá bán, chính sách bảo hành và liên kết nhiều nhà cung cấp theo độ ưu tiên."
      >
        <button
          type="button"
          disabled={syncingAll}
          onClick={() => void handleSyncAllSuppliers()}
          className={ROW_BUTTON_CLASS}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${syncingAll ? 'motion-safe:animate-spin' : ''}`} />
          Đồng bộ NCC
        </button>
        <Link to="/admin/categories" className={ROW_BUTTON_CLASS}>
          <FolderPlus className="h-3.5 w-3.5" /> Danh mục ({categories.length})
        </Link>
        <button
          type="button"
          onClick={openCreate}
          className="btn-primary inline-flex cursor-pointer items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm"
        >
          <Plus className="h-4 w-4" /> Thêm sản phẩm
        </button>
      </PageHeader>

      <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Tổng sản phẩm" value={String(summary.total)} icon={Box} tone="active" />
        <StatCard label="Đang bán" value={String(summary.active)} icon={CheckCircle2} tone="good" />
        <StatCard
          label="Tạm dừng giá"
          value={String(summary.paused)}
          icon={AlertTriangle}
          tone={summary.paused > 0 ? 'warning' : 'good'}
        />
        <StatCard label="Đã gắn NCC" value={String(summary.withOffers)} icon={Link2} tone="active" />
      </div>

      <div className="mt-5 flex flex-col gap-2 sm:flex-row">
        <ListSearchInput value={search} onChange={setSearch} placeholder="Tìm tên, slug..." />
        <select
          value={catFilter}
          onChange={(e) => setCatFilter(e.target.value)}
          className="input-field w-full sm:w-52"
        >
          <option value="">Tất cả danh mục</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="input-field w-full sm:w-48"
        >
          <option value="">Mọi trạng thái</option>
          <option value="active">Đang bán</option>
          <option value="paused_price_anomaly">Biến động giá &gt;30%</option>
          <option value="paused_loss_risk">Nguy cơ bán lỗ</option>
          <option value="out_of_stock">Hết hàng</option>
          <option value="archived">Đã ẩn</option>
        </select>
      </div>

      {error && <LoadError message={error} onRetry={() => void load()} />}
      {loading && <Loading />}
      {!loading && !error && filtered.length === 0 && (
        <EmptyState message="Không có sản phẩm nào khớp bộ lọc." />
      )}

      {!loading && !error && filtered.length > 0 && (
        <DataTable
          className="mt-4"
          minWidth={1060}
          sort={sorted.sort}
          onSort={sorted.toggle}
          columns={[
            { label: 'Sản phẩm' },
            { label: 'Giá vốn', numeric: true },
            { label: 'Giá bán', numeric: true },
            { label: 'Lãi dự kiến', numeric: true },
            { label: 'Kho / Tồn NCC', numeric: true },
            { label: 'Trạng thái' },
            { label: 'Hiển thị' },
            { label: 'Hết hàng' },
            { label: 'Thao tác', hidden: true, sortable: false },
          ]}
        >
          {sorted.rows.map((p) => {
            const profit = p.priceVnd - p.costVnd;
            return (
              <tr key={p.id}>
                <td className="py-3.5 pr-4">
                  <div className="flex items-center gap-3">
                    {p.logoUrl ? (
                      <img
                        src={p.logoUrl}
                        alt={p.name}
                        className="h-10 w-10 shrink-0 rounded-xl border border-zinc-200 bg-white object-cover dark:border-zinc-700 dark:bg-zinc-900"
                      />
                    ) : (
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-zinc-200 bg-zinc-50 text-zinc-400 dark:border-zinc-800 dark:bg-zinc-900">
                        <Box className="h-4.5 w-4.5" />
                      </span>
                    )}
                    <div className="min-w-0">
                      <div className="font-semibold text-zinc-950 dark:text-zinc-100">{p.name}</div>
                      <div className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                        {p.categoryName} · {FULFILLMENT_LABELS[p.fulfillmentMode] ?? p.fulfillmentMode}
                        {p.offers.length > 0 && (
                          <>
                            {' · '}
                            <span className="text-cyan-700 dark:text-cyan-400">
                              Chính: {p.offers[0].supplierName}
                              {p.offers.length > 1 ? ` (+${p.offers.length - 1} dự phòng)` : ''}
                            </span>
                          </>
                        )}
                        {p.variants && p.variants.length > 0 && ` · ${p.variants.length} biến thể`}
                      </div>
                      {p.pauseReason && (
                        <div className="mt-1 text-xs text-amber-700 dark:text-amber-300">
                          {p.pauseReason}
                          {p.pendingCostVnd !== null && ` (giá vốn mới: ${formatVnd(p.pendingCostVnd)})`}
                        </div>
                      )}
                    </div>
                  </div>
                </td>
                <td className="font-mono-num py-3.5 pr-4 text-right text-xs text-zinc-500 dark:text-zinc-400">
                  <div>{formatVnd(p.costVnd)}</div>
                  {getPrimaryOfferPriceHint(p) && (
                    <div className="mt-0.5 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                      {getPrimaryOfferPriceHint(p)}
                    </div>
                  )}
                </td>
                <td className="font-mono-num py-3.5 pr-4 text-right text-xs font-semibold">
                  {(() => {
                    const activeVariants = (p.variants ?? []).filter((v) => v.isActive);
                    if (activeVariants.length === 0) return formatVnd(p.priceVnd);
                    const prices = activeVariants.map((v) => v.priceVnd);
                    const minPrice = Math.min(...prices);
                    const maxPrice = Math.max(...prices);
                    return minPrice === maxPrice
                      ? formatVnd(minPrice)
                      : `${formatVnd(minPrice)} – ${formatVnd(maxPrice)}`;
                  })()}
                </td>
                <td
                  className={`font-mono-num py-3.5 pr-4 text-right text-xs font-semibold ${
                    profit >= 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-red-600 dark:text-red-400'
                  }`}
                >
                  {formatVnd(profit)}
                </td>
                <td className="font-mono-num py-3.5 pr-4 text-right text-xs">
                  {(() => {
                    if (p.fulfillmentMode === 'stock' || p.offers.length === 0) {
                      return p.stockAvailable;
                    }
                    const sortedOffers = [...p.offers].sort((a, b) => a.priority - b.priority);
                    const activeOffers = sortedOffers.filter(
                      (o) => o.isActive && o.supplierIsActive !== false,
                    );
                    const primary = activeOffers[0];
                    const inStockBackup = activeOffers
                      .slice(1)
                      .find((o) => o.stockCount === null || o.stockCount > 0);
                    const anyInStock = activeOffers.some(
                      (o) => o.stockCount === null || o.stockCount > 0,
                    );

                    const primaryOos =
                      primary && primary.stockCount !== null && primary.stockCount === 0;
                    const supplierBadge = !anyInStock ? (
                      <span className="inline-flex rounded-full border border-rose-500/25 bg-rose-500/10 px-2 py-0.5 text-[11px] font-semibold text-rose-700 dark:text-rose-300">
                        NCC: 0 (Hết)
                      </span>
                    ) : primaryOos && inStockBackup ? (
                      <span className="inline-flex rounded-full border border-amber-500/25 bg-amber-500/10 px-2 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                        DP: {inStockBackup.stockCount === null ? 'Còn' : inStockBackup.stockCount}
                      </span>
                    ) : primary?.stockCount === null ? (
                      <span className="inline-flex rounded-full border border-sky-500/25 bg-sky-500/10 px-2 py-0.5 text-[11px] font-semibold text-sky-700 dark:text-sky-300">
                        NCC: Còn
                      </span>
                    ) : (
                      <span className="inline-flex rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                        NCC: {primary?.stockCount ?? 0}
                      </span>
                    );

                    if (p.fulfillmentMode === 'stock_then_supplier') {
                      return (
                        <div className="inline-flex flex-col items-end gap-1">
                          <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                            Kho: {p.stockAvailable}
                          </span>
                          {supplierBadge}
                        </div>
                      );
                    }
                    return supplierBadge;
                  })()}
                </td>
                <td className="py-3.5 pr-4">
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                      SALE_STATUS_STYLES[p.saleStatus] ?? ''
                    }`}
                  >
                    {SALE_STATUS_LABELS[p.saleStatus] ?? p.saleStatus}
                  </span>
                </td>
                <td className="py-3.5 pr-4 text-center">
                  <Switch
                    checked={p.saleStatus !== 'archived'}
                    disabled={updatingStatusId === p.id}
                    label={p.saleStatus !== 'archived' ? `Ẩn ${p.name}` : `Hiển thị ${p.name}`}
                    onChange={() =>
                      void handleUpdateStatus(
                        p,
                        p.saleStatus === 'archived' ? 'active' : 'archived',
                        p.saleStatus === 'archived'
                          ? `Đã hiển thị "${p.name}" cho khách hàng.`
                          : `Đã ẩn "${p.name}" khỏi cửa hàng.`,
                      )
                    }
                  />
                </td>
                <td className="py-3.5 pr-4 text-center">
                  <Switch
                    tone="danger"
                    checked={p.saleStatus === 'out_of_stock'}
                    disabled={updatingStatusId === p.id || p.saleStatus === 'archived'}
                    label={
                      p.saleStatus === 'archived'
                        ? 'Sản phẩm đang ẩn khỏi khách hàng'
                        : p.saleStatus === 'out_of_stock'
                          ? `Mở bán lại ${p.name}`
                          : `Đánh dấu hết hàng ${p.name}`
                    }
                    onChange={() =>
                      void handleUpdateStatus(
                        p,
                        p.saleStatus === 'out_of_stock' ? 'active' : 'out_of_stock',
                        p.saleStatus === 'out_of_stock'
                          ? `Đã chuyển "${p.name}" sang trạng thái Đang bán.`
                          : `Đã đánh dấu "${p.name}" Hết hàng.`,
                      )
                    }
                  />
                </td>
                <td className="whitespace-nowrap py-3.5 text-right">
                  <div className="inline-flex items-center gap-1.5">
                    {(p.saleStatus === 'paused_price_anomaly' || p.saleStatus === 'paused_loss_risk') && (
                      <button
                        type="button"
                        onClick={() => void handleApprovePrice(p)}
                        className={ROW_BUTTON_CLASS}
                      >
                        Duyệt giá
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => openOfferModal(p)}
                      className={ROW_BUTTON_CLASS}
                    >
                      <Link2 className="h-3.5 w-3.5" /> NCC ({p.offers.length})
                    </button>
                    <button type="button" onClick={() => openEdit(p)} className={ROW_BUTTON_CLASS}>
                      <Pencil className="h-3.5 w-3.5" /> Sửa
                    </button>
                    <button
                      type="button"
                      disabled={p.orderCount > 0}
                      title={
                        p.orderCount > 0
                          ? `Không thể xóa khi đã có ${p.orderCount} đơn hàng; hãy tắt hiển thị để ẩn`
                          : 'Xóa sản phẩm'
                      }
                      onClick={() => setDeleteTarget(p)}
                      className="inline-flex cursor-pointer items-center justify-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-600 transition-colors hover:border-red-300 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-red-900/60 dark:bg-zinc-900 dark:text-red-400 dark:hover:bg-red-500/10"
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Xóa
                    </button>
                  </div>
                </td>
              </tr>
            );
          })}
        </DataTable>
      )}

      {formOpen && (
        <Modal
          title={editingId ? 'Chỉnh sửa sản phẩm' : 'Tạo sản phẩm mới'}
          onClose={() => setFormOpen(false)}
          size="xl"
        >
          <form onSubmit={handleSave} className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <div className="space-y-3 rounded-2xl border border-cyan-500/25 bg-cyan-500/[0.04] p-4 sm:col-span-2 dark:border-cyan-400/25 dark:bg-cyan-400/[0.05]">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <h3 className="text-sm font-semibold text-zinc-950 dark:text-zinc-100">
                    Liên kết sản phẩm nhà cung cấp
                  </h3>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Duyệt sản phẩm từ tất cả nhà cung cấp, tự động điền thông tin hiển thị, theo dõi tồn kho NCC, giá USD gốc và gắn nguồn dự phòng khi nguồn chính hết hàng.
                  </p>
                </div>
                <Switch
                  checked={linkSupplierEnabled}
                  label="Bật liên kết sản phẩm nhà cung cấp"
                  onChange={handleToggleLinkSupplier}
                />
              </div>

              {autoFilledFrom && linkSupplierEnabled && (
                <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-400/25 dark:bg-emerald-400/10 dark:text-emerald-200">
                  Đã tự động điền từ <strong>{autoFilledFrom}</strong>. Bạn hoàn toàn có thể chỉnh sửa lại tên sản phẩm, slug, mô tả hoặc giá bán hiển thị cho khách hàng ở bên dưới.
                </div>
              )}

              {linkSupplierEnabled && (
                <SupplierOfferLinker
                  offers={formOffers}
                  onChangeOffers={(next) => {
                    setFormOffers(next);
                    if (next.length > 0) {
                      setForm((prev) => ({
                        ...prev,
                        fulfillmentMode:
                          prev.fulfillmentMode === 'stock_then_supplier'
                            ? 'stock_then_supplier'
                            : 'supplier',
                      }));
                    }
                  }}
                  suppliers={suppliers}
                  catalog={catalogState}
                  onLoadCatalog={(supplierId) => void loadAllSupplierCatalog(supplierId, true)}
                  onApplyToForm={handleApplyDraftOfferToForm}
                />
              )}
            </div>

            <div className="sm:col-span-2">
              <LogoUploader
                value={form.logoUrl}
                onChange={(url) => setForm((prev) => ({ ...prev, logoUrl: url }))}
                label="Ảnh logo sản phẩm"
                fallbackIcon={Box}
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-zinc-500">Danh mục</label>
              <select
                value={form.categoryId}
                onChange={(e) => setForm({ ...form, categoryId: e.target.value })}
                className="input-field"
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-zinc-500">Tên sản phẩm</label>
              <input
                required
                value={form.name}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    name: e.target.value,
                    slug: editingId ? prev.slug : slugifyVietnamese(e.target.value),
                  }))
                }
                placeholder="VD: ChatGPT Plus 1 tháng"
                className="input-field"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-zinc-500">Slug URL</label>
              <input
                required
                value={form.slug}
                onChange={(e) => setForm({ ...form, slug: e.target.value })}
                placeholder="chatgpt-plus-1-thang"
                className="input-field font-mono-num"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-zinc-500">Mô tả ngắn</label>
              <input
                value={form.shortDescription}
                onChange={(e) => setForm({ ...form, shortDescription: e.target.value })}
                placeholder="Hiển thị trên thẻ sản phẩm"
                className="input-field"
              />
            </div>
            <div className="space-y-1 sm:col-span-2">
              <label className="text-xs font-medium text-zinc-500">Mô tả chi tiết</label>
              <textarea
                rows={8}
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                placeholder="Nhập hướng dẫn sử dụng, tính năng chi tiết, lưu ý khi nhận hàng..."
                className="input-field min-h-[200px] resize-y leading-relaxed"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-zinc-500">Cách giao hàng</label>
              <select
                value={form.fulfillmentMode}
                onChange={(e) => setForm({ ...form, fulfillmentMode: e.target.value })}
                className="input-field"
              >
                <option value="stock">Kho riêng</option>
                <option value="supplier">Tự động NCC</option>
                <option value="stock_then_supplier">Kho riêng trước, sau đó NCC</option>
                <option value="manual">Giao tay</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-zinc-500">Cơ chế định giá</label>
              <select
                value={form.pricingMode}
                onChange={(e) => setForm({ ...form, pricingMode: e.target.value })}
                className="input-field"
              >
                <option value="fixed">Giá cố định</option>
                <option value="auto_margin">Tự động theo % lãi</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-zinc-500">Giá vốn (VNĐ)</label>
              <input
                type="number"
                min={0}
                value={form.costVnd}
                onChange={(e) => setForm({ ...form, costVnd: e.target.value })}
                className="input-field font-mono-num"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-zinc-500">Giá bán (VNĐ)</label>
              <input
                type="number"
                min={0}
                max={100000000}
                value={form.priceVnd}
                onChange={(e) => setForm({ ...form, priceVnd: e.target.value })}
                className="input-field font-mono-num"
              />
            </div>
            <div className="rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-2.5 text-xs sm:col-span-2 dark:border-zinc-800 dark:bg-zinc-950/60">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  Lợi nhuận dự kiến:{' '}
                  <strong
                    className={`font-mono-num ${
                      previewProfit >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-red-600 dark:text-red-400'
                    }`}
                  >
                    {formatVnd(previewProfit)} ({previewMargin}%)
                  </strong>
                </span>
                {primaryFormOffer && (
                  <span className="text-[11px] text-zinc-600 dark:text-zinc-300">
                    Nguồn chính: <strong>{primaryFormOffer.supplierName}</strong>
                    {primaryFormOriginalLabel && (
                      <>
                        {' · '}Giá gốc:{' '}
                        <strong className="font-mono-num text-emerald-700 dark:text-emerald-300">
                          {primaryFormOriginalLabel}
                        </strong>
                      </>
                    )}
                    {' · '}Tồn NCC:{' '}
                    <strong className="font-mono-num">
                      {primaryFormOffer.stockCount === null
                        ? 'Còn hàng'
                        : primaryFormOffer.stockCount === 0
                          ? 'Hết hàng (0)'
                          : primaryFormOffer.stockCount}
                    </strong>
                    {formOffers.length > 1 && ` · +${formOffers.length - 1} nguồn dự phòng`}
                  </span>
                )}
              </div>
            </div>
            {form.pricingMode === 'auto_margin' && (
              <div className="space-y-1">
                <label className="text-xs font-medium text-zinc-500">% lợi nhuận mục tiêu</label>
                <input
                  type="number"
                  min={0}
                  max={500}
                  value={form.marginPct}
                  onChange={(e) => setForm({ ...form, marginPct: e.target.value })}
                  className="input-field font-mono-num"
                />
              </div>
            )}
            <div className="space-y-1">
              <label className="text-xs font-medium text-zinc-500">Trạng thái bán</label>
              <select
                value={form.saleStatus}
                onChange={(e) => setForm({ ...form, saleStatus: e.target.value })}
                className="input-field"
              >
                <option value="active">Đang bán</option>
                <option value="out_of_stock">Hết hàng</option>
                <option value="archived">Ẩn</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-zinc-500">Kiểu bảo hành</label>
              <select
                value={form.warrantyType}
                onChange={(e) => setForm({ ...form, warrantyType: e.target.value })}
                className="input-field"
              >
                <option value="none">Không bảo hành</option>
                <option value="days">Theo ngày</option>
                <option value="months">Theo tháng</option>
                <option value="lifetime">Trọn đời</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-zinc-500">Số ngày / tháng BH</label>
              <input
                type="number"
                min={0}
                value={form.warrantyDuration}
                onChange={(e) => setForm({ ...form, warrantyDuration: e.target.value })}
                className="input-field font-mono-num"
              />
            </div>
            <div className="space-y-1 sm:col-span-2">
              <label className="text-xs font-medium text-zinc-500">Điều kiện bảo hành</label>
              <textarea
                rows={2}
                value={form.warrantyTerms}
                onChange={(e) => setForm({ ...form, warrantyTerms: e.target.value })}
                className="input-field"
              />
            </div>
            <div className="space-y-3 rounded-2xl border border-zinc-200 bg-zinc-50/70 p-4 sm:col-span-2 dark:border-zinc-800 dark:bg-zinc-950/50">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-zinc-950 dark:text-zinc-100">
                    Biến thể &amp; gói bảo hành (tùy chọn)
                  </h3>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    VD: BH 1 Tuần = 199.000₫, BH 1 Tháng = 299.000₫. Khi có biến thể, giá và thời hạn bảo hành sẽ tự lấy theo gói khách chọn.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={addVariantRow}
                  className={ROW_BUTTON_CLASS}
                >
                  <Plus className="h-3.5 w-3.5" /> Thêm biến thể
                </button>
              </div>

              {form.variants.length === 0 ? (
                <p className="rounded-xl border border-dashed border-zinc-300 px-3 py-3 text-center text-xs text-zinc-500 dark:border-zinc-700 dark:text-zinc-400">
                  Chưa có biến thể nào — sản phẩm sẽ dùng giá bán và bảo hành mặc định ở trên.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {form.variants.map((variant) => (
                    <div
                      key={variant.localKey}
                      className="space-y-2.5 rounded-xl border border-zinc-200 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-900/90"
                    >
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1.5fr_1fr_1fr_auto]">
                        <div className="space-y-1">
                          <label className="text-[11px] font-medium text-zinc-500">Tên biến thể *</label>
                          <input
                            required
                            value={variant.name}
                            onChange={(e) => updateVariantRow(variant.localKey, { name: e.target.value })}
                            placeholder="VD: BH 1 Tháng"
                            className="input-field"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-[11px] font-medium text-zinc-500">Giá bán (VNĐ) *</label>
                          <input
                            required
                            type="number"
                            min={0}
                            max={100000000}
                            value={variant.priceVnd}
                            onChange={(e) => updateVariantRow(variant.localKey, { priceVnd: e.target.value })}
                            className="input-field font-mono-num"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-[11px] font-medium text-zinc-500">Giá vốn (tùy chọn)</label>
                          <input
                            type="number"
                            min={0}
                            value={variant.costVnd}
                            onChange={(e) => updateVariantRow(variant.localKey, { costVnd: e.target.value })}
                            placeholder="Dùng giá vốn gốc"
                            className="input-field font-mono-num"
                          />
                        </div>
                        <div className="flex items-end">
                          <button
                            type="button"
                            onClick={() => removeVariantRow(variant.localKey)}
                            aria-label="Xóa biến thể"
                            title="Xóa biến thể"
                            className="inline-flex h-[38px] w-[38px] cursor-pointer items-center justify-center rounded-lg border border-red-200 bg-white text-red-600 transition-colors hover:bg-red-50 dark:border-red-900/60 dark:bg-zinc-900 dark:text-red-400 dark:hover:bg-red-500/10"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_110px_1.5fr_auto] sm:items-end">
                        <div className="space-y-1">
                          <label className="text-[11px] font-medium text-zinc-500">Kiểu bảo hành</label>
                          <select
                            value={variant.warrantyType}
                            onChange={(e) => updateVariantRow(variant.localKey, { warrantyType: e.target.value })}
                            className="input-field"
                          >
                            <option value="none">Không bảo hành</option>
                            <option value="days">Theo ngày</option>
                            <option value="months">Theo tháng</option>
                            <option value="lifetime">Trọn đời</option>
                          </select>
                        </div>
                        <div className="space-y-1">
                          <label className="text-[11px] font-medium text-zinc-500">Số ngày / tháng</label>
                          <input
                            type="number"
                            min={0}
                            disabled={variant.warrantyType === 'none' || variant.warrantyType === 'lifetime'}
                            value={variant.warrantyDuration}
                            onChange={(e) =>
                              updateVariantRow(variant.localKey, { warrantyDuration: e.target.value })
                            }
                            className="input-field font-mono-num disabled:opacity-50"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-[11px] font-medium text-zinc-500">Ghi chú BH (tùy chọn)</label>
                          <input
                            value={variant.warrantyTerms}
                            onChange={(e) =>
                              updateVariantRow(variant.localKey, { warrantyTerms: e.target.value })
                            }
                            placeholder="Để trống sẽ dùng điều kiện BH chung"
                            className="input-field"
                          />
                        </div>
                        <div className="flex items-center gap-3 pb-1.5 text-xs">
                          <label className="inline-flex cursor-pointer items-center gap-1.5 text-zinc-700 dark:text-zinc-300">
                            <input
                              type="radio"
                              name="default-variant"
                              checked={variant.isDefault}
                              onChange={() => updateVariantRow(variant.localKey, { isDefault: true, isActive: true })}
                            />
                            Mặc định
                          </label>
                          <label className="inline-flex cursor-pointer items-center gap-1.5 text-zinc-700 dark:text-zinc-300">
                            <input
                              type="checkbox"
                              checked={variant.isActive}
                              onChange={(e) =>
                                updateVariantRow(variant.localKey, {
                                  isActive: e.target.checked,
                                  isDefault: e.target.checked ? variant.isDefault : false,
                                })
                              }
                            />
                            Hiện
                          </label>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <label className="flex items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300">
              <input
                type="checkbox"
                checked={form.customerInputRequired}
                onChange={(e) => setForm({ ...form, customerInputRequired: e.target.checked })}
              />
              Yêu cầu khách nhập email / tài khoản
            </label>
            <div className="space-y-1">
              <label className="text-xs font-medium text-zinc-500">Ngưỡng cảnh báo tồn kho</label>
              <input
                type="number"
                min={0}
                value={form.lowStockThreshold}
                onChange={(e) => setForm({ ...form, lowStockThreshold: e.target.value })}
                className="input-field font-mono-num"
              />
            </div>
            {form.customerInputRequired && (
              <>
                <input
                  value={form.customerInputLabel}
                  onChange={(e) => setForm({ ...form, customerInputLabel: e.target.value })}
                  placeholder="Nhãn ô nhập (VD: Email Canva)"
                  className="input-field"
                />
                <input
                  value={form.customerInputPlaceholder}
                  onChange={(e) => setForm({ ...form, customerInputPlaceholder: e.target.value })}
                  placeholder="Gợi ý (VD: tenban@gmail.com)"
                  className="input-field"
                />
              </>
            )}
            <div className="flex justify-end gap-2 pt-2 sm:col-span-2">
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="btn-secondary cursor-pointer px-4 py-2 text-sm"
              >
                Hủy
              </button>
              <button type="submit" className="btn-primary cursor-pointer px-5 py-2 text-sm">
                Lưu sản phẩm
              </button>
            </div>
          </form>
        </Modal>
      )}

      {offerProduct && (
        <Modal
          title={`Nguồn NCC: ${offerProduct.name}`}
          onClose={() => setOfferProduct(null)}
          size="xl"
        >
          <div className="space-y-4">
            <SupplierOfferLinker
              offers={modalOffers}
              onChangeOffers={setModalOffers}
              suppliers={suppliers}
              catalog={catalogState}
              onLoadCatalog={(supplierId) => void loadAllSupplierCatalog(supplierId, true)}
            />

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-200 pt-3 dark:border-zinc-800">
              <button
                type="button"
                disabled={syncingOffersId === offerProduct.id || offerProduct.offers.length === 0}
                onClick={() => void handleSyncProductOffers(offerProduct.id)}
                className={ROW_BUTTON_CLASS}
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${
                    syncingOffersId === offerProduct.id ? 'motion-safe:animate-spin' : ''
                  }`}
                />
                Kiểm tra tồn &amp; giá ngay
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setOfferProduct(null)}
                  className="btn-secondary cursor-pointer px-4 py-2 text-sm"
                >
                  Đóng
                </button>
                <button
                  type="button"
                  disabled={savingOffers}
                  onClick={() => void handleSaveModalOffers()}
                  className="btn-primary cursor-pointer px-4 py-2 text-sm"
                >
                  {savingOffers ? 'Đang lưu...' : 'Lưu danh sách NCC'}
                </button>
              </div>
            </div>
          </div>
        </Modal>
      )}

      {deleteTarget && (
        <Modal title="Xác nhận xóa sản phẩm" onClose={() => setDeleteTarget(null)} size="md">
          <div className="space-y-4">
            <p className="text-sm text-zinc-700 dark:text-zinc-300">
              Bạn có chắc chắn muốn xóa sản phẩm <strong>{deleteTarget.name}</strong>? Hành động này không thể hoàn tác.
            </p>
            {(deleteTarget.stockAvailable > 0 || deleteTarget.offers.length > 0) && (
              <div className="rounded-xl border border-amber-500/25 bg-amber-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-amber-800 dark:border-amber-400/25 dark:bg-amber-400/10 dark:text-amber-200">
                Lưu ý: Sản phẩm này đang có{' '}
                {deleteTarget.stockAvailable > 0 && (
                  <strong>{deleteTarget.stockAvailable} mục kho chưa bán</strong>
                )}
                {deleteTarget.stockAvailable > 0 && deleteTarget.offers.length > 0 && ' và '}
                {deleteTarget.offers.length > 0 && (
                  <strong>{deleteTarget.offers.length} liên kết NCC</strong>
                )}
                ; tất cả sẽ bị xóa theo.
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="btn-secondary cursor-pointer px-4 py-2 text-sm"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="btn-danger cursor-pointer px-4 py-2 text-sm"
              >
                {deleting ? 'Đang xóa...' : 'Xóa sản phẩm'}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
