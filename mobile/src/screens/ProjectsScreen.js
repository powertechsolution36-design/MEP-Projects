/*
 * Projects -- the list, and behind each one everything a project can
 * have done to it: the checklist, the timeline, who is on it, what
 * stage it is at, what went out on a delivery challan, and the updates
 * the customer sees.
 *
 * Stages differ by division (HVAC pipes, Solar wires, MEP designs), so
 * the stage list comes from the division rather than from one list
 * that would be wrong for two thirds of the work.
 */
import { useEffect, useMemo, useState } from 'react';
import { View, Text, Image, Pressable, Linking, StyleSheet } from 'react-native';
import { api, baseUrl } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { can } from '../lib/can';
import SignaturePad from '../components/SignaturePad';
import { useRecords, RecordList, DetailSheet } from '../components/RecordList';
import { Card, Pill, Chips, Button, Banner, Row } from '../components/ui';
import { Select } from '../components/Picker';
import { FormSheet, Field, Rows, confirmDelete, DateField } from '../components/forms';
import { PhotoPicker } from '../components/PhotoPicker';
import { openDocument } from '../lib/openDoc';
import { colour, radius, type } from '../theme';
import { when, due, isOverdue, rupees, divisionTabs, textOf } from '../lib/format';
import { useSort, modesFor } from '../components/sort';

const STAGES = {
  HVAC: ['Planning', 'Piping', 'Installation', 'Testing', 'Finishing', 'Completed'],
  Solar: ['Planning', 'Fabrication', 'Installation', 'Wiring', 'Net Metering', 'Completed'],
  MEP: ['Concept', 'Design In Progress', 'Internal Review', 'Client Review', 'Delivered'],
};
const SIGN = ['ENGINEER', 'CLIENT', 'SALES', 'SERVICE'];

/* Who may approve which kind of point, and which role manages which
   division. Both copied from the website (ProjectDetail.jsx SIGN_ROLES and
   PM_DIV); the server enforces the same two tables, so offering a button
   the server would refuse only produces an error the person cannot act on. */
const SIGN_ROLES = {
  ENGINEER: ['engineer', 'hvac_pm', 'solar_pm', 'mep_pm', 'admin'],
  CLIENT: ['engineer', 'hvac_pm', 'solar_pm', 'mep_pm', 'service_eng', 'admin'],
  SALES: ['sales', 'admin'],
  SERVICE: ['service_mgr', 'service_eng', 'admin'],
};
const PM_DIV = { hvac_pm: 'HVAC', solar_pm: 'Solar', mep_pm: 'MEP' };

/* The checklist may be ticked only once the timeline is set and at least
   one point has a target date -- the server refuses otherwise. */
/*
 * Owner request (12 Dec 2026), made first on the website and asked for
 * here too: finished work does not belong among the work in hand. The
 * phone has no room for a second screen, so the list splits in two with a
 * chip, which is the same split the website makes with its two pages.
 *
 * "Finished" is Completed AND In Service: In Service is work that is done
 * and under warranty, not work still running.
 */
const FINISHED = ['Completed', 'In Service'];
const isFinished = (p) => FINISHED.includes(p.status);

function timelineReady(project) {
  const planned = (project.checklist || []).filter((c) => !!c.targetDate).length;
  return Boolean(project.timelineSet) && planned > 0;
}

export default function ProjectsScreen({ route }) {
  const [q, setQ] = useState('');
  const [div, setDiv] = useState('');
  /* 'live' = planning and ongoing; 'done' = finished. */
  const [phase, setPhase] = useState('live');
  const [openId, setOpenId] = useState(null);

  /*
   * Arriving from somewhere that named one project -- the Home
   * screen's "Running late" list does (owner request, 7 Dec 2026:
   * "if click on anything everything should be interactive") -- open
   * that project rather than dropping the person on the list to find
   * it again. The same way ServiceCallsScreen takes openId from Daily
   * Tasks. Consumed once, so going Back does not reopen it.
   */
  const params = (route && route.params) || {};
  const [consumed, setConsumed] = useState(false);
  useEffect(() => {
    if (consumed || !params.openId) return;
    setConsumed(true);
    setOpenId(String(params.openId));
  }, [params.openId, consumed]);

  const state = useRecords('projects', async () => {
    const r = await api.get('/api/projects');
    return (r && (r.projects || r.rows)) || [];
  });

  const all = state.data || [];

  const inPhase = useMemo(
    () => all.filter((p) => isFinished(p) === (phase === 'done')),
    [all, phase]
  );

  const rows = useMemo(() => {
    let list = inPhase;
    if (div) list = list.filter((p) => p.division === div);
    const s = q.trim().toLowerCase();
    if (s) {
      list = list.filter((p) =>
        String(p.name || '').toLowerCase().includes(s) ||
        String(p.customer || p.customerName || '').toLowerCase().includes(s));
    }
    return [...list].sort((a, b) => new Date(b.startDate || 0) - new Date(a.startDate || 0));
  }, [inPhase, div, q]);

  /* Sorting, the same four orders as the website plus the ones that
     suit this list -- see components/sort.js. */
  const sortModes = modesFor({ due: true });
  const [sort, setSort] = useSort('projects', sortModes);

  return (
    <>
      <RecordList
        sort={{ value: sort, onChange: setSort, modes: sortModes }}
        sortBy={{ name: (p) => p.name, due: (p) => p.endDate }}
        state={state}
        rows={rows}
        noun="project"
        keyOf={(p) => String(p.id)}
        search={{ value: q, onChange: setQ, placeholder: 'Search project or customer' }}
        filters={(
          <>
            <Chips
              options={[
                { key: 'live', label: 'In hand', count: all.filter((p) => !isFinished(p)).length },
                { key: 'done', label: 'Completed', count: all.filter(isFinished).length },
              ]}
              value={phase}
              onChange={setPhase}
            />
            {/* The division counts follow the half being looked at, so
                "HVAC 2" means two of the rows on this screen. */}
            <Chips options={divisionTabs(inPhase)} value={div} onChange={setDiv} />
          </>
        )}
        renderItem={({ item: p }) => {
          const list = p.checklist || [];
          const done = list.filter((c) => c.done).length;
          return (
            <Card style={styles.row} onPress={() => setOpenId(p.id)}>
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={styles.name} numberOfLines={2}>{p.name || 'Project'}</Text>
                <Text style={styles.note} numberOfLines={1}>
                  {textOf(p.customer || p.customerName, p.capacity)}
                </Text>
                <View style={styles.pills}>
                  {p.division ? <Pill label={p.division} tone="brand" /> : null}
                  {p.stage ? <Pill label={p.stage} tone={p.stage === 'Completed' ? 'ok' : 'muted'} /> : null}
                  {list.length ? <Pill label={`${done}/${list.length} done`} tone={done === list.length ? 'ok' : 'muted'} /> : null}
                  {p.endDate && p.stage !== 'Completed' && isOverdue(p.endDate)
                    ? <Pill label={`Due ${due(p.endDate)}`} tone="danger" /> : null}
                </View>
              </View>
              <Text style={styles.chev}>›</Text>
            </Card>
          );
        }}
      />

      {openId ? (
        <ProjectSheet
          id={openId}
          onClose={() => setOpenId(null)}
          onChanged={() => state.reload(true)}
          onGone={() => { setOpenId(null); state.reload(true); }}
        />
      ) : null}
    </>
  );
}

