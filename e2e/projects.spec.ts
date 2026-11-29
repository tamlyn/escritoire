import { mkdir, mkdtemp, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { currentProject, launchApp } from './app'

const modifier = process.platform === 'darwin' ? 'Meta' : 'Control'

test('opens projects, keeps tabs per project, and restores them after restart', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'escritoire-e2e-')))
  const dataDir = join(root, 'data')
  await mkdir(join(root, 'alpha'))
  await mkdir(join(root, 'beta'))

  let { app, page, close } = await launchApp(dataDir)
  expect(await app.evaluate(({ app }) => app.getPath('userData'))).toBe(dataDir)

  async function openProject(name: string) {
    await page.keyboard.press(`${modifier}+Shift+p`)
    await page.getByRole('combobox').pressSequentially(`${root}/${name}/`)
    await page.getByRole('option', { name: `Open ${root}/${name}/` }).click()
    await expect(currentProject(page)).toHaveText(name)
    await page.locator('[data-workspace]').waitFor()
  }

  await openProject('alpha')
  await page.keyboard.press(`${modifier}+t`)
  await page.keyboard.press(`${modifier}+t`)
  await expect(page.getByRole('tab')).toHaveCount(2)

  await openProject('beta')
  await expect(page.getByRole('tab')).toHaveCount(0)

  await page.keyboard.press(`${modifier}+Shift+p`)
  await page.getByRole('option', { name: /^alpha/ }).click()
  await expect(currentProject(page)).toHaveText('alpha')
  await expect(page.getByRole('tab')).toHaveCount(2)

  await close()
  ;({ page, close } = await launchApp(dataDir))
  await expect(currentProject(page)).toHaveText('alpha')
  await expect(page.getByRole('tab')).toHaveCount(2)
  await page.screenshot({ path: 'test-results/projects.png' })

  await close()
  await rm(root, { recursive: true, force: true })
})

test('completes the path still listed after typing narrows the completions', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'escritoire-e2e-')))
  await mkdir(join(root, 'hardware'))
  await mkdir(join(root, 'hmrc'))
  await mkdir(join(root, 'hustle'))

  const { page, close } = await launchApp()
  await page.keyboard.press(`${modifier}+Shift+p`)
  const input = page.getByRole('combobox')
  await input.pressSequentially(`${root}/h`)
  await expect(page.getByRole('option', { name: `${root}/hardware` })).toHaveAttribute('aria-selected', 'true')

  await input.fill(`${root}/hm`)
  await expect(page.getByRole('option')).toHaveText([`${root}/hmrc`, `Create folder ${root}/hm`])
  await expect(page.getByRole('option', { name: `${root}/hmrc` })).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Tab')
  await expect(input).toHaveValue(`${root}/hmrc/`)

  await close()
  await rm(root, { recursive: true, force: true })
})

test('creates a folder that does not exist yet and opens it as a project', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'escritoire-e2e-')))
  await mkdir(join(root, 'app-old'))

  const { page, close } = await launchApp(join(root, 'data'))
  await page.keyboard.press(`${modifier}+Shift+p`)
  const input = page.getByRole('combobox')
  await input.pressSequentially(`${root}/app-old`)
  await expect(page.getByRole('option', { name: `${root}/app-old` })).toBeVisible()
  await expect(page.getByRole('option', { name: /Create folder/ })).toHaveCount(0)

  // Offered even though an existing folder starts with the name.
  await input.fill(`${root}/app`)
  await page.getByRole('option', { name: `Create folder ${root}/app` }).click()
  await expect(currentProject(page)).toHaveText('app')
  expect((await stat(join(root, 'app'))).isDirectory()).toBe(true)

  await close()
  await rm(root, { recursive: true, force: true })
})

