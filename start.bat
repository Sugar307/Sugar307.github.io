@echo off
setlocal
chcp 65001 >nul
title 开机互动站
cd /d "%~dp0"

set "NODE_EXE=node"
where node >nul 2>nul
if not errorlevel 1 goto node_ok

if exist "C:\Users\LX\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe" set "NODE_EXE=C:\Users\LX\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"
if exist "C:\Users\LX\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe" goto node_ok

if exist "C:\Program Files\nodejs\node.exe" set "NODE_EXE=C:\Program Files\nodejs\node.exe"
if exist "C:\Program Files\nodejs\node.exe" goto node_ok

echo 未找到 Node.js。请先安装 Node.js 18 或更高版本：https://nodejs.org/
pause
exit /b 1

:node_ok
if not exist ".env" if exist ".env.example" copy ".env.example" ".env" >nul
echo 正在启动《开机》...
echo 浏览器地址：http://localhost:3000
echo 关闭此窗口即可停止本地服务。
start "" "http://localhost:3000"
"%NODE_EXE%" server.js
pause
