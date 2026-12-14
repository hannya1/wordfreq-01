// Top-10 word frequency: one byte pass over the input, no string per occurrence.
// Words of up to 4 letters are counted in a direct base-27 array (the packed
// key is the index, so identity is exact); longer words go into an
// open-addressing table keyed by a packed/hash integer and are always
// verified byte-for-byte against the first occurrence kept in the buffer,
// so a hash collision can never merge two different words.
const fs = require('fs');

const argvIn = process.argv[2];
let buf;
let outPath;
if (argvIn) {
  buf = fs.readFileSync(argvIn);
  outPath = process.argv[3];
} else {
  const inDir = process.env.MAKEFUN_INPUT_DIR || '/input';
  const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
  const name = fs.readdirSync(inDir)[0];
  buf = fs.readFileSync(inDir + '/' + name);
  outPath = outDir + '/' + name.slice(0, -2) + 'out';
}
const data = new Uint8Array(buf.buffer, buf.byteOffset, buf.length);
const n = data.length;

// Direct counter for words of length <= 4: base-27 packing with digits 1..26
// is unique across lengths, max key 26*(27^3+27^2+27+1) = 531440.
const direct = n > 4096 ? new Uint32Array(531441) : null;
const touched = [];

// Interleaved hash table for longer words: [key, start, len, count] per slot.
// Sized for the usual distinct count; grow() doubles it past 70% load, so a
// test with far more distinct long words than expected still fits.
let size = 1024;
while (size < 131072 && size * 8 < n) size <<= 1;
let mask = size - 1;
let tab = new Int32Array(size * 4);
const slots = [];

function grow() {
  const old = tab;
  size <<= 1;
  mask = size - 1;
  tab = new Int32Array(size * 4);
  slots.length = 0;
  for (let s = 0; s < old.length; s += 4) {
    if (old[s + 3] === 0) continue;
    let slot = ((Math.imul(old[s], 2654435761) >>> 0) & mask) * 4;
    while (tab[slot + 3] !== 0) slot = ((slot + 4) & (mask * 4 + 3)) & ~3;
    tab[slot] = old[s];
    tab[slot + 1] = old[s + 1];
    tab[slot + 2] = old[s + 2];
    tab[slot + 3] = old[s + 3];
    slots.push(slot);
  }
}

let i = 0;
while (i < n) {
  while (i < n && data[i] < 97) i++; // whitespace bytes are all < 'a'
  if (i >= n) break;
  const start = i;
  let pack = 0;
  while (i < n && data[i] > 96) {
    if (i - start < 6) pack = pack * 27 + data[i] - 96;
    i++;
  }
  const len = i - start;
  if (direct !== null && len <= 4) {
    if (direct[pack] === 0) touched.push(pack);
    direct[pack]++;
    continue;
  }
  let key;
  if (len <= 6) {
    key = pack; // exact identity for length <= 6
  } else {
    let h = pack;
    for (let j = start + 6; j < i; j++) h = Math.imul(h ^ data[j], 2654435761);
    key = h;
  }
  let slot = ((Math.imul(key, 2654435761) >>> 0) & mask) * 4;
  for (;;) {
    const cnt = tab[slot + 3];
    if (cnt === 0) {
      tab[slot] = key;
      tab[slot + 1] = start;
      tab[slot + 2] = len;
      tab[slot + 3] = 1;
      slots.push(slot);
      if (slots.length * 10 > size * 7) grow();
      break;
    }
    if (tab[slot + 2] === len && tab[slot] === key) {
      if (len <= 6) {
        tab[slot + 3] = cnt + 1;
        break;
      }
      // Long word: verify every byte against the stored first occurrence.
      const s0 = tab[slot + 1];
      let same = true;
      for (let j = 0; j < len; j++) {
        if (data[s0 + j] !== data[start + j]) { same = false; break; }
      }
      if (same) {
        tab[slot + 3] = cnt + 1;
        break;
      }
    }
    slot = ((slot + 4) & (mask * 4 + 3)) & ~3;
  }
}

// Collect the top 10: count descending, then word ascending (byte order).
// Only candidates that can displace the current 10th are materialised;
// ties are rejected by a byte comparison before any string is built.
const topWords = [];
const topCounts = [];

function consider(word, count) {
  let pos = topWords.length;
  if (pos === 10) {
    if (count < topCounts[9]) return;
    if (count === topCounts[9] && word >= topWords[9]) return;
    pos = 9;
  }
  while (pos > 0 && (topCounts[pos - 1] < count ||
      (topCounts[pos - 1] === count && topWords[pos - 1] > word))) pos--;
  topWords.splice(pos, 0, word);
  topCounts.splice(pos, 0, count);
  if (topWords.length > 10) { topWords.length = 10; topCounts.length = 10; }
}

// True when the buffer word at [start, start+len) is < word in byte order.
function bytesLess(start, len, word) {
  const m = len < word.length ? len : word.length;
  for (let j = 0; j < m; j++) {
    const a = data[start + j];
    const b = word.charCodeAt(j);
    if (a !== b) return a < b;
  }
  return len < word.length;
}

for (let t = 0; t < touched.length; t++) {
  const pack = touched[t];
  const count = direct[pack];
  if (topWords.length === 10 && count < topCounts[9]) continue;
  let k = pack;
  let word = '';
  while (k > 0) {
    const d = k % 27;
    word = String.fromCharCode(96 + d) + word;
    k = (k - d) / 27;
  }
  consider(word, count);
}
for (let t = 0; t < slots.length; t++) {
  const slot = slots[t];
  const count = tab[slot + 3];
  if (topWords.length === 10) {
    if (count < topCounts[9]) continue;
    if (count === topCounts[9] &&
        !bytesLess(tab[slot + 1], tab[slot + 2], topWords[9])) continue;
  }
  const word = buf.toString('latin1', tab[slot + 1], tab[slot + 1] + tab[slot + 2]);
  consider(word, count);
}

let out = '';
for (let t = 0; t < topWords.length; t++) out += topWords[t] + ' ' + topCounts[t] + '\n';
fs.writeFileSync(outPath, out);
