// 찐컷 앱 화면 (1차 2026-12-02 · 3차 12-08 화면 다시 짬: 폴더 → 켜진 창 → 그 창 대화).
// 열쇠·방 이름·내부 경로를 여기 넣지 않는다 — 방·창·글은 로그인 뒤 DB에서만 온다.
// 화면에 넣는 글은 전부 textContent 로만 넣는다(받은 글을 HTML 로 풀지 않는다).
(() => {
  const cfg = window.ZZ_APP || {};
  const $ = (id) => document.getElementById(id);
  const show = (id, on) => $(id).classList.toggle("hide", !on);
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };

  if (!cfg.url || !cfg.key) { show("v-login", true); $("err").textContent = "설정(config.js)이 비었어 — 화면을 못 연다"; $("login").querySelector("button").disabled = true; return; }
  const db = window.supabase.createClient(cfg.url, cfg.key);
  const TICK_MS = 3000, BEAT_OLD_MS = 120000, BUCKET = "zz-app", LONG = 700;
  let uid = null, tab = "wins", chat = null, timer = null, ticks = 0;
  let wins = [], tails = {}, rooms = [], pcOld = true, pcAt = null;
  let turns = [], msgs = [], drawn = "", waitingAsk = new Set(), spoken = new Set();
  const openFolders = new Set(JSON.parse(localStorage.getItem("zz_open") || "[]"));
  const opened = new Set();   // 「더 보기」로 펼친 말

  const fmt = (ms) => new Date(ms).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" });
  const days = (d) => d ? Math.floor((Date.now() - new Date(d).getTime()) / 86400000) + "일째" : "";
  const ago = (iso) => {
    if (!iso) return "";
    const m = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
    return m < 1 ? "방금" : m < 60 ? m + "분 전" : m < 1440 ? Math.floor(m / 60) + "시간 전" : Math.floor(m / 1440) + "일 전";
  };
  // 클로드 답의 마크다운 표시를 걷는다 — 굵게·코드 표시·제목 # · 표 줄(| a | b | → a · b, 구분 줄은 뺌)
  const plain = (t) => String(t || "").replace(/\*\*|`/g, "").replace(/^#{1,4}\s*/gm, "")
    .replace(/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*\n?/gm, "")
    .replace(/^\s*\|(.+)\|\s*$/gm, (_, row) => row.split("|").map((c) => c.trim()).filter(Boolean).join(" · "));
  const winOf = (name) => wins.find((w) => w.name === name);
  const label = (w) => (w.job || w.name).replace(/^「|」$/g, "");
  const WAIT_MS = 3 * 3600000;   // 클로드가 마지막으로 말하고 3시간 안일 때만 「네 답 기다림」 — 오래된 창까지 다 파랗게 뜨면 못 고른다
  const stateOf = (w) => { const t = tails[w.name]; return w.busy ? "busy" : (t && t.last_who === "claude" && Date.now() - new Date(t.at).getTime() < WAIT_MS ? "wait" : "idle"); };
  const stateText = { busy: "일하는 중", wait: "네 답 기다림", idle: "쉼" };
  const folderTitle = (f) => { const r = rooms.find((x) => x.folder === f); return r ? r.title : f; };

  // ── 화면 고르기 ──
  async function route() {
    const { data } = await db.auth.getSession();
    uid = data.session ? data.session.user.id : null;
    const inChat = !!uid && !!chat, home = !!uid && !chat;
    show("v-login", !uid); show("v-wins", home && tab === "wins"); show("v-rooms", home && tab === "rooms"); show("v-board", home && tab === "board");
    show("v-chat", inChat); show("composer", inChat); show("tabs", home); show("strip", inChat && chat.kind === "win");
    show("back", inChat); show("mark", !inChat); show("out", home); show("pc", home); show("sub", inChat && chat.kind === "win");
    document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === tab));
    clearInterval(timer);
    if (!uid) { $("title").textContent = "찐컷"; show("beat", false); return; }
    if (!rooms.length) { const r = await db.from("zz_app_rooms").select("id,title,folder,sort").order("sort"); rooms = r.data || []; }
    await loadBeat();
    if (inChat) { drawn = ""; turns = []; msgs = []; $("thread").replaceChildren(); head(); await refreshChat(true); }
    else { $("title").textContent = "찐컷"; await loadTails(); drawHome(); }
    ticks = 0; timer = setInterval(tick, TICK_MS);
  }

  async function tick() {
    if (document.visibilityState !== "visible" || !uid) return;
    ticks += 1;
    if (chat) { if (ticks % 10 === 0) { await loadBeat(); head(); } await refreshChat(ticks % 3 === 0); }
    else if (ticks % 5 === 0) { await loadBeat(); await loadTails(); drawHome(); }
  }

  async function loadBeat() {
    const { data } = await db.from("zz_app_heartbeat").select("at,state,windows").eq("id", 1).maybeSingle();
    pcAt = data ? data.at : null;
    pcOld = !data || Date.now() - new Date(data.at).getTime() > BEAT_OLD_MS;
    wins = pcOld || !Array.isArray(data.windows) ? [] : data.windows;   // 일꾼이 꺼져 있으면 창 목록도 못 믿는다
    $("pc").classList.toggle("off", pcOld); $("pc").querySelector(".dot").classList.toggle("off", pcOld);
    $("pctext").textContent = pcOld ? "PC 꺼짐" : "PC 켜짐";
    show("beat", pcOld);
    if (pcOld) $("beat").textContent = data ? "PC 일꾼 꺼짐 — 마지막 응답 " + fmt(new Date(data.at).getTime()) + ". 글은 쌓였다가 켜지면 처리돼" : "PC 일꾼 상태를 못 읽었어";
  }

  async function loadTails() {
    const { data } = await db.from("zz_app_window_tail").select("name,last,last_who,at");
    tails = {}; for (const r of data || []) tails[r.name] = r;
  }

  // ── 첫 화면: 폴더 → 켜진 창 ──
  function drawHome() {
    if (tab === "wins") drawFolders(); else if (tab === "rooms") drawRooms(); else drawBoard();
  }

  function drawFolders() {
    const box = $("folders"); box.replaceChildren();
    if (!wins.length) { box.append(el("div", "empty", pcOld ? "PC 일꾼이 꺼져 있어서 켜진 창을 못 읽어." : "지금 켜진 클로드 창이 없어.")); return; }
    const by = {}; for (const w of wins) (by[w.folder] = by[w.folder] || []).push(w);
    const order = { busy: 0, wait: 1, idle: 2 };
    const folders = Object.keys(by).sort((a, b) => by[b].length - by[a].length || a.localeCompare(b));
    if (localStorage.getItem("zz_open") === null) { openFolders.add(folders[0]); localStorage.setItem("zz_open", JSON.stringify([...openFolders])); }   // 처음 한 번만 가장 큰 폴더를 열어 둔다 — 그 뒤엔 닫으면 닫힌 채로
    const busyAll = wins.filter((w) => w.busy).length;
    const sec = el("div", "sec"); sec.append(el("span", "", "폴더를 누르면 그 폴더 창이 열려"), el("span", "", "켜진 창 " + wins.length + (busyAll ? " · 일하는 중 " + busyAll : ""))); box.append(sec);
    for (const f of folders) {
      const list = by[f].slice().sort((a, b) => order[stateOf(a)] - order[stateOf(b)] || label(a).localeCompare(label(b)));
      const open = openFolders.has(f), busy = list.filter((w) => w.busy).length, wait = list.filter((w) => stateOf(w) === "wait").length;
      const head = el("button", "fold" + (open ? " open" : "")); head.type = "button";
      const st = el("span", "st");
      if (busy) { st.append(el("span", "dot busy"), document.createTextNode(busy + " 일하는 중")); }
      else if (wait) { st.append(el("span", "dot wait"), document.createTextNode(wait + " 네 답 기다림")); }
      else { st.append(el("span", "dot"), document.createTextNode("쉼")); }
      head.append(el("b", "", folderTitle(f)), el("span", "cnt", "창 " + list.length), st, el("span", "arr", open ? "▲" : "▼"));
      head.addEventListener("click", () => { if (open) openFolders.delete(f); else openFolders.add(f); localStorage.setItem("zz_open", JSON.stringify([...openFolders])); drawFolders(); });
      box.append(head);
      if (!open) continue;
      for (const w of list) {
        const s = stateOf(w), t = tails[w.name];
        const row = el("button", "win" + (s === "wait" ? " wait" : "")); row.type = "button";
        const body = el("div", "body"), meta = el("div", "meta");
        if (s === "busy") meta.append(el("b", "", "일하는 중")); else if (s === "wait") meta.append(el("i", "", "네 답 기다림")); else meta.append(el("span", "", "쉼"));
        if (t && t.at) meta.append(el("span", "", ago(t.at)));
        meta.append(el("span", "", w.name));
        body.append(el("div", "job", label(w)));
        if (t && t.last) body.append(el("div", "last", plain(t.last)));
        body.append(meta);
        row.append(el("span", "dot" + (s === "busy" ? " busy" : s === "wait" ? " wait" : "")), body);
        row.addEventListener("click", () => openChat({ kind: "win", name: w.name }));
        box.append(row);
      }
    }
  }

  function drawRooms() {
    const box = $("rooms"); box.replaceChildren();
    if (!rooms.length) box.append(el("div", "empty", "방을 못 불렀어 — 이 계정은 주인이 아니거나 연결이 끊겼어"));
    for (const r of rooms) {
      const c = el("button", "card room"); c.type = "button"; c.append(el("span", "", r.title), el("span", "", "›"));
      c.addEventListener("click", () => openChat({ kind: "room", room: r })); box.append(c);
    }
  }

  async function drawBoard() {
    const { data } = await db.from("zz_app_board").select("kind,title,since,biz,sort").order("sort").limit(20);
    const box = $("board"); box.replaceChildren();
    for (const i of data || []) {
      const c = el("div", "card"); c.append(el("span", "k " + i.kind, i.kind), el("span", "t", i.title), el("small", "", [days(i.since), i.biz].filter(Boolean).join(" · ")));
      box.append(c);
    }
    if (!(data || []).length) box.append(el("div", "empty", "정할 것이 아직 안 올라왔어 (PC 일꾼이 올린다)"));
  }

  // ── 대화 화면: 창(PC 대화 + 폰에서 보낸 글) 또는 방(할 일 표) ──
  function openChat(next) { chat = next; history.pushState({ chat: 1 }, ""); route(); }
  function switchWin(name) { chat = { kind: "win", name }; route(); }   // 위 띠로 옆 창 — 뒤로 가기 칸은 더 안 쌓는다

  function head() {
    if (chat.kind === "room") { $("title").textContent = chat.room.title; $("text").placeholder = "지시나 물음을 적어"; show("privbox", true); return; }
    const w = winOf(chat.name);
    $("title").textContent = w ? label(w) : chat.name;
    const sub = $("sub"); sub.replaceChildren();
    if (w) { const s = stateOf(w); sub.append(el("span", "dot" + (s === "busy" ? " busy" : s === "wait" ? " wait" : "")), document.createTextNode(stateText[s] + " · " + w.name + " · " + folderTitle(w.folder))); }
    else sub.append(el("span", "dot off"), document.createTextNode("이 창은 닫혔어 — 보낸 글은 안 넘어가"));
    show("working", !!w && w.busy);
    $("text").placeholder = w ? "이 창에 시킬 말" : "닫힌 창이야";
    show("privbox", false); $("private").checked = false;   // 사적 글은 창으로 못 보낸다
    const strip = $("strip"); strip.replaceChildren();
    const mates = wins.filter((x) => w && x.folder === w.folder);
    for (const x of mates) {
      const b = el("button", x.name === chat.name ? "on" : ""); b.type = "button";
      if (x.busy) b.append(el("span", "dot busy"));
      b.append(document.createTextNode(label(x)));
      b.addEventListener("click", () => { if (x.name !== chat.name) switchWin(x.name); });
      strip.append(b);
    }
    const on = strip.querySelector(".on"); if (on) on.scrollIntoView({ inline: "center", block: "nearest" });
  }

  async function refreshChat(withTail) {
    const mine = chat;
    if (chat.kind === "win") {
      if (withTail) { const t = await db.from("zz_app_window_tail").select("turns,last_who,at").eq("name", chat.name).maybeSingle(); if (mine !== chat) return; turns = t.data && Array.isArray(t.data.turns) ? t.data.turns : []; if (t.data) tails[chat.name] = Object.assign(tails[chat.name] || {}, { last_who: t.data.last_who, at: t.data.at }); }
      const m = await db.from("zz_app_messages").select("*").or("to_window.eq." + chat.name + ",from_window.eq." + chat.name).order("id", { ascending: false }).limit(40);
      if (mine !== chat) return; msgs = (m.data || []).slice().reverse();
    } else {
      const m = await db.from("zz_app_messages").select("*").eq("room", chat.room.id).order("id", { ascending: false }).limit(80);
      if (mine !== chat) return;
      const rows = (m.data || []).slice().reverse();
      const toWin = new Set(rows.filter((r) => r.to_window).map((r) => r.id));
      msgs = rows.filter((r) => !r.to_window && !r.from_window && !toWin.has(r.parent));   // 창에 보낸 글은 그 창 대화에서 본다
    }
    draw();
  }

  function items() {
    const out = [];
    if (chat.kind === "win") {
      for (const t of turns) out.push({ key: "t" + t.at + t.who, ms: new Date(t.at + "Z").getTime() || 0, cls: t.who === "me" ? "me" : "cl", text: t.who === "me" ? t.text : plain(t.text) });
      for (const m of msgs) {
        const ms = new Date(m.created_at).getTime();
        if (m.role === "me") {
          const mark = { "새것": "보내는 중", "처리중": "PC가 넘기는 중", "끝": "받음", "못함": "⚠ " + (m.note || "못 넘김") }[m.status] || "";
          out.push({ key: "m" + m.id + m.status, ms, cls: "me phone", text: m.body, photo: m.kind === "photo" ? m.file_path : null, tag: ["폰에서 보냄", fmt(ms), mark].filter(Boolean).join(" · "), right: true });
        } else out.push({ key: "m" + m.id, ms, cls: "cl", text: plain(m.body), tag: "폰으로 답 · " + fmt(ms) });
      }
    } else {
      const kids = (id) => msgs.filter((r) => r.parent === id);
      const push = (m) => {
        const ms = new Date(m.created_at).getTime();
        if (m.role === "me") {
          const mark = { "새것": "보냄", "처리중": "PC가 보는 중", "끝": "✓ " + (m.note || ""), "못함": "⚠ " + (m.note || "") }[m.status] || "";
          out.push({ key: "m" + m.id + m.status, ms, cls: "me", text: (m.kind === "photo" && !m.file_path ? "[사진] " : "") + m.body, photo: m.kind === "photo" ? m.file_path : null, tag: [fmt(ms), m.private ? "사적" : "", mark.trim()].filter(Boolean).join(" · "), right: true });
        } else {
          out.push({ key: "m" + m.id, ms, cls: "cl", text: plain(m.body), tag: fmt(ms), id: m.id, parent: m.parent });
        }
      };
      for (const m of msgs.filter((r) => !r.parent)) { push(m); kids(m.id).forEach(push); }
      return out;   // 방은 글과 답이 붙어 있어야 해서 번호 순 그대로
    }
    return out.sort((a, b) => a.ms - b.ms);
  }

  const photoUrl = new Map();
  async function addPhoto(node, path) {
    const img = el("img", "photo"); img.alt = "사진"; node.prepend(img);
    if (!photoUrl.has(path)) { const { data } = await db.storage.from(BUCKET).createSignedUrl(path, 3600); if (data && data.signedUrl) photoUrl.set(path, data.signedUrl); }
    if (photoUrl.has(path)) { img.src = photoUrl.get(path); img.addEventListener("click", () => window.open(photoUrl.get(path), "_blank")); }
    else img.replaceWith(document.createTextNode("[사진 — 못 불러옴] "));
  }

  function draw() {
    const list = items(), sig = list.map((i) => i.key).join("|") + "#" + [...opened].join(",");
    if (sig === drawn) return;
    const view = $("v-chat"), first = drawn === "", atEnd = view.scrollHeight - view.scrollTop - view.clientHeight < 80;
    drawn = sig;
    const box = $("thread"); box.replaceChildren();
    if (chat.kind === "win") box.append(el("div", "day", turns.length ? "PC에서 오간 대화 · 최근 " + turns.length + "턴" : "이 창의 PC 대화를 아직 못 읽었어"));
    else if (!list.length) box.append(el("div", "empty", "여기에 적으면 PC가 할 일 표·일정으로 정리해. 물음은 답해 줘."));
    for (const i of list) {
      const long = i.cls === "cl" && i.text.length > LONG && !opened.has(i.key);
      const node = el("div", i.cls + (long ? " cut" : ""), i.text);
      if (i.photo) addPhoto(node, i.photo);
      box.append(node);
      if (i.cls === "cl" && i.text.length > LONG) {
        const b = el("button", "more", long ? "더 보기" : "접기"); b.type = "button";
        b.addEventListener("click", () => { if (opened.has(i.key)) opened.delete(i.key); else opened.add(i.key); draw(); });
        box.append(b);
      }
      if (i.tag) box.append(el("div", "tagl" + (i.right ? " r" : ""), i.tag));
      if (chat.kind === "room" && i.parent && waitingAsk.has(i.parent) && !spoken.has(i.id)) { spoken.add(i.id); waitingAsk.delete(i.parent); say(i.text); }
    }
    if (first || atEnd) view.scrollTop = view.scrollHeight;
  }

  // ── 보내기 ──
  function roomFor() {
    if (chat.kind === "room") return chat.room.id;
    const w = winOf(chat.name); if (!w) return null;
    const r = rooms.find((x) => x.folder === w.folder) || rooms.find((x) => x.folder === "자동");
    return r ? r.id : null;
  }

  async function post(kind, body, filePath) {
    const room = roomFor();
    if (!room) { $("state").textContent = chat.kind === "win" ? "이 창은 닫혔거나 넣을 방이 없어" : "방을 못 찾았어"; return null; }
    const row = { room, kind, body, private: chat.kind === "room" && $("private").checked, file_path: filePath || null };
    if (chat.kind === "win") { row.to_window = chat.name; if (kind === "ask") row.kind = "text"; }   // 창에 보내는 말은 물음 답이 아니라 지시
    const { data, error } = await db.from("zz_app_messages").insert(row).select().single();
    if (error) { $("state").textContent = "못 보냈어 — " + error.message.slice(0, 60); return null; }
    $("state").textContent = ""; msgs.push(data); draw(); $("v-chat").scrollTop = $("v-chat").scrollHeight; return data;
  }

  async function send(kind) {
    const body = $("text").value.trim(); if (!body) return;
    $("text").value = ""; grow();
    const sent = await post(kind, body);
    if (sent && $("speak").checked && kind === "ask" && chat.kind === "room") waitingAsk.add(sent.id);
    if (!sent) { $("text").value = body; grow(); }
  }

  async function sendPhoto(file) {
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) { $("state").textContent = "사진은 10MB 까지야"; return; }
    const ext = (file.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "");
    const types = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", heic: "image/heic" };
    if (!types[ext]) { $("state").textContent = "jpg·png·webp·heic 사진만 돼"; return; }
    $("state").textContent = "사진 올리는 중";
    const path = uid + "/" + Date.now() + "." + ext;
    const up = await db.storage.from(BUCKET).upload(path, file, { contentType: file.type || types[ext], upsert: false });
    if (up.error) { $("state").textContent = "사진을 못 올렸어 — " + up.error.message.slice(0, 60); return; }
    await post("photo", $("text").value.trim(), path); $("text").value = ""; grow(); show("opts", false);
  }

  function say(text) {
    if (!("speechSynthesis" in window)) return;
    const u = new SpeechSynthesisUtterance(text.replace(/[✅⚠️📅📋🔒✓]/gu, "")); u.lang = "ko-KR"; speechSynthesis.cancel(); speechSynthesis.speak(u);
  }

  const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
  let rec = null;
  function mic() {
    if (!Rec) { $("state").textContent = "이 브라우저는 말 듣기가 안 돼 — 글로 적어 줘"; return; }
    if (rec) { rec.stop(); return; }
    rec = new Rec(); rec.lang = "ko-KR"; rec.interimResults = true;
    $("mic").classList.add("on"); $("state").textContent = "듣는 중 — 다시 누르면 끝";
    rec.onresult = (e) => { $("text").value = Array.from(e.results).map((r) => r[0].transcript).join(""); grow(); };
    rec.onerror = (e) => { $("state").textContent = "말을 못 들었어 (" + e.error + ")"; };
    rec.onend = () => { rec = null; $("mic").classList.remove("on"); if ($("text").value.trim()) { $("state").textContent = ""; send("ask"); } };
    rec.start();
  }

  function grow() { const t = $("text"); t.style.height = "auto"; t.style.height = Math.min(t.scrollHeight, 120) + "px"; }

  // ── 누르는 것들 ──
  $("login").addEventListener("submit", async (e) => {
    e.preventDefault(); $("err").textContent = "";
    const { error } = await db.auth.signInWithPassword({ email: $("email").value.trim(), password: $("pw").value });
    if (error) { $("err").textContent = "못 들어갔어 — 이메일이나 비밀번호를 봐 줘"; return; }
    $("pw").value = ""; route();
  });
  $("out").addEventListener("click", async () => { await db.auth.signOut(); chat = null; rooms = []; route(); });
  $("back").addEventListener("click", () => { if (history.state && history.state.chat) history.back(); else { chat = null; route(); } });
  window.addEventListener("popstate", () => { if (chat) { chat = null; route(); } });   // 폰 뒤로 가기·화면 ‹ 둘 다 여기로
  document.querySelectorAll("#tabs button").forEach((b) => b.addEventListener("click", () => { tab = b.dataset.tab; route(); }));
  $("send").addEventListener("click", () => send("text"));
  $("mic").addEventListener("click", mic);
  $("plus").addEventListener("click", () => $("opts").classList.toggle("hide"));
  $("photo").addEventListener("click", () => $("file").click());
  $("file").addEventListener("change", (e) => { sendPhoto(e.target.files[0]); e.target.value = ""; });
  $("text").addEventListener("input", grow);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && uid) { ticks = 4; tick(); } });
  db.auth.onAuthStateChange((event) => { if (event === "SIGNED_OUT") { chat = null; route(); } });
  route();
})();

// 폰 「앱 설치」(홈 화면·앱 서랍에 찐컷 아이콘) — 캐시 없는 최소 워커
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
