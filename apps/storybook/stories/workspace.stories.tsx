import { messages } from "@freight/i18n";
import {
  WorkspaceEmptyPanel,
  WorkspaceMetricCard,
} from "@freight/ui/components/workspace-cards";
import type { Meta, StoryObj } from "@storybook/react-vite";

const meta = { title: "MOVARO/Workspace/Overview" } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const Metrics: Story = {
  render: (_, { globals }) => {
    const t = messages[globals.locale === "en" ? "en" : "ru"].workspace;
    return (
      <main className="movaro-workspace-popover rounded-xl bg-background p-3">
        <section aria-label={t.overview} className="movaro-workspace-stats">
          <WorkspaceMetricCard
            label={t.activeRequests}
            icon="requests"
            status={t.planned}
          />
          <WorkspaceMetricCard
            label={t.freeEquipment}
            icon="equipment"
            status={t.planned}
          />
          <WorkspaceMetricCard
            label={t.workingDrivers}
            icon="users"
            status={t.planned}
          />
          <WorkspaceMetricCard
            label={t.revenue}
            icon="wallet"
            status={t.planned}
          />
        </section>
      </main>
    );
  },
};

export const EmptyPanels: Story = {
  render: (_, { globals }) => {
    const t = messages[globals.locale === "en" ? "en" : "ru"].workspace;
    return (
      <main className="movaro-workspace-popover rounded-xl bg-background p-3">
        <div className="movaro-workspace-panels">
          <WorkspaceEmptyPanel
            title={t.requests}
            icon="requests"
            message={t.requestsEmpty}
            description={t.requestsDescription}
          />
          <WorkspaceEmptyPanel
            title={t.schedule}
            icon="calendar"
            message={t.scheduleEmpty}
            description={t.scheduleDescription}
          />
        </div>
      </main>
    );
  },
};
