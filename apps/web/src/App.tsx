import { lazy, Suspense, useEffect, type ReactElement } from "react";
import { useAuthStore } from "./lib/auth-store.js";
import { matchPublicSitePath, matchQrOrderPath, navigate, useRoute } from "./lib/router.js";

/**
 * P2-42: each screen is its own chunk, loaded only when its own path is
 * actually reached. Section 4 names this one app's eventual audiences as
 * QR menu, public site, Super Admin, and restaurant/branch admin — a
 * handful of very different people who should never have to download
 * each other's screens just because they share a process. Lazy per path
 * (not a routing framework's own code-splitting convention) fits this
 * hand-rolled router's own "grow deliberately" philosophy (lib/router.ts).
 * `.then((m) => ({ default: m.X }))` because every page here is a named
 * export, not a default one — `React.lazy` only accepts the latter.
 */
const LoginPage = lazy(() => import("./pages/LoginPage.js").then((m) => ({ default: m.LoginPage })));
const SignupPage = lazy(() => import("./pages/SignupPage.js").then((m) => ({ default: m.SignupPage })));
const SuperAdminLoginPage = lazy(() => import("./pages/SuperAdminLoginPage.js").then((m) => ({ default: m.SuperAdminLoginPage })));
const SuperAdminPage = lazy(() => import("./pages/SuperAdminPage.js").then((m) => ({ default: m.SuperAdminPage })));
const DashboardPage = lazy(() => import("./pages/DashboardPage.js").then((m) => ({ default: m.DashboardPage })));
const MenuCatalogPage = lazy(() => import("./pages/MenuCatalogPage.js").then((m) => ({ default: m.MenuCatalogPage })));
const KitchenMonitorPage = lazy(() => import("./pages/KitchenMonitorPage.js").then((m) => ({ default: m.KitchenMonitorPage })));
const InventoryCatalogPage = lazy(() => import("./pages/InventoryCatalogPage.js").then((m) => ({ default: m.InventoryCatalogPage })));
const StockPage = lazy(() => import("./pages/StockPage.js").then((m) => ({ default: m.StockPage })));
const PurchasingPage = lazy(() => import("./pages/PurchasingPage.js").then((m) => ({ default: m.PurchasingPage })));
const StockControlPage = lazy(() => import("./pages/StockControlPage.js").then((m) => ({ default: m.StockControlPage })));
const ProductionPage = lazy(() => import("./pages/ProductionPage.js").then((m) => ({ default: m.ProductionPage })));
const CentralPurchasingPage = lazy(() => import("./pages/CentralPurchasingPage.js").then((m) => ({ default: m.CentralPurchasingPage })));
const InventoryReportsPage = lazy(() => import("./pages/InventoryReportsPage.js").then((m) => ({ default: m.InventoryReportsPage })));
const AcceptInvitePage = lazy(() => import("./pages/AcceptInvitePage.js").then((m) => ({ default: m.AcceptInvitePage })));
const StaffPage = lazy(() => import("./pages/StaffPage.js").then((m) => ({ default: m.StaffPage })));
const BranchesPage = lazy(() => import("./pages/BranchesPage.js").then((m) => ({ default: m.BranchesPage })));
const DevicesPage = lazy(() => import("./pages/DevicesPage.js").then((m) => ({ default: m.DevicesPage })));
const TablesPage = lazy(() => import("./pages/TablesPage.js").then((m) => ({ default: m.TablesPage })));
const SuppliersPage = lazy(() => import("./pages/SuppliersPage.js").then((m) => ({ default: m.SuppliersPage })));
const OrdersPage = lazy(() => import("./pages/OrdersPage.js").then((m) => ({ default: m.OrdersPage })));
const ShiftsPage = lazy(() => import("./pages/ShiftsPage.js").then((m) => ({ default: m.ShiftsPage })));
const BillingPage = lazy(() => import("./pages/BillingPage.js").then((m) => ({ default: m.BillingPage })));
const CustomersPage = lazy(() => import("./pages/CustomersPage.js").then((m) => ({ default: m.CustomersPage })));
const ReconciliationPage = lazy(() => import("./pages/ReconciliationPage.js").then((m) => ({ default: m.ReconciliationPage })));
const ScheduledExportsPage = lazy(() => import("./pages/ScheduledExportsPage.js").then((m) => ({ default: m.ScheduledExportsPage })));
const ExpensesPage = lazy(() => import("./pages/ExpensesPage.js").then((m) => ({ default: m.ExpensesPage })));
const WebsiteSettingsPage = lazy(() => import("./pages/WebsiteSettingsPage.js").then((m) => ({ default: m.WebsiteSettingsPage })));
const RestaurantSitePage = lazy(() => import("./pages/RestaurantSitePage.js").then((m) => ({ default: m.RestaurantSitePage })));
const QrOrderPage = lazy(() => import("./pages/QrOrderPage.js").then((m) => ({ default: m.QrOrderPage })));
const DownloadPage = lazy(() => import("./pages/DownloadPage.js").then((m) => ({ default: m.DownloadPage })));