function ProjectSheet({ id, onClose, onChanged, onGone }) {
  const [form, setForm] = useState(null);     // { kind, index?, point? }
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  /* Minting a client link is the same permission the website asks for
     (customerAccountRoutes -> assertCanReview), so the button is not
     offered to somebody the server would refuse. */
  const { role } = useAuth();
  const canLink = can(role, 'customer.review');

  const state = useRecords(`project-${id}`, async () => {
    const r = await api.get(`/api/projects/${id}`);
    return (r && (r.project || r)) || null;
  }, [id]);

  const p = state.data;
  const refresh = () => { state.reload(true); onChanged(); };

  if (state.loading) return <DetailSheet open onClose={onClose} title="Loading" blocks={[]} />;
  if (!p) {
    return <DetailSheet open onClose={onClose} title="Project"
      blocks={[{ rows: [], empty: state.error || 'Could not load it.' }]} />;
  }

  const list = p.checklist || [];
  const done = list.filter((c) => c.done).length;
  const stages = STAGES[p.division] || [];
  const challans = p.deliveryChallans || [];
  const updates = p.executionUpdates || [];

  const run = async (tag, fn, fail) => {
    setErr(''); setBusy(tag);
    try { await fn(); refresh(); }
    catch (e) { setErr((e && e.message) || fail); }
    finally { setBusy(''); }
  };

  return (
    <>
      <DetailSheet
        open
        onClose={onClose}
        title={p.name || 'Project'}
        subtitle={textOf(p.customer || p.customerName, p.siteType, p.capacity)}
        pills={[
          p.division ? { label: p.division, tone: 'brand' } : null,
          p.stage ? { label: p.stage, tone: p.stage === 'Completed' ? 'ok' : 'muted' } : null,
          { label: `${done}/${list.length} checklist`, tone: list.length && done === list.length ? 'ok' : 'muted' },
        ].filter(Boolean)}
        blocks={[
          {
            rows: [
              { label: 'Starts', value: when(p.startDate) },
              { label: 'Ends', value: `${when(p.endDate)}${p.endDate ? ` (${due(p.endDate)})` : ''}` },
              { label: 'Manager', value: p.projectManagerName || '—' },
              /* The server calls this engineerNames (projectService, the
                 vProject enrichment); the other spelling never arrived, so
                 the row always read "—" even with engineers assigned. */
              { label: 'Engineers', value: (p.engineerNames || p.assignedEngineerNames || []).join(', ') || '—' },
              { label: 'Vendor', value: p.vendor || '—' },
              { label: 'Checklist used', value: p.checklistTemplateName || '—' },
            ],
          },
          {
            heading: 'Stage',
            rows: stages.map((s, i) => ({
              label: s,
              value: s === p.stage ? 'current' : (stages.indexOf(p.stage) > i ? 'passed' : '—'),
              strong: s === p.stage,
            })),
            empty: 'No stages for this division.',
          },
          {
            heading: `Delivery challans${challans.length ? ` · ${challans.length}` : ''}`,
            rows: challans.map((c, i) => ({
              label: textOf(c.challanNumber, c.materialName) || `Line ${i + 1}`,
              value: textOf(
                `${c.quantity || 0} ${c.unit || ''}`.trim(),
                c.returnable ? `${Math.max(0, (c.quantity || 0) - (c.returnedQuantity || 0))} still out` : null
              ),
            })),
            empty: 'Nothing has gone out on a challan.',
          },
          {
            heading: `Updates${updates.length ? ` · ${updates.length}` : ''}`,
            rows: updates.slice().reverse().slice(0, 10).map((u) => ({
              label: when(u.date),
              value: textOf(u.actionDone, u.sharedWithCustomer ? 'shared' : null),
            })),
            empty: 'Nothing recorded on site yet.',
          },
        ]}
        actions={
          <View style={{ gap: 10 }}>
            {err ? <Banner text={err} tone="danger" /> : null}

            {list.length ? (
              <>
                <Text style={styles.heading}>CHECKLIST</Text>
                {list.map((c, i) => (
                  <Pressable key={i} style={styles.check} onPress={() => setForm({ kind: 'point', index: i, point: c })}>
                    <View style={[styles.box, c.done && styles.boxOn]}>
                      {c.done ? <Text style={styles.boxTick}>✓</Text> : null}
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.checkText, c.done && styles.checkDone]} numberOfLines={3}>{c.text}</Text>
                      <Text style={styles.checkNote}>
                        {textOf(
                          c.signResponsibility,
                          c.done ? `done ${when(c.completedDate)}` : c.targetDate ? `target ${when(c.targetDate)}` : null,
                          c.approval && c.approval.approvedDate ? `approved by ${c.approval.approverName || '—'}` : null,
                          c.pmSigned ? 'PM signed' : null,
                          (c.photos || []).length ? `${c.photos.length} photos` : null,
                          c.remark
                        ) || 'Not done yet'}
                      </Text>
                    </View>
                  </Pressable>
                ))}
              </>
            ) : null}

            <Text style={styles.heading}>THE PROJECT</Text>
            {/* The quotation the site was won on, as on the website
                (ProjectDetail openQuotation): a tokenised public link. */}
            {/* Opened in a Custom Tab, not handed to Android -- see
                lib/openDoc.js. And NOT through send(), which closes this
                sheet and reloads the list when it finishes: reading a
                quotation changes nothing, so the sheet stays open and
                the project is still there when the tab is closed. */}
            <Button label={busy === 'quote' ? 'Opening…' : 'Open the quotation'} tone="plain" disabled={!!busy}
              onPress={async () => {
                setErr(''); setBusy('quote');
                try {
                  const r = await api.get(`/api/projects/${p.id}/quotation-pdf-link`);
                  const t = r && r.pdfToken;
                  if (!t) throw new Error('No PDF is available for this quotation.');
                  await openDocument(`${baseUrl}/api/public/quotations/${t}`);
                } catch (e) {
                  setErr((e && e.message) || 'Could not open the quotation.');
                } finally { setBusy(''); }
              }} />
            {/*
              * The client's progress link (owner request, 10 Dec 2026):
              * "the link which we are creating to send client... customer
              * don't have to login and when we send them the link it will
              * open this page for client".
              *
              * The same link the website's panel makes, sent the same way.
              * An existing live link is re-sent rather than a fresh one
              * minted each time -- the owner keeps these and sends them
              * again months later, and a new link would quietly leave the
              * old one he already sent working alongside it.
              *
              * Switching one off stays on the website, where the list of
              * links and what each has done is actually visible.
              */}
            {canLink ? (
              <Button label={busy === 'link' ? 'Opening WhatsApp…' : 'Send the progress link'} tone="plain" disabled={!!busy}
                onPress={async () => {
                  setErr(''); setBusy('link');
                  try {
                    const got = await api.get(`/api/customer-accounts/invites?projectId=${p.id}`);
                    const live = (got.invites || []).filter((i) => !i.revokedAt && i.kind === 'view');
                    const invite = live[0] || (await api.post('/api/customer-accounts/invites', {
                      projectIds: [p.id],
                    })).invite;
                    const url = `${baseUrl}${invite.path}`;
                    const text = `Hello${p.customer ? ` ${p.customer}` : ''}, you can follow the progress of your site here: ${url}`;
                    /* A project record carries no phone number, so WhatsApp
                       is opened on its own chooser and he picks the client
                       -- which is what the website's button does too. */
                    await openDocument(`https://wa.me/?text=${encodeURIComponent(text)}`);
                  } catch (e) {
                    setErr((e && e.message) || 'Could not make the link.');
                  } finally { setBusy(''); }
                }} />
            ) : null}
            <Button label="Add a checklist point" tone="plain" onPress={() => setForm({ kind: 'addPoint' })} />
            <Button label="Apply a checklist template" tone="plain" onPress={() => setForm({ kind: 'applyTemplate' })} />
            <Button label="Set the target dates" tone="plain" onPress={() => setForm({ kind: 'timeline' })} />
            <Button label="Assign the engineers" tone="plain" onPress={() => setForm({ kind: 'engineers' })} />
            <Button label="Assign the manager" tone="plain" onPress={() => setForm({ kind: 'manager' })} />
            <Button label="Rename the project" tone="plain" onPress={() => setForm({ kind: 'name' })} />
            <Button label="Set the vendor" tone="plain" onPress={() => setForm({ kind: 'vendor' })} />

            <Text style={styles.heading}>SITE</Text>
            <Button label="Record an update" tone="plain" onPress={() => setForm({ kind: 'update' })} />
            {updates.length ? (
              <Button label="Share an update with the customer" tone="plain" onPress={() => setForm({ kind: 'share' })} />
            ) : null}
            <Button label="Raise a delivery challan" tone="plain" onPress={() => setForm({ kind: 'challan' })} />
            {challans.length ? (
              <Button label="Edit or return a challan line" tone="plain" onPress={() => setForm({ kind: 'challanEdit' })} />
            ) : null}
            {(p.photos || []).length ? (
              <Button label="Remove a project photo" tone="plain" onPress={() => setForm({ kind: 'photos' })} />
            ) : null}

            <Text style={styles.heading}>OTHER</Text>
            <Button
              label={busy === 'delay' ? 'Checking…' : 'Run the delay check'}
              tone="plain"
              disabled={!!busy}
              onPress={() => run('delay', () => api.post(`/api/projects/${id}/delay-check`, {}), 'Could not run the delay check.')}
            />
            <Button
              label={busy === 'svc' ? 'Preparing…' : 'Prepare the service handover'}
              tone="plain"
              disabled={!!busy}
              onPress={() => run('svc', () => api.post(`/api/projects/${id}/service-conversion/prepare`, {}), 'Could not prepare the handover.')}
            />
            <Button
              label={busy === 'del' ? 'Deleting…' : 'Delete this project'}
              tone="plain"
              disabled={!!busy}
              onPress={() => confirmDelete({
                what: 'this project',
                detail: `${p.name || 'It'} will be removed, with its checklist, challans and updates.`,
                onYes: async () => {
                  setErr(''); setBusy('del');
                  try { await api.del(`/api/projects/${id}`); onGone(); }
                  catch (e) { setErr((e && e.message) || 'Could not delete the project.'); }
                  finally { setBusy(''); }
                },
              })}
            />
          </View>
        }
      />

      {form ? (
        <ProjectForm
          kind={form.kind}
          index={form.index}
          point={form.point}
          project={p}
          onClose={() => setForm(null)}
          onDone={() => { setForm(null); refresh(); }}
        />
      ) : null}
    </>
  );
}

