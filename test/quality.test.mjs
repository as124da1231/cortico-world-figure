import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, readFile, writeFile, readdir, realpath, rm, cp, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PackImporter, filesFromZip, filesFromBundle } from '../src/import.ts';
import { buildPack, editPack, installPack, scanModel } from '../src/pipeline.ts';
import { coreState } from '../src/core.ts';
import { captureCover } from '../src/cover.ts';
import { LIVE2D } from '../src/index.ts';
import { FIGURE_THEME_AXIS, FIGURE_THEME_PALETTES } from '../workbench/tools/theme-palette.mjs';
import { writePackThemes } from '../workbench/tools/pack-themes.mjs';
import { copyTestCubismRuntime, makeCtx, fixtureManifest } from './_ctx.mjs';

const bytes = (value) => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value));
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'figure-quality-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}
async function pack(root, id = 'sample') {
  await mkdir(join(root, 'models', 'sample'), { recursive: true });
  await writeFile(join(root, 'figure.json'), JSON.stringify(fixtureManifest({ id })));
  await writeFile(join(root, 'figure.js'), 'export function createFigureBody(){}');
  await writeFile(join(root, 'models', 'sample', 'profile.js'), 'export default {"bodyGain": 1.8, "style": "natural"};');
  return root;
}
const file = (path, data) => ({ path, bytes: bytes(data) });

test('workbench settings expose only declared editable values and the notice has no separate tab', async t => {
  const root = await fixture(t);
  const cfg = { enabled: true, modelDir: 'private-source', workDir: root, cover: false, autoDelete: true };
  const world = LIVE2D.create(makeCtx(root, cfg)); await world.start({});
  t.after(() => world.stop());
  const page = world.webUi('zh');
  assert.deepEqual(page.panels.map(p => p.id), ['workbench','workshop','settings','effects','voice']);
  assert.equal(page.panels[1].title, '素材工坊');
  assert.deepEqual(await page.invoke('workshop', 'core', []), await page.invoke('workbench', 'core', []));
  await assert.rejects(() => page.invoke('workshop','install',[]), /未知面板/);
  assert.equal(page.panels.find(p => p.id === 'effects').title, '个性化');
  assert.equal(world.webUi('en').panels.find(p => p.id === 'effects').title, 'Personalization');
  assert.equal(page.promptDocs[0].title, '提示词模板');
  assert.deepEqual(await page.invoke('workbench', 'settings', []), { cover:false,texture:'original',quality:'balanced',previewSize:'1024',emotionEffects:['native'],emotionEffectSize:'medium',themePalettes:[],clean:false,autoDelete:true,figuresDir:'',adaptationMode:'none',assistMotions:false,assistGear:'auto',assistDepth:'standard',assistAuto:true,assistConfirmFallback:false,modelRoots:'',performanceMode:'vocab',desktopFigure:'' });
  await assert.rejects(()=>page.invoke('appearance','settings',[]),/未知面板/);
  await assert.rejects(()=>page.invoke('appearance','install',[]),/未知面板/);
  assert.deepEqual(await page.invoke('effects', 'settings', []), await page.invoke('workbench', 'settings', []));
  assert.equal((await page.invoke('effects', 'state', [])).version, (await page.invoke('workbench', 'state', [])).version);
  await assert.rejects(() => page.invoke('effects', 'install', []), /未知面板/);
  assert.equal((await page.invoke('voice', 'voiceState', [])).controls.voiceEnabled, false);
  assert.deepEqual(await page.invoke('voice', 'settings', []), await page.invoke('workbench', 'settings', []));
  assert.equal((await page.invoke('voice', 'state', [])).version, (await page.invoke('workbench', 'state', [])).version);
  assert.equal((await page.invoke('voice', 'voiceControls', [{voiceMouthGain:1.7}])).controls.voiceMouthGain, 1.7);
  await assert.rejects(()=>page.invoke('voice','install',[]),/未知面板/);
  cfg.clean=true; cfg.texture='1024';
  const next=await page.invoke('workbench', 'settings', []);
  assert.equal(next.clean,true); assert.equal(next.texture,'1024');
  assert.equal('modelDir' in next,false); assert.equal('workDir' in next,false);
  const props=page.config[0].schema.properties;
  for (const key of ['gearTheme','particleEffect','uiMaterial','uiMode','uiCorners','uiGlow','uiStyle','uiButtonFill']) {
    cfg[key] = 'legacy';
    assert.equal('worlds.figure.' + key in props,false);
  }
  const legacy = await page.invoke('workbench','settings',[]);
  assert.equal('gearTheme' in legacy,false);
  assert.equal(cfg.gearTheme,'legacy');
  assert.equal(props['worlds.figure.emotionEffects'].type,'string');
  assert.equal(props['worlds.figure.themePalettes'].type,'string');
  cfg.bubbleTheme='rose';
  cfg.themePalettes='minimax, unknown, gemini, kimi, harness, minimax';
  const themes = await page.invoke('effects', 'settings', []);
  assert.deepEqual(themes.themePalettes,['deepseek','chatgpt','minimax']);
  assert.equal('bubbleTheme' in themes,false);
  assert.deepEqual(props['worlds.figure.emotionEffectSize'].enum, ['small','medium','large']);
  cfg.emotionEffect='flow';
  assert.deepEqual((await page.invoke('workbench', 'settings', [])).emotionEffects,['native','flow']);
  cfg.emotionEffectSize='large';
  assert.equal((await page.invoke('effects', 'settings', [])).emotionEffectSize, 'large');
  cfg.emotionEffectSize='unknown';
  assert.equal((await page.invoke('effects', 'settings', [])).emotionEffectSize, 'medium');
  cfg.emotionEffects='softglow,unknown,kaomoji,kaomoji';
  assert.deepEqual((await page.invoke('workbench', 'settings', [])).emotionEffects,['native','kaomoji','softglow']);
  cfg.emotionEffects='native';
  assert.deepEqual((await page.invoke('workbench', 'settings', [])).emotionEffects,['native']);
});

