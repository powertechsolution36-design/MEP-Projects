/*
 * The slim bar above every screen: the mark, the stacked wordmark, and
 * who is signed in. It is what stops the app feeling like a different
 * product from the website.
 */
import { View, Text, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import BrandMark from './BrandMark';
import { useAuth } from '../auth/AuthContext';
import { ROLE_LABELS } from '../nav/menu.generated';
import { colour } from '../theme';

export default function BrandBar() {
  const { user, role } = useAuth();
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.bar, { paddingTop: insets.top + 8 }]}>
      <BrandMark size={34} colour={colour.brand} />
      <View style={{ marginLeft: 9 }}>
        <Text style={styles.mep}>MEP</Text>
        <Text style={styles.projects}>P R O J E C T S</Text>
      </View>
      <View style={styles.who}>
        <Text style={styles.name} numberOfLines={1}>{(user && user.name) || ''}</Text>
        <Text style={styles.role} numberOfLines={1}>
          {(ROLE_LABELS[role] || role || '').toUpperCase()}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { backgroundColor: colour.ink, paddingHorizontal: 16, paddingBottom: 10, flexDirection: 'row', alignItems: 'center' },
  mep: { color: colour.brand, fontSize: 17, fontWeight: '800', lineHeight: 18 },
  projects: { color: colour.onInkMuted, fontSize: 8, letterSpacing: 3.4, marginTop: 1 },
  who: { marginLeft: 'auto', alignItems: 'flex-end', maxWidth: 160 },
  name: { color: colour.onInk, fontSize: 12.5, fontWeight: '600' },
  role: { color: colour.onInkMuted, fontSize: 10, marginTop: 1 },
});
