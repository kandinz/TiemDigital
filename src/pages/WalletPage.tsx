import React, { useEffect, useRef, useState } from 'react';
import { ArrowDownLeft, ArrowLeft, ArrowUpRight, Wallet } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import { useAuth } from '../lib/authContext.tsx';
import { parseWalletTopupQuery } from '../lib/checkoutUtils.ts';
import { LEDGER_TYPE_LABELS, formatDateTime, formatVnd } from '../lib/format.ts';
import { consumeTopupReturnPath, peekTopupReturnPath } from '../lib/returnPath.ts';
import { useRouter } from '../lib/router.tsx';

export interface LedgerEntry {
  id: string;
  entryType: string;
  amountVnd: number;
  balanceAfterVnd: number;
  referenceType: string;
  note: string;
  createdAt: number;
}

const TOPUP_PRESETS = [20_000, 50_000, 100_000, 200_000, 500_000, 1_000_000];

export interface WalletPageContentProps {
  balanceVnd: number;
  minTopup: number;
  maxTopup: number;
  entries: LedgerEntry[];
  filterType: string;
  amountInput: string;
  submitting: boolean;
  error: string | null;
  returnToPath: string | null;
  onReturnToProduct: () => void;
  onAmountChange: (value: string) => void;
  onFilterTypeChange: (value: string) => void;
  onSubmitTopup: (e: React.FormEvent) => void;
}

