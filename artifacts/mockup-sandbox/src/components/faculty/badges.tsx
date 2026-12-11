import { Badge } from "@/components/ui/badge";
import { statusBadgeClasses } from "@/lib/status-styles";

// ── Shared badge helpers (unchanged from original) ────────────────────────────

export function renderShortfallBadge(status: string) {
  switch (status) {
    case "on_track":
      return <Badge className={`${statusBadgeClasses("on_track")} text-[10px]`}>On Track</Badge>;
    case "behind":
      return <Badge className={`${statusBadgeClasses("behind")} text-[10px]`}>Behind</Badge>;
    case "not_tracked":
      return <Badge variant="outline" className="text-helper text-[10px]">No targets set</Badge>;
    default:
      return <Badge className={`${statusBadgeClasses("at_risk")} text-[10px]`}>At Risk</Badge>;
  }
}

export function renderLogStatusBadge(status: string) {
  switch (status) {
    case "verified":
      return <Badge className={`${statusBadgeClasses("verified")} text-[10px]`}>Verified</Badge>;
    case "rejected":
      return <Badge className={`${statusBadgeClasses("rejected")} text-[10px]`}>Rejected</Badge>;
    default:
      return <Badge className={`${statusBadgeClasses("pending")} text-[10px]`}>Pending</Badge>;
  }
}
