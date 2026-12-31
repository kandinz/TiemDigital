import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  KeyRound,
  PackageSearch,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  Truck,
  Upload,
  Wallet,
} from 'lucide-react';
import { Modal } from '../../components/Modal.tsx';
import { apiRequest } from '../../lib/api.ts';
import {
  SUPPLIER_BADGE_DOT_CLASSES,
  SUPPLIER_CAPABILITY_LABELS,
  formatOriginalBalance,
  formatOriginalPrice,
  formatRelativeTime,
  formatVnd,
  toTelegramUrl,
} from '../../lib/format.ts';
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

interface SupplierRow {
  id: string;
  code: string;
  name: string;
  adapterKey: string;
  capabilityGroup: string;
  baseUrl: string;
  hasApiKey: boolean;
  botUrl: string | null;
  badgeColor: string | null;
  sortOrder: number;
  balanceVnd: number;
  balanceOriginal?: number | null;
  balanceCurrency?: string | null;
  balanceError?: string | null;
  supportsBalance?: boolean;
  defaultCurrency?: string;
  lowBalanceThresholdVnd: number;
  retryOnTimeout: boolean;
  isActive: boolean;
  lastSyncedAt: number | null;
  totalDelivered: number;
  warrantyClaims: number;
  defectRatePct: number;
  netWarrantyCostVnd: number;
}

interface AdapterMeta {
  adapterKey: string;
  capabilityGroup: string;
  supportsBalance?: boolean;
  defaultCurrency?: string;
}

interface CatalogItem {
  externalProductId: string;
  name: string;
  costVnd: number;
  originalPrice: number;
  currency: string;
  stockCount: number | null;
  available: boolean;
}

const EMPTY_FORM = {
  code: '',
  name: '',
  adapterKey: 'aitools',
  capabilityGroup: 'key_and_lookup',
  baseUrl: '',
  apiKey: '',
  botUrl: '',
  badgeColor: 'cyan',
  sortOrder: '0',
  lowBalanceThresholdVnd: '200000',
  retryOnTimeout: false,
  isActive: true,
};

const BADGE_COLOR_OPTIONS = [
  'indigo',
  'blue',
  'teal',
  'amber',
  'purple',
  'rose',
  'sky',
  'emerald',
  'orange',
  'cyan',
];

