import fs from 'fs';
import os from 'os';
import path from 'path';
import { normKey, sha1, yearOf } from './text.js';

function defaultCacheBase() {
  if (process.platform === 'win32') return process.env.LOCALAPPDATA || os.tmpdir();
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Caches');
  return process.env.XDG_CACHE_HOME || (os.homedir() ? path.join(os.homedir(), '.cache') : os.tmpdir());
}

const cacheDir = path.join(defaultCacheBase(), 'track-attack', 'previews');
const files = new Map();

export function previewCacheDir() {
  return cacheDir;
}

function similarity(a, b) {
  const left = normKey(a);
  const right = normKey(b);
  if (!left || !right) return 0;
  if (left === right) return 1;
  if (left.includes(right) || right.includes(left)) return 0.86;
  const lt = new Set(left.split(' ').filter(Boolean));
  const rt = new Set(right.split(' ').filter(Boolean));
  let shared = 0;
  for (const word of lt) if (rt.has(word)) shared++;
  return shared / Math.max(lt.size, rt.size);
}

function hitScore(artist, title, hitArtist, hitTitle) {
  const titleScore = similarity(title, hitTitle);
  const artistScore = similarity(artist, hitArtist);
  let score = artistScore * 0.45 + titleScore * 0.55;
  if (/\b(karaoke|tribute|cover version|instrumental)\b/i.test(hitTitle) && !/karaoke|remix/i.test(title)) {
    score *= 0.35;
  }
  return { score, titleScore, artistScore };
}

async function getJson(url) {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(8000),
    headers: { 'user-agent': 'TrackAttack/1.0', accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`lookup failed (${res.status})`);
  return res.json();
}

async function searchItunes(artist, title) {
  const url = `https://itunes.apple.com/search?term=${encodeURIComponent(`${artist} ${title}`)}&entity=song&limit=8`;
  const data = await getJson(url);
  const hits = [];
  for (const result of data.results || []) {
    const scored = hitScore(artist, title, result.artistName, result.trackName);
    if (scored.score < 0.62 || scored.titleScore < 0.45) continue;
    hits.push({
      score: scored.score,
      previewUrl: result.previewUrl || null,
      year: yearOf(result.releaseDate),
      via: 'itunes',
    });
  }
  hits.sort((a, b) => b.score - a.score);
  if (!hits.length) return null;
  const withPreview = hits.find((hit) => hit.previewUrl);
  return {
    previewUrl: withPreview?.previewUrl || null,
    year: (withPreview?.year) || hits.find((hit) => hit.year)?.year || null,
    via: 'itunes',
  };
}

async function searchDeezer(artist, title) {
  const queries = [
    `artist:"${artist.replace(/"/g, '')}" track:"${title.replace(/"/g, '')}"`,
    `${artist} ${title}`,
  ];
  for (const query of queries) {
    const data = await getJson(`https://api.deezer.com/search?q=${encodeURIComponent(query)}&limit=6`);
    const hits = [];
    for (const result of data.data || []) {
      const scored = hitScore(artist, title, result.artist?.name, result.title);
      if (scored.score < 0.62 || scored.titleScore < 0.45) continue;
      hits.push({
        score: scored.score,
        previewUrl: result.preview || null,
        year: yearOf(result.album?.release_date || result.release_date),
      });
    }
    hits.sort((a, b) => b.score - a.score);
    const best = hits.find((hit) => hit.previewUrl) || hits[0];
    if (best) return { previewUrl: best.previewUrl, year: best.year, via: 'deezer' };
  }
  return null;
}

async function lookupOnce(artist, title) {
  let itunes = null;
  try {
    itunes = await searchItunes(artist, title);
  } catch {
    itunes = null;
  }
  if (itunes?.previewUrl) return itunes;
  try {
    const deezer = await searchDeezer(artist, title);
    if (deezer?.previewUrl) {
      return { ...deezer, year: deezer.year || itunes?.year || null };
    }
  } catch {
    // The chart lists still work when a lookup is down.
  }
  if (itunes?.year) return itunes;
  return null;
}

export async function lookupSong(artist, title) {
  const hit = await lookupOnce(artist, title);
  if (hit?.previewUrl && hit.year) return hit;
  const first = String(artist || '').split(',')[0].trim();
  if (first && first !== artist && first.length > 2) {
    const again = await lookupOnce(first, title);
    if (again?.previewUrl) return { ...again, year: again.year || hit?.year || null };
    if (again?.year && !hit?.year) return { ...(hit || {}), ...again, previewUrl: hit?.previewUrl || again.previewUrl || null };
  }
  return hit;
}

