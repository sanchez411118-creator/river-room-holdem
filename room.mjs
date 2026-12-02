import { Table, bestHand, botMove, loadDeck } from "./poker.mjs";
import { admissionKey, clearAdmission, closeDirectRoom, isLegacyRoom, lastRoom, leaveSeat,
  publicInviteURL, rememberSeat, roomRequest, savedSeat, validRoomCode } from "./online.mjs";
import { createTableMotion } from "./motion.mjs";
import { initializeSkins, zhHandRank, zhHistory, streetLabel } from "./skins.mjs";
import { PACES, tableSetup } from "./setup.mjs";
import { initializeJournal, restoreTraining, saveTraining } from "./journal.mjs";
import { SKINS } from "./roster.mjs";
import { tournamentLooks } from "./seat-looks.mjs";

initializeSkins();
const journal = initializeJournal();

const byId = id => document.getElementById(id);
const numbers = new Intl.NumberFormat("en-US");
const number = amount => numbers.format(amount);
const suits = { s: ["♠", "spades"], h: ["♥", "hearts"], d: ["♦", "diamonds"], c: ["♣", "clubs"] };
const ranks = { T: "10" };
const suitNames = { s: "黑桃", h: "红心", d: "方块", c: "梅花" };
const board = byId("board");
const seats = byId("seats");
const history = byId("history");
const status = byId("status");
const amount = byId("amount");
const raise = byId("raise");
const next = byId("next");
const reset = byId("reset-dialog");
const roomDialog = byId("room-dialog");
const roomError = byId("room-error");
let training = tableSetup();
function trainingTable() {
  const game = new Table(training);
  game.pace = training;
  game.journalId = crypto.randomUUID();
  game.botDifficulty = byId("solo-difficulty").value;
  return game;
}
let table = trainingTable();
let timer;
let trainingClock;
let loading = false;
let connection;
let polling;
let moving = false;
let joining = false;
const motion = createTableMotion(document.querySelector(".table"), resetAmount => render(resetAmount));

const heroIndex = () => connection ? table.you : 0;
const skinById = new Map(SKINS.map(skin => [skin.id, skin]));
let castId, cast;
function seatLabel(seat, index) {
  if (index === heroIndex()) return "你";
  if (seat.human) return seat.name;
  if (seat.name === "Open seat") return "空位";
  return skinById.get(seatSkin(seat, index)).shortName;
}
function seatSkin(seat, index) {
  if (index === heroIndex()) return document.documentElement.dataset.skin;
  if (skinById.has(seat.skin)) return seat.skin;
  const id = connection ? connection.code + "/" + (table.tournament || 1) : table.journalId || "training";
  if (id !== castId) { cast = tournamentLooks(id); castId = id; }
  return cast[index];
}
const seatAction = last => ({ Fold: "弃牌", Call: "跟注", Check: "过牌", Bet: "下注", Raise: "加注",
  "All in": "全下", "Small blind": "小盲", "Big blind": "大盲" }[last] || last || "");
document.addEventListener("characterchange", () => {
  const portrait = seats.querySelector(".hero .seat-portrait");
  if (portrait) portrait.dataset.skin = document.documentElement.dataset.skin;
});

function element(tag, className, label) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (label !== undefined) node.textContent = label;
  return node;
}

function card(code) {
  const node = element("div", "card");
  if (code === "back") {
    node.classList.add("back");
    node.setAttribute("aria-hidden", "true");
  } else if (!code) {
    node.classList.add("empty");
    node.setAttribute("aria-hidden", "true");
  } else {
    const [rank, suit] = code;
    node.setAttribute("role", "img");
    node.setAttribute("aria-label", `${suitNames[suit]} ${ranks[rank] || rank}`);
    node.classList.toggle("red", suit === "h" || suit === "d");
    node.append(element("span", "rank", rank === "T" ? "10" : rank), element("span", "suit", suits[suit][0]));
    for (const part of node.children) part.setAttribute("aria-hidden", "true");
  }
  return node;
}

function renderSeat(seat, index) {
  const node = element("div", "seat");
  node.dataset.seat = index;
  const cards = element("div", "private-cards");
  const won = table.result?.payouts[index];
  const hero = index === heroIndex();
  const active = index === table.actor && !loading;
  node.classList.toggle("hero", hero);
  node.classList.toggle("folded", seat.folded);
  node.classList.toggle("active", active);
  node.classList.toggle("winner", Boolean(won));
  for (const code of seat.cards) cards.append(card(hero || table.result?.showdown && !seat.folded ? code : "back"));
  const plate = element("div", "nameplate");
  const name = element("span", "seat-name", seatLabel(seat, index));
  name.title = seat.human || hero || seat.name === "Open seat" ? name.textContent : skinById.get(seatSkin(seat, index)).name;
  const portrait = element("span", "seat-portrait");
  portrait.dataset.skin = seatSkin(seat, index);
  portrait.setAttribute("aria-hidden", "true");
  plate.append(portrait, name, element("span", "seat-stack", number(seat.stack)));
  const positions = [];
  if (table.dealer === index) positions.push("D");
  if (table.small === index) positions.push("SB");
  if (table.big === index) positions.push("BB");
  if (positions.length) plate.append(element("span", "seat-badge", positions.join("/")));
  node.append(cards, plate);
  const note = won ? `+${number(won)}` : seat.folded && seat.cards.length === 0 ? "出局" : seatAction(seat.last);
  if (note && (won || !table.ended)) {
    const paid = !table.ended && seat.round && !seat.folded;
    node.append(element("span", "seat-note", paid ? `${note} ${number(seat.round)}` : note));
  }
  return node;
}

