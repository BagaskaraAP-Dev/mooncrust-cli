#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const figlet = require('figlet');
const chalk = require('chalk');
const readline = require('readline');
const { version } = require('./package.json');

const USAGE = [
  'Penggunaan:',
  '  mooncrust                              Mode interaktif',
  '  mooncrust "pesan"                      Kirim satu pesan lalu keluar',
  '  mooncrust --file <path> "pesan"        Sertakan isi file ke dalam pesan',
  '  mooncrust --ctf --file <soal> "..."    Mode CTF: periksa file biner + model terkuat',
  '',
  'Opsi:',
  '  -f, --file <path>   File yang disertakan ke pesan (biner diperiksa otomatis)',
  '  -c, --ctf           Mode CTF: pakai model terkuat dan analisis file biner',
  '  -m, --model <id>    Model: mc-hybrid (default), mc-pro, mc-expert, mc-advance',
  '      --url <url>     Endpoint /api/chat (default https://mooncrust.my.id/api/chat)',
  '      --local        Pakai server lokal http://localhost:3000/api/chat',
  '  -v, --version       Tampilkan versi',
  '  -h, --help          Tampilkan bantuan ini',
  '',
  'Variabel lingkungan: MOONCRUST_URL, MOONCRUST_MODEL.'
].join('\n');

// Membaca argumen CLI
function parseArgs(argv) {
  const args = { file: null, help: false, version: false, ctf: false, model: null, url: null, local: false, prompt: [] };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];

    if (arg === '-h' || arg === '--help') {
      args.help = true;
    } else if (arg === '-v' || arg === '--version') {
      args.version = true;
    } else if (arg === '-c' || arg === '--ctf') {
      args.ctf = true;
    } else if (arg === '--local') {
      args.local = true;
    } else if (arg === '-f' || arg === '--file') {
      if (i + 1 >= argv.length) throw new Error(`Opsi ${arg} membutuhkan path file.`);
      args.file = argv[++i];
    } else if (arg.startsWith('--file=')) {
      args.file = arg.slice('--file='.length);
    } else if (arg === '-m' || arg === '--model') {
      if (i + 1 >= argv.length) throw new Error(`Opsi ${arg} membutuhkan nama model.`);
      args.model = argv[++i];
    } else if (arg.startsWith('--model=')) {
      args.model = arg.slice('--model='.length);
    } else if (arg === '--url') {
      if (i + 1 >= argv.length) throw new Error(`Opsi ${arg} membutuhkan URL.`);
      args.url = argv[++i];
    } else if (arg.startsWith('--url=')) {
      args.url = arg.slice('--url='.length);
    } else {
      args.prompt.push(arg);
    }
  }

  args.prompt = args.prompt.join(' ').trim();
  return args;
}

// Menentukan endpoint dan model dari argumen + variabel lingkungan.
function resolveTarget(args, env = process.env) {
  const url = args.url
    || (args.local ? 'http://localhost:3000/api/chat' : null)
    || env.MOONCRUST_URL
    || 'https://mooncrust.my.id/api/chat';
  // Mode CTF selalu memakai jalur Hybrid (model terkuat + writeup CTF disisipkan server).
  const model = (args.ctf ? 'mc-hybrid' : (args.model || env.MOONCRUST_MODEL || 'mc-hybrid'));
  return { url, model: args.model || model };
}

const CONNECT_TIMEOUT_MS = 30000;

// Menerjemahkan error jaringan menjadi pesan yang mudah dipahami
function describeError(error) {
  if (error.name === 'AbortError' || error.name === 'TimeoutError') {
    return 'Server tidak merespons dalam 30 detik. Periksa koneksi Anda atau coba lagi nanti.';
  }

  switch (error.cause && error.cause.code) {
    case 'ENOTFOUND':
    case 'EAI_AGAIN':
      return 'Tidak ada koneksi internet. Periksa jaringan Anda.';
    case 'ECONNREFUSED':
      return 'Koneksi ke server ditolak. Server mungkin sedang tidak aktif.';
    case 'ECONNRESET':
      return 'Koneksi ke server terputus.';
    case 'ETIMEDOUT':
    case 'UND_ERR_CONNECT_TIMEOUT':
      return 'Koneksi ke server habis waktu. Periksa jaringan Anda.';
    default:
      return 'Gagal terhubung ke API Mooncrust: ' + error.message;
  }
}

// ===== Analisis file untuk mode CTF (lintas platform) =====

// true kalau buffer kemungkinan biner: ada byte NUL atau banyak byte tak tercetak.
function looksBinary(buffer) {
  const n = Math.min(buffer.length, 8000);
  if (n === 0) return false;
  let aneh = 0;
  for (let i = 0; i < n; i++) {
    const b = buffer[i];
    if (b === 0) return true;
    if (b < 9 || (b > 13 && b < 32)) aneh++;
  }
  return aneh / n > 0.1;
}

