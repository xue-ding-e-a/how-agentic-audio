// Runs inside the reader module, so changing a title doesn't lose the session's
// AI key or create another player. Only metadata is read to populate the shelf.
const shelf = el('library'), importer = el('importer'), studio = el('studio'), aiPanel = el('aiPanel');
const originalBook = {id:'builtin', title:'How Agentic', kind:'内置录音', chapters:book};
let activeBook = originalBook, dbPromise, chat;
const personalKey = id => 'yuanshan:read:'+id;
const lastBookKey = 'yuanshan:last', chatPref = 'yuanshan:chat';
const localServer = !!$('meta[name="library-server"][content="local"]');
const rangeFor = id => IDBKeyRange.bound([id,0],[id,Number.MAX_SAFE_INTEGER]);
const uid = () => Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8,'0')).join('');

function openShelfDB() {
  if (!dbPromise) dbPromise = new Promise((resolve,reject) => {
    const request = indexedDB.open('yuanshan.library',2);
    request.onupgradeneeded = () => {
      for (const store of ['metadata','books','episodes','narrations','clips']) {
        if (!request.result.objectStoreNames.contains(store)) request.result.createObjectStore(store);
      }
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); dbPromise = null; };
      resolve(db);
    };
  });
  return dbPromise;
}

async function shelfDB(stores, mode, work) {
  try {
    const db = await openShelfDB();
    return await new Promise((resolve,reject) => {
      const tx = db.transaction(stores,mode);
      tx.onabort = () => reject(tx.error);
      let request;
      try { request = work(...stores.map(s => tx.objectStore(s))); }
      catch (e) { tx.abort(); reject(e); return; }
      tx.oncomplete = () => resolve(request?.result);
    });
  } catch (error) {
    throw Error(error?.name === 'QuotaExceededError' ? '浏览器存储空间不足，请释放空间后重试。' : '无法访问书架，请允许此网站使用本地存储。');
  }
}

function statusText(id,text,error=false) {
  const node = el(id);
  node.textContent = text;
  node.toggleAttribute('data-error',error);
}
function makeButton(text, action, detail) {
  const node = document.createElement('button');
  node.textContent = text;
  if (detail) {
    const meta = document.createElement('small');
    meta.textContent = detail;
    node.append(meta);
  }
  node.onclick = action;
  return node;
}
function showDialog(panel) {
  if (!panel.open) panel.showModal();
  panel.querySelector('.libBody').scrollTop = 0;
}
for (const button of document.querySelectorAll('[data-dismiss]')) button.onclick = () => button.closest('dialog').close();

// Freeze the outgoing row at its actual presentation position, even if the
// previous reorder is still settling. Ease the gap shut as the ink disappears.
function retireRow(row) {
  row.inert = true;
  row.setAttribute('aria-hidden','true');
  if (motionOff() || document.hidden || !row.animate) return row.remove();
  const height = row.offsetHeight;
  if (!height) return row.remove();
  const start = getComputedStyle(row).transform;
  const exit = animateView(row,[
    {height:height+'px',opacity:1,transform:start,easing:'cubic-bezier(.32,0,.64,.58)'},
    {height:height*.91+'px',opacity:.15,transform:'translateX(-9px) scale(.978)',offset:.33,easing:'cubic-bezier(.25,.52,.24,1)'},
    {height:'0px',opacity:0,transform:'translateX(-12px) scale(.97)',paddingBlock:'0px',borderBlockWidth:'0px'}
  ],305,'linear');
  const remove = () => row.remove();
  exit.finished.then(remove,remove);
}

