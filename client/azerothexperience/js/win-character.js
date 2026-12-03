import { formatCharacterDisplayName } from "@marketsync/shared";
import { apiRequest, getActiveCharacter, isOAuth, promptLoginModal } from "./account.js";
import { enhanceCharacterPreview } from "./character-preview.js";
import { openGlueScreen, resolveCharacterPortrait } from "./glue-screens.js";
import { bringToFront, layoutHUD, makeDraggable } from "./layout.js";
import { bus, getFlavorObj, isPunished, state } from "./state.js";
import { bindArmoryItemTooltip, getArmoryItemQualityColor, hideTooltip, renderArmoryItemDetails } from "./tooltip.js";
import { bindTabKeys, playSfx, skinWowButton } from "./utils.js";

const BUTTON_TEXTURES = "/azerothexperience/assets/classic/Buttons";
const EMPTY_BUTTON = `${BUTTON_TEXTURES}/UI-MicroButtonCharacter-Up.PNG`;
const DEFAULT_BUTTON = `${BUTTON_TEXTURES}/UI-MicroButton-CharacterNightElf-Up.PNG`;
const PORTRAIT_TEXTURES = "/azerothexperience/assets/classic/CHARACTERFRAME";
const BUNDLED_PORTRAITS = new Set([
  "TEMPORARYPORTRAIT-MALE-HUMAN.PNG", "TEMPORARYPORTRAIT-MALE-NIGHTELF.PNG",
  "TEMPORARYPORTRAIT-MALE-ORC.PNG",
]);
const ARMORY_NAME = /^[\p{L}\p{M}'-]{2,24}$/u;
const GEAR_SLOTS = {
  left: ["Head", "Neck", "Shoulder", "Back", "Chest", "Shirt", "Tabard", "Wrist"],
  right: ["Hands", "Waist", "Legs", "Feet", "Finger 1", "Finger 2", "Trinket 1", "Trinket 2"],
  weapons: ["Main Hand", "Off Hand", "Ranged", "Ammo"],
};
const SLOT_ALIASES = new Map([
  ["shoulders", "shoulder"], ["cloak", "back"], ["body", "shirt"], ["wrists", "wrist"],
  ["secondaryhand", "offhand"], ["rangedright", "ranged"], ["relic", "ranged"],
  ["ammunition", "ammo"], ["projectile", "ammo"], ["projectiles", "ammo"],
]);
const STAT_GROUPS = [
  ["Base Stats", [
    ["health", "Health"], ["power", "Power"], ["strength", "Strength"], ["agility", "Agility"],
    ["stamina", "Stamina"], ["intellect", "Intellect"], ["spirit", "Spirit"],
  ]],
  ["Melee", [["attackPower", "Attack Power"], ["meleeHit", "Hit", "%"], ["meleeCrit", "Crit", "%"], ["meleeHaste", "Haste", "%"]]],
  ["Ranged", [["rangedAttackPower", "Attack Power"], ["rangedHit", "Hit", "%"], ["rangedCrit", "Crit", "%"], ["rangedHaste", "Haste", "%"]]],
  ["Spell", [["spellPower", "Spell Power"], ["spellHealing", "Healing Power"], ["spellHit", "Hit", "%"],
    ["spellCrit", "Crit", "%"], ["spellHaste", "Haste", "%"]]],
  ["Defense", [["armor", "Armor"], ["defense", "Defense"], ["dodge", "Dodge", "%"], ["parry", "Parry", "%"], ["block", "Block", "%"]]],
  ["Resistances", [["arcaneResistance", "Arcane"], ["fireResistance", "Fire"], ["frostResistance", "Frost"],
    ["natureResistance", "Nature"], ["shadowResistance", "Shadow"]]],
  ["Other", [["mastery", "Mastery", "%"], ["versatility", "Versatility"]]],
];
const formatNumber = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });

let currentTab = "profile";
let activeKey = null;
let sheet = null;
let request = null;
let status = "";
let needsSignIn = false;
let captureSequence = 0;
let capturePending = false;
let gameStream = null;
let captureStatus = "";

function escapeHtml(text) {
  return String(text ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[ch]);
}

