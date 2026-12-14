package com.wemiller.blade

/**
 * Runs at document start in the bundled origin only. Defines `globalThis.BladeNative` (see docs/NATIVE.md) on top
 * of the web message listener, and routes files the tools "download" (blob links) to the native save dialog,
 * because a WebView cannot save a blob itself.
 */
object NativeScript {
    const val LISTENER = "BladeBridge"

    val source = """
    (() => {
      const bridge = globalThis.$LISTENER;
      if (!bridge) return;
      let next = 1;
      const pending = new Map();
      bridge.onmessage = (event) => {
        let m; try { m = JSON.parse(event.data); } catch { return; }
        const p = pending.get(m.id); if (!p) return; pending.delete(m.id);
        if (m.ok) p.resolve(m.value); else p.reject(new Error(m.error || 'Failed'));
      };
      const call = (name, arg) => new Promise((resolve, reject) => {
        const id = next++; pending.set(id, { resolve, reject });
        bridge.postMessage(JSON.stringify({ id, name, arg }));
      });
      Object.defineProperty(globalThis, 'BladeNative', {
        value: Object.freeze({
          platform: 'android',
          entitlement: () => call('entitlement'),
          purchase: (id) => call('purchase', id),
          restore: () => call('restore'),
          price: (id) => call('price', id),
          runNative: (tool, input, opts) => call('native', { tool, input, opts }),
        }),
        enumerable: false,
      });
      document.addEventListener('click', (e) => {
        const a = e.target && e.target.closest ? e.target.closest('a[download]') : null;
        if (!a || !/^(blob|data):/.test(a.href)) return;
        e.preventDefault(); e.stopPropagation();
        fetch(a.href).then((r) => r.blob()).then((blob) => new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve({ name: a.download || 'download', mime: blob.type || 'application/octet-stream', data: String(reader.result).split(',')[1] || '' });
          reader.onerror = reject;
          reader.readAsDataURL(blob);
        })).then((file) => call('save', file)).catch(() => {});
      }, true);
    })();
    """.trimIndent()
}
