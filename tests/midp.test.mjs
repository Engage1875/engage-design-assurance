// Deliverables page (v135.4): estimate, MIDP, interface links, evidence and earned progress from the MIDP.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { openApp, goPage, reload, closeBrowser } from './helpers.mjs';
after(closeBrowser);

const KEY = 'aptInterfaceTool.v1';
const floors = [['b1', 'B1', 'B'], ['g', 'G', 'G'], ...[1, 2, 3, 4].map(n => ['l' + n, 'L' + n, 'T', 'A']), ...[5, 6].map(n => ['l' + n, 'L' + n, 'T', 'B']), ['rf', 'Roof', 'R']]
  .map(([id, c, k, g = '']) => ({ id, c, k, g, f: k === 'T' ? 'R' : '', L: 60, W: 40, h: 4, sp: 0 }));
const project = () => ({ version: 58, project: 'T', stage: 'S2', component: 'Building Core', filters: {}, log: [], cflog: [],
  assets: [{ id: 'a1', code: 'A-01', name: 'T1', sel: ['Residential Apartment', 'Building Core'], uses: ['R'], ux: [], manual: ['Residential Apartment', 'Building Core'], floors: structuredClone(floors), fst: { p: 'L', w: 0, g: 'G', r: 'Roof', n: 1 },
    db: { scale: 100, sheet: 'A0', fill: 80, proj: false, sys: 'RC concrete', found: 'Raft on soil', exc: false, rfps: false, rstyle: 'sep', gas: false, fls: true },
    zones: [{ id: 'z1', name: 'Typical', zid: 'Z-0001', fl: ['l1', 'l2', 'l3', 'l4', 'l5', 'l6'], levels: [] }],
    cz: { 'Building Core': [{ id: 'z2', name: 'Core 1', zid: 'Z-0002', fl: floors.map(f => f.id), levels: [] }] }, zr: {}, groupNA: {}, ifNA: {}, groupOpen: {}, detailOpen: {}, notes: {}, status: {}, flags: {}, ev: {} }] });
const open = async (s = project()) => { const a = await openApp({ storage: { [KEY]: JSON.stringify(s) } }); await goPage(a.page, 'deliv'); return a; };
const tab = (p, v) => p.click(`#pg-deliv .azbar [data-v="${v}"]`);

test('the estimate follows floors, plate size, components and the drawing basis', async () => {
  const { page: p, errors, close } = await open();
  const n = r => p.evaluate(r => MIDP.generate(S.assets[0]).per[r].items.length, r);
  // 5 unique plans (B1, G, typical A, typical B, roof); a 60 x 40 m plate fits one A0 at 1:100 with 80 x 56 m usable
  assert.equal(await n('A01'), 5); assert.equal(await n('A02'), 4); assert.equal(await n('M02'), 1);
  assert.equal(await n('A07'), 6); assert.equal(await n('A05'), 1); assert.equal(await n('A10'), 0);
  assert.equal(await n('S08'), 1); assert.equal(await n('S06'), 0); assert.equal(await n('S13'), 0); assert.equal(await n('S28'), 4); assert.equal(await n('A17'), 5);
  // 110 x 40 m needs two sheets per plan; an override wins
  await p.evaluate(() => { S.assets[0].floors.forEach(f => { f.L = 110 }); S.assets[0].floors[0].sp = 3 });
  assert.equal(await n('A01'), 2 * 4 + 3);
  assert.equal(await p.evaluate(() => { S.assets[0].db.sys = 'PT concrete'; S.assets[0].db.found = 'Raft on piles'; const g = MIDP.generate(S.assets[0]).per; return [g.S13.items.length, g.S06.items.length].join() }), '6,3');
  // adopted numbers override the automated ones and clear again
  await p.evaluate(() => MIDP.render()); const est = await p.evaluate(() => MIDP.estFor(S.assets[0])); const auto = +await p.getAttribute('[data-k="A|DR"]', 'placeholder');
  await p.fill('[data-k="A|DR"]', String(auto + 10)); await p.press('[data-k="A|DR"]', 'Tab');
  assert.equal(await p.evaluate(() => MIDP.estFor(S.assets[0])), est + 10);
  await p.click('[data-dv="adclr"]'); assert.equal(await p.evaluate(() => MIDP.estFor(S.assets[0])), est);
  assert.deepEqual(errors, []); await close();
});

