# 下载文件与安装指南

本文中的「小肥鱼目录」是解压后包含 `xfy-desktop.exe` 的文件夹。下载的 ZIP 可以先放在浏览器的「下载」目录，或放在任意本机文件夹。桌宠便携 ZIP 需要完整解压。离线语音和完整动画 ZIP 直接交给软件导入，软件会自动解压并保留原 ZIP。

当前发行版仅支持 Windows 10 / 11 x64（Intel / AMD 64 位）。请在 Windows「设置 → 系统 → 关于 → 系统类型」查看系统和处理器架构。

## 文件名与获取方式

| 文件 | 用途 | 获取方式 |
| --- | --- | --- |
| `XiaoFeiYu-Desktop-<版本>-windows-x64.zip` | Windows 10/11 64 位桌宠便携包 | [GitHub Releases](https://github.com/Kylin93CN/xfy-desktop/releases) |
| `XiaoFeiYu-Desktop-<版本>-windows-x64.zip.sha256` | 同版本便携 ZIP 的 SHA-256 校验值 | GitHub Release 同页 |
| `Breeze-TTS-2-Windows-x64.zip` | 本地语音合成、试听和生成训练素材，约 12.9 GB。需要支持 BF16 的 NVIDIA CUDA 显卡。 | [夸克下载](https://pan.quark.cn/s/2cc91677f122) |
| `GPT-SoVITS-V2-Windows-x64-Training.zip` | 本地语音合成、试听和 CUDA 训练，约 9.1 GB。 | [夸克下载](https://pan.quark.cn/s/763015797054) |
| `GPT-SoVITS-V2-Windows-x64.zip` | 早期推理包，约 8.7 GB。手头已有此文件时可导入，用于合成和试听。 | 已有 ZIP |
| `FunASR-Windows-x64-CPU.zip` | 离线中文语音识别和关键词唤醒，约 1.24 GB。 | [夸克下载](https://pan.quark.cn/s/82b33eaba3c3) |
| `dsh-pet-indesktop-<提交号>.zip` | 可选的完整 dsh-pet 动画包，可导入到指定角色。 | [GitHub 下载](https://codeload.github.com/MerZlin/dsh-pet-indesktop/zip/34d810b1eadd98d00e7cb9b3b51428a45b5bf03e) · [夸克下载](https://pan.quark.cn/s/6fe39d7dd951) |

在「设置与日志」填入 DeepSeek API Key 后即可文字对话。默认配音使用需要联网的 Edge TTS。需要麦克风唤醒时导入 FunASR，需要本地合成时选一个 TTS 包即可。一键训练音色需要 Breeze 和带 `-Training` 的 GPT-SoVITS 包。

## 安装与验收

1. 从 GitHub 下载同一版本的便携 ZIP 和 `.sha256`，核对 ZIP 后完整解压到可写的本机目录，再双击 `xfy-desktop.exe`。如提示缺少 WebView2，按启动提示安装，也可运行便携包里的 `Check-WebView2.cmd` 后重新打开桌宠。
2. 打开「一键安装 → 语音服务」，先看离线语音卡片的本机检测结果。Breeze 需要支持 BF16 的 NVIDIA 显卡，建议至少 12 GB 显存。GPT-SoVITS 可用 CPU 合成，训练需 NVIDIA 显卡和 Breeze。只需要语音回复时，可以直接用在线 Edge TTS。下载离线包后，在对应行点「导入 ZIP」并等到进度显示「已完成」。ZIP 和小肥鱼在同一分区时，需同时预留 ZIP 与解压空间。
3. 语音包的 SHA-256 由软件自动核对，支持的原包校验值也可在[包校验清单](../services/mvp/voice_catalog.json)查看。出现「SHA-256 不匹配」时，应用会提示并继续导入结构完整的包。核对来源后，可在对应服务那一行启用已导入的包。若提示缺文件或 ZIP 无法读取，请重新下载完整 ZIP 后重试。
4. 验证 TTS 时，在「语音与模型」的试听区选择刚导入的引擎，点「试听音色」并确认能听到语音。需要角色日常使用该音色时，在「角色与桌面 → 角色声音」选择引擎并保存。GPT-SoVITS 也可从「选择角色音色」进入试听，再点「应用到当前角色」。
5. 验证 FunASR 时，确认其状态显示「已安装」，开启麦克风，叫角色名并说一句话，在「设置与日志 → 最近识别」查看转写结果。
6. 导入完整动画时，打开「一键安装 → 其他功能 → 导入完整动画 ZIP」，选择目标角色和原 ZIP，完成后在该角色的「动画资源」里预览。单个 WebM 或 MP4 可以直接在「动画资源」拖入或选择文件。

## 双击便携版没有窗口

v0.1.3 起，程序能捕捉的启动错误会弹出失败原因。点击「上报错误」只发送客户端版本和错误编号，看到回执后点「复制回执」即可反馈。关闭弹窗会结束这次启动。

如果 Windows 在程序启动前将它拦截，可能只留下系统事件。先确认 ZIP 已完整解压到可写目录。从解压后的目录运行桌宠，记下尝试启动的时间。可在同一目录打开 PowerShell，运行下面的命令并记录结果。

```powershell
try {
    $pet = Start-Process -FilePath (Join-Path (Get-Location) 'xfy-desktop.exe') -PassThru -ErrorAction Stop
    if ($pet.WaitForExit(20000)) {
        '退出码 0x{0:X8}' -f $pet.ExitCode
    } else {
        '进程 20 秒后仍在运行，请确认是否出现窗口。'
    }
} catch {
    $_.Exception.Message
}
```

- 若出现启动错误弹窗，记录错误阶段和原因。弹窗会标出本机日志位置，通常是 `%LOCALAPPDATA%\XiaoFeiYu Desktop\startup-error.log`。
- 若生成了程序目录下的 `.runtime/backend.log`，查看失败时间附近最后几行，优先提供异常类型和错误码。
- 若仍无弹窗或应用日志，可打开「事件查看器 → Windows 日志 → 应用程序」，按启动时间找与 `xfy-desktop.exe` 有关的应用错误。记录故障模块和异常代码。若怀疑被拦截，也可查看「Windows 安全中心 → 病毒和威胁防护 → 保护历史记录」。 [Microsoft 应用崩溃排查](https://learn.microsoft.com/zh-cn/troubleshoot/windows-server/performance/troubleshoot-application-service-crashing-behavior)

反馈时附上客户端版本、Windows 的系统类型和上述错误信息。若日志含用户名、本地目录或其他敏感内容，发送前先遮盖。

## GitHub 备用下载与校验

GitHub Releases 下载慢时，复制 Assets 下便携 ZIP 的直链，在完整地址前加上 `https://gh-proxy.org/` 或 `https://ghfast.top/`。也可以打开 GH-Proxy 网页，粘贴同一条直链并选择下载节点。后续版本使用该版本自己的文件直链。 [GH-Proxy 使用说明](https://gh-proxy.com/en/docs/github-accelerator/)

v0.1.3 Windows x64 便携 ZIP。 [GH-Proxy 下载](https://gh-proxy.org/https://github.com/Kylin93CN/xfy-desktop/releases/download/v0.1.3/XiaoFeiYu-Desktop-0.1.3-windows-x64.zip) · [GHFast 下载](https://ghfast.top/https://github.com/Kylin93CN/xfy-desktop/releases/download/v0.1.3/XiaoFeiYu-Desktop-0.1.3-windows-x64.zip)

这些线路由第三方提供。使用备用线路时，从 GitHub Release 正文或 GitHub 官方提供的同版本 `.sha256` 文件获取预期校验值。用 PowerShell 计算下载文件的 SHA-256，两者一致后再解压启动。如果校验失败，删除这份 ZIP 并重新下载。

```powershell
Get-FileHash -Algorithm SHA256 -LiteralPath 'D:\Downloads\XiaoFeiYu-Desktop-0.1.3-windows-x64.zip'
```

## 安装后文件位置

以下位置均相对于小肥鱼目录。`<校验值前16位>` 由应用根据原 ZIP 的 SHA-256 自动生成。

| 内容 | 位置 |
| --- | --- |
| Breeze TTS 2 | `data/tts/bundles/breeze/<校验值前16位>/` |
| GPT-SoVITS V2 | `data/tts/bundles/sovits/<校验值前16位>/` |
| FunASR | `data/asr/bundles/funasr/<校验值前16位>/` |
| 自训练音色 | `data/tts/voices/` |
| 导入的动画 | `data/animations/`，可从「动画资源 → 打开导入目录」查看 |
| 随包动画 | `resources/default-roles/videos/builtin/`，可在动画列表用「定位文件」查看 |

安装目录由应用管理。添加资源、重新导入或切换语音包时请使用上面的应用入口。升级已有便携版时，先退出旧版并备份 `data/`，再把数据复制到新版的小肥鱼目录。

## 源码安装与国内镜像

准备 Windows x64、Python 3.11 或以上、Node.js 22 或以上、Rust MSVC 工具链和 Visual Studio C++ 构建工具。C++ 构建工具需要包含 MSVC 和 Windows SDK。源码 ZIP 请完整解压到可写目录，或直接使用已有的源码仓库。

在包含 `setup.cmd` 的源码目录打开 PowerShell，先运行安装。脚本会在当前目录创建或复用 `.venv`。看到 `Setup complete` 且退出码为 0 后，再启动桌宠。

```powershell
.\setup.cmd
if ($LASTEXITCODE -eq 0) { .\start.cmd }
```

| 命令 | 下载源 |
| --- | --- |
| `.\setup.cmd` | 自动检测。pip、npm、Cargo、rustup 各自探测默认下载入口，失败后尝试对应的国内镜像。 |
| `.\setup.cmd --china` | 为本次安装指定清华 PyPI、npmmirror、RsProxy（Cargo）和清华 Rustup 镜像。也可以双击 `setup-cn.cmd`。 |
| `.\setup.cmd --official` | 跳过探测，沿用工具的默认源或已有配置。公司内网源也可用这个入口。 |

自动检测只测下载入口的连通性。有显式指定源或离线配置的环境变量时，沿用对应工具的配置。两个入口都未通过探测时，仍会让该工具尝试已有配置和缓存。镜像配置仅作用于这次安装，npm 和 Cargo 继续使用仓库里的锁文件。 [清华 PyPI 镜像](https://mirrors.tuna.tsinghua.edu.cn/help/pypi/) · [npmmirror](https://npmmirror.com/) · [RsProxy](https://rsproxy.cn/) · [清华 Rustup 镜像](https://mirrors.tuna.tsinghua.edu.cn/help/rustup/)

遇到下载错误，先看终端前面的选源结果，再按出错的工具用手动选源命令重试。看到找不到 `link.exe` 或 Windows SDK 的提示时，先补装 Visual Studio 的 C++ 构建组件。FunASR、Breeze TTS 2 和 GPT-SoVITS 需要单独下载原始 ZIP，再到应用里导入。

### 创建和删除本地测试副本

另开一个 PowerShell，在要测试的 Git 仓库根目录执行下面的命令。Git 会把当前提交检出到同级的新目录。测试实例使用自己的 `.venv`、`data/` 和 WebView2 配置，可用独立端口与正式桌宠同时运行。

```powershell
$repo = (Get-Location).Path
$test = Join-Path (Split-Path -Parent $repo) ('xfy-desktop-test-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
git worktree add --detach $test HEAD
if ($LASTEXITCODE -ne 0) { throw '创建测试副本失败' }

Set-Location -LiteralPath $test
Remove-Item Env:PET_PYTHON, Env:CARGO_TARGET_DIR -ErrorAction SilentlyContinue
$env:PORT = '17432'
$env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $test '.runtime/webview-test'
.\setup.cmd
if ($LASTEXITCODE -eq 0) { .\start.cmd }
```

需要验证从零下载依赖时，在运行 `setup.cmd` 前，把 `PIP_CACHE_DIR`、`npm_config_cache` 和 `CARGO_HOME` 分别设为测试目录下的新子目录。测试仍使用本机已有的 Python、Node.js、MSVC 工具链和 WebView2 Runtime。

测试完先退出测试桌宠和该副本启动的语音服务。在同一个 PowerShell 中执行以下命令，删除测试目录及其中的测试数据、依赖和日志，然后关闭该 PowerShell 窗口。

```powershell
Set-Location -LiteralPath $repo
git worktree remove --force $test
```

## 用 Agent 协助安装

把本页、你已有的本机文件路径和想安装的组件发给能操作 Windows 的 Agent。日常使用走便携包。需要修改或调试代码时，从源码安装。按对应场景复制下面的指令即可。

**从便携包安装**

> 请按这份指南安装小肥鱼便携版。我的便携 ZIP 在 `D:\Downloads\XiaoFeiYu-Desktop-<版本>-windows-x64.zip`，我还需要 FunASR 和 GPT-SoVITS。核对同版本 SHA-256 后完整解压并启动，优先使用我已经下载的组件 ZIP。通过「一键安装 → 语音服务」逐个导入，等每项完成再验收。已有安装时请保留 `data/`。需要我登录网盘或授权麦克风时，告诉我具体卡在哪一步。

**从源码安装**

> 源码在 `D:\workspace\xfy-desktop`。请复用这个目录，检查 Windows x64、Python、Node.js、Rust MSVC、C++ 构建工具和 WebView2。在源码根目录先运行 `.\setup.cmd` 自动选源。等脚本返回退出码 0 后运行 `.\start.cmd`，打开控制台确认显示「本机已连接」。如果安装失败，请记录出错阶段、对应源、退出码和第一条具体错误。已有 `data/` 请保留。可选组件用我提供的原 ZIP 导入。

Agent 验收时应区分软件已经启动、组件已经导入和功能已验证。请求安装 FunASR 时，用「最近识别」核对一次实际转写。请求安装本地 TTS 时，用「试听音色」核对实际音频。用户需要接手登录或授权时，说明所缺的文件或界面步骤。
