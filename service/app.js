'use strict';
(() => {
  const C = window.APEX, $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  const put = (node, text) => { node.hidden = !text; node.textContent = text || ''; };
  const F = C.firebase || {}, ready = F.apiKey && F.projectId && window.firebase;
  const auth = ready ? window.firebase.initializeApp({ apiKey: F.apiKey, authDomain: F.authDomain, projectId: F.projectId }).auth() : null;
  if (auth && F.emulator) auth.useEmulator(F.emulator);          // only for tests on your own computer
  const here = location.origin + location.pathname;

  /* ---------- sign in ---------- */
  let mode = 'in';
  const MODES = {
    in: ['Sign in', 'Sign in'], up: ['Create an account', 'Create account'],
    forgot: ['Reset your password', 'Send the link'],
  };
  function setMode(m) {
    mode = m;
    $('form-title').textContent = MODES[m][0]; $('go').textContent = MODES[m][1];
    $('pass-row').hidden = m === 'forgot'; $('in-pass').required = m !== 'forgot';
    $('in-pass').autocomplete = m === 'in' ? 'current-password' : 'new-password';
    document.querySelectorAll('[data-mode]').forEach((b) => { b.hidden = b.dataset.mode === m || (b.dataset.mode === 'forgot' && m === 'up'); });
    $('google').hidden = !C.google || m === 'forgot';
    put($('door-note'), '');
  }
  function show(user) {
    const inside = !!user && user.emailVerified;
    $('door').hidden = inside; $('desk').hidden = !inside; $('who').hidden = !inside;
    $('email').textContent = inside ? user.email || '' : '';
    if (!inside) { $('result').replaceChildren(); $('result').hidden = true; keep = null; made = null; }
  }
  const say = (text, bad) => { put($('door-note'), text); $('door-note').classList.toggle('bad', !!bad); };

  const WHY = {
    'auth/email-already-in-use': 'This address already has an account. Sign in, or use "Forgot password".',
    'auth/weak-password': 'Please choose a longer password.', 'auth/password-does-not-meet-requirements': 'Please choose a stronger password.',
    'auth/invalid-email': 'This email address is not complete.', 'auth/too-many-requests': 'Too many attempts. Please wait a few minutes.',
    'auth/network-request-failed': 'The sign-in service cannot be reached. Check your connection.', 'auth/user-disabled': 'This account is closed. Write to support@dse.codes.',
    'auth/popup-closed-by-user': '', 'auth/cancelled-popup-request': '', 'auth/popup-blocked': 'Your browser blocked the Google window. Allow it and try again.',
  };
  ['auth/invalid-credential', 'auth/invalid-login-credentials', 'auth/wrong-password', 'auth/user-not-found'].forEach((k) => { WHY[k] = 'Email or password is not right.'; });
  const why = (e) => say(e.code in WHY ? WHY[e.code] : 'That did not work. Please try again.', true);

  document.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
  $('form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (!auth) return;
    const email = $('in-email').value.trim(), password = $('in-pass').value;
    $('go').disabled = true; put($('door-note'), '');
    try {
      if (mode === 'in') {
        const { user } = await auth.signInWithEmailAndPassword(email, password);
        if (!user.emailVerified) {
          let sent = true; try { await user.sendEmailVerification({ url: here }); } catch { sent = false; }
          await auth.signOut();
          say(sent ? 'Please confirm your address first: open the link in the email we have just sent you, then sign in.' : 'Please confirm your address first: open the link in the email we sent you, then sign in.', true);
        }
      } else if (mode === 'up') {
        const { user } = await auth.createUserWithEmailAndPassword(email, password);
        try { await user.sendEmailVerification({ url: here }); } finally { await auth.signOut(); }
        setMode('in'); say('Almost done: open the link in the email we sent you (look in the spam folder too), then sign in here.');
      } else {
        try { await auth.sendPasswordResetEmail(email, { url: here }); } catch (e) { if (e.code !== 'auth/user-not-found') throw e; }
        say('If this address has an account, a link is on its way. Look in the spam folder too.');
      }
      $('in-pass').value = '';
    } catch (e) { why(e); }
    $('go').disabled = false;
  });
  $('google').addEventListener('click', async () => { try { await auth.signInWithPopup(new window.firebase.auth.GoogleAuthProvider()); } catch (e) { why(e); } });
  $('signout').addEventListener('click', () => auth.signOut());
  setMode('in');
  if (auth) { auth.useDeviceLanguage(); auth.onAuthStateChanged(show); }
  else { show(null); say('Sign-in is not set up yet. Please come back later.', true); $('go').disabled = true; }

  /* ---------- talking to the server ---------- */
  async function call(path, body) {
    const token = auth.currentUser ? await auth.currentUser.getIdToken().catch(() => null) : null;      // renewed by Firebase when it is old
    if (!token) throw new Error(navigator.onLine ? 'Please sign in again.' : 'The server cannot be reached. Check your connection.');
    const init = { method: 'POST', headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(180000) };
    if (body instanceof FormData) init.body = body;
    else { init.body = JSON.stringify(body); init.headers['Content-Type'] = 'application/json'; }
    let r;
    try { r = await fetch(C.api + path, init); }
    catch (e) { throw new Error(e.name === 'TimeoutError' ? 'The server took too long to answer. Please try again.' : 'The server cannot be reached. Check your connection.'); }
    const data = await r.json().catch(() => null);
    if (!r.ok) throw new Error(data && typeof data.detail === 'string' ? data.detail : r.status === 413 ? 'The file is too large.' : `The server could not use this file (${r.status}).`);
    return data;
  }
  let working = false;
  async function job(text, fn) {
    if (working) return;
    working = true; put($('error'), ''); put($('busy'), text);
    try { await fn(); } catch (e) { put($('error'), e.message); $('error').scrollIntoView({ block: 'nearest' }); }
    put($('busy'), ''); working = false;
  }
  function drop(box, input, take) {
    input.addEventListener('change', () => { if (input.files[0]) take([...input.files]); input.value = ''; });
    ['dragenter', 'dragover'].forEach((n) => box.addEventListener(n, (e) => { e.preventDefault(); box.classList.add('over'); }));
    ['dragleave', 'drop'].forEach((n) => box.addEventListener(n, (e) => { e.preventDefault(); box.classList.remove('over'); }));
    box.addEventListener('drop', (e) => { if (e.dataTransfer.files[0]) take([...e.dataTransfer.files]); });
  }
  const tabs = ['two', 'four'];
  tabs.forEach((n) => $('tab-' + n).addEventListener('click', () => {
    tabs.forEach((m) => { $('tab-' + m).setAttribute('aria-selected', String(m === n)); $(m).hidden = m !== n; });
    $('result').hidden = true; put($('error'), '');
  }));
  const reveal = () => { $('result').hidden = false; $('result').focus({ preventScroll: true }); $('result').scrollIntoView({ block: 'start' }); };

  /* ---------- pieces ---------- */
  const NS = 'http://www.w3.org/2000/svg';
  const sv = (tag, at, text) => { const e = document.createElementNS(NS, tag); Object.entries(at).forEach(([k, v]) => e.setAttribute(k, v)); if (text !== undefined) e.textContent = text; return e; };
  function icon(kind) {
    const s = sv('svg', { viewBox: '0 0 24 24', width: 26, height: 26, fill: 'none', stroke: 'currentColor', 'stroke-width': 2.2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', class: kind });
    s.append(...{ good: [['circle', { cx: 12, cy: 12, r: 9.5 }], ['path', { d: 'M7.5 12.5l3 3 6-7' }]], warn: [['path', { d: 'M12 3L22 20H2z' }], ['path', { d: 'M12 10v4M12 17v.1' }]],
      badc: [['path', { d: 'M8 2h8l6 6v8l-6 6H8l-6-6V8z' }], ['path', { d: 'M12 7v6M12 16.5v.1' }]], dim: [['circle', { cx: 12, cy: 12, r: 9.5 }], ['path', { d: 'M9.3 9.5a2.8 2.8 0 1 1 3.9 2.6c-.8.4-1.2.9-1.2 1.7M12 17v.1' }]] }[kind].map(([t, a]) => sv(t, a)));
    return s;
  }
  function step(range, n) { const r = range / n, p = 10 ** Math.floor(Math.log10(r)), f = r / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p; }

  /** lines: [{name, y}], one chosen line in colour, the others grey */
  function chart(title, x, lines, chosen, unit, symmetric) {
    const W = Math.max(320, Math.min(900, $('result').clientWidth - 26)), H = 272, L = 46, R = 12, T = 12, B = 46;
    const all = lines.flatMap((l) => l.y); let lo = Math.min(...all), hi = Math.max(...all);
    if (symmetric) { hi = Math.max(Math.abs(lo), Math.abs(hi), 3); lo = -hi; } else lo = Math.min(0, lo);
    const pad = (hi - lo) * 0.05; hi += pad; if (symmetric) lo -= pad;
    const X = (v) => L + (v - x[0]) / (x[x.length - 1] - x[0]) * (W - L - R), Y = (v) => T + (hi - v) / (hi - lo) * (H - T - B);
    const box = el('div', 'chart'), s = sv('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `${title}, cylinder ${chosen} highlighted. The values are in the table below.` });
    const q = step(hi - lo, 4);
    for (let v = Math.ceil(lo / q) * q; v <= hi; v += q) s.append(sv('line', { x1: L, x2: W - R, y1: Y(v), y2: Y(v), stroke: 'var(--line)', 'stroke-width': Math.abs(v) < 1e-9 ? 1.6 : 0.8 }), sv('text', { x: L - 7, y: Y(v) + 4, 'text-anchor': 'end', 'font-size': 12, fill: 'var(--dim)' }, String(+v.toFixed(2))));
    const qx = step(x[x.length - 1] - x[0], 6);
    for (let v = Math.ceil(x[0] / qx) * qx; v <= x[x.length - 1]; v += qx) s.append(sv('text', { x: X(v), y: H - 28, 'text-anchor': 'middle', 'font-size': 12, fill: 'var(--dim)' }, String(+v.toFixed(1))));
    s.append(sv('text', { x: W - R, y: H - 8, 'text-anchor': 'end', 'font-size': 11.5, fill: 'var(--dim)' }, 'degrees around top dead centre'));
    [...lines].sort((a, b) => (a.name === chosen) - (b.name === chosen)).forEach((l) => s.append(sv('polyline', { points: l.y.map((v, i) => `${X(x[i]).toFixed(1)},${Y(v).toFixed(1)}`).join(' '), fill: 'none', stroke: l.name === chosen ? 'var(--cyan)' : 'var(--grey)', 'stroke-width': l.name === chosen ? 2.4 : 1, 'stroke-linejoin': 'round' })));
    const own = lines.find((l) => l.name === chosen), hair = sv('line', { y1: T, y2: H - B, stroke: 'var(--ink)', 'stroke-width': 1, visibility: 'hidden' }), dot = sv('circle', { r: 4.5, fill: 'var(--cyan)', stroke: 'var(--panel)', 'stroke-width': 2, visibility: 'hidden' }), tip = el('div', 'tip'); tip.hidden = true;
    s.append(hair, dot);
    if (own) {
      s.addEventListener('pointermove', (e) => {
        const b = s.getBoundingClientRect(), at = (e.clientX - b.left) / b.width * W; let k = 0; x.forEach((v, i) => { if (Math.abs(X(v) - at) < Math.abs(X(x[k]) - at)) k = i; });
        hair.setAttribute('x1', X(x[k])); hair.setAttribute('x2', X(x[k])); dot.setAttribute('cx', X(x[k])); dot.setAttribute('cy', Y(own.y[k])); [hair, dot].forEach((h) => h.setAttribute('visibility', 'visible'));
        tip.hidden = false; tip.textContent = `${x[k]}°: ${own.y[k].toFixed(1)} ${unit}`; const px = X(x[k]) / W * b.width; tip.style.top = '10px'; tip.style.left = Math.max(4, Math.min(b.width - tip.offsetWidth, px + (px > b.width / 2 ? -tip.offsetWidth - 2 : 26))) + 'px';
      });
      s.addEventListener('pointerleave', () => { tip.hidden = true; [hair, dot].forEach((h) => h.setAttribute('visibility', 'hidden')); });
    }
    const key = el('div', 'key'); const a = el('span'), c = el('span');
    if (own) { a.append(el('i'), `Cylinder ${chosen}`); key.append(a); } if (lines.length > 1) { c.append(el('i', 'o'), 'Other cylinders'); key.append(c); }
    box.append(key, s, tip); return box;
  }

  /* ---------- two-stroke ---------- */
  const NAME = { leak: 'Gas loss', level: 'Pressure level', zero: 'Low-pressure part shifted', angle: 'Curve shifted in angle', fuel: 'Fuel burned', timing: 'Combustion timing' };
  const sized = (c) => `${NAME[c.cause] || c.cause}: about ${Math.abs(c.size)} ${c.unit}. ${c.meaning[0].toUpperCase()}${c.meaning.slice(1)}.`;
  function words(c) {
    switch (c.verdict) {
      case 'normal': return ['good', 'No change found', ''];
      case 'heavy': return ['badc', c.heavy === 'not_burning' ? 'Does not burn' : 'Much weaker than the others', `${c.reason} Seen in ${c.seen_in} measurement${c.seen_in === 1 ? '' : 's'}.`];
      case 'known': return ['warn', c.candidates.map((x) => NAME[x.cause] || x.cause).join(' and ') + ' changed', c.candidates.map(sized).join(' ')];
      case 'undecided': return ['warn', 'Changed, cause not clear', 'Possible: ' + c.candidates.map(sized).join(' Or: ')];
      case 'unknown': return ['warn', "Changed, I don't know why", 'The curve has changed in a way that no known cause explains. Look at this cylinder first.'];
      default: return ['dim', 'Not judged', c.reason || ''];
    }
  }
  let keep = null;                     // the uploaded file stays in this page only, to look at other sessions
  const sendTwo = (file, session) => job('Analysing the file. This takes a few seconds.', async () => {
    const f = new FormData(); f.append('file', file); if (session) f.append('session', session);
    const r = await call('/analyse-pmi', f); keep = file; twoResult(r);
  });
  /* pmi.dat is converted in the browser (convert-worker.js); a file that is already converted is sent as it is */
  let made = null;
  const toSmallFile = (main, side) => new Promise((ok, no) => {
    const w = new Worker('convert-worker.js'), end = (fn, x) => { w.terminate(); fn(x); };
    w.onmessage = (e) => { const d = e.data; if (d.progress) put($('busy'), d.progress + ' …'); else if (d.error) end(no, new Error(d.error)); else end(ok, d.result); };
    w.onerror = (e) => { e.preventDefault(); end(no, new Error('This browser cannot read the database. Use a current Chrome, Edge or Firefox, or the Windows program below.')); };
    w.postMessage({ main, side });
  });
  async function takeTwo(files) {
    const side = files.find((f) => /-wal$/i.test(f.name)), rest = files.filter((f) => !/-(wal|shm)$/i.test(f.name)), main = rest[0];
    if (!main || rest.length > 1) return job('', async () => { throw new Error(main ? 'Choose one database at a time.' : 'Choose pmi.dat together with its -wal file.'); });
    const zip = String.fromCharCode(...new Uint8Array(await main.slice(0, 2).arrayBuffer())) === 'PK';
    if (zip) { made = null; return sendTwo(main); }
    let file = null;
    await job('Opening the database …', async () => {
      const r = await toSmallFile(main, side), name = 'apex-pmi-' + r.last.slice(0, 10);
      file = new File([r.npz], name + '.npz', { type: 'application/octet-stream' }); made = { ...r, name, file, npz: null, side: !!side };
    });
    if (file) await sendTwo(file);
  }
  const save = (data, name) => { const a = el('a'); a.href = URL.createObjectURL(data); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000); };
  function madeNote() {
    if (!made) return [];
    const box = el('div', 'note noprint'), row = el('div'), b = (text, fn) => { const x = el('button', 'link', text); x.type = 'button'; x.addEventListener('click', fn); row.append(x); };
    box.append(el('p', '', `Read from your database: ${made.kept} of ${made.inFile} measurements, ${made.first.slice(0, 10)} to ${made.last}. ${made.side ? 'The side file was included.' : 'If newer ones are missing, look for a file pmi.dat-wal beside it and choose both.'}`));
    b('Save the small file for the phone app', () => save(made.file, made.name + '.npz')); b('Save the last measurement for Excel', () => save(new Blob([made.csv], { type: 'text/csv' }), made.name + '-last-measurement.csv'));
    box.append(row); return [box];
  }
  drop($('drop-two'), $('file-two'), takeTwo);
  const list = (a) => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];

  function twoResult(r) {
    const box = $('result'), of = (v) => r.cylinders.filter((c) => v.includes(c.verdict)).map((c) => c.name), many = (a) => (a.length > 1 ? 'Cylinders ' : 'Cylinder ') + list(a);
    const ill = of(['heavy']), odd = of(['known', 'undecided', 'unknown']), open = of(['not_judged', 'no_signal']);
    const sum = ill.length ? `${many(ill)} ${ill.length > 1 ? 'are' : 'is'} ${r.cylinders.every((c) => c.verdict !== 'heavy' || c.heavy === 'not_burning') ? 'not burning' : 'much weaker or not burning'}` : odd.length ? `${many(odd)} ${odd.length > 1 ? 'have' : 'has'} changed` : open.length ? 'No heavy fault seen. Small changes could not be judged' : 'No change found in any cylinder';
    const s = r.session, past = r.compared_with === 'own past';
    const sub = `${r.engine || 'Engine'}, ${s.time.slice(0, 16)}, ${s.rpm[0] === s.rpm[1] ? s.rpm[0] : s.rpm.join(' to ')} rpm, ${s.measurements} measurement${s.measurements === 1 ? '' : 's'}. ` + (past ? `Compared with ${s.earlier_sessions} earlier sessions of this engine.` : r.compared_with ? 'Compared with the other cylinders only: there is not enough history, so expect about one wrong alarm in eight cylinders.' : '');
    const top = el('div', 'bar noprint'), lab = el('label', '', 'Session'), sel = el('select');
    r.sessions.forEach((q) => { const o = el('option', '', `${q.time.slice(0, 16)}, ${q.rpm[0] === q.rpm[1] ? q.rpm[0] : q.rpm.join(' to ')} rpm`); o.value = q.id; o.selected = q.id === s.id; sel.append(o); });
    sel.addEventListener('change', () => sendTwo(keep, sel.value)); lab.append(sel); const pr = el('button', 'second', 'Print or save as PDF'); pr.addEventListener('click', () => print()); top.append(lab, pr);
    const cards = el('div', 'cyl'), draw = el('div');
    const pick = (n) => { [...cards.children].forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.n === n))); draw.replaceChildren();
      const d = r.cylinders.filter((c) => c.difference_pct);
      if (d.length && d.some((c) => c.name === n)) draw.append(el('h3', '', `Cylinder ${n}: difference from ${past ? 'its usual state' : 'the other cylinders'}, %`), chart('Difference', r.angles, d.map((c) => ({ name: c.name, y: c.difference_pct })), n, '%', true));
      const m = r.curves.measurement; draw.append(el('h3', '', `Cylinder ${n}: pressure, bar${m ? `, at ${m.time.slice(11, 16)}, ${m.rpm} rpm` : ''}`), chart('Pressure', r.curves.angles, r.curves.bar.map((y, i) => ({ name: String(i + 1), y })), n, 'bar', false)); };
    r.cylinders.forEach((c) => { const [k, head, text] = words(c), b = el('button'); b.type = 'button'; b.dataset.n = c.name; const t = el('b', '', `Cylinder ${c.name}: ${head}`); b.append(icon(k), t, el('span', 't', text + (c.pmax_out_of_balance ? ` Peak pressure is ${Math.abs(c.pmax_from_average)} bar ${c.pmax_from_average > 0 ? 'above' : 'below'} the average.` : ''))); b.addEventListener('click', () => pick(c.name)); cards.append(b); });
    const wide = el('div', 'wide'), tab = el('table'), head = el('tr'); ['Cylinder', 'Peak, bar', 'From average', 'At TDC, bar', '40° after TDC, bar'].forEach((h) => head.append(el('th', '', h))); tab.append(head);
    r.cylinders.filter((c) => c.numbers).forEach((c) => { const q = el('tr'); [c.name, c.numbers.pmax.toFixed(1), (c.pmax_from_average > 0 ? '+' : '') + c.pmax_from_average.toFixed(1), c.numbers.p_tdc.toFixed(1), c.numbers.p_expansion_40.toFixed(1)].forEach((v) => q.append(el('td', '', v))); tab.append(q); }); wide.append(tab);
    box.replaceChildren(el('p', 'sum', sum), el('p', 'sub', sub), ...madeNote(), top, cards, draw, ...(tab.rows.length > 1 ? [el('h3', '', 'Numbers'), wide] : []),
      el('p', 'note keep', 'This is a trial service, tested on one real engine. "No change found" does not mean "no fault": slow wear and faults that do not alter the pressure, such as liner scuffing, are not seen.'));
    reveal(); pick(ill[0] || odd[0] || r.cylinders[0].name);
  }

  /* ---------- four-stroke ---------- */
  let log = null;
  drop($('drop-four'), $('file-four'), ([file]) => job('Reading the file.', async () => {
    $('columns').hidden = true; $('result').hidden = true; const f = new FormData(); f.append('file', file); const r = await call('/parse-file', f); log = file;
    ['col-phi', 'col-p'].forEach((id, k) => { $(id).replaceChildren(...r.columns.map((c, i) => { const o = el('option', '', c); o.value = c; o.selected = i === Math.min(k, r.columns.length - 1); return o; })); }); $('columns').hidden = false;
  }));
  $('run-four').addEventListener('click', () => job('Checking the cylinder.', async () => {
    if ($('col-phi').value === $('col-p').value) throw new Error('Choose two different columns.');
    const f = new FormData(); f.append('file', log); f.append('phi_col', $('col-phi').value); f.append('p_col', $('col-p').value); const t = await call('/parse-file', f), r = await call('/diagnose', { phi: t.phi, p: t.p });
    const LAB = { healthy: 'healthy', injector: 'worn injector', leak8: 'gas leak of about 8 mm²', leak16: 'gas leak of about 16 mm²' };
    const head = r.verdict === 'unknown' ? "I don't know" : r.verdict === 'undecided' ? 'Not clear: ' + r.candidates.map((c) => LAB[c]).join(' or ') : r.candidates[0] === 'healthy' ? 'No fault found' : LAB[r.candidates[0]][0].toUpperCase() + LAB[r.candidates[0]].slice(1);
    const n = Math.max(1, Math.ceil(t.phi.length / 400)), x = t.phi.filter((_, i) => i % n === 0).map((v) => +(v - 360).toFixed(1)), y = t.p.filter((_, i) => i % n === 0), box = $('result');
    box.replaceChildren(el('p', 'sum', head), el('p', 'sub', r.reason || 'Based on this one trace.'), el('h3', '', `Pressure, ${r.pressure_unit}`), chart('Pressure', x, [{ name: '1', y }], '1', r.pressure_unit, false), el('p', 'note keep', 'This model has learned from a simulated engine and has not been checked on a real four-stroke engine. Confirm every result before you act on it.')); reveal();
  }));
})();
