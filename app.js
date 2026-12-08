/* LeCaz' — site du casino. Toute la logique de jeu est côté serveur (le bot) ; ici on affiche et on anime. */
"use strict";

// ------------------------------------------------------------------ config & état
let API = "";
const S = { token: null, me: null, config: null, busy: false };
const $ = (sel, el = document) => el.querySelector(sel);
const app = $("#app");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fmt = (n) => Math.round(n).toLocaleString("fr-FR").replace(/ | /g, " ");
const coins = (n) => `${fmt(n)} 🪙`;
const signed = (n) => (n > 0 ? "+" : n < 0 ? "−" : "") + coins(Math.abs(n));
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
function h(html) { const t = document.createElement("template"); t.innerHTML = html.trim(); return t.content.firstElementChild; }
function store(k, v) { try { v === undefined ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) {} }
function load(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }

function toast(msg, kind = "") {
  const t = h(`<div class="toast ${kind}">${esc(msg)}</div>`);
  $("#toasts").append(t);
  setTimeout(() => t.remove(), kind === "err" ? 5000 : 3500);
}

async function api(path, data, tries = 0) {
  const opts = { headers: { "X-Env": navigator.webdriver ? "wd" : "ok" } };
  if (S.token) opts.headers.Authorization = "Bearer " + S.token;
  if (data !== undefined) {
    opts.method = "POST";
    opts.headers["Content-Type"] = "application/json";
    opts.body = JSON.stringify(data);
  }
  let r;
  try { r = await fetch(API + path, opts); } catch (e) {
    throw new Error("Le casino est injoignable (le bot est peut-être éteint).");
  }
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && S.token) { logout(true); }
  if (r.status === 428 && j.antibot && tries < 3) {  // vérification anti-bot, puis on relance l'action
    await captcha(j.antibot);
    return api(path, data, tries + 1);
  }
  if (!r.ok) throw new Error(j.error || `Erreur ${r.status}`);
  return j;
}

// ------------------------------------------------------------------ anti-bot
function captcha(info) {
  if (S.captcha) return S.captcha;  // une seule fenêtre même si plusieurs actions attendent
  S.captcha = new Promise((resolve, reject) => {
    const m = h(`<div class="modal-bg"><div class="card modal captcha">
      <h2>🤖 Vérification anti-bot</h2>
      <p class="muted">Recopie le code de l'image pour continuer à jouer.<br>Raison : <i id="cpReason"></i></p>
      <img id="cpImg" alt="Code à recopier">
      <form id="cpForm" class="row">
        <input id="cpIn" maxlength="9" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="Code">
        <button class="btn gold" id="cpOk">Valider</button>
      </form>
      <p id="cpMsg" class="muted"></p>
      <div class="row"><button class="btn" id="cpNew" type="button">🔄 Autre image</button>
        <button class="btn" id="cpClose" type="button">Plus tard</button></div>
      <p class="muted small">Tant que ce n'est pas fait, les jeux sont en pause ici et sur Discord.</p>
    </div></div>`);
    const show = (a, msg) => {
      $("#cpImg", m).src = a.image;
      $("#cpReason", m).textContent = a.reason;
      $("#cpMsg", m).textContent = msg || (a.locked ? `⏳ Trop d'erreurs : réessaie dans ${Math.ceil(a.locked / 60)} min.` : "");
      $("#cpIn", m).value = "";
      $("#cpIn", m).focus();
    };
    const done = (ok) => { m.remove(); S.captcha = null; ok ? resolve() : reject(new Error("Vérification anti-bot à faire avant de rejouer.")); };
    document.body.append(m);
    show(info);
    $("#cpForm", m).onsubmit = async (ev) => {
      ev.preventDefault();
      const code = $("#cpIn", m).value.trim();
      if (!code) return;
      $("#cpOk", m).disabled = true;
      try {
        const r = await fetch(API + "/api/antibot/repondre", { method: "POST",
          headers: { Authorization: "Bearer " + S.token, "Content-Type": "application/json", "X-Env": navigator.webdriver ? "wd" : "ok" },
          body: JSON.stringify({ code }) });
        const j = await r.json().catch(() => ({}));
        if (r.ok) { toast(j.message || "Vérifié !", "ok"); done(true); return; }
        if (j.antibot) show(j.antibot, j.error); else $("#cpMsg", m).textContent = j.error || "Erreur";
      } catch (e) { $("#cpMsg", m).textContent = "Le casino est injoignable."; }
      $("#cpOk", m).disabled = false;
    };
    $("#cpNew", m).onclick = async () => {
      const r = await call("/api/antibot/image", {});
      if (r && r.antibot) show(r.antibot); else if (r) done(true);
    };
    $("#cpClose", m).onclick = () => done(false);
  });
  return S.captcha;
}

// Le casino n'accepte qu'une action à la fois : les clics rapides passent l'un après l'autre.
let actionChain = Promise.resolve();
async function call(path, data) {
  const run = () => api(path, data);
  const p = data === undefined ? run() : (actionChain = actionChain.then(run, run));
  try { return await p; } catch (e) { toast(e.message, "err"); return null; }
}

function setBalance(n) {
  if (n === undefined || n === null) return;
  if (S.me) S.me.balance = n;
  const b = $("#balance");
  b.textContent = coins(n);
  b.classList.remove("bump"); void b.offsetWidth; b.classList.add("bump");
  setTimeout(() => b.classList.remove("bump"), 220);
}

async function refreshMe() {
  const me = await call("/api/me");
  if (me) { S.me = me; setBalance(me.balance); $("#avatar").src = me.user.avatar; $("#avatar").title = me.user.name; }
  return me;
}

// ------------------------------------------------------------------ connexion Discord
async function boot() {
  try {
    const cfg = await fetch("config.json?t=" + Date.now()).then((r) => r.json());
    API = (cfg.api_url || "").replace(/\/$/, "");
  } catch (e) { API = ""; }
  // servi directement par le bot (ou le serveur de test) : l'API est sur la même adresse
  if (["localhost", "127.0.0.1"].includes(location.hostname)) API = "";
  try { S.config = await api("/api/config"); } catch (e) {
    app.innerHTML = `<div class="login"><div class="box"><div class="hero">😴</div><h1>Casino fermé</h1>
      <p class="muted">Le bot LeCaz' est éteint pour le moment : le site revient dès qu'il est relancé.</p></div></div>`;
    return;
  }
  const q = new URLSearchParams(location.search);
  if (q.get("code")) {
    const expected = load("lecaz_state");
    history.replaceState(null, "", location.pathname + location.hash);
    if (!expected || q.get("state") !== expected) { toast("Connexion annulée (état invalide).", "err"); }
    else {
      app.innerHTML = `<div class="login"><div class="box"><div class="hero">🎰</div><h1>Connexion…</h1></div></div>`;
      try {
        const r = await api("/api/auth/exchange", { code: q.get("code"), redirect_uri: S.config.redirect_uri });
        store("lecaz_token", r.token);
      } catch (e) { toast(e.message, "err"); }
    }
    store("lecaz_state");
  }
  S.token = load("lecaz_token");
  if (!S.token) return showLogin();
  const me = await refreshMe();
  if (!me) return showLogin();
  $("#top").classList.remove("hidden");
  window.addEventListener("hashchange", route);
  route();
  setInterval(() => { if (!S.busy && document.visibilityState === "visible") refreshMe(); }, 30000);
}

