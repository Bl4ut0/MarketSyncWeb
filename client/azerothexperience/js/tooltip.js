/* ==========================================================================
   TOOLTIP MODULE: Authentic Floating WoW GameTooltip (Live MarketSync Data)
   ========================================================================== */
import { QUALITY_COLOR, QUALITY_NAME } from "./data.js";
import { marketLabel } from "./live-engine.js";
import { getActivePartitionObj, getFlavorObj, state } from "./state.js";
import { formatMoneyHTML } from "./utils.js";
import { t } from "./i18n.js";
import { formatInt, formatNumber, localizeFlavorShort, localizeMarketLabel, localizePartitionLabel } from "../../src/i18n/format.ts";
import { localizeCatalogLabel } from "../../src/i18n/catalogLabels.ts";

const CONTROL_SELECTOR = "button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button], [role=tab], [role=menuitem]";
const TOOLTIP_SELECTOR = `${CONTROL_SELECTOR}, [data-wow-tooltip], [data-native-wow-tooltip]`;
const UNAVAILABLE_SELECTOR = "[inert], [hidden]";
const generatedLabels = new WeakMap();
const armoryItemTooltips = new WeakMap();
const armoryItemColors = new Map(Object.entries(QUALITY_COLOR).map(([id, color]) => [QUALITY_NAME[id].toLowerCase(), color]));
const armoryLineStyles = new Map([["effect", "tt-green"], ["restriction", "tt-gold"], ["flavor", "tt-flavor"]]);
let interfaceTooltip = null;
let richTooltipAnchor = null;

function els() {
  return {
    el: document.getElementById("wowTooltip"),
    inner: document.getElementById("wowTooltipInner"),
  };
}

