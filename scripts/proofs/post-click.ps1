# One click sent to the app's window as Windows messages (the real cursor is not touched). -Right for the right
# button, -Move to only point, -Double for a double-click. -Shot saves a picture of that window, taken from the window and not from the screen.
param([int]$AppPid, [int]$X, [int]$Y, [switch]$Right, [switch]$Move, [switch]$Double, [string]$Shot = '')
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
$script:w = @()
[void][C]::EnumWindows({ param($h, $l) $p = 0; [void][C]::GetWindowThreadProcessId($h, [ref]$p)
  if ($p -eq $AppPid -and [C]::IsWindowVisible($h)) { $r = New-Object 'int[]' 4; [void][C]::GetClientRect($h, $r); $script:w += [pscustomobject]@{ H = $h; W = $r[2]; T = $r[3] } }
  $true }, [IntPtr]::Zero)
$main = @($script:w | Sort-Object { $_.W * $_.T } -Descending)[0]
$at = [IntPtr](($Y -shl 16) -bor ($X -band 0xffff))
$b = if ($Right) { 0x204, 0x205, 2 } else { 0x201, 0x202, 1 }
[void][C]::PostMessage($main.H, 0x200, [IntPtr]0, [IntPtr]$at); Start-Sleep -Milliseconds 80
if (-not $Move) { [void][C]::PostMessage($main.H, $b[0], [IntPtr]$b[2], $at); Start-Sleep -Milliseconds 60; [void][C]::PostMessage($main.H, $b[1], [IntPtr]0, $at) }
if ($Double) { Start-Sleep -Milliseconds 90; [void][C]::PostMessage($main.H, 0x203, [IntPtr]1, $at); Start-Sleep -Milliseconds 60; [void][C]::PostMessage($main.H, 0x202, [IntPtr]0, $at) }
Start-Sleep -Milliseconds 500
if ($Shot) { $i = New-Object System.Drawing.Bitmap $main.W, $main.T; $g = [System.Drawing.Graphics]::FromImage($i); $dc = $g.GetHdc(); [void][C]::PrintWindow($main.H, $dc, 3); $g.ReleaseHdc($dc); $i.Save("$Shot") }
