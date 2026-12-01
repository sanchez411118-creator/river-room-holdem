const handRanks = {
  "High card": "高牌", "Pair": "一对", "One pair": "一对", "Two pair": "两对",
  "Three of a kind": "三条", "Straight": "顺子", "Flush": "同花", "Full house": "葫芦",
  "Four of a kind": "四条", "Straight flush": "同花顺", "Royal flush": "皇家同花顺",
};
export const zhHandRank = name => handRanks[name] || name || "";
export const streetLabel = street => ({
  Ready: "准备中", Preflop: "翻牌前", Flop: "翻牌圈", Turn: "转牌圈", River: "河牌圈",
  Showdown: "摊牌", "Hand complete": "本手结束",
}[street] || street);
export function zhHistory(line, seatPairs = []) {
  const display = name => seatPairs.find(pair => pair[0] === name)?.[1] || name;
  let m;
  if ((m = /^— (.+) —$/.exec(line))) return streetLabel(m[1]);
  if ((m = /^Level (\d+) · blinds (.+)$/.exec(line))) return `升至第 ${m[1]} 级 · 盲注 ${m[2]}`;
  if ((m = /^(.+) posts (\d+) · (.+) posts (\d+)$/.exec(line))) return `${display(m[1])} 下小盲 ${m[2]} · ${display(m[3])} 下大盲 ${m[4]}`;
  if ((m = /^(Eliminated|Tournament champion) · (.+)$/.exec(line))) return display(m[2]) + (m[1] === "Eliminated" ? " 出局" : " 获得冠军");
  if ((m = /^(.+) (folds|checks)$/.exec(line))) return display(m[1]) + (m[2] === "folds" ? " 弃牌" : " 过牌");
  if ((m = /^(.+) (wins|raises to|calls|bets) (\d+)(?: · (.+))?$/.exec(line))) {
    const verb = { wins: "赢得", "raises to": "加注到", calls: "跟注", bets: "下注" }[m[2]];
    const extra = m[4] === "all in" ? "全下" : zhHandRank(m[4]);
    return `${display(m[1])} ${verb} ${m[3]}${extra ? " · " + extra : ""}`;
  }
  return line;
}

export function initializeSkins() {
  const root = document.documentElement;
  const dialog = document.getElementById("skins-dialog");
  const opener = document.getElementById("skins-button");
  const options = [...dialog.querySelectorAll("[data-equip]")];
  const sourceLink = dialog.querySelector(".art-source");
  const storageKey = "river-room.skin";

  function equip(id) {
    const choice = options.find(option => option.dataset.equip === id) || options[0];
    root.dataset.skin = choice.dataset.equip;
    for (const option of options) option.setAttribute("aria-pressed", String(option === choice));
    const name = choice.querySelector(".look-name").textContent;
    sourceLink.href = choice.dataset.original;
    sourceLink.dataset.artFor = choice.dataset.equip;
    sourceLink.textContent = name + " · 看官方全身原画";
    const hostName = document.getElementById("host-name");
    hostName.textContent = name;
    hostName.dataset.short = ({ sakura: "可琳", moon: "安比", ember: "猫又", ellen: "艾莲", miyabi: "星见雅", qingyi: "青衣" })[choice.dataset.equip];
    document.getElementById("host-english").textContent = choice.querySelector(".look-english").textContent;
    document.getElementById("host-title").textContent = choice.querySelector(".look-sub > :last-child").textContent;
    opener.setAttribute("aria-label", `更换角色，当前为${name}`);
    document.dispatchEvent(new Event("characterchange"));
  }

  let saved;
  try { saved = localStorage.getItem(storageKey); } catch { /* Storage can be disabled in private browsing. */ }
  equip(saved);
  const light = document.getElementById("light-motion");
  try { light.checked = localStorage.getItem("river-room.light-motion") === "true"; } catch {}
  const applyMotion = () => {
    root.toggleAttribute("data-light-motion", light.checked);
    document.dispatchEvent(new Event("motionpreference"));
  };
  applyMotion();
  light.addEventListener("change", () => {
    applyMotion();
    try { localStorage.setItem("river-room.light-motion", String(light.checked)); } catch {}
  });

  opener.addEventListener("click", () => {
    dialog.showModal();
    dialog.querySelector('[aria-pressed="true"]').focus();
  });
  for (const option of options) {
    option.addEventListener("click", () => {
      equip(option.dataset.equip);
      try { localStorage.setItem(storageKey, option.dataset.equip); } catch { /* The skin still applies to this table. */ }
    });
  }
  document.getElementById("skins-close").addEventListener("click", () => dialog.close());
  document.getElementById("skins-done").addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => opener.focus({ preventScroll: true }));
  window.addEventListener("storage", event => { if (event.key === storageKey) equip(event.newValue); });
}
