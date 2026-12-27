import { artistOptions, chooseSong, scoreRound } from './pick.js';
import { resolvePlayback } from './previews.js';
import { catalogArtists, listPacks, resolvePack } from './catalogs.js';
import { loadFolder, loadInput, loadSongList, pickSome } from './sources.js';
import { artistsMatch, creditParts, loosePieces, artistKey, normKey, goodArtistName, presentArtist, rid, yearCaution } from './text.js';

const CODES = [
  'MINT', 'LARK', 'ECHO', 'NOVA', 'JADE', 'RUBY', 'DUNE', 'KIWI', 'PLUM', 'ORCA',
  'FERN', 'MOON', 'REEF', 'PINE', 'HAZE', 'VIBE', 'GLOW', 'JAZZ', 'ROCK', 'FOLK',
  'BEAT', 'BASS', 'RIFF', 'SOLO', 'SOUL', 'PUNK', 'FUNK', 'BLUE', 'GOLD', 'NEON',
  'WAVE', 'STAR', 'BOLT', 'MUSE', 'ARIA', 'DUET', 'NOTE', 'TUNE', 'DISCO', 'HOUSE',
  'SWING', 'SAMBA', 'TANGO', 'OPERA', 'CHOIR', 'PIANO', 'LYRIC', 'TEMPO', 'VERSE', 'CHORUS',
];

const ROUND_MS = 30_000;
const ROUND_SEC = 30;
const SETTLE_MS = 5_000;
const AVATARS = ['🦊', '🐻', '🐼', '🦁', '🐯', '🐸', '🦄', '🐧', '🦉', '🐙', '🎸', '🎤', '🎧', '🌟', '🔥', '👑'];
const WINS = [
  { type: 'time', value: 3, name: 'Blitz' },
  { type: 'time', value: 5, name: 'Short' },
  { type: 'time', value: 10, name: 'Compact' },
  { type: 'time', value: 20, name: 'Medium' },
  { type: 'time', value: 60, name: 'Long' },
];
const ARTIST_OPTION_COUNTS = [4, 8, 12, 16, 20, 30, 40, 50];
const DEFAULT_ARTIST_OPTIONS = 12;
const DEFAULT_PACK_ID = '1y8GwyganCtgF0XqsCHkaw';

const games = new Map();
const byToken = new Map();
let listener = () => {};
let origins = () => [];

export function onChange(fn) {
  listener = fn;
}

export function setOrigins(fn) {
  origins = fn;
}

export function activeCodes() {
  return [...games.keys()];
}

function emit(game) {
  listener(game);
}

function cleanName(value) {
  const name = String(value || '').replace(/\s+/g, ' ').trim().slice(0, 24);
  if (!name) throw new Error('Enter a name.');
  return name;
}

function freshCode() {
  const free = CODES.filter((code) => !games.has(code));
  const pool = free.length ? free : CODES;
  const code = pool[Math.floor(Math.random() * pool.length)];
  if (!games.has(code)) return code;
  return `${code}${Math.floor(Math.random() * 9) + 2}`;
}

function blankGame(code, hostToken) {
  return {
    code,
    hostToken,
    hostPlayerId: null,
    phase: 'lobby',
    status: '',
    win: { type: 'time', value: 5, name: 'Short' },
    typeArtists: false,
    artistOptionCount: DEFAULT_ARTIST_OPTIONS,
    musicStyle: 'together',
    tableSources: [],
    sharedPacks: [],
    defaultPackTouched: false,
    defaultPackPromise: null,
    players: [],
    sessions: [{ token: hostToken, role: 'host', playerId: null }],
    pool: [],
    used: new Set(),
    bad: new Set(),
    decadeCounts: {},
    round: 0,
    current: null,
    results: null,
    winners: null,
    lastArtist: '',
    next: null,
    nextKey: null,
    prefetching: false,
    busy: false,
    controllerId: null,
    roundTimer: null,
    readyTimer: null,
    dummyTimers: [],
    createdAt: Date.now(),
  };
}

const TEST_CAST = [
  { name: 'Maya', avatar: '🦊', artistHit: 0.55, yearSlack: 7, delayMs: 12000 },
  { name: 'Leo', avatar: '🦁', artistHit: 0.6, yearSlack: 5, delayMs: 10000 },
  { name: 'Sam', avatar: '🐧', artistHit: 0.3, yearSlack: 12, delayMs: 15000 },
];

function faceFor(avatar, index) {
  return AVATARS.includes(avatar) ? avatar : AVATARS[(index || 0) % AVATARS.length];
}

function freeAvatar(game, requested) {
  const taken = new Set(game.players.map((player) => player.avatar));
  const wanted = faceFor(requested, 0);
  if (!taken.has(wanted)) return wanted;
  return AVATARS.find((face) => !taken.has(face)) || wanted;
}

function sessionGame(token) {
  const session = byToken.get(token);
  if (!session) return null;
  const game = games.get(session.code);
  if (!game) return null;
  return { game, session };
}

function requireGame(token) {
  const found = sessionGame(token);
  if (!found) throw new Error('That game is no longer open. Start again from the home screen.');
  return found;
}

function requireHost(token) {
  const found = requireGame(token);
  if (found.session.role !== 'host') throw new Error('Only the host can do that.');
  return found.game;
}

function assertRunner(token, claim = false) {
  const { game, session } = requireGame(token);
  if (session.role !== 'player') throw new Error('Use a phone for that.');
  const player = game.players.find((item) => item.id === session.playerId);
  if (!player) throw new Error('Join from a phone first.');
  if (game.controllerId && game.controllerId !== player.id) {
    const runner = game.players.find((item) => item.id === game.controllerId);
    throw new Error(`${runner ? runner.name : 'The phone that started'} runs the game.`);
  }
  if (claim) game.controllerId = player.id;
  return game;
}

function removePlayer(game, playerId) {
  const player = game.players.find((item) => item.id === playerId);
  if (!player) return;
  game.players = game.players.filter((item) => item.id !== playerId);
  if (game.controllerId === playerId) game.controllerId = null;
  if (game.hostPlayerId === playerId) game.hostPlayerId = null;
  game.sessions = game.sessions.filter((session) => {
    if (session.playerId !== playerId) return true;
    byToken.delete(session.token);
    return false;
  });
  rebuild(game);
  emit(game);
}

function playerFromToken(game, token) {
  const session = game.sessions.find((item) => item.token === token);
  if (!session) return null;
  if (session.role === 'host') return game.players.find((player) => player.id === game.hostPlayerId) || null;
  return game.players.find((player) => player.id === session.playerId) || null;
}

