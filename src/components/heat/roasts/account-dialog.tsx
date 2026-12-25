import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { PickHandle } from "./pick-handle";
import { SignIn } from "./sign-in";

export type AccountDialogProps = {
  open: boolean;
  step: "sign-in" | "name" | "waiting" | null;
  /** Counts openings, so the dialog never comes back halfway through the last one. */
  round: number;
  problem: string | null;
  onCancel(): void;
  onReturnFocus(event: Event): void;
  onNamed(handle: string): void;
  onNameRefused(): void;
};

/** Sign-in, then the name picker. Loaded when someone first needs it, so other visitors never pay for it. */
export default function AccountDialog({
  open,
  step,
  round,
  problem,
  onCancel,
  onReturnFocus,
  onNamed,
  onNameRefused,
}: AccountDialogProps) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <DialogContent className="bi-dialog" onCloseAutoFocus={onReturnFocus}>
        {step === "sign-in" && <SignIn key={round} problem={problem} />}
        {step === "name" && <PickHandle key={round} onDone={onNamed} onFail={onNameRefused} />}
        {step === "waiting" && (
          <>
            <DialogTitle className="bi-display">One moment</DialogTitle>
            <DialogDescription>Signing you in…</DialogDescription>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
