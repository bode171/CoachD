# CI-Test des Installers auf einem frischen Windows. NICHT auf einem PC mit echten CoachD-Daten starten: löscht App-Daten.
param([string]$Step, [string]$Installer)
$ErrorActionPreference = 'Stop'
if (-not $env:CI) { throw 'Nur in der CI' }
trap {
  $files = (Get-ChildItem "$env:LOCALAPPDATA\CoachD", $data -ErrorAction SilentlyContinue).Name -join ', '
  $running = (Get-Process coachd, msedgewebview2, *setup* -ErrorAction SilentlyContinue | Group-Object Name | ForEach-Object { "$($_.Name) x$($_.Count)" }) -join ', '
  $arguments = (Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Where-Object CommandLine -NotMatch '--type=' | Select-Object -First 1).CommandLine
  Write-Host "::error::$Step Zeile $($_.InvocationInfo.ScriptLineNumber): $_ | Dateien: $files | Prozesse: $running | WebView2: $arguments"
  exit 1
}
$data = "$env:LOCALAPPDATA\app.coachd.desktop"
$db = "$data\EBWebView\Default\IndexedDB"
$copies = "$env:LOCALAPPDATA\CoachD-Datenkopie"
$app = "$env:LOCALAPPDATA\CoachD\coachd.exe"

function Start-App {
  $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--remote-debugging-port=9333'
  # Mit Administratorrechten (wie in der CI) zählt nur die Richtlinie, nicht die Umgebungsvariable
  $key = 'HKLM:\SOFTWARE\Policies\Microsoft\Edge\WebView2\AdditionalBrowserArguments'
  $null = New-Item $key -Force
  Set-ItemProperty $key 'coachd.exe' '--remote-debugging-port=9333'
  Start-Process $app
}
function Stop-App {
  $p = Get-Process coachd
  $null = $p.CloseMainWindow()
  $p | Wait-Process -Timeout 20
  Start-Sleep 5
}
function Invoke-Setup([string]$Path, [string[]]$Arguments) {
  $p = Start-Process $Path -ArgumentList $Arguments -PassThru
  if (-not $p.WaitForExit(180000)) { throw "Haengt: $Path" }
}
function Assert($Condition, [string]$Text) {
  if (-not $Condition) { Write-Host "::error::$Text"; exit 1 }
  Write-Host "::notice::OK: $Text"
}

switch ($Step) {
  'backup' {
    # Ausgangslage: veröffentlichte 1.4.0 mit Daten, dann Update auf den neuen Installer
    Invoke-WebRequest 'https://github.com/bode171/CoachD/releases/download/v1.4.0/CoachD_1.4.0_x64-setup.exe' -OutFile old.exe
    Invoke-Setup (Resolve-Path old.exe) '/P'
    Invoke-Setup $Installer '/P'
    Start-App
    node tools/test-installer.mjs backup
    if ($LASTEXITCODE) { throw 'Sicherung fehlgeschlagen' }
    Stop-App
    Assert (Test-Path $db) 'Datenbank angelegt'
  }
  'update' {
    # Installer kopiert die Daten; gehen sie währenddessen verloren, legt er sie zurück
    $watch = Start-Job -ArgumentList $data, $copies {
      param($data, $copies)
      while (-not (Test-Path "$copies\*\Local Storage\leveldb\CURRENT")) { Start-Sleep -Milliseconds 5 }
      Remove-Item $data -Recurse -Force
      'geloescht'
    }
    Start-Sleep 5
    Invoke-Setup $Installer '/P'
    $deleted = Receive-Job $watch -Wait
    Assert (Test-Path "$copies\*\IndexedDB\*\CURRENT") 'Kopie vor dem Update angelegt'
    Assert ($deleted -eq 'geloescht') 'Datenverlust simuliert'
    Assert (Test-Path $db) 'Daten nach dem Update zurueckgelegt'
    Start-App
    node tools/test-installer.mjs check
    if ($LASTEXITCODE) { throw 'Drill nach dem Update nicht lesbar' }
    Stop-App
  }
  'uninstall' {
    # Schlimmster Fall: Deinstallation mit Löschen der App-Daten. Die Sicherung in Dokumente bleibt.
    Invoke-Setup "$env:LOCALAPPDATA\CoachD\uninstall.exe" '/S', '/DELETEAPPDATA'
    Start-Sleep 15
    Assert (-not (Test-Path $data)) 'App-Daten geloescht'
    Assert (Test-Path "$([Environment]::GetFolderPath('MyDocuments'))\CoachD-Sicherungen\CoachD-Auto *.coachd") 'Sicherung uebersteht Deinstallation'
  }
}
