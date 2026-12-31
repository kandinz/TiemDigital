import { describe, expect, it } from 'vitest';
import {
  buildCategoryPath,
  buildCategoryUrl,
  isAccountNavPath,
  isFocusedCheckoutPath,
  isStorefrontNavPath,
  matchRoute,
} from '../src/lib/routeUtils.ts';

describe('Category routing helpers', () => {
  it('builds internal category paths cleanly', () => {
    expect(buildCategoryPath()).toBe('/');
    expect(buildCategoryPath('')).toBe('/');
    expect(buildCategoryPath('   ')).toBe('/');
    expect(buildCategoryPath('canva')).toBe('/categories/canva');
    expect(buildCategoryPath(' ai cong cu/pro ')).toBe('/categories/ai%20cong%20cu%2Fpro');
  });

  it('builds shareable full category URLs without duplicate slashes', () => {
    expect(buildCategoryUrl('https://tiemdigital.pages.dev', '')).toBe('https://tiemdigital.pages.dev/');
    expect(buildCategoryUrl('https://tiemdigital.pages.dev/', 'canva')).toBe(
      'https://tiemdigital.pages.dev/categories/canva',
    );
    expect(buildCategoryUrl('https://tiemdigital.pages.dev///', 'ai-cong-cu')).toBe(
      'https://tiemdigital.pages.dev/categories/ai-cong-cu',
    );
  });

  it('matches /categories/:slug safely including malformed percent sequences', () => {
    expect(matchRoute('/categories/:slug', '/categories/canva')).toEqual({ slug: 'canva' });
    expect(matchRoute('/categories/:slug', '/categories/canva/')).toEqual({ slug: 'canva' });
    expect(matchRoute('/categories/:slug', '/categories/ai%20tools')).toEqual({ slug: 'ai tools' });
    expect(matchRoute('/categories/:slug', '/categories/%E0%A4%A')).toEqual({ slug: '%E0%A4%A' });
    expect(matchRoute('/categories/:slug', '/categories')).toBeNull();
    expect(matchRoute('/categories/:slug', '/categories/canva/extra')).toBeNull();
    expect(matchRoute('/categories/:slug', '/products/canva')).toBeNull();
  });

  it('detects storefront navigation paths accurately', () => {
    expect(isStorefrontNavPath('/')).toBe(true);
    expect(isStorefrontNavPath('/categories')).toBe(true);
    expect(isStorefrontNavPath('/categories/canva')).toBe(true);
    expect(isStorefrontNavPath('/products/canva-edu')).toBe(true);
    expect(isStorefrontNavPath('/orders')).toBe(false);
    expect(isStorefrontNavPath('/admin/categories')).toBe(false);
    expect(isStorefrontNavPath('/tickets')).toBe(false);
  });

  it('detects account navigation paths accurately', () => {
    expect(isAccountNavPath('/account')).toBe(true);
    expect(isAccountNavPath('/account/profile')).toBe(true);
    expect(isAccountNavPath('/auth')).toBe(true);
    expect(isAccountNavPath('/tickets')).toBe(true);
    expect(isAccountNavPath('/tickets/abc')).toBe(true);
    expect(isAccountNavPath('/legal/terms')).toBe(true);
    expect(isAccountNavPath('/legal/privacy')).toBe(true);
    expect(isAccountNavPath('/legal/warranty')).toBe(true);
    expect(isAccountNavPath('/')).toBe(false);
    expect(isAccountNavPath('/orders')).toBe(false);
    expect(isAccountNavPath('/wallet')).toBe(false);
    expect(isAccountNavPath('/admin')).toBe(false);
    expect(isAccountNavPath('/accountant')).toBe(false);
  });

  it('detects focused checkout paths where mobile bottom tabs should hide', () => {
    expect(isFocusedCheckoutPath('/products/canva')).toBe(true);
    expect(isFocusedCheckoutPath('/pay/TD-123')).toBe(true);
    expect(isFocusedCheckoutPath('/')).toBe(false);
    expect(isFocusedCheckoutPath('/orders')).toBe(false);
    expect(isFocusedCheckoutPath('/wallet')).toBe(false);
    expect(isFocusedCheckoutPath('/account')).toBe(false);
    expect(isFocusedCheckoutPath('/admin')).toBe(false);
  });
});
