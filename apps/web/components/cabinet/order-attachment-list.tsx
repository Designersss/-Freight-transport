import type { orderAttachmentOutput } from "@freight/auth/contracts";
import { type Locale, messages } from "@freight/i18n";
import { Button } from "@freight/ui";
import type { z } from "zod";

type Attachment = z.infer<typeof orderAttachmentOutput>;

export function OrderAttachmentList({
  locale,
  items,
  disabled,
  readOnly = false,
  onDownload,
  onRemove,
}: {
  locale: Locale;
  items: Attachment[];
  disabled: boolean;
  readOnly?: boolean;
  onDownload: (item: Attachment) => void;
  onRemove: (item: Attachment) => void;
}) {
  const t = messages[locale].workspace;
  return items.length === 0 ? (
    <p className="text-muted-foreground">{t.orderAttachmentsEmpty}</p>
  ) : (
    <ul className="divide-y divide-border">
      {items.map((item) => (
        <li
          key={item.id}
          className="flex min-w-0 flex-wrap items-center justify-between gap-3 py-3"
        >
          <div className="min-w-0 flex-[1_1_10rem]">
            <p className="font-medium [overflow-wrap:anywhere]">
              {item.fileName}
            </p>
            <p className="text-muted-foreground text-xs tabular-nums">
              {new Intl.NumberFormat(locale, {
                style: "unit",
                unit: "byte",
              }).format(item.byteSize)}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={disabled}
              onClick={() => onDownload(item)}
            >
              {t.documentsDownload}
            </Button>
            {!readOnly && (
              <Button
                type="button"
                variant="ghost"
                disabled={disabled}
                onClick={() => onRemove(item)}
              >
                {t.orderAttachmentRemove}
              </Button>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}
