# 导出 App 走查（Windows 导出验收用）：用 UI Automation 按名字找按钮并点击（WebView2 把网页按钮暴露成无障碍元素），
# 从标题页按给定路线玩到结局与结算，再从结局「去关键选择处」重走一次，沿途截窗口图，记下各页面的按钮。
# 不走 CDP：壳的 wry 每次都自己设 WebView2 附加参数，WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS 与注册表覆盖项都不生效。
# 用法：pwsh play-check.ps1 -Exe <exe> -Out <目录> [-Character 康青萝] [-Route "问阿兄,替阿兄隐瞒,交出崔六郎的借据"] [-Minutes 15]
# 路线是选项文字的片段，按出现顺序逐个点。界面中英文都认（GitHub 的 Windows 机是英文系统，界面会是英文）。
param(
  [Parameter(Mandatory)][string]$Exe,
  [Parameter(Mandatory)][string]$Out,
  [string]$Character = "",
  [string]$Route = "",
  [int]$Minutes = 15
)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Drawing
Add-Type @"
using System; using System.Runtime.InteropServices;
public static class Win {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(int f, int x, int y, int d, int e);
}
"@

$AE = [System.Windows.Automation.AutomationElement]
$Scope = [System.Windows.Automation.TreeScope]::Descendants
$CT = [System.Windows.Automation.ControlType]
$clickable = New-Object System.Windows.Automation.OrCondition(
  (New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, $CT::Button)),
  (New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, $CT::CheckBox)),
  (New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, $CT::RadioButton)))

$deadline = (Get-Date).AddMinutes($Minutes)
$routeParts = @($Route -split "," | ForEach-Object { $_.Trim() } | Where-Object { $_ })
New-Item -ItemType Directory -Force $Out | Out-Null
$report = [ordered]@{ startedAt = (Get-Date).ToString("o"); ok = $false; checks = [ordered]@{}; steps = [System.Collections.ArrayList]@(); errors = [System.Collections.ArrayList]@() }
$t0 = Get-Date
$script:shotNo = 0
$script:hwnd = [IntPtr]::Zero

function Log([string]$step, $detail) {
  $at = [int]((Get-Date) - $t0).TotalSeconds
  [void]$report.steps.Add([ordered]@{ at = $at; step = $step; detail = $detail })
  Write-Host ("[{0}s] {1} {2}" -f $at, $step, $(if ($null -ne $detail) { $detail | ConvertTo-Json -Compress -Depth 5 } else { "" }))
}
function Shot([string]$name) {
  $script:shotNo++
  $r = New-Object Win+RECT
  [void][Win]::GetWindowRect($script:hwnd, [ref]$r)
  $bmp = New-Object System.Drawing.Bitmap ($r.Right - $r.Left), ($r.Bottom - $r.Top)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($r.Left, $r.Top, 0, 0, $bmp.Size)
  $bmp.Save((Join-Path $Out ("{0:D2}-{1}.png" -f $script:shotNo, $name)))
  $g.Dispose(); $bmp.Dispose()
}
function Buttons { , $AE::FromHandle($script:hwnd).FindAll($Scope, $clickable) }
function Names { @(foreach ($e in (Buttons)) { $n = $e.Current.Name; if ($n) { $n.Trim() } }) }
function FindBtn([string]$pattern) {
  foreach ($e in (Buttons)) { $n = $e.Current.Name; if ($n -and $n.Trim() -match $pattern) { return $e } }
  return $null
}
function WaitBtn([string]$pattern, [int]$sec) {
  $until = (Get-Date).AddSeconds($sec)
  do { $e = FindBtn $pattern; if ($e) { return $e }; Start-Sleep -Milliseconds 500 } while ((Get-Date) -lt $until)
  return $null
}
function Press($e) {
  try { $e.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke(); return } catch {}
  try { $e.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern).Toggle(); return } catch {}
  $b = $e.Current.BoundingRectangle
  [void][Win]::SetForegroundWindow($script:hwnd)
  [void][Win]::SetCursorPos([int]($b.X + $b.Width / 2), [int]($b.Y + $b.Height / 2))
  [Win]::mouse_event(2, 0, 0, 0, 0); [Win]::mouse_event(4, 0, 0, 0, 0)
}

