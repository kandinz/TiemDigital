import { useState } from 'react';
import { Trash2, ShoppingBag, QrCode, Wallet } from 'lucide-react';
import { apiRequest, generateIdempotencyKey } from '../lib/api.ts';
import { useAuth } from '../lib/authContext.tsx';
import { useCart } from '../lib/cartContext.tsx';
import { formatVnd } from '../lib/format.ts';
import { Link, useRouter } from '../lib/router.tsx';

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
      <div className="card-surface mx-auto max-w-lg p-10 text-center space-y-3">
        <ShoppingBag className="mx-auto h-8 w-8 text-[#94A3B8]" />
        <h1 className="text-lg font-bold text-[#0F172A]">Giỏ hàng trống</h1>
        <p className="text-sm text-[#526075]">Chọn thêm sản phẩm trong cửa hàng để thanh toán gộp một lần.</p>
        <Link to="/" className="btn-primary inline-flex px-4 py-2 text-sm">Khám phá sản phẩm</Link>
      </div>
    );
  }

  const walletEnough = walletBalanceVnd >= totalVnd;

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
      <div className="lg:col-span-2 space-y-3">
        <h1 className="text-xl font-bold text-[#0F172A]">Giỏ hàng ({items.length} sản phẩm)</h1>
        {items.map((item) => (
          <div key={item.productId} className="card-surface p-5 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <Link to={`/products/${item.slug}`} className="font-semibold text-[#0F172A] hover:text-[#0B6E4F]">
                  {item.name}
                </Link>
                <div className="font-mono-num text-sm text-[#526075]">{formatVnd(item.priceVnd)} / món</div>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={item.quantity}
                  onChange={(e) => updateQuantity(item.productId, Number(e.target.value) || 1)}
                  className="input-field w-20 text-center font-mono-num"
                />
                <button
                  type="button"
                  onClick={() => removeItem(item.productId)}
                  className="btn-secondary p-2 text-[#9B1C1C] cursor-pointer"
                  title="Xóa"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
            {item.customerInputRequired && (
              <div className="space-y-1">
                <label className="text-xs font-medium text-[#0F172A]">
                  {item.customerInputLabel || 'Thông tin tài khoản'} <span className="text-[#C81E1E]">*</span>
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

      <aside className="card-surface p-6 space-y-4 h-fit">
        <h2 className="text-base font-bold text-[#0F172A]">Thanh toán đơn gộp</h2>
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => setPaymentMethod('bank_qr')}
            className={`flex w-full items-center gap-2.5 rounded-lg border p-3 text-left text-sm cursor-pointer ${
              paymentMethod === 'bank_qr' ? 'border-[#0B6E4F] bg-[#EAF5F1]/60' : 'border-[#E4E8EF]'
            }`}
          >
            <QrCode className="h-4 w-4 text-[#0B6E4F]" />
            <span>QR Nam A Bank</span>
          </button>
          <button
            type="button"
            onClick={() => setPaymentMethod('wallet')}
            className={`flex w-full items-center gap-2.5 rounded-lg border p-3 text-left text-sm cursor-pointer ${
              paymentMethod === 'wallet' ? 'border-[#0B6E4F] bg-[#EAF5F1]/60' : 'border-[#E4E8EF]'
            }`}
          >
            <Wallet className="h-4 w-4 text-[#0B6E4F]" />
            <span>Ví ({formatVnd(walletBalanceVnd)})</span>
          </button>
        </div>

        <div className="flex items-center justify-between border-t border-[#EFF2F6] pt-3">
          <span className="text-sm text-[#526075]">Tổng cộng</span>
          <span className="font-mono-num text-xl font-bold text-[#0F172A]">{formatVnd(totalVnd)}</span>
        </div>

        {error && (
          <div className="rounded-lg border border-[#F7C3C3] bg-[#FDEEEE] px-3 py-2 text-xs text-[#9B1C1C]">
            {error}
          </div>
        )}

        <button
          type="button"
          disabled={submitting || (paymentMethod === 'wallet' && Boolean(user) && !walletEnough)}
          onClick={() => void handleCheckout()}
          className="btn-primary w-full py-2.5 text-sm cursor-pointer"
        >
          {submitting
            ? 'Đang tạo đơn...'
            : !user
              ? 'Đăng nhập để thanh toán'
              : paymentMethod === 'wallet'
                ? 'Thanh toán bằng ví'
                : 'Tạo mã QR Nam A Bank'}
        </button>
      </aside>
    </div>
  );
}
