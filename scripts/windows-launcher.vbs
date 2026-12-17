Option Explicit

' Antigravity Suite Windows 无黑框启动外壳
' 用法: wscript.exe //B //Nologo windows-launcher.vbs launch|watch [--no-remote]

Dim fso, shell, scriptDir, launcherJs, nodeExe, agExe, envProc, argsStr, i, arg, lowerArg, cmd
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
launcherJs = fso.BuildPath(scriptDir, "windows-launcher.js")

If Not fso.FileExists(launcherJs) Then
  WScript.Quit 1
End If

Function ResolveNodeExe()
  Dim pathEnv, dirs, d, trimmed, candidate, candidates, c, pf, pf86, localApp
  ' 优先搜索当前 PATH（兼容 nvm / fnm / scoop / volta）
  pathEnv = shell.ExpandEnvironmentStrings("%PATH%")
  If Len(pathEnv) > 0 Then
    dirs = Split(pathEnv, ";")
    For Each d In dirs
      trimmed = Trim(d)
      If Len(trimmed) > 0 Then
        If Right(trimmed, 1) = "\" Then trimmed = Left(trimmed, Len(trimmed) - 1)
        candidate = trimmed & "\node.exe"
        If fso.FileExists(candidate) Then
          ResolveNodeExe = candidate
          Exit Function
        End If
      End If
    Next
  End If

  pf = shell.ExpandEnvironmentStrings("%ProgramFiles%")
  pf86 = shell.ExpandEnvironmentStrings("%ProgramFiles(x86)%")
  localApp = shell.ExpandEnvironmentStrings("%LOCALAPPDATA%")
  candidates = Array( _
    pf & "\nodejs\node.exe", _
    pf86 & "\nodejs\node.exe", _
    localApp & "\Programs\nodejs\node.exe" _
  )
  For Each c In candidates
    If fso.FileExists(c) Then
      ResolveNodeExe = c
      Exit Function
    End If
  Next
  ResolveNodeExe = ""
End Function

Function ResolveAntigravityExe()
  Dim envExe, candidates, c, pf, pf86, localApp
  envExe = Trim(shell.ExpandEnvironmentStrings("%ANTIGRAVITY_EXE%"))
  If Len(envExe) > 0 And InStr(envExe, "%") = 0 Then
    If fso.FileExists(envExe) Then
      ResolveAntigravityExe = envExe
      Exit Function
    End If
  End If

  pf = shell.ExpandEnvironmentStrings("%ProgramFiles%")
  pf86 = shell.ExpandEnvironmentStrings("%ProgramFiles(x86)%")
  localApp = shell.ExpandEnvironmentStrings("%LOCALAPPDATA%")
  candidates = Array( _
    localApp & "\Programs\antigravity\Antigravity.exe", _
    localApp & "\Programs\Antigravity\Antigravity.exe", _
    pf & "\Antigravity\Antigravity.exe", _
    pf86 & "\Antigravity\Antigravity.exe" _
  )
  For Each c In candidates
    If fso.FileExists(c) Then
      ResolveAntigravityExe = c
      Exit Function
    End If
  Next
  ResolveAntigravityExe = ""
End Function

Function IsAllowedArg(token)
  Select Case LCase(Trim(token))
    Case "launch", "watch", "stop-watch", "auto-off", "auto-on", "watch-status", "--no-remote", "--json"
      IsAllowedArg = True
    Case Else
      IsAllowedArg = False
  End Select
End Function

argsStr = ""
For i = 0 To WScript.Arguments.Count - 1
  arg = Trim(WScript.Arguments(i))
  If IsAllowedArg(arg) Then
    argsStr = argsStr & " """ & arg & """"
  End If
Next
If Trim(argsStr) = "" Then
  argsStr = " ""launch"""
End If

nodeExe = ResolveNodeExe()
If nodeExe <> "" Then
  cmd = """" & nodeExe & """ """ & launcherJs & """" & argsStr
Else
  agExe = ResolveAntigravityExe()
  If agExe <> "" Then
    Set envProc = shell.Environment("PROCESS")
    envProc("ELECTRON_RUN_AS_NODE") = "1"
    cmd = """" & agExe & """ """ & launcherJs & """" & argsStr
  Else
    WScript.Quit 1
  End If
End If

shell.Run cmd, 0, False
