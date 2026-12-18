import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { openProject } from './agent'
import { currentProject, launchApp } from './app'

const modifier = process.platform === 'darwin' ? 'Meta' : 'Control'

test('browses, edits and autosaves files, and shows changes made on disk', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'escritoire-e2e-')))
  const dataDir = join(root, 'data')
  const project = join(root, 'project')
  await mkdir(join(project, 'config'), { recursive: true })
  await writeFile(join(project, 'config', 'app.json'), '{\n  "port": 3000\n}\n')
  await writeFile(join(project, 'README.md'), '# Hello\n')

  let { page, close } = await launchApp(dataDir)
  await page.keyboard.press(`${modifier}+Shift+p`)
  await page.getByRole('combobox').pressSequentially(`${project}/`)
  await page.getByRole('option', { name: `Open ${project}/` }).click()

  const tree = page.getByRole('tree', { name: 'Files' })
  await expect(tree.getByRole('treeitem')).toHaveText(['config', 'README.md'])
  await tree.getByRole('treeitem', { name: 'config' }).click()
  await tree.getByRole('treeitem', { name: 'app.json' }).click()
  await expect(page.getByRole('tab', { name: 'app.json' })).toBeVisible()

  const editor = page.locator('.cm-content:visible')
  await expect(editor).toContainText('"port": 3000')

  // Autosave.
  await editor.click()
  await page.keyboard.press(`${modifier}+End`)
  await page.keyboard.type('// edited')
  await expect.poll(() => readFile(join(project, 'config', 'app.json'), 'utf8')).toContain('// edited')

  // A change on disk, as an agent would make, updates the editor.
  await page.locator('[role=tree]').click()
  await writeFile(join(project, 'config', 'app.json'), '{\n  "port": 4000\n}\n')
  await expect(editor).toContainText('"port": 4000')

  // New files appear in the tree.
  await writeFile(join(project, 'config', 'new.yaml'), 'a: 1\n')
  await expect(tree.getByRole('treeitem', { name: 'new.yaml' })).toBeVisible()
  await page.screenshot({ path: 'test-results/files.png' })

  // Windows line endings survive an edit.
  await writeFile(join(project, 'windows.ini'), 'a=1\r\nb=2\r\n')
  await tree.getByRole('treeitem', { name: 'windows.ini' }).click()
  await page.locator('.cm-content:visible').click()
  await page.keyboard.press(`${modifier}+End`)
  await page.keyboard.type('c=3')
  await expect.poll(() => readFile(join(project, 'windows.ini'), 'utf8')).toBe('a=1\r\nb=2\r\nc=3')

  // A failed save is shown, not lost.
  await chmod(join(project, 'windows.ini'), 0o444)
  await page.keyboard.type('\nd=4')
  await expect(page.getByRole('alert')).toContainText("Couldn't save")
  await chmod(join(project, 'windows.ini'), 0o644)
  await page.keyboard.type('\ne=5')
  await expect(page.getByRole('alert')).toBeHidden()
  await expect.poll(() => readFile(join(project, 'windows.ini'), 'utf8')).toBe('a=1\r\nb=2\r\nc=3\r\nd=4\r\ne=5')
  await page.getByRole('tab', { name: 'app.json' }).click()
  await page.locator('.cm-content:visible').getByText('"port": 4000').click()
  // The cursor is saved in the layout once it has settled.
  await page.waitForTimeout(2000)

  // The file tab, its cursor and expanded directories come back after a restart.
  await close()
  ;({ page, close } = await launchApp(dataDir))
  await expect(page.locator('.cm-content:visible')).toContainText('"port": 4000')
  await expect(page.locator('.cm-activeLine:visible')).toHaveText('  "port": 4000')
  await expect(page.getByRole('tree').getByRole('treeitem', { name: 'app.json' })).toBeVisible()

  await close()
  await rm(root, { recursive: true, force: true })
})

