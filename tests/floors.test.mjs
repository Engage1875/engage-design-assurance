// Floors (v135.3): existing projects convert without losing anything, and records follow their floors.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { openApp, goPage, closeBrowser } from './helpers.mjs';
after(closeBrowser);

const KEY = 'aptInterfaceTool.v1';
/** A project saved before floors existed: typed ranges, status, evidence, log, flag, a deleted zone and a whole-asset component. */
function oldProject() {
  return { version: 57, project: 'Old', stage: 'S2', component: 'Residential Apartment', filters: {}, log: [
      { ts: 1, aid: 'a1', asset: 'T1', id: 'APT-001', lv: ['z1|L3-L10', 'z1|11'], lvn: ['Typ · L3-L10'], kind: 'status', to: 'APP', from: { 'z1|L3-L10': 'SUB', 'z1|11': '' }, by: 'X' }],
    cflog: [{ fid: 'f1', aid: 'a1', id: 'APT-001', lk: 'z1|11', key: 'APT-001|z1|11', ts: 2, by: 'X', reason: 'r', impact: '', stage: 'S2', state: 'open' }],
    assets: [{ id: 'a1', code: 'A-01', name: 'T1', sel: ['Residential Apartment', 'Building Core', 'Fire Strategy'], uses: ['R'], manual: [], lv: { base: 2, upper: 20 },
      zones: [{ id: 'z1', name: 'Typ', zid: 'Z-0001', levels: ['L3-L10', '11', 'Mid-rise plant'] }],
      cz: { 'Building Core': [{ id: 'z2', name: 'Core', zid: 'Z-0002', levels: ['B2–G', 'L1–L20', 'Roof'] }], 'Fire Strategy': [{ id: 'z3', name: 'Whole asset', levels: ['All'] }] },
      zr: { 'Building Core': [{ id: 'z9', name: 'Gone', zid: 'Z-0009', levels: ['L1–L5'] }] },
      groupNA: {}, ifNA: {}, groupOpen: {}, detailOpen: {}, notes: {},
      status: { 'APT-001|z1|L3-L10': 'APP', 'APT-001|z1|11': 'IP', 'COR-001|z2|L1–L20': 'SUB', 'COR-001|z9|L1–L5': 'CLS' },
      flags: { 'APT-001|z1|11': { ts: 2, by: 'X', reason: 'r' } },
      ev: { 'APT-001': [{ eid: 'e1', title: 'E', docNo: 'D', rev: '1', suit: 'S3', type: 'Other', url: '', date: '2026-11-01', lv: ['z1|L3-L10'], by: 'X', at: 3 }] } }] };
}
const open = (s = oldProject()) => openApp({ storage: { [KEY]: JSON.stringify(s) } });

test('an older project converts: same ranges and columns, records follow the tidied labels', async () => {
  const { page, errors, close } = await open();
  const r = await page.evaluate(() => { const a = S.assets[0]; return { floors: a.floors.map(f => f.c), typ: a.zones[0].levels, core: a.cz['Building Core'][0].levels, whole: a.cz['Fire Strategy'][0].levels, st: a.status, fl: Object.keys(a.flags), ev: a.ev['APT-001'][0].lv, log: S.log[0], cf: S.cflog.map(f => [f.key, f.lk]), lv: 'lv' in a, uses: a.uses, f: a.floors.filter(f => f.f === 'R').length } });
  assert.deepEqual(r.floors, ['B2', 'B1', 'G', 'Mid-rise plant', ...Array.from({ length: 20 }, (_, i) => 'L' + (i + 1)), 'Roof']);
  assert.deepEqual(r.typ, ['Mid-rise plant', 'L3–L10', 'L11']);
  assert.deepEqual(r.core, ['B2–G', 'L1–L20', 'Roof']);
  assert.deepEqual(r.whole, ['All']);
  assert.deepEqual(r.st, { 'APT-001|z1|L3–L10': 'APP', 'APT-001|z1|L11': 'IP', 'COR-001|z2|L1–L20': 'SUB', 'COR-001|z9|L1–L5': 'CLS' });
  assert.deepEqual(r.fl, ['APT-001|z1|L11']); assert.deepEqual(r.ev, ['z1|L3–L10']);
  assert.deepEqual(r.log.lv, ['z1|L3–L10', 'z1|L11']); assert.deepEqual(r.log.from, { 'z1|L3–L10': 'SUB', 'z1|L11': '' });
  assert.deepEqual(r.cf, [['APT-001|z1|L11', 'z1|L11']]);
  assert.equal(r.lv, false); assert.deepEqual(r.uses, ['R']); assert.equal(r.f, 10);
  // a second load changes nothing
  const before = await page.evaluate(() => { save(); return JSON.stringify(S.assets) });
  await page.reload(); await page.waitForFunction(() => typeof renderAll === 'function');
  assert.equal(await page.evaluate(() => JSON.stringify(S.assets)), before);
  assert.deepEqual(errors, []); await close();
});

