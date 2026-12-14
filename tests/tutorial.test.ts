import assert from 'node:assert/strict'
import { test } from 'node:test'
import { GENERAL_STEP, TUTORIAL_STEPS, activeSteps, pickCardBeside, pickCardTop } from '../src/client/tutorial.js'

test('the general step is added only when the order box is present', () => {
  assert.equal(activeSteps(false), TUTORIAL_STEPS)
  assert.equal(activeSteps(true).at(-1), GENERAL_STEP)
})

test('the card moves off the control its text mentions', () => {
  const suggest = { top: 350, bottom: 380 }
  // Below does not fit, above would cover the button, so it goes to the top of the screen.
  assert.equal(pickCardTop([640, 230, 10], 170, 664, suggest), 10)
  // Below fits and clears the button.
  assert.equal(pickCardTop([400, 100, 10], 170, 664, suggest), 400)
  // Nothing to avoid keeps the first candidate that fits.
  assert.equal(pickCardTop([640, 230, 10], 170, 664, null), 230)
})

test('on a short screen the card goes beside the control, centered on it, and clear of the button it names', () => {
  const viewport = { width: 844, height: 390 }
  const anchor = { left: 90, top: 263, right: 250, bottom: 378 }
  // Right of the control, with its top lifted so the card stays on screen.
  assert.deepEqual(pickCardBeside(anchor, 290, 160, viewport, null), { left: 264, top: 220 })
  // The control's neighbour the text names is in the way on the right, so the card goes to the left or nowhere.
  const avoid = { left: 270, top: 200, right: 400, bottom: 380 }
  assert.equal(pickCardBeside(anchor, 290, 160, viewport, avoid), null)
  // Against the right edge it falls back to the left side.
  const edge = { left: 700, top: 100, right: 820, bottom: 150 }
  assert.deepEqual(pickCardBeside(edge, 290, 160, viewport, null), { left: 396, top: 45 })
})
