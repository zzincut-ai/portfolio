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
  const label = (w) => w.title || (w.job || w.name).replace(/^「|」$/g, "");
  const WAIT_MS = 3 * 3600000;   // 클로드가 마지막으로 말하고 3시간 안일 때만 「네 답 기다림」 — 오래된 창까지 다 파랗게 뜨면 못 고른다
  let sentAt = {};   // 창 이름 → 폰에서 마지막으로 보낸 때. 답을 보낸 뒤엔 「네가 할 것」을 지운다
  const todoOf = (w) => (!w.busy && !w.asleep && w.todo && !(sentAt[w.name] > (w.sum_at || "")) ? w.todo : "");
  const stateOf = (w) => { const t = tails[w.name]; if (w.asleep) return "asleep"; if (w.now) return w.busy ? "busy" : todoOf(w) ? "wait" : "idle"; return w.busy ? "busy" : (t && t.last_who === "claude" && Date.now() - new Date(t.at).getTime() < WAIT_MS ? "wait" : "idle"); };
  const stateText = { asleep: "쉬는 중 — 말 걸면 다시 켜져", busy: "일하는 중", wait: "네 답 기다림", idle: "쉼" };
  let menu = null;   // {folders:[{id,folder,title,more}], left} — PC 일꾼이 창 목록에 같이 올린다(폴더 이름을 이 공개 파일에 안 적으려고)
  const folderTitle = (f) => { const m = menu && menu.folders.find((x) => x.folder === f); if (m) return m.title; const r = rooms.find((x) => x.folder === f); return r ? r.title : f; };

  // ── 화면 고르기 ──
  async function route() {
    const { data } = await db.auth.getSession();
    uid = data.session ? data.session.user.id : null;
    const inChat = !!uid && !!chat, home = !!uid && !chat;
    show("v-login", !uid); show("v-wins", home && tab === "wins"); show("v-board", home && tab === "board"); show("v-cal", home && tab === "cal"); if (!home || tab !== "cal") show("calsheet", false); if (!uid) calReset();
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
    const all = pcOld || !Array.isArray(data.windows) ? [] : data.windows;
    menu = all.find((w) => w.name === "_folders") || null;
    wins = all.filter((w) => w.name !== "_folders");   // 일꾼이 꺼져 있으면 창 목록도 못 믿는다
    $("pc").classList.toggle("off", pcOld); $("pc").querySelector(".dot").classList.toggle("off", pcOld);
    $("pctext").textContent = pcOld ? "PC 꺼짐" : "PC 켜짐";
    show("beat", pcOld);
    if (pcOld) $("beat").textContent = data ? "PC 일꾼 꺼짐 — 마지막 응답 " + fmt(new Date(data.at).getTime()) + ". 글은 쌓였다가 켜지면 처리돼" : "PC 일꾼 상태를 못 읽었어";
  }

  async function loadTails() {
    const { data } = await db.from("zz_app_window_tail").select("name,last,last_who,at");
    tails = {}; for (const r of data || []) tails[r.name] = r;
    const s = await db.from("zz_app_messages").select("to_window,created_at").eq("role", "me").not("to_window", "is", null).not("to_window", "like", "cal-%").order("id", { ascending: false }).limit(60);
    sentAt = {}; for (const r of s.data || []) if (!sentAt[r.to_window]) sentAt[r.to_window] = r.created_at;
  }

  // ── 첫 화면: 폴더 → 켜진 창 ──
  function drawHome() {
    if (tab === "wins") { drawMine(); drawFolders(); } else if (tab === "cal") loadCal(); else drawBoard();
  }

  // 창 하나 = 무슨 일 · 지금 · 네가 할 것. 정리가 아직 없으면 마지막 말 한 줄을 대신 보여 준다
  function winCard(w, withFolder) {
    const s = stateOf(w), t = tails[w.name], todo = todoOf(w);
    const row = el("button", "win" + (s === "wait" ? " wait" : s === "asleep" ? " asleep" : "")); row.type = "button";
    const body = el("div", "body"), meta = el("div", "meta");
    if (s === "busy") meta.append(el("b", "", "일하는 중")); else if (s === "wait") meta.append(el("i", "", "네 답 기다림")); else meta.append(el("span", "", s === "asleep" ? "꺼 둠" : "쉼"));
    if (w.phone) meta.append(el("span", "", "폰에서 켬"));
    if (t && t.at) meta.append(el("span", "", ago(t.at)));
    if (withFolder) meta.append(el("span", "", folderTitle(w.folder)));
    body.append(el("div", "job", label(w)));
    if (w.now) body.append(el("div", "now", w.now)); else if (t && t.last) body.append(el("div", "last", plain(t.last)));
    if (todo) { const d = el("div", "todo-line"); d.append(el("em", "", "네가 할 것"), document.createTextNode(todo)); body.append(d); }
    body.append(meta);
    row.append(el("span", "dot" + (s === "busy" ? " busy" : s === "wait" ? " wait" : s === "asleep" ? " off" : "")), body);
    row.addEventListener("click", () => openChat({ kind: "win", name: w.name }));
    return row;
  }

  function drawMine() {
    const box = $("mine"); box.replaceChildren();
    const list = wins.filter((w) => todoOf(w));
    if (menu) { const b = el("button", "new", "＋ 새로 켜기"); b.type = "button"; b.addEventListener("click", () => openChat({ kind: "new", folder: menu.folders[0].id, more: false })); box.append(b); }
    if (!wins.length) return;
    const sec = el("div", "sec"); sec.append(el("b", "", list.length ? "네가 할 것 " + list.length : "지금 네가 할 것은 없어")); box.append(sec);
    for (const w of list) box.append(winCard(w, true));
  }

  function drawFolders() {
    const box = $("folders"); box.replaceChildren();
    if (!wins.length) {
      box.append(el("div", "empty", pcOld ? "PC 일꾼이 꺼져 있어서 켜진 창을 못 읽어." : "지금 켜진 클로드가 없어."));
      const any = rooms.find((r) => r.folder === "자동");
      if (any) { const b = el("button", "ghost", "할 일로 적어 두기"); b.type = "button"; b.addEventListener("click", () => openChat({ kind: "room", room: any })); box.append(b); }
      return;
    }
    const awake = wins.filter((w) => !w.asleep), rest = wins.filter((w) => w.asleep);
    if (rest.length) { const s = el("div", "sec"); s.append(el("b", "", "쉬는 대화"), el("span", "", "말 걸면 다시 켜져")); box.append(s); for (const w of rest) box.append(winCard(w, true)); }
    const by = {}; for (const w of awake) (by[w.folder] = by[w.folder] || []).push(w);
    const order = { busy: 0, wait: 1, idle: 2 };
    const folders = Object.keys(by).sort((a, b) => by[b].length - by[a].length || a.localeCompare(b));
    if (localStorage.getItem("zz_open") === null) { openFolders.add(folders[0]); localStorage.setItem("zz_open", JSON.stringify([...openFolders])); }   // 처음 한 번만 가장 큰 폴더를 열어 둔다 — 그 뒤엔 닫으면 닫힌 채로
    const busyAll = wins.filter((w) => w.busy).length;
    const sec = el("div", "sec"); sec.append(el("b", "", "전체"), el("span", "", "켜진 창 " + awake.length + (busyAll ? " · 일하는 중 " + busyAll : ""))); box.append(sec);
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
      for (const w of list) box.append(winCard(w));
    }
  }

  // 할 일 표의 한 줄 → 짧은 제목 + 나머지. 굵은 글(**…**)이 앞에 있으면 그것이 제목이고, 없으면 첫 「 — 」 앞까지.
  const openTodos = new Set();
  function splitTitle(raw) {
    const s = String(raw || "").trim(), bold = s.match(/^\*\*(.+?)\*\*\s*(.*)$/s), clean = plain(s);
    if (bold) return { short: plain(bold[1]).trim(), rest: plain(bold[2]).replace(/^[—·\s]+/, "") };
    const at = clean.indexOf(" — ");
    return at > 5 ? { short: clean.slice(0, at), rest: clean.slice(at + 3) } : { short: clean, rest: "" };
  }

  async function drawBoard() {
    const { data } = await db.from("zz_app_board").select("kind,title,since,biz,sort").order("sort").limit(20);
    const box = $("board"); box.replaceChildren();
    for (const i of data || []) {
      const { short, rest } = splitTitle(i.title), open = openTodos.has(i.title);
      const c = el("button", "card todo" + (open ? " open" : "")); c.type = "button";
      const top = el("div", "top"); top.append(el("span", "k " + i.kind, i.kind), el("span", "t", short)); c.append(top);
      if (open && rest) c.append(el("div", "more-t", rest));
      c.append(el("small", "", [days(i.since), /^\s*·/.test(i.biz || "") ? "" : plain(i.biz).split(" · ")[0].trim(), rest && !open ? "눌러서 더 보기" : ""].filter(Boolean).join(" · ")));
      c.addEventListener("click", () => { if (open) openTodos.delete(i.title); else openTodos.add(i.title); drawBoard(); });
      box.append(c);
    }
    if (!(data || []).length) box.append(el("div", "empty", "정할 것이 아직 안 올라왔어 (PC 일꾼이 올린다)"));
  }

  // ── 달력 (4차): PC 일꾼이 올린 cal.book 한 줄을 그리고, 넣기·지우기는 글 한 줄로 일꾼에게 맡긴다 ──
  const WD = "일월화수목금토", KINDS = ["마감", "이슈", "쉬는날", "일정"];   // 칸 이름표 순서
  const todayKey = () => new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);   // 한국 날짜
  const utc = (key) => new Date(key + "T00:00:00Z");
  const addDays = (key, n) => { const d = utc(key); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const shortDay = (key) => { const d = utc(key); return (d.getUTCMonth() + 1) + "/" + d.getUTCDate() + " (" + WD[d.getUTCDay()] + ")"; };
  let book = null, bookAt = null, calDrawn = "", calKind = "일정", calWait = false;
  let picked = todayKey(), month = picked.slice(0, 7);
  const deleting = new Set();

  // 알림: 못 한 까닭(calFails)은 누를 때까지 줄마다 남고, 지금 상태 한 줄(calMsg)은 덮인다
  const WAIT_KEY = "zz_cal_wait", watching = new Set();
  let calGen = 0, calFails = [], calMsg = "";
  function drawSay() { const text = calFails.map((f) => f.text).concat(calMsg).filter(Boolean).join("\n"); $("cal-say").textContent = text; show("cal-say", !!text); }
  function calSay(text) { calMsg = text; drawSay(); }
  function calFail(id, text) { if (!calFails.some((f) => f.id === id)) calFails.push({ id, text }); drawSay(); }
  function calReset() { book = null; bookAt = null; calDrawn = ""; calWait = false; deleting.clear(); calGen++; watching.clear(); calFails = []; calSay(""); picked = todayKey(); month = picked.slice(0, 7); }

  // 답을 못 본 달력 글은 폰에 적어 둔다 — 앱을 닫았다 열어도 다시 지켜보게
  function waitList() { try { const a = JSON.parse(localStorage.getItem(WAIT_KEY) || "[]"); return Array.isArray(a) ? a.filter((w) => w && w.id && w.title) : []; } catch (e) { return []; } }
  const waitSave = (list) => { try { localStorage.setItem(WAIT_KEY, JSON.stringify(list.slice(-20))); } catch (e) { /* 못 적어도 넣기는 간다 */ } };
  const waitDrop = (id) => waitSave(waitList().filter((w) => w.id !== id));
  const calSeen = () => !chat && tab === "cal" && document.visibilityState === "visible";

  // 넣기 칸 밖에서 받은 결과. 못 한 것은 달력을 눈앞에 보여 줬을 때만 폰에서 지운다
  function settle(w, ok, note) {
    deleting.delete(w.evId);
    if (ok) { waitDrop(w.id); calSay(w.add ? "캘린더에 넣었어 — 「" + w.title + "」" : "캘린더에서 지웠어"); }
    else { calFail(w.id, (w.add ? "못 넣었어 「" : "못 지웠어 「") + w.title + "」 — " + note); if (calSeen()) waitDrop(w.id); }
    drawCal(); if (calSeen()) loadCal();
  }
  function tellDelete(state) { if (state && (!calMsg || /지워|지우는/.test(calMsg))) calSay(state === "off" ? "PC가 켜지면 지워져" : "아직 지우는 중이야"); }   // 빈 값이면 다른 알림을 안 건드린다
  function resumeCal() {
    for (const w of waitList()) {
      if (watching.has(w.id)) continue;
      if (!w.add) deleting.add(w.evId);
      watchCal(w, w.add ? () => {} : tellDelete, (ok, note) => settle(w, ok, note));
    }
  }

  async function loadCal() {
    resumeCal(); drawCal();
    const head = await db.from("zz_app_window_tail").select("at").eq("name", "cal.book").maybeSingle();
    if (head.error || (head.data && head.data.at === bookAt)) return;   // 안 바뀌었으면 목록은 다시 안 받는다
    if (!head.data) { book = null; bookAt = null; drawCal(); return; }
    const full = await db.from("zz_app_window_tail").select("turns,at").eq("name", "cal.book").maybeSingle();
    if (!full.data) return;
    book = Array.isArray(full.data.turns) ? full.data.turns : []; bookAt = full.data.at; drawCal();
  }

  function byDay() {
    const map = {};
    for (const ev of book || []) for (let i = 0; i < Math.min(ev.n || 1, 420); i++) { const k = addDays(ev.d, i); (map[k] = map[k] || []).push(ev); }
    for (const k in map) map[k].sort((a, b) => (a.s || "").localeCompare(b.s || ""));
    return map;
  }

  function evCard(ev, when, jump) {
    const row = el(jump ? "button" : "div", "ev"); if (jump) row.type = "button";
    const body = el("div", "body"), meta = el("div", "meta");
    meta.append(el("span", "tag k-" + ev.k, ev.k));
    if (ev.s && ev.e && !jump) meta.append(el("span", "", ev.s + "~" + ev.e));
    if (ev.n > 1) meta.append(el("span", "", shortDay(ev.d) + "부터 " + ev.n + "일"));
    if (ev.p) meta.append(el("span", "", ev.p));
    body.append(el("div", "name", ev.t), meta);
    row.append(el("div", "when", when), body);
    if (jump) row.addEventListener("click", jump);
    else if (ev.a) {
      const x = el("button", "del", deleting.has(ev.id) ? "지우는 중" : "지우기"); x.type = "button"; x.disabled = deleting.has(ev.id);
      x.addEventListener("click", () => removeEvent(ev));
      row.append(x);
    }
    return row;
  }

  function drawCal() {
    const today = todayKey(), sig = [bookAt, book ? book.length : -1, month, picked, today, [...deleting].join()].join("|");
    if (sig === calDrawn) return;
    calDrawn = sig;
    const map = byDay(), first = month + "-01", lead = utc(first).getUTCDay(), y = Number(month.slice(0, 4)), m = Number(month.slice(5));
    const length = new Date(Date.UTC(y, m, 0)).getUTCDate(), cells = Math.ceil((lead + length) / 7) * 7;
    $("cal-title").textContent = y + "년 " + m + "월";
    const grid = $("cal-grid"); grid.replaceChildren();
    [...WD].forEach((w, i) => grid.append(el("div", "wd" + (i === 0 ? " sun" : i === 6 ? " sat" : ""), w)));
    for (let i = 0; i < cells; i++) {
      const key = addDays(first, i - lead), list = (map[key] || []).slice().sort((a, b) => KINDS.indexOf(a.k) - KINDS.indexOf(b.k));
      const c = el("button", "cell" + (key.slice(0, 7) !== month ? " dim" : "") + (key === today ? " today" : "") + (key === picked ? " sel" : "")); c.type = "button";
      const red = list.some((e) => e.k === "쉬는날") || i % 7 === 0;
      c.append(el("span", "num" + (key === today ? "" : red ? " red" : i % 7 === 6 ? " sat" : ""), String(Number(key.slice(8)))));
      for (const ev of list.slice(0, 2)) c.append(el("span", "tag k-" + ev.k, ev.t.slice(0, 6)));
      if (list.length > 2) c.append(el("span", "plus", "+" + (list.length - 2)));
      c.setAttribute("aria-label", shortDay(key) + " 일정 " + list.length + "개");
      c.addEventListener("click", () => { picked = key; month = key.slice(0, 7); drawCal(); });
      grid.append(c);
    }
    const out = month < addDays(today, -40).slice(0, 7) || month > addDays(today, 370).slice(0, 7);
    $("cal-note").textContent = !book ? "달력이 아직 안 올라왔어 (PC 일꾼이 올린다)" : out ? "이 달은 안 읽어 와 — 지난 40일부터 1년 뒤까지만 보여" : "";
    show("cal-note", !!$("cal-note").textContent);
    $("cal-dayname").textContent = shortDay(picked) + (picked === today ? " · 오늘" : "");
    const day = $("cal-day"); day.replaceChildren();
    for (const ev of map[picked] || []) day.append(evCard(ev, ev.s || "종일"));
    if (book && !(map[picked] || []).length) day.append(el("div", "empty", "이날은 일정이 없어."));
    const soon = $("cal-next7"); soon.replaceChildren();
    const next = (book || []).filter((e) => addDays(e.d, (e.n || 1) - 1) >= today).sort((a, b) => (a.d + a.s).localeCompare(b.d + b.s)).slice(0, 7);
    for (const ev of next) {
      const at = ev.d < today ? today : ev.d;
      soon.append(evCard(ev, shortDay(at) + (ev.s ? " " + ev.s : ""), () => { picked = at; month = at.slice(0, 7); drawCal(); $("v-cal").scrollTop = 0; }));
    }
    if (book && !next.length) soon.append(el("div", "empty", "다가오는 일정이 없어."));
  }

  function moveMonth(step) {
    const d = utc(month + "-01"); d.setUTCMonth(d.getUTCMonth() + step);
    month = d.toISOString().slice(0, 7); picked = month === todayKey().slice(0, 7) ? todayKey() : month + "-01"; drawCal();
  }

  async function sendCal(to, body) {
    const room = rooms.find((r) => r.folder === "자동");
    if (!room) return { error: "넣을 방을 못 찾았어" };
    const { data, error } = await db.from("zz_app_messages").insert({ room: room.id, kind: "text", body: JSON.stringify(body), private: false, file_path: null, to_window: to }).select().single();
    return error ? { error: "못 보냈어 — " + error.message.slice(0, 60) } : { id: data.id };
  }

  // 일꾼이 「끝·못함」을 적을 때까지 그 글 한 줄만 본다. PC 가 꺼져 있으면 켜질 때까지 느리게 기다린다
  function watchCal(w, tell, done) {
    watching.add(w.id);
    const gen = calGen;
    let tries = 0, missing = 0;
    const look = async () => {
      if (gen !== calGen || !uid) return;   // 나갔으면 그만
      const { data, error } = await db.from("zz_app_messages").select("status,note").eq("id", w.id).maybeSingle();
      if (gen !== calGen) return;
      const answered = data && (data.status === "끝" || data.status === "못함");
      if (!error && !data) missing++;
      if (answered || missing >= 5) {   // 글 줄이 없으면 몇 번 보고 그만둔다
        watching.delete(w.id);
        done(!!answered && data.status === "끝", answered ? data.note || "" : "보낸 글을 서버에서 못 찾았어");
        if (!answered) waitDrop(w.id);
        return;
      }
      tell(pcOld ? "off" : tries > 40 ? "slow" : "");
      setTimeout(look, tries++ > 40 ? 10000 : 1500);
    };
    setTimeout(look, 1500);
  }

  function formSay(text, waiting) { $("cf-msg").textContent = text; $("cf-msg").classList.toggle("wait", !!waiting); }
  function pickKind(k) { calKind = k; for (const b of $("cf-kinds").children) { const on = b.dataset.k === k; b.className = on ? "on k-" + k : ""; b.setAttribute("aria-pressed", String(on)); } }

  function openSheet() {
    const today = todayKey();
    if (!calWait) {
      for (const id of ["cf-title", "cf-start", "cf-end", "cf-place"]) $(id).value = "";
      $("cf-allday").checked = true; show("cf-times", false); pickKind("일정"); formSay("");
      $("cf-date").min = today; $("cf-date").max = addDays(today, 365); $("cf-date").value = picked < today ? today : picked;
    }
    $("cf-go").disabled = calWait; show("calsheet", true); history.pushState({ sheet: 1 }, "");
  }
  function closeSheet() { if ($("calsheet").classList.contains("hide")) return; show("calsheet", false); if (history.state && history.state.sheet) history.back(); }

  async function addEvent(e) {
    e.preventDefault();
    if (calWait) return;
    const allday = $("cf-allday").checked, body = { title: $("cf-title").value.trim(), date: $("cf-date").value, start: allday ? "" : $("cf-start").value.slice(0, 5), end: allday ? "" : $("cf-end").value.slice(0, 5), kind: calKind, place: $("cf-place").value.trim() };
    const why = !body.title ? "제목을 적어 줘" : !body.date ? "날짜를 골라 줘" : !allday && !body.start ? "시작 시각을 적어 줘" : body.end && body.end <= body.start ? "끝 시각이 시작보다 뒤여야 해" : "";
    if (why) { formSay(why); return; }
    calWait = true; $("cf-go").disabled = true; calSay(""); formSay("넣는 중…", true);
    const sent = await sendCal("cal-add", body);
    const stop = (text) => { calWait = false; $("cf-go").disabled = false; formSay(text); };
    if (sent.error) { stop(sent.error); return; }
    const w = { id: sent.id, title: body.title, add: true };
    waitSave(waitList().concat(w));
    // PC 가 꺼져 있거나 답이 늦으면 글은 쌓여 있다 — 칸을 닫고 다음 것도 넣을 수 있게 풀어 준다
    let left = false;
    const leave = (off) => { left = true; stop(""); closeSheet(); calSay((off ? "PC가 켜지면 들어가" : "아직 넣는 중이야") + " — 「" + body.title + "」"); };
    if (pcOld) leave(true);
    watchCal(w, (state) => { if (state && !left) leave(state === "off"); }, (ok, note) => {
      const open = !left && !$("calsheet").classList.contains("hide");
      if (!left) stop(ok ? "" : note || "못 넣었어");
      if (open && !ok && calSeen()) { waitDrop(w.id); return; }   // 까닭은 열린 칸에 보였다
      if (open && ok) { picked = body.date; month = picked.slice(0, 7); closeSheet(); }
      settle(w, ok, note);
    });
  }

  async function removeEvent(ev) {
    if (!confirm("「" + ev.t + "」 지울까? 구글 캘린더에서도 지워져")) return;
    deleting.add(ev.id); calSay(""); drawCal();
    const sent = await sendCal("cal-del", { id: ev.id });
    if (sent.error) { deleting.delete(ev.id); calSay(sent.error); drawCal(); return; }
    const w = { id: sent.id, title: ev.t, add: false, evId: ev.id };
    waitSave(waitList().concat(w));
    if (pcOld) tellDelete("off");
    watchCal(w, tellDelete, (ok, note) => settle(w, ok, note || "못 지웠어"));
  }

  // ── 대화 화면: 창(PC 대화 + 폰에서 보낸 글) 또는 방(할 일 표) ──
  function openChat(next) { picks = []; drawPicks(); chat = next; history.pushState({ chat: 1 }, ""); route(); }
  function switchWin(name) { picks = []; drawPicks(); chat = { kind: "win", name }; route(); }   // 위 띠로 옆 창 — 뒤로 가기 칸은 더 안 쌓는다

  // 새로 켜기 — 폴더를 고르고 첫 말을 보내면 PC 가 켠다. 켜지면 그 대화로 넘어간다
  function drawPick() {
    const box = $("pick"); box.replaceChildren(); show("pick", chat.kind === "new" && !chat.sent);
    if (chat.kind !== "new" || !menu) return;
    box.append(el("p", "", "PC에서 클로드를 새로 켜. 어느 폴더에서 켤까?" + (menu.left > 0 ? " (오늘 " + menu.left + "번 더 켤 수 있어)" : " 오늘 켤 수 있는 만큼 다 켰어.")));
    const c = el("div", "chips"), shown = menu.folders.filter((f) => !f.more || chat.more || f.id === chat.folder);
    for (const f of shown) { const b = el("button", f.id === chat.folder ? "on" : "", f.title); b.type = "button"; b.addEventListener("click", () => { chat.folder = f.id; drawPick(); }); c.append(b); }
    if (!chat.more && menu.folders.some((f) => f.more)) { const b = el("button", "more-f", "더 보기"); b.type = "button"; b.addEventListener("click", () => { chat.more = true; drawPick(); }); c.append(b); }
    box.append(c);
  }

  function head() {
    drawPick(); show("off", chat.kind === "win" && !!(winOf(chat.name) || {}).phone && !(winOf(chat.name) || {}).asleep);
    if (chat.kind === "new") { show("brief", false); show("working", !!chat.sent); $("title").textContent = "새로 켜기"; $("sub").replaceChildren(); if (!picks.length) $("text").placeholder = "시킬 일을 적어"; show("privbox", false); $("private").checked = false; return; }
    if (chat.kind === "room") { show("brief", false); show("working", false); $("title").textContent = chat.room.title; $("text").placeholder = "지시나 물음을 적어"; show("privbox", true); return; }
    const w = winOf(chat.name);
    $("title").textContent = w ? label(w) : chat.name;
    const sub = $("sub"); sub.replaceChildren();
    if (w) { const s = stateOf(w); sub.append(el("span", "dot" + (s === "busy" ? " busy" : s === "wait" ? " wait" : "")), document.createTextNode(stateText[s] + " · " + folderTitle(w.folder))); }
    else sub.append(el("span", "dot off"), document.createTextNode(chat.fresh && Date.now() - chat.fresh < 90000 ? "막 켜진 참이야" : "이 창은 닫혔어 — 보낸 글은 안 넘어가"));
    show("working", !!w && w.busy);
    const b = $("brief"); b.replaceChildren(); show("brief", !!w && !!w.now);
    if (w && w.now) {
      const n = el("div", "now"); n.append(el("em", "", "지금"), document.createTextNode(w.now)); b.append(n);
      const todo = todoOf(w); if (todo) { const d = el("div", "todo-line"); d.append(el("em", "", "네가 할 것"), document.createTextNode(todo)); b.append(d); }
      b.append(el("small", "", "AI가 대화를 읽고 정리한 것 · " + ago(w.sum_at)));
    }
    if (!picks.length) $("text").placeholder = w ? "이 창에 시킬 말" : "닫힌 창이야";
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
    if (chat.kind === "new") {
      if (!chat.sent) return;
      const m = await db.from("zz_app_messages").select("*").eq("id", chat.sent).maybeSingle();
      if (mine !== chat || !m.data) return;
      if (m.data.status === "끝" && m.data.to_window && m.data.to_window.startsWith("w-")) { chat = { kind: "win", name: m.data.to_window, fresh: Date.now() }; route(); return; }
      const a = await db.from("zz_app_messages").select("*").in("parent", [chat.sent]).order("id", { ascending: true });
      if (mine !== chat) return;
      msgs = [m.data].concat(a.data || []);
      if (m.data.status === "못함") { chat.sent = null; $("state").textContent = ""; show("working", false); drawPick(); }   // 까닭을 보여 주고 다시 고르게
      draw(); return;
    }
    if (chat.kind === "win") {
      if (withTail) { const t = await db.from("zz_app_window_tail").select("turns,last_who,at").eq("name", chat.name).maybeSingle(); if (mine !== chat) return; turns = t.data && Array.isArray(t.data.turns) ? t.data.turns : []; if (t.data) tails[chat.name] = Object.assign(tails[chat.name] || {}, { last_who: t.data.last_who, at: t.data.at }); }
      const m = await db.from("zz_app_messages").select("*").or("to_window.eq." + chat.name + ",from_window.eq." + chat.name).order("id", { ascending: false }).limit(40);
      if (mine !== chat) return; msgs = (m.data || []).slice().reverse();
    } else {
      // 이 방에 적은 글을 먼저 고르고 그 답만 붙인다 — 방 전체에서 최근 80줄을 받으면 창에 보낸 글에 밀려 텅 빈 방이 된다(12/26)
      const m = await db.from("zz_app_messages").select("*").eq("room", chat.room.id).eq("role", "me").is("to_window", null).order("id", { ascending: false }).limit(40);
      if (mine !== chat) return;
      const mineRows = m.data || [];
      const a = mineRows.length ? await db.from("zz_app_messages").select("*").in("parent", mineRows.map((r) => r.id)).order("id", { ascending: true }).limit(200) : { data: [] };
      if (mine !== chat) return;
      msgs = mineRows.concat(a.data || []).sort((x, y) => x.id - y.id);
    }
    draw();
  }

  function items() {
    const out = [];
    if (chat.kind === "new") {
      for (const m of msgs) out.push(m.role === "me" ? { key: "m" + m.id + m.status, ms: m.id, cls: "me phone", text: m.body, photo: m.kind === "photo" ? m.file_path : null } : { key: "m" + m.id, ms: m.id, cls: "cl", text: plain(m.body) });
      return out;
    }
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
    if (chat.kind === "win") box.append(el("div", "day", turns.length ? "PC에서 오간 대화 · 최근 " + turns.length + "턴" : chat.fresh ? "방금 켰어 — 곧 답이 올라와" : "이 창의 PC 대화를 아직 못 읽었어"));
    else if (chat.kind === "new") { if (chat.sent) box.append(el("div", "day", "PC에서 켜는 중 — 30초쯤 걸려")); }
    else if (!list.length) box.append(el("div", "empty", "여기에 적으면 PC가 할 일 표·일정으로 정리해. 물음은 답해 줘."));
    for (const i of list) {
      const long = i.cls === "cl" && i.text.length > LONG && !opened.has(i.key);
      const node = el("div", i.cls + (long ? " cut" : ""), i.text);
      if (i.photo) for (const path of i.photo.split("\n").reverse()) addPhoto(node, path);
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
    if (chat.kind === "new") { const f = menu && menu.folders.find((x) => x.id === chat.folder), r = f && (rooms.find((x) => x.folder === f.folder) || rooms.find((x) => x.folder === "자동")); return r ? r.id : null; }
    const w = winOf(chat.name); if (!w) return null;
    const r = rooms.find((x) => x.folder === w.folder) || rooms.find((x) => x.folder === "자동");
    return r ? r.id : null;
  }

  async function post(kind, body, filePath) {
    const room = roomFor();
    if (!room) { $("state").textContent = chat.kind === "win" ? "이 창은 닫혔거나 넣을 방이 없어" : "방을 못 찾았어"; return null; }
    const row = { room, kind, body, private: chat.kind === "room" && $("private").checked, file_path: filePath || null };
    if (chat.kind === "new") { if (chat.sent) { $("state").textContent = "켜는 중이야 — 조금만 기다려"; return null; } row.to_window = "new-" + chat.folder; if (kind === "ask") row.kind = "text"; }
    if (chat.kind === "win") { row.to_window = chat.name; if (kind === "ask") row.kind = "text"; }   // 창에 보내는 말은 물음 답이 아니라 지시
    const { data, error } = await db.from("zz_app_messages").insert(row).select().single();
    if (error) { $("state").textContent = "못 보냈어 — " + error.message.slice(0, 60); return null; }
    $("state").textContent = ""; if (row.to_window) sentAt[row.to_window] = data.created_at;
    if (chat.kind === "new") { chat.sent = data.id; msgs = []; }
    msgs.push(data); head(); draw(); $("v-chat").scrollTop = $("v-chat").scrollHeight; return data;
  }

  async function send(kind) {
    if (picks.length) { await sendPhotos(); return; }
    const body = $("text").value.trim(); if (!body) return;
    $("text").value = ""; grow();
    const sent = await post(kind, body);
    if (sent && $("speak").checked && kind === "ask" && chat.kind === "room") waitingAsk.add(sent.id);
    if (!sent) { $("text").value = body; grow(); }
  }

  // 사진은 고르면 입력칸 위에 모이고, 밑에 말을 적어 한 번에 보낸다(12/26 준범). 여러 장 = 글 한 줄, 주소 칸에 줄바꿈으로 나란히.
  const PHOTO_MAX = 10, TYPES = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", heic: "image/heic" };
  let picks = [], sending = false;
  const extOf = (f) => (f.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "");

  function addPicks(files) {
    let why = "";
    for (const f of files) {
      if (!TYPES[extOf(f)]) why = "jpg·png·webp·heic 사진만 돼";
      else if (f.size > 10 * 1024 * 1024) why = "사진은 한 장에 10MB 까지야";
      else if (picks.length >= PHOTO_MAX) why = "한 번에 " + PHOTO_MAX + "장까지야";
      else picks.push({ file: f, path: null });
    }
    $("state").textContent = why; show("opts", false); drawPicks(); if (picks.length) $("text").focus();
  }

  function drawPicks() {
    const box = $("picks"); box.replaceChildren(); show("picks", picks.length > 0);
    picks.forEach((p, i) => {
      const d = el("div"), img = el("img"), x = el("button", "", "×"); img.alt = "고른 사진 " + (i + 1); x.type = "button"; x.setAttribute("aria-label", "빼기");
      if (p.url) img.src = p.url; else { const r = new FileReader(); r.onload = () => { p.url = r.result; img.src = p.url; }; r.readAsDataURL(p.file); }
      x.addEventListener("click", () => { if (sending) return; picks.splice(i, 1); drawPicks(); });
      d.append(img, x); box.append(d);
    });
    if (chat) $("text").placeholder = picks.length ? "사진 " + picks.length + "장 — 할 말을 적어(안 적어도 돼)" : chat.kind === "room" ? "지시나 물음을 적어" : chat.kind === "new" ? "시킬 일을 적어" : winOf(chat.name) ? "이 창에 시킬 말" : "닫힌 창이야";
  }

  async function sendPhotos() {
    if (sending) return;
    sending = true;
    try {
      for (let i = 0; i < picks.length; i++) {
        const p = picks[i]; if (p.path) continue;   // 앞에서 올라간 사진은 다시 안 올린다
        $("state").textContent = "사진 올리는 중 " + (i + 1) + "/" + picks.length;
        const ext = extOf(p.file), path = uid + "/" + Date.now() + "-" + i + "." + ext;
        const up = await db.storage.from(BUCKET).upload(path, p.file, { contentType: p.file.type || TYPES[ext], upsert: false });
        if (up.error) { $("state").textContent = (i + 1) + "번째 사진을 못 올렸어 — 다시 누르면 이어서 보내 (" + up.error.message.slice(0, 40) + ")"; return; }
        p.path = path;
      }
      const sent = await post("photo", $("text").value.trim(), picks.map((p) => p.path).join("\n"));
      if (!sent) return;   // 못 보냈으면 사진도 글도 그대로 둔다
      picks = []; drawPicks(); $("text").value = ""; grow();
    } finally { sending = false; }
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
  window.addEventListener("popstate", () => show("calsheet", false));   // 폰 뒤로 가기 = 넣기 칸 닫기
  $("cal-prev").addEventListener("click", () => moveMonth(-1));
  $("cal-next").addEventListener("click", () => moveMonth(1));
  $("cal-today").addEventListener("click", () => { picked = todayKey(); month = picked.slice(0, 7); drawCal(); });
  $("cal-add").addEventListener("click", openSheet);
  $("cal-say").addEventListener("click", () => { calFails = []; calSay(""); });
  $("cf-close").addEventListener("click", closeSheet);
  $("calsheet").addEventListener("click", (e) => { if (e.target === $("calsheet")) closeSheet(); });
  $("cf-allday").addEventListener("change", () => show("cf-times", !$("cf-allday").checked));
  for (const b of $("cf-kinds").children) b.addEventListener("click", () => pickKind(b.dataset.k));
  $("calform").addEventListener("submit", addEvent);
  $("send").addEventListener("click", () => send("text"));
  $("mic").addEventListener("click", mic);
  $("plus").addEventListener("click", () => $("opts").classList.toggle("hide"));
  $("off").addEventListener("click", async () => { if (!confirm("이 클로드를 끌까? 대화는 남아서 나중에 이어 갈 수 있어")) return; show("opts", false); await post("text", "끄기"); });
  $("photo").addEventListener("click", () => $("file").click());
  $("file").addEventListener("change", (e) => { addPicks([...e.target.files]); e.target.value = ""; });
  $("text").addEventListener("input", grow);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && uid) { ticks = 4; tick(); } });
  db.auth.onAuthStateChange((event) => { if (event === "SIGNED_OUT") { chat = null; route(); } });
  route();
})();

// 폰 「앱 설치」(홈 화면·앱 서랍에 찐컷 아이콘) — 캐시 없는 최소 워커
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
