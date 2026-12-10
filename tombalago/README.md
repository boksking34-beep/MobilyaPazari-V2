# TombalaGo

Bağımsız, telefona eklenebilen ortak tombala masası. PartyGo’ya bağlanmaz; üyeler, oturumlar, çekilişler ve Tombala Jetonları ayrı PostgreSQL kaynaklarında tutulur. Bu depo bir veri aktarımı yapmaz.

## Çalıştırma

Node.js 22+ ve yalnızca TombalaGo için ayrılmış boş PostgreSQL veritabanı veya ayrı veritabanı/rol gerekir. Uygulama başlangıçta gerekli tabloları oluşturur. **PartyGo’nun DATABASE_URL değerini kullanmayın.** Ortam değişkenlerini platformun özel ayarlarında tutun.

- `DATABASE_URL`: zorunlu, TombalaGo’nun bağlantısı. Sağlayıcının desteklediği TLS bağlantısını kullanın.
- `PUBLIC_ORIGIN`: tarayıcıdaki tam HTTPS kökeni, sonda eğik çizgisiz. Render’da ayarlanmazsa `RENDER_EXTERNAL_URL` kullanılır. Yalnızca yerel geliştirmede HTTP loopback desteklenir.
- `TOMBALAGO_OPEN_SIGNUP`: varsayılan kapalı. Açıkça üye kaydı istendiğinde `1`.
- `TOMBALAGO_SETUP_CODE_SHA256`: isteğe bağlı, ilk Yönetim hesabı için yalnızca özel bir kurulum kodunun küçük harfli SHA-256 özeti. Bir Yönetim hesabı varsa bu yol açılmaz. Kodu güçlü rastgelelik ile oluşturun (ör. `openssl rand -hex 24`); düz metni yalnızca TombalaGo’nun HTTPS formuna doğrudan yönetici olarak yazın. Kurulum kodunu kaynak koda, URL’ye, normal mesaja veya loglara koymayın. İşlem sonrasında bu ortam değişkenini kaldırabilirsiniz.
- Alternatif: erişimi olan güvenilir bir terminalde `npm run owner:create`; ortamda ayrılmış DB bağlantısı ve `TOMBALAGO_OWNER_HANDLE`, `TOMBALAGO_OWNER_PASSWORD` (isteğe bağlı `TOMBALAGO_OWNER_NAME`) ile çalışır. İlk Yönetim hesabı ile sınırlıdır.
- `TRUST_PROXY=1`: yalnızca güvenilen, son yönlendirilen adresi kendisi ekleyen ters vekil arkasında IP bazlı giriş sınırını o adrese göre uygular. Varsayılan olarak soket adresini kullanır.

`npm ci`, ardından `npm test`. Testler gerçek bir PostgreSQL sunucusu, kullanıcı veya jeton gerektirmez; geçici PGlite kullanılır. Üretimde `npm ci --omit=dev` ve `npm start`. Sağlık kontrolü: `/healthz`. `render.yaml` ücretsiz bağımsız web servisini tarif eder; ücretli bağımlılık veya veritabanı oluşturmaz. Boşta uyuyan servis yeniden açıldığında güncel turu saatten bulur; kesintisiz süreç çalışması varsayılmaz.

## Oyun

- Girişsiz izleme, üyelikle kart alma, Yönetimden oyun jetonu. Hesap menüsünde üye ID’si gösterilir.
- 250 otomatik rakip, oyunun kurallarında açıklanır; gerçek üye kaydı sayılmaz.
- 20/50/100 jetonluk kartlar: en az 1/5/10 adet, tur başına en fazla 30. Tam tombala ödülleri sırasıyla 1.250, 5.000 ve 15.000 jeton; çinko ödülleri kart seçiminde görünür.
- Yönetim ayrı skor ve harcanabilir jeton işlemlerine erişir. Jeton sıfırlama üye adı, ID ve bakiye önizlemesiyle onaylanır; eski oyun sonuçları silinmez.
- Jeton yalnızca oyun içi kart almaya yarar; parayla alınamaz, üyeler arasında aktarılamaz veya paraya çevrilemez.
