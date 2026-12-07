import { ReadOnlyDashboard } from "@/components/greenhouse/read-only-dashboard";
import { GreenhouseDashboard } from "@/components/greenhouse-dashboard";

export default function Home() {
  return process.env.GREENHOUSE_WEB_MODE === "read-only" ? <ReadOnlyDashboard /> : <GreenhouseDashboard />;
}
