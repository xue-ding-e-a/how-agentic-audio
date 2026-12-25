const fs = require('node:fs');
const path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname, file), 'utf8');
function section(html, start, end, text) {
  const a = html.indexOf(start), b = html.indexOf(end, a + start.length);
  if (a < 0 || b < 0) throw Error('Missing template section: ' + start);
  return html.slice(0, a + start.length) + '\n' + text.trimEnd() + '\n' + html.slice(b);
}
// Use the same V4 frame for both sides. Only the slots differ; in particular
// each live control has exactly one owner (no cloned inputs or picker state).
function sheet(id, title, content) {
  return read('reader-drawer.html')
    .replace('__ID__', id + 'Drawer')
    .replaceAll('__TITLE_ID__', id + 'Title')
    .replaceAll('__TITLE__', title)
    .replace('__CLOSE__', 'close' + id[0].toUpperCase() + id.slice(1))
    .replace('__CONTENT__', () => content.trimEnd());
}
function build(relay = '', recorded = false) {
  if (recorded && relay) throw Error('The recorded edition does not use a relay');
  const book = require('./book.cjs').buildBook();
  const cover = fs.readFileSync(path.join(__dirname, 'reader-landscape.webp')).toString('base64');
  let html = read('reader-template.html')
    .replace('__READER_VIEW__', () => read('reader-view.html'))
    .replace('__READER_STYLE__', () => read('reader-view.css').replace('__COVER__', 'data:image/webp;base64,' + cover) + '\n' + read('book.css'))
    .replace('__READER_CONTROLS__', () => read('reader-controls.js'))
    .replace('__DRAWER_STYLE__', () => read('reader-drawer.css'))
    .replace(/<!-- (catalog|playback):start -->\n([\s\S]*?)<!-- \1:end -->/g,
      (_, id, content) => sheet(id, id === 'catalog' ? '听书目录' : '听书设置', content));
  html = section(html, '/* voice picker */', '/* end voice picker */', [read('voice-picker.css'), read('picker.css')].join('\n'));
  html = section(html, '/* reader motion */', '/* end reader motion */', read('reader-motion.css'));
  html = section(html, '// motion:start', '// motion:end', read('reader-motion.js'));
  html = section(html, '/* generation meter */', '/* end generation meter */', read('generation-meter.css'));
  html = section(html, '<!-- voice picker -->', '<!-- end voice picker -->', read('voice-picker.html'));
  const voices = require('./mobile-cloud/voices.json');
  const cache = read('reader-cache.js')
    .replace('__RECORDED__', String(recorded))
    .replace('__VOICE_CHOICES__', JSON.stringify(recorded ? [[voices[0][0]]] : voices));
  const transport = relay ? read('mobile-ui.js').replace('__RELAY__', relay) : '';
  if (html.includes('// cues:start')) html = section(html, '// cues:start', '// cues:end', read('reading-cues.js'));
  const status = read('generation-status.js');
  html = section(html, '// player:start', '// player:end', [cache, transport, status, read('voice-picker.js'), read('stream-player.js')].join('\n'));
  if (recorded) {
    html = section(html, '<!-- generation:start -->', '<!-- generation:end -->',
      '<p>在线版提供 MiniMax 有声男声全书录音，无需密钥。按段加载，播放时会预读下一段。也可选择浏览器中文朗读，声音由设备提供。</p>');
    html = html.replace('<!-- recording summary -->', `<section class="settingCard" aria-label="全书录音"><h3 class="serif">全书录音</h3>
        <p id="recordingSummary"></p><small>AI 合成 · 按段加载，无需密钥</small></section>`);
  }
  html = html.replace('__BOOK__', () => book);
  if (/sk-[a-zA-Z0-9]{20}/.test(html)) throw Error('private data');
  return html;
}
if (require.main === module) {
  const files = ['desktop-version.html','pages/index.html'];
  const original = files.map(read);
  if (!original.every(s => s === original[0])) throw Error('Reader copies differ; merge them before rebuilding');
  const result = build();
  if (!files.every((file,i) => read(file) === original[i])) throw Error('Reader changed during build');
  for (const file of files) fs.writeFileSync(path.join(__dirname, file), result);
}
module.exports = { build };
