# Tài liệu Thiết kế Phần mềm · PBL6 (Toàn bộ Vòng đời Sản phẩm)

Thư mục duy nhất lưu trữ toàn bộ tài liệu kỹ thuật, thiết kế, hướng dẫn triển khai, kiểm thử và vận hành của dự án **Hệ thống Kiosk giao tiếp Ngôn ngữ ký hiệu Việt Nam (PBL6)**, tổ chức theo **6 giai đoạn / 20 bước vòng đời phát triển phần mềm**:

```text
01-plan → 02-design → 03-build → 04-test → 05-deploy → 06-maintain
```

---

## Bản đồ Tài liệu theo 6 Giai đoạn

### 01 · PLAN (Định nghĩa sản phẩm, Nghiệp vụ & Phạm vi)
- [PRODUCT_BRIEF_AND_SPEC.md](01-plan/PRODUCT_BRIEF_AND_SPEC.md) — Bài toán, Actor, Business Flows, Phạm vi MVP/Out-of-scope & Tiêu chí nghiệm thu (Steps 01–04).
- **Lưu trữ kế hoạch giai đoạn đầu:**
  - [09_PRODUCT_ACCOUNTS_DATA_AND_DASHBOARD_DISCOVERY.md](01-plan/luu-tru/09_PRODUCT_ACCOUNTS_DATA_AND_DASHBOARD_DISCOVERY.md)
  - [10_PIPELINE_DATA_AND_PRODUCT_DESIGN.md](01-plan/luu-tru/10_PIPELINE_DATA_AND_PRODUCT_DESIGN.md)
  - [11_SENTENCE_APP_TRIAL.md](01-plan/luu-tru/11_SENTENCE_APP_TRIAL.md)
  - [12_CHATGPT_SUBSCRIPTION_ASSESSMENT.md](01-plan/luu-tru/12_CHATGPT_SUBSCRIPTION_ASSESSMENT.md)

### 02 · DESIGN (Kiến trúc, Dữ liệu, API, UI/UX & Phần cứng)
- [ARCHITECTURE_AND_API.md](02-design/ARCHITECTURE_AND_API.md) — Kiến trúc tổng thể Pi 4 ↔ Vision Laptop ↔ Homelab (cập nhật 30/12/2026), schema SQLite, hợp đồng API & bảo mật (Steps 05–09).
- [MO_HINH_M1_C1.md](02-design/MO_HINH_M1_C1.md) — Kiến trúc chi tiết M1 TCN `front_dtw_v1`, C1 SL-GCN INT8, tiền xử lý, bộ lọc từ chối & mã băm ONNX.
- [CONNECT_SYSTEM_STATUS_LED.md](02-design/CONNECT_SYSTEM_STATUS_LED.md) — Kiến trúc hợp nhất 8 trạng thái Kiosk & đèn LED RGB (`GPIO 17/27/22`).
- [DESIGN_WEB_ADMIN.md](02-design/DESIGN_WEB_ADMIN.md) — Hệ thống thiết kế giao diện & BI cho Web Admin.
- [SO_DO_KET_NOI.md](02-design/SO_DO_KET_NOI.md) — Sơ đồ kết nối mạng Tailscale Funnel, LAN & SSH tunnel.
- **Lưu trữ thiết kế & báo cáo tiến độ cũ:**
  - [PBL6_DECISION_AND_ARCHITECTURE.md](02-design/luu-tru/PBL6_DECISION_AND_ARCHITECTURE.md)
  - [ui_ux_slr_end_controls.pdf](02-design/luu-tru/ui_ux_slr_end_controls.pdf)
  - [PBL6_Tien_do_Embedded_EdgeAI_2026-10-29.pptx](02-design/luu-tru/PBL6_Tien_do_Embedded_EdgeAI_2026-10-29.pptx)

