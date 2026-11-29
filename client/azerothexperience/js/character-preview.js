const ANALYSIS_EDGE = 480;
const FRAME_EDGE = 960;

function alphaBounds(image) {
  const scale = Math.min(1, ANALYSIS_EDGE / Math.max(image.naturalWidth, image.naturalHeight));
  const thumbnail = document.createElement("canvas");
  thumbnail.width = Math.max(1, Math.round(image.naturalWidth * scale));
  thumbnail.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const { width, height } = thumbnail;
  const context = thumbnail.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(image, 0, 0, width, height);
  const { data } = context.getImageData(0, 0, width, height);
  let left = width;
  let right = -1;
  let top = height;
  let bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] < 12) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  if (right < left || bottom < top) return null;

  // Expand beyond the solid silhouette to preserve its soft, antialiased edges.
  const pad = Math.max(2, Math.ceil(Math.max(right - left, bottom - top) * 0.035));
  const x = Math.floor(Math.max(0, left - pad) * image.naturalWidth / width);
  const y = Math.floor(Math.max(0, top - pad) * image.naturalHeight / height);
  const endX = Math.ceil(Math.min(width, right + 1 + pad) * image.naturalWidth / width);
  const endY = Math.ceil(Math.min(height, bottom + 1 + pad) * image.naturalHeight / height);
  if (!x && !y && endX === image.naturalWidth && endY === image.naturalHeight) return null;
  return { x, y, width: endX - x, height: endY - y };
}

async function frameForRender(render) {
  await render.decode();
  const url = render.currentSrc || render.src;
  let image = render;
  if (new URL(url).origin !== window.location.origin) {
    // A failed cross-origin frame request must leave the regular image usable.
    image = new Image();
    image.crossOrigin = "anonymous";
    image.src = url;
    await image.decode();
  }

  const bounds = alphaBounds(image);
  if (!bounds) return null;
  const frame = document.createElement("canvas");
  const scale = Math.min(1, FRAME_EDGE / Math.max(bounds.width, bounds.height));
  frame.width = Math.max(1, Math.round(bounds.width * scale));
  frame.height = Math.max(1, Math.round(bounds.height * scale));
  const context = frame.getContext("2d");
  if (!context) return null;
  context.drawImage(image, bounds.x, bounds.y, bounds.width, bounds.height, 0, 0, frame.width, frame.height);
  return frame;
}

export function enhanceCharacterPreview(preview) {
  const render = preview?.querySelector(".character-armory-render");
  if (!render) return;

  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  preview.addEventListener("pointermove", (event) => {
    if (reducedMotion.matches || event.pointerType === "touch") return;
    const rect = preview.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = (event.clientX - rect.left) / rect.width - 0.5;
    const y = (event.clientY - rect.top) / rect.height - 0.5;
    preview.style.setProperty("--preview-shift-x", `${x * 7}px`);
    preview.style.setProperty("--preview-shift-y", `${y * 5}px`);
    preview.style.setProperty("--preview-tilt", `${x * 3}deg`);
  });
  preview.addEventListener("pointerleave", () => {
    for (const name of ["--preview-shift-x", "--preview-shift-y", "--preview-tilt"]) preview.style.removeProperty(name);
  });

  void frameForRender(render).then((frame) => {
    if (!frame || !preview.isConnected || render.hidden) return;
    frame.className = "character-armory-frame";
    frame.setAttribute("aria-hidden", "true");
    preview.append(frame);
    preview.classList.add("has-armory-frame");
  }).catch(() => {
    // Keep the original render if it can't be decoded or read by canvas.
  });
}
