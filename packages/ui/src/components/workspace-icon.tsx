import {
  ArrowLeft,
  Building2,
  CalendarDays,
  ChartNoAxesColumn,
  ClipboardList,
  Inbox,
  LogOut,
  Truck,
  Users,
  Wallet,
} from "lucide-react";

const icons = {
  back: ArrowLeft,
  calendar: CalendarDays,
  chart: ChartNoAxesColumn,
  company: Building2,
  equipment: Truck,
  inbox: Inbox,
  logout: LogOut,
  requests: ClipboardList,
  users: Users,
  wallet: Wallet,
};

export type WorkspaceIconName = keyof typeof icons;

export function WorkspaceIcon({ name }: { name: WorkspaceIconName }) {
  const Icon = icons[name];
  return <Icon aria-hidden="true" size={16} />;
}
