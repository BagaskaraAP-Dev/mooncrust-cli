const test = require('node:test');
const assert = require('node:assert');
const {
  parseArgs, describeError, handleLine, resolveTarget,
  looksBinary, hexHead, extractStrings, buildReconContent
} = require('../index.js');

function networkError(code) {
  return Object.assign(new Error('fetch failed'), { cause: { code } });
}

// Menjalankan fn tanpa menulis ke terminal
function silenced(fn) {
  const write = process.stdout.write;
  process.stdout.write = () => true;
  try {
    return fn();
  } finally {
    process.stdout.write = write;
  }
}

test('parseArgs: tanpa argumen berarti mode interaktif', () => {
  assert.deepStrictEqual(parseArgs([]), {
    file: null, help: false, version: false, ctf: false, model: null, url: null, local: false, prompt: ''
  });
});

test('parseArgs: --ctf, --model, --url, --local', () => {
  assert.strictEqual(parseArgs(['-c']).ctf, true);
  assert.strictEqual(parseArgs(['--ctf']).ctf, true);
  assert.strictEqual(parseArgs(['-m', 'mc-pro']).model, 'mc-pro');
  assert.strictEqual(parseArgs(['--model=mc-expert']).model, 'mc-expert');
  assert.strictEqual(parseArgs(['--url', 'http://x/api/chat']).url, 'http://x/api/chat');
  assert.strictEqual(parseArgs(['--local']).local, true);
});

test('parseArgs: --model dan --url tanpa nilai menghasilkan error', () => {
  assert.throws(() => parseArgs(['--model']), /membutuhkan nama model/);
  assert.throws(() => parseArgs(['--url']), /membutuhkan URL/);
});

test('resolveTarget: default ke mc-hybrid di produksi', () => {
  const t = resolveTarget(parseArgs([]), {});
  assert.strictEqual(t.url, 'https://mooncrust.my.id/api/chat');
  assert.strictEqual(t.model, 'mc-hybrid');
});

test('resolveTarget: --ctf memaksa mc-hybrid, --local dan --url mengubah endpoint', () => {
  assert.strictEqual(resolveTarget(parseArgs(['--ctf']), {}).model, 'mc-hybrid');
  assert.strictEqual(resolveTarget(parseArgs(['--local']), {}).url, 'http://localhost:3000/api/chat');
  assert.strictEqual(resolveTarget(parseArgs(['--url', 'http://x/api/chat']), {}).url, 'http://x/api/chat');
  assert.strictEqual(resolveTarget(parseArgs(['-m', 'mc-pro']), {}).model, 'mc-pro');
});

test('resolveTarget: variabel lingkungan dipakai kalau tidak ada flag', () => {
  const t = resolveTarget(parseArgs([]), { MOONCRUST_URL: 'http://env/api/chat', MOONCRUST_MODEL: 'mc-expert' });
  assert.strictEqual(t.url, 'http://env/api/chat');
  assert.strictEqual(t.model, 'mc-expert');
});

test('looksBinary: teks biasa bukan biner, byte NUL berarti biner', () => {
  assert.strictEqual(looksBinary(Buffer.from('halo dunia\n')), false);
  assert.strictEqual(looksBinary(Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x00, 0x01])), true);
  assert.strictEqual(looksBinary(Buffer.alloc(0)), false);
});

test('extractStrings: mengambil deret tercetak sepanjang minimal', () => {
  const buf = Buffer.from([0x00, 0x66, 0x6c, 0x61, 0x67, 0x00, 0x41, 0x42]); // "flag" lalu "AB"
  assert.deepStrictEqual(extractStrings(buf, { min: 4 }), ['flag']);
  assert.ok(extractStrings(buf, { min: 2 }).includes('AB'));
});

test('hexHead: memuat offset, hex, dan kolom ASCII', () => {
  const out = hexHead(Buffer.from('ELF'), 16);
  assert.match(out, /00000000/);
  assert.match(out, /45 4c 46/);
  assert.match(out, /ELF/);
});

