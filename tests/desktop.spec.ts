import { expect, test, type Page } from '@playwright/test'
import strings from '../src/locales.json' with { type: 'json' }
import engine from '../engine.json' with { type: 'json' }
import pkg from '../package.json' with { type: 'json' }

async function desktop(
  page: Page,
  fragment = '',
  launch = '',
  micBlocked = false,
  keyboard = true,
  platform = 'macos',
) {
  await page.addInitScript(
    ({ launch, micBlocked, version, keyboard, platform }) => {
      let micAllowed = !micBlocked
      const callbacks = new Map()
      const handlers = new Map()
      const portable = launch === 'portable'
      const config = {
        prefs: {
          device: '',
          lang: launch === 'ru' ? 'ru' : 'en',
          interfaceLanguage: null as string | null,
          shortcut: 'Alt+Space',
          pushToTalk: false,
          followKeyboard: false,
          typingSpeed: 40,
          shortbar: { size: 'medium', position: null },
          paste: true,
          updates: true,
          appUpdates: true,
          showInMenuBar: true,
        },
        platform,
        keyboard,
        version,
        release: null as string | null,
        installed: portable ? ([] as string[]) : ['ru', 'en', 'uk'],
        startup: launch === 'update',
        portable,
        bound: true,
        shortcuts: ['Alt+Space', 'Control+Shift+Space', 'Alt+Shift+D', 'Control+Alt+V'],
        locale: launch === 'ru' || launch === 'download' ? 'ru' : 'en',
        first: !!launch && launch !== 'update',
        system: launch === 'download' || portable ? 'fr' : launch,
      }
      const api = {
        emit: (event: string, payload: unknown) => handlers.get(event)?.({ payload }),
        transformCallback(fn: Function) {
          callbacks.set(callbacks.size + 1, fn)
          return callbacks.size
        },
        async invoke(command: string, data: any) {
          switch (command) {
            case 'plugin:event|listen':
              handlers.set(data.event, callbacks.get(data.handler))
              return data.handler
            case 'plugin:event|unlisten':
              callbacks.delete(data.eventId)
              return
            case 'meter_hovered':
              return (window as any).nativeOver ?? Boolean(document.querySelector('.pill:hover'))
            case 'snapshot':
              return structuredClone(config)
            case 'startup':
              return new Promise((resolve) => {
                ;(window as any).completeStartup = resolve
              })
            case 'skip_update':
              ;(window as any).completeStartup()
              return
            case 'restart_to_update':
              ;(window as any).restarted = true
              return
            case 'access':
              return true
            case 'microphone':
              if (data.prompt) micAllowed = true
              return micAllowed
            case 'refresh_tray':
              ;(window as any).tray = data
              return
            case 'check_for_updates':
              api.emit('tray-status', 'checking')
              return
            case 'quit':
              ;(window as any).quit = true
              return
            case 'transcribe':
              ;(window as any).file = true
              return
            case 'statistics':
              return structuredClone((window as any).statistics ?? {})
            case 'clear_statistics':
              ;(window as any).statistics = {}
              return
            case 'storage':
              return {
                bundled: 34100000,
                downloaded: config.installed.includes('fr') ? 33900000 : 0,
                temporary: (window as any).cleared ? 0 : 2300000,
                warmed: !(window as any).cleared,
                installed: config.installed,
              }
            case 'clear_cache':
              ;(window as any).cleared = true
              return api.invoke('storage', {})
            case 'remove_pack':
              config.installed = config.installed.filter((lang) => lang !== data.lang)
              return api.invoke('storage', {})
            case 'devices':
              return ['USB microphone']
            case 'editing':
              ;(window as any).editing = data.active
              return
            case 'check_fn_shortcut':
              if ((window as any).fnShortcutIssue) throw (window as any).fnShortcutIssue
              return
            case 'hold':
              if (data.pressed === Boolean((window as any).live)) return
              return api.invoke('toggle', { cancel: false })
            case 'save':
              if ((window as any).failSave) throw 'saveError'
              if (data.prefs.shortcut === 'F7') throw 'shortcutError'
              if (data.prefs.interfaceLanguage !== config.prefs.interfaceLanguage)
                config.locale = data.prefs.interfaceLanguage ?? (config.system || 'en')
              config.prefs = data.prefs
              if (!data.prefs.appUpdates) config.release = null
              return structuredClone(config)
            case 'install':
              if ((window as any).offline) throw 'networkError'
              if (launch === 'download') {
                api.emit('progress', 62)
                return new Promise(() => {})
              }
              config.installed.push(data.lang)
              return config.installed
            case 'prepare':
              if (launch && !portable) return new Promise(() => {})
              return
            case 'ready':
              return
            case 'copy':
              ;(window as any).copied = data.text
              return
            case 'open_author':
              ;(window as any).profileVisits = ((window as any).profileVisits ?? 0) + 1
              if ((window as any).noBrowser) throw 'unavailable'
              return
            case 'toggle': {
              const stop = Boolean((window as any).live)
              ;(window as any).live = !stop
              api.emit('recording', {
                phase: stop ? 'idle' : 'listening',
                text: stop && !data.cancel ? 'Coffee at five?' : '',
                seconds: 4,
                level: 0.6,
                message: '',
              })
              break
            }
            default:
              throw Error(command)
          }
        },
      }
      Object.assign(window, {
        __TAURI_INTERNALS__: api,
        __TAURI_EVENT_PLUGIN_INTERNALS__: {
          unregisterListener(event: string, id: number) {
            if (handlers.get(event) === callbacks.get(id)) handlers.delete(event)
          },
        },
      })
    },
    { launch, micBlocked, version: pkg.version, keyboard, platform },
  )
  await page.goto('/' + fragment)
  await page.waitForSelector(fragment ? '.pill' : 'main', { state: 'attached' })
}

test('requesting microphone permission does not start dictation', async ({ page }) => {
  await desktop(page, '', '', true)
  const allow = page.getByRole('button', { name: strings.en.allowMic, exact: true })
  await expect(allow).toBeVisible()
  await page.getByLabel('Settings').click()
  await expect(allow).toBeVisible()
  await allow.click()
  await expect(allow).toHaveCount(0)
  await page.getByLabel('Dictation').click()
  await expect(page.locator('h1')).toHaveText(strings.en.ready)
  await expect(allow).toHaveCount(0)
  await page.evaluate(() =>
    (window as any).__TAURI_INTERNALS__.emit('recording', {
      phase: 'idle',
      text: '',
      seconds: 0,
      level: 0,
      message: 'micDenied',
    }),
  )
  await expect(page.getByRole('status')).toHaveText(strings.en.micDenied)
  await expect(allow).toBeVisible()
  await expect(page.locator('.last')).toHaveCount(0)
})

