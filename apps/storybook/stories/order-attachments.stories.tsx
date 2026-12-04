import type { Meta, StoryObj } from "@storybook/react-vite";
import { OrderAttachmentList } from "../../web/components/cabinet/order-attachment-list";

const meta = {
  title: "Orvano/Workspace/Order attachments",
  component: OrderAttachmentList,
  render: (args, { globals }) => (
    <OrderAttachmentList
      {...args}
      locale={globals.locale === "en" ? "en" : "ru"}
    />
  ),
  args: {
    locale: "ru",
    disabled: false,
    onDownload: () => undefined,
    onRemove: () => undefined,
  },
} satisfies Meta<typeof OrderAttachmentList>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Empty: Story = {
  args: { items: [] },
};

export const Files: Story = {
  args: {
    items: [
      {
        id: "32fd6511-31d1-4ba7-8cb0-d30d64cb7d88",
        fileName: "Синтетический-документ-для-заявки.pdf",
        byteSize: 1024,
        contentType: "application/pdf",
        readyAt: "2030-01-15T08:00:00.000Z",
      },
      {
        id: "32fd6511-31d1-4ba7-8cb0-d30d64cb7d89",
        fileName: `${"Synthetic-long-file-name-".repeat(5)}.png`,
        byteSize: 10485760,
        contentType: "image/png",
        readyAt: "2030-01-15T08:00:00.000Z",
      },
    ],
  },
};

export const Pending: Story = {
  args: { ...Files.args, disabled: true },
};

export const ReadOnly: Story = {
  args: { ...Files.args, readOnly: true },
};
