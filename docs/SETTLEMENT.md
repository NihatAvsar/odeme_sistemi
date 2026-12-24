# Adisyon ve ödeme mutabakatı

Bu sürümde çevrim içi sağlayıcılar **mock veya iyzico sandbox** kullanır. Kasadaki nakit ve fiziksel POS kayıtları personelin “parayı aldım” beyanıdır; uygulama fiziksel terminalden çekim yapmaz. Sandbox ödemesi bir deneme adisyonunu kapatabilir, gerçek banka tahsilatı sayılmaz. Test ve gerçek operasyonu aynı adisyonda karıştırmayın. Canlı banka ödemesi, otomatik iade ve fiskal belge bu akışın parçası değildir.

## Müşteri neyi onaylar?

1. QR ile açılan masa oturumu, siparişe erişimi sınırlar. `POST /api/payments/quote` o andaki bakiyeyi ve isteğe bağlı bahşişi döndürür **ama ödeme oluşturmaz**.
2. `POST /api/payments/initiate` güncel sunucu tutarıyla **aynı** anapara, teklifte görülen açık `checkoutMode` (TEST/LIVE) ve yeni işlem için tek bir `idempotencyKey` alır. Değişen teklif `409 PAYMENT_QUOTE_CHANGED` olur; yeni fiyat otomatik olarak çekilmez. Ağ hatasında **aynı içeriği aynı anahtarla** tekrar gönderin.
3. `GET /api/payments/:paymentId/status` yalnızca işlemi başlatan tarayıcının geçerli misafir çereziyle özel fiş durumunu okur. Aynı masadaki başka telefon ortak adisyonu görebilir ama bu fişin tutarı, bahşişi veya onayı ona açık değildir. Masanın kapanması tek başına özgün tarayıcının fişini bozmaz. Çerez silinmiş ya da süresi dolmuşsa kasa yardımcı olmalıdır; yeni ödeme başlatmayın. Bir dönüş URL'si, HTTP 200 ya da sağlayıcıya yönlenmek ödeme kanıtı değildir. `POST /api/payments/confirm` kayıtlı sağlayıcı işlemini kontrol edebilir. Müşteri başka bir sağlayıcı referansı seçemez.
4. Kasa nakit/fiziksel POS için ayrıca `tableId`, görüntülenen `orderId`, `expectedRemainingCents`, `method` ve aynı denemeye ait anahtarı gönderir. Tutar/adisyon değişmişse tahsilat kaydedilmez. “Hesap istendi” bildiriminin çözülmesi ödeme değildir.

## Kasada parçalı tahsilat

Bir müşteri **30,00 TL** hesabın 9,97 TL'sini nakit ve 0,03 TL'yi gönüllü bahşiş olarak verir. Kasiyer o anda gördüğü **30,00 TL bakiye** ile **9,97 TL adisyon payını** ve **0,03 TL bahşişi** ayrı kaydeder. Kasa gün sonuna nakit brüt 10,00 TL yansır; masada 20,03 TL kalır. Başka bir müşteri bu kalan tutarı fiziksel POS veya nakitle ödeyebilir. Verilen para üstü ne tahsilat ne bahşiştir.

`POST /api/admin/tables/:tableId/cash-settle` yalnız restoranın kasiyeri veya sahibi içindir:

```json
{
  "orderId": "adisyon-id",
  "expectedRemainingCents": 3000,
  "amountCents": 997,
  "tipCents": 3,
  "method": "CASH",
  "idempotencyKey": "ornek-tek-fiziksel-tahsilat"
}
```

