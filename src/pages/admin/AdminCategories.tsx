import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Box,
  CheckCircle2,
  EyeOff,
  FolderTree,
  GripVertical,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import { LogoUploader } from '../../components/LogoUploader.tsx';
import { Modal } from '../../components/Modal.tsx';
import { apiRequest } from '../../lib/api.ts';
import { isSvgLogoUrl, slugifyVietnamese } from '../../lib/format.ts';
import { showError, showToast } from '../../lib/toast.ts';
import {
  ADMIN_CARD_CLASS,
  EmptyState,
  ListSearchInput,
  LoadError,
  Loading,
  PageHeader,
  ROW_BUTTON_CLASS,
  StatCard,
  Switch,
} from './adminParts.tsx';

interface ManagedCategory {
  id: string;
  slug: string;
  name: string;
  description: string;
  logoUrl: string;
  defaultMarginPct: number | null;
  sortOrder: number;
  isActive: boolean;
  productCount: number;
  createdAt: number;
  updatedAt: number;
}

const EMPTY_CATEGORY_FORM = {
  name: '',
  slug: '',
  description: '',
  logoUrl: '',
  defaultMarginPct: '15',
  sortOrder: '',
  isActive: true,
};

/** Trang quản lý danh mục sản phẩm: CRUD, bật/tắt hiển thị và kéo thả hoặc di chuyển vị trí ưu tiên. */
export function AdminCategories() {
  const [categories, setCategories] = useState<ManagedCategory[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [reordering, setReordering] = useState(false);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY_CATEGORY_FORM);
  const [saving, setSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<ManagedCategory | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await apiRequest<{ categories: ManagedCategory[] }>('/api/admin/categories');
      setCategories(res.categories);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được danh mục');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const isSearching = search.trim().length > 0;
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return categories;
    return categories.filter((cat) =>
      `${cat.name} ${cat.slug} ${cat.description}`.toLowerCase().includes(q),
    );
  }, [categories, search]);

  const summary = useMemo(() => {
    const active = categories.filter((cat) => cat.isActive).length;
    const hidden = categories.length - active;
    const totalProducts = categories.reduce((sum, cat) => sum + cat.productCount, 0);
    return { total: categories.length, active, hidden, totalProducts };
  }, [categories]);

  const commitReorder = async (nextList: ManagedCategory[]) => {
    const previous = categories;
    setCategories(nextList.map((item, idx) => ({ ...item, sortOrder: idx + 1 })));
    setReordering(true);
    try {
      await apiRequest('/api/admin/categories/reorder', {
        method: 'PUT',
        body: JSON.stringify({ orderedIds: nextList.map((item) => item.id) }),
      });
      showToast('Đã cập nhật thứ tự ưu tiên danh mục.');
    } catch (err) {
      setCategories(previous);
      showError(err);
      await load();
    } finally {
      setReordering(false);
    }
  };

  const handleMove = (index: number, delta: -1 | 1) => {
    if (isSearching || reordering) return;
    const targetIndex = index + delta;
    if (targetIndex < 0 || targetIndex >= categories.length) return;
    const nextList = [...categories];
    const [moved] = nextList.splice(index, 1);
    nextList.splice(targetIndex, 0, moved);
    void commitReorder(nextList);
  };

  const handleDrop = (targetId: string) => {
    setDragOverId(null);
    if (isSearching || reordering || !draggingId || draggingId === targetId) {
      setDraggingId(null);
      return;
    }
    const fromIndex = categories.findIndex((cat) => cat.id === draggingId);
    const toIndex = categories.findIndex((cat) => cat.id === targetId);
    setDraggingId(null);
    if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return;
    const nextList = [...categories];
    const [moved] = nextList.splice(fromIndex, 1);
    nextList.splice(toIndex, 0, moved);
    void commitReorder(nextList);
  };

  const handleToggleActive = async (cat: ManagedCategory) => {
    try {
      await apiRequest(`/api/admin/categories/${cat.id}`, {
        method: 'PUT',
        body: JSON.stringify({ isActive: !cat.isActive }),
      });
      setCategories((prev) =>
        prev.map((item) => (item.id === cat.id ? { ...item, isActive: !cat.isActive } : item)),
      );
      showToast(cat.isActive ? `Đã ẩn danh mục "${cat.name}".` : `Đã hiện danh mục "${cat.name}".`);
    } catch (err) {
      showError(err);
    }
  };

  const openCreate = () => {
    setEditingId(null);
    setForm({
      ...EMPTY_CATEGORY_FORM,
      sortOrder: String(categories.length + 1),
    });
    setFormOpen(true);
  };

  const openEdit = (cat: ManagedCategory) => {
    setEditingId(cat.id);
    setForm({
      name: cat.name,
      slug: cat.slug,
      description: cat.description,
      logoUrl: cat.logoUrl ?? '',
      defaultMarginPct: cat.defaultMarginPct !== null ? String(cat.defaultMarginPct) : '',
      sortOrder: String(cat.sortOrder),
      isActive: cat.isActive,
    });
    setFormOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const marginRaw = form.defaultMarginPct.trim();
      const sortRaw = form.sortOrder.trim();
      const payload = {
        name: form.name.trim(),
        slug: form.slug.trim(),
        description: form.description.trim(),
        logoUrl: form.logoUrl,
        defaultMarginPct: marginRaw === '' ? null : Number(marginRaw),
        ...(sortRaw === '' ? {} : { sortOrder: Number(sortRaw) }),
        isActive: form.isActive,
      };
      if (editingId) {
        await apiRequest(`/api/admin/categories/${editingId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        showToast('Đã cập nhật danh mục.');
      } else {
        await apiRequest('/api/admin/categories', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        showToast('Đã thêm danh mục mới.');
      }
      setFormOpen(false);
      await load();
    } catch (err) {
      showError(err);
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await apiRequest(`/api/admin/categories/${deleteTarget.id}`, { method: 'DELETE' });
      showToast(`Đã xóa danh mục "${deleteTarget.name}".`);
      setDeleteTarget(null);
      await load();
    } catch (err) {
      showError(err);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Quản lý danh mục"
        description="Tạo, sửa, ẩn/hiện và sắp xếp vị trí ưu tiên danh mục hiển thị trên cửa hàng."
      >
        <button
          type="button"
          onClick={openCreate}
          className="btn-primary inline-flex cursor-pointer items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm"
        >
          <Plus className="h-4 w-4" /> Thêm danh mục
        </button>
      </PageHeader>

      <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Tổng danh mục" value={String(summary.total)} icon={FolderTree} tone="active" />
        <StatCard label="Đang hiển thị" value={String(summary.active)} icon={CheckCircle2} tone="good" />
        <StatCard
          label="Đang ẩn"
          value={String(summary.hidden)}
          icon={EyeOff}
          tone={summary.hidden > 0 ? 'warning' : 'idle'}
        />
        <StatCard label="Tổng sản phẩm" value={String(summary.totalProducts)} icon={Box} tone="active" />
      </div>

      <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <ListSearchInput value={search} onChange={setSearch} placeholder="Tìm tên, slug danh mục..." />
        {isSearching ? (
          <p className="text-xs text-amber-700 dark:text-amber-300">
            Xóa từ khóa tìm kiếm để kéo thả hoặc đổi vị trí ưu tiên.
          </p>
        ) : (
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            Kéo thả hàng hoặc dùng nút ↑ ↓ để đổi vị trí ưu tiên hiển thị.
          </p>
        )}
      </div>

      {error && <LoadError message={error} onRetry={() => void load()} />}
      {loading && <Loading />}
      {!loading && !error && filtered.length === 0 && (
        <EmptyState message="Không có danh mục nào khớp tìm kiếm." />
      )}

      {!loading && !error && filtered.length > 0 && (
        <div className={`mt-4 overflow-hidden ${ADMIN_CARD_CLASS}`}>
          <div className="scrollbar-thin overflow-x-auto">
            <table
              className="w-full text-left text-sm [&_td:first-child]:pl-5 [&_td:last-child]:pr-5 [&_th:first-child]:pl-5 [&_th:last-child]:pr-5"
              style={{ minWidth: 760 }}
            >
              <thead className="border-b border-zinc-200 bg-zinc-50 text-xs text-zinc-500 dark:border-zinc-800 dark:bg-zinc-950/55 dark:text-zinc-400">
                <tr>
                  <th className="whitespace-nowrap py-3 pr-4 font-medium">Ưu tiên</th>
                  <th className="whitespace-nowrap py-3 pr-4 font-medium">Danh mục</th>
                  <th className="whitespace-nowrap py-3 pr-4 text-right font-medium">Sản phẩm</th>
                  <th className="whitespace-nowrap py-3 pr-4 text-right font-medium">Lãi mặc định</th>
                  <th className="whitespace-nowrap py-3 pr-4 text-center font-medium">Hiển thị</th>
                  <th className="whitespace-nowrap py-3 text-right font-medium">
                    <span className="sr-only">Thao tác</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200/70 dark:divide-zinc-800/80">
                {filtered.map((cat, idx) => {
                  const isDragging = draggingId === cat.id;
                  const isDragOver = dragOverId === cat.id && draggingId !== cat.id;
                  const disableReorder = isSearching || reordering;
                  return (
                    <tr
                      key={cat.id}
                      draggable={!disableReorder}
                      onDragStart={(e) => {
                        if (disableReorder) return;
                        setDraggingId(cat.id);
                        e.dataTransfer.effectAllowed = 'move';
                        e.dataTransfer.setData('text/plain', cat.id);
                      }}
                      onDragOver={(e) => {
                        if (disableReorder || !draggingId) return;
                        e.preventDefault();
                        e.dataTransfer.dropEffect = 'move';
                        if (dragOverId !== cat.id) setDragOverId(cat.id);
                      }}
                      onDragLeave={() => {
                        if (dragOverId === cat.id) setDragOverId(null);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        handleDrop(cat.id);
                      }}
                      onDragEnd={() => {
                        setDraggingId(null);
                        setDragOverId(null);
                      }}
                      className={`transition-colors hover:bg-zinc-50 dark:hover:bg-white/[0.035] ${
                        isDragging ? 'opacity-50' : ''
                      } ${isDragOver ? 'ring-2 ring-inset ring-cyan-500/40 bg-cyan-500/[0.04]' : ''}`}
                    >
                      <td className="whitespace-nowrap py-3.5 pr-4">
                        <div className="inline-flex items-center gap-1.5">
                          <span
                            title={disableReorder ? undefined : 'Kéo để sắp xếp'}
                            className={`text-zinc-400 ${disableReorder ? 'opacity-30' : 'cursor-grab active:cursor-grabbing'}`}
                          >
                            <GripVertical className="h-4 w-4" />
                          </span>
                          <span className="font-mono-num min-w-[2.25rem] rounded-md bg-cyan-500/10 px-1.5 py-0.5 text-center text-xs font-semibold text-cyan-700 dark:bg-cyan-400/15 dark:text-cyan-300">
                            #{isSearching ? cat.sortOrder : idx + 1}
                          </span>
                          <button
                            type="button"
                            aria-label={`Đưa ${cat.name} lên`}
                            title="Lên trên"
                            disabled={disableReorder || idx === 0}
                            onClick={() => handleMove(idx, -1)}
                            className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-zinc-200 bg-white text-zinc-600 transition-colors hover:border-zinc-300 hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-35 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            aria-label={`Đưa ${cat.name} xuống`}
                            title="Xuống dưới"
                            disabled={disableReorder || idx === filtered.length - 1}
                            onClick={() => handleMove(idx, 1)}
                            className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-zinc-200 bg-white text-zinc-600 transition-colors hover:border-zinc-300 hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-35 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                      <td className="py-3.5 pr-4">
                        <div className="flex items-center gap-3">
                          {cat.logoUrl ? (
                            <img
                              src={cat.logoUrl}
                              alt={cat.name}
                              className={`h-9 w-9 shrink-0 rounded-xl border border-zinc-200 bg-white dark:border-zinc-700 dark:bg-zinc-900 ${
                                isSvgLogoUrl(cat.logoUrl) ? 'object-contain p-1' : 'object-cover'
                              }`}
                            />
                          ) : (
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-zinc-200 bg-zinc-50 text-zinc-400 dark:border-zinc-800 dark:bg-zinc-900">
                              <FolderTree className="h-4 w-4" />
                            </span>
                          )}
                          <div className="min-w-0">
                            <div className="font-semibold text-zinc-950 dark:text-zinc-100">{cat.name}</div>
                            <div className="font-mono-num mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                              {cat.slug}
                            </div>
                            {cat.description && (
                              <div className="mt-0.5 max-w-md truncate text-xs text-zinc-500 dark:text-zinc-400">
                                {cat.description}
                              </div>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="font-mono-num py-3.5 pr-4 text-right text-xs font-medium">
                        {cat.productCount}
                      </td>
                      <td className="font-mono-num py-3.5 pr-4 text-right text-xs text-zinc-600 dark:text-zinc-300">
                        {cat.defaultMarginPct ?? 15}%
                      </td>
                      <td className="py-3.5 pr-4 text-center">
                        <Switch
                          checked={cat.isActive}
                          label={cat.isActive ? `Ẩn ${cat.name}` : `Hiện ${cat.name}`}
                          onChange={() => void handleToggleActive(cat)}
                        />
                      </td>
                      <td className="whitespace-nowrap py-3.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button type="button" onClick={() => openEdit(cat)} className={ROW_BUTTON_CLASS}>
                            <Pencil className="h-3.5 w-3.5" /> Sửa
                          </button>
                          <button
                            type="button"
                            disabled={cat.productCount > 0}
                            title={
                              cat.productCount > 0
                                ? `Không thể xóa khi còn ${cat.productCount} sản phẩm`
                                : 'Xóa danh mục'
                            }
                            onClick={() => setDeleteTarget(cat)}
                            className="inline-flex cursor-pointer items-center justify-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-600 transition-colors hover:border-red-300 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-red-900/60 dark:bg-zinc-900 dark:text-red-400 dark:hover:bg-red-500/10"
                          >
                            <Trash2 className="h-3.5 w-3.5" /> Xóa
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {formOpen && (
        <Modal
          title={editingId ? 'Chỉnh sửa danh mục' : 'Thêm danh mục mới'}
          onClose={() => setFormOpen(false)}
          size="md"
          onSubmit={handleSave}
          footer={
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="btn-secondary cursor-pointer px-4 py-2 text-sm"
              >
                Hủy
              </button>
              <button type="submit" disabled={saving} className="btn-primary cursor-pointer px-5 py-2 text-sm">
                {saving ? 'Đang lưu...' : editingId ? 'Cập nhật' : 'Thêm danh mục'}
              </button>
            </div>
          }
        >
          <div className="space-y-3.5">
            <LogoUploader
              value={form.logoUrl}
              onChange={(url) => setForm((prev) => ({ ...prev, logoUrl: url }))}
              label="Ảnh logo danh mục"
              fallbackIcon={FolderTree}
            />
            <div className="space-y-1">
              <label className="text-xs font-medium text-zinc-500">Tên danh mục</label>
              <input
                required
                minLength={2}
                value={form.name}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    name: e.target.value,
                    slug: editingId ? prev.slug : slugifyVietnamese(e.target.value),
                  }))
                }
                placeholder="VD: AI & Công cụ làm việc"
                className="input-field"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-zinc-500">Slug URL</label>
              <input
                required
                minLength={2}
                value={form.slug}
                onChange={(e) => setForm({ ...form, slug: e.target.value })}
                placeholder="ai-cong-cu"
                className="input-field font-mono-num"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-zinc-500">Mô tả ngắn</label>
              <textarea
                rows={2}
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                placeholder="Hiển thị trên nhóm danh mục ở cửa hàng"
                className="input-field"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-medium text-zinc-500">Lãi mặc định (%)</label>
                <input
                  type="number"
                  min={0}
                  max={500}
                  step="0.1"
                  value={form.defaultMarginPct}
                  onChange={(e) => setForm({ ...form, defaultMarginPct: e.target.value })}
                  placeholder="15"
                  className="input-field font-mono-num"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-zinc-500">Thứ tự ưu tiên</label>
                <input
                  type="number"
                  min={0}
                  max={1000}
                  value={form.sortOrder}
                  onChange={(e) => setForm({ ...form, sortOrder: e.target.value })}
                  placeholder="Tự động"
                  className="input-field font-mono-num"
                />
              </div>
            </div>
            <label className="flex items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300">
              <input
                type="checkbox"
                checked={form.isActive}
                onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
              />
              Hiển thị danh mục này trên cửa hàng
            </label>
          </div>
        </Modal>
      )}

      {deleteTarget && (
        <Modal
          title="Xác nhận xóa danh mục"
          onClose={() => setDeleteTarget(null)}
          size="md"
          footer={
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="btn-secondary cursor-pointer px-4 py-2 text-sm"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="btn-danger cursor-pointer px-4 py-2 text-sm"
              >
                {deleting ? 'Đang xóa...' : 'Xóa danh mục'}
              </button>
            </div>
          }
        >
          <p className="text-sm text-zinc-700 dark:text-zinc-300">
            Bạn có chắc chắn muốn xóa danh mục <strong>{deleteTarget.name}</strong>? Hành động này không thể hoàn tác.
          </p>
        </Modal>
      )}
    </>
  );
}
