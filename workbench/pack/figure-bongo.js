/**
 * BongoCat 专属轻量入口：直接进入无 Pixi、无果冻物理的原生桌搭挂件后端。
 */
export async function createFigureBody(base, opts = {}) {
  await loadScript(String(new URL('sdk/live2dcubismcore.min.js', base)));
  if (!globalThis.Live2DCubismCore) {
    throw new Error('sdk/live2dcubismcore.min.js 没加载成功');
  }
  const { createBongoBody } = await import('./backends/bongo-runtime.js');
  return createBongoBody(base, opts);
}

const coreScripts = new Map();
function loadScript(url) {
  if (globalThis.Live2DCubismCore) return Promise.resolve();
  if (coreScripts.has(url)) return coreScripts.get(url);
  const pending = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = url;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => { s.remove(); reject(new Error(`加载失败：${url}`)); };
    document.head.appendChild(s);
  });
  const tracked = pending.catch((error) => { coreScripts.delete(url); throw error; });
  coreScripts.set(url, tracked);
  return tracked;
}
