const fs = require('node:fs');
const {build} = require('./build-live.cjs');
const host = process.argv[2];
if (!/^https:\/\/[a-z0-9-]+\.vercel\.app$/.test(host) && host !== 'http://127.0.0.1:18920') throw Error('bad host');
const read = p => fs.readFileSync(p, 'utf8');
const html = build(host)
  .replace('<!-- cloud settings -->', `<button id="connect" class="settingRow" aria-haspopup="dialog" aria-controls="settings">
    <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 19a5 5 0 0 1-.4-10A7 7 0 0 1 19 10a4.5 4.5 0 0 1-1 9Z"/></svg>
    <span id="connectLabel">手机 AI 设置</span>
    <svg class="icon chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>
  </button>`)
  .replace('</style>', read('mobile-style.css') + '</style>')
  .replace('</main>', read('mobile-dialog.html') + '</main>')
  .replace('息屏收听建议用 Chrome 打开本机页，允许浏览器和本机服务在后台活动。请勿关闭标签页或停止服务。', '云端版依赖浏览器后台运行，息屏时浏览器冻结可能暂停生成。');
if (!html.includes('id="settings"') || !html.includes('id="connect"')) throw Error('Missing mobile settings');
fs.writeFileSync(host.startsWith('http:') ? 'mobile-preview.html' : 'pages/index.html', html);
