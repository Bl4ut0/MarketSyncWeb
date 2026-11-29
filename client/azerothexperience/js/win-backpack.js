/* ==========================================================================
   WINDOW 4 MODULE: Draggable Touch-Capable Multi-Bag System (All 5 Bags Openable)
   - All 5 Action Bar bags can be opened simultaneously & dragged independently
   - Authentic Blizzard ContainerFrame artwork for 14 / 16 / 20-slot bags
   - Desktop Mouse Drag + Mobile Touch Drag: move items between ANY open bags or Action Bar bag slots
   - Tap = Search AH | Right-Click / Long-Press (420ms) = Prep Auction | Shift-Click = Remove
   ========================================================================== */
import {
  isGuest,
  isOAuth,
  promptLoginModal,
  scheduleCloudPreferencesSync,
} from "./account.js";
import { GM_ITEM, QUALITY_COLOR, resolveBagIconSrc } from "./data.js";
import { addChatMessage } from "./chat.js";
import {
  bringElementToFront,
  layoutHUD,
  makeElementDraggable,
  syncWindowVisibility,
} from "./layout.js";
import { resolveItemIconSrc } from "./live-engine.js";
import { BAG_KEYS, bus, findLoadedItemByName, isAdminUser, isPunished, state } from "./state.js";
import { hideTooltip, moveTooltip, showItemTooltip, showSimpleTooltip } from "./tooltip.js";
import { formatMoneyHTML, playSfx } from "./utils.js";

// The item currently being dragged (mouse HTML5 drag or touch pointer drag).
let dragSource = null;

// Cached DOM nodes per bag key so all 5 bag windows update independently
const bagNodes = new Map();

function clearAllDropHighlights() {
  document.querySelectorAll(".bag-cell.drop-target, .bag-slot-btn.drop-target").forEach((el) => {
    el.classList.remove("drop-target");
  });
}

function updateAllBagBarCounts() {
  const guest = isGuest();
  BAG_KEYS.forEach((key) => {
    const bag = state.bags[key];
    const badge = document.querySelector(`[data-bag-count="${key}"]`);
    const slotBtn = document.querySelector(`.bag-slot-btn[data-bag="${key}"]`);
    const locked = key !== "backpack" && guest;
    if (slotBtn && bag) {
      slotBtn.classList.toggle("locked", locked);
      slotBtn.setAttribute("aria-disabled", locked ? "true" : "false");
      slotBtn.title = locked
        ? "Log in with Battle.net to unlock custom bag slots"
        : key === "backpack"
          ? "Backpack [B] — Click to open or drop items here"
          : `${bag.label} (${bag.slots} Slots) — Click to open or drop items here`;
    }
    if (!bag || !badge) return;
    badge.classList.remove("full-flash");
    badge.hidden = locked;
    badge.textContent = `${bag.items.length}/${bag.slots}`;
  });
}

function flashBagFull(bagKey) {
  const bag = state.bags[bagKey] || state.bags.backpack;
  const badge = document.querySelector(`[data-bag-count="${bagKey}"]`) || document.getElementById("bagFreeCount");
  if (badge) {
    badge.textContent = "Full";
    badge.classList.add("full-flash");
    setTimeout(updateAllBagBarCounts, 1200);
  }
  addChatMessage(`${bag.label} is full (${bag.slots}/${bag.slots}).`, "info");
}

export function renderBackpackMoney() {
  const nodes = bagNodes.get("backpack");
  if (nodes?.moneyEl) nodes.moneyEl.innerHTML = formatMoneyHTML(state.playerCopper);
}

function pickTargetBagKey() {
  if (isGuest()) return "backpack";
  if (state.bags[state.activeBag] && state.openBags[state.activeBag]) {
    return state.activeBag;
  }
  const openKey = BAG_KEYS.find((k) => state.openBags[k]);
  return openKey || "backpack";
}

