// Lane DK: "Recent tickers" in the Jump List (capability `recent-symbols`): the shape check (preload AND main), the
// Jump List built from them, the store that keeps them across launches, and the wiring (sign-out forgets them).
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { jumpList, createRecentStore, RECENT_CATEGORY } from '../src/main/jump-list'
import { MAX_RECENT, toRecentSymbols } from '../src/shared/deep-links'
import { openPathFromArgv } from '../src/shared/app-path'
import { registerBridgeHandlers } from '../src/main/bridge/handlers'
import { buildBridge, type IpcRendererLike } from '../src/preload/bridge'
import { CHANNELS, hasDesktopFeature } from '../src/shared/contract'

const O = 'https://uctintelligence.com'
const EXE = 'C:\\Users\\m\\AppData\\Local\\Programs\\uct-desktop\\UCT Intelligence.exe'

describe('the recent tickers that may cross', () => {
  it('keeps tickers only, cleaned, without repeats, at most six', () => {
    expect(toRecentSymbols(['nvda', '$AMD', 'NVDA', 'BRK.B'])).toEqual(['NVDA', 'AMD', 'BRK.B'])
    expect(toRecentSymbols(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'])).toHaveLength(MAX_RECENT)
    expect(toRecentSymbols(['javascript:alert(1)', '/api/x', 'https://evil.example', '', 7, null, 'ECON:USCPI', '$IDX:SEMIS', 'NVDA'])).toEqual(['NVDA'])
    expect(toRecentSymbols([])).toEqual([])
    for (const bad of ['NVDA', null, {}, 3, new Array(51).fill('A')]) expect(toRecentSymbols(bad)).toBeNull()
  })
})

describe('the Jump List', () => {
  it('puts the recent tickers above the tasks, each opening its chart', () => {
    const [recent, tasks] = jumpList(EXE, ['NVDA', 'AMD'])
    expect(recent).toMatchObject({ type: 'custom', name: RECENT_CATEGORY })
    const items = (recent as { items: { title: string; args: string; program: string }[] }).items
    expect(items.map((i) => i.title)).toEqual(['NVDA', 'AMD'])
    expect(items.map((i) => openPathFromArgv([i.args]))).toEqual(['/charts?sym=NVDA&qa=symbol', '/charts?sym=AMD&qa=symbol'])
    for (const i of items) expect(i.program).toBe(EXE)
    expect(tasks.type).toBe('tasks')
    expect(tasks.items.map((i) => i.title)).toEqual(['Search', 'Alerts', 'Today', 'Morning Wire', 'Charts'])
  })
  it('has no Recent tickers category without tickers (sign-out), and leaves out what the member removed', () => {
    expect(jumpList(EXE, []).map((c) => c.type)).toEqual(['tasks'])
    const removed = jumpList(EXE, ['NVDA'])[0].items[0].args
    expect(jumpList(EXE, ['NVDA'], [removed]).map((c) => c.type)).toEqual(['tasks'])
    expect((jumpList(EXE, ['NVDA', 'AMD'], [removed])[0] as { items: { title: string }[] }).items.map((i) => i.title)).toEqual(['AMD'])
  })
})

describe('the store', () => {
  const memFs = (init?: string) => {
    const files = new Map<string, string>(init ? [['r.json', init]] : [])
    return { files, fs: { readFile: (f: string) => { const v = files.get(f); if (v === undefined) throw new Error('ENOENT'); return v }, writeFile: (f: string, d: string) => void files.set(f, d) } }
  }
  it('reads the last list back, writes only a change, and forgets on []', () => {
    const { files, fs } = memFs('["NVDA","bad ticker","AMD"]')
    const s = createRecentStore('r.json', fs)
    expect(s.get()).toEqual(['NVDA', 'AMD'])
    expect(s.set(['NVDA', 'AMD'])).toBe(false)
    expect(s.set(['TSLA', 'NVDA'])).toBe(true)
    expect(JSON.parse(files.get('r.json')!)).toEqual(['TSLA', 'NVDA'])
    expect(s.set([])).toBe(true)
    expect(JSON.parse(files.get('r.json')!)).toEqual([])
  })
  it('starts empty on a missing or broken file', () => {
    expect(createRecentStore('r.json', memFs().fs).get()).toEqual([])
    expect(createRecentStore('r.json', memFs('{oops').fs).get()).toEqual([])
  })
})

describe('the bridge', () => {
  it('the page sends only checked tickers, and only with the capability', () => {
    const sent: unknown[][] = []
    const ipc: IpcRendererLike = { invoke: async () => null, send: (c, ...a) => void sent.push([c, ...a]), on: () => {}, removeListener: () => {} }
    const b = buildBridge(ipc, O, O)!
    expect(hasDesktopFeature('recent-symbols', b)).toBe(true)
    b.setRecentSymbols(['nvda', 'javascript:x'])
    b.setRecentSymbols('NVDA' as never)
    expect(sent).toEqual([[CHANNELS.setRecentSymbols, ['NVDA']]])
  })
  it('the main process checks again and refuses another origin', () => {
    const on = new Map<string, (e: unknown, ...a: unknown[]) => void>()
    const got: string[][] = []
    registerBridgeHandlers({ handle: () => {}, on: (c, l) => void on.set(c, l as never) }, { origin: O, getInfo: () => ({ appVersion: '1', platform: 'win32' }), onAckBeforeQuit: () => {}, setRecentSymbols: (l) => void got.push(l) })
    const ev = (url: string) => ({ senderFrame: { url, parent: null }, sender: { id: 1 } })
    on.get(CHANNELS.setRecentSymbols)!(ev(`${O}/charts`), ['amd', '<b>'])
    on.get(CHANNELS.setRecentSymbols)!(ev('https://evil.example/'), ['TSLA'])
    on.get(CHANNELS.setRecentSymbols)!(ev(`${O}/charts`), 'TSLA')
    expect(got).toEqual([['AMD']])
  })
})

describe('wiring', () => {
  const src = readFileSync(join(__dirname, '..', 'src', 'main', 'index.ts'), 'utf8')
  it('draws the Jump List from the store and redraws on a change from the site', () => {
    expect(src).toMatch(/app\.setJumpList\(jumpList\(process\.execPath, recentStore\.get\(\), removed\)\)/)
    expect(src).toMatch(/registerBridgeHandlers\(ipcMain, \{[\s\S]*?setRecentSymbols,/)
  })
  it('Reset app data with sign-out forgets the tickers', () => {
    expect(src).toMatch(/if \(cookies\) setRecentSymbols\(\[\]\)/)
  })
})
