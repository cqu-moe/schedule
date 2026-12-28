// Layout-only browser regression: real UI/CSS, synthetic API data, no backend writes.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { createServer, preview } from '../frontend/node_modules/vite/dist/node/index.js'

const root = fileURLToPath(new URL('../frontend/', import.meta.url))
const production = process.argv.includes('--production')
const output = fileURLToPath(new URL(`../.e2e/overlay-layout${production ? '-production' : ''}/`, import.meta.url))
const quick = process.argv.includes('--quick')
const links = [{ id: 'default', token: 'synthetic-token', label: null, formats: ['ics', 'web'], is_default: true }]
const subscriptions = ['我的全部课表', '我的课程', '我的考试', '测试班级'].map((source_name, i) => ({
  id: `sub-${i}`, user_id: 'fixture-user', source_type: ['personal_all', 'personal_courses', 'personal_exams', 'admin_class'][i],
  source_id: 'fixture', source_name, is_personal: i < 3, is_active: true,
  session_id: '2026-fall', session_name: '2026秋', semester_start: '2026-09-01',
  last_synced_at: '2026-10-19T02:00:00Z', sync_status: 'success', sync_run_id: null,
  sync_trigger: null, sync_requested_at: null, sync_started_at: null, sync_finished_at: null,
  sync_error_code: null, sync_error_message: null, manual_refresh_at: null,
  created_at: '2026-09-01T00:00:00Z', updated_at: '2026-10-19T02:00:00Z', links,
}))
subscriptions.push({
  ...subscriptions[3], id: 'sub-new', source_name: '首次同步班级', source_version: 1,
  external_state: 'active', last_synced_at: null, sync_status: 'running', sync_run_id: 'initial-sync',
})

async function checkUnavailableActions(page, label) {
  const row = page.locator('.dash-card').filter({ hasText: '首次同步班级' })
  const hint = row.getByRole('tooltip')
  assert.equal(await hint.isVisible(), false, `${label}: no permanent link notice`)
  const wrapped = await page.locator('.dash-card-title, .dash-card-sub').evaluateAll(lines =>
    lines.filter(line => {
      const centers = Array.from(line.children, child => {
        const rect = child.getBoundingClientRect()
        return rect.y + rect.height / 2
      })
      return Math.max(...centers) - Math.min(...centers) > 1
    }).map(line => line.textContent))
  assert.deepEqual(wrapped, [], `${label}: short names and sync dates fit on their respective lines`)

  await row.scrollIntoViewIfNeeded()
  const height = (await row.boundingBox()).height
  const buttons = await row.locator('button:disabled').all()
  assert.equal(buttons.length, 4)
  for (const button of buttons) {
    // A native disabled button ignores input. Hit its visual center like a real pointer.
    const box = await button.boundingBox()
    const x = box.x + box.width / 2, y = box.y + box.height / 2
    await page.mouse.move(x, y)
    await hint.waitFor({ timeout: 2000 })
    await page.mouse.move(1, 1)
    await hint.waitFor({ state: 'hidden', timeout: 2000 })
    await page.mouse.click(x, y)
    await page.mouse.move(1, 1)
    assert.ok(await hint.isVisible(), `${label}: click keeps the disabled reason open`)
    assert.equal((await row.boundingBox()).height, height)
    await page.keyboard.press('Escape')
    await hint.waitFor({ state: 'hidden', timeout: 2000 })
    await page.mouse.click(1, 1)
  }
  await row.getByRole('group', { name: '首次同步班级的课表链接' }).focus()
  await hint.waitFor({ timeout: 2000 })
  await page.keyboard.press('Escape')
  await hint.waitFor({ state: 'hidden', timeout: 2000 })
  assert.equal(await page.getByRole('dialog').count(), 0)
}

