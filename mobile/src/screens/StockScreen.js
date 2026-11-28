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
import { can } from '../lib/can';
import Loading from '../components/Loading';
import { Card, Pill, Chips, Segments, Search, Empty, Banner, Row, Button } from '../components/ui';
import { Select } from '../components/Picker';
import { FormSheet, Field, confirmDelete } from '../components/forms';
import { colour, radius, type } from '../theme';
import {
  ITEM_DIVISIONS, ITEM_GROUPS, UNSORTED, UNSHELVED, SUB_TABS_BY_GROUP, PM_DIVISION,
  inDivision, groupOf, subTabOf, totQty, stockState, sortItems, SORTS, LEVELS, matchesSearch,
} from '../lib/stock';

export default function StockScreen() {
  const { role } = useAuth();
  const mayManage = can(role, 'inventory.manage');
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
  const [form, setForm] = useState(null);       // { mode, item }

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
        contentContainerStyle={{ paddingBottom: 96 }}
      />

      <ItemSheet
        item={sheet}
        onClose={() => setSheet(null)}
        catName={catName}
        locName={locName}
        mayManage={mayManage}
        onEdit={(i) => { setSheet(null); setForm({ mode: 'edit', item: i }); }}
        onAdjust={(i) => { setSheet(null); setForm({ mode: 'adjust', item: i }); }}
        onChanged={() => { setSheet(null); load(true); }}
      />

      {form ? (
        <ItemForm
          mode={form.mode}
          item={form.item}
          categories={categories}
          locations={locations}
          allItems={items}
          division={division}
          group={group}
          onClose={() => setForm(null)}
          onDone={() => { setForm(null); load(true); }}
        />
      ) : null}

      {mayManage ? (
        <Pressable style={styles.fab} onPress={() => setForm({ mode: 'new', item: null })}>
          <Text style={styles.fabText}>Add a stock item</Text>
        </Pressable>
      ) : null}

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

function ItemSheet({ item, onClose, catName, locName, mayManage, onEdit, onAdjust, onChanged }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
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

          {err ? <View style={{ marginTop: 14 }}><Banner text={err} tone="danger" /></View> : null}
          {!mayManage ? null : (
          <View style={{ marginTop: 20, gap: 10 }}>
            <Button label="Adjust the quantity" onPress={() => onAdjust(item)} disabled={busy} />
            <Button label="Edit this item" tone="plain" onPress={() => onEdit(item)} disabled={busy} />
            <Button
              label={busy ? 'Deleting…' : 'Delete this item'}
              tone="plain" disabled={busy}
              onPress={() => confirmDelete({
                what: 'this stock item',
                detail: `${item.name} will be removed from the stock list.`,
                onYes: async () => {
                  setErr(''); setBusy(true);
                  try { await api.del(`/api/inventory/items/${item.id}`); onChanged(); }
                  catch (e) { setErr((e && e.message) || 'Could not delete the item.'); }
                  finally { setBusy(false); }
                },
              })}
            />
          </View>
          )}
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

/*
 * Which machines a PCB fits. The owner asked for it in these words:
 * "a dropdown option in PCB that this PCB belongs to this Indoor from
 * stock", so the list is the machines, not every item in the store.
 */
function FitsPicker({ items, value, onChange }) {
  const machines = (items || [])
    .filter((x) => x.group === 'Machines')
    .slice()
    .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
  const toggle = (id) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);

  return (
    <View style={{ gap: 8 }}>
      <Text style={styles.hint}>Which machines this PCB belongs to</Text>
      {machines.length ? machines.map((m) => {
        const on = value.includes(String(m.id));
        return (
          <Pressable key={m.id} style={styles.fitRow} onPress={() => toggle(String(m.id))}>
            <View style={[styles.fitBox, on && styles.fitBoxOn]}>
              {on ? <Text style={styles.fitTick}>✓</Text> : null}
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.fitText} numberOfLines={2}>{m.name}</Text>
              <Text style={styles.hint}>{[m.code, m.subGroup].filter(Boolean).join(' · ')}</Text>
            </View>
          </Pressable>
        );
      }) : <Text style={styles.hint}>No machines in stock to point at yet.</Text>}
    </View>
  );
}

