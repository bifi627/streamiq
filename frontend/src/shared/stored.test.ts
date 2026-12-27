import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  kindOf,
  onStorageFailed,
  readStored,
  storageFailed,
  writeStored,
} from './stored.ts'

test('a failed read or write: the caller goes on, one line per kind of key', () => {
  const denied = () => {
    throw new DOMException('SECRET', 'SecurityError')
  }
  const was = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: denied, setItem: denied, removeItem: denied },
  })
  try {
    assert.equal(readStored('streamiq.settings.tv', '0'), '0')
    assert.equal(readStored('streamiq.settings.raw'), null) // the same kind
    const lines: string[] = []
    onStorageFailed((l) => lines.push(l)) // the line from before arrives too
    writeStored('streamiq:jumpscares:item7', '[]')
    writeStored('streamiq:jumpscares:item8', null)
    storageFailed('read', 'pin:gw7', new Error('x'))
    assert.deepEqual(lines, [
      'storage: read failed: settings (SecurityError)',
      'storage: write failed: jump scares (SecurityError)',
      'storage: read failed: pin (Error)',
    ])
  } finally {
    if (was) Object.defineProperty(globalThis, 'localStorage', was)
    else Reflect.deleteProperty(globalThis, 'localStorage')
  }
})

test('kindOf never names the key', () => {
  assert.equal(kindOf('streamiq.household.uid7'), 'active household')
  assert.equal(kindOf('streamiq.somethingNew.uid7'), 'other')
})