// Stop and release the old track *before* changing indexes or history keys.
// Never allow a built-in cue sheet or a paid cache hit to match another book.
const originalFooter = $('#catalogDrawer footer').cloneNode(true);
const originalInfo = el('recordingInfo');
const originalInfoText = originalInfo.textContent;
function activate(source, recordings = new Map()) {
  const next = source.chapters;
  if (!next?.length) throw Error('没有可用内容。');
  cancelScrub();
  stop();
  load?.abort();
  load = primed = null;
  resetCue();
  if (objectURL) {
    audio.removeAttribute('src');
    URL.revokeObjectURL(objectURL);
    objectURL = null;
  }
  const keepVoice = model.value === '3' && source.id === activeBook.id;
  speechAPI.clearCache();
  selection = null;
  activeBook = source;
  book = next;
  edition = source === originalBook ? null : {title:source.title,recordings,
    getClip:(chapter,part) => readClip(source.id,chapter,part,recordings.get(chapter).version)};
  historyKey = edition ? personalKey(source.id) : 'howAiAudio';
  recent = loadPositions();
  const entry = recent[0];
  c = entry ? chapterOf(entry) : 0;
  p = entry?.part || 0;
  resumeAt = 0;
  followCue = true;
  restoredTop = -1;
  indexTracks();
  buildCatalog();
  const footer = $('#catalogDrawer footer');
  if (!edition) footer.replaceWith(originalFooter.cloneNode(true));
  else footer.textContent = `${source.title} · 本地书架`;
  document.documentElement.toggleAttribute('data-edition',!!edition);
  document.title = source.title + ' · 远山听书';
  $('#brand i').textContent = source.title;
  for (const node of document.querySelectorAll('.sheet h2 small')) node.textContent = edition ? '远山听书' : 'HOW AGENTIC';
  originalInfo.textContent = edition ? '点底部播放键朗读原文。在听书设置的「章节音频与下载」中可生成 MP3。已存优先模式会在缺少录音时改用系统语音，不发起付费请求。' : originalInfoText;
  setModel(keepVoice ? '3' : recordings.size ? '4' : edition || readPreference('readerModel') === '2' ? '2' : '0');
  chooseVoice();
  draw();
  restorePosition(entry);
  revealBars();
  ui();
  remember(lastBookKey,JSON.stringify({id:source.id}));
}

async function openBook(id) {
  if (id === activeBook.id) return shelf.close();
  const source = id === originalBook.id ? originalBook : await shelfDB(['books'],'readonly',books => books.get(id));
  if (!source) throw Error('没有找到这本书，可能已在另一个页面移除。');
  activate(source,source === originalBook ? new Map() : await readNarrations(id));
  shelf.close();
}

function manageBooks(enabled) {
  el('manageBooks').setAttribute('aria-pressed',String(enabled));
  el('manageBooks').textContent = enabled ? '完成' : '管理';
  el('bookList').toggleAttribute('data-managing',enabled);
}
el('manageBooks').onclick = () => manageBooks(!el('bookList').hasAttribute('data-managing'));
window.addEventListener('resize',() => shelf.style.removeProperty('--shelf-top'));

let loadingShelf = false;
async function renderShelf() {
  if (loadingShelf) return;
  loadingShelf = true;
  const list = el('bookList');
  statusText('libraryStatus','');
  const items = [];
  try { items.push(...await shelfDB(['metadata'],'readonly',s => s.getAll())); }
  catch (e) { statusText('libraryStatus',e.message,true); }
  finally { loadingShelf = false; }
  shelf.style.removeProperty('--shelf-top');
  list.replaceChildren();
  el('manageBooks').hidden = !items.length;
  if (!items.length) manageBooks(false);
  items.push({...originalBook,count:originalBook.chapters.length});
  for (const item of items) {
    const key = item.id === originalBook.id ? 'howAiAudio' : personalKey(item.id);
    try {
      const saved = JSON.parse(readPreference(key));
      if (Number.isInteger(saved?.[0]) && saved[0] >= 0 && saved[0] < item.count) item.chapter = saved[0]+1;
      item.lastRead = saved?.[4]?.recent?.[0]?.at;
    } catch { /* Malformed progress must not hide a saved book. */ }
  }
  items.sort((a,b) => Number(b.id === activeBook.id)-Number(a.id === activeBook.id) ||
    (b.lastRead || b.created || 0)-(a.lastRead || a.created || 0));
  let builtinRow;
  for (const {id,title,kind,count,chapter} of items) {
    const row = document.createElement('div');
    const progress = id === activeBook.id ? '正在阅读' : chapter ? '读到第 '+chapter+' 章' : '';
    const open = makeButton(title,async () => {
      try { await openBook(id); } catch (e) { statusText('libraryStatus',e.message,true); }
    },[kind,`${count} 章`,progress].filter(Boolean).join(' · '));
    if (id === activeBook.id) open.setAttribute('aria-current','true');
    row.append(open);
    if (id === originalBook.id) builtinRow = row;
    else row.append(makeButton('移除',async () => {
      if (!confirm(`从此浏览器移除《${title}》、已存音频和进度？源文件不受影响。`)) return;
      row.inert = true;
      try {
        await shelfDB(['metadata','books','episodes','narrations','clips'],'readwrite',(meta,books,legacy,voices,clips) => {
          meta.delete(id); books.delete(id); legacy.delete(rangeFor(id));
          voices.delete(rangeFor(id)); clips.delete(rangeFor(id));
        });
        // Anchor the top edge for the rest of this visit. Re-centering the
        // dialog each frame would pull the rows above the deletion down too.
        if (shelf.open && row.isConnected && !shelf.style.getPropertyValue('--shelf-top')) {
          shelf.style.setProperty('--shelf-top',shelf.offsetTop+'px');
        }
        if (id === activeBook.id) {
          activate(originalBook);
          open.removeAttribute('aria-current');
          const current = builtinRow.firstElementChild;
          current.setAttribute('aria-current','true');
          current.querySelector('small').textContent = `${originalBook.kind} · ${book.length} 章 · 正在阅读`;
          // Keep the current ordering until the shelf is reopened. Promoting
          // the built-in book now would shift every intervening row twice.
        }
        for (const suffix of ['',':podcast']) try { localStorage.removeItem(personalKey(id)+suffix); } catch {}
        retireRow(row);
        if (!list.querySelector(':scope > div:not([aria-hidden]) > button+button')) {
          el('manageBooks').hidden = true;
          manageBooks(false);
        }
      } catch (e) { row.inert = false; statusText('libraryStatus',e.message,true); }
    }));
    list.append(row);
  }
  showDialog(shelf);
}
el('openLibrary').onclick = () => { stop(); manageBooks(false); renderShelf(); };

