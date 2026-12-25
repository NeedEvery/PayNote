import { readFileSync } from 'node:fs'

import { describe, expect, it } from '@guchho/test'

import { navigation } from './navigation.ts'

const indexHtml = readFileSync(new URL('../../index.html', import.meta.url), 'utf8')
const manifest = readFileSync(
  new URL('../../manifest.webmanifest', import.meta.url),
  'utf8',
)
const routes = [...navigation.map((item) => item.path), '*']
const fields = [
  'app-name',
  'app-version',
  'platform',
  'storage-type',
  'storage-engine',
  'device-platform',
  'database-path',
  'record-count',
  'usage-bytes',
  'quota-bytes',
]
const mountPoints = [
  'data-section-title',
  'data-storage-status',
  'data-storage-badge',
  'data-schema-version',
  'data-app-version',
  'data-dashboard-error',
  'data-error-message',
  'data-retry',
  'data-customer-search',
  'data-customer-type',
  'data-customer-sort',
  'data-customer-status',
  'data-customer-table',
  'data-customer-rows',
  'data-customer-empty',
  'data-customer-error',
  'data-customer-pagination',
  'data-settings',
  'settings-layout',
  'settings-nav',
  'settings-savebar',
  'settings-preview',
  'data-settings-form',
  'data-settings-save',
  'data-settings-reset',
  'data-settings-theme',
  'data-settings-notice',
  'data-settings-error',
  'data-settings-save-state',
  'data-settings-save-state-text',
  'data-settings-logo-preview',
  'data-settings-logo-image',
  'data-settings-preview-name',
  'data-settings-preview-address',
  'data-settings-preview-phone',
  'data-settings-preview-email',
  'data-settings-preview-footer',
  'data-settings-preview-type',
  'data-settings-signature-image',
  'data-settings-business-field',
  'data-settings-individual-field',
  'data-settings-signature-draw',
  'data-settings-tax-country',
  'data-settings-tax-enabled',
  'data-settings-tax-name',
  'data-settings-tax-rules',
  'data-settings-tax-add-rule',
  'data-settings-tax-preset-dialog',
  'data-settings-tax-preset-dialog-message',
  'data-settings-tax-preset-dialog-confirm',
  'data-settings-tax-preset-dialog-cancel',
]

