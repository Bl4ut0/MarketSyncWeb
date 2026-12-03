import { formatCharacterDisplayName } from "@marketsync/shared";
import { apiRequest, getActiveCharacter, isOAuth, promptLoginModal } from "./account.js";
import { enhanceCharacterPreview } from "./character-preview.js";
import { openGlueScreen, resolveCharacterPortrait } from "./glue-screens.js";
import { bringToFront, layoutHUD, makeDraggable } from "./layout.js";
import { bus, getFlavorObj, isPunished, state } from "./state.js";
import { bindArmoryItemTooltip, getArmoryItemQualityColor, hideTooltip, renderArmoryItemDetails } from "./tooltip.js";
import { bindTabKeys, playSfx, skinWowButton } from "./utils.js";
import { t } from "./i18n.js";
import { getActiveLanguage } from "../../src/i18n/core.ts";
import { formatNumber as formatLocaleNumber, localizeFactionName, localizeFlavorShort, localizePartitionLabel } from "../../src/i18n/format.ts";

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
  left: [
    ["Head", "ARMORY_SLOT_HEAD"], ["Neck", "ARMORY_SLOT_NECK"], ["Shoulder", "ARMORY_SLOT_SHOULDER"], ["Back", "ARMORY_SLOT_BACK"],
    ["Chest", "ARMORY_SLOT_CHEST"], ["Shirt", "ARMORY_SLOT_SHIRT"], ["Tabard", "ARMORY_SLOT_TABARD"], ["Wrist", "ARMORY_SLOT_WRIST"],
  ],
  right: [
    ["Hands", "ARMORY_SLOT_HANDS"], ["Waist", "ARMORY_SLOT_WAIST"], ["Legs", "ARMORY_SLOT_LEGS"], ["Feet", "ARMORY_SLOT_FEET"],
    ["Finger 1", "ARMORY_SLOT_FINGER_1"], ["Finger 2", "ARMORY_SLOT_FINGER_2"], ["Trinket 1", "ARMORY_SLOT_TRINKET_1"], ["Trinket 2", "ARMORY_SLOT_TRINKET_2"],
  ],
  weapons: [
    ["Main Hand", "ARMORY_SLOT_MAIN_HAND"], ["Off Hand", "ARMORY_SLOT_OFF_HAND"], ["Ranged", "ARMORY_SLOT_RANGED"], ["Ammo", "ARMORY_SLOT_AMMO"],
  ],
};
const SLOT_ALIASES = new Map([
  ["shoulders", "shoulder"], ["cloak", "back"], ["body", "shirt"], ["wrists", "wrist"],
  ["secondaryhand", "offhand"], ["rangedright", "ranged"], ["relic", "ranged"],
  ["ammunition", "ammo"], ["projectile", "ammo"], ["projectiles", "ammo"],
]);
// Labels are translation keys, resolved with t() at render time.
const STAT_GROUPS = [
  ["CHR_STAT_BASE_STATS", [
    ["health", "CHR_STAT_HEALTH"], ["power", "CHR_STAT_POWER"], ["strength", "CHR_STAT_STRENGTH"], ["agility", "CHR_STAT_AGILITY"],
    ["stamina", "CHR_STAT_STAMINA"], ["intellect", "CHR_STAT_INTELLECT"], ["spirit", "CHR_STAT_SPIRIT"],
  ]],
  ["CHR_STAT_MELEE", [["attackPower", "CHR_STAT_ATTACK_POWER"], ["meleeHit", "CHR_STAT_HIT", "%"], ["meleeCrit", "CHR_STAT_CRIT", "%"], ["meleeHaste", "CHR_STAT_HASTE", "%"]]],
  ["CHR_STAT_RANGED", [["rangedAttackPower", "CHR_STAT_ATTACK_POWER"], ["rangedHit", "CHR_STAT_HIT", "%"], ["rangedCrit", "CHR_STAT_CRIT", "%"], ["rangedHaste", "CHR_STAT_HASTE", "%"]]],
  ["CHR_STAT_SPELL", [["spellPower", "CHR_STAT_SPELL_POWER"], ["spellHealing", "CHR_STAT_HEALING_POWER"], ["spellHit", "CHR_STAT_HIT", "%"],
    ["spellCrit", "CHR_STAT_CRIT", "%"], ["spellHaste", "CHR_STAT_HASTE", "%"]]],
  ["CHR_DEFENSE", [["armor", "CHR_STAT_ARMOR"], ["defense", "CHR_DEFENSE"], ["dodge", "CHR_STAT_DODGE", "%"], ["parry", "CHR_STAT_PARRY", "%"], ["block", "CHR_STAT_BLOCK", "%"]]],
  ["CHR_STAT_RESISTANCES", [["arcaneResistance", "CHR_STAT_ARCANE"], ["fireResistance", "CHR_STAT_FIRE"], ["frostResistance", "CHR_STAT_FROST"],
    ["natureResistance", "CHR_STAT_NATURE"], ["shadowResistance", "CHR_STAT_SHADOW"]]],
  ["CHR_STAT_OTHER", [["mastery", "CHR_STAT_MASTERY", "%"], ["versatility", "CHR_STAT_VERSATILITY"]]],
];
const formatNumber = {
  format: (value) => formatLocaleNumber(value, { maximumFractionDigits: 2 }),
};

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
  return sections?.[section] === "error" ? t("CHR_ARMORY_SECTION_ERROR") : t("CHR_NO_SECTION_DATA");
}

