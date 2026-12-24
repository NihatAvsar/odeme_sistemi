import { useState } from 'react';
import { ItemSplitSelector } from './ItemSplitSelector';
import { formatMoney } from '../../functions/currency';
import { parseTryMinor, type CheckoutDraft } from '../../functions/checkout';
import type { BillItem } from '../../types/billing';

const modes = [
  ['full', 'Kalanın tamamı', 'Masada açık kalan hesabı kapatın.'],
  ['item', 'Ürün seç', 'Yalnızca seçtiğiniz ürünleri ödeyin.'],
  ['equal', 'Kişi başı', 'Kalan tutarı kişi sayısına bölün.'],
  ['custom', 'Tutar gir', 'Ödeyeceğiniz payı kendiniz belirleyin.'],
] as const;
export function BillPaymentChoices({
  items,
  remaining,
  orderId,
  tableToken,
  tableLabel,
  onCheckout,
}: {
  items: BillItem[];
  remaining: number;
  orderId: string;
  tableToken: string;
  tableLabel: string;
  onCheckout: (draft: CheckoutDraft) => void;
}) {
  const [mode, setMode] = useState<(typeof modes)[number][0]>('full');
  const [people, setPeople] = useState('2'),
    [custom, setCustom] = useState('');
  const n = Number(people),
    cents = parseTryMinor(custom),
    due = Math.round(remaining * 100);
  const validN = /^\d+$/.test(people) && n >= 2 && n <= 100 && n <= due;
  const validAmount = cents !== null && cents > 0 && cents <= due;
  const common = { orderId, tableId: tableToken, tableLabel };
  const canGo =
    due > 0 && (mode === 'full' || (mode === 'custom' && validAmount) || (mode === 'equal' && validN));
  return (
    <section className="rounded-[2rem] bg-white p-5 shadow-sm ring-1 ring-slate-200 md:p-6">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-brand-700">Masa hesabı</p>
          <h2 className="mt-1 text-xl font-semibold">Nasıl ödemek istersiniz?</h2>
        </div>
        <p className="text-sm text-slate-600">
          Kalan <strong>{formatMoney(remaining)}</strong>
        </p>
      </div>
      <fieldset className="grid gap-2 sm:grid-cols-2">
        <legend className="sr-only">Ödeme yöntemi</legend>
        {modes.map(([value, title, help]) => (
          <label
            key={value}
            className={
              'flex cursor-pointer gap-3 rounded-2xl border p-3 ' +
              (mode === value ? 'border-slate-900 bg-slate-50' : 'border-slate-200')
            }
          >
            <input
              type="radio"
              name="bill-split"
              checked={mode === value}
              onChange={() => setMode(value)}
              className="mt-1 self-start"
            />
            <span>
              <strong className="block text-sm">{title}</strong>
              <span className="text-xs text-slate-600">{help}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {mode === 'item' ? (
        <div className="mt-4">
          <ItemSplitSelector
            items={items}
            onConfirm={(selectedItems) => onCheckout({ ...common, splitType: 'ITEM_SPLIT', selectedItems })}
          />
        </div>
      ) : (
        <div className="mt-4">
          {mode === 'equal' && (
            <label className="mb-3 block text-sm font-medium">
              Kaç kişi paylaşacak?
              <input
                type="number"
                min="2"
                max="100"
                value={people}
                onChange={(e) => setPeople(e.target.value)}
                className="ml-2 w-24 rounded-lg border p-2"
              />
              <span className="mt-1 block text-xs font-normal text-slate-600">
                Bu adımda yalnızca bir kişinin payını ödersiniz. Kuruş farkı varsa sonraki ekranda gösterilir.
              </span>
            </label>
          )}
          {mode === 'custom' && (
            <label className="mb-3 block text-sm font-medium">
              Payınız (TL)
              <input
                inputMode="decimal"
                value={custom}
                onChange={(e) => setCustom(e.target.value)}
                placeholder="Örn. 75,50"
                className="mt-1 block w-full rounded-xl border p-3"
              />
              {custom && !validAmount && (
                <span className="mt-1 block text-xs text-rose-700">
                  Kalan hesabı aşmayan, pozitif bir tutar girin.
                </span>
              )}
            </label>
          )}
          <button
            type="button"
            disabled={!canGo}
            onClick={() => {
              if (canGo)
                onCheckout(
                  mode === 'full'
                    ? { ...common, splitType: 'FULL_BILL' }
                    : mode === 'equal'
                      ? { ...common, splitType: 'AMOUNT_SPLIT', payerCount: n }
                      : { ...common, splitType: 'AMOUNT_SPLIT', amount: cents! / 100 },
                );
            }}
            className="min-h-12 w-full rounded-xl bg-slate-950 p-3 font-semibold text-white disabled:opacity-45"
          >
            Tutarı kontrol et
          </button>
        </div>
      )}
    </section>
  );
}
