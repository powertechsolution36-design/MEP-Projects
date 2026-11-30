/*
 * Company Profile -- the details that print on a quotation, an AMC
 * letter and a service report. Editable, because a wrong service
 * number on every document is worth fixing the moment it is spotted.
 */
import { useState } from 'react';
import { View, Text, ScrollView, RefreshControl, Modal, Pressable, StyleSheet } from 'react-native';
import { api } from '../api/client';
import { useRecords } from '../components/RecordList';
import Loading from '../components/Loading';
import { Banner, Button, Row } from '../components/ui';
import { FormSheet, Field } from '../components/forms';
import { PhotoPicker } from '../components/PhotoPicker';
import TemplatesScreen from './TemplatesScreen';
import { colour, radius, type } from '../theme';
import { when } from '../lib/format';

const FIELDS = [
  ['displayName', 'Display name'],
  ['brandName', 'Brand name'],
  ['subtitle', 'Subtitle'],
  ['tagline', 'Tagline'],
  ['phone', 'Phone'],
  ['serviceNumber', 'Service number'],
  ['whatsappNumber', 'WhatsApp number'],
  ['email', 'Email'],
  ['website', 'Website'],
  ['address', 'Address'],
  ['city', 'City'],
  ['gstNumber', 'GST number'],
  ['quotationPrefix', 'Quotation prefix'],
];

/* The three pictures that print on every document the company sends out:
   the letterhead logo, and the authorised person's signature and stamp.
   The website keeps the signature and the stamp under authorizedPerson,
   and the server writes that group per sub-field, so sending one of them
   never wipes the other. */
const PICTURES = [
  { key: 'logoBase64', group: null, label: 'Logo' },
  { key: 'signatureBase64', group: 'authorizedPerson', label: "Authorised person's signature" },
  { key: 'stampBase64', group: 'authorizedPerson', label: 'Company stamp' },
];

/* The website refuses anything over 500 KB, and nothing on the server
   does, so the same limit is kept here: the logo is embedded in every
   quotation, AMC letter and service report that goes out. */
const PICTURE_LIMIT = 500 * 1024;

/* A data URL carries 4 base64 characters for every 3 bytes. */
function dataUrlBytes(uri) {
  const base64 = String(uri || '').split(',')[1] || '';
  const padding = (base64.match(/=+$/) || [''])[0].length;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

export default function CompanyProfileScreen() {
  const [editing, setEditing] = useState(false);
  const [templates, setTemplates] = useState(false);

  const state = useRecords('companyprofile', async () => {
    const r = await api.get('/api/companies/my-profile');
    return (r && (r.company || r.profile || r)) || null;
  });

  if (state.loading) return <Loading label="Loading the profile" />;
  const c = state.data || {};

  return (
    <>
      <ScrollView
        style={styles.screen}
        contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 10 }}
        refreshControl={
          <RefreshControl refreshing={state.refreshing} onRefresh={state.onRefresh}
            tintColor={colour.brand} colors={[colour.brand]} />
        }
      >
        {state.stale ? <Banner text={state.stale} /> : null}
        {state.error ? <Banner text={state.error} tone="danger" /> : null}

        <Text style={styles.title}>{c.displayName || c.name || 'Company'}</Text>
        {c.tagline ? <Text style={styles.tagline}>{c.tagline}</Text> : null}

        <View style={styles.block}>
          {FIELDS.map(([k, label]) => <Row key={k} label={label} value={c[k] || '—'} />)}
        </View>

        <Text style={styles.heading}>SUBSCRIPTION</Text>
        <View style={styles.block}>
          <Row label="Status" value={c.status || '—'} strong />
          <Row label="With us since" value={when(c.since, { year: 'numeric' })} />
          <Row label="Subscription ends" value={when(c.subscriptionEnd, { year: 'numeric' })} />
          {c.trialEnd ? <Row label="Trial ends" value={when(c.trialEnd, { year: 'numeric' })} /> : null}
        </View>

        <View style={{ marginTop: 10, gap: 10 }}>
          <Button label="Edit the profile" onPress={() => setEditing(true)} />
          {/* The templates decide what every document says, so they sit
              with the company details rather than hidden in a form. */}
          <Button label="Quotation, payment-term and AMC templates" tone="plain"
            onPress={() => setTemplates(true)} />
        </View>
      </ScrollView>

      {templates ? (
        <Modal visible animationType="slide" onRequestClose={() => setTemplates(false)}>
          <View style={styles.modalHead}>
            <Text style={styles.modalTitle}>Templates</Text>
            <Pressable onPress={() => setTemplates(false)} hitSlop={12}>
              <Text style={styles.close}>Done</Text>
            </Pressable>
          </View>
          <TemplatesScreen />
        </Modal>
      ) : null}

      {editing ? (
        <ProfileForm
          company={c}
          onClose={() => setEditing(false)}
          onDone={() => { setEditing(false); state.reload(true); }}
        />
      ) : null}
    </>
  );
}

