import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { launchApp } from './app'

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
  await page.getByRole('combobox').fill(`${project}/`)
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

test('creates scratch and named files, and renames them', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'escritoire-e2e-')))
  const project = join(root, 'project')
  await mkdir(join(project, 'notes'), { recursive: true })
  await writeFile(join(project, 'notes', 'auth.md'), '# Auth\n')

  const { page, close } = await launchApp(join(root, 'data'))
  await page.keyboard.press(`${modifier}+Shift+p`)
  await page.getByRole('combobox').fill(`${project}/`)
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
  await page.getByRole('combobox').fill(`${project}/`)
  await page.getByRole('option', { name: `Open ${project}/` }).click()
  await page.locator('[data-workspace]').waitFor()

  await page.keyboard.press(`${modifier}+Shift+p`)
  // The dot keeps the project's random temp path from matching and taking the highlight.
  await page.getByRole('combobox').fill('srvrt.ts')
  await expect(page.getByRole('group', { name: 'Files' }).getByRole('option')).toHaveText(['src/server/routes.ts'])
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
  await page.getByRole('combobox').fill(`${project}/`)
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
  await page.getByRole('combobox').fill(`${project}/`)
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
