import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Landmark, ShieldCheck, Wallet } from 'lucide-react';
import { apiRequest, createRequestKey } from '../../lib/api.ts';
import { LEDGER_TYPE_LABELS, formatDateTime, formatVnd } from '../../lib/format.ts';
import { showError, showToast } from '../../lib/toast.ts';
import {
  ADMIN_CARD_CLASS,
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

interface AdminUserRow {
  id: string;
  username: string;
  balance_vnd: number;
}

interface AdminLedgerRow {
  id: string;
  userUsername: string;
  entryType: string;
  amountVnd: number;
  balanceAfterVnd: number;
  note: string;
  createdAt: number;
}

interface LedgerSummary {
  totalWalletHeldVnd: number;
  totalTopupsVnd: number;
  totalOrderDebitsVnd: number;
}

/** Trang tài chính, sổ cái bất biến, điều chỉnh ví thủ công và đối soát tự động. */
export function AdminFinance() {
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [entries, setEntries] = useState<AdminLedgerRow[]>([]);
  const [summary, setSummary] = useState<LedgerSummary>({
    totalWalletHeldVnd: 0,
    totalTopupsVnd: 0,
    totalOrderDebitsVnd: 0,
  });
  const [userId, setUserId] = useState('');
  const [direction, setDirection] = useState<'credit' | 'debit'>('credit');
  const [amountVnd, setAmountVnd] = useState('');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [requestKey] = useState(() => createRequestKey('adj'));
  const [typeFilter, setTypeFilter] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const qs = typeFilter ? `?type=${encodeURIComponent(typeFilter)}` : '';
      const [uRes, lRes] = await Promise.all([
        apiRequest<{ users: AdminUserRow[] }>('/api/admin/finance/users'),
        apiRequest<{ entries: AdminLedgerRow[]; summary?: LedgerSummary }>(
          `/api/admin/finance/ledger${qs}`,
        ),
      ]);
      setUsers(uRes.users);
      setEntries(lRes.entries);
      if (lRes.summary) setSummary(lRes.summary);
      setUserId((prev) => prev || uRes.users[0]?.id || '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được dữ liệu sổ cái');
    } finally {
      setLoading(false);
    }
  }, [typeFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    const adjustment = { userId, direction, amountVnd: Number(amountVnd), reason };
    try {
      await apiRequest('/api/admin/finance/adjust', {
        method: 'POST',
        body: JSON.stringify({ ...adjustment, idempotencyKey: requestKey.keyFor(adjustment) }),
      });
      requestKey.reset();
      showToast('Đã cập nhật ví thủ công và ghi nhật ký kiểm toán.');
      setAmountVnd('');
      setReason('');
      await load();
    } catch (err) {
      showError(err);
    } finally {
      setSubmitting(false);
    }
  };

  const handleReconcile = async () => {
    try {
      const res = await apiRequest<{
        report: { ok: boolean; checkedWallets: number; mismatches: unknown[] };
      }>('/api/admin/finance/reconcile', { method: 'POST' });
      if (res.report.ok) {
        showToast(`Đối soát OK: đã kiểm tra ${res.report.checkedWallets} ví, 0 sai lệch.`);
      } else {
        showError(new Error(`Phát hiện ${res.report.mismatches.length} ví sai lệch!`));
      }
    } catch (err) {
      showError(err);
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((entry) =>
      `${entry.userUsername} ${entry.note}`.toLowerCase().includes(q),
    );
  }, [entries, search]);

  const sorted = useTableSort(filtered, [
    (e) => e.createdAt,
    (e) => e.userUsername,
    (e) => e.entryType,
    (e) => e.amountVnd,
    (e) => e.balanceAfterVnd,
  ]);

  return (
    <>
      <PageHeader
        title="Sổ cái & Ví"
        description="Theo dõi sổ cái bất biến toàn hệ thống, cộng/trừ ví có ghi lý do và chạy đối soát."
      >
        <button type="button" onClick={() => void handleReconcile()} className={ROW_BUTTON_CLASS}>
          <ShieldCheck className="h-3.5 w-3.5" /> Chạy đối soát ngay
        </button>
      </PageHeader>

      <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <StatCard
          label="Tổng số dư ví đang giữ"
          value={formatVnd(summary.totalWalletHeldVnd)}
          icon={Wallet}
          tone="active"
        />
        <StatCard
          label="Tổng nạp qua chuyển khoản"
          value={formatVnd(summary.totalTopupsVnd)}
          icon={ArrowDownLeft}
          tone="good"
        />
        <StatCard
          label="Tổng chi mua hàng bằng ví"
          value={formatVnd(summary.totalOrderDebitsVnd)}
          icon={Landmark}
          tone="idle"
        />
      </div>

      <form onSubmit={handleAdjust} className={`${ADMIN_CARD_CLASS} mt-5 grid grid-cols-1 gap-3 p-5 sm:grid-cols-2`}>
        <h2 className="text-sm font-semibold sm:col-span-2">Điều chỉnh ví thủ công</h2>
        <select
          value={userId}
          onChange={(e) => setUserId(e.target.value)}
          className="input-field"
        >
          {users.map((u) => (
            <option key={u.id} value={u.id}>
              {u.username} ({formatVnd(u.balance_vnd)})
            </option>
          ))}
        </select>
        <select
          value={direction}
          onChange={(e) => setDirection(e.target.value as 'credit' | 'debit')}
          className="input-field"
        >
          <option value="credit">Cộng ví thủ công</option>
          <option value="debit">Trừ ví thủ công</option>
        </select>
        <input
          required
          type="number"
          min={1}
          value={amountVnd}
          onChange={(e) => setAmountVnd(e.target.value)}
          placeholder="Số tiền (VNĐ)"
          className="input-field font-mono-num"
        />
        <input
          required
          minLength={5}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Lý do bắt buộc (lưu audit log)"
          className="input-field"
        />
        <div className="flex justify-end sm:col-span-2">
          <button type="submit" disabled={submitting} className="btn-primary cursor-pointer px-5 py-2 text-sm">
            {submitting ? 'Đang xử lý...' : 'Thực hiện điều chỉnh'}
          </button>
        </div>
      </form>

      <div className="mt-6 flex flex-col gap-2 sm:flex-row">
        <ListSearchInput value={search} onChange={setSearch} placeholder="Tìm khách, ghi chú..." />
        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          className="input-field w-full sm:w-52"
        >
          <option value="">Tất cả loại</option>
          <option value="topup">Nạp tiền chuyển khoản</option>
          <option value="topup_promo">Khuyến mãi bù lẻ</option>
          <option value="order_debit">Thanh toán đơn hàng</option>
          <option value="admin_credit">Admin cộng ví</option>
          <option value="admin_debit">Admin trừ ví</option>
        </select>
      </div>

      {error && <LoadError message={error} onRetry={() => void load()} />}
      {loading && <Loading />}
      {!loading && !error && filtered.length === 0 && (
        <EmptyState message="Chưa có bút toán nào khớp bộ lọc." />
      )}
      {!loading && !error && filtered.length > 0 && (
        <DataTable
          className="mt-4"
          minWidth={740}
          sort={sorted.sort}
          onSort={sorted.toggle}
          columns={[
            { label: 'Thời gian' },
            { label: 'Khách hàng' },
            { label: 'Loại & Nội dung' },
            { label: 'Biến động', numeric: true },
            { label: 'Số dư sau', numeric: true },
          ]}
        >
          {sorted.rows.map((entry) => (
            <tr key={entry.id}>
              <td className="whitespace-nowrap py-3.5 pr-4 text-xs text-zinc-500">
                {formatDateTime(entry.createdAt)}
              </td>
              <td className="py-3.5 pr-4 text-xs font-medium">{entry.userUsername}</td>
              <td className="max-w-sm py-3.5 pr-4 text-xs">
                <div className="font-medium">{LEDGER_TYPE_LABELS[entry.entryType] ?? entry.entryType}</div>
                {entry.note && <div className="truncate text-zinc-500">{entry.note}</div>}
              </td>
              <td
                className={`font-mono-num py-3.5 pr-4 text-right text-xs font-semibold ${
                  entry.amountVnd > 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-red-600 dark:text-red-400'
                }`}
              >
                <span className="inline-flex items-center gap-0.5">
                  {entry.amountVnd > 0 ? (
                    <ArrowDownLeft className="h-3.5 w-3.5" />
                  ) : (
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  )}
                  {entry.amountVnd > 0 ? '+' : ''}
                  {formatVnd(entry.amountVnd)}
                </span>
              </td>
              <td className="font-mono-num py-3.5 text-right text-xs">
                {formatVnd(entry.balanceAfterVnd)}
              </td>
            </tr>
          ))}
        </DataTable>
      )}
    </>
  );
}
