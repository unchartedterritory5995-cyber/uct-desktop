# A right-click sent to one window as Windows messages (the real cursor is not touched). With -Shot, pictures of the
# app's small popup windows (its menu), taken from the windows themselves and not from the screen.
param([int]$AppPid, [int]$X, [int]$Y, [string]$Shot = '')
Add-Type -AssemblyName System.Drawing
Add-Type @'
using System; using System.Runtime.InteropServices;
public static class C {
  public delegate bool E(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(E e, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, int[] r);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint f);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
}
'@
[void][C]::SetProcessDPIAware()
function Get-AppWindows { $script:w = @(); [void][C]::EnumWindows({ param($h, $l) $p = 0; [void][C]::GetWindowThreadProcessId($h, [ref]$p)
  if ($p -eq $AppPid -and [C]::IsWindowVisible($h)) { $r = New-Object 'int[]' 4; [void][C]::GetClientRect($h, $r); $script:w += [pscustomobject]@{ H = $h; W = $r[2]; T = $r[3] } }
  $true }, [IntPtr]::Zero); $script:w | Sort-Object { $_.W * $_.T } -Descending }
$main = @(Get-AppWindows)[0]
$at = [IntPtr](($Y -shl 16) -bor ($X -band 0xffff))
[void][C]::PostMessage($main.H, 0x200, [IntPtr]0, $at); Start-Sleep -Milliseconds 60
[void][C]::PostMessage($main.H, 0x204, [IntPtr]2, $at); Start-Sleep -Milliseconds 60
[void][C]::PostMessage($main.H, 0x205, [IntPtr]0, $at); Start-Sleep -Milliseconds 700
$small = @(Get-AppWindows | Select-Object -Skip 1 | Where-Object { $_.W -gt 60 -and $_.T -gt 60 })
"popups: $($small.Count)"
if ($Shot) { $i = 0; foreach ($s in $small) { $b = New-Object System.Drawing.Bitmap $s.W, $s.T; $g = [System.Drawing.Graphics]::FromImage($b); $dc = $g.GetHdc(); [void][C]::PrintWindow($s.H, $dc, 2); $g.ReleaseHdc($dc); $b.Save("$Shot-$i.png"); $i++ } }