test('record, copy, clear and cancel', async ({ page }) => {
  await desktop(page)
  await page.locator('.record').click()
  await expect(page.locator('h1')).toContainText('Listening')
  await expect(page.locator('footer .select').first()).toBeDisabled()
  await page.locator('.record').click()
  await expect(page.locator('.last')).toHaveText('Coffee at five?')
  await page.getByLabel('Copy', { exact: true }).click()
  await expect(page.getByRole('status')).toHaveText('Copied')
  await page.getByLabel('History').click()
  await page.getByRole('button', { name: 'Clear' }).click()
  await page.getByRole('button', { name: 'Clear' }).click()
  await expect(page.locator('article')).toHaveCount(0)
  await expect(page.locator('.empty .duck svg')).toBeVisible()
  await page.getByLabel('Dictation').click()
  await expect(page.locator('.duck')).toHaveCount(0)
  await page.locator('.record').click()
  await page.keyboard.press('Escape')
  await expect(page.locator('h1')).toHaveText('Ready to dictate')
  await expect(page.locator('.last')).toHaveCount(0)
})

test('language pack, device, shortcut and automatic updates', async ({ page }) => {
  await desktop(page)
  await page.getByRole('button', { name: 'Spoken language' }).click()
  await page.getByRole('option', { name: 'French' }).click()
  await page.getByRole('button', { name: 'Download' }).click()
  await expect(page.getByRole('button', { name: 'Spoken language' })).toHaveText('French')
  await page.getByLabel('Settings').click()
  await expect(page.locator('.byline')).toContainText('Telegram')
  await page.getByRole('button', { name: 'Microphone' }).click()
  await page.getByRole('option', { name: 'USB microphone' }).click()
  await page.getByRole('button', { name: 'Shortcut', exact: true }).click()
  await page.keyboard.press('Control+Shift+Space')
  await expect(page.locator('.capture kbd')).toHaveText(['⌃', '⇧', 'Space'])
  await page.getByRole('button', { name: 'Save' }).click()
  const toggle = page.getByLabel('Update models automatically')
  await toggle.click()
  await expect(toggle).not.toBeChecked()
  await expect(page.getByLabel('Update the app automatically')).toBeChecked()
  await page.getByLabel('Dictation').click()
  await expect(page.getByRole('button', { name: 'Microphone' })).toHaveText('USB microphone')
  await expect(page.locator('kbd')).toHaveCount(3)
})

test('startup shows progress, then locks cancellation during installation', async ({ page }) => {
  await desktop(page, '', 'update')
  await expect(page.getByRole('status')).toHaveText('Checking for updates…')
  await expect(page.getByLabel('Settings')).toHaveCount(0)
  await page.evaluate(() =>
    (window as any).__TAURI_INTERNALS__.emit('startup-update', {
      phase: 'download',
      version: '0.2.0',
      percent: 63,
    }),
  )
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '63')
  await expect(page.locator('.startup .sub')).toHaveText(pkg.version + ' → 0.2.0')
  await page.evaluate(() =>
    (window as any).__TAURI_INTERNALS__.emit('startup-update', {
      phase: 'installing',
      version: '0.2.0',
      percent: 100,
    }),
  )
  await expect(page.getByRole('status')).toHaveText('Installing update…')
  await expect(page.getByRole('button', { name: 'Cancel' })).toHaveCount(0)
})

test('skipping a launch check immediately opens dictation', async ({ page }) => {
  await desktop(page, '', 'update')
  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByText('Ready to dictate')).toBeVisible()
})

test('portable first run lets you choose a pack and retry an offline download', async ({
  page,
}) => {
  await desktop(page, '', 'portable', false, true, 'windows')
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('French')
  await dialog.locator('[aria-haspopup]').click()
  await page.getByRole('option', { name: 'English', exact: true }).click()
  await page.evaluate(() => ((window as any).offline = true))
  await dialog.getByRole('button', { name: /Download/ }).click()
  await expect(page.getByRole('status')).toContainText('Download failed')
  await expect(dialog).toContainText('English')
  await page.evaluate(() => ((window as any).offline = false))
  await dialog.getByRole('button', { name: /Download/ }).click()
  await expect(page.getByText('Ready to dictate')).toBeVisible()
})

test('app updates offer a restart and can be disabled independently', async ({ page }) => {
  await desktop(page)
  await page.getByLabel('Settings').click()
  const appUpdates = page.getByLabel('Update the app automatically')
  const models = page.getByLabel('Update models automatically')
  await expect(appUpdates).toBeChecked()
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.emit('release-ready', '0.2.0'))
  await expect(page.getByRole('status')).toHaveText('0.2.0 · Update available')
  await page.getByRole('button', { name: 'Restart and update' }).click()
  expect(await page.evaluate(() => (window as any).restarted)).toBe(true)
  await appUpdates.click()
  await expect(appUpdates).not.toBeChecked()
  await expect(page.getByRole('button', { name: 'Restart and update' })).toHaveCount(0)
  await expect(models).toBeChecked()
  await expect(page.getByRole('status')).toHaveCount(0)
  await page.getByLabel('Dictation').click()
  await page.getByLabel('Settings').click()
  await expect(appUpdates).not.toBeChecked()
  await expect(page.locator('.byline')).toContainText(`Version ${pkg.version}`)
})

test('macOS can hide and restore the menu icon without losing access to its actions', async ({
  page,
}) => {
  await desktop(page)
  await page.getByLabel('Settings').click()
  const toggle = page.getByRole('switch', { name: strings.en.showInMenuBar })
  await expect(toggle).toBeChecked()
  await page.evaluate(() => {
    ;(window as any).failSave = true
  })
  await toggle.click()
  await expect(page.getByRole('status')).toHaveText(strings.en.saveError)
  await expect(toggle).toBeChecked()
  await page.evaluate(() => {
    ;(window as any).failSave = false
  })
  await toggle.click()
  await expect(toggle).not.toBeChecked()
  await expect(page.getByText(/Spotlight/)).toBeVisible()
  await page.getByLabel('Dictation').click()
  await page.getByLabel('Settings').click()
  await expect(toggle).not.toBeChecked()
  await page.getByRole('button', { name: strings.en.file }).click()
  expect(await page.evaluate(() => (window as any).file)).toBe(true)
  await page.getByRole('button', { name: strings.en.check }).click()
  await expect(page.getByRole('status')).toHaveText(strings.en.checking)
  await page.getByRole('button', { name: strings.en.quit }).click()
  expect(await page.evaluate(() => (window as any).quit)).toBe(true)
  await toggle.click()
  await expect(toggle).toBeChecked()
  await expect(page.getByText(/Spotlight/)).toHaveCount(0)
})

test('the menu bar switch and Fn preset stay macOS-only', async ({ page }) => {
  await desktop(page, '', '', false, true, 'windows')
  await page.getByLabel('Settings').click()
  await expect(page.getByRole('switch', { name: strings.en.showInMenuBar })).toHaveCount(0)
  await page.getByRole('button', { name: strings.en.shortcut, exact: true }).click()
  await expect(page.getByRole('button', { name: 'Fn', exact: true })).toHaveCount(0)
})

