import { Plugin, PluginKey } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/react";
import { ySyncPluginKey } from "@tiptap/y-tiptap";

const key = new PluginKey<boolean>("ownChange");

export const ownChange = () =>
  new Plugin<boolean>({
    key,
    state: {
      init: () => true,
      apply: (tr, was) => (tr.docChanged ? !tr.getMeta(ySyncPluginKey)?.isChangeOrigin : was),
    },
  });

/** Whether the last change was made here. New blocks of other people must not take the focus. */
export const isOwnChange = (editor: Editor) => key.getState(editor.state) !== false;
