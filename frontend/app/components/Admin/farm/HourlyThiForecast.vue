<template>
  <div class="relative z-10 p-4 sm:p-5 rounded-2xl bg-white/5 border border-white/10 space-y-3">
    <div class="flex flex-wrap items-start justify-between gap-2">
      <div>
        <span class="text-xs font-black uppercase tracking-wider text-amber-400 flex items-center gap-1.5">
          <v-icon icon="mdi-clock-time-four-outline" size="15" />
          <span>THI รายชั่วโมง 24 ชม. ข้างหน้า</span>
        </span>
        <p class="text-[11.5px] text-white/70 mt-1 leading-relaxed">{{ hourly.method_th }}</p>
      </div>
      <span class="px-2.5 py-1 rounded-xl text-[11px] font-bold border" :class="sourceBadge.cls">{{ sourceBadge.label }}</span>
    </div>

    <div class="grid grid-cols-2 gap-2.5">
      <div class="p-3 rounded-xl bg-white/5 border border-white/10">
        <div class="text-[11px] font-bold text-white/60">ร้อนที่สุด</div>
        <div class="text-lg font-black text-white tabular-nums">{{ hourly.peak ? `${thaiHour(hourly.peak.t)} น.` : '—' }}</div>
        <div class="text-[11px] font-bold" :style="{ color: LEVEL_COLOR[hourly.peak?.level] || '#fff' }">
          THI {{ hourly.peak?.predicted_thi ?? '—' }} · {{ levelName(hourly.peak?.level) }}
        </div>
      </div>
      <div class="p-3 rounded-xl bg-white/5 border border-white/10">
        <div class="text-[11px] font-bold text-white/60">ชั่วโมงที่ถึงระดับร้อน (THI ≥ {{ thresholds.moderate }})</div>
        <div class="text-lg font-black text-white tabular-nums">{{ hourly.hot_hours }} ชม.</div>
        <div class="text-[11px] font-bold text-white/60">{{ hotRangeText }}</div>
      </div>
    </div>

    <ApexChart v-if="chartHeight" type="line" :height="chartHeight" :options="options" :series="series" />
    <p class="text-[10.5px] text-white/50 leading-relaxed">
      เส้นทึบ = ค่าที่ปรับตามโรงเรือนแล้ว · เส้นประ = พยากรณ์ข้างนอก (Open-Meteo) · ความแม่นของค่ารายชั่วโมงในโรงเรือนยังไม่ได้วัด
    </p>
  </div>
</template>

<script setup>
import { thiRange, thiBands, baseChart, thaiHour, levelName, LEVEL_COLOR } from '~/utils/farmerCharts'

const props = defineProps({
  hourly: { type: Object, required: true },        // lstm_forecast.hourly_24h จาก forecastService.buildHourlyForecast
  thresholds: { type: Object, required: true }     // { mild, moderate, severe }
})

const SOURCE = {
  hour: { label: 'ปรับตามโรงเรือนรายชั่วโมง', cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' },
  overall: { label: 'ปรับตามโรงเรือน (ค่าเดียวทั้งวัน)', cls: 'bg-sky-500/20 text-sky-300 border-sky-500/40' },
  regional: { label: 'ปรับตามพื้นที่', cls: 'bg-yellow-500/20 text-yellow-300 border-yellow-500/40' },
  none: { label: 'ค่าข้างนอก ยังไม่ปรับ', cls: 'bg-white/10 text-white/70 border-white/20' }
}
const sourceBadge = computed(() => SOURCE[props.hourly.source] || SOURCE.none)

const hours = computed(() => props.hourly.hours || [])
// ช่วงต่อเนื่องแรกที่ถึงระดับร้อน เช่น "12:00–16:00 น."
const hotRangeText = computed(() => {
  const hot = hours.value.map(h => h.predicted_thi >= props.thresholds.moderate)
  const start = hot.indexOf(true)
  if (start < 0) return 'ไม่ถึงระดับร้อน'
  let end = start
  while (end + 1 < hot.length && hot[end + 1]) end++
  return `ช่วงแรก ${thaiHour(hours.value[start].t)}–${thaiHour(hours.value[end].t)} น.`
})

const chartHeight = ref(0)
onMounted(() => { chartHeight.value = window.innerWidth < 640 ? 200 : 240 })

const series = computed(() => [
  { name: 'ปรับตามโรงเรือน', data: hours.value.map(h => h.predicted_thi) },
  { name: 'ข้างนอก', data: hours.value.map(h => h.raw_thi) }
])

const AXIS = { colors: 'rgba(255,255,255,0.7)', fontSize: '11px', fontWeight: 700 }
const options = computed(() => {
  const t = props.thresholds
  const range = thiRange(hours.value.flatMap(h => [h.predicted_thi, h.raw_thi]), t)
  const pts = hours.value
  return {
    chart: { ...baseChart, type: 'line' },
    colors: ['#fbbf24', 'rgba(255,255,255,0.55)'],
    stroke: { width: [3, 2], curve: 'smooth', dashArray: [0, 5] },
    dataLabels: { enabled: false },
    xaxis: {
      categories: pts.map(p => thaiHour(p.t)),
      tickAmount: chartHeight.value && chartHeight.value < 240 ? 4 : 8,
      labels: { rotate: 0, hideOverlappingLabels: true, style: AXIS },
      axisTicks: { show: false },
      axisBorder: { color: 'rgba(255,255,255,0.15)' },
      tooltip: { enabled: false }
    },
    yaxis: { min: range.min, max: range.max, tickAmount: 4, labels: { style: AXIS, formatter: v => String(Math.round(v)) } },
    annotations: { yaxis: thiBands(t, range) },
    grid: { borderColor: 'rgba(255,255,255,0.08)', strokeDashArray: 4, padding: { left: 4, right: 8 } },
    legend: { show: false },
    tooltip: {
      theme: 'dark',
      custom: ({ dataPointIndex }) => {
        const p = pts[dataPointIndex]
        if (!p) return ''
        return `<div style="padding:8px 10px;font-size:12px;line-height:1.5">
          <div style="font-weight:800">${thaiHour(p.t)} น.</div>
          <div>ในโรงเรือน (ปรับแล้ว) <b>${p.predicted_thi}</b> · <span style="color:${LEVEL_COLOR[p.level]};font-weight:800">${levelName(p.level)}</span></div>
          <div style="opacity:.75">ข้างนอก ${p.raw_thi} · ปรับ ${p.bias > 0 ? '−' : '+'}${Math.abs(p.bias)}</div>
        </div>`
      }
    }
  }
})
</script>