test('zip/bundle parsing rejects malformed data and traversal without touching neighboring files', async (t) => {
  const root = await fixture(t);
  const marker = join(root, 'keep.txt'); await writeFile(marker, 'safe');
  assert.match(filesFromZip(bytes('not a zip')), /解压失败/);
  assert.equal(typeof filesFromBundle(new Uint8Array([1, 2, 3])), 'string');
  const importer = new PackImporter(); t.after(() => importer.cancel());
  for (const path of ['../keep.txt', 'C:/keep.txt', 'a/../../keep.txt', 'NUL.txt', 'a./x', 'a /x', 'a:x']) {
    const result = await importer.stage([file(path, 'overwrite')], false, new Map());
    assert.match(result.error, /路径不合法/);
  }
  assert.equal(await readFile(marker, 'utf8'), 'safe');
});

test('import rejects dangerous ids and thumbnails outside the pack, and rejects unlisted directories', async (t) => {
  const importer = new PackImporter(); t.after(() => importer.cancel());
  for (const id of ['../escape', 'a/b', 'CON', '.', 'a:', '-']) {
    const result = await importer.stage([file('figure.json', { id })], false, new Map());
    assert.equal(result.packs.length, 0);
    assert.ok(result.problems.length);
  }
  const rejected = await importer.stage([file('a/figure.json', fixtureManifest({ id: 'safe', thumb: '../secret.png' })), file('a/figure.js', ''), file('secret.png', 'private')], false, new Map());
  assert.equal(rejected.packs.length, 0);
  assert.match(rejected.problems[0].reason, /路径/);
  const staged = await importer.stage([file('a/figure.json', fixtureManifest()), file('a/figure.js', '')], false, new Map());
  const result = await importer.install(staged.token, ['../escape'], [], { figuresDir: await fixture(t) });
  assert.match(result.error, /待装清单/);
});

test('folder upload survives multiple chunks, conflicts require replacement, and cancellation invalidates token', async (t) => {
  const root = await fixture(t);
  const importer = new PackImporter(); t.after(() => importer.cancel());
  const token = await importer.beginUpload();
  await importer.appendUpload(token, [file('a/figure.json', fixtureManifest({ version: '1.0.0' })), file('a/figure.js', '')]);
  await importer.appendUpload(token, [file('a/data.txt', 'new')]);
  const staged = await importer.finishUpload(token, true, new Map());
  assert.equal(staged.token, token);
  const figuresDir = join(root, 'figures'); const backupRoot = join(root, 'backups');
  await pack(join(figuresDir, 'sample')); await writeFile(join(figuresDir, 'sample', 'old.txt'), 'old');
  assert.deepEqual(await importer.install(token, ['a'], [], { figuresDir }), { conflicts: ['sample'] });
  const result = await importer.install(token, ['a'], ['sample'], { figuresDir, backupRoot });
  assert.equal(result.installed.length, 1);
  assert.equal(await readFile(join(figuresDir, 'sample', 'data.txt'), 'utf8'), 'new');
  const backups = await readdir(backupRoot);
  assert.equal(await readFile(join(backupRoot, backups[0], 'old.txt'), 'utf8'), 'old');
  assert.equal(importer.resolve(token, 'a'), null);
});

test('install failure preserves existing figure; source/target overlap is rejected', async (t) => {
  const root = await fixture(t);
  const source = await pack(join(root, 'source'));
  const figures = join(root, 'figures'); const target = await pack(join(figures, 'sample'));
  await writeFile(join(target, 'keep.txt'), 'original');
  const blocked = join(root, 'not-a-directory'); await writeFile(blocked, 'block');
  await assert.rejects(installPack(source, figures, { backupRoot: blocked }));
  assert.equal(await readFile(join(target, 'keep.txt'), 'utf8'), 'original');
  assert.deepEqual((await readdir(figures)).sort(), ['sample']);
  await assert.rejects(installPack(target, figures), /重叠/);
  await writeFile(join(source, 'figure.json'), '{"id":"sample"}');
  await assert.rejects(installPack(source, figures), /manifest/);
  assert.equal(await readFile(join(target, 'keep.txt'), 'utf8'), 'original');
  await writeFile(join(source, 'figure.json'), '{"id":"../outside"}');
  await assert.rejects(installPack(source, figures), /id/);
});

