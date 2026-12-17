import { lazy, Suspense } from "react";

const ScoutMarketingSite = lazy(() => import("./ScoutMarketingSite"));
const ScoutCaptureTutorialsPage = lazy(() => import("./ScoutCaptureTutorialsPage"));
const ResetPasswordPage = lazy(() => import("./ResetPasswordPage"));
const VerifiedEmailPage = lazy(() => import("./VerifiedEmailPage"));
const ScoutReportsPortalPage = lazy(() => import("./ScoutReportsPortalPage"));
const NotesPage = lazy(() => import("./NotesPage"));
const GalleryPage = lazy(() => import("./GalleryPage"));
const ClientDetailsPage = lazy(() => import("./ClientDetailsPage"));
const ScoutPunchListPage = lazy(() => import("./ScoutPunchListPage"));
const AdminWorkspace = lazy(() => import("./AdminWorkspace"));
const ForgotPasswordPage = lazy(() => import("./ForgotPasswordPage"));
const AccountPage = lazy(() => import("./AccountPage"));
const PrivacyPage = lazy(() => import("./PrivacyPage"));
const TermsPage = lazy(() => import("./TermsPage"));
const ServiceTermsPage = () => <TermsPage kind="service" />;
const SoftwareTermsPage = () => <TermsPage kind="software" />;

export default function App() {
  const pathname = window.location.pathname.replace(/\/+$/, "") || "/";
  let Page = ScoutMarketingSite;

  if (pathname === "/verified") {
    Page = VerifiedEmailPage;
  } else if (pathname === "/reset-password" || pathname === "/accept-invite") {
    Page = ResetPasswordPage;
  } else if (pathname === "/forgot-password") {
    Page = ForgotPasswordPage;
  } else if (pathname === "/account") {
    Page = AccountPage;
  } else if (pathname === "/privacy") {
    Page = PrivacyPage;
  } else if (pathname === "/terms/service") {
    Page = ServiceTermsPage;
  } else if (pathname === "/terms/software") {
    Page = SoftwareTermsPage;
  } else if (pathname === "/reports") {
    Page = ScoutReportsPortalPage;
  } else if (pathname === "/help/scout-capture-tutorials") {
    Page = ScoutCaptureTutorialsPage;
  } else if (pathname === "/notes") {
    Page = NotesPage;
  } else if (pathname === "/gallery") {
    Page = GalleryPage;
  } else if (pathname === "/clients") {
    Page = ClientDetailsPage;
  } else if (pathname === "/punch-list") {
    Page = ScoutPunchListPage;
  } else if (pathname === "/admin/portal-access" || pathname === "/admin/customers" || pathname === "/admin/draft-locks") {
    Page = AdminWorkspace;
  }

  return (
    <Suspense fallback={null}>
      <Page />
    </Suspense>
  );
}
