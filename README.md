# 小肥鱼桌面伙伴

在 Windows 桌面同时显示多个角色。每个角色设置自己的动画、人设、唤醒词和声音。支持语音唤醒、手动长对话、角色主动交流，以及在对话页切换聊天角色。小肥鱼在本机保存长期记忆，控制台可搜索、编辑、删除记忆，并在记忆星云查看来源和最近召回的内容。

## 首次运行

需要 Windows 10/11 x64、WebView2 Runtime、Python 3.11、Node.js 22 或更新版本，以及 Rust MSVC 工具链和 Visual Studio C++ 构建工具。

1. 在项目根目录运行 `setup.cmd` 安装桌面依赖并构建。
2. 双击 `start.cmd`。本机控制台默认使用 `http://127.0.0.1:17431/`。
3. 在「设置与日志」保存 DeepSeek API Key，启用对话和人设优化，并查看 API 余额。密钥保存在 Windows 凭据管理器，也可由外部设置 `DEEPSEEK_API_KEY`。
4. 需要语音唤醒时，点击顶部「FunASR 未安装」，进入 FunASR 卡片。点击「夸克下载」，然后点击同一张卡片的「导入 ZIP」，选择保存好的 `FunASR-Windows-x64-CPU.zip`。约 1.24 GB 的 ZIP 包含 Windows x64 Python 运行环境与 SeACo-Paraformer 权重。应用校验后自动解压到 `data/asr`，随后可以离线识别。开发时也可用 `powershell -NoProfile -File scripts/setup-local-asr.ps1` 在项目内准备 FunASR。

从源码构建 Windows x64 便携 Release 时，执行 `npm ci`，再运行 `powershell -NoProfile -File scripts/build-release.ps1`。ZIP 和 SHA-256 输出到 `release/`。完整解压后双击 `xfy-desktop.exe`，包内包含桌宠后端的 Python 运行时，WebView2 由系统提供，FunASR 和离线 TTS 仍按需导入。

首次使用麦克风时，在小肥鱼窗口内选择「允许」或「暂不开启」。麦克风采样先经本地 Silero 人声检测，再送入 FunASR。叫名字就能说一轮，也可以把名字和问题一起说。只叫名字时，角色会等你 10 秒。右键选择「开始长对话」可持续交流，静默超时或手动结束后回到唤醒模式。

在「角色与桌面」右上角可以添加角色。写一段简短人设后，点「用 DeepSeek 优化人设」查看扩写结果。采用后可以继续修改，再保存角色。打开角色档案中的「空闲时主动开口」可为该角色设置交流间隔，范围为 1–240 分钟。主动交流使用已配置的 DeepSeek 和该角色的语音设置。

关闭桌宠控制台即可退出，也可以执行 `service-stop.cmd`。使用已有 Python 运行环境时，可在启动前设置 `PET_PYTHON` 为解释器绝对路径。可选的 `PORT` 环境变量用于更改本机端口。健康检查为 `/health`，`service` 字段为 `xfy-desktop`。`service-start.cmd` 直接运行已构建的桌宠。后端日志位于 `.runtime/backend.log`，角色、动画、记忆和音色建议一同备份 `data/`。

## 常规动画