test('project-wide deliverables are counted once', async () => {
  const s = project(), b = structuredClone(s.assets[0]); b.id = 'a2'; b.code = 'A-02'; b.name = 'T2'; b.zones[0].id = 'y1'; b.cz['Building Core'][0].id = 'y2'; s.assets.push(b);
  const { page: p, close } = await open(s); const n = () => p.evaluate(() => S.assets.map(a => MIDP.generate(a).per.A18.items.length));
  assert.deepEqual(await n(), [1, 0]); await p.evaluate(() => { S.assets[1].db.proj = true }); assert.deepEqual(await n(), [0, 1]); await close();
});

test('the MIDP proposes changes, keeps numbers through renames and splits, and never reuses one', async () => {
  const { page: p, errors, close } = await open(); await p.click('[data-dv="create"]');
  const start = await p.evaluate(() => { const r = S.midp.rows; return { n: r.length, gen: MIDP.generate(S.assets[0]).items.length, uniq: new Set(r.map(x => x.no)).size, diff: MIDP.diff(S.assets[0]).n, ga: r.filter(x => x.rule === 'A01').map(x => x.no) } });
  assert.equal(start.n, start.gen); assert.equal(start.uniq, start.n); assert.equal(start.diff, 0);
  assert.deepEqual(start.ga, ['ENG-AEC-A01-B1-DR-A-0001', 'ENG-AEC-A01-GF-DR-A-0002', 'ENG-AEC-A01-ZZ-DR-A-0003', 'ENG-AEC-A01-ZZ-DR-A-0004', 'ENG-AEC-A01-RF-DR-A-0005']);
  // the typical A group is split: L4 becomes group C. The larger part keeps the number, L4 gets a new drawing
  const r = await p.evaluate(() => { const a = S.assets[0], x = S.midp.rows.find(r => r.rule === 'A01' && r.fl.includes('l1')); x.st.S2 = 'APP'; x.title = 'My GA'; x.own = 1;
    a.floors.find(f => f.id === 'l4').g = 'C'; flSync(a); const d = MIDP.diff(a), one = L => L.filter(i => (i.rule || i.x.rule) === 'A01'); const out = { add: one(d.add).map(i => i.fl), upd: one(d.upd).map(u => [u.x.no, u.i.fl]), wd: d.wd.length }; MIDP.apply(a);
    return { ...out, kept: [x.no, x.title, x.st.S2, x.fl], left: MIDP.diff(a).n, neu: S.midp.rows.filter(r => r.rule === 'A01').at(-1).no } });
  assert.deepEqual(r.add, [['l4']]); assert.deepEqual(r.upd, [['ENG-AEC-A01-ZZ-DR-A-0003', ['l1', 'l2', 'l3']]]); assert.equal(r.wd, 0);
  assert.deepEqual(r.kept, ['ENG-AEC-A01-ZZ-DR-A-0003', 'My GA', 'APP', ['l1', 'l2', 'l3']]); assert.equal(r.left, 0); assert.match(r.neu, /-04-DR-A-/);
  // merging back withdraws one, never deletes it; splitting again brings the same row back
  const m = await p.evaluate(() => { const a = S.assets[0], f = a.floors.find(f => f.id === 'l4'), n0 = S.midp.rows.length; f.g = 'A'; MIDP.apply(a); const w = S.midp.rows.filter(r => r.rule === 'A01' && r.wd).map(r => r.no); f.g = 'C'; const back = MIDP.diff(a).add.filter(i => i.back && i.rule === 'A01').map(i => i.back.no); MIDP.apply(a); return { w, back, same: S.midp.rows.length === n0, uniq: new Set(S.midp.rows.map(x => x.no)).size === S.midp.rows.length } });
  assert.deepEqual(m.w, [r.neu]); assert.deepEqual(m.back, [r.neu]); assert.ok(m.same); assert.ok(m.uniq);
  // a floor removed: its drawings are withdrawn; one withdrawn by hand is not proposed again
  const h = await p.evaluate(() => { const a = S.assets[0]; S.midp.rows.find(x => x.rule === 'A02' && x.fl[0] === 'g').wd = 2; const none = MIDP.diff(a).n; a.floors = a.floors.filter(f => f.id !== 'b1'); flSync(a); const d = MIDP.diff(a); return { none, wd: d.wd.filter(x => ['A01', 'M02'].includes(x.rule)).map(x => x.fl[0]) } });
  assert.equal(h.none, 0); assert.deepEqual(h.wd, ['b1', 'b1']);
  await p.evaluate(() => { save(); goPage('deliv') }); assert.match(await p.locator('.dv-ban').first().innerText(), /to withdraw/);
  await p.click('[data-dv="apply"]'); assert.match(await p.locator('.dv-ban').first().innerText(), /matches Project definition/);
  // reload keeps everything, including the number counters
  const b = await p.evaluate(() => { save(); return JSON.stringify(S.midp) }); await reload(p);
  assert.equal(await p.evaluate(() => JSON.stringify(S.midp)), b);
  assert.deepEqual(errors, []); await close();
});