/** Giao diện trang ví cá nhân thuần túy để dễ tái sử dụng và kiểm thử SSR. */
export function WalletPageContent({
  balanceVnd,
  minTopup,
  maxTopup,
  entries,
  filterType,
  amountInput,
  submitting,
  error,
  returnToPath,
  onReturnToProduct,
  onAmountChange,
  onFilterTypeChange,
  onSubmitTopup,
}: WalletPageContentProps) {
  const parsedAmountVnd = Number(amountInput.replace(/\D/g, ''));
  const hasValidPreview = Number.isInteger(parsedAmountVnd) && parsedAmountVnd > 0;
  const visiblePresets = TOPUP_PRESETS.filter((preset) => preset >= minTopup && preset <= maxTopup);

  return (
    <div className="space-y-5 sm:space-y-6">
      {returnToPath && (
        <div>
          <button
            type="button"
            onClick={onReturnToProduct}
            className="btn-secondary inline-flex min-h-[38px] shrink-0 cursor-pointer items-center justify-center gap-1.5 px-3.5 text-xs font-semibold text-cyan-700 dark:text-cyan-300"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Quay lại sản phẩm
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 sm:gap-6 lg:grid-cols-3">
        <div className="hero-glow card-surface flex flex-col justify-center space-y-2 p-4 sm:p-6">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-cyan-700 dark:text-cyan-300">
            <Wallet className="h-4 w-4" /> Số dư khả dụng
          </div>
          <div className="font-price text-3xl font-bold tracking-tight text-zinc-950 dark:text-zinc-50">
            {formatVnd(balanceVnd)}
          </div>
        </div>

        <form onSubmit={onSubmitTopup} className="card-surface space-y-4 p-4 sm:p-6 lg:col-span-2">
          <h1 className="text-lg font-bold text-zinc-950 dark:text-zinc-50">Nạp tiền qua VietQR</h1>
          <div className="grid grid-cols-3 gap-2 sm:flex sm:flex-wrap">
            {visiblePresets.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => onAmountChange(String(preset))}
                className={`font-price min-h-[42px] cursor-pointer rounded-xl border px-2 py-1.5 text-xs font-semibold transition-colors sm:px-3.5 ${
                  amountInput === String(preset)
                    ? 'border-cyan-500 bg-cyan-500/10 text-cyan-700 dark:border-cyan-400 dark:bg-cyan-400/15 dark:text-cyan-300'
                    : 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800'
                }`}
              >
                {formatVnd(preset)}
              </button>
            ))}
          </div>
          <div className="space-y-1.5">
            <div className="flex flex-col gap-3 sm:flex-row">
              <input
                type="text"
                inputMode="numeric"
                value={amountInput}
                onChange={(e) => onAmountChange(e.target.value)}
                placeholder="Nhập số tiền (VNĐ)"
                className="input-field font-price h-11"
              />
              <button
                type="submit"
                disabled={submitting}
                className="btn-primary min-h-[44px] cursor-pointer whitespace-nowrap px-5 py-2.5 text-sm"
              >
                {submitting ? 'Đang tạo QR...' : 'Tạo mã nạp QR'}
              </button>
            </div>
            {hasValidPreview && (
              <div className="text-xs text-zinc-500 dark:text-zinc-400">
                Số tiền nạp:{' '}
                <strong className="font-price text-cyan-700 dark:text-cyan-300">
                  = {formatVnd(parsedAmountVnd)}
                </strong>
              </div>
            )}
          </div>
          {error && (
            <div className="rounded-xl border border-red-500/25 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}
        </form>
      </div>

      <section className="card-surface overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-zinc-200/80 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5 dark:border-zinc-800/80">
          <h2 className="text-base font-bold text-zinc-950 dark:text-zinc-100">
            Lịch sử giao dịch
          </h2>
          <select
            value={filterType}
            onChange={(e) => onFilterTypeChange(e.target.value)}
            className="input-field h-10 sm:w-56"
          >
            <option value="">Tất cả loại giao dịch</option>
            <option value="topup">Nạp tiền chuyển khoản</option>
            <option value="topup_promo">Khuyến mãi bù lẻ</option>
            <option value="order_debit">Thanh toán đơn hàng</option>
            <option value="admin_credit">Admin cộng ví</option>
            <option value="admin_debit">Admin trừ ví</option>
          </select>
        </div>

        <div className="divide-y divide-zinc-200/70 md:hidden dark:divide-zinc-800/80">
          {entries.length === 0 ? (
            <div className="px-4 py-10 text-center text-sm text-zinc-500 dark:text-zinc-400">
              Chưa có giao dịch ví nào.
            </div>
          ) : (
            entries.map((entry) => (
              <div key={entry.id} className="space-y-1.5 p-4">
                <div className="flex items-start justify-between gap-3">
                  <span className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    {LEDGER_TYPE_LABELS[entry.entryType] ?? entry.entryType}
                  </span>
                  <span
                    className={`font-price shrink-0 text-sm font-bold ${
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
                  </span>
                </div>
                <p className="line-clamp-2 text-xs text-zinc-500 dark:text-zinc-400">
                  {entry.note || entry.referenceType}
                </p>
                <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                  <span>{formatDateTime(entry.createdAt)}</span>
                  <span>
                    Số dư:{' '}
                    <strong className="font-price text-zinc-900 dark:text-zinc-100">
                      {formatVnd(entry.balanceAfterVnd)}
                    </strong>
                  </span>
                </div>
              </div>
            ))
          )}
        </div>

        <div className="scrollbar-thin hidden overflow-x-auto md:block">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="border-b border-zinc-200 bg-zinc-50 text-xs text-zinc-500 dark:border-zinc-800 dark:bg-zinc-950/60 dark:text-zinc-400">
              <tr>
                <th className="px-5 py-3 font-medium">Thời gian</th>
                <th className="px-5 py-3 font-medium">Loại</th>
                <th className="px-5 py-3 font-medium">Nội dung</th>
                <th className="px-5 py-3 text-right font-medium">Biến động</th>
                <th className="px-5 py-3 text-right font-medium">Số dư sau</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-200/70 dark:divide-zinc-800/80">
              {entries.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-10 text-center text-zinc-500 dark:text-zinc-400">
                    Chưa có giao dịch ví nào.
                  </td>
                </tr>
              ) : (
                entries.map((entry) => (
                  <tr key={entry.id} className="hover:bg-zinc-50 dark:hover:bg-white/[0.03]">
                    <td className="whitespace-nowrap px-5 py-3 text-xs text-zinc-500 dark:text-zinc-400">
                      {formatDateTime(entry.createdAt)}
                    </td>
                    <td className="px-5 py-3 font-medium text-zinc-900 dark:text-zinc-100">
                      {LEDGER_TYPE_LABELS[entry.entryType] ?? entry.entryType}
                    </td>
                    <td className="px-5 py-3 text-zinc-500 dark:text-zinc-400">
                      {entry.note || entry.referenceType}
                    </td>
                    <td className="font-price whitespace-nowrap px-5 py-3 text-right font-semibold">
                      <span
                        className={
                          entry.amountVnd > 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-red-600 dark:text-red-400'
                        }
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
                      </span>
                    </td>
                    <td className="font-price whitespace-nowrap px-5 py-3 text-right text-zinc-900 dark:text-zinc-100">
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

/** Trang ví cá nhân hiển thị số dư, gợi ý nạp nhanh từ luồng mua hàng và lịch sử giao dịch. */
export function WalletPage() {
  const { user, refreshMe } = useAuth();
  const { navigate } = useRouter();
  const [balanceVnd, setBalanceVnd] = useState(0);
  const [minTopup, setMinTopup] = useState(10_000);
  const [maxTopup, setMaxTopup] = useState(5_000_000);
  const [entries, setEntries] = useState<LedgerEntry[]>([]);
  const [filterType, setFilterType] = useState('');
  const [amountInput, setAmountInput] = useState('100000');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [returnToPath, setReturnToPath] = useState<string | null>(() => {
    const query = parseWalletTopupQuery(window.location.search);
    return query.returnTo ?? peekTopupReturnPath();
  });
  const queryAppliedRef = useRef(false);

  useEffect(() => {
    if (!user) return;
    void apiRequest<{
      balanceVnd: number;
      minTopupVnd: number;
      maxTopupVnd: number;
    }>('/api/wallet').then((res) => {
      setBalanceVnd(res.balanceVnd);
      setMinTopup(res.minTopupVnd);
      setMaxTopup(res.maxTopupVnd);

      if (!queryAppliedRef.current) {
        queryAppliedRef.current = true;
        const query = parseWalletTopupQuery(window.location.search);
        if (query.amount !== null) {
          const clamped = Math.min(res.maxTopupVnd, Math.max(res.minTopupVnd, query.amount));
          setAmountInput(String(clamped));
        }
        setReturnToPath(query.returnTo ?? peekTopupReturnPath());
      }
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

  const handleReturnToProduct = () => {
    const stored = consumeTopupReturnPath();
    const target = returnToPath ?? stored;
    if (target) {
      setReturnToPath(null);
      navigate(target);
    }
  };

  const handleAmountChange = (value: string) => {
    setAmountInput(value);
    setError(null);
  };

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
      <div className="card-surface mx-auto max-w-md space-y-3 p-8 text-center">
        <p className="text-sm text-zinc-500 dark:text-zinc-400">Vui lòng đăng nhập để xem số dư ví.</p>
        <button
          type="button"
          onClick={() => navigate('/auth')}
          className="btn-primary cursor-pointer px-5 py-2.5 text-sm"
        >
          Đăng nhập
        </button>
      </div>
    );
  }

  return (
    <WalletPageContent
      balanceVnd={balanceVnd}
      minTopup={minTopup}
      maxTopup={maxTopup}
      entries={entries}
      filterType={filterType}
      amountInput={amountInput}
      submitting={submitting}
      error={error}
      returnToPath={returnToPath}
      onReturnToProduct={handleReturnToProduct}
      onAmountChange={handleAmountChange}
      onFilterTypeChange={setFilterType}
      onSubmitTopup={handleTopup}
    />
  );
}