test('all interfaces fit the minimum window', async ({ page }) => {
  await page.setViewportSize({ width: 520, height: 450 })
  await desktop(page)
  for (const locale of Object.keys(strings)) {
    await page.evaluate((lang) => (window as any).__TAURI_INTERNALS__.emit('locale', lang), locale)
    await expect(page.locator('html')).toHaveAttribute('lang', locale)
    await expect(page.locator('html')).toHaveAttribute(
      'dir',
      ['ar', 'ur', 'fa', 'he', 'ku-Sorani'].includes(locale) ? 'rtl' : 'ltr',
    )
    const overflow = await page.evaluate(() =>
      ['main', 'footer', '.prompt', '.studio'].filter((s) => {
        const el = document.querySelector(s)!
        return el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1
      }),
    )
    expect(overflow, locale).toEqual([])
  }
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.emit('locale', 'en'))
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await page.getByRole('button', { name: strings.en.language }).click()
  await page.getByRole('option', { name: strings.en.keyboardLanguage }).click()
  const failures = await page.evaluate(async (locales) => {
    const errors: string[] = []
    for (const locale of locales) {
      ;(window as any).__TAURI_INTERNALS__.emit('locale', locale)
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      const overflow = ['main', 'footer', '.prompt', '.studio'].filter((s) => {
        const el = document.querySelector(s)!
        return el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1
      })
      if (overflow.length) errors.push(locale + ':' + overflow.join(','))
    }
    return errors
  }, Object.keys(strings))
  expect(failures).toEqual([])
})

test('overlay shows level, timer and cancel', async ({ page }) => {
  await page.setViewportSize({ width: 350, height: 84 })
  await desktop(page, '#meter')
  await page.evaluate(() =>
    (window as any).__TAURI_INTERNALS__.emit('recording', {
      phase: 'listening',
      text: '',
      level: 0.7,
      seconds: 68,
    }),
  )
  await expect(page.locator('.pill time')).toHaveText('01:08')
  await expect(page.getByLabel('Cancel')).toBeVisible()
  await expect
    .poll(() => page.locator('.levels path').evaluate((el) => el.getBoundingClientRect().height))
    .toBeGreaterThan(10)
})

test('first launch prepares a bundled model without a download', async ({ page }) => {
  await desktop(page, '', 'ru')
  await expect(page.getByRole('progressbar')).toBeVisible()
  await expect(page.locator('.setup .sub')).toHaveText('🇷🇺 Русский')
  await expect(page.locator('.details span').first()).toHaveText('Загружено')
  await expect(page.locator('.details svg')).toHaveCount(0)
  await expect(page.locator('.duck svg')).toBeVisible()
  await expect(page.getByRole('button')).toHaveCount(0)
})

test('optional pack requires a click and shows received progress', async ({ page }) => {
  await desktop(page, '', 'download')
  await expect(page.locator('.setup .sub')).toHaveText('🇫🇷 Французский')
  const duck = await page.locator('.duck svg').elementHandle()
  await page.locator('.primary').click()
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '62')
  await expect(page.locator('.setup')).toContainText('62%')
  expect(await duck?.evaluate((element) => element.isConnected)).toBe(true)
})

test('every spoken language has a flag and a label', async ({ page }) => {
  await desktop(page, '', 'ru')
  const codes = engine.packs.flatMap((pack) => pack.languages)
  const labels = await page.evaluate(async (codes) => {
    const source = '/src/native.ts'
    const { languageFlag, languageName } = await import(source)
    return codes.map((code) => [languageFlag(code), languageName(code, 'ru')])
  }, codes)
  for (const [flag, name] of labels) {
    expect(flag, name).toMatch(/^\p{Regional_Indicator}{2}$/u)
    expect(name).toBeTruthy()
  }
})

test('setup animation loops and respects reduced motion', async ({ page }) => {
  await page.clock.install()
  await desktop(page, '', 'ru')
  const duck = page.locator('.duck svg')
  await expect(duck).toBeVisible()
  await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 500))
  const pose = () =>
    duck.evaluate((svg) =>
      Array.from(svg.querySelectorAll('g[transform]'), (g) => g.getAttribute('transform')).join(),
    )
  const first = await pose()
  await page.clock.runFor(1000)
  expect(await pose()).not.toBe(first)
  await page.clock.runFor(2200)
  const second = await pose()
  await page.clock.runFor(500)
  expect(await pose()).not.toBe(second)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect
    .poll(async () => {
      const still = await pose()
      await page.clock.runFor(700)
      return (await pose()) === still
    })
    .toBe(true)
})

test('single key, conflicted key, cancel and Push to Talk', async ({ page }) => {
  await desktop(page)
  await page.getByLabel('Settings').click()
  const edit = page.getByRole('button', { name: 'Shortcut', exact: true })
  const apply = page.getByRole('button', { name: 'Save' })
  await edit.click()
  await expect.poll(() => page.evaluate(() => (window as any).editing)).toBe(true)
  await page.keyboard.press('F7')
  await apply.click()
  await expect(page.getByRole('alert')).toHaveText(strings.en.shortcutError)
  await page.keyboard.press('F8')
  await expect(page.locator('.reserved')).toHaveText(strings.en.reserved)
  await apply.click()
  await expect(edit).toHaveText('F8')
  await expect.poll(() => page.evaluate(() => (window as any).editing)).toBe(false)
  await edit.click()
  await page.keyboard.press('Alt+Shift+KeyD')
  await expect(page.locator('.capture kbd')).toHaveText(['⌥', '⇧', 'D'])
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(edit).toHaveText('F8')
  await page.getByRole('switch', { name: 'Push to Talk' }).click()
  await page.getByLabel('Dictation').click()
  await expect(page.locator('.studio .sub')).toHaveCount(0)
  await expect(page.locator('kbd')).toHaveText('F8')
  await page.locator('.record').hover()
  await page.mouse.down()
  await expect(page.locator('h1')).toContainText('Listening')
  await page.mouse.move(6, 6)
  await page.mouse.up()
  await expect(page.locator('h1')).toHaveText(strings.en.ready)
  await expect(page.locator('.last')).toHaveText('Coffee at five?')
  await page.locator('.record').focus()
  await page.keyboard.down('Space')
  await expect(page.locator('h1')).toContainText('Listening')
  await page.keyboard.up('Space')
  await expect(page.locator('h1')).toHaveText(strings.en.ready)
  await page.getByLabel('Settings').click()
  await expect(page.getByRole('switch', { name: 'Push to Talk' })).toBeChecked()
})

test('Fn detects conflicts and saves after the key is available', async ({ page }) => {
  await desktop(page)
  await page.getByLabel('Settings').click()
  const edit = page.getByRole('button', { name: 'Shortcut', exact: true })
  const fn = page.getByRole('button', { name: 'Fn', exact: true })
  const save = page.getByRole('button', { name: 'Save' })

  for (const [issue, message] of [
    ['fnSystemConflict', `${strings.en.shortcutError} (macOS)`],
    ['fnPermission', strings.en.access],
  ]) {
    await page.evaluate((code) => {
      ;(window as any).fnShortcutIssue = code
    }, issue)
    await edit.click()
    await fn.click()
    await expect(page.getByRole('alert')).toHaveText(message)
    await expect(save).toBeDisabled()
    await page.keyboard.press('Escape')
    await expect(edit.locator('kbd')).toHaveText(['⌥', 'Space'])
  }

  await page.evaluate(() => {
    ;(window as any).fnShortcutIssue = undefined
  })
  await edit.click()
  await fn.click()
  await expect(page.locator('.reserved')).toHaveText(strings.en.hold)
  await expect(save).toBeEnabled()
  await save.click()
  await expect(edit).toHaveText('Fn')
  const hold = page.getByRole('switch', { name: strings.en.pushToTalk })
  await expect(hold).toBeChecked()
  await expect(hold).toBeDisabled()
  await edit.click()
  await page.keyboard.press('F8')
  await save.click()
  await expect(hold).toBeEnabled()
  await expect(hold).not.toBeChecked()
})

