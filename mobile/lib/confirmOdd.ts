// The "Is this right?" box for lib/oddAmount.ts. Apart from it, so node can test that file.
import { Alert } from "react-native";

/** True to save: at once when there is nothing to ask. */
export function confirmOdd(question: string | null): Promise<boolean> {
  if (question === null) return Promise.resolve(true);
  return new Promise((resolve) => {
    Alert.alert("Is this right?", question, [
      { text: "Go back", style: "cancel", onPress: () => resolve(false) },
      { text: "Save it", onPress: () => resolve(true) },
    ]);
  });
}
