param([string]$PythonExe='python')
$ErrorActionPreference='Stop'
$projectRoot=Split-Path $PSScriptRoot -Parent
Set-Location -LiteralPath $projectRoot
$runtimePython=Join-Path $projectRoot '.runtime/asr/Scripts/python.exe'
if (-not (Test-Path -LiteralPath $runtimePython)) {
    & $PythonExe -c "import sys; assert sys.version_info[:2] == (3,11), 'Use Python 3.11 with -PythonExe.'"
    if ($LASTEXITCODE -ne 0) { throw 'Pass a Python 3.11 executable with -PythonExe.' }
    & $PythonExe -m venv (Join-Path $projectRoot '.runtime/asr')
    if ($LASTEXITCODE -ne 0) { throw 'ASR environment creation failed.' }
}
& $runtimePython -m pip install --disable-pip-version-check 'torch==2.6.0+cpu' 'torchaudio==2.6.0+cpu' --index-url https://download.pytorch.org/whl/cpu
if ($LASTEXITCODE -ne 0) { throw 'CPU Torch installation failed.' }
& $runtimePython -m pip install --disable-pip-version-check -r services/local_asr/requirements.lock.txt
if ($LASTEXITCODE -ne 0) { throw 'ASR dependencies failed.' }
$env:PYTHONUTF8='1'
& $runtimePython scripts/prepare-local-asr-models.py
if ($LASTEXITCODE -ne 0) { throw 'ASR model preparation failed.' }
Write-Output 'ASR is prepared. Enable FunASR in the voice settings; startup scripts do not download models.'