// Chat and speech endpoints have independent credentials and capabilities.
function requireChat(image = false) {
  if (!chat) throw Error(`请先点右上角「AI 设置」，填写接口、${image ? '视觉' : '对话'}模型和密钥。`);
  return chat;
}
{
  const endpoint = el('chatURL'), key = el('chatKey'), discover = el('fetchChatModels');
  const save = el('saveChat'), forget = el('forgetChat');
  const {manual, selected, options} = apiModels;
  const fields = [
    {name:'vision', label:'视觉', list:el('visionModel'), custom:el('visionModelCustom')},
    {name:'model', label:'对话', list:el('chatModel'), custom:el('chatModelCustom')}
  ];
  const values = () => Object.fromEntries(fields.map(({name,list,custom}) => [name,selected(list,custom)]));
  const message = (text,error) => statusText('aiStatus',text,error);
  let saved, catalog;
  function connection() {
    let url;
    try { url = chatAddress(endpoint.value.trim()); } catch {}
    const credential = key.value.trim() || (chat && chat.url === url ? chat.key : '');
    return {url, credential, valid:!!url && /^[!-~]+$/.test(credential)};
  }
  function updateControls() {
    const {url,valid,credential} = connection();
    const ids = values(), count = catalog?.size || 0;
    el('chatProtocol').textContent = url ? documentProtocol(url) : '自动识别接口';
    key.placeholder = chat && chat.url === url ? '已设置 · 可更换' : '粘贴密钥';
    discover.disabled = !valid || lookup.busy;
    discover.textContent = lookup.busy ? '获取中…' : count ? '刷新模型' : '获取模型';
    for (const {list,custom,name,label} of fields) {
      list.disabled = custom.disabled = discover.disabled;
      custom.hidden = list.value !== manual;
      const other = name === 'model' ? '视觉' : '对话';
      list.options[0].text = (name === 'model' ? ids.vision : ids.model) ? `沿用${other}模型` :
        !valid ? '请先填写地址和密钥' : count ? `请选择${label}模型` : '获取模型或手动填写';
    }
    const missing = fields.find(f => f.list.value === manual && !ids[f.name]);
    const invalid = Object.values(ids).some(id => /[\x00-\x1f\x7f]/.test(id) || (credential.length >= 6 && id.includes(credential)));
    save.disabled = discover.disabled || !!missing || invalid || !(ids.model || ids.vision);
    if (!endpoint.value.trim()) message('请填写文档识别服务的接口地址和密钥。');
    else if (!url) message('请填写不含账号、密码或查询参数的 HTTPS 地址。',true);
    else if (!valid) message('请填写 API Key，不含 Bearer 前缀。',!!credential);
    else if (lookup.busy) message('正在读取服务商的模型列表…');
    else if (invalid) message('请检查模型 ID，不要填入密钥。',true);
    else if (missing) message(`请填写${missing.label}模型 ID，或切回下拉选项。`);
    else if (ids.model || ids.vision) message('保存不发起请求，使用 AI 识别时可能计费。');
    else if (count) message(`已获取 ${count} 个模型，请选择支持相应用途的模型。`);
    else message('点「获取模型」，也可在下拉菜单中手动填写 ID。');
  }
  function showModels(preferred = {}) {
    for (const {name,label,list,custom} of fields) {
      const id = preferred[name] || '';
      // On reload, show just the saved selection until the user fetches again.
      const choices = catalog || new Map(id ? [[id,id]] : []);
      options(list,choices,'',`手动填写${label}模型 ID`,id,true);
      custom.value = id;
      if (id && !list.value) list.value = manual;
    }
    updateControls();
  }
  const lookup = apiModels.bindLookup({button:discover, connection, updateControls, message,
    suffix:/\/(?:chat\/completions|responses|messages|models)\/?$/, parse:documentModels, auth:documentHeaders,
    onModels(result) {
      const preferred = values();
      catalog = result;
      showModels(preferred);
      if (!catalog.size) message('未获取到模型，可手动填写模型 ID。');
    }
  });
  function configureChat() {
    saved = chat;
    if (!saved) try {
      const data = JSON.parse(readPreference(chatPref));
      if (data && typeof data.url === 'string' && typeof data.model === 'string' && typeof data.vision === 'string') saved = data;
    } catch {}
    endpoint.value = typeof saved?.address === 'string' ? saved.address : saved?.url || '';
    key.value = '';
    forget.hidden = !saved;
    catalog = chat?.catalog;
    showModels(saved || {});
    showDialog(aiPanel);
  }
  for (const button of document.querySelectorAll('[data-ai]')) button.onclick = configureChat;
  aiPanel.oninput = ({target}) => {
    if (target !== endpoint && target !== key) return updateControls();
    lookup.cancel();
    catalog = null;
    if (target === endpoint) key.value = '';
    showModels(saved && connection().url === saved.url ? saved : {});
  };
  save.onclick = () => {
    updateControls();
    if (save.disabled) return;
    const {url,credential} = connection();
    const settings = {url,address:endpoint.value.trim(),...values()};
    chat = {...settings,key:credential,catalog};
    remember(chatPref,JSON.stringify(settings));
    statusText('importStatus','');
    aiPanel.close();
  };
  forget.onclick = () => {
    chat = null;
    try { localStorage.removeItem(chatPref); } catch {}
    aiPanel.close();
  };
  function clearDraft() {
    lookup.cancel();
    key.value = '';
    saved = catalog = null;
  }
  aiPanel.onclose = () => {
    clearDraft();
    el('scanImages').hidden = !chat;
    for (const button of document.querySelectorAll('[data-ai]')) button.textContent = chat ? 'AI 已配置' : 'AI 设置';
  };
  window.addEventListener('pagehide',clearDraft);
}

