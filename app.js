"use strict";

const CACHE_KEY = "indy-ne-wx-v1";
const THEME_KEY = "indy-ne-theme";
const CACHE_MS = 45 * 60 * 1000;
const HIGH_FIRST = new Set(["trails", "lifts", "base", "snow"]);
const STATE_NAME = { NH: "New Hampshire", VT: "Vermont", ME: "Maine" };
const MONTHS = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };

const state = {
  data: null,
  resorts: [],
  selected: null,
  state: "ALL",
  openOnly: false,
  maxMin: null,
  sortKey: "rank",
  dir: "asc",
  wx: {},
  wxSavedAt: 0,
  wxLoading: false,
  wxDone: 0,
  wxTotal: 0,
  origin: null,
  terrainAll: false,
  expanded: new Set(),
};

const $ = (id) => document.getElementById(id);

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[ch]));
}

function safeUrl(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") return parsed.href;
  } catch (err) {
    return "";
  }
  return "";
}

function trailMapLink(resort, extraClass) {
  const url = safeUrl(resort.trailMapUrl);
  if (!url) return "";
  const cls = extraClass ? ` class="${extraClass}"` : "";
  return `<a${cls} href="${esc(url)}" target="_blank" rel="noopener noreferrer" aria-label="Trail map for ${esc(resort.name)} (opens in a new tab)">Trail Map</a>`;
}

function originShort() {
  return state.origin ? state.origin.short : "Madbury";
}

function calendarDate(iso) {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

function formatReportDate(iso) {
  return new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  }).format(calendarDate(iso));
}

function weekdayLong(iso) {
  return new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "UTC" }).format(calendarDate(iso));
}

function dayLabels(iso) {
  const dt = calendarDate(iso);
  const wd = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" }).format(dt);
  const month = Number(iso.slice(5, 7));
  const day = Number(iso.slice(8, 10));
  return { wd, md: `${month}/${day}` };
}

function nyDate(date) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function shortDur(mins) {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (!h) return `${m}m`;
  return `${h}h ${m}m`;
}

function proseDuration(mins) {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  const hours = h === 1 ? "1 hour" : h ? `${h} hours` : "";
  const minutes = m === 1 ? "1 minute" : m ? `${m} minutes` : "";
  return [hours, minutes].filter(Boolean).join(" and ");
}

function article(phrase) {
  const text = String(phrase).trim();
  const an = /^(8|11|18|80|81|82|83|84|85|86|87|88|89)\b/i.test(text) || /^[aeiou]/i.test(text);
  return `${an ? "an" : "a"} ${text}`;
}

function proseMiles(miles) {
  const rounded = Math.round(miles * 10) / 10;
  const text = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
  return `${text} ${rounded === 1 ? "mile" : "miles"}`;
}

function formatMi(miles) {
  return (Math.round(miles * 10) / 10).toFixed(1);
}

function placeName(resort) {
  const stateName = STATE_NAME[resort.state] || resort.state;
  const townInName = resort.town && resort.name.toLowerCase().includes(resort.town.toLowerCase());
  const stateInName = resort.name.toLowerCase().includes(stateName.toLowerCase());
  if (!townInName && resort.town) {
    return stateInName ? `${resort.name} in ${resort.town}` : `${resort.name} in ${resort.town}, ${stateName}`;
  }
  return stateInName ? resort.name : `${resort.name}, ${stateName}`;
}

function joinNames(names) {
  if (names.length <= 1) return names[0] || "";
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(", ")}, and ${names[names.length - 1]}`;
}

function openingKey(note, reportDate) {
  const match = String(note || "").match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{1,2})\b/);
  if (!match) return Number.POSITIVE_INFINITY;
  const month = MONTHS[match[1]];
  const day = Number(match[2]);
  let year = Number(reportDate.slice(0, 4));
  const reportMonth = Number(reportDate.slice(5, 7));
  if (month < reportMonth) year += 1;
  return year * 10000 + month * 100 + day;
}

function rankResorts(data) {
  const all = data.resorts.map((resort) => ({ ...resort }));
  const open = all.filter((resort) => resort.open);
  const weights = Object.assign({
    trailsOpen: 0.35,
    percentOpen: 0.15,
    baseDepth: 0.15,
    recentSnow: 0.10,
    shorterDrive: 0.25,
  }, data.scoring && data.scoring.weights);

  if (open.length) {
    const maxTrails = Math.max(...open.map((r) => r.trailsOpen || 0));
    const maxPct = Math.max(...open.map((r) => r.percentOpen || 0));
    const maxBase = Math.max(...open.map((r) => r.baseInches || 0));
    const maxSnow = Math.max(...open.map((r) => r.recentSnowInches || 0));
    const drives = open.map((r) => r.driveMinutes);
    const minDrive = Math.min(...drives);
    const maxDrive = Math.max(...drives);
    open.forEach((resort) => {
      const trails = maxTrails ? (resort.trailsOpen || 0) / maxTrails : 0;
      const pct = maxPct ? (resort.percentOpen || 0) / maxPct : 0;
      const base = maxBase ? (resort.baseInches || 0) / maxBase : 0;
      const snow = maxSnow ? (resort.recentSnowInches || 0) / maxSnow : 0;
      const drive = maxDrive === minDrive ? 1 : (maxDrive - resort.driveMinutes) / (maxDrive - minDrive);
      resort.score = weights.trailsOpen * trails
        + weights.percentOpen * pct
        + weights.baseDepth * base
        + weights.recentSnow * snow
        + weights.shorterDrive * drive;
    });
    open.sort((a, b) => b.score - a.score || a.driveMinutes - b.driveMinutes || a.name.localeCompare(b.name));
  }

  const closed = all.filter((resort) => !resort.open);
  closed.sort((a, b) => openingKey(a.note, data.reportDate) - openingKey(b.note, data.reportDate) || a.name.localeCompare(b.name));
  open.forEach((resort, index) => { resort.rank = index + 1; });
  closed.forEach((resort, index) => { resort.rank = open.length + index + 1; resort.score = null; });
  return open.concat(closed);
}

function sortValue(resort, key) {
  switch (key) {
    case "name": return resort.name;
    case "rank": return resort.rank;
    case "status": return resort.open ? 0 : 1;
    case "trails": return resort.trailsOpen;
    case "lifts": return resort.liftsOpen;
    case "base": return resort.baseInches;
    case "surface": return resort.surface && resort.surface !== "—" ? resort.surface : null;
    case "snow": return resort.recentSnowInches;
    case "drive": return resort.driveMinutes;
    default: return resort.rank;
  }
}

function compareResorts(a, b) {
  const va = sortValue(a, state.sortKey);
  const vb = sortValue(b, state.sortKey);
  const emptyA = va == null || va === "";
  const emptyB = vb == null || vb === "";
  if (emptyA && emptyB) return a.rank - b.rank;
  if (emptyA) return 1;
  if (emptyB) return -1;
  let diff = typeof va === "string" ? va.localeCompare(vb) : va - vb;
  if (state.dir === "desc") diff = -diff;
  return diff || a.rank - b.rank;
}

function filteredResorts() {
  return state.resorts.filter((resort) => {
    if (state.state !== "ALL" && resort.state !== state.state) return false;
    if (state.openOnly && !resort.open) return false;
    if (state.favOnly && !state.fav.has(resort.id)) return false;
    if (state.maxMin != null && resort.driveMinutes > state.maxMin) return false;
    return true;
  }).sort(compareResorts);
}

function directionsUrl(resort) {
  const home = state.origin && state.origin.custom ? state.origin : state.data.home;
  const params = new URLSearchParams({
    api: "1",
    origin: `${home.lat},${home.lon}`,
    destination: `${resort.lat},${resort.lon}`,
    travelmode: "driving",
  });
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

function trailsText(resort) {
  if (resort.trailsOpen == null) return "—";
  const pct = resort.percentOpen == null ? "" : ` · ${resort.percentOpen}%`;
  return `${resort.trailsOpen} / ${resort.trailsTotal}${pct}`;
}

function liftsText(resort) {
  if (resort.liftsOpen == null) return "—";
  return `${resort.liftsOpen} / ${resort.liftsTotal}`;
}

function openingLabel(resort) {
  if (!state.data) return "Closed";
  const key = openingKey(resort.note, state.data.reportDate);
  if (!Number.isFinite(key) || key < isoKey(weekendDates().today)) return "Closed";
  const l = dayLabels(keyToIso(key));
  return "Planned opening " + l.wd + " " + l.md;
}

function badge(resort) {
  if (resort.open) return '<span class="badge badge-open">Open</span>';
  const soon = state.soonIds && state.soonIds.has(resort.id)
    ? ' <span class="badge badge-soon">Opening soon</span>' : "";
  return '<span class="badge badge-closed">Closed</span>' + soon;
}

function bestParagraph(resorts) {
  const open = resorts.filter((resort) => resort.open);
  if (!open.length) {
    const next = resorts.find((resort) => !resort.open);
    const label = next ? openingLabel(next) : "Closed";
    const plan = label === "Closed" ? "opening day not set" : label.charAt(0).toLowerCase() + label.slice(1);
    return `None of the ${resorts.length} mountains are spinning lifts in this report. The soonest plan on the list is ${next ? placeName(next) : "unlisted"}: ${plan}.`;
  }
  const best = open[0];
  const closest = open.slice().sort((a, b) => a.driveMinutes - b.driveMinutes)[0];
  const snowiest = open.slice().sort((a, b) => (b.recentSnowInches ?? -1) - (a.recentSnowInches ?? -1))[0];
  const surface = !best.surface || best.surface === "—" || best.surface === "Not reported"
    ? "The surface was not reported."
    : `The surface is ${best.surface.toLowerCase()}.`;
  const sentences = [
    `${placeName(best)} is the best mountain today: ${best.trailsOpen} of ${best.trailsTotal} trails and ${best.liftsOpen} of ${best.liftsTotal} lifts are open (${best.percentOpen}%), with ${article(best.base)} base. ${surface} It is ${proseMiles(best.driveMiles)} and about ${proseDuration(best.driveMinutes)} from ${originShort()}.`,
  ];
  if (closest.id !== best.id) {
    const underTwo = open.filter((resort) => resort.driveMinutes < 120);
    const only = underTwo.length === 1 && underTwo[0].id === closest.id
      ? " That is the only open mountain under two hours."
      : "";
    const trailWord = closest.trailsOpen === 1 ? "trail" : "trails";
    sentences.push(`${placeName(closest)} is the short day: ${proseMiles(closest.driveMiles)}, about ${proseDuration(closest.driveMinutes)}, with ${closest.trailsOpen} ${trailWord} and ${closest.liftsOpen} of ${closest.liftsTotal} lifts.${only}`);
  }
  const third = open.find((resort) => resort.id !== best.id && resort.id !== closest.id);
  if (third) {
    sentences.push(`${placeName(third)} is next in the ranking, with ${third.trailsOpen} trails open and ${article(third.base)} base, about ${proseDuration(third.driveMinutes)} away.`);
  }
  if (snowiest.id !== best.id && (snowiest.recentSnowInches ?? 0) > 0) {
    sentences.push(`${placeName(snowiest)} has the most recent snow, ${snowiest.recentSnow}, if the ${proseDuration(snowiest.driveMinutes)} drive sounds right.`);
  }
  return sentences.join(" ");
}

function pickReason(role, resort, open) {
  if (role === "Best overall") {
    return `Most trails open (${resort.trailsOpen} of ${resort.trailsTotal}) on a ${resort.base} base, ${proseMiles(resort.driveMiles)} from ${originShort()}.`;
  }
  if (role === "Shortest open drive") {
    const underTwo = open.filter((item) => item.driveMinutes < 120);
    const only = underTwo.length === 1 && underTwo[0].id === resort.id ? " It is the only open mountain under two hours." : "";
    return `${proseMiles(resort.driveMiles)} and ${proseDuration(resort.driveMinutes)} from ${originShort()}, with ${resort.trailsOpen} trails open.${only}`;
  }
  if (role === "Most recent snow") {
    return `${resort.recentSnow}, with ${resort.trailsOpen} of ${resort.trailsTotal} trails open. The drive is ${proseDuration(resort.driveMinutes)}.`;
  }
  return `${resort.trailsOpen} trails open, a ${resort.base} base, ${proseDuration(resort.driveMinutes)} away.`;
}

function topPicks(resorts) {
  const open = resorts.filter((resort) => resort.open);
  if (!open.length) return [];
  const closest = open.slice().sort((a, b) => a.driveMinutes - b.driveMinutes || a.rank - b.rank)[0];
  const snowiest = open.slice().sort((a, b) => (b.recentSnowInches ?? -1) - (a.recentSnowInches ?? -1) || a.rank - b.rank)[0];
  const chosen = [];
  const push = (role, resort) => {
    if (resort && !chosen.some((item) => item.resort.id === resort.id)) chosen.push({ role, resort });
  };
  push("Best overall", open[0]);
  push("Shortest open drive", closest);
  if ((snowiest.recentSnowInches ?? 0) > 0) push("Most recent snow", snowiest);
  open.forEach((resort) => {
    if (chosen.length < 3) push("Also highly ranked", resort);
  });
  return chosen;
}

function stateMix(open) {
  const counts = { NH: 0, VT: 0, ME: 0 };
  open.forEach((resort) => { counts[resort.state] = (counts[resort.state] || 0) + 1; });
  return `NH ${counts.NH} · VT ${counts.VT} · ME ${counts.ME}`;
}

function renderMetrics() {
  const open = state.resorts.filter((resort) => resort.open);
  const host = $("metrics");
  if (!open.length) {
    host.innerHTML = '<article class="metric"><strong>0</strong><span>open today</span></article>';
    return;
  }
  const most = open.slice().sort((a, b) => b.trailsOpen - a.trailsOpen)[0];
  const closest = open.slice().sort((a, b) => a.driveMinutes - b.driveMinutes)[0];
  const snow = open.slice().sort((a, b) => (b.recentSnowInches ?? -1) - (a.recentSnowInches ?? -1))[0];
  const go = '<svg class="metric-go" viewBox="0 0 20 20" aria-hidden="true"><path d="M8 5l5 5-5 5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const tiles = [
    { value: open.length + " of " + state.resorts.length, label: "Open today", detail: stateMix(open), action: "open-today", hint: "Show the open mountains in the list." },
    { value: most.trailsOpen + " trails", label: "Most terrain open", detail: most.name + " \u00b7 " + most.percentOpen + "%", id: most.id, hint: "View " + most.name + "." },
    { value: formatMi(closest.driveMiles) + " mi", label: "Closest open", detail: closest.name + " \u00b7 " + shortDur(closest.driveMinutes).replace(" ", "\u00a0"), id: closest.id, hint: "View " + closest.name + "." },
    { value: snow.recentSnowInches == null ? "\u2014" : snow.recentSnowInches + '"', label: "Most recent snow", detail: snow.name, id: snow.id, hint: "View " + snow.name + "." },
  ];
  host.innerHTML = tiles.map((t) => {
    const inner = "<strong>" + esc(t.value) + "</strong><span>" + esc(t.label) + "</span><span>" + esc(t.detail) + "</span>" + go;
    const aria = esc(t.label + ": " + t.value + ", " + t.detail + ". " + t.hint);
    if (t.action) return '<button type="button" class="metric metric-link" data-action="' + t.action + '" aria-label="' + aria + '">' + inner + "</button>";
    return '<a class="metric metric-link" href="#resort-' + esc(t.id) + '" data-goto-resort="' + esc(t.id) + '" aria-label="' + aria + '">' + inner + "</a>";
  }).join("");
}

function renderBest() {
  const open = state.resorts.filter((resort) => resort.open);
  const best = open[0] || state.resorts[0];
  $("best-kicker").textContent = open.length ? "Best mountain today" : "No lifts spinning";
  $("best-heading").textContent = best ? best.name : "No mountains";
  $("best-why").textContent = bestParagraph(state.resorts);
  if (!best) {
    $("best-stats").innerHTML = "";
    return;
  }
  const stats = [
    ["Trails", trailsText(best)],
    ["Lifts", liftsText(best)],
    ["Base", best.base || "—"],
    ["Surface", best.surface || "—"],
    ["Recent snow", best.recentSnow || "—"],
    [`From ${originShort()}`, `${formatMi(best.driveMiles)} mi · ${shortDur(best.driveMinutes)}`],
  ];
  $("best-stats").innerHTML = stats.map(([label, value]) =>
    `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`
  ).join("");
}

function renderPicks() {
  const open = state.resorts.filter((resort) => resort.open);
  const picks = topPicks(state.resorts);
  $("picks").innerHTML = picks.map(({ role, resort }) => {
    return `<article class="pick">
      <p class="kicker">${esc(role)}</p>
      <div class="pick-title"><h3>${esc(resort.name)}</h3>${badge(resort)}<span class="rankpill">#${resort.rank}</span></div>
      <p class="sub">${esc(resort.town)}, ${esc(resort.state)}</p>
      <p>${esc(pickReason(role, resort, open))}</p>
      <dl class="pick-stats">
        <div><dt>Trails</dt><dd>${esc(trailsText(resort))}</dd></div>
        <div><dt>Lifts</dt><dd>${esc(liftsText(resort))}</dd></div>
        <div><dt>Base</dt><dd>${esc(resort.base || "—")}</dd></div>
        <div><dt>Drive</dt><dd>${esc(formatMi(resort.driveMiles))} mi · ${esc(shortDur(resort.driveMinutes))}</dd></div>
      </dl>
      <div class="row-links pick-links">
        ${trailMapLink(resort)}
        <button type="button" class="forecast-btn" data-select="${esc(resort.id)}" data-scroll="1">7-day forecast</button>
      </div>
    </article>`;
  }).join("");
}

function syncSortControls() {
  $("sort-key").value = state.sortKey;
  const button = $("sort-dir");
  const high = state.dir === "desc";
  button.textContent = high ? "High to low" : "Low to high";
  button.setAttribute("aria-pressed", high ? "true" : "false");
  button.setAttribute("aria-label", high
    ? "Sorting high to low. Activate to sort low to high."
    : "Sorting low to high. Activate to sort high to low.");
  document.querySelectorAll("thead th").forEach((th) => {
    const key = th.querySelector("[data-sort]")?.dataset.sort;
    th.setAttribute("aria-sort", key === state.sortKey ? (state.dir === "asc" ? "ascending" : "descending") : "none");
  });
}

function syncExpandAll() {
  const btn = $("expand-all");
  if (!btn) return;
  const ids = filteredResorts().map((r) => r.id);
  const allOpen = ids.length > 0 && ids.every((id) => state.expanded.has(id));
  btn.textContent = allOpen ? "Collapse all" : "Expand all";
  btn.setAttribute("aria-expanded", allOpen ? "true" : "false");
  const bar = $("cards-toolbar");
  if (bar) bar.hidden = ids.length === 0;
}

function toggleCard(id) {
  if (state.expanded.has(id)) state.expanded.delete(id);
  else state.expanded.add(id);
  const open = state.expanded.has(id);
  document.querySelectorAll(".rcard").forEach((card) => {
    if (card.dataset.resortRow !== id) return;
    card.classList.toggle("is-expanded", open);
    const b = card.querySelector(".rcard-summary");
    if (b) b.setAttribute("aria-expanded", open ? "true" : "false");
  });
  syncExpandAll();
  if (open) onCardExpanded(id);
}

function renderLists() {
  const rows = filteredResorts();
  $("compare").classList.toggle("is-empty", rows.length === 0);
  $("result-count").textContent = `Showing ${rows.length} of ${state.resorts.length} mountains`;
  syncSortControls();
  $("tbody").innerHTML = rows.map((resort) => {
    const report = safeUrl(resort.reportUrl);
    const selected = resort.id === state.selected ? "true" : "false";
    return `<tr data-resort-row="${esc(resort.id)}" aria-selected="${selected}">
      <th scope="row">
        <div class="name-line">${favButton(resort, "fav-inline")}<button type="button" class="name-btn" data-select="${esc(resort.id)}">${esc(resort.name)}</button></div>
        <div class="sub">${esc(resort.town)}, ${esc(resort.state)}</div>
        <div class="row-links">
          ${report ? `<a href="${esc(report)}" target="_blank" rel="noopener noreferrer">Snow report</a>` : ""}
          ${trailMapLink(resort)}
          <a href="${esc(directionsUrl(resort))}" target="_blank" rel="noopener noreferrer">Directions</a>
          <button type="button" class="text-btn" data-select="${esc(resort.id)}" data-scroll="1">7-day forecast</button>
          ${shareButton(resort)}
        </div>
      </th>
      <td class="num">${resort.rank}</td>
      <td>${badge(resort)}</td>
      <td class="num">${esc(trailsText(resort))}</td>
      <td class="num">${esc(liftsText(resort))}</td>
      <td>${esc(resort.base || "—")}</td>
      <td>${esc(resort.surface || "—")}</td>
      <td>${esc(resort.recentSnow || "—")}</td>
      <td class="num"><span class="drive-mi">${esc(formatMi(resort.driveMiles))} mi</span><span class="drive-min">${esc(shortDur(resort.driveMinutes))}</span></td>
    </tr>`;
  }).join("");

  $("cards").innerHTML = rows.map((resort) => {
    const report = safeUrl(resort.reportUrl);
    const selected = resort.id === state.selected ? "true" : "false";
    const expanded = state.expanded.has(resort.id);
    const key = resort.open
      ? (resort.trailsOpen == null ? "Open" : `Trails open ${resort.trailsOpen} of ${resort.trailsTotal}`)
      : openingLabel(resort);
    const panelId = `rcard-panel-${resort.id}`;
    return `<article class="rcard ${resort.open ? "is-open" : "is-closed"}${expanded ? " is-expanded" : ""}" data-resort-row="${esc(resort.id)}" aria-selected="${selected}">
      ${favButton(resort)}
      <button type="button" class="rcard-summary" data-expand="${esc(resort.id)}" aria-expanded="${expanded ? "true" : "false"}" aria-controls="${esc(panelId)}">
        <span class="rcard-sum-top">${badge(resort)}<span class="rankpill">#${resort.rank}</span></span>
        <span class="rcard-sum-name">${esc(resort.name)} <span class="rcard-sum-state">(${esc(resort.state)})</span></span>
        <span class="rcard-sum-meta">
          <span class="rcard-sum-key${resort.open ? "" : " is-note"}">${esc(key)}</span>
          <span class="rcard-sum-drive">${esc(formatMi(resort.driveMiles))} mi · ${esc(shortDur(resort.driveMinutes))}</span>
        </span>
        <svg class="chev" viewBox="0 0 20 20" aria-hidden="true"><path d="M5 8l5 5 5-5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>
      </button>
      <div class="rcard-panel" id="${esc(panelId)}">
        <div class="rcard-panel-inner">
          <p class="sub rcard-loc">${esc(resort.town)}, ${esc(resort.state)}</p>
          <dl>
            <div><dt>Trails</dt><dd>${esc(trailsText(resort))}</dd></div>
            <div><dt>Lifts</dt><dd>${esc(liftsText(resort))}</dd></div>
            <div><dt>Base</dt><dd>${esc(resort.base || "—")}</dd></div>
            <div><dt>Surface</dt><dd>${esc(resort.surface || "—")}</dd></div>
            <div><dt>Recent snow</dt><dd>${esc(resort.recentSnow || "—")}</dd></div>
            <div><dt>Drive from ${esc(originShort())}</dt><dd>${esc(formatMi(resort.driveMiles))} mi · ${esc(shortDur(resort.driveMinutes))}</dd></div>
          </dl>
          <div class="rcard-wx" data-wx-for="${esc(resort.id)}"></div>
          <div class="row-links">
            ${report ? `<a href="${esc(report)}" target="_blank" rel="noopener noreferrer">Snow report</a>` : ""}
            ${trailMapLink(resort)}
            <a href="${esc(directionsUrl(resort))}" target="_blank" rel="noopener noreferrer">Directions</a>
            ${shareButton(resort)}
          </div>
        </div>
      </div>
    </article>`;
  }).join("");
  syncExpandAll();
  fillResortSelect();
  fillExpandedWx();
  syncFavUi();
}

function fillResortSelect() {
  const select = $("wx-resort");
  const current = state.selected;
  const opt = (resort) => `<option value="${esc(resort.id)}">${esc(resort.name)} (${esc(resort.state)})</option>`;
  select.innerHTML = state.nordic && state.nordic.length
    ? `<optgroup label="Alpine mountains">${state.resorts.map(opt).join("")}</optgroup><optgroup label="Nordic centers">${state.nordic.map(opt).join("")}</optgroup>`
    : state.resorts.map(opt).join("");
  if (current) select.value = current;
}

function markSelected() {
  document.querySelectorAll("[data-resort-row]").forEach((el) => {
    el.setAttribute("aria-selected", el.dataset.resortRow === state.selected ? "true" : "false");
  });
  if ($("wx-resort").value !== state.selected) $("wx-resort").value = state.selected;
}

function selectResort(id, scroll) {
  if (!anyResort(id)) return;
  state.selected = id;
  if (isNordic(id)) ensureResortWeather(id);
  if (location.hash !== `#resort-${id}`) history.replaceState(null, "", `#resort-${id}`);
  markSelected();
  renderWeather();
  renderOutlook();
  if (scroll) {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    $("weather").scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
  }
}