// The hero stays on the near rail. Smaller tables use a symmetric subset of the ten places.
const railSpots = [[50, 85], [23, 84], [10.5, 64], [10.5, 37], [24, 15],
  [50, 11], [76, 15], [89.5, 37], [89.5, 64], [77, 84]];
const layouts = { 2: [0, 5], 3: [0, 4, 6], 4: [0, 3, 5, 7], 5: [0, 2, 4, 6, 8],
  7: [0, 2, 3, 4, 6, 7, 8], 8: [0, 1, 3, 4, 5, 6, 7, 9],
  9: [0, 1, 2, 3, 4, 6, 7, 8, 9], 10: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] };

function renderSeats(viewer) {
  const count = table.seats.length;
  seats.parentElement.toggleAttribute("data-crowded", count > 6);
  const layout = layouts[count];
  seats.replaceChildren(...table.seats.map((_, offset) => {
    const index = (offset + viewer) % count;
    const node = renderSeat(table.seats[index], index);
    if (layout) {
      const [x, y] = railSpots[layout[offset]];
      node.style.setProperty("--x", `${x}%`);
      node.style.setProperty("--y", `${y}%`);
    }
    return node;
  }));
}

function resultText() {
  if ((!connection && table.matchOver) || table.finished) {
    const champion = table.champion >= 0 ? table.champion : table.seats.findIndex(seat => seat.stack > 0);
    return champion === heroIndex() ? "你获得了冠军！" : `${table.seats[champion] ? seatLabel(table.seats[champion], champion) : "胜者"} 获得冠军`;
  }
  const winners = table.seats.flatMap((_, index) =>
    table.result.payouts[index] > 0 ? [index] : []);
  if (winners.length !== 1) {
    return table.result.pots?.length === 1 && table.result.pots[0].shares.length > 1 ? "平分底池" : "各底池分别结算";
  }
  const i = winners[0];
  return `${seatLabel(table.seats[i], i)}赢得 ${number(table.result.payouts[i])}`;
}

function renderSettlement(show) {
  const box = byId("settlement");
  box.hidden = !show || !table.result;
  if (box.hidden) return;
  const items = [];
  for (const [i, pot] of (table.result.pots || []).entries()) {
    const players = pot.shares.map(share => `${seatLabel(table.seats[share.seat], share.seat)} +${number(share.amount)}`);
    items.push(`${i ? "边池 " + i : "主池"} · ${players.join(" / ")}`);
  }
  table.result.refunds?.forEach((chips, index) => {
    if (chips) items.push(`退回 · ${seatLabel(table.seats[index], index)} +${number(chips)}`);
  });
  box.replaceChildren(...items.map(item => element("div", "settlement-item", item)));
  box.hidden = !items.length;
  if (!table.result.showdown) return;
  const winners = table.seats.flatMap((seat, index) =>
    table.result.payouts[index] > 0 && !seat.folded && seat.cards.length === 2 && !seat.cards.includes("back") ? [index] : []);
  const hands = winners.map(index => ({ index, rank: bestHand([...table.board, ...table.seats[index].cards]) })).filter(hand => hand.rank);
  if (!hands.length) return;
  if (hands.length === 1) {
    const { index, rank } = hands[0];
    for (const [i, code] of table.board.entries()) if (rank.cards.includes(code)) board.children[i]?.classList.add("winning-card");
    const hole = seats.querySelector(`[data-seat="${index}"] .private-cards`);
    for (const [i, code] of table.seats[index].cards.entries()) if (rank.cards.includes(code)) hole?.children[i]?.classList.add("winning-card");
  }
  const showHands = element("button", "showdown-link", "查看获胜五张牌");
  showHands.type = "button";
  showHands.addEventListener("click", () => {
    const list = byId("winning-hands");
    list.replaceChildren();
    for (const { index, rank } of hands) {
      const row = element("div", "winning-row");
      row.append(element("strong", "", `${seatLabel(table.seats[index], index)} · ${zhHandRank(rank.name)}`));
      const cards = element("div", "winning-cards");
      for (const code of rank.cards) cards.append(card(code));
      row.append(cards);
      list.append(row);
    }
    byId("winning-dialog").showModal();
  });
  box.prepend(showHands);
}

