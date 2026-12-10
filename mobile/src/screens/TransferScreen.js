/*
 * Transfer -- move stock from one point to another, and the list of
 * moves already made. Same two-step choice as Issue: pick the item from
 * its drawer, then pick the places.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, FlatList, RefreshControl, Pressable, Modal, ScrollView, TextInput, StyleSheet, Animated } from 'react-native';
import { api } from '../api/client';
import { readCache, writeCache, ago } from '../api/cache';
import { useAuth } from '../auth/AuthContext';
import Loading from '../components/Loading';
import { Card, Banner, Empty, Button, Chips } from '../components/ui';
import { Field, PickerModal } from '../components/Picker';
import { colour, radius, type } from '../theme';
import { ITEM_DIVISIONS, ITEM_GROUPS, PM_DIVISION, inDivision, groupOf, totQty } from '../lib/stock';
import { useSheetLift, useSheetSwipe } from '../components/forms';
import { useSort, modesFor, sortRows } from '../components/sort';
import { SortControl } from '../components/SortControl';

function when(d) {
  if (!d) return '';
  const t = new Date(d);
  if (Number.isNaN(t.getTime())) return '';
  return t.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: '2-digit' });
}

export default function TransferScreen() {
  const { role } = useAuth();
  const [moves, setMoves] = useState([]);
  const [locations, setLocations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [stale, setStale] = useState('');
  const [error, setError] = useState('');
  const [form, setForm] = useState(false);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const [t, l] = await Promise.all([
        api.get('/api/inventory/transactions'),
        api.get('/api/inventory/locations'),
      ]);
      const all = (t && t.transactions) || [];
      const list = all.filter((x) => x.type === 'Transfer');
      setMoves(list);
      setLocations((l && l.locations) || []);
      setStale(''); setError('');
      writeCache('transfers', { list, locations: (l && l.locations) || [] });
    } catch (err) {
      const c = await readCache('transfers');
      if (c) { setMoves(c.data.list || []); setLocations(c.data.locations || []); setStale(`Offline — showing transfers from ${ago(c.at)}`); }
      else setError(err.message || 'Could not load transfers.');
    } finally {
      if (!quiet) setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const locName = useMemo(() => {
    const m = {};
    for (const l of locations) m[l.id] = l.name;
    return m;
  }, [locations]);

  /* Sorting, the same orders as every other list -- see
     components/sort.js. This screen draws its own FlatList, so it
     puts the control on its count line itself. */
  const sortModes = modesFor({});
  const [sort, setSort] = useSort('transfers', sortModes);

  /* The hooks are above this guard on purpose: React counts them
     every render, and the first render of this screen is the
     loading one. */
  if (loading) return <Loading label="Loading transfers" />;


  /* The list draws the sorted copy. */
  const ordered = sortRows(moves, sort, { name: (m) => m.itemName || (m.item && m.item.name), date: (m) => m.date });

  return (
    <View style={styles.screen}>
      <FlatList
        data={ordered}
        keyExtractor={(m) => String(m.id)}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(true); }}
            tintColor={colour.brand} colors={[colour.brand]} />
        }
        ListHeaderComponent={
          <View style={styles.header}>
            {stale ? <Banner text={stale} /> : null}
            {error ? <Banner text={error} tone="danger" /> : null}
            <View style={styles.countLine}>
              <Text style={styles.count}>{moves.length} {moves.length === 1 ? 'transfer' : 'transfers'}</Text>
              <SortControl sort={{ value: sort, onChange: setSort, modes: sortModes }} />
            </View>
          </View>
        }
        renderItem={({ item: m }) => (
          <Card style={styles.row}>
            <View style={{ flex: 1, gap: 3 }}>
              <Text style={styles.rowName} numberOfLines={2}>{m.itemName || m.item?.name || 'Item'}</Text>
              <Text style={styles.rowNote} numberOfLines={1}>
                {locName[m.fromLocationId] || '—'}  →  {locName[m.toLocationId] || '—'}
              </Text>
              <Text style={styles.rowDate}>{when(m.date)}</Text>
            </View>
            <Text style={styles.qty}>{m.quantity}</Text>
          </Card>
        )}
        ListEmptyComponent={<Empty title="No transfers yet" note="Stock moved between two of your own points shows here." />}
        contentContainerStyle={{ paddingBottom: 96 }}
      />

      <Pressable style={styles.fab} onPress={() => setForm(true)}>
        <Text style={styles.fabText}>Transfer stock</Text>
      </Pressable>

      {form ? (
        <TransferForm role={role} onClose={() => setForm(false)} onDone={() => { setForm(false); load(true); }} />
      ) : null}
    </View>
  );
}