function ProfileForm({ company, onClose, onDone }) {
  const [form, setForm] = useState(() => {
    const f = {};
    for (const [k] of FIELDS) f[k] = company[k] || '';
    return f;
  });
  const [pictures, setPictures] = useState(() => {
    const f = {};
    for (const pic of PICTURES) {
      const from = pic.group ? (company[pic.group] || {}) : company;
      f[pic.key] = from[pic.key] || '';
    }
    return f;
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));

  const pick = (pic) => (dataUrl) => {
    if (dataUrl && dataUrlBytes(dataUrl) > PICTURE_LIMIT) {
      setErr(`${pic.label} must be under 500 KB.`);
      return;
    }
    setErr('');
    setPictures((f) => ({ ...f, [pic.key]: dataUrl || '' }));
  };

  const save = async () => {
    setErr(''); setBusy(true);
    try {
      const body = { ...form };
      for (const pic of PICTURES) {
        if (pic.group) body[pic.group] = { ...(body[pic.group] || {}), [pic.key]: pictures[pic.key] };
        else body[pic.key] = pictures[pic.key];
      }
      await api.patch('/api/companies/my-profile', body);
      onDone();
    } catch (e) { setErr((e && e.message) || 'Could not save the profile.'); }
    finally { setBusy(false); }
  };

  return (
    <FormSheet title="Edit the profile" onClose={onClose}>
      {FIELDS.map(([k, label]) => (
        <Field key={k} label={label} value={form[k]} onChange={set(k)} multiline={k === 'address'} />
      ))}
      {PICTURES.map((pic) => (
        <PhotoPicker
          key={pic.key}
          label={pic.label}
          existing={pictures[pic.key] ? [pictures[pic.key]] : []}
          onPick={pick(pic)}
          onRemove={() => setPictures((f) => ({ ...f, [pic.key]: '' }))}
        />
      ))}

      {err ? <Banner text={err} tone="danger" /> : null}
      <Button label={busy ? 'Saving…' : 'Save the profile'} onPress={save} disabled={busy} />
      <Button label="Cancel" tone="plain" onPress={onClose} disabled={busy} />
    </FormSheet>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colour.bg },
  title: { ...type.screen, color: colour.text },
  tagline: { ...type.small, color: colour.muted, marginTop: -4 },
  heading: {
    ...type.small, color: colour.muted, fontWeight: '700', marginTop: 14,
    textTransform: 'uppercase', letterSpacing: 0.6,
  },
  block: { backgroundColor: colour.surface, borderRadius: radius.md, paddingHorizontal: 14, paddingVertical: 4 },
  modalHead: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    backgroundColor: colour.ink, paddingHorizontal: 16, paddingTop: 54, paddingBottom: 14,
  },
  modalTitle: { ...type.title, color: colour.onInk },
  close: { ...type.body, color: colour.onInk, fontWeight: '600' },
});
