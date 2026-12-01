'use strict';
// Text decoding/encoding helpers: UTF-8 (with/without BOM), UTF-16 LE/BE, Windows-1251.
// Line endings are normalised to "\n" in memory and restored on save.

const CP1251_HIGH =
  'ЂЃ‚ѓ„…†‡€‰Љ‹ЊЌЋЏђ‘’“”•–—�™љ›њќћџ ЎўЈ¤Ґ¦§Ё©Є«¬­®Ї°±Ііґµ¶·ё№є»јЅѕї';
const CP1251_DECODE = [];
for (let b = 0; b < 256; b++) {
  if (b < 0x80) CP1251_DECODE.push(String.fromCharCode(b));
  else if (b < 0xc0) CP1251_DECODE.push(CP1251_HIGH[b - 0x80]);
  else CP1251_DECODE.push(String.fromCharCode(0x0410 + (b - 0xc0)));
}
const CP1251_ENCODE = new Map();
CP1251_DECODE.forEach((ch, b) => {
  if (ch !== '�') CP1251_ENCODE.set(ch, b);
});

const ENCODINGS = {
  utf8: 'UTF-8',
  utf8bom: 'UTF-8 с BOM',
  utf16le: 'UTF-16 LE',
  utf16be: 'UTF-16 BE',
  cp1251: 'Windows-1251',
};

function isValidUtf8(buf) {
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(buf);
    return true;
  } catch {
    return false;
  }
}

function swap16(buf) {
  const out = Buffer.alloc(buf.length - (buf.length % 2));
  for (let i = 0; i + 1 < buf.length; i += 2) {
    out[i] = buf[i + 1];
    out[i + 1] = buf[i];
  }
  return out;
}

function detectEol(text) {
  const crlf = (text.match(/\r\n/g) || []).length;
  const lf = (text.match(/(^|[^\r])\n/g) || []).length;
  const cr = (text.match(/\r(?!\n)/g) || []).length;
  if (crlf === 0 && lf === 0 && cr === 0) return null;
  if (crlf >= lf && crlf >= cr) return 'crlf';
  if (lf >= cr) return 'lf';
  return 'cr';
}

function decode(buf) {
  let text;
  let encoding;
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    text = buf.subarray(3).toString('utf8');
    encoding = 'utf8bom';
  } else if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    text = buf.subarray(2).toString('utf16le');
    encoding = 'utf16le';
  } else if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    text = swap16(buf.subarray(2)).toString('utf16le');
    encoding = 'utf16be';
  } else if (isValidUtf8(buf)) {
    text = buf.toString('utf8');
    encoding = 'utf8';
  } else {
    let s = '';
    for (let i = 0; i < buf.length; i++) s += CP1251_DECODE[buf[i]];
    text = s;
    encoding = 'cp1251';
  }
  const eol = detectEol(text) || 'crlf';
  text = text.replace(/\r\n?/g, '\n');
  return { text, encoding, eol };
}

function encode(text, encoding, eol) {
  const sep = eol === 'lf' ? '\n' : eol === 'cr' ? '\r' : '\r\n';
  const out = String(text).replace(/\r\n?/g, '\n').replace(/\n/g, sep);
  let lossy = false;
  let buf;
  switch (encoding) {
    case 'utf8bom':
      buf = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(out, 'utf8')]);
      break;
    case 'utf16le':
      buf = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(out, 'utf16le')]);
      break;
    case 'utf16be':
      buf = Buffer.concat([Buffer.from([0xfe, 0xff]), swap16(Buffer.from(out, 'utf16le'))]);
      break;
    case 'cp1251': {
      const bytes = [];
      for (const ch of out) {
        const b = CP1251_ENCODE.get(ch);
        if (b === undefined) {
          bytes.push(0x3f); // '?'
          lossy = true;
        } else bytes.push(b);
      }
      buf = Buffer.from(bytes);
      break;
    }
    default:
      buf = Buffer.from(out, 'utf8');
  }
  return { buf, lossy };
}

module.exports = { decode, encode, ENCODINGS };
