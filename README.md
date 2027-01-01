# Masada Ödeme · Restaurant QR Payment

Bir restoran masasının siparişten kasa kapanışına kadar izini sürün. Müşteri QR ile menüyü açar, ürün seçer ve hesabını böler. Servis, mutfak ve kasa aynı adisyon üzerinde kendi yetkileriyle çalışır.

**Ödeme sınırı:** Bu sürüm karttan gerçek para çekmez. Çevrim içi akışlar yerel simülatör veya isteğe bağlı iyzico **sandbox** kullanır. Nakit ve fiziksel POS düğmeleri banka işlemi başlatmaz; kasiyerin **gerçekten teslim aldığı** tutarı kaydeder. Bu uygulama mali fiş/ÖKC, e-Fatura ya da banka mutabakatı değildir.

## Uygulamadan görüntüler

Aşağıdakiler tasarım maketi değildir: sentetik restoran verileriyle çalışan React arayüzü, Express API ve yerel veritabanı gerçek tarayıcıda kullanılarak alınmıştır. Her görseli tam boy açabilirsiniz.

[![Restoran özeti: kasiyerin aktif masaları ve servis isteklerini öncelikli gördüğü ekran](docs/screenshots/operations-dashboard.png)](docs/screenshots/operations-dashboard.png)

| Telefondan menü | Onay öncesi tutar ve gönüllü bahşiş |
| --- | --- |
| <a href="docs/screenshots/mobile-menu.png"><img src="docs/screenshots/mobile-menu.png" width="275" alt="Masa 12'de telefon ekranındaki ürünler ve sepet"></a> | <a href="docs/screenshots/mobile-checkout.png"><img src="docs/screenshots/mobile-checkout.png" width="275" alt="Yüz liralık pay, on lira isteğe bağlı bahşiş ve ödenecek toplam"></a> |

[![Mutfak: hazırlık ve servis kuyruğundaki gerçek biletler](docs/screenshots/kitchen-board.png)](docs/screenshots/kitchen-board.png)

[![Kasa gün sonu: deneme kayıtlarını ayıran POS tutarı ve kaydedilmiş sayım](docs/screenshots/cashier-day-close.png)](docs/screenshots/cashier-day-close.png)

<details>
<summary>Ürün seçeneklerini, kısmi kasa tahsilatını ve personel ekranını aç</summary>

| Müşterinin porsiyon ve ek malzeme seçimi | Kasiyerin adisyon payı ve bahşiş kaydı |
| --- | --- |
| <a href="docs/screenshots/mobile-options.png"><img src="docs/screenshots/mobile-options.png" width="275" alt="Büyük porsiyon ve fındık seçildiğinde ürünün güncellenen fiyatı"></a> | <a href="docs/screenshots/mobile-register.png"><img src="docs/screenshots/mobile-register.png" width="275" alt="130 TL adisyona 35,50 TL nakit ve 4,50 TL bahşiş girilince kalan 94,50 TL"></a> |

[![İşletme sahibinin yalnız kendi restoranına ait sentetik ekibi gördüğü personel ekranı](docs/screenshots/staff-roster.png)](docs/screenshots/staff-roster.png)

</details>

## Masada neler yapılabilir?

