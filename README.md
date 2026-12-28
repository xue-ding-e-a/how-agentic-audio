<p align="center">
  <img src="docs/brand/logo.svg" width="108" height="108" alt="远山听书：山间日出与湖面声波">
</p>

<h1 align="center">远山听书<br><sub>电子书架 · 原文伴读 · AI 有声书</sub></h1>

<p align="center">
  导入 PDF、Word、图片或网页，在线阅读、边听边看，或把原文按章生成 MP3。内置 Datawhale《How-Agentic》及其全书录音。
</p>

<p align="center">
  <a href="https://xue-ding-e-a.github.io/how-agentic-audio/"><img src="https://img.shields.io/badge/GitHub_Pages-Listen-175a4c?logo=github&amp;logoColor=white" alt="打开 GitHub Pages 听书"></a>
  <a href="#全书内容"><img src="https://img.shields.io/badge/Audio-11h_10m-497664" alt="录音时长约 11 小时 10 分钟"></a>
  <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/Node.js-20.16%2B-417b3c?logo=nodedotjs&amp;logoColor=white" alt="开发环境 Node.js 20.16 及以上"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/CC-BY--NC--SA_4.0-344d48" alt="知识共享 署名-非商业性使用-相同方式共享 4.0"></a>
</p>

<p align="center">
  <a href="https://xue-ding-e-a.github.io/how-agentic-audio/"><strong>在线听全书</strong></a> ·
  <a href="#界面与操作">界面与操作</a> ·
  <a href="#快速开始">本地运行</a> ·
  <a href="project/MOBILE.md">自建语音服务</a> ·
  <a href="https://github.com/datawhalechina/how-agentic">原书</a>
</p>

## 用自己的书开始

在仓库根目录运行，使用 Node.js 20.16+，已有构建产物时无需安装依赖：

```bash
npm --prefix project start
```

在同一台设备用 Chrome 等现代浏览器打开 <http://127.0.0.1:17630/>。该服务只监听本机，只提供书架所需资源和公开网页导入，不接收本地书稿和 AI 密钥。退出服务按 `Ctrl+C`。

1. **左上角 ⇄ → 导入新书**：选择「文件」「图片」或「网页」，准备好内容后点「提取图书」。图片可从相册多选或逐页拍照，用箭头调整顺序。提取后可修改书名、校对文字和预览目录。标题可用 `# ` 开头，支持常见中英文章节名。没有目录的长文会自动分节。
2. **保存并阅读**：导入后点 ⇄ 可随时切换已保存的电子书，每本书分别保留进度。点「管理」可以移除书籍。左上角目录选章；双击文字从该句开始听，或用底部播放键。新书默认使用设备的中文系统语音，无需 AI 密钥。
3. **右上角听书设置 → 章节音频与下载 → 设置语音 API**：选择语音模型和音色，点「生成本章 MP3」或补齐全书。合成使用导入时校对的原文，不需要对话模型。确认字数和调用次数后开始，逐段保存。中途停止后，可用同样的接口、模型、音色和风格继续。更换音色前请先下载、再清除对应章节的旧音频。
4. **重听与导出**：「章节音频与下载」里的播放键优先用本地音频，缺失的部分使用系统语音，不触发付费合成。完整章节可以下载 MP3。若同章的录音采样率或声道不同（例如内置前言），则提供按顺序编号的分段 MP3 压缩包。单次下载整理上限为 160 MiB。

### 来源与限制

