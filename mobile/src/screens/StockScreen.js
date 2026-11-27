/*
 * Stock -- the drawers the owner asked for, on a phone.
 *
 *   division (HVAC / Solar / MEP)
 *     -> drawer  (Machines, Piping & Refnuts, PCB, Permanent Stock)
 *        -> shelf (Indoor, Outdoor, ... / Copper Piping, Refnuts, ...)
 *
 * You see one drawer at a time: "if I am on Machines I will only see
 * machines." Counts sit on every chip so an empty shelf is obvious
 * before you open it.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, FlatList, RefreshControl, Pressable, Modal, ScrollView, StyleSheet } from 'react-native';
import { api } from '../api/client';
import { readCache, writeCache, ago } from '../api/cache';
import { useAuth } from '../auth/AuthContext';
import Loading from '../components/Loading';
import { Card, Pill, Chips, Segments, Search, Empty, Banner, Row } from '../components/ui';
import { colour, radius, type } from '../theme';
import {
  ITEM_DIVISIONS, ITEM_GROUPS, UNSORTED, UNSHELVED, SUB_TABS_BY_GROUP, PM_DIVISION,
  inDivision, groupOf, subTabOf, totQty, stockState, sortItems, SORTS, LEVELS, matchesSearch,
} from '../lib/stock';

export default function StockScreen() {
  const { role } = useAuth();
  const locked = PM_DIVISION[role] || '';

  const [items, setItems] = useState([]);
  const [categories, setCategories] = useState([]);
  const [locations, setLocations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [stale, setStale] = useState('');
  const [error, setError] = useState('');

  const [division, setDivision] = useState(locked || 'HVAC');
  const [group, setGroup] = useState('Machines');
  const [shelf, setShelf] = useState('');
  const [q, setQ] = useState('');
  const [level, setLevel] = useState('');
  const [sort, setSort] = useState('name');
  const [sheet, setSheet] = useState(null);     // the item being looked at
  const [picker, setPicker] = useState('');     // 'level' | 'sort' | ''

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const [a, b, c] = await Promise.all([
        api.get('/api/inventory/items'),
        api.get('/api/inventory/categories'),
        api.get('/api/inventory/locations'),
      ]);
      const list = (a && a.items) || [];
      setItems(list);
      setCategories((b && b.categories) || []);
      setLocations((c && c.locations) || []);
      setStale(''); setError('');
      writeCache('stock', { items: list, categories: (b && b.categories) || [], locations: (c && c.locations) || [] });
    } catch (err) {
      const cached = await readCache('stock');
      if (cached) {
        setItems(cached.data.items || []);
        setCategories(cached.data.categories || []);
        setLocations(cached.data.locations || []);
        setStale(`Offline — showing stock from ${ago(cached.at)}`);
      } else {
        setError(err.message || 'Could not load stock.');
      }
    } finally {
      if (!quiet) setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const catName = useMemo(() => {
    const m = {};
    for (const c of categories) m[c.id] = c.name;
    return m;
  }, [categories]);

  const locName = useMemo(() => {
    const m = {};
    for (const l of locations) m[l.id] = l.name;
    return m;
  }, [locations]);

  /* Everything in this division, which is what the drawer counts read. */
  const inDiv = useMemo(() => items.filter((i) => inDivision(i, division)), [items, division]);

  const groupTabs = useMemo(() => {
    const counts = {};
    for (const i of inDiv) {
      const g = groupOf(i);
      counts[g] = (counts[g] || 0) + 1;
    }
    const tabs = ITEM_GROUPS.map((g) => ({ key: g, label: g, count: counts[g] || 0 }));
    /* Only offer the leftovers drawer when something is actually in it. */
    if (counts[UNSORTED]) tabs.push({ key: UNSORTED, label: UNSORTED, count: counts[UNSORTED] });
    return tabs;
  }, [inDiv]);

  const inGroup = useMemo(() => inDiv.filter((i) => groupOf(i) === group), [inDiv, group]);

  const shelfTabs = useMemo(() => {
    const names = SUB_TABS_BY_GROUP[group];
    if (!names) return null;
    const counts = {};
    for (const i of inGroup) {
      const s = subTabOf(i, group);
      counts[s] = (counts[s] || 0) + 1;
    }
    const tabs = [{ key: '', label: 'All', count: inGroup.length }];
    for (const n of names) tabs.push({ key: n, label: n, count: counts[n] || 0 });
    if (counts[UNSHELVED]) tabs.push({ key: UNSHELVED, label: UNSHELVED, count: counts[UNSHELVED] });
    return tabs;
  }, [group, inGroup]);

  const shown = useMemo(() => {
    let list = inGroup;
    if (shelf) list = list.filter((i) => subTabOf(i, group) === shelf);
    if (q) list = list.filter((i) => matchesSearch(i, q));
    if (level) list = list.filter((i) => stockState(i).label === level);
    return sortItems(list, sort);
  }, [inGroup, shelf, q, level, sort, group]);

  /* A drawer the division does not stock should not strand you on an
     empty screen: move to the first drawer that has something. */
  useEffect(() => {
    const here = groupTabs.find((t) => t.key === group);
    if (here && here.count > 0) return;
    const first = groupTabs.find((t) => t.count > 0);
    if (first) { setGroup(first.key); setShelf(''); }
  }, [groupTabs, group]);

  useEffect(() => { setShelf(''); }, [group]);

  if (loading) return <Loading label="Loading stock" />;

  const levelLabel = (LEVELS.find((l) => l.key === level) || LEVELS[0]).label;
  const sortLabel = (SORTS.find((s) => s.key === sort) || SORTS[0]).label;

  return (
    <View style={styles.screen}>
      <FlatList
        data={shown}
        keyExtractor={(i) => String(i.id)}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => { setRefreshing(true); load(true); }}
            tintColor={colour.brand}
            colors={[colour.brand]}
          />
        }
        ListHeaderComponent={
          <View style={styles.header}>
            {stale ? <Banner text={stale} /> : null}
            {error ? <Banner text={error} tone="danger" /> : null}

            {locked ? (
              <View style={styles.lockedWrap}>
                <Text style={styles.lockedText}>{locked} stock</Text>
              </View>
            ) : (
              <Segments options={ITEM_DIVISIONS} value={division} onChange={(d) => { setDivision(d); setShelf(''); }} />
            )}

            <Chips options={groupTabs} value={group} onChange={setGroup} />
            {shelfTabs ? <Chips options={shelfTabs} value={shelf} onChange={setShelf} /> : null}

            <Search value={q} onChange={setQ} placeholder="Search name or code" />

            <View style={styles.filterRow}>
              <Pressable style={styles.filterBtn} onPress={() => setPicker('level')}>
                <Text style={styles.filterText} numberOfLines={1}>{levelLabel}</Text>
                <Text style={styles.caret}>▾</Text>
              </Pressable>
              <Pressable style={styles.filterBtn} onPress={() => setPicker('sort')}>
                <Text style={styles.filterText} numberOfLines={1}>{sortLabel}</Text>
                <Text style={styles.caret}>▾</Text>
              </Pressable>
            </View>

            <Text style={styles.count}>
              {shown.length} {shown.length === 1 ? 'item' : 'items'}
              {shelf ? ` on ${shelf}` : ''}
            </Text>
          </View>
        }
        renderItem={({ item }) => <ItemRow item={item} onPress={() => setSheet(item)} />}
        ListEmptyComponent={
          <Empty
            title="Nothing here"
            note={
              q ? `No item matches “${q}” on this shelf.`
                : level ? `No ${levelLabel.toLowerCase()} item in this drawer.`
                : 'This drawer is empty for the division you are in.'
            }
          />
        }
        contentContainerStyle={{ paddingBottom: 28 }}
      />

      <ItemSheet
        item={sheet}
        onClose={() => setSheet(null)}
        catName={catName}
        locName={locName}
      />

      <PickerSheet
        open={picker === 'level'}
        title="Show"
        options={LEVELS}
        value={level}
        onPick={(v) => { setLevel(v); setPicker(''); }}
        onClose={() => setPicker('')}
      />
      <PickerSheet
        open={picker === 'sort'}
        title="Sort by"
        options={SORTS}
        value={sort}
        onPick={(v) => { setSort(v); setPicker(''); }}
        onClose={() => setPicker('')}
      />
    </View>
  );
}

