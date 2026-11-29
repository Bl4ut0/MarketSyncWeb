/* ==========================================================================
   CLASSIC GLUE SCREENS MODULE:
   1. Login Gate (#glueLoginScreen) — Region selector, Battle.net OAuth & Guest Opt-In
   2. Character Select (#glueCharSelectScreen) — Roster, Stale Badges, Phase 2 Upload Preview
   3. Character Create (#glueCharCreateScreen) — Dynamic Realms, Faction/Race/Class Picker
   ========================================================================== */
import { FLAVORS, formatCharacterDisplayName, isFlavorId } from "@marketsync/shared";
import {
  closeLoginPromptModal,
  createCharacter,
  deleteCharacter,
  enterGuestMode,
  getActiveCharacter,
  getCharacterFactionHall,
  logoutAccount,
  refreshCharacters,
  selectCharacter,
  upgradeWithBattlenet,
} from "./account.js";
import { FACTION_META, GAME_FLAVORS, ICON, TEX } from "./data.js";
import { bus, state } from "./state.js";
import { playSfx } from "./utils.js";

const CLASS_META = {
  Warrior: { color: "#C79C6E", icon: ICON("ClassIcon_Warrior.PNG") },
  Paladin: { color: "#F58CBA", icon: ICON("ClassIcon_Paladin.PNG") },
  Hunter: { color: "#ABD473", icon: ICON("ClassIcon_Hunter.PNG") },
  Rogue: { color: "#FFF569", icon: ICON("ClassIcon_Rogue.PNG") },
  Priest: { color: "#FFFFFF", icon: ICON("ClassIcon_Priest.PNG") },
  Shaman: { color: "#0070DE", icon: ICON("ClassIcon_Shaman.PNG") },
  Mage: { color: "#69CCF0", icon: ICON("ClassIcon_Mage.PNG") },
  Warlock: { color: "#9482C9", icon: ICON("ClassIcon_Warlock.PNG") },
  Druid: { color: "#FF7D0A", icon: ICON("ClassIcon_Druid.PNG") },
  "Death Knight": { color: "#C41F3B", icon: ICON("Spell_Shadow_DeathCoil.PNG") },
  Monk: { color: "#00FF96", icon: ICON("INV_Staff_30.PNG") },
};

const RACE_META = {
  alliance: [
    {
      id: "Human",
      portrait: `${TEX}/CHARACTERFRAME/TEMPORARYPORTRAIT-MALE-HUMAN.PNG`,
      classes: ["Warrior", "Paladin", "Rogue", "Priest", "Mage", "Warlock"],
      blurb: "Stormwind merchants and guild quartermasters command the central Alliance Auction House.",
    },
    {
      id: "Dwarf",
      portrait: `${TEX}/CHARACTERFRAME/TEMPORARYPORTRAIT-MALE-DWARF.PNG`,
      classes: ["Warrior", "Paladin", "Hunter", "Rogue", "Priest"],
      blurb: "Ironforge miners and blacksmiths control heavy metal, stone, and Arcanite Bar throughput.",
    },
    {
      id: "Night Elf",
      portrait: `${TEX}/CHARACTERFRAME/TEMPORARYPORTRAIT-MALE-NIGHTELF.PNG`,
      classes: ["Warrior", "Hunter", "Rogue", "Priest", "Druid"],
      blurb: "Ancient herbalists from Teldrassil and Winterspring tracking Black Lotus and alchemy yields.",
    },
    {
      id: "Gnome",
      portrait: `${TEX}/CHARACTERFRAME/TEMPORARYPORTRAIT-MALE-GNOME.PNG`,
      classes: ["Warrior", "Rogue", "Mage", "Warlock"],
      blurb: "Gnomeregan engineers and enchanters optimizing disenchant arbitrage and gadget crafts.",
    },
  ],
  horde: [
    {
      id: "Orc",
      portrait: `${TEX}/CHARACTERFRAME/TEMPORARYPORTRAIT-MALE-ORC.PNG`,
      classes: ["Warrior", "Hunter", "Rogue", "Shaman", "Warlock"],
      blurb: "Orgrimmar warbands driving raid consumable demand across the Valley of Strength.",
    },
    {
      id: "Undead",
      portrait: `${TEX}/CHARACTERFRAME/TEMPORARYPORTRAIT-MALE-SCOURGE.PNG`,
      classes: ["Warrior", "Rogue", "Priest", "Mage", "Warlock"],
      blurb: "Apothecary alchemists and Plaguebloom gatherers supplying Shadow and Flask markets.",
    },
    {
      id: "Tauren",
      portrait: `${TEX}/CHARACTERFRAME/TEMPORARYPORTRAIT-MALE-TAUREN.PNG`,
      classes: ["Warrior", "Hunter", "Shaman", "Druid"],
      blurb: "Mulgore herbalists and leatherworkers anchoring raw commodity supply chains.",
    },
    {
      id: "Troll",
      portrait: `${TEX}/CHARACTERFRAME/TEMPORARYPORTRAIT-MALE-TROLL.PNG`,
      classes: ["Warrior", "Hunter", "Rogue", "Priest", "Shaman", "Mage"],
      blurb: "Darkspear traders and Booty Bay brokers arbitraging cross-faction listings.",
    },
  ],
};

