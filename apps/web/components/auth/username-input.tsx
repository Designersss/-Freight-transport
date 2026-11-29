import { Input } from "@freight/ui";
import type { ComponentProps } from "react";

export function UsernameInput({
  invalid,
  ...props
}: Omit<
  ComponentProps<typeof Input>,
  "className" | "aria-invalid" | "aria-describedby"
> & {
  invalid: boolean;
}) {
  return (
    <div className="relative">
      <span
        aria-hidden="true"
        className="absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground"
      >
        @
      </span>
      <Input
        {...props}
        className="pl-8"
        aria-invalid={invalid}
        aria-describedby={
          invalid
            ? "username-hint username-status username-error"
            : "username-hint username-status"
        }
      />
    </div>
  );
}
