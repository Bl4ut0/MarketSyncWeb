import backgroundConfig from "./backgrounds.json";
import { applyPageLanguage } from "./i18n.js";

// The world background. Every scene has an entry in backgrounds.json:
//   static    a still image (the default)
//   video     a looping video; plays only when motion is allowed, otherwise its poster shows
//   animated  reserved; shows its poster until an animation driver is added
// Moving media runs only when the user has animation on, the system does not ask for reduced
// motion, and the screen is not small (no autoplay on phones). The hidden tab pauses video.

const ANIMATION_KEY = "marketsync.animation";
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const smallScreen = window.matchMedia("(max-width: 768px)");
const entries = new Map(backgroundConfig.backgrounds.map((entry) => [entry.id, entry]));

let active = null; // { entry, fallback } for the scene on screen

export function getAnimationSetting() {
  try {
    return localStorage.getItem(ANIMATION_KEY) === "off" ? "off" : "on";
  } catch {
    return "on";
  }
}

export function setAnimationSetting(value) {
  try {
    localStorage.setItem(ANIMATION_KEY, value === "off" ? "off" : "on");
  } catch {
    // Not saved; the choice still applies for this page view.
  }
  paint();
  syncToggle();
}

export function motionAllowed() {
  return getAnimationSetting() === "on" && !reducedMotion.matches && !smallScreen.matches;
}

// Shows the background for a scene. fallback is the scene's own image, used when
// backgrounds.json has no entry for it.
export function showBackground(sceneId, fallback) {
  const entry = entries.get(sceneId) ?? { id: sceneId, type: "static", src: fallback, poster: fallback };
  active = { entry, fallback };
  paint();
}

function imageEl() {
  return document.getElementById("sceneBackdrop");
}

function videoEl() {
  return document.getElementById("sceneVideoBackdrop");
}

function stopVideo(video) {
  if (!video) return;
  video.pause();
  video.hidden = true;
  if (video.hasAttribute("src")) {
    // Removing the source releases the download; it is set again only when motion is allowed.
    video.removeAttribute("src");
    video.load();
  }
}

function paint() {
  if (!active) return;
  const { entry, fallback } = active;
  const img = imageEl();
  const video = videoEl();
  const poster = entry.poster || entry.src || fallback;

  if (entry.type === "video" && entry.src && motionAllowed()) {
    // The poster sits under the video, so there is always a still image.
    if (img) {
      img.src = poster;
      img.hidden = false;
    }
    if (video) {
      if (video.getAttribute("data-current") !== entry.src) {
        video.src = entry.src;
        video.setAttribute("data-current", entry.src);
      }
      video.poster = poster;
      video.hidden = false;
      if (!document.hidden) void video.play?.().catch(() => {});
    }
    return;
  }

  stopVideo(video);
  if (video) video.removeAttribute("data-current");
  if (img) {
    // Static entries show their image. Video and animated entries show their poster.
    const still = entry.type === "static" ? entry.src || poster : poster;
    if (still) img.src = still;
    img.hidden = !still;
  }
}

function syncToggle() {
  const input = document.getElementById("helpMotionToggle");
  if (!input) return;
  input.checked = getAnimationSetting() === "on";
  input.disabled = reducedMotion.matches;
}

// Call once at startup. Pauses video when the tab is hidden and resumes it when shown.
export function initBackground() {
  document.addEventListener("visibilitychange", () => {
    const video = videoEl();
    if (!video || video.hidden) return;
    if (document.hidden) {
      video.pause();
    } else if (motionAllowed()) {
      void video.play?.().catch(() => {});
    }
  });
  for (const query of [reducedMotion, smallScreen]) {
    query.addEventListener("change", () => {
      paint();
      syncToggle();
    });
  }
}

// Adds the animation switch to container. The choice is saved in this browser, next to the
// language choice.
export function initMotionToggle(container) {
  if (!container) return;
  const label = document.createElement("label");
  label.className = "help-motion-toggle";
  label.dataset.i18nTitle = "MOTION_TITLE";

  const input = document.createElement("input");
  input.type = "checkbox";
  input.id = "helpMotionToggle";
  input.addEventListener("change", () => {
    setAnimationSetting(input.checked ? "on" : "off");
  });

  const text = document.createElement("span");
  text.dataset.i18n = "MOTION_LABEL";

  label.append(input, text);
  container.append(label);
  applyPageLanguage(container);
  syncToggle();
}