const FLAVOR_SUMMARIES = {
  forever: {
    maxLevel: 60,
    ahSummary: "Ruleset-based Classic realms (PvP, Normal, Roleplay, RP-PvP) with separate Alliance, Horde & Booty Bay Neutral Auction Houses.",
  },
  classicEra: {
    maxLevel: 60,
    ahSummary: "Per-server 1.15.x Era realms with Alliance, Horde & Neutral AHs. Economy snapshots rely on community addon uploads (Phase 2).",
  },
  anniversary: {
    maxLevel: 70,
    ahSummary: "20th Anniversary progression realms (Nightslayer, Dreamscythe, Maladath, Doomhowl Hardcore) with faction & neutral AHs.",
  },
  classic: {
    maxLevel: 90,
    ahSummary: "Mists of Pandaria Classic progression realms featuring unified Cross-Faction per-realm Auction Houses.",
  },
  retail: {
    maxLevel: 80,
    ahSummary: "Modern Midnight realms featuring region-wide Commodities markets alongside server gear listings.",
  },
};

const UPLOAD_PATH_HINTS = {
  forever: "_classic_era_/WTF/Account/<BNET_ACCOUNT>/SavedVariables/MarketSync.lua",
  classicEra: "_classic_era_/WTF/Account/<BNET_ACCOUNT>/SavedVariables/MarketSync.lua",
  anniversary: "_anniversary_/WTF/Account/<BNET_ACCOUNT>/SavedVariables/MarketSync.lua",
  classic: "_classic_/WTF/Account/<BNET_ACCOUNT>/SavedVariables/MarketSync.lua",
  retail: "_retail_/WTF/Account/<BNET_ACCOUNT>/SavedVariables/MarketSync.lua",
};

let csSelectedId = null;
let csFlavorFilter = "all";
let pendingDeleteChar = null;
let csRefreshNotice = "";

const createDraft = {
  flavor: "forever",
  realmSlug: "pvp",
  customRealm: "",
  faction: "Alliance",
  race: "Human",
  className: "Warrior",
  level: 60,
  name: "",
  surname: "",
  error: "",
  submitting: false,
};

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getFlavorObjSafe(id) {
  return GAME_FLAVORS.find((f) => f.id === id) || GAME_FLAVORS[0];
}

export function getClassColor(className) {
  return CLASS_META[className]?.color || "#ffd100";
}

export function resolveCharacterPortrait(char) {
  if (char?.portrait && (char.portrait.startsWith("http") || char.portrait.startsWith("/"))) {
    return char.portrait;
  }
  const facKey = String(char?.faction || "").toLowerCase() === "horde" ? "horde" : "alliance";
  const races = RACE_META[facKey];
  const raceMatch = races.find((r) => r.id.toLowerCase() === String(char?.race || "").toLowerCase());
  if (raceMatch) return raceMatch.portrait;
  return facKey === "horde" ? FACTION_META.horde.portrait : FACTION_META.alliance.portrait;
}

function getFlavorCaptureStatus(flavorId) {
  const idx = state.datasetIndex;
  if (!idx) return { state: "unknown", label: "" };
  const block = idx.latestLiveByFlavor?.[flavorId] ?? idx.latestByFlavor?.[flavorId] ?? null;
  if (!block) {
    if (flavorId === "classicEra" || flavorId === "anniversary") {
      return { state: "awaiting", label: "Awaiting Upload" };
    }
    return { state: "missing", label: "No Snapshot" };
  }
  const ageSec = Math.max(0, Math.floor(Date.now() / 1000) - block.timestamp);
  if (ageSec > 86400) {
    const days = Math.floor(ageSec / 86400);
    return { state: "stale", label: `Stale (${days}d)` };
  }
  const hrs = Math.floor(ageSec / 3600);
  return { state: "fresh", label: hrs < 1 ? "Live" : `${hrs}h ago` };
}

function getRealmsForFlavor(flavorId) {
  const sharedCfg = FLAVORS[flavorId];
  const uiFl = getFlavorObjSafe(flavorId);
  const out = [];
  const seen = new Set();

  if (sharedCfg?.knownPartitions?.length) {
    for (const kp of sharedCfg.knownPartitions) {
      if (!seen.has(kp.slug)) {
        seen.add(kp.slug);
        out.push({ slug: kp.slug, label: kp.label });
      }
    }
  }
  if (uiFl?.realms?.length) {
    for (const r of uiFl.realms) {
      if (!seen.has(r.id)) {
        seen.add(r.id);
        out.push({ slug: r.id, label: r.label });
      }
    }
  }
  return out;
}

// --------------------------------------------------------------------------
// Screen Navigation & Visibility Synchronization
// --------------------------------------------------------------------------
export function openGlueScreen(screenName) {
  const previous = state.account.screen;
  state.account.screen = screenName;
  syncGlueScreens();
  if (screenName !== previous) bus.emit("account:screenChanged", screenName);
}

