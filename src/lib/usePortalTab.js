import { createContext, useContext, useEffect, useEffectEvent, useRef } from "react";

export const PortalContext = createContext(null);

export function usePortalTab(onRefresh) {
  const value = useContext(PortalContext);
  const { revision } = value;
  const previous = useRef(revision);
  const refresh = useEffectEvent(() => onRefresh?.());
  useEffect(() => {
    if (previous.current === revision) return;
    previous.current = revision;
    refresh();
  }, [revision]);
  return value;
}
