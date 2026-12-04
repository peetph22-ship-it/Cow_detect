# ใบงานสำหรับ AI agent ตัวอื่น (Antigravity / Gemini) ระหว่างรอ quota ของ Claude (1 ธ.ค. 2569)

เขียนโดย Claude เมื่อ 30 พ.ย. 2569 · ผู้สั่งงานคือเจ้าของโปรเจกต์ (ผู้ใช้) · ทำเฉพาะงานในรายการนี้ งานอื่นให้จดไว้ท้ายไฟล์ในหัวข้อ "สิ่งที่เจอระหว่างทำ"

## 0. อ่านก่อนเริ่ม (บังคับ)

1. `CLAUDE.md` (กติกาของโปรเจกต์ ใช้กับ agent ทุกตัว) และ `docs/HANDOFF.md` (สถานะล่าสุด)
2. ภาษาที่คุยกับผู้ใช้: ไทย · คอมเมนต์ในโค้ด: ไทยแบบเดียวกับไฟล์เดิม

## 1. กติกาที่ห้ามฝ่าฝืน

- **ห้ามเขียนฐานข้อมูลจริง** (Supabase) ทุกกรณี อ่านได้อย่างเดียว (`BEGIN TRANSACTION READ ONLY` ผ่าน `backend_node/scripts/lib/reportCommon.js`) แก้ schema = เขียนไฟล์ใน `backend_node/migrations/` ให้ผู้ใช้รันเอง
- **ห้าม push / merge / deploy / เปลี่ยนค่า env บน Render หรือ Cloudflare** ผู้ใช้ทำเอง · ทำงานบน branch ใหม่จาก `main` ล่าสุด แล้วบอกคำสั่ง push ให้ผู้ใช้
- **ห้ามแฟลช firmware และห้ามแก้ `firmware/`** (ต้องทดสอบกับบอร์ดจริง ให้ Claude ทำ)
- **ห้ามเปลี่ยนโมเดล YOLO / ขนาดภาพ (480) / เกณฑ์ความมั่นใจ (0.25)** ผู้ใช้ตัดสินใจแล้วว่าคง 480/0.25 ไว้ก่อนวันฟาร์ม (ผลทดลอง 640 อยู่ใน `docs/PROJECT_PLAN.md`)
- **ห้ามแตะ `.env`, `secrets.h`, คีย์ใด ๆ** และห้ามพิมพ์ค่าคีย์ออกมา
- **ห้ามส่ง token ที่สร้างเองไปที่ server จริง** ทดสอบหน้าเว็บด้วย API จำลองบน localhost เท่านั้น (ตัวอย่าง stub: ดูหัวข้อ 4)
- ทุกตัวเลขในเปเปอร์ต้องมาจากสคริปต์ใน `backend_node/scripts/` ที่รันซ้ำได้ · ไม่อ้างว่า LSTM/Gemini/LINE ใช้งานจริง
- ก่อน commit ต้องผ่าน:
  ```bash
  for f in backend_node/scripts/test_*.js; do node "$f" || echo "FAIL $f"; done
  ```
  ```bash
  cd frontend && npx nuxi generate
  ```
- แก้เอกสาร .md แล้วสร้าง .html/.pdf ใหม่: `python3 docs/tools/md_to_html.py <ไฟล์.md> [--pdf]`
- ข้อความ commit ภาษาอังกฤษ สั้น บอกว่าแก้อะไรและทำไม

## 2. สถานะระบบตอนนี้ (สั้น)

- กล่อง ESP32-S3 firmware 1.6.4 ส่งค่า SHT40 ทุก 15 วิ + ดึงภาพจากกล้อง Dahua ส่งขึ้น server ทุก 15 วิ
- Server (Render 512 MB) ตั้ง `VISION_MODE=remote`: แค่รับภาพเข้าคิว Storage · **YOLO รันบนโน้ตบุ๊ก** `backend_node/scripts/local_vision_worker.js` (ไม่ใช้ Oracle/cloud แล้ว)
- ปัญหาที่ยังเปิด: ไฟเลี้ยงกล่องจากอะแดปเตอร์ 12 V (สงสัยใช้ร่วมกับกล้อง) ทำให้รีบูตวน → ผู้ใช้จะแยกไฟแล้วทดสอบ (ไม่ใช่งานของ agent)
- วันฟาร์ม 6 ธ.ค. (ทดลอง) และ 7 ธ.ค. (จริง) · **5 ธ.ค. หยุดแก้โค้ด**

## 3. งานที่มอบหมาย (เรียงตามความสำคัญ ทำทีละงาน คนละ commit)