- **Müşteri:** masanın tahmin edilemeyen QR bağlantısından menüyü ve canlı hesabı görür; seçenekli sipariş, garson çağrısı, hesap isteği veya not gönderir.
- **Hesabı bölüşme:** kalan tutarın tamamı, seçili ürünler, eşit pay veya özel tutar. Sunucu kuruş bazında yeni teklif hesaplar; fiyat değiştiyse otomatik tahsilat yerine yeniden onay ister. Bahşiş tamamen isteğe bağlıdır.
- **Servis ve mutfak:** müşteri siparişi onaylanır/reddedilir; mutfak gerçek biletleri sıradan hazırlığa ve servise taşır. Onaylanan yeni sipariş, kısmi ödemeyle kapanmış tutarı yeniden açmaz. Onay kuyruğu en eski siparişi önce gösterir; bağlantı veya liste yenileme sorunu varsa son alınan listeyi işaretler ve karar düğmelerini güncel liste doğrulanana kadar kapatır. Bağlantı geri geldiğinde, sekmeye dönüldüğünde veya düzenli aralıklarla liste yeniden alınır. Belirsiz karar sonucu otomatik tekrar gönderilmez.
- **Masa listesi:** rezervasyon ve yeni masa bilgileri restoran kapsamındaki güncelleme sinyalleriyle yenilenir. Bağlantı kesilirse son liste işaretlenir, masa oluşturma ve rezervasyon geçici olarak kapatılır; belirsiz işlemler otomatik olarak yeniden gönderilmez.
- **Kasa:** adisyonun tamamını veya bir kısmını nakit/fiziksel POS olarak, varsa isteğe bağlı bahşişten ayrı kaydeder, sonuç durumu belirsiz çevrim içi işlemleri inceler. Güvenilir bir kanıt olmadan ödeme başarılıya çevrilmez.
- **Rapor dışa aktarma:** gösterilen dönemin özeti, günlük tahsilat, ödeme türleri, ürün ve masa tabloları ayrı Excel uyumlu CSV dosyaları olarak indirilebilir. Türkçe karakterler ve ondalık kuruşlar korunur; düzenlenmiş fakat henüz uygulanmamış tarih alanları mevcut raporu değiştirmez.
- **Gün sonu:** sayımları Türkiye takvim gününe göre nakit/POS/çevrim içi ayırır; fark varsa o kanaldaki kayıtların adisyon payı ve bahşişi izlenebilir. Geçmiş sayımın CSV’si, sonradan yeni ödeme gelse bile o sayım anını korur. Yedi günlük görünümde hiç girilmemiş sayı ile gerçek sıfır ayrıdır. Gece yarısını aşan vardiyalarda önceki ve seçili günün tahsilatları ayrı ayrı incelenebilir; kayıtlar birleştirilmez ve sayım taslağı değişmez.
- **İşletme sahibi:** restoranın menüsünü, stok ve kampanyaları yönetir; ekibi için görev seçer ve kayıp bir terminalde personelin oturumunu kapatabilir. Kasiyer ve mutfak rolleri işletme sahibi yetkilerini almaz. Raporlar deneme ve doğrulanmamış kayıtları gerçek tahsilata eklemez.

### İki ödemeli örnek

Yerel demodaki 12 numaralı masanın hesabı **285 TL**'dir. Bir kişi **100 TL** ödeyip ayrıca **10 TL** gönüllü bahşiş bırakırsa adisyon **185 TL** kalır. Sonra masaya **20 TL** Ayran eklenirse yeni bakiye **205 TL**'dir, 305 TL değil. Bu kalan tutar POS slipi olarak kaydedildiğinde gün sonu ekranı **205 TL POS** ve **110 TL deneme kaydını** ayrı gösterir; deneme tutarını banka geliri saymaz. Bu akış otomatik tarayıcı testinde de uygulanır.

## Proje yapısı

| Dizin | İçerik |
| --- | --- |
| `src/` | React, Vite, TypeScript, Tailwind CSS; müşteri, mutfak ve personel deneyimi |
| `server/src/` | Express API, rol/ziyaret doğrulaması, Socket.IO, ödeme ve raporlama servisleri |
| `prisma/` | MySQL şeması ve sıralı, sürüm kontrollü geçişler |
| `server/test/`, `tests/`, `scripts/` | Gerçek veritabanı, HTTP, tarayıcı ve kurulum kontrolleri |
| `docs/` | Kurulum sonrası işletme notları, test kapsamı, ekran görüntüleri |

## Yerelde çalıştırma

Önerilen doğrulama ortamı: Node.js 24, npm ve boş bir **MySQL 8.4 veya MariaDB 11.8** veritabanı. Projeyi klonlayıp aşağıdaki komutları repo kökünde çalıştırın. İşleyen bir restoran veritabanına geçiyorsanız **önce** [sürüm yükseltme ve geçmiş veriler](docs/database-upgrade.md) belgesini okuyun; mevcut veritabanında `db push`, reset veya demo seed kullanmayın.

### 1. Bağımlılıklar ve ayarlar

```sh
npm ci
npm --prefix server ci
```

