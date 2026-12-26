import { useEffect, useState } from 'react';
import { ArrowLeft, ShieldCheck, Wallet, QrCode, ShoppingCart } from 'lucide-react';
import { apiRequest, generateIdempotencyKey } from '../lib/api.ts';
import { useAuth } from '../lib/authContext.tsx';
import { useCart } from '../lib/cartContext.tsx';
import { FULFILLMENT_LABELS, formatVnd, formatWarrantySummary } from '../lib/format.ts';
import { Link, useRouter } from '../lib/router.tsx';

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

export function ProductDetailPage({ slug }: { slug: string }) {
  const { user, walletBalanceVnd, refreshMe } = useAuth();
  const { addItem } = useCart();
  const { navigate } = useRouter();
  const [product, setProduct] = useState<ProductDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [addedMsg, setAddedMsg] = useState(false);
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
    return <div className="card-surface h-64 animate-pulse" />;
  }
  if (!product) {
    return (
      <div className="card-surface p-8 text-center space-y-3">
        <p className="text-sm text-[#9B1C1C]">{error ?? 'Không tìm thấy sản phẩm.'}</p>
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

  return (
    <div className="space-y-5">
      <Link to="/" className="inline-flex items-center gap-1.5 text-sm text-[#526075] hover:text-[#0F172A]">
        <ArrowLeft className="h-4 w-4" />
        Quay lại danh mục
      </Link>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="card-surface p-6 lg:col-span-2 space-y-5">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="rounded-full bg-[#EFF2F6] px-2.5 py-0.5 font-medium text-[#526075]">
                {product.categoryName}
              </span>
              <span className="rounded-full bg-[#EAF5F1] px-2.5 py-0.5 font-medium text-[#0B6E4F] border border-[#B6DFD1]">
                {FULFILLMENT_LABELS[product.fulfillmentMode] ?? product.fulfillmentMode}
              </span>
              {(product.fulfillmentMode === 'stock' || product.fulfillmentMode === 'stock_then_supplier') && (
                <span className="text-[#526075]">Kho sẵn: <strong className="font-mono-num">{product.stockAvailable}</strong></span>
              )}
            </div>
            <h1 className="text-2xl font-bold text-[#0F172A]">{product.name}</h1>
            <p className="text-sm text-[#526075]">{product.shortDescription}</p>
          </div>

          <div className="border-t border-[#EFF2F6] pt-4 space-y-2">
            <h2 className="text-sm font-semibold text-[#0F172A]">Mô tả chi tiết</h2>
            <p className="whitespace-pre-line text-sm leading-relaxed text-[#334155]">
              {product.description || product.shortDescription}
            </p>
          </div>

          <div className="rounded-xl border border-[#B6DFD1] bg-[#EAF5F1]/60 p-4 space-y-1.5">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#0B6E4F]">
              <ShieldCheck className="h-4 w-4" />
              {formatWarrantySummary(product.warrantyType, product.warrantyDuration)}
            </div>
            <p className="text-sm text-[#1E3A2F]">
              {product.warrantyTerms || 'Thời hạn bảo hành được chụp và lưu cố định vào đơn hàng ngay khi mua.'}
            </p>
          </div>
        </div>

        <aside className="card-surface p-6 space-y-5 h-fit">
          <div>
            <div className="text-xs text-[#526075]">Đơn giá</div>
            <div className="font-mono-num text-2xl font-bold text-[#0F172A]">{formatVnd(product.priceVnd)}</div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-sm font-medium text-[#0F172A]">Số lượng</label>
            <div className="flex items-center gap-2">
              <button
                type="button"
                className="btn-secondary h-9 w-9 cursor-pointer"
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
                className="input-field w-20 text-center font-mono-num"
              />
              <button
                type="button"
                className="btn-secondary h-9 w-9 cursor-pointer"
                onClick={() => setQuantity((q) => Math.min(50, q + 1))}
              >
                +
              </button>
            </div>
          </div>

          {product.customerInputRequired && (
            <div className="space-y-1.5">
              <label className="block text-sm font-medium text-[#0F172A]">
                {product.customerInputLabel || 'Thông tin tài khoản'} <span className="text-[#C81E1E]">*</span>
              </label>
              <input
                type="text"
                value={customerInput}
                onChange={(e) => setCustomerInput(e.target.value)}
                placeholder={product.customerInputPlaceholder}
                className="input-field"
              />
            </div>
          )}

          <div className="space-y-2">
            <div className="text-sm font-medium text-[#0F172A]">Phương thức thanh toán</div>
            <button
              type="button"
              onClick={() => setPaymentMethod('bank_qr')}
              className={`flex w-full items-center gap-3 rounded-lg border p-3 text-left text-sm cursor-pointer transition-colors ${
                paymentMethod === 'bank_qr'
                  ? 'border-[#0B6E4F] bg-[#EAF5F1]/60'
                  : 'border-[#E4E8EF] bg-white hover:bg-[#F7F8FA]'
              }`}
            >
              <QrCode className="h-5 w-5 text-[#0B6E4F]" />
              <div>
                <div className="font-semibold text-[#0F172A]">Chuyển khoản QR Nam A Bank</div>
                <div className="text-xs text-[#526075]">Khớp tự động qua số tiền lẻ</div>
              </div>
            </button>
            <button
              type="button"
              onClick={() => setPaymentMethod('wallet')}
              className={`flex w-full items-center gap-3 rounded-lg border p-3 text-left text-sm cursor-pointer transition-colors ${
                paymentMethod === 'wallet'
                  ? 'border-[#0B6E4F] bg-[#EAF5F1]/60'
                  : 'border-[#E4E8EF] bg-white hover:bg-[#F7F8FA]'
              }`}
            >
              <Wallet className="h-5 w-5 text-[#0B6E4F]" />
              <div>
                <div className="font-semibold text-[#0F172A]">Số dư ví</div>
                <div className="text-xs text-[#526075]">
                  Hiện có: <span className="font-mono-num">{formatVnd(walletBalanceVnd)}</span>
                  {!walletEnough && user ? ' (chưa đủ)' : ''}
                </div>
              </div>
            </button>
          </div>

          <div className="flex items-center justify-between border-t border-[#EFF2F6] pt-3 text-sm">
            <span className="text-[#526075]">Tổng thanh toán</span>
            <span className="font-mono-num text-lg font-bold text-[#0F172A]">{formatVnd(totalVnd)}</span>
          </div>

          {error && (
            <div className="rounded-lg border border-[#F7C3C3] bg-[#FDEEEE] px-3 py-2 text-xs text-[#9B1C1C]">
              {error}
            </div>
          )}

          <button
            type="button"
            disabled={!isAvailable || submitting || (paymentMethod === 'wallet' && Boolean(user) && !walletEnough)}
            onClick={handleCheckout}
            className="btn-primary w-full py-2.5 text-sm cursor-pointer"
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
              onClick={() => {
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
                setAddedMsg(true);
                window.setTimeout(() => setAddedMsg(false), 1800);
              }}
              className="btn-secondary flex w-full items-center justify-center gap-1.5 py-2.5 text-sm cursor-pointer"
            >
              <ShoppingCart className="h-4 w-4" />
              {addedMsg ? 'Đã thêm vào giỏ!' : 'Thêm vào giỏ hàng'}
            </button>
          )}

          <p className="text-xs text-[#526075]">
            Lưu ý: Khi hết nguồn hoặc có sự cố giao dịch, hệ thống sẽ tạo ticket để admin xử lý trực tiếp, không tự động hoàn tiền.
          </p>
        </aside>
      </div>
    </div>
  );
}
