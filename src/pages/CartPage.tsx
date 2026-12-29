import { useState } from 'react';
import { Trash2, ShoppingBag, QrCode, Wallet } from 'lucide-react';
import { apiRequest, generateIdempotencyKey } from '../lib/api.ts';
import { useAuth } from '../lib/authContext.tsx';
import { useCart } from '../lib/cartContext.tsx';
import { formatVnd } from '../lib/format.ts';
import { Link, useRouter } from '../lib/router.tsx';
import { showToast } from '../lib/toast.ts';

/** Trang giỏ hàng gộp nhiều sản phẩm và chọn thanh toán qua QR hoặc ví. */
export function CartPage() {
  const { user, walletBalanceVnd, refreshMe } = useAuth();
  const { items, totalVnd, updateQuantity, updateInput, removeItem, clearCart } = useCart();
  const { navigate } = useRouter();
  const [paymentMethod, setPaymentMethod] = useState<'bank_qr' | 'wallet'>('bank_qr');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleCheckout = async () => {
    if (!user) {
      navigate('/auth');
      return;
    }
    for (const item of items) {
      if (item.customerInputRequired && !item.customerInputValue.trim()) {
        setError(`Vui lòng nhập "${item.customerInputLabel || 'thông tin tài khoản'}" cho ${item.name}.`);
        return;
      }
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiRequest<{ order: { id: string; paymentIntent: { id: string } | null } }>('/api/orders', {
        method: 'POST',
        body: JSON.stringify({
          items: items.map((item) => ({
            productId: item.productId,
            quantity: item.quantity,
            customerInputValue: item.customerInputValue.trim() || undefined,
          })),
          paymentMethod,
          idempotencyKey: generateIdempotencyKey('cart'),
        }),
      });
      clearCart();
      await refreshMe();
      if (paymentMethod === 'bank_qr' && res.order.paymentIntent?.id) {
        navigate(`/pay/${res.order.paymentIntent.id}`);
      } else {
        navigate(`/orders/${res.order.id}`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Đặt hàng thất bại');
    } finally {
      setSubmitting(false);
    }
  };

  if (items.length === 0) {
    return (
      <div className="card-surface mx-auto max-w-lg space-y-3 p-10 text-center">
        <ShoppingBag className="mx-auto h-9 w-9 text-zinc-400" />
        <h1 className="text-lg font-bold text-zinc-950 dark:text-zinc-100">Giỏ hàng trống</h1>
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          Chọn thêm sản phẩm trong cửa hàng để thanh toán gộp một lần.
        </p>
        <Link to="/" className="btn-primary inline-flex px-5 py-2.5 text-sm">
          Khám phá sản phẩm
        </Link>
      </div>
    );
  }

  const walletEnough = walletBalanceVnd >= totalVnd;

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
      <div className="space-y-3 lg:col-span-2">
        <div className="flex items-center justify-between">
          <h1 className="text-xl font-bold text-zinc-950 dark:text-zinc-50">
            Giỏ hàng ({items.length} sản phẩm)
          </h1>
          <button
            type="button"
            onClick={() => {
              clearCart();
              showToast('Đã xóa toàn bộ giỏ hàng.', 'info');
            }}
            className="cursor-pointer text-xs font-medium text-zinc-500 hover:text-red-600 dark:text-zinc-400 dark:hover:text-red-400"
          >
            Xóa hết
          </button>
        </div>

        {items.map((item) => (
          <div key={item.productId} className="card-surface space-y-3 p-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <Link
                  to={`/products/${item.slug}`}
                  className="font-semibold text-zinc-950 hover:text-cyan-700 dark:text-zinc-100 dark:hover:text-cyan-300"
                >
                  {item.name}
                </Link>
                <div className="font-price text-sm text-zinc-500 dark:text-zinc-400">
                  {formatVnd(item.priceVnd)} / món
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => updateQuantity(item.productId, Math.max(1, item.quantity - 1))}
                  className="btn-secondary flex h-10 w-10 cursor-pointer items-center justify-center text-base"
                  aria-label="Giảm số lượng"
                >
                  −
                </button>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={item.quantity}
                  onChange={(e) => updateQuantity(item.productId, Math.min(50, Math.max(1, Number(e.target.value) || 1)))}
                  className="input-field font-price h-10 w-14 text-center"
                />
                <button
                  type="button"
                  onClick={() => updateQuantity(item.productId, Math.min(50, item.quantity + 1))}
                  className="btn-secondary flex h-10 w-10 cursor-pointer items-center justify-center text-base"
                  aria-label="Tăng số lượng"
                >
                  +
                </button>
                <button
                  type="button"
                  onClick={() => removeItem(item.productId)}
                  className="btn-secondary ml-1 flex h-10 w-10 cursor-pointer items-center justify-center text-red-600 hover:border-red-500/40 hover:bg-red-500/10 dark:text-red-400"
                  title="Xóa"
                  aria-label="Xóa sản phẩm"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
            {item.customerInputRequired && (
              <div className="space-y-1">
                <label className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
                  {item.customerInputLabel || 'Thông tin tài khoản'} <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  value={item.customerInputValue}
                  onChange={(e) => updateInput(item.productId, e.target.value)}
                  placeholder={item.customerInputPlaceholder}
                  className="input-field"
                />
              </div>
            )}
          </div>
        ))}
      </div>

      <aside className="card-surface h-fit space-y-4 p-4 sm:p-6 lg:sticky lg:top-24">
        <h2 className="text-base font-bold text-zinc-950 dark:text-zinc-100">Thanh toán đơn gộp</h2>
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => setPaymentMethod('bank_qr')}
            className={`flex min-h-[48px] w-full cursor-pointer items-center gap-2.5 rounded-xl border p-3 text-left text-sm transition-colors ${
              paymentMethod === 'bank_qr'
                ? 'border-cyan-500 bg-cyan-500/10 dark:border-cyan-400 dark:bg-cyan-400/10'
                : 'border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950/50'
            }`}
          >
            <QrCode className="h-4 w-4 text-cyan-600 dark:text-cyan-400" />
            <span>Chuyển khoản VietQR</span>
          </button>
          <button
            type="button"
            onClick={() => setPaymentMethod('wallet')}
            className={`flex min-h-[48px] w-full cursor-pointer items-center gap-2.5 rounded-xl border p-3 text-left text-sm transition-colors ${
              paymentMethod === 'wallet'
                ? 'border-cyan-500 bg-cyan-500/10 dark:border-cyan-400 dark:bg-cyan-400/10'
                : 'border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950/50'
            }`}
          >
            <Wallet className="h-4 w-4 text-cyan-600 dark:text-cyan-400" />
            <span className="font-price">Ví ({formatVnd(walletBalanceVnd)})</span>
          </button>
        </div>

        <div className="flex items-center justify-between border-t border-zinc-200/80 pt-3.5 dark:border-zinc-800/80">
          <span className="text-sm text-zinc-500 dark:text-zinc-400">Tổng cộng</span>
          <span className="font-price text-xl font-bold text-zinc-950 dark:text-zinc-50">
            {formatVnd(totalVnd)}
          </span>
        </div>

        {error && (
          <div className="rounded-xl border border-red-500/25 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300">
            {error}
          </div>
        )}

        <button
          type="button"
          disabled={submitting || (paymentMethod === 'wallet' && Boolean(user) && !walletEnough)}
          onClick={() => void handleCheckout()}
          className="btn-primary w-full cursor-pointer py-2.5 text-sm"
        >
          {submitting
            ? 'Đang tạo đơn...'
            : !user
              ? 'Đăng nhập để thanh toán'
              : paymentMethod === 'wallet'
                ? 'Thanh toán bằng ví'
                : 'Tạo mã QR thanh toán'}
        </button>
      </aside>
    </div>
  );
}
