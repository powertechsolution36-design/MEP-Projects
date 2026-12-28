/*
 * Every list in this app behaves the same way: load, cache, pull to
 * refresh, say so when it is showing an old copy, search, filter, and
 * tell you plainly when there is nothing rather than showing a blank
 * screen. That behaviour lives here once.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, FlatList, RefreshControl, Modal, Pressable, ScrollView, StyleSheet, Animated } from 'react-native';
import { readCache, writeCache, ago } from '../api/cache';
import Loading from './Loading';
import { Banner, Empty, Search, Row, Pill } from './ui';
import { colour, radius, type } from '../theme';
import { useSheetLift, useSheetSwipe } from './forms';
import { SortControl } from './SortControl';
import { sortRows } from './sort';

/**
 * load() must return the rows. Anything it throws is treated as "no
 * connection" and the cached copy is shown with its age.
 */
export function useRecords(cacheKey, load, deps = []) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [stale, setStale] = useState('');
  const [error, setError] = useState('');

  const run = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const fresh = await load();
      setData(fresh); setStale(''); setError('');
      writeCache(cacheKey, fresh);
    } catch (err) {
      const c = await readCache(cacheKey);
      if (c) { setData(c.data); setStale(`Offline — showing ${ago(c.at)}`); setError(''); }
      else { setError((err && err.message) || 'Could not load this.'); }
    } finally {
      if (!quiet) setLoading(false);
      setRefreshing(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cacheKey, ...deps]);

  useEffect(() => { run(); }, [run]);

  return {
    data, loading, refreshing, stale, error,
    reload: run,
    onRefresh: () => { setRefreshing(true); run(true); },
  };
}

/**
 * The list itself.
 *   state      what useRecords returned
 *   rows       what to actually show (already filtered by the screen)
 *   search     { value, onChange, placeholder } -- omit for no search
 *   filters    anything to render above the list
 *   noun       "project" -> "3 projects" and "No projects yet"
 *   plural     only when adding "s" is wrong in a way pluralise() cannot
 *              guess (an irregular word); "enquiry" and "city" are handled.
 */
/*
 * "2 enquirys" and "0 citys" were showing up because the count line just
 * added an "s". A consonant before a final "y" becomes "ies"; a vowel
 * before it does not ("day" -> "days").
 */
export function pluralise(noun) {
  return /[^aeiou]y$/i.test(noun) ? `${noun.slice(0, -1)}ies` : `${noun}s`;
}

export function RecordList({
  state, rows, keyOf, renderItem, search, filters, noun = 'record',
  plural: pluralProp, emptyTitle, emptyNote, loadingLabel, footer, countSuffix = '',
  /* Normally every row is one record, so the count is the row count.
     The payments list draws a sales order and its stages as separate
     rows, so it says how many records those rows stand for. */
  count,
  /*
   * Sorting, added everywhere on 8 Dec 2026.
   *   sort    { value, onChange, modes } -- what useSort gave the screen
   *   sortBy  how to read a row: { name, date, money, due }
   * Omit either and the list has no sort control, which is right for
   * the few lists that are a fixed sequence (a quotation's own rows).
   * The list is sorted here so no screen has to repeat it.
   */
  sort, sortBy,
}) {
  const many = pluralProp || pluralise(noun);
  /* sortBy is a fresh object every render (it is written inline at the
     call site), so it is deliberately not a dependency -- the rows and
     the chosen order are what decide the result. */
  /* sortBy is what says "sort these rows here". The items list leaves
     it out and sorts its own rows, because its list carries heading
     rows that must not move. */
  const order = sortBy && sort && sort.value;
  const shown = useMemo(
    () => (order ? sortRows(rows, order, sortBy) : rows),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, order]
  );
  if (state.loading) return <Loading label={loadingLabel || `Loading ${many}`} />;

  const n = count === undefined ? shown.length : count;
  const plural = n === 1 ? noun : many;

  return (
    <View style={styles.screen}>
      <FlatList
        data={shown}
        keyExtractor={keyOf}
        refreshControl={
          <RefreshControl
            refreshing={state.refreshing}
            onRefresh={state.onRefresh}
            tintColor={colour.brand}
            colors={[colour.brand]}
          />
        }
        ListHeaderComponent={
          <View style={styles.header}>
            {state.stale ? <Banner text={state.stale} /> : null}
            {state.error ? <Banner text={state.error} tone="danger" /> : null}
            {search ? (
              <Search
                value={search.value}
                onChange={search.onChange}
                placeholder={search.placeholder || 'Search'}
              />
            ) : null}
            {filters}
            {/* The count on the left, the sort on the right -- the same
                places they sit on the website. */}
            <View style={styles.countLine}>
              <Text style={styles.count}>{n} {plural}{countSuffix}</Text>
              {sort ? <SortControl sort={sort} /> : null}
            </View>
          </View>
        }
        renderItem={renderItem}
        ListEmptyComponent={
          <Empty
            title={emptyTitle || (search && search.value ? 'Nothing matches' : `No ${many} yet`)}
            note={emptyNote || (search && search.value ? 'Try a shorter search.' : undefined)}
          />
        }
        contentContainerStyle={{ paddingBottom: footer ? 96 : 28 }}
      />
      {footer}
    </View>
  );
}

