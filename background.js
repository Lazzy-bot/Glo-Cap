// Background Service Worker for Glo-pic Capture

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.type === 'FETCH_IMAGE_BASE64') {
    (async () => {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 2500);

      try {
        const response = await fetch(request.url, { signal: controller.signal });
        if (!response.ok) {
          throw new Error(`HTTP error! status: ${response.status}`);
        }
        const blob = await response.blob();

        const dataUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onloadend = () => resolve(reader.result);
          reader.onerror = () => reject(new Error('FileReader failed to read blob'));
          reader.readAsDataURL(blob);
        });

        sendResponse({ dataUrl });
      } catch (err) {
        console.error('Failed to pre-fetch image: ', request.url, err);
        sendResponse({ error: err.message });
      } finally {
        clearTimeout(timeoutId);
      }
    })();
    return true; // Keep message channel open for asynchronous response
  }
});

