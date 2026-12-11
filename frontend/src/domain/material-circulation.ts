export const formats = ['正文', '强调', '重点', '删除线'] as const
export const scopes = ['对方可阅', '仅供经办'] as const
export const sectionKinds = ['正文', '时段', '地点', '联系'] as const
const storageKey = 'contract-review-desk:circulation:v1'
const maxIntakeSize = 256 * 1024

export type Format = (typeof formats)[number]
export type Scope = (typeof scopes)[number]
export type SectionKind = (typeof sectionKinds)[number]
export type Section = {
  id: string
  text: string
  format: Format
  scope: Scope
  kind: SectionKind
  approved: boolean
  internalNote?: string
}
export type Packet = {
  documentId: string
  revision: string
  counterparty: string
  sections: Section[]
}
export type Review = {
  packet: Packet
  state: '待审阅' | '已签发' | '已退回'
  reason: string
  continuedFrom?: string
  continuedTo?: string[]
}
export type Copy = {
  reference: string
  documentId: string
  revision: string
  counterparty: string
  sections: Section[]
  issuedAt: string
  /** 交接台上只用于预览的件不能用于确认到货。 */
  preview?: boolean
}
export type Receipt = { reference: string; copyDigest: string; acknowledgedAt: string }
export type Delivery = { copy: Copy; acknowledgedAt: string | null; archivedAt: string | null; receipt?: Receipt }
export type ReturnedEdit = { reference: string; copyDigest: string; sectionId: string; replacement: string }
export type ReplyRecord = { edit: ReturnedEdit; nextReference: string | null }
export type Dispatch = {
  id: string
  recipient: string
  references: string[]
  createdAt: string
}
export type EntryCredential = {
  id: string
  appointmentId: string
  reference: string
  location: string
  route: '原预约' | '换点' | '转交'
  issuedBy: string
  issuedAt: string
  usedAt: string | null
}
export type Appointment = {
  id: string
  documentId: string
  day: string
  reference: string
  slot: string
  location: string
  confirmedAt: string
  state: '已确认' | '已换点' | '已转交'
  acceptedBy: string
  pendingLocation: string
  locationCopy: string | null
  credential: EntryCredential | null
  handoverBy: string | null
  handoverAt: string | null
  delayConfirmedAt: string | null
  enteredAt: string | null
  enteredBy: string | null
}
export type Docket = {
  reviews: Review[]
  deliveries: Delivery[]
  replies: ReplyRecord[]
  dispatches: Dispatch[]
  appointments: Appointment[]
}

export const samplePacket: Packet = {
  documentId: 'HT-041', revision: 'R1', counterparty: '北岭设备合作方',
  sections: [
    { id: 'delivery', text: '验收件周五 16 时交接', format: '重点', scope: '对方可阅', kind: '时段', approved: true },
    { id: 'legal-note', text: '经办律师另行确认备用验收人', format: '强调', scope: '仅供经办', kind: '正文', approved: true },
  ],
}

function text(value: unknown, label: string, maximum: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > maximum) {
    throw new Error(`${label}需要填写，且最多 ${maximum} 个字符`)
  }
  return value.trim()
}