test("shows other projects' processes in the projects menu", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'escritoire-e2e-')))
  await mkdir(join(root, 'alpha'))
  await mkdir(join(root, 'beta'))
  await writeFile(join(root, 'alpha', 'package.json'), JSON.stringify({ scripts: { boom: 'exit 2' } }, null, 2))
  await writeFile(join(root, 'alpha', 'package-lock.json'), '{}')

  const { page, close } = await launchApp()
  async function openProject(name: string) {
    await page.keyboard.press(`${modifier}+Shift+p`)
    await page.getByRole('combobox').pressSequentially(`${root}/${name}/`)
    await page.getByRole('option', { name: `Open ${root}/${name}/` }).click()
    await expect(currentProject(page)).toHaveText(name)
  }

  await openProject('alpha')
  await page.getByRole('tree').getByRole('treeitem', { name: 'package.json' }).click()
  await page.getByTitle('Run boom').click()
  await expect(page.getByRole('tab', { name: 'npm run boom' }).getByLabel('Failed')).toBeVisible()
  await openProject('beta')

  await page.keyboard.press(`${modifier}+Shift+p`)
  await expect(page.getByRole('option', { name: /^alpha/ }).getByLabel('1 crashed')).toBeVisible()
  await expect(page.getByRole('option', { name: /^beta/ })).toContainText('current')
  await page.screenshot({ path: 'test-results/projects-activity.png' })

  await close()
  await rm(root, { recursive: true, force: true })
})

test('switches projects from their tiles and the projects menu, and opens a folder from the system picker', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'escritoire-e2e-')))
  for (const name of ['alpha', 'beta', 'gamma']) await mkdir(join(root, name))

  const { app, page, close } = await launchApp()
  const banner = page.getByRole('banner')
  async function openProject(name: string) {
    await page.keyboard.press(`${modifier}+Shift+p`)
    await page.getByRole('combobox').pressSequentially(`${root}/${name}/`)
    await page.getByRole('option', { name: `Open ${root}/${name}/` }).click()
    await expect(currentProject(page)).toHaveText(name)
  }

  await openProject('alpha')
  await openProject('beta')
  await banner.getByRole('button', { name: 'alpha' }).click()
  await expect(currentProject(page)).toHaveText('alpha')
  // Tiles stay in the order the projects were opened.
  await expect(banner.locator('[data-id]:visible')).toHaveText(['alpha', 'beta'])

  await banner.getByRole('button', { name: 'beta' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Close project' }).click()
  await expect(banner.getByRole('button', { name: 'beta' })).toHaveCount(0)

  await page.getByRole('button', { name: 'Projects' }).click()
  await expect(page.getByRole('option', { name: /^alpha.*current$/ })).toBeVisible()
  await page.getByRole('option', { name: /^beta/ }).click()
  await expect(currentProject(page)).toHaveText('beta')

  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
  }, join(root, 'gamma'))
  await page.getByRole('button', { name: 'Projects' }).click()
  await page.getByRole('option', { name: /Open folder/ }).click()
  await expect(currentProject(page)).toHaveText('gamma')

  // A folder that can't be opened says why in the projects menu.
  await writeFile(join(root, 'notes.txt'), '')
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
  }, join(root, 'notes.txt'))
  await page.getByRole('button', { name: 'Projects' }).click()
  await page.getByRole('option', { name: /Open folder/ }).click()
  await expect(page.getByText(`Not a directory: ${join(root, 'notes.txt')}`)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(currentProject(page)).toHaveText('gamma')

  // Typing shows the search box and filters the projects, whatever the case.
  await page.keyboard.press(`${modifier}+Shift+p`)
  await expect(page.getByPlaceholder('Filter projects, or type a path…')).not.toBeInViewport()
  await page.keyboard.type('Alpha')
  await expect(page.getByPlaceholder('Filter projects, or type a path…')).toBeInViewport()
  await expect(page.getByRole('option').first()).toContainText('alpha')
  await page.keyboard.press('Enter')
  await expect(currentProject(page)).toHaveText('alpha')

  // Each time the menu opens, its first row is highlighted.
  await page.keyboard.press(`${modifier}+Shift+p`)
  await page.keyboard.press('End')
  await page.keyboard.press('Escape')
  await page.keyboard.press(`${modifier}+Shift+p`)
  await expect(page.getByRole('option').first()).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Escape')

  // Too narrow for every tile, the least recently active goes.
  await page.setViewportSize({ width: 300, height: 600 })
  await expect(banner.locator('[data-id]:visible')).toHaveText(['alpha', 'gamma'])

  await close()
  await rm(root, { recursive: true, force: true })
})
