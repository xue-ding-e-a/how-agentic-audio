# 手机端开发交接

## 目前进度

以下命令均从 `project/` 执行。多书书架用 `npm start` 打开 `http://127.0.0.1:17630/`，支持导入、AI 识别、原文朗读与章节 MP3 下载，详见[使用说明](../README.md#用自己的书开始)。内置书有 608 段录音，无需密钥。`npm run build:pages` 会核对录音并重建根目录入口与 `library-vendor/`；`npm run build:live` 只生成传统单书本机版。**不要用预览页面或本机版覆盖公开入口。**

公开版「听书设置 → API 接口设置」支持用户自带 OpenAI 兼容语音接口。仅公开版构建载入 `speech-api.js`、`speech-api.html`、`speech-api.css`。浏览器使用 Bearer 鉴权直连 HTTPS 接口，需服务端允许 CORS。密钥仅存本页内存，不使用中转和后台缓存队列。`npm run test:api` 全程拦截请求，不消耗真实额度。

如果需要本机服务，可在手机的 Node.js 环境运行 `npm run start:phone`，在同一台设备打开 `http://127.0.0.1:17629/setup`，从「打开本机听书页」进入。密钥只存在服务内存中。只想按需合成时，先在本机听书页关闭「自动缓存全书」，再配置限额密钥。以下云端中转是另一种可选方案，当前公开站点不使用它。

| 文件 | 用途 |
| --- | --- |
| mobile-cloud/api/tts.js、mobile-cloud/vercel.json | 无第三方运行依赖的 Vercel Node 函数，最长执行 120 秒 |
| mobile-ui.js、mobile-dialog.html、mobile-style.css | 在页面内存输入和移除密钥，按模型与段落访问浏览器 Cache Storage |
| stream-player.js | 选择模型、MP3 流式播放、暂停、自动续播和提前生成下一段 |
| book.cjs、track-starts.json、make-mobile.cjs | 从源稿生成排版和朗读轨道；索引用源稿行号或 [行号, 朗读字符偏移] 保留段号 |
| mobile-preview.html | 本地模拟测试用页面，不能原样发布 |
| pages/ | 本机服务的页面与三段样音。可选的云端构建会改写这里的 index.html，请在独立工作副本中操作 |
| live.cjs、synth.cjs、api-key.cjs | 电脑流式服务与语音配置，npm run start:live 监听 127.0.0.1:17629，真实合成需要进程环境变量 AIPROXY_API_KEY |
| chapter01.md 至 chapter10.md、preface.md、introduction.md | 12 篇源文稿。先 npm ci，修改文稿后核对分段位置，执行 npm run build:live、npm run preview:mobile、npm run test:book。原图在仓库根目录 book-art/，发布时一同保留 |
| audio-cache/、*.sample、*.mobile | 已生成的书稿音频、本机样本和模拟测试数据。没有附带整本书的合成结果 |
| server.cjs、voice.ps1、How-Agentic.html、public/、reader.cjs、player.js | 早期 Windows 语音、离线版及旧播放器，保留用于参考 |

## 可选：自行部署云端合成版

1. 在自己的 Vercel 项目导入本仓库，Root Directory 设为 project/mobile-cloud，选择 Other，不配置前端构建。只部署这个子目录。也可用下面的 CLI 命令。完成后取生产域名，确认访问 /api/tts 的 OPTIONS 不会重定向到登录页面。

~~~sh
npm ci --prefix cloud-tools
./cloud-tools/node_modules/.bin/vercel login
./cloud-tools/node_modules/.bin/vercel deploy --cwd mobile-cloud --prod
~~~

2. 原始前端域名已在函数中限制为 https://xue-ding-e-a.github.io。更换前端域名时更新 allowed。函数只转发给 apiproxy.paigod.work，POST /api/tts 接收 JSON 对象，model 为数字 0（MiniMax Speech 2.8 Turbo，默认）或 1（ElevenLabs TTS v3），text 最长 500 字符。Authorization 使用 Bearer。返回 audio/mpeg。MiniMax 的 SSE 最后一条可能包含整段音频，不能再次拼接。ElevenLabs 直接转发 MP3。

3. 设置终端变量 RELAY 为实际生产地址，例如 https://你的项目名.vercel.app，使用真实的 ASCII 域名，不含 /api/tts 或末尾斜杠。当前构建只接受 vercel.app 域名；使用其他服务需要同步修改 make-mobile.cjs 的域名校验及界面说明。

~~~sh
npm run build:mobile -- "$RELAY"
git diff --stat
~~~

确认输出使用正确的生产域名后，将 `pages/` 的内容与根目录 `book-art/` 文件夹部署到单独的静态站点，并将函数允许的来源改为该站点的源。旧 `publish-*.cjs` 会直接修改远程入口，勿用于发布公开录音版。

4. 真机测试时打开自建云端版，在“手机 AI 设置”内输入仅有语音权限的限额 Key。选第一章未缓存的段落，核对两种模型、暂停、续播、预生成、重播缓存及刷新后清除 Key。Chrome 支持 MP3 MediaSource 时边生成边播，缺少支持的浏览器会等整段下载后播放。iOS Safari 的自动播放限制、后台锁屏及云端首包时间仍需真机验证。缓存键已区分音色和朗读文本。

## 测试与安全

~~~sh
npm ci --prefix tests
npm run test:mobile
~~~

上述测试使用安装好的 Chrome、Playwright 和两份本地语音样本，模拟 375px 宽的移动端并检查缓存，不调用真实模型。没有浏览器的手机终端可以先运行 npm run preview:mobile 和 node --check mobile-cloud/api/tts.js。probe、gateway、try 及在线播放脚本有可能产生真实费用。

公开仓库中不放个人密钥、会话文件、隧道私钥或部署令牌。现有移动版使用用户提供的 Key，刷新后需要重填。密钥经自己的 Vercel 服务转发给语音网关，不应记录请求头或请求体。若要改为服务端统一密钥，请先加用户认证、访问配额和限流，避免陌生人消耗付费额度。CORS 不能替代身份认证。
