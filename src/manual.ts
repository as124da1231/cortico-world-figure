import {randomUUID} from 'node:crypto';
import {cp,mkdir,readFile,readdir,rm,stat,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {DEFAULT_PREVIEW_SIZE,manualPreviewPlan,previewSize} from './manual-preview.ts';
import {StaticPreviewRenderer,type PreviewWorker} from './preview-renderer.ts';
import {assertRegularTree,refreshPackRuntime} from './pipeline.ts';
import {packFingerprint} from './pack-fingerprint.ts';
import {parseFigureJson} from './pack-manifest.ts';
import {appendNativeVocab,nativeConfig,validateBindings,FACE_WORDS,MOTION_WORDS} from '../workbench/tools/native-catalog.mjs';
import {wardrobeConfig,wardrobeTracks,wardrobeChannels} from '../workbench/pack/backends/wardrobe.js';
import {fixedWardrobeGroups} from '../workbench/pack/backends/wardrobe-slots.js';
import {BODY_CROP_AXIS} from '../workbench/pack/backends/crop-config.js';
import {FIGURE_CONTROL_AXIS_IDS} from '../workbench/pack/backends/control-axes.js';
import {EMOTION_EFFECT_AXIS} from '../workbench/tools/emotion-effect.mjs';
import {KIT_EXPRESSIONS,KIT_MOTIONS} from '../workbench/pack/backends/pet-body.js';
import {FIGURE_THEME_AXIS} from '../workbench/tools/theme-palette.mjs';
import {normalizeTouchParts} from '../workbench/pack/backends/click-reaction.js';

export const LIBRARY = 'native-library.json';
const ACTION_WORDS = new Set([...FACE_WORDS, ...MOTION_WORDS]);
const PRESET_ID_RX = /^[a-z0-9][a-z0-9-]{0,31}$/;

export interface WardrobePreset {
  id: string;
  nameZh: string;
  nameEn: string;
  pick: Record<string, string>;
}

export function resolveWardrobePresets(value: unknown, groups: any[] = []): WardrobePreset[] {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > 24) throw Error('装扮套装预设数量超出上限（最多 24 套）');
  const activeGroups = (Array.isArray(groups) ? groups : []).filter((g: any) => Array.isArray(g?.options) && g.options.length > 0);
  const usedIds = new Set<string>();
  const out: WardrobePreset[] = [];

  for (let i = 0; i < value.length; i++) {
    const raw = value[i];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Error('装扮套装预设格式无效');
    const rec = raw as Record<string, unknown>;
    const nameZh = typeof rec.nameZh === 'string'
      ? rec.nameZh.trim().slice(0, 48)
      : (typeof (rec.name as any)?.zh === 'string' ? String((rec.name as any).zh).trim().slice(0, 48) : '');
    const nameEn = typeof rec.nameEn === 'string'
      ? rec.nameEn.trim().slice(0, 48)
      : (typeof (rec.name as any)?.en === 'string' ? String((rec.name as any).en).trim().slice(0, 48) : '');
    if (!nameZh && !nameEn) throw Error('装扮套装预设名称不能为空');

    let baseId = typeof rec.id === 'string' ? rec.id.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 28) : '';
    if (!baseId || baseId.startsWith(FIGURE_THEME_AXIS) || !PRESET_ID_RX.test(baseId)) {
      baseId = `preset-${i + 1}`;
    }
    let id = baseId;
    let seq = 2;
    while (usedIds.has(id) || id.startsWith(FIGURE_THEME_AXIS)) {
      id = `${baseId.slice(0, 24)}-${seq++}`;
    }
    usedIds.add(id);

    const rawPick = rec.pick && typeof rec.pick === 'object' && !Array.isArray(rec.pick)
      ? (rec.pick as Record<string, unknown>)
      : {};
    const pick: Record<string, string> = {};
    for (const g of activeGroups) {
      const wanted = typeof rawPick[g.id] === 'string' ? rawPick[g.id] as string : 'default';
      const valid = wanted === 'default' || g.options.some((o: any) => o.id === wanted);
      pick[g.id] = valid ? wanted : 'default';
    }
    out.push({
      id,
      nameZh: nameZh || nameEn,
      nameEn: nameEn || nameZh,
      pick,
    });
  }
  return out;
}

