# iyzico ödeme formu: test ortamı

Bu sürümde karttan gerçek para çekilmez. Yerel simülatörlerle ve iyzico'nun **sandbox** CheckoutForm hizmetiyle çalışılır. Yeni çevrimiçi ödeme kayıtlarında `isTest=true` saklanır. Gerçek POS/kasa tahsilatıyla test ödemesini aynı gelir olarak saymayın. Eski kayıtlarda ortam bilinmiyorsa test/gerçek ayrımını varsaymayın.

## Ödeme nasıl doğrulanır?

1. Sunucu adisyon tutarı ve isteğe bağlı bahşişten, **kuruş** cinsinde, tek bir tahsilat tutarı çıkarır. Sağlayıcıya tarayıcıdan gelen bir fiyat değil, ayrılmış ödeme kaydı gönderilir.
2. Bu ödemenin benzersiz yerel kimliği hem `conversationId` hem `basketId`, adisyonun kimliği ise tek sepet satırının `id` değeridir. Sepet ve kart tutarı eşittir; para birimi TRY, taksit seçeneği birdir.
3. Sunucu formun imzasını, token'ını ve aynı token'a ait HTTPS ödeme sayfasını denetler. Dönen HTML uygulamanın içinde çalıştırılmaz.
4. Dönüş adresine form gövdesinde yalnızca `token` gelmesi yeterlidir. Bu, **ödendi** anlamına gelmez. Sunucu veritabanındaki token ile sağlayıcıya sonucu yeniden sorar. Dönüş URL'si, tablo kimliği veya kullanıcının ilettiği bir durum ödeme kanıtı değildir.
5. İşlem ancak sağlayıcının cevap imzası, token, sepet/ödeme kimliği, TRY, iki tutar, tam tahsilat (`AUTH`) ve başarılı ödeme durumu, risk onayı ve tek adisyon satırı eşleşirse işlenebilir. Sağlayıcının ödeme ve satır işlem kimlikleri mutabakat için saklanır. Sağlayıcı yanıtındaki kart ve alıcı detayları kaydedilmez; yanıtın tamamı da saklanmaz. Müşteri makbuzu yerel ödeme kimliğiyle ve **mevcut masa oturumunun izniyle** okunur.

Bir formun açılması tahsilat değildir. Zaman aşımı, eksik yanıt, risk incelemesi, tutar farkı veya sorgu hatası olursa adisyonu kapatmayın ve ödemeyi yeniden başlatmayın. Önce **aynı** işlemi sorgulayın. Form açılırken sağlayıcı yanıtı kaybolduysa ve token hiç kaydedilemediyse otomatik yeniden başlatma güvenli değildir; yerel ödeme kimliğiyle sağlayıcı panelinde durumu araştırın. Kasa işlemi veya yeni ödeme ile aynı tutarı ikinci kez karşılama yoluna gitmeyin. Eski sürümde başlatılmış formun sepet kimliği farklıdır: geçişten önce bekleyen işlemleri mutabakatla sonuçlandırın, geriye dönük olarak başarılı işaretlemeyin.

## Yerel ve sandbox kullanımı

