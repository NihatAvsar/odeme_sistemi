# Personel ve masa erişimi

Personel parolası yalnızca girişte, parola değiştirirken veya işletme sahibinin hassas bir ekip işlemini onaylaması gerektiğinde gönderilir. Üretimde bu istekler TLS gerektirir. Uygulama parolayı, oturum anahtarını veya bir “giriş yapıldı” bayrağını JavaScript depolamasında saklamaz. Eski sürümün kayıtlı panel anahtarları, uygulama ilk açıldığında silinir. Bir parola yöneticisini kullanmak isterseniz bu ayrı bir tarayıcı tercihidir.

## Personel hesabı açma

Önce şemayı geçirin ve restoran kaydını oluşturun (yerelde demo seed kullanılabilir). Sunucunun işletim ortamında `DATABASE_URL` tanımlı olmalıdır. Bu komutları yalnızca güvenilen bir işletmen çalıştırmalıdır. Ortam gizlisini oluşturun; parolayı komut satırı argümanına, Git'e veya frontend değişkenine yazmayın.

```bash
read -rsp 'Yeni personel parolası: ' STAFF_PASSWORD; echo
export STAFF_PASSWORD
npm --prefix server run staff -- create demo-restaurant kasa01 CASHIER "Kasa"
unset STAFF_PASSWORD
```

PowerShell'de parolayı maskeleyerek okumak için:

```powershell
$credential = Get-Credential -UserName "kasa01" -Message "Bu örnek restoran hesabı için yeni parola"
try {
  $env:STAFF_PASSWORD = $credential.GetNetworkCredential().Password
  npm --prefix server run staff -- create demo-restaurant kasa01 CASHIER "Kasa"
} finally {
  Remove-Item Env:STAFF_PASSWORD -ErrorAction SilentlyContinue
  Remove-Variable credential -ErrorAction SilentlyContinue
}
```

`STAFF_PASSWORD` en az 12 karakter, en çok 256 UTF-8 baytı olmalıdır. Her kişi için ayrı hesap kullanın. `staff -- reset-password <slug> <kullanıcı>` yeni parolayı aynı ortam değişkeninden alır; `staff -- disable <slug> <kullanıcı>` hesabı kapatır. Her ikisi de o hesabın mevcut oturumlarını geçersiz kılar. Seed varsayılan yönetici açmaz. `ADMIN_SECRET` ve `X-Admin-Secret` artık giriş yöntemi değildir.

| Rol | Yetki |
|---|---|
| OWNER | Kendi restoranında ekip/masa/menü/ayarlar/kampanya, sipariş/servis, mutfak, kasa ve rapor |
| CASHIER | Kendi restoranında sipariş/servis, masa durumu, teyitli kasa/POS tahsilatı, ödeme kontrolü ve kapanış |
| WAITER | Kendi restoranındaki masalar, istekler, sipariş onayı ve masa durumu; tahsilat ve finans raporu yok |
| KITCHEN | Yalnız kendi restoranının mutfak biletleri |

Her görev kendi **Hesabım** ekranına erişebilir. Rol ve restoran sunucu tarafındaki personel kaydından alınır. Personel oturumu 8 saat geçerlidir; çıkışta veritabanından silinir. Veritabanı ham oturum anahtarını değil özetini saklar. Parolalar rastgele tuzla scrypt kullanılarak saklanır. Süresi dolan kayıtlar saatlik temizlenir.

## Ekip yönetimi ve vardiya sonu

İşletme sahibi panelde **Personel** ekranını açar. Liste yalnız kendi işletmesinin hesaplarını, görevlerini ve süresi geçmemiş oturum sayısını gösterir. “Geçerli oturum” çevrimiçi cihaz sayısı değildir; tarayıcı kapatılmış olsa bile oturum süresi dolmamış olabilir. Kullanıcı adları listede varsayılan olarak gizlenir; aynı görünen ada sahip hesapları ayırmak için **Kullanıcı adlarını göster** seçilebilir. Açık ve kapalı hesaplar ayrı filtrelenir. Hesap geçmişi silinmez.

