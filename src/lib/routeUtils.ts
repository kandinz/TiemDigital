/** Tạo đường dẫn nội bộ cho trang danh mục sản phẩm. */
export function buildCategoryPath(slug?: string): string {
  const trimmed = (slug ?? '').trim();
  if (!trimmed) return '/';
  return `/categories/${encodeURIComponent(trimmed)}`;
}

/** Tạo URL đầy đủ có thể sao chép và chia sẻ cho danh mục sản phẩm. */
export function buildCategoryUrl(origin: string, slug?: string): string {
  const normalizedOrigin = origin.replace(/\/+$/, '');
  return `${normalizedOrigin}${buildCategoryPath(slug)}`;
}

/** Xác định đường dẫn hiện tại có thuộc khu vực cửa hàng/danh mục/sản phẩm hay không. */
export function isStorefrontNavPath(pathname: string): boolean {
  return (
    pathname === '/' ||
    pathname === '/categories' ||
    pathname.startsWith('/categories/') ||
    pathname.startsWith('/products/')
  );
}

/** Xác định đường dẫn hiện tại có thuộc khu vực tài khoản, đăng nhập, ticket hoặc chính sách hay không. */
export function isAccountNavPath(pathname: string): boolean {
  return (
    pathname === '/account' ||
    pathname.startsWith('/account/') ||
    pathname === '/auth' ||
    pathname.startsWith('/auth/') ||
    pathname === '/tickets' ||
    pathname.startsWith('/tickets/') ||
    pathname === '/legal' ||
    pathname.startsWith('/legal/')
  );
}

/** Xác định đường dẫn đang ở luồng mua hàng/thanh toán tập trung cần ẩn thanh tab đáy trên di động. */
export function isFocusedCheckoutPath(pathname: string): boolean {
  return pathname.startsWith('/products/') || pathname.startsWith('/pay/');
}

/** So khớp mẫu đường dẫn có tham số động và giải mã an toàn giá trị trên URL. */
export function matchRoute(pattern: string, pathname: string): Record<string, string> | null {
  const pParts = pattern.split('/').filter(Boolean);
  const uParts = pathname.split('/').filter(Boolean);
  if (pParts.length !== uParts.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < pParts.length; i += 1) {
    if (pParts[i].startsWith(':')) {
      try {
        params[pParts[i].slice(1)] = decodeURIComponent(uParts[i]);
      } catch {
        params[pParts[i].slice(1)] = uParts[i];
      }
    } else if (pParts[i] !== uParts[i]) {
      return null;
    }
  }
  return params;
}