function TransferForm({ role, onClose, onDone }) {
  const locked = PM_DIVISION[role] || '';
  const [items, setItems] = useState([]);
  const [locations, setLocations] = useState([]);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState('');

  const [division, setDivision] = useState(locked || 'HVAC');
  const [group, setGroup] = useState('');
  const [itemId, setItemId] = useState('');
  const [fromId, setFromId] = useState('');
  const [toId, setToId] = useState('');
  const [qty, setQty] = useState('');
  const [remark, setRemark] = useState('');
  const [open, setOpen] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    (async () => {
      try {
        const [a, b] = await Promise.all([
          api.get('/api/inventory/items'),
          api.get('/api/inventory/locations'),
        ]);
        setItems((a && a.items) || []);
        setLocations((b && b.locations) || []);
      } catch (e) { setLoadError(e.message || 'Could not load the form.'); }
      finally { setReady(true); }
    })();
  }, []);

  const item = items.find((i) => String(i.id) === String(itemId)) || null;

  const itemOptions = useMemo(() => {
    let list = items.filter((i) => inDivision(i, division));
    if (group) list = list.filter((i) => groupOf(i) === group);
    return list
      .slice()
      .sort((x, y) => String(x.name || '').localeCompare(String(y.name || '')))
      .map((i) => ({
        key: String(i.id),
        label: i.name,
        note: `${i.code ? i.code + ' · ' : ''}${totQty(i)} ${i.unit || ''} in stock`,
      }));
  }, [items, division, group]);

  const fromOptions = useMemo(() => {
    if (!item) return [];
    const stock = item.stockByLocation || {};
    return locations
      .map((l) => ({ l, q: Number(stock[l.id]) || 0 }))
      .filter((x) => x.q > 0)
      .map((x) => ({ key: String(x.l.id), label: x.l.name, note: `${x.q} ${item.unit || ''} here` }));
  }, [item, locations]);

  const toOptions = useMemo(
    () => locations.filter((l) => String(l.id) !== String(fromId)).map((l) => ({ key: String(l.id), label: l.name })),
    [locations, fromId]
  );

  const available = item && fromId ? Number((item.stockByLocation || {})[fromId]) || 0 : null;
  const nameOf = (id) => { const f = locations.find((l) => String(l.id) === String(id)); return f ? f.name : ''; };

  const save = async () => {
    setErr('');
    const q = Number(qty);
    if (!itemId) return setErr('Choose an item.');
    if (!fromId) return setErr('Choose where it is moving from.');
    if (!toId) return setErr('Choose where it is moving to.');
    if (String(fromId) === String(toId)) return setErr('From and To must be different.');
    if (!(q > 0)) return setErr('Enter a quantity greater than zero.');
    if (available !== null && q > available) return setErr(`Only ${available} ${item.unit || ''} available there.`);
    setSaving(true);
    try {
      await api.post('/api/inventory/transfers', {
        itemId, fromLocationId: fromId, toLocationId: toId, quantity: q,
        remark: remark.trim() || undefined,
      });
      onDone();
    } catch (e) { setErr(e.message || 'Could not transfer the stock.'); }
    finally { setSaving(false); }
  };

  /* Lifted clear of the soft keyboard -- see useSheetLift. */
  const lift = useSheetLift('90%', 'fixed');
  /* Swipe it down to close -- see useSheetSwipe. */
  const swipe = useSheetSwipe(onClose);

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} />
      <Animated.View style={[styles.formSheet, lift, swipe.style]}>
        {/* The drag strip: a thumb-tall band across the top of the sheet,
            not just the 4pt bar, or it would be unmissable to look at and
            impossible to catch. */}
        <View {...swipe.handle} style={styles.dragStrip}>
          <View style={styles.grabber} />
        </View>
        {/* The title row drags too, not just the grabber. */}
        <View style={styles.formHead} {...swipe.handle}>
          <Text style={styles.formTitle}>Transfer stock</Text>
          <Pressable onPress={onClose} hitSlop={12}><Text style={styles.close}>Cancel</Text></Pressable>
        </View>

        {!ready ? <Loading label="Loading" /> : (
          <ScrollView contentContainerStyle={styles.formBody} keyboardShouldPersistTaps="handled"
        >
            {loadError ? <Banner text={loadError} tone="danger" /> : null}

            {!locked ? (
              <View style={{ gap: 6 }}>
                <Text style={styles.label}>Division</Text>
                <Chips options={ITEM_DIVISIONS} value={division}
                  onChange={(d) => { setDivision(d); setItemId(''); setFromId(''); }} style={{ paddingHorizontal: 0 }} />
              </View>
            ) : null}

            <View style={{ gap: 6 }}>
              <Text style={styles.label}>Drawer</Text>
              <Chips
                options={[{ key: '', label: 'All' }, ...ITEM_GROUPS.map((g) => ({ key: g, label: g }))]}
                value={group} onChange={(g) => { setGroup(g); setItemId(''); setFromId(''); }}
                style={{ paddingHorizontal: 0 }}
              />
            </View>

            <Field label="Item" value={item ? item.name : ''} onPress={() => setOpen('item')} />
            <Field label="From" value={nameOf(fromId)}
              placeholder={item ? 'Choose a stock point' : 'Choose an item first'}
              onPress={() => item && setOpen('from')} />
            <Field label="To" value={nameOf(toId)} onPress={() => setOpen('to')} />

            <View style={{ gap: 6 }}>
              <Text style={styles.label}>
                Quantity{available !== null ? `  (${available} ${item.unit || ''} available)` : ''}
              </Text>
              <TextInput value={qty} onChangeText={setQty} keyboardType="numeric" placeholder="0"
                placeholderTextColor={colour.muted} style={styles.input} />
            </View>

            {err ? <Banner text={err} tone="danger" /> : null}
            <Button label={saving ? 'Transferring…' : 'Transfer stock'} onPress={save} disabled={saving} />
            <View style={{ height: 20 }} />
          </ScrollView>
        )}

        <PickerModal open={open === 'item'} title="Choose an item" options={itemOptions} value={itemId}
          onPick={(k) => { setItemId(k); setFromId(''); setOpen(''); }} onClose={() => setOpen('')} />
        <PickerModal open={open === 'from'} title="Move from" options={fromOptions} value={fromId}
          onPick={(k) => { setFromId(k); setOpen(''); }} onClose={() => setOpen('')} />
        <PickerModal open={open === 'to'} title="Move to" options={toOptions} value={toId}
          onPick={(k) => { setToId(k); setOpen(''); }} onClose={() => setOpen('')} />
      </Animated.View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colour.bg },
  header: { paddingTop: 12, gap: 10 },
  countLine: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    gap: 10, paddingHorizontal: 16, paddingTop: 2,
  },
  count: { ...type.small, color: colour.muted, flexShrink: 1 },

  row: { marginHorizontal: 16, marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 12 },
  rowName: { ...type.body, color: colour.text, fontWeight: '600' },
  rowNote: { ...type.small, color: colour.muted },
  rowDate: { ...type.tiny, color: colour.muted },
  qty: { ...type.kpi, color: colour.text },

  fab: {
    position: 'absolute', left: 16, right: 16, bottom: 18,
    backgroundColor: colour.brand, borderRadius: radius.pill, paddingVertical: 15, alignItems: 'center',
    shadowColor: '#101828', shadowOpacity: 0.2, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 4,
  },
  fabText: { ...type.body, color: colour.onInk, fontWeight: '700' },

  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(16,24,40,0.45)' },
  formSheet: {
    position: 'absolute', left: 0, right: 0,
    backgroundColor: colour.bg, borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingTop: 10,
  },
  /* Big enough to catch with a thumb; the bar inside it stays small. */
  dragStrip: { paddingTop: 2, paddingBottom: 6 },
  grabber: { alignSelf: 'center', width: 38, height: 4, borderRadius: 2, backgroundColor: colour.line, marginBottom: 10 },
  formHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingBottom: 8 },
  formTitle: { ...type.title, color: colour.text },
  close: { ...type.body, color: colour.brand, fontWeight: '600' },
  formBody: { padding: 16, gap: 16 },
  label: { ...type.small, color: colour.muted, fontWeight: '600' },
  input: {
    backgroundColor: colour.surface, borderWidth: 1, borderColor: colour.line,
    borderRadius: radius.md, paddingHorizontal: 13, paddingVertical: 12, ...type.body, color: colour.text,
  },
});
