import { useEffect } from 'react';
import { Layout } from './components/Layout.tsx';
import { Toaster } from './components/Toaster.tsx';
import { AuthProvider, useAuth } from './lib/authContext.tsx';
import { consumeReturnPath } from './lib/returnPath.ts';
import { RouterProvider, matchRoute, useRouter } from './lib/router.tsx';
import { ThemeProvider } from './lib/themeContext.tsx';
import { AccountPage } from './pages/AccountPage.tsx';
import { AuthPage } from './pages/AuthPage.tsx';
import { LegalPage } from './pages/LegalPages.tsx';
import { OrderDetailPage } from './pages/OrderDetailPage.tsx';
import { OrdersPage } from './pages/OrdersPage.tsx';
import { PaymentWaitingPage } from './pages/PaymentWaitingPage.tsx';
import { ProductDetailPage } from './pages/ProductDetailPage.tsx';
import { StorefrontPage } from './pages/StorefrontPage.tsx';
import { TicketDetailPage } from './pages/TicketDetailPage.tsx';
import { TicketsPage } from './pages/TicketsPage.tsx';
import { WalletPage } from './pages/WalletPage.tsx';
import { AdminAudit } from './pages/admin/AdminAudit.tsx';
import { AdminCategories } from './pages/admin/AdminCategories.tsx';
import { AdminDashboard } from './pages/admin/AdminDashboard.tsx';
import { AdminFinance } from './pages/admin/AdminFinance.tsx';
import { AdminLayout } from './pages/admin/AdminLayout.tsx';
import { AdminOrders } from './pages/admin/AdminOrders.tsx';
import { AdminPayments } from './pages/admin/AdminPayments.tsx';
import { AdminProducts } from './pages/admin/AdminProducts.tsx';
import { AdminSettings } from './pages/admin/AdminSettings.tsx';
import { AdminStock } from './pages/admin/AdminStock.tsx';
import { AdminSupplierPurchases } from './pages/admin/AdminSupplierPurchases.tsx';
import { AdminSuppliers } from './pages/admin/AdminSuppliers.tsx';
import { AdminTickets } from './pages/admin/AdminTickets.tsx';
import { AdminUsers } from './pages/admin/AdminUsers.tsx';

function AdminRoutes({ path }: { path: string }) {
  if (path === '/admin/orders') return <AdminOrders />;
  if (path === '/admin/categories') return <AdminCategories />;
  if (path === '/admin/products') return <AdminProducts />;
  if (path === '/admin/stock') return <AdminStock />;
  if (path === '/admin/suppliers') return <AdminSuppliers />;
  if (path === '/admin/supplier-purchases') return <AdminSupplierPurchases />;
  if (path === '/admin/users') return <AdminUsers />;
  if (path === '/admin/payments') return <AdminPayments />;
  if (path === '/admin/finance') return <AdminFinance />;
  if (path === '/admin/tickets') return <AdminTickets />;
  if (path === '/admin/audit') return <AdminAudit />;
  if (path === '/admin/settings') return <AdminSettings />;
  return <AdminDashboard />;
}

function StorefrontRoutes({ path }: { path: string }) {
  if (path === '/') return <StorefrontPage categorySlug="" />;
  if (path === '/auth') return <AuthPage />;
  if (path === '/account') return <AccountPage />;
  if (path === '/wallet') return <WalletPage />;
  if (path === '/orders') return <OrdersPage />;
  if (path === '/tickets') return <TicketsPage />;
  if (path === '/legal/terms') return <LegalPage section="terms" />;
  if (path === '/legal/privacy') return <LegalPage section="privacy" />;
  if (path === '/legal/warranty') return <LegalPage section="warranty" />;

  const categoryMatch = matchRoute('/categories/:slug', path);
  if (categoryMatch) return <StorefrontPage categorySlug={categoryMatch.slug} />;

  const productMatch = matchRoute('/products/:slug', path);
  if (productMatch) return <ProductDetailPage slug={productMatch.slug} />;

  const payMatch = matchRoute('/pay/:id', path);
  if (payMatch) return <PaymentWaitingPage intentId={payMatch.id} />;

  const orderMatch = matchRoute('/orders/:id', path);
  if (orderMatch) return <OrderDetailPage orderId={orderMatch.id} />;

  const ticketMatch = matchRoute('/tickets/:id', path);
  if (ticketMatch) return <TicketDetailPage ticketId={ticketMatch.id} />;

  return <StorefrontPage categorySlug="" />;
}

function RouteSwitch() {
  const { path, navigate } = useRouter();
  const { user, loading } = useAuth();

  useEffect(() => {
    if (!loading && user && path === '/') {
      const returnPath = consumeReturnPath();
      if (returnPath) {
        navigate(returnPath, true);
      }
    }
  }, [loading, user, path, navigate]);

  if (path === '/admin' || path.startsWith('/admin/')) {
    return (
      <AdminLayout>
        <AdminRoutes path={path} />
      </AdminLayout>
    );
  }
  return (
    <Layout>
      <StorefrontRoutes path={path} />
    </Layout>
  );
}

/** Gốc ứng dụng kết nối Theme, Router, Auth và hệ thống Toast. */
export function App() {
  return (
    <ThemeProvider>
      <RouterProvider>
        <AuthProvider>
          <RouteSwitch />
          <Toaster />
        </AuthProvider>
      </RouterProvider>
    </ThemeProvider>
  );
}

export default App;