test('keeps a file open, and stays in its project, while its edit cannot be saved', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'escritoire-e2e-')))
  const project = join(root, 'project')
  const other = join(root, 'other')
  await mkdir(project)
  await mkdir(other)
  const file = join(project, 'notes.txt')
  await writeFile(file, 'a\n')

  const { page, close } = await launchApp(join(root, 'data'))
  await openProject(page, other)
  await openProject(page, project)
  await page.getByRole('tree', { name: 'Files' }).getByRole('treeitem', { name: 'notes.txt' }).click()
  const tab = page.getByRole('tab', { name: 'notes.txt' })
  await page.locator('.cm-content:visible').click()
  await page.keyboard.press(`${modifier}+End`)

  await chmod(file, 0o444)
  await page.keyboard.type('b')
  await tab.hover()
  await tab.getByRole('button', { name: /^Close/ }).click()
  await expect(page.getByRole('alert')).toContainText("Couldn't save")
  await expect(tab).toBeVisible()

  await page.getByRole('banner').getByRole('button', { name: 'other' }).click()
  await expect(currentProject(page)).toHaveText('project')
  await expect(tab).toBeVisible()

  await chmod(file, 0o644)
  await tab.hover()
  await tab.getByRole('button', { name: /^Close/ }).click()
  await expect(tab).toBeHidden()
  expect(await readFile(file, 'utf8')).toBe('a\nb')

  await close()
  await rm(root, { recursive: true, force: true })
})

test('creates scratch and named files, and renames them', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'escritoire-e2e-')))
  const project = join(root, 'project')
  await mkdir(join(project, 'notes'), { recursive: true })
  await writeFile(join(project, 'notes', 'auth.md'), '# Auth\n')

  const { page, close } = await launchApp(join(root, 'data'))
  await page.keyboard.press(`${modifier}+Shift+p`)
  await page.getByRole('combobox').pressSequentially(`${project}/`)
  await page.getByRole('option', { name: `Open ${project}/` }).click()
  const tree = page.getByRole('tree', { name: 'Files' })
  await expect(tree.getByRole('treeitem', { name: 'notes' })).toBeVisible()

  // A bare extension makes a scratch file.
  await page.keyboard.press(`${modifier}+n`)
  const input = page.getByRole('textbox', { name: 'Path' })
  await input.fill('.sql')
  await expect(page.getByRole('dialog')).toContainText('Creates a scratch .sql file')
  await input.press('Enter')
  await expect(page.getByRole('tab', { name: /^\d{4}-\d\d-\d\d-\d{4}\.sql/ })).toBeVisible()
  expect(await readdir(join(project, '.scratch'))).toEqual([expect.stringMatching(/\.sql$/)])

  // From the tree, in the clicked directory, with the directories it needs.
  await tree.getByRole('treeitem', { name: 'notes' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'New file…' }).click()
  await expect(input).toHaveValue('notes/')
  await expect(input).toBeFocused()
  await page.keyboard.type('deep/todo.md')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('tab', { name: 'todo.md' })).toBeVisible()
  expect(await readFile(join(project, 'notes', 'deep', 'todo.md'), 'utf8')).toBe('')

  // A folder, shown expanded so it can be seen however deep it is.
  await tree.getByRole('treeitem', { name: 'notes' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'New folder…' }).click()
  await expect(input).toHaveValue('notes/')
  await page.keyboard.type('drafts/old/')
  await page.keyboard.press('Enter')
  await expect(tree.getByRole('treeitem', { name: 'old' })).toBeVisible()
  expect((await stat(join(project, 'notes', 'drafts', 'old'))).isDirectory()).toBe(true)
  await tree.getByRole('treeitem', { name: 'notes' }).click()

  // Renaming selects the name, and its open tab follows it.
  await tree.getByRole('treeitem', { name: 'notes' }).click()
  await tree.getByRole('treeitem', { name: 'auth.md' }).click()
  await expect(page.getByRole('tab', { name: 'auth.md' })).toBeVisible()
  await tree.getByRole('treeitem', { name: 'auth.md' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Rename…' }).click()
  await expect(input).toBeFocused()
  await page.keyboard.type('login')
  await expect(input).toHaveValue('notes/login.md')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('tab', { name: 'login.md' })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'auth.md' })).toBeHidden()
  await expect(page.locator('.cm-content:visible')).toContainText('# Auth')
  expect(await readFile(join(project, 'notes', 'login.md'), 'utf8')).toBe('# Auth\n')
  await page.screenshot({ path: 'test-results/new-files.png' })

  await close()
  await rm(root, { recursive: true, force: true })
})

