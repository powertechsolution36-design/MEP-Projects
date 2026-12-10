/*
 * Issue material -- the register of what has gone out, and the form to
 * send more out.
 *
 * The item chooser carries the same division / drawer / shelf filters as
 * the Stock screen, because that is how the store is actually arranged:
 * you do not search nine hundred items, you open the drawer.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, FlatList, RefreshControl, Pressable, Modal, ScrollView, TextInput, StyleSheet, Alert, Animated } from 'react-native';
import { api } from '../api/client';
import { readCache, writeCache, ago } from '../api/cache';
import { useAuth } from '../auth/AuthContext';
import Loading from '../components/Loading';
import { Card, Pill, Banner, Empty, Button, Row, Chips } from '../components/ui';
import { Field, PickerModal } from '../components/Picker';
import { colour, radius, type } from '../theme';
import { DateField, useSheetLift, useSheetSwipe } from '../components/forms';
import { ITEM_DIVISIONS, ITEM_GROUPS, PM_DIVISION, inDivision, groupOf, totQty } from '../lib/stock';
import { useSort, modesFor, sortRows } from '../components/sort';
import { SortControl } from '../components/SortControl';

export default function IssueScreen() {
  const { role } = useAuth();
  const [issues, setIssues] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [stale, setStale] = useState('');
  const [error, setError] = useState('');
  const [form, setForm] = useState(false);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const r = await api.get('/api/inventory/issues');
      const list = (r && r.issues) || [];
      setIssues(list); setStale(''); setError('');
      writeCache('issues', list);
    } catch (err) {
      const c = await readCache('issues');
      if (c) { setIssues(c.data || []); setStale(`Offline — showing issues from ${ago(c.at)}`); }
      else setError(err.message || 'Could not load issued material.');
    } finally {
      if (!quiet) setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  /* Sorting, the same orders as every other list -- see
     components/sort.js. This screen draws its own FlatList, so it
     puts the control on its count line itself. */
  const sortModes = modesFor({});
  const [sort, setSort] = useSort('issues', sortModes);

  /* The hooks are above this guard on purpose: React counts them
     every render, and the first render of this screen is the
     loading one. */
  if (loading) return <Loading label="Loading issued material" />;


  /* The list draws the sorted copy. */
  const ordered = sortRows(issues, sort, { name: (i) => i.itemName, date: (i) => i.date });

  return (
    <View style={styles.screen}>
      <FlatList
        data={ordered}
        keyExtractor={(i) => String(i.id)}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(true); }}
            tintColor={colour.brand} colors={[colour.brand]} />
        }
        ListHeaderComponent={
          <View style={styles.header}>
            {stale ? <Banner text={stale} /> : null}
            {error ? <Banner text={error} tone="danger" /> : null}
            <View style={styles.countLine}>
              <Text style={styles.count}>{issues.length} {issues.length === 1 ? 'issue' : 'issues'}</Text>
              <SortControl sort={{ value: sort, onChange: setSort, modes: sortModes }} />
            </View>
          </View>
        }
        renderItem={({ item }) => <IssueRow issue={item} />}
        ListEmptyComponent={<Empty title="Nothing issued yet" note="Material you send out to a site or a person appears here." />}
        contentContainerStyle={{ paddingBottom: 96 }}
      />

      <Pressable style={styles.fab} onPress={() => setForm(true)}>
        <Text style={styles.fabText}>Issue material</Text>
      </Pressable>

      {form ? (
        <IssueForm
          role={role}
          onClose={() => setForm(false)}
          onDone={() => { setForm(false); load(true); }}
        />
      ) : null}
    </View>
  );
}

