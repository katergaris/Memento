; Installatore di Memento Connettore (Inno Setup 6).
; Lo costruisce .github/workflows/connettore.yml:
;   iscc /DVersion=0.2.0 /DStage=<cartella preparata> connettore.iss
; La cartella preparata contiene memento-connettore.exe (Node), app\ (codice
; e node_modules), tray.ps1, "Memento Connettore.vbs" e icon.ico.
#ifndef Version
  #define Version "0.0.0"
#endif
#ifndef Stage
  #define Stage "..\..\stage"
#endif

[Setup]
AppId={{6C1C5E2A-6E0B-4B8B-9A57-4D1E9B3F7A21}
AppName=Memento Connettore
AppVersion={#Version}
AppPublisher=Memento
AppPublisherURL=https://github.com/katergaris/Memento
DefaultDirName={autopf}\Memento Connettore
DisableProgramGroupPage=yes
PrivilegesRequired=admin
OutputDir=..\..\dist
OutputBaseFilename=Memento-Connettore-Setup-{#Version}
SetupIconFile=icon.ico
UninstallDisplayIcon={app}\icon.ico
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
CloseApplications=no

[Languages]
Name: "it"; MessagesFile: "compiler:Languages\Italian.isl"
Name: "en"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "startup"; Description: "Avvia con Windows"; GroupDescription: "Avvio:"

[Files]
Source: "{#Stage}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\Memento Connettore"; Filename: "{sys}\wscript.exe"; Parameters: """{app}\Memento Connettore.vbs"""; IconFilename: "{app}\icon.ico"
Name: "{userstartup}\Memento Connettore"; Filename: "{sys}\wscript.exe"; Parameters: """{app}\Memento Connettore.vbs"""; IconFilename: "{app}\icon.ico"; Tasks: startup

[Run]
; Firewall: telefoni sul Wi-Fi (47600 TCP) e ricerca (47601 UDP), solo reti private.
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=""Memento Connettore"""; Flags: runhidden
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall add rule name=""Memento Connettore"" dir=in action=allow program=""{app}\memento-connettore.exe"" profile=private,domain enable=yes"; Flags: runhidden
Filename: "{sys}\wscript.exe"; Parameters: """{app}\Memento Connettore.vbs"""; Description: "Avvia Memento Connettore"; Flags: nowait postinstall skipifsilent runasoriginaluser
Filename: "{sys}\wscript.exe"; Parameters: """{app}\Memento Connettore.vbs"""; Flags: nowait skipifnotsilent runasoriginaluser

[UninstallRun]
Filename: "{sys}\taskkill.exe"; Parameters: "/F /IM memento-connettore.exe"; Flags: runhidden; RunOnceId: "StopConnettore"
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -Command ""Get-CimInstance Win32_Process -Filter \""Name='powershell.exe'\"" | Where-Object {{ $_.CommandLine -like '*Memento Connettore*tray.ps1*' } | ForEach-Object {{ Stop-Process -Id $_.ProcessId -Force }"""; Flags: runhidden; RunOnceId: "StopTray"
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=""Memento Connettore"""; Flags: runhidden; RunOnceId: "Firewall"

[Code]
// Prima di copiare i file (anche negli aggiornamenti): si chiudono il
// connettore e la sua icona. I dati restano nella cartella dell'utente.
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Code: Integer;
begin
  Exec(ExpandConstant('{sys}\taskkill.exe'), '/F /IM memento-connettore.exe', '', SW_HIDE, ewWaitUntilTerminated, Code);
  Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'),
    '-NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name=''powershell.exe''\" | Where-Object { $_.CommandLine -like ''*Memento Connettore*tray.ps1*'' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"',
    '', SW_HIDE, ewWaitUntilTerminated, Code);
  Sleep(800);
  Result := '';
end;
