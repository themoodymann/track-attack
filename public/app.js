const app = document.getElementById('app');
const music = document.getElementById('music');
const SILENCE = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';

let es = null;
let latest = null;
let builtFor = '';
let localNotice = '';
let homeTimer = 0;
let draft = { artist: null, year: null };
let yearTouched = false;
let currentAudio = '';
let stoppingAudio = false;
let armedClip = '';
let clipOpening = false;
let codeTouched = false;
let musicMode = 'curated';
let chosenAvatar = '🦊';
const AVATARS = ['🦊', '🐻', '🐼', '🦁', '🐯', '🐸', '🦄', '🐧', '🦉', '🐙', '🎸', '🎤', '🎧', '🌟', '🔥', '👑'];
const viz = { ctx: null, analyser: null, source: null, frame: 0, floaters: null, namesAt: 0 };

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}

function shown(value, fallback) {
  const text = String(value ?? '').trim();
  if (!text || text === 'undefined' || text === 'null') return fallback;
  return text;
}

function asYear(value) {
  const year = Number(value);
  return Number.isInteger(year) && year >= 1940 && year <= 2030 ? year : null;
}

function isScreen() {
  const name = location.hostname;
  return name === 'localhost' || name === '127.0.0.1' || name === '[::1]';
}

function running(state) {
  return !!state?.you?.running;
}

function myToken() {
  const role = sessionStorage.getItem('ta-role');
  if (role === 'host') return localStorage.getItem('ta-host');
  if (role === 'player') return localStorage.getItem('ta-player');
  return null;
}

function clearRole() {
  const role = sessionStorage.getItem('ta-role');
  if (role === 'host') localStorage.removeItem('ta-host');
  if (role === 'player') localStorage.removeItem('ta-player');
  sessionStorage.removeItem('ta-role');
}

async function post(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'That did not work.');
  return data;
}

async function unlockAudio() {
  if (music.dataset.unlocked) return;
  const previous = music.getAttribute('src');
  stoppingAudio = true;
  try {
    music.src = SILENCE;
    await music.play();
    music.pause();
    music.dataset.unlocked = '1';
  } catch {
    // The Play button is the real gesture if the browser still blocks sound.
  }
  if (previous && !previous.startsWith('data:')) music.src = previous;
  else music.removeAttribute('src');
  stoppingAudio = false;
}

function volumeFor(state) {
  return state?.phase === 'reveal' ? 0.15 : 1;
}

function bestLink(state) {
  return (state.links || []).find((link) => !link.includes('localhost')) || state.links?.[0] || '';
}

function winLabel(win) {
  const value = Number(win?.value);
  const known = { 3: 'Blitz', 5: 'Short', 10: 'Compact', 20: 'Medium', 60: 'Long' };
  const name = win?.name || known[value] || 'Short';
  if (value === 60) return `${name} · 1 hour`;
  return `${name} · ${value || 5} minutes`;
}

function winText(win) {
  return win ? winLabel(win) : '';
}

function winHeadline(win) {
  return winText(win);
}

function winChoice(win) {
  return winText(win);
}

function answerRule(state) {
  if (state?.typeArtists) return 'Type the artist';
  const count = Number(state?.artistOptionCount) || 12;
  return `Pick from ${count} artists`;
}

function screenKey(state) {
  if (!state) return 'home';
  if (state.phase === 'closed') return `closed:${state.code || ''}`;
  return `${state.you.role}:${state.phase}:${state.code}:${state.round}:${state.musicStyle || 'own'}`;
}

function connect() {
  if (es) es.close();
  clearInterval(homeTimer);
  const token = myToken();
  if (!token) {
    render(null);
    return;
  }
  es = new EventSource(`/api/events?token=${encodeURIComponent(token)}`);
  es.onmessage = (event) => {
    const state = JSON.parse(event.data);
    state.receivedAt = Date.now();
    if (latest && state.phase !== latest.phase) localNotice = '';
    render(state);
  };
  es.addEventListener('bye', () => {
    es.close();
    clearRole();
    if (isScreen()) openScreen();
    else {
      localNotice = 'That game has closed.';
      render(null);
    }
  });
  es.onerror = () => {
    document.getElementById('conn').hidden = false;
  };
  es.onopen = () => {
    document.getElementById('conn').hidden = true;
  };
}

function render(state) {
  if (state?.phase === 'closed' && isScreen()) {
    if (es) es.close();
    clearRole();
    openScreen();
    return;
  }
  const keptNames = latest?.names || null;
  const keptIndex = latest?.namesIndex || null;
  latest = state;
  if (latest && !latest.names && keptNames) latest.names = keptNames;
  if (latest && !latest.namesIndex && keptIndex) latest.namesIndex = keptIndex;
  document.body.classList.toggle('playing', !!state && state.you?.role === 'host' && (state.phase === 'round' || state.phase === 'arming'));
  document.body.classList.toggle('reveal', !!state && state.phase === 'reveal');
  document.body.classList.toggle('finale', !!state && (state.phase === 'celebrate' || state.phase === 'over'));
  const key = screenKey(state);
  if (key !== builtFor) {
    syncMusicMode(state);
    builtFor = key;
    app.innerHTML = template(state);
    bind();
    if (state?.phase === 'round') restoreDraft(state);
  }
  if (!state) {
    if (!homeTimer) {
      loadInfo();
      homeTimer = setInterval(loadInfo, 3000);
    }
  } else if (homeTimer) {
    clearInterval(homeTimer);
    homeTimer = 0;
  }
  if (state) {
    patch(state);
    syncAudio(state);
    ensureRound(state);
  }
}

let armWait = 0;
let armWaitRound = 0;

function ensureRound(state) {
  if (!state || state.phase !== 'arming' || state.you?.role !== 'host') return;
  if (armWait && armWaitRound === state.round) return;
  clearTimeout(armWait);
  armWaitRound = state.round;
  armWait = setTimeout(() => {
    armWait = 0;
    if (latest?.phase === 'arming' && latest.round === state.round) arm(latest.round);
  }, 800);
}

function restoreDraft(state) {
  draft = {
    artist: state.you.answer?.artist || null,
    year: state.you.answer?.year ?? null,
  };
  yearTouched = state.you.answer?.year != null;
  const field = document.getElementById('year');
  const label = document.getElementById('year-label');
  if (field && yearTouched) field.value = String(draft.year);
  if (label && yearTouched) label.textContent = String(draft.year);
  answerRound = state.round;
  draftedKey = choiceKey();
  sentKey = draftedKey;
  const artistSeconds = state.you.answer?.artistSecondsLeft;
  const yearSeconds = state.you.answer?.yearSecondsLeft;
  artistPace = state.you.answer?.artist ? bankedPace(artistSeconds, state.roundSec) : 0;
  yearPace = state.you.answer?.year != null ? bankedPace(yearSeconds, state.roundSec) : 0;
  artistDraftKey = draft.artist || '';
  yearDraftKey = yearTouched && draft.year != null ? String(draft.year) : '';
  const stamp = (serverAt) => {
    const at = Number(serverAt) || 0;
    return at ? at - state.serverNow + (state.receivedAt || Date.now()) : 0;
  };
  artistDraftedAt = artistDraftKey ? stamp(state.you.answer?.artistChangedAt) : 0;
  yearDraftedAt = yearDraftKey ? stamp(state.you.answer?.yearChangedAt) : 0;
  if (state.you.answer?.locked) {
    submittedKey = draftedKey;
    lockedPace = artistPace || yearPace;
  } else {
    submittedKey = '';
    lockedPace = 0;
  }
  sendingKey = '';
  shownReady = false;
  paintChoice();
}

function template(state) {
  if (!state) return homeHTML();
  if (state.phase === 'closed') {
    return `<section class="stack"><h1>Game closed</h1><p>${esc(state.code)} has ended.</p><button type="button" data-act="home">Back</button></section>`;
  }
  if (state.phase === 'lobby') return lobbyHTML(state);
  if (state.phase === 'loading') return `<section class="stack"><p class="eyebrow">Round ${state.round + 1}</p><h1>Finding a clip…</h1><p class="muted" id="status"></p></section>`;
  if (state.phase === 'error') {
    const again = running(state)
      ? '<div class="row"><button type="button" data-act="start">Try again</button><button type="button" class="ghost" data-act="end">End game</button></div>'
      : '<p class="muted">The phone that started the game can try another song.</p>';
    return `<section class="stack"><h1>No clip ready</h1><p id="status"></p>${again}</section>`;
  }
  if (state.phase === 'arming') return armingHTML(state);
  if (state.phase === 'round') return roundHTML(state);
  if (state.phase === 'celebrate') return celebrateHTML(state);
  if (state.phase === 'reveal' || state.phase === 'over') return revealHTML(state);
  return homeHTML();
}

function homeHTML() {
  const player = localStorage.getItem('ta-player');
  if (isScreen()) {
    return `
      <section class="stack screen-home">
        <h1 class="home-title"><span>Track</span> <span>Attack</span></h1>
        <p class="tagline">Music quiz with as many friends as you like, each with a phone or tablet.</p>
        <p id="home-error" class="muted"></p>
        <div class="card join-block">
          <h2>Open this on the phones</h2>
          <canvas id="home-qr" class="qr" hidden aria-label="QR code for the phone address"></canvas>
          <div id="links" class="muted">Looking up the address…</div>
        </div>
      </section>`;
  }
  return `
    <section class="stack">
      <h1 class="home-title"><span>Track</span> <span>Attack</span></h1>
      <p class="tagline">Music quiz with as many friends as you like, each with a phone or tablet.</p>
      <div id="live" class="stack"></div>
      <div id="join-box" class="card stack" hidden>
        <label>Game code <input id="code" type="text" autocomplete="off" maxlength="12" placeholder="MINT"></label>
        <label>Your name <input id="name" type="text" autocomplete="nickname" maxlength="24" placeholder="Maya"></label>
        <p>Your look</p>
        ${avatarPicker('🦊', 'pick-avatar')}
        <button type="button" data-act="join">Join</button>
      </div>
      <div class="row">
        <button type="button" class="ghost" id="show-join" data-act="show-join">Join with a code</button>
        ${player ? '<button type="button" class="ghost" data-act="resume-player">Resume</button>' : ''}
      </div>
      <p id="home-error" class="muted"></p>
    </section>`;
}

function lobbyHTML(state) {
  const host = state.you.role === 'host';
  if (host) {
    return `
      <section class="stack screen-lobby">
        <h1 class="home-title"><span>Track</span> <span>Attack</span></h1>
        <p class="tagline">Music quiz with as many friends as you like, each with a phone or tablet.</p>
        <div class="lobby-split">
          <div class="lobby-join">
            <canvas id="join-qr" class="qr" aria-label="QR code for the phone address"></canvas>
            <p id="join-line" class="link center"></p>
          </div>
          <div class="card lobby-players">
            <h2>Players</h2>
            <div id="roster"></div>
          </div>
        </div>
        <p id="rules" class="screen-rules"></p>
        <p id="status" class="muted"></p>
      </section>`;
  }
  return `
    <section class="stack">
      <p class="eyebrow">${esc(state.you.name)}</p>
      <h1 class="code">${esc(state.code)}</h1>
      <p id="join-line" class="link"></p>
      <div class="row">
        <button type="button" class="ghost" data-act="copy">Copy join link</button>
        <button type="button" class="ghost" data-act="leave">Leave</button>
        ${running(state) ? '<button type="button" class="ghost" data-act="end">End game</button>' : ''}
      </div>
      ${running(state) ? `
      <div class="card stack win-card">
        <h2>Game ends</h2>
        <p class="win-now" id="win-now">${esc(winHeadline(state.win))}</p>
        <div class="win-options" id="wins">
          ${state.wins.map((win) => `<button type="button" data-act="win" data-type="${esc(win.type)}" data-value="${win.value}">${esc(winChoice(win))}</button>`).join('')}
        </div>
      </div>` : ''}
      <div class="card">
        <h2>Players</h2>
        <div id="roster"></div>
        ${running(state) ? '<button type="button" class="ghost" data-act="test-players">Add test players</button>' : ''}
      </div>
      ${playerTools(state)}
      ${!running(state) ? `<p class="muted">${esc(state.controller || 'A phone')} runs the game.</p>` : ''}
      <p id="fair" class="muted"></p>
      <p id="pool" class="muted"></p>
      <p id="status" class="muted"></p>
      ${running(state) ? '<button type="button" id="start" data-act="start">Start game</button>' : ''}
    </section>`;
}

