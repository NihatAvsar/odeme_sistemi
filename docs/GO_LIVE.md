# Canlı kullanımdan önce neler açık?

Bu depo bir saha pilotunun temelidir; tek başına ödeme kuruluşu, banka, mali cihaz veya resmi muhasebe sistemi değildir. Ekranda POS tahsilatı kaydetmek banka POS'una satış göndermek değildir.

## Bu sürümde denenebilir

- Uygulamayı yalnız demo/restoranın sentetik verileriyle açıp QR sipariş, hazırlama, pay bölüşme ve yönetici onayını test etmek.
- İki cihazdan aynı anda ödeme istenince kaydın ne hale geldiğini gözlemlemek; hesap/ürün sonradan değişirse seçimin sessizce farklı tutarda tahsilata dönüşmediğini doğrulamak.
- Kasiyerin alınmış nakit veya terminal slipini kaydetmesi, kapanışta ayrı nakit/POS/çevrim içi sayımlarını karşılaştırması. Otomatik bir banka mutabakatı veya mali fiş değildir.
- Üretim yapılandırmasında çevrim içi ödemeyi kapalı tutmak. Bu depoda canlı kart sağlayıcısına geçiş seçeneği **yoktur**. Sandbox bile valid HTTPS ve uygun test hesabı olmadan denenmiş sayılmaz.

## Bir gün gerçek tahsilat açılacaksa

1. **Üye işyeri ve yetkiler:** her restoranın lisanslı sağlayıcı sözleşmesi, aktarım hedefi, tahsilat ve iade yetkileri belirlenmeli. Bu depoyla restoran adına para saklayan/dağıtan bir servis kurulmuş olmaz.
2. **Sağlayıcı kabulü:** sağlayıcıyla gerçek bir sandbox kabul turu ve kontrollü işyeri onayı gerekir. Kurulum, dönüş, güvenilir sorgu, tutar/para birimi/işlem bağlama, risk inceleme, bekleyen ve ret kayıtları birlikte doğrulanmalı. Tarayıcıdaki “başarılı” parametresi kanıt değildir. [Resmî CheckoutForm sonucu](https://docs.iyzico.com/odeme-metotlari/odeme-formu/cf-entegrasyonu/cf-sorgulama) ve [yanıt imzası](https://docs.iyzico.com/en/advanced/response-signature-validation).
3. **İade ve mali kayıt:** doğrulanmış iade/iptal, kısmi iade, ters ibraz, itiraz ve komisyon/mahsuplaşma için ayrı kayıtların tasarlanması; banka ekstresi ile net/brüt eşleştirme. Eski ödeme durumunu elle güncellemek çözüm değildir. [GİB, yeni nesil ödeme kaydedici cihaz rehberi](https://gib.gov.tr/duyuru-arsivi/guncel/15314_yeni_nesil_odeme_kaydedici_cihaz_yn_okc_kullanimina_iliskin_rehber_yayimlandi).
4. **Gizlilik ve erişim:** şirket bazında personel hesapları, rol/lokasyon sınırı, gerektiğinde ikinci faktör, erişim kesme; gerçek veride saklama-imha ve kayıt yükümlülükleri işletme ve uzmanlarıyla değerlendirilir. QR bağlantısı özel erişim bilgisidir; gerçek QR'ı README veya genel loglarda paylaşmayın.
5. **İşletim:** uçtan uca HTTPS, güvenilir ters vekil, doğrulanmış DB TLS, izole ağ/DB kullanıcı yetkileri, geri dönülmesi denenmiş yedek, izleme ve denetimli olay yönetimi. Yatay ölçeklemeden önce dağıtık soket ve ortak limit altyapısı kurun.
6. **Geçiş anı:** ödeme oluşturmayı durdurun, açık blokajları doğrulayın, eski servis bedeli taşıyan açık siparişleri inceleyin. Sahipli, süresi belirli geri dönüş planı ve veri yedeği olmadan migrasyon uygulamayın. [Veritabanı geçişi](database-upgrade.md).

## Operatörün karar vermesi gereken durumlar

| Ekranda görülen | Yapılan / yapılmayan |
| --- | --- |
| Sonuç bekliyor veya sağlayıcı yanıtı belirsiz | Aynı işlem üzerinden yeniden kontrol; müşteriye yeni ödemeye başlamasını söylemeyin. |
| Kasa/POS slipi ile uygulama arasında fark | Sayım ve notu kaydedin, kasa/slip/ödeme kaydını karşılaştırın. Geçmiş ödemeyi sırf sayıyı eşitlemek için değiştirmeyin. |
| Kimliği belirsiz eski sağlayıcı kaydı | Doğrulanmış gerçek tahsilat toplamına katılmaz; kaynağına göre elle inceleyin. |
| Gerçek kullanıcı verisiyle test talebi | Önce anonimleştirilmiş veya sentetik fixture; gerçek kart, parola veya müşteri adı içeren ekran görüntüsünü paylaşmayın. |


### Dinleme adresi

API varsayılan olarak yalnız `127.0.0.1:3000` üzerinde dinler. Bu, yerel demo için yeterlidir; aynı ağdaki diğer cihazlara açılmaz. Ayrı bir ters vekil veya kapsayıcı için `BIND_ADDRESS` değerini özellikle seçin. `0.0.0.0` tüm IPv4 arabirimlerine bağlanır; yalnız ağ sınırı ve HTTPS vekili gerçekten kuruluysa kullanın. Portu açmak tek başına güvenli bir dağıtım veya telefon için erişilebilir QR sağlamaz.

Normal servis kapanışında (SIGTERM/SIGINT) yeni ağ bağlantıları durur, çalışan HTTP istekleri ve bakım işleri tamamlanana kadar veritabanı açık kalır. Kapanış için azami 15 saniye vardır; zaman aşımı başarılı ödeme kanıtı sayılmaz. Bekleyen bir işlem tekrar açıldığında aynı işlem kaydını kontrol edin.
