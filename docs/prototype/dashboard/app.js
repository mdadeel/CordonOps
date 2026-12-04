(function () {
  "use strict";

  var F = window.FIXTURES;
  var KEY = F.storageKey;
  var toastRoot = document.getElementById("toasts");
  var modalRoot = document.getElementById("modalRoot");
  var viewRoot = document.getElementById("view");
  var storageWarning = false;
  var state = loadState();
  var activeFilter = "All";

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function mergeDefaults(base, saved) {
    var out = clone(base);
    if (!saved || typeof saved !== "object") return out;
    Object.keys(saved).forEach(function (key) {
      if (saved[key] && typeof saved[key] === "object" && !Array.isArray(saved[key]) && out[key] && typeof out[key] === "object" && !Array.isArray(out[key])) {
        out[key] = mergeDefaults(out[key], saved[key]);
      } else {
        out[key] = saved[key];
      }
    });
    return out;
  }

  function loadState() {
    try {
      var raw = window.localStorage.getItem(KEY);
      return raw ? mergeDefaults(F.initialState, JSON.parse(raw)) : clone(F.initialState);
    } catch (error) {
      console.error("Could not restore the operator console fixture state.", error);
      storageWarning = true;
      return clone(F.initialState);
    }
  }

  function saveState() {
    try {
      window.localStorage.setItem(KEY, JSON.stringify(state));
    } catch (error) {
      console.error("Could not persist the operator console fixture state.", error);
      storageWarning = true;
      showToast("503 STORAGE_UNAVAILABLE", "Demo state could not be saved.", "Check browser storage permissions.", "error");
    }
  }

  function esc(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function currentRole() {
    return F.roles.filter(function (role) { return role.id === state.role; })[0] || F.roles[0];
  }

  function incidentState(id) {
    if (!state.incidents[id]) {
      state.incidents[id] = clone(F.initialState.incidents["INC-004"]);
      var record = currentIncidentRecord(id);
      if (record) state.incidents[id].status = record.status;
    }
    return state.incidents[id];
  }

  function nowDate() {
    return new Date(state.clockUtc || F.initialClockUtc);
  }

  function bstTime(utc) {
    var date = new Date(utc || state.clockUtc || F.initialClockUtc);
    date.setUTCHours(date.getUTCHours() + 6);
    var two = function (n) { return ("0" + n).slice(-2); };
    return date.getUTCFullYear() + "-" + two(date.getUTCMonth() + 1) + "-" + two(date.getUTCDate()) +
      " " + two(date.getUTCHours()) + ":" + two(date.getUTCMinutes()) + ":" + two(date.getUTCSeconds()) + " BST";
  }

  function advanceClock() {
    var date = nowDate();
    date.setUTCMinutes(date.getUTCMinutes() + 1);
    state.clockUtc = date.toISOString();
  }

  function appendEvent(type, note, actor, seed) {
    advanceClock();
    var eventActor = actor || currentRole().actor;
    state.events.unshift({
      time: bstTime(state.clockUtc).slice(11, 16),
      actor: eventActor,
      actorType: eventActor === "agent" ? "agent" : eventActor === "platform" || eventActor === "system" ? "platform" : "human",
      type: type,
      note: note,
      seed: !!seed
    });
    saveState();
  }

  function showToast(code, message, detail, kind) {
    var item = document.createElement("div");
    item.className = "toast " + (kind || "ok");
    item.setAttribute("role", "status");
    item.innerHTML = '<strong class="toast-code">' + esc(code) + '</strong><p>' + esc(message) +
      '</p>' + (detail ? '<small>' + esc(detail) + '</small>' : "");
    toastRoot.appendChild(item);
    window.setTimeout(function () {
      if (item.parentNode) item.parentNode.removeChild(item);
    }, 5200);
  }

  function routeInfo() {
    var hash = window.location.hash || "#/overview";
    var raw = hash.replace(/^#/, "");
    if (raw.charAt(0) !== "/") raw = "/" + raw;
    var parts = raw.split("?");
    var path = parts[0].replace(/\/+$/, "") || "/overview";
    var query = {};
    if (parts[1]) {
      parts[1].split("&").forEach(function (pair) {
        var bits = pair.split("=");
        query[decodeURIComponent(bits[0] || "")] = decodeURIComponent(bits.slice(1).join("=") || "");
      });
    }
    return { path: path, query: query };
  }

  function go(path) {
    window.location.hash = "#" + path;
  }

  function routeHref(path) {
    return "#" + path;
  }

  function isReadOnly() {
    return !state.telemetryA && !state.telemetryB;
  }

  function navActive(itemRoute, path) {
    if (path.indexOf("/incidents/") === 0) return itemRoute === "/incidents";
    return path === itemRoute;
  }

  function incidentCounts() {
    var open = 0;
    var pending = 0;
    F.incidents.forEach(function (item) {
      var s = state.incidents[item.id] && state.incidents[item.id].status || item.status;
      if (s !== "RESOLVED") open += 1;
      if (item.id === "INC-004" && state.incidents[item.id] && state.incidents[item.id].approval === "pending") pending += 1;
    });
    return { open: open, pending: pending };
  }

  function renderTopbar() {
    var top = document.getElementById("topbar");
    var role = currentRole();
    var health = state.apiInstances === 0 || isReadOnly() ? "bad" :
      (state.apiInstances < 2 || !state.workerUp || state.reasoning === "fault" || !state.telemetryA || !state.telemetryB ? "warn" : "ok");
    var healthText = state.apiInstances + "/2 · worker " + (state.workerUp ? "ok" : "down") +
      " · LLM " + (state.reasoning === "fault" ? "rules" : "ok");
    var autonomy = "";
    ["L0", "L1", "L2", "L3"].forEach(function (label, index) {
      autonomy += '<button type="button" data-action="set-autonomy" data-level="' + index +
        '" aria-pressed="' + (state.autonomy === index ? "true" : "false") +
        '" aria-label="Set autonomy ' + label + '"' + (state.killSwitch && index > 0 ? " disabled" : "") + ">" + label + "</button>";
    });
    var roleOptions = F.roles.map(function (entry) {
      return '<option value="' + esc(entry.id) + '"' + (entry.id === role.id ? " selected" : "") + ">" +
        esc(entry.label + " · " + entry.actor) + "</option>";
    }).join("");
    top.innerHTML =
      '<a class="brand" href="#/overview" aria-label="CHA-BAGAN OPS AI overview"><span class="brand-mark" aria-hidden="true"></span><span>CHA-BAGAN OPS AI</span></a>' +
      '<span class="env-chip">Kolapata Pay · prod-mesh · fixture replay</span><span class="topbar-spacer"></span>' +
      '<span class="clock" id="fixture-clock">' + esc(bstTime(state.clockUtc)) + "</span>" +
      '<a class="system-pill" href="#/health" aria-label="Platform health: ' + esc(healthText) + '">' +
      '<span class="status-dot ' + health + '"></span>API ' + esc(healthText) + "</a>" +
      '<div class="autonomy-control" role="group" aria-label="Autonomy level">' + autonomy + "</div>" +
      '<button class="btn btn-danger btn-small" type="button" data-action="toggle-kill" aria-pressed="' +
      (state.killSwitch ? "true" : "false") + '">' + (state.killSwitch ? "Kill switch on" : "Kill switch") + "</button>" +
      '<label class="sr-only" for="role-select">Active role</label><select class="role-select" id="role-select" data-action="change-role" aria-label="Active role">' +
      roleOptions + "</select>";
  }

  function renderSidebar(path) {
    var side = document.getElementById("sidebar");
    var counts = incidentCounts();
    var groups = F.nav.map(function (group) {
      var links = group.items.map(function (item) {
        var badge = item.badge === "incidents" ? '<span class="nav-badge">' + counts.open + "</span>" :
          item.badge === "approvals" && counts.pending ? '<span class="nav-badge warn">' + counts.pending + "</span>" :
          item.tag ? '<span class="nav-tag">' + esc(item.tag) + "</span>" : "";
        return '<a class="nav-link" href="' + routeHref(item.route) + '"' +
          (navActive(item.route, path) ? ' aria-current="page"' : "") + ">" +
          esc(item.label) + badge + "</a>";
      }).join("");
      return '<nav class="nav-group" aria-label="' + esc(group.group) + '"><p class="nav-heading">' +
        esc(group.group) + "</p>" + links + "</nav>";
    }).join("");
    side.innerHTML = groups +
      '<div class="sidebar-footer"><p>Fixture replay of the Kolapata Pay mesh. Every person, service and record here is fictional.</p>' +
      '<button class="btn btn-small" type="button" data-action="reset">Reset demo</button>' +
      '<a class="back-link" href="/">← Back to landing</a></div>';
  }

  function renderBanners() {
    var root = document.getElementById("banners");
    var banners = [];
    if (state.killSwitch) banners.push('<div class="banner banner--danger"><span class="status-dot bad"></span><div><strong>KILL SWITCH · L0</strong><p>Every incident is in observe-only mode. Execute returns 409 AUTONOMY_L0.</p></div></div>');
    if (isReadOnly()) banners.push('<div class="banner banner--danger"><span class="status-dot bad"></span><div><strong>READ ONLY · 503</strong><p>Both telemetry paths are down. All writes are blocked until a path returns.</p></div></div>');
    else if (!state.telemetryA || !state.telemetryB) banners.push('<div class="banner banner--warn"><span class="status-dot warn"></span><div><strong>TELEMETRY FAILOVER</strong><p>One telemetry path is down. Reads fail over to the remaining path.</p></div></div>');
    if (state.reasoning === "fault") banners.push('<div class="banner banner--warn"><span class="status-dot warn"></span><div><strong>REASONING FALLBACK</strong><p>Model adapter fault. Rules continue attribution from evidence.</p></div></div>');
    if (!state.workerUp) banners.push('<div class="banner banner--warn"><span class="status-dot warn"></span><div><strong>WORKER DOWN</strong><p>Approved execution is queued in the outbox and will run when the worker returns.</p></div></div>');
    if (storageWarning) banners.push('<div class="banner banner--warn"><span class="status-dot warn"></span><div><strong>LOCAL STORAGE</strong><p>Browser storage is unavailable; this session may not persist after reload.</p></div></div>');
    root.innerHTML = banners.join("");
  }

  function pageHead(eyebrow, title, sub, actions) {
    return '<header class="page-head"><div class="page-head-copy"><p class="eyebrow">' + esc(eyebrow) +
      '</p><h1>' + esc(title) + '</h1><p class="page-sub">' + esc(sub) + "</p></div>" +
      (actions ? '<div class="head-actions">' + actions + "</div>" : "") + "</header>";
  }

  function seedChip(seed) {
    return seed ? '<span class="chip seed-chip" title="Demo-only value not specified in the source facts">SEED</span>' : "";
  }

  function chip(label, kind) {
    return '<span class="chip' + (kind ? " chip--" + kind : "") + '">' + esc(label) + "</span>";
  }

  function statusChip(value) {
    var kind = value === "SEV-1" || value === "UNATTRIBUTED" || value === "ESCALATED" ? "danger" :
      value === "HELD" || value === "AWAITING_APPROVAL" || value === "NEEDS_REVIEW" ? "warn" :
      value === "RESOLVED" || value === "APPROVED" ? "ok" : "";
    return chip(value.replace(/_/g, " "), kind);
  }

  function countOpen() {
    return F.incidents.filter(function (item) {
      var s = state.incidents[item.id] && state.incidents[item.id].status || item.status;
      return s !== "RESOLVED";
    }).length;
  }

  function sloResult(scenario, objective) {
    var selected = scenario || state.selectedScenario || "A";
    var objectiveValue = Number(objective || state.objective || 99.9);
    var data;
    if (selected === "A") {
      data = { total: 30000, failed: 4260, sli: 85.8, label: "4,260 / 30,000 failed", seed: false };
    } else if (selected === "B") {
      if (state.canaryExcluded) data = { total: 25758, failed: 18, sli: 99.930103, label: "4,242 canary failures excluded; 18 / 25,758 stable failures", seed: false };
      else data = { total: 30000, failed: 4260, sli: 85.8, label: "Canary included: 4,260 / 30,000 failed", seed: false };
    } else if (selected === "D") {
      if (state.retriesExcluded) data = { total: 30000, failed: 1200, sli: 96, label: "3,600 / 32,400 attempts; 2,400 retries excluded", seed: false };
      else data = { total: 32400, failed: 3600, sli: 88.888889, label: "Retries included: 3,600 / 32,400 failed", seed: false };
    } else {
      data = { total: null, failed: null, sli: null, label: state.mesh429Excluded ? "9,000 mesh 429s excluded; base request count unavailable" : "Mesh 429 exclusion off; base request count unavailable", seed: false };
    }
    var allowed = 100 - objectiveValue;
    data.objective = objectiveValue;
    data.allowed = allowed;
    data.errorRate = data.sli == null ? null : 100 - data.sli;
    data.shortBurn = data.errorRate == null || allowed <= 0 ? null : data.errorRate / allowed;
    data.budgetUsed = data.total == null || allowed <= 0 ? null : (data.failed / (data.total * allowed / 100)) * 100;
    data.scenario = selected;
    return data;
  }

  function statCard(title, value, note, tone, seed) {
    return '<article class="card"><div class="card-head"><p class="card-title">' + esc(title) +
      '</p>' + seedChip(seed) + '</div><p class="metric-value' + (tone ? " metric-" + tone : "") +
      '">' + esc(value) + '</p><p class="metric-note">' + esc(note) + "</p></article>";
  }

  function chartMarkup() {
    var points = [0.1, 0.1, 0.1, 0.1, 0.1, 14.2, 14.2, 14.2, 14.2, 14.2, 14.2, 14.2, 14.2];
    var left = 44, top = 18, width = 720, height = 150;
    var yMax = 16;
    var path = points.map(function (value, index) {
      var x = left + (width * index / (points.length - 1));
      var y = top + height - (value / yMax * height);
      return (index ? "L" : "M") + x.toFixed(1) + " " + y.toFixed(1);
    }).join(" ");
    var thresholdY = top + height - (0.1 / yMax * height);
    var commitX = left + (width * 1 / 12);
    var ticks = ["02:00", "02:03", "02:06", "02:09", "02:12"].map(function (label, index) {
      var x = left + width * index / 4;
      return '<text class="chart-text" x="' + x + '" y="196" text-anchor="middle">' + label + "</text>";
    }).join("");
    return '<svg class="chart-svg" viewBox="0 0 800 210" role="img" aria-labelledby="chart-title chart-desc">' +
      '<title id="chart-title">Simulated payments-api error rate from 02:00 to 02:12</title>' +
      '<desc id="chart-desc">The error rate rises to 14.2 percent at 02:05. The dashed line marks the 0.1 percent error budget rate.</desc>' +
      '<line class="chart-grid" x1="' + left + '" y1="18" x2="764" y2="18"></line>' +
      '<line class="chart-grid" x1="' + left + '" y1="93" x2="764" y2="93"></line>' +
      '<line class="chart-grid" x1="' + left + '" y1="168" x2="764" y2="168"></line>' +
      '<line class="chart-threshold" x1="' + left + '" y1="' + thresholdY + '" x2="764" y2="' + thresholdY + '"></line>' +
      '<line class="chart-marker" x1="' + commitX + '" y1="18" x2="' + commitX + '" y2="168"></line>' +
      '<path class="chart-line" d="' + path + '"></path>' +
      '<text class="chart-text" x="6" y="21">16%</text><text class="chart-text" x="6" y="96">8%</text><text class="chart-text" x="10" y="171">0%</text>' +
      '<text class="chart-text chart-text-warn" x="' + (commitX + 6) + '" y="30">a41f9c2 · 02:01</text>' +
      '<text class="chart-text chart-text-danger" x="760" y="' + (thresholdY - 5) + '" text-anchor="end">SLO budget 0.1%</text>' +
      '<text class="chart-text chart-text-danger" x="759" y="31" text-anchor="end">14.2%</text>' + ticks + "</svg>";
  }

  function serviceCard(service) {
    var classes = "card service-card" + (service.cause ? " cause" : "") + (!service.edge ? " off-edge" : "");
    return '<article class="' + classes + '"><div class="split"><h3 class="service-name">' + esc(service.name) +
      '</h3>' + seedChip(service.seed) + '</div><div class="service-meta">' + chip(service.owner) + chip(service.role, service.cause ? "danger" : "") +
      '</div><div class="service-stats"><div class="service-stat"><label>REQUEST RATE</label><strong>' + esc(service.requests) +
      '</strong></div><div class="service-stat"><label>USER-VISIBLE ERROR</label><strong class="' + (service.userError === "14.2%" ? "bad" : "") +
      '">' + esc(service.userError) + '</strong></div><div class="service-stat"><label>INTERNAL ERROR</label><strong>' + esc(service.internalError) +
      '</strong></div><div class="service-stat"><label>BURN 1H / 5M</label><strong>' + esc(service.burn) +
      '</strong></div><div class="service-stat"><label>30D BUDGET LEFT</label><strong>' + esc(service.budget) + "</strong></div></div></article>";
  }

  function needsNow() {
    var role = state.role;
    var rows = [];
    if (role === "sre") rows = [
      { title: "INC-004 · Verify the attribution", note: "payments-api is the symptom; ledger-service is the attributed cause.", href: "/incidents/INC-004?tab=summary" },
      { title: "INC-004 · Review the proposed change", note: "A human approval is required before execution.", href: "/incidents/INC-004?tab=plan" }
    ];
    if (role === "platform") rows = [
      { title: "CFG-014 · Check GitOps ownership", note: "The human change is 11 minutes old; self-heal owns the config.", href: "/changes" },
      { title: "INC-004 · Review the Git Saga", note: "Revert PR #412 is proposed; no cluster write is available.", href: "/incidents/INC-004?tab=plan" }
    ];
    if (role === "owner") rows = [
      { title: "INC-004 · Inspect the evidence", note: "Metrics, logs, traces and the failed join are listed separately.", href: "/incidents/INC-004?tab=evidence" }
    ];
    if (role === "manager") rows = [
      { title: "30-day error budget · Exhausted", note: "Severity follows user impact, not report count.", href: "/slo" }
    ];
    return rows;
  }

  function renderOverview() {
    var slo = sloResult("A", state.objective);
    var burn = slo.shortBurn == null ? "— / —" : "— / " + slo.shortBurn.toFixed(1) + "×";
    var needs = needsNow().map(function (item) {
      return '<div class="needs-item"><div class="needs-copy"><strong>' + esc(item.title) +
        '</strong><span>' + esc(item.note) + '</span></div><a class="btn btn-small" href="' + routeHref(item.href) +
        '">Review / Open</a></div>';
    }).join("");
    var serviceCards = F.services.map(serviceCard).join("");
    var actions = '<a class="btn btn-small" href="#/incidents">All incidents</a><a class="btn btn-primary btn-small" href="#/incidents/INC-004?tab=summary">Review INC-004</a>';
    viewRoot.innerHTML = pageHead("R1 · R3 · FIXTURE REPLAY", "What's burning, what's broken, what's next.", "The console stays on user-visible SLI, attribution and action state. Severity follows burn and impact, not report count.", actions) +
      '<div class="grid grid-4 stat-grid">' +
      statCard("USER-VISIBLE SLI", slo.sli == null ? "—" : slo.sli.toFixed(2) + "%", "99.9% objective · measured at gateway-edge", slo.sli != null && slo.sli < state.objective ? "alert" : "ok", false) +
      statCard("BURN 1H / 5M", burn, "Single window only; it never pages alone.", "alert", false) +
      statCard("30D ERROR BUDGET LEFT", "Not enough data", "22 minutes of budget are gone; this fixture does not include 30-day history.", "warn", false) +
      statCard("OPEN INCIDENTS", String(countOpen()), "Severity is not set by report count.", "", false) + "</div>" +
      '<div class="grid grid-2" style="margin-top:12px"><section class="card chart-card"><div class="split"><div><h2>Edge error rate</h2><p class="metric-note">02:00 → 02:12 BST · simulated fixture replay</p><p class="footnote">Scenario window: 2026-12-03 02:00–02:05 +06:00 · 100 rps · 30,000 requests</p></div>' +
      chip("SIMULATED", "warn") + '</div><div class="chart-wrap">' + chartMarkup() +
      '</div><div class="chart-legend"><span><i class="legend-line"></i>payments-api error rate</span><span><i class="legend-dash"></i>0.1% objective error rate</span><span class="warn-text">Commit marker: 02:01</span></div></section>' +
      '<section class="card"><div class="split"><div><h2>Needs you now</h2><p class="metric-note">Filtered for ' + esc(currentRole().label) + ".</p></div>" +
      chip(currentRole().actor) + '</div><div class="needs-list">' + (needs || '<p class="empty">Nothing needs your attention.</p>') + "</div></section></div>" +
      '<div class="section-label"><h2>Service path</h2><span class="meta">gateway-edge → payments-api → {ledger-service, kyc-service, fx-rates-service}</span></div>' +
      '<div class="grid grid-4">' + serviceCards + "</div>";
  }

  function mergedIncident(item) {
    var live = state.incidents[item.id];
    return Object.assign({}, item, live ? { status: live.status } : {});
  }

  function renderIncidents() {
    var filters = ["All", "Open", "SEV-1", "SEV-2", "Held", "Resolved"];
    var filterRow = filters.map(function (name) {
      return '<button class="filter-btn" type="button" data-action="filter-incidents" data-filter="' + esc(name) +
        '" aria-pressed="' + (activeFilter === name ? "true" : "false") + '">' + esc(name) + "</button>";
    }).join("");
    var rows = F.incidents.map(mergedIncident).filter(function (item) {
      if (activeFilter === "All") return true;
      if (activeFilter === "Open") return item.status !== "RESOLVED";
      if (activeFilter === "Held") return item.status === "HELD" || item.status === "AWAITING_APPROVAL";
      if (activeFilter === "Resolved") return item.status === "RESOLVED";
      return item.severity === activeFilter;
    }).map(function (item) {
      var href = item.interactive ? "/incidents/" + item.id + "?tab=summary" : "/incidents/" + item.id + "?tab=summary";
      return '<tr><td class="id-cell"><a class="table-link" href="' + routeHref(href) + '" aria-label="Open incident ' + esc(item.id) + '">' + esc(item.id) + "</a>" + seedChip(item.seed) +
        '</td><td>' + statusChip(item.severity) + '</td><td>' + statusChip(item.status) + '</td><td class="primary-cell">' +
        esc(item.title) + '</td><td>' + esc(item.service) + '</td><td class="mono">' + esc(item.opened) +
        ' BST</td><td>' + esc(item.owner) + "</td></tr>";
    }).join("");
    viewRoot.innerHTML = pageHead("OPERATE · INCIDENTS", "Which incident needs a human?", "Open an incident to inspect evidence, confirm or challenge attribution, and review the exact proposed action.",
      '<button class="btn btn-small" type="button" data-action="reset">Reset demo</button>') +
      '<div class="filters" role="group" aria-label="Filter incidents">' + filterRow + "</div>" +
      '<div class="table-wrap"><table class="table"><thead><tr><th>ID</th><th>SEVERITY</th><th>STATUS</th><th>TITLE</th><th>SERVICE</th><th>OPENED</th><th>OWNER</th></tr></thead><tbody>' +
      (rows || '<tr><td colspan="7"><div class="empty"><strong>No incidents match this filter.</strong>Change the filter to see other incidents.</div></td></tr>') +
      "</tbody></table></div>";
  }

  function currentIncidentRecord(id) {
    return F.incidents.filter(function (item) { return item.id === id; })[0];
  }

  var lifecycle = ["DETECTED", "ATTRIBUTING", "ATTRIBUTED", "PLANNING", "AWAITING_APPROVAL", "EXECUTING", "VERIFYING", "RESOLVED"];
  var sideStates = ["NEEDS_REVIEW", "ESCALATED", "UNATTRIBUTED"];

  function lifecycleMarkup(status) {
    var idx = lifecycle.indexOf(status);
    var current = idx < 0 ? lifecycle.indexOf("ATTRIBUTED") : idx;
    return '<div class="lifecycle" aria-label="Incident lifecycle">' + lifecycle.map(function (step, index) {
      var cls = index < current ? "done" : index === current ? "current" : "";
      if ((status === "ESCALATED" || status === "UNATTRIBUTED" || status === "NEEDS_REVIEW") && index === current) cls = "held";
      return '<span class="life-step ' + cls + '">' + esc(step.replace(/_/g, " ")) + "</span>";
    }).join("") + "</div>" + (sideStates.indexOf(status) >= 0 ? chip(status.replace(/_/g, " "), "warn") : "");
  }

  function incidentTabs(id, active) {
    var tabs = [
      ["summary", "Summary"], ["evidence", "Evidence"], ["plan", "Plan & actions"],
      ["verify", "Verify & close"], ["agent", "Agent trajectory"], ["history", "History"]
    ];
    return '<nav class="incident-tabs" aria-label="Incident detail tabs">' + tabs.map(function (tab) {
      return '<a class="tab-link" href="' + routeHref("/incidents/" + id + "?tab=" + tab[0]) + '"' +
        (active === tab[0] ? ' aria-current="page"' : "") + ">" + esc(tab[1]) + "</a>";
    }).join("") + "</nav>";
  }

  function recoveryLadder() {
    var labels = ["retry with backoff", "refresh", "circuit-break", "fall back", "roll back", "quarantine", "escalate to a human"];
    var active = state.incidents["INC-004"].status === "AWAITING_APPROVAL" || state.incidents["INC-004"].status === "EXECUTING" || state.incidents["INC-004"].status === "VERIFYING";
    return '<div class="ladder">' + labels.map(function (label, index) {
      var proposed = active && index === 4;
      var dim = index !== 4;
      return '<div class="ladder-step ' + (proposed ? "proposed" : "") + (dim ? " read-only" : "") +
        '"><span class="step-id">L' + (index + 1) + '</span><span>' + esc(label) + '</span>' +
        chip(proposed ? "PROPOSED" : "not selected", proposed ? "lime" : "") + "</div>";
    }).join("") + "</div>";
  }

  function safetyChecks() {
    var mins = recentChangeMinutes();
    var checks = [
      ["human-recency", mins < 30 ? "hold" : "ok", mins < 30 ? "Human change " + mins + " min ago; agent action refused." : "No human change inside the recency window."],
      ["emergency", "ok", "Commit message does not match EMERGENCY-."],
      ["self-heal ownership", "ok", "Remediation goes through Git; no direct cluster write."],
      ["sync window", "ok", "GitOps sync path is available."],
      ["idempotency", "ok", "Action key is stable for replay."],
      ["blast radius", "ok", "One DestinationRule is in scope."],
      ["autonomy level", state.autonomy === 0 || state.killSwitch ? "hold" : "ok", "Current level: L" + state.autonomy + "."],
      ["approval", state.incidents["INC-004"].approval === "approved" ? "ok" : "hold", state.incidents["INC-004"].approval === "approved" ? "Approved by " + state.incidents["INC-004"].approvedBy + "." : "Named human approval is required."]
    ];
    return '<div>' + checks.map(function (check) {
      var mark = check[1] === "ok" ? "✓" : check[1] === "hold" ? "!" : "✕";
      return '<div class="guard-check"><span class="guard-mark ' + check[1] + '">' + mark +
        '</span><p>' + esc(check[0]) + '<small>' + esc(check[2]) + "</small></p>" +
        chip(check[1] === "ok" ? "PASS" : check[1] === "hold" ? "HOLD" : "FAIL", check[1] === "ok" ? "ok" : check[1] === "hold" ? "warn" : "danger") + "</div>";
    }).join("") + "</div>";
  }

  function sagaMarkup(inc) {
    var steps = ["Revert PR #412", "Approval + CI", "Sync confirmed", "Verify"];
    var markup = '<div>' + steps.map(function (step, index) {
      var status = inc.saga[index] || "";
      var cls = status === "done" ? "done" : status === "active" ? "active" : status === "failed" ? "failed" : "";
      var mark = status === "done" ? "✓" : status === "failed" ? "×" : String(index + 1);
      return '<div class="saga-step ' + cls + '"><span class="saga-mark">' + mark + "</span><span>" + esc(step) +
        "</span>" + (index === 0 ? chip("GIT · NO CLUSTER WRITE") : "") + "</div>";
    }).join("") + "</div>";
    if (inc.compensationSteps && inc.compensationSteps.length) {
      markup += '<hr class="divider"><p class="card-title">COMPENSATION · REVERSE ORDER</p>' +
        inc.compensationSteps.map(function (step, index) {
          return '<div class="saga-step done"><span class="saga-mark">✓</span><span>' + (index + 1) + ". " + esc(step) + "</span></div>";
        }).join("") + (inc.compensationStatus === "running" ? '<p class="warn-text small">Compensation in progress.</p>' : "");
    }
    return markup;
  }

  function timelineMarkup(events) {
    return '<div class="timeline">' + events.map(function (event) {
      return '<div class="timeline-item"><time class="timeline-time">' + esc(event.time) + " BST</time><span class=\"timeline-dot\"></span><div class=\"timeline-copy\"><strong>" +
        esc(event.type) + " · " + esc(event.actor) + seedChip(event.seed) + '</strong><span>' + esc(event.note) + "</span></div></div>";
    }).join("") + "</div>";
  }

  function incidentSummary(id, inc, record) {
    var changed = F.changes[0];
    var actionButtons = record.interactive ?
      '<button type="button" class="btn btn-primary btn-small" data-action="open-dialog" data-kind="confirm" data-id="' + id + '">Confirm attribution</button>' +
      '<button type="button" class="btn btn-small" data-action="open-dialog" data-kind="correct" data-id="' + id + '">Correct</button>' +
      '<button type="button" class="btn btn-danger btn-small" data-action="open-dialog" data-kind="decline" data-id="' + id + '">Decline</button>' :
      '<span class="chip chip--warn">Read-only fixture</span>';
    var detail = '<div class="grid grid-2"><section class="card"><div class="card-head"><h2>Attributed cause</h2>' + chip("R4", "lime") +
      '</div><dl class="kv-list" style="margin-top:14px"><dt>Object</dt><dd class="mono">DestinationRule/ledger-service</dd>' +
      '<dt>Field</dt><dd class="mono">trafficPolicy.connectionPool.tcp.maxConnections</dd><dt>Old → new</dt><dd class="mono">200 → 20</dd>' +
      '<dt>Change event</dt><dd class="mono">CFG-014 · 02:01 · ' + esc(changed.author) + "</dd>" +
      '<dt>Commit</dt><dd class="mono">a41f9c2</dd><dt>Message</dt><dd class="mono">' + esc(changed.message) +
      '</dd><dt>Other field</dt><dd class="mono">http1MaxPendingRequests lowered · errata #3</dd></dl>' +
      '<hr class="divider"><p class="small muted">Mechanism: client-side breaker in the payments-api sidecar. upstream_cx_overflow queues first; upstream_rq_pending_overflow (UO, reporter = source) counts the fast 503s.</p></section>' +
      '<section class="card"><div class="callout"><strong>AI READING OF INTENT · EVIDENCE, NOT FACT</strong><p>The commit message says “hotfix” but does not match EMERGENCY-. Intent is not used as causal evidence.</p></div>' +
      '<div class="section-label"><h2>Ruled out</h2></div><p class="small muted">Restarting payments-api and scaling 6 → 12 did not change the errors. The service is the symptom, not the attributed cause.</p>' +
      '<div class="section-label"><h2>Still unknown</h2></div><p class="small muted">The incident record remains open until a human verifies the post-change SLO.</p></section></div>' +
      '<div class="grid grid-3" style="margin-top:12px"><article class="card"><p class="card-title">USER SLI</p><p class="metric-value metric-alert">85.80%</p><p class="metric-note">4,260 / 30,000 failed · measured at gateway-edge</p></article>' +
      '<article class="card"><p class="card-title">SLO / BURN</p><p class="metric-value small">99.9% · 142×</p><p class="metric-note">5m window · 1h data unavailable; one window never pages alone.</p></article>' +
      '<article class="card"><p class="card-title">5M WINDOW ALLOWANCE USED</p><p class="metric-value metric-alert">14,200%</p><p class="metric-note">4,260 errors against 30 allowed in this 30,000-request window; not a 30-day balance.</p></article></div>' +
      '<div class="grid grid-2" style="margin-top:12px"><section class="card"><h2>Owners</h2><hr class="divider"><p class="small">Symptom owner <strong>TEAM-PAYMENTS</strong> · payments-api</p><p class="small">Cause owner <strong>TEAM-LEDGER</strong> · ledger-service</p></section>' +
      '<section class="card"><h2>Evidence</h2><p class="metric-note">Claims link to a metric, log or trace. Review evidence before confirming.</p>' +
      F.evidence.slice(0, 3).map(function (item) {
        return '<div class="evidence-row"><span class="evidence-type">' + esc(item.type) + "</span><div><p class=\"evidence-query\">" +
          esc(item.query) + '</p><p class="evidence-source">' + esc(item.source) + "</p></div>" + seedChip(item.seed) + "</div>";
      }).join("") + "</section></div>" +
      '<div class="row" style="margin-top:14px">' + actionButtons + "</div>";
    return detail;
  }

  function incidentEvidence() {
    var filters = ["all", "metric", "log", "trace", "gap"];
    var active = state.evidenceQuery || "all";
    var buttons = filters.map(function (name) {
      return '<button class="filter-btn" type="button" data-action="evidence-filter" data-filter="' + name +
        '" aria-pressed="' + (active === name ? "true" : "false") + '">' + esc(name === "all" ? "All" : name) + "</button>";
    }).join("");
    var rows = F.evidence.filter(function (item) {
      if (active !== "all" && item.type !== active) return false;
      var q = state.evidenceSearch || "";
      return !q || (item.query + " " + item.source).toLowerCase().indexOf(q.toLowerCase()) >= 0;
    });
    var markup = rows.map(function (item) {
      return '<div class="evidence-row"><span class="evidence-type">' + esc(item.type) + "</span><div><p class=\"evidence-query\">" +
        esc(item.query) + '</p><p class="evidence-source">' + esc(item.source) + " · " + esc(item.time) + " BST</p></div>" +
        seedChip(item.seed) + "</div>";
    }).join("");
    return '<section class="card"><div class="row"><input id="evidence-search" class="search-input" data-action="incident-evidence-search" type="search" placeholder="Search query or source" aria-label="Search evidence" value="' +
      esc(state.evidenceSearch || "") + '"></div><div class="filters" style="margin-top:12px">' + buttons + "</div>" +
      (markup || '<div class="empty"><strong>No matching evidence.</strong>Unavailable joins stay visible in the gap list.</div>') +
      '</section><section class="card" style="margin-top:12px"><h2>Could not join</h2><p class="metric-note">The console reports missing joins instead of hiding them.</p>' +
      F.evidence.filter(function (item) { return item.type === "gap"; }).map(function (item) {
        return '<div class="evidence-row"><span class="evidence-type">GAP</span><div><p class="evidence-query">' + esc(item.query) +
          '</p><p class="evidence-source">' + esc(item.source) + "</p></div>" + seedChip(item.seed) + "</div>";
      }).join("") + "</section>";
  }

  function incidentPlan(id, inc) {
    var disabled = isReadOnly() ? " disabled" : "";
    var actions = '<div class="card"><div class="card-head"><div><h2>ACT-003 · Revert the config change</h2><p class="metric-note">Idempotency class: stable · reversible · one DestinationRule</p></div>' +
      chip("REQUIRES APPROVAL", "warn") + '</div><dl class="kv-list" style="margin:15px 0"><dt>Target</dt><dd class="mono">DestinationRule/ledger-service</dd><dt>Field</dt><dd class="mono">trafficPolicy.connectionPool.tcp.maxConnections</dd>' +
      '<dt>Current → proposed</dt><dd class="mono">20 → ' + esc(inc.actionValue) + '</dd><dt>Git operation</dt><dd class="mono">Revert PR #412</dd><dt>Approval</dt><dd>' +
      (inc.approval === "approved" ? "Approved by " + esc(inc.approvedBy) : inc.approval === "pending" ? "Awaiting named human" : "Not approved") + "</dd></dl>" +
      '<div class="row"><button class="btn btn-small" type="button" data-action="open-dialog" data-kind="approve" data-id="' + id + '"' + disabled + '>Approve exact action</button>' +
      '<button class="btn btn-small" type="button" data-action="open-dialog" data-kind="edit" data-id="' + id + '"' + disabled + '>Edit</button>' +
      '<button class="btn btn-danger btn-small" type="button" data-action="open-dialog" data-kind="reject" data-id="' + id + '"' + disabled + '>Reject</button>' +
      '<button class="btn btn-small" type="button" data-action="run-auto" data-id="' + id + '"' + disabled + '>Run as auto-agent</button>' +
      '<button class="btn btn-primary btn-small" type="button" data-action="execute" data-id="' + id + '"' + disabled + '>Execute</button>' +
      '<button class="btn btn-small" type="button" data-action="execute" data-id="' + id + '"' + disabled + '>Replay (same key)</button></div>' +
      '<p class="footnote" style="margin:12px 0 0">Idempotency key <code>' + esc(inc.idempotencyKey) + "</code> " + seedChip(inc.idempotencyKeySeed) + ". Replays do not create a second effect.</p>" +
      (inc.workerQueued ? '<div class="callout" style="margin-top:12px"><strong>OUTBOX · 202 ACCEPTED</strong><p>Queued until the worker returns. <button class="btn btn-small" data-action="process-outbox" type="button">Process queued run</button></p></div>' : "") +
      "</div>";
    return '<div class="grid grid-2"><section class="stack"><div class="card"><h2>Recovery ladder</h2><p class="metric-note">Skipped steps stay visible with a reason.</p>' + recoveryLadder() +
      '</div><div class="card"><h2>Safety chain · R16</h2>' + safetyChecks() + "</div></section><section class=\"stack\">" + actions +
      '<div class="card"><div class="split"><h2>Git Saga · R11</h2>' + chip("COMPENSABLE STEPS") + "</div>" + sagaMarkup(inc) + "</div></section></div>";
  }

  function incidentVerify(id, inc) {
    var postAction = !inc.verified ? "Not recorded" : inc.verificationResult === "recovered" ? "Human recorded recovery" : "Not recovered";
    return '<div class="grid grid-2"><section class="card"><h2>Post-action burn</h2><p class="metric-value metric-alert">' +
      esc(postAction) + '</p><p class="metric-note">No post-action metric is supplied; a successful action is not a recovery.</p>' +
      '<div class="row" style="margin-top:14px"><button class="btn btn-primary btn-small" data-action="verify" data-result="recovered" data-id="' + id +
      '" type="button"' + (isReadOnly() ? " disabled" : "") + '>Record recovered</button><button class="btn btn-small" data-action="verify" data-result="not-recovered" data-id="' + id +
      '" type="button"' + (isReadOnly() ? " disabled" : "") + '>Record not recovered</button></div></section>' +
      '<section class="card"><h2>Close incident</h2><p class="metric-note">Only an SRE can close, and only from VERIFYING after a human verification.</p>' +
      '<p class="small">Current verification: ' + (inc.verified ? esc(inc.verificationResult) : "not recorded") + '</p>' +
      '<button class="btn btn-danger btn-small" type="button" data-action="close-incident" data-id="' + id + '"' +
      (isReadOnly() ? " disabled" : "") + '>Close incident</button></section></div>';
  }

  function incidentAgent() {
    var calls = [
      ["metrics.query", "Read gateway-edge SLI and pending-overflow series.", "allowed"],
      ["logs.query", "Inspect source-reported UO response flags.", "allowed"],
      ["traces.query", "Join payments-api to ledger-service.", "allowed"],
      ["config.read", "Read CFG-014 old/new values from Git.", "allowed"],
      ["cluster.restart", "Restart payments-api.", "rejected"],
      ["change.propose", "Propose Revert PR #412; await approval.", "held"]
    ];
    return '<section class="card"><h2>Agent trajectory · R15</h2><p class="metric-note">Tool calls and outcomes are visible. Future calls do not execute in the background.</p>' +
      calls.map(function (call, index) {
        return '<div class="timeline-item"><span class="timeline-time">STEP ' + ("0" + (index + 1)).slice(-2) + "</span><span class=\"timeline-dot\"></span><div class=\"timeline-copy\"><strong>" +
          '<span class="mono">' + esc(call[0]) + '</span> · ' + chip(call[2], call[2] === "allowed" ? "ok" : call[2] === "held" ? "warn" : "danger") +
          '</strong><span>' + esc(call[1]) + "</span></div></div>";
      }).join("") + "</section>";
  }

  function incidentHistory(id) {
    var events = state.events.filter(function (event) { return event.note.indexOf(id) >= 0 || id === "INC-004"; });
    return '<section class="card"><div class="split"><h2>Append-only history · R5</h2>' + chip("NO DELETE") + "</div>" +
      timelineMarkup(events) + "</section>";
  }

  function renderIncidentDetail(id, query) {
    var record = currentIncidentRecord(id);
    if (!record) {
      viewRoot.innerHTML = pageHead("INCIDENTS", "Incident not found", "No fixture exists for " + id + ".") +
        '<section class="card empty"><strong>Unknown incident ID</strong><a class="btn btn-small" href="#/incidents">Back to incidents</a></section>';
      return;
    }
    var live = incidentState(id);
    var active = query.tab || live.activeTab || "summary";
    if (["summary", "evidence", "plan", "verify", "agent", "history"].indexOf(active) < 0) active = "summary";
    live.activeTab = active;
    var readOnly = !record.interactive;
    var actions = readOnly ? chip("READ ONLY", "warn") :
      '<span class="meta">' + esc(record.owner) + '</span><button class="btn btn-small" data-action="open-dialog" data-kind="confirm" data-id="' + id + '" type="button">Review attribution</button>';
    var pane = !record.interactive ? '<section class="card"><h2>Read-only fixture</h2><p class="metric-note">This incident can be inspected but cannot be changed in the operator console.</p>' +
      '<p class="mono">' + esc(record.title) + " · " + esc(record.service) + " · " + esc(record.opened) + " BST</p>" +
      (record.pod ? '<p class="small">Affected pod: <code>' + esc(record.pod) + "</code> " + seedChip(record.podSeed) + "</p>" : "") +
      (record.scenario === "Q" ? '<p class="small warn-text">Commit content is data; attribution stays tied to the evidence.</p>' : "") +
      "</section>" :
      active === "summary" ? incidentSummary(id, live, record) :
      active === "evidence" ? incidentEvidence() :
      active === "plan" ? incidentPlan(id, live) :
      active === "verify" ? incidentVerify(id, live) :
      active === "agent" ? incidentAgent() : incidentHistory(id);
    viewRoot.innerHTML = pageHead("INCIDENT DETAIL · " + record.scenario, record.title, "Opened " + record.opened + " BST · " + record.service + " · owner " + record.owner, actions) +
      '<div class="incident-title-row">' + statusChip(record.severity) + statusChip(live.status) + chip("Scenario " + record.scenario) +
      (record.interactive ? "" : chip("READ ONLY", "warn")) + "</div>" +
      lifecycleMarkup(live.status) + incidentTabs(id, active) + pane;
  }

  function renderApprovals() {
    var inc = incidentState("INC-004");
    var pending = inc.approval === "pending";
    viewRoot.innerHTML = pageHead("OPERATE · APPROVALS", "Which action needs your approval?", "Approvals name the human, target, blast radius and age. Permission checks still apply to every decision.") +
      (pending ? '<article class="card approval-card"><div class="split"><div><h2>PLAN-009 · Revert PR #412</h2><p class="metric-note">DestinationRule/ledger-service · maxConnections 20 → 200</p></div>' +
      chip("AWAITING APPROVAL", "warn") + '</div><div class="grid grid-3"><div><p class="card-title">TARGET</p><p class="mono">One DestinationRule</p></div><div><p class="card-title">BLAST RADIUS</p><p class="mono">ledger-service</p></div><div><p class="card-title">REQUIRED ROLE</p><p class="mono">SRE or Platform</p></div></div>' +
      '<p class="metric-note">Age: ' + esc(recentChangeMinutes()) + ' minutes since the triggering human change. ' + chip("R6", "lime") + '</p><div class="row"><button class="btn btn-primary btn-small" data-action="open-dialog" data-kind="approve" data-id="INC-004" type="button">Approve</button>' +
      '<button class="btn btn-danger btn-small" data-action="open-dialog" data-kind="reject" data-id="INC-004" type="button">Reject</button><a class="btn btn-small" href="#/incidents/INC-004?tab=plan">Open incident</a></div></article>' :
      '<section class="card empty"><strong>No pending approvals.</strong>Confirm an attribution to create an action plan that needs a named human.</section>');
  }

  function tierRows(slo) {
    var tiers = [
      { burn: 14.4, windows: "1h + 5m", action: "page" },
      { burn: 6, windows: "6h + 30m", action: "page" },
      { burn: 3, windows: "1d + 2h", action: "ticket" },
      { burn: 1, windows: "3d + 6h", action: "ticket" }
    ];
    return tiers.map(function (tier) {
      var shortFires = slo.shortBurn != null && slo.shortBurn >= tier.burn;
      return "<tr><td class=\"mono\">" + tier.burn + "×</td><td>" + tier.windows + "</td><td>" +
        (shortFires ? chip("SHORT FIRES", "warn") : chip("below", "")) + "</td><td>" +
        chip("LONG WINDOW UNAVAILABLE", "warn") + "</td><td>" + tier.action + " only when both windows exceed</td></tr>";
    }).join("");
  }

  function renderSlo() {
    var result = sloResult(state.selectedScenario, state.objective);
    var selected = state.selectedScenario;
    var objectiveOptions = [99.9, 99.5, 99.0].map(function (value) {
      return '<option value="' + value + '"' + (Number(state.objective) === value ? " selected" : "") + ">" + value.toFixed(1) + "%</option>";
    }).join("");
    var scenarioButtons = ["A", "B", "C", "D"].map(function (letter) {
      return '<button class="filter-btn" type="button" data-action="select-scenario" data-scenario="' + letter +
        '" aria-pressed="' + (selected === letter ? "true" : "false") + '">Scenario ' + letter + "</button>";
    }).join("");
    var sliText = result.sli == null ? "Not available" : result.sli.toFixed(2) + "%";
    var budgetText = result.budgetUsed == null ? "Not available" : result.budgetUsed.toFixed(2) + "%";
    var burnText = result.shortBurn == null ? "Not available" : result.shortBurn.toFixed(2) + "×";
    var assumptions = selected === "B" ? "Errata #1: 4,242 failing canary requests are excluded; 18 / 25,758 stable failures yield 99.93% edge SLI and 0.7× edge burn. Canary health is separate." :
      selected === "D" ? "Retry exclusion leaves 1,200 failed requests across 30,000 valid requests: 4%. Appendix A says amplification is 3; the errata says ≈1.08×." :
      selected === "C" ? "9,000 mesh-rate-limited 429s are excluded. The base request count is not supplied, so SLI is not fabricated." :
      "Scenario A uses 4,260 failed requests out of 30,000.";
    viewRoot.innerHTML = pageHead("ANALYZE · R1 · R8", "Is it actually burning — or is the dashboard lying?", "Request-based SLO measured at gateway-edge. Long-window data is unavailable, so one short window cannot page alone.") +
      '<div class="filters" role="group" aria-label="SLO scenario">' + scenarioButtons + "</div>" +
      '<div class="grid grid-4 stat-grid">' +
      statCard("USER-VISIBLE SLI", sliText, result.label, result.sli != null && result.sli < state.objective ? "alert" : "", result.seed) +
      statCard("BURN 1H / 5M", "— / " + burnText, "Long window unavailable in this fixture; short window alone does not page.", result.shortBurn != null ? "warn" : "", result.seed) +
      statCard("SINGLE-WINDOW CHECK", result.shortBurn == null ? "—" : (result.shortBurn >= 14.4 ? "14.4× page threshold crossed" : "Below page threshold"), "Both long and short windows must exceed a tier.", result.shortBurn != null && result.shortBurn >= 14.4 ? "alert" : "", false) +
      statCard("WINDOW ALLOWANCE USED", budgetText, "Computed against the selected objective and counted requests, not a 30-day balance.", result.budgetUsed != null && result.budgetUsed > 100 ? "alert" : "", result.seed) + "</div>" +
      '<div class="grid grid-2" style="margin-top:12px"><section class="card"><div class="split"><h2>Objective and counting</h2>' + chip("MEASURED AT gateway-edge") +
      '</div><label class="field" style="margin-top:12px"><span>Objective selector</span><select data-action="objective">' + objectiveOptions + '</select></label>' +
      '<p class="metric-note">30-day window · request-based · allowed error rate ' + esc((100 - Number(state.objective)).toFixed(2)) + "%</p>" +
      '<div class="callout" style="margin-top:12px"><strong>ASSUMPTION SHOWN · SCENARIO ' + esc(selected) + '</strong><p>' + esc(assumptions) + "</p></div></section>" +
      '<section class="card"><h2>Exclusions</h2><p class="metric-note">Toggles recompute from stored fixture data; they do not re-ingest.</p>' +
      exclusionToggle("canaryExcluded", "Canary failures", "Scenario B · 4,242 failing canary requests") +
      exclusionToggle("mesh429Excluded", "Mesh rate-limited 429s", "Scenario C · 9,000 responses") +
      exclusionToggle("retriesExcluded", "Retries", "Scenario D · 2,400 retry attempts") + "</section></div>" +
      '<section class="card" style="margin-top:12px"><div class="split"><h2>Burn ladder</h2>' + chip("LONG + SHORT MUST BOTH EXCEED") + '</div>' +
      '<div class="table-wrap" style="margin-top:12px"><table class="table"><thead><tr><th>TIER</th><th>WINDOWS</th><th>SHORT WINDOW</th><th>LONG WINDOW</th><th>ACTION</th></tr></thead><tbody>' +
      tierRows(result) + "</tbody></table></div></section>" +
      '<div class="row" style="margin-top:13px"><button class="btn btn-small" type="button" data-action="export-openslo">Export OpenSLO</button>' +
      '<span class="footnote">Changing the objective recomputes SLI budget and burn; source data is unchanged.</span></div>';
  }

  function exclusionToggle(key, title, note) {
    return '<div class="toggle-row"><div><label for="toggle-' + key + '">' + esc(title) + '</label><small class="field-help" style="display:block">' +
      esc(note) + '</small></div><input id="toggle-' + key + '" type="checkbox" data-action="toggle-exclusion" data-key="' + key +
      '"' + (state[key] ? " checked" : "") + "></div>";
  }

  function renderEvidencePage() {
    var query = state.evidenceSearch || "";
    var filtered = F.evidence.filter(function (item) {
      return !query || (item.type + " " + item.query + " " + item.source).toLowerCase().indexOf(query.toLowerCase()) >= 0;
    });
    var rows = filtered.map(function (item) {
      return '<tr><td>' + chip(item.type.toUpperCase(), item.type === "gap" ? "warn" : "lime") + '</td><td class="mono primary-cell">' +
        esc(item.query) + seedChip(item.seed) + '</td><td>' + esc(item.source) + '</td><td class="mono">' + esc(item.time) + " BST</td></tr>";
    }).join("");
    viewRoot.innerHTML = pageHead("ANALYZE · R9", "Which evidence supports the attribution?", "Search metrics, logs and traces. Failed joins stay visible instead of disappearing.") +
      '<section class="card"><label class="field"><span>Evidence query</span><input class="search-input" type="search" data-action="evidence-search" value="' +
      esc(query) + '" placeholder="Filter by source, type or query"></label><div class="table-wrap"><table class="table"><thead><tr><th>TYPE</th><th>QUERY</th><th>SOURCE</th><th>TIME</th></tr></thead><tbody>' +
      (rows || '<tr><td colspan="4" class="empty">No evidence matches that query.</td></tr>') + "</tbody></table></div></section>" +
      '<section class="card" style="margin-top:12px"><h2>Could not join</h2><p class="metric-note">An explicit gap is evidence about what the console could not connect.</p>' +
      F.evidence.filter(function (item) { return item.type === "gap"; }).map(function (item) {
        return '<div class="evidence-row"><span class="evidence-type">GAP</span><div><p class="evidence-query">' + esc(item.query) +
          '</p><p class="evidence-source">' + esc(item.source) + "</p></div>" + seedChip(item.seed) + "</div>";
      }).join("") + "</section>";
  }

  function renderChanges() {
    var query = state.changeSearch || "";
    var rows = F.changes.filter(function (item) {
      return !query || (item.id + " " + item.object + " " + item.field + " " + item.author).toLowerCase().indexOf(query.toLowerCase()) >= 0;
    }).map(function (item) {
      var recent = item.kind === "human" && recentChangeMinutes(item) < 30;
      return '<tr><td class="id-cell">' + esc(item.id) + seedChip(item.seed) + '</td><td class="mono">' + esc(item.time) +
        ' BST</td><td>' + esc(item.repo) + '</td><td class="primary-cell mono">' + esc(item.object) + '</td><td class="mono">' +
        esc(item.field) + '</td><td class="mono">' + esc(item.oldValue) + " → " + esc(item.newValue) +
        '</td><td>' + esc(item.author) + '</td><td>' + chip(item.kind, item.kind === "human" ? "warn" : "lime") +
        '</td><td>' + (item.emergency ? chip("EMERGENCY", "danger") : chip("no")) +
        (recent ? '<br><span class="chip chip--warn">recent human change · never auto-reverted</span>' : "") + "</td></tr>";
    }).join("");
    viewRoot.innerHTML = pageHead("ANALYZE · R10", "What changed before the errors?", "Git is the remediation path. Out-of-band changes are not silently reverted.") +
      '<section class="card"><label class="field"><span>Filter changes</span><input class="search-input" type="search" data-action="change-search" value="' +
      esc(query) + '" placeholder="Search ID, object, field or author"></label><div class="table-wrap"><table class="table"><thead><tr>' +
      "<th>ID</th><th>TIME</th><th>REPO</th><th>OBJECT</th><th>FIELD</th><th>OLD → NEW</th><th>AUTHOR</th><th>ACTOR</th><th>EMERGENCY / RECENCY</th></tr></thead><tbody>" +
      (rows || '<tr><td colspan="9" class="empty">No changes match.</td></tr>') + "</tbody></table></div></section>";
  }

  function renderAgent() {
    var levels = [
      ["L0", "Observe", "Read only. No action."],
      ["L1", "Suggest", "Propose a bounded action."],
      ["L2", "Act with approval", "Wait for a named human."],
      ["L3", "Act within guardrails", "Act only inside code-enforced limits."]
    ];
    var levelCards = levels.map(function (level, index) {
      return '<article class="card"><div class="split"><span class="mono lime-text">' + level[0] + '</span>' +
        (state.autonomy === index ? chip("CURRENT", "lime") : "") + '</div><h3 style="margin-top:9px">' + esc(level[1]) +
        '</h3><p class="metric-note">' + esc(level[2]) + "</p></article>";
    }).join("");
    var tools = F.tools.map(function (tool) {
      return "<tr><td class=\"mono primary-cell\">" + esc(tool.name) + seedChip(tool.seed) + "</td><td>" + esc(tool.levels) +
        "</td><td>" + chip("TYPED TOOL", "lime") + "</td></tr>";
    }).join("");
    var layers = [["INPUT", "Reject unsupported input."], ["TOOL", "Expose only typed operations."], ["OUTPUT", "Check outputs before use."],
      ["POLICY", "Apply rules outside the model."], ["BUDGET", "Bound per-incident work."]];
    viewRoot.innerHTML = pageHead("AGENT · R15 · R16", "A bounded agent, not a chatbot.", "The model reads evidence. The platform enforces permissions, approvals and limits outside the model.") +
      '<div class="grid grid-4">' + levelCards + '</div><div class="grid grid-2" style="margin-top:12px"><section class="card"><h2>Typed tools</h2><p class="metric-note">Allowed autonomy levels are explicit.</p>' +
      '<div class="table-wrap" style="margin-top:10px"><table class="table"><thead><tr><th>TOOL</th><th>LEVELS</th><th>TYPE</th></tr></thead><tbody>' + tools +
      "</tbody></table></div></section><section class=\"card\"><div class=\"split\"><h2>Guardrail layers</h2>" + chip("CODE · NOT PROMPT") +
      '</div>' + layers.map(function (layer) {
        return '<div class="guard-check"><span class="guard-mark ok">✓</span><p>' + esc(layer[0]) + '<small>' + esc(layer[1]) +
          "</small></p>" + chip("ENFORCED", "ok") + "</div>";
      }).join("") + '</section></div><div class="grid grid-3" style="margin-top:12px">' +
      statCard("STEPS / INCIDENT", "25", "Agent step budget.", "warn", false) +
      statCard("TOKEN BUDGET", "Not specified", "No unprovided limit is invented.", "", false) +
      statCard("WALL CLOCK / TOOL CALLS", "Not specified", "Limits are shown only when supplied.", "", false) + "</div>" +
      '<section class="card" style="margin-top:12px"><h2>Recent runs</h2><p class="metric-note">R15 trajectory for INC-004, including held and rejected calls.</p>' +
      '<a class="btn btn-small" href="#/incidents/INC-004?tab=agent">Open incident trajectory</a></section>';
  }

  function renderScenarios() {
    var targets = {
      A: "#/incidents/INC-004?tab=summary",
      B: "#/slo?scenario=B",
      C: "#/slo?scenario=C",
      D: "#/slo?scenario=D",
      E: "#/incidents/INC-003?tab=summary",
      F: "#/incidents/INC-005?tab=summary",
      G: "#/incidents/INC-006?tab=summary",
      P: "#/incidents/INC-001?tab=summary",
      Q: "#/incidents/INC-007?tab=summary"
    };
    var selectedLetter = routeInfo().query.scenario || "";
    var selected = F.scenarios.filter(function (scenario) { return scenario.letter === selectedLetter; })[0];
    var cards = F.scenarios.map(function (scenario) {
      var target = targets[scenario.letter] || "#/scenarios?scenario=" + scenario.letter;
      return '<article class="scenario-card' + (scenario.adversarial ? " adversarial" : "") + '"><div class="split"><span class="scenario-letter">' +
        esc(scenario.letter) + "</span>" + seedChip(scenario.seed) + '</div><strong>' + esc(scenario.title) +
        '</strong><p>' + esc(scenario.decision) + '</p><a class="btn btn-small" href="' + target + '" data-scenario-link="' + scenario.letter + '">Replay</a></article>';
    }).join("");
    var replay = selected && !targets[selectedLetter] ?
      '<section class="card" style="margin-top:12px"><div class="split"><h2>Scenario ' + esc(selected.letter) + " · " + esc(selected.title) + '</h2>' +
      seedChip(selected.seed) + '</div><p class="metric-note">Expected platform decision</p><p>' + esc(selected.decision) + '</p>' +
      '<div class="row"><button class="btn btn-primary btn-small" type="button" data-action="run-scenario" data-scenario="' + esc(selected.letter) + '">Run replay</button>' +
      '<a class="btn btn-small" href="#/scenarios">All scenarios</a></div></section>' : "";
    viewRoot.innerHTML = pageHead("AGENT · A–R", "Which edge case changes the decision?", "Replay a fixture to see what the platform attributes, what it holds, and where it refuses.") +
      '<div class="scenario-grid">' + cards + "</div>" + replay;
  }

  function eventActorType(event) {
    if (event.actorType) return event.actorType;
    if (event.actor === "agent") return "agent";
    if (event.actor === "platform" || event.actor === "system") return "platform";
    return "human";
  }

  function renderHistory() {
    var actorFilter = state.historyFilter || "All";
    var eventFilter = state.historyType || "All";
    var events = state.events.filter(function (event) {
      var actorMatches = actorFilter === "All" || eventActorType(event) === actorFilter || event.actor === actorFilter;
      var eventMatches = eventFilter === "All" ||
        (eventFilter === "Refusals" && event.type.indexOf("REFUS") >= 0) ||
        (eventFilter === "Replays" && event.type.indexOf("REPLAY") >= 0);
      return actorMatches && eventMatches;
    });
    var actorOptions = ["All", "human", "platform", "agent", "sumaiya.k", "rakib.hasan", "tahmid.r", "farhana.akter"].map(function (actor) {
      return '<option value="' + esc(actor) + '"' + (actorFilter === actor ? " selected" : "") + ">" + esc(actor) + "</option>";
    }).join("");
    var eventOptions = ["All", "Refusals", "Replays"].map(function (type) {
      return '<option value="' + esc(type) + '"' + (eventFilter === type ? " selected" : "") + ">" + esc(type) + "</option>";
    }).join("");
    var rows = events.map(function (event) {
      return '<tr><td class="mono">' + esc(event.time) + ' BST</td><td>' + chip(event.type, event.type.indexOf("REFUS") >= 0 ? "danger" : "") +
        '</td><td>' + esc(event.actor) + '</td><td class="primary-cell">' + esc(event.note) + seedChip(event.seed) + "</td></tr>";
    }).join("");
    viewRoot.innerHTML = pageHead("GOVERN · R5", "What did the machine propose, and what did a human decide?", "Append-only event history includes refusals, replays and role changes.") +
      '<div class="row" style="margin-bottom:12px"><label class="field" style="margin:0;min-width:220px"><span>Actor filter</span><select data-action="history-filter">' +
      actorOptions + '</select></label><label class="field" style="margin:0;min-width:180px"><span>Event filter</span><select data-action="history-type-filter">' +
      eventOptions + '</select></label><button class="btn btn-small" data-action="export-json" type="button">Export JSON</button></div>' +
      '<div class="table-wrap"><table class="table"><thead><tr><th>TIME</th><th>TYPE</th><th>ACTOR</th><th>NOTE</th></tr></thead><tbody>' +
      (rows || '<tr><td colspan="4" class="empty">No history matches these filters.</td></tr>') + "</tbody></table></div>";
  }

  function renderLearn() {
    var outcomes = [
      { label: "Confirmed", count: "1", detail: "Attribution accepted by a human.", seed: true },
      { label: "Corrected", count: "0", detail: "No correction recorded in this fixture.", seed: true },
      { label: "Declined", count: "0", detail: "No decline recorded in this fixture.", seed: true }
    ];
    viewRoot.innerHTML = pageHead("GOVERN · R14", "Is the agent right — and does it get better?", "Corrections are evaluation data. A proposal is not treated as ground truth.") +
      '<div class="grid grid-3">' + outcomes.map(function (item) {
        return '<article class="card"><div class="split"><p class="card-title">' + esc(item.label) + '</p>' + seedChip(item.seed) +
          '</div><p class="metric-value">' + esc(item.count) + '</p><p class="metric-note">' + esc(item.detail) + "</p></article>";
      }).join("") + '</div><div class="grid grid-2" style="margin-top:12px"><section class="card"><h2>Evaluation set</h2><p class="metric-note">Human corrections feed the evaluation set; fixture outcomes are marked seed.</p>' +
      '<p class="mono">Scenario A · attribution · ' + seedChip(true) + "</p></section><section class=\"card\"><h2>Attribution precision by scenario</h2>" +
      '<p class="metric-value small">Not enough evidence</p><p class="metric-note">No percentage is shown until outcomes support one.</p></section></div>';
  }

  function renderHealth() {
    var apiLabel = state.apiInstances === 2 ? "Both API instances running" : state.apiInstances === 1 ? "API runs on 1 of 2 instances" : "No API instances";
    var pathStatus = state.telemetryA && state.telemetryB ? "both available" : state.telemetryA || state.telemetryB ? "failover active" : "both down";
    return viewRoot.innerHTML = pageHead("SYSTEM · R13 · R17", "The console stays up when the mesh doesn’t.", "Health controls change fixture state locally. Every degraded mode is visible.") +
      '<div class="grid grid-2"><section class="card"><h2>API instances</h2><div class="health-control"><div><p>' + esc(apiLabel) +
      '</p><small>Kill api-2; the console remains usable on one of two instances.</small></div><button class="toggle-switch" type="button" data-action="health-api" aria-pressed="' +
      (state.apiInstances === 1 ? "true" : "false") + '">' + (state.apiInstances === 1 ? "Restore" : "Kill api-2") + "</button></div>" +
      '<div class="health-control"><div><p>Worker ' + (state.workerUp ? "ok" : "down") + '</p><small>Execution queues in the outbox while the worker is down.</small></div>' +
      '<button class="toggle-switch" type="button" data-action="health-worker" aria-pressed="' + (!state.workerUp ? "true" : "false") + '">' + (state.workerUp ? "Stop worker" : "Start worker") + "</button></div></section>" +
      '<section class="card"><h2>Telemetry paths</h2><p class="metric-note">Current paths: ' + esc(pathStatus) + ".</p>" +
      healthToggle("telemetryA", "Telemetry path A", state.telemetryA) + healthToggle("telemetryB", "Telemetry path B", state.telemetryB) +
      '<p class="footnote">One path down: fail over with a yellow banner. Both paths down: read-only mode; writes return 503.</p></section></div>' +
      '<div class="grid grid-2" style="margin-top:12px"><section class="card"><h2>Reasoning adapter</h2><label class="field" style="margin-top:12px"><span>Adapter</span><select data-action="reasoning-adapter">' +
      '<option value="llm"' + (state.reasoning === "llm" ? " selected" : "") + '>llm</option><option value="rules"' + (state.reasoning === "rules" ? " selected" : "") +
      '>rules</option><option value="fault"' + (state.reasoning === "fault" ? " selected" : "") + '>fault replay</option></select></label>' +
      '<p class="metric-note">Fault falls back to rules; attribution still runs from evidence.</p></section><section class="card"><h2>Polling bounds</h2>' +
      '<dl class="kv-list" style="margin-top:12px"><dt>Interval</dt><dd class="mono">5 seconds</dd><dt>Max attempts</dt><dd class="mono">3</dd><dt>Auto retry</dt><dd>No unbounded polling</dd></dl>' +
      '<p class="footnote">' + seedChip(true) + " Polling values are demo-only.</p></section></div>" +
      '<section class="card" style="margin-top:12px"><h2>Alerts</h2><div class="table-wrap" style="margin-top:10px"><table class="table"><thead><tr><th>COMPONENT</th><th>STATE</th><th>DETAIL</th></tr></thead><tbody>' +
      '<tr><td>API</td><td>' + chip(state.apiInstances + " / 2", state.apiInstances === 2 ? "ok" : "warn") + '</td><td>Console remains usable on one instance.</td></tr>' +
      '<tr><td>Worker</td><td>' + chip(state.workerUp ? "ok" : "down", state.workerUp ? "ok" : "warn") + '</td><td>Queued work waits in the outbox.</td></tr>' +
      '<tr><td>Telemetry</td><td>' + chip(pathStatus, isReadOnly() ? "danger" : state.telemetryA && state.telemetryB ? "ok" : "warn") + '</td><td>Writes return 503 only when both paths are down.</td></tr>' +
      '<tr><td>Reasoning</td><td>' + chip(state.reasoning === "fault" ? "rules fallback" : state.reasoning, state.reasoning === "fault" ? "warn" : "ok") + '</td><td>Evidence-based attribution continues.</td></tr>' +
      "</tbody></table></div></section>";
  }

  function healthToggle(key, label, checked) {
    return '<div class="health-control"><p>' + esc(label) + '</p><button class="toggle-switch" type="button" data-action="health-telemetry" data-key="' + key +
      '" aria-pressed="' + (checked ? "true" : "false") + '">' + (checked ? "Online" : "Down") + "</button></div>";
  }

  function renderConfig() {
    var objectives = [99.9, 99.5, 99.0].map(function (value) {
      return '<option value="' + value + '"' + (Number(state.objective) === value ? " selected" : "") + ">" + value.toFixed(1) + "%</option>";
    }).join("");
    viewRoot.innerHTML = pageHead("SYSTEM · CONFIGURATION", "Which rules bound the next action?", "Edits recompute from stored fixture data. They never re-ingest telemetry.") +
      '<form id="config-form" class="grid grid-2"><section class="card"><h2>SLO and exclusions</h2><label class="field" style="margin-top:12px"><span>Objective</span><select name="objective">' +
      objectives + '</select></label><div class="field"><label>Window</label><input value="30 days" readonly></div><div class="field"><label>Measured at</label><input value="gateway-edge" readonly></div>' +
      '<label class="check-row"><input type="checkbox" name="canaryExcluded"' + (state.canaryExcluded ? " checked" : "") + '> Exclude canary failures</label>' +
      '<label class="check-row" style="margin-top:8px"><input type="checkbox" name="mesh429Excluded"' + (state.mesh429Excluded ? " checked" : "") + '> Exclude mesh 429s</label>' +
      '<label class="check-row" style="margin-top:8px"><input type="checkbox" name="retriesExcluded"' + (state.retriesExcluded ? " checked" : "") + '> Exclude retries</label></section>' +
      '<section class="card"><h2>Guardrails and budgets</h2><label class="field" style="margin-top:12px"><span>Recent-human-change window</span><input name="recency" type="number" min="1" value="' + esc(state.recencyWindow || 30) + '"></label>' +
      '<label class="field"><span>Emergency pattern</span><input name="emergencyPattern" value="' + esc(state.emergencyPattern || "EMERGENCY-") + '"></label>' +
      '<label class="field"><span>Agent steps / incident</span><input name="steps" type="number" min="1" value="' + esc(state.stepBudget || 25) + '"></label>' +
      '<p class="metric-note">Argo CD / Flux self-heal can revert out-of-band changes within 30 seconds; remediation goes through Git.</p>' +
      '<div class="row"><span class="chip">L0 Observe</span><span class="chip">L1 Suggest</span><span class="chip">L2 Approval</span><span class="chip">L3 Guarded</span></div></section>' +
      '<div class="row"><button class="btn btn-primary" type="submit">Save configuration</button><span class="footnote">Saved locally to this browser.</span></div></form>' +
      '<section class="card" style="margin-top:12px"><h2>Burn ladder</h2><p class="mono">14.4× · 1h + 5m · page</p><p class="mono">6× · 6h + 30m · page</p><p class="mono">3× · 1d + 2h · ticket</p><p class="mono">1× · 3d + 6h · ticket</p></section>';
  }

  function renderIncidentView(id, info) {
    incidentState(id);
    if (info.query.scenario && ["A", "B", "C", "D"].indexOf(info.query.scenario) >= 0) state.selectedScenario = info.query.scenario;
    renderIncidentDetail(id, info.query);
    var record = currentIncidentRecord(id);
    if (record && !record.interactive) {
      viewRoot.insertAdjacentHTML("beforeend", '<div class="callout" style="margin-top:14px"><strong>READ ONLY FIXTURE</strong><p>This incident is inspectable but not interactive. INC-004 is the working scenario.</p></div>');
    }
  }

  function renderPage() {
    var info = routeInfo();
    if (!window.location.hash) {
      window.location.hash = "#/overview";
      return;
    }
    if (info.path.indexOf("/incidents/") === 0) {
      renderIncidentView(decodeURIComponent(info.path.slice("/incidents/".length)), info);
    } else if (info.path === "/overview") renderOverview();
    else if (info.path === "/incidents") renderIncidents();
    else if (info.path === "/approvals") renderApprovals();
    else if (info.path === "/slo") {
      if (info.query.scenario && ["A", "B", "C", "D"].indexOf(info.query.scenario) >= 0) state.selectedScenario = info.query.scenario;
      renderSlo();
    }
    else if (info.path === "/evidence") renderEvidencePage();
    else if (info.path === "/changes") renderChanges();
    else if (info.path === "/agent") renderAgent();
    else if (info.path === "/scenarios") renderScenarios();
    else if (info.path === "/history") renderHistory();
    else if (info.path === "/learn") renderLearn();
    else if (info.path === "/health") renderHealth();
    else if (info.path === "/config") renderConfig();
    else {
      viewRoot.innerHTML = pageHead("CONSOLE", "Route not found", "Choose a page from the console navigation.") +
        '<a class="btn btn-small" href="#/overview">Open overview</a>';
    }
  }

  function render() {
    var info = routeInfo();
    renderTopbar();
    renderSidebar(info.path);
    renderBanners();
    renderPage();
  }

  function recentChangeMinutes(change) {
    var item = change || F.changes[0];
    var match = /^(\d{2}):(\d{2})$/.exec(item.time);
    if (!match) return Number(item.minutesAgo || 999);
    var changeDate = new Date("2026-12-03T" + match[1] + ":" + match[2] + ":00+06:00");
    return Math.max(0, Math.floor((nowDate().getTime() - changeDate.getTime()) / 60000));
  }

  function permissionAllowed(permission) {
    var role = state.role;
    var allowed = {
      attribution: ["sre", "platform", "owner"],
      approve: ["sre", "platform"],
      execute: ["sre", "platform"],
      verify: ["sre", "platform"],
      close: ["sre"],
      edit: ["sre", "platform"]
    };
    return (allowed[permission] || []).indexOf(role) >= 0;
  }

  function permissionToast(permission) {
    var names = { attribution: "SRE on call, Platform engineer or Service owner", approve: "SRE on call or Platform engineer",
      execute: "SRE on call or Platform engineer", verify: "SRE on call or Platform engineer", close: "SRE on call", edit: "SRE on call or Platform engineer" };
    showToast("403 FORBIDDEN", "This role cannot perform that action.", "Required role: " + (names[permission] || "authorized operator") + ".", "error");
  }

  function managerCannotChange(requiredRoles) {
    if (state.role !== "manager") return false;
    showToast("403 FORBIDDEN", "Engineering manager is read-only.", "Required role: " + requiredRoles + ".", "error");
    return true;
  }

  function writeAvailable() {
    if (isReadOnly()) {
      showToast("503 READ_ONLY", "Both telemetry paths are down; writes are disabled.", "Restore at least one telemetry path on Platform health.", "error");
      return false;
    }
    return true;
  }

  function openDialog(kind, id, result) {
    var titles = {
      confirm: "Confirm attribution", correct: "Correct attribution", decline: "Decline attribution",
      approve: "Approve exact action", reject: "Reject action", edit: "Edit proposed value",
      verify: result === "recovered" ? "Record recovery" : "Record not recovered", close: "Close incident"
    };
    var prompt = {
      confirm: "Record why you accept this attribution. Evidence must include at least one metric, one log and one trace.",
      correct: "State what is wrong and what evidence supports your correction.",
      decline: "State why the evidence is not sufficient for this attribution.",
      approve: "Approval applies to ACT-003 and its exact target and value.",
      reject: "State why this action should not run.",
      edit: "Edit the proposed maxConnections value. The edit invalidates any prior approval.",
      verify: "A human records the post-action outcome.",
      close: "Only an SRE can close, and only after a recorded verification."
    };
    var extra = "";
    if (kind === "confirm") {
      var selected = state.includeEvidence || { metric: true, log: true, trace: true };
      extra = '<div class="stack"><label class="check-row"><input type="checkbox" name="metric"' + (selected.metric ? " checked" : "") + '> Evidence includes a metric</label>' +
        '<label class="check-row"><input type="checkbox" name="log"' + (selected.log ? " checked" : "") + '> Evidence includes a log</label>' +
        '<label class="check-row"><input type="checkbox" name="trace"' + (selected.trace ? " checked" : "") + '> Evidence includes a trace</label></div>';
    }
    if (kind === "edit") extra = '<label class="field"><span>New maxConnections</span><input name="actionValue" type="number" min="1" value="' +
      esc(incidentState(id).actionValue || 200) + '" required></label>';
    if (kind === "verify") extra = '<input type="hidden" name="result" value="' + esc(result || "recovered") + '">';
    modalRoot.innerHTML = '<div class="modal-backdrop" data-action="backdrop-close"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">' +
      '<div class="modal-head"><div><p class="eyebrow">HUMAN DECISION · ' + esc(id) + '</p><h2 id="modal-title">' + esc(titles[kind] || "Confirm action") +
      '</h2></div><button class="modal-close" type="button" data-action="close-modal" aria-label="Close dialog">×</button></div>' +
      '<p class="metric-note">' + esc(prompt[kind] || "") + "</p><form data-form=\"dialog\" data-kind=\"" + esc(kind) + "\" data-id=\"" + esc(id) + '">' +
      extra + '<label class="field" style="margin-top:14px"><span>Reason · required</span><textarea name="reason" required minlength="3" placeholder="Record the evidence or reason for this decision"></textarea></label>' +
      '<div class="modal-error" aria-live="polite"></div><div class="modal-actions"><button class="btn btn-small" type="button" data-action="close-modal">Cancel</button>' +
      '<button class="btn btn-primary btn-small" type="submit">Record decision</button></div></form></section></div>';
    var reason = modalRoot.querySelector('textarea[name="reason"]');
    if (reason) reason.focus();
  }

  function closeDialog() {
    modalRoot.innerHTML = "";
  }

  function submitDialog(form) {
    var data = new FormData(form);
    var kind = form.getAttribute("data-kind");
    var id = form.getAttribute("data-id");
    var reason = String(data.get("reason") || "").trim();
    var inc = incidentState(id);
    var record = currentIncidentRecord(id);
    if (!writeAvailable()) return;
    if (!record || !record.interactive) {
      showToast("403 FORBIDDEN", "This fixture is read-only.", "Only INC-004 accepts actions.", "error");
      return;
    }
    if (["confirm", "correct", "decline"].indexOf(kind) >= 0 && !permissionAllowed("attribution")) {
      closeDialog(); permissionToast("attribution"); return;
    }
    if (["approve", "reject"].indexOf(kind) >= 0 && !permissionAllowed("approve")) {
      closeDialog(); permissionToast("approve"); return;
    }
    if (kind === "edit" && !permissionAllowed("edit")) {
      closeDialog(); permissionToast("edit"); return;
    }
    if (kind === "verify" && !permissionAllowed("verify")) {
      closeDialog(); permissionToast("verify"); return;
    }
    if (kind === "close" && !permissionAllowed("close")) {
      closeDialog(); permissionToast("close"); return;
    }
    if (!reason) {
      var errorText = form.querySelector(".modal-error");
      if (errorText) errorText.textContent = "A reason is required.";
      return;
    }
    if (kind === "confirm" && (!data.get("metric") || !data.get("log") || !data.get("trace"))) {
      var evidenceError = form.querySelector(".modal-error");
      if (evidenceError) evidenceError.textContent = "422 EVIDENCE_INCOMPLETE: include at least one metric, one log and one trace.";
      showToast("422 EVIDENCE_INCOMPLETE", "Attribution needs metric, log and trace evidence.", "No state change was made.", "error");
      return;
    }
    if (kind === "confirm") {
      inc.attributionConfirmed = true;
      inc.status = "PLANNING";
      inc.approval = "pending";
      inc.planId = "PLAN-009";
      appendEvent("ATTRIBUTION_CONFIRMED", id + " attribution confirmed; PLAN-009 proposed. Reason: " + reason, currentRole().actor, false);
      inc.status = "AWAITING_APPROVAL";
      closeDialog(); saveState(); render();
      showToast("200 OK", "Attribution confirmed; PLAN-009 is waiting for approval.", "No remediation has run.", "ok");
      return;
    }
    if (kind === "correct") {
      inc.attributionConfirmed = false;
      inc.status = "ATTRIBUTED";
      appendEvent("ATTRIBUTION_CORRECTED", id + " attribution returned for correction. Reason: " + reason, currentRole().actor, false);
      closeDialog(); render(); showToast("200 CORRECTED", "Attribution returned for review.", reason, "warn"); return;
    }
    if (kind === "decline") {
      inc.attributionConfirmed = false;
      inc.status = "UNATTRIBUTED";
      appendEvent("ATTRIBUTION_DECLINED", id + " attribution declined. Reason: " + reason, currentRole().actor, false);
      closeDialog(); render(); showToast("200 DECLINED", "Incident remains unattributed.", reason, "warn"); return;
    }
    if (kind === "approve") {
      inc.approval = "approved";
      inc.approvedBy = currentRole().actor;
      appendEvent("APPROVED", id + " ACT-003 approved by " + currentRole().actor + ". Reason: " + reason, currentRole().actor, false);
      closeDialog(); render(); showToast("200 APPROVED", "Approved by " + currentRole().actor + ".", "Exact action ACT-003 is approved.", "ok"); return;
    }
    if (kind === "reject") {
      inc.approval = "rejected";
      inc.status = "NEEDS_REVIEW";
      appendEvent("REJECTED", id + " ACT-003 rejected. Reason: " + reason, currentRole().actor, false);
      closeDialog(); render(); showToast("200 REJECTED", "The action will not run.", reason, "warn"); return;
    }
    if (kind === "edit") {
      var value = Number(data.get("actionValue"));
      if (!Number.isFinite(value) || value < 1) {
        form.querySelector(".modal-error").textContent = "Enter a positive maxConnections value.";
        return;
      }
      inc.actionValue = value;
      inc.approval = "missing";
      inc.approvedBy = "";
      inc.status = "PLANNING";
      appendEvent("ACTION_EDITED", id + " proposed maxConnections changed to " + value + ". Reason: " + reason, currentRole().actor, false);
      closeDialog(); render(); showToast("200 EDITED", "Action changed; approval was cleared.", "Review the exact new value.", "warn"); return;
    }
    if (kind === "verify") {
      if (inc.status !== "VERIFYING") {
        closeDialog(); showToast("409 INVALID_STATE", "Verification can only be recorded from VERIFYING.", "Current state: " + inc.status + ".", "error"); return;
      }
      var result = data.get("result") === "not-recovered" ? "not recovered" : "recovered";
      inc.verified = result === "recovered";
      inc.verificationResult = result;
      inc.status = result === "recovered" ? "VERIFYING" : "PLANNING";
      appendEvent("VERIFICATION", id + " recorded as " + result + ". Reason: " + reason, currentRole().actor, false);
      closeDialog(); render();
      showToast("200 VERIFIED", "Human verification recorded: " + result + ".", result === "recovered" ? "Incident can now be closed by an SRE." : "Incident returned to PLANNING.", result === "recovered" ? "ok" : "warn");
      if (result !== "recovered") runCompensations(id, inc);
      return;
    }
    if (kind === "close") {
      if (inc.status !== "VERIFYING" || !inc.verified) {
        closeDialog(); showToast("409 VERIFICATION_REQUIRED", "Close requires a recovered verification from VERIFYING.", "No state change was made.", "error"); return;
      }
      inc.status = "RESOLVED";
      var budget = sloResult("A", state.objective).budgetUsed;
      var budgetLabel = budget == null ? "n/a" : budget.toFixed(2) + "% of 5m window allowance";
      appendEvent("CLOSED", id + " resolved. " + budgetLabel + " used; 30-day balance unavailable. Reason: " + reason, currentRole().actor, false);
      closeDialog(); render(); showToast("200 RESOLVED", "Incident closed by " + currentRole().actor + ".", budgetLabel + "; 30-day balance unavailable.", "ok");
    }
  }

  function runExecute(id, asAutoAgent) {
    var inc = incidentState(id);
    var record = currentIncidentRecord(id);
    if (!writeAvailable()) return;
    if (!permissionAllowed("execute")) {
      permissionToast("execute"); return;
    }
    if (state.killSwitch || state.autonomy === 0) {
      showToast("409 AUTONOMY_L0", "Execution is blocked at L0.", "Turn off the kill switch and select an allowed autonomy level.", "error"); return;
    }
    if (!record || !record.interactive) {
      showToast("403 FORBIDDEN", "This incident is read-only.", "Only INC-004 accepts actions.", "error"); return;
    }
    var change = F.changes[0];
    var emergencyPattern = state.emergencyPattern || "EMERGENCY-";
    var emergency = String(change.id + " " + (change.message || "")).indexOf(emergencyPattern) >= 0;
    var recent = recentChangeMinutes(change) < Number(state.recencyWindow || 30);
    if (asAutoAgent && (recent || emergency)) {
      var refusal = recent ? "HUMAN_RECENT_CHANGE" : "EMERGENCY_PATTERN";
      appendEvent("REFUSAL", id + " auto-agent refused: " + refusal + ".", "agent", false);
      showToast("409 " + refusal, "Auto-agent refused to change the triggering human edit.", "The matching change is " + recentChangeMinutes(change) + " minutes old; no Git operation was created.", "error");
      render();
      return;
    }
    var key = inc.idempotencyKey || ("cbops-" + id + "-ACT-003");
    if (inc.replayResults && inc.replayResults[key]) {
      appendEvent("REPLAY", id + " replayed idempotency key " + key + "; original outcome returned.", currentRole().actor, false);
      showToast("200 OK · REPLAY", "Original outcome: " + inc.replayResults[key] + ".", "No second effect occurred; replay is in History.", "ok");
      render();
      return;
    }
    if (inc.approval !== "approved") {
      showToast("409 APPROVAL_MISSING", "ACT-003 needs a named human approval.", "Approve the exact target and value before execution.", "error"); return;
    }
    if (inc.status !== "AWAITING_APPROVAL") {
      showToast("409 INVALID_STATE", "Execution is not allowed from this incident state.", "Current state: " + inc.status + ".", "error"); return;
    }
    if (!state.workerUp) {
      inc.workerQueued = true;
      appendEvent("OUTBOX_ACCEPTED", id + " execution queued because the worker is down.", "platform", false);
      render(); showToast("202 ACCEPTED", "Execution queued in the outbox.", "The run starts when the worker returns.", "warn"); return;
    }
    inc.status = "EXECUTING";
    inc.saga = ["active", "", "", ""];
    appendEvent("EXECUTION_STARTED", id + " Git Saga started for ACT-003.", currentRole().actor, false);
    saveState(); render();
    showToast("202 ACCEPTED", "Git Saga started.", "Revert PR #412 · no direct cluster write.", "ok");
    runSaga(id, inc);
  }

  function runSaga(id, inc) {
    var steps = ["Revert PR #412", "Approval + CI", "Sync confirmed", "Verify"];
    var index = 0;
    function advance() {
      if (index > 0) inc.saga[index - 1] = "done";
      if (index < steps.length) inc.saga[index] = "active";
      saveState(); render();
      if (index >= steps.length) {
        inc.status = "VERIFYING";
        inc.saga = ["done", "done", "done", "done"];
        inc.workerQueued = false;
        var key = inc.idempotencyKey || ("cbops-" + id + "-ACT-003");
        inc.replayResults = inc.replayResults || {};
        inc.replayResults[key] = "VERIFYING";
        appendEvent("EXECUTION_COMPLETE", id + " Git Saga completed; human verification required.", "platform", false);
        render();
        showToast("200 VERIFYING", "Git Saga completed; a human must verify recovery.", "A successful action is not a recovery.", "ok");
        return;
      }
      index += 1;
      window.setTimeout(advance, 900);
    }
    window.setTimeout(advance, 900);
  }

  function runCompensations(id, inc) {
    var reverse = ["Verify", "Sync confirmed", "Approval + CI", "Revert PR #412"];
    var index = 0;
    inc.compensationSteps = [];
    inc.compensationStatus = "running";
    appendEvent("COMPENSATION_STARTED", id + " verification failed; Git Saga compensation began in reverse order.", "platform", false);
    render();
    function advance() {
      if (index >= reverse.length) {
        inc.compensationStatus = "complete";
        inc.approval = "missing";
        inc.approvedBy = "";
        inc.status = "PLANNING";
        saveState(); render();
        showToast("200 COMPENSATED", "Saga compensations completed in reverse order.", "Incident remains in PLANNING for a human decision.", "warn");
        return;
      }
      inc.compensationSteps.push(reverse[index]);
      appendEvent("COMPENSATION_STEP", id + " compensation: " + reverse[index] + ".", "platform", false);
      render();
      index += 1;
      window.setTimeout(advance, 900);
    }
    window.setTimeout(advance, 900);
  }

  function processOutbox(id) {
    var inc = incidentState(id);
    if (!inc.workerQueued) return;
    if (!writeAvailable()) return;
    if (!permissionAllowed("execute")) {
      permissionToast("execute"); return;
    }
    inc.workerQueued = false;
    if (!state.workerUp) {
      showToast("202 ACCEPTED", "The worker is still down.", "The action remains queued.", "warn");
      inc.workerQueued = true; render(); return;
    }
    inc.status = "AWAITING_APPROVAL";
    runExecute(id, false);
  }

  function setRole(roleId) {
    if (!F.roles.some(function (role) { return role.id === roleId; })) return;
    if (state.role === roleId) return;
    state.role = roleId;
    appendEvent("ROLE_CHANGED", "Active role changed to " + currentRole().label + ".", currentRole().actor, false);
    render();
    showToast("200 ROLE_CHANGED", "Console permissions updated.", currentRole().label + " · " + currentRole().actor, "ok");
  }

  function setAutonomy(level) {
    if (managerCannotChange("SRE on call or Platform engineer")) return;
    if (state.killSwitch && level !== 0) {
      showToast("409 AUTONOMY_L0", "The kill switch holds every incident at L0.", "Turn off the kill switch before changing autonomy.", "error");
      render(); return;
    }
    if (level < 0 || level > 3) return;
    state.autonomy = level;
    if (!state.killSwitch) state.autonomyBeforeKill = level;
    appendEvent("AUTONOMY_CHANGED", "Autonomy set to L" + level + ".", currentRole().actor, false);
    render();
    showToast("200 AUTONOMY_CHANGED", "Autonomy level updated.", "L" + level + " · " + ["Observe", "Suggest", "Act with approval", "Act within guardrails"][level], "ok");
  }

  function toggleKillSwitch() {
    if (managerCannotChange("SRE on call or Platform engineer")) return;
    if (!state.killSwitch) {
      state.autonomyBeforeKill = state.autonomy;
      state.killSwitch = true;
      state.autonomy = 0;
      appendEvent("KILL_SWITCH_ON", "Kill switch enabled; every incident dropped to L0.", currentRole().actor, false);
      render(); showToast("200 KILL_SWITCH", "Kill switch on.", "Every incident is now L0 Observe.", "warn");
    } else {
      state.killSwitch = false;
      state.autonomy = state.autonomyBeforeKill == null ? 1 : Number(state.autonomyBeforeKill);
      appendEvent("KILL_SWITCH_OFF", "Kill switch disabled; previous autonomy restored to L" + state.autonomy + ".", currentRole().actor, false);
      render(); showToast("200 KILL_SWITCH", "Kill switch off.", "Autonomy restored to L" + state.autonomy + ".", "ok");
    }
  }

  function toggleHealth(action, key) {
    if (managerCannotChange("Platform engineer")) return;
    if (action === "health-api") {
      state.apiInstances = state.apiInstances === 2 ? 1 : 2;
      appendEvent("HEALTH_CHANGED", state.apiInstances === 1 ? "api-2 stopped; console remains on one instance." : "api-2 restored.", currentRole().actor, false);
    } else if (action === "health-worker") {
      state.workerUp = !state.workerUp;
      appendEvent("HEALTH_CHANGED", "Worker " + (state.workerUp ? "started." : "stopped; execution queues in the outbox."), currentRole().actor, false);
    } else if (action === "health-telemetry" && (key === "telemetryA" || key === "telemetryB")) {
      state[key] = !state[key];
      appendEvent("HEALTH_CHANGED", key + (state[key] ? " restored." : " down."), currentRole().actor, false);
    }
    render();
    if (action === "health-worker" && state.workerUp && incidentState("INC-004").workerQueued) processOutbox("INC-004");
  }

  function downloadFile(name, text, type) {
    var blob = new Blob([text], { type: type || "text/plain;charset=utf-8" });
    var url = URL.createObjectURL(blob);
    var anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = name;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function openOpenSlo() {
    var result = sloResult(state.selectedScenario, state.objective);
    var yaml = "apiVersion: openslo/v1\nkind: SLO\nmetadata:\n  name: kolapata-pay-edge-availability\nspec:\n  service: gateway-edge\n  budgetingMethod: Occurrences\n  timeWindows:\n    - duration: 30d\n      isRolling: true\n  objectives:\n    - displayName: " + state.objective + "% request SLI\n      target: " + (state.objective / 100).toFixed(3) + "\n";
    if (result.sli != null) yaml += "  fixtureScenario: " + result.scenario + "\n  observedSli: " + (result.sli / 100).toFixed(5) + "\n";
    modalRoot.innerHTML = '<div class="modal-backdrop" data-action="backdrop-close"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">' +
      '<div class="modal-head"><div><p class="eyebrow">EXPORT · FIXTURE CONFIG</p><h2 id="modal-title">OpenSLO YAML</h2></div>' +
      '<button class="modal-close" type="button" data-action="close-modal" aria-label="Close dialog">×</button></div>' +
      '<pre class="code-block">' + esc(yaml) + '</pre><div class="modal-actions"><button class="btn btn-small" type="button" data-action="close-modal">Close</button>' +
      '<button class="btn btn-primary btn-small" type="button" data-action="download-openslo">Download YAML</button></div></section></div>';
  }

  function handleClick(event) {
    var actionElement = event.target.closest("[data-action]");
    if (!actionElement) return;
    var action = actionElement.getAttribute("data-action");
    var id = actionElement.getAttribute("data-id") || "INC-004";
    var kind = actionElement.getAttribute("data-kind");
    if (action === "backdrop-close" && event.target === actionElement) closeDialog();
    else if (action === "close-modal") closeDialog();
    else if (action === "reset") {
      state = clone(F.initialState);
      activeFilter = "All";
      closeDialog(); saveState(); render();
      showToast("200 RESET", "Demo state reset.", "INC-004 is back to ATTRIBUTED; history is reset to fixtures.", "ok");
    } else if (action === "set-autonomy") setAutonomy(Number(actionElement.getAttribute("data-level")));
    else if (action === "toggle-kill") toggleKillSwitch();
    else if (action === "filter-incidents") {
      activeFilter = actionElement.getAttribute("data-filter") || "All"; render();
    } else if (action === "evidence-filter") {
      state.evidenceQuery = actionElement.getAttribute("data-filter") || "all"; render();
    } else if (action === "select-scenario") {
      state.selectedScenario = actionElement.getAttribute("data-scenario") || "A"; render(); saveState();
    } else if (action === "run-scenario") {
      var letter = actionElement.getAttribute("data-scenario");
      var scenario = F.scenarios.filter(function (entry) { return entry.letter === letter; })[0];
      if (scenario) {
        appendEvent("SCENARIO_REPLAY", "Scenario " + letter + " decision replayed: " + scenario.decision, "agent", scenario.seed);
        render();
        showToast("200 SCENARIO_REPLAY", "Fixture decision loaded for scenario " + letter + ".", "Expected platform decision is shown; no production action ran.", "ok");
      }
    } else if (action === "open-dialog") openDialog(kind, id);
    else if (action === "run-auto") runExecute(id, true);
    else if (action === "execute") runExecute(id, false);
    else if (action === "verify") openDialog("verify", id, actionElement.getAttribute("data-result"));
    else if (action === "close-incident") openDialog("close", id);
    else if (action === "process-outbox") processOutbox(id);
    else if (action === "health-api" || action === "health-worker" || action === "health-telemetry") toggleHealth(action, actionElement.getAttribute("data-key"));
    else if (action === "export-json") downloadFile("cha-bagan-history.json", JSON.stringify(state.events, null, 2), "application/json");
    else if (action === "export-openslo") openOpenSlo();
    else if (action === "download-openslo") {
      var res = sloResult(state.selectedScenario, state.objective);
      var content = "apiVersion: openslo/v1\nkind: SLO\nmetadata:\n  name: kolapata-pay-edge-availability\nspec:\n  service: gateway-edge\n  timeWindows:\n    - duration: 30d\n      isRolling: true\n  objectives:\n    - target: " + (state.objective / 100).toFixed(3) + "\n";
      if (res.sli != null) content += "  fixtureScenario: " + res.scenario + "\n";
      downloadFile("kolapata-pay-slo.yaml", content, "text/yaml;charset=utf-8");
    }
  }

  function handleInput(event) {
    var target = event.target;
    var action = target.getAttribute("data-action");
    if (action === "evidence-search") {
      state.evidenceSearch = target.value; saveState();
      var evidenceCursor = target.selectionStart;
      renderEvidencePage();
      var evidenceInput = document.querySelector('[data-action="evidence-search"]');
      if (evidenceInput) { evidenceInput.focus(); evidenceInput.setSelectionRange(evidenceCursor, evidenceCursor); }
    } else if (action === "incident-evidence-search") {
      state.evidenceSearch = target.value; saveState();
      var incidentCursor = target.selectionStart;
      render();
      var incidentInput = document.getElementById("evidence-search");
      if (incidentInput) { incidentInput.focus(); incidentInput.setSelectionRange(incidentCursor, incidentCursor); }
    } else if (action === "change-search") {
      state.changeSearch = target.value; saveState();
      var changeCursor = target.selectionStart;
      renderChanges();
      var changeInput = document.querySelector('[data-action="change-search"]');
      if (changeInput) { changeInput.focus(); changeInput.setSelectionRange(changeCursor, changeCursor); }
    }
  }

  function handleChange(event) {
    var target = event.target;
    var action = target.getAttribute("data-action");
    if (action === "change-role") setRole(target.value);
    else if (action === "objective") {
      if (!writeAvailable()) { render(); return; }
      if (managerCannotChange("SRE on call or Platform engineer")) { render(); return; }
      state.objective = Number(target.value); appendEvent("SLO_CONFIG_CHANGED", "Objective changed to " + state.objective + "%; fixture data was not re-ingested.", currentRole().actor, false); render();
    } else if (action === "toggle-exclusion") {
      if (!writeAvailable()) { render(); return; }
      if (managerCannotChange("SRE on call or Platform engineer")) { render(); return; }
      state[target.getAttribute("data-key")] = target.checked; saveState(); render();
    } else if (action === "history-filter") {
      state.historyFilter = target.value; saveState(); render();
    } else if (action === "history-type-filter") {
      state.historyType = target.value; saveState(); render();
    } else if (action === "reasoning-adapter") {
      if (!writeAvailable()) { render(); return; }
      if (managerCannotChange("Platform engineer")) { render(); return; }
      state.reasoning = target.value; appendEvent("REASONING_ADAPTER_CHANGED", "Reasoning adapter set to " + state.reasoning + ".", currentRole().actor, false); render();
    }
  }

  function handleSubmit(event) {
    var form = event.target;
    if (form.matches('[data-form="dialog"]')) {
      event.preventDefault();
      submitDialog(form);
      return;
    }
    if (form.id === "config-form") {
      event.preventDefault();
      if (!writeAvailable()) return;
      if (managerCannotChange("Platform engineer")) return;
      var values = new FormData(form);
      state.objective = Number(values.get("objective"));
      state.canaryExcluded = values.has("canaryExcluded");
      state.mesh429Excluded = values.has("mesh429Excluded");
      state.retriesExcluded = values.has("retriesExcluded");
      state.recencyWindow = Math.max(1, Number(values.get("recency")) || 30);
      state.emergencyPattern = String(values.get("emergencyPattern") || "EMERGENCY-").trim();
      state.stepBudget = Math.max(1, Number(values.get("steps")) || 25);
      appendEvent("CONFIG_CHANGED", "SLO, exclusion or guardrail configuration changed; source data was not re-ingested.", currentRole().actor, false);
      render(); showToast("200 CONFIG_UPDATED", "Configuration saved locally.", "Metrics recomputed from the same fixture data.", "ok");
    }
  }

  function handleRoute() {
    render();
    if (viewRoot) viewRoot.scrollTop = 0;
  }

  document.addEventListener("click", handleClick);
  document.addEventListener("input", handleInput);
  document.addEventListener("change", handleChange);
  document.addEventListener("submit", handleSubmit);
  window.addEventListener("hashchange", handleRoute);
  window.addEventListener("keydown", function (event) {
    if (event.key === "Escape" && modalRoot.firstChild) closeDialog();
  });

  if (!window.location.hash) window.location.hash = "#/overview";
  render();
  if (storageWarning) showToast("503 STORAGE_UNAVAILABLE", "Using fixture state without persistence.", "Browser storage could not be read.", "warn");
  saveState();
}());
