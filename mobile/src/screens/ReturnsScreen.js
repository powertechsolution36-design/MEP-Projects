/*
 * Material Returns -- what is still out, what somebody has asked to
 * hand back, and accepting or rejecting it.
 *
 * Accepting asks two things the store actually needs to know: how many
 * came back, and whether they came back damaged, because damaged stock
 * must not go back on the shelf as good.
 */
import { useMemo, useState } from 'react';
import { View, Text, Pressable, Modal, ScrollView, TextInput, StyleSheet, Animated } from 'react-native';
import { api } from '../api/client';
import { useRecords, RecordList } from '../components/RecordList';
import { Card, Pill, Chips, Button, Banner } from '../components/ui';
import { Select } from '../components/Picker';
import { colour, radius, type } from '../theme';
import { useSheetLift, useSheetSwipe } from '../components/forms';
import { useSort, modesFor } from '../components/sort';

const TABS = [
  { key: 'requested', label: 'Asked to return' },
  { key: 'out', label: 'Still out' },
  { key: 'done', label: 'Returned' },
];

function balanceOf(i) {
  return Math.max(0, (Number(i.quantityIssued) || 0) - (Number(i.quantityReturned) || 0) - (Number(i.quantityUsed) || 0));
}

export default function ReturnsScreen() {
  const [tab, setTab] = useState('requested');
  const [q, setQ] = useState('');
  const [acting, setActing] = useState(null);

  const state = useRecords('returns', async () => {
    const [i, l] = await Promise.all([
      api.get('/api/inventory/issues'),
      api.get('/api/inventory/locations'),
    ]);
    return { issues: (i && i.issues) || [], locations: (l && l.locations) || [] };
  });

  const issues = (state.data && state.data.issues) || [];
  const locations = (state.data && state.data.locations) || [];

  const counts = useMemo(() => ({
    requested: issues.filter((i) => i.returnRequested).length,
    out: issues.filter((i) => i.returnable && !i.returnRequested && balanceOf(i) > 0).length,
    done: issues.filter((i) => (Number(i.quantityReturned) || 0) > 0).length,
  }), [issues]);

  const rows = useMemo(() => {
    let list = issues;
    if (tab === 'requested') list = list.filter((i) => i.returnRequested);
    else if (tab === 'out') list = list.filter((i) => i.returnable && !i.returnRequested && balanceOf(i) > 0);
    else list = list.filter((i) => (Number(i.quantityReturned) || 0) > 0);
    const s = q.trim().toLowerCase();
    if (s) {
      list = list.filter((i) =>
        String(i.itemName || '').toLowerCase().includes(s) ||
        String(i.staffName || '').toLowerCase().includes(s) ||
        String(i.site || '').toLowerCase().includes(s));
    }
    return list;
  }, [issues, tab, q]);

  /* Sorting, the same four orders as the website plus the ones that
     suit this list -- see components/sort.js. */
  const sortModes = modesFor({});
  const [sort, setSort] = useSort('returns', sortModes);

  return (
    <>
      <RecordList
        sort={{ value: sort, onChange: setSort, modes: sortModes }}
        sortBy={{ name: (i) => i.itemName }}
        state={state}
        rows={rows}
        noun="return"
        keyOf={(i) => String(i.id)}
        search={{ value: q, onChange: setQ, placeholder: 'Search item, person or site' }}
        filters={
          <Chips
            options={TABS.map((t) => ({ ...t, count: counts[t.key] }))}
            value={tab}
            onChange={setTab}
          />
        }
        emptyTitle={
          tab === 'requested' ? 'No return requests' :
          tab === 'out' ? 'Nothing out on loan' : 'Nothing returned yet'
        }
        emptyNote={
          tab === 'requested' ? 'When someone asks to hand material back, it waits here for you.' :
          tab === 'out' ? 'Returnable material that is still with somebody shows here.' : undefined
        }
        renderItem={({ item }) => {
          const bal = balanceOf(item);
          return (
            <Card style={styles.row} onPress={() => setActing(item)}>
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={styles.name} numberOfLines={2}>{item.itemName || 'Item'}</Text>
                <Text style={styles.note} numberOfLines={1}>
                  {item.staffName || 'Staff'} · {item.site || 'Site'}
                </Text>
                <View style={styles.pills}>
                  {item.returnRequested
                    ? <Pill label={`Asked to return ${item.requestedQuantity || bal}`} tone="warn" />
                    : <Pill label={item.status || 'Issued'} tone={bal > 0 ? 'brand' : 'ok'} />}
                  {item.requestNote ? <Pill label={item.requestNote} /> : null}
                </View>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={styles.qty}>{bal}</Text>
                <Text style={styles.unit}>out</Text>
              </View>
            </Card>
          );
        }}
      />

      {acting ? (
        <ReturnSheet
          issue={acting}
          locations={locations}
          onClose={() => setActing(null)}
          onDone={() => { setActing(null); state.reload(true); }}
        />
      ) : null}
    </>
  );
}