test('edit clears about and rejects invalid tuning before writing any files', async (t) => {
  const root = await pack(await fixture(t));
  await editPack(root, { aboutZh: '', bodyGain: 2.4, style: 'calm' });
  assert.equal(JSON.parse(await readFile(join(root, 'figure.json'), 'utf8')).about.zh, '—');
  const profile = await import(`${pathToFileURL(join(root, 'models/sample/profile.js')).href}?edited`);
  assert.equal(profile.default.bodyGain, 2.4);
  assert.equal(profile.default.style, 'calm');
  const before = await readFile(join(root, 'figure.json'), 'utf8');
  await assert.rejects(editPack(root, { nameZh: 'changed', style: '";broken' }));
  assert.equal(await readFile(join(root, 'figure.json'), 'utf8'), before);
  await rm(join(root, 'models'), { recursive: true });
  await assert.rejects(editPack(root, { nameZh: 'changed', bodyGain: 1.2 }));
  assert.equal(await readFile(join(root, 'figure.json'), 'utf8'), before);
});

test('notice acknowledgement does not survive a failed state write', async (t) => {
  const root = await fixture(t);
  const world = LIVE2D.create(makeCtx(root, { enabled: true })); await world.start({});
  await mkdir(join(root, 'figure', 'state.json'), { recursive: true });
  const inv = (m, a = []) => world.webUi().invoke('workbench', m, a);
  await assert.rejects(inv('noticeAccept', [1]));
  assert.equal((await inv('state')).notice.acknowledged, false);
  await world.stop();
});

test('shutdown waits for pending persistence and rejects subsequent writes', async (t) => {
  const root = await fixture(t);
  const world = LIVE2D.create(makeCtx(root, { enabled: true })); await world.start({});
  const invoke = world.webUi().invoke;
  const saving = invoke('workbench', 'noticeAccept', [1]);
  await world.stop(); await saving;
  const saved = JSON.parse(await readFile(join(root, 'figure', 'state.json'), 'utf8'));
  assert.equal(saved.distributionNotice.revision, 1);
  await assert.rejects(invoke('workbench', 'clearAll', []), /停止/);
});

test('refreshing a list with missing drafts cannot discard a concurrently completed build', async (t) => {
  const root = await fixture(t);
  const oldPack = await pack(join(root, 'old'));
  const newPack = await pack(join(root, 'new'), 'new');
  const world = LIVE2D.create(makeCtx(root, { enabled: true })); await world.start({}); t.after(() => world.stop());
  world.state.builds = [{id:'missing',packDir:join(root,'missing')},{id:'old',packDir:oldPack}];
  const invoke = (method) => world.webUi().invoke('workbench',method,[]);
  const listing = invoke('list');
  world.state.builds = [{id:'new',packDir:newPack},...world.state.builds];
  await listing;
  assert.deepEqual((await invoke('state')).builds.map(b=>b.id),['new','old']);
  const saved = JSON.parse(await readFile(join(root,'figure','state.json'),'utf8'));
  assert.deepEqual(saved.builds.map(b=>b.id),['new','old']);
});

test('world persists notice across restarts, rejects stale ids, installs independently of original model', async (t) => {
  const root = await fixture(t);
  const built = await pack(join(root, 'figure', 'builds', 'sample'));
  await writeFile(join(root, 'figure', 'state.json'), JSON.stringify({ modelDir: 'Z:/missing-model', builds: [{ id: 'sample-record', packDir: built, at: 1, bytes: 100 }], build: { packDir: built } }));
  const cfg = { enabled: true, figuresDir: join(root, 'figures') };
  let world = LIVE2D.create(makeCtx(root, cfg)); await world.start({});
  const inv = (m, a = []) => world.webUi('zh').invoke('workbench', m, a);
  await assert.rejects(inv('install', ['', 'sample-record']), /须知/);
  await assert.rejects(inv('noticeAccept', [0]), /更新/);
  const first = await inv('state');
  await inv('noticeAccept', [first.notice.revision]);
  await world.stop(); world = LIVE2D.create(makeCtx(root, cfg)); await world.start({});
  assert.equal((await inv('state')).notice.acknowledged, true);
  await assert.rejects(inv('detail', ['missing']), /没有/);
  await assert.rejects(inv('edit', ['missing', { nameZh: 'oops' }]), /没有/);
  const installed = await inv('install', ['', 'sample-record']);
  assert.equal(await realpath(installed.state.install.target), await realpath(join(root, 'figures', 'sample')));
  await world.stop();
});

test('world locks mutations before awaits and releases lock after errors', async (t) => {
  const root = await fixture(t); const world = LIVE2D.create(makeCtx(root, { enabled: true }));
  await world.start({}); const inv = (m, a = []) => world.webUi().invoke('workbench', m, a);
  const writing = inv('noticeAccept', [1]);
  await assert.rejects(inv('clearAll'), /上一个动作/); await writing;
  await assert.rejects(inv('scan', [root]), /moc3|model3/);
  assert.equal((await inv('noticeAccept', [1])).acknowledged, true);
  await world.stop();
});