export function syncGlueScreens() {
  const loginEl = document.getElementById("glueLoginScreen");
  const csEl = document.getElementById("glueCharSelectScreen");
  const ccEl = document.getElementById("glueCharCreateScreen");

  const screen = state.account.screen;
  const inWorld = screen === "world";

  if (loginEl) loginEl.hidden = screen !== "login";
  if (csEl) csEl.hidden = screen !== "char-select";
  if (ccEl) ccEl.hidden = screen !== "char-create";

  document.body.classList.toggle("glue-active", !inWorld);

  if (screen === "login") renderLoginScreen();
  else if (screen === "char-select") renderCharSelectScreen();
  else if (screen === "char-create") renderCharCreateScreen();
}

// --------------------------------------------------------------------------
// 1. Login Gate Render
// --------------------------------------------------------------------------
function renderLoginScreen() {
  const regionWrap = document.getElementById("glueLoginRegionBtns");
  if (regionWrap) {
    regionWrap.querySelectorAll("[data-bnet-region]").forEach((btn) => {
      const act = btn.dataset.bnetRegion === state.account.region;
      btn.classList.toggle("active", act);
      btn.setAttribute("aria-pressed", act ? "true" : "false");
    });
  }

  const noticeEl = document.getElementById("glueLoginNotice");
  if (noticeEl) {
    let msg = state.account.statusMessage || "";
    if (!msg && state.account.capabilitiesLoaded && !state.account.capabilities.oauth) {
      msg =
        "Running in serverless / unconfigured OAuth mode. Battle.net login requires self-hosted server credentials; Guest Mode is fully active.";
    }
    noticeEl.textContent = msg;
    noticeEl.hidden = !msg;
  }
}

// --------------------------------------------------------------------------
// 2. Character Select Screen Render
// --------------------------------------------------------------------------
function getFilteredRoster() {
  const all = state.account.characters || [];
  if (csFlavorFilter === "all") return all;
  return all.filter((c) => c.flavor === csFlavorFilter);
}

