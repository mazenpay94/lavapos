; ملف تثبيت «نقطة البيع» (LavaPOS) — يُبنى بـ build_exe.sh
; - ملف واحد مطابق لكل الزبائن (بصمته ثابتة)؛ رمز النسخة يُقرأ من اسم الملف: LavaPOS-<الإصدار>-<الرمز>.exe
; - يثبّت في C:\LavaPOS بلا صلاحية مدير. إن وُجد البرنامج على الحاسبة بأي مجلد يُحدَّث بمكانه، ومجلد data لا يُمسّ أبداً
; - الإصدار الأحدث أو النسخة الخاصة بمحل لا تُستبدل. التحديث يُجهَّز بـ app_next ويطبّقه launcher.js (يحفظ البيانات قبله ويرجع وحده إن فشل)
Unicode true
!ifndef VERSION | SRC | ART | OUT
  !error "build_exe.sh"
!endif
ManifestDPIAware true
RequestExecutionLevel user
!ifdef FAST ; للتجارب السريعة فقط
  SetCompressor zlib
!else
  SetCompressor lzma
  SetCompressorDictSize 32
!endif
AllowSkipFiles off
ShowInstDetails nevershow
ShowUninstDetails nevershow
SetFont "Segoe UI" 9

!include MUI2.nsh
!include LogicLib.nsh
!include x64.nsh
!include WinVer.nsh
!include WordFunc.nsh
!include Win\COM.nsh

!define NAME "نقطة البيع"
!define RULE "LavaPOS 8686"
!ifndef SANDBOX
  !define LINK "${NAME}.lnk"
  !define DESK "$DESKTOP"
  !define START "$SMSTARTUP"
  !define MENU "$SMPROGRAMS"
  !define UNKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\LavaPOS"
!else
  ; للفحص على ويندوز حقيقي بلا أثر: كل شيء داخل مجلد مؤقت وبلا جدار حماية، والحرف الصيني خارج لغة النظام مثل العربي على ويندوز إنكليزي
  !define LINK "${NAME} 店.lnk"
  !define DESK "$TEMP\LavaTest\سطح المكتب"
  !define START "$TEMP\LavaTest\Startup"
  !define MENU "$TEMP\LavaTest\Menu"
  !define UNKEY "Software\LavaPOS-Test"
!endif

Name "${NAME}"
Caption "تثبيت ${NAME}"
UninstallCaption "إزالة ${NAME}"
BrandingText "${NAME} ${VERSION}"
InstallButtonText "تثبيت"
OutFile "${OUT}"
VIProductVersion "${VERSION}.0"
VIFileVersion "${VERSION}.0"
VIAddVersionKey /LANG=1033 "ProductName" "LavaPOS"
VIAddVersionKey /LANG=1033 "FileDescription" "LavaPOS Setup"
VIAddVersionKey /LANG=1033 "CompanyName" "Lava Tools"
VIAddVersionKey /LANG=1033 "LegalCopyright" "Lava Tools"
VIAddVersionKey /LANG=1033 "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=1033 "ProductVersion" "${VERSION}"

Var Drive
Var Code       ; رمز النسخة من اسم الملف
Var Found      ; مجلد البرنامج الموجود أصلاً وفيه بيانات
Var OldVer
Var OldEdition
Var Mode       ; new | same | update | keep
Var AutoStart
Var AutoBox
Var Intro
Var Done
Var NoIcon

!define MUI_ICON "${ART}/setup.ico"
!define MUI_UNICON "${ART}/setup.ico"
!define MUI_WELCOMEFINISHPAGE_BITMAP "${ART}/side.bmp"

Page custom StartPage StartLeave

