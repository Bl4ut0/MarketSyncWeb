/* ==========================================================================
   CHAT MODULE: General Activity Log, Character-Locked Barrens Chat & Announcements
   ========================================================================== */
import { formatCharacterDisplayName } from "@marketsync/shared";
import {
  apiRequest,
  getActiveCharacter,
  isGuest,
  isOAuth,
  promptLoginModal,
  refreshChatModeration,
  updateChatModeration,
  upgradeWithBattlenet,
} from "./account.js";
import { GM_ICON } from "./data.js";
import { openGlueScreen } from "./glue-screens.js";
import { bus, isPunished, state } from "./state.js";
import { playSfx } from "./utils.js";
import { t } from "./i18n.js";

const BARRENS_DISCLAIMER_KEY = "marketsync.barrensDisclaimerAck";
const MAX_GENERAL_HISTORY = 120;
const CATEGORY_KEY = {
  update: "MSG_CAT_UPDATE",
  maintenance: "MSG_CAT_MAINTENANCE",
  market: "MSG_CAT_MARKET",
  community: "MSG_CAT_COMMUNITY",
};

let ws = null;
let reconnectTimer = null;
let reconnectDelay = 1500;
let pingTimer = null;
let manualReconnect = false;
let lastSocketIdentityKey = "";

let barrensMessages = [];
let barrensOnline = 0;
let barrensConnected = false;
let barrensUnread = 0;
let wsCanPost = true;
let wsBlockReason = null;
let disclaimerAckMemory = false;

let announcements = [];
let announcementsLoaded = false;
let announcementsLoading = false;
let announcementsError = "";

