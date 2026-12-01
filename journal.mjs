import { CARDS, Table, botMove } from "./poker.mjs";
import { zhHistory, zhHandRank, streetLabel } from "./skins.mjs";

const prefix = "river-room.v14.";
const storage = {
  read(key, fallback = null) {
    try { return JSON.parse(localStorage.getItem(prefix + key)) ?? fallback; } catch { return fallback; }
  },
  write(key, value) {
    try { localStorage.setItem(prefix + key, JSON.stringify(value)); } catch { /* Play is available without storage. */ }
  },
};
const cards = codes => codes.map(code => code[0].replace("T", "10") + ({s:"♠", h:"♥", d:"♦", c:"♣"})[code[1]]).join("  ");
const chips = number => Number(number).toLocaleString("zh-CN");
const clone = value => JSON.parse(JSON.stringify(value));

export function restoreTraining() {
  const state = storage.read("training");
  if (!state?.table?.settings || !state.table.pace) return null;
  try {
    const t = state.table;
    const fresh = new Table(t.settings);
    if (![t.pace.turnSeconds, t.pace.delaySeconds].every(n => Number.isFinite(n) && n > 0) ||
        !Number.isSafeInteger(t.hand) || t.hand < 1 || !Array.isArray(t.seats) ||
        t.seats.length !== fresh.seats.length || !Number.isInteger(t.actor) || t.actor < -1 || t.actor >= t.seats.length ||
        !Array.isArray(t.history) || !Array.isArray(t.board) || !Array.isArray(t.deck) ||
        !t.seats.every(s => Array.isArray(s.cards) && s.cards.length <= 2 &&
          [s.stack, s.committed, s.round].every(n => Number.isSafeInteger(n) && n >= 0))) return null;
    const known = [...t.board, ...t.deck, ...t.seats.flatMap(s => s.cards)];
    if (new Set(known).size !== known.length || !known.every(c => CARDS.includes(c))) return null;
    return {table: Object.assign(fresh, t), remaining: state.remaining};
  } catch { return null; }
}

export function saveTraining(table, clock) {
  if (!(table instanceof Table) || !table.hand) return;
  table.journalId ||= crypto.randomUUID();
  storage.write("training", {table, remaining: clock ? Math.max(0, clock.remaining) : null});
  const id = table.journalId + ":" + table.hand;
  if (table.actor === 0 && storage.read("decision")?.id !== id) storage.write("decision", {id, table});
}

export function completedHand(table, hero, series, nameOf) {
  if (!table.result || !table.seats[hero]) return null;
  const result = table.result;
  const names = table.seats.map((seat, i) => nameOf(seat, i));
  const pairs = table.seats.map((s, i) => [s.name, names[i]]);
  const streets = [{ title: "翻牌前", board: [], lines: [] }];
  const boardCounts = { Flop: 3, Turn: 4, River: 5 };
  for (const line of table.history) {
    const divider = /^— (Flop|Turn|River) —$/.exec(line);
    if (divider) {
      streets.push({ title: streetLabel(divider[1]), board: table.board.slice(0, boardCounts[divider[1]]), lines: [] });
    } else if (!/^.+ wins \d+( · .+)?$|^(Eliminated|Tournament champion) · /.test(line)) {
      streets[streets.length - 1].lines.push(zhHistory(line, pairs));
    }
  }
  return {
    key: series + ":" + table.hand, hand: table.hand, date: Date.now(),
    heroCards: table.seats[hero].cards.filter(c => CARDS.includes(c)), board: [...table.board],
    net: (result.payouts[hero] || 0) + (result.refunds?.[hero] || 0) - table.seats[hero].committed,
    pot: table.pot, history: table.history.map(line => zhHistory(line, pairs)), streets,
    pots: (result.pots || []).map((p, i) => (i ? "边池 " + i : "主池") + " · " + p.shares.map(s => names[s.seat] + " " + chips(s.amount)).join("、")),
    refunds: (result.refunds || []).flatMap((n, i) => n ? ["退还未跟注筹码 · " + names[i] + " " + chips(n)] : []),
    revealed: table.seats.flatMap((s, i) => result.showdown && !s.folded && s.cards.length === 2 &&
      s.cards.every(c => CARDS.includes(c)) ? [names[i] + " · " + cards(s.cards) +
      (result.ranks?.[i]?.name ? " · " + zhHandRank(result.ranks[i].name) : "")] : []),
  };
}

