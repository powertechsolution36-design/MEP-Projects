/*
 * My Material -- what this person is personally holding, and the way
 * they hand it back. The store accepts or rejects the request; nothing
 * leaves their name until it does.
 */
import { useMemo, useState } from 'react';
import { View, Text, Pressable, Modal, ScrollView, TextInput, StyleSheet, Animated } from 'react-native';
import { api } from '../api/client';
import { useRecords, RecordList } from '../components/RecordList';
import { Card, Pill, Button, Banner, Chips } from '../components/ui';
import { colour, radius, type } from '../theme';
import { useSheetLift, useSheetSwipe } from '../components/forms';
import { useSort, modesFor } from '../components/sort';

function balanceOf(i) {
  return Math.max(0, (Number(i.quantityIssued) || 0) - (Number(i.quantityReturned) || 0) - (Number(i.quantityUsed) || 0));
}

export default function MyMaterialScreen() {
  const [tab, setTab] = useState('holding');
  const [asking, setAsking] = useState(null);

  const state = useRecords('mymaterial', async () => {
    const r = await api.get('/api/inventory/my-material');
    return (r && r.issues) || [];
  });

  const all = state.data || [];
  const counts = useMemo(() => ({
    holding: all.filter((i) => balanceOf(i) > 0).length,
    closed: all.filter((i) => balanceOf(i) === 0).length,
  }), [all]);

  const rows = useMemo(
    () => (tab === 'holding' ? all.filter((i) => balanceOf(i) > 0) : all.filter((i) => balanceOf(i) === 0)),
    [all, tab]
  );

  /* Sorting, the same four orders as the website plus the ones that
     suit this list -- see components/sort.js. */
  const sortModes = modesFor({});
  const [sort, setSort] = useSort('myMaterial', sortModes);

  return (
    <>
      <RecordList
        sort={{ value: sort, onChange: setSort, modes: sortModes }}
        sortBy={{ name: (i) => i.itemName }}
        state={state}
        rows={rows}
        noun="item"
        keyOf={(i) => String(i.id)}
        filters={
          <Chips
            options={[
              { key: 'holding', label: 'With me', count: counts.holding },
              { key: 'closed', label: 'Settled', count: counts.closed },
            ]}
            value={tab}
            onChange={setTab}
          />
        }
        emptyTitle={tab === 'holding' ? 'Nothing with you' : 'Nothing settled yet'}
        emptyNote={tab === 'holding' ? 'Material issued to you will show here.' : undefined}
        renderItem={({ item }) => {
          const bal = balanceOf(item);
          return (
            <Card style={styles.row}>
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={styles.name} numberOfLines={2}>{item.itemName || 'Item'}</Text>
                <Text style={styles.note} numberOfLines={1}>{item.site || 'Site'}</Text>
                <View style={styles.pills}>
                  <Pill label={item.status || 'Issued'} tone={bal > 0 ? 'brand' : 'ok'} />
                  {item.returnRequested ? <Pill label="Return asked for" tone="warn" /> : null}
                  {item.returnable && bal > 0 && !item.returnRequested ? (
                    <Pressable onPress={() => setAsking(item)}>
                      <Text style={styles.link}>Hand it back</Text>
                    </Pressable>
                  ) : null}
                </View>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={styles.qty}>{bal}</Text>
                <Text style={styles.unit}>held</Text>
              </View>
            </Card>
          );
        }}
      />

      {asking ? (
        <AskSheet
          issue={asking}
          onClose={() => setAsking(null)}
          onDone={() => { setAsking(null); state.reload(true); }}
        />
      ) : null}
    </>
  );
}

function AskSheet({ issue, onClose, onDone }) {
  const bal = balanceOf(issue);
  const [qty, setQty] = useState(String(bal));
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const send = async () => {
    const q = Number(qty);
    if (!(q > 0 && q <= bal)) return setErr(`Enter between 1 and ${bal}.`);
    setErr(''); setBusy(true);
    try {
      await api.post(`/api/inventory/issues/${issue.id}/return-request`, { quantity: q, note: note || undefined });
      onDone();
    } catch (e) { setErr((e && e.message) || 'Could not send the request.'); }
    finally { setBusy(false); }
  };

  /* Lifted clear of the soft keyboard -- see useSheetLift. */
  const lift = useSheetLift('80%');
  /* Swipe it down to close -- see useSheetSwipe. */
  const swipe = useSheetSwipe(onClose);

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} />
      <Animated.View style={[styles.sheet, lift, swipe.style]}>
        {/* The drag strip: a thumb-tall band across the top of the sheet,
            not just the 4pt bar, or it would be unmissable to look at and
            impossible to catch. */}
        <View {...swipe.handle} style={styles.dragStrip}>
          <View style={styles.grabber} />
        </View>
        <ScrollView contentContainerStyle={{ paddingBottom: 28, gap: 14 }} keyboardShouldPersistTaps="handled"
        >
          <View>
            <Text style={styles.sheetTitle}>Hand back {issue.itemName}</Text>
            <Text style={styles.sheetNote}>{bal} with you · the store has to accept it</Text>
          </View>
          <View style={{ gap: 6 }}>
            <Text style={styles.label}>How many</Text>
            <TextInput value={qty} onChangeText={setQty} keyboardType="numeric"
              placeholder="0" placeholderTextColor={colour.muted} style={styles.input} />
          </View>
          <View style={{ gap: 6 }}>
            <Text style={styles.label}>Note (optional)</Text>
            <TextInput value={note} onChangeText={setNote}
              placeholder="Anything the store should know" placeholderTextColor={colour.muted} style={styles.input} />
          </View>
          {err ? <Banner text={err} tone="danger" /> : null}
          <Button label={busy ? 'Sending…' : 'Ask to return'} onPress={send} disabled={busy} />
          <Button label="Cancel" tone="plain" onPress={onClose} disabled={busy} />
        </ScrollView>
      </Animated.View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  row: { marginHorizontal: 16, marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 12 },
  name: { ...type.body, color: colour.text, fontWeight: '600' },
  note: { ...type.tiny, color: colour.muted },
  pills: { flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginTop: 2, alignItems: 'center' },
  link: { ...type.small, color: colour.brand, fontWeight: '700' },
  qty: { ...type.kpi, color: colour.text },
  unit: { ...type.tiny, color: colour.muted },

  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(16,24,40,0.45)' },
  sheet: {
    position: 'absolute', left: 0, right: 0,
    backgroundColor: colour.bg, borderTopLeftRadius: 20, borderTopRightRadius: 20,
    paddingHorizontal: 16, paddingTop: 10,
  },
  /* Big enough to catch with a thumb; the bar inside it stays small. */
  dragStrip: { paddingTop: 2, paddingBottom: 6 },
  grabber: { alignSelf: 'center', width: 38, height: 4, borderRadius: 2, backgroundColor: colour.line, marginBottom: 12 },
  sheetTitle: { ...type.title, color: colour.text },
  sheetNote: { ...type.small, color: colour.muted, marginTop: 2 },
  label: { ...type.small, color: colour.muted, fontWeight: '600' },
  input: {
    backgroundColor: colour.surface, borderWidth: 1, borderColor: colour.line,
    borderRadius: radius.md, paddingHorizontal: 13, paddingVertical: 12, ...type.body, color: colour.text,
  },
});
