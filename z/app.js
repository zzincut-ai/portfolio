// 찐컷 앱 화면 (1차 2026-12-02 · 3차 12-08 화면 다시 짬: 폴더 → 켜진 창 → 그 창 대화 · 6차 12-28 앱이 직접 울림).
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

  // 아래로 당겨 새로 고쳐도 보던 자리 그대로 (앱을 완전히 껐다 켜면 처음부터)
  const HERE_KEY = "zz_here", TABS = ["wins", "mail", "cal", "grant", "board"];
  function keepHere() { try { if (uid) sessionStorage.setItem(HERE_KEY, JSON.stringify({ tab, chat })); else sessionStorage.removeItem(HERE_KEY); } catch (e) { /* 못 적으면 처음 화면으로 갈 뿐 */ } }
  function backHere() {
    let was = {};
    try { was = JSON.parse(sessionStorage.getItem(HERE_KEY) || "{}") || {}; } catch (e) { /* 깨졌으면 처음 화면 */ }
    if (TABS.includes(was.tab)) tab = was.tab;
    const c = was.chat;
    if (c && ((c.kind === "win" && typeof c.name === "string") || (c.kind === "room" && c.room && c.room.id) || (c.kind === "new" && c.folder))) chat = c;
    if (history.state && history.state.sheet) history.replaceState(null, "");   // 넣기 칸은 새로 고치면 닫힌다
    if (location.hash === "#card") { tab = "wins"; chat = null; history.replaceState(null, "", location.pathname + location.search); }   // 「올릴까?」 알림을 누르고 들어옴
    if (location.hash === "#grant" || location.hash === "#board" || location.hash === "#mail") { tab = location.hash.slice(1); chat = null; history.replaceState(null, "", location.pathname + location.search); }   // 지원사업 · 메일 알림을 누르고 들어옴
    if (location.hash.startsWith("#cal")) { tab = "cal"; chat = null; try { aimCal(decodeURIComponent(location.hash.slice(5))); } catch (e) { /* 깨진 주소면 그냥 달력 */ } history.replaceState(null, "", location.pathname + location.search); }   // 알림을 누르고 들어옴 — 다음 새로 고침까지 달력에 붙잡지 않게 지운다
  }

  // 알림 이름표(일정 번호|날|시각|몇 분 전) → 그날을 펴고 그 일정을 연다
  function aimCal(tag) {
    const [id, day] = String(tag || "").split("|");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day || "")) return;
    picked = day; month = day.slice(0, 7); aimed = id || "-";
  }

  // ── 화면 고르기 ──
  async function route() {
    const { data } = await db.auth.getSession();
    uid = data.session ? data.session.user.id : null;
    const inChat = !!uid && !!chat, home = !!uid && !chat;
    keepHere();
    show("v-login", !uid); show("v-wins", home && tab === "wins"); show("v-board", home && tab === "board"); show("v-grant", home && tab === "grant"); show("v-mail", home && tab === "mail"); show("v-cal", home && tab === "cal"); if (!home || tab !== "cal") { show("calsheet", false); dropPop(); } if (!uid) { calReset(); cards = null; cardsAt = null; cardWord = ""; cardBusy = ""; drawCards(); }
    show("v-chat", inChat); show("composer", inChat); show("tabs", home); show("strip", inChat && chat.kind === "win");
    show("back", inChat); show("mark", !inChat); show("out", home); show("pc", home); show("sub", inChat && chat.kind === "win"); if (!inChat) show("off", false);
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
    if (tab === "wins") { drawMine(); drawFolders(); loadCards(); } else if (tab === "cal") loadCal(); else if (tab === "grant") loadGrants(); else if (tab === "mail") loadMails(); else loadTodos();
  }

  // 창 하나 = 무슨 일 · 지금 · 네가 할 것. 정리가 아직 없으면 마지막 말 한 줄을 대신 보여 준다
  function winCard(w, withFolder) {
    const s = stateOf(w), t = tails[w.name], todo = todoOf(w);
    const row = el("button", "win" + (s === "wait" ? " wait" : s === "asleep" ? " asleep" : "")); row.type = "button";
    const body = el("div", "body"), meta = el("div", "meta");
    if (s === "busy") meta.append(el("b", "", "일하는 중")); else if (s === "wait") meta.append(el("i", "", "네 답 기다림")); else meta.append(el("span", "", s === "asleep" ? "꺼 둠" : "쉼"));
    if (w.phone) meta.append(el("span", "", "폰에서 켬"));
    if (t && t.at) meta.append(el("span", "", ago(t.at)));
    if (withFolder) meta.append(el("span", "", folderTitle(areaOf(w))));
    body.append(el("div", "job", label(w)));
    if (w.now) body.append(el("div", "now", w.now)); else if (t && t.last) body.append(el("div", "last", plain(t.last)));
    body.append(meta);
    row.append(el("span", "dot" + (s === "busy" ? " busy" : s === "wait" ? " wait" : s === "asleep" ? " off" : "")), body);
    row.append(el("span", "go", "시키기"));
    row.addEventListener("click", () => openChat({ kind: "win", name: w.name }));
    return row;
  }

  function drawMine() {   // 맨 위 = 새로 켜기 한 줄. 네가 할 것은 「정할 것」 칸으로 옮겼다(7차)
    const box = $("mine"); box.replaceChildren();
    if (menu) { const b = el("button", "new", "＋ 새로 켜기"); b.type = "button"; b.addEventListener("click", () => openChat({ kind: "new", folder: menu.folders[0].id, more: false })); box.append(b); }
  }

  // 11차 첫 화면: 폴더마다 무슨 일을 하고 있나 → 거기에 무엇을 시킬까 (준범 12/30 「폴더별로 하고 있는 일들이 보이는 게 편했어」)
  const areaOf = (w) => w.folder;   // 켠 자리대로 — 본사에서 하는 것은 본사, 애드찐은 애드찐, 주식은 주식(준범 12/30 23:21). 하는 일로 옮기던 area 는 안 쓴다
  const SHUT_KEY = "zz_shut"; let shutFolders = new Set(); try { shutFolders = new Set([].concat(JSON.parse(localStorage.getItem(SHUT_KEY) || "[]"))); } catch (e) { /* 깨졌으면 다 펼친다 */ }
  const RECENT_MS = 24 * 3600000, openGroups = new Set();
  const lastAt = (w) => { const t = tails[w.name]; return Math.max(new Date((t && t.at) || 0).getTime() || 0, new Date(w.sum_at || 0).getTime() || 0); };
  function group(box, id, title, list, folded) {
    if (!list.length) return;
    const open = !folded || openGroups.has(id);
    if (folded) {
      const f = el("button", "foldrow"); f.type = "button"; f.append(el("span", "", title + " " + list.length), el("span", "", open ? "접기" : "펼치기"));
      f.addEventListener("click", () => { if (open) openGroups.delete(id); else openGroups.add(id); drawFolders(); });
      box.append(f);
    } else { const s = el("div", "sec"); s.append(el("b", "", title + " " + list.length)); box.append(s); }
    if (open) for (const w of list) box.append(winCard(w, id === "asleep"));
  }

  function drawFolders() {
    const box = $("folders"); box.replaceChildren();
    if (!wins.length) {
      box.append(el("div", "empty", pcOld ? "PC 일꾼이 꺼져 있어서 켜진 창을 못 읽어." : "지금 켜진 클로드가 없어."));
      const any = rooms.find((r) => r.folder === "자동");
      if (any) { const b = el("button", "ghost", "할 일로 적어 두기"); b.type = "button"; b.addEventListener("click", () => openChat({ kind: "room", room: any })); box.append(b); }
      return;
    }
    const late = (a, b) => lastAt(b) - lastAt(a) || label(a).localeCompare(label(b));
    const rank = { busy: 0, wait: 1, idle: 2 }, by = new Map(), old = (w) => !w.busy && lastAt(w) > 0 && Date.now() - lastAt(w) >= RECENT_MS;   // 기록이 아직 없으면 막 켠 창이다 — 접지 않는다
    for (const w of wins.filter((x) => !x.asleep)) { const f = areaOf(w); if (!by.has(f)) by.set(f, []); by.get(f).push(w); }
    const spot = (f) => { const i = menu ? menu.folders.findIndex((x) => x.folder === f) : -1; return i < 0 ? 99 : i; };   // 늘 같은 차례 — 찾던 자리에 있게
    for (const f of [...by.keys()].sort((a, b) => spot(a) - spot(b) || a.localeCompare(b))) {
      const list = by.get(f).sort((a, b) => rank[stateOf(a)] - rank[stateOf(b)] || late(a, b)), busy = list.filter((w) => w.busy).length, wait = list.filter((w) => stateOf(w) === "wait").length, open = !shutFolders.has(f);
      const head = el("button", "fold" + (open ? " open" : "")), st = el("span", "st"); head.type = "button"; head.setAttribute("aria-expanded", String(open));
      st.append(el("span", "dot" + (busy ? " busy" : wait ? " wait" : "")), document.createTextNode([busy ? busy + " 일하는 중" : "", wait ? wait + " 네 답 기다림" : ""].filter(Boolean).join(" · ") || "쉼"));
      head.append(el("b", "", folderTitle(f)), st, el("span", "arr", open ? "▲" : "▼"));
      head.addEventListener("click", () => { if (open) shutFolders.add(f); else shutFolders.delete(f); try { localStorage.setItem(SHUT_KEY, JSON.stringify([...shutFolders])); } catch (e) { /* 못 적으면 다음에 펼쳐질 뿐 */ } drawFolders(); });
      box.append(head); if (!open) continue;
      for (const w of list.filter((x) => !old(x))) box.append(winCard(w));
      group(box, "old:" + f, "하루 넘게 쉰 창", list.filter(old), true);
    }
    group(box, "asleep", "꺼 둔 대화", wins.filter((w) => w.asleep).sort(late), true);
  }

  // 할 일 표의 한 줄 → 짧은 제목 + 나머지. 굵은 글(**…**)이 앞에 있으면 그것이 제목이고, 없으면 첫 「 — 」 앞까지.
  const openTodos = new Set();
  function splitTitle(raw) {
    const s = String(raw || "").trim(), bold = s.match(/^\*\*(.+?)\*\*\s*(.*)$/s), clean = plain(s);
    if (bold) return { short: plain(bold[1]).trim(), rest: plain(bold[2]).replace(/^[—·\s]+/, "") };
    const at = clean.indexOf(" — ");
    return at > 5 ? { short: clean.slice(0, at), rest: clean.slice(at + 3) } : { short: clean, rest: "" };
  }

  // ── 10차: 지문으로 누르는 「올릴까?」 카드. 지문은 화면에 보이는 그 글(c)에 찍히고, 맞는지는 PC(app/cards.py)가 본다 ──
  let cards = null, cardsAt = null, cardsDrawn = "", cardBusy = "", cardWord = "";
  const CARD_REST = 600000;   // 올라간 카드는 10분 뒤 저절로 사라진다(준범 12/30 「위에 치우기 굳이 있어야 하는지」). 못 올린 것은 남는다
  const cardHash = {};   // 누르는 순간 바로 지문 창이 뜨게 미리 셈해 둔다
  const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const unb64u = (t) => Uint8Array.from(atob(t.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  const canTouch = () => !!(window.PublicKeyCredential && navigator.credentials && window.crypto && crypto.subtle);
  async function loadCards() {
    const head = await db.from("zz_app_window_tail").select("at").eq("name", "card.book").maybeSingle();
    if (head.error) return;
    if (!head.data) { cards = null; drawCards(); return; }
    if (!cards || head.data.at !== cardsAt) {
      const full = await db.from("zz_app_window_tail").select("turns,at").eq("name", "card.book").maybeSingle(), got = full.data && Array.isArray(full.data.turns) && full.data.turns[0];
      if (!got || !Array.isArray(got.cards) || !Array.isArray(got.keys)) return;
      if (window.crypto && crypto.subtle) for (const c of got.cards) if (!cardHash[c.id]) cardHash[c.id] = { c: c.c, h: await crypto.subtle.digest("SHA-256", new TextEncoder().encode(c.c)) };
      cards = got; cardsAt = full.data.at;
    }
    drawCards();
  }

  function touchWhy(e) { return e && e.name === "NotAllowedError" ? "지문을 안 댔어 — 다시 눌러 줘" : e && e.name === "InvalidStateError" ? "이 폰은 벌써 등록돼 있어" : "이 폰에서는 지문이 안 돼 — 폰 클로드 앱에서 말해 줘"; }
  async function cardSend(id, body, doing) {
    cardBusy = id; cardWord = doing; drawCards();
    const sent = await sendCal("cal-card", body), end = async (word) => { cardWord = word; cardsAt = null; await loadCards(); cardBusy = ""; drawCards(); };   // 새 목록이 온 뒤에 단추를 푼다
    if (sent.error) { end(sent.error); return; }
    watchCal({ id: sent.id, title: "카드" }, (s) => { if (s) { cardWord = s === "off" ? "PC가 꺼져 있어" : "아직 하는 중이야"; drawCards(); } }, (ok, note) => end(ok ? (body.op === "go" ? "" : note) : "안 됐어 — " + note));   // 올라간 것은 카드에 뜬다
  }
  async function cardTouch(card) {
    if (cardBusy) return;
    if (pcOld) { cardWord = "PC가 꺼져 있어 — 켜지면 눌러 줘"; drawCards(); return; }
    const ready = cardHash[card.id];
    if (!ready || ready.c !== card.c) { cardWord = "카드를 다시 읽을게 — 한 번 더 눌러 줘"; delete cardHash[card.id]; cards = null; loadCards(); return; }
    cardBusy = card.id; cardWord = "지문을 대 줘"; drawCards();
    try {
      const got = await navigator.credentials.get({ publicKey: { challenge: ready.h, rpId: location.hostname, allowCredentials: cards.keys.map((k) => ({ type: "public-key", id: unb64u(k) })), userVerification: "required", timeout: 60000 } }), r = got.response;
      await cardSend(card.id, { op: "go", id: card.id, cred: b64u(got.rawId), cd: b64u(r.clientDataJSON), ad: b64u(r.authenticatorData), sig: b64u(r.signature) }, "올리는 중 — 1분쯤 걸려");
    } catch (e) { cardBusy = ""; cardWord = touchWhy(e); drawCards(); }
  }
  async function phoneEnroll() {
    if (cardBusy) return;
    cardBusy = "key"; cardWord = "지문을 대 줘"; drawCards();
    try {
      const made = await navigator.credentials.create({ publicKey: { rp: { id: location.hostname, name: "찐컷" }, user: { id: new TextEncoder().encode(uid), name: "zzincut", displayName: "찐컷 앱" }, challenge: crypto.getRandomValues(new Uint8Array(32)), pubKeyCredParams: [{ type: "public-key", alg: -7 }], authenticatorSelection: { authenticatorAttachment: "platform", userVerification: "required", residentKey: "preferred" }, timeout: 60000 } }), r = made.response;
      await cardSend("key", { op: "key", cred: b64u(made.rawId), spki: b64u(r.getPublicKey()), cd: b64u(r.clientDataJSON), ad: b64u(r.getAuthenticatorData()) }, "등록하는 중");
    } catch (e) { cardBusy = ""; cardWord = touchWhy(e); drawCards(); }
  }

  function drawCards() {
    const now = Date.now(), live = ((cards && cards.cards) || []).map((c) => { try { return { ...c, v: JSON.parse(c.c) }; } catch (e) { return null; } }).filter((c) => c && !(c.s === "올라감" && now - new Date(c.at).getTime() > CARD_REST) && (c.s !== "기다림" || new Date(c.v.until).getTime() > now));
    const opening = !!(cards && !cards.keys.length && cards.open && new Date(cards.open).getTime() > now);   // PC에서 등록을 열어 둔 동안만
    const box = $("cards"), sig = JSON.stringify([live.map((c) => [c.id, c.s, c.m]), cards && cards.keys.length, opening, cardBusy, cardWord]);
    if (sig === cardsDrawn) return;
    cardsDrawn = sig; const opened = [...box.querySelectorAll("details[open]")].map((d) => d.dataset.id); box.replaceChildren();
    if (cardWord) box.append(el("div", "cal-note say", cardWord));
    if (opening) {
      const e = el("div", "askup"), b = el("button", "go", cardBusy === "key" ? "하는 중" : canTouch() ? "지문 등록하기" : "이 폰은 지문이 안 돼"), a = el("div", "acts"); b.type = "button"; b.disabled = !!cardBusy || !canTouch(); b.addEventListener("click", phoneEnroll);
      a.append(b); e.append(el("div", "top", "처음 한 번만"), el("h3", "", "이 폰의 지문을 등록해 줘"), el("p", "", "앞으로 「올릴까?」 카드를 지문으로 눌러. 폰 비밀번호로 풀어도 돼."), a); box.append(e);
    }
    for (const c of live) {
      const v = c.v, wait = c.s === "기다림", card = el("div", "askup" + (wait ? "" : c.s === "올라감" ? " done" : c.s === "못 올림" ? " bad" : ""));
      card.append(el("div", "top", wait ? "올릴까?" : c.s === "올라감" ? "올라갔어" : c.s === "못 올림" ? "못 올렸어" : c.s), el("h3", "", v.what), el("div", "to", v.name + " · " + v.where));
      if (!wait && c.m) card.append(el("p", "", c.m));
      if (wait || c.s === "올리는 중") {
        for (const x of v.lines || []) card.append(el("p", "", x));
        const d = el("details"); d.dataset.id = c.id; d.open = opened.includes(c.id);
        d.append(el("summary", "", "바뀌는 파일 " + (v.files || []).length + "개 · 들어가는 일 " + (v.works || []).length + "개"));
        for (const x of v.works || []) d.append(el("div", "w", "· " + x));
        for (const x of v.files || []) d.append(el("div", "f", x));        card.append(d);
      }
      if (wait) {
        const acts = el("div", "acts"), no = el("button", "", "안 올려"), has = cards.keys.length > 0, yes = el("button", "go", cardBusy === c.id ? "하는 중" : !canTouch() ? "이 폰은 지문이 안 돼" : has ? "지문으로 올리기" : "지문 등록부터");
        no.type = yes.type = "button"; no.disabled = !!cardBusy; yes.disabled = !!cardBusy || !canTouch() || !has;
        if (!has && !opening) card.append(el("p", "", "아직 지문을 등록 안 했어. PC 창에 「지문 등록」이라고 말하면 여기서 등록할 수 있어."));
        yes.addEventListener("click", () => cardTouch(c)); no.addEventListener("click", () => { if (!cardBusy) cardSend(c.id, { op: "no", id: c.id }, "적는 중"); });
        acts.append(yes, no); card.append(acts);
      }
      box.append(card);
    }
  }

  // ── 정할 것 (7차): 네가 할 것을 한 칸으로 — 먼저 할 것 · 창이 기다리는 것 · 이번 주, 나머지는 접어 둔다 ──
  const WEEK_SHOW = 6, WIN_TODO_MS = 3 * 86400000;
  let todos = null, todosAt = null, todoOpen = "", todoForm = "";
  const todoBusy = new Map(), todoFold = new Set();
  function todoSay(text, undo) {
    const box = $("todo-say"); box.replaceChildren();
    if (text) { box.append(document.createTextNode(text)); if (undo) { const b = el("button", "undo", "되돌리기"); b.type = "button"; b.addEventListener("click", () => todoSend(undo, { op: "undo" }, "")); box.append(b); } }
    show("todo-say", !!text);
  }

  async function loadTodos() {
    const head = await db.from("zz_app_window_tail").select("at").eq("name", "todo.book").maybeSingle();
    if (head.error) return;
    if (!head.data) { todos = null; drawTodos(); drawBoard(); return; }   // PC 가 아직 옛것이면 옛 목록
    if (head.data.at !== todosAt || !todos) {
      const full = await db.from("zz_app_window_tail").select("turns,at").eq("name", "todo.book").maybeSingle();
      if (full.data && Array.isArray(full.data.turns) && full.data.turns[0]) { todos = full.data.turns[0]; todosAt = full.data.at; }
    }
    $("board").replaceChildren(); drawTodos();
  }

  async function todoSend(row, body, doing) {
    if (todoBusy.has(row.k)) return;
    todoBusy.set(row.k, doing || "되돌리는 중"); todoSay(""); drawTodos(true);
    const sent = await sendCal("cal-todo", { k: row.k, h: row.h || 0, ...body });
    if (sent.error) { todoBusy.delete(row.k); todoSay(sent.error); drawTodos(true); return; }
    watchCal({ id: sent.id, title: row.t }, (s) => { if (s) todoSay(s === "off" ? "PC가 켜지면 적혀" : "아직 적는 중이야"); }, async (ok, note) => {
      todoBusy.delete(row.k); todoForm = "";
      if (ok) { todoOpen = ""; todosAt = null; }
      const word = { done: "했다고 적었어", later: note, answer: "답을 적었어", undo: "되돌렸어" }[body.op];
      todoSay(ok ? "「" + row.t + "」 — " + word : "못 적었어 — " + note, ok && body.op !== "undo" ? row : null);
      if (tab === "board" && !chat) await loadTodos();
    });
  }

  function dueText(r) {
    if (!r.d) return "";
    const n = Math.round((utc(r.d) - utc(todayKey())) / 86400000);
    return n === 0 ? "오늘까지" : n === 1 ? "내일까지" : n > 1 ? shortDay(r.d) + "까지" : -n + "일 지남";
  }

  function todoCard(r, top) {
    const card = el("div", "td" + (top ? " top" : "")), busy = todoBusy.get(r.k), open = todoOpen === r.k, due = dueText(r);
    const t = el("button", "t", r.t); t.type = "button"; t.addEventListener("click", () => { todoOpen = open ? "" : r.k; todoForm = ""; drawTodos(true); });
    card.append(t);
    if (top && r.g) card.append(el("div", "gain", "하면 " + r.g));
    const by = el("div", "by"); if (due) by.append(el(r.h ? "b" : "span", "", due)); if (r.a === "정하기") by.append(el("span", "", "정할 것")); if (r.c || r.b) by.append(el("span", "", r.c || r.b)); if (!open && r.x) by.append(el("span", "hint", r.x.h ? "눌러서 하는 법 보기" : "눌러서 자세히")); else if (!open && r.m && !top) by.append(el("span", "", "눌러서 자세히")); card.append(by);
    if (open && r.x) card.append(howBox(r.x, r.t)); else if (open && r.m) card.append(el("div", "more-t", r.m));
    if (todoForm === r.k) {
      const f = el("textarea"); f.placeholder = "어떻게 할지 적어"; f.maxLength = 500; card.append(f);
      const acts = el("div", "acts"), no = el("button", "", "그만"), yes = el("button", "go", busy || "답 보내기"); no.type = yes.type = "button"; yes.disabled = no.disabled = !!busy;
      no.addEventListener("click", () => { todoForm = ""; drawTodos(true); });
      yes.addEventListener("click", () => { const text = f.value.trim(); if (!text) { f.focus(); return; } todoSend(r, { op: "answer", text }, "보내는 중"); });
      acts.append(no, yes); card.append(acts); setTimeout(() => f.focus(), 0);
    } else if (top || open || busy) {
      const acts = el("div", "acts"), a = el("button", "go", busy || (r.a === "정하기" ? "답하기" : "했어")), b = el("button", "", "나중에"); a.type = b.type = "button"; a.disabled = b.disabled = !!busy;
      a.addEventListener("click", () => { if (r.a === "정하기") { todoForm = r.k; todoOpen = r.k; drawTodos(true); } else todoSend(r, { op: "done" }, "적는 중"); });
      b.addEventListener("click", () => todoSend(r, { op: "later" }, "미루는 중"));
      if (r.a === "정하기") { const c = el("button", "", "끝났어"); c.type = "button"; c.disabled = !!busy; c.addEventListener("click", () => todoSend(r, { op: "done" }, "적는 중")); acts.append(a, c, b); } else acts.append(a, b);
      card.append(acts);
    }
    return card;
  }

  function drawTodos(force) {
    const box = $("todos");
    if (!force && todoForm && box.querySelector("textarea")) return;   // 답을 적는 중이면 다시 안 그린다
    box.replaceChildren(); if (!todos) return;
    const sec = (title, side) => { const s = el("div", "sec"); s.append(el("b", "", title)); if (side) s.append(el("span", "", side)); box.append(s); };
    const fold = (id, title, list, total) => {
      if (!list.length) return;
      const open = todoFold.has(id), f = el("button", "foldrow"); f.type = "button"; f.append(el("span", "", title + " " + (total || list.length)), el("span", "", open ? "접기" : "펼치기"));
      f.addEventListener("click", () => { if (open) todoFold.delete(id); else todoFold.add(id); drawTodos(true); }); box.append(f);
      if (open) for (const r of list) box.append(todoCard(r));
    };
    if (todos.top.length) { sec("먼저 할 것"); for (const r of todos.top) box.append(todoCard(r, true)); }
    const asks = wins.filter((w) => todoOf(w) && Date.now() - new Date(w.sum_at || 0).getTime() < WIN_TODO_MS);
    if (asks.length) {
      sec("창이 네 답을 기다려", "누르면 그 대화로");
      for (const w of asks) { const c = el("button", "td"); c.type = "button"; c.style.width = "100%"; c.style.textAlign = "left"; c.append(el("div", "t", todoOf(w))); const by = el("div", "by"); by.append(el("span", "", label(w)), el("span", "", ago(w.sum_at))); c.append(by); c.addEventListener("click", () => openChat({ kind: "win", name: w.name })); box.append(c); }
    }
    if (todos.week.length) { sec("이번 주"); for (const r of todos.week.slice(0, WEEK_SHOW)) box.append(todoCard(r)); fold("week", "이번 주 더", todos.week.slice(WEEK_SHOW)); }
    if (!todos.top.length && !asks.length && !todos.week.length) box.append(el("div", "empty", "지금 네가 할 것은 없어."));
    box.append(el("div", "sec"));
    fold("later", "다음에 할 것", todos.later, todos.n.later);
    fold("old", "날짜 지난 것", todos.old, todos.n.old);
  }

  // ── 메일 (14차): 온 메일마다 우리가 어디까지 해 놨는지. 보내는 것은 준범이 지문으로만 ──
  let mails = null, mailsAt = null; const mailOpen = new Set();
  async function loadMails() {
    const head = await db.from("zz_app_window_tail").select("at").eq("name", "mail.book").maybeSingle();
    if (head.error) return;
    if (!head.data) { mails = null; drawMails(); return; }
    if (head.data.at !== mailsAt || !mails) {
      const full = await db.from("zz_app_window_tail").select("turns,at").eq("name", "mail.book").maybeSingle();
      if (full.data && Array.isArray(full.data.turns) && full.data.turns[0]) {
        const got = full.data.turns[0];
        if (window.crypto && crypto.subtle) for (const m of [].concat(got.ready || [], got.ask || [])) if (m.z && !mailHash[m.z.id]) mailHash[m.z.id] = { c: m.z.c, h: await crypto.subtle.digest("SHA-256", new TextEncoder().encode(m.z.c)) };
        mails = got; mailsAt = full.data.at;
      }
    }
    if (!cards) await loadCards();   // 등록한 지문 번호가 거기 있다
    if (tab === "mail" && !chat && !(mailEdit && document.activeElement && document.activeElement.id === "mail-edit")) drawMails();   // 글을 고치는 동안에는 화면을 안 바꾼다
  }
  const mailBusy = new Map(), mailHash = {};   // 누르는 순간 바로 지문 창이 뜨게 미리 셈해 둔다
  let mailRead = null, mailEdit = null;   // 펼친 편지 {k, id} · 고치는 글 {k, text}
  function mailSay(text, undo) { const b = $("mail-say"); b.replaceChildren(); if (text) { b.append(document.createTextNode(text)); if (undo) { const u = el("button", "undo", "되돌리기"); u.type = "button"; u.addEventListener("click", () => mailSend(undo, "undo")); b.append(u); } } show("mail-say", !!text); }
  async function mailSend(m, op, more = {}) {
    if (mailBusy.has(m.k) && op !== "go") return;
    mailBusy.set(m.k, op === "go" ? "보내는 중" : op === "undo" ? "되돌리는 중" : "적는 중"); mailSay(""); drawMails();
    const sent = await sendCal("cal-mail", { op, k: m.k, ...more }), own = ["go", "edit", "gone", "notgone"].includes(op);
    if (sent.error) { mailBusy.delete(m.k); mailSay(sent.error); drawMails(); return; }
    watchCal({ id: sent.id, title: m.ask }, (s) => { if (s) mailSay(s === "off" ? "PC가 켜지면 적혀" : "아직 적는 중이야"); }, async (ok, note) => {
      mailBusy.delete(m.k); if (ok || own) mailsAt = null;
      if (op === "go") mailRead = null;
      if (op === "edit" && ok) { mailEdit = null; mailRead = null; }
      mailSay(own ? "「" + m.who + "」 — " + note.replace(/^[✅⚠️\s]+/u, "") : ok ? "「" + m.who + "」 — " + (op === "undo" ? "되돌렸어" : op === "open" ? "안 끝난 것으로 옮겼어" : "끝난 것으로 옮겼어") : "못 적었어 — " + note, ok && op === "done" ? m : null);
      if (tab === "mail" && !chat) await loadMails();
    });
  }
  // 지문은 화면에 보이는 그 편지(z.c)에 찍히고, 맞는지는 PC(app/mail_send.py)가 본다
  async function mailTouch(m) {
    if (mailBusy.has(m.k)) return;
    if (pcOld) { mailSay("PC가 꺼져 있어 — 켜지면 눌러 줘"); return; }
    const ready = mailHash[m.z.id];
    if (!ready || ready.c !== m.z.c || !cards || !cards.keys.length) { mailSay("편지를 다시 읽을게 — 한 번 더 눌러 줘"); delete mailHash[m.z.id]; mails = null; cards = null; loadMails(); return; }
    mailBusy.set(m.k, "지문을 대 줘"); drawMails();
    try {
      const got = await navigator.credentials.get({ publicKey: { challenge: ready.h, rpId: location.hostname, allowCredentials: cards.keys.map((k) => ({ type: "public-key", id: unb64u(k) })), userVerification: "required", timeout: 60000 } }), r = got.response;
      await mailSend(m, "go", { id: m.z.id, cred: b64u(got.rawId), cd: b64u(r.clientDataJSON), ad: b64u(r.authenticatorData), sig: b64u(r.signature) });
    } catch (e) { mailBusy.delete(m.k); mailSay(touchWhy(e).replace("폰 클로드 앱에서 말해 줘", "답장 글을 복사해서 보내 줘")); drawMails(); }
  }
  function mailLetter(m, c) {   // 나가는 것 전부를 보여 준다 — 받는 사람 · 보내는 주소 · 제목 · 글 · 파일
    let v; try { v = JSON.parse(m.z.c); } catch (e) { return; }
    const busy = mailBusy.get(m.k), box = el("div", "envl"), line = (a, b) => { const r = el("div", "ln"); r.append(el("span", "", a), el("b", "", b)); box.append(r); };
    line("받는 사람", (v.name && v.name !== v.addr ? v.name + "  " : "") + v.addr); line("보내는 주소", v.me); line("제목", v.subject);
    box.append(el("div", "letter", v.body));
    for (const f of v.files || []) { const b = el("div", "file"); b.append(el("span", "", f.n), el("b", "", f.s >= 1e6 ? (f.s / 1e6).toFixed(1) + "MB" : Math.max(1, Math.round(f.s / 1024)) + "KB")); box.append(b); }
    if (!(v.files || []).length) box.append(el("div", "none", "붙이는 파일 없음"));
    for (const w of v.warn || []) box.append(el("p", "warn", w));
    const acts = el("div", "acts"), yes = el("button", "go", busy || (canTouch() ? "지문으로 보내기" : "이 폰은 지문이 안 돼")), no = el("button", "", "닫기");
    yes.type = no.type = "button"; yes.disabled = !!busy || !canTouch(); no.disabled = !!busy;
    yes.addEventListener("click", () => mailTouch(m)); no.addEventListener("click", () => { mailRead = null; drawMails(); });
    acts.append(yes, no); box.append(acts); c.append(box);
  }
  function mailWrite(m, c) {
    const busy = mailBusy.get(m.k), box = el("div", "envl"), f = el("textarea"), acts = el("div", "acts"), yes = el("button", "go", busy || "이 글로 할게"), no = el("button", "", "그만");
    f.id = "mail-edit"; f.maxLength = 4000; f.value = mailEdit.text; f.placeholder = "답장 글을 적어"; f.addEventListener("input", () => { mailEdit.text = f.value; yes.disabled = !!busy || !f.value.trim(); });
    yes.type = no.type = "button"; yes.disabled = !!busy || !f.value.trim(); no.disabled = !!busy;
    yes.addEventListener("click", () => mailSend(m, "edit", { r: mailEdit.text })); no.addEventListener("click", () => { mailEdit = null; drawMails(); });
    acts.append(yes, no); box.append(el("h4", "", m.r ? "글 고치기" : "답장 쓰기"), f, acts); c.append(box);
  }
  function mailCard(m, kind) {
    const c = el("div", "ml " + kind), from = el("div", "from"), part = (t) => c.append(el("h4", "", t)), busy = mailBusy.get(m.k), late = m.d ? Math.round((utc(m.d) - utc(todayKey())) / 86400000) : 99;
    from.append(el("b", "", m.who), el("span", "", m.w)); if (m.d) from.append(el(late <= 3 ? "i" : "span", "", late < 0 ? -late + "일 지남" : late === 0 ? "오늘까지" : late === 1 ? "내일까지" : shortDay(m.d) + "까지")); c.append(from, el("h3", "", m.ask));
    if (m.x) c.append(el("p", "warn", m.x === 2 ? "메일 주소가 이상해. 그곳이 맞는지 전화로 먼저 확인해." : "돈이나 비밀번호 얘기가 있어. 보낸 곳이 맞는지 먼저 확인해."));
    if (m.t && kind !== "ready") { part("할 것"); c.append(el("p", "", m.t)); }
    if ((m.b || []).length) { part("앞서 부탁한 것도 봐"); for (const s of m.b) c.append(el("p", "", s)); }
    if (m.n && !m.s) { part("네가 정할 것"); c.append(el("p", "", m.n)); }
    if ((m.l || []).length) { part(m.s ? "이렇게 해 놨어" : "순서"); const ul = el("ul"); for (const s of m.l) ul.append(el("li", "", s)); c.append(ul); }
    const wide = (mailEdit && mailEdit.k === m.k) || (m.z && mailRead && mailRead.k === m.k && mailRead.id === m.z.id);   // 아래에 편지가 펼쳐져 있으면 같은 글을 두 번 안 보인다
    if (m.r && !wide) {
      const open = mailOpen.has(m.k), l = el("div", "letter" + (open ? "" : " cut"), m.r), b = el("button", "all", open ? "접기" : "답장 글 다 보기"); b.type = "button"; b.addEventListener("click", () => { if (open) mailOpen.delete(m.k); else mailOpen.add(m.k); drawMails(); });
      part(m.q ? "폰에서 고친 글" : m.s ? "보낼 글" : "써 둔 답장 글"); c.append(l, b);
    }
    if ((m.a || []).length) { part("붙어 온 파일"); for (const f of m.a) { const b = el("div", "file"); b.append(el("span", "", f.n + (f.why ? " — " + f.why : "")), el("b", f.k === "위험" ? "red" : "", f.k === "읽음" ? "✓ 읽었어" : f.k === "그림" ? "그림" : f.k)); c.append(b); } }
    for (const u of m.u || []) c.append(el("p", "warn", "수상한 주소: " + u));
    if (!wide || (mailEdit && mailEdit.k === m.k)) for (const f of m.f || []) { const b = el("div", "file"); b.append(el("span", "", f.n), el("b", "", f.s)); c.append(b); }
    const v = m.v, test = /^시험/.test(m.k), acts = el("div", "acts"), put = (cls, text, on, box) => { const b = el("button", cls, text); b.type = "button"; b.disabled = !!busy; b.addEventListener("click", () => on(b)); (box || acts).append(b); };
    if (v && v.s === "보냄") c.append(el("p", "sent", "✓ " + v.w + "에 답장 보냈어"));
    if (v && v.s === "못 보냄" && v.m) c.append(el("p", "warn", "아까 안 나갔어 — " + v.m));
    if (v && v.s === "보내는 중") c.append(el("p", "sent", "답장이 나가는 중이야"));
    if (v && v.s === "모름") {   // 나갔는지 모르면 또 보내지 않는다 — 준범이 보고 정한다
      const a = el("div", "acts"); c.append(el("p", "warn", "답장이 나갔는지 모르겠어. 보낸메일함을 보고 눌러 줘."));
      put("go", "나갔어", () => mailSend(m, "gone", { id: v.id }), a); put("", "안 나갔어", () => mailSend(m, "notgone", { id: v.id }), a); c.append(a);
    }
    if (m.y && !(v && v.s === "모름")) c.append(el("p", "to", m.y));
    if (mailEdit && mailEdit.k === m.k) { mailWrite(m, c); return c; }
    if (m.z && mailRead && mailRead.k === m.k) { if (mailRead.id === m.z.id) { mailLetter(m, c); return c; } mailRead = null; mailSay("「" + m.who + "」 편지가 그 사이 바뀌었어 — 다시 열어 봐 줘"); }   // 안 읽은 글에 지문이 찍히지 않게
    if (m.z) put("go", busy || "보내기", () => { mailRead = { k: m.k, id: m.z.id }; mailEdit = null; mailSay(""); drawMails(); });
    if (m.e) put(m.z || m.r ? "" : "go", m.r ? "고치기" : "답장 쓰기", () => { mailEdit = { k: m.k, text: m.r || "" }; mailRead = null; drawMails(); setTimeout(() => { const f = $("mail-edit"); if (f) f.focus(); }, 0); });
    if (m.r && !m.z) put("", "복사", (b) => copyText(m.r, b));
    if (!test) put("", !m.z && busy ? busy : "끝났어", () => mailSend(m, "done"));
    c.append(acts);
    return c;
  }
  const mailFold = new Set();
  function drawMails() {
    const box = $("mails"), g = mails; box.replaceChildren();
    if (!g) { box.append(el("div", "empty", "아직 안 올라왔어. PC가 켜져 있으면 곧 올라와.")); return; }
    const L = (k) => (Array.isArray(g[k]) ? g[k] : []);
    for (const [k, title, side] of [["ready", "확인하고 보내", "다 해 놨어"], ["ask", "네가 할 것", ""]]) {
      if (!L(k).length) continue;
      const s = el("div", "sec"); s.append(el("b", "", title + " " + L(k).length)); if (side) s.append(el("span", "", side)); box.append(s);
      for (const m of L(k)) box.append(mailCard(m, k));
    }
    if (!L("ready").length && !L("ask").length) box.append(el("div", "empty", "지금 네가 대응할 메일은 없어."));
    // 우리가 한 것 — 기관으로 묶는다. 담당자가 달라도 한 기관이면 한 카드(준범 12/30 17:55 「실적조사서와 콘코랩은 같은 기관이야」)
    const did = L("wait").map((m) => ({ m, wait: 1 })).concat(L("done").map((m) => ({ m }))), orgs = [...new Set(did.map((x) => x.m.g || x.m.who))];
    if (did.length) { const s = el("div", "sec"); s.append(el("b", "", "우리가 한 것 " + did.length), el("span", "", "보냈거나 끝난 것")); box.append(s); }
    for (const o of orgs) {
      const c = el("div", "td mdone"); c.append(el("div", "t", o));
      for (const { m, wait } of did.filter((x) => (x.m.g || x.m.who) === o)) {   // 「우리가 한 것」 이 먼저다 — 처음 부탁을 크게 적으면 안 한 것처럼 보인다
        const r = el("div", "did"), open = mailOpen.has(m.k), h = el("button", "line"); if (m.h) r.append(el("div", "sub", m.h)); h.type = "button"; h.append(el("b", "", "✓"), el("span", "", (m.p || m.ask))); if (wait) h.append(el("i", "", "답 기다리는 중")); r.append(h);
        h.addEventListener("click", () => { if (open) mailOpen.delete(m.k); else mailOpen.add(m.k); drawMails(); });
        if (open) { r.append(el("div", "more-t", m.who + " · " + m.w + " · 부탁받은 것: " + m.ask)); if (wait && m.t) r.append(el("div", "more-t", "다음: " + m.t)); if (!wait && m.o) { const a = el("div", "acts"), b = el("button", "", mailBusy.get(m.k) || "아직 안 끝났어"); b.type = "button"; b.disabled = mailBusy.has(m.k); b.addEventListener("click", () => mailSend(m, "open")); a.append(b); r.append(a); } }
        c.append(r);
      }
      box.append(c);
    }
    if (L("know").length) {
      const open = mailFold.has("know"), f = el("button", "foldrow"); f.type = "button"; f.append(el("span", "", "알아 두거나 챙길 것 " + L("know").length), el("span", "", open ? "접기" : "펼치기")); f.addEventListener("click", () => { if (open) mailFold.delete("know"); else mailFold.add("know"); drawMails(); }); box.append(f);
      if (open) for (const m of L("know")) { const c = el("div", "td"), by = el("div", "by"); c.append(el("div", "t", m.ask)); by.append(el("span", "", m.who), el("span", "", m.w)); if (m.d) by.append(el("span", "", shortDay(m.d) + "까지")); c.append(by); if (m.t) c.append(el("div", "more-t", m.t)); box.append(c); }
    }
  }

  // ── 지원사업 (12차): PC가 07:00 에 찾아 둔 것을 네 칸으로 — 할 것 · 공고 · 입찰 · 소식. 보기만 한다(「했어」는 정할 것 칸에서) ──
  let grants = null, grantsAt = null, gPart = "todo", gOpen = "";
  const gFold = new Set(), WEB = /^https?:\/\//;
  async function loadGrants() {
    const head = await db.from("zz_app_window_tail").select("at").eq("name", "grant.book").maybeSingle();
    if (head.error) return;
    if (!head.data) { grants = null; drawGrants(); return; }
    if (head.data.at !== grantsAt || !grants) {
      const full = await db.from("zz_app_window_tail").select("turns,at").eq("name", "grant.book").maybeSingle();
      if (full.data && Array.isArray(full.data.turns) && full.data.turns[0]) { grants = full.data.turns[0]; grantsAt = full.data.at; }
    }
    if (tab === "grant" && !chat) drawGrants();
  }
  function leftText(d, at) { const n = Math.round((utc(d) - utc(todayKey())) / 86400000); return n < 0 ? -n + "일 지남" : n === 0 ? "오늘" + at : n === 1 ? "내일" + at : shortDay(d) + at + " · " + n + "일 남음"; }
  function grantCard(r, part) {
    const id = part + "|" + r.t + "|" + (r.o || ""), open = gOpen === id, c = el("div", "td"), t = el("button", "t"), by = el("div", "by");
    t.type = "button"; if (r.f) t.append(el("span", "fresh", "새로")); t.append(document.createTextNode(r.t)); t.setAttribute("aria-expanded", open ? "true" : "false");
    t.addEventListener("click", () => { gOpen = open ? "" : id; drawGrants(); }); c.append(t);
    const n = r.d ? Math.round((utc(r.d) - utc(todayKey())) / 86400000) : 99;
    if (r.d) by.append(el(n <= 3 ? "b" : "span", "", leftText(r.d, r.c ? " " + r.c : "")));
    else if (part === "notice") by.append(el("span", "", "마감은 공고문에서"));
    for (const x of [r.r, r.p ? r.p + "원" : "", r.o, r.k, r.m]) if (x) by.append(el("span", "", x));
    if (!open && r.x) by.append(el("span", "hint", r.x.h ? "눌러서 하는 법 보기" : "눌러서 자세히")); else if (!open && WEB.test(r.l || "")) by.append(el("span", "hint", part === "news" ? "기사 보기" : "공고 보기"));
    c.append(by);
    if (open) {
      if (r.s) c.append(el("div", "more-t", "지금: " + r.s + (r.n ? " · " + r.n : "")));
      if (r.x) c.append(howBox(r.x, r.t));
      if (WEB.test(r.l || "")) { const b = el("div", "btns"), a = el("a", "", part === "news" ? "기사 열기" : part === "bid" ? "나라장터에서 보기" : "공고 열기"); a.href = r.l; a.target = "_blank"; a.rel = "noopener noreferrer"; b.append(a); c.append(b); }
    }
    return c;
  }
  function drawGrants() {
    const box = $("grants"), chips = $("g-chips"), g = grants; box.replaceChildren(); chips.replaceChildren();
    if (!g) { box.append(el("div", "empty", "아직 안 올라왔어. PC가 켜져 있으면 곧 올라와.")); return; }
    const L = (k) => (Array.isArray(g[k]) ? g[k] : []);
    for (const [k, name, n] of [["todo", "할 것", L("mine").length], ["notice", "공고", L("new").length + L("soon").length + L("open").length], ["bid", "입찰", L("bids").length], ["news", "소식", L("news").length + L("edu").length]]) {
      const b = el("button", gPart === k ? "on" : "", name); b.type = "button"; b.append(el("span", "", n)); b.addEventListener("click", () => { gPart = k; gOpen = ""; drawGrants(); $("v-grant").scrollTop = 0; }); chips.append(b);
    }
    const sec = (title, side) => { const s = el("div", "sec"); s.append(el("b", "", title)); if (side) s.append(el("span", "", side)); box.append(s); };
    const put = (title, side, list, none) => { if (!list.length && !none) return; sec(title, side); for (const r of list) box.append(grantCard(r, gPart)); if (!list.length) box.append(el("div", "empty", none)); };
    const fold = (id, title, n, body) => {
      if (!n) return;
      const open = gFold.has(id), f = el("button", "foldrow"); f.type = "button"; f.append(el("span", "", title + " " + n), el("span", "", open ? "접기" : "펼치기"));
      f.addEventListener("click", () => { if (open) gFold.delete(id); else gFold.add(id); drawGrants(); }); box.append(f); if (open) body();
    };
    const list = (rows) => () => { for (const r of rows) box.append(grantCard(r, gPart)); };
    if (L("bad").length) box.append(el("div", "gnote bad", "못 읽은 것 — " + L("bad").join(" · ")));
    if (g.day && g.day !== todayKey() && gPart !== "todo") box.append(el("div", "gnote", shortDay(g.day) + "에 찾은 거야. 오늘 것은 아직 안 왔어."));
    if (gPart === "todo") {
      const near = L("mine").filter((r) => r.d && (utc(r.d) - utc(todayKey())) / 86400000 <= 14), far = L("mine").filter((r) => !near.includes(r));
      put("네가 할 것", "2주 안", near, "2주 안에 네가 할 것은 없어.");
      fold("far", "그다음에 할 것", far.length, list(far));
      fold("ours", "클로드가 챙기는 것", L("ours").length, list(L("ours")));
      if (L("next").length) { sec("곧 뜰 공고", "작년 날짜로 어림"); for (const m of L("next")) { const c = el("div", "td"); c.append(el("div", "t", m.w)); c.append(el("div", "more-t", (m.l || []).join(" · "))); box.append(c); } }
      fold("done", "끝난 것", L("done").length, list(L("done")));
    } else if (gPart === "notice") {
      put("새로 뜬 것", "낼 수 있어 보여", L("new"), "오늘 새로 뜬 것은 없어.");
      put("곧 마감", "열흘 안", L("soon"));
      box.append(el("div", "gnote", "제목과 대상만 보고 골랐어. 되는지는 공고문을 봐야 해."));
      fold("open", "계속 열려 있는 것", L("open").length, list(L("open")));
      fold("cant", "우리는 못 내는 것", L("cant").length, list(L("cant")));
      fold("src", "찾은 곳", String(g.src || "").split(" · ").filter(Boolean).length, () => { box.append(el("div", "gnote", g.src)); });
      if (L("fail").length) box.append(el("div", "gnote bad", "오늘 못 읽은 곳 — " + L("fail").join(" · ")));
    } else if (gPart === "bid") {
      put("나라장터 입찰", "대구에서 낼 수 있는 것", L("bids"), "지금 낼 수 있는 입찰은 없어.");
      box.append(el("div", "gnote", "직접생산확인서가 있어야 하는지는 공고문을 봐야 해."));
    } else {
      put("대구 · 창업 · 소상공인 소식", "", L("news"), "오늘 소식은 없어.");
      put("배움과 행사", "", L("edu"));
    }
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
  function calReset() { mails = null; mailsAt = null; mailBusy.clear(); mailRead = mailEdit = null; grants = null; grantsAt = null; gOpen = ""; todos = null; todosAt = null; todoBusy.clear(); todoOpen = todoForm = ""; resetRead(); adding = false; book = null; bookAt = null; calDrawn = ""; calWait = false; deleting.clear(); calGen++; watching.clear(); calFails = []; calSay(""); picked = todayKey(); month = picked.slice(0, 7); }

  // 답을 못 본 달력 글은 폰에 적어 둔다 — 앱을 닫았다 열어도 다시 지켜보게
  function waitList() { try { const a = JSON.parse(localStorage.getItem(WAIT_KEY) || "[]"); return Array.isArray(a) ? a.filter((w) => w && w.id && w.title) : []; } catch (e) { return []; } }
  const waitSave = (list) => { try { localStorage.setItem(WAIT_KEY, JSON.stringify(list.slice(-20))); } catch (e) { /* 못 적어도 넣기는 간다 */ } };
  const waitDrop = (id) => waitSave(waitList().filter((w) => w.id !== id));
  const calSeen = () => !chat && tab === "cal" && document.visibilityState === "visible";

  // 넣기 칸 밖에서 받은 결과. 못 한 것은 달력을 눈앞에 보여 줬을 때만 폰에서 지운다
  function settle(w, ok, note) {
    deleting.delete(w.evId);
    if (ok) { waitDrop(w.id); calSay(w.batch ? "캘린더에 " + w.batch.ok + "개 넣었어" + (w.batch.left ? " · " + w.batch.left + "개 더 넣는 중" : "") : w.add ? "캘린더에 넣었어 — 「" + w.title + "」" : "캘린더에서 지웠어"); }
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
    resumeCal(); drawCal(); drawRing();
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

  // ── 8차: 「이게 뭔지 · 하는 법 · 말할 것」 — 달력과 정할 것이 같이 쓴다. 글은 PC(app/notes.py)가 나눠서 올린다 ──
  const PHONE_NO = /(?<![\d-])(0\d{1,2}-\d{3,4}-\d{4}|1\d{3}-\d{4})(?![\d-])/;
  async function copyText(text, b) {
    let done = false;
    try { await navigator.clipboard.writeText(text); done = true; } catch (e) {
      const t = el("textarea"); t.value = text; t.style.position = "fixed"; t.style.opacity = "0"; document.body.append(t); t.select(); try { done = document.execCommand("copy"); } catch (e2) { /* 아래에서 말한다 */ } t.remove();
    }
    const was = b.textContent; b.textContent = done ? "복사했어" : "복사가 안 돼 — 길게 눌러 줘"; setTimeout(() => { b.textContent = was; }, 1800);
  }
  function howBox(x, title) {
    const box = el("div", "how"), part = (name) => { const d = el("div"); d.append(el("h4", "", name)); box.append(d); return d; };
    if (x.w) part("이게 뭐냐면").append(el("p", "", x.w));
    if (x.h && x.h.length) { const ol = el("ol"); for (const s of x.h) ol.append(el("li", "", s)); part("하는 법").append(ol); }
    const no = (title + " " + (x.h || []).join(" ")).match(PHONE_NO);
    if (x.y || no) {
      const d = part(x.y ? "말할 것" : "전화"); if (x.y) d.append(el("div", "sayit", x.y));
      const btns = el("div", "btns");
      if (x.y) { const c = el("button", "", "복사"); c.type = "button"; c.addEventListener("click", (e) => { e.stopPropagation(); copyText(x.y, c); }); btns.append(c); }
      if (no) { const a = el("a", "", no[1] + " 전화"); a.href = "tel:" + no[1].replace(/-/g, ""); btns.append(a); }
      d.append(btns);
    }
    return box;
  }

  // ── 9차: 누르면 화면을 내리지 않고 그 자리에 창이 뜬다 (준범 12/29 23:34) ──
  let pop = null, aimed = "";   // pop = { day, id } — id 가 없으면 그날 일정 목록 · aimed = 알림을 누르고 와서 한 번 열 일정
  const dayName = (d) => shortDay(d) + (d === todayKey() ? " · 오늘" : "");
  function dropPop() { pop = null; show("evpop", false); }
  function openPop(day, id) {
    const was = !!pop; pop = { day, id: id || "" };
    if (!was) { $("evbox").style.transform = ""; if (!(history.state && history.state.sheet)) history.pushState({ sheet: 1 }, ""); }
    drawPop(true); show("evpop", true); if (!was) $("ev-x").focus({ preventScroll: true });
  }
  function closePop() { if (!pop) return; dropPop(); if (history.state && history.state.sheet) history.back(); }
  function drawPop(fresh) {
    if (!pop || !book) return;
    const list = byDay()[pop.day] || [], ev = list.find((e) => e.id === pop.id), main = $("ev-main"), at = fresh ? 0 : main.scrollTop;
    if (!list.length) { closePop(); return; }   // 보던 일정이 지워졌다
    if (pop.id && !ev) pop.id = "";
    $("ev-head").textContent = dayName(pop.day) + (ev ? "" : " · " + list.length + "개");
    show("ev-back", !!ev && list.length > 1); show("ev-add", !ev && pop.day >= todayKey());
    main.replaceChildren(); $("ev-foot").replaceChildren();
    if (ev) {
      const meta = el("div", "meta"); meta.append(el("span", "tag k-" + ev.k, ev.k), el("span", "", ev.s ? ev.s + (ev.e ? "~" + ev.e : "") : "종일"));
      if (ev.n > 1) meta.append(el("span", "", shortDay(ev.d) + "부터 " + ev.n + "일"));
      if (ev.p) meta.append(el("span", "", ev.p));
      if (ev.k !== "쉬는날" && alarmText(ev)) meta.append(el("span", "", alarmText(ev)));
      main.append(el("h3", "", ev.t), meta); if (ev.x) main.append(howBox(ev.x, ev.t));
      const btns = main.querySelector(".btns"); if (btns) $("ev-foot").append(btns);   // 복사 · 전화는 글이 길어도 늘 보이게 밑에 붙인다
      if (ev.a) { const x = el("button", "drop", deleting.has(ev.id) ? "지우는 중" : "이 일정 지우기"); x.type = "button"; x.disabled = deleting.has(ev.id); x.addEventListener("click", () => { removeEvent(ev); if (deleting.has(ev.id)) closePop(); }); main.append(x); }
    } else for (const e of list) main.append(evCard(e, e.s || "종일", () => openPop(pop.day, e.id)));
    main.scrollTop = at;
  }

  function evCard(ev, when, jump) {
    const row = el(jump ? "button" : "div", "ev"); if (jump) row.type = "button";
    const body = el("div", "body"), meta = el("div", "meta");
    meta.append(el("span", "tag k-" + ev.k, ev.k));
    if (ev.s && ev.e && !jump) meta.append(el("span", "", ev.s + "~" + ev.e));
    if (ev.n > 1) meta.append(el("span", "", shortDay(ev.d) + "부터 " + ev.n + "일"));
    if (ev.p) meta.append(el("span", "", ev.p));
    if (!jump && ev.k !== "쉬는날" && alarmText(ev)) meta.append(el("span", "", alarmText(ev)));
    if (ev.x) meta.append(el("span", "hint", ev.x.h ? "하는 법 보기" : "자세히"));
    if (jump) body.append(el("div", "name", ev.t), meta);
    else { const b = el("button", "open"); b.type = "button"; b.append(el("div", "name", ev.t), meta); b.addEventListener("click", () => openPop(picked, ev.id)); body.append(b); }
    row.append(el("div", "when", when), body);
    if (jump) row.addEventListener("click", jump);
    else if (ev.a) {
      const x = el("button", "del", deleting.has(ev.id) ? "지우는 중" : "지우기"); x.type = "button"; x.disabled = deleting.has(ev.id);
      x.addEventListener("click", () => removeEvent(ev));
      row.append(x);
    }
    return row;
  }

  function drawCal(force) {
    if (force) calDrawn = "";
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
      for (const ev of list.slice(0, 2)) c.append(el("span", "tag k-" + ev.k, ev.t.replace(/^\[[^\]]{1,8}\]\s*/, "").slice(0, 6)));   // 칸이 좁아 [지원금] 같은 머리말은 뺀다
      if (list.length > 2) c.append(el("span", "plus", "+" + (list.length - 2)));
      c.setAttribute("aria-label", shortDay(key) + " 일정 " + list.length + "개");
      c.addEventListener("click", () => { picked = key; month = key.slice(0, 7); drawCal(); if (list.length) openPop(key, list.length === 1 ? list[0].id : ""); });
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
      soon.append(evCard(ev, shortDay(at) + (ev.s ? " " + ev.s : ""), () => { picked = at; month = at.slice(0, 7); drawCal(); openPop(at, ev.id); }));
    }
    if (book && !next.length) soon.append(el("div", "empty", "다가오는 일정이 없어."));
    if (aimed && book) { const id = aimed; aimed = ""; if ((map[picked] || []).length) openPop(picked, id); }
    else drawPop();
  }

  function moveMonth(step) {
    const d = utc(month + "-01"); d.setUTCMonth(d.getUTCMonth() + step);
    month = d.toISOString().slice(0, 7); picked = month === todayKey().slice(0, 7) ? todayKey() : month + "-01"; drawCal();
  }

  async function sendCal(to, body, kind = "text", filePath = null) {
    const room = rooms.find((r) => r.folder === "자동");
    if (!room) return { error: "넣을 방을 못 찾았어" };
    const { data, error } = await db.from("zz_app_messages").insert({ room: room.id, kind, body: JSON.stringify(body), private: false, file_path: filePath, to_window: to }).select().single();
    return error ? { error: "못 보냈어 — " + error.message.slice(0, 60) } : { id: data.id };
  }

  // 일꾼이 「끝·못함」을 적을 때까지 그 글 한 줄만 본다. PC 가 꺼져 있으면 켜질 때까지 느리게 기다린다
  function watchCal(w, tell, done) {
    watching.add(w.id);
    const gen = calGen;
    let tries = 0, missing = 0;
    const look = async () => {
      if (gen !== calGen || !uid) return;   // 나갔으면 그만
      if (w.cancelled) { watching.delete(w.id); return; }   // 「그만」 누른 읽기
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

  // ── 5차: 말·캡쳐로 넣기. PC 일꾼이 cal-read 글을 읽어 JSON 답을 달면 칸을 채우거나 목록을 보인다. 넣는 건 늘 누른 것만 ──
  const CAL_PHOTO_MAX = 5, READ_LIMIT_MS = 180000;
  const CANT_READ = "지금은 못 읽었어 — 손으로 넣어 줘", NEED_PC = "PC가 켜져야 읽을 수 있어 — 아래 칸에 손으로 넣어도 돼";
  const TIMED = [[1440, "하루 전"], [120, "2시간 전"], [30, "30분 전"], [10, "10분 전"]], ALLDAY = [[900, "전날 아침 9시"], [180, "전날 밤 9시"]];
  const KIND3 = ["일정", "마감", "이슈"];
  let reading = null, calRec = null, found = [], editing = null, adding = false, touched = false;   // touched = 읽는 동안 아래 칸을 손댐
  const OFFLINE = "인터넷이 끊겼어 — 이어지면 다시 해 줘";
  // 말 받아쓰기 오류 → 쉬운 말 (대화 · 달력이 같이 쓴다). 빈 말 = 아무것도 안 보인다
  const MIC_WHY = { "not-allowed": "마이크 허락이 꺼져 있어 — 폰 설정에서 켜 줘", "service-not-allowed": "마이크 허락이 꺼져 있어 — 폰 설정에서 켜 줘", "no-speech": "말이 안 들렸어 — 다시 눌러 줘", network: "인터넷이 끊겼어", "audio-capture": "마이크를 못 찾았어", aborted: "" };
  const micWhy = (code, tail) => (Object.prototype.hasOwnProperty.call(MIC_WHY, code) ? MIC_WHY[code] : "말을 못 들었어 (" + code + ")" + (tail || ""));
  let remTimed = new Set([1440, 120]), remDay = new Set([900, 180]);
  const minutesOf = (allday) => [...(allday ? remDay : remTimed)].sort((a, b) => b - a);
  const blocked = (e) => (e.past || e.date < todayKey() ? "지난 날" : e.date > addDays(todayKey(), 365) ? "1년 넘게 남음" : "");
  const pickable = (f) => f.on && !f.done && !blocked(f.e);

  // 알림 분 → 말. 종일은 그날 0시부터 거꾸로 센 값이다
  function alarmName(min, allday) {
    if (!allday) return min === 0 ? "그 시각에" : min === 1440 ? "하루 전" : min && min % 1440 === 0 ? min / 1440 + "일 전" : min && min % 60 === 0 ? min / 60 + "시간 전" : min + "분 전";
    const days = Math.ceil(min / 1440), at = days * 1440 - min, h = Math.floor(at / 60), mm = at % 60;
    if (days < 1) return "그날 0시";
    const clock = h === 0 ? "자정" : h < 6 ? "새벽 " + h + "시" : h < 12 ? "아침 " + h + "시" : h === 12 ? "낮 12시" : h < 18 ? "낮 " + (h - 12) + "시" : "밤 " + (h - 12) + "시";
    return (days === 1 ? "전날 " : days + "일 전 ") + clock + (mm ? " " + mm + "분" : "");
  }
  const alarmText = (ev) => (ev.r === "d" ? "🔔 구글 기본" : Array.isArray(ev.r) && ev.r.length ? "🔔 " + ev.r.map((m) => alarmName(m, !ev.s)).join(" · ") : "");

  function drawRemind() {
    const allday = $("cf-allday").checked, set = allday ? remDay : remTimed, box = $("cf-remind");
    box.replaceChildren();
    for (const [m, name] of allday ? ALLDAY : TIMED) {
      const b = el("button", set.has(m) ? "on" : "", name); b.type = "button"; b.setAttribute("aria-pressed", String(set.has(m)));
      b.addEventListener("click", () => { if (set.has(m)) set.delete(m); else set.add(m); drawRemind(); drawFound(); });
      box.append(b);
    }
    $("cf-remind-t").textContent = set.size ? "알림" : "알림 — 없음";
  }

  function readState(text, busy, bad) {
    $("cf-state-t").textContent = text; show("cf-state", !!text); show("cf-stop", !!busy); $("cf-state").classList.toggle("bad", !!bad);
    $("cf-read").disabled = $("cf-photo").disabled = !!busy; $("cf-mic").disabled = !!busy && !calRec;
  }
  function stopRead() {   // 듣기·읽기를 그만둔다. 늦게 온 답은 버린다
    if (reading) { reading.cancelled = true; reading = null; }
    if (calRec) { const r = calRec; calRec = null; r.abort(); $("cf-mic").classList.remove("on"); }
    readState("");
  }
  function clearFound() { found = []; editing = null; show("cf-sure", false); drawFound(); }
  function resetRead() { stopRead(); clearFound(); $("cf-text").value = ""; }

  async function readReply(id) {
    for (let i = 0; i < 5; i++) {   // 일꾼은 「끝」을 먼저 적고 답을 단다
      const { data } = await db.from("zz_app_messages").select("body").eq("parent", id).maybeSingle();
      if (data) { try { return JSON.parse(data.body); } catch (e) { return null; } }
      await new Promise((r) => setTimeout(r, 1000));
    }
    return null;
  }

  async function readCal(kind, text, files) {
    stopRead(); clearFound(); formSay("");
    if (navigator.onLine === false) { readState(OFFLINE, false, true); return; }
    if (pcOld) { readState(NEED_PC, false, true); return; }
    touched = false;
    const job = reading = { since: Date.now() }, live = () => reading === job;
    const fail = (why) => { job.cancelled = true; reading = null; readState(why, false, true); };
    readState(files.length ? "사진 " + files.length + "장 읽는 중… " + files.length * 10 + "초쯤" : "읽는 중… 5초쯤", true);
    const paths = [];
    for (let i = 0; i < files.length; i++) {
      const up = await upload(files[i], i);
      if (!live()) return;
      if (up.error) { fail(navigator.onLine === false ? OFFLINE : "사진을 못 올렸어 — 다시 넣어 줘"); return; }
      paths.push(up.path);
    }
    const sent = await sendCal("cal-read", kind === "photo" ? {} : { text }, kind, paths.join("\n") || null);
    if (!live()) return;
    if (sent.error) { fail(sent.error); return; }
    job.id = sent.id;
    watchCal(job, (state) => {
      if (!live()) return;
      if (navigator.onLine === false) fail(OFFLINE);
      else if (state === "off") fail(NEED_PC);
      else if (Date.now() - job.since > READ_LIMIT_MS + files.length * 30000) fail(CANT_READ);   // 사진은 한 장씩 읽어서 장수만큼 더 기다린다
      else if (state === "slow") readState("아직 읽는 중이야…", true);
    }, async () => {
      if (!live()) return;
      const got = await readReply(job.id);
      if (!live()) return;
      reading = null; showFound(got);
    });
  }

  function showFound(got) {
    if (!got || !Array.isArray(got.events)) { readState(CANT_READ, false, true); return; }
    const str = (v) => (typeof v === "string" ? v : "");
    const rows = got.events.filter((e) => e && str(e.title) && /^\d{4}-\d\d-\d\d$/.test(str(e.date))).slice(0, 20)
      .map((e) => ({ title: e.title, date: e.date, start: str(e.start), end: str(e.start) && str(e.end), place: str(e.place), kind: KIND3.includes(e.kind) ? e.kind : "일정", sure: e.sure === true, past: e.past === true }));
    if (!rows.length) { readState(str(got.why) || "일정을 못 찾았어 — 날짜가 보이게 다시 넣어 줘", false, true); return; }
    readState(str(got.why));   // 읽었어도 까닭이 오면(되풀이 일정 등) 목록·칸 위에 보인다
    if (rows.length === 1 && !touched) { fill(rows[0]); if (str(got.why)) $("calform").scrollTop = 0; return; }
    found = rows.map((e) => ({ e, on: true, done: false })); drawFound();
  }

  function fill(e) {   // 읽은 것 하나를 아래 칸으로
    $("cf-title").value = e.title; $("cf-date").value = e.date; $("cf-allday").checked = !e.start; show("cf-times", !!e.start);
    $("cf-start").value = e.start; $("cf-end").value = e.end; $("cf-place").value = e.place;
    pickKind(e.kind); drawRemind(); show("cf-sure", !e.sure);
    const why = blocked(e);
    formSay(why ? (why === "지난 날" ? "지난 날에는 못 넣어 — 날짜를 바꿔 줘" : "1년 안 날짜만 넣을 수 있어") : "이렇게 읽었어 — 맞으면 넣기", !why);
    $("cf-msg").scrollIntoView({ block: "nearest" });   // 작은 폰에서도 「맞으면 넣기」가 보이게
  }

  // 「고치기」로 내려온 줄은 아래 칸을 바꾸는 대로 되쓴다 — 어느 단추로 넣어도 고친 값이 간다. 제목 · 시작 시각을 비운 동안은 앞의 값
  function fieldsChanged() {
    touched = true;
    if (!editing || editing.done) return;
    const e = editing.e, title = $("cf-title").value.trim(), date = $("cf-date").value, start = $("cf-start").value.slice(0, 5);
    if (title) e.title = title;
    if (date) { e.date = date; e.past = date < todayKey(); }
    if ($("cf-allday").checked) e.start = e.end = "";
    else if (start) { e.start = start; e.end = $("cf-end").value.slice(0, 5); }
    e.place = $("cf-place").value.trim(); e.kind = calKind; e.sure = true;
    show("cf-sure", false); drawFound();
  }

  function drawFound() {
    const box = $("cf-list"); box.replaceChildren(); show("cf-list", found.length > 0);
    for (const f of found) {
      const e = f.e, why = f.done ? "보냈어" : blocked(e);
      const row = el("div", "found" + (f.done ? " done" : why ? " past" : "") + (f === editing ? " editing" : ""));
      const c = el("input"); c.type = "checkbox"; c.checked = f.on && !why; c.disabled = !!why || adding; c.setAttribute("aria-label", e.title + " 고르기");
      c.addEventListener("change", () => { f.on = c.checked; drawFound(); });
      const body = el("div", "body"), meta = el("div", "meta");
      meta.append(el("span", "tag k-" + e.kind, e.kind));
      if (e.place) meta.append(el("span", "", e.place));
      if (why) meta.append(el("span", "", why)); else if (!e.sure) meta.append(el("span", "check", "확인해 줘"));
      body.append(el("div", "when", shortDay(e.date) + " · " + (e.start || "종일")), el("div", "name", e.title), meta);
      row.append(c, body);
      if (!why) {
        const b = el("button", "", "고치기"); b.type = "button";
        b.addEventListener("click", () => { if (adding || calWait) return; editing = f; fill(e); drawFound(); $("cf-title").scrollIntoView({ block: "center" }); });
        row.append(b);
      }
      box.append(row);
    }
    const n = found.filter(pickable).length, left = found.some((f) => !f.done && !blocked(f.e));
    show("cf-many", left); show("cf-sum", left);
    $("cf-many").textContent = n ? "고른 " + n + "개 넣기" : "넣을 것을 골라 줘"; $("cf-many").disabled = !n || adding || calWait;
    const names = (set, all) => all.filter(([m]) => set.has(m)).map((x) => x[1]).join(" · ") || "없음";
    $("cf-sum").textContent = "알림 — 시각 있는 것: " + names(remTimed, TIMED) + " / 종일: " + names(remDay, ALLDAY);
  }

  async function addMany() {
    const list = found.filter(pickable);
    if (!list.length || adding || calWait) return;
    const bad = list.find((f) => f.e.end && f.e.end <= f.e.start);
    if (bad) { formSay("「" + bad.e.title + "」 끝 시각이 시작보다 뒤여야 해"); return; }
    adding = true; $("cf-go").disabled = true; drawFound(); calSay(""); formSay("넣는 중…", true);
    const batch = { ok: 0, left: 0 };
    let failed = "", count = 0;
    for (const f of list) {
      const e = f.e, body = { title: e.title, date: e.date, start: e.start, end: e.end, kind: e.kind, place: e.place, remind: minutesOf(!e.start) };
      const sent = await sendCal("cal-add", body);
      if (sent.error) { failed = sent.error; break; }
      f.done = true; batch.left++; count++;
      const w = { id: sent.id, title: e.title, add: true };
      waitSave(waitList().concat(w));
      w.batch = batch;
      watchCal(w, () => {}, (ok, note) => { batch.left--; if (ok) batch.ok++; settle(w, ok, note); });
    }
    adding = false; $("cf-go").disabled = calWait;
    if (failed) { formSay(failed); drawFound(); return; }
    if (!batch.ok && batch.left) calSay(pcOld ? "PC가 켜지면 " + count + "개 들어가" : count + "개 넣는 중이야");
    picked = list[0].e.date; month = picked.slice(0, 7); formSay(""); closeSheet(); drawCal();
  }

  function calMic() {
    if (calRec) { calRec.stop(); return; }
    stopRead(); clearFound(); formSay(""); $("cf-text").value = "";
    let broke = "";
    const r = listen((t) => { if (calRec === r) $("cf-text").value = t.slice(0, 500); }, (err) => { broke = err; }, () => {
      if (calRec !== r) return;
      calRec = null; $("cf-mic").classList.remove("on");
      const t = $("cf-text").value.trim();
      if (broke) readState(micWhy(broke, " — 글로 적어도 돼"), false, true);
      else if (t) readCal("text", t, []); else readState("");
    });
    calRec = r; $("cf-mic").classList.add("on"); readState("듣는 중 — 다시 누르면 끝", true);
  }

  function readTyped() {
    if (reading || calRec) return;
    const t = $("cf-text").value.trim();
    if (t) readCal("text", t, []); else readState("읽을 말을 적어 줘", false, true);
  }

  function readPhotos(files) {
    if (!files.length) return;
    const why = files.length > CAL_PHOTO_MAX ? "사진은 " + CAL_PHOTO_MAX + "장까지야" : files.map(badPhoto).find(Boolean);
    if (why) { stopRead(); clearFound(); readState(why, false, true); } else readCal("photo", "", files);
  }

  function formSay(text, waiting) { $("cf-msg").textContent = text; $("cf-msg").classList.toggle("wait", !!waiting); }
  function pickKind(k) { calKind = k; for (const b of $("cf-kinds").children) { const on = b.dataset.k === k; b.className = on ? "on k-" + k : ""; b.setAttribute("aria-pressed", String(on)); } }

  function openSheet() {
    const today = todayKey();
    resetRead();
    if (!calWait) {
      remTimed = new Set([1440, 120]); remDay = new Set([900, 180]);
      for (const id of ["cf-title", "cf-start", "cf-end", "cf-place"]) $(id).value = "";
      $("cf-allday").checked = true; show("cf-times", false); pickKind("일정"); formSay("");
      $("cf-date").min = today; $("cf-date").max = addDays(today, 365); $("cf-date").value = picked < today ? today : picked;
    }
    drawRemind();
    $("cf-go").disabled = calWait || adding; dropPop(); show("calsheet", true); if (!(history.state && history.state.sheet)) history.pushState({ sheet: 1 }, "");
  }
  function closeSheet() { if ($("calsheet").classList.contains("hide")) return; resetRead(); show("calsheet", false); if (history.state && history.state.sheet) history.back(); }

  async function addEvent(e) {
    e.preventDefault();
    if (calWait || adding) return;
    const allday = $("cf-allday").checked, body = { title: $("cf-title").value.trim(), date: $("cf-date").value, start: allday ? "" : $("cf-start").value.slice(0, 5), end: allday ? "" : $("cf-end").value.slice(0, 5), kind: calKind, place: $("cf-place").value.trim(), remind: minutesOf(allday) };
    const why = !body.title ? "제목을 적어 줘" : !body.date ? "날짜를 골라 줘" : body.date < todayKey() ? "지난 날에는 못 넣어" : !allday && !body.start ? "시작 시각을 적어 줘" : body.end && body.end <= body.start ? "끝 시각이 시작보다 뒤여야 해" : "";
    if (why) { formSay(why); return; }
    const row = editing;   // 목록에서 「고치기」로 온 것이면 넣고 나서도 나머지를 남긴다
    const more = () => !!row && found.includes(row) && found.some((f) => f !== row && pickable(f));
    const tick = (text) => { row.done = true; editing = null; show("cf-sure", false); drawFound(); formSay(text, true); };
    calWait = true; $("cf-go").disabled = true; drawFound(); calSay(""); formSay("넣는 중…", true);
    const sent = await sendCal("cal-add", body);
    const stop = (text) => { calWait = false; $("cf-go").disabled = false; drawFound(); formSay(text); };
    if (sent.error) { stop(sent.error); return; }
    const w = { id: sent.id, title: body.title, add: true };
    waitSave(waitList().concat(w));
    // PC 가 꺼져 있거나 답이 늦으면 글은 쌓여 있다 — 칸을 닫고 다음 것도 넣을 수 있게 풀어 준다
    let left = false;
    const leave = (off) => {
      const note = (off ? "PC가 켜지면 들어가" : "아직 넣는 중이야") + " — 「" + body.title + "」";
      left = true; stop(""); if (more()) tick(note); else closeSheet(); calSay(note);
    };
    if (pcOld) leave(true);
    watchCal(w, (state) => { if (state && !left) leave(state === "off"); }, (ok, note) => {
      const open = !left && !$("calsheet").classList.contains("hide");
      if (!left) stop(ok ? "" : note || "못 넣었어");
      if (open && !ok && calSeen()) { waitDrop(w.id); return; }   // 까닭은 열린 칸에 보였다
      if (open && ok) { picked = body.date; month = picked.slice(0, 7); if (more()) tick("넣었어 — 나머지도 골라 넣어"); else closeSheet(); }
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
    for (const f of shown) { const b = el("button", (f.id === chat.folder ? "on" : "") + (f.lock ? " lock" : ""), f.title); b.type = "button"; b.addEventListener("click", () => { chat.folder = f.id; drawPick(); }); c.append(b); }
    if (!chat.more && menu.folders.some((f) => f.more)) { const b = el("button", "more-f", "더 보기"); b.type = "button"; b.addEventListener("click", () => { chat.more = true; drawPick(); }); c.append(b); }
    box.append(c);
    const now = menu.folders.find((f) => f.id === chat.folder);
    if (now && now.lock) box.append(el("p", "warn", "「" + now.title + "」는 PC에서 한 번 열어 줘야 폰에서 켤 수 있어. 오르카에서 그 폴더로 클로드를 켜고 「이 폴더 믿기」를 누르면 돼."));
    else if (menu.folders.some((f) => f.lock && (!f.more || chat.more))) box.append(el("p", "", "흐린 폴더는 PC에서 한 번 열어 줘야 해."));
  }

  function head() {
    drawPick(); show("off", chat.kind === "win" && !!winOf(chat.name) && !winOf(chat.name).asleep);
    if (chat.kind === "new") { show("brief", false); show("working", !!chat.sent); $("title").textContent = "새로 켜기"; $("sub").replaceChildren(); if (!picks.length) $("text").placeholder = "시킬 일을 적어"; show("privbox", false); $("private").checked = false; return; }
    if (chat.kind === "room") { show("brief", false); show("working", false); $("title").textContent = chat.room.title; $("text").placeholder = "지시나 물음을 적어"; show("privbox", true); return; }
    const w = winOf(chat.name);
    $("title").textContent = w ? label(w) : chat.name;
    const sub = $("sub"); sub.replaceChildren();
    if (w) { const s = stateOf(w); sub.append(el("span", "dot" + (s === "busy" ? " busy" : s === "wait" ? " wait" : "")), document.createTextNode(stateText[s] + " · " + folderTitle(areaOf(w)))); }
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
      for (const m of msgs) out.push(m.role === "me" ? { key: "m" + m.id + m.status, ms: m.id, cls: "me phone", text: m.body, photo: m.kind === "photo" ? m.file_path : null } : { key: "m" + m.id, ms: m.id, cls: "cl", text: plain(m.body), photo: m.file_path || null });
      return out;
    }
    if (chat.kind === "win") {
      for (const t of turns) out.push({ key: "t" + t.at + t.who, ms: new Date(t.at + "Z").getTime() || 0, cls: t.who === "me" ? "me" : "cl", text: t.who === "me" ? t.text : plain(t.text) });
      for (const m of msgs) {
        const ms = new Date(m.created_at).getTime();
        if (m.role === "me") {
          const mark = { "새것": "보내는 중", "처리중": "PC가 넘기는 중", "끝": "받음", "못함": "⚠ " + (m.note || "못 넘김") }[m.status] || "";
          out.push({ key: "m" + m.id + m.status, ms, cls: "me phone", text: m.body, photo: m.kind === "photo" ? m.file_path : null, tag: ["폰에서 보냄", fmt(ms), mark].filter(Boolean).join(" · "), right: true });
        } else out.push({ key: "m" + m.id, ms, cls: "cl", text: plain(m.body), photo: m.file_path || null, tag: "폰으로 답 · " + fmt(ms) });
      }
    } else {
      const kids = (id) => msgs.filter((r) => r.parent === id);
      const push = (m) => {
        const ms = new Date(m.created_at).getTime();
        if (m.role === "me") {
          const mark = { "새것": "보냄", "처리중": "PC가 보는 중", "끝": "✓ " + (m.note || ""), "못함": "⚠ " + (m.note || "") }[m.status] || "";
          out.push({ key: "m" + m.id + m.status, ms, cls: "me", text: (m.kind === "photo" && !m.file_path ? "[사진] " : "") + m.body, photo: m.kind === "photo" ? m.file_path : null, tag: [fmt(ms), m.private ? "사적" : "", mark.trim()].filter(Boolean).join(" · "), right: true });
        } else {
          out.push({ key: "m" + m.id, ms, cls: "cl", text: plain(m.body), photo: m.file_path || null, tag: fmt(ms), id: m.id, parent: m.parent });
        }
      };
      for (const m of msgs.filter((r) => !r.parent)) { push(m); kids(m.id).forEach(push); }
      return out;   // 방은 글과 답이 붙어 있어야 해서 번호 순 그대로
    }
    return out.sort((a, b) => a.ms - b.ms);
  }

  const photoUrl = new Map();
  async function addPhoto(node, path, stay) {
    const img = el("img", "photo"); img.alt = "사진"; node.prepend(img);
    if (stay) img.addEventListener("load", () => { const v = $("v-chat"); v.scrollTop = v.scrollHeight; });   // 사진은 늦게 떠서 대화 끝을 밀어 올린다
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
      if (i.photo) for (const path of i.photo.split("\n").reverse()) addPhoto(node, path, first || atEnd);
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

  const badPhoto = (f) => (!TYPES[extOf(f)] ? "jpg·png·webp·heic 사진만 돼" : f.size > 10 * 1024 * 1024 ? "사진은 한 장에 10MB 까지야" : "");
  async function upload(file, i) {   // 사진 한 장을 내 자리에 올린다 (대화 · 달력 읽기가 같이 쓴다)
    const ext = extOf(file), path = uid + "/" + Date.now() + "-" + i + "." + ext;
    const up = await db.storage.from(BUCKET).upload(path, file, { contentType: file.type || TYPES[ext], upsert: false });
    return { path, error: up.error };
  }

  function addPicks(files) {
    let why = "";
    for (const f of files) {
      if (badPhoto(f)) why = badPhoto(f);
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
        const up = await upload(p.file, i);
        if (up.error) { $("state").textContent = (i + 1) + "번째 사진을 못 올렸어 — 다시 누르면 이어서 보내 (" + up.error.message.slice(0, 40) + ")"; return; }
        p.path = up.path;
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

  // ── 6차: 이 폰에서 알림 켜기. 폰의 알림 주소를 PC 일꾼에게 알려 주면, 일정 알림 시각마다 앱이 울린다 ──
  const RING_KEY = "zz_ring", canRing = "Notification" in window && "serviceWorker" in navigator && "PushManager" in window && !!cfg.ring;
  let ringBusy = "", ringSynced = false;
  const ringBytes = (t) => Uint8Array.from(atob(t.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  const ringKept = () => { try { return localStorage.getItem(RING_KEY) || ""; } catch (e) { return ""; } };
  const ringKeep = (v) => { try { localStorage.setItem(RING_KEY, v); } catch (e) { /* 못 적으면 다음에 단추가 다시 보인다 */ } };
  const ringReg = () => Promise.race([navigator.serviceWorker.ready, new Promise((_, no) => setTimeout(() => no(new Error("앱을 껐다 켜고 다시 눌러 줘")), 8000))]);

  async function drawRing() {
    const box = $("ring"), go = $("ring-go");
    if (!canRing) { $("ring-t").textContent = "여기서는 알림이 안 돼 — 폰에 설치한 찐컷 앱에서 켜 줘"; show("ring-go", false); show("ring", true); return; }
    const shut = Notification.permission === "denied";
    const sub = Notification.permission === "granted" ? await ringReg().then((r) => r.pushManager.getSubscription()).catch(() => null) : null;
    const on = !!sub && ringKept() === sub.endpoint;
    box.classList.toggle("want", !on && !shut);
    $("v-cal").insertBefore(box, on ? null : $("cal-grid"));   // 켜졌으면 맨 아래로 물러난다
    $("ring-t").textContent = ringBusy || (shut ? "알림이 막혀 있어 — 폰 설정 → 앱 → 찐컷 → 알림을 켜 줘" : on ? "🔔 이 폰에서 알림이 켜져 있어" : "🔔 일정 시간에 이 폰이 울리게 할까?");
    go.textContent = on ? "울려 보기" : "알림 켜기"; go.disabled = !!ringBusy; go.onclick = on ? ringTest : ringOn;
    show("ring-go", !shut); show("ring", true);
    if (sub && !on && ringKept() && !ringSynced && !ringBusy) { ringSynced = true; ringTell(sub, true); }   // 폰이 알림 주소를 바꿨으면 조용히 다시 알려 준다
  }

  async function ringTell(sub, quiet) {
    const sent = await sendCal("cal-ring", { sub: sub.toJSON() });
    if (sent.error) throw new Error(sent.error);
    watchCal({ id: sent.id, title: "알림" }, (s) => { if (!quiet && s) calSay(s === "off" ? "PC가 켜지면 알림이 켜져" : "아직 켜는 중이야"); }, (ok, note) => {
      ringBusy = "";
      if (ok) ringKeep(sub.endpoint);
      if (!quiet) { if (ok) calSay("🔔 알림을 켰어 — 방금 폰이 한 번 울렸을 거야. 안 울렸으면 폰 설정 → 앱 → 찐컷 → 알림에서 소리를 켜 줘"); else calFail(sent.id, "알림을 못 켰어 — " + note); }
      drawRing();
    });
  }

  async function ringOn() {
    if (ringBusy) return;
    try {
      if ((await Notification.requestPermission()) !== "granted") { drawRing(); return; }
      ringBusy = "켜는 중…"; drawRing();
      const reg = await ringReg(), old = await reg.pushManager.getSubscription();
      if (old) await old.unsubscribe();   // 누를 때마다 새 주소로 — 옛 열쇠로 묶인 주소가 남지 않게
      await ringTell(await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: ringBytes(cfg.ring) }));
    } catch (e) { ringBusy = ""; calFail("ring", "알림을 못 켰어 — " + String(e.message || e).slice(0, 80)); drawRing(); }
  }

  async function ringTest() {
    if (ringBusy) return;
    ringBusy = "보내는 중…"; drawRing();
    const sent = await sendCal("cal-ring", { test: true, to: ringKept() });
    if (sent.error) { ringBusy = ""; calFail("ring", sent.error); drawRing(); return; }
    watchCal({ id: sent.id, title: "알림" }, (s) => { if (s) calSay(s === "off" ? "PC가 켜져야 울려 볼 수 있어" : "아직 보내는 중이야"); }, (ok, note) => { ringBusy = ""; if (ok) calSay("🔔 보냈어 — 폰이 울렸어?"); else { ringKeep(""); calFail(sent.id, note); } drawRing(); });
  }

  const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
  let rec = null;
  function listen(onText, onError, onEnd) {   // 말 받아쓰기 하나 켜기 (대화 · 달력이 같이 쓴다)
    const r = new Rec(); r.lang = "ko-KR"; r.interimResults = true;
    r.onresult = (e) => onText(Array.from(e.results).map((x) => x[0].transcript).join(""));
    r.onerror = (e) => onError(e.error);
    r.onend = onEnd;
    r.start();
    return r;
  }
  function mic() {
    if (!Rec) { $("state").textContent = "이 브라우저는 말 듣기가 안 돼 — 글로 적어 줘"; return; }
    if (rec) { rec.stop(); return; }
    $("mic").classList.add("on"); $("state").textContent = "듣는 중 — 다시 누르면 끝";
    rec = listen((t) => { $("text").value = t; grow(); }, (err) => { $("state").textContent = micWhy(err); },
      () => { rec = null; $("mic").classList.remove("on"); if ($("text").value.trim()) { $("state").textContent = ""; send("ask"); } });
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
  document.querySelectorAll("#tabs button").forEach((b) => b.addEventListener("click", () => {
    if (b.dataset.tab === "jj") {   // 12/31 찐찐 — 우리 엔진 찐찐 1차작과 말하는 방(PC 일꾼이 노트북의 찐찐에게 묻는다)
      const r = rooms.find((x) => x.folder === "찐찐");
      if (r) openChat({ kind: "room", room: r }); else $("state").textContent = "찐찐 방을 아직 못 읽었어 — 잠깐 뒤에 다시";
      return;
    }
    tab = b.dataset.tab; route(); }));
  window.addEventListener("popstate", () => { resetRead(); show("calsheet", false); dropPop(); });   // 폰 뒤로 가기 = 넣기 칸 · 일정 창 닫기
  $("cal-prev").addEventListener("click", () => moveMonth(-1));
  $("cal-next").addEventListener("click", () => moveMonth(1));
  $("cal-today").addEventListener("click", () => { picked = todayKey(); month = picked.slice(0, 7); drawCal(); });
  $("cal-add").addEventListener("click", openSheet);
  $("ev-x").addEventListener("click", closePop); $("ev-back").addEventListener("click", () => { if (pop) openPop(pop.day, ""); }); $("ev-add").addEventListener("click", openSheet);
  $("evpop").addEventListener("click", (e) => { if (e.target === $("evpop")) closePop(); });
  window.addEventListener("keydown", (e) => { if (e.key === "Escape") closePop(); });
  {   // 위쪽 손잡이를 잡고 아래로 쓸면 닫힌다
    let from = null, by = 0; const box = $("evbox"), bar = $("ev-bar");
    bar.addEventListener("touchstart", (e) => { from = e.touches[0].clientY; by = 0; box.style.transition = "none"; }, { passive: true });
    bar.addEventListener("touchmove", (e) => { if (from === null) return; by = Math.max(0, e.touches[0].clientY - from); box.style.transform = "translateY(" + by + "px)"; }, { passive: true });
    const end = () => { if (from === null) return; from = null; box.style.transition = ""; if (by > 80) closePop(); else box.style.transform = ""; };
    bar.addEventListener("touchend", end); bar.addEventListener("touchcancel", end);
  }
  backHere();
  if ("serviceWorker" in navigator) navigator.serviceWorker.addEventListener("message", (e) => { const d = e.data; if (!uid || !(d === "cal" || (d && d.cal))) return; chat = null; if (d.g === "card") { tab = "wins"; cardsAt = null; route(); return; } if (d.g === "grant" || d.g === "board" || String(d.g).startsWith("mail")) { tab = String(d.g).startsWith("mail") ? "mail" : d.g; route(); return; } tab = "cal"; if (d.cal) aimCal(d.g); calDrawn = ""; route(); });
  $("cal-say").addEventListener("click", () => { calFails = []; calSay(""); });
  $("cf-close").addEventListener("click", closeSheet);
  $("calsheet").addEventListener("click", (e) => { if (e.target === $("calsheet")) closeSheet(); });
  $("cf-allday").addEventListener("change", () => { show("cf-times", !$("cf-allday").checked); drawRemind(); fieldsChanged(); });
  for (const id of ["cf-title", "cf-date", "cf-start", "cf-end", "cf-place"]) for (const type of ["input", "change"]) $(id).addEventListener(type, fieldsChanged);
  show("cf-mic", !!Rec);   // 폰이 말 받아쓰기를 못 하면 단추를 숨긴다
  $("cf-mic").addEventListener("click", calMic);
  $("cf-read").addEventListener("click", readTyped);
  $("cf-text").addEventListener("keydown", (e) => { if (e.key !== "Enter") return; e.preventDefault(); if (!e.isComposing) readTyped(); });   // 엔터가 「넣기」로 새지 않게
  $("cf-photo").addEventListener("click", () => $("cf-file").click());
  $("cf-file").addEventListener("change", (e) => { const files = [...e.target.files]; e.target.value = ""; readPhotos(files); });
  $("cf-stop").addEventListener("click", stopRead);
  $("cf-many").addEventListener("click", addMany);
  for (const b of $("cf-kinds").children) b.addEventListener("click", () => { pickKind(b.dataset.k); fieldsChanged(); });
  $("calform").addEventListener("submit", addEvent);
  $("send").addEventListener("click", () => send("text"));
  $("mic").addEventListener("click", mic);
  $("plus").addEventListener("click", () => $("opts").classList.toggle("hide"));
  $("off").addEventListener("click", async () => {   // 오르카처럼 한 번 더 묻는다. PC도 끄기 바로 앞에서 다시 본다
    const w = chat && chat.kind === "win" && winOf(chat.name); if (!w) return;
    if (pcOld) { $("state").textContent = "PC가 꺼져 있어서 못 꺼"; return; }
    const why = w.busy ? "지금 일하는 중이야. 끄면 하던 일이 중간에 멈춰." : w.back ? "뒤에서 도는 일이 있어. 끄면 그 일도 같이 멈춰." : "목록에서 없어져. 대화 기록은 PC에 남아 있어.";
    if (!confirm("「" + label(w) + "」\n진짜 꺼도 돼?\n\n" + why)) return;
    await post("text", w.busy || w.back ? "⏻ 그래도 끄기" : "⏻ 끄기");
  });
  $("photo").addEventListener("click", () => $("file").click());
  $("file").addEventListener("change", (e) => { addPicks([...e.target.files]); e.target.value = ""; });
  $("text").addEventListener("input", grow);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && uid) { ticks = 4; tick(); } });
  db.auth.onAuthStateChange((event) => { if (event === "SIGNED_OUT") { chat = null; route(); } });
  route();
})();

// 폰 「앱 설치」(홈 화면·앱 서랍에 찐컷 아이콘) — 캐시 없는 최소 워커
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
