// Loop hosted viewer: sign in, open a canvas you were invited to, comment.
// Installs window.LOOP_ADAPTER (Supabase-backed) and then loads the same canvas app the host uses.
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm';

const cfg = window.LOOP_CONFIG;
const sb = createClient(cfg.url, cfg.key, { auth: { flowType: 'pkce', detectSessionInUrl: true, persistSession: true, autoRefreshToken: true } });
const params = new URLSearchParams(location.search);
const canvasId = params.get('c');
const gate = document.getElementById('gate'), body = document.getElementById('gate-body');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rid = () => Math.random().toString(36).slice(2, 10);
const COLORS = ['#2F5BFF', '#E5484D', '#1F9D55', '#D9A100', '#8E4EC6', '#0E9AA7', '#E8590C'];
const GOOGLE = `<svg viewBox="0 0 18 18" aria-hidden="true"><path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 01-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62z"/><path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.83.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.33A9 9 0 009 18z"/><path fill="#FBBC05" d="M3.97 10.72A5.4 5.4 0 013.68 9c0-.6.1-1.18.29-1.72V4.95H.96A9 9 0 000 9c0 1.45.35 2.83.96 4.05l3.01-2.33z"/><path fill="#EA4335" d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58A9 9 0 00.96 4.95l3.01 2.33C4.68 5.16 6.66 3.58 9 3.58z"/></svg>`;

// Is Google sign-in switched on? (checked before redirecting, so nobody lands on a raw error page)
async function googleEnabled() {
  try { const r = await fetch(`${cfg.url}/auth/v1/settings`, { headers: { apikey: cfg.key } }); return !!(await r.json()).external?.google; } catch { return true; }
}
function show(html) { gate.hidden = false; body.innerHTML = html; }
const profileOf = u => { const m = u?.user_metadata || {}; return { name: m.full_name || m.name || (u?.email || '').split('@')[0], avatar: m.avatar_url || m.picture || null, email: u?.email }; };

async function saveAuthForFrames(session) {
  if (!session) return;
  const c = await caches.open('loop-auth');
  await c.put('auth', new Response(JSON.stringify({ token: session.access_token, url: cfg.url, apikey: cfg.key })));
}

function signInScreen(note = '') {
  show(`
    <h1>${canvasId ? 'You’ve been invited to a canvas' : 'Sign in to Loop'}</h1>
    <p>${canvasId ? 'Sign in with the email address the invite was sent to.' : 'See your projects on every computer of yours, and what has been shared with you.'}</p>
    <button class="g-btn" id="g-google">${GOOGLE}Continue with Google</button>
    <details class="g-alt"><summary>Use an email link instead</summary>
      <div class="g-row"><input id="g-email" type="email" placeholder="you@company.com"><button id="g-send">Send link</button></div>
    </details>
    <p class="g-note" id="g-note">${esc(note)}</p>`);
  document.getElementById('g-google').onclick = async () => {
    if (!(await googleEnabled())) { document.getElementById('g-note').textContent = 'Google sign-in isn’t switched on for Loop yet. Use an email link for now.'; document.querySelector('.g-alt').open = true; return; }
    const { error } = await sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.href } });
    if (error) document.getElementById('g-note').textContent = error.message.includes('provider is not enabled') ? 'Google sign-in isn’t switched on yet — use an email link for now.' : error.message;
  };
  document.getElementById('g-send').onclick = async () => {
    const email = document.getElementById('g-email').value.trim();
    if (!email) return;
    const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: location.href } });
    document.getElementById('g-note').textContent = error ? error.message : `Check ${email} for a sign-in link.`;
  };
}

