/* Reads a MAN PMI database (pmi.dat, SQLite) inside the browser and makes the small file for the analysis.
   The database itself never leaves the computer. Same rules and same output as the Windows program (apex-backend/converter). */
'use strict';
importScripts('lib/sql-wasm.js', 'lib/fflate.js');
const VERSION = 'web-1.0', POINTS = 720, PER_SESSION = 12, PAUSE = 15 * 60, MAX_KEPT = 900, MIN_CYL = 4, MAX_CYL = 14, REVOLVING = 5;
const say = (text) => postMessage({ progress: text });
const fail = (text) => { throw new Error(text); };

function check(d) {
  const head = String.fromCharCode(...d.subarray(0, 15));
  if (d.length < 100 || head !== 'SQLite format 3') fail('This is not a PMI database (pmi.dat).');
  if (d[15] !== 0) fail('The file is damaged: it was saved or sent as text. Take the original pmi.dat again and do not open it in an editor.');
  const v = new DataView(d.buffer, d.byteOffset), size = v.getUint16(16) === 1 ? 65536 : v.getUint16(16), want = v.getUint32(28) * size;
  if (d.length < want) fail(`The copy is incomplete: ${(d.length / 1e6).toFixed(0)} MB of ${(want / 1e6).toFixed(0)} MB. Copy the file again.`);
  return size;
}

/* Newest measurements can still be in "pmi.dat-wal": put its complete transactions over the pages of the database. */
function addSideFile(d, w, size) {
  if (w.length < 32) return d;
  const v = new DataView(w.buffer, w.byteOffset), magic = v.getUint32(0), little = magic === 0x377f0682;
  if ((!little && magic !== 0x377f0683) || v.getUint32(8) !== size) fail('The -wal file does not belong to this pmi.dat.');
  let a = 0, b = 0;
  const sum = (from, to) => { for (let i = from; i < to; i += 8) { a = (a + v.getUint32(i, little) + b) >>> 0; b = (b + v.getUint32(i + 4, little) + a) >>> 0; } };
  sum(0, 24);
  if (a !== v.getUint32(24) || b !== v.getUint32(28)) return d;
  const s1 = v.getUint32(16), s2 = v.getUint32(20); let open = new Map(), done = new Map(), pages = 0;
  for (let i = 32; i + 24 + size <= w.length; i += 24 + size) {
    if (v.getUint32(i + 8) !== s1 || v.getUint32(i + 12) !== s2) break;           // left over from an earlier round
    sum(i, i + 8); sum(i + 24, i + 24 + size);
    if (a !== v.getUint32(i + 16) || b !== v.getUint32(i + 20)) break;
    open.set(v.getUint32(i), i + 24);
    if (v.getUint32(i + 4)) { pages = v.getUint32(i + 4); open.forEach((at, n) => done.set(n, at)); open = new Map(); }
  }
  if (!pages) return d;
  const out = new Uint8Array(pages * size); out.set(d.subarray(0, Math.min(d.length, out.length)));
  done.forEach((at, n) => { if (n <= pages) out.set(w.subarray(at, at + size), (n - 1) * size); });
  return out;
}

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
function seconds(text) {                                                             // PMI writes 20171226T061624.171955
  const s = String(text ?? '').trim();
  let m = s.match(/^(\d{4})(\d\d)(\d\d)[T ]?(\d\d)(\d\d)(\d\d)(?:\.\d+)?Z?$/) || s.match(/^(\d{4})[-/](\d\d|[A-Za-z]{3})[-/](\d\d)[T ](\d\d):(\d\d)(?::(\d\d)(?:\.\d+)?)?Z?$/);
  if (!m) { const g = s.match(/^(\d\d)\.(\d\d)\.(\d{4}) (\d\d):(\d\d):(\d\d)/); if (g) m = [0, g[3], g[2], g[1], g[4], g[5], g[6]]; }
  if (!m) return null;
  const mo = MONTHS[String(m[2]).toLowerCase()] || +m[2], day = +m[3], h = +m[4], mi = +m[5], sec = +(m[6] || 0), y = +m[1];
  if (y <= 2000 || y >= 2100 || mo < 1 || mo > 12 || day < 1 || day > 31 || h > 23 || mi > 59 || sec > 59) return null;
  return Date.UTC(y, mo - 1, day, h, mi, sec) / 1000;
}