/*
 * Every project form in one component. They are all short, they all
 * post to the same project, and keeping them together means the sheet
 * above has one thing to open rather than fifteen.
 */
function ProjectForm({ kind, index, point, project, onClose, onDone }) {
  const id = project.id;
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');

  const send = async (tag, fn, fail) => {
    setErr(''); setBusy(tag);
    try { await fn(); onDone(); }
    catch (e) { setErr((e && e.message) || fail || 'That did not go through.'); }
    finally { setBusy(''); }
  };

  const Err = err ? <Banner text={err} tone="danger" /> : null;

  /* ---- one checklist point: everything that can be done to it ---- */
  if (kind === 'point') {
    return (
      <PointForm
        project={project} index={index} point={point}
        busy={busy} err={Err} send={send} onClose={onClose}
      />
    );
  }

  if (kind === 'addPoint') return <AddPointForm send={send} busy={busy} err={Err} id={id} onClose={onClose} />;
  if (kind === 'applyTemplate') return <ApplyTemplateForm send={send} busy={busy} err={Err} project={project} onClose={onClose} />;
  if (kind === 'timeline') return <TimelineForm send={send} busy={busy} err={Err} project={project} onClose={onClose} />;
  if (kind === 'engineers') return <EngineersForm send={send} busy={busy} err={Err} project={project} onClose={onClose} />;
  if (kind === 'manager') return <ManagerForm send={send} busy={busy} err={Err} project={project} onClose={onClose} />;
  if (kind === 'update') return <UpdateForm send={send} busy={busy} err={Err} id={id} onClose={onClose} />;
  if (kind === 'share') return <ShareForm send={send} busy={busy} err={Err} project={project} onClose={onClose} />;
  if (kind === 'challan') return <ChallanForm send={send} busy={busy} err={Err} id={id} onClose={onClose} />;
  if (kind === 'challanEdit') return <ChallanEditForm send={send} busy={busy} err={Err} project={project} onClose={onClose} />;
  if (kind === 'photos') return <ProjectPhotosForm send={send} busy={busy} err={Err} project={project} onClose={onClose} />;

  if (kind === 'name' || kind === 'vendor') {
    const isName = kind === 'name';
    return (
      <SingleField
        title={isName ? 'Rename the project' : 'Set the vendor'}
        label={isName ? 'Project name' : 'Vendor'}
        initial={isName ? project.name : project.vendor}
        onClose={onClose}
        busy={busy}
        err={Err}
        onSave={(v) => send('save',
          () => api.patch(`/api/projects/${id}/${kind}`, isName ? { name: v.trim() } : { vendor: v.trim() }),
          isName ? 'Could not rename it.' : 'Could not set the vendor.')}
      />
    );
  }

  return null;
}

