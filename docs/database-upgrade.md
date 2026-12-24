# Veritabanını güvenli kurma ve yükseltme

Bu proje `mysql` Prisma bağlayıcısını kullanır. Uygulama çalışırken **Prisma Migrate** ve yönetici/veritabanı oluşturma yetkisi gerekmez. Yeni ortamlarda migration hesabını uygulama hesabından ayırın. Yeni kurulumda `db push` veya `migrate dev` yerine sürümlenmiş migration'ları uygulayın.

## Boş bir veritabanı

Node 24 ve npm ile proje kökünde:

```sh
npm ci
npm --prefix server ci
# DATABASE_URL bu oturumda dışarıdan tanımlı olmalı; örnek: mysql://app:...@127.0.0.1:3306/restaurant
npx --no-install prisma migrate deploy
npm --prefix server run prisma:generate
```

`npm --prefix server run seed:demo` **isteğe bağlıdır**. Yalnızca yerel, üretim olmayan bağlantıda çalışır. Verileri silmez; ikinci çalıştırmada ödeme, bakiye, personel ve QR'lara dokunmaz. İlk çalıştırma 12 rastgele masa QR'ı üretir ve Masa 12 yolunu terminalde gösterir. Bu yolu bir erişim anahtarı gibi koruyun. Varsayılan personel hesabı veya parola oluşturulmaz. Gerçek restoranda demo seed’i veya bilinen eski demo QR'larını kullanmayın.

## Mevcut kurulumu sınıflandırın

Önce sağlayıcıdan şifrelenmiş tam yedek/anlık görüntü alın; **ayrı bir staging veritabanına geri yükleyip** açtığınızı, kayıt sayılarını ve örnek adisyon/ödeme/bahşiş toplamlarını doğrulayın. Migration hesabı veya production URI’sini loglara, Git'e veya komut geçmişine yazmayın. DDL için bakım penceresi ayırın; dolu `payments` / `tables` üzerinde indeks yenileme sürelerini staging'de ölçün. Eski API, zamanlayıcılar ve yeni checkout kabulü kapalı olmalı. Ödeme sağlayıcısı ile doğrulanmamış `INITIATED`/`PENDING` kayıtları sırf zaman geçtiği için `FAILED` yapmayın: sağlayıcıyla mutabakat sağlayıp kapatmadan yayına geçmeyin; bağımsız ödeme bildirimlerini kaybetmeyin. Preflight ayrıca servis bedeli ve açık bakiye içeren eski adisyonları durdurup yetkili incelemeye yönlendirir; müşteriden geçmiş veriye dayanarak otomatik ek ücret tahsil etmeyin.

