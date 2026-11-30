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
    document.getElementById("host-name").textContent = name;
    document.getElementById("host-english").textContent = choice.querySelector(".look-english").textContent;
    document.getElementById("host-title").textContent = choice.querySelector(".look-sub > :last-child").textContent;
    opener.setAttribute("aria-label", `Open table skins. Current host: ${name}`);
  }

  let saved;
  try { saved = localStorage.getItem(storageKey); } catch { /* Storage can be disabled in private browsing. */ }
  equip(saved);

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