function folderPickerHTML() {
  return `
    <button type="button" data-act="pick-folder">Choose a folder</button>
    <p class="muted">The phone lists the folder first. Then 50 songs are picked from the file names, spread through the folder.</p>
    <input id="folder-input" class="file-pick" type="file" multiple webkitdirectory directory>
  `;
}

function playlistPickerHTML() {
  return `
    <button type="button" data-act="pick-m3u">Choose an M3U playlist</button>
    <p class="muted">50 songs are picked from the names in the playlist.</p>
    <input id="m3u-input" class="file-pick" type="file" accept=".m3u,.m3u8,audio/x-mpegurl,application/vnd.apple.mpegurl">
  `;
}

function syncMusicMode(state) {
  const mine = state?.players?.find((player) => player.id === state.you?.playerId);
  const source = mine?.sources?.[0];
  if (!source) return;
  if (source.packId) musicMode = 'curated';
  else if (String(source.label).startsWith('Playlist:')) musicMode = 'playlist';
  else if (String(source.label).startsWith('Folder:')) musicMode = 'folder';
  else musicMode = 'spotify';
}

function showMusicMode(mode) {
  musicMode = mode;
  for (const name of ['curated', 'spotify', 'folder', 'playlist']) {
    const panel = document.getElementById(`music-${name}`);
    if (panel) panel.hidden = name !== mode;
    document.querySelector(`[data-mode="${name}"]`)?.classList.toggle('on', name === mode);
  }
}

let playlistSearchTimer = 0;
let musicBusy = false;
function searchPlaylists() {
  const box = document.getElementById('playlist-hits');
  const input = document.getElementById('playlist-query');
  if (!box || !input) return;
  const query = input.value.trim();
  clearTimeout(playlistSearchTimer);
  if (query.length < 2) {
    box.innerHTML = '';
    return;
  }
  playlistSearchTimer = setTimeout(async () => {
    try {
      const res = await fetch(`/api/playlist-search?q=${encodeURIComponent(query)}`);
      if (!res.ok || input.value.trim() !== query) return;
      const data = await res.json();
      const together = latest?.musicStyle === 'together';
      const mine = latest?.players?.find((player) => player.id === latest.you?.playerId);
      const selected = together ? (latest?.tableSources || []) : (mine?.sources || []);
      const hits = data.playlists || [];
      box.innerHTML = hits.length
        ? hits.map((item) => {
          const on = selected.some((source) => source.packId === item.id);
          return `<button type="button" class="${on ? 'on' : ''}" data-act="add-pack" data-pack="${esc(item.id)}">${esc(item.name)}</button>`;
        }).join('')
        : '<p class="muted">No playlist matches.</p>';
    } catch {
      box.innerHTML = '<p class="muted">Search did not answer. Paste a playlist link.</p>';
    }
  }, 250);
}

function avatarPicker(current, act) {
  return `<div class="avatars">${AVATARS.map((face) => `<button type="button" class="${face === current ? 'on' : ''}" data-act="${act}" data-avatar="${face}">${face}</button>`).join('')}</div>`;
}

function playerTools(state) {
  const setup = running(state) ? `
    <div class="card stack">
      <h2>How you name the artist</h2>
      <div class="choices">
        <button type="button" data-act="answer-style" data-style="list">Pick from the list</button>
        <button type="button" data-act="answer-style" data-style="type">Type the artist</button>
      </div>
      <div id="list-size" class="stack" ${state.typeArtists ? 'hidden' : ''}>
        <p class="muted">Up to this many names.</p>
        <div class="choices">
          ${(state.artistOptionCounts || []).map((count) => `<button type="button" data-act="artist-options" data-count="${count}">${count}</button>`).join('')}
        </div>
      </div>
      <p id="answer-note" class="muted"${state.typeArtists ? '' : ' hidden'}>Typing searches the whole library. The closest names show up.</p>
    </div>` : '';
  return `
    ${setup}
    <div class="card stack">
      <h2>Your look</h2>
      <p class="muted">This face is yours on the big screen.</p>
      ${avatarPicker(state.you.avatar || chosenAvatar, 'avatar')}
    </div>
    <div class="card stack">
      <h2>Your music</h2>
      ${running(state) ? `
      <div class="choices">
        <button type="button" data-act="music-style" data-style="own" class="${state.musicStyle === 'together' ? '' : 'on'}">One list each</button>
        <button type="button" data-act="music-style" data-style="together" class="${state.musicStyle === 'together' ? 'on' : ''}">Lists together</button>
      </div>
      <p class="muted">Switching clears the lists already picked.</p>` : ''}
      <p class="muted" id="music-hint">${state.musicStyle === 'together'
        ? 'Add as many lists as you like, even more than there are players. Tap a list again to take it off.'
        : 'Pick one. Each player brings their own.'}</p>
      <div class="choices">
        <button type="button" data-act="music-mode" data-mode="curated" class="${musicMode === 'curated' ? 'on' : ''}">Curated lists</button>
        <button type="button" data-act="music-mode" data-mode="spotify" class="${musicMode === 'spotify' ? 'on' : ''}">Spotify playlist</button>
        <button type="button" data-act="music-mode" data-mode="folder" class="${musicMode === 'folder' ? 'on' : ''}">Phone folder</button>
        <button type="button" data-act="music-mode" data-mode="playlist" class="${musicMode === 'playlist' ? 'on' : ''}">Playlist</button>
      </div>
      <p id="music-choice" class="muted"></p>
      <div id="music-curated" class="stack" ${musicMode === 'curated' ? '' : 'hidden'}>
        <input id="curated-find" type="search" placeholder="Find a list" autocomplete="off">
        <p class="muted">50 songs are picked from each list.</p>
        <div id="curated-lists" class="curated-list">
          ${(state.packs || []).map((pack) => `<button type="button" data-act="add-pack" data-pack="${esc(pack.id)}">${esc(pack.name)}</button>`).join('')}
        </div>
      </div>
      <div id="music-spotify" class="stack" ${musicMode === 'spotify' ? '' : 'hidden'}>
        <input id="playlist-link" type="text" placeholder="https://open.spotify.com/playlist/…" autocomplete="off">
        <button type="button" data-act="add-music">Use this link</button>
        <input id="playlist-query" type="search" placeholder="Search playlists" autocomplete="off">
        <div id="playlist-hits" class="curated-list"></div>
      </div>
      <div id="music-folder" ${musicMode === 'folder' ? '' : 'hidden'}>
        ${folderPickerHTML()}
      </div>
      <div id="music-playlist" ${musicMode === 'playlist' ? '' : 'hidden'}>
        ${playlistPickerHTML()}
      </div>
    </div>`;
}

function armingHTML(state) {
  if (state.you.role === 'host') return hostPlayHTML(state, true);
  return `
    <section class="stack">
      <p class="eyebrow">Round ${state.round}</p>
      <h1>Here it comes</h1>
      <p class="muted">The song is starting. You can guess in a moment.</p>
      ${running(state) ? '<button type="button" class="ghost" data-act="skip">Bad clip, skip</button>' : ''}
      <p id="status" class="muted"></p>
    </section>`;
}

function roundHTML(state) {
  if (state.you.role === 'host') return hostPlayHTML(state, false);
  return `<section class="guess">${guessHTML(state)}</section>`;
}

function goalText(state) {
  const left = state.endsAt ? state.endsAt - state.serverNow - (Date.now() - (state.receivedAt || Date.now())) : null;
  if (left == null) return winText(state.win);
  if (left <= 0) return 'Finishing this song';
  const mins = Math.ceil(left / 60000);
  if (mins <= 1) return 'About a minute left';
  return `${mins} min left`;
}

function racePortion(player, state) {
  const scores = (state.players || []).map((item) => Number(item.score) || 0);
  const best = scores[0] || 0;
  const score = Number(player.score) || 0;
  return best ? score / best : 0;
}

function raceHTML(state) {
  const players = state.players || [];
  const top = Number(players[0]?.score) || 0;
  const rows = players.length
    ? players.map((player) => {
      const score = Number(player.score) || 0;
      const lead = top > 0 && score === top;
      const pct = Math.round(racePortion(player, state) * 100);
      return `<div class="racer${guessSettled(player.guess) ? ' in' : ''}${lead ? ' lead' : ''}">
        <span class="avatar">${esc(player.avatar || '🎤')}</span>
        <strong>${esc(shown(player.name, 'Player'))}</strong>
        <span class="track"><span style="width:${pct}%"></span>${state.phase === 'round' ? submissionHTML(player) : ''}</span>
        <b>${score}</b>
      </div>`;
    }).join('')
    : '<p class="muted">Waiting for players</p>';
  return `<p class="race-goal">${esc(goalText(state))}</p>${rows}`;
}

function hostPlayHTML(state, arming) {
  const names = (state.options || []).map((name) => `<span>${esc(name)}</span>`).join('');
  return `
    <section class="stage-play">
      <canvas id="viz" aria-hidden="true"></canvas>
      <div class="float-names" id="float-names">${names}</div>
      <div class="stage-play-ui">
        <p class="eyebrow">Round ${state.round}</p>
        <p class="timer" data-timer>${arming ? 'Ready' : '0:30'}</p>
        <div class="bar"><span data-bar></span></div>
        <p id="status" class="muted"></p>
      </div>
      <footer class="race" id="race">${raceHTML(state)}</footer>
    </section>`;
}

function byArtistName(a, b) {
  return String(a).localeCompare(String(b), undefined, { sensitivity: 'base', numeric: true });
}

function guessHTML(state) {
  const typed = !!state.typeArtists;
  return `
    <p class="timer" data-timer>0:30</p>
    <div class="bar"><span data-bar></span></div>
    <p id="guess-note" class="muted">Your answer shows here.</p>
    <div class="year-block">
      <strong id="year-label">Year?</strong>
      <input id="year" type="range" min="1950" max="2026" value="1985">
      <div class="year-pad">
        <button type="button" class="ghost" data-bump="-10">−10</button>
        <button type="button" class="ghost" data-bump="-1">−1</button>
        <button type="button" class="ghost" data-bump="1">+1</button>
        <button type="button" class="ghost" data-bump="10">+10</button>
      </div>
    </div>
    <input id="find" type="search" placeholder="${typed ? 'Type the artist' : 'Search artists'}" autocomplete="off" enterkeyhint="search">
    <p id="artist-note" class="muted"></p>
    <div class="artists" id="artists">
      ${typed ? '' : [...(state.options || [])].sort(byArtistName).map((name) => `<button type="button" data-artist="${esc(name)}">${esc(name)}</button>`).join('')}
    </div>
    ${running(state) ? '<button type="button" class="ghost" data-act="skip">Bad clip, skip</button>' : ''}
    <p id="status" class="muted"></p>`;
}

function cautionNote(kind) {
  if (kind === 'remix') return 'This title looks like a remix, so the year may be the new recording.';
  if (kind === 'remaster') return 'This title looks like a remaster, so the year may be the later release.';
  if (kind === 're-recording') return 'This title looks like a re-recording, so the year may be the new recording.';
  if (kind === 'reissue') return 'This title looks like a reissue, so the year may be the later release.';
  return '';
}

function revealHTML(state) {
  if (state.phase === 'over') return statsScreen(state);
  const answer = state.answer || {};
  const title = shown(answer.title, 'Unknown song');
  const artist = shown(answer.artist, 'Unknown artist');
  const skipped = !!state.yearIgnored;
  const year = skipped ? null : asYear(answer.year);
  const caution = !skipped && year != null ? (state.yearCaution || '') : '';
  const headline = `Round ${state.round || ''}`;
  const ranked = rankGuesses(state.players || [], year);
  const answerPin = pinHTML({
    kind: 'answer',
    title: artist,
    line: title,
    year,
    yearLabel: skipped ? 'Year skipped' : (caution ? `${year} · ${caution}` : ''),
    rank: 0,
  });
  const skipYear = running(state) && !skipped && asYear(answer.year) != null
    ? '<button type="button" class="ghost" id="ignore-year" data-act="ignore-year">Don\'t count the year</button>'
    : '';
  return `
    <section class="poster-stage">
      <div class="pins">
        ${answerPin}
        ${ranked.map((item) => pinHTML(item)).join('')}
      </div>
      <footer class="poster-bar">
        <p>${esc(headline)}</p>
        ${skipped ? '<p class="muted year-skipped">Year not counted</p>' : ''}
        ${caution ? `<p class="year-caution">${esc(cautionNote(caution))}</p>` : ''}
        ${running(state) ? `<div class="row"><button type="button" class="next-song" data-act="next">${state.finale ? 'Winner' : 'Next song'}</button>${state.finale ? '' : '<button type="button" class="ghost" data-act="end">End game</button>'}</div>` : ''}
        ${skipYear}
        <p id="status" class="muted"></p>
      </footer>
    </section>`;
}