function armoryAvailable(character) {
  return character?.flavor === "forever" && ARMORY_NAME.test(character.name ?? "") &&
    ARMORY_NAME.test(character.surname ?? "");
}

function characterPortrait(character) {
  const src = resolveCharacterPortrait(character);
  const file = src.split("/").at(-1);
  return BUNDLED_PORTRAITS.has(file) ? `${PORTRAIT_TEXTURES}/${file}` : src;
}

function fallbackPortrait(img) {
  const char = getActiveCharacter();
  const saved = char ? characterPortrait(char) : null;
  const race = char?.faction === "Horde" ? "ORC" : "HUMAN";
  const local = `${PORTRAIT_TEXTURES}/TEMPORARYPORTRAIT-MALE-${race}.PNG`;
  const failed = img.getAttribute("src");
  if (failed === local) return;
  img.src = img.hasAttribute("data-armory-avatar") && saved && saved !== failed ? saved : local;
  img.removeAttribute("data-armory-avatar");
}

function action(id, label, detail = "", disabled = false) {
  return `<button type="button" class="wow-btn character-action" data-character-action="${id}"
    ${detail ? `data-wow-tooltip-detail="${escapeHtml(detail)}"` : ""}${disabled ? " disabled" : ""}>
    <span class="wow-btn-text">${label}</span></button>`;
}

function readout(entries) {
  return `<dl class="character-readout">${entries.map(([label, value, suffix = ""]) =>
    `<div><dt>${escapeHtml(label)}</dt><dd>${formatNumber.format(value)}${suffix}</dd></div>`).join("")}</dl>`;
}

function unavailable(section, sections) {
  return sections?.[section] === "error" ? "Blizzard’s Armory could not load this section." : "No data published for this section.";
}

function slotKey(label) {
  const key = String(label ?? "").toLowerCase().replace(/[^a-z0-9]/g, "").replace(/slot$/, "");
  return SLOT_ALIASES.get(key) ?? key;
}

function gearSlot(label, index) {
  const key = slotKey(label);
  const item = index >= 0 ? sheet.equipment[index] : null;
  if (!item) return `<span class="character-gear-slot is-empty" data-gear-slot="${key}" data-wow-tooltip="${escapeHtml(label)}" data-wow-tooltip-detail="Empty slot"></span>`;
  const name = item.name || `Item #${item.itemId ?? "?"}`;
  const title = `${label} — ${name}`;
  const color = getArmoryItemQualityColor(item.quality);
  const initials = name.split(/\s+/u).slice(0, 2).map((word) => Array.from(word)[0]).join("").toUpperCase();
  return `<button type="button" class="character-gear-slot" style="--item-quality: ${color}" data-gear-slot="${key}" data-character-gear="${index}"
    data-character-slot="${escapeHtml(label)}" aria-label="${escapeHtml(title)}"
    aria-controls="characterItemInspector" aria-expanded="false">
    <span aria-hidden="true">${escapeHtml(initials)}</span>${item.iconUrl ? `<img src="${escapeHtml(item.iconUrl)}" alt="" draggable="false" />` : ""}
  </button>`;
}

function renderGear(character) {
  const equipment = sheet?.equipment || [];
  const seen = new Set();
  const slots = (labels) => labels.map((label) => {
    const key = slotKey(label);
    let index = equipment.findIndex((item, i) => !seen.has(i) && slotKey(item.slotType) === key);
    if (index < 0) index = equipment.findIndex((item, i) => !seen.has(i) && slotKey(item.slot) === key);
    if (index >= 0) seen.add(index);
    return gearSlot(label, index);
  }).join("");
  const left = slots(GEAR_SLOTS.left);
  const right = slots(GEAR_SLOTS.right);
  const weapons = slots(GEAR_SLOTS.weapons);
  const extras = equipment.map((item, i) => seen.has(i) ? "" : gearSlot(item.slot || "Equipment", i)).join("");
  const render = sheet?.media?.renderUrl;

  return `<section class="character-gear" aria-label="Equipped items">
    <h4>Equipment</h4>
    <div class="character-paper-doll">
      <div class="character-gear-column character-gear-left">${left}</div>
      <div class="character-preview">
        ${gameStream ? '<video class="character-live-preview" aria-label="Shared game window" autoplay muted playsinline></video>' : `
          <img data-character-portrait class="character-preview-portrait" src="${escapeHtml(characterPortrait(character))}" alt="" draggable="false"${render ? " hidden" : ""} />
          ${render ? `<img class="character-armory-render" src="${escapeHtml(render)}" alt="${escapeHtml(formatCharacterDisplayName(character))} in the Armory" draggable="false" />` : ""}`}
      </div>
      <div class="character-gear-column character-gear-right">${right}</div>
      <div class="character-gear-row character-weapon-row" role="group" aria-label="Weapons and ammunition">${weapons}</div>
    </div>
    ${extras ? `<div class="character-gear-row character-extra-gear" role="group" aria-label="Additional equipped items">${extras}</div>` : ""}
    ${equipment.length || (!sheet && status) ? "" : `<p class="character-equipment-status">${sheet
      ? unavailable("equipment", sheet.sections) : "Armory equipment is available for Forever characters."}</p>`}
  </section>`;
}

