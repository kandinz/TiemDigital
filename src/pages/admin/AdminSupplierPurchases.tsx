import { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, RefreshCw } from 'lucide-react';
import { apiRequest } from '../../lib/api.ts';
import {
  PURCHASE_STATUS_LABELS,
  PURCHASE_STATUS_STYLES,
  formatDateTime,
  formatVnd,
} from '../../lib/format.ts';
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

interface PurchaseRow {
  id: string;
  orderId: string;
  orderCode: string | null;
  supplierId: string;
  supplierCode: string;
  supplierName: string;
  purchaseKey: string;
  externalProductId: string;
  quantityRequested: number;
  quantityDelivered: number;
  unitCostVnd: number;
  totalCostVnd: number;
  supplierOrderId: string | null;
  status: string;
  retryCount: number;
  lastError: string | null;
  createdAt: number;
}

/** Trang theo dõi nhật ký mua hàng tự động từ các nhà cung cấp MMO. */
export function AdminSupplierPurchases() {
  const [purchases, setPurchases] = useState<PurchaseRow[]>([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    setLoading(true);
    try {
      const qs = statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : '';
      const res = await apiRequest<{ purchases: PurchaseRow[] }>(
        `/api/admin/suppliers/purchases${qs}`,
      );
      setPurchases(res.purchases);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được nhật ký mua NCC');
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return purchases;
    return purchases.filter((p) =>
      `${p.purchaseKey} ${p.orderCode ?? ''} ${p.supplierName} ${p.supplierCode} ${p.supplierOrderId ?? ''} ${p.lastError ?? ''}`
        .toLowerCase()
        .includes(q),
    );
  }, [purchases, search]);

  const sorted = useTableSort(filtered, [
    (p) => p.createdAt,
    (p) => p.supplierName,
    (p) => p.orderCode,
    (p) => p.status,
    (p) => p.quantityDelivered,
    (p) => p.totalCostVnd,
    (p) => p.retryCount,
  ]);

  const summary = useMemo(() => {
    const succeeded = purchases.filter((p) => p.status === 'succeeded').length;
    const attention = purchases.filter(
      (p) => p.status === 'uncertain' || p.status === 'escalated_ticket',
    ).length;
    return { total: purchases.length, succeeded, attention };
  }, [purchases]);

  return (
    <>
      <PageHeader
        title="Nhật ký mua NCC"
        description="150 lượt gọi mua hàng gần nhất tới các nhà cung cấp, kèm khóa chống trùng purchase_key."
      >
        <button type="button" onClick={() => void load()} className={ROW_BUTTON_CLASS}>
          <RefreshCw className="h-3.5 w-3.5" /> Làm mới
        </button>
      </PageHeader>

      <div className="mt-5 grid grid-cols-3 gap-3">
        <StatCard label="Tổng lượt mua" value={String(summary.total)} icon={Activity} tone="active" />
        <StatCard label="Thành công" value={String(summary.succeeded)} icon={CheckCircle2} tone="good" />
        <StatCard
          label="Cần kiểm tra"
          value={String(summary.attention)}
          icon={AlertTriangle}
          tone={summary.attention > 0 ? 'critical' : 'good'}
        />
      </div>

      <div className="mt-5 flex flex-col gap-2 sm:flex-row">
        <ListSearchInput
          value={search}
          onChange={setSearch}
          placeholder="Tìm purchase_key, mã đơn, NCC, lỗi..."
        />
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="input-field w-full sm:w-52"
        >
          <option value="">Mọi trạng thái</option>
          <option value="processing">Đang xử lý</option>
          <option value="succeeded">Thành công</option>
          <option value="partial">Giao một phần</option>
          <option value="failed">Thất bại</option>
          <option value="uncertain">Không rõ kết quả</option>
          <option value="escalated_ticket">Đã tạo ticket</option>
        </select>
      </div>

      {error && <LoadError message={error} onRetry={() => void load()} />}
      {loading && <Loading />}
      {!loading && !error && filtered.length === 0 && (
        <EmptyState message="Chưa có lượt gọi mua hàng NCC nào." />
      )}
      {!loading && !error && filtered.length > 0 && (
        <DataTable
          className="mt-4"
          minWidth={900}
          sort={sorted.sort}
          onSort={sorted.toggle}
          columns={[
            { label: 'Thời gian' },
            { label: 'Nhà cung cấp' },
            { label: 'Đơn / Khóa chống trùng' },
            { label: 'Trạng thái' },
            { label: 'SL', numeric: true },
            { label: 'Tổng vốn', numeric: true },
            { label: 'Retry', numeric: true },
          ]}
        >
          {sorted.rows.map((p) => (
            <tr key={p.id} className="align-top">
              <td className="whitespace-nowrap py-3 pr-4 text-xs text-zinc-500 dark:text-zinc-400">
                {formatDateTime(p.createdAt)}
              </td>
              <td className="py-3 pr-4 text-xs">
                <div className="font-semibold text-zinc-950 dark:text-zinc-100">{p.supplierName}</div>
                <div className="font-mono-num text-zinc-500">SP: {p.externalProductId}</div>
              </td>
              <td className="max-w-xs py-3 pr-4 text-xs">
                <div className="font-mono-num font-semibold">{p.orderCode ?? p.orderId}</div>
                <div className="font-mono-num truncate text-[11px] text-zinc-500">{p.purchaseKey}</div>
                {p.lastError && (
                  <div className="mt-1 break-words text-[11px] text-red-600 dark:text-red-400">
                    {p.lastError}
                  </div>
                )}
              </td>
              <td className="py-3 pr-4">
                <span
                  className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                    PURCHASE_STATUS_STYLES[p.status] ?? ''
                  }`}
                >
                  {PURCHASE_STATUS_LABELS[p.status] ?? p.status}
                </span>
              </td>
              <td className="font-mono-num py-3 pr-4 text-right text-xs">
                {p.quantityDelivered}/{p.quantityRequested}
              </td>
              <td className="font-mono-num py-3 pr-4 text-right text-xs font-semibold">
                {formatVnd(p.totalCostVnd)}
              </td>
              <td className="font-mono-num py-3 text-right text-xs">{p.retryCount}</td>
            </tr>
          ))}
        </DataTable>
      )}
    </>
  );
}
