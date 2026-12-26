import { useEffect, useState } from 'react';
import { Search, ShieldCheck, Zap, Clock, ArrowRight } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import { FULFILLMENT_LABELS, formatVnd, formatWarrantySummary } from '../lib/format.ts';
import { Link } from '../lib/router.tsx';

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
}

export function StorefrontPage() {
  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<ProductSummary[]>([]);
  const [selectedCategory, setSelectedCategory] = useState('');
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

  return (
    <div className="space-y-6">
      <section className="card-surface p-5 sm:p-7">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl space-y-2">
            <h1 className="text-2xl font-bold tracking-tight text-[#0F172A] sm:text-3xl">
              Quầy sản phẩm số &amp; bản quyền rõ ràng giá, rõ hạn bảo hành
            </h1>
            <p className="text-sm text-[#526075] sm:text-base">
              Thanh toán bằng số dư ví hoặc chuyển khoản Nam A Bank VietQR nhận mã tự động. Mọi sự cố đơn hàng và bảo hành đều được theo dõi qua ticket riêng.
            </p>
          </div>
          <div className="grid grid-cols-3 gap-3 text-xs text-[#526075] sm:text-sm">
            <div className="rounded-lg bg-[#F7F8FA] px-3 py-2 border border-[#E4E8EF]">
              <Zap className="mb-1 h-4 w-4 text-[#0B6E4F]" />
              <div className="font-semibold text-[#0F172A]">Nhận mã nhanh</div>
            </div>
            <div className="rounded-lg bg-[#F7F8FA] px-3 py-2 border border-[#E4E8EF]">
              <ShieldCheck className="mb-1 h-4 w-4 text-[#0B6E4F]" />
              <div className="font-semibold text-[#0F172A]">Sổ cái bất biến</div>
            </div>
            <div className="rounded-lg bg-[#F7F8FA] px-3 py-2 border border-[#E4E8EF]">
              <Clock className="mb-1 h-4 w-4 text-[#0B6E4F]" />
              <div className="font-semibold text-[#0F172A]">Bảo hành từng món</div>
            </div>
          </div>
        </div>
      </section>

      <section className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setSelectedCategory('')}
            className={`rounded-full px-3.5 py-1.5 text-sm font-medium border transition-colors cursor-pointer ${
              selectedCategory === ''
                ? 'bg-[#0F172A] text-white border-[#0F172A]'
                : 'bg-white text-[#526075] border-[#E4E8EF] hover:border-[#0F172A]'
            }`}
          >
            Tất cả
          </button>
          {categories.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setSelectedCategory(cat.slug)}
              className={`rounded-full px-3.5 py-1.5 text-sm font-medium border transition-colors cursor-pointer ${
                selectedCategory === cat.slug
                  ? 'bg-[#0F172A] text-white border-[#0F172A]'
                  : 'bg-white text-[#526075] border-[#E4E8EF] hover:border-[#0F172A]'
              }`}
            >
              {cat.name}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
          <input
            type="text"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder="Tìm sản phẩm..."
            className="input-field pl-9"
          />
        </div>
      </section>

      {error && (
        <div className="rounded-lg border border-[#F7C3C3] bg-[#FDEEEE] px-4 py-3 text-sm text-[#9B1C1C]">
          {error}
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3].map((n) => (
            <div key={n} className="card-surface h-48 animate-pulse bg-white" />
          ))}
        </div>
      ) : products.length === 0 ? (
        <div className="card-surface p-10 text-center text-sm text-[#526075]">
          Chưa tìm thấy sản phẩm phù hợp. Hãy thử đổi danh mục hoặc từ khóa.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {products.map((product) => {
            const available = product.saleStatus === 'active';
            return (
              <Link
                key={product.id}
                to={`/products/${product.slug}`}
                className="card-surface group flex flex-col justify-between p-5 transition-colors hover:border-[#0B6E4F]"
              >
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-[#526075]">{product.categoryName}</span>
                    <span
                      className={`rounded-full px-2.5 py-0.5 font-medium border ${
                        available
                          ? 'bg-[#EAF5F1] text-[#0B6E4F] border-[#B6DFD1]'
                          : 'bg-[#FEF4E6] text-[#9A5104] border-[#F6D7A8]'
                      }`}
                    >
                      {available ? FULFILLMENT_LABELS[product.fulfillmentMode] ?? 'Đang bán' : 'Tạm ngừng'}
                    </span>
                  </div>
                  <h2 className="text-base font-semibold text-[#0F172A] group-hover:text-[#0B6E4F] transition-colors">
                    {product.name}
                  </h2>
                  <p className="text-sm text-[#526075] line-clamp-2">{product.shortDescription}</p>
                </div>

                <div className="mt-5 flex items-end justify-between border-t border-[#EFF2F6] pt-3.5">
                  <div>
                    <div className="font-mono-num text-lg font-semibold text-[#0F172A]">
                      {formatVnd(product.priceVnd)}
                    </div>
                    <div className="text-xs text-[#526075]">
                      {formatWarrantySummary(product.warrantyType, product.warrantyDuration)}
                    </div>
                  </div>
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#0B6E4F]">
                    Xem chi tiết
                    <ArrowRight className="h-3.5 w-3.5" />
                  </span>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
