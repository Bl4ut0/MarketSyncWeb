/* ==========================================================================
   LAYOUT MODULE: Multi-Resolution HUD Scaling, Window Z-Order & Touch Drag
   ========================================================================== */
import { BAG_KEYS, bus, hasAnyOpenBag, isPunished, state } from "./state.js";

export const WINDOW_SHELL_IDS = {
  ah: "ahWindowShell",
  prof: "profWindowShell",
  deals: "dealsWindowShell",
  admin: "adminWindowShell",
  help: "helpWindowShell",
  character: "characterWindowShell",
};

export function bringElementToFront(el) {
  if (!el) return;
  state.zTop += 1;
  el.style.zIndex = String(state.zTop);
}

export function bringToFront(winKey) {
  const id = WINDOW_SHELL_IDS[winKey];
  if (id) {
    bringElementToFront(document.getElementById(id));
    return;
  }
  bringElementToFront(document.querySelector(`.backpack-window[data-bag="${winKey}"]`));
}

export function computeWindowScale() {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const compact = vw < 900;
  const bothSideBySide = !compact && state.windows.ah && state.windows.prof && !state.positions.ah && !state.positions.prof;
  const targetW = bothSideBySide ? (832 + 10 + 352) : 832;
  const rightReserve = compact ? 16 : ((hasAnyOpenBag() || vw >= 1100) ? 214 : 28);
  const padX = bothSideBySide ? (rightReserve + 22) : (compact ? 12 : 240);
  const padY = compact ? 175 : 140;
  const baseFit = Math.min((vw - padX) / targetW, (vh - padY) / 480);
  const minScale = compact ? 0.42 : 0.68;
  const maxScale = vw >= 2000 ? 1.32 : 1.18;
  return Math.max(minScale, Math.min(maxScale, Math.min(1.06, baseFit) + state.uiZoom));
}

function stackBags(bags, vw, anchorY, scale, rightColumnTop, otherColumnTop) {
  const width = 191 * scale;
  const gap = 8 * scale;
  const positions = [];
  let x = vw - 14 - width;
  let bottom = anchorY;
  let top = rightColumnTop;

  for (const { height } of bags) {
    const scaledHeight = height * scale;
    if (bottom < anchorY && bottom - scaledHeight < top) {
      x -= width + gap;
      bottom = anchorY;
      top = otherColumnTop;
    }
    const y = bottom - scaledHeight;
    if (x < 6 || y < top) return null;
    positions.push({ x: Math.round(x), y: Math.round(y) });
    bottom = y - gap;
  }
  return positions;
}

export function layoutHUD() {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const compact = vw < 900;
  const anyBagOpen = hasAnyOpenBag();

  // Proportional scaling of corner HUD widgets across phones, tablets, laptops & 4K
  const cornerScale = vw < 520 ? 0.68 : (vw < 900 ? 0.82 : (vw >= 2000 ? 1.14 : 1.0));
  document.getElementById("hudUnitFrame").style.transform = `scale(${cornerScale})`;
  document.getElementById("hudMinimap").style.transform = `scale(${cornerScale})`;

  // Scale exact 1024x55 MainMenuBar (+ gryphon wings on desktop) cleanly across all screens
  const barWrap = document.getElementById("mainMenuBarWrap");
  const barTargetW = compact ? 1030 : 1220;
  const barScale = Math.min(vw >= 2000 ? 1.12 : 1.0, (vw - 8) / barTargetW);
  barWrap.style.transform = `scale(${barScale.toFixed(3)})`;
  const barHeight = Math.round(55 * barScale);

  // Floating windows scale & non-overlapping default docking
  const s = computeWindowScale();
  const ahShell = document.getElementById("ahWindowShell");
  const profShell = document.getElementById("profWindowShell");
  const dealsShell = document.getElementById("dealsWindowShell");

  const ahW = 832 * s, ahH = 447 * s;
  const profW = 352 * s, profH = 441 * s;

  const sideBySide = !compact && state.windows.ah && state.windows.prof;
  const gap = Math.round(10 * s);
  const pairW = ahW + gap + profW;
  const rightCorridor = compact ? 8 : 214;
  const usableW = vw - rightCorridor;
  const pairStartX = Math.max(10, Math.round((usableW - pairW) / 2));
  const topMin = Math.round(compact ? 112 * cornerScale : 96);
  const topY = sideBySide
    ? Math.max(topMin, Math.min(118, Math.round((vh - barHeight - 40 - ahH) / 2)))
    : Math.max(topMin, Math.round((vh - barHeight - 34 - ahH) / 2));

  const ahPos = state.positions.ah || (sideBySide
    ? { x: pairStartX, y: topY }
    : { x: Math.max(6, Math.round((vw - ahW - (!compact && anyBagOpen && vw > 1180 ? 106 : 0)) / 2)), y: topY });
  ahShell.style.left = `${ahPos.x}px`;
  ahShell.style.top = `${ahPos.y}px`;
  ahShell.style.transform = `scale(${s.toFixed(3)})`;

  const profPos = state.positions.prof || (sideBySide
    ? { x: Math.round(pairStartX + ahW + gap), y: topY }
    : { x: Math.max(8, Math.round((vw - profW) / 2)), y: Math.max(topMin, Math.round((vh - barHeight - 36 - profH) / 2)) });
  profShell.style.left = `${profPos.x}px`;
  profShell.style.top = `${profPos.y}px`;
  profShell.style.transform = `scale(${s.toFixed(3)})`;

  const dealsScale = Math.min(1.04, (vw - 24) / 804, (vh - barHeight - 36) / 484, s + 0.04);
  const dealsPos = state.positions.deals || {
    x: Math.max(10, Math.round((vw - 804 * dealsScale) / 2)),
    y: Math.max(topMin, Math.round((vh - barHeight - 484 * dealsScale) / 2)),
  };
  dealsShell.style.left = `${dealsPos.x}px`;
  dealsShell.style.top = `${dealsPos.y}px`;
  dealsShell.style.transform = `scale(${dealsScale.toFixed(3)})`;

  for (const key of ["admin", "help", "character"]) {
    const utilityShell = document.getElementById(WINDOW_SHELL_IDS[key]);
    const utilityW = utilityShell.offsetWidth || Math.min(704, vw - 24);
    const position = state.positions[key];
    const bottomLimit = key === "character" ? vh - barHeight - utilityShell.offsetHeight - 4 : vh - 120;
    utilityShell.style.left = `${Math.max(12, Math.min(vw - utilityW - 12, position?.x ?? (vw - utilityW) / 2))}px`;
    utilityShell.style.top = `${Math.max(12, Math.min(bottomLimit, position?.y ?? vh * 0.17))}px`;
  }

  // Stack individual bag windows from the bottom right, filling columns to the left.
  const visibleBags = BAG_KEYS.flatMap((key) => {
    const shell = document.querySelector(`.backpack-window[data-bag="${key}"]`);
    return shell && !shell.hidden ? [{ shell, height: shell.offsetHeight, position: state.bagPositions[key] }] : [];
  });
  const docked = visibleBags.filter(({ position }) => !position);
  let bagScale = compact ? Math.max(0.75, cornerScale) : Math.min(1.08, cornerScale);
  const bottomAnchorY = vh - barHeight - 16;
  const minimapClearY = Math.round(202 * cornerScale);
  const sideColMinY = Math.max(16, Math.round(compact ? 84 * cornerScale : 24));
  let positions = stackBags(docked, vw, bottomAnchorY, bagScale, minimapClearY, sideColMinY);

  if (!positions) {
    // A short viewport can run out of columns. Use the space beside the minimap
    // and reduce the scale as needed to keep every open bag inside the viewport.
    const top = Math.max(4, Math.min(sideColMinY, bottomAnchorY - 2));
    const availableWidth = vw - 21;
    const availableHeight = bottomAnchorY - top - 1;
    bagScale = Math.min(bagScale, availableWidth / 191);
    const columns = Math.max(1, Math.floor((availableWidth + 8 * bagScale) / (199 * bagScale)));
    const rows = Math.ceil(docked.length / columns);
    const tallest = Math.max(...docked.map(({ height }) => height));
    const requiredHeight = rows * tallest + (rows - 1) * 8;
    bagScale = Math.min(bagScale, availableHeight / requiredHeight);
    positions = stackBags(docked, vw, bottomAnchorY, bagScale, top, top);
  }

  let index = 0;
  for (const { shell, position } of visibleBags) {
    const { x, y } = position ?? positions[index++];
    shell.style.transform = `scale(${bagScale.toFixed(3)})`;
    shell.style.left = `${x}px`;
    shell.style.top = `${y}px`;
  }
}

