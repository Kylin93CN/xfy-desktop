# 下载文件与安装指南

本文中的「小肥鱼目录」是解压后包含 `xfy-desktop.exe` 的文件夹。下载的 ZIP 可以先放在浏览器的「下载」目录，或放在任意本机文件夹。桌宠便携 ZIP 需要完整解压。离线语音和完整动画 ZIP 直接交给软件导入，软件会自动解压并保留原 ZIP。

## 文件名与获取方式

| 文件 | 用途 | 获取方式 |
| --- | --- | --- |
| `XiaoFeiYu-Desktop-<版本>-windows-x64.zip` | Windows 10/11 64 位桌宠便携包 | [GitHub Releases](https://github.com/Kylin93CN/xfy-desktop/releases) |
| `XiaoFeiYu-Desktop-<版本>-windows-x64.zip.sha256` | 同版本便携 ZIP 的 SHA-256 校验值 | GitHub Release 同页 |
| `Breeze-TTS-2-Windows-x64.zip` | 本地语音合成、试听和生成训练素材，约 12.9 GB。需要支持 BF16 的 NVIDIA CUDA 显卡。 | [夸克下载](https://pan.quark.cn/s/2cc91677f122) |
| `GPT-SoVITS-V2-Windows-x64-Training.zip` | 本地语音合成、试听和 CUDA 训练，约 9.1 GB。 | [夸克下载](https://pan.quark.cn/s/763015797054) |
| `GPT-SoVITS-V2-Windows-x64.zip` | 早期推理包，约 8.7 GB。手头已有此文件时可导入，用于合成和试听。 | 已有 ZIP |
| `FunASR-Windows-x64-CPU.zip` | 离线中文语音识别和关键词唤醒，约 1.24 GB。 | [夸克下载](https://pan.quark.cn/s/82b33eaba3c3) |
| `dsh-pet-indesktop-<提交号>.zip` | 可选的完整 dsh-pet 动画包，分配给指定角色。便携包已含 6 段常规动画。 | [上游完整动画 ZIP](https://codeload.github.com/MerZlin/dsh-pet-indesktop/zip/34d810b1eadd98d00e7cb9b3b51428a45b5bf03e) |

在「设置与日志」填入 DeepSeek API Key 后即可文字对话。默认配音使用需要联网的 Edge TTS。需要麦克风唤醒时导入 FunASR，需要本地合成时选一个 TTS 包即可。一键训练音色需要 Breeze 和带 `-Training` 的 GPT-SoVITS 包。

## 安装与验收

1. 从 GitHub 下载同一版本的便携 ZIP 和 `.sha256`，核对 ZIP 后完整解压到可写的本机目录，再双击 `xfy-desktop.exe`。如提示缺少 WebView2，按启动提示安装，也可运行便携包里的 `Check-WebView2.cmd` 后重新打开桌宠。
2. 从夸克下载所需语音包的完整 ZIP。保存位置可任选，导入前给小肥鱼目录所在磁盘留出解压空间。打开「一键安装 → 语音服务」，在对应服务那一行点「导入 ZIP」，选中原 ZIP，等到进度显示「已完成」。
3. 语音包的 SHA-256 由软件自动核对，支持的原包校验值也可在[包校验清单](../services/mvp/voice_catalog.json)查看。出现「SHA-256 不匹配」时，应用会提示并继续导入结构完整的包。核对来源后，可在对应服务那一行启用已导入的包。若提示缺文件或 ZIP 无法读取，请重新下载完整 ZIP 后重试。
4. 验证 TTS 时，在「语音与模型」的试听区选择刚导入的引擎，点「试听音色」并确认能听到语音。需要角色日常使用该音色时，在「角色与桌面 → 角色声音」选择引擎并保存。GPT-SoVITS 也可从「选择角色音色」进入试听，再点「应用到当前角色」。
5. 验证 FunASR 时，确认其状态显示「已安装」，开启麦克风，叫角色名并说一句话，在「设置与日志 → 最近识别」查看转写结果。
6. 导入完整动画时，打开「一键安装 → 其他功能 → 导入完整动画 ZIP」，选择目标角色和原 ZIP，完成后在该角色的「动画资源」里预览。单个 WebM 或 MP4 可以直接在「动画资源」拖入或选择文件。

便携包哈希可用 PowerShell 核对。将路径换成下载的实际文件，对照 `.sha256` 文件中的首列。

```powershell
Get-FileHash -Algorithm SHA256 -LiteralPath 'D:\Downloads\XiaoFeiYu-Desktop-0.1.1-windows-x64.zip'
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
| 随包动画 | `resources/dsh-pet/videos/`，可在动画列表用「定位文件」查看 |

安装目录由应用管理。添加资源、重新导入或切换语音包时请使用上面的应用入口。升级已有便携版时，先退出旧版并备份 `data/`，再把数据复制到新版的小肥鱼目录。

## 源码安装与国内镜像

准备 Windows x64、Python 3.11 或以上、Node.js 22 或以上、Rust MSVC 工具链和 Visual Studio C++ 构建工具。源码 ZIP 请完整解压到可写目录。

国内网络可双击 `setup-cn.cmd`，也可在源码目录用 PowerShell 运行 `.\setup.cmd --china`。脚本依次安装 Python 依赖、安装 npm 依赖、构建界面和编译桌面程序，完成后双击 `start.cmd`。镜像只用于本次构建，继续使用同一份 npm 和 Cargo 锁文件。 [清华 PyPI 镜像](https://mirrors.tuna.tsinghua.edu.cn/help/pypi/) · [npmmirror](https://npmmirror.com/) · [RsProxy](https://rsproxy.cn/)

下载失败时，根据终端停在哪一步排查对应镜像。镜像同步或网络临时异常时，可稍后重试，或在能访问默认源的环境运行 `setup.cmd`。FunASR 和本地 TTS 仍从上文的夸克网盘下载 ZIP，再通过软件导入。无法安装编译工具时，可直接使用 Windows 便携包。

## 用 Agent 协助安装

把本页和已经下载的文件路径发给能操作 Windows 桌面的 Agent，并告诉它所需功能。若夸克要求登录或确认下载，在浏览器里完成后把 ZIP 的本机路径交给 Agent。可直接复制下面这段话并替换路径和组件名。

> 请按这份安装指南在 Windows 上运行小肥鱼。便携 ZIP 在 `D:\Downloads\XiaoFeiYu-Desktop-0.1.1-windows-x64.zip`，我需要安装 FunASR 和 GPT-SoVITS。先核对同版本校验文件、完整解压桌宠并运行 `xfy-desktop.exe`。找到所选组件的完整 ZIP 后，从应用的「一键安装 → 语音服务」逐个导入，等每项显示「已完成」再进行下一项。完成后试听一条语音、测试一次麦克风识别，并告诉我成功的项目或界面上的错误。已有安装时请保留 `data/`。遇到需要我登录网盘的步骤，告诉我所缺的本机 ZIP 文件名。