### 03 · BUILD (Hướng dẫn từng phân hệ AI, Kiosk, Web Admin & IoT)
- **AI (M1 Segmenter, M2 C1 INT8, ViT5):**
  - [M1_README.md](03-build/ai-m1-m2-vit5/M1_README.md) · [M1_HANDOFF.md](03-build/ai-m1-m2-vit5/M1_HANDOFF.md)
  - [C1_PAIR_README.md](03-build/ai-m1-m2-vit5/C1_PAIR_README.md)
  - [TRANSLATION_VIT5_README.md](03-build/ai-m1-m2-vit5/TRANSLATION_VIT5_README.md) · [GLOSS_TRANSLATION.md](03-build/ai-m1-m2-vit5/GLOSS_TRANSLATION.md)
- **Kiosk & Web Admin (`stt-app`):**
  - [STT_APP_README.md](03-build/kiosk-web-admin/STT_APP_README.md) · [STT_APP_AGENTS.md](03-build/kiosk-web-admin/STT_APP_AGENTS.md)
- **IoT & Phần cứng (ThingsBoard, Servo Pan-Tilt, LED RGB):**
  - [IOT_THINGSBOARD_README.md](03-build/iot-hardware/IOT_THINGSBOARD_README.md)
  - [pi4-bench/README.md](03-build/iot-hardware/pi4-bench/README.md) · [QUAN.md](03-build/iot-hardware/pi4-bench/QUAN.md) · [SMART_CAMERA.md](03-build/iot-hardware/pi4-bench/SMART_CAMERA.md) · [archive_loop.md](03-build/iot-hardware/pi4-bench/archive_loop.md)
  - [smart-camera-bench/README.md](03-build/iot-hardware/smart-camera-bench/README.md) · [PI_HANDOFF.md](03-build/iot-hardware/smart-camera-bench/PI_HANDOFF.md)

### 04 · TEST (Kiểm chứng Chất lượng, Benchmark & Bảo mật)
- [TEST_REPORT_AND_QA.md](04-test/TEST_REPORT_AND_QA.md) — Tổng hợp kiểm thử đa tầng (QA 7 tầng + AI eval, benchmark nhận dạng mở 29–30/12/2026, OTA Ed25519 & bảo mật Funnel).
- [M2_POSE_BENCHMARK.md](04-test/M2_POSE_BENCHMARK.md) · [TFIDF_EXPERIMENT.md](04-test/TFIDF_EXPERIMENT.md)

### 05 · DEPLOY (Triển khai Pi 4, Vision Laptop & Homelab)
- [HUONG_DAN_VAN_HANH.md](05-deploy/HUONG_DAN_VAN_HANH.md) — Hướng dẫn vận hành nhanh Web Admin, ThingsBoard, Dozzle, Pi Kiosk, Vision Backend LAN (`fixed15`), Loa I2S & Sao lưu.
- [DEPLOY_PI.md](05-deploy/DEPLOY_PI.md) · [PI4_M22_RUNBOOK.md](05-deploy/PI4_M22_RUNBOOK.md)

### 06 · MAINTAIN (Xử lý sự cố, Bàn giao & Cải tiến)
- [HANDOFF_OPEN_VOCAB_20261230.md](06-maintain/HANDOFF_OPEN_VOCAB_20261230.md) — Bàn giao nhận dạng mở `fixed15`, chuyển máy Vision LAN sang Minh & checklist tích hợp 350 gloss.
- [PI_KIOSK_KEYBOARD.md](06-maintain/PI_KIOSK_KEYBOARD.md) · [PI_TOUCHSCREEN_ROTATION.md](06-maintain/PI_TOUCHSCREEN_ROTATION.md)
- [HANDOFF_TEAMMATE_M2_PI.md](06-maintain/HANDOFF_TEAMMATE_M2_PI.md) · [HANDOFF_GLOSS_SENTENCE_20261123.md](06-maintain/HANDOFF_GLOSS_SENTENCE_20261123.md)

---

## Bản đồ 6 Giai đoạn / 20 Bước / 6 Cổng kiểm tra (Unified Engineering Workflow)

