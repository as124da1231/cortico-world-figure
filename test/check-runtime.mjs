import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ensureCubismRuntime, cubismRuntimeState } from '../src/cubism-runtime.ts';

if (!process.argv.includes('--license-accepted')) {
  throw Error('请先阅读并确认 Live2D Core 和 SDK 许可，再使用 --license-accepted 执行联网检查。');
}
const cache = await mkdtemp(join(tmpdir(), 'figure-runtime-check-'));
try {
  assert.equal((await cubismRuntimeState(cache)).ok, false);
  const state = await ensureCubismRuntime(cache, [], message => console.log(message));
  assert(state.ok && state.coreOk && state.frameworkOk && state.shadersOk);
  console.log('Core、Framework 和着色器均已校验', state.version, state.bytes, state.sha256);
} finally {
  await rm(cache, {recursive:true, force:true});
}