/** Trang quản lý nhà cung cấp MMO chi tiết: KPI, lọc/sắp xếp, xem danh mục, đồng bộ ví, sửa, xóa và nhập hàng loạt. */
export function AdminSuppliers() {
  const { refreshBadges } = useAdminContext();
  const [suppliers, setSuppliers] = useState<SupplierRow[]>([]);
  const [adapters, setAdapters] = useState<AdapterMeta[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [groupFilter, setGroupFilter] = useState('');
  const [keyFilter, setKeyFilter] = useState('');
  const [balanceFilter, setBalanceFilter] = useState('');
  const [rates, setRates] = useState<{ usdVndRate: number; idrVndRate: number } | null>(null);
  const [syncingAll, setSyncingAll] = useState(false);
  const [syncingBalances, setSyncingBalances] = useState(false);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const autoSyncedRef = useRef(false);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<SupplierRow | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkText, setBulkText] = useState('');
  const [bulkSaving, setBulkSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<SupplierRow | null>(null);
  const [catalogView, setCatalogView] = useState<{
    supplierId: string;
    supplierName: string;
    items: CatalogItem[];
  } | null>(null);
  const [catalogSearch, setCatalogSearch] = useState('');

  const load = useCallback(async (): Promise<SupplierRow[]> => {
    setError(null);
    try {
      const res = await apiRequest<{
        usdVndRate?: number;
        idrVndRate?: number;
        suppliers: SupplierRow[];
        registeredAdapters: AdapterMeta[];
      }>('/api/admin/suppliers');
      setSuppliers(res.suppliers);
      setAdapters(res.registeredAdapters);
      if (res.usdVndRate && res.idrVndRate) {
        setRates({ usdVndRate: res.usdVndRate, idrVndRate: res.idrVndRate });
      }
      return res.suppliers;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được danh sách nhà cung cấp');
      return [];
    } finally {
      setLoading(false);
    }
  }, []);

  const handleSyncBalances = useCallback(
    async (silent = false) => {
      setSyncingBalances(true);
      try {
        const res = await apiRequest<{
          syncedBalances: number;
          failedBalances: number;
          unsupportedBalances: number;
        }>('/api/admin/suppliers/sync-balances', { method: 'POST' });
        if (!silent) {
          const parts = [`Đã cập nhật số dư ${res.syncedBalances} NCC`];
          if (res.failedBalances > 0) parts.push(`${res.failedBalances} lỗi`);
          if (res.unsupportedBalances > 0) parts.push(`${res.unsupportedBalances} không hỗ trợ`);
          showToast(`${parts.join(' · ')}.`);
        }
        await load();
        await refreshBadges();
      } catch (err) {
        if (!silent) {
          showError(err);
        }
      } finally {
        setSyncingBalances(false);
      }
    },
    [load, refreshBadges],
  );

  useEffect(() => {
    let active = true;
    void (async () => {
      const list = await load();
      if (!active || autoSyncedRef.current || list.length === 0) return;
      const nowMs = Date.now();
      const needsSync = list.some(
        (s) =>
          s.isActive &&
          s.hasApiKey &&
          s.supportsBalance !== false &&
          (s.lastSyncedAt === null || nowMs - s.lastSyncedAt > 5 * 60 * 1000),
      );
      if (needsSync) {
        autoSyncedRef.current = true;
        void handleSyncBalances(true);
      }
    })();
    return () => {
      active = false;
    };
  }, [load, handleSyncBalances]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const balanceTier = (s: SupplierRow) =>
      s.supportsBalance === false ? 2 : s.lastSyncedAt !== null ? 0 : 1;
    return suppliers
      .filter((s) => {
        if (groupFilter && s.capabilityGroup !== groupFilter) return false;
        if (keyFilter === 'configured' && !s.hasApiKey) return false;
        if (keyFilter === 'missing' && s.hasApiKey) return false;
        if (balanceFilter === 'positive') {
          if (s.supportsBalance === false || s.lastSyncedAt === null || s.balanceVnd <= 0) return false;
        } else if (balanceFilter === 'low') {
          const isLow =
            s.supportsBalance !== false &&
            s.isActive &&
            s.hasApiKey &&
            s.lastSyncedAt !== null &&
            s.balanceVnd < s.lowBalanceThresholdVnd;
          if (!isLow) return false;
        } else if (balanceFilter === 'error') {
          if (!s.balanceError) return false;
        } else if (balanceFilter === 'unsynced') {
          if (s.supportsBalance === false || s.lastSyncedAt !== null) return false;
        } else if (balanceFilter === 'unsupported') {
          if (s.supportsBalance !== false) return false;
        }
        if (q) {
          const hay = `${s.name} ${s.code} ${s.adapterKey} ${s.botUrl ?? ''} ${s.baseUrl}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const tierDiff = balanceTier(a) - balanceTier(b);
        if (tierDiff !== 0) return tierDiff;
        if (balanceTier(a) === 0 && b.balanceVnd !== a.balanceVnd) {
          return b.balanceVnd - a.balanceVnd;
        }
        if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
        return a.name.localeCompare(b.name, 'vi');
      });
  }, [suppliers, search, groupFilter, keyFilter, balanceFilter]);

  const sorted = useTableSort(filtered, [
    (s) => s.sortOrder,
    (s) => s.name,
    (s) => (s.supportsBalance !== false && s.lastSyncedAt !== null ? s.balanceVnd : null),
    (s) => Number(s.hasApiKey),
    (s) => s.capabilityGroup,
    (s) => s.defectRatePct,
    (s) => s.lastSyncedAt,
    (s) => Number(s.isActive),
    null,
  ]);

  const stats = useMemo(() => {
    const active = suppliers.filter((s) => s.isActive).length;
    const configured = suppliers.filter((s) => s.hasApiKey).length;
    const activeSupported = suppliers.filter((s) => s.isActive && s.supportsBalance !== false);
    const syncedRows = activeSupported.filter((s) => s.lastSyncedAt !== null);
    const totalBalance = syncedRows.reduce((sum, s) => sum + Number(s.balanceVnd || 0), 0);
    const lowBalanceCount = syncedRows.filter(
      (s) => s.hasApiKey && s.balanceVnd < s.lowBalanceThresholdVnd,
    ).length;
    const errorCount = activeSupported.filter((s) => Boolean(s.balanceError)).length;
    return {
      total: suppliers.length,
      active,
      configured,
      totalBalance,
      supportedCount: activeSupported.length,
      syncedCount: syncedRows.length,
      lowBalanceCount,
      errorCount,
    };
  }, [suppliers]);

  const openCreate = () => {
    setEditing(null);
    setForm({
      ...EMPTY_FORM,
      adapterKey: adapters[0]?.adapterKey ?? 'aitools',
      capabilityGroup: adapters[0]?.capabilityGroup ?? 'key_and_lookup',
    });
    setFormOpen(true);
  };

  const openEdit = (s: SupplierRow) => {
    setEditing(s);
    setForm({
      code: s.code,
      name: s.name,
      adapterKey: s.adapterKey,
      capabilityGroup: s.capabilityGroup,
      baseUrl: s.baseUrl,
      apiKey: '',
      botUrl: s.botUrl ?? '',
      badgeColor: s.badgeColor ?? 'cyan',
      sortOrder: String(s.sortOrder),
      lowBalanceThresholdVnd: String(s.lowBalanceThresholdVnd),
      retryOnTimeout: s.retryOnTimeout,
      isActive: s.isActive,
    });
    setFormOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        code: form.code.trim().toLowerCase(),
        name: form.name.trim(),
        adapterKey: form.adapterKey,
        capabilityGroup: form.capabilityGroup,
        baseUrl: form.baseUrl.trim(),
        apiKey: form.apiKey.trim() || undefined,
        botUrl: form.botUrl.trim() || null,
        badgeColor: form.badgeColor || null,
        sortOrder: Number(form.sortOrder) || 0,
        lowBalanceThresholdVnd: Number(form.lowBalanceThresholdVnd) || 0,
        retryOnTimeout: form.retryOnTimeout,
        isActive: form.isActive,
      };
      if (editing) {
        await apiRequest(`/api/admin/suppliers/${editing.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        showToast(`Đã cập nhật NCC ${payload.name}.`);
      } else {
        await apiRequest('/api/admin/suppliers', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        showToast(`Đã thêm NCC ${payload.name} (API key mã hóa AES-256-GCM).`);
      }
      setFormOpen(false);
      await load();
      await refreshBadges();
    } catch (err) {
      showError(err);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (s: SupplierRow) => {
    try {
      await apiRequest(`/api/admin/suppliers/${s.id}`, {
        method: 'PUT',
        body: JSON.stringify({ isActive: !s.isActive }),
      });
      setSuppliers((prev) =>
        prev.map((item) => (item.id === s.id ? { ...item, isActive: !item.isActive } : item)),
      );
      showToast(`${s.name}: đã ${s.isActive ? 'tắt' : 'bật'}.`);
      await refreshBadges();
    } catch (err) {
      showError(err);
    }
  };

  const handleSyncAll = async () => {
    setSyncingAll(true);
    try {
      const res = await apiRequest<{
        syncedBalances: number;
        failedBalances?: number;
        checkedProducts: number;
        pausedProducts: number;
      }>('/api/admin/suppliers/sync-now', { method: 'POST' });
      showToast(
        `Đã đồng bộ ${res.syncedBalances} ví NCC, kiểm tra ${res.checkedProducts} SP (${res.pausedProducts} tạm dừng).`,
      );
      await load();
      await refreshBadges();
    } catch (err) {
      showError(err);
    } finally {
      setSyncingAll(false);
    }
  };

  const handleSyncOne = async (s: SupplierRow) => {
    setSyncingId(s.id);
    try {
      const res = await apiRequest<{
        ok: boolean;
        unsupported?: boolean;
        balanceVnd: number;
        balanceOriginal?: number | null;
        balanceCurrency?: string | null;
        error?: string;
        note?: string;
      }>(`/api/admin/suppliers/${s.id}/sync`, { method: 'POST' });
      if (res.ok) {
        if (res.unsupported || res.note) {
          showToast(`${s.name}: NCC không hỗ trợ API xem số dư.`);
        } else {
          const orig = formatOriginalBalance(res.balanceOriginal, res.balanceCurrency);
          showToast(
            `${s.name}: số dư ${formatVnd(res.balanceVnd)}${orig ? ` (${orig})` : ''}.`,
          );
        }
      } else {
        showError(new Error(`${s.name}: ${res.error ?? 'Đồng bộ thất bại'}`));
      }
      await load();
      await refreshBadges();
    } catch (err) {
      showError(err);
    } finally {
      setSyncingId(null);
    }
  };

  const handleViewCatalog = async (s: SupplierRow) => {
    try {
      const res = await apiRequest<{ supplier: { name: string }; items: CatalogItem[] }>(
        `/api/admin/suppliers/${s.id}/catalog`,
      );
      setCatalogSearch('');
      setCatalogView({ supplierId: s.id, supplierName: res.supplier.name, items: res.items });
    } catch (err) {
      showError(err, 'Không tải được danh mục NCC');
    }
  };

  const handleBulkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBulkSaving(true);
    try {
      const parsed = JSON.parse(bulkText) as unknown;
      const list = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === 'object' && 'suppliers' in parsed
          ? (parsed as { suppliers: unknown[] }).suppliers
          : null;
      if (!Array.isArray(list) || list.length === 0) {
        throw new Error('JSON phải là mảng nhà cung cấp hoặc đối tượng có khóa "suppliers".');
      }
      const res = await apiRequest<{ count: number; created: number; updated: number }>(
        '/api/admin/suppliers/bulk',
        { method: 'POST', body: JSON.stringify({ suppliers: list }) },
      );
      showToast(`Đã nhập ${res.count} NCC (${res.created} mới, ${res.updated} cập nhật).`);
      setBulkOpen(false);
      setBulkText('');
      await load();
      await refreshBadges();
    } catch (err) {
      showError(err);
    } finally {
      setBulkSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await apiRequest(`/api/admin/suppliers/${deleteTarget.id}`, { method: 'DELETE' });
      showToast(`Đã xóa NCC ${deleteTarget.name}.`);
      setDeleteTarget(null);
      await load();
      await refreshBadges();
    } catch (err) {
      showError(err);
    }
  };

  const filteredCatalog = useMemo(() => {
    if (!catalogView) return [];
    const q = catalogSearch.trim().toLowerCase();
    if (!q) return catalogView.items;
    return catalogView.items.filter(
      (item) =>
        item.name.toLowerCase().includes(q) || item.externalProductId.toLowerCase().includes(q),
    );
  }, [catalogView, catalogSearch]);

  const liveEditing = editing ? (suppliers.find((item) => item.id === editing.id) ?? editing) : null;
  const liveCatalogSupplier = catalogView
    ? (suppliers.find((item) => item.id === catalogView.supplierId) ?? null)
    : null;

  const balanceStatSub = useMemo(() => {
    if (syncingBalances) return 'Đang cập nhật số dư từ NCC...';
    const parts = [`Đã đồng bộ ${stats.syncedCount}/${stats.supportedCount} NCC`];
    if (stats.lowBalanceCount > 0) parts.push(`${stats.lowBalanceCount} sắp hết`);
    if (stats.errorCount > 0) parts.push(`${stats.errorCount} lỗi`);
    return parts.join(' · ');
  }, [syncingBalances, stats]);

  const renderBalanceSummary = (s: SupplierRow) => {
    if (s.supportsBalance === false) {
      return (
        <span
          title="NCC không cung cấp API xem số dư"
          className="inline-flex items-center rounded-full border border-zinc-300/80 bg-zinc-100 px-2 py-0.5 text-[11px] font-medium text-zinc-600 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"
        >
          Không hỗ trợ
        </span>
      );
    }
    if (syncingId === s.id || (syncingBalances && s.isActive && s.lastSyncedAt === null)) {
      return <span className="text-[11px] text-zinc-500 dark:text-zinc-400">Đang tải...</span>;
    }
    if (s.lastSyncedAt === null) {
      if (s.balanceError) {
        return (
          <div className="space-y-0.5">
            <div className="font-semibold text-red-600 dark:text-red-400">Lỗi đồng bộ</div>
            <div
              title={s.balanceError}
              className="max-w-[170px] truncate text-[11px] text-red-500/90 dark:text-red-400/90"
            >
              {s.balanceError}
            </div>
          </div>
        );
      }
      return (
        <div className="space-y-0.5">
          <div className="font-medium text-zinc-500 dark:text-zinc-400">Chưa đồng bộ</div>
          <div className="text-[11px] text-zinc-400">
            Ngưỡng: {formatVnd(s.lowBalanceThresholdVnd)}
          </div>
        </div>
      );
    }
    const lowBal = s.isActive && s.hasApiKey && s.balanceVnd < s.lowBalanceThresholdVnd;
    const origLabel = formatOriginalBalance(s.balanceOriginal, s.balanceCurrency);
    return (
      <div className="space-y-0.5">
        <div className="inline-flex items-center justify-end gap-1.5">
          {lowBal && (
            <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:border-amber-400/30 dark:bg-amber-400/15 dark:text-amber-300">
              Sắp hết
            </span>
          )}
          <span
            className={`font-semibold ${
              lowBal
                ? 'text-amber-600 dark:text-amber-300'
                : s.balanceVnd > 0
                  ? 'text-emerald-700 dark:text-emerald-300'
                  : 'text-zinc-950 dark:text-zinc-100'
            }`}
          >
            {formatVnd(s.balanceVnd)}
          </span>
        </div>
        {origLabel && (
          <div className="text-[11px] font-medium text-sky-700 dark:text-sky-300">{origLabel}</div>
        )}
        {s.balanceError ? (
          <div
            title={s.balanceError}
            className="max-w-[170px] truncate text-[11px] text-amber-600 dark:text-amber-400"
          >
            Lỗi: {s.balanceError}
          </div>
        ) : (
          <div className="text-[11px] text-zinc-400">
            Ngưỡng: {formatVnd(s.lowBalanceThresholdVnd)}
          </div>
        )}
      </div>
    );
  };

  return (
    <>
      <PageHeader
        title="Nhà cung cấp"
        description={`Đã nạp ${adapters.length} adapter chuẩn hóa từ hệ thống GumTool MMO. API key được mã hóa AES-256-GCM.${
          rates ? ` Tỷ giá: 1 USD ≈ ${formatVnd(rates.usdVndRate)}.` : ''
        }`}
      >
        <button
          type="button"
          onClick={() => void handleSyncBalances(false)}
          disabled={syncingBalances || syncingAll}
          className={ROW_BUTTON_CLASS}
        >
          <Wallet className={`h-3.5 w-3.5 ${syncingBalances ? 'motion-safe:animate-pulse' : ''}`} />
          Cập nhật số dư
        </button>
        <button
          type="button"
          onClick={() => void handleSyncAll()}
          disabled={syncingAll || syncingBalances}
          className={ROW_BUTTON_CLASS}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${syncingAll ? 'motion-safe:animate-spin' : ''}`} />
          Đồng bộ tất cả
        </button>
        <button type="button" onClick={() => setBulkOpen(true)} className={ROW_BUTTON_CLASS}>
          <Upload className="h-3.5 w-3.5" />
          Nhập JSON hàng loạt
        </button>
        <button
          type="button"
          onClick={openCreate}
          className="btn-primary inline-flex cursor-pointer items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm"
        >
          <Plus className="h-4 w-4" /> Thêm NCC
        </button>
      </PageHeader>

      <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Tổng NCC" value={String(stats.total)} icon={Truck} tone="active" />
        <StatCard
          label="Đang bật"
          value={`${stats.active}/${stats.total}`}
          icon={CheckCircle2}
          tone="good"
        />
        <StatCard
          label="Đã gắn API key"
          value={`${stats.configured}/${stats.total}`}
          icon={KeyRound}
          tone={stats.configured === stats.total && stats.total > 0 ? 'good' : 'warning'}
        />
        <StatCard
          label="Tổng số dư ví NCC"
          value={formatVnd(stats.totalBalance)}
          sub={balanceStatSub}
          icon={Wallet}
          tone={stats.lowBalanceCount > 0 ? 'warning' : 'active'}
        />
      </div>

      <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <ListSearchInput
          value={search}
          onChange={setSearch}
          placeholder="Tìm tên, mã, adapter, bot Telegram..."
        />
        <select
          value={balanceFilter}
          onChange={(e) => setBalanceFilter(e.target.value)}
          className="input-field w-full sm:w-48"
        >
          <option value="">Mọi trạng thái số dư</option>
          <option value="positive">Có số dư (&gt; 0₫)</option>
          <option value="low">Sắp hết số dư</option>
          <option value="error">Lỗi đồng bộ</option>
          <option value="unsynced">Chưa đồng bộ</option>
          <option value="unsupported">Không hỗ trợ xem số dư</option>
        </select>
        <select
          value={groupFilter}
          onChange={(e) => setGroupFilter(e.target.value)}
          className="input-field w-full sm:w-52"
        >
          <option value="">Mọi nhóm chống trùng</option>
          <option value="key_and_lookup">Khóa + Tra cứu đơn</option>
          <option value="key_no_lookup">Có khóa chống trùng</option>
          <option value="no_key_with_lookup">Chỉ tra cứu đơn</option>
          <option value="no_key_no_lookup">Không khóa / không tra cứu</option>
        </select>
        <select
          value={keyFilter}
          onChange={(e) => setKeyFilter(e.target.value)}
          className="input-field w-full sm:w-44"
        >
          <option value="">Mọi trạng thái key</option>
          <option value="configured">Đã gắn API key</option>
          <option value="missing">Chưa có key</option>
        </select>
      </div>

      {error && <LoadError message={error} onRetry={() => void load()} />}
      {loading && <Loading label="Đang tải danh sách nhà cung cấp..." />}

      {!loading && !error && filtered.length === 0 && (
        <EmptyState message="Không tìm thấy nhà cung cấp nào khớp bộ lọc." />
      )}

      {!loading && !error && filtered.length > 0 && (
        <DataTable
          className="mt-4"
          minWidth={1020}
          sort={sorted.sort}
          onSort={sorted.toggle}
          columns={[
            { label: '#' },
            { label: 'Nhà cung cấp' },
            { label: 'Số dư NCC', numeric: true },
            { label: 'API Key' },
            { label: 'Adapter & Chống trùng' },
            { label: 'Tỷ lệ lỗi / BH', numeric: true },
            { label: 'Đồng bộ cuối' },
            { label: 'Bật' },
            { label: 'Thao tác', hidden: true, sortable: false },
          ]}
        >
          {sorted.rows.map((s) => {
            const tgUrl = toTelegramUrl(s.botUrl);
            const dotClass = SUPPLIER_BADGE_DOT_CLASSES[s.badgeColor ?? ''] ?? 'bg-cyan-500';
            return (
              <tr key={s.id}>
                <td className="font-mono-num py-3.5 pr-3 text-xs text-zinc-500">{s.sortOrder}</td>
                <td className="py-3.5 pr-4">
                  <div className="flex items-center gap-2">
                    <span aria-hidden className={`h-2.5 w-2.5 shrink-0 rounded-full ${dotClass}`} />
                    <span className="font-semibold text-zinc-950 dark:text-zinc-100">{s.name}</span>
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                    <span className="font-mono-num">{s.code}</span>
                    {tgUrl && (
                      <a
                        href={tgUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-0.5 text-cyan-600 hover:underline dark:text-cyan-400"
                      >
                        {s.botUrl}
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                </td>
                <td className="font-mono-num py-3.5 pr-4 text-right text-xs">
                  {renderBalanceSummary(s)}
                </td>
                <td className="py-3.5 pr-4 text-xs">
                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-medium ${
                      s.hasApiKey
                        ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/25 dark:bg-emerald-400/15 dark:text-emerald-300'
                        : 'border-amber-500/25 bg-amber-500/10 text-amber-700 dark:border-amber-400/25 dark:bg-amber-400/15 dark:text-amber-300'
                    }`}
                  >
                    <KeyRound className="h-3 w-3" />
                    {s.hasApiKey ? 'Đã mã hóa' : 'Chưa có'}
                  </span>
                </td>
                <td className="py-3.5 pr-4 text-xs">
                  <div className="font-mono-num font-medium text-zinc-800 dark:text-zinc-200">
                    {s.adapterKey}
                  </div>
                  <div className="text-zinc-500 dark:text-zinc-400">
                    {SUPPLIER_CAPABILITY_LABELS[s.capabilityGroup] ?? s.capabilityGroup}
                  </div>
                </td>
                <td className="font-mono-num py-3.5 pr-4 text-right text-xs">
                  <div>{s.defectRatePct}%</div>
                  <div className="text-[11px] text-zinc-400">
                    BH: {formatVnd(s.netWarrantyCostVnd)}
                  </div>
                </td>
                <td className="whitespace-nowrap py-3.5 pr-4 text-xs text-zinc-500 dark:text-zinc-400">
                  {formatRelativeTime(s.lastSyncedAt)}
                </td>
                <td className="py-3.5 pr-4">
                  <Switch
                    checked={s.isActive}
                    label={`${s.isActive ? 'Tắt' : 'Bật'} nhà cung cấp ${s.name}`}
                    onChange={() => void handleToggleActive(s)}
                  />
                </td>
                <td className="whitespace-nowrap py-3.5 text-right">
                  <div className="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleViewCatalog(s)}
                      title="Xem danh mục sản phẩm"
                      className={ROW_BUTTON_CLASS}
                    >
                      <PackageSearch className="h-3.5 w-3.5" />
                      SP
                    </button>
                    <button
                      type="button"
                      disabled={syncingId === s.id}
                      onClick={() => void handleSyncOne(s)}
                      title="Đồng bộ số dư NCC"
                      className={ROW_BUTTON_CLASS}
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${syncingId === s.id ? 'motion-safe:animate-spin' : ''}`}
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() => openEdit(s)}
                      title="Chỉnh sửa NCC"
                      className={ROW_BUTTON_CLASS}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(s)}
                      title="Xóa NCC"
                      className={`${ROW_BUTTON_CLASS} hover:border-red-500/40 hover:bg-red-500/10 hover:text-red-600 dark:hover:text-red-400`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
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
          title={liveEditing ? `Chỉnh sửa NCC: ${liveEditing.name}` : 'Thêm nhà cung cấp mới'}
          onClose={() => setFormOpen(false)}
          size="lg"
          onSubmit={handleSave}
          footer={
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="btn-secondary cursor-pointer px-4 py-2 text-sm"
              >
                Hủy
              </button>
              <button type="submit" disabled={saving} className="btn-primary cursor-pointer px-5 py-2 text-sm">
                {saving ? 'Đang lưu...' : 'Lưu nhà cung cấp'}
              </button>
            </div>
          }
        >
          {liveEditing && (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-2.5 text-xs dark:border-zinc-800 dark:bg-zinc-950/60">
              <div className="flex items-center gap-2">
                <Wallet className="h-4 w-4 text-cyan-600 dark:text-cyan-400" />
                <span className="font-medium text-zinc-600 dark:text-zinc-300">Số dư hiện tại:</span>
                <div className="font-mono-num text-right">{renderBalanceSummary(liveEditing)}</div>
              </div>
              <button
                type="button"
                disabled={syncingId === liveEditing.id}
                onClick={() => void handleSyncOne(liveEditing)}
                className={ROW_BUTTON_CLASS}
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${syncingId === liveEditing.id ? 'motion-safe:animate-spin' : ''}`}
                />
                Cập nhật số dư
              </button>
            </div>
          )}
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">Mã NCC</label>
              <input
                required
                disabled={Boolean(editing)}
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value })}
                placeholder="VD: aitools"
                className="input-field font-mono-num disabled:opacity-60"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">Tên hiển thị</label>
              <input
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="Tên nhà cung cấp"
                className="input-field"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">Adapter</label>
              <select
                value={form.adapterKey}
                onChange={(e) => {
                  const found = adapters.find((a) => a.adapterKey === e.target.value);
                  setForm({
                    ...form,
                    adapterKey: e.target.value,
                    capabilityGroup: found?.capabilityGroup ?? form.capabilityGroup,
                  });
                }}
                className="input-field"
              >
                {adapters.map((a) => (
                  <option key={a.adapterKey} value={a.adapterKey}>
                    {a.adapterKey} ({a.capabilityGroup})
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
                Nhóm chống mua trùng
              </label>
              <select
                value={form.capabilityGroup}
                onChange={(e) => setForm({ ...form, capabilityGroup: e.target.value })}
                className="input-field"
              >
                <option value="key_and_lookup">Khóa + Tra cứu đơn</option>
                <option value="key_no_lookup">Có khóa chống trùng</option>
                <option value="no_key_with_lookup">Chỉ tra cứu đơn</option>
                <option value="no_key_no_lookup">Không khóa / không tra cứu</option>
              </select>
            </div>
            <div className="space-y-1 sm:col-span-2">
              <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">Base URL API</label>
              <input
                required
                value={form.baseUrl}
                onChange={(e) => setForm({ ...form, baseUrl: e.target.value })}
                placeholder="https://..."
                className="input-field font-mono-num"
              />
            </div>
            <div className="space-y-1 sm:col-span-2">
              <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
                API Key {editing?.hasApiKey ? '(để trống nếu giữ nguyên key đã mã hóa)' : '(sẽ mã hóa AES-256-GCM)'}
              </label>
              <input
                type="password"
                value={form.apiKey}
                onChange={(e) => setForm({ ...form, apiKey: e.target.value })}
                placeholder="Nhập API key mới..."
                className="input-field font-mono-num"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">Bot Telegram</label>
              <input
                value={form.botUrl}
                onChange={(e) => setForm({ ...form, botUrl: e.target.value })}
                placeholder="@ten_bot"
                className="input-field"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">Màu nhãn</label>
              <select
                value={form.badgeColor}
                onChange={(e) => setForm({ ...form, badgeColor: e.target.value })}
                className="input-field"
              >
                {BADGE_COLOR_OPTIONS.map((color) => (
                  <option key={color} value={color}>
                    {color}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
                Ngưỡng cảnh báo số dư (VNĐ)
              </label>
              <input
                type="number"
                min={0}
                value={form.lowBalanceThresholdVnd}
                onChange={(e) => setForm({ ...form, lowBalanceThresholdVnd: e.target.value })}
                className="input-field font-mono-num"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">Thứ tự sắp xếp</label>
              <input
                type="number"
                min={0}
                value={form.sortOrder}
                onChange={(e) => setForm({ ...form, sortOrder: e.target.value })}
                className="input-field font-mono-num"
              />
            </div>
            <label className="flex items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300">
              <input
                type="checkbox"
                checked={form.isActive}
                onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
              />
              Kích hoạt nhà cung cấp này
            </label>
            <label className="flex items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300">
              <input
                type="checkbox"
                checked={form.retryOnTimeout}
                onChange={(e) => setForm({ ...form, retryOnTimeout: e.target.checked })}
              />
              Cho phép thử lại khi timeout
            </label>
          </div>
        </Modal>
      )}

      {bulkOpen && (
        <Modal
          title="Nhập nhà cung cấp hàng loạt (JSON)"
          onClose={() => setBulkOpen(false)}
          size="lg"
          onSubmit={handleBulkSubmit}
          footer={
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setBulkOpen(false)}
                className="btn-secondary cursor-pointer px-4 py-2 text-sm"
              >
                Đóng
              </button>
              <button type="submit" disabled={bulkSaving} className="btn-primary cursor-pointer px-5 py-2 text-sm">
                {bulkSaving ? 'Đang nhập...' : 'Nhập & mã hóa'}
              </button>
            </div>
          }
        >
          <div className="space-y-4">
            <p className="text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
              Dán mảng JSON các NCC (tối đa 100 mục). Hệ thống tự thêm mới hoặc cập nhật theo <code>code</code>, mã hóa <code>apiKey</code> bằng AES-256-GCM và giữ nguyên key cũ nếu để trống.
            </p>
            <textarea
              required
              rows={10}
              value={bulkText}
              onChange={(e) => setBulkText(e.target.value)}
              placeholder={`[\n  {\n    "code": "aitools",\n    "name": "AI TOOLS",\n    "adapterKey": "aitools",\n    "capabilityGroup": "key_and_lookup",\n    "baseUrl": "https://canboso.com",\n    "apiKey": "..."\n  }\n]`}
              className="input-field font-mono-num text-xs"
            />
          </div>
        </Modal>
      )}

      {deleteTarget && (
        <Modal
          title="Xác nhận xóa nhà cung cấp"
          onClose={() => setDeleteTarget(null)}
          size="md"
          footer={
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
                onClick={() => void handleConfirmDelete()}
                className="btn-danger cursor-pointer px-4 py-2 text-sm"
              >
                Xóa NCC
              </button>
            </div>
          }
        >
          <p className="text-sm text-zinc-600 dark:text-zinc-300">
            Bạn chắc chắn muốn xóa nhà cung cấp <strong>{deleteTarget.name}</strong> ({deleteTarget.code})? Chỉ có thể xóa khi chưa có sản phẩm hay lịch sử mua hàng tham chiếu.
          </p>
        </Modal>
      )}

      {catalogView && (
        <Modal
          title={`Danh mục ${catalogView.supplierName} (${catalogView.items.length} SP)`}
          onClose={() => setCatalogView(null)}
          size="xl"
          footer={
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCatalogView(null)}
                className="btn-secondary cursor-pointer px-4 py-2 text-sm"
              >
                Đóng
              </button>
            </div>
          }
        >
          <div className="space-y-3">
            {liveCatalogSupplier && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-950/60">
                <div className="flex items-center gap-2">
                  <Wallet className="h-3.5 w-3.5 text-cyan-600 dark:text-cyan-400" />
                  <span className="font-medium text-zinc-600 dark:text-zinc-300">Số dư ví NCC:</span>
                  <div className="font-mono-num">{renderBalanceSummary(liveCatalogSupplier)}</div>
                </div>
                <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  Đồng bộ cuối: {formatRelativeTime(liveCatalogSupplier.lastSyncedAt)}
                </span>
              </div>
            )}
            <ListSearchInput
              value={catalogSearch}
              onChange={setCatalogSearch}
              placeholder="Tìm tên sản phẩm hoặc mã ID..."
              className="sm:max-w-full"
            />
            <DataTable
              minWidth={560}
              columns={[
                { label: 'ID' },
                { label: 'Tên sản phẩm' },
                { label: 'Giá vốn quy đổi', numeric: true },
                { label: 'Tồn kho', numeric: true },
              ]}
            >
              {filteredCatalog.map((item) => (
                <tr key={item.externalProductId}>
                  <td className="font-mono-num py-2.5 pr-4 text-xs">{item.externalProductId}</td>
                  <td className="py-2.5 pr-4 text-xs font-medium">{item.name}</td>
                  <td className="font-mono-num py-2.5 pr-4 text-right text-xs">
                    <div>{formatVnd(item.costVnd)}</div>
                    {formatOriginalPrice(item.originalPrice, item.currency) && (
                      <div className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                        {formatOriginalPrice(item.originalPrice, item.currency)}
                      </div>
                    )}
                  </td>
                  <td className="font-mono-num py-2.5 text-right text-xs">
                    {!item.available || item.stockCount === 0 ? (
                      <span className="inline-flex rounded-full border border-rose-500/25 bg-rose-500/10 px-2 py-0.5 text-[11px] font-semibold text-rose-700 dark:text-rose-300">
                        Hết hàng (0)
                      </span>
                    ) : item.stockCount === null ? (
                      <span className="inline-flex rounded-full border border-sky-500/25 bg-sky-500/10 px-2 py-0.5 text-[11px] font-semibold text-sky-700 dark:text-sky-300">
                        Còn hàng
                      </span>
                    ) : (
                      <span
                        className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                          item.stockCount <= 5
                            ? 'border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                            : 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                        }`}
                      >
                        {item.stockCount}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </DataTable>
          </div>
        </Modal>
      )}
    </>
  );
}
