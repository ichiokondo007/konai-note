# What the Windows installer does beyond electron-builder's own: it adds the install folder to the PATH of the person
# who installs, when they want that, so that `konai-note .` works in a terminal. electron-builder takes this file by
# its name, once for the installer and once for the uninstaller (BUILD_UNINSTALLER). scripts/check-installer.mjs
# checks it on Windows.
#
# - Only HKCU\Environment is changed, never the machine's PATH. An installer for all users runs as an administrator, who
#   may be someone else: the process that person started does it then (UAC_AsUser_Call).
# - An NSIS string ends at NSIS_MAX_STRLEN (8192), and a longer PATH would be cut. So the PATH is never in one: it stays
#   in memory of its own and is changed there by Windows functions (System::Call).
# - What is not understood (another type, a NUL inside, no terminator) is left as it is, and that is said.
# - What was added is kept in ${KONAI_KEY}: electron-builder deletes its own key during an update.
#
# /ADDTOPATH=1 and /ADDTOPATH=0 choose without the page. A silent install without it keeps the earlier choice, or
# changes nothing. Exit codes of a silent install that is done, but could not change the PATH: 3 it could not be read or
# written, 4 it would be too long, 5 the folder's name cannot be in a PATH. A silent uninstall says 3, too; as it goes on
# in a copy of itself, only with _?=<folder> does whoever started it get that.

!include LogicLib.nsh
!include FileFunc.nsh

# AddToPath: the choice. Mode: which installation made it, "all" or "CurrentUser". PathEntry: the entry that was added,
# if one was. PathCreated: there was no PATH before.
!define KONAI_KEY "Software\konai-note"
# The longest value a variable can have is 32767, with its end.
!define KONAI_MAX_PATH 32766

!ifdef BUILD_UNINSTALLER
  !define KONAI_UN "un."
!else
  !define KONAI_UN ""
!endif

Var konaiAbsent
Var konaiChanged
Var konaiResult

# The entry at $7: $9 its length, $8 the ";" after it, or 0.
!macro konaiEntryAt7
  System::Call 'shlwapi::StrChrW(p r7, i 59) p .r8'
  ${If} $8 = 0
    System::Call 'kernel32::lstrlenW(p r7) i .r9'
  ${Else}
    IntOp $9 $8 - $7
    IntOp $9 $9 / 2
  ${EndIf}
!macroend

