/**
 * Stemming enteng Bahasa Indonesia untuk kolom pencarian. PostgreSQL tidak
 * punya kamus `indonesian`, jadi aplikasi menormalkan kata sendiri lalu
 * menyimpannya di kolom tsvector (konfigurasi 'simple' tidak melakukan stemming).
 *
 * Ini bukan lemmatisator sempurna; tujuannya supaya pencarian seperti
 * "mengirim" menemukan "pengiriman", "berjalan" menemukan "jalan", dsb.
 */

const SUFFIXES = [
  // akhiran turunan
  "kan", "annya", "nya", "an", "kah", "lah", "pun", "tah",
  // akhiran inflektif
  "i",
];

const PREFIXES = [
  "memper", "diper", "berke", "menge", "penge", "member", "keber",
  "meng", "meny", "men", "mem", "pen", "pem", "per", "ber", "ter",
  "di", "ke", "pe", "se", "me",
];

const STOPWORDS = new Set([
  "dan", "yang", "di", "ke", "dari", "ini", "itu", "dengan", "untuk", "pada",
  "adalah", "akan", "atau", "juga", "saya", "kamu", "anda", "kami", "kita",
  "mereka", "tidak", "bukan", "sudah", "belum", "bisa", "ada", "dalam", "oleh",
  "sebagai", "karena", "jika", "kalau", "maka", "agar", "supaya", "saat",
  "the", "and", "for", "you", "are", "with", "this", "that", "from",
]);

function stripSuffix(word: string): string {
  for (const suf of SUFFIXES) {
    if (word.length - suf.length >= 3 && word.endsWith(suf)) {
      return word.slice(0, -suf.length);
    }
  }
  return word;
}

/**
 * Prefiks nasal meN-/peN- meluluhkan huruf awal k/p/t/s ketika akar dimulai
 * vokal (mengirim ← kirim, memukul ← pukul, menulis ← tulis, menyanyi ← nyanyi).
 */
const NASAL_RESTORE: Array<[string, string]> = [
  ["meny", "s"],
  ["peny", "s"],
  ["meng", "k"],
  ["peng", "k"],
  ["mem", "p"],
  ["pem", "p"],
  ["men", "t"],
  ["pen", "t"],
];

function stripPrefix(word: string): string {
  for (const [pre, restored] of NASAL_RESTORE) {
    if (word.length - pre.length >= 3 && word.startsWith(pre)) {
      const rest = word.slice(pre.length);
      return /^[aeiou]/.test(rest) ? restored + rest : rest;
    }
  }
  for (const pre of PREFIXES) {
    if (word.length - pre.length >= 3 && word.startsWith(pre)) {
      return word.slice(pre.length);
    }
  }
  return word;
}

/** Stemkan satu kata (lowercase, hanya huruf/angka). */
export function stemIndonesian(rawWord: string): string {
  const word = rawWord.toLowerCase().replace(/[^\p{L}\p{N}@._+-]/gu, "");
  if (word.length < 3) return word;
  if (word.includes("@") || /\d/.test(word)) return word;
  let stem = stripSuffix(word);
  stem = stripPrefix(stem);
  stem = stripSuffix(stem);
  return stem.length >= 3 ? stem : word;
}

/** Ubah teks menjadi dokumen leksem (unik) untuk tsvector 'simple'. */
export function toSearchDocument(text: string): string {
  const words = text.toLowerCase().match(/[\p{L}\p{N}@._+-]+/gu) ?? [];
  const out = new Set<string>();
  for (const w of words) {
    const clean = w.replace(/^[._+-]+|[._+-]+$/g, "");
    if (clean.length < 2) continue;
    out.add(clean);
    if (!STOPWORDS.has(clean)) {
      const stem = stemIndonesian(clean);
      if (stem && stem !== clean) out.add(stem);
    }
  }
  return [...out].join(" ");
}

/** Bangun query tsquery dari input pengguna (prefiks per kata). */
export function toSearchQuery(input: string): string | null {
  const words = input
    .toLowerCase()
    .split(/[^\p{L}\p{N}@._+-]+/u)
    .map((w) => w.replace(/^[._+-]+|[._+-]+$/g, ""))
    .filter((w) => w.length >= 2)
    .slice(0, 10);
  if (!words.length) return null;
  const terms = new Set<string>();
  for (const w of words) {
    const safe = w.replace(/[':&|!()<>*\\]/g, "");
    if (!safe) continue;
    terms.add(`${safe}:*`);
    const stem = stemIndonesian(safe);
    if (stem && stem !== safe) terms.add(`${stem}:*`);
  }
  return terms.size ? [...terms].join(" & ") : null;
}
