// SPDX-License-Identifier: MIT
// Default Configuration
let currentSelector = '.marker-popup-aeon-content, .site-sensor, .dashboard-block, .layout-item:not(.dashboard-block .layout-item)';
let overlaysEnabled = true;
let observer = null;
let overlayUpdateTimer = null;
let activeCaptureCount = 0;

// Initialize content script settings
function init() {
  chrome.storage.local.get(['overlaysEnabled'], (res) => {
    if (res.overlaysEnabled !== undefined) overlaysEnabled = res.overlaysEnabled;

    setupObserver();
    updateOverlays();

    // Add interval polling to cover cases where MutationObserver doesn't fire (e.g. style/visibility toggles)
    setInterval(() => {
      if (activeCaptureCount === 0) updateOverlays();
    }, 1500);
  });
}

// Watch for storage changes from the extension popup
chrome.storage.onChanged.addListener((changes) => {
  if (changes.overlaysEnabled) {
    overlaysEnabled = changes.overlaysEnabled.newValue;
    updateOverlays();
  }
});

function isInternalCaptureNode(node) {
  if (!node || node.nodeType !== Node.ELEMENT_NODE) return false;
  if (node.classList.contains('glopic-overlay-container') || node.classList.contains('html2canvas-container')) {
    return true;
  }
  return typeof node.id === 'string' && node.id.startsWith('glopic-temp-container-');
}

function scheduleOverlayUpdate() {
  if (activeCaptureCount > 0 || overlayUpdateTimer !== null) return;
  overlayUpdateTimer = setTimeout(() => {
    overlayUpdateTimer = null;
    if (activeCaptureCount === 0) {
      updateOverlays();
    }
  }, 150);
}

// Setup MutationObserver to watch for dynamic DOM additions
function setupObserver() {
  if (observer) observer.disconnect();

  observer = new MutationObserver((mutations) => {
    if (activeCaptureCount > 0) return;
    // Ignore DOM mutations caused by our own overlays or capture containers
    const hasRelevantMutation = mutations.some((mutation) => {
      if (isInternalCaptureNode(mutation.target)) return false;
      for (const node of mutation.addedNodes) {
        if (!isInternalCaptureNode(node)) return true;
      }
      for (const node of mutation.removedNodes) {
        if (!isInternalCaptureNode(node)) return true;
      }
      return false;
    });
    if (hasRelevantMutation) {
      scheduleOverlayUpdate();
    }
  });

  observer.observe(document.body, {
    childList: true,
    subtree: true
  });
}

// Injects the overlay buttons to card elements matching the active selector
function updateOverlays() {
  if (!overlaysEnabled) {
    // Remove all overlays if disabled
    document.querySelectorAll('.glopic-overlay-container').forEach(el => el.remove());
    document.querySelectorAll('.glopic-target').forEach(el => {
      el.classList.remove('glopic-target');
      if (el.dataset.glopicPositionRestored) {
        el.style.position = '';
        delete el.dataset.glopicPositionRestored;
      }
    });
    return;
  }

  try {
    const targets = document.querySelectorAll(currentSelector);

    // Pre-collect exact grid containers (the immediate parent of each .dashboard-block card)
    const gridContainers = new Set();
    targets.forEach(target => {
      if (target.classList.contains('dashboard-block') && target.parentElement) {
        gridContainers.add(target.parentElement);
      }
    });

    const dashboardBlocks = [];

    targets.forEach(target => {
      // Ignore elements inside any temporary capture containers
      if (target.closest('[id^="glopic-temp-container-"]')) {
        return;
      }

      // Check if this target is nested inside another card target (excluding actual grid containers)
      let parentEl = target.parentElement;
      let isNestedTarget = false;
      while (parentEl) {
        if (parentEl.closest('[id^="glopic-temp-container-"]')) {
          break;
        }
        if (parentEl.classList.contains('glopic-target')) {
          // If the parent is a grid container, it is allowed to contain child targets.
          // Otherwise, if it's a regular card target, we skip the nested child to prevent duplicate overlays.
          if (!gridContainers.has(parentEl) && !parentEl.classList.contains('gridster')) {
            isNestedTarget = true;
            break;
          }
        }
        parentEl = parentEl.parentElement;
      }

      if (isNestedTarget) {
        return;
      }

      if (target.classList.contains('dashboard-block')) {
        dashboardBlocks.push(target);
      }

      target.classList.add('glopic-target');
      try {
        const win = target.ownerDocument.defaultView || window;
        if (win.getComputedStyle(target).position === 'static') {
          target.style.position = 'relative';
          target.dataset.glopicPositionRestored = 'true';
        }
      } catch (e) { }

      // Check if overlay is already injected (HTML elements use child check; SVG use data attribute)
      if (!target.querySelector(':scope > .glopic-overlay-container') && !target.dataset.glopicInjected) {
        createOverlay(target);
      }
    });

    // Handle container-level overlays dynamically for the parent of dashboard blocks
    if (dashboardBlocks.length > 0) {
      const parents = new Map();
      dashboardBlocks.forEach(block => {
        if (block.parentElement) {
          const parent = block.parentElement;
          parents.set(parent, (parents.get(parent) || 0) + 1);
        }
      });

      parents.forEach((count, parent) => {
        // Skip container-level overlay if the parent container has only 1 card
        if (count <= 1) {
          return;
        }

        // Double check it's not a temp container
        if (parent.closest('[id^="glopic-temp-container-"]')) {
          return;
        }
        parent.classList.add('glopic-target');
        try {
          const win = parent.ownerDocument.defaultView || window;
          if (win.getComputedStyle(parent).position === 'static') {
            parent.style.position = 'relative';
            parent.dataset.glopicPositionRestored = 'true';
          }
        } catch (e) { }

        if (!parent.querySelector(':scope > .glopic-overlay-container') && !parent.dataset.glopicInjected) {
          createOverlay(parent);
        }
      });
    }
  } catch (err) {
    console.error('Glo-pic Capture: Invalid selector ', currentSelector, err);
  }
}

// Helper to extract a friendly title for the card
function getCardTitle(element) {
  // If this is a container of multiple dashboard blocks, return the document title
  if (element.querySelectorAll('.dashboard-block').length > 1) {
    return document.title.trim() || 'Dashboard';
  }

  // Try to find a header container title (like #containerHeader th or .containerHeader th)
  const headerTh = element.querySelector('#containerHeader th, .containerHeader th');
  if (headerTh && headerTh.textContent.trim()) {
    return headerTh.textContent.trim();
  }

  // Check if it's a dashboard widget
  const widget = element.hasAttribute('widget-id') ? element : element.querySelector('[widget-id]');
  if (widget) {
    return 'Widget ' + widget.getAttribute('widget-id');
  }

  // Try to find custom text identifiers inside the card
  // 1. Text of bold span (like "Aeon Văn Giang")
  const boldSpan = element.querySelector('span[style*="bold"]');
  if (boldSpan && boldSpan.textContent.trim()) {
    return boldSpan.textContent.trim();
  }

  // 2. Serial number / name of sensor (e.g. Power_MDB-1F)
  const serialSpan = element.querySelector('.circle-bottom-info span');
  if (serialSpan && serialSpan.textContent.trim()) {
    return serialSpan.textContent.trim();
  }

  // 3. ID or class name
  if (element.id) return element.id;

  // 4. Default fallback: first header or text slice
  const text = element.textContent.trim().split('\n')[0].substring(0, 20);
  return text || 'Unnamed Card';
}

// Create and append the floating button overlay
// Create and append the floating button overlay
function createOverlay(cardElement) {
  const isContainer = cardElement.querySelectorAll('.dashboard-block').length > 1 || cardElement.classList.contains('gridster');
  const suffix = isContainer ? ' All' : '';

  const container = document.createElement('div');
  container.className = 'glopic-overlay-container';
  if (isContainer) {
    container.classList.add('glopic-container-overlay');
  }
  container.setAttribute('data-html2canvas-ignore', 'true'); // Exclude from screenshots!

  // Copy button
  const copyBtn = document.createElement('button');
  copyBtn.className = 'glopic-btn glopic-btn-copy';
  copyBtn.title = isContainer ? 'Copy All Cards Screenshot' : 'Copy Card Screenshot';
  copyBtn.innerHTML = `
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
      <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
    </svg>
    <span>Copy${suffix}</span>
  `;

  // Download button
  const downloadBtn = document.createElement('button');
  downloadBtn.className = 'glopic-btn glopic-btn-download';
  downloadBtn.title = isContainer ? 'Download All Cards Screenshot' : 'Download Card Screenshot';
  downloadBtn.innerHTML = `
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
      <polyline points="7 10 12 15 17 10"></polyline>
      <line x1="12" y1="15" x2="12" y2="3"></line>
    </svg>
    <span>Download${suffix}</span>
  `;

  // Update button
  const updateBtn = document.createElement('button');
  updateBtn.className = 'glopic-btn glopic-btn-update';
  updateBtn.title = isContainer ? 'Update All Cards' : 'Update/Flash Card';
  updateBtn.innerHTML = `
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
      <path d="M23 4v6h-6"></path>
      <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"></path>
    </svg>
    <span>Update${suffix}</span>
  `;

  // Action: Copy Screenshot
  copyBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    e.preventDefault();
    captureAndCopy(cardElement, copyBtn);
  });

  // Action: Download Screenshot
  downloadBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    e.preventDefault();
    captureAndDownload(cardElement, downloadBtn);
  });

  // Action: Flash/Update card
  updateBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    e.preventDefault();

    // Animate spinner
    const svg = updateBtn.querySelector('svg');
    svg.classList.add('glopic-spin');

    // Visual flash
    if (isContainer) {
      cardElement.querySelectorAll('.dashboard-block').forEach(el => el.classList.add('glopic-flashing'));
    } else {
      cardElement.classList.add('glopic-flashing');
    }

    // Simulate updating values or re-render
    setTimeout(() => {
      svg.classList.remove('glopic-spin');
      if (isContainer) {
        cardElement.querySelectorAll('.dashboard-block').forEach(el => el.classList.remove('glopic-flashing'));
      } else {
        cardElement.classList.remove('glopic-flashing');
      }

      // Notify extension popup if open
      chrome.runtime.sendMessage({
        type: 'CARD_UPDATED',
        cardTitle: getCardTitle(cardElement)
      }).catch(() => { }); // Ignore error if popup is closed
    }, 600);
  });

  container.appendChild(copyBtn);
  container.appendChild(downloadBtn); // Download is in the middle
  container.appendChild(updateBtn);

  cardElement.appendChild(container);

  // Adjust sizing on hover in case width was 0 during creation (e.g. initially hidden popups)
  cardElement.addEventListener('mouseenter', () => {
    if (cardElement.clientWidth < 180) { // Hide text if width is too small
      container.classList.add('glopic-small');
    } else {
      container.classList.remove('glopic-small');
    }
  });
}

// In-memory cache & in-flight deduplication for cross-origin images
const IMAGE_CACHE_MAX_ENTRIES = 200;
const fetchedImageCache = new Map();

function fetchImageBase64Cached(url) {
  if (fetchedImageCache.has(url)) {
    return fetchedImageCache.get(url);
  }

  const promise = new Promise((resolve) => {
    chrome.runtime.sendMessage({ type: 'FETCH_IMAGE_BASE64', url }, (res) => {
      if (chrome.runtime.lastError || !res || res.error || !res.dataUrl) {
        fetchedImageCache.delete(url);
        resolve(null);
      } else {
        resolve(res.dataUrl);
      }
    });
  });

  if (fetchedImageCache.size >= IMAGE_CACHE_MAX_ENTRIES) {
    const oldestKey = fetchedImageCache.keys().next().value;
    fetchedImageCache.delete(oldestKey);
  }
  fetchedImageCache.set(url, promise);
  return promise;
}

function isCrossOriginHttpUrl(url, pageOrigin) {
  if (!url || (!url.startsWith('http://') && !url.startsWith('https://'))) {
    return false;
  }
  try {
    return new URL(url).origin !== pageOrigin;
  } catch (e) {
    return false;
  }
}

