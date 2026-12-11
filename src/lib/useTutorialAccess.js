import { useEffect, useState } from "react";
import { supabase } from "./supabaseClient.js";

export function useTutorialAccess() {
  const [access, setAccess] = useState({ status: "checking", session: null, tutorials: [] });

  useEffect(() => {
    if (!supabase) {
      setAccess({ status: "unavailable", session: null, tutorials: [] });
      return undefined;
    }

    let active = true;
    let requestId = 0;
    let authEventSeen = false;
    async function checkSession(session) {
      const currentRequest = ++requestId;
      if (!session?.access_token) {
        setAccess({ status: "signed-out", session: null, tutorials: [] });
        return;
      }
      setAccess({ status: "checking", session, tutorials: [] });
      try {
        const response = await fetch("/api/tutorials", {
          headers: { Authorization: `Bearer ${session.access_token}` },
          cache: "no-store",
        });
        const body = await response.json().catch(() => ({}));
        if (!active || currentRequest !== requestId) return;
        setAccess({
          status: response.ok && Array.isArray(body.tutorials) ? "allowed" :
            response.status === 401 ? "signed-out" : response.status === 403 ? "denied" : "unavailable",
          session,
          tutorials: response.ok && Array.isArray(body.tutorials) ? body.tutorials : [],
        });
      } catch {
        if (active && currentRequest === requestId) {
          setAccess({ status: "unavailable", session, tutorials: [] });
        }
      }
    }

    supabase.auth.getSession().then(({ data }) => {
      if (active && !authEventSeen) checkSession(data.session || null);
    }).catch(() => {
      if (active) setAccess({ status: "unavailable", session: null, tutorials: [] });
    });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      if (active) {
        authEventSeen = true;
        checkSession(session || null);
      }
    });
    return () => {
      active = false;
      requestId += 1;
      subscription?.unsubscribe();
    };
  }, []);

  return access;
}
