/*
 * The tabs are built at runtime from the generated web-app menu and the
 * placement table -- not hand-written per role. Adding a menu item on
 * the website and running `npm run menu` is enough to make it appear.
 */
import { NavigationContainer } from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useAuth } from '../auth/AuthContext';
import { menuForRole } from './menu.generated';
import { TABS } from './placement';
import NavIcon from '../components/NavIcon';
import BrandBar from '../components/BrandBar';
import HomeScreen from '../screens/HomeScreen';
import MoreScreen from '../screens/MoreScreen';
import PlaceholderScreen from '../screens/PlaceholderScreen';
import { colour } from '../theme';

const Tab = createBottomTabNavigator();
const Stack = createNativeStackNavigator();

/* Only Home is a real screen so far; everything else lands on the
   placeholder, which names itself and offers the website. */
function screenFor(key) {
  if (key === 'dash') return HomeScreen;
  return PlaceholderScreen;
}

function Tabs() {
  const { role } = useAuth();
  const items = menuForRole(role);
  const byKey = Object.fromEntries(items.map((m) => [m.key, m]));
  const tabs = TABS[role] || [['dash', 'Home', 'home']];

  return (
    <>
      <BrandBar />
      <Tab.Navigator
        screenOptions={{
          headerShown: false,
          tabBarActiveTintColor: colour.brand,
          tabBarInactiveTintColor: '#8b94a3',
          tabBarStyle: { backgroundColor: colour.surface, borderTopColor: colour.line, height: 62, paddingBottom: 6, paddingTop: 6 },
          tabBarLabelStyle: { fontSize: 10.5 },
        }}
      >
        {tabs.map(([keys, label, icon]) => {
          const first = Array.isArray(keys) ? keys[0] : keys;
          const item = byKey[first] || { key: first, label, path: '/' };
          return (
            <Tab.Screen
              key={first}
              name={label}
              component={screenFor(first)}
              initialParams={{ key: first, label: item.label, path: item.path, group: Array.isArray(keys) ? keys : null }}
              options={{ tabBarIcon: ({ focused }) => <NavIcon name={icon} focused={focused} /> }}
            />
          );
        })}
        <Tab.Screen
          name="More"
          component={MoreScreen}
          options={{ tabBarIcon: ({ focused }) => <NavIcon name="dots" focused={focused} /> }}
        />
      </Tab.Navigator>
    </>
  );
}

export default function RootNavigator() {
  return (
    <NavigationContainer>
      <Stack.Navigator screenOptions={{ headerShown: false }}>
        <Stack.Screen name="Tabs" component={Tabs} />
        <Stack.Screen
          name="Screen"
          component={PlaceholderScreen}
          options={({ route }) => ({
            headerShown: true,
            title: (route.params && route.params.label) || '',
            headerStyle: { backgroundColor: colour.ink },
            headerTintColor: colour.onInk,
          })}
        />
      </Stack.Navigator>
    </NavigationContainer>
  );
}