| 来源 | 支持范围 |
| --- | --- |
| PDF | 最大 50 MiB。点「提取图书」在本机读取文字层。选择 PDF 后也可点「识别扫描版 PDF」，确认后仅将疑似扫描页逐页发送给视觉模型。未识别的页面会提示。 |
| 图片 | 支持 JPG、PNG、WebP，每张最多 20 MiB、一次最多 30 张。「提取图书」始终在浏览器本机识别简体中文和英文印刷体，不上传图片，不需要密钥。首次识别按需加载约 7 MiB 组件，建议使用新版浏览器和清晰、正向的单栏书页。只有在「AI 设置」保存配置并点「改用 AI 识别」后，才会询问是否向指定模型逐页发图，可能计费。同一窗口可复用已识别页。入库只保存校对后的文字，不存照片。 |
| Word | 最大 50 MiB。DOCX 读取正文段落、标题样式和表格文字；旧版 DOC 支持未加密 Word 97–2003 主文档，特殊编码或失败时请另存 DOCX。图片文档可另存 PDF 后识别。 |
| 网页 | 每行一个公开网址，一次最多 30 页，按顺序合并。不抓取子链接、登录或运行网页脚本。本机服务只允许标准端口的公网 HTTP(S) HTML 页面，每页限 4 MiB、15 秒、5 次跳转。静态站直连仅适用于允许 CORS 的无跳转网页；遇到跨域限制、动态加载可改用本机服务、导入 HTML 或截图。 |
| 其他 | TXT、Markdown、HTML 最大 8 MiB。导入的是纯文字，不复刻原件版式、图片或宏。每本最多 300 万字符、1500 章、12 万段。 |

导入结果和手动生成的音频保存在**当前浏览器、当前站点的 IndexedDB**；阅读和收听位置保存在本地存储。换域名、端口、浏览器或设备不会同步。清除网站数据会丢失，请保留原件。移除书籍也会移除相应音频与进度，不会删除源文件或已下载的 MP3。仅导入你有权使用的内容，发布时不要上传私人书稿。

### AI 接口与计费

- **导入新书 → AI 设置**：填写可信服务的 HTTPS 地址和 API Key，点「获取模型」。两份列表均显示服务商返回的所有有效模型 ID，也可手动填写。图片和扫描页选支持图片输入的**视觉模型**，书名与目录选能输出 JSON 的**对话模型**。只选一个时两项共用。列出模型不代表它支持这项任务。
- 文档识别与语音服务分别配置。默认使用 OpenAI 兼容接口，可填域名、基础地址（如 `https://服务商域名/v1`）或完整的 `/chat/completions` 地址。也支持 OpenAI Responses（填到 `/v1/responses`）、Anthropic Messages（填到 `/v1/messages`）和 Gemini（填到 `/v1beta`）。Anthropic 和 Gemini 官方域名可直接填写，地址栏旁显示识别出的协议。服务须允许当前网页跨域请求及对应鉴权头。获取列表只查询同一服务的 `/models`，不发送书稿；保存时不发请求，不会自动切换接口重试。
- 「AI 识别书名与目录」只提交最多 180 个段首样本（每段最多 56 个字符），模型只能为已有段落标位置和取标题，不替换正文。识别结果不合适可以编辑正文恢复规则分章。
- 「章节音频与下载 → 设置语音 API」和右上角「听书设置 → API 接口设置」共用同一语音服务。系统朗读不能保存成音频；生成 MP3 要用支持 `/v1/audio/speech` 的接口。每个导入的朗读段最多 360 字符。启用自定义 API 后，底部播放键会按需合成未保存的段落，可能计费；如只需收听已保存的音频，请从「章节音频与下载」面板播放。
- API 密钥只在当前页面内存中使用，刷新后需重新填写。保存配置不会发起付费调用；关闭处理窗口或停止可阻止后续请求，已发送的请求仍可能计费。不要使用无限额密钥，也不要把敏感文稿发送给不可信的服务商。

## 内置有声读本

