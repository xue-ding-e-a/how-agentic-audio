// GitHub Pages serves the repository root, not the local synthesis client.
const fs = require('node:fs');
const path = require('node:path');
const {build} = require('./build-live.cjs');
const root = path.join(__dirname, '..');
const html = build('', true);
const book = JSON.parse(html.split(' book=')[1].split(';\nlet c=')[0]);
const files = book.flatMap(({parts}, c) => parts.map(({key}, p) =>
  c === 0 && p < 2 ? `0-0-${p}.mp3` : `audio/${key}.mp3`));
for (const file of files) {
  const stat = fs.statSync(path.join(root, file));
  if (!stat.isFile() || stat.size < 800) throw Error('Incomplete recording: ' + file);
}
if (process.argv.includes('--check')) {
  if (fs.readFileSync(path.join(root, 'index.html'), 'utf8') !== html) throw Error('Rebuild with npm run build:pages');
} else {
  require('./vendor-library.cjs')();
  const cfb = path.dirname(require.resolve('cfb/package.json'));
  const vendor = path.join(root,'library-vendor');
  fs.copyFileSync(path.join(cfb,'dist/cfb.min.js'), path.join(vendor,'cfb.min.js'));
  fs.copyFileSync(path.join(cfb,'LICENSE'), path.join(vendor,'LICENSE-cfb'));
  fs.copyFileSync(path.join(__dirname,'library-doc.js'), path.join(vendor,'library-doc.js'));
  fs.writeFileSync(path.join(root, 'index.html'), html);
}
console.log(`Pages: ${book.length} chapters, ${files.length} recordings`);