function SingleField({ title, label, initial, onClose, busy, err, onSave, placeholder, multiline }) {
  const [v, setV] = useState(initial || '');
  return (
    <FormSheet title={title} onClose={onClose} height="60%">
      <Field label={label} value={v} onChange={setV} placeholder={placeholder} multiline={multiline} />
      {err}
      <Button label={busy ? 'Saving…' : 'Save'} onPress={() => onSave(v)} disabled={!!busy} />
    </FormSheet>
  );
}

function PointForm({ project, index, point, busy, err, send, onClose }) {
  const { user } = useAuth();
  const role = (user && user.role) || '';
  const base = `/api/projects/${project.id}/checklist/${index}`;

  /* The same gates the website puts on this row (ProjectDetail.jsx):
     ticking, a remark and photos belong to the PM or an assigned engineer
     while the project is not in service; approving belongs to whoever
     carries that point's sign-off; the counter-signature is the PM's; and
     the wording, the dates and the milestone link are the PM's alone. */
  const isPM = role === 'admin' || PM_DIV[role] === project.division;
  const isEng = (project.assignedEngineerIds || [])
    .some((e) => String(e) === String((user && user.id) || ''));
  const canAct = isPM || isEng;
  const notInService = project.status !== 'In Service';
  const tlReady = timelineReady(project);

  const approval = point.approval || {};
  const approved = Boolean(approval.approverName);
  const isClient = point.signResponsibility === 'CLIENT';
  const canApprove = Boolean(point.done) && !approved
    && (SIGN_ROLES[point.signResponsibility] || []).includes(role);
  const canPmSign = isPM && Boolean(point.done) && approved && !point.pmSigned;

  const [remark, setRemark] = useState(point.remark || '');
  const [approver, setApprover] = useState('');
  const [approvalRemark, setApprovalRemark] = useState(approval.approvalRemark || '');
  const [signature, setSignature] = useState('');
  const [guard, setGuard] = useState('');
  const [text, setText] = useState(point.text || '');
  const [sign, setSign] = useState(point.signResponsibility || 'ENGINEER');
  const [target, setTarget] = useState(point.targetDate ? String(point.targetDate).slice(0, 10) : '');
  const [completed, setCompleted] = useState(point.completedDate ? String(point.completedDate).slice(0, 10) : '');
  const [milestone, setMilestone] = useState(
    point.releasesMilestoneIndex === null || point.releasesMilestoneIndex === undefined
      ? '' : String(point.releasesMilestoneIndex)
  );

  /* A client's point is signed on the phone by the client: the name and the
     drawn signature are both required, exactly as on the website. */
  const approve = () => {
    if (isClient && !approver.trim()) return setGuard('Enter client name');
    if (isClient && !signature) return setGuard('Client signature required');
    setGuard('');
    return send('approve', () => api.post(`${base}/approve`, {
      approverName: approver.trim(),
      approvalRemark: approvalRemark.trim(),
      signatureImage: signature || '',
    }), 'Could not approve it.');
  };

  const state = point.pmSigned ? 'Counter-signed by the manager'
    : approved ? 'Signed off — waiting for the manager to counter-sign'
    : point.done ? `Done — waiting for the ${point.signResponsibility} sign-off`
    : 'Not done yet';

  return (
    <FormSheet title={point.done ? 'Checklist point' : 'Mark this done'} onClose={onClose}>
      <Text style={styles.pointText}>{point.text}</Text>
      <Text style={styles.checkNote}>{textOf(`${point.signResponsibility} signs it`, state)}</Text>
      {guard ? <Banner text={guard} tone="danger" /> : null}

      {canAct && notInService ? (
        <>
          <Button
            label={busy === 'tick' ? 'Saving…' : point.done ? 'Mark it not done' : 'Mark it done'}
            onPress={() => send('tick', () => api.post(`${base}/tick`, { done: !point.done }), 'Could not change it.')}
            disabled={!!busy || (!point.done && !tlReady)}
          />
          {!point.done && !tlReady ? (
            <Text style={styles.checkNote}>Set the target dates first — the checklist cannot be ticked until the timeline is set.</Text>
          ) : null}

          <Field label="Remark" value={remark} onChange={setRemark}
            placeholder="What was done, or what is holding it up" multiline />
          <Button label={busy === 'remark' ? 'Saving…' : 'Save the remark'} tone="plain" disabled={!!busy}
            onPress={() => send('remark', () => api.patch(`${base}/remark`, { remark }), 'Could not save the remark.')} />

          <PhotoPicker
            label="Photos"
            existing={point.photos || []}
            busy={busy === 'photo'}
            onPick={(dataUrl) => send('photo', () => api.post(`${base}/photos`, { photo: dataUrl }), 'Could not add the photo.')}
          />
        </>
      ) : (
        <View style={styles.readOnly}>
          <Row label="Remark" value={point.remark || '—'} />
          <Row label="Photos" value={String((point.photos || []).length)} />
        </View>
      )}

      <Text style={styles.heading}>SIGN-OFF</Text>
      {approved ? (
        <>
          <View style={styles.readOnly}>
            <Row label="Approved by" value={approval.approverName} strong />
            <Row label="As" value={approval.approvedByRole || point.signResponsibility} />
            <Row label="On" value={when(approval.approvedDate)} />
            <Row label="Remark" value={approval.approvalRemark || '—'} />
            <Row label="Manager" value={point.pmSigned ? 'Counter-signed' : 'Not counter-signed yet'} />
          </View>
          {approval.signatureImage
            ? <Image source={{ uri: approval.signatureImage }} style={styles.sigShot} resizeMode="contain" />
            : null}
        </>
      ) : canApprove ? (
        <>
          {isClient ? (
            <>
              <Field label="Client name" value={approver} onChange={setApprover}
                placeholder="Name of the person approving on site" />
              <SignaturePad label="Client signature" value={signature} onChange={setSignature} />
            </>
          ) : (
            <Text style={styles.checkNote}>
              {`Approving as ${(user && user.name) || 'you'} for the ${point.signResponsibility} sign-off.`}
            </Text>
          )}
          <Field label="Remark" value={approvalRemark} onChange={setApprovalRemark} multiline />
          <Button label={busy === 'approve' ? 'Saving…' : 'Approve this point'} disabled={!!busy} onPress={approve} />
        </>
      ) : (
        <Text style={styles.checkNote}>
          {point.done
            ? `This point waits for a ${point.signResponsibility} sign-off; your login cannot give it.`
            : 'It has to be marked done before anyone can sign it off.'}
        </Text>
      )}

      {canPmSign ? (
        <Button label={busy === 'pm' ? 'Saving…' : 'Counter-sign as the manager'} tone="plain" disabled={!!busy}
          onPress={() => send('pm', () => api.post(`${base}/pm-sign`, {}), 'Could not counter-sign.')} />
      ) : null}

      {isPM ? (
        <>
          <Text style={styles.heading}>DATES</Text>
          <DateField label="Target date" value={target} onChange={setTarget} />
          <DateField label="Completed date" value={completed} onChange={setCompleted} />
          <Button label={busy === 'dates' ? 'Saving…' : 'Save the dates'} tone="plain" disabled={!!busy}
            onPress={() => send('dates',
              () => api.patch(`${base}/target-date`, {
                targetDate: target.trim() || null,
                completedDate: completed.trim() || null,
              }), 'Could not save the dates.')} />

          <Text style={styles.heading}>THE POINT ITSELF</Text>
          <Field label="Wording" value={text} onChange={setText} multiline />
          <Select label="Who signs it" value={sign} onChange={setSign} options={SIGN.map((x) => ({ key: x, label: x }))} />
          <Field label="Releases payment milestone (number, blank for none)" value={milestone}
            onChange={setMilestone} keyboard="numeric" />
          <Button label={busy === 'edit' ? 'Saving…' : 'Save the point'} tone="plain" disabled={!!busy}
            onPress={() => send('edit', async () => {
              await api.patch(base, { text: text.trim(), signResponsibility: sign });
              await api.patch(`${base}/milestone-link`, {
                milestoneIndex: milestone.trim() === '' ? null : Number(milestone),
              });
            }, 'Could not save the point.')} />
          {!point.done ? (
            <Button label={busy === 'drop' ? 'Removing…' : 'Remove this point'} tone="plain" disabled={!!busy}
              onPress={() => confirmDelete({
                what: 'this checklist point',
                detail: `“${point.text}” will be taken off this project's checklist.`,
                onYes: () => send('drop', () => api.del(base), 'Could not remove the point.'),
              })} />
          ) : null}
        </>
      ) : null}

      {err}
    </FormSheet>
  );
}

