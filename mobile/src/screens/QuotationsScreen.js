/*
 * Quotations -- the list, the figures behind each one, and the PDF.
 *
 * Building a quotation is a long form with line items, presets and
 * payment terms; that stays on the website. What the phone is for is
 * looking one up in front of a client and sending the PDF.
 */
import { useMemo, useState } from 'react';
import { View, Text, Linking, StyleSheet } from 'react-native';
import { api, baseUrl } from '../api/client';
import { useRecords, RecordList, DetailSheet } from '../components/RecordList';
import { Card, Pill, Chips, Button, Banner } from '../components/ui';
import { colour, type } from '../theme';
import { money, rupees, when, toneFor, divisionTabs, textOf } from '../lib/format';

export default function QuotationsScreen() {
  const [q, setQ] = useState('');
  const [div, setDiv] = useState('');
  const [open, setOpen] = useState(null);

  const state = useRecords('quotations', async () => {
    const r = await api.get('/api/quotations');
    return (r && (r.quotations || r.rows)) || [];
  });

  const all = state.data || [];

  const rows = useMemo(() => {
    let list = all;
    if (div) list = list.filter((x) => x.division === div);
    const s = q.trim().toLowerCase();
    if (s) {
      list = list.filter((x) =>
        String(x.quotationNumber || '').toLowerCase().includes(s) ||
        String(x.customerName || '').toLowerCase().includes(s) ||
        String(x.subject || '').toLowerCase().includes(s));
    }
    return [...list].sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));
  }, [all, div, q]);

  return (
    <>
      <RecordList
        state={state}
        rows={rows}
        noun="quotation"
        keyOf={(x) => String(x.id)}
        search={{ value: q, onChange: setQ, placeholder: 'Search number, customer or subject' }}
        filters={<Chips options={divisionTabs(all)} value={div} onChange={setDiv} />}
        renderItem={({ item: x }) => (
          <Card style={styles.row} onPress={() => setOpen(x)}>
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={styles.no}>{x.quotationNumber || 'Quotation'}{x.revision ? ` r${x.revision}` : ''}</Text>
              <Text style={styles.name} numberOfLines={2}>{x.customerName || '—'}</Text>
              <Text style={styles.note} numberOfLines={1}>{textOf(x.subject, when(x.date))}</Text>
              <View style={styles.pills}>
                {x.division ? <Pill label={x.division} tone="brand" /> : null}
                {x.status ? <Pill label={x.status} tone={toneFor(x.status)} /> : null}
              </View>
            </View>
            <Text style={styles.total}>{money(x.grandTotal)}</Text>
          </Card>
        )}
      />

      <QuotationSheet quotation={open} onClose={() => setOpen(null)} />
    </>
  );
}

function QuotationSheet({ quotation, onClose }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  if (!quotation) return null;
  const x = quotation;

  const items = [...(x.equipmentItems || []), ...(x.accessoriesItems || [])];

  const openPdf = async () => {
    setErr(''); setBusy(true);
    try {
      const r = await api.get(`/api/quotations/${x.id}/pdf-link`);
      const link = r && (r.url || r.link);
      if (!link) throw new Error('The server did not return a link.');
      await Linking.openURL(link.startsWith('http') ? link : baseUrl + link);
    } catch (e) { setErr((e && e.message) || 'Could not open the PDF.'); }
    finally { setBusy(false); }
  };

  return (
    <DetailSheet
      open
      onClose={onClose}
      title={x.quotationNumber || 'Quotation'}
      subtitle={textOf(x.customerName, when(x.date))}
      pills={[
        x.division ? { label: x.division, tone: 'brand' } : null,
        x.status ? { label: x.status, tone: toneFor(x.status) } : null,
        x.offerType ? { label: x.offerType } : null,
      ].filter(Boolean)}
      blocks={[
        {
          rows: [
            { label: 'Grand total', value: rupees(x.grandTotal), strong: true },
            { label: 'Subtotal', value: rupees(x.subtotal) },
            { label: `GST${x.gstPercent ? ` ${x.gstPercent}%` : ''}`, value: rupees(x.gstAmount) },
            { label: 'Subject', value: x.subject || '—' },
            { label: 'System', value: textOf(x.system, x.capacity) || '—' },
            { label: 'For the attention of', value: textOf(x.contactName, x.contactDesignation) || '—' },
            { label: 'Validity', value: x.offerValidity || '—' },
            { label: 'Delivery', value: x.delivery || '—' },
          ],
        },
        {
          heading: `Items${items.length ? ` · ${items.length}` : ''}`,
          rows: items.map((i) => ({
            label: i.description || '—',
            value: textOf(i.qty ? `${i.qty} ${i.unit || ''}`.trim() : null, rupees(i.totalAmount)),
          })),
          empty: 'No line items on this quotation.',
        },
        {
          heading: 'Payment terms',
          rows: (x.paymentTerms || []).map((t) => ({
            label: t.label || t.triggerEvent || '—',
            value: textOf(t.percentage ? `${t.percentage}%` : null, t.wording),
          })),
          empty: 'No payment terms recorded.',
        },
      ]}
      actions={
        <>
          {err ? <Banner text={err} tone="danger" /> : null}
          <Button label={busy ? 'Opening…' : 'Open the PDF'} onPress={openPdf} disabled={busy} />
        </>
      }
    />
  );
}

const styles = StyleSheet.create({
  row: { marginHorizontal: 16, marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 12 },
  no: { ...type.small, color: colour.brand, fontWeight: '700' },
  name: { ...type.body, color: colour.text, fontWeight: '600' },
  note: { ...type.tiny, color: colour.muted },
  pills: { flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginTop: 2 },
  total: { ...type.body, color: colour.text, fontWeight: '700' },
});
