/**
 * Shared HTTP disconnect abort controller for long-running backend requests.
 * Aborts the returned signal when the response socket closes before the response finishes,
 * and handles sockets that were already destroyed before listener registration.
 */
export function createDisconnectAbortController(res) {
  const controller = new AbortController();
  if (res.destroyed && !res.writableEnded) {
    controller.abort();
    return {
      signal: controller.signal,
      cleanup: () => {},
    };
  }
  const onClose = () => {
    if (!res.writableEnded) controller.abort();
  };
  res.once?.('close', onClose);
  return {
    signal: controller.signal,
    cleanup: () => res.removeListener?.('close', onClose),
  };
}