function curve(text) {
  const f = String(text ?? '').trim().split(/\s+/);
  if (f.length !== POINTS) return null;
  const v = new Float64Array(POINTS);
  for (let i = 0; i < POINTS; i++) { v[i] = Number(f[i]) / 1e5; if (!Number.isFinite(v[i])) return null; }
  return v;
}

function choose(all) {
  all.sort((x, y) => x.unix - y.unix);
  const groups = []; all.forEach((m, i) => { if (!i || m.unix - all[i - 1].unix > PAUSE) groups.push([]); groups[groups.length - 1].push(m); });
  let out = [], n = 0;
  for (let g = groups.length - 1; g >= 0; g--) {
    let q = groups[g];
    if (q.length > PER_SESSION) q = Array.from({ length: PER_SESSION }, (_, i) => q[Math.floor(i * (q.length - 1) / (PER_SESSION - 1))]);
    if (n && out.length + q.length > MAX_KEPT) break;
    out = q.concat(out); n++;
  }
  return out;
}

function npy(kind, shape, data) {
  let h = `{'descr': '${kind}', 'fortran_order': False, 'shape': (${shape.join(', ')}${shape.length === 1 ? ',' : ''}), }`;
  h += ' '.repeat((64 - (10 + h.length + 1) % 64) % 64) + '\n';
  const out = new Uint8Array(10 + h.length + data.byteLength);
  out.set([0x93, 0x4e, 0x55, 0x4d, 0x50, 0x59, 1, 0, h.length & 255, h.length >> 8]);
  for (let i = 0; i < h.length; i++) out[10 + i] = h.charCodeAt(i);
  out.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), 10 + h.length);
  return out;
}

function pack(engine, cyl, M) {
  const n = M.length, c = cyl.length, t = new BigInt64Array(n), rpm = new Float32Array(n), lo = new Float32Array(n * c), hi = new Float32Array(n * c), p = new Uint16Array(n * c * POINTS);
  M.forEach((m, i) => {
    t[i] = BigInt(m.unix); rpm[i] = m.rpm;
    cyl.forEach((k, j) => {
      const v = m.p.get(k); let a = Infinity, b = -Infinity; for (const x of v) { if (x < a) a = x; if (x > b) b = x; }
      lo[i * c + j] = a; hi[i * c + j] = b; const at = (i * c + j) * POINTS, w = Math.max(b - a, 1e-9);
      for (let q = 0; q < POINTS; q++) p[at + q] = Math.round((v[q] - a) / w * 65535);
    });
  });
  const head = new TextEncoder().encode(JSON.stringify({ converter: VERSION, engine, format: 'apex-pmi-1' }));
  return fflate.zipSync({ 'format.npy': npy('|u1', [head.length], head), 'time.npy': npy('<i8', [n], t), 'rpm.npy': npy('<f4', [n], rpm), 'low.npy': npy('<f4', [n, c], lo),
    'high.npy': npy('<f4', [n, c], hi), 'pressure.npy': npy('<u2', [n, c, POINTS], p) }, { level: 6 });
}

