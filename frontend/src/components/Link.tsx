import type { MouseEvent, ReactNode } from 'react'
import { navigate } from '../router'

/** An anchor that navigates without a page load, but still opens in a new tab on ctrl/cmd-click. */
export function Link(props: { to: string; className?: string; children: ReactNode }) {
  const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.defaultPrevented || event.button !== 0) return
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    navigate(props.to)
  }
  return (
    <a href={props.to} className={props.className} onClick={onClick}>
      {props.children}
    </a>
  )
}
