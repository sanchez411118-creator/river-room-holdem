import { Table, bestHand, botMove, loadDeck } from "./poker.mjs";
import { closeDirectRoom, directRooms, roomRequest, validRoomCode } from "./online.mjs";
import { createTableMotion } from "./motion.mjs";
import { initializeSkins } from "./skins.mjs";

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
let table = new Table();
let timer;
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

function resultText() {
  if ((!connection && table.matchOver) || table.finished) {
    return table.seats[heroIndex()].stack ? "You won the table"
      : connection ? `${table.seats.find(seat => seat.stack > 0)?.name || "The winner"} won the table` : "You’re out of chips";
  }
  const winners = table.seats.filter((_, index) => table.result.payouts[index]);
  if (winners.length > 1) return "Pot shared";
  const winner = winners[0];
  if (!winner) return "Hand complete";
  const pot = table.result.payouts[table.seats.indexOf(winner)];
  const isHero = winner === table.seats[heroIndex()];
  return `${isHero ? "You win" : `${winner.name} wins`} ${number(pot)}`;
}

function legal() { return connection ? table.legal : table.legal(); }

function visibleHistory(phase, awaitingAward) {
  if (!phase && !awaitingAward) return table.history.toReversed();
  // The engine writes one final history entry per paid seat, including split pots.
  let end = table.history.length - (awaitingAward ? table.result.payouts.filter(Boolean).length : 0);
  const following = { Preflop: "Flop", Flop: "Turn", Turn: "River" }[phase?.street];
  if (following) {
    const divider = table.history.indexOf(`— ${following} —`);
    if (divider >= 0) end = Math.min(end, divider);
  }
  return table.history.slice(0, end).reverse();
}

function updateRaise() {
  const rule = legal();
  if (table.actor !== heroIndex() || !rule?.canRaise) return;
  const total = Number(amount.value);
  raise.textContent = total === rule.max ? `All in · ${number(total)}`
    : `${table.price ? "Raise to" : "Bet"} ${number(total)}`;
  amount.setAttribute("aria-valuetext", `${number(total)} chips`);
}

function render(resetAmount = true) {
  const { actor } = table;
  const index = heroIndex();
  const hero = table.seats[index];
  const lobby = connection && !table.started;
  board.replaceChildren(...Array.from({ length: 5 }, (_, index) => card(table.board[index])));
  seats.replaceChildren(...table.seats.map((_, offset) => (offset + index) % 6)
    .map(seatIndex => renderSeat(table.seats[seatIndex], seatIndex)));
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
  const balance = awaitingAward ? motion.unpaidStack(table, index) : hero.stack;
  byId("stack").textContent = number(balance);
  const net = balance + (table.ended && !awaitingAward ? 0 : hero.committed) - 1000;
  const netNode = byId("net");
  netNode.textContent = net > 0 ? `+${number(net)}` : number(net);
  netNode.className = net > 0 ? "gain" : net < 0 ? "loss" : "";
  const current = String(Math.max(1, table.hand)).padStart(2, "0");
  byId("hand-number").textContent = `Hand ${current}`;
  byId("history-number").textContent = current;
  byId("deck-source").textContent = connection ? "Online room"
    : loading ? "Shuffling deck" : table.source === "api" ? "API deck" : "Local shuffle";
  history.replaceChildren(...visibleHistory(phase, awaitingAward).map(line => element("li", line.startsWith("—") ? "phase" : "", line)));

  const message = lobby ? (table.canStart ? "Share the invite to fill seats" : "Waiting for the host to start")
    : moving ? "Sending move…" : loading ? "Dealing a hand…" : phase ? phase.message : yours ? "Your move"
    : actor >= 0 ? `${table.seats[actor].name} is thinking…` : table.result ? resultText() : "Ready to deal";
  if (status.textContent !== message) status.textContent = message;
  byId("turn").classList.toggle("yours", yours);
  const rank = hero.cards.length && !hero.folded ? bestHand([...hero.cards, ...table.board]) : null;
  byId("hand-rank").textContent = presenting ? "" : rank?.name || "";
  byId("moves").hidden = !yours;
  byId("sizing").hidden = !rule?.canRaise || rule.min === rule.max;
  raise.disabled = !rule?.canRaise;
  raise.textContent = table.price ? "Raise" : "Bet";
  if (yours) {
    byId("call").textContent = rule.toCall ? `Call ${number(rule.call)}` : "Check";
    if (rule.canRaise) {
      amount.min = rule.min;
      amount.max = rule.max;
      if (resetAmount) amount.value = rule.min;
      updateRaise();
    }
  }
  next.hidden = loading || moving || presenting || (connection ? !table.canStart && (!table.ended || table.finished) : !table.ended);
  next.textContent = lobby ? "Start game" : table.matchOver ? "Play again" : "Deal next hand";
  byId("room-bar").hidden = !connection;
  if (connection) {
    byId("room-code").textContent = connection.code;
    const players = table.seats.filter(seat => seat.human).length;
    byId("room-players").textContent = `${players} / 6 players`;
    updateClock();
  }
}

function continueGame() {
  render();
  clearTimeout(timer);
  if (table.actor > 0) {
    timer = setTimeout(() => {
      const { type, total } = botMove(table);
      table.act(type, total);
      continueGame();
    }, 330 + motion.remaining);
  }
}

async function deal() {
  if (loading || table.actor >= 0) return;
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
  disconnect();
  motion.reset();
  table = new Table();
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
raise.addEventListener("click", () => play("raise", Number(amount.value)));
amount.addEventListener("input", updateRaise);
byId("min").addEventListener("click", () => { amount.value = amount.min; updateRaise(); });
byId("max").addEventListener("click", () => { amount.value = amount.max; updateRaise(); });
next.addEventListener("click", () => {
  if (motion.remaining > 0) return;
  if (connection) void roomMove(table.canStart ? "start" : "next");
  else if (table.matchOver) newTable();
  else void deal();
});
byId("rules-btn").addEventListener("click", () => byId("rules").showModal());
byId("reset-btn").addEventListener("click", () => {
  if (connection) newTable();
  else { reset.returnValue = ""; reset.showModal(); }
});
reset.addEventListener("close", () => { if (reset.returnValue === "reset") newTable(); });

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
    const remote = await roomRequest(joining ? `/${code}/join` : "", { token: saved, data: { name } });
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