test('opens files from the switcher and copies their paths', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'escritoire-e2e-')))
  const dataDir = join(root, 'data')
  const project = join(root, 'project')
  await mkdir(join(project, 'src', 'server'), { recursive: true })
  await writeFile(join(project, 'src', 'server', 'routes.ts'), 'export const routes = []\n')
  await writeFile(join(project, 'README.md'), '# Hello\n')

  const { app, page, close } = await launchApp(dataDir)
  const readClipboard = () => app.evaluate(({ clipboard }) => clipboard.readText())
  await page.keyboard.press(`${modifier}+Shift+p`)
  await page.getByRole('combobox').pressSequentially(`${project}/`)
  await page.getByRole('option', { name: `Open ${project}/` }).click()
  await page.locator('[data-workspace]').waitFor()

  await page.keyboard.press(`${modifier}+Shift+o`)
  await page.getByRole('combobox').fill('srvrt.ts')
  await expect(page.getByRole('option')).toHaveText(['src/server/routes.ts'])
  await page.screenshot({ path: 'test-results/open-file.png' })
  await page.keyboard.press('Enter')

  await expect(page.getByRole('tab', { name: 'routes.ts' })).toBeVisible()
  await expect(page.locator('.cm-content:visible')).toContainText('export const routes')

  // A full path opens a file outside the project.
  await writeFile(join(root, 'notes.txt'), 'outside the project\n')
  await page.keyboard.press(`${modifier}+Shift+o`)
  await page.getByRole('combobox').fill(join(root, 'notes.txt'))
  await page.keyboard.press('Enter')
  await expect(page.getByRole('tab', { name: 'notes.txt' })).toBeVisible()
  await expect(page.locator('.cm-content:visible')).toContainText('outside the project')
  // It has no path relative to the project.
  await page.locator('.cm-content:visible').click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Copy relative path' })).toBeHidden()
  await page.getByRole('menuitem', { name: 'Copy absolute path' }).click()
  await expect.poll(readClipboard).toBe(join(root, 'notes.txt'))

  // A full path inside the project finds the tab already open for it.
  await page.keyboard.press(`${modifier}+Shift+o`)
  await page.getByRole('combobox').fill(join(project, 'src', 'server', 'routes.ts'))
  await page.keyboard.press('Enter')
  await expect(page.getByRole('tab', { name: 'routes.ts' })).toHaveCount(1)
  await expect(page.locator('.cm-content:visible')).toContainText('export const routes')

  // Paths are copied from the editor and the tree.
  await page.locator('.cm-content:visible').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Copy relative path' }).click()
  await expect.poll(readClipboard).toBe('src/server/routes.ts')
  await page.getByRole('tree').getByRole('treeitem', { name: 'README.md' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Copy absolute path' }).click()
  await expect.poll(readClipboard).toBe(join(project, 'README.md'))
  await page.getByRole('tab', { name: 'routes.ts' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Copy relative path' }).click()
  await expect.poll(readClipboard).toBe('src/server/routes.ts')

  // Its folders are collapsed, so showing it in the tree expands them.
  await page.getByRole('tab', { name: 'routes.ts' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Show in file tree' }).click()
  await expect(page.getByRole('tree').getByRole('treeitem', { name: 'routes.ts' })).toBeFocused()
  // A file outside the project isn't in the tree.
  await page.getByRole('tab', { name: 'notes.txt' }).click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Copy absolute path' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Show in file tree' })).toBeHidden()
  await page.keyboard.press('Escape')

  await close()
  await rm(root, { recursive: true, force: true })
})

test('closes the selected tab with the close shortcut', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'escritoire-e2e-')))
  const dataDir = join(root, 'data')
  const project = join(root, 'project')
  await mkdir(project, { recursive: true })
  await writeFile(join(project, 'a.md'), '# A\n')
  await writeFile(join(project, 'b.md'), '# B\n')

  const { page, close } = await launchApp(dataDir)
  await page.keyboard.press(`${modifier}+Shift+p`)
  await page.getByRole('combobox').pressSequentially(`${project}/`)
  await page.getByRole('option', { name: `Open ${project}/` }).click()

  const tree = page.getByRole('tree', { name: 'Files' })
  await tree.getByRole('treeitem', { name: 'a.md' }).click()
  await tree.getByRole('treeitem', { name: 'b.md' }).click()
  await expect(page.getByRole('tab', { name: 'b.md' })).toBeVisible()

  await page.locator('.cm-content:visible').click()
  await page.keyboard.press(`${modifier}+w`)
  await expect(page.getByRole('tab', { name: 'b.md' })).toBeHidden()
  await expect(page.getByRole('tab', { name: 'a.md' })).toBeVisible()

  await close()
  await rm(root, { recursive: true, force: true })
})

