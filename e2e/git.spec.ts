import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { launchApp } from './app'

const modifier = process.platform === 'darwin' ? 'Meta' : 'Control'

test('summarises changes and history, and follows changes made elsewhere', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'escritoire-e2e-')))
  const project = join(root, 'project')
  await mkdir(project)
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: project })
  git('init', '-q', '-b', 'main')
  await writeFile(join(project, 'app.js'), 'const a = 1\nconst b = 2\n')
  git('add', '.')
  git('commit', '-qm', 'First commit')
  await writeFile(join(project, 'app.js'), 'const a = 1\nconst b = 3\n')
  await writeFile(join(project, 'notes.md'), 'one\ntwo\nthree\n')

  const { page, close } = await launchApp(join(root, 'data'))
  await page.keyboard.press(`${modifier}+Shift+p`)
  await page.getByRole('combobox').pressSequentially(`${project}/`)
  await page.getByRole('option', { name: `Open ${project}/` }).click()

  await page.getByRole('button', { name: /main.*2 files changed/ }).click()
  const changes = page.getByRole('region', { name: 'Changes' })
  await expect(changes.getByRole('button', { name: /app\.js.*\+1 −1/ })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Untracked' }).getByRole('button', { name: /notes\.md.*\+3/ })).toBeVisible()
  await expect(page.getByRole('region', { name: 'History' })).toContainText('First commit')
  await page.screenshot({ path: 'test-results/git.png' })

  await changes.getByRole('button', { name: /app\.js/ }).click()
  await expect(page.getByRole('tab', { name: /app\.js/ })).toBeVisible()
  await expect(page.locator('.cm-deletedChunk:visible')).toContainText('const b = 2')
  await expect(page.locator('.cm-content:visible')).toContainText('const b = 3')

  // An edit made elsewhere updates the open diff.
  await writeFile(join(project, 'app.js'), 'const a = 1\nconst b = 4\n')
  await expect(page.locator('.cm-content:visible')).toContainText('const b = 4')
  await page.screenshot({ path: 'test-results/git-diff.png' })

  // So does staging and committing outside the IDE, which only changes the git directory.
  git('add', '.')
  await expect(page.getByText('No changes.')).toBeVisible()
  git('commit', '-qm', 'Second commit')
  await page.getByRole('tab', { name: 'Git' }).click()
  await expect(page.getByRole('region', { name: 'History' })).toContainText('Second commit')
  await expect(page.getByText('No changes.').filter({ visible: true })).toBeVisible()
  await expect(page.getByRole('button', { name: /main.*No changes/ })).toBeVisible()

  await close()
  await rm(root, { recursive: true, force: true })
})

test('marks changes in the file tree, and shows history, commits, branches and blame', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'escritoire-e2e-')))
  const project = join(root, 'project')
  await mkdir(join(project, 'src'), { recursive: true })
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: project })
  git('init', '-q', '-b', 'main')
  await writeFile(join(project, 'src', 'app.js'), 'const a = 1\nconst b = 2\n')
  git('add', '.')
  git('commit', '-qm', 'First commit')
  git('tag', 'v1')
  git('switch', '-qc', 'feature')
  await writeFile(join(project, 'feature.txt'), 'feature\n')
  git('add', '.')
  git('commit', '-qm', 'Feature work')
  git('switch', '-q', 'main')
  await writeFile(join(project, 'src', 'app.js'), 'const a = 1\nconst b = 3\n')
  await writeFile(join(project, 'notes.md'), 'notes\n')

  const { page, close } = await launchApp(join(root, 'data'))
  await page.keyboard.press(`${modifier}+Shift+p`)
  await page.getByRole('combobox').pressSequentially(`${project}/`)
  await page.getByRole('option', { name: `Open ${project}/` }).click()

  const tree = page.getByRole('tree', { name: 'Files' })
  await expect(tree.getByRole('treeitem', { name: 'src' })).toHaveAttribute('title', /has changes/)
  await expect(tree.getByRole('treeitem', { name: 'notes.md' })).toHaveAttribute('title', /untracked/)
  await tree.getByRole('treeitem', { name: 'src' }).click()
  await expect(tree.getByRole('treeitem', { name: 'app.js' })).toHaveAttribute('title', /modified/)

  // Lines changed since the last commit are marked in the gutter and beside the scrollbar.
  await tree.getByRole('treeitem', { name: 'app.js' }).click()
  await expect(page.locator('.cm-change-gutter .cm-change-modified:visible')).toHaveCount(1)
  await expect(page.locator('.cm-change-scrollbar .cm-change-modified:visible')).toHaveCount(1)
  await page.locator('.cm-change-gutter .cm-change-modified:visible').hover()
  const hunk = page.locator('.cm-change-hunk')
  await expect(hunk.locator('.cm-change-hunk-removed')).toHaveText('const b = 2')
  await expect(hunk.locator('.cm-change-hunk-added')).toHaveText('const b = 3')
  await page.locator('.cm-content:visible').click()
  await page.keyboard.press(`${modifier}+Home`)
  // One transaction, so one undo removes it.
  await page.keyboard.insertText('// new\n')
  await expect(page.locator('.cm-change-gutter .cm-change-added:visible')).toHaveCount(1)
  await page.screenshot({ path: 'test-results/git-change-markers.png' })
  await page.keyboard.press(`${modifier}+z`)

  // Blame, from the editor's context menu.
  await page.locator('.cm-content:visible').click({ button: 'right' })
  await page.getByRole('menuitemcheckbox', { name: 'Git blame' }).click()
  // The changed line isn't committed, so only the first is attributed.
  await expect(page.locator('.cm-blame:visible')).toHaveCount(1)
  await expect(page.locator('.cm-blame:visible')).toContainText('Test')
  await page.screenshot({ path: 'test-results/git-blame.png' })
  await page.locator('.cm-blame:visible').click()
  await expect(page.getByRole('heading', { name: 'First commit' })).toBeVisible()

  await page.getByRole('button', { name: /main.*2 files changed/ }).click()
  const history = page.getByRole('region', { name: 'History' })
  await expect(history.getByRole('button', { name: /Feature work/ })).toBeVisible()
  await expect(history.getByTitle('Tag v1')).toBeVisible()
  await expect(history.getByTitle('Branch main (checked out)')).toBeVisible()
  await page.screenshot({ path: 'test-results/git-history.png' })

  // A commit lists its files, which open their diffs.
  await history.getByRole('button', { name: /Feature work/ }).click()
  await page.getByRole('region', { name: 'Files' }).getByRole('button', { name: /feature\.txt/ }).click()
  await expect(page.locator('.cm-content:visible')).toContainText('feature')
  await expect(page.getByText(/^In [0-9a-f]{7}$/)).toBeVisible()

  // Switching branch carries the uncommitted change along.
  await page.getByRole('tab', { name: 'Git' }).click()
  await page.getByTitle('Switch branch').click()
  await page.getByRole('menuitem', { name: 'feature' }).click()
  await expect(page.getByRole('button', { name: /feature.*2 files changed/ })).toBeVisible()
  await expect(tree.getByRole('treeitem', { name: 'feature.txt' })).toBeVisible()

  // A failed switch explains itself.
  await page.getByTitle('Switch branch').click()
  git('branch', '-D', 'main')
  await page.getByRole('menuitem', { name: 'main' }).click()
  await expect(page.getByRole('alert')).toContainText('main')

  await close()
  await rm(root, { recursive: true, force: true })
})

