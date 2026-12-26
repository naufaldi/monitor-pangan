# Monitor Pangan

Peta, tabel, dan tren harga pangan strategis Indonesia per provinsi. Dashboard ini
tidak berafiliasi dengan penyedia data. Harga PIHPS dan laporan warga memiliki
jalur data terpisah.

## Fitur dan batas data

- Peta dan tabel PIHPS dengan pilihan komoditas/tanggal yang dapat dibagikan lewat
  URL, ekspor CSV, serta halaman rincian provinsi.
- Grafik riwayat, perubahan harga, dan perbandingan provinsi.
- `/keranjang` menghitung estimasi jumlah belanja pilihan Anda dengan harga
  provinsi pada dua tanggal survei. Harga yang hilang membuat total tidak lengkap.
  Keranjang dapat disimpan di perangkat, tanpa akun atau berbagi jumlah lewat URL.
  [Aturan perhitungan dan batas estimasi](docs/product/household-basket.md).
- Daya Beli membandingkan UMP 2026 (Rp/bulan) dengan harga rata-rata provinsi
  (Rp/kg atau Rp/liter). Bundel UMP sudah diperiksa silang; verifikasi nomor SK
  setiap provinsi belum tuntas. Hasil ini bukan ukuran pendapatan semua warga.
- Status pembaruan membedakan observasi harga terakhir, waktu pemeriksaan layanan,
  menunggu publikasi, dan gangguan pembaruan. Cakupan provinsi mengikuti snapshot
  komoditas/tanggal yang dipilih. Data yang hilang tetap kosong, bukan nol.
- Pemilih komoditas Peta juga memuat Tepung Terigu, Kedelai Impor, Ikan Kembung,
  Tahu Putih, dan Tempe Bungkus dengan label "Nasional · HNT" dari SP2KP Kemendag
  (Rp/kg, angka nasional tertimbang). Komoditas ini hanya punya harga nasional:
  peta dan tabel provinsinya tetap kosong, tanggal surveinya sendiri, dan sumbernya
  tertulis di bawah harga. Saat provinsi dipilih, komoditas ini disembunyikan. [Batas sumber dan cara impor lokal](docs/operations/sp2kp-hnt.md).
- Laporan warga dapat dikirim dengan foto opsional dan ditinjau moderator.
  Tautan tanda terima privat menampilkan status menunggu, ditinjau, atau ditolak.
  Simpan tautan tersebut; siapa pun yang memilikinya dapat melihat status.
  Tautan ini tidak memberi akses ke foto, alias, atau catatan internal moderator.
- `/admin` adalah meja moderasi privat untuk satu pemilik (email dan kata sandi,
  lihat [docs/operations/admin.md](docs/operations/admin.md)). Laporan warga tidak
  pernah menjadi harga PIHPS atau masukan perhitungan Daya Beli.

Harga PIHPS adalah pengamatan resmi yang dipublikasikan sumber, bukan survei
langsung aplikasi ini. Harga provinsi merangkum kabupaten/kota yang disurvei;
provinsi tanpa observasi tidak diberi harga buatan. Label `Data contoh` selalu
berarti data contoh, bukan harga resmi. Tanggal observasi tidak sama dengan
waktu pemeriksaan layanan.

## Pengembangan lokal

Gunakan Node 24 dan pnpm sesuai `packageManager` pada `package.json`.

```sh
pnpm install
pnpm dev                                # Vite, http://localhost:3001
pnpm check:fix                          # format dan perbaikan lint yang aman
pnpm check                              # cek lint dan format, sama dengan CI
pnpm typecheck
pnpm test src/data/health-client.test.ts  # tes dengan target eksplisit
pnpm build
```

