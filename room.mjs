import { Table, bestHand, botMove, loadDeck } from "./poker.mjs";
import { closeDirectRoom, directRooms, roomRequest, validRoomCode } from "./online.mjs";
import { createTableMotion } from "./motion.mjs";
import { initializeSkins } from "./skins.mjs?v=roster2";
import { PACES, tableSetup } from "./setup.mjs";

initializeSkins();

const byId = id => document.getElementById(id);
const numbers = new Intl.NumberFormat("en-US");
const number = amount => numbers.format(amount);
const suits = { s: ["♠", "spades"], h: ["♥", "hearts"], d: ["♦", "diamonds"], c: ["♣", "clubs"] };
const ranks = { T: "10", J: "Jack", Q: "Queen", K: "King", A: "Ace" };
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
const seatLabel = (seat, index) => index === heroIndex() ? "You" : seat.name;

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
    node.setAttribute("aria-label", `${ranks[rank] || rank} of ${suits[suit][1]}`);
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
  name.title = seat.name;
  plate.append(name, element("span", "seat-stack", number(seat.stack)));
  const positions = [];
  if (table.dealer === index) positions.push("D");
  if (table.small === index) positions.push("SB");
  if (table.big === index) positions.push("BB");
  if (positions.length) plate.append(element("span", "seat-badge", positions.join("/")));
  node.append(cards, plate);
  const note = won ? `+${number(won)}` : seat.folded && seat.cards.length === 0 ? "Out" : seat.last;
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
    return champion === heroIndex() ? "You won the tournament" : `${table.seats[champion]?.name || "The winner"} won the tournament`;
  }
  const winners = table.seats.filter((_, index) => table.result.payouts[index]);
  if (winners.length > 1) return "Pot shared";
  const winner = winners[0];
  if (!winner) return "Hand complete";
  const pot = table.result.payouts[table.seats.indexOf(winner)];
  const isHero = winner === table.seats[heroIndex()];
  return `${isHero ? "You win" : `${winner.name} wins`} ${number(pot)}`;
}

