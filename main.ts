// Last-Line Deduper: keep each distinct line once, at its last occurrence.
//
// Strategy: walk the input buffer backwards line by line, hashing each
// line's bytes as they are scanned. An open-addressing hash table holds
// the lines already seen (i.e. lines whose last occurrence is to the
// right). A line not in the table is a last occurrence: it is compacted
// in place towards the tail of the buffer, so when the scan finishes the
// answer is exactly the suffix starting at the write pointer. The table
// stores each kept line's compacted position, which later compaction
// never overwrites, so byte comparisons against it stay valid.
//
// Everything is done on raw bytes: lines are compared byte for byte and
// only LF (10) ends a line, so blanks, tabs, case, BOM and unicode
// composition are all preserved exactly.

import * as fs from 'node:fs';

const inDir = process.env.INPUT_DIR || '/input';
const outDir = process.env.OUTPUT_DIR || '/output';

const names = fs.readdirSync(inDir);
let id = '';
for (let k = 0; k < names.length; k++) {
  if (names[k].endsWith('.in')) { id = names[k].slice(0, -3); break; }
}
if (!id && names.length > 0) id = names[0].replace(/\.[^.]*$/, '');

const buf = fs.readFileSync(inDir + '/' + id + '.in');
const n = buf.length;

// Hash table sized from the input length; grows if it ever gets crowded
// (possible when lines are extremely short). Entries pack a 9-bit hash
// tag above the stored position+1 when positions fit in 23 bits, which
// lets most probe collisions be rejected without touching line bytes.
let cap = 1024;
while (cap < n / 4) cap <<= 1;
let mask = cap - 1;
let table = new Int32Array(cap);
let count = 0;
const packed = n < 8388608;

function hashOfLine(start) {
  // Hash the line at `start` (used only when growing the table).
  let e = start;
  while (buf[e] !== 10) e++;
  let h = 2166136261 | 0; // FNV-1a offset basis
  for (let i = e - 1; i >= start; i--) h = Math.imul(h ^ buf[i], 16777619);
  h ^= h >>> 16;
  h = Math.imul(h, 2246822519);
  h ^= h >>> 13;
  return h;
}

function grow() {
  const old = table;
  cap <<= 1;
  mask = cap - 1;
  table = new Int32Array(cap);
  for (let k = 0; k < old.length; k++) {
    const e = old[k];
    if (e === 0) continue;
    const pos = packed ? (e & 0x7fffff) - 1 : e - 1;
    const h = hashOfLine(pos);
    let idx = h & mask;
    while (table[idx] !== 0) idx = (idx + 1) & mask;
    table[idx] = packed ? (((h >>> 23) << 23) | (pos + 1)) : pos + 1;
  }
}

let write = n; // kept lines occupy buf[write..n)
let end = n;   // current line is buf[start..end), LF included at end-1

while (end > 0) {
  // Find the start of the current line, hashing its bytes on the way
  // (FNV-1a over the reversed byte order, which is just as discriminating
  // and lets hashing ride along with the backward scan).
  let h = 2166136261 | 0;
  let i = end - 2;
  while (i >= 0 && buf[i] !== 10) {
    h = Math.imul(h ^ buf[i], 16777619);
    i--;
  }
  const start = i + 1;

  // Mix the hash so both the slot index and the tag are well spread.
  h ^= h >>> 16;
  h = Math.imul(h, 2246822519);
  h ^= h >>> 13;
  const tag = h >>> 23;

  if (count * 10 > cap * 7) grow();

  let idx = h & mask;
  let duplicate = false;
  for (;;) {
    const e = table[idx];
    if (e === 0) break;
    if (!packed || (e >>> 23) === tag) {
      // Possible match: compare all bytes up to and including the LF.
      let a = packed ? (e & 0x7fffff) - 1 : e - 1;
      let b = start;
      while (buf[a] === buf[b]) {
        if (buf[a] === 10) { duplicate = true; break; }
        a++;
        b++;
      }
      if (duplicate) break;
    }
    idx = (idx + 1) & mask;
  }

  if (!duplicate) {
    // Last occurrence: compact the line to the tail region. Copying
    // backwards is safe because the destination is at or after `start`.
    const len = end - start;
    const dest = write - len;
    if (dest !== start) {
      if (len > 64) {
        buf.copy(buf, dest, start, end);
      } else {
        for (let k = len - 1; k >= 0; k--) buf[dest + k] = buf[start + k];
      }
    }
    table[idx] = packed ? ((tag << 23) | (dest + 1)) : dest + 1;
    count++;
    write = dest;
  }

  end = start;
}

try {
  fs.writeFileSync(outDir + '/' + id + '.out', buf.subarray(write));
} catch (err) {
  if (err && err.code === 'ENOENT') {
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(outDir + '/' + id + '.out', buf.subarray(write));
  } else {
    throw err;
  }
}
