// Plain-text helpers with no DOM access (also imported by the Node tests).

// A PR description is author-written markdown/HTML. Show it as plain text: drop HTML comments,
// tags (and script/style bodies), unwrap links and images to their text, drop heading, emphasis,
// quote and code-fence markers, and collapse runs of blank lines. The result is only ever
// assigned with textContent, so nothing here is trusted to be safe HTML.
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", nbsp: ' ' };

export function plainPrText(input) {
  if (input == null) return '';
  let s = String(input).replace(/\r\n?/g, '\n');
  s = s.replace(/<!--[\s\S]*?(?:-->|$)/g, '');
  s = s.replace(/<(script|style)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, '');
  s = s.replace(/<(https?:\/\/[^>\s]+)>/g, '$1');
  s = s.replace(/<\/?[a-zA-Z][^>]*>/g, '');
  s = s.replace(/<\/?[a-zA-Z][^\n]*$/gm, ''); // an unclosed tag at the end of a line
  s = s.replace(/&(amp|lt|gt|quot|apos|#39|nbsp);/g, (_, k) => ENTITIES[k]);
  s = s.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1');
  s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  s = s.replace(/\[([^\]]+)\]\[[^\]]*\]/g, '$1');
  s = s.replace(/^\s{0,3}\[[^\]]+\]:\s+\S+.*$/gm, '');
  const lines = s.split('\n').map((line) => {
    let l = line.replace(/\s+$/, '');
    if (/^\s{0,3}(`{3,}|~{3,})/.test(l)) return '';
    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(l)) return '';
    if (/^\s{0,3}(=+|-+)\s*$/.test(l) && l.trim().length > 1) return '';
    l = l.replace(/^\s{0,3}#{1,6}\s+/, '').replace(/\s+#+\s*$/, '');
    l = l.replace(/^\s{0,3}(>\s?)+/, '');
    l = l.replace(/^(\s*)[*+]\s+/, '$1- ');
    return l;
  });
  s = lines.join('\n');
  s = s.replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, '$2');
  s = s.replace(/~~(?=\S)([\s\S]*?\S)~~/g, '$1');
  s = s.replace(/(^|[^\w*])\*(?=\S)([^*\n]*?\S)\*(?![\w*])/g, '$1$2');
  s = s.replace(/(^|[^\w])_(?=\S)([^_\n]*?\S)_(?!\w)/g, '$1$2');
  s = s.replace(/`+([^`\n]+?)`+/g, '$1');
  s = s.replace(/\n{3,}/g, '\n\n');
  return s.trim();
}

export function plural(n, one, many) { return `${n} ${n === 1 ? one : many}`; }
