# Geliştirici doğrulaması

Bu paket hiçbir test için gerçek kart, banka hesabı veya üye işyeri anahtarı istemez. Gerçek müşteri verisi kullanmayın. Testlerde “başarılı ödeme” simülatör veya yerel sağlayıcı taklidinin doğruladığı durumu ifade eder; bankadan para çekildiğini göstermez.

## Hızlı kontrol

Önce kökte ve `server/` altında `npm ci` çalıştırın. Prisma istemcisi üretilmelidir: `npm --prefix server run prisma:generate`. Ağ erişimi gerektirmeyen birim testleri ve iki derleme:

```sh
npm test
npm --prefix server run build
npm run build
```

Geniş kapsamlı veritabanı testleri bu hızlı komutta varsayılan olarak çalıştırılmaz; çıktıda “skipped” görebilirsiniz. Birim ve gerçek veritabanı sonucu aynı değildir.

## Tek kullanımlık veritabanı ile HTTP ve işlemler

Tüm kritik grupları birlikte çalıştırmak için yeni, boş ve yalnız bu iş için ayrılmış `odeme_team_test` şemasını gösteren `INTEGRATION_DATABASE_URL` tanımlayın, ardından `npm run verify:integration` çalıştırın. Araç var olan tabloyu reddeder; şemayı üretir ve HTTP/soket, sipariş, ödeme ve rapor senaryolarını çalıştırır. Aşağıdaki komutlar aynı testleri ayrı ayrı tanılamak içindir.

Ayrı bir MySQL/MariaDB sunucusunda boş `odeme_team_test` oluşturun. Bağlantı dizesini yalnız o sürecin ortamında `DATABASE_URL` olarak sağlayın. Çalışma zamanı ve test adı korumaları üretime veya uzak adrese yöneltilmiş testi reddeder. Mevcut bir restoran veritabanına test koşmayın. Sentetik veriler yaratan testler tamamlanınca test sunucusunun kendisini kaldırabilirsiniz.

```bash
export NODE_ENV=test
npm run db:migrate && npm --prefix server run prisma:generate
cd server
RUN_PAYMENT_DB_TESTS=1 node --import tsx --test test/settlement.integration.ts test/management-reports.integration.ts
RUN_PAYMENT_REVIEW_DB_TESTS=1 node --import tsx --test test/payment-review.integration.ts
AUTH_INTEGRATION=1 node --import tsx --test src/auth/access.integration.test.ts
```

Bunlar; bağımsız isteklerin aynı bakiyede yarışmasını, tekrarları, servis yeniden başladığında bloke tutarın korunmasını, kuruş/kalem hesabını, kasiyer-POS kaydını, gün sınırını, farklı restoran/masa/personel erişimini ve sağlayıcı doğrulaması bekleyen işlemi sınar. Diğer sipariş ve mutfak entegrasyonları ilgili kaynak testinde belirtilen açık çalıştırma bayrağıyla yürütülür.

## Gerçek tarayıcı: müşteri, kasa ve mutfak

`E2E_DATABASE_URL` olarak ikinci, **tamamen boş** bir yerel test veritabanı verin. Araç mevcut tablosu olan veritabanını değiştirmez. Node ve npm kurulu olmalıdır; Playwright tarayıcısını bir kez yükleyin:

```sh
npx playwright install chromium
npm run verify:browser
```

PowerShell'de `$env:E2E_DATABASE_URL`, Bash'te `export E2E_DATABASE_URL` kullanın. İsteğe bağlı `E2E_CHROMIUM` kurumsal test ortamınızdaki Chromium yürütülebilir dosyasını gösterebilir; tercih edilen tarayıcı Playwright sürümüne uyan pakettir.

