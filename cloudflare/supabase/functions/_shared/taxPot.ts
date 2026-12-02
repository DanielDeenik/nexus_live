// Tax pot: when a client payment lands in Wise, say how much of it belongs in the tax jar.
//
// Wise lets a personal API token read balances but not statements (EU, PSD2), so a payment
// is seen as a rise of a main balance that matches an open invoice in the same currency.
// The tax share is the payment times the set-aside rate of the live tax forecast.

export interface WiseBalance { external_id: string; currency: string; balance: number; is_jar: boolean; label: string | null }
export interface OpenInvoice { number: string; currency: string; amount: number; amount_eur: number | null }

export interface Arrival {
  invoice: string;
  currency: string;
  received: number;
  /** The share to put in the tax jar, in the payment's currency and in euro. */
  tax: number;
  tax_eur: number | null;
  /** What is free to move on, in euro. */
  free_eur: number | null;
}

const round2 = (x: number) => Math.round(x * 100) / 100;

/**
 * Payments that arrived between two reads of the Wise balances: a main balance (not a jar)
 * that rose by an open invoice's amount, within `tolerance` of it (fees). One invoice per rise.
 */
export function arrivals(before: WiseBalance[], after: WiseBalance[], open: OpenInvoice[], rate: number, tolerance: number): Arrival[] {
  const prev = new Map(before.filter((b) => !b.is_jar).map((b) => [b.external_id, b.balance]));
  const used = new Set<string>();
  const out: Arrival[] = [];
  for (const b of after) {
    if (b.is_jar || !prev.has(b.external_id)) continue;
    const rise = round2(b.balance - (prev.get(b.external_id) ?? 0));
    if (rise <= 0) continue;
    const match = open
      .filter((i) => i.currency === b.currency && !used.has(i.number) && Math.abs(rise - i.amount) <= i.amount * tolerance)
      .sort((x, y) => Math.abs(rise - x.amount) - Math.abs(rise - y.amount))[0];
    if (!match) continue;
    used.add(match.number);
    const fx = match.amount_eur != null && match.amount > 0 ? match.amount_eur / match.amount : null;
    const tax = round2(rise * rate);
    out.push({
      invoice: match.number, currency: b.currency, received: rise, tax,
      tax_eur: fx != null ? round2(tax * fx) : null,
      free_eur: fx != null ? round2((rise - tax) * fx) : null,
    });
  }
  return out;
}

/** The alert text for one arrival, with the amounts formatted by the caller. */
export function arrivalText(a: Arrival, rate: number, money: (x: number, currency: string) => string): { title: string; detail: string } {
  const pct = `${Math.round(rate * 1000) / 10}%`;
  const taxPart = a.tax_eur != null ? money(a.tax_eur, "EUR") : money(a.tax, a.currency);
  return {
    title: `${a.invoice} arrived in Wise: ${money(a.received, a.currency)}`,
    detail: `Put ${taxPart} (${pct}) in your tax jar` +
      (a.currency !== "EUR" ? ` (${money(a.tax, a.currency)} before converting)` : "") +
      (a.free_eur != null ? `. ${money(a.free_eur, "EUR")} is free to move on.` : "."),
  };
}
