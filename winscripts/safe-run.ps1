<#
 safe-run.ps1 — 在使用者的 Windows 上跑測試/壓測的安全外殼(使用者同時在用別的程式)。

   powershell -NoProfile -ExecutionPolicy Bypass -File winscripts\safe-run.ps1 -Name e2e -Cmd "npx playwright test ..."

 做的事:
  - 子行程樹全部放進一個 Job Object:BelowNormal 優先權、整個 job 記憶體上限(預設 2560 MB)、
    單一行程上限(預設 1536 MB)、CPU 硬上限(預設 40% 的全機 CPU)、KILL_ON_JOB_CLOSE ——
    結束/中止時只會收掉「這個 job 裡」的行程(也就是我們自己起的),絕不以名稱或視窗標題砍行程。
  - 以 CREATE_SUSPENDED 建立再放進 job 才恢復執行,所以連最早的子行程都在 job 裡。
  - TEMP/TMP 指到 %TEMP%\ns-safe\<Name>\tmp(測試的暫存 user-data-dir 都落在那),結束後刪除;超過 -DiskMB 中止。
  - 看門狗每 2 秒:系統可用 RAM < -MinFreeMB(2048)立即中止;全機 CPU > 85% 持續 > 10 秒中止;逾時中止。
  - 前後比對真實 %APPDATA%\ai-teleprompter\settings.json 的 SHA256。
  - 結果寫 %TEMP%\ns-safe\<Name>\summary.json(含上限值、峰值、看門狗是否觸發),stdout/stderr 寫 out.log。
 不做任何全域變更(環境變數只設在本行程內)。
#>
param(
  [Parameter(Mandatory)] [string]$Cmd,
  [string]$Name = 'run',
  [string]$WorkDir = (Get-Location).Path,
  [int]$JobMemMB = 2560,
  [int]$ProcMemMB = 1536,
  [int]$CpuPct = 40,
  [int]$MinFreeMB = 2048,
  [int]$CpuAbortPct = 85,
  [int]$CpuAbortSec = 10,
  [int]$DiskMB = 3072,
  [int]$TimeoutSec = 3600
)
$ErrorActionPreference = 'Stop'

