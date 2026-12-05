import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseFigureJson, readPackManifest } from './pack-manifest.ts';
import { assertRegularTree } from './pipeline.ts';
import { BONGO_MODE_LABELS, buildBongoManifestCapabilities } from '../workbench/tools/bongo-package.mjs';
import { normalizeBongoSettings } from '../workbench/pack/backends/bongo-config.js';

export interface BongoActionItem {
  id: string;
  optionId?: string;
  group?: string;
  index: number;
  name: string;
  labelZh: string;
  labelEn?: string;
  file: string;
  seconds: number;
  loop?: boolean;
  expose: boolean;
  wardrobe?: boolean;
}

export interface BongoPackDetail {
  id: string;
  nameZh: string;
  nameEn: string;
  aboutZh: string;
  aboutEn: string;
  mode: string;
  modeLabelZh: string;
  isMver: boolean;
  legacy: boolean;
  hasBackground: boolean;
  keyCounts: { left: number; right: number };
  settings: ReturnType<typeof normalizeBongoSettings>;
  actions: {
    motions: BongoActionItem[];
    expressions: BongoActionItem[];
  };
}

export async function isBongoPackDir(packDir: string): Promise<boolean> {
  if (existsSync(join(packDir, 'bongo.json'))) return true;
  const build = await readFile(join(packDir, 'build.json'), 'utf8').then(parseFigureJson).catch(() => null);
  return build?.sourceFormat === 'bongocat';
}