// One foreground task at a time. No automatic requests on open, restore, or
// after a failed call. Aborting a dialog also stops subsequent billable calls.
let operation;
async function processBook(panel, work, localOnly = false) {
  if (operation) return;
  const task = operation = new AbortController();
  task.panel = panel;
  const cancel = panel.querySelector('[data-cancel]');
  const locked = panel.querySelectorAll('fieldset,[data-ai],#recordingList button');
  const statusId = panel === importer ? 'importStatus' : 'studioStatus';
  const update = message => { if (!task.signal.aborted) statusText(statusId,message); };
  cancel.onclick = () => task.abort();
  cancel.hidden = false;
  locked.forEach(node => node.disabled = true);
  update('正在处理…');
  try {
    await work(task.signal,update);
  } catch (error) {
    if (!task.signal.aborted) statusText(statusId,error.message || '处理失败，请重试。',true);
  } finally {
    if (task.signal.aborted) statusText(statusId,localOnly ? '已停止。' : '已停止。已发出的请求仍可能计费。');
    locked.forEach(node => node.disabled = false);
    cancel.hidden = true;
    operation = null;
  }
}
window.addEventListener('pagehide',() => {
  operation?.abort(); chat = null; aiPanel.close();
  el('scanImages').hidden = true;
  for (const b of document.querySelectorAll('[data-ai]')) b.textContent = 'AI 设置';
});