// Signed in, with no canvas asked for: your projects on each of your computers (Loop Home on each one tells your
// account their names), then the canvases other people shared with you. A project opens through Loop Home on the
// computer you are at (it starts it if it is asleep); on another computer it says where it lives, and offers its
// shared copy when it has one.
const HOME = 'http://localhost:4800';
const when = t => { if (!t) return ''; const s = (Date.now() - Date.parse(t)) / 1000, d = new Date(t); return s < 90 ? 'just now' : s < 3600 ? `${Math.round(s / 60)}m ago` : s < 86400 ? `${Math.round(s / 3600)}h ago` : s < 7 * 86400 ? `${Math.round(s / 86400)}d ago` : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); };
async function listScreen(user) {
  const [mine, shared] = await Promise.all([
    sb.from('projects').select('device_id,device_name,project_id,name,frames,canvas_id,edited_at,seen_at').order('edited_at', { ascending: false, nullsFirst: false }),
    sb.from('canvases').select('id,name,owner_id,owner_name,owner_avatar,updated_at').order('updated_at', { ascending: false }),
  ]);
  if (shared.error) return show(`<h1>Something went wrong</h1><p>${esc(shared.error.message)}</p>`);
  const projects = mine.error ? [] : mine.data || [], others = (shared.data || []).filter(c => c.owner_id !== user.id);
  const devices = new Map();
  for (const p of projects) (devices.get(p.device_id) || devices.set(p.device_id, { name: p.device_name, seen: p.seen_at, list: [] }).get(p.device_id)).list.push(p);
  const open = (p, d) => `${HOME}/open/${p.project_id}?name=${encodeURIComponent(p.name)}&on=${encodeURIComponent(d.name)}${p.canvas_id ? `&shared=${p.canvas_id}` : ''}`;
  const prof = profileOf(user);
  // the same page as Loop Home on a computer: a header, the big title, search, and a grid of covers with their names
  gate.hidden = true;
  let page = document.getElementById('lp');
  if (!page) {
    document.head.insertAdjacentHTML('beforeend', `<style id="lp-css">
#lp{position:fixed;inset:0;z-index:50;overflow:auto;--paper:light-dark(#F4F4F5,#141416);--surface:light-dark(#fff,#1D1D20);--line:light-dark(#E4E4E7,#2E2E33);--ink:light-dark(#17171A,#EDEDEF);--ink-2:light-dark(#48484D,#C3C3C8);--muted:light-dark(#88888F,#838389);--accent:light-dark(#2F5BFF,#6E8BFF);--hover:color-mix(in srgb,var(--ink) 6%,transparent);color-scheme:light dark;background:light-dark(#fff,#0b0b0d);color:var(--ink);font:14px/1.4 Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;-webkit-font-smoothing:antialiased}
#lp *{box-sizing:border-box}#lp button{font:inherit;color:inherit;background:none;border:0;padding:0;cursor:pointer}
.lp-head{display:flex;align-items:center;justify-content:flex-end;gap:10px;height:56px;padding:0 20px}
.lp-word{width:66px;height:13px;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round;overflow:visible;margin-right:auto}
.lp-chip{display:inline-flex;align-items:center;gap:7px;height:30px;padding:0 10px 0 3px;border-radius:99px;font-weight:500;font-size:12.5px;color:var(--ink-2);box-shadow:0 0 0 1px var(--line)}
.lp-av{display:grid;place-items:center;width:24px;height:24px;border-radius:50%;overflow:hidden;background:color-mix(in srgb,var(--accent) 22%,var(--surface));color:var(--accent);font-weight:600;font-size:11px}.lp-av img{width:100%;height:100%;object-fit:cover}
.lp-out{height:30px;padding:0 11px;border-radius:99px;font-size:12.5px;color:var(--muted)}.lp-out:hover{background:var(--hover);color:var(--ink)}
.lp-main{max-width:1240px;margin:0 auto;padding:28px clamp(16px,4vw,48px) 80px}
.lp-top{display:flex;align-items:center;justify-content:space-between;gap:20px;flex-wrap:wrap;margin:0 0 26px}.lp-main h1{margin:0;line-height:0}.lp-big{display:block;height:clamp(34px,5.2vw,58px);width:auto;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:square;stroke-linejoin:miter;overflow:visible}
.lp-new{display:inline-flex;align-items:center;gap:8px;height:46px;padding:0 22px 0 17px;border-radius:99px;background:var(--ink);color:light-dark(#fff,#0b0b0d);font-weight:600;font-size:15px;text-decoration:none}.lp-new:hover{opacity:.9}.lp-new svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round}
.lp-find{display:flex;align-items:center;gap:10px;height:50px;padding:0 18px;margin-bottom:34px;border-radius:14px;background:var(--paper);color:var(--muted)}
.lp-find svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;flex:none}.lp-find input{flex:1;min-width:0;border:0;outline:0;background:none;font:inherit;font-size:15px;color:var(--ink)}
.lp-dev{display:flex;align-items:baseline;gap:10px;margin:0 0 14px}.lp-dev b{font-weight:600;font-size:15px}.lp-dev small{color:var(--muted);font-size:12.5px}.lp-dev button{margin-left:auto;font-size:12.5px;color:var(--muted);padding:3px 8px;border-radius:7px}.lp-dev button:hover{background:var(--hover);color:var(--ink)}
.lp-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(232px,1fr));gap:28px 20px;margin-bottom:44px}
.lp-card{display:block;min-width:0;text-decoration:none;color:inherit}
.lp-cover{position:relative;display:block;aspect-ratio:4/3;border-radius:14px;overflow:hidden;background:var(--paper);background-image:radial-gradient(color-mix(in srgb,var(--ink) 16%,transparent) 1px,transparent 1.3px);background-size:14px 14px;background-position:7px 7px;transition:transform .15s}
.lp-card:hover .lp-cover{box-shadow:0 0 0 1px var(--line)}.lp-card:active .lp-cover{transform:scale(.992)}
.lp-cover i{position:absolute;left:50%;top:44%;translate:-50% -50%;display:grid;place-items:center;width:52px;height:52px;border-radius:14px;background:var(--surface);box-shadow:0 0 0 1px var(--line);font:600 20px/1 inherit;font-style:normal;color:var(--ink-2);overflow:hidden}.lp-cover i img{width:100%;height:100%;object-fit:cover}
.lp-foot{display:block;padding:10px 2px 0}.lp-foot b{display:block;font-weight:550;font-size:13.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.lp-foot small{display:block;margin-top:2px;font-size:12px;color:var(--muted)}
.lp-note{color:var(--muted);font-size:13px;max-width:56ch;line-height:1.5}.lp-empty{color:var(--muted)}
</style>`);
    page = document.createElement('div'); page.id = 'lp'; document.body.appendChild(page);
  }
  const card = (href, name, sub, mark) => `<a class="lp-card" href="${esc(href)}" data-name="${esc(name.toLowerCase())}"><span class="lp-cover"><i>${mark}</i></span><span class="lp-foot"><b>${esc(name)}</b><small>${sub}</small></span></a>`;
  const computers = [...devices].map(([id, d]) => `<section data-sec><div class="lp-dev"><b>${esc(d.name)}</b><small>${d.list.length} project${d.list.length === 1 ? '' : 's'} · seen ${when(d.seen)}</small><button data-forget="${esc(id)}" title="Take this computer off your account. Its projects stay on it.">Remove</button></div>
      <div class="lp-grid">${d.list.map(p => card(open(p, d), p.name, `${p.frames} screen${p.frames === 1 ? '' : 's'}${p.edited_at ? ` · edited ${when(p.edited_at)}` : ''}${p.canvas_id ? ' · shared' : ''}`, esc((p.name || '?')[0].toUpperCase()))).join('')}</div></section>`).join('');
  const sharedHtml = others.length ? `<section data-sec><div class="lp-dev"><b>Shared with you</b><small>${others.length}</small></div><div class="lp-grid">${others.map(c => card(`?c=${c.id}`, c.name, `from ${esc(c.owner_name || 'someone')} · ${when(c.updated_at)}`, c.owner_avatar ? `<img src="${esc(c.owner_avatar)}" referrerpolicy="no-referrer" alt="">` : esc((c.owner_name || '?')[0].toUpperCase()))).join('')}</div></section>` : '';
  page.innerHTML = `<header class="lp-head"><span class="lp-chip"><span class="lp-av">${prof.avatar ? `<img src="${esc(prof.avatar)}" referrerpolicy="no-referrer" alt="">` : esc((prof.name || '?')[0].toUpperCase())}</span>${esc(prof.email || prof.name)}</span><button class="lp-out" id="g-out">Sign out</button></header>
    <main class="lp-main"><div class="lp-top"><h1><svg class="lp-big" viewBox="0 0 80 14" role="img" aria-label="Loop"><path stroke-linecap="butt" stroke-linejoin="round" d="M2 2v10h12"/><rect x="19" y="2" width="16" height="10" rx="5"/><rect x="40" y="2" width="16" height="10" rx="5"/><path stroke-linecap="butt" stroke-linejoin="miter" d="M62 12V2h12.500a3.500 3.500 0 0 1 0 7H62"/></svg></h1><a class="lp-new" href="${HOME}/?new=1" title="Starts a new canvas on this computer"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10"/></svg>Canvas</a></div>
      <label class="lp-find"><svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.25"/><path d="m10.2 10.2 3.3 3.3"/></svg><input id="lp-q" type="search" placeholder="Search canvases" autocomplete="off" spellcheck="false" aria-label="Search canvases"></label>
      ${computers || '<p class="lp-note">No computer is linked to this account yet. Open Loop on your computer and press <b>Sign in</b> there; its canvases will show up here.</p>'}
      ${sharedHtml}
      ${computers ? '<p class="lp-note">A canvas opens on the computer it lives on. Your work stays on that computer: only names are listed here, which is why there are no pictures.</p>' : ''}
      <p class="lp-empty" id="lp-none" hidden>Nothing by that name.</p></main>`;
  document.getElementById('g-out').onclick = () => sb.auth.signOut().then(() => location.reload());
  const q = document.getElementById('lp-q');
  q.oninput = () => { const t = q.value.trim().toLowerCase(); let any = false;
    page.querySelectorAll('[data-sec]').forEach(sec => { let n = 0; sec.querySelectorAll('.lp-card').forEach(c => { const on = !t || c.dataset.name.includes(t); c.hidden = !on; c.style.display = on ? '' : 'none'; if (on) n++; }); sec.style.display = n ? '' : 'none'; if (n) any = true; });
    document.getElementById('lp-none').hidden = any || !t; };
  page.querySelectorAll('[data-forget]').forEach(btn => btn.onclick = async () => {
    if (btn.dataset.sure !== '1') { btn.dataset.sure = '1'; btn.textContent = 'Remove from account?'; setTimeout(() => { btn.dataset.sure = ''; btn.textContent = 'Remove'; }, 4000); return; }
    const { error } = await sb.from('projects').delete().eq('device_id', btn.dataset.forget);
    if (error) { btn.textContent = error.message; return; }
    listScreen(user);
  });
}

