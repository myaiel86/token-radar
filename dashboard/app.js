// Token Radar page: filter, sort and inspect the board that data.js
// carries. The page never fetches anything: every figure it shows comes
// from window.RADAR, and the detail view recomputes a row's implied value
// from the same figures, so the page and board.json cannot drift apart.

(function () {
  "use strict";
  var data = window.RADAR;
  if (!data || !data.rows) return;

  var rows = data.rows;
  var live = data.live || [];
  var maxValue = 0;
  rows.forEach(function (r) { if (r.implied_value_usd > maxValue) maxValue = r.implied_value_usd; });

  var state = { q: "", cat: "", tab: "pre", sort: "rank", dir: 1 };
  var savedHash = "";

  function $(id) { return document.getElementById(id); }

  function money(v) {
    if (v >= 1e9) return "$" + (v / 1e9).toFixed(2) + "B";
    if (v >= 1e6) return "$" + (v / 1e6).toFixed(1) + "M";
    if (v >= 1e3) return "$" + (v / 1e3).toFixed(1) + "K";
    return "$" + Math.round(v);
  }
  function ageText(days) {
    if (days === null || days === undefined) return "—";
    if (days >= 365) return (days / 365).toFixed(1) + "y";
    return days + "d";
  }
  function growthText(change) {
    if (change === null || change === undefined) return { text: "—", cls: "" };
    var sign = change >= 0 ? "+" : "";
    return { text: sign + change.toFixed(2) + "%", cls: change >= 0 ? "up" : "down" };
  }
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

  // -- header and stats -------------------------------------------------
  $("snap-date").textContent = "Snapshot " + data.asOf;
  $("stat-watch").textContent = data.watchlistCovered + " / " + data.watchlistTotal;
  $("stat-rows").textContent = String(data.rowsCount);
  $("stat-early").textContent = String(data.earlyCount);
  $("stat-live").textContent = String(data.liveCount);
  $("fit-line").textContent =
    "fitted from " + data.fit.n + " live-token protocols: log10(mcap/TVL) = " +
    data.fit.intercept.toFixed(3) + " + " + data.fit.slope.toFixed(3) + " x log10(TVL)";

  var catSel = $("cat");
  var cats = [];
  rows.forEach(function (r) {
    var c = r.category || "No category";
    if (cats.indexOf(c) === -1) cats.push(c);
  });
  cats.sort();
  cats.forEach(function (c) {
    var opt = document.createElement("option");
    opt.value = c;
    opt.textContent = c;
    catSel.appendChild(opt);
  });

  // -- filtering and sorting --------------------------------------------
  function visibleRows() {
    var q = state.q.trim().toLowerCase();
    var list = rows.filter(function (r) {
      if (state.cat && (r.category || "No category") !== state.cat) return false;
      if (!q) return true;
      var hay = (r.name + " " + (r.category || "") + " " + r.chains.join(" ")).toLowerCase();
      return hay.indexOf(q) !== -1;
    });
    var key = state.sort;
    var dir = state.dir;
    function val(r) {
      if (key === "rank") return r.rank;
      if (key === "name") return r.name.toLowerCase();
      if (key === "tvl") return r.tvl_usd;
      if (key === "growth") return r.change_7d;
      if (key === "age") return r.age_days;
      if (key === "peer") return r.peer_multiple;
      return r.implied_value_usd;
    }
    list.sort(function (a, b) {
      var va = val(a), vb = val(b);
      if (va === null || va === undefined) return 1;
      if (vb === null || vb === undefined) return -1;
      if (va < vb) return -1 * dir;
      if (va > vb) return 1 * dir;
      return a.slug < b.slug ? -1 : 1;
    });
    return list;
  }

  function render() {
    var isLive = state.tab === "live";
    $("tab-pre").classList.toggle("on", !isLive);
    $("tab-live").classList.toggle("on", isLive);
    $("tab-pre").setAttribute("aria-pressed", String(!isLive));
    $("tab-live").setAttribute("aria-pressed", String(isLive));
    $("board").hidden = isLive;
    $("live-board").hidden = !isLive;
    if (isLive) {
      $("table-note").textContent =
        "Live-token protocols set aside: their tokens already trade, so they are not ranked. Top " + live.length + " by TVL.";
      renderLive();
      $("shown").textContent = live.length + " rows shown";
      return;
    }
    $("table-note").textContent =
      "Pre-token protocols, strongest implied value first. Select a row for its model and farm plan.";
    var list = visibleRows();
    var body = $("rows");
    body.innerHTML = "";
    list.forEach(function (r) {
      var tr = document.createElement("tr");
      tr.tabIndex = 0;
      tr.dataset.slug = r.slug;
      var g = growthText(r.change_7d);
      var rankTd = document.createElement("td");
      rankTd.className = "num";
      rankTd.textContent = String(r.rank);
      tr.appendChild(rankTd);

      var nameTd = document.createElement("td");
      var nameDiv = document.createElement("div");
      nameDiv.className = "name";
      nameDiv.textContent = r.name;
      var subDiv = document.createElement("div");
      subDiv.className = "sub";
      subDiv.textContent = (r.category || "No category") + " on " + (r.chains.slice(0, 2).join(", ") || "—");
      nameTd.appendChild(nameDiv);
      nameTd.appendChild(subDiv);
      tr.appendChild(nameTd);

      var tvlTd = document.createElement("td");
      tvlTd.className = "num";
      tvlTd.textContent = money(r.tvl_usd);
      tr.appendChild(tvlTd);

      var gTd = document.createElement("td");
      gTd.className = "num " + g.cls;
      gTd.textContent = g.text;
      tr.appendChild(gTd);

      var ageTd = document.createElement("td");
      ageTd.className = "num";
      ageTd.textContent = ageText(r.age_days);
      tr.appendChild(ageTd);

      var peerTd = document.createElement("td");
      peerTd.className = "num";
      peerTd.textContent = r.peer_multiple.toFixed(3) + "x";
      tr.appendChild(peerTd);

      var valTd = document.createElement("td");
      valTd.className = "num";
      var valDiv = document.createElement("div");
      valDiv.textContent = money(r.implied_value_usd);
      var bar = document.createElement("div");
      bar.className = "bar";
      var fill = document.createElement("i");
      fill.style.width = Math.max(2, (r.implied_value_usd / maxValue) * 100).toFixed(1) + "%";
      bar.appendChild(fill);
      valTd.appendChild(valDiv);
      valTd.appendChild(bar);
      tr.appendChild(valTd);

      var tokTd = document.createElement("td");
      var chip = document.createElement("span");
      chip.className = "chip";
      chip.textContent = "no token";
      tokTd.appendChild(chip);
      tr.appendChild(tokTd);

      tr.addEventListener("click", function () { openDetail(r.slug); });
      tr.addEventListener("keydown", function (e) {
        if (e.key === "Enter") openDetail(r.slug);
      });
      body.appendChild(tr);
    });
    $("shown").textContent = list.length + " rows shown";
    markSortHeaders();
  }

  function renderLive() {
    var body = $("live-rows");
    body.innerHTML = "";
    live.forEach(function (p) {
      var tr = document.createElement("tr");
      var nameTd = document.createElement("td");
      var nameDiv = document.createElement("div");
      nameDiv.className = "name";
      nameDiv.textContent = p.name;
      var subDiv = document.createElement("div");
      subDiv.className = "sub";
      subDiv.textContent = p.slug;
      nameTd.appendChild(nameDiv);
      nameTd.appendChild(subDiv);
      tr.appendChild(nameTd);
      var catTd = document.createElement("td");
      catTd.textContent = p.category || "No category";
      tr.appendChild(catTd);
      var tvlTd = document.createElement("td");
      tvlTd.className = "num";
      tvlTd.textContent = money(p.tvl_usd);
      tr.appendChild(tvlTd);
      var mcTd = document.createElement("td");
      mcTd.className = "num";
      mcTd.textContent = money(p.mcap_usd);
      tr.appendChild(mcTd);
      var tokTd = document.createElement("td");
      var chip = document.createElement("span");
      chip.className = "chip live";
      chip.textContent = "has token";
      tokTd.appendChild(chip);
      tr.appendChild(tokTd);
      body.appendChild(tr);
    });
  }

  function markSortHeaders() {
    document.querySelectorAll("#board thead button").forEach(function (btn) {
      var base = btn.dataset.sort;
      var label = base === "rank" ? "Rank" : base === "name" ? "Protocol" :
        base === "tvl" ? "TVL" : base === "growth" ? "7D" :
        base === "age" ? "Age" : base === "peer" ? "Peer mult" : "Implied value";
      btn.textContent = label + (state.sort === base ? (state.dir === 1 ? " ↑" : " ↓") : "");
    });
  }

  // -- detail dialog ------------------------------------------------------
  function recomputedValue(r) {
    var growth = r.change_7d === null || r.change_7d === undefined
      ? 1 : 1 + (clamp(r.change_7d, -60, 120) / 100) * 0.5;
    var age = r.age_days === null || r.age_days === undefined ? 365 : r.age_days;
    var maturity = 0.6 + (Math.min(age, 1095) / 1095) * 0.4;
    return {
      growth: growth,
      maturity: maturity,
      value: Math.round(r.tvl_usd * r.peer_multiple * growth * maturity),
    };
  }

  function openDetail(slug) {
    var r = null;
    rows.forEach(function (row) { if (row.slug === slug) r = row; });
    if (!r) return;
    savedHash = location.hash;
    var rec = recomputedValue(r);
    $("dlg-rank").textContent = "Rank " + r.rank + " of " + rows.length;
    $("dlg-name").textContent = r.name;
    $("dlg-sub").textContent =
      (r.category || "No category") + " on " + (r.chains.join(", ") || "—");
    var brk = $("dlg-break");
    brk.innerHTML = "";
    var items = [
      ["TVL", money(r.tvl_usd)],
      ["Seven-day growth", growthText(r.change_7d).text],
      ["Age with no token", ageText(r.age_days)],
      ["Peer multiple", r.peer_multiple.toFixed(3) + "x"],
      ["Growth multiplier", rec.growth.toFixed(4)],
      ["Maturity multiplier", rec.maturity.toFixed(4)],
      ["Implied value", money(r.implied_value_usd)],
    ];
    items.forEach(function (pair) {
      var wrap = document.createElement("div");
      var dt = document.createElement("dt");
      dt.textContent = pair[0];
      var dd = document.createElement("dd");
      dd.textContent = pair[1];
      wrap.appendChild(dt);
      wrap.appendChild(dd);
      brk.appendChild(wrap);
    });
    $("dlg-recompute").textContent =
      "Model radar-2: the same function scores every protocol. The page recomputes this row as " +
      money(rec.value) + ", the same number board.json carries. This is an estimate, not a price.";
    var steps = $("dlg-steps");
    steps.innerHTML = "";
    r.farm_steps.forEach(function (step) {
      var li = document.createElement("li");
      var cut = step.indexOf(" Cost: ");
      var main = cut === -1 ? step : step.slice(0, cut);
      var tail = cut === -1 ? "" : step.slice(cut + 1);
      li.appendChild(document.createTextNode(main));
      if (tail) {
        var cost = document.createElement("span");
        cost.className = "cost";
        cost.textContent = tail;
        li.appendChild(cost);
      }
      steps.appendChild(li);
    });
    $("overlay").hidden = false;
    if (location.hash !== "#p=" + slug) {
      history.replaceState(null, "", "#p=" + slug);
    }
    $("dlg-close").focus();
  }

  function closeDetail() {
    $("overlay").hidden = true;
    var h = savedHash || "";
    if (h.indexOf("#p=") === 0) h = "";
    history.replaceState(null, "", h || "#");
    applyHash(false);
  }

  $("dlg-close").addEventListener("click", closeDetail);
  $("overlay").addEventListener("click", function (e) {
    if (e.target === $("overlay")) closeDetail();
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && !$("overlay").hidden) closeDetail();
  });

  // -- controls -----------------------------------------------------------
  $("q").addEventListener("input", function () {
    state.q = $("q").value;
    syncHash();
    render();
  });
  catSel.addEventListener("change", function () {
    state.cat = catSel.value;
    syncHash();
    render();
  });
  $("tab-pre").addEventListener("click", function () {
    state.tab = "pre";
    render();
  });
  $("tab-live").addEventListener("click", function () {
    state.tab = "live";
    render();
  });
  document.querySelectorAll("#board thead button").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var key = btn.dataset.sort;
      if (state.sort === key) {
        state.dir = -state.dir;
      } else {
        state.sort = key;
        state.dir = key === "name" ? 1 : -1;
        if (key === "rank") state.dir = 1;
      }
      render();
    });
  });

  function syncHash() {
    var parts = [];
    if (state.q) parts.push("q=" + encodeURIComponent(state.q));
    if (state.cat) parts.push("category=" + encodeURIComponent(state.cat));
    history.replaceState(null, "", parts.length ? "#" + parts.join("&") : "#");
  }

  function applyHash(openDialog) {
    var raw = location.hash.replace(/^#/, "");
    var params = {};
    raw.split("&").forEach(function (part) {
      var eq = part.indexOf("=");
      if (eq > 0) params[part.slice(0, eq)] = decodeURIComponent(part.slice(eq + 1));
    });
    if (params.q !== undefined) {
      state.q = params.q;
      $("q").value = params.q;
    }
    if (params.category !== undefined) {
      state.cat = params.category;
      catSel.value = params.category;
    }
    render();
    if (openDialog && params.p) openDetail(params.p);
  }

  window.addEventListener("hashchange", function () { applyHash(true); });
  applyHash(true);
})();