function awardLine(item) {
  const lines = {
    Fastest: 'Fastest finger',
    Slowest: 'Had a little think',
    Artists: 'Knew the bands',
    Years: 'Year whisperer',
    'Exact years': 'Nailed the year',
    'Skipped the year': 'The year can wait',
    'Way off': 'Missed by a lifetime',
    'Won No Category': 'Won No Category',
    'Unlucky Second Best': 'Unlucky Second Best Year',
    'Unlucky Second Best Year': 'Unlucky Second Best Year',
  };
  if (item.decade) return `Boss of the ${item.decade}`;
  return lines[item.title] || item.title;
}

function awardItems(stats) {
  const awards = (stats?.awards || []).map((item) => ({
    line: awardLine(item),
    who: item.who,
    detail: item.detail,
  }));
  const decades = (stats?.decades || []).map((item) => ({
    line: awardLine(item),
    who: item.who,
    detail: item.points ? `${item.points} points` : '',
  }));
  const items = [...awards, ...decades];
  const tail = ['Unlucky Second Best Year', 'Won No Category'];
  return [
    ...items.filter((item) => !tail.includes(item.line)),
    ...tail.flatMap((line) => items.filter((item) => item.line === line)),
  ];
}

function scoreRows(players, winners = []) {
  const ranked = [...(players || [])].sort((a, b) => (Number(a.score) || 0) - (Number(b.score) || 0) || String(a.name || '').localeCompare(String(b.name || '')));
  return ranked.map((player) => {
    const score = Number(player.score) || 0;
    const name = shown(player.name, 'Player');
    const win = winners.includes(name) ? 'win' : '';
    const pending = score > 0 ? 'pending' : '';
    return `<li class="${[win, pending].filter(Boolean).join(' ')}" data-score="${score}"><span>${esc(player.avatar || '🎤')} ${esc(name)}</span><b>${score}</b></li>`;
  }).join('');
}

function celebrateHTML(state) {
  const winners = (state.winners || []).map((name) => shown(name, '')).filter(Boolean);
  const headline = winners.length
    ? `${winners.join(' and ')} ${winners.length > 1 ? 'win' : 'wins'}`
    : 'Game over';
  return `
    <section class="celebrate">
      <p class="eyebrow">That's the game</p>
      <h1>${esc(headline)}</h1>
      <ol class="celebrate-board">${scoreRows(state.players, winners)}</ol>
    </section>`;
}

function statsScreen(state) {
  const winners = (state.winners || []).map((name) => shown(name, '')).filter(Boolean);
  const headline = winners.length
    ? `${winners.join(' and ')} ${winners.length > 1 ? 'win' : 'wins'}`
    : 'Game over';
  const scores = scoreRows(state.players, winners);
  const controls = running(state)
    ? '<div class="row"><button type="button" class="next-song" data-act="again">Play again</button><button type="button" class="ghost" data-act="end">Close</button></div>'
    : '';
  return `
    <section class="stack stats-screen">
      <p class="eyebrow">The numbers · ${esc(winHeadline(state.win))}</p>
      <h1>${esc(headline)}</h1>
      <ol class="final-board">${scores}</ol>
      ${statsHTML(state.stats)}
      ${controls}
    </section>`;
}

function statsHTML(stats) {
  const items = awardItems(stats);
  if (!items.length) return '<p class="muted">No rounds to count yet.</p>';
  const card = (item) => `
    <span>
      <b>${esc(item.line)}</b>
      <strong>${esc(item.who)}</strong>
      ${item.detail ? `<em>${esc(item.detail)}</em>` : ''}
    </span>`;
  return `
    <div class="award-reel">
      ${items.map((item) => `
        <article class="award-card">
          <p class="award-fly">${esc(item.line)}</p>
          <p class="award-name">${esc(item.who)}</p>
          ${item.detail ? `<p class="award-detail">${esc(item.detail)}</p>` : ''}
        </article>`).join('')}
    </div>
    <div class="award-grid award-recap">
      ${items.map(card).join('')}
    </div>`;
}

function rankGuesses(players, correctYear) {
  const ordered = players.map((player, index) => {
    const guess = asYear(player.yearGuess);
    const diff = guess == null || correctYear == null ? 999 : Math.abs(guess - correctYear);
    const artistMiss = Number(player.artistPoints) > 0 ? 0 : 1;
    return { player, guess, diff, artistMiss, index };
  }).sort((a, b) => a.diff - b.diff || a.artistMiss - b.artistMiss || (Number(b.player.gained) || 0) - (Number(a.player.gained) || 0) || a.index - b.index);
  const scorers = ordered.filter((item) => Number(item.player.gained) > 0);
  const onlyScorer = scorers.length === 1 ? scorers[0] : null;
  const candidates = ordered.filter((item) => {
    const artistPoints = Number(item.player.artistPoints) || 0;
    const yearPoints = Number(item.player.yearPoints) || 0;
    const both = artistPoints > 0 && yearPoints > 0;
    const doubled = !!item.player.soloArtist || !!item.player.soloYear;
    return both || doubled || item === onlyScorer;
  });
  const star = candidates.length === 1 ? candidates[0] : null;
  return ordered.map((item, order) => ({
    kind: (Number(item.player.gained) || 0) > 0 ? 'hit' : 'miss',
    title: `${item.player.avatar || '🎤'} ${shown(item.player.name, 'Player')}`,
    line: shown(item.player.artistGuess, 'No artist'),
    year: item.guess,
    gained: Number(item.player.gained) || 0,
    artistPoints: Number(item.player.artistPoints) || 0,
    yearPoints: Number(item.player.yearPoints) || 0,
    soloArtist: !!item.player.soloArtist,
    soloYear: !!item.player.soloYear,
    alone: item === onlyScorer,
    fireworks: item === star,
    rank: order + 1,
    id: item.player.id,
  }));
}

function fireworkHTML(kind) {
  const rays = [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330];
  return `<i class="firework ${kind}" aria-hidden="true">${rays.map((deg) => `<b style="--a:${deg}deg"></b>`).join('')}</i>`;
}

const SALVO_SPOTS = {
  both: [
    { x: 50, y: 0, delay: 0 },
    { x: 14, y: -10, delay: 0.38 },
    { x: 86, y: -10, delay: 0.58 },
    { x: 50, y: -42, delay: 1.02 },
    { x: 32, y: 18, delay: 1.36 },
  ],
  double: [
    { x: 50, y: 8, delay: 0.14 },
    { x: 4, y: 0, delay: 0.46 },
    { x: 96, y: 0, delay: 0.7 },
    { x: 24, y: -34, delay: 1.08 },
    { x: 76, y: -28, delay: 1.4 },
  ],
  alone: [
    { x: 50, y: -14, delay: 0.24 },
    { x: 20, y: 14, delay: 0.56 },
    { x: 80, y: 14, delay: 0.82 },
    { x: 38, y: -46, delay: 1.16 },
    { x: 66, y: -20, delay: 1.48 },
  ],
};

function sparkHTML(kind, spot, rays, travelAt) {
  const sparks = rays.map((deg, index) => {
    const delay = (spot.delay + (index % 8) * 0.04).toFixed(2);
    return `<b style="--a:${deg}deg;--d:${Math.round(travelAt(index) / 2)}px;animation-delay:${delay}s"></b>`;
  }).join('');
  return `<i class="firework big ${kind}" style="left:${spot.x}%;top:${Math.round(spot.y / 2)}px" aria-hidden="true">${sparks}</i>`;
}

function salvoHTML(kind, count) {
  const outer = [0, 15, 30, 45, 60, 75, 90, 105, 120, 135, 150, 165, 180, 195, 210, 225, 240, 255, 270, 285, 300, 315, 330, 345];
  const inner = [10, 40, 70, 100, 130, 160, 190, 220, 250, 280, 310, 340];
  const bursts = SALVO_SPOTS[kind].slice(0, count).flatMap((spot) => [
    sparkHTML(kind, spot, outer, (index) => 170 + (index % 6) * 32),
    sparkHTML(kind, spot, inner, (index) => 80 + (index % 4) * 22),
  ]).join('');
  return `<span class="salvo ${kind}">${bursts}</span>`;
}

function bigShowHTML(pin) {
  if (pin.kind === 'answer') return '';
  const shows = [];
  if (pin.artistPoints > 0 && pin.yearPoints > 0) shows.push(salvoHTML('both', 4));
  const doubles = (pin.soloArtist ? 1 : 0) + (pin.soloYear ? 1 : 0);
  if (doubles) shows.push(salvoHTML('double', doubles === 2 ? 5 : 3));
  if (pin.alone) shows.push(salvoHTML('alone', 4));
  return shows.join('');
}

function pointMark(points, doubled) {
  const n = Number(points) || 0;
  if (n <= 0) return '';
  return doubled ? `2×${n / 2}` : String(n);
}

function pinLine(text, mark, markName) {
  const score = mark ? `<b class="pin-mark" data-mark="${markName}">${esc(mark)}</b>` : '';
  return `<span class="pin-line" data-line="${markName}"><em>${esc(text)}</em>${score}</span>`;
}

function pinHTML(pin) {
  const yearText = pin.yearLabel || (pin.year == null ? 'No year' : String(pin.year));
  const artistMark = pin.kind === 'answer' ? '' : pointMark(pin.artistPoints, pin.soloArtist);
  const yearMark = pin.kind === 'answer' ? '' : pointMark(pin.yearPoints, pin.soloYear);
  const fire = pin.fireworks
    ? ` data-fire="1" data-artist-points="${pin.artistPoints}" data-year-points="${pin.yearPoints}" data-solo-artist="${pin.soloArtist ? 1 : 0}" data-solo-year="${pin.soloYear ? 1 : 0}" data-alone="${pin.alone ? 1 : 0}"`
    : '';
  const who = pin.id ? ` data-player="${esc(pin.id)}"` : '';
  return `<article class="pin ${pin.kind}"${who} data-year="${pin.year == null ? '' : pin.year}" data-rank="${pin.rank}" data-gained="${pin.gained || 0}"${fire}>
    <strong>${esc(pin.title)}</strong>
    ${pinLine(pin.line, artistMark, 'artist')}
    ${pinLine(yearText, yearMark, 'year')}
  </article>`;
}

function layoutPins() {
  const stage = document.querySelector('.poster-stage');
  if (!stage) return;
  const pins = [...stage.querySelectorAll('.pin')];
  if (!pins.length) return;
  const bar = stage.querySelector('.poster-bar');
  const width = stage.clientWidth;
  const height = Math.max(120, stage.clientHeight - (bar ? bar.offsetHeight : 0));
  const gap = 6;
  const boxes = pins.map((pin) => ({
    pin,
    w: pin.offsetWidth,
    h: pin.offsetHeight,
    year: pin.dataset.year === '' ? null : Number(pin.dataset.year),
    rank: Number(pin.dataset.rank),
  })).sort((a, b) => a.rank - b.rank);
  const placed = [];
  let open = 0;
  for (const box of boxes) {
    const hasYear = box.year != null;
    let idealX;
    let idealY;
    if (hasYear) {
      idealX = ((box.year - 1950) / 80) * width - box.w / 2;
      idealY = height * 0.36;
    } else if (box.rank === 0) {
      idealX = width / 2 - box.w / 2;
      idealY = height * 0.36;
    } else {
      idealX = width / 2 - box.w / 2 + open * (box.w + gap);
      idealY = height - box.h - 4;
      open += 1;
    }
    const spot = nearestPinSpot(idealX, idealY, box, placed, width, height, gap, Math.round(stage.clientHeight * 0.08));
    box.x = spot.x;
    box.y = spot.y;
    placed.push(box);
    box.pin.style.left = `${spot.x}px`;
    box.pin.style.top = `${spot.y}px`;
  }
}

