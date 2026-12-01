// Lightweight Markdown syntax colouring for the source view.
// Only wraps text in <span> elements – it never changes the characters,
// so the coloured layer lines up exactly with the textarea above it.

export function escapeHtml(s) {
  return s.replace(/[&<>"]/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : '&quot;'));
}

const span = (cls, raw) => (raw ? `<span class="t-${cls}">${escapeHtml(raw)}</span>` : '');
const spanHtml = (cls, html) => (html ? `<span class="t-${cls}">${html}</span>` : '');

const INLINE = new RegExp(
  [
    /(`+)[^`\n]?[\s\S]*?\1(?!`)/.source, // 1: code span
    /(!?\[)([^\]\n]*)(\]\()([^)\s]*)((?:\s+"[^"\n]*")?\))/.source, // 2-6: link / image
    /(\*\*|__)(?=\S)[^\n]*?\S\7/.source, // 7: bold
    /(~~)(?=\S)[^\n]*?\S\8/.source, // 8: strike
    /(\*|_)(?=[^\s*_])[^*_\n]*?[^\s*_\\]\9(?![*_\w])/.source, // 9: italic
    /(<\/?[a-zA-Z][^>\n]*>|<!--[\s\S]*?-->)/.source, // 10: html tag / comment
    /(<https?:\/\/[^>\s]+>|https?:\/\/[^\s<>()\]]+)/.source, // 11: url
    /(\\[\\`*_{}[\]()#+\-.!|~<>])/.source, // 12: escape
  ].join('|'),
  'g'
);

export function highlightInline(s) {
  let out = '';
  let last = 0;
  INLINE.lastIndex = 0;
  let m;
  while ((m = INLINE.exec(s))) {
    if (m[0] === '') {
      INLINE.lastIndex++;
      continue;
    }
    out += escapeHtml(s.slice(last, m.index));
    if (m[1] !== undefined) out += span('icode', m[0]);
    else if (m[2] !== undefined)
      out +=
        span('punct', m[2]) +
        span('ltext', m[3]) +
        span('punct', m[4]) +
        span('url', m[5]) +
        span('punct', m[6]);
    else if (m[7] !== undefined) out += span('b', m[0]);
    else if (m[8] !== undefined) out += span('s', m[0]);
    else if (m[9] !== undefined) out += span('i', m[0]);
    else if (m[10] !== undefined) out += span('tag', m[0]);
    else if (m[11] !== undefined) out += span('url', m[0]);
    else if (m[12] !== undefined) out += span('punct', m[0]);
    else out += escapeHtml(m[0]);
    last = m.index + m[0].length;
  }
  return out + escapeHtml(s.slice(last));
}

const RE_FENCE = /^(\s{0,3})(`{3,}|~{3,})(.*)$/;
const RE_HEADING = /^(\s{0,3})(#{1,6})(?=\s|$)(.*)$/;
const RE_HR = /^\s{0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const RE_QUOTE = /^(\s{0,3}(?:>[ \t]?)+)(.*)$/;
const RE_LIST = /^(\s*)([-*+]|\d{1,9}[.)])(\s+)(\[[ xX]\](?=\s))?(.*)$/;
const RE_TABLE_DELIM = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)+\|?\s*$/;
const RE_SETEXT = /^\s{0,3}=+\s*$/;

export function highlightMarkdown(text) {
  const lines = text.split('\n');
  const out = new Array(lines.length);
  let fence = null;
  let front = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let m;
    if (i === 0 && line === '---') {
      front = true;
      out[i] = span('fm', line);
      continue;
    }
    if (front) {
      out[i] = span('fm', line);
      if (line === '---' || line === '...') front = false;
      continue;
    }
    if (fence) {
      m = line.match(/^\s{0,3}(`{3,}|~{3,})\s*$/);
      if (m && m[1][0] === fence.ch && m[1].length >= fence.len) {
        out[i] = span('fence', line);
        fence = null;
      } else out[i] = span('code', line);
      continue;
    }
    if ((m = line.match(RE_FENCE)) && !(m[2][0] === '`' && m[3].includes('`'))) {
      fence = { ch: m[2][0], len: m[2].length };
      out[i] = escapeHtml(m[1]) + span('fence', m[2]) + span('lang', m[3]);
      continue;
    }
    if ((m = line.match(RE_HEADING))) {
      out[i] = escapeHtml(m[1]) + span('hmark', m[2]) + spanHtml('h', highlightInline(m[3]));
      continue;
    }
    if (RE_HR.test(line) || RE_SETEXT.test(line)) {
      out[i] = span('hr', line);
      continue;
    }
    if ((m = line.match(RE_QUOTE))) {
      out[i] = span('qmark', m[1]) + spanHtml('quote', highlightInline(m[2]));
      continue;
    }
    if ((m = line.match(RE_LIST))) {
      out[i] =
        escapeHtml(m[1]) +
        span('list', m[2]) +
        escapeHtml(m[3]) +
        span('task', m[4] || '') +
        highlightInline(m[5]);
      continue;
    }
    if (RE_TABLE_DELIM.test(line) && line.includes('|')) {
      out[i] = span('punct', line);
      continue;
    }
    if (/^\s*\|/.test(line)) {
      out[i] = line
        .split('|')
        .map((cell) => highlightInline(cell))
        .join('<span class="t-punct">|</span>');
      continue;
    }
    out[i] = highlightInline(line);
  }
  return out.join('\n');
}
