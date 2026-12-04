param([string]$BuildPython = 'python.exe', [ValidateSet('x64','x86')][string]$Architecture = 'x64')

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$pythonVersion = '3.13.17'
$isX86 = $Architecture -eq 'x86'
if ($isX86) {
    $pythonSha256 = '4afd37bc88ed1391209a4c58deb902cd0741a476692412b23d340aff6e9285e7'
    $pythonArchitecture = 'win32'
    $pipPlatform = 'win32'
    $target = 'i686-pc-windows-msvc'
    $requirements = 'requirements-core.txt'
} else {
    $pythonSha256 = '9e35319bffedab8b36ad44d8f377cb4f1733bcec257a0b6d04d94f01486ddb38'
    $pythonArchitecture = 'amd64'
    $pipPlatform = 'win_amd64'
    $target = 'x86_64-pc-windows-msvc'
    $requirements = 'requirements.txt'
}
$version = (Get-Content -LiteralPath (Join-Path $root 'apps/desktop/src-tauri/tauri.conf.json') -Raw | ConvertFrom-Json).version
$name = "XiaoFeiYu-Desktop-$version-windows-$Architecture"
$stage = Join-Path $root ('.tmp/desktop-release-' + [guid]::NewGuid().ToString('N'))
$bundle = Join-Path $stage $name
$runtime = Join-Path $bundle 'runtime'
$build = Join-Path $root 'release'
$pythonArchive = Join-Path $root ".tmp/python-$pythonVersion-embed-$pythonArchitecture.zip"
$animations = Join-Path $root 'resources/default-roles'

Push-Location -LiteralPath $root
try {
    New-Item -ItemType Directory -Path $runtime, $build -Force | Out-Null
    $catalogPath = Join-Path $animations 'manifest.json'
    $catalog = Get-Content -LiteralPath $catalogPath -Raw -Encoding UTF8 | ConvertFrom-Json
    if (@($catalog.clips).Count -ne 8 -or @($catalog.clips.file | Select-Object -Unique).Count -ne 8) {
        throw 'A portable release requires eight distinct built-in animation files.'
    }
    $builtIn = Join-Path $bundle 'resources/default-roles'
    New-Item -ItemType Directory -Path (Join-Path $builtIn 'videos/builtin') -Force | Out-Null
    Copy-Item -LiteralPath $catalogPath -Destination $builtIn
    foreach ($clip in $catalog.clips) {
        if ($clip.file -cnotmatch '^videos/builtin/(xiaofeiyu|doubao)-(idle|listening|speaking|thinking)\.webm$') {
            throw 'Invalid built-in animation filename.'
        }
        $sourceFile = Join-Path $animations $clip.file
        if ((Get-FileHash -LiteralPath $sourceFile -Algorithm SHA256).Hash -ne $clip.sha256) {
            throw "Built-in animation checksum mismatch for $($clip.file)."
        }
        Copy-Item -LiteralPath $sourceFile -Destination (Join-Path $builtIn $clip.file)
    }
    if (-not (Test-Path -LiteralPath $pythonArchive)) {
        $download = Join-Path $stage 'python-download.zip'
        Invoke-WebRequest -Uri "https://www.python.org/ftp/python/$pythonVersion/python-$pythonVersion-embed-$pythonArchitecture.zip" `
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
        --platform $pipPlatform --implementation cp --python-version $pythonVersion --abi cp313 `
        --target (Join-Path $runtime 'Lib/site-packages') --no-compile -r $requirements
    if ($LASTEXITCODE) { throw "Installing Windows $Architecture runtime dependencies failed." }

    npm.cmd run build
    if ($LASTEXITCODE) { throw 'Desktop frontend build failed.' }
    $rustHost = (rustc.exe -vV | Select-String '^host: ').Line -replace '^host: ', ''
    if ($rustHost -notin 'x86_64-pc-windows-msvc','i686-pc-windows-msvc') { throw 'A Windows MSVC host toolchain is required.' }
    $cargoTarget = @()
    $cargoOutput = 'apps/desktop/src-tauri/target/release'
    if ($rustHost -ne $target) {
        $cargoTarget = @('--target', $target)
        $cargoOutput = "apps/desktop/src-tauri/target/$target/release"
    }
    cargo build --release --locked --manifest-path apps/desktop/src-tauri/Cargo.toml @cargoTarget
    if ($LASTEXITCODE) { throw 'Desktop native Release build failed.' }
    Copy-Item -LiteralPath (Join-Path $cargoOutput 'xfy-desktop.exe') -Destination $bundle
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

    $platform = if ($isX86) { 'Windows 10 x86 便携版' } else { 'Windows 10 / 11 x64 便携版' }
    $voiceHelp = if ($isX86) { '支持文字对话、Edge TTS 和 Windows 系统音色。FunASR、Breeze TTS 2、GPT-SoVITS 及声音训练使用 x64 版。' }
                 else { '在「一键安装 → 语音服务」按需下载并导入 FunASR、Breeze TTS 2 或 GPT-SoVITS ZIP。' }
    Set-Content -LiteralPath (Join-Path $bundle 'Check-WebView2.cmd') -Encoding Ascii -Value '@start "" "%~dp0xfy-desktop.exe" --check-webview2'
    Set-Content -LiteralPath (Join-Path $bundle 'README.txt') -Encoding UTF8 -Value @"
小肥鱼桌面伙伴 · $platform

1. 完整解压到可写的本机文件夹，双击 xfy-desktop.exe。
2. 启动时自动检查 WebView2。缺少时在弹窗中点「是」即可联网下载并安装。也可以双击 Check-WebView2.cmd 单独检查。
3. $voiceHelp
4. 新版小肥鱼和豆包分别内置待机、聆听、说话、思考动画。要在桌面显示豆包，请在角色档案中为她开启「显示在桌面」。
   更多 dsh-pet 动画可在「一键安装 → 其他功能」通过 GitHub 或夸克下载，再导入到所选角色。
5. 备份时请保留应用目录下的 data 文件夹。Windows 凭据管理器里的 API Key 需在新电脑上重新填写。
6. 在「对话 → 双角色对话」选择两个角色、输入话题，即可让角色交替发言。点侧栏头像可以更换角色头像。
7. 需要反馈错误时，在「设置与日志 → 运行日志」预览并确认上传日志附件，再提供回执编号。
"@
    Push-Location -LiteralPath $bundle
    try {
        $probe = if ($isX86) { 'import sys; assert sys.maxsize == 2147483647; from services.mvp.app import create_app' }
                 else { 'from services.mvp.app import create_app; import onnxruntime; import av' }
        & (Join-Path $runtime 'python.exe') -B -c $probe
        if ($LASTEXITCODE) { throw 'The bundled interpreter could not load the backend.' }
    } finally { Pop-Location }

    $stagedZip = Join-Path $stage "$name.zip"
    Push-Location -LiteralPath $stage
    try {
        & $BuildPython -m zipfile -c $stagedZip $name
        if ($LASTEXITCODE) { throw 'Creating the portable Release ZIP failed.' }
    } finally { Pop-Location }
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