function nearestPinSpot(idealX, idealY, box, placed, width, height, gap, minY) {
  const maxX = Math.max(0, width - box.w);
  const maxY = Math.max(0, height - box.h);
  const top = Math.min(Math.max(0, minY || 0), maxY);
  const clamp = (value, lo, hi) => Math.max(lo, Math.min(hi, value));
  const ix = clamp(idealX, 0, maxX);
  const iy = clamp(idealY, top, maxY);
  const step = 12;
  const hits = (x, y) => placed.some((other) => x < other.x + other.w + gap
    && x + box.w + gap > other.x
    && y < other.y + other.h + gap
    && y + box.h + gap > other.y);
  let best = null;
  const reach = Math.ceil(Math.max(width, height) / step);
  for (let yStep = -reach; yStep <= reach; yStep++) {
    for (let xStep = -reach; xStep <= reach; xStep++) {
      const x = clamp(ix + xStep * step, 0, maxX);
      const y = clamp(iy + yStep * step, top, maxY);
      if (hits(x, y)) continue;
      const dist = Math.hypot((x - ix) * 2.6, y - iy);
      if (!best || dist < best.dist) best = { x, y, dist };
    }
  }
  return best || { x: ix, y: iy };
}

function musicLine(player, state) {
  if (state?.musicStyle === 'together') return '';
  if (player.test) return 'No songs';
  if (!player.sources.length) return 'No songs yet';
  return player.sources.map((source) => source.label).join(' · ');
}

function tableBlock(state) {
  if (state.musicStyle !== 'together') return '';
  const lists = state.tableSources || [];
  const rows = lists.length
    ? lists.map((source) => `
        <div class="row">
          <span>${esc(source.label)} · ${source.count}</span>
          ${state.you.role === 'player' ? `<button type="button" class="ghost tiny" data-act="remove-source" data-id="${esc(source.id)}">Remove</button>` : ''}
        </div>`).join('')
    : '<p class="muted">No lists yet</p>';
  return `<div class="table-lists"><p class="muted">Lists for the table</p>${rows}</div>`;
}

function lobbyRoster(state) {
  if (!state.players.length && state.musicStyle !== 'together') return '<p class="muted">Waiting for players…</p>';
  const shared = tableBlock(state);
  if (state.you.role === 'host') {
    const people = state.players.map((player) => {
      const line = musicLine(player, state);
      return `
      <p class="screen-player">
        <strong>${esc(player.avatar || '🎤')} ${esc(player.name)}</strong>
        ${line ? `<span class="muted">${esc(line)}</span>` : ''}
      </p>`;
    }).join('');
      return shared + people;
  }
  const people = state.players.map((player) => {
    const line = musicLine(player, state);
    const mine = !player.test && state.you.playerId === player.id;
    const sources = player.sources.map((source) => `
      <div class="row">
        <span>${esc(source.label)} · ${source.count}</span>
        ${mine ? `<button type="button" class="ghost tiny" data-act="remove-source" data-id="${esc(source.id)}" data-player="${esc(player.id)}">Remove</button>` : ''}
      </div>`).join('');
    return `
      <article class="person">
        <header>
          <strong>${esc(player.avatar || '🎤')} ${esc(player.name)}</strong>${player.test ? ' <span class="muted">test</span>' : ''}
          ${running(state) ? `<button type="button" class="ghost tiny" data-act="kick" data-id="${esc(player.id)}">Remove</button>` : ''}
        </header>
        ${sources ? '' : (line ? `<p class="muted">${esc(line)}</p>` : '')}
        ${sources}
      </article>`;
  }).join('');
  return shared + people;
}

function scoreList(state) {
  return state.players.map((player, index) => `
    <li class="${index === 0 && player.score > 0 ? 'lead' : ''}">
      <span><strong>${esc(player.avatar || '🎤')} ${esc(player.name)}</strong>${state.phase === 'round' && player.ready ? ' · ready' : ''}</span>
      <b>${player.score}${player.gained ? ` <em>+${player.gained}</em>` : ''}</b>
    </li>`).join('');
}

function patch(state) {
  const status = document.getElementById('status') || document.getElementById('home-error');
  if (status) status.textContent = localNotice || state.status || '';
  const roster = document.getElementById('roster');
  if (roster) roster.innerHTML = lobbyRoster(state);
  const board = document.getElementById('board');
  if (board) board.innerHTML = scoreList(state);
  const fair = document.getElementById('fair');
  const together = state.musicStyle === 'together';
  if (fair) {
    fair.textContent = together
      ? 'The lists belong to the table. Each list comes up at a steady rate.'
      : (state.catchUp
        ? 'Players who are behind hear their own songs more often.'
        : 'Each player picks one list.');
  }
  const pool = document.getElementById('pool');
  const musicReady = together
    ? (state.tableSources || []).length > 0
    : state.players.some((player) => !player.test && player.sources.length);
  if (pool) {
    pool.textContent = musicReady
      ? `${state.songCount} songs in the draw. ${answerRule(state)}. Win: ${winText(state.win)}.`
      : `${together ? 'Add at least one list.' : 'At least one player needs to add songs.'} Win: ${winText(state.win)}.`;
  }
  const rules = document.getElementById('rules');
  if (rules) rules.textContent = `${winText(state.win)} · ${answerRule(state)} · ${together ? 'Lists together' : 'One list each'}`;
  const join = document.getElementById('join-line');
  if (join) {
    const link = bestLink(state);
    join.textContent = link;
    const canvas = document.getElementById('join-qr');
    if (canvas && link && canvas.dataset.link !== link) {
      canvas.dataset.link = link;
      paintQr(canvas, link);
    }
  }
  const race = document.getElementById('race');
  if (race && (state.phase === 'round' || state.phase === 'arming')) race.innerHTML = raceHTML(state);
  document.querySelectorAll('[data-act="avatar"]').forEach((btn) => {
    const mine = btn.dataset.avatar === state.you?.avatar;
    const taken = (state.players || []).some((player) => player.avatar === btn.dataset.avatar && player.id !== state.you?.playerId);
    btn.disabled = taken;
    btn.classList.toggle('on', mine);
  });
  const start = document.getElementById('start');
  if (start) start.disabled = !musicReady;
  document.querySelectorAll('[data-act="music-style"]').forEach((btn) => {
    btn.classList.toggle('on', (state.musicStyle === 'together' ? 'together' : 'own') === btn.dataset.style);
  });
  const hint = document.getElementById('music-hint');
  if (hint) {
    hint.textContent = together
      ? 'Add as many lists as you like, even more than there are players. Tap a list again to take it off.'
      : 'Pick one. Each player brings their own.';
  }
  document.querySelectorAll('[data-act="add-pack"]').forEach((btn) => {
    const mine = state.players.find((player) => player.id === state.you?.playerId);
    const packs = together ? (state.tableSources || []) : (mine?.sources || []);
    btn.classList.toggle('on', packs.some((source) => source.packId === btn.dataset.pack));
  });
  const choice = document.getElementById('music-choice');
  if (choice && choice.textContent !== 'Loading that playlist…') {
    if (together) {
      const lists = state.tableSources || [];
      choice.textContent = lists.length ? lists.map((source) => source.label).join(' · ') : 'Nothing picked yet.';
    } else {
      const mine = state.players.find((player) => player.id === state.you?.playerId);
      const source = mine?.sources?.[0];
      choice.textContent = source ? `${source.label} · ${source.count} songs` : 'Nothing picked yet.';
    }
  }
  const winNow = document.getElementById('win-now');
  if (winNow) winNow.textContent = winHeadline(state.win);
  const winByValue = new Map((state.wins || []).map((win) => [`${win.type}:${Number(win.value)}`, win]));
  document.querySelectorAll('[data-act="win"]').forEach((btn) => {
    const win = winByValue.get(`${btn.dataset.type}:${Number(btn.dataset.value)}`);
    if (win) btn.textContent = winChoice(win);
    btn.classList.toggle('on', btn.dataset.type === state.win.type && Number(btn.dataset.value) === Number(state.win.value));
  });
  document.querySelectorAll('[data-act="answer-style"]').forEach((btn) => {
    const on = state.typeArtists ? btn.dataset.style === 'type' : btn.dataset.style === 'list';
    btn.classList.toggle('on', on);
  });
  const listSize = document.getElementById('list-size');
  if (listSize) listSize.hidden = !!state.typeArtists;
  const answerNote = document.getElementById('answer-note');
  if (answerNote) answerNote.hidden = !state.typeArtists;
  document.querySelectorAll('[data-act="artist-options"]').forEach((btn) => {
    btn.classList.toggle('on', Number(btn.dataset.count) === Number(state.artistOptionCount));
  });
  const who = document.getElementById('who');
  if (who) {
    const html = state.players.map((player) => `<option value="${esc(player.id)}">${esc(player.name)}</option>`).join('');
    if (who.dataset.sig !== html) {
      const current = who.value;
      who.dataset.sig = html;
      who.innerHTML = html || '<option value="">Waiting for a player</option>';
      if ([...who.options].some((option) => option.value === current)) who.value = current;
    }
  }
  paintTimer(state);
  applyYearSkip(state);
}

function applyYearSkip(state) {
  if (state?.phase !== 'reveal' || !state.yearIgnored) return;
  document.querySelectorAll('.pin.answer [data-line="year"] em').forEach((node) => {
    node.textContent = 'Year skipped';
  });
  const byId = new Map((state.players || []).map((player) => [player.id, player]));
  document.querySelectorAll('.pin[data-player]').forEach((pin) => {
    const player = byId.get(pin.dataset.player);
    if (!player) return;
    pin.querySelector('[data-mark="year"]')?.remove();
    const gained = Number(player.gained) || 0;
    pin.dataset.gained = String(gained);
    pin.classList.toggle('hit', gained > 0);
    pin.classList.toggle('miss', gained <= 0);
  });
  document.getElementById('ignore-year')?.remove();
  document.querySelector('.year-caution')?.remove();
  const bar = document.querySelector('.poster-bar');
  if (bar && !bar.querySelector('.year-skipped')) {
    const note = document.createElement('p');
    note.className = 'muted year-skipped';
    note.textContent = 'Year not counted';
    bar.append(note);
  }
}

function paintTimer(state) {
  if (state && state.round !== answerRound) {
    answerRound = state.round;
    submittedKey = '';
    lockedPace = 0;
    draftedKey = '';
    artistDraftKey = '';
    yearDraftKey = '';
    artistPace = 0;
    yearPace = 0;
    artistDraftedAt = 0;
    yearDraftedAt = 0;
    sentKey = '';
    sendingKey = '';
    shownReady = false;
  }
  const node = document.querySelector('[data-timer]');
  const bar = document.querySelector('[data-bar]');
  if (!node || !state.roundEndsAt) return;
  const left = state.roundEndsAt - state.serverNow - (Date.now() - state.receivedAt);
  const seconds = Math.max(0, Math.ceil(left / 1000));
  node.textContent = `0:${String(seconds).padStart(2, '0')}`;
  node.classList.toggle('low', seconds <= 8);
  if (bar) bar.style.width = `${Math.max(0, Math.min(100, (left / (state.roundSec * 1000)) * 100))}%`;
  if (document.getElementById('guess-note')) paintChoice();
  paintSubmissions();
  const goal = document.querySelector('.race-goal');
  if (goal) goal.textContent = goalText(state);
  if (state.you?.role === 'player' && state.phase === 'round' && left <= 300) sendAnswer(true);
}

function hearingClip(state) {
  return !!state && state.you?.role === 'host' && (state.phase === 'arming' || state.phase === 'round' || state.phase === 'reveal');
}

function clipShouldContinue() {
  if (stoppingAudio || !hearingClip(latest) || !currentAudio) return false;
  if (latest.audio && currentAudio !== latest.audio.url) return false;
  if (Number.isFinite(music.duration) && music.duration < 2) return false;
  return true;
}

function placeClip() {
  const seek = latest?.audio?.seek;
  if (!(Number.isFinite(music.duration) && music.duration > 1)) return false;
  const target = seek && music.duration > 40
    ? Math.min(music.duration * 0.3, Math.max(0, music.duration - 32))
    : 0;
  if (Math.abs(music.currentTime - target) < 0.3) return false;
  music.currentTime = target;
  return true;
}

function cueClip() {
  let seeking = false;
  try { seeking = placeClip(); } catch { /* Play from the start if seeking is refused. */ }
  if (seeking && music.seeking) {
    clipOpening = true;
    const start = () => playClip();
    music.addEventListener('seeked', start, { once: true });
    setTimeout(() => {
      music.removeEventListener('seeked', start);
      if (clipOpening) playClip();
    }, 700);
    return;
  }
  playClip();
}

