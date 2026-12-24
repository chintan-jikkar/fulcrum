import { useLocalSearchParams } from "expo-router";

import AccountForm from "@/components/AccountForm";
import { useBook } from "@/lib/book";

export default function EditAccount() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const account = useBook().book?.accounts.find((a) => a.id === id);
  return account ? <AccountForm key={id} editing={account} /> : null;
}