// Adds a live Auction House or All-Game Catalog item to the target/active bag.
// Each item appears once per bag; a full bag flashes "Full" on its badge.
export function addToActiveBag(listing, explicitBagKey = null) {
  if (isPunished()) return false;
  const bagKey = explicitBagKey && state.bags[explicitBagKey] ? explicitBagKey : pickTargetBagKey();
  if (bagKey !== "backpack" && isGuest()) {
    addChatMessage("Log in with Battle.net to unlock custom bag slots.", "info");
    promptLoginModal("Custom Bag Slots (Bags 1–4)");
    return false;
  }
  const bag = state.bags[bagKey];
  if (bag.items.some((i) => i.name === listing.name)) {
    addChatMessage(`${bag.label} already contains <span style="color:${QUALITY_COLOR[listing.quality] || "#fff"}">[${listing.name}]</span>.`, "info");
    return false;
  }
  if (bag.items.length >= bag.slots) {
    flashBagFull(bagKey);
    return false;
  }
  bag.items.push({
    name: listing.name,
    itemId: listing.itemId,
    itemKey: listing.itemKey,
    qty: 1,
    icon: listing.icon,
    iconUrl: listing.iconUrl,
    quality: listing.quality,
    minPrice: listing.minPrice,
    maxPrice: listing.maxPrice,
    totalQty: listing.totalQty,
    listings: listing.listings,
    category: listing.category,
    subCategory: listing.subCategory,
  });
  state.activeBag = bagKey;
  state.openBags[bagKey] = true;
  const nodes = bagNodes.get(bagKey);
  if (nodes?.shell) bringElementToFront(nodes.shell);
  playSfx("coin");
  addChatMessage(`Added <span style="color:${QUALITY_COLOR[listing.quality] || "#fff"}">[${listing.name}]</span> to ${bag.label}.`, "info");
  if (isOAuth()) scheduleCloudPreferencesSync();
  bus.emit("bag:changed");
  syncWindowVisibility();
  return true;
}

function removeFromBag(bagKey, bagItem) {
  const bag = state.bags[bagKey];
  if (!bag) return;
  const idx = bag.items.indexOf(bagItem);
  if (idx >= 0) {
    bag.items.splice(idx, 1);
    addChatMessage(`Removed [${bagItem.name}] from ${bag.label}.`, "info");
    if (isOAuth()) scheduleCloudPreferencesSync();
  }
  renderBag(bagKey);
  updateAllBagBarCounts();
}

