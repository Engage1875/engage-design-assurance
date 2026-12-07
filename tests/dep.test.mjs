// Design earned progress (DEP) pilot tests: the acceptance cases in section 10 of the
// DEP specification v1.0 (13 Nov 2026), plus the page working against real project data.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { openApp, goPage, closeBrowser } from './helpers.mjs';

after(closeBrowser);
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg}: ${a} != ${b}`);
const rep = (n, s) => Array(n).fill(s);

let shared;
async function app() { if (!shared) shared = await openApp(); return shared; }
const core = async o => (await app()).page.evaluate(o => DEP.core(o), o);

// 20 applicable: 5 submitted, 10 accepted, 5 with no credit
const base = [...rep(5, 'SUB'), ...rep(10, 'APP'), ...rep(5, 'IP')];

test('spec 10.1: 20 applicable, 5 submitted, 10 accepted, D=1, M=1 gives I=70%, DEP=70%', async () => {
  const r = await core({ D: 1, M: 1, statuses: base });
  near(r.I, 0.7, 'I'); near(r.dep, 0.7, 'DEP');
});

test('spec 10.2: same inputs with M=0.9 gives DEP=63%', async () => {
  near((await core({ D: 1, M: 0.9, statuses: base })).dep, 0.63, 'DEP');
});

test('spec 10.3: same inputs with D=0 gives DEP=0%', async () => {
  near((await core({ D: 0, M: 1, statuses: base })).dep, 0, 'DEP');
});

test('spec 10.4: all 20 accepted gives DEP=100%', async () => {
  near((await core({ D: 1, M: 1, statuses: rep(20, 'APP') })).dep, 1, 'DEP');
  near((await core({ D: 1, M: 1, statuses: rep(20, 'CLS') })).dep, 1, 'Closed counts as accepted');
});

test('spec 10.5: zero applicable interfaces is not assessable, never 100% or a division by zero', async () => {
  for (const statuses of [[], rep(4, 'NA')]) {
    const r = await core({ D: 1, M: 1, statuses });
    assert.equal(r.assessable, false); assert.equal(r.dep, null);
  }
});

test('spec 10.6: 5 N/A are excluded, leaving a denominator of 15 and I=93.33%', async () => {
  const r = await core({ D: 1, M: 1, statuses: [...rep(5, 'NA'), ...rep(5, 'SUB'), ...rep(10, 'APP')] });
  assert.equal(r.napp, 15); near(r.I, 14 / 15, 'I');
});

test('status credits follow the specification table', async () => {
  const p = (await app()).page;
  const c = await p.evaluate(() => Object.fromEntries(['', 'IP', 'WC', 'SUB', 'AWC', 'APP', 'CLS', 'NA'].map(s => [s || 'NS', DEP.credit(s, DEP.defaults())])));
  assert.deepEqual(c, { NS: 0, IP: 0, WC: 0, SUB: 0.8, AWC: 0.8, APP: 1, CLS: 1, NA: null });
});

test('coordination ceiling is reported alongside: I=0.8, M=0.5 gives 40% and 50%', async () => {
  const r = await core({ D: 1, M: 0.5, statuses: [...rep(4, 'SUB'), ...rep(1, 'SUB')] });
  near(r.dep, 0.4, 'multiplication'); near(r.ceil, 0.5, 'ceiling');
});

test('spec 10.7: an interface linked to two deliverables counts in both, each weight once', async () => {
  const p = (await app()).page;
  const r = await p.evaluate(() => DEP.rollup([
    { w: 3, r: DEP.core({ D: 1, M: 1, statuses: ['APP', 'IP'] }) },
    { w: 1, r: DEP.core({ D: 1, M: 1, statuses: ['APP'] }) },
    { w: 5, r: DEP.core({ D: 1, M: 1, statuses: [] }) }]));
  near(r.dep, (3 * 0.5 + 1 * 1) / 4, 'weighted DEP'); assert.equal(r.w, 4); assert.equal(r.nx, 1);
});

test('the page works on project data: links, levels, stage rule, N/A and reopening', async () => {
  const a = await openApp(); const p = a.page;
  await goPage(p, 'dep');
  await p.evaluate(() => DEP.addSamples()); await p.waitForTimeout(100);
  const n = await p.evaluate(() => S.dep.items.length);
  assert.ok(n > 0 && n <= 10, `${n} sample deliverables (at most 10)`);
  const r = await p.evaluate(() => {
    const a = S.assets[0], x = S.dep.items.find(y => y.links.length >= 4);
    x.docNo = 'TEST-001'; x.suit = 'S2'; x.m = { st: 'acc', ref: 'CR-1', note: '' };
    const keys = DEP.calc(x).counted.map(e => e.key);
    keys.forEach((k, i) => { a.status[k] = i % 2 ? 'APP' : 'SUB'; });
    const before = DEP.calc(x);
    a.status[keys[1]] = 'IP';                       // an accepted decision is reopened
    const reopened = DEP.calc(x);
    a.status[keys[0]] = 'NA';                       // N/A with no recorded reason
    const na = DEP.calc(x);
    x.m = { st: 'na', ref: '', note: '' };          // coordination N/A needs a reason
    const mna = DEP.calc(x);
    return { n: keys.length, before, reopened, na: { napp: na.napp, ex: na.ex }, mna: { M: mna.M, ex: mna.ex } };
  });
  const half = Math.ceil(r.n / 2), acc = Math.floor(r.n / 2);
  near(r.before.I, (0.8 * half + acc) / r.n, 'I before');
  assert.ok(r.reopened.dep < r.before.dep, 'reopening lowers current DEP');
  assert.equal(r.na.napp, r.n - 1);
  assert.ok(r.na.ex.some(t => /N\/A entr.*no recorded reason/.test(t)));
  assert.equal(r.mna.M, 0); assert.ok(r.mna.ex.some(t => /without a reason/.test(t)));
  await p.evaluate(() => DEP.render());
  assert.ok(await p.isVisible('#pg-dep .dp-t'));
  assert.deepEqual(a.errors, []);
  await a.close();
});

test('deliverables survive save, reload and an older project without them', async () => {
  const a = await openApp(); const p = a.page;
  await goPage(p, 'dep');
  await p.click('[data-dp="add"]');
  await p.fill('[data-dpf="id"]', 'ZZ-001'); await p.press('[data-dpf="id"]', 'Tab');
  const stored = await p.evaluate(() => JSON.parse(localStorage.getItem('aptInterfaceTool.v1')));
  assert.equal(stored.dep.items[0].id, 'ZZ-001'); assert.equal(stored.version, 57);
  await a.close();
  // a v134 project (no dep section) opens with an empty deliverables list
  const old = JSON.parse(JSON.stringify(stored)); delete old.dep; old.version = 56;
  const b = await openApp({ storage: { 'aptInterfaceTool.v1': JSON.stringify(old) } });
  assert.deepEqual(await b.page.evaluate(() => [S.dep.items.length, S.dep.disc]), [0, ['Architecture', 'Structures', 'MEP']]);
  await goPage(b.page, 'dep');
  assert.deepEqual(b.errors, []);
  await b.close();
});

test('CSV export guards formulas and has one row per deliverable', async () => {
  const a = await openApp(); const p = a.page;
  await goPage(p, 'dep');
  await p.evaluate(() => DEP.addSamples()); await p.waitForTimeout(100);
  await p.evaluate(() => { S.dep.items[0].title = '=HYPERLINK("x")'; });
  const dl = p.waitForEvent('download');
  await p.click('[data-dp="csv"]');
  const text = fs.readFileSync(await (await dl).path(), 'utf8');
  const lines = text.trim().split(/\r\n/);
  assert.equal(lines.length, 1 + await p.evaluate(() => S.dep.items.length));
  assert.ok(text.includes(`"'=HYPERLINK(""x"")"`));
  await a.close();
});

after(async () => { if (shared) await shared.close(); });

// ---------- the AHR Residence Tower RT0 sample, loaded from data/dep-sample.json ----------
const SAMPLE = JSON.parse(fs.readFileSync(new URL('../data/dep-sample.json', import.meta.url), 'utf8'));
// independent hand-check of D x I within a stage: equal weights, general sheets at 5%,
// only the deliverables planned at that stage, accepted = 1, submitted = 0.8, not issued = 0
function expectDI(disc, stage, status = () => 'APP', gw = 0.05) {
  let w = 0, e = 0;
  SAMPLE.items.filter(x => (!disc || x.disc === disc) && x.iss.some(i => i.m === stage)).forEach(x => {
    const wt = x.gen ? gw : 1, st = status(x); w += wt; e += wt * (st === 'APP' ? 1 : st === 'SUB' ? 0.8 : 0);
  });
  return e / w;
}

test('AHR RT0 sample: 30 to 50 deliverables each for Architecture, Structures and MEP', () => {
  const n = d => SAMPLE.items.filter(x => x.disc === d).length;
  for (const d of ['Architecture', 'Structures', 'MEP']) assert.ok(n(d) >= 30 && n(d) <= 50, `${d}: ${n(d)}`);
  assert.equal(new Set(SAMPLE.items.map(x => x.id)).size, SAMPLE.items.length, 'no duplicate reference numbers');
  assert.ok(SAMPLE.items.every(x => x.id.startsWith('AHR-') && x.iss.length && x.iss.every(i => i.st === 'APP' && i.date)));
  assert.ok(SAMPLE.items.filter(x => x.gen).every(x => /COVER|LIST|DRAWING LIST|NOTES|LEGEND|SYMBOL|STANDARD DETAIL|TYPICAL/.test(x.title)));
  assert.ok(SAMPLE.items.filter(x => !x.gen && x.disc !== 'Architecture').every(x => x.fac === 'RT0'));
});

// sets every Interface matrix entry on an asset that a discipline answers for, due by ENGAGE stage E,
// to status v (written independently of the app's own scope code)
const SET_SCOPE = ([aname, owners, E, v]) => {
  const a = S.assets.find(x => x.name === aname); let n = 0;
  BUILT_LIST.filter(c => a.sel.includes(c)).forEach(c => REGS[c].forEach(r => {
    if (sIdx(r.cb) > sIdx(E) || (owners && !owners.includes(r.owner))) return;
    cols(a, c).forEach(col => { a.status[r.id + '|' + col.key] = v; n++; });
  }));
  return n;
};

test('AHR RT0 sample: DEP = D x I x M x G per asset, discipline and stage', async () => {
  const a = await openApp(); const p = a.page;
  await goPage(p, 'dep');
  await p.click('[data-dp="regsample"]');
  const info = await p.evaluate(() => ({ n: S.dep.items.length, aids: [...new Set(S.dep.items.map(x => x.aid))], A: S.assets[0].name, aid0: S.assets[0].id }));
  assert.equal(info.n, SAMPLE.items.length);
  assert.deepEqual(info.aids, [info.aid0], 'loaded onto one asset (the first, as no asset is named RT0)');
  assert.deepEqual(await p.evaluate(() => ['SD', 'DD', 'IFT', 'IFC'].map(DEP.engOf)), ['S2', 'S3B', 'S4A', 'S4B']);
  const roll = (stage, disc) => p.evaluate(([stage, disc]) => {
    const L = S.dep.items.filter(x => !disc || x.disc === disc).map(x => ({ x, r: DEP.calc(x, stage), w: DEP.effW(x) })).filter(y => !y.r.na);
    const u = DEP.rollup(L, 'mult'); return { n: L.length, dep: u.dep, di: u.di, nx: u.nx };
  }, [stage, disc]);
  const A = info.A, STR = ['Structures'], MEP = ['Building Services', 'Building Services/FLS'];
  // the interface scope: a discipline counts the interfaces it owns, Architecture counts every interface
  const scope = await p.evaluate(() => { const a = S.assets[0]; return ['Architecture', 'Structures', 'MEP'].map(d => DEP.ifScope(a, d, 'S2').sts.length); });
  assert.equal(scope[0], await p.evaluate(SET_SCOPE, [A, null, 'S2', '']));
  assert.equal(scope[1], await p.evaluate(SET_SCOPE, [A, STR, 'S2', '']));
  assert.equal(scope[2], await p.evaluate(SET_SCOPE, [A, MEP, 'S2', '']));
  assert.ok(scope[0] > scope[1] && scope[0] > scope[2] && scope[1] > 0);
  // nothing started: I = 0, so DEP = 0 even with deliverables accepted (register SD loads as ENGAGE S2)
  near((await roll('S2', 'Structures')).dep, 0, 'no interface progress');
  // S2: Structures' interfaces all submitted, signed off -> D 1 x I 0.8 x M 1 = 80%
  await p.evaluate(SET_SCOPE, [A, STR, 'S2', 'SUB']);
  await p.selectOption('[data-dp="stg"]', 'S2');
  await p.evaluate(aid => { DEP.coSet('S2', aid, 'signoff:Structures').signed = true; }, info.aid0);
  near((await roll('S2', 'Structures')).dep, 0.8, 'Structures at S2');
  // Architecture uses all interfaces: only Structures' are submitted; M = share of interface owners signed off
  const need = await p.evaluate(() => DEP.signersOf('S2', S.assets[0], 'Architecture'));
  assert.ok(need.includes('Structures'), need.join());
  // Architecture answers for all interfaces, so the S1 ones not yet approved hold its S2 at 0 (gate)
  near((await roll('S2', 'Architecture')).dep, 0, 'Architecture held by S1 interfaces');
  await p.evaluate(() => { S.dep.cfg.gate = false; });
  near((await roll('S2', 'Architecture')).dep, 0.8 * scope[1] / scope[0] * (1 / need.length), 'Architecture at S2, gate off');
  await p.evaluate(() => { S.dep.cfg.gate = true; });
  // S3B: gate holds Structures at 0 while its S3A interfaces (previous ENGAGE stage) are only submitted
  await p.evaluate(SET_SCOPE, [A, STR, 'S3B', 'APP']);
  await p.evaluate(SET_SCOPE, [A, STR, 'S3A', 'SUB']);
  await p.evaluate(aid => Object.assign(DEP.coSet('S3B', aid, 'Structures'), { ref: 'CR-02', mat: 0, min: 3 }), info.aid0);
  const held = await roll('S3B', 'Structures');
  near(held.dep, 0, 'held by the gate'); near(held.di, 0, 'gate applies before coordination too');
  // carried over: approving the earlier interfaces lifts the gate and I = 1
  await p.evaluate(SET_SCOPE, [A, STR, 'S3A', 'APP']);
  near((await roll('S3B', 'Structures')).dep, 0.8, 'D 1 x I 1 x M 0.8 (medium/low clashes) x G 1');
  // switching the gate off releases a held stage
  await p.evaluate(SET_SCOPE, [A, STR, 'S2', 'IP']);
  await p.evaluate(() => { S.dep.cfg.gate = false; });
  const off = await roll('S3B', 'Structures');
  assert.ok(off.dep > 0 && off.dep < 0.8, `gate off: ${off.dep}`);
  await p.evaluate(() => { S.dep.cfg.gate = true; });
  // bulk: MEP submissions at S2 to submitted -> D = 0.8 for each
  await p.evaluate(SET_SCOPE, [A, MEP, 'S2', 'APP']);
  await p.evaluate(aid => { DEP.signersOf('S2', S.assets[0], 'MEP').forEach(o => { DEP.coSet('S2', aid, 'signoff:' + o).signed = true; }); DEP.render(); }, info.aid0);
  near((await roll('S2', 'MEP')).dep, 1, 'MEP at S2');
  await p.selectOption('[data-dp="stg"]', 'S2');
  await p.selectOption(`[data-dbulk="S2|${info.aid0}|MEP"]`, 'SUB');
  near((await roll('S2', 'MEP')).dep, 0.8, 'MEP submitted only');
  // assets: moving MEP to the second asset splits the figures by asset
  const b = await p.evaluate(() => { const B = S.assets[1]; S.dep.items.filter(x => x.disc === 'MEP').forEach(x => { x.aid = B.id; }); DEP.render(); return B.id; });
  assert.equal(await p.evaluate(bid => S.dep.items.filter(x => x.aid === bid).length, b), SAMPLE.items.filter(x => x.disc === 'MEP').length);
  near((await roll('S2', 'MEP')).dep, 0, 'MEP on the other asset: its interfaces not started');
  await p.selectOption('[data-dp="aid"]', b);
  assert.ok(await p.isVisible(`#pg-dep h3:has-text("Interfaces at")`));
  // the page draws the matrix, interface table and a deliverable's stage trace without errors
  await p.selectOption('[data-dp="aid"]', info.aid0);
  await p.click('#pg-dep td[data-dp="cell"][data-s="S4B"][data-d="Structures"]');
  assert.equal(await p.evaluate(() => S.dep.stg), 'S4B');
  await p.click('#pg-dep tr.dp-row >> nth=0');
  assert.ok(await p.isVisible('#pg-dep h4:has-text("Every planned stage")'));
  await p.evaluate(() => DEP.loadRegSample());
  assert.equal(await p.evaluate(() => S.dep.items.length), SAMPLE.items.length);
  await p.click('[data-dp="rmsample"]'); await p.click('[data-dp="rmsample"]');
  assert.equal(await p.evaluate(() => S.dep.items.length), 0);
  assert.deepEqual(a.errors, []);
  await a.close();
});

