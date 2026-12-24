import { dec } from "@services/ledger";
import { formatMoney } from "@/lib/format";

const UNITS = [[1_000_000_000, "B"], [1_000_000, "M"], [1_000, "K"]] as const;

/** "KES 7.8M", worked out with Decimal. */
export function shortMoney(amount: string, currency: string) {
  const value = dec(amount);
  const unit = UNITS.find(([size]) => value.abs().gte(size));
  return `${currency} ${unit ? `${value.div(unit[0]).toDecimalPlaces(value.abs().div(unit[0]).gte(100) ? 0 : 1).toString()}${unit[1]}` : value.toDecimalPlaces(0).toString()}`;
}

/** A short figure on screen. The exact amount shows on hover and keyboard focus, and is what a screen reader hears. */
export function Money({ amount, currency = "KES", testId }: { amount: string; currency?: string; testId?: string }) {
  const exact = formatMoney(amount, currency);
  return (
    <span className="group/money relative inline-block rounded-sm" tabIndex={0} title={exact}>
      <span aria-hidden>{shortMoney(amount, currency)}</span>
      <span className="sr-only" data-testid={testId}>{exact}</span>
      <span aria-hidden className="pointer-events-none absolute top-full left-0 z-10 mt-1 hidden rounded-md border bg-popover px-2 py-1 font-sans text-xs font-medium whitespace-nowrap text-popover-foreground shadow-md group-focus/money:block">{exact}</span>
    </span>
  );
}
