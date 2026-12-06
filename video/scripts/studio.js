// Recording-only helpers injected into every page: visible cursor, click ripple,
// highlight ring, crisp in-browser zoom, hidden scrollbars.
(() => {
  const css = `
    html { scrollbar-width: none; }
    ::-webkit-scrollbar { display: none; }
    #__cursor { position: fixed; left: 0; top: 0; width: 26px; height: 26px; z-index: 2147483647; pointer-events: none;
      transform: translate(-100px, -100px); filter: drop-shadow(0 2px 6px rgba(0,0,0,.6)); transition: opacity .2s; }
    .__ripple { position: fixed; z-index: 2147483646; pointer-events: none; width: 14px; height: 14px; margin: -7px 0 0 -7px; border-radius: 50%;
      border: 2px solid rgba(167,139,250,.95); background: rgba(139,92,246,.25); animation: __rip .55s ease-out forwards; }
    @keyframes __rip { to { transform: scale(4.2); opacity: 0; } }
    .__hl { position: relative; z-index: 5; outline: 2px solid #8B5CF6 !important; outline-offset: 6px;
      box-shadow: 0 0 0 10px rgba(139,92,246,.12), 0 0 48px rgba(139,92,246,.45) !important; transition: outline-offset .3s, box-shadow .3s; border-radius: 14px; }
    .__zoomable { transition: transform 1.1s cubic-bezier(.22,.8,.24,1); will-change: transform; }
  `;
  const install = () => {
    if (document.getElementById("__studio")) return;
    const style = document.createElement("style");
    style.id = "__studio";
    style.textContent = css;
    document.head.appendChild(style);
    const cursor = document.createElement("div");
    cursor.id = "__cursor";
    cursor.innerHTML =
      '<svg viewBox="0 0 24 24" width="26" height="26"><path d="M4 2.5l15.5 9.2-6.9 1.4 3.9 7.3-2.7 1.4-3.9-7.4L4 19.5z" fill="#fff" stroke="#09090b" stroke-width="1.4" stroke-linejoin="round"/></svg>';
    document.body.appendChild(cursor);
    document.addEventListener("mousemove", (e) => (cursor.style.transform = `translate(${e.clientX - 3}px, ${e.clientY - 2}px)`), true);
    document.addEventListener(
      "mousedown",
      (e) => {
        const r = document.createElement("div");
        r.className = "__ripple";
        r.style.left = `${e.clientX}px`;
        r.style.top = `${e.clientY}px`;
        document.body.appendChild(r);
        setTimeout(() => r.remove(), 700);
      },
      true,
    );
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", install);
  else install();

  window.__studio = {
    /**
     * Element by visible text (case-insensitive). mode "el" = the text's own element,
     * "card" = nearest bordered + rounded ancestor (a card, badge, input or button).
     */
    find(text, mode = "card", nth = 0) {
      const needle = String(text).toLowerCase();
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      const hits = [];
      while (walker.nextNode()) {
        const parent = walker.currentNode.parentElement;
        if (parent && parent.closest("#__cursor, #__studio, script, style")) continue;
        if ((walker.currentNode.nodeValue || "").toLowerCase().includes(needle) && parent.getClientRects().length) hits.push(parent);
      }
      let e = hits[nth];
      if (!e || mode === "el") return e || null;
      while (e && e !== document.body) {
        const cs = getComputedStyle(e);
        if (parseFloat(cs.borderTopWidth) > 0 && parseFloat(cs.borderTopLeftRadius) >= 6 && e.offsetHeight > 24) return e;
        e = e.parentElement;
      }
      return null;
    },
    /** Document Y (px) that puts the element `pad` px below the top of the viewport. */
    yOf(el, pad = 90) {
      return el ? Math.max(0, el.getBoundingClientRect().top + window.scrollY - pad) : window.scrollY;
    },
    highlight(sel, on = true) {
      const el = typeof sel === "string" ? document.querySelector(sel) : sel;
      if (el) el.classList.toggle("__hl", on);
      return !!el;
    },
    clearHighlights() {
      document.querySelectorAll(".__hl").forEach((el) => el.classList.remove("__hl"));
    },
    /** Zoom `container` toward the center of `focus` (both selectors or elements). */
    zoom(container, focus, scale = 1.15) {
      const c = typeof container === "string" ? document.querySelector(container) : container;
      const f = typeof focus === "string" ? document.querySelector(focus) : focus;
      if (!c) return false;
      c.classList.add("__zoomable");
      if (scale === 1) {
        c.style.transform = "";
        return true;
      }
      const cr = c.getBoundingClientRect();
      const fr = (f || c).getBoundingClientRect();
      const ox = fr.left + fr.width / 2 - cr.left;
      const oy = fr.top + fr.height / 2 - cr.top;
      c.style.transformOrigin = `${ox}px ${oy}px`;
      c.style.transform = `scale(${scale})`;
      return true;
    },
  };
})();