function setupFields(prefix) {
  const target = byId(prefix + "-settings");
  target.append(byId("tournament-fields").content.cloneNode(true));
  for (const field of target.querySelectorAll("[data-field]")) field.id = prefix + "-" + field.dataset.field;
  const preset = byId(prefix + "-preset");
  const seats = byId(prefix + "-seats");
  for (const [value, pace] of Object.entries(PACES)) preset.add(new Option(pace.label, value));
  for (let count = 2; count <= 10; count++) seats.add(new Option(String(count), String(count)));
  seats.value = "10";
  const read = () => tableSetup(preset.value, Number(seats.value));
  const refresh = () => {
    const p = read();
    byId(prefix + "-summary").textContent = `${number(p.startingStack)} chips each · ${p.smallBlind}/${p.smallBlind * 2} blinds · double every ${p.handsPerLevel} hands · ${p.turnSeconds}s per turn`;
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
  raise.disabled = !valid;
  raise.textContent = !valid ? (table.price ? "Raise to…" : "Bet…") : total === rule.max ? `All in · ${number(total)}`
    : `${table.price ? "Raise to" : "Bet"} ${number(total)}`;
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
  byId("street").textContent = lobby ? "ROOM LOBBY" : (phase?.street || table.street).toUpperCase();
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
  const level = table.blindLevel || 1;
  const bb = table.blind || 20;
  byId("table-blinds").textContent = `${number(bb / 2)} / ${number(bb)}`;
  byId("table-level").textContent = `LEVEL ${level} · BLINDS`;
  const remaining = table.playersRemaining ?? table.seats.filter(s => s.stack || !table.ended && s.cards.length).length;
  byId("players-left").textContent = lobby ? `${table.pace?.label || "Private"} table` : `${remaining} of ${table.seats.length} in play`;
  const interval = table.settings?.handsPerLevel;
  const levelAt = level * interval + 1;
  byId("next-level").textContent = interval && !table.matchOver && !table.finished ? `Next level · hand ${levelAt}` : "";
  const balance = awaitingAward ? motion.unpaidStack(table, index) : hero.stack;
  byId("stack").textContent = number(balance);
  const net = balance + (table.ended && !awaitingAward ? 0 : hero.committed) - (table.settings?.startingStack ?? 1000);
  const netNode = byId("net");
  netNode.textContent = net > 0 ? `+${number(net)}` : number(net);
  netNode.className = net > 0 ? "gain" : net < 0 ? "loss" : "";
  const current = String(Math.max(1, table.hand)).padStart(2, "0");
  byId("hand-number").textContent = `Hand ${current}`;
  byId("history-number").textContent = current;
  byId("deck-source").textContent = connection ? "Online room"
    : loading ? "Shuffling deck" : table.source === "api" ? "API deck" : "Local shuffle";
  history.replaceChildren(...visibleHistory(phase, awaitingAward).map(line => element("li", line.startsWith("—") ? "phase" : "", line)));

  const message = lobby ? (table.isHost ? table.canStart ? "Invite friends or start the tournament" : "Invite a second player to start" : "Waiting for the host to start")
    : moving ? "Sending move…" : loading ? "Dealing a hand…" : phase ? phase.message : yours ? "Your move"
    : actor >= 0 ? `${table.seats[actor].name} is thinking…` : table.result ? resultText() : "Ready to deal";
  if (status.textContent !== message) status.textContent = message;
  byId("turn").classList.toggle("yours", yours);
  const rank = hero.cards.length && !hero.folded ? bestHand([...hero.cards, ...table.board]) : null;
  byId("hand-rank").textContent = presenting ? "" : rank?.name || "";
  byId("moves").hidden = !yours;
  byId("sizing").hidden = !rule?.canRaise || rule.min === rule.max;
  raise.disabled = !rule?.canRaise;
  byId("all-in").disabled = !rule || (!rule.canRaise && rule.call !== hero.stack);
  raise.textContent = table.price ? "Raise" : "Bet";
  if (yours) {
    byId("call").textContent = rule.toCall ? `Call ${number(rule.call)}` : "Check";
    if (rule.canRaise) {
      amount.min = exactBet.min = rule.min;
      amount.max = exactBet.max = rule.max;
      if (resetAmount) amount.value = rule.min;
      updateRaise();
    }
  }
  renderPreActions(yours, presenting);
  next.hidden = loading || moving || presenting || (connection ? !table.canStart && (!table.ended || table.finished || table.pace && !table.isHost) : !table.ended);
  next.textContent = lobby ? "Start game" : table.matchOver ? "Play again" : "Deal next hand";
  syncClockLabel();
  byId("room-bar").hidden = !connection;
  if (connection) {
    byId("room-code").textContent = connection.code;
    const players = table.seats.filter(seat => seat.human).length;
    byId("room-players").textContent = `${players} / ${table.seats.length} human seats`;
    updateClock();
  }
}

function continueGame() {
  clearTimeout(timer);
  trainingClock = null;
  render();
  if (table.actor > 0) {
    timer = setTimeout(() => {
      const { type, total } = botMove(table);
      table.act(type, total);
      continueGame();
    }, 330 + motion.remaining);
  } else if (table.actor === 0 || table.ended && !table.matchOver) {
    const turn = table.actor === 0;
    const now = performance.now();
    trainingClock = { turn, remaining: 1000 * (turn ? training.turnSeconds : training.delaySeconds),
      tick: now + motion.remaining };
    syncClockLabel();
  }
}

function syncClockLabel() {
  const ms = connection ? table.nextDealAt ? table.nextDealAt - Date.now() : null : trainingClock?.remaining;
  const show = ms != null && (connection || !trainingClock.turn || table.actor === 0);
  const text = show ? `${Math.max(0, Math.ceil(ms / 1000))}s` : "";
  const label = byId("table-countdown");
  label.textContent = text ? (table.ended ? `Next hand · ${text}` : `Your clock · ${text}`) : "";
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

byId("fold").addEventListener("click", () => play("fold"));
byId("call").addEventListener("click", () => play(legal()?.toCall ? "call" : "check"));
raise.addEventListener("click", () => play("raise", exactBet.valueAsNumber));
byId("all-in").addEventListener("click", () => {
  const rule = legal();
  if (rule?.canRaise) play("raise", rule.max);
  else if (rule?.call && rule.call === table.seats[heroIndex()].stack) play("call");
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
  if (connection) void roomMove(table.canStart ? "start" : "next");
  else if (table.matchOver) newTable();
  else void deal();
});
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

function disconnect() {
  if (!connection) return;
  clearTimeout(polling);
  closeDirectRoom();
  connection = null;
  moving = false;
  const url = new URL(location.href);
  url.searchParams.delete("room");
  window.history.replaceState(null, "", url);
}

function accept(remote) {
  if (!remote?.seats || (table.revision && remote.revision < table.revision)) return;
  const changed = table.revision !== remote.revision;
  table = remote;
  if (changed) render();
}

function connect(remote, token) {
  clearTimeout(timer);
  trainingClock = null;
  clearTimeout(polling);
  motion.reset();
  loading = false;
  moving = false;
  connection = { code: remote.code, token };
  table = remote;
  try { sessionStorage.setItem(`river-room:${remote.code}`, token); } catch { /* private storage may be off */ }
  const url = new URL(location.href);
  url.searchParams.set("room", remote.code);
  window.history.replaceState(null, "", url);
  render();
  polling = setTimeout(pollRoom, 1200);
}

async function pollRoom() {
  const current = connection;
  if (!current) return;
  try {
    if (!moving) {
      const remote = await roomRequest(`/${current.code}`, { token: current.token });
      if (connection === current) {
        accept(remote);
        const wasOffline = status.textContent === "Reconnecting to the room…";
        if (wasOffline) render(false);
        updateClock();
      }
    }
  } catch (error) {
    if (connection !== current) return;
    if (error.status === 404 || error.status === 403) {
      const code = current.code;
      newTable();
      showRoom(true, code);
      roomError.textContent = error.message;
      return;
    }
    status.textContent = "Reconnecting to the room…";
  } finally {
    if (connection === current) polling = setTimeout(pollRoom, 1200);
  }
}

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
  byId("room-submit").textContent = join ? "Join room" : "Create room";
  roomError.textContent = "";
}

function showRoom(join = false, code = "") {
  roomMode(join);
  byId("room-input").value = code;
  if (!roomDialog.open) roomDialog.showModal();
}

byId("room-note").hidden = !directRooms;
byId("online-btn").addEventListener("click", () => showRoom());
byId("room-close").addEventListener("click", () => roomDialog.close());
byId("create-mode").addEventListener("click", () => roomMode(false));
byId("join-mode").addEventListener("click", () => roomMode(true));
byId("room-form").addEventListener("submit", async event => {
  event.preventDefault();
  const name = byId("room-name").value.trim();
  const code = byId("room-input").value.trim().toUpperCase();
  const submit = byId("room-submit");
  if (joining && !validRoomCode(code)) { roomError.textContent = "Enter the eight-character invite code."; return; }
  submit.disabled = true;
  roomError.textContent = "";
  try {
    let saved;
    try { saved = joining && sessionStorage.getItem(`river-room:${code}`); } catch { /* storage may be off */ }
    const { preset, seatCount } = readRoom();
    const data = joining ? { name } : { name, preset, seatCount, fillBots: byId("room-fill").checked };
    const remote = await roomRequest(joining ? `/${code}/join` : "", { token: saved, data });
    connect(remote, remote.token || saved);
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
    await navigator.clipboard.writeText(location.href);
    button.textContent = "Copied";
    setTimeout(() => { button.textContent = "Copy invite"; }, 2000);
  } catch {
    status.textContent = `Share room code ${connection?.code || ""}`;
  }
});

async function initialize() {
  const code = new URL(location.href).searchParams.get("room")?.toUpperCase() || "";
  if (validRoomCode(code)) {
    try {
      const token = sessionStorage.getItem(`river-room:${code}`);
      if (token) {
        connect(await roomRequest(`/${code}`, { token }), token);
        return;
      }
    } catch { /* show the join dialog if the saved seat is unavailable */ }
    showRoom(true, code);
  }
  void deal();
}

void initialize();
