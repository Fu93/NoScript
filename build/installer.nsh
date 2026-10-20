; build/installer.nsh - electron-builder NSIS hooks (auto-included from build/).
;
; Orphaned "AI Teleprompter (zh name) 0.2.0" entry in Settings > Apps (found 2026-10-20 on the dev Windows machine):
; 0.2.0 was built with a different appId, so its uninstall key has a different GUID
; (eb21db44-...), but it was installed into the same folder. Every later version
; (same folder, new GUID 9684daf4-...) replaced its files, so that entry now points
; at an uninstaller that no longer exists - it can't be removed by the user and shows
; a stale name. After installing, drop that key *only if* the exe it points to is gone.
!macro customInstall
  ReadRegStr $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\eb21db44-fcb4-534f-8d9b-4d349c078caf" "DisplayIcon"
  StrCmp $0 "" scriptzen_legacy_done
  StrCpy $1 $0 -2
  IfFileExists "$1" scriptzen_legacy_done
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\eb21db44-fcb4-534f-8d9b-4d349c078caf"
  scriptzen_legacy_done:
!macroend