function rebuild(game) {
  const map = new Map();
  const add = (song, ownerId, listId) => {
    if (!song?.key) return;
    let item = map.get(song.key);
    if (!item) {
      item = {
        key: song.key,
        title: song.title,
        artist: song.artist,
        year: song.year || null,
        owners: [],
        lists: [],
        libraries: [],
        previewUrl: song.previewUrl || null,
        filePath: song.filePath || null,
      };
      map.set(song.key, item);
    }
    if (ownerId && !item.owners.includes(ownerId)) item.owners.push(ownerId);
    if (listId && !item.lists.includes(listId)) item.lists.push(listId);
    if (!item.year && song.year) item.year = song.year;
    if (!item.previewUrl && song.previewUrl) item.previewUrl = song.previewUrl;
    if (!item.filePath && song.filePath) item.filePath = song.filePath;
  };

  for (const player of game.players) {
    for (const source of player.sources) {
      for (const song of source.songs || []) add(song, player.id, source.id);
    }
  }
  for (const source of game.tableSources || []) {
    for (const song of source.songs || []) add(song, null, source.id);
  }
  game.pool = [...map.values()];
  for (const player of game.players) {
    player.owned = game.pool.filter((song) => song.owners.includes(player.id)).length;
  }
}

function blocked(game) {
  const keys = new Set(game.used);
  for (const key of game.bad) keys.add(key);
  if (game.nextKey) keys.add(game.nextKey);
  if (game.current?.key) keys.add(game.current.key);
  return keys;
}

function nameKeys(name) {
  const keys = new Set();
  for (const part of [...creditParts(name), ...loosePieces(name)]) {
    const key = artistKey(part);
    if (key) keys.add(key);
  }
  return keys;
}

// Names for the TV during typed answers. None of them is the band that is playing.
function decoyNames(artist, count = 18) {
  const pool = catalogArtists();
  const blocked = nameKeys(artist);
  const picked = [];
  const seen = new Set(blocked);
  let guard = 0;
  while (picked.length < count && pool.length && guard < 500) {
    guard += 1;
    const name = pool[Math.floor(Math.random() * pool.length)];
    const keys = nameKeys(name);
    if (!keys.size || [...keys].some((key) => seen.has(key))) continue;
    for (const key of keys) seen.add(key);
    const label = presentArtist(creditParts(name)[0] || name);
    if (goodArtistName(label)) picked.push(label);
  }
  return picked;
}

let typedCatalog = null;
let typedKeys = null;

function rememberTyped(name, force, into, keys) {
  const raw = String(name || '');
  if (!force && (/https?:/i.test(raw) || /\.(?:jpe?g|png|gif|webp)\b/i.test(raw))) return;
  for (const part of creditParts(name)) {
    const text = presentArtist(part);
    const key = normKey(text);
    if (!text || !key || keys.has(key)) continue;
    if (!force && !goodArtistName(text)) continue;
    keys.add(key);
    into.push(text);
  }
}

function typingNames(game) {
  if (!typedCatalog) {
    typedCatalog = [];
    typedKeys = new Set();
    for (const name of catalogArtists()) rememberTyped(name, false, typedCatalog, typedKeys);
  }
  for (const song of game.pool) rememberTyped(song.artist, false, typedCatalog, typedKeys);
  if (game.current?.artist) rememberTyped(game.current.artist, true, typedCatalog, typedKeys);
  return typedCatalog;
}

function clearRoundTimer(game) {
  if (game.roundTimer) {
    clearTimeout(game.roundTimer);
    game.roundTimer = null;
  }
  if (game.readyTimer) {
    clearTimeout(game.readyTimer);
    game.readyTimer = null;
  }
  if (game.armTimer) {
    clearTimeout(game.armTimer);
    game.armTimer = null;
  }
  for (const timer of game.dummyTimers || []) clearTimeout(timer);
  game.dummyTimers = [];
}

export function planDummyGuess(profile, current, random = Math.random) {
  const options = current.options || [];
  const correct = (current.options || []).find((name) => artistsMatch(name, current.artist)) || current.artist;
  let artist = null;
  if ((current.options || []).includes(correct) && random() < profile.artistHit) artist = correct;
  else {
    const wrong = options.filter((name) => name !== correct);
    if (wrong.length) artist = wrong[Math.floor(random() * wrong.length)];
  }
  let year = null;
  if (current.year) {
    const slip = Math.floor(random() * random() * (profile.yearSlack + 1));
    const sign = random() < 0.5 ? -1 : 1;
    year = Math.min(2030, Math.max(1950, current.year + (slip ? sign * slip : 0)));
  }
  return { artist, year };
}

function scheduleDummies(game) {
  if (game.phase !== 'round' || !game.current) return;
  const round = game.round;
  for (const player of game.players) {
    if (!player.dummy) continue;
    const timer = setTimeout(() => dummyGuess(game, player.id, round), player.dummy.delayMs);
    game.dummyTimers.push(timer);
  }
}

function dummyGuess(game, playerId, round) {
  if (game.phase !== 'round' || game.round !== round || !game.current) return;
  const player = game.players.find((item) => item.id === playerId);
  if (!player?.dummy || player.answer?.locked) return;
  const left = (game.roundEndsAt - Date.now()) / 1000;
  if (left <= 0) return;
  const guess = planDummyGuess(player.dummy, game.current);
  if (!guess.artist && guess.year == null) return;
  const now = Date.now();
  player.answer = {
    artist: guess.artist,
    year: guess.year,
    artistSecondsLeft: guess.artist ? left : null,
    yearSecondsLeft: guess.year != null ? left : null,
    artistChangedAt: guess.artist ? now : null,
    yearChangedAt: guess.year != null ? now : null,
    secondsLeft: left,
    locked: true,
  };
  player.ready = false;
  scheduleReadyMark(game);
  emit(game);
}

async function acquire(game) {
  if (game.next?.playback && !game.used.has(game.next.song.key) && !game.bad.has(game.next.song.key)) {
    const ready = game.next;
    game.next = null;
    game.nextKey = null;
    return ready;
  }
  for (let attempt = 0; attempt < 6; attempt++) {
    let pick = chooseSong({
      pool: game.pool,
      players: game.players,
      blocked: blocked(game),
      decadeCounts: game.decadeCounts,
      lastArtist: game.lastArtist,
    });
    if (!pick && game.used.size) {
      game.used.clear();
      pick = chooseSong({
        pool: game.pool,
        players: game.players,
        blocked: blocked(game),
        decadeCounts: game.decadeCounts,
        lastArtist: game.lastArtist,
      });
    }
    if (!pick) return null;
    try {
      const playback = await resolvePlayback(pick.song);
      return { song: pick.song, ownerId: pick.ownerId, playback };
    } catch (err) {
      game.bad.add(pick.song.key);
      console.log(`Clip unavailable (${err.message}). Trying another.`);
    }
  }
  return null;
}

function queuePrefetch(game) {
  if (game.prefetching) return;
  const pick = chooseSong({
    pool: game.pool,
    players: game.players,
    blocked: blocked(game),
    decadeCounts: game.decadeCounts,
    lastArtist: game.lastArtist,
  });
  if (!pick) return;
  game.prefetching = true;
  game.nextKey = pick.song.key;
  resolvePlayback(pick.song).then((playback) => {
    if (game.nextKey === pick.song.key) {
      game.next = { song: pick.song, ownerId: pick.ownerId, playback };
    }
  }).catch(() => {
    game.bad.add(pick.song.key);
    if (game.nextKey === pick.song.key) game.nextKey = null;
  }).finally(() => {
    game.prefetching = false;
  });
}