test('shows images and PDFs', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'escritoire-e2e-')))
  const project = join(root, 'project')
  await mkdir(project)
  await writeFile(join(project, 'icon.png'), await readFile('src/renderer/src/assets/icon.png'))
  await writeFile(join(project, 'doc.pdf'), minimalPdf('Hello PDF'))

  const { page, close } = await launchApp(join(root, 'data'))
  await page.keyboard.press(`${modifier}+Shift+p`)
  await page.getByRole('combobox').pressSequentially(`${project}/`)
  await page.getByRole('option', { name: `Open ${project}/` }).click()

  const tree = page.getByRole('tree', { name: 'Files' })
  await tree.getByRole('treeitem', { name: 'icon.png' }).click()
  const image = page.getByRole('img', { name: 'icon.png' })
  await expect(image).toBeVisible()
  expect(await image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)

  await tree.getByRole('treeitem', { name: 'doc.pdf' }).click()
  await expect(page.locator('iframe[title="doc.pdf"]')).toBeVisible()

  await close()
  await rm(root, { recursive: true, force: true })
})

test('refreshes the file tree after IDE and terminal mutations and opens a nested folder in Finder', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'escritoire-e2e-')))
  const project = join(root, 'project')
  await mkdir(join(project, 'node_modules', 'nested'), { recursive: true })
  await mkdir(join(project, 'notes'))
  const { app, page, close } = await launchApp(join(root, 'data'))
  try {
    await test.step('Stub the operating system actions', () => app.evaluate(({ shell }, projectPath) => {
      shell.trashItem = async (path) => {
        const { rename } = process.getBuiltinModule('node:fs/promises')!
        await rename(path, projectPath + '/trashed')
      }
      shell.openPath = async (path) => {
        Object.assign(globalThis, { openedFolder: path })
        return ''
      }
    }, project))
    await test.step('Open the project and expand the nested folder', async () => {
      await openProject(page, project)
      await page.getByRole('treeitem', { name: 'node_modules', exact: true }).click()
      await page.getByRole('treeitem', { name: 'nested', exact: true }).click()
    })
    const tree = page.getByRole('tree')
    const entry = (name: string) => tree.getByRole('treeitem', { name, exact: true })

    if (process.platform === 'darwin') await test.step('Open the selected folder in Finder', async () => {
      await entry('nested').click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'Open in Finder' }).click()
      await expect.poll(() => app.evaluate(() => Reflect.get(globalThis, 'openedFolder'))).toBe(join(project, 'node_modules', 'nested'))
    })

    // IDE mutations also refresh expanded folders excluded by the native watcher.
    await test.step('Create, rename and trash a file in an unwatched folder', async () => {
      await entry('nested').click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'New file…' }).click()
      await page.getByRole('textbox', { name: 'Path' }).fill('node_modules/nested/original.txt')
      await page.getByRole('button', { name: 'Create' }).click()
      await expect(entry('original.txt')).toBeVisible()
      await entry('original.txt').click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'Rename…' }).click()
      await page.getByRole('textbox', { name: 'Path' }).fill('node_modules/nested/renamed.txt')
      await page.getByRole('button', { name: 'Rename', exact: true }).click()
      await expect(entry('original.txt')).toHaveCount(0)
      await expect(entry('renamed.txt')).toBeVisible()
      await entry('renamed.txt').click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'Move to Trash' }).click()
      await expect(entry('renamed.txt')).toHaveCount(0)
    })

    // What the watcher misses is caught when the window is focused, or on asking.
    await test.step('Refresh a change made outside the IDE in an unwatched folder', async () => {
      await writeFile(join(project, 'node_modules', 'nested', 'outside.txt'), '')
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await expect(entry('outside.txt')).toBeVisible()
      await rm(join(project, 'node_modules', 'nested', 'outside.txt'))
      await page.keyboard.press(`${modifier}+Shift+a`)
      await page.getByPlaceholder('Search actions…').fill('Refresh files')
      await page.keyboard.press('Enter')
      await expect(entry('outside.txt')).toHaveCount(0)
    })

    await test.step('Create, rename and remove a file from a terminal', async () => {
      await entry('notes').click()
      await page.keyboard.press(`${modifier}+t`)
      await page.getByRole('button', { name: 'New terminal' }).click()
      await page.locator('.xterm:visible').click()
      await page.keyboard.type('touch notes/shell.txt\n')
      await expect(entry('shell.txt')).toBeVisible()
      await page.keyboard.type('mv notes/shell.txt notes/moved.txt\n')
      await expect(entry('shell.txt')).toHaveCount(0)
      await expect(entry('moved.txt')).toBeVisible()
      await page.keyboard.type('rm notes/moved.txt\n')
      await expect(entry('moved.txt')).toHaveCount(0)
    })
  } finally {
    await close()
    await rm(root, { recursive: true, force: true })
  }
})

