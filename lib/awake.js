import { spawn } from 'child_process';
import fs from 'fs';

let child = null;
let stopping = false;

// Holds a sleep request until this process exits. The helper also watches our
// pid, so a crash still releases the request instead of leaving the machine awake.
export function keepAwake() {
  if (child) return true;
  if (process.platform === 'win32') child = awakeWindows();
  else if (process.platform === 'darwin') child = awakeMac();
  else child = awakeLinux();
  if (!child) return false;

  child.on('error', (err) => {
    console.log(`Could not keep this computer awake (${err.message}). Sleep stays on the operating system's timer.`);
    child = null;
  });
  child.on('exit', (code) => {
    if (code && !stopping) console.log('Could not keep this computer awake. Sleep stays on the operating system\'s timer.');
    child = null;
  });
  child.unref();
  process.once('exit', releaseAwake);
  process.once('SIGINT', () => {
    releaseAwake();
    process.exit(0);
  });
  process.once('SIGTERM', () => {
    releaseAwake();
    process.exit(0);
  });
  return true;
}

function releaseAwake() {
  if (stopping) return;
  stopping = true;
  if (onTermux()) {
    const prefix = process.env.PREFIX || '/data/data/com.termux/files/usr';
    const unlock = spawn(`${prefix}/bin/termux-wake-unlock`, [], { stdio: 'ignore' });
    unlock.on('error', () => {});
    unlock.unref();
  }
  if (!child || child.killed) return;
  child.kill();
  child = null;
}

function awakeWindows() {
  // ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED
  const script = `
$ProgressPreference = 'SilentlyContinue'
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class TrackAttackAwake {
  [DllImport("kernel32.dll")]
  public static extern uint SetThreadExecutionState(uint esFlags);
}
"@
# Decimal, not hex. PowerShell reads 0x80000000 as a signed int and the cast fails.
[TrackAttackAwake]::SetThreadExecutionState([uint32]2147483651) | Out-Null
while (Get-Process -Id ${process.pid} -ErrorAction SilentlyContinue) {
  Start-Sleep -Seconds 5
}
[TrackAttackAwake]::SetThreadExecutionState([uint32]2147483648) | Out-Null
`.trim();
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  return spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
    stdio: 'ignore',
    windowsHide: true,
  });
}

function awakeMac() {
  return spawn('caffeinate', ['-dims', '-w', String(process.pid)], { stdio: 'ignore' });
}

export function onTermux() {
  return Boolean(process.env.TERMUX_VERSION) || String(process.env.PREFIX || '').includes('com.termux');
}

function awakeLinux() {
  if (onTermux()) return awakeTermux();
  return spawn('systemd-inhibit', [
    '--what=sleep:idle',
    '--who=Track Attack',
    '--why=Game server is running',
    '--mode=block',
    'sh', '-c', `while kill -0 ${process.pid} 2>/dev/null; do sleep 5; done`,
  ], { stdio: 'ignore' });
}

// termux-wake-lock acquires a partial wake lock and exits. releaseAwake drops it.
function awakeTermux() {
  const prefix = process.env.PREFIX || '/data/data/com.termux/files/usr';
  const lock = `${prefix}/bin/termux-wake-lock`;
  try {
    if (!fs.existsSync(lock)) return null;
  } catch {
    return null;
  }
  return spawn(lock, [], { stdio: 'ignore' });
}
