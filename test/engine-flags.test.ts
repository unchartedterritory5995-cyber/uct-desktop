import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { applyEngineFlags, ENGINE_FLAGS_ENV, KEEP_RENDERER_ENV, KEEP_RENDERER_SWITCHES, PRESET_JS_FLAGS, resolveEngineFlags, type CommandLineLike } from '../src/main/engine-flags'

function fakeCmd(initial: Record<string, string> = {}) {
  const sw = new Map(Object.entries(initial))
  const appended: [string, string | undefined][] = []
  const cmd: CommandLineLike = {
    hasSwitch: (n) => sw.has(n),
    getSwitchValue: (n) => sw.get(n) ?? '',
    appendSwitch: (n, v) => {
      appended.push([n, v])
      sw.set(n, v ?? '') // Chromium keeps one value per switch: the last one wins
    },
  }
  return { cmd, sw, appended }
}

describe('resolveEngineFlags', () => {
  it('the preset is ON by default: unset, empty, blank and 1 all ask for it', () => {
    for (const v of [undefined, '', '   ', '1', ' 1 ']) expect(resolveEngineFlags(v)).toEqual({ jsFlags: [...PRESET_JS_FLAGS], switches: [] })
    expect(PRESET_JS_FLAGS).toEqual(['--max-semi-space-size=64'])
  })
  it('0 is the kill switch: no JS flag at all', () => {
    for (const v of ['0', ' 0 ']) expect(resolveEngineFlags(v)).toEqual({ jsFlags: [], switches: [] })
  })
  it('takes allowed flags inside their bounds', () => {
    expect(resolveEngineFlags(' --max-semi-space-size=128  --semi-space-growth-factor=4 ')).toEqual({
      jsFlags: ['--max-semi-space-size=128', '--semi-space-growth-factor=4'],
      switches: [],
    })
  })
  it('the renderer switches are their own setting, OFF unless exactly 1, and are the rig\'s two switches', () => {
    expect(KEEP_RENDERER_SWITCHES).toEqual(['disable-renderer-backgrounding', 'disable-backgrounding-occluded-windows'])
    for (const v of [undefined, '', '0', 'true', 'yes', '2']) expect(resolveEngineFlags(undefined, v).switches).toEqual([])
    expect(resolveEngineFlags('0', ' 1 ')).toEqual({ jsFlags: [], switches: [...KEEP_RENDERER_SWITCHES] })
    expect(resolveEngineFlags(undefined, '1')).toEqual({ jsFlags: [...PRESET_JS_FLAGS], switches: [...KEEP_RENDERER_SWITCHES] })
    expect(resolveEngineFlags('1', '1')).toEqual({ jsFlags: [...PRESET_JS_FLAGS], switches: [...KEEP_RENDERER_SWITCHES] })
    // a refused JSFLAGS value never takes the renderer setting down with it
    expect(resolveEngineFlags('--expose-gc', '1')).toEqual({ jsFlags: [], switches: [...KEEP_RENDERER_SWITCHES], refused: '--expose-gc' })
    // the old token is not a JS flag
    expect(resolveEngineFlags('keep-renderer-priority').refused).toBe('keep-renderer-priority')
  })
  it('refuses the WHOLE value on any unknown, out-of-bounds, repeated or malformed token', () => {
    for (const [v, bad] of [
      ['--max-semi-space-size=64 --expose-gc', '--expose-gc'],
      ['--max-semi-space-size=64 --allow-natives-syntax=1', '--allow-natives-syntax=1'],
      ['--max-semi-space-size=1024', '--max-semi-space-size=1024'],
      ['--max-old-space-size=100', '--max-old-space-size=100'],
      ['--max-semi-space-size=64 --max-semi-space-size=32', '--max-semi-space-size=32'],
      ['--max-semi-space-size=6.5', '--max-semi-space-size=6.5'],
      ['max-semi-space-size=64', 'max-semi-space-size=64'],
      ['--constructor=1', '--constructor=1'],
      ['toString', 'toString'],
    ] as const) {
      expect(resolveEngineFlags(v)).toEqual({ jsFlags: [], switches: [], refused: bad })
    }
  })
})

describe('applyEngineFlags', () => {
  it('appends nothing when nothing was asked (the kill switch)', () => {
    const { cmd, appended } = fakeCmd()
    expect(applyEngineFlags(cmd, resolveEngineFlags('0'))).toBe('')
    expect(appended).toEqual([])
  })
  it('appends --js-flags and the switches', () => {
    const { cmd, appended } = fakeCmd()
    expect(applyEngineFlags(cmd, resolveEngineFlags('--max-semi-space-size=64', '1'))).toBe('--max-semi-space-size=64')
    expect(appended).toEqual([
      ['disable-renderer-backgrounding', undefined],
      ['disable-backgrounding-occluded-windows', undefined],
      ['js-flags', '--max-semi-space-size=64'],
    ])
  })
  it('keeps a --js-flags already on the command line (one value per switch: a second would replace it)', () => {
    const { cmd, sw } = fakeCmd({ 'js-flags': '--trace-gc', 'disable-renderer-backgrounding': '' })
    expect(applyEngineFlags(cmd, resolveEngineFlags('1'))).toBe('--trace-gc --max-semi-space-size=64')
    expect(sw.get('js-flags')).toBe('--trace-gc --max-semi-space-size=64')
  })
  it('does not append a switch the command line already has', () => {
    const { cmd, appended } = fakeCmd({ 'disable-renderer-backgrounding': '' })
    applyEngineFlags(cmd, resolveEngineFlags('0', '1'))
    expect(appended).toEqual([['disable-backgrounding-occluded-windows', undefined]])
  })
})

describe('wiring', () => {
  it('the main process applies the flags from the env before the app is ready', () => {
    const src = readFileSync(new URL('../src/main/index.ts', import.meta.url), 'utf8')
    expect(ENGINE_FLAGS_ENV).toBe('UCT_DESKTOP_JSFLAGS')
    expect(KEEP_RENDERER_ENV).toBe('UCT_DESKTOP_KEEP_RENDERER')
    const apply = src.indexOf('applyEngineFlags(app.commandLine, ef)')
    const resolve = src.indexOf('resolveEngineFlags(process.env[ENGINE_FLAGS_ENV], process.env[KEEP_RENDERER_ENV])')
    expect(resolve).toBeGreaterThan(0)
    expect(apply).toBeGreaterThan(resolve)
    // before anything that waits for ready or opens a window
    const firstReady = src.indexOf('whenReady(')
    expect(firstReady).toBeGreaterThan(apply)
    expect(src.indexOf("app.on('ready'")).toSatisfy((i: number) => i < 0 || i > apply)
  })
})
