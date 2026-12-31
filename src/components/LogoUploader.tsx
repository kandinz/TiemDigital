import React, { useRef, useState } from 'react';
import { ImagePlus, Trash2, Upload, type LucideIcon } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import { isSvgLogoUrl } from '../lib/format.ts';
import { showError, showToast } from '../lib/toast.ts';

interface LogoUploaderProps {
  value: string;
  onChange: (url: string) => void;
  label?: string;
  hint?: string;
  fallbackIcon?: LucideIcon;
}

/** Component tải ảnh logo PNG/JPEG/WebP/GIF/SVG lên KV công khai và hiển thị xem trước. */
export function LogoUploader({
  value,
  onChange,
  label = 'Ảnh logo',
  hint = 'PNG, JPG, WebP, GIF hoặc SVG (tối đa 2 MB).',
  fallbackIcon: FallbackIcon = ImagePlus,
}: LogoUploaderProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await apiRequest<{ ok: boolean; url: string }>('/api/admin/media/upload', {
        method: 'POST',
        body: fd,
      });
      onChange(res.url);
      showToast('Đã tải ảnh logo thành công.');
    } catch (err) {
      showError(err);
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-1.5">
      <label className="text-xs font-medium text-zinc-500">{label}</label>
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-zinc-200 bg-zinc-50/80 p-3 dark:border-zinc-800 dark:bg-zinc-950/60">
        {value ? (
          <img
            src={value}
            alt={label}
            className={`h-14 w-14 shrink-0 rounded-xl border border-zinc-200 bg-white dark:border-zinc-700 dark:bg-zinc-900 ${
              isSvgLogoUrl(value) ? 'object-contain p-1.5' : 'object-cover'
            }`}
          />
        ) : (
          <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl border border-dashed border-zinc-300 bg-white text-zinc-400 dark:border-zinc-700 dark:bg-zinc-900">
            <FallbackIcon className="h-6 w-6" />
          </div>
        )}

        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={inputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml,.svg"
              onChange={(e) => void handleFileChange(e)}
              className="hidden"
            />
            <button
              type="button"
              disabled={uploading}
              onClick={() => inputRef.current?.click()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 transition-colors hover:border-cyan-500/60 hover:text-zinc-950 disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:border-cyan-400/60"
            >
              <Upload className="h-3.5 w-3.5" />
              {uploading ? 'Đang tải...' : value ? 'Đổi ảnh logo' : 'Tải ảnh logo'}
            </button>
            {value && (
              <button
                type="button"
                disabled={uploading}
                onClick={() => onChange('')}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-600 transition-colors hover:bg-red-50 disabled:opacity-50 dark:border-red-900/60 dark:bg-zinc-900 dark:text-red-400 dark:hover:bg-red-500/10"
              >
                <Trash2 className="h-3.5 w-3.5" /> Xóa ảnh
              </button>
            )}
          </div>
          <p className="text-[11px] text-zinc-500 dark:text-zinc-400">{hint}</p>
        </div>
      </div>
    </div>
  );
}
