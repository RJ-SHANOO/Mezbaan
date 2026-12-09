import { money, toMajorUnits } from "@mezbaan/domain";

/** Same convention as apps/desktop/src/pos/format-price.ts — display-only
 * formatting still goes through packages/domain (rule 5), never by hand. */
export function formatMoney(amountMinor: string, currency: string): string {
  const major = toMajorUnits(money(BigInt(amountMinor), currency));
  const [whole, fraction] = major.split(".");
  const withSeparators = whole!.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${currency} ${withSeparators}${fraction ? `.${fraction}` : ""}`;
}
