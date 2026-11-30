#!/usr/bin/env bash
# ติดตั้ง YOLO worker (local_vision_worker.js) บนเครื่อง cloud Ubuntu 24.04 (ARM หรือ x86)
# ให้ worker ทำงานตลอด 24 ชม. แทนโน้ตบุ๊ก (เปิดเอง/รีสตาร์ตเองเมื่อพังหรือเครื่องรีบูต)
#
# รันบนเครื่อง cloud (ไม่ใช่บน Mac) โดย push_to_server.sh เรียกให้อัตโนมัติ:
#   sudo bash /opt/cowcare/deploy/worker/setup_server.sh
#
# ต้องมีก่อนรัน: โค้ดที่ /opt/cowcare/backend_node (push_to_server.sh คัดลอกให้)
#               ไฟล์ /opt/cowcare/backend_node/.env (DATABASE_URL, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
#               โมเดล /opt/cowcare/backend_node/app/weights/yolo26m_480.onnx (ไม่มีก็ได้: worker ดาวน์โหลดจาก Supabase เอง)
set -euo pipefail

APP=/opt/cowcare/backend_node
SVC_USER=cowcare
NODE_MAJOR=22

echo "== 1/5 แพ็กเกจระบบ"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y ca-certificates curl gnupg

echo "== 2/5 Node.js ${NODE_MAJOR}"
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" != "${NODE_MAJOR}" ]; then
  curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | bash -
  apt-get install -y nodejs
fi
node -v

echo "== 3/5 ผู้ใช้ระบบ ${SVC_USER} (worker ไม่รันด้วย root)"
id -u "${SVC_USER}" >/dev/null 2>&1 || useradd --system --home /opt/cowcare --shell /usr/sbin/nologin "${SVC_USER}"
test -f "${APP}/package.json" || { echo "ไม่พบโค้ดที่ ${APP} (รัน push_to_server.sh จาก Mac ก่อน)"; exit 1; }
test -f "${APP}/.env" || { echo "ไม่พบ ${APP}/.env (push_to_server.sh จะถามก่อนคัดลอก)"; exit 1; }
chown -R "${SVC_USER}:${SVC_USER}" /opt/cowcare
chmod 600 "${APP}/.env"

echo "== 4/5 ติดตั้งแพ็กเกจ Node (onnxruntime-node, sharp สำหรับ $(uname -m))"
sudo -u "${SVC_USER}" bash -c "cd ${APP} && npm ci --omit=dev --no-audit --no-fund"

echo "== 5/5 ตั้ง service cowcare-worker"
THREADS=$(nproc)
cat > /etc/systemd/system/cowcare-worker.service <<EOF
[Unit]
Description=CowCare AI YOLO worker (pulls queued snapshots, writes results)
After=network-online.target
Wants=network-online.target

[Service]
User=${SVC_USER}
WorkingDirectory=${APP}
Environment=NODE_ENV=production
Environment=VISION_THREADS=${THREADS}
ExecStart=/usr/bin/node scripts/local_vision_worker.js
Restart=always
RestartSec=10
# หยุดอย่างนุ่มนวล (worker ทำภาพปัจจุบันให้เสร็จก่อน)
KillSignal=SIGINT
TimeoutStopSec=60

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable --now cowcare-worker
sleep 5
systemctl --no-pager --lines=15 status cowcare-worker || true

echo
echo "เสร็จแล้ว · YOLO ${THREADS} thread"
echo "ดู log สด:   sudo journalctl -u cowcare-worker -f"
echo "รีสตาร์ต:    sudo systemctl restart cowcare-worker"
echo "หยุด:        sudo systemctl stop cowcare-worker   (โน้ตบุ๊กกลับมารัน worker แทนได้)"