每个角色可以单独绑定待机、聆听、思考和说话等动画。从「添加待机动画」搜索选择片段，并给各片段设置播放权重。在「动画资源」可导入 WebM 或 MP4，选中后自动预览，可创建分类并为片段选择分类。打开右键菜单后，悬停「播放动画」、角色和类别，点击动画名即可在对应桌宠上播放一遍。已有 dsh-pet 动画包可运行 `python scripts/import-dsh-assets.py "已有动画包目录"` 导入，目录应包含 `videos/`。也可指向[固定版本的 dsh-pet-indesktop 源码](https://github.com/MerZlin/dsh-pet-indesktop/tree/34d810b1eadd98d00e7cb9b3b51428a45b5bf03e)。重启后小肥鱼会使用默认映射，并保留已有角色配置。素材在 `data/dsh-pet/`，按上游署名和个人非商业使用说明管理。见[素材署名](apps/desktop/public/pet-assets/upstream-shenshen/ATTRIBUTION.md)。

## 离线语音包

角色默认使用在线 Edge TTS 晓伊，也可以在音色列表里更换。要使用离线引擎，在「语音与模型」对应卡片点击「导入 ZIP」。ZIP 可以留在浏览器的「下载」目录或任意本机文件夹。应用校验 ZIP 的 SHA-256，然后在 `data/tts/` 自动解压，原 ZIP 保留在原处。安装后可手动启动、关闭并查看当前状态，试听或角色发言需要时也会自动启动。Breeze 和 GPT-SoVITS 共用本机语音运行资源，切换引擎时会关闭上一套。配套离线包的默认音色为可莉。

| 语音包 | 用途 |
| --- | --- |
| `Breeze-TTS-2-Windows-x64.zip` | Breeze 试听、合成和生成训练语料。需要支持 BF16 的 NVIDIA CUDA 显卡。 |
| `GPT-SoVITS-V2-Windows-x64-Training.zip` | GPT-SoVITS 试听、合成和本地 CUDA 训练。 |
| `GPT-SoVITS-V2-Windows-x64.zip` | 兼容早先的推理包，可用于试听和合成。 |

ZIP 体积约 9–13 GB。请给压缩包、解压和模型训练留出足够的磁盘空间。仓库含支持的包指纹，语音权重和运行环境由 ZIP 提供。Breeze 模型及其生成语料训练的音色适用其非商业许可，详细条款见随包说明。训练时使用有权使用的录音。

在「语音与模型」点击「夸克下载」，下载完整 ZIP 后点「导入 ZIP」。SHA-256 与发布记录不一致时，软件会提示并继续导入结构完整的包。完成后可在引擎卡片手动启用。

首次安装 GPT-SoVITS 后，在其卡片点「选择角色音色」。试听区会列出随包的可莉和本机训练完成的音色。点「应用到当前角色」，角色后续对话就使用所选音色。

「语音与模型 → 恢复未安装状态」会把正式安装的语音包移动到 `data/voice-package-backups/`，下一次导入会重新解压到正式目录。自训练音色保留在 `data/tts/voices/`。「设置与日志 → 恢复默认配置」还会重置通用设置和角色声音。

### 更新和诊断

「设置与日志 → 关于小肥鱼」可以检查更新。

「运行日志 → 上传诊断日志」可预览并主动提交版本、语音服务状态和错误摘要。

### 一键训练

同时导入 Breeze 和训练版 GPT-SoVITS 后，打开「一键训练 GPT-SoVITS」。录制或上传一段 3–10 秒、无背景音的单人录音，填写对应逐字稿，点击「开始训练」。应用在本机合成训练素材，训练 GPT-SoVITS 的 `.ckpt` 和 `.pth`，并生成试听。训练完成后可试听并应用到当前角色，同一角色可随时切回随包音色。

迁移已有推理 ZIP 时，可用 `python tools/training_bundle.py --help` 查看如何在本机重建含训练组件的配套包。发布自建 ZIP 时需要在应用目录 `services/mvp/voice_catalog.json` 登记校验值和文件信息。

## 开发检查

- `npm test` 验证前端逻辑。
- `npm run build` 进行 TypeScript 检查并构建界面。
- `cargo test --locked --manifest-path apps/desktop/src-tauri/Cargo.toml` 验证桌宠窗口及 Windows 操作。
- `python -m unittest discover -s tests` 验证本机 API 和 ZIP 路径校验。

项目源码采用 [MIT 许可](LICENSE)。运行数据、API 凭据、音色录音、模型权重和 ZIP 均保存在本机并排除在 Git 之外。
