# Oxford Kelime Ustası (A1 • A2 • B1 • B2 • C1)

Oxford 3000 & 5000 kelime listesi tabanlı, aralıklı tekrar ve başarı oranına göre **Biliyor (🟢 Yeşil)**, **Orta (🟡 Sarı)** ve **Bilmiyor (🔴 Kırmızı)** kutu sistemine sahip Türkçe → İngilizce kelime çalışma web uygulaması.

## Özellikler
- **5 Seviye Sınıfı:** `A1`, `A2`, `B1`, `B2`, `C1` (~2.600+ Oxford kelimesi).
- **Akıllı Kuyruk (4–5 Kelimede Bir Tekrar):** Yanlış yazdığın veya *"Bilmiyorum"* dediğin kelime **4–5 kelime sonra** tekrar önüne düşer.
- **Başarı Oranına Göre Kutular:**
  - 🟢 **Biliyor (Yeşil):** İlk seferde doğru bilinen veya %70+ doğrulukla pekiştirilen kelimeler.
  - 🟡 **Orta (Sarı):** Önce yanlış yapılıp sonra öğrenilmeye başlanan, pekişme aşamasındaki kelimeler.
  - 🔴 **Bilmiyor (Kırmızı):** Yanlış bilinen veya pas geçilen kelimeler.
- **Kutu İnceleme ve Odaklı Çalışma:** İstediğin kutuya tıklayıp içindeki kelimeleri görebilir ve **"Sadece Bu Kutuyu Çalış"** diyerek yalnızca o kutudaki kelimeleri tekrar edebilirsin.
- **Sesli Telaffuz & Eş Anlamlı Koruması:** İngilizce okunuşu otomatik seslendirir; Türkçe anlamı aynı olan başka bir doğru İngilizce kelime yazarsan hata saymaz, ilk harf ipucu vererek tekrar denetir.
- **Kelime Ekleme & JSON Yedekleme:** Kendi kelimelerini ekleyebilir ve ilerlemeni cihazlar arasında taşıyabilirsin.

## Yerelde Çalıştırma
Herhangi bir kurulum gerekmez; `index.html` dosyasını tarayıcıda açman yeterlidir.

## GitHub Pages ile Yayınlama
1. Klasörü GitHub'a gönder:
   ```bash
   git remote add origin https://github.com/FerdiGungoren/oxford3000_kelime.git
   git push -u origin main
   ```
2. GitHub repo sayfasında **Settings → Pages → Branch: `main` / `(root)` → Save** seçtiğinde siten `https://ferdigungoren.github.io/oxford3000_kelime/` adresinde yayına girer! *(Not: Ücretsiz GitHub hesaplarında Pages için reponun Public olması gerekir; Private tutarak canlı yayınlamak istersen Vercel veya Cloudflare Pages'e ücretsiz bağlayabilirsin.)*
