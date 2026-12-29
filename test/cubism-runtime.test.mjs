import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { CORE_FILE, CORE_URLS, coreState, downloadRuntime, storeCore, verifiedCore } from '../src/core.ts';
import { cubismRuntimeState, restoreCubismRuntime, ensureCubismRuntime, importCubismSdk } from '../src/cubism-runtime.ts';
import { LIVE2D } from '../src/index.ts';
import { makeCtx } from './_ctx.mjs';

async function temp(t) {
  const dir = await mkdtemp(join(tmpdir(), 'figure-sdk-test-'));
  t.after(() => rm(dir, {recursive:true,force:true}));
  return dir;
}

test('unknown builds and repacked SDKs fail before any files are written', async t => {
  const dir = await temp(t);
  for (const bytes of [228042,233651]) {
    const fake = Buffer.alloc(bytes);
    assert.equal(verifiedCore(fake), false);
    await assert.rejects(storeCore(dir, fake), /已验证版本/);
  }
  await assert.rejects(importCubismSdk(dir, Buffer.alloc(20695636)), /SDK 校验失败/);
  assert.deepEqual(await readdir(dir), []);
});

test('a temporary transport failure retries once, while repeated failures stop', async () => {
  let attempts = 0;
  const timeout = Object.assign(Error('timeout'), {code:'ETIMEDOUT'});
  const result = await downloadRuntime(CORE_URLS[0], 100, () => {}, async () => {
    if (++attempts === 1) throw timeout;
    return Buffer.from('ok');
  });
  assert.equal(attempts, 2);
  assert.equal(result.toString(), 'ok');
  attempts = 0;
  await assert.rejects(downloadRuntime(CORE_URLS[0], 100, () => {}, async () => {
    attempts++;
    throw timeout;
  }), /超时/);
  assert.equal(attempts, 2);
});

test('a new installation requires explicit consent and never trusts unknown SDK files', async t => {
  const dir = await temp(t);
  const world = LIVE2D.create(makeCtx(dir, {enabled:true,figuresDir:join(dir,'figures')}));
  await world.start({});
  t.after(() => world.stop());
  const invoke = (m,args=[]) => world.webUi('zh').invoke('workbench',m,args);
  await assert.rejects(invoke('coreRestore'), /许可/);
  await assert.rejects(invoke('coreImport',[false, 'YWJj']), /许可/);
  assert.equal((await invoke('core')).consentAt, null);
  await assert.rejects(invoke('coreImport',[true, 'YWJj']), /SDK 校验失败/);
  const state = await invoke('core');
  assert(state.consentAt);
  assert(!state.ok && !state.coreOk && !state.frameworkOk && !state.shadersOk);
});

test('local recovery rejects a corrupted pack without modifying its files', async t => {
  const root = await temp(t);
  const pack = join(root,'pack');
  await mkdir(pack);
  for (const file of [CORE_FILE,'framework.js','shaders.js']) await writeFile(join(pack,file),'corrupt');
  assert.equal(await restoreCubismRuntime(join(root,'sdk'), [pack]), false);
  assert.equal((await coreState(join(root,'sdk'))).present, false);
  assert.equal(await readFile(join(pack,CORE_FILE),'utf8'),'corrupt');
});

test('verified files restore an empty cache from different local sources without network', {skip:!process.env.L2D_CORE}, async t => {
  const root = await temp(t);
  const dir = join(root,'cache'), a=join(root,'a'), b=join(root,'b');
  await Promise.all([mkdir(a),mkdir(b)]);
  const src = process.env.L2D_CORE;
  await cp(src,join(a, CORE_FILE));
  await writeFile(join(b,CORE_FILE),'corrupt');
  for (const file of ['framework.js','shaders.js']) await cp(join(dirname(src),file),join(b,file));
  const unexpectedDownload = () => assert.fail('An available cache should not need a download');
  const state = await ensureCubismRuntime(dir,[b,a],unexpectedDownload);
  assert(state.ok && state.frameworkOk && state.shadersOk && state.coreOk);
  await writeFile(join(dir,'shaders.js'),'invalid');
  const before = await cubismRuntimeState(dir);
  assert(before.coreOk && before.frameworkOk && !before.shadersOk && !before.ok);
  assert.equal((await ensureCubismRuntime(dir,[b],unexpectedDownload)).ok, true);
  assert.equal((await ensureCubismRuntime(dir,[],unexpectedDownload)).ok, true);
  await assert.rejects(importCubismSdk(dir,Buffer.from('broken')), /SDK 校验失败/);
  assert.equal((await cubismRuntimeState(dir)).ok,true);
});

for (const revision of [5,6]) {
  const source = process.env['L2D_SDK_ZIP_' + revision];
  test('official SDK 5-r.'+revision+' imports offline and survives a restart', {skip:!source}, async t => {
    const dir = await temp(t);
    const cfg = {enabled:true, figuresDir:join(dir,'figures')};
    const world = LIVE2D.create(makeCtx(dir,cfg));
    await world.start({});
    const call = (method,args) => world.webUi('zh').invoke('workbench',method,args);
    const raw = await readFile(source);
    try {
      const ready = await call('coreImport',[true,raw.toString('base64')]);
      assert(ready.coreOk && ready.frameworkOk && ready.shadersOk && ready.ok && ready.consentAt);
      assert.deepEqual((await readdir(join(dir,'figure','sdk'))).sort(), ['framework.js',CORE_FILE,'shaders.js']);
      assert.equal(ready.sha256.slice(0,12), revision===5?'8741f739779b':'425e88dbf502');
    } finally { await world.stop(); }
    const cache = join(dir,'figure','sdk');
    const backup = join(cfg.figuresDir,'model','sdk');
    await cp(cache,backup,{recursive:true});
    await rm(cache,{recursive:true,force:true});
    const restarted = LIVE2D.create(makeCtx(dir,cfg));
    await restarted.start({});
    try {
      const result = await restarted.webUi('zh').invoke('workbench','core',[]);
      assert(result.ok && result.consentAt);
    } finally { await restarted.stop(); }
  });
}
