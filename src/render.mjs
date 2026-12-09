// Terminal table and the local web board.
export const LABEL = { approval: '⛔ needs approval', 'your-turn': '🟡 your turn', working: '🟢 working', parked: '💤 parked', unknown: '⚪ running' };
const AGENT = { claude: 'Claude', codex: 'Codex', gemini: 'Gemini', antigravity: 'Antigravity' };

export function ago(ms, now = Date.now()) {
  if (!ms) return '';
  const s = Math.max(0, Math.round((now - ms) / 1000));
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.round(s / 60)}m` : s < 86400 ? `${Math.round(s / 3600)}h` : `${Math.round(s / 86400)}d`;
}

const cut = (s, n) => { s = String(s || ''); return s.length > n ? s.slice(0, n - 1) + '…' : s.padEnd(n); };

export function table(rows, { color = process.stdout.isTTY, width = process.stdout.columns || 120, now = Date.now() } = {}) {
  if (!rows.length) return 'No agent sessions running.';
  const c = (code, s) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
  const tint = { approval: '31;1', 'your-turn': '33;1', working: '32', parked: '2', unknown: '2' };
  const need = rows.filter(r => r.state === 'approval' || r.state === 'your-turn').length;
  const lines = [c('1', `${rows.length} agent sessions · ${need} waiting on you`)];
  const rest = Math.max(20, width - 78);
  for (const r of rows) {
    const what = r.state === 'working' ? (r.tool || r.reply || r.ask) : r.state === 'approval' ? `approve: ${r.pending || r.tool}` : (r.reply || r.ask);
    lines.push([
      c(tint[r.state] || '0', cut(LABEL[r.state] || r.state, 18)),
      cut(AGENT[r.agent] || r.agent, 7), cut(r.name, 24), cut(r.route + (r.account ? ` (${r.account})` : ''), 14),
      cut(r.tty, 8), cut(ago(r.since, now), 4), c('2', cut(what, rest)),
    ].join(' '));
  }
  return lines.join('\n');
}

export const PAGE = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>agent-roster</title><style>
:root{color-scheme:light dark;--bg:#0d1117;--fg:#e6edf3;--mute:#8b949e;--card:#161b22;--line:#30363d}
@media (prefers-color-scheme:light){:root{--bg:#f6f8fa;--fg:#1f2328;--mute:#59636e;--card:#fff;--line:#d1d9e0}}
body{margin:0;font:16px/1.5 -apple-system,system-ui,sans-serif;background:var(--bg);color:var(--fg)}
header{padding:22px 28px 14px;display:flex;gap:14px;align-items:baseline}h1{font-size:24px;margin:0;letter-spacing:-.02em}#sum{color:var(--mute)}
main{padding:0 28px 28px;display:grid;gap:14px;grid-template-columns:repeat(auto-fill,minmax(360px,1fr))}
.c{background:var(--card);border:1px solid var(--line);border-left:5px solid var(--mute);border-radius:12px;padding:14px 16px;cursor:pointer}
.c:hover{outline:2px solid #388bfd55}.approval{border-left-color:#f85149}.your-turn{border-left-color:#d29922}.working{border-left-color:#3fb950}.parked{opacity:.6}
.top{display:flex;justify-content:space-between;gap:8px}.n{font-weight:600}.st{font-size:13px;white-space:nowrap}
#t{position:fixed;left:50%;top:18px;transform:translate(-50%,-20px);opacity:0;transition:.25s;background:#1f6feb;color:#fff;padding:10px 18px;border-radius:999px;font-weight:600;box-shadow:0 8px 24px #0006}#t.on{opacity:1;transform:translate(-50%,0)}
.meta{color:var(--mute);font-size:13px;margin:3px 0 8px}.w{font-size:15px;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
</style></head><body><header><h1>agent-roster</h1><span id="sum"></span></header><main id="m"></main><div id="t"></div><script>
const L=${JSON.stringify(LABEL)},A=${JSON.stringify(AGENT)};
const esc=s=>String(s||'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'})[c]);
const ago=ms=>{if(!ms)return'';const s=Math.max(0,(Date.now()-ms)/1e3|0);return s<60?s+'s':s<3600?(s/60|0)+'m':s<86400?(s/3600|0)+'h':(s/86400|0)+'d'};
async function tick(){const r=await (await fetch('/api/sessions')).json();
 const need=r.filter(x=>x.state==='approval'||x.state==='your-turn').length;
 document.title=(need?'('+need+') ':'')+'agent-roster';document.getElementById('sum').textContent=r.length+' sessions · '+need+' waiting on you';
 document.getElementById('m').innerHTML=r.map(x=>{const w=x.state==='working'?(x.tool||x.reply||x.ask):x.state==='approval'?'Approve: '+(x.pending||x.tool):(x.reply||x.ask);
  return '<div class="c '+x.state+'" data-pid="'+x.pid+'" data-host="'+esc(x.host)+'" title="'+esc(x.cwd)+'"><div class="top"><span class="n">'+esc(x.name)+'</span><span class="st">'+(L[x.state]||esc(x.state))+' · '+ago(x.since)+'</span></div>'+
  '<div class="meta">'+esc(A[x.agent]||x.agent)+' · '+esc(x.route)+(x.account?' · '+esc(x.account):'')+(x.host?' · '+esc(x.host):'')+(x.tty?' · '+esc(x.tty):' · background')+'</div><div class="w">'+esc(w)+'</div></div>'}).join('')||'<p>No agent sessions running.</p>'}
const toast=t=>{const d=document.getElementById('t');d.textContent=t;d.className='on';clearTimeout(d.h);d.h=setTimeout(()=>d.className='',2200)};
document.getElementById('m').onclick=async e=>{const c=e.target.closest('.c');if(!c)return;
 const r=await (await fetch('/api/focus?pid='+c.dataset.pid,{method:'POST',headers:{'x-roster':'1'}})).json();
 const host=c.dataset.host||'terminal';toast(r.ok?'↗ Jumped to '+(r.app==='demo'?host:r.app)+' · '+c.querySelector('.n').textContent:'✗ '+(r.why||'not found'))};
tick();setInterval(tick,3000);
</script></body></html>`;