1. Hedef kopyada `npx --no-install prisma migrate status` ile migration geçmişini inceleyin. `npm run db:preflight` sayım yapar; **yazmaz**, referansları veya müşteri bilgilerini göstermez. Kayıtlı migration geçmişi bu sürümün dosyalarının ardışık başlangıcı olmalıdır; eksik ara adım, bilinmeyen adım, tekrar veya dosya özeti farkında durur. Windows/Unix satır sonu farkı tek başına hata sayılmaz. Eski tenant–masa–ziyaret–adisyon bağlarının, ödeme tahsislerinin, ödenen miktar/bakiye eşitliğinin ve mükerrer açık ziyaret/adisyonların tutarlılığı da kontrol edilir. Hata varsa hangi kontrolün durduğu yazılır; iki restoranın kaydı otomatik birleştirilmez. Okuyucu, yanlışlıkla uzak bir sisteme düz metinle bağlanmamak için yalnızca loopback adresini kabul eder. Uzak sistem gerekiyorsa yetkili, güvenli yerel tünel açın. Hiçbir komut `DATABASE_URL` yerine otomatik bir üretim bağlantısı seçmez.
2. **Eski üç migration kayıtlı, manuel değişiklik yok:** `20260505164820_init`, `20260505172432_order_requests`, `20260506120724_menu_stock_admin`. Staging'de `migrate deploy` çalıştırın. `20261224000100_catch_up_schema`, eski modelde olup SQL geçmişinde olmayan menü seçenek grupları, seçenekler, promosyonlar, restoran ayarları ve masa işlemlerini; ayrıca eksik alan, enum ve indeksleri ekler. `20261224000200_checkout_identity_close` yeni ödeme referansları, oturumlar ve kasa kapanış kayıtları getirir. `20261224000300_payment_report_indexes` son olarak ödeme durumunu işlem/oluşturma tarihiyle indeksler; mevcut `(orderId,status)` erişim yolu korunur.
3. **Daha önce `db push` / elle SQL kullanılmış:** 5 tablonun bulunması eşleşme kanıtı değildir. İlk dört migration'ın tamamına karşı, veritabanıyla aynı motorda **tam yapısal karşılaştırma** yapın. Basit yol: bu deponun `c02f145` sürümündeki `prisma/schema.prisma` dosyasını geçici dosyaya çıkarıp aşağıdaki read-only fark komutunu çalıştırın. Alternatif: ilk dört migration ile disposable bir shadow veritabanında `prisma migrate diff --from-config-datasource --to-migrations <ilk-dört-migration-klasörü> --exit-code` (`shadowDatabaseUrl` yalnızca silinebilecek ayrı bir DB olmalı). Özel trigger, event, collation, generated column veya tablolar gibi Prisma'nın modellemediği nesneleri DBA ayrıca karşılaştırmalıdır.

   ```sh
   # Git Bash / Linux / macOS; PowerShell'de dosyayı UTF-8 ile kaydedin.
   git show c02f145:prisma/schema.prisma > /tmp/odeme-legacy.prisma
   npx --no-install prisma migrate diff --from-config-datasource --to-schema /tmp/odeme-legacy.prisma --exit-code
   ```

   Dönüş `0` değilse **durun**; sıfırlama, kör `resolve`, `db push --accept-data-loss` veya tabloları silme yok. Önce staging'de veri koruyan, farklara özel bir onarım planı üretin. Tam eşleşme ve yedek doğrulandıysa **yalnızca zaten fiziksel olarak uygulanmış ve geçmişte kayıtlı olmayan** migration'ları sırasıyla `npx --no-install prisma migrate resolve --applied <tam_klasör_adı>` ile işaretleyin. Kaydı olmayan tam eski şemada işaretlenecekler ilk üçü + `20261224000100_catch_up_schema`; halihazırda üçü kayıtlıysa sadece catch-up. Sonrasında `migrate deploy` gerçek yeni migration'ı çalıştırır. **`20261224000200_checkout_identity_close` için topluca `--applied` kullanmayın.**