function setSort(key, toggle) {
  if (toggle && key === state.sortKey) state.dir = state.dir === "asc" ? "desc" : "asc";
  else if (!toggle && key === state.sortKey) return;
  else {
    state.sortKey = key;
    state.dir = HIGH_FIRST.has(key) ? "desc" : "asc";
  }
  renderLists();
}

function icon(kind) {
  const open = `<svg class="wx-icon" viewBox="0 0 32 32" aria-hidden="true">`;
  const close = `</svg>`;
  if (kind === "clear") {
    return `${open}<circle cx="16" cy="16" r="5.5" fill="currentColor"/><g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M16 3.5v3.2M16 25.3v3.2M3.5 16h3.2M25.3 16h3.2M6.8 6.8l2.2 2.2M23 23l2.2 2.2M25.2 6.8L23 9M9 23l-2.2 2.2"/></g>${close}`;
  }
  if (kind === "partly") {
    return `${open}<circle cx="11" cy="11" r="4" fill="currentColor"/><path fill="currentColor" d="M14 18h9a4.5 4.5 0 0 0 .4-9 6 6 0 0 0-11.5 1.6A3.8 3.8 0 0 0 14 18z"/>${close}`;
  }
  if (kind === "rain") {
    return `${open}<path fill="currentColor" d="M11 16h11a5 5 0 0 0 .3-10 7 7 0 0 0-13.4 2A4.2 4.2 0 0 0 11 16z"/><g stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 19.5l-1.4 4M17 19.5l-1.4 4M22 19.5l-1.4 4"/></g>${close}`;
  }
  if (kind === "snow") {
    return `${open}<path fill="currentColor" d="M11 15h11a5 5 0 0 0 .3-10 7 7 0 0 0-13.4 2A4.2 4.2 0 0 0 11 15z"/><g fill="currentColor"><circle cx="12" cy="21" r="1.3"/><circle cx="17" cy="24" r="1.3"/><circle cx="22" cy="20.5" r="1.3"/></g>${close}`;
  }
  if (kind === "mix") {
    return `${open}<path fill="currentColor" d="M11 15h11a5 5 0 0 0 .3-10 7 7 0 0 0-13.4 2A4.2 4.2 0 0 0 11 15z"/><g stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 19l-1.2 3.4"/></g><circle cx="18" cy="22" r="1.3" fill="currentColor"/><circle cx="23" cy="19.5" r="1.3" fill="currentColor"/>${close}`;
  }
  if (kind === "fog") {
    return `${open}<g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 12h20M4 17h24M7 22h18"/></g>${close}`;
  }
  if (kind === "wind") {
    return `${open}<g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 12h14a3 3 0 1 0-3-3M5 17h18a3 3 0 1 1-3 3M5 22h10"/></g>${close}`;
  }
  if (kind === "storm") {
    return `${open}<path fill="currentColor" d="M11 15h11a5 5 0 0 0 .3-10 7 7 0 0 0-13.4 2A4.2 4.2 0 0 0 11 15z"/><path fill="currentColor" d="M17 16l-5 8h4l-1 6 7-9h-4z"/>${close}`;
  }
  return `${open}<path fill="currentColor" d="M10 18h12.5a5.2 5.2 0 0 0 .4-10.4A7.2 7.2 0 0 0 8.6 10 4.5 4.5 0 0 0 10 18z"/>${close}`;
}

function kindFromText(summary) {
  const text = String(summary || "").toLowerCase();
  if (text.includes("thunder")) return "storm";
  if ((text.includes("snow") && text.includes("rain")) || text.includes("sleet") || text.includes("ice") || text.includes("freezing") || text.includes("mix")) return "mix";
  if (text.includes("snow") || text.includes("flurr")) return "snow";
  if (text.includes("rain") || text.includes("shower") || text.includes("drizzle")) return "rain";
  if (text.includes("fog") || text.includes("mist")) return "fog";
  if (text.includes("wind")) return "wind";
  if (text.includes("partly") || text.includes("mostly sunny") || text.includes("mostly clear")) return "partly";
  if (text.includes("cloud")) return "cloud";
  if (text.includes("sunny") || text.includes("clear")) return "clear";
  return "cloud";
}