function AddPointForm({ send, busy, err, id, onClose }) {
  const [text, setText] = useState('');
  const [sign, setSign] = useState('ENGINEER');
  return (
    <FormSheet title="Add a checklist point" onClose={onClose} height="62%">
      <Field label="What has to happen" value={text} onChange={setText} placeholder="Insulation complete" multiline />
      <Select label="Who signs it" value={sign} onChange={setSign} options={SIGN.map((x) => ({ key: x, label: x }))} />
      {err}
      <Button label={busy ? 'Adding…' : 'Add the point'} disabled={!!busy}
        onPress={() => send('add',
          () => api.post(`/api/projects/${id}/checklist`, { text: text.trim(), signResponsibility: sign }),
          'Could not add the point.')} />
    </FormSheet>
  );
}

function ApplyTemplateForm({ send, busy, err, project, onClose }) {
  const templates = useRecords('proj-templates', async () => {
    const r = await api.get(`/api/checklist-templates?division=${encodeURIComponent(project.division || '')}`);
    return (r && (r.templates || r.rows)) || [];
  }, [project.division]);
  const [templateId, setTemplateId] = useState('');
  const [mode, setMode] = useState('append');
  const list = templates.data || [];

  return (
    <FormSheet title="Apply a checklist template" onClose={onClose} height="66%">
      <Select label="Template" value={templateId} onChange={setTemplateId}
        placeholder={templates.loading ? 'Loading templates…' : 'Choose'}
        options={list.map((t) => ({ key: String(t.id), label: t.name, note: `${(t.items || []).length} points` }))} />
      <Select label="How" value={mode} onChange={setMode} options={[
        { key: 'append', label: 'Add its points to what is there' },
        { key: 'replace', label: 'Replace the checklist with it' },
      ]} />
      {mode === 'replace' ? <Banner text="Replacing clears the points already ticked on this project." /> : null}
      {err}
      <Button label={busy ? 'Applying…' : 'Apply the template'} disabled={!!busy || !templateId}
        onPress={() => send('apply',
          () => api.post(`/api/projects/${project.id}/checklist/apply`, { templateId, mode }),
          'Could not apply the template.')} />
    </FormSheet>
  );
}

