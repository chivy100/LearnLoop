import { useCallback, useEffect, useState } from 'react';

/**
 * Loads what closing an account would do. `load` receives `{ signal }`; keep it stable between renders.
 * A new `version` loads it again without taking the current answer off the screen.
 */
export function useClosurePreview(load, version = 0) {
  const [state, setState] = useState({ preview: null, error: null });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    load({ signal: controller.signal })
      .then((preview) => { if (!controller.signal.aborted) setState({ preview, error: null }); })
      .catch((error) => { if (!controller.signal.aborted) setState({ preview: null, error }); });
    return () => controller.abort();
  }, [load, attempt, version]);

  const reload = useCallback(() => setAttempt((value) => value + 1), []);
  return { ...state, reload };
}
