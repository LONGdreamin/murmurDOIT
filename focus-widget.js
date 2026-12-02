// LONGdreamin 作戰板｜今日焦點 桌面小工具（Scriptable）
// 第一次在 Scriptable 裡按 ▶ 執行，會請你貼上「網址」和「密鑰」（跟作戰板一樣），之後就不用再輸入。
// 要重新設定：在 Scriptable 裡執行這個腳本，選「重新設定」。

const APP_URL = "https://longdreamin.github.io/murmurDOIT/";
const KC = "ld.widget.cfg";
const fm = FileManager.local();
const CACHE = fm.joinPath(fm.documentsDirectory(), "ld-focus-cache.json");

async function askCfg(old) {
  const a = new Alert();
  a.title = "連接作戰板";
  a.message = "貼上作戰板用的網址（…/exec）和密鑰";
  a.addTextField("網址", old ? old.url : "");
  a.addTextField("密鑰", old ? old.key : "");
  a.addAction("儲存");
  a.addCancelAction("取消");
  if ((await a.present()) === -1) return null;
  const c = { url: a.textFieldValue(0).trim(), key: a.textFieldValue(1).trim() };
  Keychain.set(KC, JSON.stringify(c));
  return c;
}
function getCfg() { return Keychain.contains(KC) ? JSON.parse(Keychain.get(KC)) : null; }

async function load(cfg) {
  try {
    const r = new Request(cfg.url + "?action=all&key=" + encodeURIComponent(cfg.key));
    r.timeoutInterval = 20;
    const j = await r.loadJSON();
    if (!j.ok) throw new Error(j.error || "錯誤");
    fm.writeString(CACHE, JSON.stringify(j.data.docs));
    return { docs: j.data.docs, stale: false };
  } catch (e) {
    if (fm.fileExists(CACHE)) return { docs: JSON.parse(fm.readString(CACHE)), stale: true };
    throw e;
  }
}

// ---- 跟作戰板相同的「今日焦點」規則 ----
const pad = n => String(n).padStart(2, "0");
const dayKey = d => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
function focus(docs) {
  const tasks = docs.tasks || {}, meta = docs.meta || {}, board = meta.board || { order: [], notes: {} };
  const now = new Date(), today = dayKey(now);
  const kids = id => Object.keys(tasks).filter(k => tasks[k].parent === id);
  const rootOf = id => { let t = tasks[id], g = 0; while (t && t.parent && tasks[t.parent] && g++ < 20) { id = t.parent; t = tasks[id]; } return id; };
  const quadOf = id => +(tasks[rootOf(id)] || {}).quad || 4;
  const qual = (id, t) => t.due ? dayKey(new Date(t.due)) <= today : quadOf(id) === 1;
  const pool = Object.keys(tasks).filter(id => { const t = tasks[id]; return !t.hidden && !t.done && !kids(id).length && qual(id, t); })
    .sort((a, b) => ((tasks[a].due ? +new Date(tasks[a].due) : 9e15) - (tasks[b].due ? +new Date(tasks[b].due) : 9e15)) || (quadOf(a) - quadOf(b)));
  const notes = board.notes || {};
  const set = new Set([...pool.map(id => "t:" + id), ...Object.keys(notes).map(n => "n:" + n)]);
  const ord = (board.order || []).filter(k => set.has(k)), have = new Set(ord);
  pool.forEach(id => { if (!have.has("t:" + id)) ord.push("t:" + id); });
  Object.keys(notes).forEach(n => { if (!have.has("n:" + n)) ord.push("n:" + n); });
  const doneToday = Object.values(tasks).filter(t => t.done && t.doneAt && dayKey(new Date(t.doneAt)) === today).length;
  return {
    doneToday,
    items: ord.map(k => {
      if (k.startsWith("n:")) return { note: true, title: notes[k.slice(2)].text };
      const t = tasks[k.slice(2)], d = t.due ? new Date(t.due) : null;
      let when = "", late = false;
      if (d) { late = d < now; when = (dayKey(d) === today ? "" : (d.getMonth() + 1) + "/" + d.getDate() + " ") + pad(d.getHours()) + ":" + pad(d.getMinutes()); }
      return { note: false, title: t.title, when, late, q: quadOf(k.slice(2)) };
    })
  };
}

