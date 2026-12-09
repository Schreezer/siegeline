import assert from 'node:assert/strict'
import { test } from 'node:test'
import { GENERAL_STEP, TUTORIAL_STEPS, activeSteps, pickCardTop } from '../src/client/tutorial.js'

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
