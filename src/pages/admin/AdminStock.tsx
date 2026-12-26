import React, { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../../lib/api.ts';

interface StockSummary {
  productId: string;
  productName: string;
  fulfillmentMode: string;
  lowStockThreshold: number;
  availableCount: number;
  soldCount: number;
  isLowStock: boolean;
}

export function AdminStock() {
  const [summary, setSummary] = useState<StockSummary[]>([]);
  const [productId, setProductId] = useState('');
  const [costVnd, setCostVnd] = useState('0');
  const [linesText, setLinesText] = useState('');
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await apiRequest<{ summary: StockSummary[] }>('/api/admin/stock');
    setSummary(res.summary);
    if (res.summary[0] && !productId) setProductId(res.summary[0].productId);
  }, [productId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleImport = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage(null);
    const res = await apiRequest<{ importedCount: number }>('/api/admin/stock/import', {
      method: 'POST',
      body: JSON.stringify({ productId, costVnd: Number(costVnd), linesText }),
    });
    setMessage(`Đã nhập mã hóa ${res.importedCount} món vào kho.`);
    setLinesText('');
    await load();
  };

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-bold text-[#0F172A]">Kho tài khoản / key (AES-256-GCM)</h1>

      <form onSubmit={handleImport} className="card-surface p-5 space-y-3">
        <h2 className="text-sm font-semibold text-[#0F172A]">Nhập kho hàng loạt</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <select value={productId} onChange={(e) => setProductId(e.target.value)} className="input-field">
            {summary.map((item) => (
              <option key={item.productId} value={item.productId}>{item.productName}</option>
            ))}
          </select>
          <input type="number" min={0} value={costVnd} onChange={(e) => setCostVnd(e.target.value)} placeholder="Giá vốn mỗi món (VNĐ)" className="input-field font-mono-num" />
        </div>
        <textarea
          required
          rows={5}
          value={linesText}
          onChange={(e) => setLinesText(e.target.value)}
          placeholder="Mỗi dòng một tài khoản hoặc key bản quyền..."
          className="input-field font-mono-num text-xs"
        />
        {message && <p className="text-xs font-medium text-[#0B6E4F]">{message}</p>}
        <button type="submit" className="btn-primary px-4 py-2 text-sm cursor-pointer">Mã hóa &amp; nhập kho</button>
      </form>

      <div className="card-surface overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="bg-[#F7F8FA] text-xs uppercase text-[#526075]">
            <tr>
              <th className="px-4 py-3">Sản phẩm</th>
              <th className="px-4 py-3 text-right">Còn sẵn</th>
              <th className="px-4 py-3 text-right">Đã bán</th>
              <th className="px-4 py-3 text-right">Ngưỡng cảnh báo</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#EFF2F6]">
            {summary.map((row) => (
              <tr key={row.productId}>
                <td className="px-4 py-3 font-medium text-[#0F172A]">{row.productName}</td>
                <td className={`px-4 py-3 text-right font-mono-num font-semibold ${row.isLowStock ? 'text-[#9B1C1C]' : 'text-[#0B6E4F]'}`}>
                  {row.availableCount}
                </td>
                <td className="px-4 py-3 text-right font-mono-num text-[#526075]">{row.soldCount}</td>
                <td className="px-4 py-3 text-right font-mono-num text-[#526075]">{row.lowStockThreshold}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
