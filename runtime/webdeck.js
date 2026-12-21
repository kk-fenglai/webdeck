/* WebDeck runtime — zero dependencies.
 * Expects: <main class="wd-deck"><section class="slide">…</section>…</main>
 * Modes:   web (default: one scrolling page), present (16:9 page flip), read (stacked 16:9 frames, used for PDF)
 * Emits:   window "webdeck:slidechange" CustomEvent { index, total, previous, dwellMs }
 *          window "webdeck:ready" once, when window.webdeck is usable
 */
(function () {
  "use strict";

  var deck = document.querySelector(".wd-deck");
  if (!deck) return;
  var slides = Array.prototype.slice.call(deck.querySelectorAll(":scope > section.slide"));
  if (!slides.length) return;

  var W = 1280, H = 720;
  var index = 0, step = 0, enteredAt = Date.now();
  var mode = null;
  var root = document.documentElement, body = document.body;
  var T = /^zh/i.test(root.lang || "")
    ? { present: "放映", back: "返回网页", pages: " 页", noNotes: "（本页无备注）", more: "展开全部 {n} 行", nav: "章节", swipe: "左右滑动看完整内容" }
    : { present: "Present", back: "Back to page", pages: " slides", noNotes: "(No notes for this slide)", more: "Show all {n} rows", nav: "Sections", swipe: "Swipe sideways to see all of it" };

  function el(tag, cls) { var e = document.createElement(tag); e.className = cls; return e; }
  function each(list, fn) { Array.prototype.forEach.call(list, fn); }
  function steps(s) { return s.querySelectorAll(".wd-step"); }
  function frame(i) { return document.getElementById("slide-" + (i + 1)); }
  // html.wd-still: an embedder restoring a rebuilt page to where it was wants no entrance replay
  function calm() { return root.classList.contains("wd-still") || window.matchMedia("(prefers-reduced-motion: reduce)").matches; }

  // ---- web form: tones, titles, reveal order, charts, long tables ----
  var alt = false;
  var tones = slides.map(function (s) {
    if (s.classList.contains("cover")) return "cover";
    if (s.classList.contains("center")) return "band";
    alt = !alt;
    return alt ? "a" : "b";
  });
  var titles = slides.map(function (s, i) {
    var h = s.querySelector("h1,h2,h3,blockquote");
    return (h && h.textContent.replace(/\s+/g, " ").trim()) || String(i + 1);
  });

  function foldTable(t) {
    var rows = Array.prototype.filter.call(t.querySelectorAll("tr"), function (r) { return r.querySelector("td"); });
    if (rows.length <= 7) return;
    var hidden = rows.slice(6);
    hidden.forEach(function (r) { r.classList.add("wd-fold"); });
    var b = el("button", "wd-more");
    b.type = "button";
    b.textContent = T.more.replace("{n}", rows.length);
    b.onclick = function () { hidden.forEach(function (r) { r.classList.remove("wd-fold"); }); b.remove(); swipeHint(t); };
    t.parentNode.insertBefore(b, t.nextSibling);
  }

  // On a phone a wide table or chart scrolls sideways and looks merely cut off: a line above it says so until it is scrolled.
  function swipeHint(node) {
    var before = node.previousElementSibling, hint = before && before.classList.contains("wd-swipe") ? before : null;
    var wide = getComputedStyle(node).overflowX === "auto" && node.scrollWidth > node.clientWidth + 8;
    if (wide === !!hint) return;
    if (hint) { hint.remove(); return; }
    hint = el("div", "wd-swipe");
    hint.setAttribute("aria-hidden", "true");
    hint.textContent = T.swipe;
    node.parentNode.insertBefore(hint, node);
    node.addEventListener("scroll", function () { hint.classList.add("wd-done"); }, { once: true, passive: true });
  }
  function swipeHints(s) { each(s.querySelectorAll("table, .wd-chart"), function (t) { if (!t.closest(".notes")) swipeHint(t); }); }

  function tag(node, n) {
    if (node.classList.contains("notes")) return n;
    var kids = /^(UL|OL)$/.test(node.tagName) ? node.children
      : node.tagName === "TABLE" ? node.querySelectorAll("tr:not(.wd-fold)")
      : node.classList.contains("col") ? null : [node];
    if (!kids) { each(node.children, function (c) { n = tag(c, n); }); return n; }
    each(kids, function (k) { k.classList.add("wd-rv"); k.style.setProperty("--wd-i", n++); });
    return n;
  }

  slides.forEach(function (s) {
    each(s.querySelectorAll("table"), function (t) { if (!t.closest(".notes")) foldTable(t); });
    var n = 0;
    each(s.children, function (c) { n = tag(c, n); });
    each(s.querySelectorAll(".wd-bar"), function (b, k) { b.style.setProperty("--wd-i", k); });
    each(s.querySelectorAll(".wd-chart polyline"), function (p) { p.style.setProperty("--wd-len", Math.ceil(p.getTotalLength())); });
  });

  var counting = [];
  function count(node) {
    var text = node.textContent, m = text.match(/-?\d[\d,]*(\.\d+)?/);
    if (!m || node.closest(".notes")) return;
    var target = parseFloat(m[0].replace(/,/g, "")), dec = m[1] ? m[1].length - 1 : 0, comma = m[0].indexOf(",") >= 0;
    var job = { node: node, text: text }, t0 = performance.now();
    counting.push(job);
    (function tickCount(now) {
      if (job.done) return;
      var p = Math.min(1, (now - t0) / 1100);
      if (p === 1) { job.done = true; node.textContent = text; return; }
      var v = (target * (1 - Math.pow(1 - p, 3))).toFixed(dec);
      if (comma) v = Number(v).toLocaleString("en-US", { minimumFractionDigits: dec });
      node.textContent = text.replace(m[0], v);
      requestAnimationFrame(tickCount);
    })(t0);
  }
  // a mode change or a print must never capture a half-counted number
  function settle() {
    counting.forEach(function (j) { j.done = true; j.node.textContent = j.text; });
    counting = [];
  }

  function reveal(i) {
    var s = slides[i];
    if (s.classList.contains("wd-in")) return;
    s.classList.add("wd-in");
    swipeHints(s);
    if (!calm()) each(s.querySelectorAll(".wd-v"), count);
  }

  // ---- chrome ----
  var progress = el("div", "wd-progress");
  var counter = el("div", "wd-counter");
  var notesPanel = el("div", "wd-notes-panel");
  var tip = el("div", "wd-tip");
  var nav = el("nav", "wd-nav" + (slides.length > 12 ? " wd-nav-ticks" : ""));
  nav.setAttribute("aria-label", T.nav);
  var navButtons = slides.map(function (s, i) {
    var b = document.createElement("button"), label = document.createElement("span");
    b.type = "button";
    label.textContent = titles[i];
    b.appendChild(label);
    b.appendChild(document.createElement("i"));
    b.onclick = function () { jump(i, true); };
    nav.appendChild(b);
    return b;
  });
  [progress, counter, notesPanel, nav, tip].forEach(function (e) { body.appendChild(e); });

  // ---- modes ----
  function setMode(m) {
    if (m !== "present" && m !== "read") m = "web";
    if (m === mode) return;
    settle();
    mode = m;
    body.classList.toggle("wd-present", m === "present");
    body.classList.toggle("wd-read", m === "read");
    body.classList.toggle("wd-web", m === "web");
    if (m !== "present") body.classList.remove("wd-show-notes");
    slides.forEach(function (s, i) {
      var parent = s.parentElement, framed = parent.classList.contains("wd-frame");
      if (m !== "present" && !framed) {
        var f = el("div", "wd-frame");
        f.id = "slide-" + (i + 1);
        f.setAttribute("data-tone", tones[i]);
        deck.insertBefore(f, s);
        f.appendChild(s);
        // the hint lives in the frame, not the slide, so theme rules on `.slide > *` cannot move it
        if (i === 0 && tones[0] === "cover") f.appendChild(el("div", "wd-hint"));
      } else if (m === "present" && framed) {
        deck.insertBefore(s, parent);
        parent.remove();
      }
    });
    layout();
    go(index, m === "present" ? step : "end", true);
    if (m !== "present") {
      if (index > 0) frame(index).scrollIntoView();
      scrollTick();
    }
  }
  function toggle() { setMode(mode === "present" ? "web" : "present"); }

  function layout() {
    if (mode === "present") {
      var scale = Math.min(window.innerWidth / W, window.innerHeight / H);
      root.style.setProperty("--wd-scale", scale);
    } else if (mode === "read") {
      var f = deck.querySelector(".wd-frame");
      root.style.setProperty("--wd-scale", (f ? f.clientWidth : window.innerWidth) / W);
    }
  }

  // ---- navigation ----
  function go(i, s, silent) {
    i = Math.max(0, Math.min(slides.length - 1, i));
    var prev = index;
    var changed = i !== index;
    index = i;
    var st = steps(slides[i]);
    step = s === "end" ? st.length : Math.max(0, Math.min(st.length, s || 0));
    slides.forEach(function (sl, k) { sl.classList.toggle("wd-active", k === i); });
    each(st, function (e, k) { e.classList.toggle("wd-shown", k < step); });
    body.setAttribute("data-tone", tones[i]);
    navButtons.forEach(function (b, k) { if (k === i) b.setAttribute("aria-current", "true"); else b.removeAttribute("aria-current"); });
    if (mode !== "web") progress.style.width = ((i + 1) / slides.length * 100) + "%";
    var hash = "#/" + (i + 1);
    if (location.hash !== hash) history.replaceState(null, "", hash);
    var notes = slides[i].querySelector(".notes");
    notesPanel.innerHTML = notes ? notes.innerHTML : "<em>" + T.noNotes + "</em>";
    renderCounter();
    if (changed && !silent) {
      var now = Date.now();
      window.dispatchEvent(new CustomEvent("webdeck:slidechange", {
        detail: { index: i, total: slides.length, previous: prev, dwellMs: now - enteredAt }
      }));
      enteredAt = now;
    }
  }

  // In the scrolling modes "go" means scroll there. A smooth jump lets the scroll tick walk the index through the
  // sections it passes, like a reader scrolling by hand; an instant jump sets the index first so it is right at once.
  function jump(i, smooth) {
    if (mode === "present") { go(i); return; }
    smooth = smooth && !calm();
    if (!smooth) go(i);
    var f = frame(Math.max(0, Math.min(slides.length - 1, i)));
    if (smooth) f.scrollIntoView({ behavior: "smooth" }); else f.scrollIntoView();
  }

  function next() {
    if (step < steps(slides[index]).length) go(index, step + 1);
    else if (index < slides.length - 1) go(index + 1, 0);
  }
  function prev() {
    if (step > 0) go(index, step - 1);
    else if (index > 0) go(index - 1, "end");
  }

  function renderCounter() {
    counter.innerHTML = "";
    if (mode !== "web") counter.appendChild(document.createTextNode(mode === "present" ? (index + 1) + " / " + slides.length : slides.length + T.pages));
    var b = document.createElement("button");
    b.textContent = mode === "present" ? T.back : T.present;
    b.title = "M";
    b.onclick = toggle;
    counter.appendChild(b);
  }

  // ---- input ----
  document.addEventListener("keydown", function (e) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    var k = e.key;
    if (k === "m" || k === "M") { toggle(); return; }
    if (k === "f" || k === "F") {
      if (document.fullscreenElement) document.exitFullscreen();
      else if (root.requestFullscreen) root.requestFullscreen();
      return;
    }
    if (mode !== "present") return;
    if (k === "n" || k === "N") body.classList.toggle("wd-show-notes");
    else if (k === "ArrowRight" || k === "ArrowDown" || k === "PageDown" || k === " " || k === "Enter") { e.preventDefault(); next(); }
    else if (k === "ArrowLeft" || k === "ArrowUp" || k === "PageUp" || k === "Backspace") { e.preventDefault(); prev(); }
    else if (k === "Home") go(0);
    else if (k === "End") go(slides.length - 1, "end");
  });

  deck.addEventListener("click", function (e) {
    if (mode !== "present" || e.target.closest("a,button,input,textarea,select,video,audio")) return;
    if (e.clientX > window.innerWidth / 3) next(); else prev();
  });

  var tx = null;
  deck.addEventListener("touchstart", function (e) { tx = e.touches[0].clientX; }, { passive: true });
  deck.addEventListener("touchend", function (e) {
    if (mode !== "present" || tx === null) return;
    var dx = e.changedTouches[0].clientX - tx; tx = null;
    if (Math.abs(dx) > 40) (dx < 0 ? next : prev)();
  });

  // While the tip shows, the mark's <title> is swapped for an aria-label: the browser would otherwise put its
  // own tooltip next to ours. The name stays available to assistive tech either way.
  var held = null;
  function untip() {
    tip.classList.remove("wd-on");
    if (!held) return;
    held.mark.appendChild(held.title);
    held.mark.removeAttribute("aria-label");
    held = null;
  }
  deck.addEventListener("mousemove", function (e) {
    var mark = e.target.closest && e.target.closest(".wd-bar, .wd-chart circle");
    if (held && held.mark !== mark) untip();
    if (!mark) return;
    if (!held) {
      var title = mark.querySelector("title");
      if (!title) return;
      held = { mark: mark, title: title };
      mark.setAttribute("aria-label", title.textContent);
      mark.removeChild(title);
      tip.textContent = title.textContent;
      tip.classList.add("wd-on");
    }
    tip.style.left = Math.max(8, Math.min(e.clientX + 14, window.innerWidth - tip.offsetWidth - 8)) + "px";
    tip.style.top = Math.max(8, e.clientY - 38) + "px";
  });
  deck.addEventListener("mouseleave", untip);

  // scrolling modes: the frame crossing the reference line (40% down the viewport) is the current slide,
  // so webdeck:slidechange (and dwell) keeps working while the reader scrolls
  var raf = null;
  function scrollTick() {
    raf = null;
    if (mode === "present") return;
    var frames = deck.querySelectorAll(".wd-frame"), best = -1, bestD = Infinity, vh = window.innerHeight, line = vh * 0.4;
    for (var i = 0; i < frames.length; i++) {
      var r = frames[i].getBoundingClientRect();
      // a quarter of the frame, or of the viewport when the frame is taller than it, is on screen (or it is already above)
      if (mode === "web" && r.top < vh - Math.min(r.height, vh) * 0.25) reveal(i);
      if (r.bottom < 0 || r.top > vh) continue;
      var d = (r.top <= line && r.bottom >= line) ? 0 : Math.min(Math.abs(r.top - line), Math.abs(r.bottom - line));
      if (d < bestD) { bestD = d; best = i; }
    }
    if (mode === "web") {
      var max = root.scrollHeight - vh;
      progress.style.width = (max > 0 ? Math.min(1, window.pageYOffset / max) * 100 : 100) + "%";
    }
    if (best >= 0 && best !== index) go(best, "end");
  }
  function askTick() { if (mode !== "present" && raf === null) raf = requestAnimationFrame(scrollTick); }
  window.addEventListener("scroll", function () { untip(); askTick(); }, { passive: true });

  window.addEventListener("resize", function () {
    layout();
    if (mode === "web") slides.forEach(function (s) { if (s.classList.contains("wd-in")) swipeHints(s); });
    askTick();
  });
  window.addEventListener("hashchange", function () {
    var n = parseInt((location.hash.match(/^#\/(\d+)/) || [])[1], 10);
    if (n && n - 1 !== index) jump(n - 1);
  });
  window.addEventListener("beforeprint", function () { settle(); body.classList.remove("wd-show-notes"); });

  // ---- boot ----
  var start = parseInt((location.hash.match(/^#\/(\d+)/) || [])[1], 10);
  if (start) index = Math.min(slides.length, start) - 1;
  var params = new URLSearchParams(location.search);
  // embedders (thumbnails, PDF, the studio preview) pin the mode; everyone else gets the web form
  var pinned = document.querySelector('meta[name="webdeck:mode"]');
  setMode(params.get("mode") || (pinned && pinned.content) || "web");

  window.webdeck = {
    next: next, prev: prev, go: function (i) { jump(i - 1); }, setMode: setMode,
    get index() { return index + 1; }, get total() { return slides.length; }, get mode() { return mode; }
  };
  window.dispatchEvent(new CustomEvent("webdeck:ready"));
})();
