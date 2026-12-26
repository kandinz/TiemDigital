import React, { useCallback, useEffect, useState } from 'react';
import { apiRequest, generateIdempotencyKey } from '../../lib/api.ts';
import { LEDGER_TYPE_LABELS, formatDateTime, formatVnd } from '../../lib/format.ts';

interface AdminUserRow {
  id: string;
  email: string;
  username: string | null;
  balance_vnd: number;
}

interface AdminLedgerRow {
  id: string;
  userEmail: string;
  entryType: string;
  amountVnd: number;
  balanceAfterVnd: number;
  note: string;
  createdAt: number;
}

export function AdminFinance() {
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [entries, setEntries] = useState<AdminLedgerRow[]>([]);
  const [userId, setUserId] = useState('');
  const [direction, setDirection] = useState<'credit' | 'debit'>('credit');
  const [amountVnd, setAmountVnd] = useState('');
  const [reason, setReason] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [uRes, lRes] = await Promise.all([
      apiRequest<{ users: AdminUserRow[] }>('/api/admin/finance/users'),
      apiRequest<{ entries: AdminLedgerRow[] }>('/api/admin/finance/ledger'),
    ]);
    setUsers(uRes.users);
    setEntries(lRes.entries);
    if (uRes.users[0] && !userId) setUserId(uRes.users[0].id);
  }, [userId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    await apiRequest('/api/admin/finance/adjust', {
      method: 'POST',
      body: JSON.stringify({
        userId,
        direction,
        amountVnd: Number(amountVnd),
        reason,
        idempotencyKey: generateIdempotencyKey('adj'),
      }),
    });
    setFeedback('Đã cập nhật ví thủ công và ghi nhật ký kiểm toán.');
    setAmountVnd('');
    setReason('');
    await load();
  };

  const handleReconcile = async () => {
    const res = await apiRequest<{ report: { ok: boolean; checkedWallets: number; mismatches: unknown[] } }>(
      '/api/admin/finance/reconcile',
      { method: 'POST' },
    );
    setFeedback(
      res.report.ok
        ? `Đối soát OK: đã kiểm tra ${res.report.checkedWallets} ví, 0 sai lệch.`
        : `Phát hiện ${res.report.mismatches.length} ví sai lệch!`,
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-bold text-[#0F172A]">Tài chính, Sổ cái &amp; Đối soát</h1>
        <button type="button" onClick={() => void handleReconcile()} className="btn-secondary px-4 py-2 text-sm cursor-pointer">
          Chạy đối soát ngay
        </button>
      </div>

      {feedback && (
        <div className="rounded-lg border border-[#B6DFD1] bg-[#EAF5F1] px-4 py-2 text-sm text-[#0B6E4F]">
          {feedback}
        </div>
      )}

      <form onSubmit={handleAdjust} className="card-surface p-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <select value={userId} onChange={(e) => setUserId(e.target.value)} className="input-field">
          {users.map((u) => (
            <option key={u.id} value={u.id}>{u.email} ({formatVnd(u.balance_vnd)})</option>
          ))}
        </select>
        <select value={direction} onChange={(e) => setDirection(e.target.value as 'credit' | 'debit')} className="input-field">
          <option value="credit">Cộng ví thủ công</option>
          <option value="debit">Trừ ví thủ công</option>
        </select>
        <input required type="number" min={1} value={amountVnd} onChange={(e) => setAmountVnd(e.target.value)} placeholder="Số tiền (VNĐ)" className="input-field font-mono-num" />
        <input required minLength={5} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Lý do bắt buộc (lưu audit log)" className="input-field" />
        <div className="sm:col-span-2 flex justify-end">
          <button type="submit" className="btn-primary px-5 py-2 text-sm cursor-pointer">Thực hiện điều chỉnh</button>
        </div>
      </form>

      <div className="card-surface overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="bg-[#F7F8FA] text-xs uppercase text-[#526075]">
            <tr>
              <th className="px-4 py-3">Thời gian</th>
              <th className="px-4 py-3">Khách hàng</th>
              <th className="px-4 py-3">Loại</th>
              <th className="px-4 py-3 text-right">Biến động</th>
              <th className="px-4 py-3 text-right">Số dư sau</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#EFF2F6]">
            {entries.map((entry) => (
              <tr key={entry.id}>
                <td className="px-4 py-3 text-xs text-[#526075]">{formatDateTime(entry.createdAt)}</td>
                <td className="px-4 py-3 text-xs">{entry.userEmail}</td>
                <td className="px-4 py-3 text-xs">{LEDGER_TYPE_LABELS[entry.entryType] ?? entry.entryType}</td>
                <td className={`px-4 py-3 text-right font-mono-num font-semibold ${entry.amountVnd > 0 ? 'text-[#0B6E4F]' : 'text-[#9B1C1C]'}`}>
                  {entry.amountVnd > 0 ? '+' : ''}{formatVnd(entry.amountVnd)}
                </td>
                <td className="px-4 py-3 text-right font-mono-num">{formatVnd(entry.balanceAfterVnd)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