test('focuses a new editor and supports Tab completion, indentation, moving and wrapping lines', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'escritoire-e2e-')))
  const project = join(root, 'project')
  await mkdir(project)
  const { page, close } = await launchApp(join(root, 'data'))
  try {
    await openProject(page, project)
    await page.keyboard.press(`${modifier}+n`)
    await page.getByRole('textbox', { name: 'Path' }).fill('test.js')
    await page.getByRole('button', { name: 'Create' }).click()
    const editor = page.locator('.cm-content:visible')
    await expect(editor).toBeFocused()
    await page.keyboard.type('con')
    await page.keyboard.press('Control+Space')
    const suggestion = page.locator('.cm-tooltip-autocomplete').getByRole('option', { name: 'const', exact: true })
    await expect(suggestion).toHaveAttribute('aria-selected', 'true')
    // CodeMirror guards against keystrokes that began just before the tooltip appeared.
    await page.waitForTimeout(100)
    await page.keyboard.press('Tab')
    await expect(editor).toHaveText('const')
    await expect(page.locator('.cm-tooltip-autocomplete')).toBeHidden()
    await page.keyboard.press('Tab')
    await expect.poll(() => readFile(join(project, 'test.js'), 'utf8')).toBe('  const')
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('second')
    await page.keyboard.press('Alt+ArrowUp')
    await expect(editor.locator('.cm-line').first()).toHaveText('second')
    await page.keyboard.press('Alt+ArrowDown')
    await expect(editor.locator('.cm-line').last()).toHaveText('second')

    await page.setViewportSize({ width: 620, height: 500 })
    const content = 'word '.repeat(80).trim()
    await writeFile(join(project, 'long.txt'), content)
    await page.getByRole('treeitem', { name: 'long.txt' }).click()
    const line = editor.locator('.cm-line').first()
    await expect(line).toHaveText(content)
    expect(await line.evaluate((element) => element.getBoundingClientRect().height / parseFloat(getComputedStyle(element).lineHeight))).toBeGreaterThan(1)
    expect(await readFile(join(project, 'long.txt'), 'utf8')).toBe(content)
  } finally {
    await close()
    await rm(root, { recursive: true, force: true })
  }
})