async function defTab(page, t) { await page.evaluate(t => { AZ.tab = t }, t); await goPage(page, 'assets'); }
async function saveDef(page) { // presses Save and returns the confirmation text, if any
  await page.click('#azbar [data-az="save"]'); await page.waitForTimeout(150);
  const dlg = await page.evaluate(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === 'Save changes' && !x.closest('#azbar') && x.offsetParent); if (!b) return ''; const t = b.closest('.modal,[role=dialog],.box')?.innerText || 'dialog'; b.click(); return t });
  await page.waitForTimeout(200); return dlg;
}

test('renaming and inserting floors keeps status on the right floors', async () => {
  const { page, errors, close } = await open(); await defTab(page, 'assets');
  // rename L20: the core range label changes, its status does not go
  const inp = page.locator('#flw input.flc').nth(1); assert.equal(await inp.inputValue(), 'L20'); await inp.fill('Sky lounge'); await inp.press('Tab');
  // a floor added above L10 joins its range, and L11 becomes L12
  await page.click('#flw [aria-label="Add a floor above L10"]');
  await saveDef(page);
  const r = await page.evaluate(() => { const a = S.assets[0]; return { typ: a.zones[0].levels, core: a.cz['Building Core'][0].levels, st: a.status, dirty: azDirty() } });
  assert.deepEqual(r.typ, ['Mid-rise plant', 'L3–L11', 'L12']);
  assert.deepEqual(r.core, ['B2–G', 'L1–Sky lounge', 'Roof']);
  assert.equal(r.st['APT-001|z1|L3–L11'], 'APP'); assert.equal(r.st['APT-001|z1|L12'], 'IP'); assert.equal(r.st['COR-001|z2|L1–Sky lounge'], 'SUB');
  assert.equal(Object.keys(r.st).length, 4); assert.equal(r.dirty, false);
  assert.deepEqual(errors, []); await close();
});

test('adding floors to an approved range, joining and removing ranges are spelled out before saving', async () => {
  const { page, errors, close } = await open(); await defTab(page, 'comps');
  await page.click('.flp th button:has-text("Typ")');
  // join L11 (in progress) to L3–L10 (approved): the less advanced status is kept
  await page.click('.flstrip [data-az="rjoin"]');
  assert.match(await page.locator('.flstrip').innerText(), /L3–L11/);
  let t = await saveDef(page); assert.match(t, /1 interface takes the less advanced/);
  assert.equal(await page.evaluate(() => S.assets[0].status['APT-001|z1|L3–L11']), 'IP');
  // split again: both halves keep the status of the range they came from
  await page.selectOption('.flstrip [data-az="rsplit"]', { label: 'new range from L7' }); assert.equal(await saveDef(page), '');
  assert.deepEqual(await page.evaluate(() => ['L3–L6', 'L7–L11'].map(l => S.assets[0].status['APT-001|z1|' + l])), ['IP', 'IP']);
  // extending a submitted core range is flagged; it joins only if the ranges are joined
  await page.evaluate(() => { S.assets[0].status['APT-001|z1|L7–L11'] = 'APP'; AZ.d = null; renderAll() });
  const id = await page.evaluate(() => S.assets[0].floors.find(f => f.c === 'L12').id);
  await page.click(`.flp td.c[data-z="z1"][data-f="${id}"]`);
  await page.locator('.flstrip [data-az="rjoin"]').last().click(); // L12 is another typical group, so it starts as its own range
  t = await saveDef(page); assert.match(t, /already submitted or approved/); assert.match(t, /L7–L12/);
  // removing the floors clears the status, and says so
  await page.selectOption('#zs-f', { label: 'L3' }); await page.selectOption('#zs-t', { label: 'L6' }); await page.click('.flstrip [data-az="zput"][data-m="0"]');
  t = await saveDef(page); assert.match(t, /Clear 1 recorded status on levels that are no longer covered/);
  assert.deepEqual(errors, []); await close();
});

test('placing a whole-asset component on floors keeps its Zone record and status', async () => {
  const { page, errors, close } = await open(); await defTab(page, 'comps');
  const id = await page.evaluate(() => { const i = REGS['Fire Strategy'][0].id; S.assets[0].status[i + '|z3|All'] = 'AWC'; AZ.d = null; renderAll(); return i });
  await page.click('.flcr [data-az="zadd"][data-c="Fire Strategy"]');
  await page.selectOption('#zs-f', { label: 'G' }); await page.selectOption('#zs-t', { label: 'L2' }); await page.click('.flstrip [data-az="zput"][data-m="1"]');
  await saveDef(page);
  const r = await page.evaluate(id => { const z = S.assets[0].cz['Fire Strategy'][0]; return { z: [z.id, !!z.zid, z.levels], st: z.levels.map(l => S.assets[0].status[id + '|z3|' + l]) } }, id);
  assert.equal(r.z[0], 'z3'); assert.ok(r.z[1]); assert.ok(r.z[2].length >= 1); assert.ok(r.st.every(x => x === 'AWC'));
  assert.deepEqual(errors, []); await close();
});

