import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import DnsRecordList from '@/components/DnsRecordList.vue'
import type { DnsRecord } from '@/types/server'

const EXPECTED = 'mail._domainkey.platform.email.rhosys.cloud'

function mountWith(record: DnsRecord) {
  return mount(DnsRecordList, { props: { records: [record], rechecked: true, recheckPending: false, showRecheck: true } })
}

function statusLabel(wrapper: ReturnType<typeof mountWith>) {
  return wrapper.find('span.shrink-0')
}

describe('DnsRecordList record status', () => {
  it('shows a verified record as verified', () => {
    const wrapper = mountWith({ name: 'mail._domainkey.customer.example', type: 'CNAME', value: EXPECTED, currentValue: EXPECTED, status: 'verified' })

    expect(statusLabel(wrapper).text()).toBe('verified')
    expect(statusLabel(wrapper).classes()).toContain('text-ctp-green')
  })

  it('shows a record with the wrong value as failing, with the value that is there', () => {
    const wrapper = mountWith({ name: 'mail._domainkey.customer.example', type: 'CNAME', value: EXPECTED, currentValue: 'other.example.net', status: 'failing' })

    expect(statusLabel(wrapper).text()).toBe('failing')
    expect(statusLabel(wrapper).classes()).toContain('text-ctp-red')
    expect(wrapper.text()).toContain('Current (invalid):')
    expect(wrapper.text()).toContain('other.example.net')
  })

  it('shows a record that does not exist yet as pending, since the customer has not added it', () => {
    const wrapper = mountWith({ name: 'mail._domainkey.customer.example', type: 'CNAME', value: EXPECTED, status: 'failing' })

    expect(statusLabel(wrapper).text()).toBe('pending')
    expect(statusLabel(wrapper).classes()).toContain('text-ctp-subtext0')
    expect(wrapper.text()).not.toContain('Current')
  })

  it('shows a never-checked record as pending', () => {
    const wrapper = mountWith({ name: 'mail._domainkey.customer.example', type: 'CNAME', value: EXPECTED, status: 'pending' })

    expect(statusLabel(wrapper).text()).toBe('pending')
  })

  it('renders Re-check DNS as a bordered button while any record is unverified', () => {
    const wrapper = mountWith({ name: 'mail._domainkey.customer.example', type: 'CNAME', value: EXPECTED, status: 'failing' })

    const recheck = wrapper.findAll('button').find((b) => b.text() === 'Re-check DNS')
    expect(recheck?.classes()).toContain('btn')
  })
})