function renderCharSelectScreen() {
  const chars = state.account.characters || [];
  const filtered = getFilteredRoster();

  if (!csSelectedId || !filtered.some((c) => c.id === csSelectedId)) {
    const activePref = filtered.find((c) => c.id === state.account.activeCharacterId);
    csSelectedId = activePref?.id || filtered[0]?.id || chars[0]?.id || null;
  }

  const selected = chars.find((c) => c.id === csSelectedId) || null;
  const hallFaction = selected ? getCharacterFactionHall(selected) : state.faction || "alliance";
  const csBackdrop = document.getElementById("glueCsBackdrop");
  if (csBackdrop) csBackdrop.dataset.glueFaction = hallFaction;

  // Top-left BattleTag & Flavor crest
  const btEl = document.getElementById("glueCsBattleTag");
  if (btEl) {
    const tag = state.account.user?.battletag || "Battle.net Account";
    const reg = String(state.account.user?.region || state.account.region || "us").toUpperCase();
    btEl.textContent = `${tag} · ${reg}`;
  }

  const activeFlavorId = selected?.flavor || state.flavor || "forever";
  const flObj = getFlavorObjSafe(activeFlavorId);
  const crestEl = document.getElementById("glueCsFlavorCrest");
  const flLabelEl = document.getElementById("glueCsFlavorLabel");
  if (crestEl) {
    crestEl.src = flObj.emblem;
    crestEl.onerror = () => {
      if (crestEl.dataset.fbApplied) return;
      crestEl.dataset.fbApplied = "1";
      crestEl.src = flObj.fallbackEmblem;
    };
  }
  if (flLabelEl) flLabelEl.textContent = flObj.name;

  // Center Stage
  const portraitEl = document.getElementById("glueCsPortraitImg");
  const classBadgeEl = document.getElementById("glueCsClassBadge");
  const nameEl = document.getElementById("glueCsCharName");
  const metaEl = document.getElementById("glueCsCharMeta");
  const staleEl = document.getElementById("glueCsStaleBanner");
  const enterBtn = document.getElementById("glueCsEnterWorldBtn");
  const deleteBtn = document.getElementById("glueCsDeleteBtn");
  const returnBtn = document.getElementById("glueCsReturnWorldBtn");

  if (selected) {
    const clsColor = getClassColor(selected.className);
    if (portraitEl) {
      portraitEl.src = resolveCharacterPortrait(selected);
      portraitEl.onerror = () => {
        portraitEl.src = FACTION_META[hallFaction]?.portrait || FACTION_META.alliance.portrait;
      };
    }
    if (classBadgeEl) {
      classBadgeEl.textContent = selected.className || selected.faction || "Adventurer";
      classBadgeEl.style.color = clsColor;
      classBadgeEl.hidden = false;
    }
    if (nameEl) {
      nameEl.textContent = formatCharacterDisplayName(selected);
      nameEl.style.color = "#ffd100";
    }
    if (metaEl) {
      const parts = [];
      if (selected.level) parts.push(`Level ${selected.level}`);
      if (selected.race) parts.push(selected.race);
      if (selected.className) parts.push(selected.className);
      const loc = selected.ruleset || selected.realmSlug || "";
      if (loc) parts.push(loc);
      metaEl.textContent = parts.join(" · ") || getFlavorObjSafe(selected.flavor).name;
    }
    if (staleEl) {
      const cap = getFlavorCaptureStatus(selected.flavor);
      if (csRefreshNotice) {
        staleEl.textContent = csRefreshNotice;
        staleEl.hidden = false;
      } else if (cap.state === "stale" || cap.state === "awaiting" || cap.state === "missing") {
        staleEl.textContent =
          cap.state === "awaiting"
            ? `${getFlavorObjSafe(selected.flavor).short}: Awaiting community addon scan upload (Phase 2).`
            : cap.state === "stale"
              ? `${getFlavorObjSafe(selected.flavor).short} snapshot is ${cap.label} — consider uploading a fresh scan.`
              : `${getFlavorObjSafe(selected.flavor).short} has no live snapshot yet.`;
        staleEl.hidden = false;
      } else {
        staleEl.hidden = true;
      }
    }
    if (enterBtn) enterBtn.disabled = false;
    if (deleteBtn) {
      const canDelete = selected.source === "custom";
      deleteBtn.disabled = !canDelete;
      deleteBtn.title = canDelete
        ? "Delete this custom MarketSync character"
        : "Battle.net synced characters cannot be deleted here";
    }
  } else {
    if (portraitEl) portraitEl.src = FACTION_META.alliance.portrait;
    if (classBadgeEl) classBadgeEl.hidden = true;
    if (nameEl) nameEl.textContent = "No Character Selected";
    if (metaEl) metaEl.textContent = "Create a character on the right panel to enter the Auction Hall.";
    if (staleEl) {
      if (csRefreshNotice) {
        staleEl.textContent = csRefreshNotice;
        staleEl.hidden = false;
      } else {
        staleEl.hidden = true;
      }
    }
    if (enterBtn) enterBtn.disabled = true;
    if (deleteBtn) deleteBtn.disabled = true;
  }

  if (returnBtn) {
    returnBtn.hidden = !getActiveCharacter();
  }

  // Right Roster Filter Bar
  const filterWrap = document.getElementById("glueCsFlavorFilters");
  if (filterWrap) {
    filterWrap.querySelectorAll("[data-cs-filter]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.csFilter === csFlavorFilter);
    });
  }

  // Right Roster List (up to 10 visible slots)
  const listEl = document.getElementById("glueCsRosterList");
  if (listEl) {
    listEl.innerHTML = "";
    if (filtered.length === 0) {
      listEl.innerHTML = `<div class="glue-roster-empty">
        ${chars.length === 0
          ? "No characters linked yet.<br/>Click <b>+ Create New Character</b> below to add one."
          : "No characters in this flavor filter."}
      </div>`;
      return;
    }

    filtered.slice(0, 10).forEach((ch) => {
      const row = document.createElement("button");
      row.type = "button";
      const isSel = ch.id === csSelectedId;
      row.className = `glue-roster-row${isSel ? " selected" : ""}`;
      const cap = getFlavorCaptureStatus(ch.flavor);
      const sourceBadge =
        ch.source === "custom"
          ? `<span class="glue-badge custom">Custom</span>`
          : `<span class="glue-badge bnet">Battle.net</span>`;
      const staleBadge =
        cap.state === "stale" || cap.state === "awaiting"
          ? `<span class="glue-badge warn">${escapeHtml(cap.label)}</span>`
          : "";
      const flShort = getFlavorObjSafe(ch.flavor).short;
      const clsColor = getClassColor(ch.className);
      const levelPart = ch.level ? `Level ${ch.level}` : "Adventurer";
      const raceCls = [ch.race, ch.className].filter(Boolean).join(" ");
      const realmLabel = ch.ruleset || ch.realmSlug || "Default";
      const facLabel = ch.faction || "Alliance";

      row.innerHTML = `
        <div class="glue-row-top">
          <span class="glue-row-name">${escapeHtml(formatCharacterDisplayName(ch))}</span>
          <span class="glue-row-badges">${staleBadge}${sourceBadge}</span>
        </div>
        <div class="glue-row-info" style="color:${clsColor};">${escapeHtml(levelPart)}${raceCls ? ` ${escapeHtml(raceCls)}` : ""}</div>
        <div class="glue-row-loc">${escapeHtml(flShort)} · ${escapeHtml(realmLabel)} · ${escapeHtml(facLabel)}</div>
      `;
      row.addEventListener("click", () => {
        playSfx("click");
        csSelectedId = ch.id;
        renderCharSelectScreen();
      });
      row.addEventListener("dblclick", () => {
        playSfx("coin");
        void selectCharacter(ch.id, { enterWorld: true });
      });
      listEl.appendChild(row);
    });
  }
}

// --------------------------------------------------------------------------
// 3. Character Create Screen Render
// --------------------------------------------------------------------------
function syncCreateDraftDefaultsForFlavor(flavorId) {
  const realms = getRealmsForFlavor(flavorId);
  if (realms.length > 0) {
    if (!realms.some((r) => r.slug === createDraft.realmSlug)) {
      createDraft.realmSlug = realms[0].slug;
    }
  } else {
    createDraft.realmSlug = "__custom__";
  }
  const summary = FLAVOR_SUMMARIES[flavorId] || FLAVOR_SUMMARIES.forever;
  createDraft.level = summary.maxLevel;
}

