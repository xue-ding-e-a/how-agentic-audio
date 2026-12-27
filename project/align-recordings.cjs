// Offline only: match actual spoken tokens to the exact cue boundaries used by
// the DOM. The player only needs the resulting integer milliseconds, not ASR.
// After recognize-recordings.py, run: node align-recordings.cjs /tmp/reader-asr
// --partial writes only to that cache for review. Check audit.json for missing
// onsets and outliers, then rebuild with build:live, preview:mobile, build:pages.
// Optional --local=path.json: {textKey:[sha256,shiftMs]} for verified encodes.
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {splitRecording} = require('./reading-cues.js');
const hash = data => createHash('sha256').update(data).digest('hex');
const root = path.resolve(__dirname, '..');
const digits = '零一二三四五六七八九';

// Individually checked waveform attacks (ms, before the 30 ms lead). Key by
// MP3 digest and absolute transcript offset, never a mutable cue ordinal.
const reviewed = {
  // Table 3-1: mixed-language numbers, recognized as a stretch of non-speech.
  '2c1f51b1ac173920910eae99ac67dfe735988f921e3a7e41a29cdc1c3f743732':
    {73:18770, 77:20000, 86:23100, 94:25680, 104:30280,
    114:34850, 118:36120, 128:39850, 136:42280, 147:46910, 157:52490},
  // 连读：“需要区分的是，这种容量超限…”
  '4241e22236839fde192ffa84b09ffce7a6b32e821cb7ca7f4c1cc4545fde5854': {186:39410},
  // “CrossEncoder” and “retrieval.py” share an ASR subword across a pause.
  'e227eac3a56460d14253026711fef19064f75ad999fd2840641ba34927d4be68': {51:8880},
  // “1，Aτ” runs together; the audible pause is *after* A, before τ.
  '08b4470d490729702714dada1e8e36d9d42cb5b0a1b9529037387c98256dd526': {325:68460},
  // Short or unbroken transitions: 文件→未移动, 类似地→开源, ht→参数.
  'f339f0669251bfb1e705a5e60ec256fca21027ab5d2984970bc6782dd9919a13': {138:27860},
  '7039e97159faa959de6d7ff66353e52d5ba9c9e73e047ccbd05c63dd956dc06f': {4:750},
  '5339dfd36022903bcc9a484bfa60241fce7305250f44f57f4ebb21dd4879a1ed': {93:21440},
};

function number(s) {
  if (s.length === 1) return digits[s];
  if (s[0] === '0' || s.length > 8) return [...s].map(x => digits[x]).join('');
  if (s.length > 4) {
    const low = +s.slice(-4);
    return number(s.slice(0, -4)) + '万' + (low ? (low < 1000 ? '零' : '') + number(String(low)) : '');
  }
  return [...s].map((x, i) => +x ? digits[x] + ['', '十', '百', '千'][s.length - i - 1] : '零')
    .join('').replace(/零+$/, '').replace(/零+/g, '零').replace(/^一十/, '十');
}

function normalize(s) {
  return s.normalize('NFKC').toLowerCase().replace(/(?<=\d),(?=\d{3}\b)/g, '')
    .replace(/(\d+(?:\.\d+)?)\s*%/g, '百分之$1').replace(/@(?=[a-z])/g,'at')
    .replace(/\d+(?:\.\d+)*/g, n => n.split('.').map((s,i) => i ? [...s].map(x=>digits[x]).join('') : number(s)).join('点'))
    .replace(/[^\p{L}\p{N}]/gu, '').replace(/[它她]/g, '他').replace(/[地得]/g, '的').replace(/两/g, '二');
}

// Global edit alignment, not a per-phrase search. This disambiguates repeated
// phrases and re-anchors immediately after a skipped word or a misread name.
function matches(text, spoken) {
  const n = text.length, m = spoken.length;
  const cost = Array.from({length:n+1}, () => new Uint16Array(m+1));
  for (let j=0; j<=m; j++) cost[0][j] = j*2;
  for (let i=1; i<=n; i++) {
    cost[i][0] = i*2;
    for (let j=1; j<=m; j++) {
      cost[i][j] = Math.min(cost[i-1][j]+2, cost[i][j-1]+2,
        cost[i-1][j-1]+(text[i-1]===spoken[j-1] ? 0 : 3));
    }
  }
  const anchors = [];
  let i=n, j=m;
  while (i && j) {
    if (text[i-1] === spoken[j-1]) anchors.push([--i,--j]);
    else if (cost[i][j] === cost[i-1][j-1]+3) { i--; j--; }
    else if (cost[i][j] === cost[i-1][j]+2) i--;
    else j--;
  }
  return anchors.reverse();
}

// A CTC peak can arrive before or after the onset of the corresponding word.
// Use the local waveform for the exact attack, including quiet fricatives.
function pauses(levels) {
  const sorted = levels.slice().sort((a,b)=>a-b);
  // MiniMax adds low-level room noise and breaths between sentences. A
  // handful of noisy frames inside a pause must not end it prematurely.
  const floor = Math.max(8, sorted[Math.floor(sorted.length*.9)]-17);
  const gaps = [];
  let start = 0;
  for (let i=0; i<levels.length; i++) {
    if (levels[i] < floor) continue;
    if (levels.slice(i,i+5).filter(x=>x>=floor).length<3 && levels[i]<floor+8) continue;
    if (start && i-start>=7) {
      let attack = i;
      while (attack>Math.max(start+3,i-8) && levels[attack-1]>=floor-5) attack--;
      gaps.push({from:start*10, to:attack*10, duration:(i-start)*10});
    }
    start = i+1;
  }
  return gaps;
}

