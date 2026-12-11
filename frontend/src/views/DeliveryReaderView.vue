<template>
  <section class="page">
    <div class="page-head"><h2>交付件查验</h2></div>
    <p class="page-desc">凭实际收到的交付件确认到货预约；交接台上只预览过的件不能用于确认。</p>
    <label>选择合同交付件 <input type="file" accept="application/json,.json" @change="openCopy" /></label>
    <label class="reader-field">选择合同交接包 <input type="file" accept="application/json,.json" @change="openDispatch" /></label>
    <label v-if="bundle.length" class="reader-field">交接包内的签发件
      <select v-model="reference" @change="selectDispatchCopy">
        <option value="">请选择签发件</option>
        <option v-for="item in bundle" :key="item.reference" :value="item.reference">{{ item.reference }}</option>
      </select>
    </label>
    <label v-if="bundle.length" class="reader-field">
      <input v-model="bundleReceived" type="checkbox" />
      我已在收货点实际收到这份交接包（未勾选时仅作预览，不能确认到货）
    </label>
    <p v-if="message" role="status">{{ message }}</p>
    <article v-if="copy" aria-label="收到的交付件">
      <h3>{{ copy.reference }}</h3>
      <p>交付对象 {{ copy.counterparty }}</p>
      <ContractSections :sections="copy.sections" />
      <button class="btn primary" type="button" :disabled="busy" @click="confirm">下载收件回执</button>
      <form class="reply-form" @submit.prevent="returnEdit">
        <h4>回传修订</h4>
        <label>拟修改段落
          <select v-model="sectionId" required>
            <option value="">请选择段落</option>
            <option v-for="section in copy.sections" :key="section.id" :value="section.id">{{ section.id }}</option>
          </select>
        </label>
        <label>拟改正文 <textarea v-model="replacement" rows="3" required maxlength="2000" /></label>
        <button class="btn" type="submit" :disabled="busy">下载修订回传</button>
      </form>
    </article>

    <section class="reader-panel" aria-labelledby="appointment-title">
      <h3 id="appointment-title">到货预约</h3>
      <p class="page-desc">用实际收到的时段件在本机确认预约；每份合同当天只占一个时段。</p>
      <form class="appointment-form" @submit.prevent="confirmSlot">
        <label>到货日期 <input v-model="day" type="date" required /></label>
        <label v-if="bundle.length"><input v-model="combineLocation" type="checkbox" /> 同时带上地点件</label>
        <button class="btn primary" type="submit" :disabled="!copy">用当前交付件确认预约</button>
      </form>
      <label class="reader-field">回查已确认的预约
        <select v-model="appointmentId" @change="refreshAppointment()">
          <option value="">请选择到货预约</option>
          <option v-for="item in appointments" :key="item.id" :value="item.id">
            {{ item.id }} · 时段 {{ item.slot }} · {{ item.state }}
          </option>
        </select>
      </label>
      <p v-if="appointment">已确认 {{ appointment.id }} · 时段 {{ appointment.slot }} · 卸货点 {{ appointment.location }}<span v-if="appointment.day"> · {{ appointment.day }}</span></p>
    </section>

    <section v-if="appointment" class="reader-panel" aria-labelledby="checkpoint-title">
      <h3 id="checkpoint-title">查验与换点</h3>
      <p>
        状态 {{ appointment.state }}
        <span v-if="appointment.delayConfirmedAt"> · 交接台确认迟到</span>
        <span v-if="appointment.handoverBy"> · 已由 {{ appointment.handoverBy }} 转交</span>
      </p>
      <p v-if="appointment.pendingLocation">待办新地点 {{ appointment.pendingLocation }}</p>
      <p v-if="appointment.credential">
        实际进场凭据 {{ appointment.credential.id }} · {{ appointment.credential.route }}
        · {{ appointment.credential.location }} · 开具 {{ appointment.credential.issuedBy }}
        <span v-if="appointment.credential.usedAt"> · 已用于进场</span>
      </p>
      <p v-if="appointment.enteredAt">{{ appointment.enteredBy }} 已于 {{ appointment.enteredAt }} 进场。</p>
      <div class="desk-actions">
        <button class="btn" type="button" :disabled="!appointment.locationCopy || !!appointment.enteredAt" @click="confirmRelocate">
          确认换到新卸货点
        </button>
      </div>
      <p class="page-desc">交班后重新打开查验页，这里仍能从原确认查到实际进场凭据或谁已接走预约。</p>
    </section>
  </section>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import ContractSections from '@/components/ContractSections.vue'
import {
  confirmAppointment, confirmRelocation, downloadJson, loadDocket, makeReceipt, makeReturnedEdit, readCopy,
  readDispatchFile, updateDocket,
} from '@/domain/material-circulation'
import type { Appointment, Copy } from '@/domain/material-circulation'

const copy = ref<Copy | null>(null)
const message = ref('')
const bundle = ref<Copy[]>([])
const reference = ref('')
const busy = ref(false)
const sectionId = ref('')
const replacement = ref('')
const day = ref('')
const appointmentId = ref('')
const appointment = ref<Appointment | null>(null)
const appointments = ref<Appointment[]>([])
const bundleReceived = ref(false)
const combineLocation = ref(false)
let selection = 0