function showLogin() {
  $("#top").classList.add("hidden");
  const c = S.config;
  app.innerHTML = `<div class="login"><div class="box">
    <div class="hero">🎰</div>
    <h1>LeCaz' Casino</h1>
    <p class="muted">Joue à tous les jeux du casino depuis ton navigateur.<br>
    Ta progression est la même que sur le serveur Discord <b>${esc(c.guild)}</b> : solde, niveau, succès, objets, prestige…</p>
    <button class="discord-btn" id="loginBtn">
      <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor"><path d="M20.3 4.4A19.6 19.6 0 0 0 15.4 3l-.6 1.3a18 18 0 0 0-5.5 0L8.7 3a19.6 19.6 0 0 0-4.9 1.5C.7 9.1-.2 13.6.3 18a19.7 19.7 0 0 0 6 3l1.3-2.1c-.7-.3-1.4-.6-2-1l.5-.4a14 14 0 0 0 11.9 0l.5.4c-.6.4-1.3.7-2 1l1.3 2.1a19.7 19.7 0 0 0 6-3c.5-5.1-.9-9.6-3.6-13.6ZM8 15.3c-1.2 0-2.1-1.1-2.1-2.4S6.8 10.5 8 10.5s2.2 1.1 2.1 2.4c0 1.3-.9 2.4-2.1 2.4Zm8 0c-1.2 0-2.1-1.1-2.1-2.4s.9-2.4 2.1-2.4 2.2 1.1 2.1 2.4c0 1.3-.9 2.4-2.1 2.4Z"/></svg>
      Se connecter avec Discord</button>
    ${c.oauth_ready ? "" : `<p class="neg" style="margin-top:18px">La connexion Discord n'est pas encore configurée sur le bot.</p>`}
    <p class="muted" style="margin-top:28px;font-size:13px">Monnaie virtuelle uniquement — aucune valeur réelle.</p>
  </div></div>`;
  $("#loginBtn").onclick = () => {
    const st = Math.random().toString(36).slice(2) + Date.now().toString(36);
    store("lecaz_state", st);
    const p = new URLSearchParams({ client_id: c.client_id, redirect_uri: c.redirect_uri, response_type: "code",
      scope: "identify", state: st, prompt: "none" });
    location.href = "https://discord.com/oauth2/authorize?" + p;
  };
}

async function logout(expired) {
  if (!expired) await api("/api/auth/logout", {}).catch(() => {});
  store("lecaz_token"); S.token = null;
  if (expired) toast("Session expirée, reconnecte-toi.", "err");
  showLogin();
}

// ------------------------------------------------------------------ navigation
const GAMES = [
  { id: "slots", name: "Machine à sous", ico: "🎰", desc: "Jusqu'à x100, et 7️⃣7️⃣7️⃣ = jackpot", bg: "linear-gradient(135deg,#7c3aed,#db2777)" },
  { id: "blackjack", name: "Blackjack", ico: "🃏", desc: "Bats le croupier — blackjack x2.5", bg: "linear-gradient(135deg,#15803d,#065f46)" },
  { id: "roulette", name: "Roulette", ico: "🎡", desc: "Couleur, parité ou numéro x36", bg: "linear-gradient(135deg,#b91c1c,#7f1d1d)" },
  { id: "crash", name: "Crash", ico: "🚀", desc: "Encaisse avant l'explosion", bg: "linear-gradient(135deg,#4338ca,#1e1b4b)" },
  { id: "mines", name: "Mines", ico: "💣", desc: "Des diamants, et des bombes", bg: "linear-gradient(135deg,#0f766e,#134e4a)" },
  { id: "plinko", name: "Plinko", ico: "🔴", desc: "La bille décide : jusqu'à x28", bg: "linear-gradient(135deg,#c2410c,#7c2d12)" },
  { id: "hilo", name: "Hi-Lo", ico: "📈", desc: "Plus haut ou plus bas ?", bg: "linear-gradient(135deg,#0369a1,#0c4a6e)" },
  { id: "421", name: "421", ico: "🎲", desc: "3 dés, 3 lancers — jusqu'à x8", bg: "linear-gradient(135deg,#6d28d9,#3b0764)" },
  { id: "pileouface", name: "Pile ou face", ico: "🪙", desc: "x1.9, une chance sur deux", bg: "linear-gradient(135deg,#ca8a04,#713f12)" },
  { id: "roue", name: "Roue de la fortune", ico: "🎁", desc: "Gratuite, une fois par jour", bg: "linear-gradient(135deg,#db2777,#9d174d)" },
];
const DISCORD_ONLY = [
  ["🏇", "Course PMU"], ["🚀", "Crash multi"], ["♠️", "Poker"], ["🃏", "Table de blackjack"], ["⚔️", "Duels"],
  ["🔫", "Roulette russe"], ["🐓", "Combats de coqs"], ["📈", "Bourse"], ["🎟️", "Loterie"], ["🏆", "Tournois & paris"],
];

let leaveHooks = [];
function onLeave(fn) { leaveHooks.push(fn); }

function route() {
  leaveHooks.forEach((f) => { try { f(); } catch (e) {} });
  leaveHooks = [];
  const parts = location.hash.replace(/^#\/?/, "").split("/");
  const r = parts[0] || "";
  document.querySelectorAll("#nav a").forEach((a) => a.classList.toggle("on", a.dataset.r === (r === "jeu" ? "jeux" : r)));
  $("#nav").classList.remove("open");
  window.scrollTo(0, 0);
  const pages = { "": pageHome, jeux: pageGames, jeu: () => pageGame(parts[1]), inventaire: pageInventory,
    classement: pageLeaderboard, progression: pageProgress, profil: pageProfile };
  (pages[r] || pageHome)();
}
$("#menuBtn").onclick = () => $("#nav").classList.toggle("open");

function title(ico, text, extra = "") {
  return `<div class="page-title"><span style="font-size:36px">${ico}</span><h1>${esc(text)}</h1><div class="spacer"></div>${extra}</div>`;
}

function dur(s) {
  s = Math.max(0, Math.round(s));
  const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60);
  return hh ? `${hh} h ${mm} min` : `${Math.max(1, mm)} min`;
}

// ------------------------------------------------------------------ accueil
async function pageHome() {
  const me = await refreshMe();
  if (!me) return;
  const lv = me.level;
  const hh = me.happy_hour;
  const cd = me.cooldowns;
  app.innerHTML = `
    ${hh ? `<div class="banner hh">🎉 HAPPY HOUR x${hh.mult} — tes gains sont multipliés jusqu'à ${new Date(hh.until * 1000).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })} <span class="spacer"></span> bonus restant ${coins(hh.remaining)}</div>` : ""}
    <div class="grid g3" style="grid-template-columns:2fr 1fr 1fr">
      <div class="card hero-card">
        <img class="big-avatar" src="${me.user.avatar}" alt="">
        <div style="flex:1">
          <h2 style="font-size:26px;margin:0">${esc(me.user.name)} <span class="gold">${me.prestige.stars}</span></h2>
          <div class="muted">${esc(lv.title)} • niveau ${lv.level} • rang #${me.rank}</div>
          <div class="xpbar"><div style="width:${Math.min(100, (lv.xp / lv.need) * 100)}%"></div></div>
          <div class="muted" style="font-size:13px;margin-top:4px">${fmt(lv.xp)} / ${fmt(lv.need)} XP</div>
        </div>
      </div>
      <div class="card stat"><div class="label">Solde</div><div class="value gold num">${coins(me.balance)}</div>
        <div class="muted" style="font-size:13px">mise max ${coins(me.max_bet)}</div></div>
      <div class="card stat"><div class="label">Jackpot progressif</div><div class="value num">${coins(me.jackpot)}</div>
        <div class="muted" style="font-size:13px">à décrocher aux slots</div></div>
    </div>
    <div class="banner jdj" style="margin-top:16px">🌟 Jeu du jour : <b>${esc(me.jeu_du_jour.label)}</b>
      <span class="muted">+${me.jeu_du_jour.pct} % sur tes gains</span><span class="spacer"></span>
      ${GAMES.find((g) => g.id === me.jeu_du_jour.game) ? `<a class="btn small gold" href="#/jeu/${me.jeu_du_jour.game}">Jouer</a>` : ""}</div>
    <div class="quick">
      <button class="btn" id="qDaily"><span class="ico">🎁</span>Daily<small>${cd.daily > 0 ? "dans " + dur(cd.daily) : "série 🔥 " + me.streak}</small></button>
      <button class="btn" id="qWork"><span class="ico">💼</span>Travail<small>${cd.travail > 0 ? "dans " + dur(cd.travail) : "80 à 250 🪙"}</small></button>
      <a class="btn" href="#/jeu/roue"><span class="ico">🎡</span>Roue<small>${cd.roue > 0 ? "dans " + dur(cd.roue) : "disponible !"}</small></a>
    </div>
    ${me.effects.length ? `<div class="card" style="margin-top:16px"><h2>✨ Effets actifs</h2>${me.effects.map((e) => `<div>${esc(e)}</div>`).join("")}</div>` : ""}
    ${me.active ? `<div class="banner jdj" style="margin-top:16px">⏳ Tu as une partie de <b>${esc(me.active.kind)}</b> en cours.<span class="spacer"></span><a class="btn small gold" href="#/jeu/${me.active.kind}">Reprendre</a></div>` : ""}
    <h2 style="margin:28px 0 14px">🎮 Jeux</h2>
    <div class="games">${gameTiles()}</div>`;
  $("#qDaily").disabled = cd.daily > 0;
  $("#qWork").disabled = cd.travail > 0;
  $("#qDaily").onclick = async () => {
    const r = await call("/api/daily", {});
    if (r) { toast(`🎁 +${coins(r.amount)} — série 🔥 ${r.streak}${r.saved ? " (sauvée par ton briquet !)" : ""}`, "ok"); setBalance(r.balance); pageHome(); }
  };
  $("#qWork").onclick = async () => {
    const r = await call("/api/travail", {});
    if (r) { toast(`${r.emoji} ${r.job} : +${coins(r.gain)}`, "ok"); setBalance(r.balance); pageHome(); }
  };
}

function gameTiles() {
  const jdj = S.me && S.me.jeu_du_jour.game;
  return GAMES.map((g) => `<a class="game-tile" href="#/jeu/${g.id}" style="background:${g.bg}">
    ${g.id === jdj ? `<span class="tag">🌟 JEU DU JOUR</span>` : ""}
    <div class="ico">${g.ico}</div><h3>${esc(g.name)}</h3><p>${esc(g.desc)}</p></a>`).join("");
}

function pageGames() {
  app.innerHTML = title("🎮", "Jeux") + `<div class="games">${gameTiles()}</div>
    <h2 style="margin:30px 0 12px">💬 Sur Discord uniquement (pour l'instant)</h2>
    <div class="card"><div class="row">${DISCORD_ONLY.map(([e, n]) => `<span class="btn small" style="cursor:default">${e} ${n}</span>`).join("")}</div>
    <p class="muted" style="margin-bottom:0">Les jeux à plusieurs arrivent sur le site dans une prochaine mise à jour.</p></div>`;
}

// ------------------------------------------------------------------ composants de jeu
function betPanel(extra = "", opts = {}) {
  const last = parseInt(load("lecaz_bet") || "1000", 10) || 1000;
  const el = h(`<div class="card panel">
    <label>Mise</label>
    <div class="bet-input"><input type="number" min="1" step="1" value="${last}" id="bet" inputmode="numeric"></div>
    <div class="chips">
      <button class="btn small" data-a="half">½</button><button class="btn small" data-a="double">x2</button>
      <button class="btn small" data-a="1000">1k</button><button class="btn small" data-a="max">Max</button>
    </div>
    ${extra}
    <div style="margin-top:16px" id="actions"></div>
    <div class="muted" style="font-size:12px;margin-top:12px">Mise max : ${coins(S.me ? S.me.max_bet : 100000)}</div>
  </div>`);
  const inp = $("#bet", el);
  el.querySelectorAll("[data-a]").forEach((b) => (b.onclick = () => {
    const v = parseInt(inp.value, 10) || 0;
    const cap = Math.min(S.me ? S.me.max_bet : 100000, S.me ? S.me.balance : 100000);
    const a = b.dataset.a;
    inp.value = Math.max(1, Math.min(cap, a === "half" ? Math.floor(v / 2) : a === "double" ? v * 2 : a === "max" ? cap : 1000));
  }));
  el.bet = () => {
    const v = parseInt(inp.value, 10);
    if (!v || v < 1) { toast("Mise invalide.", "err"); return null; }
    store("lecaz_bet", String(v));
    return v;
  };
  el.lock = (on) => el.querySelectorAll("input, .chips button, [data-lockable]").forEach((x) => (x.disabled = on));
  return el;
}

function gameShell(g, panel, stageHtml) {
  app.innerHTML = title(g.ico, g.name, `<a class="btn small" href="#/jeux">← Jeux</a>`);
  const lay = h(`<div class="game-layout"></div>`);
  const stage = h(`<div class="card stage">${stageHtml}<div class="result" id="result"></div></div>`);
  if (panel) lay.append(panel); else lay.style.gridTemplateColumns = "1fr";
  lay.append(stage);
  app.append(lay);
  return stage;
}

function showResult(r, extraTxt = "") {
  const el = $("#result");
  if (!el || !r) return;
  const b = r.bonus || {};
  const bonuses = [b.happy_hour && `🎉 happy hour +${coins(b.happy_hour)}`, b.jeu_du_jour && `🌟 jeu du jour +${coins(b.jeu_du_jour)}`,
    b.prestige && `⭐ prestige +${coins(b.prestige)}`].filter(Boolean);
  const cls = r.net > 0 ? "pos" : r.net < 0 ? "neg" : "muted";
  const word = r.net > 0 ? "Gagné !" : r.net < 0 ? "Perdu…" : "Égalité, mise rendue";
  el.innerHTML = `<div class="net ${cls}">${word} ${r.net ? signed(r.net) : ""}</div>
    ${extraTxt ? `<div class="sub">${extraTxt}</div>` : ""}
    <div>${bonuses.map((x) => `<span class="bonus">${x}</span>`).join("")}</div>`;
  const stage = el.closest(".stage");
  if (stage) { stage.classList.remove("flash-win", "shake"); void stage.offsetWidth; stage.classList.add(r.net > 0 ? "flash-win" : r.net < 0 ? "shake" : ""); }
  setBalance(r.balance);
}
const clearResult = () => { const el = $("#result"); if (el) el.innerHTML = ""; };

function pageGame(id) {
  const g = GAMES.find((x) => x.id === id);
  if (!g) return pageGames();
  ({ slots: gSlots, blackjack: gBlackjack, roulette: gRoulette, crash: gCrash, mines: gMines, plinko: gPlinko,
    hilo: gHilo, "421": g421, pileouface: gCoin, roue: gWheel })[id](g);
}

async function resume(kind) {
  const r = await call("/api/jeu/en-cours");
  return r && r.active && r.active.kind === kind && !r.active.finished ? r.active : null;
}

// ------------------------------------------------------------------ pile ou face
function gCoin(g) {
  let choice = "pile";
  const panel = betPanel(`<label>Ton choix</label><div class="choice c2">
    <button class="btn on" data-c="pile" data-lockable>Pile</button><button class="btn" data-c="face" data-lockable>Face</button></div>`);
  panel.querySelectorAll("[data-c]").forEach((b) => (b.onclick = () => {
    choice = b.dataset.c; panel.querySelectorAll("[data-c]").forEach((x) => x.classList.toggle("on", x === b));
  }));
  const go = h(`<button class="btn gold big wide">Lancer la pièce</button>`);
  $("#actions", panel).append(go);
  gameShell(g, panel, `<div class="coin-wrap"><div class="coin" id="coin"><div class="face">PILE</div><div class="face back">FACE</div></div></div>`);
  let rot = 0;
  go.onclick = async () => {
    const bet = panel.bet(); if (!bet) return;
    go.disabled = true; panel.lock(true); clearResult(); S.busy = true;
    const r = await call("/api/jeu/pileouface", { choix: choice, mise: bet });
    if (r) {
      const coin = $("#coin");
      const target = r.result === "pile" ? 0 : 180;
      rot = rot - (rot % 360) + 360 * 5 + target;
      coin.style.transition = "transform 1.6s cubic-bezier(.2,.8,.2,1)";
      coin.style.transform = `rotateY(${rot}deg)`;
      await sleep(1650);
      showResult(r, `La pièce tombe sur ${r.result.toUpperCase()}`);
    }
    S.busy = false; panel.lock(false);
    setTimeout(() => (go.disabled = false), r ? 400 : 0);
  };
}

// ------------------------------------------------------------------ slots
async function gSlots(g) {
  const info = await call("/api/jeux");
  const syms = info ? info.slots.symbols : ["🍒", "🍋", "🍊", "🍇", "🔔", "⭐", "💎", "7️⃣"];
  const triple = info ? info.slots.triple : {};
  const panel = betPanel();
  const go = h(`<button class="btn gold big wide">🎰 Lancer</button>`);
  $("#actions", panel).append(go);
  const stage = gameShell(g, panel, `<div class="machine"><div class="reels">
      ${[0, 1, 2].map((i) => `<div class="reel"><div class="strip" id="strip${i}"><div class="sym">${syms[i]}</div></div></div>`).join("")}
    </div><div class="payline"></div></div>
    <div class="paytable">${syms.map((s) => `<div>${s}${s}${s} <b>${s === "7️⃣" ? "JACKPOT" : "x" + triple[s]}</b></div>`).join("")}</div>
    <div class="muted" style="font-size:13px;margin-top:8px">Une paire = x1.2 • jackpot progressif : ${coins(S.me ? S.me.jackpot : 0)}</div>`);
  const H = () => $(".reel").offsetHeight;
  go.onclick = async () => {
    const bet = panel.bet(); if (!bet) return;
    go.disabled = true; panel.lock(true); clearResult(); S.busy = true;
    const r = await call("/api/jeu/slots", { mise: bet });
    if (r) {
      const hgt = H();
      await Promise.all(r.reels.map(async (fin, i) => {
        const strip = $("#strip" + i);
        const n = 18 + i * 7;
        const list = Array.from({ length: n }, () => syms[Math.floor(Math.random() * syms.length)]);
        list[0] = strip.lastElementChild ? strip.lastElementChild.textContent : syms[0];
        list.push(fin);
        strip.style.transition = "none"; strip.style.transform = "translateY(0)";
        strip.innerHTML = list.map((s) => `<div class="sym">${s}</div>`).join("");
        void strip.offsetWidth;
        strip.style.transition = `transform ${1.2 + i * 0.45}s cubic-bezier(.15,.85,.25,1.03)`;
        strip.style.transform = `translateY(${-(list.length - 1) * hgt}px)`;
        await sleep(1250 + i * 450);
      }));
      const txt = r.jackpot ? `💥 JACKPOT PROGRESSIF ! +${coins(r.jackpot)}` : r.mult >= 100 ? "🎉 JACKPOT !" : r.mult >= 5 ? "✨ Trois identiques !" : r.mult > 0 ? "👌 Une paire !" : "💨 Rien cette fois…";
      showResult(r, txt);
    }
    S.busy = false; go.disabled = false; panel.lock(false);
  };
}

// ------------------------------------------------------------------ roulette
const WHEEL_ORDER = [0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26];
const REDS = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
function drawRoulette(cv, angle) {
  const ctx = cv.getContext("2d"), W = cv.width, R = W / 2;
  ctx.clearRect(0, 0, W, W);
  ctx.save(); ctx.translate(R, R); ctx.rotate(angle);
  const n = WHEEL_ORDER.length, a = (Math.PI * 2) / n;
  ctx.beginPath(); ctx.arc(0, 0, R - 2, 0, Math.PI * 2); ctx.fillStyle = "#5b3417"; ctx.fill();
  for (let i = 0; i < n; i++) {
    const num = WHEEL_ORDER[i];
    ctx.beginPath(); ctx.moveTo(0, 0);
    ctx.arc(0, 0, R - 18, -Math.PI / 2 + i * a - a / 2, -Math.PI / 2 + i * a + a / 2);
    ctx.fillStyle = num === 0 ? "#1f9e5a" : REDS.has(num) ? "#c62f3d" : "#1d1f29"; ctx.fill();
    ctx.strokeStyle = "rgba(255,215,120,.5)"; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.save(); ctx.rotate(i * a); ctx.fillStyle = "#fff"; ctx.font = `800 ${W * 0.038}px Inter, sans-serif`;
    ctx.textAlign = "center"; ctx.fillText(String(num), 0, -R + 42); ctx.restore();
  }
  ctx.beginPath(); ctx.arc(0, 0, R * 0.58, 0, Math.PI * 2); ctx.fillStyle = "#3b2312"; ctx.fill();
  const grd = ctx.createRadialGradient(0, 0, 5, 0, 0, R * 0.5);
  grd.addColorStop(0, "#ffe08a"); grd.addColorStop(1, "#8a5a12");
  ctx.beginPath(); ctx.arc(0, 0, R * 0.5, 0, Math.PI * 2); ctx.fillStyle = grd; ctx.fill();
  for (let k = 0; k < 4; k++) { ctx.rotate(Math.PI / 2); ctx.fillStyle = "#6b440e"; ctx.fillRect(-4, 0, 8, R * 0.42); }
  ctx.restore();
}
function gRoulette(g) {
  let pari = "rouge";
  const panel = betPanel(`<label>Ton pari</label><div class="choice c3">
      ${[["rouge", "🔴 Rouge"], ["noir", "⚫ Noir"], ["pair", "Pair"], ["impair", "Impair"], ["manque", "1-18"], ["passe", "19-36"]]
        .map(([v, t]) => `<button class="btn small ${v === "rouge" ? "on" : ""}" data-p="${v}" data-lockable>${t}</button>`).join("")}
    </div><div class="muted" style="font-size:12px;margin-top:6px">x2 • ou un numéro plein x36 :</div>
    <div class="num-grid">${[0, ...Array.from({ length: 36 }, (_, i) => i + 1)].map((n) =>
      `<button class="${n === 0 ? "z" : REDS.has(n) ? "r" : "b"}" data-p="${n}" data-lockable>${n}</button>`).join("")}</div>`);
  const pick = (v) => { pari = v; panel.querySelectorAll("[data-p]").forEach((x) => x.classList.toggle("on", x.dataset.p === v)); };
  panel.querySelectorAll("[data-p]").forEach((b) => (b.onclick = () => pick(b.dataset.p)));
  const go = h(`<button class="btn gold big wide">Lancer la bille</button>`);
  $("#actions", panel).append(go);
  gameShell(g, panel, `<div class="wheel-box"><div class="pointer"></div><canvas id="rw" width="760" height="760"></canvas></div>`);
  const cv = $("#rw");
  let angle = 0;
  drawRoulette(cv, angle);
  go.onclick = async () => {
    const bet = panel.bet(); if (!bet) return;
    go.disabled = true; panel.lock(true); clearResult(); S.busy = true;
    const r = await call("/api/jeu/roulette", { pari, mise: bet });
    if (r) {
      const idx = WHEEL_ORDER.indexOf(r.number), a = (Math.PI * 2) / WHEEL_ORDER.length;
      const base = angle % (Math.PI * 2);
      const target = angle - base + Math.PI * 2 * 6 + (Math.PI * 2 - idx * a);
      const start = angle, t0 = performance.now(), D = 4200;
      await new Promise((res) => {
        const step = (t) => {
          const p = Math.min(1, (t - t0) / D), e = 1 - Math.pow(1 - p, 4);
          angle = start + (target - start) * e; drawRoulette(cv, angle);
          p < 1 ? requestAnimationFrame(step) : res();
        };
        requestAnimationFrame(step);
      });
      const col = { rouge: "🔴", noir: "⚫", vert: "🟢" }[r.color];
      showResult(r, `La bille s'arrête sur ${col} ${r.number}`);
    }
    S.busy = false; go.disabled = false; panel.lock(false);
  };
}

