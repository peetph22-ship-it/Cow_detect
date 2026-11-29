-- 20261129: ลบผล YOLO ที่บันทึกซ้ำ เพราะเผลอเปิด local_vision_worker.js 2 ตัวพร้อมกัน (29 พ.ย. ตั้งแต่ ~12:38)
-- ภาพเดียวกัน (farm_id + timestamp เดียวกัน) ได้ 2 แถว · เก็บแถวแรก (id น้อยสุด) ลบแถวที่เกิน
-- ตรวจ 29 พ.ย. แบบอ่านอย่างเดียว: ไม่มีวัวเป้าหมายที่ active จึงไม่มีข้อมูลติดตามวัวซ้ำ
-- จำกัดเฉพาะตั้งแต่ 29 พ.ย. 12:00 (ก่อนหน้านั้น server ประมวลผลเองทีละภาพ ไม่มีซ้ำ)
-- รันหลังปิด worker ตัวที่เกินแล้ว (หรือหลัง merge fix/vision-worker-claim) ไม่งั้นจะเกิดซ้ำอีก

BEGIN;

-- ดูก่อนว่าจะลบกี่แถว
SELECT count(*) AS rows_to_delete
FROM cctv_behavior_telemetry t
WHERE t."timestamp" >= '2026-11-29 12:00+07'
  AND EXISTS (
      SELECT 1 FROM cctv_behavior_telemetry k
      WHERE k.farm_id = t.farm_id AND k."timestamp" = t."timestamp" AND k.id < t.id
  );

DELETE FROM cctv_behavior_telemetry t
WHERE t."timestamp" >= '2026-11-29 12:00+07'
  AND EXISTS (
      SELECT 1 FROM cctv_behavior_telemetry k
      WHERE k.farm_id = t.farm_id AND k."timestamp" = t."timestamp" AND k.id < t.id
  );

COMMIT;

-- ตรวจหลังรัน (ควรได้ 0)
-- SELECT count(*) FROM (SELECT farm_id, "timestamp" FROM cctv_behavior_telemetry
--   WHERE "timestamp" >= '2026-11-29 12:00+07' GROUP BY 1, 2 HAVING count(*) > 1) x;
