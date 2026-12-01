// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest'
import { createRef } from 'react'
import { renderHook } from '@testing-library/react'
import { useClickOutside } from '@/hooks/useClickOutside'

function mousedownOn(target: Element) {
  target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
}

describe('useClickOutside', () => {
  it('calls onOutside when the click target is outside ref', () => {
    const container = document.createElement('div')
    const outside = document.createElement('button')
    document.body.append(container, outside)
    const ref = { current: container }
    const onOutside = vi.fn()

    renderHook(() => useClickOutside(ref, onOutside))
    mousedownOn(outside)

    expect(onOutside).toHaveBeenCalledTimes(1)
  })

  it('does not call onOutside when the click target is inside ref', () => {
    const container = document.createElement('div')
    const inner = document.createElement('span')
    container.appendChild(inner)
    document.body.appendChild(container)
    const ref = { current: container }
    const onOutside = vi.fn()

    renderHook(() => useClickOutside(ref, onOutside))
    mousedownOn(inner)

    expect(onOutside).not.toHaveBeenCalled()
  })

  it('treats a click inside an extraRef as inside and does not call onOutside', () => {
    const container = document.createElement('div')
    const extra = document.createElement('div')
    const extraChild = document.createElement('span')
    extra.appendChild(extraChild)
    document.body.append(container, extra)
    const ref = { current: container }
    const extraRef = { current: extra }
    const onOutside = vi.fn()

    renderHook(() => useClickOutside(ref, onOutside, [extraRef]))
    mousedownOn(extraChild)

    expect(onOutside).not.toHaveBeenCalled()
  })

  it('does nothing when ref.current is null, even for an extraRefs miss', () => {
    const outside = document.createElement('button')
    document.body.appendChild(outside)
    const ref = createRef<HTMLElement>()
    const onOutside = vi.fn()

    renderHook(() => useClickOutside(ref, onOutside))
    mousedownOn(outside)

    expect(onOutside).not.toHaveBeenCalled()
  })

  it('removes the mousedown listener on unmount', () => {
    const container = document.createElement('div')
    const outside = document.createElement('button')
    document.body.append(container, outside)
    const ref = { current: container }
    const onOutside = vi.fn()

    const { unmount } = renderHook(() => useClickOutside(ref, onOutside))
    unmount()
    mousedownOn(outside)

    expect(onOutside).not.toHaveBeenCalled()
  })
})
