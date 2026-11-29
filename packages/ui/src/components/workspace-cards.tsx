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
      <CardContent className="flex flex-col gap-2">
        <div className="flex items-center gap-2 text-muted-foreground">
          <WorkspaceIcon name={icon} />
          <h2 className="text-sm font-medium">{label}</h2>
        </div>
        <p aria-hidden="true" className="text-2xl font-semibold">
          —
        </p>
        <p className="text-muted-foreground text-xs">{status}</p>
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
          <WorkspaceIcon name={icon} />
          <p className="font-semibold">{message}</p>
          <p className="text-muted-foreground">{description}</p>
        </div>
      </CardContent>
    </Card>
  );
}
