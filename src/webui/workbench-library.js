function mountWorkbenchLibrary({grid, search, filter, sort, countLabel, clearAll, el, t, zh, readState, actions}) {
  const doc = grid.ownerDocument;
  const bongoModeNames = {
    standard: ['键鼠', 'Mouse+KB'],
    keyboard: ['键盘', 'Keyboard'],
    gamepad: ['手柄', 'Gamepad'],
  };
  // Reuse the card and its decoded thumbnail while filtering the same list.
  const cards = new WeakMap();
  function updateClearButton() {
    const {state} = readState();
    const filtering = Boolean(search.value.trim() || filter.value);
    clearAll.disabled = state.busy || state.builds.length < 2 || filtering;
    clearAll.title = filtering ? t('清除筛选后可清空旧打包', 'Clear filters to remove old packs') : '';
  }
  function renderGrid() {
    const {state, initialized, startupFailed, editingId} = readState();
    grid.replaceChildren();
    countLabel.textContent = initialized ? String(state.builds.length) : '—';
    filter.hidden = !filter.value && new Set(state.builds.map(b => b.kind)).size < 2;
    updateClearButton();
    if (!initialized) {
      const empty = el('div', 'l2d-empty');
      empty.append(el('strong', null, startupFailed ? t('暂时无法读取模型包', 'Could not load packs') : t('正在读取模型包…', 'Loading packs…')));
      if (startupFailed) {
        const retry = el('button', 'l2d-btn', t('重新读取', 'Retry loading'));
        retry.type = 'button';
        retry.addEventListener('click', actions.retry);
        empty.append(retry);
      }
      grid.append(empty);
      return;
    }
    if (!state.builds.length) {
      const empty = el('div', 'l2d-empty');
      empty.append(el('span', 'l2d-empty-mark', '◇'), el('strong', null, t('还没有模型包', 'No packs yet')),
        el('p', null, t('在上方导入文件夹或 ZIP，再选择「一键安装」。', 'Import a model above, then pack and install it.')));
      grid.append(empty);
      return;
    }
    const installedId = state.installed?.buildId;
    const query = search.value.trim().toLocaleLowerCase();
    const builds = state.builds.filter(b => (!filter.value || b.kind === filter.value)
      && (!query || [b.id, b.packId, b.kind, b.nameZh, b.nameEn].some(value => String(value || '').toLocaleLowerCase().includes(query))));
    if (query || filter.value) countLabel.textContent = `${builds.length} / ${state.builds.length}`;
    builds.sort((a, b) => sort.value === 'name' ? String(a.nameZh || a.nameEn || a.id).localeCompare(String(b.nameZh || b.nameEn || b.id), zh ? 'zh' : 'en') : b.at - a.at);
    if (!builds.length) {
      const empty = el('div', 'l2d-empty');
      empty.append(el('strong', null, t('没有匹配的模型包', 'No matching packs')));
      const reset = el('button', 'l2d-btn sm', filter.value ? t('清除筛选', 'Clear filters') : t('清除搜索', 'Clear search'));
      reset.type = 'button';
      reset.addEventListener('click', () => { search.value = ''; filter.value = ''; renderGrid(); search.focus(); });
      empty.append(reset); grid.append(empty);
    }
    const kindLabels = new Map([['live2d', 'Live2D'], ['bongocat', 'BongoCat']]);
    for (const b of builds) {
      const cached = cards.get(b);
      if (cached && cached.classList.contains('installed') === (installedId === b.id)) {
        cached.classList.toggle('selected', editingId === b.id);
        for (const button of cached.querySelectorAll('button')) button.disabled = state.busy;
        const binding = cached.querySelector('.l2d-card-binding');
        if (binding) actions.paintBinding(binding);
        grid.append(cached);
        continue;
      }
      const card = el('article', 'l2d-card l2d-model-card' + (installedId === b.id ? ' installed' : '') + (editingId === b.id ? ' selected' : ''));
      cards.set(b, card);
      card.dataset.id = b.id;
      const shown = (zh ? b.nameZh : b.nameEn) || b.nameZh || b.nameEn || b.id.replace(/(-\d{6,})+$/, '');
      if (b.thumb) {
        const preview = el('button','l2d-card-cover');
        preview.type = 'button';
        preview.setAttribute('aria-label', t(`查看 ${shown} 的封面`, `View cover for ${shown}`));
        preview.setAttribute('aria-haspopup','dialog');
        preview.addEventListener('click', () => actions.cover(b, shown));
        const img = doc.createElement('img');
        img.alt = ''; img.loading = 'lazy'; img.decoding = 'async'; img.width = 160; img.height = 88;
        img.src = b.thumb;
        preview.append(img); card.append(preview);
      } else {
        card.appendChild(el('div', 'empty', t('无封面', 'no cover')));
      }
      const kindLabel = kindLabels.get(b.kind);
      if (kindLabel) card.append(el('span', 'l2d-card-kind', kindLabel));
      const info = el('div', 'l2d-card-info');
      const titleEl = el('button', 'title', shown);
      titleEl.addEventListener('click', () => { if (!state.busy) actions.edit(b, 'button.title'); });
      titleEl.title = b.packId || b.id;
      info.appendChild(titleEl);
      const metaRow = el('div', 'l2d-card-meta');
      const modePair = b.kind === 'bongocat' && b.bongoMode ? bongoModeNames[b.bongoMode] : null;
      const modePrefix = modePair ? `${zh ? modePair[0] : modePair[1]} · ` : '';
      const metadata = `${modePrefix}${(b.bytes / 1048576).toFixed(1)} MB · ${clock(b.at)}`;
      const meta = el('span', 'meta', metadata);
      meta.title = metadata;
      metaRow.append(meta);
      const isInstalled = installedId === b.id;
      if (isInstalled) metaRow.append(el('span', 'tagline', t('已安装', 'Installed')));
      info.append(metaRow);
      card.appendChild(info);
      const adaptation = actions.adaptationDetails(b.adaptation);
      if (adaptation) {
        const details = el('button', 'l2d-adaptation-link', adaptation.title);
        details.type = 'button';
        details.setAttribute('aria-haspopup', 'dialog');
        details.title = adaptation.title;
        details.addEventListener('click', () => actions.showAdaptation(adaptation.detail));
        info.append(details);
      }

      const install = el('button', 'l2d-btn sm l2d-install', isInstalled ? t('重新安装', 'Reinstall') : t('安装', 'Install'));
      install.addEventListener('click', () => actions.install(b.id));
      const cardActions = el('div', 'l2d-card-actions');
      cardActions.appendChild(install);

      const row = el('div', 'row');
      const edit = el('button', 'l2d-btn sm l2d-card-edit', b.kind === 'bongocat' ? t('管理', 'Manage') : t('编辑', 'Edit'));
      edit.title = b.kind === 'bongocat'
        ? t('管理 BongoCat 挂件位置、镜像跟随与原生动作', 'Manage BongoCat widget placement, mirror and native actions')
        : t('编辑名称、简介、贴靠和取景', 'Edit name, description, docking and framing');
      edit.setAttribute('aria-description', edit.title);
      edit.addEventListener('click', () => { if (!state.busy) actions.edit(b, '.l2d-card-edit'); });

      const del = el('button', 'l2d-btn sm danger', t('删除', 'Delete'));
      del.addEventListener('click', () => actions.remove(b.id));
      del.classList.add('quiet');
      if (b.manualAvailable && b.kind !== 'bongocat') {
        const bind = el('button','l2d-btn sm l2d-card-binding');
        bind.type = 'button';
        bind.dataset.buildId = b.id;
        const spinner = el('span','l2d-spinner');
        spinner.setAttribute('aria-hidden','true');
        bind.append(el('span','l2d-card-binding-label'), spinner);
        actions.paintBinding(bind);
        bind.addEventListener('click', () => actions.bind(b.id));
        row.prepend(bind);
      }
      row.append(edit, del);
      cardActions.appendChild(row);
      card.appendChild(cardActions);
      for (const button of card.querySelectorAll('button')) button.disabled = state.busy;
      grid.appendChild(card);
    }
  }

  search.addEventListener('input', renderGrid);
  filter.addEventListener('change', renderGrid);
  sort.addEventListener('change', renderGrid);
  return {
    render:renderGrid, updateClearButton,
    dispose() {
      search.removeEventListener('input', renderGrid);
      filter.removeEventListener('change', renderGrid);
      sort.removeEventListener('change', renderGrid);
    },
  };
}