4. **Yinelenen sağlayıcı referansı:** preflight veya yeni tekil indeks durur. Finansal kayıtları silmek/birleştirmek, token'ları tahmin etmek ya da geçmişi otomatik yeniden etiketlemek yok. Sağlayıcının işlem kayıtları, kimlikleri ve mevcut muhasebe geçmişi ile yetkili inceleme gerekir. Aynı sorun düzeltilmeden tekrar `deploy` etmeyin. MySQL DDL tablolar arasında toplu rollback garantisi vermez. Başarısız migration'da uygulanmış DDL'i ve `_prisma_migrations.logs`'u önce inceleyin; yalnız **tam durumu** doğruladıktan ve yedekten staging üzerinde prova ettikten sonra [Prisma'nın recovery akışını](https://www.prisma.io/docs/orm/prisma-migrate/workflows/patching-and-hotfixing) kullanın.

## Kontrollü geçiş: önce plan, sonra açıkça uygula

Bakım aracının varsayılanı **salt okunur plan**dır. Önce doğrulanmış ayrı staging kopyasında prova edin. Proje kökünde, bağlantıyı sır yöneticinizden `UPGRADE_DATABASE_URL` olarak tanımlayın. Yalnız yetkili bir yerel bağlantı veya güvenli tünel kabul edilir. Araç uygulamanın `DATABASE_URL` değerini hedef seçmek için kullanmaz ve bağlantı adresi, parola, kişi veya finansal satır yazdırmaz.

~~~sh
npm run db:upgrade                 # hazırsa uygulanacak migration adlarını listeler; DDL yok
# Yedekten geri yükleme provasını doğrulayın. Tüm yazıcıları durdurun, açık ödemeleri mutabık kılın.
# Aynı oturumda UPGRADE_CONFIRM_DATABASE değerini hedef DB’nin yalnızca adı olarak ayrıca girin.
npm run db:upgrade -- --apply     # adı bire bir eşleşmiyorsa bağlantı açmadan reddeder
~~~

- **Plan:** tablo, kolon tipi, varsayılan, collation, sıralı indeks bileşenleri, FK referans/eylemleri ve check tanımları kayıtlı sürümün fiziksel envanteriyle karşılaştırılır. Ara migration atlanmışsa, çekilen dosyanın özeti değişmişse, özel tablo/indeks veya görülebilen tetikleyici/rutin/event varsa otomatik geçiş durur. Bu yol MySQL 8.4 ve MariaDB 11.8 için ayrı referanslarla sınandı. Başka motor veya beklenmedik metadata ile uyarıyı atlayıp deployment yapmayın; ayrı kopyada DBA incelemesi gerekir.
- **Uygulama:** aynı adlandırılmış DB ve aynı sabit Prisma yapılandırması üzerinden ilerler; ikinci bir kontrollü geçişi DB oturum kilidiyle engeller. Diğer API/işçileri durdurmaz ve başka bir operatörün farklı bir migration aracını çalıştırmasını engellemez. `UPGRADE_CONFIRM_DATABASE` bir yetkilendirme mekanizması değil, hedefi yanlış seçmeyi önleyen ikinci kontroldür. Doğru sunucu/tünel ve kullanıcı yetkilerini ayrıca doğrulayın.
- **Son kontrol:** Prisma şema farkı sıfır, migration geçmişi tam, geri-yükleme denetimi temiz olmalı. Adisyon, kalem, ödeme, tahsis ve bahşiş sayıları/finansal toplamları geçiş öncesi ve sonrası bellekte karşılaştırılır; ham rakamlar loglanmaz. Bu toplamlar harici PSP mutabakatı, tek tek kayıt kimliklerinin kanıtı veya mali yedek değildir. Ödemelerin demo/canlı tipi tarihsel olarak bilinmiyorsa kayıt sessizce sınıflandırılmaz.
- **Sonuç:** sıfır çıkış ve `state: ready` (uygulanacak plan), `current` (güncel, DDL yok), `applied` (deploy ve denetim tamamlandı). `1` ise araç deploy başlatmadı. `2` ise deploy denendi ve doğrulama tamamlanmadı; kısmen uygulanmış DDL olabilir. Checkout’u kapalı tutun; aşağıdaki kurtarma adımlarını uygulayın. Otomatik rollback, baseline işaretleme, seed, ödeme başlatma veya açıklanamayan kaydı silme yoktur.

Bu envanter yalnız hesabın görme yetkisi olan nesneleri inceler; özel nesnelerin ve izinlerin tamamını yetkili DBA ayrıca kontrol eder. Oturumun metadata okuma yetkisini ve gerçek yedekten dönüşü doğrulamadan bu bir “canlıya hazır” onayı değildir. Yeni migration ekleyen geliştirici her iki motor için `npm run db:verify` çıktısındaki taze **sentetik** şema özetini denetleyerek `server/scripts/schema-shapes.json` kaydını ekler. Eski özetleri bir üretim DB’sinden hesaplayıp güncellemeyin. `db:migrate` hâlâ standart Prisma yoludur; korumalı komut onun yerine kendiliğinden devreye girmez.

## Yayın ve geri dönüş

Başlangıç/bitiş kontrolü: `migrate status`, ardından `npx --no-install prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code` (`0` beklenir); eski örnek adisyon, ödeme, tahsis ve bahşişler ile sayaçları karşılaştırın. `isTest=NULL` tarihsel ödeme kaydının demo/canlı türünün bilinmediğini belirtir; gerçek gelir varsayılmamalıdır. Eski adisyonlardaki servis bedeli ve ödenmiş toplam değişmez; yeni zorunlu ücret ayarı sıfır/kapalı olur. Eski QR'lar (güvenli biçimde değilse) yeniden oluşturulup basılmalı, personel hesapları provision edilmeli. Personel/QR/customer login ve demo sağlayıcı üzerinden paralel ödeme senaryolarını **ayrı test ortamında** smoke-test edin; sonra trafiği açın.

Trafik açılmadan geri dönüş gerekiyorsa uygulamayı kapalı tutup prova edilmiş yedeğe **ayrı bir DB'de** dönün. Trafik açıldıktan sonra eski yedeğe kör dönüş yeni ödemeleri kaybettirir veya tekrar çekime neden olabilir; yazımları durdurun, tüm yeni hareketleri ve sağlayıcı bildirimlerini mutabık kılın, mümkünse ileri yönlü onarım yapın. Eski API'yi yeni finansal akışla eşzamanlı veya otomatik geri alma olarak çalıştırmayın. Migration'lar **canlı ödeme/iadeyi tetiklemez**.

## Gerçek motorla tekrar edilebilir test

CI, `mysql:8.4` ve `mariadb:11.8` üzerinde bağımsız işler tanımlar. `bash tools/prove-database.sh mysql:8.4` (veya `mariadb:11.8`) yalnız loopback’e bağlı geçici bir Docker konteyneri, rastgele parola ve kısa ömürlü test CA/sertifikalarıyla doğrulanmış TLS üzerinden aynı testi çalıştırır; konteyneri, veriyi ve anahtarları çıkışta temizler. Yerelde boş, ayrı bir test sunucusu kullanın. `ODEME_TEST_ADMIN_URL` yalnız loopback'e bağlanan, **veritabanı adı içermeyen** geçici yönetim bağlantısıdır; kullanıcının `odeme_mig_…` isimli geçici veritabanlarını oluşturup yönetebilmesi gerekir. `npm run db:verify` rastgele seçilen, çakışırsa benimsenmeyen isimler kullanır; yalnız kendisi oluşturduğu DB'leri temizler. `DATABASE_URL` bu testte alternatif olarak kabul edilmez.

```sh
# Örnek; parolayı Git'e veya kalıcı komut geçmişine yazmayın.
# ODEME_TEST_ADMIN_URL=mysql://test-user:...@127.0.0.1:3306/ dışarıdan tanımlı
npm run db:verify
```

Boş/replay, üç eski migration'dan dolu yükseltme, geçmişsiz ama tam eşleşen baseline'ı açıkça benimseme, duplicate token halinde hatalı yükseltmenin fail-closed kalması ve iki kez seed sonrası finansal geçmiş/QR korunumu ayrı ayrı doğrulanır. Bu altyapı testi canlı ödeme sertifikasyonu değildir.

### Uzak DB bağlantısı

API ve Prisma CLI, uzak sunucuya aynı doğrulama politikasını uygular. `127.0.0.1`, `localhost` ve `::1` dışında **TLS zorunludur**; özel ağ IP'si veya Docker/Kubernetes servis adı da uzaktır. Yerel güvenli tünel kullanıyorsanız hedefe kadar olan tüneli ayrıca doğrulayın. Sunucunun TLS'i, uygun CA güveni ve DNS adı/IP SAN eşleşmesi olmadan yayına geçmeyin. Yerelde doğrulanmış TLS'i de `?sslaccept=strict` ile zorunlu tutabilirsiniz. İşletme ortamında DB hesabına `REQUIRE SSL` uygulamak ikinci bir denetim katmanıdır.

Özel CA için sistemde korunan **açık** CA sertifikasının mutlak yolunu, URL-encoded `sslcert` parametresinde verin; örneğin `?sslaccept=strict&sslcert=%2Frun%2Fsecrets%2Frestaurant-ca.pem`. Parola, özel anahtar veya certificate içeriğini URL/README'ye yapıştırmayın. Desteklenen diğer seçenekler `connection_limit` (1–512), `connect_timeout` (1–300 sn), `pool_timeout` (1–3600 sn) ve `socket_timeout` (0–86400 sn). Bilinmeyen/çift parametreler ve sertifika doğrulamasını kapatan ayarlar hata verir. Bu sürümde mTLS istemci kimliği ve Unix socket DSN seçenekleri uygulanmamıştır; bu gereksinimde onları URL'ye ekleyip yok sayıldıklarını düşünmeyin.

Sürücü davranışı için [MariaDB Connector/Node.js bağlantı seçenekleri](https://mariadb.com/docs/connectors/mariadb-connector-nodejs/node-js-connection-options), CLI şeması için [Prisma 7 MySQL bağlantı parametreleri](https://www.prisma.io/docs/orm/v7/core-concepts/supported-databases/mysql).

### Rapor sorgu planı

40 sentetik restoran, 12.000 adisyon ve 80.000 ödeme üzerinde tek yoğun restoranın bir günlük sorguları, `ANALYZE TABLE` ardından `EXPLAIN` ile karşılaştırıldı. MariaDB 11.8 ve MySQL 8.4, bekleyen ödeme incelemesinde tam tarama yerine `(status,createdAt)` aralığını; günlük kapanışta `(status,processedAt)` aralığını seçti. Test günündeki plan tahminleri sırasıyla 42 ve 1.398 aday ödeme satırıydı. Bunlar gecikme ölçümü veya üretim garantisi değil; gerçek dağılım için benzer `EXPLAIN` kontrolü yapın. İndeksler müşteri sorgularındaki tenant filtresinin alternatifi değildir.

Sentetik native yedek/geri yükleme provası, veri minimizasyonu ve salt okunur saklama envanteri için [yedek ve gizlilik runbook’u](backup-privacy-runbook.md).

Geri yüklenen staging kopyasının beklenen migration dosyaları, FK bağları, açık adisyon ana parası ve bahşiş kayıtlarının salt okunur kontrolü: [`db:restore:audit` ve çıkış kodları](backup-privacy-runbook.md#yüklenen-kopyayı-trafiğe-açmadan-önce).
