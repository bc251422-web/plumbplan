@echo off
REM PlumbPlan start script: runs the Node server and a Cloudflare quick tunnel.
REM Double-click this file to start everything.
REM The public phone URL is written to tunnel-url.txt next to this script.

setlocal
set PATH=%PATH%;C:\Program Files\nodejs;C:\Program Files (x86)\cloudflared
cd /d "%~dp0"

if exist "%~dp0tunnel-url.txt" del "%~dp0tunnel-url.txt"

echo Starting PlumbPlan server on http://localhost:3000 ...
start "PlumbPlan server" /min cmd /c "cd /d %~dp0server && node index.js"

REM wait for the server to accept connections
powershell -Command "for ($i=0; $i -lt 20; $i++) { try { Invoke-WebRequest -Uri 'http://localhost:3000/api/dashboard -UseBasicParsing -TimeoutSec 2' | Out-Null; exit 0 } catch { Start-Sleep -Seconds 1 } }; exit 1" 2>nul

echo Starting Cloudflare tunnel (public HTTPS URL for your phone) ...
start "PlumbPlan tunnel" /min cmd /c ""C:\Program Files (x86)\cloudflared\cloudflared.exe" tunnel --url http://localhost:3000 --no-autoupdate > "%~dp0cloudflared.log" 2>&1"

REM wait for the tunnel URL to appear in the log, then save it
powershell -Command "for ($i=0; $i -lt 30; $i++) { Start-Sleep -Seconds 1; $log = Get-Content '%~dp0cloudflared.log' -Raw -ErrorAction SilentlyContinue; if ($log -match 'https://[a-z-]+\.trycloudflare\.com') { $url = $Matches[0]; Set-Content -Path '%~dp0tunnel-url.txt' -Value $url; Write-Output ('PUBLIC URL: ' + $url); exit 0 } }; Write-Output 'Tunnel URL not found - check cloudflared.log'; exit 1"

echo.
echo Done. Open the URL above on your phone.
echo (The URL is also saved in tunnel-url.txt next to this script.)
echo Keep both "PlumbPlan server" and "PlumbPlan tunnel" windows running.
echo.
pause