!define MUI_PAGE_HEADER_TEXT "جارٍ التثبيت"
!define MUI_PAGE_HEADER_SUBTEXT "انتظر حتى يكتمل نسخ ملفات البرنامج.${U+200F}"
!define MUI_INSTFILESPAGE_FINISHHEADER_TEXT "اكتمل التثبيت"
!define MUI_INSTFILESPAGE_FINISHHEADER_SUBTEXT "البرنامج جاهز.${U+200F}"
!define MUI_INSTFILESPAGE_ABORTHEADER_TEXT "لم يكتمل التثبيت"
!define MUI_INSTFILESPAGE_ABORTHEADER_SUBTEXT "أغلق هذه النافذة وشغّل ملف التثبيت مرة ثانية.${U+200F}"
!insertmacro MUI_PAGE_INSTFILES

!define MUI_FINISHPAGE_NOREBOOTSUPPORT
!define MUI_FINISHPAGE_TITLE "تم التثبيت"
!define MUI_FINISHPAGE_TEXT "$Done"
!define MUI_FINISHPAGE_TEXT_LARGE
!define MUI_FINISHPAGE_BUTTON "إنهاء"
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_TEXT "فتح البرنامج الآن"
!define MUI_FINISHPAGE_RUN_FUNCTION RunApp
!insertmacro MUI_PAGE_FINISH

!define MUI_PAGE_HEADER_TEXT "جارٍ الإزالة"
!define MUI_PAGE_HEADER_SUBTEXT "بيانات محلك لا تُحذف.${U+200F}"
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "Arabic"

; ===== الرمز من اسم الملف (المتصفح قد يضيف « (1)» بعده) =====
Function ReadCode
  StrCpy $Code ""
  StrLen $1 $EXEFILE
  ${Do}
    IntOp $1 $1 - 1
    ${If} $1 < 0
      Return
    ${EndIf}
    StrCpy $2 $EXEFILE 1 $1
  ${LoopUntil} $2 == "-"
  StrCpy $2 $EXEFILE $1
  ${If} $2 != "LavaPOS-${VERSION}"
    Return
  ${EndIf}
  ${Do}
    IntOp $1 $1 + 1
    StrCpy $2 $EXEFILE 1 $1
    StrCpy $3 -1
    ${Do}
      IntOp $3 $3 + 1
      StrCpy $4 "abcdefghijklmnopqrstuvwxyz0123456789" 1 $3
      ${If} $4 == ""
        ${Break}
      ${EndIf}
    ${LoopUntil} $4 S== $2
    ${If} $4 == ""
      ${Break}
    ${EndIf}
    StrCpy $Code "$Code$2"
  ${Loop}
  StrLen $1 $Code
  ${If} $1 < 6
  ${OrIf} $1 > 32
    StrCpy $Code ""
  ${EndIf}
FunctionEnd

; ===== البحث عن البرنامج إن كان موجوداً، حتى لا تُنشأ نسخة ثانية فارغة وتختفي بيانات المحل عن صاحبها =====
Function Probe ; يأخذ مجلداً من المكدّس، ويعتمده إن كان برنامجنا وفيه بيانات (الأول يفوز)
  Exch $R9
  ${If} $Found == ""
  ${AndIf} $R9 != ""
  ${AndIf} ${FileExists} "$R9\launcher.js"
  ${AndIf} ${FileExists} "$R9\data\lava.db"
  ${AndIf} ${FileExists} "$R9\app\server\migrations\015_pos_edition.js"
    ; تشغيلة من داخل ملف مضغوط (مجلد مؤقت يُمسح) لا تُعتمد مكاناً
    StrCpy $Found $R9
    StrCpy $R8 0
    ${Do}
      StrCpy $R5 "$R9\" 20 $R8
      ${If} $R5 == "\AppData\Local\Temp\"
        StrCpy $Found ""
        ${Break}
      ${EndIf}
      IntOp $R8 $R8 + 1
    ${LoopUntil} $R5 == ""
  ${EndIf}
  Pop $R9
FunctionEnd

