// 찐컷 앱 — 폰에 「앱 설치」가 뜨게 하는 최소 서비스 워커. 아무것도 저장(캐시)하지 않는다 — 늘 새 화면·새 글.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== self.location.origin) return;   // Supabase 요청은 손대지 않음
  e.respondWith(fetch(e.request));
});
