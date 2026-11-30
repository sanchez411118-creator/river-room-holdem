const dealTime = 285;
const boardTime = 380;
const potSelector = ".pot .chip";
const seatSelector = index => `[data-seat="${index}"]`;
const holeSelector = (seat, card) => `${seatSelector(seat)} .private-cards > :nth-child(${card + 1})`;
const boardSelector = index => `#board > :nth-child(${index + 1})`;
const boardStreet = index => index < 3 ? "Flop" : index === 3 ? "Turn" : "River";

// Keep only public transition signals. Face artwork always comes from an already
// rendered card, so a flight can never reveal a private card from the engine.
function snapshot(table) {
  return {
    hand: table.hand, board: table.board.length, settled: Boolean(table.result),
    seats: table.seats.map(seat => ({ cards: seat.cards.length, folded: seat.folded, stack: seat.stack })),
  };
}

function node(className) {
  const result = document.createElement("div");
  result.className = className;
  return result;
}

function center(bounds) {
  return { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 };
}

export function createTableMotion(surface, refresh) {
  const layer = node("motion-layer");
  layer.setAttribute("aria-hidden", "true");
  surface.append(layer);
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)") || { matches: false };
  const timers = new Set();
  const masks = new Map();
  let previous;
  let startingChips = [];
  let busyUntil = 0;
  let phase = null;
  let tail = 0;
  const find = selector => surface.querySelector(selector);
  const now = () => performance.now();

  function later(time, action) {
    const timer = setTimeout(() => { timers.delete(timer); action(); }, Math.max(0, Math.ceil(time - now())));
    timers.add(timer);
  }

  function clear() {
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
    for (const selector of masks.keys()) find(selector)?.classList.remove("motion-covered");
    masks.clear();
    for (const animation of layer.getAnimations?.({ subtree: true }) || []) animation.cancel();
    layer.replaceChildren();
    phase = null;
    busyUntil = tail = 0;
  }

  function finishEarly() {
    if (!layer.childElementCount && !phase) return;
    const wasBusy = busyUntil > now();
    clear();
    refresh(wasBusy);
  }
  window.addEventListener("resize", finishEarly);
  document.addEventListener("visibilitychange", () => { if (document.hidden) finishEarly(); });
  if (reduced.addEventListener) reduced.addEventListener("change", finishEarly);
  else reduced.addListener?.(finishEarly);

  function cover(selector, until) {
    masks.set(selector, until);
    find(selector)?.classList.add("motion-covered");
    later(until, () => {
      if (masks.get(selector) !== until) return;
      masks.delete(selector);
      find(selector)?.classList.remove("motion-covered");
    });
  }

  function flight(piece, from, to, start, duration, kind, spread = 0, visibleAt = start) {
    const origin = center(from);
    const target = center(to);
    const bounds = layer.getBoundingClientRect();
    const isChip = kind === "chip";
    const width = isChip ? 13 : (kind === "fold" ? from.width : to.width);
    const height = isChip ? 13 : (kind === "fold" ? from.height : to.height);
    const dx = origin.x - target.x + spread;
    const dy = origin.y - target.y;
    const direction = dx < 0 ? -1 : 1;
    piece.style.left = `${target.x - bounds.left - width / 2 + spread / 2}px`;
    piece.style.top = `${target.y - bounds.top - height / 2}px`;
    piece.style.width = `${width}px`;
    piece.style.height = `${height}px`;
    layer.append(piece);
    const delay = Math.max(0, start - now());
    if (kind === "turnover") {
      // The card already sitting on this seat stays face down through the runout.
      piece.style.opacity = "0";
      piece.animate([{ opacity: 1 }, { opacity: 1 }], {
        duration: 1, delay: Math.max(0, visibleAt - now()), fill: "forwards",
      });
      later(start + duration, () => piece.remove());
      return delay;
    }
    piece.animate([
      { transform: `translate(${dx}px, ${dy}px) rotate(${direction * -17}deg) scale(${kind === "fold" ? 1 : .72})`, opacity: 0 },
      { offset: .13, opacity: 1 },
      { offset: .58, transform: `translate(${dx * .35}px, ${dy * .35 - Math.min(18, Math.abs(dx) * .08 + 6)}px) rotate(${direction * 5}deg) scale(1.03)`, opacity: 1 },
      { transform: `translate(0, 0) rotate(0) scale(${kind === "fold" ? .45 : 1})`, opacity: kind === "fold" || isChip ? 0 : 1 },
    ], { duration, delay, fill: "both", easing: "cubic-bezier(.22,.7,.26,1)" });
    later(start + duration, () => piece.remove());
    return delay;
  }

  function cardFlight(fromSelector, toSelector, start, duration, kind, faceDown = false) {
    const from = find(fromSelector);
    const to = find(toSelector);
    if (!from || !to) return;
    const token = node(`motion-token ${kind === "turnover" ? "hole" : kind}`);
    const flip = node("motion-flip");
    flip.append(node("card back"));
    token.append(flip);
    const reveal = !faceDown && kind !== "fold" && !to.classList.contains("back");
    if (reveal) {
      const face = to.cloneNode(true);
      face.classList.remove("motion-covered");
      face.classList.add("motion-front");
      flip.append(face);
    }
    const delay = flight(token, from.getBoundingClientRect(), to.getBoundingClientRect(), start, duration, kind, 0, masks.get(toSelector) || now());
    if (reveal) flip.animate([
      { transform: "perspective(360px) rotateY(0deg)" },
      { offset: .52, transform: "perspective(360px) rotateY(0deg)" },
      { transform: "perspective(360px) rotateY(180deg)" },
    ], { duration, delay, fill: "both", easing: "ease-in-out" });
    if (kind !== "fold") cover(toSelector, start + duration);
  }

  function cue(street, message, at, finish, award = false) {
    const next = { street, message, award };
    if (at <= now()) phase = next;
    else later(at, () => { phase = next; refresh(false); });
    busyUntil = Math.max(finish, busyUntil);
    later(finish, () => {
      if (busyUntil > finish) return;
      phase = null;
      busyUntil = 0;
      refresh(true);
    });
  }

  function sync(table) {
    const state = snapshot(table);
    const before = previous;
    previous = state;
    if (!state.settled) startingChips = table.seats.map(seat => seat.stack + seat.committed);
    else if (before?.hand !== state.hand) {
      startingChips = before?.settled || before?.hand === 0 ? before.seats.map(seat => seat.stack) : [];
    }
    if (!before || !state.hand || document.hidden || reduced.matches || !layer.animate) return;
    const fresh = before.hand !== state.hand;
    if (fresh) clear();
    const time = now();
    let start = Math.max(tail, time);
    if (fresh) {
      let count = 0;
      for (let pass = 0; pass < 2; pass++) {
        for (let step = 1; step <= state.seats.length; step++) {
          const index = (table.dealer + step) % state.seats.length;
          if (state.seats[index].cards <= pass) continue;
          const hidden = !find(seatSelector(index))?.classList.contains("hero");
          cardFlight("#deal-deck", holeSelector(index, pass), time + 42 * count++, dealTime, "hole", hidden);
        }
      }
      start = time + Math.max(0, count - 1) * 42 + dealTime;
      cue("Preflop", "Dealing hole cards…", time, start);
      tail = start;
    }

    let folded = false;
    state.seats.forEach((seat, index) => {
      if (!seat.cards || !seat.folded || (!fresh && before.seats[index].folded)) return;
      cardFlight(holeSelector(index, 0), "#deal-deck", start, 270, "fold");
      folded = true;
    });
    if (folded) {
      const count = fresh ? 0 : before.board;
      cue(count ? boardStreet(count - 1) : "Preflop", "Collecting folded cards…", start, start + 140);
      start += 140;
    }

    const first = fresh ? 0 : before.board;
    for (let index = first; index < state.board; ) {
      const street = boardStreet(index);
      const groupStart = start;
      do {
        cardFlight("#deal-deck", boardSelector(index), start, boardTime, "board-card");
        index++;
        start += 70;
      } while (index < state.board && boardStreet(index) === street);
      const finish = start - 70 + boardTime;
      cue(street, `Dealing the ${street.toLowerCase()}…`, groupStart, finish);
      start = tail = finish;
    }

    if (state.settled && (fresh || !before.settled)) {
      if (table.result.showdown) {
        for (const seat of surface.querySelectorAll(".seat:not(.hero):not(.folded)")) {
          for (let slot = 0; slot < state.seats[seat.dataset.seat].cards; slot++) {
            const selector = holeSelector(seat.dataset.seat, slot);
            cardFlight(selector, selector, start, 270, "turnover");
          }
        }
        cue("Showdown", "Showing hands…", start, start + 270);
        start += 270;
      }
      const pot = find(potSelector) || find(".pot");
      const payoutStart = start;
      table.result.payouts.forEach((amount, index) => {
        if (!amount || !pot) return;
        const seat = find(`${seatSelector(index)} .nameplate`);
        if (!seat) return;
        const from = pot.getBoundingClientRect(), to = seat.getBoundingClientRect();
        for (let chip = 0; chip < 3; chip++) {
          flight(node("chip motion-chip"), from, to, payoutStart + chip * 57, 450, "chip", (chip - 1) * 11);
        }
      });
      tail = payoutStart + 564;
      cue(table.street, "Awarding the pot…", payoutStart, tail, true);
    }
    // Status and network updates may rebuild cards before a flight lands.
    for (const selector of masks.keys()) find(selector)?.classList.add("motion-covered");
  }

  return {
    sync,
    get phase() { return phase; },
    get remaining() { return Math.max(0, busyUntil - now()); },
    unpaidStack(table, index) {
      const seat = table.seats[index];
      return startingChips[index] != null ? startingChips[index] - seat.committed
        : seat.stack - table.result.payouts[index] - (table.result.refunds?.[index] || 0);
    },
    reset() { clear(); previous = undefined; startingChips = []; },
  };
}