async function convert(main, side) {
  say('Opening the database');
  let d = new Uint8Array(await main.arrayBuffer()); const size = check(d);
  if (side) d = addSideFile(d, new Uint8Array(await side.arrayBuffer()), size);
  if (d[18] === 2) { d[18] = 1; d[19] = 1; }                                        // only in this copy: read it without the side file
  const SQL = await initSqlJs({ locateFile: (f) => 'lib/' + f }), db = new SQL.Database(d); d = null;
  const each = (sql, fn) => { const s = db.prepare(sql); try { while (s.step()) fn(s.get()); } finally { s.free(); } };
  try {
    let engine = ''; const tdc = new Map(), where = new Map(), all = [];
    each("select coalesce(TYPE,'') from ENGINE limit 1", (r) => { engine = String(r[0]); });
    each('select CYL_INDEX, DESIGN_TDC from CYLINDER', (r) => tdc.set(r[0], ((Math.round(r[1] * 180 / Math.PI * 2) % POINTS) + POINTS) % POINTS));
    if (tdc.size < MIN_CYL || tdc.size > MAX_CYL) fail(`The engine has ${tdc.size} cylinders in this file; ${MIN_CYL} to ${MAX_CYL} are supported.`);
    say('Reading the list of measurements');
    each('select rowid, RDS_ID from PRESSURE_ROTATION_SERIES_DATA', (r) => { if (where.has(r[1])) where.get(r[1]).push(r[0]); else where.set(r[1], [r[0]]); });
    let total = 0, noDate = 0, standing = 0, noCurves = 0, strange = '';
    each('select RDS_ID, cast(LOCAL_DATA_TIME as text), RPM from ROTATION_DATA_SET', (r) => {
      total++; const unix = seconds(r[1]);
      if (unix === null) { noDate++; strange = String(r[1]); } else if (!(r[2] > REVOLVING)) standing++;
      else if ((where.get(r[0]) || []).length < tdc.size) noCurves++; else all.push({ id: r[0], unix, rpm: r[2] });
    });
    if (!all.length) fail(`No usable measurement was found. In the database: ${total}. Without pressure curves of all cylinders: ${noCurves}. Engine standing: ${standing}. Date not understood: ${noDate}${strange ? ` (for example "${strange}")` : ''}. Please send this message to support@dse.codes.`);
    const kept = choose(all), full = [], get = db.prepare('select PRSD_CYL_INDEX, cast(PRSD_PRES_VALUES as text) from PRESSURE_ROTATION_SERIES_DATA where rowid = ?');
    kept.forEach((m, i) => {
      if (i % 50 === 0) say(`Reading curves: ${i} of ${kept.length}`);
      m.p = new Map();
      for (const row of where.get(m.id)) {
        get.bind([row]); if (!get.step()) { get.reset(); continue; } const [c, text] = get.get(); get.reset();
        const v = curve(text), at = tdc.get(c); if (!v || at === undefined) continue;
        const w = new Float64Array(POINTS); for (let k = 0; k < POINTS; k++) w[(k + 360 - at + 2 * POINTS) % POINTS] = v[k];
        m.p.set(c, w);
      }
      if (m.p.size === tdc.size) full.push(m);
    });
    get.free();
    if (!full.length) fail('No measurement holds readable curves of all cylinders. Please write to support@dse.codes.');
    say('Making the small file');
    const cyl = [...tdc.keys()].sort((x, y) => x - y), last = full[full.length - 1], day = (u) => new Date(u * 1000).toISOString().slice(0, 16).replace('T', ' ');
    let csv = 'crank_angle_deg,' + cyl.map((_, i) => `cylinder_${i + 1}_bar`).join(',') + '\n';
    for (let q = 0; q < POINTS; q++) csv += (q / 2).toFixed(1) + ',' + cyl.map((k) => last.p.get(k)[q].toFixed(3)).join(',') + '\n';
    return { npz: pack(engine, cyl, full), csv, engine, cylinders: cyl.length, inFile: all.length, kept: full.length, first: day(full[0].unix), last: day(last.unix) };
  } finally { db.close(); }
}

onmessage = async (e) => {
  try { const r = await convert(e.data.main, e.data.side); postMessage({ result: r }, [r.npz.buffer]); }
  catch (x) {
    const t = String((x && x.message) || x);
    postMessage({ error: /no such (table|column)/.test(t) ? `The PMI tables cannot be read (${t}). This PMI version may not be supported yet.`
      : /memory|allocation|Array buffer|could not be read/i.test(t) ? 'This database is too large for the browser. Use the Windows program below.' : t });
  }
};