if (-not ('NsSafe.Job' -as [type])) {
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Text;
namespace NsSafe {
 [StructLayout(LayoutKind.Sequential)] public struct BASIC { public long PerProcessUserTimeLimit, PerJobUserTimeLimit; public uint LimitFlags; public UIntPtr MinWS, MaxWS; public uint ActiveProcessLimit; public UIntPtr Affinity; public uint PriorityClass, SchedulingClass; }
 [StructLayout(LayoutKind.Sequential)] public struct IOC { public ulong a,b,c,d,e,f; }
 [StructLayout(LayoutKind.Sequential)] public struct EXT { public BASIC Basic; public IOC Io; public UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed; }
 [StructLayout(LayoutKind.Sequential)] public struct CPU { public uint ControlFlags, CpuRate; }
 [StructLayout(LayoutKind.Sequential)] public struct ACCT { public long TotalUser, TotalKernel, PUser, PKernel; public uint PageFaults, TotalProcesses, ActiveProcesses, Terminated; }
 [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] public struct SI { public int cb; public string r, desk, title; public int x,y,xs,ys,xc,yc,fill,flags; public short show, r2; public IntPtr r3, hin, hout, herr; }
 [StructLayout(LayoutKind.Sequential)] public struct PI { public IntPtr hProcess, hThread; public int pid, tid; }
 [StructLayout(LayoutKind.Sequential)] public struct MEM { public uint len, load; public ulong total, avail, tp, ap, tv, av, ave; }
 public static class Job {
  [DllImport("kernel32", SetLastError=true, CharSet=CharSet.Unicode)] static extern IntPtr CreateJobObjectW(IntPtr a, string n);
  [DllImport("kernel32", SetLastError=true)] static extern bool SetInformationJobObject(IntPtr j, int c, ref EXT i, int l);
  [DllImport("kernel32", SetLastError=true)] static extern bool SetInformationJobObject(IntPtr j, int c, ref CPU i, int l);
  [DllImport("kernel32", SetLastError=true)] static extern bool QueryInformationJobObject(IntPtr j, int c, out EXT i, int l, IntPtr r);
  [DllImport("kernel32", SetLastError=true)] static extern bool QueryInformationJobObject(IntPtr j, int c, out ACCT i, int l, IntPtr r);
  [DllImport("kernel32", SetLastError=true)] static extern bool AssignProcessToJobObject(IntPtr j, IntPtr p);
  [DllImport("kernel32", SetLastError=true)] public static extern bool TerminateJobObject(IntPtr j, uint c);
  [DllImport("kernel32", SetLastError=true)] public static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32", SetLastError=true)] static extern uint ResumeThread(IntPtr t);
  [DllImport("kernel32", SetLastError=true)] public static extern uint WaitForSingleObject(IntPtr h, uint ms);
  [DllImport("kernel32", SetLastError=true)] public static extern bool GetExitCodeProcess(IntPtr h, out uint c);
  [DllImport("kernel32", SetLastError=true, CharSet=CharSet.Unicode)] static extern bool CreateProcessW(string app, StringBuilder cmd, IntPtr pa, IntPtr ta, bool inh, uint flags, IntPtr env, string cwd, ref SI si, out PI pi);
  [DllImport("kernel32")] static extern bool GetSystemTimes(out long idle, out long kernel, out long user);
  [DllImport("kernel32")] static extern bool GlobalMemoryStatusEx(ref MEM m);
  public static IntPtr Create(ulong jobBytes, ulong procBytes, uint cpuPct) {
   IntPtr j = CreateJobObjectW(IntPtr.Zero, null); if (j == IntPtr.Zero) throw new Exception("CreateJobObject " + Marshal.GetLastWin32Error());
   EXT e = new EXT(); e.Basic.LimitFlags = 0x200 | 0x100 | 0x20 | 0x2000; e.Basic.PriorityClass = 0x4000;
   e.JobMemoryLimit = new UIntPtr(jobBytes); e.ProcessMemoryLimit = new UIntPtr(procBytes);
   if (!SetInformationJobObject(j, 9, ref e, Marshal.SizeOf(typeof(EXT)))) throw new Exception("SetInfo ext " + Marshal.GetLastWin32Error());
   CPU c = new CPU(); c.ControlFlags = 1 | 4; c.CpuRate = cpuPct * 100;
   if (!SetInformationJobObject(j, 15, ref c, Marshal.SizeOf(typeof(CPU)))) throw new Exception("SetInfo cpu " + Marshal.GetLastWin32Error());
   return j;
  }
  public static PI Start(IntPtr j, string cmdline, string cwd) {
   SI si = new SI(); si.cb = Marshal.SizeOf(typeof(SI)); PI pi;
   // CREATE_SUSPENDED | CREATE_NO_WINDOW | CREATE_UNICODE_ENVIRONMENT
   if (!CreateProcessW(null, new StringBuilder(cmdline), IntPtr.Zero, IntPtr.Zero, false, 0x4 | 0x08000000 | 0x400, IntPtr.Zero, cwd, ref si, out pi)) throw new Exception("CreateProcess " + Marshal.GetLastWin32Error());
   if (!AssignProcessToJobObject(j, pi.hProcess)) { int err = Marshal.GetLastWin32Error(); TerminateJobObject(j, 1); throw new Exception("AssignProcessToJobObject " + err); }
   ResumeThread(pi.hThread); CloseHandle(pi.hThread); return pi;
  }
  public static ulong PeakJob(IntPtr j) { EXT e; QueryInformationJobObject(j, 9, out e, Marshal.SizeOf(typeof(EXT)), IntPtr.Zero); return e.PeakJobMemoryUsed.ToUInt64(); }
  public static ACCT Acct(IntPtr j) { ACCT a; QueryInformationJobObject(j, 1, out a, Marshal.SizeOf(typeof(ACCT)), IntPtr.Zero); return a; }
  public static long[] SysTimes() { long i,k,u; GetSystemTimes(out i, out k, out u); return new long[]{i,k,u}; }
  public static ulong FreeBytes() { MEM m = new MEM(); m.len = (uint)Marshal.SizeOf(typeof(MEM)); GlobalMemoryStatusEx(ref m); return m.avail; }
 }
}
'@
}

$root = Join-Path $env:TEMP "ns-safe\$Name"
if (Test-Path $root) { Remove-Item -Recurse -Force $root }
$tmp = Join-Path $root 'tmp'; New-Item -ItemType Directory -Force $tmp | Out-Null
$log = Join-Path $root 'out.log'
$settings = Join-Path $env:APPDATA 'ai-teleprompter\settings.json'
$hashBefore = if (Test-Path $settings) { (Get-FileHash $settings).Hash } else { '(none)' }

# 只影響本行程與其子行程
$env:TEMP = $tmp; $env:TMP = $tmp
$env:AI_TP_E2E_DISPLAY = if ($env:AI_TP_E2E_DISPLAY) { $env:AI_TP_E2E_DISPLAY } else { 'external' }
$env:AI_TP_E2E_NO_GLOBAL_HOTKEYS = '1'
$env:AI_TP_PERF_SLACK = if ($env:AI_TP_PERF_SLACK) { $env:AI_TP_PERF_SLACK } else { '4' }  # 限速下的單元計時預算倍率(見 locateSpeechPerf.test)
$env:AI_TP_E2E_FAKE_MEDIA = '1'   # 假攝影機/麥克風(src/main/testMedia.ts)

