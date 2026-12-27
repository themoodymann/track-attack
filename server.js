import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { loadCatalogs, searchPlaylists } from './lib/catalogs.js';
import * as game from './lib/game.js';
import { keepAwake, onTermux } from './lib/awake.js';
import { openBrowser } from './lib/browser.js';
import { cachedFile, contentType, localFile, previewCacheDir } from './lib/previews.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)));
const publicDir = path.join(root, 'public');
const subscribers = new Map();

const pages = {
  '/': 'index.html',
  '/index.html': 'index.html',
  '/app.js': 'app.js',
  '/qr.js': 'qr.js',
  '/style.css': 'style.css',
};

function lanOrigins(port) {
  const found = [];
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry.family !== 'IPv4' || entry.internal) continue;
      if (entry.address.startsWith('169.254.')) continue;
      found.push(`http://${entry.address}:${port}`);
    }
  }
  return found;
}

function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(data),
    'Cache-Control': 'no-store',
  });
  res.end(data);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 1_000_000) {
        reject(new Error('That was too large to paste.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('Bad request.'));
      }
    });
    req.on('error', reject);
  });
}

function broadcast(current) {
  for (const session of current.sessions) {
    const set = subscribers.get(session.token);
    if (!set?.size) continue;
    let payload;
    try {
      payload = `data: ${JSON.stringify(game.view(current, session.token))}\n\n`;
    } catch (err) {
      console.log(err);
      continue;
    }
    for (const res of set) {
      try {
        res.write(payload);
      } catch {
        set.delete(res);
      }
    }
  }
}

game.onChange(broadcast);

function serveFile(req, res, filePath) {
  if (!filePath || !fs.existsSync(filePath)) {
    res.writeHead(404);
    res.end();
    return;
  }
  const stat = fs.statSync(filePath);
  const type = contentType(filePath);
  const range = req.headers.range;
  if (range) {
    const match = /bytes=(\d*)-(\d*)/.exec(range);
    if (!match) {
      res.writeHead(416);
      res.end();
      return;
    }
    const start = match[1] ? parseInt(match[1], 10) : 0;
    const end = Math.min(match[2] ? parseInt(match[2], 10) : stat.size - 1, stat.size - 1);
    if (start > end || start >= stat.size) {
      res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
      res.end();
      return;
    }
    res.writeHead(206, {
      'Content-Type': type,
      'Content-Length': end - start + 1,
      'Content-Range': `bytes ${start}-${end}/${stat.size}`,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'private, max-age=86400',
    });
    fs.createReadStream(filePath, { start, end }).pipe(res);
    return;
  }
  res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': stat.size,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, max-age=86400',
  });
  fs.createReadStream(filePath).pipe(res);
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const { pathname } = url;

  if (req.method === 'GET' && pages[pathname]) {
    const file = path.join(publicDir, pages[pathname]);
    const ext = path.extname(file);
    const type = ext === '.js' ? 'text/javascript' : ext === '.css' ? 'text/css' : 'text/html';
    const body = fs.readFileSync(file);
    res.writeHead(200, {
      'Content-Type': `${type}; charset=utf-8`,
      'Content-Length': body.length,
      'Cache-Control': 'no-cache',
    });
    res.end(body);
    return;
  }

  if (req.method === 'GET' && pathname === '/img/background.png') {
    const file = path.join(publicDir, 'img', 'background.png');
    if (!fs.existsSync(file)) {
      res.writeHead(404);
      res.end();
      return;
    }
    const body = fs.readFileSync(file);
    res.writeHead(200, {
      'Content-Type': 'image/png',
      'Content-Length': body.length,
      'Cache-Control': 'public, max-age=86400',
    });
    res.end(body);
    return;
  }

  if (req.method === 'GET' && pathname === '/api/playlist-search') {
    sendJson(res, 200, { playlists: searchPlaylists(url.searchParams.get('q')) });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/artists') {
    sendJson(res, 200, { names: game.artistList(url.searchParams.get('token') || '') });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/info') {
    const port = req.socket.localPort;
    sendJson(res, 200, {
      links: [`http://localhost:${port}`, ...lanOrigins(port)],
      games: game.activeCodes(),
    });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/events') {
    const token = url.searchParams.get('token') || '';
    const snapshot = game.viewForToken(token);
    if (!snapshot) {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });
      res.write('event: bye\ndata: {}\n\n');
      res.end();
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    res.write(`data: ${JSON.stringify(snapshot)}\n\n`);
    if (!subscribers.has(token)) subscribers.set(token, new Set());
    subscribers.get(token).add(res);
    req.on('close', () => subscribers.get(token)?.delete(res));
    return;
  }

  const audio = pathname.match(/^\/a\/([\da-f]{16,40})\.(mp3|m4a|ogg|flac)$/);
  if (req.method === 'GET' && audio) {
    const playback = game.findPlayback(url.searchParams.get('n'), audio[1]);
    if (!playback || playback.type !== 'cache' || playback.ext !== audio[2]) {
      res.writeHead(404);
      res.end();
      return;
    }
    serveFile(req, res, cachedFile(audio[1], audio[2]));
    return;
  }

  const local = pathname.match(/^\/f\/([\da-f]{16,40})$/);
  if (req.method === 'GET' && local) {
    const playback = game.findPlayback(url.searchParams.get('n'), local[1]);
    if (!playback || playback.type !== 'file') {
      res.writeHead(404);
      res.end();
      return;
    }
    serveFile(req, res, localFile(local[1]));
    return;
  }

  if (req.method === 'POST' && pathname.startsWith('/api/')) {
    const body = await readBody(req);
    if (pathname === '/api/games') {
      sendJson(res, 200, game.createGame(body));
      return;
    }
    if (pathname === '/api/join') {
      sendJson(res, 200, game.joinGame(body.code, body.name, body.avatar));
      return;
    }
    if (pathname === '/api/music') {
      sendJson(res, 200, await game.addMusic(body.token, body));
      return;
    }
    if (pathname === '/api/source/remove') {
      game.removeSource(body.token, body);
      sendJson(res, 200, { ok: true });
      return;
    }
    if (pathname === '/api/shared') {
      game.setShared(body.token, body.packId);
      sendJson(res, 200, { ok: true });
      return;
    }
    if (pathname === '/api/win') {
      game.setWin(body.token, body.type, body.value);
      sendJson(res, 200, { ok: true });
      return;
    }
    if (pathname === '/api/answer-style') {
      game.setAnswerStyle(body.token, body.style);
      sendJson(res, 200, { ok: true });
      return;
    }
    if (pathname === '/api/music-style') {
      game.setMusicStyle(body.token, body.style);
      sendJson(res, 200, { ok: true });
      return;
    }
    if (pathname === '/api/artist-options') {
      game.setArtistOptions(body.token, body.count);
      sendJson(res, 200, { ok: true });
      return;
    }
    if (pathname === '/api/host-player') {
      game.addHostPlayer(body.token, body.name);
      sendJson(res, 200, { ok: true });
      return;
    }
    if (pathname === '/api/test-players') {
      sendJson(res, 200, game.addTestPlayers(body.token));
      return;
    }
    if (pathname === '/api/avatar') {
      game.setAvatar(body.token, body.avatar);
      sendJson(res, 200, { ok: true });
      return;
    }
    if (pathname === '/api/kick') {
      game.kick(body.token, body.playerId);
      sendJson(res, 200, { ok: true });
      return;
    }
    if (pathname === '/api/leave') {
      game.leave(body.token);
      sendJson(res, 200, { ok: true });
      return;
    }
    if (pathname === '/api/start') {
      await game.startRound(body.token);
      sendJson(res, 200, { ok: true });
      return;
    }
    if (pathname === '/api/next') {
      await game.nextRound(body.token);
      sendJson(res, 200, { ok: true });
      return;
    }
    if (pathname === '/api/arm') {
      game.arm(body.token, body.round);
      sendJson(res, 200, { ok: true });
      return;
    }
    if (pathname === '/api/answer') {
      game.answer(body.token, body);
      sendJson(res, 200, { ok: true });
      return;
    }
    if (pathname === '/api/skip') {
      await game.skip(body.token);
      sendJson(res, 200, { ok: true });
      return;
    }
    if (pathname === '/api/ignore-year') {
      game.ignoreYear(body.token);
      sendJson(res, 200, { ok: true });
      return;
    }
    if (pathname === '/api/again') {
      game.playAgain(body.token);
      sendJson(res, 200, { ok: true });
      return;
    }
    if (pathname === '/api/end') {
      game.endGame(body.token);
      sendJson(res, 200, { ok: true });
      return;
    }
    sendJson(res, 404, { error: 'Not found.' });
    return;
  }

  res.writeHead(404);
  res.end('Not found');
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((err) => {
    if (res.headersSent) return;
    const message = err?.message || 'Something went wrong.';
    console.log(message);
    sendJson(res, 400, { error: message });
  });
});