let pendingReportMessage = null;
let chatCollapsed = window.innerWidth <= 640;

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatTime(ms) {
  const d = new Date(ms || Date.now());
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function formatDateTime(isoOrMs) {
  if (!isoOrMs) return "";
  const d = new Date(isoOrMs);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function isDisclaimerAccepted() {
  if (disclaimerAckMemory) return true;
  try {
    return window.sessionStorage?.getItem(BARRENS_DISCLAIMER_KEY) === "1";
  } catch (_) {
    return false;
  }
}

function acceptBarrensDisclaimer() {
  disclaimerAckMemory = true;
  try {
    window.sessionStorage?.setItem(BARRENS_DISCLAIMER_KEY, "1");
  } catch (_) {}
}

function resolveCharacterFactionKey(char) {
  const raw = String(char?.faction || "").toLowerCase().trim();
  if (raw === "horde") return "horde";
  if (raw === "alliance") return "alliance";
  return "neutral";
}

function getIdentityKey() {
  return `${state.account.mode}:${state.account.activeCharacterId || ""}:${state.account.chatBadge || ""}`;
}

function formatModerationNotice() {
  const mod = state.account.chatModeration;
  if (mod?.banned) {
    return mod.reason
      ? t("MSG_BANNED_BARRENS_REASON", { reason: mod.reason })
      : t("MSG_BANNED_BARRENS");
  }
  if (mod?.muted) {
    if (mod.expiresAt) {
      const time = formatDateTime(mod.expiresAt);
      return mod.reason
        ? t("MSG_MUTED_BARRENS_UNTIL_REASON", { time, reason: mod.reason })
        : t("MSG_MUTED_BARRENS_UNTIL", { time });
    }
    return mod.reason
      ? t("MSG_MUTED_BARRENS_REASON", { reason: mod.reason })
      : t("MSG_MUTED_BARRENS");
  }
  if (wsCanPost === false && wsBlockReason) {
    return wsBlockReason;
  }
  return "";
}

function updateBarrensIndicators() {
  const dot = document.getElementById("barrensLiveDot");
  const onlineEl = document.getElementById("barrensOnlineCount");
  const badgeEl = document.getElementById("barrensUnread");

  if (dot) dot.classList.toggle("connected", barrensConnected);
  if (onlineEl) {
    onlineEl.textContent = barrensConnected
      ? t("MSG_ONLINE_COUNT", { count: Math.max(1, barrensOnline) })
      : t("MSG_RECONNECTING");
  }
  if (badgeEl) {
    badgeEl.hidden = barrensUnread <= 0 || state.chatChannel === "barrens";
    badgeEl.textContent = barrensUnread > 9 ? "9+" : String(barrensUnread);
  }
}

function updateBarrensComposer() {
  const composer = document.getElementById("barrensComposer");
  const identityBadge = document.getElementById("barrensIdentityBadge");
  const guestGate = document.getElementById("barrensGuestGate");
  const noCharGate = document.getElementById("barrensNoCharGate");
  const modNoticeEl = document.getElementById("barrensModNotice");
  const inputRow = document.getElementById("barrensInputRow");
  const msgInput = document.getElementById("barrensMsgInput");
  const sendBtn = document.getElementById("barrensSendBtn");
  if (!composer) return;

  const isBarrensActive = state.chatChannel === "barrens";
  const gated = isBarrensActive && !isDisclaimerAccepted();
  composer.hidden = !isBarrensActive || chatCollapsed || gated;
  if (composer.hidden) return;

  const guest = isGuest();
  const activeChar = !guest ? getActiveCharacter() : null;
  const modMessage = !guest ? formatModerationNotice() : "";

  if (isPunished()) {
    if (identityBadge) identityBadge.hidden = true;
    if (guestGate) guestGate.hidden = true;
    if (noCharGate) noCharGate.hidden = true;
    if (modNoticeEl) {
      modNoticeEl.hidden = false;
      modNoticeEl.textContent = t("MSG_READ_ONLY_CHAIR");
    }
    if (inputRow) inputRow.hidden = true;
    if (msgInput) msgInput.disabled = true;
    if (sendBtn) sendBtn.disabled = true;
    return;
  }

  if (guest) {
    if (identityBadge) identityBadge.hidden = true;
    if (guestGate) guestGate.hidden = false;
    if (noCharGate) noCharGate.hidden = true;
    if (modNoticeEl) modNoticeEl.hidden = true;
    if (inputRow) inputRow.hidden = true;
    return;
  }

  if (!activeChar) {
    if (identityBadge) identityBadge.hidden = true;
    if (guestGate) guestGate.hidden = true;
    if (noCharGate) noCharGate.hidden = false;
    if (modNoticeEl) modNoticeEl.hidden = true;
    if (inputRow) inputRow.hidden = true;
    return;
  }

  const displayName = formatCharacterDisplayName(activeChar);
  const facCls = resolveCharacterFactionKey(activeChar);
  const isBlizzGm =
    state.account.chatBadge === "blizz_gm" &&
    state.account.user?.adminRole === "owner";
  if (identityBadge) {
    identityBadge.hidden = false;
    identityBadge.className = `barrens-identity-badge ${isBlizzGm ? "gm" : facCls}`;
    identityBadge.innerHTML = isBlizzGm
      ? `<img class="barrens-gm-icon" src="${GM_ICON}" alt="GM" draggable="false" />[${escapeHtml(displayName)}]`
      : `[${escapeHtml(displayName)}]`;
    identityBadge.title = isBlizzGm
      ? t("MSG_BLIZZGM_TAG_TITLE")
      : t("MSG_LOCKED_IDENTITY", { faction: activeChar.faction || t("MSG_FACTION_NEUTRAL") });
  }

  if (guestGate) guestGate.hidden = true;
  if (noCharGate) noCharGate.hidden = true;

  if (modMessage || wsCanPost === false) {
    if (modNoticeEl) {
      modNoticeEl.hidden = false;
      modNoticeEl.textContent = modMessage || t("MSG_POSTING_RESTRICTED");
    }
    if (inputRow) inputRow.hidden = true;
    if (msgInput) msgInput.disabled = true;
    if (sendBtn) sendBtn.disabled = true;
    return;
  }

  if (modNoticeEl) modNoticeEl.hidden = true;
  if (inputRow) inputRow.hidden = false;
  if (msgInput) msgInput.disabled = false;
  if (sendBtn) sendBtn.disabled = false;
}

function updateAnnouncementsToolbar() {
  const toolbar = document.getElementById("announcementsToolbar");
  const postBtn = document.getElementById("announcementsPostBtn");
  if (toolbar) {
    toolbar.hidden = state.chatChannel !== "announcements" || chatCollapsed;
  }
  if (postBtn) {
    postBtn.hidden = isPunished() || !(isOAuth() && state.account.user?.isAdmin === true);
  }
}

export function addChatMessage(html, kind = "system") {
  state.chatHistory.push({ html, kind, ts: Date.now() });
  if (state.chatHistory.length > MAX_GENERAL_HISTORY) {
    state.chatHistory.shift();
  }
  if (state.chatChannel === "all") renderChatBox();
}

function renderAnnouncementsHtml() {
  if (announcementsLoading && !announcementsLoaded) {
    return `<div class="chat-msg barrens-sys">${t("MSG_LOADING_ANNOUNCEMENTS")}</div>`;
  }
  if (announcementsError) {
    return `<div class="chat-msg ann-error">${escapeHtml(announcementsError)}</div>`;
  }
  if (!announcements || announcements.length === 0) {
    return `<div class="chat-msg barrens-sys">${t("MSG_NO_ANNOUNCEMENTS")}</div>`;
  }
  return announcements
    .map((ann) => {
      const cat = CATEGORY_KEY[ann.category]
        ? t(CATEGORY_KEY[ann.category])
        : ann.category || t("MSG_CAT_UPDATE");
      const safeBody = escapeHtml(ann.body || "").replace(/\r?\n/g, "<br/>");
      const when = formatDateTime(ann.createdAt);
      return `
        <article class="ann-card${ann.pinned ? " pinned" : ""}">
          <div class="ann-card-head">
            ${ann.pinned ? `<span class="ann-pin-badge">${t("MSG_PINNED")}</span>` : ""}
            <span class="ann-cat-pill cat-${escapeHtml(ann.category || "update")}">${escapeHtml(cat)}</span>
            <strong class="ann-title">${escapeHtml(ann.title || t("MSG_NOTICE"))}</strong>
          </div>
          <div class="ann-body">${safeBody}</div>
          <div class="ann-meta">${t("MSG_POSTED_BY", { author: escapeHtml(ann.authorBattletag || t("MSG_ADMIN")) })}${when ? ` · ${escapeHtml(when)}` : ""}</div>
        </article>
      `;
    })
    .join("");
}

export function renderChatBox() {
  const log = document.getElementById("wowChatLog");
  const box = document.getElementById("wowChatBox");
  const gate = document.getElementById("barrensDisclaimerGate");
  if (!log || !box) return;

  box.dataset.channel = state.chatChannel;
  box.classList.toggle("collapsed", chatCollapsed);

  const collapseBtn = document.getElementById("chatCollapseBtn");
  if (collapseBtn) collapseBtn.textContent = chatCollapsed ? "▴" : "▾";

  updateAnnouncementsToolbar();

  if (state.chatChannel === "barrens") {
    barrensUnread = 0;
    updateBarrensIndicators();

    const gated = !isDisclaimerAccepted();
    if (gate) gate.hidden = chatCollapsed || !gated;
    log.hidden = chatCollapsed || gated;
    updateBarrensComposer();
    if (gated) return;

    const isAdmin = !isPunished() && isOAuth() && state.account.user?.isAdmin === true;
    if (barrensMessages.length === 0) {
      log.innerHTML = `<div class="chat-msg barrens-sys">${t("MSG_BARRENS_JOINED")}</div>`;
    } else {
      log.innerHTML = barrensMessages
        .slice(-60)
        .map((m) => {
          const ts = formatTime(m.createdAt);
          const isGm = m.badge === "blizz_gm";
          const facCls = m.faction === "horde" ? "horde" : (m.faction === "neutral" ? "neutral" : "alliance");
          const gmIcon = isGm
            ? `<img class="barrens-gm-icon" src="${GM_ICON}" alt="GM" title="${t("MSG_GAME_MASTER_TITLE")}" draggable="false" />`
            : "";
          const deleteBtn = isAdmin
            ? `<button type="button" class="barrens-msg-action delete" data-delete-msg-id="${m.id}" title="${t("MSG_DELETE_MESSAGE_ADMIN")}">✕</button>`
            : "";
          return `
            <div class="chat-msg barrens${isGm ? " is-gm" : ""}" data-msg-id="${m.id}">
              <span class="barrens-row-content"><span class="barrens-ts">${ts}</span><span class="barrens-ch">[1. Barrens] </span>${gmIcon}<span class="barrens-author ${isGm ? "gm" : facCls}">[${escapeHtml(m.author)}]</span>: ${escapeHtml(m.text)}</span>
              <span class="barrens-msg-actions">
                ${isPunished() ? "" : `<button type="button" class="barrens-msg-action report" data-report-id="${m.id}" title="${t("MSG_REPORT_MESSAGE")}">${t("MSG_REPORT")}</button>`}
                ${deleteBtn}
              </span>
            </div>
          `;
        })
        .join("");
    }
    log.scrollTop = log.scrollHeight;
    return;
  }

  if (gate) gate.hidden = true;
  log.hidden = chatCollapsed;
  updateBarrensComposer();

  if (state.chatChannel === "announcements") {
    log.innerHTML = renderAnnouncementsHtml();
    return;
  }

  // General (all) activity history: up to 120 timestamped entries
  log.innerHTML = state.chatHistory
    .slice(-MAX_GENERAL_HISTORY)
    .map((m) => `<div class="chat-msg ${m.kind}"><span class="chat-ts">${formatTime(m.ts)}</span>${m.html}</div>`)
    .join("");
  log.scrollTop = log.scrollHeight;
}

export async function loadAnnouncements(force = false) {
  if (announcementsLoading) return;
  if (announcementsLoaded && !force) return;
  announcementsLoading = true;
  announcementsError = "";
  if (state.chatChannel === "announcements") renderChatBox();

  const res = await apiRequest("/api/announcements");
  announcementsLoading = false;
  if (!res.ok) {
    announcementsError = res.error || t("MSG_LOAD_ANNOUNCEMENTS_FAILED");
  } else {
    const list = Array.isArray(res.data) ? res.data : (res.data?.announcements || []);
    announcements = [...list].sort((a, b) => {
      if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
      return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
    });
    announcementsLoaded = true;
  }
  if (state.chatChannel === "announcements") renderChatBox();
}

function appendBarrensMessage(msg) {
  if (!msg || typeof msg.id !== "number") return;
  if (barrensMessages.some((existing) => existing.id === msg.id)) return;
  barrensMessages.push(msg);
  if (barrensMessages.length > 150) barrensMessages.shift();

  if (state.chatChannel === "barrens" && !chatCollapsed && isDisclaimerAccepted()) {
    renderChatBox();
  } else {
    barrensUnread += 1;
    updateBarrensIndicators();
  }
}

function removeBarrensMessageById(id) {
  const numId = Number(id);
  const before = barrensMessages.length;
  barrensMessages = barrensMessages.filter((m) => Number(m.id) !== numId);
  if (barrensMessages.length !== before && state.chatChannel === "barrens") {
    renderChatBox();
  }
}

function connectBarrensSocket() {
  if (typeof WebSocket === "undefined") return;
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;

  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  const params = new URLSearchParams();
  if (state.sceneId) params.set("scene", state.sceneId);
  if (state.flavor) params.set("flavor", state.flavor);
  const qs = params.toString();
  const url = `${proto}//${window.location.host}/api/barrens-chat/ws${qs ? `?${qs}` : ""}`;

  let socket;
  try {
    socket = new WebSocket(url);
  } catch (_) {
    scheduleReconnect();
    return;
  }
  ws = socket;
  lastSocketIdentityKey = getIdentityKey();

  socket.addEventListener("open", () => {
    if (ws !== socket) return;
    barrensConnected = true;
    reconnectDelay = 1500;
    updateBarrensIndicators();
    if (pingTimer) clearInterval(pingTimer);
    pingTimer = setInterval(() => {
      if (ws === socket && socket.readyState === WebSocket.OPEN) {
        try { socket.send(JSON.stringify({ type: "ping" })); } catch (_) {}
      }
    }, 45000);
  });

  socket.addEventListener("message", (event) => {
    if (ws !== socket) return;
    let payload;
    try {
      payload = JSON.parse(event.data);
    } catch (_) {
      return;
    }

    if (payload.type === "init") {
      barrensOnline = Number(payload.online || 1);
      if (Array.isArray(payload.messages)) {
        barrensMessages = payload.messages;
      }
      if (payload.chatStatus && (payload.chatStatus === "banned") !== isPunished()) {
        void refreshChatModeration();
      }
      wsCanPost = payload.canPost !== false;
      wsBlockReason = typeof payload.blockReason === "string" ? payload.blockReason : null;
      updateBarrensIndicators();
      if (state.chatChannel === "barrens") renderChatBox();
    } else if (payload.type === "moderation") {
      wsCanPost = payload.canPost !== false;
      wsBlockReason = payload.blockReason;
      updateChatModeration(payload.chatModeration);
    } else if (payload.type === "message" && payload.message) {
      if (typeof payload.online === "number") barrensOnline = payload.online;
      appendBarrensMessage(payload.message);
      updateBarrensIndicators();
    } else if (payload.type === "delete") {
      removeBarrensMessageById(payload.id);
    } else if (payload.type === "presence" || payload.type === "pong") {
      if (typeof payload.online === "number") barrensOnline = payload.online;
      updateBarrensIndicators();
    } else if (payload.type === "error" && payload.message && state.chatChannel === "barrens") {
      const log = document.getElementById("wowChatLog");
      if (log && !log.hidden) {
        log.insertAdjacentHTML("beforeend", `<div class="chat-msg barrens-sys">${escapeHtml(payload.message)}</div>`);
        log.scrollTop = log.scrollHeight;
      }
    }
  });

  socket.addEventListener("close", (event) => {
    if (ws !== socket) return;
    barrensConnected = false;
    if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
    updateBarrensIndicators();
    if (event.code === 4001) void refreshChatModeration();
    if (manualReconnect || event.code === 4001) {
      manualReconnect = false;
      connectBarrensSocket();
    } else {
      scheduleReconnect();
    }
  });

  socket.addEventListener("error", () => {
    try { socket.close(); } catch (_) {}
  });
}

function reconnectBarrensSocketNow() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (!ws || ws.readyState === WebSocket.CLOSED) {
    connectBarrensSocket();
    return;
  }
  manualReconnect = true;
  try { ws.close(); } catch (_) {
    manualReconnect = false;
    ws = null;
    connectBarrensSocket();
  }
}

function scheduleReconnect() {
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    reconnectDelay = Math.min(15000, Math.round(reconnectDelay * 1.6));
    connectBarrensSocket();
  }, reconnectDelay);
}

