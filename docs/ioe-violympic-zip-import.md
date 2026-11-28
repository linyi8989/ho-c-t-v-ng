# Nhập câu hỏi IOE/Violympic bằng JSON hoặc ZIP kèm ảnh

## Hai cách nhập dùng song song

- **Cách cũ:** dán JSON vào ô **JSON từ ChatGPT**, bấm **Ghép vào bảng**, chỉnh nội dung/ảnh và lưu vào bank. JSON không có trường ảnh local không cần sửa. Cả `{"questions":[...]}` và mảng `[...]` vẫn được nhận.
- **Cách ZIP:** chọn **Chọn ZIP**, xem trước ảnh ghép với từng câu/phương án, bấm **Tải ảnh và ghép vào bảng soạn**, kiểm tra rồi lưu vào bank. Chọn ZIP chưa tải ảnh lên và chưa lưu câu vào ngân hàng.

Chọn đúng **Môn / Lớp / Cấp** trước khi soạn. Phân loại lấy từ các bộ chọn này, không lấy từ tên ZIP. Nội dung nhập thêm được nối vào sau các dòng đang soạn; không ghi đè bảng cũ.

## Bố trí thư mục

```text
de-violympic.zip
├── questions.json
└── images/
    ├── cau001_01.png
    ├── cau001_02.png
    ├── cau001_A.png
    ├── cau001_B.png
    └── cau002_01.jpg
```

`questions.json` phải là JSON hợp lệ, lưu UTF-8. Đặt nó cạnh thư mục `images`, sau đó chọn cả hai và nén ZIP. Một thư mục bao ngoài duy nhất cũng được nhận, ví dụ `de01/questions.json` và `de01/images/...`; đường dẫn trong JSON vẫn tính từ thư mục chứa `questions.json`.

Không cần ảnh cho mọi câu. Câu chỉ có chữ có thể bỏ `imageFiles` hoặc để `[]`. Những ảnh trong ZIP không được JSON tham chiếu sẽ được báo số lượng và không tải lên.

## Quy ước đặt tên

| Vị trí | Tên đề xuất |
| --- | --- |
| Ảnh thứ nhất của câu 1 | `images/cau001_01.png` |
| Ảnh thứ hai của câu 1 | `images/cau001_02.png` |
| Ảnh của phương án A câu 1 | `images/cau001_A.png` |
| Hai ảnh của phương án B câu 1 | `images/cau001_B_01.png`, `images/cau001_B_02.png` |
| Ghép câu từ nhiều đề | `images/de01_cau001_01.png`, `images/de02_cau001_01.png` |

Ưu tiên tên không dấu, không khoảng trắng; thêm số 0 phía trước để dễ sắp xếp. Tên không bắt buộc theo mẫu này, nhưng đường dẫn trong JSON phải khớp tên tệp, cả phần mở rộng và chữ hoa/thường. Dùng dấu `/`, không dùng đường dẫn máy tính như `C:\...`, URL web hoặc base64. Không dùng đoạn `..`. Không có hai tệp trùng đường dẫn trong một ZIP.

Việc ghép dựa vào đường dẫn khai báo, không dựa vào thứ tự chọn/nén ảnh. `sourceNumber` chỉ giúp đối chiếu câu nguồn; đổi vị trí câu trong JSON không đổi ảnh đã chỉ định.

## JSON minh họa

Ví dụ dưới đây mô tả vị trí ảnh, không phải đề thi thật. Thay nội dung, đáp án, lời giải và ảnh bằng dữ liệu của đề nguồn.

```json
{
  "questions": [
    {
      "title": "Chọn đáp án đúng",
      "sourceNumber": "1",
      "prompt": "Quan sát các hình và chọn đáp án đúng.",
      "imageFiles": [
        "images/cau001_01.png",
        "images/cau001_02.png"
      ],
      "options": [
        {
          "text": "",
          "imageFiles": ["images/cau001_A.png"]
        },
        {
          "text": "",
          "imageFiles": ["images/cau001_B.png"]
        }
      ],
      "answer": "A",
      "explanation": "Thay bằng hướng dẫn giải đúng theo đề nguồn.",
      "teacherNote": ""
    },
    {
      "title": "Điền số thích hợp",
      "sourceNumber": "2",
      "prompt": "8 × 7 = ...",
      "options": [],
      "answer": "56",
      "explanation": "8 nhân 7 bằng 56, nên điền 56.",
      "teacherNote": ""
    }
  ]
}
```

