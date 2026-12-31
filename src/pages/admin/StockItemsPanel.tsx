import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Check, Copy, Eye, EyeOff, Pencil, Trash2, TriangleAlert, X } from 'lucide-react';
import { Modal } from '../../components/Modal.tsx';
import { apiRequest } from '../../lib/api.ts';
import { STOCK_ITEM_STATUS_LABELS, formatDateTime, formatVnd } from '../../lib/format.ts';
import { showError, showToast } from '../../lib/toast.ts';
import {
  ADMIN_CARD_CLASS,
  DataTable,
  EmptyState,
  ListSearchInput,
  LoadError,
  Loading,
  Pager,
  ROW_BUTTON_CLASS,
  StatusText,
  type Tone,
} from './adminParts.tsx';

type StockItemStatus = 'available' | 'reserved' | 'sold' | 'defective';
type BulkAction = 'delete' | 'mark_available' | 'mark_defective';

interface StockItem {
  id: string;
  productId: string;
  productName: string;
  payload: string | null;
  costVnd: number;
  status: StockItemStatus;
  createdAt: number;
  soldAt: number | null;
  orderCode: string | null;
}

interface StockItemsResponse {
  items: StockItem[];
  total: number;
  pageSize: number;
  searchTruncated: boolean;
}

const STATUS_TONES: Record<StockItemStatus, Tone> = {
  available: 'good',
  reserved: 'warning',
  sold: 'idle',
  defective: 'critical',
};

const ICON_BUTTON_CLASS =
  'inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-zinc-200 bg-white text-zinc-600 transition-colors hover:border-zinc-300 hover:bg-zinc-50 hover:text-zinc-950 disabled:cursor-not-allowed disabled:opacity-35 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800';

function isEditable(item: StockItem): boolean {
  return item.status === 'available' || item.status === 'defective';
}

interface StockItemsPanelProps {
  products: Array<{ productId: string; productName: string; availableCount: number }>;
  productId: string;
  onProductChange: (productId: string) => void;
  /** Tăng giá trị sau khi nhập kho để bỏ bộ lọc cũ và tải lại, nhờ đó thấy ngay item vừa thêm. */
  refreshKey: number;
  /** Gọi sau khi sửa hoặc xóa để trang cha cập nhật số lượng tồn. */
  onChanged: () => Promise<void>;
}

