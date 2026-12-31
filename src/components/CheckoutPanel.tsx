import { useId, type RefObject } from 'react';
import { CheckCircle2, Loader2, QrCode, ShieldCheck, Wallet } from 'lucide-react';
import {
  computeRecommendedTopupVnd,
  computeWalletShortageVnd,
} from '../lib/checkoutUtils.ts';
import { formatVnd, formatWarrantySummary, isSvgLogoUrl } from '../lib/format.ts';

export interface ProductVariant {
  id: string;
  name: string;
  priceVnd: number;
  warrantyType: string;
  warrantyDuration: number;
  warrantyTerms: string;
  isDefault: boolean;
  sortOrder: number;
}

export interface CheckoutProductInfo {
  name: string;
  logoUrl?: string;
  customerInputRequired: boolean;
  customerInputLabel: string;
  customerInputPlaceholder: string;
}

interface CheckoutActionFooterProps {
  totalVnd: number;
  canPurchase: boolean;
  isActive: boolean;
  inStock: boolean;
  isLoggedIn: boolean;
  paymentMethod: 'wallet' | 'bank_qr';
  walletEnough: boolean;
  recommendedTopupVnd: number;
  submitting: boolean;
  onCheckout: () => void;
  onGoToLogin: () => void;
  onGoToTopup: (amountVnd: number) => void;
  onSwitchToBankQr: () => void;
}

interface CheckoutPanelProps {
  product: CheckoutProductInfo;
  variants: ProductVariant[];
  selectedVariant: ProductVariant | null;
  unitPriceVnd: number;
  quantity: number;
  customerInput: string;
  customerInputRef?: RefObject<HTMLInputElement | null>;
  paymentMethod: 'wallet' | 'bank_qr';
  walletBalanceVnd: number;
  minTopupVnd?: number;
  maxTopupVnd?: number;
  isLoggedIn: boolean;
  canPurchase: boolean;
  isActive: boolean;
  inStock: boolean;
  submitting: boolean;
  error: string | null;
  mode: 'sidebar' | 'sheet';
  onSelectVariant: (variantId: string) => void;
  onQuantityChange: (nextQuantity: number) => void;
  onCustomerInputChange: (value: string) => void;
  onPaymentMethodChange: (method: 'wallet' | 'bank_qr') => void;
  onCheckout: () => void;
  onGoToLogin: () => void;
  onGoToTopup: (amountVnd: number) => void;
}

const DEFAULT_MIN_TOPUP_VND = 10_000;
const DEFAULT_MAX_TOPUP_VND = 5_000_000;

/** Vùng tổng tiền và nút hành động thanh toán dùng chung cho sidebar desktop và footer ghim đáy bottom-sheet. */
export function CheckoutActionFooter({
  totalVnd,
  canPurchase,
  isActive,
  inStock,
  isLoggedIn,
  paymentMethod,
  walletEnough,
  recommendedTopupVnd,
  submitting,
  onCheckout,
  onGoToLogin,
  onGoToTopup,
  onSwitchToBankQr,
}: CheckoutActionFooterProps) {
  const showWalletShortageActions =
    canPurchase && isLoggedIn && paymentMethod === 'wallet' && !walletEnough;

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2 text-sm">
        <span className="text-zinc-500 dark:text-zinc-400">Tổng thanh toán</span>
        <span className="font-price text-xl font-bold text-zinc-950 dark:text-zinc-50">
          {formatVnd(totalVnd)}
        </span>
      </div>

      {showWalletShortageActions ? (
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => onGoToTopup(recommendedTopupVnd)}
            className="btn-primary flex min-h-[46px] w-full cursor-pointer items-center justify-center gap-2 px-4 py-2.5 text-sm"
          >
            <Wallet className="h-4 w-4 shrink-0" />
            <span>Nạp thêm {formatVnd(recommendedTopupVnd)} vào ví</span>
          </button>
          <button
            type="button"
            onClick={onSwitchToBankQr}
            className="btn-secondary flex min-h-[42px] w-full cursor-pointer items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-cyan-700 dark:text-cyan-300"
          >
            <QrCode className="h-3.5 w-3.5 shrink-0" />
            <span>Hoặc thanh toán ngay bằng VietQR</span>
          </button>
        </div>
      ) : (
        <button
          type="button"
          disabled={!canPurchase || submitting}
          onClick={isLoggedIn ? onCheckout : onGoToLogin}
          className="btn-primary flex min-h-[46px] w-full cursor-pointer items-center justify-center gap-2 px-4 py-2.5 text-sm"
        >
          {submitting && <Loader2 className="h-4 w-4 shrink-0 animate-spin" />}
          <span>
            {!isActive
              ? 'Sản phẩm đang tạm ngừng'
              : !inStock
                ? 'Tạm hết hàng'
                : submitting
                  ? 'Đang tạo đơn...'
                  : !isLoggedIn
                    ? 'Đăng nhập để mua hàng'
                    : paymentMethod === 'wallet'
                      ? `Thanh toán bằng ví · ${formatVnd(totalVnd)}`
                      : `Tạo mã VietQR · ${formatVnd(totalVnd)}`}
          </span>
        </button>
      )}
    </div>
  );
}