test('reverts a change from the editor, and a file from the tree or its tab', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'escritoire-e2e-')))
  const project = join(root, 'project')
  await mkdir(project)
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: project })
  git('init', '-q', '-b', 'main')
  await writeFile(join(project, 'app.js'), 'one\ntwo\nthree\n')
  await writeFile(join(project, 'lib.js'), 'committed\n')
  git('add', '.')
  git('commit', '-qm', 'First commit')
  await writeFile(join(project, 'app.js'), 'one\nTWO\nthree\nfour\n')
  await writeFile(join(project, 'lib.js'), 'changed\n')
  await writeFile(join(project, 'new.js'), 'never committed\n')

  const { app, page, close } = await launchApp(join(root, 'data'))
  // The real trash is out of bounds.
  await app.evaluate(({ shell }, projectPath) => {
    shell.trashItem = async (path) => {
      const { rename } = process.getBuiltinModule('node:fs/promises')!
      await rename(path, projectPath + '/../trashed')
    }
  }, project)
  page.on('dialog', (dialog) => void dialog.accept())
  await page.keyboard.press(`${modifier}+Shift+p`)
  await page.getByRole('combobox').pressSequentially(`${project}/`)
  await page.getByRole('option', { name: `Open ${project}/` }).click()
  const tree = page.getByRole('tree')

  // One change, undone in the editor, leaves the others.
  await tree.getByRole('treeitem', { name: 'app.js' }).click()
  const editor = page.locator('.cm-content:visible')
  await expect(editor).toContainText('TWO')
  // Offered once the committed text has loaded, as the change's marker is.
  await expect(page.locator('.cm-change-gutter .cm-change-modified:visible')).toHaveCount(1)
  await editor.getByText('TWO').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Revert change' }).click()
  await expect(editor).toContainText('two')
  await expect(editor).toContainText('four')
  await editor.getByText('one').click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Copy relative path' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Revert change' })).toHaveCount(0)
  await page.keyboard.press('Escape')

  // The whole file from its tab, which follows it back.
  await page.getByRole('tab', { name: 'app.js' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Revert changes…' }).click()
  await expect(editor).not.toContainText('four')
  await expect.poll(() => execFileSync('git', ['status', '--porcelain', 'app.js'], { cwd: project }).toString()).toBe('')

  // From the tree; a file never committed goes to the trash.
  await tree.getByRole('treeitem', { name: 'lib.js' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Revert changes…' }).click()
  await expect.poll(() => execFileSync('git', ['status', '--porcelain', 'lib.js'], { cwd: project }).toString()).toBe('')
  await tree.getByRole('treeitem', { name: 'new.js' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Revert changes…' }).click()
  await expect(tree.getByRole('treeitem', { name: 'new.js' })).toHaveCount(0)

  await close()
  await rm(root, { recursive: true, force: true })
})
