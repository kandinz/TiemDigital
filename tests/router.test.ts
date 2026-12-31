import { describe, expect, it } from 'vitest';
import {
  buildCategoryPath,
  buildCategoryUrl,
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
});
