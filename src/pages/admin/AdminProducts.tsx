import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Box,
  CheckCircle2,
  FolderPlus,
  Link2,
  Pencil,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import { LogoUploader } from '../../components/LogoUploader.tsx';
import { Modal } from '../../components/Modal.tsx';
import { apiRequest } from '../../lib/api.ts';
import {
  FULFILLMENT_LABELS,
  SALE_STATUS_LABELS,
  SALE_STATUS_STYLES,
  formatVnd,
  slugifyVietnamese,
} from '../../lib/format.ts';
import { Link } from '../../lib/router.tsx';
import { showError, showToast } from '../../lib/toast.ts';
import { useAdminContext } from './AdminLayout.tsx';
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
  externalProductId: string;
  priority: number;
  costVnd: number;
  stockCount: number | null;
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

interface SupplierLite {
  id: string;
  code: string;
  name: string;
  hasApiKey: boolean;
}

interface SupplierCatalogItem {
  externalProductId: string;
  name: string;
  costVnd: number;
  originalPrice: number;
  currency: string;
  stockCount: number | null;
  available: boolean;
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

/** Trang quản lý sản phẩm, danh mục và gắn nhiều nguồn NCC với chọn trực tiếp từ catalog NCC. */
export function AdminProducts() {
  const { refreshBadges } = useAdminContext();
  const [categories, setCategories] = useState<AdminCategory[]>([]);
  const [products, setProducts] = useState<AdminProduct[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierLite[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [updatingStatusId, setUpdatingStatusId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AdminProduct | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [offerProduct, setOfferProduct] = useState<AdminProduct | null>(null);
  const [newOffer, setNewOffer] = useState({
    supplierId: '',
    externalProductId: '',
    priority: '1',
    costVnd: '0',
  });
  const [supCatalog, setSupCatalog] = useState<SupplierCatalogItem[]>([]);
  const [supCatalogSearch, setSupCatalogSearch] = useState('');
  const [supCatalogLoading, setSupCatalogLoading] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [pRes, sRes] = await Promise.all([
        apiRequest<{ categories: AdminCategory[]; products: AdminProduct[] }>('/api/admin/products'),
        apiRequest<{ suppliers: SupplierLite[] }>('/api/admin/suppliers'),
      ]);
      setCategories(pRes.categories);
      setProducts(pRes.products);
      setSuppliers(sRes.suppliers);
      setOfferProduct((prev) =>
        prev ? (pRes.products.find((item) => item.id === prev.id) ?? null) : null,
      );
      setNewOffer((prev) =>
        prev.supplierId || !sRes.suppliers[0] ? prev : { ...prev, supplierId: sRes.suppliers[0].id },
      );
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
    (p) => p.stockAvailable,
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
    setForm({ ...EMPTY_FORM, categoryId: categories[0]?.id ?? '' });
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
      marginPct: p.marginPct !== null ? String(p.marginPct) : '15',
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
    setFormOpen(true);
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

  const handleAddOffer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!offerProduct) return;
    try {
      await apiRequest(`/api/admin/products/${offerProduct.id}/offers`, {
        method: 'POST',
        body: JSON.stringify({
          supplierId: newOffer.supplierId,
          externalProductId: newOffer.externalProductId.trim(),
          priority: Number(newOffer.priority),
          costVnd: Number(newOffer.costVnd),
          isActive: true,
        }),
      });
      showToast('Đã gắn nguồn NCC.');
      setNewOffer((prev) => ({ ...prev, externalProductId: '' }));
      await load();
    } catch (err) {
      showError(err);
    }
  };

  const handleDeleteOffer = async (productId: string, offerId: string) => {
    try {
      await apiRequest(`/api/admin/products/${productId}/offers/${offerId}`, { method: 'DELETE' });
      showToast('Đã gỡ nguồn NCC.');
      await load();
    } catch (err) {
      showError(err);
    }
  };

  const handleFetchSupCatalog = async () => {
    if (!newOffer.supplierId) return;
    setSupCatalogLoading(true);
    try {
      const res = await apiRequest<{ items: SupplierCatalogItem[] }>(
        `/api/admin/suppliers/${newOffer.supplierId}/catalog`,
      );
      setSupCatalog(res.items);
      showToast(`Đã tải ${res.items.length} sản phẩm từ NCC.`, 'info');
    } catch (err) {
      showError(err);
    } finally {
      setSupCatalogLoading(false);
    }
  };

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
            { label: 'Kho', numeric: true },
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
                        {p.categoryName} · {FULFILLMENT_LABELS[p.fulfillmentMode] ?? p.fulfillmentMode} ·{' '}
                        {p.offers.length} NCC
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
                  {formatVnd(p.costVnd)}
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
                <td className="font-mono-num py-3.5 pr-4 text-right text-xs">{p.stockAvailable}</td>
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
                      onClick={() => {
                        setOfferProduct(p);
                        setSupCatalog([]);
                      }}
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
              Lợi nhuận dự kiến:{' '}
              <strong
                className={`font-mono-num ${
                  previewProfit >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'
                }`}
              >
                {formatVnd(previewProfit)} ({previewMargin}%)
              </strong>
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
            <div className="divide-y divide-zinc-200 rounded-xl border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
              {offerProduct.offers.length === 0 ? (
                <div className="p-4 text-xs text-zinc-500">Chưa gắn nguồn NCC nào.</div>
              ) : (
                offerProduct.offers.map((offer) => (
                  <div
                    key={offer.id}
                    className="flex items-center justify-between gap-3 px-4 py-3 text-sm"
                  >
                    <div>
                      <span className="font-mono-num mr-2 rounded bg-cyan-500/10 px-1.5 py-0.5 text-xs font-semibold text-cyan-700 dark:text-cyan-300">
                        #{offer.priority}
                      </span>
                      <strong>{offer.supplierName}</strong>
                      <span className="ml-2 font-mono-num text-xs text-zinc-500">
                        ID: {offer.externalProductId}
                      </span>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-mono-num text-xs font-semibold">
                        {formatVnd(offer.costVnd)}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleDeleteOffer(offerProduct.id, offer.id)}
                        className="cursor-pointer text-xs font-medium text-red-600 hover:underline dark:text-red-400"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            <form onSubmit={handleAddOffer} className="grid grid-cols-1 gap-2.5 sm:grid-cols-[1.5fr_1fr_80px_110px_auto]">
              <select
                required
                value={newOffer.supplierId}
                onChange={(e) => {
                  setNewOffer({ ...newOffer, supplierId: e.target.value });
                  setSupCatalog([]);
                }}
                className="input-field"
              >
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.hasApiKey ? 'Có key' : 'Chưa key'})
                  </option>
                ))}
              </select>
              <input
                required
                value={newOffer.externalProductId}
                onChange={(e) => setNewOffer({ ...newOffer, externalProductId: e.target.value })}
                placeholder="ID SP tại NCC"
                className="input-field font-mono-num"
              />
              <input
                required
                type="number"
                min={1}
                value={newOffer.priority}
                onChange={(e) => setNewOffer({ ...newOffer, priority: e.target.value })}
                placeholder="Ưu tiên"
                title="Độ ưu tiên (nhỏ hơn chạy trước)"
                className="input-field font-mono-num"
              />
              <input
                type="number"
                min={0}
                value={newOffer.costVnd}
                onChange={(e) => setNewOffer({ ...newOffer, costVnd: e.target.value })}
                placeholder="Giá vốn"
                className="input-field font-mono-num"
              />
              <button type="submit" className="btn-primary cursor-pointer px-4 py-2 text-sm">
                Gắn
              </button>
            </form>