function getAvailableClassesForRace(raceObj, flavorId) {
  const list = [...raceObj.classes];
  if ((flavorId === "classic" || flavorId === "retail") && !list.includes("Death Knight")) {
    list.push("Death Knight");
  }
  if ((flavorId === "classic" || flavorId === "retail") && !list.includes("Monk")) {
    list.push("Monk");
  }
  return list;
}

function renderCharCreateScreen() {
  const facKey = createDraft.faction === "Horde" ? "horde" : "alliance";
  const backdrop = document.getElementById("glueCcBackdrop");
  if (backdrop) backdrop.dataset.glueFaction = facKey;

  // Flavor select
  const flSel = document.getElementById("glueCcFlavorSelect");
  if (flSel && flSel.options.length === 0) {
    GAME_FLAVORS.forEach((fl) => {
      const opt = document.createElement("option");
      opt.value = fl.id;
      opt.textContent = fl.name;
      flSel.appendChild(opt);
    });
  }
  if (flSel) flSel.value = createDraft.flavor;

  // Realm select
  const realmSel = document.getElementById("glueCcRealmSelect");
  const customWrap = document.getElementById("glueCcRealmCustomWrap");
  const customInp = document.getElementById("glueCcRealmCustomInput");
  const realms = getRealmsForFlavor(createDraft.flavor);
  if (realmSel) {
    realmSel.innerHTML = "";
    realms.forEach((r) => {
      const opt = document.createElement("option");
      opt.value = r.slug;
      opt.textContent = r.label;
      realmSel.appendChild(opt);
    });
    const customOpt = document.createElement("option");
    customOpt.value = "__custom__";
    customOpt.textContent = realms.length ? "Custom Realm / Ruleset..." : "Enter Realm Name...";
    realmSel.appendChild(customOpt);

    if (realms.some((r) => r.slug === createDraft.realmSlug)) {
      realmSel.value = createDraft.realmSlug;
    } else {
      realmSel.value = "__custom__";
    }
  }
  if (customWrap) {
    customWrap.hidden = realmSel?.value !== "__custom__";
  }
  if (customInp && document.activeElement !== customInp) {
    customInp.value = createDraft.customRealm;
  }

  // Faction buttons
  document.getElementById("glueCcFactionAlliance")?.classList.toggle("active", facKey === "alliance");
  document.getElementById("glueCcFactionHorde")?.classList.toggle("active", facKey === "horde");

  // Race Grid
  const races = RACE_META[facKey];
  if (!races.some((r) => r.id === createDraft.race)) {
    createDraft.race = races[0].id;
  }
  const activeRace = races.find((r) => r.id === createDraft.race) || races[0];
  const raceGrid = document.getElementById("glueCcRaceGrid");
  if (raceGrid) {
    raceGrid.innerHTML = "";
    races.forEach((r) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `glue-icon-btn${r.id === activeRace.id ? " active" : ""}`;
      btn.title = r.id;
      btn.innerHTML = `<img src="${r.portrait}" alt="${r.id}" draggable="false" /><span>${r.id}</span>`;
      btn.addEventListener("click", () => {
        playSfx("click");
        createDraft.race = r.id;
        renderCharCreateScreen();
      });
      raceGrid.appendChild(btn);
    });
  }

  // Class Grid
  const availClasses = getAvailableClassesForRace(activeRace, createDraft.flavor);
  if (!availClasses.includes(createDraft.className)) {
    createDraft.className = availClasses[0];
  }
  const classGrid = document.getElementById("glueCcClassGrid");
  if (classGrid) {
    classGrid.innerHTML = "";
    availClasses.forEach((cls) => {
      const meta = CLASS_META[cls] || CLASS_META.Warrior;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `glue-icon-btn${cls === createDraft.className ? " active" : ""}`;
      btn.title = cls;
      btn.innerHTML = `<img src="${meta.icon}" alt="${cls}" draggable="false" /><span style="color:${meta.color}">${cls}</span>`;
      btn.addEventListener("click", () => {
        playSfx("click");
        createDraft.className = cls;
        renderCharCreateScreen();
      });
      classGrid.appendChild(btn);
    });
  }

  // Level input
  const lvlInp = document.getElementById("glueCcLevelInput");
  const maxLvl = FLAVOR_SUMMARIES[createDraft.flavor]?.maxLevel || 60;
  if (lvlInp) {
    lvlInp.max = String(maxLvl);
    if (document.activeElement !== lvlInp) lvlInp.value = String(createDraft.level);
  }

  // Center Preview
  const prevImg = document.getElementById("glueCcPreviewImg");
  if (prevImg) prevImg.src = activeRace.portrait;
  const prevName = document.getElementById("glueCcPreviewName");
  if (prevName) {
    prevName.textContent = formatCharacterDisplayName({
      name: createDraft.name.trim() || "New Adventurer",
      surname: createDraft.surname.trim() || undefined,
    });
    prevName.style.color = getClassColor(createDraft.className);
  }
  const prevMeta = document.getElementById("glueCcPreviewMeta");
  const activeRealmLabel =
    createDraft.realmSlug === "__custom__"
      ? createDraft.customRealm.trim() || "Custom Realm"
      : realms.find((r) => r.slug === createDraft.realmSlug)?.label || createDraft.realmSlug;
  if (prevMeta) {
    prevMeta.textContent = `Level ${createDraft.level} ${createDraft.race} ${createDraft.className} · ${createDraft.faction} · ${activeRealmLabel}`;
  }

  const nameInp = document.getElementById("glueCcNameInput");
  if (nameInp && document.activeElement !== nameInp) nameInp.value = createDraft.name;
  const surnameInp = document.getElementById("glueCcSurnameInput");
  if (surnameInp && document.activeElement !== surnameInp) surnameInp.value = createDraft.surname;

  const errEl = document.getElementById("glueCcError");
  if (errEl) {
    errEl.textContent = createDraft.error || "";
    errEl.hidden = !createDraft.error;
  }

  const acceptBtn = document.getElementById("glueCcAcceptBtn");
  if (acceptBtn) acceptBtn.disabled = createDraft.submitting;

  // Right Info Stack
  const rightCard = document.getElementById("glueCcRightInfo");
  if (rightCard) rightCard.dataset.factionTint = facKey;

  const flSumEl = document.getElementById("glueCcFlavorSummary");
  if (flSumEl) {
    const flObj = getFlavorObjSafe(createDraft.flavor);
    const sum = FLAVOR_SUMMARIES[createDraft.flavor] || FLAVOR_SUMMARIES.forever;
    flSumEl.innerHTML = `
      <div class="glue-info-title">${escapeHtml(flObj.name)}</div>
      <div class="glue-info-sub">${escapeHtml(flObj.era)} · Level Cap ${sum.maxLevel}</div>
      <p class="glue-info-body">${escapeHtml(sum.ahSummary)}</p>
    `;
  }

  const rcEl = document.getElementById("glueCcRaceClassInfo");
  if (rcEl) {
    const clsColor = getClassColor(createDraft.className);
    rcEl.innerHTML = `
      <div class="glue-info-title" style="color:${clsColor}">${escapeHtml(createDraft.race)} ${escapeHtml(createDraft.className)}</div>
      <div class="glue-info-sub">${escapeHtml(createDraft.faction)} · ${escapeHtml(activeRealmLabel)}</div>
      <p class="glue-info-body">${escapeHtml(activeRace.blurb)}</p>
    `;
  }
}

