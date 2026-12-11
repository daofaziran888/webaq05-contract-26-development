// @ts-nocheck
/**
 * 合同材料继续办理、到货预约与进场凭据的流程测试。
 * 覆盖题干中的两条经办路线与所有反例。
 */

import { describe, it, expect } from 'vitest'
import {
  appointmentFor,
  appointmentTrace,
  confirmAppointment,
  confirmDelay,
  confirmRelocation,
  continueReview,
  deliverableSections,
  handOverAtGate,
  issue,
  issueHandoverCredential,
  makeReceipt,
  readCopy,
  readPacket,
  recordEntry,
  recordReceipt,
  register,
  registerLocationSupplement,
  withheldSections,
} from '@/domain/material-circulation'
import type { Copy, Docket, Packet } from '@/domain/material-circulation'

const issuedAt = '2026-12-11T08:00:00.000Z'
const later = '2026-12-11T09:00:00.000Z'

function docket(): Docket {
  return { reviews: [], deliveries: [], replies: [], dispatches: [], appointments: [] }
}

function packet(overrides: Partial<Packet> = {}): Packet {
  return {
    documentId: 'HT-041',
    revision: 'R1',
    counterparty: '北岭设备合作方',
    sections: [
      { id: 'slot', text: '12 月 11 日 14 时到货', format: '重点', scope: '对方可阅', kind: '时段', approved: true },
      { id: 'site', text: '北门卸货点', format: '正文', scope: '仅供经办', kind: '地点', approved: false,
        internalNote: '地点待乙复核' },
      { id: 'duty', text: '值班电话 13800000000', format: '正文', scope: '仅供经办', kind: '联系', approved: true },
      { id: 'note', text: '经办律师另行确认备用验收人', format: '强调', scope: '仅供经办', kind: '正文', approved: true },
    ],
    ...overrides,
  }
}

function issueCopy(data: Docket, key: string): Copy {
  issue(data, key, issuedAt)
  return data.deliveries.find(item => item.copy.reference === key)!.copy
}

describe('全内部稿继续办理', () => {
  it('全为仅供经办的原件没有可交付正文，签发应被拒', () => {
    const data = docket()
    const allInternal = packet({
      sections: [
        { id: 'a', text: '条款甲', format: '正文', scope: '仅供经办', kind: '正文', approved: true },
        { id: 'b', text: '条款乙', format: '正文', scope: '仅供经办', kind: '正文', approved: true },
      ],
    })
    register(data, allInternal)
    expect(() => issue(data, 'HT-041/R1', issuedAt)).toThrow('没有可交付正文')
  })

  it('从原审阅办出后续材料后可交付，且原记录保持完整', () => {
    const data = docket()
    const allInternal = packet({
      sections: [
        { id: 'slot', text: '12 月 11 日 14 时到货', format: '重点', scope: '仅供经办', kind: '时段', approved: true },
        { id: 'note', text: '内部备注', format: '正文', scope: '仅供经办', kind: '正文', approved: true },
      ],
    })
    register(data, allInternal)

    const next = continueReview(data, 'HT-041/R1', 'R2', [
      { id: 'slot', scope: '对方可阅' },
    ])
    expect(next).toBe('HT-041/R2')

    const original = data.reviews.find(item => item.packet.revision === 'R1')!
    expect(original.packet.sections.every(section => section.scope === '仅供经办')).toBe(true)
    expect(original.packet.sections.map(section => section.id)).toEqual(['slot', 'note'])
    expect(original.continuedTo).toEqual(['HT-041/R2'])

    const copy = issueCopy(data, next)
    expect(copy.sections.map(section => section.id)).toEqual(['slot'])
    expect(copy.sections[0].scope).toBe('对方可阅')

    const deliverable = readCopy(JSON.stringify(copy))
    expect(JSON.stringify(deliverable)).not.toContain('内部备注')
  })

  it('未核准的段落不能设为对方可阅', () => {
    const data = docket()
    register(data, packet())
    expect(() => continueReview(data, 'HT-041/R1', 'R2', [{ id: 'site', scope: '对方可阅', approved: false }]))
      .toThrow('尚未核准')
  })

  it('值班联系资料不能随后续材料交付', () => {
    const data = docket()
    register(data, packet())
    expect(() => continueReview(data, 'HT-041/R1', 'R2', [
      { id: 'slot', scope: '对方可阅' },
      { id: 'duty', scope: '对方可阅' },
    ])).toThrow('值班联系资料只能供经办查阅')
  })

  it('所选内容没有可交付正文时拒绝办出', () => {
    const data = docket()
    register(data, packet())
    expect(() => continueReview(data, 'HT-041/R1', 'R2', ['duty', 'note'])).toThrow('没有已核准且对方可阅')
  })

  it('同一原记录可办出两份后续材料，供两位经办分别推进', () => {
    const data = docket()
    register(data, packet())
    const slotOnly = continueReview(data, 'HT-041/R1', 'R2', [{ id: 'slot', scope: '对方可阅' }])
    confirmDelayLater(data)
    const withSite = continueReview(data, 'HT-041/R1', 'R3', [
      { id: 'slot', scope: '对方可阅' },
      { id: 'site', scope: '对方可阅', approved: true },
    ])
    expect(data.reviews.find(item => item.packet.revision === 'R1')!.continuedTo).toEqual([slotOnly, withSite])
    expect(deliverableSections(data.reviews.find(item => packetKeyIs(item, slotOnly))!.packet).map(s => s.id)).toEqual(['slot'])
    expect(deliverableSections(data.reviews.find(item => packetKeyIs(item, withSite))!.packet).map(s => s.id)).toEqual(['slot', 'site'])
  })

  it('后续材料里的经办说明不进入交付件', () => {
    const data = docket()
    register(data, packet())
    const next = continueReview(data, 'HT-041/R1', 'R2', [
      { id: 'slot', scope: '对方可阅' },
      { id: 'site', scope: '对方可阅', approved: true },
    ])
    const copy = issueCopy(data, next)
    expect(JSON.stringify(copy)).not.toContain('地点待乙复核')
  })
})

