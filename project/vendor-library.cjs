// Pages serves the repository root. Copy browser assets only, without pruning
// the destination or bundling them into the startup path of the reader.
const fs = require('node:fs');
const path = require('node:path');

module.exports = function vendorLibrary() {
  const root = path.resolve(__dirname, '../library-vendor');
  const pdf = path.dirname(require.resolve('pdfjs-dist/package.json'));
  const zip = path.resolve(path.dirname(require.resolve('fflate')), '..');
  function copy(pkg, from, to = from) {
    const target = path.join(root, to);
    fs.mkdirSync(path.dirname(target), {recursive: true});
    fs.copyFileSync(path.join(pkg, from), target);
  }
  copy(zip, 'esm/browser.js', 'fflate.mjs');
  copy(zip, 'LICENSE', 'LICENSE-fflate');
  // The OCR worker, core and language data share a directory on both Pages
  // and localhost. Only the LSTM engine and compact integer models are needed.
  const tess = path.dirname(require.resolve('tesseract.js-core/package.json'));
  copy(__dirname, 'library-ocr.js', 'ocr/library-ocr.js');
  for (const ext of ['js', 'wasm']) {
    const file = `tesseract-core-simd-lstm.${ext}`;
    copy(tess, file, `ocr/${file}`);
  }
  copy(tess, 'LICENSE', 'ocr/LICENSE-tesseract');
  for (const lang of ['chi_sim', 'eng']) {
    const pkg = path.dirname(require.resolve(`@tesseract.js-data/${lang}/package.json`));
    copy(pkg, `4.0.0_best_int/${lang}.traineddata.gz`, `ocr/${lang}.traineddata.gz`);
  }
  copy(pdf, 'legacy/build/pdf.min.mjs', 'pdf.min.mjs');
  copy(pdf, 'legacy/build/pdf.worker.min.mjs', 'pdf.worker.min.mjs');
  copy(pdf, 'LICENSE', 'LICENSE-pdfjs');
  // Packed CMaps (including GB and CNS), standard fonts and scan codecs are
  // fetched individually by the worker only if a document requires them.
  for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
    for (const name of fs.readdirSync(path.join(pdf, dir))) {
      if (/^(?:LICENSE|.*\.(?:bcmap|pfb|ttf|wasm|icc)$|openjpeg_nowasm_fallback\.js$)/.test(name)) {
        copy(pdf, path.join(dir, name));
      }
    }
  }
};
