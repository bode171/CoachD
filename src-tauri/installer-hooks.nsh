; Schutz der Nutzerdaten (Drills, Plans, Lizenz) im Windows-Installer.
; 1. Beim Öffnen des Installers: Kopie der Datenbank nach %LOCALAPPDATA%\CoachD-Datenkopie\<Datum-Uhrzeit>.
;    (Reine Vorsorge: Die Seite „Vor der Installation deinstallieren“ gibt es in installer.nsi nicht mehr.)
;    Jede Kopie hat ihren eigenen Ordner – eine gute wird nie überschrieben.
; 2. Nach der Installation: Sind die Daten dabei verschwunden, kommen sie aus der Kopie zurück.
; 3. Beim Deinstallieren: Die Daten bleiben immer erhalten, auch mit /DELETEAPPDATA.

!define COACHD_DATA "$LOCALAPPDATA\app.coachd.desktop\EBWebView\Default"
!define COACHD_LOCK "${COACHD_DATA}\IndexedDB\http_tauri.localhost_0.indexeddb.leveldb\LOCK"

Var CoachdCopy ; Ordner der Kopie, leer = keine

!define MUI_CUSTOMFUNCTION_GUIINIT CoachdSaveData

Function CoachdSaveData
  IfFileExists "${COACHD_DATA}\IndexedDB\*.*" 0 done
check:
  ; Läuft CoachD noch, ist die Datenbank gesperrt und die Kopie wäre unvollständig
  IfFileExists "${COACHD_LOCK}" 0 copy
  ClearErrors
  FileOpen $0 "${COACHD_LOCK}" a
  IfErrors running
  FileClose $0
  Goto copy
running:
  MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "CoachD ist noch geöffnet. Bitte sichere deine Arbeit, schließe CoachD und klicke dann auf „Wiederholen“." IDRETRY check
  Quit
copy:
  ${GetTime} "" "L" $0 $1 $2 $3 $4 $5 $6
  StrCpy $CoachdCopy "$LOCALAPPDATA\CoachD-Datenkopie\$2-$1-$0_$4-$5-$6"
  CreateDirectory "$CoachdCopy"
  CopyFiles /SILENT "${COACHD_DATA}\IndexedDB" "$CoachdCopy"
  CopyFiles /SILENT "${COACHD_DATA}\Local Storage" "$CoachdCopy"
done:
FunctionEnd

!macro NSIS_HOOK_POSTINSTALL
  StrCmp $CoachdCopy "" coachd_restore_done
  IfFileExists "${COACHD_DATA}\IndexedDB\*.*" coachd_restore_done 0
  CreateDirectory "${COACHD_DATA}"
  CopyFiles /SILENT "$CoachdCopy\IndexedDB" "${COACHD_DATA}"
  CopyFiles /SILENT "$CoachdCopy\Local Storage" "${COACHD_DATA}"
coachd_restore_done:
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  StrCpy $DeleteAppDataCheckboxState 0
!macroend
