#!/usr/bin/env bash
# Regenerate docs/assets/og-image.png (1280x640 social preview) and docs/assets/footer.png (README hero).
# Needs chromium and ImageMagick; fonts: JetBrainsMono Nerd Font, Adwaita Sans, Adwaita Mono.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
(cd "$here/../../.." && node --import tsx "$here/rows.mts") > "$work/rows.json"
node "$here/build.mjs" "$work"
shot() { chromium --headless=new --disable-gpu --hide-scrollbars "$@" 2>/dev/null; }
shot --force-device-scale-factor=1 --window-size=1280,640 --screenshot="$work/og.png" "$work/og.html"
shot --force-device-scale-factor=2 --window-size=960,430 --screenshot="$work/hero.png" "$work/hero.html"
magick "$work/og.png" -strip "$here/../og-image.png"
magick "$work/hero.png" -strip "$here/../footer.png"
