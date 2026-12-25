"use client"

import * as React from "react"

import { cn } from "@/lib/utils"

const NAME = { en: "Scrollable content", fr: "Contenu défilant" } as const

/**
 * A box that scrolls when its content is wider or taller than itself. While it does, a keyboard can focus it and move it with the arrow keys, and a screen reader says what
 * it is; while everything fits, it adds no stop to the Tab order.
 */
export const ScrollRegion = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement> & { as?: "div" | "pre" }>(
  ({ as: Tag = "div", className, children, ...props }, forwarded) => {
    const own = React.useRef<HTMLDivElement | null>(null)
    const [name, setName] = React.useState<string | null>(null)

    React.useEffect(() => {
      const box = own.current
      if (!box) return
      const measure = () => {
        const scrolls = box.scrollWidth > box.clientWidth + 1 || box.scrollHeight > box.clientHeight + 1
        setName(scrolls ? NAME[document.documentElement.lang.startsWith("fr") ? "fr" : "en"] : null)
      }
      measure()
      if (typeof ResizeObserver === "undefined") return
      const observer = new ResizeObserver(measure)
      observer.observe(box)
      for (const child of Array.from(box.children)) observer.observe(child)
      return () => observer.disconnect()
    }, [children])

    return React.createElement(
      Tag,
      {
        ...(name ? { tabIndex: 0, role: "region", "aria-label": name } : {}),
        ...props,
        ref: (node: HTMLDivElement | null) => {
          own.current = node
          if (typeof forwarded === "function") forwarded(node)
          else if (forwarded) forwarded.current = node
        },
        className: cn("focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring", className),
      },
      children,
    )
  },
)
ScrollRegion.displayName = "ScrollRegion"