> **อัปเดต 2 ธ.ค. 2569:** งานเดิม A–D เสร็จและ merge เข้า `main` แล้ว (`1275434`) · งานชุดใหม่ที่เจ้าของโปรเจ็กต์อนุมัติก่อน Code Freeze 5 ธ.ค. คือ **`V1`–`V4`** (แผนโดย Carbon, ลงมือทำโดย Neon, ไม่มี SQL Migration, ไม่แตะ `firmware/`, คง YOLO 480/0.25):
> - **`V1` (`feat/live-cow-cockpit`):** ส่ง `interval_sec` + สถานะ `collect` จาก `/cow-target`, คลิกกรอบวัวบน `CameraLatestView` เพื่อติดตามได้ทันที, ซิงก์จอภาพ-กราฟสองทาง, Live Auto-Refresh ใน `CowBehaviorTimeline` และแถบควบคุม Collect Mode บน `farm_detail`
> - **`V2` (`feat/repin-and-cow-selector`):** ปักหมุดซ้ำระดับนาทีจากภาพ `collect/` + Dropdown สลับดูวัวหลายตัว + บันทึก `repin_count`
> - **`V3` (`fix/consistent-3-postures`):** รวมท่าดื่มน้ำเข้ากับยืนในหน้ารายฝูงและ `herdExport.js` ให้ตรงนิยาม 3 ท่าเปเปอร์
> - **`V4` (`feat/paper-dataset-tools`):** สคริปต์ `prepare_annotation_set.js` (สุ่มภาพ + YOLO Pre-labels) และเพิ่มสถิติความต่อเนื่องใน `compare_video.js`

### งาน A–D (ชุด 1 ธ.ค. — เสร็จแล้ว ✅)

### งาน A: รายงานซ้อมตัดสินข้อ "server ยุ่ง" ได้ และไม่แนะนำผิดเรื่อง Wi-Fi
- ไฟล์: `backend_node/app/services/rehearsalStats.js`, `backend_node/scripts/rehearsal_report.js`, `backend_node/scripts/test_rehearsal_stats.js`
- ปัญหา 1: ข้อ "server ตอบยุ่ง ≤ 10%" ขึ้น "ตัดสินไม่ได้" ถ้าไม่ได้เปิดโหมดเก็บทุกภาพ ทั้งที่ตาราง `tb_camera_frames` มีสถานะทุกภาพที่ถึง server อยู่แล้ว (`status` = `accepted` / `busy`) → ให้ใช้ `tb_camera_frames` นับ busy เมื่อไม่มีข้อมูลโหมดเก็บทุกภาพ (`hardware_report.js` / `hardwareStats.js` ทำแบบนี้อยู่แล้ว ดูเป็นตัวอย่าง)
- ปัญหา 2: บรรทัดคำแนะนำ "ภาพหายก่อนถึง server: ตรวจ Wi-Fi..." ขึ้นแม้สาเหตุจริงคือ server ตอบ 502 (29 พ.ย.) → ถ้าใน heartbeat ช่วงนั้นมี `health->>'last_http_code'` เป็น 5xx ให้แนะนำว่า "server ไม่พร้อม (5xx) ตรวจ Render Events" แทน
- เสร็จเมื่อ: เทสต์ใน `test_rehearsal_stats.js` ครอบคลุมทั้ง 2 กรณี และผ่าน · ห้ามต่อฐานข้อมูลจริงในเทสต์

### งาน B: ภาพล่าสุดบนหน้าเว็บอัปเดตตามรอบกล้อง
- ไฟล์: `frontend/app/components/Admin/cctv/CameraLatestView.vue` (ตอนนี้ `setInterval(..., 60000)`)
- ให้รีเฟรชทุก 15 วิ (หรือใช้ `interval_sec` ถ้ามีในข้อมูล ไม่ต่ำกว่า 15 วิ) และหยุดเมื่อแท็บซ่อน (`document.hidden`) แบบที่หน้า farm_detail ทำอยู่
- เสร็จเมื่อ: `npx nuxi generate` ผ่าน · ตรวจบน localhost ด้วย stub ว่าเรียก API ทุก ~15 วิ

### งาน C: เอกสารเตรียมวันฟาร์ม (ไม่แตะโค้ด)
- ไฟล์: `docs/SITE_SURVEY_CHECKLIST.md`, `docs/HARDWARE_TEST.md`
- เพิ่มหัวข้อ:
  1. **ไฟเลี้ยง:** กล้องใช้อะแดปเตอร์ของตัวเอง · กล่องใช้ที่ชาร์จ 5 V ≥ 2 A เข้าช่อง USB-C (หรืออะแดปเตอร์ 12 V ≥ 3 A ถ้าใช้ตัวเดียว) · ห้ามเสียบ USB เข้าโน้ตบุ๊กพร้อมกันตอนทดสอบไฟ
  2. **microSD กล้อง:** กล้องใส่ได้ (ผู้ใช้ยืนยัน) ใช้การ์ด 64–128 GB ตั้ง Storage → Schedule ในหน้าเว็บกล้อง (192.168.1.108) อัดตลอดช่วงเก็บข้อมูลวันที่ 7
  3. **worker บนโน้ตบุ๊ก:** เสียบชาร์จ เปิดฝา ปิด sleep (System Settings → Battery → Options → Prevent automatic sleeping...) แล้วรัน `caffeinate -i node backend_node/scripts/local_vision_worker.js` · เน็ตที่บล็อก Supabase (เช่นบางมหาวิทยาลัย) ให้ใช้ hotspot
  4. **ส่งออกข้อมูลท้ายวัน:** หน้า farm_detail → ใต้กราฟ "% โคนอนพัก" เลือกวัน กด "ส่งออก CSV ทั้งคอกรายภาพ" · การ์ดพฤติกรรมวัวรายตัว → ส่งออก CSV รายภาพ/รายช่วง
