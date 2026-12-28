// MP3 endpoints often include an ID3 tag and a per-clip Xing/Info duration.
// Keep only whole Layer III frames so the first clip cannot truncate playback
// of a downloaded chapter. Never concatenate streams with incompatible rates.
export async function mp3Payload(blob) {
  const data = new Uint8Array(await blob.arrayBuffer());
  const tag = (at,s) => [...s].every((ch,i) => data[at+i] === ch.charCodeAt(0));
  const invalid = () => Error('音频不是完整的 MP3，请检查语音接口。');
  let p = 0, end = data.length;
  while (tag(p,'ID3')) {
    if (p+10 > end) throw invalid();
    const length = data.subarray(p+6,p+10).reduce((n,b) => 128*n+(b&127),0);
    p += length + 10 + (data[p+3] === 4 && (data[p+5] & 16) ? 10 : 0);
  }
  if (end >= 128 && tag(end-128,'TAG')) end -= 128;
  let first = p, format = '', frames = 0;
  const mpeg1 = [0,32,40,48,56,64,80,96,112,128,160,192,224,256,320];
  const mpeg2 = [0,8,16,24,32,40,48,56,64,80,96,112,128,144,160];
  while (p < end) {
    if (data[p] === 0 && !data.subarray(p).some(Boolean)) { end = p; break; }
    if (p+4 > end || data[p] !== 255 || (data[p+1] & 0xe6) !== 0xe2) throw invalid();
    const version = (data[p+1] >> 3) & 3, mono = (data[p+3] >> 6) === 3;
    const rate = [44100,48000,32000][(data[p+2] >> 2) & 3] / [4,0,2,1][version];
    const kbps = (version === 3 ? mpeg1 : mpeg2)[data[p+2] >> 4];
    if (version === 1 || !rate || !kbps) throw invalid();
    const bytes = Math.floor((version === 3 ? 144000 : 72000)*kbps/rate) + ((data[p+2]>>1)&1);
    if (p+bytes > end) throw invalid();
    const name = `${rate}:${mono ? 1 : 2}`;
    if (format && name !== format) throw invalid();
    format = name;
    const side = version === 3 ? mono ? 17 : 32 : mono ? 9 : 17;
    const offset = p+4+side+(data[p+1]&1 ? 0 : 2);
    if (p === first && (tag(offset,'Info') || tag(offset,'Xing') || tag(p+36,'VBRI'))) first += bytes;
    else frames++;
    p += bytes;
  }
  if (!frames) throw invalid();
  return {format,frames,blob:blob.slice(first,end,'audio/mpeg')};
}