function refreshAppointment() {
  const docket = loadDocket(localStorage)
  appointments.value = docket.appointments
  appointment.value = appointmentId.value
    ? docket.appointments.find(item => item.id === appointmentId.value) ?? null
    : null
}

onMounted(refreshAppointment)

function change(action: (docket: ReturnType<typeof loadDocket>) => void, feedback: string): boolean {
  try {
    updateDocket(localStorage, action)
    refreshAppointment()
    // 新确认的预约要出现在回查下拉里。
    if (!appointments.value.some(item => item.id === appointmentId.value)) appointmentId.value = ''
    message.value = feedback
    return true
  } catch (error) {
    message.value = error instanceof Error ? error.message : '预约无法办理'
    return false
  }
}

function resetCopy() {
  copy.value = null
  sectionId.value = ''
  replacement.value = ''
  message.value = ''
}

function selectDispatchCopy() {
  selection++
  resetCopy()
  copy.value = bundle.value.find(item => item.reference === reference.value) ?? null
}
async function openDispatch(event: Event) {
  const target = event.target as HTMLInputElement
  const file = target.files?.[0]
  if (!file) return
  const request = ++selection
  resetCopy()
  bundle.value = []
  reference.value = ''
  target.value = ''
  try {
    if (file.size > 2 * 1024 * 1024) throw new Error('交接包超过 2 MiB')
    const received = readDispatchFile(await file.text())
    if (request === selection) {
      // 交接包里取出的件默认只作预览，勾选“已实际收到”后才转成可确认的实发件。
      bundle.value = received.copies.map(item => ({ ...item, preview: true }))
      message.value = `交接批次 ${received.batch}：${received.copies.length} 份签发件。`
    }
  } catch (error) {
    if (request === selection) message.value = error instanceof Error ? error.message : '交接包无法打开'
  }
}

async function openCopy(event: Event) {
  const target = event.target as HTMLInputElement
  const file = target.files?.[0]
  if (!file) return
  const request = ++selection
  resetCopy()
  bundle.value = []
  reference.value = ''
  target.value = ''
  try {
    if (file.size > 256 * 1024) throw new Error('交付件文件超过 256 KiB')
    const received = readCopy(await file.text())
    if (request === selection) copy.value = received
  } catch (error) {
    if (request === selection) message.value = error instanceof Error ? error.message : '交付件无法读取'
  }
}

function confirmSlot() {
  const selected = copy.value
  if (!selected) {
    message.value = '请先打开实际收到的交付件。'
    return
  }
  if (bundle.value.length && !bundleReceived.value) {
    message.value = '交接台预览件不能用于确认到货，请实际收到交接包后勾选确认。'
    return
  }
  change(data => {
    const extras = combineLocation.value
      ? bundle.value.filter(item => item.reference !== selected.reference)
      : []
    const received = [selected, ...extras].map(item => ({ ...item, preview: false }))
    const created = confirmAppointment(data, received, day.value, new Date().toISOString())
    appointmentId.value = created.id
    appointment.value = created
  }, '到货预约已确认，可下载收件回执。')
}

function confirmRelocate() {
  if (!appointment.value) return
  change(data => { confirmRelocation(data, appointment.value!.id, new Date().toISOString()) }, '已确认换到新卸货点。')
}

async function confirm() {
  const selected = copy.value
  if (!selected || busy.value) return
  const request = selection
  busy.value = true
  try {
    const receipt = await makeReceipt(selected)
    if (request === selection) {
      downloadJson(receipt, `${selected.documentId}-${selected.revision}-receipt.json`)
      message.value = '收件回执已生成。'
    }
  } catch (error) {
    if (request === selection) message.value = error instanceof Error ? error.message : '收件回执无法生成'
  } finally {
    busy.value = false
  }
}

async function returnEdit() {
  const selected = copy.value
  if (!selected || busy.value) return
  const request = selection
  busy.value = true
  try {
    const edit = await makeReturnedEdit(selected, sectionId.value, replacement.value)
    if (request === selection) {
      downloadJson(edit, `${selected.documentId}-${selected.revision}-edit.json`)
      message.value = '修订回传已生成。'
    }
  } catch (error) {
    if (request === selection) message.value = error instanceof Error ? error.message : '修订回传无法生成'
  } finally {
    busy.value = false
  }
}
</script>

<style scoped>
.reader-field { display: block; margin-block: .65rem; }
.reader-panel { margin-block: 1rem; padding: 1rem; border: 1px solid #d7dee8; border-radius: .5rem; background: white; }
.reader-panel h3 { margin: 0 0 .6rem; }
.reply-form { margin-block: 1rem; }
.reply-form label { display: grid; gap: .35rem; max-width: 40rem; margin-block: .65rem; }
.reply-form textarea, .reply-form select { font: inherit; padding: .4rem; }
.appointment-form { display: flex; align-items: flex-end; gap: .8rem; flex-wrap: wrap; }
.appointment-form label { display: grid; gap: .35rem; }
.desk-actions { display: flex; align-items: center; flex-wrap: wrap; gap: .6rem; }
</style>