function slotKey(label) {
  const key = String(label ?? "").toLowerCase().replace(/[^a-z0-9]/g, "").replace(/slot$/, "");
  return SLOT_ALIASES.get(key) ?? key;
}

function gearSlot(canonicalKey, label, index) {
  const key = slotKey(canonicalKey);
  const item = index >= 0 ? sheet.equipment[index] : null;
  if (!item) return `<span class="character-gear-slot is-empty" data-gear-slot="${key}" data-wow-tooltip="${escapeHtml(label)}" data-wow-tooltip-detail="${escapeHtml(t("CHR_EMPTY_SLOT"))}"></span>`;
  const name = item.name || t("CHR_ITEM_NUMBER", { id: item.itemId ?? "?" });
  const title = `${label} — ${name}`;
  const color = getArmoryItemQualityColor(item.qualityType ?? item.qualityId ?? item.quality);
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
  const slots = (entries) => entries.map(([canonicalKey, labelKey]) => {
    const key = slotKey(canonicalKey);
    let index = equipment.findIndex((item, i) => !seen.has(i) && slotKey(item.slotType) === key);
    if (index < 0) index = equipment.findIndex((item, i) => !seen.has(i) && slotKey(item.slot) === key);
    if (index >= 0) seen.add(index);
    return gearSlot(canonicalKey, t(labelKey), index);
  }).join("");
  const left = slots(GEAR_SLOTS.left);
  const right = slots(GEAR_SLOTS.right);
  const weapons = slots(GEAR_SLOTS.weapons);
  const extras = equipment.map((item, i) => seen.has(i) ? "" : gearSlot(item.slotType || item.slot || "extra", item.slot || t("CHR_EQUIPMENT"), i)).join("");
  const render = sheet?.media?.renderUrl;

  return `<section class="character-gear" aria-label="${t("CHR_EQUIPPED_ITEMS")}">
    <h4>${t("CHR_EQUIPMENT")}</h4>
    <div class="character-paper-doll">
      <div class="character-gear-column character-gear-left">${left}</div>
      <div class="character-preview">
        ${gameStream ? '<video class="character-live-preview" aria-label="${t("CHR_SHARED_GAME_WINDOW")}" autoplay muted playsinline></video>' : `
          <img data-character-portrait class="character-preview-portrait" src="${escapeHtml(characterPortrait(character))}" alt="" draggable="false"${render ? " hidden" : ""} />
          ${render ? `<img class="character-armory-render" src="${escapeHtml(render)}" alt="${escapeHtml(t("CHR_IN_THE_ARMORY", { name: formatCharacterDisplayName(character) }))}" draggable="false" />` : ""}`}
      </div>
      <div class="character-gear-column character-gear-right">${right}</div>
      <div class="character-gear-row character-weapon-row" role="group" aria-label="${t("CHR_WEAPONS_AND_AMMO")}">${weapons}</div>
    </div>
    ${extras ? `<div class="character-gear-row character-extra-gear" role="group" aria-label="${t("CHR_ADDITIONAL_EQUIPPED_ITEMS")}">${extras}</div>` : ""}
    ${equipment.length || (!sheet && status) ? "" : `<p class="character-equipment-status">${sheet
      ? unavailable("equipment", sheet.sections) : t("CHR_ARMORY_EQUIPMENT_FOREVER_ONLY")}</p>`}
  </section>`;
}

