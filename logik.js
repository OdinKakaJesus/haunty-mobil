/* Reine Funktionen der iPhone-App, getestet mit node app/test-mobil.js.
   Das Paket vom PC ist der letzte bekannte Stand. Änderungen vom iPhone (ops) liegen als Schicht darüber, bis das Paket sie
   unter „done“ als eingetragen meldet. Form von Paket und Änderung: tools/mobil-sync.js. */
(function (root) {
  "use strict";
  const PC_OFF_MS = 10 * 60e3;   // der PC meldet sich alle 2 min, nach 10 min ohne Meldung gilt er als aus

  /** Verweis einer Änderung auf den heutigen Schlüssel: Anlegen und Umbenennen geben einer Aufgabe einen neuen. done ist zeitlich sortiert.
      tasks: Aufgaben des Projekts. Trägt eine davon genau diesen Schlüssel, ist sie gemeint (der alte Titel kam am PC zurück). */
  function resolve(ref, done, tasks) {
    if ((tasks || []).some(t => (t.k || t.key) === ref)) return ref;
    for (const d of done || []) if (d.ref === ref && d.key) ref = d.key;
    return ref;
  }
  const pending = (pkg, ops) => { const got = new Set((pkg.done || []).map(d => d.id)); return (ops || []).filter(o => !got.has(o.id)); };

  /** Aufgaben des Pakets mit den offenen Änderungen darüber. Geänderte tragen pend: true. */
  function tasksView(pkg, ops) {
    const list = pkg.tasks.map(t => ({ ...t }));
    for (const o of pending(pkg, ops)) {
      const own = pkg.tasks.filter(x => x.p === o.project);
      if (o.op === "add") { list.push({ p: o.project, k: "neu:" + o.id, t: o.title, d: o.description || "", w: "", wu: null, c: o.at, done: false, pend: true }); continue; }
      const t = list.find(x => x.p === o.project && x.k === resolve(o.ref, pkg.done, own));
      if (!t) continue;
      if (o.op === "done") { t.done = o.done; t.doneAt = o.done ? o.at : null; }
      if (o.op === "edit") {
        const c = o.changes;
        if (c.title != null) t.t = c.title;
        if (c.description != null) t.d = c.description;
        if (c.wait != null) { t.w = c.wait; t.wu = null; }
      }
      t.pend = true;
    }
    return list;
  }
  const waiting = (t, now) => !t.done && !!t.w && (t.wu == null || t.wu > now);
  /** {open, waiting, done}: offen das Älteste zuerst, erledigt das Neueste. Ohne Datum ans Ende. */
  function split(tasks, now) {
    const s = tasks.map((t, i) => [t, i]).sort((a, b) => (a[0].c || Infinity) - (b[0].c || Infinity) || a[1] - b[1]).map(x => x[0]);
    return { open: s.filter(t => !t.done && !waiting(t, now)), waiting: s.filter(t => waiting(t, now)),
      done: s.filter(t => t.done).sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0)) };
  }

  /** Getipptes → {title, description}: erste Zeile ist der Titel. Ein zu langer Titel steht ganz in der Beschreibung (wie am PC). */
  function noteTask(text) {
    const t = String(text || "").replace(/\r\n?/g, "\n").trim(), [first, ...rest] = t.split("\n");
    return first.trim().length > 200 ? { title: first.trim().slice(0, 199) + "…", description: t } : { title: first.trim(), description: rest.join("\n").trim() };
  }
  /** Nur die wirklich geänderten Felder, dazu, wie sie vorher waren. Nichts geändert → null. */
  function diff(t, next) {
    const changes = {}, expect = {};
    for (const [f, k] of [["title", "t"], ["description", "d"], ["wait", "w"]])
      if (next[f].trim() !== t[k]) { changes[f] = next[f].trim(); expect[f] = t[k]; }
    return Object.keys(changes).length ? { changes, expect } : null;
  }
  /** Womit der PC die Aufgabe wiederfindet: der Schlüssel, nach dem Umbenennen hilft „erstellt“. Das fehlt, wenn eine andere Aufgabe
      denselben Zeitpunkt hat (Claude legt oft mehrere auf einmal an): Ist diese hier am PC gelöscht, träfe es sonst die andere. */
  const target = (t, tasks) => ({ project: t.p, ref: t.k, created: tasks.some(x => x.p === t.p && x.k !== t.k && x.cr === t.cr) ? "" : t.cr || "" });
  /** Lässt sich eine Änderung noch zurücknehmen? Nicht, wenn eine spätere auf derselben Aufgabe aufbaut. */
  function canUndo(id, ops) {
    const i = ops.findIndex(o => o.id === id); if (i < 0) return false;
    const ref = ops[i].op === "add" ? "neu:" + id : ops[i].ref;
    return !ops.slice(i + 1).some(o => o.ref === ref);
  }

  const WORDS = q => String(q || "").toLowerCase().split(/\s+/).filter(Boolean);
  const hits = (text, ws) => { const s = text.toLowerCase(); return ws.every(w => s.includes(w)); };
  /** Notiz ohne Kopfdaten. */
  const body = md => md.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
  /** Markdown → lesbarer Text für Suche und Fundstelle, ohne Kopfdaten und Titelzeile. */
  const plain = md => body(md).replace(/^\s*# .*/, "").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_`#>|]+/g, " ").replace(/\s+/g, " ").trim();
  /** Notizen, in denen alle Wörter vorkommen, Titeltreffer zuerst: [{n, snip}]. Finanzen bleiben wie am PC draußen. */
  function searchNotes(notes, q) {
    const ws = WORDS(q); if (!ws.length) return [];
    return notes.filter(n => n.a !== "Finanzen").map(n => {
      const text = n.plain || (n.plain = plain(n.md));
      if (!hits(n.t + " " + text, ws)) return null;
      const i = Math.min(...ws.map(w => text.toLowerCase().indexOf(w)).filter(x => x >= 0), Infinity);
      return { n, top: hits(n.t, ws), snip: i === Infinity ? "" : (i > 30 ? "… " : "") + text.slice(Math.max(0, i - 30), i + 70) };
    }).filter(Boolean).sort((a, b) => b.top - a.top);
  }

  const day0 = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const hm = d => String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  /** Termine nach Tagen, auch leere: [{date, label, items: [{time, title, past}]}]. */
  function days(events, now, count) {
    const out = [], start = day0(new Date(now));
    for (let i = 0; i < count; i++) {
      const from = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i), to = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i + 1);
      const items = events.filter(e => (e.s < +to && e.e > +from) || (e.s >= +from && e.s < +to))
        .map(e => ({ title: e.t, place: e.l, past: e.e <= now, sort: e.a || e.s < +from ? -1 : e.s, time: e.a || (e.s < +from && e.e > +to) ? "Tag" : e.s < +from ? "bis " + hm(new Date(e.e)) : hm(new Date(e.s)) }))
        .sort((a, b) => a.sort - b.sort);
      out.push({ date: from, items, label: i === 0 ? "Heute" : i === 1 ? "Morgen" : from.toLocaleDateString("de-DE", { weekday: "long" }) });
    }
    return out;
  }

  /** Zeitpunkt → „heute“, „gestern“, „vor 12 Tagen“, „vor 3 Wochen“. */
  function ago(ms, now) {
    const n = Math.round((day0(new Date(now)) - day0(new Date(ms))) / 864e5);
    return n <= 0 ? "heute" : n === 1 ? "gestern" : n < 21 ? "vor " + n + " Tagen" : n < 70 ? "vor " + Math.round(n / 7) + " Wochen" : "vor " + Math.round(n / 30.4) + " Monaten";
  }
  /** Was Haunty auf Start sagt: zuerst der nächste Termin von heute, dann die Aufgaben. */
  function says(today, open, off) {
    const nx = today.items.find(e => !e.past && e.time !== "Tag") || today.items.find(e => !e.past);
    const t = nx ? (nx.time === "Tag" ? "Heute: " : nx.time + " Uhr: ") + nx.title + "." : off ? "Der PC schläft, ich merke mir alles." : "Heute steht nichts mehr an.";
    return t + " " + (open === 0 ? "Alles abgehakt." : open === 1 ? "Eine Aufgabe ist offen." : open + "\u00a0Aufgaben sind offen.");
  }

  /** Link in einer Notiz relativ zu ihrem Pfad auflösen („../Nexus.md“). */
  function resolveRel(from, href) {
    const parts = from.split("/").slice(0, -1);
    let h = href.split("#")[0]; try { h = decodeURIComponent(h); } catch (e) { /* unkodiertes % im Namen: Text nehmen, wie er ist */ }
    for (const s of h.split("/")) { if (!s || s === ".") continue; if (s === "..") parts.pop(); else parts.push(s); }
    return parts.join("/");
  }

  /** Eingefügter GitHub-Zugang → {token, code, problem}. code ist da, wenn „Einrichtung kopieren“ ihn mit „|“ angehängt hat. Leerraum und unsichtbare Zeichen vom Kopieren fallen weg, mit ihnen schickt der
      Browser die Anfrage gar nicht erst ab, was wie „kein Internet“ aussieht. */
  function readToken(s) {
    const t = String(s || "").replace(/[\s\u200b-\u200f\u2060\ufeff]/g, ""), m = t.match(/github_pat_\w+|gh[a-z]_\w+/);
    if (!t) return { token: "", problem: "Füge zuerst den GitHub-Zugang ein." };
    if (!m) return { token: "", problem: "Das ist kein GitHub-Zugang, er beginnt mit github_pat_. Eingefügt sind " + t.length + " Zeichen." };
    if (m[0].startsWith("github_pat_") && m[0].length < 93) return { token: "", problem: "Der Zugang ist unvollständig: " + m[0].length + " von 93 Zeichen. Nimm bei GitHub den Knopf zum Kopieren neben dem Text." };
    return { token: m[0], code: t.includes("|") ? t.split("|").pop() : "", problem: "" };
  }

  /** Symbol noch mit der alten Statusleiste hinzugefügt: iOS zieht deren Höhe ab, beginnt aber ganz oben. Unten bleibt ein leerer
      Streifen, der Abstand für den Strich am unteren Rand käme dann noch dazu. */
  const stripBelow = (screenH, innerH, insetTop) => insetTop > 0 && screenH - innerH >= insetTop - 5 && screenH - innerH < 100;

  const api = { PC_OFF_MS, stripBelow, readToken, resolve, pending, tasksView, split, noteTask, diff, target, canUndo, words: WORDS, hits, body, searchNotes, days, ago, says, resolveRel };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.HauntyLogik = api;
})(this);
