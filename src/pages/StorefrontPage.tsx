import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  ShieldCheck,
  ArrowRight,
  ChevronDown,
  ChevronsDownUp,
  ChevronsUpDown,
  X,
  XCircle,
  Sparkles,
  Check,
  CheckCircle2,
  LayoutGrid,
  Link2,
  Palette,
  KeyRound,
  PlayCircle,
  Layers,
  type LucideIcon,
} from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import { formatVnd, formatWarrantySummary } from '../lib/format.ts';
import { buildCategoryPath, buildCategoryUrl, Link, useRouter } from '../lib/router.tsx';
import { showError, showToast } from '../lib/toast.ts';

interface Category {
  id: string;
  slug: string;
  name: string;
  description: string;
  logoUrl?: string;
  sortOrder?: number;
}

interface ProductVariantSummary {
  id: string;
  name: string;
  priceVnd: number;
  warrantyType: string;
  warrantyDuration: number;
  warrantyTerms: string;
  isDefault: boolean;
  sortOrder: number;
}

interface ProductSummary {
  id: string;
  categorySlug: string;
  categoryName: string;
  slug: string;
  name: string;
  shortDescription: string;
  logoUrl?: string;
  fulfillmentMode: string;
  priceVnd: number;
  saleStatus: string;
  warrantyType: string;
  warrantyDuration: number;
  inStock: boolean;
  variants?: ProductVariantSummary[];
}

interface ProductGroup {
  slug: string;
  name: string;
  description: string;
  logoUrl?: string;
  products: ProductSummary[];
}

type SortKey = 'default' | 'price_asc' | 'price_desc';

const DEFAULT_DOCUMENT_TITLE = 'Tiệm Digital — Tài khoản & Key bản quyền số';

/** Chuẩn hóa chuỗi tiếng Việt để tìm kiếm không phân biệt dấu và chữ hoa/thường. */
function normalizeVietnamese(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase();
}

/** Sao chép văn bản vào clipboard với cơ chế dự phòng khi Clipboard API không khả dụng. */
async function copyTextToClipboard(text: string): Promise<void> {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    await navigator.clipboard.writeText(text);
    return;
  }
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();
  const ok = document.execCommand('copy');
  document.body.removeChild(textarea);
  if (!ok) {
    throw new Error('Không thể sao chép link danh mục.');
  }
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