// ---- 畫面 ----
const C = {
  bg: Color.dynamic(new Color("#FFFBF7"), new Color("#1C1F26")),
  fg: Color.dynamic(new Color("#3A2A24"), new Color("#ECE8E3")),
  muted: Color.dynamic(new Color("#8A7266"), new Color("#9C9FA8")),
  accent: Color.dynamic(new Color("#C2572F"), new Color("#F0A46C")),
  late: Color.dynamic(new Color("#C0392B"), new Color("#FF8A7A")),
  q: { 1: Color.dynamic(new Color("#C0392B"), new Color("#FF8A7A")), 2: Color.dynamic(new Color("#C98A1B"), new Color("#F5B25C")), 3: Color.dynamic(new Color("#A88B1A"), new Color("#E3CB66")), 4: Color.dynamic(new Color("#8A7266"), new Color("#A6ABB6")) }
};

function build(data, stale, family) {
  const w = new ListWidget();
  w.backgroundColor = C.bg;
  w.url = APP_URL;
  w.setPadding(14, 14, 12, 14);
  w.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);
  const max = family === "large" ? 11 : family === "small" ? 4 : 5;
  const small = family === "small";

  const h = w.addStack(); h.centerAlignContent();
  const t = h.addText("今日焦點"); t.font = Font.boldSystemFont(small ? 13 : 14); t.textColor = C.accent;
  h.addSpacer();
  const left = data.items.filter(i => !i.note).length;
  const s = h.addText((stale ? "⚠︎ " : "") + (small ? left + " 件" : "剩 " + left + " 件・完成 " + data.doneToday)); s.font = Font.mediumSystemFont(11); s.textColor = C.muted;
  w.addSpacer(6);

  if (!data.items.length) {
    w.addSpacer();
    const e = w.addText("今天沒有急件 ✓"); e.font = Font.mediumSystemFont(13); e.textColor = C.muted;
    w.addSpacer();
    return w;
  }
  let n = 0;
  data.items.slice(0, max).forEach(it => {
    const r = w.addStack(); r.centerAlignContent(); r.spacing = 6;
    if (it.note) { const d = r.addText("•"); d.font = Font.boldSystemFont(13); d.textColor = C.accent; }
    else { n++; const d = r.addText(String(n)); d.font = Font.boldMonospacedSystemFont(12); d.textColor = C.q[it.q] || C.muted; }
    const tt = r.addText(it.title); tt.font = Font.systemFont(small ? 12 : 13); tt.textColor = C.fg; tt.lineLimit = 1;
    if (!small && it.when) { r.addSpacer(); const wt = r.addText(it.when); wt.font = Font.mediumMonospacedSystemFont(11); wt.textColor = it.late ? C.late : C.muted; }
    w.addSpacer(small ? 3 : 4);
  });
  if (data.items.length > max) { const m = w.addText("+" + (data.items.length - max) + " 項"); m.font = Font.systemFont(11); m.textColor = C.muted; }
  w.addSpacer();
  return w;
}

function errWidget(msg) {
  const w = new ListWidget(); w.backgroundColor = C.bg; w.url = APP_URL;
  const t = w.addText("今日焦點"); t.font = Font.boldSystemFont(14); t.textColor = C.accent;
  w.addSpacer(6);
  const m = w.addText(msg); m.font = Font.systemFont(12); m.textColor = C.muted;
  return w;
}

// ---- 執行 ----
let cfg = getCfg();
if (config.runsInApp) {
  if (cfg) {
    const a = new Alert(); a.title = "今日焦點";
    a.addAction("預覽小工具"); a.addAction("重新設定"); a.addCancelAction("取消");
    const i = await a.present();
    if (i === 1) cfg = await askCfg(cfg);
    if (i === -1) { Script.complete(); return; }
  } else cfg = await askCfg(null);
}
let widget;
if (!cfg) widget = errWidget("請先打開 Scriptable 執行一次這個腳本，貼上網址和密鑰");
else {
  try { const r = await load(cfg); widget = build(focus(r.docs), r.stale, config.widgetFamily || "medium"); }
  catch (e) { widget = errWidget("連不上作戰板：" + e.message); }
}
if (config.runsInWidget) Script.setWidget(widget);
else await widget.presentMedium();
Script.complete();
