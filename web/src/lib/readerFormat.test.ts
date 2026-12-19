import { describe, expect, it, vi } from 'vitest'

import { scrollWithin } from './readerFormat'

function rect(top: number, height: number): DOMRect {
  return {
    top,
    height,
    bottom: top + height,
    left: 0,
    right: 0,
    width: 0,
    x: 0,
    y: top,
    toJSON: () => ({}),
  }
}

describe('scrollWithin', () => {
  it('scrolls element to the container top when there is no sticky header', () => {
    const container = document.createElement('section')
    const element = document.createElement('div')
    container.append(element)
    container.scrollTop = 100
    container.getBoundingClientRect = () => rect(52, 600)
    element.getBoundingClientRect = () => rect(352, 200)
    const scrollTo = vi.fn()
    container.scrollTo = scrollTo

    scrollWithin(container, element)

    expect(scrollTo).toHaveBeenCalledWith({ top: 400, behavior: 'smooth' })
  })

  it('offsets by a sticky top header inside the scroll container', () => {
    const container = document.createElement('main')
    const header = document.createElement('header')
    header.style.position = 'sticky'
    const element = document.createElement('div')
    container.append(header, element)
    container.scrollTop = 200
    container.getBoundingClientRect = () => rect(0, 700)
    header.getBoundingClientRect = () => rect(0, 56)
    element.getBoundingClientRect = () => rect(300, 200)
    const scrollTo = vi.fn()
    container.scrollTo = scrollTo

    scrollWithin(container, element)

    expect(scrollTo).toHaveBeenCalledWith({ top: 444, behavior: 'smooth' })
  })
})
