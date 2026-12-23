import { Toaster } from "sonner";
import { useTheme } from "./providers";

/** At the bottom centre, where a message never covers the Complete sale button. */
export function Toasts() {
  const { resolved } = useTheme();
  return (
    <Toaster
      theme={resolved}
      position="bottom-center"
      richColors
      closeButton
      toastOptions={{ duration: 4000 }}
    />
  );
}
