# Geri yükleme provası ve veri saklama

## Yedeği ayrı bir veritabanına geri yükleyebiliyor muyuz?

`bash tools/prove-database.sh mariadb:11.8` veya `bash tools/prove-database.sh mysql:8.4`, migration testinden sonra **native dump → boş hedefe restore** testi de yapar. Gereksinimler: Node 24, `npm ci`, `npm --prefix server ci`, üretilmiş Prisma Client, Bash, Docker ve OpenSSL 3. Gerçek restoran bağlantısı/verisi, ödeme anahtarı veya kart gerekmez. Araç rastgele parola ve kısa ömürlü CA ile yalnız 127.0.0.1'e bağlı bir test sunucusu oluşturur. İş bitince yalnız oluşturduğu konteyneri/volume'u ve geçici dosyaları kaldırır.

Halihazırda **ayrı ve silinebilir yerel** bir test sunucunuz varsa `ODEME_TEST_ADMIN_URL` ile `npm run db:restore:verify` kullanılabilir. İlgili motorun `mariadb-dump` + `mariadb` veya `mysqldump` + `mysql` programları `PATH` üzerinde olmalı. Bağlantı URI'si sunucuyu gösterir; **bir veritabanı ismi verilemez**. Test iki yeni, rastgele ve çakışırsa reddedilen veritabanı yaratır. Bir müşteri yedeğini bu komuta vermeyin; kabul etmez.

Prova şu sırayı çalıştırır:

1. Sürümlenmiş SQL migration'ları uygulanır. Sentetik adisyon, tahsis, bahşiş, günlük kapanış, devre dışı personel ve süresi geçmiş oturum eklenir. Örnek adisyon 285,00 TL; ödenen ana para 65,00 TL, kalan 220,00 TL, ayrıca 3,00 TL bahşiştir.
2. Motora uygun native araçla InnoDB için `--single-transaction` mantıksal yedeği alınır. Dump'a veritabanı oluştur/sil/seç komutu konulmaz. Parola komut argümanına, dump içeriği loga çıkmaz. **Yalnız sentetik** dump 0600 yetkili geçici dosyadadır; bu aracın ürettiği dosya şifrelenmiş üretim yedeği değildir.
3. Kaynağa yedekten sonra bir denetim kaydı eklenir. Dump farklı ve boş bir veritabanına yüklenir. Tüm uygulama tablolarının ve `_prisma_migrations` satırlarının test verisi özetleri birebir eşit olmalıdır; sonraki denetim kaydı hedefe taşınmamalıdır.
4. Hedefte Prisma durum/şema kontrolü, saklama envanteri ve tekrarlı `migrate deploy` çalışır. Demo seed iki kez çağrılınca geçmiş bakiye, QR, ödeme ve kapanışlar **değişmemelidir**. Prova gerçek bir restoranda seed çalıştırılmasını önermez. Makul bir RPO/RTO veya canlı kart onayı sağlamaz.