Function ProbeTree ; المجلد\LavaPOS* ثم المجلد\LavaPOS*\LavaPOS* (هكذا يخرج من الملف المضغوط)
  Exch $R7
  ${If} $Found == ""
    FindFirst $R0 $R1 "$R7\LavaPOS*"
    ${DoWhile} $R1 != ""
      Push "$R7\$R1"
      Call Probe
      FindFirst $R2 $R3 "$R7\$R1\LavaPOS*"
      ${DoWhile} $R3 != ""
        Push "$R7\$R1\$R3"
        Call Probe
        FindNext $R2 $R3
      ${Loop}
      FindClose $R2
      FindNext $R0 $R1
    ${Loop}
    FindClose $R0
  ${EndIf}
  Pop $R7
FunctionEnd

Function ProbeLink ; اختصار البرنامج القديم ⇒ مجلده
  Exch $R9
  StrCpy $2 ""
  ${If} ${FileExists} "$R9"
    !insertmacro ComHlpr_CreateInProcInstance ${CLSID_ShellLink} ${IID_IShellLink} r0 ""
    ${If} $0 P<> 0
      ${IUnknown::QueryInterface} $0 '("${IID_IPersistFile}",.r1)'
      ${If} $1 P<> 0
        ${IPersistFile::Load} $1 '("$R9",0)'
        ${IShellLink::GetWorkingDirectory} $0 '(.r2,${NSIS_MAX_STRLEN})'
        ${IUnknown::Release} $1 ""
      ${EndIf}
      ${IUnknown::Release} $0 ""
    ${EndIf}
  ${EndIf}
  Pop $R9
  Push $2
  Call Probe
FunctionEnd

; المرور على البرامج العاملة: "find" يعتمد مجلد برنامجنا إن كان مفتوحاً، و"stop" يوقف تشغيلة $INSTDIR وحدها (المشغّل والخادم).
; المقارنة بمسار الملف كاملاً، فلا يقترب من برنامج آخر حتى لو كان node.exe
!macro SCAN un
Function ${un}Scan ; الأمر من المكدّس ⇒ $R1 = عدد المطابق
  Exch $R6
  StrCpy $R1 0
  System::Alloc 16384
  Pop $2
  StrCpy $3 0
  System::Call 'psapi::EnumProcesses(p r2, i 16384, *i .r3) i .r4'
  IntOp $3 $3 / 4
  StrCpy $5 0
  ${DoWhile} $5 < $3
    IntOp $6 $5 * 4
    IntPtrOp $6 $2 + $6
    System::Call '*$6(i .r7)'
    System::Call 'kernel32::OpenProcess(i 0x1000, i 0, i r7) p .r8'
    ${If} $8 P<> 0
      StrCpy $9 ""
      System::Call 'kernel32::QueryFullProcessImageName(p r8, i 0, t .r9, *i ${NSIS_MAX_STRLEN} r4) i .r6'
      System::Call 'kernel32::CloseHandle(p r8)'
      ${If} $R6 == "stop"
        ${If} $9 == "$INSTDIR\runtime\node.exe"
          IntOp $R1 $R1 + 1
          System::Call 'kernel32::OpenProcess(i 0x100001, i 0, i r7) p .r8'
          ${If} $8 P<> 0
            System::Call 'kernel32::TerminateProcess(p r8, i 1)'
            System::Call 'kernel32::WaitForSingleObject(p r8, i 3000)'
            System::Call 'kernel32::CloseHandle(p r8)'
          ${EndIf}
        ${EndIf}
      !if "${un}" == ""
      ${Else}
        StrCpy $4 $9 "" -17
        ${If} $4 == "\runtime\node.exe"
          StrCpy $4 $9 -17
          Push $4
          Call Probe
        ${EndIf}
      !endif
      ${EndIf}
    ${EndIf}
    IntOp $5 $5 + 1
  ${Loop}
  System::Free $2
  Pop $R6
FunctionEnd

Function ${un}StopApp
  ${Do}
    StrCpy $R0 0
    ${Do}
      Push "stop"
      Call ${un}Scan
      ${If} $R1 = 0
        Return
      ${EndIf}
      Sleep 300
      IntOp $R0 $R0 + 1
    ${LoopUntil} $R0 > 8
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "البرنامج ما زال مفتوحاً على هذه الحاسبة ولم يُغلق وحده.${U+200F}$\r$\n$\r$\nأعد تشغيل الحاسبة ثم شغّل هذا الملف مرة ثانية، أو اضغط «إعادة المحاولة».${U+200F}" /SD IDCANCEL IDRETRY again
    Abort
    again:
  ${Loop}