function timeUp(game) {
  return !!(game.endsAt && Date.now() >= game.endsAt);
}

function leaders(game) {
  const ranked = game.players.slice().sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  if (!ranked.length) return [];
  const top = ranked[0].score;
  return ranked.filter((player) => player.score === top).map((player) => player.name);
}

function clearFinaleTimer(game) {
  if (!game.finaleTimer) return;
  clearTimeout(game.finaleTimer);
  game.finaleTimer = null;
}

function takeScoreSnapshot(game) {
  return game.players.map((player) => ({
    id: player.id,
    score: player.score,
    stats: player.stats ? structuredClone(player.stats) : null,
    answer: player.answer ? { ...player.answer } : null,
  }));
}

function applyScores(game) {
  if (!game.current) return;
  if (!game.scoreSnapshot) game.scoreSnapshot = takeScoreSnapshot(game);
  const correct = game.current.yearIgnored ? { ...game.current, year: null } : game.current;
  const rows = scoreRound(game.players, correct, ROUND_SEC);
  recordRoundStats(game, rows);
  for (const row of rows) {
    const player = game.players.find((item) => item.id === row.id);
    if (!player) continue;
    player.score += row.gained;
    player.last = row;
    player.answer = null;
  }
  game.results = rows;
}

function holdReveal(game) {
  if (game.finaleTimer || game.phase !== 'reveal') return;
  game.finale = true;
  game.finaleTimer = setTimeout(() => {
    game.finaleTimer = null;
    if (game.phase !== 'reveal') return;
    openCelebration(game);
  }, 9000);
}

function openCelebration(game) {
  clearFinaleTimer(game);
  clearRoundTimer(game);
  game.winners = leaders(game);
  game.phase = 'celebrate';
  game.status = '';
  game.finaleTimer = setTimeout(() => {
    game.finaleTimer = null;
    if (game.phase !== 'celebrate') return;
    game.phase = 'over';
    emit(game);
  }, 8000);
  emit(game);
}

function emptyStats() {
  return {
    times: [],
    yearDiffs: [],
    exactYears: 0,
    artistHits: 0,
    lazy: 0,
    maxYearDiff: 0,
    decades: {},
    bestRound: 0,
    closeYears: 0,
    wrongNameYears: 0,
    doubles: 0,
    soloRounds: 0,
    yearsEarly: 0,
    yearsLate: 0,
  };
}

function recordRoundStats(game, rows) {
  const year = game.current?.yearIgnored ? null : game.current?.year;
  const decade = Number.isInteger(year) ? `${Math.floor(year / 10) * 10}s` : null;
  const scorers = rows.filter((row) => row.gained > 0);
  const onlyId = scorers.length === 1 ? scorers[0].id : null;
  for (const row of rows) {
    const player = game.players.find((item) => item.id === row.id);
    if (!player) continue;
    if (!player.stats) player.stats = emptyStats();
    const answered = !!(row.artist || row.year != null);
    if (answered) player.stats.times.push(row.t);
    if (row.yearDiff != null) {
      player.stats.yearDiffs.push(row.yearDiff);
      if (row.yearDiff > player.stats.maxYearDiff) player.stats.maxYearDiff = row.yearDiff;
      if (row.yearDiff === 0) player.stats.exactYears += 1;
      if (row.yearDiff === 1) player.stats.closeYears += 1;
    }
    const artistRight = artistsMatch(row.artist, game.current.artist);
    if (artistRight) player.stats.artistHits += 1;
    if (row.artist && !artistRight && row.yearDiff != null && row.yearDiff <= 1) player.stats.wrongNameYears += 1;
    if (row.artist && row.year == null) player.stats.lazy += 1;
    if (row.gained > player.stats.bestRound) player.stats.bestRound = row.gained;
    if (row.soloArtist) player.stats.doubles += 1;
    if (row.soloYear) player.stats.doubles += 1;
    if (row.id === onlyId) player.stats.soloRounds += 1;
    if (row.year != null && year != null) {
      const signed = row.year - year;
      if (signed < 0) player.stats.yearsEarly += -signed;
      if (signed > 0) player.stats.yearsLate += signed;
    }
    if (decade && row.gained > 0) {
      player.stats.decades[decade] = (player.stats.decades[decade] || 0) + row.gained;
    }
  }
}

