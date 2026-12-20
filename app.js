/* Haunty auf dem iPhone: notieren, Aufgaben abhaken, Notizen, Termine und Abos lesen, auch wenn der PC aus ist.
   Daten kommen als verschlüsseltes Paket aus dem privaten Repo haunty-daten, Änderungen gehen einzeln und verschlüsselt
   dorthin zurück (Aufbau: tools/mobil-sync.js im Haunty-Repo). Hier im öffentlichen Code steht nichts aus den Daten. */
(() => {
"use strict";
const L = HauntyLogik, K = HauntyKrypto;
const API = "https://api.github.com/repos/OdinKakaJesus/haunty-daten";
const TOKEN_URL = "https://github.com/settings/personal-access-tokens/new?name=Haunty+iPhone&description=Nur+das+Repo+haunty-daten&target_name=OdinKakaJesus&expires_in=none&contents=write";
const $ = s => document.querySelector(s);
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => "&#" + c.charCodeAt(0) + ";");
const ico = n => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n]}</svg>`;
const ghost = (mood, w) => `<svg class="ghost" width="${w}" height="${Math.round(w * 20 / 26)}" viewBox="0 0 26 20" shape-rendering="crispEdges" aria-hidden="true">${GHOST[mood]}</svg>`;
const dm = ms => new Date(ms).toLocaleDateString("de-DE", { day: "numeric", month: "long" });
const clock = ms => new Date(ms).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
const eur = n => n.toLocaleString("de-DE", { style: "currency", currency: "EUR" });

// ---------- Was auf dem iPhone liegt ----------
const store = {
  get(k, d) { try { const v = localStorage.getItem("haunty." + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { localStorage.setItem("haunty." + k, JSON.stringify(v)); }
};
// Das Paket liegt verschlüsselt, wie es kam: So ist der letzte Stand beim Öffnen sofort da.
const box = {
  async load() { const r = await (await caches.open("daten")).match("paket"); return r ? r.text() : null; },
  async save(b) { await (await caches.open("daten")).put("paket", new Response(b)); }
};
const S = { pkg: null, html: {}, ops: store.get("ops", []), seen: store.get("seen", []), at: store.get("at", 0), tree: store.get("tree", ""), open: store.get("open", { offen: true }),
  draft: store.get("draft", ""), to: store.get("to", "Allgemein"), day: 0, tab: "start", proj: null, note: null, hist: [], y: 0, q: "", nq: "", pop: null, setup: false, here: false, net: true, problem: "", unsent: "", busy: false };   // problem: beim Holen, unsent: beim Senden
let token = store.get("token", ""), code = store.get("code", ""), key = null;
const saveOps = () => store.set("ops", S.ops);

// ---------- GitHub ----------
async function gh(path, opts = {}) {
  let res;
  try {
    res = await fetch(API + path, { method: opts.method || "GET", cache: "no-store", signal: AbortSignal.timeout(30000), body: opts.body ? JSON.stringify(opts.body) : undefined,
      headers: { Authorization: "Bearer " + (opts.token || token), Accept: opts.raw ? "application/vnd.github.raw+json" : "application/vnd.github+json" } });
  } catch { throw Object.assign(new Error("Kein Internet."), { net: true }); }
  if (!res.ok) throw Object.assign(new Error(res.status === 401 ? "Der GitHub-Zugang ist ungültig oder abgelaufen."
    : res.status === 404 ? "Der GitHub-Zugang gilt, aber nicht für haunty-daten. Wähle das Repo bei GitHub unter „Only select repositories“ aus."
    : res.status === 403 ? "Dem GitHub-Zugang fehlt ein Recht: „Contents“ muss bei GitHub auf „Read and write“ stehen." : "GitHub antwortet mit " + res.status + "."), { status: res.status });
  return opts.raw ? res.text() : res.json();
}
const readStand = async t => { const c = (await gh("/branches/stand", { token: t })).commit; return { sha: c.sha, at: Date.parse(c.commit.committer.date), tree: c.commit.tree.sha }; };
const readPack = (sha, t) => gh("/contents/paket.txt?ref=" + sha, { raw: true, token: t });

/** Darf der Zugang lesen und schreiben? Die Schreibprobe ändert nichts: Ohne die Prüfsumme der alten Fassung lehnt GitHub mit 422 ab. */
async function checkToken(t) {
  const st = await readStand(t);
  try { await gh("/contents/README.md", { method: "PUT", token: t, body: { message: "Probe", branch: "eingang", content: "" } }); }
  catch (e) { if (e.status !== 422 && e.status !== 409) throw e; }
  return st;
}
/** Neuen Stand holen. Das Paket lädt nur, wenn sich etwas geändert hat. */
async function refresh() {
  if (!key || S.busy) return;
  S.busy = true;
  try {
    const st = await readStand();
    if (st.tree !== S.tree || !S.pkg) {
      const raw = await readPack(st.sha);
      usePackage(await K.open(key, raw, "paket")); await box.save(raw);
    }
    keepStand(st);
  } catch (e) { if (e.net) S.net = false; else S.problem = e.message; }
  S.busy = false; redraw();
}
function usePackage(pkg) { S.pkg = pkg; S.html = {}; S.ops = L.pending(pkg, S.ops); saveOps(); }

/** Offene Änderungen der Reihe nach hochladen. Ohne Internet bleiben sie liegen und gehen beim nächsten Mal raus. */
let flushing = false;
async function flush() {
  if (flushing || !key) return;
  flushing = true;
  for (let o, tries = 0; (o = S.ops.find(x => !x.sent));) {
    try {
      const { sent, sha, path, label, tried, again, ...plain } = o;
      // again: liegt mit dem alten Schlüssel dort und wird ersetzt. Ist sie weg, hat der PC sie schon und trägt sie nicht doppelt ein.
      const old = again && (await gh("/contents/" + path + "?ref=eingang").catch(e => { if (e.status === 404) return null; throw e; }));
      if (navigator.onLine !== false && !tried) { o.tried = true; saveOps(); }   // ab jetzt kann sie angekommen sein, auch ohne Antwort
      const r = await gh("/contents/" + path, { method: "PUT", body: { message: "neu", branch: "eingang", content: btoa(await K.seal(key, plain, "aenderung")), ...(old && { sha: old.sha }) } });
      delete o.again; o.sent = true; o.sha = r.content.sha; tries = 0; S.net = true;
    } catch (e) {
      if (e.status === 422) o.sent = true;   // liegt schon dort, nur die Antwort ging verloren
      else if (e.status === 409 && tries++ < 4) await new Promise(r => setTimeout(r, 400 * tries));   // PC und iPhone gleichzeitig
      else { if (e.net) S.net = false; else S.unsent = e.message; break; }
    }
    saveOps();
  }
  if (S.ops.every(o => o.sent)) S.unsent = "";
  flushing = false; redraw();
}
function send(op, label) {
  const id = Array.from(crypto.getRandomValues(new Uint8Array(6)), b => b.toString(16).padStart(2, "0")).join(""), at = Date.now();
  S.ops.push({ id, at, ...op, label, path: "eingang/" + at + "-" + id + ".txt" });
  saveOps(); flush();
  return id;
}
async function undo(id) {
  const o = S.ops.find(x => x.id === id), late = "Das geht nicht mehr, der PC hat es schon.";
  if (!o || !L.canUndo(id, S.ops)) return toast(late);
  while (flushing) await new Promise(r => setTimeout(r, 100));   // erst fertig senden, dann zurückholen
  if (o.tried && !o.sent) {   // vielleicht schon angekommen: noch einmal senden klärt das
    await flush();
    if (!S.ops.includes(o)) return toast(late);
    if (!o.sent) return toast(S.net ? "Gerade nicht möglich: " + S.unsent : "Kein Internet, gerade nicht möglich.");
  }
  try {
    if (o.sent) await gh("/contents/" + o.path, { method: "DELETE", body: { message: "zurück", branch: "eingang", sha: o.sha || (await gh("/contents/" + o.path + "?ref=eingang")).sha } });
    S.ops = S.ops.filter(x => x !== o); saveOps(); toast("Zurückgenommen");
  } catch (e) { toast(e.net ? "Kein Internet, gerade nicht möglich." : late); refresh(); }
  redraw();
}

// ---------- Zustand ----------
const needsSetup = () => S.setup || !token || !code || (!S.pkg && !!S.problem);
/** Stand vom PC übernehmen: wann er war und welches Paket dazu gehört. */
function keepStand(st) { Object.assign(S, { tree: st.tree, at: st.at, net: true, problem: "" }); store.set("tree", S.tree); store.set("at", S.at); }
const pcOff = () => Date.now() - S.at > L.PC_OFF_MS;
const clashes = () => (S.pkg.done || []).filter(d => !d.ok && !S.seen.includes(d.id));
const pendText = () => !S.net ? "wartet auf Internet" : pcOff() ? "wartet auf PC" : "wird übertragen";
function standText() {
  if (S.problem || S.unsent) return ["err", S.problem || S.unsent];
  const n = S.ops.length, c = clashes().length, day = L.ago(S.at, Date.now()), when = (/^(heute|gestern)$/.test(day) ? day : dm(S.at)) + " " + clock(S.at);
  if (c) return ["warn", c === 1 ? "1 Änderung braucht dich" : c + " Änderungen brauchen dich"];
  if (!S.net) return ["err", "Kein Internet, Stand " + when];
  return [n && pcOff() ? "warn" : "", "Stand vom PC: " + when + (n ? pcOff() ? `, ${n} ${n === 1 ? "wartet" : "warten"}` : ", überträgt …" : "")];
}
const tasks = () => L.tasksView(S.pkg, S.ops);
const project = id => S.pkg.projects.find(p => p.id === id) || { id, title: id };
const taskId = t => t.k + "|" + t.p;
const findTask = v => tasks().find(t => taskId(t) === v);
const waitLabel = t => { const m = t.w.match(/^(\d{4})-(\d\d)-(\d\d)[\s:,;–-]*(.*)$/); return m ? `wartet bis ${m[3]}.${m[2]}.${m[1]}${m[4] ? ": " + m[4] : ""}` : "wartet: " + t.w; };

// ---------- Bausteine ----------
const fold = (k, head, body, cls = "card") => `<details class="${cls}" data-fold="${esc(k)}" ${S.open[k] ? "open" : ""}><summary>${ico("chevron-right")}${head}</summary>${body}</details>`;
const sub = t => `<span class="sub">${t}</span>`;
function mark(s, q) {
  const ws = L.words(q); if (!ws.length) return esc(s);
  const re = new RegExp("(" + ws.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")", "gi");
  return s.split(re).map((x, i) => i % 2 ? "<mark>" + esc(x) + "</mark>" : esc(x)).join("");
}
function row(t, withProject, q = "") {
  const info = withProject ? esc(project(t.p).title) + (t.c ? ", " + L.ago(t.c, Date.now()) : "") : t.w && !t.done ? mark(waitLabel(t), q) : mark(t.d.split("\n").find(Boolean) || "", q), id = esc(taskId(t));
  return `<div class="row ${t.done ? "done" : ""}"><button class="chk" data-a="check" data-v="${id}" aria-label="${t.done ? "Wieder öffnen" : "Abhaken"}: ${esc(t.t)}"><i></i></button>
    <button class="main" data-a="task" data-v="${id}"><b>${mark(t.t, q)}</b>${t.pend ? `<small class="pend">${pendText()}</small>` : ""}${info ? `<small>${info}</small>` : ""}</button></div>`;
}
const jot = fixed => `<section class="card jot"><div class="line"><textarea id="draft" rows="1" placeholder="${fixed ? "Neue Aufgabe in " + esc(project(fixed).title) : "Was soll ich notieren?"}" aria-label="Notieren">${esc(S.draft)}</textarea><button class="send" data-a="save" data-v="${esc(fixed || "")}" aria-label="Notieren">${ico("arrow-up")}</button></div>
  ${fixed ? "" : `<div class="chips">${S.pkg.projects.map(p => `<button class="chip ${S.to === p.id ? "on" : ""}" data-a="to" data-v="${esc(p.id)}">${esc(p.title)}</button>`).join("")}</div>`}</section>`;
/** Das Feld wächst mit dem Text. */
const grow = () => { const e = $("#draft"); if (e) { e.style.height = "auto"; e.style.height = Math.min(e.scrollHeight + 2, 220) + "px"; } };
const bar = (part, all) => `<span class="bar"><i style="width:${all ? Math.round(part / all * 100) : 0}%"></i></span>`;
const find = (id, val, ph) => `<div class="find">${ico("search")}<input id="${id}" type="search" value="${esc(val)}" placeholder="${ph}" aria-label="${ph}" autocomplete="off"></div>`;
const noteRow = (n, q = "", snip = "") => `<div class="row plain"><button class="main" data-a="note" data-v="${esc(n.r)}"><b>${mark(n.t, q)}</b>${snip ? `<small>${mark(snip, q)}</small>` : ""}</button>${ico("chevron-right")}</div>`;

// ---------- Seiten ----------
const pages = {
  start() {
    const now = Date.now(), ev = S.pkg.events, week = L.days(ev.list, now, 7), day = week[S.day] || week[0];
    const days = week.map((g, i) => `<button class="${g === day ? "on" : ""}" data-a="day" data-v="${i}" aria-pressed="${g === day}" aria-label="${g.label}, ${g.items.length} ${g.items.length === 1 ? "Termin" : "Termine"}"><small>${i ? g.date.toLocaleDateString("de-DE", { weekday: "short" }).slice(0, 2) : "Heute"}</small><b>${g.date.getDate()}</b><span>${"<i></i>".repeat(Math.min(3, g.items.length))}</span></button>`).join("");
    const items = day.items.map(e => `<div class="ev ${e.past ? "past" : ""}"><time>${esc(e.time)}</time><div>${esc(e.title)}${e.place ? "<br>" + sub(esc(e.place)) : ""}</div></div>`).join("");
    return jot() + `<section class="card cal"><div class="week">${days}</div>${items || `<p class="empty">${day === week[0] ? "Heute" : day.label} ist frei.</p>`}${ev.error ? `<p class="empty">Der PC konnte den Kalender zuletzt nicht abrufen.</p>` : ""}</section>
      <section class="card"><h3>Weiter machen ${sub("älteste zuerst")}</h3>${L.split(tasks(), now).open.filter(t => project(t.p).group === "aktiv").slice(0, 5).map(t => row(t, true)).join("") || `<p class="empty">Nichts offen.</p>`}</section>`;
  },
  aufgaben() {
    if (S.proj) return jot(S.proj) + find("q", S.q, "Aufgaben durchsuchen") + `<div class="groups" id="tasks">${taskGroups()}</div>`;
    const list = tasks(), all = L.split(list, Date.now()).open, ps = S.pkg.projects;
    const done = p => (S.pkg.doneCount[p.id] || 0) + list.filter(t => t.p === p.id && t.done && t.pend).length;   // pend: hier abgehakt, am PC noch nicht
    const line = p => { const o = all.filter(t => t.p === p.id), d = done(p); return `<button class="card proj" data-a="proj" data-v="${esc(p.id)}"><span class="h"><b>${esc(p.title)}</b><em>${o.length}</em></span><small>${esc(o[0] ? "Als Nächstes: " + o[0].t : "Nichts offen")}</small>${d + o.length ? bar(d, d + o.length) + `<small>${d} von ${d + o.length} erledigt</small>` : ""}</button>`; };
    const off = ps.filter(p => p.group !== "aktiv");
    return ps.filter(p => p.group === "aktiv").map(line).join("") + (off.length ? fold("ruhend", `Ruhende Projekte ${sub(off.length)}`, `<div class="in">${off.map(line).join("")}</div>`) : "");
  },
  wissen: () => S.note ? notePage() : find("nq", S.nq, "Notizen durchsuchen") + `<div class="groups" id="notes">${noteGroups()}</div>`,
  abos() {
    if (S.note) return notePage();
    const a = S.pkg.abos, fin = S.pkg.notes.filter(n => n.a === "Finanzen"), per = m => m === 1 ? "im Monat" : m === 12 ? "im Jahr" : m < 1 ? "je Woche" : `alle ${m} Monate`;
    const line = off => x => `<div class="row plain"><div class="main"><b>${esc(x.name)}</b><small>${x.next ? (off ? (x.next > Date.now() ? "läuft bis " : "beendet am ") : x.trial ? "Probe endet am " : x.paused ? "ausgesetzt, dann am " : "verlängert sich am ") + dm(x.next) : "ohne Datum"}</small></div><div class="amt">${eur(x.amount)}<small>${per(x.months)}</small></div></div>`;
    return `<section class="card total"><div>${sub("Je Monat")}<b>${eur(a.perMonth)}</b></div><div>${sub("Je Jahr")}<b>${eur(a.perYear)}</b></div>${a.next ? `<p>Nächste Verlängerung: ${esc(a.next.name)}, ${dm(a.next.next)}</p>` : ""}</section>` +
      a.groups.map(g => fold("abo" + g.name, `${esc(g.name)} ${sub(g.items.length)}${sub(eur(g.perMonth))}${bar(g.perMonth, a.perMonth)}`, g.items.map(line(false)).join(""))).join("") +
      (a.off.length ? fold("aboweg", `Gekündigt ${sub(a.off.length)}`, a.off.map(line(true)).join("")) : "") +
      (fin.length ? fold("fin", `Finanznotizen ${sub(fin.length)}`, fin.map(n => noteRow(n)).join("")) : "");
  }
};
function taskGroups() {
  const ws = L.words(S.q), s = L.split(tasks().filter(t => t.p === S.proj && L.hits(t.t + " " + t.d + " " + t.w, ws)), Date.now());
  const group = (k, name, l, n) => {
    if (!l.length && (ws.length || k !== "offen")) return "";
    if (ws.length) return `<section class="card"><h3>${name} ${sub(n)}</h3>${l.map(t => row(t, false, S.q)).join("")}</section>`;
    return fold(k, `${name} ${sub(n)}`, (l.map(t => row(t)).join("") || `<p class="empty">Nichts offen.</p>`) + (n > l.length ? `<p class="empty">Ältere stehen am PC.</p>` : ""));
  };
  return group("offen", "Offen", s.open, s.open.length) + group("wartet", "Wartet", s.waiting, s.waiting.length) +
    group("erledigt", "Erledigt", s.done, ws.length ? s.done.length : Math.max(S.pkg.doneCount[S.proj] || 0, s.done.length)) || `<section class="card"><p class="empty">Nichts gefunden zu „${esc(S.q)}“.</p></section>`;
}
function noteGroups() {
  const q = S.nq.trim();
  if (q) return `<section class="card">${L.searchNotes(S.pkg.notes, q).slice(0, 40).map(x => noteRow(x.n, q, x.snip)).join("") || `<p class="empty">Nichts gefunden zu „${esc(q)}“.</p>`}</section>`;
  const last = S.pkg.notes.filter(n => n.m && n.a !== "Finanzen").sort((a, b) => b.m - a.m).slice(0, 5);
  return (last.length ? `<section class="card"><h3>Zuletzt geändert</h3>${last.map(n => noteRow(n, "", L.ago(n.m, Date.now()) + " in " + n.a)).join("")}</section>` : "") + [["Projekte", "folder"], ["Bereiche", "box"], ["Ressourcen", "lightbulb"], ["Kontext", "file-text"]].map(([a, icon]) => {
    const l = S.pkg.notes.filter(n => n.a === a), dirs = {};
    // „Nexus.md“ und „Nexus/Plan.md“ stehen zusammen in der Gruppe Nexus, einzelne Notizen direkt im Bereich
    for (const n of l) {
      const p = n.r.split("/").slice(1), own = n.r.replace(/\.md$/i, "/");
      const d = p.length > 1 ? p[0] : l.some(m => m.r.startsWith(own)) ? p[0].replace(/\.md$/i, "") : "";
      (dirs[d] ||= []).push(n);
    }
    const names = Object.keys(dirs).filter(Boolean).sort((x, y) => x.localeCompare(y, "de")), depth = n => n.r.split("/").length;
    return fold("w" + a, `${ico(icon)}${a} ${sub(l.length)}`, (dirs[""] || []).map(n => noteRow(n)).join("") +
      names.map(d => fold("w" + a + "/" + d, `${esc(d)} ${sub(dirs[d].length)}`, dirs[d].sort((x, y) => depth(x) - depth(y)).map(n => noteRow(n)).join(""), "day")).join(""));
  }).join("");
}

// Markdown: Bilder liegen nicht im Paket, Kästchen werden Zeichen, Links führen zu Notizen im Paket oder nach außen (https).
marked.use({ gfm: true, renderer: { image: (h, t, text) => `<em>[Bild${text ? ": " + esc(text) : ""}, nur am PC]</em>`, checkbox: on => on ? "☑ " : "☐ " } });
function noteHtml(n) {
  const clean = DOMPurify.sanitize(marked.parse(L.body(n.md)), { RETURN_DOM: true, ALLOW_DATA_ATTR: false, FORBID_ATTR: ["style", "class", "id"],
    FORBID_TAGS: ["style", "img", "picture", "source", "video", "audio", "iframe", "object", "embed", "svg", "math", "form", "input", "button", "textarea", "select", "link", "meta", "base"] });
  for (const a of clean.querySelectorAll("a")) {
    const h = a.getAttribute("href") || "";
    if (/^https:\/\//i.test(h)) { a.target = "_blank"; a.rel = "noopener noreferrer"; continue; }
    const rel = L.resolveRel(n.r, h).toLowerCase(), hit = !/^[a-z]+:/i.test(h) && S.pkg.notes.find(x => x.r.toLowerCase() === rel);
    if (hit) { a.dataset.a = "note"; a.dataset.v = hit.r; a.setAttribute("href", "#"); } else a.removeAttribute("href");
  }
  return clean.innerHTML;
}
function notePage() {
  const n = S.pkg.notes.find(x => x.r === S.note);
  if (!n) return `<section class="card"><p class="empty">Diese Notiz gibt es am PC nicht mehr.</p></section>`;
  return `<article class="card"><div class="in note"><div>${S.html[n.r] ||= noteHtml(n)}</div></div></article><p class="path">${esc(n.r)}</p>`;
}

// ---------- Zeichnen ----------
function draw(keep) {
  if (needsSetup()) { if (!$("#setup")) over(); return; }   // steht das Formular schon, bleibt das Eingetippte
  if ($("#over .full")) over();
  if (!S.pkg) { $("#view").innerHTML = `<p class="empty">${S.net ? "Lade den Stand vom PC …" : "Kein Internet. Ich versuche es weiter."}</p>`; return; }
  const a = document.activeElement, f = keep && a && a.id && $("#view").contains(a) ? [a.id, a.selectionStart] : null, y = $("#view").scrollTop, cx = $(".chips")?.scrollLeft;
  const n = S.note && S.pkg.notes.find(x => x.r === S.note), back = S.note || (S.tab === "aufgaben" && S.proj), [cls, st] = standText();
  const title = n ? n.t : S.tab === "start" ? new Date().toLocaleDateString("de-DE", { weekday: "long", day: "numeric", month: "long" }) : back ? project(S.proj).title : { aufgaben: "Aufgaben", wissen: "Wissen", abos: "Abos" }[S.tab];
  $("#top").innerHTML = (back ? `<button class="icobtn back" data-a="back" aria-label="Zurück">${ico("chevron-right")}</button>` : "") +
    `<div class="t"><h1>${esc(title)}</h1><button class="stand ${cls}" data-a="sync">${esc(st)}</button></div>` + (back || S.tab === "start" ? "" : ghost(pcOff() ? "sleep" : "idle", 62)) +
    (S.tab === "start" ? `<div class="hero">${ghost(pcOff() ? "sleep" : "idle", 104)}<p>${esc(L.says(L.days(S.pkg.events.list, Date.now(), 1)[0], L.split(tasks(), Date.now()).open.filter(t => project(t.p).group === "aktiv").length, pcOff()))}</p></div>` : "");
  $("#view").innerHTML = pages[S.tab]();
  $("#view").scrollTop = keep ? y : 0; const chips = $(".chips"), on = $(".chip.on");
  if (chips) chips.scrollLeft = keep && cx ? cx : on ? on.offsetLeft - (chips.clientWidth - on.offsetWidth) / 2 : 0;
  $("#tabs").innerHTML = [["start", "house", "Start"], ["aufgaben", "list-todo", "Aufgaben"], ["wissen", "book-open", "Wissen"], ["abos", "credit-card", "Abos"]].map(([k, i, t]) =>
    `<button class="${S.tab === k ? "on" : ""}" data-a="tab" data-v="${k}" ${S.tab === k ? 'aria-current="page"' : ""}><span class="p">${ico(i)}</span>${t}</button>`).join("");
  grow();
  if (f) { const e = document.getElementById(f[0]); if (e) { e.focus({ preventScroll: true }); try { e.setSelectionRange(f[1], f[1]); } catch {} } }
}
/** Nach dem Abgleich: nur zeichnen, wenn sich etwas geändert hat, und nie unter den Fingern, solange jemand tippt. */
let drawn = "";
function redraw() {
  const now = S.pkg ? JSON.stringify([S.tree, S.ops, S.seen, standText(), pcOff()]) : "";
  if (now && now === drawn) return;
  drawn = now;
  if (document.activeElement?.matches("#view input, #view textarea")) { const [cls, t] = standText(), b = $(".stand"); b.className = "stand " + cls; b.textContent = t; drawn = ""; }
  else draw(true);
  if (S.pop === "sync") over();
}
let timer;
function toast(text, id) {
  $(".toast")?.remove(); clearTimeout(timer);
  $("#phone").insertAdjacentHTML("beforeend", `<div class="toast" role="status"><span>${esc(text)}</span>${id ? `<button data-a="undo" data-v="${id}">Rückgängig</button>` : ""}</div>`);
  timer = setTimeout(() => $(".toast")?.remove(), 5000);
}

const isApp = () => navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;
/** Randabstand unten an das anpassen, was iOS wirklich frei lässt (siehe stripBelow). */
function fitBottom() {
  const top = parseFloat(getComputedStyle($("#phone")).paddingTop) || 0;
  document.documentElement.style.setProperty("--unten", isApp() && L.stripBelow(screen.height, innerHeight, top) ? "0px" : "env(safe-area-inset-bottom)");
}
const codeCount = s => `${K.codeChars(s).length} von ${K.LEN} Zeichen, Striche zählen nicht`;
function setupHtml() {
  if (!isApp() && !S.here) return `<div class="full">${ghost("idle", 92)}<h1>Haunty auf den Home-Bildschirm</h1><ol><li>Tippe in Safari auf „Teilen“ (Kästchen mit Pfeil nach oben).</li><li>Wähle „Zum Home-Bildschirm“ und dann „Hinzufügen“.</li><li>Öffne Haunty über das neue Symbol und richte es dort ein.</li></ol><p class="sub">Schon ein Haunty-Symbol da? Kopiere dort zuerst die Einrichtung („Stand vom PC“ antippen, „Zugang ändern“) und lösche es dann.</p><button class="btn ghost" data-a="here">Trotzdem hier einrichten</button></div>`;
  return `<form class="full" id="setup">${ghost("idle", 92)}<h1>${token ? "Zugang ändern" : "Einmal einrichten"}</h1>${token ? `<p class="sub">Für ein neu hinzugefügtes Haunty-Symbol: Zugang und Schlüssel zusammen kopieren und dort in das erste Feld einfügen.</p><button type="button" class="btn" data-a="copy">Einrichtung kopieren</button>` : ""}
    <ol><li><b>GitHub-Zugang</b><p>Auf der Seite unter „Repository access“ wähle „Only select repositories“ und dort <b>haunty-daten</b>. Dann ganz unten „Generate token“ und den Text kopieren.</p>
      <a class="btn" href="${esc(TOKEN_URL)}" target="_blank" rel="noopener noreferrer">Zugang bei GitHub anlegen</a>
      <label>Kopierten Zugang einfügen<input id="s-token" class="secret" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="${token ? "leer lassen, wenn er bleibt" : "github_pat_…"}"></label><p class="sub" id="s-tok" role="status"></p></li>
    <li><b>Schlüssel vom PC</b><p>Haunty am PC zeigt ihn unter System › Einstellungen › iPhone.</p>
      <label>Schlüssel<input id="s-code" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ABCD-EFGH-…" value="${esc(code)}"></label><p class="sub" id="s-count">${codeCount(code)}</p></li></ol>
    <p class="err" id="s-err" role="alert">${esc(S.problem)}</p><button class="btn primary" id="s-go">Verbinden</button>${S.pkg ? `<button type="button" class="btn ghost" data-a="cancel">Abbrechen</button>` : ""}</form>`;
}
/** Gleich nach dem Einfügen prüfen, damit klar ist, ob es am Zugang oder am Schlüssel liegt. */
async function tokenChanged(value) {
  const out = $("#s-tok"), r = L.readToken(value), say = (text, bad) => { if ($("#s-token")?.value === value) { out.textContent = text; out.classList.toggle("err", !!bad); } };
  if (!value.trim()) return say("");
  if (r.problem) return say(r.problem, true);
  if (r.code) { $("#s-code").value = r.code; $("#s-count").textContent = codeCount(r.code); }
  say("Prüfe den Zugang …");
  try { await checkToken(r.token); say("Der GitHub-Zugang funktioniert."); } catch (e) { say(e.message, true); }
}
async function connect() {
  const typed = $("#s-token").value, c = $("#s-code").value, err = $("#s-err"), go = $("#s-go");
  err.textContent = ""; go.disabled = true; go.textContent = "Verbinde …";
  try {
    const r = typed.trim() || !token ? L.readToken(typed) : { token }, t = r.token;
    if (r.problem) throw new Error(r.problem);
    const k = await K.keyFrom(c);
    const st = await checkToken(t), raw = await readPack(st.sha, t), pkg = await K.open(k, raw, "paket");
    if (code !== K.cleanCode(c)) for (const o of S.ops) Object.assign(o, { sent: false, tried: true, again: true });   // der PC liest nur noch den neuen Schlüssel
    token = t; code = K.cleanCode(c); key = k;
    store.set("token", token); store.set("code", code); await box.save(raw);
    keepStand(st); S.setup = false; S.pop = null;
    navigator.storage?.persist?.();
    usePackage(pkg); over(); draw(); flush();
  } catch (e) { err.textContent = e.message; go.disabled = false; go.textContent = "Verbinden"; }
}
function clashHtml(d) {
  const o = d.mine, text = x => esc([x.title, x.description, x.wait && "Wartet auf: " + x.wait].filter(Boolean).join("\n")), btn = (v, t) => `<button class="btn" data-a="clash" data-v="${v}:${d.id}">${t}</button>`;
  return `<div class="card"><h3>${esc(d.error)}</h3><div class="in">${d.pc ? `<div>${sub("Am PC")}<div class="pre">${text(d.pc)}</div></div>` : ""}
    <div>${sub("Von dir unterwegs, " + esc(d.project))}<div class="pre">${o.op === "done" ? (o.done ? "Abgehakt: " : "Wieder geöffnet: ") + esc(o.title) : text({ title: o.title, ...(o.op === "add" ? o : o.changes) })}</div></div>
    <div class="btns">${btn("pc", d.pc ? "PC behalten" : "Verwerfen")}${o.op === "edit" && d.pc ? btn("me", "Meine nehmen") : o.op !== "done" ? btn("new", "In Allgemein notieren") : ""}</div></div></div>`;
}
function over() {
  const head = t => `<div class="pop-h"><h2>${t}</h2><button type="button" class="icobtn" data-a="close" aria-label="Schließen">${ico("x")}</button></div>`;
  let h = "";
  if (needsSetup()) h = setupHtml();
  else if (S.pop === "sync") h = `<div class="bg" data-a="bg"><div class="pop" role="dialog" aria-label="Abgleich">${head("Abgleich mit dem PC")}<p>${esc(standText()[1])}</p>${clashes().map(clashHtml).join("")}
    ${S.ops.length ? `<div class="card"><h3>Noch nicht am PC ${sub(S.ops.length)}</h3>${S.ops.map(o => `<div class="row plain"><div class="main"><b>${esc(o.label)}</b><small>${o.sent ? pendText() : "wartet auf Internet"}</small></div>${L.canUndo(o.id, S.ops) ? `<button class="btn ghost" data-a="undo" data-v="${o.id}">Zurücknehmen</button>` : ""}</div>`).join("")}</div>`
      : clashes().length ? "" : `<p class="sub">Alle Änderungen sind beim PC angekommen.</p>`}
    <div class="btns"><button class="btn" data-a="now">Jetzt abgleichen</button><button class="btn ghost" data-a="setup">Zugang ändern</button></div></div></div>`;
  else if (S.pop) {
    const t = S.pop.t;
    h = `<div class="bg" data-a="bg"><form class="pop" id="form" role="dialog" aria-label="Aufgabe">${head("Aufgabe")}
    <label>Titel<input id="f-t" value="${esc(t.t)}" maxlength="200" autocomplete="off"></label><label>Beschreibung<textarea id="f-d" rows="${Math.min(12, Math.max(4, t.d.split("\n").length + 1))}" maxlength="4000">${esc(t.d)}</textarea></label><label>Wartet auf<input id="f-w" value="${esc(t.w)}" maxlength="200" placeholder="Datum oder Grund, leer = offen" autocomplete="off"></label>
    <p class="sub">${esc(project(t.p).title)}${t.c ? ", erstellt am " + dm(t.c) : ""}</p>
    <div class="btns"><button type="button" class="btn" data-a="check" data-v="${esc(taskId(t))}">${t.done ? "Wieder öffnen" : "Erledigt"}</button><button class="btn primary">Speichern</button></div></form></div>`;
  }
  $("#over").innerHTML = h;
}

// ---------- Bedienung ----------
/** Was im Fenster einer Aufgabe geändert und noch nicht gespeichert ist, sonst null. */
const formDiff = () => S.pop?.t ? L.diff(S.pop.t, { title: $("#f-t").value, description: $("#f-d").value, wait: $("#f-w").value }) : null;
const sendEdit = (t, d) => send({ op: "edit", ...L.target(t, S.pkg.tasks), title: t.t, ...d }, "Geändert: " + (d.changes.title || t.t));
const act = {
  tab(v) { Object.assign(S, { tab: v, proj: null, note: null, hist: [], q: "", nq: "" }); draw(); },
  proj(v) { S.proj = v; S.q = ""; draw(); },
  note(v) { if (S.note) S.hist.push(S.note); else S.y = $("#view").scrollTop; S.note = v; draw(); },
  back() { if (!S.note) { S.proj = null; return draw(); } S.note = S.hist.pop() || null; draw(); if (!S.note) $("#view").scrollTop = S.y; },
  day(v) { S.day = +v; draw(true); },
  to(v) { S.to = v; store.set("to", v); draw(true); },
  save(v) {
    const n = L.noteTask(S.draft), p = v || (S.pkg.projects.some(x => x.id === S.to) ? S.to : "Allgemein");
    if (!n.title) return $("#draft").focus();
    if (n.description.length > 4000) return toast("Zu lang, höchstens 4000 Zeichen.");
    S.draft = ""; store.set("draft", ""); document.activeElement?.blur();
    toast("Notiert in " + project(p).title, send({ op: "add", project: p, ...n }, "Neu: " + n.title)); draw(true);
  },
  check(v) {
    const t = S.pop?.t || findTask(v), d = formDiff(); if (!t) return;   // im Fenster die geöffnete: Ihr Schlüssel kann sich inzwischen geändert haben
    if (d && d.changes.title === "") return $("#f-t").focus();
    if (d) sendEdit(S.pop.t, d);   // Getipptes geht mit dem Abhaken nicht verloren
    const done = !t.done; S.pop = null; over();
    toast(done ? "Erledigt" : "Wieder offen", send({ op: "done", ...L.target(t, S.pkg.tasks), title: t.t, done }, (done ? "Erledigt: " : "Wieder offen: ") + t.t)); draw(true);
  },
  task(v) { const t = findTask(v); if (t) { S.pop = { t }; over(); } },
  sync() { S.pop = "sync"; over(); refresh(); },
  close() { S.pop = null; over(); }, bg() { if (!formDiff()) act.close(); },   // daneben getippt: Ungespeichertes bleibt stehen
  undo(v) { $(".toast")?.remove(); undo(v); },
  async now() { toast("Gleiche ab …"); while (S.busy || flushing) await new Promise(r => setTimeout(r, 100)); await flush(); await refresh(); toast(!S.net ? "Kein Internet." : S.problem || S.unsent || (pcOff() ? "Der PC ist aus, du siehst seinen letzten Stand." : "Auf dem neuesten Stand")); },
  setup() { S.setup = S.here = true; S.pop = null; over(); }, here() { S.here = true; over(); }, cancel() { S.setup = false; over(); },
  async copy() { const b = $("[data-a=copy]"); try { await navigator.clipboard.writeText(token + "|" + code); b.textContent = "Kopiert, jetzt in der neuen App einfügen"; } catch { b.textContent = "Kopieren ging nicht"; } },
  clash(v) {
    const [what, id] = v.split(":"), d = S.pkg.done.find(x => x.id === id), o = d.mine;
    S.seen = S.seen.concat(id).slice(-300); store.set("seen", S.seen);
    if (what === "me") {   // noch einmal, diesmal auf der Fassung vom PC
      const expect = {}; for (const f of Object.keys(o.changes)) expect[f] = d.pc[f];
      send({ op: "edit", project: d.project, ref: d.key || o.ref, created: o.created, title: o.title, changes: o.changes, expect }, "Geändert: " + (o.changes.title || d.pc.title));
    }
    if (what === "new") {
      const c = { title: o.title || "Änderung von unterwegs", ...(o.op === "add" ? o : o.changes) };
      send({ op: "add", project: "Allgemein", title: c.title, description: [c.description, c.wait && "Wartet auf: " + c.wait].filter(Boolean).join("\n") }, "Neu: " + c.title);
    }
    toast(what === "pc" ? "Erledigt" : "Geht an den PC"); draw(true); over();
  }
};
document.addEventListener("click", e => {
  const b = e.target.closest("[data-a]"); if (!b) return;
  if (b.dataset.a === "bg" && e.target !== b) return;
  if (b.tagName === "A") e.preventDefault();
  act[b.dataset.a](b.dataset.v);
});
document.addEventListener("toggle", e => { const k = e.target.dataset?.fold; if (k && !!S.open[k] !== e.target.open) { S.open[k] = e.target.open; store.set("open", S.open); } }, true);
document.addEventListener("input", e => {
  const { id, value } = e.target;
  if (id === "s-token") tokenChanged(value);
  if (id === "s-code") $("#s-count").textContent = codeCount(value);
  if (id === "draft") { S.draft = value; store.set("draft", value); grow(); }
  if (id === "q") { S.q = value; $("#tasks").innerHTML = taskGroups(); }
  if (id === "nq") { S.nq = value; $("#notes").innerHTML = noteGroups(); }
});
document.addEventListener("submit", e => {
  e.preventDefault();
  if (e.target.id === "setup") return connect();
  const t = S.pop.t, d = formDiff();
  if (!d) return act.close();
  if (d.changes.title === "") return $("#f-t").focus();
  S.pop = null; over();
  toast("Gespeichert", sendEdit(t, d)); draw(true);
});
const wake = () => { if (!document.hidden && key) { flush(); refresh(); } };
document.addEventListener("visibilitychange", wake); addEventListener("online", wake);
setInterval(wake, 30e3);
addEventListener("resize", fitBottom);
new ResizeObserver(fitBottom).observe($("#phone"));   // iOS meldet die Randabstände erst nach dem Start, ohne „resize“

(async () => {
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
  if (token && code) {
    key = await K.keyFrom(code);
    try { const raw = await box.load(); if (raw) usePackage(await K.open(key, raw, "paket")); } catch { S.tree = ""; }
  }
  draw(); wake();
})();
})();
