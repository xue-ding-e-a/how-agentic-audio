// The shelf is immutable after import. Store audio separately by book,
// chapter and part, not as a replacement for the text or its reading history.
const audioChapter = el('audioChapter');
const chapterMeta = i => edition?.recordings.get(i);
const complete = i => !edition || chapterMeta(i)?.count === book[i].parts.length;
const megabytes = bytes => (bytes/1048576).toFixed(1)+' MB';

async function readNarrations(id) {
  const rows = await shelfDB(['narrations'],'readonly',store => store.getAll(rangeFor(id)));
  return new Map(rows.map(item => [item.chapter,item]));
}
async function readClip(id,chapter,part,version) {
  const saved = await shelfDB(['clips'],'readonly',store => store.get([id,chapter,part]));
  if (saved?.version !== version || !saved.blob?.size) throw Error('录音已变更，请从书架重新打开此书。');
  return saved.blob;
}
async function saveClip(source,chapter,part,blob,profile,signal) {
  const previous = chapterMeta(chapter);
  const meta = {chapter,count:part+1,profile,voice:speechAPI.voice,
    bytes:(previous?.bytes || 0)+blob.size, version:previous?.version || uid()};
  signal.throwIfAborted();
  // Commit the blob and the progress marker together. Never overwrite another
  // tab's recording or recreate clips for a book removed during synthesis.
  await shelfDB(['metadata','narrations','clips'],'readwrite',(books,narrations,clips) => {
    const exists = books.count(source.id), stored = narrations.get([source.id,chapter]);
    stored.onsuccess = () => {
      if (!exists.result || stored.result?.version !== previous?.version || (stored.result?.count || 0) !== part) {
        return narrations.transaction.abort();
      }
      clips.add({blob,version:meta.version},[source.id,chapter,part]);
      narrations.put(meta,[source.id,chapter]);
    };
  });
  if (activeBook === source) edition.recordings.set(chapter,meta);
}

function describeAudio() {
  const i = Number(audioChapter.value), meta = chapterMeta(i), parts = book[i].parts;
  const ready = complete(i), label = !edition ? '内置录音' : meta ?
    `已存 ${meta.count}/${parts.length} 段 · ${megabytes(meta.bytes)} · ${meta.voice}` : '使用设备语音，无需密钥';
  el('listenSource').textContent = label + (meta && !ready ? '。未生成的部分用系统朗读。' : '');
  el('listenNow').textContent = !edition ? '播放内置录音' : meta ? '播放已存音频' : '直接朗读原文';
  el('savedActions').hidden = !ready && !meta;
  el('clearChapter').hidden = !meta;
  el('downloadChapter').hidden = !ready;
  el('downloadChapter').textContent = !edition && i === 0 ? '下载本章分段 MP3（ZIP）' : '下载本章 MP3';
  el('renderOptions').hidden = !edition;
  if (!edition) return;
  const profile = speechAPI.profile;
  const mismatch = meta && profile && profile !== meta.profile;
  el('configureSpeech').textContent = profile ? '更换声音' : '设置语音 API';
  el('renderHint').textContent = !profile ? '系统朗读不能导出。要保存 MP3，请配置语音合成接口，无需对话模型。' :
    mismatch && !ready ? '音色与已存录音不同。请切回原设置续生成，或先清除本章音频。' :
    `音色：${speechAPI.voice}。生成时逐段发送原文，可能计费。上方播放键只用已存音频或系统语音，切换后会清除密钥。`;
  el('renderChapter').hidden = ready || !profile;
  el('renderChapter').disabled = !!mismatch;
  el('renderChapter').textContent = meta ? '继续生成本章 MP3' : '生成本章 MP3';
  const missing = book.filter((_,index) => !complete(index)).length;
  el('renderBook').hidden = !profile || !missing || book.length < 2;
  el('renderBook').textContent = `生成全书缺失音频（${missing} 章）`;
}

function recordingTotal() {
  const bytes = [...edition.recordings.values()].reduce((sum,v) => sum+v.bytes,0);
  return `本书已存 · ${megabytes(bytes)}`;
}
function listRecordings() {
  const list = el('recordingList');
  list.replaceChildren();
  if (!edition?.recordings.size) return;
  const heading = document.createElement('h3');
  const all = [...edition.recordings.values()].sort((a,b) => a.chapter-b.chapter);
  heading.textContent = recordingTotal();
  list.append(heading);
  for (const {chapter:i,count,bytes} of all) {
    const row = document.createElement('div');
    row.dataset.chapter = i;
    row.append(makeButton(book[i].title,() => {
      audioChapter.value = String(i);
      audioChapter.onchange();
      studio.querySelector('.libBody').scrollTo({top:0,behavior:motionOff()?'instant':'smooth'});
    },`${count}/${book[i].parts.length} 段 · ${megabytes(bytes)}`));
    list.append(row);
  }
}

