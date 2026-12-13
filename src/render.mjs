// Terminal table and the local web board.
import { fit } from './util.mjs';

export const LABEL = { approval: '⛔ needs approval', 'your-turn': '🟡 your turn', working: '🟢 working', parked: '💤 parked', unknown: '⚪ running' };
const AGENT = { claude: 'Claude', codex: 'Codex', gemini: 'Gemini', antigravity: 'Antigravity' };

/** "42s", "6m", "2h", "3d" since ms. */
export function ago(ms, now = Date.now()) {
  if (!ms) return '';
  const s = Math.max(0, Math.floor((now - ms) / 1000));
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m` : s < 86400 ? `${Math.floor(s / 3600)}h` : `${Math.floor(s / 86400)}d`;
}

/** The one line that matters for a session in its state. (Also shipped to the web board as is.) */
export function whatOf(r) {
  if (r.state === 'approval') return 'approve: ' + (r.pending || r.tool || 'a tool call');
  if (r.state === 'working') return r.tool || r.reply || r.ask || '';
  if (r.state === 'your-turn' && !r.reply && !r.ask) return 'new session, nothing asked yet';
  return r.reply || r.ask || '';
}

export function table(rows, { color = process.stdout.isTTY, width = process.stdout.columns || 120, now = Date.now() } = {}) {
  if (!rows.length) return 'No agent sessions running.';
  const c = (code, s) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
  const tint = { approval: '31;1', 'your-turn': '33;1', working: '32', parked: '2', unknown: '2' };
  const need = rows.filter(r => r.state === 'approval' || r.state === 'your-turn').length;
  const wide = width >= 100;   // narrow terminals drop the route and tty columns rather than wrap
  const cols = wide ? [17, 7, 22, 14, 8, 4] : [17, 7, 22, 4];
  const rest = Math.max(10, width - 1 - cols.reduce((a, b) => a + b + 1, 0));
  const lines = [c('1', `${rows.length} agent session${rows.length === 1 ? '' : 's'} · ${need} waiting on you`)];
  for (const r of rows) {
    const cells = [
      c(tint[r.state] || '0', fit(LABEL[r.state] || r.state, 17)),
      fit(AGENT[r.agent] || r.agent, 7), fit(r.name, 22),
      ...(wide ? [fit((r.route || '') + (r.account ? ` (${r.account})` : ''), 14), fit(r.tty || 'bg', 8)] : []),
      fit(ago(r.since, now), 4), c('2', fit(whatOf(r), rest).trimEnd()),
    ];
    lines.push(cells.join(' '));
  }
  return lines.join('\n');
}

/** Message for an empty board: where we looked, and how to try it anyway. */
export function emptyHelp(sources) {
  const lines = ['No agent sessions running.', '', 'Looked for:'];
  for (const s of sources) lines.push(`  ${s.found ? '✓' : '·'} ${s.agent.padEnd(16)} ${s.path}${s.found ? '' : '  (not found)'}`);
  lines.push('  · Codex, Gemini and Antigravity terminals in the process table', '',
    'Start `claude`, `codex`, `gemini` or `agy` in a terminal and run this again,',
    'or try the board with made-up sessions:  agent-roster --demo --serve');
  return lines.join('\n');
}

export const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>agent-roster</title><style>
:root{color-scheme:light dark;--bg:#0d1117;--fg:#e6edf3;--mute:#8b949e;--card:#161b22;--line:#30363d}
@media (prefers-color-scheme:light){:root{--bg:#f6f8fa;--fg:#1f2328;--mute:#59636e;--card:#fff;--line:#d1d9e0}}
body{margin:0;font:16px/1.5 -apple-system,system-ui,sans-serif;background:var(--bg);color:var(--fg)}
header{padding:22px 28px 14px;display:flex;gap:14px;align-items:baseline;flex-wrap:wrap}h1{font-size:24px;margin:0;letter-spacing:-.02em}#sum{color:var(--mute)}
#off{display:none;color:#f85149;font-weight:600}#off.on{display:inline}
main{padding:0 28px 28px;display:grid;gap:14px;grid-template-columns:repeat(auto-fill,minmax(360px,1fr))}
h2{grid-column:1/-1;margin:10px 0 -4px;font-size:13px;font-weight:600;text-transform:uppercase;letter-spacing:.06em;color:var(--mute)}
.c{background:var(--card);border:1px solid var(--line);border-left:5px solid var(--mute);border-radius:12px;padding:14px 16px;cursor:pointer}
.c:hover,.c:focus-visible{outline:2px solid #388bfd88}.approval{border-left-color:#f85149}.your-turn{border-left-color:#d29922}.working{border-left-color:#3fb950}.parked{opacity:.6}
.top{display:flex;justify-content:space-between;gap:8px}.n{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.st{font-size:13px;white-space:nowrap}
#t{position:fixed;left:50%;top:18px;transform:translate(-50%,-20px);opacity:0;transition:.25s;background:#1f6feb;color:#fff;padding:10px 18px;border-radius:999px;font-weight:600;box-shadow:0 8px 24px #0006;pointer-events:none}#t.on{opacity:1;transform:translate(-50%,0)}#t.bad{background:#da3633}
.meta{color:var(--mute);font-size:13px;margin:3px 0 8px}.w{font-size:15px;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}
.empty{grid-column:1/-1;color:var(--mute)}
</style></head><body><header><h1>agent-roster</h1><span id="sum"></span><span id="off">· not connected to agent-roster</span></header><main id="m"></main><div id="t" role="status"></div><script>
const L=${JSON.stringify(LABEL)},A=${JSON.stringify(AGENT)},G={approval:'Needs approval','your-turn':'Your turn',working:'Working',unknown:'Running',parked:'Parked'};
const whatOf=${whatOf.toString()};
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const ago=${ago.toString()};
function card(x){return '<div class="c '+esc(x.state)+'" tabindex="0" role="button" data-pid="'+(+x.pid)+'" data-host="'+esc(x.host)+'" title="'+esc(x.cwd)+'"><div class="top"><span class="n">'+esc(x.name)+'</span><span class="st">'+esc(L[x.state]||x.state)+' · '+ago(x.since)+'</span></div>'+
 '<div class="meta">'+esc(A[x.agent]||x.agent)+' · '+esc(x.route)+(x.account?' · '+esc(x.account):'')+(x.host?' · '+esc(x.host):'')+(x.tty?' · '+esc(x.tty):' · background')+'</div><div class="w">'+esc(whatOf(x))+'</div></div>'}
async function tick(){let r;try{r=await (await fetch('/api/sessions')).json();if(!Array.isArray(r))throw 0;document.getElementById('off').className=''}catch{document.getElementById('off').className='on';return}
 const need=r.filter(x=>x.state==='approval'||x.state==='your-turn').length;
 document.title=(need?'('+need+') ':'')+'agent-roster';document.getElementById('sum').textContent=r.length+' session'+(r.length===1?'':'s')+' · '+need+' waiting on you';
 let html='',last='';for(const x of r){if(x.state!==last){last=x.state;html+='<h2>'+esc(G[x.state]||x.state)+' · '+r.filter(y=>y.state===x.state).length+'</h2>'}html+=card(x)}
 const m=document.getElementById('m'),f=document.activeElement?.dataset?.pid;m.innerHTML=html||'<p class="empty">No agent sessions running. Start claude, codex, gemini or agy in a terminal; it shows up here within a few seconds.</p>';
 if(f)m.querySelector('[data-pid="'+f+'"]')?.focus()}
const toast=(t,bad)=>{const d=document.getElementById('t');d.textContent=t;d.className='on'+(bad?' bad':'');clearTimeout(d.h);d.h=setTimeout(()=>d.className='',2600)};
async function jump(c){let r;try{r=await (await fetch('/api/focus?pid='+c.dataset.pid,{method:'POST',headers:{'x-roster':'1'}})).json()}catch{r={why:'agent-roster is not running'}}
 const host=c.dataset.host||'terminal';toast(r.ok?'↗ '+(r.app==='demo'?'Jumped to '+host:(r.note||'Jumped to '+r.app))+' · '+c.querySelector('.n').textContent:'✗ '+(r.why||'not found'),!r.ok)}
const m=document.getElementById('m');m.onclick=e=>{const c=e.target.closest('.c');if(c)jump(c)};
m.onkeydown=e=>{const c=e.target.closest('.c');if(c&&(e.key==='Enter'||e.key===' ')){e.preventDefault();jump(c)}};
tick();setInterval(tick,3000);
</script></body></html>`;