async function loadBarrensHistoryHttp() {
  try {
    const res = await fetch("/api/barrens-chat/messages", { credentials: "include" });
    if (!res.ok) return;
    const data = await res.json();
    if (Array.isArray(data.messages) && barrensMessages.length === 0) {
      barrensMessages = data.messages;
      if (typeof data.online === "number") barrensOnline = data.online;
      if (state.chatChannel === "barrens") renderChatBox();
    }
  } catch (_) {}
}

async function sendBarrensMessage(rawText) {
  const text = String(rawText || "").trim();
  if (!text) return;
  if (isGuest()) return;

  const activeChar = getActiveCharacter();
  if (!activeChar) return;

  if (state.account.chatModeration?.muted || state.account.chatModeration?.banned || wsCanPost === false) {
    return;
  }

  const author = formatCharacterDisplayName(activeChar);
  const faction = resolveCharacterFactionKey(activeChar);
  const payload = {
    type: "send",
    characterId: activeChar.id,
    author,
    faction,
    flavor: activeChar.flavor || state.flavor || "forever",
    text,
  };

  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
    playSfx("click");
    return;
  }

  // Seamless HTTP POST fallback if socket is reconnecting
  const res = await apiRequest("/api/barrens-chat/messages", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  if (res.ok && res.data?.message) {
    appendBarrensMessage(res.data.message);
    playSfx("click");
  } else if (!res.ok && state.chatChannel === "barrens") {
    const log = document.getElementById("wowChatLog");
    if (log && !log.hidden) {
      log.insertAdjacentHTML("beforeend", `<div class="chat-msg barrens-sys">${escapeHtml(res.error || t("MSG_SEND_FAILED"))}</div>`);
      log.scrollTop = log.scrollHeight;
    }
  }
}