test('links: by kind of deliverable, by row and from the interface; new rows inherit the kind', async () => {
  const { page: p, errors, close } = await open(); await p.click('[data-dv="create"]');
  await tab(p, 'lib'); await p.click('[data-dv="linkr"][data-r="A01"]');
  await p.check('[data-pi="COR-002"]'); await p.check('[data-pi="APT-013"]'); await p.click('[data-p="save"]');
  let r = await p.evaluate(() => S.midp.rows.filter(x => x.rule === 'A01').map(x => x.ln.join()));
  assert.deepEqual(r, ['COR-002', 'COR-002', 'APT-013,COR-002', 'APT-013,COR-002', 'COR-002']);
  assert.equal(await p.evaluate(() => { const a = S.assets[0]; a.floors.find(f => f.id === 'l4').g = 'C'; flSync(a); MIDP.apply(a); return S.midp.rows.filter(x => x.rule === 'A01').at(-1).ln.join() }), 'APT-013,COR-002');
  // selected rows: a mixed box becomes a tick for all
  await tab(p, 'midp'); await p.selectOption('[data-dvf="d"]', 'S'); await p.locator('[data-dvc="sel"]').nth(0).check(); await p.locator('[data-dvc="sel"]').nth(1).check(); await p.click('[data-dv="link"]');
  await p.uncheck('[data-psug]'); await p.fill('[data-pq]', 'COR-010'); await p.check('[data-pi="COR-010"]'); assert.match(await p.locator('.dv-pf').innerText(), /1 to link/); await p.click('[data-p="save"]');
  assert.equal(await p.evaluate(() => S.midp.rows.filter(x => x.ln.includes('COR-010')).length), 2);
  // interface side, and coverage
  await tab(p, 'links'); await p.fill('[data-dvq="i"]', 'COR-002'); await p.waitForTimeout(300); assert.match(await p.locator('.dv-t tbody tr').first().innerText(), /6\s+Linked, maturing/);
  await p.evaluate(() => { S.midp.rows.filter(x => x.ln.includes('COR-002')).forEach(x => { x.lod = 200; x.loi = 2 }); MIDP.render() }); assert.match(await p.locator('.dv-t tbody tr').first().innerText(), /Targets met/);
  await p.click('[data-dv="linkd"]'); await p.locator('.dv-it input:checked').first().click(); await p.click('[data-p="save"]');
  assert.equal(await p.evaluate(() => S.midp.rows.filter(x => x.ln.includes('COR-002')).length), 5);
  // shown on the matrix, and evidence picked from the MIDP links the deliverable
  await goPage(p, 'matrix'); await p.evaluate(() => { drill = { ids: ['COR-005'], cur: 'COR-005', from: 'matrix' }; S.page = 'detail'; renderAll() });
  assert.match(await p.locator('#pg-detail').innerText(), /Deliverables \(0\)/);
  await p.click('#pg-detail [data-act="evadd"]'); const u = await p.evaluate(() => S.midp.rows.find(x => x.rule === 'F01' && x.fl.includes('l5')).uid); await p.selectOption('[data-evm]', u);
  assert.match(await p.inputValue('[data-ef="docNo"]'), /^ENG-AEC-A01-ZZ-DR-F-\d{4}$/); await p.click('[data-ev="save"]');
  const e = await p.evaluate(() => { const e = S.assets[0].ev['COR-005'][0]; return { lv: e.lv, no: e.docNo, ln: S.midp.rows.find(x => x.no === e.docNo).ln } });
  assert.deepEqual(e.lv, ['z2|L5–L6']); assert.deepEqual(e.ln, ['COR-005']); assert.match(await p.locator('#pg-detail').innerText(), /Deliverables \(1\)/);
  assert.deepEqual(errors, []); await close();
});