function renderProfile(character) {
  const groups = STAT_GROUPS.map(([group, rows]) => [group, rows.map(([key, label, suffix]) => [
    key === "power" ? sheet?.powerType || label : label, sheet?.stats?.[key], suffix,
  ])]);
  groups.push(["Equipment", [["Equipped Item Level", sheet?.identity?.equippedItemLevel], ["Average Item Level", sheet?.identity?.averageItemLevel]]]);
  const stats = groups.map(([group, rows]) => {
    const entries = rows.filter(([, value]) => Number.isFinite(value));
    return entries.length ? `<section class="character-stat-group"><h5>${group}</h5>${readout(entries)}</section>` : "";
  }).join("");
  const emptyStats = sheet ? unavailable("statistics", sheet.sections) : status ? "" : "Armory attributes are available for Forever characters.";
  return `<div class="character-profile">
    ${renderGear(character)}
    <div class="character-side-panel">
      <section class="character-attributes">
        <h4 id="characterAttributesTitle">Attributes</h4>
        <div class="character-attributes-scroll" role="region" aria-labelledby="characterAttributesTitle"${stats ? ' tabindex="0"' : ""}>
          ${stats || (emptyStats ? `<p>${emptyStats}</p>` : "")}
        </div>
      </section>
      <section id="characterItemInspector" class="character-item-inspector" aria-labelledby="characterItemInspectorTitle" hidden>
        <div class="character-inspector-heading">
          <h4 id="characterItemInspectorTitle">Item Details</h4>
          <button type="button" class="ah-close-btn" data-character-action="close-item" aria-label="Close item details"></button>
        </div>
        <div id="characterItemInspectorBody" class="character-attributes-scroll character-inspector-scroll" tabindex="0"></div>
      </section>
    </div>
  </div>`;
}

function inspectEquipment(panel, button) {
  const item = button ? sheet?.equipment[Number(button.dataset.characterGear)] : null;
  const previous = panel.querySelector('[data-character-gear][aria-expanded="true"]');
  const open = Boolean(item && previous !== button);
  previous?.setAttribute("aria-expanded", "false");
  if (open) button.setAttribute("aria-expanded", "true");
  const attributes = panel.querySelector(".character-attributes");
  attributes.hidden = open;
  const inspector = panel.querySelector("#characterItemInspector");
  inspector.hidden = !open;
  const body = panel.querySelector("#characterItemInspectorBody");
  body.innerHTML = open ? renderArmoryItemDetails(item, button.dataset.characterSlot) : "";
  body.scrollTop = 0;
  if (!button) previous?.focus();
  hideTooltip();
}

function renderProfessions() {
  const { primaries = [], secondaries = [] } = sheet?.professions || {};
  const groups = [["Primary", primaries], ["Secondary", secondaries]];
  if (!primaries.length && !secondaries.length) return `<p>${unavailable("professions", sheet?.sections)}</p>`;
  return groups.filter(([, rows]) => rows.length).map(([type, rows]) => `<section>
    <h4>${type} Professions</h4><ul class="character-section-list">${rows.map((row) => {
      const ranks = row.skillPoints == null ? "" : ` · ${formatNumber.format(row.skillPoints)}${row.maxSkillPoints == null ? "" : `/${formatNumber.format(row.maxSkillPoints)}`}`;
      return `<li><strong>${escapeHtml(row.name)}</strong>${ranks}${row.specialization ? ` · ${escapeHtml(row.specialization)}` : ""}</li>`;
    }).join("")}</ul></section>`).join("");
}

