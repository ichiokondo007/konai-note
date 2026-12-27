# The parts of check-installer.mjs that need Windows itself. `-Do <what>`; what goes in and out is JSON.
param([string]$Do, [string]$File = '', [string]$Arguments = '', [string]$Key = 'Environment', [string]$Name = 'Path', [switch]$Machine, [switch]$Tell)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false

function Get-Native {
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class Reg {
  // .NET takes the end off a string and looks at its type: these take a value as the bytes that are there.
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode)] static extern int RegOpenKeyExW(IntPtr root, string key, int options, int access, out IntPtr handle);
  [DllImport("advapi32.dll")] static extern int RegCloseKey(IntPtr key);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode)] static extern int RegQueryValueExW(IntPtr key, string name, IntPtr reserved, out int type, byte[] data, ref int size);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode)] static extern int RegSetValueExW(IntPtr key, string name, int reserved, int type, byte[] data, int size);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode)] static extern int RegDeleteValueW(IntPtr key, string name);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageTimeoutW(IntPtr window, int message, IntPtr wParam, string lParam, int flags, int ms, out IntPtr result);
  /// WM_SETTINGCHANGE to all windows.
  public static void Tell() {
    IntPtr result;
    SendMessageTimeoutW(new IntPtr(0xFFFF), 0x1A, IntPtr.Zero, "Environment", 2, 5000, out result);
  }
  static IntPtr Open(bool machine, string key, int access) {
    IntPtr handle;
    int error = RegOpenKeyExW(new IntPtr(machine ? unchecked((int)0x80000002) : unchecked((int)0x80000001)), key, 0, access | 0x100, out handle);
    if (error == 2) return IntPtr.Zero;
    if (error != 0) throw new Exception("open: " + error);
    return handle;
  }
  public static string Get(bool machine, string key, string name) {
    IntPtr handle = Open(machine, key, 0x20019);
    if (handle == IntPtr.Zero) return "null";
    int type, size = 1 << 20;
    byte[] data = new byte[size];
    int error = RegQueryValueExW(handle, name, IntPtr.Zero, out type, data, ref size);
    RegCloseKey(handle);
    if (error == 2) return "null";
    if (error != 0) throw new Exception("read: " + error);
    return "{\"type\":" + type + ",\"data\":\"" + Convert.ToBase64String(data, 0, size) + "\"}";
  }
  public static void Set(string key, string name, int type, byte[] data) {
    IntPtr handle = Open(false, key, 0x2001F);
    int error = type < 0 ? RegDeleteValueW(handle, name) : RegSetValueExW(handle, name, 0, type, data, data.Length);
    RegCloseKey(handle);
    if (error != 0 && !(type < 0 && error == 2)) throw new Exception("write: " + error);
  }
}
'@
}

switch ($Do) {
  'get' { Get-Native; [Console]::Out.Write([Reg]::Get($Machine, $Key, $Name)) }
  # What is to be there comes in, null for no value.
  'set' {
    $value = [Console]::In.ReadToEnd() | ConvertFrom-Json
    Get-Native
    if ($null -eq $value) { [Reg]::Set($Key, $Name, -1, $null) } else { [Reg]::Set($Key, $Name, $value.type, [Convert]::FromBase64String($value.data)) }
    if ($Tell) { [Reg]::Tell() }
  }
  # The names of the installations of konai-note, for this person and for all, as Windows Settings lists them.
  'installed' {
    $keys = foreach ($root in 'HKCU:\Software', 'HKLM:\Software', 'HKLM:\Software\WOW6432Node') { "$root\Microsoft\Windows\CurrentVersion\Uninstall\*" }
    $names = @(Get-ItemProperty -Path $keys -ErrorAction SilentlyContinue | Where-Object { "$($_.DisplayName)" -like 'konai-note*' } | ForEach-Object { $_.PSPath })
    [Console]::Out.Write($names -join "`n")
  }
  # What an installer that has added the folder -File for this person leaves in the registry.
  'remember' {
    $null = New-Item -Path "HKCU:\$Key" -Force
    $null = New-ItemProperty -Path "HKCU:\$Key" -Name AddToPath -Value 1 -PropertyType DWord
    $null = New-ItemProperty -Path "HKCU:\$Key" -Name Mode -Value CurrentUser
    $null = New-ItemProperty -Path "HKCU:\$Key" -Name PathEntry -Value $File
  }
  # Runs a program until it and all that it has started have ended: an uninstaller goes on in a copy of itself.
  'run' {
    $process = Start-Process -FilePath $File -ArgumentList $Arguments -Wait -PassThru
    [Console]::Out.Write($process.ExitCode)
  }
  # The PATH that Windows gives to a new terminal.
  'path' { [Console]::Out.Write((ConvertTo-Json @([Environment]::GetEnvironmentVariable('Path', 'Machine'), [Environment]::GetEnvironmentVariable('Path', 'User')) -Compress)) }
  # Says a line for each WM_SETTINGCHANGE that a window gets, as Explorer has one.
  'listen' {
    Add-Type -ReferencedAssemblies System.Windows.Forms -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Windows.Forms;
public class Listener : NativeWindow {
  public Listener() { CreateHandle(new CreateParams()); }
  protected override void WndProc(ref Message m) {
    if (m.Msg == 0x1A) { Console.Out.WriteLine("changed " + (m.LParam == IntPtr.Zero ? "" : Marshal.PtrToStringUni(m.LParam))); Console.Out.Flush(); }
    base.WndProc(ref m);
  }
}
'@
    $listener = New-Object Listener
    [Console]::Out.WriteLine('ready')
    [Console]::Out.Flush()
    [Windows.Forms.Application]::Run()
  }
  default { throw "unknown: $Do" }
}