function setupFields(prefix) {
  const target = byId(prefix + "-settings");
  target.append(byId("tournament-fields").content.cloneNode(true));
  for (const field of target.querySelectorAll("[data-field]")) field.id = prefix + "-" + field.dataset.field;
  const preset = byId(prefix + "-preset");
  const seats = byId(prefix + "-seats");
  for (const [value, pace] of Object.entries(PACES)) preset.add(new Option(({ normal: "标准", relaxed: "休闲（松桌）", fast: "快速", ranking: "排位节奏", wecup: "杯赛节奏" })[value] || pace.label, value));
  for (let count = 2; count <= 10; count++) seats.add(new Option(String(count), String(count)));
  seats.value = "10";
  const read = () => tableSetup(preset.value, Number(seats.value));
  const refresh = () => {
    const p = read();
    byId(prefix + "-summary").textContent = `每人 ${number(p.startingStack)} 筹码 · 盲注 ${p.smallBlind}/${p.smallBlind * 2} · 每 ${p.handsPerLevel} 手升盲 · 行动 ${p.turnSeconds} 秒`;
  };
  preset.addEventListener("change", refresh);
  refresh();
  return read;
}
const readTraining = setupFields("solo");
const readRoom = setupFields("room");

function legal() { return connection ? table.legal : table.legal(); }

function visibleHistory(phase, awaitingAward) {
  if (!phase && !awaitingAward) return table.history.toReversed();
  let end = table.history.length;
  if (awaitingAward) {
    const firstWinner = table.result.payouts.findIndex(Boolean);
    if (firstWinner >= 0) {
      const start = table.seats[firstWinner].name + " wins " + table.result.payouts[firstWinner];
      const entry = table.history.findLastIndex(line => line === start || line.startsWith(start + " · "));
      if (entry >= 0) end = entry;
    }
  }
  const following = { Preflop: "Flop", Flop: "Turn", Turn: "River" }[phase?.street];
  if (following) {
    const divider = table.history.indexOf(`— ${following} —`);
    if (divider >= 0) end = Math.min(end, divider);
  }
  return table.history.slice(0, end).reverse();
}

const exactBet = byId("bet-total");
let queuedAction = null;

function updateRaise(fromEditor = false) {
  const rule = legal();
  if (table.actor !== heroIndex() || !rule?.canRaise) return;
  if (!fromEditor) exactBet.value = amount.value;
  const total = exactBet.valueAsNumber;
  const valid = Number.isSafeInteger(total) && total >= rule.min && total <= rule.max;
  const submit = byId("bet-confirm");
  submit.disabled = !valid;
  submit.textContent = !valid ? "请输入有效金额" : total === rule.max ? "查看全下确认" : `确认${table.price ? "加注到" : "下注"} ${number(total)}`;
  const committed = table.seats[heroIndex()].round;
  byId("bet-summary").textContent = valid ? `本轮已投入 ${number(committed)}，本次再投入 ${number(total - committed)}。` : `请输入 ${number(rule.min)} 至 ${number(rule.max)} 之间的整数。`;
  if (!valid) return;
  amount.value = total;
  amount.setAttribute("aria-valuetext", `${number(total)} chips`);
}

function renderPreActions(yours, presenting) {
  const group = byId("pre-actions");
  const hero = table.seats[heroIndex()];
  const identity = connection || table;
  if (queuedAction && (queuedAction.identity !== identity || queuedAction.hand !== table.hand ||
      queuedAction.street !== table.street || table.actor < 0 || hero.folded || !hero.stack)) queuedAction = null;
  group.hidden = yours || moving || loading || table.actor < 0 || table.actor === heroIndex() ||
    hero.folded || !hero.cards.length || !hero.stack;
  for (const button of group.querySelectorAll("[data-pre]")) {
    button.setAttribute("aria-pressed", String(button.dataset.pre === queuedAction?.choice));
  }
  if (!yours || presenting || !queuedAction) return;
  const selected = queuedAction;
  queuedAction = null;
  if (document.querySelector("dialog[open]") || (legal().toCall && selected.choice === "check")) return;
  queueMicrotask(() => {
    if ((connection || table) !== selected.identity || table.hand !== selected.hand || table.street !== selected.street ||
        table.actor !== heroIndex() || moving || loading || motion.remaining > 0 || document.querySelector("dialog[open]")) return;
    if (!legal().toCall) play("check");
    else if (selected.choice === "check-fold") play("fold");
  });
}