function renderProfile(character) {
  const groups = STAT_GROUPS.map(([group, rows]) => [t(group), rows.map(([key, label, suffix]) => [
    key === "power" ? sheet?.powerType || t(label) : t(label), sheet?.stats?.[key], suffix,
  ])]);
  groups.push([t("CHR_EQUIPMENT"), [[t("CHR_EQUIPPED_ITEM_LEVEL"), sheet?.identity?.equippedItemLevel], [t("CHR_AVERAGE_ITEM_LEVEL"), sheet?.identity?.averageItemLevel]]]);
  const stats = groups.map(([group, rows]) => {
    const entries = rows.filter(([, value]) => Number.isFinite(value));
    return entries.length ? `<section class="character-stat-group"><h5>${group}</h5>${readout(entries)}</section>` : "";
  }).join("");
  const emptyStats = sheet ? unavailable("statistics", sheet.sections) : status ? "" : t("CHR_ARMORY_ATTRIBUTES_FOREVER_ONLY");
  return `<div class="character-profile">
    ${renderGear(character)}
    <div class="character-side-panel">
      <section class="character-attributes">
        <h4 id="characterAttributesTitle">${t("CHR_ATTRIBUTES")}</h4>
        <div class="character-attributes-scroll" role="region" aria-labelledby="characterAttributesTitle"${stats ? ' tabindex="0"' : ""}>
          ${stats || (emptyStats ? `<p>${emptyStats}</p>` : "")}
        </div>
      </section>
      <section id="characterItemInspector" class="character-item-inspector" aria-labelledby="characterItemInspectorTitle" hidden>
        <div class="character-inspector-heading">
          <h4 id="characterItemInspectorTitle">${t("CHR_ITEM_DETAILS")}</h4>
          <button type="button" class="ah-close-btn" data-character-action="close-item" aria-label="${t("CHR_CLOSE_ITEM_DETAILS")}"></button>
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
  const groups = [[t("CHR_PRIMARY_PROFESSIONS"), primaries], [t("CHR_SECONDARY_PROFESSIONS"), secondaries]];
  if (!primaries.length && !secondaries.length) return `<p>${unavailable("professions", sheet?.sections)}</p>`;
  return groups.filter(([, rows]) => rows.length).map(([type, rows]) => `<section>
    <h4>${type}</h4><ul class="character-section-list">${rows.map((row) => {
      const ranks = row.skillPoints == null ? "" : ` · ${formatNumber.format(row.skillPoints)}${row.maxSkillPoints == null ? "" : `/${formatNumber.format(row.maxSkillPoints)}`}`;
      return `<li><strong>${escapeHtml(row.name)}</strong>${ranks}${row.specialization ? ` · ${escapeHtml(row.specialization)}` : ""}</li>`;
    }).join("")}</ul></section>`).join("");
}

function renderTalents() {
  const groups = sheet?.talents?.groups || [];
  if (!groups.length) return `<p>${unavailable("specializations", sheet?.sections)}</p>`;
  return groups.map((group, i) => `<section>
    <h4>${t(group.isActive ? "CHR_TALENT_SET_ACTIVE" : "CHR_TALENT_SET", { number: i + 1 })}</h4>
    <ul class="character-section-list">${group.specializations.map((spec) =>
      `<li><strong>${escapeHtml(spec.name)}</strong> · ${t("CHR_POINTS", { count: formatNumber.format(spec.spentPoints) })}</li>`).join("")}</ul>
  </section>`).join("");
}

function renderPvp() {
  const pvp = sheet?.pvp;
  if (!pvp) return `<p>${unavailable("pvp", sheet?.sections)}</p>`;
  const battlegrounds = pvp.battlegrounds || [];
  const totals = [[t("CHR_HONORABLE_KILLS"), pvp.honorableKills], [t("CHR_RANK"), pvp.pvpRank]].filter(([, value]) => Number.isFinite(value));
  if (!totals.length && !battlegrounds.length) return `<p>${t("CHR_NO_PVP_STATS")}</p>`;
  return `${totals.length ? readout(totals) : ""}
    ${battlegrounds.length ? `<h4>${t("CHR_BATTLEGROUNDS")}</h4><ul class="character-section-list">${battlegrounds.map((bg) =>
      `<li><strong>${escapeHtml(bg.name)}</strong> · ${t("CHR_PLAYED_WON", { played: formatNumber.format(bg.played), won: formatNumber.format(bg.won) })}</li>`).join("")}</ul>` : ""}`;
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
    captureStatus = error?.name === "NotAllowedError" ? t("CHR_GAME_WINDOW_NOT_SHARED") : t("CHR_GAME_WINDOW_FAILED");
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
      ? `<p>${t("CHR_SELECT_CHARACTER_SHEET")}</p>${action("switch", t("CHR_CHOOSE_CHARACTER"))}`
      : `<p>${t("CHR_SIGN_IN_CHARACTER_ARMORY")}</p>${action("login", t("CHR_LOG_IN_BATTLENET"))}`;
  } else {
    const identity = sheet?.identity;
    const title = formatCharacterDisplayName(character);
    const level = identity?.level ?? character.level;
    const labels = [level ? t("CHR_LEVEL", { level }) : "", identity?.raceName || character.race, identity?.className || character.className]
      .filter(Boolean).join(" ");
    const realm = identity?.ruleset || character.ruleset || character.realmSlug;
    const realmLabels = [
      localizeFlavorShort(character.flavor),
      localizeFactionName(identity?.faction || character.faction),
      realm ? localizePartitionLabel(realm) : "",
    ].filter(Boolean);
    const renderers = { professions: renderProfessions, talents: renderTalents, pvp: renderPvp };
    const canShare = currentTab === "profile" && typeof navigator.mediaDevices?.getDisplayMedia === "function";
    const shareAction = gameStream ? action("stop-share", t("CHR_STOP_SHARING"), t("CHR_RETURN_ARMORY_VIEW")) :
      action("share", capturePending ? t("CHR_CHOOSE_WINDOW") : t("CHR_SHARE_GAME_WINDOW"),
        `${t("CHR_SHARE_GAME_WINDOW_DETAIL_1")}\n${t("CHR_SHARE_GAME_WINDOW_DETAIL_2")}`, capturePending);
    summary.innerHTML = `<div class="character-identity"><h3>${escapeHtml(title)}</h3><p>${escapeHtml(labels)}</p>
      <p class="character-realm">${escapeHtml(realmLabels.join(" · "))}${sheet?.guild?.name ? ` · ${escapeHtml(sheet.guild.name)}` : ""}</p></div>
      <div class="character-actions">${action("switch", t("CHR_SWITCH_CHARACTER"))}
        ${needsSignIn ? action("login", t("CHR_LOG_IN_BATTLENET")) : armoryAvailable(character) && !request ? action("refresh", t("CHR_REFRESH_ARMORY")) : ""}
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
    if (character?.flavor === "forever") status = t("CHR_ARMORY_NAME_REQUIRED");
    renderCharacterWindow();
    return;
  }

  const controller = new AbortController();
  request = controller;
  status = t("CHR_LOADING_ARMORY");
  renderCharacterWindow();
  const params = new URLSearchParams({
    name: character.name,
    surname: character.surname,
    region: character.region || state.account.region,
    locale: getActiveLanguage(),
  });
  const result = await apiRequest(`/api/armory/forever/character?${params}`, { signal: controller.signal });
  if (request !== controller) return;
  request = null;
  sheet = result.ok ? result.data?.sheet || null : null;
  needsSignIn = result.status === 401;
  status = needsSignIn ? t("CHR_SESSION_EXPIRED_ARMORY")
    : sheet ? "" : result.error || t("CHR_NO_ARMORY_PROFILE");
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
    if (button.dataset.characterAction === "login") promptLoginModal(t("CHR_CHARACTER_AND_ARMORY"));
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