async function main() {
  // frames are served by the service worker; it must control the page before anything loads
  if ('serviceWorker' in navigator) {
    await navigator.serviceWorker.register('sw.js');
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) { location.reload(); return; }
  }
  let { data: { session } } = await sb.auth.getSession();
  if (location.search.includes('code=')) { // back from Google — the client exchanges the code
    for (let i = 0; !session && i < 20; i++) { await new Promise(r => setTimeout(r, 150)); ({ data: { session } } = await sb.auth.getSession()); }
    const clean = new URL(location.href); clean.searchParams.delete('code'); history.replaceState(null, '', clean);
  }
  if (!session) return signInScreen();
  await saveAuthForFrames(session);
  sb.auth.onAuthStateChange((_e, s) => { if (s) saveAuthForFrames(s); });
  const user = session.user;
  if (!canvasId) return listScreen(user);

  await sb.rpc('mark_joined', { cid: canvasId });
  const { data: canvas } = await sb.from('canvases').select('*').eq('id', canvasId).maybeSingle();
  if (!canvas) {
    return show(`<h1>No access with this account</h1><p>${esc(user.email)} hasn’t been invited to this canvas. Ask the person who shared it to invite this address, or switch accounts.</p>
      <button class="g-btn" id="g-switch">Use another account</button>`), document.getElementById('g-switch').onclick = () => sb.auth.signOut().then(() => location.reload());
  }
  mount(canvas, user);
}