function ItemRow({ item, onPress }) {
  const state = stockState(item);
  const qty = totQty(item);
  return (
    <Card style={styles.row} onPress={onPress}>
      <View style={styles.rowMain}>
        <Text style={styles.rowName} numberOfLines={2}>{item.name}</Text>
        {item.code ? <Text style={styles.rowCode}>{item.code}</Text> : null}
        <View style={styles.rowPills}>
          <Pill label={state.label} tone={state.tone} />
          {item.subGroup ? <Pill label={item.subGroup} /> : null}
          {item.returnable ? <Pill label="Returnable" tone="brand" /> : null}
        </View>
      </View>
      <View style={styles.rowQty}>
        <Text style={styles.qty}>{qty}</Text>
        <Text style={styles.unit}>{item.unit || ''}</Text>
      </View>
    </Card>
  );
}

function ItemSheet({ item, onClose, catName, locName }) {
  if (!item) return null;
  const state = stockState(item);
  const stock = item.stockByLocation || {};
  const places = Object.entries(stock).filter(([, v]) => Number(v) !== 0);
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} />
      <View style={styles.sheet}>
        <View style={styles.grabber} />
        <ScrollView contentContainerStyle={{ paddingBottom: 28 }}>
          <Text style={styles.sheetTitle}>{item.name}</Text>
          {item.code ? <Text style={styles.sheetCode}>{item.code}</Text> : null}
          <View style={{ marginTop: 10, marginBottom: 6 }}>
            <Pill label={state.label} tone={state.tone} />
          </View>

          <View style={styles.sheetBlock}>
            <Row label="In stock" value={`${totQty(item)} ${item.unit || ''}`.trim()} strong />
            <Row label="Division" value={item.division || 'Not set'} />
            <Row label="Drawer" value={item.group || 'Not sorted yet'} />
            <Row label="Shelf" value={item.subGroup || 'Not shelved yet'} />
            <Row label="Category" value={catName[item.categoryId] || '—'} />
            <Row label="Unit" value={item.unit || '—'} />
            <Row label="Minimum level" value={String(item.minimumStockLevel ?? 0)} />
            <Row label="Rate per unit" value={item.ratePerUnit ? `₹${Number(item.ratePerUnit).toLocaleString('en-IN')}` : '—'} />
            <Row label="Returnable" value={item.returnable ? 'Yes' : 'No'} />
          </View>

          <Text style={styles.sheetHead}>Where it is</Text>
          <View style={styles.sheetBlock}>
            {places.length
              ? places.map(([id, v]) => <Row key={id} label={locName[id] || 'Unknown location'} value={String(v)} />)
              : <Text style={styles.none}>No stock in any location.</Text>}
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}

