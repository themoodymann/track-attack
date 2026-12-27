import { spawn } from 'child_process';
import fs from 'fs';
import { onTermux } from './awake.js';

// Opens the local game URL in the default browser and maximizes the window.
// Set NO_OPEN=1 to skip launching a browser (e.g. headless runs or tests).
export function openBrowser(url) {
  if (process.env.NO_OPEN && process.env.NO_OPEN !== '0' && process.env.NO_OPEN !== 'false') return false;
  if (!/^http:\/\/localhost:\d+$/.test(String(url || ''))) return false;

  let child = null;
  if (process.platform === 'win32') child = openWindows(url);
  else if (process.platform === 'darwin') child = openMac(url);
  else child = openLinux(url);

  if (!child) return false;
  child.on('error', () => {});
  child.unref();
  return true;
}

function openWindows(url) {
  const script = `
$ProgressPreference = 'SilentlyContinue'
$ErrorActionPreference = 'SilentlyContinue'
$url = '${url}'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class BrowserWin {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
}
"@
$before = [BrowserWin]::GetForegroundWindow()
$exe = $null
foreach ($scheme in @('https', 'http')) {
  $progId = (Get-ItemProperty "HKCU:\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\$scheme\\UserChoice").ProgId
  if (-not $progId) { continue }
  $raw = (Get-ItemProperty "Registry::HKEY_CLASSES_ROOT\\$progId\\shell\\open\\command").'(default)'
  if ($raw -match '^"([^"]+)"') { $cand = $Matches[1] }
  elseif ($raw -match '^(\\S+)') { $cand = $Matches[1] }
  else { $cand = $null }
  if ($cand -and (Test-Path $cand)) { $exe = $cand; break }
}
$base = if ($exe) { [System.IO.Path]::GetFileNameWithoutExtension($exe).ToLowerInvariant() } else { '' }
if ($exe -and $base -in @('chrome','msedge','brave','vivaldi','opera','chromium')) {
  Start-Process -FilePath $exe -ArgumentList @('--new-window','--start-maximized',$url)
} elseif ($exe -and $base -eq 'firefox') {
  Start-Process -FilePath $exe -ArgumentList @('-new-window',$url)
} else {
  Start-Process -FilePath $url -WindowStyle Maximized
}
$browsers = @('chrome','msedge','brave','vivaldi','opera','chromium','firefox','iexplore')
if ($base) { $browsers += $base }
for ($i = 0; $i -lt 30; $i++) {
  Start-Sleep -Milliseconds 150
  $hwnd = [BrowserWin]::GetForegroundWindow()
  if ($hwnd -eq [IntPtr]::Zero) { continue }
  if ($hwnd -eq $before -and $i -lt 8) { continue }
  [uint32]$wpid = 0
  [BrowserWin]::GetWindowThreadProcessId($hwnd, [ref]$wpid) | Out-Null
  $proc = Get-Process -Id $wpid
  if ($proc -and ($proc.ProcessName.ToLowerInvariant() -in $browsers)) {
    [BrowserWin]::ShowWindow($hwnd, 3) | Out-Null
    break
  }
}
`.trim();
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  return spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
    stdio: 'ignore',
    windowsHide: true,
    detached: true,
  });
}

function openMac(url) {
  const opener = spawn('open', [url], { stdio: 'ignore', detached: true });
  opener.on('error', () => {});
  opener.unref();

  const script = [
    'delay 0.8',
    'try',
    '  tell application "Finder" to set desktopBounds to bounds of window of desktop',
    '  tell application "System Events" to set frontApp to name of first application process whose frontmost is true',
    '  if frontApp is in {"Google Chrome", "Safari", "Firefox", "Microsoft Edge", "Brave Browser", "Arc", "Opera", "Vivaldi", "Chromium"} then',
    '    tell application frontApp',
    '      if (count of windows) > 0 then set bounds of front window to desktopBounds',
    '    end tell',
    '  end if',
    'end try',
  ].join('\n');
  return spawn('osascript', ['-e', script], { stdio: 'ignore', detached: true });
}

function openLinux(url) {
  if (onTermux()) {
    const prefix = process.env.PREFIX || '/data/data/com.termux/files/usr';
    const cmd = `${prefix}/bin/termux-open-url`;
    try {
      if (!fs.existsSync(cmd)) return null;
    } catch {
      return null;
    }
    return spawn(cmd, [url], { stdio: 'ignore', detached: true });
  }
  if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) return null;

  const sh = `
url="$1"
def="$(xdg-settings get default-web-browser 2>/dev/null || true)"
case "$def" in
  *chrome*) bin="$(command -v google-chrome || command -v google-chrome-stable)" ;;
  *chromium*) bin="$(command -v chromium || command -v chromium-browser)" ;;
  *edge*) bin="$(command -v microsoft-edge || command -v microsoft-edge-stable)" ;;
  *brave*) bin="$(command -v brave-browser || command -v brave)" ;;
  *vivaldi*) bin="$(command -v vivaldi || command -v vivaldi-stable)" ;;
  *) bin="" ;;
esac
if [ -n "$bin" ]; then
  exec "$bin" --new-window --start-maximized "$url"
fi
exec xdg-open "$url"
`.trim();
  return spawn('sh', ['-c', sh, '_', url], { stdio: 'ignore', detached: true });
}
