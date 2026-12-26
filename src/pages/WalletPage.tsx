import React, { useEffect, useState } from 'react';
import { Wallet, ArrowDownLeft, ArrowUpRight } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import { useAuth } from '../lib/authContext.tsx';
import { LEDGER_TYPE_LABELS, formatDateTime, formatVnd } from '../lib/format.ts';
import { useRouter } from '../lib/router.tsx';

interface LedgerEntry {
  id: string;
  entryType: string;
  amountVnd: number;
  balanceAfterVnd: number;
  referenceType: string;
  note: string;
  createdAt: number;
}

export function WalletPage() {
  const { user, refreshMe } = useAuth();
  const { navigate } = useRouter();
  const [balanceVnd, setBalanceVnd] = useState(0);
  const [minTopup, setMinTopup] = useState(10_000);
  const [maxTopup, setMaxTopup] = useState(5_000_000);
  const [policyNote, setPolicyNote] = useState('');
  const [entries, setEntries] = useState<LedgerEntry[]>([]);
  const [filterType, setFilterType] = useState('');
  const [amountInput, setAmountInput] = useState('100000');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    void apiRequest<{
      balanceVnd: number;
      minTopupVnd: number;
      maxTopupVnd: number;
      policyNote: string;
    }>('/api/wallet').then((res) => {
      setBalanceVnd(res.balanceVnd);
      setMinTopup(res.minTopupVnd);
      setMaxTopup(res.maxTopupVnd);
      setPolicyNote(res.policyNote);
    });
    void refreshMe();
  }, [user, refreshMe]);

  useEffect(() => {
    if (!user) return;
    const qs = filterType ? `?type=${encodeURIComponent(filterType)}` : '';
    void apiRequest<{ entries: LedgerEntry[] }>(`/api/wallet/ledger${qs}`).then((res) =>
      setEntries(res.entries),
    );
  }, [user, filterType]);

  const handleTopup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const amountVnd = Number(amountInput.replace(/\D/g, ''));
    if (!Number.isInteger(amountVnd) || amountVnd < minTopup || amountVnd > maxTopup) {
      setError(`Số tiền nạp phải từ ${formatVnd(minTopup)} đến ${formatVnd(maxTopup)}.`);
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiRequest<{ paymentIntent: { id: string } }>('/api/wallet/topup', {
        method: 'POST',
        body: JSON.stringify({ amountVnd }),
      });
      navigate(`/pay/${res.paymentIntent.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tạo được mã nạp tiền');
    } finally {
      setSubmitting(false);
    }
  };

  if (!user) {
    return (
      <div className="card-surface p-8 text-center space-y-3">
        <p className="text-sm text-[#526075]">Vui lòng đăng nhập để xem số dư ví.</p>
        <button type="button" onClick={() => navigate('/auth')} className="btn-primary px-4 py-2 text-sm cursor-pointer">
          Đăng nhập
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="card-surface p-6 space-y-3">
          <div className="flex items-center gap-2 text-sm text-[#526075]">
            <Wallet className="h-4 w-4 text-[#0B6E4F]" /> Số dư khả dụng
          </div>
          <div className="font-mono-num text-3xl font-bold text-[#0F172A]">{formatVnd(balanceVnd)}</div>
          <p className="text-xs text-[#526075]">{policyNote}</p>
        </div>

        <form onSubmit={handleTopup} className="card-surface p-6 lg:col-span-2 space-y-4">
          <h1 className="text-lg font-bold text-[#0F172A]">Nạp tiền qua Nam A Bank VietQR</h1>
          <div className="flex flex-wrap gap-2">
            {[50_000, 100_000, 200_000, 500_000, 1_000_000].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setAmountInput(String(preset))}
                className="btn-secondary px-3 py-1.5 text-xs font-mono-num cursor-pointer"
              >
                {formatVnd(preset)}
              </button>
            ))}
          </div>
          <div className="flex flex-col gap-3 sm:flex-row">
            <input
              type="text"
              value={amountInput}
              onChange={(e) => setAmountInput(e.target.value)}
              placeholder="Nhập số tiền (VNĐ)"
              className="input-field font-mono-num"
            />
            <button type="submit" disabled={submitting} className="btn-primary whitespace-nowrap px-5 py-2.5 text-sm cursor-pointer">
              {submitting ? 'Đang tạo QR...' : 'Tạo mã nạp QR'}
            </button>
          </div>
          <p className="text-xs text-[#526075]">
            Hạn mức mỗi lần nạp: <span className="font-mono-num">{formatVnd(minTopup)}</span> –{' '}
            <span className="font-mono-num">{formatVnd(maxTopup)}</span>. Khi hệ thống bớt vài chục đồng để phân biệt giao dịch, phần lệch sẽ được cộng bù để ví đủ 100% số tiền nạp.
          </p>
          {error && (
            <div className="rounded-lg border border-[#F7C3C3] bg-[#FDEEEE] px-3 py-2 text-xs text-[#9B1C1C]">
              {error}
            </div>
          )}
        </form>
      </div>

      <section className="card-surface overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-[#E4E8EF] px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="text-base font-bold text-[#0F172A]">Sổ cái giao dịch (bất biến)</h2>
          <select
            value={filterType}
            onChange={(e) => setFilterType(e.target.value)}
            className="input-field sm:w-56"
          >
            <option value="">Tất cả loại giao dịch</option>
            <option value="topup">Nạp tiền chuyển khoản</option>
            <option value="topup_promo">Khuyến mãi bù lẻ</option>
            <option value="order_debit">Thanh toán đơn hàng</option>
            <option value="admin_credit">Admin cộng ví</option>
            <option value="admin_debit">Admin trừ ví</option>
          </select>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-[#F7F8FA] text-xs uppercase text-[#526075]">
              <tr>
                <th className="px-5 py-3">Thời gian</th>
                <th className="px-5 py-3">Loại</th>
                <th className="px-5 py-3">Nội dung</th>
                <th className="px-5 py-3 text-right">Biến động</th>
                <th className="px-5 py-3 text-right">Số dư sau</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFF2F6]">
              {entries.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-8 text-center text-[#526075]">
                    Chưa có giao dịch ví nào.
                  </td>
                </tr>
              ) : (
                entries.map((entry) => (
                  <tr key={entry.id}>
                    <td className="px-5 py-3 text-xs text-[#526075] whitespace-nowrap">
                      {formatDateTime(entry.createdAt)}
                    </td>
                    <td className="px-5 py-3 font-medium text-[#0F172A]">
                      {LEDGER_TYPE_LABELS[entry.entryType] ?? entry.entryType}
                    </td>
                    <td className="px-5 py-3 text-[#526075]">{entry.note || entry.referenceType}</td>
                    <td className="px-5 py-3 text-right font-mono-num font-semibold whitespace-nowrap">
                      <span className={entry.amountVnd > 0 ? 'text-[#0B6E4F]' : 'text-[#9B1C1C]'}>
                        <span className="inline-flex items-center gap-0.5">
                          {entry.amountVnd > 0 ? (
                            <ArrowDownLeft className="h-3.5 w-3.5" />
                          ) : (
                            <ArrowUpRight className="h-3.5 w-3.5" />
                          )}
                          {entry.amountVnd > 0 ? '+' : ''}
                          {formatVnd(entry.amountVnd)}
                        </span>
                      </span>
                    </td>
                    <td className="px-5 py-3 text-right font-mono-num text-[#0F172A] whitespace-nowrap">
                      {formatVnd(entry.balanceAfterVnd)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
