@echo off
chcp 65001 >nul
setlocal
rem Discord の更新用ボット: いくつものプロジェクトの更新・起動・停止・ログなどを Discord から動かす。設定と使い方は README.md
rem   start.bat    このウィンドウで動かす（閉じると止まる。PC の起動時に自動で動かすには README.md）
pushd "%~dp0"
where node >nul 2>&1 || (echo node が見つかりません。Node.js 22 を入れてください（README.md） & goto :end)
for /f %%v in ('node -p "process.versions.node.split('.')[0]"') do if %%v LSS 20 (echo Node.js が古すぎます。20 以上を https://nodejs.org/ から入れてください & goto :end)
:loop
if not exist node_modules\.package-lock.json call npm ci --omit=dev --no-audit --no-fund
echo [%date% %time%] ボットを起動します
node index.mjs
if %errorlevel%==0 goto :end
if %errorlevel%==75 (set BOT_LAST_EXIT=& goto :loop)
set BOT_LAST_EXIT=%errorlevel%
echo ボットが止まりました（%errorlevel%）。30秒後に起動し直します
timeout /t 30 /nobreak >nul
goto :loop
:end
popd
