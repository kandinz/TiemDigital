import { describe, expect, it } from 'vitest';
import { decryptSecret, encryptSecret } from '../workers/lib/crypto.ts';
import { evaluatePriceUpdate, roundUpTo1000 } from '../workers/lib/pricing.ts';

describe('AES-256-GCM Crypto & Pricing Guardrails', () => {
  it('encrypts/decrypts secrets roundtrip and rejects wrong key', async () => {
    const key = 'strong-encryption-key-material-123456';
    const wrong = 'different-encryption-key-material-999';
    const cipher = await encryptSecret('user@shop.vn|SuperSecret!99', key);
    expect(cipher.startsWith('v1:')).toBe(true);
    expect(await decryptSecret(cipher, key)).toBe('user@shop.vn|SuperSecret!99');
    await expect(decryptSecret(cipher, wrong)).rejects.toThrow();
  });

  it('rounds auto prices up to 1,000 VND both upward and downward', () => {
    expect(roundUpTo1000(42_000 * 1.15)).toBe(49_000);
    const down = evaluatePriceUpdate({
      pricingMode: 'auto_margin',
      currentCostVnd: 100_000,
      newCostVnd: 80_000,
      currentPriceVnd: 120_000,
      effectiveMarginPct: 20,
    });
    expect(down.nextSaleStatus).toBe('active');
    expect(down.nextPriceVnd).toBe(96_000);
  });

  it('pauses product on >30% cost swing anomaly and keeps old price', () => {
    const spike = evaluatePriceUpdate({
      pricingMode: 'auto_margin',
      currentCostVnd: 100_000,
      newCostVnd: 500_000,
      currentPriceVnd: 120_000,
      effectiveMarginPct: 20,
    });
    expect(spike.nextSaleStatus).toBe('paused_price_anomaly');
    expect(spike.nextPriceVnd).toBe(120_000);
    expect(spike.pendingCostVnd).toBe(500_000);
  });

  it('pauses fixed-price product when supplier cost exceeds selling price', () => {
    const loss = evaluatePriceUpdate({
      pricingMode: 'fixed',
      currentCostVnd: 90_000,
      newCostVnd: 110_000,
      currentPriceVnd: 100_000,
      effectiveMarginPct: 15,
    });
    expect(loss.nextSaleStatus).toBe('paused_loss_risk');
  });
});