export function openChatReportModal(msg) {
  if (!msg || isPunished()) return;
  if (isGuest()) {
    promptLoginModal(t("MSG_REPORT_BARRENS_TITLE"));
    return;
  }
  pendingReportMessage = msg;
  const modal = document.getElementById("chatReportModal");
  const preview = document.getElementById("chatReportPreview");
  const reasonEl = document.getElementById("chatReportReason");
  const detailsEl = document.getElementById("chatReportDetails");
  const statusEl = document.getElementById("chatReportStatus");
  const submitBtn = document.getElementById("chatReportSubmitBtn");

  if (preview) {
    const isGm = msg.badge === "blizz_gm";
    const facCls = msg.faction === "horde" ? "horde" : (msg.faction === "neutral" ? "neutral" : "alliance");
    const gmIcon = isGm
      ? `<img class="barrens-gm-icon" src="${GM_ICON}" alt="GM" draggable="false" />`
      : "";
    preview.innerHTML = `${gmIcon}<span class="barrens-author ${isGm ? "gm" : facCls}">[${escapeHtml(msg.author)}]</span>: ${escapeHtml(msg.text)}`;
  }
  if (reasonEl) reasonEl.value = "spam";
  if (detailsEl) detailsEl.value = "";
  if (statusEl) {
    statusEl.hidden = true;
    statusEl.textContent = "";
    statusEl.className = "gm-status";
  }
  if (submitBtn) submitBtn.disabled = false;
  if (modal) modal.hidden = false;
}