// ------------------------------------------------------------------ cartes
function cardHtml(c, hidden) {
  if (hidden) return `<div class="pcard back"></div>`;
  const red = c.suit === "♥" || c.suit === "♦";
  return `<div class="pcard ${red ? "red" : ""}"><div class="tl">${esc(c.rank)}<br>${c.suit}</div><div class="mid">${c.suit}</div></div>`;
}

// ------------------------------------------------------------------ blackjack
async function gBlackjack(g) {
  const panel = betPanel();
  const deal = h(`<button class="btn gold big wide">Distribuer</button>`);
  const acts = h(`<div class="choice c3 hidden" style="margin-top:10px">
    <button class="btn blue" data-a="hit">➕ Tirer</button><button class="btn" data-a="stand">✋ Rester</button>
    <button class="btn green" data-a="double">💰 Doubler</button></div>`);
  $("#actions", panel).append(deal, acts);
  gameShell(g, panel, `<div class="felt">
      <div class="hand-label">Croupier <span class="v" id="dv">–</span></div><div class="hand" id="dealer"></div>
      <div style="height:26px"></div>
      <div class="hand" id="player"></div><div class="hand-label">Toi <span class="v" id="pv">–</span></div>
    </div>`);
  let shownDealer = 0;
  const render = async (s, animateDealer) => {
    $("#player").innerHTML = s.player.map((c) => cardHtml(c)).join("");
    $("#pv").textContent = s.player_value;
    if (s.dealer_hidden) {
      $("#dealer").innerHTML = cardHtml(s.dealer[0]) + cardHtml(null, true);
      $("#dv").textContent = s.dealer_value; shownDealer = 1;
    } else if (animateDealer) {
      for (let k = Math.max(2, shownDealer + 1); k <= s.dealer.length; k++) {
        $("#dealer").innerHTML = s.dealer.slice(0, k).map((c) => cardHtml(c)).join("");
        await sleep(650);
      }
      $("#dealer").innerHTML = s.dealer.map((c) => cardHtml(c)).join("");
      $("#dv").textContent = s.dealer_value;
    }
    const playing = !s.finished;
    acts.classList.toggle("hidden", !playing); deal.classList.toggle("hidden", playing);
    acts.querySelector('[data-a="double"]').disabled = !s.can_double;
    panel.lock(playing);
    if (s.finished && s.result) {
      const t = { blackjack: "🃏 Blackjack !", win: "✅ Tu gagnes !", push: "➖ Égalité.", lose: "❌ Le croupier gagne." }[s.outcome];
      showResult(s.result, t);
    }
  };
  deal.onclick = async () => {
    const bet = panel.bet(); if (!bet) return;
    deal.disabled = true; clearResult(); shownDealer = 0;
    const s = await call("/api/jeu/blackjack/start", { mise: bet });
    deal.disabled = false;
    if (s) { setBalance(S.me.balance - bet); await render(s, true); }
  };
  acts.querySelectorAll("button").forEach((b) => (b.onclick = async () => {
    acts.querySelectorAll("button").forEach((x) => (x.disabled = true));
    const s = await call("/api/jeu/blackjack/action", { action: b.dataset.a });
    acts.querySelectorAll("button").forEach((x) => (x.disabled = false));
    if (s) await render(s, s.finished);
  }));
  const cur = await resume("blackjack");
  if (cur) await render(cur, false);
}