$job = [NsSafe.Job]::Create([uint64]$JobMemMB * 1MB, [uint64]$ProcMemMB * 1MB, [uint32]$CpuPct)
$pi = [NsSafe.Job]::Start($job, "cmd.exe /d /s /c `"($Cmd) > `"$log`" 2>&1`"", $WorkDir)
$t0 = Get-Date
$prev = [NsSafe.Job]::SysTimes(); $prevAcct = [NsSafe.Job]::Acct($job)
$hotSince = $null; $abort = $null; $maxCpu = 0; $minFree = [double]::MaxValue; $maxJobCpu = 0; $maxDisk = 0; $samples = 0
$cores = [Environment]::ProcessorCount
while ($true) {
  if ([NsSafe.Job]::WaitForSingleObject($pi.hProcess, 2000) -eq 0) { break }
  $now = [NsSafe.Job]::SysTimes(); $acct = [NsSafe.Job]::Acct($job)
  $busy = ($now[1] - $prev[1]) + ($now[2] - $prev[2]); $idle = $now[0] - $prev[0]
  $cpu = if ($busy -gt 0) { 100.0 * ($busy - $idle) / $busy } else { 0 }
  $jobCpu = if ($busy -gt 0) { 100.0 * (($acct.TotalUser + $acct.TotalKernel) - ($prevAcct.TotalUser + $prevAcct.TotalKernel)) / $busy } else { 0 }
  $prev = $now; $prevAcct = $acct; $samples++
  $free = [NsSafe.Job]::FreeBytes() / 1MB
  $maxCpu = [math]::Max($maxCpu, $cpu); $maxJobCpu = [math]::Max($maxJobCpu, $jobCpu); $minFree = [math]::Min($minFree, $free)
  if ($free -lt $MinFreeMB) { $abort = "free RAM $([int]$free) MB < $MinFreeMB MB" }
  if ($cpu -gt $CpuAbortPct) { if (-not $hotSince) { $hotSince = Get-Date } elseif (((Get-Date) - $hotSince).TotalSeconds -gt $CpuAbortSec) { $abort = "system CPU > $CpuAbortPct% for > $CpuAbortSec s (job share $([int]$jobCpu)%)" } } else { $hotSince = $null }
  if ($samples % 5 -eq 0) {
    $disk = ((Get-ChildItem $root -Recurse -File -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum) / 1MB
    $maxDisk = [math]::Max($maxDisk, $disk)
    if ($disk -gt $DiskMB) { $abort = "temp artifacts $([int]$disk) MB > $DiskMB MB" }
  }
  if (((Get-Date) - $t0).TotalSeconds -gt $TimeoutSec) { $abort = "timeout $TimeoutSec s" }
  if ($abort) { [NsSafe.Job]::TerminateJobObject($job, 0xDEAD) | Out-Null; break }
}
[NsSafe.Job]::WaitForSingleObject($pi.hProcess, 5000) | Out-Null
if ($samples -eq 0) { $minFree = [NsSafe.Job]::FreeBytes() / 1MB }
$code = [uint32]0; [NsSafe.Job]::GetExitCodeProcess($pi.hProcess, [ref]$code) | Out-Null
$left = [NsSafe.Job]::Acct($job).ActiveProcesses
$peak = [NsSafe.Job]::PeakJob($job) / 1MB
$totalProcs = [NsSafe.Job]::Acct($job).TotalProcesses
# 收掉 job 裡還活著的(只會是我們起的行程)
[NsSafe.Job]::TerminateJobObject($job, 0) | Out-Null
[NsSafe.Job]::CloseHandle($pi.hProcess) | Out-Null; [NsSafe.Job]::CloseHandle($job) | Out-Null
$hashAfter = if (Test-Path $settings) { (Get-FileHash $settings).Hash } else { '(none)' }
$summary = [ordered]@{
  name = $Name; cmd = $Cmd; exitCode = $code; seconds = [int]((Get-Date) - $t0).TotalSeconds
  limits = [ordered]@{ jobMemMB = $JobMemMB; procMemMB = $ProcMemMB; cpuHardCapPct = $CpuPct; priority = 'BelowNormal'; minFreeMB = $MinFreeMB; cpuAbort = "$CpuAbortPct% > $CpuAbortSec s"; diskMB = $DiskMB; timeoutSec = $TimeoutSec }
  watchdog = [ordered]@{ triggered = [bool]$abort; reason = $abort; maxSystemCpuPct = [math]::Round($maxCpu, 1); maxJobCpuPct = [math]::Round($maxJobCpu, 1); minFreeMB = [int]$minFree; peakJobMemMB = [int]$peak; maxTempMB = [int]$maxDisk; processesStarted = $totalProcs; leftoverAtExit = $left }
  settingsHashUnchanged = ($hashBefore -eq $hashAfter); settingsHash = $hashAfter
}
# 測試輸出留著(log/summary),暫存 user-data-dir 刪掉
Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
$summary | ConvertTo-Json -Depth 4 | Set-Content -Encoding utf8 (Join-Path $root 'summary.json')
$summary | ConvertTo-Json -Depth 4
