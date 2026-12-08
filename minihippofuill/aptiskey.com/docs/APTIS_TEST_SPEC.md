# Aptis Tests — TEST CUỐI KHÓA (Lớp học) + TEST KHÓA ÔN (Ôn thi)

Nguồn yêu cầu: WEB.docx (2/12/2026). Tài liệu này là hợp đồng chung giữa server, trang học viên và trang admin.

## 1. Bản ghi bài test

Lưu trong bảng `practice_sets`, loại logic `aptis_test`:
- `data.__practice_type = 'aptis_test'`.
- Cột `type` chỉ nhận 4 kỹ năng, nên `create.js` sẽ tự lưu với `type='writing'` và `data.__storage_type`.
- Admin gửi `type: 'aptis_test'` cả khi create lẫn update để giữ dấu loại.

```jsonc
{
  "title": "TEST CUỐI KHÓA",                // hiện cho học viên
  "type": "aptis_test",
  "duration_minutes": 120,                  // tổng tham khảo (>0)
  "data": {
    "__practice_type": "aptis_test",
    "test_kind": "final" | "onthi",         // final = Lớp học (thẻ cuối lưới buổi); onthi = mục TEST KHÓA ÔN
    "band": "B1" | "B2" | null,             // final: bắt buộc; onthi: null
    "class_ids": ["<uuid homework_class>"], // final: các lớp được làm bài (bắt buộc khi lưu từ admin).
                                            //   Rỗng/thiếu = bài cũ, áp dụng mọi lớp cùng band.
    "enabled": true,                         // false = học viên không thấy
    "access_password": "abc123",             // CHỈ admin đọc được (server cắt khỏi mọi response cho học viên)
    "opens_at": "ISO" | null,                // null = mở ngay
    "closes_at": "ISO" | null,               // null = không đóng
    "note": "Ghi chú hiện cho học viên",
    "sections": {
      "listening": { "enabled": true, "set_id": "<uuid key_listening>", "minutes": 40 },   // chỉ final
      "reading":   { "enabled": true, "set_id": "<uuid key_reading>",   "minutes": 35 },   // chỉ final
      "speaking":  { "enabled": true, "parts": [PART, ...] },
      "writing":   { "enabled": true, "lesson": "writingkey001", "minutes": 50 }
    }
  }
}
```

**`PART`.** Thời gian tính bằng giây. Từng câu có thể ghi đè thời gian của part.

```jsonc
{
  "part": 1,                       // 1..4
  "title": "Part 1",
  "intro_text": "…",               // hướng dẫn đầu part (có thể rỗng)
  "intro_audio_url": "",           // audio hướng dẫn (có thể rỗng)
  "images": ["url", "..."],        // Part 2/3: hiện ở MỌI câu; Part 4: hiện cùng câu hỏi
  "prep_seconds": 5,               // thời gian chờ trước khi ghi âm (P1-3 mặc định 5; P4 mặc định 60, KHÔNG ghi âm)
  "answer_seconds": 30,            // P1 30, P2 45, P3 45, P4 120
  "questions": [ { "prompt": "…", "audio_url": "", "prep_seconds": null, "answer_seconds": null } ]
}
```

**Luật chạy Speaking**, khoảng 15 phút, tự chuyển trang, không cho quay lại:
- **Part 1, 2, 3:** mỗi câu là một màn.
  1. Hiện ảnh của part (P2/P3) và câu hỏi.
  2. Phát audio câu hỏi nếu có.
  3. Đếm `prep_seconds` (không ghi âm).
  4. Ghi âm `answer_seconds` (tự bắt đầu, tự dừng), rồi sang câu tiếp.
- **Part 4:** một màn duy nhất.
  - Hiện 3 câu hỏi chữ to, **mỗi câu một dòng**, cùng ảnh.
  - Phát audio câu hỏi nếu có.
  - Đếm `prep_seconds` (mặc định 60, **không ghi âm**).
  - Sau đó ghi âm `answer_seconds` (mặc định 120). Cả Part 4 chỉ có một file ghi âm.
- **Trước Part 1:** màn "Kiểm tra micro". Bấm "Bắt đầu" để xin quyền micro và kích hoạt audio.

## 2. API

Tất cả là action của dispatcher `/api/practice_sets/<action>`.

