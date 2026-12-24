import { RouteRecovery } from './RouteRecovery';
import { createBrowserRouter } from 'react-router-dom';
import { AccountPage } from './admin/AccountPage';
import { StaffDirectoryPage } from './admin/StaffDirectoryPage';
import { StaffGate } from './admin/StaffGate';
import { QrStart } from './QrStart';
import { TablePage } from './table/TablePage';
import { CheckoutPage } from './payments/CheckoutPage';
import { PaymentSuccessPage } from './payments/PaymentSuccessPage';
import { MenuPage as CustomerMenuPage } from './menu/MenuPage';
import { MenuPage as AdminMenuPage } from './admin/MenuPage';
import { DashboardPage } from './admin/DashboardPage';
import { TablesPage } from './admin/TablesPage';
import { PendingOrdersPage } from './admin/PendingOrdersPage';
import { TableDetailPage } from './admin/TableDetailPage';
import { SettingsPage } from './admin/SettingsPage';
import { KitchenPage } from './admin/KitchenPage';
import { PaymentReviewPage } from './admin/PaymentReviewPage';
import { ClosingPage } from './admin/ClosingPage';
import { ReportsPage } from './admin/ReportsPage';
import { TableActionsPage } from './admin/TableActionsPage';
const pages = [
  { path: '/', element: <QrStart /> },
  { path: '/table/:tableCode', element: <TablePage /> },
  { path: '/menu/:tableCode', element: <CustomerMenuPage /> },
  { path: '/checkout', element: <CheckoutPage /> },
  { path: '/checkout/success', element: <PaymentSuccessPage /> },
  { path: '/admin/account', element: <StaffGate><AccountPage /></StaffGate> },
  { path: '/admin/staff', element: <StaffGate><StaffDirectoryPage /></StaffGate> },
  { path: '/admin/dashboard', element: <StaffGate><DashboardPage /></StaffGate> },
  { path: '/admin/tables', element: <StaffGate><TablesPage /></StaffGate> },
  { path: '/admin/pending-orders', element: <StaffGate><PendingOrdersPage /></StaffGate> },
  { path: '/admin/settings', element: <StaffGate><SettingsPage /></StaffGate> },
  { path: '/admin/kitchen', element: <StaffGate><KitchenPage /></StaffGate> },
  { path: '/admin/payment-review', element: <StaffGate><PaymentReviewPage /></StaffGate> },
  { path: '/admin/closing', element: <StaffGate><ClosingPage /></StaffGate> },
  { path: '/admin/reports', element: <StaffGate><ReportsPage /></StaffGate> },
  { path: '/admin/table-actions', element: <StaffGate><TableActionsPage /></StaffGate> },
  { path: '/admin/tables/:tableId', element: <StaffGate><TableDetailPage /></StaffGate> },
  { path: '/admin/menu', element: <StaffGate><AdminMenuPage /></StaffGate> },
  { path: '/admin/menu/:itemId/edit', element: <StaffGate><AdminMenuPage /></StaffGate> },
  { path: '*', element: <RouteRecovery missing /> },
];
export const router = createBrowserRouter(pages.map(page => ({ ...page, errorElement: <RouteRecovery /> })));