/** Trang chủ cửa hàng với tab danh mục bên trái, URL danh mục riêng để chia sẻ và lưới sản phẩm responsive. */
export function StorefrontPage({ categorySlug = '' }: { categorySlug?: string }) {
  const { navigate } = useRouter();
  const [categories, setCategories] = useState<Category[]>([]);
  const [allProducts, setAllProducts] = useState<ProductSummary[]>([]);
  const [sortBy, setSortBy] = useState<SortKey>('default');
  const [searchText, setSearchText] = useState('');
  const [collapsedCategories, setCollapsedCategories] = useState<Record<string, boolean>>({});
  const [copiedSlug, setCopiedSlug] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const selectedCategory = categorySlug.trim();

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

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const activeCategory = useMemo(
    () => categories.find((cat) => cat.slug === selectedCategory) ?? null,
    [categories, selectedCategory],
  );

  useEffect(() => {
    document.title = activeCategory ? `${activeCategory.name} — Tiệm Digital` : DEFAULT_DOCUMENT_TITLE;
    return () => {
      document.title = DEFAULT_DOCUMENT_TITLE;
    };
  }, [activeCategory]);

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
    const getEffectiveMinPrice = (product: ProductSummary): number => {
      if (product.variants && product.variants.length > 0) {
        return Math.min(...product.variants.map((v) => v.priceVnd));
      }
      return product.priceVnd;
    };
    if (sortBy === 'price_asc') {
      return [...list].sort((a, b) => getEffectiveMinPrice(a) - getEffectiveMinPrice(b));
    }
    if (sortBy === 'price_desc') {
      return [...list].sort((a, b) => getEffectiveMinPrice(b) - getEffectiveMinPrice(a));
    }
    return list;
  }, [allProducts, selectedCategory, searchText, sortBy]);

  const groupedProducts = useMemo<ProductGroup[]>(() => {
    const bySlug = new Map<string, ProductSummary[]>();
    for (const product of visibleProducts) {
      const bucket = bySlug.get(product.categorySlug) ?? [];
      bucket.push(product);
      bySlug.set(product.categorySlug, bucket);
    }

    const groups: ProductGroup[] = [];
    const seen = new Set<string>();
    for (const cat of categories) {
      const items = bySlug.get(cat.slug);
      if (items && items.length > 0) {
        groups.push({
          slug: cat.slug,
          name: cat.name,
          description: cat.description,
          logoUrl: cat.logoUrl,
          products: items,
        });
        seen.add(cat.slug);
      }
    }

    for (const [slug, items] of bySlug.entries()) {
      if (!seen.has(slug) && items.length > 0) {
        groups.push({
          slug,
          name: items[0].categoryName,
          description: '',
          products: items,
        });
      }
    }

    return groups;
  }, [categories, visibleProducts]);

  const hasFilters = Boolean(selectedCategory || searchText.trim());
  const allCollapsed =
    groupedProducts.length > 0 && groupedProducts.every((group) => Boolean(collapsedCategories[group.slug]));

  const handleResetFilters = () => {
    setSearchText('');
    if (selectedCategory) {
      navigate('/');
    }
  };

  const handleSearchChange = (value: string) => {
    setSearchText(value);
    if (value.trim()) {
      setCollapsedCategories({});
    }
  };

  const handleCopyCategoryUrl = async (cat: Pick<Category, 'slug' | 'name'>) => {
    const url = buildCategoryUrl(window.location.origin, cat.slug);
    try {
      await copyTextToClipboard(url);
      setCopiedSlug(cat.slug);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedSlug(null);
        copyTimerRef.current = null;
      }, 1500);
      showToast(`Đã sao chép link danh mục "${cat.name}".`);
    } catch (err) {
      showError(err, 'Không thể sao chép link danh mục.');
    }
  };

  const toggleCategoryGroup = (slug: string) => {
    setCollapsedCategories((prev) => ({
      ...prev,
      [slug]: !prev[slug],
    }));
  };

  const toggleAllGroups = () => {
    if (allCollapsed) {
      setCollapsedCategories({});
      return;
    }
    const next: Record<string, boolean> = {};
    for (const group of groupedProducts) {
      next[group.slug] = true;
    }
    setCollapsedCategories(next);
  };

  const renderProductCard = (product: ProductSummary) => {
    const inStock = product.inStock;
    const variants = product.variants ?? [];
    const hasVariants = variants.length > 0;
    const minPrice = hasVariants ? Math.min(...variants.map((v) => v.priceVnd)) : product.priceVnd;
    const maxPrice = hasVariants ? Math.max(...variants.map((v) => v.priceVnd)) : product.priceVnd;
    const isPriceRange = hasVariants && maxPrice > minPrice;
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
                inStock
                  ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/25 dark:bg-emerald-400/15 dark:text-emerald-300'
                  : 'border-rose-500/25 bg-rose-500/10 text-rose-700 dark:border-rose-400/25 dark:bg-rose-400/15 dark:text-rose-300'
              }`}
            >
              {inStock ? <CheckCircle2 className="h-3 w-3" /> : <XCircle className="h-3 w-3" />}
              {inStock ? 'Còn hàng' : 'Hết hàng'}
            </span>
          </div>

          <div className="flex items-start gap-3">
            {product.logoUrl && (
              <img
                src={product.logoUrl}
                alt={product.name}
                className="h-11 w-11 shrink-0 rounded-xl border border-zinc-200/80 bg-white object-cover dark:border-zinc-800 dark:bg-zinc-900"
              />
            )}
            <div className="min-w-0 flex-1 space-y-1.5">
              <h2 className="text-base font-semibold leading-snug text-zinc-950 transition-colors group-hover:text-cyan-700 dark:text-zinc-50 dark:group-hover:text-cyan-300">
                {product.name}
              </h2>
              <p className="line-clamp-2 text-sm text-zinc-600 dark:text-zinc-400">
                {product.shortDescription}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-500 dark:text-zinc-400">
            <span className="inline-flex items-center gap-1">
              <ShieldCheck className="h-3.5 w-3.5 text-cyan-600 dark:text-cyan-400" />
              {formatWarrantySummary(product.warrantyType, product.warrantyDuration)}
            </span>
            {hasVariants && (
              <span className="rounded-full bg-cyan-500/10 px-2 py-0.5 text-[11px] font-medium text-cyan-700 dark:bg-cyan-400/15 dark:text-cyan-300">
                {variants.length} gói
              </span>
            )}
          </div>
        </div>

        <div className="mt-4 flex items-center justify-between gap-3 border-t border-zinc-200/70 pt-3.5 sm:mt-5 sm:pt-4 dark:border-zinc-800/80">
          <div>
            <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
              {isPriceRange ? 'Giá từ' : 'Giá bán'}
            </div>
            <div className="font-price text-xl font-bold tracking-tight text-zinc-950 dark:text-zinc-50">
              {formatVnd(minPrice)}
            </div>
          </div>
          <span className="inline-flex h-10 items-center gap-1 rounded-xl bg-cyan-500/10 px-3.5 text-xs font-semibold text-cyan-700 transition-colors group-hover:bg-cyan-600 group-hover:text-white sm:h-9 sm:px-3 dark:bg-cyan-400/10 dark:text-cyan-300 dark:group-hover:bg-cyan-400 dark:group-hover:text-zinc-950">
            Xem
            <ArrowRight className="h-3.5 w-3.5" />
          </span>
        </div>
      </Link>
    );
  };

  const AllIcon = getCategoryMeta('').icon;
  const allTintClass = getCategoryMeta('').tintClass;
  const activeMeta = activeCategory ? getCategoryMeta(activeCategory.slug) : null;
  const ActiveIcon = activeMeta?.icon;
  const isActiveCopied = Boolean(activeCategory && copiedSlug === activeCategory.slug);
  const gridClass = 'grid grid-cols-1 gap-3.5 sm:grid-cols-2 sm:gap-4 md:grid-cols-1 lg:grid-cols-2 xl:grid-cols-3';

  return (
    <div className="space-y-4 md:grid md:grid-cols-[232px_minmax(0,1fr)] md:items-start md:gap-5 md:space-y-0 lg:grid-cols-[252px_minmax(0,1fr)] lg:gap-6">
      <nav
        aria-label="Danh mục sản phẩm"
        className="no-scrollbar -mx-3.5 flex gap-2 overflow-x-auto px-3.5 pb-1 md:hidden"
      >
        <Link
          to="/"
          aria-current={selectedCategory === '' ? 'page' : undefined}
          className={`inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
            selectedCategory === ''
              ? 'border-cyan-500 bg-cyan-500/[0.1] text-cyan-800 dark:border-cyan-400 dark:bg-cyan-400/15 dark:text-cyan-200'
              : 'border-zinc-200/90 bg-white text-zinc-700 hover:border-zinc-300 dark:border-zinc-800 dark:bg-zinc-900/80 dark:text-zinc-300'
          }`}
        >
          <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md ${allTintClass}`}>
            <AllIcon className="h-3.5 w-3.5" />
          </span>
          Tất cả
        </Link>

        {categories.map((cat) => {
          const { icon: Icon, tintClass } = getCategoryMeta(cat.slug);
          const active = selectedCategory === cat.slug;
          return (
            <Link
              key={cat.id}
              to={buildCategoryPath(cat.slug)}
              aria-current={active ? 'page' : undefined}
              className={`inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                active
                  ? 'border-cyan-500 bg-cyan-500/[0.1] text-cyan-800 dark:border-cyan-400 dark:bg-cyan-400/15 dark:text-cyan-200'
                  : 'border-zinc-200/90 bg-white text-zinc-700 hover:border-zinc-300 dark:border-zinc-800 dark:bg-zinc-900/80 dark:text-zinc-300'
              }`}
            >
              {cat.logoUrl ? (
                <img
                  src={cat.logoUrl}
                  alt={cat.name}
                  className="h-5 w-5 shrink-0 rounded-md border border-zinc-200/80 bg-white object-cover dark:border-zinc-700/80 dark:bg-zinc-900"
                />
              ) : (
                <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md ${tintClass}`}>
                  <Icon className="h-3.5 w-3.5" />
                </span>
              )}
              {cat.name}
            </Link>
          );
        })}
      </nav>

      <aside className="hidden md:sticky md:top-20 md:block">
        <div className="card-surface overflow-hidden p-2.5">
          <div className="px-2.5 pb-2 pt-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
            Danh mục
          </div>

          <nav aria-label="Danh mục sản phẩm" className="scrollbar-thin max-h-[calc(100dvh-9rem)] space-y-1 overflow-y-auto">
            {loading && categories.length === 0 ? (
              <div className="space-y-1.5 p-1">
                {[1, 2, 3, 4, 5].map((n) => (
                  <div key={n} className="h-10 animate-pulse rounded-xl bg-zinc-200/60 dark:bg-zinc-800/60" />
                ))}
              </div>
            ) : (
              <>
                <Link
                  to="/"
                  aria-current={selectedCategory === '' ? 'page' : undefined}
                  className={`relative flex min-h-[42px] items-center gap-2.5 rounded-xl px-2.5 py-1.5 transition-colors ${
                    selectedCategory === ''
                      ? 'bg-cyan-500/10 text-zinc-950 ring-1 ring-inset ring-cyan-500/20 dark:bg-cyan-400/12 dark:text-white dark:ring-cyan-400/25'
                      : 'text-zinc-700 hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-300 dark:hover:bg-white/[0.05] dark:hover:text-white'
                  }`}
                >
                  {selectedCategory === '' && (
                    <span
                      aria-hidden
                      className="absolute inset-y-2 left-0 w-0.5 rounded-full bg-cyan-600 dark:bg-cyan-400"
                    />
                  )}
                  <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${allTintClass}`}>
                    <AllIcon className="h-4 w-4" />
                  </span>
                  <span
                    className={`truncate text-[13px] ${
                      selectedCategory === '' ? 'font-semibold' : 'font-medium'
                    }`}
                  >
                    Tất cả
                  </span>
                </Link>

                {categories.map((cat) => {
                  const { icon: Icon, tintClass } = getCategoryMeta(cat.slug);
                  const active = selectedCategory === cat.slug;
                  const copied = copiedSlug === cat.slug;
                  return (
                    <div
                      key={cat.id}
                      className={`group relative flex items-center gap-1 rounded-xl pr-1.5 transition-colors ${
                        active
                          ? 'bg-cyan-500/10 text-zinc-950 ring-1 ring-inset ring-cyan-500/20 dark:bg-cyan-400/12 dark:text-white dark:ring-cyan-400/25'
                          : 'text-zinc-700 hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-300 dark:hover:bg-white/[0.05] dark:hover:text-white'
                      }`}
                    >
                      {active && (
                        <span
                          aria-hidden
                          className="absolute inset-y-2 left-0 w-0.5 rounded-full bg-cyan-600 dark:bg-cyan-400"
                        />
                      )}
                      <Link
                        to={buildCategoryPath(cat.slug)}
                        aria-current={active ? 'page' : undefined}
                        className="flex min-h-[42px] min-w-0 flex-1 items-center gap-2.5 py-1.5 pl-2.5 pr-1"
                      >
                        {cat.logoUrl ? (
                          <img
                            src={cat.logoUrl}
                            alt={cat.name}
                            className="h-8 w-8 shrink-0 rounded-lg border border-zinc-200/80 bg-white object-cover dark:border-zinc-700/80 dark:bg-zinc-900"
                          />
                        ) : (
                          <span
                            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${tintClass}`}
                          >
                            <Icon className="h-4 w-4" />
                          </span>
                        )}
                        <span
                          className={`truncate text-[13px] ${active ? 'font-semibold' : 'font-medium'}`}
                        >
                          {cat.name}
                        </span>
                      </Link>
                      <button
                        type="button"
                        onClick={() => void handleCopyCategoryUrl(cat)}
                        title="Sao chép link danh mục"
                        aria-label={`Sao chép link danh mục ${cat.name}`}
                        className={`flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg transition-all hover:bg-white hover:text-cyan-700 dark:hover:bg-zinc-800 dark:hover:text-cyan-300 ${
                          active || copied
                            ? 'opacity-100'
                            : 'opacity-0 focus-visible:opacity-100 group-hover:opacity-100'
                        } ${
                          copied
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-zinc-400 dark:text-zinc-500'
                        }`}
                      >
                        {copied ? <Check className="h-3.5 w-3.5" /> : <Link2 className="h-3.5 w-3.5" />}
                      </button>
                    </div>
                  );
                })}
              </>
            )}
          </nav>
        </div>
      </aside>

      <div className="min-w-0 space-y-4">
        {!activeCategory && <h1 className="sr-only">Danh mục sản phẩm Tiệm Digital</h1>}

        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4.5 w-4.5 -translate-y-1/2 text-zinc-400" />
          <input
            type="text"
            value={searchText}
            onChange={(e) => handleSearchChange(e.target.value)}
            placeholder="Tìm sản phẩm, tài khoản AI, key bản quyền..."
            className="input-field h-11 rounded-2xl pl-11 pr-10"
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

        {activeCategory && activeMeta && ActiveIcon && (
          <section
            aria-label="Thông tin danh mục đang chọn"
            className="card-surface flex flex-col gap-3 p-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-4 sm:py-3.5"
          >
            <div className="flex min-w-0 items-center gap-3">
              {activeCategory.logoUrl ? (
                <img
                  src={activeCategory.logoUrl}
                  alt={activeCategory.name}
                  className="h-10 w-10 shrink-0 rounded-xl border border-zinc-200/80 bg-white object-cover dark:border-zinc-700/80 dark:bg-zinc-900"
                />
              ) : (
                <span
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${activeMeta.tintClass}`}
                >
                  <ActiveIcon className="h-5 w-5" />
                </span>
              )}
              <div className="min-w-0">
                <h1 className="truncate text-base font-bold text-zinc-950 sm:text-lg dark:text-zinc-50">
                  {activeCategory.name}
                </h1>
                {activeCategory.description && (
                  <p className="line-clamp-2 text-xs leading-relaxed text-zinc-600 sm:text-[13px] dark:text-zinc-400">
                    {activeCategory.description}
                  </p>
                )}
              </div>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopyCategoryUrl(activeCategory)}
                className="btn-secondary inline-flex h-9 cursor-pointer items-center gap-1.5 px-3 text-xs font-semibold"
              >
                {isActiveCopied ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                    Đã sao chép
                  </>
                ) : (
                  <>
                    <Link2 className="h-3.5 w-3.5" />
                    Sao chép link
                  </>
                )}
              </button>
              <Link
                to="/"
                className="inline-flex h-9 items-center px-2 text-xs font-semibold text-cyan-600 hover:underline dark:text-cyan-400"
              >
                Xem tất cả
              </Link>
            </div>
          </section>
        )}

        <section className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-3">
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

          <div className="flex items-center gap-2">
            {selectedCategory === '' && groupedProducts.length > 1 && (
              <button
                type="button"
                onClick={toggleAllGroups}
                className="btn-secondary inline-flex h-10 shrink-0 cursor-pointer items-center gap-1.5 px-3 text-xs"
              >
                {allCollapsed ? (
                  <>
                    <ChevronsUpDown className="h-3.5 w-3.5" />
                    Mở rộng tất cả
                  </>
                ) : (
                  <>
                    <ChevronsDownUp className="h-3.5 w-3.5" />
                    Thu gọn tất cả
                  </>
                )}
              </button>
            )}
            <select
              aria-label="Sắp xếp"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortKey)}
              className="input-field h-10 w-full sm:w-44"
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
          <div className={gridClass}>
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <div key={n} className="card-surface h-48 animate-pulse bg-zinc-200/40 dark:bg-zinc-900/70" />
            ))}
          </div>
        ) : visibleProducts.length === 0 ? (
          <div className="card-surface space-y-3 p-10 text-center sm:p-12">
            <p className="text-sm text-zinc-600 dark:text-zinc-400">
              {selectedCategory && !activeCategory
                ? 'Danh mục không tồn tại hoặc hiện chưa có sản phẩm.'
                : selectedCategory && !searchText.trim()
                  ? 'Danh mục này hiện chưa có sản phẩm.'
                  : 'Chưa tìm thấy sản phẩm phù hợp. Hãy thử đổi danh mục hoặc từ khóa.'}
            </p>
            {hasFilters && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="btn-secondary min-h-[40px] cursor-pointer px-4 py-2 text-xs"
              >
                {selectedCategory && (!activeCategory || !searchText.trim()) ? 'Xem tất cả' : 'Xóa bộ lọc'}
              </button>
            )}
          </div>
        ) : selectedCategory === '' ? (
          <div className="space-y-4">
            {groupedProducts.map((group) => {
              const { icon: Icon, tintClass } = getCategoryMeta(group.slug);
              const isCollapsed = Boolean(collapsedCategories[group.slug]);
              return (
                <section key={group.slug} className="space-y-3">
                  <button
                    type="button"
                    aria-expanded={!isCollapsed}
                    onClick={() => toggleCategoryGroup(group.slug)}
                    className="flex w-full cursor-pointer items-center gap-3 rounded-2xl border border-zinc-200/90 bg-white px-3.5 py-3 text-left transition-colors hover:border-cyan-500/40 hover:bg-zinc-50/80 sm:px-4 dark:border-zinc-800 dark:bg-zinc-900/80 dark:hover:border-cyan-400/35 dark:hover:bg-zinc-900"
                  >
                    {group.logoUrl ? (
                      <img
                        src={group.logoUrl}
                        alt={group.name}
                        className="h-9 w-9 shrink-0 rounded-xl border border-zinc-200/80 bg-white object-cover dark:border-zinc-700/80 dark:bg-zinc-900"
                      />
                    ) : (
                      <span
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${tintClass}`}
                      >
                        <Icon className="h-4.5 w-4.5" />
                      </span>
                    )}
                    <div className="min-w-0 flex-1">
                      <h2 className="text-sm font-semibold text-zinc-950 sm:text-base dark:text-zinc-50">
                        {group.name}
                      </h2>
                      {group.description && (
                        <p className="mt-0.5 hidden truncate text-xs text-zinc-500 sm:block dark:text-zinc-400">
                          {group.description}
                        </p>
                      )}
                    </div>
                    <ChevronDown
                      aria-hidden
                      className={`h-4.5 w-4.5 shrink-0 text-zinc-400 transition-transform duration-200 ${
                        isCollapsed ? '-rotate-90' : ''
                      }`}
                    />
                  </button>

                  {!isCollapsed && (
                    <div className={gridClass}>{group.products.map(renderProductCard)}</div>
                  )}
                </section>
              );
            })}
          </div>
        ) : (
          <div className={gridClass}>{visibleProducts.map(renderProductCard)}</div>
        )}
      </div>
    </div>
  );
}
