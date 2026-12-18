import type {
  ListResult,
  UtilityBill,
  UtilityBillDetail,
  UtilityBillInput,
  UtilityBillListOptions,
  UtilityMeter,
  UtilityMeterDetail,
  UtilityMeterInput,
  UtilityMeterListOptions,
  UtilityOverview,
  UtilityPayment,
  UtilityPaymentInput,
  UtilityPaymentListOptions,
  UtilityReading,
  UtilityReadingInput,
  UtilityReadingListOptions,
} from '../db/types.ts'
import { getDatabaseClient } from './database.ts'

export const listUtilityMeters = (options?: UtilityMeterListOptions): Promise<ListResult<UtilityMeter>> => getDatabaseClient().listUtilityMeters(options)
export const getUtilityMeter = (id: string): Promise<UtilityMeter> => getDatabaseClient().getUtilityMeter(id)
export const getUtilityMeterDetail = (id: string): Promise<UtilityMeterDetail> => getDatabaseClient().getUtilityMeterDetail(id)
export const createUtilityMeter = (input: UtilityMeterInput): Promise<UtilityMeter> => getDatabaseClient().createUtilityMeter(input)
export const updateUtilityMeter = (id: string, input: UtilityMeterInput): Promise<UtilityMeter> => getDatabaseClient().updateUtilityMeter(id, input)
export const deleteUtilityMeter = (id: string): Promise<void> => getDatabaseClient().deleteUtilityMeter(id)

export const listUtilityReadings = (options?: UtilityReadingListOptions): Promise<ListResult<UtilityReading>> => getDatabaseClient().listUtilityReadings(options)
export const getUtilityReading = (id: string): Promise<UtilityReading> => getDatabaseClient().getUtilityReading(id)
export const createUtilityReading = (input: UtilityReadingInput): Promise<UtilityReading> => getDatabaseClient().createUtilityReading(input)
export const updateUtilityReading = (id: string, input: UtilityReadingInput): Promise<UtilityReading> => getDatabaseClient().updateUtilityReading(id, input)
export const deleteUtilityReading = (id: string): Promise<void> => getDatabaseClient().deleteUtilityReading(id)

export const listUtilityBills = (options?: UtilityBillListOptions): Promise<ListResult<UtilityBill>> => getDatabaseClient().listUtilityBills(options)
export const getUtilityBill = (id: string): Promise<UtilityBill> => getDatabaseClient().getUtilityBill(id)
export const getUtilityBillDetail = (id: string): Promise<UtilityBillDetail> => getDatabaseClient().getUtilityBillDetail(id)
export const createUtilityBill = (input: UtilityBillInput): Promise<UtilityBill> => getDatabaseClient().createUtilityBill(input)
export const updateUtilityBill = (id: string, input: UtilityBillInput): Promise<UtilityBill> => getDatabaseClient().updateUtilityBill(id, input)
export const deleteUtilityBill = (id: string): Promise<void> => getDatabaseClient().deleteUtilityBill(id)

export const listUtilityPayments = (options?: UtilityPaymentListOptions): Promise<ListResult<UtilityPayment>> => getDatabaseClient().listUtilityPayments(options)
export const addUtilityPayment = (billId: string, input: UtilityPaymentInput): Promise<UtilityBill> => getDatabaseClient().addUtilityPayment(billId, input)
export const getUtilityOverview = (options?: { startDate?: string | null; endDate?: string | null; propertyId?: string | null; utilityType?: any; billKind?: any }): Promise<UtilityOverview> => getDatabaseClient().getUtilityOverview(options as any)
