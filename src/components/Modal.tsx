import { X } from 'lucide-react';
import { useEffect, useId, useRef, type FormEventHandler, type ReactNode } from 'react';

type ModalSize = 'md' | 'lg' | 'xl';

const SIZE_CLASSES: Record<ModalSize, string> = {
  md: 'max-w-md',
  lg: 'max-w-2xl',
  xl: 'max-w-4xl',
};

interface ModalProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  onSubmit?: FormEventHandler<HTMLFormElement>;
  size?: ModalSize;
  dismissOnBackdrop?: boolean;
}

/** Kiểm tra tọa độ con trỏ có nằm ngoài khung hộp thoại (tức là trên vùng nền mờ) hay không. */
function isOutsideDialogRect(dialog: HTMLDialogElement, clientX: number, clientY: number): boolean {
  const rect = dialog.getBoundingClientRect();
  return clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom;
}

/** Hộp thoại dùng chung dạng bottom-sheet trên điện thoại và căn giữa trên PC, hỗ trợ cố định thanh hành động dưới đáy. */
export function Modal({
  title,
  onClose,
  children,
  footer,
  onSubmit,
  size = 'md',
  dismissOnBackdrop = true,
}: ModalProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const backdropDownRef = useRef(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog?.showModal) dialog.showModal();
    else dialog?.setAttribute('open', '');
    return () => dialog?.close?.();
  }, []);

  const shellClassName = 'flex max-h-[calc(92dvh-1px)] flex-col sm:max-h-[calc(90dvh-2px)]';
  const content = (
    <>
      <div aria-hidden className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-zinc-300 sm:hidden dark:bg-zinc-700" />
      <div className="flex shrink-0 items-center justify-between gap-4 border-b border-zinc-200/80 px-4 pt-3 pb-3 sm:px-6 sm:pt-5 sm:pb-4 dark:border-zinc-800/80">
        <h2 id={titleId} className="min-w-0 truncate text-base font-semibold">
          {title}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Đóng"
          className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <div
        className={`scrollbar-thin min-h-0 flex-initial overflow-y-auto overscroll-contain px-4 pt-4 sm:px-6 sm:pt-5 ${
          footer ? 'pb-4 sm:pb-5' : 'pb-[max(1rem,env(safe-area-inset-bottom))] sm:pb-6'
        }`}
      >
        {children}
      </div>
      {footer && (
        <div className="shrink-0 border-t border-zinc-200/80 bg-white px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6 sm:pt-4 sm:pb-4 dark:border-zinc-800/80 dark:bg-zinc-900">
          {footer}
        </div>
      )}
    </>
  );

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onPointerDown={(e) => {
        backdropDownRef.current =
          dismissOnBackdrop &&
          e.target === e.currentTarget &&
          (e.pointerType !== 'mouse' || e.button === 0) &&
          isOutsideDialogRect(e.currentTarget, e.clientX, e.clientY);
      }}
      onPointerCancel={() => {
        backdropDownRef.current = false;
      }}
      onClick={(e) => {
        const startedOnBackdrop = backdropDownRef.current;
        backdropDownRef.current = false;
        if (
          dismissOnBackdrop &&
          startedOnBackdrop &&
          e.detail > 0 &&
          e.target === e.currentTarget &&
          isOutsideDialogRect(e.currentTarget, e.clientX, e.clientY)
        ) {
          onClose();
        }
      }}
      className={`mt-auto mb-0 max-h-[92dvh] w-full overflow-hidden rounded-t-2xl rounded-b-none border border-b-0 border-zinc-200 bg-white p-0 text-zinc-950 shadow-2xl backdrop:bg-black/55 backdrop:backdrop-blur-[2px] sm:m-auto sm:max-h-[90dvh] sm:w-[calc(100%-2rem)] sm:rounded-2xl sm:border-b dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100 dark:backdrop:bg-black/75 ${SIZE_CLASSES[size]}`}
    >
      {onSubmit ? (
        <form onSubmit={onSubmit} className={shellClassName}>
          {content}
        </form>
      ) : (
        <div className={shellClassName}>{content}</div>
      )}
    </dialog>
  );
}