// ------------------------------------------------------------------ crash
async function gCrash(g) {
  const panel = betPanel();
  const go = h(`<button class="btn gold big wide">🚀 Décoller</button>`);
  const cash = h(`<button class="btn green big wide hidden">💰 Encaisser</button>`);
  $("#actions", panel).append(go, cash);
  gameShell(g, panel, `<div class="crash-box"><canvas id="cc" width="1100" height="840"></canvas><div class="crash-mult" id="cm">x1.00</div></div>`);
  const cv = $("#cc"), ctx = cv.getContext("2d"), cm = $("#cm");
  let st = null, offset = 0, raf = 0, poll = 0, stars = Array.from({ length: 60 }, () => [Math.random(), Math.random(), Math.random()]);
  const now = () => Date.now() / 1000 + offset;
  const multAt = (t) => (t <= 0 ? 1 : Math.floor(Math.exp(st.speed * t) * 100) / 100);
  function draw(m, t, state) {
    const W = cv.width, H = cv.height;
    ctx.clearRect(0, 0, W, H);
    stars.forEach(([x, y, s]) => { ctx.fillStyle = `rgba(255,255,255,${0.2 + s * 0.5})`; ctx.fillRect(((x * W - t * 30 * s) % W + W) % W, y * H, 2 + s * 2, 2 + s * 2); });
    const tmax = Math.max(8, t * 1.15), mmax = Math.max(2, m * 1.15);
    const X = (tt) => 70 + (tt / tmax) * (W - 140), Y = (mm) => H - 70 - ((mm - 1) / (mmax - 1)) * (H - 160);
    ctx.strokeStyle = "rgba(255,255,255,.08)"; ctx.lineWidth = 2;
    for (let k = 1; k <= 4; k++) { const mm = 1 + ((mmax - 1) * k) / 4; ctx.beginPath(); ctx.moveTo(70, Y(mm)); ctx.lineTo(W - 40, Y(mm)); ctx.stroke();
      ctx.fillStyle = "rgba(255,255,255,.35)"; ctx.font = "600 22px Inter"; ctx.fillText("x" + mm.toFixed(1), 8, Y(mm) + 7); }
    if (t <= 0) return;
    const col = state === "boom" ? "#f05a5a" : state === "won" ? "#4fd283" : "#ffc846";
    const grad = ctx.createLinearGradient(0, H, 0, 0); grad.addColorStop(0, col + "00"); grad.addColorStop(1, col + "55");
    ctx.beginPath(); ctx.moveTo(X(0), Y(1));
    const N = 80; for (let i = 1; i <= N; i++) { const tt = (t * i) / N; ctx.lineTo(X(tt), Y(Math.exp(st.speed * tt))); }
    ctx.lineTo(X(t), H - 70); ctx.lineTo(X(0), H - 70); ctx.closePath(); ctx.fillStyle = grad; ctx.fill();
    ctx.beginPath(); ctx.moveTo(X(0), Y(1)); for (let i = 1; i <= N; i++) { const tt = (t * i) / N; ctx.lineTo(X(tt), Y(Math.exp(st.speed * tt))); }
    ctx.strokeStyle = col; ctx.lineWidth = 8; ctx.lineCap = "round"; ctx.stroke();
    ctx.font = "72px serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.save(); ctx.translate(X(t), Y(Math.exp(st.speed * t)));
    if (state === "boom") ctx.fillText("💥", 0, 0); else { ctx.rotate(-0.6); ctx.fillText("🚀", 0, 0); }
    ctx.restore(); ctx.textAlign = "start"; ctx.textBaseline = "alphabetic";
  }
  function stop() { cancelAnimationFrame(raf); clearInterval(poll); }
  onLeave(stop);
  function finish(s) {
    stop();
    const t = (s.cashed ? Math.log(s.cashed) / s.speed : Math.log(s.point) / s.speed);
    if (s.cashed) { cm.textContent = "x" + s.cashed.toFixed(2); cm.className = "crash-mult won"; draw(s.cashed, t, "won"); }
    else { cm.textContent = "💥 x" + s.point.toFixed(2); cm.className = "crash-mult boom"; draw(s.point, t, "boom"); }
    showResult(s.result, s.cashed ? `Encaissé à x${s.cashed.toFixed(2)} — la fusée a explosé à x${s.point.toFixed(2)}` : `BOUM ! La fusée a explosé à x${s.point.toFixed(2)}`);
    go.classList.remove("hidden"); cash.classList.add("hidden"); panel.lock(false); S.busy = false;
  }
  function fly(s) {
    st = s; offset = s.server_now - Date.now() / 1000;
    go.classList.add("hidden"); cash.classList.remove("hidden"); cash.disabled = false; panel.lock(true); S.busy = true;
    cm.className = "crash-mult";
    const loop = () => {
      const t = now() - st.start;
      if (t < 0) { cm.textContent = Math.ceil(-t) + "…"; draw(1, 0); }
      else { const m = multAt(t); cm.textContent = "x" + m.toFixed(2); cash.textContent = `💰 Encaisser ${coins(st.bet * m)}`; draw(m, t, "fly"); }
      raf = requestAnimationFrame(loop);
    };
    loop();
    poll = setInterval(async () => {
      const s2 = await api("/api/jeu/crash/etat").catch(() => null);
      if (s2 && s2.finished) finish(s2);
    }, 600);
  }
  go.onclick = async () => {
    const bet = panel.bet(); if (!bet) return;
    go.disabled = true; clearResult();
    const s = await call("/api/jeu/crash/start", { mise: bet });
    go.disabled = false;
    if (s) { setBalance(S.me.balance - bet); fly(s); }
  };
  cash.onclick = async () => {
    cash.disabled = true;
    const s = await call("/api/jeu/crash/cashout", {});
    if (s && s.finished) finish(s); else cash.disabled = false;
  };
  draw(1, 0);
  const cur = await resume("crash");
  if (cur) fly(cur);
}