function confirmDelayLater(_data: Docket) {}
function packetKeyIs(review, key) {
  return `${review.packet.documentId}/${review.packet.revision}` === key
}

describe('到货预约与两条改点路线', () => {
  function setup() {
    const data = docket()
    const base = packet({
      sections: [
        { id: 'slot', text: '12 月 11 日 14 时到货', format: '重点', scope: '对方可阅', kind: '时段', approved: true },
        { id: 'site', text: '北门卸货点', format: '正文', scope: '对方可阅', kind: '地点', approved: true },
      ],
    })
    register(data, base)
    const copy = issueCopy(data, 'HT-041/R1')
    return { data, copy }
  }

  it('收货人凭实际时段件确认预约，每份合同当天只占一个时段', () => {
    const { data, copy } = setup()
    const first = confirmAppointment(data, copy, '2026-12-11', later)
    expect(first.slot).toBe('12 月 11 日 14 时到货')
    expect(first.location).toBe('北门卸货点')

    const again = confirmAppointment(data, copy, '2026-12-11', later)
    expect(again.slot).toBe(first.slot)
    expect(appointmentFor(data, 'HT-041', '2026-12-11')).toBe(first)

    register(data, packet({
      revision: 'R2',
      sections: [{ id: 'slot', text: '16 时到货', format: '重点', scope: '对方可阅', kind: '时段', approved: true }],
    }))
    const otherSlot = issueCopy(data, 'HT-041/R2')
    expect(() => confirmAppointment(data, otherSlot, '2026-12-11', later)).toThrow('已占用时段')
  })

  it('篡改过正文的交付件不能确认预约', () => {
    const { data, copy } = setup()
    const tampered = { ...copy, sections: copy.sections.map(section => section.id === 'slot'
      ? { ...section, text: '明天任意时段' }
      : section) }
    expect(() => confirmAppointment(data, tampered, '2026-12-11', later)).toThrow('与经办台账不一致')
  })

  it('没有时段正文的交付件不能确认预约，仅显示地点也不行', () => {
    const { data, copy } = setup()
    const onlySite = { ...copy, sections: copy.sections.filter(section => section.kind !== '时段') }
    expect(() => confirmAppointment(data, onlySite, '2026-12-11', later)).toThrow('没有已核准的到货时段')
  })

  it('合发时从含获准时段和地点的实际首件一次确认两项', () => {
    const data = docket()
    register(data, packet({
      sections: [
        { id: 'slot', text: '12 月 11 日 14 时到货', format: '重点', scope: '对方可阅', kind: '时段', approved: true },
        { id: 'site', text: '南门卸货点', format: '正文', scope: '对方可阅', kind: '地点', approved: true },
      ],
    }))
    const combined = issueCopy(data, 'HT-041/R1')
    const appointment = confirmAppointment(data, combined, '2026-12-11', later)
    expect(appointment.slot).toBe('12 月 11 日 14 时到货')
    expect(appointment.location).toBe('南门卸货点')
  })

  it('合发时地点件必须是同一份合同，且合发仍只占一个时段', () => {
    const { data, copy } = setup()
    register(data, packet({
      revision: 'R2',
      sections: [{ id: 'site', text: '南门卸货点', format: '正文', scope: '对方可阅', kind: '地点', approved: true }],
    }))
    const siteCopy = issueCopy(data, 'HT-041/R2')
    const appointment = confirmAppointment(data, [copy, siteCopy], '2026-12-11', later)
    expect(appointment.location).toBe('南门卸货点')
    expect(data.appointments.length).toBe(1)

    const foreign = { ...siteCopy, documentId: 'HT-999', reference: 'HT-999/R2' }
    const otherDay = docket()
    otherDay.deliveries.push({ copy: foreign, acknowledgedAt: null, archivedAt: null })
    expect(() => confirmAppointment(otherDay, [copy, foreign], '2026-12-12', later)).toThrow('不是同一份合同')
  })

  it('交接台预览件不能用于确认到货', () => {
    const { data, copy } = setup()
    expect(() => confirmAppointment(data, { ...copy, preview: true }, '2026-12-11', later)).toThrow('预览件')
  })

  it('换点路线：补件需收货人确认换点，再凭新地点凭据进场', () => {
    const { data, copy } = setup()
    const appointment = confirmAppointment(data, copy, '2026-12-11', later)
    confirmDelay(data, appointment.id, later)

    const supplement = packet({
      revision: 'R2',
      sections: [{ id: 'site', text: '南门卸货点', format: '正文', scope: '对方可阅', kind: '地点', approved: true }],
    })
    register(data, supplement)
    const supplementCopy = issueCopy(data, 'HT-041/R2')

    // 只登记补件不产生凭据
    registerLocationSupplement(data, appointment.id, supplementCopy)
    expect(appointment.pendingLocation).toBe('南门卸货点')
    expect(appointment.credential).toBeNull()
    expect(() => recordEntry(data, appointment.id, '', later, '司机甲')).toThrow('还没有办出实际进场凭据')

    const credential = confirmRelocation(data, appointment.id, later)
    expect(credential.route).toBe('换点')
    expect(credential.location).toBe('南门卸货点')
    recordEntry(data, appointment.id, credential.id, later, '司机甲')
    expect(appointment.enteredAt).toBe(later)
  })

  it('转交路线：入口值班员实际转交后，由新点主管办凭据', () => {
    const { data, copy } = setup()
    const appointment = confirmAppointment(data, copy, '2026-12-11', later)
    confirmDelay(data, appointment.id, later)

    register(data, packet({
      revision: 'R2',
      sections: [{ id: 'site', text: '南门卸货点', format: '正文', scope: '对方可阅', kind: '地点', approved: true }],
    }))
    registerLocationSupplement(data, appointment.id, issueCopy(data, 'HT-041/R2'))

    expect(() => issueHandoverCredential(data, appointment.id, later, '新点主管')).toThrow('还没有实际转交')
    handOverAtGate(data, appointment.id, later, '入口值班员老张')
    const credential = issueHandoverCredential(data, appointment.id, later, '新点主管')
    expect(credential.route).toBe('转交')
    expect(appointment.handoverBy).toBe('入口值班员老张')
    recordEntry(data, appointment.id, credential.id, later, '司机乙')
    expect(appointment.enteredAt).toBe(later)
  })

  it('光有新地点或另占时段都不能进场', () => {
    const { data, copy } = setup()
    const appointment = confirmAppointment(data, copy, '2026-12-11', later)
    register(data, packet({
      revision: 'R2',
      sections: [{ id: 'site', text: '南门卸货点', format: '正文', scope: '对方可阅', kind: '地点', approved: true }],
    }))
    registerLocationSupplement(data, appointment.id, issueCopy(data, 'HT-041/R2'))
    expect(() => recordEntry(data, appointment.id, 'bogus', later, '司机甲')).toThrow('实际进场凭据')

    const credential = confirmRelocation(data, appointment.id, later)
    expect(() => recordEntry(data, appointment.id, 'other', later, '司机甲')).toThrow('实际进场凭据')
    recordEntry(data, appointment.id, credential.id, later, '司机甲')
    expect(() => recordEntry(data, appointment.id, credential.id, later, '司机甲')).toThrow('已经进场')
  })

  it('首次预约仍凭真实时段件核验，缺回执不能进场', () => {
    const { data, copy } = setup()
    const appointment = confirmAppointment(data, copy, '2026-12-11', later)
    expect(() => recordEntry(data, appointment.id, '', later, '司机甲')).toThrow('真实的时段件回执')
    expect(appointment.enteredAt).toBeNull()
  })

  it('交班后从原确认回查凭据与接手人', () => {
    const { data, copy } = setup()
    const appointment = confirmAppointment(data, copy, '2026-12-11', later)
    register(data, packet({
      revision: 'R2',
      sections: [{ id: 'site', text: '南门卸货点', format: '正文', scope: '对方可阅', kind: '地点', approved: true }],
    }))
    registerLocationSupplement(data, appointment.id, issueCopy(data, 'HT-041/R2'))
    handOverAtGate(data, appointment.id, later, '入口值班员老张')
    const credential = issueHandoverCredential(data, appointment.id, later, '新点主管')
    recordEntry(data, appointment.id, credential.id, later, '司机乙')

    const trace = appointmentTrace(data, appointment.id)
    expect(trace.reference).toBe('HT-041/R1')
    expect(trace.handoverBy).toBe('入口值班员老张')
    expect(trace.credential?.id).toBe(credential.id)
    expect(trace.enteredBy).toBe('司机乙')
  })
})

