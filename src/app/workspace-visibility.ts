type WorkspaceRoot = Pick<Document, 'querySelector'>

export function setWorkspaceVisible(root: WorkspaceRoot, visible: boolean | 'user' | 'admin'): void {
  const userShell = root.querySelector<HTMLElement>('[data-user-shell]') ?? root.querySelector<HTMLElement>('[data-app-shell]')
  const adminShell = root.querySelector<HTMLElement>('[data-admin-shell]')
  if (userShell) userShell.hidden = !(visible === true || visible === 'user')
  if (adminShell) adminShell.hidden = visible !== 'admin'
}