// ------------------------------------------------------------------ mines
async function gMines(g) {
  let bombs = 3;
  const panel = betPanel(`<label>Bombes</label><div class="choice c3">
    ${[1, 3, 5, 7, 10].map((n) => `<button class="btn small ${n === 3 ? "on" : ""}" data-b="${n}" data-lockable>${n} 💣</button>`).join("")}</div>`);
  panel.querySelectorAll("[data-b]").forEach((b) => (b.onclick = () => {
    bombs = +b.dataset.b; panel.querySelectorAll("[data-b]").forEach((x) => x.classList.toggle("on", x === b));
  }));
  const go = h(`<button class="btn gold big wide">Commencer</button>`);
  const cash = h(`<button class="btn green big wide hidden">💰 Encaisser</button>`);
  $("#actions", panel).append(go, cash);
  gameShell(g, panel, `<div class="row" style="justify-content:center;margin-bottom:14px;gap:22px">
      <div class="stat" style="text-align:center"><div class="label">Multiplicateur</div><div class="value" id="mm">x1.00</div></div>
      <div class="stat" style="text-align:center"><div class="label">Prochaine case</div><div class="value muted" id="mn">–</div></div></div>
    <div class="mines-grid" id="grid">${Array.from({ length: 20 }, (_, i) => `<button class="mine" data-i="${i}" disabled>❔</button>`).join("")}</div>`);
  let s = null;
  const render = () => {
    const playing = s && !s.finished;
    $("#mm").textContent = "x" + (s ? s.mult.toFixed(2) : "1.00");
    $("#mn").textContent = s && s.next ? "x" + s.next.toFixed(2) : "–";
    document.querySelectorAll(".mine").forEach((b) => {
      const i = +b.dataset.i;
      b.className = "mine"; b.textContent = "❔"; b.disabled = !playing;
      if (!s) return;
      if (s.revealed.includes(i)) { b.className = "mine gem"; b.textContent = "💎"; b.disabled = true; }
      else if (s.finished && s.bombs) {
        if (s.bombs.includes(i)) { b.className = "mine bomb" + (i === s.hit ? "" : " ghost"); b.textContent = i === s.hit ? "💥" : "💣"; }
        else { b.className = "mine ghost"; b.textContent = "💎"; }
      }
    });
    go.classList.toggle("hidden", !!playing); cash.classList.toggle("hidden", !playing);
    cash.disabled = !s || !s.revealed.length;
    if (s && s.revealed.length) cash.textContent = `💰 Encaisser ${coins(s.bet * s.mult)}`;
    panel.lock(!!playing);
    if (s && s.finished && s.result) showResult(s.result, s.hit !== null ? "💥 BOUM ! Tu as touché une bombe." : `Encaissé à x${s.mult.toFixed(2)}`);
  };
  $("#grid").onclick = async (e) => {
    const b = e.target.closest(".mine"); if (!b || b.disabled) return;
    b.disabled = true;
    const r = await call("/api/jeu/mines/case", { case: +b.dataset.i });
    if (r) { s = r; render(); }
  };
  go.onclick = async () => {
    const bet = panel.bet(); if (!bet) return;
    clearResult();
    const r = await call("/api/jeu/mines/start", { mise: bet, bombes: bombs });
    if (r) { s = r; setBalance(S.me.balance - bet); render(); }
  };
  cash.onclick = async () => { cash.disabled = true; const r = await call("/api/jeu/mines/encaisser", {}); if (r) { s = r; render(); } };
  const cur = await resume("mines");
  if (cur) { s = cur; render(); }
}

