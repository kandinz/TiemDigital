import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
export {
  buildCategoryPath,
  buildCategoryUrl,
  isAccountNavPath,
  isFocusedCheckoutPath,
  isStorefrontNavPath,
  matchRoute,
} from './routeUtils.ts';

interface RouterContextValue {
  path: string;
  navigate: (to: string, replace?: boolean) => void;
}

const RouterContext = createContext<RouterContextValue>({
  path: '/',
  navigate: () => {},
});

/** Cung cấp trạng thái đường dẫn hiện tại và hàm điều hướng không tải lại trang. */
export function RouterProvider({ children }: { children: React.ReactNode }) {
  const [path, setPath] = useState<string>(() => window.location.pathname || '/');

  useEffect(() => {
    const onPopState = () => setPath(window.location.pathname || '/');
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback((to: string, replace = false) => {
    const current = `${window.location.pathname}${window.location.search}`;
    if (replace) {
      window.history.replaceState({}, '', to);
    } else if (to !== current) {
      window.history.pushState({}, '', to);
    }
    setPath(to.split('?')[0] || '/');
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  return <RouterContext.Provider value={{ path, navigate }}>{children}</RouterContext.Provider>;
}

/** Đọc trạng thái đường dẫn và hàm điều hướng từ RouterContext. */
export function useRouter() {
  return useContext(RouterContext);
}

/** Liên kết nội bộ dùng điều hướng phía client và hỗ trợ thuộc tính trợ năng. */
export function Link({
  to,
  className,
  title,
  role,
  'aria-current': ariaCurrent,
  'aria-label': ariaLabel,
  children,
  onClick,
}: {
  to: string;
  className?: string;
  title?: string;
  role?: React.AriaRole;
  'aria-current'?: React.AriaAttributes['aria-current'];
  'aria-label'?: string;
  children: React.ReactNode;
  onClick?: () => void;
}) {
  const { navigate } = useRouter();
  return (
    <a
      href={to}
      className={className}
      title={title}
      role={role}
      aria-current={ariaCurrent}
      aria-label={ariaLabel}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        onClick?.();
        navigate(to);
      }}
    >
      {children}
    </a>
  );
}
