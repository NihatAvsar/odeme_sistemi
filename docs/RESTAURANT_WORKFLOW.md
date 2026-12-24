# Sipariş, mutfak ve müşteri ödemesi

## Masa akışı

1. Misafir masadaki QR kodu tarar. Menüdeki fiyatlar TL cinsindendir. Sepet gönderilince henüz adisyona yazılmaz.
2. Personel ürünleri, adetleri, varsa seçenekleri, notu ve kupon indirimini görür. Müşteri aynı isteği bağlantı kesintisinden sonra yeniden gönderirse aynı karar kaydı kullanılır.
3. Onay sırasında ürün ve seçenekler, stok durumu, fiyat ve kupon yeniden doğrulanır. Fiyat veya kupon değişmişse tutar sessizce artırılmaz; istek beklemede kalır. Yeni bir istek oluşturulabilir.
4. Yeni porsiyonlar ayrı mutfak fişidir. Önceden servis edilmiş veya ödenmiş kalemin geçmişi değiştirilmez. Önceki adisyona ekleme, yalnız bu yeni sepetin **net** tutarını artırır. Ödenen ana para ile bahşiş ayrıdır. Mevcut vergi, eski servis bedeli ve önceden uygulanmış indirimler yeniden hesaplanmaz.
5. Yeni siparişler için otomatik servis/kuver ücreti yoktur. Bahşiş varsayılan olarak kapalıdır.

**Örnek:** Önceki adisyon 105,00 TL, ödenmiş ana para 40,00 TL ve bakiye 65,00 TL ise; 40,20 TL'lik yeni siparişe %10 kupon uygulanınca yalnız 36,18 TL eklenir. Yeni toplam 141,18 TL, kalan 101,18 TL'dir. Önceden verilen bahşişler bu borcu azaltmaz.

### Sepette görülen fiyatı koruma

`POST /api/order-requests` sırasında istemci her kalemin **seçenekler dâhil** gördüğü birim fiyatı `items[].unitPriceMinor`, sepet indiriminin tamamını yalnız ilk kalemde `items[0].basketDiscountMinor` olarak gönderebilir (tam sayı kuruş; indirimsiz ise 0). Menü, stok, seçenekler ve kupon sunucuda doğrulanır; istemci fiyatı hiçbir zaman adisyona yazılmaz. İnceleme ile gönderim arasında fark oluşursa `409 ORDER_PRICE_CHANGED` döner, sipariş açılmaz, kupon tüketilmez. Güncel sepeti kullanıcı yeniden onaylamalıdır. Kesilen bir isteğin aynı anahtarla tekrarı önceki kaydı döndürür; aynı anahtar farklı bir tutar veya sepette kullanılamaz.

## Mutfak

Normal sıra **Yeni → Hazırlanıyor → Hazır → Servis edildi**. Yalnız yeni veya hazırlanan porsiyon mutfakta iptal edilebilir. Mutfak iptali tek başına adisyon düzeltmesi, tahsilat iptali veya para iadesi değildir. `PATCH /api/admin/kitchen/tickets/:orderItemId` hem `status` hem `expectedStatus` ister: aynı hedefe ikinci gönderim yeni bir işlem oluşturmaz; başka cihaz fişi ilerlettiyse eski tıklama 409 verir. Fiş yanıtında masa kodu ve hazırlık bilgileri vardır; QR erişim anahtarı, ödeme kayıtları ve adisyon tutarları yer almaz.

Mutfak iptali ile **adisyon kaleminin iptali** ayrı gösterilir. Adisyondan iptal edilen porsiyon geçmişte görülebilir; ödenebilir adet veya tutara eklenmez. Bir ürün katalogdan kaldırılırsa geçmiş siparişin adı ve tutarı korunur. Aynı fiyattaki farklı eski ürünler ayrı seçilebilir; silme öncesi açık kalan seçim ekranı yenilenmelidir.

## Kapanış ve ikram

