@echo off
setlocal
cd /d "%~dp0"
title Bring My Flowers - private draft
if not exist "dist\business\planAudit.js" goto build
if not exist "release\Daylist\Compare-deliveries.html" goto build
echo Use a fresh shop-approved Master with all changes through cutoff.
echo This creates a private copy of order details under Local AppData.
echo Keep using the approved shop sheet for all deliveries and cash.
echo.
powershell.exe -NoProfile -STA -Command ^
  "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Windows.Forms; Add-Type -AssemblyName Microsoft.VisualBasic;" ^
  "$f=New-Object System.Windows.Forms.OpenFileDialog; $f.Title='Choose a trusted copy of the current shop Master'; $f.Filter='Excel workbook (*.xlsx)|*.xlsx'; if($f.ShowDialog() -ne 'OK'){exit 0};" ^
  "$day=[Microsoft.VisualBasic.Interaction]::InputBox('First delivery date after this snapshot (YYYY-MM-DD)','Bring My Flowers - comparison only'); if(!$day){exit 0}; [void][DateTime]::ParseExact($day,'yyyy-MM-dd',[System.Globalization.CultureInfo]::InvariantCulture);" ^
  "$dir=Join-Path $env:LOCALAPPDATA 'BringMyFlowers\Review'; [void][IO.Directory]::CreateDirectory($dir); $out=Join-Path $dir ('DRAFT-'+$day+'-'+[DateTime]::UtcNow.Ticks+'.xlsx');" ^
  "node -r ./scripts/rehearsal-network.cjs scripts/review-day.cjs $f.FileName $day $out; if($LASTEXITCODE -ne 0){exit 1}; Write-Host ('Draft saved to '+$out); Invoke-Item -LiteralPath $dir; Invoke-Item -LiteralPath 'release\Daylist\Compare-deliveries.html'"
if errorlevel 1 echo Check the date, local build and workbook. Continue using the shop list.
pause
exit /b
:build
echo Run npm run check:pilot in this folder to build and check the local tools.
pause
exit /b 1