function playClip() {
  clipOpening = false;
  music.play().then(() => {
    startViz();
    localNotice = '';
    if (latest?.phase === 'arming' && !music.seeking) arm(latest.round);
    if (latest) patch(latest);
  }).catch(() => {
    localNotice = 'Touch the screen once so the music can play.';
    if (latest?.phase === 'arming') arm(latest.round);
    if (latest) patch(latest);
  });
}

function wakeSound() {
  if (viz.ctx?.state === 'suspended') viz.ctx.resume();
}

function restartClip() {
  if (!clipShouldContinue()) return;
  wakeSound();
  music.loop = true;
  music.volume = volumeFor(latest);
  cueClip();
}

function stopClip() {
  if (!currentAudio && !music.getAttribute('src')) return;
  stoppingAudio = true;
  music.loop = false;
  music.pause();
  music.removeAttribute('src');
  music.load();
  currentAudio = '';
  clipOpening = false;
  stoppingAudio = false;
}

function syncAudio(state) {
  const keep = hearingClip(state) && (state.audio || currentAudio);
  if (!keep) {
    stopClip();
    return;
  }
  wakeSound();
  music.loop = true;
  music.volume = volumeFor(state);
  if (state.audio && currentAudio !== state.audio.url) {
    currentAudio = state.audio.url;
    clipOpening = true;
    music.src = state.audio.url;
    music.onloadedmetadata = () => {
      if (currentAudio !== state.audio.url) return;
      cueClip();
    };
    return;
  }
  if (music.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && (music.ended || music.paused)) restartClip();
}

music.addEventListener('ended', restartClip);
music.addEventListener('pause', () => {
  if (stoppingAudio || music.ended || clipOpening || music.seeking) return;
  if (!clipShouldContinue()) return;
  wakeSound();
  music.loop = true;
  music.play().then(() => startViz()).catch(() => {});
});

function arm(round) {
  const clip = latest?.audio?.url || '';
  if (!clip || armedClip === clip) return;
  armedClip = clip;
  post('/api/arm', { token: myToken(), round }).catch((err) => {
    if (armedClip === clip) armedClip = '';
    localNotice = err.message;
    if (latest) patch(latest);
  });
}

music.addEventListener('playing', () => {
  if (clipOpening || music.seeking) return;
  if (!latest || latest.phase !== 'arming' || latest.you?.role !== 'host') return;
  if (!latest.audio || currentAudio !== latest.audio.url) return;
  arm(latest.round);
});

let submittedKey = '';
let sendingKey = '';
let lockedPace = 0;
let draftedKey = '';
let artistDraftKey = '';
let yearDraftKey = '';
let artistPace = 0;
let yearPace = 0;
let artistDraftedAt = 0;
let yearDraftedAt = 0;
let sentKey = '';
let answerRound = -1;

function paceNow() {
  if (!latest?.roundEndsAt) return 30;
  const left = latest.roundEndsAt - latest.serverNow - (Date.now() - (latest.receivedAt || Date.now()));
  const seconds = Math.max(0, Math.min(Number(latest.roundSec) || 30, Math.ceil(left / 1000)));
  return 30 + seconds;
}

function bankedPace(secondsLeft, roundSec) {
  const seconds = Math.max(0, Math.min(Number(roundSec) || 30, Math.ceil(Number(secondsLeft) || 0)));
  return 30 + seconds;
}

function choiceKey() {
  return `${draft.artist || ''}|${yearTouched ? draft.year ?? '' : ''}`;
}

function sendAnswer(automatic) {
  if (!latest || latest.phase !== 'round') return;
  const key = choiceKey();
  const empty = !draft.artist && !(yearTouched && draft.year != null);
  if (empty) {
    if (!automatic) {
      localNotice = 'Choose an artist or a year first.';
      if (latest) patch(latest);
    }
    return;
  }
  if (automatic && (key === submittedKey || key === sendingKey)) return;
  sendingKey = key;
  const round = latest.round;
  post('/api/answer', {
    token: myToken(),
    artist: draft.artist,
    year: yearTouched ? draft.year : null,
    lock: true,
  }).then(() => {
    if (latest?.round === round) {
      submittedKey = key;
      lockedPace = artistPace || yearPace;
    }
    if (sendingKey === key) sendingKey = '';
    paintChoice();
  }).catch((err) => {
    if (sendingKey === key) sendingKey = '';
    localNotice = err.message;
    if (latest) patch(latest);
  });
}

function choiceReady() {
  return !!(draft.artist && yearTouched && draft.year != null);
}

function guessParts() {
  return (draft.artist ? 1 : 0) + (yearTouched && draft.year != null ? 1 : 0);
}

function answerSentence(artist, year, artistPoints, yearPoints, settled) {
  const bit = (label, points) => `${label} for ${points} point${Number(points) === 1 ? '' : 's'}`;
  const bits = [];
  if (artist) bits.push(bit(artist, artistPoints));
  if (year != null && year !== '') bits.push(bit(String(year), yearPoints));
  if (!bits.length) return '';
  const line = bits.join(' and ');
  return settled ? `Submitted ${line}` : line;
}

function guessSettled(guess, now = Date.now()) {
  if (guess?.artistOffer == null || guess?.yearOffer == null) return false;
  const artistAt = Number(guess.artistChangedAt) || 0;
  const yearAt = Number(guess.yearChangedAt) || 0;
  return artistAt > 0 && yearAt > 0 && now - artistAt >= 5000 && now - yearAt >= 5000;
}

function submissionText(guess, now = Date.now()) {
  if (!guess) return '';
  const artist = guess.artistOffer != null;
  const year = guess.yearOffer != null;
  if (artist && year) return guessSettled(guess, now) ? 'Ready' : 'Submitted';
  if (artist) return 'Artist';
  if (year) return 'Year';
  return '';
}

function submissionHTML(player) {
  const guess = player.guess;
  if (!guess) return '<p class="submission waiting">Still choosing</p>';
  const settled = guessSettled(guess);
  const artistAt = guess.artistChangedAt || '';
  const yearAt = guess.yearChangedAt || '';
  const artistOffer = guess.artistOffer == null ? '' : guess.artistOffer;
  const yearOffer = guess.yearOffer == null ? '' : guess.yearOffer;
  return `<p class="submission${settled ? ' settled' : ''}" data-artist-offer="${artistOffer}" data-year-offer="${yearOffer}" data-artist-at="${artistAt}" data-year-at="${yearAt}">${esc(submissionText(guess))}</p>`;
}

function paintSubmissions() {
  document.querySelectorAll('.racer .submission[data-artist-at], .racer .submission[data-year-at]').forEach((node) => {
    const guess = {
      artistOffer: node.dataset.artistOffer === '' ? null : Number(node.dataset.artistOffer),
      yearOffer: node.dataset.yearOffer === '' ? null : Number(node.dataset.yearOffer),
      artistChangedAt: Number(node.dataset.artistAt) || 0,
      yearChangedAt: Number(node.dataset.yearAt) || 0,
    };
    const settled = guessSettled(guess);
    const text = submissionText(guess);
    node.classList.toggle('settled', settled);
    if (node.textContent !== text) node.textContent = text;
    node.closest('.racer')?.classList.toggle('in', settled);
  });
}

function noteDraft() {
  const artistKey = draft.artist || '';
  const yearKey = yearTouched && draft.year != null ? String(draft.year) : '';
  if (artistKey !== artistDraftKey) {
    artistDraftKey = artistKey;
    artistPace = artistKey ? paceNow() : 0;
    artistDraftedAt = artistKey ? Date.now() : 0;
  }
  if (yearKey !== yearDraftKey) {
    yearDraftKey = yearKey;
    yearPace = yearKey ? paceNow() : 0;
    yearDraftedAt = yearKey ? Date.now() : 0;
  }
}

function paintChoice() {
  const note = document.getElementById('guess-note');
  noteDraft();
  if (!note) {
    syncReady();
    return;
  }
  const parts = guessParts();
  const artist = draft.artist || '';
  const year = yearTouched && draft.year != null ? draft.year : null;
  const complete = !!(artist && year != null);
  const quiet = (at) => !!(at && Date.now() - at >= 5000);
  const settled = complete && quiet(artistDraftedAt) && quiet(yearDraftedAt);
  note.classList.toggle('settled', settled);
  if (!parts) note.textContent = 'Your answer shows here.';
  else if (settled) note.textContent = answerSentence(artist, year, artistPace, yearPace, true);
  else {
    const live = answerSentence(artist, year, artistPace, yearPace, false);
    if (!artist) note.textContent = `${live}. Pick an artist too.`;
    else if (year == null) note.textContent = `${live}. Move the year too.`;
    else note.textContent = live;
  }
  syncReady();
}

let shownReady = false;

function syncReady() {
  if (!latest || latest.phase !== 'round' || latest.you?.role !== 'player') return;
  if (latest.round !== answerRound) return;
  const key = choiceKey();
  if (key === sentKey) return;
  sentKey = key;
  shownReady = choiceReady();
  const hasYear = yearTouched && draft.year != null;
  post('/api/answer', {
    token: myToken(),
    artist: draft.artist,
    year: hasYear ? draft.year : null,
    lock: false,
    preview: true,
  }).catch(() => {
    setTimeout(() => {
      if (sentKey === key) sentKey = '';
    }, 2000);
  });
}

function setYear(year) {
  const number = Math.round(Number(year));
  if (!Number.isInteger(number)) return;
  yearTouched = true;
  draft.year = Math.min(2026, Math.max(1950, number));
  const label = document.getElementById('year-label');
  const range = document.getElementById('year');
  if (label) label.textContent = String(draft.year);
  if (range) range.value = String(draft.year);
  paintChoice();
}

const AUDIO_FILE = /\.(mp3|m4a|aac|mp4|flac|ogg|opus|wav|webm)$/i;
const GENERIC_DIR = /^(music|songs|audio|mp3|m4a|downloads?|dcim|sdcard|storage|emulated|0|internal storage|podcasts|favourites?|favorites|my music|playlists?|documents|bluetooth|ringtones?|notifications?|alarms?|recordings?)$/i;

function yearIn(value) {
  const match = String(value ?? '').match(/\b(19|20)\d{2}\b/);
  if (!match) return null;
  const year = parseInt(match[0], 10);
  return year >= 1940 && year <= 2030 ? year : null;
}

function cleanBase(name) {
  return name.replace(/\.[^.]+$/, '').replace(/_temp$/i, '').replace(/\s+/g, ' ').trim();
}

function fromFileName(relative) {
  const parts = String(relative || '').split(/[/\\]/).filter(Boolean);
  const file = parts.pop() || '';
  let base = cleanBase(file);
  const year = yearIn(base);
  base = base.replace(/\((19|20)\d{2}\)/g, ' ').replace(/\s+/g, ' ').trim();
  const numbered = /^\d{1,3}[\s.\-_]+/.test(base);
  base = base.replace(/^\d{1,3}[\s.\-_]+/, '');
  const split = base.split(/\s+-\s+/);
  if (split.length >= 2 && split[0].trim() && split.slice(1).join(' - ').trim()) {
    return { artist: split[0].trim(), title: split.slice(1).join(' - ').trim(), year };
  }
  const dirs = parts.filter((dir) => dir && !GENERIC_DIR.test(dir));
  let artist = '';
  if (numbered && dirs.length >= 2) artist = dirs[dirs.length - 2];
  else if (dirs.length) artist = dirs[dirs.length - 1];
  return { artist, title: base, year };
}

function indexOfBytes(bytes, marker, from) {
  outer: for (let i = from; i <= bytes.length - marker.length; i++) {
    for (let j = 0; j < marker.length; j++) if (bytes[i + j] !== marker[j]) continue outer;
    return i;
  }
  return -1;
}

function textFromFrame(bytes) {
  if (!bytes.length) return '';
  const enc = bytes[0];
  const data = bytes.subarray(1);
  const latin = () => new TextDecoder('latin1').decode(data).replace(/\0/g, '').trim();
  if (enc === 0) return latin();
  if (enc === 3) return new TextDecoder('utf-8').decode(data).replace(/\0/g, '').trim();
  let start = 0;
  let little = enc !== 2;
  if (data[0] === 0xff && data[1] === 0xfe) { little = true; start = 2; }
  else if (data[0] === 0xfe && data[1] === 0xff) { little = false; start = 2; }
  const slice = data.subarray(start);
  if (little) return new TextDecoder('utf-16le').decode(slice).replace(/\0/g, '').trim();
  const swapped = new Uint8Array(slice.length - (slice.length % 2));
  for (let i = 0; i < swapped.length; i += 2) {
    swapped[i] = slice[i + 1];
    swapped[i + 1] = slice[i];
  }
  return new TextDecoder('utf-16le').decode(swapped).replace(/\0/g, '').trim();
}

