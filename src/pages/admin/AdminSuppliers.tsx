import React, { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../../lib/api.ts';
import { formatVnd } from '../../lib/format.ts';

interface SupplierRow {
  id: string;
  code: string;
  name: string;
  adapterKey: string;
  capabilityGroup: string;
  baseUrl: string;
  hasApiKey: boolean;
  balanceVnd: number;
  lowBalanceThresholdVnd: number;
  totalDelivered: number;
  warrantyClaims: number;
  defectRatePct: number;
  netWarrantyCostVnd: number;
}

interface AdapterMeta {
  adapterKey: string;
  capabilityGroup: string;
}

interface CatalogItem {
  externalProductId: string;
  name: string;
  costVnd: number;
  originalPrice: number;
  currency: string;
  stockCount: number | null;
  available: boolean;
}

export function AdminSuppliers() {
  const [suppliers, setSuppliers] = useState<SupplierRow[]>([]);
  const [adapters, setAdapters] = useState<AdapterMeta[]>([]);
  const [showAdd, setShowAdd] = useState(false);
  const [form, setForm] = useState({
    code: '',
    name: '',
    adapterKey: 'aitools',
    capabilityGroup: 'key_and_lookup',
    baseUrl: '',
    apiKey: '',
    lowBalanceThresholdVnd: '200000',
  });
  const [catalogView, setCatalogView] = useState<{ supplierName: string; items: CatalogItem[] } | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await apiRequest<{ suppliers: SupplierRow[]; registeredAdapters: AdapterMeta[] }>('/api/admin/suppliers');
    setSuppliers(res.suppliers);
    setAdapters(res.registeredAdapters);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    await apiRequest('/api/admin/suppliers', {
      method: 'POST',
      body: JSON.stringify({
        ...form,
        lowBalanceThresholdVnd: Number(form.lowBalanceThresholdVnd),
      }),
    });
    setShowAdd(false);
    setFeedback('Đã thêm nhà cung cấp (API key đã mã hóa AES-256-GCM).');
    await load();
  };

  const handleSyncNow = async () => {
    setError(null);
    const res = await apiRequest<{ syncedBalances: number; checkedProducts: number; pausedProducts: number }>(
      '/api/admin/suppliers/sync-now',
      { method: 'POST' },
    );
    setFeedback(`Đã đồng bộ ${res.syncedBalances} ví NCC, kiểm tra ${res.checkedProducts} SP (${res.pausedProducts} tạm dừng).`);
    await load();
  };

  const handleViewCatalog = async (s: SupplierRow) => {
    setError(null);
    try {
      const res = await apiRequest<{ supplier: { name: string }; items: CatalogItem[] }>(`/api/admin/suppliers/${s.id}/catalog`);
      setCatalogView({ supplierName: res.supplier.name, items: res.items });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được danh mục NCC');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-bold text-[#0F172A]">Nhà cung cấp ({adapters.length} adapter)</h1>
        <div className="flex gap-2">
          <button type="button" onClick={() => void handleSyncNow()} className="btn-secondary px-3 py-2 text-sm cursor-pointer">
            Đồng bộ giá ngay
          </button>
          <button type="button" onClick={() => setShowAdd((v) => !v)} className="btn-primary px-4 py-2 text-sm cursor-pointer">
            {showAdd ? 'Đóng' : 'Thêm NCC'}
          </button>
        </div>
      </div>

      {feedback && <div className="rounded-lg border border-[#B6DFD1] bg-[#EAF5F1] px-4 py-2 text-sm text-[#0B6E4F]">{feedback}</div>}
      {error && <div className="rounded-lg border border-[#F7C3C3] bg-[#FDEEEE] px-4 py-2 text-sm text-[#9B1C1C]">{error}</div>}

      {showAdd && (
        <form onSubmit={handleAdd} className="card-surface p-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <input required value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} placeholder="Mã NCC (VD: aitools)" className="input-field" />
          <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Tên hiển thị" className="input-field" />
          <select
            value={form.adapterKey}
            onChange={(e) => {
              const found = adapters.find((a) => a.adapterKey === e.target.value);
              setForm({
                ...form,
                adapterKey: e.target.value,
                capabilityGroup: found?.capabilityGroup ?? form.capabilityGroup,
              });
            }}
            className="input-field"
          >
            {adapters.map((a) => <option key={a.adapterKey} value={a.adapterKey}>{a.adapterKey} ({a.capabilityGroup})</option>)}
          </select>
          <input required value={form.baseUrl} onChange={(e) => setForm({ ...form, baseUrl: e.target.value })} placeholder="Base URL (https://...)" className="input-field" />
          <input type="password" value={form.apiKey} onChange={(e) => setForm({ ...form, apiKey: e.target.value })} placeholder="API Key (sẽ mã hóa AES-256-GCM)" className="input-field" />
          <input type="number" min={0} value={form.lowBalanceThresholdVnd} onChange={(e) => setForm({ ...form, lowBalanceThresholdVnd: e.target.value })} placeholder="Ngưỡng cảnh báo số dư (VNĐ)" className="input-field font-mono-num" />
          <div className="sm:col-span-2 flex justify-end">
            <button type="submit" className="btn-primary px-5 py-2 text-sm cursor-pointer">Lưu nhà cung cấp</button>
          </div>
        </form>
      )}

      <div className="card-surface overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="bg-[#F7F8FA] text-xs uppercase text-[#526075]">
            <tr>
              <th className="px-4 py-3">NCC</th>
              <th className="px-4 py-3">Nhóm chống trùng</th>
              <th className="px-4 py-3 text-right">Số dư</th>
              <th className="px-4 py-3 text-right">Tỷ lệ lỗi</th>
              <th className="px-4 py-3 text-right">Chi phí BH ròng</th>
              <th className="px-4 py-3"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#EFF2F6]">
            {suppliers.length === 0 ? (
              <tr><td colSpan={6} className="px-4 py-8 text-center text-[#526075]">Chưa cấu hình nhà cung cấp nào.</td></tr>
            ) : suppliers.map((s) => (
              <tr key={s.id}>
                <td className="px-4 py-3">
                  <div className="font-semibold text-[#0F172A]">{s.name}</div>
                  <div className="text-xs text-[#526075]">{s.code} · {s.hasApiKey ? 'Đã mã hóa key' : 'Chưa có key'}</div>
                </td>
                <td className="px-4 py-3 text-xs">{s.capabilityGroup}</td>
                <td className="px-4 py-3 text-right font-mono-num">{formatVnd(s.balanceVnd)}</td>
                <td className="px-4 py-3 text-right font-mono-num">{s.defectRatePct}%</td>
                <td className="px-4 py-3 text-right font-mono-num">{formatVnd(s.netWarrantyCostVnd)}</td>
                <td className="px-4 py-3 text-right">
                  <button type="button" onClick={() => void handleViewCatalog(s)} className="text-xs font-semibold text-[#0B6E4F] hover:underline cursor-pointer">
                    Danh mục
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {catalogView && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/40 p-4">
          <div className="card-surface max-h-[80vh] w-full max-w-3xl overflow-y-auto p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">Danh mục {catalogView.supplierName} ({catalogView.items.length} SP)</h3>
              <button type="button" onClick={() => setCatalogView(null)} className="btn-secondary px-3 py-1 text-xs cursor-pointer">Đóng</button>
            </div>
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F7F8FA] text-[#526075]">
                <tr>
                  <th className="px-3 py-2">ID</th>
                  <th className="px-3 py-2">Tên sản phẩm</th>
                  <th className="px-3 py-2 text-right">Giá vốn quy đổi</th>
                  <th className="px-3 py-2 text-right">Tồn kho</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFF2F6]">
                {catalogView.items.map((item) => (
                  <tr key={item.externalProductId}>
                    <td className="px-3 py-2 font-mono-num">{item.externalProductId}</td>
                    <td className="px-3 py-2">{item.name}</td>
                    <td className="px-3 py-2 text-right font-mono-num">{formatVnd(item.costVnd)} ({item.originalPrice} {item.currency})</td>
                    <td className="px-3 py-2 text-right font-mono-num">{item.stockCount ?? (item.available ? 'Còn' : 'Hết')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