test('custom menus have keyboard navigation, search and accessible dismissal', async ({ page }) => {
  await page.setViewportSize({ width: 520, height: 450 })
  await desktop(page)
  await expect(page.locator('select')).toHaveCount(0)
  const language = page.getByRole('button', { name: strings.en.language })
  await language.click()
  const search = page.getByRole('combobox')
  await expect(search).toBeFocused()
  await search.fill('xyzxyz')
  await expect(page.getByRole('status')).toHaveText(strings.en.noResults)
  await search.fill('русс')
  await expect(page.getByRole('option')).toHaveCount(1)
  await page.keyboard.press('Enter')
  await expect(language).toHaveText('Russian')
  await page.getByRole('button', { name: 'Microphone' }).click()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: 'Microphone' })).toHaveText('USB microphone')
  await page.getByLabel('Settings').click()
  await page.getByRole('button', { name: strings.en.interface }).click()
  await expect(page.getByRole('option')).toHaveCount(Object.keys(strings).length + 1)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('listbox')).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible()
  await page.getByRole('button', { name: strings.en.language }).click()
  await expect(search).toBeFocused()
  await expect(page.locator('.picker[aria-hidden="false"]')).toBeInViewport({ ratio: 1 })
  await page.locator('.wordmark').click()
  await expect(page.getByRole('listbox')).toHaveCount(0)
})

test('spoken language can follow the keyboard layout and falls back to the manual choice', async ({
  page,
}) => {
  await desktop(page)
  const language = page.getByRole('button', { name: strings.en.language })
  await language.click()
  await expect(page.getByRole('option').first()).toContainText(strings.en.keyboardLanguage)
  await expect(page.getByRole('option')).toHaveCount(
    engine.packs.flatMap((p) => p.languages).length + 1,
  )
  await page.getByRole('option', { name: strings.en.keyboardLanguage }).click()
  await expect(language).toHaveText(strings.en.auto)
  await expect(language).toHaveAttribute('title', strings.en.keyboardLanguage)
  await expect(page.locator('.source .flag')).toHaveText('🌐')
  const selection = () =>
    page.evaluate(async () => {
      const { prefs } = await (window as any).__TAURI_INTERNALS__.invoke('snapshot')
      return [prefs.followKeyboard, prefs.lang]
    })
  expect(await selection()).toEqual([true, 'en'])
  await language.click()
  await page.getByRole('option', { name: 'English' }).click()
  expect(await selection()).toEqual([false, 'en'])
  await language.click()
  await page.getByRole('option', { name: strings.en.keyboardLanguage }).click()
  await language.click()
  await page.getByRole('option', { name: 'French' }).click()
  await page.getByRole('button', { name: 'Download' }).click()
  await expect(language).toHaveText('French')
  expect(await selection()).toEqual([false, 'fr'])
  await page.evaluate(() =>
    (window as any).__TAURI_INTERNALS__.emit('recording', {
      phase: 'listening',
      text: '',
      seconds: 2,
      level: 0.4,
      message: '',
      lang: 'ru',
    }),
  )
  await expect(page.locator('.source .flag')).toHaveText('🇷🇺')
  await page.evaluate(() =>
    (window as any).__TAURI_INTERNALS__.emit('recording', {
      phase: 'idle',
      text: '',
      seconds: 0,
      level: 0,
      message: '',
      lang: '',
    }),
  )
})

test('keyboard language option is hidden where the platform does not support it', async ({
  page,
}) => {
  await desktop(page, '', '', false, false)
  const language = page.getByRole('button', { name: strings.en.language })
  await language.click()
  await expect(page.getByRole('option')).toHaveCount(
    engine.packs.flatMap((p) => p.languages).length,
  )
  await expect(page.getByRole('option', { name: strings.en.keyboardLanguage })).toHaveCount(0)
})

test('dictation bar shows the language in use without overflowing', async ({ page }) => {
  await desktop(page, '#meter')
  for (const [size, width, height] of [
    ['small', 200, 78],
    ['medium', 350, 84],
    ['large', 446, 164],
    ['compact', 328, 44],
    ['compact', 328, 65],
  ] as const) {
    await page.setViewportSize({ width, height })
    await page.evaluate((size) => {
      const api = (window as any).__TAURI_INTERNALS__
      api.emit('shortbar', { size, position: null })
      api.emit('recording', {
        phase: 'listening',
        level: 0.5,
        seconds: 4,
        message: '',
        text: '',
        lang: 'ar',
      })
    }, size)
    const flag = page.locator('.pill .bar-flag')
    if (size === 'compact') {
      await expect(flag).toHaveCount(0)
      await expect(page.locator('.pill time')).toHaveText('00:04')
    } else {
      await expect(flag).toHaveText('🇸🇦')
      await expect(flag).toHaveAttribute('aria-label', 'Arabic')
    }
    expect(
      await page
        .locator('.pill')
        .evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight),
    ).toBe(true)
  }
})

test('top captions follow the newest words in both directions and clear between recordings', async ({
  page,
}) => {
  await desktop(page, '#meter')
  await page.setViewportSize({ width: 328, height: 65 })
  const line = page.locator('.inline-caption')
  for (const [lang, sample] of [
    ['en', 'Coffee at five? '],
    ['ar', 'هل نلتقي غداً؟ '],
  ]) {
    await page.evaluate(
      ({ lang, sample }) => {
        const api = (window as any).__TAURI_INTERNALS__
        api.emit('locale', 'ru')
        api.emit('shortbar', { size: 'compact', position: null })
        api.emit('recording', {
          phase: 'listening',
          lang,
          text: sample.repeat(16),
          level: 0.4,
          seconds: 12,
          message: '',
        })
      },
      { lang, sample },
    )
    await expect(line).toContainText(sample.trim())
    await expect
      .poll(() => line.evaluate((el) => el.scrollWidth - el.clientWidth - Math.abs(el.scrollLeft)))
      .toBeLessThan(2)
    expect(await line.evaluate((el) => el.getBoundingClientRect().top)).toBeGreaterThanOrEqual(37)
  }
  await expect(page.locator('.pill time')).toHaveText('00:12')
  await page.evaluate(() =>
    (window as any).__TAURI_INTERNALS__.emit('recording', {
      phase: 'starting',
      text: '',
      lang: 'en',
      level: 0,
      seconds: 0,
      message: '',
    }),
  )
  await expect(line).toHaveText(strings.ru.starting)
})

test('tray automatic language uses the fallback and switches back to manual', async ({ page }) => {
  await desktop(page)
  const action = (id: string) =>
    page.evaluate((id) => (window as any).__TAURI_INTERNALS__.emit('tray-action', id), id)
  const selection = () =>
    page.evaluate(async () => {
      const { prefs } = await (window as any).__TAURI_INTERNALS__.invoke('snapshot')
      return [prefs.followKeyboard, prefs.lang]
    })
  await action('lang:auto')
  await expect(page.getByRole('button', { name: strings.en.language })).toHaveText(strings.en.auto)
  await expect.poll(selection).toEqual([true, 'en'])
  await action('lang:en')
  await expect.poll(selection).toEqual([false, 'en'])
  await action('lang:auto')
  await action('lang:ru')
  await expect.poll(selection).toEqual([false, 'ru'])
})

