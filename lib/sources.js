import fs from 'fs';
import path from 'path';
import { dedupeSongs, parseTrackLine, yearOf } from './text.js';
import { scanFolder } from './tags.js';

const BROWSER = {
  accept: 'text/html,application/json',
  'accept-language': 'en',
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
};

function cleanArtist(value) {
  return String(value || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
}

const OWN_LIMIT = 50;

function sampleSongs(songs, limit = OWN_LIMIT) {
  const list = songs.slice();
  if (list.length <= limit) return { songs: list, sampled: false };
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return { songs: list.slice(0, limit), sampled: true };
}

export function pickSome(songs, limit = OWN_LIMIT) {
  return sampleSongs(songs, limit);
}

function sampleNote(sampled) {
  return sampled ? `Using ${OWN_LIMIT} songs, picked at random.` : '';
}

async function loadSpotify(url) {
  const id = (String(url).match(/playlist[/:]([A-Za-z0-9]+)/) || [])[1];
  if (!id) throw new Error('Paste a Spotify playlist link, not an album or a single track.');
  let html = '';
  let status = 0;
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(`https://open.spotify.com/embed/playlist/${id}`, {
      signal: AbortSignal.timeout(10000),
      headers: BROWSER,
      redirect: 'follow',
    });
    status = res.status;
    if (res.ok) {
      html = await res.text();
      break;
    }
    if (status === 404) throw new Error('That Spotify playlist was not found.');
    await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
  }
  if (!html) throw new Error('Spotify did not respond. Try the link again in a moment.');
  const packed = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
  if (!packed) throw new Error('Spotify did not share that playlist. Make it public.');
  let data;
  try {
    data = JSON.parse(packed[1]);
  } catch {
    throw new Error('Spotify sent a page I could not read. Try the link again.');
  }
  const entity = data?.props?.pageProps?.state?.data?.entity;
  const tracks = entity?.trackList || [];
  const songs = [];
  for (const track of tracks) {
    const title = cleanArtist(track?.title);
    const artist = cleanArtist(track?.subtitle);
    if (!title || !artist || track.isPlayable === false) continue;
    songs.push({
      title,
      artist,
      year: yearOf(track.releaseDate),
      previewUrl: track.audioPreview?.url || null,
    });
  }
  const unique = dedupeSongs(songs);
  if (!unique.length) {
    throw new Error('That playlist is empty or private. In Spotify, make it public.');
  }
  const picked = sampleSongs(unique);
  const name = cleanArtist(entity?.title || entity?.name) || 'playlist';
  return { kind: 'playlist', label: `Spotify: ${name}`, songs: picked.songs, note: sampleNote(picked.sampled) };
}

export async function loadSpotifyList(url) {
  return loadSpotify(url);
}

async function loadDeezer(url) {
  const id = (String(url).match(/deezer\.com\/(?:[a-z]{2}\/)?playlist\/(\d+)/i) || [])[1];
  if (!id) throw new Error('Paste a Deezer playlist link.');
  let next = `https://api.deezer.com/playlist/${id}`;
  let label = 'Deezer playlist';
  const songs = [];
  let first = true;
  while (next && songs.length < OWN_LIMIT) {
    const res = await fetch(next, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error('Deezer would not open that playlist.');
    const data = await res.json();
    if (data.error) throw new Error('Deezer would not open that playlist. Check that it is public.');
    if (first) {
      label = data.title ? `Deezer: ${data.title}` : label;
      first = false;
    }
    const page = data.tracks || data;
    for (const track of page.data || []) {
      if (!track?.title || !track.artist?.name) continue;
      songs.push({
        title: track.title,
        artist: track.artist.name,
        year: yearOf(track.release_date || track.album?.release_date),
        previewUrl: track.preview || null,
      });
    }
    next = page.next || null;
  }
  const unique = dedupeSongs(songs);
  if (!unique.length) throw new Error('That playlist has no songs I can read.');
  const picked = sampleSongs(unique);
  return { kind: 'playlist', label, songs: picked.songs, note: sampleNote(picked.sampled) };
}

function loadText(text) {
  const songs = String(text || '').split(/\r?\n/).map(parseTrackLine).filter(Boolean);
  const unique = dedupeSongs(songs);
  if (!unique.length) {
    throw new Error('Use one song per line, like “Adele - Rolling in the Deep”.');
  }
  return { kind: 'text', label: 'Pasted songs', songs: unique, note: '' };
}

export async function loadInput(input) {
  const text = String(input || '').trim();
  if (!text) throw new Error('Paste a Spotify playlist link.');
  if (/spotify\.com|spotify:playlist/i.test(text)) return loadSpotify(text);
  throw new Error('Paste a Spotify playlist link.');
}

export function loadSongList(songs, label, { files = false } = {}) {
  const clean = [];
  const incoming = (Array.isArray(songs) ? songs : []).slice(0, 500);
  for (const song of incoming) {
    const item = {
      title: String(song?.title || '').slice(0, 200),
      artist: String(song?.artist || '').slice(0, 200),
      year: yearOf(song?.year),
    };
    if (files) {
      const local = localAudio(song?.path);
      if (local) item.filePath = local;
    }
    clean.push(item);
  }
  const unique = dedupeSongs(clean);
  if (!unique.length) {
    throw new Error('No music with an artist and a title was in that folder. Name files like “Adele - Rolling in the Deep.mp3”, or use files that already have titles.');
  }
  const picked = sampleSongs(unique);
  const raw = String(label || 'Folder').replace(/[\\/]/g, ' ').trim().slice(0, 80) || 'Folder';
  const titled = /^playlist:/i.test(raw) ? raw : `Folder: ${raw}`;
  const local = picked.songs.filter((song) => song.filePath).length;
  const where = local === picked.songs.length
    ? ''
    : local
      ? 'Some songs play from this computer. The others use a short preview.'
      : 'A short preview plays for each one.';
  return {
    kind: 'folder',
    label: titled,
    songs: picked.songs,
    note: [picked.sampled ? sampleNote(true) : '', where].filter(Boolean).join(' '),
  };
}

const AUDIO_EXT = /\.(mp3|m4a|aac|mp4|flac|ogg|opus|wav|webm)$/i;

function localAudio(file) {
  const full = String(file || '');
  if (!path.isAbsolute(full) || !AUDIO_EXT.test(full.split('?')[0])) return '';
  try {
    const stat = fs.statSync(full);
    if (!stat.isFile() || stat.size < 1000) return '';
    return full;
  } catch {
    return '';
  }
}

export function loadFolder(dir) {
  const scanned = scanFolder(dir);
  const songs = dedupeSongs(scanned.songs);
  const label = `Folder: ${scanned.dir.split(/[\\/]/).filter(Boolean).pop()}`;
  return {
    kind: 'folder',
    label,
    songs,
    note: scanned.sampled ? `Using ${songs.length} songs, picked at random.` : '',
  };
}
