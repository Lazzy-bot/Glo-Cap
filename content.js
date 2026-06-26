// Default Configuration
let currentSelector = '.marker-popup-aeon-content, .site-sensor, .layout-item';
let overlaysEnabled = true;
let observer = null;

// Initialize content script settings
function init() {
  chrome.storage.local.get(['overlaysEnabled'], (res) => {
    if (res.overlaysEnabled !== undefined) overlaysEnabled = res.overlaysEnabled;

    setupObserver();
    updateOverlays();

    // Add interval polling to cover cases where MutationObserver doesn't fire (e.g. style/visibility toggles)
    setInterval(updateOverlays, 1500);
  });
}

// Watch for storage changes from the extension popup
chrome.storage.onChanged.addListener((changes) => {
  if (changes.overlaysEnabled) {
    overlaysEnabled = changes.overlaysEnabled.newValue;
    updateOverlays();
  }
});

// Setup MutationObserver to watch for dynamic DOM additions
function setupObserver() {
  if (observer) observer.disconnect();

  observer = new MutationObserver(() => {
    updateOverlays();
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
    document.querySelectorAll('.glopic-target').forEach(el => el.classList.remove('glopic-target'));
    return;
  }

  try {
    const targets = document.querySelectorAll(currentSelector);
    targets.forEach(target => {
      // Ignore elements inside any temporary capture containers
      if (target.closest('[id^="glopic-temp-container-"]')) {
        return;
      }

      target.classList.add('glopic-target');

      // Check if overlay is already injected (HTML elements use child check; SVG use data attribute)
      if (!target.querySelector(':scope > .glopic-overlay-container') && !target.dataset.glopicInjected) {
        createOverlay(target);
      }
    });
  } catch (err) {
    console.error('Glo-pic Capture: Invalid selector ', currentSelector, err);
  }
}

// Helper to extract a friendly title for the card
function getCardTitle(element) {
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
function createOverlay(cardElement) {
  const container = document.createElement('div');
  container.className = 'glopic-overlay-container';
  container.setAttribute('data-html2canvas-ignore', 'true'); // Exclude from screenshots!

  // Copy button
  const copyBtn = document.createElement('button');
  copyBtn.className = 'glopic-btn glopic-btn-copy';
  copyBtn.title = 'Copy Card Screenshot';
  copyBtn.innerHTML = `
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
      <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
    </svg>
    <span>Copy</span>
  `;

  // Download button
  const downloadBtn = document.createElement('button');
  downloadBtn.className = 'glopic-btn glopic-btn-download';
  downloadBtn.title = 'Download Card Screenshot';
  downloadBtn.innerHTML = `
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
      <polyline points="7 10 12 15 17 10"></polyline>
      <line x1="12" y1="15" x2="12" y2="3"></line>
    </svg>
    <span>Download</span>
  `;

  // Update button
  const updateBtn = document.createElement('button');
  updateBtn.className = 'glopic-btn glopic-btn-update';
  updateBtn.title = 'Update/Flash Card';
  updateBtn.innerHTML = `
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
      <path d="M23 4v6h-6"></path>
      <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"></path>
    </svg>
    <span>Update</span>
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
    cardElement.classList.add('glopic-flashing');

    // Simulate updating values or re-render
    setTimeout(() => {
      svg.classList.remove('glopic-spin');
      cardElement.classList.remove('glopic-flashing');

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

// Helper to pre-fetch external images in background script and replace with base64 to bypass CORS
// Helper to pre-fetch external images in background script and replace with base64 to bypass CORS
async function prepareImagesForCapture(element) {
  const imgs = element.querySelectorAll('img');
  const originalSrcs = [];
  const fetchPromises = [];

  for (let img of imgs) {
    const rawSrc = img.getAttribute('src');
    const src = img.src;
    // Only pre-fetch HTTP/HTTPS external resources (exclude data: URLs and same-origin relative/empty paths)
    if (rawSrc && (rawSrc.startsWith('http://') || rawSrc.startsWith('https://'))) {
      originalSrcs.push({ img, src });

      // Start fetch in parallel
      const fetchPromise = new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: 'FETCH_IMAGE_BASE64', url: src }, (res) => {
          if (chrome.runtime.lastError || (res && res.error)) {
            resolve({ img, dataUrl: null });
          } else {
            resolve({ img, dataUrl: res.dataUrl });
          }
        });
      });
      fetchPromises.push(fetchPromise);
    }
  }

  // Wait for all image fetches to complete in parallel
  const results = await Promise.all(fetchPromises);
  for (let result of results) {
    if (result.dataUrl) {
      result.img.src = result.dataUrl;
    }
  }

  // Return a function to restore the original URLs
  return () => {
    originalSrcs.forEach(({ img, src }) => {
      img.src = src;
    });
  };
}

// Optimized helper to recursively sync style properties for SVG elements (supporting Shadow DOM and flattenings)
function syncSvgStylesRecursively(sourceNode, clonedNode) {
  if (!sourceNode || !clonedNode) return;

  if (sourceNode.nodeType === Node.ELEMENT_NODE && clonedNode.nodeType === Node.ELEMENT_NODE) {
    const tagName = sourceNode.tagName.toLowerCase();

    // If it's an SVG or a child of SVG, sync computed presentation attributes
    if (tagName === 'svg' || sourceNode.ownerSVGElement) {
      try {
        const win = sourceNode.ownerDocument.defaultView || window;
        const computedStyle = win.getComputedStyle(sourceNode);

        const attrs = ['fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-dasharray', 'stroke-dashoffset', 'stroke-linejoin', 'stroke-linecap', 'opacity', 'display', 'visibility', 'font-size', 'font-family', 'font-weight', 'text-anchor'];
        attrs.forEach(attr => {
          const val = computedStyle.getPropertyValue(attr);
          if (val && val !== 'initial' && val !== 'inherit') {
            if (attr === 'stroke-width' || attr === 'font-size' || attr === 'stroke-dasharray' || attr === 'stroke-dashoffset') {
              clonedNode.setAttribute(attr, val.replace(/px/g, ''));
            } else {
              clonedNode.setAttribute(attr, val);
            }
          }
        });

        if (tagName === 'svg') {
          const rect = sourceNode.getBoundingClientRect();
          clonedNode.setAttribute('width', rect.width || sourceNode.offsetWidth || 300);
          clonedNode.setAttribute('height', rect.height || sourceNode.offsetHeight || 200);
        }
      } catch (e) { }
    }

    // Recurse shadow DOM
    if (sourceNode.shadowRoot) {
      const shadowWrapper = clonedNode.querySelector(':scope > .glopic-shadow-root-wrapper');
      if (shadowWrapper) {
        const sourceChildren = Array.from(sourceNode.shadowRoot.children);
        const clonedChildren = Array.from(shadowWrapper.children);
        for (let i = 0; i < sourceChildren.length; i++) {
          syncSvgStylesRecursively(sourceChildren[i], clonedChildren[i]);
        }
      }
    }

    // Recurse light DOM children
    const sourceChildren = Array.from(sourceNode.children);
    const clonedChildren = Array.from(clonedNode.children).filter(c => !c.classList.contains('glopic-shadow-root-wrapper'));
    for (let i = 0; i < sourceChildren.length; i++) {
      syncSvgStylesRecursively(sourceChildren[i], clonedChildren[i]);
    }
  }
}

// Helper to get the actual background color of an element by traversing up the DOM tree
function getEffectiveBackgroundColor(element) {
  let el = element;
  while (el) {
    const win = (el.ownerDocument && el.ownerDocument.defaultView) || window;
    const bg = win.getComputedStyle(el).backgroundColor;
    // Check if the background color is solid (not transparent, empty, or inherited)
    if (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent' && bg !== 'initial' && bg !== 'inherit') {
      return bg;
    }
    el = el.parentElement;
  }
  return '#ffffff'; // Fallback to white if no solid background is found (safer than dark blue)
}

// Helper to recursively prune visually hidden elements from the clone tree by checking live computed styles (supporting Shadow DOM and flattenings)
function pruneHiddenElements(sourceNode, clonedNode) {
  if (!sourceNode || !clonedNode) return;

  if (sourceNode.nodeType === Node.ELEMENT_NODE && clonedNode.nodeType === Node.ELEMENT_NODE) {
    // 1. Recurse shadow DOM
    if (sourceNode.shadowRoot) {
      const shadowWrapper = clonedNode.querySelector(':scope > .glopic-shadow-root-wrapper');
      if (shadowWrapper) {
        const sourceChildren = Array.from(sourceNode.shadowRoot.children);
        const clonedChildren = Array.from(shadowWrapper.children);

        for (let i = sourceChildren.length - 1; i >= 0; i--) {
          const srcChild = sourceChildren[i];
          const dstChild = clonedChildren[i];
          if (!srcChild || !dstChild) continue;

          const win = srcChild.ownerDocument.defaultView || window;
          const style = win.getComputedStyle(srcChild);
          if (style.display === 'none' ||
            style.visibility === 'hidden' ||
            style.opacity === '0' ||
            parseFloat(style.opacity || '1') < 0.05) {
            dstChild.remove();
          } else {
            pruneHiddenElements(srcChild, dstChild);
          }
        }
      }
    }

    // 2. Recurse light DOM children
    const sourceChildren = Array.from(sourceNode.children);
    const clonedChildren = Array.from(clonedNode.children).filter(c => !c.classList.contains('glopic-shadow-root-wrapper'));

    for (let i = sourceChildren.length - 1; i >= 0; i--) {
      const srcChild = sourceChildren[i];
      const dstChild = clonedChildren[i];
      if (!srcChild || !dstChild) continue;

      const win = srcChild.ownerDocument.defaultView || window;
      const style = win.getComputedStyle(srcChild);
      if (style.display === 'none' ||
        style.visibility === 'hidden' ||
        style.opacity === '0' ||
        parseFloat(style.opacity || '1') < 0.05) {
        dstChild.remove();
      } else {
        pruneHiddenElements(srcChild, dstChild);
      }
    }
  }
}

// Helper to perform a deep clone of a node, including Shadow DOM contents flattened into standard divs
// Can optionally copy all computed styles as inline styles to bypass stylesheets dependencies (e.g. for iframe contents)
function cloneNodeDeep(node, withComputedStyles = false) {
  if (!node) return null;

  if (node.nodeType !== Node.ELEMENT_NODE) {
    return node.cloneNode(false);
  }

  const clone = node.cloneNode(false);
  const tagName = node.tagName.toLowerCase();

  // Copy computed styles to inline style attribute
  try {
    const win = node.ownerDocument.defaultView || window;
    const computedStyle = win.getComputedStyle(node);
    if (withComputedStyles) {
      for (let i = 0; i < computedStyle.length; i++) {
        const key = computedStyle[i];
        const value = computedStyle.getPropertyValue(key);
        if (value) {
          clone.style.setProperty(key, value);
        }
      }
    } else if (node.shadowRoot) {
      // For shadow hosts, copy styles to wrapper to preserve display/layout
      clone.style.cssText = computedStyle.cssText;
    }
  } catch (e) { }

  // If it is a canvas element, copy its pixel content
  if (tagName === 'canvas') {
    try {
      clone.width = node.width;
      clone.height = node.height;
      const ctx = clone.getContext('2d');
      if (ctx) {
        ctx.drawImage(node, 0, 0);
      }
    } catch (e) { }
  }

  // If it is an input/textarea/select element, copy its user value
  if (tagName === 'input' || tagName === 'textarea' || tagName === 'select') {
    try {
      clone.value = node.value;
    } catch (e) { }
  }

  // Flatten Shadow DOM
  if (node.shadowRoot) {
    const shadowWrapper = document.createElement('div');
    shadowWrapper.className = 'glopic-shadow-root-wrapper';
    shadowWrapper.style.display = 'contents';

    for (const child of node.shadowRoot.childNodes) {
      const childClone = cloneNodeDeep(child, withComputedStyles);
      if (childClone) {
        shadowWrapper.appendChild(childClone);
      }
    }
    clone.appendChild(shadowWrapper);
  }

  // Clone all child nodes (light DOM)
  for (const child of node.childNodes) {
    const childClone = cloneNodeDeep(child, withComputedStyles);
    if (childClone) {
      clone.appendChild(childClone);
    }
  }

  return clone;
}


// Helper to recursively fix relative URLs in cloned elements to make them absolute
function fixRelativeUrls(node, baseURI) {
  if (!node) return;
  if (node.nodeType === Node.ELEMENT_NODE) {
    if (node.tagName.toLowerCase() === 'img' && node.getAttribute('src')) {
      const rawSrc = node.getAttribute('src');
      if (rawSrc && !rawSrc.startsWith('data:') && !rawSrc.startsWith('http://') && !rawSrc.startsWith('https://')) {
        try {
          node.setAttribute('src', new URL(rawSrc, baseURI).href);
        } catch (e) { }
      }
    }
    if (node.tagName.toLowerCase() === 'link' && node.getAttribute('href')) {
      const rawHref = node.getAttribute('href');
      if (rawHref && !rawHref.startsWith('data:') && !rawHref.startsWith('http://') && !rawHref.startsWith('https://')) {
        try {
          node.setAttribute('href', new URL(rawHref, baseURI).href);
        } catch (e) { }
      }
    }
    if (node.hasAttribute('style')) {
      let styleText = node.getAttribute('style');
      if (styleText && styleText.includes('url(')) {
        styleText = styleText.replace(/url\(['"]?([^'")]+)['"]?\)/g, (match, url) => {
          if (!url.startsWith('data:') && !url.startsWith('http://') && !url.startsWith('https://')) {
            try {
              const absoluteUrl = new URL(url, baseURI).href;
              return `url("${absoluteUrl}")`;
            } catch (e) { }
          }
          return match;
        });
        node.setAttribute('style', styleText);
      }
    }
  }
  if (node.children && node.children.length > 0) {
    for (let child of node.children) {
      fixRelativeUrls(child, baseURI);
    }
  }
}

// Map to track active iframe capture requests
const activeCaptureRequests = new Map();

// Helper to capture an iframe by requesting the content script inside it to screenshot itself
function captureIframeViaPostMessage(iframe) {
  return new Promise((resolve, reject) => {
    const captureId = 'cap-' + Math.random().toString(36).substr(2, 9);

    const timeout = setTimeout(() => {
      activeCaptureRequests.delete(captureId);
      reject(new Error('Iframe capture request timed out'));
    }, 3000); // 3 seconds timeout

    activeCaptureRequests.set(captureId, {
      resolve: (dataUrl) => {
        clearTimeout(timeout);
        resolve(dataUrl);
      },
      reject: (err) => {
        clearTimeout(timeout);
        reject(err);
      }
    });

    try {
      if (iframe.contentWindow) {
        iframe.contentWindow.postMessage({
          glopicMsg: true,
          type: 'GLOPIC_REQUEST_FRAME_CAPTURE',
          captureId: captureId
        }, '*');
      } else {
        clearTimeout(timeout);
        activeCaptureRequests.delete(captureId);
        reject(new Error('Iframe contentWindow is not accessible'));
      }
    } catch (err) {
      clearTimeout(timeout);
      activeCaptureRequests.delete(captureId);
      reject(err);
    }
  });
}

// Helper to resolve same-origin and cross-origin iframes
async function resolveIframesAsync(source, target) {
  const sourceIframes = Array.from(source.querySelectorAll('iframe'));
  const targetIframes = Array.from(target.querySelectorAll('iframe'));

  const promises = sourceIframes.map(async (origIframe, idx) => {
    const clonedIframe = targetIframes[idx];
    if (!clonedIframe) return;

    // Check if iframe is same-origin
    let isSameOrigin = false;
    let doc = null;
    try {
      doc = origIframe.contentDocument;
      if (doc) {
        isSameOrigin = true;
      }
    } catch (e) {
      isSameOrigin = false;
    }

    // 1. Same-Origin optimized inline styling (resolves blank background issues)
    if (isSameOrigin && doc && doc.body) {
      try {
        const wrapper = document.createElement('div');
        const win = origIframe.ownerDocument.defaultView || window;
        
        // Copy original iframe's computed styles to wrapper div
        const computedStyle = win.getComputedStyle(origIframe);
        for (let i = 0; i < computedStyle.length; i++) {
          const key = computedStyle[i];
          const value = computedStyle.getPropertyValue(key);
          if (value) {
            wrapper.style.setProperty(key, value);
          }
        }
        wrapper.style.overflow = 'hidden';
        wrapper.style.position = 'relative';

        const iframeBodyClone = document.createElement('div');
        iframeBodyClone.className = doc.body.className;

        // Copy body styles to body clone wrapper div
        const bodyStyle = doc.defaultView.getComputedStyle(doc.body);
        for (let i = 0; i < bodyStyle.length; i++) {
          const key = bodyStyle[i];
          const value = bodyStyle.getPropertyValue(key);
          if (value) {
            iframeBodyClone.style.setProperty(key, value);
          }
        }

        // Clone all children recursively with computed styles
        const childNodes = doc.body.childNodes;
        for (const child of childNodes) {
          const childClone = cloneNodeDeep(child, true);
          if (childClone) {
            fixRelativeUrls(childClone, doc.baseURI);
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

    // 2. Try to capture the iframe contents via postMessage first (covers both same-origin and cross-origin if active)
    try {
      const dataUrl = await captureIframeViaPostMessage(origIframe);
      if (dataUrl) {
        const img = document.createElement('img');
        img.src = dataUrl;

        // Copy the styling/dimensions from the original iframe to the image
        const win = origIframe.ownerDocument.defaultView || window;
        const computedStyle = win.getComputedStyle(origIframe);
        img.style.cssText = computedStyle.cssText;
        img.style.objectFit = 'contain';
        img.style.boxSizing = 'border-box';

        // Clean absolute positioning or margins that might distort cloned container
        img.setAttribute('data-html2canvas-ignore', 'false');

        clonedIframe.parentNode.replaceChild(img, clonedIframe);
        return;
      }
    } catch (err) {
      console.warn('Glo-pic Capture: Cross-frame capture failed, trying same-origin simple inline fallback:', err);
    }

    // 3. Fallback: Same-origin inlining (in case extension scripts not loaded in iframe or timed out)
    try {
      if (isSameOrigin && doc && doc.body) {
        const wrapper = document.createElement('div');
        const win = origIframe.ownerDocument.defaultView || window;
        const computedStyle = win.getComputedStyle(origIframe);
        wrapper.style.cssText = computedStyle.cssText;
        wrapper.style.overflow = 'hidden';
        wrapper.style.position = 'relative';

        // Inline stylesheets from iframe document and fix relative URLs
        const styles = doc.querySelectorAll('style, link[rel="stylesheet"]');
        styles.forEach(style => {
          const clonedStyle = style.cloneNode(true);
          if (clonedStyle.tagName.toLowerCase() === 'link' && clonedStyle.getAttribute('href')) {
            try {
              clonedStyle.setAttribute('href', new URL(clonedStyle.getAttribute('href'), doc.baseURI).href);
            } catch (e) { }
          }
          wrapper.appendChild(clonedStyle);
        });

        const iframeBodyClone = document.createElement('div');
        iframeBodyClone.className = doc.body.className;
        iframeBodyClone.style.cssText = doc.body.style.cssText;

        const childNodes = doc.body.childNodes;
        for (let i = 0; i < childNodes.length; i++) {
          const childClone = cloneNodeDeep(childNodes[i]);
          fixRelativeUrls(childClone, doc.baseURI);
          iframeBodyClone.appendChild(childClone);
        }

        pruneHiddenElements(doc.body, iframeBodyClone);
        wrapper.appendChild(iframeBodyClone);

        clonedIframe.parentNode.replaceChild(wrapper, clonedIframe);
      }
    } catch (e) {
      console.warn('Glo-pic Capture: Could not access iframe content', e);
    }
  });

  await Promise.all(promises);
}

// Wrapper for html2canvas to capture a clean crop of the target HTML element card
async function captureElement(element) {
  // Clone the HTML node using deep clone supporting Shadow DOM
  const clone = cloneNodeDeep(element);

  // Resolve same-origin and cross-origin iframes by inlining/converting to images
  await resolveIframesAsync(element, clone);

  // Prune visually hidden elements from the clone tree
  pruneHiddenElements(element, clone);

  // Copy computed styles only for the root clone element
  const win = element.ownerDocument.defaultView || window;
  clone.style.cssText = win.getComputedStyle(element).cssText;

  // Fast sync styles for nested SVG paths and shapes recursively (supporting Shadow DOM and flattenings)
  syncSvgStylesRecursively(element, clone);

  // Remove all overlays from the clone
  clone.querySelectorAll('.glopic-overlay-container').forEach(el => el.remove());

  // Force standard positioning on the clone's root
  clone.style.position = 'relative';
  clone.style.left = '0';
  clone.style.top = '0';
  clone.style.margin = '0';

  // Create off-screen container
  const tempContainer = document.createElement('div');
  const containerId = 'glopic-temp-container-' + Math.random().toString(36).substr(2, 9);
  tempContainer.id = containerId;
  tempContainer.style.position = 'fixed';
  tempContainer.style.left = '0px';
  tempContainer.style.top = '0px';
  tempContainer.style.zIndex = '-99999';
  tempContainer.style.opacity = '0';
  tempContainer.style.pointerEvents = 'none';

  // Inject style override to completely disable transitions and animations on the clone and all descendants
  const animOverride = document.createElement('style');
  animOverride.textContent = `
    #${containerId}, #${containerId} * {
      transition: none !important;
      animation: none !important;
      transition-duration: 0s !important;
      animation-duration: 0s !important;
    }
  `;
  tempContainer.appendChild(animOverride);

  const rect = element.getBoundingClientRect();
  const targetWidth = rect.width || element.offsetWidth || element.clientWidth || 300;
  const targetHeight = rect.height || element.offsetHeight || element.clientHeight || 200;

  tempContainer.style.width = targetWidth + 'px';
  tempContainer.style.height = targetHeight + 'px';
  tempContainer.style.backgroundColor = getEffectiveBackgroundColor(element);
  tempContainer.style.overflow = 'hidden';

  tempContainer.appendChild(clone);
  document.body.appendChild(tempContainer);

  const restoreImages = await prepareImagesForCapture(tempContainer);

  // Force layout reflow and wait for fonts & layout engine to settle
  tempContainer.offsetHeight;
  try {
    await document.fonts.ready;
  } catch (fontErr) {
    console.warn('document.fonts.ready failed or timed out:', fontErr);
  }
  // Wait two animation frames to ensure custom fonts and dynamic layouts are fully painted
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));

  const cleanup = () => {
    tempContainer.remove();
  };

  try {
    const canvas = await html2canvas(tempContainer, {
      useCORS: true,
      scale: 3, // 3x scale yields triple resolution for ultra-sharp text and graphics with fast performance
      scrollX: 0,
      scrollY: 0,
      width: targetWidth,
      height: targetHeight,
      x: 0,
      y: 0,
      backgroundColor: getEffectiveBackgroundColor(element), // Fix transparent backgrounds
      logging: false,
      onclone: (clonedDoc) => {
        // Clean up all overlay containers from the cloned document to guarantee they never appear in screenshots
        clonedDoc.querySelectorAll('.glopic-overlay-container').forEach(el => el.remove());

        const clonedTemp = clonedDoc.getElementById(containerId);
        if (clonedTemp) {
          clonedTemp.style.opacity = '1';
          // Hide all siblings of tempContainer in the cloned document to prevent any other page elements (e.g. fixed headers, floating tooltips, sidebar menu) from overlapping/rendering in the canvas
          Array.from(clonedDoc.body.children).forEach(child => {
            if (child && child.id !== containerId) {
              child.style.display = 'none';
            }
          });
        }
      }
    });
    restoreImages();
    cleanup();
    return canvas;
  } catch (err) {
    restoreImages();
    cleanup();
    throw err;
  }
}


// Map to track active button callbacks/promises by id in iframe
const pendingCallbacks = new Map();

// Helper to download canvas directly
function downloadCanvas(canvas, filename) {
  const link = document.createElement('a');
  link.download = filename;
  link.href = canvas.toDataURL('image/png');
  link.click();
}

// Helper to download Data URL directly
function downloadDataUrl(dataUrl, filename) {
  const link = document.createElement('a');
  link.download = filename;
  link.href = dataUrl;
  link.click();
}

// Capture element screenshot using html2canvas and copy to clipboard
function captureAndCopy(element, button) {
  const originalText = button.querySelector('span').textContent;
  const originalSvg = button.querySelector('svg').outerHTML;

  button.querySelector('span').textContent = 'Capturing...';
  button.disabled = true;

  captureElement(element).then(canvas => {
    const title = getCardTitle(element);
    const filename = `${title}.png`;
    const dataUrl = canvas.toDataURL('image/png');

    const rect = element.getBoundingClientRect();
    const targetWidth = rect.width || element.offsetWidth || element.clientWidth || 300;
    const targetHeight = rect.height || element.offsetHeight || element.clientHeight || 200;

    if (window === window.top) {
      // Top level window can write to clipboard directly
      canvas.toBlob(blob => {
        if (!blob) {
          throw new Error('Canvas conversion to blob failed');
        }

        const htmlBlob = new Blob([`<img src="${dataUrl}" width="${targetWidth}" height="${targetHeight}" style="width:${targetWidth}px;height:${targetHeight}px;" />`], { type: 'text/html' });
        const item = new ClipboardItem({
          'image/png': blob,
          'text/html': htmlBlob
        });

        navigator.clipboard.write([item]).then(() => {
          button.querySelector('span').textContent = 'Copied!';
          button.innerHTML = `
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#00ffcc" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="20 6 9 17 4 12"></polyline>
            </svg>
            <span style="color: #00ffcc;">Copied!</span>
          `;

          setTimeout(() => {
            button.disabled = false;
            button.innerHTML = `${originalSvg} <span>${originalText}</span>`;
          }, 2000);
        }).catch(err => {
          console.error('Clipboard copy failed, falling back to download', err);
          button.disabled = false;
          button.innerHTML = `${originalSvg} <span>${originalText}</span>`;
          downloadCanvas(canvas, filename);
        });
      }, 'image/png');
    } else {
      // Inside iframe: delegate clipboard write to parent window
      const buttonId = 'btn-' + Math.random().toString(36).substr(2, 9);

      pendingCallbacks.set(buttonId, {
        resolve: (action) => {
          const successColor = action === 'download' ? '#00a8ff' : '#00ffcc';
          const successText = action === 'download' ? 'Saved!' : 'Copied!';
          button.querySelector('span').textContent = successText;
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
        },
        reject: (err) => {
          button.disabled = false;
          button.innerHTML = `${originalSvg} <span>${originalText}</span>`;
        }
      });

      window.top.postMessage({
        glopicMsg: true,
        type: 'GLOPIC_COPY_IMAGE',
        dataUrl: dataUrl,
        filename: filename,
        title: title,
        buttonId: buttonId,
        width: targetWidth,
        height: targetHeight
      }, '*');
    }
  }).catch(err => {
    console.error('Screenshot capture failed: ', err);
    button.disabled = false;
    button.innerHTML = `${originalSvg} <span>${originalText}</span>`;
  });
}

// Capture element screenshot using html2canvas and download it as PNG file
function captureAndDownload(element, button) {
  const originalText = button.querySelector('span').textContent;
  const originalSvg = button.querySelector('svg').outerHTML;

  button.querySelector('span').textContent = 'Capturing...';
  button.disabled = true;

  captureElement(element).then(canvas => {
    const title = getCardTitle(element);
    const filename = `${title}.png`;
    const dataUrl = canvas.toDataURL('image/png');

    if (window === window.top) {
      // Top level window can download directly
      downloadCanvas(canvas, filename);

      button.querySelector('span').textContent = 'Downloaded!';
      button.innerHTML = `
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#00a8ff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
          <polyline points="20 6 9 17 4 12"></polyline>
        </svg>
        <span style="color: #00a8ff;">Saved!</span>
      `;

      setTimeout(() => {
        button.disabled = false;
        button.innerHTML = `${originalSvg} <span>${originalText}</span>`;
      }, 2000);
    } else {
      // Inside iframe: delegate download to parent window
      const buttonId = 'btn-' + Math.random().toString(36).substr(2, 9);

      pendingCallbacks.set(buttonId, {
        resolve: () => {
          button.querySelector('span').textContent = 'Saved!';
          button.innerHTML = `
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#00a8ff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="20 6 9 17 4 12"></polyline>
            </svg>
            <span style="color: #00a8ff;">Saved!</span>
          `;
          setTimeout(() => {
            button.disabled = false;
            button.innerHTML = `${originalSvg} <span>${originalText}</span>`;
          }, 2000);
        },
        reject: (err) => {
          button.disabled = false;
          button.innerHTML = `${originalSvg} <span>${originalText}</span>`;
        }
      });

      window.top.postMessage({
        glopicMsg: true,
        type: 'GLOPIC_DOWNLOAD_IMAGE',
        dataUrl: dataUrl,
        filename: filename,
        title: title,
        buttonId: buttonId
      }, '*');
    }
  }).catch(err => {
    console.error('Screenshot download failed: ', err);
    button.disabled = false;
    button.innerHTML = `${originalSvg} <span>${originalText}</span>`;
  });
}

// // Communication with popup (popup queries if content script is active)
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.type === 'PING') {
    sendResponse({ status: 'ok' });
  }
});

// Run initial detection
init();

// --- DELEGATION MESSAGE LISTENERS FOR MULTI-FRAME OR CROSS-FRAME WRITING ---
window.addEventListener('message', async (event) => {
  if (!event.data || !event.data.glopicMsg) return;

  const { type } = event.data;

  // Handle frame capture request (runs in the child iframe)
  if (type === 'GLOPIC_REQUEST_FRAME_CAPTURE') {
    const { captureId } = event.data;
    try {
      const canvas = await captureElement(document.body);
      const dataUrl = canvas.toDataURL('image/png');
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
    const { dataUrl, filename, title, buttonId, width, height } = event.data;

    if (type === 'GLOPIC_COPY_IMAGE') {
      try {
        const response = await fetch(dataUrl);
        const blob = await response.blob();
        const htmlBlob = new Blob([`<img src="${dataUrl}" width="${width}" height="${height}" style="width:${width}px;height:${height}px;" />`], { type: 'text/html' });
        const item = new ClipboardItem({
          'image/png': blob,
          'text/html': htmlBlob
        });
        await navigator.clipboard.write([item]);

        if (event.source) {
          event.source.postMessage({
            glopicMsg: true,
            type: 'GLOPIC_ACTION_SUCCESS',
            action: 'copy',
            buttonId: buttonId
          }, '*');
        }
      } catch (err) {
        console.error('Delegated clipboard write failed:', err);
        try {
          downloadDataUrl(dataUrl, filename);
          if (event.source) {
            event.source.postMessage({
              glopicMsg: true,
              type: 'GLOPIC_ACTION_SUCCESS',
              action: 'download',
              buttonId: buttonId
            }, '*');
          }
        } catch (innerErr) {
          if (event.source) {
            event.source.postMessage({
              glopicMsg: true,
              type: 'GLOPIC_ACTION_FAILURE',
              buttonId: buttonId,
              error: innerErr.message
            }, '*');
          }
        }
      }
    } else if (type === 'GLOPIC_DOWNLOAD_IMAGE') {
      try {
        downloadDataUrl(dataUrl, filename);

        if (event.source) {
          event.source.postMessage({
            glopicMsg: true,
            type: 'GLOPIC_ACTION_SUCCESS',
            action: 'download',
            buttonId: buttonId
          }, '*');
        }
      } catch (err) {
        console.error('Delegated download failed:', err);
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
