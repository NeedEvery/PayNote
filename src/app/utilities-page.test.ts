import { afterEach, describe, expect, it } from '@guchho/test'

import type { UtilityOverview } from '../db/types.ts'
import { FakeDocument, FakeElement, FakeWindow } from '../test/fake-dom.ts'

import { createUtilitiesPage, type UtilitiesPageController, type UtilitiesPageDeps } from './utilities-page.ts'

const controllers: UtilitiesPageController[] = []

function createFixture() {
  const view = new FakeWindow()
  view.location.hash = '#/utilities'
  const document = new FakeDocument(view)

  function addPage(path: string) {
    const route = new FakeElement({ route: path })
    document.add(route)
    const section = new FakeElement({ utilitiesPage: '' })
    const notice = new FakeElement({ utilitiesNotice: '' })
    const content = new FakeElement({ utilitiesContent: '' })
    section.append(notice, content)
    route.append(section)
    return { route, content }
  }

  const overview = addPage('/utilities')
  const meters = addPage('/utilities/meters')

  const button = new FakeElement({ utilitiesAction: 'meter-new' })
  overview.route.append(button)

  return { document, view, overviewContent: overview.content, metersContent: meters.content, button }
}

function createDeps(): UtilitiesPageDeps {
  const empty = { items: [], total: 0, limit: 200, offset: 0 }
  const overview: UtilityOverview = {
    activeMeters: 0,
    totalConsumption: 0,
    supplierBillsCount: 0,
    supplierBillsTotalPaise: 0,
    supplierPaidPaise: 0,
    supplierOutstandingPaise: 0,
    tenantBillsCount: 0,
    tenantBillsTotalPaise: 0,
    tenantCollectedPaise: 0,
    tenantOutstandingPaise: 0,
    recentReadings: [],
    recentBills: [],
    recentPayments: [],
    consumptionByType: [],
  }
  return {
    listMeters: async () => empty as never,
    listReadings: async () => empty as never,
    listBills: async () => empty as never,
    listPayments: async () => empty as never,
    listProperties: async () => empty as never,
    listCustomers: async () => empty as never,
    listAccounts: async () => empty,
    overview: async () => overview,
  }
}

afterEach(() => {
  while (controllers.length) controllers.pop()?.destroy()
})

describe('utilities page', () => {
  it('opens the meter form after Add meter from the overview', () => {
    const fixture = createFixture()
    const controller = createUtilitiesPage(fixture.document as unknown as Document, createDeps())
    controllers.push(controller)

    fixture.document.dispatch('click', { target: fixture.button })
    fixture.view.dispatch('hashchange')

    expect(fixture.view.location.hash).toBe('/utilities/meters')
    expect(fixture.metersContent.innerHTML).toContain('data-utilities-form="meter"')
  })

  it('uses the shared toolbar filter layout', () => {
    const fixture = createFixture()
    const controller = createUtilitiesPage(fixture.document as unknown as Document, createDeps())
    controllers.push(controller)

    const html = fixture.overviewContent.innerHTML
    expect(html).toContain('class="list-toolbar list-toolbar-wrap utility-filter-grid"')
    expect(html).toContain('role="search" aria-label="Utility filters"')
    expect(html).toContain('class="field field-actions utility-filter-actions"')
    expect(html.includes('utility-filter-group')).toBe(false)
  })
})
