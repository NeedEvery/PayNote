export const UTILITY_TYPES = ['electricity', 'water', 'gas', 'other'] as const
export type UtilityType = (typeof UTILITY_TYPES)[number]

export const UTILITY_METER_TYPES = ['main', 'individual', 'sub', 'shared'] as const
export type UtilityMeterType = (typeof UTILITY_METER_TYPES)[number]

export const UTILITY_METER_STATUSES = ['active', 'archived'] as const
export type UtilityMeterStatus = (typeof UTILITY_METER_STATUSES)[number]

export const UTILITY_BILL_KINDS = ['supplier', 'tenant'] as const
export type UtilityBillKind = (typeof UTILITY_BILL_KINDS)[number]

export const UTILITY_BILL_STATUSES = ['draft', 'issued', 'partial', 'paid', 'void'] as const
export type UtilityBillStatus = (typeof UTILITY_BILL_STATUSES)[number]

export function isUtilityType(value: unknown): value is UtilityType {
  return typeof value === 'string' && (UTILITY_TYPES as readonly string[]).includes(value)
}
export function isUtilityMeterType(value: unknown): value is UtilityMeterType {
  return typeof value === 'string' && (UTILITY_METER_TYPES as readonly string[]).includes(value)
}
export function isUtilityMeterStatus(value: unknown): value is UtilityMeterStatus {
  return typeof value === 'string' && (UTILITY_METER_STATUSES as readonly string[]).includes(value)
}
export function isUtilityBillKind(value: unknown): value is UtilityBillKind {
  return typeof value === 'string' && (UTILITY_BILL_KINDS as readonly string[]).includes(value)
}
export function isUtilityBillStatus(value: unknown): value is UtilityBillStatus {
  return typeof value === 'string' && (UTILITY_BILL_STATUSES as readonly string[]).includes(value)
}

export function utilityTypeLabel(value: UtilityType, custom?: string | null): string {
  if (value === 'other' && custom?.trim()) return custom.trim()
  switch (value) {
    case 'electricity': return 'Electricity'
    case 'water': return 'Water'
    case 'gas': return 'Gas'
    case 'other': return 'Other'
  }
}

export function meterTypeLabel(value: UtilityMeterType): string {
  switch (value) {
    case 'main': return 'Main Meter'
    case 'individual': return 'Individual Meter'
    case 'sub': return 'Sub-meter'
    case 'shared': return 'Shared Meter'
  }
}

export function meterStatusLabel(value: UtilityMeterStatus): string {
  return value === 'active' ? 'Active' : 'Archived'
}

export function billKindLabel(value: UtilityBillKind): string {
  return value === 'supplier' ? 'Supplier Bill' : 'Tenant Bill'
}

export function billStatusLabel(value: UtilityBillStatus): string {
  switch (value) {
    case 'draft': return 'Draft'
    case 'issued': return 'Issued'
    case 'partial': return 'Partial'
    case 'paid': return 'Paid'
    case 'void': return 'Void'
  }
}

export function computeUtilityConsumption(previous: number, current: number): number {
  if (!Number.isFinite(previous) || !Number.isFinite(current)) {
    throw new Error('Readings must be valid numbers.')
  }
  if (previous < 0 || current < 0) throw new Error('Readings cannot be negative.')
  const consumption = current - previous
  if (consumption < 0) throw new Error('Current reading cannot be less than previous reading.')
  return Math.round(consumption * 1000) / 1000
}

export function computeBillTotal(input: {
  consumption: number
  unitRatePaise: number
  fixedChargesPaise?: number
  additionalChargesPaise?: number
  taxPaise?: number
  adjustmentsPaise?: number
}): number {
  const base = Math.round(Math.max(0, input.consumption) * Math.max(0, input.unitRatePaise))
  const total = base
    + (input.fixedChargesPaise ?? 0)
    + (input.additionalChargesPaise ?? 0)
    + (input.taxPaise ?? 0)
    + (input.adjustmentsPaise ?? 0)
  return Math.max(0, Math.round(total))
}

export function computeOutstanding(totalPaise: number, paidPaise: number): number {
  return Math.max(0, Math.round(totalPaise) - Math.round(paidPaise))
}

export function deriveBillStatus(args: {
  status: UtilityBillStatus
  totalPaise: number
  paidPaise: number
  dueDate: string | null
  today?: string
}): UtilityBillStatus {
  if (args.status === 'void' || args.status === 'draft') return args.status
  const outstanding = computeOutstanding(args.totalPaise, args.paidPaise)
  if (outstanding <= 0 && args.totalPaise >= 0) return 'paid'
  if (args.paidPaise > 0) return 'partial'
  return 'issued'
}

export function isBillOverdue(args: {
  status: UtilityBillStatus
  dueDate: string | null
  outstandingPaise: number
  today: string
}): boolean {
  if (args.status === 'void' || args.status === 'paid' || args.status === 'draft') return false
  if (!args.dueDate) return false
  return args.outstandingPaise > 0 && args.dueDate < args.today
}

export function formatUnits(value: number, unit: string): string {
  const n = Number.isFinite(value) ? value : 0
  const formatted = Number.isInteger(n) ? String(n) : n.toFixed(3).replace(/\.?0+$/, '')
  return `${formatted} ${unit}`.trim()
}