function escapeHtml(value) {
  return String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function trackTooltip(event) {
  interfaceTooltip = null;
  richTooltipAnchor = event.currentTarget instanceof Element ? event.currentTarget : null;
}

export function moveTooltip(event) {
  const { el } = els();
  if (!el || el.hidden) return;
  const pad = 16;
  const rect = el.getBoundingClientRect();
  let x = event.clientX + pad;
  let y = event.clientY - rect.height - 10;
  if (y < 10) y = event.clientY + pad;
  if (x + rect.width > window.innerWidth - 10) x = event.clientX - rect.width - pad;
  if (y + rect.height > window.innerHeight - 10) y = window.innerHeight - rect.height - 10;
  el.style.left = `${Math.max(8, x)}px`;
  el.style.top = `${Math.max(8, y)}px`;
}

export function hideTooltip(event) {
  if (interfaceTooltip && event?.type === "pointerleave" && interfaceTooltip.control !== event.currentTarget) return;
  interfaceTooltip = null;
  richTooltipAnchor = null;
  const { el } = els();
  if (el) el.hidden = true;
}

export function showItemTooltip(item, event, footerHint) {
  trackTooltip(event);
  const { el, inner } = els();
  const qColor = QUALITY_COLOR[item.quality] || "#ffffff";
  const minPrice = item.minPrice ?? item.buyout ?? 0;
  const maxPrice = item.maxPrice ?? minPrice;
  const qty = item.totalQty ?? item.stack ?? 1;
  const listings = item.listings ?? 1;

  const lines = [];
  lines.push(`<div class="tt-title" style="color:${qColor};">${escapeHtml(item.name)}</div>`);
  if (item.slot || item.subCategory || item.category) {
    const primary = item.slot || localizeCatalogLabel(item.category);
    const secondary = item.subCategory ? localizeCatalogLabel(item.subCategory) : "";
    lines.push(`<div class="tt-row tt-white"><span>${escapeHtml(primary)}</span><span>${escapeHtml(secondary)}</span></div>`);
  }
  if (item.itemLevel > 0) lines.push(`<div class="tt-gold">${t("AHJ_TT_ITEM_LEVEL", { level: escapeHtml(item.itemLevel) })}</div>`);
  if (item.reqLevel > 1) lines.push(`<div class="tt-white">${t("AHJ_TT_REQ_LEVEL", { level: escapeHtml(item.reqLevel) })}</div>`);
  if (item.variants && item.variants.length > 1) {
    lines.push(`<div class="tt-cyan">${t("AHJ_SUFFIX_VARIANTS_GROUPED", { count: item.variants.length })}</div>`);
  }

  lines.push(`<div class="tt-divider"></div>`);
  lines.push(`<div class="tt-ms-head">${t("AHJ_TT_MARKET_HEAD", {
    flavor: localizeFlavorShort(getFlavorObj().id),
    partition: localizePartitionLabel(getActivePartitionObj().label),
    market: localizeMarketLabel(marketLabel(state.market)),
  })}</div>`);
  if (minPrice > 0) {
    lines.push(`<div class="tt-row"><span class="tt-muted">${t("AHJ_TT_LOWEST")}</span><span>${formatMoneyHTML(minPrice)}</span></div>`);
  }
  if (maxPrice > minPrice) {
    lines.push(`<div class="tt-row"><span class="tt-muted">${t("AHJ_TT_HIGHEST")}</span><span>${formatMoneyHTML(maxPrice)}</span></div>`);
  }
  lines.push(`<div class="tt-row"><span class="tt-muted">${t("AHJ_TT_AVAILABLE")}</span><span class="tt-white">${t("AHJ_QTY_LISTINGS", { qty: formatInt(qty), listings: formatInt(listings) })}</span></div>`);
  if (item.itemId) {
    lines.push(`<div class="tt-row"><span class="tt-muted">${t("AHJ_ITEM_ID_LABEL")}</span><span class="tt-muted">#${escapeHtml(item.itemId)}</span></div>`);
  }
  lines.push(`<div class="tt-cyan" style="margin-top:4px; font-size:10px;">${escapeHtml(footerHint || t("AHJ_HINT_BAG_HISTORY"))}</div>`);

  inner.innerHTML = lines.join("");
  el.hidden = false;
  moveTooltip(event);
}

export function showSpellTooltip(sp, hotkey, event) {
  trackTooltip(event);
  const { el, inner } = els();
  inner.innerHTML = `
    <div class="tt-title tt-white">${escapeHtml(sp.name)}</div>
    <div class="tt-row"><span class="tt-gold">${escapeHtml(sp.cast)}</span><span class="tt-muted">${t("AHJ_TT_KEY", { key: escapeHtml(hotkey) })}</span></div>
    <div class="tt-divider"></div>
    <div class="tt-gold" style="font-size:11px;">${escapeHtml(sp.desc)}</div>
  `;
  el.hidden = false;
  moveTooltip(event);
}

export function showSimpleTooltip(title, color, lines, greenText, event) {
  trackTooltip(event);
  const { el, inner } = els();
  const titleColor = /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(color) ? color : "#ffd100";
  inner.innerHTML =
    `<div class="tt-title" style="color:${titleColor}">${escapeHtml(title)}</div>` +
    lines.map((line) => `<div class="tt-white">${escapeHtml(line)}</div>`).join("") +
    (greenText ? `<div class="tt-green" style="margin-top:4px;">${escapeHtml(greenText)}</div>` : "");
  el.hidden = false;
  moveTooltip(event);
}

export function getArmoryItemQualityColor(quality) {
  if (typeof quality === "number" && QUALITY_COLOR[quality]) return QUALITY_COLOR[quality];
  const raw = String(quality ?? "").trim().toLowerCase();
  const enumIdx = ["poor", "common", "uncommon", "rare", "epic", "legendary", "artifact", "heirloom"].indexOf(raw);
  if (enumIdx >= 0 && QUALITY_COLOR[enumIdx]) return QUALITY_COLOR[enumIdx];
  return armoryItemColors.get(raw) || QUALITY_COLOR[1];
}

export function renderArmoryItemDetails(item, slotLabel = item.slot) {
  const title = item.name || (item.itemId ? t("AHJ_TT_ITEM_NUMBER", { id: item.itemId }) : t("AHJ_TT_UNKNOWN_ITEM"));
  const quality = typeof item.quality === "string" ? item.quality : "";
  const color = getArmoryItemQualityColor(item.qualityType ?? item.qualityId ?? quality);
  const { subclass, lines } = item.tooltip ?? {};
  const details = Array.isArray(lines) ? lines.filter((line) => typeof line?.text === "string" && line.text.trim()) : [];
  if (!details.length && Number.isFinite(item.dps)) details.push({ text: `${formatNumber(item.dps, { maximumFractionDigits: 2 })} DPS` });

  return `<div class="tt-armory">
    <div class="tt-title" style="color:${color}">${escapeHtml(title)}</div>
    ${slotLabel || subclass ? `<div class="tt-row tt-white"><span>${escapeHtml(slotLabel)}</span><span>${escapeHtml(subclass)}</span></div>` : ""}
    ${quality ? `<div class="tt-muted">${escapeHtml(quality)}</div>` : ""}
    ${details.map(({ text, kind }) => `<div class="${armoryLineStyles.get(kind) || "tt-white"}">${escapeHtml(text)}</div>`).join("")}
  </div>`;
}

export function bindArmoryItemTooltip(control, item, slotLabel) {
  armoryItemTooltips.set(control, renderArmoryItemDetails(item, slotLabel));
}

function normalizeLabel(text) {
  return text?.replace(/\s+/g, " ").trim() || "";
}

function controlLabel(control) {
  const labelIds = control.getAttribute("aria-labelledby")?.trim().split(/\s+/) || [];
  const labels = labelIds.map((id) => document.getElementById(id)?.textContent).join(" ");
  const formLabels = Array.from(control.labels || [], (label) => label.textContent).join(" ");
  return normalizeLabel(labels)
    || normalizeLabel(control.getAttribute("aria-label"))
    || normalizeLabel(formLabels);
}

function controlText(control) {
  if (control.matches("select")) return control.selectedOptions[0]?.textContent || "";
  if (control.matches("input[type=button], input[type=submit], input[type=reset]")) return control.value;
  return normalizeLabel(control.textContent) || control.querySelector("img[alt]:not([aria-hidden=true])")?.alt || "";
}

function replaceNativeTitle(control) {
  if (!control.matches("[title]:not(iframe)")) return;
  const title = control.getAttribute("title").trim();
  control.removeAttribute("title");
  if (title) control.setAttribute("data-native-wow-tooltip", title);
  else control.removeAttribute("data-native-wow-tooltip");

  if (!control.matches(CONTROL_SELECTOR)) return;
  const generatedLabel = generatedLabels.get(control);
  if (generatedLabel && control.getAttribute("aria-label") === generatedLabel) {
    control.removeAttribute("aria-label");
  }
  generatedLabels.delete(control);
  if (title && !controlLabel(control) && !/\p{L}/u.test(controlText(control))) {
    control.setAttribute("aria-label", title);
    generatedLabels.set(control, title);
  }
}

function tooltipControl(target) {
  if (!(target instanceof Element)) return null;
  const control = target.closest(TOOLTIP_SELECTOR);
  return control && !control.closest(`${UNAVAILABLE_SELECTOR}, [data-wow-tooltip-manual], #wowTooltip`) ? control : null;
}

function showInterfaceTooltip(control, event, trigger) {
  if (richTooltipAnchor?.contains(control)) return;
  const armoryTooltip = armoryItemTooltips.get(control);
  if (armoryTooltip) {
    const { el, inner } = els();
    trackTooltip(event);
    inner.innerHTML = armoryTooltip;
    el.hidden = false;
    interfaceTooltip = { control, trigger };
    moveTooltip(event);
    return;
  }
  const text = control.getAttribute("data-wow-tooltip")?.trim()
    || control.getAttribute("data-native-wow-tooltip")
    || controlLabel(control)
    || normalizeLabel(control.getAttribute("placeholder"))
    || controlText(control);
  if (!text) return;
  const [title, ...nativeDetails] = text.split(/\r?\n/);
  const details = (control.getAttribute("data-wow-tooltip-detail")?.split(/\r?\n/) || nativeDetails)
    .map((line) => line.trim())
    .filter(Boolean);
  showSimpleTooltip(title, control.getAttribute("data-wow-tooltip-color"), details, "", event);
  interfaceTooltip = { control, trigger };
}

export function initInterfaceTooltips() {
  document.querySelectorAll("[title]").forEach(replaceNativeTitle);
  new MutationObserver((records) => {
    for (const record of records) {
      if (record.attributeName === "title") replaceNativeTitle(record.target);
      for (const node of record.addedNodes) {
        if (!(node instanceof Element)) continue;
        replaceNativeTitle(node);
        node.querySelectorAll("[title]").forEach(replaceNativeTitle);
      }
    }
    const active = interfaceTooltip?.control || richTooltipAnchor;
    if (active && (!active.isConnected || active.closest(UNAVAILABLE_SELECTOR))) hideTooltip();
  }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["title", "hidden", "inert"] });

  document.addEventListener("pointerover", (event) => {
    if (event.pointerType === "touch") return;
    const control = tooltipControl(event.target);
    if (control && control !== tooltipControl(event.relatedTarget)) showInterfaceTooltip(control, event, "pointer");
  });
  document.addEventListener("pointermove", (event) => {
    if (interfaceTooltip?.trigger === "pointer" && event.pointerType !== "touch") moveTooltip(event);
  });
  document.addEventListener("pointerout", (event) => {
    if (interfaceTooltip?.trigger === "pointer" && interfaceTooltip.control !== tooltipControl(event.relatedTarget)) hideTooltip();
  });
  document.addEventListener("focusin", (event) => {
    const control = tooltipControl(event.target);
    if (!control || !control.matches(":focus-visible") || control.closest("[aria-hidden=true]")) return;
    const { left, right, bottom } = control.getBoundingClientRect();
    showInterfaceTooltip(control, { clientX: (left + right) / 2, clientY: bottom }, "focus");
  });
  document.addEventListener("focusout", (event) => {
    if (interfaceTooltip?.trigger === "focus" && interfaceTooltip.control !== tooltipControl(event.relatedTarget)) hideTooltip();
  });
  document.addEventListener("scroll", () => { if (interfaceTooltip) hideTooltip(); }, true);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && interfaceTooltip) hideTooltip();
  });
  window.addEventListener("blur", hideTooltip);
}
