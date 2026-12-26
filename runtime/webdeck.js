/* Allpage runtime — zero dependencies.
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
    ? { present: "放映", back: "返回网页", pages: " 页", noNotes: "（本页无备注）", more: "展开全部 {n} 行", nav: "章节", swipe: "左右滑动看完整内容", below: "下面还有内容" }
    : { present: "Present", back: "Back to page", pages: " slides", noNotes: "(No notes for this slide)", more: "Show all {n} rows", nav: "Sections", swipe: "Swipe sideways to see all of it", below: "More below" };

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

  // Up to 12 rows fit on about one phone screen, so they all show. A longer table shows 10 and always folds at least 3:
  // a button that hides one or two rows costs more than the rows would.
  var FOLD_OVER = 12, FOLD_TO = 10;
  function foldTable(t) {
    var rows = Array.prototype.filter.call(t.querySelectorAll("tr"), function (r) { return r.querySelector("td"); });
    if (rows.length <= FOLD_OVER) return;
    var hidden = rows.slice(FOLD_TO);
    hidden.forEach(function (r) { r.classList.add("wd-fold"); });
    var b = el("button", "wd-more");
    b.type = "button";
    b.textContent = T.more.replace("{n}", rows.length);
    b.onclick = function () { hidden.forEach(function (r) { r.classList.remove("wd-fold"); }); b.remove(); swipeHint(t); };
    t.parentNode.insertBefore(b, t.nextSibling);
  }

  // On a phone a table of up to four columns wraps its text to fit; one with more keeps its lines whole and scrolls
  // sideways. Wrapped text must not part a number from its unit or currency, or a model number at its hyphen.
  var PHONE = window.matchMedia("(max-width: 760px)");
  var MODEL = /(?=[\p{Script=Latin}/.-]*\d)(?=[\d/.-]*\p{Script=Latin})[\p{Script=Latin}\d]+(?:[/.-][\p{Script=Latin}\d]+)+/u;
  var AMOUNT = /(?:(?:[A-Z]{3}|\p{Sc})\s?)?[-+±]?\p{Nd}[\p{Nd}.,]*(?:\s?[-–~×]\s?\p{Nd}[\p{Nd}.,]*)*(?:\s?(?:\p{Script=Han}{1,2}|[°µ]?\p{L}[\p{L}²³/.]{0,6}(?![\p{L}\p{Nd}])|[%‰°]|\p{Sc}))?/u;
  var KEEP = new RegExp(MODEL.source + "|" + AMOUNT.source, "gu");
  var phoneReady = false;
  function phoneTables() {
    if (phoneReady || !PHONE.matches) return;
    phoneReady = true;
    each(deck.querySelectorAll("table"), function (t) {
      if (t.closest(".notes")) return;
      var cols = Math.max.apply(null, Array.prototype.map.call(t.rows, function (r) { return r.cells.length; }));
      if (cols > 4) t.classList.add("wd-wide");
      else each(t.querySelectorAll("th, td"), keepTogether);
    });
  }
  function keepTogether(cell) {
    // the studio reads an editable cell's markup back into the source, so it stays as built
    if (cell.dataset.wdAt) return;
    var walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT), parts = [], text = "", node;
    while ((node = walker.nextNode())) { parts.push({ node: node, at: text.length }); text += node.data; }
    // last match first: wrapping one leaves the text before it where it was
    Array.from(text.matchAll(KEEP)).reverse().forEach(function (m) {
      var end = m.index + m[0].length;
      if (m[0].length > 20 || /^[\d.,]+$/.test(m[0])) return;
      var from = parts.filter(function (p) { return p.at <= m.index; }).pop();
      var to = parts.filter(function (p) { return p.at < end; }).pop();
      if (from === to && from.node.parentNode.closest(".wd-v")) return;
      var range = document.createRange();
      range.setStart(from.node, m.index - from.at);
      range.setEnd(to.node, end - to.at);
      // a number in its own element is taken in with that element, never cut out of it
      if (from !== to) {
        if (!range.startOffset && from.node.parentNode !== cell) range.setStartBefore(from.node.parentNode);
        if (range.endOffset === to.node.length && to.node.parentNode !== cell) range.setEndAfter(to.node.parentNode);
        if ([range.startContainer, range.endContainer].some(function (c) { return c !== cell && c.parentNode !== cell; })) return;
      }
      range.surroundContents(el("span", "wd-nb"));
    });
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

  // ---- what does not fit on a 16:9 slide ----
  // A slide is 720 high and hides the rest. Its lines must end above --wd-foot, where the theme's footer and the page
  // number start, and stay between its sides. Whatever asks "does it fit" asks here. Measured are the letters and the
  // pictures, not the boxes around them, in pixels of the slide.
  function foot(s) { return H - (parseFloat(getComputedStyle(s).getPropertyValue("--wd-foot")) || 46); }
  function parts(s) {
    var box = s.getBoundingClientRect(), k = box.width / s.offsetWidth || 1, out = [], range = document.createRange(), n;
    var walker = document.createTreeWalker(s, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    while ((n = walker.nextNode())) {
      var text = n.nodeType === 3, owner = text ? n.parentNode : n;
      if (text ? !n.data.trim() || owner.closest("svg") : !/^(img|svg|video|iframe)$/i.test(n.tagName)) continue;
      if (owner.closest(".notes")) continue;
      if (text) range.selectNodeContents(n);
      var r = (text ? range : n).getBoundingClientRect(), pre = owner.closest("pre");
      if (!r.height) continue;
      // a code box scrolls its long lines sideways within itself
      var side = pre ? pre.getBoundingClientRect() : r;
      out.push({ node: n, owner: owner, top: (r.top - box.top) / k + s.scrollTop, bottom: (r.bottom - box.top) / k + s.scrollTop,
        left: (side.left - box.left) / k, right: (side.right - box.left) / k, y: function (px) { return (px - box.top) / k + s.scrollTop; } });
    }
    return out;
  }
  /** The same, once the slide starts at its top. What a theme centres or puts at the bottom goes past the top edge when there is
      too much of it, where nobody can scroll to: such a slide begins with its first line instead, and may fit then. */
  function fromTop(s) {
    s.classList.remove("wd-top");
    var all = parts(s);
    if (!all.some(function (p) { return p.top < -1 && !placed(p.owner, s); })) return all;
    s.classList.add("wd-top");
    return parts(s);
  }
  // placed by hand, such as a footnote at the bottom edge: it is where its author wants it
  function placed(e, s) {
    for (; e && e !== s; e = e.parentElement) if (/absolute|fixed/.test(getComputedStyle(e).position)) return true;
    return false;
  }
  function brief(text) {
    text = text.replace(/\s+/g, " ").trim();
    var letters = Array.from(text);
    if (letters.length <= 30) return text;
    var cut = letters.slice(0, 30).join("");
    // never half a number or a word
    if (/[^\s\u2e80-\uffff]$/.test(cut) && /[^\s\u2e80-\uffff]/.test(letters[30])) cut = cut.replace(/(\s|[\u2e80-\uffff])[^\s\u2e80-\uffff]+$/, "$1");
    return cut.trim() + "…";
  }
  function named(e) {
    var row = e.closest("tr"), pre = e.closest("pre");
    if (row) return brief(Array.prototype.map.call(row.cells, function (c) { return c.textContent; }).join(" "));
    if (pre) return brief(pre.textContent.trim().split("\n")[0]);
    return brief((e.closest("li,p,h1,h2,h3,h4,h5,h6,blockquote,figcaption") || e).textContent);
  }
  /** How many letters of a text stand in lines that end above `limit`. */
  function above(p, limit) {
    var range = document.createRange(), low = 0, high = p.node.length;
    range.setStart(p.node, 0);
    while (low < high) {
      var mid = (low + high + 1) >> 1;
      range.setEnd(p.node, mid);
      if (p.y(range.getBoundingClientRect().bottom) <= limit + 1) low = mid; else high = mid - 1;
    }
    return low;
  }
  /** The topmost thing that ends below `limit`: where it starts, what it is ("line", "picture" or "chart") and a line's text. */
  function firstBelow(s, limit, all) {
    var first = null;
    (all || parts(s)).forEach(function (p) {
      if (p.bottom <= limit + 1 || placed(p.owner, s)) return;
      var row = p.owner.closest("tr"), top = p.top, what = "line", text;
      if (row) { top = p.y(row.getBoundingClientRect().top); text = named(p.owner); if (!text) what = "picture"; }
      else if (p.node.nodeType === 3) {
        var range = document.createRange(), low = above(p, limit);
        text = p.node.data.slice(low);
        range.setStart(p.node, low + text.search(/\S/));
        range.setEnd(p.node, low + text.search(/\S/) + 1);
        top = p.y(range.getBoundingClientRect().top);
        text = low || p.owner.closest("pre") ? brief(text.trim().split("\n")[0]) : named(p.owner);
      } else what = p.owner.closest(".wd-chart") ? "chart" : "picture";
      if (!first || top < first.top - 1) first = { top: top, what: what, text: text };
    });
    return first;
  }
  function firstWide(s, all) {
    var p = all.filter(function (p) { return p.node.nodeType === 3 && (p.left < -1 || p.right > W + 1) && !placed(p.owner, s); })[0], table = p && p.owner.closest("table");
    // every row of a table that is too wide is cut off: the one with the longest text is why
    if (table) all.forEach(function (q) { if (q.node.nodeType === 3 && table.contains(q.node) && q.right - q.left > p.right - p.left + 1) p = q; });
    return p ? named(p.owner) : null;
  }
  /** Puts the columns of a slide under each other when a table takes too much of the room of the other, and leaves its pictures what room there is. */
  function setRows(s) {
    var tables = s.classList.contains("split") ? s.querySelectorAll(".col table") : [];
    if (!tables.length) return;
    s.classList.remove("wd-rows");
    var cols = Array.prototype.filter.call(s.children, function (c) { return c.classList.contains("col"); }), half = (roomIn(s) - (parseFloat(getComputedStyle(s).columnGap) || 0)) / 2;
    var wide = cols.some(function (c) { return c.offsetWidth < half * NARROW; }) || Array.prototype.some.call(tables, function (t) { return t.offsetWidth > roomIn(t.parentNode) + 1; });
    s.classList.toggle("wd-rows", wide);
    var media = wide ? Array.prototype.filter.call(s.querySelectorAll("img, .wd-chart > svg"), function (e) { return getComputedStyle(e).display !== "none"; }) : [];
    if (!media.length) return;
    s.style.setProperty("--wd-media", "0px");
    var last = Math.max.apply(null, parts(s).filter(function (p) { return !placed(p.owner, s); }).map(function (p) { return p.bottom; }));
    s.style.setProperty("--wd-media", Math.round(Math.max(LEAST, Math.min(300, (foot(s) - last) / media.length))) + "px");
  }
  // a chart of this height is 512 wide, as in one of two columns
  var LEAST = 240;
  // a column that keeps this much of its half still shows a picture well, and the table stays beside it
  var NARROW = 0.6;
  /** Runs `fn` with every slide laid out as 1280×720, and puts the page back as it was before anything is painted. */
  function laidOut(fn) {
    var was = body.className, x = window.pageXOffset, y = window.pageYOffset, at = slides.map(function (s) { return s.scrollTop; });
    root.classList.add("wd-measuring");
    body.classList.remove("wd-web", "wd-present");
    body.classList.add("wd-read");
    slides.forEach(setRows);
    var out = fn();
    body.className = was;
    body.offsetHeight;
    root.classList.remove("wd-measuring");
    slides.forEach(function (s, i) { if (at[i]) s.scrollTop = at[i]; });
    window.scrollTo({ left: x, top: y, behavior: "instant" });
    return out;
  }
  /** The slides that do not fit, whatever form the page has now. `below`: the first thing past the foot; `wide`: the text cut off at the sides. */
  function unfit() {
    return laidOut(function () {
      return slides.map(function (s, i) {
        var all = fromTop(s), below = firstBelow(s, foot(s), all);
        return { slide: i + 1, below: below && { what: below.what, text: below.text }, wide: firstWide(s, all) };
      }).filter(function (u) { return u.below !== null || u.wide !== null; });
    });
  }

  // ---- printing a slide that does not fit: it goes on on the next page ----
  // Paper gets copies of the slide, each with what comes next, and the slide itself is left out of print: taking the
  // copies away undoes it all. A page of its own makes them as it is printed. In a frame that is too late, because the page
  // around it has to be as high as all of them: there `paper()` makes them ahead and says how many. They show only on paper
  // of exactly that height, so whatever is printed before the page around has heard of them comes out as the slides do.
  var framed = window.parent !== window, printed = [], sets = [], lent = [];
  function drop(set) {
    set.nodes.forEach(function (n) { n.remove(); });
    slides.forEach(function (s) { s.classList.remove("wd-paged-" + set.id); });
  }
  function giveBack() {
    lent.splice(0).forEach(function (l) {
      l.node.replaceWith(l.copy);
      l.place.replaceWith(l.node);
      if (l.node.width && l.copy.getContext) l.copy.getContext("2d").drawImage(l.node, 0, 0);
    });
  }
  function unpage() { giveBack(); sets.splice(0).forEach(drop); }
  function onlyOnPaper(set) {
    var on = framed ? "print and (height: " + set.pages * H + "px)" : "print";
    [[on, ".slide.wd-paged-" + set.id], ["not " + on, "html:not(.wd-measuring) .slide." + set.id]].forEach(function (rule) {
      var css = document.createElement("style");
      css.media = rule[0];
      css.textContent = rule[1] + " { display: none !important; }";
      document.head.appendChild(css);
      set.nodes.push(css);
    });
  }
  // A box with a background, such as code or a column, reaches lower than its last line, and there it would cover the page number.
  function boxed(e, css) { return css.display !== "inline" && (css.backgroundImage !== "none" || !/^transparent$|, 0\)$/.test(css.backgroundColor) || parseFloat(css.borderLeftWidth) > 0); }
  /** How much of the boxes around a line comes below it. */
  function under(e, page) {
    for (var sum = 0, out = 0; e !== page; e = e.parentElement) {
      var css = getComputedStyle(e);
      if (css.display === "inline") continue;
      sum += parseFloat(css.paddingBottom) + parseFloat(css.borderBottomWidth);
      if (boxed(e, css)) out = sum;
      sum += Math.max(0, parseFloat(css.marginBottom) || 0);
    }
    return out;
  }
  /** The boxes that reach below `limit`, and by how much. */
  function lowBoxes(s, limit) {
    var box = s.getBoundingClientRect(), k = box.width / s.offsetWidth || 1, out = [];
    each(s.querySelectorAll("*"), function (e) {
      var by = (e.getBoundingClientRect().bottom - box.top) / k - limit;
      if (by > 1 && !e.closest("svg,.notes") && boxed(e, getComputedStyle(e)) && !placed(e, s)) out.push({ box: e, by: by });
    });
    return out;
  }
  /** Ends them at `limit`. Their lines end above it, so only empty room goes. */
  function trim(low) {
    low.forEach(function (l) {
      var table = l.box.closest("table"), height = l.box.offsetHeight - l.by;
      if (table) { table.style.clipPath = "inset(0 0 " + l.by + "px)"; return; }
      l.box.style.boxSizing = "border-box";
      l.box.style.height = height + "px";
      l.box.style.overflow = "hidden";
    });
  }
  /** On paper a code box gives way when the slide is full, and hides its last lines. */
  function squeezes(s) {
    if (!s.querySelector(":scope > pre")) return false;
    var box = s.getBoundingClientRect(), k = box.width / s.offsetWidth || 1, end = H - parseFloat(getComputedStyle(s).paddingBottom);
    return Array.prototype.some.call(s.children, function (c) { return (c.getBoundingClientRect().bottom - box.top) / k + parseFloat(getComputedStyle(c).marginBottom) > end + 0.5 && !placed(c, s); });
  }
  /** Makes the pages of every slide that does not fit; `printed` says which those are and how many pages each takes. */
  function makePages() {
    var set = { id: "wd-set" + Date.now(), nodes: [], pages: slides.length };
    laidOut(function () {
      // a slide that fits, but whose box does not, is one page
      var long = slides.map(function (s) { return !!firstBelow(s, foot(s), fromTop(s)); });
      printed = slides.filter(function (s, i) { return long[i] || squeezes(s) || lowBoxes(s, foot(s)).length; }).map(function (s) {
        var limit = foot(s), top = head(s).top, pages = [firstPage(s, set)], more = long[slides.indexOf(s)];
        // what fits begins as low as on the slide, which may be centred
        var now = head(pages[0]), by = more || !now.node ? 0 : top - now.top;
        if (Math.abs(by) > 0.5) now.node.style.marginTop = parseFloat(getComputedStyle(now.node).marginTop) + by + "px";
        function cut(n) { var next = more && pages.length < 99 && goOn(pages[n], limit); if (next) pages.splice(n + 1, 0, next); }
        for (var n = 0; n < pages.length; n++) {
          cut(n);
          if (ownWidths(pages[n])) cut(n);
          trim(lowBoxes(pages[n], limit));
          set.nodes.push(pages[n]);
        }
        set.pages += n - 1;
        return { slide: slides.indexOf(s) + 1, pages: n };
      });
      // before the reader is put back where they were: until then the page has another height
      if (framed) giveBack();
      if (printed.length) onlyOnPaper(set);
    });
    sets.push(set);
    return set;
  }
  /** In a frame: makes the pages ahead and says how high paper has to be, in pages. */
  function paper() {
    var old = sets.splice(0), set = makePages();
    // the page around may be printed before it hears of the new number, so pages for the old one stay a moment longer
    old.forEach(function (o) { if (o.pages === set.pages) drop(o); else setTimeout(drop, 1000, o); });
    return set.pages;
  }
  // Columns stay as wide as they are on the slide, whatever a page has of it. When a wide table goes to the next page, what
  // stays would break into other lines, and they would end below the paper. Columns that reach past the side of the paper are
  // made to fit first. A page on which something then sticks out takes the widths its own content asks for.
  function roomIn(e) { var css = getComputedStyle(e); return e.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight); }
  function keepWidths(e, widths, all, room) {
    if (all > room + 1) {
      e.setAttribute("data-wd-wide", "");
      // the widest give way
      var left = room, most = 0;
      widths.slice().sort(function (a, b) { return a - b; }).forEach(function (w, i) { most = Math.min(w, left / (widths.length - i)); left -= most; });
      widths = widths.map(function (w) { return Math.min(w, most); });
      all = room;
    }
    if (e.tagName !== "TABLE") { e.style.gridTemplateColumns = widths.map(function (w) { return w + "px"; }).join(" "); return; }
    e.style.width = all + "px";
    e.style.tableLayout = "fixed";
    each(e.rows[0].cells, function (c, k) { c.style.width = widths[k] + "px"; });
  }
  function keepTable(table, from, room) { keepWidths(table, Array.from(from.rows[0].cells, function (c) { return c.offsetWidth; }), from.offsetWidth, room); }
  function keepTracks(page, from, fit) {
    var css = getComputedStyle(from), tracks = css.gridTemplateColumns.split(" ").map(parseFloat), all = tracks.reduce(function (a, w) { return a + w; }, 0);
    keepWidths(page, tracks, all, fit ? roomIn(from) - (tracks.length - 1) * (parseFloat(css.columnGap) || 0) : all);
  }
  /** Whether the page got other widths. */
  function ownWidths(page) {
    function out(e) { return e.scrollWidth > e.clientWidth + 1; }
    function wide(e, inside) { return e.hasAttribute("data-wd-wide") && Array.prototype.some.call(e.querySelectorAll(inside), out); }
    var tables = Array.prototype.filter.call(page.querySelectorAll("table"), function (t) { return wide(t, "th, td, pre"); });
    tables.forEach(function (t) {
      t.style.width = t.style.tableLayout = "";
      each(t.rows[0].cells, function (c) { c.style.width = ""; });
      keepTable(t, t, Infinity);
    });
    if (!wide(page, ".col, .col pre")) return tables.length > 0;
    page.style.gridTemplateColumns = "";
    keepTracks(page, page);
    return true;
  }
  /** The first thing on a slide or page, and how far down it begins. */
  function head(s) {
    var e = Array.prototype.filter.call(s.children, function (c) { return c.offsetHeight && !placed(c, s); })[0];
    return { node: e, top: e ? (e.getBoundingClientRect().top - s.getBoundingClientRect().top) / (s.getBoundingClientRect().width / s.offsetWidth || 1) : 0 };
  }
  function firstPage(s, set) {
    // a playing film would stop
    var page = s.cloneNode(true), tables = page.querySelectorAll("table"), kinds = framed ? "img,canvas" : "img,canvas,video", copies = page.querySelectorAll(kinds);
    each(s.querySelectorAll("table"), function (t, i) { if (t.rows.length && t.offsetWidth) keepTable(tables[i], t, headOf(t) ? Infinity : roomIn(t.parentNode)); });
    var rows = s.classList.contains("wd-rows");
    if (s.classList.contains("split") && !rows) keepTracks(page, s, true);
    Array.from(page.classList).forEach(function (c) { if (/^wd-/.test(c)) page.classList.remove(c); });
    page.classList.add("wd-page", set.id);
    page.classList.toggle("wd-rows", rows);
    s.parentNode.insertBefore(page, s.nextSibling);
    // a copy of a picture may still have to load, and a copied canvas is empty: the real one stands in while this is measured
    each(s.querySelectorAll(kinds), function (node, i) {
      var place = document.createComment("");
      node.replaceWith(place);
      copies[i].replaceWith(node);
      lent.push({ node: node, place: place, copy: copies[i] });
    });
    each(page.querySelectorAll(".notes"), function (e) { e.remove(); });
    s.classList.add("wd-paged-" + set.id);
    return page;
  }
  /** Moves what is below `limit` to a new page behind this one; null when there is nothing. Columns go on side by side. */
  function goOn(page, limit) {
    var all = parts(page), cols = Array.prototype.filter.call(page.children, function (c) { return c.classList.contains("col"); });
    all.forEach(function (p) { p.limit = limit - under(p.owner, page); });
    var over = all.filter(function (p) { return p.bottom > p.limit + 1 && !placed(p.owner, page); });
    if (!over.length) return null;
    if (page.classList.contains("wd-rows") || over.some(function (p) { return !cols.some(function (c) { return c.contains(p.node); }); })) cols = [];
    var next = page.cloneNode(false), moved = false, had = page.querySelectorAll(":scope > .col").length;
    next.style.counterIncrement = "none";
    (cols.length ? cols : [page]).forEach(function (flow) {
      var rest = takeRest(flow, page, all, limit), to = next;
      if (cols.length) { to = flow.cloneNode(false); if (!rest) to.style.visibility = "hidden"; next.appendChild(to); }
      if (rest) { to.appendChild(rest); moved = true; }
    });
    if (!moved) return null;
    // themes tell the first column from the others: those that are done are still counted
    for (var done = cols.length ? 0 : had - next.querySelectorAll(":scope > .col").length; done > 0; done--) {
      var past = el("div", "col");
      past.style.cssText = "position: absolute; visibility: hidden;";
      next.insertBefore(past, next.firstChild);
    }
    page.parentNode.insertBefore(next, page.nextSibling);
    return next;
  }
  var HEADING = /^H[1-6]$/;
  function headOf(table) {
    var row = table.rows[0];
    return row && !row.querySelector("td") ? row : null;
  }
  /** Takes out of `flow` what goes to the next page, cut between lines, rows, items and pictures. */
  function takeRest(flow, page, all, limit) {
    var mine = all.filter(function (p) { return flow.contains(p.node) && !placed(p.owner, page); });
    var p = mine.filter(function (p) { return p.bottom > p.limit + 1; })[0];
    if (!p) return null;
    function comesBefore(node) { return function (q) { return !node.contains(q.node) && !!(q.node.compareDocumentPosition(node) & 4); }; }
    // a head without rows, or a list without items, does not stay behind
    function outermost(node) {
      while (node.parentNode !== flow && !mine.some(function (q) { return node.parentNode.contains(q.node) && comesBefore(node)(q) && !inHead(q); })) node = node.parentNode;
      return node;
    }
    function inHead(q) { var row = q.owner.closest("tr"); return !!row && row === headOf(row.closest("table")); }
    var solid = p.owner.closest("tr"), range = document.createRange(), at = 0;
    if (solid && inHead(p)) solid = solid.closest("table");
    else if (solid) solid = spanned(solid);
    else solid = p.owner.closest("figure") || (p.node.nodeType === 3 ? null : p.node);
    var unit = outermost(solid || p.owner.closest("li,h1,h2,h3,h4,h5,h6") || p.node);
    var lead = mine.some(function (q) { return comesBefore(unit)(q) && !q.owner.closest("h1,h2,h3,h4,h5,h6"); });
    if (solid && !lead) {
      var box = solid.getBoundingClientRect(), tall = p.y(box.bottom) - p.y(unit.getBoundingClientRect().top);
      // higher than a page by itself: made smaller, and what comes after it goes on
      if (tall > limit - parseFloat(getComputedStyle(page).paddingTop) || !all.some(comesBefore(unit))) {
        range.setStartAfter(solid);
        range.setEndAfter(flow.lastChild);
        var after = mine.some(function (q) { return !solid.contains(q.node) && !comesBefore(solid)(q); }) ? cutOff(range, flow) : null;
        shrink(solid, flow, page, limit);
        return after;
      }
    }
    if (!solid && (!lead || unit === p.node || unit.nodeType === 3)) {
      at = above(p, p.limit);
      if (p.owner.closest("pre")) { if (at && p.node.data.charAt(at) === "\n") at++; }
      else while (at && /\s/.test(p.node.data.charAt(at))) at++;
    }
    if (at) range.setStart(p.node, at);
    else {
      for (var start = unit; start.previousElementSibling && HEADING.test(start.previousElementSibling.tagName) && all.some(comesBefore(start.previousElementSibling)); ) start = start.previousElementSibling;
      range.setStartBefore(outermost(start));
    }
    range.setEndAfter(flow.lastChild);
    return cutOff(range, flow);
  }
  // A cell over several rows keeps them together: the row where they begin.
  function spanned(row) {
    var rows = row.parentNode.rows || row.closest("table").rows, i = Array.prototype.indexOf.call(rows, row);
    for (var k = 0; k < i; k++) if (Array.prototype.some.call(rows[k].cells, function (c) { return k + c.rowSpan > i; })) return rows[k];
    return row;
  }
  // What is cut through is on both pages. There a table has its head again, a list counts on, and an item that goes on is no new item.
  function cutOff(range, flow) {
    var here = range.startContainer, cut = [];
    for (; here !== flow; here = here.parentNode) if (here.nodeType === 1) cut.unshift(here);
    var rest = range.extractContents(), to = rest;
    cut.forEach(function (from) {
      to = to.firstElementChild;
      if (from.tagName === "TABLE" && headOf(from)) {
        var head = from.tHead || headOf(from);
        to.insertBefore(head.cloneNode(true), to.firstChild);
        to = { firstElementChild: to.children[1] };
      } else if (from.tagName === "TABLE") {
        // the widths stand in the first row, and here that is another one
        each(from.rows[0].cells, function (c, k) { if (to.rows[0].cells[k]) to.rows[0].cells[k].style.width = c.style.width; });
      } else if (/^[OU]L$/.test(from.tagName)) {
        var n = from.querySelectorAll(":scope > li:not(.wd-cont)").length;
        if (from.tagName === "OL") to.start = from.start + n;
        to.style.counterReset = getComputedStyle(from).counterReset.replace(/-?\d+/g, function (at) { return +at + n; });
      } else if (/^(LI|BLOCKQUOTE)$/.test(from.tagName)) to.classList.add("wd-cont");
    });
    return rest;
  }
  function shrink(unit, flow, page, limit) {
    var box = unit, wide = unit.tagName === "TR" || unit.tagName === "TABLE";
    while (box.parentNode !== flow) box = box.parentNode;
    var was = box.getBoundingClientRect(), k = page.getBoundingClientRect().width / page.offsetWidth || 1, width = box.offsetWidth;
    var centred = getComputedStyle(page).alignItems === "center";
    function fits() { return !parts(page).some(function (p) { return box.contains(p.node) && p.bottom + under(p.owner, page) > limit + 1; }); }
    function size(z, w) {
      box.style.transform = "none";
      if (w) { box.style.maxWidth = "none"; box.style.width = w + "px"; }
      box.style.transformOrigin = "0 0";
      box.style.transform = "translateX(" + ((was.left - box.getBoundingClientRect().left) / k + (centred ? (width - box.offsetWidth * z) / 2 : 0)) + "px) scale(" + z + ")";
    }
    // smaller letters need fewer lines, so a row first gets more room for them
    for (var z = 0.95; wide && z > 0.3; z -= 0.05) { size(z, width / z); if (fits()) return; }
    size(1, width);
    for (z = 0.95; z > 0.02; z *= 0.95) { size(z); if (fits()) return; }
  }

  // ---- presenting a slide that does not fit: it scrolls ----
  var tail = 0;
  function room(s) { return s.classList.contains("wd-long") ? s.scrollHeight - s.clientHeight : 0; }
  function fitSlides() {
    if (mode !== "present") { laidOut(function () {}); return; }
    var long = unfit().filter(function (u) { return u.below !== null; }).map(function (u) { return u.slide - 1; });
    slides.forEach(function (s, i) {
      var is = long.indexOf(i) >= 0;
      ["before", "after"].forEach(function (side) {
        // what a theme draws in the lower half, such as a page number, would scroll into the middle of the lines
        var css = getComputedStyle(s, "::" + side), upper = parseFloat(css.top) + parseFloat(css.height) <= H / 2;
        if (!is || !s.classList.contains("wd-no-" + side)) s.classList.toggle("wd-no-" + side, is && !upper);
      });
      s.classList.toggle("wd-long", is);
      if (!is) s.scrollTop = 0;
    });
    keepClear();
  }
  // The page number, and "more below" of the same height, keep their size when the slide is scaled: on a small screen they
  // cover more of it. The studio hides the page number; "more below" alone counts there.
  function keepClear() {
    if (mode !== "present") return;
    var over = counter.getBoundingClientRect();
    if (!over.height) { below.classList.add("wd-on"); over = below.getBoundingClientRect(); }
    var scale = Math.min(window.innerWidth / W, window.innerHeight / H), bottom = (window.innerHeight + H * scale) / 2;
    tail = Math.max(H - foot(slides[index]), (bottom - over.top) / scale + 4);
    root.style.setProperty("--wd-tail", tail + "px");
    showBelow();
  }
  // One screen on or back within a slide that scrolls; false when there is no more of it. On goes to the first line that
  // is not whole yet, so none is only ever seen cut in two.
  function within(dir) {
    var s = slides[index], max = room(s), at = s.scrollTop, page = H - tail - 80;
    if (!max || (dir > 0 ? at >= max - 2 : at <= 2)) return false;
    var line = dir > 0 && firstBelow(s, at + H - tail);
    if (dir > 0 && !line) return false;
    var to = line && line.top - 40 > at + 8 ? line.top - 40 : at + dir * page;
    // a last bit of the way back is not worth a press of its own
    s.scrollTo({ top: dir < 0 && to < 80 ? 0 : to, behavior: "instant" });
    showBelow();
    return true;
  }
  function inView(e) {
    var s = slides[index], box = s.getBoundingClientRect(), k = box.width / s.offsetWidth || 1, r = e.getBoundingClientRect();
    return !room(s) || ((r.bottom - box.top) / k <= H - tail + 9 && r.top - box.top > -9 * k);
  }
  function showBelow() {
    var s = slides[index], max = room(s);
    below.classList.toggle("wd-on", mode === "present" && s.scrollTop < max - 2 && !!firstBelow(s, s.scrollTop + H - tail));
  }

  function tag(node, n) {
    if (node.classList.contains("notes")) return n;
    var kids = /^(UL|OL)$/.test(node.tagName) ? node.children
      : node.tagName === "TABLE" ? node.querySelectorAll("tr:not(.wd-fold)")
      : node.classList.contains("col") ? null : [node];
    if (!kids) { each(node.children, function (c) { n = tag(c, n); }); return n; }
    each(kids, function (k) { k.classList.add("wd-rv"); k.style.setProperty("--wd-i", n++); });
    return n;
  }

  // not getTotalLength(): one of a chart's two drawings is not rendered, and measuring that may throw
  function lineLength(points) {
    var sum = 0;
    for (var i = 1; i < points.length; i++) sum += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
    return sum;
  }

  slides.forEach(function (s) {
    each(s.querySelectorAll("table"), function (t) { if (!t.closest(".notes")) foldTable(t); });
    var n = 0;
    each(s.children, function (c) { n = tag(c, n); });
    each(s.querySelectorAll(".wd-chart svg"), function (g) { each(g.querySelectorAll(".wd-bar"), function (b, k) { b.style.setProperty("--wd-i", k); }); });
    each(s.querySelectorAll(".wd-chart polyline"), function (p) { p.style.setProperty("--wd-len", Math.ceil(lineLength(p.points))); });
  });

  function reveal(i) {
    var s = slides[i];
    if (s.classList.contains("wd-in")) return;
    s.classList.add("wd-in");
    swipeHints(s);
  }

  // ---- chrome ----
  var progress = el("div", "wd-progress");
  var counter = el("div", "wd-counter");
  var notesPanel = el("div", "wd-notes-panel");
  var tip = el("div", "wd-tip");
  var below = el("button", "wd-below");
  below.type = "button";
  below.tabIndex = -1;
  below.textContent = T.below + " ↓";
  below.onclick = function () { within(1); };
  // it takes no focus: the space bar would then both turn the page and press it
  below.onmousedown = function (e) { e.preventDefault(); };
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
  [progress, counter, notesPanel, nav, tip, below].forEach(function (e) { body.appendChild(e); });

  // ---- modes ----
  function setMode(m) {
    if (m !== "present" && m !== "read") m = "web";
    if (m === mode) return;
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
        each(parent.querySelectorAll(":scope > .wd-page"), function (p) { deck.insertBefore(p, parent); });
        parent.remove();
      }
    });
    layout();
    go(index, m === "present" ? step : "end", true);
    fitSlides();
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
    } else phoneTables();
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
    if (changed) slides[i].scrollTop = 0;
    showBelow();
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
    var e = steps(slides[index])[step];
    if (e) {
      var moved = !inView(e) && within(1);
      if (!moved || inView(e)) go(index, step + 1);
    } else if (within(1)) return;
    else if (index < slides.length - 1) go(index + 1, 0);
  }
  function prev() {
    var e = steps(slides[index])[step - 1];
    if (!(e && inView(e)) && within(-1)) return;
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

  var tx = null, ty = 0;
  deck.addEventListener("touchstart", function (e) { tx = e.touches[0].clientX; ty = e.touches[0].clientY; }, { passive: true });
  deck.addEventListener("touchend", function (e) {
    if (mode !== "present" || tx === null) return;
    var dx = e.changedTouches[0].clientX - tx; tx = null;
    if (room(slides[index]) && Math.abs(e.changedTouches[0].clientY - ty) > Math.abs(dx)) return;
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
    keepClear();
    if (mode === "web") slides.forEach(function (s) { if (s.classList.contains("wd-in")) swipeHints(s); });
    askTick();
  });
  window.addEventListener("hashchange", function () {
    var n = parseInt((location.hash.match(/^#\/(\d+)/) || [])[1], 10);
    if (n && n - 1 !== index) jump(n - 1);
  });
  // paper shows a slide from its top, and the presentation goes on where it was
  var left = null;
  window.addEventListener("beforeprint", function () {
    body.classList.remove("wd-show-notes");
    left = { slide: slides[index], at: slides[index].scrollTop };
    left.slide.scrollTop = 0;
    if (!framed) { unpage(); makePages(); }
  });
  window.addEventListener("afterprint", function () { if (!framed) unpage(); if (left) left.slide.scrollTop = left.at; left = null; });

  deck.addEventListener("scroll", function () { if (mode === "present") showBelow(); }, { capture: true, passive: true });
  // A font or a picture that arrives late changes how much there is. Those that arrive together are measured once, and not
  // while the reader is scrolling: measuring would stop the slide under the wheel or the finger.
  var late = null;
  function fitLate() { clearTimeout(late); late = setTimeout(function () { late = null; fitSlides(); }, 200); }
  ["wheel", "touchstart", "touchmove", "scroll"].forEach(function (type) {
    deck.addEventListener(type, function () { if (late !== null) fitLate(); }, { capture: true, passive: true });
  });
  deck.addEventListener("load", fitLate, true);
  if (document.fonts) {
    document.fonts.ready.then(fitLate);
    document.fonts.addEventListener("loadingdone", fitLate);
  }

  // ---- boot ----
  var start = parseInt((location.hash.match(/^#\/(\d+)/) || [])[1], 10);
  if (start) index = Math.min(slides.length, start) - 1;
  var params = new URLSearchParams(location.search);
  // embedders (thumbnails, PDF, the studio preview) pin the mode; everyone else gets the web form
  var pinned = document.querySelector('meta[name="webdeck:mode"]');
  setMode(params.get("mode") || (pinned && pinned.content) || "web");

  window.webdeck = {
    next: next, prev: prev, go: function (i) { jump(i - 1); }, setMode: setMode, unfit: unfit, paper: paper,
    get printed() { return printed; },
    get index() { return index + 1; }, get total() { return slides.length; }, get mode() { return mode; }
  };
  window.dispatchEvent(new CustomEvent("webdeck:ready"));
})();
