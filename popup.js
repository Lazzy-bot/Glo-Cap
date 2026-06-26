document.addEventListener('DOMContentLoaded', () => {
  const overlayToggle = document.getElementById('overlayToggle');
  const meterZoneTitle = document.getElementById('meterZoneTitle');
  const meterList = document.getElementById('meterList');
  const refreshMeterBtn = document.getElementById('refreshMeterBtn');
  const copyAllMeterBtn = document.getElementById('copyAllMeterBtn');
  let activeTabId = null;

  // Load overlay toggle state from storage
  chrome.storage.local.get(['overlaysEnabled'], (res) => {
    if (res.overlaysEnabled !== undefined) {
      overlayToggle.checked = res.overlaysEnabled;
    }
    queryActiveTab();
  });

  // Toggle overlay script
  overlayToggle.addEventListener('change', () => {
    chrome.storage.local.set({ overlaysEnabled: overlayToggle.checked });
  });

  function queryActiveTab() {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const tab = tabs[0];
      if (!tab) return;
      activeTabId = tab.id;
      
      if (tab.url && (tab.url.startsWith('http://') || tab.url.startsWith('https://') || tab.url.startsWith('file://'))) {
        checkAndInject(tab.id);
        getAllPowerValues(tab.id);
      } else {
        meterZoneTitle.textContent = "Chỉ số: Không khả dụng";
        meterList.innerHTML = '<div class="empty-state">Trang này không hỗ trợ quét dữ liệu</div>';
      }
    });
  }

  function checkAndInject(tabId) {
    chrome.tabs.sendMessage(tabId, { type: 'PING' }, (response) => {
      if (chrome.runtime.lastError || !response) {
        chrome.scripting.executeScript({
          target: { tabId: tabId, allFrames: true },
          files: ['html2canvas.min.js', 'content.js']
        }).then(() => {
          chrome.scripting.insertCSS({
            target: { tabId: tabId, allFrames: true },
            files: ['content.css']
          });
        }).catch(err => console.error('Failed to inject script: ', err));
      }
    });
  }

  // --- HÀM TIỆN ÍCH LẤY DANH SÁCH ID THEO KHU VỰC ---
  function getMeterIdsForZone(zoneName) {
    const idList = [];
    if (zoneName === "VAN GIANG") {
      for (let i = 1; i <= 18; i++) idList.push(i);
      for (let i = 20; i <= 24; i++) idList.push(i);
      idList.push(19);
    } else {
      for (let i = 1; i <= 4; i++) idList.push(i);
    }
    return idList;
  }

  // --- HÀM QUÉT DỮ LIỆU SỐ ĐIỆN ---
  function getAllPowerValues(tabId) {
    meterZoneTitle.textContent = "Chỉ số: Đang quét...";
    meterList.innerHTML = '<div class="empty-state">Đang kết nối tới các frame...</div>';

    chrome.scripting.executeScript({
      target: { tabId: tabId, allFrames: true },
      func: () => {
        let zoneName = "Chưa xác định";
        const allTexts = document.querySelectorAll('text, tspan');
        for (const el of allTexts) {
          const txt = el.textContent.trim();
          if (txt.includes("VAN GIANG")) {
            zoneName = "VAN GIANG";
            break;
          } else if (txt.includes("MIDORI")) {
            zoneName = "MIDORI";
            break;
          }
        }

        const frameData = {};
        const elements = document.querySelectorAll('[id^="power-meter-"][id$="-value"]');
        elements.forEach(element => {
          const match = element.id.match(/^power-meter-(\d+)-value$/);
          if (match) {
            const id = parseInt(match[1], 10);
            frameData[id] = element.textContent.trim();
          }
        });

        return {
          detectedZone: zoneName,
          meterNumbers: frameData
        };
      }
    }, (results) => {
      if (chrome.runtime.lastError || !results || results.length === 0) {
        meterZoneTitle.textContent = "Chỉ số: Lỗi";
        meterList.innerHTML = '<div class="empty-state">Không thể truy xuất dữ liệu từ trang web</div>';
        return;
      }

      const foundFrame = results.find(r => r.result && r.result.detectedZone !== "Chưa xác định");
      const currentZoneName = foundFrame ? foundFrame.result.detectedZone : "Khu Vực A";

      meterZoneTitle.textContent = `Chỉ số: ${currentZoneName}`;

      const finalIdList = getMeterIdsForZone(currentZoneName);
      const finalValues = {};
      finalIdList.forEach(i => finalValues[i] = "Không thấy");

      results.forEach(frameResult => {
        const data = frameResult.result ? frameResult.result.meterNumbers : null;
        if (data) {
          finalIdList.forEach(i => {
            if (data[i] !== undefined && data[i] !== null) {
              finalValues[i] = data[i];
            }
          });
        }
      });

      updatePopupUI(finalValues, finalIdList);

      const textLines = finalIdList.map(i => finalValues[i]);
      copyAllMeterBtn.setAttribute('data-raw-text', textLines.join('\n'));
    });
  }

  function updatePopupUI(finalValues, idList) {
    meterList.innerHTML = '';
    idList.forEach(i => {
      const item = document.createElement('div');
      item.className = 'meter-item';
      item.innerHTML = `<span class="meter-id">Meter ${i}:</span> <span class="meter-val">${finalValues[i]}</span>`;
      meterList.appendChild(item);
    });
  }

  refreshMeterBtn.addEventListener('click', () => {
    if (activeTabId) getAllPowerValues(activeTabId);
  });

  copyAllMeterBtn.addEventListener('click', async () => {
    const textToCopy = copyAllMeterBtn.getAttribute('data-raw-text');
    if (!textToCopy) return;

    try {
      await navigator.clipboard.writeText(textToCopy);
      
      const originalText = copyAllMeterBtn.querySelector('span').textContent;
      copyAllMeterBtn.querySelector('span').textContent = "Copied!";
      copyAllMeterBtn.classList.add('copied');
      copyAllMeterBtn.disabled = true;

      setTimeout(() => {
        copyAllMeterBtn.querySelector('span').textContent = originalText;
        copyAllMeterBtn.classList.remove('copied');
        copyAllMeterBtn.disabled = false;
      }, 1000);
    } catch (err) {
      console.error('Không thể copy: ', err);
    }
  });
});