/** Danh sách từng món trong kho: xem, tìm, sao chép, sửa, đánh dấu lỗi và xóa một hoặc nhiều món. */
export function StockItemsPanel({
  products,
  productId,
  onProductChange,
  refreshKey,
  onChanged,
}: StockItemsPanelProps) {
  const [status, setStatus] = useState<StockItemStatus | ''>('available');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<StockItemsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [showPayload, setShowPayload] = useState(true);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [editing, setEditing] = useState<StockItem | null>(null);
  const [draft, setDraft] = useState({ payload: '', costVnd: '0', status: 'available' });
  const [deleteIds, setDeleteIds] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const requestRef = useRef(0);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setQuery(search.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    setPage(1);
  }, [productId]);

  useEffect(() => {
    if (refreshKey === 0) return;
    setSearch('');
    setQuery('');
    setStatus('available');
    setPage(1);
  }, [refreshKey]);

  const load = useCallback(async () => {
    const requestId = ++requestRef.current;
    setError(null);
    const params = new URLSearchParams({ page: String(page) });
    if (productId) params.set('productId', productId);
    if (status) params.set('status', status);
    if (query) params.set('q', query);
    try {
      const res = await apiRequest<StockItemsResponse>(`/api/admin/stock/items?${params}`);
      if (requestId !== requestRef.current) return;
      const lastPage = Math.max(1, Math.ceil(res.total / res.pageSize));
      if (page > lastPage) {
        setPage(lastPage);
        return;
      }
      setData(res);
      setSelected(new Set());
    } catch (err) {
      if (requestId !== requestRef.current) return;
      setError(err instanceof Error ? err.message : 'Không tải được danh sách kho');
    }
  }, [productId, status, query, page]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const items = data?.items ?? [];
  const selectable = items.filter(isEditable);
  const allSelected = selectable.length > 0 && selectable.every((item) => selected.has(item.id));

  const toggleOne = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  };

  const handleCopy = async (item: StockItem) => {
    if (item.payload === null) return;
    try {
      await navigator.clipboard.writeText(item.payload);
      setCopiedId(item.id);
      window.setTimeout(() => setCopiedId((cur) => (cur === item.id ? null : cur)), 1500);
    } catch (err) {
      showError(err, 'Không sao chép được.');
    }
  };

  const openEdit = (item: StockItem) => {
    setEditing(item);
    setDraft({ payload: item.payload ?? '', costVnd: String(item.costVnd), status: item.status });
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setBusy(true);
    try {
      await apiRequest(`/api/admin/stock/items/${editing.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          payload: draft.payload.trim() === editing.payload ? undefined : draft.payload,
          costVnd: Math.max(0, Math.round(Number(draft.costVnd) || 0)),
          status: draft.status,
        }),
      });
      showToast('Đã lưu item.');
      setEditing(null);
      await Promise.all([load(), onChanged()]);
    } catch (err) {
      showError(err);
    } finally {
      setBusy(false);
    }
  };

  const runBulk = async (ids: string[], action: BulkAction) => {
    setBusy(true);
    try {
      const res = await apiRequest<{ affected: number; skipped: number }>('/api/admin/stock/items/bulk', {
        method: 'POST',
        body: JSON.stringify({ ids, action }),
      });
      const verb = action === 'delete' ? 'Đã xóa' : 'Đã cập nhật';
      const skipped = res.skipped > 0 ? ` Bỏ qua ${res.skipped} item đã bán hoặc không còn.` : '';
      showToast(`${verb} ${res.affected} item.${skipped}`, res.affected > 0 ? 'success' : 'info');
      setDeleteIds(null);
      await Promise.all([load(), onChanged()]);
    } catch (err) {
      showError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <select
          aria-label="Lọc theo sản phẩm"
          value={productId}
          onChange={(e) => onProductChange(e.target.value)}
          className="input-field sm:w-64"
        >
          <option value="">Tất cả sản phẩm</option>
          {products.map((p) => (
            <option key={p.productId} value={p.productId}>
              {p.productName} (còn {p.availableCount})
            </option>
          ))}
        </select>
        <select
          aria-label="Lọc theo trạng thái"
          value={status}
          onChange={(e) => {
            setStatus(e.target.value as StockItemStatus | '');
            setPage(1);
          }}
          className="input-field sm:w-40"
        >
          <option value="">Mọi trạng thái</option>
          {Object.entries(STOCK_ITEM_STATUS_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <ListSearchInput value={search} onChange={setSearch} placeholder="Tìm trong nội dung item..." />
      </div>

      {data && !error && (
        <div className="mt-3 flex min-h-8 flex-wrap items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
          {selected.size > 0 ? (
            <>
              <span>
                Đã chọn <strong className="font-mono-num text-zinc-900 dark:text-zinc-100">{selected.size}</strong> item
              </span>
              <button
                type="button"
                disabled={busy}
                onClick={() => void runBulk([...selected], 'mark_defective')}
                className={ROW_BUTTON_CLASS}
              >
                <TriangleAlert className="h-3.5 w-3.5" /> Đánh dấu lỗi
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void runBulk([...selected], 'mark_available')}
                className={ROW_BUTTON_CLASS}
              >
                <Check className="h-3.5 w-3.5" /> Chuyển về còn sẵn
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setDeleteIds([...selected])}
                className={`${ROW_BUTTON_CLASS} text-red-600 dark:text-red-400`}
              >
                <Trash2 className="h-3.5 w-3.5" /> Xóa
              </button>
              <button type="button" onClick={() => setSelected(new Set())} className={ROW_BUTTON_CLASS}>
                <X className="h-3.5 w-3.5" /> Bỏ chọn
              </button>
            </>
          ) : (
            <span>
              <strong className="font-mono-num text-zinc-900 dark:text-zinc-100">{data.total}</strong> item
              {data.searchTruncated && ' · Chỉ tìm trong 1.000 item mới nhất, hãy lọc theo sản phẩm để tìm hết'}
            </span>
          )}
          <button
            type="button"
            onClick={() => setShowPayload((v) => !v)}
            className={`${ROW_BUTTON_CLASS} ml-auto`}
          >
            {showPayload ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            {showPayload ? 'Ẩn nội dung' : 'Hiện nội dung'}
          </button>
        </div>
      )}

      {error && <LoadError message={error} onRetry={() => void load()} />}
      {!data && !error && <Loading />}
      {data && !error && items.length === 0 && (
        <EmptyState message="Không có item nào khớp bộ lọc." />
      )}
      {data && !error && items.length > 0 && (
        <>
          <DataTable
            className="mt-2"
            minWidth={600}
            columns={[
              { label: 'Chọn', hidden: true },
              { label: 'Nội dung' },
              { label: 'Giá vốn', numeric: true },
              { label: 'Trạng thái' },
              { label: 'Thao tác', hidden: true },
            ]}
          >
            {selectable.length > 0 && (
              <tr>
                <td className="w-10 py-2 pr-3">
                  <input
                    id="stock-select-all"
                    type="checkbox"
                    checked={allSelected}
                    onChange={() =>
                      setSelected(allSelected ? new Set() : new Set(selectable.map((item) => item.id)))
                    }
                    className="cursor-pointer"
                  />
                </td>
                <td colSpan={4} className="py-2 text-xs text-zinc-500 dark:text-zinc-400">
                  <label htmlFor="stock-select-all" className="cursor-pointer">
                    Chọn tất cả {selectable.length} item sửa được trên trang này
                  </label>
                </td>
              </tr>
            )}
            {items.map((item) => {
              const editable = isEditable(item);
              return (
                <tr key={item.id}>
                  <td className="w-10 py-3 pr-3">
                    <input
                      type="checkbox"
                      aria-label="Chọn item"
                      disabled={!editable}
                      checked={selected.has(item.id)}
                      onChange={() => toggleOne(item.id)}
                      className="cursor-pointer disabled:cursor-not-allowed"
                    />
                  </td>
                  <td className="max-w-64 py-3 pr-4">
                    {item.payload === null ? (
                      <span className="text-xs text-red-600 dark:text-red-400">Không giải mã được</span>
                    ) : (
                      <span
                        title={showPayload ? item.payload : undefined}
                        className="font-code block truncate text-xs text-zinc-900 dark:text-zinc-100"
                      >
                        {showPayload ? item.payload : '••••••••••••'}
                      </span>
                    )}
                    <div className="mt-1 truncate text-[11px] text-zinc-500 dark:text-zinc-400">
                      {item.productName} · Nhập {formatDateTime(item.createdAt)}
                    </div>
                  </td>
                  <td className="font-mono-num whitespace-nowrap py-3 pr-4 text-right text-xs">
                    {formatVnd(item.costVnd)}
                  </td>
                  <td className="whitespace-nowrap py-3 pr-4 text-xs">
                    <StatusText tone={STATUS_TONES[item.status]}>{STOCK_ITEM_STATUS_LABELS[item.status]}</StatusText>
                    {item.orderCode && (
                      <div className="font-mono-num mt-0.5 pl-4 text-[11px] text-zinc-400">{item.orderCode}</div>
                    )}
                  </td>
                  <td className="py-3">
                    <div className="flex justify-end gap-1">
                      <button
                        type="button"
                        title="Sao chép nội dung"
                        aria-label="Sao chép nội dung"
                        disabled={item.payload === null}
                        onClick={() => void handleCopy(item)}
                        className={ICON_BUTTON_CLASS}
                      >
                        {copiedId === item.id ? (
                          <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </button>
                      <button
                        type="button"
                        title={editable ? 'Sửa item' : 'Item đã bán, không sửa được'}
                        aria-label="Sửa item"
                        disabled={!editable}
                        onClick={() => openEdit(item)}
                        className={ICON_BUTTON_CLASS}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        title={editable ? 'Xóa item' : 'Item đã bán, không xóa được'}
                        aria-label="Xóa item"
                        disabled={!editable}
                        onClick={() => setDeleteIds([item.id])}
                        className={`${ICON_BUTTON_CLASS} text-red-600 hover:text-red-700 dark:text-red-400`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </DataTable>
          <Pager page={page} pageCount={Math.ceil(data.total / data.pageSize)} onChange={setPage} />
        </>
      )}

      {editing && (
        <Modal
          title="Sửa item trong kho"
          onClose={() => setEditing(null)}
          size="lg"
          dismissOnBackdrop={false}
          onSubmit={handleSave}
          footer={
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="btn-secondary cursor-pointer px-4 py-2 text-sm"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={busy || !draft.payload.trim()}
                className="btn-primary cursor-pointer px-4 py-2 text-sm"
              >
                {busy ? 'Đang lưu...' : 'Lưu'}
              </button>
            </div>
          }
        >
          <div className="space-y-3.5">
            <p className="text-xs text-zinc-500 dark:text-zinc-400">{editing.productName}</p>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-zinc-500">Nội dung tài khoản / key</span>
              <textarea
                required
                rows={4}
                maxLength={5000}
                value={draft.payload}
                onChange={(e) => setDraft((prev) => ({ ...prev, payload: e.target.value }))}
                className="input-field font-code text-xs"
              />
            </label>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-zinc-500">Giá vốn (VNĐ)</span>
                <input
                  type="number"
                  min={0}
                  value={draft.costVnd}
                  onChange={(e) => setDraft((prev) => ({ ...prev, costVnd: e.target.value }))}
                  className="input-field font-mono-num"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-medium text-zinc-500">Trạng thái</span>
                <select
                  value={draft.status}
                  onChange={(e) => setDraft((prev) => ({ ...prev, status: e.target.value }))}
                  className="input-field"
                >
                  <option value="available">{STOCK_ITEM_STATUS_LABELS.available}</option>
                  <option value="defective">{STOCK_ITEM_STATUS_LABELS.defective} (không giao cho khách)</option>
                </select>
              </label>
            </div>
          </div>
        </Modal>
      )}

      {deleteIds && (
        <Modal
          title="Xác nhận xóa item"
          onClose={() => setDeleteIds(null)}
          footer={
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteIds(null)}
                className="btn-secondary cursor-pointer px-4 py-2 text-sm"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void runBulk(deleteIds, 'delete')}
                className="btn-danger cursor-pointer px-4 py-2 text-sm"
              >
                {busy ? 'Đang xóa...' : 'Xóa'}
              </button>
            </div>
          }
        >
          <div className="space-y-4">
            <p className="text-sm text-zinc-700 dark:text-zinc-300">
              Xóa <strong>{deleteIds.length} item</strong> khỏi kho? Hành động này không thể hoàn tác.
            </p>
            {deleteIds.length === 1 && showPayload && (
              <p className={`${ADMIN_CARD_CLASS} font-code break-all px-3 py-2 text-xs`}>
                {items.find((item) => item.id === deleteIds[0])?.payload ?? 'Không giải mã được'}
              </p>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}
