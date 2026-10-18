#!/usr/bin/env bash
# 對 electron-builder 產出的 macOS .app 做**靜態**檢查(不需要 GUI、不需要任何授權),CI 的 macOS job 用它當閘門。
# 它只證明「包裝內容正確」,**不證明** App 在 Mac 上跑得起來或擷取隱形有效(那些見 docs/MAC_VERIFICATION_CHECKLIST.md)。
set -u
fail=0
ok()  { echo "PASS  $*"; }
bad() { echo "FAIL  $*"; fail=1; }

shopt -s nullglob
apps=(dist/mac*/*.app)
if [ ${#apps[@]} -eq 0 ]; then echo "FAIL  找不到 dist/mac*/*.app"; exit 1; fi

for app in "${apps[@]}"; do
  echo "== $app"
  plist="$app/Contents/Info.plist"
  res="$app/Contents/Resources"
  for key in NSMicrophoneUsageDescription NSCameraUsageDescription; do
    v=$(plutil -extract "$key" raw "$plist" 2>/dev/null || true)
    if [ -n "$v" ]; then ok "Info.plist $key = $v"; else bad "Info.plist 缺 $key"; fi
  done
  icon=$(plutil -extract CFBundleIconFile raw "$plist" 2>/dev/null || true)
  if [ -n "$icon" ] && { [ -f "$res/$icon" ] || [ -f "$res/$icon.icns" ]; }; then ok "圖示 $icon 存在於 Resources"; else bad "CFBundleIconFile($icon) 在 Resources 找不到"; fi
  for f in trayTemplate.png "trayTemplate@2x.png" tray-recording.png; do
    if [ -f "$res/$f" ]; then ok "Resources/$f"; else bad "Resources 缺 $f"; fi
  done
  # 不再檢查 Resources/packs:legacy packs 已於「舊資料清理」移出 extraResources(見 legacyCleanup.test.ts),
  # 打包產物本來就沒有這個目錄;此檢查是遺留的過期斷言。
  bin="$app/Contents/MacOS/$(plutil -extract CFBundleExecutable raw "$plist")"
  archs=$(lipo -archs "$bin" 2>/dev/null || echo "?")
  case "$app" in
    *mac-arm64*) want="arm64" ;;
    *) want="x86_64" ;;
  esac
  if echo "$archs" | grep -qw "$want"; then ok "架構 $archs(預期含 $want)"; else bad "架構 $archs,預期含 $want"; fi
  # 已簽章才檢查 entitlements 與 hardened runtime;未簽章時只註明跳過
  if codesign -dv "$app" 2>&1 | grep -q "Signature=adhoc\|not signed"; then
    echo "SKIP  未簽章/ad-hoc:略過 hardened runtime 與 entitlements 檢查"
  else
    if codesign -dv "$app" 2>&1 | grep -q "flags=.*runtime"; then ok "hardened runtime"; else bad "已簽章但沒有 hardened runtime"; fi
    ents=$(codesign -d --entitlements :- "$app" 2>/dev/null || true)
    for e in com.apple.security.device.audio-input com.apple.security.device.camera com.apple.security.cs.allow-jit; do
      echo "$ents" | grep -q "$e" && ok "entitlement $e" || bad "缺 entitlement $e"
    done
  fi
done
exit $fail