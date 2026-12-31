import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Layers, List, PackagePlus } from 'lucide-react';
import { Modal } from '../../components/Modal.tsx';
import { apiRequest } from '../../lib/api.ts';
import { FULFILLMENT_LABELS } from '../../lib/format.ts';
import { showError, showToast } from '../../lib/toast.ts';
import { useAdminContext } from './AdminLayout.tsx';
import { StockItemsPanel } from './StockItemsPanel.tsx';
import {
  DataTable,
  EmptyState,
  ListSearchInput,
  LoadError,
  Loading,
  PageHeader,
  ROW_BUTTON_CLASS,
  StatCard,
  useTableSort,
} from './adminParts.tsx';

interface StockSummary {
  productId: string;
  productName: string;
  fulfillmentMode: string;
  lowStockThreshold: number;
  availableCount: number;
  soldCount: number;
  defectiveCount: number;
  isLowStock: boolean;
}

/** Trang quản lý kho hàng mã hóa AES-256-GCM: danh sách từng item, nhập kho hàng loạt và cảnh báo hết hàng. */
export function AdminStock() {
  const { refreshBadges } = useAdminContext();
  const [summary, setSummary] = useState<StockSummary[]>([]);
  const [productId, setProductId] = useState('');
  const [costVnd, setCostVnd] = useState('0');
  const [linesText, setLinesText] = useState('');
  const [search, setSearch] = useState('');
  const [onlyLow, setOnlyLow] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [view, setView] = useState<'items' | 'products'>('items');
  const [itemsProductId, setItemsProductId] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const linesRef = useRef<HTMLTextAreaElement | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await apiRequest<{ summary: StockSummary[] }>('/api/admin/stock');
      setSummary(res.summary);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được kho hàng');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const reloadCounts = useCallback(async () => {
    await load();
    await refreshBadges();
  }, [load, refreshBadges]);

  // Hộp thoại tự đưa con trỏ vào nút đóng khi mở, nên phải chuyển sang ô nhập sau đó.
  useEffect(() => {
    if (importOpen) linesRef.current?.focus();
  }, [importOpen]);

  const openImport = (targetProductId: string) => {
    setProductId(targetProductId || summary[0]?.productId || '');
    setImportOpen(true);
  };

  const openItems = (targetProductId: string) => {
    setItemsProductId(targetProductId);
    setView('items');
  };

  const handleImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!productId) return;
    setSubmitting(true);
    try {
      const res = await apiRequest<{ importedCount: number }>('/api/admin/stock/import', {
        method: 'POST',
        body: JSON.stringify({ productId, costVnd: Number(costVnd) || 0, linesText }),
      });
      showToast(`Đã mã hóa & nhập ${res.importedCount} item vào kho.`);
      setLinesText('');
      setImportOpen(false);
      openItems(productId);
      setRefreshKey((key) => key + 1);
      await reloadCounts();
    } catch (err) {
      showError(err);
    } finally {
      setSubmitting(false);
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return summary.filter((row) => {
      if (onlyLow && !row.isLowStock) return false;
      if (q && !row.productName.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [summary, search, onlyLow]);

  const sorted = useTableSort(filtered, [
    (r) => r.productName,
    (r) => r.availableCount,
    (r) => r.soldCount,
    (r) => r.defectiveCount,
    (r) => r.lowStockThreshold,
    null,
  ]);

  const stats = useMemo(() => {
    const avail = summary.reduce((s, r) => s + r.availableCount, 0);
    const sold = summary.reduce((s, r) => s + r.soldCount, 0);
    const low = summary.filter((r) => r.isLowStock).length;
    return { avail, sold, low };
  }, [summary]);

  const lineCount = linesText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean).length;

  return (
    <>
      <PageHeader
        title="Kho tài khoản / key"
        description="Toàn bộ tài khoản và key được mã hóa AES-256-GCM trước khi lưu vào D1."
      >
        <button
          type="button"
          disabled={summary.length === 0}
          title={summary.length === 0 ? 'Chưa có sản phẩm nào dùng kho riêng' : undefined}
          onClick={() => openImport(itemsProductId)}
          className="btn-primary inline-flex cursor-pointer items-center gap-1.5 px-4 py-2 text-sm"
        >
          <PackagePlus className="h-4 w-4" /> Thêm item
        </button>
      </PageHeader>

      <div className="mt-5 grid grid-cols-3 gap-3">
        <StatCard label="Còn sẵn trong kho" value={String(stats.avail)} icon={Layers} tone="good" />
        <StatCard label="Đã xuất bán" value={String(stats.sold)} icon={CheckCircle2} tone="active" />
        <StatCard
          label="Cảnh báo thấp"
          value={String(stats.low)}
          icon={AlertTriangle}
          tone={stats.low > 0 ? 'warning' : 'good'}
        />
      </div>

      <div role="tablist" className="mt-6 flex gap-1 border-b border-zinc-200 dark:border-zinc-800">
        {(
          [
            ['items', 'Danh sách item'],
            ['products', 'Theo sản phẩm'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={view === key}
            onClick={() => setView(key)}
            className={`-mb-px cursor-pointer border-b-2 px-3 py-2 text-sm font-medium transition-colors ${
              view === key
                ? 'border-cyan-600 text-cyan-700 dark:border-cyan-400 dark:text-cyan-300'
                : 'border-transparent text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {view === 'items' && (
        <StockItemsPanel
          products={summary}
          productId={itemsProductId}
          onProductChange={setItemsProductId}
          refreshKey={refreshKey}
          onChanged={reloadCounts}
        />
      )}

      {view === 'products' && (
        <>
          <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <ListSearchInput value={search} onChange={setSearch} placeholder="Tìm sản phẩm..." />
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-zinc-700 dark:text-zinc-300">
              <input
                type="checkbox"
                checked={onlyLow}
                onChange={(e) => setOnlyLow(e.target.checked)}
              />
              Chỉ hiện sản phẩm chạm ngưỡng thấp
            </label>
          </div>

          {error && <LoadError message={error} onRetry={() => void load()} />}
          {loading && <Loading />}
          {!loading && !error && filtered.length === 0 && (
            <EmptyState message="Không có sản phẩm kho nào khớp bộ lọc." />
          )}
          {!loading && !error && filtered.length > 0 && (
            <DataTable
              className="mt-4"
              minWidth={640}
              sort={sorted.sort}
              onSort={sorted.toggle}
              columns={[
                { label: 'Sản phẩm' },
                { label: 'Còn sẵn', numeric: true },
                { label: 'Đã bán', numeric: true },
                { label: 'Lỗi', numeric: true },
                { label: 'Ngưỡng', numeric: true },
                { label: 'Thao tác', hidden: true, sortable: false },
              ]}
            >
              {sorted.rows.map((row) => (
                <tr key={row.productId}>
                  <td className="py-3.5 pr-4">
                    <div className="font-medium text-zinc-950 dark:text-zinc-100">{row.productName}</div>
                    <div className="text-xs text-zinc-500">
                      {FULFILLMENT_LABELS[row.fulfillmentMode] ?? row.fulfillmentMode}
                    </div>
                  </td>
                  <td
                    className={`font-mono-num py-3.5 pr-4 text-right font-semibold ${
                      row.isLowStock
                        ? 'text-red-600 dark:text-red-400'
                        : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    {row.availableCount}
                  </td>
                  <td className="font-mono-num py-3.5 pr-4 text-right text-zinc-500 dark:text-zinc-400">
                    {row.soldCount}
                  </td>
                  <td className="font-mono-num py-3.5 pr-4 text-right text-zinc-500 dark:text-zinc-400">
                    {row.defectiveCount}
                  </td>
                  <td className="font-mono-num py-3.5 pr-4 text-right text-zinc-500 dark:text-zinc-400">
                    {row.lowStockThreshold}
                  </td>
                  <td className="py-3.5">
                    <div className="flex justify-end gap-1.5">
                      <button type="button" onClick={() => openItems(row.productId)} className={`${ROW_BUTTON_CLASS} whitespace-nowrap`}>
                        <List className="h-3.5 w-3.5" /> Xem item
                      </button>
                      <button type="button" onClick={() => openImport(row.productId)} className={`${ROW_BUTTON_CLASS} whitespace-nowrap`}>
                        <PackagePlus className="h-3.5 w-3.5" /> Thêm
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </DataTable>
          )}
        </>
      )}

      {importOpen && (
        <Modal
          title="Thêm item vào kho"
          onClose={() => setImportOpen(false)}
          size="lg"
          dismissOnBackdrop={false}
          onSubmit={handleImport}
          footer={
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-zinc-500 dark:text-zinc-400">
                Mỗi dòng là một item, tối đa 500 dòng/lần. Đang có{' '}
                <strong className="font-mono-num">{lineCount}</strong> dòng.
              </span>
              <div className="ml-auto flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setImportOpen(false)}
                  className="btn-secondary cursor-pointer px-4 py-2 text-sm"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={submitting || !productId || lineCount === 0 || lineCount > 500}
                  className="btn-primary cursor-pointer px-4 py-2 text-sm"
                >
                  {submitting ? 'Đang mã hóa...' : 'Thêm vào kho'}
                </button>
              </div>
            </div>
          }
        >
          <div className="space-y-3.5">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[2fr_1fr]">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-zinc-500">Sản phẩm</span>
                <select
                  value={productId}
                  onChange={(e) => setProductId(e.target.value)}
                  className="input-field"
                >
                  {summary.map((item) => (
                    <option key={item.productId} value={item.productId}>
                      {item.productName} (còn {item.availableCount})
                    </option>
                  ))}
                </select>
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-medium text-zinc-500">Giá vốn mỗi item (VNĐ)</span>
                <input
                  type="number"
                  min={0}
                  value={costVnd}
                  onChange={(e) => setCostVnd(e.target.value)}
                  className="input-field font-mono-num"
                />
              </label>
            </div>
            <textarea
              required
              ref={linesRef}
              rows={10}
              value={linesText}
              onChange={(e) => setLinesText(e.target.value)}
              placeholder="Mỗi dòng một tài khoản hoặc key bản quyền..."
              className="input-field font-mono-num text-xs"
            />
          </div>
        </Modal>
      )}
    </>
  );
}
