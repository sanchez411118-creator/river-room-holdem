export const RANKS = "23456789TJQKA";
export const SUITS = "shdc";
export const CARDS = [...SUITS].flatMap(suit => [...RANKS].map(rank => rank + suit));
const cardSet = new Set(CARDS);
const cardIds = new Map(CARDS.map((card, id) => [card, id]));
export const HAND_NAMES = [
  "High card", "One pair", "Two pair", "Three of a kind", "Straight",
  "Flush", "Full house", "Four of a kind", "Straight flush",
];
export const NAMES = ["You", "Maya", "Atlas", "Jules", "Ivy", "Nico", "Ada", "Sol", "Remy", "Kai"];
export const TOURNAMENT_DEFAULTS = Object.freeze({
  seatCount: 10, startingStack: 3000, smallBlind: 10, handsPerLevel: 8,
});

export function tournamentSettings(input = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Invalid tournament settings.");
  function integer(key, minimum, maximum) {
    const value = input[key] === undefined ? TOURNAMENT_DEFAULTS[key] : input[key];
    if (!Number.isInteger(value) || value < minimum || value > maximum) {
      throw new Error(`${key} must be a whole number from ${minimum} to ${maximum}.`);
    }
    return value;
  }
  return {
    seatCount: integer("seatCount", 2, 10),
    startingStack: integer("startingStack", 1000, 1000000),
    smallBlind: integer("smallBlind", 1, 20000),
    handsPerLevel: integer("handsPerLevel", 1, 999),
  };
}
const STREETS = ["Preflop", "Flop", "Turn", "River"];
const nextIndex = (index, size) => (index + 1) % size;

export function shuffledDeck() {
  const deck = [...CARDS];
  const entropy = new Uint32Array(1);
  for (let index = deck.length - 1; index > 0; index--) {
    const size = index + 1;
    const limit = 2 ** 32 - 2 ** 32 % size;
    do { crypto.getRandomValues(entropy); } while (entropy[0] >= limit);
    const swap = entropy[0] % size;
    [deck[index], deck[swap]] = [deck[swap], deck[index]];
  }
  return deck;
}

export async function loadDeck(fetcher = fetch) {
  try {
    const response = await fetcher("https://deckofcardsapi.com/api/deck/new/draw/?count=52", {
      signal: AbortSignal.timeout(2400),
    });
    if (!response.ok) throw new Error("Deck request failed");
    const result = await response.json();
    const cards = result.cards.map(({ code }) => code[0].replace("0", "T") + code[1].toLowerCase());
    if (!result.success || !validDeck(cards)) throw new Error("Invalid deck");
    return { cards, source: "api" };
  } catch {
    return { cards: shuffledDeck(), source: "local" };
  }
}

function validDeck(cards) {
  return cards.length === 52 && new Set(cards).size === 52 && cards.every(card => cardSet.has(card));
}

export function compareHands(left, right) {
  for (let i = 0; i < left.length; i++) {
    if (left[i] !== right[i]) return left[i] - right[i];
  }
  return 0;
}

function scoreFive(cards) {
  const ranks = cards.map(card => RANKS.indexOf(card[0]) + 2).sort((a, b) => b - a);
  const counts = new Map();
  for (const rank of ranks) counts.set(rank, (counts.get(rank) || 0) + 1);
  const groups = [...counts].sort(([a, aCount], [b, bCount]) => bCount - aCount || b - a);
  const flush = cards.every(card => card[1] === cards[0][1]);
  const straight = counts.size !== 5 ? 0
    : ranks[0] - ranks[4] === 4 ? ranks[0]
    : ranks.join() === "14,5,4,3,2" ? 5 : 0;
  if (flush && straight) return [8, straight];
  if (groups[0][1] === 4) return [7, groups[0][0], groups[1][0]];
  if (groups[0][1] === 3 && groups[1][1] === 2) return [6, groups[0][0], groups[1][0]];
  if (flush) return [5, ...ranks];
  if (straight) return [4, straight];
  if (groups[0][1] === 3) return [3, ...groups.map(([rank]) => rank)];
  if (groups[0][1] === 2 && groups[1][1] === 2) return [2, ...groups.map(([rank]) => rank)];
  if (groups[0][1] === 2) return [1, ...groups.map(([rank]) => rank)];
  return [0, ...ranks];
}