**`GET test-list`** — cần học viên đã đăng nhập. Trả `{ tests: [SUMMARY] }` gồm các bài học viên được thấy.
- **Bài `final`:** học viên khoá Lớp học có band khớp. Band lấy từ `users.band`, không có thì lấy từ lớp được gán.
- **Bài `onthi`:** học viên khoá "Aptis" hoặc "Lớp ôn thi".
- **Admin:** thấy tất cả bài (kể cả `enabled=false`), có thêm `access_password` để quản trị.
- `?kind=final|onthi` để lọc theo loại.

```jsonc
SUMMARY = { "id", "title", "test_kind", "band", "enabled", "opens_at", "closes_at", "note",
            "status": "upcoming" | "open" | "closed",
            "sections": { "listening": {"enabled","minutes"}, "reading": {"enabled","minutes"},
                          "speaking": {"enabled","part_count","question_count","total_seconds"},
                          "writing": {"enabled","minutes"} } }
```

**`POST test-unlock`** — body `{ id, password }`.
- Kiểm tra lần lượt:
  - học viên có quyền với bài,
  - `enabled`,
  - đang trong lịch mở,
  - mật khẩu đúng (admin không cần mật khẩu).
- Thành công trả `{ test: FULL (đã bỏ access_password), token, expires_at }`.
- Lỗi trả 403 kèm `{ error }` tiếng Việt, ví dụ: "Mật khẩu không đúng.", "Bài test sẽ mở từ 08:00 05/12/2026.", "Bài test đã đóng lúc …".

**`GET test-admin`** — chỉ admin. Trả `{ tests: [nguyên bản ghi] }`.

Khi tạo, sửa, xoá bài test, admin dùng các action sẵn có: `create`, `update` (PUT, gửi kèm `type: 'aptis_test'`), `delete`.

Từ nay `list` và `get` **không bao giờ** trả `data` của bản ghi `aptis_test` cho người không phải admin. `get` với admin vẫn trả đầy đủ.

**Token**
- Dạng `base64url(JSON{t:testId,u:userId,e:expMs}).base64url(HMAC-SHA256)`.
- Hạn dùng 8 giờ.
- Server kiểm tra token khi học viên nộp bài.

## 3. Nộp bài

Dùng `POST /api/practice_results/submit` như các bài khác:
- `practiceType`: `'listening' | 'reading' | 'speaking' | 'writing'`
- `mode`: `'test'`
- `setId`: `<testId>`
- `setTitle`: `"<title> — Listening"`, ví dụ

```jsonc
metadata: {
  "submission_kind": "aptis_test",
  "test_id": "<testId>", "test_kind": "final|onthi", "test_title": "…",
  "test_section": "listening|reading|speaking|writing",
  "test_token": "<token từ test-unlock>",      // server kiểm tra rồi xoá, lưu test_verified=true
  "client_submission_id": "…",
  "test_band": "B1|B2",                        // band của lớp; KHÔNG ghi vào metadata.band
  "class_id": "<uuid>",                        // server tự gắn = lớp hiện tại của học viên (bỏ giá trị client gửi)
  "band": "Pending",                           // Speaking/Writing: band giáo viên chấm (chờ chấm)
  // + dữ liệu riêng của kỹ năng như hiện nay: key_review / speaking_answers / user_answers …
  // Speaking thêm missing_recordings: [nhãn câu không có bản ghi]
}
```

Server từ chối khi:
- token sai hoặc hết hạn,
- bài đã đóng quá 30 phút,
- `practiceType` khác `test_section` (400),
- học viên đã nộp phần đó rồi (trả 409, trừ khi trùng `client_submission_id`).

Server luôn lưu `set_id = test_id`. Học viên không bao giờ nhận lại điểm tự tính hay `key_review`:
- phản hồi của `submit` chỉ có `{id, practice_type, submitted_at, metadata:{submission_kind,test_id,test_section}}`;
- `my-list` luôn bỏ `key_review`; chưa chấm (`admin_graded_at` trống) thì `total_score`/`part_scores` = null.