test('a new asset: quick setup, main functions, painting, zone register and matrix columns', async () => {
  const { page, errors, close } = await openApp(); await defTab(page, 'assets');
  await page.click('[data-az="add"]'); await page.fill('#fq-b', '2'); await page.fill('#fq-p', '2'); await page.fill('#fq-t', '5, 4'); await page.fill('#fq-ph', '1'); await page.click('[data-az="fquick"]');
  assert.deepEqual(await page.evaluate(() => AZ.d[AZ.cur].floors.map(f => f.c + f.k + f.g)), ['B2B', 'B1B', 'GG', 'L1P', 'L2P', 'L3TA', 'L4TA', 'L5TA', 'L6TA', 'L7TA', 'L8TB', 'L9TB', 'L10TB', 'L11TB', 'L12PH', 'RoofR']);
  // main function in bulk
  for (const k of ['k:T', 'k:PH']) await page.selectOption('[data-az="fpick"]', k);
  await page.selectOption('#fb-f', 'R'); await page.click('[data-az="fbatch"]');
  let r = await page.evaluate(() => { const a = AZ.d[AZ.cur]; return { uses: a.uses, z: a.zones.map(z => [z.name, z.levels]), n: a.sel.length } });
  assert.deepEqual(r.uses, ['R']); assert.ok(r.n > 5); assert.deepEqual(r.z, [['Typical residential', ['L3–L7', 'L8–L11']], ['Penthouse', ['L12']]]);
  // change one floor to office: it leaves the residential zone
  await page.selectOption('#flw [aria-label="Main function of L3"]', 'O');
  r = await page.evaluate(() => { const a = AZ.d[AZ.cur]; return { uses: a.uses, res: a.zones[0].levels, off: a.cz['Office Floor / Workplace'].map(z => z.levels) } });
  assert.deepEqual(r, { uses: ['R', 'O'], res: ['L4–L7', 'L8–L11'], off: [['L3']] });
  await defTab(page, 'comps'); await page.click('[data-az="cfill"]');
  assert.deepEqual(await page.evaluate(() => AZ.d[AZ.cur].cz['Building Core'][0].levels), ['B2', 'B1', 'G', 'L1', 'L2', 'L3–L7', 'L8–L11', 'L12', 'Roof']);
  // drag to clear L8 to L10 of the core
  const cell = async l => page.evaluate(l => { const a = AZ.d[AZ.cur], c = document.querySelector(`.flp td.c[data-z="${a.cz['Building Core'][0].id}"][data-f="${a.floors.find(f => f.c === l).id}"]`); c.scrollIntoView({ block: 'center', inline: 'center' }); const q = c.getBoundingClientRect(); return [q.x + q.width / 2, q.y + q.height / 2] }, l);
  await cell('L10'); const a = await cell('L9'); const top = [a[0], a[1] - 21], bot = [a[0], a[1] + 21];
  await page.mouse.move(...top); await page.mouse.down(); await page.mouse.move(...bot); await page.mouse.up();
  assert.deepEqual(await page.evaluate(() => AZ.d[AZ.cur].cz['Building Core'][0].levels), ['B2', 'B1', 'G', 'L1', 'L2', 'L3–L7', 'L11', 'L12', 'Roof']);
  await saveDef(page); await page.click('#azbar [data-v="zones"]');
  assert.match(await page.locator('.pzrg').innerText(), /L3–L7, L11, L12/);
  const cols1 = await page.evaluate(() => { const a = S.assets[S.assets.length - 1]; return cols(a, 'Building Core').length }); assert.equal(cols1, 9);
  // rebuild with more floors: placement carries on up, nothing is lost
  await page.click('#azbar [data-v="assets"]'); await page.fill('#fq-t', '5, 6'); await page.click('[data-az="fquick"]');
  assert.deepEqual(await page.evaluate(() => AZ.d[AZ.cur].zones.map(z => z.levels)), [['L4–L7', 'L8–L13'], ['L14']]);
  // a duplicate gets its own floor and zone ids
  await page.click('[data-az="dup"] >> nth=2');
  const d = await page.evaluate(() => { const [x, y] = [AZ.d[2], AZ.d[3]], ids = new Set(x.floors.map(f => f.id)); return { same: JSON.stringify(x.zones.map(z => z.levels)) === JSON.stringify(y.zones.map(z => z.levels)), clash: y.floors.some(f => ids.has(f.id)), zid: y.zones[0].zid !== x.zones[0].zid } });
  assert.deepEqual(d, { same: true, clash: false, zid: true });
  await saveDef(page);
  for (const pg of ['matrix', 'summary', 'prog', 'overdue', 'dep', 'sa', 'flags']) await goPage(page, pg);
  assert.deepEqual(errors, []); await close();
});
