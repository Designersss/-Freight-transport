"use client";

import type { ReactNode } from "react";
import { BrandLogo } from "./components/brand-logo";
import { Link, usePathname } from "./navigation";

export interface NavigationItem {
  href: string;
  label: string;
  icon: ReactNode;
}

interface SidebarProps {
  brandHref: string;
  navigationLabel: string;
  items: readonly NavigationItem[];
}

export function Sidebar({ brandHref, navigationLabel, items }: SidebarProps) {
  const pathname = usePathname();

  return (
    <aside className="movaro-sidebar">
      <Link
        aria-label="Orvano"
        className="movaro-wordmark movaro-sidebar-brand"
        href={brandHref}
      >
        <BrandLogo />
      </Link>
      <nav aria-label={navigationLabel} className="movaro-sidebar-nav">
        {items.map((item) => (
          <Link
            aria-current={pathname === item.href ? "page" : undefined}
            className="movaro-sidebar-link"
            href={item.href}
            key={item.href}
          >
            {item.icon}
            <span>{item.label}</span>
          </Link>
        ))}
      </nav>
    </aside>
  );
}
