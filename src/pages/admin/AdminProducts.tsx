import React, { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../../lib/api.ts';
import { SALE_STATUS_LABELS, formatVnd } from '../../lib/format.ts';

interface AdminCategory {
  id: string;
  name: string;
  slug: string;
}

interface AdminOffer {
  id: string;
  supplierId: string;
  supplierName: string;
  supplierCode: string;
  externalProductId: string;
  priority: number;
  costVnd: number;
  stockCount: number | null;
}

interface AdminProduct {
  id: string;
  categoryId: string;
  categoryName: string;
  slug: string;
  name: string;
  shortDescription: string;
  description: string;
  fulfillmentMode: string;
  pricingMode: string;
  marginPct: number | null;
  costVnd: number;
  priceVnd: number;
  pendingCostVnd: number | null;
  saleStatus: string;
  pauseReason: string | null;
  warrantyType: string;
  warrantyDuration: number;
  warrantyTerms: string;
  customerInputRequired: boolean;
  customerInputLabel: string;
  customerInputPlaceholder: string;
  lowStockThreshold: number;
  stockAvailable: number;
  offers: AdminOffer[];
}

interface SupplierLite {
  id: string;
  code: string;
  name: string;
}

const EMPTY_FORM = {
  categoryId: '',
  slug: '',
  name: '',
  shortDescription: '',
  description: '',
  fulfillmentMode: 'stock',
  pricingMode: 'fixed',
  marginPct: '15',
  costVnd: '50000',
  priceVnd: '79000',
  saleStatus: 'active',
  warrantyType: 'days',
  warrantyDuration: '30',
  warrantyTerms: '',
  customerInputRequired: false,
  customerInputLabel: '',
  customerInputPlaceholder: '',
  lowStockThreshold: '5',
};

export function AdminProducts() {
  const [categories, setCategories] = useState<AdminCategory[]>([]);
  const [products, setProducts] = useState<AdminProduct[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierLite[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [offerProduct, setOfferProduct] = useState<AdminProduct | null>(null);
  const [newOffer, setNewOffer] = useState({ supplierId: '', externalProductId: '', priority: '1', costVnd: '0' });
  const [showCatForm, setShowCatForm] = useState(false);
  const [catForm, setCatForm] = useState({ name: '', slug: '', description: '', defaultMarginPct: '15' });
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [pRes, sRes] = await Promise.all([
      apiRequest<{ categories: AdminCategory[]; products: AdminProduct[] }>('/api/admin/products'),
      apiRequest<{ suppliers: SupplierLite[] }>('/api/admin/suppliers'),
    ]);
    setCategories(pRes.categories);
    setProducts(pRes.products);
    setSuppliers(sRes.suppliers);
    if (pRes.categories[0] && !form.categoryId) {
      setForm((prev) => ({ ...prev, categoryId: pRes.categories[0].id }));
    }
    if (sRes.suppliers[0] && !newOffer.supplierId) {
      setNewOffer((prev) => ({ ...prev, supplierId: sRes.suppliers[0].id }));
    }
    if (offerProduct) {
      const fresh = pRes.products.find((item) => item.id === offerProduct.id) ?? null;
      setOfferProduct(fresh);
    }
  }, [form.categoryId, newOffer.supplierId, offerProduct]);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openEdit = (p: AdminProduct) => {
    setEditingId(p.id);
    setForm({
      categoryId: p.categoryId,
      slug: p.slug,
      name: p.name,
      shortDescription: p.shortDescription,
      description: p.description,
      fulfillmentMode: p.fulfillmentMode,
      pricingMode: p.pricingMode,
      marginPct: p.marginPct !== null ? String(p.marginPct) : '15',
      costVnd: String(p.costVnd),
      priceVnd: String(p.priceVnd),
      saleStatus: p.saleStatus,
      warrantyType: p.warrantyType,
      warrantyDuration: String(p.warrantyDuration),
      warrantyTerms: p.warrantyTerms,
      customerInputRequired: p.customerInputRequired,
      customerInputLabel: p.customerInputLabel,
      customerInputPlaceholder: p.customerInputPlaceholder,
      lowStockThreshold: String(p.lowStockThreshold),
    });
    setShowForm(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    const body = {
      ...form,
      marginPct: form.pricingMode === 'auto_margin' ? Number(form.marginPct) : null,
      costVnd: Number(form.costVnd),
      priceVnd: Number(form.priceVnd),
      warrantyDuration: Number(form.warrantyDuration),
      lowStockThreshold: Number(form.lowStockThreshold),
    };
    try {
      if (editingId) {
        await apiRequest(`/api/admin/products/${editingId}`, { method: 'PUT', body: JSON.stringify(body) });
        setFeedback('Đã cập nhật sản phẩm.');
      } else {
        await apiRequest('/api/admin/products', { method: 'POST', body: JSON.stringify(body) });
        setFeedback('Đã tạo sản phẩm mới.');
      }
      setShowForm(false);
      setEditingId(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lưu sản phẩm thất bại');
    }
  };

  const handleApprovePrice = async (p: AdminProduct) => {
    setError(null);
    await apiRequest(`/api/admin/products/${p.id}/approve-price`, {
      method: 'POST',
      body: JSON.stringify({ costVnd: p.pendingCostVnd ?? p.costVnd, priceVnd: p.priceVnd }),
    });
    setFeedback(`Đã duyệt lại giá và mở bán ${p.name}.`);
    await load();
  };

  const handleAddOffer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!offerProduct) return;
    await apiRequest(`/api/admin/products/${offerProduct.id}/offers`, {
      method: 'POST',
      body: JSON.stringify({
        supplierId: newOffer.supplierId,
        externalProductId: newOffer.externalProductId.trim(),
        priority: Number(newOffer.priority),
        costVnd: Number(newOffer.costVnd),
        isActive: true,
      }),
    });
    setNewOffer((prev) => ({ ...prev, externalProductId: '' }));
    await load();
  };

  const handleDeleteOffer = async (productId: string, offerId: string) => {
    await apiRequest(`/api/admin/products/${productId}/offers/${offerId}`, { method: 'DELETE' });
    await load();
  };

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiRequest('/api/admin/products/categories', {
      method: 'POST',
      body: JSON.stringify({
        name: catForm.name,
        slug: catForm.slug,
        description: catForm.description,
        defaultMarginPct: Number(catForm.defaultMarginPct),
      }),
    });
    setShowCatForm(false);
    setCatForm({ name: '', slug: '', description: '', defaultMarginPct: '15' });
    setFeedback('Đã thêm danh mục mới.');
    await load();
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-bold text-[#0F172A]">Quản lý sản phẩm &amp; nguồn NCC</h1>
        <div className="flex gap-2">
          <button type="button" onClick={() => setShowCatForm((v) => !v)} className="btn-secondary px-3 py-2 text-sm cursor-pointer">
            + Danh mục
          </button>
          <button
            type="button"
            onClick={() => {
              setEditingId(null);
              setForm({ ...EMPTY_FORM, categoryId: categories[0]?.id ?? '' });
              setShowForm((v) => !v);
            }}
            className="btn-primary px-4 py-2 text-sm cursor-pointer"
          >
            {showForm ? 'Đóng' : 'Thêm sản phẩm'}
          </button>
        </div>
      </div>

      {feedback && <div className="rounded-lg border border-[#B6DFD1] bg-[#EAF5F1] px-4 py-2 text-sm text-[#0B6E4F]">{feedback}</div>}
      {error && <div className="rounded-lg border border-[#F7C3C3] bg-[#FDEEEE] px-4 py-2 text-sm text-[#9B1C1C]">{error}</div>}

      {showCatForm && (
        <form onSubmit={handleCreateCategory} className="card-surface p-4 grid grid-cols-1 gap-3 sm:grid-cols-4">
          <input required value={catForm.name} onChange={(e) => setCatForm({ ...catForm, name: e.target.value })} placeholder="Tên danh mục" className="input-field" />
          <input required value={catForm.slug} onChange={(e) => setCatForm({ ...catForm, slug: e.target.value })} placeholder="slug-danh-muc" className="input-field" />
          <input type="number" value={catForm.defaultMarginPct} onChange={(e) => setCatForm({ ...catForm, defaultMarginPct: e.target.value })} placeholder="% lãi mặc định" className="input-field font-mono-num" />
          <button type="submit" className="btn-primary px-4 py-2 text-sm cursor-pointer">Lưu danh mục</button>
        </form>
      )}

      {showForm && (
        <form onSubmit={handleSave} className="card-surface p-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <h2 className="sm:col-span-2 text-sm font-bold text-[#0F172A]">
            {editingId ? 'Chỉnh sửa sản phẩm' : 'Tạo sản phẩm mới'}
          </h2>
          <select value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })} className="input-field">
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Tên sản phẩm" className="input-field" />
          <input required value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value })} placeholder="slug-san-pham" className="input-field" />
          <input value={form.shortDescription} onChange={(e) => setForm({ ...form, shortDescription: e.target.value })} placeholder="Mô tả ngắn" className="input-field" />
          <textarea rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Mô tả chi tiết" className="input-field sm:col-span-2" />
          <select value={form.fulfillmentMode} onChange={(e) => setForm({ ...form, fulfillmentMode: e.target.value })} className="input-field">
            <option value="stock">Kho riêng</option>
            <option value="supplier">Tự động NCC</option>
            <option value="stock_then_supplier">Kho riêng trước, sau đó NCC</option>
            <option value="manual">Giao tay</option>
          </select>
          <select value={form.pricingMode} onChange={(e) => setForm({ ...form, pricingMode: e.target.value })} className="input-field">
            <option value="fixed">Giá cố định</option>
            <option value="auto_margin">Tự động theo % lãi</option>
          </select>
          <input type="number" min={0} value={form.costVnd} onChange={(e) => setForm({ ...form, costVnd: e.target.value })} placeholder="Giá vốn (VNĐ)" className="input-field font-mono-num" />
          <input type="number" min={0} max={100000000} value={form.priceVnd} onChange={(e) => setForm({ ...form, priceVnd: e.target.value })} placeholder="Giá bán (VNĐ)" className="input-field font-mono-num" />
          {form.pricingMode === 'auto_margin' && (
            <input type="number" min={0} max={500} value={form.marginPct} onChange={(e) => setForm({ ...form, marginPct: e.target.value })} placeholder="% lợi nhuận" className="input-field font-mono-num" />
          )}
          <select value={form.saleStatus} onChange={(e) => setForm({ ...form, saleStatus: e.target.value })} className="input-field">
            <option value="active">Đang bán</option>
            <option value="out_of_stock">Hết hàng</option>
            <option value="archived">Ẩn</option>
          </select>
          <select value={form.warrantyType} onChange={(e) => setForm({ ...form, warrantyType: e.target.value })} className="input-field">
            <option value="none">Không bảo hành</option>
            <option value="days">Theo ngày</option>
            <option value="months">Theo tháng</option>
            <option value="lifetime">Trọn đời</option>
          </select>
          <input type="number" min={0} value={form.warrantyDuration} onChange={(e) => setForm({ ...form, warrantyDuration: e.target.value })} placeholder="Số ngày/tháng BH" className="input-field font-mono-num" />
          <textarea rows={2} value={form.warrantyTerms} onChange={(e) => setForm({ ...form, warrantyTerms: e.target.value })} placeholder="Điều kiện bảo hành (sẽ chụp vào đơn khi khách mua)" className="input-field sm:col-span-2" />
          <label className="flex items-center gap-2 text-sm text-[#334155]">
            <input type="checkbox" checked={form.customerInputRequired} onChange={(e) => setForm({ ...form, customerInputRequired: e.target.checked })} />
            Cần khách nhập email/tài khoản riêng
          </label>
          {form.customerInputRequired && (
            <input value={form.customerInputLabel} onChange={(e) => setForm({ ...form, customerInputLabel: e.target.value })} placeholder="Nhãn ô nhập (VD: Email Canva)" className="input-field" />
          )}
          <div className="sm:col-span-2 flex justify-end gap-2">
            <button type="button" onClick={() => setShowForm(false)} className="btn-secondary px-4 py-2 text-sm cursor-pointer">Hủy</button>
            <button type="submit" className="btn-primary px-5 py-2 text-sm cursor-pointer">Lưu sản phẩm</button>
          </div>
        </form>
      )}

      <div className="card-surface overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="bg-[#F7F8FA] text-xs uppercase text-[#526075]">
            <tr>
              <th className="px-4 py-3">Sản phẩm</th>
              <th className="px-4 py-3 text-right">Giá vốn</th>
              <th className="px-4 py-3 text-right">Giá bán</th>
              <th className="px-4 py-3">Trạng thái</th>
              <th className="px-4 py-3 text-right">Thao tác</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#EFF2F6]">
            {products.map((p) => (
              <tr key={p.id}>
                <td className="px-4 py-3">
                  <div className="font-semibold text-[#0F172A]">{p.name}</div>
                  <div className="text-xs text-[#526075]">{p.categoryName} · {p.fulfillmentMode} · {p.offers.length} nguồn NCC · Kho: {p.stockAvailable}</div>
                  {p.pauseReason && (
                    <div className="mt-1 text-xs text-[#9A5104]">
                      {p.pauseReason}
                      {p.pendingCostVnd !== null && ` (giá vốn mới: ${formatVnd(p.pendingCostVnd)})`}
                    </div>
                  )}
                </td>
                <td className="px-4 py-3 text-right font-mono-num text-[#526075]">{formatVnd(p.costVnd)}</td>
                <td className="px-4 py-3 text-right font-mono-num font-semibold text-[#0F172A]">{formatVnd(p.priceVnd)}</td>
                <td className="px-4 py-3 text-xs">{SALE_STATUS_LABELS[p.saleStatus] ?? p.saleStatus}</td>
                <td className="px-4 py-3 text-right whitespace-nowrap space-x-2">
                  {(p.saleStatus === 'paused_price_anomaly' || p.saleStatus === 'paused_loss_risk') && (
                    <button type="button" onClick={() => void handleApprovePrice(p)} className="text-xs font-semibold text-[#0B6E4F] hover:underline cursor-pointer">
                      Duyệt giá
                    </button>
                  )}
                  <button type="button" onClick={() => setOfferProduct(p)} className="text-xs font-semibold text-[#334155] hover:underline cursor-pointer">
                    NCC ({p.offers.length})
                  </button>
                  <button type="button" onClick={() => openEdit(p)} className="text-xs font-semibold text-[#0B6E4F] hover:underline cursor-pointer">
                    Sửa
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {offerProduct && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/40 p-4">
          <div className="card-surface w-full max-w-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#0F172A]">Nguồn NCC: {offerProduct.name}</h3>
              <button type="button" onClick={() => setOfferProduct(null)} className="btn-secondary px-3 py-1 text-xs cursor-pointer">Đóng</button>
            </div>

            <div className="divide-y divide-[#EFF2F6] rounded-lg border border-[#E4E8EF]">
              {offerProduct.offers.length === 0 ? (
                <div className="p-4 text-xs text-[#526075]">Chưa gắn nguồn NCC nào.</div>
              ) : offerProduct.offers.map((offer) => (
                <div key={offer.id} className="flex items-center justify-between px-4 py-2.5 text-sm">
                  <div>
                    <span className="font-mono-num text-xs font-semibold text-[#0B6E4F]">#{offer.priority}</span>{' '}
                    <strong>{offer.supplierName}</strong> · mã SP: <span className="font-mono-num text-xs">{offer.externalProductId}</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-mono-num text-xs">{formatVnd(offer.costVnd)}</span>
                    <button type="button" onClick={() => void handleDeleteOffer(offerProduct.id, offer.id)} className="text-xs text-[#9B1C1C] hover:underline cursor-pointer">Xóa</button>
                  </div>
                </div>
              ))}
            </div>

            <form onSubmit={handleAddOffer} className="grid grid-cols-1 gap-2 sm:grid-cols-4">
              <select required value={newOffer.supplierId} onChange={(e) => setNewOffer({ ...newOffer, supplierId: e.target.value })} className="input-field">
                {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              <input required value={newOffer.externalProductId} onChange={(e) => setNewOffer({ ...newOffer, externalProductId: e.target.value })} placeholder="ID SP tại NCC" className="input-field" />
              <input required type="number" min={1} value={newOffer.priority} onChange={(e) => setNewOffer({ ...newOffer, priority: e.target.value })} placeholder="Ưu tiên" className="input-field font-mono-num" />
              <button type="submit" className="btn-primary px-3 py-2 text-sm cursor-pointer">Gắn nguồn</button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
