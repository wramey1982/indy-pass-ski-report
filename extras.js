/* Indy NE extras: alerts, compare, drive conditions, offline, shortlist, snow trend.
   Loaded after app.js and uses its globals (state, esc, fetchJson, cwTile, ...). */
(function () {
  "use strict";
  var BUILD = "2026-12-13.3";
  window.INDY_BUILD = BUILD;
  var SEEN_KEY = "indy-ne-seen-v1";
  var DISMISS_KEY = "indy-ne-alert-dismiss-v1";
  var CMP_KEY = "indy-ne-cmp-v1";
  var TREND_KEY = "indy-ne-trend-v1";
  var CMP_MAX = 3;
  var X = { cmp: [], trend: {}, trendBusy: {}, drive: {}, driveBusy: {}, driveWanted: {}, routes: {}, alertsNws: {}, meteo: {}, places: {}, open: {}, prevOpen: null, shortlist: null, localFavs: null, day: 1, hour: 6, started: false };
  window.IndyX = X;

  function lsGet(k, d) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
  function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* full */ } }
  function byId(id) { return document.getElementById(id); }
  function today() { return nyDate(new Date()); }
  function allSpots() { return state.resorts.concat(state.nordic || []); }
  function alpine(id) { return state.resorts.find(function (r) { return r.id === id; }) || null; }
  function hourLabel(h) { h = ((h % 24) + 24) % 24; return (h % 12 || 12) + (h < 12 ? " AM" : " PM"); }
  function clockLabel(hrs) { var m = Math.round(hrs * 60), h = Math.floor(m / 60) % 24, mm = m % 60; return (h % 12 || 12) + ":" + String(mm).padStart(2, "0") + (h < 12 ? " AM" : " PM"); }
  function fmtIn(v) { return v >= 9.95 ? String(Math.round(v)) : (Math.round(v * 10) / 10).toFixed(1); }

  /* ---------------- 1. Alerts banner ---------------- */

  function snow3(id) {
    var rec = state.wx[id];
    if (!rec || !rec.days || !rec.days.length) return null;
    var tot = 0, any = false;
    rec.days.slice(0, 3).forEach(function (d) {
      if (d.snowInches == null) return;
      any = true;
      if ((d.precipChance || 0) >= 25) tot += d.snowInches;
    });
    return any ? tot : null;
  }

  function trackOpenings() {
    var cur = allSpots().filter(function (r) { return r.open === true; }).map(function (r) { return r.id; });
    var rd = state.data.reportDate;
    var saved = lsGet(SEEN_KEY, null);
    if (saved && saved.reportDate === rd) X.prevOpen = Array.isArray(saved.prevOpen) ? saved.prevOpen : null;
    else if (saved && Array.isArray(saved.open)) { X.prevOpen = saved.open; lsSet(SEEN_KEY, { reportDate: rd, open: cur, prevOpen: saved.open }); }
    else { X.prevOpen = null; lsSet(SEEN_KEY, { reportDate: rd, open: cur, prevOpen: null }); }
  }

  function alertItems() {
    var favs = allSpots().filter(function (r) { return state.fav.has(r.id); });
    var starred = favs.length > 0;
    var pool = starred ? favs : state.resorts.filter(function (r) { return r.driveMinutes != null && r.driveMinutes <= 180; });
    var items = [];
    if (X.prevOpen) {
      pool.forEach(function (r) {
        if (r.open === true && X.prevOpen.indexOf(r.id) < 0) items.push({ key: "open:" + r.id + ":" + state.data.reportDate, id: r.id, text: r.name + " just opened" + (r.type === "nordic" ? " (Nordic)" : r.trailsOpen != null ? " \u00b7 " + r.trailsOpen + " trails" : "") });
      });
    }
    pool.forEach(function (r) {
      if (!starred && !r.open) return;
      var s = snow3(r.id);
      if (s != null && s >= 4) items.push({ key: "snow:" + r.id + ":" + today(), id: r.id, text: r.name + ": about " + fmtIn(s) + "\u2033 of snow in the next 3 days" });
    });
    return { items: items, starred: starred };
  }

  function renderAlerts() {
    var host = byId("alert-banner");
    if (!host || !state.data) return;
    var dismissed = lsGet(DISMISS_KEY, []);
    var res = alertItems();
    var show = res.items.filter(function (it) { return dismissed.indexOf(it.key) < 0; });
    X.shownAlerts = show;
    if (!show.length) { host.hidden = true; host.innerHTML = ""; return; }
    var more = show.length > 3 ? show.length - 3 : 0;
    host.innerHTML = '<div class="xalert-body"><p class="xalert-title">' + (res.starred ? "Your starred spots" : "Near you (under 3 hours)") + "</p><ul>" +
      show.slice(0, 3).map(function (it) { return '<li><a href="#resort-' + esc(it.id) + '" data-goto-resort="' + esc(it.id) + '">' + esc(it.text) + "</a></li>"; }).join("") +
      (more ? "<li>and " + more + " more</li>" : "") + '</ul></div><button type="button" class="xalert-x" data-alert-dismiss aria-label="Dismiss these alerts">\u2715</button>';
    host.hidden = false;
  }

  function dismissAlerts() {
    var dismissed = lsGet(DISMISS_KEY, []);
    (X.shownAlerts || []).forEach(function (it) { if (dismissed.indexOf(it.key) < 0) dismissed.push(it.key); });
    lsSet(DISMISS_KEY, dismissed.slice(-200));
    renderAlerts();
  }

  /* ---------------- 2. Compare ---------------- */

  var CMP_ICO = '<svg viewBox="0 0 20 20" aria-hidden="true" class="cmp-ico"><path d="M3 4h5v12H3zM12 4h5v12h-5z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>';

  window.cmpButtonHtml = function (resort) {
    var on = X.cmp.indexOf(resort.id) >= 0;
    return '<button type="button" class="cmp-btn' + (on ? " is-on" : "") + '" data-cmp="' + esc(resort.id) + '" aria-pressed="' + (on ? "true" : "false") + '" aria-label="Compare ' + esc(resort.name) + '">' + CMP_ICO + "<span>" + (on ? "Comparing" : "Compare") + "</span></button>";
  };

  function syncCmp() {
    lsSet(CMP_KEY, X.cmp);
    document.querySelectorAll("[data-cmp]").forEach(function (b) {
      var on = X.cmp.indexOf(b.dataset.cmp) >= 0;
      b.classList.toggle("is-on", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
      var s = b.querySelector("span");
      if (s) s.textContent = on ? "Comparing" : "Compare";
    });
    var tray = byId("cmp-tray");
    if (!tray) return;
    var n = X.cmp.length;
    tray.hidden = n === 0;
    document.body.classList.toggle("has-tray", n > 0);
    if (n) {
      byId("cmp-tray-text").textContent = n === 1 ? "1 picked \u00b7 pick 1 or 2 more" : n + " picked to compare";
      byId("cmp-open").disabled = n < 2;
    }
  }

  function toggleCmp(id) {
    var i = X.cmp.indexOf(id);
    if (i >= 0) X.cmp.splice(i, 1);
    else {
      if (X.cmp.length >= CMP_MAX) { showToast("Compare holds 3. Remove one first."); return; }
      X.cmp.push(id);
    }
    syncCmp();
    if (!byId("cmp-view").hidden) { if (X.cmp.length) renderCmpView(); else closeCmp(); }
  }

  function row(label, value) { return "<div><dt>" + esc(label) + "</dt><dd>" + esc(value == null || value === "" ? "\u2014" : value) + "</dd></div>"; }

  function cmpWxHtml(id) {
    var days = daysFor(id);
    if (!days.length) {
      var rec = state.wx[id];
      return '<p class="wx-wait">' + (rec && rec.error ? "Forecast unavailable right now." : "Loading forecast\u2026") + "</p>";
    }
    var wk = weekendDates();
    return '<div class="cw-grid">' + days.slice(0, 4).map(function (d) { return cwTile(d, wk); }).join("") + "</div>";
  }

  function renderCmpView() {
    var list = X.cmp.map(alpine).filter(Boolean);
    var cols = byId("cmp-cols");
    byId("cmp-hint").textContent = list.length > 1 ? "Swipe sideways to see all " + list.length + "." : "";
    cols.style.setProperty("--cmp-n", String(list.length));
    cols.innerHTML = list.map(function (r) {
      var report = safeUrl(r.reportUrl);
      return '<section class="cmp-col" aria-label="' + esc(r.name) + '">' +
        '<div class="cmp-col-head"><h3>' + esc(r.name) + ' <span class="rcard-sum-state">(' + esc(r.state) + ")</span></h3>" + badge(r) + "</div>" +
        '<dl class="cmp-dl">' + row("Rank", "#" + r.rank) + row("Trails", trailsText(r)) + row("Lifts", liftsText(r)) + row("Base", r.base) + row("Surface", r.surface) + row("Recent snow", r.recentSnow) +
        row("Drive from " + originShort(), formatMi(r.driveMiles) + " mi \u00b7 " + shortDur(r.driveMinutes)) + "</dl>" +
        '<h4 class="cmp-h4">Next 4 days</h4><div class="cmp-wx" data-cmp-wx="' + esc(r.id) + '">' + cmpWxHtml(r.id) + "</div>" +
        '<h4 class="cmp-h4">Snow trend</h4><div class="xd-body" data-trend-host="' + esc(r.id) + '"></div>' +
        '<h4 class="cmp-h4">Drive conditions</h4><div class="xd-body" data-drive-host="' + esc(r.id) + '"></div>' +
        '<div class="row-links cmp-links">' + (report ? '<a href="' + esc(report) + '" target="_blank" rel="noopener noreferrer">Snow report</a>' : "") +
        '<a href="' + esc(directionsUrl(r)) + '" target="_blank" rel="noopener noreferrer">Directions</a>' +
        '<button type="button" class="text-btn" data-cmp="' + esc(r.id) + '" aria-pressed="true">Remove</button></div></section>';
    }).join("");
    list.forEach(function (r) { ensureResortWeather(r.id); fillTrend(r.id); fillDrive(r.id); });
  }

  function refreshCmpWx() {
    if (byId("cmp-view").hidden) return;
    document.querySelectorAll("[data-cmp-wx]").forEach(function (h) { h.innerHTML = cmpWxHtml(h.dataset.cmpWx); });
  }

  var lastFocus = null;
  function openCmp() {
    if (X.cmp.length < 2) return;
    lastFocus = document.activeElement;
    renderCmpView();
    byId("cmp-view").hidden = false;
    document.documentElement.classList.add("cmp-lock");
    byId("cmp-close").focus();
  }
  function closeCmp() {
    byId("cmp-view").hidden = true;
    document.documentElement.classList.remove("cmp-lock");
    if (lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true });
  }

  /* ---------------- 6. Snow trend ---------------- */

  function trendCache() { return lsGet(TREND_KEY, {}); }

  async function loadTrend(r) {
    var p = new URLSearchParams({ latitude: String(r.lat), longitude: String(r.lon), daily: "snowfall_sum", hourly: "snow_depth", past_days: "30", forecast_days: "1", timezone: "America/New_York", precipitation_unit: "inch" });
    var data = await fetchJson("https://api.open-meteo.com/v1/forecast?" + p.toString(), { Accept: "application/json" });
    var unit = String((data.hourly_units && data.hourly_units.snow_depth) || "m");
    var mult = unit === "ft" ? 12 : unit === "m" ? 39.37 : unit === "cm" ? 1 / 2.54 : 1;
    var depthByDate = {};
    (data.hourly.time || []).forEach(function (t, i) {
      var v = data.hourly.snow_depth[i];
      if (v == null) return;
      var d = t.slice(0, 10);
      depthByDate[d] = Math.max(depthByDate[d] || 0, v * mult);
    });
    var days = (data.daily.time || []).map(function (d, i) { return { date: d, snow: data.daily.snowfall_sum[i] || 0, depth: depthByDate[d] == null ? null : depthByDate[d] }; });
    return { at: Date.now(), day: today(), days: days };
  }

  function trendWord(days) {
    var n = days.length;
    if (n < 8) return { word: "holding", delta: 0, week: 0 };
    var now = days[n - 1].depth || 0, then = days[n - 8].depth || 0;
    var delta = now - then;
    var week = days.slice(n - 7).reduce(function (s, d) { return s + (d.snow || 0); }, 0);
    var word = delta >= 1 || (week >= 3 && delta > -1) ? "building" : delta <= -1 ? "melting" : "holding";
    return { word: word, delta: delta, week: week };
  }

  function trendHtml(id) {
    var t = X.trend[id];
    if (!t) return '<p class="wx-wait">' + (X.trendBusy[id] === "err" ? "Snow trend unavailable right now." : "Loading 30-day snow trend\u2026") + "</p>";
    var days = t.days, n = days.length;
    var W = 300, H = 64, bw = W / Math.max(n, 1);
    var maxS = Math.max(2, Math.max.apply(null, days.map(function (d) { return d.snow; })));
    var maxD = Math.max(6, Math.max.apply(null, days.map(function (d) { return d.depth || 0; })));
    var bars = days.map(function (d, i) { var h = (d.snow / maxS) * (H - 6); return h > 0.4 ? '<rect x="' + (i * bw + 1).toFixed(1) + '" y="' + (H - h).toFixed(1) + '" width="' + Math.max(bw - 2, 1).toFixed(1) + '" height="' + h.toFixed(1) + '" class="tr-bar"/>' : ""; }).join("");
    var pts = days.map(function (d, i) { return (i * bw + bw / 2).toFixed(1) + "," + (H - 2 - ((d.depth || 0) / maxD) * (H - 8)).toFixed(1); }).join(" ");
    var w = trendWord(days);
    var total = days.reduce(function (s, d) { return s + d.snow; }, 0);
    var label = "Snow trend " + w.word + ". " + fmtIn(total) + " inches of snowfall in 30 days, " + fmtIn(w.week) + " in the last 7. Model snow depth now " + fmtIn(days[n - 1].depth || 0) + " inches.";
    return '<div class="trend"><p class="trend-line"><span class="trend-word is-' + w.word + '">' + w.word.charAt(0).toUpperCase() + w.word.slice(1) + "</span> " +
      esc(fmtIn(w.week) + "\u2033 new in 7 days \u00b7 " + fmtIn(total) + "\u2033 in 30 \u00b7 depth " + fmtIn(days[n - 1].depth || 0) + "\u2033 (" + (w.delta >= 0 ? "+" : "") + fmtIn(w.delta) + "\u2033 this week)") + "</p>" +
      '<svg class="trend-svg" viewBox="0 0 ' + W + " " + H + '" preserveAspectRatio="none" role="img" aria-label="' + esc(label) + '">' + bars + '<polyline points="' + pts + '" class="tr-line"/></svg>' +
      '<p class="trend-axis"><span>30 days ago</span><span><i class="tr-key-bar"></i>daily snowfall <i class="tr-key-line"></i>snow depth</span><span>today</span></p>' +
      '<p class="trend-note">Model estimates (Open-Meteo) for natural snow at the mountain\u2019s grid point, not the groomed or man-made base.</p></div>';
  }

  function paintTrend(id) { document.querySelectorAll('[data-trend-host="' + id + '"]').forEach(function (h) { h.innerHTML = trendHtml(id); }); }

  function fillTrend(id) {
    if (!X.trend[id]) {
      var c = trendCache()[id];
      if (c && c.day === today() && Date.now() - c.at < 6 * 3600 * 1000) X.trend[id] = c;
    }
    paintTrend(id);
    if (X.trend[id] || X.trendBusy[id] === true) return;
    var r = alpine(id) || anyResort(id);
    if (!r) return;
    X.trendBusy[id] = true;
    loadTrend(r).then(function (t) {
      X.trend[id] = t; X.trendBusy[id] = false;
      var c = trendCache(); c[id] = t;
      Object.keys(c).forEach(function (k) { if (c[k].day !== today()) delete c[k]; });
      lsSet(TREND_KEY, c);
    }).catch(function () { X.trendBusy[id] = "err"; }).then(function () { paintTrend(id); });
  }

  /* ---------------- 3. Drive conditions ---------------- */

  function driveOrigin() {
    var o = state.origin && state.origin.custom ? state.origin : state.data.home;
    return { lat: Number(o.lat), lon: Number(o.lon) };
  }
  function originKey() { var o = driveOrigin(); return o.lat.toFixed(3) + "," + o.lon.toFixed(3); }
  function departDate() { return addDaysIso(today(), X.day); }
  function driveKey(id) { return id + "|" + originKey() + "|" + departDate() + "|" + X.hour; }

  function hav(a, b) {
    var R = 3958.8, toR = Math.PI / 180;
    var dLat = (b[1] - a[1]) * toR, dLon = (b[0] - a[0]) * toR;
    var s = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(a[1] * toR) * Math.cos(b[1] * toR) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * R * Math.asin(Math.sqrt(s));
  }

  async function getRoute(r) {
    var o = driveOrigin();
    var key = originKey() + ">" + r.id;
    if (X.routes[key]) return X.routes[key];
    var url = "https://router.project-osrm.org/route/v1/driving/" + o.lon + "," + o.lat + ";" + r.lon + "," + r.lat + "?overview=simplified&geometries=geojson&steps=true";
    var data = await fetchJson(url, { Accept: "application/json" });
    if (!data || data.code !== "Ok" || !data.routes || !data.routes.length) throw new Error("route failed");
    var rt = data.routes[0];
    var coords = rt.geometry.coordinates;
    var cum = [0];
    for (var i = 1; i < coords.length; i++) cum.push(cum[i - 1] + hav(coords[i - 1], coords[i]));
    var total = cum[cum.length - 1] || 1;
    var steps = (rt.legs[0].steps || []).map(function (s) { return { mi: s.distance / 1609.344, min: s.duration / 60, road: (s.ref || s.name || "").split(";")[0].trim() }; });
    var N = 6, samples = [];
    for (var k = 0; k < N; k++) {
      var f = k / (N - 1), target = f * total, j = 1;
      while (j < cum.length - 1 && cum[j] < target) j++;
      var seg = cum[j] - cum[j - 1] || 1, t = Math.min(1, Math.max(0, (target - cum[j - 1]) / seg));
      var lon = coords[j - 1][0] + (coords[j][0] - coords[j - 1][0]) * t;
      var lat = coords[j - 1][1] + (coords[j][1] - coords[j - 1][1]) * t;
      var along = f * (rt.distance / 1609.344), acc = 0, accMin = 0, road = "";
      for (var s = 0; s < steps.length; s++) {
        if (acc + steps[s].mi >= along || s === steps.length - 1) {
          var frac = steps[s].mi ? Math.min(1, (along - acc) / steps[s].mi) : 0;
          accMin += steps[s].min * frac; road = steps[s].road; break;
        }
        acc += steps[s].mi; accMin += steps[s].min;
        if (steps[s].road) road = steps[s].road;
      }
      samples.push({ lat: lat, lon: lon, min: k === N - 1 ? rt.duration / 60 : accMin, road: road });
    }
    var out = { minutes: rt.duration / 60, miles: rt.distance / 1609.344, samples: samples };
    X.routes[key] = out;
    return out;
  }

  async function nwsPoint(p) {
    var k = p.lat.toFixed(2) + "," + p.lon.toFixed(2);
    if (X.places[k] !== undefined) return X.places[k];
    try {
      var d = await fetchJson("https://api.weather.gov/points/" + p.lat.toFixed(4) + "," + p.lon.toFixed(4), { Accept: "application/geo+json" });
      var rl = d.properties && d.properties.relativeLocation && d.properties.relativeLocation.properties;
      X.places[k] = rl ? rl.city + ", " + rl.state : null;
    } catch (e) { X.places[k] = null; }
    return X.places[k];
  }

  async function nwsAlerts(p) {
    var k = p.lat.toFixed(2) + "," + p.lon.toFixed(2);
    var hit = X.alertsNws[k];
    if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.list;
    var d = await fetchJson("https://api.weather.gov/alerts/active?point=" + p.lat.toFixed(4) + "," + p.lon.toFixed(4), { Accept: "application/geo+json" });
    var list = (d.features || []).map(function (f) { return { id: f.id || f.properties.id, event: f.properties.event, area: f.properties.areaDesc || "", ends: f.properties.ends || f.properties.expires }; });
    X.alertsNws[k] = { at: Date.now(), list: list };
    return list;
  }

  async function meteoAlong(samples, date) {
    var key = date + "|" + samples.map(function (p) { return p.lat.toFixed(2) + "," + p.lon.toFixed(2); }).join(";");
    var hit = X.meteo[key];
    if (hit && Date.now() - hit.at < 30 * 60 * 1000) return hit.data;
    var p = new URLSearchParams({
      latitude: samples.map(function (s) { return s.lat.toFixed(4); }).join(","),
      longitude: samples.map(function (s) { return s.lon.toFixed(4); }).join(","),
      hourly: "temperature_2m,precipitation_probability,precipitation,snowfall,weather_code,visibility",
      temperature_unit: "fahrenheit", precipitation_unit: "inch", timezone: "America/New_York",
      start_date: date, end_date: addDaysIso(date, 1),
    });
    var data = await fetchJson("https://api.open-meteo.com/v1/forecast?" + p.toString(), { Accept: "application/json" });
    var arr = Array.isArray(data) ? data : [data];
    X.meteo[key] = { at: Date.now(), data: arr };
    return arr;
  }

  function wxType(code, snow, pop) {
    if (snow >= 0.05) return "Snow";
    if (pop != null && pop < 30) return null;
    if ([56, 57, 66, 67].indexOf(code) >= 0) return "Freezing rain";
    if ([71, 73, 75, 77, 85, 86].indexOf(code) >= 0) return "Snow";
    if ((code >= 51 && code <= 65) || (code >= 80 && code <= 82)) return "Rain";
    if (code === 45 || code === 48) return "Fog";
    return null;
  }

  async function loadDrive(r) {
    var route = await getRoute(r);
    var date = departDate(), hour = X.hour;
    var res = await Promise.all([
      meteoAlong(route.samples, date),
      Promise.all(route.samples.map(function (p) { return nwsAlerts(p).catch(function () { return null; }); })),
      Promise.all(route.samples.map(nwsPoint)),
    ]);
    var points = route.samples.map(function (p, i) {
      var loc = res[0][i], at = hour + p.min / 60, idx = Math.min(47, Math.round(at));
      var h = loc && loc.hourly ? loc.hourly : null;
      var get = function (k) { return h && h[k] && h[k][idx] != null ? h[k][idx] : null; };
      var code = get("weather_code"), snow = get("snowfall") || 0, pop = get("precipitation_probability");
      return { place: res[2][i], road: p.road, hour: Math.round(at), temp: get("temperature_2m"), pop: pop, snow: snow, precip: get("precipitation"), vis: get("visibility"), type: wxType(code, snow, pop) };
    });
    var seen = {}, alerts = [];
    res[1].forEach(function (list) { (list || []).forEach(function (a) { var k = a.event + "|" + a.area; if (!seen[k]) { seen[k] = 1; alerts.push(a); } }); });
    var alertsFailed = res[1].every(function (l) { return l === null; });
    return { at: Date.now(), date: date, hour: hour, minutes: route.minutes, miles: route.miles, points: points, alerts: alerts, alertsFailed: alertsFailed };
  }

  function shortArea(a) {
    var parts = a.split(";").map(function (s) { return s.trim(); }).filter(Boolean);
    return parts.slice(0, 3).join("; ") + (parts.length > 3 ? " +" + (parts.length - 3) + " more" : "");
  }

  function driveSummary(d) {
    var groups = [], cur = null;
    d.points.forEach(function (p) {
      if (p.type && cur && cur.type === p.type) { cur.pts.push(p); return; }
      if (p.type) { cur = { type: p.type, pts: [p] }; groups.push(cur); } else cur = null;
    });
    var temps = d.points.map(function (p) { return p.temp; }).filter(function (t) { return t != null; });
    var lines = [];
    groups.forEach(function (g) {
      var places = [];
      g.pts.forEach(function (p) { var n = p.place || p.road; if (n && places.indexOf(n) < 0) places.push(n); });
      var h1 = g.pts[0].hour, h2 = g.pts[g.pts.length - 1].hour;
      var amt = g.pts.reduce(function (s, p) { return s + (g.type === "Snow" ? p.snow : (p.precip || 0)); }, 0);
      var word = g.type === "Snow" ? (amt >= 0.5 ? "Snow" : "Snow showers") : g.type;
      lines.push(word + (places.length ? " near " + places.slice(0, 2).join(" and ") : "") + " " + (h1 === h2 ? "around " + hourLabel(h1) : hourLabel(h1) + "\u2013" + hourLabel(h2)) + (g.type === "Snow" && amt >= 0.05 ? " (about " + fmtIn(amt) + "\u2033 per hour at worst)" : ""));
    });
    if (!lines.length) lines.push("Looks dry along the way");
    var t = temps.length ? " Temps " + Math.round(Math.min.apply(null, temps)) + "\u2013" + Math.round(Math.max.apply(null, temps)) + "\u00b0F." : "";
    return lines.join(". ") + "." + t;
  }

  function driveControls(id) {
    var days = [0, 1, 2, 3].map(function (n) {
      var iso = addDaysIso(today(), n), l = dayLabels(iso);
      return '<option value="' + n + '"' + (n === X.day ? " selected" : "") + ">" + (n === 0 ? "Today" : n === 1 ? "Tomorrow" : l.wd + " " + l.md) + "</option>";
    }).join("");
    var hours = [4, 5, 6, 7, 8, 9, 10, 11, 12].map(function (h) { return '<option value="' + h + '"' + (h === X.hour ? " selected" : "") + ">" + hourLabel(h) + "</option>"; }).join("");
    return '<div class="drv-ctl"><label class="field">Leave<select data-drive-day="' + esc(id) + '">' + days + '</select></label><label class="field">at<select data-drive-hour="' + esc(id) + '">' + hours + "</select></label></div>";
  }

  function driveHtml(id) {
    if (!X.driveWanted[id]) return '<button type="button" class="drv-go" data-drive-go="' + esc(id) + '">Check drive conditions</button>';
    var k = driveKey(id), d = X.drive[k], busy = X.driveBusy[k];
    var body;
    if (!d) body = '<p class="wx-wait">' + (busy === "err" ? "Drive conditions unavailable right now. Try again in a bit." : "Checking the route from " + esc(originShort()) + "\u2026") + "</p>";
    else {
      var arrive = d.hour + d.minutes / 60;
      body = '<p class="drv-sum">' + esc(driveSummary(d)) + "</p>" +
        '<p class="drv-meta">From ' + esc(originShort()) + " \u00b7 leave " + esc(hourLabel(d.hour)) + ", arrive about " + esc(clockLabel(arrive)) + " (free-flow, no traffic)</p>" +
        (d.alerts.length ? '<ul class="drv-alerts">' + d.alerts.map(function (a) { return "<li><strong>" + esc(a.event) + "</strong> \u00b7 " + esc(shortArea(a.area)) + "</li>"; }).join("") + "</ul>"
          : '<p class="drv-meta">' + (d.alertsFailed ? "Weather Service alerts didn\u2019t load." : "No active Weather Service alerts along the route.") + "</p>") +
        '<ol class="drv-pts">' + d.points.map(function (p) {
          return "<li><span>" + esc(hourLabel(p.hour)) + "</span><span>" + esc(p.place || p.road || "Route") + "</span><span>" + (p.temp == null ? "\u2014" : Math.round(p.temp) + "\u00b0") + "</span><span>" + esc(p.type ? p.type : p.pop == null ? "" : p.pop + "%") + "</span></li>";
        }).join("") + "</ol>" + '<p class="trend-note">Alerts are active right now (api.weather.gov). Route weather is the Open-Meteo hourly forecast at 6 points along the OSRM route.</p>';
    }
    return driveControls(id) + body;
  }

  function paintDrive(id) { document.querySelectorAll('[data-drive-host="' + id + '"]').forEach(function (h) { h.innerHTML = driveHtml(id); }); }

  function fillDrive(id) {
    paintDrive(id);
    if (!X.driveWanted[id]) return;
    var k = driveKey(id);
    if (X.drive[k] || X.driveBusy[k] === true) return;
    var r = alpine(id) || anyResort(id);
    if (!r) return;
    X.driveBusy[k] = true;
    loadDrive(r).then(function (d) { X.drive[k] = d; X.driveBusy[k] = false; })
      .catch(function () { X.driveBusy[k] = "err"; })
      .then(function () { paintDrive(id); });
  }

  /* ---------------- Expanded-card extras ---------------- */

  window.xtraHostHtml = function (resort) {
    return '<div class="xtra" data-xtra="' + esc(resort.id) + '"></div>';
  };

  function fillXtra(id) {
    var host = document.querySelector('.xtra[data-xtra="' + id + '"]');
    if (!host || host.dataset.filled) return;
    host.dataset.filled = "1";
    var t = X.open[id + "|trend"], d = X.open[id + "|drive"];
    host.innerHTML = '<details class="xd" data-xd="trend" data-id="' + esc(id) + '"' + (t ? " open" : "") + '><summary>Snow trend <span class="xd-hint">30 days</span></summary><div class="xd-body" data-trend-host="' + esc(id) + '"></div></details>' +
      '<details class="xd" data-xd="drive" data-id="' + esc(id) + '"' + (d ? " open" : "") + '><summary>Drive conditions <span class="xd-hint">along the route</span></summary><div class="xd-body" data-drive-host="' + esc(id) + '"></div></details>';
    if (t) fillTrend(id);
    if (d) fillDrive(id);
  }

  function fillExpandedXtra() {
    document.querySelectorAll(".rcard.is-expanded .xtra").forEach(function (h) { fillXtra(h.dataset.xtra); });
  }

  /* ---------------- 5. Shortlist link ---------------- */

  function shortlistUrl() {
    var p = new URLSearchParams();
    p.set("sl", "1");
    var favs = Array.from(state.fav).filter(function (id) { return allSpots().some(function (r) { return r.id === id; }); });
    if (favs.length) p.set("f", favs.join(","));
    if (state.state !== "ALL") p.set("st", state.state);
    if (state.openOnly) p.set("open", "1");
    if (state.maxMin != null) p.set("max", String(state.maxMin));
    if (state.origin && state.origin.custom) {
      p.set("from", state.origin.query || state.origin.label);
      p.set("lat", Number(state.origin.lat).toFixed(4));
      p.set("lon", Number(state.origin.lon).toFixed(4));
      p.set("label", state.origin.label || "");
    }
    return { url: location.origin + location.pathname + "?" + p.toString(), n: favs.length };
  }

  async function shareShortlist() {
    var s = shortlistUrl();
    if (!s.n && state.state === "ALL" && !state.openOnly && state.maxMin == null) { showToast("Star a few mountains first, then share."); return; }
    var text = s.n ? s.n + " starred ski spot" + (s.n === 1 ? "" : "s") + " on the Indy Pass NE report" : "My Indy Pass NE ski filters";
    if (navigator.share) {
      try { await navigator.share({ title: "Indy Pass NE shortlist", text: text, url: s.url }); return; }
      catch (err) { if (err && err.name === "AbortError") return; }
    }
    var ok = await copyText(s.url);
    showToast(ok ? "Shortlist link copied" : "Copy this link: " + s.url);
  }

  function readShortlist() {
    var q = new URLSearchParams(location.search);
    if (!q.has("sl")) return null;
    var lat = Number(q.get("lat")), lon = Number(q.get("lon"));
    return {
      favs: (q.get("f") || "").split(",").filter(Boolean).slice(0, 60),
      st: ["NH", "VT", "ME"].indexOf(q.get("st")) >= 0 ? q.get("st") : "ALL",
      open: q.get("open") === "1",
      max: [60, 120, 180, 240].indexOf(Number(q.get("max"))) >= 0 ? Number(q.get("max")) : null,
      from: q.get("from") && Number.isFinite(lat) && Number.isFinite(lon) ? { query: q.get("from"), lat: lat, lon: lon, label: q.get("label") || q.get("from") } : null,
    };
  }

  function setFilters(st, open, max, favOnly) {
    state.state = st; state.openOnly = open; state.maxMin = max; state.favOnly = favOnly;
    document.querySelectorAll('input[name="state"]').forEach(function (i) { i.checked = i.value === st; });
    byId("open-only").checked = open;
    byId("max-drive").value = max == null ? "" : String(max);
    byId("fav-only").checked = favOnly;
  }

  function applyShortlist(sl) {
    X.shortlist = sl;
    X.localFavs = new Set(state.fav);
    var valid = sl.favs.filter(function (id) { return allSpots().some(function (r) { return r.id === id; }); });
    sl.valid = valid;
    state.fav.clear();
    valid.forEach(function (id) { state.fav.add(id); });
    setFilters(sl.st, sl.open, sl.max, valid.some(function (id) { return !!alpine(id); }));
    renderLists();
    renderNordic();
    if (sl.from) {
      var before = null;
      try { before = localStorage.getItem(ORIGIN_KEY); } catch (e) { /* ignore */ }
      byId("origin-input").value = sl.from.query;
      changeOrigin(sl.from.query, { place: { lat: sl.from.lat, lon: sl.from.lon, label: sl.from.label, short: sl.from.label } }).then(function () {
        try { if (before == null) localStorage.removeItem(ORIGIN_KEY); else localStorage.setItem(ORIGIN_KEY, before); } catch (e) { /* ignore */ }
      });
    }
    try { history.replaceState(null, "", location.pathname + location.hash); } catch (e) { /* ignore */ }
    var bits = [];
    bits.push(valid.length ? valid.length + " starred" : "no stars");
    if (sl.st !== "ALL") bits.push(sl.st + " only");
    if (sl.open) bits.push("open only");
    if (sl.max) bits.push("under " + sl.max / 60 + " hour" + (sl.max === 60 ? "" : "s"));
    if (sl.from) bits.push("drive times from " + sl.from.label);
    var b = byId("sl-banner");
    b.innerHTML = '<p><strong>Shared shortlist:</strong> ' + esc(bits.join(" \u00b7 ")) + "</p>" +
      '<div class="sl-actions">' + (valid.length ? '<button type="button" class="sl-save" data-sl="save">Save these stars here</button>' : "") +
      '<button type="button" class="sl-mine" data-sl="mine">Back to my view</button></div>';
    b.hidden = false;
    renderAlerts();
  }

  function endShortlist(save) {
    if (!X.shortlist) return;
    var shared = Array.from(state.fav);
    state.fav.clear();
    X.localFavs.forEach(function (id) { state.fav.add(id); });
    if (save) shared.forEach(function (id) { state.fav.add(id); });
    var sl = X.shortlist;
    X.shortlist = null;
    saveFavs();
    byId("sl-banner").hidden = true;
    if (save) {
      showToast("Saved " + shared.length + " star" + (shared.length === 1 ? "" : "s") + " on this device");
      renderLists(); renderNordic();
    } else {
      setFilters("ALL", false, null, false);
      if (sl.from) {
        var saved = loadSavedOrigin();
        if (saved) { byId("origin-input").value = saved.query; changeOrigin(saved.query, { restore: true, place: { lat: saved.lat, lon: saved.lon, label: saved.label || saved.query, short: saved.short || saved.label || saved.query } }); }
        else { byId("origin-input").value = ""; useHomeOrigin(""); }
      } else { renderLists(); renderNordic(); }
    }
    syncFavUi();
    renderAlerts();
  }

  /* ---------------- 4. Offline ---------------- */

  function renderOffline() {
    var n = byId("offline-note");
    if (!n || !state.data) return;
    var off = navigator.onLine === false || state.fromCache;
    n.hidden = !off;
    if (off) n.textContent = "Offline \u2014 showing the last saved report from " + formatReportDate(state.data.reportDate) + (state.data.asOf ? ", " + state.data.asOf : "") + ". Forecasts may be old.";
  }

  function registerSw() {
    if (!("serviceWorker" in navigator) || location.protocol === "file:") return;
    window.addEventListener("load", function () {
      navigator.serviceWorker.register("sw.js", { scope: "./", updateViaCache: "none" }).then(function (reg) {
        reg.update().catch(function () {});
      }).catch(function () { /* offline support is optional */ });
    });
  }

  /* ---------------- Wiring ---------------- */

  function wrap(name, after) {
    var orig = window[name];
    if (typeof orig !== "function") return;
    window[name] = function () {
      var out = orig.apply(this, arguments);
      try { after.apply(this, arguments); } catch (e) { if (window.console) console.warn("extras", name, e); }
      return out;
    };
  }

  function start() {
    if (X.started || !state.data) return;
    X.started = true;
    X.cmp = lsGet(CMP_KEY, []).filter(function (id) { return !!alpine(id); }).slice(0, CMP_MAX);
    trackOpenings();
    syncCmp();
    renderLists();
    renderAlerts();
    renderOffline();
    state.nordic.forEach(function (r) { if (state.fav.has(r.id)) ensureResortWeather(r.id); });
    var sl = readShortlist();
    if (sl) setTimeout(function () { applyShortlist(sl); }, 0);
  }

  wrap("renderAll", function () { if (!X.started) start(); else renderAlerts(); });
  wrap("renderLists", function () { syncCmp(); fillExpandedXtra(); });
  wrap("onCardExpanded", function (id) { fillXtra(id); });
  wrap("renderWeather", function () { renderAlerts(); refreshCmpWx(); });
  wrap("onWxUpdate", function () { refreshCmpWx(); });
  wrap("toggleFav", function () { renderAlerts(); });
  var origSave = window.saveFavs;
  window.saveFavs = function () { if (X.shortlist) return; return origSave.apply(this, arguments); };

  document.addEventListener("click", function (e) {
    var c = e.target.closest("[data-cmp]");
    if (c) { e.preventDefault(); toggleCmp(c.dataset.cmp); return; }
    if (e.target.closest("#cmp-open")) { openCmp(); return; }
    if (e.target.closest("#cmp-clear")) { X.cmp = []; syncCmp(); return; }
    if (e.target.closest("#cmp-close") || e.target.id === "cmp-view") { closeCmp(); return; }
    if (e.target.closest("[data-alert-dismiss]")) { dismissAlerts(); return; }
    var g = e.target.closest("[data-drive-go]");
    if (g) { X.driveWanted[g.dataset.driveGo] = true; fillDrive(g.dataset.driveGo); return; }
    if (e.target.closest("#share-shortlist")) { shareShortlist(); return; }
    var s = e.target.closest("[data-sl]");
    if (s) { endShortlist(s.dataset.sl === "save"); return; }
    var go = e.target.closest("#cmp-view [data-goto-resort]");
    if (go) closeCmp();
  });
  document.addEventListener("change", function (e) {
    var t = e.target;
    if (t.dataset && (t.dataset.driveDay || t.dataset.driveHour)) {
      if (t.dataset.driveDay) X.day = Number(t.value); else X.hour = Number(t.value);
      Object.keys(X.driveWanted).forEach(function (id) { if (X.driveWanted[id]) fillDrive(id); });
    }
  });
  document.addEventListener("toggle", function (e) {
    var d = e.target;
    if (!d.classList || !d.classList.contains("xd")) return;
    var id = d.dataset.id, kind = d.dataset.xd;
    X.open[id + "|" + kind] = d.open;
    if (!d.open) return;
    if (kind === "trend") fillTrend(id);
    else { X.driveWanted[id] = true; fillDrive(id); }
  }, true);
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && !byId("cmp-view").hidden) closeCmp();
  });
  window.addEventListener("online", renderOffline);
  window.addEventListener("offline", renderOffline);

  registerSw();
  if (state.data && state.resorts.length) start();
})();