test('card install confirms an occupied ID and rejects an installation directory inside a draft',async t=>{
 const root=await fixture(t);
 const first=await pack(join(root,'figure','builds','first'));
 const second=await pack(join(root,'figure','builds','second'));
 const cfg={enabled:true,figuresDir:join(root,'figures')};
 await writeFile(join(first,'build.json'),JSON.stringify({sourceHash:'first'}));
 await writeFile(join(second,'build.json'),JSON.stringify({sourceHash:'second'}));
 await writeFile(join(root,'figure','state.json'),JSON.stringify({builds:[{id:'first',packDir:first},{id:'second',packDir:second}]}));
 const world=LIVE2D.create(makeCtx(root,cfg));await world.start({});t.after(()=>world.stop());
 const invoke=(method,args=[])=>world.webUi().invoke('workbench',method,args);
 await invoke('noticeAccept',[1]);
 await invoke('install',['','first']);
 const target=join(root,'figures','sample','build.json');
 assert.deepEqual(await invoke('install',['','second']),{replacementRequired:true});
 assert.equal(JSON.parse(await readFile(target,'utf8')).sourceHash,'first');
 await invoke('install',['','second',true]);
 assert.equal(JSON.parse(await readFile(target,'utf8')).sourceHash,'second');
 cfg.figuresDir=first;
 await assert.rejects(invoke('install',['','second',true]),/重叠/);
});

test('package links are rejected before installation or profile editing touches another directory',async t=>{
  const root=await fixture(t),outside=join(root,'outside'),source=await pack(join(root,'source'));
  await mkdir(outside);await writeFile(join(outside,'profile.js'),'export default {"bodyGain": 1.8, "style": "natural"};');
  await symlink(outside,join(source,'models','linked'),process.platform==='win32'?'junction':'dir');
  await assert.rejects(installPack(source,join(root,'figures')),/链接/);
  await assert.rejects(editPack(source,{bodyGain:2}),/链接/);
  assert.match(await readFile(join(outside,'profile.js'),'utf8'),/1\.8/);
});

test('conversion rejects a corrupt moc3 and missing required textures instead of creating an unusable pack',async t=>{
  const root=await fixture(t),workbench=join(import.meta.dirname,'..','workbench');
  await writeFile(join(root,'role.model3.json'),JSON.stringify({FileReferences:{Moc:'role.moc3',Textures:['missing.png']}}));
  await writeFile(join(root,'role.moc3'),'corrupt');
  await assert.rejects(scanModel(workbench,root),/moc3.*无效|不完整/);
  const header=Buffer.alloc(64);header.write('MOC3');await writeFile(join(root,'role.moc3'),header);
  await assert.rejects(scanModel(workbench,root),/缺少贴图/);
});

