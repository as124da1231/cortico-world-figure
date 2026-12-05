import { copyFile, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { transform } from 'esbuild';

export const PACK_RUNTIME_VERSION = '4.4.1';

const humanoidBackends = [
  'pet-body.js', 'live2d.js', 'native-actions.js', 'native-combination.js', 'wardrobe.js', 'wardrobe-slots.js',
  'render-config.js', 'render-quality.js', 'role-values.js', 'soullink.js', 'voice-playback.js',
  'body-crop.js', 'crop-config.js', 'gaze-config.js', 'click-reaction.js', 'figure-body.js',
  'performance-plan.js', 'performance-playback.js',
];

const bongoBackends = [
  'bongo-runtime.js', 'bongo-config.js', 'bongo.js', 'voice-playback.js',
];

export function packBackends(format) {
  if (format === 'bongocat') return [...bongoBackends];
  if (format === 'live2d') return [...humanoidBackends];
  return [...new Set([...humanoidBackends, ...bongoBackends])];
}

export async function copyPackBackend(runtime, pack, file) {
  const source = join(runtime, 'backends', file);
  const destination = join(pack, 'backends', file);
  await mkdir(join(pack, 'backends'), { recursive: true });
  if (file === 'pet-body.js') {
    const bytes = await readFile(source);
    const { code } = await transform(bytes.toString('utf8'), {
      loader: 'js', sourcefile: file, minify: true, keepNames: true, legalComments: 'inline',
    });
    const header = '// Adapted from Coopanion web/kit/body.js (Pal AI Lab, AGPL-3.0-or-later). See LICENSE and LICENSES.txt.\n';
    const compact = Buffer.from(header + code);
    await writeFile(destination, compact.length < bytes.length ? compact : bytes);
  } else {
    await copyFile(source, destination);
  }
}

/** Copy lightweight Pixi-free easy-live2d core + MIT license into BongoCat packs. */
export async function writePackEasyLive2d(runtime, pack) {
  const source = join(runtime, 'vendor', 'easy-live2d');
  const target = join(pack, 'vendor', 'easy-live2d');
  await mkdir(target, { recursive: true });
  for (const name of await readdir(source)) {
    const original = join(source, name);
    if (!(await stat(original)).isFile()) continue;
    const destination = join(target, name);
    if (name.endsWith('.js')) {
      const bytes = await readFile(original);
      const { code } = await transform(bytes.toString('utf8'), {
        loader: 'js', sourcefile: name, minify: true, keepNames: true, legalComments: 'inline',
      });
      const compact = Buffer.from('// Adapted from Panzer-Jack/easy-live2d v1.2.0 (MIT). See vendor/easy-live2d/LICENSE.\n' + code);
      await writeFile(destination, compact.length < bytes.length ? compact : bytes);
    } else {
      await copyFile(original, destination);
    }
  }
}

/** Keep SoulLink's module layout and license while reducing the generated copy. */
export async function writePackSoulLink(runtime, pack) {
  const source = join(runtime, 'vendor', 'soullink');
  const target = join(pack, 'vendor', 'soullink');
  await mkdir(target, { recursive: true });
  for (const name of await readdir(source)) {
    const original = join(source, name);
    if (!(await stat(original)).isFile()) continue;
    const destination = join(target, name);
    if (name.endsWith('.js')) {
      const bytes = await readFile(original);
      const { code } = await transform(bytes.toString('utf8'), {
        loader: 'js', sourcefile: name, minify: true, keepNames: true, legalComments: 'inline',
      });
      const compact = Buffer.from('// Minified for this Figure pack. See LICENSE and README.md.\n' + code);
      await writeFile(destination, compact.length < bytes.length ? compact : bytes);
    } else await copyFile(original, destination);
  }
}

export const PACK_LICENSES_TEXT = `本形象包 / This figure pack
========================================

包里运行着多块代码，各自许可如下。
The files in this pack come from separate sources, each under its own license.

1. figure.js、backends/（人形包内含派生自 Coopanion web/kit/body.js 的 backends/pet-body.js，Copyright Pal AI Lab）
   Live2D 模型一键安装 / Live2D One-Click Install
   GNU Affero General Public License v3.0 or later（含上游 Steamworks 附加许可）
   附加许可仅覆盖本项目作者有权许可的代码，见 LICENSE；不覆盖 sdk/ 或用户素材。
   完整文本：同目录 LICENSE
   源码：https://github.com/as124da1231/cortico-world-figure
   Copyright (C) 2026 as124da1231

2. sdk/
   Live2D Cubism SDK for Web（framework.js、shaders.js）
     Live2D Open Software License
     完整文本：sdk/LICENSE-live2d-components.txt
   Live2D Cubism Core（live2dcubismcore.min.js）
     Live2D Proprietary Software License
     完整文本：sdk/LICENSE-live2d-core.txt
   Copyright (C) Live2D Inc.
   本包含 Live2D Cubism Core，仅供本机使用，请勿上传、分享或再次分发。
   Contains Live2D Cubism Core. Use locally; do not upload, share or redistribute this pack.

3. vendor/soullink/（人形 Live2D 包）
   SoulLink Emotion Engine 0.2.0-beta.1
   Apache License 2.0
   完整文本：vendor/soullink/LICENSE
   Copyright 2026 Soullink Emotion contributors

4. vendor/easy-live2d/（BongoCat 挂件包）
   easy-live2d v1.2.0（无 Pixi 轻量模块化核心适配）
   MIT License
   完整文本：vendor/easy-live2d/LICENSE
   Copyright (c) 2024-2026 Panzer_Jack (https://github.com/Panzer-Jack/easy-live2d)
   BongoCat 参数映射与 Mver 键位约定参考 ayangweb/BongoCat (Apache-2.0) 与 ayangweb/BongoCat-Converter (MIT)。

模型、贴图、moc3 由使用者自行提供，不在上述许可范围内，版权归原作者所有。
Models, textures and moc3 files are supplied by the user and are not covered
by these licenses.
`;
