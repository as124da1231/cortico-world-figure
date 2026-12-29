import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rename, rm, lstat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { build } from 'esbuild';
import { unzipSync } from 'fflate';
import { coreState, downloadRuntime, ensureCore, restoreCore, storeCore, verifiedCore, CORE_FILE } from './core.ts';

// Live2D/CubismWebFramework release 5-r.5. Build only the modules Figure imports.
const REVISION = '198a3769c26ca3d7b600e932590433badd392edd';
const FRAMEWORK_URL = `https://codeload.github.com/Live2D/CubismWebFramework/zip/${REVISION}`;
const ARCHIVE_BYTES = 214305;
const ARCHIVE_SHA = 'f88f0132fc160b63bb633c869e5332c07498e778303cb1f26db8d4dba9a467cb';
const SHADERS_HEADER = '// Generated locally from Live2D Cubism Web Framework shaders.\n';
const files = ['framework.js', 'shaders.js'] as const;
const legacy = [
  'fc7e3740acecc341155e75eb2494343474462a8ad8cb1eeac68b618a744c9f0c',
  'c2420f2873289bd3323a8e350ec044c3dd18d0d8be3ea9b57880ca49d56250ea',
];
const current = ['13683d9ba99763096b2472799038cc64c597e4d1591747cdcbe92f1f8b8902b1', '66d952aa141da40eb99597f52d6c43208eaaa307001d31e423c87c4a6932c3a5'];
const sdk6 = ['1ef3092e530623120842e2d55db2971da8cd73a2bb2b84899d6df4d68121c864', '0c5c2c492cb8f8150f96996851c984494bab8ad29fde1162fd4e3137b859d5f4'];
const accepted = [legacy, current, sdk6];

// Only official Web SDK archives. Verify the entire ZIP before opening any entry.
const sdkArchives = [
  { revision:'5-r.5', bytes:20708681, digest:'67064a7fb1812cf502f5c4a03bfe12cc638c75a621bb4acf06bb28763df06ba0', outputs:current },
  { revision:'5-r.6', bytes:20695636, digest:'7c7dbc17041369793f410a95026256ee2396fbf1590474d07e6e2142d7190ac5', outputs:sdk6 },
];
export const SDK_ZIP_LIMIT = Math.max(...sdkArchives.map(item => item.bytes));
const sha256 = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');
const textHash = (bytes: Uint8Array) => sha256(Buffer.from(Buffer.from(bytes).toString('utf8').replace(/\r\n/g, '\n')));
const matches = (data: readonly Uint8Array[], hashes: readonly string[]) =>
  data.length === files.length && data.every((bytes, index) => textHash(bytes) === hashes[index]);

async function inspectFramework(dir: string) {
  const parts = await Promise.all(files.map(async file => {
    try {
      const path = join(dir, file);
      const info = await lstat(path);
      if (info.isFile() && info.size <= 256 * 1024) return await readFile(path);
    } catch { /* A missing or unreadable file can be restored. */ }
    return null;
  }));
  const [framework, shaders] = parts;
  const first = framework && textHash(framework);
  const second = shaders && textHash(shaders);
  const compatible = accepted.find(pair => pair[0] === first);
  const frameworkOk = !!compatible;
  const shadersOk = compatible ? compatible[1] === second : accepted.some(pair => pair[1] === second);
  return { frameworkOk, shadersOk, data:framework && shaders && frameworkOk && shadersOk ? [framework, shaders] : null };
}

export async function cubismRuntimeState(dir: string) {
  const [core, {frameworkOk, shadersOk, data}] = await Promise.all([coreState(dir), inspectFramework(dir)]);
  return {
    ...core,
    coreOk:core.ok, frameworkOk, shadersOk,
    ok: core.ok && data !== null,
    bytes: core.bytes + (data?.reduce((size, part) => size + part.length, 0) ?? 0),
    note: core.note || (!core.ok ? 'Core 尚未准备好' : data ? '' : 'Live2D Framework 或着色器尚未准备好'),
  };
}

/** Pure inputs come from one pinned, verified official archive. Never run its scripts. */
export async function compileCubismFramework(archive: Uint8Array, cache: string) {
  if (archive.length !== ARCHIVE_BYTES || sha256(archive) !== ARCHIVE_SHA) {
    throw new Error('Live2D Framework 官方源码包校验失败');
  }
  return compileFramework(archive, cache, `CubismWebFramework-${REVISION}/`, '5-r.5');
}

