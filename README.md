# Tebligat Takip

Kendi bilgisayarinda kullanilmak uzere hazirlanan yerel Electron uygulamasidir.

## Calistirma

```bash
npm install
npm start
```

## Kullanim

1. Ilk acilista uygulama icin kullanici adi ve sifre olusturun.
2. Mukellefler sayfasindan unvan, vergi kimlik numarasi ve yetkili bilgilerini girin.
3. Dijital Vergi Dairesi sayfasindan mukellefi secin ve tarayiciyi acin.
4. GIB oturumunu, SMS veya diger dogrulamalari ve mukellef secimini manuel olarak tamamlayin.
5. Dijital Vergi Dairesi arayuzunden tebligat PDF'lerini indirip uygulamanin belgeler klasorundeki ilgili vergi numarasi klasorune kaydedin.
6. Tebligatlar sayfasinda kayitlari filtreleyip acin veya indirme sonrasinda tekrar taramayi baslatin.

Uygulama verileri `Belgeler/TebligatTakip/data.json`, PDF dosyalari ise `Belgeler/Tebligatlar/<vergi_no>/` altinda tutulur. PDF iceriklerine ait tarih bilgisi metin icinden okunmaya calisilir; GIB arayuzundeki resmi otomatik tebligat indirme kurallari GIB'un mevcut HTML yapisina gore uyarlanmalidir.