function renderTalents() {
  const groups = sheet?.talents?.groups || [];
  if (!groups.length) return `<p>${unavailable("specializations", sheet?.sections)}</p>`;
  return groups.map((group, i) => `<section>
    <h4>Talent Set ${i + 1}${group.isActive ? " · Active" : ""}</h4>
    <ul class="character-section-list">${group.specializations.map((spec) =>
      `<li><strong>${escapeHtml(spec.name)}</strong> · ${formatNumber.format(spec.spentPoints)} points</li>`).join("")}</ul>
  </section>`).join("");
}

function renderPvp() {
  const pvp = sheet?.pvp;
  if (!pvp) return `<p>${unavailable("pvp", sheet?.sections)}</p>`;
  const battlegrounds = pvp.battlegrounds || [];
  const totals = [["Honorable Kills", pvp.honorableKills], ["Rank", pvp.pvpRank]].filter(([, value]) => Number.isFinite(value));
  if (!totals.length && !battlegrounds.length) return "<p>No PvP statistics published.</p>";
  return `${totals.length ? readout(totals) : ""}
    ${battlegrounds.length ? `<h4>Battlegrounds</h4><ul class="character-section-list">${battlegrounds.map((bg) =>
      `<li><strong>${escapeHtml(bg.name)}</strong> · ${formatNumber.format(bg.played)} played · ${formatNumber.format(bg.won)} won</li>`).join("")}</ul>` : ""}`;
}

function stopGameShare() {
  captureSequence++;
  capturePending = false;
  captureStatus = "";
  gameStream?.getTracks().forEach((track) => track.stop());
  gameStream = null;
}

async function startGameShare() {
  const sequence = ++captureSequence;
  capturePending = true;
  captureStatus = "";
  renderCharacterWindow();
  try {
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: { displaySurface: "window" }, audio: false });
    if (captureSequence !== sequence) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    gameStream = stream;
    stream.getVideoTracks()[0]?.addEventListener("ended", () => {
      if (gameStream !== stream) return;
      stopGameShare();
      renderCharacterWindow();
    }, { once: true });
  } catch (error) {
    if (captureSequence !== sequence) return;
    captureStatus = error?.name === "NotAllowedError" ? "Game window was not shared." : "The game window could not be shared.";
  } finally {
    if (captureSequence === sequence) {
      capturePending = false;
      renderCharacterWindow();
    }
  }
}