// ---------- adapter: what the canvas app sees ----------
function mount(canvas, user) {
  const prof = profileOf(user);
  const color = COLORS[[...user.id].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORS.length];
  let comments = [], localStrokes = [], handler = null;
  const me = { id: user.id.slice(0, 12) + rid().slice(0, 4), name: prof.name, color, avatar: prof.avatar };

  const mapComment = r => ({
    id: r.id, frameId: r.frame_id, parentId: r.parent_id, text: r.text, anchor: r.anchor, ink: r.ink?.elements || [],
    author: { name: r.author_name || 'Someone', color: r.author_color || '#888', guest: r.author_id !== canvas.owner_id },
    status: r.status, reply: r.reply, resolved: r.resolved, createdAt: Date.parse(r.created_at), mine: r.author_id === user.id,
    model: r.model, startedAt: r.started_at && Date.parse(r.started_at), finishedAt: r.finished_at && Date.parse(r.finished_at),
  });
  function buildState() {
    const st = canvas.state || {};
    const commentInk = comments.flatMap(c => (c.ink?.strokes || []).map((points, i) => ({ id: `ink-${c.id}-${i}`, points, color: '#E5484D', width: 3, commentId: c.id })));
    return {
      name: canvas.name, role: 'guest', agent: st.agent || { mode: 'headless' }, agentBin: st.agentBin || 'claude',
      frames: st.frames || [], strokes: [...(st.strokes || []), ...commentInk, ...localStrokes],
      comments: comments.map(mapComment), live: st.live || {},
      hostOnline: !!canvas.host_seen_at && Date.now() - Date.parse(canvas.host_seen_at) < 90_000,
    };
  }
  const emit = () => handler?.({ type: 'state', state: buildState() });

  const channel = sb.channel(`loop:${canvas.id}`, { config: { broadcast: { self: false }, presence: { key: me.id } } });

  window.LOOP_ADAPTER = {
    me,
    frameSrc: f => f.version ? `f/${canvas.id}/${f.id}/${f.version}/${f.entry || 'index.html'}` : 'about:blank',
    async connect(h) {
      handler = h;
      const { data } = await sb.from('comments').select('*').eq('canvas_id', canvas.id).order('created_at');
      comments = data || [];
      emit();
      channel
        .on('postgres_changes', { event: '*', schema: 'public', table: 'comments', filter: `canvas_id=eq.${canvas.id}` }, ({ eventType, new: n, old }) => {
          if (eventType === 'DELETE') comments = comments.filter(c => c.id !== old.id);
          else {
            const prev = comments.find(c => c.id === n.id);
            comments = prev ? comments.map(c => c.id === n.id ? n : c) : [...comments, n];
            if (prev && prev.status !== n.status && ['done', 'error'].includes(n.status)) handler?.({ type: 'frame-changed', frameId: n.frame_id, done: true, status: n.status });
          }
          emit();
        })
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'canvases', filter: `id=eq.${canvas.id}` }, ({ new: n }) => { canvas = { ...canvas, ...n }; emit(); })
        .on('broadcast', { event: 'cursor' }, ({ payload }) => handler?.({ type: 'presence', ...payload }))
        .on('presence', { event: 'leave' }, ({ key }) => handler?.({ type: 'presence', id: key, leave: true }))
        .subscribe(s => { if (s === 'SUBSCRIBED') channel.track({ name: me.name, color: me.color, avatar: me.avatar }); });
      setInterval(emit, 30_000); // host online/offline
      accountChip(prof);
    },
    async api(method, path, b) {
      const p = path.replace(/^\/__loop\/api/, '');
      if (p === '/presence') { channel.send({ type: 'broadcast', event: 'cursor', payload: { ...b, id: me.id } }); return { ok: true }; }
      if (method === 'GET' && p === '/state') return buildState();
      if (method === 'POST' && p === '/strokes') { const s = { id: 'l-' + rid(), ...b, createdAt: Date.now() }; localStrokes.push(s); emit(); return s; }
      if (method === 'DELETE' && p.startsWith('/strokes/')) { localStrokes = localStrokes.filter(s => s.id !== p.slice(9)); emit(); return { ok: true }; }
      if (method === 'POST' && p === '/comments') {
        const strokes = localStrokes.filter(s => (b.inkStrokes || []).includes(s.id));
        localStrokes = localStrokes.filter(s => !strokes.includes(s));
        const parent = b.parentId ? comments.find(c => c.id === b.parentId) : null;
        const row = {
          id: rid() + rid().slice(0, 4), canvas_id: canvas.id, frame_id: b.frameId, parent_id: parent ? (parent.parent_id || parent.id) : null,
          author_id: user.id, author_name: me.name, author_color: me.color, text: b.text, anchor: b.anchor || parent?.anchor || null,
          ink: { elements: b.ink || [], strokes: strokes.map(s => s.points) }, status: 'waiting',
        };
        const { data, error } = await sb.from('comments').insert(row).select().single();
        if (error) throw new Error(error.message);
        if (!comments.find(c => c.id === data.id)) comments.push(data);
        emit();
        return mapComment(data);
      }
      const cm = /^\/comments\/([^/]+)(?:\/(\w+))?$/.exec(p);
      if (cm && method === 'DELETE') {
        const { error } = await sb.from('comments').delete().or(`id.eq.${cm[1]},parent_id.eq.${cm[1]}`);
        if (error) throw new Error(error.message);
        comments = comments.filter(c => c.id !== cm[1] && c.parent_id !== cm[1]); emit(); return { ok: true };
      }
      if (cm && cm[2] === 'resolve' && canvas.owner_id === user.id) {
        const c = comments.find(x => x.id === cm[1]);
        await sb.from('comments').update({ resolved: !c?.resolved }).eq('id', cm[1]); return { ok: true };
      }
      if (cm && cm[2] === 'send' && canvas.owner_id === user.id) {
        await sb.from('comments').update({ status: 'queued' }).eq('id', cm[1]); return { ok: true };
      }
      throw new Error('Only the host can do that from their Mac');
    },
  };
  gate.hidden = true;
  import('./app.js?v=mwbfmecc');
}

function accountChip(prof) {
  const right = document.querySelector('.top-right'); if (!right || document.getElementById('acct')) return;
  const b = document.createElement('button');
  b.id = 'acct'; b.className = 'acct'; b.title = `${prof.email} — sign out`;
  b.innerHTML = prof.avatar ? `<img src="${esc(prof.avatar)}" alt="" referrerpolicy="no-referrer">` : esc((prof.name || '?')[0].toUpperCase());
  b.onclick = () => { if (confirm(`Signed in as ${prof.email}. Sign out?`)) sb.auth.signOut().then(() => location.reload()); };
  right.appendChild(b);
}

main().catch(e => show(`<h1>Something went wrong</h1><p>${esc(e.message)}</p>`));