- **İlk giriş:** Sahip, **Personel ekle** ile kasiyer, servis veya mutfak hesabı oluşturabilir. Her personel için benzersiz bir ilk parola belirleyip güvenli bir kanaldan iletin. İlk girişten sonra kişi **Hesabım** ekranında parolasını değiştirebilir; değişiklik tüm cihazlardan çıkış yapar. İlk parola değişimi önerilir, otomatik olarak zorunlu tutulmaz.
- **Vardiya/görev değişimi:** **Erişimi yönet → Görevi değiştir** önceki oturumları kapatır. Kişi yeni göreviyle tekrar giriş yapar.
- **Açık unutulmuş cihaz:** “Tüm oturumları kapat” personelin *bütün* açık oturumlarını iptal eder, hesabı kapatmaz. Parolası biliniyorsa tekrar giriş yapılabilir; parola şüphesinde hesabı kapatıp güvenilir kanaldan yenisini verin.
- **İşten ayrılış:** **Hesabı kapat** kişinin tüm oturumlarını sonlandırır ve yeniden girişini engeller. Sipariş/tahsilat kayıtları korunur.
- **Yetki sınırı:** Bu işlemler için sahibin kendi güncel parolası istenir. Panelden sahip hesabı oluşturulamaz, sahipler (kendiniz dahil) kapatılamaz veya görevleri değiştirilemez. Diğer restoranların hesapları listelenemez veya değiştirilemez. Sunucuda personel yetkisi her istek ve gerçek zamanlı bildirimde tekrar denetlenir; önceden görüntülenmiş veriler uzaktan silinmez.
- **Kurtarma:** Kapalı hesabın geri açılması, sahibi kurtarma ve unutulan parola için sunucu işletmeni gerekir. Yukarıdaki güvenli parola girişini kullanarak `npm --prefix server run staff -- reactivate <slug> <kullanıcı>` çalıştırın; öncekinden farklı bir parola tanımlar ve eski oturumları iptal eder. Sadece parola yenileyen `reset-password` kapalı hesabı açmaz. Panel ve komut satırı erişim değişiklikleri personel kimlikleri ve işlem türüyle denetim izinde saklanır; parola, cihaz anahtarı ve kişisel içerik kaydedilmez.

### Ortak kasada birden çok sekme

Aynı tarayıcı profilindeki sekmeler tek personel çerezini paylaşır. Başka bir sekmede giriş/çıkış yapıldığında veya parola değiştirildiğinde, açık personel ekranları eski formları kapatır ve güncel hesabı sunucudan tekrar okur. Sekmeler arası bildirim yalnızca “değişti” bilgisidir; kullanıcı adı, parola, rol veya anahtar tarayıcı depolamasına yazılmaz. Modern bildirim desteği yoksa sayfaya dönüldüğünde yeniden kontrol edilir. Personel ekranının isteklerinde gösterilen kişi/işletme/göreve ait bir bağlam etiketi de gönderilir: sunucunun çerezden doğruladığı hesapla uyuşmazsa istek başarısız olur, otomatik tekrarlanmaz. Ters vekil kullanıyorsanız `X-Staff-View` başlığını API’ye aktarın. Etiket tek başına erişim sağlamaz; farklı tarayıcı profilleri ise bağımsız oturumdur.

## QR ve ziyaret

- Müşteriye masa numarası değil paneldeki QR bağlantısı verilir. Yeni QR'lar 32 rastgele bayt içerir. Sadece geçerli QR taraması ziyaret çerezi oluşturabilir; başka bir telefon aynı aktif ziyarete katılabilir. Ziyaret çerezi 4 saat geçerlidir. Masası kapansa bile ödemeyi başlatan tarayıcı kendi ödeme sonucunu bu süre içinde okuyabilir. Aynı masadaki ikinci telefon veya başka bir ziyaret kişisel ödeme fişini okuyamaz.
- Eski sayısal veya öngörülebilir QR bağlantıları çalışmaz. Her eski masa için `npm --prefix server run qr:rotate -- <restoran-slug> <masa-kodu> --confirm` çalıştırın, sonra yeni kodu panelden yazdırın. Bu işlem mevcut ziyaret erişimlerini de iptal eder. Yazdırılacak QR bağlantılarını kayıt sistemine/genel loglara göndermeyin.
- Fiziksel QR taşınabilir bir erişim anahtarıdır: fotoğrafını saklayan biri yenilenene kadar yeniden tarayabilir. Bu düzenek fiziksel mevcudiyet veya kişi doğrulamaz. Ziyaret içindeki kişiler ortak adisyonu görür. Başka masaya geçmek veya yeni ziyarete başlamak mevcut ziyaret çerezini değiştirebilir. Kişiye ait ödeme fişi ise başlatan tarayıcının rastgele ziyaret anahtarına ayrıca bağlıdır; anahtar silinirse misafire fiş gösterilmez, yetkili kasa personeli kendi restoranındaki kaydı inceleyebilir.
- Eski sürüm personel parolasını işlem yapan adı olarak gönderebiliyordu. Geçmiş aktör alanları/loglarda bulunabilecek eski parolaları yeniden kullanmayın. Üretim geçişinden önce bu kayıtların erişimini ve ilgili veri saklama süreçlerini işletme yetkilisiyle değerlendirin; bu değişiklik geçmiş kayıtları kendiliğinden silmez.