// --------------------------------------------------------------------------
// Phase 2 Upload Scan Preview Modal + Auth Prompt + Delete Confirm
// --------------------------------------------------------------------------
function openUploadModal() {
  const modal = document.getElementById("glueUploadModal");
  if (!modal) return;
  const activeChar = state.account.characters.find((c) => c.id === csSelectedId) || getActiveCharacter();
  const fl = activeChar?.flavor || state.flavor || "forever";
  const pathEl = document.getElementById("glueUploadPathHint");
  if (pathEl) pathEl.textContent = UPLOAD_PATH_HINTS[fl] || UPLOAD_PATH_HINTS.forever;
  const statusEl = document.getElementById("glueUploadPreviewStatus");
  if (statusEl) {
    statusEl.textContent = "Confirm consent above, then drop or browse your MarketSync.lua file to inspect it locally.";
    statusEl.className = "glue-upload-status";
  }
  modal.hidden = false;
}

function handleUploadPreviewFile(file) {
  const statusEl = document.getElementById("glueUploadPreviewStatus");
  const consent = document.getElementById("glueUploadConsentCheck")?.checked;
  if (!statusEl) return;
  if (!consent) {
    statusEl.textContent = "Please check the Privacy & Crowd Consensus Consent box before previewing a scan file.";
    statusEl.className = "glue-upload-status warn";
    return;
  }
  if (!file) return;
  const sizeKb = (file.size / 1024).toFixed(1);
  const looksLua = /\.lua$/i.test(file.name);
  statusEl.className = `glue-upload-status ${looksLua ? "ok" : "warn"}`;
  statusEl.textContent = looksLua
    ? `Validated "${file.name}" (${sizeKb} KB). Phase 2 R2 crowd-verified upload pipeline is ready for activation — no data left your device.`
    : `Selected "${file.name}" (${sizeKb} KB). Expected a WoW SavedVariables .lua file (e.g. MarketSync.lua).`;
}

