<p align="center">
  <img src="docs/brand/logo.svg" width="108" height="108" alt="远山听书：山间日出与湖面声波">
</p>

<h1 align="center">远山听书</h1>

<p align="center">
  <strong>把自己的文档、书页和网页，变成可以边读边听的书。</strong><br>
  浏览器里的个人书架，支持原文跟读和 AI 有声书制作。
</p>

<p align="center">
  <a href="https://xue-ding-e-a.github.io/how-agentic-audio/"><strong>打开远山听书 ↗</strong></a> ·
  <a href="#用自己的书开始">导入新书</a> ·
  <a href="#按章生成有声书">制作有声书</a> ·
  <a href="#数据与隐私">数据与隐私</a> ·
  <a href="#快速开始">本地运行</a>
</p>

远山听书最初是为 Datawhale《How-Agentic》做的在线有声读本。现在，**你可以把自己的 PDF、Word 文档、书页照片和网页文章放进同一个书架**。在家读几页，出门时双击刚读到的那句话，接着听。

**无需注册。** 用设备语音听原文不需要密钥；接入自己的语音 API，还能按章生成并下载 MP3。手边没有文件？第一次打开网页，直接按 ▶ 就能试听[内置的《How-Agentic》](#内置有声读本)。

<p align="center">
  <a href="https://xue-ding-e-a.github.io/how-agentic-audio/"><img src="docs/screenshots/personal-library.jpg" width="900" alt="远山听书：从个人书架打开示例书稿《山行手记》，跟随高亮听原文，按章生成 MP3"></a>
</p>

## 用自己的书开始

[打开网页版](https://xue-ding-e-a.github.io/how-agentic-audio/)，点左上角 **⇄ → 导入新书**，选一种来源。文件和图片在浏览器里处理，点「提取图书」不会调用外部 AI 接口。

| 你手边有 | 怎么导入 |
| --- | --- |
| 一份讲义或书稿 | 选「文件」，打开 PDF、Word、TXT、Markdown 或 HTML。PDF 默认读取文字层。 |
| 几页纸质书 | 选「图片」，从相册多选或逐页拍照，调好顺序。本机 OCR 可识别简体中文和英文印刷体。 |
| 一组公开文章 | 选「网页」，每行粘贴一个链接，按顺序合成一本书。遇到跨域限制，可改用[本机书架](#快速开始)或导入另存的 HTML。 |

点 **提取图书**，检查书名和正文，展开 **预览目录**。例如，单独写一行 `# 雾起松林`，它就会成为章标题。「第一章」「Chapter 1」等常见标题也会自动识别，没有标题的长文会按长度分节。

点 **保存并阅读**，双击正文中的一句话开始听。新导入的书默认使用设备的中文语音，**不需要 API Key**。点 ⇄ 就能换书，每本书都有自己的阅读和收听记录。

<details>
<summary>看图示：从选择文件到校对正文、预览目录</summary>

<p align="center">
  <img src="docs/screenshots/import-guide.jpg" width="720" alt="导入示例书稿，检查本地分出的四章和对应正文，确认后保存并阅读">
</p>

</details>

<details>
<summary>格式、大小限制与扫描件处理</summary>

- 导入的是**提取并校对后的文字**，不保留原件版式、插图或宏。每本最多 300 万字符、1500 章、12 万段。
- **PDF、Word**：每份最大 50 MiB。扫描版 PDF 可将书页另存为图片后在本机识别，或用[视觉模型](#ai-接口与计费)识别疑似扫描页。DOCX 支持正文、标题和表格文字；DOC 支持未加密的 Word 97–2003 主文档，若提取失败请另存为 DOCX。
- **TXT、Markdown、HTML**：每份最大 8 MiB。
- **图片**：JPG、PNG、WebP，每张最多 20 MiB，一次最多 30 张。首次本机识别按需加载约 7 MiB 组件。清晰、正向的单栏书页效果较好，手写字、多栏排版和模糊照片请仔细校对。
- **网页**：一次最多 30 页，每页最大 4 MiB。在线版只能直读允许跨域（CORS）且无跳转的网页。本机服务支持标准端口的公网 HTTP(S) 网页，每页限 15 秒、5 次跳转。两种方式都不会登录、执行网页脚本或抓取子链接；动态内容可截图后导入。

</details>

## 界面与操作

**听到一半想回看上一页？** 直接滚动正文，声音会继续播放。看完点底栏最右侧的「定位当前句」，就能回到正在读的地方。当前段落有浅色底，正在朗读的小句会加深高亮。

- **选章和续读**：向右滑打开目录，在「最近阅读」里点「读到」回到上次看的位置，点「听到」再按 ▶ 继续听。两种进度按书、按章分开保存，重开网页不会自动播放。
- **跳转和倍速**：拖动进度条预览文字，松手跳转。显示段号时按段切换，整段录音就绪后可前后跳 10 秒。左下角调倍速，范围为 0.75× 至 2×。
- **阅读和动效**：点顶部标题回到章首。点 **Aa** 调整字号、自动跟读、短划优先和动效帧率，也可以开启「减少动态效果」。向左滑打开听书设置，切换声音或调节音量。

> 系统朗读需要设备具备中文语音。设备不提供朗读位置时，小句高亮会按时长估算。戴耳机时建议先调低音量；支持增益的浏览器中，录音音量 25% 为原声，100% 为 4 倍增益。

## 按章生成有声书

系统朗读不能导出音频。想在其他播放器里听自己的书，可以用语音 API **直接朗读校对过的原文**，不需要对话模型，也不会把内容改成摘要或对谈。

1. 打开导入的书，点右上角 **听书设置 → 章节音频与下载 → 设置语音 API**。填入服务地址和限额密钥，选语音模型、基础音色，试听后点「保存并启用」。
2. 选章，点 **生成本章 MP3**，或选 **生成全书缺失音频**。确认字数和预计调用次数后才开始批量合成。音频逐段保存，停止后用相同的接口、模型、音色和风格即可继续。
3. 整章完成后点 **下载本章 MP3**。要换声音重做，先下载旧录音，再清除本章音频。清除录音不会删除正文和阅读进度。

内置书已有全书录音，可直接按章下载。若同章各段的采样率或声道不同（如内置书前言），会改为下载按顺序编号的分段 MP3 压缩包。每次最多整理 160 MiB 音频。

> **只想重听，不想产生新费用？** 从「章节音频与下载」面板点播放。它优先用已有录音，缺失部分用系统语音。启用自定义 API 后，正文底部的 ▶ 则会按需合成缺失的段落，可能计费。

## 数据与隐私

书架保存在**当前设备、当前浏览器、当前站点**。导入的正文和手动生成的录音存入 IndexedDB，阅读与收听位置保存在本地存储。在线版和本机版不共享书架，也不会跨设备同步。

请保留源文件，重要录音及时下载。**清除网站数据会清空书架**。通过「⇄ → 管理」移除一本书，会同时移除它的本地音频和进度，不影响源文件或已下载的 MP3。

### AI 接口与计费

文档识别和语音合成**分别配置，按需使用**。导入页「AI 设置」旁的说明按钮会对比当前来源的本机处理和 AI 识别方式。

| 操作 | 发送给你选择的服务商的内容 |
| --- | --- |
| 获取模型 | 查询模型列表，不发送书稿。保存设置不会调用模型。 |
| 改用 AI 识别图片 / 识别扫描版 PDF | 确认后逐页发送所选图片或疑似扫描页的图像。识别可能有错漏，保存前请校对。 |
| AI 识别书名与目录 | 段落编号和段首样本，最多 180 段，每段最多 56 个字符。只调整书名和目录，不改正文。编辑正文可恢复本地分章。 |
| 试听、实时合成、生成 MP3 | 试听句或相应的朗读文本。导入书稿每个朗读段最多 360 个字符。 |

浏览器直连你填写的 HTTPS 服务，**密钥仅在当前页面内存中使用，刷新后需重填**。请使用可信服务和限额密钥。识别、试听和合成可能计费；停止处理可以阻止后续请求，已发出的请求仍可能计费。

<details>
<summary>配置文档识别与语音服务：模型、协议和朗读风格</summary>

两个服务都需要允许当前网页的跨域请求（CORS）及相应的鉴权头。可点「获取模型」或手动填写模型 ID。列表来自服务商，列出模型不代表有权限或支持相应任务。

**文档识别**：在「导入新书 → AI 设置」中，为图片和扫描页选择支持图片输入的视觉模型，为书名和目录选择能输出 JSON 的对话模型。只选一个时两项共用。支持以下地址：

- OpenAI 兼容：域名、基础地址（如 `https://example.com/v1`）或完整的 `/v1/chat/completions` 地址。
- OpenAI Responses、Anthropic Messages、Gemini：分别填到 `/v1/responses`、`/v1/messages`、`/v1beta`。Anthropic 和 Gemini 官方域名可直接填写。地址栏旁会显示识别出的协议。

**语音合成**：「听书设置 → API 接口设置」和「章节音频与下载 → 设置语音 API」共用配置。填写域名、以 `/v1` 结尾的基础地址或完整语音地址。模型查询使用 `GET /v1/models`，可选择或手填音色 ID。

- 需要兼容 `POST /v1/audio/speech`，使用 Bearer 鉴权和 JSON 参数 `model`、`voice`、`input`、`response_format: "mp3"`，返回 MP3 二进制音频。
- 若模型支持 `instructions`，可在「声音与朗读风格」里试试「用温暖的声音讲解，遇到术语稍作停顿」。不支持时留空。
- 实时播放仅在页面内存中缓存最近 4 段，不能代替生成章节。地址、模型、音色和风格保存在当前浏览器，切换到其他语音来源会清除语音密钥。清除 API 配置不会删除已保存的录音。

</details>

## 内置有声读本

没有书稿也能试：[打开远山听书](https://xue-ding-e-a.github.io/how-agentic-audio/)，在 ⇄ 中选择 **How Agentic**，从目录打开「认识智能体」，按 ▶。内置书使用 MiniMax 预先合成的录音，按段加载、预读下一段，**全书无需密钥**。

和自行导入的纯文字书不同，这本示例保留了原书的图文排版。听到第一章的「观察结果」时，可以点开图 1-1，沿着箭头看一遍智能体如何使用工具，再双击下一句继续听。朗读会跳过代码块、独立公式、插图及图注、短片、引文序号和参考文献。

<details>
<summary>查看图文示例与全书目录（12 篇，608 段录音，约 11 小时 10 分钟）</summary>

<p align="center">
  <img src="docs/screenshots/agent-loop.jpg" width="880" alt="内置读本图 1-1：点开原图，查看软件智能体的运行循环与反馈路径">
</p>

以下链接指向 Markdown 源稿。在线读本另有 90 张插图、137 个代码块、19 处独立公式和 15 张表格。短片与外部链接需要联网。

| 上篇 · 设计智能体 | 下篇 · 研究智能体 |
| --- | --- |
| [前言](project/preface.md) | [从设计智能体到研究智能体](project/introduction.md) |
| [01 认识智能体](project/chapter01.md) | [05 智能体记忆](project/chapter05.md) |
| [02 工具与执行](project/chapter02.md) | [06 多智能体协作](project/chapter06.md) |
| [03 理解上下文](project/chapter03.md) | [07 自进化智能体](project/chapter07.md) |
| [04 知识与记忆](project/chapter04.md) | [08 Agentic RL](project/chapter08.md) |
| | [09 具身智能体](project/chapter09.md) |
| | [10 Agent Infra](project/chapter10.md) |

</details>

## 快速开始

日常读书和听书直接用[在线版](https://xue-ding-e-a.github.io/how-agentic-audio/)。若要在本机运行，或导入不允许浏览器跨域直读的公开网页，准备好 **Node.js 20.16+**。仓库已包含构建产物，启动书架无需安装依赖。

```bash
git clone --depth 1 https://github.com/xue-ding-e-a/how-agentic-audio.git
cd how-agentic-audio
npm --prefix project start
```

在同一台设备打开 <http://127.0.0.1:17630/>，按 `Ctrl+C` 停止服务。本机服务只监听回环地址，提供书架资源并代为读取指定的公开网页，不接收本地书稿或 AI 密钥。

只想预览与 GitHub Pages 相同的静态版，也可在仓库根目录运行 `python3 -m http.server 8000 --bind 127.0.0.1`，打开 <http://127.0.0.1:8000/>。不要直接双击 HTML 文件。

## 技术栈

| 模块 | 实现 |
| --- | --- |
| 导入与分章 | [文件提取](project/library-extract.mjs)结合 PDF.js、fflate、CFB 和浏览器 DOM；[图片识别](project/library-ocr.js)在 Web Worker 中运行 Tesseract；[分章](project/library-core.mjs)核对模型返回的段落位置。 |
| 个人书架 | [书架](project/library.js)用 IndexedDB 按书存储正文，[阅读记录](project/reader-history.js)按章区分阅读位置和收听位置。 |
| 原文跟读 | [播放器](project/stream-player.js)使用 HTML Audio、Web Audio 和 Web Speech；[小句定位](project/reading-cues.js)结合标点、语音边界和录音停顿同步高亮。 |
| AI 有声书 | [语音接口](project/speech-api.js)直连用户选择的服务；[章节音频](project/library-audio.js)逐段保存，[MP3 处理](project/chapter-mp3.mjs)校验音频帧并整理下载。 |
| 内置读本 | Node.js、markdown-it 和 jsdom 从[同一份源稿](project/book.cjs)生成图文和朗读稿。[公开版构建](project/build-recorded.cjs)检查内置录音并打包静态入口。 |

<details>
<summary>开发、重建与旧版单书服务</summary>

**修改源码**：需要 Node.js 20.16 或更新版本。以下命令从仓库根目录开始。

```bash
cd project
npm ci
npm run build:pages     # 检查录音并重建公开入口
npm start               # 启动书架，访问 127.0.0.1:17630
```

**旧版单书服务**与多书书架的自定义 API 分开运行。`npm run build:live` 重建单书版，`npm run start:live` 启动实时合成服务；手机上可用 `npm run start:phone` 后打开 <http://127.0.0.1:17629/setup>。`npm run preview:mobile` 生成云端中转测试页，不用于发布。详见[手机配置与可选的云端部署](project/MOBILE.md)。

> 旧版开启「自动缓存全书」后，即使播放暂停，合成也可能继续计费。只想试听一段，请先关闭该开关，再配置限额密钥。

</details>

<details>
<summary>项目结构</summary>

```text
index.html              GitHub Pages 公开入口
library-vendor/         按需加载的 OCR、PDF.js、fflate、CFB、字体和许可证
audio/                  606 段录音，前言前两段复用根目录 MP3
book-art/               90 张原书插图和 1 张短片封面
docs/                   项目标识、桌面和手机截图
project/
├─ library-server.cjs   本机静态页面、公开网页导入与网络访问限制
├─ library-core.mjs     分章、AI 对话协议和结构校验
├─ library-extract.mjs  PDF、DOCX、网页、文本提取
├─ library-doc.js       旧版 Word 主文档工作线程
├─ library-ocr.js       图片本地识别工作线程
├─ library.js/html/css  书架、导入校对和阅读器切换
├─ library-audio.js     按段生成、保存与播放原文录音
├─ chapter-mp3.mjs      验证、提取 MP3 音频帧供整章下载
├─ book.cjs             书稿解析与朗读稿生成
├─ track-starts.json    章节分段与字符偏移
├─ reader-*             阅读界面、手势、进度与缓存
├─ reading-cues.js      小句切分、停顿分析与高亮
├─ stream-player.js     播放、预读、重试与媒体控制
├─ build-recorded.cjs   公开录音版构建
├─ live.cjs             可选的本机语音服务
├─ mobile-cloud/        可选的 Vercel 中转函数
└─ tests/               浏览器测试依赖和辅助函数
```

</details>

<details>
<summary>验证与部署</summary>

在 `project/` 运行 `npm ci` 后安装测试依赖。浏览器测试默认使用本机 Chrome，可用 `PLAYWRIGHT_CORE` 指定已配套安装 Chromium 的 Playwright Core 路径。

```bash
npm ci --prefix tests
npm run test:library        # 文件、图片 OCR、网页、多书切换和 MP3 导出
npm run test:motion         # 阅读器和书架动效
npm run test:cues           # 小句切分、跟读与定位
npm run test:phone          # 本机服务与密钥隔离
npm run test:api            # 模拟自定义接口，验证试听、播放、费用控制与密钥隔离
npm run test:book           # 核对四份网页的正文、插图和朗读分段
npm run test:book:browser   # 全书模拟朗读、插图解码及高亮
npm run test:recorded       # 真实录音、选章与进度恢复
npm run test:history        # 续读、秒级续听、切章与旧记录兼容
node screenshots.cjs        # 截取内置读本界面
```

GitHub Pages 从 `main` 分支根目录发布。修改内置书稿后先核对[分段索引](project/track-starts.json)，补齐新录音，重新构建并测试。提交时一起保留根目录入口、`library-vendor/`、MP3、`audio/`、`book-art/` 和 `.nojekyll`。不要提交个人书稿、密钥或缓存。上线后用 `npm run test:recorded -- --online` 验证[生产地址](project/pages-url.txt)。

</details>

## 许可与致谢

- 请只导入有权使用的内容。自行导入的书稿和生成的音频不属于内置读本，分享时请遵守原作授权和语音服务条款。
- 图片识别使用 [Tesseract.js Core](https://github.com/naptha/tesseract.js-core)（[Apache-2.0](library-vendor/ocr/LICENSE-tesseract)）和 [tessdata](https://github.com/naptha/tessdata) 的简体中文与英文 `4.0.0_best_int` 语言包。
- 内置读本的正文、插图与短片来自 Datawhale [《How-Agentic》](https://github.com/datawhalechina/how-agentic)。本项目基于[原书版本 9410392](https://github.com/datawhalechina/how-agentic/tree/94103927d12def32b837484025d03f4460eca723/docs)重新排版、切分朗读文本并合成中文音频。感谢原书作者与贡献者。
- 内置读本按 [CC BY-NC-SA 4.0](LICENSE) 分享。转载或改编请保留署名、注明改动、限非商业使用，并以相同方式共享。AI 合成语音可能存在多音字、术语或断句偏差，请以原书为准。

遇到导入失败、跟读偏移或下载问题？欢迎[提交 Issue](https://github.com/xue-ding-e-a/how-agentic-audio/issues)，写明来源格式、设备、浏览器版本和复现步骤。请勿附上私人文稿或 API 密钥。
