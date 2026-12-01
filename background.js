// SPDX-License-Identifier: MIT
// Background Service Worker for Glo-pic Capture

const IMAGE_CACHE_TTL_MS = 2 * 60 * 1000; // 2 minutes
const IMAGE_CACHE_MAX_ENTRIES = 100;
const imageCache = new Map();
const inFlightFetches = new Map();

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x4000;
  const chunks = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    chunks.push(String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize)));
  }
  return btoa(chunks.join(''));
}

async function fetchImageAsDataUrl(url) {
  const cached = imageCache.get(url);
  if (cached && Date.now() - cached.timestamp < IMAGE_CACHE_TTL_MS) {
    return cached.dataUrl;
  }

  if (inFlightFetches.has(url)) {
    return inFlightFetches.get(url);
  }

  const fetchPromise = (async () => {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 1500);

    try {
      let response = await fetch(url, {
        signal: controller.signal,
        cache: 'force-cache'
      });
      if (!response.ok && (response.status === 401 || response.status === 403)) {
        response = await fetch(url, {
          signal: controller.signal,
          cache: 'no-store',
          credentials: 'include'
        });
      }
      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      const contentType = (response.headers.get('content-type') || 'image/png').split(';')[0].trim();
      const buffer = await response.arrayBuffer();
      if (buffer.byteLength === 0) {
        throw new Error('Empty image response');
      }
      const dataUrl = `data:${contentType};base64,${arrayBufferToBase64(buffer)}`;

      if (imageCache.size >= IMAGE_CACHE_MAX_ENTRIES) {
        const oldestKey = imageCache.keys().next().value;
        imageCache.delete(oldestKey);
      }
      imageCache.set(url, { dataUrl, timestamp: Date.now() });
      return dataUrl;
    } finally {
      clearTimeout(timeoutId);
      inFlightFetches.delete(url);
    }
  })();

  inFlightFetches.set(url, fetchPromise);
  return fetchPromise;
}

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.type === 'FETCH_IMAGE_BASE64') {
    fetchImageAsDataUrl(request.url)
      .then((dataUrl) => sendResponse({ dataUrl }))
      .catch((err) => {
        console.warn('Failed to pre-fetch image: ', request.url, err.message);
        sendResponse({ error: err.message });
      });
    return true; // Keep message channel open for asynchronous response
  }

  if (request.type === 'CAPTURE_VISIBLE_TAB') {
    if (!sender.tab || !sender.tab.active) {
      sendResponse({ error: 'Tab is not active' });
      return false;
    }
    chrome.tabs.captureVisibleTab(sender.tab.windowId, { format: 'png' }, (dataUrl) => {
      if (chrome.runtime.lastError || !dataUrl) {
        sendResponse({
          error: (chrome.runtime.lastError && chrome.runtime.lastError.message) || 'captureVisibleTab returned empty'
        });
      } else {
        sendResponse({ dataUrl });
      }
    });
    return true;
  }
});