function kindFromCode(code) {
  if (code === 0) return "clear";
  if (code === 1 || code === 2) return "partly";
  if (code === 3) return "cloud";
  if (code === 45 || code === 48) return "fog";
  if ([56, 57, 66, 67].includes(code)) return "mix";
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "snow";
  if (code >= 95) return "storm";
  if (code >= 51) return "rain";
  return "cloud";
}

const WMO_TEXT = {
  0: "Clear", 1: "Mainly clear", 2: "Partly cloudy", 3: "Cloudy",
  45: "Fog", 48: "Freezing fog", 51: "Light drizzle", 53: "Drizzle", 55: "Heavy drizzle",
  56: "Freezing drizzle", 57: "Freezing drizzle", 61: "Light rain", 63: "Rain", 65: "Heavy rain",
  66: "Freezing rain", 67: "Freezing rain", 71: "Light snow", 73: "Snow", 75: "Heavy snow",
  77: "Snow grains", 80: "Rain showers", 81: "Rain showers", 82: "Heavy rain showers",
  85: "Snow showers", 86: "Heavy snow showers", 95: "Thunderstorm", 96: "Thunderstorm", 99: "Thunderstorm",
};

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJson(url, headers) {
  let lastError;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    try {
      const res = await fetch(url, { headers, signal: ctrl.signal });
      if (res.status === 429 || res.status >= 500) {
        lastError = new Error(`HTTP ${res.status}`);
        await delay(350 * (attempt + 1));
        continue;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (err) {
      lastError = err;
      if (attempt === 1) throw err;
      await delay(250);
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError;
}

function parseDuration(iso) {
  const match = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(iso || "");
  if (!match) return 0;
  const days = Number(match[1] || 0);
  const hours = Number(match[2] || 0);
  const minutes = Number(match[3] || 0);
  const seconds = Number(match[4] || 0);
  return (((days * 24 + hours) * 60 + minutes) * 60 + seconds) * 1000;
}

function splitInterval(validTime) {
  const [startIso, durIso] = String(validTime || "").split("/");
  const start = Date.parse(startIso);
  const total = parseDuration(durIso);
  if (!Number.isFinite(start) || total <= 0) return [];
  const end = start + total;
  const merged = [];
  for (let t = start; t < end; t += Math.min(3600000, end - t)) {
    const date = nyDate(new Date(t));
    const ms = Math.min(3600000, end - t);
    const last = merged[merged.length - 1];
    if (last && last.date === date) last.ms += ms;
    else merged.push({ date, ms });
  }
  return { total, parts: merged };
}

function accumulate(layer, mode) {
  const out = new Map();
  for (const entry of layer?.values || []) {
    if (entry.value == null) continue;
    const split = splitInterval(entry.validTime);
    if (!split.parts) continue;
    split.parts.forEach((part) => {
      const frac = part.ms / split.total;
      const prev = out.get(part.date);
      if (mode === "sum") out.set(part.date, (prev || 0) + entry.value * frac);
      else if (mode === "min") out.set(part.date, prev == null ? entry.value : Math.min(prev, entry.value));
      else out.set(part.date, prev == null ? entry.value : Math.max(prev, entry.value));
    });
  }
  return out;
}

function mmToInches(mm) {
  if (mm == null) return null;
  const inches = mm / 25.4;
  return inches < 0.005 ? 0 : inches;
}

function kmhToMph(kmh) {
  return kmh == null ? null : kmh * 0.621371;
}

function metersToMiles(meters) {
  return meters == null ? null : meters / 1609.344;
}

function daysFromForecast(periods) {
  const byDate = new Map();
  (periods || []).forEach((period) => {
    const date = nyDate(new Date(period.startTime));
    if (!byDate.has(date)) {
      byDate.set(date, { date, highs: [], lows: [], winds: [], pops: [], summaries: [] });
    }
    const bucket = byDate.get(date);
    if (period.isDaytime) {
      bucket.highs.push(period.temperature);
      if (period.windSpeed) bucket.winds.push(period.windSpeed);
      if (period.shortForecast) bucket.summaries.push(period.shortForecast);
    } else if (period.temperature != null) {
      bucket.lows.push(period.temperature);
    }
    const pop = period.probabilityOfPrecipitation && period.probabilityOfPrecipitation.value;
    if (pop != null) bucket.pops.push(pop);
  });
  return Array.from(byDate.values()).slice(0, 7).map((bucket) => ({
    date: bucket.date,
    high: bucket.highs.length ? Math.round(Math.max(...bucket.highs)) : null,
    low: bucket.lows.length ? Math.round(Math.min(...bucket.lows)) : null,
    wind: bucket.winds[0] || "",
    windMph: null,
    gustMph: null,
    precipChance: bucket.pops.length ? Math.round(Math.max(...bucket.pops)) : null,
    precipInches: null,
    snowInches: null,
    visibilityMiles: null,
    summary: bucket.summaries[0] || "",
    kind: kindFromText(bucket.summaries[0] || ""),
  }));
}

function applyGrid(days, grid) {
  const props = grid?.properties || {};
  const rain = accumulate(props.quantitativePrecipitation, "sum");
  const snow = accumulate(props.snowfallAmount, "sum");
  const vis = accumulate(props.visibility, "min");
  const gust = accumulate(props.windGust, "max");
  const wind = accumulate(props.windSpeed, "max");
  const pop = accumulate(props.probabilityOfPrecipitation, "max");
  days.forEach((day) => {
    if (rain.has(day.date)) day.precipInches = mmToInches(rain.get(day.date));
    if (snow.has(day.date)) day.snowInches = mmToInches(snow.get(day.date));
    if (vis.has(day.date)) day.visibilityMiles = metersToMiles(vis.get(day.date));
    if (gust.has(day.date)) day.gustMph = kmhToMph(gust.get(day.date));
    if (wind.has(day.date)) day.windMph = kmhToMph(wind.get(day.date));
    if (day.precipChance == null && pop.has(day.date)) day.precipChance = Math.round(pop.get(day.date));
    if (!day.wind && day.windMph != null) day.wind = `${Math.round(day.windMph)} mph`;
  });
  return days;
}

async function loadNws(resort) {
  const pointsUrl = `https://api.weather.gov/points/${resort.lat.toFixed(4)},${resort.lon.toFixed(4)}`;
  const points = await fetchJson(pointsUrl, { Accept: "application/geo+json" });
  const forecastUrl = points.properties && points.properties.forecast;
  const gridUrl = points.properties && points.properties.forecastGridData;
  if (!forecastUrl) throw new Error("No NWS forecast");
  const forecast = await fetchJson(forecastUrl, { Accept: "application/geo+json" });
  const days = daysFromForecast(forecast.properties && forecast.properties.periods);
  if (!days.length) throw new Error("Empty NWS forecast");
  if (!gridUrl) return { days, hasGrid: false };
  try {
    const grid = await fetchJson(gridUrl, { Accept: "application/geo+json" });
    return { days: applyGrid(days, grid), hasGrid: true };
  } catch (err) {
    return { days, hasGrid: false };
  }
}

function toMiles(value, unit) {
  if (value == null) return null;
  const u = String(unit || "").toLowerCase();
  if (u.includes("ft") || u.includes("foot")) return value / 5280;
  if (u.includes("km")) return value / 1.609344;
  if (u === "mi" || u.includes("mile")) return value;
  return value / 1609.344;
}

async function loadMeteo(resort) {
  const params = new URLSearchParams({
    latitude: String(resort.lat),
    longitude: String(resort.lon),
    daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max,wind_gusts_10m_max,visibility_mean",
    temperature_unit: "fahrenheit",
    wind_speed_unit: "mph",
    precipitation_unit: "inch",
    timezone: "America/New_York",
    forecast_days: "7",
  });
  const data = await fetchJson(`https://api.open-meteo.com/v1/forecast?${params.toString()}`, { Accept: "application/json" });
  const daily = data.daily || {};
  const visUnit = data.daily_units && data.daily_units.visibility_mean;
  return (daily.time || []).slice(0, 7).map((date, i) => {
    const code = daily.weather_code[i];
    return {
      date,
      high: daily.temperature_2m_max[i] == null ? null : Math.round(daily.temperature_2m_max[i]),
      low: daily.temperature_2m_min[i] == null ? null : Math.round(daily.temperature_2m_min[i]),
      wind: daily.wind_speed_10m_max[i] == null ? "" : `${Math.round(daily.wind_speed_10m_max[i])} mph`,
      windMph: daily.wind_speed_10m_max[i],
      gustMph: daily.wind_gusts_10m_max[i],
      precipChance: daily.precipitation_probability_max[i] == null ? null : Math.round(daily.precipitation_probability_max[i]),
      precipInches: daily.precipitation_sum[i],
      snowInches: null,
      visibilityMiles: toMiles(daily.visibility_mean[i], visUnit),
      summary: WMO_TEXT[code] || "Forecast",
      kind: kindFromCode(code),
    };
  });
}

async function loadResortWeather(resort) {
  let nws = null;
  try {
    nws = await loadNws(resort);
    if (nws.hasGrid) return { source: "nws", days: nws.days };
  } catch (err) {
    nws = null;
  }
  try {
    return { source: "open-meteo", days: await loadMeteo(resort) };
  } catch (err) {
    if (nws && nws.days.length) return { source: "nws", days: nws.days };
    throw err;
  }
}

function cacheSignature() {
  const home = state.data.home;
  return `${state.data.reportDate}|${home.lat},${home.lon}|${state.resorts.map((r) => `${r.id}:${r.lat.toFixed(3)},${r.lon.toFixed(3)}`).join(";")}`;
}

function readCache() {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data || data.signature !== cacheSignature()) return null;
    if (Date.now() - data.savedAt > CACHE_MS) return null;
    return data;
  } catch (err) {
    return null;
  }
}

function writeCache() {
  const byId = {};
  Object.entries(state.wx).forEach(([id, rec]) => {
    if (rec && rec.days && rec.days.length) byId[id] = { source: rec.source, days: rec.days };
  });
  const payload = { signature: cacheSignature(), savedAt: state.wxSavedAt || Date.now(), byId };
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(payload));
  } catch (err) {
    // A full cache is a convenience. The page still works if storage is full.
  }
}

function ago(ts) {
  const mins = Math.max(0, Math.round((Date.now() - ts) / 60000));
  if (mins < 1) return "just now";
  if (mins === 1) return "1 minute ago";
  return `${mins} minutes ago`;
}

function weatherStatus() {
  if (state.wxLoading) return `Loading forecasts, ${state.wxDone} of ${state.wxTotal}.`;
  const values = Object.values(state.wx);
  const nws = values.filter((rec) => rec && rec.source === "nws" && rec.days.length).length;
  const meteo = values.filter((rec) => rec && rec.source === "open-meteo" && rec.days.length).length;
  const failed = values.filter((rec) => rec && (!rec.days || !rec.days.length)).length;
  if (!nws && !meteo) return failed ? "Forecast unavailable. Try Refresh weather." : "Forecasts load after the snow report.";
  const parts = [];
  if (nws) parts.push("National Weather Service");
  if (meteo) parts.push(`Open-Meteo filled in ${meteo}`);
  if (state.wxSavedAt) parts.push(`saved ${ago(state.wxSavedAt)}`);
  return parts.join(" · ");
}

function formatVis(miles) {
  if (miles == null || Number.isNaN(miles)) return "Not forecast";
  if (miles >= 9.9) return "10 mi";
  return `${miles.toFixed(miles >= 10 ? 0 : 1)} mi`;
}

function formatAmount(day) {
  const chance = day.precipChance == null ? "Chance —" : `${Math.round(day.precipChance)}%`;
  const liquid = day.precipInches == null ? "amount —" : `${day.precipInches < 0.005 ? "0.00" : day.precipInches.toFixed(2)}" liquid`;
  const snow = day.snowInches != null && day.snowInches >= 0.05 ? ` · ${day.snowInches.toFixed(1)}" snow` : "";
  return `${chance} · ${liquid}${snow}`;
}

function windLine(day) {
  const base = day.wind || (day.windMph != null ? `${Math.round(day.windMph)} mph` : "Wind —");
  if (day.gustMph != null && day.gustMph >= 20) return `${base}, gust ${Math.round(day.gustMph)} mph`;
  return base;
}

function tempClass(high) {
  if (high == null) return "";
  if (high >= 40) return "warm";
  if (high <= 32) return "cold";
  return "";
}

function renderWeather() {
  $("wx-status").textContent = weatherStatus() + extNote(state.selected);
  const host = $("wx-days");
  const rec = state.wx[state.selected];
  if (!rec || !rec.days || !rec.days.length) {
    host.style.display = "block";
    host.innerHTML = `<p class="wx-wait">${state.wxLoading ? "Loading this mountain's forecast…" : "Forecast unavailable for this mountain. Use Refresh weather to try again."}</p>`;
    return;
  }
  host.style.display = "";
  const allDays = daysFor(state.selected);
  host.style.setProperty("--wx-n", String(allDays.length));
  host.innerHTML = allDays.map((day) => {
    const labels = dayLabels(day.date);
    const tonight = day.high == null && day.low != null;
    const high = tonight ? `${day.low}°` : day.high == null ? "—" : `${day.high}°`;
    const low = tonight ? " tonight" : day.low == null ? "" : ` / ${day.low}°`;
    return `<article class="wx-day">
      <div class="dow">${esc(labels.wd)}</div>
      <div class="dom">${esc(labels.md)}</div>
      ${icon(day.kind)}
      <p class="wx-temp"><span class="hi ${tempClass(tonight ? day.low : day.high)}">${esc(high)}</span><span class="lo">${esc(low)}</span></p>
      <p class="wx-sum">${esc(day.summary || "Forecast")}</p>
      <p class="wx-meta">${esc(windLine(day))}</p>
      <p class="wx-meta">${esc(formatAmount(day))}</p>
      <p class="wx-meta">Vis ${esc(formatVis(day.visibilityMiles))}</p>
    </article>`;
  }).join("");
}

function precipWord(day) {
  if (day.kind === "snow") return "snow";
  if (day.kind === "mix") return "a wintry mix";
  if (day.kind === "rain" || day.kind === "storm") return "rain";
  if ((day.snowInches ?? 0) >= 0.1) return "snow";
  if ((day.high ?? 0) >= 35 && ((day.precipInches ?? 0) >= 0.05 || (day.precipChance ?? 0) >= 45)) return "rain";
  return "precipitation";
}