export function renderBag(bagKey) {
  const bag = state.bags[bagKey];
  const nodes = bagNodes.get(bagKey);
  if (!bag || !nodes) return;

  const {
    shell,
    grid,
    emblemImg,
    titleEl,
    dragHandle,
    closeBtn,
    bgSvg,
    bgImage,
  } = nodes;

  shell.style.height = `${bag.height}px`;
  shell.setAttribute("aria-label", bag.label);
  grid.style.top = `${bag.gridTop}px`;
  if (bgSvg) bgSvg.setAttribute("viewBox", `65 1 191 ${bag.height}`);
  if (bgImage) bgImage.setAttribute("href", bag.bgTexture);
  if (titleEl) titleEl.textContent = bag.label;
  if (dragHandle) dragHandle.title = `Drag to move ${bag.label}`;
  if (closeBtn) {
    closeBtn.title = `Close ${bag.label}`;
    closeBtn.setAttribute("aria-label", `Close ${bag.label}`);
  }
  if (emblemImg) {
    emblemImg.src = resolveBagIconSrc(bagKey, state.bagIcons?.[bagKey], bag.defaultIcon);
  }

  grid.innerHTML = "";

  for (let s = 0; s < (bag.leadingSpacers || 0); s++) {
    const sp = document.createElement("div");
    sp.className = "bag-cell-spacer";
    sp.setAttribute("aria-hidden", "true");
    grid.appendChild(sp);
  }

  for (let i = 0; i < bag.slots; i++) {
    const bagItem = bag.items[i];
    const cell = document.createElement("button");
    cell.type = "button";
    cell.className = `bag-cell${bagItem ? "" : " empty"}`;
    cell.dataset.bag = bagKey;
    cell.dataset.slotIndex = String(i);

    if (bagItem) {
      const icoSrc = resolveItemIconSrc(bagItem);
      cell.innerHTML = `
        <img src="${icoSrc}" alt="${bagItem.name}" draggable="false" />
        ${bagItem.qty > 1 ? `<span class="bag-cell-qty">${bagItem.qty}</span>` : ""}
      `;

      if (bagItem.itemKey === GM_ITEM.itemKey) {
        cell.dataset.wowTooltip = GM_ITEM.name;
        cell.dataset.wowTooltipColor = QUALITY_COLOR[GM_ITEM.quality];
        cell.dataset.wowTooltipDetail = "Unique\nBinds to your account\nUse: Travel to GM Island.";
        cell.addEventListener("click", () => {
          if (isAdminUser()) bus.emit("gm:enterIsland");
        });
        grid.appendChild(cell);
        continue;
      }

      // Unified Touch Pointer Handler (drag > 10px moves item across any open bag or bar slot, 420ms hold preps sell, tap searches AH)
      let pressTimer = null;
      let didLongPress = false;
      let touchDragActive = false;
      let touchPid = null;
      let startX = 0;
      let startY = 0;

      const cancelLongPress = () => {
        if (pressTimer) {
          clearTimeout(pressTimer);
          pressTimer = null;
        }
      };

      cell.addEventListener("pointerdown", (e) => {
        if (e.pointerType === "mouse") return;
        touchPid = e.pointerId;
        startX = e.clientX;
        startY = e.clientY;
        didLongPress = false;
        touchDragActive = false;

        pressTimer = setTimeout(() => {
          if (touchDragActive) return;
          didLongPress = true;
          playSfx("coin");
          bus.emit("ah:prepSell", bagItem);
        }, 420);
      });

      cell.addEventListener("pointermove", (e) => {
        if (touchPid !== e.pointerId) return;
        const dist = Math.hypot(e.clientX - startX, e.clientY - startY);
        if (!touchDragActive && dist > 10) {
          cancelLongPress();
          touchDragActive = true;
          dragSource = { bagKey, item: bagItem };
          cell.classList.add("dragging");
          hideTooltip();
          try { cell.setPointerCapture(e.pointerId); } catch (_) {}
          const ghost = document.getElementById("bagDragGhost");
          document.getElementById("bagDragGhostImg").src = icoSrc;
          ghost.hidden = false;
        }
        if (touchDragActive) {
          const ghost = document.getElementById("bagDragGhost");
          ghost.style.left = `${e.clientX}px`;
          ghost.style.top = `${e.clientY}px`;
          clearAllDropHighlights();
          const hitEls = document.elementsFromPoint(e.clientX, e.clientY);
          const targetCell = hitEls.find((el) => el.classList?.contains("bag-cell"));
          const targetBarBtn = hitEls.find((el) => el.classList?.contains("bag-slot-btn"));
          if (targetCell) targetCell.classList.add("drop-target");
          else if (targetBarBtn) targetBarBtn.classList.add("drop-target");
          e.preventDefault();
        }
      });

      const endTouchPointer = (e) => {
        if (touchPid !== e.pointerId) return;
        cancelLongPress();
        touchPid = null;
        if (touchDragActive) {
          touchDragActive = false;
          cell.classList.remove("dragging");
          document.getElementById("bagDragGhost").hidden = true;
          clearAllDropHighlights();
          try { cell.releasePointerCapture(e.pointerId); } catch (_) {}

          const hitEls = document.elementsFromPoint(e.clientX, e.clientY);
          const targetCell = hitEls.find((el) => el.classList?.contains("bag-cell"));
          const targetBarBtn = hitEls.find((el) => el.classList?.contains("bag-slot-btn"));
          if (dragSource) {
            if (targetBarBtn) {
              moveItem(dragSource.bagKey, dragSource.item, targetBarBtn.dataset.bag || "backpack");
            } else if (targetCell && targetCell.dataset.slotIndex != null) {
              moveItem(
                dragSource.bagKey,
                dragSource.item,
                targetCell.dataset.bag || bagKey,
                Number(targetCell.dataset.slotIndex)
              );
            }
            dragSource = null;
          }
          didLongPress = true;
          setTimeout(() => { didLongPress = false; }, 120);
        }
      };

      cell.addEventListener("pointerup", endTouchPointer);
      cell.addEventListener("pointercancel", endTouchPointer);

      cell.addEventListener("click", (e) => {
        if (didLongPress) { didLongPress = false; return; }
        playSfx("click");
        if (e.shiftKey) { removeFromBag(bagKey, bagItem); return; }
        if (bagItem.soulbound) { bus.emit("spell:cast", "hearth"); return; }
        bus.emit("ah:search", bagItem.name);
      });

      cell.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        playSfx("click");
        bus.emit("ah:prepSell", bagItem);
      });

      cell.addEventListener("pointerenter", (e) => {
        if (e.pointerType === "touch") return;
        if (bagItem.soulbound) {
          showSimpleTooltip(bagItem.name, "#ffffff", ["Binds when picked up", "Unique"], `Use: ${bagItem.desc}`, e);
        } else {
          const ahMatch = findLoadedItemByName(bagItem.name) || bagItem;
          showItemTooltip(ahMatch, e, `${bag.label} (${bagItem.qty}x): Drag to move · Click to search AH · Right-click to inspect · Shift-click to remove`);
        }
      });
      cell.addEventListener("pointermove", (e) => { if (e.pointerType !== "touch") moveTooltip(e); });
      cell.addEventListener("pointerleave", hideTooltip);

      // Desktop Mouse HTML5 Drag-and-Drop
      cell.draggable = true;
      cell.addEventListener("dragstart", (e) => {
        dragSource = { bagKey, item: bagItem };
        cell.classList.add("dragging");
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", bagItem.name);
        hideTooltip();
      });
      cell.addEventListener("dragend", () => {
        cell.classList.remove("dragging");
        clearAllDropHighlights();
        dragSource = null;
      });
    }

    cell.addEventListener("dragover", (e) => {
      if (!dragSource) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      cell.classList.add("drop-target");
    });
    cell.addEventListener("dragleave", () => {
      cell.classList.remove("drop-target");
    });
    cell.addEventListener("drop", (e) => {
      if (!dragSource) return;
      e.preventDefault();
      clearAllDropHighlights();
      moveItem(dragSource.bagKey, dragSource.item, bagKey, i);
      dragSource = null;
    });
    grid.appendChild(cell);
  }
}

