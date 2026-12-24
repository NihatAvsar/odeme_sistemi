// src/routes/menu/MenuPage.tsx
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { OrderRecoveryPanel } from '../../features/menu/OrderRecoveryPanel';
import {
  markOrderRecovery,
  readOrderRecovery,
  clearOrderRecovery,
  type OrderRecovery,
} from '../../functions/order-recovery';
import { MenuOptionDialog } from '../../features/menu/MenuOptionDialog';
import { cartIssue, filterMenu } from '../../features/menu/menu-catalog';
import { ApiError } from '../../api/client';
import { createOrderRequest } from '../../api/order-requests';
import { getMenu, type MenuCategoryDto } from '../../api/menu';
import { validateCoupon, type CouponValidationDto } from '../../api/promotions';
import { getSocket } from '../../lib/socket';
import { getTableContext } from '../../api/tables';
import { formatMoney } from '../../functions/currency';
import { orderRequestKey, finishOrderRequest, forgetBasketKey } from '../../functions/order-attempt';

type CartState = Record<string, number>;
type OrderPayload = Parameters<typeof createOrderRequest>[0] & {
  requestKey: string;
};
type UnconfirmedOrder = { payload: OrderPayload; displayedTotal: number; pointer: OrderRecovery };
type CartMeta = Record<
  string,
  {
    menuItemId: string;
    name: string;
    price: number;
    optionIds: string[];
    optionLabel?: string;
  }
>;

export function MenuPage() {
  const { tableCode = '' } = useParams();
  // A QR from another table starts a different visit. Never carry that diner's cart, note or name across tables.
  return <VisitMenu key={tableCode} tableCode={tableCode} />;
}

