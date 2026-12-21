# PayNote PDF Particulars Data Audit and Fix

## Objective

Audit and fix missing data in the PDF receipt Particulars table by tracing values from transaction creation and saved receipt data through `buildPrintableReceipt` into `renderReceiptSheet`.

## Scope

- Preserve existing labels, values, calculations, and field order.
- Remove empty values and duplicate labels.
- Display a maximum of 7 populated Particulars rows.
- Prioritize essential payment information when more than 7 rows are available.
- Preserve Rent and Non-rent behavior.
- Keep the separate Line Items table unchanged.
- Use no hardcoded per-category rendering data and no unrelated changes.

## Decisions

- Essential payment rows take priority over category detail extras.
- Selected rows are rendered in the existing canonical field order.
- `Property` is restored as a Particulars row when populated.
- Stored tax/TDS internal keys remain rent-only and are not surfaced for non-rent receipts.

## Work Breakdown

- [x] Create this task file.
- [x] Audit creation to saved data path.
  - [x] `src/domain/receipt-form.ts`: category fields, arbitrary details, and payment period.
  - [x] `src/db/validation.ts`: detail trimming and dedupe by `fieldKey`.
  - [x] `src/db/receipts.ts`: receipt detail reload/mapping.
- [x] Audit printable mapping.
  - [x] `src/domain/print.ts`: internal detail filtering and rent billing calculation.
  - [x] Normalize mapped details: trim, drop empty, dedupe by normalized label.
  - [x] Stop broad `includes('period')` suppression so distinct `Payment period` values survive.
- [x] Audit and fix rendering.
  - [x] `src/app/receipt-sheet.ts`: current candidate order, dedupe, empty filtering, 7-row cap.
  - [x] Restore `Property` row using the existing `propertyLabel()` value.
  - [x] Build a single prioritized candidate list for Rent and Non-rent branches.
  - [x] Dedupe all candidate labels globally, not only category extras.
  - [x] Select 7 rows by priority, then render in canonical field order.
  - [x] Leave Line Items table rendering untouched.
- [x] Regression tests.
  - [x] Add printable mapping tests for exact period preservation, duplicate/empty details, and all category fields.
  - [x] Update receipt sheet tests for restored `Property` behavior.
  - [x] Add table-driven receipt sheet coverage for all receipt categories with multiple populated fields.
  - [x] Add overflow tests proving essential payment rows survive the 7-row cap.
  - [x] Add tests proving empty/duplicate rows are removed and Line Items remain intact.
- [x] Verification.
  - [x] Run `npm test -- src/app/receipt-sheet.test.ts src/domain/print.test.ts`.
  - [x] Run `npm test`.
  - [x] Run `npm run typecheck`.
  - [x] Run `npm run lint`.

## Verification Results

- Targeted receipt tests: 27 passed, 0 failed.
- Full test suite: 318 passed, 0 failed.
- `npm run typecheck`: passed.
- `npm run lint`: passed.

## Root Causes

- `buildPrintableReceipt` in `src/domain/print.ts`: a distinct `receipt.paymentPeriod` was suppressed when any detail label merely contained `period`.
- `renderReceiptSheet` in `src/app/receipt-sheet.ts`: only category extras were deduped and `Property` was not added as a Particulars row.
- `renderReceiptSheet` in `src/app/receipt-sheet.ts`: category extras were inserted before essential payment tail fields, then `slice(0, 7)` silently dropped payment mode, reference, period, outstanding, and amount in words under load.

## Files

- `src/domain/print.ts`
- `src/domain/print.test.ts`
- `src/app/receipt-sheet.ts`
- `src/app/receipt-sheet.test.ts`

## Out of Scope

- `src/app/shared-receipt.ts`: shared/unverified receipts intentionally carry no stored details.
- Rent-only tax/TDS internal detail handling.
- Line Items table rendering.
- CSS, form markup, database schema, and unrelated receipt screens.