// --------------------------------------------------------------------------
// Initialization & Event Wiring
// --------------------------------------------------------------------------
export function initGlueScreens() {
  // Login Gate controls
  document.getElementById("glueLoginRegionBtns")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-bnet-region]");
    if (!btn) return;
    playSfx("click");
    state.account.region = btn.dataset.bnetRegion;
    renderLoginScreen();
  });

  document.getElementById("glueBnetLoginBtn")?.addEventListener("click", () => {
    playSfx("coin");
    upgradeWithBattlenet(state.account.region);
  });

  document.getElementById("glueGuestBtn")?.addEventListener("click", () => {
    playSfx("tab");
    enterGuestMode();
  });

  // Character Select controls
  document.getElementById("glueCsFlavorFilters")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-cs-filter]");
    if (!btn) return;
    playSfx("click");
    csFlavorFilter = btn.dataset.csFilter || "all";
    renderCharSelectScreen();
  });

  document.getElementById("glueCsEnterWorldBtn")?.addEventListener("click", () => {
    if (!csSelectedId) return;
    playSfx("coin");
    void selectCharacter(csSelectedId, { enterWorld: true });
  });

  document.getElementById("glueCsCreateBtn")?.addEventListener("click", () => {
    playSfx("click");
    createDraft.flavor = isFlavorId(state.flavor) ? state.flavor : "forever";
    createDraft.name = "";
    createDraft.surname = "";
    createDraft.error = "";
    syncCreateDraftDefaultsForFlavor(createDraft.flavor);
    openGlueScreen("char-create");
  });

  document.getElementById("glueCsRefreshBtn")?.addEventListener("click", async () => {
    const btn = document.getElementById("glueCsRefreshBtn");
    if (!btn || btn.disabled) return;
    playSfx("click");
    btn.disabled = true;
    btn.textContent = "Refreshing...";
    csRefreshNotice = "";
    const res = await refreshCharacters();
    btn.disabled = false;
    btn.textContent = "Refresh";
    if (!res.ok) {
      csRefreshNotice = res.error || "Could not refresh Battle.net characters.";
    } else {
      csRefreshNotice = `Synced ${res.characters.length} character${res.characters.length === 1 ? "" : "s"} from Battle.net.`;
      setTimeout(() => {
        if (csRefreshNotice.startsWith("Synced ")) {
          csRefreshNotice = "";
          if (state.account.screen === "char-select") renderCharSelectScreen();
        }
      }, 4000);
    }
    renderCharSelectScreen();
  });

  document.getElementById("glueCsReturnWorldBtn")?.addEventListener("click", () => {
    playSfx("tab");
    openGlueScreen("world");
  });

  document.getElementById("glueCsLogoutBtn")?.addEventListener("click", () => {
    playSfx("tab");
    void logoutAccount();
  });

  document.getElementById("glueCsDeleteBtn")?.addEventListener("click", () => {
    const sel = state.account.characters.find((c) => c.id === csSelectedId);
    if (!sel || sel.source !== "custom") return;
    playSfx("click");
    pendingDeleteChar = sel;
    const nameEl = document.getElementById("glueDeleteCharName");
    if (nameEl) nameEl.textContent = formatCharacterDisplayName(sel);
    document.getElementById("glueDeleteCharModal").hidden = false;
  });

  document.getElementById("glueDeleteCharCancelBtn")?.addEventListener("click", () => {
    pendingDeleteChar = null;
    document.getElementById("glueDeleteCharModal").hidden = true;
  });

  document.getElementById("glueDeleteCharConfirmBtn")?.addEventListener("click", async () => {
    if (!pendingDeleteChar) return;
    const targetId = pendingDeleteChar.id;
    pendingDeleteChar = null;
    document.getElementById("glueDeleteCharModal").hidden = true;
    playSfx("click");
    await deleteCharacter(targetId);
    renderCharSelectScreen();
  });

  // Upload Scan Preview Modal
  document.getElementById("glueCsUploadBtn")?.addEventListener("click", () => {
    playSfx("click");
    openUploadModal();
  });
  const closeUpload = () => {
    document.getElementById("glueUploadModal").hidden = true;
  };
  document.getElementById("glueUploadCloseBtn")?.addEventListener("click", closeUpload);
  document.getElementById("glueUploadCancelBtn")?.addEventListener("click", closeUpload);

  const dropZone = document.getElementById("glueUploadDropZone");
  const fileInp = document.getElementById("glueUploadFileInput");
  if (dropZone && fileInp) {
    dropZone.addEventListener("click", () => fileInp.click());
    dropZone.addEventListener("dragover", (e) => {
      e.preventDefault();
      dropZone.classList.add("drag-over");
    });
    dropZone.addEventListener("dragleave", () => dropZone.classList.remove("drag-over"));
    dropZone.addEventListener("drop", (e) => {
      e.preventDefault();
      dropZone.classList.remove("drag-over");
      const file = e.dataTransfer?.files?.[0];
      if (file) handleUploadPreviewFile(file);
    });
    fileInp.addEventListener("change", () => {
      const file = fileInp.files?.[0];
      if (file) handleUploadPreviewFile(file);
      fileInp.value = "";
    });
  }

  // Character Create controls
  document.getElementById("glueCcFlavorSelect")?.addEventListener("change", (e) => {
    createDraft.flavor = e.target.value;
    createDraft.error = "";
    syncCreateDraftDefaultsForFlavor(createDraft.flavor);
    playSfx("click");
    renderCharCreateScreen();
  });

  document.getElementById("glueCcRealmSelect")?.addEventListener("change", (e) => {
    createDraft.realmSlug = e.target.value;
    playSfx("click");
    renderCharCreateScreen();
  });

  document.getElementById("glueCcRealmCustomInput")?.addEventListener("input", (e) => {
    createDraft.customRealm = e.target.value;
    renderCharCreateScreen();
  });

  document.getElementById("glueCcFactionAlliance")?.addEventListener("click", () => {
    createDraft.faction = "Alliance";
    playSfx("click");
    renderCharCreateScreen();
  });

  document.getElementById("glueCcFactionHorde")?.addEventListener("click", () => {
    createDraft.faction = "Horde";
    playSfx("click");
    renderCharCreateScreen();
  });

  document.getElementById("glueCcLevelInput")?.addEventListener("input", (e) => {
    const maxLvl = FLAVOR_SUMMARIES[createDraft.flavor]?.maxLevel || 60;
    const v = parseInt(e.target.value, 10);
    createDraft.level = Number.isFinite(v) ? Math.max(1, Math.min(maxLvl, v)) : 1;
    renderCharCreateScreen();
  });

  const updateCcNamePreview = () => {
    const prevName = document.getElementById("glueCcPreviewName");
    if (prevName) {
      prevName.textContent = formatCharacterDisplayName({
        name: createDraft.name.trim() || "New Adventurer",
        surname: createDraft.surname.trim() || undefined,
      });
    }
  };

  document.getElementById("glueCcNameInput")?.addEventListener("input", (e) => {
    createDraft.name = e.target.value;
    createDraft.error = "";
    updateCcNamePreview();
  });

  document.getElementById("glueCcSurnameInput")?.addEventListener("input", (e) => {
    createDraft.surname = e.target.value;
    createDraft.error = "";
    updateCcNamePreview();
  });

  document.getElementById("glueCcBackBtn")?.addEventListener("click", () => {
    playSfx("tab");
    openGlueScreen("char-select");
  });

  document.getElementById("glueCcAcceptBtn")?.addEventListener("click", async () => {
    const trimmedName = createDraft.name.trim();
    const trimmedSurname = createDraft.surname.trim();
    if (trimmedName.length < 2 || trimmedName.length > 16) {
      createDraft.error = "Character name must be 2–16 characters.";
      renderCharCreateScreen();
      return;
    }
    if (trimmedSurname && (trimmedSurname.length < 2 || trimmedSurname.length > 16)) {
      createDraft.error = "Optional surname must be 2–16 characters.";
      renderCharCreateScreen();
      return;
    }
    const rawRealm =
      createDraft.realmSlug === "__custom__"
        ? createDraft.customRealm.trim().toLowerCase().replace(/\s+/g, "-")
        : createDraft.realmSlug;
    if (!rawRealm) {
      createDraft.error = "Select or enter a Realm / Ruleset.";
      renderCharCreateScreen();
      return;
    }

    const facKey = createDraft.faction === "Horde" ? "horde" : "alliance";
    const raceMeta = RACE_META[facKey].find((r) => r.id === createDraft.race) || RACE_META[facKey][0];
    createDraft.submitting = true;
    createDraft.error = "";
    renderCharCreateScreen();

    const res = await createCharacter({
      name: trimmedName,
      ...(trimmedSurname ? { surname: trimmedSurname } : {}),
      flavor: createDraft.flavor,
      realmSlug: rawRealm,
      ruleset: createDraft.flavor === "forever" ? rawRealm : undefined,
      faction: createDraft.faction,
      race: createDraft.race,
      className: createDraft.className,
      level: createDraft.level,
      portrait: raceMeta.portrait,
    });

    createDraft.submitting = false;
    if (!res.ok) {
      createDraft.error = res.error || "Could not create character.";
      renderCharCreateScreen();
      return;
    }

    playSfx("coin");
    csSelectedId = res.character.id;
    openGlueScreen("char-select");
  });

  // Guest Login Prompt Modal
  document.getElementById("glueAuthPromptLoginBtn")?.addEventListener("click", () => {
    closeLoginPromptModal();
    playSfx("coin");
    if (state.account.capabilitiesLoaded && !state.account.capabilities.oauth) {
      openGlueScreen("login");
      return;
    }
    upgradeWithBattlenet(state.account.region);
  });

  document.getElementById("glueAuthPromptCancelBtn")?.addEventListener("click", () => {
    playSfx("click");
    closeLoginPromptModal();
  });

  // Bus Hooks
  bus.on("account:changed", syncGlueScreens);
  bus.on("dataset:ready", () => {
    if (state.account.screen === "char-select") renderCharSelectScreen();
  });
  bus.on("snapshot:ready", () => {
    if (state.account.screen === "char-select") renderCharSelectScreen();
  });
  bus.on("auth:promptLogin", (featureLabel) => {
    const featEl = document.getElementById("glueAuthPromptFeature");
    if (featEl) {
      featEl.textContent = featureLabel || "this feature";
    }
    const modal = document.getElementById("glueAuthPromptModal");
    if (modal) modal.hidden = false;
  });
  bus.on("auth:closePromptLogin", () => {
    const modal = document.getElementById("glueAuthPromptModal");
    if (modal) modal.hidden = true;
  });

  syncGlueScreens();
}