// Dropping from the tree copies the workspace library's own hit areas, using its
// undocumented DOM attributes, so this covers each kind of target in case an upgrade changes them.
test('drops a tree file between tabs and into a split like an open tab', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'escritoire-e2e-')))
  const project = join(root, 'project')
  await mkdir(project)
  for (const path of ['a.txt', 'b.txt', 'c.txt', 'd.txt', 'e.txt', 'f.txt']) await writeFile(join(project, path), path)
  const { page, close } = await launchApp(join(root, 'data'))
  try {
    await openProject(page, project)
    const entry = (name: string) => page.getByRole('treeitem', { name })
    const tab = (name: string) => page.getByRole('tab', { name })
    const tabLabels = () => page.getByRole('tab').allTextContents()
    await entry('a.txt').click()
    await entry('c.txt').click()
    await entry('b.txt').dragTo(tab('c.txt'), { targetPosition: { x: 3, y: 15 } })
    await expect.poll(tabLabels).toEqual(['a.txt', 'b.txt', 'c.txt'])
    await expect(tab('b.txt')).toHaveAttribute('aria-selected', 'true')

    const panels = page.locator('[data-tab-panels]:visible')
    const area = (await panels.boundingBox())!
    const splitTarget = { x: Math.floor(area.width * 0.86), y: Math.floor(area.height / 2) }
    await entry('d.txt').dragTo(panels, { targetPosition: splitTarget })
    await expect(panels).toHaveCount(2)
    const right = page.getByRole('tablist').last()
    await expect(right.getByRole('tab')).toHaveText(['d.txt'])
    const left = (await panels.first().boundingBox())!
    const openTab = (await tab('c.txt').boundingBox())!
    await page.mouse.move(openTab.x + 10, openTab.y + 12)
    await page.mouse.down()
    await page.mouse.move(left.x + left.width * 0.86, left.y + left.height / 2, { steps: 15 })
    await page.mouse.up()
    await expect(panels).toHaveCount(3)
    await expect.poll(tabLabels).toEqual(['a.txt', 'b.txt', 'c.txt', 'd.txt'])

    const middle = (await panels.first().boundingBox())!
    await entry('e.txt').dragTo(panels.first(), { targetPosition: { x: middle.width / 2, y: middle.height / 2 } })
    await expect(page.getByRole('tablist').first().getByRole('tab')).toHaveText(['a.txt', 'b.txt', 'e.txt'])

    const layout = page.locator('[data-workspace-layout]')
    const whole = (await layout.boundingBox())!
    await entry('f.txt').dragTo(layout, { targetPosition: { x: whole.width / 2, y: whole.height - 4 } })
    await expect(panels).toHaveCount(4)
    const bottom = (await page.locator('[data-tabset-id]', { has: tab('f.txt') }).boundingBox())!
    expect(bottom.width).toBeCloseTo(whole.width, -1)
    expect(bottom.y).toBeGreaterThan(whole.y + whole.height / 2)

    const newTab = page.getByTitle(/^New tab/).first()
    await newTab.dragTo(layout, { targetPosition: { x: 4, y: whole.height / 2 } })
    await expect(panels).toHaveCount(5)
    const leftmost = page.locator('[data-tabset-id]', { has: tab('New tab') })
    await expect(leftmost.getByRole('tab')).toHaveText(['New tab'])
    await expect(leftmost.getByRole('button', { name: 'New Claude session' })).toBeFocused()
  } finally {
    await close()
    await rm(root, { recursive: true, force: true })
  }
})

