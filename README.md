# CoklitDPT-Sidoharjo - Aplikasi Pencoklitan Pilkades Offline-First PWA

**Desa Sidoharjo, Kec. Tanjunganom, Kab. Nganjuk - Kode Kemendagri 35.18.11.2009**

Aplikasi digital untuk proses pencoklitan (coklit) Daftar Pemilih Sementara (DPS) menjadi Daftar Pemilih Tetap (DPT) Pilkades, dengan desain offline-first khusus untuk wilayah dengan jaringan terbatas: Oro-oro Ombo, Miren, Jenon.

## 🌾 Profil Wilayah
- **3 Kadus**: Kadus 1 (Gambyok, Jarakan, Dukuhan), Kadus 2 (Mukuh, Karangtengah), Kadus 3 (Patran, Jenon, Miren, Jajar, Oro-oro Ombo)
- **10 Dusun**, RT/RW & TPS auto-seed (maks 300 pemilih/TPS)
- Dasar hukum: Permendagri 112/2014 tentang Pilkades

## ✨ Fitur Lengkap (10 Modul)

1. **Master Wilayah** - 3 Kadus + 10 Dusun + RT/RW + TPS, catatan operasional per dusun
2. **Import DPS** - Excel/SiDes auto-detect NIK/NKK, validasi duplikat
3. **Distribusi Tugas Coklit** - Assign Pantarlih per dusun, download paket JSON offline via WA
4. **Coklit Lapangan Mobile (PWA)** - Status: OK / Meninggal / Pindah Keluar / Pindah Masuk / Pemilih Baru / TMS / Ganda / Disabilitas + foto bukti + TTD digital canvas
5. **Sinkronisasi & Validasi** - Offline IndexedDB + sync_queue, deteksi duplikat NIK
6. **Penetapan DPT** - Review Panitia → Approval BPD → Berita Acara
7. **Cetak Dokumen** - Form A DPT, Daftar Hadir per TPS, Berita Acara, Tanda Bukti Coklit
8. **Rekapitulasi & Dashboard** - Real-time per RT/RW/Dusun/Kadus, chart.js
9. **Pengumuman Publik** - Read-only agregat tanpa NIK (UU PDP), link `?public=1`
10. **Audit & Keamanan** - RBAC 5 role, audit trail before/after, backup

## 📱 Tech Stack
- **Frontend**: Vanilla HTML5 + CSS3 + JS (no build), PWA manifest + Service Worker
- **Offline DB**: IndexedDB (CoklitDB-Sidoharjo-v1)
- **Library**: SheetJS (xlsx) untuk Excel, Chart.js untuk grafik, Canvas Signature Pad
- **Sync**: Google Apps Script Web App sebagai bridge → Google Sheets + Drive

## 🚀 Cara Jalankan Lokal

```bash
# cukup serve static, tidak perlu npm
cd coklitdpt-sidoharjo
python3 -m http.server 8000
# atau
npx serve .
```

Buka: `http://localhost:8000/index.html`

Untuk PWA install butuh HTTPS: deploy ke Netlify/Vercel/GitHub Pages.

## 🔗 Setup Google Sheets & Drive (Wajib untuk Online Sync)

### Langkah 1: Buat Sheet
Buat Google Sheet baru, copy ID dari URL: `https://docs.google.com/spreadsheets/d/{SHEET_ID}/edit`

### Langkah 2: Pasang Apps Script
Di Sheet → Extensions → Apps Script → paste isi `Code.gs` → Save

### Langkah 3: Deploy Web App
- Deploy → New Deployment → Web App
- Execute as: Me
- Who has access: **Anyone** (penting untuk fetch dari PWA)
- Copy Web App URL `https://script.google.com/macros/s/.../exec`

### Langkah 4: Config di Aplikasi
Buka aplikasi → menu ☁️ Sync Google → paste:
- Apps Script URL
- Sheet ID
- Drive Folder ID (opsional, buat folder di Drive, share, copy ID)

Klik Test Koneksi → Sync ke Sheets.

### Struktur Sheet Auto
Apps Script akan auto-create:
- `pemilih` header: id, nik, nkk, nama, jenis_kelamin, usia, tgl_lahir, alamat, dusun_id, rt_id, tps_id, status_coklit, kategori, sumber_data, disabilitas, updated_by, updated_at, desa_kode
- `log` header: timestamp, action, count, inserted, updated, desa

## 📴 Alur Offline-First

1. **Di Kantor Desa Jarakan (online)**: Import DPS Excel → Assign Pantarlih per dusun → Download Paket Offline JSON per Pantarlih
2. **Di Lapangan (offline)**: Pantarlih buka PWA di HP (installed), tanpa internet tetap bisa:
   - Cari NIK/Nama
   - Ubah status (Meninggal, Pindah, Baru, TMS, dll)
   - Foto rumah (base64 simpan IndexedDB)
   - TTD digital KK
   - Semua masuk queue `sync_queue`
3. **Kembali Online**: Otomatis atau klik Sync → data terkirim ke Google Sheets + Backup ke Drive

Cocok untuk zona: Oro-oro Ombo (zona terjauh, butuh powerbank), Miren (validasi duplikat), Jenon (sync malam).

## 🖨️ Cetak Dokumen

- DPT per Dusun (Form A) dengan kolom TTD
- Daftar Hadir per TPS (filter TPS)
- Berita Acara Penetapan DPT dengan rekap DPT final
- Nanti bisa save as PDF via browser print

## 🔐 RBAC Simulasi

Pilih role di sidebar:
- Admin Desa: master wilayah, backup, audit
- Panitia: import, validasi, cetak, penetapan
- Pantarlih: hanya dusun tugas (otomatis filter), input coklit
- BPD: approval DPT
- Publik: hanya agregat

## 📦 Backup & Export

- Backup JSON (full DB) → Download lokal / Upload Drive
- Export Excel DPT + Log Coklit (2 sheet)
- Paket Offline per Dusun (JSON) via menu Pantarlih

## 🧭 Roadmap (15 minggu sesuai dokumen)

- F1 Analisis & Desain: ERD done (IndexedDB)
- F2 Backend: Apps Script + IndexedDB DONE
- F3 Frontend Web Admin: DONE (dashboard, rekap)
- F4 Mobile Offline: DONE (PWA + signature + foto)
- F5 Pilot Jarakan: ready
- F6 Rollout 10 Dusun: ready
- F7 Penetapan DPT: ready cetak BA

## 🔧 Service Worker

`sw.js` cache-first untuk:
- index.html, style.css, app.js, manifest, icons
- CDN xlsx & chart.js (stale-while-revalidate)
Exclude Google Apps Script fetch (network-only)

## 🌐 Link Publik Transparansi

Share: `https://your-domain/index.html?public=1` → hanya tampil rekap per dusun tanpa NIK, sesuai UU PDP.

## 📄 Lisensi

Open for Desa Sidoharjo & desa lain di Nganjuk. Adaptable untuk Pilkades Jawa Timur. Referensi open source DesaTonjong/aplikasi-pilkades.

---

**Dibuat**: 2026-08-01 | **Desa**: Sidoharjo 35.18.11.2009 | **Kadus**: 3 | **Dusun**: 10
