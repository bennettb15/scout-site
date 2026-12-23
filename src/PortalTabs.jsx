import { lazy, memo, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import AccountMenu from "./components/AccountMenu";
import PortalNavigation from "./components/PortalNavigation";
import { supabase } from "./lib/supabaseClient";
import { clearPortalSelection, readPortalContext } from "./lib/portalContext";
import { PortalContext } from "./lib/usePortalTab";
import { createPortalReads, freshMs, initialTabs, invalidateTabs, portalDestination, portalPath, portalTitles, visitTab } from "./lib/portalTabs";
import { canViewMapPreview } from "../api-lib/mapPreviewAccess";

const pages = {
  "/reports": lazy(() => import("./ScoutReportsPortalPage")),
  "/punch-list": lazy(() => import("./ScoutPunchListPage")),
  "/notes": lazy(() => import("./NotesPage")),
  "/gallery": lazy(() => import("./GalleryPage")),
  "/clients": lazy(() => import("./ClientDetailsPage")),
  "/map-preview": lazy(() => import("./MapPreviewPage")),
  "/insights-preview": lazy(() => import("./InsightsPreviewPage")),
};

export default function PortalTabs() {
  const [session, setSession] = useState(supabase ? undefined : null);
  useEffect(() => {
    if (!supabase) return;
    const { data } = supabase.auth.onAuthStateChange((_event, next) => {
      if (!next) clearPortalSelection();
      setSession((prev) => prev?.access_token && prev.access_token === next?.access_token ? prev : next || null);
    });
    return () => data.subscription.unsubscribe();
  }, []);
  if (session === undefined) return <PortalLoading />;
  return <Workspace key={session?.user.id || "guest"} session={session} />;
}

function PortalLoading() {
  return <p role="status" className="portal-loading py-8 text-center text-sm text-slate-500">Loading…</p>;
}

function PortalHeader({ path, session, admin }) {
  const headerRef = useRef(null);
  useLayoutEffect(() => {
    // Keep Gallery's sticky download controls below the nav, even if it wraps.
    const header = headerRef.current;
    const updateHeight = () => header.parentElement.style.setProperty("--portal-header-height", header.offsetHeight + "px");
    updateHeight();
    const observer = new ResizeObserver(updateHeight);
    observer.observe(header);
    return () => observer.disconnect();
  }, []);

  return (
    <header ref={headerRef} className="border-b border-border bg-background/95 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-4 py-3 max-[350px]:px-3 sm:flex-wrap sm:gap-3 sm:py-4 lg:flex-nowrap md:px-6">
        <a href="/" className="inline-flex shrink-0 items-center">
          <img src="/Scout Only Logo Navy Dark NEW.png" alt="SCOUT" width="1480" height="353"
            className="h-7 w-auto object-contain max-[350px]:h-6 sm:h-10 md:h-11" loading="eager" />
        </a>
        <div className="flex shrink-0 items-center gap-2">
          <PortalNavigation active={path.slice(1)} mapPreview={canViewMapPreview(session?.user?.email)} />
          {session && <AccountMenu onSignOut={() => supabase.auth.signOut()} canOpenAdmin={admin} />}
        </div>
      </div>
    </header>
  );
}

function Workspace({ session }) {
  const [tabs, setTabs] = useState(() => initialTabs(portalPath(location.pathname), Date.now()));
  const [admin, setAdmin] = useState(false);
  const token = session?.access_token;
  const reads = useMemo(() => createPortalReads(token), [token]);
  const invalidate = useCallback((...paths) => {
    reads.clear();
    const now = Date.now();
    setTabs((prev) => invalidateTabs(prev, paths, now));
  }, [reads]);
  const [adminRevision, setAdminRevision] = useState(0);
  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    fetch("/api/admin/me", { headers: { Authorization: "Bearer " + token }, signal: controller.signal })
      .then(async (response) => response.ok && (await response.json()).isAdmin === true)
      .then((allowed) => { if (!controller.signal.aborted) setAdmin(allowed); })
      .catch(() => { if (!controller.signal.aborted) setAdmin(false); });
    return () => controller.abort();
  }, [token, adminRevision]);

  useLayoutEffect(() => {
    document.title = portalTitles[tabs.path] + " | SCOUT";
    document.documentElement.style.setProperty("--brand", "#1C2742");
    document.documentElement.style.setProperty("--brand-ink", "#23243A");
    window.scrollTo(0, 0);
  }, [tabs.path]);

  useEffect(() => {
    function navigate(path, deepLink = false) {
      if (!path) return;
      const scope = readPortalContext(session);
      const now = Date.now();
      const discard = !session || Boolean(document.querySelector('[role="dialog"]'));
      document.querySelectorAll("header details[open]").forEach((menu) => { menu.open = false; });
      setTabs((prev) => visitTab(prev, path, scope, now, { discard, deepLink }));
    }
    function click(event) {
      const link = event.target.closest?.("a[href]");
      const path = portalDestination(event, link, location.origin);
      if (!path) return;
      event.preventDefault();
      if (path !== portalPath(location.pathname)) history.pushState(null, "", path);
      navigate(path);
    }
    function back() { navigate(portalPath(location.pathname), Boolean(location.search)); }
    document.addEventListener("click", click);
    window.addEventListener("popstate", back);
    return () => {
      document.removeEventListener("click", click);
      window.removeEventListener("popstate", back);
    };
  }, [session]);

  const current = tabs.views[tabs.path];
  useEffect(() => {
    if (!token) return;
    const check = () => {
      if (!document.hidden && Date.now() - current.loaded >= freshMs) invalidate(tabs.path);
    };
    document.addEventListener("visibilitychange", check);
    const timer = setTimeout(check, 8 * 60_000);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [tabs.path, current, token, invalidate]);

  return (
    <div className="portal-workspace min-h-screen bg-slate-50 text-foreground">
      <PortalHeader path={tabs.path} session={session} admin={admin} />
      {Object.entries(tabs.views).map(([path, view]) => (
        <PortalPage key={path + ":" + view.key} path={path} active={path === tabs.path}
          session={session} reads={reads} invalidate={invalidate} revision={view.revision}
          setAdminRevision={setAdminRevision} />
      ))}
    </div>
  );
}

// Avoid rendering every visited page when just the active one changes.
const PortalPage = memo(function PortalPage({ path, active, session, reads, invalidate, revision, setAdminRevision }) {
  const Page = pages[path];
  return <div hidden={!active} data-portal-page={path}>
    <PortalContext.Provider value={{ active, session, reads, invalidate,
      revision, refresh: () => { setAdminRevision((n) => n + 1); invalidate(path); } }}>
      <Suspense fallback={<PortalLoading />}><Page /></Suspense>
    </PortalContext.Provider>
  </div>;
}, (before, after) => !before.active && !after.active);