PowerShell'de `Copy-Item .env.example .env` ve `Copy-Item server/.env.example server/.env` çalıştırın. Linux/macOS'ta aynı yollarla `cp` kullanabilirsiniz. Kopyalar oluşturulmadıysa önce örnek dosyaları inceleyin; mevcut bir ortam dosyasının üzerine yazmayın.

- `server/.env`: oluşturduğunuz **boş yerel** veritabanının adı ve kullanıcı bilgileri ile `DATABASE_URL`'i değiştirin. Bu dosya Git'e girmez. Örnekteki düz localhost DSN, yerel MariaDB içindir; yeni bir MySQL 8.4 hesabında doğrulanmış TLS ve güvenilen CA kullanın: [bağlantı seçenekleri](docs/database-upgrade.md). MySQL kullanıcısı yalnız kendi demo veritabanında gerekli yetkilere sahip olmalıdır.
- Kök `.env`: yalnızca herkese açık `VITE_API_BASE_URL` ve `VITE_SOCKET_URL`. Buraya parola, sağlayıcı anahtarı veya veritabanı adresi koymayın.
- İlk deneme için `PAYMENT_PROVIDER=mock-stripe` kalabilir. Gerçek kart, kimlik veya sağlayıcı anahtarı gerekmez.

### 2. Şema, demo ve kişisel hesap

```sh
npm run db:preflight
npm run db:migrate
npm --prefix server run prisma:generate
npm --prefix server run seed:demo
```

Demo 12 masa, örnek menü ve açık bir adisyon oluşturur. Yalnız yerelde kullanılır; tekrar çalıştırılması mevcut kayıtları silmez. Hazır bir admin parolası **yoktur**. Örneğin Windows PowerShell'de bir demo işletme sahibi oluşturmak için:

```powershell
$credential = Get-Credential -UserName "demo-yonetici" -Message "Yerel demo için benzersiz bir parola seçin (en az 12 karakter)"
try {
    $env:STAFF_PASSWORD = $credential.GetNetworkCredential().Password
    npm --prefix server run staff -- create demo-restaurant demo-yonetici OWNER "Demo işletme sahibi"
} finally {
    Remove-Item Env:STAFF_PASSWORD -ErrorAction SilentlyContinue
    Remove-Variable credential -ErrorAction SilentlyContinue
}
```

Linux/macOS komutları, parola sıfırlama, diğer roller ve eski QR yenileme için [personel ve masa erişimine](docs/staff-and-table-access.md) bakın.

### 3. Başlatma

Kurulumu tamamladıktan sonra tek terminalden **`npm run demo`** çalıştırabilirsiniz. Yerel arayüz ve API başlar; yazdığı **127.0.0.1** bağlantısını açın. Var olan veriyi silmez, migrasyon/seed çalıştırmaz ve gerçek ödeme sağlayıcısına bağlanmaz. Aktif demo personeli yoksa veya bir port kullanımdaysa durur. Sadece kurulum kontrolü: `npm run demo -- --check`. Bu komut yalnız `restaurant_demo`, `odeme_demo` veya `odeme_team_demo` adlı yerel, tek restoranlı sentetik veritabanını kabul eder.

Kod üzerinde çalışırken izlemeli geliştirme için alternatif olarak iki ayrı terminal kullanın:

```sh
npm --prefix server run dev
```

```sh
npm run dev
```

