// @ts-nocheck
/**
 * 审阅页与查验页的界面流程测试：只有经办段落的材料从原记录继续办理，
 * 直到能交付并确认到货。
 */

import { describe, it, expect, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createRouter, createMemoryHistory } from 'vue-router'
import CirculationView from '@/views/CirculationView.vue'
import DeliveryReaderView from '@/views/DeliveryReaderView.vue'

const PACKET = {
  documentId: 'HT-041',
  revision: 'R1',
  counterparty: '北岭设备合作方',
  sections: [
    { id: 'slot', text: '12 月 11 日 14 时到货', format: '重点', scope: '仅供经办', kind: '时段', approved: true },
    { id: 'site', text: '北门卸货点', format: '正文', scope: '仅供经办', kind: '地点', approved: false, internalNote: '地点由乙复核' },
    { id: 'duty', text: '值班电话 13800000000', format: '正文', scope: '仅供经办', kind: '联系', approved: true },
  ],
}

function makeRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/circulation', component: CirculationView },
      { path: '/delivery-reader', component: DeliveryReaderView },
    ],
  })
}

async function mountCirculation() {
  const router = makeRouter()
  router.push('/circulation')
  await router.isReady()
  const wrapper = mount(CirculationView, { global: { plugins: [router] } })
  await wrapper.vm.$nextTick()
  return wrapper
}

beforeEach(() => localStorage.clear())

describe('审阅记录继续办理', () => {
  it('只有经办段落时显示无可交付正文，签发不可用', async () => {
    const wrapper = await mountCirculation()
    await wrapper.find('textarea').setValue(JSON.stringify(PACKET))
    await wrapper.findAll('button').find(button => button.text() === '登记材料').trigger('click')
    expect(wrapper.text()).toContain('没有可交付正文')
    const issueButton = wrapper.findAll('button').find(button => button.text().includes('签发给交付对象'))
    expect(issueButton.attributes('disabled')).toBeDefined()
    expect(wrapper.text()).toContain('继续办理')
  })

  it('从原记录办出后续材料后可以签发，原件仍显示完整经办段落', async () => {
    const wrapper = await mountCirculation()
    await wrapper.find('textarea').setValue(JSON.stringify(PACKET))
    await wrapper.findAll('button').find(button => button.text() === '登记材料').trigger('click')

    await wrapper.find('input[aria-label="带入 slot"]').setValue(true)
    await wrapper.find('select[aria-label="slot 阅览范围"]').setValue('对方可阅')
    await wrapper.find('label.desk-field input[maxlength="48"]').setValue('R2')
    await wrapper.findAll('button').find(button => button.text() === '办出后续材料').trigger('click')

    expect(wrapper.text()).toContain('HT-041/R2')
    expect(wrapper.text()).toContain('本材料续自')
    expect(wrapper.text()).not.toContain('没有可交付正文')
    expect(wrapper.text()).not.toContain('13800000000')

    const issueButton = wrapper.findAll('button').find(button => button.text().includes('签发给交付对象'))
    expect(issueButton.attributes('disabled')).toBeUndefined()
    await issueButton.trigger('click')
    expect(wrapper.text()).toContain('交付件已签发')

    // 回到原记录，完整经办说明仍在。
    await wrapper.findAll('button').find(button => button.text().includes('HT-041/R1')).trigger('click')
    expect(wrapper.text()).toContain('13800000000')
    expect(wrapper.text()).toContain('地点由乙复核')
  })

  it('未核准的地点点为对方可阅会被拒绝', async () => {
    const wrapper = await mountCirculation()
    await wrapper.find('textarea').setValue(JSON.stringify(PACKET))
    await wrapper.findAll('button').find(button => button.text() === '登记材料').trigger('click')
    await wrapper.find('input[aria-label="带入 site"]').setValue(true)
    await wrapper.find('select[aria-label="site 阅览范围"]').setValue('对方可阅')
    await wrapper.findAll('button').find(button => button.text() === '办出后续材料').trigger('click')
    expect(wrapper.text()).toContain('尚未核准')
  })

  it('已签发的原记录仍可继续办出另一份后续材料', async () => {
    const wrapper = await mountCirculation()
    await wrapper.find('textarea').setValue(JSON.stringify(PACKET))
    await wrapper.findAll('button').find(button => button.text() === '登记材料').trigger('click')
    await wrapper.find('input[aria-label="带入 slot"]').setValue(true)
    await wrapper.find('select[aria-label="slot 阅览范围"]').setValue('对方可阅')
    await wrapper.findAll('button').find(button => button.text() === '办出后续材料').trigger('click')
    await wrapper.findAll('button').find(button => button.text().includes('签发给交付对象')).trigger('click')

    // 回到已签发的原记录继续办理地点。
    await wrapper.findAll('button').find(button => button.text().includes('HT-041/R1')).trigger('click')
    expect(wrapper.text()).toContain('已办出')
    const version = wrapper.find('label.desk-field input[maxlength="48"]')
    await version.setValue('R3')
    await wrapper.find('input[aria-label="带入 slot"]').setValue(true)
    await wrapper.find('select[aria-label="slot 阅览范围"]').setValue('对方可阅')
    await wrapper.find('input[aria-label="带入 site"]').setValue(true)
    await wrapper.find('input[aria-label="site 已核准"]').setValue(true)
    await wrapper.find('select[aria-label="site 阅览范围"]').setValue('对方可阅')
    await wrapper.findAll('button').find(button => button.text() === '办出后续材料').trigger('click')
    expect(wrapper.text()).toContain('HT-041/R3')
    expect(wrapper.text()).not.toContain('尚未核准')
  })
})