FunctionEnd
!macroend
!insertmacro SCAN ""
!insertmacro SCAN "un."

Function FindOld
  Push "find"
  Call Scan
  ReadRegStr $0 HKCU "${UNKEY}" "InstallLocation"
  Push $0
  Call Probe
  Push "${DESK}\${LINK}"
  Call ProbeLink
  Push "${START}\${LINK}"
  Call ProbeLink
  Push "$Drive\LavaPOS"
  Call Probe
  Push "$Drive\LavaPOS"
  Call ProbeTree
  Push "$Drive"
  Call ProbeTree
  Push $EXEDIR
  Call ProbeTree
  Push $DESKTOP
  Call ProbeTree
  Push "$PROFILE\Downloads"
  Call ProbeTree
  Push $DOCUMENTS
  Call ProbeTree
  Push "D:"
  Call ProbeTree
FunctionEnd

Function ReadVer ; app\version.json ⇒ $OldVer و $OldEdition
  StrCpy $OldVer ""
  StrCpy $OldEdition ""
  ClearErrors
  FileOpen $0 "$INSTDIR\app\version.json" r
  ${If} ${Errors}
    Return
  ${EndIf}
  StrCpy $9 ","
  ${Do}
    ClearErrors
    FileRead $0 $1
    ${If} ${Errors}
      ${Break}
    ${EndIf}
    StrCpy $2 0
    ${Do}
      StrCpy $3 $1 1 $2
      ${If} $3 == ""
        ${Break}
      ${EndIf}
      ${If} $3 != '"'
      ${AndIf} $3 != " "
      ${AndIf} $3 != "{"
      ${AndIf} $3 != "}"
      ${AndIf} $3 != "$\t"
      ${AndIf} $3 != "$\r"
      ${AndIf} $3 != "$\n"
        StrCpy $9 "$9$3"
      ${EndIf}
      IntOp $2 $2 + 1
    ${Loop}
  ${Loop}
  FileClose $0
  StrCpy $9 "$9,"
  ClearErrors
  ${WordFind2X} $9 ",version:" "," "E+1" $OldVer
  ${If} ${Errors}
    StrCpy $OldVer ""
  ${EndIf}
  ClearErrors
  ${WordFind2X} $9 ",edition:" "," "E+1" $OldEdition
  ${If} ${Errors}
    StrCpy $OldEdition ""
  ${EndIf}
  ClearErrors
FunctionEnd

Function .onInit
  ${IfNot} ${RunningX64}
  ${OrIfNot} ${AtLeastWin10}
    MessageBox MB_OK|MB_ICONSTOP "يعمل البرنامج على ويندوز 10 أو 11 (64 بت) فقط، ونظام هذه الحاسبة أقدم من ذلك.${U+200F}" /SD IDOK
    Abort
  ${EndIf}
  System::Call 'kernel32::CreateMutex(p 0, i 0, t "LavaPOS-Setup") p .r1 ?e'
  Pop $0
  ${If} $0 = 183
    MessageBox MB_OK|MB_ICONINFORMATION "نافذة تثبيت «${NAME}» مفتوحة الآن.${U+200F}" /SD IDOK
    Abort
  ${EndIf}

  ReadEnvStr $Drive SystemDrive
  ${If} $Drive == ""
    StrCpy $Drive "C:"
  ${EndIf}
  Call ReadCode
  StrCpy $Found ""
  Call FindOld
!ifdef SANDBOX
  CreateDirectory "${DESK}"
  CreateDirectory "${START}"
  CreateDirectory "${MENU}"
  FileOpen $0 "$TEMP\LavaTest\found.txt" w
  FileWriteUTF16LE $0 "$Found"
  FileClose $0
  StrCpy $Found ""
  StrCpy $Drive "$TEMP\LavaTest\محل 店"
  ${If} ${FileExists} "$Drive\LavaPOS\data\lava.db"
    StrCpy $Found "$Drive\LavaPOS"
  ${EndIf}
