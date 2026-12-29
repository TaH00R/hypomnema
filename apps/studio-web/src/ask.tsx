import { createRoot } from "react-dom/client";
import { Dialog } from "./dialogs";

/**
 * Asks before something that cannot be taken back. Not `confirm`, which the desktop and mobile
 * apps replace with one that answers later, so that every question would count as a yes.
 */
export function ask(title: string, text: string, action: string): Promise<boolean> {
  return new Promise((answer) => {
    const place = document.body.appendChild(document.createElement("div"));
    const root = createRoot(place);
    let isAgreed = false;
    const close = () => {
      answer(isAgreed);
      // Not while it is still being drawn.
      setTimeout(() => (root.unmount(), place.remove()));
    };
    const agree = async () => void (isAgreed = true);
    root.render(
      <Dialog title={title} action={action} onSubmit={agree} onClose={close}>
        <p>{text}</p>
      </Dialog>,
    );
  });
}
