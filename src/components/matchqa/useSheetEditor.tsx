import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ConfirmDeleteModal } from "@/components/matchqa/ConfirmDeleteModal";
import { SheetModal } from "@/components/matchqa/SheetModal";
import { useShell } from "@/components/matchqa/shell-context";
import { deleteSheet, saveSheet, type Sheet } from "@/lib/sheets";

/** Admin add/edit/remove flow for Google Sheets. */
export function useSheetEditor() {
  const queryClient = useQueryClient();
  const { showToast } = useShell();
  const [editing, setEditing] = useState<{ sheet: Sheet | null } | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{
    sheet: Sheet;
    resolve: (ok: boolean) => void;
  } | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["sheets"] });

  const handleDelete = (sheet: Sheet): Promise<boolean> =>
    new Promise((resolve) => {
      setPendingDelete({ sheet, resolve });
    });

  const confirmDelete = async () => {
    if (!pendingDelete || deletingBusy) return;
    setDeletingBusy(true);
    try {
      await deleteSheet(pendingDelete.sheet.id);
      await refresh();
      showToast("Sheet removed.");
      pendingDelete.resolve(true);
      setPendingDelete(null);
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Could not remove the sheet.");
      pendingDelete.resolve(false);
      setPendingDelete(null);
    } finally {
      setDeletingBusy(false);
    }
  };

  const cancelDelete = () => {
    if (deletingBusy || !pendingDelete) return;
    pendingDelete.resolve(false);
    setPendingDelete(null);
  };

  const modal = (
    <>
      {editing && (
        <SheetModal
          sheet={editing.sheet}
          onCancel={() => setEditing(null)}
          onSave={async (values) => {
            await saveSheet(editing.sheet?.id ?? null, values);
            await refresh();
            setEditing(null);
            showToast(editing.sheet ? "Sheet updated." : "Sheet added.");
          }}
        />
      )}
      <ConfirmDeleteModal
        open={!!pendingDelete}
        title="Remove sheet"
        message={
          pendingDelete
            ? `Remove "${pendingDelete.sheet.name}" from Sheets? The Google Sheet itself is not deleted, and an administrator can restore this tab from Settings.`
            : ""
        }
        confirmLabel="Remove sheet"
        busy={deletingBusy}
        onConfirm={confirmDelete}
        onCancel={cancelDelete}
      />
    </>
  );

  return { openEditor: (sheet: Sheet | null) => setEditing({ sheet }), handleDelete, modal };
}
