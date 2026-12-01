const {randomUUID} = require('node:crypto');

const supportName = 'PartyGo Destek';
const topics = [
  [/ajans.*(ayril|cik|transfer)|(ayril|cik|transfer).*ajans/, 'Yayıncı Paneli’nde “Ayrılma isteği gönder”e dokun. İstek önce ajans sahibine, sonra Yönetim’e gider. İki onaydan sonra Yönetim ajansı İZMİR’e aktarılırsın.', '/yayinci#guildName'],
  [/ajans.*(kur|acma|basvur|acar|acabil|acilir|acmak|sahibi ol)/, 'Yayıncı Paneli’nde ajans adı ve simgesi seçip “Başvuru gönder”e dokun. Ajans, Yönetim onayından sonra açılır.', '/yayinci#guildName'],
  [/ajans.*(siral|puan|kota|lider)|hedef/, 'Sesli oda listesindeki “En çok puan alan ajanslar” paneline dokun. Orada dönem sıralaması açılır. Kota dönemleri ayın 1’inde ve 16’sında başlar; Yönetim hediyeleri yarı değerinde sayılır.', '/sesli-odalar'],
  [/ajans.*(katil|gir|uye|kayit|id|kabul)|^(ajans|ajanslar)\??$/, 'Yayıncı Paneli’ne gir, katılmak istediğin ajansın ID’sini yaz ve “Kayıt isteği gönder”e dokun. Ajans sahibi onaylayınca üyeliğin açılır. Aynı anda yalnızca bir ajansa üye olabilirsin.', '/yayinci#guildName'],
  [/jeton|bakiye|dekont|odeme/, 'Sesli odada Hediye menüsünden jeton yükleme bölümünü aç. Tutarı seçip ödeme bildirimini gönder. Jeton, Yönetim ödemeyi onayladığında bakiyene eklenir. Kart bilgilerini veya dekontunu oda sohbetinde paylaşma.'],
  [/hediye/, 'Sesli odada Hediye’ye dokun ve alıcıyı seç. Hediye kartına dokunduğunda gönderim başlar. Jeton ücreti kartın üzerinde yazar.'],
  [/\bvip\b|vip[1-8]/, 'VIP kademelerini ve her kademenin özelliklerini profilindeki VIP bölümünde inceleyebilirsin. Satın almadan önce jeton bedeli ekranda gösterilir.'],
  [/seviye|\blvl\b|\bxp\b|\bexp\b/, 'Hediye gönderdikçe deneyim puanı kazanırsın. Seviyen profilinde ve oda sohbetinde görünür. Seviye bilgilerini ve ödülleri profilinden kontrol edebilirsin.'],
  [/canli|yayin/, 'Ana sayfadan Canlı Yayın’ı aç. Açık bir yayına dokunarak izleyebilir, yayın başlatmak için kamera ve mikrofon izni verebilirsin.', '/canli'],
  [/mikrofon|koltuk/, 'Sesli odada açık bir mikrofon koltuğuna iki kez dokun. Mikrofon izni istenirse onayla. Koltuk doluysa başka bir koltuk seçebilir veya oda sahibine mikrofon isteği gönderebilirsin.'],
  [/sesli oda|odami|oda ac|oda kur|oda sifre|oda id/, 'Sesli Odalar listesinden “Odamı aç”a dokun. Oda adını, görsellerini, şifresini ve koltuk sayısını oda menüsünden ayarlayabilirsin.', '/sesli-odalar'],
  [/arkadas|ozel mesaj|mesajlas/, 'Üyenin profiline gir ve “Arkadaşlık ve mesaj” bölümünü aç. Arkadaşlık isteği kabul edildikten sonra özel mesaj gönderebilirsin.', '/'],
  [/ilan|satis|urun/, 'PartyGo ana sayfasından ilan ekleme ekranını aç. Ürünün bilgilerini, fiyatını ve görsellerini ekleyip ilanını yayımla.', '/'],
  [/oyun|ludo|carrom/, 'Sesli odanın üstündeki 🎮 düğmesine dokunup oyunu seç. Oda sahibi masayı açınca oyuncular katılabilir.', '/sesli-odalar'],
  [/profil|fotograf|kullanici adi/, 'Kendi profilini açıp “Profili kişiselleştir”e dokun. İsim, fotoğraf ve profil bilgilerini buradan düzenleyebilirsin.', '/'],
  [/sikayet|yardim|destek|sorun|hata/, 'Sorunu burada kısaca anlatabilirsin. Hesaba özel bir işlem gerekiyorsa Yönetim profili üzerinden destek iste. Şifre, ödeme bilgisi veya doğrulama kodu paylaşma.'],
];

function supportEvent(text, href) {
  return {id:randomUUID(), member:'partygo-support', name:supportName, support:true, text,
    ...(href ? {href} : {})};
}

function supportAnswer(text) {
  const normalized = text.toLocaleLowerCase('tr').normalize('NFD').replace(/\p{M}/gu,'').replaceAll('ı','i');
  const mention = /@(?:partygo\s+destek|destek|rehber)\b|^partygo\s+destek\b/;
  const mentioned = mention.test(normalized);
  const asks = /[?]|\b(nasil|nereden|nereye|nerede|nedir|ne kadar|kac|hangisi|istiyorum)\b/.test(normalized);
  if (!mentioned && !asks) return null;
  const question = normalized.replace(mention,'').replace(/^[\s,.:!?]+/,'').trim();
  if (mentioned && !question) return supportEvent('Buradayım. PartyGo hakkında ne sormak istersin?');
  const topic = topics.find(([pattern]) => pattern.test(question));
  if (topic) return supportEvent(topic[1],topic[2]);
  if (mentioned) return supportEvent('Bu soruya kesin bir cevap veremiyorum. Uygulamayla ilgili ayrıntıyı yazabilir veya Yönetim’den destek isteyebilirsin.');
  return null;
}

function welcomeMember(state, memberId) {
  if (!state.supportWelcomes) state.supportWelcomes = new Set();
  if (state.supportWelcomes.has(memberId)) return null;
  if (state.supportWelcomes.size >= 5000) state.supportWelcomes.delete(state.supportWelcomes.values().next().value);
  state.supportWelcomes.add(memberId);
  return supportEvent('Feedback odasına hoş geldin! Ajans, jeton, hediye veya odalar hakkında soru sorabilirsin. Örnek: @destek ajansa nasıl katılırım?');
}

module.exports = {supportAnswer, welcomeMember};
