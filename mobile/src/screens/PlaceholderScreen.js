/*
 * Every menu item has a screen from day one -- even before it is built.
 *
 * An app that silently drops a menu item teaches people not to trust
 * it. This says plainly what the screen will be and offers the website
 * in the meantime, which is honest and still useful.
 */
import { View, Text, StyleSheet, Pressable, Linking } from 'react-native';
import { baseUrl } from '../api/client';
import { colour, radius, type, shadow } from '../theme';

export default function PlaceholderScreen({ route }) {
  const { label, path } = route.params || {};
  return (
    <View style={styles.wrap}>
      <View style={styles.card}>
        <Text style={styles.title}>{label}</Text>
        <Text style={styles.body}>
          This screen is on the list but not built yet. Everything it shows is in the
          web app, and nothing here is missing from your menu — it is the same list of
          screens your login has on the website.
        </Text>
        <Pressable
          style={({ pressed }) => [styles.button, pressed && { opacity: 0.8 }]}
          onPress={() => Linking.openURL(baseUrl + (path || '/'))}
        >
          <Text style={styles.buttonText}>Open it in the browser</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: colour.bg, alignItems: 'center', justifyContent: 'center', padding: 24 },
  card: { backgroundColor: colour.surface, borderRadius: radius.lg, padding: 22, maxWidth: 420, ...shadow.card },
  title: { ...type.title, color: colour.text, marginBottom: 8 },
  body: { ...type.body, color: colour.muted, lineHeight: 21 },
  button: { marginTop: 18, borderWidth: 1, borderColor: colour.line, borderRadius: radius.sm, paddingVertical: 11, alignItems: 'center' },
  buttonText: { ...type.body, color: colour.text, fontWeight: '600' },
});