[Personel panelini açın](http://localhost:5173/admin/dashboard). Restoran kodu `demo-restaurant`, kullanıcı ve parola az önce oluşturduğunuz hesaptır. **Masalar → Masa 12** içinden müşteri ekranını açın veya QR'ı tarayın. Telefona `localhost` adresi basılmış QR okutmak bilgisayarı değil telefonu işaret eder; ayrı cihaz için aynı-site, erişilebilir bir dağıtım gerekir. Personel ve misafiri aynı bilgisayarda test etmek için iki ayrı tarayıcı profili kullanabilirsiniz. `/table/12` gibi tahmin edilebilir bağlantılar erişim sağlamaz.

## İşleyiş ve sınırlar

- Masa notları, garson çağrıları ve istenen hesaplar gerçek zamanlı güncellenir. Açık/görüldü istekler hizmet tamamlanana kadar görünebilir. Masa istekleri ekranında bağlantı kesilirse son alınan liste işlem yapılamaz halde gösterilir; filtreler karışmaz ve bağlantı geri geldiğinde liste yenilenir. Hesap isteğini tamamlamak tahsilat veya adisyon kapatma işlemi değildir. Tamamlanan/iptal edilen istekler yeniden açılamaz; eşzamanlı durum değişiklikleri eski ekranlardan üzerine yazılmaz. Açık isteklerin tekrar kontrolü yalnız aynı masa ziyareti içindir; iki telefondan eşzamanlı aynı tür istek tek kayıt oluşturur. Önceki ziyaretin notu yeni müşteriye dönmez veya yeni isteğini engellemez; ikinci not gerçekten gönderilmediyse ekranda açıkça belirtilir.
- **Masa durumları:** boş (`AVAILABLE`), kullanımda (`OCCUPIED`), temizleniyor (`CLEANING`), rezerve veya kapalı. “Bekleyen sipariş” ayrıca sunulan bir operasyon etiketidir. Uygun kapanıştan sonra temizlik için üç dakikalık süre tanınır.
- **Menü görselleri:** menü düzenleme ekranı bir görsel URL'sini kaydeder; kendisi dosya yüklemez. URL yoksa metin kartı çalışır. Başkasının içerik ya da görselini izinsiz kullanmayın.
- Personel: işletme sahibi, kasiyer, servis, mutfak. Güvenlik sadece sayfadaki bağlantıları gizlemekten ibaret değildir; HTTP ve Socket.IO erişimi restoran, görev ve ziyaret üzerinden sunucuda doğrulanır.
- Yeni siparişlerde zorunlu servis/kuver eklenmez. Geçmiş ücretler silinmez; eski açık hesaplarda önce mutabakat gerekir. [Ticaret Bakanlığı açıklaması](https://tuketici.ticaret.gov.tr/haberler/ticaret-bakanligi-tarafindan-fiyat-etiketi-yonetmeliginde-degisiklik-yapildi).
- **İade, iptal ve mali fiş:** doğrulanmış sağlayıcı iadesi veya yeni nesil ÖKC mali fişi oluşturulmaz. Mutfak biletini iptal etmek bir ödemeyi iade etmez.
- **Tek sunucu temeli:** dağıtık Socket.IO ve ortak istek sınırlayıcı, gerçek üye işyeri kabulü, mali cihaz entegrasyonu, işletmenin süreç/onayları ayrı çalışmadır.

## Doğrulama ve işletme belgeleri

| Başlık | Belge |
| --- | --- |
| Bölüşme, kuruş, aynı isteğin tekrarı ve kesinleşmemiş ödeme | [Ödeme kuralları](docs/SETTLEMENT.md) |
| Sağlayıcı formu, geri dönüş, risk/para birimi doğrulaması ve manuel inceleme | [iyzico sandbox](docs/IYZICO_CHECKOUT.md) |
| Personel hesapları, ziyaret kapsamı, güvenilir proxy | [Erişim modeli](docs/staff-and-table-access.md) |
| Mevcut şemadan geçiş ve veritabanı TLS'i | [Veritabanı yükseltme](docs/database-upgrade.md) |
| Birim, veritabanı ve tarayıcı testlerini yeniden çalıştırma | [Test rehberi](docs/TESTING.md) |
| Yedek, geri yükleme ve kişisel veri envanteri | [Yedekleme ve gizlilik](docs/backup-privacy-runbook.md) |
| Canlı tahsilattan önce açık kalan kontroller | [İşletmeye geçiş kontrolü](docs/GO_LIVE.md) |

```sh
npm test
npm --prefix server run build
npm run build
```

Temel durum için `GET /health`, veritabanı hazırlığı için `GET /ready`. Ekran bağlanmıyorsa API/ön yüz portlarını ve `CORS_ORIGIN` ile tam eşleşmeyi kontrol edin; localhost ve 127.0.0.1 çerezler açısından aynı değildir. Yetkili personel girişine rağmen hedef sayfa görünmüyorsa ilgili restoran ve rolü kontrol edin. iyzico'nun gerçek sandbox geri dönüşü bilgisayarınızın localhost'una erişemez; yalnız doğrulanmış HTTPS test ortamında kurulmalıdır.
