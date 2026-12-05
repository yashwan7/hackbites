import { useEffect, useState } from "react";
import { optional } from "../api";

/** Polls an optional endpoint; keeps the last good answer and reports failure separately. */
export function usePoll(path, ms = 5000, revision) {
  const [state, setState] = useState({ data: null, failed: false });
  useEffect(() => {
    let alive = true;
    const load = async () => {
      const d = await optional(path, 4000);
      if (alive) setState((s) => (d ? { data: d, failed: false } : { data: s.data, failed: true }));
    };
    load();
    const t = setInterval(load, ms);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [path, ms, revision]);
  return state;
}
