import React, { useEffect, useState } from "react";
import { ArrowRight, ChevronDown, Mail, Menu, Phone, X } from "lucide-react";
import "./ScoutMarketingSite.css";

const APP_STORE_URL = "https://apps.apple.com/us/app/scout-capture-by-scout/id6761496506";
const GOOGLE_PLAY_URL = "https://play.google.com/store/apps/details?id=com.scoutsystems.scoutcapture";
const SOFTWARE_INTEREST = "Scout Capture software";
const ONSITE_DEMO_INTEREST = "Onsite demo (Central Ohio)";
const ONLINE_DEMO_INTEREST = "Online demo";
const PHONE = "(614) 321-9845";
const EMAIL = "hello@scoutclear.com";

const questions = [
  {
    question: "Does SCOUT perform inspections for my company?",
    answer: "Scout Capture is software your organization uses for its own work. Your team decides what to document and is responsible for any inspections, findings, and customer reports.",
  },
  {
    question: "Can my company use Scout Capture for its own inspections?",
    answer: "Yes, if your organization is authorized to perform that work. Your company controls its fieldwork, findings, reports, licensing, and customer agreements. SCOUT provides the software; it does not perform or approve your inspection.",
  },
  {
    question: "Where is Scout Capture available, and how can I see a demo?",
    answer: "Scout Capture is available to organizations across the United States. Teams in Central Ohio can request an onsite demo; teams elsewhere can request an online meeting.",
  },
  {
    question: "Can I compare reports and track flagged items?",
    answer: "Yes. In the Reports Portal, you can compare visit reports and use the separate punch list report to follow flagged items over time.",
  },
  {
    question: "What will you show in a demo?",
    answer: "We can walk through capturing property photos and notes in Scout Capture, then show how your team reviews reports and flagged items in the Reports Portal.",
  },
  {
    question: "How do I arrange a demo?",
    answer: "Send us a request using the form below. Include your team's location if you'd like an onsite demo in Central Ohio, and we'll follow up to find a time.",
  },
];

function formatPhone(value) {
  const digits = value.replace(/\D/g, "").slice(0, 10);
  if (digits.length > 6) return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
  if (digits.length > 3) return `(${digits.slice(0, 3)}) ${digits.slice(3)}`;
  return digits.length ? `(${digits}` : "";
}

function emptyForm() {
  return { interest: [], name: "", company: "", email: "", phone: "", demoLocation: "", message: "", website: "" };
}

