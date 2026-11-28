$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$record = Join-Path $root '.runtime/desktop.json'
if (!(Test-Path -LiteralPath $record)) { exit 0 }
$instance = Get-Content -LiteralPath $record -Raw | ConvertFrom-Json
$process = Get-Process -Id $instance.pid -ErrorAction SilentlyContinue
if (!$process) { exit 0 }
$expected = Join-Path $root 'apps/desktop/src-tauri/target/debug/xfy-desktop.exe'
if ($process.Path -ne $expected) { throw 'The desktop process identity has changed.' }
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class DesktopWindow {
    [DllImport("user32.dll", SetLastError = true)]
    public static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);
    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool PostMessageW(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);
}
'@
$window = [IntPtr][long]$instance.console_window
[uint32]$owner = 0
$thread = [DesktopWindow]::GetWindowThreadProcessId($window, [ref]$owner)
if (!$thread -or $owner -ne $process.Id) { throw 'The console window identity has changed.' }
if (![DesktopWindow]::PostMessageW($window, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)) { throw 'The console window could not be closed.' }
if (!$process.WaitForExit(30000)) { throw 'The desktop is still shutting down.' }
