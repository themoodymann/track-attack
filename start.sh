#!/bin/sh
cd "$(dirname "$0")" || exit 1

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is not installed."
  if command -v pkg >/dev/null 2>&1; then
    echo "Run:  pkg install nodejs"
    echo "Then: bash start.sh"
  else
    echo "Install Termux from F-Droid, open it, and run:"
    echo "  pkg install nodejs"
    echo "  bash start.sh"
  fi
  exit 1
fi

# Partial wake lock so the phone can sleep the screen without stopping the game.
# Released when this script exits, including Ctrl-C. Needs the termux-api package.
if command -v termux-wake-lock >/dev/null 2>&1; then
  termux-wake-lock
  trap 'termux-wake-unlock >/dev/null 2>&1' EXIT INT TERM
fi

node server.js