test('tray controls language, microphone, recording and file actions', async ({ page }) => {
  await desktop(page)
  const action = (id: string) =>
    page.evaluate((id) => (window as any).__TAURI_INTERNALS__.emit('tray-action', id), id)
  await expect
    .poll(() => page.evaluate(() => (window as any).tray?.labels.length))
    .toBe(engine.packs.flatMap((p) => p.languages).length)
  await action('lang:ru')
  await expect(page.getByRole('button', { name: strings.en.language })).toHaveText('Russian')
  await action('device:USB microphone')
  await expect(page.getByRole('button', { name: strings.en.mic })).toHaveText('USB microphone')
  await action('lang:fr')
  await expect(page.locator('.setup .sub')).toContainText('French')
  await page.getByRole('button', { name: 'Cancel' }).click()
  await action('file')
  await expect.poll(() => page.evaluate(() => (window as any).file)).toBe(true)
  await action('startRecording')
  await expect(page.locator('h1')).toContainText('Listening')
  await page.getByRole('button', { name: 'Stop' }).click()
  await expect(page.locator('.message .voice-text')).toHaveText('Coffee at five?')
  await expect(page.locator('.studio .sub')).toHaveCount(0)
})

test('models, downloaded packs, cache and GRAM donation', async ({ page }) => {
  await desktop(page)
  await page.getByLabel('Settings').click()
  const first = page.locator('.settings .setting-group').first()
  await expect(first.getByRole('switch', { name: strings.en.pushToTalk })).toBeVisible()
  await page.getByRole('button', { name: 'Speech models' }).click()
  await expect(page.locator('.pack').first()).toContainText('English')
  await expect(page.locator('.pack').first().getByRole('button')).toHaveCount(0)
  await page.getByRole('searchbox').or(page.getByLabel('Search')).fill('deutsch')
  await expect(page.locator('.pack')).toHaveCount(1)
  await page.locator('.pack button').click()
  await page.locator('.setup .primary').click()
  await page.getByRole('button', { name: /Remove French/ }).click()
  await page.getByRole('button', { name: 'Remove', exact: true }).click()
  await expect(page.getByRole('button', { name: /Download French/ })).toBeVisible()
  await page.getByLabel('Settings').click()
  await page.getByRole('button', { name: 'App data', exact: true }).click()
  await expect(page.locator('.resident')).toContainText('Downloaded')
  await page.getByRole('button', { name: 'Clear' }).click()
  await expect(page.locator('.clear-cache')).toBeDisabled()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'GRAM QR' }).click()
  const address = 'UQC2Zg72IAKewj2icvbM7HJw58I5s7Mxs6ouTjug4KYntIpK'
  const dialog = page.getByRole('dialog')
  await expect(page.locator('.fund h2 svg')).toHaveCount(0)
  await expect(dialog).not.toContainText(strings.en.support)
  await expect(dialog.locator('svg title')).toHaveText(address)
  await dialog.getByRole('button', { name: 'Copy GRAM' }).click()
  await expect(dialog.locator('.wallet')).toHaveAccessibleName(strings.en.copied)
  await expect.poll(() => page.evaluate(() => (window as any).copied)).toBe(address)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible()
  await expect(page.locator('.byline')).toContainText('Ivan Kabanov')
  await expect(page.locator('.byline')).toContainText('Telegram')
})

test('QR dialog opens without highlighting the close button and keeps keyboard navigation', async ({
  page,
}) => {
  await desktop(page)
  await page.getByLabel('Settings').click()
  const trigger = page.getByRole('button', { name: 'GRAM QR' })
  const dialog = page.getByRole('dialog')
  const close = dialog.getByRole('button', { name: strings.en.cancel })
  await trigger.click()
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('heading')).toBeFocused()
  await expect(close).not.toBeFocused()
  await expect(dialog.locator('button:focus-visible')).toHaveCount(0)
  await close.click()
  await trigger.press('Enter')
  await expect(dialog).toBeVisible()
  await expect(close).not.toBeFocused()
  await expect(dialog.locator('button:focus-visible')).toHaveCount(0)
  await page.keyboard.press('Tab')
  await expect(close).toBeFocused()
  await expect(close).toHaveCSS('outline-style', 'solid')
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(trigger).toBeFocused()
})

test('shortcut dialog opens without a selection ring and accepts the first key immediately', async ({
  page,
}) => {
  await desktop(page)
  await page.getByLabel('Settings').click()
  const edit = page.getByRole('button', { name: 'Shortcut', exact: true })
  const dialog = page.getByRole('dialog')
  const capture = dialog.locator('.capture')
  await edit.click()
  await expect(dialog.getByRole('heading')).toBeFocused()
  await expect(capture).not.toBeFocused()
  await expect(capture).toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)')
  await page.keyboard.press('Control+Shift+Space')
  await expect(capture.locator('kbd')).toHaveText(['⌃', '⇧', 'Space'])
  await page.keyboard.press('Escape')
  await edit.press('Enter')
  await expect(dialog.getByRole('heading')).toBeFocused()
  await expect(dialog.locator('button:focus-visible')).toHaveCount(0)
  await page.keyboard.press('Tab')
  await expect(capture).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(edit).toBeFocused()
})