// ------------------------------------------------------------------ plinko
async function gPlinko(g) {
  const info = await call("/api/jeux");
  const TABLES = info ? info.plinko : { faible: [], moyen: [], eleve: [] };
  let risk = "moyen";
  const panel = betPanel(`<label>Risque</label><div class="choice c3">
    ${[["faible", "Faible"], ["moyen", "Moyen"], ["eleve", "Élevé"]].map(([v, t]) => `<button class="btn small ${v === risk ? "on" : ""}" data-r="${v}" data-lockable>${t}</button>`).join("")}</div>`);
  const go = h(`<button class="btn gold big wide">Lâcher la bille</button>`);
  $("#actions", panel).append(go);
  gameShell(g, panel, `<div class="plinko-box"><canvas id="pc" width="900" height="780"></canvas></div>`);
  const cv = $("#pc"), ctx = cv.getContext("2d"), ROWS = 8, W = cv.width;
  const gap = 82, top = 80, rowH = 74;
  const pegX = (r, k) => W / 2 + (k - r / 2) * gap - gap / 2 + gap / 2 - (gap / 2);
  const slotX = (k) => W / 2 + (k - ROWS / 2) * gap;
  function board(ball, hit) {
    ctx.clearRect(0, 0, W, cv.height);
    for (let r = 0; r < ROWS; r++) for (let k = 0; k <= r + 1; k++) {
      const x = W / 2 + (k - (r + 1) / 2) * gap, y = top + r * rowH;
      ctx.beginPath(); ctx.arc(x, y, 8, 0, Math.PI * 2); ctx.fillStyle = "#cfd4ff"; ctx.fill();
    }
    const tbl = TABLES[risk];
    tbl.forEach((m, k) => {
      const x = slotX(k), y = top + ROWS * rowH + 10;
      const hot = m >= 5 ? "#f05a5a" : m >= 1.5 ? "#ff9f1c" : m >= 1 ? "#ffc846" : "#5aa9ff";
      ctx.fillStyle = k === hit ? "#ffffff" : hot;
      ctx.beginPath(); ctx.roundRect(x - gap / 2 + 4, y, gap - 8, 56, 10); ctx.fill();
      ctx.fillStyle = "#14112a"; ctx.font = "800 24px Inter"; ctx.textAlign = "center"; ctx.fillText("x" + m, x, y + 37);
    });
    ctx.textAlign = "start";
    if (ball) { ctx.beginPath(); ctx.arc(ball[0], ball[1], 15, 0, Math.PI * 2); ctx.fillStyle = "#ff4d4d"; ctx.shadowColor = "#ff4d4d"; ctx.shadowBlur = 20; ctx.fill(); ctx.shadowBlur = 0; }
  }
  panel.querySelectorAll("[data-r]").forEach((b) => (b.onclick = () => {
    risk = b.dataset.r; panel.querySelectorAll("[data-r]").forEach((x) => x.classList.toggle("on", x === b)); board();
  }));
  board();
  go.onclick = async () => {
    const bet = panel.bet(); if (!bet) return;
    go.disabled = true; panel.lock(true); clearResult(); S.busy = true;
    const r = await call("/api/jeu/plinko", { mise: bet, risque: risk });
    if (r) {
      // positions : au-dessus de chaque rangée, la bille est entre deux clous
      const pts = [[W / 2, top - 60]];
      let k = 0;
      for (let row = 0; row < ROWS; row++) { k += r.path[row]; pts.push([W / 2 + (k - (row + 1) / 2) * gap, top + row * rowH + rowH / 2]); }
      pts.push([slotX(r.slot), top + ROWS * rowH + 30]);
      for (let i = 1; i < pts.length; i++) {
        const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
        const t0 = performance.now(), D = 210;
        await new Promise((res) => {
          const st = (t) => {
            const p = Math.min(1, (t - t0) / D);
            board([x0 + (x1 - x0) * p, y0 + (y1 - y0) * p - Math.sin(p * Math.PI) * 22]);
            p < 1 ? requestAnimationFrame(st) : res();
          };
          requestAnimationFrame(st);
        });
      }
      board(null, r.slot);
      showResult(r, `La bille tombe dans x${r.mult}`);
    }
    S.busy = false; go.disabled = false; panel.lock(false);
  };
}

// ------------------------------------------------------------------ hi-lo
async function gHilo(g) {
  const panel = betPanel();
  const go = h(`<button class="btn gold big wide">Tirer une carte</button>`);
  const acts = h(`<div class="grid hidden" style="gap:8px">
    <button class="btn blue big" data-a="haut">⬆️ Plus haut</button><button class="btn violet big" data-a="bas">⬇️ Plus bas</button>
    <button class="btn green" data-a="encaisser">💰 Encaisser</button></div>`);
  $("#actions", panel).append(go, acts);
  gameShell(g, panel, `<div class="row" style="gap:30px;justify-content:center">
      <div class="stat" style="text-align:center"><div class="label">Série</div><div class="value" id="hs">🔥 0</div></div>
      <div class="stat" style="text-align:center"><div class="label">Gain si tu encaisses</div><div class="value gold" id="hg">–</div></div></div>
    <div class="hilo-card" id="hc">${cardHtml(null, true)}</div><div class="hist" id="hh"></div>
    <div class="muted" style="font-size:13px;margin-top:10px">As = plus petite carte • Roi = plus grande • égalité = on rejoue</div>`);
  let s = null;
  const render = () => {
    const playing = s && !s.finished;
    if (s) $("#hc").innerHTML = cardHtml(s.card);
    $("#hs").textContent = "🔥 " + (s ? s.streak : 0);
    $("#hg").textContent = s && s.gain ? coins(s.gain) : "–";
    $("#hh").innerHTML = s ? s.history.map((c) => `<span class="${c.suit === "♥" || c.suit === "♦" ? "neg" : ""}">${c.rank}${c.suit}${c.tie ? " 🔁" : ""}</span>`).join("→") : "";
    acts.classList.toggle("hidden", !playing); go.classList.toggle("hidden", !!playing);
    if (s) {
      const up = acts.querySelector('[data-a="haut"]'), dn = acts.querySelector('[data-a="bas"]');
      up.disabled = !s.up; dn.disabled = !s.down;
      up.textContent = s.up ? `⬆️ Plus haut x${s.up}` : "⬆️ Plus haut"; dn.textContent = s.down ? `⬇️ Plus bas x${s.down}` : "⬇️ Plus bas";
      acts.querySelector('[data-a="encaisser"]').disabled = !s.streak;
    }
    panel.lock(!!playing);
    if (s && s.finished && s.result) showResult(s.result, s.last_ok === false ? "❌ Raté !" : `Encaissé après ${s.streak} bonne(s) réponse(s)`);
  };
  go.onclick = async () => {
    const bet = panel.bet(); if (!bet) return;
    clearResult();
    const r = await call("/api/jeu/hilo/start", { mise: bet });
    if (r) { s = r; setBalance(S.me.balance - bet); render(); }
  };
  acts.querySelectorAll("button").forEach((b) => (b.onclick = async () => {
    acts.querySelectorAll("button").forEach((x) => (x.disabled = true));
    const r = await call("/api/jeu/hilo/action", { action: b.dataset.a });
    if (r) { s = r; render(); } else render();
  }));
  const cur = await resume("hilo");
  if (cur) { s = cur; render(); }
}

// ------------------------------------------------------------------ 421
const PIPS = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
const dieHtml = (v, cls = "") => `<div class="die ${cls}">${Array.from({ length: 9 }, (_, i) => PIPS[v].includes(i) ? `<div class="pip"></div>` : "<div></div>").join("")}</div>`;
async function g421(g) {
  const panel = betPanel();
  const go = h(`<button class="btn gold big wide">Lancer les dés</button>`);
  const acts = h(`<div class="grid hidden" style="gap:8px">
    <button class="btn blue big" data-a="sel">🎲 Relancer la sélection</button><button class="btn violet" data-a="all">🔄 Tout relancer</button>
    <button class="btn green big" data-a="keep">💰 Garder</button></div>`);
  $("#actions", panel).append(go, acts);
  gameShell(g, panel, `<div class="row" style="gap:30px;justify-content:center;margin-bottom:20px">
      <div class="stat" style="text-align:center"><div class="label">Lancer</div><div class="value" id="qt">–</div></div>
      <div class="stat" style="text-align:center"><div class="label">Combinaison</div><div class="value" id="qc">–</div></div>
      <div class="stat" style="text-align:center"><div class="label">Si tu gardes</div><div class="value gold" id="qg">–</div></div></div>
    <div class="dice" id="dice">${[4, 2, 1].map((v) => dieHtml(v)).join("")}</div>
    <div class="muted" style="margin-top:44px;font-size:13px">Clique sur un dé pour le relancer • plus tu relances, moins ça paie</div>
    <div id="qtab" style="margin-top:12px;font-size:14px"></div>`);
  let s = null, sel = [false, false, false];
  const render = (rolling) => {
    const playing = s && !s.finished;
    if (s) {
      $("#dice").innerHTML = s.dice.map((v, i) => dieHtml(v, (rolling && rolling[i] ? "rolling " : "") + (sel[i] ? "reroll" : "")).replace('class="die', `data-i="${i}" class="die`) +
        "").join("");
      $("#qt").textContent = `${s.throw}/${s.max_throws}`;
      $("#qc").textContent = `${s.combo_emoji} ${s.combo_name}`;
      $("#qg").textContent = s.gain ? coins(s.gain) : "rien";
      $("#qtab").innerHTML = s.table.map((t) => `<span class="btn small" style="cursor:default">${t.emoji} ${t.name} : ${t.mults.map((m) => "x" + m).join(" / ")}</span>`).join(" ");
    }
    acts.classList.toggle("hidden", !playing); go.classList.toggle("hidden", !!playing);
    if (s) {
      acts.querySelector('[data-a="sel"]').disabled = !sel.some(Boolean) || s.throw >= s.max_throws;
      acts.querySelector('[data-a="all"]').disabled = s.throw >= s.max_throws;
      acts.querySelector('[data-a="keep"]').disabled = false;
    }
    panel.lock(!!playing);
    if (s && s.finished && s.result) showResult(s.result, (s.note ? s.note + " • " : "") + `${s.combo_emoji} ${s.combo_name}`);
  };
  $("#dice").onclick = (e) => {
    const d = e.target.closest(".die"); if (!d || !s || s.finished || s.throw >= s.max_throws) return;
    sel[+d.dataset.i] = !sel[+d.dataset.i]; render();
  };
  const roll = async (which) => {
    acts.querySelectorAll("button").forEach((x) => (x.disabled = true));
    render(which); await sleep(600);
    const r = await call("/api/jeu/421/action", { relancer: which });
    sel = [false, false, false];
    if (r) s = r;
    render();
  };
  acts.querySelector('[data-a="sel"]').onclick = () => roll(sel.slice());
  acts.querySelector('[data-a="all"]').onclick = () => roll([true, true, true]);
  acts.querySelector('[data-a="keep"]').onclick = async () => {
    const r = await call("/api/jeu/421/action", { action: "garder" }); if (r) { s = r; render(); }
  };
  go.onclick = async () => {
    const bet = panel.bet(); if (!bet) return;
    clearResult(); go.disabled = true;
    const r = await call("/api/jeu/421/start", { mise: bet });
    go.disabled = false;
    if (r) { s = r; sel = [false, false, false]; setBalance(S.me.balance - bet); render([true, true, true]); await sleep(500); render(); }
  };
  const cur = await resume("421");
  if (cur) { s = cur; render(); }
}