function tagsFromBuffer(buffer) {
  const bytes = new Uint8Array(buffer);
  const out = { title: '', artist: '', year: null };
  if (bytes.length >= 10 && String.fromCharCode(bytes[0], bytes[1], bytes[2]) === 'ID3') {
    const version = bytes[3];
    let offset = 10;
    const end = Math.min(bytes.length, 10 + (((bytes[6] & 0x7f) << 21) | ((bytes[7] & 0x7f) << 14) | ((bytes[8] & 0x7f) << 7) | (bytes[9] & 0x7f)));
    while (offset + 10 < end) {
      if (bytes[offset] === 0) break;
      const id = String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
      if (!/^[A-Z0-9]{4}$/.test(id)) break;
      const size = version >= 4
        ? ((bytes[offset + 4] & 0x7f) << 21) | ((bytes[offset + 5] & 0x7f) << 14) | ((bytes[offset + 6] & 0x7f) << 7) | (bytes[offset + 7] & 0x7f)
        : (bytes[offset + 4] << 24) | (bytes[offset + 5] << 16) | (bytes[offset + 6] << 8) | bytes[offset + 7];
      offset += 10;
      if (size <= 0 || offset + size > bytes.length) break;
      const frame = bytes.subarray(offset, offset + size);
      offset += size;
      if (id === 'TIT2') out.title = textFromFrame(frame);
      else if (id === 'TPE1') out.artist = textFromFrame(frame);
      else if (id === 'TYER' || id === 'TDRC') out.year = yearIn(textFromFrame(frame));
    }
  }
  if (!out.title || !out.artist) {
    const nam = indexOfBytes(bytes, [0xa9, 0x6e, 0x61, 0x6d], 0);
    const art = indexOfBytes(bytes, [0xa9, 0x41, 0x52, 0x54], 0);
    const day = indexOfBytes(bytes, [0xa9, 0x64, 0x61, 0x79], 0);
    const ilst = (at) => {
      if (at < 0) return '';
      const dataAt = indexOfBytes(bytes, [0x64, 0x61, 0x74, 0x61], at);
      if (dataAt < 0 || dataAt > at + 80 || dataAt < 4) return '';
      const size = new DataView(bytes.buffer, bytes.byteOffset + dataAt - 4, 4).getUint32(0);
      const start = dataAt + 12;
      const stop = Math.min(dataAt - 4 + size, bytes.length);
      if (stop <= start || size > 4000) return '';
      return new TextDecoder('utf-8').decode(bytes.subarray(start, stop)).replace(/\0/g, '').trim();
    };
    out.title = out.title || ilst(nam);
    out.artist = out.artist || ilst(art);
    out.year = out.year || yearIn(ilst(day));
  }
  return out;
}

function pause() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function note(text) {
  localNotice = text;
  const status = document.getElementById('status') || document.getElementById('home-error');
  if (status) status.textContent = text;
  else if (latest) patch(latest);
}

async function tagsOf(file) {
  try {
    const prefix = new Uint8Array(await file.slice(0, 10).arrayBuffer());
    let headLen = 32 * 1024;
    if (prefix.length >= 10 && String.fromCharCode(prefix[0], prefix[1], prefix[2]) === 'ID3') {
      const tagSize = ((prefix[6] & 0x7f) << 21) | ((prefix[7] & 0x7f) << 14) | ((prefix[8] & 0x7f) << 7) | (prefix[9] & 0x7f);
      headLen = Math.min(48 * 1024, 10 + tagSize);
    }
    const tags = tagsFromBuffer(await file.slice(0, headLen).arrayBuffer());
    if (tags.title || tags.artist || tags.year) return tags;
    const size = file.size || 0;
    if (size >= 128) {
      const tail = new Uint8Array(await file.slice(size - 128, size).arrayBuffer());
      if (String.fromCharCode(tail[0], tail[1], tail[2]) === 'TAG') {
        const text = (start, end) => new TextDecoder('latin1').decode(tail.subarray(start, end)).replace(/\0.*$/s, '').trim();
        return { title: text(3, 33), artist: text(33, 63), year: yearIn(text(93, 97)) };
      }
    }
  } catch {
    return { title: '', artist: '', year: null };
  }
  return { title: '', artist: '', year: null };
}

async function ingestFiles(list) {
  const wanted = 50;
  const total = list.length;
  const songs = [];
  const used = new Set();
  let folderName = '';
  let looks = 0;
  const maxLooks = Math.min(total, wanted * 12);
  note(`Picking 50 songs from ${total} files…`);
  await pause();
  while (songs.length < wanted && used.size < total && looks < maxLooks) {
    looks += 1;
    const index = Math.floor(Math.random() * total);
    if (used.has(index)) continue;
    used.add(index);
    const file = list[index];
    const name = file?.name || '';
    if (!AUDIO_FILE.test(name)) continue;
    const relative = file.webkitRelativePath || name;
    if (!folderName && /[/\\]/.test(relative)) folderName = relative.split(/[/\\]/)[0];
    const song = fromFileName(relative);
    if (!song.artist || !song.title) continue;
    songs.push(song);
    if ((songs.length % 10) === 0) {
      note(`${songs.length} of 50 songs`);
      await pause();
    }
  }
  const input = document.getElementById('folder-input');
  if (input) input.value = '';
  if (!songs.length) throw new Error('Could not find artist and title in those files.');
  const body = { token: myToken(), songs, label: folderName || 'This phone' };
  if (latest?.you?.role === 'host') body.playerId = document.getElementById('who')?.value;
  note(`Adding ${songs.length} songs…`);
  const result = await post('/api/music', body);
  note(result.note ? `${result.label}: ${result.count} songs. ${result.note}` : `Added ${result.count} songs.`);
}

function sampleSongs(songs, limit = 50) {
  if (songs.length <= limit) return songs.slice();
  const copy = songs.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, limit);
}

function extinfSong(display) {
  const text = String(display || '').trim();
  const attrs = {};
  const attr = /([a-zA-Z]+)\s*=\s*"([^"]*)"/g;
  let match;
  while ((match = attr.exec(text))) attrs[match[1].toLowerCase()] = match[2].trim();
  const visible = text.replace(/[a-zA-Z]+\s*=\s*"[^"]*"/g, ' ').replace(/\s+/g, ' ').trim();
  const year = yearIn(attrs.year || visible);
  let artist = attrs.artist || '';
  let title = attrs.title || '';
  if (!artist || !title) {
    const split = visible.split(/\s+-\s+/);
    if (split.length >= 2 && split[0].trim() && split.slice(1).join(' - ').trim()) {
      artist = artist || split[0].trim();
      title = title || split.slice(1).join(' - ').trim();
    } else if (!title) title = visible;
  }
  return { artist, title, year };
}

function parseM3u(text) {
  let playlist = '';
  let pending = null;
  const songs = [];
  for (const raw of String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#')) {
      const named = line.match(/^#PLAYLIST:(.*)$/i);
      if (named) playlist = named[1].trim();
      const info = line.match(/^#EXTINF:[^,]*,(.*)$/i);
      if (info) pending = extinfSong(info[1]);
      continue;
    }
    const target = line.split('?')[0];
    const fromPath = /^https?:/i.test(target) ? { artist: '', title: '', year: null } : fromFileName(target);
    const song = {
      artist: (pending?.artist || fromPath.artist || '').slice(0, 200),
      title: (pending?.title || fromPath.title || '').slice(0, 200),
      year: pending?.year || fromPath.year || null,
    };
    const absolute = /^([a-zA-Z]:[\\/]|\\\\|\/)/.test(target) && AUDIO_FILE.test(target);
    if (isScreen() && absolute) song.path = target;
    pending = null;
    if (!song.artist || !song.title) continue;
    songs.push(song);
  }
  return { playlist, songs };
}

async function ingestM3u(file) {
  const parsed = parseM3u(await file.text());
  const songs = sampleSongs(parsed.songs, 400);
  const input = document.getElementById('m3u-input');
  if (input) input.value = '';
  if (!songs.length) throw new Error('That playlist has no songs with an artist and a title.');
  const name = (parsed.playlist || String(file.name || 'Playlist').replace(/\.m3u8?$/i, '')).trim().slice(0, 60) || 'Playlist';
  const body = { token: myToken(), songs, label: `Playlist: ${name}` };
  if (latest?.you?.role === 'host') body.playerId = document.getElementById('who')?.value;
  note(`Adding ${songs.length} songs…`);
  const result = await post('/api/music', body);
  note(result.note ? `${result.label}: ${result.count} songs. ${result.note}` : `Added ${result.count} songs.`);
}

function hookMusic() {
  if (viz.source) return viz.analyser;
  if (!viz.ctx || viz.ctx.state !== 'running') return null;
  viz.source = viz.ctx.createMediaElementSource(music);
  viz.analyser = viz.ctx.createAnalyser();
  viz.analyser.fftSize = 256;
  viz.source.connect(viz.analyser);
  viz.analyser.connect(viz.ctx.destination);
  return viz.analyser;
}

function startViz() {
  const canvas = document.getElementById('viz');
  if (!canvas) {
    cancelAnimationFrame(viz.frame);
    viz.frame = 0;
    return;
  }
  try {
    if (viz.ctx?.state === 'suspended') viz.ctx.resume().then(() => hookMusic());
    else hookMusic();
  } catch {
    viz.analyser = null;
  }
  if (!viz.frame) paintViz();
}

function levelAt(data, live, t, i, count) {
  const wave = 0.16 + 0.62 * Math.abs(Math.sin(t * (2.1 + (i % 7) * 0.08) + i * 0.55));
  if (!live || !data.length) return wave * 0.72;
  const idx = Math.min(data.length - 1, Math.floor((i / count) * data.length * 0.72));
  return Math.max(wave * 0.2, data[idx] / 255);
}

function stepNames(w, h, cx, cy, inner) {
  const layer = document.getElementById('float-names');
  if (!layer) return;
  const nodes = [...layer.children];
  const race = document.getElementById('race');
  const limit = Math.max(80, h - (race ? race.offsetHeight : 160) - 8);
  if (!viz.floaters || viz.floaters.length !== nodes.length || viz.floaters[0]?.node !== nodes[0]) {
    viz.floaters = nodes.map((node) => ({
      node,
      x: 16 + Math.random() * Math.max(24, w - 200),
      y: 16 + Math.random() * Math.max(24, limit - 40),
      vx: (32 + Math.random() * 50) * (Math.random() < 0.5 ? -1 : 1),
      vy: (20 + Math.random() * 40) * (Math.random() < 0.5 ? -1 : 1),
      width: 0,
    }));
  }
  const now = performance.now();
  const dt = Math.min(0.05, viz.namesAt ? (now - viz.namesAt) / 1000 : 0.016);
  viz.namesAt = now;
  const avoid = inner * 0.92;
  for (const item of viz.floaters) {
    if (!item.width) item.width = item.node.offsetWidth || 90;
    item.x += item.vx * dt;
    item.y += item.vy * dt;
    const dx = item.x + item.width / 2 - cx;
    const dy = item.y + 14 - cy;
    const dist = Math.hypot(dx, dy) || 1;
    if (dist < avoid) {
      item.x += (dx / dist) * (avoid - dist);
      item.y += (dy / dist) * (avoid - dist);
    }
    if (item.x < 10) { item.x = 10; item.vx = Math.abs(item.vx); }
    if (item.x > w - item.width - 10) { item.x = Math.max(10, w - item.width - 10); item.vx = -Math.abs(item.vx); }
    if (item.y < 10) { item.y = 10; item.vy = Math.abs(item.vy); }
    if (item.y > limit - 32) { item.y = Math.max(10, limit - 32); item.vy = -Math.abs(item.vy); }
    item.node.style.transform = `translate(${item.x}px, ${item.y}px)`;
  }
}

function paintViz() {
  const canvas = document.getElementById('viz');
  if (!canvas) {
    viz.frame = 0;
    viz.floaters = null;
    return;
  }
  const box = canvas.parentElement;
  const w = box.clientWidth;
  const h = box.clientHeight;
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const g = canvas.getContext('2d');
  const t = Date.now() / 1000;
  const colors = ['#f0a202', '#e05a62', '#40b0d6', '#7ec45c', '#c77dff'];
  const wash = g.createLinearGradient(0, 0, w, h);
  wash.addColorStop(0, `hsl(${Math.round((t * 16) % 360)} 62% 14%)`);
  wash.addColorStop(0.55, '#120814');
  wash.addColorStop(1, `hsl(${Math.round((t * 16 + 70) % 360)} 58% 18%)`);
  g.globalAlpha = 1;
  g.fillStyle = wash;
  g.fillRect(0, 0, w, h);
  const data = new Uint8Array(viz.analyser ? viz.analyser.frequencyBinCount : 0);
  if (viz.analyser) viz.analyser.getByteFrequencyData(data);
  let heard = 0;
  for (let i = 0; i < data.length; i++) heard = Math.max(heard, data[i]);
  const live = heard > 8;
  const race = document.getElementById('race');
  const raceH = race ? race.offsetHeight : 160;
  const cx = w / 2;
  const cy = Math.max(120, (h - raceH) * 0.46);
  const spokes = 72;
  const inner = Math.min(w, h) * 0.15;
  g.lineCap = 'round';
  g.shadowBlur = 16;
  for (let i = 0; i < spokes; i++) {
    const level = levelAt(data, live, t, i, spokes);
    const ang = (i / spokes) * Math.PI * 2 - Math.PI / 2;
    const len = 14 + level * Math.min(w, h) * 0.14;
    g.strokeStyle = colors[i % colors.length];
    g.shadowColor = colors[i % colors.length];
    g.lineWidth = Math.max(4, Math.min(w, h) * 0.006);
    g.beginPath();
    g.moveTo(cx + Math.cos(ang) * inner, cy + Math.sin(ang) * inner);
    g.lineTo(cx + Math.cos(ang) * (inner + len), cy + Math.sin(ang) * (inner + len));
    g.stroke();
  }
  const bars = 36;
  const base = h - raceH - 28;
  const span = Math.min(w * 0.72, 980);
  const barW = span / bars;
  const left = cx - span / 2;
  g.shadowBlur = 10;
  for (let i = 0; i < bars; i++) {
    const level = levelAt(data, live, t + 0.4, i, bars);
    const bh = 8 + level * Math.min(150, h * 0.16);
    const x = left + i * barW + 2;
    const width = Math.max(3, barW - 5);
    g.fillStyle = colors[i % colors.length];
    g.shadowColor = colors[i % colors.length];
    g.beginPath();
    g.roundRect(x, base - bh, width, bh, 4);
    g.fill();
    const room = (h - raceH) - (base + 8);
    if (room > 6) {
      g.globalAlpha = 0.45;
      g.beginPath();
      g.roundRect(x, base + 6, width, Math.min(bh * 0.45, room), 4);
      g.fill();
      g.globalAlpha = 1;
    }
  }
  g.shadowBlur = 0;
  stepNames(w, h, cx, cy, inner);
  viz.frame = requestAnimationFrame(paintViz);
}

const ARTIST_SHOW = 10;

function artistPieces(name) {
  const raw = String(name || '').trim();
  if (!raw) return [];
  let text = raw.replace(/\s*[([]\s*((?:featuring:?|feat\.?|ft\.?|with|vs\.?))\s+([^)\]]+)[)\]]/gi, ' $1 $2 ');
  text = text.replace(/\s+/g, ' ').trim();
  const featured = text.split(/\s*(?:\||\+)\s*|\s+(?:featuring:?|feat\.?|ft\.?|with|vs\.?)\s+/i)
    .map((part) => part.replace(/^(?:featuring:?|feat\.?|ft\.?)\s+/i, '').trim())
    .filter(Boolean);
  const pieces = [];
  for (const part of (featured.length ? featured : [raw])) {
    const slashed = part.includes('/') ? part.split('/').map((bit) => bit.trim()).filter(Boolean) : [part];
    const bits = slashed.length === 2 && slashed.every((bit) => bit.replace(/[^A-Za-z]/g, '').length <= 2) ? [part] : slashed;
    for (const bit of bits) {
      if (bit.includes(',') || /^(?:his|her|the|a|an)\b/i.test(bit.split(/\s+(?:&|and)\s+/i)[1] || '')) {
        pieces.push(bit);
        continue;
      }
      const joined = bit.split(/\s+(?:&|and|\bx)\s+/i).map((item) => item.trim()).filter(Boolean);
      pieces.push(...(joined.length ? joined : [bit]));
    }
  }
  return pieces.length ? pieces : [raw];
}

