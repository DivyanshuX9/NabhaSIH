const fs = require('fs');
const path = require('path');
const { createWorker } = require('tesseract.js');

const DEFAULT_LANG_PATH = path.resolve(__dirname, '..');

async function extractText(imageBuffer, options = {}) {
  if (!imageBuffer || !Buffer.isBuffer(imageBuffer) || imageBuffer.length === 0) {
    throw new Error('Valid image buffer is required for OCR');
  }

  const langPath = options.langPath || DEFAULT_LANG_PATH;
  const lang = options.lang || 'eng';
  const trainedDataFile = path.join(langPath, `${lang}.traineddata`);

  if (!fs.existsSync(trainedDataFile)) {
    throw new Error(`Offline OCR traineddata file missing at ${trainedDataFile}`);
  }

  let worker = null;
  try {
    worker = await createWorker(lang, 1, {
      langPath,
      gzip: false,
      cacheMethod: 'none',
      logger: options.logger || (() => {}),
      errorHandler: (err) => {
        if (options.onError) {
          options.onError(err);
        }
      }
    });

    const result = await worker.recognize(imageBuffer);
    const text = result && result.data && typeof result.data.text === 'string'
      ? result.data.text.trim()
      : '';
    return text;
  } catch (error) {
    throw new Error(`OCR extraction failed: ${error.message}`);
  } finally {
    if (worker) {
      try {
        await worker.terminate();
      } catch (terminateError) {
        console.error('OCR worker termination error:', terminateError.message);
      }
    }
  }
}

module.exports = {
  extractText,
  DEFAULT_LANG_PATH
};