test('previews Markdown, SVG and quoted CSV while keeping their source available', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'escritoire-e2e-')))
  const project = join(root, 'project')
  await mkdir(project)
  await writeFile(join(project, 'notes.md'), '# Notes\n\n- First\n- Second\n')
  await writeFile(join(project, 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="16"><rect width="24" height="16" fill="red"/></svg>')
  await writeFile(join(project, 'people.csv'), 'Name,Note\r\n"Smith, Jane","first line\nsecond ""quoted"" line"\r\n')
  const { page, close } = await launchApp(join(root, 'data'))
  try {
    await openProject(page, project)
    const preview = page.getByRole('button', { name: 'Preview' })
    const open = (name: string) => page.getByRole('treeitem', { name }).click()

    await open('notes.md')
    await preview.click()
    await expect(page.getByRole('heading', { name: 'Notes' })).toBeVisible()
    await expect(page.getByRole('listitem')).toHaveText(['First', 'Second'])
    await page.getByRole('button', { name: 'Source' }).click()
    const editor = page.locator('.cm-content:visible')
    await expect(editor).toContainText('# Notes')
    await editor.click()
    await page.keyboard.press(`${modifier}+a`)
    await page.keyboard.type('# Updated')
    await preview.click()
    await expect(page.getByRole('heading', { name: 'Updated' })).toBeVisible()

    await open('icon.svg')
    await preview.click()
    const svg = page.getByRole('img', { name: 'icon.svg' })
    await expect.poll(() => svg.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(24)

    await open('people.csv')
    await preview.click()
    const table = page.getByRole('table', { name: 'people.csv' })
    await expect(table.getByRole('row')).toHaveCount(2)
    await expect(table.getByRole('row').last().getByRole('cell')).toHaveText(['Smith, Jane', 'first line second "quoted" line'])
  } finally {
    await close()
    await rm(root, { recursive: true, force: true })
  }
})

function minimalPdf(text: string): string {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 144] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${`BT /F1 24 Tf 20 60 Td (${text}) Tj ET`.length} >>\nstream\nBT /F1 24 Tf 20 60 Td (${text}) Tj ET\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  let pdf = '%PDF-1.4\n'
  const offsets = objects.map((object, i) => {
    const offset = pdf.length
    pdf += `${i + 1} 0 obj\n${object}\nendobj\n`
    return offset
  })
  const xref = pdf.length
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  pdf += offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return pdf
}

test('opens links and shows images relative to a previewed Markdown file', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'escritoire-e2e-')))
  const project = join(root, 'project')
  await mkdir(join(project, 'docs', 'shots'), { recursive: true })
  await writeFile(join(project, 'docs', 'guide.md'), '# Guide\n\nSee the [plan](plan.md).\n\n![Screenshot](shots/icon.png)\n')
  await writeFile(join(project, 'docs', 'plan.md'), '# The plan\n')
  await writeFile(join(project, 'docs', 'shots', 'icon.png'), await readFile('src/renderer/src/assets/icon.png'))
  const { page, close } = await launchApp(join(root, 'data'))
  try {
    await openProject(page, project)
    await page.getByRole('treeitem', { name: 'docs' }).click()
    await page.getByRole('treeitem', { name: 'guide.md' }).click()
    await page.getByRole('button', { name: 'Preview' }).click()

    const image = page.getByRole('img', { name: 'Screenshot' })
    await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBeGreaterThan(0)
    await page.getByRole('link', { name: 'plan' }).click()
    await expect(page.getByRole('tab', { name: 'plan.md' })).toHaveAttribute('aria-selected', 'true')
    await expect(page.locator('.cm-content:visible')).toContainText('# The plan')
  } finally {
    await close()
    await rm(root, { recursive: true, force: true })
  }
})
