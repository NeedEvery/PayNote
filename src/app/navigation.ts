export interface NavItem {
  label: string
  path: string
}

export const userNavigation: readonly NavItem[] = [
  { label: 'Dashboard', path: '/' },
  { label: 'Transactions', path: '/transactions' },
  { label: 'Income', path: '/income' },
  { label: 'Expenses', path: '/expenses' },
  { label: 'Accounts', path: '/accounts' },
  { label: 'Loans', path: '/loans' },
  { label: 'Contacts', path: '/contacts' },
  { label: 'Properties', path: '/properties' },
  { label: 'Reports', path: '/reports' },
  { label: 'Backup & Restore', path: '/backup' },
  { label: 'Settings', path: '/settings' },
]

export const adminNavigation: readonly NavItem[] = [
  { label: 'Admin Dashboard', path: '/admin' },
  { label: 'User Management', path: '/admin/users' },
  { label: 'Create User', path: '/admin/create-user' },
  { label: 'Access Control', path: '/admin/access' },
  { label: 'Registration Settings', path: '/admin/signup' },
  { label: 'Audit Logs', path: '/admin/audit' },
  { label: 'System Settings', path: '/admin/system' },
  { label: 'Google Drive', path: '/admin/google-drive' },
]

export const navigation: readonly NavItem[] = [...userNavigation, ...adminNavigation]

export const ROUTE_ALIASES: Readonly<Record<string, string>> = {
  '/receipts': '/transactions',
  '/receipts/new': '/transactions/new',
}

export type AppRole = 'user' | 'admin'

export function normalizePath(value: string): string {
  let path = value.trim()

  if (path.startsWith('#')) {
    path = path.slice(1)
  }

  if (!path) {
    return '/'
  }

  if (!path.startsWith('/')) {
    path = `/${path}`
  }

  if (path.length > 1) {
    path = path.replace(/\/+$/, '')
  }

  return path || '/'
}

export function canonicalPath(value: string): string {
  const normalized = normalizePath(value)

  return ROUTE_ALIASES[normalized] ?? normalized
}

export function isAdminPath(path: string): boolean {
  const normalized = normalizePath(path)
  return normalized === '/admin' || normalized.startsWith('/admin/')
}

export function defaultPathForRole(role: AppRole): string {
  return role === 'admin' ? '/admin' : '/'
}

export function canAccessPath(role: AppRole, path: string): boolean {
  const normalized = normalizePath(path)
  if (normalized === '*') return true
  return role === 'admin' ? isAdminPath(normalized) : !isAdminPath(normalized)
}

export function findNavItem(path: string, role: AppRole = 'user'): NavItem | undefined {
  const normalized = canonicalPath(path)
  const items = role === 'admin' ? adminNavigation : userNavigation
  const exact = items.find((item) => item.path === normalized)

  if (exact) {
    return exact
  }

  return items.find(
    (item) => item.path !== '/' && normalized.startsWith(`${item.path}/`),
  )
}

