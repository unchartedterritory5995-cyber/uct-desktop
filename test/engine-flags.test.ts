import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { applyEngineFlags, ENGINE_FLAGS_ENV, PRESET_JS_FLAGS, resolveEngineFlags, type CommandLineLike } from '../src/main/engine-flags'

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
  it('is OFF by default: unset, empty, blank and 0 ask for nothing', () => {
    for (const v of [undefined, '', '   ', '0']) expect(resolveEngineFlags(v)).toEqual({ jsFlags: [], switches: [] })
  })
  it('1 is the preset', () => {
    expect(resolveEngineFlags('1')).toEqual({ jsFlags: [...PRESET_JS_FLAGS], switches: [] })
    expect(PRESET_JS_FLAGS).toEqual(['--max-semi-space-size=64'])
  })
  it('takes allowed flags inside their bounds, and the renderer-priority token', () => {
    expect(resolveEngineFlags(' --max-semi-space-size=128  --semi-space-growth-factor=4 keep-renderer-priority ')).toEqual({
      jsFlags: ['--max-semi-space-size=128', '--semi-space-growth-factor=4'],
      switches: ['disable-renderer-backgrounding'],
    })
    expect(resolveEngineFlags('keep-renderer-priority')).toEqual({ jsFlags: [], switches: ['disable-renderer-backgrounding'] })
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
  it('appends nothing when nothing was asked', () => {
    const { cmd, appended } = fakeCmd()
    expect(applyEngineFlags(cmd, resolveEngineFlags(undefined))).toBe('')
    expect(appended).toEqual([])
  })
  it('appends --js-flags and the switches', () => {
    const { cmd, appended } = fakeCmd()
    expect(applyEngineFlags(cmd, resolveEngineFlags('--max-semi-space-size=64 keep-renderer-priority'))).toBe('--max-semi-space-size=64')
    expect(appended).toEqual([
      ['disable-renderer-backgrounding', undefined],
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
    applyEngineFlags(cmd, resolveEngineFlags('keep-renderer-priority'))
    expect(appended).toEqual([])
  })
})

describe('wiring', () => {
  it('the main process applies the flags from the env before the app is ready', () => {
    const src = readFileSync(new URL('../src/main/index.ts', import.meta.url), 'utf8')
    expect(ENGINE_FLAGS_ENV).toBe('UCT_DESKTOP_JSFLAGS')
    const apply = src.indexOf('applyEngineFlags(app.commandLine, ef)')
    const resolve = src.indexOf('resolveEngineFlags(process.env[ENGINE_FLAGS_ENV])')
    expect(resolve).toBeGreaterThan(0)
    expect(apply).toBeGreaterThan(resolve)
    // before anything that waits for ready or opens a window
    const firstReady = src.indexOf('whenReady(')
    expect(firstReady).toBeGreaterThan(apply)
    expect(src.indexOf("app.on('ready'")).toSatisfy((i: number) => i < 0 || i > apply)
  })
})