describe('交付件查验页', () => {
  it('未打开交付件时不能确认预约', async () => {
    const router = makeRouter()
    router.push('/delivery-reader')
    await router.isReady()
    const wrapper = mount(DeliveryReaderView, { global: { plugins: [router] } })
    expect(wrapper.text()).toContain('凭实际收到的交付件确认到货预约')
    expect(wrapper.findAll('button').find(button => button.text().includes('确认预约')).attributes('disabled')).toBeDefined()
  })

  it('凭实际交付件确认预约后可从原确认回查', async () => {
    // 先经经办页签发一份含时段与地点的交付件。
    const circulation = await mountCirculation()
    await circulation.find('textarea').setValue(JSON.stringify(PACKET))
    await circulation.findAll('button').find(button => button.text() === '登记材料').trigger('click')
    await circulation.find('input[aria-label="带入 slot"]').setValue(true)
    await circulation.find('select[aria-label="slot 阅览范围"]').setValue('对方可阅')
    await circulation.find('input[aria-label="slot 已核准"]').setValue(true)
    await circulation.findAll('button').find(button => button.text() === '办出后续材料').trigger('click')
    await circulation.findAll('button').find(button => button.text().includes('签发给交付对象')).trigger('click')
    const copy = JSON.parse(localStorage.getItem('contract-review-desk:circulation:v1')).deliveries[0].copy

    const router = makeRouter()
    router.push('/delivery-reader')
    await router.isReady()
    const wrapper = mount(DeliveryReaderView, { global: { plugins: [router] } })
    const file = new File([JSON.stringify(copy)], 'copy.json', { type: 'application/json' })
    const input = wrapper.find('input[type="file"]')
    Object.defineProperty(input.element, 'files', { value: [file] })
    await input.trigger('change')
    await new Promise(resolve => setTimeout(resolve, 0))
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).toContain('HT-041/R2')

    await wrapper.find('input[type="date"]').setValue('2026-12-11')
    await wrapper.find('form.appointment-form').trigger('submit')

    expect(wrapper.text()).toContain('已确认 HT-041-2026-12-11')
    expect(wrapper.text()).toContain('时段 12 月 11 日 14 时到货')
    expect(wrapper.text()).not.toContain('13800000000')
  })
})
