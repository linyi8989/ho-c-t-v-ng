import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createReadingHighlightStyleAllocator,
  createReadingHighlightRunStyleResolver,
  nextReadingHighlightStyle,
  READING_HIGHLIGHT_STYLE_STORAGE_KEY,
  type ReadingHighlightStyleStorage,
} from './readingHighlightStyle';

test('the first brush can start at any of the four styles, then every run cycles without repeating', () => {
  for (const [sample, initial] of [[0, 1], [.25, 2], [.5, 3], [.999, 4]]) {
    const allocate = createReadingHighlightStyleAllocator({ random: () => sample });
    const styles = Array.from({ length: 8 }, allocate);
    assert.equal(styles[0], initial);
    assert.equal(new Set(styles.slice(0, 4)).size, 4);
    assert.deepEqual(styles.slice(0, 4), styles.slice(4));
    assert.ok(styles.slice(1).every((style, index) => style !== styles[index]));
  }
});

test('fresh page allocators read only the last brush number so each reload changes style', () => {
  const values = new Map<string, string>();
  const writes: Array<[string, string]> = [];
  const storage: ReadingHighlightStyleStorage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => { writes.push([key, value]); values.set(key, value); },
  };
  const reloads = Array.from({ length: 6 }, () => createReadingHighlightStyleAllocator({ storage: () => storage, random: () => .5 })());
  assert.deepEqual(reloads, [3, 4, 1, 2, 3, 4]);
  assert.equal(values.size, 1);
  assert.ok(writes.every(([key, value]) => key === READING_HIGHLIGHT_STYLE_STORAGE_KEY && /^[1-4]$/.test(value)));
});

test('invalid saved metadata and random values never produce an invalid style', () => {
  for (const saved of [null, undefined, '', ' 2 ', '2.0', '05', 0, 5, NaN, {}, ['2']]) {
    assert.equal(nextReadingHighlightStyle(saved, () => .75), 4);
  }
  for (const sample of [NaN, Infinity, -Infinity, -4]) assert.equal(nextReadingHighlightStyle(undefined, () => sample), 1);
  assert.equal(nextReadingHighlightStyle(undefined, () => 1), 4);
  assert.equal(nextReadingHighlightStyle(undefined, () => { throw new Error('Unavailable entropy'); }), 1);
  for (const previous of [1, 2, 3, 4, '1', '2', '3', '4']) {
    assert.equal(nextReadingHighlightStyle(previous, () => { throw new Error('Must not use entropy after the first run'); }), Number(previous) % 4 + 1);
  }
});

test('blocked storage reads or writes keep new runs working and do not reuse a stale saved style', () => {
  const denied = createReadingHighlightStyleAllocator({ storage: () => { throw new Error('SecurityError'); }, random: () => .25 });
  assert.deepEqual([denied(), denied(), denied(), denied()], [2, 3, 4, 1]);
  const readDenied = createReadingHighlightStyleAllocator({ storage: () => ({ getItem: () => { throw new Error('Blocked read'); }, setItem: () => {} }), random: () => 0 });
  assert.deepEqual([readDenied(), readDenied()], [1, 2]);
  const writeDenied = createReadingHighlightStyleAllocator({ storage: () => ({ getItem: () => '2', setItem: () => { throw new Error('Blocked write'); } }) });
  assert.deepEqual([writeDenied(), writeDenied(), writeDenied()], [3, 4, 1]);
});

test('internal remounts retain the run brush while a genuinely new run advances it', () => {
  let allocations = 0;
  const allocate = createReadingHighlightStyleAllocator({ random: () => 0 });
  const resolve = createReadingHighlightRunStyleResolver(() => { allocations += 1; return allocate(); });
  assert.equal(resolve('owner:set:version:run-a'), 1);
  assert.equal(resolve('owner:set:version:run-a'), 1);
  assert.equal(resolve('owner:set:version:run-b'), 2);
  assert.equal(resolve('owner:set:version:run-a'), 1);
  assert.equal(allocations, 2);
  assert.equal(resolve('other-owner:set:version:run-a'), 3);
});

test('browser reload clears run identities but reads the last numeric brush to change the same run style', () => {
  const values = new Map<string, string>();
  const writes: Array<[string, string]> = [];
  const storage: ReadingHighlightStyleStorage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value); writes.push([key, value]); },
  };
  const page = () => createReadingHighlightRunStyleResolver(createReadingHighlightStyleAllocator({ storage: () => storage, random: () => .5 }));
  const firstPage = page();
  assert.equal(firstPage('private-run-identity'), 3);
  assert.equal(firstPage('private-run-identity'), 3);
  const reloadedPage = page();
  assert.equal(reloadedPage('private-run-identity'), 4);
  assert.equal(reloadedPage('private-run-identity'), 4);
  assert.deepEqual(writes, [[READING_HIGHLIGHT_STYLE_STORAGE_KEY, '3'], [READING_HIGHLIGHT_STYLE_STORAGE_KEY, '4']]);
  assert.ok(!JSON.stringify([...values]).includes('private-run-identity'));
});

test('run cache remains bounded and retains a recently used active run', () => {
  let allocations = 0;
  const resolve = createReadingHighlightRunStyleResolver(() => { allocations += 1; return 1; });
  resolve('active-run');
  for (let index = 0; index < 31; index += 1) resolve(`other-${index}`);
  resolve('active-run');
  resolve('new-run');
  assert.equal(allocations, 33);
  resolve('active-run');
  assert.equal(allocations, 33);
  resolve('other-0');
  assert.equal(allocations, 34);
});

test('anonymous fixtures without a run identity still allocate normally', () => {
  const resolve = createReadingHighlightRunStyleResolver(createReadingHighlightStyleAllocator({ random: () => 0 }));
  assert.deepEqual([resolve(), resolve(''), resolve('  '), resolve()], [1, 2, 3, 4]);
});