function artistBare(name) {
  return String(name || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’`´]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^the /, '');
}

function artistCompact(name) {
  return artistBare(name).replace(/ /g, '');
}

function preferLabel(prev, piece) {
  if (!prev) return piece;
  const prevBare = artistBare(prev);
  const nextBare = artistBare(piece);
  if (nextBare.length < prevBare.length) return piece;
  if (nextBare.length > prevBare.length) return prev;
  if (/^the\b/i.test(piece) && !/^the\b/i.test(prev)) return piece;
  return prev;
}

function searchKey(name) {
  return artistCompact(name).replace(/(.)\1+/g, '$1');
}

function goodArtistName(value) {
  const name = String(value || '').trim();
  if (name.length < 2 || name.length > 48) return false;
  if (/https?:|www\.|\.(?:jpe?g|png|gif|webp|svg|mp3|m4a)\b/i.test(name)) return false;
  if (/^\d+$/.test(name)) return false;
  const hyphens = (name.match(/-/g) || []).length;
  if (!name.includes(' ') && hyphens >= 2 && /\d/.test(name)) return false;
  if (!name.includes(' ') && hyphens >= 3) return false;
  return true;
}

function splitCombo(name) {
  const bits = String(name || '').split(/\s*,\s*/).map((part) => part.trim()).filter(Boolean);
  if (bits.length < 2) return [name];
  const multiWord = (part) => part.split(/\s+/).filter(Boolean).length >= 2;
  return bits.every(multiWord) ? bits : [name];
}

function covers(longer, shorter) {
  const host = artistBare(longer);
  const piece = artistBare(shorter);
  if (!piece || host === piece) return false;
  if (piece.replace(/ /g, '').length < 8) return false;
  return ` ${host} `.includes(` ${piece} `);
}

const SPLIT_NAME = /feat|ft\.|&|,|\/|\||\+|\bwith\b|\bvs\.?\b|\band\b|\bx\b/i;

function buildArtistIndex(names) {
  const found = new Map();
  const add = (piece) => {
    if (!goodArtistName(piece)) return;
    const key = artistCompact(piece);
    if (!key) return;
    found.set(key, preferLabel(found.get(key), piece));
  };
  for (const name of names) {
    for (const rawName of splitCombo(name)) {
      const raw = String(rawName);
      if (!SPLIT_NAME.test(raw)) {
        add(raw);
        continue;
      }
      const pieces = artistPieces(raw);
      for (const piece of (pieces.length ? pieces : [raw])) add(piece);
    }
  }
  return [...found.values()].map((label) => ({
    name: label,
    lower: label.toLowerCase(),
    key: searchKey(label),
  }));
}

function keepClosest(list, name, limit) {
  let at = list.length;
  for (let i = 0; i < list.length; i++) {
    if (name.localeCompare(list[i]) < 0) {
      at = i;
      break;
    }
  }
  if (list.length >= limit && at >= limit) return;
  list.splice(at, 0, name);
  if (list.length > limit) list.pop();
}

function narrowArtists(query, index) {
  const q = query.trim().toLowerCase();
  if (!q || !index?.length) return [];
  const qKey = searchKey(q);
  const limit = ARTIST_SHOW + 4;
  const prefix = [];
  const inside = [];
  for (const item of index) {
    if ((qKey && item.key.startsWith(qKey)) || item.lower.startsWith(q)) keepClosest(prefix, item.name, limit);
    else if ((qKey.length >= 2 && item.key.includes(qKey)) || item.lower.includes(q)) keepClosest(inside, item.name, limit);
  }
  const picked = [];
  const hidden = (name) => picked.some((other) => covers(name, other));
  for (const name of [...prefix, ...inside]) {
    if (picked.length >= ARTIST_SHOW) break;
    if (hidden(name)) continue;
    picked.push(name);
  }
  return picked;
}

function applyArtistFilter() {
  const find = document.getElementById('find');
  const note = document.getElementById('artist-note');
  if (!find) return;
  const query = find.value.toLowerCase().trim();
  const typed = !!latest?.typeArtists;
  if (typed) {
    const box = document.getElementById('artists');
    if (!latest.names) {
      if (box) box.innerHTML = '';
      if (note) note.textContent = 'Loading artists…';
      return;
    }
    if (!latest.namesIndex) latest.namesIndex = buildArtistIndex(latest.names);
    const matches = query ? narrowArtists(query, latest.namesIndex) : [];
    const shown = matches.slice(0, ARTIST_SHOW);
    if (box) {
      box.innerHTML = shown
        .map((name) => `<button type="button" class="${draft.artist === name ? 'sel' : ''}" data-artist="${esc(name)}">${esc(name)}</button>`).join('');
    }
    if (!note) return;
    if (!query) note.textContent = draft.artist ? `${draft.artist}. Type to change it.` : 'Type the artist. The closest names show up.';
    else if (!matches.length) note.textContent = 'No artist matches.';
    else if (matches.length > shown.length) note.textContent = `${matches.length} names match. Showing the closest.`;
    else note.textContent = '';
    return;
  }
  const buttons = [...document.querySelectorAll('[data-artist]')];
  buttons.forEach((btn) => {
    const hit = !query || btn.dataset.artist.toLowerCase().includes(query);
    btn.hidden = !!query && !hit;
  });
  if (note) note.textContent = '';
}

async function loadArtistNames() {
  if (!latest?.typeArtists || latest.phase !== 'round' || latest.names) return;
  const token = myToken();
  if (!token) return;
  const round = latest.round;
  const res = await fetch(`/api/artists?token=${encodeURIComponent(token)}`);
  if (!res.ok) return;
  const data = await res.json();
  if (!latest || latest.round !== round || !latest.typeArtists) return;
  const next = data.names || [];
  if (!latest.names || next.length !== latest.names.length) {
    latest.names = next;
    latest.namesIndex = null;
  }
  applyArtistFilter();
}

function bind() {
  layoutPins();
  startViz();
  startAwards();
  startScoreReveal();
  startPinReveal();
  if (!window.__pinResize) {
    window.__pinResize = () => layoutPins();
    window.addEventListener('resize', window.__pinResize);
  }
  const find = document.getElementById('find');
  if (find) {
    find.oninput = applyArtistFilter;
    find.onkeydown = (event) => {
      if (event.key !== 'Enter') return;
      const visible = [...document.querySelectorAll('[data-artist]')].filter((btn) => !btn.hidden);
      if (visible.length === 1) visible[0].click();
    };
    applyArtistFilter();
    if (latest?.typeArtists) loadArtistNames();
  }
  const curatedFind = document.getElementById('curated-find');
  if (curatedFind) {
    curatedFind.oninput = () => {
      const query = curatedFind.value.toLowerCase().trim();
      document.querySelectorAll('#curated-lists [data-pack]').forEach((btn) => {
        btn.hidden = !!query && !btn.textContent.toLowerCase().includes(query);
      });
    };
  }
  const playlistQuery = document.getElementById('playlist-query');
  if (playlistQuery) {
    playlistQuery.oninput = () => searchPlaylists();
  }
  showMusicMode(musicMode);
  const year = document.getElementById('year');
  if (year) year.oninput = () => setYear(Number(year.value));
  document.querySelectorAll('[data-bump]').forEach((btn) => {
    btn.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      const base = yearTouched && draft.year != null ? draft.year : 1990;
      setYear(base + Number(btn.dataset.bump));
    });
  });
  for (const id of ['folder-input', 'm3u-input']) {
    const input = document.getElementById(id);
    if (!input || input.dataset.bound) continue;
    input.dataset.bound = '1';
    input.onchange = () => {
      if (input.dataset.busy) return;
      input.dataset.busy = '1';
      const button = document.querySelector(`[data-act="${id === 'm3u-input' ? 'pick-m3u' : 'pick-folder'}"]`);
      if (button) button.disabled = true;
      const job = id === 'm3u-input'
        ? (input.files?.[0] ? ingestM3u(input.files[0]) : Promise.resolve())
        : (input.files?.length ? ingestFiles(input.files) : Promise.resolve());
      job.catch((err) => {
        note(err.message);
      }).finally(() => {
        input.value = '';
        delete input.dataset.busy;
        if (button) button.disabled = false;
      });
    };
  }

  app.onclick = async (event) => {
    const btn = event.target.closest('button');
    if (!btn || btn.disabled) return;
    const act = btn.dataset.act;
    try {
      if (btn.dataset.artist) {
        draft.artist = btn.dataset.artist;
        document.querySelectorAll('[data-artist]').forEach((item) => item.classList.toggle('sel', item === btn));
        paintChoice();
        return;
      }
      if (btn.dataset.bump) return;
      if (act === 'show-join') {
        showJoinForm('', { focus: true });
        return;
      }
      if (act === 'create') {
        await unlockAudio();
        const data = await post('/api/games', { fresh: true });
        localStorage.setItem('ta-host', data.token);
        sessionStorage.setItem('ta-role', 'host');
        connect();
        return;
      }
      if (act === 'pick-avatar') {
        chosenAvatar = btn.dataset.avatar || AVATARS[0];
        document.querySelectorAll('[data-act="pick-avatar"]').forEach((item) => {
          item.classList.toggle('on', item.dataset.avatar === chosenAvatar);
        });
        return;
      }
      if (act === 'avatar') {
        const playerToken = myToken();
        if (!playerToken) return;
        await post('/api/avatar', { token: playerToken, avatar: btn.dataset.avatar });
        return;
      }
      if (act === 'join') {
        const data = await post('/api/join', {
          code: document.getElementById('code').value,
          name: document.getElementById('name').value,
          avatar: chosenAvatar,
        });
        localStorage.setItem('ta-player', data.token);
        sessionStorage.setItem('ta-role', 'player');
        history.replaceState(null, '', '/');
        connect();
        return;
      }
      if (act === 'resume-host') {
        await unlockAudio();
        sessionStorage.setItem('ta-role', 'host');
        connect();
        return;
      }
      if (act === 'resume-player') {
        sessionStorage.setItem('ta-role', 'player');
        connect();
        return;
      }
      if (act === 'home') {
        clearRole();
        render(null);
        return;
      }
      const token = myToken();
      if (!token) return;
      if (act === 'copy') {
        const link = bestLink(latest);
        try { await navigator.clipboard.writeText(link); localNotice = 'Join link copied.'; }
        catch { localNotice = link; }
        patch(latest);
        return;
      }
      if (act === 'start') {
        await unlockAudio();
        startViz();
        await post('/api/start', { token });
        return;
      }
      if (act === 'tap') {
        startViz();
        await music.play();
        arm(latest.round);
        return;
      }
      if (act === 'pick-folder') {
        document.getElementById('folder-input')?.click();
        return;
      }
      if (act === 'pick-m3u') {
        document.getElementById('m3u-input')?.click();
        return;
      }
      if (act === 'music-mode') {
        showMusicMode(btn.dataset.mode);
        return;
      }
      if (act === 'search-playlist') {
        await searchPlaylists();
        return;
      }
      if (act === 'next') await post('/api/next', { token });
      else if (act === 'skip') await post('/api/skip', { token });
      else if (act === 'ignore-year') await post('/api/ignore-year', { token });
      else if (act === 'again') await post('/api/again', { token });
      else if (act === 'end') await post('/api/end', { token });
      else if (act === 'leave') {
        await post('/api/leave', { token });
        clearRole();
        render(null);
      } else if (act === 'win') {
        await post('/api/win', { token, type: btn.dataset.type, value: Number(btn.dataset.value) });
      } else if (act === 'answer-style') {
        await post('/api/answer-style', { token, style: btn.dataset.style });
      } else if (act === 'music-style') {
        await post('/api/music-style', { token, style: btn.dataset.style });
      } else if (act === 'artist-options') {
        await post('/api/artist-options', { token, count: Number(btn.dataset.count) });
      } else if (act === 'shared') {
        await post('/api/shared', { token, packId: btn.dataset.shared });
      } else if (act === 'kick') {
        await post('/api/kick', { token, playerId: btn.dataset.id });
      } else if (act === 'remove-source') {
        await post('/api/source/remove', { token, sourceId: btn.dataset.id, playerId: btn.dataset.player });
      } else if (act === 'add-pack' || act === 'add-music' || act === 'add-folder') {
        if (musicBusy) return;
        musicBusy = true;
        btn.classList.add('busy');
        const body = { token };
        if (latest.you.role === 'host') body.playerId = document.getElementById('who')?.value;
        if (act === 'add-pack') body.packId = btn.dataset.pack;
        if (act === 'add-music') body.input = document.getElementById('playlist-link').value;
        if (act === 'add-folder') body.folder = document.getElementById('folder').value;
        const picking = act !== 'add-pack' || !btn.classList.contains('on');
        localNotice = picking ? 'Loading that playlist…' : '';
        const choice = document.getElementById('music-choice');
        if (choice && picking) choice.textContent = 'Loading that playlist…';
        if (latest) patch(latest);
        if (choice && picking) choice.textContent = 'Loading that playlist…';
        try {
          const result = await post('/api/music', body);
          localNotice = result.cleared
            ? 'Cleared.'
            : (result.note ? `${result.label}: ${result.count} songs. ${result.note}` : `Added ${result.count} songs.`);
          const box = document.getElementById('playlist-link');
          if (box && act === 'add-music') box.value = '';
          patch(latest);
          const line = document.getElementById('music-choice');
          if (line && latest?.musicStyle === 'together') {
            const lists = latest.tableSources || [];
            line.textContent = lists.length ? lists.map((source) => source.label).join(' · ') : 'Nothing picked yet.';
          } else if (line) {
            line.textContent = result.cleared ? 'Nothing picked yet.' : `${result.label} · ${result.count} songs`;
          }
          if (act === 'add-pack') {
            if (latest?.musicStyle === 'together') btn.classList.toggle('on', !result.cleared);
            else {
              document.querySelectorAll('[data-act="add-pack"]').forEach((item) => {
                item.classList.toggle('on', !result.cleared && item.dataset.pack === btn.dataset.pack);
              });
            }
          }
        } catch (err) {
          const line = document.getElementById('music-choice');
          if (line) line.textContent = err.message;
          throw err;
        } finally {
          musicBusy = false;
          btn.classList.remove('busy');
        }
      } else if (act === 'test-players') {
        const result = await post('/api/test-players', { token });
        localNotice = `Added ${result.added} test player${result.added === 1 ? '' : 's'}.`;
        patch(latest);
      }
    } catch (err) {
      localNotice = err.message;
      const slot = document.getElementById('status') || document.getElementById('home-error');
      if (slot) slot.textContent = localNotice;
      else if (latest) patch(latest);
    }
  };
}

let awardTimer = 0;
let scoreTimer = 0;
let pinTimer = 0;

function startScoreReveal() {
  clearTimeout(scoreTimer);
  const rows = [...document.querySelectorAll('.celebrate-board li.pending, .final-board li.pending')];
  if (!rows.length) return;
  let index = 0;
  const step = () => {
    const row = rows[index];
    if (!row?.isConnected) return;
    row.classList.remove('pending');
    row.classList.add('arrive');
    index += 1;
    if (index < rows.length) scoreTimer = setTimeout(step, 520);
  };
  scoreTimer = setTimeout(step, 700);
}

function lightPinFireworks(stage) {
  const pin = stage.querySelector('.pin[data-fire="1"]');
  if (!pin || pin.dataset.lit) return;
  pin.dataset.lit = '1';
  const model = {
    kind: 'hit',
    artistPoints: Number(pin.dataset.artistPoints) || 0,
    yearPoints: Number(pin.dataset.yearPoints) || 0,
    soloArtist: pin.dataset.soloArtist === '1',
    soloYear: pin.dataset.soloYear === '1',
    alone: pin.dataset.alone === '1',
  };
  pin.insertAdjacentHTML('afterbegin', bigShowHTML(model));
  if (model.soloArtist) pin.querySelector('[data-mark="artist"]')?.insertAdjacentHTML('afterbegin', fireworkHTML('artist'));
  if (model.soloYear) pin.querySelector('[data-mark="year"]')?.insertAdjacentHTML('afterbegin', fireworkHTML('year'));
}

function startPinReveal() {
  clearTimeout(pinTimer);
  const stage = document.querySelector('.poster-stage');
  if (!stage) return;
  const pins = [...stage.querySelectorAll('.pin')];
  if (!pins.length) return;
  const answer = pins.filter((pin) => pin.classList.contains('answer'));
  const players = pins
    .filter((pin) => !pin.classList.contains('answer'))
    .sort((a, b) => Number(a.dataset.gained) - Number(b.dataset.gained) || Number(b.dataset.rank) - Number(a.dataset.rank));
  const order = [...answer, ...players];
  let index = 0;
  const step = () => {
    const pin = order[index];
    if (!pin?.isConnected) return;
    pin.style.visibility = 'visible';
    pin.classList.add('arrive');
    index += 1;
    if (index < order.length) pinTimer = setTimeout(step, 650);
    else pinTimer = setTimeout(() => lightPinFireworks(stage), 500);
  };
  pinTimer = setTimeout(step, 350);
}

function startAwards() {
  clearTimeout(awardTimer);
  const reel = document.querySelector('.award-reel');
  if (!reel || reel.dataset.running) return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const cards = [...reel.querySelectorAll('.award-card')];
  if (!cards.length) return;
  reel.dataset.running = '1';
  let index = 0;
  const step = () => {
    if (!reel.isConnected) return;
    cards.forEach((card) => card.classList.remove('go'));
    if (index >= cards.length) {
      reel.classList.add('done');
      return;
    }
    cards[index].classList.add('go');
    index += 1;
    awardTimer = setTimeout(step, 3200);
  };
  step();
}

function showJoinForm(code, { focus = false, force = false } = {}) {
  const box = document.getElementById('join-box');
  const input = document.getElementById('code');
  if (!box) return;
  if (input && code && (force || !codeTouched)) input.value = String(code).toUpperCase();
  const opening = box.hidden;
  box.hidden = false;
  const manual = document.getElementById('show-join');
  if (manual) manual.hidden = true;
  if (focus && opening) document.getElementById('name')?.focus();
}

async function loadInfo() {
  if (builtFor !== 'home') return;
  try {
    const info = await fetch('/api/info').then((res) => res.json());
    const links = document.getElementById('links');
    if (links) {
      const phones = info.links.filter((link) => !link.includes('localhost'));
      const shown = phones.length ? phones : info.links;
      links.innerHTML = shown.map((link) => `<div class="link">${esc(link)}</div>`).join('');
      const canvas = document.getElementById('home-qr');
      const address = shown[0] || '';
      if (canvas && address) {
        paintQr(canvas, address);
        canvas.hidden = false;
      }
    }
    if (!isScreen() && info.games.length === 1) showJoinForm(info.games[0]);
  } catch {
    // The home screen still works if this refresh misses.
  }
}

setInterval(() => { if (latest) paintTimer(latest); }, 200);

let openingScreen = false;

async function openScreen() {
  if (openingScreen) return;
  openingScreen = true;
  try {
    sessionStorage.setItem('ta-role', 'host');
    if (!localStorage.getItem('ta-host')) {
      const data = await post('/api/games', { auto: true });
      localStorage.setItem('ta-host', data.token);
    }
    connect();
  } catch (err) {
    localNotice = err.message;
    render(null);
  } finally {
    openingScreen = false;
  }
}

function resumeSound() {
  if (sessionStorage.getItem('ta-role') !== 'host') return;
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (AudioCtx && !viz.ctx) viz.ctx = new AudioCtx();
  const resumed = viz.ctx?.state === 'suspended' ? viz.ctx.resume() : Promise.resolve();
  resumed.then(() => hookMusic());
  unlockAudio().then(() => {
    if (!music.getAttribute('src')) return;
    if (!music.paused) {
      startViz();
      return;
    }
    music.play().then(() => {
      startViz();
      localNotice = '';
      if (latest?.phase === 'arming') arm(latest.round);
      if (latest) patch(latest);
    }).catch(() => {});
  });
}

document.addEventListener('pointerdown', resumeSound);

document.body.classList.toggle('screen', isScreen());

const params = new URLSearchParams(location.search);
const joining = params.has('join');
if (joining) codeTouched = false;
if (myToken() && !joining) connect();
else if (joining) {
  codeTouched = true;
  render(null);
  showJoinForm(params.get('join'), { focus: true, force: true });
} else if (isScreen()) openScreen();
else render(null);

document.getElementById('app').addEventListener('input', (event) => {
  if (event.target?.id === 'code') codeTouched = true;
});