- Tüm alanlar TL değil **kuruş** kabul eder. `amountCents` verilmezse gördüğünüz bakiyenin tamamıdır; `tipCents` verilmezse sıfırdır. Her gerçek tahsilata yeni ve tekil bir anahtar üretin.
- Yöntem `CASH` (nakit) veya `TERMINAL` (harici fiziksel POS) olabilir. Bu işlem ödeme başlatmaz; yalnızca gerçekten teslim alınmış tutarı kayda geçirir. Kart bilgisi gönderilmez.
- Başarılı yanıtta kasanın fişi, anapara (`amount`), bahşiş (`tipAmount`) ve brüt (`total`) **TL** olarak gelir. Yeni bakiyeyi sunucudan yenileyin. Kısmi tahsilat masayı kapatmaz veya belirli bir ürünü “ödendi” olarak işaretlemez.
- Kalan bakiye ekran açıkken değişirse `409 PAYMENT_QUOTE_CHANGED` döner. Tutarın bir kısmı doğrulanmayı bekleyen başka bir ödemede ayrılmışsa kasa yalnızca o rezervasyonun dışındaki kısmı kaydedebilir. Masanın kalanının tamamını böyle bir durumda kaydedemez.
- İstek gönderildikten sonra bağlantı kesilirse, parayı tekrar almayın; **aynı içerik + aynı anahtar** ile sonucu kontrol edin. Farklı bir tutar/bahşiş/yönteme aynı anahtar kullanılamaz.

## Değişmezler

- Para aritmetiği tam sayı **kuruş** üzerinden yapılır; DB'ye iki ondalık basamakla yazılır. `Payment.amount` yalnızca adisyona uygulanan anaparadır. Sağlayıcı brüt tutarı = anapara + isteğe bağlı `tipAmount`. Yalnız bahşişte anapara sıfırdır; bu işlem adisyon bakiyesini değiştirmez.
- Yeni bir teklif/tahsilat için açık adisyonda `total = paidTotal + remaining` olmalı; işlenmiş başarılı ödeme anaparalarının toplamı `paidTotal` ile örtüşmelidir. Tutarsız geçmiş otomatik düzeltilmez; kasa incelemesine bırakılır.
- **Tam hesap:** bekleyen başka anapara varsa bloklanır. **Serbest tutar:** ayrılmamış kalan tutarı aşamaz. **Eşit bölüşme:** o andaki ayrılmamış bakiyenin belirtilen kişi sayısına bölünmüş tek payıdır (gerekirse bir kuruş yukarı); aynı anda tüm kişilere ödeme yaratılmaz.
- **Kalem bazlı:** ekranda gruplu görünen ürünler somut sipariş satır/adetlerine ayrılır. Aynı satırda iki kişi aynı adedi ayıramaz. İndirimler, varsa tarihsel ücret/vergi ve daha önceki serbest ödemeler, henüz ayrılmamış ürünlerin fiyat ağırlıklarına dağıtılır. Birikimli tam sayı bölmesi yuvarlama farkını yutmaz. Ürünlerin liste fiyatı ile kalan adisyondan düşecek pay farklı olabilir; müşteri sunucu teklifini görür.
- Her yeni onay, kasa tahsilatı ve sipariş eklemesi aynı sırayla fiziksel masa -> ziyaret -> adisyon kilidi alır. `INITIATED` ve `PENDING` ödeme anaparası ile ayırdığı satırlar başka tahsilat için kullanılamaz. `FAILED/CANCELLED` kayıtları geçmişte kalır ama bloke etmez. Bahşiş anaparayı bloke etmez.
- Sağlayıcıya ağ çağrısı DB işleminin **dışındadır**. Kesin başarıdan sonra ödeme durumu, ürün adetleri, kalem tahsisi, anapara, bahşiş, kapanış ve denetim kaydı tek veritabanı işlemi içinde uygulanır. Tekil sağlayıcı ödeme/işlem kimliği başka bir fişe bağlanırsa tüm kayıt geri alınır. Yenilenen callback ne bakiye ne bahşişi ikinci kez işler.
- Süpürge veya QR girişi masayı ancak kilit altındaki **güncel** temizlik süresi geçmişse, masaya bağlı açık ziyaret/adisyon/bekleyen sipariş yoksa boşaltabilir. Önceki temizlik turundan kalan bir liste ya da başka bir misafirin açtığı ziyaret asla zorla kapatılmaz. Temizlik/boşalma bildirimi ancak veritabanı işlemi tamamlandıktan sonra gönderilir.
- Adisyon ancak anapara gerçekten sıfırlandığında kapanır. Bekleyen sipariş talebi veya başka açık adisyon varsa masa ziyareti kapanmaz. Yarışlarda gerçek zamanlı başarı/temizlik olayı finansal işlem commit edildikten sonra yayınlanır.

