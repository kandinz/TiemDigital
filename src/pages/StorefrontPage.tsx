import { useEffect, useMemo, useState } from 'react';
import {
  Search,
  ShieldCheck,
  Zap,
  Clock,
  ArrowRight,
  ShoppingCart,
  X,
  Sparkles,
  CheckCircle2,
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

/** Trang chủ cửa hàng với hero hiện đại, bộ lọc danh mục/hình thức giao và thẻ sản phẩm sáng/tối. */
export function StorefrontPage() {
  const { addItem } = useCart();
  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<ProductSummary[]>([]);
  const [selectedCategory, setSelectedCategory] = useState('');
  const [fulfillmentFilter, setFulfillmentFilter] = useState('');
  const [sortBy, setSortBy] = useState<SortKey>('default');
  const [searchText, setSearchText] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void apiRequest<{ categories: Category[] }>('/api/catalog/categories')
      .then((res) => setCategories(Array.isArray(res?.categories) ? res.categories : []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    setLoading(true);
    setError(null);
    const params = new URLSearchParams();
    if (selectedCategory) params.set('category', selectedCategory);
    if (searchText.trim()) params.set('q', searchText.trim());
    const qs = params.toString();

    void apiRequest<{ products: ProductSummary[] }>(`/api/catalog/products${qs ? `?${qs}` : ''}`)
      .then((res) => setProducts(Array.isArray(res?.products) ? res.products : []))
      .catch((err) => {
        setProducts([]);
        setError(err instanceof Error ? err.message : 'Không tải được danh mục');
      })
      .finally(() => setLoading(false));
  }, [selectedCategory, searchText]);

  const visibleProducts = useMemo(() => {
    let list = products;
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
  }, [products, fulfillmentFilter, sortBy]);

  const activeCount = products.filter((p) => p.saleStatus === 'active').length;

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

  return (
    <div className="space-y-7">
      <section className="hero-glow relative overflow-hidden rounded-3xl border border-zinc-200/90 bg-white p-6 sm:p-9 dark:border-zinc-800/90 dark:bg-zinc-900/80">
        <div className="relative flex flex-col gap-7 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl space-y-3.5">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-cyan-500/30 bg-cyan-500/10 px-3 py-1 text-xs font-semibold text-cyan-700 dark:border-cyan-400/30 dark:bg-cyan-400/10 dark:text-cyan-300">
              <Sparkles className="h-3.5 w-3.5" />
              Giao hàng tự động · Xác nhận VietQR tức thì
            </span>
            <h1 className="text-2xl font-bold tracking-tight text-zinc-950 sm:text-4xl sm:leading-[1.15] dark:text-zinc-50">
              Sản phẩm số &amp; key bản quyền rõ ràng giá, rõ hạn bảo hành
            </h1>
            <p className="text-sm leading-relaxed text-zinc-600 sm:text-base dark:text-zinc-300">
              Thanh toán linh hoạt qua ví nội bộ hoặc chuyển khoản VietQR khớp tự động. Mọi giao dịch và bảo hành đều được mã hóa và theo dõi riêng từng món qua ticket.
            </p>
          </div>

          <div className="grid grid-cols-3 gap-2.5 sm:gap-3 lg:min-w-[360px]">
            <div className="rounded-2xl border border-zinc-200/80 bg-white/80 p-3.5 backdrop-blur-sm dark:border-zinc-800 dark:bg-zinc-950/65">
              <Zap className="mb-2 h-4.5 w-4.5 text-cyan-600 dark:text-cyan-400" />
              <div className="font-mono-num text-lg font-bold text-zinc-950 dark:text-zinc-50">{activeCount}</div>
              <div className="text-[11px] text-zinc-500 dark:text-zinc-400">SP đang bán</div>
            </div>
            <div className="rounded-2xl border border-zinc-200/80 bg-white/80 p-3.5 backdrop-blur-sm dark:border-zinc-800 dark:bg-zinc-950/65">
              <ShieldCheck className="mb-2 h-4.5 w-4.5 text-emerald-600 dark:text-emerald-400" />
              <div className="text-lg font-bold text-zinc-950 dark:text-zinc-50">AES-256</div>
              <div className="text-[11px] text-zinc-500 dark:text-zinc-400">Mã hóa kho</div>
            </div>
            <div className="rounded-2xl border border-zinc-200/80 bg-white/80 p-3.5 backdrop-blur-sm dark:border-zinc-800 dark:bg-zinc-950/65">
              <Clock className="mb-2 h-4.5 w-4.5 text-violet-600 dark:text-violet-400" />
              <div className="text-lg font-bold text-zinc-950 dark:text-zinc-50">1-1</div>
              <div className="text-[11px] text-zinc-500 dark:text-zinc-400">Bảo hành món</div>
            </div>
          </div>
        </div>
      </section>

      <section className="space-y-3">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="no-scrollbar flex items-center gap-2 overflow-x-auto pb-1">
            <button
              type="button"
              onClick={() => setSelectedCategory('')}
              className={`shrink-0 cursor-pointer rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors sm:text-sm ${
                selectedCategory === ''
                  ? 'border-zinc-950 bg-zinc-950 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950'
                  : 'border-zinc-200 bg-white text-zinc-600 hover:border-zinc-400 hover:text-zinc-950 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:border-zinc-600'
              }`}
            >
              Tất cả
            </button>
            {categories.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setSelectedCategory(cat.slug)}
                className={`shrink-0 cursor-pointer rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors sm:text-sm ${
                  selectedCategory === cat.slug
                    ? 'border-zinc-950 bg-zinc-950 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950'
                    : 'border-zinc-200 bg-white text-zinc-600 hover:border-zinc-400 hover:text-zinc-950 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:border-zinc-600'
                }`}
              >
                {cat.name}
              </button>
            ))}
          </div>

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
              <input
                type="text"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="Tìm sản phẩm..."
                className="input-field pl-9 pr-8"
              />
              {searchText && (
                <button
                  type="button"
                  onClick={() => setSearchText('')}
                  aria-label="Xóa từ khóa"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <select
              aria-label="Lọc hình thức giao"
              value={fulfillmentFilter}
              onChange={(e) => setFulfillmentFilter(e.target.value)}
              className="input-field w-full sm:w-40"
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
              className="input-field w-full sm:w-40"
            >
              <option value="default">Mặc định</option>
              <option value="price_asc">Giá thấp → cao</option>
              <option value="price_desc">Giá cao → thấp</option>
            </select>
          </div>
        </div>
      </section>

      {error && (
        <div className="rounded-2xl border border-red-500/25 bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <div key={n} className="card-surface h-52 animate-pulse bg-zinc-200/40 dark:bg-zinc-900/70" />
          ))}
        </div>
      ) : visibleProducts.length === 0 ? (
        <div className="card-surface p-12 text-center space-y-3">
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Chưa tìm thấy sản phẩm phù hợp. Hãy thử đổi danh mục, hình thức giao hoặc từ khóa.
          </p>
          {(selectedCategory || fulfillmentFilter || searchText) && (
            <button
              type="button"
              onClick={() => {
                setSelectedCategory('');
                setFulfillmentFilter('');
                setSearchText('');
              }}
              className="btn-secondary cursor-pointer px-4 py-2 text-xs"
            >
              Xóa bộ lọc
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {visibleProducts.map((product) => {
            const available = product.saleStatus === 'active';
            const showStock =
              product.fulfillmentMode === 'stock' || product.fulfillmentMode === 'stock_then_supplier';
            return (
              <Link
                key={product.id}
                to={`/products/${product.slug}`}
                className="card-surface group flex flex-col justify-between p-5 transition-all duration-150 hover:-translate-y-0.5 hover:border-cyan-500/60 hover:shadow-lg hover:shadow-cyan-500/5 dark:hover:border-cyan-400/50"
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
                      <span className="font-mono-num">
                        Kho: <strong className="text-zinc-800 dark:text-zinc-200">{product.stockAvailable}</strong>
                      </span>
                    )}
                  </div>
                </div>

                <div className="mt-5 flex items-center justify-between gap-3 border-t border-zinc-200/70 pt-4 dark:border-zinc-800/80">
                  <div>
                    <div className="text-[11px] text-zinc-500 dark:text-zinc-400">Giá bán</div>
                    <div className="font-mono-num text-xl font-bold tracking-tight text-zinc-950 dark:text-zinc-50">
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
                        className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl border border-zinc-200 bg-zinc-50 text-zinc-700 transition-colors hover:border-cyan-500/60 hover:bg-cyan-500/10 hover:text-cyan-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:border-cyan-400/60 dark:hover:text-cyan-300"
                      >
                        <ShoppingCart className="h-4 w-4" />
                      </button>
                    )}
                    <span className="inline-flex items-center gap-1 rounded-xl bg-cyan-500/10 px-3 py-2 text-xs font-semibold text-cyan-700 transition-colors group-hover:bg-cyan-600 group-hover:text-white dark:bg-cyan-400/10 dark:text-cyan-300 dark:group-hover:bg-cyan-400 dark:group-hover:text-zinc-950">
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