function render(resetAmount = true) {
  const { actor } = table;
  const index = heroIndex();
  const hero = table.seats[index];
  const lobby = connection && !table.started;
  board.replaceChildren(...Array.from({ length: 5 }, (_, index) => card(table.board[index])));
  renderSeats(index);
  motion.sync(table);
  const presenting = motion.remaining > 0;
  const phase = motion.phase;
  const yours = actor === index && !loading && !moving && !presenting;
  const rule = yours ? legal() : null;
  byId("street").textContent = lobby ? "等待入座" : streetLabel(phase?.street || table.street);
  const awaitingAward = Boolean(table.result && presenting && !phase?.award);
  if (awaitingAward) {
    for (const seat of seats.children) {
      seat.querySelector(".seat-stack").textContent = number(motion.unpaidStack(table, Number(seat.dataset.seat)));
    }
    for (const winner of seats.querySelectorAll(".winner")) {
      winner.classList.remove("winner");
      winner.querySelector(".seat-note")?.remove();
    }
  }
  byId("pot").textContent = number(table.pot);
  document.querySelector(".main").classList.toggle("has-room", Boolean(connection));
  byId("table-mode").textContent = (connection ? "好友房" : "人机训练") + " · 第 " + Math.max(1, table.hand) + " 手";
  const level = table.blindLevel || 1;
  const bb = table.blind || 20;
  byId("table-blinds").textContent = `${number(bb / 2)} / ${number(bb)}`;
  byId("table-level").textContent = `第 ${level} 级盲注`;
  const remaining = table.playersRemaining ?? table.seats.filter(s => s.stack || !table.ended && s.cards.length).length;
  byId("players-left").textContent = lobby ? "好友牌桌" : `场上 ${remaining} / ${table.seats.length} 人`;
  const interval = table.settings?.handsPerLevel;
  const levelAt = level * interval + 1;
  byId("next-level").textContent = interval && !table.matchOver && !table.finished ? `第 ${levelAt} 手升盲` : "";
  const balance = awaitingAward ? motion.unpaidStack(table, index) : hero.stack;
  byId("stack").textContent = number(balance);
  const net = balance + (table.ended && !awaitingAward ? 0 : hero.committed) - (table.settings?.startingStack ?? 1000);
  const netNode = byId("net");
  netNode.textContent = net > 0 ? `+${number(net)}` : number(net);
  netNode.className = net > 0 ? "gain" : net < 0 ? "loss" : "";
  const current = String(Math.max(1, table.hand)).padStart(2, "0");
  byId("hand-number").textContent = `第 ${current} 手`;
  byId("history-number").textContent = current;
  byId("deck-source").textContent = connection ? "好友房"
    : loading ? "洗牌中" : table.source === "api" ? "在线洗牌" : "本机洗牌";
  const seatPairs = table.seats.map((seat, i) => [seat.name, seatLabel(seat, i)]);
  history.replaceChildren(...visibleHistory(phase, awaitingAward).map(line => element("li", line.startsWith("—") ? "phase" : "", zhHistory(line, seatPairs))));

  const message = lobby ? (table.isHost ? table.canStart ? (table.rematchWaiting ? "已确认的玩家可先开局" : "可以开局，也可以继续邀请") : table.rematchWaiting ? `等待 ${table.rematchWaiting} 人确认` : "再邀一位朋友即可开局" : table.canReady ? "确认入座，准备再开一局" : "等待房主开局")
    : moving ? "正在提交…" : loading ? "正在洗牌…" : phase ? phase.message : yours ? "轮到你"
    : actor >= 0 ? `${seatLabel(table.seats[actor], actor)} 思考中…` : table.result ? resultText() : "准备发牌";
  if (status.textContent !== message) status.textContent = message;
  byId("turn").classList.toggle("yours", yours);
  const rank = hero.cards.length && !hero.folded ? bestHand([...hero.cards, ...table.board]) : null;
  byId("hand-rank").textContent = presenting ? "" : zhHandRank(rank?.name);
  byId("action-context").textContent = yours ? (rule.toCall ? `需跟注 ${number(rule.call)} · 跟注后底池 ${number(table.pot + rule.call)}` : `无需跟注 · 剩余 ${number(hero.stack)}`) : "";
  renderSettlement(!presenting && table.ended);
  const matchBox = byId("match-summary");
  matchBox.hidden = presenting || !(table.matchOver || table.finished);
  if (!matchBox.hidden) {
    const champion = table.seats.findIndex(s => s.stack > 0);
    const winningStack = champion < 0 ? 0 : table.seats[champion].stack;
    matchBox.textContent = `共 ${table.hand} 手 · 冠军筹码 ${number(winningStack)} · 你的筹码 ${number(hero.stack)}`;
  }
  byId("moves").hidden = !yours;
  if (pendingBet && (!yours || !sameDecision())) closeEditors();
  raise.disabled = !rule?.canRaise;
  byId("all-in").disabled = !rule || (!rule.canRaise && rule.call !== hero.stack);
  raise.textContent = table.price ? "加注…" : "下注…";
  if (yours) {
    byId("call").textContent = rule.toCall ? `${rule.call === hero.stack ? "全下跟注" : "跟注"} ${number(rule.call)}` : "过牌";
    if (rule.canRaise) {
      amount.min = exactBet.min = rule.min;
      amount.max = exactBet.max = rule.max;
      if (!pendingBet && resetAmount) amount.value = rule.min;
      if (!pendingBet) updateRaise();
    }
  }
  renderPreActions(yours, presenting);
  next.hidden = loading || moving || presenting || (connection ? !table.canRematch && !table.canReady && !table.canStart && !table.canTakeHost && (!table.ended || table.finished || table.pace && !table.isHost) : !table.ended);
  next.textContent = table.canRematch ? "原班人马再来一局" : table.canReady ? "确认参赛" : table.canTakeHost ? "接管好友房" : lobby ? "开始比赛" : table.matchOver ? "再来一局" : "立即发下一手";
  syncClockLabel();
  byId("room-bar").hidden = !connection;
  journal.observe(table, index, connection, seatLabel, presenting);
  if (connection) {
    byId("room-code").textContent = connection.code;
    const players = table.seats.filter(seat => seat.human).length;
    byId("room-players").textContent = `真人 ${players} / ${table.seats.length}`;
    updateClock();
  }
}

