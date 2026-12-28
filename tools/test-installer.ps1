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

# Fenster des Installers: Texte aller Elemente lesen, „Weiter“ (Knopf 1) klicken
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type -Namespace Win -Name Api -MemberDefinition @'
[DllImport("user32.dll")] public static extern System.IntPtr GetDlgItem(System.IntPtr h, int id);
[DllImport("user32.dll")] public static extern bool PostMessage(System.IntPtr h, uint m, System.IntPtr w, System.IntPtr l);
[DllImport("user32.dll")] public static extern bool IsWindowEnabled(System.IntPtr h);
'@
function Get-SetupWindow {
  $class = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ClassNameProperty, '#32770')
  [Windows.Automation.AutomationElement]::RootElement.FindAll('Children', $class) | Where-Object { $_.Current.Name -match 'CoachD' } | Select-Object -First 1
}
function Get-Texts($Window) {
  ($Window.FindAll('Descendants', [Windows.Automation.Condition]::TrueCondition) | ForEach-Object { $_.Current.Name } | Where-Object { $_ }) -join ' | '
}
function Wait-SetupWindow {
  foreach ($i in 1..60) { $w = Get-SetupWindow; if ($w) { return $w }; Start-Sleep 1 }
  throw 'Fenster erscheint nicht'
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
  'dialogs' {
    # Installer von Hand durchklicken: nirgends „deinstallieren“, Daten bleiben
    $key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\CoachD'
    Set-ItemProperty $key DisplayVersion '1.4.0' # als wäre eine ältere Version da
    $setup = Start-Process $Installer -PassThru
    $seen = @()
    foreach ($i in 1..90) {
      $h = (Wait-SetupWindow).Current.NativeWindowHandle
      $seen += Get-Texts (Get-SetupWindow)
      if ((Get-ItemProperty $key).DisplayVersion -ne '1.4.0') { break }
      $next = [Win.Api]::GetDlgItem([IntPtr]$h, 1)
      if ([Win.Api]::IsWindowEnabled($next)) { $null = [Win.Api]::PostMessage($next, 0xF5, [IntPtr]::Zero, [IntPtr]::Zero) }
      Start-Sleep 1
    }
    Start-Sleep 5
    $pages = ($seen | Select-Object -Unique) -join "`n"
    Write-Host $pages
    Assert ((Get-ItemProperty $key).DisplayVersion -ne '1.4.0') 'Installer von Hand durchgeklickt'
    Assert ($pages -match 'CoachD') 'Texte der Seiten gelesen'
    Assert ($pages -notmatch 'deinstallier') 'Keine Auswahl zum Deinstallieren'
    Assert (Test-Path $db) 'Daten nach dem Durchklicken da'
    $setup | Stop-Process -Force
    Start-Sleep 2
    Start-Process "$env:LOCALAPPDATA\CoachD\uninstall.exe"
    $w = Wait-SetupWindow
    Start-Sleep 2
    $texts = Get-Texts $w
    Write-Host $texts
    Assert ($texts -match 'CoachD') 'Texte des Deinstallers gelesen'
    Assert ($texts -notmatch 'Anwendungsdaten') 'Kein Kaestchen zum Loeschen der Daten'
    $null = [Win.Api]::PostMessage([IntPtr]$w.Current.NativeWindowHandle, 0x10, [IntPtr]::Zero, [IntPtr]::Zero)
    Start-Sleep 3
    Get-Process Un_A, Un, Au_ -ErrorAction SilentlyContinue | Stop-Process -Force
  }
  'uninstall' {
    # Selbst mit /DELETEAPPDATA bleiben Daten und Sicherung erhalten
    Invoke-Setup "$env:LOCALAPPDATA\CoachD\uninstall.exe" '/S', '/DELETEAPPDATA'
    Start-Sleep 15
    Assert (-not (Test-Path $app)) 'Programm entfernt'
    Assert (Test-Path $db) 'Daten bleiben nach der Deinstallation'
    Assert (Test-Path "$([Environment]::GetFolderPath('MyDocuments'))\CoachD-Sicherungen\CoachD-Auto *.coachd") 'Sicherung uebersteht Deinstallation'
  }
}
