import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { creditParts, goodArtistName, normKey, parseCsv, presentArtist } from './text.js';
import { loadSpotifyList } from './sources.js';

function findDataRoot() {
  const marker = path.join('db', '2025', 'hot100.csv');
  let dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  for (let i = 0; i < 6; i++) {
    const tries = [dir, path.join(dir, 'python', 'newmusicquiz')];
    for (const candidate of tries) {
      if (fs.existsSync(path.join(candidate, marker))) return candidate;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
}

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = findDataRoot();

const CURATED = [
  ['2hZhVv7z6cpGcRBEgvlXLz', 'Hitster Summer Party'],
  ['0BRAHVe41SRLfK1EVsmGyH', 'Hitster Bingo'],
  ['3wUKjSzUUyJyy8OXO4AtJ7', 'Hitster Guilty Pleasures'],
  ['1y8GwyganCtgF0XqsCHkaw', 'Hitster'],
  ['0Mpj1KwRmY2pHzmj7mfbdh', 'Hitster Original UK'],
  ['6lEEWbPCGtS3425Z9ub1pn', 'Hitster 100% USA'],
  ['26zIHVncgI9HmHlgYWwnDi', 'Hitster Germany'],
  ['3KoGQhO5DBWhtJqcwDx0iW', 'Hitster Italy'],
  ['0USUpphpG4nAuz9IUudfl9', 'Hitster Schlager'],
  ['2ZtWw2QQVM4ZnuoTgoJWXz', 'Hitster Radio Italia'],
  ['37i9dQZF1DWWMOmoXKqHTD', 'Songs to Sing in the Car'],
  ['37i9dQZF1DXbYM3nMM0oPk', 'Mega Hit Mix'],
  ['37i9dQZF1DX0s5kDXi1oC5', 'Hit Rewind'],
  ['37i9dQZF1DWSV3Tk4GO2fq', 'All Out 50s'],
  ['37i9dQZF1DXaKIA8E7WcJj', 'All Out 60s'],
  ['37i9dQZF1DWTJ7xPn4vNaz', 'All Out 70s'],
  ['37i9dQZF1DX4UtSsGT1Sbe', 'All Out 80s'],
  ['37i9dQZF1DXbTxeAdrVG2l', 'All Out 90s'],
  ['37i9dQZF1DX4o1oenSJRJd', 'All Out 2000s'],
  ['37i9dQZF1DX5Ejj0EkURtP', 'All Out 2010s'],
  ['37i9dQZF1DX2M1RktxUUHG', 'All Out 2020s'],
  ['37i9dQZF1DWXRqgorJj26U', 'Rock Classics'],
  ['37i9dQZF1DX6xOPeSOGone', 'Soft Rock'],
  ['37i9dQZF1DXdOEFt9ZX0dh', 'Classic Rock Drive'],
  ['37i9dQZF1DWXs1L3AC0Xio', 'Rock Ballads'],
  ['37i9dQZF1DWWzBc3TOlaAV', '60s Rock Anthems'],
  ['37i9dQZF1DWWwzidNQX6jx', '70s Rock Anthems'],
  ['37i9dQZF1DX1spT6G94GFC', '80s Rock Anthems'],
  ['37i9dQZF1DX1rVvRgjX59F', '90s Rock Anthems'],
  ['37i9dQZF1DX3oM43CtKnRV', '00s Rock Anthems'],
  ['37i9dQZF1DX3AdAEX3vkB1', '60s Party'],
  ['37i9dQZF1DX1Hya1sRqqxI', '70s Party'],
  ['37i9dQZF1DX6xnkAwJX7tn', '80s Party'],
  ['37i9dQZF1DXdo6A3mWpdWx', '90s Party'],
  ['37i9dQZF1DWYUCqLrWKr4p', '60s Love Songs'],
  ['37i9dQZF1DWY373eEGlSj4', '70s Love Songs'],
  ['37i9dQZF1DXc3KygMa1OE7', '80s Love Songs'],
  ['37i9dQZF1DWXqpDKK4ed9O', '90s Love Songs'],
  ['37i9dQZF1DXd0DyosUBZQ7', '00s Love Songs'],
  ['37i9dQZF1DWVcJK7WY4M52', '90s Pop'],
  ['37i9dQZF1DX4UZCW3u80le', '2000s Pop'],
  ['37i9dQZF1DWTwnEm1IYyoj', 'Soft Pop Hits'],
  ['37i9dQZF1DX3WvGXE8FqYX', 'Women of Pop'],
  ['37i9dQZF1DWVA1Gq4XHa6U', 'Gold School'],
  ['37i9dQZF1DX1lHW2vbQwNN', '2000s Hip-Hop'],
  ['37i9dQZF1DX97h7ftpNSYT', '2010s Hip-Hop'],
  ['37i9dQZF1DWYnwbYQ5HnZU', 'Country Gold'],
  ['37i9dQZF1DWULEW2RfoSCi', '70s Soul Classics'],
  ['37i9dQZF1DWYC7CaxNgoCg', 'Motown'],
  ['37i9dQZF1DXb3m918yXHxA', 'Yacht Rock'],
  ['37i9dQZF1DX4pUKG1kS0Ac', 'Guilty Pleasures'],
  ['37i9dQZF1DX8C9xQcOrE6T', 'Disney Hits'],
].map(([id, name]) => ({ id, name, url: `https://open.spotify.com/playlist/${id}` }));

export async function loadCatalogs() {
  artistCache = null;
  catalogArtists();
  loadPlaylistIndex().catch(() => {});
  resolvePack('1y8GwyganCtgF0XqsCHkaw').catch(() => {});
}

export function listPacks() {
  return CURATED.map((item) => ({
    id: item.id,
    name: item.name,
    blurb: '',
    count: 0,
  }));
}

const spotifyCache = new Map();
let playlistIndex = [];

export async function loadPlaylistIndex() {
  try {
    const res = await fetch('https://raw.githubusercontent.com/mackorone/spotify-playlist-archive/main/playlists/index.md', {
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return;
    const rows = [];
    for (const line of (await res.text()).split(/\n/)) {
      const match = line.match(/\[([^\]]+)\]\(\/playlists\/pretty\/([A-Za-z0-9]+)\.md\)/);
      if (!match) continue;
      rows.push({ id: match[2], name: match[1].replace(/\\/g, '') });
    }
    playlistIndex = rows;
  } catch {
    playlistIndex = [];
  }
}

export function searchPlaylists(query) {
  const text = String(query || '').trim().toLowerCase();
  if (text.length < 2) return [];
  const ranked = [];
  const seen = new Set();
  const add = (id, name, weight) => {
    if (!id || seen.has(id)) return;
    seen.add(id);
    ranked.push({ id, name, weight });
  };
  for (const item of CURATED) {
    const name = item.name.toLowerCase();
    if (name.startsWith(text)) add(item.id, item.name, 0);
    else if (name.includes(text)) add(item.id, item.name, 1);
  }
  for (const item of playlistIndex) {
    const name = item.name.toLowerCase();
    if (name.startsWith(text)) add(item.id, item.name, 2);
    else if (name.includes(text)) add(item.id, item.name, 3);
  }
  ranked.sort((a, b) => a.weight - b.weight || a.name.localeCompare(b.name));
  return ranked.slice(0, 8).map(({ id, name }) => ({ id, name }));
}

export async function resolvePack(id) {
  if (spotifyCache.has(id)) return spotifyCache.get(id);
  const curated = CURATED.find((item) => item.id === id);
  if (!curated && !/^[A-Za-z0-9]{15,}$/.test(id)) return null;
  const loaded = await loadSpotifyList(curated?.url || `https://open.spotify.com/playlist/${id}`);
  const pack = {
    id,
    name: curated?.name || loaded.label.replace(/^Spotify:\s*/, '') || 'Playlist',
    songs: loaded.songs,
  };
  spotifyCache.set(id, pack);
  return pack;
}

const NAME_FILES = [
  'db/2025/hot100.csv',
  'db/2024/UKtop100.csv',
  'db/2025/kworb.csv',
];

function shouting(text) {
  const letters = text.replace(/[^A-Za-z]/g, '');
  return letters.length > 2 && letters === letters.toUpperCase();
}

function rememberArtist(seen, name) {
  const raw = String(name || '').trim();
  if (!raw || /https?:/i.test(raw) || /\.(?:jpe?g|png|gif|webp|svg)\b/i.test(raw)) return;
  for (const part of creditParts(raw)) {
    const text = presentArtist(part);
    const key = normKey(text);
    if (!goodArtistName(text) || !key) continue;
    const current = seen.get(key);
    if (!current || (shouting(current) && !shouting(text))) seen.set(key, text);
  }
}

function artistsInFile(file, seen) {
  const full = path.join(root, file);
  if (!fs.existsSync(full)) return;
  const rows = parseCsv(fs.readFileSync(full, 'utf8'));
  if (!rows.length) return;
  const header = rows[0].map((cell) => cell.replace(/^\uFEFF/, '').trim().toLowerCase());
  const artistI = header.indexOf('artist');
  if (artistI < 0) return;
  for (const row of rows.slice(1)) rememberArtist(seen, row[artistI]);
}

let artistCache = null;

export function catalogArtists() {
  if (artistCache) return artistCache;
  const bundled = path.join(appRoot, 'data', 'artists.json');
  if (fs.existsSync(bundled)) {
    const parsed = JSON.parse(fs.readFileSync(bundled, 'utf8'));
    if (Array.isArray(parsed) && parsed.length) {
      artistCache = parsed;
      return artistCache;
    }
  }
  const seen = new Map();
  for (const file of NAME_FILES) artistsInFile(file, seen);
  artistCache = [...seen.values()];
  return artistCache;
}
