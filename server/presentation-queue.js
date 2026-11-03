/** PowerPoint 的 COM 调用必须串行，避免多个后台/状态轮询同时创建放映。 */
export function createPresentationQueue() {
  let pending = Promise.resolve()
  return (command) => {
    const result = pending.then(command)
    pending = result.catch(() => {})
    return result
  }
}
