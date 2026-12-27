import fs from 'fs';
import path from 'path';
import { yearOf } from './text.js';

const AUDIO = /\.(mp3|m4a|aac|mp4|flac|ogg|opus|wav|webm)$/i;
const SKIP_DIRS = new Set([
  'node_modules', '.git', '.venv', '$RECYCLE.BIN', 'System Volume Information', 'Windows',
]);

function synchsafe(buf, offset) {
  return ((buf[offset] & 0x7f) << 21)
    | ((buf[offset + 1] & 0x7f) << 14)
    | ((buf[offset + 2] & 0x7f) << 7)
    | (buf[offset + 3] & 0x7f);
}

function decodeText(frame) {
  if (!frame.length) return '';
  const enc = frame[0];
  const data = frame.subarray(1);
  if (enc === 0) return data.toString('latin1').replace(/\0/g, '').trim();
  if (enc === 3) return data.toString('utf8').replace(/\0/g, '').trim();
  let start = 0;
  let little = enc !== 2;
  if (data[0] === 0xff && data[1] === 0xfe) {
    little = true;
    start = 2;
  } else if (data[0] === 0xfe && data[1] === 0xff) {
    little = false;
    start = 2;
  }
  const slice = data.subarray(start);
  const text = little ? slice.toString('utf16le') : swapUtf16(slice);
  return text.replace(/\0/g, '').trim();
}

function swapUtf16(buf) {
  const swapped = Buffer.alloc(buf.length - (buf.length % 2));
  for (let i = 0; i < swapped.length; i += 2) {
    swapped[i] = buf[i + 1];
    swapped[i + 1] = buf[i];
  }
  return swapped.toString('utf16le');
}

function parseId3(buf, version) {
  const out = { title: '', artist: '', year: null };
  let offset = 0;
  while (offset + 10 < buf.length) {
    if (buf[offset] === 0) break;
    const id = buf.toString('latin1', offset, offset + 4);
    if (!/^[A-Z0-9]{4}$/.test(id)) break;
    const size = version >= 4 ? synchsafe(buf, offset + 4) : buf.readUInt32BE(offset + 4);
    offset += 10;
    if (size <= 0 || offset + size > buf.length) break;
    const frame = buf.subarray(offset, offset + size);
    offset += size;
    if (id === 'TIT2') out.title = decodeText(frame);
    else if (id === 'TPE1') out.artist = decodeText(frame);
    else if (id === 'TYER' || id === 'TDRC') out.year = yearOf(decodeText(frame));
  }
  return out;
}

function ilstValue(buf, marker) {
  let from = 0;
  while (from < buf.length) {
    const at = buf.indexOf(marker, from);
    if (at < 0) return '';
    const dataAt = buf.indexOf('data', at);
    if (dataAt > at && dataAt < at + 80 && dataAt >= 4) {
      const size = buf.readUInt32BE(dataAt - 4);
      const start = dataAt + 12;
      const end = Math.min(dataAt - 4 + size, buf.length);
      if (end > start && size < 4000) {
        const text = buf.toString('utf8', start, end).replace(/\0/g, '').trim();
        if (text) return text;
      }
    }
    from = at + marker.length;
  }
  return '';
}

export function readTags(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const stat = fs.fstatSync(fd);
    const head = Buffer.alloc(10);
    if (stat.size >= 10) fs.readSync(fd, head, 0, 10, 0);
    if (head.toString('latin1', 0, 3) === 'ID3') {
      const size = Math.min(synchsafe(head, 6), 256 * 1024);
      const body = Buffer.alloc(size);
      fs.readSync(fd, body, 0, size, 10);
      const tags = parseId3(body, head[3]);
      if (tags.title || tags.artist) return tags;
    }
    if (stat.size >= 128) {
      const tail = Buffer.alloc(128);
      fs.readSync(fd, tail, 0, 128, stat.size - 128);
      if (tail.toString('latin1', 0, 3) === 'TAG') {
        const title = tail.toString('latin1', 3, 33).replace(/\0.*$/s, '').trim();
        const artist = tail.toString('latin1', 33, 63).replace(/\0.*$/s, '').trim();
        const year = yearOf(tail.toString('latin1', 93, 97));
        if (title || artist) return { title, artist, year };
      }
    }
    if (/\.(m4a|mp4|aac)$/i.test(file)) {
      const n = Math.min(stat.size, 512 * 1024);
      const buf = Buffer.alloc(n);
      fs.readSync(fd, buf, 0, n, 0);
      return {
        title: ilstValue(buf, Buffer.from([0xa9, 0x6e, 0x61, 0x6d])),
        artist: ilstValue(buf, Buffer.from([0xa9, 0x41, 0x52, 0x54])),
        year: yearOf(ilstValue(buf, Buffer.from([0xa9, 0x64, 0x61, 0x79]))),
      };
    }
  } catch {
    return { title: '', artist: '', year: null };
  } finally {
    fs.closeSync(fd);
  }
  return { title: '', artist: '', year: null };
}

export function fromFilename(file) {
  let base = path.basename(file, path.extname(file)).replace(/_temp$/i, '').replace(/\s+/g, ' ').trim();
  const year = yearOf(base);
  base = base.replace(/\((19|20)\d{2}\)/g, ' ').replace(/\s+/g, ' ').trim();
  base = base.replace(/^\d{1,3}[\s.\-_]+/, '');
  const parts = base.split(/\s+-\s+/);
  if (parts.length >= 2 && parts[0].trim() && parts.slice(1).join(' - ').trim()) {
    return { artist: parts[0].trim(), title: parts.slice(1).join(' - ').trim(), year };
  }
  const parent = path.basename(path.dirname(file));
  if (parent && !/^(music|songs|audio|mp3|itunes|downloads)$/i.test(parent)) {
    return { artist: parent, title: base, year };
  }
  return { artist: '', title: base, year };
}

function songFromFile(file) {
  try {
    if (fs.statSync(file).size < 50_000) return null;
  } catch {
    return null;
  }
  const named = fromFilename(file);
  let artist = named.artist;
  let title = named.title;
  let year = named.year;
  if (!artist || !title || !year) {
    const tags = readTags(file);
    artist = artist || tags.artist || '';
    title = title || tags.title || '';
    year = year || tags.year || null;
  }
  artist = artist.trim();
  title = title.trim();
  if (!artist || !title || artist.toLowerCase() === 'unknown') return null;
  return { artist, title, year: year || null, filePath: file };
}

export function scanFolder(dir, sample = 50) {
  const resolved = path.resolve(dir);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    throw new Error('That folder does not exist on this computer.');
  }
  if (resolved === path.parse(resolved).root) {
    throw new Error('Pick a music folder, not the whole drive.');
  }
  const keep = sample + 20;
  const chosen = [];
  let seen = 0;
  const consider = (full) => {
    seen += 1;
    if (chosen.length < keep) {
      chosen.push(full);
      return;
    }
    const slot = Math.floor(Math.random() * seen);
    if (slot < keep) chosen[slot] = full;
  };
  const walk = (current, depth) => {
    if (depth > 8) return;
    let entries = [];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) walk(full, depth + 1);
      } else if (AUDIO.test(entry.name)) {
        consider(full);
      }
    }
  };
  walk(resolved, 0);
  const songs = [];
  for (const file of chosen) {
    if (songs.length >= sample) break;
    const song = songFromFile(file);
    if (song) songs.push(song);
  }
  if (!songs.length) {
    throw new Error('No music files with an artist and a title were found there.');
  }
  return { dir: resolved, songs, sampled: seen > songs.length };
}