// Potongan hex dari awal file, 16 byte per baris dengan kolom ASCII.
function hexHead(buffer, bytes = 128) {
  const n = Math.min(buffer.length, bytes);
  const baris = [];
  for (let i = 0; i < n; i += 16) {
    const potong = buffer.subarray(i, Math.min(i + 16, n));
    const hex = [...potong].map((b) => b.toString(16).padStart(2, '0')).join(' ').padEnd(47, ' ');
    const asc = [...potong].map((b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : '.')).join('');
    baris.push(`${i.toString(16).padStart(8, '0')}  ${hex}  ${asc}`);
  }
  return baris.join('\n');
}

// Deret karakter tercetak sepanjang minimal `min`, dihitung di JS supaya jalan tanpa tool `strings`.
function extractStrings(buffer, { min = 4, max = 200 } = {}) {
  const hasil = [];
  let saat = '';
  for (let i = 0; i < buffer.length && hasil.length < max; i++) {
    const b = buffer[i];
    if (b >= 32 && b < 127) {
      saat += String.fromCharCode(b);
    } else {
      if (saat.length >= min) hasil.push(saat);
      saat = '';
    }
  }
  if (saat.length >= min && hasil.length < max) hasil.push(saat);
  return hasil;
}

// Menjalankan tool luar kalau ada; mengembalikan null kalau tool tidak terpasang atau gagal.
function jalankanTool(cmd, cmdArgs, { timeout = 8000 } = {}) {
  try {
    return execFileSync(cmd, cmdArgs, { timeout, maxBuffer: 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] })
      .toString('utf-8').trim();
  } catch (e) {
    return null; // ENOENT (tool tak ada), timeout, atau exit non-nol: lewati saja
  }
}

// Menyusun ringkasan file untuk dikirim ke model. Fungsi murni: semua I/O lewat parameter,
// jadi mudah diuji. runFn(cmd, args) mengembalikan string atau null.
function buildReconContent(prompt, filePath, { statFn, readFn, runFn }) {
  const nama = path.basename(filePath);
  const stat = statFn(filePath);
  const buffer = readFn(filePath);
  const biner = looksBinary(buffer);

  const bagian = [];
  bagian.push(`Berkas: ${nama}`);
  bagian.push(`Ukuran: ${stat.size} byte`);

  // Tool luar bila tersedia (Linux/mac umumnya ada; Windows sering tidak, jadi opsional).
  const tipe = runFn('file', ['-b', filePath]);
  if (tipe) bagian.push(`Tipe (file): ${tipe}`);
  const checksec = runFn('checksec', ['--file=' + filePath, '--format=cli']) || runFn('checksec', ['--file=' + filePath]);
  if (checksec) bagian.push(`checksec:\n${checksec}`);
  const exif = runFn('exiftool', [filePath]);
  if (exif) bagian.push(`exiftool:\n${exif.split('\n').slice(0, 40).join('\n')}`);
  const binwalk = runFn('binwalk', [filePath]);
  if (binwalk) bagian.push(`binwalk:\n${binwalk.split('\n').slice(0, 30).join('\n')}`);

  if (biner) {
    bagian.push(`Hex awal:\n${hexHead(buffer)}`);
    const str = extractStrings(buffer).filter((s) => s.length >= 4).slice(0, 120);
    bagian.push(`Strings (maks 120):\n${str.join('\n')}`);
  } else {
    const teks = buffer.toString('utf-8');
    bagian.push(`Isi:\n${teks.length > 12000 ? teks.slice(0, 12000) + '\n...[dipotong]' : teks}`);
  }

  const ringkas = bagian.join('\n\n');
  const pembuka = prompt || 'Analisis berkas soal CTF ini: identifikasi jenisnya, petunjuk yang terlihat, dan langkah selanjutnya.';
  return `${pembuka}\n\n${ringkas}`;
}

// Mengirim percakapan ke API, menulis balasan secara streaming ke terminal,
// lalu mengembalikan teks balasan lengkap
async function streamChat(messages, { url = 'https://mooncrust.my.id/api/chat', model = 'mc-hybrid' } = {}) {
  // Batas waktu hanya berlaku sampai server mulai merespons, bukan selama streaming
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CONNECT_TIMEOUT_MS);

  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages, model }),
      signal: controller.signal
    });
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    throw new Error(`HTTP Error: ${response.status}`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  // Menyimpan baris yang belum lengkap sampai chunk berikutnya tiba
  let buffer = '';
  let reply = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      buffer += decoder.decode();
      reply += handleLine(buffer);
      break;
    }

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop();

    for (const line of lines) {
      reply += handleLine(line);
    }
  }

  return reply;
}

