import crypto from 'crypto';

export function normKey(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’`´]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function artistKey(name) {
  return normKey(name).replace(/^the\s+/, '');
}

const SMALL_WORD = /^(a|an|and|at|da|de|del|di|du|la|le|of|the|van|von|vs|y)$/i;

function titleWord(word) {
  const lower = word.toLowerCase();
  let out = '';
  let cap = true;
  for (const ch of lower) {
    if (/[a-z]/.test(ch)) {
      out += cap ? ch.toUpperCase() : ch;
      cap = false;
    } else {
      out += ch;
      if (ch === "'") cap = true;
    }
  }
  out = out.replace(/^Mc([a-z])/, (_, ch) => `Mc${ch.toUpperCase()}`);
  return out.replace(/([A-Za-z]{2,})'S\b/g, (_, stem) => `${stem}'s`);
}

function keepShout(word) {
  const letters = word.replace(/[^A-Za-z]/g, '');
  if (!letters) return false;
  if (word.includes('/')) return true;
  if ((/[$]/.test(word) || /\d/.test(word)) && letters.length <= 5) return true;
  if (/^(?:[A-Za-z]\.){2,}[A-Za-z]?\.?$/.test(word)) return true;
  return letters.length <= 2 && !/[AEIOU]/i.test(letters);
}

// Chart files store "NAT 'KING' COLE" and "alex_g_offline". The buttons show a name.
export function presentArtist(name) {
  const original = String(name || '').trim();
  const hadUnderscore = original.includes('_');
  let text = original.replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
  text = text.replace(/^[\s_]+|[\s_]+$/g, '');
  if (!text) return original;
  const letters = text.replace(/[^A-Za-z]/g, '');
  const shouting = letters.length > 2 && letters === letters.toUpperCase();
  if (!shouting && !hadUnderscore) return text;
  return text.split(' ').map((word, index) => {
    const bare = word.replace(/[^A-Za-z]/g, '');
    if (!bare) return word;
    if (shouting && keepShout(word)) return word.toUpperCase();
    if (index > 0 && SMALL_WORD.test(bare)) return word.toLowerCase();
    return titleWord(word);
  }).join(' ');
}

const GROUP_WORD = /^(his|her|the|a|an|les|los|las|el|la|their|its)\b/i;

function splitSlashes(part) {
  if (!part.includes('/')) return [part];
  const bits = part.split('/').map((bit) => bit.trim()).filter(Boolean);
  if (bits.length < 2) return [part];
  if (bits.length === 2 && bits.every((bit) => bit.replace(/[^A-Za-z]/g, '').length <= 2)) return [part];
  return bits;
}

function splitJoiners(part) {
  const slashed = splitSlashes(part).flatMap((bit) => {
    if (bit.includes(',')) return [bit];
    const joined = bit.split(/\s+(?:&|and)\s+/i).map((item) => item.trim()).filter(Boolean);
    if (joined.length < 2 || joined.some((item) => GROUP_WORD.test(item))) return [bit];
    return joined;
  });
  return slashed.flatMap((bit) => {
    const crossed = bit.split(/\s+x\s+/i).map((item) => item.trim()).filter(Boolean);
    return crossed.length > 1 ? crossed : [bit];
  });
}

// One credit split into the people on it. "Earth, Wind & Fire" and
// "Florence and the Machine" stay whole. "A feat. B" and "A & B" do not.
export function creditParts(name) {
  const raw = String(name || '').trim();
  if (!raw) return [];
  let text = raw.replace(/\s*[([]\s*((?:featuring:?|feat\.?|ft\.?|with|vs\.?))\s+([^)\]]+)[)\]]/gi, ' $1 $2 ');
  text = text.replace(/\s+/g, ' ').trim();
  const featured = text.split(/\s*(?:\||\+)\s*|\s+(?:featuring:?|feat\.?|ft\.?|with|vs\.?)\s+/i)
    .map((part) => part.replace(/^(?:featuring:?|feat\.?|ft\.?)\s+/i, '').trim())
    .filter(Boolean);
  const parts = (featured.length ? featured : [raw]).flatMap(splitJoiners);
  return parts.length ? parts : [raw];
}

export function loosePieces(name) {
  const keys = [];
  for (const part of creditParts(name)) {
    keys.push(part);
    if (part.includes(',')) continue;
    for (const bit of part.split(/\s+(?:&|and)\s+/i)) {
      const text = bit.trim();
      if (text) keys.push(text);
    }
  }
  return keys;
}