!endif
  StrCpy $INSTDIR "$Drive\LavaPOS"
  ${If} $Found != ""
    StrCpy $INSTDIR $Found
  ${EndIf}
  Call ReadVer

  StrCpy $AutoStart 1
  ${If} $OldVer == ""
    StrCpy $Mode "new"
    StrCpy $Intro "سيُثبَّت البرنامج على هذه الحاسبة، ويعمل بلا إنترنت.${U+200F}$\r$\n${U+202B}المجلد: $INSTDIR${U+202C}"
  ${Else}
    ${VersionCompare} $OldVer "${VERSION}" $0
    ${If} $OldEdition != ""
      StrCpy $Mode "keep"
      StrCpy $Intro "على هذه الحاسبة نسخة خاصة بمحلك (الإصدار $OldVer)، فلن تتغيّر. ستُعاد الأيقونة فقط، وبيانات محلك تبقى كما هي.${U+200F}"
    ${ElseIf} $0 = 1
      StrCpy $Mode "keep"
      StrCpy $Intro "على هذه الحاسبة إصدار أحدث من البرنامج ($OldVer)، فلن يتغيّر. ستُعاد الأيقونة فقط، وبيانات محلك تبقى كما هي.${U+200F}"
    ${ElseIf} $0 = 2
      StrCpy $Mode "update"
      StrCpy $Intro "البرنامج موجود على هذه الحاسبة (الإصدار $OldVer)، وسيُحدَّث إلى الإصدار ${VERSION}. بيانات محلك تبقى كما هي.${U+200F}"
    ${Else}
      StrCpy $Mode "same"
      StrCpy $Intro "البرنامج موجود على هذه الحاسبة بالإصدار نفسه، وستُعاد كتابة ملفاته. بيانات محلك تبقى كما هي.${U+200F}"
    ${EndIf}
    ${If} $Found != ""
    ${AndIfNot} ${FileExists} "${START}\${LINK}"
      StrCpy $AutoStart 0
    ${EndIf}
  ${EndIf}
FunctionEnd

Function StartPage
  !insertmacro MUI_HEADER_TEXT "تثبيت ${NAME}" "برنامج مبيعات ومخزون للمحلات"
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}
  nsDialogs::SetRTL $(^RTL)
  ${NSD_CreateLabel} 0 4u 100% 30u "$Intro"
  Pop $0
  ${NSD_CreateCheckbox} 0 42u 100% 12u "تشغيل البرنامج تلقائياً عند فتح الحاسبة"
  Pop $AutoBox
  ${NSD_SetState} $AutoBox $AutoStart
  ${NSD_CreateLabel} 12u 56u -12u 20u "مطلوب إذا كانت حاسبات أو جوالات أخرى تدخل على البرنامج من شبكة المحل.${U+200F}"
  Pop $0
  ${NSD_CreateLabel} 0 86u 100% 30u "${U+202B}إذا سألك ويندوز أثناء التثبيت فاضغط «نعم» (Yes).${U+202C}$\r$\nهذا يسمح للأجهزة الأخرى بالدخول على البرنامج من شبكة المحل.${U+200F}"
  Pop $0
  nsDialogs::Show
FunctionEnd

Function StartLeave
  ${NSD_GetState} $AutoBox $AutoStart
FunctionEnd

!macro ICON to
  CreateShortCut "${to}\${LINK}" "$WINDIR\System32\wscript.exe" '"$INSTDIR\start.vbs"' "$INSTDIR\app\public\img\icon.ico" 0 SW_SHOWNORMAL "" "${NAME}"
!macroend

