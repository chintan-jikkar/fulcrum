import { useFonts } from 'expo-font';
import * as Notifications from 'expo-notifications';
import { DarkTheme, DefaultTheme, type Href, router, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect } from 'react';
import { Platform } from 'react-native';
import 'react-native-reanimated';

import { useColorScheme } from '@/components/useColorScheme';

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
  const [loaded, error] = useFonts({
    SpaceMono: require('../assets/fonts/SpaceMono-Regular.ttf'),
  });

  // Expo Router uses Error Boundaries to catch errors in the navigation tree.
  useEffect(() => {
    if (error) throw error;
  }, [error]);

  useEffect(() => {
    if (loaded) {
      SplashScreen.hideAsync();
    }
  }, [loaded]);

  if (!loaded) {
    return null;
  }

  return (
    <>
      <RootLayoutNav />
      {Platform.OS !== 'web' && <ReminderTaps />}
    </>
  );
}

/** Tapping a reminder opens the card or the subscriptions list, even if the app was closed. */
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

  return (
    <ThemeProvider value={colorScheme === 'dark' ? DarkTheme : DefaultTheme}>
      <Stack>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen
          name="add"
          // The sheet draws its own top bar (app/add.tsx): the system's see-through sheet header
          // covered the first row of the form.
          options={{ presentation: 'modal', headerShown: false }}
        />
        <Stack.Screen name="txn/[id]" options={{ presentation: 'modal', headerShown: false }} />
        <Stack.Screen name="split" options={{ presentation: 'modal', headerShown: false }} />
        <Stack.Screen name="person/[id]" options={{ title: '', headerBackTitle: 'Friends' }} />
        <Stack.Screen name="account/[id]" options={{ title: '', headerBackTitle: 'Back' }} />
        <Stack.Screen name="account-new" options={{ presentation: 'modal', headerShown: false }} />
        <Stack.Screen name="account-edit" options={{ presentation: 'modal', headerShown: false }} />
        <Stack.Screen name="card-vault" options={{ presentation: 'modal', headerShown: false }} />
        <Stack.Screen name="categories" options={{ title: 'Categories', headerBackTitle: 'Profile' }} />
        <Stack.Screen name="subscriptions" options={{ title: 'Subscriptions', headerBackTitle: 'Back' }} />
        <Stack.Screen name="subscription-new" options={{ presentation: 'modal', headerShown: false }} />
      </Stack>
    </ThemeProvider>
  );
}
