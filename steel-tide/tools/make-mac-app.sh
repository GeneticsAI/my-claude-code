#!/bin/bash
# 在 macOS 上生成可双击运行的「钢潮指令.app」（内含单文件版游戏，无需服务器）
# 用法：bash tools/make-mac-app.sh   （需要先有 dist/steel-tide.html；若装了 node 会自动重新构建）
set -e
cd "$(dirname "$0")/.."
if command -v node >/dev/null 2>&1; then node tools/build.js; fi
[ -f dist/steel-tide.html ] || { echo "缺少 dist/steel-tide.html，请先运行 node tools/build.js"; exit 1; }

APP="钢潮指令.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp dist/steel-tide.html "$APP/Contents/Resources/steel-tide.html"

cat > "$APP/Contents/MacOS/SteelTide" <<'LAUNCH'
#!/bin/bash
FILE="$(cd "$(dirname "$0")/../Resources" && pwd)/steel-tide.html"
URL="file://${FILE// /%20}"
for B in "Google Chrome" "Microsoft Edge" "Brave Browser" "Chromium"; do
  if open -Ra "$B" >/dev/null 2>&1; then
    # 以独立窗口（无地址栏）运行，像原生应用一样
    open -na "$B" --args --app="$URL" --window-size=1300,780 --user-data-dir="$HOME/Library/Application Support/SteelTide"
    exit 0
  fi
done
open -a Safari "$FILE"
LAUNCH
chmod +x "$APP/Contents/MacOS/SteelTide"

cat > "$APP/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>钢潮指令</string>
  <key>CFBundleDisplayName</key><string>钢潮指令</string>
  <key>CFBundleIdentifier</key><string>local.steeltide.game</string>
  <key>CFBundleVersion</key><string>1.0</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleExecutable</key><string>SteelTide</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>LSMinimumSystemVersion</key><string>10.13</string>
  <key>NSHighResolutionCapable</key><true/>
</dict></plist>
PLIST

# 图标（使用 macOS 自带的 sips / iconutil）
if command -v iconutil >/dev/null 2>&1 && [ -f tools/icon.png ]; then
  SET="$(mktemp -d)/AppIcon.iconset"; mkdir -p "$SET"
  for s in 16 32 128 256 512; do
    sips -z $s $s tools/icon.png --out "$SET/icon_${s}x${s}.png" >/dev/null
    sips -z $((s*2)) $((s*2)) tools/icon.png --out "$SET/icon_${s}x${s}@2x.png" >/dev/null
  done
  iconutil -c icns "$SET" -o "$APP/Contents/Resources/AppIcon.icns"
fi
echo "已生成：$(pwd)/$APP  —— 可拖到「应用程序」文件夹，双击即可游玩。"
