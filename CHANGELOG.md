# Changelog

Tất cả các thay đổi đáng chú ý của dự án **Glo-Cap** được ghi lại tại đây theo chuẩn [Semantic Versioning](https://semver.org/).

## [1.1.0] - 2026-12-01

### Added
- Thêm tệp giấy phép [LICENSE](LICENSE) (MIT License) và thông tin phiên bản hiển thị trực tiếp trên giao diện popup (`v1.1.0 · MIT License`).
- Thêm cơ chế chụp 2 tầng: chụp native qua `chrome.tabs.captureVisibleTab` cho khung hình hợp lệ và render DOM **3x** qua `html2canvas` cho thẻ dài, bị che khuất, bị cuộn cắt, popup bản đồ hoặc thẻ năng lượng độ phân giải cao.
- Bổ sung tài liệu hướng dẫn cài đặt và sử dụng ([Huong_Dan_Su_Dung_Glo-Cap.pptx](Huong_Dan_Su_Dung_Glo-Cap.pptx)).

### Changed
- Nâng cấp `content.js` với khả năng tiền raster hóa SVG/sprite `<use>`, CSS `mask-image`, pseudo-element (`::before`/`::after`), hỗ trợ `overflow: visible`, trộn màu nền bán trong suốt và khôi phục kích thước cho thẻ có CSS `transform: scale(...)`.
- Nâng cấp `background.js` với cache ảnh và cơ chế thử lại kèm thông tin xác thực khi tải ảnh cross-origin.
- Cải tiến `popup.js` ưu tiên frame chứa dữ liệu và hỗ trợ quét đủ 22 thông số khu vực **Thanh Khê** (bao gồm các phần Power Meter gộp bảng).

## [1.0.0] - 2026-06-27

### Added
- Phát hành ban đầu extension Chrome **Glo-Cap** (Manifest V3) với các nút nổi Copy/Download/Update trên thẻ, hỗ trợ chụp độ phân giải cao và quét chỉ số năng lượng trên popup.
