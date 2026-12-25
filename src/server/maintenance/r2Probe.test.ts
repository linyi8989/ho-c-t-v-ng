import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { probeR2 } from './r2Probe';

const env = {
  R2_ENDPOINT: 'https://' + 'a'.repeat(32) + '.r2.cloudflarestorage.com/',
  R2_BUCKET_NAME: 'appmsdieu',
  R2_ACCESS_KEY_ID: randomBytes(16).toString('hex'),
  R2_SECRET_ACCESS_KEY: randomBytes(32).toString('hex'),
};

test('no request for missing or unsafe R2 settings, no values in diagnostics', async () => {
  let calls = 0;
  for (const patch of [
    { R2_ACCESS_KEY_ID: '' }, { R2_SECRET_ACCESS_KEY: ' ' }, { R2_BUCKET_NAME: '../other' },
    { R2_ENDPOINT: 'https://example.invalid' }, { R2_ENDPOINT: env.R2_ENDPOINT + 'other' },
    { R2_ENDPOINT: env.R2_ENDPOINT.replace('https:', 'http:') },
  ]) {
    const result = await probeR2({ ...env, ...patch }, async () => { calls++; throw new Error(); });
    assert.ok('error' in result && result.error.includes(Object.keys(patch)[0]));
    assert.ok(!JSON.stringify(result).includes(env.R2_SECRET_ACCESS_KEY));
  }
  assert.equal(calls, 0);
});

test('only two fixed signed GETs, short expiry and byte range, no secret', async () => {
  const paths: string[] = [];
  const result = await probeR2(env, async (url, options) => {
    const u = new URL(url);
    paths.push(u.pathname);
    assert.equal(u.origin + '/', env.R2_ENDPOINT);
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'error');
    assert.equal(new Headers(options.headers).get('range'), 'bytes=0-31');
    assert.equal(u.searchParams.get('X-Amz-Expires'), '300');
    assert.equal(u.searchParams.get('X-Amz-SignedHeaders'), 'host');
    assert.match(u.searchParams.get('X-Amz-Credential')!, /\/auto\/s3\/aws4_request$/);
    assert.match(u.searchParams.get('X-Amz-Signature')!, /^[0-9a-f]{64}$/);
    const bytes = new Uint8Array(32);
    bytes.set(u.pathname.endsWith('.jpg') ? [255,216,255] : [73,68,51]);
    return new Response(bytes, { status: 206, headers: { 'Content-Range': 'bytes 0-31/1024' } });
  });
  assert.deepEqual(paths.sort(), ['/appmsdieu/test/test.jpg','/appmsdieu/test/test.mp3']);
  assert.ok('files' in result && result.files.every(f => f.url && f.bytes === 1024));
  assert.ok(!JSON.stringify(result).includes(env.R2_SECRET_ACCESS_KEY));
});

test('per-file failures hide upstream body and signed URL, including on timeout', async () => {
  for (const status of [403,404,500,200,206,0]) {
    const result = await probeR2(env, async url => {
      if (!status) throw new Error(url);
      return new Response('sensitive upstream text', { status, headers: { 'Content-Range': 'bytes 0-31/1024' } });
    });
    assert.ok('files' in result && result.files.every(f => f.error && !f.url));
    assert.doesNotMatch(JSON.stringify(result), /sensitive|Signature|cloudflarestorage/);
  }
});
