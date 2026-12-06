// Render paper.md to a print-ready HTML page (A4), reusing the companion paper's look.
const fs = require('fs');
const MarkdownIt = require(process.env.MDIT);
const [src, out, byline] = process.argv.slice(2);
const md = new MarkdownIt({ html: false, linkify: true, typographer: false });
md.linkify.set({ fuzzyLink: false, fuzzyEmail: false }); // only real URLs, so AGENTS.md stays text
let body = md.render(fs.readFileSync(src, 'utf8'));
// wide tables (more than 8 columns) get a smaller font so they fit an A4 page
body = body.replace(/<table>([\s\S]*?)<\/table>/g, (m, inner) => {
  const cols = ((inner.match(/<thead>[\s\S]*?<\/thead>/) || [''])[0].match(/<th/g) || []).length;
  return `<div class="tw"><table class="${cols > 10 ? 'xwide' : cols > 7 ? 'wide' : ''}">${inner}</table></div>`;
});
// byline after the title
body = body.replace(/(<\/h1>)/, `$1\n<p class="byline">${byline}</p>`);
const title = (body.match(/<h1>([\s\S]*?)<\/h1>/) || [, 'Paper'])[1].replace(/<[^>]+>/g, '');
const css = `
:root { --ink:#15191f; --muted:#545c68; --rule:#d5d9df; --soft:#f3f5f7; --accent:#1f6f9f;
  --f-text: Charter, "Iowan Old Style", Georgia, serif; --f-head: "Helvetica Neue", Helvetica, Arial, sans-serif; --f-mono: Menlo, "SF Mono", Consolas, monospace; }
@page { size: A4; margin: 19mm 17mm 19mm 17mm; }
html { background:#fff; color:var(--ink); }
body { margin:0 auto; max-width:48rem; padding:40px 20px 80px; font:10.2pt/1.48 var(--f-text); }
@media print { body { max-width:none; padding:0; } }
h1,h2,h3,h4 { font-family:var(--f-head); line-height:1.22; text-wrap:balance; break-after:avoid; }
h1 { font-size:19pt; margin:0 0 6px; } h2 { font-size:13pt; margin:24px 0 8px; } h3 { font-size:11pt; margin:18px 0 6px; } h4 { font-size:10.2pt; margin:14px 0 4px; }
.byline { font:9.5pt/1.4 var(--f-head); color:var(--muted); margin:0 0 10px; }
p { margin:0 0 8px; hyphens:auto; } ul,ol { margin:0 0 9px; padding-left:26px; } li { margin-bottom:3px; }
a { color:var(--accent); text-decoration:none; word-break:break-word; }
code,pre { font-family:var(--f-mono); font-size:8.2pt; } code { background:var(--soft); padding:0 3px; border-radius:3px; word-break:break-word; }
pre { background:var(--soft); border:1px solid var(--rule); border-radius:6px; padding:9px 11px; white-space:pre-wrap; break-inside:avoid; }
pre code { background:none; padding:0; }
blockquote { margin:8px 0; padding:4px 12px; border-left:3px solid var(--rule); color:var(--muted); }
.tw { margin:8px 0 10px; break-inside:auto; }
table { border-collapse:collapse; width:100%; font:8.4pt/1.32 var(--f-head); font-variant-numeric:tabular-nums; }
table.wide { font-size:7.4pt; } table.xwide { font-size:6.1pt; } table.xwide td:not(:first-child) { white-space:nowrap; } table.xwide th, table.xwide td { padding:3px 3px; }
th,td { text-align:left; padding:3px 5px; border-bottom:1px solid var(--rule); vertical-align:top; }
th { font-weight:600; color:var(--muted); border-bottom:1.5px solid var(--ink); }
tr { break-inside:avoid; } thead { display:table-header-group; }
hr { border:0; border-top:1px solid var(--rule); margin:18px 0; }
`;
fs.writeFileSync(out, `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><style>${css}</style></head><body>\n${body}\n</body></html>\n`);
console.log('wrote', out, body.length, 'chars');