function PickerSheet({ open, title, options, value, onPick, onClose }) {
  if (!open) return null;
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} />
      <View style={styles.picker}>
        <Text style={styles.pickerTitle}>{title}</Text>
        {options.map((o) => (
          <Pressable key={o.key} style={styles.pickerRow} onPress={() => onPick(o.key)}>
            <Text style={[styles.pickerText, o.key === value && styles.pickerTextOn]}>{o.label}</Text>
            {o.key === value ? <Text style={styles.tick}>✓</Text> : null}
          </Pressable>
        ))}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colour.bg },
  header: { paddingTop: 12, gap: 10, paddingBottom: 6 },

  lockedWrap: { paddingHorizontal: 16 },
  lockedText: { ...type.screen, color: colour.text },

  filterRow: { flexDirection: 'row', gap: 10, paddingHorizontal: 16 },
  filterBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    backgroundColor: colour.surface, borderWidth: 1, borderColor: colour.line,
    borderRadius: radius.md, paddingHorizontal: 12, paddingVertical: 9, gap: 6,
  },
  filterText: { ...type.small, color: colour.text, fontWeight: '600', flexShrink: 1 },
  caret: { color: colour.muted, fontSize: 11 },

  count: { ...type.small, color: colour.muted, paddingHorizontal: 16, paddingTop: 2 },

  row: { marginHorizontal: 16, marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 12 },
  rowMain: { flex: 1, gap: 4 },
  rowName: { ...type.body, color: colour.text, fontWeight: '600' },
  rowCode: { ...type.tiny, color: colour.muted },
  rowPills: { flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginTop: 2 },
  rowQty: { alignItems: 'flex-end', minWidth: 52 },
  qty: { ...type.kpi, color: colour.text },
  unit: { ...type.tiny, color: colour.muted },

  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(16,24,40,0.45)' },
  sheet: {
    position: 'absolute', left: 0, right: 0, bottom: 0, maxHeight: '86%',
    backgroundColor: colour.bg, borderTopLeftRadius: 20, borderTopRightRadius: 20,
    paddingHorizontal: 16, paddingTop: 10,
  },
  grabber: { alignSelf: 'center', width: 38, height: 4, borderRadius: 2, backgroundColor: colour.line, marginBottom: 12 },
  sheetTitle: { ...type.title, color: colour.text },
  sheetCode: { ...type.small, color: colour.muted, marginTop: 2 },
  sheetHead: { ...type.small, color: colour.muted, fontWeight: '700', marginTop: 16, marginBottom: 6, textTransform: 'uppercase', letterSpacing: 0.6 },
  sheetBlock: { backgroundColor: colour.surface, borderRadius: radius.md, paddingHorizontal: 14, paddingVertical: 4, marginTop: 8 },
  none: { ...type.small, color: colour.muted, paddingVertical: 12 },

  picker: {
    position: 'absolute', left: 16, right: 16, bottom: 28,
    backgroundColor: colour.surface, borderRadius: radius.lg, paddingVertical: 8,
  },
  pickerTitle: { ...type.small, color: colour.muted, fontWeight: '700', paddingHorizontal: 16, paddingVertical: 8, textTransform: 'uppercase', letterSpacing: 0.6 },
  pickerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 13 },
  pickerText: { ...type.body, color: colour.text },
  pickerTextOn: { color: colour.brand, fontWeight: '700' },
  tick: { color: colour.brand, fontWeight: '700' },
});
