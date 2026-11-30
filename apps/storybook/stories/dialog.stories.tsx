import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@freight/ui";
import type { Meta, StoryObj } from "@storybook/react-vite";

const meta = {
  title: "MOVARO/Overlays/Dialog",
  component: Dialog,
} satisfies Meta<typeof Dialog>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: (_, { globals }) => {
    const ru = globals.locale !== "en";
    const close = ru ? "Закрыть" : "Close";
    return (
      <Dialog>
        <DialogTrigger asChild>
          <Button>{ru ? "Открыть окно" : "Open dialog"}</Button>
        </DialogTrigger>
        <DialogContent closeLabel={ru ? "Закрыть окно" : "Close dialog"}>
          <DialogHeader>
            <DialogTitle>
              {ru ? "Сведения о заявке" : "Request details"}
            </DialogTitle>
            <DialogDescription>
              {ru ? "Демонстрационное содержимое." : "Example content."}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline">{close}</Button>
            </DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  },
};
