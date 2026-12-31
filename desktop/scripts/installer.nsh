!include nsDialogs.nsh

!macro customWelcomePage
  !insertmacro skipPageIfUpdated
  !insertmacro MUI_PAGE_WELCOME
!macroend

!macro customUnWelcomePage
  !insertmacro MUI_UNPAGE_WELCOME
  UninstPage custom un.BrainOSDataPage un.BrainOSDataPageLeave
!macroend

!macro customPageAfterChangeDir
  Page custom BrainOSOptionsPage BrainOSOptionsPageLeave
!macroend

!macro customHeader
!ifdef BUILD_UNINSTALLER
  Var BrainOSDeleteData
  Var BrainOSDeleteCheckbox

  Function un.BrainOSDataPage
    !insertmacro MUI_HEADER_TEXT "BrainOS data" "Choose what to keep after uninstalling."
    nsDialogs::Create 1018
    Pop $0
    ${If} $0 == error
      Abort
    ${EndIf}
    ${NSD_CreateLabel} 0 0 100% 30u "BrainOS keeps your activity history and settings by default. Terminal hooks and the login startup entry will be removed either way."
    Pop $0
    ${NSD_CreateCheckbox} 0 38u 100% 18u "Permanently delete my local BrainOS data"
    Pop $BrainOSDeleteCheckbox
    ${If} $BrainOSDeleteData == ${BST_CHECKED}
      ${NSD_Check} $BrainOSDeleteCheckbox
    ${EndIf}
    nsDialogs::Show
  FunctionEnd

  Function un.BrainOSDataPageLeave
    ${NSD_GetState} $BrainOSDeleteCheckbox $BrainOSDeleteData
  FunctionEnd
!else
  Var BrainOSShortcut
  Var BrainOSShortcutCheckbox

  Function BrainOSOptionsPage
    ${If} ${isUpdated}
      Abort
    ${EndIf}
    !insertmacro MUI_HEADER_TEXT "Ready to install BrainOS" "Review your options, then select Install."
    nsDialogs::Create 1018
    Pop $0
    ${If} $0 == error
      Abort
    ${EndIf}
    ${NSD_CreateCheckbox} 0 10u 100% 18u "Create a desktop shortcut"
    Pop $BrainOSShortcutCheckbox
    ${If} $BrainOSShortcut != ${BST_UNCHECKED}
      ${NSD_Check} $BrainOSShortcutCheckbox
    ${EndIf}
    GetDlgItem $0 $HWNDPARENT 1
    SendMessage $0 ${WM_SETTEXT} 0 "STR:$(^InstallBtn)"
    nsDialogs::Show
  FunctionEnd

  Function BrainOSOptionsPageLeave
    ${NSD_GetState} $BrainOSShortcutCheckbox $BrainOSShortcut
  FunctionEnd
!endif
!macroend

!macro customInstall
  ${If} $BrainOSShortcut == ${BST_UNCHECKED}
    WinShell::UninstShortcut "$newDesktopLink"
    Delete "$newDesktopLink"
  ${EndIf}
!macroend

!macro customUnInstall
  ${IfNot} ${isUpdated}
    InitPluginsDir
    File "/oname=$PLUGINSDIR\remove-windows-integration.ps1" "${PROJECT_DIR}\scripts\remove-windows-integration.ps1"
    StrCpy $1 ""
    ${If} $BrainOSDeleteData == ${BST_CHECKED}
      StrCpy $1 "-DeleteData"
    ${EndIf}
    nsExec::ExecToLog '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\remove-windows-integration.ps1" $1'
    Pop $0
    ${If} $0 != 0
      SetErrorLevel 1
      MessageBox MB_OK|MB_ICONEXCLAMATION "BrainOS could not finish cleanup. Open Show details for the error." /SD IDOK
    ${EndIf}
    SetShellVarContext current
    Delete "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}"
    RMDir "$LOCALAPPDATA\brain-os-updater"
  ${EndIf}
!macroend
