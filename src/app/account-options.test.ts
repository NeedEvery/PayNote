import { describe, expect, it } from '@guchho/test'

import {
  findAccountOptionByName,
  openAccountEditor,
  registerAccountEditor,
  toAccountOption,
  type AccountEditorRequest,
} from './account-options.ts'

describe('account editor registry', () => {
  it('routes create and edit requests to the registered editor', () => {
    const requests: AccountEditorRequest[] = []
    registerAccountEditor({
      open: (request = {}) => {
        requests.push(request)
      },
    })

    expect(openAccountEditor()).toBe(true)
    expect(openAccountEditor({ accountId: 'acc-1' })).toBe(true)
    expect(requests).toHaveLength(2)
    expect(requests[0]?.accountId).toBeUndefined()
    expect(requests[1]?.accountId).toBe('acc-1')

    registerAccountEditor(null)
    expect(openAccountEditor()).toBe(false)
  })

  it('matches account names case-insensitively and normalizes saved records', () => {
    const accounts = [
      { id: 'acc-1', name: 'HDFC Bank', accountType: 'bank', currentBalancePaise: 50000 },
    ]

    expect(findAccountOptionByName(accounts, ' hdfc bank ')?.id).toBe('acc-1')
    expect(findAccountOptionByName(accounts, 'Other')).toBeUndefined()
    expect(
      toAccountOption({ id: 'acc-2', name: ' Cash ', currentBalancePaise: '1200' }),
    ).toEqual({
      id: 'acc-2',
      name: 'Cash',
      accountType: 'cash',
      currentBalancePaise: 1200,
    })
  })
})