export function bestHand(cards) {
  let best = null;
  for (let a = 0; a < cards.length - 4; a++)
    for (let b = a + 1; b < cards.length - 3; b++)
      for (let c = b + 1; c < cards.length - 2; c++)
        for (let d = c + 1; d < cards.length - 1; d++)
          for (let e = d + 1; e < cards.length; e++) {
            const five = [cards[a], cards[b], cards[c], cards[d], cards[e]];
            const score = scoreFive(five);
            if (!best || compareHands(score, best.score) > 0) best = { score, cards: five };
          }
  if (!best) return null;
  return { ...best, name: best.score[0] === 8 && best.score[1] === 14
    ? "Royal flush" : HAND_NAMES[best.score[0]] };
}

export class Table {
  constructor(settings) {
    // Snapshots and clients from before tournaments used six fixed-blind seats.
    this.settings = settings === undefined ? null : tournamentSettings(settings);
    this.seats = NAMES.slice(0, this.settings?.seatCount ?? 6).map(name => ({
      name, stack: this.settings?.startingStack ?? 1000, cards: [], folded: false,
      round: 0, committed: 0, actedAt: null, last: "", pressure: 0 }));
    this.hand = 0;
    this.dealer = -1;
    this.actor = -1;
    this.street = "Ready";
    this.board = [];
    this.deck = [];
    this.blind = (this.settings?.smallBlind ?? 10) * 2;
    this.price = 0;
    this.raiseSize = this.blind;
    this.history = [];
    this.result = null;
    this.source = null;
  }

  get pot() { return this.seats.reduce((sum, player) => sum + player.committed, 0); }
  get ended() { return this.hand > 0 && this.actor < 0; }
  get blindLevel() {
    return this.settings ? 1 + Math.floor(Math.max(0, this.hand - 1) / this.settings.handsPerLevel) : 1;
  }
  get playersRemaining() {
    return this.seats.filter(seat => seat.stack > 0 || (this.actor >= 0 && !seat.folded && seat.cards.length)).length;
  }
  get champion() {
    return this.ended && this.playersRemaining === 1 ? this.seats.findIndex(seat => seat.stack > 0) : -1;
  }
  get matchOver() {
    return this.champion >= 0 || (this.ended && !this.settings && this.solo !== false && this.seats[0].stack === 0);
  }

  note(text) { this.history.push(text); }

  nextSeat(after, condition) {
    for (let step = 1; step <= this.seats.length; step++) {
      const index = (after + step) % this.seats.length;
      if (condition(this.seats[index])) return index;
    }
    return -1;
  }