test('buildReconContent: biner -> hex + strings; tool luar disisipkan kalau ada', () => {
  const buf = Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x00, 0x66, 0x6c, 0x61, 0x67, 0x7b, 0x78, 0x7d]);
  const out = buildReconContent('Analisa ini', '/tmp/soal.bin', {
    statFn: () => ({ size: buf.length }),
    readFn: () => buf,
    runFn: (cmd) => (cmd === 'file' ? 'ELF 64-bit LSB executable' : null)
  });
  assert.match(out, /Analisa ini/);
  assert.match(out, /Berkas: soal\.bin/);
  assert.match(out, /Tipe \(file\): ELF 64-bit/);
  assert.match(out, /Hex awal:/);
  assert.match(out, /Strings/);
  assert.ok(!/exiftool:/.test(out), 'tool yang tidak ada tidak boleh muncul');
});

test('buildReconContent: file teks -> kirim isinya, bukan hex', () => {
  const buf = Buffer.from('print("halo")\n');
  const out = buildReconContent('Jelaskan', '/tmp/a.py', {
    statFn: () => ({ size: buf.length }),
    readFn: () => buf,
    runFn: () => null
  });
  assert.match(out, /Isi:/);
  assert.match(out, /print\("halo"\)/);
  assert.ok(!/Hex awal:/.test(out));
});

test('parseArgs: beberapa argumen digabung menjadi satu pesan', () => {
  assert.strictEqual(parseArgs(['Halo', 'apa', 'kabar']).prompt, 'Halo apa kabar');
});

test('parseArgs: --file, -f, dan --file= dibaca sebagai path file', () => {
  for (const argv of [['--file', 'app.js', 'Tolong'], ['-f', 'app.js', 'Tolong'], ['--file=app.js', 'Tolong']]) {
    const args = parseArgs(argv);
    assert.strictEqual(args.file, 'app.js');
    assert.strictEqual(args.prompt, 'Tolong');
  }
});

test('parseArgs: --file boleh diletakkan setelah pesan', () => {
  const args = parseArgs(['Tolong refactor', '--file', 'app.js']);
  assert.strictEqual(args.file, 'app.js');
  assert.strictEqual(args.prompt, 'Tolong refactor');
});

test('parseArgs: --file tanpa path menghasilkan error', () => {
  assert.throws(() => parseArgs(['--file']), /membutuhkan path file/);
});

test('parseArgs: --help dan --version', () => {
  assert.strictEqual(parseArgs(['-h']).help, true);
  assert.strictEqual(parseArgs(['--help']).help, true);
  assert.strictEqual(parseArgs(['-v']).version, true);
  assert.strictEqual(parseArgs(['--version']).version, true);
});

test('describeError: tidak ada koneksi internet', () => {
  assert.match(describeError(networkError('ENOTFOUND')), /Tidak ada koneksi internet/);
  assert.match(describeError(networkError('EAI_AGAIN')), /Tidak ada koneksi internet/);
});

test('describeError: koneksi ditolak, terputus, dan habis waktu', () => {
  assert.match(describeError(networkError('ECONNREFUSED')), /ditolak/);
  assert.match(describeError(networkError('ECONNRESET')), /terputus/);
  assert.match(describeError(networkError('ETIMEDOUT')), /habis waktu/);
  assert.match(describeError(networkError('UND_ERR_CONNECT_TIMEOUT')), /habis waktu/);
});

test('describeError: batas waktu respons server', () => {
  const error = Object.assign(new Error('aborted'), { name: 'AbortError' });
  assert.match(describeError(error), /tidak merespons dalam 30 detik/);
});

test('describeError: error lain menampilkan pesan aslinya', () => {
  assert.strictEqual(describeError(new Error('HTTP Error: 500')), 'Gagal terhubung ke API Mooncrust: HTTP Error: 500');
});

test('handleLine: mengembalikan teks dari baris data', () => {
  assert.strictEqual(silenced(() => handleLine('data: {"text":"Halo"}')), 'Halo');
  assert.strictEqual(silenced(() => handleLine('data: {"text":"Halo"}\r')), 'Halo');
});

test('handleLine: mengabaikan [DONE], error server, baris kosong, dan JSON rusak', () => {
  for (const line of ['data: [DONE]', 'data: {"error":"timeout"}', '', ': ping', 'data: {"text":']) {
    assert.strictEqual(silenced(() => handleLine(line)), '');
  }
});
