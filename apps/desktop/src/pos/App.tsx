import { useState, type ReactElement } from "react";
import { useAuth } from "../shared/auth-context.js";
import { PrinterSetupScreen } from "../shared/PrinterSetupScreen.js";
import { SyncStatusIndicator } from "../shared/SyncStatusIndicator.js";
import { OrderHistoryScreen } from "./OrderHistoryScreen.js";
import { PosScreen } from "./PosScreen.js";
import { QrOrdersScreen } from "./QrOrdersScreen.js";

export function App(): ReactElement {
  const { auth, logout } = useAuth();
  const [printerSetupOpen, setPrinterSetupOpen] = useState(false);
  const [qrOrdersOpen, setQrOrdersOpen] = useState(false);
  const [orderHistoryOpen, setOrderHistoryOpen] = useState(false);

  return (
    <>
      <PosScreen />
      <SyncStatusIndicator />
      {/* P2-35: no real settings menu exists yet — a plain corner button is
       * the simplest honest way to reach the printer setup screen until one
       * does, without blocking this task on building full navigation. */}
      <div className="fixed bottom-2 left-2 flex items-center gap-2">
        <button type="button" onClick={() => setPrinterSetupOpen(true)} className="rounded-lg bg-white px-3 py-1.5 text-xs text-slate-600 shadow hover:bg-slate-50">
          Printer Setup
        </button>
        {/* P1-13: refunds target an already-settled local invoice — this is
         * the order-history screen that gap needed, works fully offline
         * (reads this terminal's own local SQLite, no accessToken gating
         * unlike QR Orders below). */}
        <button type="button" onClick={() => setOrderHistoryOpen(true)} className="rounded-lg bg-white px-3 py-1.5 text-xs text-slate-600 shadow hover:bg-slate-50">
          Order History
        </button>
        {/* P4-02: QR-order review needs a real JWT — see QrOrdersScreen's own
         * docs — so this button only appears once this session's login
         * actually got one (the online path, not the offline fallback). */}
        {auth?.accessToken && (
          <button type="button" onClick={() => setQrOrdersOpen(true)} className="rounded-lg bg-white px-3 py-1.5 text-xs text-slate-600 shadow hover:bg-slate-50">
            QR Orders
          </button>
        )}
        {auth && (
          <button type="button" onClick={logout} className="rounded-lg bg-white px-3 py-1.5 text-xs text-slate-600 shadow hover:bg-slate-50">
            {auth.staff.displayName} · Switch user
          </button>
        )}
      </div>
      {printerSetupOpen && <PrinterSetupScreen onClose={() => setPrinterSetupOpen(false)} />}
      {qrOrdersOpen && auth?.accessToken && <QrOrdersScreen accessToken={auth.accessToken} onClose={() => setQrOrdersOpen(false)} />}
      {orderHistoryOpen && <OrderHistoryScreen onClose={() => setOrderHistoryOpen(false)} />}
    </>
  );
}
