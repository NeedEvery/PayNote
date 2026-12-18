import { describe, expect, it } from '@guchho/test'

import { adminNavigation, canAccessPath, canonicalPath, defaultPathForRole, findNavItem, normalizePath, userNavigation } from './navigation.ts'

describe('normalizePath', () => {
  it('normalizes hash and plain paths', () => {
    expect(normalizePath('')).toBe('/')
    expect(normalizePath('#/')).toBe('/')
    expect(normalizePath('#/customers')).toBe('/customers')
    expect(normalizePath('customers')).toBe('/customers')
    expect(normalizePath('/receipts/')).toBe('/receipts')
  })
})

describe('canonicalPath', () => {
  it('maps legacy receipt routes to transactions', () => {
    expect(canonicalPath('/receipts')).toBe('/transactions')
    expect(canonicalPath('#/receipts/new')).toBe('/transactions/new')
    expect(canonicalPath('/receipts/')).toBe('/transactions')
    expect(canonicalPath('/transactions/new')).toBe('/transactions/new')
  })
})

describe('navigation', () => {
  it('contains the user destinations', () => {
    expect(userNavigation.map((item) => item.label)).toEqual([
      'Dashboard',
      'Transactions',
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
      'Google Drive',
    ])
  })

  it('enforces role access', () => {
    expect(canAccessPath('user', '/')).toBe(true)
    expect(canAccessPath('user', '/admin')).toBe(false)
    expect(canAccessPath('admin', '/admin/users')).toBe(true)
    expect(canAccessPath('admin', '/receipts')).toBe(false)
    expect(defaultPathForRole('admin')).toBe('/admin')
    expect(defaultPathForRole('user')).toBe('/')
    expect(findNavItem('#/receipts/new')?.label).toBe('Transactions')
    expect(findNavItem('/transactions/new')?.label).toBe('Transactions')
    expect(findNavItem('#/admin/audit', 'admin')?.label).toBe('Audit Logs')
  })
})