function renderCharacterWindow() {
  const character = getActiveCharacter();
  const panel = document.getElementById("characterWindowContent");
  const summary = document.getElementById("characterHeaderSummary");
  const portrait = document.getElementById("characterWindowPortrait");
  const profileIcon = document.getElementById("characterProfileTabIcon");
  const attributesScroll = panel.querySelector(".character-attributes-scroll")?.scrollTop ?? 0;
  portrait.hidden = !character;
  const avatar = character ? sheet?.media?.avatarUrl : null;
  const portraitSource = avatar || (character ? characterPortrait(character) : `${PORTRAIT_TEXTURES}/TEMPORARYPORTRAIT-MALE-HUMAN.PNG`);
  for (const image of [portrait, profileIcon]) {
    image.toggleAttribute("data-armory-avatar", Boolean(avatar));
    if (image.getAttribute("src") !== portraitSource) image.src = portraitSource;
  }
  summary.hidden = !character;

  if (!sheet) currentTab = "profile";
  for (const tab of document.querySelectorAll("[data-character-tab]")) {
    const isProfile = tab.dataset.characterTab === "profile";
    const active = tab.dataset.characterTab === currentTab;
    tab.hidden = !isProfile && !sheet;
    tab.classList.toggle("active", active);
    tab.setAttribute("aria-selected", String(active));
    tab.tabIndex = active ? 0 : -1;
  }
  panel.setAttribute("aria-labelledby", `characterTab-${currentTab}`);
  panel.setAttribute("aria-busy", String(Boolean(request)));
  if (!character) {
    summary.replaceChildren();
    panel.innerHTML = isOAuth()
      ? `<p>Select a character to view their sheet.</p>${action("switch", "Choose Character")}`
      : `<p>Sign in with Battle.net to view your character and Armory equipment.</p>${action("login", "Log In with Battle.net")}`;
  } else {
    const identity = sheet?.identity;
    const title = formatCharacterDisplayName(character);
    const level = identity?.level ?? character.level;
    const labels = [level ? `Level ${level}` : "", identity?.raceName || character.race, identity?.className || character.className]
      .filter(Boolean).join(" ");
    const realm = identity?.ruleset || character.ruleset || character.realmSlug;
    const realmLabels = [getFlavorObj(character.flavor).short, identity?.faction || character.faction, realm].filter(Boolean);
    const renderers = { professions: renderProfessions, talents: renderTalents, pvp: renderPvp };
    const canShare = currentTab === "profile" && typeof navigator.mediaDevices?.getDisplayMedia === "function";
    const shareAction = gameStream ? action("stop-share", "Stop Sharing", "Return to the Armory view.") :
      action("share", capturePending ? "Choose a Window…" : "Share Game Window",
        "Choose your game window to see it live here.\nThe feed is only shown in this browser tab.", capturePending);
    summary.innerHTML = `<div class="character-identity"><h3>${escapeHtml(title)}</h3><p>${escapeHtml(labels)}</p>
      <p class="character-realm">${escapeHtml(realmLabels.join(" · "))}${sheet?.guild?.name ? ` · ${escapeHtml(sheet.guild.name)}` : ""}</p></div>
      <div class="character-actions">${action("switch", "Switch Character")}
        ${needsSignIn ? action("login", "Log In with Battle.net") : armoryAvailable(character) && !request ? action("refresh", "Refresh Armory") : ""}
        ${canShare ? shareAction : ""}</div>`;
    panel.innerHTML = `${status || captureStatus ? `<p class="character-armory-status" role="status">${escapeHtml([status, captureStatus].filter(Boolean).join(" "))}</p>` : ""}
    ${currentTab === "profile" ? renderProfile(character) : `<div class="character-section-scroll">${renderers[currentTab]()}</div>`}`;
  }
  const video = panel.querySelector(".character-live-preview");
  if (video) video.srcObject = gameStream;
  enhanceCharacterPreview(panel.querySelector(".character-preview"));
  const attributes = panel.querySelector(".character-attributes-scroll");
  if (attributes) attributes.scrollTop = attributesScroll;
  panel.querySelectorAll("[data-character-gear]").forEach((button) => {
    bindArmoryItemTooltip(button, sheet.equipment[Number(button.dataset.characterGear)], button.dataset.characterSlot);
  });
  summary.querySelectorAll(".wow-btn").forEach(skinWowButton);
  panel.querySelectorAll(".wow-btn").forEach(skinWowButton);
}

async function loadActiveCharacter() {
  const character = getActiveCharacter();
  request?.abort();
  request = null;
  if (activeKey !== characterKey(character)) stopGameShare();
  activeKey = characterKey(character);
  sheet = null;
  status = "";
  needsSignIn = false;
  if (!armoryAvailable(character)) {
    if (character?.flavor === "forever") status = "A Forever Armory lookup requires the selected character’s first name and surname.";
    renderCharacterWindow();
    return;
  }

  const controller = new AbortController();
  request = controller;
  status = "Loading Armory…";
  renderCharacterWindow();
  const params = new URLSearchParams({ name: character.name, surname: character.surname, region: character.region || state.account.region });
  const result = await apiRequest(`/api/armory/forever/character?${params}`, { signal: controller.signal });
  if (request !== controller) return;
  request = null;
  sheet = result.ok ? result.data?.sheet || null : null;
  needsSignIn = result.status === 401;
  status = needsSignIn ? "Your MarketSync session expired. Sign in with Battle.net to load Armory data."
    : sheet ? "" : result.error || "No Armory profile is available for this character.";
  renderCharacterWindow();
}

