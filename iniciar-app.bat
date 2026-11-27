@echo off
title KART. - Servidor Local
cd /d "%~dp0"
echo Iniciando KART. con Firebase (kart-acc10)...
start "" http://localhost:3000
node server.js
pause
