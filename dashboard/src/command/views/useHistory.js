import { useEffect, useState } from "react";
import { optional } from "../api";

/** Recorded room samples for charts. Refreshes when the gateway has new data. */
export function useHistory(revision, limit = 180) {
  const [data, setData] = useState(null);
  useEffect(() => {
    let alive = true;
    optional("breathenet/history?limit=" + limit, 6000).then((d) => {
      if (alive && d) setData(d);
    });
    return () => {
      alive = false;
    };
  }, [revision, limit]);
  return data;
}
