; 卸载器「同时删除用户数据」选项（wave11-deploy S1；拍板口径 docs/dev/release-acceptance.md §4-1）。
; 勾选时只删壳私有用户数据 %APPDATA%\light-studio（活跃站点与截图环回指针）及
; %APPDATA%\@psb\desktop（Electron 私有 userData：最近项目列表、语言偏好、加密凭据、窗口边界、日志与缓存；若 @psb 为空则一并移走空目录）；
; （NSIS $APPDATA = 当前用户 Roaming AppData）；
; 任何情况下不枚举、不删除用户项目目录——本脚本不得出现任何按项目位置推导的删除路径。
; 静默卸载（/S，含自动更新走的静默链）不显示自定义页，$PSB_DeleteUserData 保持为空，
; 用户数据一律不动。
;
; 挂点说明（electron-builder 26.15.3 assisted 模板）：
; - 全部内容包在 !ifdef BUILD_UNINSTALLER 里：本文件同时被预置进安装器与卸载器两次
;   编译，裸的 un.* 函数会进主安装脚本、触发 makensis 6020（有卸载器代码但没调
;   WriteUninstaller——electron-builder 把警告当错误）。
; - customUnWelcomePage 在卸载向导开头展开，紧跟默认欢迎页之后、MUI_UNPAGE_INSTFILES
;   之前注册复选框页（注意：页面命令是 UninstPage，没有 UninstallPage 这个命令）；
;   卸载 section（customUnInstall 所在）在 INSTFILES 页才执行，勾选结果必然先于删除
;   动作落进 $PSB_DeleteUserData。
; - customUnInstall 在卸载 section 开头展开（uninstaller.nsh）。

!include nsDialogs.nsh
!include LogicLib.nsh

!ifdef BUILD_UNINSTALLER

Var PSB_DeleteUserData
Var PSB_Checkbox

!macro customUnWelcomePage
  !insertmacro MUI_UNPAGE_WELCOME
  UninstPage custom un.psbUserDataPage un.psbUserDataPageLeave
!macroend

Function un.psbUserDataPage
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}
  ${NSD_CreateCheckbox} 0 0 100% 12u "同时删除用户数据（最近项目列表等壳私有数据；不影响项目目录）"
  Pop $PSB_Checkbox
  ${NSD_SetState} $PSB_Checkbox ${BST_UNCHECKED}
  nsDialogs::Show
FunctionEnd

Function un.psbUserDataPageLeave
  ${NSD_GetState} $PSB_Checkbox $1
  ${If} $1 == ${BST_CHECKED}
    StrCpy $PSB_DeleteUserData 1
  ${Else}
    StrCpy $PSB_DeleteUserData 0
  ${EndIf}
FunctionEnd

!macro customUnInstall
  ${If} $PSB_DeleteUserData == 1
    RMDir /r "$APPDATA\light-studio"
    RMDir /r "$APPDATA\@psb\desktop"
    RMDir "$APPDATA\@psb"
  ${EndIf}
!macroend

!endif
