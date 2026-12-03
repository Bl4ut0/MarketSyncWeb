/* ==========================================================================
   UTILS MODULE: Blizzard 3-Slice SVG Skinners, Money Formatting & Web Audio SFX
   ========================================================================== */
import { COIN, TEX } from "./data.js";
import { state } from "./state.js";
import { t } from "./i18n.js";
import { formatInt } from "../../src/i18n/format.ts";

let audioCtx = null;

export function playSfx(type = "click") {
  if (!state.soundOn) return;
  try {
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return;
    if (!audioCtx) audioCtx = new AudioCtor();
    if (audioCtx.state === "suspended") audioCtx.resume();
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    if (type === "coin") {
      osc.type = "triangle";
      osc.frequency.setValueAtTime(1180, now);
      osc.frequency.exponentialRampToValueAtTime(1760, now + 0.07);
      gain.gain.setValueAtTime(0.055, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      osc.start(now); osc.stop(now + 0.23);
    } else if (type === "tab") {
      osc.type = "sine";
      osc.frequency.setValueAtTime(340, now);
      osc.frequency.exponentialRampToValueAtTime(220, now + 0.06);
      gain.gain.setValueAtTime(0.04, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
      osc.start(now); osc.stop(now + 0.08);
    } else {
      osc.type = "triangle";
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(280, now + 0.035);
      gain.gain.setValueAtTime(0.035, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
      osc.start(now); osc.stop(now + 0.05);
    }
  } catch (_) {}
}

export function svgSlice(url, w, h, vx, vy, vw, vh, cls) {
  return `<svg class="${cls}" viewBox="${vx} ${vy} ${vw} ${vh}" preserveAspectRatio="none" aria-hidden="true"><image href="${url}" width="${w}" height="${h}"/></svg>`;
}

function makeButtonSkin(url, cls) {
  return `<span class="wow-btn-skin ${cls}">` +
    svgSlice(url, 128, 32, 0, 0, 12, 22, "slice-l") +
    svgSlice(url, 128, 32, 12, 0, 55, 22, "slice-m") +
    svgSlice(url, 128, 32, 67, 0, 12, 22, "slice-r") + `</span>`;
}

export function skinWowButton(btn) {
  if (btn.dataset.skinned) return;
  btn.dataset.skinned = "1";
  btn.insertAdjacentHTML("afterbegin",
    makeButtonSkin("/azerothexperience/assets/classic/Buttons/UI-Panel-Button-Up.PNG", "skin-up") +
    makeButtonSkin("/azerothexperience/assets/classic/Buttons/UI-Panel-Button-Down.PNG", "skin-down") +
    makeButtonSkin("/azerothexperience/assets/classic/Buttons/UI-Panel-Button-Disabled.PNG", "skin-disabled") +
    makeButtonSkin("/azerothexperience/assets/classic/Buttons/UI-Panel-Button-Highlight.PNG", "skin-hi")
  );
}

export function skinSortHeader(el) {
  if (el.dataset.skinned) return;
  el.dataset.skinned = "1";
  const url = `${TEX}/FriendsFrame/WhoFrame-ColumnTabs.PNG`;
  el.insertAdjacentHTML("afterbegin",
    `<span class="sort-skin">` +
    svgSlice(url, 64, 32, 0, 0, 5, 19, "sl") +
    svgSlice(url, 64, 32, 5, 0, 53, 19, "sm") +
    svgSlice(url, 64, 32, 58, 0, 4, 19, "sr") + `</span>`
  );
}

export function bindTabKeys(tabList) {
  const vertical = tabList.getAttribute("aria-orientation") === "vertical";
  const keys = vertical ? ["ArrowUp", "ArrowDown", "Home", "End"] : ["ArrowLeft", "ArrowRight", "Home", "End"];
  tabList.addEventListener("keydown", (event) => {
    if (!keys.includes(event.key)) return;
    const tabs = [...tabList.querySelectorAll('[role="tab"]:not([hidden]):not(:disabled)')];
    const index = tabs.indexOf(event.target);
    if (index < 0) return;
    event.preventDefault();
    const destinations = [(index - 1 + tabs.length) % tabs.length, (index + 1) % tabs.length, 0, tabs.length - 1];
    const next = tabs[destinations[keys.indexOf(event.key)]];
    next.click();
    next.focus();
  });
}

export function skinBottomTab(btn) {
  if (btn.dataset.skinned) return;
  btn.dataset.skinned = "1";
  const act = "/azerothexperience/assets/classic/PaperDollInfoFrame/UI-CHARACTER-ACTIVETAB.PNG";
  const inact = "/azerothexperience/assets/classic/PaperDollInfoFrame/UI-CHARACTER-INACTIVETAB.PNG";
  const makeTab = (url, cls) =>
    `<span class="tab-skin ${cls}">` +
    svgSlice(url, 128, 32, 6, 0, 20, 32, "tl") +
    svgSlice(url, 128, 32, 26, 0, 72, 32, "tm") +
    svgSlice(url, 128, 32, 98, 0, 20, 32, "tr") + `</span>`;
  btn.insertAdjacentHTML("afterbegin", makeTab(act, "tab-active") + makeTab(inact, "tab-inactive"));
}

export function makeRowBarSkin() {
  const url = `${TEX}/AUCTIONFRAME/UI-AuctionItemNameFrame.PNG`;
  return `<span class="row-bar-skin">` +
    svgSlice(url, 128, 32, 0, 0, 10, 32, "rl") +
    svgSlice(url, 128, 32, 10, 0, 86, 32, "rm") +
    svgSlice(url, 128, 32, 96, 0, 10, 32, "rr") + `</span>`;
}

export function splitCopper(total) {
  const amount = Math.max(0, Math.round(Math.abs(total || 0)));
  return { g: Math.floor(amount / 10000), s: Math.floor((amount % 10000) / 100), c: amount % 100 };
}

export function formatMoneyHTML(totalCopper, compact = false, signed = false) {
  const neg = totalCopper < 0;
  const prefix = signed ? (neg ? "-" : "+") : (neg ? "-" : "");
  const { g, s, c } = splitCopper(totalCopper);
  const parts = [];
  if (g > 0) parts.push(`<span>${prefix}${formatInt(g)}</span><img class="coin-ico" src="${COIN.g}" alt="${t("MSG_COIN_GOLD")}" />`);
  if (s > 0 || g > 0) {
    const sStr = g > 0 ? String(s).padStart(2, "0") : `${prefix}${s}`;
    if (!compact || s > 0 || c > 0 || g === 0) parts.push(`<span>${sStr}</span><img class="coin-ico" src="${COIN.s}" alt="${t("MSG_COIN_SILVER")}" />`);
  }
  if (!compact || g === 0) {
    const cStr = (g > 0 || s > 0) ? String(c).padStart(2, "0") : `${prefix}${c}`;
    parts.push(`<span>${cStr}</span><img class="coin-ico" src="${COIN.c}" alt="${t("MSG_COIN_COPPER")}" />`);
  }
  return `<span class="money-inline">${parts.join("")}</span>`;
}

export function formatMoneyText(totalCopper) {
  const { g, s, c } = splitCopper(totalCopper);
  const out = [];
  if (g > 0) out.push(`${formatInt(g)}${t("MSG_COIN_GOLD")}`);
  if (s > 0 || g > 0) out.push(`${String(s).padStart(g > 0 ? 2 : 1, "0")}${t("MSG_COIN_SILVER")}`);
  out.push(`${String(c).padStart(g > 0 || s > 0 ? 2 : 1, "0")}${t("MSG_COIN_COPPER")}`);
  return out.join(" ");
}
