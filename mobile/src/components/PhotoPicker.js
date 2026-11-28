/*
 * Photos on a checklist point or a site update.
 *
 * The server takes a data URL, so the picture is read straight into
 * one rather than uploaded separately. Site photos are evidence, not
 * art: they are taken at a size that still shows a gauge reading but
 * does not take a minute to send over a site's signal.
 */
import { useState } from 'react';
import { View, Text, Image, Pressable, ScrollView, StyleSheet } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { colour, radius, type } from '../theme';

const QUALITY = 0.55;
const MAX_EDGE = 1600;

export function PhotoPicker({ label, existing = [], onPick, onRemove, busy, readOnly }) {
  const [err, setErr] = useState('');

  const take = async (fromCamera) => {
    setErr('');
    try {
      const perm = fromCamera
        ? await ImagePicker.requestCameraPermissionsAsync()
        : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        setErr(fromCamera ? 'The camera is not allowed for this app.' : 'Photos are not allowed for this app.');
        return;
      }
      const opts = {
        quality: QUALITY,
        base64: true,
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: false,
      };
      const res = fromCamera
        ? await ImagePicker.launchCameraAsync(opts)
        : await ImagePicker.launchImageLibraryAsync(opts);
      if (res.canceled) return;
      const a = res.assets && res.assets[0];
      if (!a || !a.base64) { setErr('That photo could not be read.'); return; }
      onPick(`data:${a.mimeType || 'image/jpeg'};base64,${a.base64}`);
    } catch (e) {
      setErr((e && e.message) || 'The camera did not open.');
    }
  };

  const srcOf = (p) => (typeof p === 'string' ? p : (p && (p.url || p.uri || p.photo)) || '');
  const idOf = (p) => (typeof p === 'string' ? p : (p && (p.id || p._id)) || '');

  return (
    <View style={{ gap: 8 }}>
      {label ? <Text style={styles.label}>{label}</Text> : null}

      {existing.length ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          {existing.map((p, i) => (
            <Pressable key={i} onPress={onRemove ? () => onRemove(idOf(p)) : undefined}>
              <Image source={{ uri: srcOf(p) }} style={styles.thumb} resizeMode="cover" />
            </Pressable>
          ))}
        </ScrollView>
      ) : (
        <Text style={styles.none}>No photos yet.</Text>
      )}

      {!readOnly ? (
        <View style={styles.buttons}>
          <Pressable style={styles.btn} onPress={() => take(true)} disabled={busy}>
            <Text style={styles.btnText}>{busy ? 'Sending…' : 'Take a photo'}</Text>
          </Pressable>
          <Pressable style={styles.btn} onPress={() => take(false)} disabled={busy}>
            <Text style={styles.btnText}>From the gallery</Text>
          </Pressable>
        </View>
      ) : null}

      {err ? <Text style={styles.err}>{err}</Text> : null}
    </View>
  );
}

export default PhotoPicker;

const styles = StyleSheet.create({
  label: { ...type.small, color: colour.muted, fontWeight: '600' },
  none: { ...type.tiny, color: colour.muted },
  thumb: { width: 84, height: 84, borderRadius: radius.sm, backgroundColor: colour.sunken },
  buttons: { flexDirection: 'row', gap: 10 },
  btn: {
    flex: 1, backgroundColor: colour.surface, borderWidth: 1, borderColor: colour.line,
    borderRadius: radius.md, paddingVertical: 11, alignItems: 'center',
  },
  btnText: { ...type.small, color: colour.brand, fontWeight: '700' },
  err: { ...type.tiny, color: colour.danger },
});
