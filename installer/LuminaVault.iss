; LuminaVault per-user Windows installer (no admin required).
; Build with:  .\build_installer.ps1
; Output:      dist\LuminaVaultSetup.exe

#define MyAppName "LuminaVault"
#define MyAppVersion "2.4.0"
#define MyAppPublisher "LuminaVault"
#define MyAppURL "https://github.com/ismailmnifl/luminavault"
#define MyAppExeName "pythonw.exe"
#define MyAppTrayScript "pc-server\tray.py"
#define MyAppIcon "pc-server\static\favicon.ico"

[Setup]
AppId={{7F3C2A91-5B4D-4E8A-9C21-6D8E1A4B5F30}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} {#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL={#MyAppURL}/issues
AppUpdatesURL={#MyAppURL}/releases
DefaultDirName={localappdata}\Programs\LuminaVault
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
WizardStyle=modern
OutputDir=..\dist
OutputBaseFilename=LuminaVaultSetup
SetupIconFile=..\pc-server\static\favicon.ico
UninstallDisplayIcon={app}\{#MyAppIcon}
Compression=lzma2/fast
SolidCompression=yes
MinVersion=6.3
CloseApplications=no
RestartApplications=no
AllowNoIcons=yes

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "Create a &desktop shortcut"; GroupDescription: "Shortcuts:"; Flags: checkedonce
Name: "autostart"; Description: "Start LuminaVault automatically when I sign in"; GroupDescription: "Startup:"; Flags: checkedonce

[Files]
Source: "..\dist\LuminaVault\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion
Source: "stop-luminavault.ps1"; Flags: dontcopy

[Icons]
Name: "{autoprograms}\{#MyAppName}"; Filename: "{app}\python\{#MyAppExeName}"; Parameters: """{app}\{#MyAppTrayScript}"""; WorkingDir: "{app}\pc-server"; IconFilename: "{app}\{#MyAppIcon}"; Comment: "Open LuminaVault"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\python\{#MyAppExeName}"; Parameters: """{app}\{#MyAppTrayScript}"""; WorkingDir: "{app}\pc-server"; IconFilename: "{app}\{#MyAppIcon}"; Comment: "Open LuminaVault"; Tasks: desktopicon

[Registry]
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "LuminaVault"; ValueData: """{app}\python\{#MyAppExeName}"" ""{app}\{#MyAppTrayScript}"" --silent"; Flags: uninsdeletevalue; Tasks: autostart

[Run]
Filename: "{app}\python\{#MyAppExeName}"; Parameters: """{app}\{#MyAppTrayScript}"""; WorkingDir: "{app}\pc-server"; Description: "Launch LuminaVault now"; Flags: nowait postinstall skipifsilent

[UninstallRun]
Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""{app}\stop-luminavault.ps1"" -InstallDir ""{app}"""; Flags: runhidden; RunOnceId: "StopLuminaVault"

[UninstallDelete]
Type: filesandordirs; Name: "{app}\pc-server\__pycache__"
Type: files; Name: "{app}\pc-server\data_location.txt"

[Code]
procedure StopRunningApp();
var
  ResultCode: Integer;
  ScriptPath: String;
  AppDir: String;
begin
  ExtractTemporaryFile('stop-luminavault.ps1');
  ScriptPath := ExpandConstant('{tmp}\stop-luminavault.ps1');
  AppDir := ExpandConstant('{app}');
  Exec(
    'powershell.exe',
    '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + ScriptPath + '" -InstallDir "' + AppDir + '"',
    '', SW_HIDE, ewWaitUntilTerminated, ResultCode
  );
  { Give Windows a moment to release loaded DLLs before files are replaced. }
  Exec('cmd.exe', '/c ping -n 3 127.0.0.1 >nul', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  LegacyDb: String;
  LocalDb: String;
  DataFile: String;
begin
  if CurStep = ssInstall then
    StopRunningApp();

  if CurStep = ssPostInstall then
  begin
    { Reuse an existing legacy library instead of starting with an empty DB. }
    LegacyDb := 'D:\LuminaVaultData\luminavault.db';
    LocalDb := ExpandConstant('{localappdata}\LuminaVault\Data\luminavault.db');
    DataFile := ExpandConstant('{app}\pc-server\data_location.txt');
    if FileExists(LegacyDb) and not FileExists(LocalDb) then
      SaveStringToFile(DataFile, 'D:\LuminaVaultData', False);
  end;
end;