async function checkLayout(browser, origin, { width, theme, reducedMotion, hiddenScrollbars }) {
  const label = `${width}-${theme}-${reducedMotion}-${hiddenScrollbars ? 'hidden' : 'visible'}`
  const context = await browser.newContext({
    viewport: { width, height: 956 }, colorScheme: theme, reducedMotion,
  })
  try {
    const page = await context.newPage()
    const unexpected = []
    const initialReads = []
    const pageErrors = []
    page.on('pageerror', error => pageErrors.push(error.message))
    let createdLinks = 0
    const responses = {
      '/api/v2/config': { public_url: origin },
      '/api/v2/me': { user: { id: 'fixture-user', name: '测试用户', email: 'fixture@example.invalid', role: 'student' }, cquBindStatus: 'active', caps: { calendar: { sync: true, external: true, share: true, change_notification: true, sub_limit: 5, share_limit: 10, sync_interval: 300, manual_refresh: 5, external_sync_interval: 300, external_manual_refresh: 5 } } },
      '/api/v2/subscriptions': { subscriptions, count: subscriptions.length, personal_setup: null, manual_remaining: 5 },
      '/api/v2/notification-settings': { eligible: true, enabled: false },
      '/api/v2/external/departments': { session: { id: '2026-fall', name: '2026秋' }, departments: [
        { id: 'root', name: '全校学院', children: [{ id: 'cs', name: '计算机学院' }, { id: 'math', name: '数学学院' }] },
      ] },
      '/api/v2/external/search': { session: { id: '2026-fall', name: '2026秋' }, results: [], truncated: false },
    }
    responses['/api/v2/me'].external = { search_types: ['admin_class'], create_types: ['admin_class'] }
    await page.route('**/*', async route => {
      const url = new URL(route.request().url())
      if (url.origin !== new URL(origin).origin) return route.abort()
      if (['/api/v2/me', '/api/v2/subscriptions', '/api/v2/notification-settings'].includes(url.pathname)) {
        initialReads.push(url.pathname + url.search)
      }
      if (!url.pathname.startsWith('/api/')) return route.continue()
      if (route.request().method() === 'POST' && url.pathname === '/api/v2/subscriptions/sub-0/links') {
        createdLinks++
        const body = route.request().postDataJSON()
        assert.deepEqual(body, { label: '键盘共享链接', formats: ['ics', 'web'] })
        const link = { ...body, id: 'keyboard-share', token: 'synthetic-share-token', is_default: false }
        responses['/api/v2/subscriptions'].subscriptions = responses['/api/v2/subscriptions'].subscriptions.map(sub =>
          sub.id === 'sub-0' ? { ...sub, links: [...sub.links, link] } : sub)
        return route.fulfill({ status: 201, json: link })
      }
      if (route.request().method() === 'POST' && url.pathname === '/api/v2/subscriptions/personal/syncs') {
        const syncedAt = new Date().toISOString()
        responses['/api/v2/subscriptions'].subscriptions = subscriptions.map((sub, i) => i === 0
          ? { ...sub, sync_run_id: 'layout-sync', last_synced_at: syncedAt, manual_refresh_at: syncedAt }
          : sub)
        return route.fulfill({ status: 202, json: {
          status: 'queued', run_id: 'layout-sync', affected_subscription_ids: ['sub-0'],
          cooldown_until: new Date(Date.now() + 300_000).toISOString(),
        } })
      }
      if (route.request().method() !== 'GET' || !(url.pathname in responses)) {
        unexpected.push(`${route.request().method()} ${url.pathname}`)
        return route.abort()
      }
      if (url.pathname === '/api/v2/subscriptions' && url.searchParams.has('initial')) {
        return route.fulfill({ json: {
          ...responses[url.pathname], session: responses['/api/v2/me'],
          notification_enabled: responses['/api/v2/notification-settings'].enabled,
        } })
      }
      await route.fulfill({ json: responses[url.pathname] })
    })
    await page.goto(`${origin}dashboard`)
    const qr = page.getByRole('button', { name: '我的全部课表二维码', exact: true })
    const more = page.getByRole('button', { name: '我的全部课表的更多操作', exact: true })
    await qr.waitFor()
    if (production) {
      assert.deepEqual(initialReads, ['/api/v2/subscriptions?initial=dashboard'], `${label}: one authenticated read`)
    }
    await page.evaluate(() => document.fonts.ready)
    const actionWidths = await page.locator('.dash-main-actions').evaluateAll(groups =>
      groups.map(group => [...group.querySelectorAll('a, button')].map(button => button.getBoundingClientRect().width)))
    for (const [viewWidth, copyWidth] of actionWidths) {
      assert.ok(Math.abs(viewWidth - copyWidth) <= 1, `${label}: view and copy buttons must have equal widths (${viewWidth}, ${copyWidth})`)
    }
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), theme)
    assert.equal(await page.locator('.brand-mark img').first().getAttribute('src'),
      theme === 'dark' ? '/brand/logo-dark.svg' : '/brand/logo.svg')
    if (!hiddenScrollbars) {
      assert.ok(await page.evaluate(() => innerWidth > document.documentElement.clientWidth),
        `${label}: visible scrollbar required to exercise compensation`)
    }
    await page.evaluate(() => {
      // Sample every animation frame, including menu -> dialog handoff and exits.
      window.overlayLayoutSamples = []
      const selectors = ['.page-body', '.page-body h1', '.site-brand', '.dash-list > li', '.dash-main-actions a', '.dash-main-actions button']
      function sample() {
        window.overlayLayoutSamples.push(selectors.map(selector => {
          const rect = document.querySelector(selector).getBoundingClientRect()
          return [rect.x, rect.width]
        }).flat())
        window.overlayLayoutFrame = requestAnimationFrame(sample)
      }
      sample()
    })
    // Observe beyond the design system's 180ms enter / 140ms exit animations.
    const settle = () => page.evaluate(() => new Promise(resolve => setTimeout(resolve, 250)))
    const shot = name => page.screenshot({ path: `${output}/${label}-${name}.png` })
    await settle()
    await shot('dashboard')
    await checkUnavailableActions(page, label)
    // On reopen the SDK is already loaded, but the dialog portal mounts again.
    for (let attempt = 0; attempt < (width === 320 ? 2 : 1); attempt++) {
      if (attempt === 0) await qr.click()
      else await qr.press('Enter')
      await page.getByRole('dialog', { name: '扫码订阅' }).waitFor()
      await page.locator('.qr-body > svg').waitFor()
      await page.locator('.qr-op-save onepassword-save-button').waitFor()
      await settle()
      const qrDialog = page.getByRole('dialog', { name: '扫码订阅' })
      assert.ok(await qrDialog.evaluate(dialog => {
        const text = document.createRange()
        text.selectNodeContents(dialog.querySelector('.qr-description'))
        const close = dialog.querySelector('button').getBoundingClientRect()
        return dialog.scrollWidth <= dialog.clientWidth && [...text.getClientRects()].every(rect =>
          rect.top >= close.bottom || rect.right <= close.left)
      }), `${label}: QR content fits without overlapping the close button`)
      if (attempt === 0) await shot('qr')
      if (width === 320) {
        const save = qrDialog.locator('onepassword-save-button')
        await save.locator('#onepassword-info-icon').click()
        const help = save.getByRole('dialog')
        await help.waitFor()
        const [outer, inner] = await Promise.all([qrDialog.boundingBox(), help.boundingBox()])
        assert.ok(inner.x >= outer.x && inner.x + inner.width <= outer.x + outer.width,
          `${label}: 1Password help fits inside QR dialog`)
        await help.locator('button').first().click()
        await help.waitFor({ state: 'hidden' })
      }
      await page.keyboard.press('Escape')
      await page.getByRole('dialog', { name: '扫码订阅' }).waitFor({ state: 'hidden' })
      await settle()
      assert.equal(await qr.evaluate(element => element === document.activeElement), true, `${label}: QR focus restored`)
    }
    await more.click()
    await page.getByRole('menu').waitFor()
    await settle()
    await shot('menu')
    await page.keyboard.press('Escape')
    await page.getByRole('menu').waitFor({ state: 'hidden' })
    await settle()
    assert.equal(await more.evaluate(element => element === document.activeElement), true, `${label}: menu focus restored`)
    await more.press('Enter')
    await page.getByRole('menuitem', { name: '管理共享链接' }).click()
    await page.getByRole('dialog', { name: '管理共享链接' }).waitFor()
    await settle()
    await shot('share')
    await page.keyboard.press('Escape')
    await page.getByRole('dialog', { name: '管理共享链接' }).waitFor({ state: 'hidden' })
    await settle()
    assert.equal(await more.evaluate(element => element === document.activeElement), true, `${label}: share focus restored`)
    assert.equal(await page.evaluate(() => document.body.hasAttribute('data-scroll-locked')), false, `${label}: scroll unlocked`)
    const overlaySampleCount = await page.evaluate(() => window.overlayLayoutSamples.length)
    const sync = page.locator('.dash-list > li').first().getByRole('button', { name: '同步', exact: true })
    await sync.click()
    await page.locator('.dash-list > li').first().getByRole('button', { name: '5 分钟后可同步', exact: true }).waitFor()
    await settle()
    await shot('cooldown')
    const samples = await page.evaluate(() => {
      cancelAnimationFrame(window.overlayLayoutFrame)
      return window.overlayLayoutSamples
    })
    const shift = Math.max(...samples[0].map((_, i) => {
      // The page header can resize with its own sync label; card actions must stay fixed.
      const phaseSamples = i >= samples[0].length - 4 ? samples : samples.slice(0, overlaySampleCount)
      const values = phaseSamples.map(sample => sample[i])
      return Math.max(...values) - Math.min(...values)
    }))
    assert.deepEqual(unexpected, [], `${label}: unexpected API calls`)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${label}: page overflow`)
    assert.ok(shift <= 1, `${label}: sync or overlays shift the page or fixed action buttons by ${shift}px`)

    // Exercise native form submission and dialog focus, which jsdom cannot fully model.
    await more.press('Enter')
    await page.getByRole('menuitem', { name: '管理共享链接' }).click()
    const create = page.getByRole('button', { name: '新建共享链接', exact: true })
    await create.click()
    const form = page.getByRole('dialog', { name: '新建共享链接' })
    const shareLabel = form.getByLabel('标签（可选，最多 100 字符）')
    await shareLabel.fill('键盘共享链接')
    await settle()
    await shot('share-form')
    await shareLabel.press('Enter')
    await form.waitFor({ state: 'hidden' })
    assert.equal(createdLinks, 1, `${label}: Enter creates exactly one share link`)
    await settle()
    assert.equal(await create.evaluate(element => element === document.activeElement), true, `${label}: form focus restored`)
    await page.keyboard.press('Escape')
    await page.getByRole('dialog', { name: '管理共享链接' }).waitFor({ state: 'hidden' })

    initialReads.length = 0
    await page.goto(`${origin}add`)
    const departments = page.getByRole('button', { name: '选择学院', exact: true })
    await departments.waitFor()
    if (production) {
      assert.deepEqual(initialReads, ['/api/v2/subscriptions?initial=add'], `${label}: one authenticated read`)
    }
    await departments.focus()
    await departments.press('Enter')
    const picker = page.getByRole('dialog', { name: '选择学院', exact: true })
    const search = picker.getByRole('searchbox', { name: '搜索学院' })
    await search.waitFor()
    await page.keyboard.press('Tab')
    const group = picker.getByRole('button', { name: '全校学院', exact: true })
    assert.equal(await group.evaluate(element => element === document.activeElement), true, `${label}: Tab reaches department group`)
    await page.keyboard.press('Space')
    await picker.getByRole('button', { name: '计算机学院', exact: true }).waitFor()
    await settle()
    assert.equal(await group.evaluate(element => {
      const bounds = element.getBoundingClientRect()
      const clip = element.closest('[role="list"]').getBoundingClientRect()
      const style = getComputedStyle(element)
      const outline = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset)
      return bounds.left - outline >= clip.left && bounds.right + outline <= clip.right &&
        bounds.top - outline >= clip.top && bounds.bottom + outline <= clip.bottom
    }), true, `${label}: department focus outline stays inside the scroll container`)
    await shot('departments')
    assert.equal(await picker.getByRole('tree').count(), 0, `${label}: disclosure list does not claim tree keyboard semantics`)
    await page.keyboard.press('Tab')
    await page.keyboard.press('Enter')
    await picker.waitFor({ state: 'hidden' })
    await settle()
    assert.equal(await departments.textContent(), '计算机学院', `${label}: keyboard selection applied`)
    assert.equal(await departments.evaluate(element => element === document.activeElement), true, `${label}: picker focus restored`)
    // A long list must scroll without shrinking each row below its text and action.
    const courses = Array.from({ length: 8 }, (_, i) => ({
      id: `course-${i}`, extra: `PHYS100${i}`,
      name: i === 1 ? '大学物理实验与工程实践（全英文授课）' : `大学物理（${i + 1}）`,
    }))
    responses['/api/v2/external/search'] = {
      ...responses['/api/v2/external/search'], results: courses, selection_token: 'course-search',
    }
    responses['/api/v2/me'].external = { search_types: ['course'], create_types: ['course'] }
    await page.reload()
    await page.getByRole('searchbox', { name: '搜索课程' }).fill('大学物理')
    const results = page.getByRole('list', { name: '搜索结果' })
    const buttons = results.getByRole('button', { name: /^选择课程/ })
    await buttons.last().waitFor()
    await shot('course-results')
    assert.equal(await buttons.count(), courses.length)
    assert.ok(await results.evaluate(list => list.scrollHeight > list.clientHeight), `${label}: expected scrollable results`)
    const overflow = await results.getByRole('listitem').evaluateAll(rows => rows.map(row => {
      const bounds = row.getBoundingClientRect()
      return Math.max(...Array.from(row.children, child => {
        const box = child.getBoundingClientRect()
        return Math.max(bounds.top - box.top, box.bottom - bounds.bottom)
      }))
    }))
    assert.ok(overflow.every(pixels => pixels <= 1), `${label}: course contents escape their rows by ${Math.max(...overflow)}px`)
    await buttons.last().focus()
    assert.ok(await buttons.last().evaluate(button => {
      const rect = button.getBoundingClientRect()
      const list = button.closest('ul').getBoundingClientRect()
      return rect.height >= 44 && rect.top >= list.top - 1 && rect.bottom <= list.bottom + 1
    }), `${label}: last course action is reachable and fully visible`)

    assert.deepEqual(unexpected, [], `${label}: unexpected API calls after keyboard flows`)
    assert.deepEqual(pageErrors, [], `${label}: browser errors`)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${label}: add page overflow`)
    console.log(`${label}: maximum horizontal layout change ${shift}px; keyboard flows passed`)
  } finally {
    await context.close()
  }
}

