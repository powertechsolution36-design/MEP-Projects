import { useState, useEffect, useCallback } from 'react';
import { API_BASE_URL } from '../config';
import { getStoredToken } from '../api/client';

/**
 * One Delivery Challan's PDF, shown INSIDE the app.
 *
 * Owner request (31 Dec 2026): "i should be able to see this pdf in my app",
 * then, of the Delivery Challan register: "this should also open PDF if i
 * click on it." Two screens, one viewer -- written here rather than twice,
 * so the challan a storekeeper opens from the register is the same document,
 * opened the same way, as the one a Manager opens from the project.
 *
 * It is an <object>, not an <iframe>: a browser with no built-in PDF viewer
 * shows the fallback inside it, where an iframe would show a blank white
 * rectangle and no clue why. Print goes through the embedded document's own
 * window, so the PDF prints rather than the app page around it.
 *
 * The file is FETCHED, not linked: the staff copy needs the login token,
 * which a plain <object data> would not send. The blob is revoked when the
 * viewer closes and if whoever opened it navigates away, so reading ten
 * challans does not leak ten documents.
 */

/**
 * Everything a screen needs to show challans.
 * @returns {{ open: (projectId: string, challanNumber: string) => Promise<void>,
 *             busy: boolean, error: string, viewer: JSX.Element|null }}
 */
export function useChallanPdf() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [viewing, setViewing] = useState(null); // { challanNumber, url }

  const close = useCallback(() => {
    setViewing((v) => {
      if (v) URL.revokeObjectURL(v.url);
      return null;
    });
  }, []);

  // A blob handed out is a blob held: freed if the screen goes away too.
  useEffect(() => () => { if (viewing) URL.revokeObjectURL(viewing.url); }, [viewing]);

  const open = useCallback(async (projectId, challanNumber) => {
    setBusy(true);
    setError('');
    try {
      const resp = await fetch(
        `${API_BASE_URL}/api/projects/${projectId}/delivery-challans/${encodeURIComponent(challanNumber)}/pdf`,
        { headers: { Authorization: `Bearer ${getStoredToken()}` } }
      );
      if (!resp.ok) throw new Error('Could not build the challan PDF');
      setViewing({ challanNumber, url: URL.createObjectURL(await resp.blob()) });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }, []);

  const viewer = viewing ? (
    <div className="modal-overlay" onClick={close}>
      <div className="modal modal-xl dc-viewer" onClick={(e) => e.stopPropagation()}>
        <div className="dc-viewer-bar">
          <h3 style={{ margin: 0, border: 0, padding: 0 }}>Delivery Challan {viewing.challanNumber}</h3>
          <span className="btn-row">
            <button
              type="button"
              className="btn sec sm"
              onClick={() => {
                const f = document.getElementById('dc-pdf-frame');
                try { f.contentWindow.focus(); f.contentWindow.print(); }
                catch { window.open(viewing.url, '_blank', 'noopener'); }
              }}
            >🖨 Print</button>
            <a className="btn sec sm" href={viewing.url} target="_blank" rel="noopener noreferrer">Open in a new tab</a>
            <a className="btn sec sm" href={viewing.url} download={`Delivery-Challan-${viewing.challanNumber}.pdf`}>⬇ Download</a>
            <button type="button" className="btn ghost sm" onClick={close}>Close</button>
          </span>
        </div>
        <object
          id="dc-pdf-frame"
          data={viewing.url}
          type="application/pdf"
          className="dc-viewer-doc"
          aria-label={`Delivery Challan ${viewing.challanNumber}`}
        >
          <div className="dc-viewer-fallback">
            <p>This browser will not show a PDF on the page.</p>
            <span className="btn-row">
              <a className="btn pri sm" href={viewing.url} target="_blank" rel="noopener noreferrer">Open the challan in a new tab</a>
              <a className="btn sec sm" href={viewing.url} download={`Delivery-Challan-${viewing.challanNumber}.pdf`}>⬇ Download it</a>
            </span>
          </div>
        </object>
      </div>
    </div>
  ) : null;

  return { open, close, busy, error, viewer };
}

export default useChallanPdf;
