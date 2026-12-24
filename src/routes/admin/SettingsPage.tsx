import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { createAdminPromotion, getAdminPromotions, updateAdminPromotion, type PromotionDto } from '../../api/admin-settings';
import { adminButtonClass, adminPageClass, adminSecondaryButtonClass, adminSectionClass } from './admin-theme';

export function SettingsPage() {
  const [promotions, setPromotions] = useState<PromotionDto[]>([]);
  const [promoName, setPromoName] = useState('');
  const [promoCode, setPromoCode] = useState('');
  const [promoValue, setPromoValue] = useState('10');

  const refresh = async () => {
    setPromotions(await getAdminPromotions());
  };

  useEffect(() => {
    void refresh();
  }, []);

  return (
    <main className={adminPageClass}>
      <div className="flex items-center justify-between">
        <div>
          <p className="text-sm font-medium uppercase tracking-[0.2em] text-brand-700">Admin / Ayarlar</p>
          <h1 className="mt-2 text-3xl font-semibold">Ödeme Politikası ve Kampanyalar</h1>
        </div>
        <Link to="/admin/dashboard" className={adminSecondaryButtonClass}>Dashboard</Link>
      </div>

      <section className={adminSectionClass}>
        <h2 className="text-lg font-semibold">Hesaba otomatik ücret eklenmez</h2>
        <p className="mt-2 text-sm text-slate-600">Yeni siparişlerde servis veya kuver bedeli alınmaz. Bahşiş ayrı gösterilir ve yalnızca müşteri seçerse ödemeye eklenir.</p>
      </section>

      <section className={adminSectionClass}>
        <h2 className="text-lg font-semibold">Kampanya / Kupon</h2>
        <div className="mt-4 grid gap-3 md:grid-cols-4">
          <input value={promoName} onChange={(e) => setPromoName(e.target.value)} placeholder="Kampanya adı" className="rounded-xl border px-3 py-2" />
          <input value={promoCode} onChange={(e) => setPromoCode(e.target.value)} placeholder="Kupon kodu" className="rounded-xl border px-3 py-2" />
          <input value={promoValue} onChange={(e) => setPromoValue(e.target.value)} placeholder="İndirim" className="rounded-xl border px-3 py-2" />
          <button type="button" onClick={() => void createAdminPromotion({ name: promoName, code: promoCode || undefined, discountType: 'PERCENT', discountValue: Number(promoValue), minOrderAmount: 0, isActive: true }).then(refresh)} className={adminButtonClass}>Ekle</button>
        </div>
        <div className="mt-4 space-y-2">
          {promotions.map((promotion) => (
            <div key={promotion.id} className="flex items-center justify-between rounded-2xl border bg-white/80 px-4 py-3 text-sm">
              <span>{promotion.name} {promotion.code ? `(${promotion.code})` : ''} - {String(promotion.discountValue)}%</span>
              <button type="button" onClick={() => void updateAdminPromotion(promotion.id, { isActive: !promotion.isActive }).then(refresh)} className={adminSecondaryButtonClass}>
                {promotion.isActive ? 'Pasifleştir' : 'Aktifleştir'}
              </button>
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}