| Giai đoạn | Bước | Nội dung & Tài liệu đối chiếu trong PBL6 | Cổng kiểm tra (Gate) |
|---|---|---|---|
| **01 · PLAN** | 01–04 | Định nghĩa sản phẩm, bóc tách nghiệp vụ, chốt scope & AI harness → [PRODUCT_BRIEF_AND_SPEC.md](01-plan/PRODUCT_BRIEF_AND_SPEC.md) · [STT_APP_AGENTS.md](03-build/kiosk-web-admin/STT_APP_AGENTS.md) | **GATE 1:** Scope rõ, nghiệp vụ kiểm được, agent có ranh giới |
| **02 · DESIGN** | 05–09 | Kiến trúc hệ thống, dữ liệu & API, UI/UX, stack & roadmap → [ARCHITECTURE_AND_API.md](02-design/ARCHITECTURE_AND_API.md) · [MO_HINH_M1_C1.md](02-design/MO_HINH_M1_C1.md) · [DESIGN_WEB_ADMIN.md](02-design/DESIGN_WEB_ADMIN.md) | **GATE 2:** Kiến trúc, schema, API, UI & stack được duyệt |
| **03 · BUILD** | 10–13 | Dựng repo/môi trường, vertical slice, tích hợp dịch vụ & tính năng AI → [M1_README.md](03-build/ai-m1-m2-vit5/M1_README.md) · [C1_PAIR_README.md](03-build/ai-m1-m2-vit5/C1_PAIR_README.md) · [STT_APP_README.md](03-build/kiosk-web-admin/STT_APP_README.md) · [IOT_THINGSBOARD_README.md](03-build/iot-hardware/IOT_THINGSBOARD_README.md) | **GATE 3:** Vertical slice chạy được, diff đúng phạm vi, có bằng chứng |
| **04 · TEST** | 14–15 | QA 7 tầng + AI eval, review & security gate → [TEST_REPORT_AND_QA.md](04-test/TEST_REPORT_AND_QA.md) · [M2_POSE_BENCHMARK.md](04-test/M2_POSE_BENCHMARK.md) | **GATE 4:** QA, AI eval, security review & nghiệm thu đạt |
| **05 · DEPLOY** | 16–18 | Đóng gói CI/OTA, deploy staging/Pi & phát hành có rollback → [HUONG_DAN_VAN_HANH.md](05-deploy/HUONG_DAN_VAN_HANH.md) · [DEPLOY_PI.md](05-deploy/DEPLOY_PI.md) · [PI4_M22_RUNBOOK.md](05-deploy/PI4_M22_RUNBOOK.md) | **GATE 5:** Staging đạt, release được duyệt, có mốc rollback |
| **06 · MAINTAIN** | 19–20 | Quan sát sự cố, sao lưu, bàn giao & cải tiến vòng tiếp → [HANDOFF_OPEN_VOCAB_20261230.md](06-maintain/HANDOFF_OPEN_VOCAB_20261230.md) · [HANDOFF_TEAMMATE_M2_PI.md](06-maintain/HANDOFF_TEAMMATE_M2_PI.md) | **GATE 6:** Có telemetry/log, khả năng phục hồi & backlog cập nhật |

### Ba lớp kiểm soát xuyên suốt
1. **Con người quyết định · AI thực hiện:** Giảng viên/nhóm trưởng chốt mục tiêu, ngưỡng AI và duyệt release; agent hỗ trợ build, QA, đo đạc và tài liệu hóa trên phạm vi độc lập.
2. **Context engineering & traceability:** `AGENTS.md` + `tai-lieu-thiet-ke-phan-mem/` là nguồn sự thật thống nhất; mọi thay đổi đều gắn commit, log đo và mốc rollback.
3. **Security · Reliability · Cost:** Quyền tối thiểu (Funnel chặn `POST /api/admin/conversation-sync`, OTA ký số Ed25519), tách secrets khỏi repo, đo độ trễ và tài nguyên trước khi triển khai.
