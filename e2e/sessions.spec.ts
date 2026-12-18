import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { fakeCodex } from './agent'
import { launchApp } from './app'

const modifier = process.platform === 'darwin' ? 'Meta' : 'Control'

test('says why a session could not start', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'escritoire-e2e-')))
  const project = join(root, 'project')
  await mkdir(project)
  const { page, close } = await launchApp(undefined, { ESCRITOIRE_CODEX_PATH: join(root, 'missing-codex') })
  await page.keyboard.press(`${modifier}+Shift+p`)
  await page.getByRole('combobox').pressSequentially(`${project}/`)
  await page.getByRole('option', { name: `Open ${project}/` }).click()
  await expect(page.getByText('to open a tab')).toBeVisible()
  await page.keyboard.press(`${modifier}+t`)

  await page.getByRole('button', { name: 'New Codex session' }).click()
  await expect(page.getByRole('alert')).toContainText("Couldn't find the Codex CLI")
  await expect(page.getByRole('button', { name: 'New Codex session' })).toBeEnabled()

  await close()
  await rm(root, { recursive: true, force: true })
})

test("offers the project's slash commands in the composer", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'escritoire-e2e-')))
  const project = join(root, 'project')
  await mkdir(join(project, '.claude', 'commands'), { recursive: true })
  await writeFile(join(project, '.claude', 'commands', 'greet.md'), '---\ndescription: Say hello\n---\nSay hello.\n')
  const { page, close } = await launchApp()
  await page.keyboard.press(`${modifier}+Shift+p`)
  await page.getByRole('combobox').pressSequentially(`${project}/`)
  await page.getByRole('option', { name: `Open ${project}/` }).click()
  await expect(page.getByText('to open a tab')).toBeVisible()
  await page.keyboard.press(`${modifier}+t`)

  await page.getByRole('button', { name: 'New Claude session' }).click()
  const composer = page.getByPlaceholder(/Message agent/)
  await composer.fill('/gre')
  await expect(page.getByRole('button', { name: /\/greet\s*Say hello/ })).toBeVisible()
  await composer.press('Enter')
  await expect(composer).toHaveValue('/greet ')

  await close()
  await rm(root, { recursive: true, force: true })
})

test('clears the transcript and follows the new session on /clear', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'escritoire-e2e-')))
  const project = join(root, 'project')
  await mkdir(project)
  const { page, close } = await launchApp()
  await page.keyboard.press(`${modifier}+Shift+p`)
  await page.getByRole('combobox').pressSequentially(`${project}/`)
  await page.getByRole('option', { name: `Open ${project}/` }).click()
  await expect(page.getByText('to open a tab')).toBeVisible()
  await page.keyboard.press(`${modifier}+t`)

  await page.getByRole('button', { name: 'New Claude session' }).click()
  const composer = page.getByPlaceholder(/Message agent/)
  const firstTabId = await page.getByRole('tab', { name: 'New session' }).getAttribute('data-tab-id')
  // Claude Code runs /clear itself, without asking the model.
  await composer.fill('/clear')
  await composer.press('Enter')
  await expect(page.locator(`[data-tab-id="${firstTabId}"]`)).toHaveCount(0)
  await expect(page.getByRole('tab', { name: 'New session', selected: true })).toBeVisible()
  await expect(page.getByText('Working…')).toBeHidden()
  await expect(page.getByText('/clear', { exact: true })).toBeHidden()

  await close()
  await rm(root, { recursive: true, force: true })
})

test('offers the most recent past sessions, and the rest on asking', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'escritoire-e2e-')))
  const project = join(root, 'project')
  await mkdir(project)
  const agent = fakeCodex(join(root, 'codex'))
  await mkdir(join(root, 'codex', 'threads'), { recursive: true })
  for (let index = 1; index <= 21; index++) {
    await writeFile(join(root, 'codex', 'threads', `t${index}.json`), JSON.stringify({ id: `t${index}`, preview: `Past ${index}`, updatedAt: index }))
  }
  const { page, close } = await launchApp(join(root, 'data'), agent.env)
  await page.keyboard.press(`${modifier}+Shift+p`)
  await page.getByRole('combobox').pressSequentially(`${project}/`)
  await page.getByRole('option', { name: `Open ${project}/` }).click()
  await expect(page.getByText('to open a tab')).toBeVisible()
  await page.keyboard.press(`${modifier}+t`)

  const past = page.getByRole('button', { name: /^Past \d+/ })
  await expect(past).toHaveCount(20)
  await expect(page.getByRole('button', { name: /^Past 1 / })).toHaveCount(0)
  await page.getByRole('button', { name: 'Show all 21 sessions' }).click()
  await expect(past).toHaveCount(21)
  await expect(page.getByRole('button', { name: /^Past 1 / })).toBeVisible()

  await close()
  await rm(root, { recursive: true, force: true })
})
