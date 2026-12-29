import { useEffect, useState } from 'react';
import { ArrowLeft, ShieldCheck, Wallet, QrCode, ShoppingCart, Zap, CheckCircle2, Lock } from 'lucide-react';
import { apiRequest, generateIdempotencyKey } from '../lib/api.ts';
import { useAuth } from '../lib/authContext.tsx';
import { useCart } from '../lib/cartContext.tsx';
import { FULFILLMENT_LABELS, formatVnd, formatWarrantySummary } from '../lib/format.ts';
import { Link, useRouter } from '../lib/router.tsx';
import { showToast } from '../lib/toast.ts';

interface ProductDetail {
  id: string;
  categoryName: string;
  slug: string;
  name: string;
  shortDescription: string;
  description: string;
  fulfillmentMode: string;
  priceVnd: number;
  saleStatus: string;
  warrantyType: string;
  warrantyDuration: number;
  warrantyTerms: string;
  customerInputRequired: boolean;
  customerInputLabel: string;
  customerInputPlaceholder: string;
  stockAvailable: number;
}

/** Trang chi tiết sản phẩm kèm hộp thanh toán bám dính, chọn ví hoặc QR và thông tin bảo hành. */
export function ProductDetailPage({ slug }: { slug: string }) {
  const { user, walletBalanceVnd, refreshMe } = useAuth();
  const { addItem } = useCart();
  const { navigate } = useRouter();
  const [product, setProduct] = useState<ProductDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [quantity, setQuantity] = useState(1);
  const [customerInput, setCustomerInput] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'wallet' | 'bank_qr'>('bank_qr');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setLoading(true);
    setError(null);
    void apiRequest<{ product: ProductDetail }>(`/api/catalog/products/${encodeURIComponent(slug)}`)
      .then((res) => setProduct(res.product))
      .catch((err) => setError(err instanceof Error ? err.message : 'Không tìm thấy sản phẩm'))
      .finally(() => setLoading(false));
  }, [slug]);

  if (loading) {
    return <div className="card-surface h-72 animate-pulse bg-zinc-200/40 dark:bg-zinc-900/70" />;
  }
  if (!product) {
    return (
      <div className="card-surface mx-auto max-w-lg space-y-3 p-8 text-center">
        <p className="text-sm text-red-600 dark:text-red-400">{error ?? 'Không tìm thấy sản phẩm.'}</p>
        <Link to="/" className="btn-secondary inline-flex items-center gap-1.5 px-4 py-2 text-sm">
          <ArrowLeft className="h-4 w-4" /> Quay lại danh mục
        </Link>
      </div>
    );
  }

  const totalVnd = product.priceVnd * quantity;
  const walletEnough = walletBalanceVnd >= totalVnd;
  const isAvailable = product.saleStatus === 'active';

  const handleCheckout = async () => {
    if (!user) {
      navigate('/auth');
      return;
    }
    if (product.customerInputRequired && !customerInput.trim()) {
      setError(`Vui lòng nhập ${product.customerInputLabel || 'thông tin tài khoản'}.`);
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiRequest<{
        order: { id: string; paymentIntent: { id: string } | null };
      }>('/api/orders', {
        method: 'POST',
        body: JSON.stringify({
          items: [
            {
              productId: product.id,
              quantity,
              customerInputValue: customerInput.trim() || undefined,
            },
          ],
          paymentMethod,
          idempotencyKey: generateIdempotencyKey('ord'),
        }),
      });
      await refreshMe();
      if (paymentMethod === 'bank_qr' && res.order.paymentIntent?.id) {
        navigate(`/pay/${res.order.paymentIntent.id}`);
      } else {
        navigate(`/orders/${res.order.id}`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Tạo đơn hàng thất bại');
    } finally {
      setSubmitting(false);
    }
  };

  const handleMobilePrimaryAction = () => {
    if (!user) {
      navigate('/auth');
      return;
    }
    if (product.customerInputRequired && !customerInput.trim()) {
      const box = document.getElementById('checkout-box');
      box?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      const input = document.getElementById('customer-input-field');
      input?.focus();
      setError(`Vui lòng nhập ${product.customerInputLabel || 'thông tin tài khoản'}.`);
      return;
    }
    void handleCheckout();
  };

  const handleAddToCart = () => {
    addItem({
      productId: product.id,
      slug: product.slug,
      name: product.name,
      priceVnd: product.priceVnd,
      quantity,
      customerInputRequired: product.customerInputRequired,
      customerInputLabel: product.customerInputLabel,
      customerInputPlaceholder: product.customerInputPlaceholder,
      customerInputValue: customerInput.trim(),
    });
    showToast(`Đã thêm ${quantity} × "${product.name}" vào giỏ hàng.`);
  };

  return (
    <div className="space-y-4 pb-24 sm:space-y-5 lg:pb-0">
      <div className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
        <Link to="/" className="inline-flex items-center gap-1 hover:text-zinc-900 dark:hover:text-zinc-100">
          <ArrowLeft className="h-3.5 w-3.5" />
          Sản phẩm
        </Link>
        <span>/</span>
        <span>{product.categoryName}</span>
      </div>

      <div className="grid grid-cols-1 gap-5 sm:gap-6 lg:grid-cols-3">
        <div className="space-y-4 sm:space-y-5 lg:col-span-2">
          <div className="card-surface space-y-5 p-4 sm:p-7">
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="rounded-full bg-zinc-100 px-2.5 py-0.5 font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                  {product.categoryName}
                </span>
                <span className="rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-0.5 font-semibold text-emerald-700 dark:border-emerald-400/25 dark:bg-emerald-400/15 dark:text-emerald-300">
                  {FULFILLMENT_LABELS[product.fulfillmentMode] ?? product.fulfillmentMode}
                </span>
                {(product.fulfillmentMode === 'stock' || product.fulfillmentMode === 'stock_then_supplier') && (
                  <span className="text-zinc-500 dark:text-zinc-400">
                    Kho sẵn:{' '}
                    <strong className="font-price text-zinc-900 dark:text-zinc-100">
                      {product.stockAvailable}
                    </strong>
                  </span>
                )}
              </div>
              <h1 className="text-xl font-bold tracking-tight text-zinc-950 sm:text-3xl dark:text-zinc-50">
                {product.name}
              </h1>
              <p className="text-sm text-zinc-600 sm:text-base dark:text-zinc-300">{product.shortDescription}</p>
            </div>

            <div className="flex items-center justify-between gap-3 rounded-2xl border border-zinc-200/80 bg-zinc-50 px-4 py-3 lg:hidden dark:border-zinc-800 dark:bg-zinc-950/60">
              <div>
                <div className="text-[11px] text-zinc-500 dark:text-zinc-400">Giá bán</div>
                <div className="font-price text-2xl font-bold tracking-tight text-zinc-950 dark:text-zinc-50">
                  {formatVnd(product.priceVnd)}
                </div>
              </div>
              <a
                href="#checkout-box"
                className="inline-flex min-h-[40px] items-center rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-3 text-xs font-semibold text-cyan-700 dark:border-cyan-400/30 dark:bg-cyan-400/10 dark:text-cyan-300"
              >
                Chọn thanh toán ↓
              </a>
            </div>

            <div className="space-y-2 border-t border-zinc-200/80 pt-5 dark:border-zinc-800/80">
              <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-100">Mô tả chi tiết</h2>
              <p className="whitespace-pre-line text-sm leading-relaxed text-zinc-700 dark:text-zinc-300">
                {product.description || product.shortDescription}
              </p>
            </div>

            <div className="space-y-1.5 rounded-2xl border border-cyan-500/25 bg-cyan-500/5 p-4 dark:border-cyan-400/25 dark:bg-cyan-400/10">
              <div className="flex items-center gap-2 text-sm font-semibold text-cyan-700 dark:text-cyan-300">
                <ShieldCheck className="h-4.5 w-4.5" />
                {formatWarrantySummary(product.warrantyType, product.warrantyDuration)}
              </div>
              <p className="text-sm leading-relaxed text-zinc-700 dark:text-zinc-300">
                {product.warrantyTerms || 'Thời hạn bảo hành được chụp và lưu cố định vào đơn hàng ngay khi mua.'}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {[
              { icon: Zap, title: '1. Thanh toán', desc: 'Ví nội bộ hoặc quét VietQR khớp tự động.' },
              { icon: Lock, title: '2. Mã hóa & giao', desc: 'Tài khoản/key lưu AES-256-GCM trong đơn hàng.' },
              { icon: CheckCircle2, title: '3. Bảo hành 1-1', desc: 'Báo lỗi theo từng món kèm ảnh qua ticket.' },
            ].map(({ icon: Icon, title, desc }) => (
              <div key={title} className="card-surface space-y-1.5 p-4">
                <Icon className="h-4 w-4 text-cyan-600 dark:text-cyan-400" />
                <div className="text-sm font-semibold text-zinc-950 dark:text-zinc-100">{title}</div>
                <p className="text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">{desc}</p>
              </div>
            ))}
          </div>
        </div>

        <aside id="checkout-box" className="card-surface h-fit scroll-mt-20 space-y-5 p-4 sm:p-6 lg:sticky lg:top-24">
          <div className="border-b border-zinc-200/80 pb-4 dark:border-zinc-800/80">
            <div className="text-xs text-zinc-500 dark:text-zinc-400">Đơn giá</div>
            <div className="font-price text-3xl font-bold tracking-tight text-zinc-950 dark:text-zinc-50">
              {formatVnd(product.priceVnd)}
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-sm font-medium text-zinc-900 dark:text-zinc-100">Số lượng</label>
            <div className="flex items-center gap-2">
              <button
                type="button"
                className="btn-secondary h-11 w-11 cursor-pointer text-base"
                onClick={() => setQuantity((q) => Math.max(1, q - 1))}
              >
                −
              </button>
              <input
                type="number"
                min={1}
                max={50}
                value={quantity}
                onChange={(e) => setQuantity(Math.min(50, Math.max(1, Number(e.target.value) || 1)))}
                className="input-field font-price h-11 w-20 text-center"
              />
              <button
                type="button"
                className="btn-secondary h-11 w-11 cursor-pointer text-base"
                onClick={() => setQuantity((q) => Math.min(50, q + 1))}
              >
                +
              </button>
            </div>
          </div>

          {product.customerInputRequired && (
            <div className="space-y-1.5">
              <label
                htmlFor="customer-input-field"
                className="block text-sm font-medium text-zinc-900 dark:text-zinc-100"
              >
                {product.customerInputLabel || 'Thông tin tài khoản'}{' '}
                <span className="text-red-500">*</span>
              </label>
              <input
                id="customer-input-field"
                type="text"
                value={customerInput}
                onChange={(e) => setCustomerInput(e.target.value)}
                placeholder={product.customerInputPlaceholder}
                className="input-field h-11"
              />
            </div>
          )}

          <div className="space-y-2">
            <div className="text-sm font-medium text-zinc-900 dark:text-zinc-100">Phương thức thanh toán</div>
            <button
              type="button"
              onClick={() => setPaymentMethod('bank_qr')}
              className={`flex min-h-[56px] w-full cursor-pointer items-center gap-3 rounded-xl border p-3 text-left text-sm transition-colors ${
                paymentMethod === 'bank_qr'
                  ? 'border-cyan-500 bg-cyan-500/10 dark:border-cyan-400 dark:bg-cyan-400/10'
                  : 'border-zinc-200 bg-white hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-950/50 dark:hover:bg-zinc-800/70'
              }`}
            >
              <QrCode className="h-5 w-5 shrink-0 text-cyan-600 dark:text-cyan-400" />
              <div>
                <div className="font-semibold text-zinc-950 dark:text-zinc-100">Chuyển khoản VietQR</div>
                <div className="text-xs text-zinc-500 dark:text-zinc-400">Khớp tự động qua số tiền riêng</div>
              </div>
            </button>
            <button
              type="button"
              onClick={() => setPaymentMethod('wallet')}
              className={`flex min-h-[56px] w-full cursor-pointer items-center gap-3 rounded-xl border p-3 text-left text-sm transition-colors ${
                paymentMethod === 'wallet'
                  ? 'border-cyan-500 bg-cyan-500/10 dark:border-cyan-400 dark:bg-cyan-400/10'
                  : 'border-zinc-200 bg-white hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-950/50 dark:hover:bg-zinc-800/70'
              }`}
            >
              <Wallet className="h-5 w-5 shrink-0 text-cyan-600 dark:text-cyan-400" />
              <div>
                <div className="font-semibold text-zinc-950 dark:text-zinc-100">Số dư ví</div>
                <div className="text-xs text-zinc-500 dark:text-zinc-400">
                  Hiện có: <span className="font-price">{formatVnd(walletBalanceVnd)}</span>
                  {!walletEnough && user ? ' (chưa đủ)' : ''}
                </div>
              </div>
            </button>
          </div>

          <div className="flex items-center justify-between border-t border-zinc-200/80 pt-3.5 text-sm dark:border-zinc-800/80">
            <span className="text-zinc-500 dark:text-zinc-400">Tổng thanh toán</span>
            <span className="font-price text-xl font-bold text-zinc-950 dark:text-zinc-50">
              {formatVnd(totalVnd)}
            </span>
          </div>

          {error && (
            <div className="rounded-xl border border-red-500/25 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          <div className="space-y-2">
            <button
              type="button"
              disabled={!isAvailable || submitting || (paymentMethod === 'wallet' && Boolean(user) && !walletEnough)}
              onClick={handleCheckout}
              className="btn-primary min-h-[44px] w-full cursor-pointer py-2.5 text-sm"
            >
              {!isAvailable
                ? 'Sản phẩm đang tạm ngừng'
                : submitting
                  ? 'Đang tạo đơn...'
                  : !user
                    ? 'Đăng nhập để mua hàng'
                    : paymentMethod === 'wallet'
                      ? 'Thanh toán bằng ví'
                      : 'Tạo mã QR thanh toán'}
            </button>

            {isAvailable && (
              <button
                type="button"
                onClick={handleAddToCart}
                className="btn-secondary flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-1.5 py-2.5 text-sm"
              >
                <ShoppingCart className="h-4 w-4" />
                Thêm vào giỏ hàng
              </button>
            )}
          </div>

          <p className="text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">
            Lưu ý: Khi hết nguồn hoặc có sự cố giao dịch, hệ thống sẽ mở ticket để admin xử lý trực tiếp, không tự động hoàn tiền.
          </p>
        </aside>
      </div>

      <div className="fixed inset-x-0 bottom-[calc(57px+env(safe-area-inset-bottom))] z-20 border-t border-zinc-200/90 bg-white/95 px-3.5 py-2.5 backdrop-blur-xl lg:hidden dark:border-zinc-800/90 dark:bg-zinc-950/95">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[11px] text-zinc-500 dark:text-zinc-400">Tổng cộng</div>
            <div className="font-price truncate text-lg font-bold text-zinc-950 dark:text-zinc-50">
              {formatVnd(totalVnd)}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {isAvailable && (
              <button
                type="button"
                onClick={handleAddToCart}
                aria-label="Thêm vào giỏ hàng"
                className="btn-secondary flex h-11 w-11 cursor-pointer items-center justify-center"
              >
                <ShoppingCart className="h-4.5 w-4.5" />
              </button>
            )}
            <button
              type="button"
              disabled={!isAvailable || submitting || (paymentMethod === 'wallet' && Boolean(user) && !walletEnough)}
              onClick={handleMobilePrimaryAction}
              className="btn-primary h-11 cursor-pointer whitespace-nowrap px-4 text-sm"
            >
              {!isAvailable
                ? 'Tạm ngừng'
                : submitting
                  ? 'Đang tạo...'
                  : !user
                    ? 'Đăng nhập'
                    : paymentMethod === 'wallet'
                      ? 'Thanh toán ví'
                      : 'Mua ngay · QR'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
