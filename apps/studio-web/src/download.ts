import { isNative, saveNatively } from "./native";

export async function download(name: string, type: string, content: string | Uint8Array<ArrayBuffer>): Promise<void> {
  if (isNative) return saveNatively(name, content);
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}
