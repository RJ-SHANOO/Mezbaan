import type { ReactElement } from "react";
import { navigate, useRoute } from "../lib/router.js";

/** The inventory section's own horizontal sub-nav — six screens (catalog,
 * stock, purchasing, stock control, production, central purchasing) sharing
 * one left-nav entry rather than cluttering AppShell's own nav with six
 * separate items. */
const SUB_NAV_ITEMS = [
  { path: "/inventory", label: "Catalog" },
  { path: "/inventory/stock", label: "Stock" },
  { path: "/inventory/purchasing", label: "Purchasing" },
  { path: "/inventory/stock-control", label: "Stock control" },
  { path: "/inventory/production", label: "Production" },
  { path: "/inventory/central-purchasing", label: "Central purchasing" },
];

export function InventorySubNav(): ReactElement {
  const { path } = useRoute();

  return (
    <div className="mb-6 flex flex-wrap gap-1 border-b border-slate-200">
      {SUB_NAV_ITEMS.map((item) => {
        const isActive = path === item.path;
        return (
          <button
            key={item.path}
            type="button"
            onClick={() => navigate(item.path)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium transition ${
              isActive ? "border-brand-purple text-brand-purple" : "border-transparent text-slate-500 hover:text-slate-800"
            }`}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}