            <div className="space-y-2 border-t border-zinc-200 pt-3 dark:border-zinc-800">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={supCatalogLoading}
                  onClick={() => void handleFetchSupCatalog()}
                  className={ROW_BUTTON_CLASS}
                >
                  <Search className="h-3.5 w-3.5" />
                  {supCatalogLoading ? 'Đang tải danh mục NCC...' : 'Tải danh mục NCC để chọn nhanh'}
                </button>
                {supCatalog.length > 0 && (
                  <input
                    value={supCatalogSearch}
                    onChange={(e) => setSupCatalogSearch(e.target.value)}
                    placeholder="Lọc SP trong danh mục NCC..."
                    className="input-field sm:w-64"
                  />
                )}
              </div>
              {supCatalog.length > 0 && (
                <div className="scrollbar-thin max-h-56 overflow-y-auto rounded-xl border border-zinc-200 dark:border-zinc-800">
                  <table className="w-full text-left text-xs">
                    <tbody className="divide-y divide-zinc-200/70 dark:divide-zinc-800">
                      {supCatalog
                        .filter((item) =>
                          item.name.toLowerCase().includes(supCatalogSearch.trim().toLowerCase()),
                        )
                        .slice(0, 60)
                        .map((item) => (
                          <tr key={item.externalProductId} className="hover:bg-zinc-50 dark:hover:bg-white/[0.03]">
                            <td className="px-3 py-2 font-mono-num">{item.externalProductId}</td>
                            <td className="px-3 py-2 font-medium">{item.name}</td>
                            <td className="px-3 py-2 text-right font-mono-num">{formatVnd(item.costVnd)}</td>
                            <td className="px-3 py-2 text-right">
                              <button
                                type="button"
                                onClick={() =>
                                  setNewOffer((prev) => ({
                                    ...prev,
                                    externalProductId: item.externalProductId,
                                    costVnd: String(item.costVnd),
                                  }))
                                }
                                className="cursor-pointer font-semibold text-cyan-600 hover:underline dark:text-cyan-400"
                              >
                                Chọn
                              </button>
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              )}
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
