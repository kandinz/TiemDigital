import { Layout } from './components/Layout.tsx';
import { AuthProvider } from './lib/authContext.tsx';
import { CartProvider } from './lib/cartContext.tsx';
import { RouterProvider, matchRoute, useRouter } from './lib/router.tsx';
import { AccountPage } from './pages/AccountPage.tsx';
import { AuthPage } from './pages/AuthPage.tsx';
import { CartPage } from './pages/CartPage.tsx';
import { LegalPage } from './pages/LegalPages.tsx';
import { OrderDetailPage } from './pages/OrderDetailPage.tsx';
import { OrdersPage } from './pages/OrdersPage.tsx';
import { PaymentWaitingPage } from './pages/PaymentWaitingPage.tsx';
import { ProductDetailPage } from './pages/ProductDetailPage.tsx';
import { StorefrontPage } from './pages/StorefrontPage.tsx';
import { TicketDetailPage } from './pages/TicketDetailPage.tsx';
import { TicketsPage } from './pages/TicketsPage.tsx';
import { WalletPage } from './pages/WalletPage.tsx';
import { AdminDashboard } from './pages/admin/AdminDashboard.tsx';
import { AdminFinance } from './pages/admin/AdminFinance.tsx';
import { AdminLayout } from './pages/admin/AdminLayout.tsx';
import { AdminOrders } from './pages/admin/AdminOrders.tsx';
import { AdminPayments } from './pages/admin/AdminPayments.tsx';
import { AdminProducts } from './pages/admin/AdminProducts.tsx';
import { AdminStock } from './pages/admin/AdminStock.tsx';
import { AdminSuppliers } from './pages/admin/AdminSuppliers.tsx';
import { AdminTickets } from './pages/admin/AdminTickets.tsx';

function RouteSwitch() {
  const { path } = useRouter();

  if (path === '/') return <StorefrontPage />;
  if (path === '/auth') return <AuthPage />;
  if (path === '/cart') return <CartPage />;
  if (path === '/account') return <AccountPage />;
  if (path === '/wallet') return <WalletPage />;
  if (path === '/orders') return <OrdersPage />;
  if (path === '/tickets') return <TicketsPage />;
  if (path === '/legal/terms') return <LegalPage section="terms" />;
  if (path === '/legal/privacy') return <LegalPage section="privacy" />;
  if (path === '/legal/warranty') return <LegalPage section="warranty" />;

  const productMatch = matchRoute('/products/:slug', path);
  if (productMatch) return <ProductDetailPage slug={productMatch.slug} />;

  const payMatch = matchRoute('/pay/:id', path);
  if (payMatch) return <PaymentWaitingPage intentId={payMatch.id} />;

  const orderMatch = matchRoute('/orders/:id', path);
  if (orderMatch) return <OrderDetailPage orderId={orderMatch.id} />;

  const ticketMatch = matchRoute('/tickets/:id', path);
  if (ticketMatch) return <TicketDetailPage ticketId={ticketMatch.id} />;

  if (path === '/admin') return <AdminLayout><AdminDashboard /></AdminLayout>;
  if (path === '/admin/tickets') return <AdminLayout><AdminTickets /></AdminLayout>;
  if (path === '/admin/orders') return <AdminLayout><AdminOrders /></AdminLayout>;
  if (path === '/admin/products') return <AdminLayout><AdminProducts /></AdminLayout>;
  if (path === '/admin/stock') return <AdminLayout><AdminStock /></AdminLayout>;
  if (path === '/admin/payments') return <AdminLayout><AdminPayments /></AdminLayout>;
  if (path === '/admin/suppliers') return <AdminLayout><AdminSuppliers /></AdminLayout>;
  if (path === '/admin/finance') return <AdminLayout><AdminFinance /></AdminLayout>;

  return <StorefrontPage />;
}

export function App() {
  return (
    <RouterProvider>
      <AuthProvider>
        <CartProvider>
          <Layout>
            <RouteSwitch />
          </Layout>
        </CartProvider>
      </AuthProvider>
    </RouterProvider>
  );
}

export default App;