Section
  SetDetailsPrint textonly
  ${If} $Mode != "keep"
    ${If} $OldVer != ""
      DetailPrint "جارٍ إيقاف البرنامج لحظات…"
      Call StopApp
    ${EndIf}
    ; مجلد جديد لا يسمح ويندوز بالكتابة فيه ⇒ مجلد المستخدم
    ClearErrors
    CreateDirectory "$INSTDIR\data"
    GetTempFileName $0 "$INSTDIR\data"
    ${If} ${Errors}
      ${If} $Found == ""
        StrCpy $INSTDIR "$LOCALAPPDATA\LavaPOS"
        CreateDirectory "$INSTDIR\data"
      ${EndIf}
    ${Else}
      Delete $0
    ${EndIf}

    DetailPrint "جارٍ نسخ ملفات البرنامج…"
    SetDetailsPrint none
    SetOverwrite on
    StrCpy $R5 "$INSTDIR\app"
    ${If} $Mode == "update"
      RMDir /r "$INSTDIR\app_next_tmp"
      StrCpy $R5 "$INSTDIR\app_next_tmp"
    ${EndIf}
    SetOutPath $R5
    File /r "${SRC}/app/*"
    SetOutPath "$INSTDIR\runtime"
    File "${SRC}/runtime/node.exe"
    SetOutPath $INSTDIR
    File "${SRC}/launcher.js"
    File "${SRC}/start.vbs"
    File "${SRC}/إيقاف.vbs"
    File "${SRC}/تثبيت.vbs"
    File "${SRC}/اقرأني.txt"
    ${If} $Mode == "update"
      File "/oname=$R5\.complete.json" "${ART}/complete.json"
      RMDir /r "$INSTDIR\app_next"
      ClearErrors
      Rename "$R5" "$INSTDIR\app_next"
      ${If} ${Errors}
        Abort "تعذّر تجهيز التحديث، والبرنامج السابق باقٍ كما هو.${U+200F}"
      ${EndIf}
    ${EndIf}
    ${IfNot} ${FileExists} "$INSTDIR\copy.json"
    ${AndIf} $Code != ""
      FileOpen $0 "$INSTDIR\copy.json" w
      FileWrite $0 '{"id":"$Code"}$\n'
      FileClose $0
    ${EndIf}
  ${EndIf}

  SetDetailsPrint textonly
  DetailPrint "جارٍ وضع الأيقونة…"
  SetDetailsPrint none
  SetOutPath $INSTDIR
  Delete "${DESK}\LavaPOS.lnk"
  Delete "${START}\LavaPOS.lnk"
  !insertmacro ICON "${MENU}"
  ${If} $AutoStart = 1
    !insertmacro ICON "${START}"
  ${Else}
    Delete "${START}\${LINK}"
  ${EndIf}
  StrCpy $NoIcon 0
  ClearErrors
  !insertmacro ICON "${DESK}"
  ${If} ${Errors}
    StrCpy $NoIcon 1
  ${EndIf}

  WriteUninstaller "$INSTDIR\uninstall.exe"
  WriteRegStr HKCU "${UNKEY}" "DisplayName" "${NAME}"
  WriteRegStr HKCU "${UNKEY}" "DisplayIcon" "$INSTDIR\app\public\img\icon.ico"
  WriteRegStr HKCU "${UNKEY}" "Publisher" "Lava Tools"
  WriteRegStr HKCU "${UNKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNKEY}" "UninstallString" '"$INSTDIR\uninstall.exe"'
  WriteRegDWORD HKCU "${UNKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNKEY}" "NoRepair" 1
  WriteRegDWORD HKCU "${UNKEY}" "EstimatedSize" 96000

  ; فتح المنفذ لأجهزة المحل (مرة واحدة، بموافقة ويندوز). الرفض لا يوقف شيئاً: البرنامج يعمل على هذه الحاسبة
!ifdef SANDBOX
  StrCpy $0 0
!else
  nsExec::Exec '"$SYSDIR\netsh.exe" advfirewall firewall show rule name="${RULE}"'
  Pop $0