export async function bongoDetail(packDir: string): Promise<BongoPackDetail> {
  await assertRegularTree(packDir);
  const manifest = await readPackManifest(packDir);
  const nameObj = (manifest.name ?? {}) as Record<string, unknown>;
  const aboutObj = (manifest.about ?? {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  const cleanAbout = (v: unknown) => (v === '—' ? '' : str(v));

  const bongoPath = join(packDir, 'bongo.json');
  if (existsSync(bongoPath)) {
    const data = parseFigureJson(await readFile(bongoPath, 'utf8'));
    const mode = typeof data.mode === 'string' ? data.mode : 'standard';
    const modeLabelZh = (BONGO_MODE_LABELS as Record<string, { zh: string }>)[mode]?.zh ?? '标准键鼠';
    return {
      id: manifest.id,
      nameZh: str(nameObj.zh) || manifest.id,
      nameEn: str(nameObj.en) || manifest.id,
      aboutZh: cleanAbout(aboutObj.zh),
      aboutEn: cleanAbout(aboutObj.en),
      mode,
      modeLabelZh,
      isMver: Boolean(data.isMver),
      legacy: false,
      hasBackground: Boolean(data.resources?.background?.file),
      keyCounts: {
        left: Object.keys(data.resources?.leftKeys ?? {}).length,
        right: Object.keys(data.resources?.rightKeys ?? {}).length,
      },
      settings: normalizeBongoSettings(data.settings),
      actions: {
        motions: Array.isArray(data.actions?.motions) ? data.actions.motions : [],
        expressions: Array.isArray(data.actions?.expressions) ? data.actions.expressions : [],
      },
    };
  }

  // Legacy pre-4.4.1 BongoCat pack fallback
  return {
    id: manifest.id,
    nameZh: str(nameObj.zh) || manifest.id,
    nameEn: str(nameObj.en) || manifest.id,
    aboutZh: cleanAbout(aboutObj.zh),
    aboutEn: cleanAbout(aboutObj.en),
    mode: 'standard',
    modeLabelZh: '标准键鼠',
    isMver: false,
    legacy: true,
    hasBackground: false,
    keyCounts: { left: 0, right: 0 },
    settings: normalizeBongoSettings({ placement: 'pin' }),
    actions: { motions: [], expressions: [] },
  };
}

export interface BongoSavePatch {
  nameZh?: string;
  nameEn?: string;
  aboutZh?: string;
  aboutEn?: string;
  settings?: Record<string, unknown>;
  actions?: {
    motions?: Array<{ id: string; labelZh?: string; expose?: boolean }>;
    expressions?: Array<{ id: string; labelZh?: string; expose?: boolean; wardrobe?: boolean }>;
  };
}

export async function saveBongoPack(packDir: string, patch: BongoSavePatch): Promise<BongoPackDetail> {
  await assertRegularTree(packDir);
  for (const key of ['nameZh', 'nameEn', 'aboutZh', 'aboutEn'] as const) {
    const val = patch[key];
    if (val !== undefined) {
      if (typeof val !== 'string' || val.length > (key.startsWith('name') ? 120 : 1000)) {
        throw new Error('名称或简介格式无效');
      }
      if (key.startsWith('name') && !val.trim()) throw new Error('名称不能为空');
    }
  }

  const manifestFile = join(packDir, 'figure.json');
  const originalManifestText = await readFile(manifestFile, 'utf8');
  const manifest = parseFigureJson(originalManifestText);

  if (patch.nameZh || patch.nameEn) {
    manifest.name = { ...(manifest.name ?? {}) };
    if (patch.nameZh) manifest.name.zh = patch.nameZh.trim();
    if (patch.nameEn) manifest.name.en = patch.nameEn.trim();
    const modelAxis = Array.isArray(manifest.axes) ? manifest.axes.find((a: any) => a?.id === 'model') : null;
    if (modelAxis?.options?.length === 1) {
      modelAxis.options[0].name = {
        ...(modelAxis.options[0].name ?? {}),
        ...(patch.nameZh ? { zh: patch.nameZh.trim() } : {}),
        ...(patch.nameEn ? { en: patch.nameEn.trim() } : {}),
      };
    }
  }
  if (patch.aboutZh !== undefined || patch.aboutEn !== undefined) {
    manifest.about = { ...(manifest.about ?? {}) };
    if (patch.aboutZh !== undefined) manifest.about.zh = patch.aboutZh.trim();
    if (patch.aboutEn !== undefined) manifest.about.en = patch.aboutEn.trim();
    if (!Object.values(manifest.about).some((v) => typeof v === 'string' && v.trim())) {
      manifest.about.zh = '—';
    }
  }

  const bongoFile = join(packDir, 'bongo.json');
  const hasBongoJson = existsSync(bongoFile);
  const originalBongoText = hasBongoJson ? await readFile(bongoFile, 'utf8') : '';
  if (hasBongoJson) {
    const bongoData = parseFigureJson(originalBongoText);
    const mergedSettings = normalizeBongoSettings({
      ...(bongoData.settings ?? {}),
      ...(patch.settings ?? {}),
    });
    bongoData.settings = mergedSettings;

    const motionPatches = new Map(
      (patch.actions?.motions ?? []).map((m) => [String(m.id), m]),
    );
    const exprPatches = new Map(
      (patch.actions?.expressions ?? []).map((e) => [String(e.id), e]),
    );

    const motions = (Array.isArray(bongoData.actions?.motions) ? bongoData.actions.motions : []).map((m: any) => {
      const p = motionPatches.get(m.id);
      if (!p) return m;
      return {
        ...m,
        ...(typeof p.labelZh === 'string' && p.labelZh.trim() ? { labelZh: p.labelZh.trim().slice(0, 32) } : {}),
        ...(typeof p.expose === 'boolean' ? { expose: p.expose } : {}),
      };
    });
    const expressions = (Array.isArray(bongoData.actions?.expressions) ? bongoData.actions.expressions : []).map((e: any) => {
      const p = exprPatches.get(e.id);
      if (!p) return e;
      return {
        ...e,
        ...(typeof p.labelZh === 'string' && p.labelZh.trim() ? { labelZh: p.labelZh.trim().slice(0, 32) } : {}),
        ...(typeof p.expose === 'boolean' ? { expose: p.expose } : {}),
        ...(typeof p.wardrobe === 'boolean' ? { wardrobe: p.wardrobe } : {}),
      };
    });
    bongoData.actions = { motions, expressions };

    const { vocab, axes } = buildBongoManifestCapabilities(bongoData.actions, manifest.axes ?? []);
    manifest.vocab = vocab;
    manifest.axes = axes;
    manifest.can = { ...(manifest.can ?? {}), walk: false };

    const existingNeeds = Array.isArray(manifest.needs) ? manifest.needs.filter((n: unknown) => n !== 'windows') : [];
    const existingMoves = Array.isArray(manifest.moves) ? manifest.moves.filter((m: any) => m?.id !== 'window-top') : [];
    if (mergedSettings.snapEdges.windowTop) {
      manifest.needs = [...existingNeeds, 'windows'];
      if (existingMoves.length < 8) {
        manifest.moves = [...existingMoves, {
          id: 'window-top',
          name: { zh: '跳上窗口顶沿', en: 'Climb onto window top' },
          about: { zh: '停靠到当前屏幕上最近的可见窗口上边缘。', en: 'Dock onto the nearest visible window top edge.' },
        }];
      }
    } else {
      if (existingNeeds.length) manifest.needs = existingNeeds;
      else delete manifest.needs;
      if (existingMoves.length) manifest.moves = existingMoves;
      else delete manifest.moves;
    }

    // Keep presets aligned with updated axes
    if (Array.isArray(manifest.presets) && manifest.presets.length) {
      manifest.presets = manifest.presets.map((preset: any) => ({
        ...preset,
        pick: Object.fromEntries(
          manifest.axes.map((a: any) => [
            a.id,
            a.options.some((o: any) => o.id === preset.pick?.[a.id]) ? preset.pick[a.id] : a.options[0].id,
          ]),
        ),
      }));
    }

    const nextBongoText = JSON.stringify(bongoData, null, 2) + '\n';
    const nextManifestText = JSON.stringify(manifest, null, 2) + '\n';
    const tmpBongo = `${bongoFile}.tmp-${randomUUID()}`;
    const tmpMan = `${manifestFile}.tmp-${randomUUID()}`;
    try {
      await writeFile(tmpBongo, nextBongoText, 'utf8');
      await writeFile(tmpMan, nextManifestText, 'utf8');
      await rename(tmpBongo, bongoFile);
      await rename(tmpMan, manifestFile);
      await readPackManifest(packDir);
    } catch (err) {
      await writeFile(bongoFile, originalBongoText, 'utf8').catch(() => {});
      await writeFile(manifestFile, originalManifestText, 'utf8').catch(() => {});
      await rm(tmpBongo, { force: true }).catch(() => {});
      await rm(tmpMan, { force: true }).catch(() => {});
      throw err;
    }
  } else {
    const nextManifestText = JSON.stringify(manifest, null, 2) + '\n';
    await writeFile(manifestFile, nextManifestText, 'utf8');
    await readPackManifest(packDir);
  }

  return bongoDetail(packDir);
}
