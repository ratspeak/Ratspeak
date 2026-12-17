; Tauri NSIS hooks. Installing replaces a Ratspeak 1.x that was installed for all
; users (an MSI; a per-user 1.x setup is this installer's own earlier version and
; updates in place). Uninstalling also removes Start at login's Run value and
; Windows' record of turning it off.

!include LogicLib.nsh

; The page title on the left and the logo on the right, as Windows wizards lay out.
!define MUI_HEADERIMAGE_RIGHT
!define MUI_WELCOMEPAGE_TEXT "Setup will install $(^NameDA) on this computer.$\r$\n$\r$\nClose any open Ratspeak apps, and other apps using your network, before you continue. Your identities and messages are kept.$\r$\n$\r$\n$_CLICK"
!define MUI_CUSTOMFUNCTION_GUIINIT RatspeakPickArt

; MUI2 has loaded the 100% header and extracted modern-wizard.bmp when this runs:
; swap in the art drawn for the display's scale, since NSIS stretches without smoothing.
Function RatspeakPickArt
  System::Call 'user32::GetDC(p 0) p .r1'
  System::Call 'gdi32::GetDeviceCaps(p r1, i 88) i .r0'
  System::Call 'user32::ReleaseDC(p 0, p r1)'
  ${If} $0 >= 192
    File "/oname=$PLUGINSDIR\modern-wizard.bmp" "${__FILEDIR__}\..\resources\windows\nsis-sidebar-200.bmp"
    File "/oname=$PLUGINSDIR\modern-header-dpi.bmp" "${__FILEDIR__}\..\resources\windows\nsis-header-200.bmp"
  ${ElseIf} $0 >= 144
    File "/oname=$PLUGINSDIR\modern-wizard.bmp" "${__FILEDIR__}\..\resources\windows\nsis-sidebar-150.bmp"
    File "/oname=$PLUGINSDIR\modern-header-dpi.bmp" "${__FILEDIR__}\..\resources\windows\nsis-header-150.bmp"
  ${ElseIf} $0 >= 120
    File "/oname=$PLUGINSDIR\modern-wizard.bmp" "${__FILEDIR__}\..\resources\windows\nsis-sidebar-125.bmp"
    File "/oname=$PLUGINSDIR\modern-header-dpi.bmp" "${__FILEDIR__}\..\resources\windows\nsis-header-125.bmp"
  ${Else}
    Return
  ${EndIf}
  SetBrandingImage /IMGID=1046 /RESIZETOFIT "$PLUGINSDIR\modern-header-dpi.bmp"
FunctionEnd

; Tauri's WiX upgrade code for "Ratspeak.exe.app.x64", in every MSI Ratspeak 1.x published.
!define RATSPEAK_1X_MSI_UPGRADE_CODE "{A3360DE7-B884-5F05-91C9-B14A55D17949}"

; msiexec needs administrator rights for a per-machine product; runas asks once.
; Its data stays where it is: Ratspeak Core takes it over on its first start.
!macro NSIS_HOOK_PREINSTALL
  ; The template's own registers survive the hook.
  Push $0
  Push $1
  Push $2
  Push $3
  Push $4
  System::Call 'msi::MsiEnumRelatedProductsW(w "${RATSPEAK_1X_MSI_UPGRADE_CODE}", i 0, i 0, w .r1) i .r0'
  ${If} $0 = 0
    ReadEnvStr $2 USERNAME
    ; An open 1.x holds its files, and removing it under it would need a restart.
    nsExec::Exec 'taskkill /F /FI "USERNAME eq $2" /IM "ratspeak.exe"'
    Pop $0
    StrCpy $3 0
    StrCpy $4 ""
    ${Do}
      System::Call 'msi::MsiEnumRelatedProductsW(w "${RATSPEAK_1X_MSI_UPGRADE_CODE}", i 0, i $3, w .s) i .r0'
      Pop $1
      ${If} $0 <> 0
        ${ExitDo}
      ${EndIf}
      ; Still listed after its removal ran (declined or failed): leave it.
      ${If} $1 == $4
        MessageBox MB_OK|MB_ICONEXCLAMATION "Setup could not remove the earlier Ratspeak that was installed for all users. You can remove it later in Settings > Apps > Installed apps. Your identities and messages are kept." /SD IDOK
        IntOp $3 $3 + 1
        ${Continue}
      ${EndIf}
      StrCpy $4 $1
      DetailPrint "Removing the earlier Ratspeak installed for all users"
      ExecShellWait "runas" "msiexec.exe" '/x $1 /passive /norestart' SW_SHOWNORMAL
    ${Loop}
  ${EndIf}
  Pop $4
  Pop $3
  Pop $2
  Pop $1
  Pop $0
!macroend

; %APPDATA%\org.ratspeak.desktop is the profile Ratspeak Core's host owns
; (identities, messages). The uninstaller's delete option (deleteAppData)
; removes this app's own data, its WebView storage in %LOCALAPPDATA%, and
; never that profile; the stock step after this hook would delete both, so it
; is skipped and its registry cleanup done here.
!macro NSIS_HOOK_PREUNINSTALL
  ${If} $DeleteAppDataCheckboxState = 1
  ${AndIf} $UpdateMode <> 1
    DeleteRegKey SHCTX "${MANUPRODUCTKEY}"
    DeleteRegKey /ifempty SHCTX "${MANUKEY}"
    DeleteRegValue HKCU "${MANUPRODUCTKEY}" "Installer Language"
    DeleteRegKey /ifempty HKCU "${MANUPRODUCTKEY}"
    DeleteRegKey /ifempty HKCU "${MANUKEY}"
    SetShellVarContext current
    RmDir /r "$LOCALAPPDATA\${BUNDLEID}"
    StrCpy $DeleteAppDataCheckboxState 0
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${PRODUCTNAME}"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "${PRODUCTNAME}"
!macroend
