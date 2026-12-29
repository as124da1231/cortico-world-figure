import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { panelTimers } from './panel-timers.mjs';
import panel from '../dist/webui.js';
import { VOICE_PROVIDERS } from '../src/voice-catalog.mjs';

const tick = () => new Promise((r) => setTimeout(r, 15));
async function mount(t, opts = {}) {
  const providerHeader = opts.providerHeader
    ? '<div class="providerchrome"><header class="providerintro"><div class="pagetitle-row"></div></header></div>'
    : '';
  const route = opts.providerHeader ? '#/provider/world%3Afigure/workbench' : '';
  const dom = new JSDOM(providerHeader + '<main class="panelslot"></main>', { url: 'http://localhost/' + route });
  globalThis.window = dom.window; globalThis.document = dom.window.document;
  if (opts.fetch) dom.window.fetch = opts.fetch;
  // jsdom has no top-layer implementation; real modality is checked in the browser.
  dom.window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  dom.window.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
  const calls = []; const toasts = []; const drawers = [];
  const configCalls = [];
  const guards = [];
  let ack = opts.ack ?? false;
  const root = document.querySelector('main');
  const timers = panelTimers(dom.window);
  const ctx = {
    root, language: opts.language ?? 'zh',
    signal: opts.signal,
    notifyOnUnmount: opts.notifyOnUnmount,
    pickPath: opts.pickPath,
    interval: opts.interval ?? timers.interval,
    timeout: opts.timeout ?? timers.timeout,
    frame: opts.frame,
    refresh: opts.refresh ?? (async () => {}),
    guardLeave(fn) { guards.push(fn); return {dispose(){}}; },
    async setConfig(group, values) { configCalls.push({group, values}); if (opts.setConfig) return opts.setConfig(group, values); return 'saved'; },
    ui: {
      sheet: ({ title, desc }) => {
        const el = document.createElement('section');
        const head = document.createElement('header'); head.className = 'sheet-head'; head.textContent = title;
        const body = document.createElement('div'); el.append(head, body); return { el, body };
      },
      log: () => ({ el: document.createElement('div'), append() {}, clear() {} }),
      toast: (...args) => toasts.push(args), confirm: opts.confirm || (async () => true),
      drawer: (...args) => { drawers.push(args); const body = args[1]; if (typeof body !== 'string') root.append(body); return {dispose(){body?.remove?.();}}; },
    },
    async invoke(method, args) {
      calls.push({ method, args });
      if (opts.invoke) {
        const result = await opts.invoke(method, args);
        if (result !== undefined) return result;
      }
      const notice = { acknowledged: ack, revision: 1 };
      if (method === 'state') return { notice, version: opts.version ?? '1.4.2' };
      if (method === 'core') return { ok: opts.core ?? true, version: 'Cubism 5.3', consentAt: opts.coreConsentAt };
      if (method === 'noticeAccept') { ack = true; return { acknowledged: true, revision: 1 }; }
      if (method === 'list') return { dir: '', figuresDir: 'E:/test/figures', builds: opts.builds ?? [], installed: null, automation: opts.automation ?? {enabled:false,plans:[]} };
      if (method === 'detail') return { nameZh: '名字', aboutZh: '简介' };
      if (method === 'plannerState') return {services:[], selectedId:''};
      if (method === 'performanceReadiness') return {state:'ready',body:'desktop-live2d-pet',figure:'Hiyori'};
      if (method === 'settings') return { cover: true, clean: true, texture: 'original', quality: opts.quality ?? 'original', gearTheme:opts.gearTheme,particleEffect:opts.particleEffect,autoDelete: false, figuresDir: '',...opts.appearanceValues };
      return { builds: opts.builds ?? [] };
    },
  };
  const handle = await (opts.voice ? panel.panels.voice : opts.effects ? panel.panels.effects : opts.configuration ? panel.panels.settings : panel.panels.workbench).mount(ctx);
  t.after(() => { handle.dispose(); dom.window.close(); });
  await tick();
  const button = (label) => [...document.querySelectorAll('button')].find((b) => b.textContent === label || b.getAttribute('aria-label') === label);
  return { ctx, root, calls, configCalls, toasts, drawers, button, handle, dom, guards };
}

test('Figure panels and version headers wait for their stylesheet inside the assigned panel root', async t => {
  const cases = [
    [{}, ['.l2d-sheet']],
    [{configuration:true}, ['.l2d-panel-version', '.l2d-config-page']],
    [{effects:true}, ['.l2d-panel-version', '.l2d-effects-page']],
    [{voice:true}, ['.l2d-panel-version', '.l2d-voice-page']],
  ];
  for (const [options, selectors] of cases) {
    const {root, handle} = await mount(t, {
      ...options,
      invoke(method) {
        if (method === 'voiceState') return {services:[], controls:{}};
      },
    });
    for (const selector of selectors) {
      assert.equal(root.querySelector(selector).style.display, 'var(--l2d-panel-display, none)');
    }
    assert.equal(root.style.display, '');
    handle.dispose();
  }
});

test('primary configuration uses the shared gear form and auto-saves only changed fields', async t => {
  const {root,dom,configCalls,guards} = await mount(t,{configuration:true});
  assert.equal(root.querySelector('.l2d-voice-controls'),null);
  assert.equal(root.querySelectorAll('.l2d-gear-input').length,6);
  assert.equal(root.querySelector('.l2d-config-notice'),null);
  assert.equal(root.querySelector('.l2d-config-page .l2d-notice-entry'),null);
  assert.ok(root.querySelector('.l2d-panel-version .l2d-version-corner'));
  const texture=root.querySelector('[aria-label="贴图精度"]');
  texture.value='2';texture.dispatchEvent(new dom.window.Event('change',{bubbles:true}));await tick();
  assert.deepEqual(configCalls,[{group:'figure',values:{'worlds.figure.texture':'2048'}}]);
  assert.equal(root.querySelector('[aria-label="桌宠特效"]'), null);
  assert.equal(guards[0](),null);
  assert.equal(root.querySelector('.l2d-settings-status').textContent,'已保存');
  assert.deepEqual([...root.querySelectorAll('[name="figure-performance-mode"]')].map(input=>input.getAttribute('aria-label')), ['默认','主模型编排','独立编排']);
  assert.equal(root.querySelector('[name="figure-performance-mode"]:checked').value,'vocab');
  const bar = root.querySelector('.l2d-planner-service-bar');
  root.querySelector('[aria-label="独立编排"]').click();
  await tick();
  assert.equal(root.querySelector('.l2d-planner-service-bar'),bar);
  assert.match(bar.textContent,/选择一个编排服务/);
  assert.deepEqual(configCalls.at(-1),{group:'figure',values:{'worlds.figure.performanceMode':'dual'}});
});

test('performance settings explain which desktop pet needs a Figure pack', async t => {
  const {root} = await mount(t, { configuration:true, appearanceValues:{performanceMode:'direct'}, invoke(method) {
    if (method === 'performanceReadiness') return {state:'choose-figure',body:'desktop-live2d-pet',figure:'coo'};
  } });
  const status = root.querySelector('.l2d-performance-readiness');
  assert.match(status.textContent,/Live2D 桌宠 · 内置 Coo/);
  assert.match(status.textContent,/这只桌宠的「装扮」中穿戴由 Figure 安装的形象/);
});

test('the worn figure selector recovers after a temporary read failure', async t => {
  let requests = 0, poll;
  const {root,dom} = await mount(t, {
    configuration:true,
    appearanceValues:{desktopFigure:'hiyori'},
    interval(fn) { poll = fn; return {dispose(){}}; },
    invoke(method) {
      if (method !== 'desktopTargets') return;
      if (++requests === 1) throw Error('Coo temporarily unavailable');
      return [{id:'hiyori',name:'Hiyori'}];
    },
  });
  Object.defineProperty(dom.window.document, 'hidden', { value:false });
  const select = root.querySelector('[aria-label="已穿戴的形象"]');
  assert.equal(select.disabled, true);
  assert.equal(select.options[0].textContent, '形象列表暂不可用');
  poll();
  await tick();
  assert.equal(select.disabled, false);
  assert.equal(select.value, 'hiyori');
  assert.equal(select.options[0].textContent, '跟随装扮记录');
  poll();
  await tick();
  assert.equal(requests, 2);
});

test('model settings can send the worn desktop source to the workbench', async t => {
  const {button, calls, dom} = await mount(t, {
    configuration:true,
    appearanceValues:{performanceMode:'direct'},
    invoke(method) {
      if (method === 'performanceReadiness') return {state:'native-model', body:'desktop-live2d-pet', figure:'local-model'};
      if (method === 'importDesktopSource') return {token:'desktop-import'};
    },
  });
  button('导入原始模型').click();
  await tick();
  assert.deepEqual(calls.find(call => call.method === 'importDesktopSource').args, ['local-model']);
  assert.equal(dom.window.location.hash, '#/provider/world%3Afigure/workbench');
});

test('entering and leaving main-model planning refreshes the host header after saving', async t => {
  const sequence = [];
  let unavailable = true;
  const {root,button,configCalls} = await mount(t, {
    configuration:true,
    setConfig:(_group, patch) => { sequence.push('save:' + patch['worlds.figure.performanceMode']); },
    invoke(method) { if (method === 'performanceSync') { sequence.push('sync'); return {mode:'direct'}; } },
    refresh:async () => {
      sequence.push('refresh');
      if (unavailable) throw Error('Host unavailable');
    },
  });
  root.querySelector('[aria-label="主模型编排"]').click();
  await tick();
  assert.deepEqual(sequence, ['save:direct','sync','refresh']);
  assert.match(root.querySelector('.l2d-settings-status').textContent, /会话工具待同步/);
  unavailable = false;
  button('重试同步').click();
  await tick();
  assert.deepEqual(sequence.slice(-2), ['sync','refresh']);
  assert.equal(configCalls.length,1);
  assert.equal(root.querySelector('.l2d-settings-status').textContent,'已保存');

  root.querySelector('[aria-label="独立编排"]').click();
  await tick();
  assert.deepEqual(sequence.slice(-3), ['save:dual','sync','refresh']);
  root.querySelector('[aria-label="默认"]').click();
  await tick();
  assert.deepEqual(sequence.slice(-2), ['refresh','save:vocab']);
});

test('planner services use a bounded editor with provider presets, model lookup and save in one step', async t => {
  const secondary = {id:'p0',provider:'custom',name:'备用',model:'backup',ready:true,hasKey:false};
  let services = [secondary];
  const {root,button,dom,calls} = await mount(t,{configuration:true, invoke(method,[data]){
    if (method === 'plannerState') return {selectedId:'',services};
    if (method === 'plannerModels') return ['model-from-service'];
    if (method === 'plannerTest') return {elapsedMs:123};
    if (method === 'plannerSave') {
      services = [secondary,{...data,id:'p1',ready:true,hasKey:false}];
      return {selectedId:'p1',services};
    }
    if (method === 'plannerSelect') return {selectedId:data,services};
  }});
  button('管理编排服务').click();
  const modal = root.querySelector('dialog[open]');
  assert(modal);
  button('添加服务').click();
  const provider = modal.querySelector('select');
  assert(provider.options.length >= 8);
  provider.value = 'ollama';
  provider.dispatchEvent(new dom.window.Event('change',{bubbles:true}));
  assert.equal(modal.querySelector('input[type="url"]').value, 'http://127.0.0.1:11434/v1');
  assert.equal(modal.querySelector('input[type="password"]').required, false);
  button('获取模型').click();
  await tick();
  assert.equal(modal.querySelector('datalist option').value,'model-from-service');
  modal.querySelector('input[list]').value = 'model-from-service';
  button('测试连接').click();
  await tick();
  assert.match(modal.querySelector('[role="status"]').textContent,/123 ms/);
  button('保存并使用').click();
  await tick();
  assert.equal(calls.find(call => call.method === 'plannerSave').args[0].select, true);
  assert.match(modal.textContent,/当前使用/);
  assert.match(root.querySelector('.l2d-planner-service-bar').textContent,/model-from-service/);
  modal.querySelector('[aria-label="使用 备用"]').click();
  await tick();
  assert.deepEqual(calls.find(call => call.method === 'plannerSelect').args,['p0']);
  assert.match(root.querySelector('.l2d-planner-service-bar').textContent,/backup/);
  button('完成').click();
  assert.equal(root.querySelector('dialog[open]'),null);
});

test('model cards display only the supported model types', async t => {
  const builds = [
    {id:'l',kind:'live2d',bytes:1,at:2},
    {id:'b',kind:'bongocat',bytes:1,at:3},
    {id:'u',kind:'custom',bytes:1,at:4},
    {id:'old',bytes:1,at:5},
  ];
  const {root} = await mount(t,{ack:true,builds});
  const labels = Object.fromEntries([...root.querySelectorAll('.l2d-model-card')].map(card =>
    [card.dataset.id, card.querySelector('.l2d-card-kind')?.textContent ?? null]));
  assert.deepEqual(labels, {old:null,u:null,b:'BongoCat',l:'Live2D'});
});