export function closeChatReportModal() {
  pendingReportMessage = null;
  const modal = document.getElementById("chatReportModal");
  if (modal) modal.hidden = true;
}

async function submitChatReport() {
  if (!pendingReportMessage) return;
  const reasonEl = document.getElementById("chatReportReason");
  const detailsEl = document.getElementById("chatReportDetails");
  const statusEl = document.getElementById("chatReportStatus");
  const submitBtn = document.getElementById("chatReportSubmitBtn");

  const reason = reasonEl?.value || "other";
  const details = (detailsEl?.value || "").trim();

  if (submitBtn) submitBtn.disabled = true;
  if (statusEl) {
    statusEl.hidden = false;
    statusEl.className = "gm-status";
    statusEl.textContent = t("MSG_SUBMITTING_REPORT");
  }

  const res = await apiRequest("/api/barrens-chat/report", {
    method: "POST",
    body: JSON.stringify({
      messageId: pendingReportMessage.id,
      reason,
      ...(details ? { details } : {}),
    }),
  });

  if (submitBtn) submitBtn.disabled = false;

  if (!res.ok) {
    if (statusEl) {
      statusEl.hidden = false;
      statusEl.className = "gm-status error";
      statusEl.textContent = res.error || t("MSG_SUBMIT_REPORT_FAILED");
    }
    return;
  }

  addChatMessage(t("MSG_REPORTED_MESSAGE", { author: escapeHtml(pendingReportMessage.author), reason: escapeHtml(reason) }), "info");
  playSfx("coin");
  closeChatReportModal();
}