async function compileFramework(archive: Uint8Array, cache: string, prefix: string, revision: string) {
  const sourcePath = /^src\/(?:[a-z0-9_-]+\/)*[a-z0-9_.-]+\.ts$/i;
  const shaderPath = /^Shaders\/WebGL\/[a-z0-9_-]+\.(?:frag|vert)$/i;
  const entries = unzipSync(archive, {
    filter: ({name}) => name.startsWith(prefix)
      && (sourcePath.test(name.slice(prefix.length)) || shaderPath.test(name.slice(prefix.length))),
  });
  const dir = await mkdtemp(join(cache, 'framework-build-'));
  try {
    const shaders: Record<string, string> = {};
    for (const name of Object.keys(entries).sort()) {
      const relative = name.slice(prefix.length);
      const source = Buffer.from(entries[name]).toString('utf8').replace(/\r\n/g, '\n');
      if (shaderPath.test(relative)) {
        shaders[relative.slice('Shaders/WebGL/'.length)] = source;
      } else {
        const file = join(dir, relative);
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, source);
      }
    }
    if (Object.keys(shaders).length !== (revision === '5-r.6' ? 16 : 13)) throw new Error('Live2D Framework 着色器不完整');
    const result = await build({
      absWorkingDir: dir,
      stdin: {
        resolveDir: dir,
        contents: [
          "export { CubismFramework } from './src/live2dcubismframework';",
          "export { CubismMatrix44 } from './src/math/cubismmatrix44';",
          "export { CubismModelSettingJson } from './src/cubismmodelsettingjson';",
          "export { CubismShaderManager_WebGL } from './src/rendering/cubismshader_webgl';",
          "export { CubismUserModel } from './src/model/cubismusermodel';",
        ].join('\n'),
      },
      bundle: true,
      write: false,
      platform: 'browser',
      format: 'esm',
      target: 'es2022',
      minify: true,
      banner: { js: `// Copyright(c) Live2D Inc. Compiled locally from CubismWebFramework ${revision}. See LICENSE-live2d-components.txt.` },
      legalComments: 'inline',
      logLevel: 'silent',
    }).catch(() => { throw new Error('Framework 编译失败，请检查 esbuild 运行依赖和缓存目录权限。'); });
    return [Buffer.from(result.outputFiles[0].contents),
      Buffer.from(SHADERS_HEADER + 'export const SHADERS = ' + JSON.stringify(shaders) + ';\n')];
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function writeFramework(dir: string, data: readonly Uint8Array[]) {
  for (const [index, file] of files.entries()) {
    const target = join(dir, file);
    const temporary = `${target}.${randomUUID()}.part`;
    try {
      await writeFile(temporary, data[index], {flag: 'wx'});
      await rename(temporary, target);
    } finally {
      await rm(temporary, {force: true});
    }
  }
}

/** Only verified local files are reused. Never request network access on host startup. */
export async function restoreCubismRuntime(dir: string, previous: readonly string[]) {
  const hasCore = await restoreCore(dir, previous);
  if (!(await inspectFramework(dir)).data) {
    for (const candidate of new Set(previous)) {
      const {data} = await inspectFramework(candidate);
      if (!data) continue;
      await mkdir(dir, {recursive:true});
      await writeFramework(dir, data);
      return hasCore;
    }
    return false;
  }
  return hasCore;
}

export async function importCubismSdk(dir: string, archive: Buffer) {
  const sdk = sdkArchives.find(item => item.bytes === archive.length && item.digest === sha256(archive));
  if (!sdk) throw new Error('SDK 校验失败。请选择官网原始的 Cubism SDK for Web 5-r.5 或 5-r.6 ZIP，无需解压。');
  const prefix = 'CubismSdkForWeb-' + sdk.revision + '/';
  const path = prefix + 'Core/' + CORE_FILE;
  const core = Buffer.from(unzipSync(archive, {filter:entry => entry.name === path})[path] ?? []);
  if (!verifiedCore(core)) throw new Error('SDK 中的 Core 未通过校验。');
  const state = await cubismRuntimeState(dir);
  await mkdir(dir, { recursive:true });
  if (!state.frameworkOk || !state.shadersOk) {
    const parts = await compileFramework(archive, dir, prefix + 'Framework/', sdk.revision);
    if (!matches(parts, sdk.outputs)) throw new Error('SDK 的 Framework 或着色器编译校验失败。');
    await writeFramework(dir, parts);
  }
  if (!state.coreOk) await storeCore(dir, core);
  return checkPrepared(dir);
}

async function checkPrepared(dir: string) {
  const state = await cubismRuntimeState(dir);
  if (!state.ok) throw new Error('Live2D 运行组件写入后校验失败，请检查缓存目录权限和剩余空间。');
  return state;
}

export async function ensureCubismRuntime(dir: string, previous: readonly string[], say: (line: string) => void) {
  if (await restoreCubismRuntime(dir, previous)) return checkPrepared(dir);
  await ensureCore(dir, say);
  if (!(await inspectFramework(dir)).data) {
    say('从 Live2D 官方仓库获取 Web Framework…');
    const archive = await downloadRuntime(FRAMEWORK_URL, ARCHIVE_BYTES, say).catch(error => {
      throw new Error('获取 Framework 失败：' + error.message + '。请检查 GitHub 连接或导入官方 SDK。');
    });
    const data = await compileCubismFramework(archive, dir);
    if (!matches(data, current)) throw new Error('Framework 或着色器编译校验失败，请检查扩展更新。');
    await writeFramework(dir, data);
  }
  return checkPrepared(dir);
}