function awardWho(players) {
  const names = players.map((player) => `${player.avatar || '🎤'} ${player.name}`);
  if (names.length <= 1) return names[0] || '';
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

function awardLeaders(players, valueOf, higher, qualify) {
  let best = null;
  const winners = [];
  for (const player of players) {
    if (qualify && !qualify(player)) continue;
    const value = valueOf(player);
    if (!Number.isFinite(value)) continue;
    if (best == null || (higher ? value > best : value < best)) {
      best = value;
      winners.length = 0;
      winners.push(player);
    } else if (value === best) winners.push(player);
  }
  return { value: best, players: winners };
}

function rememberWinners(crowned, players) {
  for (const player of players) crowned.add(player.id);
}

function runnersUp(players, leaders, valueOf, higher, qualify) {
  if (!leaders.length) return [];
  const rest = players.filter((player) => !leaders.includes(player));
  return awardLeaders(rest, valueOf, higher, qualify).players;
}

function noteRunners(seconds, players, leaders, valueOf, higher, qualify) {
  for (const player of runnersUp(players, leaders, valueOf, higher, qualify)) {
    seconds.set(player.id, (seconds.get(player.id) || 0) + 1);
  }
}

export function summarizeAwards(players) {
  const cast = players.filter((player) => player.stats);
  const statsOf = (player) => player.stats;
  const avg = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;
  const awards = [];
  const crowned = new Set();
  const seconds = new Map();
  const timeValue = (player) => avg(statsOf(player).times);
  const timeQualify = (player) => statsOf(player).times.length;
  const speedy = awardLeaders(cast, timeValue, true, timeQualify);
  if (speedy.players.length) {
    awards.push({ title: 'Fastest', who: awardWho(speedy.players), detail: `${speedy.value.toFixed(1)}s left` });
    rememberWinners(crowned, speedy.players);
    noteRunners(seconds, cast, speedy.players, timeValue, true, timeQualify);
  }
  const slow = awardLeaders(cast, timeValue, false, timeQualify);
  if (slow.players.length && slow.value !== speedy.value) {
    awards.push({ title: 'Slowest', who: awardWho(slow.players), detail: `${slow.value.toFixed(1)}s left` });
    rememberWinners(crowned, slow.players);
    noteRunners(seconds, cast, slow.players, timeValue, false, timeQualify);
  }
  const artistValue = (player) => statsOf(player).artistHits;
  const artistQualify = (player) => statsOf(player).artistHits > 0;
  const artists = awardLeaders(cast, artistValue, true, artistQualify);
  if (artists.players.length) {
    awards.push({ title: 'Artists', who: awardWho(artists.players), detail: `${artists.value} right` });
    rememberWinners(crowned, artists.players);
    noteRunners(seconds, cast, artists.players, artistValue, true, artistQualify);
  }
  const yearValue = (player) => avg(statsOf(player).yearDiffs);
  const yearQualify = (player) => statsOf(player).yearDiffs.length;
  const year = awardLeaders(cast, yearValue, false, yearQualify);
  if (year.players.length) {
    awards.push({ title: 'Years', who: awardWho(year.players), detail: `${year.value.toFixed(1)} years off` });
    rememberWinners(crowned, year.players);
    noteRunners(seconds, cast, year.players, yearValue, false, yearQualify);
  }
  const exactValue = (player) => statsOf(player).exactYears;
  const exactQualify = (player) => statsOf(player).exactYears > 0;
  const exact = awardLeaders(cast, exactValue, true, exactQualify);
  if (exact.players.length) {
    awards.push({ title: 'Exact years', who: awardWho(exact.players), detail: `${exact.value} exact` });
    rememberWinners(crowned, exact.players);
    noteRunners(seconds, cast, exact.players, exactValue, true, exactQualify);
  }
  const lazyValue = (player) => statsOf(player).lazy;
  const lazyQualify = (player) => statsOf(player).lazy > 0;
  const lazy = awardLeaders(cast, lazyValue, true, lazyQualify);
  if (lazy.players.length) {
    awards.push({ title: 'Skipped the year', who: awardWho(lazy.players), detail: `${lazy.value} times` });
    rememberWinners(crowned, lazy.players);
    noteRunners(seconds, cast, lazy.players, lazyValue, true, lazyQualify);
  }
  const offValue = (player) => statsOf(player).maxYearDiff;
  const offQualify = (player) => statsOf(player).maxYearDiff > 0;
  const wayOff = awardLeaders(cast, offValue, true, offQualify);
  if (wayOff.players.length) {
    awards.push({ title: 'Way off', who: awardWho(wayOff.players), detail: `${wayOff.value} years` });
    rememberWinners(crowned, wayOff.players);
    noteRunners(seconds, cast, wayOff.players, offValue, true, offQualify);
  }
  const wonderValue = (player) => statsOf(player).bestRound || 0;
  const wonderQualify = (player) => wonderValue(player) > 0;
  const wonder = awardLeaders(cast, wonderValue, true, wonderQualify);
  if (wonder.players.length) {
    awards.push({
      title: 'One-song wonder',
      who: awardWho(wonder.players),
      detail: wonder.value === 1 ? '1 point' : `${wonder.value} points`,
    });
    rememberWinners(crowned, wonder.players);
    noteRunners(seconds, cast, wonder.players, wonderValue, true, wonderQualify);
  }
  const closeValue = (player) => statsOf(player).closeYears || 0;
  const closeQualify = (player) => closeValue(player) > 0;
  const close = awardLeaders(cast, closeValue, true, closeQualify);
  if (close.players.length) {
    awards.push({
      title: 'So close',
      who: awardWho(close.players),
      detail: close.value === 1 ? '1 year off by one' : `${close.value} years off by one`,
    });
    rememberWinners(crowned, close.players);
    noteRunners(seconds, cast, close.players, closeValue, true, closeQualify);
  }
  const wrongValue = (player) => statsOf(player).wrongNameYears || 0;
  const wrongQualify = (player) => wrongValue(player) > 0;
  const wrong = awardLeaders(cast, wrongValue, true, wrongQualify);
  if (wrong.players.length) {
    awards.push({
      title: 'Wrong name, right year',
      who: awardWho(wrong.players),
      detail: wrong.value === 1 ? '1 time' : `${wrong.value} times`,
    });
    rememberWinners(crowned, wrong.players);
    noteRunners(seconds, cast, wrong.players, wrongValue, true, wrongQualify);
  }
  const doubleValue = (player) => statsOf(player).doubles || 0;
  const doubleQualify = (player) => doubleValue(player) > 0;
  const doubles = awardLeaders(cast, doubleValue, true, doubleQualify);
  if (doubles.players.length) {
    awards.push({
      title: 'Double trouble',
      who: awardWho(doubles.players),
      detail: doubles.value === 1 ? '1 bonus' : `${doubles.value} bonuses`,
    });
    rememberWinners(crowned, doubles.players);
    noteRunners(seconds, cast, doubles.players, doubleValue, true, doubleQualify);
  }
  const aloneValue = (player) => statsOf(player).soloRounds || 0;
  const aloneQualify = (player) => aloneValue(player) > 0;
  const alone = awardLeaders(cast, aloneValue, true, aloneQualify);
  if (alone.players.length) {
    awards.push({
      title: 'Only one in the room',
      who: awardWho(alone.players),
      detail: alone.value === 1 ? '1 round' : `${alone.value} rounds`,
    });
    rememberWinners(crowned, alone.players);
    noteRunners(seconds, cast, alone.players, aloneValue, true, aloneQualify);
  }
  const earlyValue = (player) => statsOf(player).yearsEarly || 0;
  const earlyQualify = (player) => earlyValue(player) > 0;
  const early = awardLeaders(cast, earlyValue, true, earlyQualify);
  if (early.players.length) {
    awards.push({
      title: 'Lives in the past',
      who: awardWho(early.players),
      detail: early.value === 1 ? '1 year early' : `${early.value} years early`,
    });
    rememberWinners(crowned, early.players);
    noteRunners(seconds, cast, early.players, earlyValue, true, earlyQualify);
  }
  const lateValue = (player) => statsOf(player).yearsLate || 0;
  const lateQualify = (player) => lateValue(player) > 0;
  const late = awardLeaders(cast, lateValue, true, lateQualify);
  if (late.players.length) {
    awards.push({
      title: 'Lives in the future',
      who: awardWho(late.players),
      detail: late.value === 1 ? '1 year late' : `${late.value} years late`,
    });
    rememberWinners(crowned, late.players);
    noteRunners(seconds, cast, late.players, lateValue, true, lateQualify);
  }
  const decades = [];
  for (let start = 1950; start <= 2020; start += 10) {
    const key = `${start}s`;
    const decadeValue = (player) => statsOf(player).decades[key] || 0;
    const decadeQualify = (player) => decadeValue(player) > 0;
    const leaders = awardLeaders(cast, decadeValue, true, decadeQualify);
    if (!leaders.players.length) continue;
    decades.push({ decade: key, who: awardWho(leaders.players), points: leaders.value });
    rememberWinners(crowned, leaders.players);
    noteRunners(seconds, cast, leaders.players, decadeValue, true, decadeQualify);
  }
  const unlucky = awardLeaders(
    cast,
    (player) => seconds.get(player.id) || 0,
    true,
    (player) => (seconds.get(player.id) || 0) > 0,
  );
  if (unlucky.players.length) {
    awards.push({
      title: 'Unlucky Second Best Year',
      who: awardWho(unlucky.players),
      detail: unlucky.value === 1 ? '1 second place' : `${unlucky.value} second places`,
    });
    rememberWinners(crowned, unlucky.players);
  }
  const missed = players.filter((player) => !crowned.has(player.id));
  if (awards.length + decades.length && missed.length) {
    awards.push({ title: 'Won No Category', who: awardWho(missed) });
  }
  return { awards, decades };
}

function finishRound(game) {
  if (game.phase !== 'round' || !game.current) return;
  clearRoundTimer(game);
  applyScores(game);
  console.log(`Round ${game.round}: ${game.current.artist} — ${game.current.title} (${game.current.year || 'year unknown'})`);
  game.phase = 'reveal';
  if (game.finale || timeUp(game)) holdReveal(game);
  emit(game);
}

function preloadDefaultPack(game) {
  game.defaultPackPromise = resolvePack(DEFAULT_PACK_ID).then((pack) => {
    if (!pack || game.phase === 'closed' || game.musicStyle !== 'together' || game.defaultPackTouched) return;
    if (game.tableSources.some((item) => item.packId === pack.id)) return;
    const picked = pickSome(pack.songs);
    game.tableSources.push(storedSource({
      kind: 'playlist',
      label: pack.name,
      packId: pack.id,
      songs: picked.songs,
      count: picked.songs.length,
      note: picked.sampled ? `Using ${picked.songs.length} songs, picked at random.` : '',
    }));
    dropQueuedSong(game);
    rebuild(game);
    emit(game);
  }).catch(() => {}).finally(() => {
    game.defaultPackPromise = null;
  });
}

export function createGame(options = {}) {
  if (!options?.fresh) {
    for (const existing of games.values()) {
      if (existing.phase === 'closed') continue;
      if (options?.auto || (existing.phase === 'lobby' && !existing.players.length)) {
        return { code: existing.code, token: existing.hostToken };
      }
    }
  }
  const code = freshCode();
  const hostToken = rid(24);
  const game = blankGame(code, hostToken);
  games.set(code, game);
  byToken.set(hostToken, { code, role: 'host', playerId: null });
  rebuild(game);
  preloadDefaultPack(game);
  console.log(`Game ${code} opened.`);
  emit(game);
  return { code, token: hostToken };
}

export function joinGame(code, name, avatar) {
  const game = games.get(String(code || '').trim().toUpperCase());
  if (!game || game.phase === 'closed') throw new Error('No game with that code. Check the screen and try again.');
  if (game.players.length >= 12) throw new Error('This game already has 12 players.');
  const playerName = cleanName(name);
  if (game.players.some((player) => player.name.toLowerCase() === playerName.toLowerCase())) {
    throw new Error('Someone already has that name.');
  }
  const player = {
    id: rid(8),
    name: playerName,
    avatar: freeAvatar(game, avatar),
    score: 0,
    sources: [],
    owned: 0,
    answer: null,
    last: null,
  };
  const token = rid(24);
  game.players.push(player);
  game.sessions.push({ token, role: 'player', playerId: player.id });
  byToken.set(token, { code: game.code, role: 'player', playerId: player.id });
  rebuild(game);
  emit(game);
  return { token, code: game.code };
}

function targetPlayer(game, token, playerId) {
  const session = game.sessions.find((item) => item.token === token);
  if (!session) throw new Error('Join the game again.');
  if (session.role === 'player') return game.players.find((player) => player.id === session.playerId);
  const id = playerId || game.hostPlayerId;
  const player = game.players.find((item) => item.id === id);
  if (!player) throw new Error('Choose which player this music is for.');
  return player;
}

function dropQueuedSong(game) {
  game.next = null;
  game.nextKey = null;
}

function rememberSource(player, source) {
  if (source.packId && player.sources.some((item) => item.packId === source.packId)) {
    throw new Error('That list is already on their pile.');
  }
  player.sources.push({
    id: rid(6),
    kind: source.kind,
    label: source.label,
    packId: source.packId || null,
    songs: source.kind === 'pack' ? null : source.songs,
    count: source.count,
    note: source.note || '',
  });
}

async function loadSource(session, { packId, input, folder, songs, label }) {
  if (packId) {
    const pack = await resolvePack(packId);
    if (!pack) throw new Error('That music list is not available.');
    const picked = pickSome(pack.songs);
    return {
      kind: 'playlist',
      label: pack.name,
      packId: pack.id,
      songs: picked.songs,
      count: picked.songs.length,
      note: picked.sampled ? `Using ${picked.songs.length} songs, picked at random.` : '',
    };
  }
  if (Array.isArray(songs)) {
    const loaded = loadSongList(songs, label, { files: session.role === 'host' });
    return { ...loaded, count: loaded.songs.length };
  }
  if (folder) {
    if (session.role !== 'host') throw new Error('A folder has to be added on the computer running the game.');
    const loaded = loadFolder(folder);
    return { ...loaded, count: loaded.songs.length };
  }
  const loaded = await loadInput(input);
  return { ...loaded, count: loaded.songs.length };
}

function storedSource(source) {
  return {
    id: rid(6),
    kind: source.kind,
    label: source.label,
    packId: source.packId || null,
    songs: source.songs,
    count: source.count,
    note: source.note || '',
  };
}

function musicNote(game, source) {
  const during = ['loading', 'arming', 'round', 'reveal'].includes(game.phase);
  return [source.note, during ? 'In for the next song.' : ''].filter(Boolean).join(' ');
}

export async function addMusic(token, { playerId, packId, input, folder, songs, label }) {
  const { game, session } = requireGame(token);
  if (game.phase === 'closed') throw new Error('That game has closed.');
  const player = targetPlayer(game, token, playerId);
  if (!player) throw new Error('That player is not in the game.');
  if (player.dummy) throw new Error('Test players do not bring songs.');
  if (game.musicStyle === 'together') {
    if (session.role !== 'player') throw new Error('Join from a phone to add a list.');
    game.defaultPackTouched = true;
    if (packId && game.tableSources.some((item) => item.packId === packId)) {
      game.tableSources = game.tableSources.filter((item) => item.packId !== packId);
      dropQueuedSong(game);
      rebuild(game);
      emit(game);
      return { label: '', count: 0, note: '', cleared: true };
    }
    const source = await loadSource(session, { packId, input, folder, songs, label });
    if (game.phase === 'closed') throw new Error('That game has closed.');
    game.tableSources.push(storedSource(source));
    dropQueuedSong(game);
    rebuild(game);
    emit(game);
    return { label: source.label, count: source.count, note: musicNote(game, source) };
  }
  if (packId && player.sources.length === 1 && player.sources[0].packId === packId) {
    player.sources = [];
    dropQueuedSong(game);
    rebuild(game);
    emit(game);
    return { label: '', count: 0, note: '', cleared: true };
  }
  const source = await loadSource(session, { packId, input, folder, songs, label });
  if (game.phase === 'closed') throw new Error('That game has closed.');
  player.sources = [];
  rememberSource(player, source);
  dropQueuedSong(game);
  rebuild(game);
  emit(game);
  return { label: source.label, count: source.count, note: musicNote(game, source) };
}

export function removeSource(token, { playerId, sourceId }) {
  const { game, session } = requireGame(token);
  if (game.phase === 'closed') throw new Error('That game has closed.');
  if (game.musicStyle === 'together') {
    if (session.role !== 'player') throw new Error('Join from a phone to change the lists.');
    game.defaultPackTouched = true;
    game.tableSources = (game.tableSources || []).filter((source) => source.id !== sourceId);
    dropQueuedSong(game);
    rebuild(game);
    emit(game);
    return;
  }
  const player = targetPlayer(game, token, playerId);
  if (!player) throw new Error('That player is not in the game.');
  player.sources = player.sources.filter((source) => source.id !== sourceId);
  dropQueuedSong(game);
  rebuild(game);
  emit(game);
}

export function setMusicStyle(token, style) {
  const game = assertRunner(token);
  if (game.phase !== 'lobby') throw new Error('Choose how the music is picked before the game starts.');
  const next = style === 'together' ? 'together' : 'own';
  if (game.musicStyle === next) return;
  game.defaultPackTouched = true;
  game.musicStyle = next;
  game.tableSources = [];
  for (const player of game.players) player.sources = [];
  dropQueuedSong(game);
  rebuild(game);
  emit(game);
}

export function setShared() {
  throw new Error('That music list is not available.');
}

export function setWin(token, type, value) {
  const game = assertRunner(token);
  const win = WINS.find((item) => item.type === type && item.value === Number(value));
  if (!win) throw new Error('Pick one of the winning lines.');
  game.win = { type: win.type, value: win.value, name: win.name };
  emit(game);
}

export function setAnswerStyle(token, style) {
  const game = assertRunner(token);
  if (game.phase !== 'lobby') throw new Error('Choose how to answer before the game starts.');
  game.typeArtists = style === 'type';
  emit(game);
}

export function setArtistOptions(token, count) {
  const game = assertRunner(token);
  if (game.phase !== 'lobby') throw new Error('Choose the list size before the game starts.');
  const size = Number(count);
  if (!ARTIST_OPTION_COUNTS.includes(size)) throw new Error('Pick one of the list sizes.');
  game.artistOptionCount = size;
  emit(game);
}

export function addHostPlayer() {
  throw new Error('This screen runs the game. Join from a phone to play.');
}

export function addTestPlayers(token) {
  const game = assertRunner(token);
  if (game.phase !== 'lobby') throw new Error('Test players can join from the lobby.');
  let added = 0;
  for (let i = 0; i < TEST_CAST.length; i++) {
    const cast = TEST_CAST[i];
    if (game.players.some((player) => player.name.toLowerCase() === cast.name.toLowerCase())) continue;
    if (game.players.length >= 12) break;
    game.players.push({
      id: rid(8),
      name: cast.name,
      avatar: freeAvatar(game, cast.avatar),
      score: 0,
      sources: [],
      owned: 0,
      answer: null,
      last: null,
      dummy: { artistHit: cast.artistHit, yearSlack: cast.yearSlack, delayMs: cast.delayMs },
    });
    added += 1;
  }
  if (!added) throw new Error('Maya, Leo, and Sam are already in this game.');
  rebuild(game);
  emit(game);
  return { added };
}

export function setAvatar(token, avatar) {
  const { game, session } = requireGame(token);
  if (session.role !== 'player') throw new Error('Join from a phone to pick an avatar.');
  if (game.phase !== 'lobby') throw new Error('Avatars are chosen before the game starts.');
  const player = game.players.find((item) => item.id === session.playerId);
  if (!player) throw new Error('Join the game again.');
  if (!AVATARS.includes(avatar)) throw new Error('Pick one of the faces.');
  if (game.players.some((item) => item.id !== player.id && item.avatar === avatar)) {
    throw new Error('Someone already has that look.');
  }
  player.avatar = avatar;
  emit(game);
}

export function kick(token, playerId) {
  const game = assertRunner(token);
  if (game.phase !== 'lobby') throw new Error('Players can leave between games.');
  removePlayer(game, playerId);
}

export function leave(token) {
  const found = sessionGame(token);
  if (!found || found.session.role !== 'player') return;
  removePlayer(found.game, found.session.playerId);
}

export async function startRound(token) {
  const game = assertRunner(token, true);
  if (game.busy) return;
  if (!game.players.some((player) => !player.dummy)) throw new Error('Wait for at least one player.');
  if (game.defaultPackPromise) await game.defaultPackPromise;
  const tableReady = game.musicStyle === 'together' && (game.tableSources || []).length > 0;
  const ownReady = game.musicStyle !== 'together' && game.players.some((player) => !player.dummy && player.sources.length);
  if (!tableReady && !ownReady) {
    throw new Error(game.musicStyle === 'together' ? 'Add at least one list.' : 'At least one player needs to add songs.');
  }
  if (!['lobby', 'reveal', 'error'].includes(game.phase)) throw new Error('Finish the current turn first.');
  game.busy = true;
  try {
    game.scoreSnapshot = null;
    clearRoundTimer(game);
    game.phase = 'loading';
    game.status = 'Finding a clip…';
    game.current = null;
    game.results = null;
    emit(game);
    const prepared = await acquire(game);
    if (!prepared) {
      game.phase = 'error';
      game.status = 'No playable clip found. Check the internet connection, or add a folder of music on this computer.';
      emit(game);
      return;
    }
    for (const player of game.players) {
      player.answer = null;
      player.ready = false;
    }
    game.round += 1;
    const decade = prepared.song.year ? `${Math.floor(prepared.song.year / 10) * 10}s` : '?';
    game.decadeCounts[decade] = (game.decadeCounts[decade] || 0) + 1;
    game.used.add(prepared.song.key);
    prepared.playback.nonce = rid(12);
    game.current = {
      key: prepared.song.key,
      title: prepared.song.title,
      artist: prepared.song.artist,
      year: Number.isInteger(prepared.song.year) ? prepared.song.year : null,
      ownerId: prepared.ownerId,
      libraries: [...(prepared.song.libraries || [])],
      playback: prepared.playback,
      options: artistOptions(prepared.song, game.pool, Math.random, game.artistOptionCount || DEFAULT_ARTIST_OPTIONS),
    };
    if (game.typeArtists) game.current.names = typingNames(game);
    game.lastArtist = normKey(prepared.song.artist);
    game.phase = 'arming';
    game.status = '';
    emit(game);
    queuePrefetch(game);
    if (game.armTimer) clearTimeout(game.armTimer);
    game.armTimer = setTimeout(() => {
      game.armTimer = null;
      beginRound(game);
    }, 1500);
  } finally {
    game.busy = false;
  }
}

function beginRound(game) {
  if (game.phase !== 'arming' || !game.current) return;
  if (game.armTimer) {
    clearTimeout(game.armTimer);
    game.armTimer = null;
  }
  game.phase = 'round';
  game.roundEndsAt = Date.now() + ROUND_MS;
  if (!game.endsAt) {
    const minutes = Number(game.win.value) || 5;
    game.endsAt = Date.now() + minutes * 60 * 1000;
    if (game.clockTimer) clearTimeout(game.clockTimer);
    game.clockTimer = setTimeout(() => {
      game.clockTimer = null;
      if (!timeUp(game) || game.phase === 'over' || game.phase === 'celebrate' || game.phase === 'closed') return;
      game.finale = true;
      if (game.phase === 'reveal') holdReveal(game);
      emit(game);
    }, Math.max(0, game.endsAt - Date.now()));
  }
  game.roundTimer = setTimeout(() => finishRound(game), ROUND_MS);
  scheduleDummies(game);
  emit(game);
}

export function arm(token, round) {
  const game = requireHost(token);
  if (round && Number(round) !== game.round) return;
  beginRound(game);
}

function acceptableArtist(game, artist) {
  const text = String(artist || '').trim();
  if (!text || !game.current) return false;
  if (game.current.options?.includes(text)) return true;
  if (!game.typeArtists) return false;
  const names = game.current.names || [];
  if (names.includes(text)) return true;
  if (artistsMatch(text, game.current.artist)) return true;
  const key = artistKey(text);
  if (!key) return false;
  return names.some((name) => loosePieces(name).some((part) => artistKey(part) === key));
}

function answerReady(answer) {
  return !!(answer?.artist && answer.year != null);
}

function settleReady(answer, now = Date.now()) {
  if (!answerReady(answer)) return false;
  const artistAt = Number(answer.artistChangedAt) || 0;
  const yearAt = Number(answer.yearChangedAt) || 0;
  return artistAt > 0 && yearAt > 0 && now - artistAt >= SETTLE_MS && now - yearAt >= SETTLE_MS;
}

function rememberAnswer(player, picked, guessedYear, secondsLeft, lock) {
  const prev = player.answer;
  const artistSame = !!(picked && prev && prev.artist === picked);
  const yearSame = guessedYear != null && !!prev && prev.year === guessedYear;
  if (!picked && guessedYear == null) {
    player.answer = null;
    player.ready = false;
    return;
  }
  const artistSecondsLeft = picked ? (artistSame ? prev.artistSecondsLeft : secondsLeft) : null;
  const yearSecondsLeft = guessedYear != null ? (yearSame ? prev.yearSecondsLeft : secondsLeft) : null;
  const times = [artistSecondsLeft, yearSecondsLeft].filter((value) => value != null);
  player.answer = {
    artist: picked,
    year: guessedYear,
    artistSecondsLeft,
    yearSecondsLeft,
    artistChangedAt: picked ? (artistSame ? prev.artistChangedAt : Date.now()) : null,
    yearChangedAt: guessedYear != null ? (yearSame ? prev.yearChangedAt : Date.now()) : null,
    secondsLeft: times.length ? Math.min(...times) : secondsLeft,
    locked: !!(lock || (artistSame && yearSame && prev?.locked)),
  };
  player.ready = settleReady(player.answer);
}

function scheduleReadyMark(game) {
  if (game.readyTimer) {
    clearTimeout(game.readyTimer);
    game.readyTimer = null;
  }
  if (game.phase !== 'round') return;
  const now = Date.now();
  let wait = null;
  for (const player of game.players) {
    if (player.ready || !answerReady(player.answer)) continue;
    const due = Math.max(player.answer.artistChangedAt || 0, player.answer.yearChangedAt || 0) + SETTLE_MS;
    const remaining = due - now;
    if (wait == null || remaining < wait) wait = remaining;
  }
  if (wait == null) return;
  game.readyTimer = setTimeout(() => {
    game.readyTimer = null;
    if (game.phase !== 'round') return;
    let changed = false;
    for (const player of game.players) {
      if (player.ready) continue;
      if (!settleReady(player.answer)) continue;
      player.ready = true;
      changed = true;
    }
    if (everyoneReady(game)) {
      finishRound(game);
      return;
    }
    if (changed) emit(game);
    scheduleReadyMark(game);
  }, Math.max(0, wait));
}

function everyoneReady(game) {
  return game.players.length > 0 && game.players.every((player) => player.ready);
}

export function answer(token, { artist, year, lock, preview }) {
  const { game } = requireGame(token);
  if (game.phase !== 'round' || !game.current) return;
  const player = playerFromToken(game, token);
  if (!player) return;
  const left = (game.roundEndsAt - Date.now()) / 1000;
  if (left <= -2) return;
  const picked = acceptableArtist(game, artist) ? artist : null;
  const numeric = Number(year);
  const guessedYear = Number.isInteger(numeric) && numeric >= 1950 && numeric <= 2030 ? numeric : null;
  const secondsLeft = Math.max(0, left);
  if (preview) {
    if (!player.answer?.locked) rememberAnswer(player, picked, guessedYear, secondsLeft, false);
    scheduleReadyMark(game);
    if (everyoneReady(game)) finishRound(game);
    else if (game.phase === 'round') emit(game);
    return;
  }
  rememberAnswer(player, picked, guessedYear, secondsLeft, !!lock);
  scheduleReadyMark(game);
  if (everyoneReady(game) || (lock && everyoneSubmitted(game))) finishRound(game);
  else emit(game);
}

function hasGuess(player) {
  return !!(player.answer && (player.answer.artist || player.answer.year != null));
}

function offerPoints(secondsLeft) {
  const seconds = Math.max(0, Math.min(ROUND_SEC, Math.ceil(Number(secondsLeft) || 0)));
  return 30 + seconds;
}

function everyoneSubmitted(game) {
  const people = game.players.filter((player) => !player.dummy);
  return people.length > 0 && people.every((player) => player.answer?.locked);
}

export async function skip(token) {
  const game = assertRunner(token);
  if (!['arming', 'round'].includes(game.phase)) return;
  clearRoundTimer(game);
  if (game.round > 0) game.round -= 1;
  game.phase = 'lobby';
  await startRound(token);
}

export async function nextRound(token) {
  const game = assertRunner(token);
  if (game.phase === 'loading' || game.phase === 'arming' || game.phase === 'round') return;
  if (game.phase !== 'reveal' && game.phase !== 'error') throw new Error('The turn is still going.');
  if (game.finale || timeUp(game)) {
    openCelebration(game);
    return;
  }
  await startRound(token);
}

export function playAgain(token) {
  const game = assertRunner(token);
  clearRoundTimer(game);
  for (const player of game.players) {
    player.score = 0;
    player.answer = null;
    player.last = null;
    player.stats = null;
  }
  game.used = new Set();
  game.bad = new Set();
  game.decadeCounts = {};
  game.round = 0;
  game.current = null;
  game.results = null;
  game.winners = null;
  game.next = null;
  game.nextKey = null;
  game.lastArtist = '';
  game.endsAt = null;
  game.finale = false;
  game.winners = null;
  game.scoreSnapshot = null;
  if (game.clockTimer) {
    clearTimeout(game.clockTimer);
    game.clockTimer = null;
  }
  clearFinaleTimer(game);
  game.phase = 'lobby';
  game.status = '';
  rebuild(game);
  emit(game);
}

export function ignoreYear(token) {
  const game = assertRunner(token);
  if (game.phase !== 'reveal' || !game.current) throw new Error('The year can be skipped on the results.');
  if (game.current.year == null) throw new Error('This song has no year.');
  if (game.current.yearIgnored) return;
  if (!game.scoreSnapshot) throw new Error('That round is already finished.');
  for (const snap of game.scoreSnapshot) {
    const player = game.players.find((item) => item.id === snap.id);
    if (!player) continue;
    player.score = snap.score;
    player.stats = snap.stats ? structuredClone(snap.stats) : null;
    player.answer = snap.answer ? { ...snap.answer } : null;
  }
  game.current.yearIgnored = true;
  applyScores(game);
  emit(game);
}

export function endGame(token) {
  const game = assertRunner(token);
  if (game.phase === 'over') {
    closeGame(token);
    return;
  }
  if (game.phase === 'celebrate') return;
  clearRoundTimer(game);
  if (game.clockTimer) {
    clearTimeout(game.clockTimer);
    game.clockTimer = null;
  }
  game.finale = true;
  if ((game.phase === 'round' || game.phase === 'arming') && game.current) {
    if (game.phase === 'round') applyScores(game);
    game.phase = 'reveal';
    holdReveal(game);
    emit(game);
    return;
  }
  openCelebration(game);
}

export function closeGame(token) {
  const game = assertRunner(token);
  clearRoundTimer(game);
  if (game.clockTimer) {
    clearTimeout(game.clockTimer);
    game.clockTimer = null;
  }
  clearFinaleTimer(game);
  game.phase = 'closed';
  emit(game);
  games.delete(game.code);
  for (const session of game.sessions) byToken.delete(session.token);
  console.log(`Game ${game.code} closed.`);
}

function audioUrl(playback) {
  if (!playback) return null;
  if (playback.type === 'file') return `/f/${playback.hash}?n=${playback.nonce}`;
  return `/a/${playback.hash}.${playback.ext}?n=${playback.nonce}`;
}

export function findPlayback(nonce, hash) {
  for (const game of games.values()) {
    const playback = game.current?.playback;
    if (playback && playback.nonce === nonce && playback.hash === hash) return playback;
  }
  return null;
}

export function view(game, token) {
  const session = game.sessions.find((item) => item.token === token);
  if (!session || game.phase === 'closed') return { phase: 'closed', code: game.code };
  const reveal = game.phase === 'reveal' || game.phase === 'over';
  const youPlayer = playerFromToken(game, token);
  const allOptions = game.current?.options || [];
  const showOptions = game.current && (game.phase === 'round' || (session.role === 'host' && game.phase === 'arming'));
  return {
    code: game.code,
    phase: game.phase,
    status: game.status,
    serverNow: Date.now(),
    round: game.round,
    roundEndsAt: game.phase === 'round' ? game.roundEndsAt : null,
    roundSec: ROUND_SEC,
    endsAt: game.endsAt || null,
    finale: !!game.finale,
    win: game.win,
    typeArtists: !!game.typeArtists,
    artistOptionCount: game.artistOptionCount || DEFAULT_ARTIST_OPTIONS,
    artistOptionCounts: ARTIST_OPTION_COUNTS,
    musicStyle: game.musicStyle === 'together' ? 'together' : 'own',
    tableSources: (game.tableSources || []).map((source) => ({
      id: source.id,
      label: source.label,
      count: source.count,
      packId: source.packId || '',
      note: source.note || '',
    })),
    wins: WINS,
    packs: listPacks(),
    sharedPacks: game.sharedPacks,
    songCount: game.pool.length,
    catchUp: game.players.some((player) => player.owned > 0),
    controller: game.players.find((player) => player.id === game.controllerId)?.name || '',
    links: origins().map((origin) => `${origin}/?join=${game.code}`),
    players: [...game.players].sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)).map((player) => {
      const row = {
        id: player.id,
        name: player.name,
        avatar: player.avatar || '🎤',
        score: player.score,
        owned: player.owned || 0,
        test: !!player.dummy,
        guessed: !!(player.answer && (player.answer.artist || player.answer.year != null)),
        locked: !!player.answer?.locked,
        ready: !!player.ready,
        sources: player.sources.map((source) => ({
          id: source.id,
          label: source.label,
          count: source.count,
          packId: source.packId || '',
          note: source.note || '',
        })),
      };
      if (session.role === 'host' && game.phase === 'round' && player.answer && (player.answer.artist || player.answer.year != null)) {
        const guess = {};
        if (player.answer.artist) {
          guess.artistOffer = offerPoints(player.answer.artistSecondsLeft);
          guess.artistChangedAt = player.answer.artistChangedAt || 0;
        }
        if (player.answer.year != null) {
          guess.yearOffer = offerPoints(player.answer.yearSecondsLeft);
          guess.yearChangedAt = player.answer.yearChangedAt || 0;
        }
        row.guess = guess;
      }
      if (reveal && player.last) {
        row.gained = player.last.gained;
        row.artistGuess = player.last.artist;
        row.yearGuess = player.last.year;
        row.artistPoints = player.last.artistPoints;
        row.yearPoints = player.last.yearPoints;
        row.yearDiff = player.last.yearDiff;
        row.soloArtist = !!player.last.soloArtist;
        row.soloYear = !!player.last.soloYear;
      }
      return row;
    }),
    you: {
      role: session.role,
      playerId: youPlayer?.id || null,
      name: youPlayer?.name || 'Host',
      avatar: youPlayer?.avatar || '',
      running: session.role === 'player' && (!game.controllerId || game.controllerId === youPlayer?.id),
      answer: youPlayer?.answer ? {
        artist: youPlayer.answer.artist,
        year: youPlayer.answer.year,
        locked: !!youPlayer.answer.locked,
        artistSecondsLeft: youPlayer.answer.artistSecondsLeft,
        yearSecondsLeft: youPlayer.answer.yearSecondsLeft,
        artistChangedAt: youPlayer.answer.artistChangedAt || 0,
        yearChangedAt: youPlayer.answer.yearChangedAt || 0,
      } : null,
    },
    options: !showOptions || (session.role === 'player' && game.typeArtists)
      ? []
      : (game.typeArtists ? decoyNames(game.current.artist) : (session.role === 'host' ? allOptions.slice(0, 18) : allOptions)),
    yearKnown: game.phase === 'round' && game.current ? game.current.year != null : false,
    audio: session.role === 'host' && game.current && (game.phase === 'arming' || game.phase === 'round')
      ? { url: audioUrl(game.current.playback), seek: !!game.current.playback.seek }
      : null,
    yearIgnored: !!(reveal && game.current?.yearIgnored),
    yearCaution: reveal && game.current && !game.current.yearIgnored && game.current.year != null
      ? yearCaution(game.current.title)
      : '',
    answer: reveal && game.current ? {
      title: game.current.title,
      artist: game.current.artist,
      year: game.current.yearIgnored ? null : game.current.year,
    } : null,
    winners: game.phase === 'celebrate' || game.phase === 'over' ? game.winners : null,
    stats: game.phase === 'over' ? summarizeAwards(game.players) : null,
  };
}

export function artistList(token) {
  const found = sessionGame(token);
  if (!found) return [];
  const { game, session } = found;
  if (session.role !== 'player' || !game.typeArtists) return [];
  return game.current?.names || [];
}

export function viewForToken(token) {
  const found = sessionGame(token);
  if (!found) return null;
  return view(found.game, token);
}
