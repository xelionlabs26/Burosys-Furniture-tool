import qrcode from 'qrcode-generator';

/**
 * A QR code as a grid of dark and light squares (true = dark), without the white margin.
 * Error correction M: a quarter of the code may be scuffed or folded and it still reads.
 */
export function qrGrid(text: string): boolean[][] {
  const q = qrcode(0, 'M'); q.addData(text); q.make();
  const n = q.getModuleCount();
  return Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => q.isDark(r, c)));
}
