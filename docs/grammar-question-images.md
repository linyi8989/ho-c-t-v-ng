# Ảnh cho câu hỏi ngữ pháp

## Cách sử dụng

Trong phần soạn ngữ pháp, mỗi câu tự luận/viết lại câu hoặc trắc nghiệm có mục **Ảnh câu hỏi (tùy chọn)** ngay dưới nội dung câu hỏi. Nhóm trắc nghiệm trong bài kết hợp dùng cùng mục này.

1. Chọn **Thêm ảnh** rồi chọn ảnh từ thư viện, tải tệp, kéo thả hoặc dán ảnh bằng Ctrl+V. Hỗ trợ PNG, JPEG, WebP và GIF qua kho media hiện có.
2. Có thể nhập mô tả ảnh, chọn **Thay ảnh** hoặc **Gỡ ảnh**. Nút lưu đề tạm khóa trong lúc ảnh đang tải; tải lỗi giữ nguyên ảnh đã chọn trước đó.
3. Lưu đề như bình thường. Working draft, mở lại đề và nhân bản câu/bộ đề giữ thông tin ảnh.

Học sinh nhìn thấy nội dung câu hỏi, khung ảnh rồi phần trả lời. Khung theo chiều rộng câu hỏi, giữ nguyên tỷ lệ, giới hạn chiều cao theo màn hình và có **Phóng to ảnh**. Câu không có ảnh không sinh khung trống. Trên điện thoại, ảnh và đáp án vẫn xếp dọc.

## Luồng lưu dữ liệu

- `GrammarQuestion.image` là metadata tùy chọn `{ assetId, url, alt? }`; mô tả tối đa 300 ký tự. Không lưu binary/base64 trong dữ liệu đề. Không thêm bảng hoặc chạy migration dữ liệu cũ.
- Form tái sử dụng `FileDropPasteInput` và API media dùng chung. Server xác minh asset tồn tại, đang active, đúng loại ảnh và quyền sử dụng, sau đó lấy URL chuẩn từ metadata server. Ảnh của đề nguồn được phép giữ khi sao chép một đề mà giáo viên có quyền truy cập.
- Normalizer của đề thường và nhóm trắc nghiệm kết hợp giữ ảnh theo ID câu hỏi. Student response chỉ nhận metadata công khai; trường lạ và dữ liệu riêng tư bị loại.
- Cả prepared/lazy attempt và lượt tạo trực tiếp đều chụp `GrammarAttemptQuestion.imageSnapshot`. Đổi/gỡ ảnh trong đề không sửa ảnh của lượt đã bắt đầu. Xem lại, kết quả giáo viên và History dùng snapshot đó; quyền xem đáp án vẫn theo chính sách hiện có.
- `GrammarQuestionImage` là khung dùng chung. `ExamImageViewer` giữ Tab trong cửa sổ ảnh và xử lý Esc tại cửa sổ ảnh, tránh đóng luôn History bên dưới.
- Gỡ ảnh chỉ bỏ liên kết ở câu hỏi. API archive media từ chối nếu bất kỳ đề ngữ pháp (kể cả draft/archived) hoặc attempt còn tham chiếu ảnh. Bộ kiểm kê bảo trì hiện có tiếp tục bảo vệ tệp qua hàng `listening_assets`.

## Kiểm tra và phát hành

Regression về validation, quyền dùng ảnh, lưu/mở lại/clone, bài kết hợp, snapshot/History và giữ media nằm trong `src/server/grammar/images.test.ts`, chạy cùng `npm run test:grammar`. Bằng chứng API/native SQLite và giao diện desktop/mobile của lần triển khai này nằm trong `.data/grammar-question-images-qa`.

Lần kiểm tra cuối đạt 770 trường hợp regression, TypeScript, build Node 22, khởi động bản build và tương thích cũ. Kiểm tra trình duyệt bao gồm 25 bản ghi kích thước ở 1366/390/320 px; dữ liệu gốc trước khi người dùng thử vẫn khớp bản sao lưu (58 bảng, 1.434 dòng). Localhost đã trả đúng trang quản trị và module thêm ảnh tại cổng 3001. CODEMAP mục 223 ghi các tệp chính, luồng dữ liệu và dấu vân tay của bản build.

Thay đổi cần client và server cùng phiên bản, sau đó khởi động lại Node/Passenger. Localhost dùng launcher kiểm thử hiện có; chưa phát hành lên hosting. Khi đã có đề phụ thuộc ảnh, rollback phải giữ renderer và snapshot tương thích với ảnh để học sinh vẫn đọc đủ câu hỏi.
