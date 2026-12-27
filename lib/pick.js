import { catalogArtists } from './catalogs.js';
import { artistKey, artistsMatch, creditParts, decadeOf, goodArtistName, loosePieces, normKey, presentArtist } from './text.js';

// A player level with the leader has weight 1. Falling behind raises it gently:
// 12 points behind ≈ 2, 48 behind ≈ 3, 100 behind ≈ 4.
export function bucketWeight(deficit) {
  return 1 + Math.sqrt(Math.max(0, deficit) / 12);
}

function weightedPick(items, weightOf, random) {
  let total = 0;
  const weights = items.map((item) => {
    const weight = Math.max(0, weightOf(item));
    total += weight;
    return weight;
  });
  if (total <= 0) return items[Math.floor(random() * items.length)];
  let roll = random() * total;
  for (let i = 0; i < items.length; i++) {
    roll -= weights[i];
    if (roll <= 0) return items[i];
  }
  return items[items.length - 1];
}

export function chooseSong({ pool, players, blocked, decadeCounts, lastArtist, random = Math.random }) {
  const available = pool.filter((song) => song?.key && !blocked.has(song.key));
  if (!available.length) return null;

  const lead = players.reduce((max, player) => Math.max(max, player.score || 0), 0);
  const weightById = new Map(players.map((player) => [player.id, bucketWeight(lead - (player.score || 0))]));
  const buckets = new Map();
  const lists = new Map();

  for (const song of available) {
    const owners = (song.owners || []).filter((id) => weightById.has(id));
    if (owners.length) {
      owners.sort((a, b) => weightById.get(b) - weightById.get(a) || String(a).localeCompare(String(b)));
      const ownerId = owners[0];
      if (!buckets.has(ownerId)) buckets.set(ownerId, []);
      buckets.get(ownerId).push(song);
      continue;
    }
    const ids = (song.lists || []).filter(Boolean);
    const keys = ids.length ? ids : ['table'];
    for (const id of keys) {
      if (!lists.has(id)) lists.set(id, []);
      lists.get(id).push(song);
    }
  }

  const entries = [];
  for (const [ownerId, songs] of buckets) {
    if (songs.length) entries.push({ ownerId, songs, weight: weightById.get(ownerId) });
  }
  for (const songs of lists.values()) {
    if (songs.length) entries.push({ ownerId: null, songs, weight: 1 });
  }
  if (!entries.length) return null;

  const bucket = weightedPick(entries, (entry) => entry.weight, random);
  const song = weightedPick(bucket.songs, (candidate) => {
    const decadeWeight = 1 / (1 + (decadeCounts[decadeOf(candidate.year)] || 0));
    const sameArtist = lastArtist && normKey(candidate.artist) === lastArtist ? 0.25 : 1;
    return decadeWeight * sameArtist;
  }, random);
  return { song, ownerId: bucket.ownerId };
}

function shuffle(list, random) {
  const copy = list.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function optionLabel(name) {
  const parts = creditParts(name);
  return presentArtist(parts[0] || name);
}

function namePieces(name) {
  return [...new Set(loosePieces(name).map(artistKey).filter(Boolean))];
}

// "Queen" and "Queen Latifah" share a longer string. "John Mayer" and "John Legend" do not.
export function namesTooClose(a, b) {
  const left = namePieces(a);
  const right = namePieces(b);
  if (!left.length || !right.length) return false;
  for (const one of left) {
    for (const other of right) {
      if (one === other) return true;
      const short = one.length <= other.length ? one : other;
      const long = one.length <= other.length ? other : one;
      if (short.replace(/ /g, '').length < 4) continue;
      if (` ${long} `.includes(` ${short} `)) return true;
    }
  }
  return false;
}

export function artistOptions(song, pool, random = Math.random, total = 40, extraNames = null) {
  const wanted = Math.max(1, Math.floor(Number(total) || 40));
  const decoys = Math.max(0, wanted - 1);
  const correct = optionLabel(song.artist) || String(song.artist || '').trim();
  const names = [];
  const seen = new Set();
  const add = (raw) => {
    const label = optionLabel(raw) || String(raw || '').trim();
    if (!goodArtistName(label) || namesTooClose(label, song.artist) || namesTooClose(label, correct)) return false;
    const key = artistKey(label);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    names.push(label);
    return true;
  };
  for (const candidate of pool || []) add(candidate.artist || candidate);
  const extras = extraNames || catalogArtists();
  const sample = Math.min(extras.length, Math.max(decoys * 40, 80));
  const used = new Set();
  let guard = 0;
  while (names.length < sample && used.size < extras.length && guard < sample * 8) {
    guard += 1;
    const index = Math.floor(random() * extras.length);
    if (used.has(index)) continue;
    used.add(index);
    add(extras[index]);
  }

  const picked = [];
  for (const label of shuffle(names, random)) {
    if (picked.length >= decoys) break;
    if (picked.some((chosen) => namesTooClose(chosen, label))) continue;
    picked.push(label);
  }
  return shuffle([correct, ...picked], random);
}

export function scoreRound(players, correct, roundSec = 30) {
  const cap = (value) => Math.min(roundSec, Math.max(0, Math.ceil(Number(value) || 0)));
  const rows = players.map((player) => {
    const answer = player.answer;
    const artistT = answer?.artist ? cap(answer.artistSecondsLeft ?? answer.secondsLeft) : null;
    const yearT = answer?.year != null ? cap(answer.yearSecondsLeft ?? answer.secondsLeft) : null;
    const present = [artistT, yearT].filter((value) => value != null);
    return {
      id: player.id,
      name: player.name,
      artist: answer?.artist || null,
      year: Number.isInteger(answer?.year) ? answer.year : null,
      t: present.length ? Math.min(...present) : 0,
      artistT,
      yearT,
    };
  });

  const artistHits = rows.filter((row) => artistsMatch(row.artist, correct.artist));
  let minDiff = null;
  let exactYears = 0;
  if (correct.year != null) {
    for (const row of rows) {
      if (row.year == null) continue;
      const diff = Math.abs(row.year - correct.year);
      if (diff === 0) exactYears += 1;
      if (minDiff == null || diff < minDiff) minDiff = diff;
    }
  }

  for (const row of rows) {
    const artistPace = row.artistT == null ? 0 : 30 + row.artistT;
    const yearPace = row.yearT == null ? 0 : 30 + row.yearT;
    let artistPoints = 0;
    let yearPoints = 0;
    row.soloArtist = false;
    row.soloYear = false;
    if (artistsMatch(row.artist, correct.artist)) {
      row.soloArtist = artistHits.length === 1;
      artistPoints = row.soloArtist ? artistPace * 2 : artistPace;
    }
    if (row.year != null && correct.year != null && minDiff != null) {
      const diff = Math.abs(row.year - correct.year);
      row.yearDiff = diff;
      if (diff === minDiff) {
        row.soloYear = diff === 0 && exactYears === 1;
        yearPoints = row.soloYear ? yearPace * 2 : yearPace;
      }
    } else {
      row.yearDiff = null;
    }
    row.artistPoints = artistPoints;
    row.yearPoints = yearPoints;
    row.gained = artistPoints + yearPoints;
  }
  return rows;
}
