// 찐컷 앱 화면 (2026-12-02 1차). 열쇠·방 이름·내부 경로를 여기 넣지 않는다 — 방과 글은 로그인 뒤 DB에서만 온다.
// 화면에 넣는 글은 전부 textContent 로만 넣는다(받은 글을 HTML 로 풀지 않는다).
(() => {
  const cfg = window.ZZ_APP || {};
  const $ = (id) => document.getElementById(id);
  const show = (id, on) => $(id).classList.toggle("hide", !on);
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };

  if (!cfg.url || !cfg.key) { show("v-login", true); $("err").textContent = "설정(config.js)이 비었어 — 화면을 못 연다"; $("login").querySelector("button").disabled = true; return; }
  const db = window.supabase.createClient(cfg.url, cfg.key);
  const POLL_MS = 3000, BEAT_OLD_MS = 120000, BUCKET = "zz-app";
  let room = null, timer = null, seen = new Set(), waitingAsk = new Set(), uid = null;
  // 2차(12/3): 받는 이 — null 이면 할 일 표(일꾼), 아니면 켜진 클로드 창 이름. 방마다 따로 기억한다
  let wins = [], target = null; const targetOf = {};

  const fmt = (iso) => new Date(iso).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" });
  const days = (d) => d ? Math.floor((Date.now() - new Date(d).getTime()) / 86400000) + "일째" : "";

  async function route() {
    const { data } = await db.auth.getSession();
    uid = data.session ? data.session.user.id : null;
    const inRoom = !!uid && !!room;
    show("v-login", !uid); show("v-home", !!uid && !room); show("v-room", inRoom); show("composer", inRoom);
    show("out", !!uid && !room); show("back", inRoom);
    $("title").textContent = inRoom ? room.title : "찐컷";
    clearInterval(timer);
    if (!uid) return;
    if (inRoom) { seen = new Set(); target = targetOf[room.id] || null; $("thread").replaceChildren(); await loadThread(); timer = setInterval(tick, POLL_MS); }
    else { await loadHome(); timer = setInterval(loadBeat, 30000); }
    loadBeat();
  }

  async function loadHome() {
    const [rooms, board] = await Promise.all([
      db.from("zz_app_rooms").select("id,title,folder,sort").order("sort"),
      db.from("zz_app_board").select("kind,title,since,biz,sort").order("sort").limit(7),
    ]);
    const box = $("rooms"); box.replaceChildren();
    if (rooms.error || !rooms.data.length) { box.append(el("div", "card", "방을 못 불렀어 — 이 계정은 주인이 아니거나 연결이 끊겼어")); }
    for (const r of rooms.data || []) {
      const c = el("div", "card room"); c.append(el("span", "", r.title), el("span", "", "›"));
      c.addEventListener("click", () => { room = r; history.pushState({ room: r.id }, ""); route(); }); box.append(c);   // 폰 뒤로 가기가 앱을 닫지 않고 방 목록으로 오게 한 칸 쌓는다
    }
    const b = $("board"); b.replaceChildren();
    for (const i of board.data || []) {
      const c = el("div", "card"); const t = el("span", "tag " + i.kind, i.kind);
      c.append(t, document.createTextNode(i.title), el("small", "", [days(i.since), i.biz].filter(Boolean).join(" · ")));
      b.append(c);
    }
    if (!(board.data || []).length) b.append(el("div", "card", "정할 것이 아직 안 올라왔어 (PC 일꾼이 올린다)"));
  }

  async function loadBeat() {
    const { data } = await db.from("zz_app_heartbeat").select("*").eq("id", 1).maybeSingle();
    const old = !data || Date.now() - new Date(data.at).getTime() > BEAT_OLD_MS;
    wins = old || !data || !Array.isArray(data.windows) ? [] : data.windows;   // 일꾼이 꺼져 있으면 창 목록도 못 믿는다
    if (room) chips();
    $("beat").style.display = old ? "block" : "none";
    if (old) $("beat").textContent = data ? "PC 일꾼 꺼짐 — 마지막 응답 " + fmt(data.at) + ". 글은 쌓였다가 켜지면 처리돼" : "PC 일꾼 상태를 못 읽었어";
  }

  // 받는 이 칩 줄 — 이 방 폴더에 켜진 창만. 고른 창이 사라지면 할 일 표로 돌리고 알린다(몰래 안 돌린다)
  function roomWins() {
    if (!room) return [];
    return wins.filter((w) => room.folder === "자동" || w.folder === room.folder);
  }
  function chips() {
    const box = $("chips"); box.replaceChildren();
    const list = roomWins();
    if (target && !list.some((w) => w.name === target)) { $("state").textContent = target + " 창이 닫혀서 할 일 표로 돌렸어"; target = null; targetOf[room.id] = null; }
    const add = (name, label, sub) => {
      const b = el("button", "chip" + (target === name ? " on" : ""), label); b.type = "button";
      if (sub) b.append(el("small", "", sub));
      b.addEventListener("click", () => { target = name; targetOf[room.id] = name; chips(); });
      box.append(b);
    };
    add(null, "할 일 표");
    for (const w of list) add(w.name, w.name, [w.job, w.busy ? "작업 중" : ""].filter(Boolean).join(" · "));
    $("text").placeholder = target ? target + " 창에 시킬 일을 적어" : "지시나 물음을 적어";
  }

  function draw(m) {
    if (seen.has(m.id + ":" + m.status)) return;
    let node = document.getElementById("m" + m.id);
    if (!node) { node = el("div", "msg " + (m.role === "bot" ? "bot" : "me") + (m.from_window ? " win" : "")); node.id = "m" + m.id; $("thread").append(node); }
    node.replaceChildren(document.createTextNode((m.kind === "photo" && !m.file_path ? "[사진] " : "") + m.body));
    if (m.from_window) node.prepend(el("b", "who", m.from_window));
    if (m.kind === "photo" && m.file_path) showPhoto(node, m.file_path);
    const mark = m.role === "bot" ? "" : ({ "새것": m.to_window ? "보냄 → " + m.to_window : "보냄", "처리중": "PC가 보는 중", "끝": "✅ " + (m.note || ""), "못함": "⚠️ " + (m.note || "") }[m.status] || "");
    node.append(el("small", "", [fmt(m.created_at), m.private ? "사적" : "", mark].filter(Boolean).join(" · ")));
    seen.add(m.id + ":" + m.status);
    if (m.role === "bot" && waitingAsk.has(m.parent)) { waitingAsk.delete(m.parent); say(m.body); }
  }

  // 사진 보이기(12/3 준범 「PC에서도 보게」) — 비공개 저장통이라 1시간짜리 서명 주소로만 연다
  const photoUrl = new Map();
  async function showPhoto(node, path) {
    const img = el("img", "photo"); img.alt = "사진"; node.prepend(img);
    if (!photoUrl.has(path)) {
      const { data } = await db.storage.from("zz-app").createSignedUrl(path, 3600);
      if (data && data.signedUrl) photoUrl.set(path, data.signedUrl);
    }
    if (photoUrl.has(path)) { img.src = photoUrl.get(path); img.addEventListener("click", () => window.open(photoUrl.get(path), "_blank")); }
    else img.replaceWith(document.createTextNode("[사진 — 못 불러옴] "));
  }

  async function loadThread() {
    const { data, error } = await db.from("zz_app_messages").select("*").eq("room", room.id).order("id", { ascending: false }).limit(60);
    if (error) { $("state").textContent = "못 불렀어"; return; }
    const rows = data.slice().reverse();
    const kids = (id) => rows.filter((r) => r.parent === id);
    for (const m of rows.filter((r) => !r.parent)) { draw(m); kids(m.id).forEach(draw); }
    $("v-room").scrollTop = $("v-room").scrollHeight;
  }
  async function tick() { if (document.visibilityState === "visible" && room) { const before = seen.size; await loadThread(); if (seen.size !== before) loadBeat(); } }

  async function post(kind, body, filePath) {
    const row = { room: room.id, kind, body, private: $("private").checked, file_path: filePath || null };
    if (target) { row.to_window = target; if (kind === "ask") row.kind = "text"; }   // 창에 보내는 말은 물음 답이 아니라 지시
    const { data, error } = await db.from("zz_app_messages").insert(row).select().single();
    if (error) { $("state").textContent = "못 보냈어 — " + error.message.slice(0, 60); return null; }
    $("state").textContent = ""; draw(data); $("v-room").scrollTop = $("v-room").scrollHeight; return data;
  }

  async function send(kind) {
    const body = $("text").value.trim(); if (!body) return;
    $("text").value = "";
    const sent = await post(kind, body);
    if (sent && $("speak").checked && kind === "ask") waitingAsk.add(sent.id);
    if (!sent) $("text").value = body;
  }

  async function sendPhoto(file) {
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) { $("state").textContent = "사진은 10MB 까지야"; return; }
    $("state").textContent = "사진 올리는 중";
    const ext = (file.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "");
    const path = uid + "/" + Date.now() + "." + ext;
    const types = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", heic: "image/heic" };
    if (!types[ext]) { $("state").textContent = "jpg·png·webp·heic 사진만 돼"; return; }
    const up = await db.storage.from(BUCKET).upload(path, file, { contentType: file.type || types[ext], upsert: false });
    if (up.error) { $("state").textContent = "사진을 못 올렸어 — " + up.error.message.slice(0, 60); return; }
    await post("photo", $("text").value.trim(), path); $("text").value = "";
  }

  function say(text) {
    if (!("speechSynthesis" in window)) return;
    const u = new SpeechSynthesisUtterance(text.replace(/[✅⚠️📅📋🔒]/gu, "")); u.lang = "ko-KR"; speechSynthesis.cancel(); speechSynthesis.speak(u);
  }

  const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
  let rec = null;
  function mic() {
    if (!Rec) { $("state").textContent = "이 브라우저는 말 듣기가 안 돼 — 글로 적어 줘"; return; }
    if (rec) { rec.stop(); return; }
    rec = new Rec(); rec.lang = "ko-KR"; rec.interimResults = true;
    $("mic").classList.add("on"); $("state").textContent = "듣는 중 — 다시 누르면 끝";
    rec.onresult = (e) => { $("text").value = Array.from(e.results).map((r) => r[0].transcript).join(""); };
    rec.onerror = (e) => { $("state").textContent = "말을 못 들었어 (" + e.error + ")"; };
    rec.onend = () => { rec = null; $("mic").classList.remove("on"); if ($("text").value.trim()) { $("state").textContent = ""; send("ask"); } };
    rec.start();
  }

  $("login").addEventListener("submit", async (e) => {
    e.preventDefault(); $("err").textContent = "";
    const { error } = await db.auth.signInWithPassword({ email: $("email").value.trim(), password: $("pw").value });
    if (error) { $("err").textContent = "못 들어갔어 — 이메일이나 비밀번호를 봐 줘"; return; }
    $("pw").value = ""; route();
  });
  $("out").addEventListener("click", async () => { await db.auth.signOut(); room = null; route(); });
  $("back").addEventListener("click", () => { if (history.state && history.state.room) history.back(); else { room = null; route(); } });
  window.addEventListener("popstate", () => { if (room) { room = null; route(); } });   // 폰 뒤로 가기·화면 ← 둘 다 여기로
  $("send").addEventListener("click", () => send("text"));
  $("mic").addEventListener("click", mic);
  $("photo").addEventListener("click", () => $("file").click());
  $("file").addEventListener("change", (e) => { sendPhoto(e.target.files[0]); e.target.value = ""; });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && room) tick(); });
  db.auth.onAuthStateChange((event) => { if (event === "SIGNED_OUT") { room = null; route(); } });
  route();
})();

// 폰 「앱 설치」(홈 화면·앱 서랍에 찐컷 아이콘) — 캐시 없는 최소 워커
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