  start({ cards, source }) {
    if (this.actor >= 0 || this.matchOver) throw new Error("The table isn't ready for a new hand.");
    if (!validDeck(cards)) throw new Error("The table needs a complete deck.");
    this.deck = [...cards];
    this.source = source;
    this.hand++;
    this.board = [];
    this.result = null;
    this.history = [];
    if (this.settings) {
      const priorBlind = this.blind;
      this.blind = this.settings.smallBlind * 2 ** (1 + Math.min(30, this.blindLevel - 1));
      if (this.blind !== priorBlind) this.note(`Level ${this.blindLevel} · blinds ${this.blind / 2} / ${this.blind}`);
    }
    this.street = STREETS[0];
    this.price = this.blind;
    this.raiseSize = this.blind;
    for (const seat of this.seats) {
      Object.assign(seat, { cards: [], folded: seat.stack === 0, round: 0, committed: 0, actedAt: null, last: "", pressure: 0 });
    }
    const seated = seat => !seat.folded;
    this.dealer = this.nextSeat(this.dealer, seated);
    const headsUp = this.seats.filter(seated).length === 2;
    // On the transition to heads-up, the previous big blind cannot pay twice in a row.
    if (headsUp && this.nextSeat(this.dealer, seated) === this.big) this.dealer = this.big;
    const small = headsUp ? this.dealer : this.nextSeat(this.dealer, seated);
    const big = this.nextSeat(small, seated);
    this.small = small;
    this.big = big;
    for (let round = 0; round < 2; round++) {
      for (let step = 1; step <= this.seats.length; step++) {
        const seat = this.seats[(this.dealer + step) % this.seats.length];
        if (seated(seat)) seat.cards.push(this.deck.shift());
      }
    }
    this.putChips(this.seats[small], Math.min(this.blind / 2, this.seats[small].stack));
    this.putChips(this.seats[big], Math.min(this.blind, this.seats[big].stack));
    this.seats[small].last = this.seats[small].stack ? "Small blind" : "All in";
    this.seats[big].last = this.seats[big].stack ? "Big blind" : "All in";
    this.note(`${this.seats[small].name} posts ${this.seats[small].round} · ${this.seats[big].name} posts ${this.seats[big].round}`);
    this.advance(big);
  }

  putChips(seat, amount) {
    seat.stack -= amount;
    seat.round += amount;
    seat.committed += amount;
  }

  legal() {
    if (this.actor < 0) return null;
    const seat = this.seats[this.actor];
    const toCall = Math.max(0, this.price - seat.round);
    const max = seat.stack + seat.round;
    const min = Math.min(max, this.price + this.raiseSize);
    const reopened = seat.actedAt === null || this.price - seat.actedAt >= this.raiseSize;
    const opponentCanCall = this.seats.some((other, index) => index !== this.actor && !other.folded && other.stack > 0);
    return { toCall, call: Math.min(toCall, seat.stack), min, max,
      canRaise: max > this.price && reopened && opponentCanCall };
  }

  act(type, total) {
    const rule = this.legal();
    if (!rule) throw new Error("There is no action pending.");
    const index = this.actor;
    const seat = this.seats[index];
    if (type === "fold") {
      seat.folded = true;
      seat.last = "Fold";
      this.note(`${seat.name} folds`);
    } else if (type === "check" && rule.toCall === 0) {
      seat.last = "Check";
      this.note(`${seat.name} checks`);
    } else if (type === "call" && rule.toCall > 0) {
      const cost = rule.call / (this.pot + rule.call);
      if (this.price > this.blind || this.board.length) {
        seat.pressure = Math.max(seat.pressure ?? 0, Math.min(0.55, cost * 1.45));
      }
      this.putChips(seat, rule.call);
      seat.last = seat.stack ? "Call" : "All in";
      this.note(`${seat.name} calls ${rule.call}${seat.stack ? "" : " · all in"}`);
    } else if (type === "raise" && rule.canRaise && Number.isInteger(total) && total >= rule.min && total <= rule.max) {
      const open = this.price === 0;
      const increase = total - this.price;
      const size = increase / Math.max(this.blind, this.pot + rule.call);
      seat.pressure = Math.min(0.9, (seat.pressure ?? 0) * 0.55 + 0.29 + size * 0.36);
      if (increase >= this.raiseSize) this.raiseSize = increase;
      this.price = total;
      this.putChips(seat, total - seat.round);
      seat.last = seat.stack ? (open ? "Bet" : "Raise") : "All in";
      this.note(`${seat.name} ${open ? "bets" : "raises to"} ${total}${seat.stack ? "" : " · all in"}`);
    } else {
      throw new Error("That move isn't available.");
    }
    seat.actedAt = this.price;
    this.advance(index);
  }

