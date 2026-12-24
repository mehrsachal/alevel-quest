// Turns stored text (light markdown + LaTeX in $...$ / $$...$$ / \(...\) / \[...\]) into safe HTML.

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function katexHTML(tex, display) {
  if (window.katex) {
    try { return window.katex.renderToString(tex, { displayMode: display, throwOnError: false, strict: 'ignore' }); } catch { /* fall through */ }
  }
  return `<code>${esc(tex)}</code>`;
}

function safeURL(u) {
  const s = String(u || '').trim();
  return /^https:\/\/[^\s"'<>]+$/i.test(s) || /^data:image\/(png|jpe?g|gif|webp);base64,[a-z0-9+/=]+$/i.test(s) ? s : '';
}
export function imgHTML(url, alt = '') { const u = safeURL(url); return u ? `<img class="qimg" src="${esc(u)}" alt="${esc(alt)}" loading="lazy">` : ''; }
// rows: 2D array of cell strings; first row is the header when header !== false
export function tableHTML(rows, header = true, raw = false) {
  if (!Array.isArray(rows) || !rows.length) return '';
  const cell = (c, tag) => `<${tag}>${raw ? esc(String(c ?? '')).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>') : mdInline(String(c ?? ''))}</${tag}>`;
  const head = header ? `<thead><tr>${rows[0].map(c => cell(c, 'th')).join('')}</tr></thead>` : '';
  const body = (header ? rows.slice(1) : rows).map(r => `<tr>${r.map(c => cell(c, 'td')).join('')}</tr>`).join('');
  return `<div class="tablewrap"><table class="qtable">${head}<tbody>${body}</tbody></table></div>`;
}

export function md(src) {
  if (src == null) return '';
  let s = String(src);
  const keepers = [];
  const keep = html => { keepers.push(html); return `\u0000${keepers.length - 1}\u0000`; };
  // inline SVG drawings
  s = s.replace(/<svg[\s\S]*?<\/svg>/gi, m => keep(safeSVG(m) ? `<div class="diagram">${safeSVG(m)}</div>` : ''));
  // maths
  s = s.replace(/\$\$([\s\S]+?)\$\$/g, (_, t) => keep(katexHTML(t, true)))
       .replace(/\\\[([\s\S]+?)\\\]/g, (_, t) => keep(katexHTML(t, true)))
       .replace(/\\\(([\s\S]+?)\\\)/g, (_, t) => keep(katexHTML(t, false)))
       .replace(/(^|[^\\])\$([^$\n]+?)\$/g, (_, pre, t) => pre + keep(katexHTML(t, false)));
  // images ![alt](https://...)
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, url) => keep(imgHTML(url, alt)));
  // markdown tables: consecutive lines that start with |
  s = s.replace(/(^|\n)((?:[ \t]*\|.*\|[ \t]*(?:\n|$)){2,})/g, (_, pre, block) => {
    const lines = block.trim().split('\n').map(l => l.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim()));
    const hasSep = lines[1] && lines[1].every(c => /^:?-{2,}:?$/.test(c));
    const rows = hasSep ? [lines[0], ...lines.slice(2)] : lines;
    return pre + keep(tableHTML(rows, hasSep, true)) + '\n';
  });
  s = esc(s);
  s = s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
       .replace(/(^|\W)_(.+?)_(?=\W|$)/g, '$1<em>$2</em>')
       .replace(/`([^`]+)`/g, '<code>$1</code>');
  const lines = s.split(/\n/);
  let html = '', inList = false, inOl = false;
  for (const raw of lines) {
    const line = raw.trimEnd();
    const ul = line.match(/^\s*[-•]\s+(.*)/), ol = line.match(/^\s*\d+[.)]\s+(.*)/);
    if (ul) { if (inOl) { html += '</ol>'; inOl = false; } if (!inList) { html += '<ul>'; inList = true; } html += `<li>${ul[1]}</li>`; continue; }
    if (ol) { if (inList) { html += '</ul>'; inList = false; } if (!inOl) { html += '<ol>'; inOl = true; } html += `<li>${ol[1]}</li>`; continue; }
    if (inList) { html += '</ul>'; inList = false; }
    if (inOl) { html += '</ol>'; inOl = false; }
    if (/^\s*\u0000\d+\u0000\s*$/.test(line) && /<(div|table|img)/.test(keepers[+line.trim().slice(1, -1)] || '')) { html += line.trim(); continue; }
    if (line.trim()) html += `<p>${line}</p>`;
  }
  if (inList) html += '</ul>';
  if (inOl) html += '</ol>';
  let out = html;
  for (let k = 0; k < 3; k++) out = out.replace(/\u0000(\d+)\u0000/g, (_, i) => keepers[+i]);
  return out;
}

// A stem, option or step can be a string or an object with any mix of text, maths, table, image and SVG.
export function rich(x, inline = false) {
  if (x == null) return '';
  if (typeof x !== 'object') return inline ? mdInline(x) : md(x);
  let out = '';
  if (x.text) out += inline ? mdInline(x.text) : md(x.text);
  if (x.latex) out += katexHTML(x.latex, !inline);
  if (x.table) out += tableHTML(x.table.rows || x.table, x.table.header !== false);
  if (x.svg) out += safeSVG(x.svg) ? `<div class="diagram">${safeSVG(x.svg)}</div>` : '';
  for (const im of [].concat(x.image || x.image_url || x.img || [], x.images || [])) out += imgHTML(im.url || im.src || im, im.alt || x.alt || '');
  return out || esc(x.label || '');
}
export const isMedia = x => x && typeof x === 'object' && !!(x.table || x.svg || x.image || x.image_url || x.img || x.images);

// Inline version without paragraphs (choices, buttons)
export function mdInline(src) {
  return md(src).replace(/^<p>|<\/p>$/g, '').replace(/<\/p><p>/g, '<br>');
}

// Only allow simple, self-made SVG (no scripts, no event handlers, no external refs).
export function safeSVG(svg) {
  if (!svg || typeof svg !== 'string') return '';
  const s = svg.trim();
  if (!/^<svg[\s>]/i.test(s)) return '';
  if (/<script|on\w+\s*=|javascript:|<foreignObject|xlink:href\s*=\s*["']?(?!#)|href\s*=\s*["']?(?!#)/i.test(s)) return '';
  return s;
}