/** Khối cấu hình đơn hàng và chọn phương thức thanh toán dùng chung cho cả desktop sidebar và mobile sheet. */
export function CheckoutPanel({
  product,
  variants,
  selectedVariant,
  unitPriceVnd,
  quantity,
  customerInput,
  customerInputRef,
  paymentMethod,
  walletBalanceVnd,
  minTopupVnd = DEFAULT_MIN_TOPUP_VND,
  maxTopupVnd = DEFAULT_MAX_TOPUP_VND,
  isLoggedIn,
  canPurchase,
  isActive,
  inStock,
  submitting,
  error,
  mode,
  onSelectVariant,
  onQuantityChange,
  onCustomerInputChange,
  onPaymentMethodChange,
  onCheckout,
  onGoToLogin,
  onGoToTopup,
}: CheckoutPanelProps) {
  const customerInputId = useId();
  const quantityInputId = useId();

  const totalVnd = unitPriceVnd * quantity;
  const walletEnough = walletBalanceVnd >= totalVnd;
  const shortageVnd = computeWalletShortageVnd(walletBalanceVnd, totalVnd);
  const recommendedTopupVnd = computeRecommendedTopupVnd(shortageVnd, minTopupVnd, maxTopupVnd);

  return (
    <div className={mode === 'sidebar' ? 'space-y-5' : 'space-y-4'}>
      {mode === 'sheet' ? (
        <div className="flex items-center gap-3 rounded-2xl border border-zinc-200/80 bg-zinc-50/90 p-3 dark:border-zinc-800 dark:bg-zinc-950/60">
          {product.logoUrl && (
            <img
              src={product.logoUrl}
              alt={product.name}
              className={`h-11 w-11 shrink-0 rounded-xl border border-zinc-200/80 bg-white dark:border-zinc-800 dark:bg-zinc-900 ${
                isSvgLogoUrl(product.logoUrl) ? 'object-contain p-1' : 'object-cover'
              }`}
            />
          )}
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-semibold text-zinc-950 dark:text-zinc-100">
              {product.name}
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-zinc-500 dark:text-zinc-400">
              {selectedVariant && <span className="truncate">{selectedVariant.name}</span>}
              <span className="font-price font-bold text-cyan-700 dark:text-cyan-300">
                {formatVnd(unitPriceVnd)}
              </span>
            </div>
          </div>
        </div>
      ) : (
        <div className="border-b border-zinc-200/80 pb-4 dark:border-zinc-800/80">
          <div className="text-xs text-zinc-500 dark:text-zinc-400">
            {selectedVariant ? `Đơn giá · ${selectedVariant.name}` : 'Đơn giá'}
          </div>
          <div className="font-price text-3xl font-bold tracking-tight text-zinc-950 dark:text-zinc-50">
            {formatVnd(unitPriceVnd)}
          </div>
        </div>
      )}

      {mode === 'sidebar' && variants.length > 0 && (
        <div className="space-y-2">
          <div className="text-sm font-medium text-zinc-900 dark:text-zinc-100">Chọn gói / Biến thể</div>
          <div className="space-y-2">
            {variants.map((variant) => {
              const active = selectedVariant?.id === variant.id;
              return (
                <button
                  key={variant.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onSelectVariant(variant.id)}
                  className={`flex w-full cursor-pointer items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-colors ${
                    active
                      ? 'border-cyan-500 bg-cyan-500/10 ring-1 ring-cyan-500/25 dark:border-cyan-400 dark:bg-cyan-400/12 dark:ring-cyan-400/25'
                      : 'border-zinc-200 bg-white hover:border-zinc-300 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-950/50 dark:hover:border-zinc-700'
                  }`}
                >
                  <div className="flex min-w-0 items-start gap-2">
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

      {mode === 'sheet' && variants.length > 1 && (
        <div className="space-y-1.5">
          <div className="text-xs font-medium text-zinc-600 dark:text-zinc-300">Đổi gói nhanh</div>
          <div className="flex flex-wrap gap-2">
            {variants.map((variant) => {
              const active = selectedVariant?.id === variant.id;
              return (
                <button
                  key={variant.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onSelectVariant(variant.id)}
                  className={`inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors ${
                    active
                      ? 'border-cyan-500 bg-cyan-500/10 text-cyan-800 ring-1 ring-cyan-500/20 dark:border-cyan-400 dark:bg-cyan-400/15 dark:text-cyan-200 dark:ring-cyan-400/25'
                      : 'border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300 dark:border-zinc-800 dark:bg-zinc-950/60 dark:text-zinc-300'
                  }`}
                >
                  <span>{variant.name}</span>
                  <span className="font-price opacity-80">{formatVnd(variant.priceVnd)}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="flex items-center justify-between gap-3">
        <label
          htmlFor={quantityInputId}
          className="text-sm font-medium text-zinc-900 dark:text-zinc-100"
        >
          Số lượng
        </label>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={quantity <= 1}
            aria-label="Giảm số lượng"
            className="btn-secondary flex h-11 w-11 cursor-pointer items-center justify-center text-base"
            onClick={() => onQuantityChange(Math.max(1, quantity - 1))}
          >
            −
          </button>
          <input
            id={quantityInputId}
            type="number"
            inputMode="numeric"
            min={1}
            max={50}
            value={quantity}
            onChange={(e) => onQuantityChange(Math.min(50, Math.max(1, Number(e.target.value) || 1)))}
            className="input-field font-price h-11 w-16 text-center"
          />
          <button
            type="button"
            disabled={quantity >= 50}
            aria-label="Tăng số lượng"
            className="btn-secondary flex h-11 w-11 cursor-pointer items-center justify-center text-base"
            onClick={() => onQuantityChange(Math.min(50, quantity + 1))}
          >
            +
          </button>
        </div>
      </div>

      {product.customerInputRequired && (
        <div className="space-y-1.5">
          <label
            htmlFor={customerInputId}
            className="block text-sm font-medium text-zinc-900 dark:text-zinc-100"
          >
            {product.customerInputLabel || 'Thông tin tài khoản'}{' '}
            <span className="text-red-500">*</span>
          </label>
          <input
            ref={customerInputRef}
            id={customerInputId}
            type="text"
            autoComplete="off"
            value={customerInput}
            onChange={(e) => onCustomerInputChange(e.target.value)}
            placeholder={product.customerInputPlaceholder}
            className="input-field h-11"
          />
        </div>
      )}

      <div className="space-y-2">
        <div className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
          Phương thức thanh toán
        </div>

        <button
          type="button"
          aria-pressed={paymentMethod === 'wallet'}
          onClick={() => onPaymentMethodChange('wallet')}
          className={`flex min-h-[60px] w-full cursor-pointer items-start gap-3 rounded-xl border p-3 text-left text-sm transition-colors ${
            paymentMethod === 'wallet'
              ? 'border-cyan-500 bg-cyan-500/10 ring-1 ring-cyan-500/20 dark:border-cyan-400 dark:bg-cyan-400/10 dark:ring-cyan-400/25'
              : 'border-zinc-200 bg-white hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-950/50 dark:hover:bg-zinc-800/70'
          }`}
        >
          <Wallet className="mt-0.5 h-5 w-5 shrink-0 text-cyan-600 dark:text-cyan-400" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-semibold text-zinc-950 dark:text-zinc-100">Số dư ví</span>
              {isLoggedIn && walletEnough && (
                <span className="rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold leading-none text-emerald-700 dark:border-emerald-400/25 dark:bg-emerald-400/15 dark:text-emerald-300">
                  Giao ngay
                </span>
              )}
              {isLoggedIn && !walletEnough && (
                <span className="font-price rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold leading-none text-amber-700 dark:border-amber-400/30 dark:bg-amber-400/15 dark:text-amber-300">
                  Thiếu {formatVnd(shortageVnd)}
                </span>
              )}
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-zinc-500 dark:text-zinc-400">
              {isLoggedIn ? (
                <>
                  <span>
                    Hiện có: <span className="font-price font-medium">{formatVnd(walletBalanceVnd)}</span>
                  </span>
                  {!walletEnough && (
                    <span
                      role="button"
                      tabIndex={0}
                      onClick={(e) => {
                        e.stopPropagation();
                        onGoToTopup(recommendedTopupVnd);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          e.stopPropagation();
                          onGoToTopup(recommendedTopupVnd);
                        }
                      }}
                      className="cursor-pointer font-semibold text-cyan-600 underline underline-offset-2 hover:text-cyan-700 dark:text-cyan-400"
                    >
                      Nạp thêm
                    </span>
                  )}
                </>
              ) : (
                <span>Đăng nhập để dùng số dư ví</span>
              )}
            </div>
          </div>
          {paymentMethod === 'wallet' && (
            <CheckCircle2 className="mt-0.5 h-4.5 w-4.5 shrink-0 text-cyan-600 dark:text-cyan-400" />
          )}
        </button>

        <button
          type="button"
          aria-pressed={paymentMethod === 'bank_qr'}
          onClick={() => onPaymentMethodChange('bank_qr')}
          className={`flex min-h-[60px] w-full cursor-pointer items-start gap-3 rounded-xl border p-3 text-left text-sm transition-colors ${
            paymentMethod === 'bank_qr'
              ? 'border-cyan-500 bg-cyan-500/10 ring-1 ring-cyan-500/20 dark:border-cyan-400 dark:bg-cyan-400/10 dark:ring-cyan-400/25'
              : 'border-zinc-200 bg-white hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-950/50 dark:hover:bg-zinc-800/70'
          }`}
        >
          <QrCode className="mt-0.5 h-5 w-5 shrink-0 text-cyan-600 dark:text-cyan-400" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-semibold text-zinc-950 dark:text-zinc-100">
                Chuyển khoản VietQR
              </span>
              <span className="rounded-full border border-cyan-500/25 bg-cyan-500/10 px-2 py-0.5 text-[10px] font-semibold leading-none text-cyan-700 dark:border-cyan-400/25 dark:bg-cyan-400/15 dark:text-cyan-300">
                Tự động 24/7
              </span>
            </div>
            <div className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
              Quét mã hoặc lưu ảnh QR trên điện thoại
            </div>
          </div>
          {paymentMethod === 'bank_qr' && (
            <CheckCircle2 className="mt-0.5 h-4.5 w-4.5 shrink-0 text-cyan-600 dark:text-cyan-400" />
          )}
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="break-words [overflow-wrap:anywhere] rounded-xl border border-red-500/25 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300"
        >
          {error}
        </div>
      )}

      {mode === 'sidebar' && (
        <div className="border-t border-zinc-200/80 pt-3.5 dark:border-zinc-800/80">
          <CheckoutActionFooter
            totalVnd={totalVnd}
            canPurchase={canPurchase}
            isActive={isActive}
            inStock={inStock}
            isLoggedIn={isLoggedIn}
            paymentMethod={paymentMethod}
            walletEnough={walletEnough}
            recommendedTopupVnd={recommendedTopupVnd}
            submitting={submitting}
            onCheckout={onCheckout}
            onGoToLogin={onGoToLogin}
            onGoToTopup={onGoToTopup}
            onSwitchToBankQr={() => onPaymentMethodChange('bank_qr')}
          />
        </div>
      )}
    </div>
  );
}
