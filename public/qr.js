// Byte-mode QR codes, error correction M, versions 1–6. No dependencies.
const QR_EXP = new Uint8Array(512);
const QR_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    QR_EXP[i] = x;
    QR_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) QR_EXP[i] = QR_EXP[i - 255];
})();

function qrMul(a, b) {
  if (!a || !b) return 0;
  return QR_EXP[QR_LOG[a] + QR_LOG[b]];
}

function qrGenerator(length) {
  let poly = [1];
  for (let i = 0; i < length; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = QR_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= qrMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function qrRemainder(data, gen) {
  const out = new Array(gen.length - 1).fill(0);
  for (const byte of data) {
    const factor = byte ^ out.shift();
    out.push(0);
    if (!factor) continue;
    for (let i = 0; i < out.length; i++) out[i] ^= qrMul(gen[i + 1], factor);
  }
  return out;
}

// Data codewords per block at error-correction level M.
const QR_BLOCKS = {
  1: [16],
  2: [28],
  3: [44],
  4: [32, 32],
  5: [43, 43],
  6: [27, 27, 27, 27],
};
const QR_ECC = { 1: 10, 2: 16, 3: 26, 4: 18, 5: 24, 6: 16 };
const QR_ALIGN = { 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34] };

function qrVersion(bytes) {
  for (let version = 1; version <= 6; version++) {
    const data = QR_BLOCKS[version].reduce((sum, n) => sum + n, 0);
    if (bytes <= data - 2) return version;
  }
  return 6;
}

function qrBits(bytes, capacity) {
  const bits = [];
  const push = (value, length) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  push(0b0100, 4);
  push(bytes.length, 8);
  for (const byte of bytes) push(byte, 8);
  push(0, Math.min(4, Math.max(0, capacity - bits.length)));
  while (bits.length % 8) bits.push(0);
  const pad = [0xec, 0x11];
  let turn = 0;
  while (bits.length + 8 <= capacity) {
    push(pad[turn], 8);
    turn ^= 1;
  }
  return bits;
}

function qrCodewords(bits) {
  const words = [];
  for (let i = 0; i < bits.length; i += 8) {
    let word = 0;
    for (let bit = 0; bit < 8; bit++) word = (word << 1) | (bits[i + bit] || 0);
    words.push(word);
  }
  return words;
}

function qrInterleave(words, version) {
  const sizes = QR_BLOCKS[version];
  const ecc = QR_ECC[version];
  const gen = qrGenerator(ecc);
  const blocks = [];
  let offset = 0;
  for (const size of sizes) {
    const data = words.slice(offset, offset + size);
    offset += size;
    blocks.push({ data, ecc: qrRemainder(data, gen) });
  }
  const out = [];
  const longest = Math.max(...sizes);
  for (let i = 0; i < longest; i++) {
    for (const block of blocks) if (i < block.data.length) out.push(block.data[i]);
  }
  for (let i = 0; i < ecc; i++) {
    for (const block of blocks) out.push(block.ecc[i]);
  }
  return out;
}

function qrFormat(mask) {
  const data = mask;
  let rem = data << 10;
  for (let i = 14; i >= 10; i--) if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10);
  return ((data << 10) | rem) ^ 0x5412;
}

function qrMasked(row, col, mask) {
  if (mask === 0) return ((row + col) & 1) === 0;
  if (mask === 1) return (row & 1) === 0;
  if (mask === 2) return col % 3 === 0;
  if (mask === 3) return (row + col) % 3 === 0;
  if (mask === 4) return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0;
  if (mask === 5) return ((row * col) % 2) + ((row * col) % 3) === 0;
  if (mask === 6) return (((row * col) % 2) + ((row * col) % 3)) % 2 === 0;
  return (((row + col) & 1) + ((row * col) % 3)) % 2 === 0;
}

function qrPenalty(grid) {
  const n = grid.length;
  let score = 0;
  const run = (dark, length) => {
    if (dark && length >= 5) score += length - 2;
  };
  for (let row = 0; row < n; row++) {
    let length = 1;
    for (let col = 1; col < n; col++) {
      if (grid[row][col] === grid[row][col - 1]) length += 1;
      else { run(grid[row][col - 1], length); length = 1; }
    }
    run(grid[row][n - 1], length);
  }
  for (let col = 0; col < n; col++) {
    let length = 1;
    for (let row = 1; row < n; row++) {
      if (grid[row][col] === grid[row - 1][col]) length += 1;
      else { run(grid[row - 1][col], length); length = 1; }
    }
    run(grid[n - 1][col], length);
  }
  for (let row = 0; row < n - 1; row++) {
    for (let col = 0; col < n - 1; col++) {
      const bit = grid[row][col];
      if (bit === grid[row][col + 1] && bit === grid[row + 1][col] && bit === grid[row + 1][col + 1]) score += 3;
    }
  }
  const finder = (line) => {
    for (let i = 0; i <= line.length - 11; i++) {
      const chunk = line.slice(i, i + 11).map((bit) => (bit ? 1 : 0)).join('');
      if (chunk === '10111010000' || chunk === '00001011101') score += 40;
    }
  };
  for (let i = 0; i < n; i++) {
    finder(grid[i]);
    finder(grid.map((row) => row[i]));
  }
  let dark = 0;
  for (const row of grid) for (const bit of row) if (bit) dark += 1;
  score += Math.floor(Math.abs(dark / (n * n) - 0.5) * 20) * 10;
  return score;
}