const PUBLIC_PATHS = new Set(["/login", "/signup", "/super-admin-login", "/accept-invite", "/download"]);

function PageLoadingFallback(): ReactElement {
  return (
    <div className="flex min-h-screen items-center justify-center text-sm text-slate-400" role="status">
      Loading…
    </div>
  );
}

export function App(): ReactElement {
  const { path } = useRoute();
  const session = useAuthStore((state) => state.session);
  const isAuthenticated = session !== null;
  // A super-admin session has no restaurant at all (its token's own
  // restaurantId is null — AuthService.issueSession) — every tenant-scoped
  // screen here would just 403 against it, so it gets routed to its own
  // "/super-admin" shell instead of the normal tenant one, in both
  // directions (a tenant session bounces off "/super-admin*" the same way).
  const isSuperAdmin = session?.isSuperAdmin ?? false;
  // P4-03: a restaurant's public site needs no session at all — checked
  // before the redirect guard below runs, same as every other public path.
  const publicSiteSlug = matchPublicSitePath(path);
  // P4-01/P4-02: a customer scanning a table's QR code needs no session either —
  // same "checked before the redirect guard" shape as the public site above.
  const qrOrderToken = matchQrOrderPath(path);

  // Keeps every protected path behind a real redirect, and every known public path
  // reachable directly — the same guard any later module's screens should follow.
  useEffect(() => {
    if (publicSiteSlug !== null || qrOrderToken !== null) return;
    if (!isAuthenticated && !PUBLIC_PATHS.has(path)) {
      navigate("/login");
    } else if (isAuthenticated && isSuperAdmin && !path.startsWith("/super-admin")) {
      navigate("/super-admin");
    } else if (isAuthenticated && !isSuperAdmin && (path === "/login" || path.startsWith("/super-admin"))) {
      navigate("/dashboard");
    }
  }, [isAuthenticated, isSuperAdmin, path, publicSiteSlug, qrOrderToken]);

  if (publicSiteSlug !== null) {
    return (
      <Suspense fallback={<PageLoadingFallback />}>
        <RestaurantSitePage slug={publicSiteSlug} />
      </Suspense>
    );
  }

  if (qrOrderToken !== null) {
    return (
      <Suspense fallback={<PageLoadingFallback />}>
        <QrOrderPage qrToken={qrOrderToken} />
      </Suspense>
    );
  }

  return (
    <Suspense fallback={<PageLoadingFallback />}>
      {path === "/download" ? (
        <DownloadPage />
      ) : path === "/accept-invite" ? (
        <AcceptInvitePage />
      ) : path === "/super-admin-login" && !isAuthenticated ? (
        <SuperAdminLoginPage />
      ) : path === "/signup" && !isAuthenticated ? (
        <SignupPage />
      ) : !isAuthenticated ? (
        <LoginPage />
      ) : isSuperAdmin ? (
        <SuperAdminPage />
      ) : path === "/staff" ? (
        <StaffPage />
      ) : path === "/website" ? (
        <WebsiteSettingsPage />
      ) : path === "/billing" ? (
        <BillingPage />
      ) : path === "/customers" ? (
        <CustomersPage />
      ) : path === "/reconciliation" ? (
        <ReconciliationPage />
      ) : path === "/scheduled-exports" ? (
        <ScheduledExportsPage />
      ) : path === "/branches" ? (
        <BranchesPage />
      ) : path === "/devices" ? (
        <DevicesPage />
      ) : path === "/tables" ? (
        <TablesPage />
      ) : path === "/suppliers" ? (
        <SuppliersPage />
      ) : path === "/orders" ? (
        <OrdersPage />
      ) : path === "/shifts" ? (
        <ShiftsPage />
      ) : path === "/expenses" ? (
        <ExpensesPage />
      ) : path === "/menu" ? (
        <MenuCatalogPage />
      ) : path === "/kitchen" ? (
        <KitchenMonitorPage />
      ) : path === "/inventory/stock" ? (
        <StockPage />
      ) : path === "/inventory/purchasing" ? (
        <PurchasingPage />
      ) : path === "/inventory/stock-control" ? (
        <StockControlPage />
      ) : path === "/inventory/production" ? (
        <ProductionPage />
      ) : path === "/inventory/central-purchasing" ? (
        <CentralPurchasingPage />
      ) : path === "/inventory/reports" ? (
        <InventoryReportsPage />
      ) : path.startsWith("/inventory") ? (
        <InventoryCatalogPage />
      ) : (
        <DashboardPage />
      )}
    </Suspense>
  );
}