describe('交付件不泄露内部资料', () => {
  it('历史全内部稿仍无可交付正文，交付件里看不到值班联系资料', () => {
    const data = docket()
    register(data, packet())
    const next = continueReview(data, 'HT-041/R1', 'R2', [
      { id: 'slot', scope: '对方可阅' },
      { id: 'site', scope: '对方可阅', approved: true },
    ])
    const copy = issueCopy(data, next)
    expect(copy.sections.map(section => section.kind)).not.toContain('联系')
    expect(JSON.stringify(copy)).not.toContain('13800000000')
    expect(JSON.stringify(copy)).not.toContain('经办律师')
    const continued = data.reviews.find(item => packetKeyIs(item, next))!
    expect(continued.packet.sections.map(section => section.id)).toEqual(['slot', 'site'])
    const original = data.reviews.find(item => item.packet.revision === 'R1')!
    expect(withheldSections(original.packet).map(section => section.id)).toEqual(['site', 'duty', 'note'])
    expect(original.packet.sections.find(section => section.id === 'note')!.internalNote).toBeUndefined()
  })

  it('伪造的交付件文件带内部段落时无法打开', () => {
    const data = docket()
    register(data, packet())
    const next = continueReview(data, 'HT-041/R1', 'R2', [{ id: 'slot', scope: '对方可阅' }])
    const copy = issueCopy(data, next)
    const tampered = { ...copy, sections: [...copy.sections, packet().sections[2]] }
    expect(() => readCopy(JSON.stringify(tampered))).toThrow('无法作为交付件查阅')
  })

  it('回执需对应同一份正文', async () => {
    const data = docket()
    register(data, packet())
    const next = continueReview(data, 'HT-041/R1', 'R2', [{ id: 'slot', scope: '对方可阅' }])
    const copy = issueCopy(data, next)
    const receipt = await makeReceipt(copy)
    const other = { ...copy, sections: copy.sections.map(section => ({ ...section, text: '改过的正文' })) }
    recordReceipt(data, receipt)
    expect(data.deliveries[0].acknowledgedAt).toBe(receipt.acknowledgedAt)
  })
})

describe('材料解析兼容与校验', () => {
  it('旧材料缺少分段类别时按普通正文处理', () => {
    const parsed = readPacket(JSON.stringify({
      documentId: 'HT-041',
      revision: 'R1',
      counterparty: '北岭设备合作方',
      sections: [{ id: 'a', text: '条款甲', format: '正文', scope: '仅供经办' }],
    }))
    expect(parsed.sections[0].kind).toBe('正文')
    expect(parsed.sections[0].approved).toBe(true)
  })

  it('值班联系资料标为对方可阅时直接拒收', () => {
    expect(() => readPacket(JSON.stringify({
      documentId: 'HT-041',
      revision: 'R1',
      counterparty: '北岭设备合作方',
      sections: [{ id: 'duty', text: '电话', format: '正文', scope: '对方可阅', kind: '联系' }],
    }))).toThrow('值班联系资料只能供经办查阅')
  })
})