// Memproses satu baris SSE dan mengembalikan teks balasan di dalamnya
function handleLine(rawLine) {
  const line = rawLine.replace(/\r$/, '');

  if (line.startsWith('data: ') && line !== 'data: [DONE]') {
    try {
      const data = JSON.parse(line.slice(6));
      if (data.text) {
        process.stdout.write(chalk.white(data.text));
        return data.text;
      } else if (data.error) {
        process.stdout.write(chalk.red(`[Server: ${data.error}]`));
      }
    } catch (e) {
      // Abaikan baris yang bukan JSON valid
    }
  }

  return '';
}

// Menyiapkan isi pesan untuk mode sekali jalan, termasuk membaca/menganalisis file.
function siapkanKonten(args) {
  if (!args.file) return args.prompt;

  const filePath = path.resolve(args.file);
  // Mode CTF atau file biner: kirim ringkasan (hex, strings, tool), bukan teks mentah.
  if (args.ctf || looksBinary(fs.readFileSync(filePath))) {
    return buildReconContent(args.prompt, filePath, {
      statFn: fs.statSync,
      readFn: fs.readFileSync,
      runFn: jalankanTool
    });
  }
  const fileContent = fs.readFileSync(filePath, 'utf-8');
  return `${args.prompt}\n\nIsi file ${path.basename(filePath)}:\n${fileContent}`;
}

// Mode one-liner: kirim satu pesan, tulis balasan, lalu keluar
async function runOnce(args) {
  const target = resolveTarget(args);
  let content;
  try {
    content = siapkanKonten(args);
  } catch (error) {
    const reason = error.code === 'ENOENT' ? 'file tidak ditemukan' : error.message;
    console.error(chalk.red(`[Gagal membaca file ${args.file}: ${reason}]`));
    process.exit(1);
  }

  try {
    await streamChat([{ role: 'user', content }], target);
    process.stdout.write('\n');
    process.exitCode = 0;
  } catch (error) {
    console.error(chalk.red('\n[' + describeError(error) + ']'));
    process.exitCode = 1;
  }
}

// Mode interaktif
function runInteractive(args = {}) {
  const target = resolveTarget(args);
  // Menampilkan Logo
  console.clear();
  console.log(
    chalk.cyanBright(
      figlet.textSync('MOONCRUST', {
        font: 'Slant',
        horizontalLayout: 'controlled smushing'
      })
    )
  );
  console.log(chalk.gray('======================================================================'));
  console.log(chalk.bold.white('Selamat datang di Mooncrust CLI!') + chalk.gray(`  (model: ${target.model})`));
  console.log(chalk.gray('Ketik "keluar" atau "exit" untuk mengakhiri sesi.'));
  console.log(chalk.gray('======================================================================\n'));

  // Membuat antarmuka input
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: chalk.greenBright('Anda ❯ ')
  });

  // Riwayat percakapan selama sesi berlangsung
  const history = [];

  // Input diproses berurutan, sehingga "exit" menunggu balasan yang sedang berjalan
  let queue = Promise.resolve();

  const quit = () => {
    console.log(chalk.yellow('\nSampai jumpa!'));
    process.exit(0);
  };

  rl.prompt();

  rl.on('line', (line) => {
    queue = queue.then(() => handleInput(line));
  }).on('close', () => {
    queue.then(quit);
  }).on('SIGINT', quit);

  async function handleInput(line) {
    const input = line.trim();

    if (input.toLowerCase() === 'keluar' || input.toLowerCase() === 'exit') {
      quit();
    }

    if (input !== '') {
      process.stdout.write(chalk.magentaBright('\nMooncrust ❯ '));

      history.push({ role: 'user', content: input });

      try {
        const reply = await streamChat(history, target);
        if (reply) {
          history.push({ role: 'assistant', content: reply });
        } else {
          // Server tidak mengirim balasan, misalnya karena error di sisi server
          history.pop();
        }
        console.log('\n');
      } catch (error) {
        // Pesan yang gagal dikirim tidak disimpan ke riwayat
        history.pop();
        console.log(chalk.red('\n[' + describeError(error) + ']'));
        console.log('\n');
      }
    }

    rl.prompt();
  }
}

function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(chalk.red(error.message));
    console.error(USAGE);
    process.exit(1);
  }

  if (args.help) {
    console.log(USAGE);
    return;
  }

  if (args.version) {
    console.log(`mooncrust ${version}`);
    return;
  }

  if (args.file && !args.prompt && !args.ctf) {
    console.error(chalk.red('Pesan wajib diisi saat menggunakan --file (atau tambahkan --ctf).'));
    console.error(USAGE);
    process.exit(1);
  }

  if (args.prompt || args.file) {
    runOnce(args);
  } else {
    runInteractive(args);
  }
}

if (require.main === module) {
  main();
}

module.exports = {
  parseArgs, describeError, handleLine, resolveTarget,
  looksBinary, hexHead, extractStrings, buildReconContent
};