export function syncWindowVisibility() {
  const punished = isPunished();
  document.getElementById("ahWindowShell").hidden = punished || !state.windows.ah;
  document.getElementById("profWindowShell").hidden = punished || !state.windows.prof;
  document.getElementById("dealsWindowShell").hidden = punished || !state.windows.deals;

  for (const bagKey of BAG_KEYS) {
    const shell = document.querySelector(`.backpack-window[data-bag="${bagKey}"]`);
    if (shell) shell.hidden = punished || !state.openBags[bagKey];
  }

  // Highlight every open bag slot on the Action Bar
  document.querySelectorAll(".bag-slot-btn").forEach((btn) => {
    const key = btn.dataset.bag || "backpack";
    btn.classList.toggle("active", !punished && Boolean(state.openBags[key]));
  });

  const anyMainOpen = state.windows.ah || state.windows.prof || state.windows.deals;
  document.body.classList.toggle("scene-clear", punished || !anyMainOpen);

  bus.emit("windows:changed");
  layoutHUD();
}

// Unified Touch + Mouse Press-and-Drag using Pointer Events + Pointer Capture
export function makeElementDraggable(handle, shell, onPositionChange) {
  if (!handle || !shell) return;
  let activePointerId = null, sx = 0, sy = 0, ox = 0, oy = 0;

  shell.addEventListener("pointerdown", () => bringElementToFront(shell));

  handle.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    activePointerId = e.pointerId;
    bringElementToFront(shell);
    sx = e.clientX;
    sy = e.clientY;
    ox = parseFloat(shell.style.left) || 0;
    oy = parseFloat(shell.style.top) || 0;
    try { handle.setPointerCapture(e.pointerId); } catch (_) {}
    e.preventDefault();
  });

  handle.addEventListener("pointermove", (e) => {
    if (activePointerId !== e.pointerId) return;
    const nx = Math.max(-240, Math.min(window.innerWidth - 96, ox + (e.clientX - sx)));
    const ny = Math.max(4, Math.min(window.innerHeight - 92, oy + (e.clientY - sy)));
    const pos = { x: Math.round(nx), y: Math.round(ny) };
    onPositionChange(pos);
    shell.style.left = `${pos.x}px`;
    shell.style.top = `${pos.y}px`;
  });

  const endDrag = (e) => {
    if (activePointerId !== e.pointerId) return;
    activePointerId = null;
    try { handle.releasePointerCapture(e.pointerId); } catch (_) {}
  };
  handle.addEventListener("pointerup", endDrag);
  handle.addEventListener("pointercancel", endDrag);
}

export function makeDraggable(handleId, shellId, key) {
  const handle = document.getElementById(handleId);
  const shell = document.getElementById(shellId);
  makeElementDraggable(handle, shell, (pos) => {
    state.positions[key] = pos;
  });
}
