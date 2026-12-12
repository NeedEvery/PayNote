import { describe, expect, it } from '@guchho/test'
import { setWorkspaceVisible } from './workspace-visibility.ts'

type Root = { querySelector<T>(selector: string): T | null }

function createRoot(): Root {
  const user = { hidden: true } as unknown as HTMLElement
  const admin = { hidden: true } as unknown as HTMLElement
  const map: Record<string, unknown> = {
    '[data-user-shell]': user,
    '[data-app-shell]': user,
    '[data-admin-shell]': admin,
  }
  return { querySelector: <T>(selector: string) => (map[selector] as T | undefined) ?? null }
}

describe('setWorkspaceVisible', () => {
  it('shows user shell when workspace is visible', () => {
    const root = createRoot()
    setWorkspaceVisible(root as unknown as Document, true)
    expect((root.querySelector<HTMLElement>('[data-app-shell]') as any).hidden).toBe(false)
    expect((root.querySelector<HTMLElement>('[data-admin-shell]') as any).hidden).toBe(true)
  })

  it('hides shells when workspace is not visible', () => {
    const root = createRoot()
    setWorkspaceVisible(root as unknown as Document, false)
    expect((root.querySelector<HTMLElement>('[data-app-shell]') as any).hidden).toBe(true)
    expect((root.querySelector<HTMLElement>('[data-admin-shell]') as any).hidden).toBe(true)
  })

  it('shows admin shell for admin mode', () => {
    const root = createRoot()
    setWorkspaceVisible(root as unknown as Document, 'admin')
    expect((root.querySelector<HTMLElement>('[data-app-shell]') as any).hidden).toBe(true)
    expect((root.querySelector<HTMLElement>('[data-admin-shell]') as any).hidden).toBe(false)
  })
})
