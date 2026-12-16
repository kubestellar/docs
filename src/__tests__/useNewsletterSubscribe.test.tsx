// @vitest-environment jsdom
/**
 * Coverage for the GA4 instrumentation in useNewsletterSubscribe (#8030).
 *
 * The hook owns the submit handler shared by both footers (Footer.tsx on
 * every [locale] page, docs/DocsFooter.tsx on every /docs page). Its
 * placeholder arm — the only outcome a submit can have while no backend
 * exists — fires `newsletter_subscribe` with the bounded status label
 * "unavailable", fired before the alert so a blocked alert still records
 * the click. The empty/whitespace early-return arm records nothing, the
 * same rule useContactForm applies to its privacy gate.
 *
 * Mock pattern copied from useContactForm.test.tsx, the sibling hook that
 * was instrumented the same way.
 */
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

function submitEvent(): React.FormEvent {
  return { preventDefault: () => {} } as React.FormEvent
}

describe('useNewsletterSubscribe GA4 instrumentation', () => {
  it('fires newsletter_subscribe{status:"unavailable"} once before the placeholder alert on a valid submit', () => {
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {})
    const { result } = renderHook(() => useNewsletterSubscribe())

    act(() => {
      result.current.setEmail('reader@example.com')
    })
    act(() => {
      result.current.handleSubscribe(submitEvent())
    })

    expect(alertSpy).toHaveBeenCalledTimes(1)
    expect(result.current.email).toBe('')
    expect(gtagEventMock).toHaveBeenCalledTimes(1)
    expect(gtagEventMock).toHaveBeenCalledWith('newsletter_subscribe', {
      status: 'unavailable',
    })
  })

  it('records no event on the whitespace-only early-return arm (nothing was submitted)', () => {
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {})
    const { result } = renderHook(() => useNewsletterSubscribe())

    act(() => {
      result.current.setEmail('   ')
    })
    act(() => {
      result.current.handleSubscribe(submitEvent())
    })

    expect(alertSpy).not.toHaveBeenCalled()
    expect(gtagEventMock).not.toHaveBeenCalled()
  })

  it('records no event on the empty-email early-return arm', () => {
    const { result } = renderHook(() => useNewsletterSubscribe())

    act(() => {
      result.current.handleSubscribe(submitEvent())
    })

    expect(gtagEventMock).not.toHaveBeenCalled()
  })

  it('still fires when window.alert is blocked: the event precedes the alert call', () => {
    // Order pin: the gtag call must happen before the alert. A blocked or
    // throwing alert (some browsers/extensions) must not swallow the event.
    const order: string[] = []
    const alertSpy = vi
      .spyOn(window, 'alert')
      .mockImplementation(() => order.push('alert'))
    gtagEventMock.mockImplementation(() => order.push('gtag'))

    const { result } = renderHook(() => useNewsletterSubscribe())
    act(() => {
      result.current.setEmail('reader@example.com')
    })
    act(() => {
      result.current.handleSubscribe(submitEvent())
    })

    expect(alertSpy).toHaveBeenCalledTimes(1)
    expect(order).toEqual(['gtag', 'alert'])
  })
})
