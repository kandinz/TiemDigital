import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, CheckCircle2, ShieldCheck, XCircle, Zap } from 'lucide-react';
import {
  CheckoutActionFooter,
  CheckoutPanel,
  type ProductVariant,
} from '../components/CheckoutPanel.tsx';
import { LinkedText } from '../components/LinkedText.tsx';
import { Modal } from '../components/Modal.tsx';
import { apiRequest, createRequestKey } from '../lib/api.ts';
import { useAuth } from '../lib/authContext.tsx';
import {
  buildWalletTopupPath,
  computeRecommendedTopupVnd,
  computeWalletShortageVnd,
  getDefaultPaymentMethod,
} from '../lib/checkoutUtils.ts';
import { FULFILLMENT_LABELS, formatVnd, formatWarrantySummary, isSvgLogoUrl } from '../lib/format.ts';
import { rememberReturnPath, rememberTopupReturnPath } from '../lib/returnPath.ts';
import { buildCategoryPath, Link, useRouter } from '../lib/router.tsx';

interface ProductDetail {
  id: string;
  categorySlug?: string;
  categoryName: string;
  slug: string;
  name: string;
  description: string;
  logoUrl?: string;
  fulfillmentMode: string;
  priceVnd: number;
  saleStatus: string;
  warrantyType: string;
  warrantyDuration: number;
  warrantyTerms: string;
  customerInputRequired: boolean;
  customerInputLabel: string;
  customerInputPlaceholder: string;
  inStock: boolean;
  variants?: ProductVariant[];
}

function getFulfillmentHint(mode: string): string {
  if (mode === 'stock') return 'Nhận ngay sau thanh toán';
  if (mode === 'supplier' || mode === 'stock_then_supplier') return 'Hệ thống xuất tự động';
  if (mode === 'manual') return 'Admin giao qua đơn/ticket';
  return 'Theo quy trình đơn hàng';
}