test('shortbar sizes, preview drag and reset persist', async ({ page }) => {
  await desktop(page)
  await page.getByLabel('Settings').click()
  const open = () => page.getByRole('button', { name: 'Dictation bar' }).click()
  await open()
  await expect(page.locator('.pill.medium time')).toBeVisible()
  await page.getByRole('button', { name: 'Small', exact: true }).click()
  await expect(page.locator('.pill.small')).toBeVisible()
  await expect(page.locator('.pill time')).toHaveCount(0)
  await page.getByRole('button', { name: 'Large' }).click()
  await expect(page.locator('.pill.large .voice-text')).toBeVisible()
  const bar = page.locator('.demo-drag')
  const before = (await bar.boundingBox())!
  await bar.hover()
  await page.mouse.down()
  await page.mouse.move(before.x + before.width / 2 + 24, before.y - 51, { steps: 6 })
  await page.mouse.up()
  await expect.poll(async () => (await bar.boundingBox())!.y).toBeLessThan(before.y - 65)
  await page.keyboard.press('Escape')
  await open()
  await expect(page.locator('.pill.large')).toBeVisible()
  await expect.poll(async () => (await bar.boundingBox())!.y).toBeLessThan(before.y - 65)
  await page.getByRole('button', { name: 'Reset position' }).click()
  await expect(page.getByRole('button', { name: 'Reset position' })).toBeDisabled()
  await expect.poll(async () => (await bar.boundingBox())!.y).toBeGreaterThan(before.y - 8)
  await page.getByRole('button', { name: strings.en.compact, exact: true }).click()
  const caption = page.locator('.pill.compact .inline-caption')
  await expect(caption).toBeVisible()
  await expect(caption).toHaveCSS('font-size', '12px')
  await expect(page.locator('.pill.compact time')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Reset position' })).toBeDisabled()
  await expect.poll(async () => (await bar.boundingBox())!.y).toBeLessThan(before.y - 40)
  await expect.poll(() => page.evaluate(() => (window as any).live ?? false)).toBe(false)
})

test('pending settings stay interactive and a failed write only rolls back its own edit', async ({
  page,
}) => {
  await desktop(page)
  await page.getByLabel('Settings').click()
  await page.evaluate(() => {
    const api = (window as any).__TAURI_INTERNALS__
    const original = api.invoke
    let fail = true
    api.trayChanges = 0
    api.invoke = async (command: string, args: any) => {
      if (command === 'refresh_tray') api.trayChanges++
      if (command === 'save' && fail) {
        fail = false
        return new Promise((_, reject) => {
          api.fail = () => reject('saveError')
        })
      }
      return original(command, args)
    }
  })
  const paste = page.getByRole('switch', { name: strings.en.paste })
  const talk = page.getByRole('switch', { name: 'Push to Talk' })
  await paste.click()
  await expect(paste).not.toBeChecked()
  await expect(page.locator('.settings button:disabled:visible')).toHaveCount(0)
  await expect(talk).toHaveCSS('opacity', '1')
  await talk.click()
  await expect(talk).toBeChecked()
  await expect(paste).not.toBeChecked()
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.fail())
  await expect(page.getByRole('status')).toHaveText(strings.en.saveError)
  await expect(paste).toBeChecked()
  await expect(talk).toBeChecked()
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const api = (window as any).__TAURI_INTERNALS__
        const { prefs } = await api.invoke('snapshot')
        return [prefs.paste, prefs.pushToTalk, api.trayChanges]
      }),
    )
    .toEqual([true, true, 0])
})

test('localized settings, preloaded stickers and two intact lines for the GRAM address', async ({
  page,
}) => {
  await page.setViewportSize({ width: 520, height: 450 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await desktop(page)
  const resources: string[] = []
  page.on('request', (request) => {
    if (request.resourceType() === 'script') resources.push(request.url())
  })
  await page.getByLabel('Settings').click()
  const logo = page.locator('.gram svg')
  const original = await logo.elementHandle()
  await expect(logo).toBeVisible()
  const checkLines = async (container: string) => {
    const lines = await page.locator(container + ' .wallet code span').evaluateAll((spans) =>
      spans.map((el) => {
        const range = document.createRange()
        range.selectNodeContents(el)
        return [
          el.textContent?.length,
          range.getClientRects().length,
          el.scrollWidth <= el.clientWidth + 1,
        ]
      }),
    )
    expect(lines).toEqual([
      [24, 1, true],
      [24, 1, true],
    ])
  }
  for (const [lang, t] of Object.entries(strings)) {
    await page.evaluate(
      (locale) => (window as any).__TAURI_INTERNALS__.emit('locale', locale),
      lang,
    )
    await expect(page.locator('html')).toHaveAttribute('lang', lang)
    await expect(page.locator('.byline .version')).toHaveText(t.version + ' ' + pkg.version)
    await expect(page.locator('.fund h2')).toHaveText(t.support)
    await expect(page.locator('.pages .shortbar')).toHaveText(t.shortbar)
    await expect(page.locator('.pages .cache')).toHaveText(t.cache)
    await checkLines('.fund')
  }
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.emit('locale', 'en'))
  await page.getByRole('button', { name: 'GRAM QR' }).click()
  await checkLines('.donation')
  await page.keyboard.press('Escape')
  await page.getByLabel('History').click()
  await expect(page.locator('.duck svg')).toBeVisible()
  await page.getByLabel('Settings').click()
  await expect(logo).toBeVisible()
  expect(await original?.evaluate((el) => el.isConnected)).toBe(true)
  expect(resources).toEqual([])
})

test('author profile opens from the signature by mouse or keyboard with a copy fallback', async ({
  page,
}) => {
  await desktop(page)
  await page.getByLabel('Settings').click()
  const link = page.getByRole('link', { name: 'GitHub @itskabanov' })
  const url = 'https://github.com/itskabanov'
  await expect(link).toHaveAttribute('href', url)
  await link.click()
  await expect.poll(() => page.evaluate(() => (window as any).profileVisits)).toBe(1)
  await link.press('Enter')
  await expect.poll(() => page.evaluate(() => (window as any).profileVisits)).toBe(2)
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible()
  await page.evaluate(() => {
    ;(window as any).noBrowser = true
  })
  await link.click()
  await page.getByRole('button', { name: 'Copy GitHub' }).click()
  await expect.poll(() => page.evaluate(() => (window as any).copied)).toBe(url)
})

test('waveform follows speech and settles during silence and recognition', async ({ page }) => {
  await page.clock.install()
  await desktop(page)
  await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 500))
  const emit = (phase: string, level: number) =>
    page.evaluate(
      ({ phase, level }) =>
        (window as any).__TAURI_INTERNALS__.emit('recording', {
          phase,
          level,
          text: 'Coffee',
          seconds: 5,
          message: '',
        }),
      { phase, level },
    )
  const meter = page.locator('.live-level .levels path')
  const height = () => meter.evaluate((el) => el.getBoundingClientRect().height)
  await emit('listening', 0)
  await expect(meter).toHaveCount(1)
  await page.clock.runFor(350)
  const paths = () =>
    page
      .locator('.wave path,.wave-mark path,.levels path')
      .evaluateAll((nodes) => nodes.map((n) => n.getAttribute('d')))
  const quiet = await height()
  const silent = await paths()
  await emit('listening', 0.02)
  await page.clock.runFor(400)
  expect(await paths()).toEqual(silent)
  await emit('listening', 1)
  const rising = []
  for (let i = 0; i < 5; i++) {
    await page.clock.runFor(16)
    rising.push(await height())
  }
  expect(quiet).toBeLessThan(1)
  expect(rising[0]).toBeLessThan(9)
  expect(rising[4]).toBeGreaterThan(12)
  expect(rising).toEqual([...rising].sort((a, b) => a - b))
  expect(new Set(rising).size).toBe(5)
  await emit('listening', 0)
  await page.clock.runFor(32)
  expect(await height()).toBeGreaterThan(10)
  await page.clock.runFor(200)
  expect(await paths()).toEqual(silent)
  await emit('listening', 0.8)
  await page.clock.runFor(120)
  expect(await paths()).not.toEqual(silent)
  await page.clock.runFor(350)
  expect(await paths()).toEqual(silent)
  await emit('transcribing', 0)
  await expect(page.locator('.signal .wave-mark')).toHaveCount(1)
  await expect(page.locator('.signal .spin')).toHaveCount(0)
  await page.clock.runFor(550)
  const part = await paths()
  await page.clock.runFor(140)
  const next = await paths()
  expect(next).toHaveLength(4)
  expect(next).toEqual(part)
  expect(next).toEqual(silent)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect
    .poll(async () => {
      const frozen = await paths()
      await page.clock.runFor(240)
      return JSON.stringify(await paths()) === JSON.stringify(frozen)
    })
    .toBe(true)
  await emit('idle', 0)
  await expect(meter).toHaveCount(0)
})