export function validateDisabledWords(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > ACTION_WORDS.size
      || value.some(word => !ACTION_WORDS.has(word)) || new Set(value).size !== value.length) {
    throw Error('停用词条无效或重复');
  }
  return [...value].sort();
}

const GENERIC_WORDS = [...FACE_WORDS.filter(word => KIT_EXPRESSIONS.includes(word)),
  ...MOTION_WORDS.filter(word => KIT_MOTIONS.includes(word))];
const GENERIC_WORD_SET = new Set(GENERIC_WORDS);

function resolveClickPool(value: unknown, bindings: {word:string}[]): string[] {
  if (!Array.isArray(value) || value.length > ACTION_WORDS.size
      || value.some(word => !ACTION_WORDS.has(word)) || new Set(value).size !== value.length) {
    throw Error('单击播放池包含无效或重复的词条');
  }
  const bound = new Set(bindings.map(binding => binding.word));
  return value.filter(word => GENERIC_WORD_SET.has(word) || bound.has(word)).sort();
}

function resolveGrabReaction(value: any, catalog: any, bindings: any[]) {
  if (value == null) return {mode:'native',pool:[]};
  if (!['native','fixed','random'].includes(value.mode)) throw Error('拎起反应模式无效');
  if (value.word !== undefined && !FACE_WORDS.includes(value.word)) throw Error('拎起表情无效');
  const pool = resolveClickPool(value.pool ?? [], bindings);
  if (pool.some(word => !FACE_WORDS.includes(word))) throw Error('拎起反应池只接受表情词条');
  const motions = new Set(catalog.resources.filter((resource:any) => resource.kind === 'motion').map((resource:any) => resource.id));
  const unavailable = new Set(bindings.filter(binding => motions.has(binding.resource)).map(binding => binding.word));
  const word = !unavailable.has(value.word) ? value.word : undefined;
  return {mode:value.mode, ...(word ? {word} : {}), pool:pool.filter(word => !unavailable.has(word))};
}

export function resolveTouchParts(value: unknown, bindings: {word:string}[], catalog?: any, previousParts: any[] = []) {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > 32) throw Error('触摸部位列表无效或超出上限');
  const bound = new Set(bindings.map(binding => binding.word));
  const allowedWords = new Set([...GENERIC_WORDS, ...bound]);
  const knownHitAreas = new Set([
    ...((catalog?.hitAreas ?? []).map((h: any) => String(h?.areaName ?? '')).filter(Boolean)),
    ...(previousParts.filter((p: any) => p?.kind === 'hitArea').map((p: any) => String(p?.areaName ?? '')).filter(Boolean)),
  ]);
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw Error('触摸部位项无效');
    if (item.reportToCoo === true && !String(item.nameZh ?? '').trim() && !String(item.nameEn ?? '').trim()) {
      throw Error('开启向 Coo 报告的部位必须填写部位名称');
    }
    if (item.kind === 'hitArea' && knownHitAreas.size > 0 && !knownHitAreas.has(String(item.areaName ?? '').trim())) {
      throw Error('模型中不存在该原生热区');
    }
    if (Array.isArray(item.pool) && item.pool.some((w: unknown) => typeof w !== 'string' || !ACTION_WORDS.has(w))) {
      throw Error('部位反应池包含无效词条');
    }
  }
  return normalizeTouchParts(value, allowedWords);
}

