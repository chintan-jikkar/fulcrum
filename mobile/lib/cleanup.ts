// What leaves the phone when its user does: sign-out, an ended session, or a deleted account.
import { clearRetryKeys } from "./api";
import { onWipe } from "./auth";
import { resetBook } from "./book";
import { forgetAnswers } from "./countedMemory";
import { deleteDraft } from "./draftStore";
import { deleteExports } from "./export";
import { cancelReminders } from "./reminders";
import { wipeVault } from "./vault";

onWipe(async () => {
  clearRetryKeys();
  resetBook();
  // Each one runs even if another fails.
  await Promise.allSettled([wipeVault(), cancelReminders(), (async () => deleteExports())(), (async () => forgetAnswers())(), (async () => deleteDraft())()]);
});
