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
  await p.click('[data-dp="samples"]');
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
  await p.click('[data-dp="samples"]');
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

test('AHR RT0 sample: DEP is 0-100% within each stage, with stage-specific coordination', async () => {
  const a = await openApp(); const p = a.page;
  await goPage(p, 'dep');
  await p.click('[data-dp="regsample"]');
  assert.equal(await p.evaluate(() => S.dep.items.length), SAMPLE.items.length);
  const roll = (stage, disc) => p.evaluate(([stage, disc]) => {
    const L = S.dep.items.filter(x => !disc || x.disc === disc).map(x => ({ x, r: DEP.calc(x, stage), w: DEP.effW(x) })).filter(y => !y.r.na);
    const u = DEP.rollup(L, 'mult'); return { n: L.length, di: u.di, dep: u.dep };
  }, [stage, disc]);
  const D3 = ['Architecture', 'Structures', 'MEP'];
  // every stage: only the deliverables planned at it, all accepted, D x I = 100%, DEP 0 until coordination is recorded
  for (const st of ['SD', 'DD', 'IFT', 'IFC']) for (const d of D3) {
    const n = SAMPLE.items.filter(x => x.disc === d && x.iss.some(i => i.m === st)).length, r = await roll(st, d);
    assert.equal(r.n, n, `${d} at ${st}`);
    if (n) { near(r.di, 1, `${d} D x I at ${st}`); near(r.dep, 0, `${d} DEP at ${st}`); }
  }
  assert.deepEqual(await p.evaluate(() => ['SD', 'DD', 'IFT', 'IFC'].map(DEP.engOf)), ['S2', 'S3B', 'S4A', 'S4B']);
  // SD (before 3A): sign-off of the architectural layouts; only Structures signs off
  await p.selectOption('[data-dp="stg"]', 'SD');
  await p.check('[data-dco="signed"][data-k="SD|Structures"]');
  near((await roll('SD', 'Structures')).dep, 1, 'Structures signed off');
  near((await roll('SD', 'MEP')).dep, 0, 'MEP not signed off');
  near((await roll('SD', 'Architecture')).dep, 0.5, 'Architecture: 1 of 2 disciplines signed off');
  // DD (S3B, multi-disciplinary): clash report summaries per discipline
  await p.evaluate(() => {
    Object.assign(DEP.coSet('DD', 'Architecture'), { ref: 'CR-01', mat: 2, min: 5 });
    Object.assign(DEP.coSet('DD', 'Structures'), { ref: 'CR-02', mat: 0, min: 0 });
    Object.assign(DEP.coSet('DD', 'MEP'), { ref: 'CR-03', mat: 0, min: 3 });
  });
  near((await roll('DD', 'Architecture')).dep, 0.5, 'open material issues');
  near((await roll('DD', 'Structures')).dep, 1, 'no open issues');
  near((await roll('DD', 'MEP')).dep, 0.8, 'minor issues only');
  // bulk: every MEP submission at DD back to submitted only
  await p.selectOption('[data-dp="stg"]', 'DD');
  await p.selectOption('[data-dbulk="DD|MEP"]', 'SUB');
  const mep = await roll('DD', 'MEP');
  near(mep.di, 0.8, 'MEP D x I when submitted'); near(mep.dep, 0.64, 'MEP DEP = 0.8 x 0.8');
  // one general sheet not issued: the 5% weight shows in the hand check
  const gid = SAMPLE.items.find(x => x.disc === 'Architecture' && x.gen && x.iss.some(i => i.m === 'DD')).id;
  await p.evaluate(id => { S.dep.items.find(x => x.id === id).iss.find(i => i.m === 'DD').st = ''; }, gid);
  near((await roll('DD', 'Architecture')).di, expectDI('Architecture', 'DD', x => x.id === gid ? '' : 'APP'), 'Architecture D x I at DD');
  // the page draws the stage matrix, the coordination table and a deliverable's stage trace
  await p.evaluate(() => DEP.render());
  assert.ok(await p.isVisible('#pg-dep h3:has-text("DEP by stage and discipline")'));
  assert.ok(await p.isVisible('#pg-dep h3:has-text("Coordination and submissions")'));
  await p.click('#pg-dep td[data-dp="cell"][data-s="IFC"][data-d="Structures"]');
  assert.deepEqual(await p.evaluate(() => S.dep.stg), 'IFC');
  await p.click('#pg-dep tr.dp-row >> nth=0');
  assert.ok(await p.isVisible('#pg-dep h4:has-text("Every planned stage")'));
  // loading twice adds nothing; remove takes the sample out again
  await p.evaluate(() => DEP.loadRegSample());
  assert.equal(await p.evaluate(() => S.dep.items.length), SAMPLE.items.length);
  await p.click('[data-dp="rmsample"]'); await p.click('[data-dp="rmsample"]');
  assert.equal(await p.evaluate(() => S.dep.items.length), 0);
  assert.deepEqual(a.errors, []);
  await a.close();
});