# In: $R1 the install folder, $R2 "1" when it is to be in the PATH, $R3 the install mode. Out: $R0, "" when all is
# done, or why not: "read", "write", "long", "folder". All other registers are used.
Function ${KONAI_UN}konaiPathApply
  StrCpy $R0 ""
  StrCpy $konaiChanged 0
  StrCpy $konaiAbsent 0
  StrCpy $0 0
  StrCpy $1 0
  StrCpy $5 0
  StrCpy $R6 0
  StrCpy $R7 0
  StrCpy $R9 ""
  ReadRegStr $6 HKCU "${KONAI_KEY}" PathEntry
  ReadRegDWORD $R8 HKCU "${KONAI_KEY}" PathCreated
  ClearErrors
  WriteRegDWORD HKCU "${KONAI_KEY}" AddToPath $R2
  WriteRegStr HKCU "${KONAI_KEY}" Mode $R3
  ${If} $R2 != 1
  ${AndIf} $6 == ""
    Return
  ${EndIf}

  # Reads the value: $1 the data, $2 its size in bytes, $3 its type (1 REG_SZ, 2 REG_EXPAND_SZ).
  StrCpy $R0 "read"
  System::Call 'advapi32::RegOpenKeyExW(p 0x80000001, w "Environment", i 0, i 0x2001F, *p .r0) i .r4'
  ${If} $4 <> 0
    StrCpy $0 0
    Goto done
  ${EndIf}
  System::Call 'advapi32::RegQueryValueExW(p r0, w "Path", p 0, *i .r3, p 0, *i 0 r2) i .r4'
  ${If} $4 = 2
    StrCpy $konaiAbsent 1
    StrCpy $2 2
    StrCpy $3 2
  ${ElseIf} $4 <> 0
    Goto done
  ${EndIf}
  ${If} $3 <> 1
  ${AndIf} $3 <> 2
    Goto done
  ${EndIf}
  IntOp $8 $2 + 8
  System::Call 'kernel32::GlobalAlloc(i 0x40, i r8) p .r1'
  ${If} $1 = 0
    Goto done
  ${EndIf}
  ${If} $konaiAbsent = 0
    System::Call 'advapi32::RegQueryValueExW(p r0, w "Path", p 0, *i .r3, p r1, *i r2 r2) i .r4'
    ${If} $4 <> 0
      Goto done
    ${EndIf}
  ${EndIf}
  System::Call 'kernel32::lstrlenW(p r1) i .R4'
  IntOp $8 $R4 + 1
  IntOp $8 $8 * 2
  ${If} $8 <> $2
    Goto done
  ${EndIf}

  # The new value: $5, with room for ";" and the folder. $R4 is its length all the way.
  StrLen $8 $R1
  IntOp $8 $8 * 2
  IntOp $8 $8 + $2
  IntOp $8 $8 + 8
  System::Call 'kernel32::GlobalAlloc(i 0x40, i r8) p .r5'
  System::Call 'kernel32::GlobalAlloc(i 0x40, i r8) p .R6'
  System::Call 'kernel32::GlobalAlloc(i 0x40, i 65540) p .R7'
  ${If} $5 = 0
  ${OrIf} $R6 = 0
  ${OrIf} $R7 = 0
    Goto done
  ${EndIf}
  System::Call 'kernel32::RtlMoveMemory(p r5, p r1, i r2)'
  StrCpy $R0 ""

  # Takes out the entry of the earlier installation, with the ";" that was added in front of it. Only what is the very
  # same text, and only once.
  ${If} $6 != ""
    ${If} $R2 == 1
    ${AndIf} $6 S== $R1
      Goto taken
    ${EndIf}
    StrCpy $7 $5
    ${Do}
      !insertmacro konaiEntryAt7
      System::Call 'kernel32::CompareStringOrdinal(p r7, i r9, w r6, i -1, i 0) i .r4'
      ${If} $4 = 2
        # From $4 on it stays; it moves to $7.
        IntOp $4 $9 * 2
        IntOp $4 $4 + $7
        ${If} $7 <> $5
          IntOp $7 $7 - 2
          IntOp $9 $9 + 1
        ${ElseIf} $8 <> 0
          IntOp $4 $4 + 2
          IntOp $9 $9 + 1
        ${EndIf}
        # How many bytes that is, with the end.
        IntOp $8 $R4 * 2
        IntOp $8 $8 + 2
        IntOp $8 $8 + $5
        IntOp $8 $8 - $4
        System::Call 'kernel32::RtlMoveMemory(p r7, p r4, i r8)'
        IntOp $R4 $R4 - $9
        StrCpy $konaiChanged 1
        ${Break}
      ${EndIf}
      ${If} $8 = 0
        ${Break}
      ${EndIf}
      IntOp $7 $8 + 2
    ${Loop}
  ${EndIf}
  taken:

  ${If} $R2 == 1
    # Is it there already, in whatever way it is written? This process has 32 bits, and its %ProgramFiles% is another one.
    ReadEnvStr $R5 ProgramFiles
    StrCpy $4 $PROGRAMFILES64
    System::Call 'kernel32::SetEnvironmentVariableW(w "ProgramFiles", w r4)'
    StrCpy $7 $5
    ${Do}
      !insertmacro konaiEntryAt7
      IntOp $9 $9 + 1
      System::Call 'kernel32::lstrcpynW(p R6, p r7, i r9)'
      ${If} $3 = 2
        System::Call 'kernel32::ExpandEnvironmentStringsW(p R6, p R7, i 32767) i .r4'
      ${Else}
        System::Call 'kernel32::lstrcpynW(p R7, p R6, i 32767)'
        StrCpy $4 1
      ${EndIf}
      ${If} $4 > 0
      ${AndIf} $4 <= 32767
        StrCpy $4 ' "'
        System::Call 'shlwapi::StrTrimW(p R7, w r4)'
        System::Call 'shlwapi::PathRemoveBackslashW(p R7)'
        System::Call 'kernel32::CompareStringOrdinal(p R7, i -1, w R1, i -1, i 1) i .r4'
        ${If} $4 = 2
          StrCpy $9 "there"
          ${Break}
        ${EndIf}
      ${EndIf}
      ${If} $8 = 0
        ${Break}
      ${EndIf}
      IntOp $7 $8 + 2
    ${Loop}
    System::Call 'kernel32::SetEnvironmentVariableW(w "ProgramFiles", w R5)'

    # These two mean something else in a PATH.
    StrCpy $4 ";%"
    System::Call 'shlwapi::StrCSpnW(w R1, w r4) i .r8'
    StrLen $7 $R1
    ${If} $9 == "there"
      # Ours from before, or the person's own.
      ${If} $6 S== $R1
        StrCpy $R9 $R1
      ${EndIf}
    ${ElseIf} $8 <> $7
      StrCpy $R0 "folder"
    ${Else}
      # Windows joins the PATH of the machine and this one, with %VARIABLES% filled in. Too long together, neither works.
      System::Call 'kernel32::ExpandEnvironmentStringsW(p r5, p 0, i 0) i .r9'
      System::Call 'advapi32::RegGetValueW(p 0x80000002, w "SYSTEM\CurrentControlSet\Control\Session Manager\Environment", w "Path", i 0xFFFF, p 0, p 0, *i 0 r4) i .r8'
      ${If} $8 = 0
        IntOp $4 $4 / 2
        IntOp $9 $9 + $4
      ${EndIf}
      IntOp $9 $9 + $7
      IntOp $9 $9 + 2
      IntOp $8 $R4 + $7
      IntOp $8 $8 + 1
      ${If} $9 > ${KONAI_MAX_PATH}
      ${OrIf} $8 > ${KONAI_MAX_PATH}
        StrCpy $R0 "long"
      ${Else}
        # At the end, so that it comes before nothing. Always with a ";" of its own: an empty entry at the end stays.
        IntOp $8 $R4 * 2
        IntOp $8 $8 + $5
        ${If} $R4 > 0
          System::Call '*$8(&i2 59)'
          IntOp $8 $8 + 2
          IntOp $R4 $R4 + 1
        ${EndIf}
        System::Call 'kernel32::lstrcpyW(p r8, w R1)'
        IntOp $R4 $R4 + $7
        StrCpy $R9 $R1
        StrCpy $konaiChanged 1
        ${If} $konaiAbsent = 1
          StrCpy $R8 1
        ${EndIf}
      ${EndIf}
    ${EndIf}
  ${EndIf}

  ${If} $konaiChanged = 1
    # What is written has the length it must have, or nothing is written.
    System::Call 'kernel32::lstrlenW(p r5) i .r4'
    ${If} $4 <> $R4
      StrCpy $R0 "write"
      Goto done
    ${EndIf}
    # Remembered first: an entry that no one knows of would stay for ever.
    ${If} $R9 != ""
      WriteRegStr HKCU "${KONAI_KEY}" PathEntry $R9
      ${If} ${Errors}
        StrCpy $R0 "write"
        Goto done
      ${EndIf}
    ${EndIf}
    ${If} $R4 = 0
    ${AndIf} $R8 == 1
      System::Call 'advapi32::RegDeleteValueW(p r0, w "Path") i .r4'
    ${Else}
      IntOp $8 $R4 + 1
      IntOp $8 $8 * 2
      System::Call 'advapi32::RegSetValueExW(p r0, w "Path", i 0, i r3, p r5, i r8) i .r4'
    ${EndIf}
    ${If} $4 <> 0
      StrCpy $R0 "write"
      ${If} $6 == ""
        DeleteRegValue HKCU "${KONAI_KEY}" PathEntry
      ${Else}
        WriteRegStr HKCU "${KONAI_KEY}" PathEntry $6
      ${EndIf}
      Goto done
    ${EndIf}
    # New terminals see it: WM_SETTINGCHANGE to all windows, not waiting for one that hangs.
    System::Call 'user32::SendMessageTimeoutW(p 0xFFFF, i 0x1A, p 0, w "Environment", i 2, i 5000, *p .r4)'
  ${EndIf}
  ${If} $R9 == ""
    DeleteRegValue HKCU "${KONAI_KEY}" PathEntry
    DeleteRegValue HKCU "${KONAI_KEY}" PathCreated
  ${ElseIf} $R8 == 1
    WriteRegDWORD HKCU "${KONAI_KEY}" PathCreated 1
  ${EndIf}

  done:
  ${If} $0 <> 0
    System::Call 'advapi32::RegCloseKey(p r0)'
  ${EndIf}
  System::Call 'kernel32::GlobalFree(p r1)'
  System::Call 'kernel32::GlobalFree(p r5)'
  System::Call 'kernel32::GlobalFree(p R6)'
  System::Call 'kernel32::GlobalFree(p R7)'
  ClearErrors