Araç geçici localhost portlarında **gerçek Express ve Vite uygulamalarını** başlatır, benzersiz personel parolaları ve sentetik restoran kullanır. Mobil ziyaretçi, kasiyer ve mutfak için ayrı tarayıcı oturumları kullanılır. Tüm sentetik personel aynı yerel IP’den giriş yaptığı için testler gerektiğinde gerçek giriş sınırını bekler; uygulamanın 10/dakika koruması gevşetilmez. Menü, bölüşme, bahşiş, ödeme, ek sipariş, servis çağrısı, kasa kapanışı ve CSV indirme sınanır. Sağlayıcı inceleme ekranının ayrı tarayıcı testinde uç durumlar için açıkça sentetik yanıtlar da kullanılır.

`E2E_SCREENSHOTS=1` sekiz gerçek uygulama görüntüsünü testin çıktı klasörüne yazar. README’ye görüntü alırken temiz yerel fixture kullanın; QR/tam bağlantı, tarayıcı çerezi, müşteri, gerçek ödeme veya anahtar içermediğini kontrol edin. Aynı testi tekrar koşmak için **yeni boş DB** seçin. Uygulamanın gerçek kullanıcı veritabanını sıfırlamak bir test adımı değildir.

## Veritabanı ve yedek

[Sürüm yükseltme](database-upgrade.md) ve [yedekten geri dönme](backup-privacy-runbook.md) kılavuzlarına bakın. Geçiş doğrulaması temiz DB, eski veri, şema geçmişi ve uygun olmayan kayıtları ayrı değerlendirmelidir. Bulut CI dosyaları repoda yer alır; yerel testin geçmesi uzak GitHub Actions koşusunun geçtiği anlamına gelmez.

## Vardiya provası: kasa, bahşiş, tekrar gelen masa

Yeni, yalnız test için ayrılmış bir loopback veritabanını `SHIFT_DATABASE_URL` olarak ayarlayın. İsim `odeme_shift_test` veya `odeme_team_test` olmalıdır; mevcut tablosu bulunan hedef reddedilir. Araç burada geçişleri uygular, sentetik menü ve personel oluşturur, gerçek Express API'yi başlatır. Gerçek kart kullanmaz ve banka/sağlayıcıya bağlanmaz.

- `npm run verify:shift`: iki ayrı masa ziyaretiyle hızlı prova. Personel girişi, sipariş/onay, kısmi deneme ödemesi, nakit+bahşiş ve POS kapanışı, aynı kasa kaydını yeniden isteme, API yeniden başlatıldığında oturum ve önceki deneme makbuzunun korunması sınanır.
- `npm run verify:shift -- --sustained`: **aynı fiziksel masa** dört dakikada bir kullanılır. 25 ziyaret arasında 96 dakika geçer; aradaki üç dakikalık temizlik süresi gerçek saatte işler. Bu bir yük testi, SLA ya da saha performansı ölçümü değildir.

Kayıtlı adisyon tutarı, gönüllü bahşiş, POS ve deneme geliri bağımsız beklentilerle kuruş cinsinden karşılaştırılır. Her ziyaretin ardından `test-results/shift/` altındaki JSON güncellenir; yalnız sentetik toplamlardır, personel parolası, QR, oturum veya sağlayıcı anahtarı içermez. İş günü **Europe/Istanbul** saatine göredir. Tek ziyaret gece yarısını keserse test durur; yeni boş veritabanıyla tekrar başlayın. Her komut kendi boş veritabanını ister.

## README galerisini güncelleme

`E2E_SCREENSHOTS=1` açıkken **tüm** gerçek Chromium testlerini temiz ve sentetik bir ortamda başarıyla çalıştırın. Sonra `npm run docs:gallery -- --collect` yalnızca README için izin verilen sekiz dosyayı alır; ekran görüntülerini, boyutlarını, özetlerini ve yakalama testlerinin yollarını `docs/screenshots/` altında kaydeder. Bir dosya eksik/tekrarlıysa veya son test koşusu geçmediyse galeri değiştirilmez. Yayından önce görüntüleri ayrıca gözle kontrol edin. Bu işlem özel QR veya müşteri bilgisini sizin yerinize tespit etmez. Mevcut galerideki kaynak ve bağlantıların doğrulaması (dosya değiştirmez): `npm run docs:gallery`.
