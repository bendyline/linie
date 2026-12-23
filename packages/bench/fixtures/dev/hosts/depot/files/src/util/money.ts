const CURRENCIES = ['EUR', 'USD', 'GBP'] as const;
export type Currency = (typeof CURRENCIES)[number];

export function isCurrency(text: unknown): text is Currency {
  return CURRENCIES.some((currency) => currency === text);
}

/** 12950 and EUR as "EUR 129.50". Amounts are whole cents everywhere else. */
export function formatMoney(cents: number, currency: Currency): string {
  const whole = Math.trunc(Math.abs(cents) / 100);
  const rest = String(Math.abs(cents) % 100).padStart(2, '0');
  return `${cents < 0 ? '-' : ''}${currency} ${whole}.${rest}`;
}

export interface InvoiceLine {
  description: string;
  quantity: number;
  unitCents: number;
}

export function totalOf(lines: readonly InvoiceLine[]): number {
  return lines.reduce((sum, line) => sum + line.quantity * line.unitCents, 0);
}
