JFT BASIC ONLINE — PAKET GITHUB + CLOUDFLARE (VERSI DASAR)

ISI PAKET
- Aplikasi web kelas online berbasis Cloudflare Workers + D1.
- Akun guru dan siswa, kode pendaftaran kelas, ujian, nilai, riwayat, dashboard guru.
- Workflow GitHub Actions: .github/workflows/build.yml
- Bank awal 48 soal latihan orisinal (versi lama: dominan A2).

PENTING: STATUS DAN BATASAN
Ini adalah source project untuk dipasang, bukan situs yang sudah online. Paket ini BELUM memenuhi bank soal lengkap Irodori A1 dan A2. Bank awal masih 48 soal dan perlu diperluas serta ditinjau sebelum dipakai untuk kelas. Choukai pada versi dasar memakai text-to-speech perangkat, bukan rekaman audio asli. Fitur editor soal guru, audio rekaman, reset password, dan pembagian paket soal berbeda per siswa belum selesai. Jangan menganggapnya sudah tersedia.

CARA UPLOAD ZIP TANPA DIEKSTRAK MANUAL
GitHub tidak menjalankan workflow yang masih berada di dalam ZIP. Karena itu ada langkah awal satu kali:
1. Buat repository GitHub kosong.
2. Di repository, buat file .github/workflows/unpack.yml (buat folder .github lalu workflows jika belum ada).
3. Salin isi file BOOTSTRAP-unpack.yml yang disediakan terpisah ke file unpack.yml tersebut, lalu commit.
4. Upload JFT-Irodori-A1-A2-Online-GitHub.zip ke root repository (jangan diekstrak di laptop).
5. Buka tab Actions > Extract uploaded project ZIP > Run workflow.
6. Workflow mengekstrak ZIP dan memasukkan isi project ke repository. File .github/workflows/build.yml ikut masuk. Jika GitHub menolak commit file workflow karena izin workflows, buat/upload build.yml secara manual dari isi ZIP setelah ekstraksi.

PENTING TENTANG BUILD
Build.yml memeriksa JSON, sintaks JavaScript, dan file penting setiap push. Deploy Cloudflare otomatis berjalan setelah CLOUDFLARE_ACCOUNT_ID diatur sebagai Repository Variable dan CLOUDFLARE_API_TOKEN sebagai Repository Secret. Wrangler juga memerlukan database_id yang benar di wrangler.toml.

SETUP CLOUDFARE (SEBELUM DEPLOY PERTAMA)
1. Buat akun Cloudflare dan pasang Node.js LTS di Windows.
2. Buat D1 database bernama jft-basic-db.
3. Ganti REPLACE_WITH_DATABASE_ID di wrangler.toml dengan ID database D1 milik Anda.
4. Di Cloudflare buat API token yang memiliki izin Workers Scripts:Edit dan D1:Edit untuk akun yang benar.
5. Di GitHub repository Settings > Secrets and variables > Actions:
   - New repository secret: CLOUDFLARE_API_TOKEN
   - New repository variable: CLOUDFLARE_ACCOUNT_ID
6. Deploy workflow dari Actions atau lakukan push ke main.
7. Jalankan migrasi D1 sekali dari terminal Windows setelah login Wrangler:
   npx wrangler d1 migrations apply jft-basic-db --remote
8. Atur secret aplikasi di Cloudflare:
   npx wrangler secret put ADMIN_SETUP_KEY
   npx wrangler secret put STUDENT_JOIN_CODE
9. Buka alamat workers.dev, buat akun guru utama, lalu bagikan kode kelas kepada siswa.

CATATAN
- Jangan pernah memasukkan API token, ADMIN_SETUP_KEY, atau kode kelas ke file publik.
- Paket gratis memiliki kuota dan syarat yang dapat berubah.
- Materi Irodori adalah acuan pembelajaran; soal latihan perlu ditulis orisinal, bukan menyalin isi buku atau soal resmi.
