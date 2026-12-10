import { useEffect, useState } from "react";
import PortalAccessAdminPage from "./PortalAccessAdminPage";
import CustomerLifecycleAdminPage from "./CustomerLifecycleAdminPage";
import DraftLocksAdminPage from "./DraftLocksAdminPage";

export default function AdminWorkspace() {
  const [activePath, setActivePath] = useState(() => window.location.pathname.replace(/\/+$/, "") || "/");

  useEffect(() => {
    const onRouteChange = () => setActivePath(window.location.pathname.replace(/\/+$/, "") || "/");
    window.addEventListener("admin-route-change", onRouteChange);
    window.addEventListener("popstate", onRouteChange);
    return () => {
      window.removeEventListener("admin-route-change", onRouteChange);
      window.removeEventListener("popstate", onRouteChange);
    };
  }, []);

  return (
    <>
      <PortalAccessAdminPage hidden={activePath !== "/admin/portal-access"} />
      <CustomerLifecycleAdminPage hidden={activePath !== "/admin/customers"} />
      <DraftLocksAdminPage hidden={activePath !== "/admin/draft-locks"} />
    </>
  );
}