export function renderBackpack() {
  BAG_KEYS.forEach((key) => renderBag(key));
  updateAllBagBarCounts();
  layoutHUD();
}

export function moveItem(fromKey, item, toKey, toIndex) {
  if (isPunished() || item.itemKey === GM_ITEM.itemKey) return;
  if (toKey !== "backpack" && isGuest()) {
    addChatMessage("Log in with Battle.net to unlock custom bag slots.", "info");
    promptLoginModal("Custom Bag Slots (Bags 1–4)");
    return false;
  }
  const from = state.bags[fromKey];
  const to = state.bags[toKey];
  if (!from || !to) return false;
  const fromIdx = from.items.indexOf(item);
  if (fromIdx < 0) return false;

  if (fromKey === toKey) {
    from.items.splice(fromIdx, 1);
    const dest = Math.min(toIndex ?? from.items.length, from.items.length);
    from.items.splice(dest, 0, item);
  } else {
    if (to.items.some((i) => i.name === item.name)) {
      addChatMessage(`${to.label} already contains [${item.name}].`, "info");
      return false;
    }
    if (to.items.length >= to.slots) {
      flashBagFull(toKey);
      return false;
    }
    from.items.splice(fromIdx, 1);
    const dest = toIndex != null ? Math.min(toIndex, to.items.length) : to.items.length;
    to.items.splice(dest, 0, item);
    addChatMessage(`Moved [${item.name}] from ${from.label} to ${to.label}.`, "info");
  }
  playSfx("click");
  if (isOAuth()) scheduleCloudPreferencesSync();
  renderBag(fromKey);
  if (toKey !== fromKey) renderBag(toKey);
  updateAllBagBarCounts();
  return true;
}

