param([string]$BuildPython = 'python.exe')

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$pythonVersion = '3.13.17'
$pythonSha256 = '9e35319bffedab8b36ad44d8f377cb4f1733bcec257a0b6d04d94f01486ddb38'
$version = (Get-Content -LiteralPath (Join-Path $root 'apps/desktop/src-tauri/tauri.conf.json') -Raw | ConvertFrom-Json).version
$name = "XiaoFeiYu-Desktop-$version-windows-x64"
$stage = Join-Path $root ('.tmp/desktop-release-' + [guid]::NewGuid().ToString('N'))
$bundle = Join-Path $stage $name
$runtime = Join-Path $bundle 'runtime'
$build = Join-Path $root 'release'
$pythonArchive = Join-Path $root ".tmp/python-$pythonVersion-embed-amd64.zip"
$target = 'x86_64-pc-windows-msvc'

Push-Location -LiteralPath $root
try {
    New-Item -ItemType Directory -Path $runtime, $build -Force | Out-Null
    if (-not (Test-Path -LiteralPath $pythonArchive)) {
        $download = Join-Path $stage 'python-download.zip'
        Invoke-WebRequest -Uri "https://www.python.org/ftp/python/$pythonVersion/python-$pythonVersion-embed-amd64.zip" `
            -OutFile $download -UseBasicParsing -TimeoutSec 120
        if ((Get-FileHash -LiteralPath $download -Algorithm SHA256).Hash -ne $pythonSha256) { throw 'Python distribution SHA-256 mismatch.' }
        Move-Item -LiteralPath $download -Destination $pythonArchive
    }
    if ((Get-FileHash -LiteralPath $pythonArchive -Algorithm SHA256).Hash -ne $pythonSha256) { throw 'Cached Python distribution SHA-256 mismatch.' }
    Expand-Archive -LiteralPath $pythonArchive -DestinationPath $runtime
    Set-Content -LiteralPath (Join-Path $runtime 'python313._pth') -Encoding Ascii -Value @(
        'python313.zip', '.', '..', 'Lib\site-packages', 'import site'
    )
    & $BuildPython -m pip --isolated install --index-url 'https://pypi.org/simple' --only-binary=:all: `
        --platform win_amd64 --implementation cp --python-version $pythonVersion --abi cp313 `
        --target (Join-Path $runtime 'Lib/site-packages') --no-compile -r requirements.txt
    if ($LASTEXITCODE) { throw 'Installing Windows x64 runtime dependencies failed.' }

    npm.cmd run build
    if ($LASTEXITCODE) { throw 'Desktop frontend build failed.' }
    $rustHost = (rustc.exe -vV | Select-String '^host: ').Line -replace '^host: ', ''
    if ($rustHost -ne $target) { throw 'The Windows x64 MSVC host toolchain is required.' }
    cargo build --release --locked --manifest-path apps/desktop/src-tauri/Cargo.toml
    if ($LASTEXITCODE) { throw 'Desktop native Release build failed.' }
    Copy-Item -LiteralPath 'apps/desktop/src-tauri/target/release/xfy-desktop.exe' -Destination $bundle
    New-Item -ItemType Directory -Path (Join-Path $bundle 'apps/desktop/src-tauri') -Force | Out-Null
    Copy-Item -LiteralPath 'apps/desktop/dist' -Destination (Join-Path $bundle 'apps/desktop') -Recurse
    Copy-Item -LiteralPath 'apps/desktop/src-tauri/tauri.conf.json' -Destination (Join-Path $bundle 'apps/desktop/src-tauri')
    Copy-Item -LiteralPath 'LICENSE' -Destination $bundle
    $serviceFiles = git -c core.quotepath=false ls-files -- services
    if ($LASTEXITCODE) { throw 'Unable to list tracked backend files.' }
    foreach ($file in $serviceFiles) {
        $output = Join-Path $bundle $file
        New-Item -ItemType Directory -Path (Split-Path -Parent $output) -Force | Out-Null
        Copy-Item -LiteralPath $file -Destination $output
    }

    Set-Content -LiteralPath (Join-Path $bundle 'README.txt') -Encoding UTF8 -Value @'
小肥鱼桌面伙伴 · Windows 10 / 11 x64 便携版

1. 完整解压到可写的本机文件夹，双击 xfy-desktop.exe。
2. 首次运行需要 Microsoft Edge WebView2 Runtime。Win10 如缺少组件，可到微软官网下载 Evergreen WebView2 Runtime。
3. 在「语音与模型」按需下载并导入 FunASR、Breeze TTS 2 或 GPT-SoVITS ZIP。
4. 备份时请保留应用目录下的 data 文件夹。Windows 凭据管理器里的 API Key 需在新电脑上重新填写。
'@
    Push-Location -LiteralPath $bundle
    try {
        & (Join-Path $runtime 'python.exe') -B -c 'from services.mvp.app import create_app; import onnxruntime; import av'
        if ($LASTEXITCODE) { throw 'The bundled interpreter could not load the backend.' }
    } finally { Pop-Location }

    $stagedZip = Join-Path $stage "$name.zip"
    tar.exe -a -cf $stagedZip -C $stage $name
    if ($LASTEXITCODE) { throw 'Creating the portable Release ZIP failed.' }
    $zip = Join-Path $build "$name.zip"
    Move-Item -LiteralPath $stagedZip -Destination $zip -Force
    $digest = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant()
    Set-Content -LiteralPath "$zip.sha256" -Encoding Ascii -Value "$digest  $name.zip"
    Write-Host $zip
} finally {
    Pop-Location
    $temporaryRoot = [IO.Path]::GetFullPath((Join-Path $root '.tmp')) + [IO.Path]::DirectorySeparatorChar
    if ([IO.Path]::GetFullPath($stage).StartsWith($temporaryRoot, [StringComparison]::OrdinalIgnoreCase) `
            -and (Test-Path -LiteralPath $stage -PathType Container)) {
        Remove-Item -LiteralPath $stage -Recurse -Force
    }
}