Chống mất bài (client, `js/aptis_test_common.js`):
- Hạn giờ từng phần lưu localStorage, bị cắt tại `closes_at + 25′` để kịp nộp trước khi server đóng.
- Bài làm xong được giữ ở `aptis_test_pending_*` tới khi server nhận. Trang phần thi thấy pending sẽ chuyển về hub, hub tự gửi lại (có nút "Gửi lại").
- Writing lưu nháp (`aptis_test_draft_*`) khi gõ và mỗi 5 giây. Tải lại trang thì khôi phục; hết giờ chỉ tự nộp sau khi đã khôi phục nháp.
- Hub đồng bộ cờ "đã nộp" theo server: có bài thì đặt cờ, admin xoá bài thì gỡ cờ (để làm lại).
- Đang làm test mà mở chính bộ key đó ở chế độ luyện tập (bỏ `&test=`) → tự chuyển về chế độ test.

Bài test do giáo viên chấm: nộp Writing **không** chạy AI sửa lỗi, và học viên không tự gọi AI chấm được (`ai-grade-*` chặn `aptis_test` với học viên).

## 4. Phía học viên

**Thông tin mở khoá** lưu ở `sessionStorage['aptis_test_unlock_<testId>']`, dạng `{ token, expires_at, test }`.
- Mọi trang làm bài đọc thông tin này qua `js/aptis_test_common.js` (`window.AptisTest`).
- Không có thông tin này thì chuyển về trang hub để nhập mật khẩu.

**Các trang**
- **Hub:** `bai_test.html?id=<testId>`. Gồm ô nhập mật khẩu, danh sách 4 phần (trạng thái "Chưa làm" / "Đã nộp"), và nút vào từng phần.
- **Trang làm từng phần:**
  - Listening: `listening_bode_set.html?set=<set_id>&test=<testId>`
  - Reading: `reading_bode_set.html?set=<set_id>&test=<testId>`
  - Speaking: `test_speaking.html?test=<testId>`
  - Writing: `writing_question.html?lesson=<lesson>&test=<testId>`

**Chế độ test**, bật khi URL có `test=`:
- Bỏ trang giới thiệu đầu.
- Dùng thời gian do admin đặt.
- Mốc hết giờ lưu ở `localStorage`, nên tải lại trang không tính lại thời gian.
- **Hết giờ thì tự nộp.**
- Ẩn các nút gợi ý: Check result, Show paragraph, Xem mẹo.
- Nộp xong quay về hub.

**Danh sách bài test**
- **Lớp học** (`lop_hoc.html`): thêm thẻ "TEST CUỐI KHÓA" sau buổi cuối của band.
  - Server chỉ trả bài có `class_ids` chứa lớp của học viên (hoặc bài cũ không có `class_ids` cùng band).
  - Tóm tắt có `for_class: true` cho bài riêng của lớp; lớp đã có bài riêng thì trang Lớp học bỏ bài chung cả band.
  - Học viên lớp khác mở link bài → `test-unlock` 403 "Bài test này không dành cho lớp của bạn."
- **Ôn thi:** thêm mục menu "TEST KHÓA ÔN", dẫn tới `test_khoa_on.html` là danh sách các đợt test.

## 5. Admin

Trang `admin_aptis_tests.html`. Link tới trang này đặt ở `admin_upload` (sidebar) và `admin_lop_hoc`.
- Tạo, sửa, xoá bài test (cả 2 loại).
- Soạn từng phần:
  - chọn bộ key listening / key reading,
  - Speaking chia theo part, có upload ảnh và audio,
  - chọn bài writing.
- Đặt mật khẩu, lịch mở, bật/tắt bài.
- TEST CUỐI KHÓA: chọn lớp áp dụng (ô "Lớp áp dụng", lọc theo band + tên lớp). `test-admin` trả kèm `classes: [{id,title,band}]`.
- Nhân bản bài (nút copy): giữ đề + thời gian, bỏ lớp, mật khẩu mới.
- Xem bài nộp theo từng test (lọc `submissionKind=aptis_test`):
  - điểm Listening / Reading,
  - nghe ghi âm Speaking,
  - đọc bài Writing,
  - chấm tay qua `PATCH /api/practice_results/update`.
- Lọc bài nộp theo lớp: lớp = `metadata.class_id` (bài nộp mới), bài cũ thì lấy lớp hiện tại của học viên.
- Xuất Word (Writing): `js/docx_writer.js` tạo .docx ngay trên trình duyệt.
  - Nút "Xuất Word (Writing)": mọi bài Writing khớp bộ lọc (bài test, lớp, trạng thái, tìm kiếm), mỗi học viên 1 trang, sắp theo lớp rồi tên.
  - Nút "Tải file Word" trong cửa sổ chấm: 1 bài.