/* 'YYYY-MM-DD' both ways, in UTC, so a date never slips a day. */
function dayNumber(key) {
  const [y, m, d] = String(key).split('-').map(Number);
  if (!y || !m || !d) return null;
  return Date.UTC(y, m - 1, d) / 86400000;
}
function dayKeyOf(n) {
  return new Date(Math.round(n) * 86400000).toISOString().slice(0, 10);
}

/**
 * The target dates, spread evenly between the start and the end.
 *
 * Owner request (12 Dec 2026): "in set the target date need option to put
 * start and end dates and then auto fill rest."
 *
 * The span is cut into as many slices as there are points, so each point
 * gets a slice of the work and the LAST one lands exactly on the end date
 * -- the end date is the project's target completion, which is what the
 * server reads back off the last target date.
 *
 * EVERY point is filled, including ones already dated. The owner first
 * chose blanks-only and then, seeing it, said "fill all the dates": a
 * button whose result depends on what is already in the boxes is a button
 * you have to think about, and he would rather press it and then change
 * the one or two he cares about.
 */
export function spreadTargetDates(dates, startKey, endKey) {
  const from = dayNumber(startKey);
  const to = dayNumber(endKey);
  if (from === null || to === null || to < from || dates.length === 0) return dates;
  const step = (to - from) / dates.length;
  return dates.map((_, i) => dayKeyOf(from + step * (i + 1)));
}

function TimelineForm({ send, busy, err, project, onClose }) {
  const list = project.checklist || [];
  const [start, setStart] = useState(project.startDate ? String(project.startDate).slice(0, 10) : '');
  /* The project's end IS its last target date -- that is what the server
     stores -- so the field opens on it rather than on a second number
     that could disagree with the points below. */
  const [end, setEnd] = useState(() => {
    const planned = list.map((c) => (c.targetDate ? String(c.targetDate).slice(0, 10) : '')).filter(Boolean);
    return planned.length ? planned[planned.length - 1] : '';
  });
  const [dates, setDates] = useState(
    list.map((c) => (c.targetDate ? String(c.targetDate).slice(0, 10) : ''))
  );
  const [note, setNote] = useState('');
  const setAt = (i) => (v) => setDates((d) => { const n = d.slice(); n[i] = v; return n; });

  const canFill = Boolean(start.trim() && end.trim() && dates.length > 0);

  const fill = () => {
    const filled = spreadTargetDates(dates, start.trim(), end.trim());
    if (filled === dates) {
      setNote('Give a start and an end, with the end after the start.');
      return;
    }
    setDates(filled);
    setNote(`All ${filled.length} date${filled.length === 1 ? '' : 's'} filled, evenly between the two. Change any of them below.`);
  };

  return (
    <FormSheet title="Set the target dates" onClose={onClose}>
      <DateField label="Project start" value={start} onChange={setStart} />
      <DateField label="Project end (target)" value={end} onChange={setEnd} />
      {/* It overwrites every point, so it says so rather than leaving
          somebody to find out (owner, 12 Dec 2026: "fill all the dates"). */}
      <Button
        label="Fill all the dates in between"
        tone="plain"
        disabled={!canFill}
        onPress={fill}
      />
      {note ? <Banner text={note} /> : null}
      {list.map((c, i) => (
        <DateField key={i} label={`${i + 1}. ${c.text}`} value={dates[i]} onChange={setAt(i)} />
      ))}
      {err}
      <Button label={busy ? 'Saving…' : 'Save the timeline'} disabled={!!busy}
        onPress={() => send('timeline',
          () => api.post(`/api/projects/${project.id}/timeline`, {
            startDate: start.trim() || undefined,
            targetDates: dates.map((d) => d.trim() || null),
            confirmPartialDates: true,
          }), 'Could not save the timeline.')} />
    </FormSheet>
  );
}

function EngineersForm({ send, busy, err, project, onClose }) {
  const people = useRecords('proj-engineers', async () => {
    const r = await api.get('/api/projects/engineer-candidates');
    return (r && (r.candidates || r.engineers)) || [];
  });
  const [picked, setPicked] = useState((project.assignedEngineerIds || []).map(String));
  const list = people.data || [];
  const toggle = (id) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  return (
    <FormSheet title="Assign the engineers" onClose={onClose}>
      <Text style={styles.checkNote}>Tap to add or remove. More than one can be on a project.</Text>
      {people.loading ? <Text style={styles.checkNote}>Loading engineers…</Text> : null}
      {list.map((e) => {
        const on = picked.includes(String(e.id));
        return (
          <Pressable key={e.id} style={styles.check} onPress={() => toggle(String(e.id))}>
            <View style={[styles.box, on && styles.boxOn]}>{on ? <Text style={styles.boxTick}>✓</Text> : null}</View>
            <View style={{ flex: 1 }}>
              <Text style={styles.checkText}>{e.name}</Text>
              <Text style={styles.checkNote}>{e.role}</Text>
            </View>
          </Pressable>
        );
      })}
      {err}
      <Button label={busy ? 'Saving…' : 'Save who is on it'} disabled={!!busy}
        onPress={() => send('eng',
          () => api.post(`/api/projects/${project.id}/engineers`, { engineerIds: picked }),
          'Could not assign the engineers.')} />
    </FormSheet>
  );
}

