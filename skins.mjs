import { SKINS, SKIN_IDS } from "./roster.mjs";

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
  const get = id => document.getElementById(id);
  const root = document.documentElement;
  const dialog = get("skins-dialog");
  const opener = get("skins-button");
  const gallery = get("skin-gallery");
  const template = get("skin-template");
  const search = get("skin-search");
  const faction = get("skin-faction");
  const current = get("skin-current");
  const sourceLink = dialog.querySelector(".art-source");
  const storageKey = "river-room.skin";
  const byId = new Map(SKINS.map(skin => [skin.id, skin]));
  const normalize = text => text.toLowerCase().replace(/[\s·.\-–—'’]/g, "");
  const index = new Map(SKINS.map(s => [s.id, normalize([s.name, s.shortName, s.english, s.faction, s.id].join(" "))]));
  // Feature a mix of factions on the opening page. Every remaining entry follows the catalogue order.
  const featured = ["nicole", "soukaku", "yuzuha", "astra", "jane", "fufu", "vivian", "lucy"];
  const catalogue = [...new Set([...featured, ...SKIN_IDS])].map(id => byId.get(id)).filter(Boolean);
  let equipped = SKINS[0];
  let selectedPage = 0;
  let pageSize = 8;
  let matches = catalogue;

  for (const title of new Set(SKINS.map(skin => skin.faction))) faction.add(new Option(title, title));

  function equip(id) {
    equipped = byId.get(id) || SKINS[0];
    root.dataset.skin = equipped.id;
    root.dataset.fx = SKIN_IDS.indexOf(equipped.id) < 6 ? "classic" : "emblem";
    for (const option of gallery.children) option.setAttribute("aria-pressed", String(option.dataset.equip === equipped.id));
    sourceLink.href = equipped.original;
    sourceLink.dataset.artFor = equipped.id;
    sourceLink.setAttribute("aria-label", equipped.name + "的官方原画");
    current.querySelector("strong").textContent = equipped.name;
    current.setAttribute("aria-label", "定位当前出场角色：" + equipped.name);
    const hostName = get("host-name");
    hostName.textContent = equipped.name;
    hostName.dataset.short = equipped.shortName;
    get("host-english").textContent = equipped.english;
    get("host-title").textContent = equipped.faction;
    opener.setAttribute("aria-label", "更换角色，当前为" + equipped.name);
    document.dispatchEvent(new Event("characterchange"));
  }
  function updateMatches() {
    const words = search.value.toLowerCase().trim().split(/\s+/).map(normalize).filter(Boolean);
    matches = catalogue.filter(s => (!faction.value || s.faction === faction.value) &&
      words.every(word => index.get(s.id).includes(word)));
  }
  function layoutSize() {
    return Number(getComputedStyle(gallery).getPropertyValue("--page-size").trim()) || 8;
  }
  function paint() {
    pageSize = layoutSize();
    const count = Math.ceil(matches.length / pageSize);
    selectedPage = Math.max(0, Math.min(selectedPage, count - 1));
    const items = matches.slice(selectedPage * pageSize, (selectedPage + 1) * pageSize);
    gallery.replaceChildren(...items.map(skin => {
      const button = template.content.firstElementChild.cloneNode(true);
      button.dataset.equip = skin.id;
      button.dataset.original = skin.original;
      button.setAttribute("aria-pressed", String(skin.id === equipped.id));
      button.setAttribute("aria-label", skin.name + "，" + skin.faction);
      button.querySelector(".look-art").src = "./art/" + skin.id + ".webp";
      button.querySelector(".look-name").textContent = skin.name;
      button.querySelector(".look-sub").textContent = skin.faction;
      return button;
    }));
    gallery.scrollTop = 0;
    get("skin-empty").hidden = !!items.length;
    gallery.hidden = !items.length;
    get("skin-prev").disabled = selectedPage === 0;
    get("skin-next").disabled = selectedPage + 1 >= count;
    get("skin-pages").textContent = count > 1 ? (selectedPage + 1) + " / " + count + "　·　" + matches.length + " 位" : matches.length + " 位角色";
  }
  function filter() { updateMatches(); selectedPage = 0; paint(); }
  function restoreList() { search.value = ""; faction.value = ""; filter(); }
  search.addEventListener("input", filter);
  faction.addEventListener("change", filter);
  get("skin-prev").addEventListener("click", () => { selectedPage--; paint(); });
  get("skin-next").addEventListener("click", () => { selectedPage++; paint(); });
  get("skin-clear").addEventListener("click", restoreList);
  current.addEventListener("click", () => {
    search.value = ""; faction.value = ""; updateMatches();
    selectedPage = Math.floor(matches.indexOf(equipped) / layoutSize());
    paint();
    gallery.querySelector('[aria-pressed="true"]')?.focus();
  });
  gallery.addEventListener("click", event => {
    const button = event.target.closest("[data-equip]");
    if (!button) return;
    equip(button.dataset.equip);
    try { localStorage.setItem(storageKey, equipped.id); } catch { /* Selection stays active without storage. */ }
  });
  let saved;
  try { saved = localStorage.getItem(storageKey); } catch { /* Storage can be disabled in private browsing. */ }
  equip(saved);
  const light = get("light-motion");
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
    paint();
    get("skins-close").focus({ preventScroll: true });
  });
  window.addEventListener("resize", () => {
    if (!dialog.open || pageSize === layoutSize()) return;
    selectedPage = Math.floor(selectedPage * pageSize / layoutSize());
    paint();
  });
  get("skins-close").addEventListener("click", () => dialog.close());
  get("skins-done").addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => opener.focus({ preventScroll: true }));
  window.addEventListener("storage", event => { if (event.key === storageKey) equip(event.newValue); });
}
