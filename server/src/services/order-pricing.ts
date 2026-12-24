import { fromMinor, MAX_MINOR, toMinor, type MoneyValue } from '../lib/money.js';
type Previous = { subtotal: MoneyValue; discount: MoneyValue; total: MoneyValue; paidTotal: MoneyValue };
export class OrderWorkflowError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: 'ORDER_PRICE_CHANGED' | 'ORDER_REQUEST_KEY_CONFLICT',
  ) {
    super(message);
  }
}
const invalid = (msg: string): never => {
  throw new OrderWorkflowError(409, msg);
};
export const priceChanged = (msg: string): never => {
  throw new OrderWorkflowError(409, msg, 'ORDER_PRICE_CHANGED');
};
const validMinor = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= MAX_MINOR;
export type RequestedLine = {
  menuItemId: string;
  quantity: number;
  optionIds?: string[];
  label?: string;
  unitPriceMinor?: number;
  basketDiscountMinor?: number;
};
type Price = {
  id: string;
  name: string;
  price: MoneyValue;
  currency: string;
  isActive: boolean;
  isOutOfStock: boolean;
  optionGroups: {
    name: string;
    isRequired: boolean;
    minSelect: number;
    maxSelect: number;
    type: string;
    options: { id: string; name: string; priceDelta: MoneyValue }[];
  }[];
};
export function priceRequestedLines(lines: RequestedLine[], menu: Price[]) {
  if (!Array.isArray(lines) || !lines.length || lines.length > 100) invalid('Sipariş kalemleri okunamadı.');
  const byId = new Map(menu.map((item) => [item.id, item]));
  return lines.map((line, index) => {
    if (!line || !Number.isSafeInteger(line.quantity) || line.quantity < 1 || line.quantity > 99)
      return invalid('Ürün adedi geçersiz.');
    if (
      (line.unitPriceMinor !== undefined && !validMinor(line.unitPriceMinor)) ||
      (line.basketDiscountMinor !== undefined && (index !== 0 || !validMinor(line.basketDiscountMinor)))
    )
      return invalid('Gözden geçirilen fiyat bilgisi geçersiz.');
    const changedCatalog = line.unitPriceMinor === undefined ? invalid : priceChanged;
    const item = byId.get(line.menuItemId);
    if (!item || !item.isActive || item.isOutOfStock || item.currency !== 'TRY')
      return changedCatalog('Sepette sipariş edilemeyen bir ürün var. Menüyü yenileyin.');
    const ids = line.optionIds ?? [];
    if (!Array.isArray(ids) || ids.length !== new Set(ids).size) return invalid('Ürün seçenekleri geçersiz.');
    const requested = new Set(ids);
    let delta = 0;
    const selectedOptions = item.optionGroups.flatMap((group) => {
      const selected = group.options.filter((o) => requested.has(o.id));
      const min = group.isRequired ? Math.max(1, group.minSelect) : selected.length ? group.minSelect : 0;
      if (
        selected.length < min ||
        selected.length > group.maxSelect ||
        (group.type === 'SINGLE' && selected.length > 1)
      )
        return changedCatalog(`“${group.name}” grubunda geçerli sayıda seçenek işaretleyin.`);
      return selected.map((o) => {
        requested.delete(o.id);
        const price = String(o.priceDelta);
        const signed = price.startsWith('-') ? -toMinor(price.slice(1)) : toMinor(price);
        delta += signed;
        return { group: group.name, name: o.name, priceDelta: signed / 100 };
      });
    });
    if (requested.size) return changedCatalog('Seçtiğiniz bir seçenek artık bu üründe yok.');
    const unit = toMinor(item.price) + delta;
    if (unit < 0 || unit * line.quantity > MAX_MINOR)
      return invalid('Ürün fiyatı desteklenen aralığın dışında.');
    if (line.unitPriceMinor !== undefined && line.unitPriceMinor !== unit)
      return priceChanged('Ürün fiyatı değişmiş. Güncel fiyatla yeni bir istek gerekli.');
    const label = selectedOptions.length
      ? `${item.name} (${selectedOptions.map((o) => o.name).join(', ')})`
      : item.name;
    return {
      menuItemId: item.id,
      label,
      unitPriceMinor: unit,
      lineMinor: unit * line.quantity,
      quantity: line.quantity,
      optionIds: [...ids].sort(),
      selectedOptions,
      notes: selectedOptions.length ? selectedOptions.map((o) => `${o.group}: ${o.name}`).join(', ') : null,
    };
  });
}
/**
 * A retry refers to the stored review, not today's prices. Preserve pre-review clients while
 * binding any supplied expectation to its original variant, independent of basket/option order.
 */