- Açık adisyon veya karar bekleyen sipariş varken masa temizliğe alınmaz. Son ödeme daha önce alınmışsa son bekleyen isteğin reddi temizlik akışını yeniden değerlendirir.
- Henüz adisyonu olmayan bir masada ilk isteğin reddedilmesi ödeme veya kapanış değildir.
- %100 kuponlu bir siparişin mali toplamı sıfır olabilir. Sistem yapay bir ödeme veya bahşiş kaydı üretmez. Ücretsiz porsiyonlar mutfak fişinde kalır; en sonuncusu servis edildiğinde veya mutfakta iptal edildiğinde, başka açık hesap/istek yoksa masa temizliğe alınır. Başka bir oturumun fişi veya borcu kapatılmaz.

## Sipariş isteğinin sonucu belirsizse

Bu iş akışı **yemek siparişi** içindir; kart provizyonuna ya da tahsilata dokunmaz.

- Aynı sekmede bağlantı koparsa sepet dondurulur. **Aynı siparişi yeniden kontrol et** ilk isteği, o istek için üretilmiş aynı anahtar ve sepette onaylanan fiyatlarla yeniden dener. Sunucuda mevcut kayıt varsa ikinci fiş açılmaz.
- Sayfa yenilendiğinde uygulama sepeti yeniden kurmaz. **Sipariş durumunu kontrol et** yalnızca sunucuda kayıt arar; ad, sipariş notu, ürünler ve tutar tarayıcı depolamasına yazılmaz. Sonuç bulunduğunda onay bekliyor/onaylandı/reddedildi/iptal edildi durumlarından gerçek olanı gösterir.
- Aynı masadaki başka telefonun, yeni masa oturumunun veya süresi dolmuş cihaz oturumunun bu anahtarla sonuç okumasına izin verilmez. Kayıt bulunamaması, siparişin kesinlikle ulaşmadığı anlamına gelmez. Tekrar kontrol edin veya restoran ekibiyle teyit edin. Yeni sepete geçmek önceki siparişi iptal etmez.
- Bu hatırlatıcı yalnızca aynı tarayıcı sekmesine aittir. Sekmeyi kapatmak, site verilerini temizlemek veya masa QR'sini değiştirmek sonradan sorgulamayı engelleyebilir.

## Müşteri ödeme ekranı

Misafir kalan hesabın tamamını, bir veya birkaç ürünü, belirlediği bir tutarı ya da kalan hesaptan tek kişinin payını seçebilir. Kişi başı seçeneği herkes adına ödeme yapmaz. İndirimler, önceki ödemeler ve bekleyen rezervasyonlar dikkate alınarak **sunucu** kesin tutarı kuruş cinsinden hesaplar. Müşteri onay vermeden tutarın veya çevrim içi ödeme modunun değişmesi yeni bir onay gerektirir.

Özet ekranındaki **Deneme ödemesi** ibaresi karttan para çekilmediğini belirtir. **Çevrim içi ödeme kapalı** veya doğrulanmamış ödeme modu ile işlem başlatılamaz. Gerçek tahsilat desteği veya sağlayıcı sözleşmesi hakkında bu ekrandan bir varsayım yapılmaz. Bağlantı koparsa aynı sekmede devam etmek önceki ödeme anahtarını kullanır; yeni bir tahsilat başlatılmaz. Sonuç ekranı yalnız o tarayıcının yetkili olduğu ödeme kaydını sunucudan okuyarak başarı, bekleme, başarısızlık, iade veya doğrulanamama gösterir. URL ya da HTTP 200 tek başına ödemenin başarılı olduğu anlamına gelmez.

## Testler

- `npm --prefix server test`: kuruş hesabı, kupon, stok ve seçenek doğrulaması gibi hızlı testler.
- `RUN_ORDER_WORKFLOW_DB_TESTS=1` ile `server/src/services/order-approval.db.test.ts`: yeni ve **yalnız yerel**, test amaçlı MySQL/MariaDB üzerinde eşzamanlı onay/kupon/stok, kısmi tahsilat sonrası sipariş, mutfak durumları ve temizlik. Test, loopback dışını ve test adı kalıbı dışındaki veritabanlarını reddeder; normal müşteri veritabanına yöneltmeyin.
- `RUN_CHECKOUT_UI_TESTS=1 node --test tests/customer-checkout.browser.cjs`: yerel Vite ve Chromium ile sentetik API/Socket.IO cevapları; isteğe bağlı `CHROMIUM_PATH`. Gerçek sağlayıcıya bağlanmaz. Tam uygulama + gerçek yerel veritabanı tarayıcı testi ayrıca `tests/browser/` altındadır.