function record(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label}无效`)
  return value as Record<string, unknown>
}

function editionId(value: unknown, label: string): string {
  const id = text(value, label, 48)
  if (!/^[A-Za-z0-9]+(?:[._-][A-Za-z0-9]+)*$/.test(id)) throw new Error(`${label}只能使用字母、数字、点、连字符和下划线`)
  return id
}

function parseDocument(input: string, label: string, maxSize = maxIntakeSize): Record<string, unknown> {
  if (new TextEncoder().encode(input).length > maxSize) throw new Error(`${label}超过 ${maxSize / 1024} KiB`)
  let value: unknown
  try {
    value = JSON.parse(input)
  } catch {
    throw new Error(`${label}需要使用 JSON 格式`)
  }
  return record(value, label)
}

export function readPacket(input: string): Packet {
  return parsePacket(parseDocument(input, '收件材料'))
}

function parsePacket(raw: Record<string, unknown>): Packet {
  if (!Array.isArray(raw.sections) || !raw.sections.length || raw.sections.length > 100) {
    throw new Error('材料需要包含 1 至 100 段内容')
  }
  const known = new Set<string>()
  const sections = raw.sections.map((value: unknown, index: number): Section => {
    const item = record(value, `第 ${index + 1} 段`)
    const id = editionId(item.id, '段落编号')
    if (known.has(id)) throw new Error(`段落编号重复：${id}`)
    known.add(id)
    const format = formats.find(candidate => candidate === item.format)
    const scope = scopes.find(candidate => candidate === item.scope)
    const kind = item.kind === undefined ? '正文' : sectionKinds.find(candidate => candidate === item.kind)
    if (!format || !scope || !kind) throw new Error(`段落 ${id} 的格式或阅览范围无效`)
    const approved = item.approved === undefined ? true : item.approved
    if (typeof approved !== 'boolean') throw new Error(`段落 ${id} 的核准标记无效`)
    const internalNote = item.internalNote === undefined || item.internalNote === ''
      ? ''
      : text(item.internalNote, '经办说明', 2000)
    if (kind === '联系' && scope !== '仅供经办') throw new Error(`段落 ${id} 的值班联系资料只能供经办查阅`)
    return { id, format, scope, kind, approved, text: text(item.text, '段落正文', 2000), internalNote }
  })
  return {
    documentId: editionId(raw.documentId, '合同编号'),
    revision: editionId(raw.revision, '材料版本'),
    counterparty: text(raw.counterparty, '交付对象', 120),
    sections,
  }
}

export function packetKey(packet: Packet): string {
  return `${packet.documentId}/${packet.revision}`
}

export function deliverableSections(packet: Packet): Section[] {
  return packet.sections.filter(section =>
    section.scope === '对方可阅' && section.approved && section.kind !== '联系',
  )
}

export function withheldSections(packet: Packet): Section[] {
  return packet.sections.filter(section => !deliverableSections(packet).includes(section))
}

/** 交付件只保留公开正文，经办说明与值班联系资料不随交付件流出。 */
export function publicSection(section: Section): Section {
  const { internalNote: _internalNote, ...rest } = section
  return { ...rest, scope: '对方可阅', approved: true }
}

export function loadDocket(storage: Storage): Docket {
  const saved = storage.getItem(storageKey)
  if (!saved) return { reviews: [], deliveries: [], replies: [], dispatches: [], appointments: [] }
  const docket = JSON.parse(saved) as Docket
  return {
    ...docket,
    reviews: (docket.reviews ?? []).map(review => ({
      ...review,
      packet: { ...review.packet, sections: review.packet.sections.map(normalizeSection) },
    })),
    deliveries: (docket.deliveries ?? []).map(delivery => ({
      ...delivery,
      copy: { ...delivery.copy, sections: delivery.copy.sections.map(normalizeSection) },
    })),
    replies: docket.replies ?? [],
    dispatches: docket.dispatches ?? [],
    appointments: docket.appointments ?? [],
  }
}

/** 兼容旧记录：早期材料没有分段类别和核准标记。 */
function normalizeSection(section: Section): Section {
  const kind = sectionKinds.find(candidate => candidate === section.kind) ?? '正文'
  const scope = scopes.find(candidate => candidate === section.scope) ?? '仅供经办'
  return {
    ...section,
    kind,
    scope: kind === '联系' ? '仅供经办' : scope,
    approved: section.approved !== false,
    internalNote: section.internalNote ?? '',
  }
}

export function updateDocket(storage: Storage, change: (current: Docket) => void): Docket {
  const current = loadDocket(storage)
  change(current)
  storage.setItem(storageKey, JSON.stringify(current))
  return current
}

export function register(docket: Docket, packet: Packet) {
  if (docket.reviews.some(review => packetKey(review.packet) === packetKey(packet))) {
    throw new Error('同一合同和版本已经登记，请打开原审阅记录')
  }
  docket.reviews.push({ packet, state: '待审阅', reason: '' })
}

/**
 * 从原审阅记录办出后续材料。原记录保持不动，随时可回查完整经办说明；
 * 后续材料只带走本次选定的段落，默认沿用原版本号加序，可另行指定。
 */
export function continueReview(
  docket: Docket,
  key: string,
  version: string,
  choices: Array<string | { id: string; scope?: Scope; approved?: boolean; text?: string }>,
): string {
  const source = docket.reviews.find(item => packetKey(item.packet) === key)
  if (!source) throw new Error('请先打开原审阅记录')
  const picked = choices.map(choice => typeof choice === 'string' ? { id: choice } : choice)
  const wanted = new Set(picked.map(choice => choice.id))
  if (!wanted.size) throw new Error('请至少选择一段继续办理的内容')
  const sourceSections = source.packet.sections.filter(section => wanted.has(section.id))
  if (sourceSections.length !== wanted.size) throw new Error('所选段落不在原审阅记录里')
  const sections = sourceSections.map(section => {
    const choice = picked.find(item => item.id === section.id)!
    const scope = choice.scope ?? section.scope
    const approved = choice.approved ?? section.approved
    if (scope === '对方可阅' && !approved) throw new Error(`段落 ${section.id} 尚未核准，不能设为对方可阅`)
    if (section.kind === '联系' && scope !== '仅供经办') throw new Error(`段落 ${section.id} 的值班联系资料只能供经办查阅`)
    return {
      ...section,
      scope,
      approved,
      text: choice.text === undefined ? section.text : text(choice.text, '段落正文', 2000),
    }
  })
  if (!sections.some(section => section.scope === '对方可阅' && section.approved)) {
    throw new Error('所选内容没有已核准且对方可阅的段落，无法形成交付材料')
  }
  const packet: Packet = {
    documentId: source.packet.documentId,
    revision: editionId(version, '后续材料版本'),
    counterparty: source.packet.counterparty,
    sections,
  }
  register(docket, packet)
  const next = packetKey(packet)
  source.continuedTo = [...(source.continuedTo ?? []), next]
  const created = docket.reviews.find(item => packetKey(item.packet) === next)
  if (created) created.continuedFrom = key
  return next
}

function checkDeliverable(packet: Packet, sections: Section[]) {
  if (!sections.length) throw new Error('材料没有可交付正文，无法签发')
  if (sections.some(section => section.scope !== '对方可阅' || !section.approved || section.kind === '联系')) {
    throw new Error('交付件里只能包含已核准且对方可阅的正文')
  }
  if (packet.sections.some(section => section.scope === '对方可阅' && !section.approved)) {
    throw new Error('还有未核准的段落标为对方可阅，请先核准或改为仅供经办')
  }
}

export function issue(docket: Docket, key: string, date: string) {
  const review = pendingReview(docket, key)
  const { documentId, revision, counterparty } = review.packet
  const sections = deliverableSections(review.packet).map(publicSection)
  checkDeliverable(review.packet, sections)
  const copy = { reference: key, documentId, revision, counterparty, sections, issuedAt: date }
  docket.deliveries.push({ copy, acknowledgedAt: null, archivedAt: null })
  review.state = '已签发'
}

export function returnForChange(docket: Docket, key: string, reason: string) {
  const review = pendingReview(docket, key)
  review.reason = text(reason, '退回原因', 1000)
  review.state = '已退回'
}

function pendingReview(docket: Docket, key: string): Review {
  const review = docket.reviews.find(item => packetKey(item.packet) === key)
  if (!review || review.state !== '待审阅') throw new Error('这份材料已办结，请重新打开记录核对')
  return review
}

export function acknowledge(docket: Docket, reference: string, date: string) {
  const delivery = findDelivery(docket, reference)
  if (!delivery.acknowledgedAt) delivery.acknowledgedAt = date
}

export function archiveCopy(docket: Docket, reference: string, date: string) {
  const delivery = findDelivery(docket, reference)
  if (!delivery.acknowledgedAt) throw new Error('请先登记收件回执')
  if (!delivery.archivedAt) delivery.archivedAt = date
}

function findDelivery(docket: Docket, reference: string): Delivery {
  const delivery = docket.deliveries.find(item => item.copy.reference === reference)
  if (!delivery) throw new Error('请先选中要办理的签发件')
  return delivery
}

function timestamp(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) {
    throw new Error('签发或收件时间无效')
  }
  const date = new Date(value)
  if (!Number.isFinite(date.valueOf()) || date.toISOString() !== value) throw new Error('签发或收件时间无效')
  return value
}

export function readCopy(input: string): Copy {
  const raw = parseDocument(input, '交付件')
  const { documentId, revision, counterparty, sections } = parsePacket(raw)
  const reference = `${documentId}/${revision}`
  if (raw.reference !== reference ||
      sections.some(section => section.scope !== '对方可阅' || section.kind === '联系' ||
        !section.approved || section.internalNote)) {
    throw new Error('该文件无法作为交付件查阅')
  }
  return { reference, documentId, revision, counterparty, sections: sections.map(publicSection), issuedAt: timestamp(raw.issuedAt) }
}

export async function makeReceipt(copy: Copy): Promise<Receipt> {
  return { reference: copy.reference, copyDigest: await copyDigest(copy), acknowledgedAt: new Date().toISOString() }
}

export async function verifyReceipt(input: string, copy: Copy): Promise<Receipt> {
  const raw = parseDocument(input, '收件回执')
  const digest = await copyDigest(copy)
  if (raw.reference !== copy.reference || raw.copyDigest !== digest) throw new Error('该回执与选中的签发件不匹配')
  const acknowledgedAt = timestamp(raw.acknowledgedAt)
  if (acknowledgedAt < copy.issuedAt) throw new Error('收件时间早于签发时间')
  return { reference: copy.reference, copyDigest: digest, acknowledgedAt }
}

async function copyDigest(copy: Copy): Promise<string> {
  const stable = readCopy(JSON.stringify(copy))
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(stable)))
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('')
}

export function recordReceipt(docket: Docket, receipt: Receipt) {
  const delivery = findDelivery(docket, receipt.reference)
  if (delivery.archivedAt) throw new Error('该签发件已经归档')
  if (delivery.receipt) {
    if (delivery.receipt.acknowledgedAt !== receipt.acknowledgedAt) throw new Error('该签发件已有收件回执')
    return
  }
  delivery.receipt = receipt
  delivery.acknowledgedAt = receipt.acknowledgedAt
}

function replyFields(copy: Copy, sectionId: unknown, replacement: unknown) {
  const id = editionId(sectionId, '回传段落')
  if (!copy.sections.some(section => section.id === id)) throw new Error('签发件里没有这个段落')
  return { sectionId: id, replacement: text(replacement, '拟改正文', 2000) }
}

export async function makeReturnedEdit(copy: Copy, sectionId: string, replacement: string): Promise<ReturnedEdit> {
  const fields = replyFields(copy, sectionId, replacement)
  return { reference: copy.reference, copyDigest: await copyDigest(copy), ...fields }
}

export async function verifyReturnedEdit(input: string, copy: Copy): Promise<ReturnedEdit> {
  const raw = parseDocument(input, '修订回传')
  const digest = await copyDigest(copy)
  if (raw.reference !== copy.reference || raw.copyDigest !== digest) throw new Error('修订回传与选中的签发件不匹配')
  return { reference: copy.reference, copyDigest: digest, ...replyFields(copy, raw.sectionId, raw.replacement) }
}

export function saveReturnedEdit(docket: Docket, edit: ReturnedEdit) {
  findDelivery(docket, edit.reference)
  const same = docket.replies.some(({ edit: known }) =>
    known.reference === edit.reference && known.sectionId === edit.sectionId && known.replacement === edit.replacement,
  )
  if (!same) docket.replies.push({ edit, nextReference: null })
}

export function createRevisedPacket(docket: Docket, edit: ReturnedEdit, version: string): string {
  const candidate = docket.replies.find(item => item.edit.reference === edit.reference &&
    item.edit.sectionId === edit.sectionId && item.edit.replacement === edit.replacement)
  if (!candidate) throw new Error('请先登记修订回传')
  if (candidate.nextReference) return candidate.nextReference
  const original = docket.reviews.find(item => packetKey(item.packet) === edit.reference)
  if (!original || original.state !== '已签发') throw new Error('签发原件无法找到')
  const packet: Packet = {
    ...original.packet,
    revision: editionId(version, '后续材料版本'),
    sections: original.packet.sections.map(section => section.id === edit.sectionId && section.scope === '对方可阅'
      ? { ...section, text: edit.replacement }
      : section),
  }
  register(docket, packet)
  const key = packetKey(packet)
  candidate.nextReference = key
  return key
}

export function registerDispatch(docket: Docket, id: string, references: string[], date: string) {
  id = editionId(id, '交接批号')
  if (!references.length || references.length > 20) throw new Error('请选择 1 至 20 份签发件')
  if (docket.dispatches.some(item => item.id === id)) throw new Error('交接批号已经存在，请打开原批次')
  const copies = [...new Set(references)].map(reference => findDelivery(docket, reference).copy)
  const recipient = copies[0].counterparty
  if (copies.some(copy => copy.counterparty !== recipient)) throw new Error('请将不同交付对象分开交接')
  const encoded = JSON.stringify({ batch: id, recipient, copies }, null, 2)
  readDispatchFile(encoded)
  docket.dispatches.push({ id, recipient, references: copies.map(copy => copy.reference), createdAt: date })
}

export function downloadDispatch(docket: Docket, id: string) {
  const dispatch = docket.dispatches.find(item => item.id === id)
  if (!dispatch) throw new Error('交接批次不存在')
  const copies = dispatch.references.map(reference => findDelivery(docket, reference).copy)
  downloadJson({ batch: dispatch.id, recipient: dispatch.recipient, copies }, `${dispatch.id}-dispatch.json`)
}

type DispatchFile = { batch: string; recipient: string; copies: Copy[] }

export function readDispatchFile(input: string): DispatchFile {
  const raw = parseDocument(input, '合同交接包', 2 * 1024 * 1024)
  const batch = editionId(raw.batch, '交接批号')
  const recipient = text(raw.recipient, '交付对象', 120)
  if (!Array.isArray(raw.copies) || !raw.copies.length || raw.copies.length > 20) throw new Error('交接包需要包含 1 至 20 份签发件')
  const copies = raw.copies.map(value => readCopy(JSON.stringify(value)))
  if (new Set(copies.map(copy => copy.reference)).size !== copies.length || copies.some(copy => copy.counterparty !== recipient)) {
    throw new Error('交接包内的签发件重复或交付对象不一致')
  }
  return { batch, recipient, copies }
}

export function downloadJson(value: Copy | Receipt | ReturnedEdit | DispatchFile, filename: string) {
  const body = JSON.stringify(value, null, 2)
  const url = URL.createObjectURL(new Blob([body], { type: 'application/json' }))
  const anchor = document.createElement('a')
  anchor.download = filename
  anchor.href = url
  anchor.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function downloadCopy(copy: Copy) {
  downloadJson(copy, `${copy.documentId}-${copy.revision}.json`)
}

// ── 到货预约与进场 ────────────────────────────────────────

function sectionWithKind(copy: Copy, kind: SectionKind): Section | undefined {
  return copy.sections.find(section => section.kind === kind && section.scope === '对方可阅' && section.approved)
}

function requireRealCopy(copy: Copy) {
  if (copy.preview) throw new Error('交接台预览件不能用于确认到货，请使用实际收到的交付件')
}

export function appointmentFor(docket: Docket, documentId: string, day: string): Appointment | undefined {
  return docket.appointments.find(item => item.documentId === documentId && item.day === day)
}

/**
 * 收货人凭实际收到的时段件确认预约。每份合同当天只占一个时段；
 * 首次确认只认已核准的时段正文，不接受仅显示的新地点。
 * copies 可含时段件与地点补件，合发时一次确认两项。
 */
export function confirmAppointment(docket: Docket, copy: Copy | Copy[], day: string, date: string): Appointment {
  const copies = Array.isArray(copy) ? copy : [copy]
  if (!copies.length) throw new Error('请先打开实际收到的交付件')
  copies.forEach(requireRealCopy)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error('请填写到货日期')
  if (copies.some(item => item.documentId !== copies[0].documentId)) throw new Error('合发的交付件不是同一份合同')
  const slotCopy = copies.find(item => sectionWithKind(item, '时段'))
  if (!slotCopy) throw new Error('这份交付件没有已核准的到货时段，不能确认预约')
  const slot = sectionWithKind(slotCopy, '时段')!
  for (const item of copies) {
    const known = docket.deliveries.find(entry => entry.copy.reference === item.reference)
    if (known) {
      const sameBody = JSON.stringify(known.copy.sections.map(publicSection)) ===
        JSON.stringify(item.sections.map(publicSection))
      if (!sameBody) throw new Error('交付件与经办台账不一致，请核对实际收到的正文')
    }
  }
  const existing = appointmentFor(docket, copies[0].documentId, day)
  if (existing) {
    if (existing.slot !== slot.text) throw new Error(`这份合同当天已占用时段「${existing.slot}」，不能改占其他时段`)
    return existing
  }
  // 合发时以最后一份带地点的实际文件为准，后交的核准地点覆盖先前地点。
  const locationCopies = copies.filter(item => sectionWithKind(item, '地点'))
  const locationCopy = locationCopies[locationCopies.length - 1]
  const location = locationCopy ? sectionWithKind(locationCopy, '地点') : undefined
  const appointment: Appointment = {
    id: `${copies[0].documentId}-${day}`,
    documentId: copies[0].documentId,
    day,
    reference: slotCopy.reference,
    slot: slot.text,
    location: location?.text ?? '原卸货点',
    confirmedAt: date,
    state: '已确认',
    acceptedBy: copies[0].counterparty,
    pendingLocation: '',
    locationCopy: null,
    credential: null,
    handoverBy: null,
    handoverAt: null,
    delayConfirmedAt: null,
    enteredAt: null,
    enteredBy: null,
  }
  docket.appointments.push(appointment)
  return appointment
}

/** 交接台确认迟到，司机仍在入口等待。 */
export function confirmDelay(docket: Docket, appointmentId: string, date: string) {
  const appointment = findAppointment(docket, appointmentId)
  if (appointment.enteredAt) throw new Error('该预约已经进场')
  appointment.delayConfirmedAt = date
}

/**
 * 登记获准改用另一卸货点的补件。补件本身只是一份地点材料，
 * 不产生进场凭据，必须再经收货人确认换点或入口值班员转交。
 */
export function registerLocationSupplement(docket: Docket, appointmentId: string, copy: Copy) {
  requireRealCopy(copy)
  const appointment = findAppointment(docket, appointmentId)
  if (appointment.enteredAt) throw new Error('该预约已经进场')
  const location = sectionWithKind(copy, '地点')
  if (!location) throw new Error('补件里没有已核准的地点正文')
  if (copy.documentId !== appointment.documentId) throw new Error('补件与预约不是同一份合同')
  appointment.locationCopy = copy.reference
  appointment.pendingLocation = location.text
}

function findAppointment(docket: Docket, id: string): Appointment {
  const appointment = docket.appointments.find(item => item.id === id)
  if (!appointment) throw new Error('请先选中到货预约')
  return appointment
}

/** 收货人确认换点：新卸货点沿原预约交出新的实际进场凭据。 */
export function confirmRelocation(docket: Docket, appointmentId: string, date: string): EntryCredential {
  const appointment = findAppointment(docket, appointmentId)
  if (appointment.enteredAt) throw new Error('该预约已经进场')
  if (!appointment.locationCopy) throw new Error('请先登记获准改点的实际补件')
  if (!appointment.pendingLocation) throw new Error('补件里没有可用的新地点')
  const credential: EntryCredential = {
    id: `${appointment.id}-换点-${docket.appointments.length + 1}`,
    appointmentId: appointment.id,
    reference: appointment.locationCopy,
    location: appointment.pendingLocation,
    route: '换点',
    issuedBy: `收货人 ${appointment.acceptedBy}`,
    issuedAt: date,
    usedAt: null,
  }
  appointment.location = appointment.pendingLocation
  appointment.state = '已换点'
  appointment.credential = credential
  return credential
}

/** 原入口值班员当班接下这一笔到场，把司机连同原预约转交新卸货点主管。 */
export function handOverAtGate(docket: Docket, appointmentId: string, date: string, dutyOfficer: string) {
  const appointment = findAppointment(docket, appointmentId)
  if (appointment.enteredAt) throw new Error('该预约已经进场')
  if (!appointment.pendingLocation) throw new Error('请先登记获准改点的实际补件')
  if (appointment.handoverBy) throw new Error('这笔预约已经转交')
  appointment.handoverBy = text(dutyOfficer, '值班员', 60)
  appointment.handoverAt = date
  appointment.state = '已转交'
}

/** 新卸货点主管在已实际接手预约后办理进场凭据。 */
export function issueHandoverCredential(
  docket: Docket,
  appointmentId: string,
  date: string,
  supervisor: string,
): EntryCredential {
  const appointment = findAppointment(docket, appointmentId)
  if (!appointment.handoverBy || !appointment.handoverAt) throw new Error('原预约还没有实际转交，不能办理进场')
  if (appointment.credential?.route === '转交') return appointment.credential
  if (!appointment.pendingLocation) throw new Error('补件里没有可用的新地点')
  const credential: EntryCredential = {
    id: `${appointment.id}-转交-${docket.appointments.length + 1}`,
    appointmentId: appointment.id,
    reference: appointment.reference,
    location: appointment.pendingLocation,
    route: '转交',
    issuedBy: text(supervisor, '值班主管', 60),
    issuedAt: date,
    usedAt: null,
  }
  appointment.location = appointment.pendingLocation
  appointment.credential = credential
  return credential
}

/**
 * 司机在关窗前凭实际依据进场。首次预约凭真实时段件确认后的回执；
 * 换点路线验新地点凭据，转交路线验实际已接手的预约。
 * 只有地点文字或另占的时段都不算凭据。
 */
export function recordEntry(
  docket: Docket,
  appointmentId: string,
  credentialId: string,
  date: string,
  driver: string,
) {
  const appointment = findAppointment(docket, appointmentId)
  if (appointment.enteredAt) throw new Error('这笔预约已经进场')
  if (!appointment.credential) {
    if (appointment.locationCopy || appointment.pendingLocation) throw new Error('改点补件还没有办出实际进场凭据')
    const delivery = docket.deliveries.find(item => item.copy.reference === appointment.reference)
    if (!delivery?.receipt) throw new Error('首次预约还需要真实的时段件回执才能进场')
    appointment.enteredAt = date
    appointment.enteredBy = text(driver, '司机', 60)
    return
  }
  const credential = appointment.credential
  if (!credentialId || credential.id !== credentialId) throw new Error('没有可用的实际进场凭据')
  if (credential.usedAt) throw new Error('这份凭据已经用于进场')
  if (credential.route === '换点' && credential.reference !== appointment.locationCopy) {
    throw new Error('凭据对应的补件与实际登记不符，不能进场')
  }
  if (credential.route === '转交' && credential.reference !== appointment.reference) {
    throw new Error('转交凭据没有对上原预约，不能进场')
  }
  if (!appointment.locationCopy) throw new Error('换点缺少实际补件，不能进场')
  if (credential.route === '转交' && (!appointment.handoverBy || !appointment.handoverAt)) {
    throw new Error('原预约没有实际转交，不能凭转交进场')
  }
  if (credential.location !== appointment.location) throw new Error('凭据地点与实际卸货点不一致')
  credential.usedAt = date
  appointment.enteredAt = date
  appointment.enteredBy = text(driver, '司机', 60)
}

export function entryCredentialFor(docket: Docket, appointmentId: string): EntryCredential | null {
  return findAppointment(docket, appointmentId).credential
}

/** 交班后从原确认回查实际进场凭据或谁已接走预约。 */
export function appointmentTrace(docket: Docket, appointmentId: string) {
  const appointment = findAppointment(docket, appointmentId)
  return {
    id: appointment.id,
    reference: appointment.reference,
    slot: appointment.slot,
    location: appointment.location,
    state: appointment.state,
    confirmedAt: appointment.confirmedAt,
    delayConfirmedAt: appointment.delayConfirmedAt,
    handoverBy: appointment.handoverBy,
    handoverAt: appointment.handoverAt,
    credential: appointment.credential,
    enteredAt: appointment.enteredAt,
    enteredBy: appointment.enteredBy,
  }
}