  advance(after) {
    while (true) {
      const live = this.seats.filter(seat => !seat.folded);
      if (live.length === 1) return this.settle(false);
      const able = live.filter(seat => seat.stack > 0);
      if (able.length > 1) {
        this.actor = this.nextSeat(after, seat => !seat.folded && seat.stack > 0 &&
          (seat.actedAt === null || seat.round < this.price));
      } else {
        this.price = Math.max(...live.map(seat => seat.round));
        this.actor = this.nextSeat(after, seat => !seat.folded && seat.stack > 0 && seat.round < this.price);
      }
      if (this.actor >= 0) return;
      const street = STREETS.indexOf(this.street);
      if (street === 3) return this.settle(true);
      this.deck.shift();
      this.board.push(...this.deck.splice(0, street === 0 ? 3 : 1));
      this.street = STREETS[street + 1];
      this.price = 0;
      this.raiseSize = this.blind;
      for (const seat of this.seats) {
        seat.round = 0;
        seat.actedAt = null;
        seat.pressure = (seat.pressure ?? 0) * 0.6;
        if (!seat.folded && seat.stack > 0) seat.last = "";
      }
      this.note(`— ${this.street} —`);
      after = this.dealer;
    }
  }

  settle(showdown) {
    this.actor = -1;
    this.street = showdown ? "Showdown" : "Hand complete";
    const ranks = this.seats.map(seat => showdown && !seat.folded ? bestHand([...seat.cards, ...this.board]) : null);
    const heights = [...new Set(this.seats.map(seat => seat.committed).filter(Boolean))].sort((a, b) => a - b);
    const payouts = this.seats.map(() => 0);
    const refunds = this.seats.map(() => 0);
    const pot = this.pot;
    let previous = 0;
    for (const height of heights) {
      const contributors = this.seats.map((_, index) => index).filter(index => this.seats[index].committed >= height);
      const slice = height - previous;
      previous = height;
      if (contributors.length === 1) {
        refunds[contributors[0]] += slice;
        continue;
      }
      const eligible = contributors.filter(index => !this.seats[index].folded);
      if (!eligible.length) {
        for (const index of contributors) refunds[index] += slice;
        continue;
      }
      eligible.sort((a, b) => {
        const rank = showdown ? compareHands(ranks[b].score, ranks[a].score) : 0;
        const order = index => (index - this.dealer - 1 + this.seats.length) % this.seats.length;
        return rank || order(a) - order(b);
      });
      const winners = showdown
        ? eligible.filter(index => compareHands(ranks[index].score, ranks[eligible[0]].score) === 0)
        : eligible;
      const amount = slice * contributors.length;
      winners.forEach((index, position) => {
        payouts[index] += Math.floor(amount / winners.length) + Number(position < amount % winners.length);
      });
    }
    this.seats.forEach((seat, index) => {
      seat.stack += payouts[index] + refunds[index];
      seat.round = 0;
      if (payouts[index]) this.note(`${seat.name} wins ${payouts[index]}${showdown ? ` · ${ranks[index].name}` : ""}`);
    });
    this.result = { showdown, ranks, payouts, refunds, pot };
    if (this.settings) {
      for (const seat of this.seats) {
        if (seat.cards.length && seat.stack === 0) this.note(`Eliminated · ${seat.name}`);
      }
      if (this.champion >= 0) this.note(`Tournament champion · ${this.seats[this.champion].name}`);
    }
  }
}

// Rank masks use bits 0 through 12 for ranks two through ace.
function straightHigh(mask) {
  for (let low = 8; low >= 0; low--) {
    if (((mask >> low) & 31) === 31) return low + 6;
  }
  return (mask & 0x100f) === 0x100f ? 5 : 0;
}

function topRanks(mask, count, shift = 16) {
  let result = 0;
  for (let i = 0; i < count; i++) {
    const bit = 31 - Math.clz32(mask);
    result |= (bit + 2) << shift;
    mask ^= 1 << bit;
    shift -= 4;
  }
  return result;
}