const lessons = [
  ["底池 300，对手下注 100。假设跟注后直接摊牌，你至少需要多少胜率？", ["20%", "25%", "33%"], 0, "跟注花 100，跟注后底池是 500。100 ÷ 500 = 20%。"],
  ["三人分别全下 100、300、500。最后一位玩家的 500 中，有多少无人跟注？", ["0", "100", "200"], 2, "只有两人投入超过 100，而第二多只投了 300。多出的 200 退回。"],
  ["两人单挑时，翻牌前谁先行动？", ["庄位兼小盲", "大盲", "筹码较少的一方"], 0, "单挑时庄位付小盲，翻牌前先动。翻牌后由大盲先动。"],
  ["公共牌是 A♠ K♠ Q♠ J♠ 10♠，双方均未弃牌。这手底池归谁？", ["有黑桃底牌的一方", "双方平分", "庄位"], 1, "牌桌公共牌已组成最大的五张牌，双方都使用这五张。"],
  ["转牌后你已经看到六张牌，其中四张是红桃。河牌再来红桃的概率最接近多少？", ["9%", "20%", "35%"], 1, "还剩 46 张未知牌，其中 9 张是红桃。9 ÷ 46 约为 19.6%。"],
  ["本轮你已投入 40，面对总下注 100。若选择加到 260，还要投入多少？", ["160", "220", "260"], 1, "加到指本轮累计金额。260 减去本轮已投入的 40，还需 220。"],
];

