/** Keep native buttons usable by pointer, Tab and the ARIA tab-list arrow keys. */
export const bindTabs = (root: HTMLElement, signal: AbortSignal) => {
  for (const group of root.querySelectorAll<HTMLElement>("[data-tabs]")) {
    const tabs = [...group.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
    const activate = (selected: HTMLButtonElement) => {
      for (const tab of tabs) {
        const active = tab === selected
        tab.setAttribute("aria-selected", String(active))
        tab.tabIndex = active ? 0 : -1
        root.querySelector<HTMLElement>(`#${tab.getAttribute("aria-controls")}`)!.hidden = !active
      }
    }
    tabs.forEach((tab, index) => {
      tab.addEventListener("click", () => activate(tab), { signal })
      tab.addEventListener("keydown", (event) => {
        let next: number
        if (event.key === "ArrowRight") next = (index + 1) % tabs.length
        else if (event.key === "ArrowLeft") next = (index + tabs.length - 1) % tabs.length
        else if (event.key === "Home") next = 0
        else if (event.key === "End") next = tabs.length - 1
        else return
        event.preventDefault()
        activate(tabs[next]!)
        tabs[next]!.focus()
      }, { signal })
    })
  }
}