// Each comparison is a category followed by up to five four-bit tiebreakers.
// Reuse the scratch arrays for the hundreds of short-lived simulated hands.
function makeHandRanker() {
  const counts = new Uint8Array(13);
  const suits = new Uint16Array(4);
  const suitCounts = new Uint8Array(4);
  function add(card) {
    const rank = card % 13;
    const suit = (card / 13) | 0;
    counts[rank]++;
    suits[suit] |= 1 << rank;
    suitCounts[suit]++;
  }
  return (board, first, second) => {
    counts.fill(0);
    suits.fill(0);
    suitCounts.fill(0);
    for (const card of board) add(card);
    if (first !== undefined) add(first);
    if (second !== undefined) add(second);
    const mask = suits[0] | suits[1] | suits[2] | suits[3];
    for (let suit = 0; suit < suits.length; suit++) {
      if (suitCounts[suit] < 5) continue;
      const high = straightHigh(suits[suit]);
      return high ? (8 << 20) | (high << 16) : (5 << 20) | topRanks(suits[suit], 5);
    }
    let three = -1;
    let pair = -1;
    let secondPair = -1;
    for (let rank = 12; rank >= 0; rank--) {
      const count = counts[rank];
      if (count === 4) return (7 << 20) | ((rank + 2) << 16) | topRanks(mask ^ (1 << rank), 1, 12);
      if (count === 3 && three < 0) three = rank;
      else if (count >= 2 && pair < 0) pair = rank;
      else if (count >= 2 && secondPair < 0) secondPair = rank;
    }
    if (three >= 0 && pair >= 0) return (6 << 20) | ((three + 2) << 16) | ((pair + 2) << 12);
    const high = straightHigh(mask);
    if (high) return (4 << 20) | (high << 16);
    if (three >= 0) return (3 << 20) | ((three + 2) << 16) | topRanks(mask ^ (1 << three), 2, 12);
    if (secondPair >= 0) {
      const kicker = topRanks(mask ^ (1 << pair) ^ (1 << secondPair), 1, 8);
      return (2 << 20) | ((pair + 2) << 16) | ((secondPair + 2) << 12) | kicker;
    }
    if (pair >= 0) return (1 << 20) | ((pair + 2) << 16) | topRanks(mask ^ (1 << pair), 3, 12);
    return topRanks(mask, 5);
  };
}

function startingStrength(first, second) {
  const a = first % 13 + 2;
  const b = second % 13 + 2;
  if (a === b) return 24 + a * 2;
  return Math.max(a, b) + Math.min(a, b) * 0.75 +
    (((first / 13) | 0) === ((second / 13) | 0) ? 2.5 : 0) +
    (Math.abs(a - b) <= 2 ? 1.5 : 0);
}

const rankForEquity = makeHandRanker();

export function estimateEquity(cards, board, opponentPressure, random = Math.random) {
  const [first, second] = cards.map(card => cardIds.get(card));
  const known = board.map(card => cardIds.get(card));
  const excluded = new Set([first, second, ...known]);
  const pool = CARDS.map((_, id) => id).filter(id => !excluded.has(id));
  const runout = [...known];
  const trials = board.length === 0 ? 72 : 96;
  let cursor = 0;
  let share = 0;
  function draw() {
    const pick = cursor + Math.floor(random() * (pool.length - cursor));
    const card = pool[pick];
    pool[pick] = pool[cursor];
    pool[cursor++] = card;
    return card;
  }
  function rankRange(a, b) {
    return known.length ? rankForEquity(known, a, b) : startingStrength(a, b);
  }
  for (let trial = 0; trial < trials; trial++) {
    cursor = 0;
    for (const pressure of opponentPressure) {
      const slot = cursor;
      const a = draw();
      const b = draw();
      if (pressure > 0 && random() < pressure) {
        const c = draw();
        const d = draw();
        // Only the selected pair leaves the pool. Compare both using the current board.
        if (rankRange(c, d) > rankRange(a, b)) {
          pool[slot] = c;
          pool[slot + 1] = d;
          pool[slot + 2] = a;
          pool[slot + 3] = b;
        }
        cursor -= 2;
      }
    }
    for (let i = known.length; i < 5; i++) runout[i] = draw();
    const hero = rankForEquity(runout, first, second);
    let tied = 1;
    for (let slot = 0; slot < opponentPressure.length * 2; slot += 2) {
      const opponent = rankForEquity(runout, pool[slot], pool[slot + 1]);
      if (opponent > hero) { tied = 0; break; }
      if (opponent === hero) tied++;
    }
    if (tied) share += 1 / tied;
  }
  return share / trials;
}

