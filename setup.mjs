// Structure of private sit-and-go games. Times are in seconds.
export const PACES = Object.freeze({
  normal:  { label: "Normal",      startingStack: 3000, smallBlind: 10, handsPerLevel: 8,  turnSeconds: 20, delaySeconds: 7 },
  relaxed: { label: "Relaxed",     startingStack: 5000, smallBlind: 10, handsPerLevel: 15, turnSeconds: 30, delaySeconds: 10 },
  fast:    { label: "Fast",        startingStack: 1500, smallBlind: 25, handsPerLevel: 4,  turnSeconds: 7,  delaySeconds: 5 },
  ranking: { label: "Ranking pace",startingStack: 10000,smallBlind: 50, handsPerLevel: 11, turnSeconds: 5,  delaySeconds: 5 },
  wecup:   { label: "We Cup pace", startingStack: 10000,smallBlind: 50, handsPerLevel: 22, turnSeconds: 12, delaySeconds: 7 },
});

export function tableSetup(preset = "normal", seatCount = 10) {
  if (typeof preset !== "string" || !Object.hasOwn(PACES, preset)) throw new Error("Choose a tournament pace.");
  if (!Number.isInteger(seatCount) || seatCount < 2 || seatCount > 10) throw new Error("Choose between 2 and 10 seats.");
  return { ...PACES[preset], preset, seatCount };
}
