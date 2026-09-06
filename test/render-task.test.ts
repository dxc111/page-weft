import assert from "node:assert/strict"
import { it } from "node:test"
import { RenderTask } from "../src/render-task.js"
import { RenderAbortedError } from "../src/errors.js"

it("settles cancellation while an underlying operation never returns", async () => {
  const controller = new AbortController()
  const task = new RenderTask(1000, new Error("timeout"), controller.signal)
  const reason = new Error("cancelled by caller")
  try {
    const pending = task.wait(() => new Promise(() => undefined))
    controller.abort(reason)
    await assert.rejects(pending, (error) => error instanceof RenderAbortedError && error.cause === reason)
  } finally { task.finish() }
})

it("disables the deadline with zero while retaining cancellation", async () => {
  const controller = new AbortController()
  const task = new RenderTask(0, new Error("timeout"), controller.signal, performance.now() - 60_000)
  try {
    assert.equal(task.remainingMs, 0)
    await task.wait(() => new Promise((resolve) => setTimeout(resolve, 10)))
    const pending = task.wait(() => new Promise(() => undefined))
    controller.abort("cancel unlimited render")
    await assert.rejects(pending, RenderAbortedError)
  } finally { task.finish() }
})

it("disposes a resource that arrives after cancellation", async () => {
  const task = new RenderTask(1000, new Error("timeout"))
  let deliver!: (resource: string) => void
  let disposed = ""
  try {
    const pending = task.wait(() => new Promise<string>((resolve) => { deliver = resolve }),
      (resource) => { disposed = resource })
    await Promise.resolve()
    task.cancel(new Error("superseded"))
    await assert.rejects(pending, /superseded/)
    deliver("late browser")
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.equal(disposed, "late browser")
  } finally { task.finish() }
})

it("starts the deadline before work and rejects an already cancelled task", async () => {
  const timeout = new Error("deadline")
  const task = new RenderTask(10, timeout)
  try {
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.throws(() => task.check(), (error) => error === timeout)
    assert.throws(() => task.wait(async () => "must not run"), (error) => error === timeout)
  } finally { task.finish() }
})
