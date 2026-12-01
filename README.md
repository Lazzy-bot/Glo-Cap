# Glo-Cap

> Phiên bản hiện tại: **v1.1.0** · Giấy phép: **MIT License**

Extension Chrome (Manifest V3) giúp chụp nhanh ảnh màn hình từng thẻ hoặc toàn bộ lưới thẻ trên trang web với độ nét **3x**, hỗ trợ **Copy** trực tiếp vào clipboard, **Download PNG**, và quét nhanh chỉ số đồng hồ năng lượng.

## Tính năng chính

- **Chụp thẻ tức thì (`Copy` / `Download` / `Update`)**: Tự động gắn nút thao tác khi di chuột vào các thẻ `.marker-popup-aeon-content`, `.site-sensor`, `.dashboard-block`, `.layout-item` và khung chứa nhiều thẻ (`Copy All` / `Download All`).
- **Độ phân giải sắc nét 3x**: Hỗ trợ đầy đủ icon SVG nội tuyến, SVG sprite (`<use>`), CSS `mask-image`, pseudo-element, Shadow DOM và nội dung bên trong `iframe`.
- **Quét chỉ số năng lượng trên Popup**: Tự động nhận diện khu vực (Thanh Khê 22 thông số, Văn Giang, Midori) và sao chép danh sách chỉ số chỉ với 1 click.

## Cài đặt nhanh

1. Tải hoặc clone thư mục dự án này (`https://github.com/Lazzy-bot/Glo-Cap`).
2. Mở Chrome và truy cập `chrome://extensions/`.
3. Bật **Developer mode** (Chế độ cho nhà phát triển) ở góc trên bên phải.
4. Nhấn **Load unpacked** (Tải tiện ích đã giải nén) và chọn thư mục `Glo-pic`.

## Phiên bản & Thay đổi

Xem chi tiết lịch sử phiên bản tại [CHANGELOG.md](CHANGELOG.md). Phiên bản được quản lý tập trung tại [`manifest.json`](manifest.json) và hiển thị tự động trong giao diện popup của extension.

## License

Dự án được phát hành theo giấy phép **MIT License** — xem chi tiết tại tệp [LICENSE](LICENSE).

### Thành phần bên thứ ba
- **html2canvas** (`html2canvas.min.js`) — Copyright (c) 2022 Niklas von Hertzen, phát hành theo giấy phép MIT License.
