# 小肥鱼桌面伙伴

在 Windows 桌面同时显示多个角色。每个角色设置自己的动画、人设、唤醒词和声音。支持语音唤醒、手动长对话、角色主动交流，以及在对话页切换聊天角色。小肥鱼在本机保存长期记忆，控制台可搜索、编辑、删除记忆，并在记忆星云查看来源和最近召回的内容。

## 首次运行

从 [GitHub Releases](https://github.com/Kylin93CN/xfy-desktop/releases) 下载便携 ZIP，完整解压后双击 `xfy-desktop.exe`。Windows 10/11 64 位使用 x64 包。Windows 10 32 位可使用从 0.1.1 起构建的 x86 包，支持桌宠、文字对话、记忆、Edge TTS 和 Windows 系统音色。FunASR 语音识别、Breeze TTS 2、GPT-SoVITS 和音色训练使用 x64 包。

0.1.1 起会在启动时自动检查 Microsoft Edge WebView2 Runtime。缺少时选择「是」，即可从微软下载并安装。也可以双击便携包内的 `Check-WebView2.cmd` 单独检查。需要手动安装时，可使用微软的 Evergreen 安装程序。 [微软 WebView2 下载页](https://developer.microsoft.com/microsoft-edge/webview2/)

1. 在「设置与日志」填写 DeepSeek API Key，启用对话和人设优化。密钥保存在 Windows 凭据管理器。
2. 打开「一键安装」检查运行环境和可选组件。x64 版需要语音唤醒时，在「语音服务」里找到 FunASR，先从夸克下载，再点「导入 ZIP」。应用会校验并自动解压，安装后可离线识别。也可从顶部「FunASR 未安装」直达。

关闭桌宠控制台即可退出。角色、动画、记忆和音色可一同备份 `data/`。

首次使用麦克风时，在小肥鱼窗口内选择「允许」或「暂不开启」。麦克风采样先经本地 Silero 人声检测，再送入 FunASR。叫名字就能说一轮，也可以把名字和问题一起说。只叫名字时，角色会等你 10 秒。右键选择「开始长对话」可持续交流，静默超时或手动结束后回到唤醒模式。

在「角色与桌面」右上角可以添加角色。写一段简短人设后，点「用 DeepSeek 优化人设」查看扩写结果。采用后可以继续修改，再保存角色。打开角色档案中的「空闲时主动开口」可为该角色设置 1–240 分钟的平均间隔。实际间隔上下浮动 20%，说话或对话期间会顺延。主动交流使用已配置的 DeepSeek 和该角色的语音设置。

## 常规动画

0.1.1 便携包内置 6 段 dsh-pet 动画。首次打开就有待机、聆听、思考、说话、开心和拖动动画。

想使用更多动作时，在「一键安装 → 其他功能」点击「下载更多」。下载后选择「导入完整动画 ZIP」和目标角色，原 ZIP 可直接导入。应用校验文件并补齐缺少的动画。也可下载上游原包。 [上游完整动画 ZIP](https://codeload.github.com/MerZlin/dsh-pet-indesktop/zip/34d810b1eadd98d00e7cb9b3b51428a45b5bf03e)

添加自定义动画时，请在「动画资源」选择或拖入视频。右上角「打开导入目录」用于查看程序保存的文件。单个动画可用「定位文件」找到它的实际位置，包括随包动画。

每个角色可以单独绑定待机、聆听、思考和说话等动画。从「添加待机动画」搜索选择片段，并给各片段设置播放权重。在「动画资源」可导入 WebM 或 MP4，选中后自动预览，可创建分类并为片段选择分类。打开右键菜单后，悬停「播放动画」、角色和类别，点击动画名即可在对应桌宠上播放一遍。已有 dsh-pet 动画包可运行 `python scripts/import-dsh-assets.py "已有动画包目录"` 导入，目录应包含 `videos/`。重启后小肥鱼会使用默认映射，并保留已有角色配置。

### dsh-pet 动画署名

本项目适配的「深深」角色动画源自 [dsh-pet](https://github.com/PC2005-cloud/dsh-pet)，导入兼容 [dsh-pet-indesktop 的固定版本](https://github.com/MerZlin/dsh-pet-indesktop/tree/34d810b1eadd98d00e7cb9b3b51428a45b5bf03e)。形象原型「溟月」由上善无形创作，DeepSeek 女仆鲸鱼娘由 ZipZipPipe 设计。该形象采用 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)，动画素材的发行和使用遵循[上游署名及非商业使用说明](apps/desktop/public/pet-assets/upstream-shenshen/ATTRIBUTION.md)。

## 离线语音包

角色默认使用在线 Edge TTS 晓伊，也可以在音色列表里更换。使用离线引擎时，在「一键安装 → 语音服务」对应行点击「导入 ZIP」。ZIP 可以留在浏览器的「下载」目录或任意本机文件夹。应用校验 ZIP 的 SHA-256，然后在 `data/tts/` 自动解压，原 ZIP 保留在原处。安装后可在同一页手动启停服务，试听或角色发言需要时也会自动启动。Breeze 和 GPT-SoVITS 共用本机语音运行资源，切换引擎时会关闭上一套。配套离线包的默认音色为可莉。

需要提前加载时，在「角色与桌面 → 角色声音」选择 Breeze 或本地 GPT-SoVITS，勾选「随桌宠自动启动本地语音服务」并保存。下次打开桌宠时会启动已安装的对应引擎。多个角色启用时优先主角色。

| 语音包 | 用途 |
| --- | --- |
| `Breeze-TTS-2-Windows-x64.zip` | Breeze 试听、合成和生成训练语料。需要支持 BF16 的 NVIDIA CUDA 显卡。 |
| `GPT-SoVITS-V2-Windows-x64-Training.zip` | GPT-SoVITS 试听、合成和本地 CUDA 训练。 |
| `GPT-SoVITS-V2-Windows-x64.zip` | 兼容早先的推理包，可用于试听和合成。 |

ZIP 体积约 9–13 GB。请给压缩包、解压和模型训练留出足够的磁盘空间。仓库含支持的包指纹，语音权重和运行环境由 ZIP 提供。Breeze 模型及其生成语料训练的音色适用其非商业许可，详细条款见随包说明。训练时使用有权使用的录音。

点「夸克下载」取得完整 ZIP。SHA-256 与发布记录不一致时，软件会提示并继续导入结构完整的包。完成后可在对应行手动启用。

首次安装 GPT-SoVITS 后，在其卡片点「选择角色音色」。试听区会列出随包的可莉和本机训练完成的音色。点「应用到当前角色」，角色后续对话就使用所选音色。

「一键安装 → 语音服务 → 恢复未安装状态」会把正式安装的语音包移动到 `data/voice-package-backups/`，下一次导入会重新解压到正式目录。自训练音色保留在 `data/tts/voices/`。「设置与日志 → 恢复默认配置」还会重置通用设置和角色声音。

### 更新和诊断

在「设置与日志 → 关于小肥鱼」可以检查更新。「运行日志 → 上传诊断日志」可预览并主动提交版本、语音服务状态和错误摘要。

### 一键训练

同时导入 Breeze 和训练版 GPT-SoVITS 后，打开「一键训练 GPT-SoVITS」。录制或上传一段 3–10 秒、无背景音的单人录音，填写对应逐字稿，点击「开始训练」。应用在本机合成训练素材，训练 GPT-SoVITS 的 `.ckpt` 和 `.pth`，并生成试听。训练完成后可试听并应用到当前角色，同一角色可随时切回随包音色。

迁移已有推理 ZIP 时，可用 `python tools/training_bundle.py --help` 查看如何在本机重建含训练组件的配套包。发布自建 ZIP 时需要在应用目录 `services/mvp/voice_catalog.json` 登记校验值和文件信息。

## 从源码构建

需要 Python 3.11 或更新版本、Node.js 22 或更新版本、Rust MSVC 工具链和 Visual Studio C++ 构建工具。运行 `setup.cmd` 准备并构建，再双击 `start.cmd`。

构建便携包前执行 `npm ci`，并使用 `scripts/import-dsh-assets.py` 导入上游动画。构建会校验随包动画的 SHA-256。默认构建 x64。构建 x86 时，需要 Visual Studio 的 MSVC x86 工具，并在 x64 开发机上运行 `rustup target add i686-pc-windows-msvc`。ZIP 和 SHA-256 输出到 `release/`。

```powershell
powershell -NoProfile -File scripts/build-release.ps1 -Architecture x64
powershell -NoProfile -File scripts/build-release.ps1 -Architecture x86
```

- `npm test` 验证前端逻辑。
- `npm run build` 进行 TypeScript 检查并构建界面。
- `cargo test --locked --manifest-path apps/desktop/src-tauri/Cargo.toml` 验证桌宠窗口及 Windows 操作。
- `python -m unittest discover -s tests` 验证本机 API 和 ZIP 路径校验。

项目源码采用 [MIT 许可](LICENSE)。运行数据、API 凭据、音色录音、模型权重和 ZIP 均保存在本机并排除在 Git 之外。
