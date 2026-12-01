// SPDX-License-Identifier: MIT
document.addEventListener('DOMContentLoaded', () => {
  const overlayToggle     = document.getElementById('overlayToggle');
  const meterZoneTitle    = document.getElementById('meterZoneTitle');
  const meterList         = document.getElementById('meterList');
  const refreshMeterBtn   = document.getElementById('refreshMeterBtn');
  const copyAllMeterBtn   = document.getElementById('copyAllMeterBtn');
  const appVersionEl      = document.getElementById('appVersion');
  const footerVersionEl   = document.getElementById('footerVersion');
  let activeTabId = null;

  // Đồng bộ phiên bản hiển thị trực tiếp từ manifest.json
  const manifestVersion = (typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.getManifest === 'function')
    ? chrome.runtime.getManifest().version
    : null;
  if (manifestVersion) {
    const versionText = `v${manifestVersion}`;
    if (appVersionEl) appVersionEl.textContent = versionText;
    if (footerVersionEl) footerVersionEl.textContent = versionText;
  }

  // ─── Danh sách 22 thông số khu vực THANH KHÊ ─────────────────────────────
  const THANH_KHE_PARAMS = [
    "PM-CP-KEF-1F-2",
    "PM-DB-AVN-FK",
    "PM-DB-AVN-MK",
    "PM-DB-AVN-PK",
    "PM-DB-AVN-AC",
    "PM-DB-AVN-UPS-1",
    "PM-FDB-AVN-1F-MAIN POWER",
    "PM-CP-AVN-AC-1 (FDB-AVN-1F)",
    "PM-CP-AVN-AC-1 (CP-AVN-AC-1)",
    "PM-DB-AVN-DC",
    "PM-DB-AVN-HP",
    "PM-DB-AVN-MMD",
    "PM-FDB-AVN-1F-2",
    "PM-SDB-AVN-B1F-1",
    "PM-AVN-DK-MAINPOWER",
    "PM-DB-AVN-SK",
    "PM-DB-AVN-UPS-2",
    "TKH_FREZ_DB01",
    "TKH_FREZ_DB02",
    "WM-AVN-1F-1",
    "WM-AVN-1F-2",
    "WM-AVN-2F-1"
  ];

  // ─── Nạp trạng thái lưu và khởi chạy ────────────────────────────────────
  chrome.storage.local.get(['overlaysEnabled'], (res) => {
    if (res.overlaysEnabled !== undefined) {
      overlayToggle.checked = res.overlaysEnabled;
    }
    queryActiveTab();
  });

  overlayToggle.addEventListener('change', () => {
    chrome.storage.local.set({ overlaysEnabled: overlayToggle.checked });
  });

  // ─── Tìm tab đang hoạt động ───────────────────────────────────────────────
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

  // ─── Inject script nếu chưa được nạp ─────────────────────────────────────
  function checkAndInject(tabId) {
    chrome.tabs.sendMessage(tabId, { type: 'PING' }, (response) => {
      if (chrome.runtime.lastError || !response) {
        chrome.scripting.executeScript({
          target: { tabId, allFrames: true },
          files: ['html2canvas.min.js', 'content.js']
        }).then(() => {
          chrome.scripting.insertCSS({
            target: { tabId, allFrames: true },
            files: ['content.css']
          });
        }).catch(err => console.error('Failed to inject script:', err));
      }
    });
  }

  // ─── Lấy danh sách ID / tên thông số theo khu vực ────────────────────────
  function getMeterIdsForZone(zoneName) {
    if (zoneName === "THANH KHE") return [...THANH_KHE_PARAMS];
    if (zoneName === "VAN GIANG") {
      const ids = [];
      for (let i = 1; i <= 18; i++) ids.push(i);
      for (let i = 20; i <= 24; i++) ids.push(i);
      ids.push(19);
      return ids;
    }
    if (zoneName === "MIDORI") return [1, 2, 3, 4];
    return []; // khu vực chưa xác định → hiện trống
  }

  // ─── Quét dữ liệu chỉ số từ trang web ────────────────────────────────────
  function getAllPowerValues(tabId) {
    meterZoneTitle.textContent = "Chỉ số: Đang quét...";
    meterList.innerHTML = '<div class="empty-state">Đang kết nối tới các frame...</div>';

    // Truyền danh sách tham số vào func thông qua JSON (không tham chiếu closure)
    const paramsJson = JSON.stringify(THANH_KHE_PARAMS);

    chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: (paramsJson) => {
        const PARAMS = JSON.parse(paramsJson);

        // ── Trích số sạch từ ô bảng (vd: "L\n\t5163" → "5163") ──────────
        const cleanValue = (txt) => {
          if (!txt) return "";
          const tokens = txt.split(/[\s\r\n\t]+/);
          for (let i = tokens.length - 1; i >= 0; i--) {
            const t = tokens[i].trim();
            if (t && /^-?[\d,.]*\d[\d,.]*$/.test(t)) return t;
          }
          return "";
        };

        // ── Nhận diện khu vực ──────────────────────────────────────────────
        let zoneName = "Chưa xác định";

        // Ưu tiên 1: sự tồn tại của bất kỳ thông số THANH KHÊ nào trong DOM
        const hasThanhKheParam = Array.from(document.querySelectorAll('td, th')).some(
          el => PARAMS.includes(el.textContent.trim())
        );
        if (hasThanhKheParam) {
          zoneName = "THANH KHE";
        }

        // Ưu tiên 2: phân biệt Văn Giang / Midori qua ID đồng hồ
        if (zoneName === "Chưa xác định") {
          let maxId = 0;
          document.querySelectorAll('[id^="power-meter-"][id$="-value"]').forEach(el => {
            const m = el.id.match(/^power-meter-(\d+)-value$/);
            if (m) {
              const id = parseInt(m[1], 10);
              if (id > maxId) maxId = id;
            }
          });
          if (maxId > 4)      zoneName = "VAN GIANG";
          else if (maxId > 0) zoneName = "MIDORI";
        }

        // Ưu tiên 3: tìm từ khoá trong tiêu đề trang (tránh menu)
        if (zoneName === "Chưa xác định") {
          for (const el of document.querySelectorAll('h1, h2, h3, .page-title, .header-title')) {
            const txt = el.textContent.trim().toUpperCase();
            if (txt.includes("VAN GIANG") || txt.includes("VĂN GIANG")) { zoneName = "VAN GIANG";  break; }
            if (txt.includes("MIDORI"))                                   { zoneName = "MIDORI";     break; }
            if (txt.includes("THANH KHE") || txt.includes("THANH KHÊ") || txt.includes("ENERGY MONITORING")) {
              zoneName = "THANH KHE"; break;
            }
          }
        }

        // ── Thu thập dữ liệu ───────────────────────────────────────────────
        const frameData = {};

        // Đồng hồ Văn Giang / Midori (phần tử có ID chuẩn)
        document.querySelectorAll('[id^="power-meter-"][id$="-value"]').forEach(el => {
          const m = el.id.match(/^power-meter-(\d+)-value$/);
          if (m) frameData[parseInt(m[1], 10)] = el.textContent.trim();
        });

        // Bảng THANH KHÊ: quét từng hàng và cập nhật cột Value theo từng header nhóm (hỗ trợ cả bảng gộp nhiều phần)
        document.querySelectorAll('table').forEach(table => {
          let valueIndex = -1;

          // Kiểm tra trước trong thead nếu có
          const theadRows = Array.from(table.querySelectorAll('thead tr'));
          for (const hRow of theadRows) {
            const hCells = Array.from(hRow.cells || []);
            const idx = hCells.findIndex(c => {
              const t = c.textContent.trim().toLowerCase();
              return t === 'value' || t === 'giá trị';
            });
            if (idx !== -1) valueIndex = idx;
          }

          Array.from(table.querySelectorAll('tr')).forEach(row => {
            // Bỏ qua các tr thuộc bảng lồng bên trong (tránh trùng lặp)
            if (row.closest('table') !== table) return;

            const cells = Array.from(row.cells || []);
            if (cells.length < 2) return;

            // Nếu hàng hiện tại là dòng tiêu đề (VD: "Name | Serial Number | Last time | Value | ..."), cập nhật lại valueIndex
            const headerValIdx = cells.findIndex(c => {
              const t = c.textContent.trim().toLowerCase();
              return t === 'value' || t === 'giá trị';
            });
            if (headerValIdx !== -1) {
              valueIndex = headerValIdx;
              return;
            }

            for (let i = 0; i < cells.length; i++) {
              const name = cells[i].textContent.trim();
              if (!PARAMS.includes(name)) continue;

              let val = (valueIndex !== -1 && valueIndex < cells.length)
                ? cleanValue(cells[valueIndex].textContent)
                : "";
              if (!val && valueIndex === -1) {
                for (let j = i + 1; j < cells.length; j++) {
                  val = cleanValue(cells[j].textContent);
                  if (val) break;
                }
              }
              if (val) frameData[name] = val;
            }
          });
        });

        return { detectedZone: zoneName, meterNumbers: frameData };
      },
      args: [paramsJson]
    }, (results) => {
      if (chrome.runtime.lastError || !results?.length) {
        meterZoneTitle.textContent = "Chỉ số: Lỗi";
        meterList.innerHTML = '<div class="empty-state">Không thể truy xuất dữ liệu từ trang web</div>';
        return;
      }

      // Ưu tiên frame có dữ liệu thực tế (tránh frame menu bị nhận diện trước)
      const dataFrame = results.find(r => r.result && Object.keys(r.result.meterNumbers).length > 0);
      const currentZoneName = dataFrame?.result.detectedZone
        ?? results.find(r => r.result?.detectedZone !== "Chưa xác định")?.result.detectedZone
        ?? "Khu Vực A";

      meterZoneTitle.textContent = `Chỉ số: ${currentZoneName}`;

      const finalIdList = getMeterIdsForZone(currentZoneName);
      const finalValues = {};
      finalIdList.forEach(i => finalValues[i] = "Không thấy");

      results.forEach(({ result }) => {
        if (!result?.meterNumbers) return;
        finalIdList.forEach(i => {
          if (result.meterNumbers[i] != null) finalValues[i] = result.meterNumbers[i];
        });
      });

      updatePopupUI(finalValues, finalIdList, currentZoneName);
      copyAllMeterBtn.setAttribute('data-raw-text', finalIdList.map(i => finalValues[i]).join('\n'));
    });
  }

  // ─── Cập nhật giao diện danh sách chỉ số ─────────────────────────────────
  function updatePopupUI(finalValues, idList, zoneName) {
    meterList.innerHTML = '';
    meterList.classList.toggle('single-column', zoneName === "THANH KHE");
    idList.forEach(i => {
      const item = document.createElement('div');
      item.className = 'meter-item';
      const label = typeof i === 'string' ? i : `Meter ${i}`;
      item.innerHTML = `<span class="meter-id">${label}:</span> <span class="meter-val">${finalValues[i]}</span>`;
      meterList.appendChild(item);
    });
  }

  // ─── Sự kiện nút ─────────────────────────────────────────────────────────
  refreshMeterBtn.addEventListener('click', () => {
    if (activeTabId) getAllPowerValues(activeTabId);
  });

  copyAllMeterBtn.addEventListener('click', async () => {
    const text = copyAllMeterBtn.getAttribute('data-raw-text');
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      const span = copyAllMeterBtn.querySelector('span');
      const original = span.textContent;
      span.textContent = "Copied!";
      copyAllMeterBtn.classList.add('copied');
      copyAllMeterBtn.disabled = true;
      setTimeout(() => {
        span.textContent = original;
        copyAllMeterBtn.classList.remove('copied');
        copyAllMeterBtn.disabled = false;
      }, 1000);
    } catch (err) {
      console.error('Không thể copy:', err);
    }
  });
});