Ikuti [panduan verifikasi sesuai risiko](.agents/AGENTS.md#proof-scaled-to-risk)
untuk memilih tes, menyiapkan bukti perubahan UI, dan menjalankan suite lokal sebelum merge.

Di Amp orb, `.agents/setup` menyiapkan Node 24, dependensi dari lockfile, dan
seed awal D1 lokal. Orb baru dapat memakai kembali snapshot setup. Setup tidak
menjalankan server, mengisi kredensial, atau mengubah database produksi.

Vite menjalankan antarmuka dan menyediakan bundel snapshot/riwayat yang masuk
repo. Vite meneruskan `/api/` dan `/foto/` ke Worker lokal di `127.0.0.1:8787`.
Jalankan Worker di terminal terpisah dengan langkah di bawah. Proxy ini hanya
berlaku saat pengembangan dan tidak menghubungi API produksi.

Tanpa Worker lokal, UI masih dapat menampilkan data harga bundel dengan
peringatan pembaruan. Daftar laporan warga, kiriman, moderasi, dan permintaan
riwayat yang tidak ada di bundel memerlukan Worker. Tombol `Coba lagi` tidak
dapat menjalankan Worker yang belum aktif. Data lokal yang tersedia tidak
membuktikan keadaan produksi.

## Runtime Worker lokal

Worker Cloudflare (`src/worker/index.ts`) menyajikan aset hasil build, endpoint
snapshot/tren/health, dan laporan warga. D1 menyimpan harga, bukti pemeriksaan,
dan laporan. R2 menyimpan foto. Worker dapat menyisipkan pembaruan harga dalam
HTML dengan batas waktu; pembacaan health di browser tidak menghalangi render.

```sh
pnpm db:setup                    # schema dan seed di D1 lokal saja
pnpm build
pnpm dev:worker                  # terminal 1: API, D1, R2, dan aset hasil build
pnpm dev                         # terminal 2: UI dengan hot reload dan proxy API
```

Atau jalankan semuanya dengan satu perintah. Skrip ini hanya memakai D1 lokal:

```sh
node scripts/local-stack.mjs start   # D1 lokal, build bila dist/client belum ada, Worker, Vite; selesai saat siap
node scripts/local-stack.mjs status
node scripts/local-stack.mjs stop    # hanya menghentikan proses yang dimulai skrip ini
```

`start` menunggu sampai `/api/laporan` menjawab JSON dari Worker dan lewat proxy
Vite. Database baru mendapat schema dan seed. Database yang sudah ada hanya
menerima schema idempoten, tanpa seed dan tanpa penghapusan data. Jika stack
sudah berjalan, `start` hanya melaporkan URL. Jika port 8787 atau port Vite
dipakai proses lain, `start` berhenti tanpa menjalankan atau menghentikan
apa pun. Opsi: `--state-dir DIR` untuk data D1 terpisah (bawaan
`.wrangler/state`, sama dengan `pnpm db:setup`), `--vite-port`, `--build`, dan
`--timeout`. Log ada di `<state-dir>/local-stack/`. Skrip ini untuk Linux dan
macOS; di Windows gunakan langkah di atas.

Gunakan URL Vite untuk mengembangkan UI. `http://127.0.0.1:8787` menyajikan UI
hasil build. Keduanya membaca API dan penyimpanan Worker lokal yang sama.
Setelah mengubah konfigurasi Vite, mulai ulang proses Vite yang sudah berjalan.
Jika daftar laporan gagal dimuat, pastikan Worker aktif. Respons
`/api/laporan?outlet=pasar&window=1&limit=20` harus berupa JSON. Database tanpa
laporan yang ditinjau menghasilkan `rows: []`, bukan error atau halaman HTML.

Seed lokal bukan seluruh arsip historis. Untuk memulihkan riwayat, ikuti
[runbook PIHPS](docs/operations/pihps.md) dan gunakan target lokal yang eksplisit.
Database kosong, cakupan belum diperiksa, dan observasi kosong mempunyai makna
berbeda. Jangan menyimpulkan harga nol atau kelengkapan data dari respons kosong.

Konfigurasi lokal sensitif berada di `.dev.vars` yang diabaikan Git. Laporan
memerlukan konfigurasi Turnstile; unggahan foto juga memerlukan konfigurasi R2.
Jangan menyalin secret ke repo. Setup lokal tidak melakukan deploy, konfigurasi
produksi, atau pengisian ulang data produksi. Operasi infrastruktur personal dari
perangkat perusahaan harus mengikuti kebijakan perusahaan; gunakan perangkat
personal yang tidak dikelola untuk operasi yang dilarang kebijakan BYOD.

## Struktur dan dokumentasi

- `src/`: aplikasi TanStack Start/Router + React; `src/data/provider.ts` adalah
  kontrak harga yang dibaca UI.
- `packages/ui/`: komponen dan token UI bersama, diimpor dari `@monitor-pangan/ui`.
- [DESIGN.md](DESIGN.md): panduan pemilihan komponen, varian, dan token UI.
- [CONTRIBUTING.md](CONTRIBUTING.md): cek lint/format, gaya kode, dan kapan memakai ulang kode.
- `src/worker/`, `db/schema.sql`: Worker, penyimpanan, dan schema.
- [CONTEXT.md](CONTEXT.md): istilah domain dan batas makna harga.
- [DATA_SOURCES.md](DATA_SOURCES.md): asal data, keterbatasan, dan privasi laporan.
- [Operasional PIHPS](docs/operations/pihps.md): setup lokal, health, pemulihan, dan
  batas bukti lokal versus produksi.
- [Sinkronisasi arsip](docs/operations/pihps-archive-sync.md) dan
  [arsip historis](data/history/pihps/README.md): riwayat dan alur sinkronisasi.
- Dokumen di `docs/superpowers/` adalah rancangan historis. Dokumen tersebut bukan
  workflow aktif atau bukti bahwa deployment/pemulihan produksi sudah dilakukan.

Peta: `indonesia-geodata` (MIT). Tile: kontributor OpenStreetMap.