function align(cues, {ms, levels, tokens}, checked = {}) {
  const offsets = [];
  let text = '', spoken = '';
  for (const cue of cues) {
    offsets.push(text.length);
    text += normalize(cue.text);
  }
  const times = [];
  for (const [t, token] of tokens) {
    const part = normalize(token);
    spoken += part;
    for (let i=0; i<part.length; i++) times.push(t);
  }
  const anchors = [[-1,-1], ...matches(text, spoken), [text.length,spoken.length]];
  const gaps = pauses(levels);
  const starts = [0], diagnostics = [];
  for (let i=1, a=1; i<cues.length; i++) {
    const offset = offsets[i];
    while (anchors[a][0]<offset) a++;
    const [l, left] = anchors[a-1], [r, right] = anchors[a];
    const lo = times[left] ?? 0, hi = times[right] ?? ms;
    // When a name/number was not recognized, interpolate only the unmatched
    // interval, never the rest of this recording. Look for a pause between
    // the preceding and following matched words, not just near the first peak.
    const ratio = (offset-l-1)/Math.max(1, r-l-1);
    // If the text is intact but ASR inserted an interjection or punctuation
    // token, the first matched word of the new cue is still the right anchor.
    const index = r===offset ? right : Math.min(right, left+1+Math.round(ratio*(right-left-1)));
    const before = times[index-1] ?? 0, after = times[index] ?? ms;
    const target = Math.max(before, after-25);
    const options = gaps.filter(g=>g.to>=lo-40 && g.from<=hi+100 && g.to>starts.at(-1)+90);
    const score = g => Math.abs(g.to-target) + Math.max(0, g.from-after, before-g.to)*2
      - Math.min(g.duration, 420)*.55;
    const gap = options.sort((a,b)=>score(a)-score(b))[0];
    const snap = gap && (gap.to>=before+40 && gap.from<=after+80 && gap.to<=after+280 || score(gap)<150);
    const attack = checked[cues[i].offset];
    const time = attack ? attack-30 : snap ? gap.to - 30 : Math.round(Math.max(before+30, target));
    const start = Math.max(starts.at(-1)+80, Math.min(ms-(cues.length-i)*80, time));
    diagnostics.push({i, offset:cues[i].offset, start, reviewed:!!attack, gap:snap ? gap.duration : 0, target:Math.round(target), lo, hi,
      skipped:r-l-1, spoken:spoken.slice(left+1,right), missing:text.slice(l+1,r),
      prev:cues[i-1].text.slice(-15), next:cues[i].text.slice(0,20)});
    starts.push(start);
  }
  if (starts.at(-1)>=ms) throw Error('Too many cues for this recording');
  return {starts, diagnostics, match:(anchors.length-2)/text.length};
}

function generate(cache, partial, local) {
  const book = JSON.parse(require('./book.cjs').buildBook());
  const sheet = path.join(__dirname,'recording-cues.json');
  const previous = fs.existsSync(sheet) ? JSON.parse(fs.readFileSync(sheet,'utf8')) : {};
  const output = {}, report = [];
  const files = book.flatMap(({parts}, c) => parts.map(({key,s},p) => ({key,s,
    file:c===0 && p<2 ? `0-0-${p}.mp3` : `audio/${key}.mp3`})));
  files.push({...files[0], file:'1-0-0.mp3'});
  for (const [index,{key,s,file}] of files.entries()) {
    const digest = hash(fs.readFileSync(path.join(root, file)));
    const input = path.join(cache,digest+'.json');
    if (partial && !fs.existsSync(input)) continue;
    const data = JSON.parse(fs.readFileSync(input, 'utf8'));
    const cues = splitRecording(s);
    const {starts,diagnostics,match} = align(cues,data,reviewed[digest]);
    output[file] = {key, sha256:digest, ms:data.ms, offsets:cues.map(cue=>cue.offset), starts};
    // Verified alternate encodings of this take survive rebuilds even on a
    // computer without the original high-bitrate local cache.
    if (previous[file]?.sha256 === digest && previous[file].local) output[file].local = previous[file].local;
    if (local?.[key] && file.startsWith('audio/')) output[file].local = local[key];
    report.push({index,file,match,diagnostics});
  }
  const details = report.flatMap(x=>x.diagnostics);
  console.log(`${report.length}/${files.length} recordings, ${details.length} transitions, ${details.filter(x=>x.gap||x.reviewed).length} detected or reviewed onsets`);
  fs.writeFileSync(path.join(cache,'audit.json'),JSON.stringify(report));
  const lines = Object.entries(output).map(([file, row]) => `  ${JSON.stringify(file)}:${JSON.stringify(row)}`);
  const json = '{\n'+lines.join(',\n')+'\n}\n';
  fs.writeFileSync(path.join(cache,'recording-cues.json'), json);
  if (!partial) {
    if (details.some(x => !x.reviewed && (!x.gap || x.hi-x.lo>4000 || Math.abs(x.start-x.target)>500))) {
      throw Error('Review unmatched passages in audit.json before rebuilding');
    }
    fs.writeFileSync(sheet, json);
  }
}

if (require.main === module) {
  const pairs = process.argv.find(arg=>arg.startsWith('--local='));
  generate(process.argv[2], process.argv.includes('--partial'), pairs && JSON.parse(fs.readFileSync(pairs.slice(8),'utf8')));
}
module.exports = {align, matches, normalize};