FunctionEnd

# $R4 the earlier choice ("" when there is none), $R5 the mode of the installation that made it.
Function ${KONAI_UN}konaiPathRemembered
  ReadRegDWORD $R4 HKCU "${KONAI_KEY}" AddToPath
  ReadRegStr $R5 HKCU "${KONAI_KEY}" Mode
  ClearErrors
FunctionEnd

# Calls one of the two as the person who started the installer.
!macro konaiAsPerson NAME
  ${If} ${UAC_IsInnerInstance}
    !insertmacro UAC_AsUser_Call Function ${KONAI_UN}${NAME} ${UAC_SYNCREGISTERS}
  ${Else}
    Call ${KONAI_UN}${NAME}
  ${EndIf}
!macroend

!macro konaiTell JA EN
  ${If} $LANGUAGE = 1041
    MessageBox MB_OK|MB_ICONEXCLAMATION `${JA}`
  ${Else}
    MessageBox MB_OK|MB_ICONEXCLAMATION `${EN}`
  ${EndIf}
!macroend

!ifndef BUILD_UNINSTALLER
  # "1", "0", or "" as long as no one has said it.
  Var konaiAddToPath
  Var konaiCheckbox

  !macro customInit
    ${GetParameters} $R0
    ClearErrors
    ${GetOptions} $R0 "/ADDTOPATH=" $R1
    ${IfNot} ${Errors}
      ${If} $R1 == "1"
      ${OrIf} $R1 == "0"
        StrCpy $konaiAddToPath $R1
      ${EndIf}
    ${EndIf}
    ClearErrors
  !macroend

  # The earlier choice, or else OTHERWISE.
  !macro konaiDecide OTHERWISE
    ${If} $konaiAddToPath == ""
      System::Store S
      !insertmacro konaiAsPerson konaiPathRemembered
      StrCpy $konaiAddToPath $R4
      System::Store L
      ${If} $konaiAddToPath == ""
        StrCpy $konaiAddToPath ${OTHERWISE}
      ${EndIf}
    ${EndIf}
  !macroend

  !macro customPageAfterChangeDir
    Page custom konaiPathPage konaiPathPageLeave

    Function konaiPathPage
      ${If} ${isUpdated}
        Abort
      ${EndIf}
      # Yes, unless the person has said no before: the app is made to be opened from a terminal, the entry goes to the
      # end, where it hides no other program, and it goes away with the app.
      !insertmacro konaiDecide 1
      ${If} $LANGUAGE = 1041
        !insertmacro MUI_HEADER_TEXT "端末から使う" "端末で konai-note . と打つと、今いるフォルダが開くようにします。"
        StrCpy $1 "入れるフォルダを PATH に足す（&P）"
        StrCpy $2 "すでに開いている端末では使えません。インストールのあとで、端末を開き直してください。$\r$\n$\r$\n変えるのは、あなたの PATH だけです。この PC のほかの人の PATH は変わりません。アンインストールすると、足した分だけを取り除きます。"
      ${Else}
        !insertmacro MUI_HEADER_TEXT "Use it from a terminal" "Lets you type konai-note . in a terminal to open the current folder."
        StrCpy $1 "Add the install folder to the &PATH"
        StrCpy $2 "Terminals that are already open must be opened again after the installation.$\r$\n$\r$\nOnly your own PATH is changed, not that of other people on this PC. Uninstalling takes out only what was added."
      ${EndIf}
      nsDialogs::Create 1018
      Pop $0
      ${If} $0 == error
        Abort
      ${EndIf}
      ${NSD_CreateCheckbox} 0u 10u 300u 12u "$1"
      Pop $konaiCheckbox
      ${If} $konaiAddToPath == 1
        ${NSD_Check} $konaiCheckbox
      ${EndIf}
      ${NSD_CreateLabel} 12u 30u 288u 70u "$2"
      Pop $0
      nsDialogs::Show
    FunctionEnd

    Function konaiPathPageLeave
      ${NSD_GetState} $konaiCheckbox $0
      ${If} $0 = ${BST_CHECKED}
        StrCpy $konaiAddToPath 1
      ${Else}
        StrCpy $konaiAddToPath 0
      ${EndIf}
    FunctionEnd
  !macroend

  !macro customInstall
    !insertmacro konaiDecide 0
    System::Store S
    StrCpy $R1 $INSTDIR
    StrCpy $R2 $konaiAddToPath
    StrCpy $R3 $installMode
    !insertmacro konaiAsPerson konaiPathApply
    StrCpy $konaiResult $R0
    System::Store L
    ${If} $konaiResult != ""
      ${If} ${Silent}
        ${If} $konaiResult == "long"
          SetErrorLevel 4
        ${ElseIf} $konaiResult == "folder"
          SetErrorLevel 5
        ${Else}
          SetErrorLevel 3
        ${EndIf}
      ${ElseIf} $konaiResult == "long"
        !insertmacro konaiTell "konai-note は入りましたが、フォルダを PATH に足していません。PATH が長すぎて、足すと Windows で使えなくなります。" "konai-note is installed, but its folder is not in the PATH: the PATH would become too long for Windows."
      ${ElseIf} $konaiResult == "folder"
        !insertmacro konaiTell "konai-note は入りましたが、フォルダを PATH に足していません。フォルダの名前に、PATH では使えない文字（; か %）があります。" "konai-note is installed, but its folder is not in the PATH: its name has a character that cannot be used there (; or %)."
      ${Else}
        !insertmacro konaiTell "konai-note は入りましたが、PATH を読めないか書けないので、変えていません。使うときは、次のフォルダを手で PATH に足してください。$\r$\n$INSTDIR" "konai-note is installed, but the PATH could not be read or written and is unchanged. To use it from a terminal, add this folder to the PATH by hand:$\r$\n$INSTDIR"
      ${EndIf}
    ${EndIf}
  !macroend