// File paths, URLs, unparsed HTML and input bytes never enter IndexedDB.
function importLegacyDoc(file, signal) {
  return new Promise((resolve,reject) => {
    const worker = new Worker(libraryAsset('library-doc.js'));
    const failed = () => finish('');
    const timer = setTimeout(failed,15000);
    function finish(text) {
      clearTimeout(timer);
      worker.terminate();
      signal.removeEventListener('abort',failed);
      if (!text) reject(Error('无法解析此 DOC，请将文件另存为未加密的 DOCX 再导入。'));
      else resolve({title:file.name.slice(0,-4),text,warning:'旧版 DOC 仅提取主文档，请核对特殊字符、脚注和表格。'});
    }
    signal.addEventListener('abort',failed,{once:true});
    worker.onmessage = e => finish(e.data);
    worker.onerror = failed;
    file.arrayBuffer().then(data => { if (!signal.aborted) worker.postMessage(data,[data]); }).catch(failed);
  });
}
async function readArticle(value, signal) {
  let url;
  try { url = new URL(value); } catch {}
  if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password) throw Error('请填写不含登录信息的 HTTP(S) 网址。');
  const opts = {signal,credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',redirect:'error'};
  if (localServer) {
    const response = await fetch('./api/import-url',{...opts,method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url:url.href})});
    const result = await response.json();
    if (!response.ok) throw Error(result.error || '网页导入失败。');
    return extractWeb(result.html);
  }
  try {
    const response = await fetch(url,opts);
    if (!response.ok) throw Error(`网页返回 ${response.status}，请确认网址或改用文件导入。`);
    const type = response.headers.get('content-type') || '';
    if (!/^(?:text\/html|application\/xhtml\+xml)\b/i.test(type)) throw Error('请使用 HTML 网页，文档请下载后从文件导入。');
    const bytes = new Uint8Array(await boundedRead(response,4*1024*1024));
    const encoding = type.match(/charset=["']?([\w-]+)/i)?.[1];
    return extractWeb(encoding ? new TextDecoder(encoding).decode(bytes) : decodeImport(bytes));
  } catch (error) {
    if (error instanceof TypeError) throw Error('网页无法直接读取，请使用本机书架或导入 HTML 文件。可能是跨域限制或链接跳转。');
    throw error;
  }
}

async function readWebBook(value,signal,progress) {
  const urls = [...new Set(value.split('\n').map(s => s.trim()).filter(Boolean))];
  if (!urls.length) throw Error('请输入网页链接。');
  if (urls.length > 30) throw Error('一次最多导入 30 个网页。');
  let title = '', size = 0;
  const pages = [];
  for (const [i,url] of urls.entries()) {
    signal.throwIfAborted();
    progress(`正在提取第 ${i+1} / ${urls.length} 页…`);
    let article;
    try { article = await readArticle(url,signal); }
    catch (e) { throw Error(`第 ${i+1} 页：${e.message}`); }
    if (!i) title = article.title;
    const hasTitle = article.text.startsWith('# ');
    const page = urls.length === 1 || hasTitle ? article.text : `# ${article.title.slice(0,90)}\n${article.text}`;
    size += page.length;
    if (size > 3000000) throw Error('正文超过 300 万字，请分册导入。');
    pages.push(page);
  }
  return {title,text:pages.join('\n')};
}

const sourceForm = el('importSources'), draftForm = el('bookDraft');
let tab = 'file', draft, reviewTimer;
const imagePages = [];
const importHelp = el('importHelp');
function dismissHelp(event) {
  if (importHelp.open && !event.target.closest('#importHelp summary,.importGuide')) importHelp.open = false;
}
importer.addEventListener('click',dismissHelp);
importer.addEventListener('focusin',dismissHelp);
function closeHelp(event) {
  if (!importHelp.open) return;
  event.preventDefault();
  importHelp.open = false;
  importHelp.querySelector('summary').focus();
}
// Handle Escape before the browser turns it into a potentially non-cancelable dialog close.
importer.addEventListener('keydown',event => { if (event.key === 'Escape') closeHelp(event); });
importer.addEventListener('cancel',closeHelp);
function helpTopic() {
  if (!draftForm.hidden) return 'outline';
  if (tab !== 'file') return tab;
  // Reuse the format list for the selected document; only PDFs have a scan action.
  const ext = el('bookFile').files[0]?.name.split('.').pop().toLowerCase();
  const format = [...el('fileTools').querySelectorAll('dt')].find(dt => dt.dataset.ext.split(' ').includes(ext));
  if (!format) return 'file';
  el('guideFormat').textContent = format.textContent;
  el('guideParser').textContent = format.nextElementSibling.textContent;
  return 'text';
}
importHelp.ontoggle = () => {
  if (!importHelp.open) return;
  const topic = helpTopic();
  const guide = importHelp.querySelector('.importGuide');
  for (const section of guide.querySelectorAll('section')) section.hidden = section.id !== topic+'ApiGuide';
  el('fileTools').open = false;
  el('guideDefault').hidden = topic === 'outline';
  const vision = topic === 'file' || topic === 'image';
  const model = chat && (vision ? chat.vision || chat.model : chat.model || chat.vision);
  el('guideModel').textContent = model ? `当前${vision ? '视觉' : '对话'}模型：${model}` : '';
  guide.scrollTop = 0;
};
function updateImportAction() {
  const file = el('bookFile').files[0];
  el('pickedFile').textContent = file?.name || '';
  const size = file && (file.size < 1048576 ? `${Math.ceil(file.size/1024)} KB` : `${(file.size/1048576).toFixed(2)} MB`);
  el('filePrompt').textContent = file ? `${size} · 点击更换文件` : '从文件夹选择文件';
  el('scanPdf').hidden = tab !== 'file' || !/\.pdf$/i.test(file?.name || '');
}
el('bookFile').onchange = () => { statusText('importStatus',''); updateImportAction(); };
for (const button of el('importTabs').children) button.onclick = () => {
  const tabs = [...el('importTabs').children];
  const direction = Math.sign(tabs.indexOf(button)-tabs.findIndex(b => b.dataset.tab === tab));
  if (!direction) return;
  tab = button.dataset.tab;
  for (const b of tabs) b.setAttribute('aria-pressed',String(b === button));
  for (const section of importer.querySelectorAll('[data-source]')) {
    section.hidden = section.dataset.source !== tab;
    if (!section.hidden) revealView(section,direction);
  }
  updateImportAction();
  statusText('importStatus','');
};
const imageList = el('imagePages');
function numberImagePages() {
  for (const [i,page] of imagePages.entries()) {
    const number = `第 ${i+1} 页`;
    page.label.data = number;
    page.row.querySelectorAll('button').forEach((control,j) => {
      control.disabled = j === 0 && !i || j === 1 && i === imagePages.length-1;
      control.setAttribute('aria-label',['上移','下移','移除'][j]+number);
    });
  }
}
function moveImagePage(page,step) {
  const i = imagePages.indexOf(page), other = imagePages[i+step];
  if (i < 0 || !other) return;
  if (!step) {
    imagePages.splice(i,1);
    retireRow(page.row);
  } else {
    // Reuse the decoded thumbnails. Measure just the swapped pair, including
    // any in-flight offset, so repeated taps can reverse the move smoothly.
    const pair = [page.row,other.row];
    const before = pair.map(row => row.getBoundingClientRect().top);
    for (const row of pair) viewAnimations.get(row)?.cancel();
    imagePages[i] = other;
    imagePages[i+step] = page;
    if (step < 0) page.row.after(other.row); else page.row.before(other.row);
    page.row.scrollIntoView({block:'nearest'});
    const offsets = pair.map((row,j) => before[j]-row.getBoundingClientRect().top);
    pair.forEach((row,j) => {
      const dy = offsets[j];
      animateView(row,[
        {transform:`translateY(${dy}px)`,opacity:1},
        {transform:`translate(${j ? 6 : -6}px,${dy*.5}px)`,opacity:j ? .46 : 1,offset:.5},
        {transform:'none',opacity:1}
      ],290,'cubic-bezier(.28,.36,.22,1)');
    });
  }
  numberImagePages();
  statusText('importStatus','');
}
function appendImagePage(page) {
  const row = page.row = document.createElement('div'), img = document.createElement('img');
  img.src = page.thumb; img.alt = '';
  const label = document.createElement('span'), name = document.createElement('small');
  name.textContent = page.file.name;
  page.label = document.createTextNode('');
  label.append(page.label,name);
  row.append(img,label);
  for (const [step,symbol] of [[-1,'↑'],[1,'↓'],[0,'×']]) {
    row.append(makeButton(symbol,() => moveImagePage(page,step)));
  }
  imageList.append(row);
}
el('selectImages').onclick = () => el('imageFiles').click();
el('takePhoto').onclick = () => el('cameraFile').click();
el('imageFiles').onchange = el('cameraFile').onchange = event => {
  const files = [...event.target.files];
  event.target.value = '';
  if (!files.length) return;
  processBook(importer,async (signal,progress) => {
    if (imagePages.length+files.length > 30) throw Error('一次最多导入 30 页，请分册选择。');
    const added = [];
    for (const [i,file] of files.entries()) {
      progress(`正在准备图片 ${i+1} / ${files.length}…`);
      const thumb = await bookPageImage(file,true,signal);
      added.push({file,thumb});
    }
    signal.throwIfAborted();
    imagePages.push(...added);
    added.forEach(appendImagePage);
    numberImagePages();
    imageList.scrollTop = imageList.scrollHeight;
    revealView(imageList);
    progress('');
  },true);
};

// Exactly one page is in flight. Closing the dialog terminates even a busy
// WebAssembly call; completed pages remain attached to the sorted thumbnails.
function scanLocalPage(worker,image,signal) {
  return new Promise((resolve,reject) => {
    const abort = () => finish(null,signal.reason);
    const timeout = setTimeout(() => finish(null,Error('本机识别超时，请缩小图片或重试。')),120000);
    function finish(text,error) {
      clearTimeout(timeout);
      signal.removeEventListener('abort',abort);
      worker.onmessage = worker.onerror = null;
      if (error) reject(error); else resolve(text);
    }
    signal.addEventListener('abort',abort,{once:true});
    worker.onerror = () => finish(null,Error('无法加载本机识别组件，请检查网络或更新浏览器。'));
    worker.onmessage = ({data}) => finish(data.text,data.error && Error(data.error));
    worker.postMessage(image,[image]);
  });
}

function cleanOCR(text) {
  // Tesseract inserts spaces between Chinese words. Preserve English spacing
  // and a chapter/title boundary for the existing local chapter detector.
  return plainLines(text).replace(/([\p{Script=Han}，。！？、；：“”《》（）]) +(?=[\p{Script=Han}，。！？、；：“”《》（）])/gu,'$1')
    .replace(/^(第[一二三四五六七八九十百千万零〇两\d]+[章节卷回篇部])(?=\p{Script=Han}[^。！？\n]{0,32}$)/gmu,'$1 ');
}

async function readImageBook(signal,progress,useAI) {
  if (!imagePages.length) throw Error('请先选择书页图片。');
  const settings = useAI && requireChat(true);
  let profile = 'local';
  if (settings) {
    const model = settings.vision || settings.model;
    profile = JSON.stringify([settings.url,model]);
    const pending = imagePages.filter(page => page.profile !== profile).length;
    if (pending && !confirm(`将按顺序发送 ${pending} 张书页图片至 ${new URL(settings.url).host}，使用 ${model} 识别文字，可能按页计费。继续？`)) return null;
  }
  const lines = [], blanks = [];
  let length = 0, worker;
  try {
    for (const [i,page] of imagePages.entries()) {
      signal.throwIfAborted();
      if (page.profile !== profile) {
        progress(`${useAI ? 'AI' : '本机'}正在识别图片 ${i+1} / ${imagePages.length}…`);
        try {
          const image = await bookPageImage(page.file,false,signal,!useAI);
          signal.throwIfAborted();
          if (useAI) {
            page.text = plainLines(await callBookAI(settings,'scan',image,signal));
          } else {
            worker ??= new Worker(libraryAsset('ocr/library-ocr.js'));
            page.text = cleanOCR(await scanLocalPage(worker,image,signal));
          }
          signal.throwIfAborted();
          page.profile = profile;
        } catch (e) { throw Error(`第 ${i+1} 页：${e.message}`); }
      }
      if (!page.text) blanks.push(i+1);
      else lines.push(page.text);
      length += page.text.length;
      if (length > 3000000) throw Error('正文超过 300 万字，请分册导入。');
    }
  } finally { worker?.terminate(); }
  if (!lines.length) throw Error('未识别到文字，请换用清晰、方向正确的书页图片。');
  const title = lines[0].split('\n',1)[0].replace(/^#{1,3}\s+/,'').slice(0,36);
  return {title,text:lines.join('\n\n'),warning:blanks.length ? `第 ${blanks.join('、')} 页未识别出文字，请核对原件。` : `图片文字由${useAI ? ' AI ' : '本机'}识别，请核对后保存。`};
}
function resetDraft() {
  clearTimeout(reviewTimer);
  draft = null;
  sourceForm.hidden = false;
  draftForm.hidden = true;
  el('draftText').value = el('bookName').value = '';
  el('draftChapters').replaceChildren();
  el('draftChapters').parentElement.open = false;
  statusText('importStatus','');
}
function showImportStep(review) {
  const body = importer.querySelector('.libBody');
  // The source uses flex layout, the draft uses intrinsic height. Measure the
  // old layout before swapping; an 'auto' transition would measure the new one
  // twice on the way back. Read the current frame if the user reverses early.
  const before = body.offsetHeight;
  viewAnimations.get(body)?.cancel();
  if (review) {
    sourceForm.hidden = true;
    draftForm.hidden = false;
  } else resetDraft();
  body.scrollTop = 0;
  const after = body.offsetHeight;
  if (before !== after) animateView(body,[{height:before+'px'},{height:after+'px'}],245);
  revealView(review ? draftForm : sourceForm,review ? 1 : -1);
}
el('resetImport').onclick = () => showImportStep(false);
function clearImport() {
  importHelp.open = false;
  resetDraft();
  for (const id of ['bookFile','imageFiles','cameraFile','bookURL']) el(id).value = '';
  imagePages.length = 0;
  imageList.replaceChildren();
  updateImportAction();
}
importer.onclose = () => {
  if (operation?.panel === importer) operation.abort();
  clearTimeout(reviewTimer);
  afterDismiss(importer,clearImport);
};
el('addBook').onclick = () => { clearImport(); showDialog(importer); };
function reviewDraft() {
  clearTimeout(reviewTimer);
  const prepared = prepareText(el('draftText').value);
  const chapters = makeChapters(prepared,el('bookName').value.trim() || '正文',draft.ai);
  const list = el('draftChapters');
  list.replaceChildren();
  for (const ch of chapters) {
    const node = document.createElement('li');
    node.textContent = ch.title;
    list.append(node);
  }
  el('draftInfo').textContent = `${draft.ai ? 'AI 辅助分章' : '本地分章'} · ${chapters.length} 章 · ${el('draftText').value.length.toLocaleString()} 字符`;
  return {prepared,chapters};
}
el('draftText').oninput = el('bookName').oninput = event => {
  if (event.target === el('draftText')) draft.ai = null;
  clearTimeout(reviewTimer);
  reviewTimer = setTimeout(() => {
    try { reviewDraft(); statusText('importStatus',''); }
    catch (e) { statusText('importStatus',e.message,true); }
  },250);
};
const extractSource = scan => processBook(importer,async (signal,progress) => {
  let data, kind;
  if (tab === 'file') {
    const file = el('bookFile').files[0];
    if (!file) throw Error('请先选择文件。');
    kind = file.name.split('.').pop().toUpperCase();
    if (file.size > 50*1024*1024) throw Error('文件超过 50 MB，请分册导入。');
    let ocr;
    if (kind === 'PDF' && scan) {
      const settings = requireChat(true);
      let approved = false;
      ocr = async (image,page,total) => {
        if (!approved) approved = confirm(`这份 PDF 共 ${total} 页。将从第 ${page} 页开始，向所选模型逐页发送疑似扫描页的图片，最多 ${total-page+1} 次，可能计费。继续？`);
        if (!approved) throw Error('未发送扫描页。点「提取图书」可只导入文字层。');
        return callBookAI(settings,'scan',image,signal);
      };
    }
    data = kind === 'DOC' ? await importLegacyDoc(file,signal) : await extractFile(file,{signal,progress,ocr});
  } else if (tab === 'url') {
    kind = '网页';
    data = await readWebBook(el('bookURL').value,signal,progress);
  } else if (tab === 'image') {
    kind = '图片';
    data = await readImageBook(signal,progress,scan);
    if (!data) return progress('已取消，未发送图片。');
  }
  signal.throwIfAborted();
  draft = {kind};
  el('draftText').value = data.text;
  el('bookName').value = data.title.slice(0,100);
  el('draftWarning').textContent = data.warning || '';
  reviewDraft();
  progress('');
  // The stop button must not contribute to the intrinsic height of the draft.
  importer.querySelector('[data-cancel]').hidden = true;
  showImportStep(true);
},!scan);
el('extractBook').onclick = () => extractSource(false);
el('scanPdf').onclick = el('scanImages').onclick = () => extractSource(true);
el('identifyBook').onclick = () => processBook(importer, async (signal,progress) => {
  const settings = requireChat(), sample = outlineSample(reviewDraft().prepared);
  progress('正在识别书名与目录…');
  const value = await callBookAI(settings,'outline',sample,signal);
  signal.throwIfAborted();
  draft.ai = readOutline(value,sample);
  if (draft.ai.title) el('bookName').value = draft.ai.title;
  reviewDraft();
  el('draftChapters').parentElement.open = true;
  progress('已合并 AI 目录，原文未改动。');
});
el('saveBook').onclick = async () => {
  if (operation || draftForm.disabled) return;
  draftForm.disabled = true;
  try {
    const title = el('bookName').value.trim();
    if (!title) throw Error('请填写书名。');
    const {chapters} = reviewDraft();
    const meta = {id:uid(),title,kind:draft.kind,created:Date.now(),count:chapters.length};
    const source = {...meta,chapters};
    await shelfDB(['metadata','books'],'readwrite',(metadata,books) => {
      metadata.add(meta,meta.id); books.add(source,meta.id);
    });
    activate(source);
    importer.close(); shelf.close();
    ui('已保存到本机 · 点左上角 ⇄ 切换电子书','notice');
  } catch (e) { statusText('importStatus',e.message,true); }
  finally { draftForm.disabled = false; }
};

try {
  const last = JSON.parse(readPreference(lastBookKey));
  if (last?.id && last.id !== originalBook.id) {
    // Do not accept playback commands while an asynchronous restore is pending.
    const reader = $('.reader');
    reader.inert = true;
    openBook(last.id).catch(e => ui(e.message,'error')).finally(() => reader.inert = false);
  }
} catch {}