function listen(port) {
  return new Promise((resolve, reject) => {
    const onError = (err) => {
      server.off('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      server.off('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, '0.0.0.0');
  });
}

await loadCatalogs();
game.setOrigins(() => lanOrigins(server.address().port));

let port = Number(process.env.PORT) || 8080;
for (;;) {
  try {
    await listen(port);
    break;
  } catch (err) {
    if (err.code !== 'EADDRINUSE' || port > 8090) throw err;
    port += 1;
  }
}

const locals = lanOrigins(port);
const awake = keepAwake();
console.log('');
console.log('Track Attack is ready.');
console.log(onTermux() ? `  On this phone:      http://localhost:${port}` : `  On this computer:   http://localhost:${port}`);
for (const link of locals) console.log(`  On phones, same Wi-Fi:  ${link}`);
if (!locals.length) console.log('  No other network address found. Phones can join only on this computer.');
console.log(`  Previews are cached in ${previewCacheDir()}`);
console.log('  Leave this window open while you play.');
if (awake && onTermux()) console.log('  This phone stays awake until you close this window. The screen can turn off.');
else if (awake) console.log('  This computer stays awake, screen included, until you close this window.');
else if (onTermux()) console.log('  Leave the screen on. To keep playing with it off: pkg install termux-api, and install the Termux:API app.');
if (onTermux()) console.log('  Other phones join on the same Wi-Fi, or on this phone\'s hotspot.');
else console.log('  If a phone cannot connect, allow Node through the firewall.');
console.log('');

openBrowser(`http://localhost:${port}`);

setInterval(() => {
  for (const set of subscribers.values()) {
    for (const res of set) {
      try {
        res.write(': ping\n\n');
      } catch {
        set.delete(res);
      }
    }
  }
}, 15000);
