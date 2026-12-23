# 手机端开发交接

## 目前进度

线上入口位于仓库根目录。开发工作在 project/ 中进行，以下命令均从该目录执行。不要把本机的 127.0.0.1 当成手机可访问的云端地址。手机端的前后端已有实现，尚未绑定生产云服务。目标是关掉电脑，手机使用移动网络仍能合成未缓存的书稿。

| 文件 | 用途 |
| --- | --- |
| mobile-cloud/api/tts.js、mobile-cloud/vercel.json | 无第三方运行依赖的 Vercel Node 函数，最长执行 120 秒 |
| mobile-ui.js、mobile-dialog.html、mobile-style.css | 在页面内存输入和移除密钥，按模型与段落访问浏览器 Cache Storage |
| stream-player.js | 选择模型、MP3 流式播放、暂停、自动续播和提前生成下一段 |
| desktop-version.html、make-mobile.cjs | 带有全书数据的基准模板和移动版构建脚本 |
| mobile-preview.html | 本地模拟测试用页面，不能原样发布 |
| pages/ | 发布暂存目录。当前与根目录播放器相同，生产构建会改写这里的 index.html |
| live.cjs、synth.cjs、api-key.cjs | 电脑流式服务与语音配置，npm start 监听 127.0.0.1:17629，真实合成需要进程环境变量 AIPROXY_API_KEY |
| chapter01.md 至 chapter10.md、preface.md、introduction.md | 12 篇源文稿。页面中的正文为已分段快照，修改文稿后不会自动更新 |
| audio-cache/、*.sample、*.mobile | 已生成的书稿音频、本机样本和模拟测试数据。没有附带整本书的合成结果 |
| server.cjs、voice.ps1、How-Agentic.html、public/、reader.cjs、player.js | 早期 Windows 语音、离线版及旧播放器，保留用于参考 |

## 建议的接续步骤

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
node -e "require('fs').copyFileSync('pages/index.html','../index.html')"
git diff --stat
~~~

确认输出使用正确的生产域名后，提交根目录 index.html、project/pages/index.html 和有意修改的源码到 main。根目录的 3 个 MP3 要保留。旧 publish-*.cjs 会直接修改远程入口，请优先走普通 Git 提交。

4. 真机测试时打开 GitHub Pages，在“手机 AI 设置”内输入仅有语音权限的限额 Key。选第一章未发布的段落，核对两种模型、暂停、续播、预生成、重播缓存及刷新后清除 Key。Chrome 支持 MP3 MediaSource 时边生成边播，缺少支持的浏览器会等整段下载后播放。iOS Safari 的自动播放限制、后台锁屏及云端首包时间仍需真机验证。切换书稿或音色时更新 mobile-ui.js 的缓存版本。

## 测试与安全

~~~sh
npm ci --prefix tests
npm run test:mobile
~~~

上述测试使用安装好的 Chrome、Playwright 和两份本地语音样本，模拟 375px 宽的移动端并检查缓存，不调用真实模型。没有浏览器的手机终端可以先运行 npm run preview:mobile 和 node --check mobile-cloud/api/tts.js。probe、gateway、try 及在线播放脚本有可能产生真实费用。

公开仓库中不放个人密钥、会话文件、隧道私钥或部署令牌。现有移动版使用用户提供的 Key，刷新后需要重填。密钥经自己的 Vercel 服务转发给语音网关，不应记录请求头或请求体。若要改为服务端统一密钥，请先加用户认证、访问配额和限流，避免陌生人消耗付费额度。CORS 不能替代身份认证。
