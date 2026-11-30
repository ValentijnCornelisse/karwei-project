@echo off
rem Wordt elke maandag om 09:00 gestart door de Windows-taak "Karwei acties controleren".
rem Je kunt het ook zelf dubbelklikken. Het resultaat staat in data\actiecontrole.log
rem en bovenaan het dashboard.
cd /d "%~dp0"
if not exist data mkdir data
echo [%date% %time%] >> data\actiecontrole.log
"C:\Program Files\nodejs\node.exe" check-acties.js >> data\actiecontrole.log 2>&1
