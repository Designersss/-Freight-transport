import { cn } from "../lib/utils";
import { Card, CardContent } from "./card";
import { WorkspaceIcon, type WorkspaceIconName } from "./workspace-icon";

export function WorkspaceMetricCard({
  label,
  icon,
  status,
}: {
  label: string;
  icon: WorkspaceIconName;
  status: string;
}) {
  return (
    <Card>
      <CardContent className="movaro-workspace-metric-content flex items-center gap-3">
        <span className="movaro-workspace-metric-icon">
          <WorkspaceIcon name={icon} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-medium">{label}</h2>
          <p aria-hidden="true" className="text-2xl font-semibold tabular-nums">
            —
          </p>
          <p className="text-muted-foreground text-xs">{status}</p>
        </div>
      </CardContent>
    </Card>
  );
}

export function WorkspaceEmptyPanel({
  title,
  icon,
  message,
  description,
  className,
}: {
  title: string;
  icon: WorkspaceIconName;
  message: string;
  description: string;
  className?: string;
}) {
  return (
    <Card className={cn(className)}>
      <CardContent>
        <h2 className="font-semibold">{title}</h2>
        <div className="movaro-workspace-empty">
          <span className="movaro-workspace-metric-icon">
            <WorkspaceIcon name={icon} />
          </span>
          <p className="font-semibold">{message}</p>
          <p className="max-w-sm text-muted-foreground">{description}</p>
        </div>
      </CardContent>
    </Card>
  );
}