function sniff(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(16);
    const n = fs.readSync(fd, buf, 0, 16, 0);
    if (n >= 8 && buf.toString('latin1', 4, 8) === 'ftyp') return 'm4a';
    if (n >= 3 && buf.toString('latin1', 0, 3) === 'ID3') return 'mp3';
    if (n >= 2 && buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) return 'mp3';
    if (n >= 4 && buf.toString('latin1', 0, 4) === 'OggS') return 'ogg';
    if (n >= 4 && buf.toString('latin1', 0, 4) === 'fLaC') return 'flac';
    return null;
  } finally {
    fs.closeSync(fd);
  }
}

function extFromUrl(url) {
  if (/\.mp3(\?|$)/i.test(url)) return 'mp3';
  if (/\.ogg(\?|$)/i.test(url)) return 'ogg';
  return 'm4a';
}

async function download(url, dest) {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(12000),
    redirect: 'follow',
    headers: { 'user-agent': 'TrackAttack/1.0' },
  });
  if (!res.ok) throw new Error(`preview download failed (${res.status})`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 8000) throw new Error('preview was empty');
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.part`;
  fs.writeFileSync(tmp, buf);
  fs.renameSync(tmp, dest);
}

function cachePath(hash, ext) {
  return path.join(cacheDir, `${hash}.${ext}`);
}

async function cacheRemote(song, url) {
  const hash = sha1(`${normKey(song.artist)}|${normKey(song.title)}`).slice(0, 20);
  let ext = extFromUrl(url);
  let dest = cachePath(hash, ext);
  const ready = fs.existsSync(dest) && fs.statSync(dest).size > 8000 && sniff(dest);
  if (!ready) {
    await download(url, dest);
    const actual = sniff(dest);
    if (!actual) {
      fs.rmSync(dest, { force: true });
      throw new Error('preview was not audio');
    }
    if (actual !== ext) {
      const renamed = cachePath(hash, actual);
      fs.renameSync(dest, renamed);
      ext = actual;
      dest = renamed;
    }
  }
  return { type: 'cache', hash, ext, seek: false };
}

export function registerFile(filePath) {
  const hash = sha1(path.resolve(filePath)).slice(0, 20);
  files.set(hash, path.resolve(filePath));
  return hash;
}

export function localFile(hash) {
  return files.get(hash) || null;
}

export function cachedFile(hash, ext) {
  const safeExt = ['mp3', 'm4a', 'ogg', 'flac'].includes(ext) ? ext : '';
  if (!safeExt) return null;
  const dest = cachePath(hash, safeExt);
  if (!/^[\da-f]{16,40}$/.test(hash)) return null;
  return fs.existsSync(dest) ? dest : null;
}

export function contentType(file) {
  const ext = path.extname(file).toLowerCase();
  if (ext === '.mp3') return 'audio/mpeg';
  if (ext === '.ogg' || ext === '.opus') return 'audio/ogg';
  if (ext === '.flac') return 'audio/flac';
  if (ext === '.wav') return 'audio/wav';
  if (ext === '.webm') return 'audio/webm';
  return 'audio/mp4';
}

export async function resolvePlayback(song) {
  if (!song.year || (!song.filePath && !song.previewUrl)) {
    try {
      const hit = await lookupSong(song.artist, song.title);
      if (hit?.year && !song.year) song.year = hit.year;
      if (hit?.previewUrl && !song.previewUrl) song.previewUrl = hit.previewUrl;
    } catch {
      // A folder track can still be an artist-only question.
    }
  }

  if (song.filePath) {
    return { type: 'file', hash: registerFile(song.filePath), ext: null, seek: true, via: 'folder' };
  }

  if (song.previewUrl) {
    try {
      const cached = await cacheRemote(song, song.previewUrl);
      return { ...cached, via: 'preview' };
    } catch {
      song.previewUrl = null;
      try {
        const hit = await lookupSong(song.artist, song.title);
        if (hit?.year && !song.year) song.year = hit.year;
        if (hit?.previewUrl) {
          const cached = await cacheRemote(song, hit.previewUrl);
          return { ...cached, via: hit.via || 'preview' };
        }
      } catch {
        // Fall through to the error below.
      }
    }
  }

  throw new Error('no preview');
}
