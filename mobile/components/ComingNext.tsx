// Placeholder for tabs not built in the app yet (D-084 builds them one at a time).
import { Text, View } from "react-native";

import { useColors } from "@/lib/theme";

export default function ComingNext({ what }: { what: string }) {
  const c = useColors();
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: c.bg, padding: 24 }}>
      <Text style={{ color: c.muted, fontSize: 16, textAlign: "center" }}>{`${what} comes next.`}</Text>
    </View>
  );
}