/** The bottom sheet a row opens: title, status, then blocks of rows. */
/*
 * `topActions` sit above the record itself (owner request, 14 Dec 2026):
 * on a long record -- a quotation runs to terms, exclusions and payment
 * stages -- the few things a person opens it to DO were a whole screen of
 * scrolling away. The rest stay at the foot, where they do not crowd the
 * reading.
 */
export function DetailSheet({ open, onClose, title, subtitle, pills, blocks, actions, topActions }) {
  /* Lifted clear of the soft keyboard -- see useSheetLift. A hook
     cannot sit after an early return, so it goes above the guard. */
  const lift = useSheetLift('88%');
  /* Swipe it down to close -- see useSheetSwipe. */
  const swipe = useSheetSwipe(onClose);
  if (!open) return null;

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
        <ScrollView contentContainerStyle={{ paddingBottom: 28 }}
        >
          <Text style={styles.title}>{title}</Text>
          {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
          {pills && pills.length ? (
            <View style={styles.pills}>
              {pills.map((p, i) => <Pill key={i} label={p.label} tone={p.tone} />)}
            </View>
          ) : null}

          {topActions ? <View style={styles.actions}>{topActions}</View> : null}

          {(blocks || []).filter(Boolean).map((b, i) => (
            <View key={i}>
              {b.heading ? <Text style={styles.heading}>{b.heading}</Text> : null}
              <View style={styles.block}>
                {b.rows && b.rows.length
                  ? b.rows.filter(Boolean).map((r, j) => (
                      <Row key={j} label={r.label} value={r.value} strong={r.strong} onPress={r.onPress} />
                    ))
                  : <Text style={styles.none}>{b.empty || 'Nothing recorded.'}</Text>}
              </View>
            </View>
          ))}

          {actions ? <View style={styles.actions}>{actions}</View> : null}
        </ScrollView>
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

  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(16,24,40,0.45)' },
  sheet: {
    position: 'absolute', left: 0, right: 0,
    backgroundColor: colour.bg, borderTopLeftRadius: 20, borderTopRightRadius: 20,
    paddingHorizontal: 16, paddingTop: 10,
  },
  /* Big enough to catch with a thumb; the bar inside it stays small. */
  dragStrip: { paddingTop: 2, paddingBottom: 6 },
  grabber: { alignSelf: 'center', width: 38, height: 4, borderRadius: 2, backgroundColor: colour.line, marginBottom: 12 },
  title: { ...type.title, color: colour.text },
  subtitle: { ...type.small, color: colour.muted, marginTop: 2 },
  pills: { flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginTop: 10 },
  heading: {
    ...type.small, color: colour.muted, fontWeight: '700', marginTop: 16, marginBottom: 2,
    textTransform: 'uppercase', letterSpacing: 0.6,
  },
  block: { backgroundColor: colour.surface, borderRadius: radius.md, paddingHorizontal: 14, paddingVertical: 4, marginTop: 8 },
  none: { ...type.small, color: colour.muted, paddingVertical: 12 },
  actions: { marginTop: 20, gap: 10 },
});
