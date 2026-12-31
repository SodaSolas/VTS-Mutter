; VTS-Mutter 安装包。由 installer/build.mjs 调用，不要单独编译。
; 界面和 VTS-Fidget 的安装包是同一套，改样式时两边一起改。

[Setup]
AppId={{6B1B0B52-6B0E-4C5F-9C0E-7D2E7A7C41D3}
AppName=VTS-Mutter
AppVersion={#Version}
AppVerName=VTS-Mutter {#Version}
AppPublisher=Saisaki
AppPublisherURL=https://github.com/SodaSolas/VTS-Mutter
AppSupportURL=https://github.com/SodaSolas/VTS-Mutter/issues
AppUpdatesURL=https://github.com/SodaSolas/VTS-Mutter/releases
VersionInfoVersion={#Version}
; 只装给当前用户，不需要管理员权限，设置也能直接存在程序旁边
PrivilegesRequired=lowest
DefaultDirName={autopf}\VTS-Mutter
DisableProgramGroupPage=yes
DisableDirPage=no
DisableReadyPage=yes
DisableWelcomePage=yes
AppendDefaultDirName=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.19041
; 插件没有窗口，安装程序关不掉它，由下面的 AskToQuit 请它自己退出
CloseApplications=no
RestartApplications=no
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
SetupIconFile={#Stage}\public\favicon.ico
WizardSmallImageFile=small-*.png
WizardImageFile=side-*.png
UninstallDisplayIcon={app}\VTS-Mutter.exe
OutputDir={#Out}
OutputBaseFilename=VTS-Mutter-Setup-{#Version}
#ifdef Sign
SignTool=saisaki
#endif

[Languages]
; 跟着系统走。都对不上时用第一个，所以英文在前
Name: "en"; MessagesFile: "compiler:Default.isl"
Name: "zh"; MessagesFile: "compiler:Default.isl,zh-CN.isl"

[CustomMessages]
zh.MyWhere=装到哪里
zh.MyBrowse=浏览
zh.MyCancel=取消
zh.MyTitle=安装 VTS-Mutter
zh.MyAbout=版本 {#Version}，约占 104 MB，只装给当前用户。
zh.MyAboutRunning=版本 {#Version}。VTS-Mutter 正在运行，安装时会先关掉它，你的设置都会留着。
zh.MyInstall=安装
zh.MyShortcut=在桌面放一个快捷方式
zh.MyStillRunning=VTS-Mutter 还在运行
zh.MyWillClose=点“继续”会先关掉它，再装新版本。你的设置都会留着。
zh.MyNotYet=现在还不能安装
zh.MyContinue=继续
zh.MyInstalling=正在安装
zh.MySeconds=几秒钟就好。
zh.MyFinish=完成
zh.MyInstalled=装好了
zh.MyTray=它在右下角托盘里运行，右键图标可以退出。第一次连接时，在 VTube Studio 的弹窗里点“允许”。
zh.MyOpenNow=现在打开
zh.MyUnfinished=没有装完
zh.MyDidNotQuit=VTS-Mutter 没有退出，这次没有安装。
zh.MyRetry=VTS-Mutter 还在运行。请在右下角托盘图标上右键退出，再点“重试”。
zh.MyDeleteData=要把设置和 VTube Studio 授权也删掉吗？%n选“否”会留着，以后重装还能接着用。
en.MyWhere=Install to
en.MyBrowse=Browse
en.MyCancel=Cancel
en.MyTitle=Install VTS-Mutter
en.MyAbout=Version {#Version}, about 104 MB, for the current user only.
en.MyAboutRunning=Version {#Version}. VTS-Mutter is running and will be closed first. Your settings are kept.
en.MyInstall=Install
en.MyShortcut=Add a desktop shortcut
en.MyStillRunning=VTS-Mutter is running
en.MyWillClose=Click Continue to close it and install the new version. Your settings are kept.
en.MyNotYet=Can’t install yet
en.MyContinue=Continue
en.MyInstalling=Installing
en.MySeconds=This takes a few seconds.
en.MyFinish=Finish
en.MyInstalled=Installed
en.MyTray=It runs in the system tray. Right-click its icon to quit. The first time it connects, click Allow in VTube Studio.
en.MyOpenNow=Open it now
en.MyUnfinished=Not fully installed
en.MyDidNotQuit=VTS-Mutter didn’t quit, so nothing was installed.
en.MyRetry=VTS-Mutter is still running. Right-click its icon in the system tray to quit, then click Retry.
en.MyDeleteData=Also delete your settings and VTube Studio authorization?%nChoose No to keep them for the next time you install.

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"

[Files]
Source: "{#Stage}\*"; DestDir: "{app}"; Flags: recursesubdirs ignoreversion

[InstallDelete]
; 升级时清掉旧版的程序文件，设置和授权在 data 里，保留。
; 自动更新装到一半失败时，由更新助手用备份还原，见 tray.cs
Type: filesandordirs; Name: "{app}\lib"
Type: filesandordirs; Name: "{app}\public"
Type: filesandordirs; Name: "{app}\vendor"
Type: files; Name: "{app}\data\capture-*.exe"

[UninstallDelete]
Type: files; Name: "{app}\data\capture-*.exe"

[Icons]
Name: "{autoprograms}\VTS-Mutter"; Filename: "{app}\VTS-Mutter.exe"
Name: "{autodesktop}\VTS-Mutter"; Filename: "{app}\VTS-Mutter.exe"; Tasks: desktopicon; Check: WantsDesktopIcon

[Run]
Filename: "{app}\VTS-Mutter.exe"; Description: "{cm:LaunchProgram,VTS-Mutter}"; Flags: nowait postinstall skipifsilent

[Code]
{ ---- 界面 ----
  原生向导照常在底下运行，上面盖一整层自己画的面板；按钮只是替用户去点原生按钮。
  颜色和 public/style.css 一致。回车、Esc 仍由原生按钮响应。 }
const
  LeftX = 192;
  ContentW = 320;

type
  TButtonBox = record
    Outer, Inner: TPanel;
  end;
  TCheck = record
    Box, Fill: TPanel;
    Text: TNewStaticText;
    On: Boolean;
  end;

var
  Skin, BarBack, BarFill: TPanel;
  Title, Sub, DirLabel: TNewStaticText;
  PathBox: TButtonBox;
  PathEdit: TNewEdit;
  Primary, Secondary, Browse: TButtonBox;
  Check: TCheck;
  Finished, TaskRead: Boolean;

function DwmSetWindowAttribute(Wnd: HWND; Attr: Integer; var Value: Integer; Size: Integer): Integer;
  external 'DwmSetWindowAttribute@dwmapi.dll stdcall delayload';

function Ink: TColor; begin Result := StrToColor('#1c1a1b'); end;
function Soft: TColor; begin Result := StrToColor('#6a6366'); end;
function Line: TColor; begin Result := StrToColor('#d9d3d6'); end;
function Side: TColor; begin Result := StrToColor('#f1eff0'); end;
function Rose: TColor; begin Result := StrToColor('#d01c57'); end;

{ 运行中的 exe 不能以写方式打开 }
function IsRunning(Exe: String): Boolean;
var
  F: TFileStream;
begin
  Result := False;
  if not FileExists(Exe) then
    Exit;
  try
    F := TFileStream.Create(Exe, fmOpenReadWrite);
    F.Free;
  except
    Result := True;
  end;
end;

function MakePanel(Parent: TWinControl; X, Y, W, H: Integer; Color: TColor): TPanel;
begin
  Result := TPanel.Create(WizardForm);
  Result.Parent := Parent;
  Result.BevelOuter := bvNone;
  Result.ParentBackground := False;
  Result.Color := Color;
  Result.SetBounds(X, Y, W, H);
end;

function MakeText(Y, Size: Integer; Color: TColor): TNewStaticText;
begin
  Result := TNewStaticText.Create(WizardForm);
  Result.Parent := Skin;
  Result.AutoSize := False;
  Result.WordWrap := True;
  Result.Font.Name := 'Microsoft YaHei UI';
  Result.Font.Size := Size;
  Result.Font.Color := Color;
  Result.Color := clWhite;
  Result.SetBounds(ScaleX(LeftX), ScaleY(Y), ScaleX(ContentW), ScaleY(20));
end;

{ 见上面的 [CustomMessages] }
function M(Name: String): String;
begin
  Result := CustomMessage('My' + Name);
end;

{ 1 像素边框：外层是边框色，里层缩进一圈 }
function MakeBox(X, Y, W, H: Integer; Border, Fill, Text: TColor): TButtonBox;
begin
  Result.Outer := MakePanel(Skin, ScaleX(X), ScaleY(Y), ScaleX(W), ScaleY(H), Border);
  Result.Inner := MakePanel(Result.Outer, 1, 1, ScaleX(W) - 2, ScaleY(H) - 2, Fill);
  Result.Inner.Font.Name := 'Microsoft YaHei UI';
  Result.Inner.Font.Size := 9;
  Result.Inner.Font.Color := Text;
end;

procedure PrimaryClick(Sender: TObject);
begin
  if WizardForm.NextButton.Enabled then
    WizardForm.NextButton.OnClick(WizardForm.NextButton);
end;

procedure SecondaryClick(Sender: TObject);
begin
  if WizardForm.CancelButton.Enabled then
    WizardForm.CancelButton.OnClick(WizardForm.CancelButton);
end;

procedure PathChange(Sender: TObject);
begin
  WizardForm.DirEdit.Text := PathEdit.Text;
end;

procedure BrowseClick(Sender: TObject);
begin
  WizardForm.DirBrowseButton.OnClick(WizardForm.DirBrowseButton);
  PathEdit.Text := WizardForm.DirEdit.Text;
end;

procedure SetCheck(Value: Boolean);
begin
  Check.On := Value;
  if Value then begin
    Check.Box.Color := Ink;
    Check.Fill.Color := Ink;
    Check.Fill.Caption := #$2713;
  end else begin
    Check.Box.Color := Soft;
    Check.Fill.Color := clWhite;
    Check.Fill.Caption := '';
  end;
  if Finished and (WizardForm.RunList.Items.Count > 0) then
    WizardForm.RunList.Checked[0] := Value;
end;

procedure CheckClick(Sender: TObject);
begin
  SetCheck(not Check.On);
end;

procedure ShowCheck(Y: Integer; Text: String; Value: Boolean);
begin
  Check.Box.Top := ScaleY(Y);
  Check.Text.Top := ScaleY(Y - 1);
  Check.Text.Caption := Text;
  Check.Box.Visible := True;
  Check.Text.Visible := True;
  SetCheck(Value);
end;

procedure InitializeWizard();
var
  Value: Integer;
begin
  WizardForm.ClientWidth := ScaleX(540);
  WizardForm.ClientHeight := ScaleY(314);
  Skin := MakePanel(WizardForm, 0, 0, WizardForm.ClientWidth, WizardForm.ClientHeight, clWhite);

  WizardForm.WizardBitmapImage.Parent := Skin;
  WizardForm.WizardBitmapImage.Stretch := True;
  WizardForm.WizardBitmapImage.SetBounds(0, 0, ScaleX(164), WizardForm.ClientHeight);

  Title := MakeText(28, 15, Ink);
  Title.Font.Style := [fsBold];
  Title.Height := ScaleY(32);
  Sub := MakeText(64, 9, Soft);
  Sub.Height := ScaleY(80);

  DirLabel := MakeText(108, 9, Ink);
  DirLabel.Caption := M('Where');
  PathBox := MakeBox(LeftX, 130, 246, 30, Line, clWhite, Ink);
  PathEdit := TNewEdit.Create(WizardForm);
  PathEdit.Parent := PathBox.Inner;
  PathEdit.BorderStyle := bsNone;
  PathEdit.Font.Name := 'Microsoft YaHei UI';
  PathEdit.Font.Size := 9;
  PathEdit.Font.Color := Ink;
  PathEdit.SetBounds(ScaleX(8), ScaleY(6), PathBox.Inner.Width - ScaleX(16), ScaleY(18));
  PathEdit.Text := WizardForm.DirEdit.Text;
  PathEdit.OnChange := @PathChange;
  Browse := MakeBox(LeftX + 254, 130, 66, 30, Line, clWhite, Ink);
  Browse.Inner.Caption := M('Browse');
  Browse.Inner.OnClick := @BrowseClick;

  Check.Box := MakePanel(Skin, ScaleX(LeftX), 0, ScaleX(17), ScaleY(17), Soft);
  Check.Fill := MakePanel(Check.Box, 1, 1, Check.Box.Width - 2, Check.Box.Height - 2, clWhite);
  Check.Fill.Font.Name := 'Segoe UI Symbol';
  Check.Fill.Font.Size := 8;
  Check.Fill.Font.Color := clWhite;
  Check.Fill.OnClick := @CheckClick;
  Check.Text := MakeText(0, 9, Ink);
  Check.Text.Left := ScaleX(LeftX + 26);
  Check.Text.Width := ScaleX(ContentW - 26);
  Check.Text.OnClick := @CheckClick;

  BarBack := MakePanel(Skin, ScaleX(LeftX), ScaleY(112), ScaleX(ContentW), ScaleY(6), Line);
  BarFill := MakePanel(BarBack, 0, 0, 0, BarBack.Height, Rose);

  Primary := MakeBox(LeftX + ContentW - 96, 254, 96, 32, Ink, Ink, clWhite);
  Primary.Inner.OnClick := @PrimaryClick;
  Secondary := MakeBox(LeftX + ContentW - 96 - 8 - 72, 254, 72, 32, Line, clWhite, Ink);
  Secondary.Inner.Caption := M('Cancel');
  Secondary.Inner.OnClick := @SecondaryClick;

  { Windows 11：标题栏跟着变白；旧系统没有这个属性，保持原样 }
  try
    Value := clWhite;
    DwmSetWindowAttribute(WizardForm.Handle, 35, Value, 4);
    Value := Ink;
    DwmSetWindowAttribute(WizardForm.Handle, 36, Value, 4);
  except
  end;
end;

{ 附加选项已经放在第一页 }
function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := PageID = wpSelectTasks;
end;

procedure CurPageChanged(PageID: Integer);
var
  OnDir: Boolean;
begin
  OnDir := PageID = wpSelectDir;
  DirLabel.Visible := OnDir;
  PathBox.Outer.Visible := OnDir;
  Browse.Outer.Visible := OnDir;
  Check.Box.Visible := False;
  Check.Text.Visible := False;
  BarBack.Visible := PageID = wpInstalling;
  Primary.Outer.Visible := PageID <> wpInstalling;
  Secondary.Outer.Visible := PageID <> wpFinished;
  if PageID = wpInstalling then
    Secondary.Outer.Left := ScaleX(LeftX + ContentW) - Secondary.Outer.Width
  else
    Secondary.Outer.Left := Primary.Outer.Left - ScaleX(8) - Secondary.Outer.Width;
  Sub.Font.Color := Soft;

  case PageID of
    wpSelectDir: begin
      Title.Caption := M('Title');
      Sub.Caption := M('About');
      if IsRunning(AddBackslash(PathEdit.Text) + 'VTS-Mutter.exe') then
        Sub.Caption := M('AboutRunning');
      Primary.Inner.Caption := M('Install');
      if not TaskRead then begin
        TaskRead := True;
        { 第一次装默认勾上；升级时看桌面上现在有没有 }
        ShowCheck(178, M('Shortcut'),
          not FileExists(AddBackslash(PathEdit.Text) + 'VTS-Mutter.exe') or
          FileExists(ExpandConstant('{autodesktop}\VTS-Mutter.lnk')));
        WizardForm.ActiveControl := WizardForm.NextButton;
      end else
        ShowCheck(178, M('Shortcut'), Check.On);
    end;
    wpPreparing: begin
      if WizardForm.PreparingYesRadio.Visible then begin
        Title.Caption := M('StillRunning');
        Sub.Caption := M('WillClose');
        WizardForm.PreparingYesRadio.Checked := True;
      end else begin
        Title.Caption := M('NotYet');
        Sub.Caption := WizardForm.PreparingLabel.Caption;
      end;
      Primary.Inner.Caption := M('Continue');
    end;
    wpInstalling: begin
      Title.Caption := M('Installing');
      Sub.Caption := M('Seconds');
    end;
    wpFinished: begin
      Primary.Inner.Caption := M('Finish');
      if WizardForm.RunList.Items.Count > 0 then begin
        Finished := True;
        Title.Caption := M('Installed');
        Sub.Caption := M('Tray');
        ShowCheck(124, M('OpenNow'), True);
      end else begin
        Title.Caption := M('Unfinished');
        Sub.Caption := WizardForm.FinishedLabel.Caption;
      end;
    end;
  end;
end;

procedure CurInstallProgressChanged(CurProgress, MaxProgress: Integer);
begin
  if MaxProgress > 0 then
    BarFill.Width := Round(1.0 * BarBack.Width * CurProgress / MaxProgress);
end;

{ 自动更新时不把用户删掉的桌面快捷方式放回来 }
function WantsDesktopIcon(): Boolean;
var
  Relaunch: Boolean;
begin
  Relaunch := ExpandConstant('{param:relaunch|0}') = '1';
  Result := not Relaunch or FileExists(ExpandConstant('{autodesktop}\VTS-Mutter.lnk'));
end;

{ 托盘程序和它启动的 node 都退出才算 }
function AppRunning(): Boolean;
begin
  Result := IsRunning(ExpandConstant('{app}\VTS-Mutter.exe')) or IsRunning(ExpandConstant('{app}\node.exe'));
end;

{ 托盘程序看到这个文件就退出，见 tray.cs。1.1.0 及更早的版本不认识它 }
procedure AskToQuit();
var
  Flag: String;
  I: Integer;
begin
  Flag := ExpandConstant('{app}\data\quit');
  if not AppRunning() or not SaveStringToFile(Flag, '1', False) then
    Exit;
  for I := 1 to 50 do begin
    if not AppRunning() or ((I > 15) and FileExists(Flag)) then
      Break;
    Sleep(200);
  end;
  DeleteFile(Flag);
end;

{ 一直等到退出或者用户放弃 }
function QuitOrAsk(): Boolean;
begin
  Result := True;
  AskToQuit();
  while Result and AppRunning() do
    Result := SuppressibleMsgBox(M('Retry'),
      mbError, MB_RETRYCANCEL, IDCANCEL) = IDRETRY;
end;

function NextButtonClick(PageID: Integer): Boolean;
begin
  Result := True;
  if (PageID = wpSelectDir) and not WizardSilent then
    if Check.On then
      WizardSelectTasks('desktopicon')
    else
      WizardSelectTasks('!desktopicon');
end;

{ 带 /RELAUNCH=1 的是自动更新，插件已经退出，装完由更新助手重新打开，见 tray.cs }
function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := '';
  if not QuitOrAsk() then
    Result := M('DidNotQuit');
end;

function InitializeUninstall(): Boolean;
begin
  Result := QuitOrAsk();
end;

{ 设置和授权默认留着，重装后还能用；静默卸载时也保留 }
procedure CurUninstallStepChanged(Step: TUninstallStep);
var
  Data: String;
begin
  Data := ExpandConstant('{app}\data');
  if (Step = usPostUninstall) and DirExists(Data) then
    if SuppressibleMsgBox(M('DeleteData'),
      mbConfirmation, MB_YESNO or MB_DEFBUTTON2, IDNO) = IDYES then
    begin
      DelTree(Data, True, True, True);
      RemoveDir(ExpandConstant('{app}'));
    end;
end;