function outlookText(days, resort) {
  const upcoming = days.slice(0, 3);
  const wet = upcoming.filter((day) => (day.precipChance ?? 0) >= 45 || (day.precipInches ?? 0) >= 0.1);
  if (!wet.length) {
    const highs = days.map((day) => day.high).filter((n) => n != null);
    if (!highs.length) return `A 7-day forecast is in for ${resort.name}.`;
    return `The week ahead at ${resort.name} looks mostly dry, with daytime highs from ${Math.min(...highs)}° to ${Math.max(...highs)}°.`;
  }
  const bits = wet.slice(0, 2).map((day) => {
    const amount = day.precipInches != null && day.precipInches >= 0.05 ? `, about ${day.precipInches.toFixed(2)} inches` : "";
    const temp = day.high == null ? "" : ` ${day.high}°,`;
    const chance = day.precipChance == null ? precipWord(day) : `${article(Math.round(day.precipChance) + "%")} chance of ${precipWord(day)}`;
    return `${weekdayLong(day.date)}${temp} ${chance}${amount}`;
  });
  let text = `Weather to plan around at ${resort.name}: ${bits.join("; ")}.`;
  const thin = state.resorts
    .filter((item) => item.open && item.baseInches != null && item.baseInches < 15)
    .sort((a, b) => a.baseInches - b.baseInches)
    .map((item) => item.name);
  if (thin.length) text += ` The thinnest bases — ${joinNames(thin)} — are the most exposed.`;
  const later = days.slice(wet.length ? 2 : 3);
  const laterDry = later.length && later.every((day) => (day.precipChance ?? 0) < 30 && (day.precipInches ?? 0) < 0.05);
  if (laterDry) {
    const highs = later.map((day) => day.high).filter((n) => n != null);
    if (highs.length) text += ` After that it looks drier, with highs ${Math.min(...highs)}–${Math.max(...highs)}°.`;
  }
  return text;
}

function renderOutlook() {
  const best = state.resorts.find((resort) => resort.open) || null;
  const el = $("best-outlook");
  const mini = $("best-mini");
  if (!best) {
    el.textContent = "";
    mini.innerHTML = "";
    return;
  }
  const rec = state.wx[best.id];
  if (!rec || !rec.days || !rec.days.length) {
    el.textContent = state.wxLoading ? "Loading the 7-day forecast…" : "";
    mini.innerHTML = "";
    return;
  }
  el.textContent = outlookText(rec.days, best);
  mini.innerHTML = rec.days.map((day) => {
    const labels = dayLabels(day.date);
    const high = day.high == null ? (day.low == null ? "—" : `${day.low}°`) : `${day.high}°`;
    return `<div class="mini">${icon(day.kind)}<div>${esc(labels.wd)}</div><strong>${esc(high)}</strong></div>`;
  }).join("");
}

function setRefreshBusy(busy) {
  ["refresh", "refresh-2"].forEach((id) => {
    const button = $(id);
    button.disabled = busy;
    setBtnLabel(button, busy ? "Refreshing…" : "Refresh");
    button.setAttribute("aria-label", busy ? "Refreshing weather" : "Refresh weather");
  });
}

