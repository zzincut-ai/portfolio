// 찐컷 앱 — 폰에 「앱 설치」가 뜨게 하고, 일정 알림을 울리는 최소 서비스 워커. 아무것도 저장(캐시)하지 않는다 — 늘 새 화면·새 글.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== self.location.origin) return;   // Supabase 요청은 손대지 않음
  // 화면(index.html)은 늘 서버에 새것이 있나 물어본다 — 안 그러면 올린 뒤 10분쯤 옛 화면이 뜬다(12/30 「치우기는 안 보이는데」)
  e.respondWith(e.request.mode === "navigate" ? fetch(e.request.url, { cache: "no-cache", credentials: "same-origin" }).catch(() => fetch(e.request)) : fetch(e.request));
});

// 6차: PC 일꾼이 보낸 일정 알림 {t: 제목, b: 아래 줄, g: 이름표}. 손으로 치울 때까지 남는다
self.addEventListener("push", (e) => {
  let got = {};
  try { got = (e.data && e.data.json()) || {}; } catch (err) { /* 못 읽어도 울리기는 한다 */ }
  e.waitUntil(self.registration.showNotification(String(got.t || "찐컷 — 일정이 있어"), {
    body: String(got.b || ""), tag: String(got.g || "zz"), renotify: true, requireInteraction: true,
    vibrate: [400, 150, 400, 150, 600], icon: "../assets/logo/favicon-192.png", badge: "./badge-96.png", lang: "ko", data: { g: String(got.g || "") },
  }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    const open = list.find((c) => new URL(c.url).pathname.startsWith(new URL(self.registration.scope).pathname));
    const g = (e.notification.data && e.notification.data.g) || "";
    if (!open) return self.clients.openWindow(g === "card" || g === "grant" || g === "board" ? "./#" + g : g.startsWith("mail") ? "./#mail" : "./#cal=" + encodeURIComponent(g));   // 그 일정까지 바로 연다
    open.postMessage({ cal: 1, g });
    return open.focus();
  }));
});
