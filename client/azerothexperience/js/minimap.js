/* ==========================================================================
   TOP-RIGHT HUD MODULE: Game Flavor Medallion, Live Realm/Playstyle Selector, Addons & Clock
   - Top Minimap header bar = live Realm / Playstyle selector (populated from snapshot partitions)
   - Inner circular map = official Game Flavor logo + popout Flavor Nav Menu
   - Preserves native UI-MINIMAP-BORDER.PNG, addon rim slot, +/- zoom & live clock
   ========================================================================== */
import { isGuest, isOAuth } from "./account.js";
import { DEFAULT_SCENE_BY_FACTION, GAME_FLAVORS, getSceneObj } from "./data.js";
import { FLAVORS, partitionSelectorLabel } from "./live-engine.js";
import { bus, getActivePartitionObj, getFlavorObj, state } from "./state.js";
import { hideTooltip, moveTooltip, showSimpleTooltip } from "./tooltip.js";
import { playSfx } from "./utils.js";
import { t } from "./i18n.js";

function bindLogoFallback(img, fallbackUrl) {
  if (!img || !fallbackUrl) return;
  img.onerror = () => {
    if (img.dataset.fallbackApplied) return;
    img.dataset.fallbackApplied = "1";
    img.src = fallbackUrl;
  };
}

export function renderRealmNavMenu() {
  const fl = getFlavorObj();
  const cfg = FLAVORS[state.flavor] || FLAVORS.forever;
  const activePart = getActivePartitionObj();
  const kindLabel = partitionSelectorLabel(cfg.partitionType);

  document.getElementById("minimapRealmLabel").textContent = activePart.label;
  document.getElementById("realmNavTitle").textContent = t("MSG_SELECT_KIND", { kind: kindLabel });
  document.getElementById("realmNavSub").textContent = `${fl.name} · ${fl.era}`;

  const partitions = state.partitions.length > 0
    ? state.partitions
    : fl.realms.map((r) => ({ key: r.id, label: r.label, entryCount: 0 }));

  const list = document.getElementById("realmNavList");
  list.innerHTML = "";
  partitions.forEach((p) => {
    const btn = document.createElement("button");
    btn.type = "button";
    const isAct = p.key === state.realm;
    btn.className = `realm-nav-item${isAct ? " active" : ""}`;
    btn.setAttribute("role", "menuitemradio");
    btn.setAttribute("aria-checked", isAct ? "true" : "false");
    const countTag = p.entryCount > 0 ? `<span style="font-size:9.5px;color:#9e9684;font-weight:400;">${p.entryCount.toLocaleString()}</span>` : "";
    btn.innerHTML = `<span>${p.label}</span><span style="display:inline-flex;align-items:center;gap:6px;">${countTag}${isAct ? `<span class="fn-check">✓</span>` : ""}</span>`;
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      setRealmMenuOpen(false);
      if (p.key !== state.realm) {
        bus.emit("realm:change", { realmId: p.key, label: p.label });
      } else {
        playSfx("click");
      }
    });
    list.appendChild(btn);
  });
}

export function setRealmMenuOpen(open) {
  state.realmMenuOpen = open;
  document.getElementById("realmNavMenu").hidden = !open;
  document.getElementById("minimapRealmBtn").setAttribute("aria-expanded", open ? "true" : "false");
  if (open) {
    setFlavorMenuOpen(false);
    renderRealmNavMenu();
  }
}

export function renderFlavorNavMenu() {
  const list = document.getElementById("flavorNavList");
  list.innerHTML = "";
  GAME_FLAVORS.forEach((fl) => {
    const btn = document.createElement("button");
    btn.type = "button";
    const isAct = fl.id === state.flavor;
    btn.className = `flavor-nav-item${isAct ? " active" : ""}`;
    btn.setAttribute("role", "menuitemradio");
    btn.setAttribute("aria-checked", isAct ? "true" : "false");
    btn.innerHTML = `
      <span class="fn-ico-wrap"><img class="fn-ico" src="${fl.emblem}" alt="${fl.name}" draggable="false" /></span>
      <div class="fn-meta">
        <div class="fn-name">${fl.name}</div>
        <div class="fn-era">${fl.era}</div>
      </div>
      ${isAct ? `<span class="fn-check">✓</span>` : ""}
    `;
    bindLogoFallback(btn.querySelector("img.fn-ico"), fl.fallbackEmblem);
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      bus.emit("flavor:change", fl.id);
      setFlavorMenuOpen(false);
    });
    list.appendChild(btn);
  });

  syncMinimapFaction();
}

export function setFlavorMenuOpen(open) {
  state.flavorMenuOpen = open;
  document.getElementById("flavorNavMenu").hidden = !open;
  document.getElementById("minimapFlavorBtn").setAttribute("aria-expanded", open ? "true" : "false");
  if (open) {
    if (state.realmMenuOpen) {
      state.realmMenuOpen = false;
      document.getElementById("realmNavMenu").hidden = true;
      document.getElementById("minimapRealmBtn").setAttribute("aria-expanded", "false");
    }
    renderFlavorNavMenu();
  }
}

export function syncMinimapFlavor() {
  const fl = getFlavorObj();
  const emb = document.getElementById("flavorEmblemImg");
  delete emb.dataset.fallbackApplied;
  bindLogoFallback(emb, fl.fallbackEmblem);
  emb.src = fl.emblem;
  emb.alt = fl.name;
  emb.className = `flavor-emblem-img ${fl.fitClass}`;
  renderRealmNavMenu();
  renderFlavorNavMenu();
}

