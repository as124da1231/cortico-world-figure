/**
 * BongoCat 专属原生管理弹窗。
 * 通过 scripts/build-webui.mjs 与 client.js 同作用域拼接，复用与人形编辑弹窗一致的分页、栅格与交互规范。
 */

async function openBongoManagerDialog({
  ctx, doc, el, t, zh, build, accessibleModal, setBusy, onSaved, onCloseModal,
}) {
  const d = await ctx.invoke('bongoDetail', [build.id]).catch(() => null);
  if (!d) {
    ctx.ui.toast(t('读取 BongoCat 配置失败', 'Could not read BongoCat configuration'), 'bad');
    return null;
  }

  const modal = el('dialog', 'l2d-modal l2d-profile-modal l2d-bongo-modal');
  accessibleModal(modal, t('管理 BongoCat', 'Manage BongoCat'));
  const card = el('div', 'l2d-modal-card');

  const head = el('div', 'l2d-modal-head');
  const heading = el('div', 'l2d-modal-heading');
  const modeBadge = d.modeLabelZh ? ` · ${d.modeLabelZh}` : '';
  const mverTag = d.isMver ? t(' · Mver 转换', ' · Mver') : '';
  heading.append(
    el('div', 'l2d-modal-title', t(`管理 BongoCat${modeBadge}${mverTag}`, `Manage BongoCat${mverTag}`)),
    el('div', 'l2d-modal-sub', (zh ? d.nameZh || d.nameEn : d.nameEn || d.nameZh) || build.id),
  );
  const closeBtn = el('button', 'l2d-btn quiet l2d-modal-close', '×');
  closeBtn.type = 'button';
  closeBtn.setAttribute('aria-label', t('关闭管理', 'Close manager'));
  head.append(heading, closeBtn);
  card.append(head);

  const settings = structuredClone(d.settings);
  const clickSet = new Set(settings.clickPool || []);
  const motionItems = structuredClone(d.actions?.motions ?? []);
  const exprItems = structuredClone(d.actions?.expressions ?? []);

  // ---------------- Tab 1: 资料与位置 ----------------
  const placePane = el('div', 'l2d-edit-info');
  const idBox = el('div', 'l2d-profile-identity');

  const nameWrap = el('div', 'l2d-field');
  const nameLabel = el('label', 'l2d-label', t('名字', 'Name'));
  const nameInput = doc.createElement('input');
  nameInput.id = 'l2d-bongo-name';
  nameLabel.htmlFor = nameInput.id;
  nameInput.className = 'l2d-input';
  nameInput.maxLength = 120;
  nameInput.value = (zh ? d.nameZh || d.nameEn : d.nameEn || d.nameZh) || '';
  nameWrap.append(nameLabel, nameInput);

  const aboutWrap = el('div', 'l2d-field');
  const aboutLabel = el('label', 'l2d-label', t('一句话', 'About'));
  const aboutInput = doc.createElement('textarea');
  aboutInput.id = 'l2d-bongo-about';
  aboutLabel.htmlFor = aboutInput.id;
  aboutInput.className = 'l2d-input';
  aboutInput.rows = 2;
  aboutInput.maxLength = 1000;
  aboutInput.value = (zh ? d.aboutZh ?? d.aboutEn : d.aboutEn ?? d.aboutZh) || '';
  aboutWrap.append(aboutLabel, aboutInput);

  idBox.append(nameWrap, aboutWrap);
  placePane.append(idBox);

  const placeSec = el('section', 'l2d-profile-section l2d-profile-placement');
  const pField = el('fieldset', 'l2d-effect-sizes l2d-placement-mode');
  const pChoices = el('div', 'l2d-effect-size-choices');
  const pHelp = el('p', 'l2d-hint');
  pHelp.id = 'l2d-bongo-placement-help';
  pField.setAttribute('aria-describedby', pHelp.id);
  for (const [val, label, detail] of [
    ['pin', t('定点挂件', 'Pinned spot'), t('拖到屏幕任意位置松手即稳稳停住（桌搭推荐）。', 'Stays wherever you place it on screen (recommended).')],
    ['floor', t('贴底边', 'Screen bottom'), t('在空白处松手自动贴回屏幕任务栏底边。', 'Rests along the bottom edge of the screen.')],
    ['free', t('自由高度', 'Free height'), t('支持停留在任意高度，并可叠加窗口与屏幕边缘磁吸。', 'Rests at any screen height with optional edge docking.')],
  ]) {
    const opt = el('label', 'l2d-effect-size-choice');
    const r = el('input', 'l2d-effect-radio');
    r.type = 'radio';
    r.name = 'bongo-placement';
    r.value = val;
    r.checked = settings.placement === val;
    if (r.checked) pHelp.textContent = detail;
    r.onchange = () => {
      if (r.checked) {
        settings.placement = val;
        pHelp.textContent = detail;
      }
    };
    opt.append(r, el('span', '', label));
    pChoices.append(opt);
  }
  pField.append(el('legend', '', t('挂件落点模式', 'Widget placement')), pChoices, pHelp);

  const snapField = el('div', 'l2d-field l2d-window-snap-field');
  const snapRow1 = el('label', 'l2d-label-row');
  const winTopSw = el('input', 'l2d-switch');
  winTopSw.type = 'checkbox';
  winTopSw.setAttribute('role', 'switch');
  winTopSw.checked = Boolean(settings.snapEdges?.windowTop);
  snapRow1.append(el('span', 'l2d-label', t('窗口顶沿贴靠（可吸附其他软件上沿）', 'Snap to window top edges')), winTopSw);

  const snapRow2 = el('label', 'l2d-label-row');
  const sideSw = el('input', 'l2d-switch');
  sideSw.type = 'checkbox';
  sideSw.setAttribute('role', 'switch');
  sideSw.checked = Boolean(settings.snapEdges?.screenSides);
  snapRow2.append(el('span', 'l2d-label', t('屏幕左右侧边贴靠', 'Snap to left/right screen sides')), sideSw);

  const poseWrap = el('div', 'l2d-field l2d-snap-pose-inline');
  const poseLabel = el('label', 'l2d-label', t('贴靠停驻姿态（可选）', 'Optional docked pose'));
  const poseSelect = el('select', 'l2d-input');
  poseLabel.htmlFor = 'l2d-bongo-snap-pose';
  poseSelect.id = 'l2d-bongo-snap-pose';

  const syncPoseEnabled = () => {
    poseSelect.disabled = !winTopSw.checked && !sideSw.checked;
  };
  winTopSw.onchange = () => { settings.snapEdges.windowTop = winTopSw.checked; syncPoseEnabled(); };
  sideSw.onchange = () => { settings.snapEdges.screenSides = sideSw.checked; syncPoseEnabled(); };

  const refreshPoseOptions = () => {
    const cur = settings.snapPose || '';
    poseSelect.replaceChildren();
    const defOpt = el('option', '', t('保持常态（不改变表情或动作）', 'Keep normal state'));
    defOpt.value = '';
    poseSelect.append(defOpt);
    for (const item of [...exprItems, ...motionItems]) {
      const o = el('option', '', `${item.labelZh || item.name} (${item.id.startsWith('bongo-e-') ? t('表情', 'Expr') : t('动作', 'Motion')})`);
      o.value = item.id;
      poseSelect.append(o);
    }
    poseSelect.value = [...poseSelect.options].some((o) => o.value === cur) ? cur : '';
    settings.snapPose = poseSelect.value;
    syncPoseEnabled();
  };
  refreshPoseOptions();
  poseSelect.onchange = () => { settings.snapPose = poseSelect.value; };
  poseWrap.append(poseLabel, poseSelect);

  snapField.append(
    snapRow1,
    snapRow2,
    poseWrap,
    el('p', 'l2d-hint', t('仅开启窗口顶沿贴靠时才声明窗口坐标权限；全屏截图遮罩出现时自动稳住位置不跳动。', 'Window coordinates are requested only when window-top docking is enabled.')),
  );

  const scaleWrap = el('div', 'l2d-field');
  const scaleTop = el('div', 'l2d-label-row');
  const scaleLbl = el('label', 'l2d-label', t('挂件显示比例', 'Widget scale'));
  scaleLbl.htmlFor = 'l2d-bongo-scale';
  const scaleOut = el('output', 'l2d-out', `${Math.round((settings.scale ?? 1) * 100)}%`);
  scaleTop.append(scaleLbl, scaleOut);
  const scaleRange = el('input', 'l2d-range');
  scaleRange.id = 'l2d-bongo-scale';
  scaleRange.type = 'range';
  scaleRange.min = '50';
  scaleRange.max = '200';
  scaleRange.step = '5';
  scaleRange.value = String(Math.round((settings.scale ?? 1) * 100));
  scaleRange.oninput = () => {
    settings.scale = Number(scaleRange.value) / 100;
    scaleOut.textContent = `${scaleRange.value}%`;
  };
  scaleWrap.append(scaleTop, scaleRange);

  placeSec.append(pField, snapField, scaleWrap);
  placePane.append(placeSec);

  // ---------------- Tab 2: 键鼠与运行 ----------------
  const trackPane = el('div', 'l2d-edit-info');
  const trackSwitches = el('div', 'l2d-profile-switches');

  const makeSwitch = (id, labelTxt, hintTxt, checked, onChange) => {
    const field = el('div', 'l2d-field');
    const row = el('label', 'l2d-label-row');
    const sw = el('input', 'l2d-switch');
    sw.id = id;
    sw.type = 'checkbox';
    sw.setAttribute('role', 'switch');
    sw.checked = Boolean(checked);
    sw.onchange = () => onChange(sw.checked);
    row.append(el('span', 'l2d-label', labelTxt), sw);
    field.append(row);
    if (hintTxt) field.append(el('p', 'l2d-hint', hintTxt));
    return field;
  };

  trackSwitches.append(
    makeSwitch(
      'l2d-bongo-mirror',
      t('画面水平镜像', 'Flip widget horizontally'),
      t('翻转猫咪与桌垫朝向（适合摆在屏幕左/右角落朝内构图；鼠标跟手方向会自动同步补偿）。', 'Flips the scene horizontally and automatically compensates cursor direction.'),
      settings.mirror,
      (v) => { settings.mirror = v; },
    ),
    makeSwitch(
      'l2d-bongo-mouse-mirror-x',
      t('反转鼠标左右（面对面模式）', 'Invert horizontal cursor (face-to-face mode)'),
      t('默认同向跟手（鼠标往右移，猫爪与视线往画面右移）；开启后改为原版直播「面对面」反向移动。', 'By default the paw and gaze move in the same screen direction as your cursor; turn on for face-to-face opposite mode.'),
      settings.mouseMirrorX,
      (v) => { settings.mouseMirrorX = v; },
    ),
    makeSwitch(
      'l2d-bongo-mouse-mirror-y',
      t('反转鼠标上下', 'Invert vertical cursor'),
      t('默认鼠标往上移时猫爪往上移；若个别模型纵轴相反可开启修正。', 'Inverts vertical mouse tracking if a custom model has reversed Y rigging.'),
      settings.mouseMirrorY,
      (v) => { settings.mouseMirrorY = v; },
    ),
    makeSwitch(
      'l2d-bongo-ignore-pointer',
      t('暂停鼠标跟随', 'Pause mouse tracking'),
      t('开启后猫爪与视线保持默认静止姿态，不再跟随鼠标移动。', 'Keeps paws and gaze at rest instead of following the cursor.'),
      settings.ignorePointer,
      (v) => { settings.ignorePointer = v; },
    ),
    makeSwitch(
      'l2d-bongo-work-typing',
      t('Coo 工作时自动敲键联动', 'Auto-type while Coo is working'),
      t('Coo 沙箱不采集系统全局键盘；开启后在 Coo 思考或执行任务时自动驱动键帽与双爪敲击。', 'Animates paws and key overlays rhythmically while Coo is thinking or working.'),
      settings.workTyping,
      (v) => { settings.workTyping = v; },
    ),
    makeSwitch(
      'l2d-bongo-idle-throttle',
      t('空闲低功耗自动降帧', 'Low-power idle FPS throttling'),
      t('无动作与指针移动超过 45 秒后自动降至 15 FPS 省电，移动鼠标首帧立即恢复 60 FPS。', 'Drops to 15 FPS after 45s quiet and wakes to 60 FPS immediately on cursor movement.'),
      settings.idleThrottle,
      (v) => { settings.idleThrottle = v; },
    ),
  );

  const randWrap = el('div', 'l2d-field');
  randWrap.append(el('label', 'l2d-label', t('定时随机闲置行为', 'Timed random idle behavior')));
  const randRow = el('div', 'l2d-inline-controls');
  const randSelect = el('select', 'l2d-input');
  randSelect.setAttribute('aria-label', t('定时随机闲置行为', 'Timed random idle behavior'));
  for (const [val, txt] of [
    ['off', t('关闭', 'Off')],
    ['expressions', t('随机切换原生表情', 'Random expressions')],
    ['motions', t('随机播放原生动作', 'Random motions')],
    ['both', t('随机表情或动作', 'Expressions & motions')],
  ]) {
    const o = el('option', '', txt);
    o.value = val;
    randSelect.append(o);
  }
  randSelect.value = settings.randomBehavior?.mode || 'off';
  const randSecInput = el('input', 'l2d-input l2d-num-short');
  randSecInput.type = 'number';
  randSecInput.min = '5';
  randSecInput.max = '600';
  randSecInput.setAttribute('aria-label', t('随机间隔秒数', 'Interval in seconds'));
  randSecInput.value = String(settings.randomBehavior?.intervalSec ?? 30);
  randSecInput.disabled = randSelect.value === 'off';
  randSelect.onchange = () => {
    settings.randomBehavior.mode = randSelect.value;
    randSecInput.disabled = randSelect.value === 'off';
  };
  randSecInput.oninput = () => {
    const v = Number(randSecInput.value);
    if (Number.isFinite(v)) settings.randomBehavior.intervalSec = Math.min(600, Math.max(5, Math.round(v)));
  };
  randRow.append(randSelect, randSecInput, el('span', 'l2d-hint', t('秒/次', 'sec')));
  randWrap.append(randRow);
  trackSwitches.append(randWrap);
  trackPane.append(trackSwitches);

  // ---------------- Tab 3: 原生动作 ----------------
  const actionsPane = el('div', 'l2d-edit-info');
  const keySummary = el('div', 'l2d-bongo-meta-bar');
  keySummary.append(
    el('span', 'l2d-bongo-meta-pill', `${d.modeLabelZh || '标准键鼠'}`),
    el('span', 'l2d-hint', t(
      `左爪键位 ${d.keyCounts.left} 张 · 右爪键位 ${d.keyCounts.right} 张${d.hasBackground ? ' · 含原版桌垫背景' : ''}`,
      `Left keys ${d.keyCounts.left} · Right keys ${d.keyCounts.right}`,
    )),
  );
  actionsPane.append(keySummary);

  if (!exprItems.length && !motionItems.length) {
    actionsPane.append(el('p', 'l2d-bind-empty', t(
      '这款 BongoCat 模型仅包含实时鼠标与双爪参数，未附带额外的 .exp3.json 表情或 .motion3.json 动作文件；轻点猫咪会自动触发拍爪反馈。',
      'This BongoCat model contains real-time mouse/paw parameters without extra .exp3.json or .motion3.json files.',
    )));
  } else {
    const renderActionSection = (titleText, items, isExpr) => {
      if (!items.length) return;
      const sec = el('section', 'l2d-profile-section');
      sec.append(el('h4', 'l2d-profile-heading', `${titleText} (${items.length})`));
      const table = el('div', 'l2d-bongo-action-list');
      for (const item of items) {
        const row = el('div', 'l2d-bongo-action-row');
        const nameField = el('input', 'l2d-input l2d-bongo-name-input');
        nameField.value = item.labelZh || item.name || item.id;
        nameField.maxLength = 28;
        nameField.placeholder = item.name || item.id;
        nameField.title = `${item.file} (${item.seconds || 1.5}s)`;
        nameField.oninput = () => {
          item.labelZh = nameField.value;
          refreshPoseOptions();
        };

        const toggles = el('div', 'l2d-bongo-action-toggles');
        const makeCheck = (lbl, initChecked, onToggle) => {
          const lb = el('label', 'l2d-bongo-chip-toggle');
          const cb = el('input');
          cb.type = 'checkbox';
          cb.checked = initChecked;
          cb.onchange = () => onToggle(cb.checked);
          lb.append(cb, el('span', '', lbl));
          return lb;
        };

        toggles.append(
          makeCheck(t('开放给 Coo', 'Expose to Coo'), item.expose !== false, (v) => { item.expose = v; }),
          makeCheck(t('单击触发', 'On click'), clickSet.has(item.id), (v) => {
            if (v) clickSet.add(item.id);
            else clickSet.delete(item.id);
          }),
        );
        if (isExpr) {
          toggles.append(
            makeCheck(t('装扮常驻', 'Dress up'), Boolean(item.wardrobe), (v) => { item.wardrobe = v; }),
          );
        }
        row.append(nameField, toggles);
        table.append(row);
      }
      sec.append(table);
      actionsPane.append(sec);
    };
    renderActionSection(t('原生表情 (.exp3.json)', 'Native expressions'), exprItems, true);
    renderActionSection(t('原生动作 (.motion3.json，单遍防死循环)', 'Native motions'), motionItems, false);
  }

  // ---------------- Tabs & Footer ----------------
  const editTabs = el('div', 'l2d-edit-tabs');
  editTabs.setAttribute('role', 'tablist');
  editTabs.setAttribute('aria-label', t('BongoCat 管理分页', 'BongoCat manager tabs'));
  const editScroll = el('div', 'l2d-edit-scroll');
  const totalActions = exprItems.length + motionItems.length;
  const tabDefs = [
    [t('资料与位置', 'Details & placement'), placePane],
    [t('键鼠与运行', 'Input & runtime'), trackPane],
    [t(`原生动作 (${totalActions})`, `Native actions (${totalActions})`), actionsPane],
  ];
  let selectedIdx = -1;
  let saving = false;

  const tabBtns = tabDefs.map(([lbl, pane], idx) => {
    const b = el('button', 'l2d-btn quiet sm', lbl);
    b.type = 'button';
    b.id = `l2d-bongo-tab-${idx}`;
    b.setAttribute('role', 'tab');
    pane.id = `l2d-bongo-pane-${idx}`;
    b.setAttribute('aria-controls', pane.id);
    pane.setAttribute('role', 'tabpanel');
    pane.setAttribute('aria-labelledby', b.id);
    b.onclick = () => selectTab(idx);
    return b;
  });

  function selectTab(idx) {
    if (idx === selectedIdx || saving) return;
    selectedIdx = idx;
    tabBtns.forEach((b, i) => {
      const on = i === idx;
      b.tabIndex = on ? 0 : -1;
      b.setAttribute('aria-selected', String(on));
      tabDefs[i][1].hidden = !on;
    });
    editScroll.scrollTop = 0;
  }

  editTabs.addEventListener('keydown', (event) => {
    const last = tabBtns.length - 1;
    const move = {
      ArrowLeft: (selectedIdx + last) % tabBtns.length,
      ArrowRight: (selectedIdx + 1) % tabBtns.length,
      Home: 0,
      End: last,
    }[event.key];
    if (move === undefined) return;
    event.preventDefault();
    selectTab(move);
    tabBtns[move].focus();
  });

  editTabs.append(...tabBtns);
  editScroll.append(placePane, trackPane, actionsPane);
  selectTab(0);
  card.append(editTabs, editScroll);

  const footHint = el('div', 'l2d-hint', t(
    '保存到模型包。重新安装后，若桌面正在穿戴这只形象，先换另一只再换回来即可生效。',
    'Save to the pack and reinstall. If currently worn, switch to another figure and back.',
  ));
  const actionsBar = el('div', 'l2d-modal-actions');
  const errEl = el('p', 'l2d-edit-feedback has-error');
  errEl.setAttribute('role', 'status');
  const cancelBtn = el('button', 'l2d-btn', t('取消', 'Cancel'));
  cancelBtn.type = 'button';
  const saveBtn = el('button', 'l2d-btn primary', t('保存', 'Save'));
  saveBtn.type = 'button';
  actionsBar.append(errEl, cancelBtn, saveBtn);
  card.append(footHint, actionsBar);
  modal.append(card);

  const snapshot = () => JSON.stringify([
    nameInput.value, aboutInput.value, settings, [...clickSet].sort(), exprItems, motionItems,
  ]);
  const initialSnap = snapshot();

  closeBtn.onclick = cancelBtn.onclick = () => {
    if (!saving) onCloseModal();
  };
  modal.addEventListener('cancel', (e) => {
    if (saving) e.preventDefault();
  });
  modal.addEventListener('click', (e) => {
    if (saving || e.target !== modal) return;
    // Guard against Chromium native <select> option clicks whose target===modal with (0,0) or in-dialog coords.
    const bounds = modal.getBoundingClientRect();
    if (bounds.width > 0 && bounds.height > 0 && (
      e.clientX < bounds.left || e.clientX > bounds.right || e.clientY < bounds.top || e.clientY > bounds.bottom
    )) {
      onCloseModal();
    }
  });

  saveBtn.onclick = async () => {
    if (saving) return;
    if (!nameInput.value.trim()) {
      errEl.textContent = t('请输入名字后保存。', 'Enter a name first.');
      selectTab(0);
      nameInput.focus({ preventScroll: true });
      return;
    }
    errEl.textContent = '';
    saving = true;
    saveBtn.disabled = cancelBtn.disabled = closeBtn.disabled = true;
    editTabs.inert = true;
    editScroll.inert = true;
    setBusy(true, t('保存 BongoCat 设置…', 'Saving BongoCat settings…'));
    try {
      const nextSettings = { ...settings, clickPool: [...clickSet] };
      const patch = {
        [zh ? 'nameZh' : 'nameEn']: nameInput.value.trim(),
        [zh ? 'aboutZh' : 'aboutEn']: aboutInput.value.trim(),
        settings: nextSettings,
        actions: {
          motions: motionItems.map((m) => ({ id: m.id, labelZh: m.labelZh, expose: m.expose })),
          expressions: exprItems.map((e) => ({ id: e.id, labelZh: e.labelZh, expose: e.expose, wardrobe: e.wardrobe })),
        },
      };
      const res = await ctx.invoke('bongoSave', [build.id, patch]);
      await onSaved?.(res);
      saving = false;
      setBusy(false);
      onCloseModal();
      ctx.ui.toast(t('BongoCat 设置已保存', 'BongoCat settings saved'), 'ok');
    } catch (err) {
      errEl.textContent = String(err?.message || err);
    } finally {
      saving = false;
      saveBtn.disabled = cancelBtn.disabled = closeBtn.disabled = false;
      editTabs.inert = false;
      editScroll.inert = false;
      setBusy(false);
    }
  };

  return {
    modal,
    isDirty: () => snapshot() !== initialSnap,
  };
}
