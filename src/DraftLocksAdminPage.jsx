import { useCallback, useEffect, useRef, useState } from "react";
import { Images, KeyRound, RefreshCw, Trash2 } from "lucide-react";
import { hasSupabaseConfig, supabase } from "./lib/supabaseClient";
import AccountMenu from "./components/AccountMenu";
import PortalNavigation from "./components/PortalNavigation";
import AdminSectionNavigation from "./components/AdminSectionNavigation";

function dateLabel(value) {
  if (!value) return "Not recorded";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Not recorded" :
    new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function DraftPhoto({ photo, token, hidden }) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState(false);
  useEffect(() => {
    if (hidden || !token || photo.uploadState !== "uploaded" || !photo.path || !photo.cloudPresent) return;
    let alive = true;
    let objectUrl = "";
    setUrl("");
    setError(false);
    fetch(`/api/admin/draft-photo?photoId=${encodeURIComponent(photo.id)}`, {
      headers: { Authorization: `Bearer ${token}` },
    }).then(async (response) => {
      if (!response.ok) throw new Error("Preview unavailable");
      return response.blob();
    }).then((blob) => {
      objectUrl = URL.createObjectURL(blob);
      if (alive) setUrl(objectUrl);
    }).catch(() => { if (alive) setError(true); });
    return () => { alive = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [photo.id, photo.path, photo.uploadState, photo.cloudPresent, token, hidden]);

  const label = [photo.building, photo.elevation, photo.detailType].filter(Boolean).join(" · ") || "Draft photo";
  return (
    <figure className="min-w-0 overflow-hidden rounded-lg border border-border bg-slate-50">
      <div className="flex aspect-[4/3] items-center justify-center bg-slate-100">
        {url ? <img src={url} alt={`${label}, captured ${dateLabel(photo.capturedAt)}`} className="h-full w-full object-contain" /> :
          <div className="flex flex-col items-center gap-2 px-3 text-center text-xs text-foreground/60">
            <Images className="h-6 w-6" />
            {error ? "Preview unavailable" : photo.cloudPresent ? "Loading photo..." : "Not present in cloud"}
          </div>}
      </div>
      <figcaption className="p-2 text-xs text-foreground/70">
        <div className="font-semibold text-foreground">{label}</div>
        <div>{dateLabel(photo.capturedAt)}</div>
      </figcaption>
    </figure>
  );
}

function DraftCard({ draft, token, hidden, busy, actionError, onClear, onRetry }) {
  const [confirming, setConfirming] = useState(false);
  const [typedName, setTypedName] = useState("");
  const photos = draft.photos || [];
  const uploaded = photos.filter((photo) => photo.uploadState === "uploaded" && photo.path && photo.cloudPresent);
  const pending = photos.length - uploaded.length;
  const cleanup = draft.cleanup;
  const canRetry = cleanup && (cleanup.status === "failed" ||
    (cleanup.status === "processing" && Date.now() - new Date(cleanup.lockedAt).getTime() > 5 * 60_000));
  return (
    <article className="rounded-xl border border-border bg-background p-4 shadow-sm sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="text-xs font-bold uppercase tracking-wide text-foreground/55">{draft.orgName}</div>
          <h2 className="mt-1 text-xl font-semibold">{draft.propertyName}</h2>
          <p className="mt-1 text-sm text-foreground/65">{draft.status} lock · {draft.sessionStatus || "Device-only draft"} · {draft.lockState}</p>
          {draft.statusReason && <p className="mt-1 text-xs text-foreground/55">Status reason: {draft.statusReason}</p>}
        </div>
        <div className="rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-900">
          {draft.localOnly ? "Device-only lock" : `${uploaded.length} uploaded photo${uploaded.length === 1 ? "" : "s"}`}
        </div>
      </div>

      <dl className="mt-4 grid gap-3 rounded-lg bg-slate-50 p-3 text-sm sm:grid-cols-2">
        <div><dt className="text-xs font-semibold uppercase text-foreground/55">Owner</dt><dd className="break-all">{draft.ownerEmail}</dd></div>
        <div><dt className="text-xs font-semibold uppercase text-foreground/55">Last activity</dt><dd>{dateLabel(draft.lastActivityAt)}</dd></div>
        <div><dt className="text-xs font-semibold uppercase text-foreground/55">Session started</dt><dd>{dateLabel(draft.startedAt)}</dd></div>
        <div><dt className="text-xs font-semibold uppercase text-foreground/55">Session</dt><dd className="break-all font-mono text-xs">{draft.sessionId}</dd></div>
      </dl>
      <p className="mt-3 text-sm text-foreground/70">
        {uploaded.length} photo{uploaded.length === 1 ? "" : "s"} uploaded to the cloud.
        {pending > 0 ? ` ${pending} photo record${pending === 1 ? " is" : "s are"} pending upload or missing from cloud storage.` : ""}
        {Number(draft.cloudObjectCount) > uploaded.length ? ` ${Number(draft.cloudObjectCount) - uploaded.length} additional cloud object${Number(draft.cloudObjectCount) - uploaded.length === 1 ? "" : "s"} will also be removed.` : ""}
        {draft.localOnly ? " This draft has no cloud session record." : ""}
        {" "}Photos still only on a phone are invisible here and cannot be deleted from that device.
      </p>
      {photos.length > 0 && (
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {photos.map((photo) => <DraftPhoto key={photo.id} photo={photo} token={token} hidden={hidden} />)}
        </div>
      )}

      {cleanup ? (
        <div className="mt-5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
          <div className="font-semibold">Cleanup {cleanup.status} · {cleanup.attemptCount} attempt{cleanup.attemptCount === 1 ? "" : "s"}</div>
          {cleanup.lastError && <div className="mt-1 break-words">{cleanup.lastError}</div>}
          <div className="mt-1">The property stays blocked until cloud deletion and availability checks succeed.</div>
          {canRetry && <button type="button" disabled={busy} onClick={() => onRetry(cleanup.id)}
            className="mt-3 rounded-lg bg-[#1c2742] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Retry cleanup</button>}
        </div>
      ) : confirming ? (
        <div className="mt-5 rounded-lg border border-red-200 bg-red-50 p-4">
          <p className="text-sm font-semibold text-red-900">Clear this draft and delete its {uploaded.length} cloud photo{uploaded.length === 1 ? "" : "s"}?</p>
          <p className="mt-1 text-sm text-red-900">The draft session and property lock will be ended. Cloud photo deletion cannot be undone. Device-only photos may remain on the phone, but this cleared session will no longer sync.</p>
          <label className="mt-3 grid gap-1 text-sm font-semibold text-red-900">Type {draft.propertyName} to confirm
            <input value={typedName} onChange={(event) => setTypedName(event.target.value)} autoComplete="off"
              className="h-11 w-full max-w-sm rounded-lg border border-red-300 bg-white px-3 text-base" />
          </label>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" disabled={busy || typedName.trim() !== draft.propertyName}
              onClick={() => onClear(draft, typedName.trim())}
              className="inline-flex h-11 items-center gap-2 rounded-lg bg-red-700 px-4 text-sm font-semibold text-white disabled:opacity-50">
              <Trash2 className="h-4 w-4" /> Clear draft and photos
            </button>
            <button type="button" onClick={() => { setConfirming(false); setTypedName(""); }}
              className="h-11 rounded-lg border border-border bg-white px-4 text-sm font-semibold">Cancel</button>
          </div>
        </div>
      ) : (
        <button type="button" onClick={() => setConfirming(true)} disabled={busy}
          className="mt-5 inline-flex h-11 items-center gap-2 rounded-lg border border-red-300 px-4 text-sm font-semibold text-red-800 hover:bg-red-50 disabled:opacity-50">
          <Trash2 className="h-4 w-4" /> Clear draft and photos
        </button>
      )}
      {actionError && <p role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm font-semibold text-red-800">{actionError}</p>}
    </article>
  );
}

export default function DraftLocksAdminPage({ hidden = false }) {
  const [session, setSession] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authError, setAuthError] = useState("");
  const [accessState, setAccessState] = useState("signed-out");
  const [drafts, setDrafts] = useState([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [actionFailure, setActionFailure] = useState(null);
  const lastRequest = useRef({ token: null, hidden: true });

  useEffect(() => {
    document.documentElement.style.setProperty("--brand", "#1C2742");
    if (!hasSupabaseConfig || !supabase) { setAuthLoading(false); return; }
    let alive = true;
    supabase.auth.getSession().then(({ data }) => {
      if (alive) { setSession(data.session || null); setAuthLoading(false); }
    });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, next) => setSession(next || null));
    return () => { alive = false; subscription?.unsubscribe(); };
  }, []);

  useEffect(() => { if (!hidden) document.title = "Draft Locks | SCOUT Admin"; }, [hidden]);

  const loadDrafts = useCallback(async (activeSession) => {
    if (!activeSession?.access_token) return;
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/admin/draft-locks", {
        headers: { Authorization: `Bearer ${activeSession.access_token}` },
      });
      const body = await response.json().catch(() => ({}));
      if (response.status === 403) { setAccessState("denied"); setDrafts([]); return; }
      if (!response.ok) throw new Error(body.error || "Unable to load draft locks.");
      setDrafts(body.drafts || []);
      setAccessState("authorized");
    } catch (loadError) { setError(loadError.message || "Unable to load draft locks."); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => {
    const token = session?.access_token;
    if (!token) {
      lastRequest.current = { token: null, hidden };
      setAccessState("signed-out");
      setDrafts([]);
      return;
    }
    const previous = lastRequest.current;
    lastRequest.current = { token, hidden };
    if (previous.token !== token || (previous.hidden && !hidden)) {
      setAccessState((current) => current === "authorized" ? current : "checking");
      loadDrafts(session);
    }
  }, [session, hidden, loadDrafts]);

  async function signIn(event) {
    event.preventDefault(); setAuthError("");
    if (!supabase) { setAuthError("Supabase is not configured."); return; }
    const { error: signInError } = await supabase.auth.signInWithPassword({ email, password });
    if (signInError) setAuthError(signInError.message || "Unable to sign in.");
  }

  async function act(payload, propertyId) {
    if (!session?.access_token) return;
    setBusy(true); setError(""); setNotice(""); setActionFailure(null);
    try {
      const response = await fetch("/api/admin/draft-locks", {
        method: "POST",
        headers: { Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "Draft cleanup did not complete.");
      setNotice("Draft photos were deleted from cloud storage and the property is available.");
    } catch (actionError) { setActionFailure({ propertyId, message: actionError.message || "Draft cleanup did not complete." }); }
    finally { setBusy(false); await loadDrafts(session); }
  }

  return (
    <div hidden={hidden} style={{ "--brand": "#1C2742", display: hidden ? "none" : undefined }} className="min-h-screen bg-slate-50 text-foreground">
      <header className="border-b border-border bg-background">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-2 px-4 py-3 sm:flex-wrap sm:gap-3 sm:py-4 lg:flex-nowrap md:px-6">
          <a href="/" className="inline-flex items-center"><img src="/Scout Only Logo Navy Dark NEW.png" alt="SCOUT" className="h-7 w-auto object-contain max-[350px]:h-6 sm:h-10 md:h-11" /></a>
          <div className="flex shrink-0 items-center gap-2"><PortalNavigation active="admin" />
            {session && <AccountMenu onSignOut={() => supabase?.auth.signOut()} canOpenAdmin={accessState === "authorized"} adminActive />}
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-[1440px] px-4 py-6 md:px-6 md:py-8">
        {accessState === "authorized" && <AdminSectionNavigation active="draft-locks" canManageDraftLocks />}
        <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
          <div><div className="text-sm font-medium text-[var(--brand)]">Private admin</div>
            <h1 className="mt-1 flex items-center gap-2 text-3xl font-semibold"><KeyRound className="h-7 w-7" /> Draft Locks</h1>
            <p className="mt-2 max-w-2xl text-sm text-foreground/65">Review abandoned capture drafts and the photos actually uploaded to the cloud before clearing a property lock.</p>
          </div>
          {accessState === "authorized" && <button type="button" onClick={() => loadDrafts(session)} disabled={loading || busy}
            className="inline-flex h-11 items-center gap-2 rounded-lg border border-border bg-background px-4 text-sm font-semibold disabled:opacity-50">
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Refresh</button>}
        </div>
        {authLoading && <p className="rounded-lg border border-border bg-background p-5">Checking session...</p>}
        {!authLoading && !session && <form onSubmit={signIn} className="max-w-md rounded-lg border border-border bg-background p-5 shadow-sm">
          <h2 className="font-semibold">Sign in</h2>
          <label className="mt-4 grid gap-1.5 text-sm font-medium">Email<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" className="h-11 rounded-lg border border-border px-3 text-base" required /></label>
          <label className="mt-3 grid gap-1.5 text-sm font-medium">Password<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" className="h-11 rounded-lg border border-border px-3 text-base" required /></label>
          {authError && <p className="mt-3 text-sm text-red-700">{authError}</p>}
          <button type="submit" className="mt-4 h-11 w-full rounded-lg bg-[var(--brand)] px-4 text-sm font-semibold text-white">Sign in</button>
        </form>}
        {accessState === "checking" && <p className="rounded-lg border border-border bg-background p-5">Checking access...</p>}
        {accessState === "denied" && <p className="rounded-lg border border-red-200 bg-red-50 p-5 text-sm font-semibold text-red-800">Draft Locks is limited to the two Scout owner logins.</p>}
        {error && <p role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</p>}
        {notice && <p role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">{notice}</p>}
        {accessState === "authorized" && <div className="grid gap-4">
          {drafts.length === 0 && <p className="rounded-lg border border-border bg-background p-5 text-sm">No current draft locks.</p>}
          {drafts.map((draft) => <DraftCard key={draft.propertyId} draft={draft} token={session?.access_token}
            hidden={hidden} busy={busy}
            actionError={actionFailure?.propertyId === draft.propertyId ? actionFailure.message : ""}
            onClear={(row, name) => act({ action: "clear", propertyId: row.propertyId,
              reviewToken: row.reviewToken, cloudFingerprint: row.cloudFingerprint,
              confirmPropertyName: name }, row.propertyId)}
            onRetry={(jobId) => act({ action: "retry", jobId }, draft.propertyId)} />)}
        </div>}
      </main>
    </div>
  );
}
