// Give jsdom fixtures the same disposable timer interface as a Cortico panel.
export function panelTimers(win) {
  return {
    interval(fn, ms) {
      const id = win.setInterval(fn, ms);
      return {dispose: () => win.clearInterval(id)};
    },
    timeout(fn, ms) {
      const id = win.setTimeout(fn, ms);
      return {dispose: () => win.clearTimeout(id)};
    },
  };
}
