// Classic worker: keep legacy OLE parsing off the UI thread. Word 97–2003
// stores the main story in discontiguous pieces indexed by CP in the CLX.
importScripts('./cfb.min.js');
function mainStory(buffer) {
  const bytes = new Uint8Array(buffer);
  if (![208,207,17,224,161,177,26,225].every((n,i) => bytes[i] === n)) throw Error();
  const file = CFB.read(bytes,{type:'array'});
  const stream = name => new Uint8Array(CFB.find(file,name).content);
  const word = stream('WordDocument'), fib = new DataView(word.buffer);
  const flags = fib.getUint16(10,true);
  if (fib.getUint16(0,true) !== 0xa5ec || (flags & 0x8100) || fib.getUint16(2,true) < 0xc1) throw Error();
  const table = stream(flags & 0x200 ? '1Table' : '0Table');
  const view = new DataView(table.buffer), count = fib.getUint32(76,true);
  let cursor = fib.getUint32(418,true);
  const end = cursor + fib.getUint32(422,true);
  if (end > table.length || count > 3000000) throw Error();
  while (cursor < end && table[cursor] === 1) cursor += 3 + view.getUint16(cursor+1,true);
  if (table[cursor] !== 2) throw Error();
  const length = view.getUint32(cursor+1,true), n = (length-4)/12;
  cursor += 5;
  if (!Number.isInteger(n) || n < 1 || n > 250000 || cursor+length > end) throw Error();
  const utf16 = new TextDecoder('utf-16le'), ansi = new TextDecoder('windows-1252');
  let text = '';
  for (let i = 0; i < n; i++) {
    const start = view.getUint32(cursor+4*i,true);
    if (start >= count) break;
    const size = Math.min(count,view.getUint32(cursor+4*i+4,true)) - start;
    const fc = view.getUint32(cursor+4*(n+1)+8*i+2,true);
    const narrow = fc & 0x40000000;
    const offset = narrow ? (fc & 0x3fffffff) >>> 1 : fc;
    const last = offset + size*(narrow ? 1 : 2);
    if (size < 0 || start !== text.length || last > word.length) throw Error();
    text += (narrow ? ansi : utf16).decode(word.subarray(offset,last));
  }
  if (text.length !== count) throw Error();
  return text.replace(/\x13[^\x13-\x15]*[\x14\x15]/g,'').replace(/[\x07\x0b-\x0d]/g,'\n')
    .replace(/[\x00-\x08\x0e-\x1f]/g,'').trim();
}
self.onmessage = ({data}) => {
  try { self.postMessage(mainStory(data)); } catch { self.postMessage(''); }
};
