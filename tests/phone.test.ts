import assert from 'node:assert/strict'
import { test } from 'node:test'
import { enterLandscapeFullscreen, keyboardInset, leaveLandscapeFullscreen, phoneMode, rotateBlocked } from '../src/client/phone.js'

test('a touch device with a short side under 500px is a phone, and its width decides the orientation', () => {
  assert.equal(phoneMode({ coarse: true, screenShort: 390, width: 844 }), 'landscape')
  assert.equal(phoneMode({ coarse: true, screenShort: 390, width: 390 }), 'portrait')
  assert.equal(phoneMode({ coarse: true, screenShort: 320, width: 568 }), 'landscape')
  assert.equal(phoneMode({ coarse: true, screenShort: 430, width: 932 }), 'landscape')
})

test('the on-screen keyboard never turns an upright phone into a landscape one', () => {
  // Width is unchanged by the keyboard; only the height shrinks.
  assert.equal(phoneMode({ coarse: true, screenShort: 390, width: 390 }), 'portrait')
})

test('desktops and tablets keep their layout', () => {
  assert.equal(phoneMode({ coarse: false, screenShort: 900, width: 1440 }), null)
  assert.equal(phoneMode({ coarse: false, screenShort: 390, width: 844 }), null, 'a small desktop window is not a phone')
  assert.equal(phoneMode({ coarse: true, screenShort: 768, width: 1024 }), null, 'a tablet')
  assert.equal(phoneMode({ coarse: true, screenShort: 820, width: 820 }), null)
  assert.equal(phoneMode({ coarse: true, screenShort: 0, width: 800 }), null, 'an unknown screen size')
})

test('only an upright phone in a match is blocked behind the rotate overlay', () => {
  assert.equal(rotateBlocked('portrait', true), true)
  assert.equal(rotateBlocked('portrait', false), false, 'the lobby stays usable upright')
  assert.equal(rotateBlocked('landscape', true), false)
  assert.equal(rotateBlocked(null, true), false)
})

test('keyboard height is the gap between the layout and visual viewports', () => {
  assert.equal(keyboardInset(390, 390), 0)
  assert.equal(keyboardInset(390, 170), 220)
  assert.equal(keyboardInset(390, 150, 20), 220, 'the visual viewport can be scrolled down')
  assert.equal(keyboardInset(844, 810), 0, 'browser chrome sliding away is not a keyboard')
})

test('fullscreen then landscape lock are requested in order, with the navigation bar hidden', async () => {
  const calls: string[] = []
  const doc = {
    fullscreenElement: null,
    documentElement: { requestFullscreen: async (options?: { navigationUI?: string }) => { calls.push(`fullscreen:${options?.navigationUI}`) } },
  }
  const scr = { orientation: { lock: async (value: string) => { calls.push(`lock:${value}`) } } }
  await enterLandscapeFullscreen(doc, scr)
  assert.deepEqual(calls, ['fullscreen:hide', 'lock:landscape'])
})

test('a browser without fullscreen or orientation lock, or one that refuses both, does not throw', async () => {
  await enterLandscapeFullscreen({ documentElement: {} }, {})
  await enterLandscapeFullscreen(
    { documentElement: { requestFullscreen: async () => { throw new Error('denied') } } },
    { orientation: { lock: async () => { throw new Error('NotSupportedError') } } },
  )
  await leaveLandscapeFullscreen({ documentElement: {}, exitFullscreen: async () => { throw new Error('not fullscreen') }, fullscreenElement: {} as Element },
    { orientation: { unlock: () => { throw new Error('unsupported') } } })
})

test('the lock is still tried when fullscreen was already on, and leaving unlocks then exits', async () => {
  const calls: string[] = []
  const doc = {
    fullscreenElement: {} as Element,
    documentElement: { requestFullscreen: async () => { calls.push('fullscreen') } },
    exitFullscreen: async () => { calls.push('exit') },
  }
  const scr = { orientation: { lock: async () => { calls.push('lock') }, unlock: () => { calls.push('unlock') } } }
  await enterLandscapeFullscreen(doc, scr)
  await leaveLandscapeFullscreen(doc, scr)
  assert.deepEqual(calls, ['lock', 'unlock', 'exit'])
})