## Dağıtım sınırı

Frontend, API ve WebSocket uçlarını **aynı site** üzerinde TLS ile sunun; mümkünse tek origin üzerinden `/api` ve `/socket.io` yönlendirin. `NODE_ENV=production` için açık bir HTTPS `CORS_ORIGIN` listesi gerekir. Güvenilen ve gelen `X-Forwarded-*` başlıklarını yeniden yazan tek yerel ters vekil örneğinde `TRUST_PROXY=loopback` kullanılabilir. Başka bir vekil için yalnızca gerçek vekil IP/CIDR adreslerini belirtin; API dinleyicisini herkese açık bırakmayın. `TRUST_PROXY=true` üretimde kabul edilmez. HTTPS'siz API istekleri reddedilir. Çerezler üretimde Secure + HttpOnly + host-only olup personel için SameSite=Strict, misafir için Lax'tır.

CRUD mutasyonları ve ziyaret başlatan masa isteği `X-Requested-With: restaurant-app` başlığı bekler. Tek istisna, sağlayıcıdaki sonucu yeniden okuyan tam `POST /api/webhooks/iyzico/callback` bildirim yoludur. CORS izni tek başına kimlik doğrulaması değildir. Üretimde uygulama genel sürece ait `/metrics` raporunu personele açmaz. Uygulama istek loglarında yalnız teknik olay, sunucunun ürettiği takip kodu, genel rota grubu, HTTP yöntem/durum ve süre tutulur; IP, user-agent, müşteri adı/notu, QR veya hesap tutarı loglanmaz. Operasyon denetim izi doğrulanmış personel/kayıt referansı ile sınırlı durum geçişlerini tutar. Geçmiş kayıtlar otomatik temizlenmez. Vekil/CDN erişim kayıtlarında aynı sınırlamaları ayrıca yapılandırın.

Prod kipinde online ödeme varsayılan olarak kapalıdır (`PAYMENT_PROVIDER=disabled`). Bu sürümün iyzico entegrasyonu **sandbox** içindir; korumaları kaldırıp gerçek anahtarı kullanmayın. Çok örnekli dağıtımda Socket.IO dağıtık adaptörü ve ortak istek sınırlama altyapısı gerekir; ortak DB tek başına bunları sağlamaz. Bu sürüm MFA, personel self-servis kayıt, zincir şirketler arası ortak hesap veya üretim güvenlik denetimi sunmaz.

## İzole entegrasyon testi

`server/src/auth/access.integration.test.ts` yalnızca `NODE_ENV=test`, `AUTH_INTEGRATION=1` ve adı `odeme_team_test` veya `odeme_test_...` olan bir **tek kullanımlık loopback** MariaDB ile açılır. Üretim veya paylaşılan veritabanı kullanmayın. Migrasyonları bu boş test DB'sine uyguladıktan sonra:

```bash
cd server
NODE_ENV=test AUTH_INTEGRATION=1 node --import tsx --test src/auth/access.integration.test.ts
```

Ayrı restoran/roller, QR'da eşzamanlı taramalar, kapalı ziyarette fiş, gerçek Socket.IO istemcileri, çıkış ve iptal senaryoları sentetik kayıtlarda sınanır. Gerçek ödeme sağlayıcısına istek gönderilmez.
