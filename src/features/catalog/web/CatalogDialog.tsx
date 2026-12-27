import type { FormEvent, ReactNode } from "react";
import { Dialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import { RiCloseLine } from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import { IconButton } from "@/components/base/buttons/icon-button";
import styles from "./CatalogLayout.module.css";

type Props = {
  title: string;
  submitLabel: string;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  children: ReactNode;
  wide?: boolean;
};

export function CatalogDialog({ title, submitLabel, busy, error, onClose, onSubmit, children, wide }: Props) {
  return (
    <ModalOverlay
      isOpen
      isDismissable={!busy}
      isKeyboardDismissDisabled={busy}
      onOpenChange={(open) => { if (!open) onClose(); }}
      className={`dark ${styles.itemOverlay} fixed inset-0 z-50 flex items-end justify-center bg-black/80 backdrop-blur-sm sm:items-center sm:p-6`}
    >
      <Modal className={`${styles.itemModal} w-full ${wide ? "max-w-3xl" : "max-w-lg"} overflow-hidden rounded-t-3xl border border-border-component-detail-container shadow-2xl sm:rounded-3xl`}>
        <Dialog className="bui-admin outline-none">
          <form onSubmit={onSubmit} className="flex max-h-[95dvh] flex-col">
            <header className="flex shrink-0 items-center justify-between gap-3 border-b border-separator-border bg-background-secondary-default px-4 py-4 sm:px-6">
              <Heading slot="title" className="truncate text-title-3-semibold">{title}</Heading>
              <IconButton icon={RiCloseLine} aria-label="Cerrar" disabled={busy} onClick={onClose} />
            </header>
            <div className="min-h-0 space-y-5 overflow-y-auto overscroll-contain px-4 py-5 sm:px-6">
              {children}
            </div>
            <footer className="shrink-0 space-y-2 border-t border-separator-border bg-background-secondary-default px-4 py-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6">
              {error && <p role="alert" className="text-body-2-medium text-status-rose-text">{error}</p>}
              <div className="flex flex-wrap justify-end gap-2">
                <Button variant="secondary" disabled={busy} onClick={onClose}>Cancelar</Button>
                <Button type="submit" disabled={busy}>{submitLabel}</Button>
              </div>
            </footer>
          </form>
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
