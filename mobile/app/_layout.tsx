import * as Notifications from 'expo-notifications';
import { DarkTheme, DefaultTheme, type Href, router, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';
import 'react-native-reanimated';

import { SavedBar } from '@/components/SavedBar';
import { useColorScheme } from '@/components/useColorScheme';
import { session, useSession } from '@/lib/auth';
import { refreshBook } from '@/lib/book';
import '@/lib/cleanup'; // says what to erase when the user leaves

export {
  // Catch any errors thrown by the Layout component.
  ErrorBoundary,
} from 'expo-router';

export const unstable_settings = {
  anchor: '(tabs)',
};

// Prevent the splash screen from auto-hiding before asset loading is complete.
SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const { phase } = useSession();
  useEffect(() => {
    session.restore();
  }, []);
  // The splash screen stays until we know whether someone is signed in.
  useEffect(() => {
    if (phase !== 'loading') SplashScreen.hideAsync();
  }, [phase]);
  // Back from the background: load again. iOS keeps the app for days, and "Today" on the add sheet
  // is the server's date from the last load, so yesterday's data would date a new entry yesterday.
  useEffect(() => {
    if (phase !== 'in') return;
    let away = false;
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'background') away = true;
      if (s !== 'active' || !away) return;
      away = false;
      refreshBook();
    });
    return () => sub.remove();
  }, [phase]);
  if (phase === 'loading') return null;

  return (
    <>
      <RootLayoutNav />
      {phase === 'in' && <SavedBar />}
      {/* Only when signed in; a reminder tapped earlier waits until then. */}
      {Platform.OS !== 'web' && phase === 'in' && <ReminderTaps />}
    </>
  );
}

/** Tapping a reminder opens the card or the recurring payments list, even if the app was closed. */
function ReminderTaps() {
  const response = Notifications.useLastNotificationResponse();
  useEffect(() => {
    const url = response?.notification.request.content.data?.url;
    if (typeof url !== 'string') return;
    router.push(url as Href);
    Notifications.clearLastNotificationResponse(); // don't open it again on the next launch
  }, [response]);
  return null;
}

function RootLayoutNav() {
  const colorScheme = useColorScheme();
  const { phase } = useSession();

  return (
    <ThemeProvider value={colorScheme === 'dark' ? DarkTheme : DefaultTheme}>
      {/* Every screen is listed inside a guard: a link or a reminder cannot open one that the
          current phase does not allow. A new screen file must be added here. */}
      <Stack>
        <Stack.Protected guard={phase === 'in'}>
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="month" options={{ title: 'Money in and out', headerBackTitle: 'Overview' }} />
          <Stack.Screen name="entries" options={{ title: '', headerBackTitle: 'Back' }} />
          <Stack.Screen
            name="add"
            // The sheet draws its own top bar (app/add.tsx): the system's see-through sheet header
            // covered the first row of the form.
            options={{ presentation: 'modal', headerShown: false }}
          />
          <Stack.Screen name="txn/[id]" options={{ presentation: 'modal', headerShown: false }} />
          <Stack.Screen name="split" options={{ presentation: 'modal', headerShown: false }} />
          <Stack.Screen name="receipt" options={{ presentation: 'modal', headerShown: false }} />
          <Stack.Screen name="person/[id]" options={{ title: '', headerBackTitle: 'Friends' }} />
          <Stack.Screen name="person-opening" options={{ presentation: 'modal', headerShown: false }} />
          <Stack.Screen name="account/[id]" options={{ title: '', headerBackTitle: 'Back' }} />
          <Stack.Screen name="import/[id]" options={{ title: 'Check statement', headerBackTitle: 'Back' }} />
          <Stack.Screen name="account-new" options={{ presentation: 'modal', headerShown: false }} />
          <Stack.Screen name="account-edit" options={{ presentation: 'modal', headerShown: false }} />
          <Stack.Screen name="match" options={{ presentation: 'modal', headerShown: false }} />
          <Stack.Screen name="card-vault" options={{ presentation: 'modal', headerShown: false }} />
          <Stack.Screen name="categories" options={{ title: 'Categories', headerBackTitle: 'Profile' }} />
          <Stack.Screen name="category-edit" options={{ presentation: 'modal', headerShown: false }} />
          <Stack.Screen name="subscriptions" options={{ title: 'Recurring payments', headerBackTitle: 'Back' }} />
          <Stack.Screen name="subscription-new" options={{ presentation: 'modal', headerShown: false }} />
          <Stack.Screen name="budgets" options={{ title: 'Budgets', headerBackTitle: 'Back' }} />
          <Stack.Screen name="budget-edit" options={{ presentation: 'modal', headerShown: false }} />
          <Stack.Screen name="pay" options={{ title: 'Jobs and pay', headerBackTitle: 'Back' }} />
          <Stack.Screen name="job-edit" options={{ presentation: 'modal', headerShown: false }} />
          <Stack.Screen name="shift-edit" options={{ presentation: 'modal', headerShown: false }} />
          <Stack.Screen name="payday-confirm" options={{ presentation: 'modal', headerShown: false }} />
          <Stack.Screen name="wallet-setup" options={{ title: 'Wallet taps', headerBackTitle: 'Profile' }} />
          <Stack.Screen name="restore" options={{ title: 'Load a backup', headerBackTitle: 'Profile' }} />
          <Stack.Screen name="delete-account" options={{ title: 'Delete account', headerBackTitle: 'Profile' }} />
        </Stack.Protected>
        <Stack.Protected guard={phase === 'out'}>
          <Stack.Screen name="sign-in" options={{ headerShown: false }} />
        </Stack.Protected>
        <Stack.Protected guard={phase === 'gone'}>
          <Stack.Screen name="account-deleted" options={{ headerShown: false }} />
        </Stack.Protected>
      </Stack>
    </ThemeProvider>
  );
}
