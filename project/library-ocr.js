// Dedicated worker for one import. Only packaged assets are fetched; page
// bytes live in the worker and Tesseract's in-memory filesystem, never a URL.
'use strict';

async function language(name) {
  const response = await fetch(`${name}.traineddata.gz`);
  if (!response.ok) throw Error('Missing OCR language');
  const bytes = new Uint8Array(await response.arrayBuffer());
  // Some static hosts serve .gz with Content-Encoding: gzip (already decoded).
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return bytes;
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function start() {
  importScripts('tesseract-core-simd-lstm.js');
  const [core, chinese, english] = await Promise.all([TesseractCore(), language('chi_sim'), language('eng')]);
  core.FS.writeFile('/chi_sim.traineddata',chinese);
  core.FS.writeFile('/eng.traineddata',english);
  const api = new core.TessBaseAPI();
  if (api.Init(null,'chi_sim+eng',1) !== 0) throw Error('OCR init failed');
  api.SetPageSegMode(6); // One block of printed text, including single-line crops.
  core.FS.unlink('/chi_sim.traineddata');
  core.FS.unlink('/eng.traineddata');
  return {core,api};
}

let engine;
self.onmessage = async ({data}) => {
  try {
    engine ??= await start();
    const {core,api} = engine;
    core.FS.writeFile('/input',new Uint8Array(data));
    try {
      if (api.SetImageFile() !== 0) throw Error('Invalid page');
      self.postMessage({text:api.GetUTF8Text()});
    } finally {
      api.Clear();
      core.FS.unlink('/input');
    }
  } catch {
    self.postMessage({error:engine ? '本机识别失败，请换一张清晰的书页。' : '本机识别组件加载失败，请检查网络或使用新版浏览器重试。'});
  }
};