const SVG_URL_REGEX = /\.svg(?:[?#]|$)/i;
const RASTER_URL_REGEX = /\.(?:png|jpe?g|webp|gif|avif|bmp|ico)(?:[?#]|$)/i;

function extractCssBgUrls(cssValue) {
  if (!cssValue || cssValue === 'none' || !cssValue.includes('url(')) return [];
  const urls = [];
  let idx = 0;
  while (idx < cssValue.length) {
    const start = cssValue.indexOf('url(', idx);
    if (start === -1) break;
    let pos = start + 4;
    while (pos < cssValue.length && /\s/.test(cssValue[pos])) pos++;
    if (pos >= cssValue.length) break;

    const quote = cssValue[pos];
    let rawUrl = '';
    if (quote === '"' || quote === "'") {
      pos++;
      let end = pos;
      while (end < cssValue.length) {
        if (cssValue[end] === '\\') {
          end += 2;
          continue;
        }
        if (cssValue[end] === quote) break;
        end++;
      }
      rawUrl = cssValue.slice(pos, end);
      const closeIdx = cssValue.indexOf(')', end + 1);
      idx = closeIdx === -1 ? cssValue.length : closeIdx + 1;
    } else {
      const end = cssValue.indexOf(')', pos);
      if (end === -1) break;
      rawUrl = cssValue.slice(pos, end).trim();
      idx = end + 1;
    }

    if (rawUrl && (rawUrl.startsWith('http://') || rawUrl.startsWith('https://') || rawUrl.startsWith('data:image/svg+xml') || rawUrl.startsWith('blob:') || rawUrl.startsWith('/'))) {
      urls.push(rawUrl);
    }
  }
  return urls;
}

const svgToPngCache = new Map();
const nonSvgImgUrlCache = new Set();
const svgSpriteTextCache = new Map();

function decodeSvgDataUrlToText(dataUrl) {
  try {
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx === -1) return null;
    const meta = dataUrl.slice(0, commaIdx);
    const payload = dataUrl.slice(commaIdx + 1);
    if (meta.includes(';base64')) {
      const bin = atob(payload);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) {
        bytes[i] = bin.charCodeAt(i);
      }
      return new TextDecoder('utf-8').decode(bytes);
    }
    return decodeURIComponent(payload);
  } catch (e) {
    return null;
  }
}

function parseSvgNumericDim(rawVal) {
  if (!rawVal || rawVal.includes('%')) return 0;
  const num = parseFloat(rawVal);
  return Number.isFinite(num) && num > 0 ? num : 0;
}

// Ensure an SVG document has explicit pixel width/height matching its aspect ratio so Canvas/html2canvas never renders it 0x0
function ensureExplicitSvgDimensions(svgText, targetMaxDim) {
  const match = svgText.match(/<svg\b([^>]*)>/i);
  if (!match) return null;

  const attrs = match[1];
  const wMatch = attrs.match(/\bwidth\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
  const hMatch = attrs.match(/\bheight\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
  const vbMatch = attrs.match(/\bviewBox\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);

  const wAttr = wMatch ? parseSvgNumericDim(wMatch[1] ?? wMatch[2] ?? wMatch[3]) : 0;
  const hAttr = hMatch ? parseSvgNumericDim(hMatch[1] ?? hMatch[2] ?? hMatch[3]) : 0;
  let vbW = 0;
  let vbH = 0;
  if (vbMatch) {
    const parts = (vbMatch[1] ?? vbMatch[2] ?? vbMatch[3] ?? '').trim().split(/[\s,]+/).map(Number);
    if (parts.length === 4 && parts[2] > 0 && parts[3] > 0) {
      vbW = parts[2];
      vbH = parts[3];
    }
  }

  let aspect = 1;
  if (wAttr > 0 && hAttr > 0) {
    aspect = wAttr / hAttr;
  } else if (vbW > 0 && vbH > 0) {
    aspect = vbW / vbH;
  }

  const outW = aspect >= 1 ? targetMaxDim : Math.max(1, Math.round(targetMaxDim * aspect));
  const outH = aspect >= 1 ? Math.max(1, Math.round(targetMaxDim / aspect)) : targetMaxDim;

  let cleanedAttrs = attrs
    .replace(/\s*\bwidth\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\s*\bheight\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  if (!/\bxmlns\s*=/i.test(cleanedAttrs)) {
    cleanedAttrs += ' xmlns="http://www.w3.org/2000/svg"';
  }
  if (!vbMatch && wAttr > 0 && hAttr > 0) {
    cleanedAttrs += ` viewBox="0 0 ${wAttr} ${hAttr}"`;
  }

  const updatedTag = `<svg${cleanedAttrs} width="${outW}" height="${outH}">`;
  return {
    svgText: svgText.slice(0, match.index) + updatedTag + svgText.slice(match.index + match[0].length),
    outW,
    outH
  };
}

function rasterizeSvgToPngDataUrl(svgSrc, targetMaxDim) {
  const dimBucket = Math.max(48, Math.min(1536, Math.ceil(Math.max(16, targetMaxDim || 32) * 3 / 16) * 16));
  const cacheKey = `${svgSrc}|${dimBucket}`;
  if (svgToPngCache.has(cacheKey)) {
    return svgToPngCache.get(cacheKey);
  }

  const promise = (async () => {
    try {
      let svgText = null;
      if (svgSrc.startsWith('data:image/svg+xml')) {
        svgText = decodeSvgDataUrlToText(svgSrc);
      } else if (isCrossOriginHttpUrl(svgSrc, window.location.origin)) {
        const fetched = await fetchImageBase64Cached(svgSrc);
        if (fetched && fetched.startsWith('data:image/svg+xml')) {
          svgText = decodeSvgDataUrlToText(fetched);
        }
      } else {
        const resp = await Promise.race([
          fetch(svgSrc, { cache: 'force-cache' }),
          new Promise((_, rej) => setTimeout(() => rej(new Error('svg fetch timeout')), 1200))
        ]);
        if (!resp || !resp.ok) return null;
        const ct = (resp.headers.get('content-type') || '').toLowerCase();
        if (!ct.includes('svg') && !SVG_URL_REGEX.test(svgSrc)) return null;
        svgText = await resp.text();
      }

      if (!svgText) return null;
      const sized = ensureExplicitSvgDimensions(svgText, dimBucket);
      if (!sized) return null;

      const img = new Image();
      const loaded = new Promise((resolve) => {
        img.onload = () => resolve(true);
        img.onerror = () => resolve(false);
      });
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(sized.svgText);

      const ok = await Promise.race([
        loaded,
        new Promise((resolve) => setTimeout(() => resolve(false), 800))
      ]);
      if (!ok) return null;

      const cv = document.createElement('canvas');
      cv.width = sized.outW;
      cv.height = sized.outH;
      const ctx = cv.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(img, 0, 0, sized.outW, sized.outH);
      return cv.toDataURL('image/png');
    } catch (e) {
      return null;
    }
  })();

  if (svgToPngCache.size >= IMAGE_CACHE_MAX_ENTRIES) {
    const oldestKey = svgToPngCache.keys().next().value;
    svgToPngCache.delete(oldestKey);
  }
  svgToPngCache.set(cacheKey, promise);
  return promise;
}

function fetchSvgSpriteTextCached(absUrl) {
  if (svgSpriteTextCache.has(absUrl)) {
    return svgSpriteTextCache.get(absUrl);
  }
  const promise = (async () => {
    try {
      if (absUrl.startsWith('data:image/svg+xml')) {
        return decodeSvgDataUrlToText(absUrl);
      }
      if (isCrossOriginHttpUrl(absUrl, window.location.origin)) {
        const fetched = await fetchImageBase64Cached(absUrl);
        return (fetched && fetched.startsWith('data:image/svg+xml')) ? decodeSvgDataUrlToText(fetched) : null;
      }
      const resp = await Promise.race([
        fetch(absUrl, { cache: 'force-cache' }),
        new Promise((_, rej) => setTimeout(() => rej(new Error('sprite fetch timeout')), 1200))
      ]);
      if (!resp || !resp.ok) return null;
      return await resp.text();
    } catch (e) {
      return null;
    }
  })();
  if (svgSpriteTextCache.size >= 50) {
    const oldestKey = svgSpriteTextCache.keys().next().value;
    svgSpriteTextCache.delete(oldestKey);
  }
  svgSpriteTextCache.set(absUrl, promise);
  return promise;
}

async function rasterizeCssMaskTarget(target, pageOrigin) {
  const urls = extractCssBgUrls(target.maskImg);
  if (urls.length === 0) return;
  let maskSrc = urls[0];
  if (isCrossOriginHttpUrl(maskSrc, pageOrigin)) {
    const fetched = await fetchImageBase64Cached(maskSrc);
    if (!fetched) return;
    maskSrc = fetched.startsWith('data:image/svg+xml')
      ? ((await rasterizeSvgToPngDataUrl(fetched, target.maxDim)) || fetched)
      : fetched;
  } else if (SVG_URL_REGEX.test(maskSrc) || maskSrc.startsWith('data:image/svg+xml') || !RASTER_URL_REGEX.test(maskSrc)) {
    const png = await rasterizeSvgToPngDataUrl(maskSrc, target.maxDim);
    if (png) maskSrc = png;
  }

  const outW = Math.max(24, Math.round((target.width || target.maxDim || 24) * 3));
  const outH = Math.max(24, Math.round((target.height || target.maxDim || 24) * 3));
  const img = new Image();
  const ok = await Promise.race([
    new Promise((resolve) => {
      img.onload = () => resolve(true);
      img.onerror = () => resolve(false);
      img.src = maskSrc;
    }),
    new Promise((resolve) => setTimeout(() => resolve(false), 800))
  ]);
  if (!ok) return;

  const cv = document.createElement('canvas');
  cv.width = outW;
  cv.height = outH;
  const ctx = cv.getContext('2d');
  if (!ctx) return;
  ctx.drawImage(img, 0, 0, outW, outH);
  ctx.globalCompositeOperation = 'source-in';
  ctx.fillStyle = target.bgColor || '#000000';
  ctx.fillRect(0, 0, outW, outH);
  const maskedPng = cv.toDataURL('image/png');

  target.el.style.backgroundImage = `url("${maskedPng}")`;
  target.el.style.backgroundColor = 'transparent';
  target.el.style.backgroundSize = target.maskSize && target.maskSize !== 'auto' ? target.maskSize : '100% 100%';
  target.el.style.backgroundPosition = target.maskPosition || 'center';
  target.el.style.backgroundRepeat = target.maskRepeat || 'no-repeat';
  target.el.style.maskImage = 'none';
  target.el.style.webkitMaskImage = 'none';
}

// Pre-fetch external cross-origin images, resolve external SVG sprites, rasterize SVG background/mask URLs for html2canvas
async function prepareImagesForCapture(element, bgImageTargets = [], liveLoadedImgs = null, externalSvgCandidates = [], maskImageTargets = []) {
  const imgs = element.querySelectorAll('img');
  if (imgs.length === 0 && bgImageTargets.length === 0 && externalSvgCandidates.length === 0 && maskImageTargets.length === 0) {
    return [];
  }

  const pageOrigin = window.location.origin;
  const fetchTasks = [];
  const decodeTargets = [];

  for (const img of imgs) {
    const src = img.src;
    if (!src) continue;
    if (img.classList.contains('glopic-rasterized-svg')) {
      decodeTargets.push(img);
      continue;
    }

    const rect = img.getBoundingClientRect();
    const imgMaxDim = Math.max(
      rect.width || parseFloat(img.style.width) || img.width || 0,
      rect.height || parseFloat(img.style.height) || img.height || 0
    );
    if (isCrossOriginHttpUrl(src, pageOrigin)) {
      fetchTasks.push(
        fetchImageBase64Cached(src).then(async (dataUrl) => {
          if (dataUrl) {
            const finalUrl = dataUrl.startsWith('data:image/svg+xml')
              ? ((await rasterizeSvgToPngDataUrl(dataUrl, imgMaxDim)) || dataUrl)
              : dataUrl;
            img.src = finalUrl;
            img.removeAttribute('srcset');
            decodeTargets.push(img);
          } else if (!liveLoadedImgs || !liveLoadedImgs.has(img)) {
            // Strip failed cross-origin src only when the live image hadn't loaded either
            img.removeAttribute('src');
            img.removeAttribute('srcset');
          }
        })
      );
      continue;
    }

    const isExplicitSvg = src.startsWith('data:image/svg+xml') || SVG_URL_REGEX.test(src);
    const maybeExtensionlessSvg = !src.startsWith('data:') && !RASTER_URL_REGEX.test(src) && !nonSvgImgUrlCache.has(src);
    if (isExplicitSvg || maybeExtensionlessSvg) {
      fetchTasks.push(
        rasterizeSvgToPngDataUrl(src, imgMaxDim).then((pngUrl) => {
          if (pngUrl) {
            img.src = pngUrl;
            img.removeAttribute('srcset');
            decodeTargets.push(img);
          } else {
            if (!isExplicitSvg) nonSvgImgUrlCache.add(src);
            if (src.startsWith('data:image/svg+xml')) {
              decodeTargets.push(img);
            }
          }
        })
      );
    }
  }

  for (const target of bgImageTargets) {
    const urls = [...new Set(extractCssBgUrls(target.bgImg))];
    if (urls.length === 0) continue;

    fetchTasks.push((async () => {
      const resolvedPairs = await Promise.all(urls.map(async (rawUrl) => {
        let replacement = null;
        if (isCrossOriginHttpUrl(rawUrl, pageOrigin)) {
          const fetched = await fetchImageBase64Cached(rawUrl);
          if (fetched) {
            replacement = fetched.startsWith('data:image/svg+xml')
              ? ((await rasterizeSvgToPngDataUrl(fetched, target.maxDim)) || fetched)
              : fetched;
          }
        } else if (SVG_URL_REGEX.test(rawUrl) || rawUrl.startsWith('data:image/svg+xml') || !RASTER_URL_REGEX.test(rawUrl)) {
          replacement = await rasterizeSvgToPngDataUrl(rawUrl, target.maxDim);
        }
        return [rawUrl, replacement];
      }));

      let nextBg = target.bgImg;
      let changed = false;
      for (const [rawUrl, replacement] of resolvedPairs) {
        if (replacement) {
          nextBg = nextBg.split(rawUrl).join(replacement);
          changed = true;
        }
      }
      if (changed) {
        target.bgImg = nextBg;
        target.el.style.backgroundImage = nextBg;
      }
    })());
  }

  for (const target of maskImageTargets) {
    fetchTasks.push(rasterizeCssMaskTarget(target, pageOrigin));
  }

  for (const candidate of externalSvgCandidates) {
    const { svgClone, sourceSvg, inlineStyle } = candidate;
    if (!svgClone || !svgClone.parentNode) continue;
    fetchTasks.push((async () => {
      const uses = svgClone.querySelectorAll('use');
      const sourceDoc = sourceSvg ? sourceSvg.ownerDocument : document;
      const baseHref = (sourceDoc && sourceDoc.baseURI) || window.location.href;
      let defsEl = svgClone.querySelector('defs');
      const ensureDefs = () => {
        if (!defsEl) {
          defsEl = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
          svgClone.insertBefore(defsEl, svgClone.firstChild);
        }
        return defsEl;
      };

      for (let i = 0; i < uses.length; i++) {
        const useEl = uses[i];
        const hrefAttr = useEl.hasAttribute('href') ? 'href' : 'xlink:href';
        const rawHref = useEl.getAttribute(hrefAttr);
        if (!rawHref || rawHref.startsWith('#')) continue;
        const hashIdx = rawHref.indexOf('#');
        if (hashIdx === -1) continue;
        const filePart = rawHref.slice(0, hashIdx);
        const fragId = rawHref.slice(hashIdx + 1);
        if (!fragId) continue;

        let absUrl = filePart;
        try {
          absUrl = new URL(filePart, baseHref).href;
        } catch (e) { }

        const spriteText = await fetchSvgSpriteTextCached(absUrl);
        if (!spriteText) return;
        const spriteDoc = new DOMParser().parseFromString(spriteText, 'image/svg+xml');
        const escapedFrag = fragId.replace(/"/g, '\\"');
        const sym = spriteDoc.getElementById(fragId) || spriteDoc.querySelector(`[id="${escapedFrag}"]`);
        if (!sym) return;

        useEl.setAttribute('href', '#' + fragId);
        if (useEl.hasAttribute('xlink:href')) {
          useEl.setAttribute('xlink:href', '#' + fragId);
        }
        if (!svgClone.querySelector(`[id="${escapedFrag}"]`)) {
          ensureDefs().appendChild(document.importNode(sym, true));
        }
        inlineExternalSvgRefs(svgClone, spriteDoc);
      }

      if (!isSelfContainedSvgClone(svgClone, sourceDoc)) return;
      const serialized = finalizeSelfContainedSvgCloneToImg(svgClone, inlineStyle);
      if (serialized) {
        decodeTargets.push(serialized);
      }
    })());
  }

  if (fetchTasks.length > 0) {
    await Promise.all(fetchTasks);
  }
  return decodeTargets;
}

const SVG_SYNC_ATTRS = [
  'fill', 'fill-opacity', 'fill-rule', 'clip-rule', 'stroke', 'stroke-width', 'stroke-opacity',
  'stroke-dasharray', 'stroke-dashoffset', 'stroke-linejoin', 'stroke-linecap',
  'opacity', 'display', 'visibility', 'font-size', 'font-family', 'font-weight', 'text-anchor'
];
const SVG_PX_STRIP_ATTRS = new Set(['stroke-width', 'font-size', 'stroke-dasharray', 'stroke-dashoffset']);
const SVG_DEFAULT_VALUES = {
  'fill-opacity': '1',
  'stroke-opacity': '1',
  'stroke-dasharray': 'none',
  'stroke-dashoffset': '0px',
  'opacity': '1',
  'display': 'inline',
  'visibility': 'visible'
};

const SVG_ROOT_KEEP_CSS_PROPS = [
  'color', 'fill', 'fill-opacity', 'fill-rule', 'clip-rule',
  'stroke', 'stroke-width', 'stroke-opacity', 'stroke-dasharray',
  'stroke-dashoffset', 'stroke-linejoin', 'stroke-linecap',
  'font-family', 'font-size', 'font-weight', 'text-anchor',
  'shape-rendering', 'image-rendering', 'vector-effect'
];

const SVG_LAYOUT_CSS_PROPS = [
  'display', 'position', 'top', 'right', 'bottom', 'left',
  'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
  'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  'border-top-width', 'border-top-style', 'border-top-color',
  'border-right-width', 'border-right-style', 'border-right-color',
  'border-bottom-width', 'border-bottom-style', 'border-bottom-color',
  'border-left-width', 'border-left-style', 'border-left-color',
  'border-radius', 'box-shadow',
  'background-color', 'background-image', 'background-size', 'background-position', 'background-repeat',
  'vertical-align', 'float', 'clear', 'transform', 'transform-origin',
  'translate', 'scale', 'rotate',
  'opacity', 'visibility', 'z-index', 'flex-grow', 'flex-shrink',
  'flex-basis', 'align-self', 'grid-column', 'grid-row'
];

// Expand SVG viewBox when overflow:visible lets graphics draw outside viewBox (e.g. negative transforms/strokes)
function computeSvgOverflowAdjustment(sourceSvg, computedStyle, width, height) {
  const padL = parseFloat(computedStyle.getPropertyValue('padding-left')) || 0;
  const padR = parseFloat(computedStyle.getPropertyValue('padding-right')) || 0;
  const padT = parseFloat(computedStyle.getPropertyValue('padding-top')) || 0;
  const padB = parseFloat(computedStyle.getPropertyValue('padding-bottom')) || 0;
  const bdrL = parseFloat(computedStyle.getPropertyValue('border-left-width')) || 0;
  const bdrR = parseFloat(computedStyle.getPropertyValue('border-right-width')) || 0;
  const bdrT = parseFloat(computedStyle.getPropertyValue('border-top-width')) || 0;
  const bdrB = parseFloat(computedStyle.getPropertyValue('border-bottom-width')) || 0;

  const contentW = Math.max(1, width - padL - padR - bdrL - bdrR);
  const contentH = Math.max(1, height - padT - padB - bdrT - bdrB);
  const base = { viewBoxStr: null, contentW, contentH, imgW: width, imgH: height, leftPx: 0, rightPx: 0, topPx: 0, bottomPx: 0 };

  const overflowX = computedStyle.getPropertyValue('overflow-x');
  const overflowY = computedStyle.getPropertyValue('overflow-y');
  if (overflowX !== 'visible' && overflowY !== 'visible') {
    return base;
  }

  let vbX = 0;
  let vbY = 0;
  let vbW = contentW;
  let vbH = contentH;
  try {
    const vb = sourceSvg.viewBox && sourceSvg.viewBox.baseVal;
    if (vb && vb.width > 0 && vb.height > 0) {
      vbX = vb.x;
      vbY = vb.y;
      vbW = vb.width;
      vbH = vb.height;
    }
  } catch (e) { }

  let bb = null;
  try {
    bb = sourceSvg.getBBox();
  } catch (e) {
    return base;
  }
  if (!bb || (bb.width <= 0 && bb.height <= 0)) {
    return base;
  }

  // Approximate half-stroke bleed from both XML attributes and computed CSS styles
  const win = (sourceSvg.ownerDocument && sourceSvg.ownerDocument.defaultView) || window;
  let maxHalfStroke = 0;
  const stroked = sourceSvg.querySelectorAll('[stroke], path, circle, rect, ellipse, polygon, polyline, line');
  for (let i = 0; i < stroked.length; i++) {
    let sw = parseFloat(stroked[i].getAttribute('stroke-width') || '0');
    if (sw <= 0) {
      try {
        const scs = win.getComputedStyle(stroked[i]);
        if (scs && scs.stroke && scs.stroke !== 'none') {
          sw = parseFloat(scs.strokeWidth || '0');
        }
      } catch (e) { }
    }
    if (sw > maxHalfStroke * 2) maxHalfStroke = sw / 2;
  }
  const bleed = Math.min(4, maxHalfStroke + 0.5);
  const maxPad = 2 * Math.max(vbW, vbH);

  let leftPad = (vbX - (bb.x - maxHalfStroke)) > 0.05 ? Math.min(maxPad, Math.max(0, vbX - bb.x) + bleed) : 0;
  let topPad = (vbY - (bb.y - maxHalfStroke)) > 0.05 ? Math.min(maxPad, Math.max(0, vbY - bb.y) + bleed) : 0;
  let rightPad = ((bb.x + bb.width + maxHalfStroke) - (vbX + vbW)) > 0.05 ? Math.min(maxPad, Math.max(0, (bb.x + bb.width) - (vbX + vbW)) + bleed) : 0;
  let bottomPad = ((bb.y + bb.height + maxHalfStroke) - (vbY + vbH)) > 0.05 ? Math.min(maxPad, Math.max(0, (bb.y + bb.height) - (vbY + vbH)) + bleed) : 0;

  if (overflowX !== 'visible') {
    leftPad = 0;
    rightPad = 0;
  }
  if (overflowY !== 'visible') {
    topPad = 0;
    bottomPad = 0;
  }
  if (leftPad === 0 && topPad === 0 && rightPad === 0 && bottomPad === 0) {
    return base;
  }

  const pxPerUnitX = contentW / vbW;
  const pxPerUnitY = contentH / vbH;
  const leftPx = leftPad * pxPerUnitX;
  const rightPx = rightPad * pxPerUnitX;
  const topPx = topPad * pxPerUnitY;
  const bottomPx = bottomPad * pxPerUnitY;

  return {
    viewBoxStr: `${vbX - leftPad} ${vbY - topPad} ${vbW + leftPad + rightPad} ${vbH + topPad + bottomPad}`,
    contentW: contentW + leftPx + rightPx,
    contentH: contentH + topPx + bottomPx,
    imgW: width + leftPx + rightPx,
    imgH: height + topPx + bottomPx,
    leftPx,
    rightPx,
    topPx,
    bottomPx
  };
}

function buildSvgReplacementStyle(computedStyle, svgMeta) {
  const { imgW, imgH, leftPx = 0, rightPx = 0, topPx = 0, bottomPx = 0 } = svgMeta;
  const marginAdjust = {
    'margin-top': topPx,
    'margin-right': rightPx,
    'margin-bottom': bottomPx,
    'margin-left': leftPx
  };
  const parts = [];
  for (let i = 0; i < SVG_LAYOUT_CSS_PROPS.length; i++) {
    const prop = SVG_LAYOUT_CSS_PROPS[i];
    let val = computedStyle.getPropertyValue(prop);
    if (!val) continue;
    if ((prop === 'translate' || prop === 'scale' || prop === 'rotate') && val === 'none') continue;

    if (marginAdjust[prop] > 0) {
      const baseNum = parseFloat(val);
      if (Number.isFinite(baseNum)) {
        val = `${baseNum - marginAdjust[prop]}px`;
      }
    } else if (prop === 'transform-origin' && (leftPx > 0 || topPx > 0)) {
      const originParts = val.trim().split(/\s+/);
      if (originParts.length >= 2) {
        const ox = parseFloat(originParts[0]);
        const oy = parseFloat(originParts[1]);
        if (Number.isFinite(ox) && Number.isFinite(oy)) {
          val = `${ox + leftPx}px ${oy + topPx}px`;
        }
      }
    }
    parts.push(`${prop}:${val} !important`);
  }
  parts.push(
    'box-sizing:border-box !important',
    `width:${imgW}px !important`,
    `height:${imgH}px !important`,
    'min-width:0 !important',
    'min-height:0 !important',
    'max-width:none !important',
    'max-height:none !important',
    'aspect-ratio:auto !important',
    'object-fit:fill !important'
  );
  return parts.join(';');
}

function stripOuterBoxStylesFromSvgRoot(svgClone) {
  if (!svgClone || !svgClone.hasAttribute('style')) return;
  const st = svgClone.style;
  const saved = [];
  for (let i = 0; i < SVG_ROOT_KEEP_CSS_PROPS.length; i++) {
    const prop = SVG_ROOT_KEEP_CSS_PROPS[i];
    const val = st.getPropertyValue(prop);
    if (val) {
      saved.push(`${prop}:${val}`);
    }
  }
  if (saved.length > 0) {
    svgClone.setAttribute('style', saved.join(';'));
  } else {
    svgClone.removeAttribute('style');
  }
}

function inlineExternalSvgRefs(svgClone, sourceDoc) {
  if (!svgClone || !sourceDoc) return true;
  const importedIds = new Set();
  let defsEl = svgClone.querySelector('defs');

  const ensureDefs = () => {
    if (!defsEl) {
      defsEl = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
      svgClone.insertBefore(defsEl, svgClone.firstChild);
    }
    return defsEl;
  };

  const inlineRefId = (rawId) => {
    if (!rawId || importedIds.has(rawId)) return true;
    const escaped = rawId.replace(/"/g, '\\"');
    const existing = svgClone.querySelector(`[id="${escaped}"]`);
    if (existing) {
      importedIds.add(rawId);
      const existingXml = svgXmlSerializer.serializeToString(existing);
      const urlRegex = /url\(#([^)"'\s]+)\)/g;
      let um;
      while ((um = urlRegex.exec(existingXml)) !== null) {
        inlineRefId(um[1]);
      }
      return true;
    }
    const extEl = sourceDoc.getElementById(rawId) || (sourceDoc.querySelector && sourceDoc.querySelector(`[id="${escaped}"]`));
    if (!extEl) return false;
    importedIds.add(rawId);
    const importedClone = document.importNode(extEl, true);
    ensureDefs().appendChild(importedClone);

    // Recursively import nested <use href="#..."> or url(#...) inside newly added symbol/defs
    const nestedUses = importedClone.querySelectorAll ? importedClone.querySelectorAll('use') : [];
    for (let j = 0; j < nestedUses.length; j++) {
      const nh = nestedUses[j].getAttribute('href') || nestedUses[j].getAttribute('xlink:href');
      if (!nh || !nh.startsWith('#') || !inlineRefId(nh.slice(1))) return false;
    }
    const importedXml = svgXmlSerializer.serializeToString(importedClone);
    const urlRegex = /url\(#([^)"'\s]+)\)/g;
    let um;
    while ((um = urlRegex.exec(importedXml)) !== null) {
      inlineRefId(um[1]);
    }
    return true;
  };

  const uses = svgClone.querySelectorAll('use');
  for (let i = 0; i < uses.length; i++) {
    const href = uses[i].getAttribute('href') || uses[i].getAttribute('xlink:href');
    if (!href || !href.startsWith('#')) return false;
    if (!inlineRefId(href.slice(1))) return false;
  }
  return true;
}

function isSelfContainedSvgClone(svgClone, sourceDoc) {
  if (!svgClone || svgClone.querySelector('foreignObject, image')) {
    return false;
  }
  return inlineExternalSvgRefs(svgClone, sourceDoc);
}

const svgXmlSerializer = new XMLSerializer();

function finalizeSelfContainedSvgCloneToImg(svgClone, inlineStyle) {
  if (!svgClone || !svgClone.parentNode) return null;
  if (!svgClone.getAttribute('xmlns')) {
    svgClone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  }
  if (svgClone.querySelector('[xlink\\:href]') && !svgClone.getAttribute('xmlns:xlink')) {
    svgClone.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
  }

  // Outer layout/transform/box CSS already lives on replacement <img>; strip them from root <svg> so they don't apply twice inside data:image/svg+xml
  stripOuterBoxStylesFromSvgRoot(svgClone);

  const svgStr = svgXmlSerializer.serializeToString(svgClone);
  // Skip SVGs referencing external <defs> IDs (gradients, clip-paths, masks) outside this SVG
  const refRegex = /url\(#([^)"'\s]+)\)/g;
  let match;
  while ((match = refRegex.exec(svgStr)) !== null) {
    const refId = match[1].replace(/"/g, '\\"');
    if (!svgClone.querySelector(`[id="${refId}"]`)) {
      return null;
    }
  }

  const img = document.createElement('img');
  img.className = 'glopic-rasterized-svg';
  img.setAttribute('style', inlineStyle);
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgStr);
  svgClone.parentNode.replaceChild(img, svgClone);
  return img;
}

function hasExternalSpriteUse(svgClone) {
  if (!svgClone) return false;
  const uses = svgClone.querySelectorAll('use');
  if (uses.length === 0) return false;
  for (let i = 0; i < uses.length; i++) {
    const href = uses[i].getAttribute('href') || uses[i].getAttribute('xlink:href');
    if (href && !href.startsWith('#') && href.includes('#')) {
      return true;
    }
  }
  return false;
}

function rasterizeClonedSvgsToImgs(svgCandidates, externalSvgCandidates = null) {
  if (!svgCandidates || svgCandidates.length === 0) return;

  for (let i = 0; i < svgCandidates.length; i++) {
    const candidate = svgCandidates[i];
    const { svgClone, sourceSvg, width, height, inlineStyle } = candidate;
    if (!svgClone.parentNode || width <= 0 || height <= 0) continue;

    const sourceDoc = sourceSvg ? sourceSvg.ownerDocument : document;
    // Rasterize all self-contained SVGs (including small position:absolute badges and complex charts) to data:image/svg+xml
    if (!isSelfContainedSvgClone(svgClone, sourceDoc)) {
      if (externalSvgCandidates && hasExternalSpriteUse(svgClone)) {
        externalSvgCandidates.push(candidate);
      }
      continue;
    }

    finalizeSelfContainedSvgCloneToImg(svgClone, inlineStyle);
  }
}

function applySvgStylesFromComputed(sourceNode, clonedNode, computedStyle, zoom) {
  const tagName = sourceNode.tagName.toLowerCase();
  for (let i = 0; i < SVG_SYNC_ATTRS.length; i++) {
    const attr = SVG_SYNC_ATTRS[i];
    const val = computedStyle.getPropertyValue(attr);
    if (!val || val === 'initial' || val === 'inherit') continue;
    if (SVG_DEFAULT_VALUES[attr] === val) continue;
    clonedNode.setAttribute(attr, SVG_PX_STRIP_ATTRS.has(attr) ? val.replace(/px/g, '') : val);
  }

  // Inline CSS `style="fill: currentColor / var(--...)"` beats XML attributes and must also be resolved
  if (clonedNode.hasAttribute('style')) {
    const st = clonedNode.style;
    if (st.fill) st.fill = computedStyle.getPropertyValue('fill');
    if (st.stroke) st.stroke = computedStyle.getPropertyValue('stroke');
    if (st.color) st.color = computedStyle.getPropertyValue('color');
    if (st.transform) st.transform = computedStyle.getPropertyValue('transform');
    if (st.transformOrigin) st.transformOrigin = computedStyle.getPropertyValue('transform-origin');
  }

  if (tagName === 'svg') {
    const colorVal = computedStyle.getPropertyValue('color');
    if (colorVal) {
      clonedNode.style.color = colorVal;
    }
    const rect = sourceNode.getBoundingClientRect();
    const factor = zoom || 1;
    const width = (rect.width / factor) || sourceNode.offsetWidth || 300;
    const height = (rect.height / factor) || sourceNode.offsetHeight || 200;
    const adj = computeSvgOverflowAdjustment(sourceNode, computedStyle, width, height);
    if (adj.viewBoxStr) {
      clonedNode.setAttribute('viewBox', adj.viewBoxStr);
    }
    clonedNode.setAttribute('width', adj.contentW);
    clonedNode.setAttribute('height', adj.contentH);
    return {
      width: adj.imgW,
      height: adj.imgH,
      imgW: adj.imgW,
      imgH: adj.imgH,
      leftPx: adj.leftPx,
      rightPx: adj.rightPx,
      topPx: adj.topPx,
      bottomPx: adj.bottomPx
    };
  }

  const transformVal = computedStyle.getPropertyValue('transform');
  if (transformVal && transformVal !== 'none' && !clonedNode.style.transform && !clonedNode.hasAttribute('transform')) {
    clonedNode.style.transform = transformVal;
    const originVal = computedStyle.getPropertyValue('transform-origin');
    if (originVal) clonedNode.style.transformOrigin = originVal;
  }
  if (tagName === 'g' || tagName === 'use') {
    const colorVal = computedStyle.getPropertyValue('color');
    if (colorVal) clonedNode.style.color = colorVal;
  }
  return null;
}

const ESSENTIAL_IFRAME_CSS_PROPS = [
  'display', 'position', 'top', 'right', 'bottom', 'left', 'float', 'clear', 'box-sizing',
  'width', 'height', 'min-width', 'max-width', 'min-height', 'max-height',
  'margin', 'padding', 'overflow', 'overflow-x', 'overflow-y', 'z-index',
  'vertical-align', 'visibility', 'opacity', 'transform', 'transform-origin',
  'flex-direction', 'flex-wrap', 'justify-content', 'align-items', 'align-content',
  'align-self', 'flex-grow', 'flex-shrink', 'flex-basis', 'row-gap', 'column-gap',
  'grid-template-columns', 'grid-template-rows', 'grid-column', 'grid-row',
  'color', 'font-family', 'font-size', 'font-weight', 'font-style', 'line-height',
  'letter-spacing', 'text-align', 'text-decoration-line', 'text-decoration-color',
  'text-decoration-style', 'text-transform', 'white-space', 'word-break', 'overflow-wrap',
  'text-overflow', 'text-shadow', 'direction',
  'background-color', 'background-image', 'background-position', 'background-size', 'background-repeat',
  'border-top-width', 'border-top-style', 'border-top-color',
  'border-right-width', 'border-right-style', 'border-right-color',
  'border-bottom-width', 'border-bottom-style', 'border-bottom-color',
  'border-left-width', 'border-left-style', 'border-left-color',
  'border-radius', 'box-shadow', 'border-collapse', 'border-spacing', 'table-layout',
  'list-style-type', 'list-style-position', 'object-fit', 'object-position'
];

function copyEssentialCssToInline(computedStyle, clone) {
  const parts = [];
  for (let i = 0; i < ESSENTIAL_IFRAME_CSS_PROPS.length; i++) {
    const key = ESSENTIAL_IFRAME_CSS_PROPS[i];
    const value = computedStyle.getPropertyValue(key);
    if (value) {
      parts.push(`${key}:${value}`);
    }
  }
  clone.setAttribute('style', parts.join(';'));
}

function copyComputedCssToInline(computedStyle, targetStyle) {
  if (computedStyle.cssText) {
    targetStyle.cssText = computedStyle.cssText;
    return;
  }
  for (let i = 0; i < computedStyle.length; i++) {
    const key = computedStyle[i];
    const value = computedStyle.getPropertyValue(key);
    if (value) {
      targetStyle.setProperty(key, value);
    }
  }
}

function parseCssRgb(colorStr) {
  if (!colorStr || colorStr === 'transparent' || colorStr === 'initial' || colorStr === 'inherit') return null;
  const m = colorStr.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i);
  if (!m) return null;
  const a = m[4] !== undefined ? Math.max(0, Math.min(1, parseFloat(m[4]))) : 1;
  if (a <= 0) return null;
  return { r: parseFloat(m[1]), g: parseFloat(m[2]), b: parseFloat(m[3]), a };
}

// Helper to get an opaque effective background color by compositing translucent layers up the DOM tree
function getEffectiveBackgroundColor(element) {
  const layers = [];
  let el = element;
  while (el) {
    const win = (el.ownerDocument && el.ownerDocument.defaultView) || window;
    const parsed = parseCssRgb(win.getComputedStyle(el).backgroundColor);
    if (parsed) {
      layers.push(parsed);
      if (parsed.a >= 0.999) break;
    }
    el = el.parentElement;
  }
  if (layers.length === 0) return '#ffffff';
  const top = layers[layers.length - 1];
  let r = top.a >= 0.999 ? top.r : (top.r * top.a + 255 * (1 - top.a));
  let g = top.a >= 0.999 ? top.g : (top.g * top.a + 255 * (1 - top.a));
  let b = top.a >= 0.999 ? top.b : (top.b * top.a + 255 * (1 - top.a));
  for (let i = layers.length - 2; i >= 0; i--) {
    const fg = layers[i];
    r = fg.r * fg.a + r * (1 - fg.a);
    g = fg.g * fg.a + g * (1 - fg.a);
    b = fg.b * fg.a + b * (1 - fg.a);
  }
  return `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`;
}

function resolveRelativeUrlIfNeeded(rawUrl, baseURI) {
  if (!rawUrl || !baseURI) return null;
  if (rawUrl.startsWith('data:') || rawUrl.startsWith('blob:') || rawUrl.startsWith('http://') || rawUrl.startsWith('https://')) {
    return null;
  }
  try {
    return new URL(rawUrl, baseURI).href;
  } catch (e) {
    return null;
  }
}

const PSEUDO_SKIP_TAGS = new Set(['img', 'input', 'textarea', 'select', 'canvas', 'video', 'audio', 'br', 'hr', 'iframe', 'svg']);

function createPseudoSvgBgElement(node, pseudoType, win) {
  const ps = win.getComputedStyle(node, pseudoType);
  if (!ps || ps.content === 'none' || ps.display === 'none' || ps.visibility === 'hidden' || parseFloat(ps.opacity || '1') < 0.05) {
    return null;
  }

  const maxDim = Math.max(parseFloat(ps.width) || 0, parseFloat(ps.height) || 0);
  const maskImg = ps.getPropertyValue('mask-image') || ps.getPropertyValue('-webkit-mask-image');
  if (maskImg && maskImg !== 'none' && maskImg.includes('url(')) {
    const maskUrls = extractCssBgUrls(maskImg);
    const bgParsed = parseCssRgb(ps.backgroundColor);
    if (maskUrls.length > 0 && bgParsed) {
      const span = document.createElement('span');
      span.className = 'glopic-pseudo-bg';
      copyEssentialCssToInline(ps, span);
      return {
        el: span,
        maskTarget: {
          el: span,
          maskImg,
          bgColor: ps.backgroundColor,
          width: parseFloat(ps.width) || 0,
          height: parseFloat(ps.height) || 0,
          maxDim,
          maskSize: ps.getPropertyValue('mask-size') || ps.getPropertyValue('-webkit-mask-size'),
          maskPosition: ps.getPropertyValue('mask-position') || ps.getPropertyValue('-webkit-mask-position'),
          maskRepeat: ps.getPropertyValue('mask-repeat') || ps.getPropertyValue('-webkit-mask-repeat')
        }
      };
    }
  }

  const rawContent = (ps.content || '').trim();
  if (rawContent.includes('url(')) {
    const contentUrls = extractCssBgUrls(rawContent);
    if (contentUrls.length > 0) {
      const img = document.createElement('img');
      img.className = 'glopic-pseudo-bg';
      copyEssentialCssToInline(ps, img);
      img.style.content = 'normal';
      img.style.objectFit = 'contain';
      img.src = contentUrls[0];
      return { el: img };
    }
  }

  const bgImg = ps.backgroundImage;
  if (!bgImg || bgImg === 'none' || !bgImg.includes('url(')) {
    return null;
  }

  const bgUrls = extractCssBgUrls(bgImg);
  let hasPotentialSvg = false;
  for (let i = 0; i < bgUrls.length; i++) {
    if (!RASTER_URL_REGEX.test(bgUrls[i])) {
      hasPotentialSvg = true;
      break;
    }
  }
  if (!hasPotentialSvg) return null;

  const span = document.createElement('span');
  span.className = 'glopic-pseudo-bg';
  copyEssentialCssToInline(ps, span);

  if (
    rawContent.length > 2 &&
    ((rawContent.startsWith('"') && rawContent.endsWith('"')) ||
      (rawContent.startsWith("'") && rawContent.endsWith("'")))
  ) {
    span.textContent = rawContent.slice(1, -1);
  }
  return { el: span, bgTarget: { el: span, bgImg, maxDim } };
}

/**
 * Single-pass deep clone for capture:
 * - Skips overlays, scripts, and visually hidden subtrees before cloning descendants
 * - Flattens Shadow DOM into wrapper divs
 * - Copies SVG computed attributes inline using the same getComputedStyle call
 * - Copies canvas pixel contents and form control state
 * - Collects paired source/target iframes for async resolution
 */
function cloneElementForCapture(node, options) {
  if (!node) return null;

  if (node.nodeType !== Node.ELEMENT_NODE) {
    return node.cloneNode(false);
  }

  const tagName = node.tagName.toLowerCase();
  if (tagName === 'script' || tagName === 'noscript') return null;
  if (node.classList.contains('glopic-overlay-container')) return null;

  const {
    isRoot = false,
    withComputedStyles = false,
    baseURI = null,
    zoom = 1,
    iframePairs = null,
    svgCandidates = null,
    bgImageTargets = null,
    maskImageTargets = null,
    liveLoadedImgs = null,
    inSvg = false
  } = options;

  const win = node.ownerDocument.defaultView || window;
  const isStyleTag = tagName === 'style' || tagName === 'link';
  let computedStyle = null;

  if (!isStyleTag) {
    try {
      computedStyle = win.getComputedStyle(node);
      if (!isRoot) {
        const clip = computedStyle.clipPath || computedStyle.webkitClipPath || '';
        if (
          computedStyle.display === 'none' ||
          computedStyle.visibility === 'hidden' ||
          parseFloat(computedStyle.opacity || '1') < 0.05 ||
          clip === 'inset(100%)'
        ) {
          return null;
        }
        if (tagName === 'iframe') {
          const rect = node.getBoundingClientRect();
          if (rect.width === 0 && rect.height === 0) {
            return null;
          }
        }
      }
    } catch (e) { }
  }

  const clone = node.cloneNode(false);

  if (computedStyle) {
    try {
      if (isRoot || node.shadowRoot) {
        copyComputedCssToInline(computedStyle, clone.style);
        if (isRoot && parseFloat(computedStyle.opacity || '1') < 0.99) {
          clone.style.opacity = '1';
        }
      } else if (withComputedStyles) {
        copyEssentialCssToInline(computedStyle, clone);
      }
      if (bgImageTargets && tagName !== 'img') {
        const bgImg = computedStyle.backgroundImage;
        if (bgImg && bgImg !== 'none' && bgImg.includes('url(') && (bgImg.includes('http') || bgImg.includes('data:image/svg+xml'))) {
          const maxDim = Math.max(parseFloat(computedStyle.width) || 0, parseFloat(computedStyle.height) || 0);
          bgImageTargets.push({ el: clone, bgImg, maxDim });
        }
      }
      if (maskImageTargets && !inSvg && tagName !== 'img' && tagName !== 'svg') {
        const maskImg = computedStyle.getPropertyValue('mask-image') || computedStyle.getPropertyValue('-webkit-mask-image');
        if (maskImg && maskImg !== 'none' && maskImg.includes('url(')) {
          const bgParsed = parseCssRgb(computedStyle.backgroundColor);
          if (bgParsed) {
            const width = parseFloat(computedStyle.width) || 0;
            const height = parseFloat(computedStyle.height) || 0;
            maskImageTargets.push({
              el: clone,
              maskImg,
              bgColor: computedStyle.backgroundColor,
              width,
              height,
              maxDim: Math.max(width, height),
              maskSize: computedStyle.getPropertyValue('mask-size') || computedStyle.getPropertyValue('-webkit-mask-size'),
              maskPosition: computedStyle.getPropertyValue('mask-position') || computedStyle.getPropertyValue('-webkit-mask-position'),
              maskRepeat: computedStyle.getPropertyValue('mask-repeat') || computedStyle.getPropertyValue('-webkit-mask-repeat')
            });
          }
        }
      }
    } catch (e) { }
  }

  let afterPseudo = null;
  if (computedStyle && bgImageTargets && !inSvg && !PSEUDO_SKIP_TAGS.has(tagName)) {
    try {
      const beforePseudo = createPseudoSvgBgElement(node, '::before', win);
      if (beforePseudo) {
        clone.setAttribute('data-glopic-hide-before', '1');
        clone.appendChild(beforePseudo.el);
        if (beforePseudo.bgTarget) bgImageTargets.push(beforePseudo.bgTarget);
        if (beforePseudo.maskTarget && maskImageTargets) maskImageTargets.push(beforePseudo.maskTarget);
      }
      afterPseudo = createPseudoSvgBgElement(node, '::after', win);
    } catch (e) { }
  }

  if (computedStyle && (tagName === 'svg' || node.ownerSVGElement)) {
    try {
      const svgSize = applySvgStylesFromComputed(node, clone, computedStyle, zoom);
      if (!inSvg && tagName === 'svg' && svgCandidates && svgSize && svgSize.width > 0 && svgSize.height > 0) {
        svgCandidates.push({
          svgClone: clone,
          sourceSvg: node,
          width: svgSize.width,
          height: svgSize.height,
          inlineStyle: buildSvgReplacementStyle(computedStyle, svgSize)
        });
      }
    } catch (e) { }
  }

  if (baseURI) {
    if (tagName === 'img' && clone.getAttribute('src')) {
      const abs = resolveRelativeUrlIfNeeded(clone.getAttribute('src'), baseURI);
      if (abs) clone.setAttribute('src', abs);
    } else if (tagName === 'link' && clone.getAttribute('href')) {
      const abs = resolveRelativeUrlIfNeeded(clone.getAttribute('href'), baseURI);
      if (abs) clone.setAttribute('href', abs);
    }
    if (clone.hasAttribute('style')) {
      const styleText = clone.getAttribute('style');
      if (styleText && styleText.includes('url(')) {
        clone.setAttribute('style', styleText.replace(/url\(['"]?([^'")]+)['"]?\)/g, (match, url) => {
          const abs = resolveRelativeUrlIfNeeded(url, baseURI);
          return abs ? `url("${abs}")` : match;
        }));
      }
    }
  }

  if (tagName === 'img') {
    const imgSrc = clone.getAttribute('src') || node.currentSrc || node.src || '';
    const isBrokenSameOrigin = node.complete && node.naturalWidth === 0 && !isCrossOriginHttpUrl(imgSrc, window.location.origin);
    if (isBrokenSameOrigin) {
      // Avoid stalling html2canvas imageTimeout on same-origin images already broken in the live page
      clone.removeAttribute('src');
      clone.removeAttribute('srcset');
    } else {
      if (liveLoadedImgs && node.complete && node.naturalWidth > 0) {
        liveLoadedImgs.add(clone);
      }
      if (node.loading === 'lazy') clone.loading = 'eager';
      if (node.currentSrc && node.currentSrc !== node.src) {
        clone.setAttribute('src', node.currentSrc);
      }
    }
  } else if (tagName === 'canvas' && node.width > 0 && node.height > 0) {
    try {
      clone.width = node.width;
      clone.height = node.height;
      const ctx = clone.getContext('2d');
      if (ctx) {
        ctx.drawImage(node, 0, 0);
      }
    } catch (e) { }
  } else if (tagName === 'input' || tagName === 'textarea' || tagName === 'select') {
    try {
      clone.value = node.value;
      if (tagName === 'input' && (node.type === 'checkbox' || node.type === 'radio')) {
        clone.checked = node.checked;
      } else if (tagName === 'select') {
        clone.selectedIndex = node.selectedIndex;
      }
    } catch (e) { }
  } else if (tagName === 'iframe' && iframePairs) {
    iframePairs.push({ source: node, target: clone });
    return clone;
  }

  const childOptions = {
    isRoot: false,
    withComputedStyles,
    baseURI,
    zoom,
    iframePairs,
    svgCandidates,
    bgImageTargets,
    maskImageTargets,
    liveLoadedImgs,
    inSvg: inSvg || tagName === 'svg'
  };

  // Flatten Shadow DOM
  if (node.shadowRoot) {
    const shadowWrapper = document.createElement('div');
    shadowWrapper.className = 'glopic-shadow-root-wrapper';
    shadowWrapper.style.display = 'contents';

    for (const child of node.shadowRoot.childNodes) {
      const childClone = cloneElementForCapture(child, childOptions);
      if (childClone) {
        shadowWrapper.appendChild(childClone);
      }
    }
    clone.appendChild(shadowWrapper);
  }

  // Clone all child nodes (light DOM)
  for (const child of node.childNodes) {
    const childClone = cloneElementForCapture(child, childOptions);
    if (childClone) {
      clone.appendChild(childClone);
    }
  }

  if (afterPseudo) {
    clone.setAttribute('data-glopic-hide-after', '1');
    clone.appendChild(afterPseudo.el);
    if (afterPseudo.bgTarget) bgImageTargets.push(afterPseudo.bgTarget);
    if (afterPseudo.maskTarget && maskImageTargets) maskImageTargets.push(afterPseudo.maskTarget);
  }

  return clone;
}

// Map to track active iframe capture requests
const activeCaptureRequests = new Map();

// Helper to capture an iframe by requesting the content script inside it to screenshot itself.
// Uses a fast ACK handshake so unresponsive/unscripted iframes fail in 150ms instead of 3000ms.
function captureIframeViaPostMessage(iframe, requestedScale) {
  return new Promise((resolve, reject) => {
    const captureId = 'cap-' + Math.random().toString(36).substr(2, 9);

    const ackTimeout = setTimeout(() => {
      activeCaptureRequests.delete(captureId);
      reject(new Error('Iframe capture ACK timed out'));
    }, 150);

    let fullTimeout = null;

    activeCaptureRequests.set(captureId, {
      ack: () => {
        clearTimeout(ackTimeout);
        fullTimeout = setTimeout(() => {
          activeCaptureRequests.delete(captureId);
          reject(new Error('Iframe capture request timed out'));
        }, 8000);
      },
      resolve: (dataUrl) => {
        clearTimeout(ackTimeout);
        if (fullTimeout) clearTimeout(fullTimeout);
        resolve(dataUrl);
      },
      reject: (err) => {
        clearTimeout(ackTimeout);
        if (fullTimeout) clearTimeout(fullTimeout);
        reject(err);
      }
    });

    try {
      if (iframe.contentWindow) {
        iframe.contentWindow.postMessage({
          glopicMsg: true,
          type: 'GLOPIC_REQUEST_FRAME_CAPTURE',
          captureId: captureId,
          scale: requestedScale
        }, '*');
      } else {
        clearTimeout(ackTimeout);
        activeCaptureRequests.delete(captureId);
        reject(new Error('Iframe contentWindow is not accessible'));
      }
    } catch (err) {
      clearTimeout(ackTimeout);
      activeCaptureRequests.delete(captureId);
      reject(err);
    }
  });
}

// Helper to resolve same-origin and cross-origin iframes using paired references
async function resolveIframesAsync(iframePairs, zoom, requestedScale, svgCandidates = null, bgImageTargets = null, liveLoadedImgs = null, maskImageTargets = null) {
  if (!iframePairs || iframePairs.length === 0) return;

  const promises = iframePairs.map(async ({ source: origIframe, target: clonedIframe }) => {
    if (!clonedIframe || !clonedIframe.parentNode) return;

    let isSameOrigin = false;
    let doc = null;
    try {
      doc = origIframe.contentDocument;
      if (doc) isSameOrigin = true;
    } catch (e) {
      isSameOrigin = false;
    }

    // 1. Same-Origin optimized inline styling
    if (isSameOrigin && doc && doc.body) {
      try {
        const wrapper = document.createElement('div');
        const win = origIframe.ownerDocument.defaultView || window;
        copyComputedCssToInline(win.getComputedStyle(origIframe), wrapper.style);
        wrapper.style.overflow = 'hidden';
        wrapper.style.position = 'relative';

        const iframeBodyClone = document.createElement('div');
        iframeBodyClone.className = doc.body.className;
        copyComputedCssToInline(doc.defaultView.getComputedStyle(doc.body), iframeBodyClone.style);

        for (const child of doc.body.childNodes) {
          const childClone = cloneElementForCapture(child, {
            isRoot: false,
            withComputedStyles: true,
            baseURI: doc.baseURI,
            zoom: 1,
            svgCandidates,
            bgImageTargets,
            maskImageTargets,
            liveLoadedImgs
          });
          if (childClone) {
            iframeBodyClone.appendChild(childClone);
          }
        }

        wrapper.appendChild(iframeBodyClone);
        clonedIframe.parentNode.replaceChild(wrapper, clonedIframe);
        return;
      } catch (err) {
        console.warn('Same-origin inline capture failed, falling back to postMessage:', err);
      }
    }

    // 2. Cross-origin (or fallback) iframe capture via postMessage
    try {
      const dataUrl = await captureIframeViaPostMessage(origIframe, requestedScale);
      if (dataUrl && clonedIframe.parentNode) {
        const img = document.createElement('img');
        img.src = dataUrl;
        const win = origIframe.ownerDocument.defaultView || window;
        img.style.cssText = win.getComputedStyle(origIframe).cssText;
        img.style.objectFit = 'contain';
        img.style.boxSizing = 'border-box';
        img.setAttribute('data-html2canvas-ignore', 'false');
        clonedIframe.parentNode.replaceChild(img, clonedIframe);
        return;
      }
    } catch (err) {
      console.warn('Glo-pic Capture: Cross-frame capture failed:', err);
    }

    // 3. Fallback: Same-origin stylesheet inlining
    try {
      if (isSameOrigin && doc && doc.body && clonedIframe.parentNode) {
        const wrapper = document.createElement('div');
        const win = origIframe.ownerDocument.defaultView || window;
        wrapper.style.cssText = win.getComputedStyle(origIframe).cssText;
        wrapper.style.overflow = 'hidden';
        wrapper.style.position = 'relative';

        const styles = doc.querySelectorAll('style, link[rel="stylesheet"]');
        styles.forEach(style => {
          const clonedStyle = style.cloneNode(true);
          if (clonedStyle.tagName.toLowerCase() === 'link' && clonedStyle.getAttribute('href')) {
            const abs = resolveRelativeUrlIfNeeded(clonedStyle.getAttribute('href'), doc.baseURI);
            if (abs) clonedStyle.setAttribute('href', abs);
          }
          wrapper.appendChild(clonedStyle);
        });

        const iframeBodyClone = document.createElement('div');
        iframeBodyClone.className = doc.body.className;
        iframeBodyClone.style.cssText = doc.body.style.cssText;

        for (const child of doc.body.childNodes) {
          const childClone = cloneElementForCapture(child, {
            isRoot: false,
            withComputedStyles: false,
            baseURI: doc.baseURI,
            zoom: 1
          });
          if (childClone) {
            iframeBodyClone.appendChild(childClone);
          }
        }

        wrapper.appendChild(iframeBodyClone);
        clonedIframe.parentNode.replaceChild(wrapper, clonedIframe);
      }
    } catch (e) {
      console.warn('Glo-pic Capture: Could not access iframe content', e);
    }
  });

  await Promise.all(promises);
}

// Compute an adaptive high-DPI scale (3x ultra-sharp default, preserving >=1.5x+ for multi-card grids up to 24MP / 12000px)
function getOptimalCaptureScale(width, height) {
  const maxScale = 3;
  const minAreaScale = 1.5;
  const maxPixels = 24000000;
  const maxDim = 12000;
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const areaScale = Math.max(minAreaScale, Math.sqrt(maxPixels / (w * h)));
  const dimScale = Math.min(maxDim / w, maxDim / h);
  return Math.max(1, Math.min(maxScale, areaScale, dimScale));
}

function getEffectiveTransformScale(element, win) {
  let scaleX = 1;
  let scaleY = 1;
  try {
    let curr = element;
    while (curr && curr.nodeType === Node.ELEMENT_NODE) {
      const tr = win.getComputedStyle(curr).transform;
      if (tr && tr !== 'none') {
        const m = tr.match(/^matrix\(\s*([^,]+),\s*([^,]+),\s*([^,]+),\s*([^,]+),/);
        if (m) {
          const a = parseFloat(m[1]);
          const b = parseFloat(m[2]);
          const c = parseFloat(m[3]);
          const d = parseFloat(m[4]);
          if (Math.abs(b) < 0.001 && Math.abs(c) < 0.001 && a > 0.05 && d > 0.05) {
            scaleX *= a;
            scaleY *= d;
          }
        }
      }
      curr = curr.parentElement;
    }
  } catch (e) { }
  return { scaleX: scaleX || 1, scaleY: scaleY || 1 };
}

function getEffectiveZoom(element, win) {
  let zoom = 1;
  try {
    let curr = element;
    while (curr && curr !== document.body) {
      const cz = win.getComputedStyle(curr).zoom;
      if (cz && cz !== 'normal') {
        const parsedZoom = parseFloat(cz);
        if (!isNaN(parsedZoom)) {
          zoom *= parsedZoom;
        }
      }
      curr = curr.parentElement;
    }
  } catch (e) { }
  return zoom || 1;
}

// Checks whether any ancestor with non-visible overflow clips the given viewport rect
function isClippedByAncestor(element, rect) {
  const docEl = document.documentElement;
  const docBody = document.body;
  const win = element.ownerDocument.defaultView || window;
  let curr = element.parentElement;

  while (curr && curr !== docBody && curr !== docEl) {
    const cs = win.getComputedStyle(curr);
    if (cs.display !== 'contents' && (cs.overflowX !== 'visible' || cs.overflowY !== 'visible')) {
      const ancRect = curr.getBoundingClientRect();
      if (curr.clientWidth > 0 && cs.overflowX !== 'visible') {
        const clipLeft = ancRect.left + curr.clientLeft;
        const clipRight = clipLeft + curr.clientWidth;
        if (rect.left < clipLeft - 1 || rect.right > clipRight + 1) {
          return true;
        }
      }
      if (curr.clientHeight > 0 && cs.overflowY !== 'visible') {
        const clipTop = ancRect.top + curr.clientTop;
        const clipBottom = clipTop + curr.clientHeight;
        if (rect.top < clipTop - 1 || rect.bottom > clipBottom + 1) {
          return true;
        }
      }
    }
    curr = curr.parentElement;
  }
  return false;
}

function isRectInsideViewportAndUnclipped(element, rect) {
  if (!rect || rect.width < 2 || rect.height < 2) return false;
  const vw = document.documentElement.clientWidth || window.innerWidth;
  const vh = document.documentElement.clientHeight || window.innerHeight;
  if (rect.left < -0.5 || rect.top < -0.5 || rect.right > vw + 0.5 || rect.bottom > vh + 0.5) {
    return false;
  }
  return !isClippedByAncestor(element, rect);
}

function isNodeInsideElement(container, node) {
  let cur = node;
  while (cur) {
    if (cur === container) return true;
    if (container.contains && container.contains(cur)) return true;
    const root = cur.getRootNode ? cur.getRootNode() : null;
    cur = root && root.host ? root.host : null;
  }
  return false;
}

function isVisiblyOpaqueOccluder(el, cs) {
  if (cs.visibility === 'hidden' || parseFloat(cs.opacity || '1') < 0.05) {
    return false;
  }
  const tag = el.tagName;
  if (tag === 'IMG' || tag === 'SVG' || tag === 'CANVAS' || tag === 'IFRAME' || tag === 'VIDEO') {
    return true;
  }
  const bg = cs.backgroundColor;
  if (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') return true;
  if (cs.backgroundImage && cs.backgroundImage !== 'none') return true;
  if (cs.backdropFilter && cs.backdropFilter !== 'none') return true;
  if (cs.boxShadow && cs.boxShadow !== 'none') return true;
  if (
    (parseFloat(cs.borderTopWidth) > 0 && cs.borderTopStyle !== 'none') ||
    (parseFloat(cs.borderRightWidth) > 0 && cs.borderRightStyle !== 'none') ||
    (parseFloat(cs.borderBottomWidth) > 0 && cs.borderBottomStyle !== 'none') ||
    (parseFloat(cs.borderLeftWidth) > 0 && cs.borderLeftStyle !== 'none')
  ) {
    return true;
  }
  for (let i = 0; i < el.childNodes.length; i++) {
    const child = el.childNodes[i];
    if (child.nodeType === Node.TEXT_NODE && child.nodeValue && child.nodeValue.trim()) {
      return true;
    }
  }
  return false;
}

// Samples a 4x4 grid across rect to detect fixed headers, sidebars, drawers, or modals covering the element
function isElementOccludedInViewport(element, rect) {
  const win = element.ownerDocument.defaultView || window;
  const fracs = [0.04, 0.34, 0.66, 0.96];
  const minX = rect.left + 1;
  const maxX = rect.right - 1;
  const minY = rect.top + 1;
  const maxY = rect.bottom - 1;

  for (let xi = 0; xi < fracs.length; xi++) {
    for (let yi = 0; yi < fracs.length; yi++) {
      const px = Math.min(maxX, Math.max(minX, rect.left + rect.width * fracs[xi]));
      const py = Math.min(maxY, Math.max(minY, rect.top + rect.height * fracs[yi]));
      const stack = document.elementsFromPoint(px, py);
      if (!stack || stack.length === 0) continue;

      const targetIdx = stack.findIndex(node => isNodeInsideElement(element, node));
      if (targetIdx === -1) {
        const isCorner = (xi === 0 || xi === 3) && (yi === 0 || yi === 3);
        if (!isCorner) return true;

        const topNode = stack[0];
        if (!topNode.contains(element) && !isNodeInsideElement(element, topNode)) {
          const topCs = win.getComputedStyle(topNode);
          if ((topCs.position === 'fixed' || topCs.position === 'sticky') && isVisiblyOpaqueOccluder(topNode, topCs)) {
            return true;
          }
        }
        continue;
      }

      for (let k = 0; k < targetIdx; k++) {
        const frontEl = stack[k];
        if (isNodeInsideElement(element, frontEl) || frontEl.contains(element)) continue;
        if (frontEl.closest && frontEl.closest('.glopic-overlay-container')) continue;
        const cs = win.getComputedStyle(frontEl);
        if (isVisiblyOpaqueOccluder(frontEl, cs)) {
          return true;
        }
      }
    }
  }
  return false;
}

function setOverlaysHiddenForCapture(hidden) {
  document.documentElement.classList.toggle('glopic-hide-overlays', hidden);
  const iframes = document.querySelectorAll('iframe');
  for (let i = 0; i < iframes.length; i++) {
    const frame = iframes[i];
    try {
      if (frame.contentDocument && frame.contentDocument.documentElement) {
        frame.contentDocument.documentElement.classList.toggle('glopic-hide-overlays', hidden);
        continue;
      }
    } catch (e) { }
    try {
      if (frame.contentWindow) {
        frame.contentWindow.postMessage({ glopicMsg: true, type: 'GLOPIC_SET_OVERLAYS_HIDDEN', hidden }, '*');
      }
    } catch (e) { }
  }
}

function waitNextPaintFrames(count = 2) {
  return new Promise((resolve) => {
    let remaining = count;
    function step() {
      remaining--;
      if (remaining <= 0) resolve();
      else requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  });
}

function requestNativeTabScreenshot() {
  return new Promise((resolve) => {
    if (typeof chrome === 'undefined' || !chrome.runtime || typeof chrome.runtime.sendMessage !== 'function') {
      resolve(null);
      return;
    }
    try {
      chrome.runtime.sendMessage({ type: 'CAPTURE_VISIBLE_TAB' }, (res) => {
        if (chrome.runtime.lastError || !res || res.error || !res.dataUrl) {
          resolve(null);
        } else {
          resolve(res.dataUrl);
        }
      });
    } catch (e) {
      resolve(null);
    }
  });
}

async function cropPngDataUrlToBlob(dataUrl, rect) {
  const resp = await fetch(dataUrl);
  const fullBlob = await resp.blob();
  const fullBitmap = await createImageBitmap(fullBlob);
  try {
    const scaleX = fullBitmap.width / window.innerWidth;
    const scaleY = fullBitmap.height / window.innerHeight;
    const sx = Math.max(0, Math.min(fullBitmap.width - 1, Math.round(rect.left * scaleX)));
    const sy = Math.max(0, Math.min(fullBitmap.height - 1, Math.round(rect.top * scaleY)));
    const sw = Math.max(1, Math.min(fullBitmap.width - sx, Math.round(rect.right * scaleX) - sx));
    const sh = Math.max(1, Math.min(fullBitmap.height - sy, Math.round(rect.bottom * scaleY) - sy));

    const offscreen = new OffscreenCanvas(sw, sh);
    const ctx = offscreen.getContext('2d');
    ctx.drawImage(fullBitmap, sx, sy, sw, sh, 0, 0, sw, sh);
    return await offscreen.convertToBlob({ type: 'image/png' });
  } finally {
    fullBitmap.close();
  }
}

function supportsNativeViewportCapture() {
  if (document.visibilityState !== 'visible') return false;
  if (window.visualViewport && Math.abs(window.visualViewport.scale - 1) >= 0.01) return false;
  if (typeof createImageBitmap !== 'function' || typeof OffscreenCanvas === 'undefined') return false;
  return typeof chrome !== 'undefined' && !!chrome.runtime && typeof chrome.runtime.sendMessage === 'function';
}

function hasCrossOriginDescendantIframe(element) {
  const frames = element.querySelectorAll('iframe');
  for (let i = 0; i < frames.length; i++) {
    try {
      if (!frames[i].contentDocument) return true;
    } catch (e) {
      return true;
    }
  }
  return false;
}

function shouldPreferNativeViewportCapture(element, rectOverride) {
  if (!element) return false;
  if (
    (element.matches && element.matches('.marker-popup-aeon-content, .site-sensor, .leaflet-popup, .leaflet-popup-content, .leaflet-popup-content-wrapper')) ||
    (element.closest && element.closest('.leaflet-popup, .marker-popup-aeon-content'))
  ) {
    return false;
  }
  if (rectOverride) return true;
  // Never downgrade readable cards/tables to blurry 1x native screenshots on non-Retina screens;
  // keep Tier 2 at 3x unless video/leaflet map, unscripted cross-origin iframe, or extreme DOM size requires native capture.
  const win = (element.ownerDocument && element.ownerDocument.defaultView) || window;
  const pageOrigin = win.location.origin;
  const imgs = element.querySelectorAll('img');
  for (let i = 0; i < imgs.length; i++) {
    const im = imgs[i];
    const src = im.currentSrc || im.src || '';
    if (im.complete && im.naturalWidth === 0 && isCrossOriginHttpUrl(src, pageOrigin)) {
      return false;
    }
  }
  if (element.querySelector('video, .leaflet-container')) return true;
  const dpr = win.devicePixelRatio || 1;
  const nodeThreshold = dpr >= 1.5 ? 2000 : 6000;
  if (element.getElementsByTagName('*').length >= nodeThreshold) return true;
  if (dpr >= 1.5 && hasCrossOriginDescendantIframe(element)) return true;
  return false;
}

// Fast Tier 1 capture via chrome.tabs.captureVisibleTab; returns null cleanly to fall back to Tier 2 DOM capture
async function tryCaptureElementNative(element, rectOverride = null) {
  if (!supportsNativeViewportCapture()) return null;
  if (!shouldPreferNativeViewportCapture(element, rectOverride)) return null;

  const initialRect = rectOverride || element.getBoundingClientRect();
  if (!isRectInsideViewportAndUnclipped(element, initialRect)) {
    return null;
  }

  activeCaptureCount++;
  let screenshotDataUrl = null;
  let finalRect = initialRect;

  try {
    setOverlaysHiddenForCapture(true);
    await waitNextPaintFrames(2);

    finalRect = rectOverride || element.getBoundingClientRect();
    if (!isRectInsideViewportAndUnclipped(element, finalRect) || isElementOccludedInViewport(element, finalRect)) {
      return null;
    }

    screenshotDataUrl = await requestNativeTabScreenshot();
  } finally {
    setOverlaysHiddenForCapture(false);
    activeCaptureCount = Math.max(0, activeCaptureCount - 1);
  }

  if (!screenshotDataUrl) return null;

  try {
    const blob = await cropPngDataUrlToBlob(screenshotDataUrl, finalRect);
    return {
      blob,
      width: Math.max(1, Math.round(finalRect.width)),
      height: Math.max(1, Math.round(finalRect.height))
    };
  } catch (err) {
    console.warn('Native tab crop failed, falling back to DOM capture:', err);
    return null;
  }
}

// Wrapper for html2canvas to capture a clean crop of the target HTML element card (Tier 2 fallback)
async function captureElement(element, options = {}) {
  activeCaptureCount++;
  let tempContainer = null;

  try {
    const win = element.ownerDocument.defaultView || window;
    const zoom = getEffectiveZoom(element, win);
    const tScale = getEffectiveTransformScale(element, win);
    const rect = element.getBoundingClientRect();
    const effectiveScaleX = zoom * tScale.scaleX;
    const effectiveScaleY = zoom * tScale.scaleY;
    const targetWidth = (rect.width || element.offsetWidth || element.clientWidth || 300) / effectiveScaleX;
    const targetHeight = (rect.height || element.offsetHeight || element.clientHeight || 200) / effectiveScaleY;
    const effectiveBg = getEffectiveBackgroundColor(element);
    const scale = options.scale || getOptimalCaptureScale(targetWidth, targetHeight);

    const iframePairs = [];
    const svgCandidates = [];
    const externalSvgCandidates = [];
    const bgImageTargets = [];
    const maskImageTargets = [];
    const liveLoadedImgs = new WeakSet();
    const clone = cloneElementForCapture(element, {
      isRoot: true,
      withComputedStyles: false,
      baseURI: null,
      zoom: effectiveScaleX,
      iframePairs,
      svgCandidates,
      bgImageTargets,
      maskImageTargets,
      liveLoadedImgs
    });

    if (iframePairs.length > 0) {
      await resolveIframesAsync(iframePairs, zoom, scale, svgCandidates, bgImageTargets, liveLoadedImgs, maskImageTargets);
    }

    // Force standard positioning on the clone's root, and reset zoom and transform
    clone.style.position = 'relative';
    clone.style.left = '0';
    clone.style.top = '0';
    clone.style.margin = '0';
    clone.style.zoom = '1';
    clone.style.transform = 'none';

    // Create off-screen container
    tempContainer = document.createElement('div');
    const containerId = 'glopic-temp-container-' + Math.random().toString(36).substr(2, 9);
    tempContainer.id = containerId;
    tempContainer.style.position = 'fixed';
    tempContainer.style.left = '0px';
    tempContainer.style.top = '0px';
    tempContainer.style.zIndex = '-99999';
    tempContainer.style.opacity = '0';
    tempContainer.style.pointerEvents = 'none';
    tempContainer.style.width = targetWidth + 'px';
    tempContainer.style.height = targetHeight + 'px';
    tempContainer.style.backgroundColor = effectiveBg;
    tempContainer.style.overflow = 'hidden';

    // Disable transitions and animations on the clone and hide materialized pseudo-elements
    const animOverride = document.createElement('style');
    animOverride.textContent = `
      #${containerId}, #${containerId} * {
        transition: none !important;
        animation: none !important;
        transition-duration: 0s !important;
        animation-duration: 0s !important;
      }
      #${containerId} [data-glopic-hide-before]::before {
        content: none !important;
        display: none !important;
      }
      #${containerId} [data-glopic-hide-after]::after {
        content: none !important;
        display: none !important;
      }
    `;
    tempContainer.appendChild(animOverride);
    tempContainer.appendChild(clone);

    // Pre-rasterize self-contained SVGs before attaching to document.body so badges and complex charts render reliably
    rasterizeClonedSvgsToImgs(svgCandidates, externalSvgCandidates);

    document.body.appendChild(tempContainer);

    const swappedImgs = await prepareImagesForCapture(tempContainer, bgImageTargets, liveLoadedImgs, externalSvgCandidates, maskImageTargets);

    // Flush synchronous layout
    tempContainer.offsetHeight;

    // Only wait for fonts if still loading, capped at 150ms so broken webfonts never stall
    if (document.fonts && document.fonts.status === 'loading') {
      await Promise.race([
        document.fonts.ready.catch(() => { }),
        new Promise(resolve => setTimeout(resolve, 150))
      ]);
    }

    // Only wait for image decode + paint if external/SVG images were swapped in
    if (swappedImgs.length > 0) {
      await Promise.race([
        Promise.all(swappedImgs.map(img => (img.decode ? img.decode().catch(() => { }) : Promise.resolve()))),
        new Promise(resolve => setTimeout(resolve, 300))
      ]);
      await new Promise(resolve => requestAnimationFrame(resolve));
    }

    return await html2canvas(tempContainer, {
      useCORS: true,
      scale: scale,
      scrollX: 0,
      scrollY: 0,
      width: targetWidth,
      height: targetHeight,
      x: 0,
      y: 0,
      backgroundColor: effectiveBg,
      imageTimeout: 800,
      logging: false,
      ignoreElements: (el) => {
        if (el.classList && el.classList.contains('glopic-overlay-container')) {
          return true;
        }
        // Skip page DOM outside tempContainer, preserving stylesheets and global SVG symbol sprites
        if (el.parentElement === document.body && el.id !== containerId) {
          const tag = (el.tagName || '').toUpperCase();
          if (tag === 'STYLE' || tag === 'LINK') return false;
          if (tag === 'SVG' && el.querySelector && el.querySelector('symbol, defs')) return false;
          return true;
        }
        return false;
      },
      onclone: (clonedDoc) => {
        const clonedTemp = clonedDoc.getElementById(containerId);
        if (clonedTemp) {
          clonedTemp.style.opacity = '1';
        }
      }
    });
  } finally {
    if (tempContainer) {
      tempContainer.remove();
    }
    activeCaptureCount = Math.max(0, activeCaptureCount - 1);
  }
}

// Map to track active button callbacks/promises by id in iframe
const pendingCallbacks = new Map();
const pendingNativeIframeRequests = new Map();

function canvasToPngBlob(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Canvas conversion to blob failed'));
    }, 'image/png');
  });
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Failed to read blob as data URL'));
    reader.readAsDataURL(blob);
  });
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.download = filename;
  link.href = url;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

async function writeImageToClipboard(blob, width, height) {
  const dataUrl = await blobToDataUrl(blob);
  const htmlBlob = new Blob(
    [`<img src="${dataUrl}" width="${width}" height="${height}" style="width:${width}px;height:${height}px;" />`],
    { type: 'text/html' }
  );

  try {
    await navigator.clipboard.write([
      new ClipboardItem({
        'image/png': blob,
        'text/html': htmlBlob
      })
    ]);
  } catch (richErr) {
    // Retry with image/png only if rich HTML clipboard write fails
    await navigator.clipboard.write([
      new ClipboardItem({ 'image/png': blob })
    ]);
  }
}

async function deliverBlobInTop(mode, blob, dataUrl, filename, width, height) {
  let resolvedBlob = blob;
  if (!resolvedBlob && dataUrl) {
    resolvedBlob = await (await fetch(dataUrl)).blob();
  }

  if (mode === 'copy') {
    try {
      await writeImageToClipboard(resolvedBlob, width, height);
      return { action: 'copy', fallbackDownload: false };
    } catch (err) {
      console.error('Clipboard copy failed, falling back to download', err);
      if (resolvedBlob) {
        downloadBlob(resolvedBlob, filename);
      } else if (dataUrl) {
        const link = document.createElement('a');
        link.download = filename;
        link.href = dataUrl;
        link.click();
      }
      return { action: 'download', fallbackDownload: true };
    }
  }

  if (resolvedBlob) {
    downloadBlob(resolvedBlob, filename);
  } else if (dataUrl) {
    const link = document.createElement('a');
    link.download = filename;
    link.href = dataUrl;
    link.click();
  }
  return { action: 'download', fallbackDownload: false };
}

function setButtonSuccessState(button, originalSvg, originalText, action) {
  const successColor = action === 'download' ? '#00a8ff' : '#00ffcc';
  const successText = action === 'download' ? 'Saved!' : 'Copied!';
  button.innerHTML = `
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="${successColor}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
      <polyline points="20 6 9 17 4 12"></polyline>
    </svg>
    <span style="color: ${successColor};">${successText}</span>
  `;
  setTimeout(() => {
    button.disabled = false;
    button.innerHTML = `${originalSvg} <span>${originalText}</span>`;
  }, 2000);
}

function restoreButtonState(button, originalSvg, originalText) {
  button.disabled = false;
  button.innerHTML = `${originalSvg} <span>${originalText}</span>`;
}

async function tryNativeIframeCaptureInTop(element, mode, filename) {
  if (!supportsNativeViewportCapture()) return null;
  if (!shouldPreferNativeViewportCapture(element)) return null;

  const initialRect = element.getBoundingClientRect();
  if (!isRectInsideViewportAndUnclipped(element, initialRect)) return null;

  activeCaptureCount++;
  setOverlaysHiddenForCapture(true);
  try {
    await waitNextPaintFrames(2);
    const localRect = element.getBoundingClientRect();
    if (!isRectInsideViewportAndUnclipped(element, localRect) || isElementOccludedInViewport(element, localRect)) {
      return null;
    }

    return await new Promise((resolve) => {
      const reqId = 'nat-' + Math.random().toString(36).substr(2, 9);
      let fullTimer = null;
      const ackTimer = setTimeout(() => {
        pendingNativeIframeRequests.delete(reqId);
        resolve(null);
      }, 200);

      pendingNativeIframeRequests.set(reqId, {
        ack: () => {
          clearTimeout(ackTimer);
          fullTimer = setTimeout(() => {
            pendingNativeIframeRequests.delete(reqId);
            resolve(null);
          }, 3000);
        },
        resolve: (res) => {
          clearTimeout(ackTimer);
          if (fullTimer) clearTimeout(fullTimer);
          resolve(res);
        }
      });

      try {
        window.top.postMessage({
          glopicMsg: true,
          type: 'GLOPIC_TRY_NATIVE_IFRAME_CAPTURE',
          reqId,
          mode,
          filename,
          localRect: {
            left: localRect.left,
            top: localRect.top,
            right: localRect.right,
            bottom: localRect.bottom,
            width: localRect.width,
            height: localRect.height
          }
        }, '*');
      } catch (e) {
        clearTimeout(ackTimer);
        pendingNativeIframeRequests.delete(reqId);
        resolve(null);
      }
    });
  } finally {
    setOverlaysHiddenForCapture(false);
    activeCaptureCount = Math.max(0, activeCaptureCount - 1);
  }
}

// Shared capture workflow for both Copy and Download actions
async function runCaptureAction(element, button, mode) {
  const originalText = button.querySelector('span').textContent;
  const originalSvg = button.querySelector('svg').outerHTML;

  button.querySelector('span').textContent = 'Capturing...';
  button.disabled = true;

  try {
    const title = getCardTitle(element);
    const filename = `${title}.png`;

    if (window === window.top) {
      let blob = null;
      let targetWidth = 0;
      let targetHeight = 0;

      const nativeResult = await tryCaptureElementNative(element);
      if (nativeResult) {
        blob = nativeResult.blob;
        targetWidth = nativeResult.width;
        targetHeight = nativeResult.height;
      } else {
        const canvas = await captureElement(element);
        blob = await canvasToPngBlob(canvas);
        const rect = element.getBoundingClientRect();
        targetWidth = rect.width || element.offsetWidth || element.clientWidth || 300;
        targetHeight = rect.height || element.offsetHeight || element.clientHeight || 200;
      }

      const result = await deliverBlobInTop(mode, blob, null, filename, targetWidth, targetHeight);
      if (result.fallbackDownload) {
        restoreButtonState(button, originalSvg, originalText);
      } else {
        setButtonSuccessState(button, originalSvg, originalText, result.action);
      }
      return;
    }

    // Inside iframe: first try native viewport capture via top window
    const nativeOutcome = await tryNativeIframeCaptureInTop(element, mode, filename);
    if (nativeOutcome && nativeOutcome.ok) {
      setButtonSuccessState(button, originalSvg, originalText, nativeOutcome.action);
      return;
    }

    // Fallback inside iframe: Tier 2 DOM capture and delegate delivery to top window
    const canvas = await captureElement(element);
    const blob = await canvasToPngBlob(canvas);
    const rect = element.getBoundingClientRect();
    const targetWidth = rect.width || element.offsetWidth || element.clientWidth || 300;
    const targetHeight = rect.height || element.offsetHeight || element.clientHeight || 200;

    const buttonId = 'btn-' + Math.random().toString(36).substr(2, 9);
    pendingCallbacks.set(buttonId, {
      resolve: (action) => setButtonSuccessState(button, originalSvg, originalText, action),
      reject: () => restoreButtonState(button, originalSvg, originalText)
    });

    const payload = {
      glopicMsg: true,
      type: mode === 'copy' ? 'GLOPIC_COPY_IMAGE' : 'GLOPIC_DOWNLOAD_IMAGE',
      blob: blob,
      filename: filename,
      title: title,
      buttonId: buttonId
    };
    if (mode === 'copy') {
      payload.width = targetWidth;
      payload.height = targetHeight;
    }
    window.top.postMessage(payload, '*');
  } catch (err) {
    console.error(`Screenshot ${mode} failed: `, err);
    restoreButtonState(button, originalSvg, originalText);
  }
}

function captureAndCopy(element, button) {
  return runCaptureAction(element, button, 'copy');
}

function captureAndDownload(element, button) {
  return runCaptureAction(element, button, 'download');
}

// Communication with popup (popup queries if content script is active)
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.type === 'PING') {
    sendResponse({ status: 'ok' });
  }
});

// Run initial detection
init();

function findDirectIframeBySourceWindow(sourceWindow) {
  const iframes = document.querySelectorAll('iframe');
  for (let i = 0; i < iframes.length; i++) {
    if (iframes[i].contentWindow === sourceWindow) {
      return iframes[i];
    }
  }
  return null;
}

// --- DELEGATION MESSAGE LISTENERS FOR MULTI-FRAME OR CROSS-FRAME WRITING ---
window.addEventListener('message', async (event) => {
  if (!event.data || !event.data.glopicMsg) return;

  const { type } = event.data;

  if (type === 'GLOPIC_SET_OVERLAYS_HIDDEN') {
    document.documentElement.classList.toggle('glopic-hide-overlays', !!event.data.hidden);
    return;
  }

  // Handle frame capture request (runs in the child iframe)
  if (type === 'GLOPIC_REQUEST_FRAME_CAPTURE') {
    const { captureId, scale } = event.data;
    // Immediately acknowledge so parent knows Glo-Cap is active in this frame
    if (event.source) {
      event.source.postMessage({
        glopicMsg: true,
        type: 'GLOPIC_ACK_FRAME_CAPTURE',
        captureId: captureId
      }, '*');
    }

    try {
      const canvas = await captureElement(document.body, { scale });
      const blob = await canvasToPngBlob(canvas);
      const dataUrl = await blobToDataUrl(blob);
      event.source.postMessage({
        glopicMsg: true,
        type: 'GLOPIC_RESPONSE_FRAME_CAPTURE',
        captureId: captureId,
        dataUrl: dataUrl
      }, '*');
    } catch (err) {
      event.source.postMessage({
        glopicMsg: true,
        type: 'GLOPIC_RESPONSE_FRAME_CAPTURE',
        captureId: captureId,
        error: err.message
      }, '*');
    }
    return;
  }

  if (type === 'GLOPIC_ACK_FRAME_CAPTURE') {
    const request = activeCaptureRequests.get(event.data.captureId);
    if (request && request.ack) {
      request.ack();
    }
    return;
  }

  // Handle frame capture response (runs in the parent frame)
  if (type === 'GLOPIC_RESPONSE_FRAME_CAPTURE') {
    const { captureId, dataUrl, error } = event.data;
    const request = activeCaptureRequests.get(captureId);
    if (request) {
      activeCaptureRequests.delete(captureId);
      if (error) {
        request.reject(new Error(error));
      } else {
        request.resolve(dataUrl);
      }
    }
    return;
  }

  if (window === window.top) {
    if (type === 'GLOPIC_TRY_NATIVE_IFRAME_CAPTURE') {
      const { reqId, localRect, mode, filename } = event.data;
      if (event.source) {
        event.source.postMessage({ glopicMsg: true, type: 'GLOPIC_ACK_NATIVE_IFRAME', reqId }, '*');
      }
      try {
        const iframe = event.source ? findDirectIframeBySourceWindow(event.source) : null;
        if (!iframe) throw new Error('Direct iframe not found');
        const cs = window.getComputedStyle(iframe);
        if (cs.transform !== 'none' || (cs.zoom && cs.zoom !== 'normal' && parseFloat(cs.zoom) !== 1)) {
          throw new Error('Transformed iframe');
        }
        const iframeRect = iframe.getBoundingClientRect();
        const offsetX = iframeRect.left + iframe.clientLeft + (parseFloat(cs.paddingLeft) || 0);
        const offsetY = iframeRect.top + iframe.clientTop + (parseFloat(cs.paddingTop) || 0);
        const topRect = {
          left: offsetX + localRect.left,
          top: offsetY + localRect.top,
          right: offsetX + localRect.right,
          bottom: offsetY + localRect.bottom,
          width: localRect.width,
          height: localRect.height
        };
        const nativeResult = await tryCaptureElementNative(iframe, topRect);
        if (!nativeResult) throw new Error('Ineligible for native capture');
        const delivered = await deliverBlobInTop(mode, nativeResult.blob, null, filename, nativeResult.width, nativeResult.height);
        if (event.source) {
          event.source.postMessage({
            glopicMsg: true,
            type: 'GLOPIC_NATIVE_IFRAME_RESULT',
            reqId,
            ok: true,
            action: delivered.action
          }, '*');
        }
      } catch (err) {
        if (event.source) {
          event.source.postMessage({ glopicMsg: true, type: 'GLOPIC_NATIVE_IFRAME_RESULT', reqId, ok: false }, '*');
        }
      }
      return;
    }

    const { blob, dataUrl, filename, buttonId, width, height } = event.data;

    if (type === 'GLOPIC_COPY_IMAGE' || type === 'GLOPIC_DOWNLOAD_IMAGE') {
      const mode = type === 'GLOPIC_COPY_IMAGE' ? 'copy' : 'download';
      try {
        const result = await deliverBlobInTop(mode, blob, dataUrl, filename, width, height);
        if (event.source) {
          event.source.postMessage({
            glopicMsg: true,
            type: 'GLOPIC_ACTION_SUCCESS',
            action: result.action,
            buttonId: buttonId
          }, '*');
        }
      } catch (err) {
        console.error(`Delegated ${mode} failed:`, err);
        if (event.source) {
          event.source.postMessage({
            glopicMsg: true,
            type: 'GLOPIC_ACTION_FAILURE',
            buttonId: buttonId,
            error: err.message
          }, '*');
        }
      }
    }
  } else {
    // Child window only messages
    if (type === 'GLOPIC_ACK_NATIVE_IFRAME') {
      const req = pendingNativeIframeRequests.get(event.data.reqId);
      if (req && req.ack) req.ack();
      return;
    }

    if (type === 'GLOPIC_NATIVE_IFRAME_RESULT') {
      const req = pendingNativeIframeRequests.get(event.data.reqId);
      if (req) {
        pendingNativeIframeRequests.delete(event.data.reqId);
        req.resolve({ ok: !!event.data.ok, action: event.data.action });
      }
      return;
    }

    const { action, buttonId, error } = event.data;
    if (type === 'GLOPIC_ACTION_SUCCESS' || type === 'GLOPIC_ACTION_FAILURE') {
      const callback = pendingCallbacks.get(buttonId);
      if (callback) {
        pendingCallbacks.delete(buttonId);
        if (type === 'GLOPIC_ACTION_SUCCESS') {
          callback.resolve(action);
        } else {
          callback.reject(new Error(error || 'Failed'));
        }
      }
    }
  }
});