const ADJUSTMENTS = ['Purchase In', 'Opening Stock', 'Damage / Write-off', 'Adjustment'];
/* Exactly the server's list -- anything else is refused on save. */
const UNITS = ['Nos', 'Mtr', 'Kg', 'Set', 'Box', 'Roll', 'Ltr'];

function ItemForm({ mode, item, categories, locations, allItems, division, group, onClose, onDone }) {
  const i = item || {};
  const isAdjust = mode === 'adjust';

  const [code, setCode] = useState(i.code || '');
  const [name, setName] = useState(i.name || '');
  const [categoryId, setCategoryId] = useState(i.categoryId ? String(i.categoryId) : '');
  const [unit, setUnit] = useState(i.unit || 'Nos');
  const [itemDivision, setDivision] = useState(i.division || division || 'HVAC');
  const [itemGroup, setGroup] = useState(i.group || (group === UNSORTED ? '' : group) || '');
  const [subGroup, setSubGroup] = useState(i.subGroup || '');
  const [minimumStockLevel, setMin] = useState(i.minimumStockLevel !== undefined ? String(i.minimumStockLevel) : '0');
  const [ratePerUnit, setRate] = useState(i.ratePerUnit !== undefined ? String(i.ratePerUnit) : '');
  const [returnable, setReturnable] = useState(i.returnable ? 'yes' : 'no');
  /* A new item usually arrives with stock; the server takes the opening
     balance on the create and writes the Opening Stock movement. */
  const [openingStock, setOpening] = useState('');
  const [openingLocationId, setOpeningLoc] = useState(String((locations[0] && locations[0].id) || ''));
  /* "This PCB belongs to this indoor unit" -- the owner's own words. */
  const [fits, setFits] = useState((i.fitsItemIds || []).map(String));

  /* adjustment */
  const [type, setType] = useState(ADJUSTMENTS[0]);
  const [quantity, setQuantity] = useState('');
  const [locationId, setLocationId] = useState(String((locations[0] && locations[0].id) || ''));
  const [remark, setRemark] = useState('');

  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const shelves = SUB_TABS_BY_GROUP[itemGroup] || [];
  /* Split is two shelves on the server even though the tabs show one. */
  const shelfOptions = itemGroup === 'Machines'
    ? ['Indoor', 'Outdoor', 'Panels', 'Remote', 'Split Indoor', 'Split Outdoor']
    : shelves;

  const save = async () => {
    setErr(''); setBusy(true);
    try {
      if (isAdjust) {
        const q = Number(quantity);
        if (!q) { setErr('Enter a quantity.'); setBusy(false); return; }
        if (!locationId) { setErr('Choose the location.'); setBusy(false); return; }
        await api.post(`/api/inventory/items/${i.id}/adjust`, {
          type, quantity: q, locationId, remark: remark.trim() || undefined,
        });
      } else {
        if (!name.trim()) { setErr('Give the item a name.'); setBusy(false); return; }
        const body = {
          code: code.trim(),
          name: name.trim(),
          categoryId: categoryId || null,
          unit,
          division: itemDivision,
          group: itemGroup,
          subGroup,
          minimumStockLevel: Number(minimumStockLevel) || 0,
          ratePerUnit: Number(ratePerUnit) || 0,
          returnable: returnable === 'yes',
          fitsItemIds: fits,
        };
        if (mode === 'new') {
          await api.post('/api/inventory/items', {
            ...body,
            openingStock: Number(openingStock) || 0,
            openingLocationId: Number(openingStock) > 0 ? openingLocationId : undefined,
          });
        }
        else await api.put(`/api/inventory/items/${i.id}`, body);
      }
      onDone();
    } catch (e) { setErr((e && e.message) || 'Could not save that.'); }
    finally { setBusy(false); }
  };

  if (isAdjust) {
    const at = Number((i.stockByLocation || {})[locationId]) || 0;
    return (
      <FormSheet title={`Adjust ${i.name}`} onClose={onClose} height="82%">
        <Select label="Why" value={type} onChange={setType} options={ADJUSTMENTS.map((a) => ({ key: a, label: a }))} />
        <Select label="Where" value={locationId} onChange={setLocationId}
          options={locations.map((l) => ({ key: String(l.id), label: l.name }))} />
        <Text style={styles.hint}>{at} {i.unit || ''} there now.</Text>
        <Field label="Quantity" value={quantity} onChange={setQuantity} keyboard="numeric"
          hint="Damage and write-off take stock away; the rest add it." />
        <Field label="Remark" value={remark} onChange={setRemark} multiline />
        {err ? <Banner text={err} tone="danger" /> : null}
        <Button label={busy ? 'Saving…' : 'Record the adjustment'} onPress={save} disabled={busy} />
      </FormSheet>
    );
  }

  return (
    <FormSheet title={mode === 'new' ? 'Add a stock item' : `Edit ${i.name}`} onClose={onClose}>
      <Field label="Name" value={name} onChange={setName} placeholder="Samsung Hi-Wall Indoor Unit 2.0 TR" />
      <Field label="Code" value={code} onChange={setCode} placeholder="AM056TNQDKH/TL" hint="No spaces in a code." />
      <Select label="Division" value={itemDivision} onChange={setDivision}
        options={[...ITEM_DIVISIONS, 'Common'].map((d) => ({ key: d, label: d === 'Common' ? 'Common — all divisions' : d }))} />
      <Select label="Drawer" value={itemGroup} onChange={(g) => { setGroup(g); setSubGroup(''); }}
        options={[{ key: '', label: 'Not sorted yet' }, ...ITEM_GROUPS.map((g) => ({ key: g, label: g }))]} />
      {shelfOptions.length ? (
        <Select label="Shelf" value={subGroup} onChange={setSubGroup}
          options={[{ key: '', label: 'Not shelved yet' }, ...shelfOptions.map((x) => ({ key: x, label: x }))]} />
      ) : null}
      <Select label="Category" value={categoryId} onChange={setCategoryId}
        options={[{ key: '', label: 'None' }, ...categories.map((c) => ({ key: String(c.id), label: c.name }))]} />
      <Select label="Unit" value={unit} onChange={setUnit} options={UNITS.map((u) => ({ key: u, label: u }))} />
      <Field label="Minimum level" value={minimumStockLevel} onChange={setMin} keyboard="numeric"
        hint="Anything at or below five already reads as low stock." />
      <Field label="Rate per unit" value={ratePerUnit} onChange={setRate} keyboard="numeric" />
      <Select label="Comes back after a job" value={returnable} onChange={setReturnable}
        options={[{ key: 'no', label: 'No — consumed' }, { key: 'yes', label: 'Yes — returnable' }]} />
      {mode === 'new' ? (
        <>
          <Field label="Opening stock" value={openingStock} onChange={setOpening} keyboard="numeric"
            hint="What is on the shelf today. Leave blank for none." />
          {Number(openingStock) > 0 ? (
            <Select label="Where it is" value={openingLocationId} onChange={setOpeningLoc}
              options={locations.map((l) => ({ key: String(l.id), label: l.name }))} />
          ) : null}
        </>
      ) : null}
      {itemGroup === 'PCB' ? (
        <FitsPicker items={allItems} value={fits} onChange={setFits} />
      ) : null}
      {itemGroup === 'Permanent Stock' ? <Banner text="Permanent Stock is always returnable." /> : null}
      {err ? <Banner text={err} tone="danger" /> : null}
      <Button label={busy ? 'Saving…' : mode === 'new' ? 'Add the item' : 'Save the item'} onPress={save} disabled={busy} />
    </FormSheet>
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
  hint: { ...type.tiny, color: colour.muted },
  fitRow: {
    flexDirection: 'row', gap: 12, alignItems: 'flex-start',
    backgroundColor: colour.surface, borderRadius: radius.md, padding: 12,
  },
  fitBox: {
    width: 22, height: 22, borderRadius: 6, borderWidth: 1.5, borderColor: colour.line,
    alignItems: 'center', justifyContent: 'center', marginTop: 1,
  },
  fitBoxOn: { backgroundColor: colour.ok, borderColor: colour.ok },
  fitTick: { color: '#fff', fontSize: 13, fontWeight: '800' },
  fitText: { ...type.body, color: colour.text },
  fab: {
    position: 'absolute', left: 16, right: 16, bottom: 18,
    backgroundColor: colour.brand, borderRadius: radius.pill, paddingVertical: 15, alignItems: 'center',
    shadowColor: '#101828', shadowOpacity: 0.2, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 4,
  },
  fabText: { ...type.body, color: colour.onInk, fontWeight: '700' },
});