async function pool(items, limit, fn) {
  let index = 0;
  async function worker() {
    while (index < items.length) {
      const current = index;
      index += 1;
      await fn(items[current]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

async function loadWeather(force) {
  if (state.wxLoading) return;
  if (!force) {
    const cached = readCache();
    if (cached) {
      state.wx = cached.byId || {};
      state.wxSavedAt = cached.savedAt;
    }
  } else {
    state.wx = {};
    state.wxExt = {};
    state.wxSavedAt = 0;
    try { localStorage.removeItem(CACHE_KEY); } catch (err) { /* ignore */ }
  }
  const missing = state.resorts.filter((resort) => !state.wx[resort.id] || !state.wx[resort.id].days || !state.wx[resort.id].days.length);
  if (!missing.length) {
    renderWeather();
    renderOutlook();
    onWxUpdate(null);
    ensureExt(state.resorts.concat(state.nordic));
    return;
  }
  state.wxLoading = true;
  setRefreshBusy(true);
  state.wxTotal = state.resorts.length;
  state.wxDone = state.resorts.length - missing.length;
  renderWeather();
  renderOutlook();
  const ordered = missing.slice().sort((a, b) => (a.id === state.selected ? -1 : b.id === state.selected ? 1 : a.rank - b.rank));
  await pool(ordered, 3, async (resort) => {
    if (state.wx[resort.id] && state.wx[resort.id].days && state.wx[resort.id].days.length) {
      state.wxDone += 1;
      return;
    }
    try {
      const rec = await loadResortWeather(resort);
      state.wx[resort.id] = rec;
    } catch (err) {
      state.wx[resort.id] = { source: "none", days: [], error: String(err && err.message || err) };
    }
    state.wxDone += 1;
    onWxUpdate(resort.id);
    if (resort.id === state.selected || resort.open && resort.rank === 1) {
      renderWeather();
      renderOutlook();
    } else {
      $("wx-status").textContent = weatherStatus();
    }
  });
  state.wxLoading = false;
  state.wxSavedAt = Date.now();
  writeCache();
  setRefreshBusy(false);
  renderWeather();
  renderOutlook();
  onWxUpdate(null);
  ensureExt(state.resorts.concat(state.nordic));
}

function currentTheme() {
  if (document.documentElement.dataset.theme === "dark" || document.documentElement.dataset.theme === "light") {
    return document.documentElement.dataset.theme;
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function renderThemeButton() {
  const dark = currentTheme() === "dark";
  const button = $("theme");
  setBtnLabel(button, dark ? "Light mode" : "Dark mode");
  syncThemeColor();
  button.setAttribute("aria-pressed", dark ? "true" : "false");
  button.setAttribute("aria-label", dark ? "Switch to light mode" : "Switch to dark mode");
}

function bind() {
  document.body.addEventListener("click", (event) => {
    const go = event.target.closest("[data-goto-resort]");
    if (go) {
      event.preventDefault();
      goToResort(go.dataset.gotoResort, true);
      return;
    }
    const expand = event.target.closest("[data-expand]");
    if (expand) {
      toggleCard(expand.dataset.expand);
      return;
    }
    const sort = event.target.closest("[data-sort]");
    if (sort) {
      setSort(sort.dataset.sort, true);
      return;
    }
    const select = event.target.closest("[data-select]");
    if (select) selectResort(select.dataset.select, select.dataset.scroll === "1");
  });
  document.querySelectorAll('input[name="state"]').forEach((input) => {
    input.addEventListener("change", () => {
      if (input.checked) {
        state.state = input.value;
        renderLists();
      }
    });
  });
  $("open-only").addEventListener("change", (event) => {
    state.openOnly = event.target.checked;
    renderLists();
  });
  $("max-drive").addEventListener("change", (event) => {
    state.maxMin = event.target.value ? Number(event.target.value) : null;
    renderLists();
  });
  $("sort-key").addEventListener("change", (event) => setSort(event.target.value, false));
  $("expand-all").addEventListener("click", () => {
    const ids = filteredResorts().map((r) => r.id);
    const allOpen = ids.length > 0 && ids.every((id) => state.expanded.has(id));
    ids.forEach((id) => { if (allOpen) state.expanded.delete(id); else state.expanded.add(id); });
    renderLists();
  });
  $("terrain-toggle").addEventListener("click", () => setTerrainAll(!state.terrainAll));
  $("sort-dir").addEventListener("click", () => {
    state.dir = state.dir === "asc" ? "desc" : "asc";
    renderLists();
  });
  $("wx-resort").addEventListener("change", (event) => selectResort(event.target.value, false));
  $("refresh").addEventListener("click", () => loadWeather(true));
  $("refresh-2").addEventListener("click", () => loadWeather(true));
  $("theme").addEventListener("click", () => {
    const next = currentTheme() === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem(THEME_KEY, next); } catch (err) { /* ignore */ }
    renderThemeButton();
  });
  window.addEventListener("hashchange", () => {
    const found = resortIdFromHash();
    if (!found) return;
    if (found.deep) goToResort(found.id, false);
    else if (found.id !== state.selected) selectResort(found.id, false);
  });
}


/* ---------- Jump from terrain rows / deep links to a resort ---------- */

function stickyTop() {
  const bar = document.querySelector(".appbar");
  const jump = $("jump");
  const a = bar && getComputedStyle(bar).display !== "none" ? bar.getBoundingClientRect().height : 0;
  const j = jump && getComputedStyle(jump).display !== "none" ? jump.getBoundingClientRect().height : 0;
  return a + j;
}

function pinHeight() {
  const pin = $("filters-pin");
  return pin ? pin.getBoundingClientRect().height : 0;
}

function headerOffset() {
  return stickyTop() + 12;
}

function cardsVisible() {
  const cards = $("cards");
  return !!cards && getComputedStyle(cards).display !== "none";
}

function revealIfFiltered(id) {
  if (filteredResorts().some((r) => r.id === id)) return;
  state.state = "ALL";
  state.openOnly = false;
  state.favOnly = false;
  state.maxMin = null;
  const all = document.querySelector('input[name="state"][value="ALL"]');
  if (all) all.checked = true;
  if ($("open-only")) $("open-only").checked = false;
  if ($("fav-only")) $("fav-only").checked = false;
  if ($("max-drive")) $("max-drive").value = "";
  renderLists();
}

let flashTimer = null;
function flashTarget(el) {
  document.querySelectorAll(".is-flash").forEach((x) => x.classList.remove("is-flash"));
  void el.offsetWidth;
  el.classList.add("is-flash");
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => el.classList.remove("is-flash"), 2200);
}

function scrollToTarget(el) {
  const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const wrap = el.closest(".table-wrap");
  if (wrap && wrap.scrollHeight > wrap.clientHeight + 2 && getComputedStyle(wrap).display !== "none") {
    // The desktop table scrolls inside its own box: bring the box under the header,
    // then scroll the row to the top of the box, below the sticky table header.
    const wrapTop = wrap.getBoundingClientRect().top + window.scrollY - headerOffset() - pinHeight();
    window.scrollTo({ top: Math.max(0, wrapTop), behavior: reduce ? "auto" : "smooth" });
    const thead = wrap.querySelector("thead");
    const headH = thead ? thead.getBoundingClientRect().height : 0;
    const rowTop = wrap.scrollTop + el.getBoundingClientRect().top - wrap.getBoundingClientRect().top - headH - 4;
    wrap.scrollTo({ top: Math.max(0, rowTop), behavior: reduce ? "auto" : "smooth" });
    return;
  }
  const top = el.getBoundingClientRect().top + window.scrollY - headerOffset() - (el.closest("#compare") ? pinHeight() : 0);
  window.scrollTo({ top: Math.max(0, top), behavior: reduce ? "auto" : "smooth" });
}

function goToResort(id, updateHash) {
  if (isNordic(id)) return goToNordic(id, updateHash);
  if (!state.resorts.some((r) => r.id === id)) return false;
  revealIfFiltered(id);
  let target;
  if (cardsVisible()) {
    if (!state.expanded.has(id)) {
      state.expanded.add(id);
      const card = document.querySelector(`.rcard[data-resort-row="${CSS.escape(id)}"]`);
      if (card) {
        card.classList.add("is-expanded");
        const b = card.querySelector(".rcard-summary");
        if (b) b.setAttribute("aria-expanded", "true");
        syncExpandAll();
        onCardExpanded(id);
      }
    }
    target = document.querySelector(`.rcard[data-resort-row="${CSS.escape(id)}"]`);
  } else {
    selectResort(id, false);
    target = document.querySelector(`tr[data-resort-row="${CSS.escape(id)}"]`);
  }
  if (!target) return false;
  if (updateHash !== false) {
    const want = `#resort-${id}`;
    if (location.hash !== want) history.replaceState(null, "", want);
  }
  requestAnimationFrame(() => {
    scrollToTarget(target);
    flashTarget(target);
    const focusEl = target.matches(".rcard") ? target.querySelector(".rcard-summary") : target.querySelector(".name-btn");
    if (focusEl) focusEl.focus({ preventScroll: true });
  });
  return true;
}

function resortIdFromHash() {
  const raw = decodeURIComponent(location.hash.slice(1));
  if (!raw) return null;
  const id = raw.startsWith("resort-") ? raw.slice(7) : raw;
  if (isNordic(id)) return { id, deep: true };
  return state.resorts.some((r) => r.id === id) ? { id, deep: raw.startsWith("resort-") } : null;
}

/* ---------- Featured: open terrain and drive time ---------- */

function renderTerrain() {
  const list = $("terrain-list");
  if (!list) return;
  const open = state.resorts.filter((r) => r.open)
    .slice()
    .sort((a, b) => (b.trailsOpen || 0) - (a.trailsOpen || 0) || a.driveMinutes - b.driveMinutes || a.name.localeCompare(b.name));
  $("terrain-lead").textContent = open.length
    ? `Open mountains ranked by trails open, with the drive from ${originShort()}.`
    : "No mountains are open in this report yet.";
  if (!open.length) {
    list.innerHTML = '<li class="terrain-empty">Check back once lifts start spinning.</li>';
    return;
  }
  list.innerHTML = open.map((r, i) => {
    const total = r.trailsTotal || 0;
    const pct = total ? Math.max(0, Math.min(100, Math.round(((r.trailsOpen || 0) / total) * 100))) : 0;
    return `<li class="terrain-row${i === 0 ? " is-top" : ""}${i >= TERRAIN_PREVIEW ? " is-extra" : ""}"${i >= TERRAIN_PREVIEW && !state.terrainAll ? " hidden" : ""}>
      <a class="terrain-link" href="#resort-${esc(r.id)}" data-goto-resort="${esc(r.id)}" aria-label="View ${esc(r.name)} details">
      <span class="terrain-name">${esc(r.name)} <span class="terrain-state">(${esc(r.state)})</span></span>
      <div class="terrain-bar" role="img" aria-label="${esc(r.trailsOpen)} of ${esc(total)} trails open"><span style="width:${pct}%"></span></div>
      <div class="terrain-count">${esc(r.trailsOpen)} of ${esc(total)} trails</div>
      <div class="terrain-drive">${esc(formatMi(r.driveMiles))} mi · ${esc(shortDur(r.driveMinutes))}</div>
      <span class="terrain-go" aria-hidden="true"><span class="terrain-go-text">View</span><svg viewBox="0 0 20 20"><path d="M8 5l5 5-5 5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></span>
      </a>
    </li>`;
  }).join("");
  const toggle = $("terrain-toggle");
  list.classList.toggle("is-expanded", state.terrainAll);
  if (toggle) {
    toggle.hidden = open.length <= TERRAIN_PREVIEW;
    toggle.setAttribute("aria-expanded", state.terrainAll ? "true" : "false");
    toggle.textContent = state.terrainAll ? "Show fewer" : `Show all ${open.length} mountains`;
  }
}

const TERRAIN_PREVIEW = 5;

function setTerrainAll(all) {
  state.terrainAll = all;
  const extras = [...document.querySelectorAll("#terrain-list .terrain-row.is-extra")];
  const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  extras.forEach((row) => {
    if (all) {
      row.hidden = false;
      if (!reduce && row.animate) row.animate([{ opacity: 0, transform: "translateY(-6px)" }, { opacity: 1, transform: "none" }], { duration: 260, easing: "ease-out" });
    } else if (!reduce && row.animate) {
      const anim = row.animate([{ opacity: 1 }, { opacity: 0, transform: "translateY(-6px)" }], { duration: 180, easing: "ease-in" });
      anim.onfinish = () => { if (!state.terrainAll) row.hidden = true; };
    } else {
      row.hidden = true;
    }
  });
  const toggle = $("terrain-toggle");
  const total = document.querySelectorAll("#terrain-list .terrain-row").length;
  toggle.setAttribute("aria-expanded", all ? "true" : "false");
  toggle.textContent = all ? "Show fewer" : `Show all ${total} mountains`;
  document.getElementById("terrain-list").classList.toggle("is-expanded", all);
}

function renderBestLinks() {
  const host = $("best-links");
  if (!host) return;
  const best = state.resorts.find((r) => r.open) || state.resorts[0];
  host.innerHTML = best ? trailMapLink(best) : "";
}

function renderOriginLabels() {
  const short = originShort();
  const custom = !!(state.origin && state.origin.custom);
  document.querySelectorAll("[data-origin-short]").forEach((el) => { el.textContent = short; });
  const lead = $("picks-lead");
  if (lead) lead.textContent = `Three ways to choose, from this week's snow and the drive from ${short}.`;
  const cmp = $("compare-lead");
  if (cmp) cmp.textContent = `Open areas are ranked first. Drive time is free-flow from ${custom ? state.origin.label : "Madbury"}, with no traffic.`;
  $("origin-reset").hidden = !custom;
}

function renderAll() {
  state.soonIds = new Set(soonList().map((x) => x.r.id));
  renderOriginLabels();
  renderTerrain();
  renderMetrics();
  renderBest();
  renderBestLinks();
  renderPicks();
  renderLists();
  renderOutlook();
  renderWeekend();
  renderBestShort();
  renderNordic();
}

/* ---------- Starting address ---------- */

const ORIGIN_KEY = "indy-ne-origin-v1";
let originRequest = 0;

function homeOrigin() {
  const home = state.data.home || {};
  return { custom: false, label: "Madbury, NH", short: "Madbury", lat: home.lat, lon: home.lon, query: "" };
}

function setOriginStatus(text, kind) {
  const el = $("origin-status");
  el.textContent = text;
  el.classList.toggle("is-error", kind === "error");
  el.classList.toggle("is-busy", kind === "busy");
}

function applyHomeDrives() {
  state.data.resorts.concat(state.data.nordic || []).forEach((r) => {
    r.driveMiles = r.homeDriveMiles;
    r.driveMinutes = r.homeDriveMinutes;
  });
}

function useHomeOrigin(notice) {
  applyHomeDrives();
  state.origin = homeOrigin();
  state.resorts = rankResorts(state.data);
  renderAll();
  setOriginStatus(notice || "Drive times from Madbury, NH", notice ? "error" : "");
}

function saveOrigin(value) {
  try {
    if (value) localStorage.setItem(ORIGIN_KEY, JSON.stringify(value));
    else localStorage.removeItem(ORIGIN_KEY);
  } catch (err) { /* ignore */ }
}

function loadSavedOrigin() {
  try {
    const raw = localStorage.getItem(ORIGIN_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw);
    if (v && typeof v.query === "string" && Number.isFinite(v.lat) && Number.isFinite(v.lon)) return v;
  } catch (err) { /* ignore */ }
  return null;
}

async function fetchWithTimeout(url, ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

const STATE_ABBR = {
  Alabama: "AL", Alaska: "AK", Arizona: "AZ", Arkansas: "AR", California: "CA", Colorado: "CO", Connecticut: "CT",
  Delaware: "DE", "District of Columbia": "DC", Florida: "FL", Georgia: "GA", Hawaii: "HI", Idaho: "ID", Illinois: "IL",
  Indiana: "IN", Iowa: "IA", Kansas: "KS", Kentucky: "KY", Louisiana: "LA", Maine: "ME", Maryland: "MD",
  Massachusetts: "MA", Michigan: "MI", Minnesota: "MN", Mississippi: "MS", Missouri: "MO", Montana: "MT", Nebraska: "NE",
  Nevada: "NV", "New Hampshire": "NH", "New Jersey": "NJ", "New Mexico": "NM", "New York": "NY", "North Carolina": "NC",
  "North Dakota": "ND", Ohio: "OH", Oklahoma: "OK", Oregon: "OR", Pennsylvania: "PA", "Rhode Island": "RI",
  "South Carolina": "SC", "South Dakota": "SD", Tennessee: "TN", Texas: "TX", Utah: "UT", Vermont: "VT", Virginia: "VA",
  Washington: "WA", "West Virginia": "WV", Wisconsin: "WI", Wyoming: "WY",
};

function abbrState(name) {
  if (!name) return "";
  if (name.length === 2) return name.toUpperCase();
  return STATE_ABBR[name] || name;
}

function placeLabel(place, st) {
  const a = abbrState(st);
  if (place && a) return `${place}, ${a}`;
  return place || a || "";
}

async function geocodePlace(query) {
  const q = query.trim();
  const zipOnly = /^\d{5}(-\d{4})?$/.test(q);
  // 1. Nominatim (OpenStreetMap)
  try {
    const param = zipOnly ? `postalcode=${q.slice(0, 5)}` : `q=${encodeURIComponent(q)}`;
    const rows = await fetchWithTimeout(`https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=1&countrycodes=us&${param}`, 9000);
    if (Array.isArray(rows) && rows.length) {
      const r = rows[0];
      const a = r.address || {};
      const place = a.city || a.town || a.village || a.hamlet || a.municipality || a.suburb || (r.name || "").trim();
      const label = placeLabel(place, a.state) || (r.display_name || q).split(",").slice(0, 2).join(",").trim();
      return { lat: Number(r.lat), lon: Number(r.lon), label, short: place || label };
    }
  } catch (err) { /* try fallback */ }
  // 2. Photon fallback (skip pure ZIPs, which it handles poorly)
  if (!zipOnly) {
    try {
      const data = await fetchWithTimeout(`https://photon.komoot.io/api/?limit=5&lang=en&q=${encodeURIComponent(q)}`, 9000);
      const f = (data.features || []).find((x) => x.properties && (x.properties.countrycode === "US"));
      if (f) {
        const p = f.properties;
        const place = p.city || (["city", "town", "village", "hamlet"].includes(p.type) ? p.name : "") || p.name;
        const label = placeLabel(place, p.state) || q;
        return { lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0], label, short: place || label };
      }
    } catch (err) { /* try fallback */ }
  }
  // 3. Open-Meteo geocoding fallback (place names, not ZIPs)
  if (!zipOnly) {
    try {
      const name = q.split(",")[0].trim();
      const data = await fetchWithTimeout(`https://geocoding-api.open-meteo.com/v1/search?count=5&language=en&countryCode=US&name=${encodeURIComponent(name)}`, 9000);
      const hint = (q.split(",")[1] || "").trim().toLowerCase();
      const list = data.results || [];
      const r = list.find((x) => hint && ((x.admin1 || "").toLowerCase() === hint || abbrState(x.admin1).toLowerCase() === hint)) || list[0];
      if (r) {
        const label = placeLabel(r.name, r.admin1);
        return { lat: r.latitude, lon: r.longitude, label, short: r.name };
      }
    } catch (err) { /* give up */ }
  }
  return null;
}

async function routeFrom(lat, lon) {
  const resorts = state.data.resorts.concat(state.data.nordic || []);
  const coords = [`${lon},${lat}`, ...resorts.map((r) => `${r.lon},${r.lat}`)].join(";");
  const data = await fetchWithTimeout(`https://router.project-osrm.org/table/v1/driving/${coords}?sources=0&annotations=distance,duration`, 15000);
  if (!data || data.code !== "Ok" || !data.distances || !data.durations) throw new Error("routing failed");
  const dist = data.distances[0].slice(1);
  const dur = data.durations[0].slice(1);
  if (dist.length !== resorts.length || dist.some((d) => d == null) || dur.some((d) => d == null)) throw new Error("incomplete route");
  return resorts.map((r, i) => ({
    id: r.id,
    miles: Math.round((dist[i] / 1609.344) * 10) / 10,
    minutes: Math.round(dur[i] / 60),
  }));
}

function applyDrives(routes) {
  const byId = new Map(routes.map((x) => [x.id, x]));
  state.data.resorts.concat(state.data.nordic || []).forEach((r) => {
    const x = byId.get(r.id);
    if (x) { r.driveMiles = x.miles; r.driveMinutes = x.minutes; }
  });
}

async function changeOrigin(query, opts) {
  const silent = opts && opts.restore;
  const q = String(query || "").trim();
  const ticket = ++originRequest;
  if (!q) {
    saveOrigin(null);
    useHomeOrigin(silent ? "" : "Enter an address or ZIP. Showing drive times from Madbury, NH.");
    return;
  }
  const go = $("origin-go");
  go.disabled = true;
  $("origin-panel").setAttribute("aria-busy", "true");
  setOriginStatus(`Looking up "${q}" and calculating drive times…`, "busy");
  try {
    let place = opts && opts.place;
    if (!place) place = await geocodePlace(q);
    if (ticket !== originRequest) return;
    if (!place || !Number.isFinite(place.lat) || !Number.isFinite(place.lon)) {
      saveOrigin(null);
      useHomeOrigin(`Couldn't find "${q}". Showing drive times from Madbury, NH.`);
      return;
    }
    let routes;
    try {
      routes = await routeFrom(place.lat, place.lon);
    } catch (err) {
      if (ticket !== originRequest) return;
      useHomeOrigin("Drive times couldn't be calculated right now. Showing drive times from Madbury, NH.");
      return;
    }
    if (ticket !== originRequest) return;
    applyDrives(routes);
    state.origin = { custom: true, label: place.label, short: place.short || place.label, lat: place.lat, lon: place.lon, query: q };
    state.resorts = rankResorts(state.data);
    renderAll();
    setOriginStatus(`Drive times from ${place.label}`, "");
    saveOrigin({ query: q, lat: place.lat, lon: place.lon, label: place.label, short: state.origin.short });
  } finally {
    if (ticket === originRequest) {
      go.disabled = false;
      $("origin-panel").removeAttribute("aria-busy");
    }
  }
}

function bindOrigin() {
  const form = $("origin-form");
  if (!form) return;
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    changeOrigin($("origin-input").value);
  });
  $("origin-reset").addEventListener("click", () => {
    originRequest++;
    $("origin-input").value = "";
    saveOrigin(null);
    useHomeOrigin("");
    $("origin-go").disabled = false;
    $("origin-panel").removeAttribute("aria-busy");
  });
}

async function init() {
  bind();
  renderThemeButton();
  let data;
  try {
    const res = await fetch("data/snow-report.json");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    data = await res.json();
  } catch (err) {
    $("updated").textContent = "The snow report file did not load.";
    return;
  }
  state.data = data;
  data.resorts.forEach((r) => { r.homeDriveMiles = r.driveMiles; r.homeDriveMinutes = r.driveMinutes; });
  state.nordic = Array.isArray(data.nordic) ? data.nordic : [];
  state.nordic.forEach((r) => { r.type = "nordic"; r.homeDriveMiles = r.driveMiles; r.homeDriveMinutes = r.driveMinutes; });
  state.origin = homeOrigin();
  state.resorts = rankResorts(data);
  const hash = location.hash.slice(1);
  const hashInfo = hash.startsWith("resort-") ? { id: hash.slice(7), deep: true } : { id: hash, deep: false };
  const hashed = state.resorts.find((resort) => resort.id === hashInfo.id);
  const best = state.resorts.find((resort) => resort.open) || state.resorts[0];
  state.selected = hashed ? hashed.id : best.id;
  const label = `Last updated ${formatReportDate(data.reportDate)}${data.asOf ? ` · conditions as of ${data.asOf}` : ""}`;
  $("updated").textContent = label;
  $("updated").setAttribute("datetime", data.reportDate);
  $("bar-updated").textContent = label;
  if (data.scoring && data.scoring.note) $("rank-note").textContent = data.scoring.note;
  bindOrigin();
  loadFavs();
  bindEnhancements();
  bindNordic();
  setupFreshness(data);
  renderAll();
  ensureExt(state.resorts.filter((r) => r.open).concat(state.nordic));
  loadWeather(false);
  if (hashed && hashInfo.deep) setTimeout(() => goToResort(hashed.id, false), 60);
  const hashedNordic = !hashed && state.nordic.find((r) => r.id === hashInfo.id);
  if (hashedNordic) setTimeout(() => goToResort(hashedNordic.id, false), 120);
  const saved = loadSavedOrigin();
  if (saved) {
    $("origin-input").value = saved.query;
    changeOrigin(saved.query, { restore: true, place: { lat: saved.lat, lon: saved.lon, label: saved.label || saved.query, short: saved.short || saved.label || saved.query } });
  }
}


/* ======================================================================
   Enhancements: weekend outlook, jump menu, favorites, share, freshness
   ====================================================================== */

const FAV_KEY = "indy-ne-fav-v1";
const WEEKEND_PREVIEW = 3;
const STAR_SVG = '<svg class="star" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.3l2.7 5.5 6 .9-4.4 4.2 1 6L12 17.1l-5.3 2.8 1-6-4.4-4.2 6-.9z"/></svg>';
const SHARE_SVG = '<svg class="share-ico" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 12.5V3.2M6.6 6.4L10 3l3.4 3.4M4.5 10.5v5.2c0 .6.5 1 1 1h9c.6 0 1-.4 1-1v-5.2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const JUMP_IDS = { weekend: "weekend", terrain: "terrain", picks: "picks-section", compare: "compare", nordic: "nordic", weather: "weather" };
const JUMP_ORDER = ["weekend", "terrain", "picks", "compare", "nordic", "weather"];

Object.assign(state, {
  fav: new Set(),
  favOnly: false,
  weekendAll: false,
  wxExt: {},
  extPending: new Set(),
  wxInflight: new Set(),
  soonIds: new Set(),
  bestMore: false,
  reportTs: null,
});

function reducedMotion() {
  return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
}

function setBtnLabel(button, text) {
  const lab = button.querySelector(".btn-label");
  (lab || button).textContent = text;
}

function syncThemeColor() {
  const forced = document.documentElement.dataset.theme;
  let meta = document.getElementById("tc-force");
  if (forced !== "light" && forced !== "dark") {
    if (meta) meta.remove();
    return;
  }
  if (!meta) {
    meta = document.createElement("meta");
    meta.id = "tc-force";
    meta.name = "theme-color";
    document.head.insertBefore(meta, document.head.firstChild);
  }
  meta.content = forced === "dark" ? "#0c141c" : "#e6eef3";
}

/* ---------- Dates ---------- */

function addDaysIso(iso, n) {
  const d = calendarDate(iso);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function isoKey(iso) {
  return Number(iso.slice(0, 4)) * 10000 + Number(iso.slice(5, 7)) * 100 + Number(iso.slice(8, 10));
}

function weekendDates() {
  const today = nyDate(new Date());
  const dow = calendarDate(today).getUTCDay();
  const offset = dow === 6 ? 0 : 6 - dow;
  const sat = addDaysIso(today, offset);
  return { today: today, sat: sat, sun: addDaysIso(sat, 1), next: dow === 0 };
}

function keyToIso(key) {
  const y = Math.floor(key / 10000);
  const m = Math.floor((key % 10000) / 100);
  const d = key % 100;
  return y + "-" + String(m).padStart(2, "0") + "-" + String(d).padStart(2, "0");
}

/* ---------- Weekend data (NWS first, Open-Meteo for missing days) ---------- */

function daysFor(id) {
  const rec = state.wx[id];
  const base = rec && rec.days ? rec.days.slice() : [];
  if (!base.length) return base;
  const last = base[base.length - 1].date;
  const wk = weekendDates();
  const ext = state.wxExt[id] || {};
  Object.keys(ext).sort().forEach(function (date) {
    if (date > last && date <= wk.sun) base.push(ext[date]);
  });
  return base;
}

function dayFor(id, date) {
  const rec = state.wx[id];
  const found = rec && rec.days ? rec.days.find(function (d) { return d.date === date && d.high != null; }) : null;
  if (found) return found;
  const ext = state.wxExt[id];
  return ext && ext[date] ? ext[date] : null;
}

function extNote(id) {
  const rec = state.wx[id];
  if (!rec || !rec.days || !rec.days.length) return "";
  const used = daysFor(id).filter(function (d) { return d.ext; });
  if (!used.length) return "";
  return " \u00b7 " + used.map(function (d) { return dayLabels(d.date).wd + " " + dayLabels(d.date).md; }).join(", ") + " from Open-Meteo";
}

function meteoDay(daily, i, visUnit, date) {
  const code = daily.weather_code ? daily.weather_code[i] : null;
  const at = function (key) { return daily[key] && daily[key][i] != null ? daily[key][i] : null; };
  return {
    date: date,
    high: at("temperature_2m_max") == null ? null : Math.round(at("temperature_2m_max")),
    low: at("temperature_2m_min") == null ? null : Math.round(at("temperature_2m_min")),
    wind: at("wind_speed_10m_max") == null ? "" : Math.round(at("wind_speed_10m_max")) + " mph",
    windMph: at("wind_speed_10m_max"),
    gustMph: at("wind_gusts_10m_max"),
    precipChance: at("precipitation_probability_max") == null ? null : Math.round(at("precipitation_probability_max")),
    precipInches: at("precipitation_sum"),
    snowInches: at("snowfall_sum"),
    visibilityMiles: toMiles(at("visibility_mean"), visUnit),
    summary: WMO_TEXT[code] || "Forecast",
    kind: kindFromCode(code),
    ext: true,
  };
}

async function ensureExt(list) {
  const wk = weekendDates();
  const need = list.filter(function (r) {
    const e = state.wxExt[r.id];
    return !(e && e[wk.sat] && e[wk.sun]) && !state.extPending.has(r.id);
  });
  if (!need.length) return;
  need.forEach(function (r) { state.extPending.add(r.id); });
  const params = new URLSearchParams({
    latitude: need.map(function (r) { return r.lat; }).join(","),
    longitude: need.map(function (r) { return r.lon; }).join(","),
    daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,snowfall_sum,precipitation_probability_max,wind_speed_10m_max,wind_gusts_10m_max,visibility_mean",
    temperature_unit: "fahrenheit",
    wind_speed_unit: "mph",
    precipitation_unit: "inch",
    timezone: "America/New_York",
    start_date: wk.sat,
    end_date: wk.sun,
  });
  try {
    const data = await fetchJson("https://api.open-meteo.com/v1/forecast?" + params.toString(), { Accept: "application/json" });
    const arr = Array.isArray(data) ? data : [data];
    arr.forEach(function (loc, i) {
      const r = need[i];
      if (!r || !loc || !loc.daily) return;
      const unit = loc.daily_units && loc.daily_units.visibility_mean;
      const out = {};
      (loc.daily.time || []).forEach(function (date, j) { out[date] = meteoDay(loc.daily, j, unit, date); });
      state.wxExt[r.id] = out;
    });
  } catch (err) {
    // The weekend card falls back to whatever the National Weather Service returned.
  } finally {
    need.forEach(function (r) { state.extPending.delete(r.id); });
  }
  onWxUpdate(null);
}

let wkTimer = null;
function onWxUpdate(id) {
  if (id) renderCardWx(id);
  else fillExpandedWx();
  if (wkTimer) return;
  wkTimer = setTimeout(function () {
    wkTimer = null;
    renderWeekend();
    renderNordicWeekend();
    renderWeather();
  }, 120);
}

function ensureResortWeather(id) {
  const r = anyResort(id);
  if (!r) return;
  const rec = state.wx[id];
  if (rec && rec.days && rec.days.length) {
    ensureExt([r]);
    return;
  }
  if (state.wxInflight.has(id)) return;
  state.wxInflight.add(id);
  loadResortWeather(r)
    .then(function (res) {
      const cur = state.wx[id];
      if (!(cur && cur.days && cur.days.length)) state.wx[id] = res;
    })
    .catch(function (err) {
      if (!state.wx[id]) state.wx[id] = { source: "none", days: [], error: String((err && err.message) || err) };
    })
    .then(function () {
      state.wxInflight.delete(id);
      ensureExt([r]);
      onWxUpdate(id);
    });
}

/* ---------- Weekend scoring ---------- */

function windValue(d) {
  if (d.windMph != null) return d.windMph;
  const nums = String(d.wind || "").match(/\d+/g);
  return nums ? Math.max.apply(null, nums.map(Number)) : 0;
}

function isWet(d) {
  if (d.precipChance != null) return d.precipChance >= 30;
  return (d.precipInches || 0) >= 0.05;
}

function snowAmt(d) {
  const n = d.snowInches;
  if (n == null || n < 0.1) return 0;
  return d.precipChance == null || d.precipChance >= 25 ? n : 0;
}

function dayScore(d) {
  if (!d || d.high == null) return null;
  let s = 100;
  const hi = d.high;
  const chance = d.precipChance == null ? 50 : d.precipChance;
  const liquid = d.precipInches == null ? 0 : d.precipInches;
  const wet = isWet(d);
  const kind = wet ? precipWord(d) : "";
  const frozen = wet && (kind === "snow" || snowAmt(d) >= 0.3 || (hi <= 32 && kind !== "rain"));
  if (wet && !frozen) s -= 20 + chance * 0.3 + Math.min(20, liquid * 40);
  if (frozen) s += Math.min(12, (snowAmt(d) || liquid * 10) * 3);
  if (hi > 34) s -= Math.min(30, (hi - 34) * 1.6);
  if (hi < 10) s -= Math.min(15, 10 - hi);
  s -= Math.min(20, Math.max(0, windValue(d) - 15));
  s -= Math.min(15, Math.max(0, (d.gustMph || 0) - 30) * 0.75);
  return Math.max(0, Math.min(100, s));
}

function verdictFor(score) {
  if (score == null) return { label: "Pending", cls: "wk-pending" };
  if (score >= 80) return { label: "Great", cls: "wk-great" };
  if (score >= 65) return { label: "Good", cls: "wk-good" };
  if (score >= 45) return { label: "Fair", cls: "wk-fair" };
  return { label: "Rough", cls: "wk-rough" };
}

function wetWord(d) {
  const w = precipWord(d);
  return w === "a wintry mix" ? "wintry mix" : w;
}

function weekendReason(row) {
  const days = [["Sat", row.sat], ["Sun", row.sun]];
  const temps = [];
  const wet = [];
  const windy = [];
  days.forEach(function (p) {
    const d = p[1];
    if (!d) return;
    if (d.high != null) temps.push(p[0] + " " + d.high + "\u00b0");
    if (isWet(d)) wet.push(p[0] + " " + wetWord(d) + ((d.precipChance || 0) >= 50 ? " likely" : " possible"));
    if ((d.gustMph || 0) >= 40) windy.push(p[0] + " gusts to " + Math.round(d.gustMph) + " mph");
    else if (windValue(d) >= 25) windy.push(p[0] + " wind " + Math.round(windValue(d)) + " mph");
  });
  let phrase = wet.length ? wet.join(" and ") : "mostly dry";
  if (windy.length) phrase += ", with " + windy.join(" and ");
  return (temps.length ? temps.join(", ") + ": " : "") + phrase + ".";
}

function wkDayHtml(label, d) {
  if (!d) {
    return '<span class="wk-day is-empty"><span class="wk-dow">' + esc(label) + '</span><span class="wk-na">Forecast pending</span></span>';
  }
  const hi = d.high == null ? "\u2014" : d.high + "\u00b0";
  const lo = d.low == null ? "" : " / " + d.low + "\u00b0";
  const bits = [];
  if (d.precipChance != null) bits.push(Math.round(d.precipChance) + "% precip");
  if (snowAmt(d) >= 0.1) bits.push(snowAmt(d).toFixed(1) + '" snow');
  const wind = windValue(d);
  let windTxt = "Wind \u2014";
  if (wind) windTxt = "Wind " + Math.round(wind) + (d.gustMph && d.gustMph >= 25 ? ", gusts " + Math.round(d.gustMph) : "") + " mph";
  return '<span class="wk-day"><span class="wk-dow">' + esc(label) + "</span>" + icon(d.kind) +
    '<span class="wk-temp">' + esc(hi) + "<small>" + esc(lo) + "</small></span>" +
    '<span class="wk-meta">' + esc(bits.join(" \u00b7 ") || (d.summary || "")) + "</span>" +
    '<span class="wk-meta">' + esc(windTxt) + "</span></span>";
}

function soonList() {
  if (!state.data) return [];
  const wk = weekendDates();
  const todayKey = isoKey(wk.today);
  const satKey = isoKey(wk.sat);
  const out = [];
  state.resorts.forEach(function (r) {
    if (r.open) return;
    const note = String(r.note || "");
    if (!/open|plan|projected|anticipat|hop/i.test(note)) return;
    const key = openingKey(note, state.data.reportDate);
    if (!Number.isFinite(key) || key < todayKey || key >= satKey) return;
    out.push({ r: r, iso: keyToIso(key) });
  });
  out.sort(function (a, b) { return a.iso < b.iso ? -1 : a.iso > b.iso ? 1 : a.r.rank - b.r.rank; });
  return out;
}

function renderSoon() {
  const host = $("weekend-soon");
  if (!host) return;
  const list = soonList();
  if (!list.length) {
    host.hidden = true;
    host.innerHTML = "";
    return;
  }
  host.hidden = false;
  host.innerHTML = '<p class="wk-soon-title">Opening before the weekend</p><div class="wk-soon-chips">' + list.map(function (x) {
    const l = dayLabels(x.iso);
    return '<a class="soon-chip" href="#resort-' + esc(x.r.id) + '" data-goto-resort="' + esc(x.r.id) + '"><strong>' + esc(x.r.name) + "</strong> <span>" + esc(l.wd + " " + l.md) + "</span></a>";
  }).join("") + "</div>";
}

function renderWeekend() {
  const list = $("weekend-list");
  if (!list || !state.data) return;
  const wk = weekendDates();
  const sat = dayLabels(wk.sat);
  const sun = dayLabels(wk.sun);
  $("weekend-heading").textContent = wk.next ? "Next weekend" : "This weekend";
  $("weekend-lead").textContent = "Sat " + sat.md + " and Sun " + sun.md + ", open mountains ranked by forecast.";
  const open = state.resorts.filter(function (r) { return r.open; });
  const best = $("weekend-best");
  const toggle = $("weekend-toggle");
  renderSoon();
  if (!open.length) {
    list.innerHTML = "";
    best.textContent = "No mountains are open in this report yet.";
    toggle.hidden = true;
    return;
  }
  const rows = open.map(function (r) {
    const s = dayFor(r.id, wk.sat);
    const u = dayFor(r.id, wk.sun);
    const scores = [dayScore(s), dayScore(u)].filter(function (x) { return x != null; });
    const score = scores.length ? scores.reduce(function (a, b) { return a + b; }, 0) / scores.length : null;
    return { r: r, sat: s, sun: u, score: score };
  });
  rows.sort(function (a, b) {
    return (b.score == null ? -1 : b.score) - (a.score == null ? -1 : a.score) || a.r.rank - b.r.rank;
  });
  const top = rows[0];
  if (top.score == null) {
    best.textContent = state.wxLoading || state.extPending.size ? "Loading weekend forecasts\u2026" : "Weekend forecast unavailable right now. Try Refresh.";
  } else if (top.score < 45) {
    best.innerHTML = "Rough weekend overall. The best of it: <strong>" + esc(top.r.name) + "</strong>. " + esc(weekendReason(top));
  } else {
    best.innerHTML = "Best bet: <strong>" + esc(top.r.name) + "</strong>. " + esc(weekendReason(top));
  }
  list.innerHTML = rows.map(function (row, i) {
    const v = verdictFor(row.score);
    const r = row.r;
    const hidden = i >= WEEKEND_PREVIEW && !state.weekendAll ? " hidden" : "";
    const star = state.fav.has(r.id) ? ' <span class="wk-star">' + STAR_SVG + '<span class="sr">My mountain</span></span>' : "";
    return '<li class="wk-row' + (i >= WEEKEND_PREVIEW ? " is-extra" : "") + '"' + hidden + '>' +
      '<a class="wk-link" href="#resort-' + esc(r.id) + '" data-goto-resort="' + esc(r.id) + '">' +
      '<span class="wk-rank">' + (i + 1) + "</span>" +
      '<span class="wk-name">' + esc(r.name) + ' <span class="wk-st">(' + esc(r.state) + ")</span>" + star + "</span>" +
      '<span class="wk-verdict ' + v.cls + '">' + esc(v.label) + "</span>" +
      '<span class="wk-days">' + wkDayHtml("Sat " + sat.md, row.sat) + wkDayHtml("Sun " + sun.md, row.sun) + "</span>" +
      '<span class="wk-drive">' + esc(formatMi(r.driveMiles)) + " mi \u00b7 " + esc(shortDur(r.driveMinutes)) + '<span class="wk-from"> from ' + esc(originShort()) + "</span></span>" +
      '<span class="wk-go" aria-hidden="true"><svg viewBox="0 0 20 20"><path d="M8 5l5 5-5 5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></span>' +
      '<span class="sr">View ' + esc(r.name) + " details</span>" +
      "</a></li>";
  }).join("");
  toggle.hidden = rows.length <= WEEKEND_PREVIEW;
  toggle.setAttribute("aria-expanded", state.weekendAll ? "true" : "false");
  toggle.textContent = state.weekendAll ? "Show fewer" : "Show all " + rows.length + " mountains";
}

/* ---------- Mini forecast inside expanded cards ---------- */

function cwTile(d, wk) {
  const l = dayLabels(d.date);
  const weekend = d.date === wk.sat || d.date === wk.sun;
  const chance = d.precipChance == null ? "" : Math.round(d.precipChance) + "%";
  const tonight = d.high == null && d.low != null;
  const hi = tonight ? d.low + "\u00b0" : d.high == null ? "\u2014" : d.high + "\u00b0";
  const lo = tonight ? "tonight" : d.low == null ? "" : d.low + "\u00b0";
  const label = weekdayLong(d.date) + " " + l.md + (tonight ? ": tonight's low " + d.low : ": high " + (d.high == null ? "unknown" : d.high) + ", low " + (d.low == null ? "unknown" : d.low)) +
    (d.summary ? ", " + d.summary : "") + (chance ? ", " + chance + " chance of precipitation" : "");
  return '<div class="cw-day' + (weekend ? " is-weekend" : "") + '" role="group" aria-label="' + esc(label) + '">' +
    '<span class="cw-dow">' + esc(l.wd) + "</span>" + icon(d.kind) +
    '<span class="cw-hi">' + esc(hi) + '</span><span class="cw-lo">' + esc(lo) + '</span><span class="cw-pop">' + esc(chance || "\u2014") + "</span></div>";
}

function renderCardWx(id) {
  const card = document.querySelector('.rcard[data-resort-row="' + id + '"], .ncard[data-resort-row="' + id + '"]');
  if (!card || !card.classList.contains("is-expanded")) return;
  const host = card.querySelector(".rcard-wx");
  if (!host) return;
  const days = daysFor(id);
  if (!days.length) {
    const rec = state.wx[id];
    const failed = rec && (!rec.days || !rec.days.length) && !state.wxLoading && !state.wxInflight.has(id);
    host.innerHTML = '<p class="wx-wait">' + (failed ? "Forecast unavailable right now." : "Loading forecast\u2026") + "</p>";
    return;
  }
  const wk = weekendDates();
  const four = days.slice(0, 4);
  const anyWeekend = four.some(function (d) { return d.date === wk.sat || d.date === wk.sun; });
  host.innerHTML = '<div class="cw-head"><span>4-day forecast</span></div>' +
    '<div class="cw-grid">' + four.map(function (d) { return cwTile(d, wk); }).join("") + "</div>" +
    '<p class="cw-key">High, low, and chance of precipitation.' + (anyWeekend ? " The outlined days are the weekend." : "") + "</p>" +
    '<button type="button" class="cw-seven" data-select="' + esc(id) + '" data-scroll="1">See 7-day forecast <span aria-hidden="true">\u2192</span></button>';
}

function fillExpandedWx() {
  document.querySelectorAll(".rcard.is-expanded, .ncard.is-expanded").forEach(function (card) { renderCardWx(card.dataset.resortRow); });
}

function onCardExpanded(id) {
  renderCardWx(id);
  ensureResortWeather(id);
}

/* ---------- Favorites ---------- */

function loadFavs() {
  try {
    const raw = localStorage.getItem(FAV_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    if (Array.isArray(arr)) arr.forEach(function (id) { if (typeof id === "string") state.fav.add(id); });
  } catch (err) { /* ignore */ }
}

function saveFavs() {
  try { localStorage.setItem(FAV_KEY, JSON.stringify(Array.from(state.fav))); } catch (err) { /* ignore */ }
}

function favButton(resort, extra) {
  const on = state.fav.has(resort.id);
  return '<button type="button" class="fav-btn' + (extra ? " " + extra : "") + (on ? " is-on" : "") + '" data-fav="' + esc(resort.id) +
    '" aria-pressed="' + (on ? "true" : "false") + '" aria-label="Favorite ' + esc(resort.name) + '">' + STAR_SVG + "</button>";
}

function shareButton(resort) {
  return '<button type="button" class="share-btn" data-share="' + esc(resort.id) + '" aria-label="Share link to ' + esc(resort.name) + '">' + SHARE_SVG + "<span>Share</span></button>";
}

function syncFavUi() {
  let n = 0;
  state.fav.forEach(function (id) { if (state.resorts.some(function (r) { return r.id === id; })) n += 1; });
  const c = $("fav-count");
  if (c) c.textContent = n ? String(n) : "";
  const empty = $("empty");
  if (empty) {
    empty.textContent = state.favOnly && n === 0
      ? "No favorites yet. Tap the star on any mountain to add it to My mountains."
      : "No mountains match these filters. Widen the drive time or clear Open only.";
  }
}

function toggleFav(id) {
  const r = anyResort(id);
  if (!r) return;
  const on = !state.fav.has(id);
  if (on) state.fav.add(id); else state.fav.delete(id);
  saveFavs();
  document.querySelectorAll('[data-fav="' + id + '"]').forEach(function (b) {
    b.classList.toggle("is-on", on);
    b.setAttribute("aria-pressed", on ? "true" : "false");
  });
  syncFavUi();
  renderWeekend();
  if (state.favOnly) renderLists();
  if (state.nordicFavOnly) renderNordic();
  showToast(on ? "Added " + r.name + " to " + (r.type === "nordic" ? "My centers" : "My mountains") : "Removed " + r.name + " from " + (r.type === "nordic" ? "My centers" : "My mountains"));
}

/* ---------- Share ---------- */

let toastTimer = null;
function showToast(text) {
  const el = $("toast");
  if (!el) return;
  el.textContent = text;
  el.classList.add("is-on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { el.classList.remove("is-on"); }, 2600);
}

function shareUrl(id) {
  return location.origin + location.pathname + "#resort-" + id;
}

async function copyText(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (err) { /* fall through */ }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch (err) {
    return false;
  }
}

async function shareResort(id) {
  const r = anyResort(id);
  if (!r) return;
  const url = shareUrl(id);
  const nordicShare = r.type === "nordic";
  const title = r.name + " \u00b7 Indy Pass NE " + (nordicShare ? "Nordic" : "ski") + " report";
  const text = nordicShare
    ? r.name + " (Nordic): " + nordicKey(r).toLowerCase() + ", " + formatMi(r.driveMiles) + " mi from " + originShort() + "."
    : r.open
    ? r.name + ": " + (r.trailsOpen == null ? "open" : r.trailsOpen + " of " + r.trailsTotal + " trails open") + ", " + formatMi(r.driveMiles) + " mi from " + originShort() + "."
    : r.name + " is closed right now.";
  if (navigator.share) {
    try {
      await navigator.share({ title: title, text: text, url: url });
      return;
    } catch (err) {
      if (err && err.name === "AbortError") return;
    }
  }
  const ok = await copyText(url);
  showToast(ok ? "Link copied for " + r.name : "Copy this link: " + url);
}

/* ---------- Freshness badge ---------- */

function nyInstant(y, m, d, h, mi) {
  const fmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" });
  const offsetAt = function (ts) {
    const p = {};
    fmt.formatToParts(new Date(ts)).forEach(function (x) { if (x.type !== "literal") p[x.type] = Number(x.value); });
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - ts;
  };
  const guess = Date.UTC(y, m - 1, d, h, mi);
  const t = guess - offsetAt(guess);
  return guess - offsetAt(t);
}

function reportInstant(data) {
  const iso = String(data.reportDate || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  let h = 12;
  let mi = 0;
  const m = /(\d{1,2}):(\d{2})\s*(AM|PM)/i.exec(String(data.asOf || ""));
  if (m) {
    h = Number(m[1]) % 12 + (/pm/i.test(m[3]) ? 12 : 0);
    mi = Number(m[2]);
  }
  return nyInstant(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)), Number(iso.slice(8, 10)), h, mi);
}

function ageText(ms) {
  const mins = Math.max(0, Math.round(ms / 60000));
  if (mins < 2) return "just now";
  if (mins < 60) return mins + " min ago";
  const hours = Math.floor(mins / 60);
  if (hours < 48) return hours + (hours === 1 ? " hour ago" : " hours ago");
  const days = Math.floor(hours / 24);
  return days + " days ago";
}

function renderFreshness() {
  const el = $("fresh");
  if (!el || !state.reportTs) return;
  const ms = Date.now() - state.reportTs;
  const level = ms < 24 * 3600000 ? "green" : ms < 4 * 24 * 3600000 ? "amber" : "red";
  const age = ageText(ms);
  const sig = level + "|" + age;
  if (el.dataset.sig === sig) return;
  el.dataset.sig = sig;
  el.className = "fresh fresh-" + level;
  el.innerHTML = '<span class="fresh-dot" aria-hidden="true"></span><span class="fresh-text"><span class="fresh-lead">Updated</span> <span class="fresh-age">' + esc(age) + "</span></span>";
  const d = state.data;
  el.title = "Snow report from " + formatReportDate(d.reportDate) + (d.asOf ? ", " + d.asOf : "");
}

function setupFreshness(data) {
  state.reportTs = reportInstant(data);
  renderFreshness();
  setInterval(renderFreshness, 60000);
}

/* ---------- Best mountain summary ---------- */

function syncBestMore() {
  const sec = $("best");
  const btn = $("best-more");
  if (sec) sec.classList.toggle("is-more", state.bestMore);
  if (btn) {
    btn.setAttribute("aria-expanded", state.bestMore ? "true" : "false");
    btn.textContent = state.bestMore ? "Show less" : "Read more";
  }
}

function renderBestShort() {
  const el = $("best-short");
  if (!el) return;
  const best = state.resorts.find(function (r) { return r.open; });
  if (!best) {
    el.textContent = "";
    return;
  }
  const bits = [];
  if (best.trailsOpen != null) {
    bits.push(best.trailsOpen + " of " + best.trailsTotal + " trails" + (best.liftsOpen != null ? " and " + best.liftsOpen + " of " + best.liftsTotal + " lifts" : "") + " open" + (best.percentOpen != null ? " (" + best.percentOpen + "%)" : ""));
  }
  if (best.base) bits.push(best.base + " base");
  if (best.surface && best.surface !== "\u2014") bits.push(String(best.surface).toLowerCase());
  el.textContent = bits.join(", ") + ". " + formatMi(best.driveMiles) + " mi \u00b7 " + shortDur(best.driveMinutes) + " from " + originShort() + ".";
  syncBestMore();
}

/* ---------- Jump menu, back to top, sticky measurements ---------- */

function updateStickyVars() {
  const root = document.documentElement;
  const bar = document.querySelector(".appbar");
  const jump = $("jump");
  root.style.setProperty("--appbar-h", (bar ? bar.getBoundingClientRect().height : 56) + "px");
  root.style.setProperty("--jump-h", (jump ? jump.getBoundingClientRect().height : 46) + "px");
}

function jumpTo(key) {
  const el = $(JUMP_IDS[key] || key);
  if (!el) return;
  const top = el.getBoundingClientRect().top + window.scrollY - headerOffset() + 4;
  window.scrollTo({ top: Math.max(0, top), behavior: reducedMotion() ? "auto" : "smooth" });
  const h = el.querySelector("h2");
  if (h) {
    h.setAttribute("tabindex", "-1");
    h.focus({ preventScroll: true });
  }
}

function showOpenToday() {
  state.state = "ALL";
  state.openOnly = true;
  state.maxMin = null;
  state.favOnly = false;
  const all = document.querySelector('input[name="state"][value="ALL"]');
  if (all) all.checked = true;
  $("open-only").checked = true;
  $("max-drive").value = "";
  $("fav-only").checked = false;
  renderLists();
  jumpTo("compare");
}

let lastJump = null;
let scrollTick = false;
function updateScrollUi() {
  scrollTick = false;
  const y = window.scrollY;
  const bt = $("back-top");
  if (bt) bt.hidden = y < 700;
  const line = headerOffset() + 40;
  let current = null;
  JUMP_ORDER.forEach(function (k) {
    const el = $(JUMP_IDS[k]);
    if (el && el.getBoundingClientRect().top <= line) current = k;
  });
  if (current !== lastJump) {
    lastJump = current;
    const nav = $("jump");
    document.querySelectorAll("#jump a").forEach(function (a) {
      const on = a.dataset.jump === current;
      if (on) {
        a.setAttribute("aria-current", "location");
        if (nav && nav.scrollWidth > nav.clientWidth) nav.scrollLeft = Math.max(0, a.offsetLeft - 24);
      } else {
        a.removeAttribute("aria-current");
      }
    });
  }
  const pin = $("filters-pin");
  if (pin) {
    const stuck = Math.abs(pin.getBoundingClientRect().top - stickyTop()) < 1.5 && y > 0;
    pin.classList.toggle("is-stuck", stuck);
  }
}

function bindEnhancements() {
  document.body.addEventListener("click", function (event) {
    const fav = event.target.closest("[data-fav]");
    if (fav) { toggleFav(fav.dataset.fav); return; }
    const share = event.target.closest("[data-share]");
    if (share) { shareResort(share.dataset.share); return; }
    const act = event.target.closest("[data-action]");
    if (act) {
      if (act.dataset.action === "open-today") showOpenToday();
      return;
    }
    const jump = event.target.closest("[data-jump]");
    if (jump) {
      event.preventDefault();
      jumpTo(jump.dataset.jump);
    }
  });
  $("fav-only").addEventListener("change", function (event) {
    state.favOnly = event.target.checked;
    renderLists();
  });
  $("weekend-toggle").addEventListener("click", function () {
    state.weekendAll = !state.weekendAll;
    renderWeekend();
  });
  $("best-more").addEventListener("click", function () {
    state.bestMore = !state.bestMore;
    syncBestMore();
  });
  $("back-top").addEventListener("click", function () {
    window.scrollTo({ top: 0, behavior: reducedMotion() ? "auto" : "smooth" });
    const brand = document.querySelector(".brand");
    if (brand) brand.focus({ preventScroll: true });
  });
  const onScroll = function () {
    if (scrollTick) return;
    scrollTick = true;
    requestAnimationFrame(updateScrollUi);
  };
  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("resize", function () {
    updateStickyVars();
    onScroll();
  });
  updateStickyVars();
  if (window.ResizeObserver) {
    const ro = new ResizeObserver(updateStickyVars);
    const bar = document.querySelector(".appbar");
    if (bar) ro.observe(bar);
    if ($("jump")) ro.observe($("jump"));
  }
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(updateStickyVars);
  onScroll();
}


/* ======================================================================
   Cross-country / Nordic centers (kept apart from the alpine ranking)
   ====================================================================== */

const NORDIC_PREVIEW = 4;
const TRACKS_SVG = '<svg class="tracks-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 21L10.4 3M15 21l3.4-18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><path d="M8.4 15.5h5.4M9.4 10h5.4M10.4 4.8h5.4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" opacity=".75"/></svg>';

Object.assign(state, {
  nordic: [],
  nordicOpenOnly: false,
  nordicFavOnly: false,
  nordicSort: "open",
  nordicExpanded: new Set(),
  nordicWeekAll: false,
});

function isNordic(id) {
  return state.nordic.some(function (r) { return r.id === id; });
}

function anyResort(id) {
  return state.resorts.find(function (x) { return x.id === id; }) || state.nordic.find(function (x) { return x.id === id; }) || null;
}

function nordicRank(r) {
  if (r.open) return 0;
  if (r.openingSoon) return 1;
  return r.status === "No report" ? 3 : 2;
}

function nordicSorted() {
  const list = state.nordic.slice();
  list.sort(function (a, b) {
    if (state.nordicSort === "drive") return a.driveMinutes - b.driveMinutes || a.name.localeCompare(b.name);
    return nordicRank(a) - nordicRank(b) || (b.kmOpen || 0) - (a.kmOpen || 0) || a.driveMinutes - b.driveMinutes;
  });
  return list;
}

function nordicFiltered() {
  return nordicSorted().filter(function (r) {
    if (state.nordicOpenOnly && !(r.open || r.openingSoon)) return false;
    if (state.nordicFavOnly && !state.fav.has(r.id)) return false;
    return true;
  });
}

function fmtKm(n) {
  if (n == null) return "";
  return (Math.round(n * 10) / 10).toString().replace(/\.0$/, "");
}

function nordicBadge(r) {
  const tag = '<span class="ntag">' + TRACKS_SVG + "Nordic</span>";
  let st;
  if (r.open) st = '<span class="badge badge-open">Open</span>';
  else if (r.status === "No report") st = '<span class="badge badge-noreport">No report</span>';
  else st = '<span class="badge badge-closed">Closed</span>';
  const soon = !r.open && r.openingSoon ? ' <span class="badge badge-soon">Opening soon</span>' : "";
  return tag + st + soon;
}

function nordicKey(r) {
  const total = r.kmTotal == null ? "" : fmtKm(r.kmTotal) + " km of trails";
  if (r.open) return (r.kmOpen == null ? "Open" : fmtKm(r.kmOpen) + " km open") + (r.kmTotal == null ? "" : " of " + fmtKm(r.kmTotal) + " km");
  if (r.status === "No report") return "No current report" + (total ? " \u00b7 " + total : "");
  return (r.openingSoon ? "Opening soon" : "Closed") + (total ? " \u00b7 " + total : "");
}

function reportAgeText(iso) {
  if (!iso) return "";
  const today = weekendDates().today;
  const days = Math.round((calendarDate(today) - calendarDate(iso)) / 86400000);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 21) return days + " days ago";
  return "last season";
}

function shortDay(iso) {
  const l = dayLabels(iso);
  return l.wd + " " + l.md + (iso.slice(0, 4) !== weekendDates().today.slice(0, 4) ? "/" + iso.slice(2, 4) : "");
}

function nordicStat(label, value) {
  return '<div><dt>' + esc(label) + "</dt><dd>" + esc(value == null || value === "" ? "\u2014" : value) + "</dd></div>";
}

function nordicCard(r) {
  const expanded = state.nordicExpanded.has(r.id);
  const panelId = "ncard-panel-" + r.id;
  const report = safeUrl(r.reportUrl);
  const site = safeUrl(r.siteUrl);
  const kmLine = r.kmTotal == null ? null : (r.kmOpen == null ? "unknown" : fmtKm(r.kmOpen)) + " of " + fmtKm(r.kmTotal) + " km";
  const groomed = r.lastGroomed ? shortDay(r.lastGroomed) : null;
  const rep = r.reportDate ? shortDay(r.reportDate) + " (" + reportAgeText(r.reportDate) + ")" + (r.reportSource ? ", " + r.reportSource : "") : null;
  const cls = "ncard " + (r.open ? "is-open" : "is-closed") + (expanded ? " is-expanded" : "");
  return '<article class="' + cls + '" data-resort-row="' + esc(r.id) + '" data-nordic="1">' +
    favButton(r) +
    '<button type="button" class="rcard-summary ncard-summary" data-nexpand="' + esc(r.id) + '" aria-expanded="' + (expanded ? "true" : "false") + '" aria-controls="' + esc(panelId) + '">' +
    '<span class="rcard-sum-top">' + nordicBadge(r) + "</span>" +
    '<span class="rcard-sum-name">' + esc(r.name) + ' <span class="rcard-sum-state">(' + esc(r.state) + ")</span></span>" +
    '<span class="rcard-sum-meta"><span class="rcard-sum-key' + (r.open ? "" : " is-quiet") + '">' + esc(nordicKey(r)) + "</span>" +
    '<span class="rcard-sum-drive">' + esc(formatMi(r.driveMiles)) + " mi \u00b7 " + esc(shortDur(r.driveMinutes)) + "</span></span>" +
    '<svg class="chev" viewBox="0 0 20 20" aria-hidden="true"><path d="M5 8l5 5 5-5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
    "</button>" +
    '<div class="rcard-panel" id="' + esc(panelId) + '"><div class="rcard-panel-inner">' +
    '<p class="sub rcard-loc">' + esc(r.town) + ", " + esc(r.state) + " \u00b7 cross-country skiing</p>" +
    "<dl>" +
    nordicStat("Trails open", kmLine) +
    nordicStat("Surface", r.surface) +
    nordicStat("Base", r.base) +
    nordicStat("Recent snow", r.recentSnow) +
    nordicStat("Last groomed", groomed) +
    nordicStat("Trail network", r.trailsTotal == null ? null : r.trailsTotal + " trails" + (r.kmTotal == null ? "" : ", " + fmtKm(r.kmTotal) + " km") + (r.night ? ", night skiing" : "")) +
    nordicStat("Drive from " + originShort(), formatMi(r.driveMiles) + " mi \u00b7 " + shortDur(r.driveMinutes)) +
    nordicStat("Latest report", rep) +
    "</dl>" +
    (r.opening && !r.open ? '<p class="nopen"><strong>Opening:</strong> ' + esc(r.opening) + "</p>" : "") +
    (r.latest ? '<p class="nlatest">' + esc(r.latest) + "</p>" : "") +
    '<div class="rcard-wx" data-wx-for="' + esc(r.id) + '"></div>' +
    '<div class="row-links">' +
    (report ? '<a href="' + esc(report) + '" target="_blank" rel="noopener noreferrer">Trail report</a>' : "") +
    trailMapLink(r) +
    (site ? '<a href="' + esc(site) + '" target="_blank" rel="noopener noreferrer">Website</a>' : "") +
    '<a href="' + esc(directionsUrl(r)) + '" target="_blank" rel="noopener noreferrer">Directions</a>' +
    shareButton(r) +
    "</div></div></div></article>";
}

function renderNordicStats() {
  const host = $("nordic-stats");
  if (!host) return;
  const open = state.nordic.filter(function (r) { return r.open; });
  const soon = state.nordic.filter(function (r) { return !r.open && r.openingSoon; });
  const km = open.reduce(function (s, r) { return s + (r.kmOpen || 0); }, 0);
  host.innerHTML = '<div class="nstat"><strong>' + open.length + "</strong><span>open now</span></div>" +
    '<div class="nstat"><strong>' + soon.length + "</strong><span>opening soon</span></div>" +
    '<div class="nstat"><strong>' + esc(fmtKm(km) || "0") + '</strong><span>km open in total</span></div>' +
    '<div class="nstat"><strong>' + state.nordic.length + "</strong><span>Indy Nordic centers</span></div>";
}

function renderNordic() {
  const host = $("nordic-cards");
  if (!host || !state.data) return;
  const rows = nordicFiltered();
  $("nordic-count").textContent = "Showing " + rows.length + " of " + state.nordic.length + " Nordic centers";
  const empty = $("nordic-empty");
  empty.hidden = rows.length > 0;
  empty.textContent = state.nordicFavOnly && !state.fav.size
    ? "No favorites yet. Tap the star on any Nordic center to add it to My centers."
    : "No Nordic centers match. Clear Open or opening soon, or My centers.";
  host.innerHTML = rows.map(nordicCard).join("");
  renderNordicStats();
  renderNordicWeekend();
  fillExpandedWx();
}

function renderNordicWeekend() {
  const list = $("nwk-list");
  if (!list || !state.data) return;
  const wk = weekendDates();
  const sat = dayLabels(wk.sat);
  const sun = dayLabels(wk.sun);
  $("nwk-heading").textContent = (wk.next ? "Next weekend" : "This weekend") + " at the Nordic centers";
  const rows = nordicSorted();
  list.innerHTML = rows.map(function (r, i) {
    const cls = r.open ? "wk-great" : r.openingSoon ? "wk-fair" : "wk-pending";
    const label = r.open ? "Open" : r.openingSoon ? "Opening soon" : r.status === "No report" ? "No report" : "Closed";
    const hidden = i >= NORDIC_PREVIEW && !state.nordicWeekAll ? " hidden" : "";
    return '<li class="wk-row nwk-row"' + hidden + '><a class="wk-link nwk-link" href="#resort-' + esc(r.id) + '" data-goto-resort="' + esc(r.id) + '">' +
      '<span class="wk-rank nwk-rank">' + TRACKS_SVG + "</span>" +
      '<span class="wk-name">' + esc(r.name) + ' <span class="wk-st">(' + esc(r.state) + ")</span></span>" +
      '<span class="wk-verdict ' + cls + '">' + esc(label) + "</span>" +
      '<span class="wk-days">' + wkDayHtml("Sat " + sat.md, dayFor(r.id, wk.sat)) + wkDayHtml("Sun " + sun.md, dayFor(r.id, wk.sun)) + "</span>" +
      '<span class="wk-drive">' + esc(formatMi(r.driveMiles)) + " mi \u00b7 " + esc(shortDur(r.driveMinutes)) + "</span>" +
      '<span class="wk-go" aria-hidden="true"><svg viewBox="0 0 20 20"><path d="M8 5l5 5-5 5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></span>' +
      '<span class="sr">View ' + esc(r.name) + " details</span></a></li>";
  }).join("");
  const toggle = $("nwk-toggle");
  toggle.hidden = rows.length <= NORDIC_PREVIEW;
  toggle.setAttribute("aria-expanded", state.nordicWeekAll ? "true" : "false");
  toggle.textContent = state.nordicWeekAll ? "Show fewer" : "Show all " + rows.length + " Nordic centers";
}

function toggleNordicCard(id) {
  if (state.nordicExpanded.has(id)) state.nordicExpanded.delete(id);
  else state.nordicExpanded.add(id);
  const open = state.nordicExpanded.has(id);
  const card = document.querySelector('.ncard[data-resort-row="' + CSS.escape(id) + '"]');
  if (!card) return;
  card.classList.toggle("is-expanded", open);
  const b = card.querySelector(".ncard-summary");
  if (b) b.setAttribute("aria-expanded", open ? "true" : "false");
  if (open) onCardExpanded(id);
}

function goToNordic(id, updateHash) {
  const r = state.nordic.find(function (x) { return x.id === id; });
  if (!r) return false;
  if (!nordicFiltered().some(function (x) { return x.id === id; })) {
    state.nordicOpenOnly = false;
    state.nordicFavOnly = false;
    $("nordic-open-only").checked = false;
    $("nordic-fav-only").checked = false;
  }
  state.nordicExpanded.add(id);
  renderNordic();
  onCardExpanded(id);
  const target = document.querySelector('.ncard[data-resort-row="' + CSS.escape(id) + '"]');
  if (!target) return false;
  if (updateHash !== false) {
    const want = "#resort-" + id;
    if (location.hash !== want) history.replaceState(null, "", want);
  }
  const place = function (smooth) {
    const el = document.querySelector('.ncard[data-resort-row="' + CSS.escape(id) + '"]');
    if (!el) return;
    const top = el.getBoundingClientRect().top + window.scrollY - headerOffset();
    window.scrollTo({ top: Math.max(0, top), behavior: smooth && !reducedMotion() ? "smooth" : "auto" });
  };
  const settle = function () {
    const el = document.querySelector('.ncard[data-resort-row="' + CSS.escape(id) + '"]');
    if (!el) return;
    const off = el.getBoundingClientRect().top - headerOffset();
    if (Math.abs(off) > 6) place(false);
  };
  requestAnimationFrame(function () {
    place(true);
    setTimeout(settle, 900);
    setTimeout(settle, 2200);
    flashTarget(target);
    const f = target.querySelector(".ncard-summary");
    if (f) f.focus({ preventScroll: true });
  });
  return true;
}

function bindNordic() {
  document.body.addEventListener("click", function (event) {
    const ex = event.target.closest("[data-nexpand]");
    if (ex) toggleNordicCard(ex.dataset.nexpand);
  });
  $("nordic-open-only").addEventListener("change", function (e) { state.nordicOpenOnly = e.target.checked; renderNordic(); });
  $("nordic-fav-only").addEventListener("change", function (e) { state.nordicFavOnly = e.target.checked; renderNordic(); });
  $("nordic-sort").addEventListener("change", function (e) { state.nordicSort = e.target.value; renderNordic(); });
  $("nwk-toggle").addEventListener("click", function () { state.nordicWeekAll = !state.nordicWeekAll; renderNordicWeekend(); });
  $("nordic-expand-all").addEventListener("click", function () {
    const ids = nordicFiltered().map(function (r) { return r.id; });
    const all = ids.length > 0 && ids.every(function (id) { return state.nordicExpanded.has(id); });
    ids.forEach(function (id) { if (all) state.nordicExpanded.delete(id); else state.nordicExpanded.add(id); });
    $("nordic-expand-all").textContent = all ? "Expand all" : "Collapse all";
    renderNordic();
    if (!all) ids.slice(0, 6).forEach(function (id) { ensureResortWeather(id); });
  });
}


init();