// ------------------------------------------------------------------ roue de la fortune
async function gWheel(g) {
  const info = await call("/api/jeux");
  const segs = info ? info.wheel : [];
  const me = await refreshMe();
  const left = me ? me.cooldowns.roue : 0;
  gameShell(g, null, `<div class="wheel-box" style="width:420px;height:420px"><div class="pointer"></div><canvas id="wc" width="840" height="840"></canvas></div>
    <button class="btn gold big" id="spin" style="margin-top:20px">${left > 0 ? "Disponible dans " + dur(left) : "🎡 Tourner la roue (gratuit)"}</button>`);
  const cv = $("#wc"), ctx = cv.getContext("2d"), W = cv.width, R = W / 2;
  const COLS = ["#94a3b8", "#a16207", "#16a34a", "#2563eb", "#7c3aed", "#ea580c", "#dc2626", "#eab308"];
  const n = segs.length, a = (Math.PI * 2) / n;
  let angle = 0;
  function draw() {
    ctx.clearRect(0, 0, W, W); ctx.save(); ctx.translate(R, R); ctx.rotate(angle);
    for (let i = 0; i < n; i++) {
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, R - 10, -Math.PI / 2 + i * a - a / 2, -Math.PI / 2 + i * a + a / 2);
      ctx.fillStyle = COLS[i % COLS.length]; ctx.fill(); ctx.strokeStyle = "#fff"; ctx.lineWidth = 4; ctx.stroke();
      ctx.save(); ctx.rotate(i * a); ctx.fillStyle = "#fff"; ctx.font = "900 44px Inter"; ctx.textAlign = "center";
      ctx.fillText(fmt(segs[i].prize), 0, -R + 110); ctx.font = "60px serif"; ctx.fillText(segs[i].emoji, 0, -R + 190); ctx.restore();
    }
    ctx.beginPath(); ctx.arc(0, 0, 60, 0, Math.PI * 2); ctx.fillStyle = "#ffc846"; ctx.fill();
    ctx.restore();
  }
  draw();
  const btn = $("#spin");
  btn.disabled = left > 0;
  btn.onclick = async () => {
    btn.disabled = true; clearResult();
    const r = await call("/api/roue", {});
    if (!r) { btn.disabled = false; return; }
    const target = angle - (angle % (Math.PI * 2)) + Math.PI * 2 * 7 + (Math.PI * 2 - r.index * a);
    const start = angle, t0 = performance.now(), D = 5000;
    await new Promise((res) => {
      const st = (t) => { const p = Math.min(1, (t - t0) / D); angle = start + (target - start) * (1 - Math.pow(1 - p, 4)); draw(); p < 1 ? requestAnimationFrame(st) : res(); };
      requestAnimationFrame(st);
    });
    showResult({ net: r.prize, balance: r.balance }, r.prize >= 10000 ? "🌟 JACKPOT DE LA ROUE !" : "Reviens demain pour un nouveau tour !");
    btn.textContent = "Disponible dans 24 h";
  };
}

// ------------------------------------------------------------------ inventaire
async function pageInventory() {
  const inv = await call("/api/inventaire");
  if (!inv) return;
  const byR = {};
  inv.items.forEach((i) => (byR[i.rarity_name] = byR[i.rarity_name] || []).push(i));
  app.innerHTML = title("🎒", `Inventaire — ${inv.total}/${inv.cap}`) + `
    <div class="grid g2" style="margin-bottom:18px">
      <div class="card"><h2>📦 Coffres mystère</h2>
        <p class="muted" style="margin-top:0">${coins(inv.chest_price)} le coffre • Rare garanti dans ${inv.pity.rare} coffre(s) max • Légendaire garanti dans ${fmt(inv.pity.legendary)}</p>
        <div class="row"><button class="btn gold" data-c="1">Ouvrir 1 coffre</button><button class="btn violet" data-c="5">Ouvrir 5</button><button class="btn violet" data-c="10">Ouvrir 10</button></div></div>
      <div class="card"><h2>✨ Effets actifs</h2>${inv.effects.length ? inv.effects.map((e) => `<div>${esc(e)}</div>`).join("") : `<p class="muted" style="margin:0">Aucun effet actif.</p>`}</div>
    </div>
    ${inv.pending.length ? `<div class="card" style="margin-bottom:18px;border-color:var(--red)"><h2>⚠️ Objets en attente (inventaire plein)</h2>
      <p class="muted" style="margin-top:0">Fais de la place puis récupère-les, sinon ils seront vendus automatiquement.</p>
      <div class="items">${inv.pending.map((i) => itemCard(i, `<button class="btn small green" data-pc="${i.key}">Récupérer</button><button class="btn small" data-ps="${i.key}">Vendre</button>`)).join("")}</div></div>` : ""}
    ${inv.items.length ? inv.items.length && `<div class="items">${inv.items.map((i) => itemCard(i, `
      <button class="btn small green" data-u="${i.key}">Utiliser</button>${i.qty > 1 ? `<button class="btn small" data-ua="${i.key}">Tout utiliser</button>` : ""}
      <button class="btn small" data-s="${i.key}">Vendre ${coins(i.sell)}</button>`)).join("")}</div>` : `<div class="card muted">Ton inventaire est vide : ouvre un coffre !</div>`}
    <div id="reveal"></div>`;
  app.querySelectorAll("[data-c]").forEach((b) => (b.onclick = async () => {
    b.disabled = true;
    const r = await call("/api/coffre", { nombre: +b.dataset.c });
    b.disabled = false;
    if (!r) return;
    setBalance(r.balance);
    const best = r.items.reduce((a, x) => (rank(x) > rank(a) ? x : a));
    const m = h(`<div class="modal-bg"><div class="card modal" style="text-align:center"><div style="font-size:90px" id="chest">📦</div>
      <h2 id="chtxt">Le coffre tremble…</h2><div class="chest-reveal hidden" id="chitems"></div>
      <button class="btn gold hidden" id="chok" style="margin-top:16px">Super !</button></div></div>`);
    document.body.append(m);
    $("#chest", m).classList.add("shake"); await sleep(900);
    $("#chtxt", m).innerHTML = `Une lueur <span style="color:${best.color}">${best.rarity_name.toLowerCase()}</span> s'échappe…`; await sleep(900);
    $("#chest", m).textContent = "✨";
    $("#chitems", m).innerHTML = r.items.map((i, k) => itemCard(i, "", `animation-delay:${k * 80}ms`)).join("");
    $("#chitems", m).classList.remove("hidden"); $("#chok", m).classList.remove("hidden");
    if (r.pending) toast(`${r.pending} objet(s) en attente : ton inventaire est plein !`, "err");
    $("#chok", m).onclick = () => { m.remove(); pageInventory(); };
  }));
  const act = async (path, data, okMsg) => { const r = await call(path, data); if (r) { if (r.balance !== undefined) setBalance(r.balance); toast(okMsg(r), "ok"); pageInventory(); } };
  app.querySelectorAll("[data-u]").forEach((b) => (b.onclick = () => act("/api/objet/utiliser", { objet: b.dataset.u, quantite: 1 }, (r) => r.message)));
  app.querySelectorAll("[data-ua]").forEach((b) => (b.onclick = () => act("/api/objet/utiliser", { objet: b.dataset.ua, tout: true }, (r) => `${r.used}× utilisé(s) : ${r.message}`)));
  app.querySelectorAll("[data-s]").forEach((b) => (b.onclick = () => act("/api/objet/revendre", { objet: b.dataset.s, quantite: 1 }, (r) => `Vendu pour ${coins(r.gain)}`)));
  app.querySelectorAll("[data-pc]").forEach((b) => (b.onclick = () => act("/api/objet/attente", { action: "recuperer", objet: b.dataset.pc }, (r) => `${r.claimed} objet(s) récupéré(s)`)));
  app.querySelectorAll("[data-ps]").forEach((b) => (b.onclick = () => act("/api/objet/attente", { action: "vendre", objet: b.dataset.ps }, (r) => `Vendu pour ${coins(r.gain)}`)));
}
const RANKS_ORDER = ["commun", "peu_commun", "rare", "epique", "legendaire"];
const rank = (i) => RANKS_ORDER.indexOf(i.rarity);
function itemCard(i, buttons, style = "") {
  return `<div class="item" style="border-left-color:${i.color};${style}"><div class="head"><span class="e">${i.emoji}</span>
    <div><div class="n">${esc(i.name)} ${i.qty > 1 ? `<span class="muted">×${i.qty}</span>` : ""}</div>
    <div class="r" style="color:${i.color}">${esc(i.rarity_name)}</div></div></div><p>${esc(i.desc)}</p>
    ${buttons ? `<div class="row">${buttons}</div>` : ""}</div>`;
}