/** Trang chi tiết sản phẩm tối ưu mobile với chọn gói sớm, thanh mua hàng cố định duy nhất và bottom-sheet xác nhận. */
export function ProductDetailPage({ slug }: { slug: string }) {
  const { user, walletBalanceVnd, loading: authLoading, refreshMe } = useAuth();
  const { navigate, path } = useRouter();
  const [product, setProduct] = useState<ProductDetail | null>(null);
  const [selectedVariantId, setSelectedVariantId] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [quantity, setQuantity] = useState(1);
  const [customerInput, setCustomerInput] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'wallet' | 'bank_qr'>('bank_qr');
  const [submitting, setSubmitting] = useState(false);
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const paymentMethodTouchedRef = useRef(false);
  const sidebarCustomerInputRef = useRef<HTMLInputElement | null>(null);
  const sheetCustomerInputRef = useRef<HTMLInputElement | null>(null);
  // Khách có thể bấm lại khi mất mạng dù đơn đã tạo xong, nên khóa chỉ đổi khi nội dung đơn đổi hoặc khi mở lại trang.
  const [requestKey] = useState(() => createRequestKey('ord'));

  useEffect(() => {
    setLoading(true);
    setError(null);
    setQuantity(1);
    setCustomerInput('');
    setMobileSheetOpen(false);
    paymentMethodTouchedRef.current = false;
    void apiRequest<{ product: ProductDetail }>(`/api/catalog/products/${encodeURIComponent(slug)}`)
      .then((res) => {
        setProduct(res.product);
        const variants = res.product.variants ?? [];
        const defaultVariant = variants.find((v) => v.isDefault) ?? variants[0] ?? null;
        setSelectedVariantId(defaultVariant?.id ?? '');
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Không tìm thấy sản phẩm'))
      .finally(() => setLoading(false));
  }, [slug]);

  const variants = product?.variants ?? [];
  const selectedVariant =
    variants.find((v) => v.id === selectedVariantId) ??
    variants.find((v) => v.isDefault) ??
    variants[0] ??
    null;
  const unitPriceVnd = selectedVariant ? selectedVariant.priceVnd : (product?.priceVnd ?? 0);
  const totalVnd = unitPriceVnd * quantity;

  useEffect(() => {
    if (!authLoading && !paymentMethodTouchedRef.current) {
      setPaymentMethod(
        getDefaultPaymentMethod({
          isLoggedIn: Boolean(user),
          walletBalanceVnd,
          totalVnd,
        }),
      );
    }
  }, [authLoading, user, walletBalanceVnd, totalVnd]);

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

  const walletEnough = walletBalanceVnd >= totalVnd;
  const shortageVnd = computeWalletShortageVnd(walletBalanceVnd, totalVnd);
  const recommendedTopupVnd = computeRecommendedTopupVnd(shortageVnd, 10_000, 5_000_000);
  const isActive = product.saleStatus === 'active';
  const canPurchase = isActive && product.inStock;
  const activeWarrantyType = selectedVariant ? selectedVariant.warrantyType : product.warrantyType;
  const activeWarrantyDuration = selectedVariant
    ? selectedVariant.warrantyDuration
    : product.warrantyDuration;
  const activeWarrantyTerms =
    (selectedVariant?.warrantyTerms ?? '').trim() || (product.warrantyTerms ?? '').trim();

  const handleGoToLogin = () => {
    rememberReturnPath(path);
    setMobileSheetOpen(false);
    navigate('/auth');
  };

  const handleGoToTopup = (amountVnd: number) => {
    rememberTopupReturnPath(path);
    setMobileSheetOpen(false);
    navigate(buildWalletTopupPath(amountVnd, path));
  };

  const handleSelectVariant = (variantId: string) => {
    setSelectedVariantId(variantId);
    setError(null);
  };

  const handleQuantityChange = (nextQuantity: number) => {
    setQuantity(nextQuantity);
    setError(null);
  };

  const handleCustomerInputChange = (value: string) => {
    setCustomerInput(value);
    setError(null);
  };

  const handlePaymentMethodChange = (method: 'wallet' | 'bank_qr') => {
    paymentMethodTouchedRef.current = true;
    setPaymentMethod(method);
    setError(null);
  };

  const handleCheckout = async () => {
    if (!canPurchase || submitting) return;
    if (!user) {
      handleGoToLogin();
      return;
    }
    if (product.customerInputRequired && !customerInput.trim()) {
      setError(`Vui lòng nhập ${product.customerInputLabel || 'thông tin tài khoản'}.`);
      const targetInput = mobileSheetOpen
        ? sheetCustomerInputRef.current
        : sidebarCustomerInputRef.current;
      targetInput?.focus();
      return;
    }
    setSubmitting(true);
    setError(null);
    const order = {
      items: [
        {
          productId: product.id,
          ...(selectedVariant ? { variantId: selectedVariant.id } : {}),
          quantity,
          customerInputValue: customerInput.trim() || undefined,
        },
      ],
      paymentMethod,
    };
    try {
      const res = await apiRequest<{
        order: { id: string; paymentIntent: { id: string } | null };
      }>('/api/orders', {
        method: 'POST',
        body: JSON.stringify({ ...order, idempotencyKey: requestKey.keyFor(order) }),
      });
      setMobileSheetOpen(false);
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

  const handleMobileBarAction = () => {
    if (!canPurchase) return;
    if (!user) {
      handleGoToLogin();
      return;
    }
    setError(null);
    setMobileSheetOpen(true);
  };

  const sharedCheckoutProps = {
    product,
    variants,
    selectedVariant,
    unitPriceVnd,
    quantity,
    customerInput,
    paymentMethod,
    walletBalanceVnd,
    isLoggedIn: Boolean(user),
    canPurchase,
    isActive,
    inStock: product.inStock,
    submitting,
    error,
    onSelectVariant: handleSelectVariant,
    onQuantityChange: handleQuantityChange,
    onCustomerInputChange: handleCustomerInputChange,
    onPaymentMethodChange: handlePaymentMethodChange,
    onCheckout: () => void handleCheckout(),
    onGoToLogin: handleGoToLogin,
    onGoToTopup: handleGoToTopup,
  };

  return (
    <div className="min-w-0 space-y-4 sm:space-y-5">
      <div className="flex min-w-0 items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
        <Link to="/" className="inline-flex shrink-0 items-center gap-1 hover:text-zinc-900 dark:hover:text-zinc-100">
          <ArrowLeft className="h-3.5 w-3.5" />
          Sản phẩm
        </Link>
        <span className="shrink-0">/</span>
        {product.categorySlug ? (
          <Link
            to={buildCategoryPath(product.categorySlug)}
            className="min-w-0 truncate hover:text-zinc-900 dark:hover:text-zinc-100"
          >
            {product.categoryName}
          </Link>
        ) : (
          <span className="min-w-0 truncate">{product.categoryName}</span>
        )}
      </div>

      <div className="grid grid-cols-1 gap-5 sm:gap-6 lg:grid-cols-3">
        <div className="min-w-0 lg:col-span-2">
          <div className="card-surface min-w-0 space-y-5 overflow-hidden p-4 sm:p-7">
            <div className="min-w-0 space-y-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="rounded-full bg-zinc-100 px-2.5 py-0.5 font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                  {product.categoryName}
                </span>
                <span className="rounded-full border border-cyan-500/25 bg-cyan-500/10 px-2.5 py-0.5 font-semibold text-cyan-700 dark:border-cyan-400/25 dark:bg-cyan-400/15 dark:text-cyan-300">
                  {FULFILLMENT_LABELS[product.fulfillmentMode] ?? product.fulfillmentMode}
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-semibold ${
                    product.inStock
                      ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/25 dark:bg-emerald-400/15 dark:text-emerald-300'
                      : 'border-rose-500/25 bg-rose-500/10 text-rose-700 dark:border-rose-400/25 dark:bg-rose-400/15 dark:text-rose-300'
                  }`}
                >
                  {product.inStock ? (
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  ) : (
                    <XCircle className="h-3.5 w-3.5" />
                  )}
                  {product.inStock ? 'Còn hàng' : 'Hết hàng'}
                </span>
              </div>

              <div className="flex min-w-0 items-center gap-3.5">
                {product.logoUrl && (
                  <img
                    src={product.logoUrl}
                    alt={product.name}
                    className={`h-14 w-14 shrink-0 rounded-2xl border border-zinc-200/80 bg-white sm:h-16 sm:w-16 dark:border-zinc-800 dark:bg-zinc-900 ${
                      isSvgLogoUrl(product.logoUrl) ? 'object-contain p-1.5' : 'object-cover'
                    }`}
                  />
                )}
                <h1 className="min-w-0 flex-1 break-words [overflow-wrap:anywhere] text-xl font-bold tracking-tight text-zinc-950 sm:text-3xl dark:text-zinc-50">
                  {product.name}
                </h1>
              </div>

              <div className="flex flex-wrap items-baseline justify-between gap-2 pt-1 lg:hidden">
                <div className="font-price text-2xl font-bold tracking-tight text-zinc-950 sm:text-3xl dark:text-zinc-50">
                  {formatVnd(unitPriceVnd)}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {selectedVariant && (
                    <span className="max-w-full break-words [overflow-wrap:anywhere] rounded-full bg-zinc-100 px-2.5 py-0.5 text-xs font-medium text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200">
                      {selectedVariant.name}
                    </span>
                  )}
                  <span className="inline-flex items-center gap-1 rounded-full border border-cyan-500/25 bg-cyan-500/10 px-2.5 py-0.5 text-xs font-medium text-cyan-700 dark:border-cyan-400/25 dark:bg-cyan-400/15 dark:text-cyan-300">
                    <ShieldCheck className="h-3.5 w-3.5" />
                    {formatWarrantySummary(activeWarrantyType, activeWarrantyDuration)}
                  </span>
                </div>
              </div>
            </div>

            {variants.length > 0 && (
              <div className="space-y-2 border-t border-zinc-200/80 pt-4 lg:hidden dark:border-zinc-800/80">
                <div className="text-sm font-semibold text-zinc-950 dark:text-zinc-100">
                  Chọn gói / Biến thể
                </div>
                <div className="space-y-2">
                  {variants.map((variant) => {
                    const active = selectedVariant?.id === variant.id;
                    return (
                      <button
                        key={variant.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => handleSelectVariant(variant.id)}
                        className={`flex min-h-[54px] w-full cursor-pointer items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-colors ${
                          active
                            ? 'border-cyan-500 bg-cyan-500/10 ring-1 ring-cyan-500/25 dark:border-cyan-400 dark:bg-cyan-400/12 dark:ring-cyan-400/25'
                            : 'border-zinc-200 bg-white hover:border-zinc-300 dark:border-zinc-800 dark:bg-zinc-950/50'
                        }`}
                      >
                        <div className="flex min-w-0 items-start gap-2.5">
                          <CheckCircle2
                            className={`mt-0.5 h-4 w-4 shrink-0 ${
                              active ? 'text-cyan-600 dark:text-cyan-400' : 'text-zinc-300 dark:text-zinc-700'
                            }`}
                          />
                          <div className="min-w-0">
                            <div className="break-words [overflow-wrap:anywhere] text-sm font-semibold text-zinc-950 dark:text-zinc-100">
                              {variant.name}
                            </div>
                            {variant.warrantyType !== 'none' && (
                              <div className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-zinc-500 dark:text-zinc-400">
                                <ShieldCheck className="h-3 w-3 text-cyan-600 dark:text-cyan-400" />
                                {formatWarrantySummary(variant.warrantyType, variant.warrantyDuration)}
                              </div>
                            )}
                          </div>
                        </div>
                        <span className="font-price shrink-0 text-sm font-bold text-zinc-950 dark:text-zinc-50">
                          {formatVnd(variant.priceVnd)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2.5 border-t border-zinc-200/80 pt-4 dark:border-zinc-800/80">
              <div className="min-w-0 rounded-xl border border-zinc-200/80 bg-zinc-50/80 p-3 dark:border-zinc-800 dark:bg-zinc-950/50">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                  <Zap className="h-3.5 w-3.5 shrink-0 text-cyan-600 dark:text-cyan-400" />
                  <span>{FULFILLMENT_LABELS[product.fulfillmentMode] ?? product.fulfillmentMode}</span>
                </div>
                <p className="mt-1 text-[11px] leading-snug text-zinc-500 dark:text-zinc-400">
                  {getFulfillmentHint(product.fulfillmentMode)}
                </p>
              </div>
              <div className="min-w-0 rounded-xl border border-zinc-200/80 bg-zinc-50/80 p-3 dark:border-zinc-800 dark:bg-zinc-950/50">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <span>Bảo hành</span>
                </div>
                <p className="mt-1 text-[11px] leading-snug text-zinc-500 dark:text-zinc-400">
                  {formatWarrantySummary(activeWarrantyType, activeWarrantyDuration)}
                </p>
              </div>
            </div>

            {activeWarrantyTerms && (
              <div className="min-w-0 space-y-1.5 rounded-xl border border-zinc-200/80 bg-zinc-50/70 p-3.5 dark:border-zinc-800 dark:bg-zinc-950/40">
                <h2 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                  Điều khoản bảo hành
                </h2>
                <LinkedText
                  text={activeWarrantyTerms}
                  className="text-xs leading-relaxed text-zinc-600 dark:text-zinc-300"
                />
              </div>
            )}

            {(product.description ?? '').trim() && (
              <div className="min-w-0 space-y-2 border-t border-zinc-200/80 pt-5 dark:border-zinc-800/80">
                <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-100">
                  Mô tả chi tiết
                </h2>
                <LinkedText
                  text={product.description}
                  className="text-sm leading-relaxed text-zinc-700 dark:text-zinc-300"
                />
              </div>
            )}
          </div>
        </div>

        <aside className="card-surface hidden h-fit min-w-0 p-6 lg:sticky lg:top-24 lg:block">
          <CheckoutPanel
            {...sharedCheckoutProps}
            customerInputRef={sidebarCustomerInputRef}
            mode="sidebar"
          />
        </aside>
      </div>

      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-zinc-200/90 bg-white/95 px-3.5 pt-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] backdrop-blur-xl lg:hidden dark:border-zinc-800/90 dark:bg-zinc-950/95">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="truncate text-[11px] text-zinc-500 dark:text-zinc-400">
              {selectedVariant ? selectedVariant.name : 'Tổng cộng'}
              {quantity > 1 ? ` × ${quantity}` : ''}
            </div>
            <div className="font-price truncate text-xl font-bold leading-tight text-zinc-950 dark:text-zinc-50">
              {formatVnd(totalVnd)}
            </div>
          </div>
          <button
            type="button"
            disabled={!canPurchase}
            onClick={handleMobileBarAction}
            className="btn-primary min-h-[46px] min-w-[144px] shrink-0 cursor-pointer whitespace-nowrap px-5 text-sm"
          >
            {!isActive
              ? 'Tạm ngừng'
              : !product.inStock
                ? 'Tạm hết hàng'
                : !user
                  ? 'Đăng nhập mua'
                  : 'Mua ngay'}
          </button>
        </div>
      </div>

      {mobileSheetOpen && (
        <Modal
          title="Xác nhận đơn hàng"
          onClose={() => {
            if (!submitting) setMobileSheetOpen(false);
          }}
          dismissOnBackdrop={!submitting}
          footer={
            <CheckoutActionFooter
              totalVnd={totalVnd}
              canPurchase={canPurchase}
              isActive={isActive}
              inStock={product.inStock}
              isLoggedIn={Boolean(user)}
              paymentMethod={paymentMethod}
              walletEnough={walletEnough}
              recommendedTopupVnd={recommendedTopupVnd}
              submitting={submitting}
              onCheckout={() => void handleCheckout()}
              onGoToLogin={handleGoToLogin}
              onGoToTopup={handleGoToTopup}
              onSwitchToBankQr={() => handlePaymentMethodChange('bank_qr')}
            />
          }
        >
          <CheckoutPanel
            {...sharedCheckoutProps}
            customerInputRef={sheetCustomerInputRef}
            mode="sheet"
          />
        </Modal>
      )}
    </div>
  );
}