export function goodArtistName(value) {
  const name = String(value || '').trim();
  if (name.length < 2 || name.length > 48) return false;
  if (/https?:|www\.|\.(?:jpe?g|png|gif|webp|svg|mp3|m4a)\b/i.test(name)) return false;
  if (/^\d+$/.test(name)) return false;
  const hyphens = (name.match(/-/g) || []).length;
  if (!name.includes(' ') && hyphens >= 2 && /\d/.test(name)) return false;
  if (!name.includes(' ') && hyphens >= 3) return false;
  return true;
}

export function artistsMatch(guess, correct) {
  if (!guess || !correct) return false;
  const guessKeys = loosePieces(guess).map(artistKey).filter(Boolean);
  const correctKeys = loosePieces(correct).map(artistKey).filter(Boolean);
  if (guessKeys.some((key) => correctKeys.includes(key))) return true;
  const host = artistKey(correct);
  const piece = artistKey(guess);
  if (!host || !piece || host === piece) return false;
  const shorter = host.length >= piece.length ? piece : host;
  const longer = host.length >= piece.length ? host : piece;
  if (shorter.replace(/ /g, '').length < 8) return false;
  return ` ${longer} `.includes(` ${shorter} `);
}

// A later recording of a song people already know. The release year is often
// the new one, so the guess for the original can look completely wrong.
export function yearCaution(title) {
  const text = String(title || '');
  if (/\bre-?mix(?:ed|es)?\b|\brmx\b/i.test(text)) return 'remix';
  if (/\bre-?masters?\b|\bre-?mastered\b/i.test(text)) return 'remaster';
  if (/\bre-?issues?\b|\bre-?issued\b|\bre-?releases?\b|\bre-?released\b/i.test(text)) return 'reissue';
  if (/\bre-?record(?:ed|ing|ings)?\b/i.test(text)) return 're-recording';
  if (/\b(?:deluxe|expanded|anniversary)\b[^.]{0,24}\b(?:edition|version)\b/i.test(text)) return 'reissue';
  if (/\b(?:edition|version)\b[^.]{0,24}\b(?:deluxe|expanded|anniversary)\b/i.test(text)) return 'reissue';
  return '';
}

export function yearOf(value) {
  const match = String(value ?? '').match(/\b(19|20)\d{2}\b/);
  if (!match) return null;
  const year = parseInt(match[0], 10);
  if (year < 1940 || year > 2030) return null;
  return year;
}

export function decadeOf(year) {
  if (!year) return '?';
  return `${Math.floor(year / 10) * 10}s`;
}

export function rid(length = 8) {
  return crypto.randomBytes(Math.ceil(length / 2)).toString('hex').slice(0, length);
}

export function sha1(value) {
  return crypto.createHash('sha1').update(value).digest('hex');
}

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else if (ch !== '\r') {
      cell += ch;
    }
  }
  if (cell.length || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim()));
}

export function parseTrackLine(line) {
  let text = line.trim();
  if (!text || text.startsWith('#')) return null;
  let year = null;
  const wrapped = text.match(/\((19|20)\d{2}\)\s*$/);
  if (wrapped) {
    year = parseInt(wrapped[0].slice(1, -1), 10);
    text = text.slice(0, wrapped.index).trim();
  }
  let artist = '';
  let title = '';
  const dash = text.indexOf(' - ');
  if (dash > 0) {
    artist = text.slice(0, dash).trim();
    title = text.slice(dash + 3).trim();
  } else {
    const by = text.match(/^(.*)\s+by\s+(.*)$/i);
    if (by) {
      title = by[1].trim();
      artist = by[2].trim();
    }
  }
  if (!artist || !title) return null;
  return { artist, title, year };
}

export function dedupeSongs(songs) {
  const seen = new Set();
  const out = [];
  for (const song of songs) {
    const title = (song.title || '').trim();
    const artist = (song.artist || '').trim();
    if (!title || !artist) continue;
    if (/karaoke|tribute to/i.test(title)) continue;
    const key = `${normKey(artist)}|${normKey(title)}`;
    if (!key || key === '|' || seen.has(key)) continue;
    seen.add(key);
    out.push({
      key,
      title,
      artist,
      year: song.year || null,
      previewUrl: song.previewUrl || null,
      filePath: song.filePath || null,
    });
  }
  return out;
}