- เสร็จเมื่อ: สร้าง .html ใหม่ด้วย `md_to_html.py` (ถ้าไฟล์นั้นมี .html คู่กัน)

### งาน D: ไฟล์ .docx ของเปเปอร์ยังเป็นเซ็นเซอร์ SHT20 รุ่นเก่า
- ไฟล์ต้นฉบับที่ถูกต้อง: `docs/paper/CowCare_AI_scope_and_technology.md` (SHT40, firmware 1.6.x, YOLO บนโน้ตบุ๊ก)
- ไฟล์ที่ล้าสมัย: `docs/paper/CowCare_AI_hardware_and_technology.docx` (ย้ายไป `docs/archive/paper/` แล้ว 4 ธ.ค.)
- สร้าง .docx ใหม่จาก .md ด้วย pandoc (ใส่ `wiring_diagram.svg` ได้ถ้า pandoc รองรับ ไม่ได้ให้แปลงเป็น PNG ก่อน) ตั้งชื่อ `CowCare_AI_scope_and_technology.docx` · **อย่าลบ .docx เดิม** ให้ผู้ใช้ตัดสินใจ
- ป้าย `[ต้องเติม ...]` ใน .md ให้คงไว้ตามเดิม (ห้ามเติมตัวเลขเอง)
- เสร็จเมื่อ: เปิดไฟล์ได้ หัวข้อและตารางครบตาม .md

## 4. วิธีทดสอบหน้าเว็บบนเครื่อง (ไม่แตะ server จริง)

- `.claude/launch.json` มี config `frontend-test` = หน้าเว็บพอร์ต 3002 ชี้ API ที่ `http://localhost:5099/api`
- ให้เขียน API จำลองเอง (express จาก `backend_node/node_modules`) ฟังพอร์ต 5099 ตอบเฉพาะ endpoint ที่หน้าที่ทดสอบเรียก ห้ามรัน `backend_node/server.js` จริง (ต่อฐานข้อมูลจริงผ่าน `.env`)
- ก่อนดูหน้า ตรวจว่า `window.__NUXT__.config.public.nodeApiBase` เป็น `http://localhost:5099/api` (ถ้าเป็น onrender.com ให้หยุด)
- ใส่ token/user จำลองใน localStorage (`token`, `user` ที่ `role: 'admin'`) เสร็จแล้วลบออก

## 5. ส่งงาน

- 1 งาน = 1 commit บน branch เดียว เช่น `chore/agent-tasks-1201`
- ท้ายงาน ให้สรุปให้ผู้ใช้: ทำงานไหนเสร็จ, commit อะไร, คำสั่ง push, และสิ่งที่ยังไม่ได้ทดสอบ
- อัปเดต `docs/HANDOFF.md` (หัวข้อสถานะ) และ `docs/PROJECT_PLAN.md` (ตารางสถานะ) ใน commit เดียวกับงานที่เปลี่ยนสถานะ

## สิ่งที่เจอระหว่างทำ (agent จดต่อท้ายตรงนี้ ไม่ต้องแก้เอง)

- `docs/SITE_SURVEY_CHECKLIST.md` ข้อความเดิมในหัวข้อ A/C ยังระบุ `firmware 1.5.0`, `สาย RS485`, วันที่ `25 พ.ย. 2569` และ `รอบถ่ายภาพ 60 วินาที` (ไม่ได้แก้ส่วนเดิม คงไว้เฉพาะเพิ่มหัวข้อใหม่ตามงาน C)
- `CameraLatestView.vue` พร้อมรับ `interval_sec` จาก response หรือ prop แต่ปัจจุบัน `GET /api/Admin/farms/:farmId/cow-target` ยังไม่ได้คืน `interval_sec` และ `farm_detail-[id].vue` ยังไม่ได้ส่ง prop `:interval-sec` จึงใช้ค่าเริ่มต้น 15 วิ (ถ้าต้องการปรับตามรอบกล้องจากหน้าเว็บจริง ควรคืน `interval_sec` ใน `cowTarget.js` หรือส่งจาก `farm_detail-[id].vue`)
- เครื่องนี้ไม่มี `rsvg-convert` จึงแปลง `wiring_diagram.svg` เป็น PNG ชั่วคราวด้วย `sharp` แล้วฝังลง `CowCare_AI_scope_and_technology.docx` · บล็อก `mermaid` ในหัวข้อ 3 ถูก pandoc แปลงเป็น code block (ถ้าต้องการภาพแผนผังใน Word อาจแปลงเป็น PNG ภายหลัง)
- `docs/COWCARE_PROJECT_MASTER_OVERVIEW.md` บรรทัด 124 ยังเขียนว่าหน้าเว็บดึงผลกล้องทุก ~1 นาที (ตอนนี้ `CameraLatestView` ดึงภาพล่าสุดทุก 15 วิ ส่วน `fetchCameraBehavior()` ยังดึงทุก ~1 นาที)
