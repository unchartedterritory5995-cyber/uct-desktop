# Sends a press, moves and a release to one window as Windows messages (the real cursor is not touched).
param([int]$AppPid, [int]$X0, [int]$X1, [int]$Y, [switch]$NoRelease)
Add-Type @'
using System; using System.Runtime.InteropServices; using System.Text;
public static class D {
  public delegate bool E(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(E e, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, int[] r);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
}
'@
[void][D]::SetProcessDPIAware()
$script:best = [IntPtr]::Zero; $script:area = 0
[void][D]::EnumWindows({ param($h, $l) $p = 0; [void][D]::GetWindowThreadProcessId($h, [ref]$p)
  if ($p -eq $AppPid -and [D]::IsWindowVisible($h)) { $r = New-Object 'int[]' 4; [void][D]::GetClientRect($h, $r); $a = $r[2] * $r[3]; if ($a -gt $script:area) { $script:area = $a; $script:best = $h } }
  $true }, [IntPtr]::Zero)
function Send-Mouse($m, $w, $x) { [void][D]::PostMessage($script:best, $m, [IntPtr]$w, [IntPtr](($Y -shl 16) -bor ($x -band 0xffff))) }
Send-Mouse 0x200 0 $X0; Start-Sleep -Milliseconds 60
Send-Mouse 0x201 1 $X0; Start-Sleep -Milliseconds 350
for ($i = 1; $i -le 20; $i++) { Send-Mouse 0x200 1 ([int]($X0 + ($X1 - $X0) * $i / 20)); Start-Sleep -Milliseconds 20 }
if (-not $NoRelease) { Start-Sleep -Milliseconds 150; Send-Mouse 0x202 0 $X1 }
