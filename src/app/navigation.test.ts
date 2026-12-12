import { describe, expect, it } from '@guchho/test'

import { adminNavigation, canAccessPath, defaultPathForRole, findNavItem, normalizePath, userNavigation } from './navigation.ts'

describe('normalizePath', () => {
  it('normalizes hash and plain paths', () => {
    expect(normalizePath('')).toBe('/')
    expect(normalizePath('#/')).toBe('/')
    expect(normalizePath('#/customers')).toBe('/customers')
    expect(normalizePath('customers')).toBe('/customers')
    expect(normalizePath('/receipts/')).toBe('/receipts')
  })
})

describe('navigation', () => {
  it('contains the user destinations', () => {
    expect(userNavigation.map((item) => item.label)).toEqual([
      'Dashboard',
      'Receipts',
      'Income',
      'Expenses',
      'Accounts',
      'Loans',
      'Contacts',
      'Properties',
      'Reports',
      'Backup & Restore',
      'Settings',
    ])
  })

  it('contains the admin destinations', () => {
    expect(adminNavigation.map((item) => item.label)).toEqual([
      'Admin Dashboard',
      'User Management',
      'Create User',
      'Access Control',
      'Registration Settings',
      'Audit Logs',
      'System Settings',
    ])
  })

  it('enforces role access', () => {
    expect(canAccessPath('user', '/')).toBe(true)
    expect(canAccessPath('user', '/admin')).toBe(false)
    expect(canAccessPath('admin', '/admin/users')).toBe(true)
    expect(canAccessPath('admin', '/receipts')).toBe(false)
    expect(defaultPathForRole('admin')).toBe('/admin')
    expect(defaultPathForRole('user')).toBe('/')
    expect(findNavItem('#/admin/audit', 'admin')?.label).toBe('Audit Logs')
  })
})
