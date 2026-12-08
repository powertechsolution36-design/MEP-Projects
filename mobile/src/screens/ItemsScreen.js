/*
 * Items -- the item library, with every amount each item has been quoted
 * at, copied from the website's own Items page (pages/items/ItemRegister).
 *
 * Owner request (3 Dec 2026): "when we add item and their amount it should
 * be used again both the item name and amount for new quotation and also
 * next to all quotation create item section where we can see the item and
 * their amount used in each quotation"; then "arrange them equipment(high
 * side) and accesories"; then "also give edit and delete to each item".
 *
 * Nothing is typed in here. An item appears because a quotation was saved
 * with it, and an amount appears because that quotation used it. The same
 * name twice is one item, whatever the case or spacing; the same amount
 * twice is one amount, with the quotations it was used on listed on it.
 */
import { useEffect, useMemo, useState } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { api } from '../api/client';
import { useRecords, RecordList, DetailSheet } from '../components/RecordList';
import { useAuth } from '../auth/AuthContext';
import { Card, Pill, Chips, Button, Banner } from '../components/ui';
import { Select } from '../components/Picker';
import { FormSheet, Field, confirmDelete } from '../components/forms';
import { colour, radius, type } from '../theme';
import { rupees, money, when, textOf, DIVISIONS } from '../lib/format';
import { useSort, modesFor, sortRows } from '../components/sort';

/* The sheets this came from call these the high side and the low side, so
   both names are given -- the documents themselves still say Equipment and
   Accessories. The order is the order the website shows them in. */
const GROUPS = [
  { key: 'Equipment', title: 'Equipment (High Side)' },
  { key: 'Accessories', title: 'Accessories (Low Side)' },
  { key: '', title: 'Not yet placed' },
];

const amountOf = (r) => (Number(r.supplyRate) || 0) + (Number(r.installationRate) || 0);