el('manageAudio').onclick = () => {
  stop();
  closeDrawer();
  statusText('studioStatus','');
  el('audioBookTitle').textContent = activeBook.title;
  audioChapter.replaceChildren();
  book.forEach((ch,i) => audioChapter.add(new Option(ch.title,i)));
  audioChapter.value = String(c);
  describeAudio(); listRecordings(); showDialog(studio);
};
studio.onclose = () => { if (operation?.panel === studio) operation.abort(); };
audioChapter.onchange = () => {
  statusText('studioStatus','');
  describeAudio();
  revealView(el('listenSource'));
};
el('configureSpeech').onclick = () => speechAPI.open();
el('apiSettings').addEventListener('close',() => {
  if (studio.open) { statusText('studioStatus',''); describeAudio(); }
});
el('listenNow').onclick = () => {
  const i = Number(audioChapter.value);
  studio.close();
  // This one-tap path is deliberately never billable, even if the user just
  // generated one chapter and listening continues past its last saved clip.
  const next = !edition ? '0' : edition.recordings.size ? '4' : '2';
  if (model.value !== next) { setModel(next); selectSound(); }
  if (i !== c || finished) {
    const entry = historyFor(i);
    if (entry && !entry.finished) go(i,entry.part,false,true,entry.offset,{...entry,browsing:false});
    else go(i,0,false);
  }
  revealBars(); run();
};
el('clearChapter').onclick = async () => {
  const i = Number(audioChapter.value), source = activeBook;
  if (!confirm(`清除「${book[i].title}」的本地音频？保留原文和阅读进度。`)) return;
  try {
    await shelfDB(['narrations','clips'],'readwrite',(meta,clips) => {
      meta.delete([source.id,i]);
      clips.delete(IDBKeyRange.bound([source.id,i,0],[source.id,i,Number.MAX_SAFE_INTEGER]));
    });
    if (activeBook !== source) return;
    edition.recordings.delete(i);
    speechAPI.clearCache();
    setModel(model.value); selectSound();
    statusText('studioStatus','本章音频已清除。');
    describeAudio();
    const row = $(`#recordingList [data-chapter="${i}"]`), heading = $('#recordingList h3');
    if (row) retireRow(row);
    if (heading) {
      if (edition.recordings.size) heading.textContent = recordingTotal();
      else heading.remove();
    }
  } catch (error) { statusText('studioStatus',error.message,true); }
};

function renderNarration(batch) {
  return processBook(studio,async (signal,progress) => {
    const profile = speechAPI.profile, source = activeBook;
    if (!profile) throw Error('请先配置语音 API。');
    const chapters = batch ? book.map((_,i) => i).filter(i => !complete(i)) : [Number(audioChapter.value)];
    let calls = 0, characters = 0;
    for (const i of chapters) {
      const prev = chapterMeta(i);
      if (prev && prev.profile !== profile) throw Error(`「${book[i].title}」已有其他音色的部分录音。请切回原设置，或先清除该章音频。`);
      const todo = book[i].parts.slice(prev?.count || 0);
      calls += todo.length;
      characters += todo.reduce((sum,t) => sum+t.s.length,0);
    }
    if (!calls) return progress('录音已完成。');
    if (!confirm(`将用「${speechAPI.voice}」朗读 ${chapters.length} 章原文，共 ${characters.toLocaleString()} 字符，最多调用 ${calls} 次语音接口，可能计费。音频会占用设备空间。继续？`)) return progress('');
    let done = 0;
    try {
      for (const i of chapters) {
        const parts = book[i].parts;
        for (let j = chapterMeta(i)?.count || 0; j < parts.length; j++) {
          signal.throwIfAborted();
          if (activeBook !== source || speechAPI.profile !== profile || !studio.open) throw Error('设置已改变，生成已停止。');
          progress(`正在合成 ${done+1}/${calls} · 第 ${i+1} 章 第 ${j+1} 段`);
          const response = await speechAPI.request(selection,starts[i]+j,signal);
          const blob = await response.blob();
          await mp3Payload(blob);
          await saveClip(source,i,j,blob,profile,signal);
          done++;
        }
      }
      progress('音频已保存，可以播放或下载。');
    } finally {
      if (source === activeBook && done) {
        // Make saved-first available in the picker without interrupting
        // another batch: switching sources also clears the session API key.
        setModel(model.value);
        if (studio.open) { describeAudio(); listRecordings(); }
      }
    }
  });
}
el('renderChapter').onclick = () => renderNarration(false);
el('renderBook').onclick = () => renderNarration(true);

el('downloadChapter').onclick = () => processBook(studio,async (signal,progress) => {
  const i = Number(audioChapter.value), source = activeBook, chapter = book[i];
  if (!complete(i)) throw Error('请先生成完整章节。');
  const raw = [], frames = [], formats = new Set();
  let size = 0;
  for (let j = 0; j < chapter.parts.length; j++) {
    signal.throwIfAborted();
    progress(`正在整理音频 · ${j+1}/${chapter.parts.length}`);
    const blob = edition ? await edition.getClip(i,j) : await (await requestAudio({model:0},starts[i]+j,signal)).blob();
    size += blob.size;
    if (size > 160*1024*1024) throw Error('本章超过 160 MB，建议在书架内分段收听。');
    const payload = await mp3Payload(blob);
    formats.add(payload.format);
    raw.push(blob); frames.push(payload.blob);
  }
  let file, ext;
  if (formats.size === 1) {
    file = new Blob(frames,{type:'audio/mpeg'}); ext = 'mp3';
  } else {
    // E.g. the two preface samples use a different sample rate. Preserve all
    // original clips rather than exporting an invalid mixed-format stream.
    const {zipSync} = await import(libraryAsset('fflate.mjs'));
    const entries = {};
    for (const [n,clip] of raw.entries()) {
      signal.throwIfAborted();
      entries[String(n+1).padStart(3,'0')+'.mp3'] = new Uint8Array(await clip.arrayBuffer());
    }
    file = new Blob([zipSync(entries,{level:0})],{type:'application/zip'}); ext = 'zip';
  }
  signal.throwIfAborted();
  const a = document.createElement('a');
  const label = `${String(i+1).padStart(2,'0')} - ${source.title.slice(0,30)} - ${chapter.title}`;
  a.download = label.replace(/[\\/:*?"<>|\x00-\x1f]/g,'-').slice(0,74)+'.'+ext;
  a.href = URL.createObjectURL(file);
  studio.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href),60000);
  progress(ext === 'mp3' ? '已发起本章 MP3 下载。' : '录音参数不同，已改为下载分段 MP3 压缩包。');
});
