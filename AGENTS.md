# คำแนะนำสำหรับ AI agent ทุกตัว (Antigravity / Gemini / อื่น ๆ)

ใช้กติกาเดียวกับ Claude: อ่าน [`CLAUDE.md`](CLAUDE.md) และ [`docs/HANDOFF.md`](docs/HANDOFF.md) ก่อนเริ่มงานทุกครั้ง

งานที่มอบหมายตอนนี้อยู่ที่ [`docs/AGENT_TASKS.md`](docs/AGENT_TASKS.md) ทำเฉพาะงานในไฟล์นั้น

สรุปกติกาสำคัญ:
- ฐานข้อมูลจริงอ่านอย่างเดียว · ห้าม push / merge / deploy (ผู้ใช้ทำเอง) · ทำงานบน branch แยกจาก `main` ล่าสุด
- ห้ามแก้หรือแฟลช firmware · ห้ามเปลี่ยนโมเดล/ขนาดภาพ/เกณฑ์ YOLO · ห้ามแตะ `.env` / `secrets.h` / คีย์
- ทดสอบหน้าเว็บด้วย API จำลองบน localhost เท่านั้น · เทสต์ทั้งหมดต้องผ่านก่อน commit
- คุยกับผู้ใช้เป็นภาษาไทย