test('the effects tab lets Coo original be toggled off (none / no-native) and saves multiple optional styles', async t => {
  const {root, configCalls, guards} = await mount(t, {effects:true, appearanceValues:{emotionEffect:'flow'}});
  const cards = [...root.querySelectorAll('.l2d-effect-card')];
  const checks = cards.map(card => card.querySelector('input[type="checkbox"]'));
  assert.deepEqual(checks.map(input => input.value), ['native','off','kaomoji','orb','flow','bubbles','softglow']);
  assert.equal(root.querySelectorAll('.l2d-effects-grid :is(img,svg,canvas)').length, 0);
  assert.ok(cards.every(card => card.querySelector('.l2d-effect-symbol[aria-hidden="true"]').textContent.trim()
    && card.querySelector('small').textContent.trim()));
  assert(checks[0].checked && !checks[0].disabled);
  assert.deepEqual(checks.filter(input=>input.checked).map(input=>input.value),['native','flow']);
  assert.ok(root.querySelector('.l2d-panel-version .l2d-version-corner'));
  cards[5].click();
  await tick();
  assert.deepEqual(configCalls, [{group:'figure', values:{'worlds.figure.emotionEffects':'flow,bubbles','worlds.figure.emotionEffectSize':'medium'}}]);
  assert.deepEqual(checks.filter(input=>input.checked).map(input=>input.value),['native','flow','bubbles']);
  // Uncheck Coo native -> saves 'no-native,flow,bubbles'
  cards[0].click();
  await tick();
  assert.equal(configCalls.at(-1).values['worlds.figure.emotionEffects'], 'no-native,flow,bubbles');
  // Uncheck remaining optional effects -> saves 'none' (all mood particles off)
  cards[4].click();
  await tick();
  cards[5].click();
  await tick();
  assert.equal(configCalls.at(-1).values['worlds.figure.emotionEffects'], 'none');
  assert.deepEqual(checks.filter(input=>input.checked).map(input=>input.value), []);
  assert.equal(root.querySelector('.l2d-effects-status').textContent, '已保存');
  assert.equal(guards[0](), null);
  assert.deepEqual([...root.querySelectorAll('.l2d-effect-card')], cards);
});

test('Figure effect size is retained while only Coo original is included', async t => {
  const {root, configCalls} = await mount(t, {effects:true, appearanceValues:{emotionEffect:'flow',emotionEffectSize:'large'}});
  const sizes = root.querySelector('.l2d-effect-sizes');
  const checkedSize = () => sizes.querySelector('input:checked').value;
  assert.equal(checkedSize(), 'large');
  sizes.querySelector('[value="small"]').click();
  await tick();
  assert.equal(checkedSize(), 'small');
  root.querySelector('[name="l2d-pet-effect"][value="flow"]').click();
  await tick();
  assert.equal(sizes.disabled, true);
  assert.equal(checkedSize(), 'small');
  root.querySelector('[name="l2d-pet-effect"][value="orb"]').click();
  await tick();
  assert.equal(sizes.disabled, false);
  assert.equal(checkedSize(), 'small');
  assert.deepEqual(configCalls.map(call => call.values['worlds.figure.emotionEffects']), ['flow','native','orb']);
});

test('personalization includes multiple Coo themes independently of optional effects', async t => {
  const {root, configCalls} = await mount(t, {effects:true, appearanceValues:{emotionEffects:['native','flow'],themePalettes:['claude','kimi','gemini']}});
  const choices = [...root.querySelectorAll('[name="l2d-theme-palette"]')];
  const names = [...root.querySelectorAll('.l2d-theme-name')].map(label => label.textContent);
  assert.deepEqual(names, ['蓝色','黑色','橙色','紫色','粉色']);
  assert(choices.every(input => input.type === 'checkbox'));
  assert.deepEqual(choices.filter(input=>input.checked).map(input=>input.value),['deepseek','claude']);
  assert.equal(root.querySelectorAll('.l2d-theme-swatch').length,5);
  root.querySelector('[name="l2d-theme-palette"][value="minimax"]').closest('label').click();
  await tick();
  assert.deepEqual(configCalls,[{group:'figure',values:{'worlds.figure.themePalettes':'deepseek,claude,minimax'}}]);
  assert.deepEqual(choices.filter(input=>input.checked).map(input=>input.value),['deepseek','claude','minimax']);
  const [all, clear] = root.querySelectorAll('.l2d-theme-actions button');
  all.click();
  await tick();
  assert(choices.every(input => input.checked));
  assert(all.disabled);
  clear.click();
  await tick();
  assert(choices.every(input => !input.checked));
  assert(clear.disabled);
  assert.deepEqual(configCalls.at(-1),{group:'figure',values:{'worlds.figure.themePalettes':''}});
  assert(root.querySelector('[name="l2d-pet-effect"][value="flow"]').checked);
});

test('personalization shortcut axes and sync button save controlAxes and invoke syncInstalledAppearance', async t => {
  let synced = 0;
  const {root, configCalls} = await mount(t, {
    effects: true,
    appearanceValues: { controlAxes: ['framing', 'idle'] },
    invoke(method) {
      if (method === 'syncInstalledAppearance') {
        synced++;
        return { updated: ['akari', 'tororo'] };
      }
      return undefined;
    },
  });
  const axisCards = [...root.querySelectorAll('.l2d-axis-card')];
  const axisInputs = axisCards.map(c => c.querySelector('input[name="l2d-control-axis"]'));
  assert.deepEqual(axisInputs.map(i => i.value), ['framing', 'idle', 'shell', 'gaze', 'stance']);
  assert.deepEqual(axisInputs.filter(i => i.checked).map(i => i.value), ['framing', 'idle']);

  const [recommendBtn, allBtn, clearBtn] = root.querySelectorAll('.l2d-axes-actions button');
  recommendBtn.click();
  await tick();
  assert.equal(configCalls.at(-1).values['worlds.figure.controlAxes'], 'framing,idle,shell,gaze');
  allBtn.click();
  await tick();
  assert.equal(configCalls.at(-1).values['worlds.figure.controlAxes'], 'framing,idle,shell,gaze,stance');
  clearBtn.click();
  await tick();
  assert.equal(configCalls.at(-1).values['worlds.figure.controlAxes'], '');

  // Check native + off effect card -> saves 'off' (serialized ['native', 'off'])
  root.querySelector('[name="l2d-pet-effect"][value="off"]').click();
  await tick();
  assert.equal(configCalls.at(-1).values['worlds.figure.emotionEffects'], 'off');

  const syncBtn = root.querySelector('.l2d-effects-sync');
  syncBtn.click();
  await tick();
  assert.equal(synced, 1);
  assert.match(root.querySelector('.l2d-effects-status').textContent, /已同步 2 个/);
});

test('effect card selection rolls back after a failed save and can be retried', async t => {
  let fail = true;
  const {root, configCalls} = await mount(t, {effects:true, setConfig() {
    if (fail) throw Error('save failed');
  }});
  const orb = root.querySelector('input[value="orb"]');
  orb.click();
  await tick();
  assert.equal(root.querySelector('[name="l2d-pet-effect"]:checked').value, 'native');
  assert.match(root.querySelector('.l2d-effects-status').textContent, /保存失败/);
  fail = false;
  orb.click();
  await tick();
  assert(orb.checked);
  assert.equal(configCalls.length, 2);
});

test('quick effect changes leave the latest style and size saved', async t => {
  let finishFirst;
  const firstSave = new Promise(resolve => { finishFirst = resolve; });
  const {root, configCalls} = await mount(t, {effects:true, setConfig(_group, values) {
    if (values['worlds.figure.emotionEffects'] === 'orb') return firstSave;
  }});
  root.querySelector('input[value="orb"]').click();
  root.querySelector('input[value="large"]').click();
  root.querySelector('input[value="flow"]').click();
  assert.equal(configCalls.length, 1);
  finishFirst();
  await tick();
  assert.deepEqual(configCalls.map(call => call.values['worlds.figure.emotionEffects']), ['orb', 'orb,flow']);
  assert.deepEqual(configCalls.map(call => call.values['worlds.figure.emotionEffectSize']), ['medium', 'large']);
  assert(root.querySelector('[value="flow"]').checked);
});

test('speech service creation, editing and deletion use the service dialogs', async t => {
  const initial = {
    selectedId: '', services: [], bodyReady: true,
    controls: {voiceEnabled: false, voiceMouthGain: 1, voiceLipSync: true, voiceVolume: 1},
  };
  const createdId = 'f58d0d7d-b2a9-4939-84bc-52c1e02f146c';
  const {root, dom, calls, button} = await mount(t, {
    voice: true,
    invoke(method, args) {
      if (method === 'voiceState') return initial;
      if (method === 'voiceSave') {
        const [, provider, name, profile] = args;
        return {...initial, selectedId: createdId, services: [{id: createdId, provider, name, profile, hasKey: false, ready: true}]};
      }
      if (method === 'voiceRemove') return initial;
    },
  });
  const cards = () => root.querySelectorAll('[data-service-id]');
  assert.ok(root.querySelector('.l2d-panel-version .l2d-version-corner'));
  const controls = root.querySelector('.l2d-voice-controls');
  const serviceList = root.querySelector('.l2d-voice-service-grid');
  assert.equal(serviceList.previousElementSibling, root.querySelector('.l2d-voice-audition'));
  assert.equal(serviceList.hasAttribute('tabindex'), false);
  const enabled = controls.querySelector('[aria-label="朗读桌宠回复"]');
  assert.equal(cards().length, 0);
  assert.equal(root.querySelector('select[name="provider"]'), null);
  assert.equal(enabled.disabled, true);
  assert.equal(controls.querySelector('[aria-label="张嘴幅度"]').getAttribute('aria-valuetext'), '1.0×');

  button('添加语音服务').click();
  const create = root.querySelector('dialog[open]');
  const provider = create.querySelector('select[name="provider"]');
  assert.deepEqual([...provider.options].map(option => option.value).filter(Boolean).sort(), Object.keys(VOICE_PROVIDERS).sort());
  assert.equal(cards().length, 0);
  assert.equal(root.querySelector('.l2d-voice-controls'), controls);
  assert.equal(calls.some(call => call.method === 'voiceSave'), false);
  provider.value = 'edge';
  provider.dispatchEvent(new dom.window.Event('change', {bubbles: true}));
  const name = create.querySelector('input[name="name"]');
  name.value = '日常朗读';
  name.dispatchEvent(new dom.window.Event('input', {bubbles: true}));
  button('保存并使用').click();
  await tick();

  assert.equal(root.querySelector('dialog[open]'), null);
  assert.equal(cards().length, 1);
  assert.match(root.querySelector('.l2d-voice-service.is-current').textContent, /日常朗读/);
  const saves = calls.filter(call => call.method === 'voiceSave');
  assert.equal(saves.length, 1);
  const [id, providerId, serviceName, profile, key, select] = saves[0].args;
  assert.deepEqual([id, providerId, serviceName, profile.voice, key, select], [null, 'edge', '日常朗读', 'zh-CN-XiaoxiaoNeural', '', true]);
  assert.equal(enabled.disabled, false);
  assert.equal(button('在桌宠试听').disabled, false);
  assert.equal(document.activeElement, button('添加语音服务'));

  const editSelected = () => cards()[0].querySelector('[aria-label="配置 日常朗读"]');
  assert.ok(editSelected());
  editSelected().click();
  const edit = root.querySelector('dialog.l2d-voice-popup[open]');
  const editName = edit.querySelector('input[name="name"]');
  assert.equal(editName.value, '日常朗读');
  editName.value = '取消的编辑';
  editName.dispatchEvent(new dom.window.Event('input', {bubbles: true}));
  button('取消').click();
  await tick();
  assert.equal(root.querySelector('dialog[open]'), null);
  assert.ok(editSelected());
  assert.equal(calls.filter(call => call.method === 'voiceSave').length, 1);

  editSelected().click();
  button('删除服务').click();
  assert.equal(root.querySelectorAll('dialog[open]').length, 1);
  assert.equal(cards().length, 1);
  assert.equal(calls.some(call => call.method === 'voiceRemove'), false);
  button('确认删除').click();
  await tick();
  assert.deepEqual(calls.filter(call => call.method === 'voiceRemove').map(call => call.args), [[createdId]]);
  assert.equal(root.querySelector('dialog[open]'), null);
  assert.equal(cards().length, 0);
  assert.equal(enabled.disabled, true);
});