!else
  !macro customUnInstall
    # An installer that is about to put a new version in its place says /KEEP_APP_DATA: then the entry and the choice stay.
    ${GetParameters} $R0
    ClearErrors
    ${GetOptions} $R0 "/KEEP_APP_DATA" $R1
    ${If} ${Errors}
    ${AndIfNot} ${isUpdated}
      System::Store S
      !insertmacro konaiAsPerson konaiPathRemembered
      StrCpy $konaiResult ""
      # The entry may be that of the other installation: one for all users, one for this person.
      ${If} $R5 == $installMode
        StrCpy $R1 $INSTDIR
        StrCpy $R2 0
        StrCpy $R3 $installMode
        !insertmacro konaiAsPerson konaiPathApply
        StrCpy $konaiResult $R0
        ${If} $konaiResult == ""
          !insertmacro konaiAsPerson konaiPathForget
        ${EndIf}
      ${EndIf}
      System::Store L
      ${If} $konaiResult == ""
        # Done, or nothing to do.
      ${ElseIf} ${Silent}
        # An update never comes here: its installer would take this for a failed uninstall.
        SetErrorLevel 3
      ${Else}
        !insertmacro konaiTell "PATH を読めないか書けないので、変えていません。次のフォルダが残っていたら、手で取り除いてください。$\r$\n$INSTDIR" "The PATH could not be read or written and is unchanged. If this folder is still in it, take it out by hand:$\r$\n$INSTDIR"
      ${EndIf}
    ${EndIf}
    ClearErrors
  !macroend

  Function un.konaiPathForget
    DeleteRegKey HKCU "${KONAI_KEY}"
  FunctionEnd
!endif