describe('index.html shell', () => {
  it('declares every route', () => {
    for (const route of routes) {
      const marker =
        route === '/receipts/new'
          ? 'data-route-alias="/receipts/new"'
          : `data-route="${route}"`
      expect(indexHtml).toContain(marker)
    }
  })

  it('starts settings with the profile type selector', () => {
    const formStart = indexHtml.indexOf('data-settings-form')
    const profileType = indexHtml.indexOf('data-settings-input="profileType"')
    const businessName = indexHtml.indexOf('data-settings-input="businessName"')

    expect(profileType).toBeGreaterThan(formStart)
    expect(profileType).toBeLessThan(businessName)
    expect(indexHtml).toContain('settings-profile-type-individual')
    expect(indexHtml).toContain('settings-profile-type-business')
    expect(indexHtml).toContain('profile-type-switch')
  })

  it('structures settings into navigable sections', () => {
    const sections = [
      'settings-profile',
      'settings-contact',
      'settings-branding',
      'settings-transactions',
      'settings-tax',
      'settings-integrations',
      'settings-appearance',
      'settings-security',
    ]

    for (const section of sections) {
      expect(indexHtml).toContain(`id="${section}"`)
      expect(indexHtml).toContain(`data-settings-nav="${section}"`)
      expect(indexHtml).toContain(`aria-controls="${section}"`)
      expect(indexHtml).toContain(`aria-labelledby="${section}-title"`)
    }

    expect(indexHtml.match(/data-settings-section/g)?.length).toBe(
      sections.length,
    )
    expect(indexHtml).not.toContain('hidden id="settings-profile"')

    for (const section of sections.slice(1)) {
      expect(indexHtml).toContain(`hidden id="${section}"`)
    }

    expect(indexHtml.match(/class="settings-nav-group"/g)?.length).toBe(3)
    expect(indexHtml).toContain('settings-group-title')
    expect(indexHtml).toContain('data-settings-save-state')
    expect(indexHtml).toContain('All changes saved')
    expect(indexHtml).toContain('data-settings-password-form')
    expect(indexHtml).toContain('data-settings-password-username')
    expect(indexHtml).toContain('autocomplete="username"')
    expect(indexHtml).toContain('data-settings-password-current')
    expect(indexHtml).toContain('data-settings-password-new')
    expect(indexHtml).toContain('data-settings-password-confirm')
  })

  it('declares individual personal information fields', () => {
    for (const field of [
      'businessName',
      'businessPhone',
      'businessEmail',
      'businessAddress',
      'profileSignature',
    ]) {
      expect(indexHtml).toContain(`data-settings-input="${field}"`)
    }

    expect(indexHtml).toContain('data-settings-individual-field')
    expect(indexHtml).toContain('Digital signature')
    expect(indexHtml).not.toContain('Upload Signature')
    expect(indexHtml).not.toContain('data-settings-signature-upload')
    expect(indexHtml).not.toContain('data-settings-signature-file')
    expect(indexHtml).toContain('Draw Signature')
    expect(indexHtml).not.toContain('Profile Photo')
    expect(indexHtml).not.toContain('data-settings-photo-upload')
    expect(indexHtml).not.toContain('data-settings-photo-file')
    expect(indexHtml).not.toContain('No profile photo uploaded')
  })

  it('links the manifest and omits header-only CSP directives', () => {
    expect(indexHtml).toContain('href="./manifest.webmanifest"')
    expect(indexHtml).not.toContain('frame-ancestors')
    expect(indexHtml).not.toContain('https://paynote-api.needevery.in')
    expect(indexHtml).toContain('__PAYNOTE_CONNECT_ORIGINS__')
  })

  it('uses the public favicon for every app icon', () => {
    expect(indexHtml).toContain('href="./public/favicon.svg"')
    expect(indexHtml).not.toContain('pwa-icon.svg')
    expect(manifest).not.toContain('pwa-icon.svg')
    expect(manifest.match(/"src": "\.\/public\/favicon\.svg"/g)).toHaveLength(2)
  })

  it('starts with app shells hidden (no PIN screen)', () => {
    expect(indexHtml).not.toContain('data-pin-screen')
    expect(indexHtml).toContain('data-app-shell')
    expect(indexHtml).toContain('data-admin-shell')
  })

  it('declares the backup export and restore controls', () => {
    for (const marker of [
      'data-backup-export',
      'data-backup-export-error',
      'data-backup-file',
      'data-backup-delete-modal',
      'data-backup-delete-form',
      'data-backup-delete-description',
      'data-backup-delete-label',
      'data-backup-delete-input',
      'data-backup-delete-submit',
      'data-backup-delete-cancel',
    ]) {
      expect(indexHtml).toContain(marker)
    }

    expect(indexHtml).not.toContain('data-backup-export-passphrase')
    expect(indexHtml).not.toContain('data-backup-restore-passphrase')
  })

  it('declares the standalone shared receipt view', () => {
    for (const marker of [
      'data-shared-receipt',
      'data-shared-receipt-loading',
      'data-shared-receipt-error',
      'data-shared-receipt-error-message',
      'data-shared-receipt-sheet',
      'data-shared-receipt-open',
    ]) {
      expect(indexHtml).toContain(marker)
    }
  })

  it('declares the standalone receipt verification view', () => {
    for (const marker of [
      'data-receipt-verification',
      'data-receipt-verification-loading',
      'data-receipt-verification-error',
      'data-receipt-verification-error-message',
      'data-receipt-verification-result',
      'data-receipt-verification-status',
      'data-receipt-verification-mode',
      'data-receipt-verification-details',
      'data-receipt-verification-number',
      'data-receipt-verification-type',
      'data-receipt-verification-amount',
      'data-receipt-verification-payment-status',
      'data-receipt-verification-period',
      'data-receipt-verification-date',
      'data-receipt-verification-open',
    ]) {
      expect(indexHtml).toContain(marker)
    }
  })

  it('declares the per-receipt verification control', () => {
    for (const marker of [
      'data-receipt-verification-control',
      'data-receipt-verification-toggle',
      'data-receipt-verification-state',
    ]) {
      expect(indexHtml).toContain(marker)
    }
  })

  it('declares every navigation destination', () => {
    for (const item of navigation) {
      expect(indexHtml).toContain(`href="#${item.path}" data-nav`)
    }
  })

  it('declares the mobile hamburger drawer for the primary navigation', () => {
    for (const marker of [
      'id="primary-nav"',
      'data-nav-toggle',
      'aria-controls="primary-nav"',
      'data-nav-close',
      'nav-backdrop',
      'nav-drawer-close',
      'icon-menu',
      'id="admin-nav"',
      'data-admin-nav-toggle',
      'aria-controls="admin-nav"',
      'data-admin-nav-close',
    ]) {
      expect(indexHtml).toContain(marker)
    }

    expect(indexHtml.match(/data-nav-primary/g)?.length).toBe(3)
  })

  it('declares the rent billing and TDS controls', () => {
    for (const marker of [
      'data-receipt-amount-label',
      'data-receipt-property-field',
      'data-receipt-payment-period-field',
      'data-receipt-billing-field',
      'data-receipt-input="billingPeriod"',
      'data-receipt-custom-months-field',
      'data-receipt-input="customBillingMonths"',
      'data-receipt-subtotal-row',
      'data-receipt-discount-row',
      'data-receipt-gross-row',
      'data-receipt-gross',
      'data-receipt-total-rent-row',
      'data-receipt-total-rent',
      'data-receipt-tds-row',
      'data-receipt-tds',
      'data-receipt-tds-label',
      'data-receipt-tax-row',
      'data-receipt-tax-section',
      'data-receipt-tax-rule',
      'data-receipt-tax-rate',
      'data-receipt-tax-hint',
      'data-receipt-total-label',
    ]) {
      expect(indexHtml).toContain(marker)
    }
  })

  it('declares the receipt transaction type cards', () => {
    for (const marker of [
      'Transaction Type',
      'Money Received',
      'Money Paid',
      'name="direction"',
      'value="received"',
      'value="paid"',
      'icon-arrow-down-left',
      'icon-arrow-up-right',
    ]) {
      expect(indexHtml).toContain(marker)
    }

    const directionInputs = indexHtml.match(/data-receipt-input="direction"/g) ?? []
    expect(directionInputs).toHaveLength(2)
  })

  it('declares the contacts type controls and direction-aware detail columns', () => {
    for (const marker of [
      'data-customer-input="contactType"',
      'data-customer-type',
      'Add contact',
      'Contact type',
      'Search contacts',
      'No contacts yet',
      'Could not load contacts',
      'Recent transactions for this contact',
      '<th scope="col">Direction</th>',
      '<th scope="col">Paid</th>',
      '<th scope="col">Status</th>',
    ]) {
      expect(indexHtml).toContain(marker)
    }

    expect(indexHtml).toContain('value="supplier"')
    expect(indexHtml).toContain('value="employee"')
    expect(indexHtml).toContain('value="other"')
  })

  it('declares the dashboard mount points', () => {
    for (const mountPoint of mountPoints) {
      expect(indexHtml).toContain(mountPoint)
    }

    for (const field of fields) {
      expect(indexHtml).toContain(`data-field="${field}"`)
    }
  })

  it('declares the dashboard financial overview controls', () => {
    for (const marker of [
      'data-dashboard-income',
      'data-dashboard-expense',
      'data-dashboard-net',
      'data-dashboard-receivable',
      'data-dashboard-payable',
      'data-dashboard-preset',
      'data-dashboard-from',
      'data-dashboard-to',
      'data-dashboard-apply',
      'data-dashboard-clear',
      'data-dashboard-chart',
      'data-dashboard-recent-search',
      'data-dashboard-recent-pagination',
      'data-dashboard-recent-list-status',
      'Financial overview',
      'Transaction activity',
      'Cashflow trend',
      '<th scope="col">Direction</th>',
    ]) {
      expect(indexHtml).toContain(marker)
    }
  })

  it('declares the reports chart controls', () => {
    for (const marker of [
      'data-route="/reports"',
      'data-report-chart-card="cashflow"',
      'data-report-chart-card="income-category"',
      'data-report-chart-card="expense-category"',
      'data-report-chart-card="customer"',
      'data-report-chart-card="property"',
      'data-report-chart-card="balance"',
      'data-report-chart-title',
      'data-report-chart-description',
      'data-report-chart-legend',
      'data-report-chart',
      'data-report-chart-empty',
      'Income vs expense',
      'Collections by month',
      'By category',
      'By payment method',
      'Top customers',
      'Outstanding balances',
    ]) {
      expect(indexHtml).toContain(marker)
    }
  })

  it('tags mode-dependent copy so wording can follow the runtime mode', () => {
    for (const key of [
      'sidebar-note',
      'dashboard-recent',
      'storage-title',
      'storage-description',
      'storage-quota-label',
      'storage-location-description',
      'foundation-storage',
      'foundation-service',
      'settings-profile-description',
    ]) {
      expect(indexHtml).toContain(`data-mode-copy="${key}"`)
    }
  })

  it('declares the admin dashboard enhancement controls', () => {
    for (const marker of [
      'data-admin-refresh',
      'data-admin-last-activity',
      'data-admin-signup-chart',
      'data-admin-signup-summary',
      'data-admin-health-reset',
      'data-admin-health-never',
      'data-admin-health-dormant',
      'data-admin-status-active-bar',
      'data-admin-status-disabled-bar',
      'data-admin-status-suspended-bar',
      'data-admin-backup',
      'data-admin-backup-last',
      'data-admin-backup-status',
      'data-admin-user-search',
      'data-admin-user-role',
      'data-admin-user-status',
      'data-admin-user-reset',
      'data-admin-user-sort',
      'data-admin-user-count',
      'data-admin-name-modal',
      'data-admin-name-form',
      'data-admin-name-input',
      'data-admin-audit-search',
      'data-admin-audit-action',
      'data-admin-audit-actor',
      'data-admin-audit-count',
      'data-admin-audit-export',
      'data-admin-audit-loadmore',
    ]) {
      expect(indexHtml).toContain(marker)
    }
  })

  it('declares the registration policy controls', () => {
    for (const marker of [
      'data-admin-signup-state',
      'data-admin-verification',
      'data-admin-verification-state',
      'admin-signup-stats',
      'admin-signup-policy-grid',
      'data-admin-signup-stat-status',
      'data-admin-signup-stat-capacity',
      'data-admin-signup-stat-max',
      'data-admin-signup-stat-rate',
      'data-admin-signup-stat-domains',
      'data-admin-signup-open',
      'data-admin-signup-link',
      'data-admin-signup-copy',
      'data-admin-signup-copy-status',
      'data-admin-signup-form',
      'data-admin-signup-notice',
      'data-admin-signup-domains',
      'data-admin-signup-max-users',
      'data-admin-signup-rate-limit',
      'data-admin-signup-error',
      'data-admin-signup-recent',
      'data-admin-signup-recent-empty',
      'data-admin-signup-recent-count',
      'data-admin-signup-recent-refresh',
      'data-admin-signup-preview',
    ]) {
      expect(indexHtml).toContain(marker)
    }
  })

  it('sets autocomplete on the admin create-user password field', () => {
    expect(indexHtml).toContain(
      '<input class="input" name="password" type="password" autocomplete="new-password" required minlength="8" />',
    )
  })

  it('declares the reset password modal controls', () => {
    for (const marker of [
      'data-admin-reset-modal',
      'data-admin-reset-form',
      'admin-reset-card',
      'data-admin-reset-description',
      'data-admin-reset-email',
      'data-admin-reset-generate',
      'data-admin-reset-input',
      'data-admin-reset-error',
      'data-admin-reset-submit',
    ]) {
      expect(indexHtml).toContain(marker)
    }
  })

  it('declares the admin system diagnostics and security posture controls', () => {
    for (const marker of [
      'admin-system-grid',
      'admin-system-stats',
      'data-admin-system-health',
      'data-admin-system-refresh',
      'data-admin-system-app-version',
      'data-admin-system-mode',
      'data-admin-system-built',
      'data-admin-system-node',
      'data-admin-system-platform',
      'data-admin-system-uptime',
      'data-admin-system-memory',
      'data-admin-system-server-time',
      'data-admin-system-db-path',
      'data-admin-system-schema',
      'data-admin-system-journal',
      'data-admin-system-size',
      'data-admin-system-count-users',
      'data-admin-system-count-customers',
      'data-admin-system-count-properties',
      'data-admin-system-count-receipts',
      'data-admin-system-count-sessions',
      'data-admin-system-count-audit',
      'data-admin-sec-cookies',
      'data-admin-sec-secure',
      'data-admin-sec-proxy',
      'data-admin-sec-cors',
      'data-admin-sec-backup-key',
      'data-admin-sec-backup-dir',
      'data-admin-sec-admin-emails',
      'data-admin-sec-password',
      'data-admin-sec-session',
      'data-admin-sec-rate-login',
      'data-admin-sec-rate-register',
      'data-admin-system-error',
    ]) {
      expect(indexHtml).toContain(marker)
    }
  })

  it('declares consistent finance dialog shells', () => {
    for (const marker of [
      'data-income-dialog',
      'data-expense-dialog',
      'data-account-dialog',
      'data-account-transfer-dialog',
      'data-account-history-dialog',
      'aria-labelledby="income-dialog-title"',
      'aria-labelledby="expense-dialog-title"',
      'aria-labelledby="account-dialog-title"',
      'aria-labelledby="account-transfer-title"',
      'aria-labelledby="account-history-title"',
      'dialog-header',
      'dialog-heading',
      'dialog-eyebrow',
      'dialog-close',
      'dialog-footer',
      'dialog-preview',
      'data-income-preview',
      'data-expense-preview',
      'data-income-field-error="amount"',
      'data-expense-field-error="category"',
      'data-account-field-error="name"',
      'data-account-transfer-field-error="toAccount"',
      'data-account-history-msg',
      'Save income',
      'Save expense',
      'Save account',
      'Save transfer',
    ]) {
      expect(indexHtml).toContain(marker)
    }

    expect(indexHtml).toContain('data-account-history-dialog aria-labelledby="account-history-title"')
    expect(indexHtml).toContain('class="finance-form dialog-shell"')
  })

  it('declares inline account New controls without removed account hints or Edit controls', () => {
    for (const marker of [
      'data-receipt-account-new',
      'data-receipt-payment-account-new',
      'data-receipt-payment-account-edit',
      'data-income-account-new',
      'data-expense-account-new',
    ]) {
      expect(indexHtml).toContain(marker)
    }
    for (const marker of [
      'data-receipt-account-edit',
      'data-income-account-edit',
      'data-expense-account-edit',
      'Choose a managed account',
      'Manage accounts',
      'data-manage-accounts-link',
    ]) {
      expect(indexHtml).not.toContain(marker)
    }
  })

  it('places shared account dialogs outside hidden route sections', () => {
    const start = indexHtml.indexOf('<section class="page accounts-page"')
    const accountsPage = indexHtml.slice(start, indexHtml.indexOf('</section>', start))

    for (const marker of [
      'data-account-dialog',
      'data-account-transfer-dialog',
      'data-account-history-dialog',
    ]) {
      expect(indexHtml).toContain(marker)
      expect(accountsPage).not.toContain(marker)
    }
  })
})
