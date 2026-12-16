// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useNewsletterSubscribe } from '@/hooks/useNewsletterSubscribe'

const gtagEventMock = vi.fn()
vi.mock('@/components/GoogleAnalytics', () => ({
  gtagEvent: (...args: unknown[]) => gtagEventMock(...args),
}))

afterEach(() => {
  vi.restoreAllMocks()
  gtagEventMock.mockReset()
})

function subscribeEvent() {
  return { preventDefault: () => {} } as React.FormEvent
}

describe('useNewsletterSubscribe', () => {
  it('fires a bounded newsletter_subscribe event on the placeholder arm', () => {
    const alertSpy = vi.spyOn(globalThis, 'alert').mockImplementation(() => {})
    const { result } = renderHook(() => useNewsletterSubscribe())

    act(() => {
      result.current.setEmail('visitor@example.com')
    })
    act(() => {
      result.current.handleSubscribe(subscribeEvent())
    })

    expect(gtagEventMock).toHaveBeenCalledTimes(1)
    expect(gtagEventMock).toHaveBeenCalledWith('newsletter_subscribe', {
      status: 'unavailable',
    })
    // The placeholder behaviour is preserved: the alert still shows and
    // the field is cleared.
    expect(alertSpy).toHaveBeenCalledWith(
      'Subscriptions are not available yet. Please try again later.',
    )
    expect(result.current.email).toBe('')
  })

  it('does not fire an event or alert on the empty-submit arm', () => {
    const alertSpy = vi.spyOn(globalThis, 'alert').mockImplementation(() => {})
    const { result } = renderHook(() => useNewsletterSubscribe())

    act(() => {
      result.current.handleSubscribe(subscribeEvent())
    })

    expect(gtagEventMock).not.toHaveBeenCalled()
    expect(alertSpy).not.toHaveBeenCalled()
  })

  it('does not fire an event on a whitespace-only email submit', () => {
    const alertSpy = vi.spyOn(globalThis, 'alert').mockImplementation(() => {})
    const { result } = renderHook(() => useNewsletterSubscribe())

    act(() => {
      result.current.setEmail('   ')
    })
    act(() => {
      result.current.handleSubscribe(subscribeEvent())
    })

    expect(gtagEventMock).not.toHaveBeenCalled()
    expect(alertSpy).not.toHaveBeenCalled()
  })
})
