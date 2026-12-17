const manualPartId = typeof normalizePartId === 'function' ? normalizePartId : (raw, idx = 0) => {
  const c = String(raw ?? '').trim().replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^[^a-zA-Z]+/, '');
  return (c ? c[0].toLowerCase() + c.slice(1) : 'part_' + (idx + 1)).slice(0, 32);
};
const manualTouchParts = typeof normalizeTouchParts === 'function' ? normalizeTouchParts : list => Array.isArray(list) ? list : [];
const figurePreviewChoices = t => [['1024','1024 px'],['2048','2048 px'],['unlimited',t('无上限','Unlimited')]];

function openFigureDialog(parent, title, body, { closeLabel, variant = '', onClose, returnFocus, locked = () => false } = {}) {
  const doc = parent.ownerDocument;
  const previous = doc.activeElement;
  const dialog = doc.createElement('dialog');
  dialog.className = `l2d-modal l2d-popup ${variant}`.trim();
  dialog.setAttribute('aria-label', title);
  dialog.setAttribute('aria-modal', 'true');
  const card = doc.createElement('div'); card.className = 'l2d-popup-card';
  const head = doc.createElement('header'); head.className = 'l2d-popup-head';
  const heading = doc.createElement('h3'); heading.textContent = title;
  const close = doc.createElement('button'); close.type = 'button';
  close.className = 'l2d-btn quiet l2d-modal-close'; close.textContent = '×';
  close.setAttribute('aria-label', closeLabel || 'Close');
  const content = doc.createElement('div'); content.className = 'l2d-popup-body';
  let closed = false;
  function dispose() {
    if (closed) return;
    closed = true;
    dialog.close(); dialog.remove();
    onClose?.();
    const target = typeof returnFocus === 'function' ? returnFocus() : returnFocus ?? previous;
    if (target?.isConnected) target.focus?.({preventScroll:true});
  }
  const requestClose = () => { if (!locked()) dispose(); };
  close.addEventListener('click', requestClose);
  // Keep Escape inside this layer so a host drawer beneath it keeps its draft.
  dialog.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    event.preventDefault(); event.stopPropagation(); requestClose();
  });
  dialog.addEventListener('cancel', event => {
    event.preventDefault(); event.stopPropagation(); requestClose();
  });
  dialog.addEventListener('click', event => { if (event.target === dialog) requestClose(); });
  content.append(body); head.append(heading, close); card.append(head, content); dialog.append(card);
  parent.append(dialog); dialog.showModal(); close.focus({preventScroll:true});
  return {el:dialog,dispose};
}

// A host overlay outside showModal() is inert. Keep discard confirmation in the same top layer.
function bindingDiscardPrompt(parent,zh=true,options={}) {
  const doc=parent.ownerDocument,previous=doc.activeElement,t=(a,b)=>zh?a:b;
  const prompt=doc.createElement('dialog');prompt.className='l2d-modal l2d-bind-discard';
  prompt.setAttribute('aria-label',options.title||t('放弃未保存的绑定？','Discard unsaved bindings?'));
  const card=doc.createElement('div');card.className='l2d-modal-card';
  const title=doc.createElement('div');title.className='l2d-modal-title';title.textContent=prompt.getAttribute('aria-label');
  const body=doc.createElement('p');body.className='l2d-bind-discard-text';body.textContent=options.body||t('本次未保存的修改会丢失，已保存的绑定不受影响。','Unsaved changes will be lost. Saved bindings are kept.');
  const actions=doc.createElement('div');actions.className='l2d-dialog-actions';
  const keep=doc.createElement('button'),discard=doc.createElement('button');keep.className='l2d-btn';discard.className='l2d-btn primary';
  keep.textContent=options.cancel||t('继续编辑','Keep editing');discard.textContent=options.accept||t('放弃修改','Discard changes');
  let done=false,resolve;const result=new Promise(r=>{resolve=r;});
  const settle=value=>{if(done)return;done=true;prompt.close();prompt.remove();if(parent.isConnected&&parent.open)previous?.focus?.();resolve(value);};
  keep.onclick=()=>settle(false);discard.onclick=()=>settle(true);
  prompt.addEventListener('cancel',e=>{e.preventDefault();e.stopPropagation();settle(false);});
  prompt.addEventListener('click',e=>{e.stopPropagation();if(e.target===prompt)settle(false);});
  prompt.addEventListener('close',()=>settle(false));
  actions.append(keep,discard);card.append(title,body,actions);prompt.append(card);parent.append(prompt);prompt.showModal();keep.focus();
  return {result,dispose:()=>settle(false)};
}