`imageFiles` là danh sách ảnh theo đúng thứ tự hiển thị, được đặt ở thân câu hoặc trong từng đối tượng phương án. Phương án chỉ có hình dùng `"text":""`; ảnh được gắn trước khi dòng được đưa vào bảng soạn. Phương án có cả chữ và ảnh giữ chữ gốc trong `text`. Ảnh của mỗi phương án đi theo phương án khi đề trộn thứ tự.

Mẫu một ảnh `"imageFile":"images/cau001_01.png"` cũng được nhận. Nếu đồng thời có `imageFile` và `imageFiles`, ảnh trong danh sách đứng trước, ảnh đơn được thêm sau; đường dẫn giống nhau được dùng một lần. Nên thống nhất dùng `imageFiles` cho đề mới.

`answer`, `answerSpec` (phân số/thập phân/đơn vị/sắp xếp/nối cặp), `explanation`, `teacherNote` và `passage` giữ cách dùng hiện tại. Ghi chú riêng vẫn không hiển thị cho học sinh. Với nối cặp, có thể đặt `imageFiles` trong từng đối tượng của `pairs.left`/`pairs.right`.

## Nhập và kiểm tra

1. Chọn ZIP. Hệ thống kiểm tra cấu trúc/tệp rồi hiện số câu, số ảnh và các vị trí ghép; chưa upload ảnh.
2. Đối chiếu số nguồn, nội dung, ảnh xem trước và vị trí **Câu hỏi / Phương án A, B...**. Bấm **Hiện thêm 20 vị trí** để xem tiếp gói lớn.
3. Bấm **Tải ảnh và ghép vào bảng soạn**. Một ảnh được dùng ở nhiều vị trí chỉ tải một lần trong gói. Nếu tải lỗi, thử lại từ gói đang giữ; những ảnh đã tải thành công được dùng lại.
4. Xem/sửa các dòng trong bảng, bổ sung đáp án nếu nguồn thiếu, rồi bấm **Lưu vào bank**. Dữ liệu ảnh đã chuyển thành tham chiếu lưu trữ của hệ thống, không giữ đường dẫn ZIP trong câu đã lưu.

Thiếu ảnh, sai chữ hoa/thường, tên trùng, sai định dạng hoặc quá giới hạn sẽ được báo, không tự đoán hay bỏ ảnh. Nếu chọn một ZIP mới bị lỗi khi đã có bản xem trước, bản xem trước cũ vẫn còn và mang đúng tên gói cũ. Chỉ ảnh local được upload; các tham chiếu `media` đã có được giữ nguyên và server kiểm tra quyền khi lưu.

Gói đang xem trước giữ trong bộ nhớ của trang; tải lại/đóng trang trước khi ghép cần chọn ZIP lại. Sau khi ghép thành công, nội dung và tham chiếu ảnh vào working draft theo cơ chế lưu nháp cũ. Tải ảnh lên không đồng nghĩa với lưu câu hay xuất bản đề.

## Giới hạn

- ZIP tối đa **50 MB**, tối đa **5.000 mục**, tổng dung lượng sau giải nén tối đa **150 MB**.
- `questions.json`: **1–500 câu**, tối đa **1,5 MB**.
- Ảnh **PNG, JPG/JPEG, WebP, GIF**, tối đa **10 MB mỗi ảnh**; không dùng ZIP có mật khẩu hoặc nhiều phần.
- Mỗi vị trí tối đa **4 tệp media**, tính cả ảnh và audio đã có. Giới hạn tính riêng ở thân câu và từng phương án, không phải tổng ảnh cả câu.
- ZIP mới nhận ảnh local; audio vẫn tải thủ công bằng công cụ hiện tại hoặc dùng tham chiếu `media` hợp lệ đã có.

## Ranh giới triển khai

ZIP được đọc trong trình duyệt bằng `fflate@0.8.3`. Chỉ giải nén JSON và ảnh được tham chiếu, sau khi kiểm tra kích thước/đường dẫn của toàn gói; không giải nén ra ổ đĩa server. Ảnh dùng API upload và kiểm tra quyền sở hữu hiện có. Không thêm bảng, schema đề, provider hay cơ chế chấm mới.

Parser câu hỏi từ chối các đường dẫn local còn chưa được giải quyết; vì vậy dán JSON có `imageFiles` vào cách cũ sẽ báo cần nhập ZIP thay vì lưu mất ảnh. JSON cũ không có đường dẫn local, danh sách ảnh rỗng và `media` đã quản lý vẫn tương thích.
