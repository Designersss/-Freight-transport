import type { orderLabelsOutput } from "@freight/auth/contracts";
import { Badge } from "@freight/ui";
import type { z } from "zod";

export type OrderLabel = z.infer<typeof orderLabelsOutput>["items"][number];

const colors: Record<OrderLabel["color"], string> = {
  GRAY: "bg-slate-500",
  RED: "bg-red-500",
  AMBER: "bg-amber-500",
  GREEN: "bg-green-500",
  BLUE: "bg-blue-500",
  PURPLE: "bg-purple-500",
};

export function OrderLabelDot({ color }: { color: OrderLabel["color"] }) {
  return (
    <span
      aria-hidden="true"
      className={`size-2 shrink-0 rounded-full ${colors[color]}`}
    />
  );
}

export function OrderLabelBadges({ labels }: { labels: OrderLabel[] }) {
  if (!labels.length) return null;
  return (
    <div className="mt-1 flex min-w-0 flex-wrap gap-1">
      {labels.map((label) => (
        <Badge
          key={label.id}
          variant="secondary"
          className="max-w-full shrink whitespace-normal text-left [overflow-wrap:anywhere]"
        >
          <OrderLabelDot color={label.color} />
          <span className="min-w-0">{label.name}</span>
        </Badge>
      ))}
    </div>
  );
}
