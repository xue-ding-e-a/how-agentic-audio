# How-Agentic 中文听书器

[在线听书](https://xue-ding-e-a.github.io/how-agentic-audio/) · [开发工程](project/) · [手机开发交接](project/MOBILE.md) · [云端函数](project/mobile-cloud/api/tts.js)

GitHub Pages 从 main 分支根目录发布。根目录 index.html 和三段 MP3 是当前线上版本，未缓存的 AI 段落仍连接电脑本地服务。手机独立生成的开发版已放在 project/，需要先部署云端函数，再构建并发布移动版。请从 [MOBILE.md](project/MOBILE.md) 开始。

## 在手机开发环境打开

用 coding agent 导入此仓库的 main 分支，工作目录设为 project/。如果有终端，可执行以下命令。

~~~sh
git clone https://github.com/xue-ding-e-a/how-agentic-audio.git
cd how-agentic-audio/project
npm run preview:mobile
~~~

预览生成 mobile-preview.html，其中的回环地址只供模拟测试使用。正式部署需要替换为真实服务地址。运行开发版需要 Node.js 20 或更新版本。测试依赖和云端工具分别有锁文件。

正文来自 [Datawhale How-Agentic](https://github.com/datawhalechina/how-agentic)，按 [CC BY-NC-SA 4.0](LICENSE) 分享。中文朗读版对 Markdown 做了分段、格式清理，略去代码块、部分公式、图片和参考文献。请保留署名、非商业和相同方式共享条款。