function continueGame(resumeRemaining = null) {
  clearTimeout(timer);
  trainingClock = null;
  render();
  if (table.actor > 0) {
    function takeTurn() {
      if (document.hidden || document.querySelector("dialog[open]")) {
        timer = setTimeout(takeTurn, 300);
        return;
      }
      const { type, total } = botMove(table);
      table.act(type, total);
      continueGame();
    }
    // Pace the decision from the visible wager so timing never gives away a bot's cards.
    const wager = table.legal().call;
    const pressure = Math.min(1, wager / Math.max(table.blind * 4, table.pot - wager));
    const thinking = table.seats[0].folded ? 170 : 220 + pressure * 400 + Math.random() * 180;
    timer = setTimeout(takeTurn, thinking + motion.remaining);
  } else if (table.actor === 0 || table.ended && !table.matchOver) {
    const turn = table.actor === 0;
    const now = performance.now();
    trainingClock = { turn, remaining: 1000 * (turn ? training.turnSeconds : training.delaySeconds),
      tick: now + motion.remaining };
    if (Number.isFinite(resumeRemaining)) trainingClock.remaining = Math.min(trainingClock.remaining, Math.max(0, resumeRemaining));
    syncClockLabel();
  }
  saveTraining(table, trainingClock);
}

function checkpoint() {
  if (!connection) saveTraining(table, trainingClock);
}
window.addEventListener("pagehide", checkpoint);
document.addEventListener("visibilitychange", () => { if (document.hidden) checkpoint(); });

function resumeTrainingOrDeal() {
  const saved = restoreTraining();
  if (!saved) { void deal(); return; }
  table = saved.table;
  training = table.pace;
  byId("solo-seats").value = String(training.seatCount);
  byId("solo-preset").value = training.preset;
  byId("solo-preset").dispatchEvent(new Event("change"));
  byId("solo-difficulty").value = table.botDifficulty || "standard";
  continueGame(saved.remaining);
}

function syncClockLabel() {
  const until = table.nextDealAt || (table.actor === heroIndex() ? table.deadline : null);
  const ms = connection ? until ? until - Date.now() : null : trainingClock?.remaining;
  const show = ms != null && (connection || !trainingClock.turn || table.actor === 0);
  const text = show ? `${Math.max(0, Math.ceil(ms / 1000))} 秒` : "";
  const label = byId("table-countdown");
  label.textContent = text ? (table.ended ? `下一手 · ${text}` : `剩 ${text}`) : "";
  byId("action-clock").textContent = label.textContent;
  byId("action-clock").classList.toggle("urgent", show && ms <= 5000 && !table.ended);
}

setInterval(() => {
  if (connection) { updateClock(); syncClockLabel(); return; }
  const clock = trainingClock;
  if (!clock) return;
  const now = performance.now();
  if (now <= clock.tick) return;
  const elapsed = now - clock.tick;
  clock.tick = now;
  if (document.hidden || document.querySelector("dialog[open]")) return;
  clock.remaining -= elapsed;
  syncClockLabel();
  if (clock.remaining > 0) return;
  trainingClock = null;
  if (clock.turn) play(legal()?.toCall ? "fold" : "check");
  else void deal();
}, 250);

async function deal() {
  if (loading || table.actor >= 0) return;
  trainingClock = null;
  const current = table;
  loading = true;
  render();
  const deck = await loadDeck();
  if (current !== table) return;
  loading = false;
  table.start(deck);
  continueGame();
}

function newTable() {
  clearTimeout(timer);
  trainingClock = null;
  disconnect();
  motion.reset();
  table = trainingTable();
  loading = false;
  void deal();
}

function play(type, total) {
  if (motion.remaining > 0) return;
  if (connection) { void roomMove("action", { type, total }); return; }
  if (loading || table.actor !== 0) return;
  table.act(type, total);
  continueGame();
}