function ReturnSheet({ issue, locations, onClose, onDone }) {
  const bal = balanceOf(issue);
  const [qty, setQty] = useState(String(issue.requestedQuantity || bal || ''));
  const [damaged, setDamaged] = useState('no');
  const [toId, setToId] = useState(String(issue.fromLocationId || (locations[0] && locations[0].id) || ''));
  const [remark, setRemark] = useState('');
  /* If only part comes back, the rest was either used on site or is
     still out. The server needs telling which. */
  const [rest, setRest] = useState('out');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');

  const act = async (what) => {
    setErr(''); setBusy(what);
    try {
      if (what === 'reject') {
        await api.post(`/api/inventory/issues/${issue.id}/reject-return`, {});
      } else if (what === 'used') {
        /* Nothing is coming back: it was consumed. The balance closes
           without anything going on a shelf. */
        const q = Number(qty);
        if (!(q > 0 && q <= bal)) { setErr(`Enter between 1 and ${bal}.`); setBusy(''); return; }
        await api.post(`/api/inventory/issues/${issue.id}/mark-used`, { quantity: q, remark: remark.trim() || undefined });
      } else {
        const q = Number(qty);
        if (!(q > 0 && q <= bal)) { setErr(`Enter between 1 and ${bal}.`); setBusy(''); return; }
        await api.post(`/api/inventory/issues/${issue.id}/accept-return`, {
          quantity: q,
          damaged: damaged === 'yes',
          toLocationId: toId,
          markRemainingUsed: rest === 'used',
          remark: remark.trim() || undefined,
        });
      }
      onDone();
    } catch (e) {
      setErr((e && e.message) || 'That did not go through.');
    } finally { setBusy(''); }
  };

  /* Lifted clear of the soft keyboard -- see useSheetLift. */
  const lift = useSheetLift('88%');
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
            <Text style={styles.sheetTitle}>{issue.itemName}</Text>
            <Text style={styles.sheetNote}>
              {issue.staffName} · {issue.site} · {bal} still out
            </Text>
          </View>

          {issue.requestNote ? <Banner text={`Their note: ${issue.requestNote}`} /> : null}

          <View style={{ gap: 6 }}>
            <Text style={styles.label}>How many came back</Text>
            <TextInput
              value={qty} onChangeText={setQty} keyboardType="numeric"
              placeholder="0" placeholderTextColor={colour.muted} style={styles.input}
            />
          </View>

          <Select
            label="Condition"
            value={damaged}
            onChange={setDamaged}
            options={[
              { key: 'no', label: 'Good — back on the shelf' },
              { key: 'yes', label: 'Damaged — written off' },
            ]}
          />

          {damaged === 'no' ? (
            <Select
              label="Back into"
              value={toId}
              onChange={setToId}
              options={locations.map((l) => ({ key: String(l.id), label: l.name }))}
            />
          ) : null}

          {Number(qty) > 0 && Number(qty) < bal ? (
            <Select
              label={`What about the other ${bal - Number(qty)}`}
              value={rest}
              onChange={setRest}
              options={[
                { key: 'out', label: 'Still out with them' },
                { key: 'used', label: 'Used up on site — close the line' },
              ]}
            />
          ) : null}

          <View style={{ gap: 6 }}>
            <Text style={styles.label}>Remark</Text>
            <TextInput value={remark} onChangeText={setRemark} placeholder="Optional"
              placeholderTextColor={colour.muted} style={styles.input} />
          </View>

          {err ? <Banner text={err} tone="danger" /> : null}

          <Button
            label={busy === 'accept' ? 'Accepting…' : 'Accept the return'}
            onPress={() => act('accept')}
            disabled={!!busy}
          />
          <Button
            label={busy === 'used' ? 'Saving…' : 'It was used up on site'}
            tone="plain"
            disabled={!!busy}
            onPress={() => act('used')}
          />
          {issue.returnRequested ? (
            <Button
              label={busy === 'reject' ? 'Rejecting…' : 'Reject the request'}
              tone="plain"
              onPress={() => act('reject')}
              disabled={!!busy}
            />
          ) : null}
          <Button label="Cancel" tone="plain" onPress={onClose} disabled={!!busy} />
        </ScrollView>
      </Animated.View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  row: { marginHorizontal: 16, marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 12 },
  name: { ...type.body, color: colour.text, fontWeight: '600' },
  note: { ...type.tiny, color: colour.muted },
  pills: { flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginTop: 2 },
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