const BOT_STYLES = [
  { caution: 0, aggression: 0.67, bluff: 0.11 },
  { caution: 0.027, aggression: 0.60, bluff: 0.08 },
  { caution: -0.012, aggression: 0.82, bluff: 0.23 },
  { caution: 0.009, aggression: 0.71, bluff: 0.14 },
  { caution: 0.024, aggression: 0.74, bluff: 0.09 },
  { caution: -0.018, aggression: 0.61, bluff: 0.17 },
];

export function botMove(table, random = Math.random) {
  const { actor, board, blind, price, seats } = table;
  const seat = seats[actor];
  const rule = table.legal();
  if (board.length === 5 && rankForEquity(board.map(card => cardIds.get(card))) === ((8 << 20) | (14 << 16))) {
    return { type: rule.toCall ? "call" : "check" };
  }
  const style = BOT_STYLES[actor % BOT_STYLES.length];
  const preflop = board.length === 0;
  const anchor = preflop ? table.big : table.dealer;
  const order = index => (index - anchor - 1 + seats.length) % seats.length;
  const position = order(actor);
  let behind = 0;
  let effectiveMax = 0;
  let eligiblePot = 0;
  const opponents = [];
  for (let index = 0; index < seats.length; index++) {
    const other = seats[index];
    eligiblePot += Math.min(other.committed, seat.committed + rule.call);
    if (index === actor || other.folded) continue;
    opponents.push(other.pressure ?? 0);
    if (other.stack > 0) {
      if (order(index) > position) behind++;
      effectiveMax = Math.max(effectiveMax, other.round + other.stack);
    }
  }
  const equity = estimateEquity(seat.cards, board, opponents, random);
  const fairShare = 1 / (opponents.length + 1);
  const unopened = preflop ? price <= blind : price === 0;
  const valueThreshold = Math.max(preflop ? 0.34 : 0.42, fairShare + (unopened ? 0.10 : 0.17));
  const valueBet = equity >= valueThreshold &&
    (equity > valueThreshold + 0.14 || random() < style.aggression);
  const bluff = unopened && behind === 0 && opponents.length <= 2 && seat.stack > blind * 8 &&
    equity >= fairShare * 0.46 && equity < valueThreshold && random() < style.bluff * (board.length === 5 ? 0.5 : 1);
  if (rule.canRaise && effectiveMax > price && (valueBet || bluff)) {
    const fraction = preflop ? 0.52 : valueBet ? (equity > 0.72 ? 0.74 : 0.55) : 0.42;
    const increase = Math.max(blind, Math.round((table.pot + rule.call) * (fraction + random() * 0.10) / 5) * 5);
    const target = Math.max(rule.min, Math.min(effectiveMax, price + increase));
    if (!bluff || target - seat.round < seat.stack / 2) return { type: "raise", total: Math.min(rule.max, target) };
  }
  if (!rule.toCall) return { type: "check" };
  const odds = rule.call / (eligiblePot + rule.call);
  const callFraction = rule.call / seat.stack;
  const floor = preflop ? 0.105 + fairShare * 0.49 : 0;
  const futureRisk = callFraction < 1 && board.length < 5 && effectiveMax > price
    ? 0.035 + Math.min(behind, 3) * 0.015 : 0;
  const callThreshold = Math.max(floor, odds + futureRisk) + style.caution;
  return { type: equity >= callThreshold ? "call" : "fold" };
}