function VisitMenu({ tableCode }: { tableCode: string }) {
  const navigate = useNavigate();
  const [activeSessionId, setActiveSessionId] = useState('');
  const [recovery, setRecovery] = useState(() => readOrderRecovery(tableCode));
  const [recovered, setRecovered] = useState('');
  const recoveredFeedback = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (recovered) recoveredFeedback.current?.focus();
  }, [recovered]);
  const [displayCode, setDisplayCode] = useState('');
  const [categories, setCategories] = useState<MenuCategoryDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [menuReady, setMenuReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cart, setCart] = useState<CartState>({});
  const [cartMeta, setCartMeta] = useState<CartMeta>({});
  const [optionItem, setOptionItem] = useState<MenuCategoryDto['items'][number] | null>(null);
  const [reload, setReload] = useState(0);
  const [search, setSearch] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [announcement, setAnnouncement] = useState('');
  const [reviewRequired, setReviewRequired] = useState(false);
  const reviewFeedback = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (reviewRequired) reviewFeedback.current?.focus();
  }, [reviewRequired]);
  // Keep notes/names in tab memory only. An inconclusive response may mean the kitchen already received it.
  const [unconfirmed, setUnconfirmed] = useState<UnconfirmedOrder | null>(null);
  const [orderError, setOrderError] = useState('');
  const unconfirmedRegion = useRef<HTMLElement>(null);
  const cartHeading = useRef<HTMLHeadingElement>(null);
  const findInput = useRef<HTMLInputElement>(null);
  const [requestedBy, setRequestedBy] = useState('');
  const [note, setNote] = useState('');
  const [couponCode, setCouponCode] = useState('');
  const [couponValidation, setCouponValidation] = useState<
    (CouponValidationDto & { subtotal: number; inputCode: string }) | null
  >(null);
  const [submitting, setSubmitting] = useState(false);
  const sending = useRef(false);
  useEffect(() => {
    if (unconfirmed) unconfirmedRegion.current?.focus();
  }, [unconfirmed]);

  useEffect(() => {
    let active = true,
      sequence = 0;
    const socket = getSocket();
    async function refresh() {
      const id = ++sequence;
      try {
        const visit = await getTableContext(tableCode);
        if (!active || id !== sequence) return;
        setActiveSessionId(visit.session?.id ?? '');
        const menu = await getMenu(tableCode);
        if (!active || id !== sequence) return;
        setDisplayCode(menu.table.code);
        setCategories(menu.categories);
        setMenuReady(true);
        setError(null);
        if (!socket.connected) socket.connect();
      } catch (err) {
        if (!active || id !== sequence) return;
        setCategories([]);
        setMenuReady(false);
        setOptionItem(null);
        setError(
          err instanceof ApiError
            ? err.message
            : 'Menü yüklenemedi. Bağlantınızı kontrol edip yeniden deneyebilirsiniz.',
        );
      } finally {
        if (active && id === sequence) setLoading(false);
      }
    }
    const onUpdate = () => {
      void refresh();
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') onUpdate();
    };
    // A returning diner may have missed socket events while the phone was asleep.
    setLoading(true);
    setMenuReady(false);
    setError(null);
    socket.on('menu.updated', onUpdate);
    socket.on('table.updated', onUpdate);
    window.addEventListener('online', onUpdate);
    document.addEventListener('visibilitychange', onVisible);
    void refresh();
    return () => {
      active = false;
      socket.off('menu.updated', onUpdate);
      socket.off('table.updated', onUpdate);
      socket.disconnect();
      window.removeEventListener('online', onUpdate);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [tableCode, reload]);

  const menuById = useMemo(
    () => new Map(categories.flatMap((category) => category.items.map((item) => [item.id, item] as const))),
    [categories],
  );
  const activeCategory = categories.some((category) => category.id === categoryId) ? categoryId : '';
  const visibleCategories = useMemo(
    () => filterMenu(categories, search, activeCategory),
    [categories, search, activeCategory],
  );
  const cartItems = useMemo(() => {
    const items: Array<{
      key: string;
      menuItemId: string;
      quantity: number;
      name: string;
      price: number;
      optionIds: string[];
      optionLabel?: string;
      issue: string | null;
    }> = [];
    Object.entries(cart).forEach(([key, qty]) => {
      const meta = cartMeta[key];
      if (qty > 0 && meta)
        items.push({
          ...meta,
          key,
          quantity: qty,
          issue: menuReady ? cartIssue(menuById.get(meta.menuItemId), meta.optionIds, meta.price) : null,
        });
    });
    return items;
  }, [cart, cartMeta, menuById, menuReady]);

  const subtotal = useMemo(
    () => cartItems.reduce((sum, line) => sum + line.quantity * Math.round(line.price * 100), 0) / 100,
    [cartItems],
  );
  const inputCode = couponCode.trim().toUpperCase();
  const currentCoupon =
    couponValidation?.subtotal === subtotal && couponValidation.inputCode === inputCode
      ? couponValidation
      : null;
  const discount = currentCoupon?.valid ? currentCoupon.discount : 0;
  const total = Math.max(0, subtotal - discount);

  useEffect(() => {
    let mounted = true;
    if (!couponCode.trim() || subtotal <= 0) {
      setCouponValidation(null);
      return;
    }

    setCouponValidation(null);
    const timeout = window.setTimeout(() => {
      void validateCoupon({ tableCode, subtotal, couponCode })
        .then((result) => mounted && setCouponValidation({ ...result, subtotal, inputCode }))
        .catch(
          () =>
            mounted &&
            setCouponValidation({
              valid: false,
              reason: 'Kupon doğrulanamadı.',
              discount: 0,
              subtotal,
              inputCode,
            }),
        );
    }, 300);

    return () => {
      mounted = false;
      window.clearTimeout(timeout);
    };
  }, [couponCode, subtotal, tableCode, reload, inputCode]);

  const changeQty = (key: string, delta: number) => {
    setCart((current) => {
      const next = Math.min(99, Math.max(0, (current[key] ?? 0) + delta));
      return { ...current, [key]: next };
    });
  };

  const addItem = (item: MenuCategoryDto['items'][number], optionIds: string[] = []) => {
    const selected = (item.optionGroups ?? []).flatMap((group) =>
      group.options
        .filter((option) => optionIds.includes(option.id))
        .map((option) => ({ group: group.name, option })),
    );
    const optionTotal = selected.reduce((sum, entry) => sum + Number(entry.option.priceDelta), 0);
    const key = `${item.id}:${optionIds.slice().sort().join(',')}`;
    const optionLabel = selected.map((entry) => `${entry.group}: ${entry.option.name}`).join(', ');
    if (cartItems.some((line) => line.key === key && line.issue)) {
      setError(
        'Sepette bu seçimin eski hali var. Önce işaretli satırı çıkarın, sonra güncel seçimi ekleyin.',
      );
      cartHeading.current?.focus();
      return;
    }
    if (Number(cart[key] ?? 0) >= 99) {
      setAnnouncement('Aynı seçimden en fazla 99 adet ekleyebilirsiniz.');
      return;
    }

    setAnnouncement(item.name + ' sepete eklendi.');
    setCartMeta((current) => ({
      ...current,
      [key]: {
        menuItemId: item.id,
        name: item.name,
        price: Number(item.price) + optionTotal,
        optionIds,
        optionLabel,
      },
    }));
    changeQty(key, 1);
  };

  const couponReady = !inputCode || (currentCoupon?.valid && currentCoupon.code === inputCode);
  const hasCartIssue = cartItems.some((line) => line.issue !== null);
  const canSubmit =
    menuReady &&
    cartItems.length > 0 &&
    !hasCartIssue &&
    !reviewRequired &&
    !unconfirmed &&
    !recovery &&
    Boolean(activeSessionId) &&
    couponReady &&
    !submitting;
  const handleSubmit = async (retry = false) => {
    if (sending.current || (retry ? !unconfirmed : !canSubmit)) return;
    sending.current = true;
    setError(null);
    setOrderError('');
    setSubmitting(true);
    let attempt: UnconfirmedOrder | null = retry ? unconfirmed : null;
    try {
      if (!attempt) {
        const input = {
          tableId: tableCode,
          recoverable: true as const,
          requestedBy,
          note,
          couponCode: inputCode || undefined,
          items: cartItems.map((item, index) => ({
            menuItemId: item.menuItemId,
            quantity: item.quantity,
            optionIds: item.optionIds,
            // Guard the displayed price and discount; the server still calculates every amount.
            unitPriceMinor: Math.round(item.price * 100),
            ...(index === 0 ? { basketDiscountMinor: Math.round(discount * 100) } : {}),
          })),
        };
        const requestKey = await orderRequestKey(tableCode, input);
        const pointer = { requestKey, tableSessionId: activeSessionId, startedAt: Date.now() };
        markOrderRecovery(tableCode, pointer);
        attempt = { payload: { ...input, requestKey }, displayedTotal: total, pointer };
        setRecovered('');
      }
      // Reuse the original snapshot, not possibly refreshed UI values, after losing a response.
      const result = await createOrderRequest(attempt.payload);
      if (!result?.id || !result.tableSessionId) throw new Error('Unconfirmed order response.');
      finishOrderRequest(tableCode, result.tableSessionId, result.id);
      clearOrderRecovery(tableCode, attempt.payload.requestKey);
      setUnconfirmed(null);
      setCart({});
      setCartMeta({});
      navigate('/table/' + encodeURIComponent(tableCode));
    } catch (e) {
      if (e instanceof ApiError && e.status < 500 && ![408, 429].includes(e.status)) {
        setUnconfirmed(null);
        if (attempt && (retry || e.code === 'ORDER_REQUEST_KEY_CONFLICT')) {
          // An existing different-visit attempt must be checked; do not erase it or create a replacement.
          setRecovery(readOrderRecovery(tableCode) ?? attempt.pointer);
          setOrderError(e.message);
          return;
        }
        if (attempt) clearOrderRecovery(tableCode, attempt.payload.requestKey);
        if (e.status === 409 && e.code === 'ORDER_PRICE_CHANGED') {
          // Do not silently revise a price/coupon or retry an order on the diner's behalf.
          setReviewRequired(true);
          setCouponValidation(null);
          setReload((n) => n + 1);
        } else setOrderError(e.message);
      } else if (attempt) setUnconfirmed({ ...attempt });
      else
        setOrderError(
          'Sipariş gönderilmedi. Bu tarayıcıda güvenli tekrar deneme için oturum depolamasına izin verin.',
        );
    } finally {
      sending.current = false;
      setSubmitting(false);
    }
  };

  return (
    <main className="mx-auto max-w-5xl p-3 pb-28 md:p-8">
      <div className="mb-4 overflow-hidden rounded-[2rem] bg-white shadow-sm ring-1 ring-slate-200">
        <div className="bg-gradient-to-br from-slate-950 via-slate-900 to-brand-700 p-5 text-white">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-white/60">
                Masa {displayCode || '…'}
              </p>
              <h1 className="mt-2 text-3xl font-semibold">Menü</h1>
              <p className="mt-2 text-sm text-white/70">
                Ürünleri seçin, notunuzu ekleyin, sipariş isteğinizi gönderin.
              </p>
            </div>
            <Link
              to={`/table/${tableCode}`}
              className="rounded-full bg-white/10 px-3 py-1.5 text-xs font-medium text-white/75 ring-1 ring-white/20"
            >
              Adisyon
            </Link>
          </div>
        </div>
      </div>

      {recovery && (
        <OrderRecoveryPanel
          record={recovery}
          qr={tableCode}
          activeSessionId={activeSessionId}
          loading={loading}
          onReload={() => setReload((n) => n + 1)}
          onFound={(id, status) => {
            finishOrderRequest(tableCode, recovery.tableSessionId, id);
            clearOrderRecovery(tableCode, recovery.requestKey);
            setRecovery(null);
            setRecovered('Önceki siparişin kaydı bulundu. ' + status + ' Yeni sipariş gönderilmedi.');
            setCart({});
            setCartMeta({});
            setNote('');
            setRequestedBy('');
            setCouponCode('');
            setCouponValidation(null);
            setReviewRequired(false);
            setOrderError('');
          }}
          onStaffConfirmed={() => {
            clearOrderRecovery(tableCode, recovery.requestKey);
            forgetBasketKey(tableCode);
            setRecovery(null);
            setUnconfirmed(null);
            setRecovered('Yeni bir sepet açıldı. Önceki sipariş iptal edilmedi veya tekrar gönderilmedi.');
            setCart({});
            setCartMeta({});
            setNote('');
            setRequestedBy('');
            setCouponCode('');
            setCouponValidation(null);
            setReviewRequired(false);
            setOrderError('');
          }}
        />
      )}
      {recovered && (
        <p
          ref={recoveredFeedback}
          tabIndex={-1}
          role="status"
          className="mb-4 rounded-2xl border border-slate-200 bg-white p-4"
        >
          {recovered}{' '}
          <Link className="font-semibold underline" to={'/table/' + encodeURIComponent(tableCode)}>
            Adisyona git
          </Link>
        </p>
      )}
      {unconfirmed && (
        <section
          ref={unconfirmedRegion}
          tabIndex={-1}
          aria-labelledby="unconfirmed-heading"
          className="mb-4 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-amber-950"
        >
          <h2 id="unconfirmed-heading" className="text-lg font-semibold">
            Sipariş sonucu bekleniyor
          </h2>
          <p className="mt-1 text-sm" role="alert">
            Sipariş sonucunu doğrulayamadık. {formatMoney(unconfirmed.displayedTotal)} tutarındaki istek
            restorana ulaşmış olabilir. Yeni bir sepet göndermeden aynı isteği kontrol edin.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleSubmit(true)}
              className="min-h-11 rounded-xl bg-slate-950 px-3 text-sm font-semibold text-white disabled:opacity-50"
            >
              {submitting ? 'Kontrol ediliyor…' : 'Aynı siparişi yeniden kontrol et'}
            </button>
            <Link
              to={'/table/' + encodeURIComponent(tableCode)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-11 items-center rounded-xl border border-amber-300 px-3 text-sm font-semibold"
            >
              Adisyonu gör (yeni sekme)
            </Link>
          </div>
        </section>
      )}
      <fieldset className="min-w-0" disabled={!!unconfirmed || !!recovery || submitting}>
        <p className="sr-only" role="status" aria-atomic="true">
          {announcement}
        </p>
        {loading && (
          <p
            role="status"
            className="mb-4 rounded-2xl bg-white px-4 py-3 text-sm text-slate-600 ring-1 ring-slate-200"
          >
            Menü yükleniyor…
          </p>
        )}
        {error && (
          <div role="alert" className="mb-4 rounded-2xl bg-rose-50 px-4 py-3 text-sm text-rose-900">
            <p>{error}</p>
            {!menuReady && !loading && (
              <button
                type="button"
                onClick={() => setReload((n) => n + 1)}
                className="mt-1 min-h-11 font-semibold underline"
              >
                Menüyü yeniden yükle
              </button>
            )}
          </div>
        )}
        {menuReady && (
          <section
            aria-label="Menüde ürün bul"
            className="mb-4 rounded-2xl border border-slate-200 bg-white px-4 py-3"
          >
            <div className="flex flex-wrap items-end gap-3">
              <label className="min-w-0 flex-1 text-sm font-semibold" htmlFor="menu-search">
                Menüde ara
                <input
                  ref={findInput}
                  id="menu-search"
                  type="search"
                  value={search}
                  maxLength={100}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Ürün veya içerik adı"
                  className="mt-1 block min-h-11 w-full rounded-xl border border-slate-300 px-3 font-normal"
                />
              </label>
              <button
                type="button"
                onClick={() => cartHeading.current?.focus()}
                className="min-h-11 rounded-xl border px-3 text-sm font-semibold"
              >
                Sepeti gör
                {cartItems.length ? ' (' + cartItems.reduce((n, l) => n + l.quantity, 0) + ')' : ''}
              </button>
            </div>
            {categories.length > 1 && (
              <div role="group" aria-label="Menü kategorileri" className="mt-3 flex flex-wrap gap-2">
                {[{ id: '', name: 'Tümü' }, ...categories].map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    aria-pressed={activeCategory === c.id}
                    onClick={() => setCategoryId(c.id)}
                    className="min-h-10 rounded-full border border-slate-300 px-3 text-sm font-semibold aria-pressed:bg-slate-900 aria-pressed:text-white"
                  >
                    {c.name}
                  </button>
                ))}
              </div>
            )}
            {(search.trim() || activeCategory) && (
              <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                <span role="status">
                  {visibleCategories.reduce((count, c) => count + c.items.length, 0)} ürün bulundu.
                </span>
                <button
                  type="button"
                  className="min-h-10 font-semibold underline"
                  onClick={() => {
                    setSearch('');
                    setCategoryId('');
                    findInput.current?.focus();
                  }}
                >
                  Filtreleri temizle
                </button>
              </div>
            )}
          </section>
        )}
        <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
          <section aria-label="Menü ürünleri" className="min-w-0 space-y-4">
            {menuReady && visibleCategories.length === 0 && (
              <p className="rounded-2xl border bg-white p-5 text-sm text-slate-700">
                {categories.some((c) => c.items.length > 0)
                  ? 'Bu filtreyle eşleşen ürün yok. Başka bir kelime deneyebilir veya filtreleri temizleyebilirsiniz.'
                  : 'Şu anda listelenecek ürün yok.'}
              </p>
            )}
            {visibleCategories.map((category) => (
              <div key={category.id} className="rounded-[2rem] bg-white p-4 shadow-sm ring-1 ring-slate-200">
                <h2 className="text-lg font-semibold text-slate-950">{category.name}</h2>
                <div className="mt-4 grid gap-3 md:grid-cols-2">
                  {category.items.map((item) => {
                    const qty = Object.entries(cart).reduce(
                      (sum, [key, value]) => (cartMeta[key]?.menuItemId === item.id ? sum + value : sum),
                      0,
                    );
                    const optionCount = item.optionGroups?.length ?? 0;
                    return (
                      <article
                        key={item.id}
                        className="overflow-hidden rounded-3xl border border-slate-200 bg-gradient-to-br from-white to-slate-50 shadow-sm"
                      >
                        {item.imageUrl ? (
                          <img
                            src={item.imageUrl}
                            alt={item.name}
                            className="h-40 w-full object-cover"
                            loading="lazy"
                          />
                        ) : null}
                        <div className="p-4">
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <h3 className="font-semibold text-slate-950">{item.name}</h3>
                              <p className="mt-1 line-clamp-2 text-sm text-slate-500">{item.description}</p>
                              {optionCount > 0 ? (
                                <p className="mt-2 text-xs font-medium text-brand-700">
                                  {optionCount} opsiyon grubu
                                </p>
                              ) : null}
                            </div>
                            <div className="text-right">
                              <span className="whitespace-nowrap text-base font-semibold">
                                {formatMoney(Number(item.price))}
                              </span>
                              {!item.isActive ? <p className="text-xs text-slate-400">Pasif</p> : null}
                              {item.isOutOfStock ? (
                                <p className="text-xs font-medium text-rose-600">Stok yok</p>
                              ) : null}
                            </div>
                          </div>
                          <div className="mt-4 flex items-center justify-between gap-3">
                            <button
                              type="button"
                              aria-label={item.name + ' sepetten azalt'}
                              onClick={() => {
                                const lines = cartItems.filter((line) => line.menuItemId === item.id);
                                if (lines.length === 1) changeQty(lines[0].key, -1);
                                else {
                                  setAnnouncement(
                                    'Seçenekleri farklı ürünlerden hangisini azaltacağınızı sepette seçin.',
                                  );
                                  cartHeading.current?.focus();
                                }
                              }}
                              disabled={qty === 0}
                              className="h-11 w-11 rounded-full border bg-white text-lg font-semibold shadow-sm disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              -
                            </button>
                            <span className="min-w-10 rounded-full bg-white px-3 py-2 text-center font-semibold shadow-sm ring-1 ring-slate-100">
                              {qty}
                            </span>
                            <button
                              type="button"
                              aria-haspopup={optionCount > 0 ? 'dialog' : undefined}
                              aria-label={item.name + ' sepete ekle'}
                              onClick={() => {
                                if (optionCount > 0) {
                                  setOptionItem(item);
                                } else {
                                  addItem(item);
                                }
                              }}
                              disabled={!item.isActive || item.isOutOfStock}
                              className="h-11 w-11 rounded-full bg-black text-lg font-semibold text-white shadow-sm disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              +
                            </button>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </div>
            ))}
          </section>

          <aside
            aria-labelledby="cart-heading"
            id="cart-panel"
            className="h-fit rounded-[2rem] bg-white p-4 shadow-sm ring-1 ring-slate-200 lg:sticky lg:top-4"
          >
            <div className="flex items-center justify-between gap-3">
              <h2
                id="cart-heading"
                ref={cartHeading}
                tabIndex={-1}
                className="scroll-mt-4 text-lg font-semibold"
              >
                Sepet
              </h2>
              <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-600">
                {cartItems.length} ürün
              </span>
            </div>
            <div className="mt-4 space-y-2 text-sm">
              {cartItems.length === 0 ? (
                <p className="rounded-2xl bg-slate-50 px-4 py-3 text-slate-500">
                  Sepet boş. Ürünlerdeki + butonuyla başlayın.
                </p>
              ) : null}
              {cartItems.map((item) => (
                <div key={item.key} className="rounded-2xl bg-slate-50 px-3 py-2">
                  <p className="min-w-0 break-words font-medium">
                    {item.name}
                    {item.optionLabel && (
                      <span className="block text-xs text-slate-600">{item.optionLabel}</span>
                    )}
                  </p>
                  {item.issue && (
                    <p role="status" className="mt-2 text-xs text-amber-900">
                      {item.issue} Bu satırı çıkarıp menüden yeniden seçin.
                    </p>
                  )}
                  <div
                    role="group"
                    aria-label={item.name + (item.optionLabel ? ', ' + item.optionLabel : '') + ' miktarı'}
                    className="mt-1 flex flex-wrap items-center gap-1"
                  >
                    <button
                      type="button"
                      className="min-h-10 min-w-10 rounded-lg border bg-white"
                      aria-label="Bir adet azalt"
                      disabled={submitting}
                      onClick={() => {
                        changeQty(item.key, -1);
                        setAnnouncement(item.name + ' bir adet azaltıldı.');
                      }}
                    >
                      −
                    </button>
                    <span className="px-1 tabular-nums">{item.quantity} adet</span>
                    <button
                      type="button"
                      className="min-h-10 min-w-10 rounded-lg border bg-white disabled:opacity-50"
                      aria-label="Bir adet artır"
                      disabled={submitting || !!item.issue || item.quantity >= 99}
                      onClick={() => {
                        changeQty(item.key, 1);
                        setAnnouncement(item.name + ' bir adet artırıldı.');
                      }}
                    >
                      +
                    </button>
                    <button
                      type="button"
                      className="ml-auto min-h-10 px-2 text-xs font-semibold underline"
                      disabled={submitting}
                      onClick={() => {
                        changeQty(item.key, -99);
                        setAnnouncement(item.name + ' sepetten çıkarıldı.');
                        cartHeading.current?.focus();
                      }}
                    >
                      Satırı çıkar
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <label className="mt-4 block text-sm">
              Adınız
              <input
                maxLength={120}
                value={requestedBy}
                onChange={(e) => setRequestedBy(e.target.value)}
                className="mt-1 min-h-12 w-full rounded-xl border px-3 py-2 outline-none focus:border-brand-500"
              />
            </label>
            <label className="mt-3 block text-sm">
              Not
              <textarea
                maxLength={500}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                className="mt-1 min-h-20 w-full rounded-xl border px-3 py-2 outline-none focus:border-brand-500"
              />
            </label>
            <label className="mt-3 block text-sm">
              Kupon Kodu
              <input
                maxLength={64}
                value={couponCode}
                onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
                className="mt-1 min-h-12 w-full rounded-xl border px-3 py-2 outline-none focus:border-brand-500"
              />
            </label>

            {couponCode.trim() ? (
              <div
                role="status"
                className={`mt-3 rounded-2xl px-4 py-3 text-sm ${currentCoupon?.valid ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'}`}
              >
                {currentCoupon?.valid
                  ? `Kupon aktif. İndirim: ${formatMoney(discount)}`
                  : (currentCoupon?.reason ?? 'Kupon doğrulanıyor...')}
              </div>
            ) : null}

            <div className="mt-4 flex items-center justify-between border-t pt-4">
              <span className="font-medium">Toplam</span>
              <span className="font-semibold">{formatMoney(total)}</span>
            </div>

            {orderError && (
              <p role="alert" className="mt-3 rounded-xl bg-rose-50 p-3 text-sm text-rose-900">
                {orderError}
              </p>
            )}
            {reviewRequired && (
              <div
                ref={reviewFeedback}
                tabIndex={-1}
                role="alert"
                className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-950"
              >
                <p>Fiyat veya kupon bilgisi değişti. Sipariş gönderilmedi. Güncel sepetinizi kontrol edin.</p>
                <button
                  type="button"
                  disabled={!menuReady || !couponReady || hasCartIssue || cartItems.length === 0 || loading}
                  onClick={() => {
                    setReviewRequired(false);
                    setAnnouncement('Güncel sepeti onayladınız. Henüz sipariş gönderilmedi.');
                  }}
                  className="mt-2 min-h-11 rounded-lg border border-amber-400 bg-white px-3 font-semibold disabled:opacity-50"
                >
                  Güncel sepeti onayla: {formatMoney(total)}
                </button>
              </div>
            )}
            {hasCartIssue && (
              <p role="alert" className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
                Menü güncellendi. İşaretli satırları düzelttikten sonra siparişinizi gönderebilirsiniz.
              </p>
            )}
            <button
              type="button"
              onClick={() => void handleSubmit()}
              disabled={!canSubmit}
              className="mt-4 min-h-14 w-full rounded-2xl bg-black px-4 py-3 font-semibold text-white shadow-sm disabled:opacity-50"
            >
              {submitting ? 'Gönderiliyor...' : 'Sipariş İsteği Gönder'}
            </button>
          </aside>
        </div>

        {optionItem && (
          <MenuOptionDialog
            key={optionItem.id}
            item={optionItem}
            onCancel={() => setOptionItem(null)}
            onAdd={(ids) => {
              addItem(optionItem, ids);
              setOptionItem(null);
            }}
          />
        )}

        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 bg-white/95 px-4 py-3 shadow-[0_-12px_30px_rgba(15,23,42,0.12)] backdrop-blur lg:hidden">
          <div className="mx-auto flex max-w-5xl items-center justify-between gap-3">
            <div>
              <p className="text-xs text-slate-500">Sepet toplamı</p>
              <p className="text-lg font-semibold text-slate-950">{formatMoney(total)}</p>
            </div>
            <button
              type="button"
              onClick={() => (cartItems.length > 0 ? void handleSubmit() : cartHeading.current?.focus())}
              disabled={cartItems.length > 0 && !canSubmit}
              className="rounded-2xl bg-black px-4 py-3 text-sm font-semibold text-white disabled:opacity-50"
            >
              {cartItems.length > 0 ? (submitting ? 'Gönderiliyor...' : 'Siparişi Gönder') : 'Sepet Boş'}
            </button>
          </div>
        </div>
      </fieldset>
    </main>
  );
}
