import { BrandLogo } from "@freight/ui/components/brand-logo";
import { Link } from "@freight/ui/navigation";
import type { ReactNode, Ref } from "react";

export function AuthPanel({
  title,
  description,
  children,
  headingRef,
  compactHeading = false,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  headingRef?: Ref<HTMLHeadingElement>;
  compactHeading?: boolean;
}) {
  return (
    <main id="main-content" tabIndex={-1} className="movaro-auth">
      <div className="movaro-auth-content">
        <Link aria-label="Orvano" href="/" className="movaro-auth-brand">
          <BrandLogo />
        </Link>
        <div
          className={
            compactHeading
              ? "movaro-auth-heading movaro-auth-heading-compact"
              : "movaro-auth-heading"
          }
        >
          <h1 ref={headingRef} tabIndex={headingRef ? -1 : undefined}>
            {title}
          </h1>
          {description && <p>{description}</p>}
        </div>
        {children}
      </div>
    </main>
  );
}