function characterKey(character) {
  return JSON.stringify([state.account.user?.id, character?.id, character?.flavor, character?.region, character?.name, character?.surname]);
}

function syncMicroPortrait() {
  const char = getActiveCharacter();
  const image = document.getElementById("characterMicroPortrait");
  const frame = document.getElementById("characterMicroTexture");
  frame.setAttribute("href", char ? EMPTY_BUTTON : DEFAULT_BUTTON);
  image.hidden = !char;
  if (char) image.src = characterPortrait(char);
}

export function closeCharacterWindow() {
  request?.abort();
  request = null;
  stopGameShare();
  const shell = document.getElementById("characterWindowShell");
  const trigger = document.querySelector('[data-action="character"]');
  const containsFocus = shell.contains(document.activeElement);
  shell.hidden = true;
  trigger.setAttribute("aria-expanded", "false");
  if (containsFocus && !isPunished() && state.account.screen === "world") trigger.focus();
}

export function toggleCharacterWindow() {
  if (isPunished() || state.account.screen !== "world") return;
  const shell = document.getElementById("characterWindowShell");
  if (!shell.hidden) {
    closeCharacterWindow();
  } else {
    shell.hidden = false;
    bringToFront("character");
    layoutHUD();
    document.querySelector('[data-action="character"]').setAttribute("aria-expanded", "true");
    void loadActiveCharacter();
    document.getElementById("characterTab-profile").focus();
  }
  playSfx("tab");
}

export function initCharacterWindow() {
  const shell = document.getElementById("characterWindowShell");
  const tabs = document.getElementById("characterTabs");
  makeDraggable("characterDragHandle", "characterWindowShell", "character");
  bindTabKeys(tabs);
  document.getElementById("characterCloseBtn").addEventListener("click", closeCharacterWindow);
  document.getElementById("characterMicroPortrait").addEventListener("error", (event) => fallbackPortrait(event.currentTarget));
  shell.addEventListener("error", (event) => {
    if (event.target.matches("img[data-character-portrait]")) fallbackPortrait(event.target);
    else if (event.target.matches(".character-armory-render")) {
      event.target.hidden = true;
      event.target.previousElementSibling.hidden = false;
    } else if (event.target.matches(".character-gear-slot img")) event.target.hidden = true;
  }, true);
  shell.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !shell.querySelector("#characterItemInspector:not([hidden])")) return;
    event.preventDefault();
    inspectEquipment(shell, null);
  });
  shell.addEventListener("click", (event) => {
    const tab = event.target.closest("[data-character-tab]:not([hidden])");
    if (tab && !isPunished()) {
      currentTab = tab.dataset.characterTab;
      if (currentTab !== "profile") stopGameShare();
      renderCharacterWindow();
      playSfx("click");
      return;
    }
    const button = event.target.closest("[data-character-action], [data-character-gear]");
    if (!button || isPunished()) return;
    if (button.dataset.characterAction === "login") promptLoginModal("Character and Armory");
    else if (button.dataset.characterAction === "switch") {
      closeCharacterWindow();
      openGlueScreen("char-select");
    } else if (button.dataset.characterAction === "refresh") void loadActiveCharacter();
    else if (button.dataset.characterAction === "share") void startGameShare();
    else if (button.dataset.characterAction === "close-item") inspectEquipment(shell, null);
    else if (button.dataset.characterAction === "stop-share") {
      stopGameShare();
      renderCharacterWindow();
    } else if (button.hasAttribute("data-character-gear")) inspectEquipment(shell, button);
  });
  bus.on("account:changed", () => {
    syncMicroPortrait();
    if (shell.hidden) return;
    if (isPunished() || state.account.screen !== "world") closeCharacterWindow();
    else if (characterKey(getActiveCharacter()) !== activeKey) void loadActiveCharacter();
  });
  bus.on("account:screenChanged", (screen) => {
    if (screen !== "world" && !shell.hidden) closeCharacterWindow();
  });
  window.addEventListener("pagehide", () => {
    if (!shell.hidden) closeCharacterWindow();
  });
  syncMicroPortrait();
}
