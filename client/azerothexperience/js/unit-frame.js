/* ==========================================================================
   TOP-LEFT HUD MODULE: Classic Auctioneer Unit Frame, Live Sync & Faction Buffs
   ========================================================================== */
import { formatCharacterDisplayName } from "@marketsync/shared";
import {
  getActiveCharacter,
  isOAuth,
  logoutAccount,
} from "./account.js";
import { DEFAULT_SCENE_BY_FACTION, getSceneObj } from "./data.js";
import {
  getClassColor,
  openGlueScreen,
  resolveCharacterPortrait,
} from "./glue-screens.js";
import { formatCaptureFreshness, marketLabel } from "./live-engine.js";
import { bus, getActiveHallMeta, state } from "./state.js";
import { playSfx } from "./utils.js";
import { t } from "./i18n.js";

export function syncUnitFrameAccount() {
  const hall = getActiveHallMeta();
  const portraitEl = document.getElementById("hudPortraitImg");
  const nameEl = document.getElementById("unitAuctioneerName");
  const lvlEl = document.getElementById("unitLevelBadge");
  const loginBtn = document.getElementById("hudLoginBtn");
  const charsBtn = document.getElementById("hudCharsBtn");
  const logoutBtn = document.getElementById("hudLogoutBtn");
  const badgeEl = document.getElementById("hudAccountBadge");

  const oauth = isOAuth();
  const activeChar = oauth ? getActiveCharacter() : null;

  if (portraitEl) {
    if (activeChar) {
      portraitEl.src = resolveCharacterPortrait(activeChar);
      portraitEl.onerror = () => {
        portraitEl.src = hall.portrait;
      };
    } else {
      portraitEl.onerror = null;
      portraitEl.src = hall.portrait;
    }
  }

  if (lvlEl) {
    lvlEl.textContent = oauth ? String(activeChar?.level || 60) : "?";
  }

  if (nameEl) {
    if (activeChar) {
      const displayName = formatCharacterDisplayName(activeChar);
      nameEl.textContent = displayName;
      nameEl.style.color = getClassColor(activeChar.className);
      nameEl.title = t("MSG_CHAR_TITLE", {
        name: displayName,
        level: activeChar.level || 60,
        details: [activeChar.race, activeChar.className].filter(Boolean).join(" "),
        account: state.account.user?.battletag || "Battle.net",
      });
    } else if (oauth) {
      nameEl.textContent = state.account.user?.battletag || t("MSG_ADVENTURER");
      nameEl.style.color = "#ffd100";
      nameEl.title = t("MSG_SELECT_OR_CREATE_CHAR");
    } else {
      nameEl.textContent = t("MSG_GUEST_TRAVELER");
      nameEl.style.color = "#d8c796";
      nameEl.title = t("MSG_GUEST_MODE_TITLE");
    }
  }

  if (loginBtn) loginBtn.hidden = oauth;
  if (charsBtn) charsBtn.hidden = !oauth;
  if (logoutBtn) logoutBtn.hidden = !oauth;
  if (badgeEl) {
    badgeEl.hidden = oauth;
    badgeEl.textContent = t("MSG_GUEST");
  }
}

export function syncUnitFrameFaction() {
  syncUnitFrameAccount();

  document.querySelectorAll(".buff-icon").forEach((b) => {
    const fac = b.dataset.faction;
    const facScene = getSceneObj(
      state.factionScenes?.[fac] || DEFAULT_SCENE_BY_FACTION[fac],
    );
    b.classList.toggle("active", fac === state.faction);
    const tagEl = b.querySelector(".buff-tag");
    if (tagEl && facScene?.shortTag) {
      tagEl.textContent = facScene.shortTag;
    }
    b.title = t("MSG_TRAVEL_TO", { city: facScene.city });
  });
}

export function updateUnitFrameStats() {
  const syncEl = document.getElementById("hudSyncText");
  const countEl = document.getElementById("hudCountText");
  if (syncEl) {
    if (state.snapshotLoading) {
      syncEl.textContent = t("MSG_LOADING_SNAPSHOT");
    } else if (state.snapshotError) {
      syncEl.textContent = t("MSG_SNAPSHOT_OFFLINE");
    } else {
      syncEl.textContent = formatCaptureFreshness(state.activeBlockMeta?.timestamp);
    }
  }
  if (countEl) {
    const totalAll = Object.values(state.categoryCounts || {}).reduce((acc, v) => acc + v, 0);
    // Avoid double-counting subcategories (keys containing ':')
    let uniqueTotal = 0;
    for (const [k, v] of Object.entries(state.categoryCounts || {})) {
      if (!k.includes(":")) uniqueTotal += v;
    }
    const displayCount = uniqueTotal || state.totalCount || totalAll;
    if (state.snapshotLoading) {
      countEl.textContent = t("MSG_INDEXING_MARKET");
    } else if (displayCount > 0) {
      countEl.textContent = t("MSG_ITEMS_COUNT", { count: displayCount.toLocaleString(), market: marketLabel(state.market).replace(" AH", "") });
    } else {
      countEl.textContent = t("MSG_ITEMS_COUNT", { count: 0, market: marketLabel(state.market).replace(" AH", "") });
    }
  }
}

export function initUnitFrame() {
  syncUnitFrameFaction();
  updateUnitFrameStats();

  document.querySelectorAll(".buff-icon").forEach((b) => {
    b.addEventListener("click", () => bus.emit("faction:change", b.dataset.faction));
  });

  document.getElementById("hudLoginBtn")?.addEventListener("click", () => {
    playSfx("click");
    openGlueScreen("login");
  });
  document.getElementById("hudCharsBtn")?.addEventListener("click", () => {
    playSfx("click");
    openGlueScreen("char-select");
  });
  document.getElementById("hudLogoutBtn")?.addEventListener("click", () => {
    playSfx("tab");
    void logoutAccount();
  });

  bus.on("account:changed", syncUnitFrameAccount);
  bus.on("faction:changed", syncUnitFrameFaction);
  bus.on("scene:changed", syncUnitFrameFaction);
  bus.on("snapshot:loading", updateUnitFrameStats);
  bus.on("snapshot:error", updateUnitFrameStats);
  bus.on("snapshot:ready", () => {
    syncUnitFrameFaction();
    updateUnitFrameStats();
  });
  bus.on("auctions:updated", updateUnitFrameStats);
}