test('earned progress reads the MIDP: status both ways, linked interfaces and floors', async () => {
  const { page: p, errors, close } = await open(); await p.click('[data-dv="create"]');
  await p.evaluate(() => { const x = S.midp.rows.find(x => x.rule === 'A01' && x.fl.includes('l5')); x.ln = ['COR-002']; save() }); await goPage(p, 'dep');
  assert.match(await p.locator('#pg-dep').innerText(), /By floor at S2/);
  const calc = () => p.evaluate(() => { const v = MIDP.forDep().find(x => x.links.includes('COR-002')), r = DEP.calc(v, 'S2'); return { D: r.D, I: r.I, n: r.napp, all: DEP.calc(MIDP.forDep().find(x => x.title.startsWith('Building section')), 'S2').napp } });
  let r = await calc(); assert.equal(r.n, 1, 'one linked interface on one level range'); assert.ok(r.all > 50); assert.equal(r.D, 0); assert.equal(r.I, 0);
  await p.evaluate(() => { S.assets[0].status['COR-002|z2|L5–L6'] = 'APP'; DEP.render() });
  // bulk submission on the earned progress page is written to the MIDP
  await p.selectOption('[data-dbulk="S2|a1|Architecture"]', 'SUB');
  r = await calc(); assert.equal(r.D, 0.8); assert.equal(r.I, 1);
  assert.ok(await p.evaluate(() => S.midp.rows.filter(x => x.d === 'A' && x.from === 'S2' && !x.only).every(x => x.st.S2 === 'SUB'))); assert.equal(await p.evaluate(() => S.dep.items.length), 0);
  // the pilot samples stay available
  await p.selectOption('[data-dp="src"]', 'own'); assert.ok(await p.isVisible('[data-dp="regsample"]')); await p.selectOption('[data-dp="src"]', '');
  assert.ok(await p.isVisible('[data-dp="midp"]')); assert.deepEqual(errors, []); await close();
});

test('hand-added rows, own reference lines, export and hostile file content', async () => {
  const { page: p, errors, close } = await open(); await p.click('[data-dv="create"]'); await p.click('[data-dv="add"]');
  await p.fill('[data-pf="title"]', '=1+1 <img src=x onerror=alert(1)>'); await p.press('[data-pf="title"]', 'Tab'); await p.check('[data-pfl="l2"]'); await p.keyboard.press('Escape');
  assert.equal(await p.evaluate(() => MIDP.diff(S.assets[0]).n), 0, 'hand-added rows are left alone');
  await tab(p, 'lib'); await p.click('[data-dv="xr"]'); await p.fill('[data-x="title"]', 'Kitchen layouts'); await p.click('[data-dv="xradd"]');
  assert.equal(await p.evaluate(() => MIDP.diff(S.assets[0]).add.length), 5); await tab(p, 'midp');
  const dl = p.waitForEvent('download'); await p.click('[data-dv="csv"]'); const t = fs.readFileSync(await (await dl).path(), 'utf8');
  assert.ok(t.includes(`"'=1+1`)); assert.equal(t.trim().split('\r\n').length, 1 + await p.evaluate(() => S.midp.rows.length));
  await tab(p, 'loin'); await p.fill('[data-t="DR"][data-i="1"][data-j="0"]', '250'); await p.press('[data-t="DR"][data-i="1"][data-j="0"]', 'Tab'); assert.equal(await p.evaluate(() => S.midp.loin.DR[1][0]), 250);
  // unusable content in an opened file is dropped or made safe
  const bad = await p.evaluate(() => { S.midp = { v: 1, rows: [{ uid: '"><img src=x onerror=alert(1)>', aid: 'a1', d: 'A', t: 'DR', title: '<b>x', no: 'ENG-AEC-A01-XX-DR-A-0900', st: { S2: '<i>', S1: 'APP' }, ln: ['nope', 'COR-002'] }, { aid: 'gone', d: 'A', t: 'DR' }, null, { aid: 'a1', d: 'Z', t: 'DR' }], xr: [{ id: '"x', d: 'A', t: 'DR' }], cfg: { prj: '<b>' }, ad: { a1: { 'A|DR': 'x' } } }; MIDP.norm(); goPage('deliv'); const r = S.midp.rows; return { n: r.length, u: /^[\w-]+$/.test(r[0].uid), st: r[0].st, ln: r[0].ln, seq: S.midp.seq['A01-DR-A'], xr: S.midp.xr.length, prj: S.midp.cfg.prj, img: document.querySelectorAll('#pg-deliv img').length } });
  assert.deepEqual(bad, { n: 1, u: true, st: { S1: 'APP' }, ln: ['COR-002'], seq: 900, xr: 0, prj: 'B', img: 0 });
  assert.deepEqual(errors, []); await close();
});
