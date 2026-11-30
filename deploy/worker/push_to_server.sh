#!/usr/bin/env bash
# คัดลอกโค้ด worker + โมเดลจาก Mac ขึ้นเครื่อง cloud แล้วติดตั้ง/อัปเดต service (รันซ้ำได้ ใช้ตอนอัปเดตโค้ดด้วย)
#
#   bash deploy/worker/push_to_server.sh <PUBLIC_IP> [ผู้ใช้ SSH=ubuntu]
#
# - SSH key: ~/.ssh/cowcare_oracle (สร้างไว้ 30 พ.ย. กุญแจสาธารณะใส่ตอนสร้างเครื่องแล้ว)
# - ไม่คัดลอก node_modules (ติดตั้งใหม่บนเครื่องปลายทางให้ตรงสถาปัตยกรรม ARM/x86)
# - .env มีคีย์ฐานข้อมูลและ Supabase: ถามยืนยันก่อนคัดลอกทุกครั้ง ไม่พิมพ์ค่าออกมา
#   บนเครื่องปลายทาง .env เป็นของผู้ใช้ cowcare อ่านได้คนเดียว (chmod 600)
set -euo pipefail

HOST="${1:?ใส่ Public IP ของเครื่อง เช่น bash deploy/worker/push_to_server.sh 1.2.3.4}"
USER_SSH="${2:-ubuntu}"
KEY="${HOME}/.ssh/cowcare_oracle"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SSH=(ssh -i "${KEY}" -o StrictHostKeyChecking=accept-new "${USER_SSH}@${HOST}")

test -f "${KEY}" || { echo "ไม่พบกุญแจ ${KEY}"; exit 1; }
echo "== ทดสอบเชื่อมต่อ ${USER_SSH}@${HOST}"
"${SSH[@]}" "uname -m && sudo mkdir -p /opt/cowcare && sudo chown ${USER_SSH} /opt/cowcare"

echo "== คัดลอกโค้ด backend_node + สคริปต์ติดตั้ง (ไม่รวม node_modules, .env)"
rsync -az --delete -e "ssh -i ${KEY}" \
  --exclude node_modules --exclude .env --exclude '*.onnx.part*' --exclude 'app/weights/*.pt' \
  "${ROOT}/backend_node" "${ROOT}/deploy" "${USER_SSH}@${HOST}:/opt/cowcare/"

if [ -f "${ROOT}/backend_node/.env" ]; then
  read -r -p "คัดลอก backend_node/.env (มีคีย์ฐานข้อมูลและ Supabase) ขึ้นเครื่อง ${HOST}? พิมพ์ yes เพื่อยืนยัน: " ok
  if [ "${ok}" = "yes" ]; then
    scp -q -i "${KEY}" "${ROOT}/backend_node/.env" "${USER_SSH}@${HOST}:/opt/cowcare/backend_node/.env"
    echo "   คัดลอก .env แล้ว"
  else
    echo "   ไม่คัดลอก .env (ถ้าบนเครื่องยังไม่มี การติดตั้งจะหยุดและบอกให้ใส่)"
  fi
fi

echo "== ติดตั้ง/อัปเดต service บนเครื่อง"
"${SSH[@]}" "sudo bash /opt/cowcare/deploy/worker/setup_server.sh"

echo
echo "ดู log จาก Mac:  ssh -i ${KEY} ${USER_SSH}@${HOST} 'sudo journalctl -u cowcare-worker -f'"
echo "ถ้า worker บน cloud ทำงานแล้ว หยุด worker บนโน้ตบุ๊ก (Ctrl+C) ได้ · เปิดพร้อมกันก็ไม่ประมวลผลซ้ำ (จองภาพก่อนทำ)"
