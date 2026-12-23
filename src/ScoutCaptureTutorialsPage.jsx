import { useEffect, useRef, useState } from "react";
import AccountMenu from "./components/AccountMenu.jsx";
import PortalNavigation from "./components/PortalNavigation.jsx";
import { supabase } from "./lib/supabaseClient.js";
import { useTutorialAccess } from "./lib/useTutorialAccess.js";
import "./ScoutCaptureTutorialsPage.css";

const PHONE_FRAME = { left: 52, top: 194, width: 1220, height: 2616 };

function hotspotStyle([x, y, width, height]) {
  return {
    left: `${((x - PHONE_FRAME.left) / PHONE_FRAME.width) * 100}%`,
    top: `${((y - PHONE_FRAME.top) / PHONE_FRAME.height) * 100}%`,
    width: `${(width / PHONE_FRAME.width) * 100}%`,
    height: `${(height / PHONE_FRAME.height) * 100}%`,
  };
}

function ProtectedTutorialImage({ tutorial, index, accessToken }) {
  const containerRef = useRef(null);
  const guideRef = useRef(null);
  const [shouldLoad, setShouldLoad] = useState(index === 0);
  const [image, setImage] = useState({ url: "", error: false });
  const [hoveredStep, setHoveredStep] = useState(null);
  const [selectedStep, setSelectedStep] = useState(null);
  const activeStep = hoveredStep ?? selectedStep;

  function toggleStep(stepIndex, fromNote = false) {
    const nextStep = selectedStep === stepIndex ? null : stepIndex;
    setHoveredStep(null);
    setSelectedStep(nextStep);
    if (fromNote && nextStep !== null && window.matchMedia("(max-width: 750px)").matches) {
      containerRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  useEffect(() => {
    function closeOnEscape(event) {
      if (event.key === "Escape") {
        setHoveredStep(null);
        setSelectedStep(null);
      }
    }
    function closeOnOutsideTap(event) {
      if (guideRef.current && !guideRef.current.contains(event.target)) {
        setHoveredStep(null);
        setSelectedStep(null);
      }
    }
    document.addEventListener("keydown", closeOnEscape);
    document.addEventListener("pointerdown", closeOnOutsideTap);
    return () => {
      document.removeEventListener("keydown", closeOnEscape);
      document.removeEventListener("pointerdown", closeOnOutsideTap);
    };
  }, []);

  useEffect(() => {
    if (shouldLoad) return undefined;
    const element = containerRef.current;
    if (!element || !('IntersectionObserver' in window)) {
      setShouldLoad(true);
      return undefined;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setShouldLoad(true);
        observer.disconnect();
      }
    }, { rootMargin: "400px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, [shouldLoad]);

  useEffect(() => {
    if (!shouldLoad || !accessToken) return undefined;
    const controller = new AbortController();
    let objectUrl = "";
    setImage({ url: "", error: false });
    fetch(`/api/tutorials?image=${encodeURIComponent(tutorial.file)}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: "no-store",
      signal: controller.signal,
    }).then(async (response) => {
      if (!response.ok) throw new Error("Image unavailable");
      objectUrl = URL.createObjectURL(await response.blob());
      if (!controller.signal.aborted) setImage({ url: objectUrl, error: false });
    }).catch(() => {
      if (!controller.signal.aborted) setImage({ url: "", error: true });
    });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [shouldLoad, accessToken, tutorial.file]);

  return (
    <>
      <div ref={guideRef} className="tutorials-guide">
        <div ref={containerRef} className="tutorials-image">
          {image.url ? (
            <>
              <img src={image.url} alt={tutorial.alt} width="1920" height="2880" decoding="async" />
              {tutorial.hotspots.map((hotspot, stepIndex) => (
                <button
                  type="button"
                  key={stepIndex}
                  className="tutorials-hotspot"
                  style={hotspotStyle(hotspot)}
                  aria-label={`Show note ${stepIndex + 1}: ${tutorial.steps[stepIndex].title}`}
                  aria-describedby={`${tutorial.slug}-note-${stepIndex + 1}`}
                  aria-pressed={selectedStep === stepIndex}
                  data-active={activeStep === stepIndex ? "true" : undefined}
                  onPointerEnter={(event) => { if (event.pointerType === "mouse") setHoveredStep(stepIndex); }}
                  onPointerLeave={(event) => { if (event.pointerType === "mouse") setHoveredStep(null); }}
                  onFocus={() => setHoveredStep(stepIndex)}
                  onBlur={() => setHoveredStep(null)}
                  onClick={() => toggleStep(stepIndex)}
                />
              ))}
            </>
          ) : (
            <p className="tutorials-image-loading" role="status">{image.error ? "Image unavailable. Please try refreshing the page." : "Loading guide image…"}</p>
          )}
        </div>
        <div className="tutorials-notes" aria-label={`${tutorial.title} numbered notes`}>
          <h3>Numbered notes</h3>
          <ol>
            {tutorial.steps.map((step, stepIndex) => (
              <li key={step.title} id={`${tutorial.slug}-note-${stepIndex + 1}`} data-active={activeStep === stepIndex ? "true" : undefined}>
                <button
                  type="button"
                  aria-pressed={selectedStep === stepIndex}
                  onPointerEnter={(event) => { if (event.pointerType === "mouse") setHoveredStep(stepIndex); }}
                  onPointerLeave={(event) => { if (event.pointerType === "mouse") setHoveredStep(null); }}
                  onFocus={() => setHoveredStep(stepIndex)}
                  onBlur={() => setHoveredStep(null)}
                  onClick={() => toggleStep(stepIndex, true)}
                >
                  <span className="tutorials-step-number">{stepIndex + 1}</span>
                  <span><strong>{step.title}</strong><small>{step.description}</small></span>
                </button>
              </li>
            ))}
          </ol>
        </div>
        {activeStep !== null && (
          <div className="tutorials-callout-detail" role="status" aria-live="polite">
            <div className="tutorials-callout-detail-heading">
              <span className="tutorials-step-number">{activeStep + 1}</span>
              <strong>{tutorial.steps[activeStep].title}</strong>
              <button type="button" onClick={() => { setSelectedStep(null); setHoveredStep(null); }} aria-label="Close note">×</button>
            </div>
            <p>{tutorial.steps[activeStep].description}</p>
          </div>
        )}
      </div>
      <div className="tutorials-image-actions">
        <a href="#top">Back to top ↑</a>
      </div>
    </>
  );
}

export default function ScoutCaptureTutorialsPage() {
  const { status, session, tutorials } = useTutorialAccess();
  const [canOpenAdmin, setCanOpenAdmin] = useState(false);

  useEffect(() => {
    document.title = "Scout Capture Tutorials | SCOUT Help";
  }, []);

  useEffect(() => {
    if (status === "signed-out" || status === "denied") {
      window.location.replace("/reports");
    }
  }, [status]);

  useEffect(() => {
    if (!session?.access_token) {
      setCanOpenAdmin(false);
      return undefined;
    }
    let active = true;
    fetch("/api/admin/me", {
      headers: { Authorization: `Bearer ${session.access_token}` },
    }).then(async (response) => {
      const body = await response.json().catch(() => ({}));
      if (active) setCanOpenAdmin(response.ok && body.isAdmin === true);
    }).catch(() => {
      if (active) setCanOpenAdmin(false);
    });
    return () => { active = false; };
  }, [session?.access_token]);

  async function handleSignOut() {
    await supabase?.auth.signOut();
    window.location.replace("/reports");
  }

  return (
    <div className="tutorials-page">
      <header className="border-b border-border bg-background/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-4 py-3 sm:flex-wrap sm:gap-3 sm:py-4 lg:flex-nowrap md:px-6">
          <a href="/" className="inline-flex items-center">
            <img
              src="/Scout Only Logo Navy Dark NEW.png"
              alt="SCOUT"
              className="h-7 w-auto object-contain max-[350px]:h-6 sm:h-10 md:h-11"
              loading="eager"
            />
          </a>
          {session && (
            <div className="flex shrink-0 items-center gap-2">
              <PortalNavigation active="tutorials" />
              <AccountMenu onSignOut={handleSignOut} canOpenAdmin={canOpenAdmin} tutorialsActive />
            </div>
          )}
        </div>
      </header>

      <main className="tutorials-container" id="top">
        {status === "checking" && <p className="tutorials-status" role="status">Loading tutorials…</p>}
        {status === "unavailable" && <p className="tutorials-status" role="alert">Tutorials are temporarily unavailable. <a href="/reports">Return to Reports</a>.</p>}
        {status === "allowed" && (
          <>
            <div className="tutorials-intro">
              <p className="tutorials-eyebrow">SCOUT HELP</p>
              <h1>Scout Capture Tutorials</h1>
              <p>Seven visual guides to help you move from choosing a property to reviewing issues and notes.</p>
              <p className="tutorials-viewing-tip">Hover or tap a blue callout to see its note, or select a note to highlight the matching area.</p>
            </div>

            <nav className="tutorials-contents" aria-labelledby="tutorials-contents-title">
              <h2 id="tutorials-contents-title">Contents</h2>
              <ol>
                {tutorials.map((tutorial, index) => (
                  <li key={tutorial.slug}>
                    <a href={`#${tutorial.slug}`}><span>{String(index + 1).padStart(2, "0")}</span>{tutorial.title}</a>
                  </li>
                ))}
              </ol>
            </nav>

            <div className="tutorials-list">
              {tutorials.map((tutorial, index) => (
                <section className="tutorials-section" id={tutorial.slug} key={tutorial.slug} aria-labelledby={`${tutorial.slug}-title`}>
                  <div className="tutorials-section-heading">
                    <span className="tutorials-number">{String(index + 1).padStart(2, "0")} / 07</span>
                    <h2 id={`${tutorial.slug}-title`}>{tutorial.title}</h2>
                    <p>{tutorial.summary}</p>
                  </div>
                  <ProtectedTutorialImage tutorial={tutorial} index={index} accessToken={session.access_token} />
                </section>
              ))}
            </div>
          </>
        )}
      </main>

      <footer className="tutorials-footer">
        <div className="tutorials-container">
          <span>© {new Date().getFullYear()} Scout Systems LLC.</span>
          <a href="mailto:hello@scoutcapture.com">Need more help? Contact SCOUT</a>
        </div>
      </footer>
    </div>
  );
}
