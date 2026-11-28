import { Check, X } from "lucide-react";
import { cn } from "../lib/utils";

export function FieldStatus({
  id,
  tone,
  children,
}: {
  id: string;
  tone: "success" | "error" | "neutral";
  children: string;
}) {
  return (
    <span
      id={id}
      role="status"
      className={cn(
        "inline-flex min-w-0 items-center gap-1 text-xs",
        tone === "success"
          ? "text-success"
          : tone === "error"
            ? "text-destructive"
            : "text-muted-foreground",
      )}
    >
      {children && tone === "success" && (
        <Check aria-hidden="true" className="size-4 shrink-0" />
      )}
      {children && tone === "error" && (
        <X aria-hidden="true" className="size-4 shrink-0" />
      )}
      {children}
    </span>
  );
}