export default function ScoutMarketingSite() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [status, setStatus] = useState("idle");
  const [interestError, setInterestError] = useState(false);

  useEffect(() => {
    document.title = "SCOUT | Scout Capture Property Documentation Software";
  }, []);

  function setField(field, value) {
    setStatus("idle");
    setForm((previous) => ({ ...previous, [field]: value }));
  }

  function openContactFor(interest) {
    setMobileOpen(false);
    setStatus("idle");
    setInterestError(false);
    setForm((previous) => ({
      ...previous,
      interest: [interest],
      demoLocation: interest === ONSITE_DEMO_INTEREST ? previous.demoLocation : "",
    }));
    document.getElementById("contact")?.scrollIntoView({ behavior: "smooth" });
  }

  async function submitContact(event) {
    event.preventDefault();
    if (status === "sending") return;
    if (!form.interest.length) {
      setInterestError(true);
      return;
    }
    setInterestError(false);
    setStatus("sending");
    try {
      const response = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...form, interest: form.interest.join(", ") }),
      });
      if (!response.ok) throw new Error("Contact submission failed");
      setStatus("success");
      setForm(emptyForm());
    } catch {
      setStatus("error");
    }
  }

  const navigation = [
    ["Scout Capture", "#software"],
    ["Demos", "#demos"],
    ["FAQ", "#faq"],
  ];

  return (
    <div className="sc-site">
      <div className="sc-header">
        <div className="sc-container sc-header-inner">
          <a className="sc-logo-link" href="#top" aria-label="SCOUT home">
            <img src="/Scout Only Logo Navy Dark NEW.png" alt="SCOUT" />
          </a>
          <nav className="sc-desktop-nav" aria-label="Main navigation">
            {navigation.map(([label, href]) => <a key={href} href={href}>{label}</a>)}
          </nav>
          <div className="sc-header-actions">
            <a className="sc-portal-link" href="/reports">Client Portal</a>
            <button className="sc-button sc-button-navy sc-header-contact" type="button" onClick={() => openContactFor(SOFTWARE_INTEREST)}>
              Contact SCOUT <ArrowRight size={16} aria-hidden="true" />
            </button>
            <button className="sc-menu-button" type="button" onClick={() => setMobileOpen((value) => !value)} aria-expanded={mobileOpen} aria-label={mobileOpen ? "Close menu" : "Open menu"}>
              {mobileOpen ? <X size={23} /> : <Menu size={23} />}
            </button>
          </div>
        </div>
        {mobileOpen && (
          <nav className="sc-mobile-nav" aria-label="Mobile navigation">
            {navigation.map(([label, href]) => <a key={href} href={href} onClick={() => setMobileOpen(false)}>{label}</a>)}
            <a href="/reports">Client Portal</a>
            <a href="#contact" onClick={() => setMobileOpen(false)}>Contact</a>
          </nav>
        )}
      </div>

      <main>
        <section className="sc-hero" id="top" aria-labelledby="sc-hero-title">
          <img className="sc-hero-photo" src="/field-walkthrough-hero.jpg" alt="A field professional surveying a brick property" fetchPriority="high" />
          <div className="sc-hero-shade" />
          <div className="sc-container sc-hero-content">
            <p className="sc-eyebrow sc-eyebrow-light">Property documentation, made useful</p>
            <h1 id="sc-hero-title">Document the property.<br />Move the work forward.</h1>
            <p>Use Scout Capture and the Reports Portal to keep your team’s property records organized. Available across the U.S., with onsite demos in Central Ohio and online meetings elsewhere.</p>
            <div className="sc-hero-actions">
              <a className="sc-button sc-button-white" href="#software">Explore Scout Capture <ArrowRight size={17} aria-hidden="true" /></a>
              <a className="sc-text-link sc-text-link-light" href="#demos">See demo options <ArrowRight size={17} aria-hidden="true" /></a>
            </div>
          </div>
        </section>

        <section className="sc-bridge" aria-labelledby="sc-bridge-title">
          <div className="sc-container sc-bridge-grid">
            <div>
              <p className="sc-eyebrow">Why the record matters</p>
              <h2 id="sc-bridge-title">A clear record of conditions and issues, visit after visit.</h2>
            </div>
            <div className="sc-bridge-content">
              <p>Scout Capture organizes each visit’s photos by location, detail, and angle. Flagged issues keep their photos and notes together, giving your team a consistent record to review as conditions change.</p>
              <div><strong>Property managers</strong><span>Document conditions across maintenance visits, routine property monitoring, and tenant turnovers, with organized photos your team can use for follow-up.</span></div>
              <div><strong>General contractors</strong><span>Flag punch list items on site with photos and notes, then review what remains open with the team.</span></div>
            </div>
          </div>
        </section>

        <section className="sc-section sc-software" id="software" aria-labelledby="sc-software-title">
          <div className="sc-container">
            <div className="sc-software-main">
              <div className="sc-software-story">
                <div className="sc-product-mark">
                  <img src="/scout-capture-app-icon.png" alt="" />
                  <span>SCOUT CAPTURE <small>THE FIELD APP</small></span>
                </div>
                <p className="sc-eyebrow sc-eyebrow-light">Scout Capture software · U.S.</p>
                <h2 id="sc-software-title">One walk-through.<br /><em>A clearer way forward.</em></h2>
                <p className="sc-software-lead">Choose a Full Documentation session, a focused Punchlist Visit, or both for the same property. Photos stay organized, and flagged issues keep their notes for the team that follows.</p>
                <div className="sc-product-actions">
                  <div className="sc-store-badges">
                    <a href={APP_STORE_URL} target="_blank" rel="noopener noreferrer" aria-label="Download Scout Capture on the App Store"><img className="sc-app-store-badge" src="/download-on-the-app-store.svg" alt="Download on the App Store" /></a>
                    <a href={GOOGLE_PLAY_URL} target="_blank" rel="noopener noreferrer" aria-label="Get Scout Capture on Google Play"><img className="sc-google-play-badge" src="/get-it-on-google-play.png" alt="Get it on Google Play" /></a>
                  </div>
                  <button className="sc-text-link sc-text-link-light" type="button" onClick={() => openContactFor(SOFTWARE_INTEREST)}>Ask about access <ArrowRight size={17} aria-hidden="true" /></button>
                </div>
                <p className="sc-product-invite">An invitation from your organization is required to sign in.</p>
              </div>
              <div className="sc-product-visual" aria-label="Scout Capture app screens">
                <div className="sc-product-glow" />
                <figure className="sc-phone sc-phone-back"><img src="/scout-app-guided.jpg" alt="Scout Capture guided checklist showing captured and pending photos" loading="lazy" /></figure>
                <figure className="sc-phone sc-phone-front"><img src="/scout-app-camera.jpg" alt="Scout Capture camera labeling a sample property's exterior" loading="lazy" /><span className="sc-camera-compass" aria-hidden="true">S</span></figure>
              </div>
            </div>
            <div className="sc-product-features">
              <div><span>FULL DOCUMENTATION</span><h3>Cover the whole property.</h3><p>Document interior and exterior conditions on the first walk-through. Use that photo record to keep follow-up visits consistent and show what changed.</p></div>
              <div><span>PUNCHLIST VISIT</span><h3>Focus on the issues.</h3><p>Flag specific items with photos and notes without documenting the whole property.</p></div>
              <div><span>REPORTS PORTAL</span><h3>Give the team the record.</h3><p>Compare visit reports and follow flagged items over time in their separate punch list report.</p></div>
            </div>
            <p className="sc-software-note">Organizations may use the software for documentation or other work they are authorized to perform, including inspections. Each organization is responsible for its work, licenses, and customer agreements.</p>
          </div>
        </section>

        <section className="sc-section sc-service" id="demos" aria-labelledby="sc-service-title">
          <div className="sc-container">
            <div className="sc-service-grid">
              <div className="sc-service-photo-wrap"><img src="/process-document.jpg" alt="A field professional using Scout Capture at a property" loading="lazy" /></div>
              <div className="sc-service-content">
                <p className="sc-eyebrow">See Scout Capture in action</p>
                <h2 id="sc-service-title">See how the app works.<br />Find the right fit for your team.</h2>
                <p className="sc-service-intro">We’ll walk through Scout Capture and the Reports Portal with your team, answer questions, and show how the tools fit your property workflow.</p>
                <div className="sc-service-uses">
                  <div><h3>Central Ohio</h3><p>Request an onsite demo. We can meet your team in person and walk through the app together.</p></div>
                  <div><h3>Outside Central Ohio</h3><p>Request an online meeting to see the app and Reports Portal from wherever your team works.</p></div>
                  <div><h3>Built for your workflow</h3><p>Bring questions about property documentation, punch lists, and sharing reports with your team.</p></div>
                </div>
                <div className="sc-demo-actions">
                  <button className="sc-button sc-button-navy" type="button" onClick={() => openContactFor(ONSITE_DEMO_INTEREST)}>Request an onsite demo <ArrowRight size={16} aria-hidden="true" /></button>
                  <button className="sc-text-link" type="button" onClick={() => openContactFor(ONLINE_DEMO_INTEREST)}>Request an online meeting <ArrowRight size={16} aria-hidden="true" /></button>
                </div>
              </div>
            </div>
            <div className="sc-service-journey">
              <div className="sc-service-journey-head">
                <p className="sc-eyebrow">What we can show you</p>
              </div>
              <div className="sc-service-journey-steps">
                <div><span>01</span><div><h4>Capture a visit</h4><p>See how Scout Capture organizes property photos, locations, and notes.</p></div></div>
                <div><span>02</span><div><h4>Flag an item</h4><p>Follow an issue from the field app into a punch list report.</p></div></div>
                <div><span>03</span><div><h4>Review the report</h4><p>See how your team compares visits and shares the record in the Reports Portal.</p></div></div>
              </div>
            </div>
            <p className="sc-service-disclaimer">Onsite demos are available by request in Central Ohio. Online meetings are available to teams across the U.S.</p>
          </div>
        </section>

        <section className="sc-section sc-faq" id="faq" aria-labelledby="sc-faq-title">
          <div className="sc-container sc-faq-grid">
            <div className="sc-faq-intro"><p className="sc-eyebrow">Questions, answered</p><h2 id="sc-faq-title">The details behind the work.</h2><p>Have a question about Scout Capture or a demo? We’re happy to talk it through.</p></div>
            <div className="sc-faq-list">
              {questions.map(({ question, answer }) => (
                <details key={question}><summary>{question}<ChevronDown size={19} aria-hidden="true" /></summary><p>{answer}</p></details>
              ))}
            </div>
          </div>
        </section>

        <section className="sc-section sc-contact" id="contact" aria-labelledby="sc-contact-title">
          <div className="sc-container sc-contact-grid">
            <div className="sc-contact-intro">
              <p className="sc-eyebrow sc-eyebrow-light">Start a conversation</p>
              <h2 id="sc-contact-title">Let’s make the next step clear.</h2>
              <p>Tell us how your team would use Scout Capture or request a demo. We’ll follow up to find the right next step.</p>
              <div className="sc-direct-contact"><a href={`mailto:${EMAIL}`}><Mail size={17} aria-hidden="true" />{EMAIL}</a><a href={`tel:${PHONE.replace(/[^0-9+]/g, "")}`}><Phone size={17} aria-hidden="true" />{PHONE}</a></div>
            </div>
            <form className="sc-contact-form" onSubmit={submitContact}>
              <h3>Tell us what you’re working on</h3>
              <input className="sc-honeypot" type="text" value={form.website} onChange={(event) => setField("website", event.target.value)} tabIndex={-1} autoComplete="off" aria-hidden="true" />
              <fieldset className="sc-interest-field"><legend>I’m interested in</legend><div className="sc-interest-options">
                {[SOFTWARE_INTEREST, ONSITE_DEMO_INTEREST, ONLINE_DEMO_INTEREST].map((interest) => <label key={interest}><input type="checkbox" checked={form.interest.includes(interest)} onChange={(event) => {
                  setInterestError(false);
                  setStatus("idle");
                  setForm((previous) => {
                    const selected = event.target.checked ? [...previous.interest, interest] : previous.interest.filter((item) => item !== interest);
                    return { ...previous, interest: selected, demoLocation: selected.includes(ONSITE_DEMO_INTEREST) ? previous.demoLocation : "" };
                  });
                }} />{interest}</label>)}
              </div>{interestError && <p className="sc-form-error" role="alert">Select at least one option.</p>}</fieldset>
              <div className="sc-form-row"><label>Name<input value={form.name} onChange={(event) => setField("name", event.target.value)} placeholder="Your name" autoComplete="name" required /></label><label>Company / HOA<input value={form.company} onChange={(event) => setField("company", event.target.value)} placeholder="Company or HOA" autoComplete="organization" /></label></div>
              <div className="sc-form-row"><label>Email<input type="email" value={form.email} onChange={(event) => setField("email", event.target.value)} placeholder="name@company.com" autoComplete="email" required /></label><label>Phone<input value={form.phone} onChange={(event) => setField("phone", formatPhone(event.target.value))} placeholder="(###) ###-####" inputMode="tel" autoComplete="tel" /></label></div>
              {form.interest.includes(ONSITE_DEMO_INTEREST) && <label>Your team’s location (city, state)<input value={form.demoLocation} onChange={(event) => setField("demoLocation", event.target.value)} placeholder="Columbus, Ohio" autoComplete="address-level2" required /></label>}
              <label>What would you like to do?<textarea value={form.message} onChange={(event) => setField("message", event.target.value)} placeholder="Tell us about your team and what you’d like to see in a demo." rows="4" required /></label>
              <button className="sc-button sc-button-navy sc-submit" type="submit" disabled={status === "sending"}>{status === "sending" ? "Sending…" : "Send message"}<ArrowRight size={16} aria-hidden="true" /></button>
              {status === "success" && <p className="sc-form-success" role="status">Thanks — your message was sent. We’ll reply shortly.</p>}
              {status === "error" && <p className="sc-form-error" role="alert">Something went wrong. Please try again or call us.</p>}
            </form>
          </div>
        </section>
      </main>

      <footer className="sc-footer"><div className="sc-container sc-footer-main"><div><img src="/Scout Only Logo Navy Dark NEW.png" alt="SCOUT" /><p>Scout Capture software · Available across the U.S.</p></div><nav aria-label="Footer navigation"><a href="#software">Scout Capture</a><a href="#demos">Demos</a><a href="#faq">FAQ</a><a href="/reports">Client Portal</a><a href="/privacy">Privacy Policy</a></nav></div><div className="sc-container sc-footer-bottom"><span>© {new Date().getFullYear()} Scout Systems LLC. All rights reserved.</span><span>Organizations using Scout Capture perform and are responsible for their own work.</span></div></footer>
    </div>
  );
}