function qrMatrix(text, onlyMask) {
  const bytes = [...new TextEncoder().encode(String(text))].slice(0, 106);
  const version = qrVersion(bytes.length);
  const blocks = QR_BLOCKS[version];
  const dataWords = blocks.reduce((sum, n) => sum + n, 0);
  const words = qrCodewords(qrBits(bytes, dataWords * 8));
  words.length = dataWords;
  const stream = qrInterleave(words, version);
  const size = 17 + version * 4;
  const reserved = Array.from({ length: size }, () => Array(size).fill(false));
  const mark = (row, col, dark) => {
    reserved[row][col] = true;
    return dark;
  };
  const base = Array.from({ length: size }, () => Array(size).fill(false));
  const stamp = (row, col, dark) => { base[row][col] = mark(row, col, dark); };
  const finder = (top, left) => {
    for (let row = top - 1; row <= top + 7; row++) {
      for (let col = left - 1; col <= left + 7; col++) {
        if (row < 0 || col < 0 || row >= size || col >= size) continue;
        const dr = row - top;
        const dc = col - left;
        const inside = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const edge = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const core = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        stamp(row, col, inside && (edge || core));
      }
    }
  };
  finder(0, 0);
  finder(0, size - 7);
  finder(size - 7, 0);
  for (let i = 0; i < size; i++) {
    if (!reserved[6][i]) stamp(6, i, i % 2 === 0);
    if (!reserved[i][6]) stamp(i, 6, i % 2 === 0);
  }
  const centers = QR_ALIGN[version] || [];
  for (const row of centers) {
    for (const col of centers) {
      if (reserved[row][col]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          stamp(row + dr, col + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
        }
      }
    }
  }
  stamp(size - 8, 8, true);
  for (let i = 0; i < 9; i++) {
    reserved[8][i] = true;
    reserved[i][8] = true;
  }
  for (let i = 0; i < 8; i++) {
    reserved[8][size - 1 - i] = true;
    reserved[size - 1 - i][8] = true;
  }
  const bits = [];
  for (const word of stream) for (let i = 7; i >= 0; i--) bits.push((word >> i) & 1);
  let cursor = 0;
  let upward = true;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col -= 1;
    for (let step = 0; step < size; step++) {
      const row = upward ? size - 1 - step : step;
      for (const c of [col, col - 1]) {
        if (reserved[row][c]) continue;
        base[row][c] = bits[cursor] === 1;
        cursor += 1;
      }
    }
    upward = !upward;
  }
  let best = null;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    if (onlyMask != null && mask !== onlyMask) continue;
    const grid = base.map((row) => row.slice());
    for (let row = 0; row < size; row++) {
      for (let col = 0; col < size; col++) {
        if (!reserved[row][col] && qrMasked(row, col, mask)) grid[row][col] = !grid[row][col];
      }
    }
    const format = qrFormat(mask);
    const on = (bit) => ((format >> bit) & 1) === 1;
    for (let i = 0; i < 15; i++) {
      const dark = on(i);
      if (i < 6) grid[i][8] = dark;
      else if (i < 8) grid[i + 1][8] = dark;
      else grid[size - 15 + i][8] = dark;
      if (i < 8) grid[8][size - 1 - i] = dark;
      else if (i === 8) grid[8][7] = dark;
      else grid[8][14 - i] = dark;
    }
    grid[size - 8][8] = true;
    const score = qrPenalty(grid);
    if (score < bestScore) {
      bestScore = score;
      best = grid;
    }
  }
  return best;
}

function paintQr(canvas, text) {
  const grid = qrMatrix(text);
  const count = grid.length;
  const quiet = 4;
  const scale = 8;
  const size = (count + quiet * 2) * scale;
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = '#16110e';
  for (let row = 0; row < count; row++) {
    for (let col = 0; col < count; col++) {
      if (!grid[row][col]) continue;
      ctx.fillRect((col + quiet) * scale, (row + quiet) * scale, scale, scale);
    }
  }
}

if (typeof module !== 'undefined' && module.exports) module.exports = { qrMatrix };