async function adminDeleteBarrensMessage(msgId) {
  if (!(isOAuth() && state.account.user?.isAdmin === true)) return;
  const res = await apiRequest(`/api/admin/messages/${encodeURIComponent(msgId)}`, {
    method: "DELETE",
  });
  if (res.ok) {
    removeBarrensMessageById(msgId);
    addChatMessage(t("MSG_DELETED_MESSAGE", { id: escapeHtml(String(msgId)) }), "info");
    playSfx("click");
  }
}

export function switchChatTab(ch) {
  state.chatChannel = ch;
  chatCollapsed = false;
  document.querySelectorAll(".chat-tab").forEach((chatTab) => {
    const act = chatTab.dataset.ch === ch;
    chatTab.classList.toggle("active", act);
    chatTab.setAttribute("aria-selected", act ? "true" : "false");
  });
  renderChatBox();
  if (ch === "announcements") {
    void loadAnnouncements(!announcementsLoaded);
  } else if (ch === "barrens" && isDisclaimerAccepted()) {
    const inp = document.getElementById("barrensMsgInput");
    if (inp && !inp.disabled && !inp.closest("#barrensInputRow")?.hidden) {
      inp.focus();
    }
  }
}

export function initChat() {
  document.querySelectorAll(".chat-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      playSfx("click");
      switchChatTab(tab.dataset.ch || "all");
    });
  });

  document.getElementById("chatCollapseBtn")?.addEventListener("click", () => {
    chatCollapsed = !chatCollapsed;
    playSfx("click");
    renderChatBox();
  });

  document.getElementById("barrensDisclaimerAcceptBtn")?.addEventListener("click", () => {
    playSfx("coin");
    acceptBarrensDisclaimer();
    renderChatBox();
    const inp = document.getElementById("barrensMsgInput");
    if (inp && !inp.disabled && !inp.closest("#barrensInputRow")?.hidden) {
      inp.focus();
    }
  });

  document.getElementById("barrensLoginBtn")?.addEventListener("click", () => {
    playSfx("coin");
    upgradeWithBattlenet();
  });

  document.getElementById("barrensSelectCharBtn")?.addEventListener("click", () => {
    playSfx("click");
    openGlueScreen("char-select");
  });

  document.getElementById("announcementsRefreshBtn")?.addEventListener("click", () => {
    playSfx("click");
    void loadAnnouncements(true);
  });

  document.getElementById("announcementsPostBtn")?.addEventListener("click", () => {
    playSfx("click");
    bus.emit("admin:open", { tab: "announcements" });
  });

  document.getElementById("barrensComposer")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const inp = document.getElementById("barrensMsgInput");
    if (!inp || inp.disabled) return;
    const text = inp.value;
    if (!text.trim()) return;
    inp.value = "";
    void sendBarrensMessage(text);
  });

  document.getElementById("wowChatLog")?.addEventListener("click", (e) => {
    const reportBtn = e.target.closest("[data-report-id]");
    if (reportBtn) {
      const id = Number(reportBtn.dataset.reportId);
      const msg = barrensMessages.find((m) => Number(m.id) === id);
      if (msg) {
        playSfx("click");
        openChatReportModal(msg);
      }
      return;
    }
    const delBtn = e.target.closest("[data-delete-msg-id]");
    if (delBtn) {
      const id = Number(delBtn.dataset.deleteMsgId);
      if (Number.isFinite(id)) {
        playSfx("click");
        void adminDeleteBarrensMessage(id);
      }
    }
  });

  document.getElementById("chatReportCloseBtn")?.addEventListener("click", closeChatReportModal);
  document.getElementById("chatReportCancelBtn")?.addEventListener("click", closeChatReportModal);
  document.getElementById("chatReportSubmitBtn")?.addEventListener("click", () => {
    void submitChatReport();
  });

  bus.on("chat:log", (payload) => {
    if (payload && payload.html) {
      addChatMessage(payload.html, payload.kind || "info");
    }
  });
  bus.on("announcements:changed", () => {
    void loadAnnouncements(true);
  });
  bus.on("barrens:deleteLocal", (id) => {
    removeBarrensMessageById(id);
  });
  bus.on("scene:changed", (scene) => {
    if (ws && ws.readyState === WebSocket.OPEN && scene?.id) {
      try {
        ws.send(JSON.stringify({ type: "presence", sceneId: scene.id, flavor: state.flavor }));
      } catch (_) {}
    }
  });
  bus.on("flavor:changed", () => {
    if (ws && ws.readyState === WebSocket.OPEN && state.flavor) {
      try {
        ws.send(JSON.stringify({ type: "presence", sceneId: state.sceneId, flavor: state.flavor }));
      } catch (_) {}
    }
  });
  bus.on("account:changed", () => {
    const nextIdentity = getIdentityKey();
    if (nextIdentity !== lastSocketIdentityKey) {
      lastSocketIdentityKey = nextIdentity;
      reconnectBarrensSocketNow();
    }
    renderChatBox();
  });

  bus.on("account:moderationChanged", () => {
    renderChatBox();
    if (wsCanPost === false && !state.account.chatModeration?.muted && !isPunished()) {
      reconnectBarrensSocketNow();
    }
  });

  lastSocketIdentityKey = getIdentityKey();
  renderChatBox();
  void loadBarrensHistoryHttp();
  connectBarrensSocket();
}