export default function ItemsScreen() {
  const { user, role } = useAuth();
  /* The library is shared by everybody who writes a quotation, so renaming
     or removing a row is admin's -- the same gate the server keeps. */
  const canManage = role === 'admin' || role === 'super';

  const [division, setDivision] = useState('HVAC');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(null);
  const [editing, setEditing] = useState(null);

  const state = useRecords(`items-${division}`, async () => {
    const r = await api.get(`/api/item-names/register?division=${encodeURIComponent(division)}`);
    return (r && r.items) || [];
  }, [division]);

  const all = state.data || [];

  /* One flat list with a heading before each group -- a heading is a row
     like any other, so the list stays a list and still scrolls as one. */
  /*
   * Sorting, the same orders as the rest of the app -- see
   * components/sort.js. This list is the one that cannot be sorted by
   * RecordList, because its rows are not all records: a heading row
   * stands before each section. So the sort is applied to the items
   * INSIDE each section and the headings stay where they belong.
   */
  const sortModes = modesFor({ money: true });
  const [sort, setSort] = useSort('items', sortModes);

  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    const matching = s
      ? all.filter((i) => String(i.name || '').toLowerCase().includes(s))
      : all;
    const out = [];
    for (const g of GROUPS) {
      let mine = matching.filter((i) => (i.defaultSection || '') === g.key);
      if (!mine.length) continue;
      mine = sortRows(mine, sort, {
        name: (i) => i.name,
        date: (i) => i.lastUsedAt,
        money: (i) => i.highestAmount,
      });
      out.push({ heading: true, id: `h-${g.key || 'none'}`, title: g.title, count: mine.length, key: g.key });
      for (const i of mine) out.push(i);
    }
    return out;
  }, [all, q, sort]);

  const priced = all.filter((i) => (i.rates || []).length > 0).length;

  return (
    <>
      <RecordList
        sort={{ value: sort, onChange: setSort, modes: sortModes }}
        state={state}
        rows={rows}
        noun="item"
        countSuffix={all.length ? ` · ${priced} with an amount on file` : ''}
        keyOf={(x) => String(x.id)}
        search={{ value: q, onChange: setQ, placeholder: 'Search items' }}
        filters={(
          <Chips
            options={DIVISIONS.map((d) => ({ key: d, label: d }))}
            value={division}
            onChange={setDivision}
          />
        )}
        emptyTitle="Nothing here yet"
        emptyNote="An item appears here the first time a quotation is saved with it."
        renderItem={({ item: x }) => {
          if (x.heading) {
            return (
              <View style={styles.headingRow}>
                <Text style={styles.heading}>{x.title}</Text>
                <Text style={styles.headingCount}>
                  {x.count} item{x.count === 1 ? '' : 's'}
                  {x.key === '' ? ' · no section recorded' : ''}
                </Text>
              </View>
            );
          }
          const rates = x.rates || [];
          const last = (Number(x.lastSupplyRate) || 0) + (Number(x.lastInstallationRate) || 0);
          return (
            <Card style={styles.row} onPress={() => setOpen(x)}>
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={styles.name} numberOfLines={3}>{x.name}</Text>
                <Text style={styles.note} numberOfLines={1}>
                  {textOf(x.unit, `used ${x.usageCount || 0}×`, x.lastUsedAt ? when(x.lastUsedAt) : null)}
                </Text>
                {rates.length > 1 ? (
                  <View style={styles.pills}>
                    <Pill label={`${rates.length} amounts`} tone="brand" />
                    <Pill label={`${money(x.lowestAmount)} – ${money(x.highestAmount)}`} />
                  </View>
                ) : null}
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                {rates.length ? (
                  <>
                    <Text style={styles.total}>{money(last)}</Text>
                    <Text style={styles.lastNote}>last used</Text>
                  </>
                ) : (
                  <Text style={styles.lastNote}>No amount{'\n'}recorded yet</Text>
                )}
              </View>
            </Card>
          );
        }}
      />

      {open ? (
        <ItemSheet
          item={open}
          canManage={canManage}
          onClose={() => setOpen(null)}
          onEdit={(x) => { setOpen(null); setEditing(x); }}
          onChanged={() => { setOpen(null); state.reload(true); }}
        />
      ) : null}

      {editing ? (
        <EditForm
          item={editing}
          onClose={() => setEditing(null)}
          onDone={() => { setEditing(null); state.reload(true); }}
        />
      ) : null}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* One item: every amount, and where each was used                     */
/* ------------------------------------------------------------------ */

function ItemSheet({ item, canManage, onClose, onEdit, onChanged }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const x = item;
  const rates = x.rates || [];

  const remove = () => confirmDelete({
    what: `"${x.name}"`,
    detail: rates.length
      ? `The ${rates.length} amount${rates.length === 1 ? '' : 's'} recorded against it go too. The quotations themselves are not touched.`
      : 'The quotations themselves are not touched.',
    onYes: async () => {
      setErr(''); setBusy(true);
      try { await api.del(`/api/item-names/${x.id}`); onChanged(); }
      catch (e) { setErr((e && e.message) || 'Could not remove it.'); }
      finally { setBusy(false); }
    },
  });

  return (
    <DetailSheet
      open
      onClose={onClose}
      title={x.name}
      subtitle={textOf(x.unit, x.defaultSection || 'no section', `used ${x.usageCount || 0}×`)}
      pills={[
        x.division ? { label: x.division, tone: 'brand' } : null,
        rates.length ? { label: `${rates.length} amount${rates.length === 1 ? '' : 's'}` } : null,
      ].filter(Boolean)}
      blocks={[
        {
          rows: rates.length ? [
            { label: 'Last used at', value: rupees((Number(x.lastSupplyRate) || 0) + (Number(x.lastInstallationRate) || 0)), strong: true },
            { label: 'Supply', value: rupees(x.lastSupplyRate) },
            { label: 'Installation', value: rupees(x.lastInstallationRate) },
            rates.length > 1 ? { label: 'Range', value: `${rupees(x.lowestAmount)} – ${rupees(x.highestAmount)}` } : null,
          ].filter(Boolean) : [],
          empty: 'No amount recorded yet. One appears the next time a quotation uses this item with a price on it.',
        },
        ...rates.map((r, i) => ({
          heading: `${rupees(amountOf(r))}${r.count > 1 ? ` · used ${r.count}×` : ''}`,
          rows: [
            { label: 'Supply', value: rupees(r.supplyRate) },
            { label: 'Installation', value: rupees(r.installationRate) },
            r.unit ? { label: 'Unit', value: r.unit } : null,
            { label: 'When', value: when(r.usedAt) },
            {
              label: 'On which quotations',
              value: (r.quotations || []).map((u) => u.quotationNumber).filter(Boolean).join(', ') || '—',
            },
          ].filter(Boolean),
          key: `rate-${i}`,
        })),
      ]}
      actions={
        <>
          {err ? <Banner text={err} tone="danger" /> : null}
          {canManage ? (
            <>
              <Button label="Edit this item" onPress={() => onEdit(x)} disabled={busy} />
              <Button label={busy ? 'Removing…' : 'Delete this item'} tone="plain"
                onPress={remove} disabled={busy} />
            </>
          ) : (
            <Text style={styles.readOnly}>
              The list is kept by admin. Everyone sees the amounts when writing a quotation.
            </Text>
          )}
        </>
      }
    />
  );
}

/* ------------------------------------------------------------------ */
/* Correcting one by hand                                              */
/* ------------------------------------------------------------------ */

function EditForm({ item, onClose, onDone }) {
  const [name, setName] = useState(item.name || '');
  const [unit, setUnit] = useState(item.unit || '');
  const [section, setSection] = useState(item.defaultSection || '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const save = async () => {
    if (!name.trim()) return setErr('An item needs a name.');
    setErr(''); setBusy(true);
    try {
      await api.patch(`/api/item-names/${item.id}`, {
        name: name.trim(), unit: unit.trim(), defaultSection: section,
      });
      onDone();
    } catch (e) { setErr((e && e.message) || 'Could not save the item.'); }
    finally { setBusy(false); }
  };

  return (
    <FormSheet title="Correct this item" onClose={onClose} height="70%">
      <Field label="Name" value={name} onChange={setName} multiline />
      <Field label="Unit" value={unit} onChange={setUnit} placeholder="Nos" />
      <Select label="Section" value={section} onChange={setSection}
        options={[
          { key: 'Equipment', label: 'Equipment (High Side)' },
          { key: 'Accessories', label: 'Accessories (Low Side)' },
          { key: '', label: 'Neither' },
        ]} />
      <Text style={styles.hint}>
        The amounts are a record of what was actually quoted and are not
        edited here — change the quotation and they follow.
      </Text>
      {err ? <Banner text={err} tone="danger" /> : null}
      <Button label={busy ? 'Saving…' : 'Save'} onPress={save} disabled={busy} />
    </FormSheet>
  );
}

const styles = StyleSheet.create({
  row: { marginHorizontal: 16, marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 12 },
  name: { ...type.body, color: colour.text, fontWeight: '600' },
  note: { ...type.tiny, color: colour.muted },
  pills: { flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginTop: 2 },
  total: { ...type.body, color: colour.text, fontWeight: '700' },
  lastNote: { ...type.tiny, color: colour.muted, textAlign: 'right' },
  hint: { ...type.small, color: colour.muted, lineHeight: 19 },
  readOnly: { ...type.small, color: colour.muted, lineHeight: 19 },

  headingRow: { paddingHorizontal: 16, paddingTop: 18, paddingBottom: 2 },
  heading: {
    ...type.small, color: colour.muted, fontWeight: '700',
    textTransform: 'uppercase', letterSpacing: 0.6,
  },
  headingCount: { ...type.tiny, color: colour.muted, marginTop: 1 },
});
