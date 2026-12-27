import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  detailsHidden,
  errorLine,
  loadFailedLine,
  rejectionLine,
  stackHead,
} from './pageError.ts'
import { scrub } from './problem.ts'

const v8 =
  'TypeError: x is undefined\n    at f (https://a/assets/i.js:1:20)\n    at g (https://a/assets/i.js:2:5)\n    at h (x:1:1)\n    at k (x:2:2)'

test('a page error names file:line:col and the first stack frames', () => {
  assert.equal(
    errorLine({
      message: 'TypeError: x is undefined',
      filename: 'https://a/assets/i.js?v=1',
      lineno: 1,
      colno: 20,
      error: { stack: v8 },
    }),
    'error: TypeError: x is undefined at https://a/assets/i.js:1:20 · at f (https://a/assets/i.js:1:20) | at g (https://a/assets/i.js:2:5) | at h (x:1:1)',
  )
})

test('a page error without a stack still names its place', () => {
  assert.equal(
    errorLine({
      message: 'boom',
      filename: 'https://a/x.js',
      lineno: 3,
      colno: 4,
      error: null,
    }),
    'error: boom at https://a/x.js:3:4',
  )
})

test('a bare "Script error." says the browser hid the details', () => {
  assert.equal(
    errorLine({
      message: 'Script error.',
      filename: '',
      lineno: 0,
      colno: 0,
      error: null,
    }),
    'error: Script error. (details hidden by the browser)',
  )
})

test('only a bare "Script error." has its details hidden', () => {
  const bare = { message: 'Script error.', filename: '', lineno: 0, colno: 0 }
  assert.equal(detailsHidden({ ...bare, error: null }), true)
  assert.equal(detailsHidden({ ...bare, message: 'boom' }), false)
  assert.equal(detailsHidden({ ...bare, filename: 'https://a/x.js' }), false)
  assert.equal(detailsHidden({ ...bare, lineno: 3 }), false)
  assert.equal(detailsHidden({ ...bare, error: { stack: v8 } }), false)
})

test('Firefox/Safari frames read "fn (url)", no header to drop', () => {
  assert.equal(
    stackHead({ stack: 'f@https://a/i.js:1:2\n@https://a/i.js:3:4\n' }),
    'f (https://a/i.js:1:2) | https://a/i.js:3:4',
  )
  assert.equal(stackHead(undefined), '')
  assert.equal(stackHead('text'), '')
})

test('an unhandled rejection carries its reason stack', () => {
  const err = new Error('nope')
  err.stack = 'Error: nope\n    at a (u:1:1)'
  assert.equal(rejectionLine(err), 'unhandled: nope · at a (u:1:1)')
  assert.equal(rejectionLine('plain'), 'unhandled: plain')
})

test('a failed script, stylesheet or image logs its URL without the query', () => {
  assert.equal(
    loadFailedLine({ tagName: 'SCRIPT', src: 'https://cdn/x.js?token=1' }),
    'load failed: script https://cdn/x.js',
  )
  assert.equal(
    loadFailedLine({ tagName: 'LINK', href: 'https://a/s.css?v=2' }),
    'load failed: link https://a/s.css',
  )
  assert.equal(
    loadFailedLine({ tagName: 'IMG', src: 'https://a/p.jpg?api_key=k' }),
    'load failed: img https://a/p.jpg',
  )
  assert.equal(loadFailedLine({ tagName: 'VIDEO', src: 'blob:x' }), '')
  assert.equal(loadFailedLine({}), '')
})

test("a report's scrub keeps a Safari frame, not an email", () => {
  const err = Object.assign(new Error('nope'), {
    stack: 'render@https://app.example/assets/index-abc.js:12:34',
  })
  assert.equal(
    scrub(rejectionLine(err)),
    'unhandled: nope · render (https://app.example/assets/index-abc.js:12:34)',
  )
})

test('a failed data: image logs no payload', () => {
  assert.equal(
    loadFailedLine({ tagName: 'IMG', src: 'data:image/png;base64,AAAA' }),
    'load failed: img data:',
  )
})