function ManagerForm({ send, busy, err, project, onClose }) {
  const people = useRecords(`proj-managers-${project.division || ''}`, async () => {
    const r = await api.get(`/api/projects/managers?division=${encodeURIComponent(project.division || '')}`);
    return (r && (r.managers || r.candidates)) || [];
  }, [project.division]);
  const [who, setWho] = useState(project.projectManagerUserId ? String(project.projectManagerUserId) : '');
  const list = people.data || [];

  return (
    <FormSheet title="Assign the manager" onClose={onClose} height="58%">
      <Select label="Project manager" value={who} onChange={setWho}
        placeholder={people.loading ? 'Loading managers…' : 'Choose'}
        options={list.map((m) => ({ key: String(m.id), label: m.name, note: m.role }))} />
      {err}
      <Button label={busy ? 'Saving…' : 'Assign the manager'} disabled={!!busy || !who}
        onPress={() => send('mgr',
          () => api.patch(`/api/projects/${project.id}/manager`, { projectManagerUserId: who }),
          'Could not assign the manager.')} />
    </FormSheet>
  );
}

function UpdateForm({ send, busy, err, id, onClose }) {
  const [actionDone, setActionDone] = useState('');
  const [nextAction, setNextAction] = useState('');
  const [nextActionDate, setNextActionDate] = useState('');
  const [share, setShare] = useState('no');
  const [customerNote, setCustomerNote] = useState('');
  return (
    <FormSheet title="Record an update" onClose={onClose}>
      <Field label="What was done" value={actionDone} onChange={setActionDone}
        placeholder="Chiller set, primary piping started" multiline />
      <Field label="Next action" value={nextAction} onChange={setNextAction} placeholder="Insulation" />
      <DateField label="Next action date" value={nextActionDate} onChange={setNextActionDate} />
      <Select label="Show this to the customer" value={share} onChange={setShare}
        options={[{ key: 'no', label: 'No — internal' }, { key: 'yes', label: 'Yes — on their portal' }]} />
      {share === 'yes' ? (
        <Field label="What the customer reads" value={customerNote} onChange={setCustomerNote}
          placeholder="Plainer wording for them" multiline />
      ) : null}
      {err}
      <Button label={busy ? 'Saving…' : 'Record the update'} disabled={!!busy}
        onPress={() => send('upd',
          () => api.post(`/api/projects/${id}/updates`, {
            actionDone: actionDone.trim(),
            nextAction: nextAction.trim() || undefined,
            nextActionDate: nextActionDate.trim() || undefined,
            shareWithCustomer: share === 'yes',
            customerNote: customerNote.trim() || undefined,
          }), 'Could not record the update.')} />
    </FormSheet>
  );
}

function ShareForm({ send, busy, err, project, onClose }) {
  const updates = project.executionUpdates || [];
  const [i, setI] = useState(String(updates.length - 1));
  const [note, setNote] = useState('');
  const chosen = updates[Number(i)] || {};
  return (
    <FormSheet title="Share an update" onClose={onClose} height="76%">
      <Select label="Which update" value={i} onChange={setI}
        options={updates.map((u, n) => ({ key: String(n), label: `${when(u.date)} — ${u.actionDone || ''}`.slice(0, 60) }))} />
      <Field label="What the customer reads" value={note} onChange={setNote}
        placeholder={chosen.customerNote || 'Plainer wording for them'} multiline />
      <PhotoPicker
        label="Photos for the customer"
        existing={chosen.photos || []}
        busy={busy === 'uphoto'}
        onPick={(dataUrl) => send('uphoto',
          () => api.post(`/api/projects/${project.id}/updates/${i}/photos`, { photos: [dataUrl] }),
          'Could not add the photo.')}
      />
      {err}
      <Button label={busy === 'share' ? 'Saving…' : 'Share it with the customer'} disabled={!!busy}
        onPress={() => send('share',
          () => api.patch(`/api/projects/${project.id}/updates/${i}/share`, {
            shared: true, customerNote: note.trim() || undefined,
          }), 'Could not share the update.')} />
      <Button label="Stop sharing it" tone="plain" disabled={!!busy}
        onPress={() => send('unshare',
          () => api.patch(`/api/projects/${project.id}/updates/${i}/share`, { shared: false }),
          'Could not change it.')} />
    </FormSheet>
  );
}

function ChallanForm({ send, busy, err, id, onClose }) {
  const [challanNumber, setChallanNumber] = useState('');
  const [date, setDate] = useState('');
  const [receivedByName, setReceivedByName] = useState('');
  const [remark, setRemark] = useState('');
  const [items, setItems] = useState([{ materialName: '', quantity: '', unit: 'Nos', returnable: 'no' }]);

  return (
    <FormSheet title="Raise a delivery challan" onClose={onClose}>
      <Field label="Challan number" value={challanNumber} onChange={setChallanNumber}
        placeholder="Leave blank and the next one is used" />
      <DateField label="Date" value={date} onChange={setDate} placeholder="Today" />
      <Field label="Received by" value={receivedByName} onChange={setReceivedByName} placeholder="Who signed for it" />
      <Rows label="Material" rows={items} onChange={setItems}
        blank={{ materialName: '', quantity: '', unit: 'Nos', returnable: 'no' }}
        addLabel="Add a line"
        render={(row, set) => (
          <>
            <Field label="Material" value={row.materialName} onChange={set('materialName')} placeholder="What went out" />
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <View style={{ flex: 1 }}><Field label="Quantity" value={row.quantity} onChange={set('quantity')} keyboard="numeric" /></View>
              <View style={{ flex: 1 }}><Field label="Unit" value={row.unit} onChange={set('unit')} placeholder="Nos" /></View>
            </View>
            <Select label="Comes back" value={row.returnable || 'no'} onChange={set('returnable')}
              options={[{ key: 'no', label: 'No — consumed on site' }, { key: 'yes', label: 'Yes — returnable' }]} />
          </>
        )}
      />
      <Field label="Remark" value={remark} onChange={setRemark} multiline />
      {err}
      {/* The server refuses a challan with nothing on it; the button
          waits for a material line rather than letting it be sent. */}
      <Button label={busy ? 'Raising…' : 'Raise the challan'}
        disabled={!!busy || !items.some((i) => (i.materialName || '').trim())}
        onPress={() => send('dc',
          () => api.post(`/api/projects/${id}/delivery-challans`, {
            challanNumber: challanNumber.trim() || undefined,
            date: date.trim() || undefined,
            receivedByName: receivedByName.trim() || undefined,
            remark: remark.trim() || undefined,
            items: items
              .filter((i) => (i.materialName || '').trim())
              .map((i) => ({
                materialName: i.materialName.trim(),
                quantity: Number(i.quantity) || 0,
                unit: (i.unit || '').trim() || 'Nos',
                returnable: i.returnable === 'yes',
              })),
          }), 'Could not raise the challan.')} />
    </FormSheet>
  );
}

