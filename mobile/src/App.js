import { useState } from 'react';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AuthProvider, useAuth } from './auth/AuthContext';
import SplashScreen from './screens/SplashScreen';
import LoginScreen from './screens/LoginScreen';
import RootNavigator from './nav/RootNavigator';

function Gate() {
  const { user, starting } = useAuth();
  /* The opening animation plays once per cold start, alongside the
     session check -- not after it, so it never adds to the wait. */
  const [opened, setOpened] = useState(false);
  if (!opened || starting) return <SplashScreen onDone={() => setOpened(true)} />;
  return user ? <RootNavigator /> : <LoginScreen />;
}

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <AuthProvider>
        <Gate />
      </AuthProvider>
    </SafeAreaProvider>
  );
}
