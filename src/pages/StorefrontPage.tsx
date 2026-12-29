import { useEffect, useMemo, useState } from 'react';
import {
  Search,
  ShieldCheck,
  ArrowRight,
  ShoppingCart,
  X,
  Sparkles,
  CheckCircle2,
  LayoutGrid,
  Palette,
  KeyRound,
  PlayCircle,
  Layers,
  type LucideIcon,
} from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import { useCart } from '../lib/cartContext.tsx';
import { FULFILLMENT_LABELS, formatVnd, formatWarrantySummary } from '../lib/format.ts';
import { Link } from '../lib/router.tsx';
import { showToast } from '../lib/toast.ts';

interface Category {
  id: string;
  slug: string;
  name: string;
  description: string;
}

interface ProductSummary {
  id: string;
  categorySlug: string;
  categoryName: string;
  slug: string;
  name: string;
  shortDescription: string;
  fulfillmentMode: string;
  priceVnd: number;
  saleStatus: string;
  warrantyType: string;
  warrantyDuration: number;
  stockAvailable: number;
  customerInputRequired?: boolean;
  customerInputLabel?: string;
  customerInputPlaceholder?: string;
}

type SortKey = 'default' | 'price_asc' | 'price_desc';

/** Chuẩn hóa chuỗi tiếng Việt để tìm kiếm không phân biệt dấu và chữ hoa/thường. */
function normalizeVietnamese(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase();
}

/** Chọn biểu tượng và tông màu dịu mắt tương ứng với từng danh mục sản phẩm. */
function getCategoryMeta(slug: string): { icon: LucideIcon; tintClass: string } {
  const s = slug.toLowerCase();
  if (!s) {
    return {
      icon: LayoutGrid,
      tintClass: 'bg-cyan-500/12 text-cyan-700 dark:bg-cyan-400/15 dark:text-cyan-300',
    };
  }
  if (s === 'ai-cong-cu' || s.includes('ai')) {
    return {
      icon: Sparkles,
      tintClass: 'bg-violet-500/12 text-violet-700 dark:bg-violet-400/15 dark:text-violet-300',
    };
  }
  if (s === 'thiet-ke-sang-tao' || s.includes('thiet-ke') || s.includes('design')) {
    return {
      icon: Palette,
      tintClass: 'bg-rose-500/12 text-rose-700 dark:bg-rose-400/15 dark:text-rose-300',
    };
  }
  if (s === 'van-phong-ban-quyen' || s.includes('van-phong') || s.includes('key') || s.includes('office')) {
    return {
      icon: KeyRound,
      tintClass: 'bg-amber-500/12 text-amber-700 dark:bg-amber-400/15 dark:text-amber-300',
    };
  }
  if (s === 'giai-tri-hoc-tap' || s.includes('giai-tri') || s.includes('hoc') || s.includes('media')) {
    return {
      icon: PlayCircle,
      tintClass: 'bg-emerald-500/12 text-emerald-700 dark:bg-emerald-400/15 dark:text-emerald-300',
    };
  }
  if (s.includes('vpn') || s.includes('bao-mat')) {
    return {
      icon: ShieldCheck,
      tintClass: 'bg-sky-500/12 text-sky-700 dark:bg-sky-400/15 dark:text-sky-300',
    };
  }
  return {
    icon: Layers,
    tintClass: 'bg-sky-500/12 text-sky-700 dark:bg-sky-400/15 dark:text-sky-300',
  };
}

