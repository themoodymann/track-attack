# Track Attack

Music quiz with as many friends as you like, each with a phone or tablet.

The machine that starts the game is the host. Other phones join the address printed in that window. Leave the window open while you play.

## Windows

Install Node.js (v18+) from https://nodejs.org, then double-click `start.bat`.

## Mac

Install Node.js (v18+) from https://nodejs.org, then double-click `start.command` (or in Terminal, run `./start.sh`).

## Linux

Install Node.js (v18+) from https://nodejs.org or your package manager. In a terminal, in this folder:

```sh
./start.sh
```

## Android

Install Termux. The “built for an older version of Android” warning is expected: choose **Install anyway**. Use F-Droid, or the arm64 file from https://github.com/termux/termux-app/releases/latest (`termux-app_v0.118.3+github-debug_arm64-v8a.apk`). The Play Store copy is abandoned.

In Termux:

```sh
pkg install nodejs
termux-setup-storage
```

Open this folder. After storage access, shared files are under `~/storage/shared/`. If Dropbox hides the folder from Termux, copy the project into Downloads. Then:

```sh
bash start.sh
```

On this phone, open the `localhost` address. Other players use the Wi-Fi address, on the same network or on this phone’s hotspot.

The screen can turn off once you install the stay-awake helper: `pkg install termux-api`, plus the Termux:API app. Until then, leave the screen on.