$endingPattern = '^(去关键选择处|Go to the key choice|聆听回响|Echoes)$'
$script:nextStep = 0
$script:recaps = 0
# 按路线玩到结局页；章节结算点「下一章」。返回是否走到结局
function PlayUntilEnding {
  $lastShot = Get-Date
  while ((Get-Date) -lt $deadline) {
    $names = Names
    if (@($names | Where-Object { $_ -match $endingPattern }).Count) { return $true }
    if (@($names | Where-Object { $_ -match '^(下一章|Next chapter)$' }).Count) {
      Start-Sleep -Milliseconds 1500
      $script:recaps++
      Shot "recap-$($script:recaps)"
      Log "章节结算" @{ voices = @($names | Where-Object { $_ -match '语音|voice' }).Count }
      $btn = FindBtn '^(下一章|Next chapter)$'
      if ($btn) { Press $btn }
      Start-Sleep 1
      continue
    }
    if ($script:nextStep -lt $routeParts.Count) {
      $opt = FindBtn ([regex]::Escape($routeParts[$script:nextStep]))
      if ($opt) {
        Start-Sleep -Milliseconds 2500
        Shot "choice-$($script:nextStep + 1)"
        Log "选择" $routeParts[$script:nextStep]
        Press $opt
        $script:nextStep++
        Start-Sleep 1
        continue
      }
    }
    if (((Get-Date) - $lastShot).TotalSeconds -gt 15) { Shot "play"; $lastShot = Get-Date }
    Start-Sleep -Milliseconds 700
  }
  return $false
}

$p = $null
try {
  $p = Start-Process $Exe -PassThru
  $until = (Get-Date).AddSeconds(60)
  while ($p.MainWindowHandle -eq [IntPtr]::Zero) {
    if ((Get-Date) -gt $until) { throw "60 秒内没有窗口" }
    Start-Sleep -Milliseconds 500
    $p.Refresh()
  }
  $script:hwnd = $p.MainWindowHandle
  [void][Win]::SetForegroundWindow($script:hwnd)
  $report.checks.windowTitle = $p.MainWindowTitle

  $start = WaitBtn '^(开始游戏|Start)$' 90
  if (-not $start) { throw "90 秒内没有出现标题页（可见按钮：$((Names) -join ' | ')）" }
  Start-Sleep 2
  $report.checks.titleButtons = Names
  Log "标题页" $report.checks.titleButtons
  Shot "title"
  Press $start

  if ($Character) {
    $pick = WaitBtn ([regex]::Escape($Character)) 8
    if ($pick) { Shot "select"; Press $pick; Log "选角" $Character }
  }
  $claim = WaitBtn '^(领取身份|Take this role)$' 6
  if ($claim) { $report.checks.identityCard = $true; Shot "identity"; Press $claim; Log "身份题卡" $null }
  Start-Sleep 4
  $report.checks.gameButtons = Names
  Shot "game"
  Log "进入游戏" $report.checks.gameButtons
  $auto = FindBtn '^(自动播放：关|Auto-play: off)'
  if ($auto) { Press $auto; Log "打开自动播放" $null }

  if (-not (PlayUntilEnding)) { Shot "timeout"; throw "没有走到结局（路线走到第 $($script:nextStep) 步）" }
  Start-Sleep -Milliseconds 2500
  $report.checks.endingButtons = Names
  Shot "ending"
  Log "结局页" $report.checks.endingButtons

  $listen = FindBtn '^(聆听回响|Echoes)$'
  if ($listen) {
    Press $listen
    Start-Sleep -Milliseconds 1500
    $report.checks.echoVoices = @(Names | Where-Object { $_ -match '语音|voice' }).Count
    Shot "echoes"
    Log "回响" $report.checks.echoVoices
    $close = FindBtn '^(关闭|Close)$'
    if ($close) { Press $close }
    Start-Sleep 1
  }

  # 去关键选择处：回到路线最后一步的选择卡，再选一次回到结局
  $key = FindBtn '^(去关键选择处|Go to the key choice)$'
  if ($key -and $routeParts.Count) {
    Press $key
    $script:nextStep = $routeParts.Count - 1
    Log "去关键选择处" $null
    if (-not (PlayUntilEnding)) { Shot "timeout"; throw "从关键选择处没有回到结局" }
    $report.checks.keyChoiceReplay = $true
    Start-Sleep 2
  }

  $cont = FindBtn '^(继续|Continue)$'
  if ($cont) {
    Press $cont
    $again = WaitBtn '^(重新开始|Play again)$' 10
    if ($again) {
      Start-Sleep -Milliseconds 1500
      $report.checks.endingRecapButtons = Names
      Shot "recap-ending"
      Log "结局后的本章结算" $report.checks.endingRecapButtons
      $gallery = FindBtn '^(剧情回廊|Story Gallery)$'
      if ($gallery) { Press $gallery; Start-Sleep -Milliseconds 2500; Shot "gallery"; Log "剧情回廊" $null }
    }
  }
  $report.checks.recaps = $script:recaps
  $report.ok = $true
} catch {
  [void]$report.errors.Add($_.Exception.Message)
  Write-Host "走查失败: $($_.Exception.Message)"
} finally {
  $report.finishedAt = (Get-Date).ToString("o")
  $report | ConvertTo-Json -Depth 6 | Set-Content -Encoding utf8 (Join-Path $Out "report.json")
  if ($p) { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue }
}
if (-not $report.ok) { exit 1 }