test('external model diagnostics remain data when the generated profile loads',async t=>{
 const root=await fixture(t),workbench=join(import.meta.dirname,'..','workbench');
 const source=join(root,'source');await mkdir(source);
 const id='EyeProbe */\nglobalThis.__figureAuditMarker = true;\n/*';
 await writeFile(join(source,'role.model3.json'),JSON.stringify({FileReferences:{Moc:'role.moc3',Textures:['texture.png'],DisplayInfo:'role.cdi3.json'}}));
 await writeFile(join(source,'role.cdi3.json'),JSON.stringify({Parameters:[{Id:id,Name:'Probe'}]}));
 const header=Buffer.alloc(64);header.write('MOC3');await writeFile(join(source,'role.moc3'),header);
 await writeFile(join(source,'texture.png'),Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jnoYAAAAASUVORK5CYII=','base64'));
 const core=join(root,'core.js');await writeFile(core,'// synthetic converter fixture');
 for (const file of ['framework.js','shaders.js']) await writeFile(join(root,file),'// synthetic converter fixture');
 const output=await buildPack(workbench,source,root,{corePath:core,maxTexture:0});
 const profile=await readFile(join(output,'models','source','profile.js'),'utf8');
 assert.doesNotMatch(profile,/__figureAuditMarker/);
 const module=await import('data:text/javascript;base64,'+Buffer.from(profile).toString('base64'));
 assert.ok(module.default.roles);
 assert.equal(globalThis.__figureAuditMarker,undefined);
});

test('a completed installation stays successful if writing its history fails',async t=>{
  const root=await fixture(t),source=await pack(join(root,'draft'));
  const stateDir=join(root,'figure');await mkdir(stateDir);
  const stateFile=join(stateDir,'state.json');
  await writeFile(stateFile,JSON.stringify({modelDir:'',builds:[{id:'draft',packDir:source,bytes:1,at:1}]}));
  const world=LIVE2D.create(makeCtx(root,{enabled:true,figuresDir:join(root,'figures')}));await world.start({});t.after(()=>world.stop());
  const invoke=(method,args=[])=>world.webUi().invoke('workbench',method,args);
  await invoke('noticeAccept',[1]);await rm(stateFile);await mkdir(stateFile);
  const result=await invoke('install',['','draft']);
  assert.match(result.warn,/已安装.*记录保存失败/);
  assert.equal(JSON.parse(await readFile(join(root,'figures','sample','figure.json'),'utf8')).id,'sample');
});

test('a failed Core script load can be retried in the same figure frame',async t=>{
  const root=await fixture(t);await mkdir(join(root,'models'));await mkdir(join(root,'backends'));
  await cp(new URL('../workbench/pack/figure.js',import.meta.url),join(root,'figure.mjs'));
  await writeFile(join(root,'package.json'),'{"type":"module"}');
  await writeFile(join(root,'models','index.js'),'export const models={sample:{id:"sample"}};');
  await writeFile(join(root,'backends','live2d.js'),'export async function createLive2DBody(){return {ok:true};}');
  const beforeDocument=globalThis.document,beforeCore=globalThis.Live2DCubismCore;
  let attempts=0;
  globalThis.Live2DCubismCore=undefined;
  globalThis.document={createElement:()=>({remove(){}}),head:{appendChild:script=>queueMicrotask(()=>{
    if(++attempts===1)script.onerror();else{globalThis.Live2DCubismCore={};script.onload();}
  })}};
  t.after(()=>{globalThis.document=beforeDocument;globalThis.Live2DCubismCore=beforeCore;});
  const loader=await import(pathToFileURL(join(root,'figure.mjs')));
  await assert.rejects(loader.createFigureBody(new URL('http://localhost/pack/'),{kit:{}}),/加载失败/);
  assert.equal((await loader.createFigureBody(new URL('http://localhost/pack/'),{kit:{}})).ok,true);
  assert.equal(attempts,2);
});

test('core cache rejects corruption; cover handles browser spawn error without crashing', async (t) => {
  const root = await fixture(t);
  await writeFile(join(root, 'live2dcubismcore.min.js'), 'corrupt');
  assert.equal((await coreState(root)).ok, false);
  const previous = process.env.CHROME_PATH;
  process.env.CHROME_PATH = join(root, 'fake.exe'); await writeFile(process.env.CHROME_PATH, 'invalid');
  try {
    const result = await captureCover(root, root, 500);
    assert.equal(result.ok, false); assert.match(result.error, /启动|超时/);
  } finally { if (previous === undefined) delete process.env.CHROME_PATH; else process.env.CHROME_PATH = previous; }
});

test('pack themes preserve authored colours and other wardrobe picks when toggled', async t => {
  const root = await fixture(t);
  const original = { light:{fill:'#ffffff',line:'#888888',text:'#111111'}, dark:{fill:'#111111',line:'#999999',text:'#ffffff'} };
  const authored = {
    bubble:original,
    axes:[{id:'outfit',options:[{id:'default'},{id:'winter'}]}],
    presets:[{id:'winter',pick:{outfit:'winter'},bubble:original}],
  };
  const originalManifest = structuredClone(authored);
  await writePackThemes(root, authored, 'minimax,invalid,claude,minimax');
  assert.deepEqual(authored.axes.at(-1).options.map(option => option.id), ['figurethemeclaude','figurethememinimax']);
  assert.equal(authored.presets[0].pick.outfit, 'winter');
  assert.deepEqual(authored.presets.at(-1).console, FIGURE_THEME_PALETTES.at(-1).console);
  assert.deepEqual(authored.presets.at(-1).pick, {outfit:'default',figuretheme:'figurethememinimax'});
  assert.deepEqual(await readdir(join(root,'thumb','themes')), ['claude.png','minimax.png']);
  await writePackThemes(root, authored, ['claude']);
  assert.deepEqual(await readdir(join(root,'thumb','themes')), ['claude.png']);
  await writePackThemes(root, authored, []);
  assert.deepEqual(authored, originalManifest);
  assert.deepEqual(await readdir(join(root,'thumb','themes')), []);
});

test('upgrading a pack combines its legacy colours and carries authored outfit picks forward', async t => {
  const root = await fixture(t);
  const thumbDir = join(root,'thumb','themes');
  await mkdir(thumbDir,{recursive:true});
  const legacy = ['harness','gemini','kimi','minimax'];
  const options = legacy.map(id => ({id:'figuretheme'+id, name:{zh:id}, thumb:`thumb/themes/${id}.png`}));
  const manifest = {
    axes:[{id:FIGURE_THEME_AXIS,options}, {id:'outfit',options:[{id:'default'},{id:'winter'}]}],
    presets:[
      ...options.map(({id,name}) => ({id,name,pick:{figuretheme:id,outfit:'default'}})),
      {id:'winter',pick:{figuretheme:'figurethemeharness',outfit:'winter'}},
    ],
  };
  for (const id of legacy) await writeFile(join(thumbDir,`${id}.png`),'old swatch');
  await writePackThemes(root,manifest);
  assert.deepEqual(manifest.axes[0].options.map(({id,name}) => [id,name.zh]), [
    ['figurethemedeepseek','蓝色'],['figurethemechatgpt','黑色'],['figurethememinimax','粉色'],
  ]);
  assert.deepEqual(manifest.presets.map(preset => preset.id), ['winter','figurethemedeepseek','figurethemechatgpt','figurethememinimax']);
  assert.deepEqual(manifest.presets[0].pick, {figuretheme:'figurethemechatgpt',outfit:'winter'});
  assert.deepEqual(await readdir(thumbDir), ['chatgpt.png','deepseek.png','minimax.png']);
});

test('real model: scan, Core verification, packing, cover and installation', { skip: !process.env.L2D_MODEL || !process.env.L2D_CORE }, async (t) => {
  const root = await fixture(t);
  const cfg = { enabled: true, figuresDir: join(root, 'figures'), workDir: join(root, 'figure'), cover: true, emotionEffects: 'kaomoji,orb', themePalettes: 'deepseek,harness,chatgpt,claude,gemini,qwen,kimi,minimax' };
  await copyTestCubismRuntime(cfg.workDir);
  const world = LIVE2D.create(makeCtx(root, cfg)); await world.start({}); t.after(() => world.stop());
  const inv = (m, a = []) => world.webUi().invoke('workbench', m, a);
  assert.equal((await inv('core')).ok, true);
  await inv('noticeAccept', [1]);
  const scanned = await inv('scan', [process.env.L2D_MODEL]); assert.ok(scanned.state.scan.id);
  const built = await inv('build', [process.env.L2D_MODEL]); assert.ok(built.state.build.bytes > 0);
  assert.equal(built.state.build.cover, true);
  const list = await inv('list'); assert.equal(list.builds.length, 1);
  const saved = JSON.parse(await readFile(join(root, 'figure', 'state.json'), 'utf8'));
  const packDir = saved.build.packDir;
  const modelsDir = join(packDir, 'models');
  const modelEntry = (await readdir(modelsDir, {withFileTypes:true})).find(entry => entry.isDirectory());
  assert.ok(modelEntry);
  const modelDir = join(modelsDir, modelEntry.name);
  assert.equal((await readFile(join(modelDir, 'model.moc3'))).toString('ascii', 0, 4), 'MOC3');
  await assert.rejects(readFile(join(modelDir, 'moc3.js')), {code:'ENOENT'});
  assert.doesNotMatch(await readFile(join(modelsDir, 'index.js'), 'utf8'), /mocFallback|moc3\.js/);
  await assert.rejects(readFile(join(packDir, 'backends', 'bongo.js')), {code:'ENOENT'});
  const soulLink = join('vendor','soullink','chunk-OPVA6SRP.js');
  const compact = await readFile(join(packDir,soulLink));
  const projectRuntime = new URL('../workbench/pack/',import.meta.url);
  const original = await readFile(new URL('vendor/soullink/chunk-OPVA6SRP.js',projectRuntime));
  assert(compact.length < original.length);
  assert.deepEqual(await readFile(join(packDir,'vendor','soullink','LICENSE')),
    await readFile(new URL('vendor/soullink/LICENSE',projectRuntime)));
  assert.equal(JSON.parse(await readFile(join(packDir, 'figure-voice.json'), 'utf8')).version, 3);
  assert.match(await readFile(join(packDir, 'backends', 'emotion-style.js'), 'utf8'), /"kaomoji"/);
  assert.match(await readFile(join(packDir, 'backends', 'emotion-style.js'), 'utf8'), /export default "native"/);
  assert.match(await readFile(join(packDir, 'backends', 'emotion-style.js'), 'utf8'), /emotionEffectSize = "medium"/);
  assert.match(await readFile(join(packDir, 'backends', 'gaze-config.js'), 'utf8'), /normalizeGazeConfig/);
  const coverFile = join(packDir, 'thumb', 'cover.png');
  const originalCover = await readFile(coverFile);
  await rm(coverFile);
  assert.match((await inv('cropPreview', [list.builds[0].id])).image, /^data:image\/png;base64,/);
  await assert.rejects(readFile(coverFile), {code:'ENOENT'});
  await writeFile(coverFile, originalCover);
  const manifestFile = join(packDir, 'figure.json');
  const builtManifest = JSON.parse(await readFile(manifestFile, 'utf8'));
  const themes = builtManifest.axes.find(axis => axis.id === FIGURE_THEME_AXIS);
  assert.deepEqual(themes.options.map(option => ({ id:option.id.slice(FIGURE_THEME_AXIS.length), name:option.name, accent:option.accent })),
    FIGURE_THEME_PALETTES.map(({id,name,accent}) => ({id,name,accent})));
  assert.equal(Object.hasOwn(builtManifest, 'bubble'), false);
  assert.equal(builtManifest.presets.length, 5);
  assert.deepEqual(builtManifest.presets.map(preset => preset.console), FIGURE_THEME_PALETTES.map(palette => palette.console));
  assert.ok(builtManifest.presets.every(preset => preset.pick.figureeffects === 'figurefxnative'));
  for (const option of themes.options) {
    assert.equal((await readFile(join(packDir,option.thumb))).subarray(1, 4).toString(), 'PNG');
  }
  const effects = builtManifest.axes.find(axis => axis.id === 'figureeffects');
  assert.deepEqual(effects.options.map(option => option.id), ['figurefxnative','figurefxkaomoji','figurefxorb']);
  assert.deepEqual((await readdir(join(packDir,'thumb','effects'))).sort(),['kaomoji.png','native.png','orb.png']);
  assert.deepEqual((await readdir(join(packDir,'backends','emotion-effects'))).sort(),[
    'NOTICE.txt','emotion-effects.js','emotion-finals.js','emotion-kaomoji.js','emotion-orb.js','index.js','wolf-kaomoji.js',
  ]);
  for (const option of effects.options) {
    assert.equal((await readFile(join(packDir, option.thumb))).subarray(1, 4).toString(), 'PNG');
  }
  const receiver = join(root,'receiver');
  await mkdir(receiver);
  const receiveWorld = LIVE2D.create(makeCtx(receiver, {enabled:true, figuresDir:join(receiver,'figures')}));
  await receiveWorld.start({});
  t.after(() => receiveWorld.stop());
  const receive = (method, args = []) => receiveWorld.webUi().invoke('workbench', method, args);
  await receive('noticeAccept', [1]);
  let offered = await receive('importPaths', [[packDir]]);
  const received = await receive('importInstall', [offered.token, [offered.packs[0].dir]]);
  const receivedFile = join(received.state.install.target,'figure.json');
  const checkReceivedThemes = async () => {
    const manifest = JSON.parse(await readFile(receivedFile,'utf8'));
    assert.deepEqual(manifest.axes.find(axis => axis.id === FIGURE_THEME_AXIS), themes);
    assert.deepEqual(manifest.presets.map(preset => preset.console), builtManifest.presets.map(preset => preset.console));
  };
  await checkReceivedThemes();
  offered = await receive('importPaths', [[packDir]]);
  const kept = await receive('importKeep', [offered.token,offered.packs[0].dir]);
  await receive('install', ['',kept.buildId,true]);
  await checkReceivedThemes();
  // Installing an older pack assembles the requested effects in the private copy.
  builtManifest.axes = builtManifest.axes.filter(axis => axis !== effects);
  for (const preset of builtManifest.presets) delete preset.pick.figureeffects;
  builtManifest.bubble = { light:{fill:'#fff5f7',text:'#552438',line:'#a34c6e'}, dark:{fill:'#34202a',text:'#ffe2ec',line:'#dc91aa'} };
  await writeFile(manifestFile, JSON.stringify(builtManifest));
  await rm(join(packDir, 'thumb', 'effects'), { recursive: true });
  const oldVoiceBackend = 'export function createFigureVoicePlayback() {}\n';
  await writeFile(join(packDir, 'backends', 'voice-playback.js'), oldVoiceBackend);
  cfg.emotionEffects = 'flow,softglow';
  cfg.emotionEffectSize = 'small';
  cfg.themePalettes = 'qwen,kimi';
  const installed = await inv('install', ['', list.builds[0].id]);
  const installedFigureFile = join(installed.state.install.target, 'figure.json');
  await assert.rejects(readFile(join(installed.state.install.target, 'backends', 'bongo.js')), {code:'ENOENT'});
  assert.deepEqual(await readFile(join(installed.state.install.target,soulLink)),compact);
  const withThemes = JSON.parse(await readFile(installedFigureFile, 'utf8'));
  assert.deepEqual(withThemes.axes.find(axis => axis.id === FIGURE_THEME_AXIS).options.map(option => option.id), ['figurethemedeepseek','figurethemeqwen']);
  assert.deepEqual(withThemes.presets.map(preset => preset.pick.figureeffects), ['figurefxnative','figurefxnative']);
  assert.equal(Object.hasOwn(withThemes, 'bubble'), false);
  assert.deepEqual(JSON.parse(await readFile(manifestFile, 'utf8')), builtManifest);
  assert.deepEqual(await readdir(join(installed.state.install.target,'thumb','themes')), ['deepseek.png','qwen.png']);
  const licenses = await readFile(join(installed.state.install.target, 'LICENSES.txt'), 'utf8');
  assert.match(licenses, /请勿上传、分享或再次分发/);
  assert.equal(JSON.parse(await readFile(join(installed.state.install.target, 'figure-voice.json'), 'utf8')).version, 3);
  assert.match(await readFile(join(installed.state.install.target, 'backends', 'voice-playback.js'), 'utf8'), /createFigureVoicePlayback/);
  assert.match(await readFile(join(installed.state.install.target, 'backends', 'voice-playback.js'), 'utf8'), /createVoiceMouthEnvelope/);
  assert.equal(await readFile(join(packDir, 'backends', 'voice-playback.js'), 'utf8'), oldVoiceBackend);
  assert.match(await readFile(join(installed.state.install.target, 'backends', 'emotion-style.js'), 'utf8'), /"flow"/);
  assert.deepEqual((await readdir(join(installed.state.install.target,'thumb','effects'))).sort(),['flow.png','native.png','softglow.png']);
  await assert.rejects(readFile(join(installed.state.install.target,'backends','emotion-effects','emotion-kaomoji.js')),{code:'ENOENT'});
  assert.match(await readFile(join(installed.state.install.target, 'backends', 'emotion-style.js'), 'utf8'), /emotionEffectSize = "small"/);
  assert.match(await readFile(join(installed.state.install.target, 'backends', 'emotion-effects', 'index.js'), 'utf8'), /createPetEmotionEffects/);
  assert.match(await readFile(join(packDir, 'backends', 'emotion-style.js'), 'utf8'), /"kaomoji"/);
  assert.match(await readFile(join(packDir, 'backends', 'emotion-style.js'), 'utf8'), /emotionEffectSize = "medium"/);
  for (const file of ['figure-voice.json', 'backends/voice-playback.js', 'backends/emotion-effects/index.js']) {
    await cp(join(installed.state.install.target, file), join(packDir, file));
  }
  await writeFile(join(packDir, 'backends', 'crop-config.js'), '// Older runtime already had body-crop.js.\n');
  await rm(join(packDir, 'backends', 'gaze-config.js'));
  const crop = {mode:'upper',edge:'round',line:.52,curve:.5,feather:.04,transition:.36};
  const gaze = {enabled:false,speed:1.6};
  const buildId = list.builds[0].id;
  assert.equal((await inv('detail', [buildId])).idleBreath,true);
  await assert.rejects(inv('edit', [buildId, {idleBreath:'false'}]), /待机呼吸设置无效/);
  assert.equal((await inv('detail', [buildId])).clickReaction,'native');
  assert.equal((await inv('detail', [buildId])).allowFlip,true);
  assert.equal((await inv('detail', [buildId])).breathingScale,true);
  assert.equal((await inv('detail', [buildId])).dragFeedback,1);
  await assert.rejects(inv('edit', [buildId, {dragFeedback:1.51}]), /拖动反馈/);
  await assert.rejects(inv('edit', [buildId, {clickReaction:true}]), /单击反应选项无效/);
  await inv('edit', [buildId, { idleBreath: false, breathingScale:false, dragFeedback:1.25, clickReaction:'expression', allowFlip:false, aboutZh: '', style: 'shy', crop, gaze }]);
  assert.equal((await inv('detail', [buildId])).clickReaction,'expression');
  assert.equal((await inv('detail', [buildId])).idleBreath,false);
  assert.deepEqual((await inv('detail', [list.builds[0].id])).crop, crop);
  assert.deepEqual((await inv('detail', [list.builds[0].id])).gaze, gaze);
  assert.match((await inv('cropPreview', [list.builds[0].id])).image, /^data:image\/png;base64,/);
  cfg.emotionEffects = 'native';
  cfg.themePalettes = '';
  assert.deepEqual(await inv('install', ['', list.builds[0].id]), { replacementRequired: true });
  assert.equal((await inv('install', ['', list.builds[0].id, true])).reinstalled,true);
  const installedManifest = JSON.parse(await readFile(join(installed.state.install.target, 'figure.json'), 'utf8'));
  assert.equal(Object.hasOwn(installedManifest, 'bubble'), false);
  assert.equal(installedManifest.axes.some(axis => axis.id === FIGURE_THEME_AXIS), false);
  assert.deepEqual(installedManifest.presets, []);
  assert.deepEqual(installedManifest.axes.find(axis => axis.id === 'figureframing').options.map(option => option.id), ['figureupperframe','figurefullframe']);
  assert.equal(installedManifest.axes.some(axis=>axis.id==='figureeffects'),false);
  assert.notEqual(installedManifest.effects?.reach,1.95);
  assert.deepEqual((await readdir(join(installed.state.install.target,'backends','emotion-effects'))).sort(),['NOTICE.txt','emotion-effects.js','index.js']);
  await assert.rejects(readFile(join(installed.state.install.target,'thumb','effects','native.png')),{code:'ENOENT'});
  assert.match(await readFile(join(installed.state.install.target, 'backends', 'body-crop.js'), 'utf8'), /createCropMask/);
  assert.match(await readFile(join(installed.state.install.target, 'backends', 'crop-config.js'), 'utf8'), /curve: between/);
  assert.match(await readFile(join(installed.state.install.target, 'backends', 'gaze-config.js'), 'utf8'), /normalizeGazeConfig/);
  const installedModels = await readdir(join(installed.state.install.target, 'models'), {withFileTypes:true});
  const installedModel = installedModels.find(entry => entry.isDirectory());
  assert.ok(installedModel);
  const profilePath = join(installed.state.install.target, 'models', installedModel.name, 'profile.js');
  assert.match(await readFile(profilePath, 'utf8'), /gaze: \{"enabled":false,"speed":1\.6\}/);
  assert.match(await readFile(profilePath, 'utf8'), /idleBreath: false,/);
  assert.match(await readFile(profilePath, 'utf8'), /clickReaction: "expression",/);
  assert.match(await readFile(profilePath, 'utf8'), /allowFlip: false,/);
  assert.match(await readFile(profilePath, 'utf8'), /breathingScale: false,/);
  assert.equal((await inv('detail', [buildId])).dragFeedback,1.25);
  assert.match(await readFile(profilePath, 'utf8'), /dragFeedback: 1\.25,/);
  assert.match(await readFile(join(installed.state.install.target, 'backends', 'click-reaction.js'), 'utf8'), /createPokeHandler/);
  assert.match(await readFile(join(installed.state.install.target, 'backends', 'emotion-style.js'), 'utf8'), /"native"/);
  assert.equal((await readdir(join(root, 'figure-backups'))).length, 1);
  await inv('edit', [buildId, {idleBreath:true,clickReaction:'none'}]);
  assert.equal((await inv('detail', [buildId])).idleBreath,true);
  await inv('install', ['', buildId, true]);
  assert.match(await readFile(profilePath, 'utf8'), /idleBreath: true,/);
  assert.match(await readFile(profilePath, 'utf8'), /clickReaction: "none",/);
});
