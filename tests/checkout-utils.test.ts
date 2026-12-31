import { describe, expect, it } from 'vitest';
import {
  buildWalletTopupPath,
  computePaymentProgressPct,
  computeRecommendedTopupVnd,
  computeWalletShortageVnd,
  getDefaultPaymentMethod,
  getVietQrDownloadFilename,
  isSafeInternalPath,
  parseWalletTopupQuery,
} from '../src/lib/checkoutUtils.ts';

describe('checkoutUtils', () => {
  it('validates safe internal paths only', () => {
    expect(isSafeInternalPath('/products/canva-pro')).toBe(true);
    expect(isSafeInternalPath('/wallet?amount=50000')).toBe(true);
    expect(isSafeInternalPath('//evil.example/path')).toBe(false);
    expect(isSafeInternalPath('https://evil.example/path')).toBe(false);
    expect(isSafeInternalPath('/auth')).toBe(false);
    expect(isSafeInternalPath('/auth?error=expired')).toBe(false);
    expect(isSafeInternalPath('/products\\bad')).toBe(false);
    expect(isSafeInternalPath('')).toBe(false);
  });

  it('defaults to wallet when logged in with sufficient balance, else bank_qr', () => {
    expect(getDefaultPaymentMethod({ isLoggedIn: true, walletBalanceVnd: 100_000, totalVnd: 100_000 })).toBe(
      'wallet',
    );
    expect(getDefaultPaymentMethod({ isLoggedIn: true, walletBalanceVnd: 150_000, totalVnd: 99_000 })).toBe(
      'wallet',
    );
    expect(getDefaultPaymentMethod({ isLoggedIn: true, walletBalanceVnd: 50_000, totalVnd: 100_000 })).toBe(
      'bank_qr',
    );
    expect(getDefaultPaymentMethod({ isLoggedIn: false, walletBalanceVnd: 500_000, totalVnd: 100_000 })).toBe(
      'bank_qr',
    );
    expect(getDefaultPaymentMethod({ isLoggedIn: true, walletBalanceVnd: 0, totalVnd: 0 })).toBe('bank_qr');
  });

  it('computes wallet shortage and recommended topup clamped and rounded to 1,000 VND', () => {
    expect(computeWalletShortageVnd(20_000, 100_000)).toBe(80_000);
    expect(computeWalletShortageVnd(120_000, 100_000)).toBe(0);
    expect(computeWalletShortageVnd(25_500, 30_000)).toBe(4_500);

    expect(computeRecommendedTopupVnd(4_500, 10_000, 5_000_000)).toBe(10_000);
    expect(computeRecommendedTopupVnd(0, 10_000, 5_000_000)).toBe(10_000);
    expect(computeRecommendedTopupVnd(12_100, 10_000, 5_000_000)).toBe(13_000);
    expect(computeRecommendedTopupVnd(6_500_000, 10_000, 5_000_000)).toBe(5_000_000);
  });

  it('computes payment countdown progress percentage accurately', () => {
    expect(computePaymentProgressPct(1_000, 11_000, 6_000)).toBe(50);
    expect(computePaymentProgressPct(1_000, 11_000, 12_000)).toBe(0);
    expect(computePaymentProgressPct(1_000, 11_000, 0)).toBe(100);
    // Khi thiếu createdAt sẽ dùng mặc định 15 phút (900_000ms).
    expect(computePaymentProgressPct(undefined, 900_000, 450_000)).toBe(50);
    expect(computePaymentProgressPct(undefined, 200_000, 100_000, 200_000)).toBe(50);
  });

  it('sanitizes VietQR download filenames', () => {
    expect(getVietQrDownloadFilename('TD-ABCD1234')).toBe('vietqr-TD-ABCD1234.png');
    expect(getVietQrDownloadFilename('NAP/12 34?!')).toBe('vietqr-NAP-12-34.png');
    expect(getVietQrDownloadFilename('   ')).toBe('vietqr-payment.png');
  });

  it('parses and builds wallet topup query strings safely', () => {
    expect(parseWalletTopupQuery('?amount=50000&returnTo=%2Fproducts%2Fcanva')).toEqual({
      amount: 50_000,
      returnTo: '/products/canva',
    });
    expect(parseWalletTopupQuery('?amount=-10&returnTo=https%3A%2F%2Fevil.test')).toEqual({
      amount: null,
      returnTo: null,
    });
    expect(parseWalletTopupQuery('?amount=12.5&returnTo=%2Fauth')).toEqual({
      amount: null,
      returnTo: null,
    });
    expect(buildWalletTopupPath(50_000, '/products/canva')).toBe(
      '/wallet?amount=50000&returnTo=%2Fproducts%2Fcanva',
    );
    expect(buildWalletTopupPath(50_000, 'https://evil.test')).toBe('/wallet?amount=50000');
  });
});