- Çevrimdışı test: `PAYMENT_PROVIDER=mock-iyzico` veya `mock-stripe`. Simülatörler production modunda kullanılamaz. Harici API, kart veya banka hesabı gerektirmezler.
- Sağlayıcıyla manuel sandbox denemesi için: `PAYMENT_PROVIDER=iyzico`, [iyzico test ortamına ait](https://docs.iyzico.com/en/getting-started/preliminaries/live-vs-sandbox) `sandbox-` önekli API ve gizli anahtar, `IYZICO_BASE_URL=https://sandbox-api.iyzipay.com`, herkese erişilebilir bir HTTPS `IYZICO_CALLBACK_URL` (yol: `/api/webhooks/iyzico/callback`) ve makbuzun açılacağı izinli ön yüz adresi gerekir. Anahtarları kaynak kontrolüne eklemeyin. Bu sürüm canlı API adresini kabul etmez. Kart girişini yalnızca sağlayıcının test sayfasında yapın.
- Sandbox alıcı profili sentetiktir. Gerçek müşterilerin kimlik, adres veya kart bilgilerini bu demo için toplamayın. Test anahtarlarıyla işlenen bir ödemeyi bankaya yatmış saymayın.
- Otomatik testlerde ağ üzerinden iyzico çağrısı yapılmaz. Form başlatma, sonuç sorgulama ve hata sınıflandırması sabit ve sentetik yanıtlarla; dönüş isteği yerel HTTP ile sınanır. Gerçek bir üye işyeri hesabıyla kabul testi, banka mutabakatı veya canlı ödeme sertifikasyonu yapılmış sayılmaz.
- **İade/iptal yapılmaz.** Sağlayıcıdan geri alma onayı ve ayrı muhasebe kayıtları olmadan bir ödemeyi iade edilmiş sayan metot veya uç nokta yoktur. Bunlar ürünün ayrı bir aşamasıdır.

Bu proje hazır Node SDK'sını kurmaz; Node'un standart HTTPS `fetch` ve kriptografi kütüphaneleriyle resmî CheckoutForm REST protokolünü uygular. Uyum için: [Form başlatma](https://docs.iyzico.com/en/payment-methods/checkoutform/cf-implementation/cf-initialize), [form sonucunu sorgulama ve risk/kırılım alanları](https://docs.iyzico.com/en/payment-methods/checkoutform/cf-implementation/cf-retrieve), [yanıt imzası alanları ve ondalık biçimi](https://docs.iyzico.com/ek-servisler/imza-yanitinin-dogrulanmasi), [resmî Node SDK'sı ve örnekler](https://github.com/iyzico/iyzipay-node).

## Kasa: Bekleyen ödemeler

**Kasa kontrolü → Bekleyen ödemeler** yalnızca işletme sahibi ve kasiyere açıktır. Varsayılan görünüm son yedi Türkiye takvim günüdür. Tarihleri en fazla 31 günlük aralıklarla sorgulayabilirsiniz. Daha eski açık bir işlem varsa en eski güne giden düğme çıkar. Listeyi açmak banka/sağlayıcı sorgusu yapmaz. Tutarlar gönüllü bahşiş dahil *bekleyen girişimlerdir*; test, test dışı ve ortamı belirsiz kayıtlar ile farklı para birimleri ayrı gösterilir.

| Görülen durum | Kasada güvenli adım |
| --- | --- |
| **Form açılışı doğrulanmadı** | Yerel kayıt oluşmuş ama form yanıtı henüz işlenmemiş veya bir kesinti olmuş olabilir. Tekrar ödeme başlatmayın, hesaba ikinci kez nakit/POS girişi yapmayın. Bir süre sonra **Yenile**; belirsizlik sürerse yerel işlem kimliğiyle sağlayıcı paneli/kayıtları üzerinden mutabakat yapın. Token yoksa buradan yeniden sorgulanamaz. |
| **Test sonucu bekleniyor** | Yalnızca mevcut, doğrulanabilir iyzico sandbox formu için **Test sonucunu sorgula** açıktır. Tutar veya karar girilmez. Başarılı/başarısız sonuç ancak sağlayıcı kanıtı eşleştiğinde işlenir; inceleme devam ediyorsa kayıt bekler. Sorgu hatası veya yanıt uyuşmazlığında yeni tahsilat yapılmaz. Sonucu beklerken bağlantı kesildiyse önce listeyi yenileyin; kapanmış bir kaydı tekrar tahsil etmeyin. |
| **Doğrulama bilgisi yetersiz / sorgulanabilir form yok** | Önceki sürüm, eksik işlem özeti, bilinmeyen ortam veya desteklenmeyen yöntem olabilir. Yalnızca inceleyin; yerel kimlik ve tutarı yetkili kişiyle asıl kayıt üzerinden kontrol edin. Durumu elle değiştirme, toplu kapatma veya zaman aşımıyla otomatik bırakma yoktur. |
| **Çevrimdışı deneme** | Banka hareketi değildir; mevcut müşteri test akışında kontrol edilir. Kasiyer bu ekrandan başarılı işaretleyemez. |

Listede kullanılan kimlik uygulamanın ödeme kimliğidir; sağlayıcı token'ı, yönlendirme adresi, kart bilgisi, ödeyen kişinin adı ve ham işlem yanıtı ekranda yer almaz. Açık kayıt kalmaması hesabın bankayla mutabık olduğu anlamına gelmez. Sonuçları değişebilen açık kayıtlar sayfalar arasında azalabilir; **Yenile** en güncel görünümü yükler.

Geliştirici doğrulaması: yerel bir test veritabanına migration'lar uygulandıktan sonra `server` klasöründe `RUN_PAYMENT_REVIEW_DB_TESTS=1 node --import tsx --test test/payment-review.integration.ts`. Yalnızca localhost üzerinde, adı `odeme_test` veya `odeme_team_test` kalıbına uyan tek kullanımlık veritabanlarını kullanır. İki restoranın gerçek HTTP oturumları ve sentetik sağlayıcı yanıtlarıyla izinler, yeniden sorgulama ve tek seferlik muhasebeleştirme sınanır. Tarayıcı arayüzü ayrıca `npm run verify:browser -- payment-review.spec.ts` ile güvenli tarayıcı test koşucusunda kontrol edilir.
