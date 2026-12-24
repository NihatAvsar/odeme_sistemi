import { useEffect, useId, useRef, useState } from 'react';
import type { MenuItemDto } from '../../api/menu';
import { formatMoney } from '../../functions/currency';

type Props = { item: MenuItemDto; onCancel: () => void; onAdd: (ids: string[]) => void };
type Group = NonNullable<MenuItemDto['optionGroups']>[number];

const minimum = (g: Group) => Math.max(g.isRequired ? 1 : 0, g.minSelect);
const maximum = (g: Group) => (g.type === 'SINGLE' ? 1 : g.maxSelect);
function instruction(g: Group) {
  if (g.type === 'SINGLE')
    return g.isRequired ? 'Birini seçin · Zorunlu' : 'Birini seçebilir veya boş bırakabilirsiniz';
  const min = minimum(g),
    max = maximum(g);
  const limits = min === max ? min + ' seçim' : (min > 0 ? min + '–' + max : 'En fazla ' + max) + ' seçim';
  return limits + (g.isRequired ? ' · Zorunlu' : ' · İsteğe bağlı');
}

/** Native modal keeps the menu behind it inert and exposes a real dialog to assistive technology. */
export function MenuOptionDialog({ item, onCancel, onAdd }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const uid = useId();
  const [selection, setSelection] = useState<Record<string, string[]>>({});
  const groups = item.optionGroups ?? [];
  const ids = Object.values(selection).flat();
  const valid = groups.every((g) => {
    const n = selection[g.id]?.length ?? 0;
    return (n === 0 && !g.isRequired) || (n >= minimum(g) && n <= maximum(g));
  });
  const price = groups.reduce(
    (sum, g) =>
      sum +
      g.options.reduce(
        (sub, o) =>
          sub + ((selection[g.id] ?? []).includes(o.id) ? Math.round(Number(o.priceDelta) * 100) : 0),
        0,
      ),
    Math.round(Number(item.price) * 100),
  );

  useEffect(() => {
    const dialog = ref.current;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!dialog) return;
    dialog.showModal();
    titleRef.current?.focus({ preventScroll: true });
    return () => {
      dialog.close();
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  return (
    <dialog
      ref={ref}
      aria-labelledby={uid + '-title'}
      aria-describedby={uid + '-intro'}
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
      className="m-auto max-h-[88dvh] w-[calc(100%_-_1.5rem)] max-w-lg overflow-y-auto overscroll-contain rounded-3xl border-0 bg-white p-0 text-slate-950 shadow-xl backdrop:bg-slate-950/55"
    >
      <div className="p-5">
        <h2 className="break-words text-xl font-semibold" id={uid + '-title'} tabIndex={-1} ref={titleRef}>
          {item.name}
        </h2>
        <p className="mt-1 text-sm text-slate-600" id={uid + '-intro'}>
          Seçimlerinizi kontrol edip sepete ekleyin.
        </p>
        <div className="mt-5 space-y-5">
          {groups.map((g, i) => {
            const chosen = selection[g.id] ?? [],
              single = g.type === 'SINGLE';
            const choose = (values: string[]) => setSelection((prev) => ({ ...prev, [g.id]: values }));
            const hint = uid + '-group-' + i;
            return (
              <fieldset key={g.id} aria-describedby={hint} className="min-w-0">
                <legend className="break-words font-semibold">{g.name}</legend>
                <p className="mb-2 text-xs text-slate-600" id={hint}>
                  {instruction(g)}
                </p>
                <div className="grid gap-2">
                  {single && !g.isRequired && (
                    <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border px-3 py-2 text-sm">
                      <input
                        type="radio"
                        name={hint}
                        checked={chosen.length === 0}
                        onChange={() => choose([])}
                      />
                      Seçim yok
                    </label>
                  )}
                  {g.options.map((o) => {
                    const checked = chosen.includes(o.id),
                      disabled = !single && !checked && chosen.length >= maximum(g);
                    const delta = Number(o.priceDelta);
                    return (
                      <label
                        key={o.id}
                        className={
                          'flex min-h-11 items-center gap-3 rounded-xl border px-3 py-2 text-sm ' +
                          (disabled ? 'bg-slate-50 text-slate-600' : 'cursor-pointer')
                        }
                      >
                        <input
                          type={single ? 'radio' : 'checkbox'}
                          name={hint}
                          checked={checked}
                          disabled={disabled}
                          onChange={() =>
                            choose(
                              single
                                ? [o.id]
                                : checked
                                  ? chosen.filter((id) => id !== o.id)
                                  : [...chosen, o.id],
                            )
                          }
                        />
                        <span className="min-w-0 flex-1 break-words">{o.name}</span>
                        {delta !== 0 && (
                          <span className="whitespace-nowrap tabular-nums">
                            {delta > 0 ? '+' : ''}
                            {formatMoney(delta)}
                          </span>
                        )}
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            );
          })}
        </div>
      </div>
      <footer className="sticky bottom-0 flex flex-wrap items-end gap-2 border-t border-slate-200 bg-white p-3 sm:p-4">
        <p className="mr-auto text-sm" role="status">
          <span className="block text-xs text-slate-600">Bu seçimin fiyatı</span>
          <strong>{formatMoney(price / 100)}</strong>
        </p>
        <button
          type="button"
          className="min-h-11 rounded-xl border px-3 py-2 text-sm font-medium"
          onClick={onCancel}
        >
          Vazgeç
        </button>
        <button
          type="button"
          disabled={!valid}
          onClick={() => {
            if (valid) onAdd(ids);
          }}
          className="min-h-11 rounded-xl bg-slate-950 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"
        >
          Sepete ekle
        </button>
      </footer>
    </dialog>
  );
}
