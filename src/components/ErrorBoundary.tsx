import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

/** Bắt lỗi hiển thị React toàn cục và hiển thị màn hình khôi phục theo theme hiện tại. */
export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : 'Đã xảy ra lỗi hiển thị.',
    };
  }

  componentDidCatch(error: unknown): void {
    console.error('Unhandled React render error', {
      error: error instanceof Error ? error.message : String(error),
    });
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-dvh items-center justify-center bg-slate-50 p-6 dark:bg-zinc-950">
          <div className="card-surface w-full max-w-md space-y-3 p-6 text-center">
            <h1 className="text-lg font-bold text-zinc-950 dark:text-zinc-100">
              Không thể hiển thị trang
            </h1>
            <p className="text-sm text-zinc-500 dark:text-zinc-400">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="btn-primary cursor-pointer px-4 py-2 text-sm"
            >
              Tải lại trang
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