!endif
  ${If} $0 != 0
    SetDetailsPrint textonly
    DetailPrint "${U+202B}يسألك ويندوز الآن: اضغط «نعم» (Yes)${U+202C}"
    SetDetailsPrint none
    ExecShell "runas" "$SYSDIR\netsh.exe" 'advfirewall firewall add rule name="${RULE}" dir=in action=allow protocol=TCP localport=8686 profile=private,domain' SW_HIDE
  ${EndIf}
  ClearErrors

  StrCpy $Done "افتح البرنامج من أيقونة «${NAME}» على سطح المكتب.${U+200F}"
  ${If} $NoIcon = 1
    StrCpy $Done "افتح البرنامج من قائمة «ابدأ»: اكتب «${NAME}» واضغط عليه (لم يسمح ويندوز بوضع أيقونة على سطح المكتب).${U+200F}"
  ${EndIf}
  ${IfNot} ${FileExists} "$INSTDIR\data\lava.db"
    StrCpy $Done "$Done$\r$\n$\r$\nأول مرة: أنشئ حساب المدير، واحفظ رمز الاسترجاع الذي يظهر.${U+200F}"
  ${EndIf}
  StrCpy $Done "$Done$\r$\nللأجهزة الأخرى: عنوان الدخول في الإعدادات، ثم «النظام والتحديث».${U+200F}"
SectionEnd

Function RunApp
  SetOutPath $INSTDIR
  Exec '"$WINDIR\System32\wscript.exe" "$INSTDIR\start.vbs"'
FunctionEnd

; ===== الإزالة: ملفات البرنامج والأيقونات فقط، والبيانات تبقى =====
Function un.onInit
  ${IfNot} ${FileExists} "$INSTDIR\launcher.js"
    MessageBox MB_OK|MB_ICONSTOP "البرنامج غير موجود في هذا المجلد.${U+200F}" /SD IDOK
    Abort
  ${EndIf}
  MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "إزالة «${NAME}» من هذه الحاسبة؟$\r$\n$\r$\nبيانات محلك (المواد والفواتير والديون) لا تُحذف، وتبقى في المجلد:$\r$\n$INSTDIR\data" /SD IDYES IDYES go
  Abort
  go:
FunctionEnd

Section Uninstall
  SetDetailsPrint none
  SetAutoClose true
  Call un.StopApp
  SetOutPath $TEMP
  Delete "${DESK}\${LINK}"
  Delete "${START}\${LINK}"
  Delete "${MENU}\${LINK}"
  RMDir /r "$INSTDIR\app"
  RMDir /r "$INSTDIR\app_next"
  RMDir /r "$INSTDIR\app_next_tmp"
  RMDir /r "$INSTDIR\app_failed"
  FindFirst $0 $1 "$INSTDIR\app_prev_*"
  ${DoWhile} $1 != ""
    RMDir /r "$INSTDIR\$1"
    FindNext $0 $1
  ${Loop}
  FindClose $0
  RMDir /r "$INSTDIR\runtime"
  Delete "$INSTDIR\launcher.js"
  Delete "$INSTDIR\start.vbs"
  Delete "$INSTDIR\إيقاف.vbs"
  Delete "$INSTDIR\تثبيت.vbs"
  Delete "$INSTDIR\اقرأني.txt"
  Delete "$INSTDIR\copy.json"
  Delete "$INSTDIR\uninstall.exe"
  DeleteRegKey HKCU "${UNKEY}"
  RMDir "$INSTDIR\data"
  RMDir "$INSTDIR"
!ifndef SANDBOX
  ExecShell "runas" "$SYSDIR\netsh.exe" 'advfirewall firewall delete rule name="${RULE}"' SW_HIDE
!endif
  ${If} ${FileExists} "$INSTDIR\data\*.*"
    MessageBox MB_OK|MB_ICONINFORMATION "أُزيل البرنامج. بيانات محلك باقية في المجلد:$\r$\n$INSTDIR\data$\r$\n$\r$\nإذا ثبّتّه من جديد ترجع كما هي.${U+200F}" /SD IDOK
  ${EndIf}
SectionEnd
