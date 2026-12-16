"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Re-renders the server components on an interval, so the runs panel stays live without extra API routes. */
export function AutoRefresh({ seconds = 10 }: { seconds?: number }) {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, seconds * 1000);
    return () => clearInterval(timer);
  }, [router, seconds]);
  return null;
}
