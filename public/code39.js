// Code 39 barcode helper shared by labels and receipts.
// The clean alphabet has no characters that Code 39 cannot hold.
const CODE39 = {
  0: '101001101101', 1: '110100101011', 2: '101100101011', 3: '110110010101', 4: '101001101011',
  5: '110100110101', 6: '101100110101', 7: '101001011011', 8: '110100101101', 9: '101100101101',
  A: '110101001011', B: '101101001011', C: '110110100101', D: '101011001011', E: '110101100101',
  F: '101101100101', G: '101010011011', H: '110101001101', I: '101101001101', J: '101011001101',
  K: '110101010011', L: '101101010011', M: '110110101001', N: '101011010011', O: '110101101001',
  P: '101101101001', Q: '101010110011', R: '110101011001', S: '101101011001', T: '101011011001',
  U: '110010101011', V: '100110101011', W: '110011010101', X: '100101101011', Y: '110010110101',
  Z: '100110110101', '-': '100101011011', '.': '110010101101', ' ': '100110101101', '*': '100101101101',
};

// A real Code 39 SVG: start/stop bars, wide/narrow bars and a white quiet zone on both sides.
export function barcodeSvg(value, opts = {}) {
  const clean = String(value === null || value === undefined ? '' : value)
    .toUpperCase()
    .replace(/[^0-9A-Z\-. ]/g, '');
  if (!clean) return '';
  let bits = CODE39['*'];
  for (const ch of clean) bits += '0' + (CODE39[ch] || CODE39['-']);
  bits += '0' + CODE39['*'];
  const height = Math.max(18, Math.round(Number(opts.height) || 36));
  const quiet = 10;
  const width = bits.length + quiet * 2;
  const rects = [];
  let runStart = -1;
  for (let i = 0; i <= bits.length; i++) {
    const one = i < bits.length && bits[i] === '1';
    if (one && runStart < 0) runStart = i;
    if (!one && runStart >= 0) {
      rects.push(`<rect x="${quiet + runStart}" y="0" width="${i - runStart}" height="${height}"/>`);
      runStart = -1;
    }
  }
  return `<svg class="code39" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" shape-rendering="crispEdges" fill="#000" role="img" aria-label="barcode ${clean}"><rect x="0" y="0" width="${width}" height="${height}" fill="#fff"/>${rects.join('')}</svg>`;
}

export { CODE39 };
