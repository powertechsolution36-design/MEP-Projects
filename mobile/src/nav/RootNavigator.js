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
import StockScreen from '../screens/StockScreen';
import IssueScreen from '../screens/IssueScreen';
import TransferScreen from '../screens/TransferScreen';
import ChallansScreen from '../screens/ChallansScreen';
import ReturnsScreen from '../screens/ReturnsScreen';
import HistoryScreen from '../screens/HistoryScreen';
import CategoriesScreen from '../screens/CategoriesScreen';
import MyMaterialScreen from '../screens/MyMaterialScreen';
import ClientsScreen from '../screens/ClientsScreen';
import EnquiriesScreen from '../screens/EnquiriesScreen';
import SalesOrdersScreen from '../screens/SalesOrdersScreen';
import QuotationsScreen from '../screens/QuotationsScreen';
import ProjectsScreen from '../screens/ProjectsScreen';
import PaymentsScreen from '../screens/PaymentsScreen';
import ContractsScreen from '../screens/ContractsScreen';
import ServiceCallsScreen from '../screens/ServiceCallsScreen';
import DailyTasksScreen from '../screens/DailyTasksScreen';
import ChecklistsScreen from '../screens/ChecklistsScreen';
import UsersScreen from '../screens/UsersScreen';
import CompanyProfileScreen from '../screens/CompanyProfileScreen';
import CustomerLoginsScreen from '../screens/CustomerLoginsScreen';
import PlatformScreen from '../screens/PlatformScreen';
import SubscriptionsScreen from '../screens/SubscriptionsScreen';
import ReportsScreen from '../screens/ReportsScreen';
import MoreScreen from '../screens/MoreScreen';
import PlaceholderScreen from '../screens/PlaceholderScreen';
import { colour } from '../theme';

const Tab = createBottomTabNavigator();
const Stack = createNativeStackNavigator();

/* The screens that are built. Anything not listed here lands on the
   placeholder, which names itself and offers the website -- so the app
   is always navigable, and this table is the honest progress report. */
const BUILT = {
  dash: HomeScreen,
  stock: StockScreen,
  invissue: IssueScreen,
  invtransfer: TransferScreen,
  challans: ChallansScreen,
  invreturn: ReturnsScreen,
  invhistory: HistoryScreen,
  invcats: CategoriesScreen,
  mymaterial: MyMaterialScreen,
  clients: ClientsScreen,
  enquiries: EnquiriesScreen,
  won: EnquiriesScreen,
  lost: EnquiriesScreen,
  sos: SalesOrdersScreen,
  soclosing: SalesOrdersScreen,
  quotations: QuotationsScreen,
  projects: ProjectsScreen,
  payments: PaymentsScreen,
  pmlist: ContractsScreen,
  service: ServiceCallsScreen,
  myservice: ServiceCallsScreen,
  dailyTasks: DailyTasksScreen,
  checklists: ChecklistsScreen,
  users: UsersScreen,
  companyprofile: CompanyProfileScreen,
  customerLogins: CustomerLoginsScreen,
  reports: ReportsScreen,
  companies: PlatformScreen,
  usage: PlatformScreen,
  revenue: PlatformScreen,
  expiring: PlatformScreen,
  locations: PlatformScreen,
  subscriptions: SubscriptionsScreen,
};

function screenFor(key) {
  return BUILT[key] || PlaceholderScreen;
}

/* Pushed from More. The same table decides what you get, so an item
   reached from the menu and the same item reached from a tab are the
   same screen -- never a real one in one place and a stub in the other. */
function ScreenRoute(props) {
  const key = (props.route && props.route.params && props.route.params.key) || '';
  const Real = screenFor(key);
  return <Real {...props} />;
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
          component={ScreenRoute}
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