function buildBagWindow(bagKey) {
  const bag = state.bags[bagKey];
  const shell = document.createElement("aside");
  shell.className = "window-shell backpack-window";
  shell.dataset.bag = bagKey;
  shell.setAttribute("aria-label", bag.label);
  shell.style.height = `${bag.height}px`;
  shell.hidden = !state.openBags[bagKey];

  shell.innerHTML = `
    <div class="bag-emblem-mask">
      <img class="bag-emblem" src="${resolveBagIconSrc(bagKey, state.bagIcons?.[bagKey], bag.defaultIcon)}" alt="" draggable="false" />
    </div>
    <svg class="bag-bg-art" viewBox="65 1 191 ${bag.height}" preserveAspectRatio="none" aria-hidden="true">
      <image href="${bag.bgTexture}" width="256" height="256" />
    </svg>
    <div class="bag-drag-handle" title="Drag to move ${bag.label}">
      <div class="bag-title">${bag.label}</div>
    </div>
    <button type="button" class="ah-close-btn bag-close-btn" title="Close ${bag.label}" aria-label="Close ${bag.label}"></button>
    <div class="bag-grid" style="top:${bag.gridTop}px;"></div>
    <div class="bag-money-strip"${bag.hasMoney ? "" : " hidden"}></div>
  `;

  const dragHandle = shell.querySelector(".bag-drag-handle");
  const closeBtn = shell.querySelector(".bag-close-btn");
  const emblemImg = shell.querySelector(".bag-emblem");
  const titleEl = shell.querySelector(".bag-title");
  const bgSvg = shell.querySelector(".bag-bg-art");
  const bgImage = shell.querySelector(".bag-bg-art image");
  const grid = shell.querySelector(".bag-grid");
  const moneyEl = shell.querySelector(".bag-money-strip");

  shell.addEventListener("pointerdown", () => {
    state.activeBag = bagKey;
    bringElementToFront(shell);
  });

  makeElementDraggable(dragHandle, shell, (pos) => {
    state.bagPositions[bagKey] = pos;
  });

  closeBtn.addEventListener("click", () => {
    state.openBags[bagKey] = false;
    playSfx("tab");
    syncWindowVisibility();
  });

  bagNodes.set(bagKey, {
    shell,
    grid,
    moneyEl,
    emblemImg,
    titleEl,
    dragHandle,
    closeBtn,
    bgSvg,
    bgImage,
  });
  return shell;
}

export function initBackpack() {
  const layer = document.getElementById("bagWindowsLayer");
  if (!layer) return;
  layer.innerHTML = "";
  bagNodes.clear();

  BAG_KEYS.forEach((bagKey) => {
    layer.appendChild(buildBagWindow(bagKey));
  });

  renderBackpack();
  renderBackpackMoney();

  bus.on("money:changed", renderBackpackMoney);
  bus.on("bag:changed", renderBackpack);
  bus.on("bagIcons:changed", renderBackpack);
  bus.on("account:changed", () => {
    renderBackpack();
    syncWindowVisibility();
  });
  bus.on("bag:add", (payload) => {
    if (payload && payload.listing) {
      addToActiveBag(payload.listing, payload.targetBag || null);
    } else {
      addToActiveBag(payload);
    }
  });

  document.querySelectorAll(".bag-slot-btn").forEach((btn) => {
    const key = btn.dataset.bag || "backpack";
    btn.addEventListener("pointerenter", (e) => {
      if (e.pointerType === "touch") return;
      if (key !== "backpack" && isGuest()) {
        showSimpleTooltip(
          state.bags[key]?.label || "Extra Bag Slot",
          "#9d9d9d",
          ["Locked in Guest Mode"],
          "Log in with Battle.net to unlock custom bag slots.",
          e,
        );
      }
    });
    btn.addEventListener("pointermove", (e) => {
      if (e.pointerType !== "touch" && key !== "backpack" && isGuest()) moveTooltip(e);
    });
    btn.addEventListener("pointerleave", hideTooltip);
    btn.addEventListener("dragover", (e) => {
      if (!dragSource) return;
      if (key !== "backpack" && isGuest()) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      btn.classList.add("drop-target");
    });
    btn.addEventListener("dragleave", () => {
      btn.classList.remove("drop-target");
    });
    btn.addEventListener("drop", (e) => {
      if (!dragSource) return;
      e.preventDefault();
      clearAllDropHighlights();
      moveItem(dragSource.bagKey, dragSource.item, btn.dataset.bag || "backpack");
      dragSource = null;
    });
  });
}