## Kasa sayımını daha sonra incelemek

**Gün sonu kontrolü** sayfasında kasa nakdi, fiziksel POS ve çevrim içi tahsilat ayrı karşılaştırılır. Tutar girmediğiniz kanal *ölçülmedi* demektir; gerçekten para yoksa **0** yazın. Örneğin nakit 75 TL eksik, POS 75 TL fazla ise toplam neti sıfır olsa bile iki kanal ayrı ayrı incelenir. Sayım kaydı bir ödemeyi düzeltmez, kasayı kapatmaz, para yatırmaz ve mali fiş oluşturmaz.

- Üstteki **CSV indir** o anki raporu ve henüz kaydetmediğiniz tutarları çıkarır. **Sayımı kaydet** ise gün, kullanıcı, saat, o anki beklenen brüt, üç kanalın sayımı, farkı ve notu ayrı bir kayıt olarak saklar.
- Gün seçip **Kayıtlı sayımlar → Kanal ayrıntıları** ile eski kayda bakabilirsiniz; **Daha eski sayımları göster** geçmişi onar kayıtla açar.
- **Sayım dökümünü indir** yalnız o kaydın verisini kullanır. Sonradan yeni bir tahsilat gelse bile dosyadaki eski beklenen tutar değişmez. Dosyadaki **fark = sayılan − kayıt anındaki brüt**; boş hücre sıfır değildir. CSV, TRY için virgüllü kuruş ve noktalı virgül ayırıcı kullanır. Personel adı veya not içerebileceği için dosyayı yalnız yetkili kişilerle paylaşın.


**Yönetim raporu:** Raporlar ekranındaki özet, gün, yöntem, masa ve ürün tabloları aynı tarih aralığı ve veritabanı görünümüyle okunur. Günlük tahsilat bahşişten ayrıdır. Ürünler yalnız tamamen tahsil edilip kapanan adisyonun kapandığı gün listelenir; bu nedenle kısmi ödeme gününde ürün tablosunun günlük tahsilata eşit olması beklenmez. Özel başlangıç ve bitiş değiştiğinde **Gösterilen dönem** eski raporu belirtir; yeni dönem yalnız **Raporu getir** ile uygulanır.

Bir kanalın farkını araştırırken **İşlemleri incele** o güne ait yerel tahsilatları en yeniden eskiye gösterir: Türkiye saati, masa kodu (varsa), ana tutar, bahşiş ve brüt. İlk sayfa en fazla 25 satırdır. Bu liste ödeme değişikliği yapmaz; banka ekstresi veya ödeme sağlayıcısının dökümü değildir. Seçili kanalın toplamı yeni hareketlerle değişmişse liste raporu yenilemenizi ister. Müşteri adı, kart bilgisi ve sağlayıcı referansı listelenmez.

Günün **CSV indir** dosyasındaki **Tahsilat toplamına dahil brüt (TL)** sütununun toplamı ekrandaki kaydedilen brütle aynıdır. Test ve kaynağı doğrulanamayan kayıtlar kendi satırlarında görünür, bu sütuna sıfır yazar; eski nakit/POS ayrımı olmayan kasa kayıtları brüte dahildir. **Ekrandaki taslak sayım** kaydedilmiş bir sayım değildir; hiç sayılmayan kanallar boş, gerçekten sıfır sayılanlar 0,00 görünür. Kaydedilmiş sayımlar için geçmişteki ilgili kaydın kendi dökümünü indirin.

**Haftalık sayım kontrolü** isteğe bağlıdır. Seçili Türkiye tarihi ve önceki altı gün için işletmenin her günkü *en son kaydedilmiş* sayımını gösterir. Sayım yoksa tahsilatın sıfır olduğunu varsaymaz. Nakit eksiği POS fazlasıyla kapatılmaz; ölçülmeyen kanal eşleşmiş görünmez. Fark her zaman kaydın alındığı andaki farktır. Üç kanalın güncel işlem adedi, adisyon ve bahşişi kayıt anındaki değerlerle ayrıca karşılaştırılır; değişiklik varsa o günün güncel raporunu açıp yeniden sayın. Bu özet bir kasa kapanışı, iade raporu veya bankaya yatan para kontrolü değildir.
