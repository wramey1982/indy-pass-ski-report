/* Offline support for the Indy Pass NE report.
   Network first for everything, so a new deploy is picked up on the next load.
   Bump VERSION on each deploy to clear the old app shell cache. */
var VERSION = "2026-12-13.3";
var SHELL = "indy-shell-" + VERSION;
var DATA = "indy-data-v1";
var WX = "indy-wx-v1";
var ASSETS = ["./", "index.html", "styles.css", "app.js", "extras.js", "manifest.webmanifest", "data/snow-report.json"];

self.addEventListener("install", function (event) {
  event.waitUntil(caches.open(SHELL).then(function (cache) {
    return Promise.all(ASSETS.map(function (a) {
      return fetch(new Request(a, { cache: "reload" })).then(function (res) {
        if (res.ok) return cache.put(keyFor(new URL(a, self.registration.scope)), res);
      }).catch(function () {});
    }));
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener("activate", function (event) {
  event.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k.indexOf("indy-shell-") === 0 && k !== SHELL; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

function keyFor(url) {
  var path = url.pathname;
  var scope = new URL(self.registration.scope).pathname;
  if (path === scope || path === scope + "index.html") path = scope;
  return url.origin + path;
}

function sameOrigin(req, url, cacheName, mark) {
  var key = keyFor(url);
  return fetch(url.origin + url.pathname + url.search, { cache: "no-cache", credentials: "same-origin" }).then(function (res) {
    if (res && res.ok) {
      var copy = res.clone();
      caches.open(cacheName).then(function (c) { c.put(key, copy); });
    }
    return res;
  }).catch(function () {
    return caches.open(cacheName).then(function (c) { return c.match(key); }).then(function (hit) {
      if (!hit && cacheName !== SHELL) return caches.open(SHELL).then(function (c) { return c.match(key); });
      return hit;
    }).then(function (hit) {
      if (!hit) return Response.error();
      if (!mark) return hit;
      return hit.blob().then(function (b) { return new Response(b, { status: 200, headers: { "Content-Type": "application/json", "X-Indy-Cache": "1" } }); });
    });
  });
}

function crossOrigin(req) {
  return fetch(req).then(function (res) {
    if (res && res.ok) {
      var copy = res.clone();
      caches.open(WX).then(function (c) { c.put(req.url, copy); });
    }
    return res;
  }).catch(function () {
    return caches.open(WX).then(function (c) { return c.match(req.url); }).then(function (hit) { return hit || Response.error(); });
  });
}

self.addEventListener("fetch", function (event) {
  var req = event.request;
  if (req.method !== "GET") return;
  var url = new URL(req.url);
  if (url.origin === self.location.origin) {
    if (url.pathname.slice(-6) === "/sw.js") return;
    if (/\/data\/snow-report\.json$/.test(url.pathname)) { event.respondWith(sameOrigin(req, url, DATA, true)); return; }
    event.respondWith(sameOrigin(req, url, SHELL, false));
    return;
  }
  if (url.hostname === "api.weather.gov" || url.hostname === "api.open-meteo.com") event.respondWith(crossOrigin(req));
});