## Aynı anahtar geri geldiğinde

| Yerel kayıt | Ne yapılır? | Güvenli sonraki adım |
|---|---|---|
| Kayıt yok | Yetkili oturum, teklif ve bakiye kontrolü; uygun ise ödeme ve ayırdığı satırlar birlikte oluşturulur. | Tutar değiştiyse müşteriye yeni teklif gösterilir. |
| `INITIATED`, iç işaret `READY` | Bu protokolde henüz gönderim hakkı alınmamıştır. Yalnızca bir çağrı `CLAIMED` işaretini denetim kaydıyla birlikte commit edebilir; ancak bundan sonra sağlayıcıya gider. | Aynı anahtarla/aynı içerikle devam edilebilir. Bu sırada ziyaret kapanmışsa gönderim yapılmadan iptal edilir. |
| `INITIATED`, `CLAIMED` / `UNKNOWN` / güvenilir işaret yok | Form oluşturma isteği sağlayıcıya ulaşmış olabilir. Yeni initialize gönderilmez; tutar/kalem ayrılmış kalır. | Yerel ödeme no ile yetkili uzlaştırma; incelemeden tekrar çekim, kasa tahsilatı veya zaman aşımına bakıp blok kaldırma **yok**. |
| `PENDING`, kayıtlı sağlayıcı referansı var | Aynı yerel işlem/varsa güvenli kayıtlı yönlendirme döner; yeni form yaratılmaz. | Müşteri eski denemeden devam eder. Yetkili kasa aynı restorandaki doğrulanabilir iyzico sandbox kaydını tekrar sorgulayabilir. Mock, elle “ödendi” yapılamaz. |
| `SUCCESS` | Mevcut fiş döner. | Tahsilat/bahşiş/kapanış/denetim tekrar uygulanmaz. |
| `FAILED` / `CANCELLED` | Aynı anahtar aynı terminal sonucu döndürür. | Müşteri isterse yeni teklif ve **yeni** anahtarla yeni bir deneme yapar. |
| Anahtar başka bir cihazdan geldi ya da farklı adisyon, tutar, kalem, bahşiş, kişi sayısı veya yöntemle geldi | `409 IDEMPOTENCY_KEY_CONFLICT`. | Önce özgün denemeyi bulun; rastgele yeni anahtar üreterek tekrar gönderme döngüsü kurmayın. |

**Garanti sınırı:** uygulama doğrulanmış bir sonucu yerel deftere iki kez yazmamayı ve gönderim hakkı alındıktan sonra otomatik yeni bir başlatma yapmamayı hedefler. İnternet üzerinden “para kesinlikle yalnızca bir kez hareket etti” garantisi vermez. Örneğin gönderim işareti commit edildikten hemen sonra süreç durursa, dış dünyaya isteğin gidip gitmediğini yalnız yerel kayıttan ayırt etmek mümkün değildir. Doğrulanmış bir referans yoksa sistem belirsizliği başarıya, başarısızlığa veya serbest bakiyeye çevirmemelidir.

## Sorun anında

