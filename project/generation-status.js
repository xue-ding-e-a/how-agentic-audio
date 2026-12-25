// The chapter meter is independent of the seek thumb and the playback chapter.
const generationMeter = el('generationMeter');
const generationProgress = el('generationProgress');
const generationLabel = el('generationLabel');
const generationBytes = el('generationBytes');
const generationPart = el('generationPart');
let playerMessage, playerPhase, cacheMessage, cachePhase, rateTimer;
let generated = 0;

function newTransfer(index) {
  return {index, bytes:0, total:0, samples:[{time:performance.now(), bytes:0}]};
}

// Observe the existing stream (including blob fallback) without a second fetch
// or a second reader. A stream generally has no known final size.
function measureAudio(response, transfer) {
  if (!transfer || !response.body || !window.TransformStream) return response;
  const length = Number(response.headers.get('Content-Length'));
  if (!response.headers.has('Content-Encoding') && Number.isSafeInteger(length) && length > 0) transfer.total = length;
  const body = response.body.pipeThrough(new TransformStream({
    transform(chunk, controller) {
      controller.enqueue(chunk);
      transfer.bytes += chunk.byteLength;
      if (transfer === load?.transfer || transfer === queue?.transfer) paintTransfer();
    }
  }));
  return new Response(body, {headers:response.headers});
}

// Sample cumulative counters over the last second, not since the start of the
// chapter. The timer also advances the window when no new packets arrive.
function transferSpeed({samples, bytes}) {
  const time = performance.now();
  if (time - samples.at(-1).time >= 250) samples.push({time, bytes});
  while (samples.length > 1 && time - samples[1].time >= 1000) samples.shift();
  if (samples.length < 2) return '';
  const first = samples[0], last = samples.at(-1);
  const rate = (last.bytes - first.bytes) * 1000 / (last.time - first.time);
  if (rate >= 1048576) return `${(rate / 1048576).toFixed(2)} MB/s`;
  if (rate > 0 && rate < 1024) return `${Math.round(rate)} B/s`;
  return `${(rate / 1024).toFixed(1)} KB/s`;
}

function paintTransfer() {
  const foreground = generationChapter() === c && !selection.ready.has(current()) ? load?.transfer : null;
  const caching = cacheMessage && cachePhase === 'busy';
  const background = caching && queue?.transfer?.index === selection.generationIndex &&
    !selection.ready.has(selection.generationIndex) && queue?.transfer;
  // A player waiting on a shared request has no bytes of its own. Never add
  // duplicate counters or measure the cached copy after the request finishes.
  const transfer = foreground?.bytes ? foreground : background || foreground;
  generationMeter.toggleAttribute('data-loading', !!(foreground || caching));
  if (transfer?.bytes && !rateTimer) rateTimer = setInterval(paintTransfer, 250);
  if (!transfer?.bytes && rateTimer) { clearInterval(rateTimer); rateTimer = null; }
  const speed = transfer?.bytes ? transferSpeed(transfer) : '';
  const text = speed ? `加载速率 ${speed}` : '';
  if (generationBytes.textContent !== text) {
    generationBytes.hidden = !text;
    generationBytes.textContent = text;
  }

  // Only a known MP3 length can contribute a fraction of one paragraph.
  // For open-ended TTS keep the completed portion and mark its leading edge.
  const known = transfer?.total > 0 && transfer.bytes <= transfer.total;
  const fraction = known ? transfer.bytes / transfer.total : 0;
  generationMeter.toggleAttribute('data-streaming', !!transfer && !known);
  if (generationProgress.value !== generated + fraction) generationProgress.value = generated + fraction;
  const part = known ? `本段 ${Math.floor(fraction * 100)}%` : '';
  if (generationPart.textContent !== part) generationPart.textContent = part;
}

function renderStatus(msg, phase) {
  playerMessage = msg;
  playerPhase = phase;
  paintStatus();
}

function queueStatus(message, phase = 'busy') {
  cacheMessage = message;
  cachePhase = phase;
  if (queue && (!message || phase !== 'busy')) queue.transfer = null;
  cacheInfo.dataset.state = message ? phase : '';
  if (selection) paintStatus();
}

function paintStatus() {
  let msg = playerMessage, phase = playerPhase;
  // The button conveys playback state. Only show independent queue updates
  // when there is no loading, retry or error message from the player.
  if (!msg && cacheMessage) {
    msg = cacheMessage;
    phase = cachePhase;
  } else if (!msg && !phase) {
    const system = selection.model === 2;
    const ready = !system && selection.ready.has(current());
    msg = system ? '浏览器中文朗读' : ready ? '本段已就绪' : '本段待生成';
    phase = ready ? 'ready' : 'idle';
  }
  status.dataset.phase = phase || 'idle';
  if (status.textContent !== msg) status.textContent = msg;
  paintGeneration();
  paintTransfer();
}

function generationChapter() {
  return tracks[selection.generationIndex]?.chapter ?? c;
}

function paintGeneration() {
  const s = selection;
  generationMeter.hidden = s.model === 2;
  if (generationMeter.hidden) return;
  // Mirror the queue's forward pass, including cached chapters and wrap-around.
  // At 100% keep the last generated chapter rather than jumping back to playback.
  if (s.generationIndex != null && s.ready.size < tracks.length) {
    while (s.ready.has(s.generationIndex)) s.generationIndex = (s.generationIndex + 1) % tracks.length;
  }
  const chapter = generationChapter();
  const {id, title, parts} = book[chapter];
  const name = id === 'part02' ? '下篇导读' : title.match(/^第\s*\d+\s*章/)?.[0] || title;
  generated = readyInChapter(chapter);
  const total = parts.length;
  const label = `${name} · 已生成 ${generated}/${total}`;
  if (generationLabel.textContent === label) return;
  generationProgress.max = total;
  generationProgress.value = generated;
  generationMeter.style.setProperty('--completed', `${generated * 100 / total}%`);
  generationProgress.setAttribute('aria-label', `${name}音频生成进度`);
  generationProgress.setAttribute('aria-valuetext', `${name}共 ${total} 段，已生成 ${generated} 段`);
  generationLabel.textContent = label;
}