export async function writeNativePack(root:string,catalog:any,bindings:any[],preview=false,groups:any[]=[],disabledWords?:string[],clickPool?:unknown,grabReaction?:unknown,touchParts?:unknown,presets?:unknown,idleDisabledWords?:string[]) {
  const config=nativeConfig(catalog,bindings,{includeAll:preview});
  const manifestFile=join(root,'figure.json'),manifest=parseFigureJson(await readFile(manifestFile,'utf8'));
  const previousLibrary=await readFile(join(root,LIBRARY),'utf8').then(s=>JSON.parse(s)).catch(()=>({}));
  const disabled = new Set(preview ? [] : validateDisabledWords(disabledWords ?? previousLibrary.disabledWords ?? []));
  const rawIdleDisabled = idleDisabledWords !== undefined
    ? idleDisabledWords
    : (disabledWords === undefined ? previousLibrary.idleDisabledWords : undefined);
  const idleDisabled = rawIdleDisabled !== undefined
    ? (preview ? undefined : validateDisabledWords(rawIdleDisabled))
    : undefined;
  const hasDistinctIdle = idleDisabled !== undefined && JSON.stringify(idleDisabled) !== JSON.stringify([...disabled].sort());
  const savedIdle = hasDistinctIdle ? { idleDisabledWords: idleDisabled } : {};
  const pool = preview ? [] : resolveClickPool(clickPool === undefined ? previousLibrary.clickPool ?? [] : clickPool, bindings);
  const grab = preview ? undefined : resolveGrabReaction(grabReaction === undefined ? previousLibrary.grabReaction : grabReaction, catalog, bindings);
  const savedGrab = grab && (grab.mode !== 'native' || grab.word || grab.pool.length) ? {grabReaction:grab} : {};
  const parts = preview
    ? normalizeTouchParts(touchParts ?? previousLibrary.touchParts ?? [])
    : resolveTouchParts(touchParts === undefined ? previousLibrary.touchParts ?? [] : touchParts, bindings, catalog, previousLibrary.touchParts ?? []);
  const savedParts = parts.length ? { touchParts: parts } : {};
  const native = { ...config, ...savedGrab, ...(disabled.size ? { disabledWords: [...disabled] } : {}), ...savedIdle, ...(pool.length ? { clickPool: pool } : {}), ...savedParts };
  const previousGroups:any[]=previousLibrary.wardrobe||[];
  const previousAxes=new Set(previousGroups.map(g=>g.id));
  const reservedAxes=new Set([BODY_CROP_AXIS,...FIGURE_CONTROL_AXIS_IDS,EMOTION_EFFECT_AXIS,FIGURE_THEME_AXIS]);
  const baseAxes=(manifest.axes||[]).filter((a:any)=>!previousAxes.has(a.id));
  const trailingAxes=baseAxes.filter((a:any)=>reservedAxes.has(a.id));
  const axes=baseAxes.filter((a:any)=>!reservedAxes.has(a.id));
  const wardrobe=wardrobeConfig(catalog,groups,bindings,axes.length);
  if(wardrobe.groups.some(g=>g.options.length&&(reservedAxes.has(g.id)||axes.some((a:any)=>a.id===g.id))))throw Error('装扮分组标识与模型选项重复');
  const oldOrder=new Map((manifest.axes||[]).map((a:any,i:number)=>[a.id,i]));
  const runtimeGroups=wardrobe.groups.filter(g=>g.options.length).sort((a,b)=>Number(oldOrder.get(a.id)??Infinity)-Number(oldOrder.get(b.id)??Infinity));
  const resolvedPresets = preview
    ? []
    : resolveWardrobePresets(presets === undefined ? previousLibrary.wardrobePresets ?? [] : presets, runtimeGroups);

  const dirs=await readdir(join(root,'models'),{withFileTypes:true});let count=0;
  for(const dir of dirs.filter(d=>d.isDirectory())) {
    const file=join(root,'models',dir.name,'profile.js');
    let text=await readFile(file,'utf8');
    if(!/^\s*(?:\/\*[\s\S]*?\*\/\s*)?export default \{/.test(text)||!/\r?\n};\s*$/.test(text))throw Error('这份形象包不支持动作编辑');
    text=text.replace(/^  native: .*\r?\n/gm,'');
    text=text.replace(/^  wardrobe: .*\r?\n/gm,'');
    text=text.replace(/\r?\n};\s*$/,()=>`\n  native: ${JSON.stringify(native)},\n  wardrobe: ${JSON.stringify({...wardrobe,groups:runtimeGroups})},\n};\n`);
    await writeFile(file,text);count++;
  }
  if(count!==1)throw Error('请为单个 Live2D 模型编辑动作');
  if(!preview){
    const vocab = [...manifest.vocab];
    const visibleIds = new Set(vocab.map(word => word.id));
    for (const { index, entry } of previousLibrary.hiddenVocab ?? []) {
      if (ACTION_WORDS.has(entry?.id) && !visibleIds.has(entry.id)) {
        vocab.splice(index, 0, entry);
        visibleIds.add(entry.id);
      }
    }
    const previousBindings: any[] = previousLibrary.bindings ?? [];
    const removed = new Set(previousBindings.map(binding => binding.word).filter(word => MOTION_WORDS.includes(word)));
    const updatedVocab = vocab.filter(word => !removed.has(word.id));
    appendNativeVocab(updatedVocab,bindings,catalog.resources);
    const hiddenVocab = updatedVocab.flatMap((entry, index) => disabled.has(entry.id) ? [{ index, entry }] : []);
    manifest.vocab = updatedVocab.filter(word => !disabled.has(word.id));
    const wardrobeAxes=runtimeGroups.map(group=>{
      const previous=previousGroups.find(g=>g.id===group.id);
      const previousAxis=(manifest.axes||[]).find((axis:any)=>axis.id===group.id);
      const options=[{id:'default',name:{zh:'默认',en:'Default'}},...group.options.map((option:{id:string;name:string;resource:string})=>({
        id:option.id,name:{zh:option.name,en:option.name},resource:option.resource,
      }))];
      return {id:group.id,name:{zh:group.name,en:group.en||group.name},options:options.map(option=>{
        const {id,name}=option;
        const previousOption=previous?.options.find((o:any)=>o.id===id);
        const thumb=previousAxis?.options.find((o:any)=>o.id===id)?.thumb;
        const sameAppearance=id==='default'||('resource' in option&&previousOption?.resource===option.resource);
        return {id,name,...(sameAppearance&&typeof thumb==='string'?{thumb}:{})};
      })};
    });
    manifest.axes=[...axes,...wardrobeAxes,...trailingAxes];

    // Keep system theme-palette presets (`figuretheme*`) and merge user-defined wardrobe presets cleanly.
    const systemPresets = (manifest.presets || []).filter((p: any) => typeof p?.id === 'string' && p.id.startsWith(FIGURE_THEME_AXIS));
    const completePick = (partial: Record<string, string> | undefined) =>
      Object.fromEntries(manifest.axes.map((a: any) => [
        a.id,
        a.options.some((o: any) => o.id === partial?.[a.id]) ? partial![a.id] : a.options[0].id,
      ]));

    const userManifestPresets = runtimeGroups.length
      ? resolvedPresets.map((up) => ({
          id: up.id,
          name: { zh: up.nameZh, en: up.nameEn },
          pick: completePick(up.pick),
        }))
      : [];
    const normalizedSystemPresets = systemPresets.map((sp: any) => ({
      ...sp,
      pick: completePick(sp.pick),
    }));
    manifest.presets = [...userManifestPresets, ...normalizedSystemPresets];

    const reportedParts = parts
      .filter((p: any) => p.reportToCoo === true && (p.nameZh || p.nameEn))
      .map((p: any) => ({ id: p.id, name: { zh: p.nameZh || p.nameEn, en: p.nameEn || p.nameZh } }));
    if (reportedParts.length) manifest.parts = reportedParts;
    else delete manifest.parts;
    await writeFile(manifestFile,JSON.stringify(manifest,null,2)+'\n');
    await writeFile(join(root,LIBRARY),JSON.stringify({
      version:1,catalog,bindings,wardrobe:wardrobe.groups,
      ...(resolvedPresets.length ? { wardrobePresets: resolvedPresets } : {}),
      ...(disabled.size ? { disabledWords:[...disabled], hiddenVocab } : {}),
      ...savedIdle,
      ...(pool.length ? { clickPool:pool } : {}), ...savedGrab, ...savedParts,
    }));
  }
}