- **`PAYMENT_QUOTE_CHANGED / ITEMS_UNAVAILABLE`**: bu istek için yeni form açılmadı. Masayı ve teklifi güncelleyin; müşteriden yeniden onay alın.
- **`BALANCE_RESERVED`**: başka ödeme adisyon/kalem üzerinde bekliyor. Önce mevcut fişin durumunu bulun. Cihazı yenilemek, tarayıcıdan dönmek ya da bir süre geçmesi ödeme iptali değildir.
- **`PAYMENT_PROVIDER_UNCERTAIN`**: sağlayıcıdan güvenilir sonuç alınamadı. Fişin salt okunur durumunu kontrol edin; kaydı ve ayrılan tutarı koruyun. Kesin doğrulanmış sağlayıcı başarısızlığı ile bağlantı hatası aynı değildir.
- **`PAYMENT_RECONCILIATION_REQUIRED` veya referans çakışması**: restoranın yetkili personeli yerel ödeme numarası, denetim izi, sağlayıcı/terminal fişi ve varsa banka mutabakatını karşılaştırsın. Kart numarası, ham sağlayıcı cevabı, yönlendirme token'ı veya gizli anahtar kayda/sohbete eklenmesin. Referans ve tutar eşleşmeden elle SQL ile durum/ödenen tutar değiştirmeyin. Bu sürümde keyfi blok kaldırma ya da canlı iade düğmesi yoktur.
- Eski `isTest = null` kayıtlar, yeni doğrulanmış gerçek işlem gibi etiketlenmez. Şema geçişi için [veritabanı yükseltme notları](database-upgrade.md).

## Tekrarlanabilir doğrulama

Saf fiyat testleri: `cd server && node --import tsx --test src/services/payment-domain.test.ts` (250 farklı sepet dahil). Entegrasyon için yalnız **tek kullanımlık**, yerel bir MySQL/MariaDB ve boş `odeme_test` veritabanı kullanın. Geçerli test `DATABASE_URL` ayarlı olmalı; gerçek işletme DSN'si, kart veya iyzico anahtarı kullanılmaz.

```sh
# Proje kökü; bağımlılıklar kurulu.
npx prisma migrate deploy --config prisma.config.ts
npm --prefix server run prisma:generate
cd server
RUN_PAYMENT_DB_TESTS=1 PAYMENT_PROVIDER=mock-stripe node --import tsx --test test/settlement.integration.ts
```

Entegrasyon testi yalnızca loopback test veritabanına izin verir ve kendi benzersiz kayıtlarını temizler. Tam akış gerçek HTTP rotası, QR erişim çerezi ve kalıcı veritabanı kullanır. Sağlayıcı davranışı ise yerel simülasyondur; bu testler banka sertifikasyonu, gerçek kart bağlantısı veya canlı işlem kanıtı değildir.



## Tek adisyonda kayıt kontrolü

Masa detayı → **Adisyon kontrolü → Kayıtları karşılaştır** ile kasiyer veya işletme sahibi, seçili adisyonun yerel kayıtlarını tek bir anda okuyabilir. Görülen bakiye, ödeme fişlerine işlenen ana para ve henüz sonuçlanmamış ödemelerin ayırdığı ana para ayrı gösterilir; bahşiş bu rakamlara eklenmez. **Kayıtlar birbiriyle uyumlu**, banka veya sağlayıcı mutabakatı yapıldığı anlamına gelmez.

Kayıtlarda örneğin eski bir bekleyen ödeme, karşılığı olmayan tutar veya mevcut porsiyonu aşan bir ayırma varsa neden gösterilir. Sistem bu tür kayıtları kendiliğinden düzeltmez, iptal veya iade yapmaz; yeni tahsilatı reddeder. Eski fişleri ve gerekiyorsa sağlayıcı ekstresini kontrol edin, aynı ödemeyi yeniden başlatmayın.

`GET /api/admin/tables/:tableId/bills/:orderId/integrity` sadece oturumdaki restorana ve belirtilen masaya ait adisyonu, sahibi/kasiyeri için okur. Müşteri ismi, ödeme bağlantısı, sağlayıcı referansı veya QR anahtarı içermez. Sonuç `ALIGNED`, `REVIEW_REQUIRED` ya da `LIMIT_REACHED` olabilir. Hızlı ekran en fazla 500 adisyon satırı, 100 bekleyen ödeme, 1.000 ayırma ve 1.000 başarılı fişi inceler; geniş kayıtlarda kısmi sonucu doğruymuş gibi sunmaz.