test('the local GPT-SoVITS preset shows its three fields and can be saved with a blank voice', async t => {
  const state = { selectedId: '', services: [], controls: {} };
  const { root, dom, button, calls } = await mount(t, {
    voice: true,
    invoke(method, args) {
      if (method === 'voiceState') return state;
      if (method === 'voiceSave') {
        const [, provider, name, profile] = args;
        return { ...state, selectedId: 'local-service', services: [
          { id: 'local-service', provider, name, profile, hasKey: false, ready: true },
        ] };
      }
    },
  });
  button('添加语音服务').click();
  const dialog = root.querySelector('dialog[open]');
  const select = dialog.querySelector('select[name="provider"]');
  select.value = 'sovitsLocal';
  select.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  assert.deepEqual([...dialog.querySelectorAll('.l2d-voice-edit-content input')].map(input => input.name), ['name', 'endpoint', 'voice', 'speed']);
  assert.equal(dialog.querySelector('input[name="voice"]').required, false);
  assert.equal(dialog.querySelector('details').hidden, true);
  button('保存并使用').click();
  await tick();
  const save = calls.find(call => call.method === 'voiceSave');
  assert.deepEqual(save.args.slice(0, 6), [null, 'sovitsLocal', '', { endpoint: 'http://127.0.0.1:9880', voice: '', speed: 1 }, '', true]);
  assert.match(root.querySelector('.l2d-voice-service.is-current').textContent, /使用插件当前音色/);
});

test('switching a saved voice keeps the current service on failure and updates it on success', async t => {
  const services = ['日常','备用'].map((name,index) => ({
    id: String(index), name, provider:'edge', profile:{voice:'zh-CN-XiaoxiaoNeural'}, ready:true,
  }));
  const state = {selectedId:'0',services,playbackReady:true,bodyReady:true,controls:{}};
  let attempts = 0;
  const {root,calls} = await mount(t,{
    voice:true,
    invoke(method) {
      if (method==='voiceState') return state;
      if (method==='voiceSave') {
        if (++attempts===1) throw Error('切换失败，服务未连接');
        return {...state,selectedId:'1'};
      }
    },
  });
  const use = () => root.querySelector('[aria-label="使用 备用"]');
  use().click();
  await tick();
  assert.match(root.querySelector('.l2d-voice-service.is-current h3').textContent,/日常/);
  assert.match(root.querySelector('.l2d-voice-feedback').textContent,/切换失败/);
  use().click();
  await tick();
  assert.equal(root.querySelector('dialog[open]'),null);
  assert.equal(root.querySelector('.l2d-voice-service.is-current h3').textContent,'备用');
  assert.deepEqual(calls.filter(call=>call.method==='voiceSave').map(call=>call.args[0]),['1','1']);
});

test('narration timing defaults to fast and saves only the selected mode', async t => {
  const state = {selectedId:'voice',services:[{id:'voice',provider:'edge',profile:{},ready:true}],bodyReady:false,timingReady:true,controls:{}};
  const {root, dom, calls} = await mount(t, {
    voice: true,
    invoke(method, args) {
      if (method === 'voiceState') return state;
      if (method === 'voiceControls') return { ...state, controls: args[0] };
    },
  });
  const timing = root.querySelector('select[aria-label="朗读时机"]');
  assert.equal(timing.value, 'fast');
  assert.equal(timing.options[1].disabled, false);
  timing.value = 'sync';
  timing.dispatchEvent(new dom.window.Event('change', {bubbles: true}));
  await tick();
  assert.deepEqual(calls.filter(call => call.method === 'voiceControls').map(call => call.args), [[{voiceTiming: 'sync'}]]);
  assert.equal(timing.value, 'sync');
});

test('changing the synchronized speech tool refreshes the host header without a direct session request', async t => {
  const state = { selectedId: 'v', services: [], bodyReady: true, timingReady: true,
    syncToolReady: false, controls: {voiceEnabled:true} };
  const requests = [];
  let refreshed = 0;
  const {root,dom,toasts} = await mount(t,{
    voice:true,
    fetch:async (url, options) => { requests.push([url.pathname, options.method]); return {ok:true}; },
    refresh:async () => { refreshed++; },
    invoke(method, args) {
      if (method === 'voiceState') return state;
      if (method === 'voiceControls') return {...state,syncToolReady:true,controls:{...state.controls,...args[0]}};
    },
  });
  const timing = root.querySelector('select[aria-label="朗读时机"]');
  timing.value = 'sync';
  timing.dispatchEvent(new dom.window.Event('change',{bubbles:true}));
  await tick();
  assert.deepEqual(requests,[]);
  assert.match(toasts.at(-1)[0], /前缀待重载/);
  assert.equal(refreshed,1);
});

test('a device without timing support preserves a saved sync preference and allows switching back', async t => {
  const state = { selectedId: '', services: [], bodyReady: false, timingReady: false, controls: {voiceTiming: 'sync'} };
  const {root, dom, calls} = await mount(t, {
    voice: true,
    invoke(method, args) {
      if (method === 'voiceState') return state;
      if (method === 'voiceControls') return { ...state, controls: args[0] };
    },
  });
  const timing = root.querySelector('select[aria-label="朗读时机"]');
  assert.equal(timing.value, 'sync');
  assert.equal(timing.options[1].disabled, true);
  assert.match(timing.closest('label').textContent, /当前设备使用快速播报，同步设置会保留/);
  assert.equal(calls.some(call => call.method === 'voiceControls'), false);
  timing.value = 'fast';
  timing.dispatchEvent(new dom.window.Event('change', {bubbles: true}));
  await tick();
  assert.deepEqual(calls.filter(call => call.method === 'voiceControls').map(call => call.args), [[{voiceTiming: 'fast'}]]);
  assert.equal(timing.value, 'fast');
});

test('preview resolution is saved independently from formal pack quality',async t=>{
 const {root,dom,configCalls}=await mount(t,{configuration:true,quality:'balanced'}),preview=root.querySelector('[aria-label="预览精度"]');
 assert.equal(preview.value,'0');assert.equal(preview.getAttribute('aria-valuetext'),'1024 px');
 preview.value='1';preview.dispatchEvent(new dom.window.Event('change',{bubbles:true}));await tick();
 assert.equal(preview.getAttribute('aria-valuetext'),'2048 px');
 preview.value='2';preview.dispatchEvent(new dom.window.Event('change',{bubbles:true}));await tick();
 assert.equal(preview.getAttribute('aria-valuetext'),'无上限');
 assert.deepEqual(configCalls,[{group:'figure',values:{'worlds.figure.previewSize':'2048'}},{group:'figure',values:{'worlds.figure.previewSize':'unlimited'}}]);assert.equal(root.querySelector('[aria-label="画质"]').value,'1');
});

test('auto-save serializes rapid edits and keeps the latest selection', async t => {
  let release;
  const {root,dom,configCalls,guards} = await mount(t,{configuration:true,setConfig:()=>new Promise(r=>{release=r;})});
  const texture=root.querySelector('[aria-label="贴图精度"]');
  texture.value='1';texture.dispatchEvent(new dom.window.Event('change',{bubbles:true}));
  texture.value='3';texture.dispatchEvent(new dom.window.Event('change',{bubbles:true}));
  assert.match(guards[0](),/尚未保存/);assert.equal(configCalls.length,1);
  release();await tick();assert.equal(configCalls.length,2);
  assert.equal(configCalls[1].values['worlds.figure.texture'],'4096');
  release();await tick();assert.equal(guards[0](),null);
});
test('old appearance settings leave the host palette intact and the four model settings groups are shared',async t=>{
  const legacy = {uiMode:'dark',gearTheme:'red',particleEffect:'hearts'};
  const options = {appearanceValues:legacy,ack:true};
  const full = await mount(t,{...options,configuration:true});
  const groups = root => [...root.querySelectorAll('.l2d-settings-section>h3')].map(node => node.textContent);
  assert.equal(panel.panels.appearance,undefined);
  assert.deepEqual(groups(full.root),['画质与预览','打包与安装','动作适配','运行时表演']);
  assert.equal(full.root.hasAttribute('data-ui-mode'),false);
  assert.equal(full.configCalls.length,0);
  const quick = await mount(t,options);
  quick.button('设置').click();
  await tick();
  assert.deepEqual(groups(quick.root),groups(full.root));
  assert.ok(quick.root.querySelector('dialog.l2d-settings-popup[open]'));
});

test('failed primary auto-save retains dirty values and retries without reverting controls',async t=>{
  let fail=true;
  const {root,dom,button,configCalls,guards}=await mount(t,{configuration:true,setConfig:async()=>{if(fail)throw Error('failed');}});
  const texture=root.querySelector('[aria-label="贴图精度"]');
  texture.value='0';texture.dispatchEvent(new dom.window.Event('change',{bubbles:true}));await tick();
  assert.equal(texture.value,'0');assert.equal(texture.disabled,false);assert.match(guards[0](),/尚未保存/);
  fail=false;button('重试保存').click();await tick();
  assert.deepEqual(configCalls[1].values,{'worlds.figure.texture':'512'});assert.equal(guards[0](),null);
});

test('a newer model setting still autosaves when an earlier write fails', async t => {
  let rejectFirst;
  let writes = 0;
  const {root, configCalls, guards} = await mount(t, {
    configuration:true,
    setConfig() {
      if (!writes++) return new Promise((_, reject) => { rejectFirst = reject; });
    },
  });
  const texture = root.querySelector('[aria-label="贴图精度"]');
  texture.value = '1'; texture.dispatchEvent(new window.Event('change', {bubbles:true}));
  texture.value = '2'; texture.dispatchEvent(new window.Event('change', {bubbles:true}));
  rejectFirst(Error('temporary failure'));
  await tick();
  assert.deepEqual(configCalls.map(call => call.values['worlds.figure.texture']), ['1024', '2048']);
  assert.equal(guards[0](), null);
  assert.equal(root.querySelector('.l2d-settings-status').textContent, '已保存');
});

test('configuration folder selection uses the host picker and persists the chosen directory',async t=>{
  const picks=[];
  const {root,button,configCalls}=await mount(t,{configuration:true,pickPath:async options=>{picks.push(options);return 'E:/figures';}});
  button('选择').click();await tick();
  assert.deepEqual(picks,[{kind:'directory'}]);assert.equal(root.querySelector('[aria-label="安装目录"]').value,'E:/figures');
  assert.deepEqual(configCalls,[{group:'figure',values:{'worlds.figure.figuresDir':'E:/figures'}}]);
});

test('the version opens a bounded notice and restores focus after consent', async t => {
  const {root,button,calls}=await mount(t);
  const version=root.querySelector('.l2d-version-corner');
  assert.equal(version.textContent,'v1.4.2');
  assert(version.classList.contains('unack'));
  assert.equal(root.querySelector('dialog'),null);
  version.focus();version.click();
  assert.equal(root.querySelector('dialog.l2d-notice-popup').open,true);
  assert.equal(root.querySelector('.l2d-body dialog'),null);
  button('×').click();assert.equal(root.querySelector('dialog'),null);
  version.click();button('我已了解').click();await tick();
  assert(version.classList.contains('ack'));assert.equal(version.title,'查看须知');
  assert.equal(document.activeElement,version);assert.equal(root.querySelector('dialog'),null);
  version.click();assert.match(root.querySelector('dialog').textContent,/Cubism Core、Framework 和着色器/);
  assert.equal(button('我已了解').hidden,true);
  assert.equal(calls.filter(c=>c.method==='noticeAccept').length,1);
});

test('the version and notice stay below the host shell through a redraw and tab switch', async t => {
  const {root, ctx, handle} = await mount(t, {providerHeader:true, version:'4.0.0'});
  const chrome = root.previousElementSibling;
  const version = root.querySelector('.l2d-version-corner');
  assert.equal(version.textContent, 'v4.0.0');
  assert.equal(chrome.querySelector('.l2d-version-corner'), null);
  assert.equal(chrome.className, 'providerchrome');
  assert.equal(chrome.style.getPropertyValue('--appearance-accent'), '');
  assert.equal(chrome.hasAttribute('data-ui-mode'), false);
  const next = chrome.firstElementChild.cloneNode(true);
  chrome.replaceChildren(next);
  await tick();
  assert.equal(root.querySelector('.l2d-version-corner'), version);
  assert.equal(chrome.querySelectorAll('button,dialog,.l2d-version-corner').length, 0);
  version.click();
  assert.equal(root.querySelector('dialog.l2d-notice-popup').open, true);
  handle.dispose();
  assert.equal(root.childElementCount, 0);

  const settings = await panel.panels.settings.mount(ctx);
  root.querySelector('.l2d-version-corner').click();
  assert.equal(root.querySelector('dialog.l2d-notice-popup').open, true);
  assert.equal(chrome.querySelector('dialog,.l2d-version-corner'), null);
  settings.dispose();
  assert.equal(root.childElementCount, 0);
  assert.equal(chrome.firstElementChild, next);
});

