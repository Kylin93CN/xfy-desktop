# 小肥鱼桌面伙伴

在 Windows 桌面同时显示多个角色。每个角色设置自己的动画、人设、唤醒词和声音。支持语音唤醒、手动长对话、角色主动交流，以及在对话页切换聊天角色。小肥鱼在本机保存长期记忆，控制台可搜索、编辑、删除记忆，并在记忆星云查看来源和最近召回的内容。

## 首次运行

当前发行版仅支持 Windows 10 / 11 x64（Intel / AMD 64 位）。从 GitHub Releases 下载文件名包含 `windows-x64` 的便携 ZIP 和同名 `.sha256`，核对后完整解压并双击 `xfy-desktop.exe`。直连缓慢时可按指南使用 GH-Proxy。 [GitHub Releases](https://github.com/Kylin93CN/xfy-desktop/releases) · [备用下载与校验](docs/INSTALL.md#github-备用下载与校验)

语音包、动画包和校验文件的名称、下载地址及安装位置见[下载文件与安装指南](docs/INSTALL.md)。使用 AI 安装时，把[Agent 安装说明](docs/INSTALL.md#用-agent-协助安装)和已经下载的文件路径发给它即可，便携包和源码各有一段可直接复制的指令。

0.1.1 起会在启动时自动检查 Microsoft Edge WebView2 Runtime。缺少时选择「是」，即可从微软下载并安装。也可以双击便携包内的 `Check-WebView2.cmd` 单独检查。需要手动安装时，可使用微软的 Evergreen 安装程序。 [微软 WebView2 下载页](https://developer.microsoft.com/microsoft-edge/webview2/)

1. 在「设置与日志」填写 DeepSeek API Key，启用对话和人设优化。密钥保存在 Windows 凭据管理器。
2. 打开「一键安装」检查运行环境和可选组件。需要语音唤醒时，在「语音服务」里下载并导入 FunASR ZIP。也可从顶部「FunASR 未安装」直达。

关闭桌宠控制台即可退出。角色、动画、记忆和音色可一同备份 `data/`。

首次使用麦克风时，在小肥鱼窗口内选择「允许」或「暂不开启」。麦克风采样先经本地 Silero 人声检测，再送入 FunASR。只叫「小肥鱼」时，她会先说「小鱼在呢」并进入长对话，后续可直接说话。第一次开口就说「小肥鱼，你在干什么」时，她只回答这句。也可以从右键菜单开启长对话，静默超时或手动结束后回到唤醒模式。

在「角色与桌面」右上角可以添加角色。写一段简短人设后，点「用 DeepSeek 优化人设」查看扩写结果。采用后可以继续修改，再保存角色。打开角色档案中的「空闲时主动开口」可为该角色设置 1–240 分钟的平均间隔。实际间隔上下浮动 20%，说话或对话期间会顺延。主动交流使用已配置的 DeepSeek 和该角色的语音设置。

在角色档案点「更换头像」可导入 PNG、JPG 或 WebP，也可以恢复默认头像。拖动「动画比例」能预览桌面角色的大小，点「保存当前角色」后保留比例。

在「对话 → 双角色对话」选择两位角色，输入话题和轮数。每轮两位角色各发言一次，可随时停止。侧栏也可以点角色头像直接更换。

## 常规动画

便携包内置新版小肥鱼和豆包，两位角色各有待机、聆听、说话和思考动画。豆包可直接在角色列表选择，需要在桌面展示时，在角色档案中开启「显示在桌面」。

想使用更多动作时，在「一键安装 → 其他功能」选择 GitHub 或夸克下载。下载后选择「导入完整动画 ZIP」和目标角色，原 ZIP 可直接导入。应用校验文件并补齐缺少的动画。 [GitHub 下载](https://codeload.github.com/MerZlin/dsh-pet-indesktop/zip/34d810b1eadd98d00e7cb9b3b51428a45b5bf03e) · [夸克下载](https://pan.quark.cn/s/6fe39d7dd951)

添加自定义动画时，请在「动画资源」选择或拖入视频。右上角「打开导入目录」用于查看程序保存的文件。单个动画可用「定位文件」找到它的实际位置，包括随包动画。

每个角色可以单独绑定待机、聆听、思考和说话等动画。从「添加待机动画」搜索选择片段，并给各片段设置播放权重。在「动画资源」可导入 WebM 或 MP4，选中后自动预览，可创建分类并为片段选择分类。打开右键菜单后，悬停「播放动画」、角色和类别，点击动画名即可在对应桌宠上播放一遍。已有 dsh-pet 动画包可运行 `python scripts/import-dsh-assets.py "已有动画包目录"` 导入，目录应包含 `videos/`。重启后小肥鱼会使用默认映射，并保留已有角色配置。

### dsh-pet 动画署名

本项目适配的「深深」角色动画源自 [dsh-pet](https://github.com/PC2005-cloud/dsh-pet)，导入兼容 [dsh-pet-indesktop 的固定版本](https://github.com/MerZlin/dsh-pet-indesktop/tree/34d810b1eadd98d00e7cb9b3b51428a45b5bf03e)。形象原型「溟月」由上善无形创作，DeepSeek 女仆鲸鱼娘由 ZipZipPipe 设计。该形象采用 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)，动画素材的发行和使用遵循[上游署名及非商业使用说明](apps/desktop/public/pet-assets/upstream-shenshen/ATTRIBUTION.md)。

## 离线语音包

角色默认使用在线 Edge TTS 晓伊，也可以在音色列表里更换。使用离线引擎时，在「一键安装 → 语音服务」对应行导入原始 ZIP。安装后可在同一页手动启停服务，试听或角色发言需要时也会自动启动。Breeze 和 GPT-SoVITS 共用本机语音运行资源，切换引擎时会关闭上一套。配套离线包的默认音色为可莉。

需要提前加载时，在「角色与桌面 → 角色声音」选择 Breeze 或本地 GPT-SoVITS，勾选「随桌宠自动启动本地语音服务」并保存。下次打开桌宠时会启动已安装的对应引擎。多个角色启用时优先主角色。

Breeze 模型及其生成语料训练的音色适用其非商业许可，详细条款见随包说明。训练时使用有权使用的录音。

首次安装 GPT-SoVITS 后，在其卡片点「选择角色音色」。试听区会列出随包的可莉和本机训练完成的音色。点「应用到当前角色」，角色后续对话就使用所选音色。

「一键安装 → 语音服务 → 恢复未安装状态」会把正式安装的语音包移动到 `data/voice-package-backups/`，下一次导入会重新解压到正式目录。自训练音色保留在 `data/tts/voices/`。「设置与日志 → 恢复默认配置」还会重置通用设置和角色声音。

### 更新和诊断

在「设置与日志 → 关于小肥鱼」可以检查更新。麦克风、FunASR 及语音包遇到错误时，界面会说明失败原因和处理办法。「运行日志 → 上传诊断日志」会建议附上相关日志，也可手动添加或取消勾选。确认后，所选日志按预览内容原样上传，每次最多 4 份，每份不超过 1 MB。反馈时请提供回执编号。

### 一键训练

同时导入 Breeze 和训练版 GPT-SoVITS 后，打开「一键训练 GPT-SoVITS」。录制或上传一段 3–10 秒、无背景音的单人录音，填写对应逐字稿，点击「开始训练」。应用在本机合成训练素材，训练 GPT-SoVITS 的 `.ckpt` 和 `.pth`，并生成试听。训练完成后可试听并应用到当前角色，同一角色可随时切回随包音色。

迁移已有推理 ZIP 时，可用 `python tools/training_bundle.py --help` 查看如何在本机重建含训练组件的配套包。发布自建 ZIP 时需要在应用目录 `services/mvp/voice_catalog.json` 登记校验值和文件信息。

## 从源码构建

需要 Python 3.11 或更新版本、Node.js 22 或更新版本、Rust MSVC 工具链和 Visual Studio C++ 构建工具。双击 `setup.cmd`，或在 PowerShell 运行 `.\setup.cmd`。脚本会分别检测 pip、npm 和 Rust 下载入口，默认源访问失败时尝试国内镜像。终端显示 `Setup complete` 后运行 `.\start.cmd`。手动指定国内镜像、沿用自定义源和排错的方法见[源码安装与国内镜像](docs/INSTALL.md#源码安装与国内镜像)。

构建便携包前执行 `npm ci`。构建会校验内置角色动画的 SHA-256。ZIP 和 SHA-256 输出到 `release/`。

```powershell
powershell -NoProfile -File scripts/build-release.ps1 -Architecture x64
```

- `npm test` 验证前端逻辑。
- `npm run build` 进行 TypeScript 检查并构建界面。
- `cargo test --locked --manifest-path apps/desktop/src-tauri/Cargo.toml` 验证桌宠窗口及 Windows 操作。
- `python -m unittest discover -s tests` 验证本机 API 和 ZIP 路径校验。

项目源码采用 [MIT 许可](LICENSE)。运行数据、API 凭据、音色录音、模型权重和 ZIP 均保存在本机并排除在 Git 之外。