await mkdir(output, { recursive: true })
const server = production
  ? await preview({ root, preview: { host: '127.0.0.1', port: 0 } })
  : await createServer({ root, server: { host: '127.0.0.1', port: 0 } })
try {
  if (!production) await server.listen()
  const origin = server.resolvedUrls.local[0]
  for (const hiddenScrollbars of quick ? [false] : [false, true]) {
    // Playwright hides scrollbars by default, which masks #162 entirely.
    const browser = await chromium.launch({ headless: true,
      ignoreDefaultArgs: hiddenScrollbars ? [] : ['--hide-scrollbars'],
      args: hiddenScrollbars ? [] : ['--disable-features=OverlayScrollbar'],
    })
    try {
      const cases = quick
        ? [{ width: 1472, theme: 'light', reducedMotion: 'no-preference' }]
        : hiddenScrollbars
          ? [390, 1440].map(width => ({ width, theme: 'light', reducedMotion: 'no-preference' }))
          : [320, 390, 768, 1440].flatMap(width => ['light', 'dark'].map(theme => ({ width, theme, reducedMotion: 'no-preference' })))
            .concat([{ width: 1472, theme: 'light', reducedMotion: 'reduce' }])
      for (const config of cases) await checkLayout(browser, origin, { ...config, hiddenScrollbars })
    } finally {
      await browser.close()
    }
  }
} finally {
  if (production) {
    await new Promise((resolve, reject) => {
      server.httpServer.close(error => error ? reject(error) : resolve())
      server.httpServer.closeAllConnections()
    })
  } else await server.close()
}
