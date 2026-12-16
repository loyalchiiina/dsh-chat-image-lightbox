/**
 * dsh-image-gallery browser half — v1.4.1 (ZCode-style rendering)
 *
 * Design principles (modeled on how ZCode renders chat images):
 *   1. NEVER physically move/reparent React-managed DOM nodes. Earlier grid
 *      rebuilds moved <img>s into a plugin container and fought DSH's virtual
 *      list (removeChild/insertBefore crashes, vanished/duplicated images).
 *      Now we only add CSS classes; everything stays exactly where DSH put it.
 *   2. Inline images are capped, not cropped: max-height min(460px, 64vh),
 *      aspect ratio preserved (the ZCode look). Charts/diagrams stay readable.
 *   3. Lightbox grouping is computed at click time from the live DOM (images
 *      inside the same message container) — no stale group snapshots, no
 *      cross-message merging bugs.
 *
 * Everything else is unchanged: full-screen lightbox with backdrop, wheel
 * zoom + drag pan, prev/next navigation (+ touch swipe, keyboard), download
 * of the full-resolution original, caption and counter.
 *
 * @module dsh-chat-image-lightbox/client
 */

window.__ModuleLoader__.load({
  id: "dsh-chat-image-lightbox",
  factory: function (require) {
    var module = { exports: {} };
    var exports = module.exports;

    // ── Debug channel ────────────────────────────────────────────────────────
    // Declared first so every guarded diagnostic below sees a real value.
    //
    // When true, the browser half POSTs status lines to the host half, which
    // appends them to ~/.dsh/image-gallery-diag.log. That is one fetch() per
    // line, and three call sites are on the hottest paths in this file (every
    // DOM mutation, every scan, every image per scan) — with streaming output
    // that is dozens of loopback requests per second from the main thread, which
    // reads as stutter. Leave it false; flip it only while debugging.
    var IG_DEBUG = false;

    // 当前客户端 cordis `sessions` 服务句柄（apply 时注入）。灯箱向宿主请求「本会话
    // 全部图片」时必须说明是哪个会话，否则宿主只能退回「磁盘上最近写入的会话」而取错文件。
    var igSessions = null;

    // ── CSS (injected once) ──────────────────────────────────────────────────

    var CSS = [
      "/* ── Lightbox overlay ───────────────────────────────────────────────── */",
      "/* v1.7.2: `position: fixed` alone is not enough here. If ANY ancestor of",
      "   the backdrop has transform / filter / will-change / contain, the browser",
      "   treats that ancestor as the containing block and the overlay anchors to",
      "   it instead of the viewport — the whole lightbox (backdrop included) ends",
      "   up in a corner. DSH 2.0.14 wraps the app in such containers.",
      "   Belt-and-braces: keep fixed for the normal case AND pin the box to the",
      "   viewport with explicit offsets plus viewport units, so the overlay fills",
      "   the screen even when fixed degrades. */",
      ".dsh-ig-backdrop {",
      "  position: fixed !important; top: 0 !important; left: 0 !important;",
      "  right: 0 !important; bottom: 0 !important;",
      "  width: 100vw !important; height: 100vh !important;",
      "  max-width: none !important; max-height: none !important;",
      "  margin: 0 !important;",
      "  z-index: 10000 !important;",
      "  background: rgba(0, 0, 0, 0.88);",
      "  display: flex; align-items: center; justify-content: center;",
      "  opacity: 0; transition: opacity 0.2s ease;",
      "  pointer-events: none;",
      "}",
      ".dsh-ig-backdrop.dsh-ig-open {",
      "  opacity: 1; pointer-events: auto;",
      "}",
      ".dsh-ig-lightbox {",
      "  position: relative; max-width: 95vw; max-height: 92vh;",
      "  display: flex; align-items: center; justify-content: center;",
      "}",
      ".dsh-ig-lightbox img {",
      "  max-width: 95vw; max-height: 92vh;",
      "  object-fit: contain; border-radius: 8px;",
      "  box-shadow: 0 8px 40px rgba(0,0,0,0.6);",
      "  transition: transform 0.3s ease;",
      "  cursor: zoom-in;",
      "}",
      ".dsh-ig-lightbox img.dsh-ig-zoomed {",
      "  cursor: zoom-out;",
      "  max-width: none; max-height: none;",
      "  transform: scale(1.6);",
      "  transform-origin: center center;",
      "  will-change: transform;",
      "}",
      "/* ── Toolbar ──────────────────────────────────────────────────────── */",
      "/* Kept clear of the host window's own minimize/maximize/close controls,",
      "   which occupy the top-right corner of the title bar. Laid out as a",
      "   2-column grid: download/close on top, thumb/hide directly below them. */",
      ".dsh-ig-toolbar {",
      "  position: fixed; top: 84px; right: 20px; z-index: 10001;",
      /* Close + download on the top row, side by side (horizontal); everything
         else flows below in the same two-column grid. */
      "  display: grid; grid-template-columns: repeat(2, 40px);",
      "  gap: 8px; justify-items: center; align-items: center;",
      "}",
      ".dsh-ig-toolbar button {",
      "  width: 40px; height: 40px;",
      "  border-radius: 50%; border: 1px solid rgba(255,255,255,0.22);",
      /* Dark scrim, not a white wash: these buttons float over the IMAGE itself.
         A white glyph on a 15%-white glass disc is invisible on a white/light
         screenshot, which is exactly what the user reported. The scrim reads on
         both white and dark pictures. */
      "  background: rgba(0,0,0,0.55);",
      "  color: #fff; font-size: 18px;",
      "  cursor: pointer; display: flex;",
      "  align-items: center; justify-content: center;",
      "  backdrop-filter: blur(8px);",
      "  box-shadow: 0 2px 10px rgba(0,0,0,0.35);",
      "  transition: background 0.15s;",
      "  flex: 0 0 auto;",
      "}",
      ".dsh-ig-toolbar button:hover {",
      "  background: rgba(0,0,0,0.72);",
      "}",
      /* Prev/next in the toolbar grid. Match the 40px cells (slightly smaller
         visually is fine but keep the box 40px so the 2-col grid lines up). */
      ".dsh-ig-toolbar-nav {",
      "  font-size: 22px !important;",
      "  opacity: 1; transition: opacity .15s;",
      "}",
      ".dsh-ig-toolbar-nav.dsh-ig-hidden { opacity: 0; pointer-events: none; }",
      /* Update check (⟳). Sits at the bottom of the toolbar grid; text turns
         red once npm has a newer version. Installing still needs a full DSH
         restart (quit the process, not just reload the page). */
      ".dsh-ig-toolbar-upd { font-size: 16px !important; }",
      ".dsh-ig-toolbar-upd[data-new=\"1\"] { color: #ff4d4f; }",
      /* Toast for copy/open feedback. Button-title changes are invisible unless
         the user happens to hover; a transient toast is impossible to miss. */
      ".dsh-ig-toast {",
      "  position: fixed; left: 50%; top: 96px; transform: translateX(-50%);",
      "  z-index: 10002;",
      "  background: rgba(20,20,24,0.94); color: #fff;",
      "  padding: 8px 16px; border-radius: 8px;",
      "  font-size: 13px; line-height: 1.5; max-width: 70vw;",
      "  box-shadow: 0 4px 16px rgba(0,0,0,0.35);",
      "  pointer-events: none; white-space: pre-wrap; word-break: break-all;",
      "  opacity: 0; transform: translateX(-50%) translateY(-6px);",
      "  transition: opacity .18s, transform .18s;",
      "}",
      ".dsh-ig-toast.dsh-ig-show { opacity: 1; transform: translateX(-50%) translateY(0); }",
      /* 跳转中的「胶囊」提示（1.11.37）：点 ⌖ 后要等好几秒（找轮次栏→点轮→等图渲染），
         显示「正在跳转会话中图片位置…」直到定位成功/超时才收起，免得用户以为卡死。 */
      ".dsh-ig-navcap {",
      "  position: fixed; left: 50%; top: 60px; transform: translateX(-50%);",
      "  z-index: 10003;",
      "  display: inline-flex; align-items: center;",
      "  background: rgba(20,20,24,0.94); color: #fff;",
      "  padding: 6px 14px; border-radius: 999px;",
      "  font-size: 12px; line-height: 1.4; max-width: 70vw;",
      "  box-shadow: 0 4px 16px rgba(0,0,0,0.35);",
      "  pointer-events: none; white-space: nowrap;",
      "  opacity: 0; transition: opacity .18s;",
      "}",
      ".dsh-ig-navcap.dsh-ig-show { opacity: 1; }",
      ".dsh-ig-navcap::before {",
      "  content: ''; width: 8px; height: 8px; border-radius: 50%;",
      "  border: 2px solid rgba(255,255,255,0.35); border-top-color: #fff;",
      "  margin-right: 8px; display: inline-block;",
      "  animation: dsh-ig-navcap-spin .8s linear infinite;",
      "}",
      "@keyframes dsh-ig-navcap-spin { to { transform: rotate(360deg); } }",
      "/* ── Zoom / pan pad (right side, under the download toolbar) ──────── */",
      "/* Buttons for zooming and moving the view, so the wheel and drag are no",
      "   longer the only way in. The mouse gestures keep working unchanged.",
      "   `top` is set from JS (positionZoombar) to sit just below the toolbar,",
      "   whose height changes when the prev/next arrows appear — a hard-coded",
      "   top would drift and overlap once the toolbar grows. */",
      ".dsh-ig-zoombar {",
      "  position: fixed; right: 20px; z-index: 10001;",
      "  display: grid; grid-template-columns: repeat(3, 36px);",
      "  grid-auto-rows: 36px; gap: 6px; justify-items: center;",
      "  align-items: center;",
      "}",
      ".dsh-ig-zoombar button {",
      "  width: 36px; height: 36px;",
      "  border-radius: 50%; border: 1px solid rgba(255,255,255,0.22);",
      "  background: rgba(0,0,0,0.55);",
      "  color: #fff; font-size: 16px; line-height: 1;",
      "  cursor: pointer; display: flex;",
      "  align-items: center; justify-content: center;",
      "  -webkit-backdrop-filter: blur(8px);",
      "  backdrop-filter: blur(8px);",
      "  box-shadow: 0 2px 10px rgba(0,0,0,0.35);",
      "  transition: background 0.15s;",
      "  user-select: none;",
      "}",
      ".dsh-ig-zoombar button:hover { background: rgba(0,0,0,0.72); }",
      ".dsh-ig-zoombar button:active { background: rgba(0,0,0,0.85); }",
      "/* Row/cell placement of the pad: zoom pair on top, d-pad below. */",
      ".dsh-ig-zoom-out { grid-column: 1; grid-row: 1; }",
      ".dsh-ig-zoom-in { grid-column: 2; grid-row: 1; }",
      ".dsh-ig-zoom-reset { grid-column: 3; grid-row: 1; font-size: 14px; }",
      ".dsh-ig-pan-up { grid-column: 2; grid-row: 2; }",
      ".dsh-ig-pan-left { grid-column: 1; grid-row: 3; }",
      ".dsh-ig-pan-reset { grid-column: 2; grid-row: 3; font-size: 14px; }",
      ".dsh-ig-pan-right { grid-column: 3; grid-row: 3; }",
      ".dsh-ig-pan-down { grid-column: 2; grid-row: 4; }",
      ".dsh-ig-zoombar .dsh-ig-zoom-level {",
      "  grid-column: 1 / -1; grid-row: 5;",
      "  color: #fff; font-size: 11px;",
      "  font-family: system-ui, sans-serif; line-height: 1;",
      "  background: rgba(0,0,0,0.55); padding: 3px 8px;",
      "  border-radius: 8px; justify-self: center;",
      "}",
      "/* ── Navigation arrows ────────────────────────────────────────────── */",
      ".dsh-ig-nav {",
      "  position: fixed; top: 50%; z-index: 10001;",
      "  transform: translateY(-50%);",
      "  width: 48px; height: 48px;",
      "  border-radius: 50%; border: 1px solid rgba(255,255,255,0.22);",
      "  background: rgba(0,0,0,0.5);",
      "  color: #fff; font-size: 24px;",
      "  cursor: pointer; display: flex;",
      "  align-items: center; justify-content: center;",
      "  backdrop-filter: blur(8px);",
      "  box-shadow: 0 2px 12px rgba(0,0,0,0.4);",
      "  transition: background 0.15s, opacity 0.15s;",
      "}",
      ".dsh-ig-nav:hover { background: rgba(0,0,0,0.7); }",
      ".dsh-ig-nav.dsh-ig-hidden { opacity: 0; pointer-events: none; }",
      ".dsh-ig-prev { left: 20px; }",
      ".dsh-ig-next { right: 20px; }",
      "/* ── Counter / caption ────────────────────────────────────────────── */",
      ".dsh-ig-counter {",
      "  position: fixed; bottom: 20px; left: 50%;",
      "  transform: translateX(-50%);",
      "  z-index: 10001;",
      "  color: rgba(255,255,255,0.7);",
      "  font-size: 13px; font-family: system-ui, sans-serif;",
      "  background: rgba(0,0,0,0.5);",
      "  padding: 4px 12px; border-radius: 12px;",
      "  backdrop-filter: blur(8px);",
      "}",
      ".dsh-ig-caption {",
      "  position: fixed; bottom: 52px; left: 50%;",
      "  transform: translateX(-50%);",
      "  z-index: 10001;",
      "  color: rgba(255,255,255,0.85);",
      "  font-size: 12px; font-family: system-ui, sans-serif;",
      "  max-width: 80vw; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;",
      "  background: rgba(0,0,0,0.5);",
      "  padding: 4px 12px; border-radius: 12px;",
      "  backdrop-filter: blur(8px);",
      "}",
      ".dsh-ig-counter.dsh-ig-hidden,",
      ".dsh-ig-caption.dsh-ig-hidden {",
      "  display: none !important;",
      "}",
      "/* ── Chat image: capped inline display (ZCode-style, no crop) ──────── */",
      "/* Class-only enhancement: the <img> stays exactly where DSH rendered it. */",
      ".dsh-ig-img {",
      "  display: block !important;",
      "  max-width: 100% !important;",
      "  width: auto !important;",
      "  height: auto !important;",
      "  max-height: min(460px, 64vh) !important;",
      "  object-fit: contain;",
      "  border-radius: 8px;",
      "  cursor: zoom-in !important;",
      "  transition: box-shadow 0.15s ease;",
      "}",
      ".dsh-ig-img:hover { box-shadow: 0 2px 12px rgba(0,0,0,0.25); }",
      /* Momentary ring marking where the "locate in transcript" button landed.
         Restored together with the lightbox jump button; kept to a box-shadow
         ring so it highlights the picture without covering it. */
      ".dsh-ig-flash {",
      "  animation: dsh-ig-flash-kf 1.1s ease-out 1;",
      "  border-radius: 8px;",
      "}",
      "@keyframes dsh-ig-flash-kf {",
      "  0%   { box-shadow: 0 0 0 3px rgba(24,144,255,0.85); }",
      "  60%  { box-shadow: 0 0 0 3px rgba(24,144,255,0.45); }",
      "  100% { box-shadow: 0 0 0 3px rgba(24,144,255,0); }",
      "}",
      /* Multi-image message (nine-grid): when a message block's element
         children are ALL image-only wrappers, the container becomes a CSS
         grid and each wrapper gets display:contents so its <img> becomes a
         grid item — pure CSS, no nodes created/moved/removed; if React
         re-renders and drops the classes, images fall back to the capped
         inline style until the next scan re-applies them. */
      ".dsh-ig-gallery {",
      "  display: grid !important;",
      "  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));",
      "  gap: 8px;",
      "  align-items: stretch;",
      "  margin: 8px 0;",
      "}",
      ".dsh-ig-gallery > .dsh-ig-span { grid-column: 1 / -1; }",
      ".dsh-ig-gallery > .dsh-ig-pass { display: contents; }",
      ".dsh-ig-gallery > img.dsh-ig-img,",
      ".dsh-ig-gallery > .dsh-ig-pass > img.dsh-ig-img {",
      "  width: 100% !important;",
      "  max-height: 200px !important;",
      "  object-fit: contain;",
      "  background: rgba(127,127,127,0.10);",
      "}",
      "/* -- Image block modes: EXPANDED (default) / THUMBS / HIDDEN ------- */",
      "/* The switches live in ONE place - next to the composer's access-mode",
      "   control - instead of drawing buttons onto every image. They act on",
      "   every image block in the conversation at once.",
      "   Expanded: full-size images.  Thumbs: one horizontal strip of small",
      "   tiles (no vertical bulk).  Hidden: nothing but a slim placeholder. */",
      "/* ── The two global switches (real buttons, injected by JS) ───────── */",
      ".dsh-ig-switch {",
      "  display: inline-flex; align-items: center; gap: 4px;",
      "  height: 26px; padding: 0 8px; margin-left: 6px;",
      "  border: none; border-radius: 13px; cursor: pointer;",
      "  background: var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,0.14));",
      "  color: var(--dsw-alias-label-secondary, #888);",
      "  /* Never let a host overlay swallow the press. */",
      "  pointer-events: auto !important;",
      "  position: relative !important;",
      "  z-index: 5 !important;",
      "  font-size: 12px; font-family: system-ui, sans-serif; line-height: 1;",
      "  white-space: nowrap; transition: background 0.15s, color 0.15s;",
      "}",
      ".dsh-ig-switch:hover {",
      "  background: var(--dsw-alias-state-business-primary, rgba(24,144,255,0.18));",
      "  color: var(--dsw-alias-label-primary, #222);",
      "}",
      ".dsh-ig-switch.dsh-ig-switch-on {",
      "  background: var(--dsw-alias-state-business-primary, rgba(24,144,255,0.22));",
      "  color: var(--dsw-alias-label-primary, #222);",
      "}",
      ".dsh-ig-switch-icon { font-size: 13px; line-height: 1; }",
      "/* Columns-per-row field, sitting between the thumbnail and hide switches. */",
      ".dsh-ig-cols {",
      "  display: inline-flex; align-items: center; gap: 3px;",
      "  margin-left: 6px; height: 26px;",
      "  font-size: 12px; font-family: system-ui, sans-serif;",
      "  color: var(--dsw-alias-label-secondary, #888);",
      "}",
      ".dsh-ig-cols-label { line-height: 1; }",
      ".dsh-ig-cols-input {",
      "  width: 40px; height: 24px; padding: 0 4px;",
      "  border: 1px solid var(--dsw-alias-border-l2, rgba(127,127,127,0.4));",
      "  border-radius: 6px; background: transparent;",
      "  color: var(--dsw-alias-label-primary, inherit);",
      "  font-size: 12px; font-family: system-ui, sans-serif;",
      "  text-align: center;",
      "}",
      ".dsh-ig-cols-input:focus {",
      "  outline: none;",
      "  border-color: var(--dsw-alias-state-business-primary, rgba(24,144,255,0.8));",
      "}",
      "/* ── Popover holding the four controls ────────────────────────────── */",
      "/* One compact trigger stays in the composer row; the controls slide out.",
      "   Same pattern as dsh-model-fold's side panel. */",
      ".dsh-ig-pop {",
      "  position: fixed; z-index: 2147483000;",
      "  display: flex; flex-direction: column; gap: 6px;",
      "  align-items: stretch !important;",
      "  min-width: 190px; padding: 8px;",
      "  border-radius: 12px;",
      "  background: var(--dsw-specific-input-major, rgba(30,30,32,0.96));",
      "  box-shadow: 0 10px 32px rgba(0,0,0,0.28);",
      "  border: 1px solid var(--dsw-alias-border-l2, rgba(127,127,127,0.25));",
      "  transform: translateY(6px); opacity: 0;",
      "  transition: transform .16s ease, opacity .16s ease;",
      "  pointer-events: none; visibility: hidden;",
      "}",
      ".dsh-ig-pop-open {",
      "  transform: translateY(0); opacity: 1;",
      "  pointer-events: auto; visibility: visible;",
      "}",
      "/* Controls inside the popover: full-width rows, label left, value right. */",
      ".dsh-ig-pop .dsh-ig-switch {",
      "  margin-left: 0 !important;",
      "  width: 100% !important;",
      "  justify-content: flex-start !important;",
      "  height: 30px !important;",
      "  border-radius: 8px !important;",
      "}",
      ".dsh-ig-pop .dsh-ig-cols {",
      "  margin-left: 0 !important;",
      "  justify-content: space-between !important;",
      "  width: 100% !important;",
      "  height: 30px !important;",
      "}",
      ".dsh-ig-pop .dsh-ig-cols-input { width: 56px !important; }",
      ".dsh-ig-trigger-text { font-size: 12px; }",
      "/* Shared hover/press styling for the switches in the toolbar. */",
      ".dsh-ig-switch.dsh-ig-switch-pulse {",
      "  background: var(--dsw-alias-state-business-primary, rgba(24,144,255,0.35));",
      "  transform: scale(0.94);",
      "}",
      "/* Blocks no longer carry buttons; keep the class inert for stale nodes. */",
      ".dsh-ig-foldmark { position: relative !important; }",
      "/* ── REBUILT GRID (ours; images are MOVED inside it) ──────────────────── */",
      "/* DSH wraps every markdown image in its own <p>, so styling a guessed",
      "   ancestor can only see one grid item per wrapper. rebuildGrid() moves the",
      "   images into this container instead, which makes the layout ours. */",
      ".dsh-ig-grid {",
      "  display: grid !important;",
      "  grid-template-columns: repeat(3, minmax(0, 1fr));",
      "  gap: 8px !important;",
      "  align-items: stretch !important;",
      "  justify-content: start !important;",
      "  padding: 4px 0 !important; margin: 4px 0 !important;",
      "  width: 100% !important; max-width: 100% !important;",
      "  box-sizing: border-box !important;",
      "}",
      ".dsh-ig-grid > img, .dsh-ig-grid > p, .dsh-ig-grid > div {",
      "  min-width: 0 !important; min-height: 0 !important;",
      "  width: 100% !important; margin: 0 !important; padding: 0 !important;",
      "  box-sizing: border-box !important;",
      "}",
      ".dsh-ig-grid > img, .dsh-ig-grid > * img {",
      "  display: block !important;",
      "  width: 100% !important; height: 140px !important;",
      "  min-width: 100% !important; max-width: 100% !important;",
      "  /* contain: show the whole photo instead of cropping it to fill. */",
      "  object-fit: contain !important; object-position: center !important;",
      "  border-radius: 8px !important; margin: 0 auto !important;",
      "  background: rgba(0,0,0,0.06) !important;",
      "  box-sizing: border-box !important; cursor: zoom-in !important;",
      "}",
      ".dsh-ig-grid > * img:hover { box-shadow: 0 4px 16px rgba(0,0,0,0.25) !important; }",
      "/* ── THUMBS: one horizontal row, fixed height, no vertical bulk ──── */",
      ".dsh-ig-thumbs {",
      "  /* Thumbnail GRID with a FIXED column count: auto-fill derives its column",
      "     count from the container width and degenerates to one column whenever",
      "     that width is indefinite, which is exactly what was reported. */",
      "  display: grid !important;",
      "  grid-template-columns: repeat(4, minmax(0, 1fr)) !important;",
      "  gap: 8px !important;",
      "  align-items: start !important;",
      "  white-space: normal !important;",
      "  overflow: visible !important;",
      "  margin: 6px 0 !important;",
      "  /* Width must be definite, or the tracks have nothing to divide. */",
      "  width: 100% !important;",
      "  max-width: 100% !important;",
      "  box-sizing: border-box !important;",
      "}",
      ".dsh-ig-thumbs.dsh-ig-gallery {",
      "  display: grid !important;",
      "  grid-template-columns: repeat(4, minmax(0, 1fr)) !important;",
      "  width: 100% !important;",
      "}",
      ".dsh-ig-thumbs > * {",
      "  display: block !important;",
      "  padding: 0 !important; margin: 0 !important; float: none !important;",
      "  min-width: 0 !important; white-space: normal !important;",
      "}",
      "/* Caption paragraphs span the whole row instead of taking a tile. */",
      ".dsh-ig-thumbs > *:not(:has(img)) { grid-column: 1 / -1 !important; }",
      "/* Tiles inside a wrapper fill it edge to edge. */",
      ".dsh-ig-thumbs img.dsh-ig-img {",
      "  display: block !important;",
      "  height: 110px !important; width: 100% !important;",
      "  max-width: 100% !important; min-width: 0 !important;",
      "  /* v1.7.2: contain, not cover. cover keeps the tile perfectly filled but",
      "     crops whatever does not fit the box, and the user asked for the whole",
      "     photo — cover was silently cutting the edges off every thumbnail. */",
      "  object-fit: contain !important; vertical-align: top !important;",
      "  margin: 0 !important;",
      "  border-radius: 6px;",
      "  background: rgba(0,0,0,0.06);",
      "  -webkit-mask-image: none !important; mask-image: none !important;",
      "}",
      "/* v1.7.2 BUG FIX: scope the typography reset to wrappers that HOLD an image.",
      "   The previous selector matched every <span>/<strong>/<em>/<b>/<i>/<small>",
      "   in the collapsed block, and a block is a whole message row — so ordinary",
      "   prose and TABLE cells had their font-size forced to 12px and wrapped oddly.",
      "   Tiles only need this on the wrappers around a picture. */",
      ".dsh-ig-thumbs *:has(> img.dsh-ig-img) strong, .dsh-ig-thumbs *:has(> img.dsh-ig-img) em,",
      ".dsh-ig-thumbs *:has(> img.dsh-ig-img) b, .dsh-ig-thumbs *:has(> img.dsh-ig-img) i,",
      ".dsh-ig-thumbs *:has(> img.dsh-ig-img) span, .dsh-ig-thumbs *:has(> img.dsh-ig-img) small {",
      "  display: inline !important; white-space: normal !important;",
      "  max-width: 100% !important; overflow: visible !important;",
      "  font-size: 12px !important; line-height: 1.5 !important;",
      "  vertical-align: middle !important;",
      "}",
      "/* -- HIDDEN: images gone, and the space they occupied goes with them. ---",
      "   Hiding used to leave the wrapper's own padding/margins (and a forced",
      "   18px min-height) behind, so a large blank band stayed in the transcript.",
      "   The images are removed from layout, then every box that only existed to",
      "   hold them is collapsed: no height, no margin, no padding, nothing. */",
      ".dsh-ig-hidden-block img.dsh-ig-img { display: none !important; }",
      "/* Also covers host-rendered markdown images, whose <img> sits inside one or",
      "   more wrappers within the tagged block. */",
      ".dsh-ig-hidden-block img { display: none !important; }",
      "/* Wrappers around a hidden picture no longer contribute to layout. */",
      ".dsh-ig-hidden-block :has(> img),",
      ".dsh-ig-hidden-block :has(> * > img) {",
      "  display: none !important;",
      "}",
      "/* The block itself closes up when pictures were all it held. */",
      ".dsh-ig-hidden-block {",
      "  min-height: 0 !important;",
      "  margin: 0 !important;",
      "  padding: 0 !important;",
      "}",
      "/* ── TILE LAYOUT (v1.7.2) ──────────────────────────────────────────────",
      "   The column layout lives on the WRAPPER, not on the image.",
      "   DSH puts every markdown image in its own <p>/<div>, and a float only",
      "   flows beside siblings inside the same container — so floating the <img>",
      "   left each tile on a row of its own (the reported 'every row is one",
      "   picture'), and the column field only narrowed that single tile.",
      "   Floating the WRAPPER at a fraction of the row width puts the tiles side",
      "   by side, whatever container the host chose.",
      "   ",
      "   IMPORTANT: only wrappers this module EXPLICITLY marked get the float.",
      "   An earlier version matched any p/div that contained a tile, which also",
      "   caught paragraphs that merely sit near an image — those shrank to one",
      "   column width and their prose reflowed. tickThumb() now adds",
      "   .dsh-ig-tilewrap only to a wrapper whose entire content is the picture",
      "   (no other elements, no text), so text containers are never touched. */",
      "/* v1.7.2 — RESTORED to the known-good layout.",
      "   This is exactly the CSS from the build the user verified as \"the pictures",
      "   are side by side and the column count works\". Several later attempts",
      "   (inline-block, flex on the parent, flow-root, per-tile clear) all made",
      "   the tiles stack in ONE column instead, so they were reverted.",
      "   The remaining complaint against this build was only that following prose",
      "   wrapped beside the tiles — handled below with the smallest possible",
      "   addition, without touching the mechanism that makes the row work. */",
      ".dsh-ig-tilewrap {",
      "  float: left !important;",
      "  width: calc(100% / var(--dsh-ig-cols, 4)) !important;",
      "  max-width: calc(100% / var(--dsh-ig-cols, 4)) !important;",
      "  box-sizing: border-box !important;",
      "  margin: 2px 0 !important;",
      "  padding: 2px !important;",
      "  line-height: 0 !important;",
      "  min-height: 0 !important;",
      "  clear: none !important;",
      "}",
      "/* v1.9.3 — the <p> that holds a tile must not own a line box.",
      "   A tile wrapper is a float, so its <p> is normally zero-height and the",
      "   ten <p>s form one float flow. But a <p> still owns a line box, and any",
      "   inline survivor inside it (zero-sized span, empty lightbox slot, node",
      "   left by an older build) makes that paragraph grow — which pushes the",
      "   whole float flow down and leaves the FIRST tile standing ~20px above",
      "   its neighbours. Measured on a replica of the host container: with a",
      "   survivor, img tops were 4/40/40; with this rule, 4/4/4.",
      "   Applied only to wrappers that carry no prose, and never to the message",
      "   container: making that a BFC traps the floats and collapses the row to",
      "   a single column (the historical regression this module must not repeat). */",
      ".dsh-ig-tileline {",
      "  margin: 0 !important;",
      "  padding: 0 !important;",
      "  border: 0 !important;",
      "  line-height: 0 !important;",
      "  font-size: 0 !important;",
      "  min-height: 0 !important;",
      "}",
      "/* Prose that follows the tile run starts on its own full-width line.",
      "   This is the minimal addition on top of the known-good float layout:",
      "   it only clears elements that come AFTER all the tiles, which is safe",
      "   (it cannot push a tile onto its own line). */",
      ".dsh-ig-tilewrap ~ * {",
      "  clear: both !important;",
      "}",
      "/* An earlier build promoted a picture row to a grid container here. That",
      "   required a container holding nothing but pictures, which DSH does not",
      "   produce (a row always also carries prose), so the rule never applied and",
      "   the mechanism was removed. Kept class is inert for stale sessions. */",
      ".dsh-ig-gridhost { }",
      "/* v1.7.2 — the empty containers that complete a short last row.",
      "   Every tile is 1/N wide; a row that ends early is completed by adding",
      "   empty tiles of exactly the same size, so all containers match and any",
      "   prose that follows has no gap to flow into.",
      "   markGridHosts() creates them as SIBLINGS of the pictures (a float only",
      "   joins the row formed by its siblings) and clearGridHosts() removes them,",
      "   so no host-owned node is ever touched. */",
      ".dsh-ig-tilewrap-empty {",
      "  float: left !important;",
      "  display: block !important;",
      "  box-sizing: border-box !important;",
      "  visibility: hidden !important;",
      "  pointer-events: none !important;",
      "}",
      "/* Inert: retained so trees left by an older session keep their shape. */",
      ".dsh-ig-spacer { display: none !important; }",
      "/* The image itself fills its wrapper. */",
      "img.dsh-ig-tile {",
      "  display: block !important;",
      "  width: 100% !important; max-width: 100% !important; min-width: 0 !important;",
      "  height: 110px !important;",
      "  object-fit: contain !important; object-position: center !important;",
      "  margin: 0 !important; padding: 0 !important;",
      "  border-radius: 6px !important;",
      "  background: rgba(0,0,0,0.06) !important;",
      "  float: none !important;",
      "  /* The wrapper zeroes font-size to remove inline-block whitespace; the image",
      "     itself must not inherit that, or its own metrics collapse. */",
      "  font-size: 12px !important;",
      "  letter-spacing: normal !important;",
      "  line-height: 0 !important;",
      "}",
      ".dsh-ig-collapsed img.dsh-ig-img { max-height: none !important; }",
      /* 未放大看图（lightbox 未开）时，隐藏所有悬浮控件（导航/下载/关闭/计数/标题），
         避免在对话界面留下"切换图片/下载/关图"等按钮，影响布局美观。 */
      ".dsh-ig-backdrop:not(.dsh-ig-open) .dsh-ig-toolbar,",
      ".dsh-ig-backdrop:not(.dsh-ig-open) .dsh-ig-zoombar,",
      ".dsh-ig-backdrop:not(.dsh-ig-open) .dsh-ig-nav,",
      ".dsh-ig-backdrop:not(.dsh-ig-open) .dsh-ig-counter,",
      ".dsh-ig-backdrop:not(.dsh-ig-open) .dsh-ig-caption {",
      "  visibility: hidden !important;",
      "  opacity: 0 !important;",
      "  pointer-events: none !important;",
      "}",
      /* ── Streaming placeholder ──────────────────────────────────────────────
         流式期宿主渲染不了本地图片：`MarkdownImage` 里 `parseFileLink` 被
         `streaming` 直接跳过、`pathImages` 又被 frozenContext / tailContext
         两处强制置空（源码注释：这两个 vocabulary 是"单一流式闸门"，只对
         settled 渲染生效），于是 src 恒为 undefined，先渲染
         `<span class="imageAlt">{alt}</span>` —— 用户看到的就是"先冒出一串
         文件名/数字，settle 之后才切换成图"。

         这里只藏「流式期的替代文字」，不碰图片本身。settle 后宿主移除
         `data-streaming`（React 里 `streaming || void 0`，值为 undefined 时
         该 data-* 属性不会被渲染出来），替代文字自动恢复可见 —— 所以真正
         加载失败的图仍然照常显示"加载失败 · 文件名"，不会被误伤。

         `data-streaming` 是宿主 dsh-client-ui-chat 挂在助手消息根节点上的裸
         属性（其 lib/client.js `"data-streaming": streaming || void 0`），没有
         走 CSS Module 哈希，可以稳定匹配；`imageAlt` 则必须用 `[class*=]`
         子串匹配才能扛住 `_imageAlt_1ypvv_287` 这类哈希后缀。 */
      "[data-streaming] [class*='imageAlt'] { display: none !important; }",
      /* ── 缩略图总览网格（▤）：覆盖在灯箱内的本会话全图网格 ─────────────── */
      ".dsh-ig-grid-overlay {",
      "  position: fixed !important; inset: 0 !important; z-index: 10002 !important;",
      "  display: flex; flex-direction: column;",
      "  background: rgba(10, 12, 16, 0.96);",
      "  backdrop-filter: blur(6px);",
      "  -webkit-backdrop-filter: blur(6px);",
      "}",
      /* 有系统窗口标题栏（桌面端浏览器窗口 titlebar）时：网格整体下移到标题栏下方，
         最上方那一条留给系统标题栏（颜色/最小化/关闭与系统一致，不再被网格盖住）。 */
      ".dsh-ig-grid-head {",
      "  flex: 0 0 auto; display: flex; align-items: center; gap: 10px;",
      /* 顶栏本身是深色半透明底，网格现在覆盖整个视口（inset:0），所以最上方那条白色
         残影被盖住了；顶部 padding 让出 40px 给窗口的最小化/最大化/关闭按钮。
         返回按钮放到右侧（标题在前 + margin-left:auto）。 */
      "  padding: calc(10px + 40px) 14px 10px;",
      "  border-bottom: 1px solid rgba(255,255,255,0.12);",
      "  color: #e8eaed; font-size: 13px;",
      "}",
      ".dsh-ig-grid-title { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }",
      ".dsh-ig-grid-close {",
      "  flex: 0 0 auto; width: 30px; height: 30px; border-radius: 8px;",
      "  border: 1px solid rgba(255,255,255,0.18); background: rgba(255,255,255,0.08);",
      "  color: #e8eaed; font-size: 15px; line-height: 1; cursor: pointer;",
      "}",
      ".dsh-ig-grid-close:hover { background: rgba(255,255,255,0.18); }",
      ".dsh-ig-grid-back {",
      "  flex: 0 0 auto; height: 30px; padding: 0 12px; border-radius: 8px;",
      "  border: 1px solid rgba(255,255,255,0.18); background: rgba(255,255,255,0.08);",
      "  color: #e8eaed; font-size: 12.5px; line-height: 1; cursor: pointer;",
      "  display: inline-flex; align-items: center; gap: 6px; white-space: nowrap;",
      "  margin-left: auto;",
      "}",
      ".dsh-ig-grid-back:hover { background: rgba(255,255,255,0.18); }",
      ".dsh-ig-grid {",
      "  flex: 1 1 auto; overflow-y: auto; overflow-x: hidden;",
      "  display: grid; grid-template-columns: repeat(auto-fill, minmax(112px, 1fr));",
      "  gap: 10px; padding: 14px; align-content: start;",
      "}",
      ".dsh-ig-grid-cell {",
      "  position: relative; padding: 0; border: 1px solid rgba(255,255,255,0.14);",
      "  border-radius: 8px; overflow: hidden; cursor: pointer; background: #14171c;",
      "  aspect-ratio: 1 / 1; display: flex; align-items: center; justify-content: center;",
      "}",
      ".dsh-ig-grid-cell:hover { border-color: #4c8dff; box-shadow: 0 0 0 2px rgba(76,141,255,0.35); }",
      ".dsh-ig-grid-cell img { max-width: 100%; max-height: 100%; width: auto; height: auto; object-fit: contain; display: block; }",
      ".dsh-ig-grid-tag {",
      "  position: absolute; left: 4px; bottom: 4px; padding: 1px 6px; border-radius: 10px;",
      "  background: rgba(0,0,0,0.62); color: #fff; font-size: 11px; line-height: 1.6;",
      "  pointer-events: none;",
      "}",
    ].join("\n");

    // ── Lightbox singleton ──────────────────────────────────────────────────

    var backdrop = null;
    var lightboxImg = null;
    var lightboxEl = null;
    var zoomLevelEl = null;
    var toolbarEl = null;
    var zoombarEl = null;
    var prevBtn = null;
    var nextBtn = null;
    var counterEl = null;
    var currentImages = [];

    // Keep the zoom/pad cluster just below the toolbar. The toolbar's height
    // changes when the prev/next arrows toggle, so this is computed at render
    // time rather than hard-coded — otherwise the two overlap. Module-level so
    // `open` (outside ensureLightbox) can call it too.
    function positionZoombar() {
      try {
        if (zoombarEl && toolbarEl && typeof toolbarEl.getBoundingClientRect === "function") {
          var r = toolbarEl.getBoundingClientRect();
          zoombarEl.style.top = (r.bottom + 10) + "px";
        }
      } catch (e) {}
    }

    var currentIndex = 0;
    var lastFocused = null;
    var captionEl = null;
    var zoomScale = 1;
    var panX = 0;
    var panY = 0;

    function makeBtn(className, html, title, handler, ariaLabel) {
      var b = document.createElement("button");
      if (className) b.className = className;
      // The glyph lives in its own span so feedback code can swap it (e.g. show
      // ✓ for a second after "copy path") without touching the button's other
      // content or its layout.
      var icon = document.createElement("span");
      icon.className = "dsh-ig-btn-icon";
      icon.innerHTML = html;
      b.appendChild(icon);
      if (title) b.title = title;
      if (ariaLabel) b.setAttribute("aria-label", ariaLabel);
      b.addEventListener("click", function (e) {
        e.stopPropagation();
        handler(e, b);
      });
      return b;
    }

    // Styles are installed at startup, NOT when the lightbox first opens: the
    // fold badge is a pure-CSS affordance on chat images, so a user who never
    // opened the lightbox would otherwise never see it. Re-installing also
    // drops the stylesheet a previous hot-reloaded module left behind, so old
    // rules can never linger next to the new ones.
    function injectStyles() {
      var existing = document.querySelectorAll("style");
      for (var i = 0; i < existing.length; i++) {
        var text = existing[i].textContent || "";
        if (text.indexOf(".dsh-ig-backdrop") >= 0 || text.indexOf(".dsh-ig-foldmark") >= 0) {
          existing[i].remove();
        }
      }
      var style = document.createElement("style");
      style.setAttribute("data-dsh-ig-css", "1");
      style.textContent = CSS;
      document.head.appendChild(style);
    }

    function ensureLightbox() {
      // 桌面端（Electron）窗口有系统标题栏：给 body 打标记，让网格覆盖层从标题栏下方
      // 开始（top:32px），最上方保留系统标题栏的颜色/最小化/关闭，不再被网格盖住。
      try {
        var isElectron = !!(window.process && window.process.versions && window.process.versions.electron)
          || /Electron/i.test(navigator.userAgent || "");
        if (isElectron) document.body.classList.add("dsh-ig-has-titlebar");
      } catch (e) {}
      // A retained backdrop that is no longer in the document (removed by the
      // host, or dropped by a hot-reloaded module) would otherwise make the
      // lightbox permanently unopenable: rebuild instead of trusting the var.
      if (backdrop && typeof backdrop.isConnected === "boolean" && !backdrop.isConnected) {
        backdrop = null;
        lightboxImg = null;
        prevBtn = null;
        nextBtn = null;
        counterEl = null;
        captionEl = null;
      }
      if (backdrop) return;

      // Live patch reload can leave a previous module instance's backdrop
      // orphaned in the DOM; drop stale ones so two toolbars never stack.
      var stale = document.querySelectorAll(".dsh-ig-backdrop");
      for (var i = 0; i < stale.length; i++) stale[i].remove();

      injectStyles();

      backdrop = document.createElement("div");
      backdrop.className = "dsh-ig-backdrop";
      // role / aria-modal are deliberately NOT set at creation. This backdrop is
      // a RESIDENT body node (only display:none while closed), so a creation-time
      // `setAttribute("role","dialog")` makes it advertise itself as an OPEN
      // dialog for the whole session. open()/close() own the attribute now.
      backdrop.setAttribute("aria-label", "图片查看器");
      backdrop.addEventListener("click", function (e) {
        if (e.target === backdrop) close();
      });

      var lightbox = document.createElement("div");
      lightbox.className = "dsh-ig-lightbox";
      // 模块级引用（gridOverlay 等兄弟函数要挂到 lightbox 上；此前只有这个局部 var，
      // ensureGridOverlay 里直接引用 lightbox → ReferenceError 被 try/catch 吞掉 → 网格从未渲染）
      lightboxEl = lightbox;

      lightboxImg = document.createElement("img");
      lightboxImg.decoding = "async";
      lightboxImg.addEventListener("click", function (e) {
        e.stopPropagation();
        // 放大状态下点击图片直接关闭（放大的图会盖住 backdrop，保证一定能关掉）
        if (zoomScale > 1) { close(); return; }
        setZoom(1.6);
      });
      lightboxImg.addEventListener("wheel", function (e) {
        e.preventDefault();
        setZoom(zoomScale + (e.deltaY < 0 ? 0.3 : -0.3));
      }, { passive: false });
      var igDragging = false, igLastX = 0, igLastY = 0;
      lightboxImg.addEventListener("mousedown", function (e) {
        if (zoomScale <= 1) return;
        igDragging = true; igLastX = e.clientX; igLastY = e.clientY;
        lightboxImg.style.cursor = "grabbing";
      });
      window.addEventListener("mousemove", function (e) {
        if (!igDragging) return;
        panX += e.clientX - igLastX; panY += e.clientY - igLastY;
        igLastX = e.clientX; igLastY = e.clientY;
        lightboxImg.style.transform = "scale(" + zoomScale + ") translate(" + panX + "px," + panY + "px)";
      });
      window.addEventListener("mouseup", function () {
        if (igDragging) { igDragging = false; lightboxImg.style.cursor = "zoom-out"; }
      });

      var igTouchX = 0, igTouchY = 0, igTouching = false;
      lightboxImg.addEventListener("touchstart", function (e) {
        if (e.touches.length === 1) {
          igTouching = true; igTouchX = e.touches[0].clientX; igTouchY = e.touches[0].clientY;
        }
      }, { passive: true });
      lightboxImg.addEventListener("touchend", function (e) {
        if (!igTouching) return;
        igTouching = false;
        var t = e.changedTouches[0];
        var dx = t.clientX - igTouchX, dy = t.clientY - igTouchY;
        if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) {
          navigate(dx < 0 ? 1 : -1);
        }
      }, { passive: true });
      lightbox.appendChild(lightboxImg);

      var toolbar = document.createElement("div");
      toolbar.className = "dsh-ig-toolbar";
      toolbarEl = toolbar;

      // Close + download on the TOP ROW, side by side (two-column grid). The
      // navigation arrows sit under them, then the file actions, then the
      // conversation-wide switches.
      toolbar.appendChild(makeBtn("", "✕", "关闭 (Esc)", function () { close(); }, "关闭"));
      toolbar.appendChild(makeBtn("", "⬇", "下载图片", function () { downloadCurrent(); }, "下载图片"));

      // Navigation arrows (row 2). Hidden when there is only one image.
      prevBtn = makeBtn("dsh-ig-toolbar-nav dsh-ig-hidden", "‹", "上一张", function () { navigate(-1); }, "上一张");
      nextBtn = makeBtn("dsh-ig-toolbar-nav dsh-ig-hidden", "›", "下一张", function () { navigate(1); }, "下一张");
      toolbar.appendChild(prevBtn);
      toolbar.appendChild(nextBtn);

      // Locate-in-transcript (row 3). Acts on the picture currently displayed:
      // closes the overlay, unfolds its block, scrolls that exact image into
      // view and rings it for a moment. It is deliberately a separate button
      // from prev/next — "show me where this one lives" is a different action
      // from "show me the next one".
      toolbar.appendChild(makeBtn("", "⌖", "定位到正文中的这张图", function () {
        jumpOrGuide(currentImages[currentIndex]);
      }, "定位到正文"));

      // 全会话图片库：读本地会话文件里的所有图片（含更早历史、已被虚拟化卸载的），
      // 按时间序塞进同一个灯箱翻看。不依赖页面是否已渲染，因此既翻得到、也不卡。
      toolbar.appendChild(makeBtn("", "☷", "浏览本会话全部图片（按时间顺序，含更早历史）", function () {
        openSessionGallery();
      }, "全会话图片"));

      // 缩略图总览：把本会话全部图片铺成缩略图网格一次看全（已渲染/未渲染、
      // 含更早历史的都在），点任意缩略图直接在灯箱里放大看，再点 ⌖ 定位到正文。
      toolbar.appendChild(makeBtn("", "⊞", "全部图片：本会话所有图片缩略图网格，点一张直接看 / ⌖ 定位（与正文「收成缩略图」是两套，互不影响）", function () {
        openThumbnailGrid();
      }, "全部图片"));

      // Local-file conveniences. Both act on the file behind the picture, so
      // both are "local only" — for a remote URL there is no path to copy or
      // folder to open, and the buttons say so instead of silently doing
      // nothing.
      toolbar.appendChild(makeBtn("", "⧉", "复制图片文件路径", function (e, btn) { copyImagePath(btn); }, "复制路径"));
      toolbar.appendChild(makeBtn("", "📂", "在文件夹中显示", function (e, btn) { revealImageFile(btn); }, "在文件夹中显示"));

      // Same two switches as the composer row, acting conversation-wide: flip
      // every image block, then close the lightbox so the result is visible.
      toolbar.appendChild(makeBtn("", "▦", "全部收成缩略图", function () {
        toggleAllBlocks("thumb");
        close();
      }, "全部收成缩略图"));
      toolbar.appendChild(makeBtn("", "⊘", "全部隐藏", function () {
        toggleAllBlocks("hidden");
        close();
      }, "全部隐藏"));
      // 检查更新（与其他插件一致）：不改图、不关图层，弹一条 toast 告知结果。
      toolbar.appendChild(makeBtn("dsh-ig-toolbar-upd", "⟳", "检查更新（对比 npm 上 dsh-chat-image-lightbox 的最新版本）", function (e, btn) { checkUpdate(btn); }, "检查更新"));

      // ── Zoom / pan pad ──────────────────────────────────────────────────
      // Explicit controls for what the wheel and drag already do. The mouse
      // gestures stay untouched; these are simply an alternative that does not
      // depend on gesture sensitivity.
      var zoombar = document.createElement("div");
      zoombar.className = "dsh-ig-zoombar";
      zoombarEl = zoombar;

      function padBtn(cls, glyph, title, onPress) {
        var b = document.createElement("button");
        b.type = "button";
        b.className = cls;
        b.textContent = glyph;
        b.title = title;
        b.setAttribute("aria-label", title);
        // Press-and-hold repeats, so moving the view far does not need dozens
        // of clicks.
        var timer = null;
        var start = function (e) {
          e.preventDefault();
          e.stopPropagation();
          onPress();
          if (timer) clearInterval(timer);
          timer = setInterval(onPress, 120);
        };
        var stop = function () {
          if (timer) { clearInterval(timer); timer = null; }
        };
        b.addEventListener("mousedown", start);
        b.addEventListener("mouseup", stop);
        b.addEventListener("mouseleave", stop);
        b.addEventListener("touchstart", start, { passive: false });
        b.addEventListener("touchend", stop);
        b.addEventListener("click", function (e) { e.stopPropagation(); });
        return b;
      }

      zoombar.appendChild(padBtn("dsh-ig-zoom-out", "−", "缩小 [-]",
        function () { setZoom(zoomScale - 0.25); updateZoomLabel(); }));
      zoombar.appendChild(padBtn("dsh-ig-zoom-in", "＋", "放大 [+]",
        function () { setZoom(zoomScale + 0.25); updateZoomLabel(); }));
      zoombar.appendChild(padBtn("dsh-ig-zoom-reset", "1×", "重置缩放到 100%",
        function () { setZoom(1); updateZoomLabel(); }));

      zoombar.appendChild(padBtn("dsh-ig-pan-up", "↑", "上移视角 (Shift+↑)",
        function () { panBy(0, PAN_STEP); }));
      zoombar.appendChild(padBtn("dsh-ig-pan-left", "←", "左移视角 (Shift+←)",
        function () { panBy(PAN_STEP, 0); }));
      zoombar.appendChild(padBtn("dsh-ig-pan-reset", "⟲", "视角居中",
        function () { panX = 0; panY = 0; applyZoom(); }));
      zoombar.appendChild(padBtn("dsh-ig-pan-right", "→", "右移视角 (Shift+→)",
        function () { panBy(-PAN_STEP, 0); }));
      zoombar.appendChild(padBtn("dsh-ig-pan-down", "↓", "下移视角 (Shift+↓)",
        function () { panBy(0, -PAN_STEP); }));

      var zoomLevel = document.createElement("div");
      zoomLevel.className = "dsh-ig-zoom-level";
      zoomLevel.textContent = "100%";
      zoombar.appendChild(zoomLevel);
      zoomLevelEl = zoomLevel;
      updateZoomLabel();

      backdrop.appendChild(lightbox);
      backdrop.appendChild(toolbar);
      backdrop.appendChild(zoombar);

      counterEl = document.createElement("div");
      counterEl.className = "dsh-ig-counter";

      captionEl = document.createElement("div");
      captionEl.className = "dsh-ig-caption";

      backdrop.appendChild(counterEl);
      backdrop.appendChild(captionEl);
      document.body.appendChild(backdrop);

      document.addEventListener("keydown", function (e) {
        if (!backdrop || !backdrop.classList.contains("dsh-ig-open")) return;
        // 网格打开时 Esc 只关网格（回到灯箱大图界面），不关整个灯箱。
        if (e.key === "Escape" && gridOverlay) { e.stopPropagation(); e.preventDefault(); hideGridOverlay(); return; }
        if (e.key === "Escape") { close(); return; }
        // Shift + arrows move the view (same as the pad); plain arrows page.
        if (e.shiftKey) {
          if (e.key === "ArrowUp") { e.preventDefault(); panBy(0, PAN_STEP); }
          else if (e.key === "ArrowDown") { e.preventDefault(); panBy(0, -PAN_STEP); }
          else if (e.key === "ArrowLeft") { e.preventDefault(); panBy(PAN_STEP, 0); }
          else if (e.key === "ArrowRight") { e.preventDefault(); panBy(-PAN_STEP, 0); }
          else if (e.key === "+" || e.key === "=") { e.preventDefault(); setZoom(zoomScale + 0.25); }
          else if (e.key === "-" || e.key === "_") { e.preventDefault(); setZoom(zoomScale - 0.25); }
          return;
        }
        if (e.key === "ArrowLeft") navigate(-1);
        else if (e.key === "ArrowRight") navigate(1);
        else if (e.key === "+" || e.key === "=") setZoom(zoomScale + 0.25);
        else if (e.key === "-" || e.key === "_") setZoom(zoomScale - 0.25);
      });
    }

    // 全会话图片库（A 方案）：向宿主读本地会话文件里的全部图片清单，按时间序
    // 直接灌进同一个灯箱翻看——不依赖页面里是否已渲染，所以更早历史里的图也能
    // 看、能翻；图片按需加载（只预取相邻张），不会一次性解码整页而卡死。
    // 把宿主 /session-images 返回的清单映射成灯箱条目。id / path / name 三个字段都必须
    // 带上（供 ⌖ 的 sessionImgMatch 精确匹配）；src 指向实际可加载的图片地址。
    // 当前一次全会话图片序列（toGalleryEntries 生成，按 seq 排序）。模块级持有，不挂在 entry 上。
    var IG_SEQ_LIST = null;
    function toGalleryEntries(list) {
      var entries = [];
      if (!list) return entries;
      for (var i = 0; i < list.length; i++) {
        var it = list[i];
        if (!it || (!it.id && !it.src && !it.path)) continue;
        entries.push({
          src: it.src || ("/api/image-gallery/attachment?id=" + encodeURIComponent(it.id)),
          alt: it.name || "",
          id: it.id || "",
          path: it.path || "",
          name: it.name || "",
          __sess: true,
          __id: it.id || "",
          __seq: it.seq,
          __time: it.time,
          __role: it.role,
          __turn: (typeof it.turn === "number" ? it.turn : 0)
        });
      }
      // 记录「同一轮次内，这张图是该轮第几张」（按 host 返回顺序 = 发送到正文的先后顺序）。
      // 供「先定位轮次、再按轮内顺序取第 N 张」使用，作为路径/文件名匹配失败时的兜底。
      var perTurn = {};
      for (var a = 0; a < entries.length; a++) {
        var t = entries[a].__turn || 0;
        if (!perTurn[t]) perTurn[t] = 0;
        entries[a].__ordInTurn = perTurn[t];
        perTurn[t]++;
      }
      for (var b = 0; b < entries.length; b++) {
        var tb = entries[b].__turn || 0;
        entries[b].__turnTotal = perTurn[tb];
      }
      // 全会话序列（按 host seq 排序）：__seqIdx = 该图在序列中的位置；
      // 定位时用锚点法判断「该往上还是往下扫」，不再按轮内序号乱猜。
      var sorted = entries.slice().sort(function (x, y) { return (x.__seq || 0) - (y.__seq || 0); });
      for (var c = 0; c < sorted.length; c++) { sorted[c].__seqIdx = c; }
    IG_SEQ_LIST = sorted;   // 模块级持有（不能挂在 entry.__ALL 上：会形成循环引用，JSON.stringify 直接抛错，诊断被吞）
      return entries;
    }

    // 轮内顺序匹配：目标图按 __ordInTurn 是该轮第 N 张（0 基）。
    // 跳转到某一轮后，DSH 会把该轮消息滚到视口中央；取「最靠近视口中心且含大图的消息块」当该轮区块，
    // 在块内按 DOM 顺序数到第 N 张大图。命中不到则返回 null（绝不乱跳到别的轮）。
    // 把「已渲染在 DOM 里的大图」与全会话图片序列对齐，返回「页面此刻已渲染的图片在序列中的位置」
    // 集合，用来判断目标图在序列里该往上还是往下找。匹配靠路径/附件 id/文件名（宽松包含）。
    // 实现：把 __ALL__（openSessionGallery 时写进 window）按 __seq 排序，对每张大图用同一套判据找它在序列里的下标。
    function igSeqIndexForEl(el, seqList) {
      try {
        if (!seqList || !seqList.length || !el) return -1;
        var ip = "";
        try { ip = (el.dataset && el.dataset.dshIgPath) || ""; } catch (e) {}
        if (!ip) { try { ip = absFromUrl(el.src) || ""; } catch (e) {}
        }
        ip = (ip || "").toLowerCase().replace(/\\/g, "/");
        var src = (el.src || "").toLowerCase();
        var alt = (el.alt || "").toLowerCase();
        // 1) 路径
        if (ip) {
          for (var i = 0; i < seqList.length; i++) {
            var e = seqList[i];
            if (e.path && e.path.toLowerCase().replace(/\\/g, "/") === ip) return i;
          }
        }
        // 2) 附件 id 出现在 src 里
        for (var j = 0; j < seqList.length; j++) {
          var e2 = seqList[j];
          if (e2.id) {
            var idl = e2.id.toLowerCase(), enc = "";
            try { enc = encodeURIComponent(e2.id).toLowerCase(); } catch (x) {}
            if (src.indexOf(idl) >= 0 || (enc && src.indexOf(enc) >= 0)) return j;
          }
        }
        // 3) 文件名 / alt
        if (alt) {
          for (var k = 0; k < seqList.length; k++) {
            var e3 = seqList[k];
            if (e3.name && (alt === e3.name.toLowerCase() || alt.indexOf(e3.name.toLowerCase()) >= 0)) return k;
          }
        }
      } catch (x) {}
      return -1;
    }

    // 轮内顺序匹配（锚点法）：把 DOM 里此刻已渲染的每张大图按 path/id/name 对应到全会话序列
    // 中的位置；目标图在序列中的位置 T(targetIdx) 与锚点位置比较，给出「目标在视口上方还是
    // 下方」。**不再**把第 O 张大图硬当作目标（旧实现那是乱猜，会命中别轮/别张 → 定位不准）。
    // 返回 { dir: -1|0|1 } 或 null（无法判断方向）。
    function ordMatchInTurn(entry) {
      try {
        var seq = IG_SEQ_LIST;
        if (!seq || !seq.length) return null;
        var T = entry.__seqIdx;
        if (typeof T !== "number" || T < 0) return null;
        var all = [].slice.call(document.querySelectorAll("img.dsh-ig-img"));
        var bigs = [];
        for (var i = 0; i < all.length; i++) {
          var im = all[i];
          if (im.closest && im.closest(".dsh-ig-lightbox,.dsh-ig-backdrop,.dsh-ig-toolbar")) continue;
          var rr; try { rr = im.getBoundingClientRect(); } catch (e) { continue; }
          if (rr.width >= 110) bigs.push({ el: im, rect: rr });
        }
        if (!bigs.length) return null;
        var bestIdx = -1, bestD = 1e9, bestDir = 0;
        var vc = (window.innerHeight || 800) / 2;
        for (var j = 0; j < bigs.length; j++) {
          var k = igSeqIndexForEl(bigs[j].el, seq);
          if (k < 0) continue;
          var d = Math.abs(k - T);
          if (d < bestD) {
            bestD = d; bestIdx = k;
            var cy = (bigs[j].rect.top + bigs[j].rect.height / 2);
            bestDir = (k < T) ? 1 : (k > T ? -1 : 0);
            // 同 index 但目标本身已在 DOM 里，交给 match() 处理
            if (d === 0) bestDir = 0;
          }
        }
        if (bestIdx < 0) return null;
        return { dir: bestDir, anchorIdx: bestIdx };
      } catch (e) { return null; }
    }

    // 解析当前主视图会话 id：取 sessions 快照里 retainedBy.mainView>0 的项（= 用户此刻
    // 正在查看的会话），多个时取 mainView 最大者；取不到返回 ""（由宿主走最近兜底）。
    function igCurrentSessionId() {
      try {
        if (!igSessions || !igSessions.list) return "";
        var byId = igSessions.list.getSnapshot().byId || {};
        var best = "", bestScore = 0;
        for (var id in byId) {
          if (!Object.prototype.hasOwnProperty.call(byId, id)) continue;
          var it = byId[id] || {};
          var mv = (it.retainedBy && it.retainedBy.mainView) || 0;
          if (mv > bestScore) { bestScore = mv; best = it.id || id; }
        }
        return best;
      } catch (e) { return ""; }
    }

    function openSessionGallery() {
      showToast("正在读取本会话全部图片…");
      fetch("/api/image-gallery/session-images?t=" + Date.now() + "&sessionId=" + encodeURIComponent(igCurrentSessionId()), { cache: "no-store" })
        .then(function (r) { return r.json(); })
        .then(function (j) {
          if (!j || !j.ok) { showToast("读取会话图片失败：" + ((j && j.error) || "未知错误")); return; }
          var list = j.images || [];
          if (!list.length) { showToast("这个会话里还没有图片"); return; }
          var entries = toGalleryEntries(list);
          if (!entries.length) { showToast("这个会话里还没有图片"); return; }
          var start = 0;
          var cur = currentImages && currentImages[currentIndex];
          if (cur && cur.__id) {
            for (var k = 0; k < entries.length; k++) { if (entries[k].__id === cur.__id) { start = k; break; } }
          }
          open(entries, start);
          showToast("本会话共 " + entries.length + " 张图片 · 用 ‹ › 翻看（按时间顺序）");
        })
        .catch(function () { showToast("读取会话图片失败"); });
    }

    // ── 缩略图总览（网格视图）──────────────────────────────────────────────
    // 覆盖在灯箱上的网格层：一次铺满本会话全部图片缩略图，点选即在灯箱内放大查看，
    // 再点工具栏 ⌖ 定位到正文对应图。只读 session-images 数据，不碰正文 DOM。
    var gridOverlay = null;
    function ensureGridOverlay() {
      if (gridOverlay && gridOverlay.isConnected) return gridOverlay;
      gridOverlay = document.createElement("div");
      gridOverlay.className = "dsh-ig-grid-overlay";
      // 挂在 body 下而不是灯箱容器里：灯箱容器在 backdrop 的 flex 居中里，若宿主有
      // 祖先带 transform/filter/backdrop-filter（containing block），position:fixed 的
      // 孙元素会被限制在祖先盒内，网格就盖不满视口、上方露出宿主浅色底（白痕）。
      // 挂 body + CSS !important 钉视口，双保险。
      if (document.body) document.body.appendChild(gridOverlay);
      return gridOverlay;
    }
    function hideGridOverlay() {
      if (gridOverlay) { try { gridOverlay.remove(); } catch (e) {} gridOverlay = null; }
    }
    function renderThumbGrid(entries) {
      var ov = ensureGridOverlay();
      ov.innerHTML = "";
      var head = document.createElement("div");
      head.className = "dsh-ig-grid-head";
      var backBtn = document.createElement("button");
      backBtn.className = "dsh-ig-grid-back";
      backBtn.title = "返回上一步（Esc）";
      backBtn.setAttribute("aria-label", "返回上一步");
      backBtn.textContent = "↩ 返回上一步";
      backBtn.addEventListener("click", function (e) { e.stopPropagation(); hideGridOverlay(); });
      var t = document.createElement("span");
      t.className = "dsh-ig-grid-title";
      t.textContent = "本会话全部图片 · 共 " + entries.length + " 张（点选查看大图，⌖ 可定位正文）";
      head.appendChild(t);
      head.appendChild(backBtn);
      ov.appendChild(head);
      var grid = document.createElement("div");
      grid.className = "dsh-ig-grid";
      for (var i = 0; i < entries.length; i++) {
        (function (idx) {
          var cell = document.createElement("button");
          cell.className = "dsh-ig-grid-cell";
          cell.title = (entries[idx].name || entries[idx].alt || ("图 " + (idx + 1))) + "（第 " + (idx + 1) + " 张）";
          var im = document.createElement("img");
          im.loading = "lazy";
          im.src = entries[idx].src;
          im.alt = entries[idx].alt || "";
          cell.appendChild(im);
          var tag = document.createElement("span");
          tag.className = "dsh-ig-grid-tag";
          tag.textContent = String(idx + 1);
          cell.appendChild(tag);
          cell.addEventListener("click", function (e) {
            e.stopPropagation();
            hideGridOverlay();
            // 网格 entries 可能是会话全量（比灯箱当前这套多），点哪张就把它那套设为
            // 当前图集再切到该索引——否则会拿着 local 的旧集按 33 的索引取值会错位。
            if (entries !== currentImages) { currentImages = entries; }
            currentIndex = idx;
            updateDisplay();
          });
          grid.appendChild(cell);
        })(i);
      }
      ov.appendChild(grid);
      try {
        var cur = grid.children[currentIndex];
        if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: "center" });
      } catch (e) {}
    }
    function openThumbnailGrid() {
      // 1) 先用灯箱里已经载入的这一套图（底部会显示 1/N，通常就是本会话全量）直接铺网格，
      //    立即看到全部缩略图——不再因为接口/会话 id 抖动就「读取失败 / 没有图片」而一片空白。
      var local = currentImages || [];
      if (local.length > 1) { try { renderThumbGrid(local); } catch (e) {} }
      // 2) 再尝试从会话文件拉全量（含被虚拟化卸载的更早历史）；成功则用它替换网格；
      //    失败时若本地已有整套就静默保留本地网格，不让用户看到失败提示。
      fetch("/api/image-gallery/session-images?t=" + Date.now() + "&sessionId=" + encodeURIComponent(igCurrentSessionId()), { cache: "no-store" })
        .then(function (r) { return r.json(); })
        .then(function (j) {
          if (!j || !j.ok) { if (local.length <= 1) showToast("读取会话图片失败：" + ((j && j.error) || "未知错误")); return; }
          var entries = toGalleryEntries(j.images || []);
          if (!entries.length) { if (local.length <= 1) showToast("这个会话里还没有图片"); return; }
          // 把灯箱当前图集换成全会话全量：点选后可在全集里 ‹ › 翻看，也能直接 ⌖ 定位。
          var keepId = currentImages && currentImages[currentIndex] && currentImages[currentIndex].__id;
          var start = 0;
          if (keepId) { for (var k = 0; k < entries.length; k++) { if (entries[k].__id === keepId) { start = k; break; } } }
          currentImages = entries;
          currentIndex = start;
          updateDisplay();
          renderThumbGrid(entries);
        })
        .catch(function () { if (local.length <= 1) showToast("读取会话图片失败，请先用 ☷「全会话图片」加载后再点 ⊞"); });
    }

    function open(images, index) {
      ensureLightbox();
      hideGridOverlay();
      // Undo close()'s display:none so the CSS flex/opacity take over again.
      backdrop.style.display = "";
      // close() drops role/aria-modal (see the long note there); put them back
      // on every open, otherwise the a11y semantics vanish from the 2nd open on.
      backdrop.setAttribute("role", "dialog");
      backdrop.setAttribute("aria-modal", "true");
      lastFocused = document.activeElement;
      currentImages = images;
      currentIndex = index;
      updateDisplay();
      backdrop.classList.add("dsh-ig-open");
      document.body.style.overflow = "hidden";
      backdrop.setAttribute("tabindex", "-1");
      backdrop.focus();
      // The toolbar is laid out now that the lightbox is visible, so place the
      // zoom cluster below it.
      if (typeof positionZoombar === "function") {
        requestAnimationFrame(positionZoombar);
      }
    }

    function close() {
      if (!backdrop) return;
      hideGridOverlay();
      backdrop.classList.remove("dsh-ig-open");
      // Drop ourselves from the "currently open dialogs" list. The Host and
      // other plugins decide what to do by COUNTING nodes:
      //     if (document.querySelectorAll('[role="dialog"]').length > 1) return;
      // This backdrop lives on body for the whole session (just display:none),
      // so a permanently-mounted role="dialog" is counted as an open dialog
      // forever. Real incident (2026-10-19, located at runtime): Agents
      // AnyWhere's ✕ handler starts with that exact guard, so its close was
      // silently swallowed; because opening it set `inert` on #root, the app
      // stayed inert and NOTHING was clickable — the user reported "设置点了
      // 没反应". role/aria-modal go back on in open(), so the a11y semantics
      // still track visibility.
      backdrop.removeAttribute("role");
      backdrop.removeAttribute("aria-modal");
      backdrop.removeAttribute("tabindex");
      // Electron/Chromium compositing bug: the backdrop-filter toolbar
      // buttons can survive the fade-out as painted-but-unclickable ghosts
      // (the stale composited layer ignores the parent's opacity/visibility,
      // and pointer-events:none makes the ✕ unclickable — only an app
      // reload cleared it). display:none removes the subtree from the
      // render tree, forcing the compositor to drop the layer outright.
      setTimeout(function () {
        if (backdrop && !backdrop.classList.contains("dsh-ig-open")) {
          backdrop.style.display = "none";
        }
      }, 250);
      zoomScale = 1; panX = 0; panY = 0;
      if (lightboxImg) {
        lightboxImg.classList.remove("dsh-ig-zoomed");
        lightboxImg.style.transform = "";
        lightboxImg.style.cursor = "zoom-in";
        // 置空 src 会让部分浏览器把空 src 当作当前页 URL 重新请求，用 removeAttribute
        lightboxImg.removeAttribute("src");
      }
      document.body.style.overflow = "";
      if (lastFocused && lastFocused.focus) { lastFocused.focus(); lastFocused = null; }
    }

    function navigate(delta) {
      if (currentImages.length <= 1) return;
      currentIndex = (currentIndex + delta + currentImages.length) % currentImages.length;
      updateDisplay();
    }

    // ── URL helpers ─────────────────────────────────────────────────────────
    // Close the lightbox and land on the exact picture in the transcript.
    //
    // The viewer only knows what is mounted (DSH virtualises history), so a
    // far-up picture may already be detached. Scrolling a detached node would
    // jump nowhere, so say so instead of silently doing nothing. When the node
    // IS mounted, unfold its block first: a block the user folded to a "图N"
    // strip would otherwise swallow both the scroll and the highlight.
    // ── 精确定位居中（多帧收敛）────────────────────────────────────────────
    // scrollIntoView({block:"center"}) 只能一次性对齐，但 DSH 会话是虚拟列表：
    // ①关闭灯箱后 body overflow 恢复、折叠块展开会重排；②图片 decode 完成前高度
    // 可能为 0/占位，加载后高度突变会把目标推离视口中心。单次滚动因此常「差一点、
    // 还要再滑两下」。下面反复量测、反复补偿，直到目标稳定落在容器可视区正中。
    // ── 定位诊断（写入 ~/.dsh/image-gallery-diag.log，供离线排查为何没居中）──
    function igImgInfo(im) {
      try { return { p: (im.dataset && im.dataset.dshIgPath) || "", src: String(im.src || "").slice(0, 160), alt: im.alt || "", w: im.width, h: im.height }; } catch (e) { return {}; }
    }
    function igImgSnapshot() {
      try {
        var out = [], ims = document.querySelectorAll("img.dsh-ig-img");
        for (var i = 0; i < ims.length && i < 60; i++) out.push(igImgInfo(ims[i]));
        return out;
      } catch (e) { return []; }
    }
    function igLocateDiag(tag, data) {
      try { fetch("/api/image-gallery/diag", { method: "POST", body: "LOCATE " + tag + " " + JSON.stringify(data || {}), keepalive: true }).catch(function () {}); } catch (e) {}
    }
    function findScrollParent(el) {
      // 在祖先链里找「真正承载会话滚动」的容器：可滚动且滚动范围最大。以前返回
      // 「第一个可滚动祖先」会误选消息里的代码块 / tool 输出等内层滚动元素，把图片滚进
      // 错误容器 → 看着"轮次对了、图却不在中间"。改为取滚动范围最大者（即会话主滚动区）。
      var p = el && el.parentElement, best = null, bestRange = 0;
      while (p && p !== document.body && p !== document.documentElement) {
        var st = null;
        try { st = getComputedStyle(p); } catch (e) {}
        var canScroll = st && /(auto|scroll|overlay)/.test(st.overflowY || "");
        var range = (p.scrollHeight || 0) - (p.clientHeight || 0);
        if (canScroll && range > 4 && p.clientHeight >= 80 && range > bestRange) { bestRange = range; best = p; }
        p = p.parentElement;
      }
      return best; // null = 用文档滚动
    }
    // 单次把 el 垂直居中到其滚动容器可视区，返回残差（>0 表示还需继续向下滚）
    function centerStep(el) {
      if (!el || !el.isConnected) return 0;
      var sp = findScrollParent(el);
      var r = el.getBoundingClientRect();
      var viewTop, viewH;
      if (sp) { var sr = sp.getBoundingClientRect(); viewTop = sr.top; viewH = sp.clientHeight; }
      else { viewTop = 0; viewH = window.innerHeight || document.documentElement.clientHeight || 800; }
      var delta = (r.top + r.height / 2) - (viewTop + viewH / 2);
      if (Math.abs(delta) < 1) return 0;
      if (sp) { sp.scrollTop += delta; } else { window.scrollBy(0, delta); }
      return delta;
    }
    // 多帧收敛居中。done 回调在「明显稳定」或次数用尽后调用一次。
    // 1.11.37：从最多 20 次 setTimeout(50/90ms) + 5 条固定延时(200..2000ms) 收敛为
    // 最多 6 帧 requestAnimationFrame（最坏 ~100ms，最好 2 帧 ~32ms）。每次 step 只做
    // 一次 scrollIntoView + 一次 rect 量测——稳定后不再空转，不再每隔 50ms 把主线程
    // 抓去做一次 rect 强制回流。旧版那 5 条固定延时只会在用户已经滚走之后把视图
    // 再拽回来（「我滚动它自己又跳回去」的根源之一），一并删除。
    var _centerSeq = 0;
    var CENTER_MAX_STEPS = 6;
    function centerElementEase(el, done) {
      var seq = ++_centerSeq;
      var i = 0, doneCalled = false;
      function fire() { if (!doneCalled && done) { doneCalled = true; try { done(); } catch (e) {} } }
      function vpHeight() {
        var p = el && el.parentElement;
        while (p && p !== document.body && p !== document.documentElement) {
          var st = null; try { st = getComputedStyle(p); } catch (e) {}
          if (st && /(auto|scroll|overlay)/.test(st.overflowY || "") && p.clientHeight > 0) return p.clientHeight;
          p = p.parentElement;
        }
        return window.innerHeight || 800;
      }
      function schedule() {
        if (seq !== _centerSeq) return;
        try { if (typeof requestAnimationFrame === "function") requestAnimationFrame(step); else setTimeout(step, 16); }
        catch (e) { setTimeout(step, 16); }
      }
      function step() {
        if (seq !== _centerSeq) return;
        if (!el || !el.isConnected) { fire(); return; }
        try { el.scrollIntoView({ block: "center", inline: "nearest" }); } catch (e) { try { el.scrollIntoView(); } catch (e2) {} }
        try { centerStep(el); } catch (e3) {}
        var r = null; try { r = el.getBoundingClientRect(); } catch (e) {}
        var off = r ? Math.abs((r.top + r.height / 2) - vpHeight() / 2) : 0;
        i++;
        if (off < 8 && i >= 2) { fire(); return; }
        if (i >= CENTER_MAX_STEPS) { fire(); return; }
        schedule();
      }
      try {
        if (el.tagName === "IMG" && !el.complete) {
          el.addEventListener("load", function () { if (seq === _centerSeq) schedule(); }, { once: true });
        }
      } catch (e) {}
      step();
    }

    // 命中的若是附件小缩略图（宽<110px），改为居中它所在的消息块，避免停在"没有大图的文字处"。
    function centerTargetOf(el) {
      try {
        var r = el && el.getBoundingClientRect ? el.getBoundingClientRect() : null;
        if (r && r.width > 0 && r.width < 110) {
          var mc = null; try { mc = messageContainer(el); } catch (e) {}
          if (mc && mc !== el && mc !== document.body) {
            var mh = mc.getBoundingClientRect ? mc.getBoundingClientRect().height : 0;
            if (mh > 0 && mh < (window.innerHeight || 800) * 1.3) return { el: mc, thumb: true };
          }
        }
      } catch (e) {}
      return { el: el, thumb: false };
    }

    function jumpToSource(img) {
      if (!img) return;
      if (!img.isConnected) {
        showToast("这张图在更早的历史里、已从页面卸载，无法定位；请先向上滚动把那段加载出来再点");
        return;
      }
      var mc = null;
      try { mc = messageContainer(img); } catch (e) {}
      close();
      try {
        if (mc && mc !== document.body && typeof setBlockMode === "function") {
          setBlockMode(mc, "open");
        }
      } catch (e) {}
      // 关灯箱后布局会重排（body overflow 恢复、折叠块展开），立刻滚动容易滚偏、
      // 也确实出现过"有时准有时不准"。等两帧再按图片本体居中滚动，命中率明显更高；
      // 闪烁高亮也直接加在图片本身上，看得更清楚。
      var doScroll = function () {
        if (!img.isConnected) return;
        // 先 instant 快速对齐一次（不带平滑动画，便于随后精确量测），再用多帧
        // 收敛把「图片解码后高度突变 / 布局重排」造成的残差补掉，最终图片正落中央。
        try { img.scrollIntoView({ block: "center" }); } catch (e) {
          try { img.scrollIntoView(); } catch (e2) {}
        }
        centerElementEase(img);
        img.classList.add("dsh-ig-flash");
        setTimeout(function () { try { img.classList.remove("dsh-ig-flash"); } catch (e) {} }, 1400);
      };
      try {
        requestAnimationFrame(function () {
          requestAnimationFrame(function () { setTimeout(doScroll, 30); });
        });
      } catch (e) { setTimeout(doScroll, 80); }
      showToast("已定位到这张图");
    }

    // ⌖ 的智能行为。图还在页面上 → 原来的"滚到图并高亮"；
    // 图是全会话画廊里翻出来的老图（不在 DOM、没有落点）→ 先点官方左侧"轮次栏"里
    // 它所属那一轮，让官方把那段历史**自动加载**出来，再在加载出来的内容里找到这张图、
    // 滚到它并高亮——和普通 ⌖ 的落点完全一致，用户不用自己再点一下。
    function jumpOrGuide(img) {
      if (img && img.isConnected) { jumpToSource(img); return; }
      var turn = img && img.__turn;
      if (typeof turn === "number" && turn > 0) { guideToTurnAndLocate(turn, img); return; }
      jumpToSource(img);
    }
    // 在已渲染的图片里找到与这条会话图库条目对应的那张：优先按本地绝对路径精确匹配，
    // 其次按附件 id（出现在 src 里）匹配。找不到返回 null。
    function sessionImgMatch(entry) {
      var want = (entry && entry.path ? entry.path : "").toLowerCase().replace(/\\/g, "/");
      var wantId = (entry && entry.id ? entry.id : "").toLowerCase();
      var wantName = (entry && entry.name ? String(entry.name) : "").toLowerCase();
      var encId = "";
      try { encId = wantId ? encodeURIComponent(wantId).toLowerCase() : ""; } catch (e) {}
      var areaOf = function (im) {
        var r = null; try { r = im.getBoundingClientRect(); } catch (e) {}
        if (r && r.width > 0) return r.width * r.height;
        return (im.naturalWidth || im.width || 0) * (im.naturalHeight || im.height || 0);
      };
      var norm = function (p) { return (p || "").toLowerCase().replace(/\\/g, "/"); };
      var pickBest = function (list) {
        var best = null, bestA = -1;
        for (var i = 0; i < list.length; i++) { var a = areaOf(list[i]); if (a > bestA) { bestA = a; best = list[i]; } }
        return best;
      };
      return function () {
        var imgs = document.querySelectorAll("img.dsh-ig-img");
        var recs = [];
        for (var i = 0; i < imgs.length; i++) {
          var ip = norm((imgs[i].dataset && imgs[i].dataset.dshIgPath) || "");
          if (!ip) { try { ip = norm(absFromUrl(imgs[i].src)); } catch (e) {} }
          recs.push({ el: imgs[i], ip: ip, alt: norm(imgs[i].alt || ""), src: norm(imgs[i].src || "") });
        }
        // 1) 本地路径精确/包含匹配（最可靠；含从 src 现算的 api/file?path=）
        if (want) {
          var pcat = [];
          for (var a1 = 0; a1 < recs.length; a1++) {
            if (recs[a1].ip && (recs[a1].ip === want || recs[a1].ip.indexOf(want) >= 0 || want.indexOf(recs[a1].ip) >= 0)) pcat.push(recs[a1].el);
          }
          if (pcat.length) return pickBest(pcat);
        }
        // 2) 附件 id 出现在 src 里
        if (wantId) {
          var icat = [];
          for (var b1 = 0; b1 < recs.length; b1++) { var s1 = recs[b1].src; if ((encId && s1.indexOf(encId) >= 0) || s1.indexOf(wantId) >= 0) icat.push(recs[b1].el); }
          if (icat.length) return pickBest(icat);
        }
        // 3) 文件名 / alt 包含匹配：同类里取渲染面积最大者，避免命中 62×46 的附件小缩略图
        var nameWant = wantName || (want ? want.split("/").pop() : "");
        if (nameWant) {
          var ncat = [];
          for (var c1 = 0; c1 < recs.length; c1++) {
            var base = recs[c1].ip ? recs[c1].ip.split("/").pop() : recs[c1].alt;
            if ((recs[c1].alt && recs[c1].alt.indexOf(nameWant) >= 0) || (base && (base === nameWant || base.indexOf(nameWant) >= 0))) ncat.push(recs[c1].el);
          }
          if (ncat.length) return pickBest(ncat);
        }
        return null;
      };
    }
    // 滚到目标轮次 → 自动点该轮（触发官方加载/跳转）→ 轮询等待目标图渲染出来 →
    // 滚到图并高亮，与 jumpToSource 的落点一致。
    function guideToTurnAndLocate(turn, entry) {
      close();
      showNavCap("正在跳转会话中图片位置…（第 " + turn + " 轮）");
      var match = sessionImgMatch(entry);
      var finished = false;
      var finish = function (el, msg) {
        if (finished || !el) return; finished = true;
        hideNavCap();
        // 先把这张图所在消息块从「收成缩略图」模式还原成全尺寸，否则定位到的是
        // 一格小缩略图、看着像"落到没有大图的地方"。
        try { var mc0 = messageContainer(el); if (mc0 && mc0 !== document.body && typeof setBlockMode === "function") setBlockMode(mc0, "open"); } catch (e) {}
        var t = centerTargetOf(el), te = t.el;
        try { te.scrollIntoView({ block: "center" }); } catch (e) { try { te.scrollIntoView(); } catch (e3) {} }
        centerElementEase(te);
        te.classList.add("dsh-ig-flash");
        setTimeout(function () { try { te.classList.remove("dsh-ig-flash"); } catch (e) {} }, 1400);
        showToast(t.thumb ? "已定位到该图片所在的消息（附件缩略图）" : msg);
      };
      // ① 先就地直接定位：目标图若此刻已在本会话 DOM 里渲染（当前会话、刚发的大图常见），
      //    就直接滚到它本身，绝不先点左侧「轮次栏」——点轮次栏会让 DSH 跳到该轮起点/首句，
      //    正是「点了想要的图却跳到这次对话首句位置」的根因。
      var tryDirect = function () {
        var el = null; try { el = match(); } catch (e) {}
        if (el) {
          var w = 0; try { w = el.getBoundingClientRect().width; } catch (e) {}
          if (w > 0) { igLocateDiag("direct-hit", { turn: turn, hit: igImgInfo(el) }); finish(el, "已定位到这张图"); return true; }
        }
        return false;
      };
      setTimeout(function () {
        if (tryDirect()) return;
        // ② 目标图不在当前 DOM（更早、已折叠的历史图）才用轮次栏加载，再轮询精确找图。
        var rail = findTurnRail();
        if (!rail) {
          // 1.11.38 后台跳转：不依赖左侧轮次条（窗口太宽时 CSS @container 把轮次条 display:none，
          // 虚拟化后 button[data-index] 根本不渲染 → findTurnRail() 找不到）。直接调 DSH
          // sessions API 的 loadThrough(seq) 把历史加载到该图所在 seq，再在 DOM 里找。
          var bd0 = null;
          try { bd0 = (igSessions && igSessions.binding) ? igSessions.binding(igCurrentSessionId()) : null; } catch (e) {}
          var ss0 = bd0 && bd0.session;
          var seqQ = (entry && typeof entry.__seq === "number") ? entry.__seq : 0;
          if (ss0 && typeof ss0.loadThrough === "function" && seqQ > 0) {
            igLocateDiag("guide-bg-load", { turn: turn, seq: seqQ });
            try { ss0.loadThrough(seqQ); } catch (e) {}
            var bgW = 0, bgRowScrolled = false;
            var bgPoll = setInterval(function () {
              bgW += 100;
              if (finished) { clearInterval(bgPoll); return; }
              var ex0 = null; try { ex0 = match(); } catch (e) {}
              if (ex0) {
                var w0 = 0; try { w0 = ex0.getBoundingClientRect().width; } catch (e) {}
                if (w0 > 0) {
                  clearInterval(bgPoll);
                  igLocateDiag("guide-hit", { turn: turn, waited: bgW, how: "exact", hit: igImgInfo(ex0) });
                  finish(ex0, "已定位到这张图");
                  return;
                }
              }
              var row0 = null; try { row0 = document.querySelector('[data-chat-turn="' + turn + '"]'); } catch (e) {}
              if (row0 && !bgRowScrolled) {
                bgRowScrolled = true;
                try { row0.scrollIntoView({ block: "start" }); } catch (e) {}
              }
              var ot0 = null; try { ot0 = inkTurnImg(entry); } catch (e) {}
              if (ot0 && ot0.el) {
                clearInterval(bgPoll);
                igLocateDiag("guide-hit", { turn: turn, waited: bgW, how: "seq", seq: ot0.seqOf, hit: igImgInfo(ot0.el) });
                finish(ot0.el, "已定位到第 " + turn + " 轮的这张图");
                return;
              }
              if (ot0 && ot0.est != null && ot0.scrollable && bgW % 400 === 0) {
                try { ot0.scrollable.scrollTop = Math.max(0, Math.min(ot0.scrollable.scrollHeight - ot0.scrollable.clientHeight, ot0.est)); } catch (e) {}
              }
              if (bgW >= 8000) {
                clearInterval(bgPoll);
                hideNavCap();
                showToast("已跳到第 " + turn + " 轮，但没能精确定位这张图");
              }
            }, 100);
          } else {
            hideNavCap(); showToast("没找到左侧轮次栏；请手动滚到第 " + turn + " 轮");
          }
          return;
        }
        var nav = rail.nav, scroller = rail.scroller;
        var idx = Math.max(0, turn - 1);
        try { scroller.scrollTop = Math.min(Math.max(0, scroller.scrollHeight - scroller.clientHeight), idx * 10); } catch (e) {}
        var tries = 0;
        var findTimer = setInterval(function () {
          tries++;
          var bs = nav.querySelectorAll("button[data-index]");
          var target = null, byIdx = null;
          for (var i = 0; i < bs.length; i++) {
            var el = bs[i];
            var al = el.getAttribute("aria-label") || "";
            var nums = al.match(/\d+/g) || [];
            if (nums.indexOf(String(turn)) >= 0) { target = el; break; }
            if (el.getAttribute("data-index") === String(idx)) byIdx = el;
          }
          if (!target) target = byIdx;
          if (!target) {
            // 轮次栏可能只渲染了目标附近一段；朝目标索引方向再滚一屏，让该轮按钮渲染出来。
            try {
              var maxS = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
              var guess = Math.min(maxS, idx * 10);
              var step = Math.max(160, scroller.clientHeight * 0.8);
              if (Math.abs(scroller.scrollTop - guess) > 2) scroller.scrollTop = scroller.scrollTop + (guess > scroller.scrollTop ? step : -step);
              else if (scroller.scrollTop < maxS - 2) scroller.scrollTop = Math.min(maxS, scroller.scrollTop + step);
            } catch (e) {}
          }
          if (!target && tries <= 120) return;   // 深历史（如 100 轮前）：最多约 7 秒等该轮按钮渲染
          clearInterval(findTimer);
          if (!target) { hideNavCap(); showToast("没找到第 " + turn + " 轮的标记，请用左侧轮次栏手动定位"); return; }
          try { target.click(); } catch (e) { try { target.dispatchEvent(new MouseEvent("click", { bubbles: true })); } catch (e2) {} }
          showNavCap("已跳到第 " + turn + " 轮，正在等这张图渲染出来…");
          // ③ 轮内顺序驱动定位（用户 2026-12-15 指定）：
          //   ① 轮次图标已点 → 等官方把该轮加载/滚进来；
          //   ② 按「该轮第几张」(__ordInTurn) 取 DOM 里的那一张大图（不是逐屏猜方向、也不是按面积乱挑）；
          //   ③ 取到就 finish() → centerElementEase 量测收敛居中；随后「量测」目标是否真在视口中央：
          //      不在就「直接」把滚动容器 scrollTop 加差值（一步到位），绝不逐屏挪。
          var waited = 0, sawAny = 0, loggedLoaded = false;
          var directTries = 0, lastDirectAt = 0;
          igLocateDiag("guide-start", { turn: turn, entry: entry, imgs: igImgSnapshot() });
          var poll = setInterval(function () {
            waited += 100;
            if (finished) { clearInterval(poll); return; }
            // (a) 精确匹配优先（路径 / 附件 id / 文件名）。
            var exact = match();
            if (exact) {
              var w2 = 0; try { w2 = exact.getBoundingClientRect().width; } catch (e) {}
              if (w2 > 0) {
                clearInterval(poll);
                igLocateDiag("guide-hit", { turn: turn, waited: waited, how: "exact", hit: igImgInfo(exact) });
                finish(exact, "已定位到这张图");
                return;
              }
            }
            var _imgsSeen = document.querySelectorAll("img.dsh-ig-img");
            if (_imgsSeen.length) sawAny++;
            if (!loggedLoaded && _imgsSeen.length) { loggedLoaded = true; igLocateDiag("guide-loaded", { turn: turn, waited: waited, imgs: igImgSnapshot() }); }
            // (b) 1.11.36：全序 seq 定位（__seqIdx），不再按轮内序猜图。
            var ot = inkTurnImg(entry);
            if (ot && ot.el) {
              clearInterval(poll);
              igLocateDiag("guide-hit", { turn: turn, waited: waited, how: "seq", seq: ot.seqOf, hit: igImgInfo(ot.el) });
              finish(ot.el, "已定位到第 " + turn + " 轮的这张图");
              return;
            }
            // (b2) 轮内图还没全渲染：每 400ms 用「该轮第 N 张的 y 位置」把主滚动区直接摆到目标处（一步，不是逐屏）。
            if (ot && ot.est != null && ot.scrollable && waited - lastDirectAt >= 400) {
              lastDirectAt = waited;
              var beforeT = 0; try { beforeT = ot.scrollable.scrollTop; } catch (e) {}
              try { ot.scrollable.scrollTop = Math.max(0, Math.min(ot.scrollable.scrollHeight - ot.scrollable.clientHeight, ot.est)); } catch (e) {}
              var afterT = 0; try { afterT = ot.scrollable.scrollTop; } catch (e) {}
              if (Math.abs(afterT - beforeT) > 1) directTries++;
            }
            // (c) 直到超时都不行：量测目标中心与视口中心的残差，报出准确原因（不再静默停在「轮次起点」）。
            if (waited >= 8000) {
              clearInterval(poll);
              var msg = "已跳到第 " + turn + " 轮";
              if (ot && ot.est != null) msg += "（该轮第 " + ((entry && typeof entry.__ordInTurn === "number" ? entry.__ordInTurn + 1 : "?")) + " 张已在滚动位置 " + Math.round(ot.est) + "）";
              if (ot && ot.el) {
                var r = ot.el.getBoundingClientRect();
                var resid = Math.round((r.top + r.height / 2) - (window.innerHeight || 800) / 2);
                msg += resid === 0 ? "，已居中" : "（余 " + resid + "px 未居中）";
              }
              hideNavCap();
              showToast(msg + "；请在正文里核对这一张（也可用 ⊞ 全部图片在灯箱里点选）");
            }
          }, 100);
        }, 60);
      }, 80);

    }
    // 轮内顺序定位（替代「逐屏扫」）：给定全会话图库条目 entry（有 __turn、__ordInTurn 等）：
    //   ① 该轮在 DOM 里渲染出若干张 >=110px 的大图 → 按 DOM 文档序取第 __ordInTurn 张（0 基）→ 命中；
    //   ② 该轮某张已渲染且「有 __seqIdx」→ 用相邻锚点线性内插估算目标图的 y（只估「滚到哪」，不乱选图）；
    //   ③ 该轮一张都还没渲染 → 若上一轮最后一张已渲染，用「上一轮末图 y + 估计图高」给初值；否则给 null。
    // 返回 { el }（命中）、{ est, scrollable }（估算，先直接滚到该位置等渲染）、或 null。
    // 排序容错：__ordInTurn 是「该轮 entry 按 time/seq 排序后」的序号；DOM 大图也按 __seqIdx 升序重排。
    // 1.11.36：同一张图在 DSH 会话页里会出现多份副本（消息列表 + 轮次快照 + 缩略条），
    // 按 DOM 序数「第 N 张大图」必然错位。这里按「全会话 seq 全序」来认图、去重：
    // 同一个 seq 只留一份（优先带 alt=正文原名 的那份，其次面积大的那份）。
    function dedupeSeqImgs(arr) {
      var best = {};
      for (var i = 0; i < arr.length; i++) {
        var it = arr[i];
        var cur = best[it.seq];
        if (!cur) { best[it.seq] = it; continue; }
        if (!!it.alt && !cur.alt) { best[it.seq] = it; continue; }
        if (!!it.alt !== !!cur.alt) continue;
        if (it.area > cur.area) { best[it.seq] = it; continue; }
      }
      var out = [];
      for (var k in best) if (best.hasOwnProperty(k)) out.push(best[k]);
      out.sort(function (a, b) { return a.seq - b.seq; });
      return out;
    }
    function inkTurnImgs(turn) {
      var out = [];
      try {
        var list = document.querySelectorAll("img.dsh-ig-img");
        var wantTurn = turn;
        var big = [];
        for (var i = 0; i < list.length; i++) {
          var im = list[i];
          if (im.closest && im.closest(".dsh-ig-lightbox,.dsh-ig-backdrop,.dsh-ig-toolbar")) continue;
          if (im.dataset && im.dataset.dshIgOwn === "1") continue;
          var r = null; try { r = im.getBoundingClientRect(); } catch (e) { continue; }
          if (!r || r.width < 110) continue;
          var seq = igSeqIndexForEl(im, IG_SEQ_LIST);
          var e = seq >= 0 ? IG_SEQ_LIST[seq] : null;
          if (e) {
            if ((e.__turn || 0) !== wantTurn) continue;
            big.push({ el: im, seq: seq, alt: (im.alt || ""), area: r.width * (r.height || 0) });
          }
          // 认不出身份的图：不猜（跳过），避免别轮小图标 / 缩略条混入。
        }
        out = dedupeSeqImgs(big);
      } catch (x) {}
      return out;
    }
    function inkTurnImg(entry) {
      // 返回：{ el, seqOf } 命中；或 { el:null, est, scrollable, seqOf } 估算位置；或 null。
      try {
        var turn = entry && typeof entry.__turn === "number" ? entry.__turn : 0;
        if (!turn) return null;
        var T = entry.__seqIdx;
        var imgs = inkTurnImgs(turn);
        if (imgs.length) {
          // ① 1.11.36：按「全会话 seq 全序」认图，绝不再用轮内序 ord 取 DOM 第 N 张（那会错位到别的图）。
          if (typeof T === "number" && T >= 0) {
            var hit = null;
            for (var a0 = 0; a0 < imgs.length; a0++) { if (imgs[a0].seq === T) { hit = imgs[a0]; break; } }
            if (hit) return { el: hit.el, seqOf: hit.seq };
          }
          // 该轮有图但目标 seq 不在其中：不猜，返回 null 让轮询继续等（或在别处估）。
          return null;
        }
        // ② 该轮一张都没渲染：用「已渲染锚点 + 目标 seq」线性外推一个滚动位置，直接一步滚过去等它渲染。
        //    估算只决定「滚到哪」，不决定「选哪张图」。
        var seq = IG_SEQ_LIST || [];
        if (!seq.length) return null;
        if (typeof T !== "number" || T < 0) return null;
        var anchors = [], list2 = document.querySelectorAll("img.dsh-ig-img");
        for (var j = 0; j < list2.length; j++) {
          var im2 = list2[j];
          if (im2.closest && im2.closest(".dsh-ig-lightbox,.dsh-ig-backdrop,.dsh-ig-toolbar")) continue;
          if (im2.dataset && im2.dataset.dshIgOwn === "1") continue;
          var rr = null; try { rr = im2.getBoundingClientRect(); } catch (e) { continue; }
          if (!rr || rr.width < 110) continue;
          var k = igSeqIndexForEl(im2, seq);
          if (k < 0) continue;
          anchors.push({ k: k, y: rr.top + (rr.height || 0) / 2 });
        }
        if (!anchors.length) return null;
        // 锚点按 k 排序，找 T 的相邻两侧；间距取实测（neighbor 相邻图中心距），取不到给 320
        anchors.sort(function (a, b) { return a.k - b.k; });
        var lo = null, hi = null;
        for (var a = 0; a < anchors.length; a++) { if (anchors[a].k <= T && (!lo || anchors[a].k > lo.k)) lo = anchors[a]; if (anchors[a].k >= T && (!hi || anchors[a].k < hi.k)) hi = anchors[a]; }
        var step = 320;
        if (anchors.length >= 2) { var dk = anchors[anchors.length - 1].k - anchors[0].k; if (dk > 0) { var ds = (anchors[anchors.length - 1].y - anchors[0].y) / dk; if (isFinite(ds) && ds > 60 && ds < 1200) step = ds; } }
        var est;
        if (lo && hi && hi.k > lo.k) est = lo.y + (T - lo.k) * (hi.y - lo.y) / (hi.k - lo.k);
        else if (lo) est = lo.y + (T - lo.k) * step;
        else est = hi.y - (hi.k - T) * step;
        var sc = null; try { sc = findScrollParent(list2[0]); } catch (e) {}
        if (!sc) { try { sc = findScrollParent(document.querySelector("img.dsh-ig-img")); } catch (e) {} }
        if (est != null && sc) return { el: null, est: est + sc.scrollTop, scrollable: sc, seqOf: T };
        return null;
      } catch (e) { return null; }
    }
    function findTurnRail() {
      var navs = document.querySelectorAll("nav");
      var best = null, bestN = 0;
      for (var i = 0; i < navs.length; i++) {
        var nav = navs[i];
        var bs = nav.querySelectorAll("button[data-index]");
        if (!bs.length) continue;
        var empty = 0;
        for (var j = 0; j < bs.length; j++) { if (!((bs[j].textContent || "").trim())) empty++; }
        if (empty > bestN) { bestN = empty; best = nav; }
      }
      if (!best) { var any = document.querySelector("button[data-index]"); best = any ? any.closest("nav") : null; }
      if (!best) return null;
      // scroller = 已有 mark 的最近可滚动祖先；取不到就用 nav 的第一个子元素
      var mark = best.querySelector("button[data-index]");
      var scroller = null, el = mark;
      while (el && el !== best.parentNode) {
        if (el.scrollHeight > el.clientHeight + 4) { scroller = el; break; }
        el = el.parentElement;
      }
      if (!scroller) scroller = best.firstElementChild || best;
      return { nav: best, scroller: scroller };
    }
    function guideToTurn(turn) {
      close();
      setTimeout(function () {
        var rail = findTurnRail();
        if (!rail) { showToast("没找到左侧轮次栏；请点左侧轮次导航到第 " + turn + " 轮"); return; }
        var nav = rail.nav, scroller = rail.scroller;
        var idx = Math.max(0, turn - 1);
        // TURN_SPACING_PX=10、RAIL_INSET=6：先粗滚到大致位置触发虚拟渲染，再精确 scrollIntoView
        try { scroller.scrollTop = idx * 10; } catch (e) {}
        var tries = 0;
        var timer = setInterval(function () {
          tries++;
          var bs = nav.querySelectorAll("button[data-index]");
          var target = null, byIdx = null;
          for (var i = 0; i < bs.length; i++) {
            var el = bs[i];
            var al = el.getAttribute("aria-label") || "";
            var nums = al.match(/\d+/g) || [];
            if (nums.indexOf(String(turn)) >= 0) { target = el; break; }
            if (el.getAttribute("data-index") === String(idx)) byIdx = el;
          }
          if (!target) target = byIdx;
          if (target || tries > 24) {
            clearInterval(timer);
            if (!target) { showToast("没定位到第 " + turn + " 轮的标记，请用左侧轮次栏向上找"); return; }
            try { target.scrollIntoView({ block: "center" }); } catch (e) {}
            try { target.style.outline = "2px solid #2f7bff"; target.style.outlineOffset = "2px"; target.style.borderRadius = "3px"; } catch (e) {}
            try {
              if (target.animate) target.animate([
                { boxShadow: "0 0 0 0 rgba(47,123,255,0.85)" },
                { boxShadow: "0 0 0 10px rgba(47,123,255,0)" }
              ], { duration: 700, iterations: 4 });
            } catch (e) {}
            setTimeout(function () { try { target.style.outline = ""; target.style.outlineOffset = ""; } catch (e) {} }, 3200);
            showToast("已定位到第 " + turn + " 轮的标记（左侧已高亮），点它即可加载并跳转");
          }
        }, 60);
      }, 80);
    }

    function stripResizeParam(src) {
      if (!src || src.indexOf("?") < 0) return src || "";
      return src.replace(/([?&])w=\d+(&|$)/, function (m, pre, post) {
        return post === "&" ? pre === "?" ? "?" : "&" : pre === "?" ? "" : "";
      });
    }
    function currentOriginal() {
      var img = currentImages[currentIndex];
      if (!img) return null;
      return stripResizeParam(img.src) || img.src;
    }

    // The absolute path behind the currently shown picture, or null when the
    // image is not a local file served by our own route (remote URL, data URI).
    //
    // Prefers the path recorded at enhance time (survives URL re-signing), then
    // falls back to parsing `?abs=` from the URL.
    function localAbsPath() {
      var img = currentImages[currentIndex];
      if (img && img.dataset && img.dataset.dshIgPath) return img.dataset.dshIgPath;
      return absFromUrl(currentOriginal());
    }

    // Extract an absolute local path from a URL's `abs` query parameter, or null.
    function absFromUrl(src) {
      if (!src) return null;
      var s = String(src);
      // file:///C:/... → C:\...
      if (/^file:\/\//i.test(s)) {
        try {
          var fp = decodeURIComponent(s.replace(/^file:\/\//i, ""));
          if (/^\/[a-zA-Z]:[\\/]/.test(fp)) fp = fp.slice(1);
          if (/^[a-zA-Z]:[\\/]/.test(fp) || fp.charAt(0) === "/") return fp.replace(/\//g, "\\");
        } catch (e) {}
      }
      var q = s.indexOf("?");
      if (q < 0) return null;
      var sp = null;
      try { sp = new URLSearchParams(s.slice(q + 1)); } catch (e) { return null; }
      // 本地图片有两种 URL 形态：/images/?abs=...（正文/上传的本地图）与
      // /api/file?path=...（display_image 等工具产出的图）。两种都要抽出来，否则
      // 工具图没有 dshIgPath → 精确匹配落空 → 点 ⌖ 不跳转 / 跳到错图。
      var abs = sp.get("abs") || sp.get("path") || sp.get("file") || "";
      if (!abs) return null;
      if (!/^[a-zA-Z]:[\\/]/.test(abs) && abs.charAt(0) !== "/") return null;
      return abs;
    }

    // Transient confirmation on a toolbar button: swap the glyph, restore it.
    function flashButton(btn, glyph, label) {
      if (!btn) return;
      var iconEl = btn.querySelector ? btn.querySelector(".dsh-ig-btn-icon") : null;
      var prevIcon = iconEl ? iconEl.textContent : null;
      var prevTitle = btn.title;
      if (iconEl) iconEl.textContent = glyph;
      if (label) btn.title = label;
      setTimeout(function () {
        if (iconEl && prevIcon !== null) iconEl.textContent = prevIcon;
        if (label) btn.title = prevTitle;
      }, 1400);
    }

    // Visible, impossible-to-miss feedback. Title changes are invisible unless
    // the user happens to be hovering the exact button, which was the reported
    // "copy did nothing" confusion. A centered toast appears on every outcome.
    var toastTimer = null;
    var IG_VERSION = "1.11.42";
    var IG_PKG = "dsh-chat-image-lightbox";

      /* 检查更新：对比 npm 上的最新版本。四态 = 检查中 / 有新版本（红色上箭头）/ 已是最新（✓）/ 检查失败。 */
      function checkUpdate(btn) {
        var html = btn.textContent;
        btn.textContent = "\u2026";
        btn.disabled = true;
        btn.removeAttribute("data-new");
        fetch("https://registry.npmjs.org/" + IG_PKG + "/latest", { cache: "no-store" })
          .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
          .then(function (j) {
            var latest = String((j && j.version) || "");
            if (!latest) throw new Error("no version");
            if (latest === IG_VERSION) {
              btn.textContent = "\u2713";
              showToast("已是最新版本 " + IG_VERSION);
              setTimeout(function () { btn.textContent = html; }, 1600);
            } else {
              btn.textContent = "\u2191";
              btn.setAttribute("data-new", "1");
              showToast("发现新版本 " + latest + "（当前 " + IG_VERSION + "）· 装完需彻底退出 DSH 再启动");
            }
          })
          .catch(function () {
            btn.textContent = html;
            showToast("检查更新失败：网络或代理不可达（npm registry）");
          })
          .then(function () { btn.disabled = false; });
      }
function showToast(text) {
      var t = document.querySelector(".dsh-ig-toast");
      if (!t) {
        t = document.createElement("div");
        t.className = "dsh-ig-toast";
        document.body.appendChild(t);
      }
      t.textContent = text;
      // Force reflow so the transition restarts even when text is unchanged.
      void t.offsetWidth;
      t.classList.add("dsh-ig-show");
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(function () { t.classList.remove("dsh-ig-show"); }, 3200);
    }

    // 跳转中的「胶囊」提示（1.11.37）：与 showToast 分离，一直显示到 finish / 超时才收起。
    function showNavCap(text) {
      var c = document.querySelector(".dsh-ig-navcap");
      if (!c) {
        c = document.createElement("div");
        c.className = "dsh-ig-navcap";
        c.setAttribute("role", "status");
        c.setAttribute("aria-live", "polite");
        document.body.appendChild(c);
      }
      c.textContent = text;
      void c.offsetWidth;
      c.classList.add("dsh-ig-show");
    }
    function hideNavCap() {
      var c = document.querySelector(".dsh-ig-navcap");
      if (c) c.classList.remove("dsh-ig-show");
    }

    function copyImagePath(btn) {
      var abs = localAbsPath();
      if (!abs) {
        flashButton(btn, "—", "这张图不是本地文件，没有可复制的路径");
        showToast("这张图不是本地文件，没有可复制的路径");
        return;
      }
      // Multiple copy strategies; keep trying until one sticks.
      function fallbackCopy() {
        try {
          var ta = document.createElement("textarea");
          ta.value = abs;
          ta.setAttribute("readonly", "");
          ta.style.position = "fixed";
          ta.style.top = "0";
          ta.style.left = "0";
          ta.style.opacity = "0";
          document.body.appendChild(ta);
          ta.focus();
          ta.select();
          var ok = document.execCommand && document.execCommand("copy");
          document.body.removeChild(ta);
          if (ok) { success(); return true; }
        } catch (e) {}
        return false;
      }
      function success() {
        flashButton(btn, "✓", "已复制：" + abs);
        showToast("已复制路径：\n" + abs);
      }
      function fail() {
        flashButton(btn, "✗", "复制失败，路径：" + abs);
        showToast("复制失败，请手动复制路径：\n" + abs);
      }
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(abs).then(success, function () {
            if (!fallbackCopy()) fail();
          });
        } else if (!fallbackCopy()) {
          fail();
        }
      } catch (e) {
        if (!fallbackCopy()) fail();
      }
    }

    function revealImageFile(btn) {
      var abs = localAbsPath();
      if (!abs) {
        flashButton(btn, "—", "这张图不是本地文件，无法在文件夹中定位");
        showToast("这张图不是本地文件，无法在文件夹中定位");
        return;
      }
      // The host half does the actual explorer.exe call — the browser cannot.
      fetch(GALLERY_REVEAL_URL + "?abs=" + encodeURIComponent(abs))
        .then(function (r) { return r.json().catch(function () { return {}; }); })
        .then(function (data) {
          if (data && data.ok) {
            flashButton(btn, "✓", "已在文件夹中打开：" + abs);
            showToast("已在文件夹中定位该文件");
          } else {
            flashButton(btn, "✗", "打开失败：" + ((data && data.error) || "未知原因"));
            showToast("在文件夹中打开失败：" + ((data && data.error) || "宿主未响应"));
          }
        })
        .catch(function () {
          flashButton(btn, "✗", "打开失败（宿主未响应）");
          showToast("在文件夹中打开失败：宿主服务未响应（插件是否已重载？）");
        });
    }

    function prefetchNeighbors() {
      if (currentImages.length <= 1) return;
      var prev = currentImages[(currentIndex - 1 + currentImages.length) % currentImages.length];
      var next = currentImages[(currentIndex + 1) % currentImages.length];
      [prev, next].forEach(function (n) {
        if (n && n.src) { var im = new Image(); im.src = n.src; }
      });
    }

    function applyZoom() {
      if (zoomScale <= 1) {
        zoomScale = 1; panX = 0; panY = 0;
        if (lightboxImg) { lightboxImg.classList.remove("dsh-ig-zoomed"); lightboxImg.style.transform = ""; }
      } else if (lightboxImg) {
        lightboxImg.classList.add("dsh-ig-zoomed");
        lightboxImg.style.transform = "scale(" + zoomScale + ") translate(" + panX + "px," + panY + "px)";
      }
    }

    function setZoom(scale) {
      zoomScale = Math.max(1, Math.min(4, scale));
      applyZoom();
      updateZoomLabel();
    }

    function updateZoomLabel() {
      if (zoomLevelEl) zoomLevelEl.textContent = Math.round(zoomScale * 100) + "%";
    }

    // One step of the pan pad. Positive dx moves the image right (the view
    // travels left), matching the sign the drag handler already uses.
    var PAN_STEP = 48;

    function panBy(dx, dy) {
      // Moving the view only means something while zoomed in: at 100% the image
      // already fits, and applyZoom() would zero the offset again anyway.
      if (zoomScale <= 1) return;
      panX += dx;
      panY += dy;
      applyZoom();
    }

    function updateDisplay() {
      if (!lightboxImg || !currentImages[currentIndex]) return;
      var img = currentImages[currentIndex];
      // 直接加载原图（本插件不再改写聊天里的 src，去掉可能的 ?w= 参数即可）
      lightboxImg.src = stripResizeParam(img.src) || img.src;
      zoomScale = 1; panX = 0; panY = 0; applyZoom();
      lightboxImg.alt = img.alt || "";
      prefetchNeighbors();
      var cap = sanitizeName(img.src, img.alt, "") || "image";
      if (captionEl) {
        captionEl.textContent = cap;
        captionEl.classList.toggle("dsh-ig-hidden", !cap);
      }

      var hasMultiple = currentImages.length > 1;
      if (prevBtn) prevBtn.classList.toggle("dsh-ig-hidden", !hasMultiple);
      if (nextBtn) nextBtn.classList.toggle("dsh-ig-hidden", !hasMultiple);
      if (counterEl) counterEl.classList.toggle("dsh-ig-hidden", !hasMultiple);
      if (hasMultiple && counterEl) {
        counterEl.textContent = (currentIndex + 1) + " / " + currentImages.length;
      }
      // Arrows appearing/disappearing changes the toolbar height → reposition
      // the zoom cluster so it never overlaps the toolbar.
      positionZoombar();
    }

    // Sanitize the download name: strip any ?w=/?raw= params and keep the
    // file's true extension (a TIFF served as WebP still downloads as .tiff).
    function sanitizeName(src, alt, mime) {
      var base = (alt || "").trim() || (src || "").split("/").pop() || "image";
      base = base.replace(/[?#].*$/, "").replace(/[\\/:*?"<>|]/g, "_").trim();
      if (!base) base = "image";
      var ext = (base.split(".").pop() || "").toLowerCase();
      var want = (mime || "").split("/")[1] || "";
      var map = { jpeg: "jpg", png: "png", gif: "gif", webp: "webp", bmp: "bmp", svg: "svg", "x-icon": "ico", tiff: "tif" };
      var mapped = map[want] || "";
      if (!ext && mapped) base = base + "." + mapped;
      return base;
    }

    function downloadCurrent() {
      var img = currentImages[currentIndex];
      if (!img) return;
      // Always download the untouched original: for local /images/ files add
      // raw=1 so server-side format conversion (TIFF/HEIC -> WebP) is
      // bypassed and the saved file keeps its original format/quality.
      var originalUrl = currentOriginal() || img.src;
      if (originalUrl.indexOf("/images/") >= 0) {
        originalUrl += (originalUrl.indexOf("?") >= 0 ? "&raw=1" : "?raw=1");
      }
      var fallbackName = sanitizeName(originalUrl, img.alt, "");
      fetch(originalUrl).then(function (r) {
        if (!r.ok) throw new Error("http " + r.status);
        return r.blob();
      }).then(function (blob) {
        var url = URL.createObjectURL(blob);
        var name = sanitizeName(originalUrl, img.alt, blob.type) || fallbackName;
        var a = document.createElement("a");
        a.style.display = "none";
        a.href = url;
        a.download = name;
        document.body.appendChild(a);
        a.click();
        setTimeout(function () {
          document.body.removeChild(a);
          URL.revokeObjectURL(url);
        }, 100);
      }).catch(function () {
        window.open(originalUrl, "_blank");
      });
    }

    // ── Chat image enhancement (class-only, ZCode-style) ────────────────────

    // Why an image was rejected, kept for the self-report tooltip. "跳过 2" with
    // no reason is not actionable; "跳过 2（小图 16x16）" tells you instantly
    // that only UI chrome was on the page.
    var lastSkipReason = "";

    // Is this image inside the message list rather than the app chrome?
    //
    // The account avatar in the lower-left and the sidebar glyphs are ordinary
    // <img> elements, so a size test cannot tell them from a chat photo. Walking
    // up to find an ancestor that looks like the conversation column can, and the
    // test is deliberately generous: any ancestor whose class mentions
    // message/chat/conversation/flowItem/… or whose role is log/list/article/main
    // counts as the conversation. An image with no such ancestor is chrome.
    function isInConversation(img) {
      try {
        // Known chrome landmarks win over any heuristic below.
        if (img.closest && img.closest("[class*='avatar'], [class*='Avatar'], [class*='userRow'], [class*='UserRow'], [class*='sidebar'], [class*='Sidebar'], [class*='toolbar'], [class*='Toolbar'], [class*='navRail'], [class*='NavRail']")) {
          return false;
        }
        var el = img.parentElement;
        var hops = 0;
        while (el && el !== document.body && hops++ < 14) {
          var cn = (typeof el.className === "string") ? el.className : "";
          if (/(message|chat|conversation|bubble|turn|markdown|prose|flowItem|callRow|thread|transcript)/i.test(cn)) {
            return true;
          }
          var role = el.getAttribute ? (el.getAttribute("role") || "") : "";
          if (role === "log" || role === "list" || role === "article" || role === "main") return true;
          if (el.tagName === "ARTICLE" || el.tagName === "MAIN") return true;
          el = el.parentElement;
        }
        return false;
      } catch (e) { return false; }
    }

    function isChatImage(img) {
      lastSkipReason = "";
      if (!img || !img.src) { lastSkipReason = "无src"; return false; }
      if (img.src.indexOf("data:image/svg") === 0) { lastSkipReason = "svg"; return false; }
      if (img.closest && img.closest(".dsh-ig-backdrop")) { lastSkipReason = "灯箱内"; return false; }
      // Skip only images THIS module instance already handled — and that still
      // carry the class. React re-renders can overwrite className while leaving
      // the element (and our dataset stamp) in place; keying the skip on the
      // stamp alone would then strand that image forever, its clicks and mode
      // switches dead. Requiring the class too makes the stamp re-adoptable.
      if (img.dataset.dshIgOwner === OWNER && img.classList.contains("dsh-ig-img")) {
        lastSkipReason = "已处理";
        return false;
      }
      // 用户上传的图片（含历史里他发给我们的图）也要能点开灯箱：它们挂在
      // [data-message-attachments] 容器下，跳过下面的「按钮内小图」等过滤。
      if (img.closest && img.closest("[data-message-attachments]")) { lastSkipReason = ""; return true; }
      // v1.7.2 BUG FIX: only touch images that live in the CONVERSATION.
      //
      // DSH's shell also contains pictures: the signed-in user's avatar in the
      // lower-left corner is an <img>, and so are various sidebar glyphs. Those
      // were being adopted as chat images, so switching thumbnails on resized
      // and re-positioned the avatar. Anything outside the message list is left
      // completely alone.
      if (!isInConversation(img)) {
        lastSkipReason = "非对话区";
        return false;
      }
      // Filter true UI chrome only. 64px was too aggressive: it also rejected
      // small但 legitimate images, so the threshold is now 32px and the reason
      // is recorded either way.
      if (img.naturalWidth > 0 && (img.naturalWidth < 32 || img.naturalHeight < 32)) {
        lastSkipReason = "小图(" + img.naturalWidth + "x" + img.naturalHeight + ")";
        return false;
      }
      // v1.7.2 BUG FIX: this used to reject EVERY image inside a <button>, a rule
      // meant to filter toolbar glyphs. DSH renders chat images inside clickable
      // <button> wrappers, so the rule silently excluded every markdown image in
      // the conversation; only display_image rows (never wrapped in a button)
      // reached the switches. That is exactly why the thumbnail grid and the
      // hide toggle appeared to work for tool images only.
      //
      // Genuine chrome is caught by SIZE instead: a toolbar glyph is tiny (see
      // the check above) and an icon inside a button is small too, while a chat
      // photo is not.
      if (img.closest && img.closest("button")) {
        var bw = img.naturalWidth || img.width || 0;
        var bh = img.naturalHeight || img.height || 0;
        if (bw > 0 && bh > 0 && bw < 64 && bh < 64) {
          lastSkipReason = "按钮内小图(" + bw + "x" + bh + ")";
          return false;
        }
      }
      return true;
    }

    // Find the nearest "message block" container (read-only heuristic — only
    // used to decide the lightbox navigation group and the nine-grid layout;
    // the DOM is never touched). If the first candidate wraps exactly one
    // image and little else, walk one level up: DSH's markdown renderer often
    // wraps each image in its own <p>, and grouping needs the shared parent.
    function messageContainer(img) {
      var el = img.parentElement;
      var depth = 0;
      while (el && el !== document.body && depth < 12) {
        // FIX: never treat our OWN lightbox chrome as the message container.
        // groupFor() asks for the container to build the prev/next group; if the
        // walk stops on the backdrop (generated class _backdrop_xxx, which the
        // generic pattern below can match) the group collapses to the single
        // lightbox <img>, hasMultiple stays false, and the arrows plus the
        // counter stay hidden forever.
        var ecn = el.className;
        if (typeof ecn === "string" &&
            /(^|\s)(_backdrop_|dsh-ig-backdrop|dsh-ig-lightbox|dsh-ig-toolbar|dsh-ig-toolbar-nav|dsh-ig-nav)/.test(ecn)) {
          el = el.parentElement;
          depth++;
          continue;
        }
        var cn = el.className || "";
        var tag = el.tagName;
        var pat = /(message|chat|item|bubble|turn|msg|conversation|list-item|row|assistant|user|tool)/i;
        if (typeof cn === "string" && cn.split(" ").some(function (c) { return pat.test(c); })) {
          return el;
        }
        if (tag === "ARTICLE" || tag === "SECTION" || tag === "UL" || tag === "LI") {
          return el;
        }
        if (depth >= 8) return el;
        el = el.parentElement;
        depth++;
      }
      var p = img.parentElement;
      if (p && p !== document.body && p !== document.documentElement &&
          p.children.length === 1 && !hasOwnText(p)) {
        var pp = p.parentElement;
        if (pp && pp !== document.body && pp !== document.documentElement) return pp;
      }
      return p || document.body;
    }

    // Which images the lightbox navigates between.
    //
    // v1.7.2: navigate across the WHOLE conversation, not just one message.
    // The old rule scoped the group to messageContainer(img) — the nearest
    // "message-looking" ancestor. Two problems made that unusable in DSH 2.0.14:
    //   1. DSH wraps assistant output in collapsible process seats and virtual
    //      list items whose class names are CSS-Modules hashes. The heuristic
    //      stopped on our own lightbox backdrop (_backdrop_xxx) once the clicked
    //      <img> had been moved into the overlay, so the group collapsed to that
    //      single image and the prev/next arrows never appeared.
    //   2. Images spread across several messages could never be paged through,
    //      which is what the user actually expects from a chat image viewer.
    // Walking the document and skipping anything inside our own overlay is both
    // simpler and immune to DSH's generated class names.
    // Identity of the underlying picture, independent of the rendered URL.
    // The SAME file often appears twice in one transcript — once inside a tool
    // result card and once in the assistant's body text — and the two <img>
    // nodes can carry different resize/query parameters. Dedupe by the
    // ORIGINAL file so the viewer never pages through one picture twice.
    function imageIdentity(img) {
      if (!img) return "";
      var p = img.dataset && img.dataset.dshIgPath ? String(img.dataset.dshIgPath) : "";
      if (p) return p.toLowerCase();
      var s = stripResizeParam(img.currentSrc || img.src || "") || "";
      return s ? String(s).toLowerCase() : "";
    }

    // 图片来源：用户上传的图挂在 [data-message-attachments] 容器里；其余（助手
    // 回复正文、工具结果预览）都算 assistant。灯箱翻页按来源互相隔离。
    function imageOrigin(img) {
      try { if (img && img.closest && img.closest("[data-message-attachments]")) return "user"; } catch (e) {}
      return "assistant";
    }

    // 三态判定：用户上传在 [data-message-attachments]；display_image 工具卡在
    // [data-dsh-ig-toolrow]；其余是助手正文。
    function imagePlacement(img) {
      try { if (img && img.closest && img.closest("[data-message-attachments]")) return "user"; } catch (e) {}
      try { if (img && img.closest && img.closest("[data-dsh-ig-toolrow]")) return "tool"; } catch (e) {}
      return "body";
    }

    // 同图去重（仅助手侧）：同一张图若既有正文副本又有工具卡副本，隐藏工具卡那张，
    // 只留正文；正文没有时工具卡那张保留且可点。用户上传的图不参与。
    function suppressToolDuplicates() {
      try {
        var nodes = document.querySelectorAll("img.dsh-ig-img");
        var i, n;
        for (i = 0; i < nodes.length; i++) {
          n = nodes[i];
          if (n.dataset && n.dataset.dshIgToolSuppressed === "1") {
            n.style.display = "block";
            n.dataset.dshIgToolSuppressed = "0";
          }
        }
        var bodyKeys = Object.create(null);
        for (i = 0; i < nodes.length; i++) {
          n = nodes[i];
          if (!n.isConnected) continue;
          if (imagePlacement(n) === "body") {
            var bk = imageIdentity(n);
            if (bk) bodyKeys[bk] = true;
          }
        }
        for (i = 0; i < nodes.length; i++) {
          n = nodes[i];
          if (!n.isConnected) continue;
          if (imagePlacement(n) !== "tool") continue;
          var tk = imageIdentity(n);
          if (tk && bodyKeys[tk]) {
            n.style.display = "none";
            n.dataset.dshIgToolSuppressed = "1";
          }
        }
        var rows = document.querySelectorAll("[data-dsh-ig-toolrow]");
        for (i = 0; i < rows.length; i++) {
          var row = rows[i];
          var imgs = row.querySelectorAll("img.dsh-ig-img");
          if (!imgs.length) continue;
          var allHidden = true;
          for (var j = 0; j < imgs.length; j++) {
            if (imgs[j].dataset.dshIgToolSuppressed !== "1") { allHidden = false; break; }
          }
          if (allHidden) {
            row.style.display = "none";
            row.dataset.dshIgRowSuppressed = "1";
          } else if (row.dataset.dshIgRowSuppressed === "1") {
            row.style.display = "";
            row.dataset.dshIgRowSuppressed = "0";
          }
        }
      } catch (e) {}
    }

    function groupFor(img) {
      var nodes = document.querySelectorAll("img.dsh-ig-img");
      var list = [];
      var rep = Object.create(null);
      var want = imageOrigin(img);
      for (var i = 0; i < nodes.length; i++) {
        var n = nodes[i];
        if (!n.isConnected) continue;
        if (imageOrigin(n) !== want) continue;
        // Never include the lightbox's own copy or its toolbar imagery.
        if (n === lightboxImg) continue;
        if (n.closest && n.closest(".dsh-ig-backdrop")) continue;
        if (n.dataset && n.dataset.dshIgOwn === "1") continue;
        var key = imageIdentity(n);
        if (key && rep[key]) {
          // 同一张图多处出现只留一个代表，且「正文优先」：正文副本压过工具卡副本；
          // 同类则保留较晚那个（时间顺序）。跳转落在代表节点上。
          var cur = rep[key];
          var at = list.indexOf(cur);
          var curTool = imagePlacement(cur) === "tool";
          var nTool = imagePlacement(n) === "tool";
          var keepNew = true;
          if (curTool && !nTool) keepNew = true;
          else if (!curTool && nTool) keepNew = false;
          else keepNew = true;
          if (keepNew) { if (at >= 0) list[at] = n; rep[key] = n; }
          continue;
        }
        if (key) rep[key] = n;
        list.push(n);
      }
      var idx = list.indexOf(img);
      if (idx < 0) {
        // The clicked node may be a duplicate that was folded into the
        // representative (e.g. the earlier tool-result copy). Resolve it
        // through the SAME identity key instead of collapsing to one image.
        var k2 = imageIdentity(img);
        var repNode = k2 ? rep[k2] : null;
        if (repNode) idx = list.indexOf(repNode);
      }
      if (idx < 0) { list = [img]; idx = 0; }
      // NOTE: the group is bounded by what is mounted in the DOM. DSH pages the
      // transcript and keeps only the rows near the viewport, so a conversation
      // with many images still yields a small group here. That is a DSH
      // constraint, not a bug in this function.
      return { list: list, index: idx };
    }

    // ── Foldable blocks: EXPANDED by default ────────────────────────────────
    // Images show at full size unless the user folds the block. The fold state
    // lives in a module-level set keyed by image src, NOT on the container:
    // when React re-renders a message it swaps the container node, and a
    // node-bound flag would be lost (the block would snap back to its default
    // state right after the user toggled it).
    //
    // Two click zones inside one block:
    //   * the badge zone in the bottom-right corner toggles the fold state
    //   * anywhere else on the image opens the lightbox (or unfolds first,
    //     when the block is folded)
    //
    // OWNER guards against a hot-reloaded module double-handling a click: the
    // previous module's listeners are still attached to the <img>, but they
    // see a different owner and exit silently.

    // Unique per module instance. A hot reload installs a fresh instance while
    // the previous one's observers and listeners are still attached; the one
    // holding the newest id is the only one allowed to touch the DOM.
    var INSTANCE_ID = "dsh-ig-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
    // Per-instance ownership stamp. Listeners check it before acting, so a
    // listener left over from a superseded instance exits silently, and images
    // stamped by that instance are re-adopted by this one.
    var OWNER = INSTANCE_ID;
    // Build marker. When a change "does not work", the first question is always
    // whether the page is even running the new code — the tooltip answers that
    // instead of us guessing across a reload.
    var BUILD = "2026-12-14-N";
    // Host route that opens the OS file manager with a file selected. The
    // browser cannot do this itself, so it asks the host half.
    var GALLERY_REVEAL_URL = "/api/image-gallery/reveal";
    var ownedImages = typeof WeakSet === "function" ? new WeakSet() : null;
    // Per-image display mode: "open" (default) | "thumb" | "hidden", keyed by
    // src so the choice survives a React re-render swapping the container node.
    var modeSrc = Object.create(null);

    function srcKey(img) {
      return img.currentSrc || img.src || "";
    }

    function blockImages(mc) {
      return mc.querySelectorAll("img.dsh-ig-img");
    }

    // A block reports a single mode: "open" unless every image in it agrees.
    function blockMode(mc) {
      var imgs = blockImages(mc);
      if (!imgs.length) return "open";
      var first = modeSrc[srcKey(imgs[0])] || "open";
      for (var i = 1; i < imgs.length; i++) {
        if ((modeSrc[srcKey(imgs[i])] || "open") !== first) return "open";
      }
      return first;
    }

    function setBlockMode(mc, mode) {
      if (!mc) return;
      var imgs = blockImages(mc);
      for (var i = 0; i < imgs.length; i++) {
        var k = srcKey(imgs[i]);
        if (mode === "open") delete modeSrc[k];
        else modeSrc[k] = mode;
      }
      applyBlockMode(mc, mode);
    }

    // Idempotent: never touch a class that already matches. classList writes
    // invalidate style for the element, and this runs for every block on every
    // scan, so needless writes are pure cost.
    function setClass(el, name, on) {
      var has = el.classList.contains(name);
      if (on && !has) el.classList.add(name);
      else if (!on && has) el.classList.remove(name);
    }

    // Flatten the wrapper between the container and each <img> so the tiles can
    // share one flex line. A stylesheet rule is not enough here: the wrapper is
    // a host-rendered node (<p> from the markdown renderer) whose own styling
    // can win on specificity, and a single wrapper left block-level stacks the
    // tiles vertically again. Inline !important outranks everything.
    // Inline-style helpers. A throw here would abort the whole scan and leave
    // the switches looking dead, so every write is guarded: if the element does
    // not expose a real CSSStyleDeclaration we simply fall back to the
    // stylesheet rules.
    function setInline(el, prop, value) {
      try {
        if (el && el.style && typeof el.style.setProperty === "function") {
          el.style.setProperty(prop, value, "important");
          return true;
        }
      } catch (e) {}
      return false;
    }

    function clearInline(el, props) {
      try {
        if (!el || !el.style || typeof el.style.removeProperty !== "function") return;
        for (var i = 0; i < props.length; i++) el.style.removeProperty(props[i]);
      } catch (e) {}
    }

    // ── Thumbnail row: CSS TABLE, not flex ──────────────────────────────────
    // Flex needed every wrapper flattened with display:contents before the
    // tiles would share one line, and that flattening is exactly what kept
    // losing to the host's own styles — the row stayed vertical.
    //
    // A table has no such precondition. `display: table` on the container plus
    // `display: table-cell` on each direct child makes the children cells of one
    // row BY CONSTRUCTION: block-level or not, wrapper or image, they sit
    // side by side. No node is created, moved or reparented — the table is
    // purely a display-mode overlay on the existing elements.
    // ── Thumbnail row: inline-block with an explicit width ─────────────────
    // Tried, in order: flex + display:contents on the wrappers (the wrappers
    // kept winning with their own style, so the row stayed vertical), then a
    // CSS table (correct, but still only as good as the container we picked).
    //
    // This is a GRID, not a single row. The tile row was the wrong reading of
    // the request: forcing everything onto one line meant a caption shared that
    // line and long strips ran off the edge. What is wanted is a thumbnail
    // GRID — auto-filled columns that wrap, so every image is visible at once.
    //
    // grid-template-columns: repeat(auto-fill, minmax(N, 1fr)) gives as many
    // equal columns as fit (≈4 at typical conversation width) and wraps the
    // rest onto new rows automatically. Captions span the full row so they sit
    // above/below the tiles instead of stealing a cell.
    var CELL_PROPS = ["display", "vertical-align", "width", "max-width", "min-width",
      "padding", "margin", "float", "white-space", "overflow", "grid-column"];
    var TILE_PROPS = ["height", "width", "max-width", "min-width", "object-fit", "display",
      "vertical-align", "margin"];
    var TEXT_PROPS = ["white-space", "max-width", "overflow", "text-overflow",
      "font-size", "line-height", "display", "vertical-align", "margin"];
    var ROW_PROPS = ["display", "grid-template-columns", "gap", "column-gap", "row-gap",
      "white-space", "overflow-x", "overflow-y", "align-items", "margin",
      "width", "max-width", "box-sizing"];

    // Default thumbnails per row. 3 is the value the user asked for.
    var TILE_COLUMNS = 3;
    var TILE_H = 110;
    var TILE_MIN_W = 120;
    var TILE_GAP = 8;

    // Persisted DEFAULT columns-per-row.
    //
    // The user wants to be able to change the default (e.g. settle on 4 so every
    // launch starts at 4). The column field in the toolbar therefore doubles as
    // the default-setter: whatever is committed there is stored and re-applied on
    // the next launch. DEFAULT_TILE_COLUMNS below is the value used the very first
    // time, before any choice has been stored.
    var COLUMNS_KEY = "dshIgTileColumns.default";
    var LEGACY_COLUMNS_KEYS = ["dshIgTileColumns", "dshIgColumns", "dshIgTileColumns.v1", "dshIgTileColumns.v2"];
    function loadTileColumns() {
      try {
        // Drop keys written by older builds so only the current one can apply.
        for (var lk = 0; lk < LEGACY_COLUMNS_KEYS.length; lk++) {
          try { localStorage.removeItem(LEGACY_COLUMNS_KEYS[lk]); } catch (e0) {}
        }
        var v = parseInt(localStorage.getItem(COLUMNS_KEY), 10);
        if (isFinite(v) && v >= 1 && v <= 12) TILE_COLUMNS = v;
      } catch (e) {}
    }
    function setTileColumns(n) {
      TILE_COLUMNS = Math.max(1, Math.min(12, n));
      try { localStorage.setItem(COLUMNS_KEY, String(TILE_COLUMNS)); } catch (e) {}
      // Keep the field showing the committed truth, no matter which path got us
      // here (typing, Enter, blur, or a restore from storage).
      try {
        var inp = document.querySelector(".dsh-ig-cols-input");
        if (inp && inp.value !== String(TILE_COLUMNS)) inp.value = String(TILE_COLUMNS);
      } catch (e) {}

      // v1.7.2 SAFETY: a column change rewrites every tile at once.
      //
      // Each write touches className and inline styles, which the
      // MutationObserver sees; answering that churn while the pass was still
      // running re-applied what it was changing, so typing in the column field
      // froze the UI. The pass is coalesced and the observer is suppressed for
      // its duration, so three keystrokes produce ONE relayout.
      if (colCommitTimer) clearTimeout(colCommitTimer);
      colCommitTimer = setTimeout(function () {
        colCommitTimer = null;
        suppressObserver(800);
        try {
          var tiles = document.querySelectorAll("img.dsh-ig-tile");
          for (var t = 0; t < tiles.length; t++) tickThumb(tiles[t]);
        } catch (e) {}
        // Grid containers from any earlier build are sized inline as well, so a
        // session carried over from that build still follows the field.
        try {
          var grids = document.querySelectorAll(".dsh-ig-grid");
          for (var g = 0; g < grids.length; g++) {
            grids[g].style.gridTemplateColumns = "repeat(" + gridColumnCount(99) + ", minmax(0, 1fr))";
          }
        } catch (e) {}
      }, 60);

      syncSwitchState();
    }

    // Pending column relayout, so rapid keystrokes collapse into one pass.
    var colCommitTimer = null;

    function isCaptionCell(kid) {
      // A child that holds no image is text (a caption/heading paragraph).
      return !(kid.querySelector && kid.querySelector("img"));
    }

    // Which element should actually become the grid?
    //
    // messageContainer() hands back the message node (e.g. `DIV.Tui-W_flowItem`),
    // and that node often wraps its entire content in ONE child. A grid applied
    // there has a single grid item — one column, no matter how many images live
    // inside. The grid has to sit on the level whose DIRECT children are the
    // image wrappers / caption paragraphs.
    //
    //
    // Why this exists instead of styling a host-chosen element:
    // DSH renders every markdown image inside its own <p>/<div> wrapper, so a
    // grid applied to a container that is not the images' own parent can only
    // ever see ONE grid item per wrapper and collapses to a single column. The
    // original plugin solved this by MOVING the images into a grid container it
    // owns — flex/grid then controls the flow no matter how the host wraps
    // them. That implementation was validated end to end before being replaced
    // by the host-hunting approach, which is what broke the thumbnail mode.
    //
    // Ordering rule that matters: insert the grid into the document BEFORE
    // moving children into it, otherwise the anchor is detached and
    // insertBefore throws NotFoundError.

    /** Local images served by our own route get a cheap, sharp thumbnail URL. */
    function isLocalImagePath(src) {
      return !!src && String(src).indexOf("/images/") >= 0;
    }
    function thumbnailSrcFor(src) {
      if (!isLocalImagePath(src)) return src;
      if (/[?&]w=/.test(src)) return src;
      return src + (src.indexOf("?") >= 0 ? "&w=600" : "?w=600");
    }

    /** Two images sit in the same consecutive run when sibling-walking reaches. */
    function areAdjacent(imgA, imgB) {
      if (!imgA || !imgB) return false;
      var pa = imgA.parentElement, pb = imgB.parentElement;
      if (!pa || !pb || pa === pb) return pa === pb;
      var node = pa;
      while ((node = node.nextElementSibling)) {
        if (node === pb) return true;
      }
      return false;
    }

    /** Split a document-ordered image list into consecutive DOM runs. */
    function runGroups(imgs) {
      imgs.sort(function (a, b) {
        if (a === b) return 0;
        try {
          return (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) ? -1 : 1;
        } catch (e) { return 0; }
      });
      var groups = [], cur = [], prev = null;
      imgs.forEach(function (img) {
        if (prev && areAdjacent(prev, img)) cur.push(img);
        else { if (cur.length) groups.push(cur); cur = [img]; }
        prev = img;
      });
      if (cur.length) groups.push(cur);
      return groups;
    }


    /** Columns for a run: the user's setting, capped by how many tiles exist. */
    function gridColumnCount(count) {
      var n = TILE_COLUMNS;
      if (count && count < n) n = count;
      return Math.max(1, Math.min(12, n || 1));
    }

    // ── Thumbnail mode, pure CSS (no DOM moves) ─────────────────────────────
    // Reparenting nodes that React owns breaks DSH's conversation slot (it threw
    // "[object DOMException]" and the transcript rendered incomplete). These two
    // helpers therefore only set classes and inline sizes on the <img> itself:
    // nothing is moved, removed or recreated, so the host's tree stays intact.
    // v1.9.3: the paragraph that carries a tile must not own a line box.
    //
    // MEASURED (Playwright replica of the host markdown container, 826px,
    // 10 pictures at 3 columns): as long as every tile paragraph is truly
    // zero-height the row is flush — img tops 20/20/20 then 138/138/138. The
    // moment ONE of those paragraphs contains any inline survivor, that
    // paragraph grows a line box (measured pH=20) and every float after it is
    // pushed down, so the first tile stands ~20px above its neighbours — the
    // exact "第一个图片和其他图片不对齐" report. Zeroing margin/padding/
    // line-height/font-size on the tile paragraph restores 4/4/4.
    //
    // Applied ONLY to a wrapper that carries no prose (the same test that
    // grants .dsh-ig-tilewrap), so a paragraph holding text is never touched,
    // and never to the message container — that would trap the floats and
    // collapse the row to one column.
    // The element that owns the line box is the PARENT of the float wrapper, not
    // the wrapper: in DSH the wrapper is the host's own <button class=
    // "imageButton">, and that button sits in its own <p>. The <p> is the one
    // that grows a line box, so that is the one this module must collapse.
    function tileLineOwner(host) {
      if (!host) return null;
      var owner = host.parentElement;
      if (!owner || !owner.classList) return null;
      if (owner === document.body || owner === document.documentElement) return null;
      return owner;
    }
    // True when the candidate carries no text of its own, i.e. zeroing its
    // metrics cannot squeeze any prose. Same test tickThumb uses to grant the
    // wrapper in the first place, so the two can never disagree.
    function tileLineIsSafe(owner) {
      try {
        for (var c = 0; c < owner.childNodes.length; c++) {
          var nd = owner.childNodes[c];
          if (nd.nodeType === 3) {
            if ((nd.nodeValue || "").replace(/\s+/g, "") !== "") return false;
          } else if (nd.nodeType === 1) {
            if (nd.tagName !== "IMG" && nd.tagName !== "BR") {
              if ((nd.textContent || "").replace(/\s+/g, "").length > 0) return false;
            }
          }
        }
        return true;
      } catch (e) { return false; }
    }
    // True when every tile wrapper inside the owner is a DIRECT child of it —
    // i.e. this element is the tile paragraph itself and not some ancestor
    // (the message markdown container also has tiles below it; zeroing font
    // metrics there would blank out prose added later by the stream).
    function tileLineIsDirect(owner) {
      try {
        var direct = 0;
        for (var c = 0; c < owner.children.length; c++) {
          var ch = owner.children[c];
          if (ch.classList && ch.classList.contains("dsh-ig-tilewrap")) direct++;
        }
        if (!direct) return false;
        // Exactly ONE wrapper, and it is the owner's own child: this is the
        // per-picture paragraph. A container holding many wrappers (which is
        // what the message markdown div looks like when the host puts each
        // picture straight into a <p> with no button) is left alone.
        if (direct !== 1) return false;
        var all = owner.querySelectorAll ? owner.querySelectorAll(".dsh-ig-tilewrap").length : direct;
        return all === 1;
      } catch (e) { return false; }
    }
    function markTileLine(host) {
      try {
        var owner = tileLineOwner(host);
        if (!owner || !tileLineIsDirect(owner) || !tileLineIsSafe(owner)) return;
        owner.classList.add("dsh-ig-tileline");
      } catch (e) {}
    }
    function unmarkTileLine(host) {
      try {
        var owner = tileLineOwner(host);
        if (!owner) return;
        // Only drop the class when no tile wrapper is left inside it, or a
        // sibling picture still using the row would lose the collapse.
        if (owner.querySelector && owner.querySelector(".dsh-ig-tilewrap")) return;
        owner.classList.remove("dsh-ig-tileline");
      } catch (e) {}
    }
    function tickThumb(img) {
      if (!img || !img.classList) return;
      // v1.7.2 SAFETY: be idempotent.
      //
      // Writing the same inline value again still mutates the attribute, so the
      // MutationObserver fires and asks for another pass — the exact feedback
      // loop that froze the UI when expanding after thumbnails. Stamping each
      // image with the column count it already carries lets a repeat call return
      // immediately and write nothing at all.
      var stamp = "c" + String(TILE_COLUMNS);
      if (img.dataset && img.dataset.dshIgTile === stamp && img.classList.contains("dsh-ig-tile")) {
        return;
      }
      // v1.7.2: the WRAPPER carries the column width, not the image.
      //
      // DSH renders each markdown image inside its own <p>/<div>. Floating the
      // <img> achieved nothing: a float only flows beside siblings INSIDE its own
      // container, and every image lives in a different one — so each tile still
      // took a full row and the column field merely made that single tile
      // narrower. The wrapper is what must float.
      //
      // Only a wrapper whose entire content is this picture is marked, so a
      // paragraph that happens to mention an image keeps its own width and its
      // prose is never reflowed.
      var cols = Math.max(1, Math.min(12, TILE_COLUMNS || 4));
      img.classList.add("dsh-ig-tile");
      // 1.11.40: attributes 观察已移除，notifySelfDomWrite 为空操作，调用点删除。
      // v1.7.2: let prose that FOLLOWS the pictures start on a fresh line.
      //
      // While the tiles float, a following paragraph wraps around them and
      // inherits the column width — the text looked "squeezed by the column
      // count". JavaScript cannot know where the last row ends (that is layout),
      // so every Nth tile in document order is marked as a row end, and a
      // `clear: both` on the wrapper there pushes whatever comes next onto a new
      // line. Still class-only; nothing is moved.
      try {
        // Position among the tiles on screen, computed fresh so repeated calls
        // are stable (a running counter would drift when images re-tick).
        var allTiles = document.querySelectorAll("img.dsh-ig-img");
        var myIndex = -1;
        for (var ti = 0; ti < allTiles.length; ti++) {
          if (allTiles[ti] === img) { myIndex = ti; break; }
        }
        // The marker belongs on the WRAPPER (that is the floated box, and the
        // one the ::after clear is attached to), not on the image.
        var wrapForRow = img.parentElement;
        if (wrapForRow && wrapForRow.classList) {
          wrapForRow.classList.remove("dsh-ig-rowend");
          if (myIndex >= 0 && (myIndex + 1) % cols === 0) {
            wrapForRow.classList.add("dsh-ig-rowend");
          }
        }
        img.classList.remove("dsh-ig-rowend");
      } catch (eSeq) {}
      try {
        // v1.7.2 SAFETY: only the image's IMMEDIATE parent may be floated.
        //
        // This used closest(), which walks arbitrarily far up the tree. Whenever
        // the image happened to be the only element child at some higher level,
        // that much larger container received .dsh-ig-tilewrap — float:left plus
        // width:1/N — which moved and squashed unrelated UI (the account avatar
        // ended up floated into a corner and resized). The wrapper that needs the
        // column width is exactly the one wrapping THIS picture, so no climb is
        // performed.
        var host = img.parentElement;
        if (host && host.classList && host !== document.body && host !== document.documentElement) {
          var els = 0;
          for (var c = 0; c < host.childNodes.length; c++) {
            if (host.childNodes[c].nodeType === 1) els++;
          }
          var txt = (host.textContent || "").replace(/\s+/g, "");
          // v1.7.2: accept the parent when it holds no PROSE, not only when this
          // picture is its sole element child.
          //
          // The old test required exactly one element child. A markdown image
          // usually sits in a <p> of its own — but when several pictures share a
          // container, that container has more than one element child and was
          // rejected, so those pictures never became tiles. The diagnostic showed
          // it plainly: 24 images enhanced, only 12 tile wrappers.
          //
          // What matters for the column layout is that the wrapper carries no
          // text (text would be squeezed to a tile width). Pictures and empty
          // nodes beside it are harmless — they simply float together.
          var hasText = false;
          for (var t2 = 0; t2 < host.childNodes.length; t2++) {
            var nd = host.childNodes[t2];
            if (nd.nodeType === 3) {
              if ((nd.nodeValue || "").replace(/\s+/g, "") !== "") { hasText = true; break; }
            } else if (nd.nodeType === 1 && nd.tagName !== "IMG" && nd.tagName !== "BR") {
              if ((nd.textContent || "").replace(/\s+/g, "").length > 0) { hasText = true; break; }
            }
          }
          if (!hasText) {
            host.classList.add("dsh-ig-tilewrap");
            if (host.style) host.style.setProperty("--dsh-ig-cols", String(cols));
            // v1.9.3 FIX (the FIRST tile sits ~20px higher than the rest of its
            // row). The tile wrapper is a float, so the <p> that holds it has
            // height 0 and the ten <p>s form one float flow — but a <p> still
            // owns a LINE BOX. If anything inline survives in that paragraph
            // (a zero-sized span, an empty lightbox slot, a stray node the host
            // or an older build left behind), the paragraph is no longer
            // zero-height: the line box pushes the whole float flow down and
            // the FIRST tile — the one before the tall paragraph — ends up
            // standing higher than every tile after it. Collapsing the line box
            // on the paragraph itself (never on the message container, never on
            // a paragraph that carries prose) removes the offset without
            // touching the float mechanism that makes the row work.
            markTileLine(host);
            // DIAGNOSTIC: reveal the layout context. If the wrappers do not share
            // a parent, or that parent is a plain block, inline-block tiles can
            // never sit side by side — which matches "the wrappers change width
            // but stay in one column".
            try {
              var up = host.parentElement;
              var upDesc = up ? (up.tagName + "." + String(up.className || "").split(" ")[0]) : "null";
              var sibs = 0;
              if (up) {
                for (var sc = 0; sc < up.children.length; sc++) {
                  if (up.children[sc].classList && up.children[sc].classList.contains("dsh-ig-tilewrap")) sibs++;
                }
              }
              var cs = (typeof getComputedStyle === "function" && up) ? getComputedStyle(up) : null;
              igDiag("tilewrap: parent=" + upDesc
                + " pairSiblings=" + sibs
                + " parentDisplay=" + (cs ? cs.display : "?")
                + " cols=" + cols);
            } catch (eD) {}
          }
        }
      } catch (e0) {}
      try {
        img.style.setProperty("display", "block", "important");
        img.style.setProperty("width", "100%", "important");
        img.style.setProperty("max-width", "100%", "important");
        img.style.setProperty("min-width", "0", "important");
        img.style.setProperty("height", "110px", "important");
        img.style.setProperty("object-fit", "contain", "important");
        img.style.setProperty("object-position", "center", "important");
        img.style.setProperty("margin", "0", "important");
        img.style.setProperty("padding", "0", "important");
        img.style.setProperty("box-sizing", "border-box", "important");
        img.style.setProperty("border-radius", "6px", "important");
        img.style.setProperty("background", "rgba(0,0,0,0.06)", "important");
        img.style.setProperty("float", "none", "important");
        img.style.setProperty("vertical-align", "top", "important");
        img.style.setProperty("line-height", "0", "important");
        // Keep the full-resolution URL so the lightbox still opens the original.
        if (img.dataset && !img.dataset.dshOrigSrc) {
          try { img.dataset.dshOrigSrc = stripResizeParam(img.src) || img.src; } catch (e1) {}
        }
        // Record what this image now carries, so a repeat call with the same
        // column count returns early and writes nothing (see the guard above).
        if (img.dataset) img.dataset.dshIgTile = stamp;
      } catch (e) {}
    }

    // v1.7.2: suppress the observer while a switch is mutating the page.
    //
    // Applying or removing tile classes writes className and inline styles on
    // many nodes at once, and the MutationObserver sees every one of those
    // writes. Without this the observer re-scanned in the middle of the pass,
    // re-applied classes the pass was still removing, and the two chased each
    // other — which is what froze the UI on "expand after thumbnails".
    var suppressObserverUntil = 0;
    function suppressObserver(ms) {
      suppressObserverUntil = Date.now() + (ms || 600);
    }
    function observerSuppressed() {
      return Date.now() < suppressObserverUntil;
    }

        function untickThumb(img) {
      if (!img || !img.classList) return;
      // Idempotent for the same reason as tickThumb: writing to an element that
      // is already clean still fires mutations and can restart the loop.
      var wasTiled = img.classList.contains("dsh-ig-tile");
      var hostOf = img.parentElement;
      var hadWrap = !!(hostOf && hostOf.classList && hostOf.classList.contains("dsh-ig-tilewrap"));
      if (!wasTiled && !hadWrap) return;
      img.classList.remove("dsh-ig-tile");
      try {
        var props = ["display", "width", "max-width", "min-width", "height",
          "object-fit", "object-position", "margin", "padding", "box-sizing",
          "border-radius", "background", "float", "vertical-align", "line-height"];
        for (var i = 0; i < props.length; i++) img.style.removeProperty(props[i]);
        // Undo the wrapper marker (immediate parent only, matching tickThumb) so
        // its float/width stop applying and the paragraph returns to normal.
        var host = img.parentElement;
        if (host) {
          if (host.classList) host.classList.remove("dsh-ig-tilewrap");
          if (host.style) host.style.removeProperty("--dsh-ig-cols");
          // v1.9.3: drop the line-box collapse too, or the paragraph keeps the
          // zeroed metrics after the tile is gone and its prose would run
          // together. Only this paragraph is touched (same scope as above).
          unmarkTileLine(host);
        }
        // Clear the stamp so the image can be re-tiled later.
        if (img.dataset) delete img.dataset.dshIgTile;
      } catch (e) {}
    }

    // ── Grid host for the picture row (v1.7.2) ──────────────────────────────
    // Floats cannot express "N equal columns and nothing else on the row": when
    // the last row is short (7 pictures at 4 columns leaves a quarter of a row
    // free) the following prose slides into the gap, which is the "text gets
    // pulled in and looks ugly" report. A grid container has no such notion —
    // every child lands in a track, and content after the grid starts below it.
    //
    // The container is found EXACTLY, not guessed: take the parents of all the
    // tile wrappers under one message and pick the highest element that still
    // contains nothing but those wrappers. A container holding prose as well is
    // rejected, so text containers can never become grid hosts (that mistake was
    // what narrowed paragraphs in an earlier attempt).
﻿    // ── Complete the last picture row (float layout) ─────────────────────────
    // When the picture count is not a multiple of the column count the final row
    // ends early, and the following prose wraps into the gap beside the last
    // tile — the "text gets pulled into the picture row" report.
    //
    // The earlier attempts at this were wrong in different ways: a flex parent
    // and an inline-block row both made every tile take its own line, and the
    // grid host required a container that held nothing but pictures, which DSH
    // never produces (a row here always also carries prose). None of them ran.
    //
    // This version works WITH the float layout instead of replacing it. The
    // pictures float at 1/N width, so the only thing missing at the end of a
    // short row is horizontal space — and one floated filler per missing slot
    // supplies exactly that and nothing else. The fillers are created by this
    // module, are invisible and inert, and are removed by clearGridHosts().
    function markGridHosts() {
      try {
        var cols = Math.max(1, Math.min(12, TILE_COLUMNS || 3));

        // v1.7.2: keep every tile at the SAME width and add EMPTY tiles to
        // complete the row. (Widening the last tile was wrong — it made that one
        // container a different size from the rest, which is not what was asked
        // for. Reverted.)
        //
        // The rule the user wants: every container is 1/cols wide, including the
        // ones with no picture in them. When the picture count does not fill the
        // last row, the missing slots are filled by empty containers so the row
        // is complete and following prose has nothing to slide into.
        //
        // The empty containers are appended as SIBLINGS OF THE TILES, inside the
        // same parent, because a float only joins the row formed by its siblings.
        // The parent used is the one that holds the last tile; if the tiles are
        // spread over several parents this is refined by the diagnostic below.
        var wraps = [];
        var nl = document.querySelectorAll(".dsh-ig-tilewrap");
        for (var i = 0; i < nl.length; i++) if (nl[i].isConnected) wraps.push(nl[i]);
        if (!wraps.length) return;

        // Clear a previous pass, and undo any widening left by the old build.
        try {
          var stale = document.querySelectorAll("[data-dsh-ig-spacer]");
          for (var s = stale.length - 1; s >= 0; s--) {
            if (stale[s].parentNode) stale[s].parentNode.removeChild(stale[s]);
          }
          for (var u0 = 0; u0 < wraps.length; u0++) {
            wraps[u0].classList.remove("dsh-ig-rowfill");
            if (wraps[u0].style) {
              wraps[u0].style.removeProperty("flex");
              wraps[u0].style.removeProperty("--dsh-ig-span");
            }
          }
        } catch (eU) {}

        // Every tile back to a uniform width first, so no leftover from an
        // earlier column count can make one of them differ.
        for (var u1 = 0; u1 < wraps.length; u1++) {
          var wEl = wraps[u1];
          if (!wEl.style) continue;
          wEl.style.removeProperty("width");
          wEl.style.removeProperty("max-width");
          wEl.style.setProperty("--dsh-ig-cols", String(cols));
        }

        var remainder = wraps.length % cols;
        var missing = remainder === 0 ? 0 : (cols - remainder);
        if (!missing) return;

        // Use the parent of the LAST tile: the empties must be its siblings to
        // join the same float row.
        var lastTile = wraps[wraps.length - 1];
        var host = lastTile.parentElement;
        if (!host) return;

        var tileH = (typeof TILE_H === "number" && TILE_H > 0) ? TILE_H : 110;
        var anchor = lastTile.nextSibling;
        for (var f = 0; f < missing; f++) {
          var sp = document.createElement("div");
          sp.className = "dsh-ig-tilewrap dsh-ig-tilewrap-empty";
          sp.setAttribute("data-dsh-ig-spacer", "1");
          sp.setAttribute("aria-hidden", "true");
          try {
            var st = sp.style;
            st.setProperty("float", "left", "important");
            st.setProperty("display", "block", "important");
            st.setProperty("width", "calc(100% / " + cols + ")", "important");
            st.setProperty("max-width", "calc(100% / " + cols + ")", "important");
            st.setProperty("height", tileH + "px", "important");
            st.setProperty("min-height", tileH + "px", "important");
            st.setProperty("margin", "2px 0", "important");
            st.setProperty("padding", "2px", "important");
            st.setProperty("box-sizing", "border-box", "important");
            st.setProperty("visibility", "hidden", "important");
            st.setProperty("pointer-events", "none", "important");
          } catch (eSt) {}
          try { host.insertBefore(sp, anchor); } catch (eIns) { try { host.appendChild(sp); } catch (e2) {} }
        }
        if (IG_DEBUG) {
          try {
            igDiag("empties: tiles=" + wraps.length + " cols=" + cols
              + " lastRow=" + remainder + " added=" + missing);
          } catch (eD) {}
        }
        return;

      } catch (e) {}
    }

    // Remove every grid host marker and every spacer this module added; called
    // when leaving thumbnail mode. Only our own nodes are touched.
    function clearGridHosts() {
      try {
        var spacers = document.querySelectorAll("[data-dsh-ig-spacer]");
        for (var s = spacers.length - 1; s >= 0; s--) {
          if (spacers[s].parentNode) spacers[s].parentNode.removeChild(spacers[s]);
        }
        var hosts = document.querySelectorAll(".dsh-ig-gridhost");
        for (var i = 0; i < hosts.length; i++) {
          hosts[i].classList.remove("dsh-ig-gridhost");
          if (hosts[i].style) hosts[i].style.removeProperty("--dsh-ig-cols");
        }
        // v1.7.13: our own end-of-run clears go too.
        var clears = document.querySelectorAll("[data-dsh-ig-rowclear]");
        for (var c = clears.length - 1; c >= 0; c--) {
          if (clears[c].parentNode) clears[c].parentNode.removeChild(clears[c]);
        }
      } catch (e) {}
    }

    // ── End-of-picture-run clear (v1.7.13) ──────────────────────────────────
    //
    // MEASURED DOM (one-shot probe, ~/.dsh/image-gallery-diag.log):
    //   img  -> BUTTON._imageButton.dsh-ig-tile.dsh-ig-tilewrap  (float:left)
    //        -> P                       (height 0, NO BFC)
    //        -> DIV._markdown  kids=19  (10 images + 9 prose paragraphs)
    //
    // Every picture sits in its OWN <p>; the ten <p>s are SIBLINGS inside one
    // markdown container. The tiles therefore line up only because floats avoid
    // floats ACROSS those zero-height wrappers — the browser treats the whole
    // run as one float flow.
    //
    // That is also why clearing the wrapper itself was catastrophic: turning a
    // <p> into a block formatting context traps its float inside it, so each
    // picture is forced onto its own line (the "all one column" regression).
    //
    // What actually needs fixing is only the END of the run: the prose <p> that
    // follows slides up into the space beside the last row of floats, which is
    // the reported "following text starts far to the right, big empty space on
    // the left". A zero-height clearing element inserted AFTER the last picture
    // wrapper — a sibling, never a modification of any <p> — ends the float
    // flow without touching the layout inside the run.
    //
    // The run is identified structurally: consecutive sibling elements that
    // contain a tile wrapper. Nothing is inferred from class-name hashes.
    function markRowClears() {
      try {
        var tiles = document.querySelectorAll(".dsh-ig-tilewrap");
        if (!tiles.length) return;
        // Group the wrappers' parents: one run = consecutive siblings.
        var lastPerParent = [];
        var seenRuns = [];
        for (var i = 0; i < tiles.length; i++) {
          var wrap = tiles[i];
          if (!wrap.isConnected) continue;
          var par = wrap.parentElement;
          if (!par || par === document.body || par === document.documentElement) continue;
          // The wrapper's parent is the <p>; the run lives one level up.
          var run = par.parentElement;
          if (!run || run === document.body || run === document.documentElement) continue;
          if (seenRuns.indexOf(run) >= 0) continue;
          seenRuns.push(run);
          // Walk the container's children and cut it into RUNS: maximal spans of
          // consecutive siblings that contain a tile wrapper. A plain prose
          // sibling between two picture groups already breaks the float flow by
          // itself, so each span needs its own end-of-run clear — reporting only
          // the last span would leave the earlier one wrapping its prose.
          var spanEnd = null;
          for (var s = 0; s < run.children.length; s++) {
            var sib = run.children[s];
            if (!sib || sib.nodeType !== 1) continue;
            var has = false;
            if (sib.getAttribute && sib.getAttribute("data-dsh-ig-rowclear")) continue;
            if (sib.classList && sib.classList.contains("dsh-ig-tilewrap")) has = true;
            else if (sib.querySelector && sib.querySelector(".dsh-ig-tilewrap")) has = true;
            if (has) {
              spanEnd = sib;            // extend the current run
            } else if (spanEnd !== null) {
              if (lastPerParent.indexOf(spanEnd) < 0) lastPerParent.push(spanEnd);
              spanEnd = null;           // prose breaks the run
            }
          }
          if (spanEnd !== null && lastPerParent.indexOf(spanEnd) < 0) lastPerParent.push(spanEnd);
        }
        // Drop stale clears first so repeated passes stay idempotent.
        var stale = document.querySelectorAll("[data-dsh-ig-rowclear]");
        for (var st = stale.length - 1; st >= 0; st--) {
          if (stale[st].parentNode) stale[st].parentNode.removeChild(stale[st]);
        }
        for (var e = 0; e < lastPerParent.length; e++) {
          var tail = lastPerParent[e];
          var host = tail.parentElement;
          if (!host) continue;
          var clear = document.createElement("div");
          clear.setAttribute("data-dsh-ig-rowclear", "1");
          clear.setAttribute("aria-hidden", "true");
          try {
            var cs = clear.style;
            cs.setProperty("clear", "both", "important");
            cs.setProperty("height", "0", "important");
            cs.setProperty("min-height", "0", "important");
            cs.setProperty("margin", "0", "important");
            cs.setProperty("padding", "0", "important");
            cs.setProperty("border", "0", "important");
            cs.setProperty("line-height", "0", "important");
            cs.setProperty("font-size", "0", "important");
            cs.setProperty("overflow", "hidden", "important");
          } catch (eCS) {}
          try { host.insertBefore(clear, tail.nextSibling); } catch (eIns) {}
        }
      } catch (e) {}
    }

    // So: descend from the message node, one level at a time, until a level
    // whose direct children number two or more image-bearing nodes.


    // Every element this module has styled inline, so clearing is exhaustive.
    // Tracking them centrally fixes the bug where a block that had been through
    // the thumbnail layout kept stray inline styles (grid display, fixed tile
    // height) after switching back — which is what made images vanish.
    var styledEls = [];

    function markStyled(el, props) {
      el.__dshStyled = props;
      if (styledEls.indexOf(el) < 0) styledEls.push(el);
    }

    function clearStyled(el) {
      var props = el && el.__dshStyled;
      if (!props) return;
      clearInline(el, props);
      el.__dshStyled = null;
      var at = styledEls.indexOf(el);
      if (at >= 0) styledEls.splice(at, 1);
    }

    // Clear everything this module ever styled, anywhere. Cheap (the list only
    // holds what we touched), exhaustive, and safe to call on every pass.
    function clearAllStyled() {
      for (var i = styledEls.length - 1; i >= 0; i--) {
        var el = styledEls[i];
        var props = el && el.__dshStyled;
        if (props) clearInline(el, props);
        if (el) el.__dshStyled = null;
        styledEls.splice(i, 1);
      }
    }

    // Clear only the inline styles belonging to ONE block's subtree.
    //
    // applyBlockMode runs once per block inside toggleAllBlocks, so a global
    // clear there wiped the layout that the previous block had just been given —
    // leaving only the last block laid out correctly. Same class of bug as the
    // document-wide class sweep this function replaces.
    function clearStyledIn(mc) {
      if (!mc) return;
      for (var i = styledEls.length - 1; i >= 0; i--) {
        var el = styledEls[i];
        if (el !== mc && !(mc.contains && mc.contains(el))) continue;
        var props = el && el.__dshStyled;
        if (props) clearInline(el, props);
        if (el) el.__dshStyled = null;
        styledEls.splice(i, 1);
      }
    }

    function applyBlockMode(mc, mode) {
      var thumbs = mode === "thumb";

      // Clear any stale layout class from this block's subtree. The class is no
      // longer APPLIED to the block (see below) — only to the grid container
      // rebuildGrid() creates — but old sessions may have left it behind.
      mc.classList.remove("dsh-ig-thumbs");
      var inTree = mc.querySelectorAll(".dsh-ig-thumbs");
      for (var s = 0; s < inTree.length; s++) inTree[s].classList.remove("dsh-ig-thumbs");

      // v1.7.2 BUG FIX: do NOT tag the message block as a thumbnail grid.
      //
      // .dsh-ig-thumbs carries `display: grid` plus a fixed column count. A block
      // is a whole message row, so tagging it laid the row's prose and TABLE
      // cells into grid tracks and every line wrapped early. The plugin's own dev
      // log is explicit that the working design moves the images into a fresh
      // container (rebuildGrid) and never styles the host.
      //
      // The hide class stays on the block: hiding is a display:none on the
      // images, which does not disturb the text layout.
      setClass(mc, "dsh-ig-hidden-block", mode === "hidden");
      setClass(mc, "dsh-ig-collapsed", false);   // retired state

      // Start from a clean slate — for THIS block only — then apply what the new
      // mode needs. A document-wide clear here would strip the layout off every
      // block processed earlier in the same batch, which is why only the last
      // block used to come out right.
      clearStyledIn(mc);
      if (thumbs) {
        // v1.7.2 SAFETY: class-only styling, no DOM mutation.
        //
        // This used to call rebuildGrid(), which MOVED the <img> nodes into a
        // container this module created. Reparenting elements that React owns is
        // not safe in DSH: the conversation slot raised
        // "[object DOMException]" in 'conversation.chat.node' and the transcript
        // then rendered incomplete (images and prose missing). The tile look is
        // therefore applied with classes/inline styles on the existing <img>s —
        // nothing is moved, removed or recreated.
        var imgsForGrid = blockImages(mc);
        for (var ti = 0; ti < imgsForGrid.length; ti++) tickThumb(imgsForGrid[ti]);
      }
    }

    // Does this subtree carry prose/tabular text of its own (as opposed to just
    // wrappers around pictures)? Used to keep the grid layout off message rows
    // that contain a table or paragraphs — laying those into grid tracks is what
    // made every line wrap early.

    // ── Global switches ─────────────────────────────────────────────────────
    // The two controls live next to the composer's access-mode button, so the
    // conversation itself carries no chrome. Each one flips EVERY image block
    // in the conversation between its mode and full size.

    function allBlocks() {
      var imgs = document.querySelectorAll("img.dsh-ig-img");
      var seen = [];
      var out = [];
      for (var i = 0; i < imgs.length; i++) {
        var mc = messageContainer(imgs[i]);
        var fellBack = false;
        if (!mc || mc === document.body) {
          // The heuristic gave up (returned body) — fall back to the image's own
          // wrapper instead of dropping the image entirely. A block the switches
          // cannot see is a switch that appears dead.
          mc = imgs[i].parentElement;
          fellBack = true;
        }
        if (!mc || mc === document.body || seen.indexOf(mc) >= 0) continue;
        if (mc.closest && mc.closest(".dsh-ig-backdrop")) continue;
        seen.push(mc);
        if (blockImages(mc).length) out.push(mc);
        // DIAGNOSTIC (only built when IG_DEBUG is on): one line per candidate so
        // a dead switch can be traced to "no block found" vs "block empty" vs
        // "excluded as overlay". The guard is HERE, not only inside igDiag(),
        // because the string concatenation itself is the cost on this path.
        if (IG_DEBUG) {
          try {
            igDiag("allBlocks cand: mc=" + (mc ? (mc.tagName + "." + String(mc.className || "").split(" ")[0]) : "null")
              + " fallback=" + fellBack
              + " imgsInBlock=" + (mc && mc.querySelectorAll ? mc.querySelectorAll("img.dsh-ig-img").length : -1)
              + " inOverlay=" + !!(mc && mc.closest && mc.closest(".dsh-ig-backdrop")));
          } catch (e) {}
        }
      }
      if (IG_DEBUG) {
        try { igDiag("allBlocks -> " + out.length + " block(s); total dsh-ig-img=" + imgs.length); } catch (e) {}
      }
      return out;
    }

    function anyBlockIn(mode) {
      var blocks = allBlocks();
      for (var i = 0; i < blocks.length; i++) {
        if (blockMode(blocks[i]) === mode) return true;
      }
      return false;
    }

    // ── Scroll anchoring around a mode switch ───────────────────────────────
    // Switching modes changes the height of the conversation, so a naive switch
    // leaves the reader looking past the image they were watching (expand puts
    // it above the viewport — "I have to scroll back up"). Capture the block
    // nearest the viewport centre before the switch and restore its on-screen
    // position afterwards.

    // Walking the ancestor chain with getComputedStyle forces a style resolve
    // per level per block — expensive enough to be felt, and unnecessary: we
    // only need the nearest scrollable ancestor, and the cached answer stays
    // valid for the lifetime of a conversation view.
    var cachedScrollParent = null;

    function scrollParentOf(el) {
      if (cachedScrollParent && cachedScrollParent.isConnected) return cachedScrollParent;
      cachedScrollParent = null;
      var p = el && el.parentElement;
      var steps = 0;
      while (p && steps++ < 20) {
        // scrollHeight > clientHeight is the cheap, style-free signal that this
        // element actually scrolls.
        if (p.scrollHeight > p.clientHeight + 4) {
          var oy = p.style && p.style.overflowY;
          if (oy === "auto" || oy === "scroll" || oy === "overlay" || !oy) {
            cachedScrollParent = p;
            return p;
          }
        }
        p = p.parentElement;
      }
      return null;
    }

    function captureScrollAnchor() {
      // v1.7.2: prefer a stable element.
      //
      // The old version only considered allBlocks(), whose elements ARE the ones
      // being hidden — collapsing them destroys the very anchor the restore step
      // needs. An image element is just as good a reference and survives the
      // hide (it keeps its position in the tree), so it is used when available.
      var vh = (typeof window !== "undefined" && window.innerHeight) ? window.innerHeight : 800;
      var cands = [];
      try {
        var imgs = document.querySelectorAll("img.dsh-ig-img");
        for (var k = 0; k < imgs.length; k++) {
          if (imgs[k].isConnected && !(imgs[k].closest && imgs[k].closest(".dsh-ig-backdrop"))) cands.push(imgs[k]);
        }
      } catch (e) {}
      if (!cands.length) {
        var blocks = allBlocks();
        if (!blocks.length) return null;
        cands = blocks;
      }
      var best = null;
      var bestDist = Infinity;
      for (var i = 0; i < cands.length; i++) {
        var r = cands[i].getBoundingClientRect();
        if (r.height === 0 && r.width === 0) continue;   // hidden already
        var mid = r.top + (r.bottom - r.top) / 2;
        var d = Math.abs(mid - vh / 2);
        if (d < bestDist) { bestDist = d; best = { el: cands[i], top: r.top }; }
      }
      return best;
    }

    // Deferred by one frame and executed at most once per switch: writing
    // scrollTop synchronously inside the same task as the class change is what
    // makes a virtual list thrash (relayout → remount → observer → again).
    var pendingAnchor = null;
    var anchorFrame = 0;

    function restoreScrollAnchor(anchor) {
      if (!anchor || !anchor.el || !anchor.el.isConnected) return;
      // v1.7.2 SAFETY: correct ONCE, deferred by a single frame.
      //
      // An earlier version re-applied the correction across twelve frames to
      // chase a moving layout, and that deadlocked the client: writing scrollTop
      // fires a scroll event, DSH's virtual list relayouts and remounts rows, the
      // MutationObserver sees the churn and re-applies the tile classes, which
      // changes the height again and asks for another correction. The user saw
      // the UI freeze on "expand after thumbnails".
      //
      // One deferred correction covers the ordinary case and cannot sustain that
      // feedback loop.
      var el = anchor.el;
      var want = anchor.top;
      var run = function () {
        try {
          if (!el || !el.isConnected) return;
          var delta = el.getBoundingClientRect().top - want;
          if (!isFinite(delta) || Math.abs(delta) < 1) return;
          var sc = scrollParentOf(el);
          if (sc) sc.scrollTop += delta;
        } catch (e) {}
      };
      if (typeof requestAnimationFrame === "function") requestAnimationFrame(run);
      else setTimeout(run, 16);
    }

    // Self-healing block lookup.
    //
    // Every switch action depends on image blocks still carrying our classes.
    // Any of these can invalidate that: React re-rendering a message and
    // dropping the classes, a hot reload where the new instance has not
    // re-scanned yet, a virtual list unmounting the visible range. When a
    // button finds nothing to act on, it re-scans first instead of silently
    // doing nothing — a switch that appears to be dead is worse than a slow one.
    function blocksForAction() {
      var blocks = allBlocks();
      if (blocks.length) return blocks;
      try { enhance(document.body); } catch (e) {}
      return allBlocks();
    }

    // Toggle every block: if any block is already in `mode`, go back to full
    // size; otherwise switch them all into `mode`.
    // Whatever the field currently shows is the truth before a layout pass.
    // Belt and braces for the case "typed 5, clicked 缩略图 immediately": the
    // switch's click can be handled before the field's change event lands.
    function syncColumnsFromField() {
      try {
        var inp = document.querySelector(".dsh-ig-cols-input");
        if (!inp) return;
        var v = parseInt(inp.value, 10);
        // v1.7.2: go through setTileColumns so the value is persisted AND any
        // tiles already on screen are resized. Assigning TILE_COLUMNS directly
        // left the field's number applied to nothing when the switch ran before
        // the field's own change event.
        if (isFinite(v) && v >= 1 && v <= 12 && v !== TILE_COLUMNS) setTileColumns(v);
      } catch (e) {}
    }

    function toggleAllBlocks(mode) {
      // v1.7.2 GLOBAL MODE.
      // The block-based path (blocksForAction → setBlockMode per block) only
      // reached images sitting under a container that messageContainer()
      // recognised. display_image rows qualify (they carry a
      // data-dsh-ig-toolrow container) but DSH-rendered markdown images do not,
      // so the thumbnail grid and the hide switch looked like they worked for
      // tool images only.
      //
      // Instead of guessing at container boundaries, operate on the images
      // themselves. Blocks are still used to decide the toggle direction and for
      // fold bookkeeping, but they no longer gate WHICH images are affected.
      var all = document.querySelectorAll("img.dsh-ig-img");
      if (!all.length) { igDiag("toggleAllBlocks(" + mode + "): no enhanced images"); return; }

      // v1.7.2: stop the observer reacting to the writes this pass is about to
      // make.
      //
      // Applying/removing tile classes on many nodes at once produces a mutation
      // storm; if the observer answers it, it re-applies exactly what the pass is
      // removing — a feedback loop that froze the UI on "expand after
      // thumbnails". The window is scaled to the work being done (plus a floor),
      // because a short fixed window expired while the browser was still
      // finishing a large relayout, and the loop restarted right after.
      suppressObserver(1200 + all.length * 60);

      var target = anyBlockIn(mode) ? "open" : mode;
      if (target === "thumb") syncColumnsFromField();
      var anchor = captureScrollAnchor();

      // Group images by their nearest message block when one exists, else fall
      // back to the image's own wrapper. Keeps a multi-image message collapsed
      // into ONE grid (the rebuildGrid path) while still covering images that
      // belong to no recognised block.
      var owners = [];
      for (var i = 0; i < all.length; i++) {
        var img = all[i];
        var owner = messageContainer(img);
        if (!owner || owner === document.body) owner = img.parentElement;
        if (!owner || owner === document.body) owner = img;
        if (owners.indexOf(owner) < 0) owners.push(owner);
      }

      // Record the mode on every image first so blockMode()/syncSwitchState()
      // read a consistent state afterwards.
      for (var j = 0; j < all.length; j++) {
        var k = srcKey(all[j]);
        if (target === "open") delete modeSrc[k];
        else modeSrc[k] = target;
      }

      // Apply per owner: this is what carries the HIDDEN class and the fold
      // bookkeeping. Grid creation is handled globally below instead, because a
      // block-scoped rebuild cannot see the case that matters here.
      for (var o = 0; o < owners.length; o++) {
        try { applyBlockMode(owners[o], target); } catch (e) {}
      }

      // v1.7.2: build the thumbnail grid from the whole image set.
      //
      // applyBlockMode() only rebuilds when ONE owner holds more than one image.
      // Body images arrive one per message, so every owner holds exactly one and
      // the ">1" test never passed — thumbnails did nothing for them. runGroups()
      // groups whatever is adjacent in the DOM regardless of who owns it, which
      // is the approach the plugin's development log records as the working
      // design ("物理重建网格… runGroups 相邻连续分组").
      //
      // This must run AFTER the per-owner pass so the hidden class is already in
      // place, and it touches only the pictures (a fresh container), never the
      // message row — which is why it cannot disturb the text layout.
      if (target === "thumb") {
        // v1.7.2 SAFETY: thumbnail mode is applied with CSS classes only.
        //
        // An earlier build moved the <img> elements into a container this module
        // created (rebuildGrid). That mutates the DOM underneath React, and DSH's
        // conversation slot then threw "[object DOMException]" in
        // 'conversation.chat.node' — after which the transcript rendered
        // incomplete (images and prose missing). Reparenting nodes React owns is
        // simply not safe here, so the grid is now expressed purely with classes
        // and inline styles on existing elements: nothing is moved or removed.
        try {
          for (var g = 0; g < all.length; g++) {
            var im = all[g];
            if (!im || !im.isConnected) continue;
            tickThumb(im);
          }
          // After every picture carries its tile class, promote rows that really
          // are pictures-only to a grid container. Doing it after the loop means
          // the wrappers already exist and can be validated as a group.
          markGridHosts();
          // v1.7.13: end each picture run so the prose that follows starts on a
          // fresh line at the left edge. Runs after markGridHosts so the tiles
          // already carry their wrappers.
          markRowClears();
        } catch (e) {}
      } else {
        // Leaving thumbnail mode: drop the tile styling from every image.
        try {
          clearGridHosts();
          for (var u = 0; u < all.length; u++) {
            untickThumb(all[u]);
          }
        } catch (e) {}
      }

      // Belt and braces: an image whose owner never received the class (shared
      // owner, skipped fold) still gets it on its own wrapper.
      for (var b = 0; b < all.length; b++) {
        var w = all[b].parentElement;
        if (w && w !== document.body) setClass(w, "dsh-ig-hidden-block", target === "hidden");
      }

      syncSwitchState();
      restoreScrollAnchor(anchor);
      igDiag("toggleAllBlocks(" + mode + "): target=" + target
        + " images=" + all.length + " owners=" + owners.length);
    }


    // Blocks ordered by their distance from the viewport centre.

    // ── The two switches next to the composer's access-mode control ─────────
    // ── The two switches next to the composer's access-mode control ─────────
    // Real buttons (not pseudo-elements) so they can live in the composer row.
    // The anchor is matched by aria-label, which the host builds from its own
    // i18n string ("访问模式，当前：…" / "Access mode, current: …"), so this
    // keeps working across CSS-module hash changes.

    var switchThumb = null;
    var switchHide = null;

    function accessModeButton() {
      var byAria = document.querySelector('button[aria-label*="访问模式"], button[aria-label*="Access mode"]');
      if (byAria) return byAria;
      // Fallback: any button in the composer whose text is a known preset label.
      var labels = ["完全权限", "工作区内修改", "仅可查看", "Full access", "Workspace Write", "Read Only"];
      var buttons = document.querySelectorAll("button");
      for (var i = 0; i < buttons.length; i++) {
        var txt = (buttons[i].textContent || "").trim();
        if (labels.indexOf(txt) >= 0) return buttons[i];
      }
      return null;
    }

    function makeSwitch(icon, label, title, onClick) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "dsh-ig-switch";
      b.title = title;
      b.setAttribute("aria-label", title);
      b.__dshClicks = 0;
      var ic = document.createElement("span");
      ic.className = "dsh-ig-switch-icon";
      ic.textContent = icon;
      var tx = document.createElement("span");
      tx.textContent = label;
      b.appendChild(ic);
      b.appendChild(tx);

      // Two activation paths on purpose.
      //
      // The host decorates the composer area with its own pointer handlers, and
      // a stopPropagation() up the tree can swallow the click before it reaches
      // a listener registered on this button — a button that then looks
      // completely dead. mousedown in the CAPTURE phase fires first, from the
      // outside in, so it cannot be pre-empted the same way.
      //
      // mousedown performs the action; click is only a fallback for the case
      // where no mousedown reached us at all. A time window (not a general
      // debounce) keeps one physical press from running twice without ever
      // Single plain click handler — the form that was verified working.
      // (A mousedown capture path plus a window-level delegate were added later
      // while chasing a failure that turned out to be "no images on screen";
      // they only added ways for the press to go wrong.)
      b.addEventListener("click", function (e) {
        try { e.preventDefault(); } catch (x) {}
        try { e.stopPropagation(); } catch (x) {}
        b.__dshClicks = (b.__dshClicks || 0) + 1;
        try {
          onClick();
        } catch (err) {
          try { console.warn("[image-gallery] switch action failed:", err && err.message); } catch (x) {}
        }
      });
      return b;
    }
    // A switch that throws is a switch that looks dead: the click handler stops
    // mid-way, nothing visible happens, and the user concludes the button is
    // A tiny number field for "how many thumbnails per row", sitting right next
    // to the thumbnail switch. Deliberately its own element with its own
    // listener — the switches' event handling is left completely alone.
    var columnsInput = null;

    function makeColumnsInput() {
      var wrap = document.createElement("span");
      wrap.className = "dsh-ig-cols";

      var lab = document.createElement("span");
      lab.className = "dsh-ig-cols-label";
      lab.textContent = "缩略图显示列数";

      var inp = document.createElement("input");
      inp.type = "number";
      inp.min = "1";
      inp.max = "12";
      inp.step = "1";
      inp.className = "dsh-ig-cols-input";
      inp.value = String(TILE_COLUMNS);
      inp.title = "缩略图显示列数（每行显示几张，1–12）。这里改的值会保存为默认值，下次启动仍用它；填完按回车或点别处生效";

      var commit = function () {
        var v = parseInt(inp.value, 10);
        if (!isFinite(v)) v = TILE_COLUMNS;
        v = Math.max(1, Math.min(12, v));
        inp.value = String(v);
        if (v !== TILE_COLUMNS) setTileColumns(v);
      };
      inp.addEventListener("change", commit);
      inp.addEventListener("blur", commit);
      // Live update too: typing a new number and then clicking the thumbnail
      // switch straight away used to apply the OLD column count, because
      // `change` only fires on blur and the switch's own click ran first.
      inp.addEventListener("input", function () {
        var v = parseInt(inp.value, 10);
        if (isFinite(v) && v >= 1 && v <= 12 && v !== TILE_COLUMNS) setTileColumns(v);
      });
      inp.addEventListener("keydown", function (e) {
        if (e.key === "Enter") { commit(); inp.blur(); }
        e.stopPropagation();          // never let the composer see typing
      });
      inp.addEventListener("mousedown", function (e) { e.stopPropagation(); });
      inp.addEventListener("click", function (e) { e.stopPropagation(); });

      wrap.appendChild(lab);
      wrap.appendChild(inp);
      columnsInput = wrap;
      return wrap;
    }

    // ── Toolbar in a popover ────────────────────────────────────────────────
    // Four controls in the composer row read as clutter. Following the pattern
    // used by dsh-model-fold: one compact trigger stays in the row, and the
    // controls live in a fixed-position panel that slides out on demand.
    //
    // The panel is our own node appended to <body>; the real controls are MOVED
    // into it (not duplicated), so there is still exactly one of each and every
    // existing behaviour keeps working untouched.
    var triggerBtn = null;
    var popover = null;
    var popoverOpen = false;

    function ensurePopover() {
      if (popover && document.body.contains(popover)) return popover;
      popover = document.createElement("div");
      popover.className = "dsh-ig-pop";
      // No role at creation. This panel is built during mount (the four real
      // controls are MOVED into it), yet the user may never open it. A
      // creation-time role="dialog" leaves it in `querySelectorAll('[role=
      // "dialog"]')` forever with only visibility:hidden — invisible to the
      // eye, fully visible to any "count the dialogs" guard. That is the same
      // failure the backdrop had: Agents AnyWhere's ✕ starts with
      // `if (…length > 1) return;`, so panel + its dialog = 2 and #root stays
      // inert. openPopover()/closePopover() own the attribute pair.
      popover.setAttribute("aria-label", "图片工具");
      // NO stopPropagation here. dsh-model-fold can get away with it because its
      // panel holds throwaway mirror elements it re-dispatches from; ours holds
      // the REAL controls, and a capture-phase stopPropagation on the panel
      // would stop every one of them from ever seeing a click. Outside-press
      // dismissal is handled by contains() checks instead (bindPopoverDismiss).
      document.body.appendChild(popover);
      return popover;
    }

    function openPopover() {
      var p = ensurePopover();
      if (!triggerBtn) return;
      // closePopover() strips role/aria-modal (so the resident node is never
      // counted as an open dialog), which means every open has to put them
      // back — otherwise the panel loses its a11y semantics from the 2nd open.
      p.setAttribute("role", "dialog");
      p.setAttribute("aria-modal", "true");
      // Render hidden first, measure, then place — otherwise the panel flashes
      // at the wrong spot for a frame.
      p.style.visibility = "hidden";
      p.classList.add("dsh-ig-pop-open");
      var r = triggerBtn.getBoundingClientRect();
      var pw = p.offsetWidth || 240;
      var ph = p.offsetHeight || 140;
      var left = Math.round(r.left);
      var top = Math.round(r.top - ph - 8);
      if (left + pw > window.innerWidth - 8) left = Math.max(8, window.innerWidth - pw - 8);
      if (left < 8) left = 8;
      if (top < 8) top = Math.round(r.bottom + 8);      // flip below if no room
      p.style.left = left + "px";
      p.style.top = top + "px";
      p.style.visibility = "";
      popoverOpen = true;
      if (triggerBtn.classList) triggerBtn.classList.add("dsh-ig-switch-on");
    }

    function closePopover() {
      if (!popover) return;
      popover.classList.remove("dsh-ig-pop-open");
      // Same as close(): a resident node must not keep claiming role=dialog,
      // or external "how many dialogs are open" logic counts it forever.
      popover.removeAttribute("role");
      popover.removeAttribute("aria-modal");
      popoverOpen = false;
      if (triggerBtn && triggerBtn.classList) triggerBtn.classList.remove("dsh-ig-switch-on");
    }

    function togglePopover() {
      if (popoverOpen) closePopover();
      else openPopover();
    }

    // Outside press / Escape closes it. Bound once per instance.
    function bindPopoverDismiss() {
      var onDown = function (e) {
        if (!popoverOpen) return;
        var t = e.target;
        if (popover && popover.contains && popover.contains(t)) return;
        if (triggerBtn && (t === triggerBtn || (triggerBtn.contains && triggerBtn.contains(t)))) return;
        closePopover();
      };
      var onKey = function (e) {
        if (popoverOpen && e.key === "Escape") closePopover();
      };
      try { document.addEventListener("mousedown", onDown, true); } catch (x) {}
      try { document.addEventListener("keydown", onKey, true); } catch (x) {}
    }

    function makeTrigger() {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "dsh-ig-switch dsh-ig-trigger";
      b.__dshClicks = 0;
      b.title = "对话图显控制：缩略图 / 隐藏 / 列数";
      b.setAttribute("aria-label", b.title);
      // No glyph. This button used to show 🖼, which renders as a framed picture
      // and reads like an image thumbnail rather than like this control; the
      // label alone says what it is.
      var tx = document.createElement("span");
      tx.className = "dsh-ig-trigger-text";
      tx.textContent = "对话图显控制";
      b.appendChild(tx);
      // Its own listener, independent of the switches' handling.
      b.addEventListener("click", function (e) {
        try { e.preventDefault(); } catch (x) {}
        try { e.stopPropagation(); } catch (x) {}
        b.__dshClicks = (b.__dshClicks || 0) + 1;
        togglePopover();
      });
      triggerBtn = b;
      return b;
    }

    // broken. Every action therefore runs inside a guard that reports the
    // failure to the console and then re-scans, so the button recovers by
    // itself instead of silently doing nothing forever.
    function guardAction(name, fn) {
      return function () {
        try {
          fn();
        } catch (err) {
          try {
            console.warn("[image-gallery] " + name + " failed:", err && err.message ? err.message : err);
          } catch (e) {}
          try {
            clearAllStyled();
            enhance(document.body);
          } catch (e2) {}
        }
      };
    }


    // Reflect the current conversation-wide state on the switches.
    //
    // Every DOM write here MUST be guarded by a value comparison. Assigning
    // textContent replaces a text node — that is a childList mutation, the
    // observer fires, enhance() calls back into this function, and an unguarded
    // write turns into an endless scan loop that freezes the page.
    function paintSwitch(btn, on, onIcon, offIcon, onLabel, offLabel) {
      if (!btn || btn.__dshPainted === on) return;
      btn.__dshPainted = on;
      btn.classList.toggle("dsh-ig-switch-on", on);
      var ic = btn.querySelector(".dsh-ig-switch-icon");
      if (ic && ic.textContent !== (on ? onIcon : offIcon)) ic.textContent = on ? onIcon : offIcon;
      var tx = btn.lastChild;
      var want = on ? onLabel : offLabel;
      if (tx && tx.textContent !== want) tx.textContent = want;
    }

    function syncSwitchState() {
      var thumbOn = anyBlockIn("thumb");
      var hideOn = anyBlockIn("hidden");
      paintSwitch(switchThumb, thumbOn, "▣", "▦", "展开", "缩略图");
      paintSwitch(switchHide, hideOn, "▣", "⊘", "展开", "隐藏");

      // Self-report in the tooltip. The single most expensive part of debugging
      // this from the outside was not knowing what the page actually saw, and
      // asking the user to open devtools every round. Hovering the button now
      // answers it. Keyed fields, not bare numbers — a run of digits is
      // ambiguous when it is read back to someone else.
      var blocks = allBlocks();
      var n = 0;
      for (var i = 0; i < blocks.length; i++) n += blockImages(blocks[i]).length;
      var firstBlock = "无";
      try {
        var probe = document.querySelector("img.dsh-ig-img");
        if (probe) {
          var mc0 = messageContainer(probe);
          firstBlock = mc0 ? (mc0.tagName + (mc0.className ? "." + String(mc0.className).split(" ")[0] : "")) : "null";
        }
      } catch (e) { firstBlock = "err"; }

      // What the browser actually computed for the thumbnail container. This is
      // the one fact that separates "our inline styles never landed" from "they
      // landed but the layout says otherwise", and it is cheap to read here
      // because this only runs when the tooltip is being rewritten.
      var gridInfo = "无容器";
      try {
        var th = document.querySelector(".dsh-ig-thumbs");
        if (th) {
          var gcs = window.getComputedStyle(th);
          var cols = gcs.gridTemplateColumns || "none";
          var nCols = cols === "none" ? 0 : cols.split(" ").length;
          gridInfo = gcs.display + "/" + nCols + "列/宽" + Math.round(th.clientWidth) +
            "/子" + th.children.length;
        }
      } catch (e) { gridInfo = "err"; }

      var diag = "［构建=" + BUILD +
        " 状态=" + (thumbOn ? "缩略" : hideOn ? "隐藏" : "展开") +
        " 列数=" + TILE_COLUMNS +
        // Spacer readout. 补 = how many filler boxes exist right now.
        //   组 n/m = m tile wrappers split into n runs (a run is a group that
        //           shares one parent). A run must hold >= 2 tiles to be filled.
        // If 补 stays 0 while tiles are not a multiple of 列数, this shows
        // whether the grouping or the filler maths is at fault — and it is
        // visible on hover, so no log file is needed.
        " 补=" + document.querySelectorAll("[data-dsh-ig-spacer]").length
          + "(tile" + (function () {
            try {
              var nl = document.querySelectorAll(".dsh-ig-tilewrap");
              var conn = 0;
              var parents = [];
              for (var q = 0; q < nl.length; q++) {
                if (!nl[q].isConnected) continue;
                conn++;
                if (parents.indexOf(nl[q].parentElement) < 0) parents.push(nl[q].parentElement);
              }
              var cols = Math.max(1, Math.min(12, TILE_COLUMNS || 3));
              var need = conn < 2 ? 0 : (conn % cols === 0 ? 0 : (cols - conn % cols));
              // 父N tells us how many DISTINCT parents the tile wrappers have.
              //   父1  -> all tiles share one parent: a filler can be a sibling,
              //           and the row is a single float flow.
              //   父>1 -> the tiles are spread over several parents; a filler next
              //           to one of them can never join the others' row.
              return conn + "需" + need + "父" + parents.length;
            } catch (e) { return "err"; }
          })() + ")" +
        " 网格=" + gridInfo +
        " 块数=" + blocks.length +
        " 块内图=" + n +
        " 已增强图=" + document.querySelectorAll("img.dsh-ig-img").length +
        " 页内img=" + document.querySelectorAll("img").length +
        " 首块容器=" + firstBlock +
        " 末扫=见" + scanStats.lastImages + "增" + scanStats.lastEnhanced + "跳" + scanStats.lastSkipped +
        (lastSkipReason ? "(" + lastSkipReason + ")" : "") +
        " 点按钮次数=缩" + (switchThumb && switchThumb.__dshClicks || 0) +
        "/隐" + (switchHide && switchHide.__dshClicks || 0) +
        "］";
      if (switchThumb) {
        var tb = switchThumb.title.replace(/［[^］]*］/g, "").trim();
        switchThumb.title = tb + " " + diag;
      }
      if (switchHide) {
        var hb = switchHide.title.replace(/［[^］]*］/g, "").trim();
        switchHide.title = hb + " " + diag;
      }
    }

    // Remove every switch this module ever put in the DOM, except the three
    // handed in. When React rebuilds the anchor node, `previousSibling ===
    // anchor` fails, we insert a fresh trio, and the old trio is still sitting
    // in the DOM — so the composer row grows one full set per re-render. The
    // count check below is what makes that impossible.
    function pruneSwitches(keepA, keepB, keepC) {
      var all = document.querySelectorAll(".dsh-ig-switch");
      var removed = 0;
      for (var i = 0; i < all.length; i++) {
        var s = all[i];
        if (s === keepA || s === keepB || s === keepC) continue;
        if (s.parentNode) { s.remove(); removed++; }
      }
      return removed;
    }

    // Throttle: re-asserting the composer row costs a document-wide query, and
    // the observer can fire dozens of times per second while the host streams a
    // reply. A quarter-second cadence is far faster than any human notices and
    // keeps that query off the hot path.
    var lastSwitchAssert = 0;
    var SWITCH_ASSERT_MS = 250;

    function ensureSwitches() {
      var now = Date.now();
      if (now - lastSwitchAssert < SWITCH_ASSERT_MS) return;
      lastSwitchAssert = now;
      try { ensureShotButton(); } catch (e) {}
      ensureSwitchesNow();
    }

    function ensureSwitchesNow() {
      // A hot reload leaves the previous module instance alive: its
      // MutationObserver keeps firing even though this module now owns the DOM.
      // Without this guard the two instances fight — each one prunes the
      // other's trio and re-inserts its own — and the composer row flickers
      // between three and six buttons. Only the newest instance may act.
      if (typeof window !== "undefined" && window.__dshIgInstance && window.__dshIgInstance !== INSTANCE_ID) return;
      var anchor = accessModeButton();
      var parent = anchor && (anchor.parentNode || anchor.parentElement);
      if (!anchor || !parent) return;

      // The row now carries ONE compact trigger; the four real controls live in
      // the popover. "In place" therefore means: our trigger sits right after
      // the access-mode control, and every control lives inside our popover.
      var pop = ensurePopover();
      var allSwitches = document.querySelectorAll(".dsh-ig-switch");
      var inPlace = triggerBtn && switchThumb && switchHide && columnsInput &&
        allSwitches.length === 4 &&
        triggerBtn.parentNode === parent && triggerBtn.previousSibling === anchor &&
        switchThumb.parentNode === pop && columnsInput.parentNode === pop &&
        switchHide.parentNode === pop.parentNode === pop;
      if (inPlace) {
        syncSwitchState();
        return;
      }

      // Clear anything stray (stale triggers, stale controls, stale popovers).
      var strays = document.querySelectorAll(".dsh-ig-switch");
      for (var st = 0; st < strays.length; st++) {
        var s = strays[st];
        if (s === triggerBtn || s === switchThumb || s === switchHide) continue;
        if (s.parentNode) s.remove();
      }
      var strayCols = document.querySelectorAll(".dsh-ig-cols");
      for (var sc = 0; sc < strayCols.length; sc++) {
        if (strayCols[sc] !== columnsInput && strayCols[sc].parentNode) strayCols[sc].remove();
      }
      var strayPops = document.querySelectorAll(".dsh-ig-pop");
      for (var sp = 0; sp < strayPops.length; sp++) {
        if (strayPops[sp] !== pop && strayPops[sp].parentNode) strayPops[sp].remove();
      }

      if (!switchThumb) {
        switchThumb = makeSwitch("▦", "缩略图", "把所有图片收成缩略图", guardAction("缩略图", function () {
          toggleAllBlocks("thumb");
        }));
        switchHide = makeSwitch("⊘", "隐藏", "把所有图片隐藏起来", guardAction("隐藏", function () {
          toggleAllBlocks("hidden");
        }));
        bindPopoverDismiss();
      }
      if (!columnsInput) makeColumnsInput();
      if (!triggerBtn) makeTrigger();

      // Controls live inside the popover, in order. insertBefore MOVES an
      // already-attached node, so this is safe on every pass.
      pop.appendChild(switchThumb);
      pop.appendChild(columnsInput);
      pop.appendChild(switchHide);
      // The single trigger stays in the composer row.
      parent.insertBefore(triggerBtn, anchor.nextSibling);
      syncSwitchState();
    }

    // Same reasoning as the switch assert: this walks every enhanced image in
    // the document, which is cheap once and wasteful at streaming frequency.
    // User-initiated calls pass force=true so a click is never delayed.
    var lastFoldSync = 0;
    var FOLD_SYNC_MS = 200;

    function syncFoldState(force) {
      var now = Date.now();
      if (!force && now - lastFoldSync < FOLD_SYNC_MS) return;
      lastFoldSync = now;
      var blocks = allBlocks();
      for (var i = 0; i < blocks.length; i++) {
        var mc = blocks[i];
        var n = String(blockImages(mc).length);
        if (mc.dataset.dshIgCount !== n) mc.dataset.dshIgCount = n;
        // Re-apply the user's choice onto whatever node React is showing now.
        applyBlockMode(mc, blockMode(mc));
      }
    }

    function bindClick(img) {
      if (ownedImages && ownedImages.has(img)) return;
      if (ownedImages) ownedImages.add(img);

      img.addEventListener("click", function (e) {
        // A listener left over from a previous hot-reloaded module must not
        // act on the same click.
        if (img.dataset.dshIgOwner !== OWNER) return;
        e.preventDefault();
        e.stopPropagation();
        var mc = messageContainer(img);
        // A hidden/thumbnail block returns to full size on the first click; the
        // next click opens the lightbox. An expanded block goes straight there.
        if (mc && blockMode(mc) !== "open") {
          // Expanding one block also changes the conversation height; keep the
          // reader's place so the image does not end up above the viewport.
          var anchor = captureScrollAnchor();
          setBlockMode(mc, "open");
          syncSwitchState();
          restoreScrollAnchor(anchor);
          return;
        }
        var g = groupFor(img);
        open(g.list, g.index);
      });
    }

    // Multi-image messages become a nine-grid: a message block containing
    // >= 2 enhanced images (each in its own wrapper, or as direct children)
    // gets a CSS-grid class. Image-only wrappers get display:contents so
    // their <img> becomes a grid item; every other child (text paragraphs,
    // headings) spans the full grid row, so "caption text + N charts" lays
    // out as text on top, tiles below. Class-only — no nodes are created,
    // moved or removed; if React re-renders and drops the classes, images
    // degrade gracefully to the capped inline style until re-applied.
    function hasOwnText(el) {
      var kids = el.childNodes;
      for (var i = 0; i < kids.length; i++) {
        if (kids[i].nodeType === 3 && kids[i].textContent && kids[i].textContent.trim()) return true;
      }
      return false;
    }

    function isImgWrapper(kid) {
      return kid.children && kid.children.length === 1 && kid.children[0].tagName === "IMG" &&
             String(kid.children[0].className).indexOf("dsh-ig-img") >= 0;
    }

    function isGalleryContainer(mc) {
      if (!mc || mc === document.body) return false;
      var kids = mc.children;
      if (!kids || kids.length < 2) return false;
      var imgCount = 0;
      for (var i = 0; i < kids.length; i++) {
        var kid = kids[i];
        if (kid.tagName === "IMG") {
          if (String(kid.className).indexOf("dsh-ig-img") >= 0) { imgCount++; continue; }
          return false;
        }
        if (kid.tagName === "BR") continue;
        if (isImgWrapper(kid)) { imgCount++; continue; }
        // v1.9.1 FIX ("auto 4-column grid + prose/table squeezed between the
        // images"): ANY other child — prose paragraphs, tables, headings,
        // blockquotes — means this container MIXES images with content. The old
        // loop just fell through for such children and classified the container
        // as a gallery anyway (imgCount >= 2), putting the WHOLE message row
        // into display:grid. With an ~826px row, repeat(auto-fill,
        // minmax(180px,1fr)) lays out exactly 4 columns, and children that
        // arrived after the gallery pass (the touched-gate stopped
        // applyGalleries from re-running, so they never got a dsh-ig-span)
        // became ordinary grid items squeezed into 180px tracks. Refuse the
        // classification instead: a mixed container must never become a grid.
        return false;
      }
      return imgCount >= 2;
    }

    function markGallery(mc, marked) {
      var kids = mc.children;
      for (var i = 0; i < kids.length; i++) {
        var kid = kids[i];
        if (kid.tagName === "IMG" || kid.tagName === "BR") continue;
        if (isImgWrapper(kid)) {
          if (marked && !kid.__dshPassMarked) { kid.classList.add("dsh-ig-pass"); kid.__dshPassMarked = true; }
          else if (!marked && kid.__dshPassMarked) { kid.classList.remove("dsh-ig-pass"); kid.__dshPassMarked = false; }
        } else if (marked && !kid.__dshSpanMarked) { kid.classList.add("dsh-ig-span"); kid.__dshSpanMarked = true; }
        else if (!marked && kid.__dshSpanMarked) { kid.classList.remove("dsh-ig-span"); kid.__dshSpanMarked = false; }
      }
    }

    var lastGallerySync = 0;
    var GALLERY_SYNC_MS = 150;
    function applyGalleries() {
      var _gnow = Date.now();
      if (_gnow - lastGallerySync < GALLERY_SYNC_MS) return;
      lastGallerySync = _gnow;
      var imgs = document.querySelectorAll("img.dsh-ig-img");
      var seen = [];
      for (var i = 0; i < imgs.length; i++) {
        var mc = messageContainer(imgs[i]);
        if (!mc || mc === document.body || seen.indexOf(mc) >= 0) continue;
        if (mc.closest && mc.closest(".dsh-ig-backdrop")) continue;
        seen.push(mc);
        if (isGalleryContainer(mc)) {
          if (!mc.__dshGalleryMarked) { mc.classList.add("dsh-ig-gallery"); mc.__dshGalleryMarked = true; }
          markGallery(mc, true);
        } else if (mc.__dshGalleryMarked) {
          markGallery(mc, false);
          mc.classList.remove("dsh-ig-gallery");
          mc.__dshGalleryMarked = false;
        }
      }
    }

    // Scan statistics for the switches' self-report tooltip. Diagnosing this
    // from the outside was guesswork otherwise.
    var scanStats = { lastImages: 0, lastEnhanced: 0, lastSkipped: 0, scans: 0 };

    function enhance(root) {
      if (!root || typeof root.querySelectorAll !== "function") return;
      if (root.closest && root.closest(".dsh-ig-backdrop")) return;
      var nodes;
      if (root instanceof HTMLImageElement) {
        nodes = [root];
      } else {
        nodes = Array.prototype.slice.call(root.querySelectorAll("img"));
      }
      var touched = false;
      var added = 0, skipped = 0;
      for (var i = 0; i < nodes.length; i++) {
        var img = nodes[i];
        if (!(img instanceof HTMLImageElement) || !isChatImage(img)) { skipped++; continue; }
        img.dataset.dshIgEnhanced = "true";
        img.dataset.dshIgOwner = OWNER;
        img.classList.add("dsh-ig-img");
        // Remember the local file behind this image, if there is one. The
        // lightbox copy-path / show-in-folder buttons read this (via
        // localAbsPath) instead of re-parsing the possibly-re-signed URL later.
        var absPath = absFromUrl(img.src);
        if (absPath) img.dataset.dshIgPath = absPath;
        bindClick(img);
        touched = true;
        added++;
      }
      scanStats.lastImages = nodes.length;
      scanStats.lastEnhanced = added;
      scanStats.lastSkipped = skipped;
      scanStats.scans++;
      // DIAGNOSTIC (built only when IG_DEBUG is on): what did this scan see, and
      // why were images rejected? Guarded here so the string work is skipped too.
      if (IG_DEBUG) {
        try {
          var rootDesc = (root === document.body) ? "BODY" : ((root.tagName || "?") + "." + String(root.className || "").split(" ")[0]);
          igDiag("enhance(" + rootDesc + "): nodes=" + nodes.length + " added=" + added + " skipped=" + skipped
            + (skipped > 0 ? " lastSkip=" + lastSkipReason : ""));
        } catch (e) {}
      }
      // Mode syncing must NOT be conditional on `touched`: the conversation is
      // a virtual list, so scrolling (e.g. after a jump) unmounts and remounts
      // message nodes. A remounted <img> is already owned by this module, so
      // isChatImage() skips it and `touched` stays false — yet its block still
      // needs to get the user's chosen mode applied. Only the (cheap) gallery
      // pass is gated on freshly enhanced images.
      //
      // v1.9.1: the gallery pass is NOT gated on `touched` either. During
      // streaming, images arrive before their captions/tables; the gallery
      // class landed at the "images only" moment and late-arriving children
      // never received the dsh-ig-span they needed, ending up as plain grid
      // items squeezed between the tiles. Recompute unconditionally — it is a
      // cheap pass over already-enhanced images.
      applyGalleries();
      syncFoldState();
      // 1.11.41 PERF: ensureSwitches() 自带 250ms 节流；原先是每轮 enhance 直接调
      // syncSwitchState()，而它每次都 allBlocks()+blockImages() 全量统计，观察回调
      // 高频触发时就是 35%~44% 单核的来源。改走带节流的入口即可。
      ensureSwitches();
      // 同一张图若既在工具卡又在正文：正文有则隐藏工具卡那张（用户要求）。
      // 1.11.34：这里原来对整页调用一次 suppressObserver(400)。而 enhance 自己写完
      // 类名后整段 400ms 内 MutationObserver 的回调都会被丢弃 —— 启动时上一次 enhance
      // 就压住之后 400ms 的新图，虚拟列表滚过去、流式新增的图全在窗外，于是「灯箱里
      // 只有先前渲染过的几张」。压制的目的只是躲开自己这批写类名，只压极短一瞬即可；
      // observe 回调里已经有 scanning / scanBudget / 12ms 观察节流三道兜底。真正成环时(去掉压制后
      // 探针里连 evaluate 都塞不进去)由回调入口的 3ms 观察节流兜底 —— 见该函数开头。
      if (typeof suppressToolDuplicates === "function") { suppressObserver(30); suppressToolDuplicates(); }
      // 1.11.37：本轮 enhance 已经改过若干 class/内联样式——告诉 observer 这 90ms 内
      // 的 attributes 型突变是本实例自写，不要回扫（否则就是 write→observe→scan 的环）。
      // 1.11.40 起 attributes 观察已移除，notifySelfDomWrite 不再需要（死代码）。
    }

    // Guards against the observer re-entering itself while we are mid-scan and
    // writing classes of our own.
    var scanning = false;

    // Circuit breaker state: a sliding one-second window of scan counts.
    var scanWindowStart = 0;
    var scanWindowCount = 0;
    var SCAN_BUDGET_PER_SECOND = 20;
    // 1.11.34 观察节流：两轮扫描的最小间隔(ms)与上次时间戳。防 write→observe→scan 闭环把一帧占满。
    var OBS_GATE_MS = 40;
    var lastScanAt = 0;

    // Returns false when the scan rate is impossible for genuine UI activity —
    // the signal of a feedback loop. Tripping it freezes our own scanning (the
    // page stays usable) and the window recovers on its own a second later.
    function scanBudget() {
      var now = Date.now();
      if (now - scanWindowStart > 1000) {
        scanWindowStart = now;
        scanWindowCount = 0;
      }
      scanWindowCount++;
      if (scanWindowCount > SCAN_BUDGET_PER_SECOND) {
        if (!scanBudgetTripped) {
          scanBudgetTripped = true;
          try {
            console.warn("[image-gallery] scan budget exceeded — pausing image scanning for 1s");
          } catch (e) {}
        }
        return false;
      }
      scanBudgetTripped = false;
      return true;
    }

    var scanBudgetTripped = false;

    // ── Screenshot capture (client side) ──────────────────────────────────
    // Pixels come from the host (/api/image-gallery/capture) because the
    // renderer is barred from getDisplayMedia. Here we draw the selection
    // overlay, crop with a canvas, and hand the PNG to the composer's own
    // paste intake — the exact path Ctrl+V uses, so attach/thumbnail/upload
    // all behave natively.
    var SHOT_API = "/api/image-gallery/capture";
    var shotBtn = null;
    var shotOverlay = null;
    var shotState = null;
    var shotContinuous = false;
    var shotReopenTimer = null;
    try { shotContinuous = localStorage.getItem("dsh-ig-shot-continuous") === "1"; } catch (e) {}

    function toastShot(m) {
      try { if (typeof showToast === "function") showToast(m); } catch (e) {}
    }
    function setShotContinuousK(v) {
      shotContinuous = !!v;
      try { localStorage.setItem("dsh-ig-shot-continuous", shotContinuous ? "1" : "0"); } catch (e) {}
    }


    function ensureShotStyles() {
      if (document.getElementById("dsh-ig-shot-style")) return;
      var css = [
        ".dsh-ig-shot{width:30px;height:30px;border:none;background:transparent;color:var(--dsw-alias-text-2,#5b6573);cursor:pointer;border-radius:8px;display:inline-flex;align-items:center;justify-content:center;margin:0 2px;padding:0;line-height:1;}",
        ".dsh-ig-shot:hover{background:var(--dsw-alias-fill-2,rgba(127,127,127,.14));}",
        ".dsh-ig-shot svg{width:18px;height:18px;display:block;}",
        ".dsh-ig-shotov{position:fixed;inset:0;z-index:2147483000;background:rgba(0,0,0,.35);cursor:crosshair;user-select:none;}",
        ".dsh-ig-shotov img{position:absolute;left:0;top:0;width:100%;height:100%;user-select:none;pointer-events:none;object-fit:fill;}",
        ".dsh-ig-shotbox{position:absolute;border:1px solid #2f7bff;background:rgba(47,123,255,.12);box-shadow:0 0 0 9999px rgba(0,0,0,.45);pointer-events:none;display:none;}",
        ".dsh-ig-shottools{position:fixed;display:flex;gap:6px;align-items:center;background:#1f2430;border:1px solid rgba(255,255,255,.18);border-radius:10px;padding:6px 8px;box-shadow:0 6px 24px rgba(0,0,0,.5);z-index:2147483001;}",
        ".dsh-ig-shottools button{border:none;border-radius:7px;background:rgba(255,255,255,.10);color:#fff;font-size:13px;padding:6px 10px;cursor:pointer;}",
        ".dsh-ig-shottools button:hover{background:rgba(255,255,255,.22);}",
        ".dsh-ig-shottools .ok{background:#2f7bff;}",
        ".dsh-ig-shottools .ok:hover{background:#3d88ff;}",
        ".dsh-ig-shotcont{font-size:12px;color:#cdd6e3;display:inline-flex;align-items:center;gap:4px;padding:0 4px;cursor:pointer;}",
        ".dsh-ig-shotov .dsh-ig-shotinfo{position:fixed;left:12px;bottom:12px;color:#dfe6f0;font-size:12px;background:rgba(0,0,0,.5);padding:4px 8px;border-radius:6px;}",
        ".dsh-ig-shotbar{position:fixed;right:12px;bottom:12px;display:flex;gap:8px;align-items:center;background:#1f2430;border:1px solid rgba(255,255,255,.18);border-radius:10px;padding:6px 10px;box-shadow:0 6px 24px rgba(0,0,0,.5);z-index:2147483002;cursor:default;}",
        ".dsh-ig-shotbar .end{border:none;border-radius:7px;background:#c8442f;color:#fff;font-size:12px;padding:5px 9px;cursor:pointer;}"
      ].join("\n");
      var st = document.createElement("style");
      st.id = "dsh-ig-shot-style";
      st.textContent = css;
      document.head.appendChild(st);
    }

    function shotIconSvg() {
      return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8V6a2 2 0 0 1 2-2h2"/><path d="M16 4h2a2 2 0 0 1 2 2v2"/><path d="M20 16v2a2 2 0 0 1-2 2h-2"/><path d="M8 20H6a2 2 0 0 1-2-2v-2"/><circle cx="12" cy="12" r="3"/></svg>';
    }

    function ensureShotButton() {
      ensureShotStyles();
      if (typeof window !== "undefined" && window.__dshIgInstance && window.__dshIgInstance !== INSTANCE_ID) return;
      var anchor = accessModeButton();
      var parent = anchor && (anchor.parentNode || anchor.parentElement);
      if (!anchor || !parent) return;
      if (shotBtn && shotBtn.parentNode === parent && shotBtn.nextSibling === anchor) return;
      if (!shotBtn) {
        shotBtn = document.createElement("button");
        shotBtn.type = "button";
        shotBtn.className = "dsh-ig-shot";
        shotBtn.title = "截图：单击框选 DSH 区域（可标注）/ 右键抓整窗 / Ctrl+Shift+X=框选 / Ctrl+Shift+Z=整窗 / Alt+单击=系统截图。截 DSH 以外或整屏请用系统截图。";
        shotBtn.setAttribute("aria-label", "截图");
        shotBtn.innerHTML = shotIconSvg();
        shotBtn.addEventListener("click", function (ev) {
          ev.preventDefault(); ev.stopPropagation();
          if (ev.altKey) { startSnip(); return; }
          startShotOpen("window");
        });
        shotBtn.addEventListener("contextmenu", function (ev) {
          ev.preventDefault(); ev.stopPropagation();
          wholeWindowShot();
        });
      }
      parent.insertBefore(shotBtn, anchor);
    }

    function startShotOpen(kind) {
      ensureShotStyles();
      fetch(SHOT_API + "?kind=" + encodeURIComponent(kind || "window"), { cache: "no-store" })
        .then(function (r) { return r.json(); })
        .then(function (j) {
          if (!j || !j.ok || !j.dataUrl) { toastShot("截图失败：" + ((j && j.error) || "无返回")); return; }
          openShotOverlay(j.dataUrl);
        })
        .catch(function (e) { toastShot("截图请求失败：" + (e && e.message ? e.message : e)); });
    }

    function wholeWindowShot() {
      ensureShotStyles();
      fetch(SHOT_API + "?kind=window", { cache: "no-store" })
        .then(function (r) { return r.json(); })
        .then(function (j) {
          if (!j || !j.ok || !j.dataUrl) { toastShot("截图失败：" + ((j && j.error) || "无返回")); return; }
          return fetch(j.dataUrl).then(function (rr) { return rr.blob(); }).then(function (blob) {
            var file = new File([blob], "shot-" + Date.now() + ".png", { type: "image/png" });
            injectShotFiles([file]);
            toastShot("已放入输入框");
            if (shotContinuous) setTimeout(function () { startShotOpen("window"); }, 350);
          });
        })
        .catch(function (e) { toastShot("整窗截图失败：" + (e && e.message ? e.message : e)); });
    }

    function dataUrlToFile(dataUrl, name, cb) {
      try {
        var s = String(dataUrl || "");
        var comma = s.indexOf(",");
        if (comma < 0) { toastShot("截图数据无效"); return; }
        var mime = (/data:([^;]+)/.exec(s.slice(0, comma)) || [])[1] || "image/png";
        var bin = atob(s.slice(comma + 1));
        var arr = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        cb(new File([arr], name, { type: mime }));
      } catch (e) { toastShot("截图数据无效"); }
    }

    // 系统级截图：调 Windows 自带截图（ms-screenclip:），能框选任意应用/窗口，
    // 完成后 PNG 在剪贴板，宿主取回交给输入框。DSH 不在前台也能用全局热键。
    var snipBusy = false;
    function startSnip() {
      if (snipBusy) return;
      snipBusy = true;
      toastShot("已打开系统截图：框选任意窗口，完成后自动进输入框");
      fetch(SHOT_API + "/snip", { cache: "no-store" })
        .then(function (r) { return r.json(); })
        .then(function (j) {
          snipBusy = false;
          if (!j || !j.ok || !j.dataUrl) { toastShot("系统截图未完成：" + ((j && j.error) || "已取消")); return; }
          dataUrlToFile(j.dataUrl, "shot-" + Date.now() + ".png", function (f) {
            injectShotFiles([f]);
            toastShot("截图已放入输入框");
            if (shotContinuous) setTimeout(function () { startSnip(); }, 700);
          });
        })
        .catch(function (e) { snipBusy = false; toastShot("系统截图失败：" + (e && e.message ? e.message : e)); });
    }

    function paintBox(st) {
      if (!st.sel) { st.box.style.display = "none"; return; }
      st.box.style.display = "block";
      st.box.style.left = st.sel.x + "px";
      st.box.style.top = st.sel.y + "px";
      st.box.style.width = st.sel.w + "px";
      st.box.style.height = st.sel.h + "px";
      if (st.tools && st.tools.parentNode) st.tools.parentNode.removeChild(st.tools);
      st.tools = null;
    }

    function openShotOverlay(dataUrl) {
      closeShotOverlay();
      var ov = document.createElement("div");
      ov.className = "dsh-ig-shotov";
      var img = document.createElement("img");
      img.src = dataUrl; img.alt = "";
      ov.appendChild(img);
      var box = document.createElement("div"); box.className = "dsh-ig-shotbox";
      ov.appendChild(box);
      var info = document.createElement("div"); info.className = "dsh-ig-shotinfo";
      info.textContent = shotContinuous ? "连续截图进行中 · 拖动框选 DSH 界面区域，Esc 直接结束连续" : "拖动框选 DSH 界面区域（Esc 取消）";
      ov.appendChild(info);
      document.body.appendChild(ov);
      shotOverlay = ov;
      var st = { ov: ov, img: img, box: box, start: null, sel: null, dragging: false, tools: null, bar: null };
      shotState = st;
      // Persistent bottom-right controls: the continuous switch is always
      // reachable here, no matter whether a selection has been made — so you
      // can turn continuous OFF at any time without taking another shot.
      var bar = document.createElement("div"); bar.className = "dsh-ig-shotbar";
      var cb2 = document.createElement("input"); cb2.type = "checkbox"; cb2.checked = shotContinuous;
      var lab2 = document.createElement("label"); lab2.className = "dsh-ig-shotcont";
      lab2.appendChild(cb2); lab2.appendChild(document.createTextNode("连续截图"));
      var endBtn = document.createElement("button"); endBtn.className = "end"; endBtn.type = "button";
      endBtn.textContent = "结束连续"; endBtn.style.display = shotContinuous ? "inline-block" : "none";
      cb2.addEventListener("change", function () {
        setShotContinuousK(cb2.checked);
        endBtn.style.display = cb2.checked ? "inline-block" : "none";
      });
      endBtn.addEventListener("click", function () { stopContinuousShot(); });
      bar.appendChild(lab2); bar.appendChild(endBtn);
      ov.appendChild(bar);
      st.bar = bar;
      function rectFrom(e) {
        var r = ov.getBoundingClientRect();
        var x = Math.min(Math.max(e.clientX - r.left, 0), r.width);
        var y = Math.min(Math.max(e.clientY - r.top, 0), r.height);
        return { x: x, y: y };
      }
      ov.addEventListener("mousedown", function (e) {
        if (e.button !== 0) return;
        if (st.canvasEl) return;
        if (e.target && e.target.closest && e.target.closest(".dsh-ig-shottools, .dsh-ig-shotbar")) return;
        st.dragging = true; st.start = rectFrom(e);
        st.sel = { x: st.start.x, y: st.start.y, w: 0, h: 0 };
        paintBox(st);
      });
      ov.addEventListener("mousemove", function (e) {
        if (!st.dragging) return;
        var p = rectFrom(e);
        var x = Math.min(st.start.x, p.x), y = Math.min(st.start.y, p.y);
        st.sel = { x: x, y: y, w: Math.abs(p.x - st.start.x), h: Math.abs(p.y - st.start.y) };
        paintBox(st);
      });
      function up() {
        if (!st.dragging) return;
        st.dragging = false;
        if (!st.sel || st.sel.w < 4 || st.sel.h < 4) { st.sel = null; st.box.style.display = "none"; return; }
        showShotTools(st);
      }
      st._up = up;
      window.addEventListener("mouseup", up);
    }

    // ---- 标注（annotation）辅助 ----
    // 选好区域后在选区上盖一张 canvas，用箭头/矩形/画笔/序号在图上标记，
    // 完成时把标注烧录进最终 PNG，AI 就能"看懂"你在指哪里。
    function _annCanvas(st) {
      var img = st.img, rect = img.getBoundingClientRect();
      var sx = img.naturalWidth / rect.width, sy = img.naturalHeight / rect.height;
      var cw = Math.max(1, Math.round(st.sel.w * sx)), ch = Math.max(1, Math.round(st.sel.h * sy));
      var cv = document.createElement("canvas");
      cv.className = "dsh-ig-shotcanvas";
      cv.width = cw; cv.height = ch;
      cv.style.position = "absolute";
      cv.style.left = st.sel.x + "px"; cv.style.top = st.sel.y + "px";
      cv.style.width = st.sel.w + "px"; cv.style.height = st.sel.h + "px";
      cv.style.cursor = "crosshair"; cv.style.touchAction = "none"; cv.style.zIndex = "2147483001";
      st.ov.appendChild(cv);
      return cv;
    }
    function _annPos(cv, e) {
      var r = cv.getBoundingClientRect();
      return { x: (e.clientX - r.left) * (cv.width / r.width), y: (e.clientY - r.top) * (cv.height / r.height) };
    }
    function _annDraw(ctx, s) {
      ctx.save();
      ctx.strokeStyle = s.color || "#ff3b30"; ctx.fillStyle = s.color || "#ff3b30";
      ctx.lineWidth = Math.max(2, Math.round(ctx.canvas.width / 500 * 3));
      ctx.lineCap = "round"; ctx.lineJoin = "round";
      if (s.type === "rect") {
        ctx.strokeRect(Math.min(s.x1, s.x2), Math.min(s.y1, s.y2), Math.abs(s.x2 - s.x1), Math.abs(s.y2 - s.y1));
      } else if (s.type === "arrow") {
        var x1 = s.x1, y1 = s.y1, x2 = s.x2, y2 = s.y2;
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
        var a = Math.atan2(y2 - y1, x2 - x1), L = Math.max(12, ctx.lineWidth * 4);
        ctx.beginPath(); ctx.moveTo(x2, y2);
        ctx.lineTo(x2 - L * Math.cos(a - 0.45), y2 - L * Math.sin(a - 0.45));
        ctx.lineTo(x2 - L * Math.cos(a + 0.45), y2 - L * Math.sin(a + 0.45));
        ctx.closePath(); ctx.fill();
      } else if (s.type === "pen") {
        ctx.beginPath();
        for (var i = 0; i < s.points.length; i++) { var p = s.points[i]; if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y); }
        ctx.stroke();
      } else if (s.type === "num") {
        var R = Math.max(12, ctx.lineWidth * 5);
        ctx.beginPath(); ctx.arc(s.x, s.y, R, 0, Math.PI * 2); ctx.fillStyle = s.color || "#ff3b30"; ctx.fill();
        ctx.fillStyle = "#fff"; ctx.font = "bold " + Math.round(R * 1.2) + "px sans-serif";
        ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(String(s.n), s.x, s.y + 1);
      }
      ctx.restore();
    }
    function _annRedraw(st) {
      var a = st.ann; if (!a) return;
      a.ctx.clearRect(0, 0, a.canvas.width, a.canvas.height);
      for (var i = 0; i < a.shapes.length; i++) _annDraw(a.ctx, a.shapes[i]);
      if (a.cur) _annDraw(a.ctx, a.cur);
    }

    function showShotTools(st) {
      if (st.tools && st.tools.parentNode) st.tools.parentNode.removeChild(st.tools);
      // 在选区上盖标注画布（只建一次）
      if (!st.canvasEl) {
        var cv = _annCanvas(st); st.canvasEl = cv;
        st.ann = { canvas: cv, ctx: cv.getContext("2d"), shapes: [], cur: null, drawing: false, tool: "arrow", color: "#ff3b30", num: 0 };
        cv.addEventListener("mousedown", function (e) {
          if (e.button !== 0) return; e.preventDefault();
          var a = st.ann, p = _annPos(cv, e);
          if (a.tool === "num") { a.shapes.push({ type: "num", x: p.x, y: p.y, n: ++a.num, color: a.color }); _annRedraw(st); return; }
          a.cur = { type: a.tool, x1: p.x, y1: p.y, x2: p.x, y2: p.y, color: a.color, points: [{ x: p.x, y: p.y }] };
          a.drawing = true; _annRedraw(st);
        });
        cv.addEventListener("mousemove", function (e) {
          var a = st.ann; if (!a.drawing || !a.cur) return;
          var p = _annPos(cv, e); a.cur.x2 = p.x; a.cur.y2 = p.y;
          if (a.tool === "pen") a.cur.points.push({ x: p.x, y: p.y });
          _annRedraw(st);
        });
        var upA = function () { var a = st.ann; if (a && a.drawing && a.cur) { a.shapes.push(a.cur); a.cur = null; a.drawing = false; _annRedraw(st); } };
        cv.addEventListener("mouseup", upA);
        cv.addEventListener("mouseleave", upA);
      }
      var bar = document.createElement("div");
      bar.className = "dsh-ig-shottools dsh-ig-annobar";
      var toolBtns = [];
      function setTool(n) { st.ann.tool = n; for (var i = 0; i < toolBtns.length; i++) toolBtns[i].btn.style.background = (toolBtns[i].name === n) ? "#2f7bff" : ""; }
      function mk(label, title, name) {
        var b = document.createElement("button"); b.type = "button"; b.textContent = label; b.title = title;
        b.addEventListener("click", function () { setTool(name); });
        toolBtns.push({ btn: b, name: name }); bar.appendChild(b); return b;
      }
      mk("↖", "箭头", "arrow"); mk("▭", "矩形", "rect"); mk("✎", "画笔", "pen"); mk("①", "序号", "num");
      var undo = document.createElement("button"); undo.type = "button"; undo.textContent = "↶"; undo.title = "撤销";
      undo.addEventListener("click", function () { if (st.ann.shapes.length) { st.ann.shapes.pop(); _annRedraw(st); } }); bar.appendChild(undo);
      var clr = document.createElement("button"); clr.type = "button"; clr.textContent = "⌫"; clr.title = "清空标记";
      clr.addEventListener("click", function () { st.ann.shapes = []; st.ann.num = 0; _annRedraw(st); }); bar.appendChild(clr);
      var sep1 = document.createElement("span"); sep1.style.cssText = "width:1px;height:18px;background:rgba(255,255,255,.2);margin:0 2px;display:inline-block;"; bar.appendChild(sep1);
      var colors = ["#ff3b30", "#2f7bff", "#ffd60a", "#34c759"], dots = [];
      function mkd(hex) {
        var d = document.createElement("span");
        d.style.cssText = "width:16px;height:16px;border-radius:50%;display:inline-block;cursor:pointer;border:1px solid rgba(255,255,255,.6);background:" + hex;
        if (st.ann.color === hex) d.style.outline = "2px solid #fff";
        d.addEventListener("click", function () { st.ann.color = hex; for (var i = 0; i < dots.length; i++) dots[i].el.style.outline = ""; d.style.outline = "2px solid #fff"; });
        dots.push({ el: d, hex: hex }); bar.appendChild(d); return d;
      }
      for (var ci = 0; ci < colors.length; ci++) mkd(colors[ci]);
      var sep2 = document.createElement("span"); sep2.style.cssText = sep1.style.cssText; bar.appendChild(sep2);
      var cancel = document.createElement("button"); cancel.type = "button"; cancel.textContent = "取消";
      cancel.addEventListener("click", function () { closeShotOverlay(); }); bar.appendChild(cancel);
      // 连续开关同时放回选区工具条（1.10.1 只放在右下角，用户选完区后看不到，像"开关没了"）
      var cont = document.createElement("label"); cont.className = "dsh-ig-shotcont";
      var cbc = document.createElement("input"); cbc.type = "checkbox"; cbc.checked = shotContinuous;
      cont.appendChild(cbc); cont.appendChild(document.createTextNode("连续截图"));
      cbc.addEventListener("change", function () { setShotContinuousK(cbc.checked); }); bar.appendChild(cont);
      var ok = document.createElement("button"); ok.className = "ok"; ok.type = "button"; ok.textContent = "完成";
      ok.addEventListener("click", function () { confirmShot(st); }); bar.appendChild(ok);
      document.body.appendChild(bar); st.tools = bar;
      var bx = st.box.getBoundingClientRect();
      var top = (bx.bottom + 54 > window.innerHeight) ? (bx.top - 46) : (bx.bottom + 8);
      var left = Math.min(Math.max(bx.left, 8), Math.max(8, window.innerWidth - 580));
      bar.style.left = left + "px"; bar.style.top = Math.max(8, top) + "px";
    }

    function confirmShot(st) {
      if (!st.sel || st.sel.w < 4 || st.sel.h < 4) { toastShot("请先框选区域"); return; }
      var img = st.img, rect = img.getBoundingClientRect();
      var sx = img.naturalWidth / rect.width, sy = img.naturalHeight / rect.height;
      var cx = st.sel.x * sx, cy = st.sel.y * sy, cw = st.sel.w * sx, ch = st.sel.h * sy;
      var canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(cw)); canvas.height = Math.max(1, Math.round(ch));
      var g = canvas.getContext("2d");
      try { g.drawImage(img, cx, cy, cw, ch, 0, 0, canvas.width, canvas.height); }
      catch (e) { toastShot("裁剪失败：" + (e && e.message ? e.message : e)); return; }
      // 把标注画布烧录进最终图（标注坐标即自然裁剪像素，1:1 贴合）
      if (st.ann && st.ann.canvas) { try { g.drawImage(st.ann.canvas, 0, 0, canvas.width, canvas.height); } catch (eAnn) {} }
      canvas.toBlob(function (blob) {
        if (!blob) { toastShot("裁剪失败"); return; }
        var file = new File([blob], "shot-" + Date.now() + ".png", { type: "image/png" });
        closeShotOverlay();
        injectShotFiles([file]);
        toastShot("已放入输入框");
        if (shotContinuous) {
          shotReopenTimer = setTimeout(function () {
            shotReopenTimer = null;
            if (shotContinuous) startShotOpen("window");
          }, 350);
        }
      }, "image/png");
    }

    function injectShotFiles(files) {
      try {
        var dt = new DataTransfer();
        for (var i = 0; i < files.length; i++) dt.items.add(files[i]);
        var ev = new ClipboardEvent("paste", { bubbles: true, cancelable: true });
        try { Object.defineProperty(ev, "clipboardData", { value: dt }); } catch (e1) { try { ev.clipboardData = dt; } catch (e2) {} }
        document.body.dispatchEvent(ev);
      } catch (e) { toastShot("注入失败：" + (e && e.message ? e.message : e)); }
    }

    function closeShotOverlay() {
      if (shotState && shotState._up) { try { window.removeEventListener("mouseup", shotState._up); } catch (e) {} }
      if (shotState && shotState.tools && shotState.tools.parentNode) shotState.tools.parentNode.removeChild(shotState.tools);
      if (shotOverlay && shotOverlay.parentNode) shotOverlay.parentNode.removeChild(shotOverlay);
      var bars = document.querySelectorAll(".dsh-ig-shottools, .dsh-ig-shotbar");
      for (var i = 0; i < bars.length; i++) { if (bars[i].parentNode) bars[i].parentNode.removeChild(bars[i]); }
      shotOverlay = null; shotState = null;
    }

    // Turn continuous OFF and close the current capture — reachable from the
    // "结束连续" button and from Escape, so the user never has to shoot another
    // frame just to reach the switch. Cancels a pending auto-reopen as well.
    function stopContinuousShot() {
      setShotContinuousK(false);
      if (shotReopenTimer) { clearTimeout(shotReopenTimer); shotReopenTimer = null; }
      closeShotOverlay();
      toastShot("已结束连续截图");
    }

    // 只保留 Ctrl+Shift+X/Z/C 三个组合键（整窗 1.11.33 由 D 改 Z，避让 Web Free 冲突）；已按要求移除"左右 Ctrl 一起按"（不管用）。
    function onShotKey(e) {
      if (e.metaKey) return;
      var k = (e.key || "").toLowerCase();
      if (e.ctrlKey && e.shiftKey && !e.altKey) {
        if (k === "c") { e.preventDefault(); startSnip(); return; }
        if (k === "z") { e.preventDefault(); wholeWindowShot(); return; }
        if (k === "x") { e.preventDefault(); startShotOpen("window"); return; }
      }
    }
    function onShotKeyUp(e) {}
    function _shotResetKeys() {}

    // 兜底：document 级捕获阶段拦截对话区图片点击。
    //
    // 起因（2026-12-15 用户反馈）：点击图片偶尔打开的是宿主自带的图片预览，
    // 要关掉再点一次才进灯箱。根因是宿主 React 重渲染消息会把图片节点换成
    // 新的 DOM 节点，旧节点上的 click 监听随旧节点销毁，新节点在 enhance 扫到
    // 之前（或被 ownedImages 判成「已绑过」）没有 click 监听 → 点击穿透到宿主。
    // 这里在捕获阶段把点击接住：任何对话区图片（含刚被换的新节点）先展开折叠
    // 块，再直接 groupFor → open，原生预览永远抢不到。
    function bindGlobalImageClickFallback() {
      if (window.__dshIgGlobalClickBound) return;
      window.__dshIgGlobalClickBound = true;
      document.addEventListener("click", function (e) {
        if (e.defaultPrevented) return;
        var t = e.target;
        if (!t || t.tagName !== "IMG") return;
        if (window.__dshIgInstance !== INSTANCE_ID) return;
        if (t.closest && t.closest(".dsh-ig-backdrop")) return;
        // 只接管对话区图片：已增强的（dsh-ig-img）或用户上传区里的。
        // 注意：React 重渲染可能把 class 抹掉（图片仍在对话正文里），此时若只认
        // dsh-ig-img / [data-message-attachments] 就会漏掉 → 原生预览接管 → 出现
        // 「有时点开不是灯箱、多试几次又好了」。所以再加一道 isInConversation 判据：
        // 只要图片在对话消息容器里（非头像/侧栏/工具栏），照样接管进灯箱。
        var isChat = t.classList.contains("dsh-ig-img") ||
          (t.closest && t.closest("[data-message-attachments]"));
        if (!isChat) { try { isChat = isInConversation(t); } catch (e) {} }
        if (!isChat) return;
        // 灯箱、截图浮层打开时不接管
        if (backdrop && backdrop.classList.contains("dsh-ig-open")) return;
        e.preventDefault();
        e.stopPropagation();
        var mc = messageContainer(t);
        if (mc && blockMode(mc) !== "open") {
          var anchor = captureScrollAnchor();
          setBlockMode(mc, "open");
          syncSwitchState();
          restoreScrollAnchor(anchor);
          return;
        }
        var g = groupFor(t);
        if (g.list.length) open(g.list, g.index);
      }, true);
    }

    function startObserver() {
      // Claim ownership first: any instance that already ran (a previous hot
      // reload) sees a different id from now on and stops touching the DOM.
      try { window.__dshIgInstance = INSTANCE_ID; } catch (e) {}

      // Install the stylesheet up front: the switches and the thumbnail strip
      // are pure CSS, so waiting for the first lightbox open would leave them
      // unstyled for anyone who has not clicked an image yet.
      injectStyles();
      // 捕获阶段兜底：React 重渲染换掉图片节点时也不漏点。
      bindGlobalImageClickFallback();

      // Restore the user's columns-per-row preference before anything renders.
      loadTileColumns();

      // Sweep away whatever a previous instance left behind, so a reload starts
      // from a clean row instead of stacking a second trio onto the first.
      var stale = document.querySelectorAll(".dsh-ig-switch");
      for (var s = 0; s < stale.length; s++) {
        if (stale[s].parentNode) stale[s].remove();
      }
      switchThumb = switchHide = null;

      enhance(document.body);
      ensureSwitches();
      try { ensureShotButton(); } catch (e) {}
      try {
        if (typeof window !== "undefined" && !window.__dshIgShotKeyBound) {
          window.__dshIgShotKeyBound = true;
          window.addEventListener("keydown", onShotKey, true);
          window.addEventListener("keyup", onShotKeyUp, true);
          window.addEventListener("blur", _shotResetKeys, true);
          document.addEventListener("visibilitychange", function () { if (document.hidden) _shotResetKeys(); }, true);
          // 全局热键（宿主侧 Ctrl+Shift+C）截完后回调这里，把结果取回并注入
          window.__dshIgInjectShot = function () {
            fetch(SHOT_API + "/snip/result?t=" + Date.now(), { cache: "no-store" })
              .then(function (r) { if (!r.ok) throw new Error("no result"); return r.blob(); })
              .then(function (b) {
                injectShotFiles([new File([b], "shot-" + Date.now() + ".png", { type: "image/png" })]);
                toastShot("截图已放入输入框");
              })
              .catch(function () { toastShot("截图回传失败"); });
          };
          document.addEventListener("keydown", function (e) {
            if (e.key !== "Escape") return;
            if (shotOverlay) {
              e.preventDefault();
              if (shotContinuous) stopContinuousShot(); else closeShotOverlay();
            } else if (shotContinuous) {
              e.preventDefault();
              stopContinuousShot();
            }
          }, true);
          // 系统 / QQ / 微信 / PrintScreen 等任意截图 → 剪贴板出现新图时宿主推过来，
          // 这里自动把这张图作为「新的一张」追加进输入框（不替换），连续截图天然成立。
          if (!window.__dshIgClipBound) {
            window.__dshIgClipBound = true;
            window.addEventListener("dsh-ig-clip-image", function (ev) {
              try {
                if (localStorage.getItem("dsh-ig-clip-auto") === "0") return;
                var d = ev && ev.detail;
                var url = d && d.dataUrl;
                if (!url) return;
                dataUrlToFile(url, "clip-" + Date.now() + ".png", function (f) {
                  injectShotFiles([f]);
                  toastShot("已添加剪贴板截图");
                });
              } catch (e) {}
            }, false);
          }
        }
      } catch (e) {}

      // v1.7.2 BUG FIX: safety-net sweep.
      // React sometimes inserts a container and its <img> in a way that never
      // surfaces the image as an observable mutation, or re-parents it after we
      // already scanned. Without this the image stays un-classed forever, so every
      // switch that consults allBlocks() silently ignores it. isChatImage() makes
      // a sweep over already-owned images a no-op, so each tick costs one
      // querySelectorAll.
      try {
        if (window.__dshIgSweepTimer) clearInterval(window.__dshIgSweepTimer);
        window.__dshIgSweepTimer = setInterval(function () {
          try {
            if (window.__dshIgInstance !== INSTANCE_ID) {
              clearInterval(window.__dshIgSweepTimer);
              return;
            }
            // v1.7.2: never sweep while a switch pass is writing.
            if (observerSuppressed()) return;
            var all = document.querySelectorAll("img");
            var pending = 0;
            for (var i = 0; i < all.length; i++) {
              if (!all[i].classList.contains("dsh-ig-img") && isChatImage(all[i])) { pending++; break; }
            }
            if (pending) { enhance(document.body); ensureSwitches(); }
          } catch (e) {}
        }, 3000);
      } catch (e) {}

      var observer = new MutationObserver(function (mutations) {
        // 1.11.34 观察节流防成环：扫描不重入，但每轮 end→next callback 之间
        // 需要让浏览器喘口气；否则 write→observe→scan→write 的闭环会把一帧占满。
        // 12ms 的节流对真实 UI 的 DOM 变化（图片出现/卸载）没有感观影响（图在 DOM 里
        // 后最多晚 12ms 被增强），却把环路压到 ≤83 次/秒 —— 不过 60/s 的 scanBudget 会接住。
                // 1.11.34 OBS_GATE_MS 观察节流：一轮 end→下一轮之间让出主线程，避免 write→observe→scan 的闭环把一帧占满。对真实 DOM 变化无感观影响（图上屏最多推迟 12ms）。
// A superseded instance must not merely stay silent — it must get out of
        // the way entirely. Every extra live observer is called on every DOM
        // mutation forever, and a handful of them is enough to make the client
        // feel sluggish.
        if (window.__dshIgInstance !== INSTANCE_ID) {
          try { observer.disconnect(); } catch (e) {}
          return;
        }
        // 1.11.40：observer 只观察 childList，写 class 永远不会再触发回调，
        // 所以 1.11.37 那段「丢弃自写 attributes 突变」的静默块整体删除
        //（它只为 attributes 分支服务，留着反而会吞掉真实变动）。
        // 观察节流：本轮到头后给浏览器一个短窗口。被 gate 弹回这一批不作重放，
        // 但不会被「丢」——3s 一次的后台 sweep 会把任何仍未处理的图片补上。
        if (Date.now() - lastScanAt < OBS_GATE_MS) return;
        // v1.7.2: a switch pass is writing classes right now. Answering those
        // writes immediately re-applied what the pass was removing, so hold off
        // until the pass has settled.
        if (observerSuppressed()) return;
        // Re-entrancy guard: our own DOM writes can queue further mutations, and
        // an unguarded handler would recurse through enhance() forever.
        if (scanning) return;
        // Circuit breaker. Whatever the cause (a feedback loop we have not
        // thought of, a pathological host re-render), a page that scans without
        // end is a frozen page. If scans arrive far faster than any real UI can
        // produce them, stop scanning for a while instead of taking the renderer
        // down with us.
        if (!scanBudget()) return;
        scanning = true;
        try {
          var sawComposer = false;
          var roots = [];
          for (var m = 0; m < mutations.length; m++) {
            var mutation = mutations[m];

            for (var n = 0; n < mutation.addedNodes.length; n++) {
              var node = mutation.addedNodes[n];
              if (node instanceof HTMLElement) {
                // Scan the added node itself.
                // DIAGNOSTIC (only when IG_DEBUG is on, and the guard sits OUTSIDE
                // the string work). This is the hottest path in the file: it runs
                // for every added node on every mutation, i.e. continuously while
                // output streams or the user scrolls.
                if (IG_DEBUG) {
                  try {
                    igDiag("observer added <" + node.tagName + " class=" + String(node.className || "").split(" ")[0]
                      + "> imgs=" + (node.querySelectorAll ? node.querySelectorAll("img").length : -1));
                  } catch (e) {}
                }
                roots.push(node);

                // v1.7.2 BUG FIX: React mounts a container first and fills in the
                // <img> afterwards. Scanning only the added node therefore misses
                // every markdown image — the container arrives empty, and the
                // later image insertion does not reach us as a scanned subtree.
                // Walking one level UP from the added node (and re-scanning that
                // ancestor) picks the image up regardless of which half of the
                // pair we were notified about.
                //
                // Guarded two ways to keep the original concern (no repeated
                // re-stamping during React's partial re-renders): isChatImage()
                // still rejects images this module already owns, and the work is
                // skipped entirely once the ancestor holds a dsh-ig-img.
                try {
                  var up = node.parentElement;
                  if (up && up !== document.body && !up.closest(".dsh-ig-backdrop")) {
                    if (node.tagName === "IMG" || !node.querySelector("img.dsh-ig-img")) {
                      roots.push(up);
                    }
                  }
                } catch (e) {}

                // The composer re-renders on its own schedule; re-assert the
                // switches whenever anything new shows up.
                sawComposer = true;
              }
            }
          }

          // 1.11.41 PERF: 一次回调里若新增节点很多，逐个子树扫描会把同一批 DOM 反复
          // O(page) 扫很多遍；超过 8 个直接全页扫一次，否则逐个扫。合并成每批一趟。
          if (roots.length) {
            try {
              if (roots.length > 8) enhance(document.body);
              else for (var r = 0; r < roots.length; r++) enhance(roots[r]);
            } catch (e) {}
          }
          if (sawComposer) ensureSwitches();
        } finally {
          scanning = false;
          lastScanAt = Date.now();
          try { if (window.__dshIgLoopGuard) window.__dshIgLoopGuard.lastScanAt = lastScanAt; } catch (e0) {}
        }
      });

      // 1.11.40 起移除 scheduleObserverRetry：它绕过 scanBudget/OBS_GATE 在 28ms 后
      // 强制 enhance(document.body)，在 attributes 观察存在时就是最狠的加速器（每次
      // 自写都重排一轮整页扫描）——已彻底删除，不再有任何「补扫重放」。
      // 1.11.39 关键：observer 只观察 childList，绝不观察 attributes/class。
      //   原因：本插件自己会大量写 className（enhance 加 dsh-ig-img、tickThumb 加
      //   dsh-ig-tile、applyGalleries 加 dsh-ig-gallery）。只要 observer 观察 class，
      //   每次写 class 就会触发一次回调→再扫描→再写 class，形成 write→observe→scan
      //   的无限反馈环，主线程被彻底占满（这就是「点一下卡十几秒」的真凶，之前的
      //   12ms 节流只是压速不是断环）。改成只观察 childList 后，写 class 永远不会
      //   触发回调，环从根上不存在。
      //   那 React 重渲染抹掉我们 class 怎么办？——isChatImage() 的跳过条件要求
      //   「既带 owner 标记又带 dsh-ig-img 类」，一旦类被抹就判定为未处理；
      //   现有 3s 一次的后台 sweep 会把它重新加上（最多 3s 延迟，视觉无感）。
      observer.observe(document.body, {
        childList: true,
        subtree: true,
      });
    }

    // ── display_image tool row (v1.7.0 toolview fix) ────────────────────────
    // DSH renders tool results as plain text — only the built-in read_image
    // tool gets the native image card (imageCardModel rejects every other
    // call name). The display_image tool returns markdown image URLs, which
    // therefore never became <img> nodes in the conversation. Fix: register a
    // keyed `tool.call.toolview` entry for display_image (the official DSH
    // extension point, same mechanism as read-image-toolview) and render the
    // image URLs as real <img> elements. The existing MutationObserver then
    // enhances them automatically (lightbox / thumbnails / hide).

    // React handle: the UMD loader can require("react") (see dsh-font-enhancer).
    var igReact = null;
    try {
      var igReactRaw = require("react");
      igReact = (igReactRaw && igReactRaw.default) || igReactRaw;
    } catch (e) { igReact = null; }
    if (!igReact) { try { igReact = window.React || null; } catch (e) {} }

    // Collect every {type:"text"} string under a tool-result content tree,
    // regardless of nesting depth (tool-result envelope vs flat blocks).
    function igCollectTexts(node, out) {
      if (node === null || node === void 0) return;
      if (Array.isArray(node)) {
        for (var i = 0; i < node.length; i++) igCollectTexts(node[i], out);
        return;
      }
      if (typeof node === "object") {
        if (node.type === "text" && typeof node.text === "string") out.push(node.text);
        for (var k in node) {
          if (k !== "text" && Object.prototype.hasOwnProperty.call(node, k)) igCollectTexts(node[k], out);
        }
      }
    }

    // v1.9.0: the host half has emitted REFERENCE-style markdown since 1.8.0
    // (`![图1][ab3]` followed by a `[ab3]: C:/…/x.jpg` definition line) so that
    // a half-written path never streams into the conversation. This extractor
    // was never updated for that switch: from 1.8.0 onward it always returned
    // [], so DisplayImageRow fell through to its plain-text branch and the tool
    // row never showed a picture. It now understands BOTH forms and resolves
    // reference labels through the definition lines in the same text.
    //
    // A local absolute path is rewritten onto this plugin's own `/images/?abs=`
    // route, because the renderer runs on `dsh-app://app` and a bare `C:/…`
    // src would be resolved against that origin and never load. Everything else
    // (http(s), already root-relative, data:, blob:) passes through untouched.
    function igLocalToRoute(dest) {
      if (typeof dest !== "string" || dest === "") return null;
      if (/^(?:https?:\/\/|\/|data:|blob:)/i.test(dest)) return null;
      if (!/^[A-Za-z]:[\\/]/.test(dest) && !/^\\\\/.test(dest)) return null;
      var p = dest;
      try { p = decodeURIComponent(dest); } catch (e) { p = dest; }
      return "/images/?abs=" + encodeURIComponent(p);
    }

    // Extract markdown image sources from one text block, in document order.
    // Handles inline `![alt](dest)`, full reference `![alt][label]`, collapsed
    // `![alt][]` and shortcut `![alt]` against `[label]: dest` definitions.
    function igImageUrls(text) {
      if (typeof text !== "string" || text === "") return [];
      // Definition lines first; the host's own rule is first-definition-wins,
      // matched case-insensitively.
      var defs = {};
      var defRe = /^[ \t]{0,3}\[([^\]]+)\]:[ \t]*(\S+)[ \t]*$/gm;
      var d;
      while ((d = defRe.exec(text)) !== null) {
        var key = d[1].toUpperCase();
        if (!Object.prototype.hasOwnProperty.call(defs, key)) defs[key] = d[2];
      }
      var urls = [];
      var seen = {};
      // The trailing group is OPTIONAL so the shortcut form `![label]` is also
      // covered; when it is present it wins over the shortcut reading, which is
      // what makes `![alt][label]` resolve as a reference rather than a bare
      // shortcut followed by stray text.
      var re = /!\[([^\]]*)\](?:\(([^)\s]*)\)|\[([^\]]*)\])?/g;
      var m;
      while ((m = re.exec(text)) !== null) {
        var dest;
        if (m[2] !== void 0) {
          dest = m[2];
        } else {
          var label = (m[3] === void 0 || m[3] === "") ? m[1] : m[3];
          dest = defs[String(label).toUpperCase()];
        }
        if (typeof dest !== "string" || dest === "") continue;
        var routed = igLocalToRoute(dest);
        var src = routed !== null ? routed : (/^(?:https?:\/\/|\/|data:|blob:)/i.test(dest) ? dest : null);
        if (src === null || Object.prototype.hasOwnProperty.call(seen, src)) continue;
        seen[src] = true;
        urls.push(src);
      }
      return urls;
    }

    function DisplayImageRow(props) {
      if (!igReact || !props || !props.block) return null;
      var texts = [];
      igCollectTexts(props.block.content, texts);
      // Join first: a reference and its definition line can land in different
      // text blocks, and resolution needs both in one string.
      var urls = igImageUrls(texts.join("\n"));
      if (urls.length === 0) {
        // No markdown images: show the plain text the tool returned so the
        // information is never lost (matches the generic card behaviour).
        return igReact.createElement("div", {
          style: { whiteSpace: "pre-wrap", wordBreak: "break-word", color: "var(--dsw-alias-label-secondary)", fontSize: "13px", lineHeight: "24px", padding: "8px 0" }
        }, texts.length ? texts.join("\n") : "display_image");
      }
      return igReact.createElement("div",
        { "data-dsh-ig-toolrow": "1", style: { display: "flex", flexDirection: "column", gap: "8px", padding: "8px 0" } },
        urls.map(function (u, idx) {
          return igReact.createElement("img", {
            key: idx,
            src: u,
            alt: "",
            style: { display: "block", maxWidth: "100%", maxHeight: "min(460px, 64vh)", objectFit: "contain", borderRadius: "8px" }
          });
        })
      );
    }

    // ── Plugin entry ─────────────────────────────────────────────────────────

    // igDiag forwards one debug line to the host half. The channel is gated by
    // IG_DEBUG (declared at the top of this factory). Call sites on hot paths
    // additionally test IG_DEBUG themselves, so the string building is skipped
    // as well as the request.
    function igDiag(msg) {
      if (!IG_DEBUG) return;
      try {
        // Root-relative on purpose: the desktop shell runs on the custom
        // protocol `dsh-app://app`, where location.port is "" and any absolute
        // http://127.0.0.1:<port> URL is cross-origin and refused before it
        // leaves the renderer (v1.7.7).
        fetch("/api/image-gallery/diag", {
          method: "POST", body: String(msg), keepalive: true
        }).catch(function () {});
      } catch (e) {}
    }

    exports.inject = ["slots", "sessions"];

    exports.apply = function (ctx) {
      if (typeof document === "undefined") return;
      try { if (ctx && ctx.sessions) igSessions = ctx.sessions; } catch (e) {}
      // Register a dedicated conversation row for display_image results.
      try {
        if (ctx && ctx.slots) {
          ctx.slots.inject("tool.call.toolview", function () {
            return ctx.slots.register({
              name: "tool.call.toolview",
              key: "display_image"
            }, DisplayImageRow);
          });
        }
      } catch (e) { try { console.warn("[image-gallery] toolview register failed", e); } catch (e2) {} }
      if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", startObserver, { once: true });
      } else {
        setTimeout(startObserver, 300);
      }
    };

    return module.exports;
  },
});
