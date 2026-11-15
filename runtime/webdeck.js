/* WebDeck runtime — zero dependencies.
 * Expects: <main class="wd-deck"><section class="slide">…</section>…</main>
 * Emits:   window "webdeck:slidechange" CustomEvent { index, total, previous, dwellMs }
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

  // ---- chrome ----
  var progress = el("div", "wd-progress");
  var counter = el("div", "wd-counter");
  var notesPanel = el("div", "wd-notes-panel");
  document.body.appendChild(progress);
  document.body.appendChild(counter);
  document.body.appendChild(notesPanel);

  function el(tag, cls) { var e = document.createElement(tag); e.className = cls; return e; }
  function steps(s) { return s.querySelectorAll(".wd-step"); }

  // ---- modes ----
  function setMode(m) {
    if (m === mode) return;
    mode = m;
    document.body.classList.toggle("wd-present", m === "present");
    document.body.classList.toggle("wd-read", m === "read");
    slides.forEach(function (s) {
      var parent = s.parentElement;
      if (m === "read" && !parent.classList.contains("wd-frame")) {
        var f = el("div", "wd-frame"); f.id = "slide-" + (slides.indexOf(s) + 1);
        deck.insertBefore(f, s); f.appendChild(s);
      } else if (m === "present" && parent.classList.contains("wd-frame")) {
        deck.insertBefore(s, parent); parent.remove();
      }
    });
    layout();
    if (m === "read") {
      var f = document.getElementById("slide-" + (index + 1));
      if (f && index > 0) f.scrollIntoView();
    } else {
      go(index, step, true);
    }
    renderCounter();
  }

  function layout() {
    if (mode === "present") {
      var scale = Math.min(window.innerWidth / W, window.innerHeight / H);
      document.documentElement.style.setProperty("--wd-scale", scale);
    } else {
      var f = deck.querySelector(".wd-frame");
      var w = f ? f.clientWidth : window.innerWidth;
      document.documentElement.style.setProperty("--wd-scale", w / W);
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
    Array.prototype.forEach.call(st, function (e, k) { e.classList.toggle("wd-shown", k < step); });
    progress.style.width = ((i + 1) / slides.length * 100) + "%";
    var hash = "#/" + (i + 1);
    if (location.hash !== hash) history.replaceState(null, "", hash);
    var notes = slides[i].querySelector(".notes");
    notesPanel.innerHTML = notes ? notes.innerHTML : "<em>（本页无备注）</em>";
    renderCounter();
    if (changed && !silent) {
      var now = Date.now();
      window.dispatchEvent(new CustomEvent("webdeck:slidechange", {
        detail: { index: i, total: slides.length, previous: prev, dwellMs: now - enteredAt }
      }));
      enteredAt = now;
    }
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
    counter.appendChild(document.createTextNode(mode === "present" ? (index + 1) + " / " + slides.length : slides.length + " 页"));
    var b = document.createElement("button");
    b.textContent = mode === "present" ? "文章模式" : "放映模式";
    b.title = "M";
    b.onclick = function () { setMode(mode === "present" ? "read" : "present"); };
    counter.appendChild(b);
  }

  // ---- input ----
  document.addEventListener("keydown", function (e) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    var k = e.key;
    if (k === "m" || k === "M") { setMode(mode === "present" ? "read" : "present"); return; }
    if (k === "n" || k === "N") { document.body.classList.toggle("wd-show-notes"); return; }
    if (k === "f" || k === "F") {
      if (document.fullscreenElement) document.exitFullscreen();
      else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen();
      return;
    }
    if (mode !== "present") return;
    if (k === "ArrowRight" || k === "ArrowDown" || k === "PageDown" || k === " " || k === "Enter") { e.preventDefault(); next(); }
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

  // read mode: the frame crossing the reference line (40% down the viewport) is the current slide,
  // so webdeck:slidechange (and dwell) keeps working while the reader scrolls
  var raf = null;
  function readTick() {
    raf = null;
    if (mode !== "read") return;
    var frames = deck.querySelectorAll(".wd-frame"), best = -1, bestD = Infinity, line = window.innerHeight * 0.4;
    for (var i = 0; i < frames.length; i++) {
      var r = frames[i].getBoundingClientRect();
      if (r.bottom < 0 || r.top > window.innerHeight) continue;
      var d = (r.top <= line && r.bottom >= line) ? 0 : Math.min(Math.abs(r.top - line), Math.abs(r.bottom - line));
      if (d < bestD) { bestD = d; best = i; }
    }
    if (best >= 0 && best !== index) go(best, "end");
  }
  window.addEventListener("scroll", function () { if (mode === "read" && raf === null) raf = requestAnimationFrame(readTick); }, { passive: true });

  window.addEventListener("resize", layout);
  window.addEventListener("hashchange", function () {
    var n = parseInt((location.hash.match(/^#\/(\d+)/) || [])[1], 10);
    if (n && n - 1 !== index) go(n - 1);
  });
  window.addEventListener("beforeprint", function () { document.body.classList.remove("wd-show-notes"); });

  // ---- boot ----
  var start = parseInt((location.hash.match(/^#\/(\d+)/) || [])[1], 10);
  if (start) index = Math.min(slides.length, start) - 1;
  var narrow = window.matchMedia("(max-width: 760px), (orientation: portrait) and (max-width: 1024px)").matches;
  var params = new URLSearchParams(location.search);
  // embedders (thumbnails) pin the mode, since an iframe may be measured before it reaches its final size
  var pinned = document.querySelector('meta[name="webdeck:mode"]');
  setMode(params.get("mode") || (pinned && pinned.content) || (narrow ? "read" : "present"));

  window.webdeck = {
    next: next, prev: prev, go: function (i) { go(i - 1); }, setMode: setMode,
    get index() { return index + 1; }, get total() { return slides.length; }, get mode() { return mode; }
  };
})();
