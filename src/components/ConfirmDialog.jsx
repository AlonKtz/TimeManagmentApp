// In-app confirmation dialog (replaces window.confirm) + undo toast.
export default function ConfirmDialog({
  title, message, confirmLabel = 'אישור', cancelLabel = 'ביטול', danger = false, onConfirm, onCancel,
}) {
  return (
    <div className="modal-backdrop" onClick={onCancel} role="presentation">
      <div className="modal" role="alertdialog" aria-modal="true" aria-label={title}
           onClick={(e) => e.stopPropagation()}>
        <div className="modal-title">{title}</div>
        <div style={{ fontSize: 14, color: 'var(--text-muted)', marginBottom: 18, lineHeight: 1.6 }}>
          {message}
        </div>
        <div className="form-actions">
          <button type="button" className="btn btn-primary" autoFocus
                  style={danger ? { background: 'var(--danger)', borderColor: 'var(--danger)' } : {}}
                  onClick={onConfirm}>
            {confirmLabel}
          </button>
          <button type="button" className="btn btn-secondary" onClick={onCancel}>
            {cancelLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function UndoToast({ message, onUndo, onDismiss }) {
  return (
    <div className="toast-stack" role="status">
      <div className="toast" style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <span>{message}</span>
        <button type="button" onClick={onUndo}
                style={{ background: 'none', border: 'none', color: 'var(--primary)', fontWeight: 700, cursor: 'pointer', fontSize: 13 }}>
          בטל
        </button>
        <button type="button" onClick={onDismiss} aria-label="סגירה"
                style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', fontSize: 13 }}>
          ✕
        </button>
      </div>
    </div>
  );
}