function ChallanEditForm({ send, busy, err, project, onClose }) {
  const lines = project.deliveryChallans || [];
  const [i, setI] = useState('0');
  const n = Number(i);
  const line = lines[n] || {};
  const [materialName, setMaterialName] = useState(line.materialName || '');
  const [quantity, setQuantity] = useState(line.quantity !== undefined ? String(line.quantity) : '');
  const [unit, setUnit] = useState(line.unit || 'Nos');
  const [returnable, setReturnable] = useState(line.returnable ? 'yes' : 'no');
  const [receivedByName, setReceivedByName] = useState(line.receivedByName || '');
  const [remark, setRemark] = useState(line.remark || '');
  const [back, setBack] = useState('');

  const out = Math.max(0, (Number(line.quantity) || 0) - (Number(line.returnedQuantity) || 0));
  const base = `/api/projects/${project.id}/delivery-challans/${n}`;

  return (
    <FormSheet title="Edit a challan line" onClose={onClose}>
      <Select label="Which line" value={i} onChange={(v) => {
        setI(v);
        const l = lines[Number(v)] || {};
        setMaterialName(l.materialName || '');
        setQuantity(l.quantity !== undefined ? String(l.quantity) : '');
        setUnit(l.unit || 'Nos');
        setReturnable(l.returnable ? 'yes' : 'no');
        setReceivedByName(l.receivedByName || '');
        setRemark(l.remark || '');
        setBack('');
      }}
        options={lines.map((l, k) => ({
          key: String(k),
          label: `${l.challanNumber || 'DC'} — ${l.materialName || 'line'}`,
          note: `${l.quantity || 0} ${l.unit || ''}`,
        }))} />

      <Field label="Material" value={materialName} onChange={setMaterialName} />
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <View style={{ flex: 1 }}><Field label="Quantity" value={quantity} onChange={setQuantity} keyboard="numeric" /></View>
        <View style={{ flex: 1 }}><Field label="Unit" value={unit} onChange={setUnit} /></View>
      </View>
      <Select label="Comes back" value={returnable} onChange={setReturnable}
        options={[{ key: 'no', label: 'No' }, { key: 'yes', label: 'Yes — returnable' }]} />
      <Field label="Received by" value={receivedByName} onChange={setReceivedByName} />
      <Field label="Remark" value={remark} onChange={setRemark} multiline />
      <Button label={busy === 'edit' ? 'Saving…' : 'Save the line'} disabled={!!busy}
        onPress={() => send('edit', () => api.patch(base, {
          materialName: materialName.trim(),
          quantity: Number(quantity) || 0,
          unit: unit.trim() || 'Nos',
          returnable: returnable === 'yes',
          receivedByName: receivedByName.trim(),
          remark: remark.trim(),
        }), 'Could not save the line.')} />

      {line.returnable ? (
        <>
          <Text style={styles.heading}>RETURN</Text>
          <Field label={`How many came back (${out} still out)`} value={back} onChange={setBack} keyboard="numeric" />
          <Button label={busy === 'ret' ? 'Saving…' : 'Record the return'} tone="plain" disabled={!!busy}
            onPress={() => send('ret',
              () => api.post(`${base}/return`, { quantity: Number(back) || 0 }),
              'Could not record the return.')} />
        </>
      ) : null}

      {err}
      <Button label={busy === 'drop' ? 'Removing…' : 'Remove this line'} tone="plain" disabled={!!busy}
        onPress={() => confirmDelete({
          what: 'this challan line',
          detail: `${line.materialName || 'The line'} will be taken off the challan.`,
          onYes: () => send('drop', () => api.del(base), 'Could not remove the line.'),
        })} />
    </FormSheet>
  );
}

function ProjectPhotosForm({ send, busy, err, project, onClose }) {
  const photos = project.photos || [];
  return (
    <FormSheet title="Project photos" onClose={onClose}>
      <Text style={styles.checkNote}>Tap a photo to remove it.</Text>
      <PhotoPicker
        existing={photos}
        readOnly
        onRemove={(photoId) => confirmDelete({
          what: 'this photo',
          detail: 'It will be removed from the project.',
          onYes: () => send('rm', () => api.del(`/api/projects/${project.id}/photos/${photoId}`), 'Could not remove it.'),
        })}
      />
      {err}
      <Button label="Done" tone="plain" onPress={onClose} disabled={!!busy} />
    </FormSheet>
  );
}

const styles = StyleSheet.create({
  row: { marginHorizontal: 16, marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 12 },
  name: { ...type.body, color: colour.text, fontWeight: '600' },
  note: { ...type.tiny, color: colour.muted },
  pills: { flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginTop: 2 },
  chev: { ...type.title, color: colour.muted },

  heading: { ...type.small, color: colour.muted, fontWeight: '700', letterSpacing: 0.6, marginTop: 8 },
  check: {
    flexDirection: 'row', gap: 12, alignItems: 'flex-start',
    backgroundColor: colour.surface, borderRadius: radius.md, padding: 13,
  },
  box: {
    width: 22, height: 22, borderRadius: 6, borderWidth: 1.5, borderColor: colour.line,
    alignItems: 'center', justifyContent: 'center', marginTop: 1,
  },
  boxOn: { backgroundColor: colour.ok, borderColor: colour.ok },
  boxTick: { color: '#fff', fontSize: 13, fontWeight: '800' },
  checkText: { ...type.body, color: colour.text },
  checkDone: { color: colour.muted, textDecorationLine: 'line-through' },
  checkNote: { ...type.tiny, color: colour.muted, marginTop: 3 },
  readOnly: { backgroundColor: colour.surface, borderRadius: radius.md, paddingHorizontal: 14, paddingVertical: 2, marginTop: 4 },
  sigShot: { height: 56, width: '100%', marginTop: 6, backgroundColor: colour.sunken, borderRadius: radius.sm },
  pointText: { ...type.body, color: colour.text, fontWeight: '600' },
});
