// KilPen direction B. Menu, sub-menus, theme switch, tabs. Nothing else.
(function () {
  var d = document, root = d.documentElement;

  // mobile menu
  var burger = d.querySelector(".top__burger"), nav = d.getElementById("nav");
  if (burger && nav) {
    burger.addEventListener("click", function () {
      var open = nav.classList.toggle("is-open");
      burger.setAttribute("aria-expanded", open ? "true" : "false");
    });
  }

  // sub-menus (desktop): click or keyboard; hover is CSS
  var subs = d.querySelectorAll(".nav__item--sub > .nav__link");
  function closeAll(except) {
    subs.forEach(function (b) { if (b !== except) b.setAttribute("aria-expanded", "false"); });
  }
  subs.forEach(function (b) {
    b.addEventListener("click", function () {
      var open = b.getAttribute("aria-expanded") === "true";
      closeAll(b);
      b.setAttribute("aria-expanded", open ? "false" : "true");
    });
  });
  d.addEventListener("click", function (e) { if (!e.target.closest(".nav__item--sub")) closeAll(); });
  d.querySelectorAll(".nav__item--sub").forEach(function (li) {
    li.addEventListener("focusout", function (e) {
      if (!e.relatedTarget || !li.contains(e.relatedTarget)) li.querySelector(".nav__link").setAttribute("aria-expanded", "false");
    });
  });
  d.addEventListener("keydown", function (e) {
    if (e.key !== "Escape") return;
    closeAll();
    if (nav && nav.classList.contains("is-open")) { nav.classList.remove("is-open"); burger.setAttribute("aria-expanded", "false"); burger.focus(); }
  });

  // theme: auto -> light -> dark
  var tbtn = d.querySelector("[data-theme-toggle]");
  if (tbtn) {
    var label = tbtn.querySelector("[data-theme-label]");
    var order = ["auto", "light", "dark"];
    var cur = function () { return root.dataset.theme || "auto"; };
    var paint = function () { label.textContent = cur(); tbtn.setAttribute("aria-label", "Colour theme: " + cur() + ". Change theme"); };
    paint();
    tbtn.addEventListener("click", function () {
      var next = order[(order.indexOf(cur()) + 1) % 3];
      if (next === "auto") { delete root.dataset.theme; } else { root.dataset.theme = next; }
      try { next === "auto" ? localStorage.removeItem("kp-theme") : localStorage.setItem("kp-theme", next); } catch (e) {}
      paint();
    });
  }

  // "on this page": mark the section being read
  var tocLinks = d.querySelectorAll(".toc--side a[href^='#']");
  if (tocLinks.length && "IntersectionObserver" in window) {
    var heads = [];
    tocLinks.forEach(function (a) { var h = d.getElementById(decodeURIComponent(a.hash.slice(1))); if (h) heads.push([h, a]); });
    var mark = function () {
      var cur = null;
      heads.forEach(function (p) { if (p[0].getBoundingClientRect().top < window.innerHeight * 0.35) cur = p[1]; });
      tocLinks.forEach(function (a) { if (a === cur) a.setAttribute("aria-current", "true"); else a.removeAttribute("aria-current"); });
    };
    var io = new IntersectionObserver(mark, { rootMargin: "0px 0px -65% 0px", threshold: [0, 1] });
    heads.forEach(function (p) { io.observe(p[0]); });
    mark();
  }

  // tabs shortcode
  d.querySelectorAll(".tabs").forEach(function (tabs, t) {
    var panels = tabs.querySelectorAll(".tabs__panel");
    if (panels.length < 2) return;
    var list = d.createElement("div");
    list.className = "tabs__nav"; list.setAttribute("role", "tablist");
    var btns = [];
    function pick(i, focus) {
      btns.forEach(function (b, j) {
        b.setAttribute("aria-selected", j === i ? "true" : "false"); b.tabIndex = j === i ? 0 : -1;
        panels[j].hidden = j !== i;
      });
      if (focus) btns[i].focus();
    }
    panels.forEach(function (p, i) {
      var b = d.createElement("button");
      b.type = "button"; b.className = "tabs__btn"; b.id = "tab-" + t + "-" + i;
      b.setAttribute("role", "tab"); b.textContent = p.dataset.tabTitle || "Tab " + (i + 1);
      p.id = "panel-" + t + "-" + i; p.setAttribute("role", "tabpanel"); p.setAttribute("aria-labelledby", b.id);
      b.setAttribute("aria-controls", p.id);
      b.addEventListener("click", function () { pick(i); });
      b.addEventListener("keydown", function (e) {
        if (e.key === "ArrowRight") pick((i + 1) % btns.length, true);
        if (e.key === "ArrowLeft") pick((i - 1 + btns.length) % btns.length, true);
      });
      btns.push(b); list.appendChild(b);
    });
    tabs.insertBefore(list, tabs.firstChild);
    pick(0);
  });

  // wide tables scroll inside the column
  d.querySelectorAll(".prose table").forEach(function (tb) {
    if (tb.parentElement.classList.contains("tablewrap")) return;
    var w = d.createElement("div"); w.className = "tablewrap"; w.tabIndex = 0;
    tb.parentNode.insertBefore(w, tb); w.appendChild(tb);
  });
})();