![远山听书手机端：左侧为章节目录，中间为跟读高亮与播放器，右侧为听书设置](https://xue-ding-e-a.github.io/how-agentic-audio/docs/screenshots/mobile-showcase.jpg)

**第一次听？** [打开听书页](https://xue-ding-e-a.github.io/how-agentic-audio/)，点左上角目录，选「认识智能体」，按底部 ▶。默认播放 MiniMax 合成的有声男声，**全书无需登录、无需 API Key**。网页按段加载，播放时预读下一段，不会在打开时下载整本书。

## 为什么做这个听书器

第一章讲智能体的运行循环。只听文字，很容易错过「工具返回的结果去了哪里」；如果把整页直接交给朗读器，又会一并听到代码、图注和参考文献编号。

远山听书把同一份书稿做成两种版本：**眼睛看到完整图文，耳朵听到连贯正文。** 听到「观察结果」时，可以停下来沿着图里的箭头走一遍，再双击下一句继续。两种版本共用章节和段落位置，不必来回翻找。

<p align="center">
  <a href="https://xue-ding-e-a.github.io/how-agentic-audio/"><img src="docs/screenshots/desktop.jpg" width="880" alt="桌面阅读页：第 1 章认识智能体，山湖封面、正文高亮与底部播放器"></a>
</p>

## 界面与操作

### 选一章，从一句话开始

| 目录选章 | 边听边读 | 拖动预览 |
| :---: | :---: | :---: |
| ![右划展开听书目录，显示当前章节与每章段数](docs/screenshots/contents.jpg) | ![以 1.25 倍速播放第一章，当前小句以浅绿色标出](docs/screenshots/listening.jpg) | ![拖到第 29 秒，预览对应的文字](docs/screenshots/scrub.jpg) |
| 向右划，或点左上角菜单 | 双击正文，从该小句开始 | 拖住看文字，松手才跳转 |

- **进度条有两种刻度。** 显示「第几段」时可以跳到章内其他段落；整段录音就绪后改为分秒，左右按钮变为后退、前进 10 秒。
- **可以暂时离开高亮。** 手动滚动去看后面的内容，声音继续播放。点底栏最左侧的定位键，回到正在读的那一句。点顶部标题回到章首。
- **下次接着读。** 目录 →「最近阅读」按最近使用顺序列出各章。点「读到」返回手动浏览的位置，点「听到」定位上次的听书进度，再按播放键续听。两者分开保存，看图、翻代码不会改变听到的时间。重开网页不会自动播放；点当前章节也不会把进度清零。
- **进度精度与隐私。** 阅读按视窗中间的文字或图文块定位，字号、屏幕变化时尽量还原。原录音按段内时间续听，换声音、使用系统朗读或自定义 API 时按当前小句恢复；无语音边界的设备会估算句子位置。各章只保留最近一组位置与时间，记录在当前浏览器本地，不跨设备同步，清除本站数据后会消失。

### 图表和代码留在原处

| 第 2 章 · 工具与执行 | 第 6 章 · 多智能体协作 | 第 9 章 · 具身智能体 |
| :---: | :---: | :---: |
| ![工具参数示例与正文中的行内代码](docs/screenshots/code.jpg) | ![咕铛的厨房：四格分镜与短片入口](docs/screenshots/illustrations.jpg) | ![机器人小食铺的双臂装盘示意和图注](docs/screenshots/robot.jpg) |
| 代码太宽时横向滑动 | 对照分镜，播放原书短片 | 点图片看细节，保留上下文 |

点开第 1 章的图 1-1，可以顺着「调用模型 → 工具请求 → 执行 → 新观察」查看完整循环。大图支持滚动，关闭后仍在原段落。

<p align="center">
  <img src="docs/screenshots/agent-loop.jpg" width="880" alt="桌面端打开原图，查看软件智能体的运行循环与反馈路径">
</p>

### 调整阅读和听书习惯

| 阅读设置 | 听书设置 | 朗读语速 |
| :---: | :---: | :---: |
| ![阅读设置：字号、自动跟读、短划优先和减少动态效果](docs/screenshots/reading.jpg) | ![听书设置：有声男声、播放音量和全书录音说明](docs/screenshots/sound.jpg) | ![打开倍速列表，当前选中 1.25 倍速](docs/screenshots/speed.jpg) |
| 点 Aa 调字号和跟读 | 向左划，切换录音或系统朗读 | 0.75× 到 2×，共七档 |

> 戴耳机时建议先调低系统音量。支持增益的浏览器中，播放器 **25% 为原声**，100% 为 4 倍增益。系统朗读直接使用设备音量，需有可用的中文语音。

### 用自己的 API 定制朗读风格

1. 打开[在线听书页](https://xue-ding-e-a.github.io/how-agentic-audio/)，点右上角 **听书设置 → API 接口设置**。默认仍是免费全书录音。
2. 首次使用不预填任何服务商。填写自己信任的 HTTPS 地址和限额 API Key，点 **获取模型**。这一步只向所填服务商查询列表，不发送书稿、不合成音频。支持 OpenAI 兼容的语音合成接口，只有文字对话权限的密钥不一定能用。
3. 选择 **语音模型**，再选 **基础音色**。优先显示服务商返回的音色，部分已知模型可选常用音色。若无法获取列表或未识别到所需选项，可从下拉菜单选择手动填写模型或音色 ID。
4. 在 **声音与朗读风格** 中选一个示例，或把希望的声音特点、情绪和读法写在一起，例如「用低沉温暖的声音轻声讲解，遇到术语稍作停顿」。描述需要模型支持 `instructions`，不支持时请留空。点 **试听一句** 检查效果，满意后 **保存并启用**，回到正文点播放。

**费用与隐私**：试听和正文会从浏览器直接向所选接口发送密钥和相应文本。保存设置不触发请求；实时播放时听完一段会继续合成下一段，暂停会停止后续调用，已发出的请求可能计费。实时播放仅在页面内存缓存最近 4 段；只有明确确认生成章节或全书时才批量合成并持久保存。地址、模型、音色和风格保存在当前浏览器，密钥不写入存储。切换其他语音模型或刷新会清除密钥。可在设置中清除 API 配置，已生成的录音需在「章节音频与下载」中另行清除。

**接口要求**：填域名或以 `/v1` 结尾的基础地址，程序自动补全语音路径；也可填完整语音地址。模型查询使用同一服务的 `GET /v1/models`，根据名称和能力信息筛选语音模型，实际权限和音色以试听为准。合成使用 `POST /v1/audio/speech`、`Authorization: Bearer …` 和 JSON 参数 `model`、`voice`、`input`、`response_format: "mp3"`，返回 MP3 二进制音频。服务须允许听书页来源的跨域请求（CORS），包括 `Authorization` 和 `Content-Type` 请求头。无法跨域时，请使用自己信任且已配置跨域的网关，或切回免费录音。

## 全书内容

共 **12 篇、608 段录音，约 11 小时 10 分钟**。除了前言和下篇导读，还有十章正文：

| 上篇 · 设计智能体 | 下篇 · 研究智能体 |
| --- | --- |
| [前言](project/preface.md) | [从设计智能体到研究智能体](project/introduction.md) |
| [01 认识智能体](project/chapter01.md) | [05 智能体记忆](project/chapter05.md) |
| [02 工具与执行](project/chapter02.md) | [06 多智能体协作](project/chapter06.md) |
| [03 理解上下文](project/chapter03.md) | [07 自进化智能体](project/chapter07.md) |
| [04 知识与记忆](project/chapter04.md) | [08 Agentic RL](project/chapter08.md) |
| | [09 具身智能体](project/chapter09.md) |
| | [10 Agent Infra](project/chapter10.md) |

表格链接指向 Markdown 源稿。要查看排版、插图和录音，请用[在线读本](https://xue-ding-e-a.github.io/how-agentic-audio/)的目录。读本保留 **90 张插图、137 个代码块、19 处独立公式和 15 张表格**。朗读跳过代码块、独立公式、插图及图注、短片、引文序号和参考文献。短片与外部链接需要联网。

## 技术栈

| 层 | 选择 | 解决的问题 |
| --- | --- | --- |
| 内容构建 | Node.js、markdown-it、jsdom | [同一次解析](project/book.cjs)生成图文和朗读稿，用源稿行号与字符偏移对齐段落 |
| 阅读界面 | 原生 HTML、CSS、JavaScript | [侧栏手势](project/reader-motion.js)、字号和[双击定位](project/reader-controls.js)共用同一份正文 |
| 声音与高亮 | HTML Audio、Web Audio、Web Speech | [播放器](project/stream-player.js)负责续播与预读；[小句定位](project/reading-cues.js)根据标点、时长及静音区间校准高亮 |
| 在线发布 | GitHub Pages、静态 MP3 | 按朗读文本指纹匹配录音；改了文稿却缺少对应录音时，[构建](project/build-recorded.cjs)会报错 |
| 可选合成 | Node.js 本机服务、MiniMax、ElevenLabs | [按模型、音色与文本缓存](project/listening.cjs)，播放和后台生成可共用一次请求 |
| 验证 | Node.js Test Runner、Playwright | 逐章核对原文，模拟全书朗读，另用真实 MP3 检查播放及进度恢复 |

## 快速开始

**只想预览公开版**：克隆仓库，在根目录启动静态服务即可。示例使用 Python 3，不需要安装前端依赖。

```bash
git clone --depth 1 https://github.com/xue-ding-e-a/how-agentic-audio.git
cd how-agentic-audio
python3 -m http.server 8000 --bind 127.0.0.1
```

打开 <http://127.0.0.1:8000/>。不要直接双击 HTML 文件，浏览器可能阻止页面读取相对路径下的录音。

**修改源码**：需要 Node.js 20.16 或更新版本。以下命令从仓库根目录开始。

```bash
cd project
npm ci
npm run build:pages     # 检查录音并重建公开入口
npm start               # 启动多书书架，访问 127.0.0.1:17630
npm run start:live      # 原本机实时合成服务，端口 17629
npm run build:live      # 重建本机实时合成版
npm run preview:mobile  # 生成云端中转测试页，不用于发布
npm run test:book       # 核对四份网页的正文、插图和朗读分段
```

**想为内置书单独合成**：在 `project/` 运行 `npm run start:phone`，在同一台设备打开 <http://127.0.0.1:17629/setup>。这套旧版单书页面支持两种模型、八种 AI 音色，与多书书架的自定义 API 分开运行。详见[手机配置与可选的云端部署](project/MOBILE.md)。

> 只有自行生成新录音才需要语音服务密钥。开启「自动缓存全书」后，即使播放暂停，合成也可能继续计费。只想试听一段，请先关闭该开关，再配置限额密钥。不要向仓库提交密钥或个人缓存。

## 项目结构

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

## 验证与部署

在 `project/` 安装测试依赖。浏览器测试默认使用本机 Chrome，可用 `PLAYWRIGHT_CORE` 指定已配套安装 Chromium 的 Playwright Core 路径。

```bash
npm ci --prefix tests
npm run test:library        # 文件、网页、多书、MP3 导出和模拟 API；需要 Playwright Chromium
npm run test:phone          # 本机服务与密钥隔离
npm run test:api            # 模拟自定义接口，验证试听、播放、费用控制与密钥隔离
npm run test:book:browser   # 全书模拟朗读、插图解码及高亮
npm run test:recorded       # 真实录音、选章与进度恢复
npm run test:history        # 续读、秒级续听、切章与旧记录兼容
node screenshots.cjs        # 从公开版重新截取本文界面
```

GitHub Pages 从 `main` 分支根目录发布。修改书稿后先核对[分段索引](project/track-starts.json)，补齐新录音，重新构建并测试。提交时一起保留根目录入口、`library-vendor/`、MP3、`audio/`、`book-art/` 和 `.nojekyll`。上线后用 `npm run test:recorded -- --online` 验证[生产地址](project/pages-url.txt)。

## 许可与致谢

- 图片识别使用 [Tesseract.js Core](https://github.com/naptha/tesseract.js-core)（[Apache-2.0](library-vendor/ocr/LICENSE-tesseract)）和 [tessdata](https://github.com/naptha/tessdata) 的简体中文与英文 `4.0.0_best_int` 语言包。
- 正文、插图与短片来自 Datawhale [《How-Agentic》](https://github.com/datawhalechina/how-agentic)，本读本基于[原书版本 9410392](https://github.com/datawhalechina/how-agentic/tree/94103927d12def32b837484025d03f4460eca723/docs)重新排版、切分朗读文本并合成中文音频。感谢原书作者与贡献者。
- 本读本按 [CC BY-NC-SA 4.0](LICENSE) 分享。转载或改编请保留署名、注明改动、限非商业使用，并以相同方式共享。AI 合成语音可能存在多音字、术语或断句偏差，请以原书为准。
- 发现错读、缺图或定位偏差？欢迎[提交 Issue](https://github.com/xue-ding-e-a/how-agentic-audio/issues)，附上章节、段号、相关句子和浏览器版本。