const betDialog = byId("bet-dialog");
const shoveDialog = byId("shove-dialog");
let pendingBet = null;
function currentDecision() {
  return [connection?.code || "solo", table.hand, table.street, table.actor, table.price, table.seats[heroIndex()].stack, table.seats[heroIndex()].round].join("|");
}
function sameDecision() { return pendingBet?.key === currentDecision(); }
function closeEditors() {
  pendingBet = null;
  if (shoveDialog.open) shoveDialog.close();
  if (betDialog.open) betDialog.close();
}
function askAllIn(type) {
  const rule = legal();
  const hero = table.seats[heroIndex()];
  if (table.actor !== heroIndex() || moving || loading || !rule ||
      (type === "raise" ? !rule.canRaise : !rule.call || rule.call !== hero.stack)) return;
  pendingBet = { key: currentDecision(), type };
  byId("shove-summary").textContent = `将投入剩余全部 ${number(hero.stack)} 筹码，本轮合计 ${number(hero.round + hero.stack)}。`;
  if (!shoveDialog.open) shoveDialog.showModal();
}
byId("fold").addEventListener("click", () => play("fold"));
byId("call").addEventListener("click", () => {
  const rule = legal();
  if (rule?.call && rule.call === table.seats[heroIndex()].stack) askAllIn("call");
  else if (rule) play(rule.toCall ? "call" : "check");
});
raise.addEventListener("click", () => {
  if (!legal()?.canRaise || table.actor !== heroIndex()) return;
  pendingBet = { key: currentDecision() };
  byId("bet-title").textContent = table.price ? "加注到" : "下注金额";
  updateRaise();
  betDialog.showModal();
});
byId("bet-confirm").addEventListener("click", () => {
  const rule = legal();
  const total = exactBet.valueAsNumber;
  if (!sameDecision() || !rule?.canRaise || !Number.isSafeInteger(total) || total < rule.min || total > rule.max) return;
  if (total === rule.max) { askAllIn("raise"); return; }
  closeEditors();
  play("raise", total);
});
byId("all-in").addEventListener("click", () => askAllIn(legal()?.canRaise ? "raise" : "call"));
byId("bet-close").addEventListener("click", closeEditors);
byId("shove-cancel").addEventListener("click", () => shoveDialog.close());
shoveDialog.addEventListener("close", () => { if (!betDialog.open && !shoveDialog.open) pendingBet = null; });
betDialog.addEventListener("close", () => { if (!betDialog.open && !shoveDialog.open) pendingBet = null; });
byId("shove-confirm").addEventListener("click", () => {
  if (!sameDecision()) { closeEditors(); return; }
  const type = pendingBet.type;
  const rule = legal();
  closeEditors();
  if (type === "raise" && rule?.canRaise) play("raise", rule.max);
  else if (type === "call" && rule?.call && rule.call === table.seats[heroIndex()].stack) play("call");
});
amount.addEventListener("input", () => updateRaise());
exactBet.addEventListener("input", () => updateRaise(true));
byId("min").addEventListener("click", () => { amount.value = amount.min; updateRaise(); });
for (const button of byId("sizing").querySelectorAll("[data-pot]")) {
  button.addEventListener("click", () => {
    const rule = legal();
    if (!rule?.canRaise || table.actor !== heroIndex()) return;
    const chips = Math.round(table.pot * Number(button.dataset.pot));
    amount.value = Math.max(rule.min, Math.min(rule.max, table.seats[heroIndex()].round + chips));
    updateRaise();
  });
}
for (const button of byId("pre-actions").querySelectorAll("[data-pre]")) {
  button.addEventListener("click", () => {
    if (byId("pre-actions").hidden) return;
    queuedAction = queuedAction?.choice === button.dataset.pre ? null : {
      choice: button.dataset.pre, identity: connection || table, hand: table.hand, street: table.street,
    };
    renderPreActions(false, motion.remaining > 0);
  });
}
document.addEventListener("keydown", event => {
  const key = { F1: "fold", F2: "call", F3: "raise", F4: "all-in" }[event.key];
  if (!key || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing ||
      document.querySelector("dialog[open]") || byId("moves").hidden ||
      event.target.closest?.('input, textarea, select, [contenteditable="true"]')) return;
  event.preventDefault();
  if (!event.repeat && !byId(key).disabled) byId(key).click();
});
next.addEventListener("click", () => {
  if (motion.remaining > 0) return;
  if (connection) void roomMove(table.canRematch ? "rematch" : table.canReady ? "ready" : table.canTakeHost ? "takeover" : table.canStart ? "start" : "next");
  else if (table.matchOver) newTable();
  else void deal();
});
const infoDialog = byId("info-dialog");
const sidebar = document.querySelector(".sidebar");
byId("table-info").addEventListener("click", () => {
  byId("info-panels").append(sidebar);
  infoDialog.showModal();
});
byId("winning-close").addEventListener("click", () => byId("winning-dialog").close());
byId("info-close").addEventListener("click", () => infoDialog.close());
infoDialog.addEventListener("close", () => document.querySelector(".game-layout").append(sidebar));
const lessons = [
  { name: "盲注与跟注", prompt: "大盲是 20，你已下小盲 10。无人加注，你还需投入多少才能跟注？",
    choices: ["10", "20", "30"], correct: 0, answer: "已下的 10 算在本轮投入里，只要再补 10。" },
  { name: "看懂加注到", prompt: "本轮你已投入 20，对手加到 80。你选择「加注到 160」，还需投入多少？",
    choices: ["80", "140", "160"], correct: 1, answer: "加到 160 是本轮合计。扣掉你已投入的 20，这次再放入 140。" },
  { name: "主池与边池", prompt: "三人各投 100、300、500，摊牌从强到弱是双 A、双 K、双 Q。双 K 能拿多少？",
    choices: ["300", "400", "600"], correct: 1, answer: "双 A 拿主池 300，双 K 拿与双 Q 争夺的边池 400。最后无人跟注的 200 退回给双 Q。" },
];
const tourPanel = byId("tour-panel");
function endTour() {
  tourPanel.hidden = true;
  tourPanel.replaceChildren();
  byId("tour-start").hidden = false;
}
function showLesson(index) {
  const lesson = lessons[index];
  byId("tour-start").hidden = true;
  tourPanel.hidden = false;
  const heading = element("strong", "", `${index + 1} / ${lessons.length} · ${lesson.name}`);
  const prompt = element("p", "", lesson.prompt);
  const choices = element("div", "tour-choices");
  const feedback = element("p", "tour-feedback");
  feedback.setAttribute("role", "status");
  const nav = element("div", "tour-nav");
  const skip = element("button", "quiet", "退出演练");
  const advance = element("button", "primary", index + 1 === lessons.length ? "回到规则" : "下一题");
  advance.hidden = true;
  for (const [i, label] of lesson.choices.entries()) {
    const button = element("button", "outline", label);
    button.type = "button";
    button.addEventListener("click", () => {
      const right = i === lesson.correct;
      feedback.textContent = right ? "答对了。" + lesson.answer : "再算一次。" + (index === 2 ? "先从三人的投入各扣去 100 组成主池。" : "先扣掉自己已经投入的筹码。");
      if (right) { for (const b of choices.children) b.disabled = true; advance.hidden = false; }
    });
    choices.append(button);
  }
  skip.type = advance.type = "button";
  skip.addEventListener("click", endTour);
  advance.addEventListener("click", () => index + 1 < lessons.length ? showLesson(index + 1) : endTour());
  nav.append(skip, advance);
  tourPanel.replaceChildren(heading, prompt, choices, feedback, nav);
}
byId("tour-start").addEventListener("click", () => showLesson(0));
byId("rules").addEventListener("close", endTour);
byId("rules-btn").addEventListener("click", () => byId("rules").showModal());
byId("reset-btn").addEventListener("click", () => {
  reset.returnValue = "";
  reset.showModal();
});
reset.addEventListener("close", () => {
  if (reset.returnValue === "reset") { training = readTraining(); newTable(); }
});

