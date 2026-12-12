// Builds og.html and hero.html from real footer rows; render.sh turns them into PNGs.
import { readFileSync, writeFileSync } from 'node:fs';
const dir = process.argv[2]; // work directory holding rows.json
const rows = Object.fromEntries(Object.entries(JSON.parse(readFileSync(`${dir}/rows.json`, 'utf8')))
  .map(([k, v]) => [k, v.replaceAll('⟳', '<span class="rs">⟳</span>')]));
const logo = readFileSync(new URL('../logo.svg', import.meta.url), 'utf8');
const css = `
*{box-sizing:border-box;margin:0;padding:0}
body{background:#0b0f17;color:#e6edf3;font-family:'Adwaita Sans','Noto Sans',sans-serif;-webkit-font-smoothing:antialiased}
.mono{font-family:'JetBrainsMono NF','JetBrainsMono Nerd Font','Noto Sans Mono',monospace}
.c32{color:#3fb950}.c33{color:#e3b341}.c31{color:#f85149}.c90{color:#6e7681}.c36{color:#39c5cf}
.term{background:#111722;border:1px solid #263041;border-radius:14px;box-shadow:0 24px 60px rgba(0,0,0,.45)}
.bar{display:flex;gap:8px;padding:14px 16px;border-bottom:1px solid #1d2532}
.bar i{width:12px;height:12px;border-radius:50%;background:#2a3342;display:block}
.pane{padding:14px 22px 16px;border-bottom:1px solid #1a212d}
.pane:last-child{border-bottom:0}
.tag{font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:#6e7681;margin-bottom:8px;font-family:'Adwaita Sans','Noto Sans',sans-serif}
.line{display:flex;justify-content:space-between;white-space:pre;font-size:17px;line-height:1.6}
.line .r{text-align:right}
.dim{color:#6e7681}
.rs{font-family:'Adwaita Mono','Noto Sans Math',monospace}
.line span.l{flex:0 0 auto;margin-right:24px}
`;
const pane = (tag, left, model, row) => `<div class="pane"><div class="tag">${tag}</div>
<div class="line mono"><span class="dim l">${left}</span><span class="r dim">${model}</span></div>
<div class="line mono"><span></span><span class="r">${row}</span></div></div>`;
const terminal = (extra = '') => `<div class="term ${extra}"><div class="bar"><i></i><i></i><i></i></div>
${pane('Subscription', '↑49k ↓8.7k $1.533 17.5%/272k', '(claude-code) claude-sonnet-5-5 • high', rows.claude)}
${pane('Company gateway', '↑12k ↓2.1k 6.0%/200k', '(team-llm) corp-gpt-5', rows.gateway)}
${pane('Local model', '↑3.2k ↓940 2.1%/128k', '(local-qwen4) qwen4-35b-a3b', rows.router)}
</div>`;
const chips = ['Claude', 'Codex', 'Copilot', 'Grok', 'DeepSeek', 'LiteLLM', 'Azure APIM', 'llama.cpp']
  .map(name => `<span class="chip">${name}</span>`).join('');

writeFileSync(`${dir}/og.html`, `<!doctype html><html><head><meta charset="utf-8"><style>${css}
body{width:1280px;height:640px;overflow:hidden;position:relative;
 background:radial-gradient(1200px 600px at 85% 110%,rgba(57,197,207,.10),transparent 60%),radial-gradient(900px 500px at -10% -20%,rgba(63,185,80,.10),transparent 60%),#0b0f17}
.wrap{position:absolute;inset:0;padding:56px 64px 88px;display:grid;grid-template-columns:470px 1fr;gap:40px;align-items:center}
.brand{display:flex;align-items:center;gap:18px;margin-bottom:36px}
.brand svg{width:64px;height:64px}
.brand b{font-size:40px;letter-spacing:-.01em;font-weight:700}
h1{font-size:50px;line-height:1.08;font-weight:800;letter-spacing:-.02em;margin-bottom:22px}
h1 em{font-style:normal;background:linear-gradient(90deg,#3fb950,#e3b341 60%,#f85149);-webkit-background-clip:text;color:transparent}
p.sub{font-size:21px;line-height:1.45;color:#9aa6b5;margin-bottom:28px}
.chips{display:flex;flex-wrap:wrap;gap:8px}
.chip{font-size:15px;padding:6px 12px;border:1px solid #263041;border-radius:999px;color:#c9d1d9;background:#111722}
.og .term{width:642px}.og .line{font-size:14.5px}.og .pane{padding:12px 18px 13px}
.install{position:absolute;left:64px;bottom:40px;font-size:17px;color:#6e7681}
.install b{color:#39c5cf;font-weight:500}
</style></head><body class="og"><div class="wrap"><div>
<div class="brand">${logo}<b class="mono">pi-quota</b></div>
<h1>Know what’s left <em>before your agent spends it.</em></h1>
<p class="sub">Subscription quota, gateway budgets and key validity in the footer of the Pi coding agent.</p>
<div class="chips">${chips}</div></div>
<div>${terminal()}</div></div>
<div class="install mono">$ pi install <b>npm:@aholbreich/pi-quota</b></div>
</body></html>`);

writeFileSync(`${dir}/hero.html`, `<!doctype html><html><head><meta charset="utf-8"><style>${css}
body{width:960px;padding:32px;background:radial-gradient(700px 300px at 90% 120%,rgba(57,197,207,.10),transparent 60%),radial-gradient(600px 300px at -10% -30%,rgba(63,185,80,.10),transparent 60%),#0b0f17}
.term{width:896px}
</style></head><body>${terminal()}</body></html>`);
