// Small helpers shared by the collectors and the renderers.
import fs from 'node:fs';

export const PARKED_AFTER_MS = 45 * 60e3;   // "your turn" this long becomes "parked"

/** Last `bytes` of a file as complete lines ([] if it cannot be read). */
export function tailLines(file, bytes = 400_000) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size, start = Math.max(0, size - bytes);
    const buf = Buffer.alloc(size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    const lines = buf.toString('utf8').split('\n');
    if (start > 0) lines.shift();   // first line is cut in the middle
    return lines.filter(Boolean);
  } catch { return []; } finally { if (fd !== undefined) fs.closeSync(fd); }
}

/** First line of a file, read in chunks so a large first record does not mean reading the whole file. */
export function firstLine(file, max = 1 << 20) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const chunks = [], buf = Buffer.alloc(64 * 1024);
    for (let pos = 0, n; pos < max && (n = fs.readSync(fd, buf, 0, buf.length, pos)) > 0; pos += n) {
      const nl = buf.subarray(0, n).indexOf(10);
      if (nl >= 0) { chunks.push(Buffer.from(buf.subarray(0, nl))); break; }
      chunks.push(Buffer.from(buf.subarray(0, n)));
    }
    return Buffer.concat(chunks).toString('utf8');
  } catch { return ''; } finally { if (fd !== undefined) fs.closeSync(fd); }
}

/** Parse one JSON line, null on failure. */
export function json(s) { try { return JSON.parse(s); } catch { return null; } }

// C0/C1 control characters (and so every ANSI escape sequence) never reach the terminal from a transcript.
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;

/** One tidy line: tags like <system-reminder> and control characters out, whitespace collapsed, at most n chars. */
export const oneLine = (s, n = 160) => String(s ?? '').replace(/<[^>]{1,40}>/g, ' ').replace(CONTROL, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

/** Terminal columns a string takes: wide CJK and emoji count 2, combining marks and joiners 0. */
export function strWidth(s) {
  let w = 0;
  for (const ch of String(s)) w += charWidth(ch);
  return w;
}

function charWidth(ch) {
  const c = ch.codePointAt(0);
  if (c < 32 || (c >= 0x7f && c < 0xa0)) return 0;
  if (/\p{M}|​|‌|‍|︎|️/u.test(ch)) return 0;
  if (/\p{Emoji_Presentation}/u.test(ch)) return 2;
  if ((c >= 0x1100 && c <= 0x115f) || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7a3) || (c >= 0xf900 && c <= 0xfaff) ||
      (c >= 0xfe30 && c <= 0xfe4f) || (c >= 0xff00 && c <= 0xff60) || (c >= 0xffe0 && c <= 0xffe6) || (c >= 0x20000 && c <= 0x3fffd)) return 2;
  return 1;
}

/** Fit a string into exactly `n` terminal columns: cut with an ellipsis, or pad with spaces. */
export function fit(s, n) {
  s = String(s ?? '').replace(CONTROL, ' ');
  if (n <= 0) return '';
  if (strWidth(s) <= n) return s + ' '.repeat(n - strWidth(s));
  let out = '', w = 0;
  for (const ch of s) {
    const cw = charWidth(ch);
    if (w + cw > n - 1) break;
    out += ch; w += cw;
  }
  return out + '…' + ' '.repeat(n - 1 - w);
}
