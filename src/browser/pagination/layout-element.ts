export type LayoutElement = HTMLElement | SVGElement

export const isLayoutElement = (element: Element): element is LayoutElement =>
  element instanceof HTMLElement || element instanceof SVGElement