function IssueRow({ issue }) {
  const out = Number(issue.quantityIssued) || 0;
  const back = Number(issue.quantityReturned) || 0;
  const used = Number(issue.quantityUsed) || 0;
  const open = Math.max(0, out - back - used);
  const tone = issue.status === 'Returned' ? 'ok' : issue.returnRequested ? 'warn' : 'brand';
  return (
    <Card style={styles.row}>
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={styles.rowName} numberOfLines={2}>{issue.itemName || issue.item?.name || 'Item'}</Text>
        <Text style={styles.rowNote} numberOfLines={1}>
          {issue.staffName || issue.staff?.name || 'Staff'} · {issue.site || 'Site'}
        </Text>
        <View style={styles.pills}>
          <Pill label={issue.status || 'Issued'} tone={tone} />
          {issue.returnRequested ? <Pill label="Return requested" tone="warn" /> : null}
          {issue.returnable && open > 0 ? <Pill label={`${open} to come back`} /> : null}
        </View>
      </View>
      <View style={styles.qtyBox}>
        <Text style={styles.qty}>{out}</Text>
        <Text style={styles.unit}>out</Text>
      </View>
    </Card>
  );
}

function IssueForm({ role, onClose, onDone }) {
  const locked = PM_DIVISION[role] || '';
  const [items, setItems] = useState([]);
  const [locations, setLocations] = useState([]);
  const [people, setPeople] = useState([]);
  const [sites, setSites] = useState([]);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState('');

  const [division, setDivision] = useState(locked || 'HVAC');
  const [group, setGroup] = useState('');
  const [itemId, setItemId] = useState('');
  const [fromId, setFromId] = useState('');
  const [staffId, setStaffId] = useState('');
  const [site, setSite] = useState('');
  const [qty, setQty] = useState('');
  const [remark, setRemark] = useState('');
  const [date, setDate] = useState('');
  const [open, setOpen] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    (async () => {
      try {
        const [a, b, c, d] = await Promise.all([
          api.get('/api/inventory/items'),
          api.get('/api/inventory/locations'),
          api.get('/api/inventory/recipient-candidates'),
          api.get('/api/inventory/site-options'),
        ]);
        setItems((a && a.items) || []);
        setLocations((b && b.locations) || []);
        setPeople((c && c.candidates) || []);
        setSites((d && d.sites) || []);
      } catch (e) {
        setLoadError(e.message || 'Could not load the form.');
      } finally { setReady(true); }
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
        note: `${i.code ? i.code + ' · ' : ''}${totQty(i)} ${i.unit || ''} in stock${i.subGroup ? ' · ' + i.subGroup : ''}`,
      }));
  }, [items, division, group]);

  /* Only the locations that actually hold this item, with how many. */
  const fromOptions = useMemo(() => {
    if (!item) return locations.map((l) => ({ key: String(l.id), label: l.name }));
    const stock = item.stockByLocation || {};
    return locations
      .map((l) => ({ l, q: Number(stock[l.id]) || 0 }))
      .filter((x) => x.q > 0)
      .map((x) => ({ key: String(x.l.id), label: x.l.name, note: `${x.q} ${item.unit || ''} here` }));
  }, [item, locations]);

  const available = item && fromId ? Number((item.stockByLocation || {})[fromId]) || 0 : null;

  const save = async () => {
    setErr('');
    const q = Number(qty);
    if (!itemId) return setErr('Choose an item.');
    if (!fromId) return setErr('Choose where it is going out from.');
    if (!staffId) return setErr('Choose who is taking it.');
    if (!site) return setErr('Choose the site it is for.');
    if (!(q > 0)) return setErr('Enter a quantity greater than zero.');
    if (available !== null && q > available) return setErr(`Only ${available} ${item.unit || ''} available there.`);

    setSaving(true);
    try {
      const chosen = sites.find((s) => (s.label || s.name) === site || String(s.id) === String(site));
      await api.post('/api/inventory/issues', {
        itemId,
        quantity: q,
        fromLocationId: fromId,
        staffId,
        site,
        projectId: chosen && chosen.kind === 'project' ? chosen.id : undefined,
        date: date.trim() || undefined,
        remark: remark || undefined,
      });
      onDone();
    } catch (e) {
      setErr(e.message || 'Could not issue the material.');
    } finally { setSaving(false); }
  };

  const nameOf = (list, id, key = 'name') => {
    const f = list.find((x) => String(x.id) === String(id));
    return f ? f[key] || f.label : '';
  };

  /* Lifted clear of the soft keyboard -- see useSheetLift. */
  const lift = useSheetLift('92%', 'fixed');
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
          <Text style={styles.formTitle}>Issue material</Text>
          <Pressable onPress={onClose} hitSlop={12}><Text style={styles.close}>Cancel</Text></Pressable>
        </View>

        {!ready ? (
          <Loading label="Loading" />
        ) : (
          <ScrollView contentContainerStyle={styles.formBody} keyboardShouldPersistTaps="handled"
        >
            {loadError ? <Banner text={loadError} tone="danger" /> : null}

            {!locked ? (
              <View style={{ gap: 6 }}>
                <Text style={styles.label}>Division</Text>
                <Chips
                  options={ITEM_DIVISIONS}
                  value={division}
                  onChange={(d) => { setDivision(d); setItemId(''); setFromId(''); }}
                  style={{ paddingHorizontal: 0 }}
                />
              </View>
            ) : null}

            <View style={{ gap: 6 }}>
              <Text style={styles.label}>Drawer</Text>
              <Chips
                options={[{ key: '', label: 'All' }, ...ITEM_GROUPS.map((g) => ({ key: g, label: g }))]}
                value={group}
                onChange={(g) => { setGroup(g); setItemId(''); setFromId(''); }}
                style={{ paddingHorizontal: 0 }}
              />
            </View>

            <Field label="Item" value={item ? item.name : ''} onPress={() => setOpen('item')} />
            <Field
              label="Going out from"
              value={nameOf(locations, fromId)}
              placeholder={item ? 'Choose a stock point' : 'Choose an item first'}
              onPress={() => item && setOpen('from')}
            />
            <Field label="Taken by" value={nameOf(people, staffId)} onPress={() => setOpen('staff')} />
            <Field label="Used for" value={site} onPress={() => setOpen('site')} />

            <View style={{ gap: 6 }}>
              <Text style={styles.label}>
                Quantity{available !== null ? `  (${available} ${item.unit || ''} available)` : ''}
              </Text>
              <TextInput
                value={qty}
                onChangeText={setQty}
                keyboardType="numeric"
                placeholder="0"
                placeholderTextColor={colour.muted}
                style={styles.input}
              />
            </View>

            <DateField label="Date" value={date} onChange={setDate} placeholder="Today" />

            <View style={{ gap: 6 }}>
              <Text style={styles.label}>Remark (optional)</Text>
              <TextInput
                value={remark}
                onChangeText={setRemark}
                placeholder="Anything worth recording"
                placeholderTextColor={colour.muted}
                style={styles.input}
              />
            </View>

            {err ? <Banner text={err} tone="danger" /> : null}

            <Button label={saving ? 'Issuing…' : 'Issue material'} onPress={save} disabled={saving} />
            <View style={{ height: 20 }} />
          </ScrollView>
        )}

        <PickerModal
          open={open === 'item'} title="Choose an item" options={itemOptions} value={itemId}
          onPick={(k) => { setItemId(k); setFromId(''); setOpen(''); }} onClose={() => setOpen('')}
        />
        <PickerModal
          open={open === 'from'} title="Going out from" options={fromOptions} value={fromId}
          onPick={(k) => { setFromId(k); setOpen(''); }} onClose={() => setOpen('')}
        />
        <PickerModal
          open={open === 'staff'} title="Taken by"
          options={people.map((p) => ({ key: String(p.id), label: p.name, note: p.role }))}
          value={staffId} onPick={(k) => { setStaffId(k); setOpen(''); }} onClose={() => setOpen('')}
        />
        <PickerModal
          open={open === 'site'} title="Used for"
          options={sites.map((s) => ({ key: s.label || s.name, label: s.label || s.name, note: s.kind || '' }))}
          value={site} onPick={(k) => { setSite(k); setOpen(''); }} onClose={() => setOpen('')}
        />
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
  rowNote: { ...type.tiny, color: colour.muted },
  pills: { flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginTop: 2 },
  qtyBox: { alignItems: 'flex-end', minWidth: 46 },
  qty: { ...type.kpi, color: colour.text },
  unit: { ...type.tiny, color: colour.muted },

  fab: {
    position: 'absolute', left: 16, right: 16, bottom: 18,
    backgroundColor: colour.brand, borderRadius: radius.pill,
    paddingVertical: 15, alignItems: 'center',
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