test('Tower A Architectural sample: deliverables from Project definition components and zones, current stage from the Programme', async () => {
  const a = await openApp(); const p = a.page;
  await goPage(p, 'dep');
  const info = await p.evaluate(() => {
    const A = S.assets.find(x => x.code === 'A-01'); DEP.addArchSample(A.id); DEP.render();
    const it = S.dep.items;
    return { aid: A.id, stage: assetStage(A.id), n: it.length, aids: [...new Set(it.map(x => x.aid))],
      comps: [...new Set(it.map(x => x.comp))].sort(), zones: [...new Set(it.filter(x => x.zone).map(x => x.zone))].length,
      zoneIds: A.sel.flatMap(c => zonesOf(A, c).map(z => z.id)), gen: it.filter(x => x.gen).length, stg: S.dep.stg || '' };
  });
  assert.equal(info.stage, 'S1');
  assert.equal(info.n, 17);
  assert.deepEqual(info.aids, [info.aid]);
  assert.deepEqual(info.comps, ['', 'Building Core', 'Residential Apartment']);
  assert.equal(info.zones, info.zoneIds.length, 'every zone of Tower A has deliverables');
  assert.equal(info.gen, 2);
  // the stage select defaults to the asset's current Programme stage
  assert.equal(await p.$eval('[data-dp="stg"]', e => e.value), 'S1');
  // submissions: current stage submitted, later stages not issued
  const subs = await p.evaluate(() => S.dep.items.flatMap(x => x.iss.map(i => i.m + ':' + i.st)));
  assert.ok(subs.every(s => s.startsWith('S1:') ? s === 'S1:SUB' : s.endsWith(':')), subs.join());
  // I is per zone: set the Typical residential zone's S1 interfaces to approved; only that zone's deliverable moves
  const r = await p.evaluate(() => {
    const A = S.assets.find(x => x.code === 'A-01'); const z = zonesOf(A, 'Residential Apartment').find(z => /Typical/.test(z.name));
    cols(A, 'Residential Apartment').filter(c => c.z.id === z.id).forEach(col => REGS['Residential Apartment'].forEach(rw => { if (sIdx(rw.cb) <= sIdx('S1')) A.status[rw.id + '|' + col.key] = 'APP'; }));
    DEP.render();
    const f = x => DEP.calc(x, 'S1');
    const typ = S.dep.items.find(x => x.zone === z.id && x.iss.some(i => i.m === 'S1'));
    const pent = S.dep.items.find(x => x.comp === 'Residential Apartment' && x.zone !== z.id && x.iss.some(i => i.m === 'S1'));
    return { typI: f(typ).I, typD: f(typ).D, pentI: f(pent).I, need: DEP.signersOf('S1', A, 'Architecture') };
  });
  near(r.typI, 1, 'typical zone interfaces approved'); near(r.typD, 0.8, 'submitted at S1');
  near(r.pentI, 0, 'penthouse zone untouched');
  assert.ok(r.need.length > 0 && !r.need.some(o => /^arch/i.test(o)), r.need.join());
  // signing off by every interface owner gives M = 1 and DEP = D x I for the typical zone
  const dep = await p.evaluate(aid => { const A = S.assets.find(x => x.id === aid);
    DEP.signersOf('S1', A, 'Architecture').forEach(o => { DEP.coSet('S1', aid, 'signoff:' + o).signed = true; });
    const z = zonesOf(A, 'Residential Apartment').find(z => /Typical/.test(z.name)); const x = S.dep.items.find(x => x.zone === z.id && x.iss.some(i => i.m === 'S1'));
    return DEP.calc(x, 'S1').dep; }, info.aid);
  near(dep, 0.8, 'D 0.8 x I 1 x M 1 x G 1');
  assert.ok(await p.isVisible('#pg-dep h3:has-text("By component and zone")'));
  assert.deepEqual(a.errors, []);
  await a.close();
});
