import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { launchApp } from './app'

const modifier = process.platform === 'darwin' ? 'Meta' : 'Control'

test('runs a shell in a terminal tab and restores its scrollback after a restart', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'escritoire-e2e-')))
  const dataDir = join(root, 'data')
  const project = join(root, 'project')
  await mkdir(join(project, 'sub'), { recursive: true })

  let { page, close } = await launchApp(dataDir)
  await page.keyboard.press(`${modifier}+Shift+p`)
  await page.getByRole('combobox').pressSequentially(`${project}/`)
  await page.getByRole('option', { name: `Open ${project}/` }).click()

  await expect(page.getByText('to open a tab')).toBeVisible()
  await page.keyboard.press(`${modifier}+t`)
  await page.getByRole('button', { name: 'New terminal' }).click()
  await expect(page.getByRole('tab', { name: 'Terminal' })).toBeVisible()

  let screen = page.locator('.xterm-rows:visible')
  // Input typed before the shell's prompt can be lost while it starts up.
  await expect(screen).toContainText(/\S/)
  // The terminal takes focus when shown.
  await page.keyboard.type('cd sub && echo "answer $((40 + 2))"\n')
  await expect(screen).toContainText('answer 42')

  // Another tab and back: the shell keeps running and the screen is kept.
  await page.keyboard.press(`${modifier}+t`)
  await page.getByRole('tab', { name: 'Terminal' }).click()
  await expect(screen).toContainText('answer 42')
  await page.screenshot({ path: 'test-results/terminal.png' })

  await close()
  ;({ page, close } = await launchApp(dataDir))
  screen = page.locator('.xterm-rows:visible')
  await expect(screen).toContainText('answer 42')
  await expect(screen).toContainText('Restored')
  await page.locator('.xterm:visible').click()
  await page.keyboard.type('pwd\n')
  await expect(screen).toContainText(join(project, 'sub'))

  await close()
  await rm(root, { recursive: true, force: true })
})

test('refits a terminal split into a smaller tabset and follows the system theme', async () => {
  const project = join(await realpath(await mkdtemp(join(tmpdir(), 'escritoire-e2e-'))), 'project')
  await mkdir(project)
  const { page, close } = await launchApp()
  await page.emulateMedia({ colorScheme: 'light' })
  await page.keyboard.press(`${modifier}+Shift+p`)
  await page.getByRole('combobox').pressSequentially(`${project}/`)
  await page.getByRole('option', { name: `Open ${project}/` }).click()
  await expect(page.getByText('to open a tab')).toBeVisible()
  await page.keyboard.press(`${modifier}+t`)
  await page.getByRole('button', { name: 'New terminal' }).click()
  const terminal = page.locator('.xterm:visible')
  await expect(terminal).toBeVisible()
  // Scrollback, and a cursor low down in the full-height terminal.
  await page.keyboard.type('seq 1 100\n')
  await expect(page.locator('.xterm-rows:visible')).toContainText('100')

  // Drag a new tab onto the bottom edge of the terminal's tabset, splitting it.
  await page.keyboard.press(`${modifier}+t`)
  const tab = (await page.getByRole('tab', { name: 'New tab' }).boundingBox())!
  const panels = (await page.locator('[data-tab-panels]').first().boundingBox())!
  await page.mouse.move(tab.x + 20, tab.y + 10)
  await page.mouse.down()
  await page.mouse.move(panels.x + panels.width / 2, panels.y + panels.height / 2, { steps: 10 })
  await page.mouse.move(panels.x + panels.width / 2, panels.y + panels.height - 30, { steps: 10 })
  await page.mouse.up()
  await page.getByRole('tab', { name: 'Terminal' }).click()

  // xterm's own scrollbar keeps its old height unless the terminal refits once rendering resumes.
  await expect(page.getByRole('tab', { name: 'New tab' })).toBeVisible()
  const scrollbar = terminal.locator('.scrollbar.vertical')
  await expect
    .poll(async () => (await scrollbar.boundingBox())!.height - (await terminal.boundingBox())!.height)
    .toBeLessThanOrEqual(0)
  expect((await terminal.boundingBox())!.height).toBeLessThan(panels.height * 0.75)
  // xterm's input textarea stays where the cursor was, below the smaller terminal, and mustn't make the tabset scroll.
  const tabset = page.locator('[data-tab-panels]').first().locator('..')
  expect(await tabset.evaluate((element) => element.scrollHeight - element.clientHeight)).toBe(0)
  // With scrollback, xterm's scrollbar shows without hovering, and is as thin as native ones.
  await page.mouse.move(0, 0)
  const slider = scrollbar.locator('.slider')
  await expect(slider).toBeVisible()
  await expect(scrollbar).toHaveCSS('opacity', '1')
  await expect(slider).toHaveCSS('background-clip', 'padding-box')
  expect(await slider.evaluate((element) => element.clientWidth)).toBe(7)

  const textColor = () => page.locator('.xterm-rows:visible').evaluate((element) => getComputedStyle(element).color)
  const light = await textColor()
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect.poll(textColor).not.toBe(light)

  await close()
  await rm(join(project, '..'), { recursive: true, force: true })
})