test('an acknowledged upgrade shows no inline notice or core banner',async t=>{
  const {root,calls,handle}=await mount(t,{ack:true,version:'1.4.99',language:'en'});
  const badge=root.querySelector('.l2d-version-corner');
  assert.equal(badge.textContent,'v1.4.99');assert.equal(badge.parentElement,root.querySelector('.l2d-header'));
  assert.equal(root.querySelector('dialog,.l2d-license'),null);
  const entry=root.querySelector('.l2d-foot .l2d-notice-entry');
  assert.equal(entry.textContent,'Notice');entry.click();
  assert.equal(root.querySelector('dialog.l2d-notice-popup').open,true);
  assert.equal(calls.filter(c=>c.method==='noticeAccept').length,0);
  handle.dispose();assert.equal(root.childElementCount,0);
});

test('acknowledged users can fetch a missing Core in the popup without repeating consent',async t=>{
  const {root,button}=await mount(t,{ack:true,core:false});
  assert.match(root.querySelector('.l2d-status').textContent,/运行组件待获取/);
  assert.equal(root.querySelector('.l2d-license'),null);
  root.querySelector('.l2d-version-corner').click();
  assert.equal(button('同意许可并获取').hidden,false);
  assert.equal(button('我已了解').hidden,true);
});

test('first notice stays short, hides details on reopen and does not consent to SDK downloads', async t => {
  const {root,button,calls} = await mount(t, {core:false});
  const open = () => root.querySelector('.l2d-version-corner').click();
  open();
  const details = root.querySelector('details.l2d-notice-details');
  assert.equal(details.open,false);
  assert.equal(details.querySelector('summary').textContent,'使用与许可说明');
  assert.equal(root.querySelector('.l2d-license-core').hidden,true);
  details.querySelector('summary').click();
  assert.equal(details.open,true);
  assert.match(details.textContent,/5-r\.6/);
  button('我已了解').click();
  await tick();
  open();
  assert.equal(root.querySelector('details.l2d-notice-details').open,false);
  assert.equal(root.querySelector('.l2d-license-core').hidden,false);
  assert(!calls.some(item=>['coreImport','coreAccept','coreRestore'].includes(item.method)));
});

test('a failed fetch displays partial status and SDK import resumes the original pack exactly once', async t => {
  let consentAt = null;
  const {root,button,calls,dom} = await mount(t, {
    ack:true,core:false,
    invoke(method){
      if(method==='core')return {ok:false,coreOk:!!consentAt,frameworkOk:false,shadersOk:false,consentAt};
      if(method==='importPaths')return {token:'sdk-test',models:[{dir:'role',title:'角色',kind:'live2d'}],packs:[]};
      if(method==='coreAccept'){consentAt=1;throw Error('Framework 下载超时');}
      if(method==='coreImport')return {ok:true,consentAt:1};
      if(method==='importBuild')return {buildId:'role',log:[]};
    }
  });
  paste(dom,root.querySelector('.l2d-drop-zone'),'G:/models/role');
  await tick();
  button('一键打包').click();
  await tick();
  button('同意许可并获取').click();
  await tick();
  assert.match(root.querySelector('.l2d-runtime-components').textContent,/Core 已校验.*Framework 待准备.*着色器 待准备/);
  assert.match(root.querySelector('dialog .l2d-result-feedback').textContent,/下载超时/);
  const input=root.querySelector('dialog input[type=file]');
  assert.equal(button('导入 SDK ZIP').disabled,false);
  const pick = name => {
    Object.defineProperty(input,'files',{configurable:true,value:[{name,size:3,arrayBuffer:async()=>new Uint8Array([1,2,3]).buffer}]});
    input.dispatchEvent(new dom.window.Event('change'));
  };
  pick('not-sdk.txt');
  await tick();
  assert(!calls.some(item=>item.method==='coreImport'));
  pick('SDK.zip');
  await tick();
  assert.deepEqual(calls.find(item=>item.method==='coreImport').args,[true,'AQID']);
  assert.equal(root.querySelector('.l2d-notice-popup'),null);
  assert.equal(calls.filter(item=>item.method==='importBuild').length,1);
});

test('an existing SDK consent automatically restores missing runtime files before packing',async t=>{
  const {root,button,calls,dom}=await mount(t,{
    ack:true,core:false,coreConsentAt:1,
    invoke(method){
      if(method==='importPaths')return {token:'sdk-cache',models:[{dir:'role',title:'角色',kind:'live2d'}],packs:[]};
      if(method==='coreRestore')return {ok:true,consentAt:1};
      if(method==='importBuild')return {buildId:'role',log:[]};
    },
  });
  paste(dom, root.querySelector('.l2d-drop-zone'), 'G:/models/role');
  await tick();
  button('一键打包').click();
  await tick();
  assert.deepEqual(calls.filter(call=>['coreRestore','coreAccept','importBuild'].includes(call.method)).map(call=>call.method),
    ['coreRestore','importBuild']);
  assert.equal(root.querySelector('dialog.l2d-notice-popup'),null);
});

test('settings save only changed fields through the host configuration contract', async t => {
  const {root,button,configCalls} = await mount(t,{ack:true});
  button('设置').click(); await tick();
  const clean=root.querySelector('input[aria-label="清理"]');
  assert.equal(clean.closest('label').textContent,'清理');
  const auto=root.querySelector('input[aria-label="安装后删除打包产物"]');
  auto.click(); button('保存设置').click(); await tick();
  assert.deepEqual(configCalls,[{group:'figure',values:{'worlds.figure.autoDelete':true}}]);
  assert.equal(root.querySelector('.l2d-settings'),null);
});

test('failed settings writes keep the form editable for retry', async t => {
  const {root,button,toasts} = await mount(t,{ack:true,setConfig:async()=>{throw Error('write failed');}});
  button('设置').click(); await tick();
  root.querySelector('input[aria-label="安装后删除打包产物"]').click();
  button('保存设置').click(); await tick();
  assert.ok(root.querySelector('.l2d-settings'));
  assert.equal(button('保存设置').disabled,false);
  assert.ok(toasts.some(([s])=>s==='write failed'));
});

test('settings gear sliders preserve texture and analysis values and save only explicit choices', async t => {
  const {root,button,configCalls,dom}=await mount(t,{ack:true});
  button('设置').click();await tick();
  const mode=root.querySelector('[aria-label="适配方式"]');mode.value='2';mode.dispatchEvent(new dom.window.Event('change'));
  const gear=root.querySelector('input[type="range"][aria-label="分析方式"]');
  const texture=root.querySelector('input[type="range"][aria-label="贴图精度"]');
  assert.equal(texture.value,'4');assert.equal(texture.getAttribute('aria-valuetext'),'原精度');
  assert.equal(gear.value,'1');assert.equal(gear.getAttribute('aria-valuetext'),'自动');
  for(const [index,title]of ['512 px','1024 px','2048 px','4096 px','原精度'].entries()){
    texture.value=String(index);texture.dispatchEvent(new dom.window.Event('input'));
    assert.equal(texture.getAttribute('aria-valuetext'),title);
    assert.equal(texture.closest('.l2d-gear').classList.contains('is-max'),index===4);
  }
  texture.value='3';texture.dispatchEvent(new dom.window.Event('change'));
  gear.value='2';gear.dispatchEvent(new dom.window.Event('change'));
  assert.equal(gear.getAttribute('aria-valuetext'),'文本＋图片');
  assert.equal(gear.closest('.l2d-gear').classList.contains('is-max'),true);
  button('保存设置').click();await tick();
  assert.deepEqual(configCalls,[{group:'figure',values:{'worlds.figure.adaptationMode':'ai','worlds.figure.texture':'4096','worlds.figure.assistGear':'image'}}]);
});

test('AI-enabled imports are submitted for analysis rather than silently dropping native actions',async t=>{
  const {root,dom,button,calls}=await mount(t,{ack:true,automation:{enabled:true,plans:[]},invoke:method=>method==='importPaths'?{token:'ai-source',models:[{dir:'role',title:'角色'}],packs:[]}:undefined});
  paste(dom,root.querySelector('.l2d-drop-zone'),'G:/models/role');await tick();
  button('提交 AI 适配').click();await tick();
  assert.deepEqual(calls.find(c=>c.method==='assistAnalyze').args,['ai-source',['role'],[]]);
  assert(!calls.some(c=>c.method==='importBuild'));
});

test('quality presets show effective texture limits and Original restores the remembered custom value',async t=>{
 const {root,dom,button,configCalls}=await mount(t,{ack:true,quality:'balanced'});button('设置').click();await tick();
 const quality=root.querySelector('[aria-label="画质"]'),texture=root.querySelector('[aria-label="贴图精度"]');
 assert.equal(quality.getAttribute('aria-valuetext'),'标准');assert.equal(texture.value,'2');assert.equal(texture.disabled,true);
 quality.value='3';quality.dispatchEvent(new dom.window.Event('change',{bubbles:true}));assert.equal(texture.value,'4');assert.equal(texture.disabled,false);
 texture.value='0';texture.dispatchEvent(new dom.window.Event('change',{bubbles:true}));assert.equal(quality.getAttribute('aria-valuetext'),'自定义');
 quality.value='2';quality.dispatchEvent(new dom.window.Event('change',{bubbles:true}));assert.equal(texture.value,'3');assert.equal(texture.disabled,true);
 quality.value='3';quality.dispatchEvent(new dom.window.Event('change',{bubbles:true}));assert.equal(texture.value,'0');
 button('保存设置').click();await tick();assert.deepEqual(configCalls[0].values,{'worlds.figure.quality':'original','worlds.figure.texture':'512'});
});

test('adaptation depth is enabled only with AI and text plus images and retains its selected tier',async t=>{
 const {root,dom,button,configCalls}=await mount(t,{ack:true});button('设置').click();await tick();
 const depth=root.querySelector('[aria-label="适配深度"]'),gear=root.querySelector('[aria-label="分析方式"]');
 assert.equal(depth.value,'1');assert.equal(depth.disabled,true);
 const mode=root.querySelector('[aria-label="适配方式"]');mode.value='2';mode.dispatchEvent(new root.ownerDocument.defaultView.Event('change'));assert.equal(depth.disabled,true);
 gear.value='2';gear.dispatchEvent(new dom.window.Event('change',{bubbles:true}));assert.equal(depth.disabled,false);
 depth.value='2';depth.dispatchEvent(new dom.window.Event('change',{bubbles:true}));
 gear.value='0';gear.dispatchEvent(new dom.window.Event('change',{bubbles:true}));assert.equal(depth.disabled,true);
 assert.equal(depth.closest('.l2d-setting-row').classList.contains('inactive'),true);assert.equal(depth.value,'2');
 gear.value='2';gear.dispatchEvent(new dom.window.Event('change',{bubbles:true}));assert.equal(depth.disabled,false);assert.equal(depth.value,'2');
 button('保存设置').click();await tick();assert.equal(configCalls[0].values['worlds.figure.assistDepth'],'deep');
});

test('a pending AI proposal shows its mapping and approval acts only on that proposal',async t=>{
  const {root,button,calls}=await mount(t,{ack:true,automation:{enabled:true,plans:[{id:'pending',status:'pending',question:'方案确认',summary:[{source:'脸红',word:'shy',reason:'表情对应'}]}]}});
  assert.equal(root.querySelector('.l2d-operation .l2d-assist-dock'),null);
  button('进展与结果').click();
  assert.match(root.querySelector('dialog .l2d-assist-dock').textContent,/表现“害羞”时使用「脸红」/);
  button('同意安装').click();await tick();
  assert.deepEqual(calls.find(c=>c.method==='assistApprove').args,['pending']);
});