// ------------------------------------------------------------------ classement
async function pageLeaderboard(kind = "solde") {
  const r = await call("/api/classement?type=" + kind);
  if (!r) return;
  app.innerHTML = title("🏆", "Classement", `<div class="row"><button class="btn small ${kind === "solde" ? "gold" : ""}" data-k="solde">💰 Richesse</button>
    <button class="btn small ${kind === "niveau" ? "gold" : ""}" data-k="niveau">⭐ Niveau</button></div>`) + `
    <div class="card"><table class="table"><tbody>${r.rows.map((x, i) => `<tr class="${x.me ? "me" : ""}">
      <td style="width:50px"><span class="medal">${["🥇", "🥈", "🥉"][i] || "#" + (i + 1)}</span></td>
      <td><div class="lb-user"><img src="${x.avatar}" alt="">${esc(x.name)} <span class="gold">${x.stars}</span></div></td>
      <td style="text-align:right" class="num">${kind === "niveau" ? `niveau <b>${x.level}</b> <span class="muted">${esc(x.title)}</span>` : `<b>${coins(x.value)}</b>`}</td>
    </tr>`).join("")}</tbody></table>
    <p class="muted" style="margin-bottom:0">Ta place : #${r.my_rank}</p></div>`;
  app.querySelectorAll("[data-k]").forEach((b) => (b.onclick = () => pageLeaderboard(b.dataset.k)));
}

// ------------------------------------------------------------------ progression
async function pageProgress() {
  const [d, a, o, p] = await Promise.all([call("/api/defis"), call("/api/succes"), call("/api/objectif"), call("/api/prestige")]);
  if (!d || !a || !o || !p) return;
  const got = a.rows.filter((x) => x.at).length;
  const pct = o.total / o.target;
  const canPrestige = p.balance >= p.next_cost;
  app.innerHTML = title("📈", "Progression") + `
    <div class="grid g2">
      <div class="card"><h2>🎯 Défis du jour</h2>${d.rows.map((c) => `<div style="margin-bottom:14px">
        <div class="row"><b>${c.done ? "✅" : "▫️"} ${esc(c.text)}</b><span class="spacer"></span><span class="gold">+${coins(c.reward)}</span></div>
        <div class="progress" style="margin-top:6px"><div style="width:${(c.progress / c.goal) * 100}%"></div></div>
        <div class="muted" style="font-size:12px">${fmt(c.progress)} / ${fmt(c.goal)}</div></div>`).join("")}
        <p class="muted" style="margin:0;font-size:13px">Les 3 défis terminés : bonus de ${coins(d.all_bonus)} !</p></div>
      <div class="card"><h2>🤝 Objectif commun de la semaine</h2>
        <div class="row"><b class="num">${coins(o.total)}</b><span class="muted">/ ${coins(o.target)}</span><span class="spacer"></span><b>${Math.round(pct * 100)} %</b></div>
        <div class="progress" style="margin:8px 0 12px;height:14px"><div style="width:${Math.min(100, (pct / 1.5) * 100)}%"></div></div>
        ${o.tiers.map((t) => `<div>${t.reached ? "✅" : t.emoji} <b>${t.pct} %</b> — ${esc(t.label)}</div>`).join("")}
        <p class="muted" style="font-size:13px;margin-bottom:0">${o.my_games >= o.min_games ? `✅ ${o.my_games} parties cette semaine : tu toucheras les récompenses.` : `${o.my_games}/${o.min_games} parties pour toucher les récompenses.`}
        Fin ${new Date(o.ends * 1000).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" })}.</p></div>
    </div>
    <div class="card" style="margin-top:16px"><h2>⭐ Prestige ${p.level ? `— niveau ${p.level} ${p.stars}` : ""}</h2>
      <p class="muted" style="margin-top:0">Sacrifie des jetons pour +${p.gain_bonus} % sur tes gains, ${p.cashback} % de cashback sur tes pertes chaque jour à ${p.cashback_hour}h, et une mise max plus haute.</p>
      <div class="row" style="margin-bottom:12px">${p.tiers.map((t) => `<span class="btn small" style="cursor:default;${t.done ? "border-color:var(--gold)" : ""}">${t.done ? "✅" : "▫️"} P${t.level} : ${fmt(t.cost)} → mise max ${fmt(t.cap)}</span>`).join("")}</div>
      <button class="btn gold" id="prest" ${canPrestige ? "" : "disabled"}>Passer prestige ${p.level + 1} (${coins(p.next_cost)})</button>
      ${canPrestige ? "" : `<span class="muted" style="margin-left:10px">Il te manque ${coins(p.next_cost - p.balance)}</span>`}</div>
    <div class="card" style="margin-top:16px"><h2>🏅 Succès — ${got}/${a.rows.length}</h2>
      <div class="grid g3">${a.rows.map((x) => `<div class="ach ${x.at ? "" : "locked"}"><span class="e">${x.emoji}</span>
        <div><b>${esc(x.name)}</b><div class="muted" style="font-size:13px">${esc(x.desc)} • +${coins(x.reward)}</div></div></div>`).join("")}</div></div>`;
  const pb = $("#prest");
  if (pb) pb.onclick = async () => {
    if (!confirm(`Sacrifier ${coins(p.next_cost)} pour passer prestige ${p.level + 1} ?\nTon solde, ton inventaire et tes actions repartiront à zéro. C'est irréversible.`)) return;
    const r = await call("/api/prestige", { confirmer: true });
    if (r) { setBalance(r.balance); toast(`🌟 Prestige ${r.level} ! Mise max : ${coins(r.max_bet)}`, "ok"); refreshMe(); pageProgress(); }
  };
}

// ------------------------------------------------------------------ profil
async function pageProfile() {
  const [p, hst] = await Promise.all([call("/api/profil"), call("/api/historique")]);
  const me = S.me;
  if (!p || !hst || !me) return;
  app.innerHTML = title("📇", "Profil", `<button class="btn small" id="logout">Se déconnecter</button>`) + `
    <div class="grid g4">
      <div class="card stat"><div class="label">Parties</div><div class="value">${fmt(p.played)}</div></div>
      <div class="card stat"><div class="label">Total misé</div><div class="value">${coins(p.wagered)}</div></div>
      <div class="card stat"><div class="label">Bilan</div><div class="value ${p.net >= 0 ? "pos" : "neg"}">${signed(p.net)}</div></div>
      <div class="card stat"><div class="label">Jeu préféré</div><div class="value" style="font-size:20px">${esc(p.favorite || "—")}</div></div>
      <div class="card stat"><div class="label">Plus gros gain</div><div class="value pos">${coins(p.best)}</div></div>
      <div class="card stat"><div class="label">Plus grosse perte</div><div class="value neg">${coins(p.worst)}</div></div>
      <div class="card stat"><div class="label">24 h</div><div class="value ${hst.day.net >= 0 ? "pos" : "neg"}">${signed(hst.day.net)}</div><div class="muted">${hst.day.games} parties</div></div>
      <div class="card stat"><div class="label">7 jours</div><div class="value ${hst.week.net >= 0 ? "pos" : "neg"}">${signed(hst.week.net)}</div><div class="muted">${hst.week.games} parties</div></div>
    </div>
    <div class="card" style="margin-top:16px"><h2>📈 Ton solde sur les dernières parties</h2><canvas id="chart" width="1100" height="300" style="width:100%;height:auto"></canvas></div>
    <div class="grid g2" style="margin-top:16px">
      <div class="card"><h2>📜 Dernières parties</h2><table class="table"><tbody>${hst.games.slice(0, 15).map((x) => {
        const n = x.payout - x.bet;
        return `<tr><td>${esc(x.label)}</td><td class="muted num">${coins(x.bet)}</td><td class="num ${n > 0 ? "pos" : n < 0 ? "neg" : "muted"}" style="text-align:right">${signed(n)}</td></tr>`;
      }).join("")}</tbody></table></div>
      <div class="card"><h2>🎮 Par jeu</h2><table class="table"><tbody>${p.per_game.map((x) => `<tr><td>${esc(x.label)}</td>
        <td class="muted">${x.played} parties</td><td class="num ${x.net >= 0 ? "pos" : "neg"}" style="text-align:right">${signed(x.net)}</td></tr>`).join("")}</tbody></table></div>
    </div>`;
  $("#logout").onclick = () => logout(false);
  const vals = hst.games.map((x) => x.balance).reverse();
  const cv = $("#chart"), ctx = cv.getContext("2d");
  if (vals.length > 1) {
    const W = cv.width, H = cv.height, lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1;
    const X = (i) => 20 + (i / (vals.length - 1)) * (W - 40), Y = (v) => H - 20 - ((v - lo) / span) * (H - 40);
    const g = ctx.createLinearGradient(0, 0, 0, H); g.addColorStop(0, "rgba(255,200,70,.35)"); g.addColorStop(1, "rgba(255,200,70,0)");
    ctx.beginPath(); vals.forEach((v, i) => (i ? ctx.lineTo(X(i), Y(v)) : ctx.moveTo(X(i), Y(v))));
    ctx.lineTo(X(vals.length - 1), H); ctx.lineTo(X(0), H); ctx.closePath(); ctx.fillStyle = g; ctx.fill();
    ctx.beginPath(); vals.forEach((v, i) => (i ? ctx.lineTo(X(i), Y(v)) : ctx.moveTo(X(i), Y(v))));
    ctx.strokeStyle = "#ffc846"; ctx.lineWidth = 4; ctx.stroke();
  }
}

boot();