export class ManualSessions {
  sessions=new Map<string,any>();
  private root:string;
  private workbench:string;
  private reaper:ReturnType<typeof setInterval>|null=null;
  private receipts=new Map<string,{at:number;result:any}>();
  private openingTokens=new Map<string,{cancelled:boolean}>();
  private cancelled=new Set<string>();
  private createRenderer:(pack:string,workbench:string)=>PreviewWorker;
  constructor(root:string,workbench:string,createRenderer=(pack:string,bench:string):PreviewWorker=>new StaticPreviewRenderer(pack,bench)){this.root=root;this.workbench=workbench;this.createRenderer=createRenderer;}
  async open(pack:string,catalog:any,bindings:any[]=[],source?:any,buildId?:string,requestedToken?:string,groups:any[]=[],resolution?:unknown,disabledWords:string[]=[],clickPool:unknown=[],grabReaction?:unknown,touchParts:unknown=[],presets:unknown=[],idleDisabledWords?:string[]){
    const fixed=fixedWardrobeGroups(groups),wardrobeNeedsSave=groups.some(g=>g.options.length)&&JSON.stringify(fixed)!==JSON.stringify(groups);groups=fixed;
    await this.prune();
    if(this.sessions.size>=3)throw Error('请先关闭已有动作编辑窗口');
    const token=requestedToken||randomUUID();
    if(!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(token))throw Error('编辑标识无效');
    if(this.cancelled.has(token)||this.sessions.has(token)||this.openingTokens.has(token))throw Error('这次编辑已取消或已打开');
    const pending={cancelled:false};this.openingTokens.set(token,pending);
    const dir=join(this.root,'manual-preview',token),copy=join(dir,'pack');
    try{
      await assertRegularTree(pack);
      await mkdir(dir,{recursive:true});await cp(pack,copy,{recursive:true});
      await refreshPackRuntime(join(this.workbench,'pack'),copy);
      await writeNativePack(copy,catalog,bindings,true,groups);
      for(const model of await readdir(join(copy,'models'),{withFileTypes:true}))if(model.isDirectory()){
        const file=join(copy,'models',model.name,'profile.js');let text=await readFile(file,'utf8');
        text=text.replace(/^  render: .*\r?\n/gm,'').replace(/\r?\n};\s*$/, `\n  render: {mode:"economy",textureLimit:${DEFAULT_PREVIEW_SIZE},canvasLimit:${DEFAULT_PREVIEW_SIZE},strict:false},\n};\n`);await writeFile(file,text);
      }
      let files=0,bytes=0;
      const walk=async(base:string)=>{for(const e of await readdir(base,{withFileTypes:true})){
        const path=join(base,e.name);if(e.isDirectory())await walk(path);
        else {bytes+=(await stat(path)).size;files++;}
      }};await walk(dir);
      if(bytes>512*1048576||files>1000)throw Error('预览资源过大');
      const value={token,dir,copy,pack,catalog,bindings,source,buildId,hash:await packFingerprint(pack),at:Date.now(),generation:0,cache:new Map(),cacheBytes:0};
      if(pending.cancelled)throw Error('这次编辑已取消');
      this.sessions.set(token,value);
      if(!this.reaper){this.reaper=setInterval(()=>void this.prune().catch(()=>{}),60000);this.reaper.unref();}
      if(pending.cancelled||!this.sessions.has(token))throw Error('这次编辑已取消');
      return {
        token,buildId,previewSize:previewSize(resolution),wardrobe:groups,wardrobeNeedsSave,
        presets:resolveWardrobePresets(presets,groups),
        title:catalog.model.title,fingerprint:catalog.fingerprint,bindings,disabledWords,...(idleDisabledWords!==undefined?{idleDisabledWords}:{}),
        clickPool:resolveClickPool(clickPool,bindings),genericWords:GENERIC_WORDS,
        grabReaction:resolveGrabReaction(grabReaction,catalog,bindings),
        hitAreas:catalog.hitAreas||[],touchParts:resolveTouchParts(touchParts,bindings,catalog),
        nativeMotionMode:true,
        words:{expressions:FACE_WORDS,motions:MOTION_WORDS},
        resources:catalog.resources.map((r:any)=>{const channels=wardrobeChannels(r);let wardrobeError='';try{wardrobeTracks(r);}catch(e){wardrobeError=String((e as Error).message);}const {id,title,kind,classification,seconds,release,file}=r;return {id,title,kind,classification,seconds,release,file,channels,wardrobeError,...(kind==='expression'?{parameters:r.parameters}: {})};}),warnings:catalog.warnings||[],truncated:catalog.truncated,
      };
    }catch(e){this.sessions.delete(token);if(!this.sessions.size){if(this.reaper)clearInterval(this.reaper);this.reaper=null;}await rm(dir,{recursive:true,force:true});throw e;}
    finally{this.openingTokens.delete(token);}
  }
  get(token:string){const s=this.sessions.get(token);if(!s||!s.saving&&Date.now()-s.at>2*3600000){if(s)void this.close(token).catch(()=>{});throw Error('编辑已过期，请重新打开');}s.at=Date.now();return s;}
  async prune(){for(const [token,s]of this.sessions)if(!s.saving&&Date.now()-s.at>2*3600000)await this.close(token).catch(()=>{});}
  activeSources(): string[] {
    return [...this.sessions.values()].flatMap(session => typeof session.source?.dir === 'string' ? [session.source.dir] : []);
  }
  saved(token:string){for(const [key,value]of this.receipts)if(Date.now()-value.at>2*3600000)this.receipts.delete(key);return this.receipts.get(token)?.result;}
  complete(token:string,result:any){this.receipts.set(token,{at:Date.now(),result});while(this.receipts.size>64)this.receipts.delete(this.receipts.keys().next().value!);}
  async preview(token:string,input:unknown){
    const s=this.get(token);if(s.saving)throw Error('正在保存，请稍后预览');
    const plan=manualPreviewPlan(s.catalog,input),key=JSON.stringify(plan),generation=++s.generation;
    s.renderAbort?.abort();await s.renderTask?.catch(()=>{});
    if(s.renderer?.closed)await s.renderer.close();
    if(!this.sessions.has(token)||generation!==s.generation||s.saving)throw Error('预览已取消');
    if(s.cache.has(key))return s.cache.get(key);
    const abort=new AbortController();s.renderAbort=abort;
    if(!s.renderer||s.renderer.closed)s.renderer=this.createRenderer(s.copy,this.workbench);
    const task=s.renderer.render(plan,abort.signal);s.renderTask=task;
    try{
      const result=await task;
      if(!this.sessions.has(token)||generation!==s.generation||abort.signal.aborted)throw Error('预览已取消');
      const value={frames:result.frames,quality:result.quality};s.cache.set(key,value);
      const bytes=(v:any)=>v.frames.reduce((n:number,f:any)=>n+f.png.length,0);s.cacheBytes+=bytes(value);
      while(s.cache.size>24||s.cacheBytes>32*1048576){const oldest=s.cache.keys().next().value;s.cacheBytes-=bytes(s.cache.get(oldest));s.cache.delete(oldest);}
      return value;
    }finally{if(s.renderTask===task){s.renderTask=null;s.renderAbort=null;}}
  }
  async validate(token:string,bindings:any[]){
    const s=this.get(token);await assertRegularTree(s.pack);
    if(await packFingerprint(s.pack)!==s.hash)throw Error('形象包已变化，请重新打开编辑');
    return {session:s,bindings:validateBindings(s.catalog,bindings)};
  }
  async close(token:string){const pending=this.openingTokens.get(token);if(pending)pending.cancelled=true;const s=this.sessions.get(token);if(s){if(s.saving){s.closeRequested=true;return;}this.sessions.delete(token);s.generation++;s.renderAbort?.abort();try{await s.renderTask?.catch(()=>{});await s.renderer?.close();s.cache.clear();await rm(s.dir,{recursive:true,force:true});if(s.ownedRoot)await rm(s.ownedRoot,{recursive:true,force:true});}finally{if(!this.sessions.size){if(this.reaper)clearInterval(this.reaper);this.reaper=null;}}}else if(/^[a-f0-9-]{36}$/i.test(token)){this.cancelled.add(token);while(this.cancelled.size>128)this.cancelled.delete(this.cancelled.values().next().value!);}}
  async stop(){try{await Promise.allSettled([...this.sessions.keys()].map(key=>this.close(key)));}finally{if(this.reaper)clearInterval(this.reaper);this.reaper=null;}}
}
