# Logs the H2D's temperatures from Bambu Studio's Device tab while a test print runs and cools.
# Read-only: it captures the Bambu Studio window (it may sit behind other windows, but not minimised,
# and must stay on the Device tab), reads the numbers with Windows' built-in OCR and appends a CSV row.
# It never clicks or types anything. Each tick also keeps the temperature block as a small PNG, so a
# misread can be checked by eye.
#   powershell -ExecutionPolicy Bypass -File calibration\templog.ps1 -Out <folder> [-Interval 30] [-Minutes 150]
# CSV columns: time, elapsed_s, left/right nozzle, bed, chamber (actual then target, °C), percent, layer,
# remaining, status, and the raw OCR text of anything that didn't parse.
param(
  [Parameter(Mandatory = $true)][string]$Out,
  [int]$Interval = 30,
  [int]$Minutes = 150
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Runtime.WindowsRuntime
Add-Type @"
using System; using System.Runtime.InteropServices;
public class TlWin {
 [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
 [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
 [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
 [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr hdc, uint f);
 public struct RECT { public int L, T, R, B; } }
"@
[TlWin]::SetProcessDPIAware() | Out-Null

# --- Windows OCR (WinRT) ---
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType = WindowsRuntime]
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
function Wait-Op($op, [Type]$t) { $task = $asTask.MakeGenericMethod($t).Invoke($null, @($op)); $task.Wait() | Out-Null; $task.Result }
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
$ocrTmp = Join-Path $env:TEMP 'warpsim-templog-ocr.png'

# OCR one region of the window: cropped, scaled 4x, inverted to dark text on white.
function Read-Region([System.Drawing.Bitmap]$src, [int]$x, [int]$y, [int]$w, [int]$h) {
  $big = New-Object System.Drawing.Bitmap ($w * 4), ($h * 4)
  $g = [System.Drawing.Graphics]::FromImage($big)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $cm = New-Object System.Drawing.Imaging.ColorMatrix
  $cm.Matrix00 = -1; $cm.Matrix11 = -1; $cm.Matrix22 = -1; $cm.Matrix40 = 1; $cm.Matrix41 = 1; $cm.Matrix42 = 1
  $ia = New-Object System.Drawing.Imaging.ImageAttributes; $ia.SetColorMatrix($cm)
  $g.DrawImage($src, (New-Object System.Drawing.Rectangle 0, 0, ($w * 4), ($h * 4)), $x, $y, $w, $h, [System.Drawing.GraphicsUnit]::Pixel, $ia)
  $g.Dispose(); $big.Save($ocrTmp, [System.Drawing.Imaging.ImageFormat]::Png); $big.Dispose()
  $file = Wait-Op ([Windows.Storage.StorageFile]::GetFileFromPathAsync($ocrTmp)) ([Windows.Storage.StorageFile])
  $stream = Wait-Op ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
  $dec = Wait-Op ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $sb = Wait-Op ($dec.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  $res = Wait-Op ($engine.RecognizeAsync($sb)) ([Windows.Media.Ocr.OcrResult])
  $sb.Dispose(); $stream.Dispose()
  ($res.Lines | ForEach-Object { $_.Text }) -join ' '
}

function Find-Window {
  $p = Get-Process bambu-studio -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -like '*BambuStudio*' } | Select-Object -First 1
  if ($p) { $p.MainWindowHandle } else { [IntPtr]::Zero }
}

New-Item -ItemType Directory -Force $Out | Out-Null
New-Item -ItemType Directory -Force (Join-Path $Out 'frames') | Out-Null
$csv = Join-Path $Out 'temps.csv'
if (-not (Test-Path $csv)) {
  'time,elapsed_s,nozzle_L,nozzle_L_target,nozzle_R,nozzle_R_target,bed,bed_target,chamber,chamber_target,percent,layer,remaining,status,unparsed' | Out-File $csv -Encoding utf8
}
$t0 = Get-Date
$end = $t0.AddMinutes($Minutes)
Write-Output "Logging to $csv every $Interval s until $($end.ToString('HH:mm'))"
while ((Get-Date) -lt $end) {
  $now = Get-Date
  $row = [ordered]@{ time = $now.ToString('yyyy-MM-dd HH:mm:ss'); elapsed_s = [int]($now - $t0).TotalSeconds }
  $unparsed = @()
  try {
    $hwnd = Find-Window
    if ($hwnd -eq [IntPtr]::Zero) { $row.status = 'no window' }
    elseif ([TlWin]::IsIconic($hwnd)) { $row.status = 'minimised' }
    else {
      $r = New-Object TlWin+RECT; [TlWin]::GetWindowRect($hwnd, [ref]$r) | Out-Null
      $winW = $r.R - $r.L; $winH = $r.B - $r.T
      $bmp = New-Object System.Drawing.Bitmap $winW, $winH
      $g = [System.Drawing.Graphics]::FromImage($bmp); $hdc = $g.GetHdc()
      [TlWin]::PrintWindow($hwnd, $hdc, 2) | Out-Null; $g.ReleaseHdc($hdc); $g.Dispose()
      # The Control panel is anchored to the window's right edge, the progress panel to its bottom.
      # Temperature rows (left nozzle, right nozzle, bed, chamber): numbers only, 44 px apart.
      $names = 'nozzle_L', 'nozzle_R', 'bed', 'chamber'
      for ($i = 0; $i -lt 4; $i++) {
        # "actual /target"; the OCR sometimes reads the slash as 1 or l, and sometimes reads nothing
        # from one crop but fine from a slightly different one, so try a few
        $txt = ''; $got = $false
        foreach ($c in @(@(574, 90), @(574, 110), @(556, 110))) {
          $txt = Read-Region $bmp ($winW - $c[0]) (139 + 44 * $i) $c[1] 36
          if ($txt -match '^\s*(\d+)\s*[/1Il|]?\s*(\d+)') { $row[$names[$i]] = $Matches[1]; $row[$names[$i] + '_target'] = $Matches[2]; $got = $true; break }
        }
        if (-not $got) { $unparsed += "$($names[$i]):$txt" }
      }
      $pct = Read-Region $bmp 385 ($winH - 156) 60 34
      if ($pct -match '(\d+)') { $row.percent = $Matches[1] }
      $lay = Read-Region $bmp 780 ($winH - 158) 200 32
      if ($lay -match '(\d+)\s*/\s*(\d+)') { $row.layer = "$($Matches[1])/$($Matches[2])" } elseif ($lay) { $unparsed += "layer:$lay" }
      if ($lay -match '-\s*(\S*min\S*)') { $row.remaining = $Matches[1] }
      $row.status = (Read-Region $bmp 385 ($winH - 108) 300 32)
      # keep the temperature block and the progress line as evidence
      $ev = New-Object System.Drawing.Bitmap 760, 290
      $g = [System.Drawing.Graphics]::FromImage($ev); $g.Clear([System.Drawing.Color]::Black)
      $g.DrawImage($bmp, (New-Object System.Drawing.Rectangle 0, 0, 170, 180), ($winW - 612), 130, 170, 180, [System.Drawing.GraphicsUnit]::Pixel)
      $g.DrawImage($bmp, (New-Object System.Drawing.Rectangle 0, 185, 760, 105), 380, ($winH - 185), 760, 105, [System.Drawing.GraphicsUnit]::Pixel)
      $g.Dispose(); $ev.Save((Join-Path $Out "frames\$($now.ToString('HHmmss')).png"), [System.Drawing.Imaging.ImageFormat]::Png); $ev.Dispose()
      $bmp.Dispose()
    }
  } catch { $row.status = 'error: ' + $_.Exception.Message }
  $row.unparsed = $unparsed -join ' | '
  $cols = 'time', 'elapsed_s', 'nozzle_L', 'nozzle_L_target', 'nozzle_R', 'nozzle_R_target', 'bed', 'bed_target', 'chamber', 'chamber_target', 'percent', 'layer', 'remaining', 'status', 'unparsed'
  ($cols | ForEach-Object { $v = [string]$row[$_]; if ($v -match '[",]') { '"' + $v.Replace('"', '""') + '"' } else { $v } }) -join ',' | Out-File $csv -Append -Encoding utf8
  Write-Output ("{0}  L {1}  R {2}  bed {3}  chamber {4}  {5}% {6} {7}" -f $row.time, $row.nozzle_L, $row.nozzle_R, $row.bed, $row.chamber, $row.percent, $row.layer, $row.status)
  $next = $now.AddSeconds($Interval)
  $wait = ($next - (Get-Date)).TotalMilliseconds
  if ($wait -gt 0) { Start-Sleep -Milliseconds $wait }
}