export function initializeJournal() {
  const get = id => document.getElementById(id);
  const dialog = get("review-dialog"), pane = get("review-pane");
  let currentKey = "", practice, answerIndex = 0;
  let audioContext, lastBeat, sound = storage.read("sound", false);
  function node(tag, value, className, host = pane) {
    const el = document.createElement(tag);
    if (value != null) el.textContent = value;
    if (className) el.className = className;
    host.append(el);
    return el;
  }
  function action(label, handler, host = pane, className = "outline review-row") {
    const button = node("button", label, className, host);
    button.type = "button"; button.addEventListener("click", handler);
    return button;
  }
  const records = () => storage.read("hands", []);
  function list() {
    const entries = records();
    if (!entries.length) node("p", "打完一手后，可以在这里回看公共牌、下注过程和底池分配。", "review-meta");
    for (const hand of entries) {
      const time = new Date(hand.date).toLocaleDateString("zh-CN", {month:"numeric", day:"numeric"});
      action(time + " · 第 " + hand.hand + " 手　" + cards(hand.heroCards) + "　" +
        (hand.net >= 0 ? "+" : "") + chips(hand.net), () => details(hand));
    }
  }
  function details(hand) {
    pane.replaceChildren();
    action("返回最近牌局", () => show("hands"));
    node("h3", "第 " + hand.hand + " 手 · 底池 " + chips(hand.pot));
    if (hand.streets?.length) action("逐街回放", () => replay(hand, 0));
    node("p", "我的手牌　" + (cards(hand.heroCards) || "未入局"), "review-cards");
    node("p", "公共牌　" + (cards(hand.board) || "未翻牌"), "review-cards");
    for (const line of [...hand.pots, ...hand.refunds, ...hand.revealed]) node("p", line);
    const log = node("ol", null, "review-log");
    for (const line of hand.history) node("li", line, "", log);
    const share = action("复制公开战报", async () => {
      // Shared summaries exclude seat names, hole cards, tokens, room codes and invitations.
      const report = "River Room · 第 " + hand.hand + " 手\n公共牌　" + (cards(hand.board) || "未翻牌") + "\n总底池　" + chips(hand.pot);
      try { await navigator.clipboard.writeText(report); share.textContent = "已复制公开战报"; }
      catch { node("p", report, "review-meta"); share.disabled = true; }
    });
  }
  function replay(hand, index) {
    pane.replaceChildren();
    const frame = hand.streets[index];
    node("h3", "第 " + hand.hand + " 手 · " + (frame?.title || "结算"));
    node("p", "我的手牌　" + (cards(hand.heroCards) || "未入局"), "review-cards");
    node("p", "公共牌　" + (cards(frame ? frame.board : hand.board) || "未翻牌"), "review-cards");
    const lines = frame ? frame.lines : [...hand.revealed, ...hand.pots, ...hand.refunds];
    if (lines.length) {
      const log = node("ol", null, "review-log");
      for (const line of lines) node("li", line, "", log);
    } else if (frame) node("p", "本轮没有额外下注。", "review-meta");
    const buttons = node("div", null, "review-actions");
    if (index > 0) action("上一步", () => replay(hand, index - 1), buttons);
    if (frame) action(index + 1 < hand.streets.length ? "下一条街" : "查看结算", () => replay(hand, index + 1), buttons);
    else action("回到本手详情", () => details(hand), buttons);
  }
  function practiceView() {
    const saved = storage.read("lastDecision");
    if (!saved?.table) { node("p", "在训练桌完成一手自己行动过的牌，就能用同一副牌尝试另一种打法。", "review-meta"); return; }
    if (!practice) practice = Object.assign(new Table(saved.table.settings), clone(saved.table));
    const t = practice, rule = t.legal();
    node("h3", "训练重打 · 第 " + t.hand + " 手");
    node("p", "本次练习单独计分，关闭后返回原桌。", "review-meta");
    node("p", "手牌　" + cards(t.seats[0].cards), "review-cards");
    node("p", streetLabel(t.street) + "　" + (cards(t.board) || "尚无公共牌") + "　底池 " + chips(t.pot));
    if (rule && t.actor === 0) {
      node("p", rule.toCall ? "跟注需 " + chips(rule.call) + "。按当前底池计算，跟注所需的最低胜率约为 " +
        Math.ceil(100 * rule.call / (t.pot + rule.call)) + "%（后续下注与边池会影响结果）。" : "目前可以免费过牌，也可以主动下注。", "review-meta");
      const buttons = node("div", null, "review-actions");
      function tryMove(type, amount) {
        t.act(type, amount);
        while (t.actor > 0) { const move = botMove(t); t.act(move.type, move.total); }
        show("practice");
      }
      action("弃牌", () => tryMove("fold"), buttons);
      action(rule.toCall ? "跟注 " + chips(rule.call) : "过牌", () => tryMove(rule.toCall ? "call" : "check"), buttons);
      if (rule.canRaise) action("加到 " + chips(rule.min), () => tryMove("raise", rule.min), buttons);
    } else if (t.result) {
      const net = (t.result.payouts[0] || 0) + (t.result.refunds?.[0] || 0) - t.seats[0].committed;
      node("p", "练习结果　" + (net >= 0 ? "+" : "") + chips(net));
      action("再试一次", () => { practice = null; show("practice"); });
    }
  }
  function challenge() {
    const week = Math.floor((Date.now() - Date.UTC(2024, 0, 1)) / 604800000);
    const index = (week * 3 + answerIndex) % lessons.length;
    const [question, choices, correct, why] = lessons[index];
    const key = "quiz." + week, mark = storage.read(key, {});
    node("h3", "本周牌桌挑战 · " + (answerIndex + 1) + " / 3");
    node("p", question);
    const answered = Object.hasOwn(mark, index);
    if (answered) node("p", (mark[index] === correct ? "答对了。 " : "正确答案是「" + choices[correct] + "」。 ") + why);
    else for (const [i, label] of choices.entries()) action(label, () => { mark[index] = i; storage.write(key, mark); show("challenge"); });
    if (answered) action(answerIndex === 2 ? "回到第一题" : "下一题", () => { answerIndex = (answerIndex + 1) % 3; show("challenge"); });
  }
  function show(tab) {
    pane.replaceChildren();
    for (const b of dialog.querySelectorAll("[data-review]")) b.setAttribute("aria-pressed", String(b.dataset.review === tab));
    if (tab === "hands") list();
    else if (tab === "practice") practiceView();
    else challenge();
  }
  for (const b of dialog.querySelectorAll("[data-review]")) b.addEventListener("click", () => show(b.dataset.review));
  get("review-btn").addEventListener("click", () => { practice = null; show("hands"); dialog.showModal(); });
  get("review-close").addEventListener("click", () => dialog.close());
  const toggle = get("effect-sound");
  toggle.checked = sound;
  function unlock() {
    if (!sound) return;
    try {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (Audio && !audioContext) audioContext = new Audio();
      if (audioContext?.state === "suspended") audioContext.resume().catch(() => {});
    } catch { /* Optional device audio. */ }
  }
  document.addEventListener("pointerdown", unlock, {passive:true});
  toggle.addEventListener("change", () => { sound = toggle.checked; storage.write("sound", sound); unlock(); });
  function beat(key, payout) {
    const prior = lastBeat; lastBeat = key;
    if (prior === undefined || key === prior || !sound || document.hidden || audioContext?.state !== "running") return;
    const osc = audioContext.createOscillator(), gain = audioContext.createGain();
    const now = audioContext.currentTime;
    osc.type = "sine"; osc.frequency.setValueAtTime(payout ? 660 : 280, now);
    osc.frequency.exponentialRampToValueAtTime(payout ? 870 : 175, now + .07);
    gain.gain.setValueAtTime(.035, now); gain.gain.exponentialRampToValueAtTime(.001, now + .1);
    osc.connect(gain); gain.connect(audioContext.destination); osc.start(now); osc.stop(now + .11);
  }
  return { observe(table, hero, connection, nameOf, presenting) {
    if (!table.hand || presenting) return;
    const series = connection ? connection.code + "." + (table.tournament || 1) : table.journalId;
    if (!series) return;
    const key = series + ":" + table.hand;
    beat(key + ":" + table.street, Boolean(table.result));
    if (!table.result || currentKey === key) return;
    currentKey = key;
    const item = completedHand(table, hero, series, nameOf);
    if (!item) return;
    const prior = records();
    if (!prior.some(entry => entry.key === key)) storage.write("hands", [item, ...prior].slice(0, 30));
    if (!connection) {
      const decision = storage.read("decision");
      if (decision?.id === key) storage.write("lastDecision", decision);
    }
  }};
}
