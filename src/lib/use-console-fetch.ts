"use client";

import { useCallback, useEffect, useState } from "react";

export function useConsoleFetch<T>(url: string): {
  data: T | null;
  loading: boolean;
  error: string | null;
  setError: (msg: string | null) => void;
  reload: () => void;
} {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  const reload = useCallback(() => {
    setTick((n) => n + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    fetch(url, { signal: controller.signal })
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) {
          throw new Error(json?.error?.message ?? "Request failed");
        }
        return json as T;
      })
      .then((json) => {
        if (!controller.signal.aborted) {
          setData(json);
          setError(null);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setError(err instanceof Error ? err.message : "Failed to load");
          setLoading(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [url, tick]);

  return { data, loading, error, setError, reload };
}