function updateClock() {
  const seconds = table.deadline ? Math.max(0, Math.ceil((table.deadline - Date.now()) / 1000)) : null;
  byId("room-timer").textContent = seconds === null ? "" : `${seconds}s`;
}

function disconnect(expired = false) {
  if (!connection) return;
  clearTimeout(polling);
  closeDirectRoom();
  leaveSeat(connection.code, expired);
  connection = null;
  moving = false;
  const url = new URL(location.href);
  url.searchParams.delete("room");
  window.history.replaceState(null, "", url);
}

function accept(remote) {
  if (!remote?.seats || (table.revision && remote.revision < table.revision)) return;
  const changed = table.revision !== remote.revision || table.canTakeHost !== remote.canTakeHost || table.canStart !== remote.canStart;
  table = remote;
  if (changed) render();
}

function connect(remote, token) {
  checkpoint();
  clearTimeout(timer);
  trainingClock = null;
  clearTimeout(polling);
  motion.reset();
  loading = false;
  moving = false;
  connection = { code: remote.code, token, failures: 0, pendingSkin: document.documentElement.dataset.skin };
  table = remote;
  rememberSeat(remote.code, token);
  const url = new URL(location.href);
  url.searchParams.set("room", remote.code);
  window.history.replaceState(null, "", url);
  render();
  polling = setTimeout(pollRoom, 1200);
}

async function pollRoom() {
  const current = connection;
  if (!current || current.polling) return;
  current.polling = true;
  try {
    if (!moving) {
      const skin = current.pendingSkin;
      const syncSkin = skin && table.canSetSkin && !isLegacyRoom(current.code) && table.seats[table.you].skin !== skin;
      const remote = syncSkin
        ? await roomRequest(`/${current.code}/skin`, { token: current.token, data: { skin } })
        : await roomRequest(`/${current.code}`, { token: current.token });
      if (connection === current) {
        if (skin === current.pendingSkin) current.pendingSkin = null;
        accept(remote);
        if (current.failures) render(false);
        current.failures = 0;
        updateClock();
      }
    }
  } catch (error) {
    if (connection !== current) return;
    if (error.status === 409 && error.state?.seats) { accept(error.state); return; }
    if (error.status === 404 || error.status === 403) {
      const code = current.code;
      disconnect(true);
      motion.reset();
      table = trainingTable();
      resumeTrainingOrDeal();
      showRoom(true, code);
      roomError.textContent = error.message;
      return;
    }
    current.failures++;
    status.textContent = "连接中断，正在恢复原座位…";
  } finally {
    current.polling = false;
    if (connection === current) {
      clearTimeout(polling);
      const interval = table.started && !table.ended && table.actor !== table.you ? 550 : 1200;
      polling = setTimeout(pollRoom, document.hidden ? 12000 : Math.min(10000, interval * 2 ** current.failures));
    }
  }
}

