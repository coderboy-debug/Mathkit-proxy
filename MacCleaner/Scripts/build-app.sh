#!/bin/bash
# Builds MacCleaner as a proper .app bundle with the generated .icns icon.
# Usage: ./Scripts/build-app.sh

set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$PROJECT_DIR"

echo "==> Building release binary"
swift build -c release

BIN_PATH=".build/release/MacCleaner"
if [ ! -f "$BIN_PATH" ]; then
    echo "Binary not found at $BIN_PATH"
    exit 1
fi

echo "==> Generating icon PNG"
swift Scripts/generate-icon.swift

PNG="build/AppIcon.png"
ICONSET="build/AppIcon.iconset"
ICNS="build/AppIcon.icns"

echo "==> Building .icns from PNG"
rm -rf "$ICONSET"
mkdir -p "$ICONSET"
sips -z 16    16    "$PNG" --out "$ICONSET/icon_16x16.png"            > /dev/null
sips -z 32    32    "$PNG" --out "$ICONSET/icon_16x16@2x.png"         > /dev/null
sips -z 32    32    "$PNG" --out "$ICONSET/icon_32x32.png"            > /dev/null
sips -z 64    64    "$PNG" --out "$ICONSET/icon_32x32@2x.png"         > /dev/null
sips -z 128   128   "$PNG" --out "$ICONSET/icon_128x128.png"          > /dev/null
sips -z 256   256   "$PNG" --out "$ICONSET/icon_128x128@2x.png"       > /dev/null
sips -z 256   256   "$PNG" --out "$ICONSET/icon_256x256.png"          > /dev/null
sips -z 512   512   "$PNG" --out "$ICONSET/icon_256x256@2x.png"       > /dev/null
sips -z 512   512   "$PNG" --out "$ICONSET/icon_512x512.png"          > /dev/null
sips -z 1024  1024  "$PNG" --out "$ICONSET/icon_512x512@2x.png"       > /dev/null
iconutil -c icns "$ICONSET" -o "$ICNS"

echo "==> Assembling .app bundle"
APP="build/MacCleaner.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp "$BIN_PATH" "$APP/Contents/MacOS/MacCleaner"
cp "$ICNS" "$APP/Contents/Resources/AppIcon.icns"
cp Resources/Info.plist "$APP/Contents/Info.plist"
chmod +x "$APP/Contents/MacOS/MacCleaner"

echo "==> Ad-hoc codesigning"
codesign --force --sign - "$APP" > /dev/null 2>&1 || echo "(codesign failed, continuing)"

echo "==> Done: $APP"
echo "Open with:  open \"$APP\""
