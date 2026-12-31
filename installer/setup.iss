; 由 installer/build.mjs 调用，不要单独编译。Inno Setup 没带中文，下面只翻译会看到的句子。
[Setup]
AppId={{6B1B0B52-6B0E-4C5F-9C0E-7D2E7A7C41D3}
AppName=VTS-Mutter
AppVersion={#Version}
AppVerName=VTS-Mutter {#Version}
AppPublisher=Saisaki
AppPublisherURL=https://github.com/SodaSolas/VTS-Mutter
DefaultDirName={autopf}\VTS-Mutter
DisableProgramGroupPage=yes
DisableWelcomePage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.19041
AppMutex=VTS-Mutter-8790
SetupIconFile={#Stage}\public\favicon.ico
UninstallDisplayIcon={app}\VTS-Mutter.exe
WizardStyle=modern
Compression=lzma2/max
SolidCompression=yes
OutputDir={#Out}
OutputBaseFilename=VTS-Mutter-Setup-{#Version}

[Files]
Source: "{#Stage}\*"; DestDir: "{app}"; Flags: recursesubdirs ignoreversion

[InstallDelete]
; 升级时清掉旧版的程序文件，设置和授权在 data 里，保留
Type: filesandordirs; Name: "{app}\lib"
Type: filesandordirs; Name: "{app}\public"
Type: filesandordirs; Name: "{app}\vendor"
Type: files; Name: "{app}\data\capture-*.exe"

[UninstallDelete]
Type: filesandordirs; Name: "{app}\data"

[Tasks]
Name: desktop; Description: "在桌面放一个快捷方式"

[Icons]
Name: "{autoprograms}\VTS-Mutter"; Filename: "{app}\VTS-Mutter.exe"
Name: "{autodesktop}\VTS-Mutter"; Filename: "{app}\VTS-Mutter.exe"; Tasks: desktop; Check: WantsDesktopIcon

[Run]
Filename: "{app}\VTS-Mutter.exe"; Description: "现在打开 VTS-Mutter"; Flags: nowait postinstall skipifsilent

[Code]
{ 插件自己更新时会带 /RELAUNCH=1，用户删掉的桌面快捷方式不放回来。重新打开由更新助手负责，见 tray.cs }
function WantsDesktopIcon(): Boolean;
begin
  Result := (ExpandConstant('{param:relaunch|0}') <> '1') or FileExists(ExpandConstant('{autodesktop}\VTS-Mutter.lnk'));
end;

[Messages]
SetupAppTitle=安装
SetupWindowTitle=安装 %1
UninstallAppTitle=卸载
UninstallAppFullTitle=卸载 %1
ButtonBack=上一步
ButtonNext=下一步
ButtonInstall=安装
ButtonCancel=取消
ButtonFinish=完成
ButtonBrowse=浏览...
ButtonWizardBrowse=浏览...
ButtonYes=是
ButtonNo=否
ButtonOK=确定
ClickNext=
BeveledLabel=
WizardSelectDir=安装位置
SelectDirDesc=把 [name] 装到哪里？
SelectDirLabel3=[name] 会安装到下面的文件夹。
SelectDirBrowseLabel=想换位置就点“浏览”。
DiskSpaceMBLabel=至少需要 [mb] MB 空间。
WizardSelectTasks=附加选项
SelectTasksDesc=还要做什么？
SelectTasksLabel2=选好后点“下一步”。
WizardReady=准备安装
ReadyLabel1=可以开始安装 [name] 了。
ReadyLabel2a=点“安装”开始，想改设置就点“上一步”。
ReadyLabel2b=点“安装”开始。
ReadyMemoDir=安装位置：
ReadyMemoTasks=附加选项：
WizardPreparing=正在准备
PreparingDesc=正在准备安装 [name]。
WizardInstalling=正在安装
InstallingLabel=正在安装 [name]，请稍等。
StatusExtractFiles=正在复制文件...
StatusCreateIcons=正在创建快捷方式...
StatusSavingUninstall=正在保存卸载信息...
StatusRunProgram=正在收尾...
FinishedHeadingLabel=[name] 装好了
FinishedLabelNoIcons=以后从开始菜单打开 [name]。
FinishedLabel=以后从开始菜单或桌面打开 [name]。运行时图标在右下角托盘里，右键可以退出。
ClickFinish=点“完成”关闭安装程序。
ExitSetupTitle=退出安装
ExitSetupMessage=还没有装完，现在退出就不会安装。%n%n确定退出吗？
DirExists=文件夹：%n%n%1%n%n已经存在，仍然装到这里吗？
DirExistsTitle=文件夹已存在
SetupAppRunningError=%1 正在运行。%n%n请在右下角托盘图标上右键退出，再点“确定”继续。
UninstallAppRunningError=%1 正在运行。%n%n请在右下角托盘图标上右键退出，再点“确定”继续。
WinVersionTooLowError=需要 Windows 10 2004 以上。
OnlyOnTheseArchitectures=只能在 64 位 Intel/AMD 处理器的 Windows 上运行：%n%n%1
ConfirmUninstall=确定卸载 %1 吗？设置和 VTube Studio 授权会一起删除。
UninstallStatusLabel=正在卸载 %1，请稍等。
WizardUninstalling=正在卸载
StatusUninstalling=正在卸载 %1...
UninstalledAll=%1 已卸载。
UninstalledMost=%1 已卸载，有些文件没能删除，可以手动删掉。