test('reading the notice preserves settings without a discard confirmation',async t=>{
 let confirms=0;
 const {root,button}=await mount(t,{ack:true,confirm:async()=>{confirms++;return false;}});button('设置').click();await tick();
 const gear=root.querySelector('[aria-label="分析方式"]');assert.equal(gear.disabled,true);
 const mode=root.querySelector('[aria-label="适配方式"]');mode.value='2';mode.dispatchEvent(new root.ownerDocument.defaultView.Event('change'));assert.equal(gear.disabled,false);
 const note=root.querySelector('.l2d-settings .l2d-notice-entry');note.click();await tick();
 const notice=root.querySelector('dialog.l2d-notice-popup');
 assert(notice.open);
 let hostEscapes=0;root.ownerDocument.addEventListener('keydown',()=>hostEscapes++);
 notice.dispatchEvent(new root.ownerDocument.defaultView.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
 assert.equal(hostEscapes,0);assert.equal(root.querySelector('dialog.l2d-notice-popup'),null);assert.equal(confirms,0);
 assert.equal(root.querySelectorAll('dialog.l2d-settings-popup[open]').length,1);assert(root.querySelector('.l2d-settings'));
 assert.equal(root.querySelector('[aria-label="适配方式"]').value,'2');
 assert.match(root.querySelector('[aria-label="模型搜索目录"]').placeholder,/最近使用/);
});

test('multiple proposals, active tasks, and approved retry states remain visible together',async t=>{
 const {root,button,calls}=await mount(t,{ack:true,automation:{enabled:true,plans:[
  {id:'one',model:'一',status:'pending',question:'确认一'},
  {id:'two',model:'二',status:'approved',error:'磁盘暂不可用'},
  {id:'three',model:'三',status:'executing'},
 ]}});
 button('进展与结果').click();
 assert.equal(root.querySelectorAll('.l2d-assist-plan').length,3);
 assert.match(root.querySelector('.l2d-assist-dock').textContent,/安装中/);
 assert.match(root.querySelector('.l2d-assist-dock').textContent,/磁盘暂不可用/);
 button('重试安装').click();await tick();
 assert.deepEqual(calls.find(c=>c.method==='assistApprove').args,['two']);
});

test('queued imports show the wait state and disable duplicate submission',async t=>{
 const {root,dom,button,calls}=await mount(t,{ack:true,automation:{enabled:true,plans:[],submissions:[{token:'queued',waiting:['角色']}]},invoke:method=>method==='importPaths'?{token:'queued',models:[{dir:'role',title:'角色'}],packs:[]}:undefined});
 paste(dom,root.querySelector('.l2d-drop-zone'),'G:/models/role');await tick();
 button('进展与结果').click();
 assert.match(root.querySelector('.l2d-assist-dock').textContent,/等待方案/);
 assert.equal(button('等待 Coo 分析').disabled,true);
 button('等待 Coo 分析').click();assert(!calls.some(c=>c.method==='assistAnalyze'));
});

test('install results offer a deliberate wear action and a link to planning settings', async t => {
  const {root, button, calls} = await mount(t, {ack:true, builds:[{id:'pack',nameZh:'角色',at:1,bytes:1}], invoke(method) {
    if (method === 'install') return {figureId:'role'};
  }});
  button('安装').click();
  await tick();
  const result = root.querySelector('dialog[open] .l2d-install-next');
  assert(result);
  assert.equal(result.querySelector('a[href$="/settings"]').textContent,'打开模型设置');
  assert(!calls.some(call => call.method === 'wearInstalled'));
  assert.equal(result.querySelector('a[href="#/dress"]').textContent,'前往装扮穿戴');
  assert.match(root.querySelector('.l2d-install-feedback').textContent,/穿戴后/);
});

test('completed proposals use collapsed history while pending proposals stay directly accessible',async t=>{
 const {root,button}=await mount(t,{ack:true,automation:{enabled:true,plans:[{id:'done',model:'完成',status:'done'},{id:'todo',model:'等待',status:'pending',question:'确认安装'},{id:'auto',model:'自动',status:'pending',automatic:true}]}});
 button('进展与结果').click();
 const history=root.querySelector('.l2d-assist-history');assert(history);assert.equal(history.open,false);
 assert.match(history.textContent,/完成 · 已安装/);
 assert.equal(root.querySelectorAll('.l2d-assist-dock > .l2d-assist-plan').length,2);
 assert.equal(root.querySelectorAll('.l2d-assist-dock > .l2d-assist-plan button.primary').length,1);
 assert.equal(root.querySelector('.l2d-assist-dock > .l2d-assist-plan button.primary').textContent,'同意安装');
});

test('an eligible stalled import can resubmit analysis from the current workbench',async t=>{
 const {root,dom,button,calls}=await mount(t,{ack:true,automation:{enabled:true,plans:[],submissions:[{token:'retry',models:[{id:'m',title:'角色'}],waiting:['角色'],canRetry:true}]},invoke:method=>method==='importPaths'?{token:'retry',models:[{dir:'role',title:'角色'}],packs:[]}:undefined});
 const paste=new dom.window.Event('paste',{bubbles:true,cancelable:true});
 Object.defineProperty(paste,'clipboardData',{value:{files:[],getData:()=> 'E:\\models\\role'}});
 root.querySelector('.l2d-drop-zone').dispatchEvent(paste);await tick();await tick();
 assert.equal(button('重新提交分析').disabled,false);button('重新提交分析').click();await tick();
 assert.equal(calls.filter(c=>c.method==='assistAnalyze').length,1);
 assert.deepEqual(calls.find(c=>c.method==='assistAnalyze').args,['retry',['role'],[]]);
});

test('search and sorting preserve the pack list while editing opens a modal outside the grid', async t => {
  const {root,dom,button,calls}=await mount(t,{ack:true,builds:[{id:'a',nameZh:'Alpha',at:1,bytes:1},{id:'b',nameZh:'Beta',at:2,bytes:1}]});
  assert.equal(root.querySelector('.l2d-card').dataset.id,'b');
  const search=root.querySelector('.l2d-search');search.value='Alpha'; search.dispatchEvent(new dom.window.Event('input'));
  assert.equal(root.querySelectorAll('.l2d-card').length,1);
  const card=root.querySelector('.l2d-card');
  button('编辑').click();await tick();
  assert.equal(calls.find(c=>c.method==='detail').args[0],'a');
  assert.ok(root.querySelector('dialog.l2d-modal[open][aria-modal="true"]'));
  assert.equal(root.querySelector('.l2d-workspace .l2d-modal'), null);
  assert.equal(root.querySelector('.l2d-workspace').classList.contains('editing'), false);
  assert.equal(root.querySelector('.l2d-card'),card);
  button('取消').click();search.value='';search.dispatchEvent(new dom.window.Event('input'));
  assert.equal(root.querySelectorAll('.l2d-card').length,2);
});

test('filter and ID search reuse cards, protect hidden packs and keep clear scoped to the confirmed list', async t => {
  const builds = [{id:'a',packId:'unique-alias',kind:'live2d',nameZh:'蓝',at:2,bytes:10},
    {id:'b',kind:'bongocat',nameZh:'红',at:1,bytes:20}];
  const {root,dom,button,calls}=await mount(t,{builds,ack:true});
  const filter=root.querySelector('.l2d-type-filter'), search=root.querySelector('.l2d-search');
  const card=root.querySelector('.l2d-card[data-id="a"]');
  const clear=button('清空旧打包');
  filter.value='bongocat'; filter.dispatchEvent(new dom.window.Event('change'));
  assert.equal(root.querySelector('.l2d-count').textContent,'1 / 2');
  assert.equal(root.querySelector('.l2d-card').dataset.id,'b');
  assert.equal(clear.disabled,true);
  search.value='alias'; search.dispatchEvent(new dom.window.Event('input'));
  button('清除筛选').click();
  assert.equal(root.querySelector('.l2d-card'),card);
  search.value='UNIQUE-ALIAS'; search.dispatchEvent(new dom.window.Event('input'));
  assert.equal(root.querySelector('.l2d-card'),card);
  assert.equal(root.querySelectorAll('.l2d-card').length,1);
  assert.equal(clear.disabled,true);
  search.value=''; search.dispatchEvent(new dom.window.Event('input'));
  assert.equal(clear.disabled,false);
  clear.click(); await tick();
  assert.deepEqual(calls.find(c=>c.method==='clearAll').args,[['a','b']]);
  assert.equal(calls.filter(c=>c.method==='installedRuntimeStatus').length,1);
});

test('runtime scan failure can be retried and only the displayed IDs are sent for update',async t=>{
  let scans=0;
  const {button,root,calls,dom}=await mount(t,{ack:true,invoke(method){
    if(method==='installedRuntimeStatus'){
      if(!scans++)throw Error('读取失败');
      return {outdated:[{id:'old',nameZh:'旧形象'}],currentVersion:'4.4.5'};
    }
    if(method==='refreshInstalledRuntimes')return {updated:['old'],outdated:[]};
  }});
  const banner=root.querySelector('.l2d-runtime-banner');
  assert.match(banner.textContent,/读取失败/);
  button('重新检查').click();await tick();
  assert.match(banner.textContent,/旧形象/);
  const action=button('一键更新运行时');
  action.click();action.click();await tick();
  assert.deepEqual(calls.filter(c=>c.method==='refreshInstalledRuntimes').map(c=>c.args),[[['old']]]);
  assert.equal(banner.hidden,true);
  assert.equal(scans,2);
});

test('pack cards explain adaptation without reusing the previous source report', async (t) => {
  const adaptation = { corrected: ['angleX'], limited: ['cheek', 'browAngle'], warnings: [] };
  const { root, toasts, dom } = await mount(t, {
    ack: true, builds: [{ id: 'a', bytes: 1, at: 1, adaptation }],
    invoke: m => m === 'state' ? { notice: { acknowledged: true }, version: 'test', scan: { adaptation } } : undefined,
  });
  const card=root.querySelector('.l2d-card');
  assert.equal(card.querySelector('details'),null);
  card.querySelector('.l2d-adaptation-link').click();
  const details=root.querySelector('dialog[open] .l2d-adaptation');
  assert.match(details.textContent,/左右转头/);
  assert.match(details.textContent,/独立控制受限.*脸红/);
  assert.match(details.textContent,/无需手动配置参数/);
  root.querySelector('dialog .l2d-modal-close').click();assert.equal(root.querySelector('.l2d-card'),card);
  assert.equal(toasts.length, 0);
  assert.equal(root.querySelector('.l2d-path'), null);
});

test('failed consent save leaves warning visible and permits retry', async (t) => {
  let fail = true;
  const { root, button } = await mount(t, { invoke: (m) => { if (m === 'noticeAccept' && fail) throw new Error('disk full'); } });
  root.querySelector('.l2d-version-corner').click();
  button('我已了解').click(); await tick();
  assert.equal(root.querySelector('.l2d-version-corner').textContent, 'v1.4.2');
  assert.ok(root.querySelector('.l2d-version-corner').classList.contains('unack'));
  assert.equal(root.querySelector('.l2d-version-corner').closest('.l2d-notice-dock'), null);
  assert.equal(button('我已了解').disabled, false);
  assert.match(root.querySelector('dialog .l2d-result-feedback').textContent,/disk full/);
  fail = false; button('我已了解').click(); await tick();
  assert.equal(root.querySelector('.l2d-version-corner').textContent, 'v1.4.2');
});

test('packing requires a source; installation of an existing card does not require a model path', async (t) => {
  const builds = [{ id: 'sample-1', packId: 'sample', nameZh: '名字', at: 1, bytes: 5 }];
  const { button, calls } = await mount(t, { builds });
  button('一键打包').click(); button('导入文件夹').click(); await tick();
  assert.equal(calls.some((c) => c.method === 'build'), false);
  assert.equal(document.querySelector('.l2d-modal'), null);
  button('安装').click();await tick();
  assert(document.querySelector('dialog.l2d-notice-popup').open);
  assert(!calls.some(c=>c.method==='install'));
  button('我已了解').click();await tick();
  assert.deepEqual(calls.filter(c=>c.method==='install').map(c=>c.args),[['','sample-1']]);
});

test('edit validates name, locks close while saving, clears about, and disposes overlays', async (t) => {
  let finish;
  const { button, handle, root, calls, dom } = await mount(t, {
    ack: true, builds: [{ id: 'a-1', at: 1, bytes: 5 }],
    invoke: (m) => m === 'edit' ? new Promise((r) => { finish = r; }) : undefined,
  });
  button('编辑').click(); await tick();
  const modal = document.querySelector('[role="dialog"]'); assert.ok(modal);
  const name = modal.querySelector('input'); name.value = '';
  button('保存').click(); await tick(); assert.equal(finish, undefined);
  name.value = '新名字'; modal.querySelector('textarea').value = '';
  button('保存').click(); await tick();
  button('取消').click(); assert.ok(document.querySelector('.l2d-modal'));
  modal.dispatchEvent(new dom.window.Event('cancel', {cancelable:true})); assert.equal(modal.open, true);
  button('×').click(); assert.equal(modal.open, true);
  assert.equal(button('导入文件夹').disabled, true);
  finish({}); await tick();
  assert.equal(document.querySelector('.l2d-modal'), null);
  assert.equal(calls.find((c) => c.method === 'edit').args[1].aboutZh, '');
  button('编辑').click(); await tick(); assert.ok(document.querySelector('dialog[open][aria-modal="true"]'));
  document.querySelector('.l2d-modal').dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(document.querySelector('.l2d-modal'), null);
  button('编辑').click(); await tick(); handle.dispose();
  assert.equal(document.querySelector('.l2d-modal'), null);
  assert.equal(root.hasAttribute('aria-busy'), false);
});

test('editor close buttons and native cancellation discard without writing and restore focus', async t => {
  const {root,button,calls,dom}=await mount(t,{ack:true,builds:[{id:'a',nameZh:'Alpha',at:1,bytes:1}]});
  for(const action of ['cancel','close','native']){
    button('编辑').click();await tick();
    const modal=root.querySelector('dialog');modal.querySelector('input').value='Unsaved';
    if(action==='native')modal.dispatchEvent(new dom.window.Event('cancel',{cancelable:true}));
    else button(action==='cancel'?'取消':'×').click();
    assert.equal(root.querySelector('dialog'),null);
    assert.equal(dom.window.document.activeElement,button('编辑'));
  }
  assert.equal(calls.some(c=>c.method==='edit'),false);
});

test('framing transitions use host frame deltas and release interrupted previews', async t => {
  let step;
  let cancelled = 0;
  const {button} = await mount(t, {
    ack:true, builds:[{id:'a',nameZh:'Alpha',at:1,bytes:1}],
    frame(fn) {
      step = fn;
      return {dispose() { cancelled++; }};
    },
    invoke:method => method==='detail'
      ? {nameZh:'Alpha',tunable:true,crop:{mode:'full',transition:.24}}
      : method==='cropPreview' ? {image:null} : undefined,
  });
  button('编辑').click();
  await tick();
  button('取景').click();
  await tick();
  button('预览过渡').click();
  assert.equal(step(0), undefined);
  assert.equal(step(120), undefined);
  assert.equal(step(120), false);
  button('预览过渡').click();
  const before = cancelled;
  button('资料').click();
  assert.equal(cancelled, before + 1);
});

test('framing edits share the bounded model dialog and save with the existing card', async t => {
  const {root,button,calls,dom}=await mount(t,{
    ack:true, builds:[{id:'a',nameZh:'Alpha',at:1,bytes:1}],
    invoke:method=>method==='detail' ? {
      nameZh:'Alpha',tunable:true,crop:{mode:'full',edge:'flat',line:.6,feather:.05,transition:.24},
      gaze:{enabled:true,speed:1},
    } : method==='cropPreview' ? {image:null} : undefined,
  });
  const card=root.querySelector('.l2d-card');
  button('编辑').click();
  await tick();
  const dialog=root.querySelector('dialog.l2d-profile-modal[open]');
  assert(dialog);
  assert.deepEqual([...dialog.querySelectorAll('[role="tab"]')].map(tab=>tab.textContent),
    ['资料','动作与交互','立绘','取景']);
  assert.equal(calls.some(c=>c.method==='cropPreview'),false);
  const name=dialog.querySelector('#l2d-edit-name');
  name.value='保留草稿';
  button('取景').click();
  await tick();
  assert.equal(root.querySelectorAll('dialog[open]').length,1);
  assert.equal(root.querySelector('.l2d-card'),card);
  assert.equal(button('圆口').disabled,true);
  const curve=dialog.querySelector('#l2d-crop-curve');
  assert.equal(curve.disabled,true);
  button('上半身').click();
  assert.equal(curve.disabled,true);
  button('圆口').click();
  assert.equal(curve.disabled,false);
  assert.equal(curve.getAttribute('aria-valuetext'),'100%');
  curve.value='.5';
  curve.dispatchEvent(new dom.window.Event('input',{bubbles:true}));
  assert.equal(curve.getAttribute('aria-valuetext'),'50%');
  const line=dialog.querySelector('#l2d-crop-line');
  line.value='.58';
  line.dispatchEvent(new dom.window.Event('input',{bubbles:true}));
  assert.equal(line.getAttribute('aria-valuetext'),'58%');
  const navigate = key => dialog.querySelector('[role="tab"][aria-selected="true"]')
    .dispatchEvent(new dom.window.KeyboardEvent('keydown', {key, bubbles:true}));
  navigate('ArrowRight');
  assert.equal(button('资料').getAttribute('aria-selected'),'true');
  navigate('ArrowRight');
  assert.equal(button('动作与交互').getAttribute('aria-selected'),'true');
  navigate('ArrowRight');
  assert.equal(button('立绘').getAttribute('aria-selected'),'true');
  assert.equal(name.value,'保留草稿');
  button('取景').click();
  await tick();
  assert.deepEqual(calls.filter(c=>c.method==='cropPreview').map(c=>c.args),[['a']]);
  assert.equal(calls.some(c=>c.method==='edit'),false);
  button('保存').click();
  await tick();
  assert.deepEqual(calls.find(c=>c.method==='edit').args,['a',{
    nameZh:'保留草稿',crop:{mode:'upper',edge:'round',line:.58,curve:.5,feather:.05,transition:.24},
  }]);
});

test('the model editor shows and saves the idle breathing switch next to body gain', async t => {
  let idleBreath = true, breathingScale = true;
  const {root,button,calls}=await mount(t,{
    ack:true, builds:[{id:'a',nameZh:'Alpha',at:1,bytes:1}],
    invoke:(method,args)=>{
      if(method==='detail') return {nameZh:'Alpha',tunable:true,idleBreath,breathingScale};
      if(method==='edit') {
        idleBreath=args[1].idleBreath ?? idleBreath;
        breathingScale=args[1].breathingScale ?? breathingScale;
      }
    },
  });
  for (const next of [false,true]) {
    button('编辑').click();
    await tick();
    const input=root.querySelector('#l2d-edit-idle-breath');
    assert.equal(input.checked,!next);
    assert(input.closest('.l2d-profile-switches'));
    assert(root.querySelector('.l2d-profile-motion input[aria-label="身体幅度"]'));
    input.click();
    button('保存').click();
    await tick();
  }
  assert.deepEqual(calls.filter(call=>call.method==='edit').map(call=>call.args),
    [['a',{idleBreath:false}],['a',{idleBreath:true}]]);
  button('编辑').click();
  await tick();
  const scale=[...root.querySelectorAll('label')].find(label=>label.textContent==='立绘呼吸缩放').querySelector('input');
  scale.click();
  button('保存').click();
  await tick();
  assert.deepEqual(calls.findLast(call=>call.method==='edit').args,['a',{breathingScale:false}]);
  assert.equal(idleBreath,true);
});

test('the model gaze tab saves only changed settings and remembers speed while disabled', async t => {
  let gaze = {enabled:true,speed:1};
  const {root,button,calls,dom}=await mount(t,{
    ack:true, builds:[{id:'a',nameZh:'Alpha',at:1,bytes:1}],
    invoke(method, args) {
      if (method==='detail') return {nameZh:'Alpha',tunable:true,gaze};
      if (method==='edit') gaze = args[1].gaze;
    },
  });
  const open = async () => {
    button('编辑').click();
    await tick();
    button('立绘').click();
    const pane = root.querySelector('[role="tabpanel"]:not([hidden])');
    return [pane.querySelector('[role="switch"]'),pane.querySelector('input[type="range"]')];
  };
  let [follow,speed]=await open();
  assert.equal(follow.checked,true);
  assert.equal(speed.disabled,false);
  assert.equal(speed.value,'1');
  speed.value='1.35';
  speed.dispatchEvent(new dom.window.Event('input',{bubbles:true}));
  assert.equal(speed.getAttribute('aria-valuetext'),'1.35×');
  follow.click();
  assert.equal(speed.disabled,true);
  assert.equal(speed.value,'1.35');
  button('保存').click();
  await tick();
  assert.deepEqual(calls.filter(c=>c.method==='edit').map(c=>c.args),[['a',{gaze:{enabled:false,speed:1.35}}]]);
  [follow,speed]=await open();
  assert.equal(follow.checked,false);
  assert.equal(speed.disabled,true);
  assert.equal(speed.value,'1.35');
  follow.click();
  assert.equal(speed.disabled,false);
  assert.equal(speed.value,'1.35');
  button('取消').click();
  assert.equal(calls.filter(c=>c.method==='edit').length,1);
  assert.equal(root.querySelectorAll('.l2d-card').length,1);
});

test('retrying a card edit keeps unavailable controls disabled and returns focus to the refreshed card', async t => {
  let savedName = '之前的名字';
  let fail = true;
  const record = () => ({id:'draft', nameZh:savedName, at:1, bytes:1});
  const {root, button} = await mount(t, {ack:true, invoke(method, args) {
    if (method === 'list') return {builds:[record()]};
    if (method === 'detail') return {nameZh:savedName, crop:{mode:'full'}, gaze:{enabled:false}};
    if (method === 'edit') {
      if (fail) throw Error('try again');
      savedName = args[1].nameZh;
      return {};
    }
  }});
  const trigger = button('编辑');
  trigger.focus(); trigger.click();
  await tick();
  const dialog = root.querySelector('dialog[open]');
  dialog.querySelector('#l2d-edit-name').value = '新名字';
  button('保存').click();
  await tick();
  assert.match(dialog.querySelector('.l2d-edit-feedback').textContent, /try again/);
  assert.equal(document.activeElement, button('保存'));
  button('取景').click();
  assert.equal(button('圆口').disabled, true);
  assert.equal(dialog.querySelector('#l2d-crop-line').disabled, true);
  button('立绘').click();
  assert.equal(dialog.querySelector('#l2d-edit-gaze-speed').disabled, true);
  fail = false;
  button('保存').click();
  await tick();
  assert.equal(dialog.isConnected, false);
  assert.equal(trigger.isConnected, false);
  assert.equal(document.activeElement, button('编辑'));
  assert.equal(button('新名字').closest('.l2d-model-card').dataset.id, 'draft');
});

test('folder and ZIP selection are owned by the Coo browser window without the backend path picker', async (t) => {
  const { root, button } = await mount(t, {
    ack: true,
    pickPath: async () => { throw new Error('must not use the backend picker'); },
  });
  assert.deepEqual([...root.querySelectorAll('.l2d-source-pickers button')].map(b => b.textContent), ['导入文件夹', '导入 ZIP']);
  assert.equal(root.querySelector('.l2d-operation .l2d-import-controls button').textContent, '一键打包');
  assert.equal(root.querySelector('.l2d-path'), null);
  assert.equal(button('扫描'), undefined);
  assert.equal(button('一键打包').disabled, true);
  const folder = root.querySelector('input[webkitdirectory]');
  const zip = root.querySelector('input[accept=".zip,application/zip"]');
  assert.equal(folder.webkitdirectory, true);
  const opened = [];
  folder.addEventListener('click', event => { event.preventDefault(); opened.push('folder'); });
  zip.addEventListener('click', event => { event.preventDefault(); opened.push('zip'); });
  button('导入文件夹').click();
  button('导入 ZIP').click();
  assert.deepEqual(opened, ['folder', 'zip']);
});

test('choosing a folder retains relative paths and imports the model with its sibling resources', async (t) => {
  const { root, calls, dom, button } = await mount(t, {
    ack: true,
    invoke: method => method === 'importBegin' ? { token: 'folder' } : method === 'importFinish' ? { token: 'folder', models: [{ dir: 'role', title: '角色' }], packs: [] } : undefined,
  });
  const input = root.querySelector('input[webkitdirectory]');
  const files = ['role/role.model3.json', 'role/role.moc3', 'role/textures/texture.png'].map(path => ({
    name: path.split('/').at(-1), webkitRelativePath: path, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
  }));
  Object.defineProperty(input, 'files', { value: files });
  input.dispatchEvent(new dom.window.Event('change')); await tick();
  assert.deepEqual(calls.find(call => call.method === 'importAppend').args[1].map(file => file.path), files.map(file => file.webkitRelativePath));
  assert.deepEqual(calls.find(call => call.method === 'importFinish').args, ['folder', true]);
  assert.equal(button('一键打包').disabled, false);
  assert.equal(calls.some(call => call.method === 'importBuild'), false);
});

function paste(dom, zone, text = '', files = []) {
  const event = new dom.window.Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', { value: { getData: type => type === 'text/plain' ? text : '', files } });
  zone.dispatchEvent(event);
}

test('pasting native copied folders is local and never starts packing or installation', async (t) => {
  const { root, calls, dom } = await mount(t, {
    ack: true,
    invoke: method => method === 'clipboard' ? { paths: ['G:/models/role'] } : method === 'importPaths' ? { token: 'paste', models: [{ dir: 'role', title: '角色' }], packs: [] } : undefined,
  });
  const zone = root.querySelector('.l2d-drop-zone'); zone.click();
  assert.equal(document.activeElement, zone);
  paste(dom, zone); await tick();
  assert.deepEqual(calls.find(c => c.method === 'importPaths').args, [['G:/models/role']]);
  assert.equal(calls.some(c => ['build', 'importBuild', 'install', 'importInstall'].includes(c.method)), false);
});

test('one-click packing retries only failed models and keeps completed packs', async (t) => {
  let attempts = 0;
  const { root, button, calls, dom } = await mount(t, {
    ack: true,
    invoke: (method, args) => {
      if (method === 'importPaths') return { token: 'batch', models: [{ dir: 'one', title: '一' }, { dir: 'two', title: '二' }], packs: [] };
      if (method === 'importBuild' && args[1] === 'two' && attempts++ === 0) throw new Error('try again');
      if (method === 'importBuild') return { buildId: args[1], log: [] };
    },
  });
  paste(dom, root.querySelector('.l2d-drop-zone'), '"G:/models"'); await tick();
  button('一键打包').click(); await tick();
  assert.match(root.querySelector('.l2d-source-hint').textContent, /1 项失败/);
  button('一键打包').click(); await tick();
  assert.deepEqual(calls.filter(c => c.method === 'importBuild').map(c => c.args[1]), ['one', 'two', 'two']);
  assert.equal(calls.some(c => c.method === 'install'), false);
  assert.equal(button('一键打包').disabled, true);
});

test('failed imports keep the error visible and cannot package a stale selection', async (t) => {
  const { root, button, dom } = await mount(t, { ack: true, invoke: method => { if (method === 'importPaths') throw new Error('目录不存在'); } });
  paste(dom, root.querySelector('.l2d-drop-zone'), 'G:/missing'); await tick();
  assert.match(root.querySelector('.l2d-source-hint').textContent, /目录不存在/);
  assert.equal(button('一键打包').disabled, true);
});

test('refreshing analysis state keeps the current import error visible', async t => {
  let poll;
  const automation = {enabled:true, plans:[]};
  const {root, button, dom} = await mount(t, {
    ack:true, automation,
    interval(fn, ms) { if (ms === 1500) poll = fn; return {dispose() {}}; },
    invoke(method) {
      if (method === 'importPaths') throw Error('目录不存在');
      if (method === 'assistState') return automation;
    },
  });
  paste(dom, root.querySelector('.l2d-drop-zone'), 'G:/missing');
  await tick();
  await poll();
  assert.match(root.querySelector('.l2d-source-hint').textContent, /目录不存在/);
  assert.equal(button('提交 AI 适配').disabled, true);
});

test('a late desktop import cannot replace a newer pasted source', async t => {
  let desktop, pasted;
  const {root, dom, calls} = await mount(t, {
    ack:true,
    invoke(method) {
      if (method === 'takeDesktopImport') return new Promise(resolve => { desktop = resolve; });
      if (method === 'importPaths') return new Promise(resolve => { pasted = resolve; });
    },
  });
  const zone = root.querySelector('.l2d-drop-zone');
  paste(dom, zone, 'G:/new-model');
  desktop({token:'old-desktop', models:[{dir:'old', title:'之前的形象'}], packs:[]});
  await tick();
  assert.match(zone.querySelector('.l2d-source-title').textContent, /识别模型/);
  assert.deepEqual(calls.filter(call => call.method === 'importCancel').map(call => call.args), [['old-desktop']]);
  pasted({token:'new-paste', models:[{dir:'new', title:'刚选择的形象'}], packs:[]});
  await tick();
  assert.equal(zone.querySelector('.l2d-source-title').textContent, '刚选择的形象');
});

test('opening a card editor shows one local loading state and restores the button on failure', async t => {
  const models = [{id:'first',bytes:1,at:1,manualAvailable:true},{id:'second',bytes:1,at:2,manualAvailable:true}];
  const first = Promise.withResolvers();
  const timers = new Map();
  let attempts = 0;
  const {root,toasts,dom} = await mount(t, {
    ack:true,builds:models,
    timeout(fn,ms) {
      timers.set(ms,fn);
      return {dispose(){timers.delete(ms);}};
    },
    invoke(method,args) {
      if (method === 'manualBrowserStatus') return {status:args.length ? 'open' : 'closed'};
      if (method === 'manualBrowserOpen') return ++attempts === 1 ? first.promise : {token:'editor',buildId:'first'};
    },
  });
  const action = id => root.querySelector(`.l2d-card-binding[data-build-id="${id}"]`);
  action('first').focus();
  action('first').click();
  await tick();
  assert.equal(action('first').getAttribute('aria-busy'),'true');
  assert.equal(action('first').getAttribute('aria-label'),'正在打开动作编辑器');
  assert.equal(dom.window.document.activeElement,action('first'));
  assert.equal(action('second').hasAttribute('aria-busy'),false);
  assert.equal(action('second').getAttribute('aria-disabled'),'true');
  action('first').click();
  action('second').click();
  assert.equal(attempts,1);
  root.querySelector('.l2d-sort').dispatchEvent(new dom.window.Event('change'));
  assert.equal(action('first').getAttribute('aria-busy'),'true');
  timers.get(3000)();
  assert.deepEqual(toasts.at(-1),['正在准备模型并打开浏览器…']);

  first.reject(Error('模型文件暂时不可读'));
  await tick();
  assert.deepEqual(toasts.at(-1),['模型文件暂时不可读','bad']);
  assert.equal(action('first').textContent,'动作');
  assert.equal(action('first').hasAttribute('aria-busy'),false);
  assert.equal(action('second').hasAttribute('aria-disabled'),false);
  assert.equal(timers.has(3000),false);

  action('first').click();
  await tick();
  assert.equal(attempts,2);
  assert.equal(action('first').textContent,'编辑中');
  assert.deepEqual(toasts.at(-1),['已打开浏览器编辑器','ok']);
  assert.equal(timers.has(3000),false);
});

test('a browser binding save only completes the source that opened the editor', async t => {
  let source = 0;
  let poll;
  const {root, dom, button, calls} = await mount(t, {
    ack:true,
    timeout(fn, ms) {
      if (ms === 1400) poll = fn;
      return {dispose(){}};
    },
    automation:{enabled:false, adaptationMode:'manual', plans:[]},
    invoke(method, args) {
      if (method === 'importPaths') return {token:`import-${++source}`, models:[{dir:'source-0', title:`形象 ${source}`}], packs:[]};
      if (method === 'manualBrowserStatus') return args.length ? {status:'saved', buildId:'old-build'} : {status:'closed'};
      if (method === 'manualBrowserOpen') return {token:'editor'};
    },
  });
  const zone = root.querySelector('.l2d-drop-zone');
  paste(dom, zone, 'G:/first');
  await tick();
  button('预览并绑定').click();
  await tick();
  assert.deepEqual(calls.find(call => call.method === 'manualBrowserOpen').args[1], ['import-1','source-0']);
  paste(dom, zone, 'G:/second');
  await tick();
  await poll();
  assert.equal(zone.querySelector('.l2d-source-title').textContent, '形象 2');
  assert.equal(button('预览并绑定').disabled, false);
});

test('dropping a ZIP recognizes it without opening an import dialog', async (t) => {
  const { root, calls, dom, button } = await mount(t, {
    ack: true,
    invoke: method => method === 'importStage' ? { token: 'zip', models: [{ dir: 'role', title: '角色' }], packs: [] } : undefined,
  });
  const event = new dom.window.Event('drop', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'dataTransfer', { value: { getData: () => '', items: [], files: [{ name: 'role.zip', arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer }] } });
  root.querySelector('.l2d-drop-zone').dispatchEvent(event); await tick();
  assert.deepEqual(calls.find(c => c.method === 'importStage').args, ['AQID', 'zip']);
  assert.equal(root.querySelector('[role="dialog"]'), null);
  assert.equal(button('一键打包').disabled, false);
});

test('non-Live2D pack metadata can be saved without sending unsupported performance settings', async t => {
  const {root,button,calls} = await mount(t,{ack:true,builds:[{id:'frames',at:1,bytes:5}],invoke:method=>method==='detail'?{nameZh:'图像形象',tunable:false}:undefined});
  button('编辑').click();await tick();
  const modal=root.querySelector('[role="dialog"]');assert(modal);
  assert.equal(modal.querySelector('input[type="range"]'),null);
  assert.equal(modal.querySelector('[role="tablist"]'),null);
  modal.querySelector('input').value='新名字';
  button('保存').click();await tick();
  const patch=calls.find(call=>call.method==='edit').args[1];
  assert.equal('bodyGain' in patch,false);assert.equal('style' in patch,false);
});

test('a successful installation is not reported as failed when the result list cannot refresh',async t=>{
  let lists=0;
  const {button,toasts}=await mount(t,{ack:true,builds:[{id:'draft',at:1,bytes:5}],invoke:method=>{
    if(method==='install')return {log:[]};
    if(method==='list'&&lists++>0)throw Error('temporary read failure');
  }});
  button('安装').click();await tick();
  assert(toasts.some(([message,tone])=>message==='安装 ✓'&&tone==='ok'));
  assert(!toasts.some(([message])=>message==='安装 ✗'));
});

test('a reopened panel reflects a running backend action until it actually finishes',async t=>{
  let busy=true,poll,cleared=false;
  const {root,button}=await mount(t,{ack:true,interval:fn=>{poll=fn;return{dispose(){cleared=true;}};},invoke:method=>method==='state'?{notice:{acknowledged:true},version:'1.4.5',busy,steps:{build:{phase:busy?'loading':'done'}}}:undefined});
  assert.equal(button('导入文件夹').disabled,true);assert.equal(root.getAttribute('aria-busy'),'true');
  busy=false;await poll();
  assert.equal(button('导入文件夹').disabled,false);assert.equal(root.getAttribute('aria-busy'),'false');assert.equal(cleared,true);
});

test('workbench reloads its cards and host tabs after the extension restarts',async t=>{
  let listAttempts=0,retry,refreshed=0;
  const {root,button}=await mount(t,{
    ack:true,builds:[{id:'old',nameZh:'原来的卡片'}],
    timeout:fn=>{retry=fn;return{dispose(){}};},
    refresh:async()=>{refreshed++;},
    invoke:method=>{
      if(method==='list'&&listAttempts++===0)throw Error('Error: 扩展正在停止');
    },
  });
  assert.equal(root.querySelector('.l2d-count').textContent,'—');
  assert.match(root.querySelector('.l2d-status').textContent,/等待扩展恢复/);
  assert.equal(button('导入文件夹').disabled,true);
  retry();await tick();
  assert.equal(root.querySelector('.l2d-count').textContent,'1');
  assert.match(root.querySelector('.l2d-card').textContent,/原来的卡片/);
  assert.equal(button('导入文件夹').disabled,false);
  assert.equal(refreshed,1);
});

test('leaving the workbench cancels its pending startup retry',async t=>{
  let retry,cleared=false;
  const {calls,handle}=await mount(t,{
    timeout:fn=>{retry=fn;return{dispose(){cleared=true;}};},
    invoke:method=>{if(method==='state')throw Object.assign(Error('Service Unavailable'),{status:503});},
  });
  const before=calls.length;
  handle.dispose();
  assert.equal(cleared,true);
  retry();await tick();
  assert.equal(calls.length,before);
});

test('large individual textures are split into bounded requests while preserving relative paths',async t=>{
  const {root,calls,dom}=await mount(t,{ack:true,invoke:method=>method==='importBegin'?{token:'chunks'}:method==='importFinish'?{token:'chunks',models:[{dir:'role',title:'角色'}],packs:[]}:undefined});
  const length=5*1048576;
  const files=[{name:'role.model3.json',webkitRelativePath:'role/role.model3.json',size:2,arrayBuffer:async()=>new TextEncoder().encode('{}').buffer},{name:'texture.png',webkitRelativePath:'role/textures/texture.png',size:length,slice:(start,end)=>({arrayBuffer:async()=>new Uint8Array(Math.min(end,length)-start).buffer})}];
  const input=root.querySelector('input[webkitdirectory]');Object.defineProperty(input,'files',{value:files});
  input.dispatchEvent(new dom.window.Event('change'));
  for(let i=0;i<70&&!calls.some(call=>call.method==='importFinish');i++)await tick();
  const chunks=calls.filter(call=>call.method==='importAppendChunk').map(call=>call.args[1]);
  assert.deepEqual(chunks.map(chunk=>chunk.offset),[0,2*1048576,4*1048576]);
  assert(chunks.every(chunk=>chunk.path==='role/textures/texture.png'&&chunk.b64.length<=3*1048576));
  assert(calls.some(call=>call.method==='importFinish'));
});

test('leaving during folder reads stops subsequent transfer and cancels only that import token',async t=>{
  let finish;
  const {root,calls,dom,handle}=await mount(t,{ack:true,invoke:method=>method==='importBegin'?{token:'owned'}:undefined});
  const file={name:'role.model3.json',webkitRelativePath:'role/role.model3.json',arrayBuffer:()=>new Promise(resolve=>{finish=resolve;})};
  const input=root.querySelector('input[webkitdirectory]');Object.defineProperty(input,'files',{value:[file]});
  input.dispatchEvent(new dom.window.Event('change'));await tick();handle.dispose();finish(new Uint8Array([1]).buffer);await tick();
  assert(!calls.some(call=>call.method==='importAppend'||call.method==='importFinish'));
  assert(calls.some(call=>call.method==='importCancel'&&call.args[0]==='owned'));
});

test('folder upload registers its token before the host aborts the panel on unmount', async t => {
  const controller = new AbortController();
  const sentOnAbort = [];
  let finishRead;
  const {root, dom, handle, calls} = await mount(t, {
    ack:true, signal:controller.signal,
    notifyOnUnmount(method, args) {
      controller.signal.addEventListener('abort', () => sentOnAbort.push({method, args}), {once:true});
    },
    invoke(method) { if (method === 'importBegin') return {token:'upload'}; },
  });
  const files = [{name:'model.model3.json', webkitRelativePath:'model/model.model3.json',
    arrayBuffer:() => new Promise(resolve => { finishRead = resolve; })}];
  const input = root.querySelector('input[webkitdirectory]');
  Object.defineProperty(input, 'files', {value:files});
  input.dispatchEvent(new dom.window.Event('change'));
  await tick();
  controller.abort();
  handle.dispose();
  finishRead(new Uint8Array([1]).buffer);
  await tick();
  assert.deepEqual(sentOnAbort, [{method:'importCancel', args:['upload']}]);
  assert.equal(calls.some(call => ['importCancel','importAppend','importFinish'].includes(call.method)), false);
});

test('manual mode disables AI options while retaining depth and analysis selections',async t=>{
 const {root,dom,button,configCalls}=await mount(t,{ack:true});button('设置').click();await tick();
 const mode=root.querySelector('[aria-label="适配方式"]'),gear=root.querySelector('[aria-label="分析方式"]'),depth=root.querySelector('[aria-label="适配深度"]'),automatic=root.querySelector('[aria-label="自动安装"]');
 const change=(input,value)=>{input.value=value;input.dispatchEvent(new dom.window.Event('change',{bubbles:true}));};
 change(mode,'2');change(gear,'2');change(depth,'2');assert.equal(depth.disabled,false);
 change(mode,'1');assert.equal(gear.disabled,true);assert.equal(depth.disabled,true);assert.equal(automatic.disabled,true);assert.equal(depth.value,'2');
 change(mode,'0');change(mode,'2');assert.equal(gear.value,'2');assert.equal(depth.value,'2');assert.equal(depth.disabled,false);
 change(mode,'1');button('保存设置').click();await tick();assert.equal(configCalls[0].values['worlds.figure.adaptationMode'],'manual');assert(!('worlds.figure.assistMotions' in configCalls[0].values));
});

test('workbench keeps the import and installation actions in their own panes', async t => {
  const {root,dom,button} = await mount(t, {
    ack:true,
    invoke(method) {
      if (method === 'importPaths') return {token:'guided',models:[{dir:'figure',title:'形象'}],packs:[]};
      if (method === 'importBuild') return {buildId:'figure',log:[]};
      if (method === 'install') return {figureId:'figure',log:[]};
    },
  });
  const install = root.querySelector('.l2d-install-pane');
  const guide = install.querySelector('.l2d-workflow-next');
  assert.equal(install.querySelector('.l2d-source-title').textContent, '安装形象');
  assert.equal(install.querySelector('.l2d-import-controls button:nth-child(2)').disabled, true);
  assert.match(guide.textContent,/可打包或安装/);
  assert.equal(root.querySelector('.l2d-drop-zone .l2d-source-pickers button').textContent, '导入文件夹');
  paste(dom,root.querySelector('.l2d-drop-zone'),'E:/models/figure');
  await tick();
  assert.match(guide.textContent,/直接安装.*先打包/);
  button('一键安装').click();
  await tick();
  assert.match(guide.textContent,/选中形象即可穿戴/);
  assert.equal(install.querySelector('.l2d-source-title').textContent, '形象已安装');
  const dress = install.querySelector('.l2d-import-controls a');
  assert.equal(dress.hidden, false);
  root.querySelector('dialog[open] .l2d-modal-close').click();
  assert.equal(dom.window.document.activeElement, dress);
});

test('library no-match state provides a keyboard-friendly clear action', async t => {
  const {root,dom,button} = await mount(t,{ack:true,builds:[{id:'sample',nameZh:'形象',bytes:10,at:2000}]});
  const search = root.querySelector('.l2d-search');
  search.value = 'no match';
  search.dispatchEvent(new dom.window.Event('input',{bubbles:true}));
  assert.equal(root.querySelectorAll('.l2d-card').length,0);
  button('清除搜索').click();
  assert.equal(root.querySelectorAll('.l2d-card').length,1);
  assert.equal(document.activeElement, search);
});

test('installing a different library pack does not complete the staged import', async t => {
  const {root, dom, button} = await mount(t, {
    ack: true,
    builds: [{id:'existing-pack',nameZh:'库里的形象',at:1,bytes:1024}],
    invoke(method) {
      if (method === 'importPaths') return {token:'staged',models:[{dir:'source',title:'刚导入的形象'}],packs:[]};
      if (method === 'install') return {figureId:'existing-pack',log:[]};
    },
  });
  paste(dom, root.querySelector('.l2d-drop-zone'), 'E:/models/source');
  await tick();
  button('安装').click();
  await tick();
  assert.equal(root.querySelector('dialog[open] .l2d-install-next a')?.textContent, '前往装扮穿戴');
  assert.equal(root.querySelector('.l2d-install-pane .l2d-source-title').textContent, '安装形象');
  assert.equal(button('一键安装').disabled, false);
  assert.equal(root.querySelector('.l2d-install-pane .l2d-workflow-dress').hidden, true);
  root.querySelector('dialog[open] .l2d-modal-close').click();
  assert.equal(dom.window.document.activeElement, root.querySelector('.l2d-model-card .l2d-install'));
});

test('installing a matching library pack advances the current batch without reinstalling it', async t => {
  let builds = [];
  const {root, dom, button, calls} = await mount(t, {ack:true, invoke(method, args) {
    if (method === 'list') return {builds};
    if (method === 'importPaths') return {token:'batch', models:[{dir:'one', title:'一'}, {dir:'two', title:'二'}], packs:[]};
    if (method === 'importBuild') {
      const id = args[1];
      builds = [...builds, {id, bytes:10, at:2}];
      return {buildId:id, log:[]};
    }
    if (method === 'install') return {figureId:args[1], log:[]};
  }});
  paste(dom, root.querySelector('.l2d-drop-zone'), 'E:/models');
  await tick();
  button('一键打包').click();
  await tick();
  root.querySelector('[data-id="one"] .l2d-install').click();
  await tick();
  root.querySelector('dialog[open] .l2d-modal-close').click();
  button('一键安装').click();
  await tick();
  assert.deepEqual(calls.filter(call => call.method === 'install').map(call => call.args[1]), ['one','two']);
  assert.equal(root.querySelector('.l2d-install-pane .l2d-source-title').textContent, '形象已安装');
});

test('version badge only signals an unread notice after a confirmed response', async t => {
  const panels = [
    ['workbench', {}],
    ['settings', {configuration:true}],
    ['effects', {effects:true}],
    ['voice', {voice:true}],
  ];
  for (const [panelName, config] of panels) {
    await t.test(panelName, async t => {
      for (const acknowledged of [true, false]) {
        let complete;
        const pending = new Promise(resolve => { complete = resolve; });
        const {root} = await mount(t, {
          ...config,
          invoke(method) {
            if (method === (panelName === 'workbench' ? 'state' : 'core')) return pending;
            if (method === 'voiceState') return {services:[], selectedId:'', controls:{}};
          },
        });
        const badge = root.querySelector('.l2d-version-corner');
        assert.match(badge.textContent, /^v\d/);
        assert.equal(badge.classList.contains('unack'), false);
        assert.equal(badge.getAttribute('aria-label').includes('未确认'), false);
        const label = badge.textContent;
        complete({ok:true, notice:{acknowledged, revision:1}});
        await tick();
        assert.equal(root.querySelector('.l2d-version-corner'), badge);
        assert.equal(badge.textContent, label);
        assert.equal(badge.classList.contains('ack'), acknowledged);
        assert.equal(badge.classList.contains('unack'), !acknowledged);
      }
    });
  }
});

test('a notice opened while the runtime request is pending receives the resolved status', async t => {
  let complete;
  const pending = new Promise(resolve => { complete = resolve; });
  const {root} = await mount(t, {effects:true, invoke(method) { if (method === 'core') return pending; }});
  root.querySelector('.l2d-version-corner').click();
  const dialog = root.querySelector('dialog[open]');
  const runtime = dialog.querySelector('.l2d-license-core-status [role="status"]');
  assert.match(runtime.textContent, /正在读取/);
  complete({ok:true, version:'Cubism 5.3', bytes:451584, notice:{acknowledged:true}});
  await tick();
  assert.equal(root.querySelector('dialog[open]'), dialog);
  assert.match(runtime.textContent, /运行组件已就绪/);
});

test('the figure editor saves and reopens the three click reactions', async t => {
  let clickReaction = 'native';
  const {root,button,calls} = await mount(t,{
    ack:true, builds:[{id:'a',nameZh:'Alpha',at:1,bytes:1}],
    invoke(method,args) {
      if (method==='detail') return {nameZh:'Alpha',tunable:true,clickReaction};
      if (method==='edit') clickReaction=args[1].clickReaction;
    },
  });
  const values=['native','expression','none'];
  for (const [index,next] of ['expression','none','native'].entries()) {
    button('编辑').click();
    await tick();
    assert.equal(root.querySelector('input[name=l2d-click-reaction]:checked').value,values[index]);
    root.querySelector('input[name=l2d-click-reaction][value='+next+']').click();
    assert.equal(root.querySelector('input[name=l2d-click-reaction]:checked').value,next);
    button('保存').click();
    await tick();
  }
  assert.deepEqual(calls.filter(call=>call.method==='edit').map(call=>call.args),[
    ['a',{clickReaction:'expression'}],['a',{clickReaction:'none'}],['a',{clickReaction:'native'}],
  ]);
});

test('the pack editor saves horizontal flipping independently and a reinstall explains how to load it', async t => {
 let allowFlip=true;
 const {root,button,calls}=await mount(t,{
   ack:true, builds:[{id:'a',nameZh:'Alpha',at:1,bytes:1}],
   invoke(method,args) {
     if (method==='detail') return {nameZh:'Alpha',tunable:true,allowFlip};
     if (method==='edit') allowFlip=args[1].allowFlip;
     if (method==='install') return {figureId:'alpha',reinstalled:true};
   },
 });
 button('编辑').click();
 await tick();
 const toggle=[...root.querySelectorAll('label')].find(label=>label.textContent==='允许左右翻面').querySelector('input');
 assert(toggle.checked);
 toggle.click();
 button('保存').click();
 await tick();
 assert.deepEqual(calls.find(call=>call.method==='edit').args,['a',{allowFlip:false}]);
 root.querySelector('.l2d-install').click();
 await tick();
 const receipt=root.querySelector('dialog[open] .l2d-install-next');
 assert.equal(receipt.querySelector('a[href="#/dress"]').textContent,'前往装扮重新穿戴');
 assert.match(receipt.parentElement.querySelector('.l2d-install-feedback').textContent,/「装扮」中切换到其他形象再切回来/);
});

test('drag feedback displays its bounds and saves zero independently', async t => {
  const {root,button,calls,dom}=await mount(t,{
    ack:true, builds:[{id:'a',nameZh:'Alpha',at:1,bytes:1}],
    invoke(method){if(method==='detail')return {nameZh:'Alpha',tunable:true,dragFeedback:1};},
  });
  button('编辑').click();
  await tick();
  const slider=root.querySelector('#l2d-edit-drag-feedback');
  const section = slider.closest('[role="tabpanel"]');
  assert(section.hidden);
  button('动作与交互').click();
  assert.equal(section.hidden,false);
  assert.equal(root.querySelector('#'+section.getAttribute('aria-labelledby')).textContent,'动作与交互');
  assert.equal(slider.getAttribute('aria-valuetext'),'100%');
  assert.equal(slider.min,'0');
  assert.equal(slider.max,'150');
  slider.value='0';
  slider.dispatchEvent(new dom.window.Event('input'));
  assert.equal(slider.getAttribute('aria-valuetext'),'0%');
  button('保存').click();
  await tick();
  assert.deepEqual(calls.find(call=>call.method==='edit').args,['a',{dragFeedback:0}]);
});

test('figure profile tabs keep one draft and save settings from different categories together', async t => {
  const {root,button,calls}=await mount(t,{
    ack:true, builds:[{id:'a',nameZh:'Alpha',at:1,bytes:1}],
    invoke(method) {
      if (method==='detail') return {
        nameZh:'Alpha',tunable:true,dragFeedback:1,clickReaction:'native',
        idleBreath:true,breathingScale:true,allowFlip:true,gaze:{enabled:true,speed:1},
        crop:{mode:'full',edge:'flat',line:.6,feather:.05,transition:.24},
      };
    },
  });
  button('编辑').click();
  await tick();
  const active=()=>root.querySelector('[role="tabpanel"]:not([hidden])');
  const save=button('保存');
  active().querySelector('#l2d-edit-name').value='草稿名称';
  button('动作与交互').click();
  const drag=active().querySelector('#l2d-edit-drag-feedback');
  assert(drag&&active().querySelector('[name="l2d-click-reaction"]'));
  assert(!active().querySelector('#l2d-edit-idle-breath'));
  drag.value='75';
  button('立绘').click();
  assert(active().querySelector('#l2d-edit-gaze-speed'));
  active().querySelector('#l2d-edit-idle-breath').click();
  button('取景').click();
  assert(active().querySelector('#l2d-crop-line'));
  button('动作与交互').click();
  assert.equal(drag.value,'75');
  assert.equal(button('保存'),save);
  assert.equal(calls.filter(call=>call.method==='edit').length,0);
  save.click();
  await tick();
  assert.deepEqual(calls.filter(call=>call.method==='edit').map(call=>call.args),
    [['a',{nameZh:'草稿名称',dragFeedback:.75,idleBreath:false}]]);
});