/** Trang chủ cửa hàng ưu tiên tìm kiếm nhanh, lưới danh mục trực quan và thao tác thuận tay trên di động. */
export function StorefrontPage() {
  const { addItem } = useCart();
  const [categories, setCategories] = useState<Category[]>([]);
  const [allProducts, setAllProducts] = useState<ProductSummary[]>([]);
  const [selectedCategory, setSelectedCategory] = useState('');
  const [fulfillmentFilter, setFulfillmentFilter] = useState('');
  const [sortBy, setSortBy] = useState<SortKey>('default');
  const [searchText, setSearchText] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    void Promise.all([
      apiRequest<{ categories: Category[] }>('/api/catalog/categories').catch(() => ({
        categories: [] as Category[],
      })),
      apiRequest<{ products: ProductSummary[] }>('/api/catalog/products'),
    ])
      .then(([catRes, prodRes]) => {
        if (!active) return;
        setCategories(Array.isArray(catRes?.categories) ? catRes.categories : []);
        setAllProducts(Array.isArray(prodRes?.products) ? prodRes.products : []);
      })
      .catch((err) => {
        if (!active) return;
        setAllProducts([]);
        setError(err instanceof Error ? err.message : 'Không tải được danh mục');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const product of allProducts) {
      counts[product.categorySlug] = (counts[product.categorySlug] ?? 0) + 1;
    }
    return counts;
  }, [allProducts]);

  const activeCategory = useMemo(
    () => categories.find((cat) => cat.slug === selectedCategory) ?? null,
    [categories, selectedCategory],
  );

  const visibleProducts = useMemo(() => {
    const query = normalizeVietnamese(searchText.trim());
    let list = allProducts;

    if (selectedCategory) {
      list = list.filter((p) => p.categorySlug === selectedCategory);
    }
    if (query) {
      list = list.filter((p) => {
        const haystack = normalizeVietnamese(`${p.name} ${p.shortDescription} ${p.categoryName}`);
        return haystack.includes(query);
      });
    }
    if (fulfillmentFilter) {
      list = list.filter((p) => p.fulfillmentMode === fulfillmentFilter);
    }
    if (sortBy === 'price_asc') {
      return [...list].sort((a, b) => a.priceVnd - b.priceVnd);
    }
    if (sortBy === 'price_desc') {
      return [...list].sort((a, b) => b.priceVnd - a.priceVnd);
    }
    return list;
  }, [allProducts, selectedCategory, searchText, fulfillmentFilter, sortBy]);

  const hasFilters = Boolean(selectedCategory || fulfillmentFilter || searchText.trim());

  const handleResetFilters = () => {
    setSelectedCategory('');
    setFulfillmentFilter('');
    setSearchText('');
  };

  const handleQuickAdd = (product: ProductSummary, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    addItem({
      productId: product.id,
      slug: product.slug,
      name: product.name,
      priceVnd: product.priceVnd,
      quantity: 1,
      customerInputRequired: Boolean(product.customerInputRequired),
      customerInputLabel: product.customerInputLabel ?? '',
      customerInputPlaceholder: product.customerInputPlaceholder ?? '',
      customerInputValue: '',
    });
    showToast(`Đã thêm "${product.name}" vào giỏ hàng.`);
  };

  const allCardSpanClass =
    categories.length > 0 && categories.length % 2 === 0 ? 'col-span-2 sm:col-span-1' : '';
  const AllIcon = getCategoryMeta('').icon;
  const allTintClass = getCategoryMeta('').tintClass;

  return (
    <div className="space-y-4 sm:space-y-6">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4.5 w-4.5 -translate-y-1/2 text-zinc-400" />
        <input
          type="text"
          value={searchText}
          onChange={(e) => setSearchText(e.target.value)}
          placeholder="Tìm sản phẩm, tài khoản AI, key bản quyền..."
          className="input-field h-11 rounded-2xl pl-10 pr-10"
        />
        {searchText && (
          <button
            type="button"
            onClick={() => setSearchText('')}
            aria-label="Xóa từ khóa"
            className="absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-xl text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      <section aria-label="Danh mục sản phẩm" className="space-y-2.5">
        <div className="flex items-center justify-between gap-2 px-0.5">
          <h1 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
            Danh mục
          </h1>
          {selectedCategory !== '' && (
            <button
              type="button"
              onClick={() => setSelectedCategory('')}
              className="cursor-pointer text-xs font-semibold text-cyan-600 hover:underline dark:text-cyan-400"
            >
              Xem tất cả
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
          <button
            type="button"
            onClick={() => setSelectedCategory('')}
            className={`${allCardSpanClass} flex min-h-[58px] cursor-pointer items-center gap-3 rounded-2xl border p-3 text-left transition-all active:scale-[0.98] sm:p-3.5 ${
              selectedCategory === ''
                ? 'border-cyan-500 bg-cyan-500/[0.08] shadow-sm ring-1 ring-cyan-500/30 dark:border-cyan-400 dark:bg-cyan-400/12 dark:ring-cyan-400/30'
                : 'border-zinc-200/90 bg-white hover:border-zinc-300 hover:bg-zinc-50/80 dark:border-zinc-800 dark:bg-zinc-900/75 dark:hover:border-zinc-700'
            }`}
          >
            <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${allTintClass}`}>
              <AllIcon className="h-4.5 w-4.5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="line-clamp-2 block text-xs font-semibold leading-snug text-zinc-950 sm:text-[13px] dark:text-zinc-50">
                Tất cả
              </span>
              <span className="font-price block text-[11px] text-zinc-500 dark:text-zinc-400">
                {allProducts.length} sản phẩm
              </span>
            </span>
          </button>

          {categories.map((cat) => {
            const { icon: Icon, tintClass } = getCategoryMeta(cat.slug);
            const active = selectedCategory === cat.slug;
            const count = categoryCounts[cat.slug] ?? 0;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setSelectedCategory(cat.slug)}
                className={`flex min-h-[58px] cursor-pointer items-center gap-3 rounded-2xl border p-3 text-left transition-all active:scale-[0.98] sm:p-3.5 ${
                  active
                    ? 'border-cyan-500 bg-cyan-500/[0.08] shadow-sm ring-1 ring-cyan-500/30 dark:border-cyan-400 dark:bg-cyan-400/12 dark:ring-cyan-400/30'
                    : 'border-zinc-200/90 bg-white hover:border-zinc-300 hover:bg-zinc-50/80 dark:border-zinc-800 dark:bg-zinc-900/75 dark:hover:border-zinc-700'
                }`}
              >
                <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${tintClass}`}>
                  <Icon className="h-4.5 w-4.5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2 block text-xs font-semibold leading-snug text-zinc-950 sm:text-[13px] dark:text-zinc-50">
                    {cat.name}
                  </span>
                  <span className="font-price block text-[11px] text-zinc-500 dark:text-zinc-400">
                    {count} sản phẩm
                  </span>
                </span>
              </button>
            );
          })}
        </div>

        {activeCategory?.description && (
          <div className="rounded-2xl border border-cyan-500/20 bg-cyan-500/[0.05] px-3.5 py-2.5 text-xs leading-relaxed text-zinc-700 sm:text-[13px] dark:border-cyan-400/20 dark:bg-cyan-400/[0.06] dark:text-zinc-300">
            <strong className="font-semibold text-zinc-950 dark:text-zinc-100">{activeCategory.name}:</strong>{' '}
            {activeCategory.description}
          </div>
        )}
      </section>

      <section className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center justify-between gap-3 sm:justify-start">
          <p className="text-xs text-zinc-500 sm:text-sm dark:text-zinc-400">
            Hiển thị{' '}
            <strong className="font-price font-semibold text-zinc-950 dark:text-zinc-100">
              {visibleProducts.length}
            </strong>{' '}
            sản phẩm
          </p>
          {hasFilters && (
            <button
              type="button"
              onClick={handleResetFilters}
              className="cursor-pointer text-xs font-semibold text-cyan-600 hover:underline dark:text-cyan-400"
            >
              Xóa bộ lọc
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
          <select
            aria-label="Lọc hình thức giao"
            value={fulfillmentFilter}
            onChange={(e) => setFulfillmentFilter(e.target.value)}
            className="input-field h-10 sm:w-44"
          >
            <option value="">Mọi hình thức</option>
            <option value="stock">Giao ngay</option>
            <option value="supplier">Tự động NCC</option>
            <option value="stock_then_supplier">Kho + Tự động</option>
            <option value="manual">Giao tay</option>
          </select>
          <select
            aria-label="Sắp xếp"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortKey)}
            className="input-field h-10 sm:w-40"
          >
            <option value="default">Mặc định</option>
            <option value="price_asc">Giá thấp → cao</option>
            <option value="price_desc">Giá cao → thấp</option>
          </select>
        </div>
      </section>

      {error && (
        <div className="rounded-2xl border border-red-500/25 bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3">
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <div key={n} className="card-surface h-48 animate-pulse bg-zinc-200/40 dark:bg-zinc-900/70" />
          ))}
        </div>
      ) : visibleProducts.length === 0 ? (
        <div className="card-surface space-y-3 p-10 text-center sm:p-12">
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Chưa tìm thấy sản phẩm phù hợp. Hãy thử đổi danh mục, hình thức giao hoặc từ khóa.
          </p>
          {hasFilters && (
            <button
              type="button"
              onClick={handleResetFilters}
              className="btn-secondary min-h-[40px] cursor-pointer px-4 py-2 text-xs"
            >
              Xóa bộ lọc
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3">
          {visibleProducts.map((product) => {
            const available = product.saleStatus === 'active';
            const showStock =
              product.fulfillmentMode === 'stock' || product.fulfillmentMode === 'stock_then_supplier';
            return (
              <Link
                key={product.id}
                to={`/products/${product.slug}`}
                className="card-surface group flex flex-col justify-between p-4 transition-all duration-150 active:scale-[0.99] sm:p-5 sm:hover:-translate-y-0.5 sm:hover:border-cyan-500/60 sm:hover:shadow-lg sm:hover:shadow-cyan-500/5 dark:sm:hover:border-cyan-400/50"
              >
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="rounded-full bg-zinc-100 px-2.5 py-0.5 font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                      {product.categoryName}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-semibold ${
                        available
                          ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/25 dark:bg-emerald-400/15 dark:text-emerald-300'
                          : 'border-amber-500/25 bg-amber-500/10 text-amber-700 dark:border-amber-400/25 dark:bg-amber-400/15 dark:text-amber-300'
                      }`}
                    >
                      {available && <CheckCircle2 className="h-3 w-3" />}
                      {available ? FULFILLMENT_LABELS[product.fulfillmentMode] ?? 'Đang bán' : 'Tạm ngừng'}
                    </span>
                  </div>

                  <div className="space-y-1.5">
                    <h2 className="text-base font-semibold leading-snug text-zinc-950 transition-colors group-hover:text-cyan-700 dark:text-zinc-50 dark:group-hover:text-cyan-300">
                      {product.name}
                    </h2>
                    <p className="line-clamp-2 text-sm text-zinc-600 dark:text-zinc-400">
                      {product.shortDescription}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-500 dark:text-zinc-400">
                    <span className="inline-flex items-center gap-1">
                      <ShieldCheck className="h-3.5 w-3.5 text-cyan-600 dark:text-cyan-400" />
                      {formatWarrantySummary(product.warrantyType, product.warrantyDuration)}
                    </span>
                    {showStock && (
                      <span className="font-price">
                        Kho: <strong className="text-zinc-800 dark:text-zinc-200">{product.stockAvailable}</strong>
                      </span>
                    )}
                  </div>
                </div>

                <div className="mt-4 flex items-center justify-between gap-3 border-t border-zinc-200/70 pt-3.5 sm:mt-5 sm:pt-4 dark:border-zinc-800/80">
                  <div>
                    <div className="text-[11px] text-zinc-500 dark:text-zinc-400">Giá bán</div>
                    <div className="font-price text-xl font-bold tracking-tight text-zinc-950 dark:text-zinc-50">
                      {formatVnd(product.priceVnd)}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {available && !product.customerInputRequired && (
                      <button
                        type="button"
                        onClick={(e) => handleQuickAdd(product, e)}
                        title="Thêm nhanh vào giỏ"
                        aria-label={`Thêm ${product.name} vào giỏ`}
                        className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl border border-zinc-200 bg-zinc-50 text-zinc-700 transition-colors hover:border-cyan-500/60 hover:bg-cyan-500/10 hover:text-cyan-700 sm:h-9 sm:w-9 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:border-cyan-400/60 dark:hover:text-cyan-300"
                      >
                        <ShoppingCart className="h-4 w-4" />
                      </button>
                    )}
                    <span className="inline-flex h-10 items-center gap-1 rounded-xl bg-cyan-500/10 px-3.5 text-xs font-semibold text-cyan-700 transition-colors group-hover:bg-cyan-600 group-hover:text-white sm:h-9 sm:px-3 dark:bg-cyan-400/10 dark:text-cyan-300 dark:group-hover:bg-cyan-400 dark:group-hover:text-zinc-950">
                      Xem
                      <ArrowRight className="h-3.5 w-3.5" />
                    </span>
                  </div>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
