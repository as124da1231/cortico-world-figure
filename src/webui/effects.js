const effectsGallery = {
  async mount(ctx) {
    const cfg = await ctx.invoke('settings', []);
    if (ctx.signal?.aborted) return;

    const doc = ctx.root.ownerDocument;
    const zh = String(ctx.language || 'zh').toLowerCase().startsWith('zh');
    const t = (a, b) => zh ? a : b;
    const el = (tag, className, text) => {
      const node = doc.createElement(tag);
      if (className) node.className = className;
      if (text !== undefined) node.textContent = text;
      return node;
    };
    const copy = {
      native: ['♥', t('Coo 原生', 'Coo original'), t('爱心、眼泪、音符与睡眠符号。', 'Hearts, tears, notes and sleep symbols.')],
      off: ['⊘', t('无特效', 'No effects'), t('同时勾选后可在装扮页随时切换为无特效。', 'Add a no-effects option on the Dress up switch, or pick alone to mute particles.')],
      kaomoji: ['^_^', t('颜文字', 'Kaomoji'), t('随情绪变化的颜文字。', 'A text face that changes with the mood.')],
      orb: ['◉', t('情绪球', 'Emotion orb'), t('喜欢、生气或哭泣时亮起。', 'Glows in response to affection, anger and tears.')],
      flow: ['≈', t('全身粒子流', 'Full-body particle flow'), t('粒子环绕形象的前后两侧。', 'Particles circle the front and back of the figure.')],
      bubbles: ['○', t('右上角气泡', 'Upper-right bubbles'), t('彩色气泡从右上方浮起。', 'Coloured bubbles rise near the upper-right corner.')],
      softglow: ['✦', t('柔光流尘 · 第二版', 'Softglow dust · V2'), t('柔光与光尘掠过形象。', 'Soft light and dust sweep past the figure.')],
    };
    const axisCopy = {
      framing: ['⊞', t('取景（全身 / 上半身）', 'Framing (Full / Upper)'), t('在全身与上半身景别间平滑过渡切换。', 'Smoothly switch between full-body and upper-body framing.')],
      idle: ['☾', t('待机表现（默认 / 安静 / 活泼）', 'Idle mode (Default / Quiet / Lively)'), t('一键切安静模式屏蔽被动待机动作与冒心，保留对话表演。', 'Mute passive idle triggers in Quiet mode while keeping chat actions.')],
      shell: ['∿', t('外框动效（Q弹 / 轻柔 / 仅原生）', 'Shell motion (Bouncy / Gentle / Native)'), t('实时切换外框呼吸与拖拽形变，或仅展示模型原生骨骼物理。', 'Switch outer breathing and drag bounce or use pure native rigging.')],
      gaze: ['◎', t('视线跟随（鼠标 / 仅对话 / 正视）', 'Gaze (Cursor / Chat / Forward)'), t('随时切换跟随鼠标、仅倾听注视或固定正视。', 'Switch between cursor tracking, chat focus and looking forward.')],
      stance: ['⇄', t('活动与停靠（漫步 / 站桩 / 窗口 / 侧边）', 'Movement (Roam / Stand / Window / Sides)'), t('实时切换桌面走动、原地站桩、爬窗口顶沿或贴屏幕侧边。', 'Switch roaming, standing still, window-top ledges and side docking.')],
    };

    const page = el('section', 'l2d-config-page l2d-effects-page');
    holdFigurePanelPaint(page);

    // 1. Theme colours
    const themes = el('section', 'l2d-theme-section');
    const themeHeader = el('div', 'l2d-effects-header');
    const themeIntro = el('div', 'l2d-effects-intro');
    const themeHeading = el('h3', null, t('主题配色', 'Theme colours'));
    themeHeading.id = 'l2d-theme-heading';
    const themeHint = el('p', null, t(
      '可多选随形象包带入的主题，安装后在 Coo「装扮 → 配色」切换。',
      'Include multiple themes in the pack, then switch between them under Dress up → Colours.',
    ));
    themeHint.id = 'l2d-theme-hint';
    themeIntro.append(themeHeading, themeHint);
    const themeActions = el('div', 'l2d-theme-actions');
    const themeCount = el('span', 'l2d-theme-count');
    themeCount.setAttribute('aria-live', 'polite');
    const selectThemes = el('button', 'l2d-btn quiet', t('全选', 'Select all'));
    const clearThemes = el('button', 'l2d-btn quiet', t('清空', 'Clear'));
    selectThemes.type = clearThemes.type = 'button';
    themeActions.append(themeCount, selectThemes, clearThemes);
    themeHeader.append(themeIntro, themeActions);
    const themeChoices = el('div', 'l2d-theme-choices');
    themeChoices.setAttribute('role', 'group');
    themeChoices.setAttribute('aria-labelledby', themeHeading.id);
    themeChoices.setAttribute('aria-describedby', themeHint.id);
    themes.append(themeHeader, themeChoices);

    // 2. Shortcut control axes
    const axesSection = el('section', 'l2d-theme-section l2d-axes-section');
    const axesHeader = el('div', 'l2d-effects-header');
    const axesIntro = el('div', 'l2d-effects-intro');
    const axesHeading = el('h3', null, t('随包快捷轴', 'Included shortcut axes'));
    axesHeading.id = 'l2d-axes-heading';
    const axesHint = el('p', null, t(
      '勾选随包写入的实时控制栏位，在 Coo「装扮」、收藏造型转盘及对话中零重载切换。',
      'Include live control rows to switch framing, idle, shell physics, gaze and movement in Coo Dress up.',
    ));
    axesHint.id = 'l2d-axes-hint';
    axesIntro.append(axesHeading, axesHint);
    const axesActions = el('div', 'l2d-axes-actions');
    const axesCount = el('span', 'l2d-theme-count');
    axesCount.setAttribute('aria-live', 'polite');
    const recommendAxes = el('button', 'l2d-btn quiet', t('推荐', 'Recommended'));
    const selectAxes = el('button', 'l2d-btn quiet', t('全选', 'Select all'));
    const clearAxes = el('button', 'l2d-btn quiet', t('清空', 'Clear'));
    recommendAxes.type = selectAxes.type = clearAxes.type = 'button';
    axesActions.append(axesCount, recommendAxes, selectAxes, clearAxes);
    axesHeader.append(axesIntro, axesActions);
    const axesGrid = el('div', 'l2d-effects-grid');
    axesGrid.setAttribute('role', 'group');
    axesGrid.setAttribute('aria-labelledby', axesHeading.id);
    axesGrid.setAttribute('aria-describedby', axesHint.id);
    axesSection.append(axesHeader, axesGrid);

    // 3. Included emotion effects
    const header = el('div', 'l2d-effects-header');
    const intro = el('div', 'l2d-effects-intro');
    const heading = el('h3', null, t('随包特效', 'Included effects'));
    heading.id = 'l2d-effects-heading';
    intro.append(heading, el('p', null, t(
      '勾选随包安装的特效，在 Coo 装扮里切换；同时勾选「无特效」可随时在装扮页关掉粒子。',
      'Choose which effects to include; check No effects alongside others to toggle particles off in Dress up.',
    )));
    const sizes = el('fieldset', 'l2d-effect-sizes');
    const sizeChoices = el('div', 'l2d-effect-size-choices');
    const sizeHint = el('small', 'l2d-effect-size-hint', t('勾选附加特效后可调整', 'Select an extra effect to adjust'));
    sizeHint.id = 'l2d-effect-size-hint';
    sizes.setAttribute('aria-describedby', sizeHint.id);
    sizes.append(el('legend', null, t('附加特效大小', 'Extra effect size')), sizeChoices, sizeHint);
    header.append(intro, sizes);
    const cards = el('div', 'l2d-effects-grid');
    cards.setAttribute('role', 'group');
    cards.setAttribute('aria-labelledby', heading.id);

    const footer = el('div', 'l2d-effects-footer');
    const status = el('p', 'l2d-effects-status');
    status.setAttribute('role', 'status');
    const syncBtn = el('button', 'l2d-btn quiet l2d-effects-sync', t('同步到已装形象', 'Sync to installed figures'));
    syncBtn.type = 'button';
    footer.append(status, syncBtn);

    let saved = {
      styles: normalizeEmotionEffects(cfg.emotionEffects ?? cfg.emotionEffect),
      size: normalizeEmotionEffectSize(cfg.emotionEffectSize),
      themes: normalizeFigureThemes(cfg.themePalettes),
      axes: normalizeControlAxes(cfg.controlAxes),
    };
    let selected = saved, saving = false, syncing = false, disposed = false;
    const options = new Map();
    const sizeOptions = new Map();
    const themeOptions = new Map();
    const axisOptions = new Map();
    const inactive = () => disposed || ctx.signal?.aborted;
    const sameEffects = (a, b) => a.size === b.size && a.styles.join() === b.styles.join();
    const sameThemes = (a, b) => a.themes.join() === b.themes.join();
    const sameAxes = (a, b) => a.axes.join() === b.axes.join();
    const sameSelection = (a, b) => sameThemes(a, b) && sameAxes(a, b) && sameEffects(a, b);
    function paintSelection() {
      for (const [theme, input] of themeOptions) input.checked = selected.themes.includes(theme);
      const count = selected.themes.length;
      themeCount.textContent = t(`已选 ${count}/${themeOptions.size}`, `${count}/${themeOptions.size} selected`);
      selectThemes.disabled = count === themeOptions.size;
      clearThemes.disabled = count === 0;

      for (const [key, { card, input, selectedLabel }] of axisOptions) {
        input.checked = selected.axes.includes(key);
        card.classList.toggle('selected', input.checked);
        selectedLabel.style.visibility = input.checked ? 'visible' : 'hidden';
      }
      const axisTotal = selected.axes.length;
      axesCount.textContent = t(`已选 ${axisTotal}/${axisOptions.size}`, `${axisTotal}/${axisOptions.size} selected`);
      selectAxes.disabled = axisTotal === axisOptions.size;
      clearAxes.disabled = axisTotal === 0;
      recommendAxes.disabled = selected.axes.join() === RECOMMENDED_CONTROL_AXES.join();

      for (const [style, {card, input, selectedLabel}] of options) {
        input.checked = selected.styles.includes(style);
        card.classList.toggle('selected', input.checked);
        selectedLabel.style.visibility = input.checked ? 'visible' : 'hidden';
      }
      for (const [size, input] of sizeOptions) input.checked = size === selected.size;
      sizes.disabled = !selected.styles.some(style => style !== 'native' && style !== 'none' && style !== 'off');
      sizeHint.style.visibility = sizes.disabled ? 'visible' : 'hidden';
      syncBtn.disabled = saving || syncing;
    }
    async function saveSelection() {
      if (inactive() || saving || sameSelection(saved, selected)) return;
      const choice = selected;
      saving = true;
      syncBtn.disabled = true;
      status.textContent = t('保存中…', 'Saving…');
      status.classList.remove('bad');
      try {
        const patch = {};
        if (!sameEffects(saved, choice)) {
          patch['worlds.figure.emotionEffects'] = serializeEmotionEffects(choice.styles);
          patch['worlds.figure.emotionEffectSize'] = choice.size;
        }
        if (!sameThemes(saved, choice)) patch['worlds.figure.themePalettes'] = choice.themes.join(',');
        if (!sameAxes(saved, choice)) patch['worlds.figure.controlAxes'] = serializeControlAxes(choice.axes);
        await ctx.setConfig('figure', patch);
        saved = choice;
      } catch (error) {
        if (inactive()) return;
        if (sameSelection(selected, choice)) {
          selected = saved;
          paintSelection();
          status.textContent = t('保存失败，请重新选择。', 'Save failed. Please try again.');
          status.classList.add('bad');
          ctx.ui.toast(String(error?.message || error), 'bad');
          return;
        }
      } finally {
        saving = false;
        syncBtn.disabled = syncing;
      }
      if (inactive()) return;
      if (!sameSelection(saved, selected)) void saveSelection();
      else status.textContent = t('已保存', 'Saved');
    }
    function updateThemes(values) {
      if (inactive()) return;
      selected = {...selected, themes:normalizeFigureThemes(values)};
      paintSelection();
      void saveSelection();
    }
    function updateAxes(values) {
      if (inactive()) return;
      selected = {...selected, axes:normalizeControlAxes(values)};
      paintSelection();
      void saveSelection();
    }
    selectThemes.addEventListener('click', () => updateThemes([...themeOptions.keys()]));
    clearThemes.addEventListener('click', () => updateThemes([]));
    recommendAxes.addEventListener('click', () => updateAxes([...RECOMMENDED_CONTROL_AXES]));
    selectAxes.addEventListener('click', () => updateAxes([...FIGURE_CONTROL_AXIS_KEYS]));
    clearAxes.addEventListener('click', () => updateAxes([]));

    syncBtn.addEventListener('click', async () => {
      if (inactive() || saving || syncing) return;
      if (!sameSelection(saved, selected)) await saveSelection();
      if (inactive() || !sameSelection(saved, selected)) return;
      syncing = true;
      syncBtn.disabled = true;
      status.classList.remove('bad');
      status.textContent = t('正在同步到已装形象…', 'Syncing installed figures…');
      try {
        const res = await ctx.invoke('syncInstalledAppearance', []);
        if (inactive()) return;
        const n = Array.isArray(res?.updated) ? res.updated.length : 0;
        status.textContent = n
          ? t(`已同步 ${n} 个已装形象`, `Synced ${n} installed figure(s)`)
          : t('没有找到可同步的已装形象', 'No installed Figure packs found');
      } catch (error) {
        if (inactive()) return;
        status.textContent = t('同步失败，请稍后重试。', 'Sync failed. Please try again.');
        status.classList.add('bad');
        ctx.ui.toast?.(String(error?.message || error), 'bad');
      } finally {
        syncing = false;
        if (!inactive()) paintSelection();
      }
    });

    for (const {id, name, console:colors} of FIGURE_THEME_PALETTES) {
      const choice = el('label', 'l2d-theme-choice');
      const swatch = el('span', 'l2d-theme-swatch');
      swatch.setAttribute('aria-hidden', 'true');
      swatch.style.setProperty('--theme-ring', `light-dark(${colors.light.a}, ${colors.dark.a})`);
      swatch.style.setProperty('--theme-tint', `light-dark(${colors.light.a2}, ${colors.dark.a2})`);
      const input = el('input', 'l2d-effect-check');
      input.type = 'checkbox';
      input.name = 'l2d-theme-palette';
      input.value = id;
      themeOptions.set(id, input);
      choice.append(swatch, el('span', 'l2d-theme-name', name[ctx.language] ?? t(name.zh, name.en)), input);
      themeChoices.append(choice);
      input.addEventListener('change', () => {
        const themes = selected.themes.filter(theme => theme !== id);
        if (input.checked) themes.push(id);
        updateThemes(themes);
      });
    }
    for (const { key } of FIGURE_CONTROL_AXES) {
      const [glyph, title, description] = axisCopy[key];
      const card = el('label', 'l2d-card l2d-axis-card');
      const input = el('input', 'l2d-effect-check');
      input.type = 'checkbox';
      input.name = 'l2d-control-axis';
      input.value = key;
      input.setAttribute('aria-label', title);
      const symbol = el('span', 'l2d-effect-symbol', glyph);
      symbol.setAttribute('aria-hidden', 'true');
      const details = el('span', 'l2d-effect-details');
      const label = el('span', 'l2d-effect-label');
      const selectedLabel = el('span', 'l2d-effect-selected', t('随包', 'Included'));
      selectedLabel.setAttribute('aria-hidden', 'true');
      label.append(el('strong', null, title), selectedLabel);
      const descriptionText = el('small', null, description);
      descriptionText.id = 'l2d-axis-description-' + key;
      input.setAttribute('aria-describedby', descriptionText.id);
      details.append(label, descriptionText);
      card.append(symbol, details, input);
      axesGrid.append(card);
      axisOptions.set(key, { card, input, selectedLabel });
      input.addEventListener('change', () => {
        if (inactive() || input.disabled) return;
        const axes = selected.axes.filter(item => item !== key);
        if (input.checked) axes.push(key);
        updateAxes(axes);
      });
    }
    for (const style of EMOTION_EFFECTS) {
      const [glyph, title, description] = copy[style];
      const card = el('label', 'l2d-card l2d-effect-card');
      const input = el('input', 'l2d-effect-check');
      input.type = 'checkbox';
      input.name = 'l2d-pet-effect';
      input.value = style;
      input.setAttribute('aria-label', title);
      const symbol = el('span', 'l2d-effect-symbol', glyph);
      symbol.setAttribute('aria-hidden', 'true');
      const details = el('span', 'l2d-effect-details');
      const label = el('span', 'l2d-effect-label');
      const selectedLabel = el('span', 'l2d-effect-selected', t('随包', 'Included'));
      selectedLabel.setAttribute('aria-hidden','true');
      label.append(el('strong', null, title), selectedLabel);
      const descriptionText = el('small', null, description);
      descriptionText.id = 'l2d-effect-description-' + style;
      input.setAttribute('aria-describedby', descriptionText.id);
      details.append(label, descriptionText);
      card.append(symbol, details, input);
      cards.append(card);
      options.set(style, {card, input, selectedLabel});
      input.addEventListener('change', () => {
        if (inactive() || input.disabled) return;
        const styles = selected.styles.filter(choice => choice !== 'none' && choice !== style);
        if (input.checked) styles.push(style);
        selected = {...selected, styles:normalizeEmotionEffects(styles)};
        paintSelection();
        void saveSelection();
      });
    }
    const sizeLabels = { small: t('小', 'Small'), medium: t('中', 'Medium'), large: t('大', 'Large') };
    for (const size of EMOTION_EFFECT_SIZES) {
      const choice = el('label', 'l2d-effect-size-choice');
      const input = el('input', 'l2d-effect-radio');
      input.type = 'radio';
      input.name = 'l2d-pet-effect-size';
      input.value = size;
      choice.append(input, el('span', null, sizeLabels[size]));
      sizeChoices.append(choice);
      sizeOptions.set(size, input);
      input.addEventListener('change', () => {
        if (inactive() || !input.checked) return;
        selected = {...selected, size};
        paintSelection();
        void saveSelection();
      });
    }
    paintSelection();
    page.append(themes, axesSection, header, cards, footer);
    ctx.root.append(page);
    const guard = ctx.guardLeave?.(() => (saving || syncing) ? t('个性化设置正在保存或同步，确定离开？', 'Personalization is saving or syncing. Leave anyway?') : null);
    return {dispose() {
      disposed = true;
      guard?.dispose();
      page.remove();
    }};
  },
};