export function matchesSavedBasket(saved: unknown, submitted: RequestedLine[]): boolean {
  if (!Array.isArray(saved) || saved.length !== submitted.length || saved.length === 0) return false;
  const keys = new Map<string, (number | undefined)[]>();
  const key = (line: RequestedLine) =>
    JSON.stringify([line.menuItemId, line.quantity, [...(line.optionIds ?? [])].sort()]);
  for (const row of saved) {
    if (
      !row ||
      typeof row !== 'object' ||
      typeof row.menuItemId !== 'string' ||
      !Number.isSafeInteger(row.quantity) ||
      (row.optionIds !== undefined &&
        (!Array.isArray(row.optionIds) || !row.optionIds.every((id: unknown) => typeof id === 'string')))
    )
      return false;
    const k = key(row),
      values = keys.get(k) ?? [];
    values.push(row.unitPriceMinor);
    keys.set(k, values);
  }
  const reviewedDiscount = submitted[0]?.basketDiscountMinor;
  if (reviewedDiscount !== undefined && reviewedDiscount !== saved[0]?.basketDiscountMinor) return false;
  // Match checked rows first; a legacy row without an expectation may match any equivalent stored unit.
  const reviewedFirst = submitted
    .slice()
    .sort((a, b) => Number(b.unitPriceMinor !== undefined) - Number(a.unitPriceMinor !== undefined));
  for (const line of reviewedFirst) {
    const values = keys.get(key(line));
    if (!values?.length) return false;
    const index = line.unitPriceMinor === undefined ? 0 : values.indexOf(line.unitPriceMinor);
    if (index < 0) return false;
    values.splice(index, 1);
  }
  return true;
}
export function couponDiscountMinor(subtotalMinor: number, type: string, discountValue: MoneyValue) {
  const value = toMinor(discountValue);
  return type === 'FIXED'
    ? Math.min(subtotalMinor, value)
    : Math.round((subtotalMinor * Math.min(10_000, value)) / 10_000);
}
/** Append only this basket; historical tax, fees, discounts and tender are immutable snapshots. */
export function appendBill(previous: Previous, added: number, off: number, held = 0) {
  if (![added, off, held].every((n) => Number.isSafeInteger(n) && n >= 0) || off > added)
    return invalid('Sepet tutarı veya indirimi geçersiz.');
  const subtotal = toMinor(previous.subtotal) + added,
    discount = toMinor(previous.discount) + off;
  const oldTotal = toMinor(previous.total),
    paid = toMinor(previous.paidTotal),
    total = oldTotal + added - off;
  if ([subtotal, discount, total].some((n) => n > MAX_MINOR) || paid > oldTotal || paid + held > total)
    return invalid('Bu adisyonun ödemeleri kasada kontrol edilmeli. Ürünler eklenmedi.');
  const remaining = total - paid;
  return {
    subtotal: fromMinor(subtotal),
    discount: fromMinor(discount),
    total: fromMinor(total),
    remaining: fromMinor(remaining),
    status: remaining === 0 ? ('PAID' as const) : paid > 0 ? ('PARTIALLY_PAID' as const) : ('OPEN' as const),
  };
}
