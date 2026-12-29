import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Layers, PackagePlus } from 'lucide-react';
import { apiRequest } from '../../lib/api.ts';
import { FULFILLMENT_LABELS } from '../../lib/format.ts';
import { showError, showToast } from '../../lib/toast.ts';
import { useAdminContext } from './AdminLayout.tsx';
import {
  ADMIN_CARD_CLASS,
  DataTable,
  EmptyState,
  ListSearchInput,
  LoadError,
  Loading,
  PageHeader,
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
  defectiveCount?: number;
  isLowStock: boolean;
}

/** Trang quản lý kho hàng mã hóa AES-256-GCM: nhập kho hàng loạt, theo dõi tồn kho và cảnh báo hết hàng. */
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

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await apiRequest<{ summary: StockSummary[] }>('/api/admin/stock');
      setSummary(res.summary);
      setProductId((prev) => prev || res.summary[0]?.productId || '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được kho hàng');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!productId) return;
    setSubmitting(true);
    try {
      const res = await apiRequest<{ importedCount: number }>('/api/admin/stock/import', {
        method: 'POST',
        body: JSON.stringify({ productId, costVnd: Number(costVnd) || 0, linesText }),
      });
      showToast(`Đã mã hóa & nhập ${res.importedCount} món vào kho.`);
      setLinesText('');
      await load();
      await refreshBadges();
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
    (r) => r.lowStockThreshold,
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
      />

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

      <form onSubmit={handleImport} className={`${ADMIN_CARD_CLASS} mt-5 space-y-3.5 p-5`}>
        <div className="flex items-center gap-2 text-sm font-semibold text-zinc-950 dark:text-zinc-100">
          <PackagePlus className="h-4 w-4 text-cyan-600 dark:text-cyan-400" />
          Nhập kho hàng loạt (tối đa 500 dòng/lần)
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[2fr_1fr]">
          <select
            value={productId}
            onChange={(e) => setProductId(e.target.value)}
            className="input-field"
          >
            {summary.length === 0 && <option value="">Chưa có sản phẩm dùng kho riêng</option>}
            {summary.map((item) => (
              <option key={item.productId} value={item.productId}>
                {item.productName} (còn {item.availableCount})
              </option>
            ))}
          </select>
          <input
            type="number"
            min={0}
            value={costVnd}
            onChange={(e) => setCostVnd(e.target.value)}
            placeholder="Giá vốn mỗi món (VNĐ)"
            className="input-field font-mono-num"
          />
        </div>
        <textarea
          required
          rows={5}
          value={linesText}
          onChange={(e) => setLinesText(e.target.value)}
          placeholder="Mỗi dòng một tài khoản hoặc key bản quyền..."
          className="input-field font-mono-num text-xs"
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-zinc-500 dark:text-zinc-400">
            Số dòng hợp lệ: <strong className="font-mono-num">{lineCount}</strong>
          </span>
          <button
            type="submit"
            disabled={submitting || !productId || lineCount === 0}
            className="btn-primary cursor-pointer px-4 py-2 text-sm"
          >
            {submitting ? 'Đang mã hóa...' : 'Mã hóa & nhập kho'}
          </button>
        </div>
      </form>

      <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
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
          minWidth={560}
          sort={sorted.sort}
          onSort={sorted.toggle}
          columns={[
            { label: 'Sản phẩm' },
            { label: 'Còn sẵn', numeric: true },
            { label: 'Đã bán', numeric: true },
            { label: 'Ngưỡng cảnh báo', numeric: true },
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
              <td className="font-mono-num py-3.5 text-right text-zinc-500 dark:text-zinc-400">
                {row.lowStockThreshold}
              </td>
            </tr>
          ))}
        </DataTable>
      )}
    </>
  );
}