async function openBindingEditor(ctx,method,args,onSaved,onClosed) {
  const doc=ctx.root.ownerDocument,win=doc.defaultView,zh=String(ctx.language||'zh').startsWith('zh'),t=(a,b)=>zh?a:b;
  const studio=ctx.studio;
  const names={neutral:'中性',happy:'开心',wink:'眨眼',love:'喜欢',shy:'害羞',surprised:'惊讶',angry:'生气',sad:'难过',sleepy:'困倦',thinking:'思考',smug:'得意',pout:'嘟嘴',worried:'担心',determined:'坚定',flustered:'慌乱',scared:'害怕',excited:'兴奋',cry:'哭泣',confused:'疑惑',idle:'待机',nod:'点头',shake:'摇头',wave:'挥手',bow:'鞠躬',cheer:'欢呼',dance:'跳舞',jump:'跳跃',sit:'坐下',stretch:'伸展',shiver:'发抖'};
  const label=w=>zh?names[w]||w:w;
  const el=(tag,cls,text)=>{const n=doc.createElement(tag);n.className=cls||'';if(text!=null)n.textContent=text;return n;};
  const previous=doc.activeElement;
  const requestedToken=win.crypto?.randomUUID?.();
  if(requestedToken)ctx.notifyOnUnmount?.('manualClose',[requestedToken]);
  const modal=el('dialog','l2d-modal l2d-bind-modal'+(studio?' figure-studio-dialog':''));modal.setAttribute('aria-label',t('动作与装扮','Actions and wardrobe'));
  const card=el('div','l2d-bind-card'),head=el('div','l2d-modal-head'),heading=el('div','l2d-modal-heading');
  heading.append(el('div','l2d-modal-title',t('动作与装扮','Actions and wardrobe')),el('div','l2d-modal-sub',t('选择表情或动作，可预览效果','Choose a target and preview its effect')));
  const close=el('button','l2d-btn quiet l2d-modal-close','×');close.setAttribute('aria-label',t('关闭动作与装扮','Close editor'));head.append(heading,close);
  const layout=el('div','l2d-bind-layout'),left=el('nav','l2d-bind-targets'),stage=el('section','l2d-bind-stage'),right=el('section','l2d-bind-resources');
  left.setAttribute('aria-label',t('绑定目标','Binding targets'));right.setAttribute('aria-label',t('原生资源','Native resources'));
  const gallery=el('div','l2d-bind-gallery');gallery.setAttribute('aria-label',t('模型效果对照','Model comparison'));gallery.setAttribute('aria-live','polite');
  const hint=el('p','l2d-bind-status',t('准备预览…','Preparing preview…'));hint.setAttribute('role','status');
  const toolbar=el('div','l2d-bind-toolbar'),raw=el('button','l2d-btn sm',t('完整效果','Full effect')),replay=el('button','l2d-btn sm',studio?t('重播','Replay'):t('重新取样','Resample')),reset=el('button','l2d-btn sm',t('查看组合','View combination'));
  const previewModes=studio?el('div','figure-preview-modes'):raw;
  const playbackControls=studio?el('div','figure-playback-controls'):null;
  const returnPreview=studio?el('button','l2d-btn quiet sm figure-preview-return',t('结束试看','End preview')):null;
  const full=studio?el('button','l2d-btn sm',t('完整','Combined')):null;
  if(studio){
    previewModes.setAttribute('role','group');previewModes.setAttribute('aria-label',t('预览模式','Preview mode'));
    raw.textContent=t('原生','Native');raw.title=t('只看模型自带的效果','Model effects only');
    full.title=t('按安装后的播放设置预览','Preview the installed playback settings');
    const modeButtons=el('div','figure-preview-mode-buttons');
    modeButtons.append(raw,full);
    previewModes.append(el('span','figure-preview-mode-label',t('预览模式','Preview mode')),modeButtons);
    playbackControls.append(replay);
    returnPreview.hidden=true;
  }
  const retry=el('button','l2d-btn sm l2d-bind-retry',t('重试预览','Retry preview'));retry.hidden=true;
  const resolutionLabel=el('label','l2d-bind-quality',t('预览精度','Preview size')),resolution=el('select','l2d-input');resolution.setAttribute('aria-label',t('预览精度','Preview resolution'));
  for(const [value,label] of figurePreviewChoices(t)){const option=el('option',null,label);option.value=value;resolution.append(option);}
  resolutionLabel.append(resolution);
  const leftShell=el('div','l2d-bind-left'),pages=el('div','l2d-bind-pages');pages.setAttribute('role','tablist');pages.setAttribute('aria-label',t('编辑页面','Editor pages'));
  const groupTools=el('div','l2d-wardrobe-tools');
  const newGroup=el('button','l2d-btn sm l2d-bind-newgroup',t('＋ 新建分组','＋ New group'));
  newGroup.type='button';newGroup.setAttribute('aria-haspopup','dialog');
  groupTools.hidden=true;
  groupTools.append(el('h3',null,t('分组','Groups')),newGroup);
  leftShell.append(pages,groupTools,left);
  stage.append(gallery);
  if(studio){
    const caption=el('div','figure-preview-caption');
    caption.append(hint,returnPreview,retry);
    toolbar.append(playbackControls,previewModes);
    stage.append(caption,toolbar);
  }else{
    toolbar.append(previewModes,replay,reset,resolutionLabel,retry);
    stage.append(hint,toolbar);
  }
  let editorNavigation;
  function showEditorPane(next) {
    if (!editorNavigation) return;
    layout.dataset.editorPane = next;
    for (const control of editorNavigation.children) {
      control.setAttribute('aria-pressed', String(control.dataset.pane === next));
    }
  }
  if (studio) {
    editorNavigation = el('div','figure-editor-navigation');
    editorNavigation.setAttribute('role','group');
    editorNavigation.setAttribute('aria-label',t('编辑面板','Editor panes'));
    for (const [key, name, target] of [
      ['targets', t('绑定目标','Binding targets'), leftShell],
      ['resources', t('原生资源','Native resources'), right],
    ]) {
      target.id = `figure-studio-${key}`;
      const control = el('button','l2d-btn sm',name);
      control.type = 'button';
      control.dataset.pane = key;
      control.setAttribute('aria-controls', target.id);
      control.onclick = () => showEditorPane(key);
      editorNavigation.append(control);
    }
    layout.append(editorNavigation);
    showEditorPane('targets');
  }
  layout.append(leftShell,stage,right);
  studio?.mount({stage,gallery,toolbar,playbackControls,resolutionLabel,onFailure(message){
    if(closed)return;
    hint.textContent=t('预览失败。','Preview failed. ')+message;
    retry.hidden=false;
  }});
  const footer=el('div','l2d-bind-footer'),summary=el('span','l2d-bind-summary',t('未绑定的项目使用通用配方','Unbound targets use generic recipes'));
  const footInfo=el('div','l2d-bind-footinfo');
  const saveStatus=el('span','l2d-bind-save-status');
  saveStatus.setAttribute('role','status');
  saveStatus.hidden=true;
  footInfo.append(summary,saveStatus);
  const saveStages=[
    ['check',t('检查绑定','Checking bindings')],
    ['pack',t('打包形象','Building figure pack')],
    ['images',t('处理预览图片','Preparing preview images')],
    ['commit',t('保存到模型卡','Saving to the model card')],
  ];
  const saveProgress=el('div','l2d-bind-save-progress');
  saveProgress.setAttribute('role','progressbar');
  saveProgress.setAttribute('aria-label',t('保存进度','Save progress'));
  saveProgress.setAttribute('aria-valuemin','0');
  saveProgress.setAttribute('aria-valuemax',String(saveStages.length));
  saveProgress.hidden=true;
  for(const _ of saveStages)saveProgress.append(el('span'));
  const cancel=el('button','l2d-btn',t('取消','Cancel')),save=el('button','l2d-btn primary l2d-bind-save',t('保存绑定','Save bindings'));save.disabled=true;
  const restoreAll=el('button','l2d-btn quiet sm',t('全部恢复通用','Reset all to generic'));restoreAll.disabled=true;
  const skipImages=el('button','l2d-btn',t('跳过图片','Skip images'));skipImages.hidden=true;
  footer.append(saveProgress,footInfo,restoreAll,cancel,skipImages,save);card.append(head,layout,footer);modal.append(card);ctx.root.append(modal);modal.showModal();
  let closed=false,saving=false,saveSequence=0,skippingImages=false,dirty=false,data,bindings=[],word='happy',resource=null,rawMode=!!studio,serial=0,previewTimer,sampleSet=0,discardPrompt=null,leaseTimer,sessionValid=true,previewDialog=null;
  let saveStage=-1,saveProgressTimer;
  let connected=true;
  let disabledWords = new Set(), idleDisabledWords = new Set(), wordSubMemory = new Map(), clickPool = new Set();
  let grabReaction = {mode:'native',pool:[]};
  let touchParts = [];
  let presets = [];
  let presetNameDraft = '';
  let activePickMode = '';
  let interactionType = 'click', interactionWord = null;
  let combinationError='',pendingCombination=null,auditionNativeOnly=false;
  let page='actions',groups=[],picks={},groupId=null,optionId='default',optionNameDraft=null,closeGroupDialog;
  const pageState={actions:{resource:null,filter:'all',search:'',scroll:0,targetScroll:0,nativeOnly:false},wardrobe:{resource:null,filter:'all',search:'',scroll:0,targetScroll:0,nativeOnly:false},interaction:{resource:null,filter:'all',search:'',scroll:0,targetScroll:0,nativeOnly:false}};
  const uid=prefix=>prefix+(win.crypto?.randomUUID?.().replaceAll('-','')||Math.random().toString(16).slice(2)).slice(0,12);
  const signature=items=>JSON.stringify(items.map(({word,resource,overlays=[],release,nativeOnly})=>({word,resource,overlays:[...overlays].sort(),...(release?{release}:{}),...(nativeOnly?{nativeOnly:true}:{})})).sort((a,b)=>a.word.localeCompare(b.word)));
  const canEdit=()=>!!data&&sessionValid&&connected&&!saving;
  const canSave=()=>canEdit()&&(!data.buildId||dirty||data.wardrobeNeedsSave);
  const syncPreviewMode=()=>{
    raw.setAttribute('aria-pressed',String(rawMode));
    if(full)full.setAttribute('aria-pressed',String(!rawMode));
    else raw.textContent=rawMode?t('原生效果','Native only'):t('完整效果','Full effect');
  };
  function syncPreviewControls(){
    if(!studio){previewModes.hidden=page==='wardrobe';return;}
    const current=bindings.find(item=>item.word===word);
    const preview=page==='actions'?(resource??data?.resources.find(item=>item.id===current?.resource)):null;
    previewModes.hidden=!preview;
    replay.hidden=page==='interaction'?!interactionWord:preview?.kind!=='motion';
    returnPreview.hidden=page==='interaction'?!interactionWord:page!=='actions'||!resource;
  }
  function paintSaveProgress(){
    saveProgress.hidden=saveStatus.hidden=!saving;
    summary.hidden=saving;
    if(!saving)return;
    if(saveStage<0){
      saveProgress.dataset.pending='';
      saveProgress.removeAttribute('aria-valuenow');
      saveStatus.textContent=t('正在保存绑定…','Saving bindings…');
    }else{
      delete saveProgress.dataset.pending;
      saveProgress.setAttribute('aria-valuenow',String(saveStage));
      saveStatus.textContent=t(
        `${saveStages[saveStage][1]} · 第 ${saveStage+1}/${saveStages.length} 步`,
        `${saveStages[saveStage][1]} · Step ${saveStage+1}/${saveStages.length}`,
      );
    }
    saveProgress.setAttribute('aria-valuetext',saveStatus.textContent);
    [...saveProgress.children].forEach((segment,index)=>{
      segment.dataset.state=index<saveStage?'done':index===saveStage?'active':'pending';
    });
  }
  async function pollSaveProgress(sequence){
    if(!alive()||!saving||sequence!==saveSequence)return;
    try{
      const progress=await ctx.invoke('manualSaveProgress',[data.token]);
      if(!alive()||!saving||sequence!==saveSequence)return;
      const index=saveStages.findIndex(([stage])=>stage===progress?.stage);
      if(index>saveStage){saveStage=index;paintSaveProgress();}
    }catch{}finally{
      if(alive()&&saving&&sequence===saveSequence)saveProgressTimer=win.setTimeout(()=>void pollSaveProgress(sequence),450);
    }
  }
  const syncControls=()=>{
    layout.inert=saving||!connected;pages.inert=saving||!connected;save.disabled=!canSave();close.disabled=cancel.disabled=saving;
    save.textContent=saving?t('保存中…','Saving…'):t('保存绑定','Save bindings');
    save.setAttribute('aria-busy',String(saving));
    paintSaveProgress();
    skipImages.hidden=!saving;skipImages.disabled=skippingImages;
    const interaction = page==='interaction';
    const activePart = interaction && interactionType.startsWith('part:') ? touchParts.find(p => 'part:' + p.id === interactionType) : null;
    const fixed = interactionType==='grab' && grabReaction.mode==='fixed';
    restoreAll.hidden=interaction && (activePart ? !activePart.pool.length
      : interactionType==='click' ? !clickPool.size
      : grabReaction.mode==='native' || (fixed ? !grabReaction.word : !grabReaction.pool.length));
    restoreAll.disabled=!canEdit()||(page==='actions'?!bindings.length:page==='wardrobe'&&!groups.length);
    restoreAll.textContent=interaction ? (fixed?t('清除指定表情','Clear expression'):t('清空播放池','Clear pool'))
      : page==='actions'?t('全部恢复通用','Reset all to generic'):t('恢复默认外观','Default appearance');
    if(!interaction && activePickMode){activePickMode='';studio?.setPickTool?.(null);studio?.highlightPart?.(null);}
    tabs.hidden=interaction;
    search.placeholder=interaction?t('搜索可播词条','Search playable words'):t('搜索原生资源','Search native resources');
    search.setAttribute('aria-label',search.placeholder);
    if(editorNavigation){
      editorNavigation.querySelector('[data-pane="targets"]').textContent=interaction?t('互动类型','Interaction type'):t('绑定目标','Binding targets');
      editorNavigation.querySelector('[data-pane="resources"]').textContent=interaction?t('词条选择','Choose words'):t('原生资源','Native resources');
    }
    groupTools.hidden=page!=='wardrobe';syncPreviewControls();syncWordSwitch();
    reset.textContent=page==='wardrobe'?t('复位预览','Reset preview'):t('查看组合','View combination');
    newGroup.disabled=resolution.disabled=raw.disabled=replay.disabled=reset.disabled=retry.disabled=!canEdit();
    if(full)full.disabled=!canEdit();
    syncPreviewMode();
  };
  const setPreviewBusy=busy=>{gallery.setAttribute('aria-busy',String(busy));gallery.classList.toggle('is-pending',busy);};
  const stopPreviewUpdates=()=>{serial++;win.clearTimeout(previewTimer);setPreviewBusy(false);};
  const sessionError=message=>/编辑已过期|编辑已取消|模型素材已变化|形象包已变化|原打包产物已移除|editor session ended/.test(message);
  const expireSession=message=>{
    sessionValid=false;stopPreviewUpdates();retry.hidden=true;hint.textContent=message;syncControls();paintSelection();
  };
  function playableWords(forGrab=false){
    const generic = new Set(data.genericWords || []);
    const byWord = new Map(bindings.map(binding=>[binding.word,binding]));
    const byResource = new Map(data.resources.map(item=>[item.id,item]));
    return [...data.words.expressions,...(forGrab?[]:data.words.motions)].filter(w=>{
      const item = byResource.get(byWord.get(w)?.resource);
      return forGrab && item?.kind==='motion' ? false : Boolean(item) || generic.has(w);
    });
  }
  function activeSavedTouchParts(playableSet){
    return manualTouchParts(touchParts.filter(p => p.kind !== 'hitArea' || p.nameZh.trim() || (p.nameEn||'').trim() || p.reportToCoo || p.pool?.length).map(p => ({
      ...p,
      nameZh: (p.nameZh || '').trim(),
      ...(p.nameEn?.trim() ? { nameEn: p.nameEn.trim() } : {}),
      reportToCoo: Boolean(p.reportToCoo && ((p.nameZh || '').trim() || (p.nameEn || '').trim())),
      pool: (p.pool || []).filter(w => !playableSet || playableSet.has(w)).sort(),
    })), playableSet);
  }
  const changed=()=>{
    const disabled=[...disabledWords].sort();
    const idleDisabled=[...idleDisabledWords].sort();
    const baseIdle=[...(data.idleDisabledWords??data.disabledWords??[])].sort();
    const playable = new Set(playableWords()), expressions = new Set(playableWords(true));
    clickPool=new Set([...clickPool].filter(w=>playable.has(w)));
    grabReaction={mode:grabReaction.mode,
      ...(expressions.has(grabReaction.word)?{word:grabReaction.word}:{}),
      pool:grabReaction.pool.filter(w=>expressions.has(w)).sort()};
    for (const p of touchParts) p.pool = (p.pool || []).filter(w => playable.has(w));
    const activeGroups = groups.filter(g => g.options?.length > 0);
    presets = presets.map(pr => ({
      ...pr,
      pick: Object.fromEntries(activeGroups.map(g => [
        g.id,
        pr.pick?.[g.id] === 'default' || g.options.some(o => o.id === pr.pick?.[g.id]) ? (pr.pick?.[g.id] || 'default') : 'default',
      ])),
    }));
    const baselinePresets = (data.presets || []).map(pr => ({
      ...pr,
      pick: Object.fromEntries((data.wardrobe || []).filter(g => g.options?.length > 0).map(g => [
        g.id,
        pr.pick?.[g.id] === 'default' || g.options.some(o => o.id === pr.pick?.[g.id]) ? (pr.pick?.[g.id] || 'default') : 'default',
      ])),
    }));
    const serializedParts = activeSavedTouchParts(playable);
    const baselineParts = manualTouchParts((data.touchParts || []).map(p => ({ ...p, pool: [...(p.pool || [])].sort() })), playable);
    const pool=[...clickPool].sort();
    const savedGrab=data.grabReaction??{mode:'native',pool:[]};
    const hasIdleDiff=JSON.stringify(idleDisabled)!==JSON.stringify(disabled)||data.idleDisabledWords!==undefined;
    dirty=signature(bindings)!==signature(data.bindings||[])||JSON.stringify(groups)!==JSON.stringify(data.wardrobe||[])
      ||JSON.stringify(disabled)!==JSON.stringify([...(data.disabledWords||[])].sort())
      ||JSON.stringify(idleDisabled)!==JSON.stringify(baseIdle)
      ||JSON.stringify(pool)!==JSON.stringify([...(data.clickPool||[])].sort())
      ||JSON.stringify(grabReaction)!==JSON.stringify(savedGrab)
      ||JSON.stringify(serializedParts)!==JSON.stringify(baselineParts)
      ||JSON.stringify(presets)!==JSON.stringify(baselinePresets);
    ctx.stageDraft?.(dirty?structuredClone({
      bindings,wardrobe:groups,disabledWords:disabled,clickPool:pool,grabReaction,
      ...(serializedParts.length||baselineParts.length?{touchParts:serializedParts}:{}),
      ...(presets.length||baselinePresets.length?{presets}:{}),
      ...(hasIdleDiff?{idleDisabledWords:idleDisabled}:{}),
    }):null);
    syncControls();
  };
  const alive=()=>!closed&&!ctx.signal?.aborted;
  const release=()=>{if(closed)return;closed=true;win.clearInterval(leaseTimer);win.clearTimeout(saveProgressTimer);closeGroupDialog?.();discardPrompt?.dispose();previewDialog?.dispose();leave?.dispose?.();ctx.signal?.removeEventListener('abort',release);stopPreviewUpdates();listResize?.disconnect();studio?.dispose();gallery.replaceChildren();modal.close();modal.remove();onClosed?.();const token=data?.token||requestedToken;if(token&&!ctx.signal?.aborted)ctx.invoke('manualClose',[token]).catch(()=>{});previous?.focus?.({preventScroll:true});};
  const requestClose=async()=>{
    if(closed||saving||discardPrompt)return;
    if(dirty){discardPrompt=bindingDiscardPrompt(modal,zh);const accepted=await discardPrompt.result;discardPrompt=null;if(!accepted||!alive())return;}
    release();
  };
  close.onclick=cancel.onclick=requestClose;modal.addEventListener('cancel',e=>{e.preventDefault();void requestClose();});modal.addEventListener('click',e=>{if(e.target===modal)void requestClose();});
  const leave=ctx.guardLeave?.(()=>alive()&&(dirty||saving)?t('动作绑定尚未保存，确定离开？','Bindings are not saved. Leave?'):null);
  ctx.signal?.addEventListener('abort',release,{once:true});
  const loadPreview=(candidate=false)=>{
    if(!canEdit()||!alive())return;
    const preview=structuredClone(groups),selected={...picks},g=preview.find(g=>g.id===groupId);
    const wardrobeAudition=candidate&&page==='wardrobe'&&g&&resource&&
      resource.id!==g.options.find(o=>o.id===optionId)?.resource&&!resource.wardrobeError&&!wardrobeConflict(resource,g.id);
    if(wardrobeAudition){
      g.options=g.options.slice(0,15);g.options.push({id:'preview',name:resource.title,resource:resource.id});selected[g.id]='preview';
    }
    const interaction=page==='interaction';
    const target=interaction?(interactionWord||'neutral'):word;
    const current=interaction&&!interactionWord?null:bindings.find(b=>b.word===target);
    const previewBinding=resource&&!interaction?{resource:resource.id,nativeOnly:resource.kind==='motion'&&auditionNativeOnly}:current;
    const isAction=page!=='wardrobe';
    const request={page:isAction?'actions':page,word:target,resource:isAction?previewBinding?.resource:null,
      overlays:isAction?(previewBinding?.overlays||[]):[],nativeOnly:isAction&&previewBinding?.nativeOnly===true,
      raw:!interaction&&rawMode&&(!studio||!!previewBinding?.resource),interaction:interaction?(interactionWord?interactionType:'click'):undefined,
      bindings:structuredClone(bindings),groups:preview,picks:selected,sampleSet,previewSize:resolution.value==='unlimited'?'unlimited':Number(resolution.value)};
    const description=interaction
      ? (interactionWord?t('试看 · ','Preview · ')+label(interactionWord):t('点词条名称试播','Select a word name to preview'))
      : page==='actions'
      ? (resource?t('单项试看 · ','Single effect · ')+resource.title:current?label(word)+' · '+[current.resource,...(current.overlays||[])].map(id=>data.resources.find(r=>r.id===id)?.title).join(' ＋ '):t('通用表现','Generic behavior'))
      : g?wardrobeGroupName(g)+' · '+(wardrobeAudition?t('试看 ','Previewing ')+resource.title:t('预览 ','Preview ')+wardrobePickName(g)):t('当前装扮','Current appearance');
    const generation=++serial;win.clearTimeout(previewTimer);retry.hidden=true;setPreviewBusy(true);
    hint.textContent=studio?description:t('正在生成对照图，可以继续编辑。','Generating comparison. You can keep editing.');
    previewTimer=win.setTimeout(async()=>{
      try{
        if(studio){
          await studio.play(request);
          if(alive()&&generation===serial)hint.textContent=description;
          return;
        }
        const result=await ctx.invoke('manualPreview',[data.token,request]);if(!alive()||generation!==serial)return;
        if(!Array.isArray(result.frames)||!result.frames.length||result.frames.length>3)throw Error(t('预览图片不完整','Incomplete preview'));
        const labels={default:t('默认','Default'),generic:t('通用表现','Generic'),appearance:t('当前装扮','Current appearance'),native:t('原生效果','Native'),combined:t('完整效果','Full effect')};
        const figures = result.frames.map(item => {
          if (!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(item.png || '')) throw Error(t('预览图片无效','Invalid preview image'));
          const captionText = (labels[item.kind] || t('对照图','Comparison')) + (item.resource && item.time ? ' · ' + item.time.toFixed(2) + 's' : '');
          const figure = el('figure','l2d-bind-shot');
          const button = el('button','l2d-bind-shot-button'); button.type = 'button';
          button.setAttribute('aria-label', t('放大 ','Enlarge ') + captionText); button.setAttribute('aria-haspopup','dialog');
          const image = el('img'); image.src = item.png; image.alt = '';
          button.addEventListener('click', () => {
            if (closed || previewDialog) return;
            const large = el('img','l2d-large-cover'); large.src = item.png; large.alt = captionText;
            previewDialog = openFigureDialog(modal, captionText, large, {
              closeLabel:t('关闭','Close'), variant:'l2d-image-popup', onClose() { previewDialog = null; },
            });
          });
          button.append(image); figure.append(button, el('figcaption', null, captionText));
          return figure;
        });
        gallery.replaceChildren(...figures);gallery.dataset.count=String(figures.length);gallery.dataset.previewInfo=JSON.stringify({quality:result.quality,frames:result.frames.map(({png,...frame})=>frame)});
        hint.textContent=description;
      }catch(error){
        if(!alive()||generation!==serial)return;
        const message=String(error.message||error);
        if(sessionError(message)){expireSession(message);return;}
        const stale=!studio&&gallery.childElementCount?t('仍显示上次预览。','The previous preview is still shown. '):'';
        hint.textContent=t('预览失败，可继续编辑或降低精度重试。','Preview failed. You can keep editing or retry at a lower resolution. ')+stale+message;
        retry.hidden=false;
      }finally{if(alive()&&generation===serial)setPreviewBusy(false);}
    },studio?0:160);
  };
  const sendWardrobe=(candidate=false)=>loadPreview(candidate);
  const play=()=>loadPreview(true);
  raw.onclick=()=>{rawMode=!!studio||!rawMode;syncPreviewMode();play();};
  if(full)full.onclick=()=>{rawMode=false;syncPreviewMode();play();};
  replay.onclick=()=>{sampleSet=(sampleSet+1)%3;play();};
  resolution.onchange=play;
  reset.onclick=()=>{
    if(page==='wardrobe'){picks={};optionId='default';optionNameDraft=null;}
    resource=null;paintTargets();paintResources();loadPreview();
  };
  if(returnPreview)returnPreview.onclick=()=>{resource=null;interactionWord=null;paintResources();loadPreview();};
  let filter='all';const search=el('input','l2d-input');search.type='search';search.placeholder=t('搜索原生资源','Search native resources');search.setAttribute('aria-label',search.placeholder);
  const tabs=el('div','l2d-bind-tabs'),list=el('div','l2d-bind-list'),binding=el('div','l2d-bind-selection');
  const grabModes=el('div','figure-grab-modes');
  grabModes.hidden=true;
  grabModes.setAttribute('role','group');
  grabModes.setAttribute('aria-label',t('拎起反应','Grab reaction'));
  const grabChoices=[
    ['native',t('原生反应','Original')],
    ['fixed',t('指定表情','Fixed expression')],
    ['random',t('随机反应池','Random pool')],
  ];
  const resourceCount=el('span','figure-resource-count');
  const resourceTitle=el('h2',null,t('原生资源','Native resources'));
  const previousPage=el('button','l2d-btn sm figure-page-arrow','↑'),nextPage=el('button','l2d-btn sm figure-page-arrow','↓');
  const wordGateWrap=el('div','figure-word-gate');
  const wordSwitch=el('button','figure-word-switch');
  wordSwitch.type='button';
  wordSwitch.setAttribute('role','switch');
  wordSwitch.title=t('关闭后不再由 Coo 或桌面待机自动触发，仍可在「互动」页加入单击或触摸反应池','Blocks automatic triggers from Coo and desktop idle while keeping manual click/touch pools available');
  wordSwitch.append(el('span','figure-word-switch-track'),el('span','figure-word-switch-label',t('自动触发','Auto trigger')));
  const wordSubsGroup=el('div','figure-word-subs');
  wordSubsGroup.setAttribute('role','group');
  wordSubsGroup.setAttribute('aria-label',t('自动触发来源','Auto trigger sources'));
  const subCooBtn=el('button','figure-word-sub',t('Coo 调用','Coo'));
  subCooBtn.type='button';subCooBtn.dataset.wordSub='coo';subCooBtn.setAttribute('role','checkbox');
  subCooBtn.title=t('允许 Coo 在对话回复与情绪表达中调用此词条','Allow Coo to invoke this word during replies');
  const subIdleBtn=el('button','figure-word-sub',t('待机自发','Idle'));
  subIdleBtn.type='button';subIdleBtn.dataset.wordSub='idle';subIdleBtn.setAttribute('role','checkbox');
  subIdleBtn.title=t('允许桌面漫游、抚摸与定时闲置时自发抽中此词条','Allow desktop roam, petting and timed idle to pick this word');
  wordSubsGroup.append(subCooBtn,subIdleBtn);
  const batchIdleBtn=el('button','figure-word-batch');
  batchIdleBtn.type='button';batchIdleBtn.dataset.wordBatch='idle';
  const wordGateRight=el('div','figure-word-gate-actions');
  wordGateRight.append(wordSubsGroup,batchIdleBtn);
  wordGateWrap.append(wordSwitch,wordGateRight);

  const allActionTargets=()=>[...(data?.words?.expressions||[]),...(data?.words?.motions||[])];
  function getWordSubMem(w){
    const cooOn=!disabledWords.has(w),idleOn=!idleDisabledWords.has(w);
    if(cooOn||idleOn){
      const cur={coo:cooOn,idle:idleOn};
      wordSubMemory.set(w,cur);
      return cur;
    }
    return wordSubMemory.get(w)||{coo:true,idle:true};
  }
  function syncWordSwitch(){
    const hide=page!=='actions'||!data;
    wordGateWrap.hidden=hide;
    wordSwitch.hidden=hide;
    subCooBtn.hidden=hide;
    subIdleBtn.hidden=hide;
    batchIdleBtn.hidden=hide;
    if(hide)return;
    const cooOn=!disabledWords.has(word),idleOn=!idleDisabledWords.has(word);
    const masterOn=cooOn||idleOn;
    const mem=getWordSubMem(word);
    const editable=canEdit();
    wordGateWrap.classList.toggle('is-off',!masterOn);
    wordSwitch.disabled=!editable;
    wordSwitch.setAttribute('aria-checked',String(masterOn));
    subCooBtn.disabled=!editable||!masterOn;
    subIdleBtn.disabled=!editable||!masterOn;
    subCooBtn.setAttribute('aria-checked',String(masterOn?cooOn:mem.coo));
    subIdleBtn.setAttribute('aria-checked',String(masterOn?idleOn:mem.idle));
    const targets=allActionTargets();
    const anyIdleOn=targets.some(w=>!idleDisabledWords.has(w));
    batchIdleBtn.disabled=!editable||!targets.length;
    batchIdleBtn.textContent=anyIdleOn?t('全关待机','Mute all idle'):t('恢复待机','Restore idle');
    batchIdleBtn.title=anyIdleOn
      ? t('一键关闭全部词条的待机自发（保留 Coo 对话调用与手动互动池）','Disable idle auto-triggers for all words while keeping Coo replies and manual pools')
      : t('恢复全部词条的待机自发权限','Re-enable idle auto-triggers for all words');
  }
  batchIdleBtn.onclick=()=>{
    if(!canEdit()||discardPrompt||page!=='actions')return;
    const targets=allActionTargets();
    if(!targets.length)return;
    const anyIdleOn=targets.some(w=>!idleDisabledWords.has(w));
    for(const w of targets){
      const cooOn=!disabledWords.has(w);
      if(anyIdleOn){
        idleDisabledWords.add(w);
        wordSubMemory.set(w,cooOn?{coo:true,idle:false}:(wordSubMemory.get(w)||{coo:false,idle:true}));
      }else{
        idleDisabledWords.delete(w);
        wordSubMemory.set(w,{coo:cooOn,idle:true});
      }
    }
    changed();paintTargets();paintSummary();
  };
  wordSwitch.onclick=()=>{
    if(!canEdit()||discardPrompt||page!=='actions')return;
    const cooOn=!disabledWords.has(word),idleOn=!idleDisabledWords.has(word);
    if(cooOn||idleOn){
      wordSubMemory.set(word,{coo:cooOn,idle:idleOn});
      disabledWords.add(word);
      idleDisabledWords.add(word);
    }else{
      const mem=wordSubMemory.get(word)||{coo:true,idle:true};
      if(mem.coo)disabledWords.delete(word);else disabledWords.add(word);
      if(mem.idle)idleDisabledWords.delete(word);else idleDisabledWords.add(word);
    }
    changed();paintTargets();paintSummary();
  };
  subCooBtn.onclick=()=>{
    if(!canEdit()||discardPrompt||page!=='actions')return;
    const nextCoo=disabledWords.has(word),curIdle=!idleDisabledWords.has(word);
    if(!nextCoo&&!curIdle){
      wordSubMemory.set(word,{coo:true,idle:false});
      disabledWords.add(word);idleDisabledWords.add(word);
    }else{
      if(nextCoo)disabledWords.delete(word);else disabledWords.add(word);
      wordSubMemory.set(word,{coo:nextCoo,idle:curIdle});
    }
    changed();paintTargets();paintSummary();
  };
  subIdleBtn.onclick=()=>{
    if(!canEdit()||discardPrompt||page!=='actions')return;
    const curCoo=!disabledWords.has(word),nextIdle=idleDisabledWords.has(word);
    if(!curCoo&&!nextIdle){
      wordSubMemory.set(word,{coo:false,idle:true});
      disabledWords.add(word);idleDisabledWords.add(word);
    }else{
      if(nextIdle)idleDisabledWords.delete(word);else idleDisabledWords.add(word);
      wordSubMemory.set(word,{coo:curCoo,idle:nextIdle});
    }
    changed();paintTargets();paintSummary();
  };
  let listResize;
  function updatePaging(){
    previousPage.disabled=list.scrollTop<=1;
    nextPage.disabled=list.scrollTop+list.clientHeight>=list.scrollHeight-1;
  }
  if(studio){
    list.tabIndex=0;list.setAttribute('role','region');list.setAttribute('aria-label',t('原生资源列表','Native resource list'));
    previousPage.title=t('向上滚动一屏','Scroll up one screen');nextPage.title=t('向下滚动一屏','Scroll down one screen');
    previousPage.setAttribute('aria-label',previousPage.title);nextPage.setAttribute('aria-label',nextPage.title);
    const pageBy=direction=>{
      const gap=parseFloat(win.getComputedStyle(list).rowGap)||0;
      const row=(list.firstElementChild?.offsetHeight||44)+gap;
      list.scrollTop+=direction*Math.max(row,list.clientHeight-row);
      updatePaging();
    };
    previousPage.onclick=()=>pageBy(-1);nextPage.onclick=()=>pageBy(1);
    list.addEventListener('keydown', event => {
      if (event.key !== 'PageUp' && event.key !== 'PageDown') return;
      event.preventDefault();
      pageBy(event.key === 'PageUp' ? -1 : 1);
    });
    list.addEventListener('scroll',updatePaging,{passive:true});
    if(win.ResizeObserver){listResize=new win.ResizeObserver(updatePaging);listResize.observe(list);}
    const library=el('div','figure-resource-head');
    library.append(resourceTitle,resourceCount,previousPage,nextPage);
    right.append(library,wordGateWrap);
  }else right.append(wordGateWrap);
  if(studio){
    for(const [mode,title] of grabChoices){
      const button=el('button','l2d-btn quiet sm',title);
      button.type='button';
      button.dataset.grabMode=mode;
      button.onclick=()=>{
        if(!canEdit()||grabReaction.mode===mode)return;
        grabReaction.mode=mode;
        interactionWord=null;
        changed();paintTargets();paintResources(0);play();
      };
      grabModes.append(button);
    }
    right.append(grabModes);
  }
  const partConfigBox=el('div','figure-part-config');partConfigBox.hidden=true;
  right.append(partConfigBox,search,tabs,list,binding);
  const paintTargets=(scroll=left.scrollTop)=>{
    const focus=left.contains(doc.activeElement)?doc.activeElement:null;
    const focusKey=page==='wardrobe'?'wardrobeFocus':'targetWord';
    left.classList.toggle('l2d-wardrobe-nav',page==='wardrobe');
    left.replaceChildren();
    if(page==='wardrobe') paintWardrobeTargets();
    else if(page==='interaction'){
      left.append(el('h3',null,t('桌宠互动','Desktop interactions')));
      const grabState=grabReaction.mode==='fixed'&&grabReaction.word ? label(grabReaction.word)
        : grabReaction.mode==='random'&&grabReaction.pool.length ? t(grabReaction.pool.length+' 项',grabReaction.pool.length+' items')
        : t('原生反应','Original');
      for(const [type,title,status] of [
        ['click',t('单击','Click'),clickPool.size?t(clickPool.size+' 项',clickPool.size+' items'):t('沿用形象设置','Figure setting')],
        ['grab',t('拎起','Grab'),grabState],
      ]){
        const button=el('button','l2d-bind-target'+(interactionType===type?' selected':''));
        button.type='button';
        button.dataset.targetWord=type;
        button.setAttribute('aria-pressed',String(interactionType===type));
        button.append(el('span','figure-target-name',title),el('small','figure-target-state',status));
        button.onclick=()=>{
          if(!canEdit())return;
          activePickMode='';studio?.setPickTool?.(null);studio?.highlightPart?.(null);
          showEditorPane('resources');
          if(interactionType===type)return;
          interactionType=type;interactionWord=null;search.value='';
          syncControls();paintTargets();paintResources(0);play();
        };
        left.append(button);
      }
      const partHead=el('div','figure-parts-head');
      partHead.append(el('h3',null,t('触摸部位','Touch parts')));
      const partActions=el('div','figure-parts-actions');
      const finishActivePick=()=>{
        activePickMode='';
        studio?.setPickTool?.(null);
        paintTargets();paintResources();
      };
      const startMeshPick=(appendToPart=null)=>{
        if(!canEdit()||!studio)return;
        let currentTargetPart = appendToPart;
        activePickMode = currentTargetPart ? 'append-mesh' : 'new-mesh';
        ctx.ui?.toast?.(t('在角色身上悬停查看网格，点击可连续多选/取消多块网格，完成后点「完成点选」','Hover over the figure to inspect meshes; click to toggle multiple meshes, then click Done.'), 'ok');
        studio.setPickTool({
          mode:'mesh',
          onPicked(picked){
            if(!picked?.drawableId){ctx.ui?.toast?.(t('未点中可见网格，请点在角色立绘上重试','No visible mesh at that point.'),'bad');return;}
            if(currentTargetPart && currentTargetPart.kind==='mesh'){
              const exists = currentTargetPart.drawables.includes(picked.drawableId);
              if (exists && currentTargetPart.drawables.length > 1) {
                currentTargetPart.drawables = currentTargetPart.drawables.filter(d => d !== picked.drawableId);
              } else if (!exists && currentTargetPart.drawables.length < 24) {
                currentTargetPart.drawables.push(picked.drawableId);
              }
              if(picked.box)currentTargetPart.box=picked.box;
              studio.highlightPart(currentTargetPart);
              changed();paintTargets();paintResources();
              return;
            }
            let baseId=manualPartId('mesh_'+picked.drawableId, touchParts.length);
            const existingIds=new Set(touchParts.map(p=>p.id));
            let suffix=2;while(existingIds.has(baseId)){baseId=manualPartId('mesh_'+suffix++,touchParts.length);}
            const created={id:baseId,kind:'mesh',drawables:[picked.drawableId],...(picked.box?{box:picked.box}:{}),rawName:picked.drawableId,nameZh:'',nameEn:'',reportToCoo:false,pool:[]};
            touchParts.push(created);
            currentTargetPart = created;
            activePickMode = 'append-mesh';
            interactionType='part:'+created.id;interactionWord=null;
            studio.highlightPart(created);
            changed();paintTargets();paintResources(0);
          },
        });
        paintTargets();paintResources();
      };
      const startBoxDraw=(replacePart=null)=>{
        if(!canEdit())return;
        if(!studio){
          let baseId=manualPartId('area_'+(touchParts.length+1),touchParts.length);
          const existingIds=new Set(touchParts.map(p=>p.id));
          let suffix=2;while(existingIds.has(baseId)){baseId=manualPartId('area_'+suffix++,touchParts.length);}
          const created={id:baseId,kind:'box',box:[84,32,172,112],nameZh:'',nameEn:'',reportToCoo:false,pool:[]};
          touchParts.push(created);interactionType='part:'+created.id;changed();paintTargets();paintResources(0);return;
        }
        activePickMode=replacePart?'replace-box':'new-box';
        ctx.ui?.toast?.(t('请在中央预览画面按住鼠标拖出部位框选范围','Drag a rectangle over the desired body part on the preview'), 'ok');
        studio.setPickTool({
          mode:'box',
          onBox(box){
            activePickMode='';studio.setPickTool(null);
            const norm=[Math.min(box[0],box[2]),Math.min(box[1],box[3]),Math.max(box[0],box[2]),Math.max(box[1],box[3])].map(n=>Math.round(n*10)/10);
            if(norm[2]-norm[0]<4||norm[3]-norm[1]<4){ctx.ui?.toast?.(t('框选范围太小，请重新拖框','Selection too small. Drag a larger box.'),'bad');paintResources();return;}
            if(replacePart && replacePart.kind==='box'){
              replacePart.box=norm;studio.highlightPart(replacePart);changed();paintTargets();paintResources();return;
            }
            let baseId=manualPartId('box_'+(touchParts.length+1),touchParts.length);
            const existingIds=new Set(touchParts.map(p=>p.id));
            let suffix=2;while(existingIds.has(baseId)){baseId=manualPartId('box_'+suffix++,touchParts.length);}
            const created={id:baseId,kind:'box',box:norm,nameZh:'',nameEn:'',reportToCoo:false,pool:[]};
            touchParts.push(created);interactionType='part:'+created.id;interactionWord=null;
            studio.highlightPart(created);
            changed();paintTargets();paintResources(0);
            partConfigBox.querySelector('input[data-part-name-zh]')?.focus({preventScroll:true});
          },
        });
        paintTargets();paintResources();
      };
      if(studio){
        const isPickingMesh = activePickMode==='new-mesh' || activePickMode==='append-mesh';
        const pickMeshBtn=el('button','l2d-btn sm'+(isPickingMesh?' primary selected':''),isPickingMesh?t('✓ 完成点选','✓ Done picking'):t('＋ 点选网格','＋ Pick mesh'));
        pickMeshBtn.type='button';pickMeshBtn.dataset.partAdd='mesh';pickMeshBtn.disabled=!canEdit()||(!isPickingMesh&&touchParts.length>=32);
        pickMeshBtn.onclick=()=>isPickingMesh?finishActivePick():startMeshPick(null);
        const drawBoxBtn=el('button','l2d-btn sm'+(activePickMode==='new-box'?' selected':''),t('＋ 框选区域','＋ Draw box'));
        drawBoxBtn.type='button';drawBoxBtn.dataset.partAdd='box';drawBoxBtn.disabled=!canEdit()||touchParts.length>=32;
        drawBoxBtn.onclick=()=>activePickMode==='new-box'?(activePickMode='',studio.setPickTool(null),paintTargets(),paintResources()):startBoxDraw(null);
        partActions.append(pickMeshBtn,drawBoxBtn);
      }else{
        const addBoxBtn=el('button','l2d-btn sm',t('＋ 新建部位','＋ New part'));
        addBoxBtn.type='button';addBoxBtn.dataset.partAdd='box';addBoxBtn.disabled=!canEdit()||touchParts.length>=32;
        addBoxBtn.onclick=()=>startBoxDraw(null);
        partActions.append(addBoxBtn);
      }
      partHead.append(partActions);
      left.append(partHead);
      if(!touchParts.length){
        left.append(el('p','l2d-bind-note figure-parts-empty',t('模型未自带热区，可点选角色网格或框选新建部位。','No preset HitAreas. Pick a mesh or draw a box on the preview to add parts.')));
      }
      for(const part of touchParts){
        const targetKey='part:'+part.id;
        const selected=interactionType===targetKey;
        const displayTitle=part.nameZh?.trim()||part.nameEn?.trim()||(part.kind==='hitArea'?`${part.areaName}`:part.kind==='mesh'?`${part.rawName||part.drawables[0]}`:t('自定义框选','Custom area'));
        const cooTag=part.reportToCoo&&(part.nameZh?.trim()||part.nameEn?.trim())?t('报 Coo','Reports to Coo'):'';
        const poolTag=part.pool?.length?t(`${part.pool.length} 项`,`${part.pool.length} items`):'';
        const status=[cooTag,poolTag].filter(Boolean).join(' · ')||t('未启用','Inactive');
        const btn=el('button','l2d-bind-target'+(selected?' selected':''));
        btn.type='button';
        btn.dataset.targetWord=targetKey;
        btn.setAttribute('aria-pressed',String(selected));
        btn.append(el('span','figure-target-name',displayTitle),el('small','figure-target-state'+(cooTag?' is-bound':''),status));
        btn.onclick=()=>{
          if(!canEdit())return;
          activePickMode='';studio?.setPickTool?.(null);
          showEditorPane('resources');
          interactionType=targetKey;interactionWord=null;search.value='';
          studio?.highlightPart?.(part);
          syncControls();paintTargets();paintResources(0);play();
        };
        left.append(btn);
      }
      left._startMeshPick=startMeshPick;
      left._startBoxDraw=startBoxDraw;
    }
    else {
      for(const [key,title] of [['expressions',t('表情','Expressions')],['motions',t('动作','Motions')]]) {
        if(!data.words[key].length) continue;
        left.append(el('h3',null,title));
        for(const w of data.words[key]) {
          const b=el('button','l2d-bind-target'+(w===word?' selected':''));
          b.type='button';
          b.dataset.targetWord=w;
          b.setAttribute('aria-pressed',String(w===word));
          const current=bindings.filter(item=>item.word===w);
          const saved=(data.bindings||[]).filter(item=>item.word===w);
          const cooOff=disabledWords.has(w),idleOff=idleDisabledWords.has(w);
          const fullyDisabled=cooOff&&idleOff;
          const baseIdleList=data.idleDisabledWords??data.disabledWords??[];
          const edited=signature(current)!==signature(saved)||cooOff!==(data.disabledWords||[]).includes(w)||idleOff!==baseIdleList.includes(w);
          const gateTag=fullyDisabled?t('已停用','Disabled'):cooOff?t('仅待机','Idle only'):idleOff?t('仅 Coo','Coo only'):'';
          const status=gateTag||(edited?t('待保存','Unsaved')
            : current.length?t('已绑定 '+(1+(current[0].overlays?.length||0))+' 项','Bound'):t('通用','Generic'));
          const targetState=el('small','figure-target-state'+(edited?' figure-draft-state':current.length&&!fullyDisabled?' is-bound':''),status);
          b.classList.toggle('is-word-disabled',fullyDisabled);
          if(fullyDisabled&&edited)b.setAttribute('aria-label',label(w)+' · '+status+' · '+t('待保存','Unsaved'));
          b.append(el('span','figure-target-name',label(w)),targetState);
          b.onclick=()=>{
            if(!canEdit()||discardPrompt)return;
            word=w;resource=null;combinationError='';pendingCombination=null;
            paintTargets();paintResources();play();
          };
          left.append(b);
        }
      }
    }
    left.scrollTop=scroll;
    if(focus?.dataset[focusKey]) {
      [...left.querySelectorAll('button')].find(node=>node.dataset[focusKey]===focus.dataset[focusKey])?.focus({preventScroll:true});
    }
  };
  const currentIds=()=>{const b=bindings.find(b=>b.word===word);return b?[b.resource,...(b.overlays||[])]:[];};
  const outfitChannels=()=>new Set(groups.flatMap(g=>g.options.flatMap(o=>data.resources.find(r=>r.id===o.resource)?.channels||[])));
  function commitSelection(ids,release,nativeOnly=false){
    if(!canEdit()||discardPrompt)return;
    const primary=data.resources.find(r=>r.id===ids[0]);
    const overlays=primary?validateExpressionOverlays(data,primary.id,ids.slice(1)):[];
    const outfit=outfitChannels();
    if(!nativeOnly&&[...ids,release].some(id=>data.resources.find(r=>r.id===id)?.channels?.some(c=>outfit.has(c))))throw Error(primary?.kind==='motion'&&data.nativeMotionMode?t('与装扮共用参数。可选「完全使用动画」，或调整装扮绑定。','Shares controls with wardrobe. Choose Animation only or adjust the outfit.'):t('与已配置装扮共用参数，请先调整装扮绑定。','Shares controls with wardrobe. Adjust that binding first.'));
    if(primary?.kind==='motion')rawMode=false;
    bindings=bindings.filter(b=>b.word!==word);
    if(primary)bindings.push({word,resource:primary.id,...(overlays.length?{overlays}:{}),...(release?{release}:{}),...(nativeOnly?{nativeOnly:true}:{}),confidence:1,reason:'用户在动作编辑器中选择'});
    resource=null;combinationError='';pendingCombination=null;changed();paintTargets();paintResources();play();
  }
  function toggleEffect(item){
    if(!canEdit()||discardPrompt)return;
    const ids=currentIds(),current=data.resources.find(r=>r.id===ids[0]);
    try{if(current?.kind==='motion')throw Error(t('这个词条已绑定动作，可以改用该表情。','This target has a motion binding. You can replace it with this expression.'));commitSelection(ids.includes(item.id)?ids.filter(id=>id!==item.id):[...ids,item.id]);}
    catch(error){combinationError=error.message;pendingCombination=item;paintSelection();}
  }
  const paintSelection=()=>{
    syncPreviewControls();
    binding.classList.toggle('l2d-bind-combination',page==='actions');
    binding.classList.toggle('figure-wardrobe-selection',page==='wardrobe'&&!!studio);
    binding.classList.remove('has-motion-mode');
    if(page==='wardrobe'){paintWardrobeSelection();return;}
    if(page==='interaction'){
      const activePart=interactionType.startsWith('part:')?touchParts.find(p=>'part:'+p.id===interactionType):null;
      if(activePart){
        const displayName=activePart.nameZh?.trim()||activePart.nameEn?.trim();
        const cooNote=activePart.reportToCoo&&displayName
          ? t(`点按此部位时，Coo 将收到「碰在${displayName}上」。`,`Tapping this part tells Coo it was touched on “${displayName}”.`)
          : t('未开启向 Coo 报告，点按此部位仅触发本地反应池，不会把内部代号发给 Coo。','Reporting to Coo is off; tapping plays local reactions without sending raw IDs to Coo.');
        binding.replaceChildren(
          el('p','figure-interaction-summary',t(`部位反应池 · ${activePart.pool.length} 项`,`Part pool · ${activePart.pool.length} items`)),
          el('p','l2d-bind-note',cooNote),
        );
        paintSummary();return;
      }
      const grab=interactionType==='grab';
      const fixed=grab&&grabReaction.mode==='fixed';
      const count=grab?grabReaction.pool.length:clickPool.size;
      const title=fixed ? (grabReaction.word?label(grabReaction.word):t('未指定表情','No expression selected'))
        : grab&&grabReaction.mode==='native'?t('原生反应','Original reaction')
        : t('播放池 · '+count+' 项','Pool · '+count+' items');
      const detail=grab
        ? grabReaction.mode==='native'?t('拎起时沿用 Coo 原有表现。','Use the original Coo reaction when grabbed.')
          : t('拎起时选一次，松手后淡出。未选择时沿用原生反应。','Choose once per grab and fade out on release. Uses the original reaction when empty.')
        : t('未命中独立部位池时，单击随机播放一项；池为空时沿用形象单击设置。','Plays one random word when no per-part pool overrides it.');
      binding.replaceChildren(el('p','figure-interaction-summary',title),el('p','l2d-bind-note',detail));
      paintSummary();return;
    }
    binding.replaceChildren();const current=bindings.find(b=>b.word===word),ids=currentIds();
    const selectedResource=resource??data.resources.find(r=>r.id===current?.resource);
    const motion=selectedResource?.kind==='motion'&&selectedResource.classification!=='appearance'?selectedResource:null;
    const boundMotion=motion&&current?.resource===motion.id;
    const canUseMotion=resource&&motion&&!boundMotion;
    const caption=el('p','l2d-combination-title',label(word)+' · ');
    if(motion){
      const state=el('span','l2d-motion-state'+(boundMotion?' is-bound':''),boundMotion?t('已绑定','Bound'):t('待绑定','Unbound'));
      caption.append(state,' ',motion.title);
    }else caption.append(ids.length?t(`已选 ${ids.length} 个效果`,`${ids.length} effects`):t('通用表现','Generic behavior'));
    caption.title=caption.textContent;
    const chips=el('div','l2d-combination-chips');chips.setAttribute('aria-label',t('当前组合','Current combination'));
    const guidance=canUseMotion&&motion.classification==='pose'
      ? (motion.release?t('播完使用原生复位动作。','Plays the matching reset motion afterward.'):t('播完自动回到通用表现。','Returns to generic behavior automatically.'))
      : '';
    const warning=el('div','l2d-combination-warning',combinationError||guidance);warning.setAttribute('role','status');
    if(motion&&data.nativeMotionMode){
      binding.classList.add('has-motion-mode');
      const settings=el('div','l2d-motion-mode');
      const options=el('div','l2d-motion-options');
      const playbackLabel=t('安装后播放','Installed playback');
      options.setAttribute('role','group');
      options.setAttribute('aria-label',playbackLabel);
      const nativeOnly=(boundMotion?current.nativeOnly:auditionNativeOnly)===true;
      for(const [value,title] of [[false,t('叠加通用表现','Blend generic behavior')],[true,t('完全使用动画','Animation only')]]) {
        const button=el('button','l2d-btn sm',title);
        button.type='button';
        button.dataset.nativeOnly=String(value);
        button.setAttribute('aria-pressed',String(value===nativeOnly));
        button.disabled=!canEdit();
        button.onclick=()=>{
          if(!canEdit()||discardPrompt||value===nativeOnly)return;
          rawMode=false;
          if(canUseMotion){
            auditionNativeOnly=value;
            combinationError='';
            paintSelection();
            play();
          }else{
            try{commitSelection([motion.id],current.release,value);}
            catch(error){combinationError=error.message;paintSelection();}
          }
          binding.querySelector('[data-native-only="'+value+'"]')?.focus({preventScroll:true});
        };
        options.append(button);
      }
      settings.append(el('span','l2d-motion-mode-label',playbackLabel),options);
      chips.append(settings);
    }else{
      for(const id of ids){const item=data.resources.find(r=>r.id===id);const chip=el('button','l2d-btn quiet sm',`${item?.title||id} ×`);chip.type='button';chip.setAttribute('aria-label',t('移除 ','Remove ')+(item?.title||id));chip.disabled=!canEdit();chip.onclick=()=>{try{commitSelection(ids.filter(x=>x!==id),id===current.resource?undefined:current.release);}catch(e){combinationError=e.message;paintSelection();}};chips.append(chip);}
      if(!ids.length){
        const canCombine=data.words.expressions.includes(word)&&data.resources.some(r=>r.kind==='expression'&&r.classification!=='appearance');
        chips.append(el('span','l2d-bind-note',canCombine?t('点名称试播，勾选表情加入当前绑定。','Click a name to preview. Check an expression to add it.'):t('点动作名称试播，下方会显示绑定按钮。','Click a motion to preview it and show the bind button.')));
      }
    }
    const actions=el('div','l2d-combination-actions');
    const replacingMotion=pendingCombination&&data.resources.find(item=>item.id===current?.resource)?.kind==='motion';
    if(pendingCombination&&(replacingMotion||combinationError.includes('冲突'))){
      const replace=el('button','l2d-btn sm',replacingMotion?t('改用此表情','Use this expression'):t('替换冲突项','Replace conflicting effects'));
      replace.onclick=()=>{
        const item=pendingCombination;
        const keep=replacingMotion?[]:ids.filter(id=>{try{validateExpressionOverlays(data,id,[item.id]);return true;}catch{return false;}});
        try{commitSelection([...keep,item.id]);}catch(error){combinationError=error.message;paintSelection();}
      };
      actions.append(replace);
    }else if(canUseMotion){
      const use=el('button','l2d-btn primary l2d-use-motion',t('绑定到「'+label(word)+'」','Bind to “'+label(word)+'”'));
      use.type='button';
      use.disabled=!canEdit();
      use.onclick=()=>{
        if(!canEdit()||discardPrompt)return;
        try{
          commitSelection([motion.id],motion.release,auditionNativeOnly);
          const result=binding.querySelector('.l2d-combination-title');
          if(result){result.tabIndex=-1;result.focus({preventScroll:true});}
        }catch(error){combinationError=error.message;paintSelection();}
      };
      actions.append(use);
    }else if(resource&&!studio){
      const view=el('button','l2d-btn sm',t('结束单项试看','End audition'));view.disabled=!canEdit();view.onclick=()=>{resource=null;paintResources();play();};actions.append(view);
    }
    if(current){
      const restore=el('button','l2d-btn quiet sm',t('恢复通用','Use generic'));restore.disabled=!canEdit()||!current;restore.onclick=()=>{if(!discardPrompt)commitSelection([]);};actions.append(restore);
    }
    binding.append(caption,chips,warning,actions);paintSummary();
  };
  function renderPartConfig(part){
    partConfigBox.replaceChildren();
    partConfigBox.hidden=!part;
    if(!part)return;
    const sourceText=part.kind==='hitArea'
      ? t(`原画师热区标识：${part.areaName}`,`Model HitArea: ${part.areaName}`)
      : part.kind==='mesh'
      ? t(`已选模型网格（${part.drawables.length} 块）：${part.drawables.join('、')}`,`Selected meshes (${part.drawables.length}): ${part.drawables.join(', ')}`)
      : t(`自定义框选坐标：[${part.box.join(', ')}]`,`Custom box: [${part.box.join(', ')}]`);
    const topBar=el('div','figure-part-source-row');
    const sourceTag=el('span','figure-part-source-tag',sourceText);
    sourceTag.title=sourceText;
    topBar.append(sourceTag);
    const ops=el('div','figure-part-ops');
    if(studio && part.kind==='mesh'){
      const pickingThis = activePickMode === 'append-mesh';
      const addMesh=el('button','l2d-btn sm'+(pickingThis?' primary':''),pickingThis?t('✓ 完成点选','✓ Done'):t('＋ 增减网格','＋ Toggle meshes'));
      addMesh.type='button';addMesh.disabled=!canEdit();
      addMesh.onclick=()=>pickingThis?(activePickMode='',studio.setPickTool(null),paintTargets(),paintResources()):left._startMeshPick?.(part);
      ops.append(addMesh);
    }
    if(studio && part.kind==='box'){
      const redraw=el('button','l2d-btn sm',t('重新框选','Redraw box'));
      redraw.type='button';redraw.disabled=!canEdit();
      redraw.onclick=()=>left._startBoxDraw?.(part);
      ops.append(redraw);
    }
    const delBtn=el('button','l2d-btn sm danger',part.kind==='hitArea'?t('清空此项','Reset'):t('删除部位','Delete part'));
    delBtn.type='button';delBtn.disabled=!canEdit();
    delBtn.onclick=()=>{
      if(!canEdit())return;
      if(part.kind==='hitArea'){
        part.nameZh='';part.nameEn='';part.reportToCoo=false;part.pool=[];
      }else{
        touchParts=touchParts.filter(p=>p.id!==part.id);
        interactionType='click';
        studio?.highlightPart?.(null);
      }
      changed();paintTargets();paintResources(0);
    };
    ops.append(delBtn);
    topBar.append(ops);

    const fieldsRow=el('div','figure-part-fields');
    const zhLabel=el('label','figure-part-field');
    zhLabel.append(el('span','',t('传给 Coo 的部位含义','Meaning sent to Coo')));
    const zhInput=el('input','l2d-input');
    zhInput.dataset.partNameZh='true';
    zhInput.maxLength=40;
    zhInput.placeholder=t('如：右耳、呆毛、脸颊（留空不报）','e.g. Right ear, Cheek');
    zhInput.setAttribute('aria-label',t('传给 Coo 的部位含义','Meaning sent to Coo'));
    zhInput.value=part.nameZh||'';
    zhInput.disabled=!canEdit();
    zhLabel.append(zhInput);

    const enLabel=el('label','figure-part-field');
    enLabel.append(el('span','',t('英文名称（选填）','English name (optional)')));
    const enInput=el('input','l2d-input');
    enInput.dataset.partNameEn='true';
    enInput.maxLength=60;
    enInput.placeholder='e.g. Right ear';
    enInput.setAttribute('aria-label',t('部位英文名称','Part English name'));
    enInput.value=part.nameEn||'';
    enInput.disabled=!canEdit();
    enLabel.append(enInput);
    fieldsRow.append(zhLabel,enLabel);

    const reportRow=el('label','l2d-label-row figure-part-report-row');
    const reportToggle=el('input','l2d-switch');
    reportToggle.type='checkbox';
    reportToggle.setAttribute('role','switch');
    reportToggle.dataset.partReport='true';
    const syncReportState=()=>{
      const hasName=Boolean(zhInput.value.trim()||enInput.value.trim());
      reportToggle.disabled=!canEdit()||!hasName;
      reportToggle.checked=hasName&&Boolean(part.reportToCoo);
    };
    syncReportState();
    zhInput.oninput=()=>{
      const hadName=Boolean((part.nameZh||'').trim()||(part.nameEn||'').trim());
      part.nameZh=zhInput.value;
      const nowHasName=Boolean(zhInput.value.trim()||enInput.value.trim());
      if(!hadName&&nowHasName)part.reportToCoo=true;
      if(!nowHasName)part.reportToCoo=false;
      syncReportState();changed();paintTargets();paintSelection();
    };
    enInput.oninput=()=>{
      const hadName=Boolean((part.nameZh||'').trim()||(part.nameEn||'').trim());
      part.nameEn=enInput.value;
      const nowHasName=Boolean(zhInput.value.trim()||enInput.value.trim());
      if(!hadName&&nowHasName)part.reportToCoo=true;
      if(!nowHasName)part.reportToCoo=false;
      syncReportState();changed();paintTargets();paintSelection();
    };
    reportToggle.onchange=()=>{
      part.reportToCoo=reportToggle.checked&&Boolean(zhInput.value.trim()||enInput.value.trim());
      changed();paintTargets();paintSelection();
    };
    reportRow.append(el('span','l2d-label',t('向 Coo 报告此部位（触发「碰在…上」）','Report this part to Coo on touch')),reportToggle);
    let meshChipsRow = null;
    if (part.kind === 'mesh' && Array.isArray(part.drawables) && part.drawables.length > 0) {
      meshChipsRow = el('div', 'figure-mesh-chips');
      for (const dId of part.drawables) {
        const chip = el('span', 'figure-mesh-chip');
        chip.append(el('span', '', dId));
        if (part.drawables.length > 1) {
          const rm = el('button', 'figure-mesh-chip-rm', '×');
          rm.type = 'button';
          rm.title = t('移除此网格', 'Remove mesh');
          rm.disabled = !canEdit();
          rm.onclick = () => {
            part.drawables = part.drawables.filter(x => x !== dId);
            studio?.highlightPart?.(part);
            changed();paintTargets();paintResources();
          };
          chip.append(rm);
        }
        meshChipsRow.append(chip);
      }
    }
    if (meshChipsRow) partConfigBox.append(topBar, meshChipsRow, fieldsRow, reportRow);
    else partConfigBox.append(topBar, fieldsRow, reportRow);
  }
  function paintInteractionResources(scroll){
    const activePart=interactionType.startsWith('part:')?touchParts.find(p=>'part:'+p.id===interactionType):null;
    renderPartConfig(activePart);
    const grab=interactionType==='grab';
    const fixed=grab&&grabReaction.mode==='fixed';
    const available=!grab||grabReaction.mode!=='native';
    const q=search.value.trim().toLocaleLowerCase();
    const words=available?playableWords(grab).filter(w=>label(w).toLocaleLowerCase().includes(q)||w.includes(q)):[];
    grabModes.hidden=!grab;
    for(const button of grabModes.children)button.setAttribute('aria-pressed',String(button.dataset.grabMode===grabReaction.mode));
    resourceTitle.textContent=activePart
      ? t('部位设置与单击反应','Part meaning & click pool')
      : grab?t('拎起反应','Grab reaction'):t('单击播放池','Click pool');
    resourceTitle.title=resourceTitle.textContent;
    resourceCount.textContent=available?t(words.length+' 项',words.length+' items'):'';
    search.hidden=!available;
    list.setAttribute('aria-label',t('可播词条','Playable words'));
    for(const w of words){
      const current=bindings.find(b=>b.word===w);
      const item=data.resources.find(r=>r.id===current?.resource);
      const audition=interactionWord===w;
      const selected=activePart?activePart.pool.includes(w):grab?(fixed?grabReaction.word===w:grabReaction.pool.includes(w)):clickPool.has(w);
      const meta=item?.kind==='motion'?t('已绑动作','Bound motion')
        : item&&current.overlays?.length?t((current.overlays.length+1)+' 项组合',(current.overlays.length+1)+' effects')
        : item?t('已绑表情','Bound expression')
        : data.words.expressions.includes(w)?t('通用表情','Generic expression'):t('通用动作','Generic motion');
      const row=el('div','l2d-bind-resource-row'+(selected?' is-selected':'')+(audition?' is-audition':''));
      const name=el('button','l2d-bind-resource');
      name.type='button';
      name.dataset.interactionPreview=w;
      name.setAttribute('aria-label',t('试播 ','Preview ')+label(w));
      if(audition)name.setAttribute('aria-current','true');
      name.append(el('span','figure-resource-name',label(w)));
      if(audition)name.append(el('small','figure-resource-meta',t('试看中','Previewing')));
      name.append(el('span','figure-resource-detail',meta));
      name.onclick=()=>{
        if(!canEdit())return;
        const refocus=doc.activeElement===name;
        interactionWord=w;paintResources();play();
        if(refocus)list.querySelector('[data-interaction-preview="'+w+'"]')?.focus({preventScroll:true});
      };
      const check=el('input','l2d-bind-effect-check');
      check.type=fixed?'radio':'checkbox';
      if(fixed)check.name='figure-grab-expression';
      check.checked=selected;check.disabled=!canEdit();
      check.dataset.interactionPick=w;
      check.setAttribute('aria-label',(fixed?t('指定 ','Set '):t('加入播放池 ','Add to pool '))+label(w));
      check.onchange=()=>{
        if(!canEdit())return;
        if(activePart){
          activePart.pool=check.checked?[...new Set([...activePart.pool,w])]:activePart.pool.filter(word=>word!==w);
        } else if(fixed)grabReaction.word=w;
        else if(grab)grabReaction.pool=check.checked?[...grabReaction.pool,w]:grabReaction.pool.filter(word=>word!==w);
        else if(check.checked)clickPool.add(w);
        else clickPool.delete(w);
        changed();paintTargets();paintResources();
        list.querySelector('[data-interaction-pick="'+w+'"]')?.focus({preventScroll:true});
      };
      const hit=el('label','figure-check-hit');hit.append(check);
      row.append(name,hit);list.append(row);
    }
    if(!words.length)list.append(el('p','l2d-bind-empty',available
      ? t('没有匹配的可播词条','No matching playable words')
      : t('选「指定表情」或「随机反应池」即可使用动作页的表情。','Choose Fixed expression or Random pool to use expressions from Actions.')));
    list.scrollTop=scroll;
    paintSelection();updatePaging();
  }
  const paintResources=(scroll=list.scrollTop)=>{
    list.replaceChildren();
    if(page==='interaction'){paintInteractionResources(scroll);return;}
    partConfigBox.hidden=true;grabModes.hidden=true;search.hidden=false;
    list.setAttribute('aria-label',t('原生资源列表','Native resource list'));
    const q=search.value.trim().toLocaleLowerCase(),ids=currentIds();
    const saved = (data.bindings || []).find(item => item.word === word);
    const savedIds = new Set(saved ? [saved.resource, ...(saved.overlays || [])] : []);
    const activeGroup=page==='wardrobe'?groups.find(g=>g.id===groupId):null;
    const assignedResource=activeGroup?.options.find(o=>o.id===optionId)?.resource;
    const canCombine=page==='actions'&&data.words.expressions.includes(word);
    const combiningExpressions=canCombine&&ids.length>0&&data.resources.find(r=>r.id===ids[0])?.kind==='expression';
    const outfit=canCombine?outfitChannels():null;
    const selectedChannels=new Set(combiningExpressions?ids.flatMap(id=>data.resources.find(r=>r.id===id)?.channels||[]):[]);
    resourceTitle.textContent=activeGroup?t('为'+wardrobeGroupName(activeGroup)+'选资源','Resources for '+wardrobeGroupName(activeGroup)):page==='actions'?t('为「'+label(word)+'」选资源','Resources for '+label(word)):t('原生资源','Native resources');
    resourceTitle.title=resourceTitle.textContent;
    syncWordSwitch();
    const resources=data.resources.filter(r=>(page!=='wardrobe'||!r.wardrobeError)&&(filter==='all'||filter==='other'?filter!=='other'||r.classification==='appearance':r.kind===filter)&&(!q||r.title.toLocaleLowerCase().includes(q)||(typeof r.file==='string'&&r.file.toLocaleLowerCase().includes(q))));
    const titleCounts=new Map();
    if(studio)for(const item of data.resources)titleCounts.set(item.title,(titleCounts.get(item.title)||0)+1);
    for(const r of resources){
      const assigned=assignedResource===r.id;
      const audition=r.id===resource?.id&&!assigned;
      const blocked=audition&&activeGroup&&wardrobeConflict(r,activeGroup.id);
      const selected=page==='actions'&&ids.includes(r.id);
      const combinable=canCombine&&r.kind==='expression'&&r.classification!=='appearance';
      let constraint='',detail='',canReplace=false;
      if(combinable&&!selected){
        if(r.channels?.some(channel=>outfit.has(channel))){
          constraint=t('装扮冲突','Outfit conflict');
          detail=t('这个表情与已配置的装扮共用参数。','This expression shares parameters with a configured outfit.');
        }else if(combiningExpressions){
          try{validateExpressionOverlays(data,ids[0],[...ids.slice(1),r.id]);}
          catch(error){
            canReplace=error.message.includes('冲突');
            constraint=ids.length>=MAX_EXPRESSIONS?t('组合已满','Combination full'):canReplace?t('参数冲突','Parameter conflict'):t('无法组合','Cannot combine');
            detail=zh?error.message:constraint;
            if(canReplace)detail+='\n'+t('勾选可查看替换选项。','Check to see replacement options.');
          }
        }
      }
      const overlap=combinable&&!selected&&!constraint&&r.channels?.some(channel=>selectedChannels.has(channel));
      if(overlap)detail=t('与已选表情共用参数，仍可加入组合。','Shares parameters with selected expressions and can still be combined.');
      const rowHint=constraint||(overlap?t('参数重叠','Shared parameters'):'');
      const row=el('div','l2d-bind-resource-row');
      if(studio){row.classList.toggle('is-selected',selected);row.classList.toggle('is-audition',audition);row.classList.toggle('is-assigned',assigned);}
      const b=el('button','l2d-bind-resource'+(!studio&&(page==='actions'?selected:audition)?' selected':'')+(!studio&&audition?' audition':''));b.type='button';
      const duration=Number.isFinite(r.seconds)?t(r.seconds.toFixed(1)+' 秒',r.seconds.toFixed(1)+' s'):'';
      const kind=page==='wardrobe'?(r.kind==='expression'?t('外观状态','Appearance'):t('动作末帧','Final frame')):r.classification==='appearance'?t('仅试看','Preview only'):r.kind==='expression'?t('表情','Expression'):duration;
      const source=studio&&titleCounts.get(r.title)>1&&typeof r.file==='string'?r.file:'';
      b.title=[r.title,source,detail].filter(Boolean).join('\n');
      b.dataset.audition=r.id;
      if(audition)b.setAttribute('aria-current','true');
      const draft = selected && !savedIds.has(r.id);
      const boundLabel = draft ? t('待保存','Unsaved') : t('已绑定','Bound');
      const status = blocked ? t('参数冲突','Conflict')
        : [audition && t('试看中','Previewing'), (selected || assigned) && boundLabel].filter(Boolean).join(' · ');
      const statusClass = constraint ? 'l2d-bind-constraint' : draft ? 'figure-draft-state'
        : overlap ? 'l2d-bind-overlap' : studio && status ? 'figure-audition-label' : null;
      if(studio){
        const name=el('span','figure-resource-name',r.title);
        const meta=el('small','figure-resource-meta',page==='actions'&&r.kind==='motion'?duration:kind);
        const secondary=el('span','figure-resource-detail');
        const state=rowHint||status||(page==='actions'&&r.classification==='appearance'?t('仅试看','Preview only'):'');
        if(source)secondary.append(el('span','figure-resource-source',source));
        if(state)secondary.append(el('span','figure-resource-state'+(statusClass?' '+statusClass:''),state));
        b.append(name,meta,secondary);
      }else b.append(el('span',null,r.title),el('small',statusClass,rowHint||kind));
      b.onclick=()=>{
        const refocus=studio&&doc.activeElement===b;
        if(page==='actions'&&resource?.id!==r.id)auditionNativeOnly=bindings.some(item=>item.word===word&&item.resource===r.id&&item.nativeOnly);
        resource=r;combinationError='';pendingCombination=null;paintResources();play();
        if(refocus)[...list.querySelectorAll('[data-audition]')].find(node=>node.dataset.audition===r.id)?.focus({preventScroll:true});
      };
      row.append(b);
      if(combinable){
        const check=el('input','l2d-bind-effect-check');check.type='checkbox';check.checked=selected;check.disabled=!canEdit()||!!constraint&&!canReplace;check.dataset.resource=r.id;check.setAttribute('aria-label',t('组合：','Combine: ')+r.title);
        if(rowHint){check.setAttribute('aria-label',`${check.getAttribute('aria-label')} · ${rowHint}`);check.title=detail;}
        check.onchange=()=>{toggleEffect(r);const next=[...list.querySelectorAll('input')].find(n=>n.dataset.resource===r.id);if(next){next.checked=currentIds().includes(r.id);next.focus({preventScroll:true});}};
        if(studio){const hit=el('label','figure-check-hit');hit.append(check);row.append(hit);}
        else row.append(check);
      }list.append(row);
    }
    if(!resources.length)list.append(el('p','l2d-bind-empty',t('没有匹配的资源','No matching resources')));
    list.scrollTop=scroll;
    resourceCount.textContent=t(`${resources.length} 项`,`${resources.length} items`);
    paintSelection();
    updatePaging();
  };
  function paintSummary(){
    const used=groups.filter(g=>g.options.length).length,total=groups.length||3;
    const disabled=disabledWords.size ? t(` · ${disabledWords.size} 项停用`,` · ${disabledWords.size} disabled`) : '';
    summary.textContent=t(`${bindings.length} 项绑定${disabled} · 外观 ${used}/${total} 栏 · 保存后从卡片安装`,
      `${bindings.length} bindings${disabled} · ${used}/${total} appearance slots · save then install`);
  }
  function wardrobeConflict(r,id){
    const ids=[...bindings.filter(b=>!b.nativeOnly).flatMap(bindingResourceIds),...groups.filter(g=>g.id!==id).flatMap(g=>g.options.map(o=>o.resource))];
    const used=new Set(ids.flatMap(id=>data.resources.find(r=>r.id===id)?.channels||[]));return (r?.channels||[]).some(c=>used.has(c));
  }
  function wardrobeGroupName(group) {
    return zh ? group.name : group.en || WARDROBE_SLOTS.find(slot=>slot.slot===group.slot)?.en || group.name;
  }
  function wardrobePickName(group) {
    return group.options.find(option=>option.id===picks[group.id])?.name || t('默认','Default');
  }
  function selectWardrobeOption(group,id) {
    groupId=group.id;
    optionId=id;
    optionNameDraft=null;
    const resourceId=group.options.find(option=>option.id===id)?.resource;
    resource=data.resources.find(item=>item.id===resourceId)||null;
  }
  function refreshWardrobe() {
    paintTargets();
    paintResources();
    sendWardrobe();
  }
  function paintWardrobeTargets(){
    const navigation=el('div','l2d-wardrobe-groups');
    navigation.setAttribute('role','group');
    navigation.setAttribute('aria-label',t('装扮分组','Appearance groups'));
    left.append(navigation);
    for(const g of groups){
      const title=wardrobeGroupName(g),pick=wardrobePickName(g),active=g.id===groupId;
      const row=el('div','l2d-bind-grow'+(g.custom?' is-custom':''));
      const header=el('button','l2d-bind-group'+(active?' selected':''));
      header.type='button';
      header.dataset.wardrobeFocus='group-'+g.id;
      header.setAttribute('aria-pressed',String(active));
      header.setAttribute('aria-label',t(`${title}，预览 ${pick}`,`${title}, previewing ${pick}`));
      header.title=header.getAttribute('aria-label');
      header.disabled=!canEdit();
      header.append(el('span','l2d-wardrobe-group-name',title),el('small','l2d-wardrobe-group-pick',pick));
      header.onclick=()=>{
        if(active||!canEdit()||discardPrompt)return;
        selectWardrobeOption(g,picks[g.id]||'default');
        refreshWardrobe();
      };
      row.append(header);
      if(g.custom){
        const del=el('button','l2d-bind-groupdel','×');del.type='button';del.title=t('删除分组','Delete group');del.setAttribute('aria-label',t('删除分组 '+g.name,'Delete group '+g.name));
        del.onclick=async event=>{
          event.stopPropagation();
          if(!canEdit()||discardPrompt)return;
          discardPrompt=bindingDiscardPrompt(modal,zh,{
            title:t('删除分组？','Delete group?'),
            body:t(`「${g.name}」以及它的所有选项都会被移除。`,`“${g.name}” and all its options will be removed.`),
            cancel:t('保留','Keep'),accept:t('删除','Delete'),
          });
          const accepted=await discardPrompt.result;discardPrompt=null;
          if(!accepted||!alive()||!canEdit())return;
          groups=groups.filter(x=>x.id!==g.id);delete picks[g.id];
          if(groupId===g.id&&groups[0])selectWardrobeOption(groups[0],picks[groups[0].id]||'default');
          changed();refreshWardrobe();
        };
        row.append(del);
      }
      navigation.append(row);
    }
    const group=groups.find(g=>g.id===groupId);
    if(!group)return;
    const title=wardrobeGroupName(group);
    const options=el('section','l2d-wardrobe-options');
    const optionTitle=t(`${title}选项`,`${title} options`);
    options.setAttribute('aria-label',optionTitle);
    options.append(el('h3','l2d-wardrobe-heading',optionTitle));
    for(const option of [{id:'default',name:t('默认','Default')},...group.options]){
      const chosen=(picks[group.id]||'default')===option.id;
      const button=el('button','l2d-bind-target l2d-wardrobe-option');
      button.type='button';
      button.dataset.wardrobeFocus='option-'+group.id+'-'+option.id;
      button.setAttribute('aria-label',title+'：'+option.name);
      button.setAttribute('aria-pressed',String(chosen));
      button.disabled=!canEdit();
      const indicator=el('span','l2d-wardrobe-radio');
      indicator.setAttribute('aria-hidden','true');
      button.append(indicator,el('span','l2d-wardrobe-option-name',option.name));
      if(chosen)button.append(el('small','l2d-wardrobe-preview-label',t('预览中','Preview')));
      button.title=option.name;
      button.onclick=()=>{
        if(!canEdit()||discardPrompt)return;
        selectWardrobeOption(group,option.id);
        picks[group.id]=option.id;
        refreshWardrobe();
      };
      options.append(button);
    }
    const add=el('button','l2d-btn quiet sm l2d-wardrobe-add',t('＋ 新选项','＋ New option'));
    add.type='button';
    add.dataset.wardrobeFocus='add-'+group.id;
    add.setAttribute('aria-pressed',String(optionId===null));
    add.setAttribute('aria-label',t(`为${title}新建选项`,`Add an option to ${title}`));
    add.disabled=!canEdit()||group.options.length>=16;
    add.onclick=()=>{
      if(!canEdit()||discardPrompt)return;
      selectWardrobeOption(group,null);
      refreshWardrobe();
    };
    options.append(add);
    left.append(options);

    const activeGroups = groups.filter(g => g.options.length > 0);
    const presetSec = el('section', 'l2d-wardrobe-presets');
    presetSec.setAttribute('aria-label', t('套装预设', 'Outfit presets'));
    presetSec.append(el('h3', 'l2d-wardrobe-heading', t('套装预设（一键换整套）', 'Outfit presets')));
    if (!activeGroups.length) {
      presetSec.append(el('p', 'l2d-bind-note', t('先为上方任意分组添加选项，即可将多栏装扮组合存为套装预设。', 'Add options to at least one group above to save multi-slot outfit presets.')));
    } else {
      for (const pr of presets) {
        const matchesCurrent = activeGroups.every(g => (picks[g.id] || 'default') === (pr.pick?.[g.id] || 'default'));
        const row = el('div', 'l2d-preset-row' + (matchesCurrent ? ' is-active' : ''));
        const applyBtn = el('button', 'l2d-bind-target l2d-preset-apply' + (matchesCurrent ? ' selected' : ''));
        applyBtn.type = 'button';
        applyBtn.disabled = !canEdit();
        applyBtn.dataset.presetId = pr.id;
        applyBtn.append(
          el('span', 'l2d-wardrobe-option-name', pr.nameZh || pr.nameEn || pr.id),
          ...(matchesCurrent ? [el('small', 'l2d-wardrobe-preview-label', t('当前搭配', 'Active'))] : []),
        );
        applyBtn.onclick = () => {
          if (!canEdit()) return;
          for (const g of groups) {
            picks[g.id] = g.options.some(o => o.id === pr.pick?.[g.id]) ? pr.pick[g.id] : 'default';
          }
          if (group) selectWardrobeOption(group, picks[group.id] || 'default');
          refreshWardrobe();
        };
        const updateBtn = el('button', 'l2d-btn quiet sm l2d-preset-update', '↻');
        updateBtn.type = 'button';
        updateBtn.title = t('将当前预览搭配覆盖保存到此预设', 'Overwrite preset with current outfit');
        updateBtn.disabled = !canEdit() || matchesCurrent;
        updateBtn.onclick = () => {
          if (!canEdit()) return;
          pr.pick = Object.fromEntries(activeGroups.map(g => [g.id, picks[g.id] || 'default']));
          changed();
          refreshWardrobe();
        };
        const delPr = el('button', 'l2d-preset-del', '×');
        delPr.type = 'button';
        delPr.title = t('删除套装预设', 'Delete preset');
        delPr.disabled = !canEdit();
        delPr.onclick = () => {
          if (!canEdit()) return;
          presets = presets.filter(x => x.id !== pr.id);
          changed();
          refreshWardrobe();
        };
        row.append(applyBtn, updateBtn, delPr);
        presetSec.append(row);
      }
      const addRow = el('div', 'l2d-preset-add-row');
      const pInput = el('input', 'l2d-input');
      pInput.maxLength = 36;
      pInput.placeholder = t('套装名（如：常服）', 'Preset name');
      pInput.setAttribute('aria-label', t('新套装预设名称', 'New preset name'));
      pInput.value = presetNameDraft;
      pInput.disabled = !canEdit() || presets.length >= 24;
      const savePrBtn = el('button', 'l2d-btn sm primary', t('＋ 存预设', '＋ Save'));
      savePrBtn.type = 'button';
      savePrBtn.dataset.presetSave = 'true';
      const syncSavePr = () => { savePrBtn.disabled = !canEdit() || !pInput.value.trim() || presets.length >= 24; };
      syncSavePr();
      pInput.oninput = () => { presetNameDraft = pInput.value; syncSavePr(); };
      savePrBtn.onclick = () => {
        const nm = pInput.value.trim();
        if (!nm || !canEdit() || presets.length >= 24) return;
        let pid = 'preset-' + (presets.length + 1);
        const existing = new Set(presets.map(x => x.id));
        let seq = 2;
        while (existing.has(pid)) pid = `preset-${presets.length + seq++}`;
        presets.push({
          id: pid,
          nameZh: nm,
          nameEn: nm,
          pick: Object.fromEntries(activeGroups.map(g => [g.id, picks[g.id] || 'default'])),
        });
        presetNameDraft = '';
        changed();
        refreshWardrobe();
      };
      addRow.append(pInput, savePrBtn);
      presetSec.append(addRow);
    }
    left.append(presetSec);
  }
  function paintWardrobeSelection(){
    binding.replaceChildren();const g=groups.find(g=>g.id===groupId);paintSummary();
    if(!g){binding.append(el('p',null,t('在左侧选择装扮、部件或配饰','Choose Outfit, Parts or Accessories on the left')));return;}
    const current=g.options.find(o=>o.id===optionId);
    const caption=el('p','l2d-wardrobe-destination',wardrobeGroupName(g)+' · '+(current?t(`编辑「${current.name}」`,`Edit ${current.name}`):t('新选项','New option')));
    caption.title=caption.textContent;
    binding.append(caption);
    const name=el('input','l2d-input');
    name.value=optionNameDraft ?? current?.name ?? resource?.title ?? '';
    name.maxLength=60;
    name.placeholder=t('选项名称','Option name');
    name.setAttribute('aria-label',t('装扮选项名称','Wardrobe option name'));
    binding.append(name);
    const conflict=resource&&wardrobeConflict(resource,g.id);
    const actions=studio?el('div','figure-wardrobe-actions'):binding;
    if(!studio&&conflict)binding.append(el('p','l2d-bind-warning',t('与动作或其他装扮组共用参数，请调整绑定。','Shares controls with actions or another wardrobe group.')));
    const add=el('button','l2d-btn primary',current?t('保存选项','Update option'):t('添加选项','Add option'));
    const canAdd=()=>canEdit()&&resource&&!resource.wardrobeError&&!conflict&&!!name.value.trim()&&(!!current||g.options.length<16);
    add.disabled=!canAdd();
    name.oninput=()=>{optionNameDraft=name.value;add.disabled=!canAdd();};
    add.onclick=()=>{
      if(!canAdd()||discardPrompt)return;
      const option={id:current?.id||uid('v'),name:name.value.trim(),resource:resource.id};
      if(current)g.options=g.options.map(item=>item.id===option.id?option:item);
      else g.options.push(option);
      picks[g.id]=option.id;
      selectWardrobeOption(g,option.id);
      changed();
      refreshWardrobe();
    };
    actions.append(add);
    if(current){
      const remove=el('button','l2d-btn quiet',t('移除选项','Remove option'));
      remove.disabled=!canEdit();
      remove.onclick=()=>{
        if(!canEdit()||discardPrompt)return;
        g.options=g.options.filter(o=>o.id!==current.id);
        picks[g.id]='default';
        selectWardrobeOption(g,'default');
        changed();
        refreshWardrobe();
      };
      actions.append(remove);
    }
    if(studio)binding.append(actions,el('p','l2d-bind-warning',conflict?t('与动作或其他装扮共用参数。','Shares controls with another binding.'):''));
    else binding.append(el('p','l2d-bind-note',t('每组可选一个选项。保存并安装后可在 Coo 装扮页切换。','Pick one option per group. Save and install to switch them in Coo.')));
  }
  const editorPages=[['actions',t('动作','Actions')],['wardrobe',t('装扮','Wardrobe')]];
  if(studio)editorPages.push(['interaction',t('互动','Interaction')]);
  for(const [id,title]of editorPages){
    const b=el('button','l2d-btn quiet sm',title);b.setAttribute('role','tab');b.setAttribute('aria-selected',String(page===id));b.onclick=()=>{
      if(!data||saving||discardPrompt||page===id)return;pageState[page]={resource,filter,search:search.value,scroll:list.scrollTop,targetScroll:left.scrollTop,nativeOnly:auditionNativeOnly};page=id;combinationError='';pendingCombination=null;({resource,filter,nativeOnly:auditionNativeOnly}=pageState[id]);search.value=pageState[id].search;for(const n of pages.children)n.setAttribute('aria-selected',String(n===b));
      if(page==='wardrobe'&&!groupId)groupId=groups[0]?.id||null;for(const n of tabs.children)n.classList.toggle('selected',n.dataset.filter===filter);syncControls();paintTargets(pageState[id].targetScroll);paintResources(pageState[id].scroll);play();
    };pages.append(b);
  }
  for(const [value,title]of [['all',t('全部','All')],['expression',t('表情','Faces')],['motion',t('动作','Motions')],['other',t('其他','Other')]]){
    const b=el('button','l2d-btn quiet sm',title);b.dataset.filter=value;b.onclick=()=>{if(!data)return;filter=value;for(const n of tabs.children)n.classList.toggle('selected',n===b);paintResources(0);};tabs.append(b);
  }tabs.firstChild.classList.add('selected');search.oninput=()=>{if(data)paintResources(0);};
  restoreAll.onclick=async()=>{
    if(!canEdit()||discardPrompt)return;
    if(page==='wardrobe'){picks={};resource=null;optionId='default';optionNameDraft=null;refreshWardrobe();return;}
    if(page==='interaction'){
      const activePart=interactionType.startsWith('part:')?touchParts.find(p=>'part:'+p.id===interactionType):null;
      if(activePart)activePart.pool=[];
      else if(interactionType==='click')clickPool.clear();
      else if(grabReaction.mode==='fixed')delete grabReaction.word;
      else grabReaction.pool=[];
      changed();paintTargets();paintResources();return;
    }
    if(!bindings.length)return;
    discardPrompt=bindingDiscardPrompt(modal,zh,{title:t('全部恢复通用？','Reset all bindings?'),body:t('清空当前绑定，保留原生资源。点击保存后生效。','Clear all bindings and keep native resources. Save to apply.'),cancel:t('保留绑定','Keep bindings'),accept:t('全部恢复','Reset all')});
    const accepted=await discardPrompt.result;discardPrompt=null;if(!accepted||!alive()||!canEdit())return;
    bindings=[];resource=null;combinationError='';pendingCombination=null;rawMode=!!studio;changed();paintTargets();paintResources();play();
  };
  const askGroup=()=>new Promise(resolve=>{
    const form=el('form','l2d-group-form');
    const nameLabel=el('label','l2d-group-field');
    const name=el('input','l2d-input');
    name.placeholder=t('例如发型','e.g. Hair');name.maxLength=24;name.required=true;
    nameLabel.append(el('span','l2d-group-field-title',t('分组名称','Group name')),name);
    const englishLabel=el('label','l2d-group-field');
    const englishTitle=el('span','l2d-group-field-title',t('英文名称','English name'));
    englishTitle.append(el('span','l2d-group-optional',t('选填','Optional')));
    const english=el('input','l2d-input');
    english.placeholder='e.g. Hair';english.maxLength=24;english.lang='en';
    englishLabel.append(englishTitle,english);
    const actions=el('div','l2d-group-actions');
    const cancelBtn=el('button','l2d-btn',t('取消','Cancel')),okBtn=el('button','l2d-btn primary',t('创建分组','Create group'));
    cancelBtn.type='button';okBtn.type='submit';okBtn.disabled=true;
    actions.append(cancelBtn,okBtn);
    form.append(nameLabel,englishLabel,actions);
    let value=null;
    const popup=openFigureDialog(modal,t('新建分组','New group'),form,{
      closeLabel:t('关闭新建分组','Close new group'),
      variant:'l2d-group-modal',
      onClose(){closeGroupDialog=undefined;resolve(value);},
    });
    closeGroupDialog=popup.dispose;
    cancelBtn.onclick=popup.dispose;
    name.oninput=()=>{okBtn.disabled=!name.value.trim();};
    form.onsubmit=event=>{
      event.preventDefault();
      if(!name.value.trim())return;
      value={name:name.value.trim(),en:english.value.trim()};
      popup.dispose();
    };
    name.focus({preventScroll:true});
  });
  newGroup.onclick=async()=>{
    if(page!=='wardrobe'||!canEdit()||discardPrompt||closeGroupDialog)return;
    const value=await askGroup();
    if(!value||!alive()||!canEdit())return;
    const group={id:uid('g'),custom:true,name:value.name,...(value.en?{en:value.en}:{}),options:[]};
    groups.push(group);selectWardrobeOption(group,null);
    changed();refreshWardrobe();
    const entry=left.querySelector('.l2d-bind-group.selected');
    if(entry){
      const row=entry.getBoundingClientRect(),viewport=left.getBoundingClientRect();
      if(row.bottom>viewport.bottom)left.scrollTop+=row.bottom-viewport.bottom;
    }
  };
  skipImages.onclick=async()=>{
    if(!saving||skippingImages)return;
    const sequence=saveSequence;skippingImages=true;syncControls();
    try{
      await ctx.invoke('manualSkipImages',[data.token]);
      if(alive()&&saving&&sequence===saveSequence)hint.textContent=t('已跳过图片，继续保存绑定…','Skipping images and saving bindings…');
    }catch(error){
      if(alive()&&saving&&sequence===saveSequence){
        skippingImages=false;syncControls();
        hint.textContent=t('暂未跳过图片。','Could not skip images. ')+String(error.message||error);
      }
    }
  };
  save.onclick=async()=>{
    if(!canSave()||discardPrompt)return;
    if(gallery.getAttribute('aria-busy')==='true')retry.hidden=false;
    stopPreviewUpdates();saveSequence++;saving=true;saveStage=-1;syncControls();paintSelection();hint.textContent=t('保存并打包…','Saving & packing…');skipImages.focus();
    try{
      const playableSet=new Set(playableWords());
      const partsPayload=activeSavedTouchParts(playableSet);
      const sortedDisabled=[...disabledWords].sort();
      const sortedIdleDisabled=[...idleDisabledWords].sort();
      const hasPartsArg=partsPayload.length>0||(data.touchParts&&data.touchParts.length>0);
      const hasPresetsArg=presets.length>0||(data.presets&&data.presets.length>0);
      const hasIdleArg=JSON.stringify(sortedIdleDisabled)!==JSON.stringify(sortedDisabled)||data.idleDisabledWords!==undefined;
      const saveArgs=[
        data.token,structuredClone(bindings),structuredClone(groups),sortedDisabled,[...clickPool].sort(),grabReaction,
        ...(hasPartsArg||hasPresetsArg||hasIdleArg?[partsPayload]:[]),
        ...(hasPresetsArg||hasIdleArg?[structuredClone(presets)]:[]),
        ...(hasIdleArg?[sortedIdleDisabled]:[]),
      ];
      const request=ctx.invoke('manualSave',saveArgs);
      void pollSaveProgress(saveSequence);
      const result=await request;dirty=false;release();
      const saved=t('绑定已保存，可从卡片安装','Bindings saved. Install from the pack card.');
      if(result?.warn)ctx.ui.toast(saved+' · '+result.warn);
      else ctx.ui.toast(saved,'ok');
      try{await onSaved?.(result);}catch{ctx.ui.toast(t('绑定已保存，模型包列表刷新失败，请稍后重新打开页面','Bindings saved; the pack list could not refresh. Reopen the page later.'),'bad');}
    }
    catch(error){if(alive()){const message=String(error.message||error);if(sessionError(message))expireSession(message);else hint.textContent=message;ctx.ui.toast(message,'bad');}}
    finally{win.clearTimeout(saveProgressTimer);saving=false;skippingImages=false;if(alive()){syncControls();paintSelection();}}
  };
  retry.onclick=play;
  syncControls();
  try{
    data=await ctx.invoke(method,requestedToken?[...args,requestedToken]:args);
    resolution.value=String(data.previewSize);
    if(resolution.selectedIndex<0)resolution.selectedIndex=0;
    if(data.token!==requestedToken)ctx.notifyOnUnmount?.('manualClose',[data.token]);
    if(!alive()){if(!ctx.signal?.aborted)ctx.invoke('manualClose',[data.token]).catch(()=>{});return {get closed(){return closed;},dispose:release};}
    data.wardrobe=fixedWardrobeGroups(data.wardrobe||[]).map((g,i)=>({...g,...(i>=3?{custom:true}:{})}));
    bindings=structuredClone(data.draft?.bindings??data.bindings??[]);
    groups=structuredClone(data.draft?.wardrobe??data.wardrobe);
    presets=structuredClone(data.draft?.presets??data.presets??[]);
    disabledWords=new Set(data.draft?.disabledWords??data.disabledWords??[]);
    idleDisabledWords=new Set(data.draft?.idleDisabledWords??data.idleDisabledWords??data.draft?.disabledWords??data.disabledWords??[]);
    clickPool=new Set(data.draft?.clickPool??data.clickPool??[]);
    grabReaction=structuredClone(data.draft?.grabReaction??data.grabReaction??{mode:'native',pool:[]});
    const rawSavedParts=structuredClone(data.draft?.touchParts??data.touchParts??[]);
    const savedByArea=new Map(rawSavedParts.filter(p=>p?.kind==='hitArea').map(p=>[p.areaName,p]));
    const mergedParts=[];
    for(const [idx,area] of (data.hitAreas||[]).entries()){
      const existing=savedByArea.get(area.areaName);
      if(existing){mergedParts.push({...existing,pool:[...(existing.pool||[])]});savedByArea.delete(area.areaName);}
      else{
        let pid=manualPartId(area.areaName,idx);
        const used=new Set(mergedParts.map(p=>p.id));
        let n=2;while(used.has(pid)){pid=manualPartId(area.areaName+'_'+n++,idx);}
        mergedParts.push({id:pid,kind:'hitArea',areaName:area.areaName,rawName:area.areaName,nameZh:'',nameEn:'',reportToCoo:false,pool:[]});
      }
    }
    for(const p of rawSavedParts){
      if(p?.kind==='hitArea'&&!savedByArea.has(p.areaName))continue;
      mergedParts.push({...p,pool:[...(p.pool||[])]});
    }
    touchParts=mergedParts;
    changed();heading.querySelector('.l2d-modal-sub').textContent=data.title;paintTargets();paintResources();
    if(data.truncated||data.warnings?.length)right.prepend(el('p','l2d-bind-empty',t('部分资源未能读取，列表可能不完整','Some resources could not be read; the list may be incomplete')));
    if(data.truncated)hint.textContent=t('资源扫描不完整，请核对模型内容','Resource scan is incomplete; check the model');
    if(!studio)leaseTimer=win.setInterval(()=>{if(alive()&&sessionValid)ctx.invoke('manualKeepAlive',[data.token]).catch(error=>{const message=String(error.message||error);if(alive()&&sessionError(message))expireSession(message);});},60000);
    loadPreview();
  }catch(error){if(alive())hint.textContent=String(error.message||error);}
  return {
    get closed(){return closed;},
    dispose(){leave?.dispose?.();release();},
    setConnection(online,message){
      if(closed||online===connected)return;
      connected=online;
      if(!online){stopPreviewUpdates();hint.textContent=message;}
      syncControls();paintResources();
      if(online&&!saving)play();
    },
  };
}
