# Mooncrust CLI

Command Line Interface untuk Mooncrust AI.

## Instalasi

### Download binary

Unduh file untuk sistem operasi Anda dari halaman [Releases](https://github.com/BagaskaraAP-Dev/mooncrust-cli/releases/latest). Node.js tidak diperlukan.

Linux:

```bash
chmod +x mooncrust-linux
./mooncrust-linux "Halo"
```

Windows:

```powershell
.\mooncrust-win.exe "Halo"
```

### Dari source

```bash
npm install
npm link
```

## Penggunaan

Mode interaktif:

```bash
mooncrust
```

Kirim satu pesan lalu keluar:

```bash
mooncrust "Halo"
```

Sertakan isi file ke dalam pesan:

```bash
mooncrust --file app.js "Tolong refactor ini"
```

### Mode CTF

Untuk soal CTF (reverse engineering, pwn, web, crypto, forensik) pakai `--ctf`. Mode ini
memakai model terkuat (`mc-hybrid`) dan, kalau filenya biner, otomatis menyusun ringkasan
(tipe file, hex awal, string yang terlihat, serta hasil `file`, `strings`, `exiftool`,
`binwalk`, `checksec` bila tool itu terpasang) sebelum bertanya ke model. Tanpa tool luar
pun tetap jalan karena hex dan string dihitung sendiri, jadi berfungsi di Linux dan Windows.

```bash
mooncrust --ctf --file soal "Jenisnya apa dan apa langkah pertamanya?"
mooncrust --ctf --file chall.bin         # pesan boleh dikosongkan
```

| Opsi | Keterangan |
|---|---|
| `-f`, `--file <path>` | File yang disertakan ke pesan (biner diperiksa otomatis) |
| `-c`, `--ctf` | Mode CTF: model terkuat + analisis file biner |
| `-m`, `--model <id>` | `mc-hybrid` (default), `mc-pro`, `mc-expert`, `mc-advance` |
| `--url <url>` | Endpoint `/api/chat` (default `https://mooncrust.my.id/api/chat`) |
| `--local` | Pakai server lokal `http://localhost:3000/api/chat` |
| `-v`, `--version` | Tampilkan versi |
| `-h`, `--help` | Tampilkan bantuan |

Endpoint dan model juga bisa diatur lewat variabel lingkungan `MOONCRUST_URL` dan `MOONCRUST_MODEL`.

## Build Binary

```bash
npm run build         # Windows dan Linux
npm run build:win     # dist/mooncrust-win.exe
npm run build:linux   # dist/mooncrust-linux
```

## Test

```bash
npm test
```