export function syncMinimapFaction() {
  document.querySelectorAll(".fn-fac-btn").forEach((b) => {
    const fac = b.dataset.faction;
    const facScene = getSceneObj(
      state.factionScenes?.[fac] || DEFAULT_SCENE_BY_FACTION[fac],
    );
    b.textContent = facScene.label;
    b.classList.toggle("active", fac === state.faction);
    b.title = t("MSG_TRAVEL_TO", { city: facScene.city });
  });
}

function updateClock() {
  const d = new Date();
  const clockEl = document.getElementById("minimapClock");
  if (clockEl) {
    clockEl.textContent = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  }
}

export function syncMinimapAlertsBadge() {
  const btn = document.getElementById("minimapAlertsBtn");
  const badge = document.getElementById("minimapAlertsBadge");
  if (!btn || !badge) return;
  const oauth = isOAuth();
  const unread = oauth ? Math.max(0, Number(state.account.unreadCount || 0)) : 0;
  btn.classList.toggle("locked", !oauth);
  btn.classList.toggle("has-unread", unread > 0);
  badge.hidden = unread <= 0;
  badge.textContent = unread > 99 ? "99+" : String(unread);
}

export function initMinimap() {
  updateClock();
  setInterval(updateClock, 15000);
  syncMinimapAlertsBadge();

  document.getElementById("minimapRealmBtn").addEventListener("click", (e) => {
    e.stopPropagation();
    playSfx("click");
    setRealmMenuOpen(!state.realmMenuOpen);
  });
  document.getElementById("realmNavMenu").addEventListener("click", (e) => e.stopPropagation());
  document.getElementById("realmSwitchFlavorBtn").addEventListener("click", (e) => {
    e.stopPropagation();
    playSfx("click");
    setFlavorMenuOpen(true);
  });

  document.getElementById("minimapFlavorBtn").addEventListener("click", (e) => {
    e.stopPropagation();
    playSfx("click");
    setFlavorMenuOpen(!state.flavorMenuOpen);
  });
  document.getElementById("flavorNavMenu").addEventListener("click", (e) => e.stopPropagation());

  document.querySelectorAll(".fn-fac-btn").forEach((b) => {
    b.addEventListener("click", () => {
      bus.emit("faction:change", b.dataset.faction);
      setFlavorMenuOpen(false);
    });
  });
  document.getElementById("flavorOpenWorldMapBtn")?.addEventListener("click", (e) => {
    e.stopPropagation();
    playSfx("click");
    setFlavorMenuOpen(false);
    bus.emit("worldMap:open");
  });

  document.getElementById("minimapMsBtn").addEventListener("click", () => bus.emit("spell:cast", "deals"));
  const alertsBtn = document.getElementById("minimapAlertsBtn");
  if (alertsBtn) {
    alertsBtn.addEventListener("click", () => {
      playSfx("click");
      bus.emit("ms:openTab", "alerts");
    });
    alertsBtn.addEventListener("pointerenter", (e) => {
      if (e.pointerType === "touch") return;
      if (isGuest()) {
        showSimpleTooltip(
          t("MSG_MARKET_ALERTS_TITLE"),
          "#ffd100",
          [
            t("MSG_BNET_REQUIRED"),
            t("MSG_ALERTS_GUEST_DESC"),
          ],
          t("MSG_ALERTS_CLICK_GUEST"),
          e,
        );
      } else {
        const activeCount = state.account.activeAlertsCount || state.account.alerts.filter((a) => a.enabled).length;
        const unreadCount = state.account.unreadCount || 0;
        showSimpleTooltip(
          t("MSG_MARKET_ALERTS_TITLE"),
          "#ffd100",
          [
            activeCount === 1
              ? t("MSG_ACTIVE_RULE_ONE", { count: activeCount })
              : t("MSG_ACTIVE_RULE_OTHER", { count: activeCount }),
            unreadCount === 1
              ? t("MSG_UNREAD_ONE", { count: unreadCount })
              : t("MSG_UNREAD_OTHER", { count: unreadCount }),
          ],
          t("MSG_ALERTS_CLICK_HISTORY"),
          e,
        );
      }
    });
    alertsBtn.addEventListener("pointermove", (e) => { if (e.pointerType !== "touch") moveTooltip(e); });
    alertsBtn.addEventListener("pointerleave", hideTooltip);
  }
  document.getElementById("zoomInBtn").addEventListener("click", () => bus.emit("zoom:delta", 0.08));
  document.getElementById("zoomOutBtn").addEventListener("click", () => bus.emit("zoom:delta", -0.08));

  bus.on("account:changed", syncMinimapAlertsBadge);
  bus.on("account:dataUpdated", syncMinimapAlertsBadge);

  bus.on("flavor:changed", syncMinimapFlavor);
  bus.on("snapshot:ready", () => {
    renderRealmNavMenu();
    syncMinimapFaction();
  });
  bus.on("realm:changed", () => {
    renderRealmNavMenu();
    syncMinimapFaction();
  });
  bus.on("faction:changed", syncMinimapFaction);
  bus.on("scene:changed", syncMinimapFaction);
  bus.on("flavorMenu:toggle", () => setFlavorMenuOpen(!state.flavorMenuOpen));
  bus.on("minimapMenus:close", () => {
    setFlavorMenuOpen(false);
    setRealmMenuOpen(false);
  });
}