test('all overlay sizes keep the waveform and cancellation during recognition', async ({
  page,
}) => {
  await page.clock.install()
  await desktop(page, '#meter')
  for (const [size, width, height] of [
    ['small', 200, 78],
    ['medium', 350, 84],
    ['large', 446, 164],
    ['compact', 328, 44],
    ['compact', 328, 65],
  ] as const) {
    await page.setViewportSize({ width, height })
    await page.evaluate(
      (size) => (window as any).__TAURI_INTERNALS__.emit('shortbar', { size, position: null }),
      size,
    )
    const pill = page.locator('.pill.' + size)
    for (const phase of ['listening', 'transcribing']) {
      await page.evaluate(
        (phase) =>
          (window as any).__TAURI_INTERNALS__.emit('recording', {
            phase,
            level: phase === 'listening' ? 0.6 : 0,
            seconds: 4,
            message: '',
            text: '',
          }),
        phase,
      )
      await expect(pill).toHaveAttribute('data-phase', phase)
      await expect(pill.getByLabel('Cancel')).toBeVisible()
      await expect(pill.locator('.spin')).toHaveCount(0)
      await expect(pill.locator('.levels path')).toHaveAttribute('d', /^M/)
      await expect(pill.locator('time')).toHaveCount(size === 'small' ? 0 : 1)
      expect(
        await pill.evaluate(
          (el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight,
        ),
      ).toBe(true)
    }
    await expect(pill.locator('.wave-mark path')).toHaveAttribute('d', /^M/)
    await expect(pill.getByLabel('Stop')).toHaveCount(0)
    const line = pill.locator('.levels path')
    await page.clock.runFor(250)
    await expect
      .poll(() => line.evaluate((el) => el.getBoundingClientRect().height))
      .toBeLessThan(1)
    const still = await line.getAttribute('d')
    await page.clock.runFor(220)
    expect(await line.getAttribute('d')).toBe(still)
  }
  await page.evaluate(() =>
    (window as any).__TAURI_INTERNALS__.emit('recording', {
      phase: 'idle',
      level: 0,
      text: 'Coffee',
      seconds: 4,
      message: 'copied',
    }),
  )
  await expect(page.locator('.pill .receipt')).toHaveText('Copied')
  await expect(page.locator('.pill')).toHaveCSS('opacity', '0')
})

test('permission hints expire, return in Settings and detect grants without refocusing', async ({
  page,
}) => {
  await page.clock.install()
  await desktop(page, '', '', true)
  await page.evaluate(() => {
    const api = (window as any).__TAURI_INTERNALS__
    const original = api.invoke
    api.invoke = (command: string, data: any) =>
      ['access', 'microphone'].includes(command)
        ? Promise.resolve(!!api.granted)
        : original(command, data)
    window.dispatchEvent(new Event('focus'))
  })
  await page.getByLabel('Settings').click()
  const mic = page.getByRole('button', { name: strings.en.allowMic, exact: true })
  const access = page.getByRole('button', { name: strings.en.access, exact: true })
  await expect(mic).toBeVisible()
  await expect(access).toBeVisible()
  await page.clock.fastForward(5100)
  await expect(page.locator('.permission-hint[data-leaving=true]')).toHaveCount(2)
  await page.clock.fastForward(300)
  await expect(mic).toHaveCount(0)
  await expect(access).toHaveCount(0)
  await page.getByLabel('Dictation').click()
  await expect(mic).toBeVisible()
  await page.getByLabel('Settings').click()
  await expect(access).toBeVisible()
  await page.evaluate(() => {
    ;(window as any).__TAURI_INTERNALS__.granted = true
  })
  await page.clock.fastForward(800)
  await expect(page.locator('.permission-hint')).toHaveCount(0)
})

test('copy confirmation plays its exit and restarts on repeat copy', async ({ page }) => {
  await desktop(page)
  await page.locator('.record').click()
  await page.locator('.record').click()
  const copy = page.getByLabel('Copy', { exact: true })
  await copy.click()
  const toast = page.locator('.toast')
  await expect(toast).toHaveText('Copied')
  const first = await toast.elementHandle()
  const opacity = await toast.evaluate((el) => {
    const exit = el.getAnimations().find((a) => (a as CSSAnimation).animationName === 'copy-out')!
    exit.pause()
    const timing = exit.effect!.getComputedTiming()
    exit.currentTime = timing.delay + Number(timing.duration) * 0.5
    return Number(getComputedStyle(el).opacity)
  })
  expect(opacity).toBeGreaterThan(0)
  expect(opacity).toBeLessThan(1)
  await copy.click()
  expect(await first?.evaluate((el) => el.isConnected)).toBe(false)
  await expect(toast).toHaveCount(0)
})

test('interface languages have flags, search and independent automatic selection', async ({
  page,
}) => {
  await desktop(page)
  await page.getByLabel('Settings').click()
  await page.getByRole('button', { name: strings.en.interface }).click()
  const flags = await page.getByRole('option').locator('.flag').allTextContents()
  expect(flags.shift()).toBe('🌐')
  expect(flags).toHaveLength(engine.packs.flatMap((p) => p.languages).length)
  for (const flag of flags) expect(flag).toMatch(/^\p{Regional_Indicator}{2}$/u)
  await page.locator('.picker input').fill('Hebrew')
  await page.getByRole('option', { name: 'עברית' }).click()
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await expect(page.getByRole('heading', { name: strings.he.settings })).toBeVisible()
  const selection = () =>
    page.evaluate(async () => {
      const { prefs, installed } = await (window as any).__TAURI_INTERNALS__.invoke('snapshot')
      return [prefs.interfaceLanguage, prefs.lang, installed]
    })
  expect(await selection()).toEqual(['he', 'en', ['ru', 'en', 'uk']])
  const picker = page.getByRole('button', { name: strings.he.interface })
  await expect(picker).toContainText('🇮🇱')
  await picker.click()
  await page.getByRole('option', { name: strings.he.auto }).click()
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  expect(await selection()).toEqual([null, 'en', ['ru', 'en', 'uk']])
})

test('overlay stays centered across fast finishes and cancels stale confirmations', async ({
  page,
}) => {
  await desktop(page, '#meter')
  for (const [size, width, height] of [
    ['small', 200, 78],
    ['medium', 350, 84],
    ['large', 446, 164],
    ['compact', 328, 44],
    ['compact', 328, 65],
  ] as const) {
    await page.setViewportSize({ width, height })
    await page.evaluate((size) => {
      const api = (window as any).__TAURI_INTERNALS__
      api.emit('shortbar', { size, position: null })
      api.emit('recording', { phase: 'starting', level: 0, text: '', seconds: 0, message: '' })
    }, size)
    await expect(page.locator('.pill.' + size)).toHaveAttribute('data-phase', 'starting')
    const result = await page.evaluate(async () => {
      const api = (window as any).__TAURI_INTERNALS__
      const emit = (phase: string) =>
        api.emit('recording', {
          phase,
          level: 0.7,
          text: phase === 'starting' ? '' : 'Hello world',
          seconds: 1,
          message: phase === 'idle' ? 'copied' : '',
        })
      let delta = 0
      const phases: string[] = []
      const watch = async (ms: number) => {
        const until = performance.now() + ms
        do {
          await new Promise(requestAnimationFrame)
          const pill = document.querySelector<HTMLElement>('.pill')!
          const rect = pill.getBoundingClientRect()
          delta = Math.max(delta, Math.abs(rect.y + rect.height / 2 - innerHeight / 2))
          const phase = pill.dataset.phase!
          if (phases.at(-1) !== phase) phases.push(phase)
        } while (performance.now() < until)
      }
      await watch(86)
      emit('listening')
      await watch(140)
      emit('transcribing')
      await watch(35)
      emit('idle')
      await watch(420)
      emit('starting')
      await watch(90)
      emit('transcribing')
      await watch(36)
      emit('idle')
      await watch(42)
      emit('listening')
      await watch(310)
      return { delta, phases }
    })
    expect(result.delta, size).toBeLessThan(1)
    expect(result.phases, size).toEqual([
      'starting',
      'listening',
      'transcribing',
      'idle',
      'starting',
      'transcribing',
      'listening',
    ])
    await expect(page.locator('.receipt')).toHaveCount(0)
  }
})

test('statistics update on completion, respond to the keyboard and clear separately', async ({
  page,
}) => {
  await desktop(page)
  await page.getByLabel('Statistics').click()
  await expect(page.locator('.stats-empty')).toContainText(strings.en.noStats)
  await page.evaluate(() => {
    const now = new Date()
    const key = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()))
      .toISOString()
      .slice(0, 10)
    ;(window as any).statistics = {
      [key]: { words: 3, millis: 1500, dictations: 1, hours: { 12: 3 } },
    }
    ;(window as any).__TAURI_INTERNALS__.emit('recording', {
      phase: 'idle',
      text: 'Coffee at five?',
      seconds: 1,
      level: 0,
      message: '',
    })
  })
  await expect(page.locator('.stats-summary strong')).toHaveText('3')
  await expect(page.locator('.stats-metrics dd')).toHaveText(['120', '00:02', '1'])
  const savings = page.locator('.saved-time button')
  await expect(savings).toContainText('3 sec')
  await savings.click()
  await page.getByRole('option', { name: '60 words per minute', exact: true }).click()
  await expect(savings).toContainText('2 sec')
  await page.getByLabel('History').click()
  await page.getByLabel('Statistics').click()
  await expect(savings).toHaveAttribute('title', /60 words per minute/)
  await page.getByRole('button', { name: 'Today', exact: true }).click()
  await expect(page.locator('.stats-slot')).toHaveCount(24)
  await page.getByRole('slider').press('Home')
  await expect(page.getByRole('slider')).toHaveAttribute('aria-valuenow', '0')
  await page.getByRole('slider').press('ArrowRight')
  await expect(page.getByRole('slider')).toHaveAttribute('aria-valuenow', '1')
  await page.locator('.stats-slot').nth(12).hover()
  await expect(page.locator('.stats-range')).toContainText('12:00 · 3')
  await page.getByRole('button', { name: 'Yesterday' }).click()
  await expect(page.locator('.stats-summary strong')).toHaveText('0')
  await page.getByRole('button', { name: '30 days' }).click()
  await expect(page.locator('.stats-slot')).toHaveCount(30)
  await page.getByRole('button', { name: 'Clear', exact: true }).click()
  await expect(page.getByRole('button', { name: 'All time' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.locator('.stats-summary strong')).toHaveText('3')
  await page.getByRole('button', { name: 'Clear', exact: true }).click()
  await page.getByRole('button', { name: 'Clear', exact: true }).click()
  await expect(page.locator('.stats-summary strong')).toHaveText('0')
  await page.getByLabel('History').click()
  await expect(page.locator('article p')).toHaveText('Coffee at five?')
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.emit('navigate', 'statistics'))
  await expect(page.locator('.stats-empty')).toBeVisible()
})

