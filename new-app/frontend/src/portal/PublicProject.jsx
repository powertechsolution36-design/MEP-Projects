import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { fmtLong, Meter, StageTrail, IconSite, IconClock } from './PortalApp';

/**
 * The client's project page, opened from a link with no account at all.
 *
 * Owner request (10 Dec 2026): "the link which we are creating to send
 * client, remove the register... customer don't have to login and when we
 * send them the link it will open this page for client, they can also see
 * the photo of the site if they are uploaded by the manager".
 *
 * It is deliberately a SEPARATE page from PortalApp's project detail, not a
 * variant of it. That one lives inside the signed-in shell: it has a header
 * with the client's name, a sign-out button, a back link to their list of
 * projects, and a session to refresh. None of that exists here, and bending
 * one component to render with and without an identity is how a sign-out
 * button ends up on a page nobody signed in to.
 *
 * What it does share is the LOOK: the meter, the progress trail and the
 * dates all come from PortalApp, so the page a client opens from a link is
 * the page they would have seen after signing in.
 *
 * The token in the address is the only key, and the server decides what it
 * opens; nothing here chooses a project. The photographs are plain <img>
 * tags because this endpoint needs no Authorization header -- unlike the
 * signed-in portal, which has to fetch its bytes with a token.
 */
export default function PublicProject() {
  const { token } = useParams();
  const [state, setState] = useState({ loading: true, project: null, error: '' });
  const [viewing, setViewing] = useState(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await fetch(`/api/public/projects/${encodeURIComponent(token)}`);
        const body = await res.json().catch(() => null);
        if (!alive) return;
        if (!res.ok) {
          setState({ loading: false, project: null, error: (body && body.error) || 'This link is not valid any more.' });
          return;
        }
        setState({ loading: false, project: body.project, error: '' });
      } catch {
        if (alive) setState({ loading: false, project: null, error: 'Could not reach us just now. Please try again.' });
      }
    })();
    return () => { alive = false; };
  }, [token]);

  const { loading, project: p, error } = state;
  const photoSrc = (id) => `/api/public/projects/${encodeURIComponent(token)}/photos/${encodeURIComponent(id)}`;

  return (
    <div className="portal">
      <a className="portal-skip" href="#portal-content">Skip to content</a>
      <header className="portal-head">
        <div className="portal-head-id">
          <span className="portal-brand">{(p && p.contact && p.contact.companyName) || 'Project progress'}</span>
          <span className="portal-sub">{p ? p.name : 'Your project'}</span>
        </div>
        {/* No sign-out: nobody signed in. */}
      </header>

      <main id="portal-content" className="portal-main portal-main-narrow">
        {loading && <div className="portal-card"><p className="portal-row-meta">Loading…</p></div>}

        {!loading && error && (
          <div className="portal-card">
            <h1>This link is not available</h1>
            <p className="portal-row-meta">{error}</p>
            <p className="portal-row-meta">
              If you were sent this by us, ask for a fresh link — the old one may have been switched off.
            </p>
          </div>
        )}

        {p && (
          <div className="portal-stack">
            <section className="portal-card" aria-labelledby="pub-proj-h">
              <span className="portal-cover-mark" aria-hidden="true"><IconSite /></span>
              <h1 id="pub-proj-h">{p.name}</h1>
              <p className="portal-row-meta">
                {p.division}{p.siteType ? ` · ${p.siteType}` : ''}{p.capacity ? ` · ${p.capacity}` : ''}
              </p>

              <Meter percent={p.progressPercent} label={`${p.progressPercent}% complete`} finished={p.finished} />
              <p className="portal-meter-note">
                <strong>{p.finished ? 'Work completed' : `${p.progressPercent}% complete`}</strong>
                {p.finished
                  ? <> — finished{p.completedDate ? ` on ${fmtLong(p.completedDate)}` : ''}.</>
                  : <> — currently at <strong>{p.stage}</strong>.</>}
              </p>

              <dl className="portal-facts">
                <div><dt>Started</dt><dd>{p.startDate ? fmtLong(p.startDate) : 'Not recorded'}</dd></div>
                <div><dt>Stage</dt><dd>{p.stage || 'Not recorded'}</dd></div>
                <div><dt>Status</dt><dd>{p.finished ? 'Completed' : 'In progress'}</dd></div>
              </dl>
            </section>

            <section className="portal-card" aria-labelledby="pub-trail-h">
              <h2 id="pub-trail-h" className="portal-card-h">Progress</h2>
              <StageTrail stages={p.stages || []} finished={p.finished} />
            </section>

            {/* Every photograph on the site, which is the owner's own
                decision of 10 Dec 2026 — on the signed-in portal a picture
                waits for the manager to tick "share with customer". */}
            {(p.photos || []).length > 0 && (
              <section className="portal-card" aria-labelledby="pub-photos-h">
                <h2 id="pub-photos-h" className="portal-card-h">
                  Site photographs <span className="portal-count">{p.photos.length}</span>
                </h2>
                <div className="portal-photos">
                  {p.photos.map((ph) => (
                    <span key={ph.id} className="portal-photo-wrap">
                      <button
                        type="button"
                        className="portal-photo"
                        onClick={() => setViewing(ph)}
                        aria-label={ph.caption || 'Open the photograph'}
                      >
                        <img src={photoSrc(ph.id)} alt={ph.caption || 'Photograph of the work'} loading="lazy" />
                      </button>
                      {ph.caption && <span className="portal-photo-cap">{ph.caption}</span>}
                    </span>
                  ))}
                </div>
              </section>
            )}

            {(p.updates || []).length > 0 && (
              <section className="portal-card" aria-labelledby="pub-upd-h">
                <h2 id="pub-upd-h" className="portal-card-h">
                  Updates <span className="portal-count">{p.updates.length}</span>
                </h2>
                <ol className="portal-feed">
                  {p.updates.map((u, i) => (
                    <li key={`${u.date}-${i}`} className="portal-feed-item">
                      <span className="portal-feed-when">{u.date ? fmtLong(u.date) : ''}</span>
                      <span className="portal-feed-note">{u.note}</span>
                    </li>
                  ))}
                </ol>
              </section>
            )}

            {p.contact && (p.contact.phone || p.contact.managerName) && (
              <section className="portal-card" aria-labelledby="pub-contact-h">
                <h2 id="pub-contact-h" className="portal-card-h">Any questions?</h2>
                <dl className="portal-facts">
                  {p.contact.managerName && (
                    <div><dt>Your project manager</dt><dd>{p.contact.managerName}</dd></div>
                  )}
                  {p.contact.phone && (
                    <div>
                      <dt>Call us</dt>
                      <dd><a href={`tel:+91${p.contact.phone}`}>{p.contact.phone}</a></dd>
                    </div>
                  )}
                </dl>
              </section>
            )}

            <p className="portal-cta-note">
              {p.contact && p.contact.companyName ? `${p.contact.companyName} · ` : ''}
              This page updates itself as the work moves on — keep the link.
            </p>
          </div>
        )}
      </main>

      {viewing && (
        <div className="portal-lightbox" role="dialog" aria-modal="true"
          aria-label={viewing.caption || 'Photograph of the work'}
          onClick={() => setViewing(null)}>
          <span className="portal-photo"><img src={photoSrc(viewing.id)} alt={viewing.caption || ''} /></span>
          {viewing.caption && <p className="portal-lightbox-cap">{viewing.caption}</p>}
          <button type="button" className="btn sec portal-btn" onClick={() => setViewing(null)}>Close</button>
        </div>
      )}
    </div>
  );
}