**Gerçek geçiş:** staging kopyasını dış ödeme, webhook ve bildirimlerden ayırın. Veritabanı şeması dışındaki kullanıcı/yetki, anahtar, saklı yordam/event/trigger, zamanlanmış işler, dosya depoları ve CDN/proxy yapılandırmasını ayrıca envantere alın. Üretim yedeğini şifreli, ayrı erişimli bir hedefte tutun; geri yükleme hesabını uygulama hesabından ayırın. DBA, InnoDB dışı tabloları ve eşzamanlı DDL'yi ayrıca değerlendirmeli. Yazı geldikten sonraki geri dönüşte yalnız dump ile yetinmeyin: sağlayıcı zaman noktası/binlog durumu ve ödeme kayıtlarıyla uyuşan kurtarma sınırı belirlenmelidir. Yeni bir ortama restore edilen etkin oturumları, yayımlanmış masa QR'larını ve sağlayıcı erişimini incelemeden gerçek trafiği açmayın. [MySQL yedek programı](https://dev.mysql.com/doc/refman/8.4/en/mysqldump.html) ve [MariaDB yedek programı](https://mariadb.com/docs/server/clients-and-utilities/backup-restore-and-import-clients/mariadb-dump) motorlara özel seçenekleri açıklar.

## Hangi kişisel veya erişim sağlayan veri tutulabilir?

| Kayıt | Amaç ve üretimde yapılacak kontrol |
|---|---|
| `staff_accounts`, `staff_sessions`, `table_guest_sessions` | Kimlik ve erişim denetimi. Parolayı veya oturum çerezini saklamayın; türetilmiş parola/oturum değerleri de hassastır. Tarihi geçmiş oturum satırını reddetmek ile onu DB'den silmek farklıdır. Yetki kaldırma/oturum iptalini ve temizlik politikasını ayrı sınayın. |
| `tables.qrToken` | Basılmış QR'ın eşleşmesi için saklanır. Yedekte veya tam URL logunda bulunan token masa erişimi sağlayabilir. Görsel, CSV, ekran kaydı, CDN/vekil logu ve hata takibi gibi ikinci kopyaları da koruyun; gerçek QR görsellerini kamuya açık README'ye koymayın. |
| `payments`, `payment_allocations`, `tips` | Finansal geçmiş, mutabakat ve itirazlar. Tutar, para birimi ve sağlayıcı işlem kimlikleri gerekir; müşteri etiketi (`payerName`) isteğe bağlıdır. Sağlayıcı token'ı ve yönlendirme URL'si (`providerRef`, `redirectUrl`) işlem kimliğinden farklıdır; günlük loga/rapor CSV'sine koymayın. Sağlayıcıya ait ham istek/yanıtı, PAN/CVV veya kart başlıklarını metadata'ya eklemeyin. Eski JSON alanlarının temiz olduğunu yeni şema tek başına ispatlamaz. |
| `order_requests`, `table_actions`, kapanış notları | Sipariş ve kasa iş akışı. Serbest metne isim, telefon, adres, kart bilgisi veya sağlık bilgisi yazmamalarını personele belirtin. Bir notun kendisi operasyon tablosunda bulunuyorsa denetim kopyasına tekrar koymak yerine durum/geçiş kimliğini tercih edin. Kapanıştaki personel adı ve zaman damgası çalışanla ilişkilidir. |
| Uygulama/vekil logları, `audit_logs` | Hata ve eylem takibi. Tam URL/query, cookie, istek/yanıt gövdesi yerine rota ailesi, istek ID'si, durum kodu ve süre genellikle yeterlidir. Eski uygulama/denetim kayıtlarında ham IP, tam User-Agent veya serbest metin bulunabilir. Anahtar adına dayalı maskeleme isimsiz metindeki kişisel veriyi tanımaz. Üretimde log alıcınızda bunu ayrıca kontrol edin. |

`npm run db:retention:check` yalnızca **sayaç** döndürür: süresi geçmiş personel/ziyaret oturumları; son durumdaki ödeme satırında kalan yönlendirme URL'leri; müşteri etiketi bulunan ödemeler ve ağ bağlamı içeren audit kayıtları. Ad, IP, token, URL, not veya satır kimliği döndürmez. Kayıtları silmez/anonimleştirmez; `0` sonucu başka bir log hedefinde kişisel veri olmadığı anlamına gelmez. İadeler, itirazlar, muhasebe kayıtları veya yasal koruma altında olabilecek satırları topluca temizleme komutu yoktur.

**Pilottan önce sahip atayın:** her veri sınıfı için amaç, erişebilen roller, etkin sistemde tutma süresi, yedekteki kopyanın son kullanma tarihi, silme/anonimleştirme yöntemi ve etkin itiraz/koruma istisnası belirlenmeli. Olay günlükleriyle mali kayıtları aynı süreye bağlamayın. Saklama politikasını onaylatıp önce dry-run sayaçlarını, sonra kontrollü temizliği ve geri yüklenmiş eski kopyalarda yeniden uygulanmasını test edin. Belge belirli bir hukuki saklama süresi, KVKK/PCI uyumluluğu veya otomatik temizlik garantisi vermez.

## Yüklenen kopyayı trafiğe açmadan önce

Üretim üzerinde değil, yedekten **ayrı bir veritabanına yüklenen, ödeme sağlayıcılarından ve müşterilerden yalıtılmış** staging kopyasında çalıştırın. İlgili uygulama sürümünü kullanın. Sadece okuma yetkisine sahip kullanıcıyla `RESTORE_AUDIT_DATABASE_URL` değişkenini güvenli şekilde tanımlayın. Bu komut ortamın normal `DATABASE_URL` değerini kabul etmez; yerel bağlantı/güvenli tünel üzerinden **adı belirtilmiş** veritabanına bağlanır. Parolayı komut geçmişine veya Git'e kaydetmeyin.

```sh
npm run db:restore:audit
```

- **Çıkış 0:** Kontrol edilen alanlar tutarlı. **2:** İncelenecek en az bir tutarsızlık var, geçişi durdurun. **1:** Bağlanılamadı veya kontrol tamamlanamadı; veri hakkında sonuç çıkarmayın. Hiçbir tutar, ad, token ve satır kimliği basılmaz ya da veri düzeltilmez.
- Araç beklenen uygulama tablolarını ve InnoDB motorunu, uygulanmış migration dosyalarının özetlerini (LF/CRLF farkına izin vererek), beklenen yabancı anahtarları ve ebeveyni eksik satırları kontrol eder. Açık adisyondaki ödenmiş ana parayı başarılı ödeme kayıtlarıyla; tanımlı ödeme bahşişini ayrı bahşiş kaydıyla karşılaştırır. Başka restorana bağlanan veriler, bekleyen tahsilatın kalan tutarı aşması gibi durumlar ayrıştırılır.
- `advisory.unresolvedPayments` incelenecek, sonucu belirsiz ödemelerin sayısıdır. `historicalModeUnknown` test/canlı ayrımı bilinmeyen eski kayıtlardır. Tek başlarına bozuk veri anlamına gelmez; onları başarı varsaymayın veya otomatik olarak yeniden çekmeyin.
- Çalışırken şema değişmemeli. InnoDB üzerinde salt okunur, tutarlı bir anlık görüntü kullanır. Büyük kopyalarda bakım zamanı ayırın: tablolar arasında satır bütünlüğü taraması yapar. Bu bir Prisma şema farkı kontrolünün, harici sağlayıcı ve banka mutabakatının veya yedeğe bağımsız olarak alınmış örnek bakiye karşılaştırmasının yerine geçmez. Örneğin bir restoranın kendisi ve tüm bağlı kayıtları yedekten birlikte eksikse kalan kopya yine bu denetimi geçebilir. Yedek almadan önce erişimi kısıtlı, bağımsız bir işletme/envanter ve mali kontrol kaydı alın. Karşılaştırmanın aynı zaman kesitini göstermesi için ya tüm yazıcıları durdurun ya da sağlayıcının tutarlı, değişmez native anlık görüntüsüne bağlayın. Geri yüklenmiş restoran listesini, belge adetlerini, örnek bakiyeleri ve dış ödeme kayıtlarını bu bağımsız kayda göre yetkili biri doğrulamalı.

## Kesinti ve süre aşımı provası

`tools/prove-database.sh` temiz kurulum/upgrade ve yedek provasından sonra yeni oluşturduğu **tek kullanımlık** SQL sunucusunu iki defa durdurup açar. API işlemi açık kalmalıdır: veritabanı kapalıyken `/health` 200, `/ready` 503; tekrar hazır olduğunda `/ready` 200. Aynı personel oturumu, kısmi ödeme, bekleyen ödeme, tahsis ve bahşiş kontrol edilir. İkinci döngüde henüz commit edilmemiş iki değişiklik yeniden açılışta birlikte geri alınmış olmalıdır. Beş ayrı sanal zaman sınırında personel ve misafir oturumlarının temizlenmesi işlenir; tekrar çalıştırma ve mali kayıtların korunması sınanır. Bu, aylarca gerçek çalışmanın, yük testinin veya bir kurtarma süresi taahhüdünün kanıtı değildir. Canlı bir sunucuyu bu provaya bağlamayın.
