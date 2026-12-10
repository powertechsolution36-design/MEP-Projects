/*
 * Categories & Locations -- the two short lists the rest of Inventory
 * depends on. Both are add / rename / delete, and the server refuses a
 * delete that something still points at, so the phone just reports what
 * it says rather than guessing the rule.
 */
import { useMemo, useState } from 'react';
import { View, Text, Pressable, Modal, ScrollView, TextInput, Alert, StyleSheet, Animated } from 'react-native';
import { api } from '../api/client';
import { useRecords, RecordList } from '../components/RecordList';
import { Card, Chips, Button, Banner } from '../components/ui';
import { colour, radius, type } from '../theme';
import { useSheetLift, useSheetSwipe } from '../components/forms';
import { useSort, modesFor } from '../components/sort';

export default function CategoriesScreen() {
  const [tab, setTab] = useState('categories');
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState(null);   // { mode:'new'|'edit', row }

  const state = useRecords('invcats', async () => {
    const [c, l] = await Promise.all([
      api.get('/api/inventory/categories'),
      api.get('/api/inventory/locations'),
    ]);
    return { categories: (c && c.categories) || [], locations: (l && l.locations) || [] };
  });

  const categories = (state.data && state.data.categories) || [];
  const locations = (state.data && state.data.locations) || [];
  const list = tab === 'categories' ? categories : locations;
  const noun = tab === 'categories' ? 'category' : 'location';

  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? list.filter((r) => String(r.name || '').toLowerCase().includes(s)) : list;
  }, [list, q]);

  /* Sorting, the same four orders as the website plus the ones that
     suit this list -- see components/sort.js. */
  const sortModes = modesFor({});
  const [sort, setSort] = useSort(`categories-${tab}`, sortModes);

  return (
    <>
      <RecordList
        sort={{ value: sort, onChange: setSort, modes: sortModes }}
        sortBy={{ name: (r) => r.name }}
        state={state}
        rows={rows}
        noun={noun}
        keyOf={(r) => String(r.id)}
        search={{ value: q, onChange: setQ, placeholder: `Search ${noun === 'category' ? 'categories' : 'locations'}` }}
        filters={
          <Chips
            options={[
              { key: 'categories', label: 'Categories', count: categories.length },
              { key: 'locations', label: 'Locations', count: locations.length },
            ]}
            value={tab}
            onChange={(t) => { setTab(t); setQ(''); }}
          />
        }
        emptyNote={
          tab === 'categories'
            ? 'A category groups items on the Stock screen.'
            : 'A location is a place stock physically sits — a store, a van, a site.'
        }
        renderItem={({ item }) => (
          <Card style={styles.row} onPress={() => setEdit({ mode: 'edit', row: item })}>
            <Text style={styles.name} numberOfLines={2}>{item.name}</Text>
            <Text style={styles.chev}>›</Text>
          </Card>
        )}
        footer={
          <Pressable style={styles.fab} onPress={() => setEdit({ mode: 'new', row: null })}>
            <Text style={styles.fabText}>
              Add {tab === 'categories' ? 'a category' : 'a location'}
            </Text>
          </Pressable>
        }
      />

      {edit ? (
        <EditSheet
          kind={tab}
          mode={edit.mode}
          row={edit.row}
          onClose={() => setEdit(null)}
          onDone={() => { setEdit(null); state.reload(true); }}
        />
      ) : null}
    </>
  );
}

function EditSheet({ kind, mode, row, onClose, onDone }) {
  const base = kind === 'categories' ? '/api/inventory/categories' : '/api/inventory/locations';
  const word = kind === 'categories' ? 'category' : 'location';
  const [name, setName] = useState((row && row.name) || '');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');

  const save = async () => {
    const n = name.trim();
    if (!n) return setErr(`Give the ${word} a name.`);
    setErr(''); setBusy('save');
    try {
      if (mode === 'new') await api.post(base, { name: n });
      else await api.put(`${base}/${row.id}`, { name: n });
      onDone();
    } catch (e) { setErr((e && e.message) || 'Could not save that.'); }
    finally { setBusy(''); }
  };

  const remove = () => {
    Alert.alert(
      `Delete this ${word}?`,
      `“${row.name}” will be removed. Anything already using it keeps working — the server refuses the delete if it is still in use.`,
      [
        { text: 'Keep it', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            setErr(''); setBusy('del');
            try { await api.del(`${base}/${row.id}`); onDone(); }
            catch (e) { setErr((e && e.message) || 'Could not delete that.'); }
            finally { setBusy(''); }
          },
        },
      ]
    );
  };

  /* Lifted clear of the soft keyboard -- see useSheetLift. */
  const lift = useSheetLift('70%');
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
          <Text style={styles.sheetTitle}>
            {mode === 'new' ? `New ${word}` : `Rename ${word}`}
          </Text>
          <View style={{ gap: 6 }}>
            <Text style={styles.label}>Name</Text>
            <TextInput
              value={name} onChangeText={setName} autoFocus
              placeholder={kind === 'categories' ? 'Air Conditioning' : 'Main Store — Pune'}
              placeholderTextColor={colour.muted} style={styles.input}
            />
          </View>
          {err ? <Banner text={err} tone="danger" /> : null}
          <Button label={busy === 'save' ? 'Saving…' : 'Save'} onPress={save} disabled={!!busy} />
          {mode === 'edit' ? (
            <Button label={busy === 'del' ? 'Deleting…' : 'Delete'} tone="plain" onPress={remove} disabled={!!busy} />
          ) : null}
          <Button label="Cancel" tone="plain" onPress={onClose} disabled={!!busy} />
        </ScrollView>
      </Animated.View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  row: { marginHorizontal: 16, marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 12 },
  name: { ...type.body, color: colour.text, fontWeight: '600', flex: 1 },
  chev: { ...type.title, color: colour.muted },

  fab: {
    position: 'absolute', left: 16, right: 16, bottom: 18,
    backgroundColor: colour.brand, borderRadius: radius.pill, paddingVertical: 15, alignItems: 'center',
    shadowColor: '#101828', shadowOpacity: 0.2, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 4,
  },
  fabText: { ...type.body, color: colour.onInk, fontWeight: '700' },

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
  label: { ...type.small, color: colour.muted, fontWeight: '600' },
  input: {
    backgroundColor: colour.surface, borderWidth: 1, borderColor: colour.line,
    borderRadius: radius.md, paddingHorizontal: 13, paddingVertical: 12, ...type.body, color: colour.text,
  },
});