test('opens a file from the escritoire command, resolved from a subdirectory with a space in its name', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'escritoire-e2e-')))
  const project = join(root, 'project')
  await mkdir(join(project, 'sub dir'), { recursive: true })
  await writeFile(join(project, 'sub dir', 'name with space.txt'), 'found it')

  const { page, close } = await launchApp(join(root, 'data'))
  await page.keyboard.press(`${modifier}+Shift+p`)
  await page.getByRole('combobox').pressSequentially(`${project}/`)
  await page.getByRole('option', { name: `Open ${project}/` }).click()
  await expect(page.getByText('to open a tab')).toBeVisible()
  await page.keyboard.press(`${modifier}+t`)
  await page.getByRole('button', { name: 'New terminal' }).click()
  await expect(page.getByRole('tab', { name: 'Terminal' })).toBeVisible()

  // Input typed before the shell's prompt can be lost while it starts up.
  await expect(page.locator('.xterm-rows:visible')).toContainText(/\S/)
  await page.keyboard.type('cd "sub dir" && escritoire "name with space.txt"\n')
  await expect(page.getByRole('tab', { name: 'name with space.txt' })).toBeVisible()
  await expect(page.locator('.cm-content')).toContainText('found it')

  await mkdir(join(root, 'other'))
  await page.getByRole('tab', { name: 'Terminal' }).click()
  await page.keyboard.type('esc ../../other\n')
  await expect(page.locator('[aria-current="page"]')).toContainText('other')

  await close()
  await rm(root, { recursive: true, force: true })
})

test('starts a supervised process from the escritoire command, and the process list controls it', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'escritoire-e2e-')))
  const project = join(root, 'project')
  await mkdir(join(project, 'sub dir'), { recursive: true })

  const { page, close } = await launchApp(join(root, 'data'))
  await page.keyboard.press(`${modifier}+Shift+p`)
  await page.getByRole('combobox').pressSequentially(`${project}/`)
  await page.getByRole('option', { name: `Open ${project}/` }).click()
  await expect(page.getByText('to open a tab')).toBeVisible()
  await page.keyboard.press(`${modifier}+t`)
  await page.getByRole('button', { name: 'New terminal' }).click()
  await expect(page.locator('.xterm-rows:visible')).toContainText(/\S/)

  await page.keyboard.type(`cd "sub dir" && escritoire run node -e "setInterval(() => {}, 1000)"\n`)
  const command = 'node -e \'setInterval(() => {}, 1000)\''
  // Its tab opens in front of the terminal.
  await expect(page.getByRole('tab', { name: command })).toBeVisible()
  const processes = page.getByRole('region', { name: 'Processes' })
  const row = processes.getByRole('listitem')
  await expect(row).toHaveCount(1)
  await expect(row).toContainText('sub dir')
  await expect(row.getByLabel('Running')).toBeVisible()

  // Typing the same command again finds the process rather than starting another.
  await page.getByRole('tab', { name: 'Terminal' }).click()
  await page.keyboard.type(`escritoire run node -e "setInterval(() => {}, 1000)"\n`)
  // Its tab comes to the front once it has run; otherwise it could arrive after the stop below and start the process again.
  await expect(page.getByRole('tab', { name: command, selected: true })).toBeVisible()
  await expect(processes.getByRole('listitem')).toHaveCount(1)

  // The row's buttons only appear on hover.
  await expect(row.getByRole('button', { name: `Restart ${command}` })).toHaveCount(0)
  await row.hover()
  await row.getByRole('button', { name: `Restart ${command}` }).click()
  await expect(row.getByLabel('Running')).toBeVisible()
  await row.getByRole('button', { name: `Stop ${command}` }).click()
  await expect(row.getByRole('button', { name: `Start ${command}` })).toBeVisible()
  await expect(row.getByLabel('Running')).toHaveCount(0)
  await expect(row.getByRole('button', { name: `Restart ${command}` })).toHaveCount(0)
  await row.getByRole('button', { name: `Start ${command}` }).click()
  await expect(row.getByLabel('Running')).toBeVisible()

  await close()
  await rm(root, { recursive: true, force: true })
})
