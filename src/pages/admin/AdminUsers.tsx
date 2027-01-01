import React, { useCallback, useEffect, useState } from 'react';
import { Ban, ExternalLink, RefreshCw, Shield, Users, Wallet } from 'lucide-react';
import { Modal } from '../../components/Modal.tsx';
import { apiRequest, createRequestKey } from '../../lib/api.ts';
import { formatDateTime, formatVnd } from '../../lib/format.ts';
import { showError, showToast } from '../../lib/toast.ts';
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

interface UserRow {
  id: string;
  name: string;
  username: string | null;
  role: string;
  status: string;
  telegramChatId: string | null;
  createdAt: number;
  balanceVnd: number;
  orderCount: number;
  totalSpentVnd: number;
  openTicketCount: number;
}

interface UsersSummary {
  total: number;
  admins: number;
  banned: number;
  totalWalletHeldVnd: number;
}

/** Trang quản lý người dùng, số dư ví, lịch sử chi tiêu và điều chỉnh ví nhanh. */
export function AdminUsers() {
  const [users, setUsers] = useState<UserRow[]>([]);
  const [summary, setSummary] = useState<UsersSummary>({
    total: 0,
    admins: 0,
    banned: 0,
    totalWalletHeldVnd: 0,
  });
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [adjustTarget, setAdjustTarget] = useState<UserRow | null>(null);
  const [direction, setDirection] = useState<'credit' | 'debit'>('credit');
  const [amountVnd, setAmountVnd] = useState('');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [requestKey] = useState(() => createRequestKey('usr_adj'));

  const load = useCallback(async () => {
    setError(null);
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set('q', search.trim());
      if (roleFilter) params.set('role', roleFilter);
      if (statusFilter) params.set('status', statusFilter);
      const qs = params.toString();
      const res = await apiRequest<{ users: UserRow[]; summary: UsersSummary }>(
        `/api/admin/users${qs ? `?${qs}` : ''}`,
      );
      setUsers(res.users);
      setSummary(res.summary);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được danh sách người dùng');
    } finally {
      setLoading(false);
    }
  }, [search, roleFilter, statusFilter]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 200);
    return () => window.clearTimeout(timer);
  }, [load]);

  const sorted = useTableSort(users, [
    (u) => u.username ?? u.name,
    (u) => u.role,
    (u) => u.status,
    (u) => u.balanceVnd,
    (u) => u.orderCount,
    (u) => u.totalSpentVnd,
    (u) => u.createdAt,
    null,
  ]);

  const handleAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustTarget || submitting) return;
    setSubmitting(true);
    const adjustment = {
      userId: adjustTarget.id,
      direction,
      amountVnd: Number(amountVnd),
      reason: reason.trim(),
    };
    try {
      await apiRequest('/api/admin/finance/adjust', {
        method: 'POST',
        body: JSON.stringify({ ...adjustment, idempotencyKey: requestKey.keyFor(adjustment) }),
      });
      requestKey.reset();
      showToast(`Đã điều chỉnh ví cho ${adjustTarget.username ?? adjustTarget.name}.`);
      setAdjustTarget(null);
      setAmountVnd('');
      setReason('');
      await load();
    } catch (err) {
      showError(err);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Người dùng"
        description="Mật khẩu, phân quyền và khóa tài khoản được quản lý tập trung tại Hub dùng chung."
      >
        <a href="/api/hub/users" className={ROW_BUTTON_CLASS}>
          Quản lý tại Hub <ExternalLink className="h-3.5 w-3.5" />
        </a>
        <button type="button" onClick={() => void load()} className={ROW_BUTTON_CLASS}>
          <RefreshCw className="h-3.5 w-3.5" /> Làm mới
        </button>
      </PageHeader>

      <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Tổng thành viên" value={String(summary.total)} icon={Users} tone="active" />
        <StatCard label="Quản trị viên" value={String(summary.admins)} icon={Shield} tone="good" />
        <StatCard
          label="Đang bị khóa"
          value={String(summary.banned)}
          icon={Ban}
          tone={summary.banned > 0 ? 'warning' : 'good'}
        />
        <StatCard
          label="Tổng số dư ví"
          value={formatVnd(summary.totalWalletHeldVnd)}
          icon={Wallet}
          tone="active"
        />
      </div>

      <div className="mt-5 flex flex-col gap-2 sm:flex-row">
        <ListSearchInput value={search} onChange={setSearch} placeholder="Tìm username, tên hiển thị..." />
        <select
          value={roleFilter}
          onChange={(e) => setRoleFilter(e.target.value)}
          className="input-field w-full sm:w-40"
        >
          <option value="">Mọi vai trò</option>
          <option value="customer">Khách hàng</option>
          <option value="admin">Admin</option>
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="input-field w-full sm:w-40"
        >
          <option value="">Mọi trạng thái</option>
          <option value="active">Hoạt động</option>
          <option value="banned">Đã khóa</option>
        </select>
      </div>

      {error && <LoadError message={error} onRetry={() => void load()} />}
      {loading && <Loading />}
      {!loading && !error && users.length === 0 && (
        <EmptyState message="Không tìm thấy người dùng nào khớp bộ lọc." />
      )}
      {!loading && !error && users.length > 0 && (
        <DataTable
          className="mt-4"
          minWidth={860}
          sort={sorted.sort}
          onSort={sorted.toggle}
          columns={[
            { label: 'Người dùng' },
            { label: 'Vai trò' },
            { label: 'Trạng thái' },
            { label: 'Số dư ví', numeric: true },
            { label: 'Số đơn', numeric: true },
            { label: 'Đã chi', numeric: true },
            { label: 'Ngày tạo' },
            { label: 'Thao tác', hidden: true, sortable: false },
          ]}
        >
          {sorted.rows.map((u) => (
            <tr key={u.id}>
              <td className="py-3.5 pr-4">
                <div className="flex flex-wrap items-center gap-1.5 font-semibold text-zinc-950 dark:text-zinc-100">
                  <span>{u.username ?? '—'}</span>
                  {u.telegramChatId && (
                    <span className="rounded-full border border-sky-500/25 bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-medium text-sky-700 dark:border-sky-400/25 dark:bg-sky-400/15 dark:text-sky-300">
                      Telegram
                    </span>
                  )}
                </div>
                <div className="text-xs text-zinc-500">{u.name}</div>
              </td>
              <td className="py-3.5 pr-4 text-xs">
                <span
                  className={`rounded-full px-2 py-0.5 font-medium ${
                    u.role === 'admin'
                      ? 'bg-violet-500/12 text-violet-700 dark:bg-violet-400/15 dark:text-violet-300'
                      : 'bg-zinc-500/10 text-zinc-600 dark:bg-zinc-700/60 dark:text-zinc-300'
                  }`}
                >
                  {u.role === 'admin' ? 'Admin' : 'Khách'}
                </span>
              </td>
              <td className="py-3.5 pr-4 text-xs">
                <span
                  className={`rounded-full px-2 py-0.5 font-medium ${
                    u.status === 'banned'
                      ? 'bg-red-500/12 text-red-700 dark:bg-red-400/15 dark:text-red-300'
                      : 'bg-emerald-500/12 text-emerald-700 dark:bg-emerald-400/15 dark:text-emerald-300'
                  }`}
                >
                  {u.status === 'banned' ? 'Đã khóa' : 'Hoạt động'}
                </span>
              </td>
              <td className="font-mono-num py-3.5 pr-4 text-right text-xs font-semibold">
                {formatVnd(u.balanceVnd)}
              </td>
              <td className="font-mono-num py-3.5 pr-4 text-right text-xs">{u.orderCount}</td>
              <td className="font-mono-num py-3.5 pr-4 text-right text-xs">
                {formatVnd(u.totalSpentVnd)}
              </td>
              <td className="whitespace-nowrap py-3.5 pr-4 text-xs text-zinc-500">
                {formatDateTime(u.createdAt)}
              </td>
              <td className="py-3.5 text-right">
                <button
                  type="button"
                  onClick={() => {
                    setAdjustTarget(u);
                    setDirection('credit');
                  }}
                  className={ROW_BUTTON_CLASS}
                >
                  Điều chỉnh ví
                </button>
              </td>
            </tr>
          ))}
        </DataTable>
      )}

      {adjustTarget && (
        <Modal
          title={`Điều chỉnh ví: ${adjustTarget.username ?? adjustTarget.name}`}
          onClose={() => setAdjustTarget(null)}
          size="md"
          onSubmit={handleAdjust}
          footer={
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAdjustTarget(null)}
                className="btn-secondary cursor-pointer px-4 py-2 text-sm"
              >
                Hủy
              </button>
              <button type="submit" disabled={submitting} className="btn-primary cursor-pointer px-5 py-2 text-sm">
                {submitting ? 'Đang xử lý...' : 'Xác nhận'}
              </button>
            </div>
          }
        >
          <div className="space-y-4">
            <div className="rounded-xl bg-zinc-50 p-3 text-xs text-zinc-600 dark:bg-zinc-950/60 dark:text-zinc-300">
              Số dư hiện tại:{' '}
              <strong className="font-mono-num">{formatVnd(adjustTarget.balanceVnd)}</strong>
            </div>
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
              placeholder="Lý do bắt buộc (lưu nhật ký kiểm toán)"
              className="input-field"
            />
          </div>
        </Modal>
      )}
    </>
  );
}