test('statistics fit all interface languages at the minimum window size', async ({ page }) => {
  await page.setViewportSize({ width: 520, height: 450 })
  await desktop(page)
  await page.evaluate(() => {
    const now = new Date()
    const key = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()))
      .toISOString()
      .slice(0, 10)
    ;(window as any).statistics = {
      [key]: { words: 1205, millis: 600000, dictations: 24, hours: { 12: 1205 } },
    }
  })
  await page.getByLabel('Statistics').click()
  await expect(page.locator('.stats-plot')).toBeVisible()
  const failures = await page.evaluate(async (locales) => {
    const errors: string[] = []
    for (const locale of locales) {
      ;(window as any).__TAURI_INTERNALS__.emit('locale', locale)
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      const el = document.querySelector('.statistics')!
      if (
        !el ||
        !el.querySelector('h1')?.textContent ||
        el.scrollWidth > el.clientWidth + 1 ||
        el.scrollHeight > el.clientHeight + 1
      )
        errors.push(locale)
    }
    return errors
  }, Object.keys(strings))
  expect(failures).toEqual([])
})

test('top hold reveals controls on hover without moving timer or caption', async ({ page }) => {
  await desktop(page, '#meter')
  for (const height of [44, 65]) {
    await page.setViewportSize({ width: 328, height })
    await page.evaluate(() => {
      const api = (window as any).__TAURI_INTERNALS__
      api.emit('shortbar', { size: 'compact', position: null })
      api.emit('recording', { holding: true, phase: 'listening', seconds: 73,
        level: 0.7, text: 'GitHub и Microsoft', lang: 'ru', message: '' })
    })
    const bar = page.locator('.pill.compact')
    await page.mouse.move(350, 90)
    await expect(bar.locator('.bar-flag')).toHaveCount(0)
    const controls = bar.locator('button')
    await expect(controls).toHaveCount(2)
    await expect(controls.first()).toHaveCSS('opacity', '0')
    const timer = await bar.locator('time').boundingBox()
    const caption = await bar.locator('.inline-caption').boundingBox()
    // Enter while WebKit still believes the pointer is outside.
    await page.evaluate(() => { (window as any).nativeOver = true })
    await expect(controls.first()).toHaveCSS('opacity', '1')
    await page.mouse.move(18, 18)
    for (const control of await controls.all()) {
      await expect(control).toHaveCSS('opacity', '1')
      await control.click({ trial: true })
    }
    await expect(bar.locator('.levels')).toBeHidden()
    expect(await bar.locator('time').boundingBox()).toEqual(timer)
    expect(await bar.locator('.inline-caption').boundingBox()).toEqual(caption)
    // A click followed by a missed DOM leave must not pin the controls.
    await page.mouse.click(160, 18)
    await page.evaluate(() => { (window as any).nativeOver = false })
    await expect(bar.locator('.levels')).toBeVisible()
    await expect(controls.last()).toHaveCSS('opacity', '0')
    await expect(bar.locator('time')).toHaveText('01:13')
    await expect(bar.locator('time')).toHaveCSS('font-size', '11px')
    await expect(bar.locator('.inline-caption')).toHaveCSS('font-size', '12px')
    await expect(bar.locator('.levels')).toHaveCSS('color', 'rgb(255, 255, 255)')
    await expect(bar.locator('.inline-caption')).toHaveText('GitHub и Microsoft')
    expect(await bar.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true)
  }
})