function refreshRoom() {
  if (!connection || document.hidden) return;
  clearTimeout(polling);
  void pollRoom();
}
document.addEventListener("visibilitychange", refreshRoom);
window.addEventListener("online", refreshRoom);
document.addEventListener("characterchange", () => {
  if (!connection) return;
  connection.pendingSkin = document.documentElement.dataset.skin;
  refreshRoom();
});

async function roomMove(route, data = {}) {
  if (!connection || moving) return;
  const current = connection;
  moving = true;
  render(false);
  let errorMessage;
  try {
    const remote = await roomRequest(`/${current.code}/${route}`, {
      token: current.token, data: { ...data, revision: table.revision },
    });
    if (connection === current) accept(remote);
  } catch (error) {
    if (connection !== current) return;
    accept(error.state);
    errorMessage = error.message;
  } finally {
    if (connection === current) {
      moving = false;
      render();
      if (errorMessage) status.textContent = errorMessage;
    }
  }
}

function roomMode(join) {
  joining = join;
  byId("create-mode").setAttribute("aria-pressed", String(!join));
  byId("join-mode").setAttribute("aria-pressed", String(join));
  byId("code-field").hidden = !join;
  byId("room-options").hidden = join;
  byId("room-input").required = join;
  byId("room-submit").textContent = join ? "加入房间" : "创建房间";
  roomError.textContent = "";
}

function showRoom(join = false, code = "") {
  roomMode(join);
  byId("room-input").value = code;
  try { byId("room-name").value = localStorage.getItem("river-room:nickname") || ""; } catch { /* optional preference */ }
  if (join && savedSeat(code)) {
    byId("room-name").value ||= "玩家";
    byId("room-submit").textContent = "回到原座位";
  }
  byId("room-note").hidden = false;
  byId("room-note").textContent = isLegacyRoom(code) ? "旧版直连房需要房主保持在线。" : "好友房由服务器保存，可用同一设备回到原座位。";
  if (!roomDialog.open) roomDialog.showModal();
}

byId("online-btn").addEventListener("click", () => {
  const recent = lastRoom();
  if (!connection && validRoomCode(recent) && savedSeat(recent)) showRoom(true, recent);
  else showRoom();
});
byId("room-close").addEventListener("click", () => roomDialog.close());
byId("create-mode").addEventListener("click", () => roomMode(false));
byId("join-mode").addEventListener("click", () => roomMode(true));
byId("room-form").addEventListener("submit", async event => {
  event.preventDefault();
  const name = byId("room-name").value.trim();
  const code = byId("room-input").value.trim().toUpperCase();
  const submit = byId("room-submit");
  if (submit.disabled) return;
  if (joining && !validRoomCode(code)) { roomError.textContent = "请输入 8 位房间码。"; return; }
  submit.disabled = true;
  roomError.textContent = "";
  try {
    const saved = joining ? savedSeat(code) : null;
    const { preset, seatCount } = readRoom();
    const skin = document.documentElement.dataset.skin;
    const data = joining ? { name, skin } : { name, skin, preset, seatCount, fillBots: byId("room-fill").checked };
    const kind = joining ? "join" : "create";
    data.requestId = admissionKey(kind, [joining ? code : "", data]);
    const remote = await roomRequest(joining ? `/${code}/join` : "", { token: saved, data });
    connect(remote, remote.token || saved);
    clearAdmission(kind);
    try { localStorage.setItem("river-room:nickname", remote.seats[remote.you].name); } catch { /* optional preference */ }
    roomDialog.close();
  } catch (error) {
    roomError.textContent = error.message;
  } finally {
    submit.disabled = false;
  }
});
byId("copy-room").addEventListener("click", async () => {
  const button = byId("copy-room");
  try {
    if (connection && isLegacyRoom(connection.code) && window.RiverRoomAndroid?.sharePeerRoom) {
      window.RiverRoomAndroid.sharePeerRoom(connection.code);
      return;
    }
    if (connection && window.RiverRoomAndroid?.shareRoom) {
      window.RiverRoomAndroid.shareRoom(connection.code);
      return;
    }
    await navigator.clipboard.writeText(publicInviteURL(connection.code));
    button.textContent = "已复制";
    setTimeout(() => { button.textContent = "分享邀请"; }, 2000);
  } catch {
    status.textContent = `房间码 ${connection?.code || ""}`;
  }
});

async function initialize() {
  const requested = new URL(location.href).searchParams.get("room");
  const code = requested?.toUpperCase() || lastRoom() || "";
  if (validRoomCode(code)) {
    const token = savedSeat(code);
    try {
      if (token && navigator.onLine !== false) {
        connect(await roomRequest(`/${code}`, { token }), token);
        return;
      }
    } catch (error) {
      if (error.status === 403 || error.status === 404) leaveSeat(code, true);
    }
    if (requested || savedSeat(code)) {
      showRoom(true, code);
      if (savedSeat(code)) roomError.textContent = "已保留你的座位。联网后可恢复，关闭此窗口可继续单机训练。";
    }
  }
  resumeTrainingOrDeal();
}

void initialize();
